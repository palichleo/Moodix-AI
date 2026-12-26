//! Les workflows (lib/native-workflows.mjs) : un mode de création d'une famille, ses fichiers, ses réglages et ce
//! que l'utilisateur ou Axolithe peut en changer.
//!
//! - `regles` : la vérification d'un workflow contre sa famille (`validateNativeWorkflow`), ses réglages, leurs
//!   bornes, ce qui tient lieu d'une valeur absente, l'empreinte.
//! - `travail` : le travail que le moteur Python reçoit (`resolveNativeWorkflow`), ce que l'utilisateur peut
//!   changer avant une création, le schéma de l'outil lu par le modèle.
//! - `catalogue` : les workflows livrés et ceux de l'utilisateur, leur état, leur disponibilité ici.
//!
//! Un workflow vérifié (`Workflow`) est son JSON tel qu'il est écrit, clés dans leur ordre : l'ordre des réglages
//! est celui que le moteur reçoit. Ses nombres sont tenus comme JavaScript les tient (`axolithe_core::json`) : un
//! `1.0` écrit dans un fichier est le `1` que l'ancien serveur envoyait.

pub mod catalogue;
pub mod regles;
pub mod travail;

#[cfg(test)]
mod essais;

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

use axolithe_core::json::{longueur, sans_espaces_autour};
use axolithe_core::{Code, Probleme};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::{Map, Value};

use crate::familles::Familles;

/// Un workflow pèse 2 Mio au plus.
pub const TAILLE_MAX: u64 = 2 * 1024 * 1024;

/// Les champs que le catalogue ajoute en listant un workflow, jamais écrits avec lui.
pub const CALCULES: [&str; 9] = [
    "digest",
    "ready",
    "unavailableReason",
    "automatic",
    "builtin",
    "customized",
    "update",
    "base",
    "unavailableKind",
];

/// Un workflow vérifié : son JSON, clés dans leur ordre, nombres à la façon de JavaScript.
#[derive(Debug, Clone, PartialEq)]
pub struct Workflow(Map<String, Value>);

/// Lu tel quel, sans vérification : pour ce qui ne lit que ses champs (les licences, les téléchargements, leurs
/// essais). Un workflow à faire passe par `regles::verifier`.
impl<'de> Deserialize<'de> for Workflow {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        Map::deserialize(deserializer).map(Workflow)
    }
}

impl Serialize for Workflow {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        self.0.serialize(serializer)
    }
}

fn texte_de<'a>(objet: &'a Map<String, Value>, cle: &str) -> &'a str {
    objet.get(cle).and_then(Value::as_str).unwrap_or_default()
}

impl Workflow {
    /// Un workflow déjà vérifié (par `regles`).
    pub(crate) fn verifie(objet: Map<String, Value>) -> Self {
        Workflow(objet)
    }

    /// Le même workflow, un champ changé, sans le vérifier de nouveau (pour un essai, ou un champ que la page lit).
    pub fn avec_champ(mut self, cle: &str, valeur: Value) -> Self {
        self.0.insert(cle.to_string(), valeur);
        self
    }

    pub fn objet(&self) -> &Map<String, Value> {
        &self.0
    }

    pub fn en_valeur(self) -> Value {
        Value::Object(self.0)
    }

    pub fn id(&self) -> &str {
        texte_de(&self.0, "id")
    }

    pub fn nom(&self) -> &str {
        texte_de(&self.0, "name")
    }

    pub fn pipeline(&self) -> &str {
        texte_de(&self.0, "pipeline")
    }

    pub fn media(&self) -> &str {
        texte_de(&self.0, "mediaType")
    }

    pub fn active(&self) -> bool {
        self.0.get("enabled").and_then(Value::as_bool) == Some(true)
    }

    pub fn empreinte(&self) -> &str {
        texte_de(&self.0, "digest")
    }

    /// Un brouillon importé d'un autre format (ComfyUI) : listé, jamais lancé.
    pub fn import_draft(&self) -> Option<&Value> {
        self.0.get("importDraft")
    }

    pub fn composants(&self) -> &Map<String, Value> {
        objet_de(self.0.get("components"))
    }

    pub fn composant(&self, role: &str) -> Option<&Map<String, Value>> {
        self.composants().get(role).and_then(Value::as_object)
    }

    pub fn parametres(&self) -> &Map<String, Value> {
        objet_de(self.0.get("parameters"))
    }

    pub fn loras(&self) -> &[Value] {
        liste_de(self.0.get("loras"))
    }

    pub fn places(&self) -> &[Value] {
        liste_de(self.0.get("references"))
    }

    pub fn profils(&self) -> Option<&Map<String, Value>> {
        self.0.get("profiles").and_then(Value::as_object)
    }

    /// Les fichiers qu'il nomme (ses composants, puis ses LoRA), avec leur rôle (`lora` pour un LoRA).
    pub fn fichiers(&self) -> Vec<(&str, &str)> {
        let composants = self.composants().iter().filter_map(|(role, composant)| {
            composant
                .get("file")
                .and_then(Value::as_str)
                .filter(|fichier| !fichier.is_empty())
                .map(|fichier| (role.as_str(), fichier))
        });
        let loras = self
            .loras()
            .iter()
            .filter_map(|lora| {
                lora.get("file")
                    .and_then(Value::as_str)
                    .filter(|fichier| !fichier.is_empty())
            })
            .map(|fichier| ("lora", fichier));
        composants.chain(loras).collect()
    }
}

static VIDE: std::sync::LazyLock<Map<String, Value>> = std::sync::LazyLock::new(Map::new);

pub(crate) fn objet_de(valeur: Option<&Value>) -> &Map<String, Value> {
    valeur.and_then(Value::as_object).unwrap_or(&VIDE)
}

pub(crate) fn liste_de(valeur: Option<&Value>) -> &[Value] {
    valeur.and_then(Value::as_array).map_or(&[], Vec::as_slice)
}

/// Un refus dit dans les mots de l'ancien serveur (en anglais : ce que vérifie l'éditeur, jamais l'utilisateur).
pub(crate) fn refus(raison: impl Into<String>) -> Probleme {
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

/// `identifier(value, label)` : l'identifiant, ou « Invalid <label> ».
pub(crate) fn identifiant<'a>(valeur: Option<&'a Value>, etiquette: &str) -> Result<&'a str, Probleme> {
    valeur
        .and_then(Value::as_str)
        .filter(|texte| identifiant_valide(texte))
        .ok_or_else(|| refus(format!("Invalid {etiquette}")))
}

/// `text(value, max, label, required)`.
pub(crate) fn texte(valeur: Option<&Value>, max: usize, etiquette: &str, requis: bool) -> Result<(), Probleme> {
    let bon = valeur
        .and_then(Value::as_str)
        .is_some_and(|texte| longueur(texte) <= max && (!requis || !sans_espaces_autour(texte).is_empty()));
    if bon {
        Ok(())
    } else {
        Err(refus(format!(
            "{etiquette} must be {}text of at most {max} characters",
            if requis { "nonempty " } else { "" }
        )))
    }
}

/// `keys(value, allowed, label)` : un objet dont chaque clé est permise.
pub(crate) fn cles<'a>(
    valeur: Option<&'a Value>,
    permises: &[&str],
    etiquette: &str,
) -> Result<&'a Map<String, Value>, Probleme> {
    match valeur.and_then(Value::as_object) {
        Some(objet) if objet.keys().all(|cle| permises.contains(&cle.as_str())) => Ok(objet),
        Some(_) | None => Err(refus(format!("Unsupported or invalid {etiquette}"))),
    }
}

/// `a === b` (et `includes`) sur des valeurs JSON : deux nombres par leur valeur, deux objets jamais.
pub(crate) fn egal_js(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::Array(_) | Value::Object(_), _) | (_, Value::Array(_) | Value::Object(_)) => false,
        (x, y) => x == y,
    }
}

/// Les fichiers de workflows d'un dossier, par identifiant (`workflowFiles`) : `<id>.json`, dans l'ordre des noms.
pub fn fichiers_du_dossier(dossier: &Path) -> Result<Vec<(String, PathBuf)>, Probleme> {
    let entrees = match fs::read_dir(dossier) {
        Ok(entrees) => entrees,
        Err(erreur) if erreur.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(erreur) => return Err(Probleme::interne(erreur)),
    };
    let mut noms: Vec<String> = entrees
        .filter_map(Result::ok)
        .map(|entree| entree.file_name().to_string_lossy().into_owned())
        .collect();
    // `Array.prototype.sort` : par unités UTF-16 (les noms gardés sont en ASCII).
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

/// Ce qui empêche de lire un fichier de workflow.
#[derive(Debug)]
pub enum Illisible {
    /// Il n'est pas là.
    Absent,
    /// Il est là, et ne se lit pas : la raison, dans les mots de l'ancien serveur.
    Refuse(Probleme),
}

impl Illisible {
    pub fn en_probleme(self, id: &str) -> Probleme {
        match self {
            Illisible::Absent => refus(format!("Workflow {id} not found")),
            Illisible::Refuse(probleme) => probleme,
        }
    }
}

fn illisible(erreur: std::io::Error) -> Illisible {
    if erreur.kind() == std::io::ErrorKind::NotFound {
        Illisible::Absent
    } else {
        Illisible::Refuse(refus(erreur.to_string()))
    }
}

/// `regularJson` : un fichier ordinaire (pas un lien) de 2 Mio au plus, son JSON, nombres à la JavaScript.
pub fn lire_json(chemin: &Path) -> Result<Value, Illisible> {
    let infos = fs::symlink_metadata(chemin).map_err(illisible)?;
    if !infos.is_file() {
        return Err(Illisible::Refuse(refus("Workflow file must be a regular file")));
    }
    if infos.len() > TAILLE_MAX {
        return Err(Illisible::Refuse(refus("Workflow exceeds the 2 MiB size limit")));
    }
    let mut octets = Vec::new();
    fs::File::open(chemin)
        .and_then(|fichier| fichier.take(TAILLE_MAX + 1).read_to_end(&mut octets))
        .map_err(illisible)?;
    if octets.len() as u64 > TAILLE_MAX {
        return Err(Illisible::Refuse(refus("Workflow exceeds the 2 MiB size limit")));
    }
    // `bytes.toString('utf8')` : une suite d'octets invalide devient U+FFFD, comme Node (qui refuse aussi un BOM).
    axolithe_core::json::lire(String::from_utf8_lossy(&octets).as_bytes())
        .map(axolithe_core::json::normaliser)
        .map_err(|erreur| Illisible::Refuse(refus(erreur.to_string())))
}

/// Lit le workflow `id` de `chemin` (`#readAt`), vérifié et ses réglages à lui (`settledWorkflow`).
pub fn lire(chemin: &Path, id: &str, familles: &Familles) -> Result<Workflow, Probleme> {
    let valeur = lire_json(chemin).map_err(|illisible| illisible.en_probleme(id))?;
    let workflow = regles::stabiliser(&valeur, familles)?;
    if workflow.id() != id {
        return Err(refus("Stored workflow id does not match its filename"));
    }
    Ok(workflow)
}

/// D'où vient un workflow.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Origine {
    /// Livré avec Axolithe.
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

/// Les workflows tels qu'ils sont écrits (`definitions`), sans état ni versions : les copies de l'utilisateur, puis
/// ceux qu'Axolithe livre et qu'aucune copie ne remplace (« … V2 » quand un nom est pris). Leurs fichiers ne sont pas
/// cherchés. Un workflow qui ne se lit pas est laissé de côté, et dit dans `ecartes`.
pub fn definitions(livres: &Path, utilisateur: &Path, familles: &Familles) -> Result<Definitions, Probleme> {
    let catalogue = catalogue::Catalogue::new(utilisateur, Some(livres));
    let lus = catalogue.entrees(familles, &catalogue::Etat::default(), None)?;
    Ok(Definitions {
        liste: lus
            .entrees
            .into_iter()
            .map(|entree| (entree.origine, entree.workflow))
            .collect(),
        ecartes: lus.ecartes,
    })
}
