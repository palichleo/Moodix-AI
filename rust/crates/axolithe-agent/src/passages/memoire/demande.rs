//! La question elle-même : ce que le message dit de neuf. Ses mots ont été mesurés : ils ne changent pas sans mesure avant et après.

use axolithe_store::messages::ecrit_par_l_utilisateur;
use axolithe_store::souvenirs::Souvenir;
use axolithe_store::souvenirs::a_retenir::ALire;
use serde_json::{Value, json};

use super::cacher::d_avant;
use super::lire::MAX;
use super::mots::mots;
use crate::passages::demande;

/// Les souvenirs montrés, au plus.
const GARDES_MAX: usize = 100;
/// La place de `MAX` choses, chacune avec ses mots et sa note.
const JETONS: u32 = 1000;

const CONSIGNE: &str = r#"You keep the memory of Axolithe, an application where a person talks with an assistant, in several projects. Read the person's last message and say what, if anything, is worth remembering in later conversations. Most messages contain nothing: then answer with an empty list.

Worth remembering: what the person says that will still be true and useful in several weeks. About them: who they are, their situation, tastes, health, equipment, how they want to be helped. About the project: what was decided or settled, facts, rules. People often say it in passing, inside a request about something else. And always what they ask to remember.
Not worth remembering: the request itself and its details, a one-time event, a passing mood, a guess, how far the work has got, what someone else said or wrote. Never a password, a code or a key, even when asked.

What is already kept is listed. Do not keep again what is already there.

For each thing:
- said: the person's own words that say it, copied from the last message.
- note: one short sentence in the person's language that can be understood alone.
- where: "conversation" when it only holds for this answer or this conversation; "project" when it is about what is made in this project; "everywhere" when it is about the person, whatever they work on. When in doubt, the smaller one."#;

const FORME: &str = r#"{"keep": [{"said": "...", "note": "...", "where": "conversation"}]}"#;

/// Une question prête : ce qu'elle montre, que la vérification de sa réponse relit.
pub struct Question<'a> {
    projet: &'a str,
    /// Le message à lire, collages et citations cachés.
    pub message: &'a str,
    /// Ceux d'avant : de l'utilisateur ou non, et leurs mots.
    pub avant: Vec<(bool, String)>,
    /// Les souvenirs montrés.
    pub gardes: Vec<&'a Souvenir>,
}

impl<'a> Question<'a> {
    pub fn new(lu: &'a ALire, message: &'a str) -> Self {
        let dits = lu.avant.iter().map(|un| (ecrit_par_l_utilisateur(un), d_avant(un)));
        Question {
            projet: &lu.projet,
            message,
            avant: dits.filter(|(_, texte)| !texte.trim().is_empty()).collect(),
            gardes: a_montrer(&lu.gardes, message),
        }
    }

    /// Un message qui ne dit rien.
    pub fn rien() -> Self {
        Question {
            projet: "",
            message: "ok",
            avant: Vec::new(),
            gardes: Vec::new(),
        }
    }

    /// Le corps de la demande ; `schema` : la forme de la réponse est imposée au moteur (un modèle de cet ordinateur).
    pub fn corps(&self, schema: bool) -> Value {
        corps(
            (CONSIGNE, FORME),
            &self.contenu(),
            (JETONS, 0.2),
            schema.then(self::schema),
        )
    }

    /// Le nom du projet, tel que le modèle le lit.
    pub fn projet(&self) -> &str {
        match self.projet {
            "" => "none (a conversation outside any project)",
            nom => nom,
        }
    }

    fn contenu(&self) -> String {
        let gardes: Vec<String> = self.gardes.iter().map(|garde| format!("- {}", garde.texte)).collect();
        format!(
            "Project: {}\n\n<kept>\n{}\n</kept>\n\n{}",
            self.projet(),
            lignes(&gardes, "(nothing yet)"),
            self.echange("last_message"),
        )
    }

    /// Ce qui a été dit : les messages d'avant, et celui à lire sous le nom `nom`.
    pub fn echange(&self, nom: &str) -> String {
        let dits = self.avant.iter().map(|(de_l_utilisateur, texte)| {
            let qui = if *de_l_utilisateur { "Person" } else { "Assistant" };
            format!("{qui}: {texte}")
        });
        format!(
            "<conversation>\n{}\n</conversation>\n\n<{nom}>\n{}\n</{nom}>",
            lignes(&dits.collect::<Vec<_>>(), "(this is the first message)"),
            self.message,
        )
    }
}

/// `dites`, une par ligne ; `aucune` quand il n'y en a pas.
fn lignes(dites: &[String], aucune: &str) -> String {
    match dites {
        [] => aucune.to_string(),
        dites => dites.join("\n"),
    }
}

/// Le corps d'une de ces questions : sa consigne et l'exemple de sa réponse, ce qu'elle montre, les jetons et la température de
/// celle-ci, et la `forme` qui lui est imposée. Sans forme (un service en ligne : tous ne la connaissent pas), l'exemple est dit à la
/// fin de la consigne.
pub fn corps(
    (consigne, exemple): (&str, &str),
    contenu: &str,
    (jetons, temperature): (u32, f64),
    forme: Option<Value>,
) -> Value {
    let consigne = match forme {
        Some(_) => consigne.to_string(),
        None => format!("{consigne}\nAnswer with JSON only, nothing else: {exemple}"),
    };
    let messages = json!([
        {"role": "system", "content": consigne},
        {"role": "user", "content": contenu},
    ]);
    let mut corps = demande::corps(messages, jetons, temperature);
    if let Some(forme) = forme {
        corps["response_format"] = forme;
    }
    corps
}

/// La forme d'une réponse : un objet et ces `champs`, tous écrits.
pub fn un_objet(nom: &str, champs: Value) -> Value {
    json!({"type": "json_schema", "json_schema": {"name": nom, "strict": true, "schema": objet(champs)}})
}

fn objet(champs: Value) -> Value {
    let noms: Vec<&String> = champs
        .as_object()
        .into_iter()
        .flat_map(|champs| champs.keys())
        .collect();
    json!({"type": "object", "additionalProperties": false, "required": noms, "properties": champs})
}

/// Une ligne de texte, comme en porte un souvenir.
pub fn ligne() -> Value {
    json!({"type": "string", "maxLength": 240})
}

fn schema() -> Value {
    let chose = objet(json!({
        "said": ligne(),
        "note": ligne(),
        "where": {"type": "string", "enum": ["conversation", "project", "everywhere"]},
    }));
    un_objet(
        "keep",
        json!({"keep": {"type": "array", "maxItems": MAX, "items": chose}}),
    )
}

/// Ceux de `gardes` (le plus récent d'abord) que la question montre, du plus ancien au plus récent : tous, ou ceux qui
/// partagent des mots avec le message, puis les plus récents.
fn a_montrer<'a>(gardes: &'a [Souvenir], message: &str) -> Vec<&'a Souvenir> {
    let mut montres: Vec<(usize, &Souvenir)> = gardes.iter().enumerate().collect();
    if gardes.len() > GARDES_MAX {
        let siens = mots(message);
        let communs = |garde: &Souvenir| mots(&garde.texte).intersection(&siens).count();
        montres.sort_by_cached_key(|(rang, garde)| (std::cmp::Reverse(communs(garde)), *rang));
        montres.truncate(GARDES_MAX);
        montres.sort_unstable_by_key(|(rang, _)| *rang);
    }
    montres.into_iter().rev().map(|(_, garde)| garde).collect()
}
