//! Lit des fichiers de modèles comme le fait moodix-models, pour comparer avec l'ancien code
//! (`rust/outils/comparer-modeles.mjs`). En-têtes seulement ; rien n'est chargé ni écrit.
//!
//! `comparer fichiers <chemin>…` : une ligne JSON par fichier.
//! `comparer placement <chemin> <grille.json>` : une ligne JSON par cas de la grille.
//! `comparer bibliotheque <dossier des modèles> <runner/families> [<gguf>…]` : « Vos LLM » trouvés là (recherche et
//! faits), et chaque GGUF donné ajouté comme « Ajouter un LLM » le fait (dans une liste en mémoire), en JSON.

use std::path::Path;
use std::process::ExitCode;

use moodix_models::gguf::{self, LIMITE_DISPOSITION, LIMITE_ENTETE, mtp};
use moodix_models::placement::{Materiel, Memoire};
use moodix_models::{faits, fichiers, moe};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

fn disposition(chemin: &Path) -> Value {
    match gguf::disposition(chemin, LIMITE_DISPOSITION) {
        None => Value::Null,
        Some(lue) => json!({
            "architecture": lue.architecture,
            "metadata": lue.metadonnees,
            "tensors": lue.tenseurs,
            "size": lue.taille,
            "files": lue.fichiers.iter().map(|f| f.to_string_lossy().into_owned()).collect::<Vec<_>>(),
        }),
    }
}

fn fichier(chemin: &Path) -> Value {
    let entete = gguf::entete(chemin, LIMITE_ENTETE).map_or(
        Value::Null,
        |entete| json!({ "architecture": entete.architecture, "metadata": entete.metadonnees, "size": entete.taille }),
    );
    let correction = match mtp::examiner_fichier(chemin) {
        Err(erreur) => json!({ "error": erreur.to_string() }),
        Ok(Err(message)) => json!({ "error": message }),
        Ok(Ok(None)) => json!(""),
        Ok(Ok(Some(mtp::Correction::Remplacer(texte)))) => json!({ "override": texte }),
        Ok(Ok(Some(mtp::Correction::Copier(entete)))) => {
            json!({ "header": hex::encode(Sha256::digest(&entete)), "override": "" })
        }
    };
    let decrit = match fichiers::decrire(chemin, true) {
        Ok(decrit) => decrit,
        Err(refus) => json!({ "error": refus.0 }),
    };
    let faits = faits::faits(chemin).map_or(Value::Null, |faits| serde_json::to_value(faits).unwrap_or_default());
    json!({
        "path": chemin.to_string_lossy(),
        "layout": disposition(chemin),
        "header": entete,
        "mtp": correction,
        "describe": decrit,
        "facts": faits,
    })
}

fn memoire(valeur: &Value) -> Option<Memoire> {
    Some(Memoire {
        totale: valeur.get("total")?.as_f64()?,
        libre: valeur.get("free")?.as_f64()?,
    })
}

fn main() -> ExitCode {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    match arguments.first().map(String::as_str) {
        Some("bibliotheque") if arguments.len() >= 3 => {
            let Ok(familles) = moodix_models::familles::lire(Path::new(&arguments[2])) else {
                return ExitCode::FAILURE;
            };
            let bibliotheque = moodix_models::bibliotheque::Bibliotheque {
                dossier: Path::new(&arguments[1]).to_path_buf(),
                autres: Vec::new(),
            };
            let trouves = bibliotheque.chercher(&moodix_models::bibliotheque::Donnees::default(), &familles);
            let montres: Vec<Value> = arguments[3..]
                .iter()
                .map(|chemin| {
                    let mut donnees = moodix_models::bibliotheque::Donnees::default();
                    match bibliotheque.localiser(&mut donnees, &json!(chemin), &familles) {
                        Ok((llm, connu, _)) => {
                            json!({ "profile": llm, "known": connu, "facts": faits::faits(Path::new(&llm.model_path)) })
                        }
                        Err(erreur) => json!({ "error": erreur.texte() }),
                    }
                })
                .collect();
            let lus: serde_json::Map<String, Value> = trouves
                .detected
                .iter()
                .map(|llm| (llm.id.clone(), json!(faits::faits(Path::new(&llm.model_path)))))
                .collect();
            println!(
                "{}",
                json!({ "detected": trouves.detected, "errors": trouves.errors, "facts": lus, "located": montres })
            );
            ExitCode::SUCCESS
        }
        Some("fichiers") => {
            for chemin in &arguments[1..] {
                println!("{}", fichier(Path::new(chemin)));
            }
            ExitCode::SUCCESS
        }
        Some("placement") if arguments.len() == 3 => {
            let Some(lue) = gguf::disposition(Path::new(&arguments[1]), LIMITE_DISPOSITION) else {
                eprintln!("disposition illisible");
                return ExitCode::FAILURE;
            };
            let Ok(grille) = std::fs::read_to_string(&arguments[2]) else {
                return ExitCode::FAILURE;
            };
            let Ok(Value::Array(cas)) = serde_json::from_str::<Value>(&grille) else {
                return ExitCode::FAILURE;
            };
            for un in &cas {
                let materiel = Materiel {
                    carte: un.get("card").and_then(memoire),
                    ram: un.get("ram").and_then(memoire),
                    contexte: un["contextSize"]
                        .as_u64()
                        .and_then(|c| u32::try_from(c).ok())
                        .unwrap_or(0),
                    projecteur: un["projectorSize"].as_f64().unwrap_or(0.0),
                    couches_gpu: un["gpuLayers"].as_i64().unwrap_or(0),
                    essai: un["attempt"].as_u64().and_then(|a| u32::try_from(a).ok()).unwrap_or(0),
                };
                println!("{}", moe::placer(&lue, &materiel).en_json());
            }
            ExitCode::SUCCESS
        }
        _ => {
            eprintln!("comparer fichiers <chemin>… | comparer placement <chemin> <grille.json>");
            ExitCode::FAILURE
        }
    }
}
