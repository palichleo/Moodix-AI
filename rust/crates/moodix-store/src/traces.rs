//! La trace d'une création lancée à la main (format 10) : gardée au départ, écrite dans sa conversation à la fin (la
//! ligne « Studio · Vidéo : … », l'appel et son résultat), réussie ou ratée. Moodix fermé entre-temps, elle s'écrit au
//! lancement suivant.

use std::path::Path;

use moodix_core::Probleme;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Map, Value, json};

use crate::a_reprendre::{self, Reprise};
use crate::refaire::Resultat;
use crate::texte::{NOTE_BOBINE, NOTE_STUDIO, debut};
use crate::{Sql, conversations, projets, tours};

/// D'où la création a été lancée.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Lieu {
    Studio,
    Bobine,
}

impl Lieu {
    pub fn lire(nom: &str) -> Option<Lieu> {
        match nom {
            "studio" => Some(Lieu::Studio),
            "bobine" => Some(Lieu::Bobine),
            _ => None,
        }
    }

    pub fn nom(self) -> &'static str {
        match self {
            Lieu::Studio => "studio",
            Lieu::Bobine => "bobine",
        }
    }
}

/// Une création à la main dont la conversation n'a encore rien.
#[derive(Debug, Clone, PartialEq)]
pub struct Trace {
    /// 0 : pas gardée (l'historique éteint).
    pub id: i64,
    pub conversation: String,
    pub projet: String,
    pub lieu: Lieu,
    /// La conversation existait au départ : effacée depuis, elle ne revient pas.
    pub existait: bool,
    pub media: String,
    /// Le prompt tel qu'il se dit (un prompt de boîtes : sa légende).
    pub prompt: String,
    pub appel: Value,
    /// Demandée par un message du Chat, qui l'a laissée à la file : son appel est déjà dans la conversation, son résultat
    /// y prend sa place.
    pub du_chat: bool,
}

impl Trace {
    pub fn id_d_appel(&self) -> &str {
        self.appel.get("id").and_then(Value::as_str).unwrap_or_default()
    }

    /// Les trois messages, comme la page les écrivait (`runInStudio`).
    pub fn messages(&self, resultat: &str) -> [Value; 3] {
        let (place, note) = match self.lieu {
            Lieu::Studio => ("Studio", NOTE_STUDIO),
            Lieu::Bobine => ("Bobine", NOTE_BOBINE),
        };
        let media = match self.media.as_str() {
            "video" => "Vidéo",
            "audio" => "Son",
            "object" => "Objet 3D",
            _ => "Image",
        };
        let ligne = format!("{place} · {media} : {}", self.prompt);
        [
            json!({ "role": "user", "internal": true, "content": format!("{}\n\n{note}", debut(&ligne, 4000)) }),
            json!({ "role": "assistant", "content": "", "tool_calls": [self.appel] }),
            json!({ "role": "tool", "tool_call_id": self.id_d_appel(), "content": resultat }),
        ]
    }
}

/// Ce qu'une trace est devenue.
#[derive(Debug, Clone, PartialEq)]
pub enum Rangement {
    /// Écrite : le résumé de la conversation.
    Ecrite(Value),
    /// Une réponse est en cours dans cette conversation : elle finit d'abord.
    Attend,
    /// La conversation est à la corbeille ou effacée : rien n'y est écrit.
    Partie,
}

/// La conversation, vivante ou à la corbeille : rien si elle n'existe pas.
fn a_la_corbeille(connexion: &Connection, id: &str) -> Result<Option<bool>, Probleme> {
    connexion
        .query_row(
            "SELECT corbeille_le IS NOT NULL FROM conversations WHERE id = ?1",
            params![id],
            |ligne| ligne.get(0),
        )
        .optional()
        .sql()
}

/// Garde une trace à son départ ; rend celle-ci avec son identifiant.
pub fn garder(connexion: &Connection, trace: &Trace) -> Result<Trace, Probleme> {
    let existait = a_la_corbeille(connexion, &trace.conversation)?.is_some();
    connexion
        .execute(
            "INSERT INTO traces (conversation, projet, lieu, existait, media, prompt, appel, cree_le)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                trace.conversation,
                trace.projet,
                trace.lieu.nom(),
                existait,
                trace.media,
                trace.prompt,
                trace.appel.to_string(),
                crate::instants::maintenant(),
            ],
        )
        .sql()?;
    Ok(Trace {
        id: connexion.last_insert_rowid(),
        existait,
        ..trace.clone()
    })
}

/// Les traces pas encore écrites, la plus ancienne d'abord.
pub fn restantes(connexion: &Connection) -> Result<Vec<Trace>, Probleme> {
    let mut requete = connexion
        .prepare("SELECT id, conversation, projet, lieu, existait, media, prompt, appel FROM traces ORDER BY id")
        .sql()?;
    let lignes = requete
        .query_map([], |ligne| {
            let lieu: String = ligne.get(3)?;
            let appel: String = ligne.get(7)?;
            Ok(Trace {
                id: ligne.get(0)?,
                conversation: ligne.get(1)?,
                projet: ligne.get(2)?,
                lieu: Lieu::lire(&lieu).unwrap_or(Lieu::Studio),
                existait: ligne.get(4)?,
                media: ligne.get(5)?,
                prompt: ligne.get(6)?,
                appel: moodix_core::json::lire(appel.as_bytes()).unwrap_or(Value::Null),
                du_chat: false,
            })
        })
        .sql()?;
    lignes.collect::<rusqlite::Result<Vec<_>>>().sql()
}

/// Le résultat que la conversation a déjà pour cet appel : celui d'une création du Chat laissée à la file.
fn resultat_de<'a>(messages: &'a mut [Value], appel: &str) -> Option<&'a mut Value> {
    messages.iter_mut().rev().find(|message| {
        message.get("role").and_then(Value::as_str) == Some("tool")
            && message.get("tool_call_id").and_then(Value::as_str) == Some(appel)
    })
}

/// Au lancement : une trace restée dont l'appel est déjà dans sa conversation vient du Chat.
pub fn reconnaitre(connexion: &Connection, historique: &Path, trace: Trace) -> Trace {
    let mut messages = conversations::lire(connexion, historique, &trace.conversation)
        .ok()
        .and_then(|lue| lue.get("messages").and_then(Value::as_array).cloned())
        .unwrap_or_default();
    let du_chat = resultat_de(&mut messages, trace.id_d_appel()).is_some();
    Trace { du_chat, ..trace }
}

/// Les traces d'un départ coupé par un arrêt de Moodix : la file refait cette création, sa ligne viendra alors.
pub fn oublier_l_appel(connexion: &Connection, appel: &str) -> Result<(), Probleme> {
    for trace in restantes(connexion)? {
        if trace.id_d_appel() == appel {
            oublier(connexion, trace.id)?;
        }
    }
    Ok(())
}

/// Une trace qui n'a rien à dire (la création arrêtée) ou déjà écrite.
pub fn oublier(connexion: &Connection, id: i64) -> Result<(), Probleme> {
    connexion
        .execute("DELETE FROM traces WHERE id = ?1", params![id])
        .sql()?;
    Ok(())
}

/// Écrit la trace au bout de sa conversation, et l'oublie : ensemble, ou rien. Une conversation commencée par cette
/// création naît là, avec les consignes de tous. Le message de l'utilisateur qui attendait dans la boîte reste le
/// dernier.
pub fn ranger(
    connexion: &mut Connection,
    historique: &Path,
    trace: &Trace,
    resultat: &Resultat,
    consignes: &str,
) -> Result<Rangement, Probleme> {
    let transaction = connexion.transaction().sql()?;
    if tours::ouvert_de(&transaction, &trace.conversation)?.is_some() {
        return Ok(Rangement::Attend);
    }
    // Remplacée par un résultat plus récent du même appel (l'image suivante d'une série laissée à la file).
    if trace.du_chat && !restantes(&transaction)?.iter().any(|t| t.id == trace.id) {
        return Ok(Rangement::Partie);
    }
    let la = a_la_corbeille(&transaction, &trace.conversation)?;
    if la == Some(true) || (la.is_none() && trace.existait) {
        oublier(&transaction, trace.id)?;
        transaction.commit().sql()?;
        return Ok(Rangement::Partie);
    }
    let mut entree = Map::new();
    entree.insert("id".into(), json!(trace.conversation));
    let mut messages = Vec::new();
    let mut en_attente = None;
    if la.is_some() {
        let lue = conversations::lire(&transaction, historique, &trace.conversation)?;
        messages = lue
            .get("messages")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let jamais_parti = lue.get("incomplete") == Some(&Value::Bool(true))
            && messages.last().is_some_and(|dernier| {
                dernier.get("role").and_then(Value::as_str) == Some("user")
                    && dernier.get("internal") != Some(&Value::Bool(true))
            });
        if jamais_parti {
            en_attente = messages.pop();
        }
        entree.insert(
            "instructions".into(),
            lue.get("instructions").cloned().unwrap_or_else(|| json!("")),
        );
    } else {
        let projet = if projets::exiger(&transaction, &trace.projet).is_ok() {
            trace.projet.as_str()
        } else {
            projets::INBOX
        };
        entree.insert("projectId".into(), json!(projet));
        entree.insert("instructions".into(), json!(consignes));
    }
    if trace.du_chat {
        let Some(sien) = resultat_de(&mut messages, trace.id_d_appel()) else {
            // Le message qui la demandait a été repris ou effacé depuis : sa prise reste dans les prises.
            oublier(&transaction, trace.id)?;
            transaction.commit().sql()?;
            return Ok(Rangement::Partie);
        };
        if let Some(sien) = sien.as_object_mut() {
            resultat.poser(sien);
        }
    } else {
        messages.extend(trace.messages(&resultat.contenu));
    }
    entree.insert("incomplete".into(), json!(en_attente.is_some()));
    messages.extend(en_attente);
    entree.insert("messages".into(), Value::Array(messages));
    let options = conversations::Options {
        onglet: "serveur".into(),
        ..conversations::Options::default()
    };
    let resume = conversations::enregistrer_dans(&transaction, historique, &entree, &options)?;
    oublier(&transaction, trace.id)?;
    transaction.commit().sql()?;
    Ok(Rangement::Ecrite(resume))
}

/// Les réglages à reprendre d'une création du Chat, changés sur une carte que l'utilisateur vient de quitter : gardés à
/// côté de son résultat. Rien pour un appel que la conversation n'a pas, ou pendant une réponse.
pub fn noter_la_reprise(
    connexion: &mut Connection,
    historique: &Path,
    conversation: &str,
    appel: &str,
    neuve: Reprise,
) -> Result<(), Probleme> {
    let transaction = connexion.transaction().sql()?;
    if tours::ouvert_de(&transaction, conversation)?.is_some()
        || a_la_corbeille(&transaction, conversation)? != Some(false)
    {
        return Ok(());
    }
    let lue = conversations::lire(&transaction, historique, conversation)?;
    let mut messages = lue
        .get("messages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let Some(sien) = resultat_de(&mut messages, appel) else {
        return Ok(());
    };
    // Sa carte ne parlait que de ce qui manquait.
    let avant = Reprise::lire(sien);
    let (faites, total) = (avant.faites, avant.faites + neuve.total);
    let reprise = Reprise {
        appel: avant.appel,
        ..neuve.dans(faites, total)
    };
    let Some(sien) = sien.as_object_mut() else {
        return Ok(());
    };
    sien.insert(a_reprendre::CHAMP.into(), reprise.json());
    let mut entree = Map::new();
    entree.insert("id".into(), json!(conversation));
    for cle in ["instructions", "incomplete"] {
        if let Some(valeur) = lue.get(cle) {
            entree.insert(cle.into(), valeur.clone());
        }
    }
    entree.insert("messages".into(), Value::Array(messages));
    let options = conversations::Options {
        onglet: "serveur".into(),
        ..conversations::Options::default()
    };
    conversations::enregistrer_dans(&transaction, historique, &entree, &options)?;
    transaction.commit().sql()
}

#[cfg(test)]
mod essais;
