//! La reprise des références de l'ancien dossier (`resources/` : un dossier par référence avec `manifest.json`,
//! `source.<ext>` et ses images ; `references.json` : les numéros de chaque projet).
//!
//! Une fiche est relue comme l'ancien serveur la relisait (`Resources.record`) ; une qui ne passe pas est écartée et
//! dite, ses fichiers ne sont pas copiés. Les numéros sont gardés tels quels, et le compteur de chaque projet repart
//! d'où il était : un numéro donné un jour, même à une référence supprimée depuis, n'est jamais redonné. La
//! bibliothèque d'avant les projets (`references.json` version 1) devient celle de Conversations, ses numéros gardés.
//! Une référence sans empreinte (d'avant qu'on la garde) reçoit celle de son fichier.

use std::collections::BTreeMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

use axolithe_core::Probleme;
use axolithe_core::chemins::Dossiers;
use rusqlite::{Transaction, params};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

use super::{Copie, Rapport, entrees, lire_octets};
use crate::Sql;
use crate::aides::fichier_sur;
use crate::{js, references};

const PARTIE: &str = "references";

/// Une référence de l'ancien dossier qui se lit.
struct Ancienne {
    id: String,
    dossier: PathBuf,
    fiche: Map<String, Value>,
    projet: String,
}

/// L'ancien dossier des références, lu : les fiches, les numéros, et ce qui est écarté.
struct Lu {
    fiches: Vec<Ancienne>,
    /// Le prochain numéro et les numéros donnés, par projet.
    numeros: BTreeMap<String, (i64, BTreeMap<String, i64>)>,
    ecarts: Vec<String>,
}

/// Si un fichier est ordinaire, ou pourquoi il est écarté ; un fichier qu'un autre programme tient (son nombre de noms
/// ne se lit pas) est relu un instant, puis arrête la reprise.
fn sur(chemin: &Path, max: u64) -> Result<Result<(), String>, Probleme> {
    match fichier_sur(chemin, max) {
        Ok(_) => return Ok(Ok(())),
        Err(erreur) if !axolithe_core::fichiers::refus_passager(&erreur) => {
            return Ok(Err(format!("fichier non sûr ({erreur})")));
        }
        Err(_) => {}
    }
    lire_octets(chemin)?;
    Ok(fichier_sur(chemin, max)
        .map(|_| ())
        .map_err(|erreur| format!("fichier non sûr ({erreur})")))
}

/// Le JSON d'un fichier ordinaire, ou pourquoi il est écarté ; un fichier qu'un autre programme tient arrête la reprise.
fn json_sur(chemin: &Path, max: u64) -> Result<Result<Value, String>, Probleme> {
    if let Err(raison) = sur(chemin, max)? {
        return Ok(Err(raison));
    }
    Ok(match lire_octets(chemin)? {
        Some(octets) => axolithe_core::json::lire(&octets).map_err(|_| "JSON illisible".to_string()),
        None => Err("fichier absent".to_string()),
    })
}

/// La fiche telle que `Resources.record` l'acceptait.
fn fiche_valide(fiche: &Map<String, Value>, id: &str) -> bool {
    let texte = |cle: &str| fiche.get(cle).and_then(Value::as_str);
    let absent_ou = |cle: &str, regle: &dyn Fn(&Value) -> bool| fiche.get(cle).is_none_or(regle);
    let images_valides = fiche.get("frames").and_then(Value::as_array).is_some_and(|images| {
        images.len() <= 3
            && images.iter().enumerate().all(|(rang, image)| {
                let nom = image.get("file").and_then(Value::as_str).unwrap_or_default();
                nom == format!("frame-{rang}.png") || nom == format!("frame-{rang}.jpg")
            })
    });
    fiche.get("version").and_then(Value::as_i64) == Some(1)
        && texte("id") == Some(id)
        && texte("mime").and_then(references::extension).is_some()
        && fiche.get("enabled").is_some_and(Value::is_boolean)
        && fiche.get("ready").is_some_and(Value::is_boolean)
        && absent_ou("project", &|valeur| valeur.as_str().is_some_and(js::projet_valide))
        && absent_ou("uses", &|valeur| valeur.as_i64().is_some_and(|n| n >= 0))
        && absent_ou("usedAt", &Value::is_string)
        && absent_ou("sha256", &|valeur| {
            valeur.as_str().is_some_and(|texte| {
                texte.len() == 64 && texte.bytes().all(|o| o.is_ascii_digit() || (b'a'..=b'f').contains(&o))
            })
        })
        && absent_ou("origin", &|valeur| {
            valeur.as_str().is_some_and(references::origine_valide)
        })
        && texte("description").is_some_and(|description| js::longueur(description) <= 300)
        && images_valides
        && texte("name").is_some_and(references::nom_valide)
}

/// Les numéros d'un projet tels que `validCounter` les acceptait.
fn compteur(valeur: &Value) -> Option<(i64, BTreeMap<String, i64>)> {
    let prochain = valeur.get("next").and_then(Value::as_i64).filter(|n| *n >= 1)?;
    let ids = valeur.get("ids")?.as_object()?;
    let mut numeros = BTreeMap::new();
    for (id, numero) in ids {
        let numero = numero.as_i64().filter(|n| *n >= 1 && *n < prochain)?;
        if !js::est_uuid(id) || numeros.values().any(|deja| *deja == numero) {
            return None;
        }
        numeros.insert(id.clone(), numero);
    }
    Some((prochain, numeros))
}

fn lire(source: &Path) -> Result<Lu, Probleme> {
    let racine = source.join("resources");
    let mut lu = Lu {
        fiches: Vec::new(),
        numeros: BTreeMap::new(),
        ecarts: Vec::new(),
    };
    let index = racine.join("references.json");
    if index.exists() {
        match json_sur(&index, 2 * 1024 * 1024)? {
            Ok(index) => {
                let projets = match index.get("version").and_then(Value::as_i64) {
                    // La bibliothèque d'avant les projets : celle de Conversations, ses numéros gardés.
                    Some(1) => compteur(&index).map(|compteur| BTreeMap::from([("inbox".to_string(), compteur)])),
                    Some(2) => index.get("projects").and_then(Value::as_object).and_then(|projets| {
                        projets
                            .iter()
                            .map(|(projet, valeur)| {
                                js::projet_valide(projet)
                                    .then(|| compteur(valeur))
                                    .flatten()
                                    .map(|compteur| (projet.clone(), compteur))
                            })
                            .collect()
                    }),
                    _ => None,
                };
                match projets {
                    Some(projets) => lu.numeros = projets,
                    None => lu
                        .ecarts
                        .push("references.json : index des références invalide, numéros redonnés".into()),
                }
            }
            Err(raison) => lu.ecarts.push(format!("references.json : {raison}, numéros redonnés")),
        }
    }
    for (nom, genre) in entrees(&racine).map_err(Probleme::interne)? {
        if !genre.is_dir() || !js::est_uuid(&nom) {
            if nom != "references.json" {
                lu.ecarts.push(format!("resources/{nom} : pas une référence"));
            }
            continue;
        }
        let dossier = racine.join(&nom);
        let fiche = match json_sur(&dossier.join("manifest.json"), 32_768)? {
            Ok(Value::Object(fiche)) if fiche_valide(&fiche, &nom) => fiche,
            Ok(_) => {
                lu.ecarts
                    .push(format!("resources/{nom} : métadonnées de ressource invalides"));
                continue;
            }
            Err(raison) => {
                lu.ecarts.push(format!("resources/{nom}/manifest.json : {raison}"));
                continue;
            }
        };
        let mime = fiche.get("mime").and_then(Value::as_str).unwrap_or_default();
        let original = dossier.join(format!("source.{}", references::extension(mime).unwrap_or_default()));
        if sur(&original, u64::MAX)?.is_err() {
            lu.ecarts.push(format!("resources/{nom} : original absent ou non sûr"));
            continue;
        }
        let projet = fiche
            .get("project")
            .and_then(Value::as_str)
            .unwrap_or("inbox")
            .to_string();
        lu.fiches.push(Ancienne {
            id: nom,
            dossier,
            fiche,
            projet,
        });
    }
    Ok(lu)
}

/// Les fichiers des références qui se lisent : l'original et les images tirées, copiés tels quels.
pub fn medias(source: &Path, cible: &Dossiers, _rapport: &mut Rapport) -> Result<Vec<Copie>, Probleme> {
    let lu = lire(source)?;
    let mut copies = Vec::new();
    for ancienne in &lu.fiches {
        let vers = references::dossier(&cible.donnees).join(&ancienne.id);
        for (nom, genre) in entrees(&ancienne.dossier).map_err(Probleme::interne)? {
            let image = nom
                .strip_prefix("frame-")
                .is_some_and(|reste| reste.ends_with(".png") || reste.ends_with(".jpg"));
            if genre.is_file() && (nom.starts_with("source.") || image) {
                copies.push(Copie {
                    de: ancienne.dossier.join(&nom),
                    vers: vers.join(&nom),
                });
            }
        }
    }
    Ok(copies)
}

fn empreinte(chemin: &Path) -> std::io::Result<String> {
    let mut fichier = fs::File::open(chemin)?;
    let mut empreinte = Sha256::new();
    let mut tampon = vec![0u8; 1 << 20];
    loop {
        let lus = fichier.read(&mut tampon)?;
        if lus == 0 {
            return Ok(hex::encode(empreinte.finalize()));
        }
        empreinte.update(&tampon[..lus]);
    }
}

/// Les fiches des références, leurs numéros et les compteurs des projets.
pub fn reprendre(
    transaction: &Transaction<'_>,
    source: &Path,
    _cible: &Dossiers,
    rapport: &mut Rapport,
) -> Result<(), Probleme> {
    let mut lu = lire(source)?;
    let ecartees = lu
        .ecarts
        .iter()
        .filter(|raison| !raison.starts_with("references.json"))
        .count();
    rapport.compter(PARTIE, "lues", (lu.fiches.len() + ecartees) as u64);
    for raison in lu.ecarts.drain(..) {
        rapport.ecarter(PARTIE, raison);
    }
    rapport.compter(PARTIE, "ecartees", ecartees as u64);
    // Celles sans numéro en reçoivent un après les autres, les plus récentes d'abord (comme `list` les numérotait).
    lu.fiches.sort_by(|a, b| {
        let cree = |ancienne: &Ancienne| {
            ancienne
                .fiche
                .get("createdAt")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string()
        };
        cree(b).cmp(&cree(a))
    });
    let mut prochains: BTreeMap<String, i64> = BTreeMap::new();
    let mut pris: std::collections::BTreeSet<(String, i64)> = std::collections::BTreeSet::new();
    let mut a_numeroter = Vec::new();
    for mut ancienne in lu.fiches {
        if !ancienne.fiche.contains_key("sha256") {
            let mime = ancienne.fiche.get("mime").and_then(Value::as_str).unwrap_or_default();
            let original = ancienne
                .dossier
                .join(format!("source.{}", references::extension(mime).unwrap_or_default()));
            let calculee = empreinte(&original).map_err(Probleme::interne)?;
            ancienne.fiche.insert("sha256".into(), json!(calculee));
        }
        let numero = lu
            .numeros
            .get(&ancienne.projet)
            .and_then(|(_, numeros)| numeros.get(&ancienne.id))
            .copied()
            // Un numéro déjà donné dans ce projet (un index et des fiches qui se contredisent) n'est pas pris deux fois.
            .filter(|numero| pris.insert((ancienne.projet.clone(), *numero)));
        let prochain = prochains
            .entry(ancienne.projet.clone())
            .or_insert_with(|| lu.numeros.get(&ancienne.projet).map_or(1, |(prochain, _)| *prochain));
        match numero {
            Some(numero) => {
                *prochain = (*prochain).max(numero + 1);
                references::ecrire(transaction, &ancienne.fiche, &ancienne.projet, numero)?;
            }
            None => a_numeroter.push(ancienne),
        }
    }
    for ancienne in &a_numeroter {
        let prochain = prochains.entry(ancienne.projet.clone()).or_insert(1);
        let numero = *prochain;
        *prochain += 1;
        references::ecrire(transaction, &ancienne.fiche, &ancienne.projet, numero)?;
    }
    rapport.compter(PARTIE, "renumerotees", a_numeroter.len() as u64);
    // Les compteurs des projets qui n'ont plus de référence comptent aussi : leurs numéros ne reviennent pas.
    for (projet, (prochain, _)) in &lu.numeros {
        let deja = prochains.entry(projet.clone()).or_insert(*prochain);
        *deja = (*deja).max(*prochain);
    }
    for (projet, prochain) in &prochains {
        transaction
            .execute(
                "INSERT INTO compteurs_references (projet, prochain) VALUES (?1, ?2)",
                params![projet, prochain],
            )
            .sql()?;
    }
    let reprises: i64 = transaction
        .query_row("SELECT count(*) FROM references_projet", [], |rangee| rangee.get(0))
        .sql()?;
    rapport.compter(PARTIE, "reprises", reprises as u64);
    Ok(())
}
