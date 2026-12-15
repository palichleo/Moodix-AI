//! Rend, pour chaque cas de `rust/outils/comparer-catalogue.mjs`, ce que moodix-models en fait : une ligne par cas
//! (le JSON écrit comme JavaScript l'écrit, ou « REFUS » et la phrase), puis la liste du catalogue.
//!
//! `comparer_catalogue <cas.json>`

use std::path::{Path, PathBuf};
use std::process::ExitCode;

use moodix_core::Probleme;
use moodix_core::formats::Taille;
use moodix_core::json::ecrire;
use moodix_models::familles;
use moodix_models::workflows::catalogue::{Catalogue, Etat};
use moodix_models::workflows::regles;
use moodix_models::workflows::travail::{self, Aspect, DemandeFichier, EchecFichier, Fichiers, Options, Trouve};
use serde_json::{Map, Value, json};

struct Faux {
    racine: PathBuf,
    absents: Vec<String>,
}

impl Fichiers for Faux {
    fn resoudre(&self, id: &str, demande: DemandeFichier<'_>) -> Result<Trouve, EchecFichier> {
        if self.absents.iter().any(|absent| absent == id) {
            return Err(EchecFichier::Absent(
                Probleme::new(moodix_core::Code::FichierModeleInvalide).avec("raison", format!("Asset {id} not found")),
            ));
        }
        Ok(Trouve {
            chemin: self.racine.join(demande.sorte).join(id),
            automatique: false,
            vocabulaire: None,
        })
    }

    fn choisir(&self, sorte: &str, _famille: &str, _encodeur: Option<&Path>) -> Option<Trouve> {
        Some(Trouve {
            chemin: self.racine.join("auto").join(sorte),
            automatique: true,
            vocabulaire: None,
        })
    }

    fn vocabulaire_encodeur(&self, _chemin: &Path) -> Option<i64> {
        None
    }
}

fn options(valeur: Option<&Value>) -> (Options, Vec<String>) {
    let valeur = valeur.cloned().unwrap_or_default();
    let texte = |cle: &str| valeur.get(cle).and_then(Value::as_str).map(str::to_string);
    let taille = valeur.get("sourceSize").map(|taille| Taille {
        largeur: taille.get("width").and_then(Value::as_i64).unwrap_or(0),
        hauteur: taille.get("height").and_then(Value::as_i64).unwrap_or(0),
    });
    let format = valeur.get("aspect").map(|aspect| Aspect {
        format: aspect.get("format").and_then(Value::as_str).map(str::to_string),
        largeur: aspect.get("width").and_then(Value::as_f64),
        hauteur: aspect.get("height").and_then(Value::as_f64),
    });
    let objet = |cle: &str| valeur.get(cle).and_then(Value::as_object).cloned().unwrap_or_default();
    let absents = valeur
        .get("absents")
        .and_then(Value::as_array)
        .map(|liste| liste.iter().filter_map(Value::as_str).map(str::to_string).collect())
        .unwrap_or_default();
    (
        Options {
            graine: valeur.get("seed").cloned(),
            id: texte("jobId"),
            entrees: objet("referenceImages"),
            entrees_a_venir: valeur.get("allowPendingReferences") == Some(&Value::Bool(true)),
            taille_source: taille,
            format,
            changes: objet("overrides"),
            a_la_main: valeur.get("byHand") == Some(&Value::Bool(true)),
        },
        absents,
    )
}

fn un_cas(cas: &Value, familles: &familles::Familles, racine: &Path) -> Result<String, Probleme> {
    let workflow = cas.get("workflow").cloned().unwrap_or_default();
    let verifie = || regles::verifier(&workflow, familles);
    Ok(match cas.get("genre").and_then(Value::as_str).unwrap_or_default() {
        "verifier" => ecrire(&verifie()?.en_valeur()),
        "propres" => {
            let verifie = verifie()?;
            let propre =
                regles::reglages_propres(&verifie, familles).map_or_else(|| verifie.en_valeur(), Value::Object);
            ecrire(&propre)
        }
        "empreinte" => regles::empreinte(&workflow),
        "schema" => ecrire(&travail::schema(&verifie()?, familles)?),
        "changees" => ecrire(&json!(regles::parties_changees(Some(&workflow), cas.get("autre")))),
        "modifiables" => {
            let parametres = cas
                .get("parametres")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            let liste = travail::reglages_modifiables(&verifie()?, &parametres, false, None, familles)?;
            ecrire(&Value::Array(liste.into_iter().map(Value::Object).collect()))
        }
        "non-lus" => {
            let entrees = cas
                .get("entrees")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let non_lus = travail::reglages_non_lus(&verifie()?, &entrees, familles)?;
            ecrire(&Value::Array(
                non_lus
                    .into_iter()
                    .map(|(nom, valeur)| json!([nom, valeur.unwrap_or(Value::Null)]))
                    .collect(),
            ))
        }
        "travail" => {
            let (options, absents) = options(cas.get("options"));
            let faux = Faux {
                racine: racine.to_path_buf(),
                absents,
            };
            let arguments = cas
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| Value::Object(Map::new()));
            ecrire(&travail::travail(&workflow, &arguments, &faux, &options, familles)?)
        }
        autre => format!("genre inconnu : {autre}"),
    })
}

fn main() -> ExitCode {
    let Some(chemin) = std::env::args().nth(1) else {
        eprintln!("comparer_catalogue <cas.json>");
        return ExitCode::FAILURE;
    };
    let racine_depot = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
    let lu = std::fs::read_to_string(&chemin)
        .ok()
        .and_then(|texte| serde_json::from_str::<Value>(&texte).ok())
        .unwrap_or_default();
    let Ok(familles) = familles::lire(&racine_depot.join("runner/families")) else {
        eprintln!("familles illisibles");
        return ExitCode::FAILURE;
    };
    let racine = PathBuf::from(lu.get("faux").and_then(Value::as_str).unwrap_or("/faux"));
    let mut sortie = String::new();
    for cas in lu.get("cas").and_then(Value::as_array).into_iter().flatten() {
        let ligne = un_cas(cas, &familles, &racine).unwrap_or_else(|refus| format!("REFUS {}", refus.texte()));
        sortie.push_str(&ligne);
        sortie.push('\n');
    }
    let utilisateur = PathBuf::from(lu.get("utilisateur").and_then(Value::as_str).unwrap_or_default());
    let catalogue = Catalogue::new(&utilisateur, Some(&racine_depot.join("runner/workflows")));
    let faux = Faux {
        racine: racine.clone(),
        absents: vec!["inconnu".into()],
    };
    let capacites = lu
        .get("capacites")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    match catalogue.liste(&familles, &Etat::default(), None, &faux, &capacites) {
        Ok((liste, _)) => sortie.push_str(&ecrire(&Value::Array(liste))),
        Err(refus) => sortie.push_str(&format!("REFUS {}", refus.texte())),
    }
    print!("{sortie}");
    ExitCode::SUCCESS
}
