//! Un ordinateur qui ne peut rien créer (pas de carte NVIDIA) : aucun outil de création n'est offert au modèle, et ses
//! consignes disent pourquoi. Un modèle seulement à télécharger, ou un compte en ligne qui crée, garde ses outils.

#![allow(clippy::unwrap_used, reason = "des essais : un échec fait tomber l'essai")]

use std::path::Path;

use moodix_agent::catalogue::Catalogue;
use moodix_agent::corps::{self, Contexte};
use moodix_agent::directeur;
use moodix_agent::formulation::Formulation;
use serde_json::{Map, Value, json};

const RAISON: &str = "Aucune carte graphique NVIDIA n’a été trouvée sur cet ordinateur.";

/// Les noms des outils et les consignes d'une demande, les workflows livrés étant tous absents pour cette raison.
fn demande_avec(
    genre: &str,
    creations_offertes: bool,
    formulation: Formulation,
    table: Option<&directeur::Etat>,
) -> (Vec<String>, String) {
    let racine = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
    let familles = moodix_models::familles::lire(&racine.join("runner/families")).unwrap();
    let workflows: Vec<Value> = std::fs::read_dir(racine.join("runner/workflows"))
        .unwrap()
        .map(|entree| entree.unwrap().path())
        .filter(|chemin| chemin.extension().is_some_and(|e| e == "json"))
        .map(|chemin| {
            let mut workflow: Value = serde_json::from_str(&std::fs::read_to_string(chemin).unwrap()).unwrap();
            workflow["ready"] = json!(false);
            workflow["builtin"] = json!(true);
            workflow["unavailableKind"] = json!(genre);
            workflow["unavailableReason"] = json!(RAISON);
            workflow
        })
        .collect();
    let demande = json!({
        "messages": [{"role": "system", "content": "Tu es un assistant."}, {"role": "user", "content": "Une image d'un phare."}],
        "thinking": false, "project": "inbox",
    });
    let mut charge = corps::charge(&demande, false, &json!(4096), false).unwrap();
    let ailleurs = |_: &[moodix_agent::avis::Avis]| Vec::new();
    let contexte = Contexte {
        formulation,
        vision: true,
        demande: &demande,
        references: &[],
        creations: &[],
        prises: &[],
        nom_du_projet: "",
        ailleurs: &ailleurs,
        catalogue: Catalogue {
            workflows: &workflows,
            familles: &familles,
        },
        creations_offertes,
        sans_accord: false,
        tours: 0,
        tours_max: 5,
        lectures: 0,
        table,
    };
    let noms = corps::avec_outils(&mut charge, &contexte)
        .definitions
        .iter()
        .map(|outil| outil["function"]["name"].as_str().unwrap().to_string())
        .collect();
    (noms, charge["messages"][0]["content"].as_str().unwrap().to_string())
}

/// Un outil qui crée, parmi ceux-là (les autres regardent).
fn cree(noms: &[String]) -> bool {
    noms.iter().any(|nom| nom.starts_with("create_") || nom == "upscale")
}

#[test]
fn sans_carte_aucun_outil_de_creation_et_la_raison_dans_les_consignes() {
    let (noms, consignes) = demande_avec("hardware", true, Formulation::Rails, None);
    assert!(!cree(&noms), "{noms:?}");
    assert!(
        consignes.starts_with("Tu es un assistant.\n\n") && consignes.contains(RAISON),
        "{consignes}"
    );
    let (noms, consignes) = demande_avec("hardware", true, Formulation::Capable, None);
    assert!(!cree(&noms), "{noms:?}");
    assert!(consignes.contains(RAISON), "{consignes}");
    // La Création éteinte par l'utilisateur : rien à expliquer.
    let (_, consignes) = demande_avec("hardware", false, Formulation::Rails, None);
    assert!(!consignes.contains(RAISON), "{consignes}");
}

#[test]
fn un_modele_a_telecharger_reste_offert() {
    let (noms, consignes) = demande_avec("files", true, Formulation::Rails, None);
    assert!(noms.iter().any(|nom| nom == "create_image"), "{noms:?}");
    assert!(!consignes.contains(RAISON), "{consignes}");
}

#[test]
fn sans_carte_un_compte_en_ligne_cree_toujours() {
    let en_ligne = |pret: bool| directeur::Etat {
        entrees: vec![json!({
            "id": "nuage", "where": "cloud", "name": "Un modèle en ligne", "mediaType": "image", "offered": true, "ready": pret,
            "uses": {"create_image": {"roles": {}}},
        })],
        defauts: Map::new(),
        ..directeur::Etat::default()
    };
    let (noms, consignes) = demande_avec("hardware", true, Formulation::Rails, Some(&en_ligne(true)));
    assert!(cree(&noms), "{noms:?}");
    assert!(!consignes.contains(RAISON), "{consignes}");
    let (noms, consignes) = demande_avec("hardware", true, Formulation::Rails, Some(&en_ligne(false)));
    assert!(!cree(&noms), "{noms:?}");
    assert!(consignes.contains(RAISON), "{consignes}");
}
