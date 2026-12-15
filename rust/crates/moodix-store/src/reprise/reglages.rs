//! La reprise des réglages (`data/config.json`, `preferences.json`, `generation.json`, `global-context.json`,
//! `models.json`), des
//! projets (`data/projects.json`) et du journal des conversations (`data/history-journal.jsonl`).

use std::fs;
use std::path::Path;

use moodix_core::Probleme;
use moodix_core::chemins::Dossiers;
use rusqlite::{Connection, params};
use serde_json::{Value, json};

use super::{Lu, Rapport, dossier_data, lire_json};
use crate::js::{self, espace, longueur};
use crate::reglages::{Cle, ecrire_dans};
use crate::{Sql, conversations, preferences, projets};

const PARTIE: &str = "reglages";

pub(super) fn reprendre(
    connexion: &Connection,
    ancien: &Path,
    _cible: &Dossiers,
    rapport: &mut Rapport,
) -> Result<(), Probleme> {
    let data = dossier_data(ancien);
    // Les réglages du modèle de chat et de la génération, et « Vos LLM », tels qu'écrits : leurs domaines les
    // vérifient en les lisant (moodix-models::bibliotheque pour models.json, ses chemins retrouvés s'ils ont bougé).
    for (nom, cle) in [
        ("config.json", Cle::Config),
        ("generation.json", Cle::Generation),
        ("models.json", Cle::Modeles),
    ] {
        match lire_json(&data.join(nom), 4 * 1024 * 1024)? {
            Lu::Json(valeur @ Value::Object(_)) => {
                ecrire_dans(connexion, cle, Some(&valeur))?;
                rapport.compter(PARTIE, cle.nom(), 1);
            }
            Lu::Json(_) | Lu::Illisible => rapport.ecarter(PARTIE, format!("{nom} illisible")),
            Lu::Absent => {}
        }
    }
    match lire_json(&data.join("preferences.json"), 1024 * 1024)? {
        Lu::Json(valeur) => {
            ecrire_dans(connexion, Cle::Preferences, Some(&preferences::relire(Some(&valeur))))?;
            rapport.compter(PARTIE, "preferences", 1);
        }
        Lu::Illisible => rapport.ecarter(PARTIE, "preferences.json illisible"),
        Lu::Absent => {}
    }
    match lire_json(&data.join("global-context.json"), 100_000)? {
        Lu::Json(valeur) => match conversations::consignes(valeur.get("instructions")) {
            Ok(consignes) => {
                ecrire_dans(connexion, Cle::Consignes, Some(&json!(consignes)))?;
                rapport.compter(PARTIE, "consignes", 1);
            }
            Err(_) => rapport.ecarter(PARTIE, "global-context.json invalide"),
        },
        Lu::Illisible => rapport.ecarter(PARTIE, "global-context.json illisible"),
        Lu::Absent => {}
    }
    projets_repris(connexion, &data, rapport)?;
    journal_repris(connexion, &data, rapport)
}

/// Les projets, dans l'ordre de la liste. Une liste que l'ancien serveur refusait (doublons, pas de
/// « Conversations », plus de 1 000) est écartée entière : il n'en lisait aucun.
fn projets_repris(connexion: &Connection, data: &Path, rapport: &mut Rapport) -> Result<(), Probleme> {
    const PARTIE: &str = "projets";
    let liste = match lire_json(&data.join("projects.json"), 512 * 1024)? {
        Lu::Json(Value::Array(liste)) => liste,
        Lu::Absent => return Ok(()),
        Lu::Json(_) | Lu::Illisible => {
            rapport.ecarter(PARTIE, "projects.json illisible");
            return Ok(());
        }
    };
    let ids: Vec<Option<&str>> = liste
        .iter()
        .map(|projet| projet.get("id").and_then(Value::as_str))
        .collect();
    let uniques: std::collections::HashSet<_> = ids.iter().collect();
    let valables = liste.len() <= 1000
        && uniques.len() == ids.len()
        && ids.contains(&Some(projets::INBOX))
        && liste.iter().all(|projet| {
            let id = projet.get("id").and_then(Value::as_str).unwrap_or_default();
            let nom = projet
                .get("name")
                .and_then(Value::as_str)
                .map(|nom| nom.trim_matches(espace));
            js::projet_valide(id) && nom.is_some_and(|nom| !nom.is_empty() && longueur(nom) <= 80)
        });
    if !valables {
        rapport.ecarter(PARTIE, "liste des projets invalide");
        return Ok(());
    }
    for (rang, projet) in liste.iter().enumerate() {
        let id = projet["id"].as_str().unwrap_or_default();
        let nom = projet["name"].as_str().unwrap_or_default().trim_matches(espace);
        connexion
            .execute(
                "INSERT INTO projets (id, nom, rang) VALUES (?1, ?2, ?3)
                 ON CONFLICT (id) DO UPDATE SET nom = excluded.nom, rang = excluded.rang",
                params![id, nom, rang as i64],
            )
            .sql()?;
        rapport.compter(PARTIE, "repris", 1);
    }
    Ok(())
}

/// Le journal des conversations, ligne par ligne ; une ligne qui n'est pas du JSON est écartée.
fn journal_repris(connexion: &Connection, data: &Path, rapport: &mut Rapport) -> Result<(), Probleme> {
    const PARTIE: &str = "journal";
    let Ok(texte) = fs::read_to_string(data.join("history-journal.jsonl")) else {
        return Ok(());
    };
    for ligne in texte.split('\n').filter(|ligne| !ligne.is_empty()) {
        let Ok(lue) = moodix_core::json::lire(ligne.as_bytes()) else {
            rapport.ecarter(PARTIE, "ligne illisible");
            continue;
        };
        let le = lue.get("date").and_then(Value::as_str).unwrap_or_default();
        let evenement = lue.get("event").and_then(Value::as_str).unwrap_or_default();
        connexion
            .execute(
                "INSERT INTO journal (le, evenement, conversation, json) VALUES (?1, ?2, ?3, ?4)",
                params![le, evenement, lue.get("id").and_then(Value::as_str), lue.to_string()],
            )
            .sql()?;
        rapport.compter(PARTIE, "lignes", 1);
    }
    Ok(())
}
