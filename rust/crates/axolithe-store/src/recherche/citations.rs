//! Ce que les autres conversations ont cité d'une conversation effacée, d'un échange modifié, d'un souvenir parti : ce que `recall`
//! leur en avait rendu, et l'étape qui le montre. L'étape garde sa place et dit « conversation effacée » ; le modèle lit une courte
//! mention à la place des mots. Ce qu'Axolithe a répondu lui-même n'est pas touché.
//!
//! Tout part des numéros des passages. Dans un résultat, ne reste que ce qui est prouvé d'une autre conversation : un numéro
//! inconnu, ou écrit deux fois, part aussi.

use std::collections::{HashMap, HashSet};

use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};

use axolithe_core::Probleme;

use super::passages::nom;
use super::vues::Vue;
use crate::conversations::messages_de;
use crate::etapes::CHAMP;
use crate::{Sql, tours};

/// L'outil qui cite (`axolithe_outils::anciennes`).
const RECALL: &str = "recall";
const EFFACEE: &str = "[The user deleted this conversation.]";
const CHANGEE: &str = "[The user has changed this conversation since. Open it again if you need it.]";
const EFFACEE_ICI: &str = "[A conversation found here was deleted by the user.]";
const CHANGEE_ICI: &str = "[A conversation found here has changed since.]";
const RIEN: &str = "Nothing found with these words.";
/// Le titre des souvenirs trouvés, avant les passages.
const SOUVENIRS: &str = "Kept:\n";
/// Ce qu'`axolithe_outils::taille` écrit d'un résultat coupé en son milieu : ses passages ne se séparent plus sûrement.
const COUPE: &str = "full output ";

/// Ce qui ne doit plus être cité.
struct Soin {
    /// La conversation effacée ou changée ; rien : toute conversation qui n'existe plus.
    visee: Option<String>,
    effacee: bool,
    /// Tous ses numéros, et ceux qui sont partis ou qui ont changé.
    siens: HashSet<i64>,
    partis: HashSet<i64>,
    /// Son nom maintenant.
    titre: String,
    /// Les numéros de tous les passages, et les conversations, qui existent.
    connus: HashSet<i64>,
    existent: HashSet<String>,
    /// Des souvenirs sont partis : les mots de ceux qui restent.
    souvenirs: Option<HashSet<String>>,
}

fn tous<T, C>(connexion: &Connection, sql: &str, valeurs: impl rusqlite::Params) -> Result<C, Probleme>
where
    T: rusqlite::types::FromSql,
    C: FromIterator<T>,
{
    let mut requete = connexion.prepare_cached(sql).sql()?;
    let lignes = requete.query_map(valeurs, |ligne| ligne.get(0)).sql()?;
    lignes.collect::<rusqlite::Result<C>>().sql()
}

/// Les numéros des échanges de `conversation` à partir du rang `echange`.
pub(crate) fn numeros(connexion: &Connection, conversation: &str, echange: i64) -> Result<HashSet<i64>, Probleme> {
    tous(
        connexion,
        "SELECT numero FROM passages WHERE conversation = ?1 AND echange >= ?2",
        params![conversation, echange],
    )
}

fn souvenirs_en_base(connexion: &Connection) -> Result<HashSet<String>, Probleme> {
    tous(
        connexion,
        "SELECT texte FROM souvenirs UNION SELECT lu FROM souvenirs WHERE lu IS NOT NULL",
        [],
    )
}

fn soin(connexion: &Connection, souvenirs: bool) -> Result<Soin, Probleme> {
    Ok(Soin {
        visee: None,
        effacee: true,
        siens: HashSet::new(),
        partis: HashSet::new(),
        titre: String::new(),
        connus: tous(connexion, "SELECT numero FROM passages", [])?,
        existent: tous(connexion, "SELECT id FROM conversations", [])?,
        souvenirs: souvenirs.then(|| souvenirs_en_base(connexion)).transpose()?,
    })
}

/// `conversation` s'efface pour de bon, ses passages encore là : plus aucune autre ne la cite. `souvenirs` : des siens sont partis.
/// Les conversations changées.
pub(crate) fn effacer(connexion: &Connection, conversation: &str, souvenirs: bool) -> Result<Vec<String>, Probleme> {
    let siens = numeros(connexion, conversation, 0)?;
    let soin = Soin {
        visee: Some(conversation.to_owned()),
        partis: siens.clone(),
        siens,
        ..soin(connexion, souvenirs)?
    };
    soin.partout(connexion)
}

/// Les échanges `partis` de `conversation` ne disent plus la même chose : les autres ne citent plus ce qu'ils disaient.
pub(crate) fn changer(
    connexion: &Connection,
    conversation: &str,
    partis: HashSet<i64>,
    souvenirs: bool,
) -> Result<Vec<String>, Probleme> {
    let titre: Option<String> = connexion
        .query_row(
            "SELECT titre_donne, titre_montre, premier FROM conversations WHERE id = ?1",
            params![conversation],
            |ligne| {
                Ok(nom(
                    ligne.get(0)?,
                    &ligne.get::<_, String>(1)?,
                    &ligne.get::<_, String>(2)?,
                ))
            },
        )
        .optional()
        .sql()?;
    connexion
        .execute("DELETE FROM indices WHERE visee = ?1", params![conversation])
        .sql()?;
    let mut siens = numeros(connexion, conversation, 0)?;
    siens.extend(&partis);
    let soin = Soin {
        visee: Some(conversation.to_owned()),
        effacee: false,
        siens,
        partis,
        titre: titre.unwrap_or_default(),
        ..soin(connexion, souvenirs)?
    };
    soin.partout(connexion)
}

/// Des souvenirs sont partis, sans leur conversation : les recherches ne les redisent plus.
pub(crate) fn sans_les_souvenirs(connexion: &Connection) -> Result<Vec<String>, Probleme> {
    let soin = Soin {
        visee: Some(String::new()),
        ..soin(connexion, true)?
    };
    soin.partout(connexion)
}

/// Une conversation s'écrit : ce que la base a déjà retiré d'une citation ne revient pas d'une page ou d'un tour en retard, et une
/// conversation effacée entre la recherche et cette écriture n'y entre pas.
pub(crate) fn a_l_ecriture(
    connexion: &Connection,
    precedents: &[Value],
    messages: &mut [Value],
) -> Result<(), Probleme> {
    if appels_qui_citent(messages).is_empty() {
        return Ok(());
    }
    // (Écrit pendant que la recherche se faisait, il dit seulement qu'elle n'a pas encore sa réponse.)
    let rendu = |dit: &str| axolithe_core::json::lire(dit.as_bytes()).map_or(true, |lu| lu["unanswered"] != true);
    let resultat = |message: &Value| {
        let dit = message["content"].as_str().filter(|dit| rendu(dit))?;
        Some((message["tool_call_id"].as_str()?.to_owned(), json!(dit)))
    };
    let gardes: HashMap<String, Value> = precedents.iter().filter_map(resultat).collect();
    let vues: HashMap<(String, String), Value> = precedents
        .iter()
        .filter_map(|message| message[CHAMP].as_array())
        .flatten()
        .filter(|etape| etape["conversation"].is_object() || etape["conversations"].is_array())
        .filter_map(|etape| Some((cle_de(etape)?, etape.clone())))
        .filter(|((appel, _), _)| gardes.contains_key(appel))
        .collect();
    let appels = appels_qui_citent(messages);
    for message in &mut *messages {
        if let Some(garde) = message["tool_call_id"]
            .as_str()
            .filter(|id| appels.contains_key(*id))
            .and_then(|id| gardes.get(id))
        {
            message["content"] = garde.clone();
        }
        for etape in message
            .get_mut(CHAMP)
            .and_then(Value::as_array_mut)
            .into_iter()
            .flatten()
        {
            if let Some(gardee) = cle_de(etape).and_then(|cle| vues.get(&cle)) {
                *etape = gardee.clone();
            }
        }
    }
    soin(connexion, false)?.soigner(messages);
    Ok(())
}

/// Les étapes d'un tour qui s'écrit : pas de conversation effacée depuis.
pub fn dans_un_tour(connexion: &Connection, etapes: &mut Value) -> Result<(), Probleme> {
    let cite = |etape: &Value| etape["conversation"].is_object() || etape["conversations"].is_array();
    if etapes.as_array().is_some_and(|etapes| etapes.iter().any(cite)) {
        soin(connexion, false)?.etapes(etapes, &HashMap::new());
    }
    Ok(())
}

fn cle_de(etape: &Value) -> Option<(String, String)> {
    Some((etape["appel"].as_str()?.to_owned(), etape["genre"].as_str()?.to_owned()))
}

/// Les appels de `recall`, chacun avec le numéro qu'il ouvre (rien : il cherche).
fn appels_qui_citent(messages: &[Value]) -> HashMap<String, Option<i64>> {
    let appels = messages.iter().filter_map(|message| message["tool_calls"].as_array());
    appels
        .flatten()
        .filter(|appel| appel["function"]["name"] == RECALL)
        .filter_map(|appel| {
            let arguments = appel["function"]["arguments"].as_str().unwrap_or_default();
            let arguments = axolithe_core::json::lire(arguments.as_bytes()).unwrap_or(Value::Null);
            Some((appel["id"].as_str()?.to_owned(), arguments["open"].as_i64()))
        })
        .collect()
}

/// Le numéro d'un passage trouvé, à la tête de son bloc : `[12] 2026-10-12`.
fn numero_de(bloc: &str) -> Option<i64> {
    let (numero, date) = bloc.lines().next()?.strip_prefix('[')?.split_once("] ")?;
    let date: Vec<&str> = date.split('-').collect();
    let nombre = |partie: &&str| !partie.is_empty() && partie.bytes().all(|octet| octet.is_ascii_digit());
    (date.len() == 3 && date.iter().all(nombre)).then(|| numero.parse().ok())?
}

impl Soin {
    fn est_visee(&self, id: &str) -> bool {
        match &self.visee {
            Some(visee) => visee == id,
            None => !self.existent.contains(id),
        }
    }

    /// Toutes les conversations qui ont cherché, et les étapes gardées avec leurs tours.
    fn partout(&self, connexion: &Connection) -> Result<Vec<String>, Probleme> {
        let qui_cherchent: Vec<String> = tous(
            connexion,
            "SELECT DISTINCT conversation FROM messages WHERE instr(json, '\"name\":\"recall\"') > 0",
            [],
        )?;
        let mut touchees = Vec::new();
        for conversation in qui_cherchent {
            if self.visee.as_ref() == Some(&conversation) {
                continue;
            }
            let avant = messages_de(connexion, &conversation)?;
            let mut messages = avant.clone();
            let appels = appels_qui_citent(&messages);
            self.soigner(&mut messages);
            let changes = avant.iter().zip(&messages).enumerate().filter(|(_, (a, b))| a != b);
            let mut change = false;
            for (rang, (_, message)) in changes {
                change = true;
                connexion
                    .execute(
                        "UPDATE messages SET json = ?3 WHERE conversation = ?1 AND rang = ?2",
                        params![conversation, rang as i64, message.to_string()],
                    )
                    .sql()?;
            }
            for (id, etapes) in tours::etapes_de(connexion, &conversation)? {
                let mut neuves = etapes.clone();
                self.etapes(&mut neuves, &appels);
                if neuves != etapes {
                    tours::remplacer_les_etapes(connexion, &id, &neuves)?;
                }
            }
            if change {
                // Une page qui l'a ouverte la relit avant d'y écrire. Elle n'a pas changé pour l'utilisateur : sa date reste.
                connexion
                    .execute(
                        "UPDATE conversations SET revision = revision + 1 WHERE id = ?1",
                        params![conversation],
                    )
                    .sql()?;
                touchees.push(conversation);
            }
        }
        Ok(touchees)
    }

    fn soigner(&self, messages: &mut [Value]) {
        let appels = appels_qui_citent(messages);
        let mut vus = HashSet::new();
        for message in &mut *messages {
            if message[CHAMP].is_array() {
                vus.extend(self.etapes(&mut message[CHAMP], &appels));
            }
        }
        for message in messages {
            let Some(id) = message["tool_call_id"].as_str() else {
                continue;
            };
            let (Some(ouvre), Some(dit)) = (appels.get(id), message["content"].as_str()) else {
                continue;
            };
            let vu = vus.contains(id);
            let neuf = match ouvre {
                Some(numero) if vu || self.siens.contains(numero) => {
                    Some(String::from(if self.effacee { EFFACEE } else { CHANGEE }))
                }
                Some(_) => None,
                None => self.resultat(dit, vu),
            };
            if let Some(neuf) = neuf {
                message["content"] = json!(neuf);
            }
        }
    }

    /// Les étapes d'un message, et les appels de celles qui montraient ce qui part.
    fn etapes(&self, etapes: &mut Value, appels: &HashMap<String, Option<i64>>) -> HashSet<String> {
        let Some(etapes) = etapes.as_array_mut() else {
            return HashSet::new();
        };
        let siens = appels
            .iter()
            .filter(|(_, ouvre)| ouvre.is_some_and(|numero| self.siens.contains(&numero)));
        let mut ouvrent: HashSet<String> = siens.map(|(appel, _)| appel.clone()).collect();
        let mut vus = HashSet::new();
        for etape in &mut *etapes {
            let appel = etape["appel"].as_str().map(str::to_owned);
            if etape.get_mut("conversation").is_some_and(|vue| self.vue(vue)) {
                etape["resume"] = json!(self.titre);
                ouvrent.extend(appel.clone());
                vus.extend(appel.clone());
            }
            let trouvees = etape.get_mut("conversations").and_then(Value::as_array_mut);
            for vue in trouvees.into_iter().flatten() {
                if self.vue(vue) {
                    vus.extend(appel.clone());
                }
            }
        }
        // Le nom de la conversation ouverte, dans l'étape qui a attendu l'accord aussi.
        for etape in etapes {
            if etape["appel"].as_str().is_some_and(|appel| ouvrent.contains(appel)) {
                etape["resume"] = json!(self.titre);
            }
        }
        vus
    }

    /// Une conversation dans une étape. Vrai : c'est elle qui part, ou qui a changé.
    fn vue(&self, valeur: &mut Value) -> bool {
        let visee = valeur["id"].as_str().is_some_and(|id| self.est_visee(id));
        if visee && self.effacee {
            *valeur = Vue::effacee().json();
        } else if visee {
            valeur["titre"] = json!(self.titre);
            valeur["extrait"] = json!("");
        }
        visee
    }

    /// Le résultat d'une recherche, sans ce qui part ; rien : il n'en dit rien.
    fn resultat(&self, dit: &str, vu: bool) -> Option<String> {
        let mention = if self.effacee { EFFACEE_ICI } else { CHANGEE_ICI };
        let mut blocs: Vec<(Option<i64>, String)> = Vec::new();
        for morceau in dit.split("\n\n") {
            match (numero_de(morceau), blocs.last_mut()) {
                // Une ligne vide dans les mots d'un passage.
                (None, Some((Some(_), bloc))) => {
                    bloc.push_str("\n\n");
                    bloc.push_str(morceau);
                }
                (numero, _) => blocs.push((numero, morceau.to_owned())),
            }
        }
        let numeros: Vec<i64> = blocs.iter().filter_map(|(numero, _)| *numero).collect();
        let cite = vu || numeros.iter().any(|numero| self.partis.contains(numero));
        if cite && dit.contains(COUPE) {
            return Some(mention.to_owned());
        }
        let prouve = |numero: &i64| {
            !self.partis.contains(numero)
                && self.connus.contains(numero)
                && numeros.iter().filter(|autre| *autre == numero).count() == 1
        };
        let mut restent: Vec<String> = Vec::new();
        let mut retire = false;
        for (numero, bloc) in blocs {
            if cite && !numero.as_ref().is_none_or(prouve) {
                if !retire {
                    restent.push(mention.to_owned());
                }
                retire = true;
            } else if let (Some(gardes), Some(lignes)) = (&self.souvenirs, bloc.strip_prefix(SOUVENIRS)) {
                let garde = |ligne: &&str| {
                    let texte = ligne.strip_prefix("- ").and_then(|dite| dite.rsplit_once(" ("));
                    texte.is_some_and(|(texte, _)| gardes.contains(texte))
                };
                let siennes: Vec<&str> = lignes.lines().filter(garde).collect();
                if !siennes.is_empty() {
                    restent.push(format!("{SOUVENIRS}{}", siennes.join("\n")));
                }
            } else {
                restent.push(bloc);
            }
        }
        let neuf = if restent.is_empty() {
            RIEN.to_owned()
        } else {
            restent.join("\n\n")
        };
        (neuf != dit).then_some(neuf)
    }
}

#[cfg(test)]
mod essais;
