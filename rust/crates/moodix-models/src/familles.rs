//! Les familles de génération (lib/families.mjs) : déclarées une fois, dans `runner/families/<nom>.json`, lues par
//! ce serveur et par le moteur Python. Rien d'autre dans Moodix ne nomme une famille. Ces fichiers sont lus, jamais
//! écrits.
//!
//! Chaque famille est lue deux fois : en entier (`manifeste`, tel qu'il est écrit, pour ce qui le lit comme du JSON :
//! `fichiers`, la page) et en partie, typée (`Famille`) pour ce que le serveur décide. Un champ que le type ne nomme
//! pas reste dans `autres` : rien n'est perdu.

use std::fs;
use std::path::Path;

use indexmap::IndexMap;
use moodix_core::{Code, Probleme};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// Ce qu'une famille crée.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Media {
    Image,
    Video,
    Audio,
    Object,
}

/// Ce que reçoit une place d'une famille (`roles.<rôle>.media`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MediaRecu {
    Image,
    Video,
    Audio,
}

/// Le modèle qu'une famille sert, tel que la page Modèles le montre (`model`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModeleFamille {
    pub name: String,
    pub does: String,
    pub group: String,
    pub order: serde_json::Number,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    /// Le nom court des fichiers qu'elle connaît, par ce que leur nom tient (`match` : un motif).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub names: Vec<NomConnu>,
    /// Les autres versions que Moodix sait télécharger (des noms de fichiers de runner/downloads.json).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub downloads: Vec<String>,
    /// La section où elle est montrée quand ce n'est pas la sienne (pi H3 dans MiniMax H3).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub section: Option<String>,
    #[serde(flatten)]
    pub autres: Map<String, Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NomConnu {
    #[serde(rename = "match")]
    pub motif: String,
    pub name: String,
}

/// Un composant d'une famille : la sorte de fichier qu'il lit et le dossier où il est rangé.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposantFamille {
    pub label: String,
    pub folder: String,
    pub required: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub format: Option<String>,
    #[serde(flatten)]
    pub autres: Map<String, Value>,
}

/// Une place d'une famille (une image de début, une vidéo guide…) : le rôle des outils qu'elle tient (`as`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RoleFamille {
    #[serde(rename = "as")]
    pub comme: String,
    pub media: MediaRecu,
    #[serde(flatten)]
    pub autres: Map<String, Value>,
}

/// Une famille, typée là où le serveur la lit.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Famille {
    pub family: String,
    pub label: String,
    pub media_type: Media,
    pub model: ModeleFamille,
    pub tasks: Value,
    pub components: IndexMap<String, ComposantFamille>,
    pub parameters: Map<String, Value>,
    pub roles: IndexMap<String, RoleFamille>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preference: Option<serde_json::Number>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hidden: Option<Value>,
    #[serde(flatten)]
    pub autres: Map<String, Value>,
}

/// Toutes les familles offertes, par nom (dans l'ordre des fichiers), et chacune telle qu'elle est écrite.
#[derive(Debug, Clone, Default)]
pub struct Familles {
    pub familles: IndexMap<String, Famille>,
    pub manifestes: Map<String, Value>,
}

impl Familles {
    pub fn get(&self, nom: &str) -> Option<&Famille> {
        self.familles.get(nom)
    }

    /// Le dossier où un composant d'une famille est rangé (`spec.folder`).
    pub fn dossier_du_composant(&self, famille: &str, role: &str) -> Option<&str> {
        self.get(famille)?.components.get(role).map(|spec| spec.folder.as_str())
    }
}

fn nom_valide(nom: &str) -> bool {
    let mut lettres = nom.chars();
    nom.len() <= 40
        && lettres.next().is_some_and(|premiere| premiere.is_ascii_lowercase())
        && lettres.all(|lettre| lettre.is_ascii_lowercase() || lettre.is_ascii_digit() || lettre == '_')
}

fn invalide(raison: String) -> Probleme {
    Probleme::new(Code::FamilleInvalide).avec("raison", raison)
}

/// Lit les familles de `dossier` (`runner/families`). Sans ce dossier : aucune famille, Moodix discute quand même.
/// Une famille marquée `hidden` (prête dans le moteur avant d'être offerte) n'est pas lue du tout. Un fichier mal
/// formé arrête tout, comme l'ancien serveur : c'est un fichier livré avec Moodix.
pub fn lire(dossier: &Path) -> Result<Familles, Probleme> {
    let entrees = match fs::read_dir(dossier) {
        Ok(entrees) => entrees,
        Err(erreur) if erreur.kind() == std::io::ErrorKind::NotFound => return Ok(Familles::default()),
        Err(erreur) => return Err(Probleme::interne(erreur)),
    };
    let mut noms: Vec<String> = entrees
        .filter_map(Result::ok)
        .map(|entree| entree.file_name().to_string_lossy().into_owned())
        .filter(|nom| nom.ends_with(".json"))
        .collect();
    noms.sort();
    let mut familles = Familles::default();
    for fichier in noms {
        let texte = fs::read_to_string(dossier.join(&fichier)).map_err(Probleme::interne)?;
        // Les nombres comme JavaScript les tient : un `1.0` écrit dans une famille est le `1` que le moteur reçoit.
        let manifeste: Value = serde_json::from_str(&texte)
            .map(moodix_core::json::normaliser)
            .map_err(|erreur| invalide(format!("{fichier} : {erreur}")))?;
        if manifeste.get("hidden").is_some_and(vrai_js) {
            continue;
        }
        let nom = fichier.trim_end_matches(".json").to_string();
        if manifeste.get("family").and_then(Value::as_str) != Some(nom.as_str()) || !nom_valide(&nom) {
            return Err(invalide(format!(
                "Family manifest {fichier} must declare family \"{nom}\""
            )));
        }
        for cle in ["label", "mediaType", "tasks", "components", "parameters", "roles"] {
            if manifeste.get(cle).is_none() {
                return Err(invalide(format!("Family manifest {fichier} lacks {cle}")));
            }
        }
        let famille: Famille = serde_json::from_value(manifeste.clone()).map_err(|erreur| {
            invalide(format!(
                "Family {nom} : {erreur} (a role needs \"as\" and an image, video or audio media)"
            ))
        })?;
        familles.familles.insert(nom.clone(), famille);
        familles.manifestes.insert(nom, manifeste);
    }
    Ok(familles)
}

/// Une valeur vraie pour JavaScript (`if (manifest.hidden)`).
fn vrai_js(valeur: &Value) -> bool {
    match valeur {
        Value::Null => false,
        Value::Bool(vrai) => *vrai,
        Value::Number(nombre) => nombre.as_f64().is_some_and(|n| n != 0.0),
        Value::String(texte) => !texte.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    fn racine() -> std::path::PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..")
    }

    #[test]
    fn les_familles_livrees_se_lisent_toutes() {
        let familles = lire(&racine().join("runner/families")).unwrap();
        assert_eq!(familles.familles.len(), familles.manifestes.len());
        assert!(familles.familles.len() >= 18);
        let krea = familles.get("krea2").unwrap();
        assert_eq!(krea.media_type, Media::Image);
        assert_eq!(krea.model.name, "Krea 2");
        // Rien n'est perdu : la famille relue en JSON est celle du fichier, au champ près.
        for (nom, famille) in &familles.familles {
            let relue = serde_json::to_value(famille).unwrap();
            let mut ecrite = familles.manifestes[nom].as_object().unwrap().clone();
            let mut relue = relue.as_object().unwrap().clone();
            ecrite.sort_keys();
            relue.sort_keys();
            assert_eq!(Value::Object(relue), Value::Object(ecrite), "{nom}");
        }
    }

    #[test]
    fn sans_dossier_aucune_famille() {
        let dossier = tempfile::tempdir().unwrap();
        assert!(lire(&dossier.path().join("absent")).unwrap().familles.is_empty());
    }

    #[test]
    fn une_famille_cachee_n_est_pas_lue_et_un_nom_faux_est_refuse() {
        let dossier = tempfile::tempdir().unwrap();
        fs::write(
            dossier.path().join("prete.json"),
            r#"{"family":"prete","hidden":"pas encore"}"#,
        )
        .unwrap();
        assert!(lire(dossier.path()).unwrap().familles.is_empty());
        fs::write(dossier.path().join("autre.json"), r#"{"family":"pas_lui"}"#).unwrap();
        let refus = lire(dossier.path()).unwrap_err();
        assert!(
            refus.texte().contains("must declare family \"autre\""),
            "{}",
            refus.texte()
        );
    }
}
