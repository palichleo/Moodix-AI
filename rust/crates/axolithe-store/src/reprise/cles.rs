//! La reprise des clés et des comptes (règle 6) : `remote-llm-keys.json` (les clés des modèles de chat distants,
//! par connexion), `cloud-keys.json` (les clés qui ne servent qu'à créer, Runware), `huggingface-token` et
//! `chatgpt-account.json` vont dans le coffre du système, jamais dans la base. Les connexions elles-mêmes
//! (`remote-llms.json`, sans clé) vont dans la base, comme un réglage.
//!
//! Les fichiers sont lus, jamais modifiés ; une valeur n'est jamais écrite dans le rapport ni dans le journal (des
//! nombres et des raisons seulement). Une clé déjà dans le coffre y reste : on peut reprendre deux fois. Le coffre
//! est rempli avant la base : une reprise ratée ensuite se relance sans doublon.

use std::collections::HashSet;
use std::fs;
use std::path::Path;

use axolithe_core::coffre::{Coffre, NomDeCle};
use rusqlite::Connection;
use serde_json::Value;
use uuid::Uuid;

use super::{Lu, Rapport, lire_json, lire_octets};
use crate::reglages::{Cle, ecrire_dans};
use axolithe_core::Probleme;

const PARTIE: &str = "cles";
/// Un fichier de clés n'est jamais plus gros.
const MAX: u64 = 1024 * 1024;

/// Les connexions gardées : l'identifiant et le service de chacune, dans leur ordre.
fn connexions(data: &Path) -> Result<Vec<(Uuid, String)>, Probleme> {
    let Lu::Json(gardees) = lire_json(&data.join("remote-llms.json"), 4 * MAX)? else {
        return Ok(Vec::new());
    };
    Ok(gardees
        .get("connections")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|connexion| {
            let id = Uuid::parse_str(connexion.get("id")?.as_str()?).ok()?;
            let preset = connexion.get("preset").and_then(Value::as_str).unwrap_or("custom");
            Some((id, preset.to_string()))
        })
        .collect())
}

/// Range une valeur dans le coffre, sauf si elle y est déjà.
fn ranger(coffre: &dyn Coffre, nom: NomDeCle, valeur: &str, rapport: &mut Rapport) {
    match coffre.lire(nom) {
        Ok(Some(_)) => rapport.compter(PARTIE, "deja-la", 1),
        Ok(None) => match coffre.ecrire(nom, valeur) {
            Ok(()) => rapport.compter(PARTIE, "reprises", 1),
            Err(_) => rapport.ecarter(PARTIE, "coffre : écriture impossible"),
        },
        Err(_) => rapport.ecarter(PARTIE, "coffre : lecture impossible"),
    }
}

/// Un jeton Hugging Face tel que l'ancien serveur le lisait.
fn jeton_valide(jeton: &str) -> bool {
    (8..=200).contains(&jeton.len()) && jeton.bytes().all(|octet| (0x21..=0x7e).contains(&octet))
}

/// Les clés et les comptes de l'ancien dossier des données (`data`) vers le coffre. Un fichier tenu par un autre
/// programme arrête la reprise (comme pour les fiches) : relancée, elle ne refait que ce qui manque.
pub(super) fn vers_le_coffre(data: &Path, coffre: &dyn Coffre, rapport: &mut Rapport) -> Result<(), Probleme> {
    let connues = connexions(data)?;
    match lire_json(&data.join("remote-llm-keys.json"), MAX)? {
        Lu::Json(Value::Object(cles)) => {
            // Un fournisseur de la liste n'a qu'une place au coffre : sa première connexion la prend.
            let mut prises = HashSet::new();
            for (id, preset) in &connues {
                let Some(cle) = cles.get(&id.to_string()) else { continue };
                let Some(cle) = cle.as_str().filter(|cle| !cle.is_empty()) else {
                    rapport.ecarter(PARTIE, "clé de connexion illisible");
                    continue;
                };
                match NomDeCle::de_connexion(preset, *id) {
                    Some(nom) if prises.insert(nom) => ranger(coffre, nom, cle, rapport),
                    Some(_) => rapport.ecarter(PARTIE, "clé d'une seconde connexion du même fournisseur"),
                    None => rapport.ecarter(PARTIE, "clé d'une connexion ChatGPT (son compte est à part)"),
                }
            }
            let sans_connexion = cles
                .keys()
                .filter(|id| !connues.iter().any(|(sien, _)| sien.to_string() == **id))
                .count();
            for _ in 0..sans_connexion {
                rapport.ecarter(PARTIE, "clé sans connexion");
            }
        }
        Lu::Json(_) | Lu::Illisible => rapport.ecarter(PARTIE, "remote-llm-keys.json illisible"),
        Lu::Absent => {}
    }
    match lire_json(&data.join("cloud-keys.json"), MAX)? {
        Lu::Json(Value::Object(cles)) => {
            for (fournisseur, cle) in &cles {
                match (fournisseur.as_str(), cle.as_str().filter(|cle| !cle.is_empty())) {
                    ("runware", Some(cle)) => ranger(coffre, NomDeCle::Runware, cle, rapport),
                    ("runware", None) => rapport.ecarter(PARTIE, "clé Runware illisible"),
                    _ => rapport.ecarter(PARTIE, "clé d'un fournisseur de création inconnu"),
                }
            }
        }
        Lu::Json(_) | Lu::Illisible => rapport.ecarter(PARTIE, "cloud-keys.json illisible"),
        Lu::Absent => {}
    }
    let chemin = data.join("huggingface-token");
    match fs::symlink_metadata(&chemin) {
        Ok(info) if info.is_file() && !info.file_type().is_symlink() && info.len() <= MAX => {
            let texte = lire_octets(&chemin)?.map(|octets| String::from_utf8_lossy(&octets).into_owned());
            match texte.as_deref().map(str::trim) {
                Some(jeton) if jeton_valide(jeton) => ranger(coffre, NomDeCle::HuggingFace, jeton, rapport),
                Some(_) => rapport.ecarter(PARTIE, "huggingface-token illisible"),
                None => {}
            }
        }
        Ok(_) => rapport.ecarter(PARTIE, "huggingface-token illisible"),
        Err(_) => {}
    }
    match lire_json(&data.join("chatgpt-account.json"), MAX)? {
        Lu::Json(compte @ Value::Object(_)) => ranger(coffre, NomDeCle::ChatGpt, &compte.to_string(), rapport),
        Lu::Json(_) | Lu::Illisible => rapport.ecarter(PARTIE, "chatgpt-account.json illisible"),
        Lu::Absent => {}
    }
    Ok(())
}

/// Les connexions (sans leurs clés) dans la base, telles qu'écrites : leur domaine les vérifie en les lisant.
pub(super) fn connexions_dans_la_base(
    connexion: &Connection,
    data: &Path,
    rapport: &mut Rapport,
) -> Result<(), Probleme> {
    match lire_json(&data.join("remote-llms.json"), 4 * MAX)? {
        Lu::Json(gardees @ Value::Object(_)) => {
            ecrire_dans(connexion, Cle::Distants, Some(&gardees))?;
            let nombre = gardees.get("connections").and_then(Value::as_array).map_or(0, Vec::len);
            rapport.compter("reglages", "connexions-distantes", nombre as u64);
        }
        Lu::Json(_) | Lu::Illisible => rapport.ecarter("reglages", "remote-llms.json illisible"),
        Lu::Absent => {}
    }
    Ok(())
}
