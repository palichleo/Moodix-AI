//! La reprise des créations cloud : les comptes (`data/cloud-settings.json`), le registre des dépenses
//! (`data/cloud-spending.json`) et sa marque de registre mis de côté (`data/cloud-spending.set-aside.json`). Les
//! clés (`cloud-keys.json`) vont au coffre avec les autres (règle 6) : rien ici ne les lit.
//!
//! Un registre qui ne se lit pas n'est jamais remis à zéro en silence : comme l'ancien serveur, il est dit mis de côté
//! et les créations cloud attendent que l'utilisateur l'ait vu. Il reste dans l'ancien dossier, sous son nom.

use std::collections::HashSet;
use std::path::Path;

use moodix_core::Probleme;
use moodix_core::chemins::Dossiers;
use rusqlite::{Connection, params};
use serde_json::{Value, json};

use super::{Lu, Rapport, dossier_data, lire_json};
use crate::reglages::{Cle, ecrire_dans};
use crate::{Sql, instants};

const PARTIE: &str = "cloud";
/// Les lignes gardées par le registre (`KEEP`).
pub const LIGNES_GARDEES: usize = 5000;

pub(super) fn reprendre(
    connexion: &Connection,
    ancien: &Path,
    _cible: &Dossiers,
    rapport: &mut Rapport,
) -> Result<(), Probleme> {
    let data = dossier_data(ancien);
    // Les comptes : un fichier illisible valait « aucun réglage » pour l'ancien serveur.
    match lire_json(&data.join("cloud-settings.json"), 1024 * 1024)? {
        Lu::Json(Value::Object(reglages)) => {
            let comptes = reglages
                .get("accounts")
                .filter(|comptes| comptes.is_object())
                .cloned()
                .unwrap_or_else(|| json!({}));
            let via = reglages
                .get("via")
                .filter(|via| via.is_object())
                .cloned()
                .unwrap_or_else(|| json!({}));
            ecrire_dans(
                connexion,
                Cle::Cloud,
                Some(&json!({ "version": 1, "accounts": comptes, "via": via })),
            )?;
            rapport.compter(PARTIE, "comptes", 1);
        }
        Lu::Json(_) | Lu::Illisible => rapport.ecarter(PARTIE, "cloud-settings.json illisible"),
        Lu::Absent => {}
    }
    let mut de_cote = match lire_json(&data.join("cloud-spending.set-aside.json"), 64 * 1024)? {
        Lu::Json(marque) => marque.get("file").and_then(Value::as_str).map(|fichier| {
            json!({
                "file": fichier,
                "at": marque.get("at").map(texte_js).unwrap_or_default(),
            })
        }),
        // Une marque illisible attend aussi d'être vue.
        Lu::Illisible => Some(json!({ "file": "cloud-spending.set-aside.json", "at": "" })),
        Lu::Absent => None,
    };
    match lire_json(&data.join("cloud-spending.json"), 64 * 1024 * 1024)? {
        Lu::Json(registre) => match registre.get("entries").and_then(Value::as_array) {
            Some(lignes) => lignes_reprises(connexion, lignes, rapport)?,
            None => de_cote = Some(mis_de_cote(rapport)),
        },
        Lu::Illisible => de_cote = Some(mis_de_cote(rapport)),
        Lu::Absent => {}
    }
    if let Some(de_cote) = de_cote {
        ecrire_dans(connexion, Cle::CloudRegistreDeCote, Some(&de_cote))?;
    }
    Ok(())
}

/// `String(value)` de JavaScript pour une date gardée.
fn texte_js(valeur: &Value) -> String {
    match valeur {
        Value::String(texte) => texte.clone(),
        Value::Null => "null".into(),
        autre @ (Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_)) => autre.to_string(),
    }
}

fn mis_de_cote(rapport: &mut Rapport) -> Value {
    rapport.ecarter(
        PARTIE,
        "cloud-spending.json illisible : mis de côté, les créations cloud attendent « J’ai vu »",
    );
    json!({ "file": "cloud-spending.json", "at": instants::maintenant() })
}

/// Les lignes dans leur ordre, chacune dans sa forme JSON ; une ligne sans identifiant était ignorée par l'ancien
/// serveur, une seconde du même identifiant ne lui était jamais lue.
fn lignes_reprises(connexion: &Connection, lignes: &[Value], rapport: &mut Rapport) -> Result<(), Probleme> {
    let lisibles: Vec<&Value> = lignes
        .iter()
        .filter(|ligne| ligne.get("id").is_some_and(Value::is_string))
        .collect();
    let debut = lisibles.len().saturating_sub(LIGNES_GARDEES);
    let mut vues = HashSet::new();
    let mut reprises = 0;
    for ligne in &lisibles[debut..] {
        let id = ligne.get("id").and_then(Value::as_str).unwrap_or_default();
        if !vues.insert(id.to_owned()) {
            rapport.ecarter(PARTIE, format!("ligne du registre en double : {id}"));
            continue;
        }
        connexion
            .execute(
                "INSERT INTO depenses_cloud (id, json) VALUES (?1, ?2)",
                params![id, ligne.to_string()],
            )
            .sql()?;
        reprises += 1;
    }
    rapport.compter(PARTIE, "depenses", reprises);
    Ok(())
}
