//! Les sources des fichiers des modèles (`runner/downloads.json`, partagé avec le moteur Python : lu, jamais écrit),
//! par le nom de fichier que les workflows donnent, et leurs licences (lib/model-license-list.mjs, `licenseOf` de
//! lib/model-downloads.mjs).
//!
//! Chaque source nomme sa licence (nom, lien vers son texte, ses limites en une phrase, d'après le tableau de
//! THIRD_PARTY_NOTICES.md) : la page la montre avant le téléchargement. Une licence à conditions (`restricted`) se
//! confirme d'abord ; rien n'est retenu pour une licence, ceci ne fait que la dire.

use std::path::Path;

use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::workflows::Workflow;

/// La licence d'une source, telle que `downloads.json` l'écrit.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LicenceSource {
    pub name: String,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub limits: Option<Value>,
    #[serde(default)]
    pub restricted: Option<Value>,
    #[serde(flatten)]
    pub autres: Map<String, Value>,
}

/// Un fichier d'une source en dossier (un modèle diffusers, un tokenizer).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FichierSource {
    pub path: String,
    pub size: u64,
    #[serde(default)]
    pub sha256: Option<String>,
    #[serde(flatten)]
    pub autres: Map<String, Value>,
}

/// Une source : un fichier de Hugging Face (`repo`, `revision`, `path`), une adresse (`url`), ou un dossier entier
/// (`folder`, ses `files`, rangés sous `subfolder` dans le dépôt).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Source {
    #[serde(default)]
    pub repo: Option<String>,
    #[serde(default)]
    pub revision: Option<String>,
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub folder: bool,
    #[serde(default)]
    pub files: Vec<FichierSource>,
    #[serde(default)]
    pub subfolder: Option<String>,
    pub size: u64,
    #[serde(default)]
    pub sha256: Option<String>,
    #[serde(default)]
    pub license: Option<LicenceSource>,
    /// Il faut un compte Hugging Face qui a accepté la licence (`page`).
    #[serde(default)]
    pub gated: bool,
    #[serde(default)]
    pub page: Option<String>,
    /// Le moteur ne lit pas ce fichier tel quel : il le réécrit dans son format (`int8`).
    #[serde(default)]
    pub convert: Option<String>,
    #[serde(flatten)]
    pub autres: Map<String, Value>,
}

/// Les sources, par nom de fichier, dans l'ordre du fichier.
pub type Catalogue = IndexMap<String, Source>;

/// Lit `downloads.json`. Absent ou illisible : aucune source, comme avant (rien ne se télécharge, tout se dit).
pub fn lire_catalogue(chemin: &Path) -> Catalogue {
    let Ok(octets) = std::fs::read(chemin) else {
        return Catalogue::new();
    };
    let Ok(Value::Object(lues)) = serde_json::from_slice::<Value>(&octets) else {
        return Catalogue::new();
    };
    // Une source qui ne se lit pas est laissée de côté : son fichier sera dit « sans source connue ».
    lues.into_iter()
        .filter_map(|(nom, source)| match serde_json::from_value(source) {
            Ok(source) => Some((nom, source)),
            Err(erreur) => {
                tracing::warn!("downloads.json : la source de {nom} ne se lit pas ({erreur})");
                None
            }
        })
        .collect()
}

/// Une licence telle que la page la montre : son nom, le lien vers son texte (https seulement), ses limites.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Licence {
    pub name: String,
    pub url: String,
    pub limits: String,
    pub restricted: bool,
}

/// `licenseOf` : la licence d'une source, ou rien quand elle n'en nomme pas.
pub fn licence_de(source: Option<&Source>) -> Option<Licence> {
    let licence = source?.license.as_ref()?;
    if licence.name.is_empty() {
        return None;
    }
    let url = licence.url.as_deref().unwrap_or_default();
    Some(Licence {
        name: licence.name.clone(),
        url: if url.starts_with("https://") {
            url.to_string()
        } else {
            String::new()
        },
        limits: licence
            .limits
            .as_ref()
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
        restricted: licence.restricted == Some(Value::Bool(true)),
    })
}

/// Les licences de chaque modèle, que ses fichiers soient là ou non (la ligne « Licence » de sa page, dans
/// Paramètres › Modèles) : lues par les fichiers que son workflow nomme (composants et LoRA). Chaque licence une
/// fois (par son nom et ses limites), celles à conditions d'abord. Un brouillon importé n'en a pas.
pub fn licences_par_workflow(workflows: &[&Workflow], catalogue: &Catalogue) -> IndexMap<String, Vec<Licence>> {
    let mut resultat = IndexMap::new();
    for workflow in workflows {
        if workflow.id().is_empty() || workflow.import_draft().is_some() {
            continue;
        }
        let mut tenues: IndexMap<String, Licence> = IndexMap::new();
        for (_, fichier) in workflow.fichiers() {
            let Some(licence) = licence_de(catalogue.get(fichier)) else {
                continue;
            };
            let cle = format!("{}\n{}", licence.name, licence.limits);
            // Comme une `Map` de JavaScript : la dernière valeur, à la place de la première.
            tenues.insert(cle, licence);
        }
        if !tenues.is_empty() {
            let mut licences: Vec<Licence> = tenues.into_values().collect();
            licences.sort_by_key(|licence| !licence.restricted);
            resultat.insert(workflow.id().to_string(), licences);
        }
    }
    resultat
}

#[cfg(test)]
mod essais {
    use super::*;

    fn racine() -> std::path::PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..")
    }

    #[test]
    fn le_catalogue_livre_se_lit_en_entier() {
        let catalogue = lire_catalogue(&racine().join("runner/downloads.json"));
        let brut: Map<String, Value> =
            serde_json::from_slice(&std::fs::read(racine().join("runner/downloads.json")).unwrap()).unwrap();
        assert_eq!(catalogue.len(), brut.len());
        assert!(catalogue.values().all(|source| source.license.is_some()));
        assert!(
            catalogue
                .values()
                .any(|source| source.folder && !source.files.is_empty())
        );
    }

    #[test]
    fn un_catalogue_absent_ou_abime_n_a_aucune_source() {
        let dossier = tempfile::tempdir().unwrap();
        assert!(lire_catalogue(&dossier.path().join("absent.json")).is_empty());
        std::fs::write(dossier.path().join("abime.json"), "[").unwrap();
        assert!(lire_catalogue(&dossier.path().join("abime.json")).is_empty());
    }

    fn workflow(id: &str, fichiers: &[&str], lora: Option<&str>) -> Workflow {
        let composants: Map<String, Value> = fichiers
            .iter()
            .enumerate()
            .map(|(rang, fichier)| {
                (
                    format!("role{rang}"),
                    serde_json::json!({ "policy": "fixed", "asset": format!("a{rang}"), "file": fichier }),
                )
            })
            .collect();
        let loras: Vec<Value> = lora
            .map(|fichier| {
                serde_json::json!({ "id": "l", "asset": "la", "file": fichier,
                    "enabled": { "policy": "fixed", "value": true }, "strength": { "policy": "fixed", "value": 1 } })
            })
            .into_iter()
            .collect();
        serde_json::from_value(serde_json::json!({
            "schemaVersion": 1, "id": id, "enabled": true, "pipeline": "krea2", "mediaType": "image",
            "name": id, "description": "", "components": composants, "parameters": {}, "loras": loras,
            "references": []
        }))
        .unwrap()
    }

    /// tests/model-license-list.mjs.
    #[test]
    fn les_licences_de_chaque_modele_une_fois_celles_a_conditions_d_abord() {
        let catalogue: Catalogue = serde_json::from_value(serde_json::json!({
            "a.safetensors": { "size": 1, "license": { "name": "Apache-2.0", "url": "https://spdx.org/a" } },
            "b.safetensors": { "size": 1, "license": { "name": "Apache-2.0", "url": "https://spdx.org/a" } },
            "c.safetensors": { "size": 1, "license": { "name": "LTX", "url": "http://pas-https", "limits": "Pas plus de 10 M$.", "restricted": true } },
            "d.safetensors": { "size": 1 },
        }))
        .unwrap();
        let un = workflow("un", &["a.safetensors", "b.safetensors"], Some("c.safetensors"));
        let deux = workflow("deux", &["d.safetensors", "absent.safetensors"], None);
        let brouillon = workflow("trois", &["a.safetensors"], None);
        let brouillon = brouillon.avec_champ("importDraft", serde_json::json!({}));
        let licences = licences_par_workflow(&[&un, &deux, &brouillon], &catalogue);
        assert_eq!(
            serde_json::to_value(&licences).unwrap(),
            serde_json::json!({ "un": [
                { "name": "LTX", "url": "", "limits": "Pas plus de 10 M$.", "restricted": true },
                { "name": "Apache-2.0", "url": "https://spdx.org/a", "limits": "", "restricted": false },
            ]})
        );
    }
}
