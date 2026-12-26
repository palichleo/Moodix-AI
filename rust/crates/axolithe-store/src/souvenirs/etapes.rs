//! Ce que la réflexion montre de la mémoire : ce que le modèle savait déjà avant de répondre, et ce qu'Axolithe a retenu du
//! message. Ajouté quand le serveur donne une conversation ou une réponse à la page, jamais gardé dans un message
//! (`etapes::gardees` laisse ces deux genres de côté).

use axolithe_core::textes::texte;
use axolithe_core::{Code, Probleme};
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use std::collections::{BTreeSet, HashSet};

use super::rappels::{self, Rappel};
use super::{Souvenir, lire_ceux};
use crate::Sql;
use crate::etapes::CHAMP;
use crate::messages::ecrit_par_l_utilisateur;

/// Les étapes de la mémoire dans la réponse à un message.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Reponse {
    /// La première de la réponse.
    pub rappelle: Option<Value>,
    /// Les dernières.
    pub retient: Vec<Value>,
}

/// Les messages de l'utilisateur qu'une même réponse suit : la place de chacun parmi les siens, et son rang. Plusieurs quand il en
/// a écrit d'autres avant qu'elle commence.
type Ensemble = Vec<(usize, i64)>;

/// Tous ceux de `conversation`, réponse par réponse.
fn ensembles(connexion: &Connection, conversation: &str) -> Result<Vec<Ensemble>, Probleme> {
    let mut requete = connexion
        .prepare_cached(
            "SELECT rang, json_extract(json, '$.role') = 'user' FROM messages WHERE conversation = ?1
             AND (json_extract(json, '$.role') = 'assistant' OR (json_extract(json, '$.role') = 'user'
                AND json_extract(json, '$.internal') IS NOT 1)) ORDER BY rang",
        )
        .sql()?;
    let lignes = requete
        .query_map(params![conversation], |ligne| Ok((ligne.get(0)?, ligne.get(1)?)))
        .sql()?;
    let (mut ensembles, mut place, mut repondu): (Vec<Ensemble>, _, _) = (Vec::new(), 0, true);
    for ligne in lignes {
        let (rang, ecrit): (i64, bool) = ligne.sql()?;
        if ecrit {
            if repondu {
                ensembles.push(Vec::new());
            }
            ensembles
                .iter_mut()
                .last()
                .into_iter()
                .for_each(|dernier| dernier.push((place, rang)));
            place += 1;
        }
        repondu = !ecrit;
    }
    Ok(ensembles)
}

/// Celles de la dernière réponse de `conversation`, qui se fait ou qui est faite.
pub fn de_la_derniere_reponse(connexion: &Connection, conversation: &str) -> Result<Reponse, Probleme> {
    let Some(dernier) = ensembles(connexion, conversation)?.pop() else {
        return Ok(Reponse::default());
    };
    let messages: Vec<usize> = dernier.iter().map(|(message, _)| *message).collect();
    Ok(Reponse {
        rappelle: rappelle(&rappels::donnes(connexion, conversation)?, &messages),
        retient: de_l_ensemble(connexion, conversation, &dernier)?,
    })
}

/// Ce qui a été retenu, changé ou oublié d'après chacun de ces messages, dans leur ordre.
fn de_l_ensemble(connexion: &Connection, conversation: &str, ensemble: &Ensemble) -> Result<Vec<Value>, Probleme> {
    let mut etapes = Vec::new();
    for (_, rang) in ensemble {
        etapes.extend(retient(connexion, conversation, *rang)?);
    }
    Ok(etapes)
}

/// Ce que le modèle a lu avec ces `messages`, comptés parmi ceux de l'utilisateur ; le début est lu avec le premier.
fn rappelle(donnes: &[Rappel], messages: &[usize]) -> Option<Value> {
    let siens: Vec<Value> = donnes
        .iter()
        .filter(|rappel| messages.contains(&rappel.message.unwrap_or(0)))
        .map(|rappel| {
            let mut json = json!({"id": rappel.souvenir, "texte": rappel.texte, "ou": rappel.ou.nom()});
            if let Some(avant) = &rappel.avant {
                json["avant"] = json!(avant);
            }
            json
        })
        .collect();
    let resume = match siens.len() {
        0 => return None,
        1 => texte(Code::UnSouvenir, &[]),
        nombre => texte(Code::DesSouvenirs, &[("nombre", nombre.to_string())]),
    };
    Some(json!({"genre": "rappelle", "ms": 0, "resume": resume, "souvenirs": siens}))
}

/// Ce qui a été retenu, changé ou oublié d'après le message au rang `rang`, tel que c'est maintenant.
fn retient(connexion: &Connection, conversation: &str, rang: i64) -> Result<Vec<Value>, Probleme> {
    let ici = params![conversation, rang];
    let remplaces = remplaces(connexion, conversation, rang)?;
    let etape = |fait: &str, souvenir: &Souvenir, avant: Option<&String>| {
        let mut etape = etape(fait, souvenir, avant);
        if remplaces.contains(&souvenir.id) {
            etape["souvenir"]["remplace"] = json!(true);
        }
        etape
    };
    let mut etapes = Vec::new();
    for souvenir in lire_ceux(
        connexion,
        "s.conversation = ?1 AND s.rang = ?2 ORDER BY s.le, s.rowid",
        ici,
    )? {
        let anciens = lire_ceux(
            connexion,
            "s.remplace_par = ?1 ORDER BY s.le DESC, s.rowid DESC LIMIT 1",
            params![souvenir.id],
        )?;
        etapes.push(match anciens.first() {
            // Les mêmes mots : seul l'endroit où il sert a changé.
            Some(ancien) => etape(
                "change",
                &souvenir,
                Some(&ancien.texte).filter(|avant| **avant != souvenir.texte),
            ),
            None => etape("retenu", &souvenir, None),
        });
    }
    let oublies = "s.oublie_conversation = ?1 AND s.oublie_rang = ?2 ORDER BY s.oublie_le, s.rowid";
    for souvenir in lire_ceux(connexion, oublies, ici)? {
        etapes.push(etape("oublie", &souvenir, None));
    }
    Ok(etapes)
}

/// Ceux de cette réponse qu'un plus récent a remplacés : ils ne servent plus, et la page le dit.
fn remplaces(connexion: &Connection, conversation: &str, rang: i64) -> Result<HashSet<String>, Probleme> {
    let mut requete = connexion
        .prepare_cached(
            "SELECT id FROM souvenirs WHERE conversation = ?1 AND rang = ?2 AND remplace_par IS NOT NULL
             UNION SELECT id FROM souvenirs
                WHERE oublie_conversation = ?1 AND oublie_rang = ?2 AND remplace_par IS NOT NULL",
        )
        .sql()?;
    let lignes = requete
        .query_map(params![conversation, rang], |ligne| ligne.get(0))
        .sql()?;
    lignes.collect::<rusqlite::Result<_>>().sql()
}

fn etape(fait: &str, souvenir: &Souvenir, avant: Option<&String>) -> Value {
    let mut etape = json!({"genre": "retient", "ms": 0, "resume": souvenir.texte, "fait": fait});
    if let Some(avant) = avant {
        etape["avant"] = json!(avant);
    }
    etape["souvenir"] = souvenir.json();
    etape
}

/// Les réponses que le souvenir `id` touche : où il a été dit, où il a été oublié, où un autre l'a remplacé.
pub fn touchees(connexion: &Connection, id: &str) -> Result<Vec<(String, i64)>, Probleme> {
    let mut requete = connexion
        .prepare_cached(
            "SELECT conversation, rang FROM souvenirs WHERE id = ?1 AND conversation IS NOT NULL AND rang IS NOT NULL
             UNION SELECT oublie_conversation, oublie_rang FROM souvenirs
                WHERE id = ?1 AND oublie_conversation IS NOT NULL AND oublie_rang IS NOT NULL
             UNION SELECT n.conversation, n.rang FROM souvenirs s JOIN souvenirs n ON n.id = s.remplace_par
                WHERE s.id = ?1 AND n.conversation IS NOT NULL AND n.rang IS NOT NULL",
        )
        .sql()?;
    let lignes = requete
        .query_map(params![id], |ligne| Ok((ligne.get(0)?, ligne.get(1)?)))
        .sql()?;
    lignes.collect::<rusqlite::Result<Vec<_>>>().sql()
}

/// Ce que chacune de ces réponses a retenu, tel que c'est maintenant : ce que le fil en dit aux pages. Une réponse à plusieurs
/// messages se dit une fois, entière, au rang du dernier.
pub fn dites(connexion: &Connection, reponses: Vec<(String, i64)>) -> Result<Vec<Value>, Probleme> {
    let mut entieres: BTreeSet<(String, Ensemble)> = BTreeSet::new();
    for (conversation, rang) in reponses {
        let siens = ensembles(connexion, &conversation)?
            .into_iter()
            .find(|ensemble| ensemble.iter().any(|(_, sien)| *sien == rang));
        entieres.insert((conversation, siens.unwrap_or_else(|| vec![(0, rang)])));
    }
    let dite = |(conversation, ensemble): (String, Ensemble)| {
        let etapes = de_l_ensemble(connexion, &conversation, &ensemble)?;
        let rang = ensemble.last().map(|(_, rang)| *rang);
        Ok(json!({"conversation": conversation, "rang": rang, "etapes": etapes}))
    };
    entieres.into_iter().map(dite).collect()
}

/// Toutes celles qui ont retenu ou oublié quelque chose.
pub fn toutes(connexion: &Connection) -> Result<Vec<(String, i64)>, Probleme> {
    let mut requete = connexion
        .prepare(
            "SELECT conversation, rang FROM souvenirs WHERE conversation IS NOT NULL AND rang IS NOT NULL
             UNION SELECT oublie_conversation, oublie_rang FROM souvenirs
                WHERE oublie_conversation IS NOT NULL AND oublie_rang IS NOT NULL",
        )
        .sql()?;
    let lignes = requete
        .query_map([], |ligne| Ok((ligne.get(0)?, ligne.get(1)?)))
        .sql()?;
    lignes.collect::<rusqlite::Result<Vec<_>>>().sql()
}

/// Pose sur `messages`, ceux de `conversation` tels que la base les garde, les étapes de la mémoire de chaque réponse.
pub fn poser(connexion: &Connection, conversation: &str, messages: &mut [Value]) -> Result<(), Probleme> {
    if !en_a(connexion, conversation)? {
        return Ok(());
    }
    let donnes = rappels::donnes(connexion, conversation)?;
    let ecrits: Vec<usize> = (0..messages.len())
        .filter(|rang| ecrit_par_l_utilisateur(&messages[*rang]))
        .collect();
    // Ceux qui attendent leur réponse : elle porte ce qui tient à chacun.
    let mut attendent = Ensemble::new();
    for (message, rang) in ecrits.iter().enumerate() {
        let fin = ecrits.get(message + 1).copied().unwrap_or(messages.len());
        attendent.push((message, *rang as i64));
        let reponse = &mut messages[rang + 1..fin];
        let d_axolithe = |message: &&mut Value| message["role"] == "assistant";
        if !reponse.iter_mut().any(|message| d_axolithe(&message)) {
            continue;
        }
        let repondus = std::mem::take(&mut attendent);
        let places: Vec<usize> = repondus.iter().map(|(message, _)| *message).collect();
        let etapes = Reponse {
            rappelle: rappelle(&donnes, &places),
            retient: de_l_ensemble(connexion, conversation, &repondus)?,
        };
        if let Some(rappelle) = etapes.rappelle
            && let Some(premier) = reponse.iter_mut().find(d_axolithe)
        {
            etapes_de(premier).insert(0, rappelle);
        }
        if !etapes.retient.is_empty()
            && let Some(dernier) = reponse.iter_mut().rfind(d_axolithe)
        {
            etapes_de(dernier).extend(etapes.retient);
        }
    }
    Ok(())
}

/// La mémoire a quelque chose de cette conversation.
fn en_a(connexion: &Connection, conversation: &str) -> Result<bool, Probleme> {
    connexion
        .query_row(
            "SELECT EXISTS (SELECT 1 FROM rappels WHERE conversation = ?1)
                OR EXISTS (SELECT 1 FROM souvenirs WHERE conversation = ?1)
                OR EXISTS (SELECT 1 FROM souvenirs WHERE oublie_conversation = ?1)",
            params![conversation],
            |ligne| ligne.get(0),
        )
        .sql()
}

fn etapes_de(message: &mut Value) -> &mut Vec<Value> {
    let champ = &mut message[CHAMP];
    if !champ.is_array() {
        *champ = json!([]);
    }
    #[allow(clippy::expect_used, reason = "un tableau, posé juste au-dessus")]
    champ.as_array_mut().expect("un tableau")
}
