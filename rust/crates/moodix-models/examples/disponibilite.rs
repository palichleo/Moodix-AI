//! La disponibilité de chaque workflow livré sur un vrai dossier de modèles, comme moodix-models la voit : en-têtes
//! seulement, rien n'est chargé ni écrit à côté des modèles (le registre est gardé en mémoire). Pour
//! `rust/outils/comparer-disponibilite.mjs`.
//!
//! `disponibilite <dossier des modèles> <dossier de l'utilisateur, vide>` : la liste du catalogue, en JSON.

use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::Arc;

use moodix_core::json::ecrire;
use moodix_models::arbre::noms_pour;
use moodix_models::familles::{self, Familles};
use moodix_models::registre::{Lieux, Registre, fichiers_livres};
use moodix_models::versions::VersionsDesModeles;
use moodix_models::workflows::catalogue::{Catalogue, Etat};
use serde_json::Value;

/// Les dossiers des réglages par défaut (lib/generation-service.mjs : `foldersOf`, `searchFolders`, `roots`), le
/// dossier des modèles étant celui de Moodix.
struct Defaut {
    modeles: PathBuf,
    familles: Arc<Familles>,
}

impl Defaut {
    fn nommes(&self, nom: &str) -> Vec<PathBuf> {
        let mut dossiers: Vec<PathBuf> = Vec::new();
        for autre in noms_pour(nom) {
            let dossier = self.modeles.join(autre);
            if !dossiers.contains(&dossier) {
                dossiers.push(dossier);
            }
        }
        dossiers
    }
}

impl Lieux for Defaut {
    fn racines(&self) -> Vec<PathBuf> {
        let mut racines = self.nommes("loras");
        for (famille, manifeste) in &self.familles.manifestes {
            for role in manifeste
                .get("components")
                .and_then(Value::as_object)
                .into_iter()
                .flat_map(|c| c.keys())
            {
                for dossier in self.dossiers(famille, role) {
                    if !racines.contains(&dossier) {
                        racines.push(dossier);
                    }
                }
            }
        }
        racines.push(self.modeles.clone());
        racines.push(self.modeles.clone());
        racines
    }

    fn dossiers(&self, famille: &str, sorte: &str) -> Vec<PathBuf> {
        if sorte == "lora" {
            return self.nommes("loras");
        }
        match self.familles.dossier_du_composant(famille, sorte) {
            Some(dossier) => self.nommes(dossier),
            None => Vec::new(),
        }
    }
}

fn main() -> ExitCode {
    let arguments: Vec<String> = std::env::args().collect();
    let (Some(modeles), Some(utilisateur)) = (arguments.get(1), arguments.get(2)) else {
        eprintln!("disponibilite <dossier des modèles> <dossier de l'utilisateur>");
        return ExitCode::FAILURE;
    };
    let depot = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
    let Ok(familles) = familles::lire(&depot.join("runner/families")) else {
        eprintln!("familles illisibles");
        return ExitCode::FAILURE;
    };
    let familles = Arc::new(familles);
    let livres = depot.join("runner/workflows");
    let (livres_pour, catalogue_des_sources) = (livres.clone(), depot.join("runner/downloads.json"));
    let registre = Arc::new(Registre::new(
        familles.clone(),
        Box::new(Defaut {
            modeles: PathBuf::from(modeles),
            familles: familles.clone(),
        }),
        Box::new(move || fichiers_livres(&livres_pour, &catalogue_des_sources)),
        None,
        Box::new(|_| Ok(())),
    ));
    let versions = VersionsDesModeles::new(familles.clone(), registre.clone(), None, Box::new(|_| Ok(())));
    let capacites = familles
        .manifestes
        .keys()
        .map(|nom| (nom.clone(), Value::Bool(true)))
        .collect();
    let catalogue = Catalogue::new(Path::new(utilisateur), Some(&livres));
    match catalogue.liste(
        &familles,
        &Etat::default(),
        Some(&versions),
        registre.as_ref(),
        &capacites,
    ) {
        Ok((liste, _)) => {
            let mut par_workflow = serde_json::Map::new();
            for workflow in &liste {
                let id = workflow.get("id").and_then(Value::as_str).unwrap_or_default();
                let livre = catalogue.livre(id, &familles).ok().flatten();
                let effectif = serde_json::from_value(workflow.clone()).ok();
                let versions_ici = livre.and_then(|livre| versions.liste(&livre, effectif.as_ref()));
                par_workflow.insert(id.to_string(), versions_ici.unwrap_or(Value::Null));
            }
            println!(
                "{}",
                ecrire(&serde_json::json!({ "liste": liste, "versions": par_workflow }))
            );
            ExitCode::SUCCESS
        }
        Err(refus) => {
            eprintln!("{}", refus.texte());
            ExitCode::FAILURE
        }
    }
}
