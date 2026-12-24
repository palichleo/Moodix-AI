//! La file des créations (format 11) : ce qui attend de se créer sur cet ordinateur, du Studio et des bobines, dans
//! l'ordre. Une ligne change d'état avant que sa création ne parte, avec l'appel sous lequel sa prise sera rangée : un
//! arrêt de Moodix ne la perd ni ne la refait.

use std::collections::BTreeSet;

use moodix_core::{Code, Probleme};
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde_json::Value;

use crate::traces::Lieu;
use crate::{Sql, instants};

/// Les créations qui attendent au plus ; un film compte pour une.
pub const PLACES: usize = 20;
/// Les départs coupés par un arrêt de Moodix, au plus : une création qui l'arrête à chaque fois ne repart pas toujours.
pub const DEPARTS_COUPES: i64 = 2;
/// Les échecs gardés à l'écran, les derniers.
const ECHECS: i64 = 20;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EtatDeLigne {
    Attend,
    EnCours,
    Echec,
}

impl EtatDeLigne {
    pub fn nom(self) -> &'static str {
        match self {
            EtatDeLigne::Attend => "attend",
            EtatDeLigne::EnCours => "encours",
            EtatDeLigne::Echec => "echec",
        }
    }

    fn lire(nom: &str) -> EtatDeLigne {
        match nom {
            "encours" => EtatDeLigne::EnCours,
            "echec" => EtatDeLigne::Echec,
            _ => EtatDeLigne::Attend,
        }
    }
}

/// Une création de la file.
#[derive(Debug, Clone, PartialEq)]
pub struct Ligne {
    pub id: String,
    pub conversation: String,
    pub projet: String,
    pub lieu: Lieu,
    pub etat: EtatDeLigne,
    pub media: String,
    pub modele: String,
    pub prompt: String,
    /// Ce qui est demandé au créateur ; rien pour un plan d'un film, lu dans sa bobine à son départ.
    pub demande: Value,
    /// Le plan qu'elle crée : sa bobine et lui.
    pub plan: Option<(String, String)>,
    /// L'appel de son dernier départ.
    pub appel: Option<String>,
    pub essais: i64,
    pub erreur: Option<String>,
    pub cree_le: String,
}

const COLONNES: &str = "id, conversation, projet, lieu, etat, media, modele, prompt, demande, bobine, plan, appel, \
                        essais, erreur, cree_le";

fn ligne(rangee: &Row<'_>) -> rusqlite::Result<Ligne> {
    let lieu: String = rangee.get(3)?;
    let etat: String = rangee.get(4)?;
    let demande: String = rangee.get(8)?;
    let bobine: Option<String> = rangee.get(9)?;
    let plan: Option<String> = rangee.get(10)?;
    Ok(Ligne {
        id: rangee.get(0)?,
        conversation: rangee.get(1)?,
        projet: rangee.get(2)?,
        lieu: Lieu::lire(&lieu).unwrap_or(Lieu::Studio),
        etat: EtatDeLigne::lire(&etat),
        media: rangee.get(5)?,
        modele: rangee.get(6)?,
        prompt: rangee.get(7)?,
        demande: moodix_core::json::lire(demande.as_bytes()).unwrap_or(Value::Null),
        plan: bobine.zip(plan),
        appel: rangee.get(11)?,
        essais: rangee.get(12)?,
        erreur: rangee.get(13)?,
        cree_le: rangee.get(14)?,
    })
}

/// Ce qu'attend une conversation à la corbeille attend avec elle : ni montré, ni créé, tant qu'elle n'est pas rendue.
const HORS_CORBEILLE: &str = "conversation NOT IN (SELECT id FROM conversations WHERE corbeille_le IS NOT NULL)";

/// Toute la file, dans l'ordre où elle a été demandée.
pub fn toutes(connexion: &Connection) -> Result<Vec<Ligne>, Probleme> {
    let mut requete = connexion
        .prepare(&format!(
            "SELECT {COLONNES} FROM file_creations WHERE {HORS_CORBEILLE} ORDER BY cree_le, rang"
        ))
        .sql()?;
    let lignes = requete.query_map([], ligne).sql()?;
    lignes.collect::<rusqlite::Result<Vec<_>>>().sql()
}

/// Les places prises : une par création, une par film.
fn places(lignes: &[Ligne]) -> usize {
    let mut films = BTreeSet::new();
    lignes
        .iter()
        .filter(|l| l.etat != EtatDeLigne::Echec)
        .filter(|l| l.plan.as_ref().is_none_or(|(bobine, _)| films.insert(bobine.clone())))
        .count()
}

fn inserer(connexion: &Connection, nouvelle: &Ligne) -> Result<(), Probleme> {
    connexion
        .execute(
            "INSERT INTO file_creations (id, conversation, projet, lieu, etat, media, modele, prompt, demande, bobine, \
             plan, cree_le, appel, essais) VALUES (?1, ?2, ?3, ?4, ?12, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?13, ?14)",
            params![
                nouvelle.id,
                nouvelle.conversation,
                nouvelle.projet,
                nouvelle.lieu.nom(),
                nouvelle.media,
                nouvelle.modele,
                nouvelle.prompt,
                nouvelle.demande.to_string(),
                nouvelle.plan.as_ref().map(|(bobine, _)| bobine),
                nouvelle.plan.as_ref().map(|(_, plan)| plan),
                nouvelle.cree_le,
                nouvelle.etat.nom(),
                nouvelle.appel,
                nouvelle.essais,
            ],
        )
        .sql()?;
    Ok(())
}

/// Ajoute des créations au bout de la file, toutes ou aucune ; rend celles ajoutées. Un plan qui y est déjà n'y va pas
/// deux fois ; un plan qui avait échoué quitte son échec.
pub fn ajouter(connexion: &mut Connection, nouvelles: Vec<Ligne>) -> Result<Vec<Ligne>, Probleme> {
    let transaction = connexion.transaction().sql()?;
    let avant = toutes(&transaction)?;
    let mut ajoutees = Vec::new();
    for nouvelle in nouvelles {
        if nouvelle.plan.is_some() {
            if avant
                .iter()
                .any(|l| l.plan == nouvelle.plan && l.etat != EtatDeLigne::Echec)
            {
                continue;
            }
            let (bobine, plan) = nouvelle.plan.clone().unwrap_or_default();
            transaction
                .execute(
                    "DELETE FROM file_creations WHERE bobine = ?1 AND plan = ?2 AND etat = 'echec'",
                    params![bobine, plan],
                )
                .sql()?;
        }
        inserer(&transaction, &nouvelle)?;
        ajoutees.push(nouvelle);
    }
    if !ajoutees.is_empty() && places(&toutes(&transaction)?) > PLACES {
        return Err(Probleme::new(Code::FilePleine).avec("max", PLACES));
    }
    transaction.commit().sql()?;
    Ok(ajoutees)
}

/// Une création du Chat, acceptée, qui attendait déjà son tour ou se crée déjà (`EnCours`, sous son appel) : elle garde
/// sa place, que la file soit pleine ou non.
pub fn recevoir(connexion: &Connection, ligne: &Ligne) -> Result<(), Probleme> {
    inserer(connexion, ligne)
}

/// Ce qui est demandé, écrit de nouveau (l'image suivante d'une série, une proposition refaite).
pub fn redemander(connexion: &Connection, id: &str, demande: &Value) -> Result<(), Probleme> {
    connexion
        .execute(
            "UPDATE file_creations SET demande = ?2 WHERE id = ?1",
            params![id, demande.to_string()],
        )
        .sql()?;
    Ok(())
}

/// La création part sous cet appel : faux si elle n'attend plus (retirée, déjà partie) ou si la file est en pause.
/// `plan` : ce que dit un plan d'un film à cet instant, gardé pour poser sa prise.
pub fn partir(connexion: &Connection, id: &str, appel: &str, plan: Option<&Value>) -> Result<bool, Probleme> {
    let changees = connexion
        .execute(
            "UPDATE file_creations SET etat = 'encours', appel = ?2, essais = essais + 1, \
             demande = coalesce(?3, demande) WHERE id = ?1 AND \
             etat = 'attend' AND NOT EXISTS (SELECT 1 FROM file_creations WHERE etat = 'encours') AND NOT EXISTS \
             (SELECT 1 FROM file_pause WHERE pause = 1)",
            params![id, appel, plan.map(Value::to_string)],
        )
        .sql()?;
    Ok(changees == 1)
}

/// Elle attend de nouveau, à sa place ; `essais` : ses départs coupés jusqu'ici.
pub fn attendre(connexion: &Connection, id: &str, essais: i64) -> Result<(), Probleme> {
    connexion
        .execute(
            "UPDATE file_creations SET etat = 'attend', appel = NULL, erreur = NULL, essais = ?2 WHERE id = ?1",
            params![id, essais],
        )
        .sql()?;
    Ok(())
}

/// Elle ne s'est pas faite : elle reste, avec la raison, jusqu'à ce que l'utilisateur la relance ou la retire.
pub fn echouer(connexion: &Connection, id: &str, erreur: &str) -> Result<(), Probleme> {
    connexion
        .execute(
            "UPDATE file_creations SET etat = 'echec', erreur = ?2 WHERE id = ?1",
            params![id, erreur],
        )
        .sql()?;
    connexion
        .execute(
            "DELETE FROM file_creations WHERE etat = 'echec' AND rang NOT IN \
             (SELECT rang FROM file_creations WHERE etat = 'echec' ORDER BY rang DESC LIMIT ?1)",
            params![ECHECS],
        )
        .sql()?;
    Ok(())
}

/// Elle est faite (ou arrêtée) : sa ligne part.
pub fn finir(connexion: &Connection, id: &str) -> Result<(), Probleme> {
    connexion
        .execute("DELETE FROM file_creations WHERE id = ?1", params![id])
        .sql()?;
    Ok(())
}

/// Retirée par l'utilisateur : jamais celle qui se crée (elle s'arrête, `/api/tools/cancel`).
pub fn retirer(connexion: &Connection, id: &str) -> Result<bool, Probleme> {
    let retirees = connexion
        .execute(
            "DELETE FROM file_creations WHERE id = ?1 AND etat <> 'encours'",
            params![id],
        )
        .sql()?;
    Ok(retirees == 1)
}

/// Un échec relancé : il attend de nouveau, au bout de la file.
pub fn relancer(connexion: &Connection, id: &str) -> Result<bool, Probleme> {
    let relancees = connexion
        .execute(
            "UPDATE file_creations SET etat = 'attend', appel = NULL, erreur = NULL, essais = 0, \
             cree_le = max(?2, (SELECT max(cree_le) FROM file_creations)), \
             rang = (SELECT max(rang) + 1 FROM file_creations) WHERE id = ?1 AND etat = 'echec'",
            params![id, instants::maintenant()],
        )
        .sql()?;
    Ok(relancees == 1)
}

/// Ce qui attend dans un projet qui part le suit, les plans de ses bobines avec elles.
pub(crate) fn deplacer_projet(connexion: &Connection, de: &str, vers: &str) -> Result<(), Probleme> {
    connexion
        .execute(
            "UPDATE file_creations SET projet = ?2 WHERE projet = ?1",
            params![de, vers],
        )
        .sql()?;
    Ok(())
}

/// Les plans d'une bobine qui change d'identifiant en changeant de projet.
pub(crate) fn renommer_la_bobine(connexion: &Connection, projet: &str, de: &str, vers: &str) -> Result<(), Probleme> {
    connexion
        .execute(
            "UPDATE file_creations SET bobine = ?3 WHERE projet = ?1 AND bobine = ?2",
            params![projet, de, vers],
        )
        .sql()?;
    Ok(())
}

/// Tout ce qui attend ou a échoué s'en va ; celle qui se crée finit.
pub fn vider(connexion: &Connection) -> Result<(), Probleme> {
    connexion
        .execute(
            &format!("DELETE FROM file_creations WHERE etat <> 'encours' AND {HORS_CORBEILLE}"),
            [],
        )
        .sql()?;
    Ok(())
}

pub fn en_pause(connexion: &Connection) -> Result<bool, Probleme> {
    Ok(connexion
        .query_row("SELECT pause FROM file_pause WHERE id = 1", [], |ligne| {
            ligne.get::<_, bool>(0)
        })
        .optional()
        .sql()?
        .unwrap_or(false))
}

pub fn mettre_en_pause(connexion: &Connection, pause: bool) -> Result<(), Probleme> {
    connexion
        .execute(
            "INSERT INTO file_pause (id, pause) VALUES (1, ?1) ON CONFLICT (id) DO UPDATE SET pause = excluded.pause",
            params![pause],
        )
        .sql()?;
    Ok(())
}

#[cfg(test)]
mod essais;
