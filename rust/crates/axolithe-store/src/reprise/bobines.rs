//! La reprise des bobines de l'ancien dossier (`montages/<projet>/<id>.json`, mises de côté dans
//! `montages/<projet>/corbeille/<id>-<instant>[-n].json`).
//!
//! Chaque bobine est reprise dans son texte exact, champs inconnus compris, même illisible : l'ancien serveur la
//! listait « illisible » sans jamais l'écraser, le nouveau aussi. Une bobine mise de côté garde l'instant que son nom
//! dit (ses 30 jours courent de là), et plusieurs copies d'une même bobine gardent leur ordre. Une bobine n'est plus à
//! aucun projet : le même identifiant dans deux projets, la bobine changée en dernier le garde, l'autre en reçoit un
//! neuf. Les sons apportés de l'ordinateur (`sons/`) sont des fichiers : copiés tels quels, rangés ensemble au lancement
//! suivant (`bobines::d_avant`).

use std::collections::HashMap;
use std::fs;
use std::path::Path;

use axolithe_core::Probleme;
use axolithe_core::chemins::Dossiers;
use rusqlite::{Transaction, params};
use serde_json::Value;

use super::{Copie, Rapport, entrees, lire_octets};
use crate::Sql;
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
    axolithe_core::json::lire(texte.as_bytes())
        .ok()
        .and_then(|valeur| modele::verifier(&valeur, date_du_fichier).ok())
        .and_then(|bobine| bobine.get("updatedAt").and_then(Value::as_str).map(str::to_string))
        .unwrap_or_else(|| date_du_fichier.to_string())
}

/// Une bobine lue, avant de l'écrire dans la base.
struct Reprise {
    projet: String,
    id: String,
    modifie_le: String,
    corbeille_le: Option<String>,
    texte: String,
}

/// Une bobine et ses copies de la corbeille gardent leur identifiant, sauf si un autre projet en a une du même,
/// changée plus tard : elles en reçoivent alors un neuf, dit aussi dans leur texte quand il se lit.
fn departager(reprises: &mut [Reprise]) -> Result<(), Probleme> {
    let mut derniers: HashMap<String, (String, String)> = HashMap::new();
    for une in reprises.iter() {
        let ici = (une.modifie_le.clone(), une.projet.clone());
        let dernier = derniers.entry(une.id.clone()).or_insert_with(|| ici.clone());
        if ici > *dernier {
            *dernier = ici;
        }
    }
    let mut neufs: HashMap<(String, String), String> = HashMap::new();
    for une in reprises.iter_mut() {
        if derniers.get(&une.id).is_none_or(|(_, projet)| *projet == une.projet) {
            continue;
        }
        let neuf = neufs
            .entry((une.projet.clone(), une.id.clone()))
            .or_insert_with(|| uuid::Uuid::new_v4().to_string());
        if let Ok(Value::Object(mut bobine)) = axolithe_core::json::lire(une.texte.as_bytes()) {
            bobine.insert("id".into(), Value::String(neuf.clone()));
            une.texte = serde_json::to_string_pretty(&bobine).map_err(Probleme::interne)?;
        }
        une.id.clone_from(neuf);
    }
    Ok(())
}

/// Les fiches des bobines, ouvertes et mises de côté.
pub fn reprendre(
    transaction: &Transaction<'_>,
    source: &Path,
    _cible: &Dossiers,
    rapport: &mut Rapport,
) -> Result<(), Probleme> {
    let racine = dossier(source);
    let mut reprises = Vec::new();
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
            if axolithe_core::json::lire(texte.as_bytes())
                .ok()
                .and_then(|valeur| modele::verifier(&valeur, &date).ok())
                .is_none()
            {
                rapport.compter(PARTIE, "illisibles", 1);
            }
            reprises.push(Reprise {
                projet: projet.clone(),
                id: id.to_string(),
                modifie_le: modifiee_le(&texte, &date),
                corbeille_le: None,
                texte,
            });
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
            reprises.push(Reprise {
                projet: projet.clone(),
                id,
                modifie_le: modifiee_le(&texte, &date),
                corbeille_le: Some(instant),
                texte,
            });
            rapport.compter(PARTIE, "reprises dans la corbeille", 1);
        }
    }
    departager(&mut reprises)?;
    for une in &reprises {
        transaction
            .execute(
                "INSERT INTO bobines (id, modifie_le, corbeille_le, texte) VALUES (?1, ?2, ?3, ?4)",
                params![une.id, une.modifie_le, une.corbeille_le, une.texte],
            )
            .sql()?;
        transaction
            .execute(
                "INSERT OR IGNORE INTO bobines_d_avant (bobine, projet) VALUES (?1, ?2)",
                params![une.id, une.projet],
            )
            .sql()?;
    }
    Ok(())
}
