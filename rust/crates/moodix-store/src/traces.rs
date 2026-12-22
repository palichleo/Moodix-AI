//! La trace d'une création lancée à la main (format 10) : ses trois messages (la ligne « Studio · Vidéo : … », l'appel et
//! son résultat, « en attente ») prennent leur place dans la conversation dès qu'elle est demandée, puis son résultat se
//! remplace. Une ligne de la table : une création dont la conversation n'a pas encore le dernier mot. Moodix fermé
//! entre-temps, il s'écrit au lancement suivant.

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
    pub fn messages(&self, resultat: &Resultat) -> [Value; 3] {
        let mut dernier = Map::new();
        dernier.insert("role".into(), json!("tool"));
        dernier.insert("tool_call_id".into(), json!(self.id_d_appel()));
        resultat.poser(&mut dernier);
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
            Value::Object(dernier),
        ]
    }
}

/// Ce qu'une trace est devenue.
#[derive(Debug, Clone, PartialEq)]
pub enum Rangement {
    /// Écrite : le résumé de la conversation. `ajoutee` : ses messages viennent d'y prendre leur place ; sinon son résultat
    /// y a remplacé l'ancien.
    Ecrite { resume: Value, ajoutee: bool },
    /// Elle y était déjà telle quelle.
    Deja,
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

/// Garde une trace quand la création est demandée, ou à son départ ; rend celle-ci avec son identifiant. Une seule par appel.
pub fn garder(connexion: &Connection, trace: &Trace) -> Result<Trace, Probleme> {
    if let Some(gardee) = restantes(connexion)?
        .into_iter()
        .find(|t| t.id_d_appel() == trace.id_d_appel() && t.conversation == trace.conversation)
    {
        return Ok(Trace {
            id: gardee.id,
            existait: gardee.existait,
            ..trace.clone()
        });
    }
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

/// L'appel d'une création lancée à la main : il suit sa ligne « Studio » ou « Bobine ».
pub fn a_la_main(messages: &[Value], appel: &str) -> bool {
    let porte = |message: &Value| {
        let appels = message.get("tool_calls").and_then(Value::as_array);
        appels.is_some_and(|appels| {
            appels
                .iter()
                .any(|a| a.get("id").and_then(Value::as_str) == Some(appel))
        })
    };
    let Some(avant) = messages.iter().position(porte).and_then(|rang| rang.checked_sub(1)) else {
        return false;
    };
    let ligne = messages[avant]
        .get("content")
        .and_then(Value::as_str)
        .unwrap_or_default();
    messages[avant].get("internal") == Some(&Value::Bool(true))
        && [NOTE_STUDIO, NOTE_BOBINE].iter().any(|note| ligne.ends_with(note))
}

/// Au lancement : une trace restée dont l'appel est déjà dans sa conversation, sans sa ligne « Studio », vient du Chat.
pub fn reconnaitre(connexion: &Connection, historique: &Path, trace: Trace) -> Trace {
    let mut messages = conversations::lire(connexion, historique, &trace.conversation)
        .ok()
        .and_then(|lue| lue.get("messages").and_then(Value::as_array).cloned())
        .unwrap_or_default();
    let du_chat = resultat_de(&mut messages, trace.id_d_appel()).is_some() && !a_la_main(&messages, trace.id_d_appel());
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

/// Ce qui s'écrit d'une création dans sa conversation.
#[derive(Debug, Clone, PartialEq)]
pub enum Ecriture {
    /// Elle attend ou se fait : sa place est prise, sa trace reste.
    Attente(Resultat),
    /// Son dernier mot : sa trace part.
    Fin(Resultat),
    /// Retirée avant de se faire : ses messages s'en vont, sa trace aussi.
    Retrait,
}

/// Écrit une création dans sa conversation, à sa place si elle l'a déjà, sinon au bout ; ensemble avec sa trace, ou rien.
/// Une conversation commencée par cette création naît là, avec les consignes de tous, et part avec elle. Le message de
/// l'utilisateur qui attendait dans la boîte reste le dernier.
pub fn ranger(
    connexion: &mut Connection,
    historique: &Path,
    trace: &Trace,
    ecriture: &Ecriture,
    consignes: &str,
) -> Result<Rangement, Probleme> {
    let transaction = connexion.transaction().sql()?;
    if tours::ouvert_de(&transaction, &trace.conversation)?.is_some() {
        return Ok(Rangement::Attend);
    }
    // Elle a déjà son dernier mot, ou un résultat plus récent du même appel l'a remplacée.
    if !restantes(&transaction)?.iter().any(|t| t.id == trace.id) {
        return Ok(Rangement::Partie);
    }
    let la = a_la_corbeille(&transaction, &trace.conversation)?;
    if la == Some(true) || (la.is_none() && (trace.existait || *ecriture == Ecriture::Retrait)) {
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
    let mut ajoutee = false;
    match ecriture {
        Ecriture::Retrait => sans_la_creation(&mut messages, trace.id_d_appel()),
        Ecriture::Attente(resultat) | Ecriture::Fin(resultat) => {
            match resultat_de(&mut messages, trace.id_d_appel()).and_then(Value::as_object_mut) {
                Some(sien) => {
                    let avant = sien.clone();
                    resultat.poser(sien);
                    if *sien == avant && matches!(ecriture, Ecriture::Attente(_)) {
                        return Ok(Rangement::Deja);
                    }
                }
                None if trace.du_chat => {
                    // Le message qui la demandait a été repris ou effacé depuis : sa prise reste dans les prises.
                    oublier(&transaction, trace.id)?;
                    transaction.commit().sql()?;
                    return Ok(Rangement::Partie);
                }
                None => {
                    ajoutee = true;
                    messages.extend(trace.messages(resultat));
                }
            }
        }
    }
    if matches!(ecriture, Ecriture::Attente(_)) {
        // Sa conversation existe désormais : effacée, elle ne reviendra pas.
        transaction
            .execute("UPDATE traces SET existait = 1 WHERE id = ?1", params![trace.id])
            .sql()?;
    } else {
        oublier(&transaction, trace.id)?;
    }
    if messages.is_empty() && en_attente.is_none() {
        // Commencée par cette création : rien n'y reste.
        transaction
            .execute("DELETE FROM conversations WHERE id = ?1", params![trace.conversation])
            .sql()?;
        transaction.commit().sql()?;
        return Ok(Rangement::Ecrite {
            resume: Value::Null,
            ajoutee,
        });
    }
    entree.insert("incomplete".into(), json!(en_attente.is_some()));
    messages.extend(en_attente);
    entree.insert("messages".into(), Value::Array(messages));
    let options = conversations::Options {
        onglet: "serveur".into(),
        ..conversations::Options::default()
    };
    let resume = conversations::enregistrer_dans(&transaction, historique, &entree, &options)?;
    transaction.commit().sql()?;
    Ok(Rangement::Ecrite { resume, ajoutee })
}

/// Les messages sans ceux d'une création à la main : sa ligne, son appel, son résultat.
fn sans_la_creation(messages: &mut Vec<Value>, appel: &str) {
    if !a_la_main(messages, appel) {
        return;
    }
    let sien = |message: &Value| {
        message.get("tool_call_id").and_then(Value::as_str) == Some(appel)
            || message.pointer("/tool_calls/0/id").and_then(Value::as_str) == Some(appel)
    };
    if let Some(rang) = messages.iter().position(sien) {
        messages.remove(rang - 1);
    }
    messages.retain(|message| !sien(message));
}

/// Les réglages à reprendre d'une création du Chat, changés sur une carte que l'utilisateur vient de quitter : gardés à
/// côté de son résultat. Rien pour un appel que la conversation n'a pas, pendant une réponse, ou quand rien n'y change ;
/// sinon, le résumé de la conversation écrite, et ce résultat.
pub fn noter_la_reprise(
    connexion: &mut Connection,
    historique: &Path,
    conversation: &str,
    appel: &str,
    neuve: Reprise,
) -> Result<Option<(Value, Value)>, Probleme> {
    let transaction = connexion.transaction().sql()?;
    if tours::ouvert_de(&transaction, conversation)?.is_some()
        || a_la_corbeille(&transaction, conversation)? != Some(false)
    {
        return Ok(None);
    }
    let lue = conversations::lire(&transaction, historique, conversation)?;
    let mut messages = lue
        .get("messages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let Some(sien) = resultat_de(&mut messages, appel) else {
        return Ok(None);
    };
    // Sa carte ne parlait que de ce qui manquait.
    let avant = Reprise::lire(sien);
    let (faites, total) = (avant.faites, avant.faites + neuve.total);
    let reprise = Reprise {
        appel: avant.appel,
        a_la_main: avant.a_la_main,
        ..neuve.dans(faites, total)
    };
    if sien.get(a_reprendre::CHAMP) == Some(&reprise.json()) {
        return Ok(None);
    }
    let Some(objet) = sien.as_object_mut() else {
        return Ok(None);
    };
    objet.insert(a_reprendre::CHAMP.into(), reprise.json());
    let resultat = sien.clone();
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
    let resume = conversations::enregistrer_dans(&transaction, historique, &entree, &options)?;
    transaction.commit().sql()?;
    Ok(Some((resume, resultat)))
}

#[cfg(test)]
mod essais;
