//! La reprise des créations cloud : les comptes (`data/cloud-settings.json`), le registre des dépenses
//! (`data/cloud-spending.json`) et sa marque de registre mis de côté (`data/cloud-spending.set-aside.json`). Les
//! clés (`cloud-keys.json`) vont au coffre avec les autres (règle 6, `cles.rs`) : rien ici ne les lit.
//!
//! Un registre qui ne se lit pas n'est jamais remis à zéro en silence : comme l'ancien serveur, il est dit mis de côté
//! et les créations cloud attendent que l'utilisateur l'ait vu. Il reste dans l'ancien dossier, sous son nom.

use std::collections::HashSet;
use std::path::Path;

use axolithe_core::Probleme;
use axolithe_core::chemins::Dossiers;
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
        "cloud-spending.json illisible : mis de côté, les créations en ligne attendent « J’ai vu »",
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

#[cfg(test)]
mod essais {
    use std::path::PathBuf;

    use super::*;
    use crate::{Base, reglages};

    fn reprendre_ces(fichiers: &[(&str, &str)]) -> (tempfile::TempDir, Base, super::super::Rapport) {
        reprendre_dans(fichiers, &axolithe_core::coffre::CoffreEnMemoire::default())
    }

    fn reprendre_dans(
        fichiers: &[(&str, &str)],
        coffre: &dyn axolithe_core::coffre::Coffre,
    ) -> (tempfile::TempDir, Base, super::super::Rapport) {
        let dossier = tempfile::tempdir().unwrap();
        let data = dossier.path().join("ancien").join("data");
        std::fs::create_dir_all(&data).unwrap();
        for (nom, texte) in fichiers {
            std::fs::write(data.join(nom), texte).unwrap();
        }
        let cible = Dossiers::depuis(dossier.path().join("nouveau"), None, PathBuf::new());
        let faite = super::super::reprendre(&dossier.path().join("ancien"), &cible, coffre).unwrap();
        let base = Base::ouvrir(&faite.base).unwrap();
        // Le dossier en tête : il est lâché après la base (Windows refuse de l’effacer sinon).
        (dossier, base, faite.rapport)
    }

    fn lignes(base: &Base) -> Vec<Value> {
        let connexion = base.tenir();
        let mut requete = connexion
            .prepare("SELECT json FROM depenses_cloud ORDER BY rang")
            .unwrap();
        requete
            .query_map([], |ligne| ligne.get::<_, String>(0))
            .unwrap()
            .map(|texte| serde_json::from_str(&texte.unwrap()).unwrap())
            .collect()
    }

    #[test]
    fn les_comptes_et_le_registre_repris_tels_quels() {
        let registre = json!({ "version": 1, "entries": [
            { "id": "a", "at": "2026-12-14T10:00:00.000Z", "state": "done", "cost": 0.37, "account": "openrouter", "estimate": 0.378, "job": "gen-vid-1", "take": 3 },
            { "id": "b", "at": "2026-12-15T10:00:00.000Z", "state": "sent", "cost": null, "account": "runware", "estimate": 0.41, "job": "t-1", "media": "video" },
            { "pas": "d'identifiant" },
            { "id": "a", "state": "failed" }
        ] });
        let reglages_cloud = json!({ "version": 1, "accounts": { "runware": { "creations": true, "cap": 25, "accord": { "at": "2026-12-01T00:00:00.000Z", "cap": 10 } } }, "via": { "cloud:x": "runware" } });
        let coffre = axolithe_core::coffre::CoffreEnMemoire::default();
        let (_dossier, base, rapport) = reprendre_dans(
            &[
                ("cloud-spending.json", &registre.to_string()),
                ("cloud-settings.json", &reglages_cloud.to_string()),
                ("cloud-keys.json", r#"{ "runware": "rw-secret" }"#),
            ],
            &coffre,
        );
        let lues = lignes(&base);
        assert_eq!(lues.len(), 2);
        // Chaque ligne au caractère près, dans son ordre ; la seconde du même identifiant, jamais lue avant, écartée.
        assert_eq!(lues[0], registre["entries"][0]);
        assert_eq!(lues[1], registre["entries"][1]);
        assert_eq!(rapport.compte(PARTIE, "depenses"), 2);
        assert_eq!(rapport.ecartes(PARTIE), 1);
        let comptes = base.tenir();
        let repris = reglages::lire_dans(&comptes, Cle::Cloud).unwrap().unwrap();
        assert_eq!(repris["accounts"], reglages_cloud["accounts"]);
        assert_eq!(repris["via"], reglages_cloud["via"]);
        assert_eq!(reglages::lire_dans(&comptes, Cle::CloudRegistreDeCote).unwrap(), None);
        // Les clés vont au coffre (règle 6) : jamais dans la base.
        let tout: String = comptes
            .query_row("SELECT group_concat(json) FROM reglages", [], |ligne| ligne.get(0))
            .unwrap();
        assert!(!tout.contains("rw-secret"));
        use axolithe_core::coffre::Coffre as _;
        assert_eq!(
            coffre
                .lire(axolithe_core::coffre::NomDeCle::Runware)
                .unwrap()
                .as_deref(),
            Some("rw-secret")
        );
    }

    #[test]
    fn un_registre_illisible_reste_de_cote_jusqu_a_j_ai_vu() {
        for illisible in [
            r#"{ "version": 1, "entries": [ { "id": "a", "esti"#,
            r#"{ "version": 1, "entries": { "a": { "estimate": 9 } } }"#,
        ] {
            let (_dossier, base, rapport) = reprendre_ces(&[("cloud-spending.json", illisible)]);
            assert!(lignes(&base).is_empty());
            assert_eq!(rapport.ecartes(PARTIE), 1);
            let de_cote = reglages::lire_dans(&base.tenir(), Cle::CloudRegistreDeCote)
                .unwrap()
                .unwrap();
            assert_eq!(de_cote["file"], json!("cloud-spending.json"));
        }
        // Une marque d'avant pas encore vue reste ; illisible, elle attend aussi.
        let marque =
            r#"{ "file": "cloud-spending.bad-2026-12-06T12-00-00-000Z.json", "at": "2026-12-06T12:00:00.000Z" }"#;
        let (_dossier, base, _) = reprendre_ces(&[("cloud-spending.set-aside.json", marque)]);
        let de_cote = reglages::lire_dans(&base.tenir(), Cle::CloudRegistreDeCote)
            .unwrap()
            .unwrap();
        assert_eq!(
            de_cote["file"],
            json!("cloud-spending.bad-2026-12-06T12-00-00-000Z.json")
        );
        let (_dossier, base, _) = reprendre_ces(&[("cloud-spending.set-aside.json", "abîmé")]);
        let de_cote = reglages::lire_dans(&base.tenir(), Cle::CloudRegistreDeCote)
            .unwrap()
            .unwrap();
        assert_eq!(de_cote, json!({ "file": "cloud-spending.set-aside.json", "at": "" }));
    }
}
