//! La boîte d'arrivée d'une conversation (format 4) : ce que l'utilisateur écrit pendant qu'Axolithe répond y attend,
//! dans l'ordre, au lieu d'être refusé. Tant qu'un message n'est pas parti, il se modifie ou se retire. La boucle le
//! prend avant la prochaine réponse du modèle (`prendre`, qui le marque parti : il ne se modifie plus), l'écrit dans la
//! conversation, puis l'efface (`effacer`) dans la même écriture. Chaque message part une seule fois ; après un arrêt
//! du serveur entre la prise et l'écriture, il redevient en attente (`remettre`) : rien n'est perdu.
//!
//! Ce qu'Axolithe annonce au modèle y attend aussi : la fin d'un programme laissé en marche (`programmes`, format 13), celle d'une
//! lecture (`lectures`), le rapport d'un sous-agent resté en fond (`Origine::SousAgent`). Un avis part avec les messages
//! (`prendre`), mais ne compte pas comme l'un d'eux : la page ne le voit pas. Il ne lance aucune réponse, sauf s'il rappelle le
//! modèle (`Arrivee::rappelle`).

use axolithe_core::ancien_nom::{avant, commence_par};
use axolithe_core::{Code, Probleme};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};

use crate::Sql;

/// De qui vient une arrivée.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Origine {
    /// Un message écrit.
    Utilisateur,
    /// L'avis de la fin d'un programme, ou d'une lecture.
    Programme,
    /// Le rapport d'un sous-agent que plus aucune réponse n'attendait.
    SousAgent,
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
            "sous-agent" => Origine::SousAgent,
            _ => Origine::Utilisateur,
        },
        conversation: ligne.get(1)?,
        nouveau: axolithe_core::json::lire(nouveau.as_bytes()).unwrap_or(Value::Null),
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
    annoncer(
        connexion,
        conversation,
        ("programme", &numero.to_string()),
        avis,
        rappelle,
    )
}

/// Dépose le rapport du sous-agent `agent` (sa conversation), resté en fond. `rappelle` : comme pour un avis ; faux quand il a été
/// arrêté.
pub fn deposer_un_rapport(
    connexion: &Connection,
    conversation: &str,
    agent: &str,
    rapport: &str,
    rappelle: bool,
) -> Result<(), Probleme> {
    // Plus long qu'un message gardé, il empêcherait la conversation de s'écrire, elle et tout ce qui y serait dit ensuite.
    let rapport = crate::texte::debut(rapport, crate::messages::TEXTE_MAX);
    annoncer(connexion, conversation, ("sous-agent", agent), rapport, rappelle)
}

fn annoncer(
    connexion: &Connection,
    conversation: &str,
    (origine, de): (&str, &str),
    avis: &str,
    rappelle: bool,
) -> Result<(), Probleme> {
    let nouveau = json!({"message": {"role": "user", "internal": true, "content": avis}, "rappelle": rappelle});
    connexion
        .execute(
            "INSERT INTO arrivees (conversation, origine, de, nouveau, depose_le) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                conversation,
                origine,
                de,
                nouveau.to_string(),
                crate::instants::maintenant()
            ],
        )
        .sql()?;
    Ok(())
}

/// Ce message de la conversation est un avis de la boîte : la fin d'un programme, celle d'une lecture, le rapport d'un
/// sous-agent. Il reste vrai sans la réponse où il est arrivé (« Régénérer », « Modifier »). Son jumeau dans la page :
/// `estUnAvis` (public/transcript.mjs).
pub fn est_un_avis(message: &Value) -> bool {
    const DEBUTS: [&str; 3] = ["<axolithe_program>", "<axolithe_reading ", "<task id=\""];
    message["role"] == "user"
        && message["internal"] == true
        && message["content"]
            .as_str()
            .is_some_and(|dit| DEBUTS.iter().any(|debut| commence_par(dit, debut)))
}

/// Oublie l'avis de `de` (un numéro, une conversation), qui commence par `debut`, s'il attend encore dans la boîte.
pub(crate) fn oublier_l_avis(
    connexion: &Connection,
    conversation: &str,
    de: &str,
    debut: &str,
) -> Result<(), Probleme> {
    connexion
        .execute(
            "DELETE FROM arrivees WHERE conversation = ?1 AND origine <> 'utilisateur' AND de = ?2
             AND 1 IN (instr(json_extract(nouveau, '$.message.content'), ?3), instr(json_extract(nouveau, '$.message.content'), ?4))",
            params![conversation, de, debut, avant(debut)],
        )
        .sql()?;
    Ok(())
}

/// Oublie les avis qui attendent dans la boîte de `conversation`.
pub fn oublier_les_avis(connexion: &Connection, conversation: &str) -> Result<(), Probleme> {
    connexion
        .execute(
            "DELETE FROM arrivees WHERE conversation = ?1 AND origine <> 'utilisateur'",
            params![conversation],
        )
        .sql()?;
    Ok(())
}

/// Un avis de la boîte de `conversation` rappelle-t-il le modèle ? `en_fond` : d'autres sous-agents y travaillent encore ; un
/// rapport attend le leur, et ne le rappelle pas seul.
pub fn un_rappel_attend(connexion: &Connection, conversation: &str, en_fond: bool) -> Result<bool, Probleme> {
    let avis = attendent(connexion, conversation)?;
    Ok(avis
        .iter()
        .any(|avis| avis.rappelle() && !(en_fond && avis.origine == Origine::SousAgent)))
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

/// Les messages qui attendent dans la boîte de `conversation`, dans l'ordre ; pas les avis.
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
                 WHERE id = ?1 AND conversation = ?2 AND etat = 'attente' AND origine = 'utilisateur'"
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
             WHERE id = ?1 AND conversation = ?2 AND etat = 'attente' AND origine = 'utilisateur'",
            params![id, conversation],
        )
        .sql()?;
    if retires == 0 {
        return Err(Probleme::new(Code::ArriveeDejaPartie));
    }
    Ok(())
}

/// Prend ce qui attend dans la boîte de `conversation` (au plus `combien`), avis compris, dans l'ordre :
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
