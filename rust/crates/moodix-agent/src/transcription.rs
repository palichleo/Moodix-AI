//! Les messages d'une conversation tels que le modèle les relit (public/transcript.mjs, la part lue par le modèle ;
//! `chatRequest` de public/app.js) : la consigne d'un échec passée une fois que l'utilisateur a réécrit, chaque appel
//! suivi de son résultat, ce que le modèle apprend en regardant ce qu'il vient de créer.

use serde_json::{Map, Value, json};

use crate::motif;
use crate::textes::consignes;
use crate::valeur::{champ, ecrit_par_l_utilisateur, entier, liste, role_est, texte, vrai};

/// Ce qu'un appel fait, dans les mots de la page (`madeName`).
pub fn nom_fait(nom: &str) -> String {
    match nom {
        "create_image" => "Image",
        "create_video" => "Vidéo",
        "extend_video" => "Suite de la vidéo",
        "replace_character" => "Personnage remplacé",
        "create_audio" => "Son",
        "upscale" => "Agrandissement",
        "interpolate" => "Interpolation",
        "make_film" => "Film",
        "create_object" => "Objet 3D",
        autre => autre,
    }
    .to_string()
}

const COPIES: &str = "Voici les copies réduites de";

/// `JSON.stringify(texte).slice(1, -1)` : le texte tel qu'il est écrit dans un JSON.
fn dans_json(texte: &str) -> String {
    let ecrit = crate::json::ecrire(&Value::String(texte.to_string()));
    ecrit[1..ecrit.len() - 1].to_string()
}

/// Les mots d'un message qui n'est que du texte (`wordsOf`).
fn mots(contenu: Option<&Value>) -> String {
    match contenu {
        Some(Value::String(texte)) => texte.clone(),
        Some(Value::Array(parties)) if parties.iter().all(|p| texte(Some(p), "type") == Some("text")) => parties
            .iter()
            .map(|p| crate::valeur::dit(champ(Some(p), "text")))
            .collect(),
        _ => String::new(),
    }
}

/// Les messages tels que le modèle les lit : la consigne d'un échec d'avant le dernier message, passée
/// (`settledNotes`).
pub fn notes_passees(messages: &[Value]) -> Vec<Value> {
    let dernier = messages.iter().rposition(ecrit_par_l_utilisateur);
    // L'une ou l'autre note d'un échec, selon que l'Agent était allumé.
    let maintenant = [dans_json(&consignes().echec), dans_json(&consignes().echec_agent)];
    let passe = dans_json(&consignes().echec_passe);
    messages
        .iter()
        .enumerate()
        .map(|(rang, message)| {
            let avant = dernier.is_some_and(|dernier| rang < dernier);
            if avant
                && role_est(message, "tool")
                && let Some(contenu) = texte(Some(message), "content")
                && let Some(note) = maintenant.iter().find(|note| contenu.contains(note.as_str()))
            {
                let mut nouveau = message.as_object().cloned().unwrap_or_default();
                nouveau.insert("content".into(), json!(contenu.replacen(note.as_str(), &passe, 1)));
                return Value::Object(nouveau);
            }
            if avant
                && role_est(message, "user")
                && vrai(champ(Some(message), "internal"))
                && mots(champ(Some(message), "content")).contains(COPIES)
            {
                let mut nouveau = message.as_object().cloned().unwrap_or_default();
                nouveau.insert("content".into(), json!(consignes().copies_passees));
                return Value::Object(nouveau);
            }
            message.clone()
        })
        .collect()
}

/// Les messages avec chaque appel suivi de son résultat (`closedCalls`).
pub fn appels_fermes(messages: &[Value]) -> Vec<Value> {
    let mut fermes = Vec::with_capacity(messages.len());
    for (rang, message) in messages.iter().enumerate() {
        fermes.push(message.clone());
        let appels = liste(Some(message), "tool_calls");
        if !role_est(message, "assistant") || appels.is_empty() {
            continue;
        }
        let repondus: Vec<Option<&Value>> = messages[rang + 1..]
            .iter()
            .take_while(|m| role_est(m, "tool"))
            .map(|m| champ(Some(m), "tool_call_id"))
            .collect();
        for appel in appels {
            let id = champ(Some(appel), "id");
            if !repondus.contains(&id) {
                let contenu = json!({"status": "cancelled", "unanswered": true, "message": consignes().sans_reponse});
                let mut resultat = Map::new();
                resultat.insert("role".into(), json!("tool"));
                if let Some(id) = id {
                    resultat.insert("tool_call_id".into(), id.clone());
                }
                resultat.insert("content".into(), json!(crate::json::ecrire(&contenu)));
                fermes.push(Value::Object(resultat));
            }
        }
    }
    fermes
}

/// Ce que le modèle apprend avec les copies de ce qu'il vient de créer (`lookNote`).
pub fn note_du_regard(fiches: &[Value]) -> String {
    let prises: Vec<String> = fiches
        .iter()
        .flat_map(|fiche| liste(Some(fiche), "outputs"))
        .filter_map(|sortie| entier(champ(Some(sortie), "take")))
        .map(|n| n.to_string())
        .collect();
    let video = fiches
        .iter()
        .any(|fiche| texte(Some(fiche), "mediaType") == Some("video"));
    let lesquelles = if prises.is_empty() {
        String::new()
    } else {
        format!(" (PRISE {})", prises.join(", PRISE "))
    };
    format!(
        "{COPIES} ce que tu viens de créer{lesquelles}. {}Dis à l’utilisateur, dans sa langue et en deux ou trois phrases, ce que tu y vois et ce qui s’écarte de sa demande. Tu ne peux rien créer dans cette réponse : une correction utile, propose-la, il décidera.",
        if video {
            "Une vidéo est une planche d’images numérotées, avec leur temps : ni son mouvement ni son son ne s’y voient. "
        } else {
            ""
        }
    )
}

motif!(pas_vue, r" Tu ne l’as pas vue : .*?(?= Pour la changer ensuite|$)", "s");

/// Le résultat d'une création une fois sa copie montrée au modèle (`shownResult`).
pub fn resultat_montre(contenu: &str) -> Option<String> {
    let mut resultat = crate::json::lire(contenu)?;
    if let Some(note) = texte(Some(&resultat), "note").map(str::to_string)
        && let Some(objet) = resultat.as_object_mut()
    {
        let nouvelle = match pas_vue().find(&note) {
            Ok(Some(trouve)) => format!("{}{}", &note[..trouve.start()], &note[trouve.end()..]),
            _ => note,
        };
        objet.insert("note".into(), json!(nouvelle));
    }
    Some(crate::json::ecrire(&resultat))
}

/// La ligne de tête de chaque demande de la page et les messages (`chatRequest` de public/app.js) : la ligne du
/// modèle local, les consignes de l'utilisateur pour cette conversation, les messages aux consignes passées.
/// `consignes_conversation` : celles gardées avec la conversation ; sinon celles de tous, pour une conversation qui
/// n'a encore aucun message (`conversation_vide`).
pub fn messages_de_la_page(
    messages: &[Value],
    consignes_conversation: Option<&str>,
    conversation_vide: bool,
    consignes_globales: &str,
) -> Vec<Value> {
    let contexte = match consignes_conversation {
        Some(propres) => propres,
        None if conversation_vide => consignes_globales,
        None => "",
    };
    let instructions = if contexte.is_empty() {
        String::new()
    } else {
        format!("\n\nContexte fourni par l’utilisateur au démarrage de cette conversation :\n{contexte}")
    };
    let mut tous = vec![json!({"role": "system", "content": format!("{}{instructions}", consignes().ligne_locale)})];
    tous.extend(notes_passees(messages));
    tous
}

#[cfg(test)]
mod essais;
