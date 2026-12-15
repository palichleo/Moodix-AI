//! Les workflows (lib/native-workflows.mjs, la lecture) : ceux que Moodix livre (`runner/workflows/<id>.json`,
//! partagés avec le moteur Python : lus, jamais écrits) et les copies de l'utilisateur (`workflow/` des données).
//!
//! Un workflow est typé en entier : chaque champ que l'ancien code connaît a sa place, et un champ inconnu reste
//! dans `autres` (rien n'est perdu à la relecture). L'ordre des clés à l'écriture est celui du type, pas celui du
//! fichier : la page lit un objet, jamais un ordre ; l'empreinte (`canonical`) trie ses clés.
//!
//! Ce que `valider` vérifie (comme `validateNativeWorkflow`) : la taille (2 Mio), `schemaVersion` 1, l'identifiant,
//! le nom (1 à 120 caractères), la description (2 000), `enabled`, une famille connue et son `mediaType`, les rôles
//! des composants connus de la famille, chaque composant (`fixed` : asset et nom de fichier ; `model` : ses choix),
//! les politiques permises par la famille (`policies`), les champs connus du premier niveau (un champ inconnu est
//! refusé, comme avant), les LoRA (identifiants, nom de fichier, pas deux fois le même) et les places (`references` :
//! rôle connu de la famille, `required`, pas deux fois la même, pas plus que la famille n'en prend).
//!
//! Ce qu'elle ne couvre PAS encore (le catalogue, tâche 5a) : les réglages comparés à ceux de la famille
//! (`validatePolicy`, `checkNarrowing`, `valueMatches`, `requiredParameters`), `optional`, `promptTemplate`,
//! `promptExpansion`, le nombre et l'intensité des LoRA de la famille, `profiles`, les brouillons importés
//! (`importDraft`), `settledWorkflow` (un réglage laissé à l'assistant rendu fixe), `nameLoras`, l'empreinte
//! (`digest`), l'état des workflows (`hidden`, `basedOn`, `changed` de workflow-natives.json), et ce que le
//! registre des fichiers et les versions font d'un workflow (`fitted`, `applied`).

use std::fs;
use std::path::Path;

use indexmap::IndexMap;
use moodix_core::{Code, Probleme};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::familles::{Familles, Media};

/// Un workflow pèse 2 Mio au plus.
pub const TAILLE_MAX: u64 = 2 * 1024 * 1024;

/// Comment un composant est choisi.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PolitiqueComposant {
    /// Un fichier donné (`asset`, `file`).
    Fixed,
    /// L'assistant choisit parmi `choices`.
    Model,
}

/// Un composant d'un workflow : le fichier qu'il lit.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Composant {
    pub policy: PolitiqueComposant,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset: Option<String>,
    /// Le nom du fichier là où il a été enregistré : une autre installation retrouve les mêmes poids.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub choices: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(flatten)]
    pub autres: Map<String, Value>,
}

/// Comment un réglage est tenu.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PolitiqueReglage {
    /// Sa valeur (`value`) ; l'utilisateur la change pour une création, dans ses bornes.
    Fixed,
    /// L'assistant le donne, `default` sinon.
    Model,
    /// Tiré au hasard (la graine).
    Random,
    /// Éteint (un LoRA).
    Off,
}

/// Un réglage d'un workflow, d'un LoRA (`enabled`, `strength`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reglage {
    pub policy: PolitiqueReglage,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<Value>,
    #[serde(default, rename = "type", skip_serializing_if = "Option::is_none")]
    pub genre: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min: Option<serde_json::Number>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max: Option<serde_json::Number>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_length: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub choices: Option<Vec<Value>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(flatten)]
    pub autres: Map<String, Value>,
}

/// Un LoRA d'un workflow : un fichier du modèle, comme ses composants.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Lora {
    pub id: String,
    pub asset: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub enabled: Reglage,
    pub strength: Reglage,
    #[serde(flatten)]
    pub autres: Map<String, Value>,
}

/// Une place d'un workflow (une image de début, une vidéo à agrandir…).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Place {
    pub id: String,
    pub role: String,
    pub required: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(flatten)]
    pub autres: Map<String, Value>,
}

/// Un workflow, tel qu'il est écrit, et ce que le catalogue en dit quand il le liste (`ready`, `builtin`…).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Workflow {
    pub schema_version: u32,
    pub id: String,
    pub enabled: bool,
    pub pipeline: String,
    pub media_type: Media,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub components: IndexMap<String, Composant>,
    pub parameters: IndexMap<String, Reglage>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub optional: Option<Map<String, Value>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profiles: Option<Map<String, Value>>,
    pub loras: Vec<Lora>,
    pub references: Vec<Place>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt_template: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt_expansion: Option<Value>,
    /// Un brouillon importé d'un autre format (ComfyUI) : à finir avant de servir.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub import_draft: Option<Value>,
    // Ce que le catalogue ajoute en listant : jamais écrit dans un fichier.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub digest: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ready: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unavailable_reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unavailable_kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub automatic: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub builtin: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub customized: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub update: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base: Option<Value>,
    /// Un champ que l'ancien code ne connaît pas : gardé, et refusé par `valider`.
    #[serde(flatten)]
    pub autres: Map<String, Value>,
}

impl Workflow {
    /// Les fichiers qu'il nomme (ses composants fixés, puis ses LoRA), avec leur rôle (`lora` pour un LoRA).
    pub fn fichiers(&self) -> Vec<(&str, &str)> {
        let composants = self.components.iter().filter_map(|(role, composant)| {
            composant
                .file
                .as_deref()
                .filter(|fichier| !fichier.is_empty())
                .map(|fichier| (role.as_str(), fichier))
        });
        let loras = self
            .loras
            .iter()
            .filter_map(|lora| lora.file.as_deref().filter(|fichier| !fichier.is_empty()))
            .map(|fichier| ("lora", fichier));
        composants.chain(loras).collect()
    }
}

fn invalide(raison: impl Into<String>) -> Probleme {
    Probleme::new(Code::WorkflowInvalide).avec("raison", raison.into())
}

/// `identifier` : lettres, chiffres, `_` et `-`, 80 au plus, jamais un nom réservé de Windows.
pub fn identifiant_valide(valeur: &str) -> bool {
    let mut lettres = valeur.chars();
    let forme = valeur.len() <= 80
        && lettres.next().is_some_and(|premiere| premiere.is_ascii_alphanumeric())
        && lettres.all(|lettre| lettre.is_ascii_alphanumeric() || lettre == '_' || lettre == '-');
    let bas = valeur.to_ascii_lowercase();
    let reserve = matches!(
        bas.as_str(),
        "con" | "prn" | "aux" | "nul" | "constructor" | "prototype"
    ) || ((bas.starts_with("com") || bas.starts_with("lpt"))
        && bas.len() == 4
        && bas.as_bytes().get(3).is_some_and(u8::is_ascii_digit));
    forme && !reserve
}

fn nom_de_fichier_valide(fichier: &str) -> bool {
    !fichier.is_empty() && fichier.chars().count() <= 255 && !fichier.contains(['\\', '/', '\0'])
}

fn texte(valeur: Option<&str>, max: usize, quoi: &str, requis: bool) -> Result<(), Probleme> {
    let valeur = valeur.unwrap_or_default();
    if valeur.encode_utf16().count() > max || (requis && valeur.trim().is_empty()) {
        return Err(invalide(format!(
            "{quoi} must be {}text of at most {max} characters",
            if requis { "nonempty " } else { "" }
        )));
    }
    Ok(())
}

/// Vérifie un workflow (voir l'en-tête du module pour ce qui ne l'est pas encore).
pub fn valider(workflow: &Workflow, familles: &Familles) -> Result<(), Probleme> {
    if let Some(cle) = workflow.autres.keys().next() {
        return Err(invalide(format!("Unsupported or invalid workflow fields ({cle})")));
    }
    if workflow.import_draft.is_some() {
        return Err(invalide("Imported workflow drafts are read by the catalog"));
    }
    if workflow.schema_version != 1 {
        return Err(invalide("Unsupported native workflow schemaVersion"));
    }
    if !identifiant_valide(&workflow.id) {
        return Err(invalide("Invalid workflow id"));
    }
    texte(Some(&workflow.name), 120, "Workflow name", true)?;
    if workflow.description.is_none() {
        return Err(invalide("Workflow description must be text of at most 2000 characters"));
    }
    texte(workflow.description.as_deref(), 2000, "Workflow description", false)?;
    let famille = familles
        .get(&workflow.pipeline)
        .ok_or_else(|| invalide("Unsupported pipeline"))?;
    if famille.media_type != workflow.media_type {
        return Err(invalide("Unsupported pipeline or mediaType"));
    }
    for (role, composant) in &workflow.components {
        let spec = famille
            .components
            .get(role)
            .ok_or_else(|| invalide("Unsupported or invalid component roles"))?;
        valider_composant(composant, role)?;
        if let Some(permises) = spec.autres.get("policies").and_then(Value::as_array) {
            let nom = serde_json::to_value(composant.policy).unwrap_or(Value::Null);
            if !permises.contains(&nom) {
                let liste: Vec<&str> = permises.iter().filter_map(Value::as_str).collect();
                let quoi = if spec.label.is_empty() {
                    role.as_str()
                } else {
                    spec.label.as_str()
                };
                return Err(invalide(format!("{quoi} must be {}", liste.join(" or "))));
            }
        }
    }
    for nom in workflow.parameters.keys() {
        if !famille.parameters.contains_key(nom) {
            return Err(invalide("Unsupported or invalid parameters"));
        }
    }
    let mut vus = Vec::new();
    for lora in &workflow.loras {
        if !identifiant_valide(&lora.id) || !identifiant_valide(&lora.asset) {
            return Err(invalide("Invalid LoRA id"));
        }
        if lora
            .file
            .as_deref()
            .is_some_and(|fichier| !nom_de_fichier_valide(fichier))
        {
            return Err(invalide("Invalid LoRA file name"));
        }
        texte(lora.description.as_deref(), 1000, "LoRA description", false)?;
        if vus.contains(&lora.id) {
            return Err(invalide("Duplicate LoRA id"));
        }
        vus.push(lora.id.clone());
    }
    if workflow.references.len() > 64 {
        return Err(invalide("References must be an array of at most 64 entries"));
    }
    let mut places = Vec::new();
    for place in &workflow.references {
        if !identifiant_valide(&place.id) {
            return Err(invalide("Invalid reference id"));
        }
        if places.contains(&place.id) || !famille.roles.contains_key(&place.role) {
            return Err(invalide("Invalid or duplicate reference slot/role"));
        }
        places.push(place.id.clone());
        if place.name.is_some() {
            texte(place.name.as_deref(), 120, "Reference name", true)?;
        }
        texte(place.description.as_deref(), 1000, "Reference description", false)?;
    }
    for (role, spec) in &famille.roles {
        let max = spec.autres.get("max").and_then(Value::as_u64).unwrap_or(1);
        let prises = workflow.references.iter().filter(|place| &place.role == role).count() as u64;
        if prises > max {
            let etiquette = spec.autres.get("label").and_then(Value::as_str).unwrap_or_default();
            return Err(invalide(format!(
                "{} accepts at most {max} {etiquette} slot(s)",
                famille.label
            )));
        }
    }
    Ok(())
}

fn valider_composant(composant: &Composant, role: &str) -> Result<(), Probleme> {
    match composant.policy {
        PolitiqueComposant::Fixed => {
            let connus = composant.choices.is_none() && composant.default.is_none() && composant.description.is_none();
            if !connus || !composant.autres.is_empty() {
                return Err(invalide(format!("Unsupported or invalid {role} component policy")));
            }
            if !composant.asset.as_deref().is_some_and(identifiant_valide) {
                return Err(invalide("Invalid asset id"));
            }
            if composant
                .file
                .as_deref()
                .is_some_and(|fichier| !nom_de_fichier_valide(fichier))
            {
                return Err(invalide(format!("Invalid {role} file name")));
            }
        }
        PolitiqueComposant::Model => {
            if composant.asset.is_some() || composant.file.is_some() || !composant.autres.is_empty() {
                return Err(invalide(format!("Unsupported or invalid {role} component policy")));
            }
            let choix = composant.choices.as_deref().unwrap_or_default();
            let uniques = choix.iter().enumerate().all(|(rang, id)| !choix[..rang].contains(id));
            if choix.is_empty() || choix.len() > 128 || !uniques {
                return Err(invalide(format!("Select compatible {role} asset choices")));
            }
            if !choix.iter().all(|id| identifiant_valide(id)) {
                return Err(invalide("Invalid asset id"));
            }
            if composant.default.as_ref().is_some_and(|defaut| !choix.contains(defaut)) {
                return Err(invalide(format!("Invalid {role} default asset")));
            }
            texte(
                composant.description.as_deref(),
                1000,
                &format!("{role} description"),
                false,
            )?;
        }
    }
    Ok(())
}

/// Les fichiers de workflows d'un dossier, par identifiant (`workflowFiles`) : `<id>.json`, dans l'ordre des noms.
pub fn fichiers_du_dossier(dossier: &Path) -> Result<Vec<(String, std::path::PathBuf)>, Probleme> {
    let entrees = match fs::read_dir(dossier) {
        Ok(entrees) => entrees,
        Err(erreur) if erreur.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(erreur) => return Err(Probleme::interne(erreur)),
    };
    let mut noms: Vec<String> = entrees
        .filter_map(Result::ok)
        .map(|entree| entree.file_name().to_string_lossy().into_owned())
        .collect();
    noms.sort();
    Ok(noms
        .into_iter()
        .filter_map(|nom| {
            let id = nom.strip_suffix(".json")?.to_string();
            let forme = id.len() <= 80
                && id
                    .chars()
                    .next()
                    .is_some_and(|premiere| premiere.is_ascii_alphanumeric())
                && id
                    .chars()
                    .all(|lettre| lettre.is_ascii_alphanumeric() || lettre == '_' || lettre == '-');
            forme.then(|| (id, dossier.join(&nom)))
        })
        .collect())
}

/// Lit le workflow `id` de `chemin` (`regularJson`, `#readAt`) : un fichier ordinaire (pas un lien) de 2 Mio au plus,
/// dont l'identifiant est celui de son nom, vérifié.
pub fn lire(chemin: &Path, id: &str, familles: &Familles) -> Result<Workflow, Probleme> {
    let infos = fs::symlink_metadata(chemin).map_err(|erreur| {
        if erreur.kind() == std::io::ErrorKind::NotFound {
            invalide(format!("Workflow {id} not found"))
        } else {
            Probleme::interne(erreur)
        }
    })?;
    if !infos.is_file() {
        return Err(invalide("Workflow file must be a regular file"));
    }
    if infos.len() > TAILLE_MAX {
        return Err(invalide("Workflow exceeds the 2 MiB size limit"));
    }
    let octets = fs::read(chemin).map_err(Probleme::interne)?;
    if octets.len() as u64 > TAILLE_MAX {
        return Err(invalide("Workflow exceeds the 2 MiB size limit"));
    }
    let workflow: Workflow =
        serde_json::from_slice(&octets).map_err(|erreur| invalide(format!("Invalid workflow ({erreur})")))?;
    if workflow.id != id {
        return Err(invalide("Stored workflow id does not match its filename"));
    }
    valider(&workflow, familles)?;
    Ok(workflow)
}

/// D'où vient un workflow des définitions.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Origine {
    /// Livré avec Moodix.
    Livre,
    /// La copie de l'utilisateur d'un workflow livré.
    Modifie,
    /// Créé ou importé par l'utilisateur.
    Utilisateur,
}

/// Ce que `definitions` rend : les workflows lus, et ceux laissés de côté (dits au journal).
#[derive(Debug, Clone, Default)]
pub struct Definitions {
    pub liste: Vec<(Origine, Workflow)>,
    pub ecartes: Vec<String>,
}

/// Les workflows tels qu'ils sont écrits (`definitions`) : les copies de l'utilisateur, puis ceux que Moodix livre
/// et qu'aucune copie ne remplace. Leurs fichiers ne sont pas cherchés. Un workflow qui ne se lit pas est laissé de
/// côté, et dit dans `ecartes` (le journal), comme avant.
pub fn definitions(livres: &Path, utilisateur: &Path, familles: &Familles) -> Result<Definitions, Probleme> {
    let livres = fichiers_du_dossier(livres)?;
    let siens = fichiers_du_dossier(utilisateur)?;
    let mut liste = Vec::new();
    let mut ecartes = Vec::new();
    for (id, chemin) in &siens {
        match lire(chemin, id, familles) {
            Ok(workflow) => {
                let origine = if livres.iter().any(|(livre, _)| livre == id) {
                    Origine::Modifie
                } else {
                    Origine::Utilisateur
                };
                liste.push((origine, workflow));
            }
            Err(erreur) => ecartes.push(format!("Skipped workflow {id}.json: {}", erreur.texte())),
        }
    }
    for (id, chemin) in &livres {
        if siens.iter().any(|(sien, _)| sien == id) {
            continue;
        }
        match lire(chemin, id, familles) {
            Ok(workflow) => liste.push((Origine::Livre, workflow)),
            Err(erreur) => ecartes.push(format!("Skipped shipped workflow {id}.json: {}", erreur.texte())),
        }
    }
    Ok(Definitions { liste, ecartes })
}

#[cfg(test)]
mod essais {
    use super::*;
    use crate::familles;

    fn racine() -> std::path::PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..")
    }

    fn les_familles() -> Familles {
        familles::lire(&racine().join("runner/families")).unwrap()
    }

    #[test]
    fn les_workflows_livres_se_lisent_tous_sans_rien_perdre() {
        let familles = les_familles();
        let dossier = racine().join("runner/workflows");
        let fichiers = fichiers_du_dossier(&dossier).unwrap();
        assert!(fichiers.len() >= 18);
        for (id, chemin) in &fichiers {
            let workflow = lire(chemin, id, &familles).unwrap_or_else(|erreur| panic!("{id} : {erreur}"));
            let ecrit: Value = serde_json::from_slice(&fs::read(chemin).unwrap()).unwrap();
            let relu = serde_json::to_value(&workflow).unwrap();
            assert_eq!(trie(relu), trie(ecrit), "{id}");
        }
    }

    fn trie(valeur: Value) -> Value {
        match valeur {
            Value::Object(objet) => {
                let mut objet: Map<String, Value> =
                    objet.into_iter().map(|(cle, valeur)| (cle, trie(valeur))).collect();
                objet.sort_keys();
                Value::Object(objet)
            }
            Value::Array(liste) => Value::Array(liste.into_iter().map(trie).collect()),
            autre @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_)) => autre,
        }
    }

    #[test]
    fn un_champ_inconnu_est_garde_puis_refuse() {
        let familles = les_familles();
        let (id, chemin) = fichiers_du_dossier(&racine().join("runner/workflows"))
            .unwrap()
            .remove(0);
        let mut ecrit: Value = serde_json::from_slice(&fs::read(chemin).unwrap()).unwrap();
        ecrit["nouveau"] = serde_json::json!({ "a": 1 });
        let workflow: Workflow = serde_json::from_value(ecrit).unwrap();
        assert_eq!(workflow.autres["nouveau"], serde_json::json!({ "a": 1 }));
        assert_eq!(serde_json::to_value(&workflow).unwrap()["nouveau"]["a"], 1);
        let refus = valider(&workflow, &familles).unwrap_err();
        assert!(
            refus.texte().contains("Unsupported or invalid workflow fields"),
            "{}",
            refus.texte()
        );
        assert_eq!(workflow.id, id);
    }

    #[test]
    fn les_refus_de_l_ancien_code() {
        let familles = les_familles();
        let (_, chemin) = fichiers_du_dossier(&racine().join("runner/workflows"))
            .unwrap()
            .remove(0);
        let bon: Workflow = serde_json::from_slice(&fs::read(chemin).unwrap()).unwrap();
        let refus = |changer: &dyn Fn(&mut Workflow)| {
            let mut workflow = bon.clone();
            changer(&mut workflow);
            valider(&workflow, &familles).unwrap_err().texte()
        };
        assert_eq!(
            refus(&|w| w.schema_version = 2),
            "Unsupported native workflow schemaVersion"
        );
        assert_eq!(refus(&|w| w.id = "con".into()), "Invalid workflow id");
        assert_eq!(refus(&|w| w.id = "a/b".into()), "Invalid workflow id");
        assert_eq!(
            refus(&|w| w.name = "  ".into()),
            "Workflow name must be nonempty text of at most 120 characters"
        );
        assert_eq!(refus(&|w| w.pipeline = "inconnue".into()), "Unsupported pipeline");
        assert_eq!(
            refus(&|w| w.media_type = Media::Object),
            "Unsupported pipeline or mediaType"
        );
        assert!(
            refus(&|w| {
                if let Some(composant) = w.components.values_mut().next() {
                    composant.file = Some("../x".into());
                }
            })
            .ends_with("file name")
        );
        assert!(valider(&bon, &familles).is_ok());
    }

    #[test]
    fn les_copies_de_l_utilisateur_passent_avant_celles_livrees() {
        let familles = les_familles();
        let livres = racine().join("runner/workflows");
        let (id, chemin) = fichiers_du_dossier(&livres).unwrap().remove(0);
        let siens = tempfile::tempdir().unwrap();
        let mut copie: Value = serde_json::from_slice(&fs::read(chemin).unwrap()).unwrap();
        copie["name"] = "Ma copie".into();
        fs::write(siens.path().join(format!("{id}.json")), copie.to_string()).unwrap();
        fs::write(siens.path().join("abime.json"), "{").unwrap();
        let Definitions { liste, ecartes } = definitions(&livres, siens.path(), &familles).unwrap();
        assert_eq!(liste[0].0, Origine::Modifie);
        assert_eq!(liste[0].1.name, "Ma copie");
        assert_eq!(liste.iter().filter(|(_, workflow)| workflow.id == id).count(), 1);
        assert_eq!(ecartes.len(), 1);
        assert!(ecartes[0].starts_with("Skipped workflow abime.json"));
    }
}
