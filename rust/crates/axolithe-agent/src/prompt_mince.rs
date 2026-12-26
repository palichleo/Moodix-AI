//! Un prompt de deux lignes ne donne presque rien à un générateur (lib/thin-prompt.mjs) : un appel dont le prompt
//! est si court est renvoyé une fois par tour, pour qu'il soit réécrit en entier.

use serde_json::Value;

use crate::suite::nombre_de_mots;
use crate::valeur::{champ, ecrit_par_l_utilisateur, possede, role_est, texte};

const MARQUE: &str = "prompt is too thin";

/// Le moins de mots d'un prompt, par verbe (`WORDS`).
fn moins(nom: &str) -> Option<usize> {
    match nom {
        "create_video" => Some(60),
        "extend_video" => Some(35),
        "create_image" => Some(40),
        _ => None,
    }
}

/// Si le modèle a déjà été renvoyé pour un prompt trop mince depuis le dernier message (`told`).
fn deja_dit(messages: &[Value]) -> bool {
    let depuis = messages
        .iter()
        .rposition(ecrit_par_l_utilisateur)
        .map_or(0, |rang| rang + 1);
    messages[depuis.min(messages.len())..]
        .iter()
        .any(|m| role_est(m, "tool") && texte(Some(m), "content").is_some_and(|c| c.contains(MARQUE)))
}

fn arguments(appel: &Value) -> Option<Value> {
    texte(champ(Some(appel), "function"), "arguments").and_then(crate::json::lire)
}

/// Si le prompt de cet appel est trop court, et que le modèle n'a pas encore été renvoyé (`thinPrompt`).
pub fn prompt_mince(messages: &[Value], appel: &Value) -> bool {
    let Some(moins) = texte(champ(Some(appel), "function"), "name").and_then(moins) else {
        return false;
    };
    let Some(lus) = arguments(appel) else { return false };
    let Some(prompt) = texte(Some(&lus), "prompt") else {
        return false;
    };
    if possede(Some(&lus), "reuse_output") || nombre_de_mots(prompt) >= moins {
        return false;
    }
    !deja_dit(messages)
}

/// Les images d'une série dont le prompt est trop court, par leur rang (1 : `prompt`) (`thinSeries`).
pub fn serie_mince(messages: &[Value], appel: &Value) -> Vec<usize> {
    if texte(champ(Some(appel), "function"), "name") != Some("create_image") {
        return Vec::new();
    }
    let Some(lus) = arguments(appel) else { return Vec::new() };
    let Some(serie) = champ(Some(&lus), "series").and_then(Value::as_array) else {
        return Vec::new();
    };
    let Some(prompt) = champ(Some(&lus), "prompt").filter(|p| p.is_string()) else {
        return Vec::new();
    };
    if possede(Some(&lus), "reuse_output") {
        return Vec::new();
    }
    let minces: Vec<usize> = std::iter::once(prompt)
        .chain(serie.iter())
        .enumerate()
        .filter(|(_, p)| p.as_str().is_some_and(|p| nombre_de_mots(p) < 40))
        .map(|(rang, _)| rang + 1)
        .collect();
    if !minces.is_empty() && !deja_dit(messages) {
        minces
    } else {
        Vec::new()
    }
}

/// Ce que le modèle apprend d'une série aux prompts minces (`thinSeriesNote`).
pub fn note_serie_mince(minces: &[usize], total: usize) -> String {
    let toutes = minces.len() == total;
    let liste = if minces.len() > 1 {
        format!(
            "{} and {}",
            minces[..minces.len() - 1]
                .iter()
                .map(usize::to_string)
                .collect::<Vec<_>>()
                .join(", "),
            minces[minces.len() - 1]
        )
    } else {
        minces.first().map(usize::to_string).unwrap_or_default()
    };
    let lesquelles = if toutes {
        "every image of this series".to_string()
    } else {
        format!(
            "image{} {liste} of this series of {total}",
            if minces.len() > 1 { "s" } else { "" }
        )
    };
    let chacun = if toutes {
        "each of them"
    } else if minces.len() > 1 {
        "those"
    } else {
        "that one"
    };
    let garder = if toutes {
        "Keep"
    } else {
        "Keep the other prompts as they are and"
    };
    format!(
        "Nothing was generated: the {MARQUE} for {lesquelles} (image 1 is prompt, the others follow in series, in their order), for a generator that knows nothing of this conversation and reads one prompt per image. Write {chacun} again in full, as the description of the prompt argument asks: what is seen, with its concrete look, the place and the light, and the look of the picture; each prompt complete by itself, without referring to another. Take the details from the images when some are shown. {garder} everything that was agreed with the user, then make the same call again with all its prompts."
    )
}

/// Ce avec quoi un appel est renvoyé avant que rien ne parte, ou '' (`thinNote`). `serie` : les prompts après le
/// premier sont lus aussi (pas pour le petit modèle local).
pub fn note_mince(messages: &[Value], appel: &Value, serie: bool) -> String {
    let minces = if serie {
        serie_mince(messages, appel)
    } else {
        Vec::new()
    };
    if !minces.is_empty() {
        let total = arguments(appel)
            .and_then(|lus| champ(Some(&lus), "series").and_then(Value::as_array).map(Vec::len))
            .unwrap_or(0)
            + 1;
        return note_serie_mince(&minces, total);
    }
    if prompt_mince(messages, appel) {
        crate::textes::consignes().prompt_mince.clone()
    } else {
        String::new()
    }
}
