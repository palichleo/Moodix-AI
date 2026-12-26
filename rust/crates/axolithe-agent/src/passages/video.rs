//! Une vidéo est mise sous les yeux de l'utilisateur avant d'être générée (lib/video-brief.mjs). Axolithe dit en
//! quelques phrases ce que sera le clip, et la proposition s'affiche là où l'utilisateur décide : sa carte sous ces
//! mots dans le Chat (`consignes().carte`), le Studio réglé par le pointeur dans le Studio (`consignes().studio`).
//! Elle attend « Générer » : rien ne la lance que l'utilisateur, quels que soient les réglages.
//!
//! Les mots sont laissés de côté, et dans le Studio le pointeur peut lancer la vidéo si les réglages le
//! permettent, seulement pour une proposition que l'utilisateur a déjà eue sous les yeux et à laquelle il a répondu
//! en mots : le même appel (son verbe et ses arguments, valeur pour valeur) refait après qu'il a écrit. Rien ici ne
//! lit la demande : la règle regarde les appels faits depuis la dernière vidéo, ce qu'ils sont devenus, et si
//! l'utilisateur a écrit depuis.

use serde_json::Value;

use crate::passages::texte::{motif, s, trim};
use crate::serie::texte_fait;
use crate::valeur::ecrit_par_l_utilisateur;

/// Les verbes qui font une vidéo.
const VIDEO: [&str; 3] = ["create_video", "extend_video", "replace_character"];
/// Ceux dont la vidéo s'accorde en mots. Un personnage mis dans une vidéo ne s'accorde pas ainsi : l'application
/// écrit son prompt et montre la fenêtre où l'utilisateur confirme.
const DITES: [&str; 2] = ["create_video", "extend_video"];

/// Le texte d'un message : son contenu en texte, ou ses parties de texte jointes d'une espace.
fn texte_de(message: &Value) -> String {
    match message.get("content") {
        Some(Value::String(texte)) => texte.clone(),
        Some(Value::Array(parties)) => parties
            .iter()
            .map(|partie| partie.get("text").and_then(Value::as_str).unwrap_or_default())
            .collect::<Vec<_>>()
            .join(" "),
        Some(_) | None => String::new(),
    }
}

fn role(message: &Value, role: &str) -> bool {
    message.get("role").and_then(Value::as_str) == Some(role)
}

fn appels(message: &Value) -> &[Value] {
    message
        .get("tool_calls")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default()
}

fn nom(appel: &Value) -> Option<&str> {
    appel.get("function")?.get("name")?.as_str()
}

/// `a === b` pour deux identifiants d'appel, absents compris (deux absents sont égaux).
fn meme_identifiant(a: Option<&Value>, b: Option<&Value>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(a), Some(b)) => crate::valeur::identiques(a, b),
        (Some(_), None) | (None, Some(_)) => false,
    }
}

/// Les arguments d'un appel comme valeurs ; rien quand ils ne se lisent pas.
fn arguments(appel: &Value) -> Option<Value> {
    let texte = super::studio::chaine_js(
        appel
            .get("function")
            .and_then(|f| f.get("arguments"))
            .unwrap_or(&Value::Null),
    );
    axolithe_core::json::lire(texte.as_bytes()).ok()
}

/// Les mêmes valeurs, quel que soit l'ordre de leurs clés (une liste garde son ordre).
fn memes(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Array(a), Value::Array(b)) => a.len() == b.len() && a.iter().zip(b).all(|(x, y)| memes(x, y)),
        (Value::Object(a), Value::Object(b)) => {
            a.len() == b.len()
                && a.iter()
                    .all(|(cle, valeur)| b.get(cle).is_some_and(|autre| memes(valeur, autre)))
        }
        (Value::Array(_) | Value::Object(_), _) | (_, Value::Array(_) | Value::Object(_)) => false,
        (Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_), _) => crate::valeur::identiques(a, b),
    }
}

motif!(
    /// Ce que dit le résultat d'une proposition que l'utilisateur a eue sous les yeux sans qu'une vidéo en sorte :
    /// refusée, laissée sans réponse, ou répondue par un plan en mots à accorder.
    vue,
    format!(
        r#""status"{s}*:{s}*"(?:denied|waiting_for_user)"|"unanswered"{s}*:{s}*true"#,
        s = s()
    )
);
motif!(reprise_d_un_brouillon, format!(r#""reuse_output"{s}*:"#, s = s()));

/// Si la proposition d'un appel fait au rang `rang` a été mise sous les yeux de l'utilisateur : son résultat le
/// dit, ou les mots d'Axolithe ont été écrits pour elle (`planned`, posé par la page). Laissé sans résultat : la
/// page lui donne celui d'une proposition restée sans réponse.
fn montree(messages: &[Value], rang: usize, appel: &Value) -> bool {
    let message = &messages[rang];
    if message.get("planned") == Some(&Value::Bool(true)) && !trim(&texte_de(message)).is_empty() {
        return true;
    }
    for suivant in &messages[rang + 1..] {
        if !role(suivant, "tool") {
            break;
        }
        if meme_identifiant(suivant.get("tool_call_id"), appel.get("id")) {
            return vue().is_match(&texte_de(suivant));
        }
    }
    true
}

/// Si cet appel de vidéo doit être mis sous les yeux de l'utilisateur avec les mots d'Axolithe, et l'attendre
/// (`briefMissing`) : oui, sauf si cette même proposition lui a déjà été montrée depuis la dernière vidéo faite dans
/// la conversation, et qu'il a écrit depuis. `parle` : pour le petit modèle local, dont les outils disent d'accorder
/// une vidéo dans un message parlé et d'appeler une fois répondu : un plan écrit en mots depuis la dernière vidéo,
/// auquel l'utilisateur a répondu, est cet accord.
pub fn annonce_manquante(messages: &[Value], appel: &Value, parle: bool) -> bool {
    let Some(verbe) = nom(appel).filter(|verbe| DITES.contains(verbe)) else {
        return false;
    };
    // Un bouton sur une sortie demande sans conversation ; un brouillon promu en sa version finale était accordé.
    let donnes = super::studio::chaine_js(
        appel
            .get("function")
            .and_then(|f| f.get("arguments"))
            .unwrap_or(&Value::Null),
    );
    if !messages.iter().any(ecrit_par_l_utilisateur) || reprise_d_un_brouillon().is_match(&donnes) {
        return false;
    }
    let videos: Vec<Option<&Value>> = messages
        .iter()
        .filter(|message| role(message, "assistant"))
        .flat_map(appels)
        .filter(|appel| nom(appel).is_some_and(|nom| VIDEO.contains(&nom)))
        .map(|appel| appel.get("id"))
        .collect();
    let faite = messages.iter().rposition(|message| {
        role(message, "tool")
            && videos
                .iter()
                .any(|id| meme_identifiant(*id, message.get("tool_call_id")))
            && texte_fait(&texte_de(message))
    });
    // Ce qui suit une vidéo finie jusqu'au message suivant de l'utilisateur, c'est le modèle qui la regarde.
    let depuis = match faite {
        None => 0,
        Some(faite) => {
            faite
                + 1
                + messages[faite + 1..]
                    .iter()
                    .position(ecrit_par_l_utilisateur)
                    .unwrap_or(0)
        }
    };
    if parle {
        let parlee = messages.iter().enumerate().position(|(rang, message)| {
            rang >= depuis
                && role(message, "assistant")
                && appels(message).is_empty()
                && !appels_en_texte(message.get("tool_calls"))
                && !trim(&texte_de(message)).is_empty()
        });
        if parlee.is_some_and(|parlee| messages[parlee + 1..].iter().any(ecrit_par_l_utilisateur)) {
            return false;
        }
    }
    let Some(demande) = arguments(appel) else {
        return true;
    };
    // Cette même proposition, montrée depuis, et un message de l'utilisateur après elle.
    !messages.iter().enumerate().any(|(rang, message)| {
        rang >= depuis
            && role(message, "assistant")
            && appels(message).iter().any(|avant| {
                nom(avant) == Some(verbe)
                    && arguments(avant).is_some_and(|avant_dit| memes(&avant_dit, &demande))
                    && montree(messages, rang, avant)
            })
            && messages[rang + 1..].iter().any(ecrit_par_l_utilisateur)
    })
}

/// `message.tool_calls?.length` vrai pour autre chose qu'une liste : un texte non vide.
fn appels_en_texte(appels: Option<&Value>) -> bool {
    appels.and_then(Value::as_str).is_some_and(|texte| !texte.is_empty())
}

/// Si l'utilisateur a eu cette même proposition sous les yeux et y a répondu (`seenBefore`, la règle sans
/// `parle`) : seulement alors le pointeur peut lancer une vidéo de lui-même dans le Studio.
pub fn vue_avant(messages: &[Value], appel: &Value) -> bool {
    !annonce_manquante(messages, appel, false)
}

#[cfg(test)]
mod essais;
