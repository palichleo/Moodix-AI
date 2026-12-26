//! Ce que la mémoire devient quand ses conversations changent : une est coupée ou reprise (« Modifier »), une est effacée pour
//! de bon, un projet est supprimé.

use moodix_core::Probleme;
use rusqlite::{Connection, params};
use serde_json::Value;

use super::rappels::faire_sortir;
use crate::Sql;
use crate::messages::ecrit_par_l_utilisateur;

/// Les messages de `conversation` passent de `avant` à `apres` : ce qui tient à un message de l'utilisateur le suit à son
/// nouveau rang, et le quitte quand il n'y est plus ou qu'il dit autre chose.
pub fn les_messages(
    connexion: &Connection,
    conversation: &str,
    avant: &[Value],
    apres: &[Value],
) -> Result<(), Probleme> {
    let ecrits = |messages: &[Value]| -> Vec<usize> {
        (0..messages.len())
            .filter(|rang| ecrit_par_l_utilisateur(&messages[*rang]))
            .collect()
    };
    let (anciens, nouveaux) = (ecrits(avant), ecrits(apres));
    let restes = anciens
        .iter()
        .zip(&nouveaux)
        .take_while(|(ancien, nouveau)| avant[**ancien].get("content") == apres[**nouveau].get("content"))
        .count();
    if let Some(parti) = anciens.get(restes) {
        // Le premier message parti, la conversation recommence : ce qui était donné au début aussi.
        let depuis = if restes == 0 { 0 } else { *parti as i64 };
        for requete in [
            // Une correction lue avec un message parti n'est plus lue : le modèle en est resté aux mots d'avant.
            "UPDATE souvenirs SET lu = r.avant
                FROM (SELECT souvenir, avant, MIN(rang) FROM rappels
                      WHERE conversation = ?1 AND rang >= ?2 AND avant IS NOT NULL GROUP BY souvenir) r
                WHERE souvenirs.id = r.souvenir AND conversation = ?1 AND rang < ?2 AND lu IS NULL",
            "DELETE FROM rappels WHERE conversation = ?1 AND rang >= ?2",
            "DELETE FROM a_retenir WHERE conversation = ?1 AND rang >= ?2",
            "UPDATE souvenirs SET rang = NULL WHERE conversation = ?1 AND rang >= ?2",
            "UPDATE souvenirs SET oublie_conversation = NULL, oublie_rang = NULL
                WHERE oublie_conversation = ?1 AND oublie_rang >= ?2",
        ] {
            connexion.execute(requete, params![conversation, depuis]).sql()?;
        }
    }
    let changes: Vec<(i64, i64)> = anciens
        .iter()
        .zip(&nouveaux)
        .take(restes)
        .filter(|(ancien, nouveau)| ancien != nouveau)
        .map(|(ancien, nouveau)| (*ancien as i64, *nouveau as i64))
        .collect();
    // En deux fois, par des rangs négatifs : la nouvelle place de l'un peut être l'ancienne d'un autre.
    for (ancien, nouveau) in &changes {
        deplacer(connexion, conversation, *ancien, -1 - nouveau)?;
    }
    for (_, nouveau) in &changes {
        deplacer(connexion, conversation, -1 - nouveau, *nouveau)?;
    }
    Ok(())
}

fn deplacer(connexion: &Connection, conversation: &str, de: i64, vers: i64) -> Result<(), Probleme> {
    for requete in [
        // Le rang 0 des rappels est celui du début de la conversation.
        "UPDATE rappels SET rang = ?3 WHERE conversation = ?1 AND rang = ?2 AND rang <> 0",
        "UPDATE a_retenir SET rang = ?3 WHERE conversation = ?1 AND rang = ?2",
        "UPDATE souvenirs SET rang = ?3 WHERE conversation = ?1 AND rang = ?2",
        "UPDATE souvenirs SET oublie_rang = ?3 WHERE oublie_conversation = ?1 AND oublie_rang = ?2",
    ] {
        connexion.execute(requete, params![conversation, de, vers]).sql()?;
    }
    Ok(())
}

/// `conversation` a changé de projet : ce qu'elle avait lu de l'ancien n'y vaut plus et en sort.
pub fn conversation_deplacee(connexion: &Connection, conversation: &str) -> Result<(), Probleme> {
    connexion
        .execute(
            "DELETE FROM rappels WHERE conversation = ?1 AND souvenir IN (
                SELECT s.id FROM souvenirs s JOIN conversations c ON c.id = ?1
                WHERE s.ou = 'projet' AND s.projet <> c.projet)",
            params![conversation],
        )
        .sql()?;
    Ok(())
}

/// `conversation` est effacée pour de bon : ce qui ne valait que pour elle part ; le reste, que l'utilisateur voit et peut
/// oublier, ne dit plus d'où il vient. Ses rappels et ses messages à lire partent avec sa ligne.
pub fn conversation_effacee(connexion: &Connection, conversation: &str) -> Result<(), Probleme> {
    for requete in [
        "DELETE FROM souvenirs WHERE conversation = ?1 AND ou = 'conversation'",
        "UPDATE souvenirs SET conversation = NULL, rang = NULL, dit = '', lu = NULL WHERE conversation = ?1",
        "UPDATE souvenirs SET oublie_conversation = NULL, oublie_rang = NULL WHERE oublie_conversation = ?1",
    ] {
        connexion.execute(requete, params![conversation]).sql()?;
    }
    Ok(())
}

/// `projet` est supprimé : ses souvenirs suivent la conversation où ils ont été dits et ne servent plus que là. Elle est rendue
/// de la corbeille, ils y sont ; elle est effacée, ils partent. Ceux qui n'en ont plus partent maintenant.
pub fn projet_supprime(connexion: &Connection, projet: &str) -> Result<(), Probleme> {
    let siens: Vec<String> = {
        let mut requete = connexion
            .prepare("SELECT id FROM souvenirs WHERE projet = ?1 AND conversation IS NOT NULL")
            .sql()?;
        let ids = requete.query_map(params![projet], |ligne| ligne.get(0)).sql()?;
        ids.collect::<rusqlite::Result<Vec<_>>>().sql()?
    };
    connexion
        .execute(
            "UPDATE souvenirs SET ou = 'conversation', projet = NULL WHERE projet = ?1 AND conversation IS NOT NULL",
            params![projet],
        )
        .sql()?;
    for id in &siens {
        faire_sortir(connexion, id)?;
    }
    connexion
        .execute("DELETE FROM souvenirs WHERE projet = ?1", params![projet])
        .sql()?;
    Ok(())
}
