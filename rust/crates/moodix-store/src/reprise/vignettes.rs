//! La reprise des vignettes de l'ancien dossier (`thumbnails/<clé>.jpg`, `colors.json`, et les films des prises
//! `<clé>.wave.json`, `<clé>.strip.jpg`) : les fichiers copiés sous le même nom, leur version (l'instant de leur
//! écriture, comme l'ancien serveur la lisait) et leurs couleurs dans la table `vignettes`.

use std::path::Path;

use moodix_core::Probleme;
use moodix_core::chemins::Dossiers;
use rusqlite::{Transaction, params};
use serde_json::Value;

use super::{Copie, Rapport, entrees};
use crate::aides::sql;
use crate::vignettes::{self, BANDE, ONDE};

const PARTIE: &str = "vignettes";

/// La clé d'un fichier des vignettes, et s'il est la vignette elle-même.
fn cle_du_fichier(nom: &str) -> Option<(&str, bool)> {
    if let Some(cle) = nom.strip_suffix(ONDE).or_else(|| nom.strip_suffix(BANDE)) {
        return vignettes::cle_valide(cle).then_some((cle, false));
    }
    let cle = nom.strip_suffix(".jpg")?;
    vignettes::cle_valide(cle).then_some((cle, true))
}

/// Les vignettes et les films des prises, copiés sous le même nom.
pub fn medias(source: &Path, cible: &Dossiers, _rapport: &mut Rapport) -> Result<Vec<Copie>, Probleme> {
    let racine = vignettes::dossier(source);
    Ok(entrees(&racine)
        .map_err(Probleme::interne)?
        .into_iter()
        .filter(|(nom, genre)| genre.is_file() && cle_du_fichier(nom).is_some())
        .map(|(nom, _)| Copie {
            de: racine.join(&nom),
            vers: vignettes::dossier(&cible.donnees).join(&nom),
        })
        .collect())
}

/// La version et les couleurs de chaque vignette.
pub fn reprendre(
    transaction: &Transaction<'_>,
    source: &Path,
    _cible: &Dossiers,
    rapport: &mut Rapport,
) -> Result<(), Probleme> {
    let racine = vignettes::dossier(source);
    for (nom, genre) in entrees(&racine).map_err(Probleme::interne)? {
        match cle_du_fichier(&nom) {
            Some((cle, true)) if genre.is_file() => {
                let version = vignettes::instant_du_fichier(&racine.join(&nom)).map_err(Probleme::interne)?;
                transaction
                    .execute(
                        "INSERT INTO vignettes (cle, version) VALUES (?1, ?2)",
                        params![cle, version],
                    )
                    .map_err(sql)?;
                rapport.compter(PARTIE, "reprises", 1);
            }
            Some((_, false)) if genre.is_file() => rapport.compter(PARTIE, "films de prises", 1),
            Some(_) | None if nom == "colors.json" => {}
            Some(_) | None => rapport.ecarter(PARTIE, format!("thumbnails/{nom} : pas une vignette")),
        }
    }
    // Les couleurs : un fichier qui ne se lit pas n'en donne aucune, la page les refait.
    let couleurs = std::fs::read_to_string(racine.join("colors.json"))
        .ok()
        .and_then(|texte| moodix_core::json::lire(texte.as_bytes()).ok())
        .filter(|valeur| valeur.get("version").and_then(Value::as_i64) == Some(1))
        .and_then(|valeur| valeur.get("colors").and_then(Value::as_object).cloned());
    for (cle, valeur) in couleurs.into_iter().flatten() {
        let Some(gardees) = vignettes::couleurs_valides(&valeur).filter(|_| vignettes::cle_valide(&cle)) else {
            rapport.ecarter(PARTIE, format!("colors.json : couleurs de {cle} invalides"));
            continue;
        };
        let texte = serde_json::to_string(&gardees).map_err(Probleme::interne)?;
        transaction
            .execute(
                "INSERT INTO vignettes (cle, version, couleurs) VALUES (?1, NULL, ?2) \
                 ON CONFLICT (cle) DO UPDATE SET couleurs = excluded.couleurs",
                params![cle, texte],
            )
            .map_err(sql)?;
        rapport.compter(PARTIE, "couleurs", 1);
    }
    Ok(())
}
