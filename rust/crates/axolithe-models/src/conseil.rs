//! « Conseillé pour cet ordinateur » (Paramètres › Axolithe › Ajouter un LLM) : un LLM qu'Axolithe télécharge de
//! lui-même, dans la version qui tient sur cette carte, d'après une petite table (`donnees/llm-advice.json`). La
//! table ne tient que des modèles mesurés avec les outils d'Axolithe, dont les fichiers sont publiés par l'éditeur du
//! modèle ou par ggml-org (les auteurs de llama.cpp) ; le plus grand d'abord. Aucun ne tient : rien
//! n'est conseillé, le bloc n'est pas montré.
//!
//! Une version : `{ quant, card, ram, model, projector }`, `card` la mémoire de carte demandée en Gio (0 : le
//! processeur), `ram` la mémoire vive en Gio, `model` et `projector` les sources de ses fichiers
//! (`{ repo, revision, path, size, sha256 }`). Les fichiers vont dans `<dossier des modèles>/LLMs/<folder>/`, où la
//! recherche des LLM les trouve. Leur téléchargement passe par celui des modèles (`telechargement`).

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use axolithe_core::coffre::Coffre;
use axolithe_core::{Code, Probleme};
use serde_json::{Value, json};

use crate::placement::GIO;
use crate::sources::Catalogue;
use crate::telechargements::{DossierDe, RegistreFichiers, Telechargements};
use crate::workflows::Workflow;

const TABLE: &str = include_str!("../donnees/llm-advice.json");

/// Les modèles de la table livrée.
pub fn table() -> Vec<Value> {
    serde_json::from_str::<Value>(TABLE)
        .ok()
        .and_then(|table| table.get("models").and_then(Value::as_array).cloned())
        .unwrap_or_default()
}

/// La machine pour le choix : la mémoire de sa carte en octets (rien sans carte), la mémoire vive posée dedans
/// (`memoire_installee` : un portable de 16 Go dont la puce graphique en prend 2 reste un portable de 16 Go).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Machine {
    pub carte: Option<f64>,
    pub ram: f64,
}

fn taille(source: &Value) -> f64 {
    source.get("size").and_then(Value::as_f64).unwrap_or(0.0)
}

fn nombre(valeur: Option<&Value>) -> f64 {
    valeur.and_then(Value::as_f64).unwrap_or(0.0)
}

/// La version de `modele` pour cette machine, la meilleure d'abord ; rien quand aucune ne tient.
pub fn choisir_version(modele: &Value, machine: Machine) -> Option<&Value> {
    modele.get("variants")?.as_array()?.iter().find(|version| {
        let fichier = version.get("model");
        if fichier
            .and_then(|f| f.get("path"))
            .and_then(Value::as_str)
            .is_none_or(str::is_empty)
            || fichier.map_or(0.0, taille).partial_cmp(&0.0) != Some(std::cmp::Ordering::Greater)
        {
            return false;
        }
        let carte = nombre(version.get("card"));
        if carte > 0.0 && !machine.carte.is_some_and(|sienne| sienne >= carte * GIO * 0.97) {
            return false;
        }
        nombre(version.get("ram")) * GIO * 0.97 <= machine.ram
    })
}

/// Ce qui est dit avant de télécharger une version qui ne demande pas de carte : elle sera lente.
pub fn lenteur(version: &Value) -> Option<String> {
    (nombre(version.get("card")) <= 0.0).then(|| Probleme::new(Code::ConseilSansCarte).texte())
}

/// Les fichiers d'une version, par leur rôle.
pub fn fichiers_de(version: &Value) -> Vec<(&'static str, &Value)> {
    [("model", version.get("model")), ("projector", version.get("projector"))]
        .into_iter()
        .filter_map(|(role, source)| {
            let source = source?;
            let chemin = source
                .get("path")
                .and_then(Value::as_str)
                .filter(|chemin| !chemin.is_empty());
            (chemin.is_some() && taille(source) > 0.0).then_some((role, source))
        })
        .collect()
}

/// Le dossier d'un modèle conseillé : `LLMs/<folder>` du dossier des modèles, son nom rendu sûr.
pub fn dossier(modeles: &Path, modele: &Value) -> PathBuf {
    let nom = modele
        .get("folder")
        .and_then(Value::as_str)
        .filter(|nom| !nom.is_empty())
        .or_else(|| modele.get("id").and_then(Value::as_str).filter(|id| !id.is_empty()))
        .unwrap_or("LLM");
    let sur: String = nom
        .chars()
        .map(|c| {
            if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || (c as u32) < 0x20 {
                '_'
            } else {
                c
            }
        })
        .collect();
    modeles.join("LLMs").join(sur)
}

fn nom_de_fichier(chemin: &str) -> &str {
    chemin.rsplit(['/', '\\']).next().unwrap_or(chemin)
}

/// Le registre d'un modèle conseillé : un fichier est là s'il est dans son dossier, à la taille de sa source ;
/// arrivé, rien à enregistrer (la recherche des LLM le trouve dans `LLMs/`).
struct RegistreConseil {
    dossier: PathBuf,
    sources: Catalogue,
}

impl RegistreFichiers for RegistreConseil {
    fn absent(&self, _workflow: &Workflow, _role: &str, _asset: &str, fichier: &str) -> bool {
        let taille = self.sources.get(fichier).map_or(0, |source| source.size);
        !fs::metadata(self.dossier.join(fichier)).is_ok_and(|infos| infos.is_file() && infos.len() == taille)
    }

    fn enregistrer(&self, _id: &str, _chemin: &Path, _role: &str, _famille: &str) -> Result<(), Probleme> {
        Ok(())
    }
}

/// Le téléchargement de `version` de `modele` dans son dossier sous `modeles`, par celui des modèles (repris,
/// vérifié par l'empreinte, la place comptée), et le workflow qu'il lit : `llm-<id>`, de la famille `llm`, un
/// composant par fichier (`model`, `projector`) sous la licence du modèle.
pub fn telechargement(
    modele: &Value,
    version: &Value,
    modeles: &Path,
    coffre: Arc<dyn Coffre>,
) -> Result<(Telechargements, Workflow), Probleme> {
    let id = modele.get("id").and_then(Value::as_str).unwrap_or_default();
    let mut sources = Catalogue::new();
    let mut composants = serde_json::Map::new();
    for (role, source) in fichiers_de(version) {
        let fichier = nom_de_fichier(source.get("path").and_then(Value::as_str).unwrap_or_default()).to_string();
        let mut avec_licence = source.clone();
        if let (Some(objet), Some(licence)) = (avec_licence.as_object_mut(), modele.get("license")) {
            objet.insert("license".into(), licence.clone());
        }
        sources.insert(
            fichier.clone(),
            serde_json::from_value(avec_licence).map_err(Probleme::interne)?,
        );
        composants.insert(
            role.into(),
            json!({ "policy": "fixed", "file": fichier, "asset": format!("llm-{id}-{role}") }),
        );
    }
    let workflow: Workflow = serde_json::from_value(json!({
        "id": format!("llm-{id}"),
        "name": modele.get("name"),
        "builtin": true,
        "pipeline": "llm",
        "components": composants,
    }))
    .map_err(Probleme::interne)?;
    let dossier = dossier(modeles, modele);
    let ici = dossier.clone();
    let dossier_de: Arc<DossierDe> = Arc::new(move |_famille: &str, _role: &str| Some(ici.clone()));
    let registre = Arc::new(RegistreConseil {
        dossier,
        sources: sources.clone(),
    });
    Ok((Telechargements::new(sources, registre, dossier_de, coffre), workflow))
}

/// Le modèle conseillé ici et sa version.
pub fn choix(table: &[Value], machine: Machine) -> Option<(&Value, &Value)> {
    table
        .iter()
        .find_map(|modele| choisir_version(modele, machine).map(|version| (modele, version)))
}

/// Ce que la page montre (`advice` de `/api/llm/advice`) : rien (pas de bloc), ou le modèle, sa version ici, et ce
/// qui arrête son téléchargement. `version_moteur` : la version de llama.cpp du chat, demandée seulement quand le
/// modèle en exige une.
pub fn vue(table: &[Value], machine: Machine, modeles: &Path, version_moteur: impl FnOnce() -> Option<u64>) -> Value {
    let Some((modele, version)) = choix(table, machine) else {
        return Value::Null;
    };
    let dossier = dossier(modeles, modele);
    let fichiers = fichiers_de(version);
    let present = fichiers.iter().all(|(_, source)| {
        let nom = nom_de_fichier(source.get("path").and_then(Value::as_str).unwrap_or_default());
        fs::metadata(dossier.join(nom)).is_ok_and(|infos| infos.is_file() && infos.len() as f64 == taille(source))
    });
    let minimale = modele.get("minBuild").and_then(Value::as_u64);
    let moteur = minimale.and_then(|_| version_moteur());
    let texte = |cle: &str| modele.get(cle).and_then(Value::as_str).unwrap_or_default();
    let page = texte("page");
    let licence = modele
        .get("license")
        .filter(|licence| {
            licence
                .get("name")
                .and_then(Value::as_str)
                .is_some_and(|nom| !nom.is_empty())
        })
        .map(|licence| {
            json!({
                "name": licence["name"],
                "url": licence.get("url").and_then(Value::as_str).unwrap_or_default()
            })
        });
    json!({
        "id": modele.get("id"),
        "name": modele.get("name"),
        "publisher": texte("publisher"),
        "page": if page.starts_with("https://") { page } else { "" },
        "license": licence,
        "params": texte("params"),
        "quant": version.get("quant").and_then(Value::as_str).unwrap_or_default(),
        "bytes": crate::placement::nombre(fichiers.iter().map(|(_, source)| taille(source)).sum()),
        "vision": fichiers.iter().any(|(role, _)| *role == "projector"),
        "card": machine.carte.map(crate::placement::nombre),
        "folder": dossier.to_string_lossy(),
        "present": present,
        "lenteur": lenteur(version),
        "minBuild": minimale,
        "build": moteur,
        // Dit seulement quand les deux sont connus : une version sans numéro n'est pas prise pour trop ancienne.
        "needsLlama": matches!((minimale, moteur), (Some(minimale), Some(moteur)) if moteur < minimale),
    })
}

#[cfg(test)]
mod essais {
    use super::*;

    fn modele_essai() -> Value {
        json!({
            "id": "essai", "name": "Essai", "license": { "name": "MIT", "url": "https://example.test/licence" },
            "folder": "Essai-9B", "minBuild": 13000,
            "variants": [
                { "quant": "Q8_0", "card": 16, "ram": 16, "model": { "repo": "x/y", "revision": "r", "path": "essai.Q8_0.gguf", "size": 9 } },
                { "quant": "Q6_K", "card": 12, "ram": 16,
                  "model": { "repo": "x/y", "revision": "r", "path": "essai.Q6_K.gguf", "size": 7 },
                  "projector": { "repo": "x/y", "revision": "r", "path": "mmproj-essai.gguf", "size": 3 } },
                { "quant": "Q4_K_M", "card": 0, "ram": 16, "model": { "repo": "x/y", "revision": "r", "path": "essai.Q4_K_M.gguf", "size": 5 } }
            ]
        })
    }

    #[test]
    fn la_version_conseillee_est_la_premiere_qui_tient_le_processeur_sans_carte() {
        let modele = modele_essai();
        let a = |carte: Option<f64>, ram: f64| {
            choisir_version(&modele, Machine { carte, ram })
                .map(|version| version["quant"].as_str().unwrap().to_string())
        };
        assert_eq!(a(Some(24.0 * GIO), 32.0 * GIO).as_deref(), Some("Q8_0"));
        assert_eq!(a(Some(12282.0 * 1024.0 * 1024.0), 32.0 * GIO).as_deref(), Some("Q6_K"));
        assert_eq!(a(Some(8.0 * GIO), 32.0 * GIO).as_deref(), Some("Q4_K_M"));
        assert_eq!(a(None, 32.0 * GIO).as_deref(), Some("Q4_K_M"));
        assert_eq!(a(None, 8.0 * GIO), None);
        assert!(
            choisir_version(
                &json!({ "variants": [] }),
                Machine {
                    carte: Some(24.0 * GIO),
                    ram: 64.0 * GIO
                }
            )
            .is_none()
        );
    }

    #[test]
    fn la_table_livree_ne_prend_que_des_fichiers_de_l_editeur_ou_de_ggml_org() {
        let table = table();
        assert!(!table.is_empty());
        for modele in &table {
            assert!(modele["page"].as_str().unwrap().starts_with("https://huggingface.co/"));
            assert!(!modele["license"]["name"].as_str().unwrap().is_empty());
            let editeur = modele["repo"].as_str().unwrap().split('/').next().unwrap();
            for version in modele["variants"].as_array().unwrap() {
                for (_, source) in fichiers_de(version) {
                    let depot = source["repo"].as_str().unwrap().split('/').next().unwrap();
                    assert!([editeur, "ggml-org"].contains(&depot), "{depot}");
                    assert_eq!(source["sha256"].as_str().unwrap().len(), 64);
                    assert_eq!(source["revision"].as_str().unwrap().len(), 40);
                }
                assert!(fichiers_de(version).iter().any(|(role, _)| *role == "model"));
            }
        }
    }

    #[test]
    fn la_table_livree_propose_un_modele_selon_la_carte_ou_son_absence() {
        let table = table();
        let a = |carte: Option<f64>, ram: f64| {
            let machine = Machine {
                carte: carte.map(|go| go * GIO),
                ram: ram * GIO,
            };
            choix(&table, machine).map(|(modele, _)| modele["id"].as_str().unwrap().to_string())
        };
        // Grande carte, carte moyenne, petite carte, sans carte, rien qui tienne.
        assert_eq!(a(Some(32.0), 64.0).as_deref(), Some("qwen3.8-27b"));
        assert_eq!(a(Some(24.0), 32.0).as_deref(), Some("qwen3.8-27b"));
        assert_eq!(a(Some(16.0), 32.0).as_deref(), Some("qwen3.5-4b"));
        assert_eq!(a(Some(12.0), 32.0).as_deref(), Some("qwen3.5-4b"));
        assert_eq!(a(Some(8.0), 16.0).as_deref(), Some("qwen3.5-4b"));
        assert_eq!(a(Some(4.0), 16.0).as_deref(), Some("qwen3.5-4b"));
        assert_eq!(a(None, 16.0).as_deref(), Some("qwen3.5-4b"));
        assert_eq!(a(None, 8.0), None);
        assert_eq!(a(Some(4.0), 8.0), None);
    }

    #[test]
    fn la_vue_dit_la_version_ses_fichiers_et_llama_cpp_trop_ancien() {
        let dossier_modeles = tempfile::tempdir().unwrap();
        let table = vec![modele_essai()];
        let machine = Machine {
            carte: Some(12.0 * GIO),
            ram: 32.0 * GIO,
        };
        let vue_ = vue(&table, machine, dossier_modeles.path(), || Some(12977));
        assert_eq!(
            [
                &vue_["name"],
                &vue_["quant"],
                &vue_["bytes"],
                &vue_["vision"],
                &vue_["present"],
                &vue_["needsLlama"],
                &vue_["minBuild"],
                &vue_["build"]
            ],
            [
                &json!("Essai"),
                &json!("Q6_K"),
                &json!(10),
                &json!(true),
                &json!(false),
                &json!(true),
                &json!(13000),
                &json!(12977)
            ]
        );
        let ici = dossier(dossier_modeles.path(), &table[0]);
        fs::create_dir_all(&ici).unwrap();
        fs::write(ici.join("essai.Q6_K.gguf"), [0u8; 7]).unwrap();
        fs::write(ici.join("mmproj-essai.gguf"), [0u8; 3]).unwrap();
        let vue_ = vue(&table, machine, dossier_modeles.path(), || None);
        assert_eq!(
            [&vue_["present"], &vue_["needsLlama"], &vue_["build"]],
            [&json!(true), &json!(false), &Value::Null]
        );
        assert_eq!(
            dossier(Path::new("m"), &json!({ "folder": "a:b/c" })),
            Path::new("m").join("LLMs").join("a_b_c")
        );
    }

    #[test]
    fn sans_carte_la_lenteur_est_dite_avant_de_telecharger_et_seulement_alors() {
        let table = vec![modele_essai()];
        let lenteur = |carte: Option<f64>| {
            let machine = Machine { carte, ram: 32.0 * GIO };
            vue(&table, machine, Path::new("m"), || None)["lenteur"].clone()
        };
        assert_eq!(lenteur(Some(12.0 * GIO)), Value::Null);
        let dite = json!("Sans carte graphique adaptée, la première réponse peut prendre plusieurs minutes.");
        assert_eq!(lenteur(None), dite);
        assert_eq!(lenteur(Some(4.0 * GIO)), dite);
    }

    #[test]
    fn le_telechargement_prend_les_fichiers_de_la_version_dans_son_dossier() {
        let dossier_modeles = tempfile::tempdir().unwrap();
        let modele = modele_essai();
        let version = &modele["variants"][1];
        let coffre = Arc::new(axolithe_core::coffre::CoffreEnMemoire::default());
        let (telechargements, workflow) =
            telechargement(&modele, version, dossier_modeles.path(), coffre.clone()).unwrap();
        assert_eq!((workflow.id(), workflow.pipeline()), ("llm-essai", "llm"));
        let manquants = telechargements.manquants(&workflow);
        assert_eq!(
            manquants
                .iter()
                .map(|m| (m.role.as_str(), m.file.as_str(), m.asset.as_str()))
                .collect::<Vec<_>>(),
            [
                ("model", "essai.Q6_K.gguf", "llm-essai-model"),
                ("projector", "mmproj-essai.gguf", "llm-essai-projector")
            ]
        );
        assert_eq!(manquants[0].license.as_ref().map(|l| l.name.as_str()), Some("MIT"));
        // Un fichier à la bonne taille dans son dossier n'est plus à prendre ; à une autre taille, si.
        let ici = dossier(dossier_modeles.path(), &modele);
        fs::create_dir_all(&ici).unwrap();
        fs::write(ici.join("essai.Q6_K.gguf"), [0u8; 7]).unwrap();
        fs::write(ici.join("mmproj-essai.gguf"), [0u8; 2]).unwrap();
        let (telechargements, workflow) = telechargement(&modele, version, dossier_modeles.path(), coffre).unwrap();
        assert_eq!(
            telechargements
                .manquants(&workflow)
                .iter()
                .map(|m| m.role.as_str())
                .collect::<Vec<_>>(),
            ["projector"]
        );
    }
}
