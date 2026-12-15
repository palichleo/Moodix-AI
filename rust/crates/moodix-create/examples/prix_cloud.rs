//! Les prix des créations cloud sur une grille de demandes, pour les comparer à ceux de l'ancien serveur
//! (`rust/outils/comparer-prix-cloud.mjs`, qui écrit la grille et compare au bit près).
//!
//! `cargo run -p moodix-create --example prix_cloud -- <grille.json>` : chaque cas `{ catalogue, modele, verbe,
//! arguments }` est lu avec les catalogues de tests/fixtures/cloud-*.json ; sur la sortie, une ligne JSON par cas.

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "un outil de comparaison : une grille illisible l'arrête"
)]

use moodix_create::distant::creation::demande_de;
use moodix_create::distant::modele::{ModeleDistant, Verbe};
use moodix_create::distant::nombres::dollars;
use moodix_create::distant::{estimer, libelle_du_prix, openrouter, runware};
use serde_json::{Value, json};

fn catalogue(nom: &str) -> Value {
    let chemin = format!("{}/../../../tests/fixtures/{nom}", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_slice(&std::fs::read(chemin).unwrap()).unwrap()
}

fn modeles_openrouter() -> Vec<ModeleDistant> {
    let lu = catalogue("cloud-openrouter-catalog.json");
    let mut modeles: Vec<ModeleDistant> = lu["videos"]["data"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(openrouter::video)
        .collect();
    for modele in lu["images"]["data"].as_array().unwrap() {
        let fournisseurs = lu["endpoints"]
            .get(modele["id"].as_str().unwrap())
            .and_then(|trouve| trouve["endpoints"].as_array());
        modeles.push(openrouter::image(modele, fournisseurs.map(Vec::as_slice)));
    }
    modeles.extend(
        lu["models"]["data"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(openrouter::son),
    );
    modeles
}

fn modeles_runware() -> Vec<ModeleDistant> {
    let lu = catalogue("cloud-runware-catalog.json");
    lu["index"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|element| {
            let doc = element["id"].as_str().unwrap_or_default();
            lu["schemas"]
                .get(doc)
                .and_then(|schema| runware::du_schema(element, schema))
                .or_else(|| runware::de_l_index(element))
        })
        .collect()
}

fn main() {
    let grille: Vec<Value> =
        serde_json::from_slice(&std::fs::read(std::env::args().nth(1).expect("la grille")).unwrap()).unwrap();
    let (openrouter, runware) = (modeles_openrouter(), modeles_runware());
    for cas in grille {
        let modeles = if cas["catalogue"] == json!("openrouter") {
            &openrouter
        } else {
            &runware
        };
        let modele = modeles
            .iter()
            .find(|modele| modele.modele == cas["modele"].as_str().unwrap())
            .unwrap();
        let verbe = Verbe::depuis(cas["verbe"].as_str().unwrap()).unwrap();
        let (demande, _, notes) = demande_de(verbe, cas["arguments"].as_object().unwrap(), modele);
        let estimation = estimer(modele, &demande);
        let sortie = json!({
            "cas": cas["id"],
            "secondes": demande.secondes,
            "resolution": demande.resolution,
            "format": demande.format,
            "notes": notes,
            "usd": estimation.as_ref().map(|estimation| format!("{:016x}", estimation.usd.to_bits())),
            "max": estimation.as_ref().map(|estimation| estimation.max),
            "detail": estimation.as_ref().map(|estimation| estimation.detail.clone()),
            "libelle": estimation.as_ref().map(|estimation| libelle_du_prix(estimation, modele.media, &demande)),
            "dollars": estimation.as_ref().map(|estimation| dollars(estimation.usd)),
        });
        println!("{sortie}");
    }
}
