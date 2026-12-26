//! Ce que l'utilisateur fait d'un souvenir, dans une réponse ou dans la page « Mémoire ».

use axolithe_core::{Code, Probleme};
use rusqlite::{Connection, params};
use serde_json::Value;

use super::rappels::faire_sortir;
use super::{Ou, Souvenir, TEXTE_MAX, est_un_projet, etapes, lire, projet_de};
use crate::js::{espaces_reduits, longueur};
use crate::recherche::citations;
use crate::{Sql, conversations, effacement, instants, projets};

/// Un geste sur un souvenir.
#[derive(Debug, Clone, PartialEq)]
pub enum Geste {
    Corriger { texte: String },
    Deplacer { ou: Ou, projet: Option<String> },
    Oublier,
    Remettre,
}

/// Le souvenir `id` après ce geste, et ce qu'en disent maintenant les réponses qu'il touche (`etapes::dites`). Remplacé par un
/// plus récent, il ne sert plus : c'est ce dernier qui se corrige, se déplace ou s'oublie.
pub fn faire(connexion: &mut Connection, id: &str, geste: &Geste) -> Result<(Souvenir, Vec<Value>), Probleme> {
    let remplace = "SELECT EXISTS (SELECT 1 FROM souvenirs WHERE id = ?1 AND remplace_par IS NOT NULL)";
    if connexion.query_row(remplace, params![id], |ligne| ligne.get(0)).sql()? {
        return Err(Probleme::new(Code::SouvenirRemplace));
    }
    let souvenir = match geste {
        Geste::Corriger { texte } => corriger(connexion, id, texte),
        Geste::Deplacer { ou, projet } => deplacer(connexion, id, *ou, projet.as_deref()),
        Geste::Oublier => oublier(connexion, id),
        Geste::Remettre => remettre(connexion, id),
    }?;
    let touchees = etapes::touchees(connexion, id)?;
    Ok((souvenir, etapes::dites(connexion, touchees)?))
}

/// Ses mots changés, sur place.
pub fn corriger(connexion: &mut Connection, id: &str, texte: &str) -> Result<Souvenir, Probleme> {
    let texte = espaces_reduits(texte);
    if texte.is_empty() || longueur(&texte) > TEXTE_MAX {
        return Err(Probleme::new(Code::SouvenirTexteInvalide).avec("max", TEXTE_MAX));
    }
    let transaction = connexion.transaction().sql()?;
    let avant = lire(&transaction, id)?;
    if avant.texte != texte {
        // La conversation où il a été dit garde ses mots d'alors : son prochain message lui dira les nouveaux.
        transaction
            .execute(
                "UPDATE souvenirs SET texte = ?2, lu = COALESCE(lu, texte) WHERE id = ?1",
                params![id, texte],
            )
            .sql()?;
    }
    rendu(transaction, id)
}

/// L'endroit où il sert ; `projet` : celui de sa conversation quand il n'est pas dit.
pub fn deplacer(connexion: &mut Connection, id: &str, ou: Ou, projet: Option<&str>) -> Result<Souvenir, Probleme> {
    let transaction = connexion.transaction().sql()?;
    lire(&transaction, id)?;
    let conversation: Option<String> = transaction
        .query_row(
            "SELECT conversation FROM souvenirs WHERE id = ?1",
            params![id],
            |ligne| ligne.get(0),
        )
        .sql()?;
    let range = match &conversation {
        Some(conversation) => projet_de(&transaction, conversation)?,
        None => None,
    };
    let projet = match ou {
        Ou::Partout => None,
        Ou::Conversation if range.is_none() => return Err(Probleme::new(Code::ConversationIntrouvable)),
        Ou::Conversation => None,
        Ou::Projet => {
            let voulu = projet
                .map(str::to_string)
                .or(range)
                .filter(|projet| est_un_projet(projet))
                .ok_or_else(|| Probleme::new(Code::ProjetInvalide))?;
            projets::exiger(&transaction, &voulu)?;
            Some(voulu)
        }
    };
    transaction
        .execute(
            "UPDATE souvenirs SET ou = ?2, projet = ?3 WHERE id = ?1",
            params![id, ou.nom(), projet],
        )
        .sql()?;
    faire_sortir(&transaction, id)?;
    rendu(transaction, id)
}

/// Il ne sert plus ; `remettre` le rend, jusqu'à son effacement (`purger`).
pub fn oublier(connexion: &mut Connection, id: &str) -> Result<Souvenir, Probleme> {
    let transaction = connexion.transaction().sql()?;
    transaction
        .execute(
            "UPDATE souvenirs SET oublie_le = ?2 WHERE id = ?1 AND oublie_le IS NULL",
            params![id, instants::maintenant()],
        )
        .sql()?;
    faire_sortir(&transaction, id)?;
    rendu(transaction, id)
}

pub fn remettre(connexion: &mut Connection, id: &str) -> Result<Souvenir, Probleme> {
    let transaction = connexion.transaction().sql()?;
    transaction
        .execute("UPDATE souvenirs SET oublie_le = NULL WHERE id = ?1", params![id])
        .sql()?;
    rendu(transaction, id)
}

fn rendu(transaction: rusqlite::Transaction<'_>, id: &str) -> Result<Souvenir, Probleme> {
    let souvenir = lire(&transaction, id)?;
    transaction.commit().sql()?;
    Ok(souvenir)
}

/// Tout effacé pour de bon, ce qui restait à lire compris. Combien servaient encore.
pub fn tout_oublier(connexion: &mut Connection) -> Result<usize, Probleme> {
    let transaction = connexion.transaction().sql()?;
    let nombre = super::liste(&transaction)?.len();
    transaction
        .execute_batch("DELETE FROM rappels; DELETE FROM a_retenir; DELETE FROM souvenirs;")
        .sql()?;
    citations::sans_les_souvenirs(&transaction)?;
    effacement::pour_de_bon(&transaction)?;
    transaction.commit().sql()?;
    effacement::finir(connexion);
    Ok(nombre)
}

/// Ceux oubliés depuis plus de 30 jours, effacés pour de bon, et avec eux ceux qu'ils avaient remplacés. Combien.
pub fn purger(connexion: &mut Connection, maintenant_ms: i64) -> Result<usize, Probleme> {
    let limite = instants::iso(maintenant_ms - conversations::CORBEILLE_MS);
    let transaction = connexion.transaction().sql()?;
    let purges = transaction
        .execute("DELETE FROM souvenirs WHERE oublie_le < ?1", params![limite])
        .sql()?;
    if purges > 0 {
        citations::sans_les_souvenirs(&transaction)?;
        effacement::pour_de_bon(&transaction)?;
    }
    transaction.commit().sql()?;
    effacement::finir(connexion);
    Ok(purges)
}
