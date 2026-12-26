//! Les messages où il reste à chercher ce qui est à retenir : inscrits avec la fin de la réponse, retirés une fois lus. Un
//! arrêt d'Axolithe n'en perd aucun. Rien ici ne touche aux messages ni à la révision d'une conversation.

use axolithe_core::Probleme;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;

use super::{Ou, Souvenir, est_un_projet, ici, projet_de, rangs_ecrits};
use crate::messages::{ecrit_par_l_utilisateur, mots_et_images};
use crate::{Sql, conversations, instants, projets};

/// Une question qui échoue tant de fois ne se repose plus pour ce message.
const ESSAIS: i64 = 2;
/// Les messages d'avant que la question montre.
const AVANT: usize = 6;

/// Inscrit les `nombre` derniers messages que l'utilisateur a écrits dans `conversation` ; jamais ceux d'un sous-agent, ni le
/// dernier quand il est `rendu` à la saisie. `dehors` : le service en ligne qui y a répondu, vide pour un modèle de la maison.
pub fn inscrire(
    connexion: &Connection,
    conversation: &str,
    nombre: usize,
    rendu: bool,
    dehors: &str,
) -> Result<(), Probleme> {
    let mut rangs = rangs_ecrits(connexion, conversation)?;
    let nombre = nombre.saturating_sub(usize::from(rendu && rangs.pop().is_some()));
    for rang in rangs.iter().skip(rangs.len().saturating_sub(nombre)) {
        connexion
            .execute(
                "INSERT INTO a_retenir (conversation, rang, le, dehors)
                 SELECT id, ?2, ?3, ?4 FROM conversations WHERE id = ?1 AND parent IS NULL
                 ON CONFLICT DO UPDATE SET le = excluded.le, essais = 0, dehors = excluded.dehors",
                params![conversation, rang, instants::maintenant(), dehors],
            )
            .sql()?;
    }
    Ok(())
}

/// Un message à lire, et ce qu'il faut pour le comprendre.
#[derive(Debug, Clone, PartialEq)]
pub struct ALire {
    pub conversation: String,
    pub rang: i64,
    /// Le nom de son projet ; vide hors d'un projet.
    pub projet: String,
    pub message: Value,
    /// Les messages d'avant qui disent quelque chose, dans l'ordre.
    pub avant: Vec<Value>,
    /// Les souvenirs en service qui valent ici, le plus récent d'abord.
    pub gardes: Vec<Souvenir>,
}

/// Le plus ancien message que peut lire le modèle du moment, qui répond `dehors` (vide : à la maison). Un service en ligne ne lit
/// que ceux auxquels il a répondu ; les autres attendent, comme une conversation à la corbeille.
pub fn prochain(connexion: &Connection, dehors: &str) -> Result<Option<ALire>, Probleme> {
    loop {
        let inscrit: Option<(String, i64)> = connexion
            .query_row(
                "SELECT a.conversation, a.rang FROM a_retenir a JOIN conversations c ON c.id = a.conversation
                 WHERE c.corbeille_le IS NULL AND ?1 IN ('', a.dehors) ORDER BY a.le, a.conversation, a.rang LIMIT 1",
                [dehors],
                |ligne| Ok((ligne.get(0)?, ligne.get(1)?)),
            )
            .optional()
            .sql()?;
        let Some((conversation, rang)) = inscrit else {
            return Ok(None);
        };
        let Some(message) = message_a(connexion, &conversation, rang)?.filter(ecrit_par_l_utilisateur) else {
            retirer(connexion, &conversation, rang)?;
            continue;
        };
        let projet = projet_de(connexion, &conversation)?.unwrap_or_default();
        return Ok(Some(ALire {
            projet: projets::nom_de(connexion, &projet)?,
            avant: d_avant(connexion, &conversation, rang)?,
            gardes: ici(connexion, &conversation)?,
            message,
            conversation,
            rang,
        }));
    }
}

fn message_a(connexion: &Connection, conversation: &str, rang: i64) -> Result<Option<Value>, Probleme> {
    let texte: Option<String> = connexion
        .query_row(
            "SELECT json FROM messages WHERE conversation = ?1 AND rang = ?2",
            params![conversation, rang],
            |ligne| ligne.get(0),
        )
        .optional()
        .sql()?;
    texte
        .map(|texte| axolithe_core::json::lire(texte.as_bytes()).map_err(Probleme::interne))
        .transpose()
}

/// Ce que l'un ou l'autre a dit juste avant `rang` : ni un résultat d'outil, ni un ajout d'Axolithe, ni une réponse sans mots.
fn d_avant(connexion: &Connection, conversation: &str, rang: i64) -> Result<Vec<Value>, Probleme> {
    let mut requete = connexion
        .prepare_cached("SELECT json FROM messages WHERE conversation = ?1 AND rang < ?2 ORDER BY rang DESC")
        .sql()?;
    let mut lignes = requete.query(params![conversation, rang]).sql()?;
    let mut avant = Vec::new();
    while avant.len() < AVANT {
        let Some(ligne) = lignes.next().sql()? else { break };
        let texte: String = ligne.get(0).sql()?;
        let message = axolithe_core::json::lire(texte.as_bytes()).map_err(Probleme::interne)?;
        let parle = message["role"] == "assistant" || ecrit_par_l_utilisateur(&message);
        if parle && !mots_et_images(&message).0.trim().is_empty() {
            avant.push(message);
        }
    }
    avant.reverse();
    Ok(avant)
}

/// Une chose que la lecture d'un message a trouvée, déjà vérifiée.
#[derive(Debug, Clone, PartialEq)]
pub struct Trouve {
    /// Vide : rien de neuf, l'utilisateur veut que `remplace` soit oublié.
    pub texte: String,
    pub dit: String,
    pub ou: Ou,
    /// Le souvenir que celui-ci change.
    pub remplace: Option<String>,
}

/// Écrit ce que la lecture de `lu` a trouvé, et le retire des messages à lire. Faux, et rien d'écrit : entre-temps il a été
/// modifié, coupé ou effacé, ou tout a été oublié ; ou l'utilisateur a touché à un souvenir que `trouves` remplace, et il se relira.
pub fn noter(connexion: &mut Connection, lu: &ALire, trouves: &[Trouve]) -> Result<bool, Probleme> {
    let transaction = connexion.transaction().sql()?;
    let meme = message_a(&transaction, &lu.conversation, lu.rang)?
        .is_some_and(|message| message.get("content") == lu.message.get("content"));
    if !meme || conversations::a_la_corbeille(&transaction, &lu.conversation)? || !comme_lus(&transaction, lu, trouves)?
    {
        return Ok(false);
    }
    if retirer(&transaction, &lu.conversation, lu.rang)? == 0 {
        return Ok(false);
    }
    let projet = projet_de(&transaction, &lu.conversation)?.filter(|projet| est_un_projet(projet));
    for trouve in trouves {
        noter_un(&transaction, lu, projet.as_deref(), trouve)?;
    }
    transaction.commit().sql()?;
    Ok(true)
}

/// Les souvenirs que `trouves` remplacent sont encore ceux que la question a montrés.
fn comme_lus(connexion: &Connection, lu: &ALire, trouves: &[Trouve]) -> Result<bool, Probleme> {
    for ancien in trouves.iter().filter_map(|trouve| trouve.remplace.as_deref()) {
        let montre = lu.gardes.iter().find(|garde| garde.id == ancien);
        let montre = montre.map(|garde| (garde.texte.clone(), garde.ou.nom().to_string()));
        let maintenant = connexion
            .query_row(
                "SELECT texte, ou FROM souvenirs WHERE id = ?1 AND remplace_par IS NULL AND oublie_le IS NULL",
                [ancien],
                |ligne| Ok((ligne.get(0)?, ligne.get(1)?)),
            )
            .optional()
            .sql()?;
        if maintenant != montre {
            return Ok(false);
        }
    }
    Ok(true)
}

fn noter_un(connexion: &Connection, lu: &ALire, projet: Option<&str>, trouve: &Trouve) -> Result<(), Probleme> {
    let maintenant = instants::maintenant();
    if trouve.texte.is_empty() {
        if let Some(ancien) = &trouve.remplace {
            connexion
                .execute(
                    "UPDATE souvenirs SET oublie_le = ?2, oublie_conversation = ?3, oublie_rang = ?4 WHERE id = ?1",
                    params![ancien, maintenant, lu.conversation, lu.rang],
                )
                .sql()?;
            super::rappels::faire_sortir(connexion, ancien)?;
        }
        return Ok(());
    }
    let (ou, projet) = match (trouve.ou, projet) {
        (Ou::Projet, Some(projet)) => (Ou::Projet, Some(projet)),
        (Ou::Projet, None) => (Ou::Conversation, None),
        (ou, _) => (ou, None),
    };
    let id = uuid::Uuid::new_v4().to_string();
    connexion
        .execute(
            "INSERT INTO souvenirs (id, ou, projet, conversation, rang, texte, dit, le)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                id,
                ou.nom(),
                projet,
                lu.conversation,
                lu.rang,
                trouve.texte,
                trouve.dit,
                maintenant
            ],
        )
        .sql()?;
    connexion
        .execute(
            "UPDATE souvenirs SET remplace_par = ?1 WHERE id = ?2",
            params![id, trouve.remplace],
        )
        .sql()?;
    Ok(())
}

/// Une question a échoué pour `lu` : il se relira. La deuxième fois, ce qui était déjà trouvé est écrit, et il ne se relit plus.
pub fn rater(connexion: &mut Connection, lu: &ALire, trouves: &[Trouve]) -> Result<bool, Probleme> {
    let essais: Option<i64> = connexion
        .query_row(
            "UPDATE a_retenir SET essais = essais + 1 WHERE conversation = ?1 AND rang = ?2 RETURNING essais",
            params![lu.conversation, lu.rang],
            |ligne| ligne.get(0),
        )
        .optional()
        .sql()?;
    match essais {
        Some(essais) if essais >= ESSAIS => noter(connexion, lu, trouves),
        _ => Ok(false),
    }
}

fn retirer(connexion: &Connection, conversation: &str, rang: i64) -> Result<usize, Probleme> {
    connexion
        .execute(
            "DELETE FROM a_retenir WHERE conversation = ?1 AND rang = ?2",
            params![conversation, rang],
        )
        .sql()
}

/// La mémoire éteinte : ce qui restait à lire ne le sera pas.
pub fn vider(connexion: &Connection) -> Result<(), Probleme> {
    connexion.execute("DELETE FROM a_retenir", []).sql()?;
    Ok(())
}
