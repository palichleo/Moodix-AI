//! L'outil des sous-agents (`task`, sous-agents-plan.md § 4.2) : le modèle confie une tâche à un agent neuf, d'un des
//! deux genres, et lit son rapport comme le résultat de son appel (Moodix attend : plusieurs appels d'une même réponse
//! travaillent ensemble et reviennent ensemble). Le texte est celui de l'ancien `task` d'OpenCode (v1.19.6, licence
//! MIT, « Copyright (c) 2025 opencode », THIRD_PARTY_NOTICES.md), sans sa phrase sur l'arrière-plan : Moodix attend
//! toujours. Écarts : pas d'argument `model` (un modèle pour tout Moodix), pas de `command`, deux genres seulement.
//!
//! Ici, seulement ce qui se lit et s'écrit : le lancement, la conduite et l'attente sont à la boucle, qui donne son
//! lanceur dans le contexte de l'appel (`Lanceur`), comme la pièce qui demande un accord.

use futures_util::future::BoxFuture;
use serde_json::{Value, json};

use crate::accord::Contexte;
use crate::outil::{Echec, Outil, Rendu, Spec};

/// Son nom, celui d'OpenCode.
pub const NOM: &str = "task";
/// Le premier mot d'un sous-agent, celui d'OpenCode, avant la tâche.
pub const DEBUT: &str = "You are a subagent spawned by another session.\n";
/// Le texte de l'outil.
const DESCRIPTION: &str = include_str!("sous_agent/task.txt");
/// Les consignes du genre `explore`, celles d'OpenCode.
pub const CONSIGNES_EXPLORE: &str = include_str!("sous_agent/explore.txt");
/// Le nom montré d'un sous-agent, au plus (en caractères).
const NOM_MAX: usize = 120;

/// Les genres de sous-agents.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Genre {
    /// Ne fait que lire : lire, chercher, et des commandes qui ne font que lire (imposé par le code).
    Explore,
    /// Tous les outils de l'agent, plan compris, avec les mêmes accords que la conversation qui le lance.
    General,
}

impl Genre {
    pub fn nom(self) -> &'static str {
        match self {
            Genre::Explore => "explore",
            Genre::General => "general",
        }
    }

    pub fn depuis(nom: &str) -> Option<Genre> {
        match nom.trim() {
            "explore" => Some(Genre::Explore),
            "general" => Some(Genre::General),
            _ => None,
        }
    }

    /// Sa description pour le modèle, celle d'OpenCode.
    pub fn description(self) -> &'static str {
        match self {
            Genre::Explore => {
                "Fast agent specialized for exploring codebases. Use this when you need to quickly find files by patterns (eg. \"src/components/**/*.tsx\"), search code for keywords (eg. \"API endpoints\"), or answer questions about the codebase (eg. \"how do API endpoints work?\"). When calling this agent, specify the desired thoroughness level: \"quick\" for basic searches, \"medium\" for moderate exploration, or \"very thorough\" for comprehensive analysis across multiple locations and naming conventions."
            }
            Genre::General => {
                "General-purpose agent for researching complex questions and executing multi-step tasks. Use this agent to execute multiple units of work in parallel."
            }
        }
    }

    /// Les outils d'agent qu'il garde (le plan et les sous-agents n'en sont jamais pour `explore` ; aucun genre ne
    /// lance de sous-agent : une seule profondeur).
    pub fn outils(self) -> &'static [&'static str] {
        match self {
            Genre::Explore => &["read", "glob", "grep", "shell"],
            Genre::General => &["read", "glob", "grep", "edit", "write", "shell", "todowrite"],
        }
    }
}

/// Ce qu'un appel demande.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Demande {
    /// Le nom montré : quelques mots.
    pub description: String,
    pub prompt: String,
    pub genre: Genre,
    /// Reprendre ce sous-agent (sa conversation), au lieu d'en lancer un neuf.
    pub task_id: Option<String>,
}

/// Comment s'est arrêté un sous-agent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Fin {
    /// Fini : ses derniers mots.
    Fini(String),
    /// En échec : l'erreur dite.
    Echec(String),
    /// Arrêté par l'utilisateur.
    Arrete,
}

/// Le résultat que le modèle lit, au format d'OpenCode : `<task id="…" state="…"><task_result>…</task_result></task>`.
pub fn rendu(id: &str, fin: &Fin) -> String {
    let (etat, balise, texte) = match fin {
        Fin::Fini(texte) => ("completed", "task_result", texte.as_str()),
        Fin::Echec(erreur) => ("error", "task_error", erreur.as_str()),
        Fin::Arrete => ("error", "task_error", "The user stopped this subagent."),
    };
    format!("<task id=\"{id}\" state=\"{etat}\">\n<{balise}>\n{texte}\n</{balise}>\n</task>")
}

/// Qui lance et attend les sous-agents : la boucle, pour la conversation principale seulement, un par appel (il sait
/// quel appel le demande).
pub trait Lanceur: Send + Sync {
    /// Lance (ou reprend) le sous-agent de `demande`, et attend sa fin : le résultat rendu.
    fn lancer<'a>(&'a self, demande: &'a Demande) -> BoxFuture<'a, Result<String, Echec>>;
}

/// Les arguments d'un appel, lus et vérifiés.
pub fn lire(arguments: &Value) -> Result<Demande, Echec> {
    let texte = |cle: &str| {
        arguments
            .get(cle)
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or_default()
    };
    let description = texte("description");
    let prompt = texte("prompt");
    if description.is_empty() {
        return Err(Echec::new("description must be a short non-empty text (3-5 words)"));
    }
    if prompt.is_empty() {
        return Err(Echec::new(
            "prompt must be a non-empty text: the task for the agent to perform",
        ));
    }
    let genre = Genre::depuis(texte("subagent_type")).ok_or_else(|| {
        Echec::new(format!(
            "Unknown agent type: {} is not a valid agent type. Available: explore, general.",
            texte("subagent_type")
        ))
    })?;
    let task_id = Some(texte("task_id")).filter(|id| !id.is_empty()).map(str::to_string);
    Ok(Demande {
        description: description.chars().take(NOM_MAX).collect(),
        prompt: prompt.to_string(),
        genre,
        task_id,
    })
}

/// L'outil.
pub struct SousAgent {
    spec: Spec,
}

impl SousAgent {
    pub fn new() -> Self {
        let genres = [Genre::Explore, Genre::General]
            .map(|genre| format!("- {}: {}", genre.nom(), genre.description()))
            .join("\n");
        SousAgent {
            spec: Spec {
                nom: NOM.into(),
                description: DESCRIPTION.into(),
                parametres: json!({
                    "type": "object",
                    "properties": {
                        "description": {"type": "string", "description": "A short (3-5 words) description of the task"},
                        "prompt": {"type": "string", "description": "The task for the agent to perform"},
                        "subagent_type": {
                            "type": "string",
                            "enum": ["explore", "general"],
                            "description": format!("The type of specialized agent to use for this task. Available agent types:\n{genres}"),
                        },
                        "task_id": {"type": "string", "description": "This should only be set if you mean to resume a previous task (you can pass a prior task_id and the task will continue the same subagent session as before instead of creating a fresh one)"},
                    },
                    "required": ["description", "prompt", "subagent_type"],
                    "additionalProperties": false,
                }),
            },
        }
    }
}

impl Default for SousAgent {
    fn default() -> Self {
        Self::new()
    }
}

impl Outil for SousAgent {
    fn spec(&self) -> &Spec {
        &self.spec
    }

    fn decrire(&self, arguments: &Value) -> String {
        lire(arguments).map(|demande| demande.description).unwrap_or_default()
    }

    fn executer<'a>(&'a self, arguments: &'a Value, contexte: &'a Contexte<'a>) -> BoxFuture<'a, Result<Rendu, Echec>> {
        Box::pin(async move {
            let demande = lire(arguments)?;
            let lanceur = contexte
                .lanceur
                .ok_or_else(|| Echec::new("Subagents cannot launch other subagents."))?;
            lanceur.lancer(&demande).await.map(Rendu::Texte)
        })
    }
}

#[cfg(test)]
mod essais;
