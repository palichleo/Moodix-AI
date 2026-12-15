//! La reprise de la Distribution de l'ancien dossier (`distribution/<projet>.json`, `{ schemaVersion, members }`).
//!
//! Chaque membre est repris dans sa forme JSON, à sa place, même s'il ne se lit plus (l'ancien serveur le gardait
//! dans le fichier sans le montrer). Un fichier qui ne se lit pas du tout est écarté et dit : l'ancien serveur ne
//! pouvait plus rien en faire (« La distribution de ce projet ne se lit pas. »), il reste dans l'ancien dossier.

use std::fs;
use std::path::Path;

use moodix_core::Probleme;
use moodix_core::chemins::Dossiers;
use rusqlite::{Transaction, params};
use serde_json::Value;

use super::{Copie, Rapport, entrees};
use crate::aides::sql;
use crate::distribution::verifier_membre;
use crate::{instants, js};

const PARTIE: &str = "distribution";

/// La Distribution n'a pas de média : ses images sont des prises du projet.
pub fn medias(_source: &Path, _cible: &Dossiers, _rapport: &mut Rapport) -> Result<Vec<Copie>, Probleme> {
    Ok(Vec::new())
}

/// Les membres de chaque projet.
pub fn reprendre(
    transaction: &Transaction<'_>,
    source: &Path,
    _cible: &Dossiers,
    rapport: &mut Rapport,
) -> Result<(), Probleme> {
    let racine = source.join("distribution");
    for (nom, genre) in entrees(&racine).map_err(Probleme::interne)? {
        let projet = nom
            .strip_suffix(".json")
            .filter(|projet| genre.is_file() && js::projet_valide(projet));
        let Some(projet) = projet else {
            rapport.ecarter(PARTIE, format!("distribution/{nom} : pas la Distribution d'un projet"));
            continue;
        };
        rapport.compter(PARTIE, "fichiers lus", 1);
        let membres = fs::read_to_string(racine.join(&nom))
            .ok()
            .and_then(|texte| moodix_core::json::lire(texte.as_bytes()).ok())
            .and_then(|valeur| valeur.get("members").and_then(Value::as_array).cloned());
        let Some(membres) = membres else {
            rapport.compter(PARTIE, "fichiers ecartes", 1);
            rapport.ecarter(
                PARTIE,
                format!("distribution/{nom} : la distribution de ce projet ne se lit pas"),
            );
            continue;
        };
        for (rang, membre) in membres.iter().enumerate() {
            let quand = instants::date_gardee(membre.get("updatedAt")).unwrap_or_else(instants::maintenant);
            if verifier_membre(membre, &quand, None).is_err() {
                rapport.compter(PARTIE, "membres illisibles gardes", 1);
            }
            transaction
                .execute(
                    "INSERT INTO distribution (projet, rang, json) VALUES (?1, ?2, ?3)",
                    params![projet, rang as i64, membre.to_string()],
                )
                .map_err(sql)?;
            rapport.compter(PARTIE, "membres repris", 1);
        }
    }
    Ok(())
}
