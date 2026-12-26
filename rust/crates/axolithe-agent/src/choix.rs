//! Les choix de l'utilisateur sur ses modèles (lib/model-choices.mjs) : le modèle par défaut d'un usage
//! (`defaults`), « Quand il le choisit » réécrit (`words`), les modèles CLOUD ajoutés à sa liste (`added`) et s'ils
//! sont proposés à Axolithe (`offered`). Gardés dans la base (ligne `model-choices` des réglages, ce qu'était
//! data/model-choices.json) ; ici, leur lecture vérifiée et chaque changement, sans écrire : l'appelant écrit.

use serde_json::{Map, Value, json};

use crate::table::usage_de;
use axolithe_core::{Code, Probleme};

/// « Quand il le choisit » tient en autant de caractères (`WORDS_MAX`).
pub const MOTS_MAX: usize = 2000;

/// Un identifiant de modèle : un workflow, ou `cloud:…` (`ID`).
pub fn identifiant_valide(id: &str) -> bool {
    if let Some(reste) = id.strip_prefix("cloud:") {
        return (1..=80).contains(&reste.len())
            && reste
                .bytes()
                .all(|o| o.is_ascii_lowercase() || o.is_ascii_digit() || o == b'-');
    }
    (1..=128).contains(&id.len()) && id.bytes().all(|o| o.is_ascii_alphanumeric() || o == b'_' || o == b'-')
}

/// Les choix lus (`read`), dans leur ordre.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Choix {
    pub defaults: Map<String, Value>,
    pub words: Map<String, Value>,
    pub added: Vec<String>,
    pub offered: Map<String, Value>,
}

impl Choix {
    /// Ce que l'ancien fichier (ou la ligne des réglages) dit, gardé seulement ce qui se lit (`read`). Rien : aucun
    /// choix, Axolithe choisit comme avant.
    pub fn lire(donnees: Option<&Value>) -> Choix {
        let objet = |cle: &str| {
            donnees
                .and_then(|d| d.get(cle))
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default()
        };
        let mut choix = Choix::default();
        for (usage, id) in objet("defaults") {
            if usage_de(&usage).is_some()
                && let Some(id) = id.as_str().filter(|id| identifiant_valide(id))
            {
                choix.defaults.insert(usage, json!(id));
            }
        }
        for (id, texte) in objet("words") {
            if identifiant_valide(&id)
                && let Some(texte) = texte
                    .as_str()
                    .filter(|t| !axolithe_store::js::sans_espaces_autour(t).is_empty())
            {
                choix
                    .words
                    .insert(id, json!(axolithe_store::texte::debut(texte, MOTS_MAX)));
            }
        }
        choix.added = donnees
            .and_then(|d| d.get("added"))
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .filter(|id| id.starts_with("cloud:") && identifiant_valide(id))
            .map(str::to_string)
            .collect();
        for (id, valeur) in objet("offered") {
            if identifiant_valide(&id) && valeur.is_boolean() {
                choix.offered.insert(id, valeur);
            }
        }
        choix
    }

    /// Rien de choisi : la table n'a rien à changer.
    pub fn vides(&self) -> bool {
        self.defaults.is_empty() && self.words.is_empty()
    }

    /// Le mot réécrit d'un modèle, s'il y en a un.
    pub fn mots_de(&self, id: &str) -> Option<&str> {
        self.words.get(id).and_then(Value::as_str)
    }
}

/// Ce qui s'écrit : `{ version: 1, ...le reste du fichier, avec le changement }`, l'ordre des clés gardé.
fn ecrit(avant: Option<&Value>, change: impl FnOnce(&mut Map<String, Value>)) -> Value {
    let mut suivant = Map::new();
    for cle in ["defaults", "words", "added", "offered"] {
        suivant.insert(cle.into(), if cle == "added" { json!([]) } else { json!({}) });
    }
    if let Some(Value::Object(avant)) = avant {
        for (cle, valeur) in avant {
            suivant.insert(cle.clone(), valeur.clone());
        }
    }
    change(&mut suivant);
    let mut tout = Map::new();
    tout.insert("version".into(), json!(1));
    for (cle, valeur) in suivant {
        tout.insert(cle, valeur);
    }
    Value::Object(tout)
}

fn objet_de(suivant: &Map<String, Value>, cle: &str) -> Map<String, Value> {
    suivant.get(cle).and_then(Value::as_object).cloned().unwrap_or_default()
}

/// Le modèle par défaut d'un usage ; rien le rend à Axolithe (`setDefault`). Rend ce qu'il faut écrire.
pub fn poser_le_defaut(avant: Option<&Value>, usage: &Value, id: Option<&Value>) -> Result<Value, Probleme> {
    let Some(usage) = usage.as_str().filter(|u| usage_de(u).is_some()) else {
        return Err(Probleme::new(Code::AgentUsageInconnu));
    };
    let id = match id {
        None | Some(Value::Null) => None,
        Some(Value::String(id)) if identifiant_valide(id) => Some(id.clone()),
        Some(_) => return Err(Probleme::new(Code::AgentModeleInconnu).statut(400)),
    };
    Ok(ecrit(avant, |suivant| {
        let mut defauts = objet_de(suivant, "defaults");
        match id {
            None => {
                defauts.shift_remove(usage);
            }
            Some(id) => {
                defauts.insert(usage.to_string(), json!(id));
            }
        }
        suivant.insert("defaults".into(), Value::Object(defauts));
    }))
}

/// « Quand il le choisit » d'un modèle ; rien ou vide : le texte d'origine (`setWords`).
pub fn poser_les_mots(avant: Option<&Value>, id: &Value, texte: Option<&Value>) -> Result<Value, Probleme> {
    let Some(id) = id.as_str().filter(|id| identifiant_valide(id)) else {
        return Err(Probleme::new(Code::AgentModeleInconnu).statut(400));
    };
    let texte = match texte {
        None | Some(Value::Null) => None,
        Some(Value::String(t))
            if axolithe_store::js::longueur(t) <= MOTS_MAX && !t.contains(['\0', '\u{7}', '\u{1b}']) =>
        {
            Some(t.clone())
        }
        Some(_) => return Err(Probleme::new(Code::AgentMotsTropLongs).avec("max", MOTS_MAX)),
    };
    Ok(ecrit(avant, |suivant| {
        let mut mots = objet_de(suivant, "words");
        match texte
            .as_deref()
            .map(axolithe_store::js::sans_espaces_autour)
            .filter(|t| !t.is_empty())
        {
            None => {
                mots.shift_remove(id);
            }
            Some(t) => {
                mots.insert(id.to_string(), json!(t));
            }
        }
        suivant.insert("words".into(), Value::Object(mots));
    }))
}

fn cloud_valide(id: &Value) -> Result<String, Probleme> {
    id.as_str()
        .filter(|id| id.starts_with("cloud:") && identifiant_valide(id))
        .map(str::to_string)
        .ok_or_else(|| Probleme::new(Code::AgentModeleCloudInconnu))
}

/// Un modèle CLOUD ajouté à la liste, ou retiré (`setAdded`) ; retiré, il perd ses défauts et son interrupteur.
pub fn poser_l_ajout(avant: Option<&Value>, id: &Value, ajoute: bool) -> Result<Value, Probleme> {
    let id = cloud_valide(id)?;
    Ok(ecrit(avant, |suivant| {
        let mut liste: Vec<Value> = suivant
            .get("added")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .filter(|item| item.as_str() != Some(id.as_str()))
            .collect();
        if ajoute {
            liste.push(json!(id));
        }
        suivant.insert("added".into(), Value::Array(liste));
        if !ajoute {
            let defauts: Map<String, Value> = objet_de(suivant, "defaults")
                .into_iter()
                .filter(|(_, valeur)| valeur.as_str() != Some(id.as_str()))
                .collect();
            let offerts: Map<String, Value> = objet_de(suivant, "offered")
                .into_iter()
                .filter(|(cle, _)| *cle != id)
                .collect();
            suivant.insert("defaults".into(), Value::Object(defauts));
            suivant.insert("offered".into(), Value::Object(offerts));
        }
    }))
}

/// Un modèle CLOUD proposé à Axolithe, ou non (`setOffered`).
pub fn poser_l_offre(avant: Option<&Value>, id: &Value, offert: &Value) -> Result<Value, Probleme> {
    let id = cloud_valide(id)?;
    Ok(ecrit(avant, |suivant| {
        let mut offerts = objet_de(suivant, "offered");
        offerts.insert(id, json!(offert == &Value::Bool(true)));
        suivant.insert("offered".into(), Value::Object(offerts));
    }))
}
