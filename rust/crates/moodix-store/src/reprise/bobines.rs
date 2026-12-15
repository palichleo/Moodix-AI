//! La reprise des bobines de l'ancien dossier (`montages/<projet>/<id>.json`, mises de côté dans
//! `montages/<projet>/corbeille/<id>-<instant>[-n].json`).
//!
//! Chaque bobine est reprise dans son texte exact, champs inconnus compris, même illisible : l'ancien serveur la
//! listait « illisible » sans jamais l'écraser, le nouveau aussi. Une bobine mise de côté garde l'instant que son nom
//! dit (ses 30 jours courent de là), et plusieurs copies d'une même bobine gardent leur ordre. Les sons apportés de
//! l'ordinateur (`sons/`) sont des fichiers : copiés tels quels, lus par l'étape 7.

use std::fs;
use std::path::Path;

use moodix_core::Probleme;
use moodix_core::chemins::Dossiers;
use rusqlite::{Transaction, params};
use serde_json::Value;

use super::{Copie, Rapport, entrees, lire_octets};
use crate::aides::sql;
use crate::bobines::modele;
use crate::{instants, js};

const PARTIE: &str = "bobines";

/// Le dossier des bobines d'un dossier de données.
fn dossier(donnees: &Path) -> std::path::PathBuf {
    donnees.join("montages")
}

/// Le nom d'une copie mise de côté : l'identifiant, l'instant (UTC, à la seconde) et le rang de la copie.
fn mise_de_cote(nom: &str) -> Option<(String, String, Vec<u64>)> {
    let sans = nom.strip_suffix(".json")?;
    let (id, reste) = (sans.get(..36)?, sans.get(36..)?);
    let reste = reste.strip_prefix('-')?;
    let mut morceaux = reste.split('-');
    let instant = morceaux.next()?;
    if !js::est_uuid(id) || instant.len() != 14 || !instant.bytes().all(|o| o.is_ascii_digit()) {
        return None;
    }
    let rangs = morceaux
        .map(|morceau| {
            (!morceau.is_empty() && morceau.bytes().all(|o| o.is_ascii_digit()))
                .then(|| morceau.parse().ok())
                .flatten()
        })
        .collect::<Option<Vec<u64>>>()?;
    let iso = format!(
        "{}-{}-{}T{}:{}:{}.000Z",
        &instant[..4],
        &instant[4..6],
        &instant[6..8],
        &instant[8..10],
        &instant[10..12],
        &instant[12..14]
    );
    instants::ms(&iso)?;
    Some((id.to_string(), iso, rangs))
}

/// Les sons apportés de l'ordinateur pour les bobines de chaque projet : copiés tels quels.
pub fn medias(source: &Path, cible: &Dossiers, _rapport: &mut Rapport) -> Result<Vec<Copie>, Probleme> {
    let mut copies = Vec::new();
    for (projet, genre) in entrees(&dossier(source)).map_err(Probleme::interne)? {
        if !genre.is_dir() || !js::projet_valide(&projet) {
            continue;
        }
        let sons = dossier(source).join(&projet).join("sons");
        for (nom, genre) in entrees(&sons).map_err(Probleme::interne)? {
            if genre.is_file() {
                copies.push(Copie {
                    de: sons.join(&nom),
                    vers: dossier(&cible.donnees).join(&projet).join("sons").join(&nom),
                });
            }
        }
    }
    Ok(copies)
}

/// Le texte d'un fichier de bobine et l'instant de son dernier changement, ou pourquoi il est écarté ; un fichier
/// qu'un autre programme tient arrête la reprise.
fn lire_fichier(chemin: &Path) -> Result<Result<(String, String), String>, Probleme> {
    let Some(octets) = lire_octets(chemin)? else {
        return Ok(Err("fichier absent".to_string()));
    };
    let Ok(texte) = String::from_utf8(octets) else {
        return Ok(Err("texte qui n'est pas de l'UTF-8".to_string()));
    };
    let change = match fs::metadata(chemin).and_then(|infos| infos.modified()) {
        Ok(change) => change,
        Err(erreur) => return Ok(Err(erreur.to_string())),
    };
    let ms = change
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |duree| i64::try_from(duree.as_millis()).unwrap_or(0));
    Ok(Ok((texte, instants::iso(ms))))
}

/// Ce que la liste dira de sa date : son `updatedAt` s'il se lit, sinon la date de son ancien fichier.
fn modifiee_le(texte: &str, date_du_fichier: &str) -> String {
    moodix_core::json::lire(texte.as_bytes())
        .ok()
        .and_then(|valeur| modele::verifier(&valeur, date_du_fichier).ok())
        .and_then(|bobine| bobine.get("updatedAt").and_then(Value::as_str).map(str::to_string))
        .unwrap_or_else(|| date_du_fichier.to_string())
}

/// Les fiches des bobines, ouvertes et mises de côté.
pub fn reprendre(
    transaction: &Transaction<'_>,
    source: &Path,
    _cible: &Dossiers,
    rapport: &mut Rapport,
) -> Result<(), Probleme> {
    let racine = dossier(source);
    for (projet, genre) in entrees(&racine).map_err(Probleme::interne)? {
        if !genre.is_dir() || !js::projet_valide(&projet) {
            rapport.ecarter(PARTIE, format!("montages/{projet} : pas un dossier de projet"));
            continue;
        }
        let ici = racine.join(&projet);
        for (nom, genre) in entrees(&ici).map_err(Probleme::interne)? {
            if genre.is_dir() && (nom == "corbeille" || nom == "sons") {
                continue;
            }
            let id = nom
                .strip_suffix(".json")
                .filter(|id| js::est_uuid(id) && genre.is_file());
            let Some(id) = id else {
                rapport.ecarter(PARTIE, format!("montages/{projet}/{nom} : pas une bobine"));
                continue;
            };
            rapport.compter(PARTIE, "lues", 1);
            let (texte, date) = match lire_fichier(&ici.join(&nom))? {
                Ok(lu) => lu,
                Err(raison) => {
                    rapport.compter(PARTIE, "ecartees", 1);
                    rapport.ecarter(PARTIE, format!("montages/{projet}/{nom} : {raison}"));
                    continue;
                }
            };
            if moodix_core::json::lire(texte.as_bytes())
                .ok()
                .and_then(|valeur| modele::verifier(&valeur, &date).ok())
                .is_none()
            {
                rapport.compter(PARTIE, "illisibles", 1);
            }
            transaction
                .execute(
                    "INSERT INTO bobines (id, projet, modifie_le, texte) VALUES (?1, ?2, ?3, ?4)",
                    params![id, projet, modifiee_le(&texte, &date), texte],
                )
                .map_err(sql)?;
            rapport.compter(PARTIE, "reprises", 1);
        }
        let corbeille = ici.join("corbeille");
        let mut mises = Vec::new();
        for (nom, genre) in entrees(&corbeille).map_err(Probleme::interne)? {
            match mise_de_cote(&nom).filter(|_| genre.is_file()) {
                Some((id, instant, rangs)) => mises.push((instant, rangs, id, nom)),
                None => rapport.ecarter(
                    PARTIE,
                    format!("montages/{projet}/corbeille/{nom} : pas une bobine mise de côté"),
                ),
            }
        }
        // Dans l'ordre où elles ont été mises de côté : la dernière revient d'abord.
        mises.sort();
        for (instant, _, id, nom) in mises {
            rapport.compter(PARTIE, "lues dans la corbeille", 1);
            let (texte, date) = match lire_fichier(&corbeille.join(&nom))? {
                Ok(lu) => lu,
                Err(raison) => {
                    rapport.compter(PARTIE, "ecartees", 1);
                    rapport.ecarter(PARTIE, format!("montages/{projet}/corbeille/{nom} : {raison}"));
                    continue;
                }
            };
            transaction
                .execute(
                    "INSERT INTO bobines (id, projet, modifie_le, corbeille_le, texte) VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![id, projet, modifiee_le(&texte, &date), instant, texte],
                )
                .map_err(sql)?;
            rapport.compter(PARTIE, "reprises dans la corbeille", 1);
        }
    }
    Ok(())
}
