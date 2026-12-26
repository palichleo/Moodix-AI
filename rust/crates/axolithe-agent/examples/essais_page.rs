//! Pour les essais de la page, les mêmes vérifications que fait le serveur Rust sur une bobine
//! et sur un modèle enregistré. Entrée et réponse en JSON, sans lancer de serveur ni de moteur.

use std::io::{self, Read};
use std::path::Path;

use axolithe_agent::creation::{mots_du_plan, resultat_studio};
use axolithe_models::familles;
use axolithe_models::workflows::regles;
use axolithe_store::bobines::modele;
use serde_json::{Value, json};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut entree = Vec::new();
    io::stdin().read_to_end(&mut entree)?;
    let demande: Value = serde_json::from_slice(&entree)?;
    let texte = |champ: &str| demande[champ].as_str().unwrap_or_default();
    let familles = || familles::lire(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../runner/families"));
    let reponse = match texte("action") {
        "bobine" => Value::Object(modele::nouvelle(
            texte("name"),
            texte("format"),
            texte("id"),
            texte("now"),
        )?),
        "verifier" => Value::Object(modele::verifier(&demande["montage"], texte("now"))?),
        "empreinte" => json!(regles::empreinte(&demande["workflow"])),
        "verifier_lot" => {
            let liste = demande["montages"].as_array().ok_or("liste de bobines attendue")?;
            if let Some((index, erreur)) = liste.iter().enumerate().find_map(|(index, bobine)| {
                modele::verifier(bobine, texte("now"))
                    .err()
                    .map(|erreur| (index, erreur))
            }) {
                json!({"index": index, "error": erreur.to_string()})
            } else {
                json!({"checked": liste.len()})
            }
        }
        "familles" => Value::Object(familles()?.manifestes),
        "modele" => regles::verifier(&demande["workflow"], &familles()?)?.en_valeur(),
        "resultat" => json!(resultat_studio(texte("content"))),
        "plan" => json!(mots_du_plan(texte("text"), demande["studio"] == true)),
        _ => return Err("demande d'essai inconnue".into()),
    };
    println!("{reponse}");
    Ok(())
}
