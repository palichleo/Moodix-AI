//! La boîte d'arrivée d'une conversation (format 4) : ce que l'utilisateur écrit pendant que Moodix répond y attend,
//! dans l'ordre, au lieu d'être refusé. Tant qu'un message n'est pas parti, il se modifie ou se retire. La boucle le
//! prend avant la prochaine réponse du modèle (`prendre`, qui le marque parti : il ne se modifie plus), l'écrit dans la
//! conversation, puis l'efface (`effacer`) dans la même écriture. Chaque message part une seule fois ; après un arrêt
//! du serveur entre la prise et l'écriture, il redevient en attente (`remettre`) : rien n'est perdu.
//!
//! La fin d'un programme laissé en marche (`programmes`, format 13) y attend aussi, comme un avis (`Origine::Programme`) :
//! il part avec les messages (`prendre`), mais ne compte pas comme l'un d'eux. La page ne le voit pas, et il ne lance
//! aucune réponse ; celui d'une lecture finie (`lectures`), si.

use moodix_core::{Code, Probleme};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};

use crate::Sql;

/// De qui vient une arrivée.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Origine {
    /// Un message écrit.
    Utilisateur,
    /// L'avis de la fin d'un programme.
    Programme,
}

/// Un message de la boîte.
#[derive(Debug, Clone, PartialEq)]
pub struct Arrivee {
    pub id: i64,
    pub origine: Origine,
    pub conversation: String,
    /// Le message entier, comme la page l'envoie pour commencer une réponse (`message`, ses copies, les réglages).
    pub nouveau: Value,
    pub depose_le: String,
}

impl Arrivee {
    /// Un avis qui rappelle le modèle (`deposer_un_avis`).
    pub fn rappelle(&self) -> bool {
        self.nouveau.get("rappelle") == Some(&Value::Bool(true))
    }

    /// Ce que la page en montre : son identifiant et son message (sans les copies des images).
    pub fn json(&self) -> Value {
        json!({
            "id": self.id,
            "conversationId": self.conversation,
            "message": self.nouveau.get("message").cloned().unwrap_or(Value::Null),
            "deposeLe": self.depose_le,
        })
    }
}

const COLONNES: &str = "id, conversation, nouveau, depose_le, origine";

fn lue(ligne: &rusqlite::Row<'_>) -> rusqlite::Result<Arrivee> {
    let (nouveau, origine): (String, String) = (ligne.get(2)?, ligne.get(4)?);
    Ok(Arrivee {
        id: ligne.get(0)?,
        origine: match origine.as_str() {
            "programme" => Origine::Programme,
            _ => Origine::Utilisateur,
        },
        conversation: ligne.get(1)?,
        nouveau: moodix_core::json::lire(nouveau.as_bytes()).unwrap_or(Value::Null),
        depose_le: ligne.get(3)?,
    })
}

/// Un message utilisable : de l'utilisateur, avec du texte ou une image.
fn verifier(nouveau: &Value) -> Result<(), Probleme> {
    let message = nouveau.get("message");
    let de_l_utilisateur = message.and_then(|m| m.get("role")).and_then(Value::as_str) == Some("user");
    let plein = match message.and_then(|m| m.get("content")) {
        Some(Value::String(texte)) => !texte.trim().is_empty(),
        Some(Value::Array(parties)) => !parties.is_empty(),
        _ => false,
    };
    if de_l_utilisateur && plein {
        Ok(())
    } else {
        Err(Probleme::new(Code::ArriveeInvalide))
    }
}

/// Dépose `nouveau` dans la boîte de `conversation`, après ceux qui y attendent.
pub fn deposer(connexion: &Connection, conversation: &str, nouveau: &Value) -> Result<Arrivee, Probleme> {
    verifier(nouveau)?;
    let depose_le = crate::instants::maintenant();
    connexion
        .execute(
            "INSERT INTO arrivees (conversation, nouveau, depose_le) VALUES (?1, ?2, ?3)",
            params![conversation, nouveau.to_string(), depose_le],
        )
        .sql()?;
    Ok(Arrivee {
        id: connexion.last_insert_rowid(),
        origine: Origine::Utilisateur,
        conversation: conversation.to_string(),
        nouveau: nouveau.clone(),
        depose_le,
    })
}

/// Dépose l'avis de la fin du programme `numero` : un message interne, que le modèle lira avant sa prochaine réponse.
/// `rappelle` : l'utilisateur attend ce qu'il annonce (la fin d'une lecture, `lectures`) ; le modèle est rappelé pour le lire.
pub fn deposer_un_avis(
    connexion: &Connection,
    conversation: &str,
    numero: u32,
    avis: &str,
    rappelle: bool,
) -> Result<(), Probleme> {
    let nouveau = json!({"message": {"role": "user", "internal": true, "content": avis}, "rappelle": rappelle});
    connexion
        .execute(
            "INSERT INTO arrivees (conversation, origine, de, nouveau, depose_le) VALUES (?1, 'programme', ?2, ?3, ?4)",
            params![
                conversation,
                numero.to_string(),
                nouveau.to_string(),
                crate::instants::maintenant()
            ],
        )
        .sql()?;
    Ok(())
}

/// Oublie les avis qui attendent dans la boîte de `conversation`.
pub fn oublier_les_avis(connexion: &Connection, conversation: &str) -> Result<(), Probleme> {
    connexion
        .execute(
            "DELETE FROM arrivees WHERE conversation = ?1 AND origine = 'programme'",
            params![conversation],
        )
        .sql()?;
    Ok(())
}

/// Un avis de la boîte de `conversation` rappelle-t-il le modèle ?
pub fn un_rappel_attend(connexion: &Connection, conversation: &str) -> Result<bool, Probleme> {
    Ok(attendent(connexion, conversation)?.iter().any(Arrivee::rappelle))
}

fn attendent(connexion: &Connection, conversation: &str) -> Result<Vec<Arrivee>, Probleme> {
    let mut requete = connexion
        .prepare_cached(&format!(
            "SELECT {COLONNES} FROM arrivees WHERE conversation = ?1 AND etat = 'attente' ORDER BY id"
        ))
        .sql()?;
    let lignes = requete.query_map(params![conversation], lue).sql()?;
    lignes.collect::<rusqlite::Result<Vec<_>>>().sql()
}

/// Les messages qui attendent dans la boîte de `conversation`, dans l'ordre ; pas les avis des programmes.
pub fn en_attente(connexion: &Connection, conversation: &str) -> Result<Vec<Arrivee>, Probleme> {
    let mut messages = attendent(connexion, conversation)?;
    messages.retain(|arrivee| arrivee.origine == Origine::Utilisateur);
    Ok(messages)
}

/// Remplace le message `id` de `conversation` par `message` (son texte et ses images), s'il attend encore.
pub fn modifier(connexion: &Connection, conversation: &str, id: i64, message: &Value) -> Result<Arrivee, Probleme> {
    let mut modifiee = connexion
        .query_row(
            &format!(
                "SELECT {COLONNES} FROM arrivees \
                 WHERE id = ?1 AND conversation = ?2 AND etat = 'attente' AND origine <> 'programme'"
            ),
            params![id, conversation],
            lue,
        )
        .optional()
        .sql()?
        .ok_or_else(|| Probleme::new(Code::ArriveeDejaPartie))?;
    if let Some(objet) = modifiee.nouveau.as_object_mut() {
        objet.insert("message".into(), message.clone());
    }
    verifier(&modifiee.nouveau)?;
    connexion
        .execute(
            "UPDATE arrivees SET nouveau = ?1 WHERE id = ?2 AND etat = 'attente'",
            params![modifiee.nouveau.to_string(), id],
        )
        .sql()?;
    Ok(modifiee)
}

/// Retire le message `id` de `conversation`, s'il attend encore.
pub fn retirer(connexion: &Connection, conversation: &str, id: i64) -> Result<(), Probleme> {
    let retires = connexion
        .execute(
            "DELETE FROM arrivees \
             WHERE id = ?1 AND conversation = ?2 AND etat = 'attente' AND origine <> 'programme'",
            params![id, conversation],
        )
        .sql()?;
    if retires == 0 {
        return Err(Probleme::new(Code::ArriveeDejaPartie));
    }
    Ok(())
}

/// Prend ce qui attend dans la boîte de `conversation` (au plus `combien`), avis des programmes compris, dans l'ordre :
/// tout est marqué parti, et ne se modifie plus. Il s'efface une fois écrit dans la conversation (`effacer`).
pub fn prendre(connexion: &Connection, conversation: &str, combien: usize) -> Result<Vec<Arrivee>, Probleme> {
    let transaction = connexion.unchecked_transaction().sql()?;
    let mut pris = attendent(&transaction, conversation)?;
    pris.truncate(combien);
    for arrivee in &pris {
        transaction
            .execute(
                "UPDATE arrivees SET etat = 'livre' WHERE id = ?1 AND etat = 'attente'",
                params![arrivee.id],
            )
            .sql()?;
    }
    transaction.commit().sql()?;
    Ok(pris)
}

/// Efface les messages `ids`, écrits dans leur conversation.
pub fn effacer(connexion: &Connection, ids: &[i64]) -> Result<(), Probleme> {
    for id in ids {
        connexion
            .execute("DELETE FROM arrivees WHERE id = ?1", params![id])
            .sql()?;
    }
    Ok(())
}

/// Remet en attente les messages `ids`, pris pour une réponse qui n'a pas commencé.
pub fn rendre(connexion: &Connection, ids: &[i64]) -> Result<(), Probleme> {
    for id in ids {
        connexion
            .execute("UPDATE arrivees SET etat = 'attente' WHERE id = ?1", params![id])
            .sql()?;
    }
    Ok(())
}

/// Au lancement du serveur : un message pris mais jamais écrit (le serveur coupé entre les deux) attend de nouveau.
pub fn remettre(connexion: &Connection) -> Result<usize, Probleme> {
    connexion
        .execute("UPDATE arrivees SET etat = 'attente' WHERE etat = 'livre'", [])
        .sql()
}

/// Vide la boîte de `conversation` (la conversation supprimée).
pub fn vider(connexion: &Connection, conversation: &str) -> Result<(), Probleme> {
    connexion
        .execute("DELETE FROM arrivees WHERE conversation = ?1", params![conversation])
        .sql()?;
    Ok(())
}

#[cfg(test)]
mod essais;
