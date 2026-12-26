//! Repartir du dernier message de l'utilisateur : « Régénérer » le renvoie tel quel (`Nouveau::regenerer`), « Modifier » le rend à
//! la saisie (`Boucle::modifier`). Ce que la conversation en garde se décide ici, une seule fois (`couper`) ; la page montre ce
//! qu'elle reçoit. De ce qui part, rien ne reste nulle part (`axolithe_store::conversations::partis`).

use serde_json::{Map, Value, json};

use super::{Boucle, Services, memoire, remise, sous_agents, suite};
use crate::changements::note::est_une_note;
use axolithe_agent::transcription::appels_fermes;
use axolithe_core::evenements::Genre as GenreEvenement;
use axolithe_core::{Code, Drapeaux, Probleme};
use axolithe_store::arrivees::est_un_avis;
use axolithe_store::conversations;
use axolithe_store::messages::{ecrit_par_l_utilisateur, mots_et_images};
use axolithe_store::texte::est_une_creation_du_studio;

/// « Modifier » : le message que la page montre, et la conversation où elle l'a lu.
#[derive(Debug, Clone)]
pub struct Reprise {
    pub conversation: String,
    pub message: Value,
    /// La révision que la page tient : une autre, et rien ne change.
    pub revision: Option<i64>,
    pub historique: bool,
    /// L'historique éteint, la conversation n'est que dans la page, qui la donne.
    pub messages: Option<Vec<Value>>,
}

/// Une conversation dont on repart.
pub(super) struct Depart {
    pub restent: Vec<Value>,
    pub message: Value,
}

pub(super) fn perimee(code: Code) -> Probleme {
    Probleme::new(code).drapeaux(Drapeaux {
        perime: true,
        ..Drapeaux::default()
    })
}

/// Repart du dernier message de l'utilisateur. Ce qui le suit part, sauf ce qui reste vrai sans la réponse où c'est arrivé : ce que
/// l'utilisateur a remis comme avant, la fin d'un programme ou d'une lecture, le rapport d'un agent, lancés plus tôt. Le modèle
/// le lira encore.
///
/// `voulu` : le message que la page montre (sans mots ni image : le dernier, quel qu'il soit). Un autre est venu : rien ne part.
/// `incomplete` : le dernier n'est jamais parti ; effacé de la saisie, on peut repartir de celui d'avant.
pub(super) fn couper(mut messages: Vec<Value>, incomplete: bool, voulu: &Value) -> Result<Depart, Probleme> {
    let rien = || Probleme::new(Code::BoucleRienARegenerer);
    let mut rang = messages.iter().rposition(ecrit_par_l_utilisateur).ok_or_else(rien)?;
    let voulu = mots_et_images(voulu);
    let est_le_sien = |message: &Value| voulu == Default::default() || mots_et_images(message) == voulu;
    if !est_le_sien(&messages[rang]) {
        let jamais_parti = incomplete && rang + 1 == messages.len();
        rang = messages[..rang]
            .iter()
            .rposition(ecrit_par_l_utilisateur)
            .filter(|avant| jamais_parti && est_le_sien(&messages[*avant]))
            .ok_or_else(|| perimee(Code::ConversationPerimee))?;
        messages.pop();
    }
    let mut suite = messages.split_off(rang);
    let message = suite.remove(0);
    // Faite à la main depuis : elle n'est pas de sa réponse, et partirait avec elle.
    if suite.iter().any(est_une_creation_du_studio) {
        return Err(rien());
    }
    let lances: Vec<String> = suite.iter().filter_map(lance).flatten().collect();
    suite.retain(|message| est_une_note(message) || (est_un_avis(message) && !annonce_un_de(message, &lances)));
    messages.extend(suite);
    Ok(Depart {
        restent: messages,
        message,
    })
}

/// Ce qu'un résultat d'outil dit avoir lancé, tel que son avis le nommera en tête : un programme, une lecture, un sous-agent.
fn lance(message: &Value) -> Option<Vec<String>> {
    let dit = message["content"].as_str().filter(|_| message["role"] == "tool")?;
    let numero = |reste: &str| -> Option<u32> {
        let fin = reste
            .find(|lettre: char| !lettre.is_ascii_digit())
            .unwrap_or(reste.len());
        reste[..fin].parse().ok()
    };
    let mut lances = Vec::new();
    let programme = dit
        .strip_prefix("Program ")
        .filter(|dit| dit.contains(" is running in the background"));
    let programme = programme.or_else(|| Some(dit.rsplit_once("in the background as program ")?.1));
    lances.extend(programme.and_then(numero).map(|numero| format!("rogram {numero} (")));
    let lecture = dit.strip_prefix("Reading ").filter(|dit| dit.contains(" has started"));
    lances.extend(
        lecture
            .and_then(numero)
            .map(|numero| format!("<axolithe_reading number=\"{numero}\"")),
    );
    if let Some((id, _)) = dit.strip_prefix("<task id=\"").and_then(|reste| reste.split_once('"')) {
        lances.push(format!("<task id=\"{id}\""));
    }
    Some(lances)
}

/// Cet avis annonce la fin de l'un de ceux-là. (Sa troisième ligne nomme un programme.)
fn annonce_un_de(avis: &Value, lances: &[String]) -> bool {
    let dit = avis["content"].as_str().unwrap_or_default();
    let tete: String = dit.lines().take(3).collect::<Vec<_>>().join("\n");
    lances.iter().any(|lance| tete.contains(lance))
}

/// La conversation de l'historique ; rien quand elle n'y est pas. `rendre` : à la corbeille (une autre fenêtre), elle en sort
/// entière. Lue comme absente, un message seul prendrait la place de tout ce qu'elle disait.
pub(super) async fn lue(services: &Services, conversation: &str, rendre: bool) -> Result<Option<Value>, Probleme> {
    let (dossier, session) = (services.historique_dossier.clone(), services.session.clone());
    let id = conversation.to_string();
    services
        .base
        .faire(move |connexion| {
            if rendre && conversations::a_la_corbeille(connexion, &id)? {
                axolithe_store::corbeille::rendre_conversation(connexion, &session, Some(&json!(id)), "serveur")?;
            }
            match conversations::lire(connexion, &dossier, &id) {
                Ok(lue) => Ok(Some(lue)),
                Err(probleme) if probleme.code == Code::ConversationOuImageIntrouvable => Ok(None),
                Err(probleme) => Err(probleme),
            }
        })
        .await
}

/// Écrite ailleurs depuis que la page l'a lue ?
pub(super) fn a_change(lue: &Value, tenue: Option<i64>) -> bool {
    tenue.is_some_and(|tenue| lue["revision"].as_i64().is_some_and(|gardee| gardee != tenue))
}

pub(super) fn messages_de(lue: &Value) -> Vec<Value> {
    appels_fermes(lue["messages"].as_array().map_or(&[], Vec::as_slice))
}

impl Boucle {
    /// « Modifier » : la conversation s'arrête à ce message, le dernier, pas parti ; il revient dans la saisie de la page, et de toute
    /// page qui l'ouvrira. `{id, messages, revision}`, tels que la conversation les garde.
    pub async fn modifier(&self, reprise: Reprise) -> Result<Value, Probleme> {
        let Reprise {
            conversation,
            message,
            revision,
            historique,
            messages,
        } = reprise;
        // D'ici à la fin, rien ne commence dans la conversation.
        let mut vivants = remise::vivants_libres(&self.services, &self.vivants, &conversation).await;
        let en_memoire = suite::ceder(&mut vivants, &conversation);
        let sien = vivants.iter().find(|vivant| vivant.conversation == conversation);
        if sien.is_some_and(|vivant| vivant.repond_dans(&conversation)) {
            return Err(Probleme::new(Code::BoucleTourEnCours));
        }
        let mut entree = match historique {
            true => {
                let absente = || Probleme::new(Code::ConversationOuImageIntrouvable);
                let lue = lue(&self.services, &conversation, true).await?.ok_or_else(absente)?;
                if a_change(&lue, revision) {
                    return Err(perimee(Code::ConversationPerimee));
                }
                let Value::Object(mut entree) = lue else {
                    return Err(Probleme::interne("conversation inattendue"));
                };
                entree.retain(|cle, _| ["instructions", "revision", "incomplete", "messages"].contains(&cle.as_str()));
                entree
            }
            false => {
                let gardee = || sien.and_then(|vivant| vivant.gardee()?["messages"].as_array().cloned());
                let messages = messages.or(en_memoire).or_else(gardee).unwrap_or_default();
                Map::from_iter([("messages".to_string(), Value::Array(messages))])
            }
        };
        let gardee = Value::Object(entree.clone());
        let Depart { mut restent, message } = couper(messages_de(&gardee), gardee["incomplete"] == true, &message)?;
        restent.push(message);
        entree.insert("id".into(), json!(conversation));
        entree.insert("messages".into(), json!(restent));
        entree.insert("incomplete".into(), json!(true));
        let revision = match historique {
            true => self.enregistrer(entree).await?,
            false => {
                if let Some(vivant) = sien {
                    vivant.garder_ceci(Value::Object(entree));
                }
                Value::Null
            }
        };
        sous_agents::suivre(&vivants, &conversation, &restent);
        let messages = memoire::avec_les_etapes(&self.services.base, &conversation, super::a_garder(&restent)).await;
        Ok(json!({ "id": conversation, "messages": messages, "revision": revision }))
    }

    /// Écrit la conversation, le dit aux pages ouvertes, et rend sa révision.
    async fn enregistrer(&self, entree: Map<String, Value>) -> Result<Value, Probleme> {
        let dossier = self.services.historique_dossier.clone();
        let options = conversations::Options {
            onglet: "serveur".into(),
            ..conversations::Options::default()
        };
        let ecrire = move |connexion: &mut _| conversations::enregistrer(connexion, &dossier, &entree, &options);
        let resume = self.services.base.faire(ecrire).await?;
        self.services.fil.publier(
            GenreEvenement::Conversation,
            json!({
                "id": resume["id"],
                "revision": resume["revision"],
                "title": resume["title"],
                "echec": resume["echec"],
            }),
        );
        Ok(resume["revision"].clone())
    }
}

#[cfg(test)]
mod essais;
