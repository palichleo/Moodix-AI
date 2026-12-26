//! Le souvenir que le message rend faux, ou que l'utilisateur veut voir oublié. De petites questions à part, une seule chose à la
//! fois : quelle ligne est touchée ; cette ligne, seule, est-elle dite changée ; tient-elle encore ; le message dit-il autre chose à
//! sa place ; alors, que devient-elle. Un petit modèle répond juste à chacune ; quand on les mêle, il confond les lignes et n'oublie
//! rien. Ajouter un souvenir de trop se voit et se défait d'un geste ; en perdre un ne se voit pas : il ne part que si plusieurs
//! réponses le disent.
//!
//! Demander une chose qui va contre une ligne ne la change pas : « un brownie aux noix pour l'école » n'efface pas une allergie. À
//! « tient-elle encore ? » seule, même un grand modèle répondait non, et perdait un souvenir à chaque demande de ce genre.

use axolithe_store::souvenirs::Souvenir;
use serde_json::{Value, json};

use super::demande::{Question, corps, ligne, un_objet};
use super::lire::objet_avec;

const LAQUELLE: &str = r#"Some lines were noted over time about a person and their project. Then the person wrote a message. Do they say in this message that one of the lines has changed, is wrong, or must be forgotten?
Answer with its number. Answer 0 when they say nothing of the kind: when the message is about something else, or when they only ask for something different this time or for someone else."#;

const DIT_CHANGEE: &str = r#"One sentence was noted some time ago about a person or a project. Then the person wrote a message. Does the person say that this has changed, correct it, or ask to forget it?
Answer "yes" when they say what is true now, or that it must be forgotten. Answer "no" when they talk about something else, or only ask for something different this time or for someone else."#;

const TIENT: &str = r#"One sentence was noted some time ago about a person or a project. Then the person wrote a message. After this message, is the noted sentence still true and still wanted?
Answer "yes" when it is, or when the message says nothing about it. Answer "no" when the message makes it false or out of date, or asks to forget it."#;

const AUTRE: &str = r#"One sentence was noted some time ago about a person or a project. Then the person wrote a message: the noted sentence is now false, out of date or no longer wanted.
Does the message say what is true instead? Answer "yes" when it gives something to put in its place. Answer "no" when the sentence is only to be forgotten."#;

const DEVIENT: &str = r#"One sentence was noted some time ago about a person or a project. Then the person wrote a message: the noted sentence is now false, out of date or no longer wanted.
Write the sentence as it should be now, in the same language, with the new value from the message."#;

/// Une réponse courte, toujours la même pour la même question : une ligne au plus.
const REPONSE: (u32, f64) = (150, 0.0);

/// Quelle ligne tombe.
pub fn laquelle(question: &Question<'_>, schema: bool) -> Value {
    let lignes = question.gardes.iter().enumerate();
    let lignes: Vec<String> = lignes
        .map(|(rang, garde)| format!("{}. {}", rang + 1, garde.texte))
        .collect();
    let contenu = format!(
        "Project: {}\n\n<lines>\n{}\n</lines>\n\n{}",
        question.projet(),
        lignes.join("\n"),
        question.echange("message")
    );
    let numeros: Vec<usize> = (0..=lignes.len()).collect();
    let forme = un_objet("line", json!({"line": {"type": "integer", "enum": numeros}}));
    corps((LAQUELLE, r#"{"line": 0}"#), &contenu, REPONSE, schema.then_some(forme))
}

/// La ligne que cette réponse désigne.
pub fn designee<'a>(question: &Question<'a>, texte: &str) -> Option<&'a Souvenir> {
    let dite = objet_avec(texte, "line")?;
    // Un service sans schéma écrit parfois le nombre entre guillemets.
    let numero = dite.as_u64().or_else(|| dite.as_str()?.trim().parse().ok())?;
    let rang = usize::try_from(numero).ok()?.checked_sub(1)?;
    question.gardes.get(rang).copied()
}

/// La personne dit-elle qu'elle a changé, ou qu'il faut l'oublier ? Demander autre chose cette fois, ou pour quelqu'un d'autre, ne le
/// dit pas.
pub fn dite_changee(question: &Question<'_>, ancien: &Souvenir, schema: bool) -> Value {
    oui_ou_non(DIT_CHANGEE, "changed", &seule(question, ancien), schema)
}

/// Tient-elle encore ?
pub fn tient(question: &Question<'_>, ancien: &Souvenir, schema: bool) -> Value {
    oui_ou_non(TIENT, "still", &seule(question, ancien), schema)
}

/// Elle est tombée : le message dit-il autre chose à sa place ? Sinon, elle est à oublier.
pub fn autre(question: &Question<'_>, ancien: &Souvenir, schema: bool) -> Value {
    oui_ou_non(AUTRE, "instead", &seule(question, ancien), schema)
}

fn oui_ou_non(consigne: &str, champ: &str, contenu: &str, schema: bool) -> Value {
    let exemple = format!(r#"{{"{champ}": "yes"}}"#);
    let forme = un_objet(champ, json!({champ: {"type": "string", "enum": ["yes", "no"]}}));
    corps((consigne, &exemple), contenu, REPONSE, schema.then_some(forme))
}

/// Ce que dit la réponse à l'une de ces trois-là ; rien quand elle ne se lit pas.
pub fn reponse(texte: &str) -> Option<bool> {
    let dite = ["changed", "still", "instead"]
        .iter()
        .find_map(|champ| objet_avec(texte, champ))?;
    match dite.as_str()? {
        "yes" => Some(true),
        "no" => Some(false),
        _ => None,
    }
}

/// Que devient-elle ?
pub fn devient(question: &Question<'_>, ancien: &Souvenir, schema: bool) -> Value {
    let forme = un_objet("now", json!({ "now": ligne() }));
    let exemple = r#"{"now": "..."}"#;
    corps(
        (DEVIENT, exemple),
        &seule(question, ancien),
        REPONSE,
        schema.then_some(forme),
    )
}

/// Ses nouveaux mots ; rien quand la réponse ne se lit pas.
pub fn ses_mots(texte: &str) -> Option<String> {
    Some(objet_avec(texte, "now")?.as_str()?.trim().to_string())
}

/// La ligne `ancien`, seule face au message.
fn seule(question: &Question<'_>, ancien: &Souvenir) -> String {
    format!("<noted>\n{}\n</noted>\n\n{}", ancien.texte, question.echange("message"))
}
