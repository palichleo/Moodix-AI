//! Les demandes du banc (`rust/juge/banc/`) : lit des cas (JSON, sur l'entrée), rend pour chacun la requête
//! qu'`axolithe-agent` envoie au modèle local (JSON, sur la sortie).
//!
//!   comparer <dossier des familles> < cas.json > sorties.json

use std::io::Read;

use axolithe_agent::avis::Avis;
use axolithe_agent::catalogue::Catalogue;
use axolithe_agent::corps::{self, Contexte};
use axolithe_agent::formulation::Formulation;
use axolithe_agent::json::ecrire;
use axolithe_agent::valeur::{champ, entier, texte};
use serde_json::{Value, json};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let familles = std::env::args().nth(1).ok_or("dossier des familles attendu")?;
    let familles = axolithe_models::familles::lire(std::path::Path::new(&familles)).map_err(|e| e.texte())?;
    let mut entree = String::new();
    std::io::stdin().read_to_string(&mut entree)?;
    let cas: Vec<Value> = serde_json::from_str(&entree)?;
    let sorties: Vec<Value> = cas
        .iter()
        .map(|un| Value::String(corps_entier(un, &familles)))
        .collect();
    // Écrit avec le même écrivain que le texte envoyé : le script relit ces textes tels quels.
    println!("{}", ecrire(&Value::Array(sorties)));
    Ok(())
}

fn corps_entier(cas: &Value, familles: &axolithe_models::familles::Familles) -> String {
    let demande = &cas["body"];
    let local = cas["local"] == true;
    let vision = cas["vision"] == true;
    let wording = if cas["wording"] == "capable" {
        Formulation::Capable
    } else {
        Formulation::Rails
    };
    let entree = if !local && !vision {
        corps::sans_images(demande)
    } else {
        demande.clone()
    };
    let mut charge = match corps::charge(&entree, vision, &cas["maxOutputTokens"], false) {
        Ok(charge) => charge,
        Err(probleme) => return format!("ERREUR {}", probleme.texte()),
    };
    let workflows = cas["workflows"].as_array().cloned().unwrap_or_default();
    let references: Vec<_> = cas["references"]
        .as_array()
        .into_iter()
        .flatten()
        .map(article_de)
        .collect();
    let creations = cas["runs"].as_array().cloned().unwrap_or_default();
    let prises = cas["takes"].as_array().cloned().unwrap_or_default();
    let ailleurs_donnes = cas["elsewhere"].clone();
    let ailleurs = move |manquants: &[Avis]| -> corps::Ailleurs {
        manquants
            .iter()
            .filter_map(|avis| {
                let lieux: Vec<(String, usize)> = ailleurs_donnes[avis.nom()]
                    .as_array()?
                    .iter()
                    .map(|l| {
                        (
                            texte(Some(l), "name").unwrap_or_default().to_string(),
                            l["count"].as_u64().unwrap_or(0) as usize,
                        )
                    })
                    .collect();
                Some((*avis, lieux))
            })
            .collect()
    };
    let contexte = Contexte {
        formulation: wording,
        vision,
        demande,
        references: &references,
        creations: &creations,
        prises: &prises,
        nom_du_projet: texte(Some(cas), "projectName").unwrap_or_default(),
        ailleurs: &ailleurs,
        catalogue: Catalogue {
            workflows: &workflows,
            familles,
        },
        creations_offertes: cas["enabled"] == true,
        sans_accord: cas["allowed"] == true,
        tours: entier(champ(Some(cas), "turns")).unwrap_or(0),
        tours_max: entier(champ(Some(cas), "maxIterations")).unwrap_or(0),
        table: None,
    };
    corps::avec_outils(&mut charge, &contexte);
    let envoye = corps::corps_local(None, axolithe_models::reglages::Temperature::Auto, &charge);
    ecrire(&json!({"sent": ecrire(&envoye)}))
}

/// Une référence du cas, comme le store la donne (`uses`, `usedAt` à part).
fn article_de(item: &Value) -> axolithe_store::references::Article {
    let mut montre = item.as_object().cloned().unwrap_or_default();
    let usages = montre.shift_remove("uses").and_then(|u| u.as_i64()).unwrap_or(0);
    let date = montre
        .shift_remove("usedAt")
        .and_then(|d| d.as_str().map(str::to_string))
        .unwrap_or_default();
    axolithe_store::references::Article {
        montre,
        utilisations: usages,
        dernier_usage: date,
    }
}
