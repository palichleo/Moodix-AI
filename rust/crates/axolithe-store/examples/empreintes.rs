//! Les comptes et les empreintes de ce qu'une base reprise donne à lire, comme `ancien.mjs` les fait de l'ancien
//! dossier avec l'ancien code : pour vérifier une reprise sur de vraies données sans jamais en montrer le contenu.
//!
//! `cargo run -p axolithe-store --example empreintes -- <dossier des données> <fichier de sortie>`

use std::collections::BTreeMap;
use std::path::PathBuf;

use axolithe_store::prises::{self, Session};
use axolithe_store::{Base, conversations, projets};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

fn h(valeur: &Value) -> String {
    hex::encode(Sha256::digest(valeur.to_string().as_bytes()))
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut arguments = std::env::args().skip(1);
    let donnees = PathBuf::from(arguments.next().ok_or("dossier des données ?")?);
    let sortie = PathBuf::from(arguments.next().ok_or("fichier de sortie ?")?);
    let base = Base::ouvrir(&donnees.join("axolithe.sqlite"))?;
    let connexion = base.tenir();
    let session = Session::default();
    let historique = donnees.join("history");
    let mut empreintes: BTreeMap<String, String> = BTreeMap::new();
    let mut comptes: BTreeMap<&str, usize> = BTreeMap::new();
    empreintes.insert("projets".into(), h(&json!(projets::liste(&connexion)?)));
    let liste = conversations::liste(&connexion)?;
    comptes.insert("conversations", liste.len());
    comptes.insert("illisibles", 0);
    for resume in &liste {
        let id = resume["id"].as_str().unwrap_or_default();
        empreintes.insert(format!("resume/{id}"), h(resume));
        let lue = match conversations::lire(&connexion, &historique, id) {
            Ok(lue) => h(&lue),
            Err(probleme) => format!("erreur {} {}", probleme.statut, probleme.texte()),
        };
        empreintes.insert(format!("lue/{id}"), lue);
    }
    let corbeille = conversations::corbeille(&connexion)?;
    comptes.insert("corbeille", corbeille.len());
    for element in &corbeille {
        empreintes.insert(
            format!("corbeille/{}", element["id"].as_str().unwrap_or_default()),
            h(element),
        );
    }
    let ids: Vec<String> = {
        let mut requete = connexion.prepare("SELECT DISTINCT conversation FROM creations ORDER BY conversation")?;
        requete
            .query_map([], |ligne| ligne.get(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?
    };
    let (mut creations, mut sorties) = (0, 0);
    for id in ids {
        let liste = prises::liste(&connexion, &session, &id, false, false)?;
        if liste.is_empty() {
            continue;
        }
        creations += liste.len();
        sorties += liste
            .iter()
            .flat_map(|creation| creation["outputs"].as_array().cloned().unwrap_or_default())
            .filter(|sortie| sortie.get("removed").is_none())
            .count();
        let valeur = Value::Array(liste.into_iter().map(Value::Object).collect());
        empreintes.insert(format!("galerie/{id}"), h(&valeur));
    }
    comptes.insert("creations", creations);
    comptes.insert("sorties", sorties);
    let entrees = prises::corbeille(&connexion, None)?;
    comptes.insert("prisesCorbeille", entrees.len());
    for entree in &entrees {
        empreintes.insert(
            format!("prise-corbeille/{}", entree["id"].as_str().unwrap_or_default()),
            h(entree),
        );
    }
    let mut compteurs = serde_json::Map::new();
    {
        let mut requete = connexion.prepare("SELECT projet, dernier FROM compteurs_prises ORDER BY projet")?;
        for ligne in requete.query_map([], |ligne| Ok((ligne.get::<_, String>(0)?, ligne.get::<_, i64>(1)?)))? {
            let (projet, dernier) = ligne?;
            compteurs.insert(projet, json!(dernier));
        }
    }
    empreintes.insert("compteurs".into(), h(&Value::Object(compteurs)));
    let mut effaces: BTreeMap<String, Vec<i64>> = BTreeMap::new();
    {
        let mut requete = connexion.prepare("SELECT projet, prise FROM prises_effacees ORDER BY projet, prise")?;
        for ligne in requete.query_map([], |ligne| Ok((ligne.get::<_, String>(0)?, ligne.get::<_, i64>(1)?)))? {
            let (projet, prise) = ligne?;
            effaces.entry(projet).or_default().push(prise);
        }
    }
    empreintes.insert("effaces".into(), h(&json!(effaces)));
    let journal: i64 = connexion.query_row("SELECT COUNT(*) FROM journal", [], |ligne| ligne.get(0))?;
    comptes.insert("journal", journal as usize);
    std::fs::write(
        &sortie,
        serde_json::to_string_pretty(&json!({ "comptes": comptes, "empreintes": empreintes }))?,
    )?;
    println!("{}", json!(comptes));
    Ok(())
}
