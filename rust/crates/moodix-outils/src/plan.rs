//! Le plan de travail du modèle (`todowrite`, repris de l'outil d'OpenCode 2.4.5, `todowrite.txt`) : une liste
//! d'étapes que le modèle réécrit en entier à chaque appel, chacune à faire, en cours ou faite, et que l'utilisateur
//! voit à l'écran. Le modèle choisit seul de s'en servir : c'est la description de l'outil qui lui dit quand.
//!
//! L'outil n'écrit rien sur le disque et ne demande jamais d'accord : il vérifie la liste et dit au modèle où il en
//! est. La boucle garde la liste avec le message (`Boite::appeler` réussi, puis `lire_l_appel`). Il ne parle ni de
//! fichiers ni de commandes : une étape peut aussi bien être « créer l'image » que « l'animer ».
//!
//! Écarts avec OpenCode : trois états seulement (pas `cancelled`), une seule étape en cours à la fois (une ligne de
//! plus dans la description), et une liste mal formée rendue au modèle avec la raison exacte.

use futures_util::future::BoxFuture;
use serde_json::{Value, json};

use crate::accord::Contexte;
use crate::arguments;
use crate::outil::{Echec, Outil, Rendu, Spec};

/// Le nom de l'outil, tel que le modèle l'appelle.
pub const NOM: &str = "todowrite";
/// Les étapes d'un plan, au plus.
pub const TACHES_MAX: usize = 50;
/// Le texte d'une étape, au plus (en caractères).
pub const TEXTE_MAX: usize = 300;

/// La description d'OpenCode, mot pour mot, avec la ligne d'une seule étape en cours.
const DESCRIPTION: &str = "Create and update a todo list for the current session. The user sees it as your working plan.

Use it proactively when a task has 3 or more distinct steps, or when the user gives several tasks or asks for a todo list. Skip it for a single simple task or a purely conversational request. When in doubt, use it.

- Send the full list on every call; it replaces the previous one.
- Mark items `in_progress` when you start them and `completed` as soon as they're actually done.
- Keep only one item `in_progress` at a time.
- Only call it when the list changes.";

/// Où en est une étape.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Etat {
    AFaire,
    EnCours,
    Faite,
}

impl Etat {
    const TOUS: [Etat; 3] = [Etat::AFaire, Etat::EnCours, Etat::Faite];

    /// Le mot que le modèle écrit.
    pub fn mot(self) -> &'static str {
        match self {
            Etat::AFaire => "pending",
            Etat::EnCours => "in_progress",
            Etat::Faite => "completed",
        }
    }

    /// L'état que dit `mot`, à la casse et au séparateur près (« In progress », « in-progress »).
    fn lu(mot: &str) -> Option<Etat> {
        let plat: String = mot
            .trim()
            .chars()
            .map(|c| {
                if c == ' ' || c == '-' {
                    '_'
                } else {
                    c.to_ascii_lowercase()
                }
            })
            .collect();
        Etat::TOUS.into_iter().find(|etat| etat.mot() == plat)
    }
}

/// Une étape du plan.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Tache {
    pub texte: String,
    pub etat: Etat,
}

pub struct Plan {
    spec: Spec,
}

impl Default for Plan {
    fn default() -> Self {
        Self::new()
    }
}

impl Plan {
    pub fn new() -> Self {
        let etats: Vec<&str> = Etat::TOUS.iter().map(|etat| etat.mot()).collect();
        Self {
            spec: Spec {
                nom: NOM.into(),
                description: DESCRIPTION.into(),
                parametres: json!({
                    "additionalProperties": false,
                    "properties": {
                        "todos": {
                            "description": "The updated todo list",
                            "items": {
                                "additionalProperties": false,
                                "properties": {
                                    "content": {"description": "Brief description of the task", "type": "string"},
                                    "status": {
                                        "description": "Current status of the task: pending, in_progress, completed",
                                        "enum": etats,
                                        "type": "string",
                                    },
                                },
                                "required": ["content", "status"],
                                "type": "object",
                            },
                            "type": "array",
                        },
                    },
                    "required": ["todos"],
                    "type": "object",
                }),
            },
        }
    }

    /// Le plan qu'un appel réussi a donné, relu de ce que le modèle a écrit ; rien quand l'appel ne vaut pas.
    pub fn lire_l_appel(&self, ecrit: &str) -> Option<Vec<Tache>> {
        let saisis = arguments::lire(ecrit)
            .and_then(|saisis| arguments::reparer(saisis, &self.spec.parametres))
            .ok()?;
        lire(&saisis).ok()
    }
}

/// Les étapes de `arguments`, ou ce qui ne va pas, à dire au modèle. Ils sont déjà passés par `arguments::reparer`,
/// comme pour tout outil : un `todos` absent ou qui n'est pas une liste y est refusé avec sa raison.
pub fn lire(arguments: &Value) -> Result<Vec<Tache>, Echec> {
    let Some(liste) = arguments["todos"].as_array() else {
        return Err(Echec::new("\"todos\" must be an array of {content, status} items"));
    };
    if liste.len() > TACHES_MAX {
        return Err(Echec(format!(
            "too many items ({}, at most {TACHES_MAX}). Merge small steps.",
            liste.len()
        )));
    }
    let mut taches = Vec::with_capacity(liste.len());
    for (rang, element) in liste.iter().enumerate() {
        let Some(objet) = element.as_object() else {
            return Err(Echec(format!(
                "todos[{rang}] must be an object with \"content\" and \"status\""
            )));
        };
        let texte = match objet.get("content") {
            Some(Value::String(texte)) if !texte.trim().is_empty() => {
                texte.split_whitespace().collect::<Vec<_>>().join(" ")
            }
            Some(_) | None => return Err(Echec(format!("todos[{rang}].content must be a non-empty string"))),
        };
        let longueur = texte.chars().count();
        if longueur > TEXTE_MAX {
            return Err(Echec(format!(
                "todos[{rang}].content is too long ({longueur} characters, at most {TEXTE_MAX})"
            )));
        }
        let etat = match objet.get("status") {
            Some(Value::String(mot)) => Etat::lu(mot),
            Some(_) | None => None,
        };
        let Some(etat) = etat else {
            let vu = objet
                .get("status")
                .map_or_else(|| "nothing".to_owned(), Value::to_string);
            return Err(Echec(format!(
                "todos[{rang}].status must be \"pending\", \"in_progress\" or \"completed\", got {vu}"
            )));
        };
        taches.push(Tache { texte, etat });
    }
    let en_cours: Vec<String> = taches
        .iter()
        .enumerate()
        .filter(|(_, tache)| tache.etat == Etat::EnCours)
        .map(|(rang, _)| format!("todos[{rang}]"))
        .collect();
    if en_cours.len() > 1 {
        return Err(Echec(format!(
            "only one item can be in_progress at a time, got {}: {}",
            en_cours.len(),
            en_cours.join(", ")
        )));
    }
    Ok(taches)
}

/// Ce que le modèle lit après un appel réussi (OpenCode, mot pour mot) : « Todos updated: 1/3 completed, 1 in
/// progress, 1 pending. In progress: "…" ».
pub fn compte_rendu(taches: &[Tache]) -> String {
    if taches.is_empty() {
        return "Todos cleared".into();
    }
    let combien = |etat: Etat| taches.iter().filter(|tache| tache.etat == etat).count();
    let mut parties = vec![format!("{}/{} completed", combien(Etat::Faite), taches.len())];
    for (etat, mots) in [(Etat::EnCours, "in progress"), (Etat::AFaire, "pending")] {
        if combien(etat) > 0 {
            parties.push(format!("{} {mots}", combien(etat)));
        }
    }
    let en_cours: Vec<String> = taches
        .iter()
        .filter(|tache| tache.etat == Etat::EnCours)
        .map(|tache| Value::String(tache.texte.clone()).to_string())
        .collect();
    let suite = if en_cours.is_empty() {
        String::new()
    } else {
        format!(". In progress: {}", en_cours.join(", "))
    };
    format!("Todos updated: {}{suite}", parties.join(", "))
}

impl Outil for Plan {
    fn spec(&self) -> &Spec {
        &self.spec
    }
    fn decrire(&self, arguments: &Value) -> String {
        match lire(arguments) {
            Ok(taches) => {
                let faites = taches.iter().filter(|tache| tache.etat == Etat::Faite).count();
                format!("{faites}/{}", taches.len())
            }
            Err(_) => String::new(),
        }
    }
    fn executer<'a>(&'a self, arguments: &'a Value, _: &'a Contexte<'a>) -> BoxFuture<'a, Result<Rendu, Echec>> {
        Box::pin(async move { Ok(Rendu::Texte(compte_rendu(&lire(arguments)?))) })
    }
}

#[cfg(test)]
mod essais;
