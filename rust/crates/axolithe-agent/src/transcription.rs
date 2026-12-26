//! Les messages d'une conversation tels que le modèle les relit (public/transcript.mjs, la part lue par le modèle ;
//! `chatRequest` de public/app.js) : la consigne d'un échec passée une fois que l'utilisateur a réécrit, chaque appel
//! suivi de son résultat, ce que le modèle apprend en regardant ce qu'il vient de créer.

use serde_json::{Map, Value, json};

use crate::textes::consignes;
use crate::valeur::{champ, ecrit_par_l_utilisateur, liste, role_est, texte, vrai};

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

/// Ce que lit le modèle d'un appel `nom` resté sans suite. Une commande ou une écriture coupée a pu agir : son résultat
/// est inconnu, et le modèle regarde avant de la refaire. Le reste n'a rien produit.
fn sans_suite(nom: &str) -> Value {
    // Les noms d'autres outils qu'`axolithe-outils` accepte pour une commande en font partie.
    let agit = ["shell", "bash", "run", "exec", "write", "edit", "move"];
    if !agit.iter().any(|outil| nom.eq_ignore_ascii_case(outil)) {
        return json!({"status": "cancelled", "unanswered": true, "message": consignes().sans_reponse});
    }
    json!({"status": "unknown", "unanswered": true, "message": format!(
        "This {nom} call was cut off before its result came back: Axolithe was closed, or the user stopped it. Its result is unknown: it may have run completely, partly or not at all. Do not repeat it blindly. First check the current state (read the files it touches, list the folder, look for what it should have produced), then do only what is still missing."
    )})
}

/// Ce résultat est celui d'un appel resté sans suite (une question sans réponse, par exemple), tel qu'écrit ci-dessus.
pub fn reste_sans_reponse(resultat: &str) -> bool {
    resultat.contains("\"unanswered\":true")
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
                let contenu = sans_suite(
                    appel
                        .pointer("/function/name")
                        .and_then(Value::as_str)
                        .unwrap_or_default(),
                );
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
