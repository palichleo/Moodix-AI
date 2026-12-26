//! Ce que la mémoire devient quand ses conversations changent : une est coupée ou reprise (« Modifier »), une est effacée pour
//! de bon, un projet est supprimé.

use axolithe_core::Probleme;
use rusqlite::{Connection, Params, params};
use serde_json::Value;

use super::rappels::faire_sortir;
use crate::Sql;
use crate::messages::ecrit_par_l_utilisateur;

/// Les messages de `conversation` passent de `avant` à `apres` : ce qui tient à un message de l'utilisateur le suit à son
/// nouveau rang, et part avec lui quand il n'y est plus ou qu'il dit autre chose, les souvenirs qui en venaient compris, où
/// qu'ils servent. Vrai : des souvenirs sont partis.
pub fn les_messages(
    connexion: &Connection,
    conversation: &str,
    avant: &[Value],
    apres: &[Value],
) -> Result<bool, Probleme> {
    let mut oublies = false;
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
            "UPDATE souvenirs SET oublie_conversation = NULL, oublie_rang = NULL
                WHERE oublie_conversation = ?1 AND oublie_rang >= ?2",
        ] {
            connexion.execute(requete, params![conversation, depuis]).sql()?;
        }
        oublies = retirer(connexion, conversation, depuis)?;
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
    Ok(oublies)
}

/// Efface les souvenirs que `conversation` a donnés à partir du rang `depuis`. Un souvenir que l'un d'eux avait remplacé, et dont
/// le message est toujours là, revient en service.
fn retirer(connexion: &Connection, conversation: &str, depuis: i64) -> Result<bool, Probleme> {
    const PARTIS: &str = "(SELECT id FROM souvenirs WHERE conversation = ?1 AND rang >= ?2)";
    // De proche en proche : remplacé par un parti lui-même remplacé, il l'est maintenant par ce dernier.
    let detacher = format!(
        "UPDATE souvenirs SET remplace_par =
            (SELECT suivant.remplace_par FROM souvenirs suivant WHERE suivant.id = souvenirs.remplace_par)
         WHERE remplace_par IN {PARTIS} AND id NOT IN {PARTIS}"
    );
    while connexion.execute(&detacher, params![conversation, depuis]).sql()? > 0 {}
    taire(connexion, PARTIS, params![conversation, depuis])?;
    let partis = connexion
        .execute(
            "DELETE FROM souvenirs WHERE conversation = ?1 AND rang >= ?2",
            params![conversation, depuis],
        )
        .sql()?;
    Ok(partis > 0)
}

/// Les mots des souvenirs `partis` ne se redisent pas dans ce qu'une correction rappelle d'avant elle.
fn taire(connexion: &Connection, partis: &str, valeurs: impl Params) -> Result<(), Probleme> {
    connexion
        .execute(
            &format!(
                "UPDATE rappels SET avant = NULL WHERE avant IN (
                    SELECT texte FROM souvenirs WHERE id IN {partis}
                    UNION SELECT lu FROM souvenirs WHERE lu IS NOT NULL AND id IN {partis})"
            ),
            valeurs,
        )
        .sql()?;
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

/// `conversation` est effacée pour de bon. `par_l_utilisateur` : tous les souvenirs qui en viennent partent, où qu'ils servent, et
/// ceux qu'ils avaient remplacés. Après son temps dans la corbeille : ce qui ne valait que pour elle part ; le reste, que
/// l'utilisateur voit et peut oublier, ne dit plus d'où il vient. Ses rappels et ses messages à lire partent avec sa ligne.
/// Vrai : des souvenirs sont partis.
pub fn conversation_effacee(
    connexion: &Connection,
    conversation: &str,
    par_l_utilisateur: bool,
) -> Result<bool, Probleme> {
    let partis =
        "(WITH RECURSIVE partis(id) AS (SELECT id FROM souvenirs WHERE conversation = ?1 AND (?2 OR ou = 'conversation')
            UNION SELECT s.id FROM souvenirs s JOIN partis p ON s.remplace_par = p.id) SELECT id FROM partis)";
    taire(connexion, partis, params![conversation, par_l_utilisateur])?;
    let effaces = connexion
        .execute(
            &format!("DELETE FROM souvenirs WHERE id IN {partis}"),
            params![conversation, par_l_utilisateur],
        )
        .sql()?;
    for requete in [
        "UPDATE souvenirs SET conversation = NULL, rang = NULL, dit = '', lu = NULL WHERE conversation = ?1",
        "UPDATE souvenirs SET oublie_conversation = NULL, oublie_rang = NULL WHERE oublie_conversation = ?1",
    ] {
        connexion.execute(requete, params![conversation]).sql()?;
    }
    Ok(effaces > 0)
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
