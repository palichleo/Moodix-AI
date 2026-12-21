//! Les adresses du web déjà vues dans une conversation : celles que l'utilisateur a écrites, et celles qu'un outil a
//! rendues (une page lue, un fichier lu, une recherche). Jamais celles que le modèle écrit lui-même, ni celles des
//! consignes : au niveau « Dans le Workspace », une page dont l'adresse n'a pas été vue se demande. C'est la parade
//! de l'API d'Anthropic (`web_fetch`) contre un modèle trompé qui glisserait un secret dans une adresse inventée.
//!
//! Deux adresses sont les mêmes à leur protocole, leur `www.`, leur fragment (`#…`) et leur `/` final près ; un
//! paramètre (`?…`) en plus suffit à en faire une autre.

use std::sync::LazyLock;

use regex::Regex;
use serde_json::Value;
use url::Url;

/// Une adresse du web dans un texte : avec son protocole, ou commençant par `www.`.
static ADRESSE: LazyLock<Option<Regex>> =
    LazyLock::new(|| Regex::new(r#"(?i)\b(?:https?://|www\.)[^\s<>"'`\)\]\}|\\^]+"#).ok());

/// L'adresse ramenée à ce qui la désigne : hôte sans `www.`, chemin sans `/` final, paramètres ; rien si ce n'en est
/// pas une.
pub fn reduite(adresse: &str) -> Option<String> {
    let adresse = adresse.trim().trim_end_matches(['.', ',', ';', ':', '!', '?']);
    let complete = if adresse.to_ascii_lowercase().starts_with("www.") {
        format!("https://{adresse}")
    } else {
        adresse.to_string()
    };
    let url = Url::parse(&complete).ok()?;
    if !matches!(url.scheme(), "http" | "https") {
        return None;
    }
    let hote = url.host_str()?.trim_end_matches('.').to_ascii_lowercase();
    let hote = hote.strip_prefix("www.").unwrap_or(&hote);
    let port = url.port().map(|p| format!(":{p}")).unwrap_or_default();
    let chemin = url.path().trim_end_matches('/');
    let parametres = url.query().map(|q| format!("?{q}")).unwrap_or_default();
    Some(format!("{hote}{port}{chemin}{parametres}"))
}

/// Les textes d'un message : son contenu, texte ou parties.
fn textes(message: &Value) -> Vec<&str> {
    match &message["content"] {
        Value::String(texte) => vec![texte.as_str()],
        Value::Array(parties) => parties.iter().filter_map(|p| p["text"].as_str()).collect(),
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::Object(_) => Vec::new(),
    }
}

/// `adresse` a-t-elle été écrite par l'utilisateur ou rendue par un outil dans `messages` ?
pub fn vue(messages: &[Value], adresse: &str) -> bool {
    let (Some(cherchee), Some(motif)) = (reduite(adresse), ADRESSE.as_ref()) else {
        return false;
    };
    messages
        .iter()
        .filter(|message| matches!(message["role"].as_str(), Some("user" | "tool")))
        .flat_map(textes)
        .flat_map(|texte| {
            motif
                .find_iter(texte)
                .map(move |trouvee| avec_ses_parentheses(texte, trouvee.end(), trouvee.as_str()))
        })
        .any(|trouvee| reduite(trouvee).as_deref() == Some(cherchee.as_str()))
}

/// L'adresse trouvée, avec les « ) » qui ferment une « ( » de l'adresse elle-même (`…/wiki/Rust_(langage)`) : le
/// motif s'arrête à la première, pour ne pas prendre celle qui ferme une phrase ou un lien markdown.
fn avec_ses_parentheses<'a>(texte: &'a str, fin: usize, trouvee: &'a str) -> &'a str {
    let debut = fin - trouvee.len();
    let mut fin = fin;
    while texte[fin..].starts_with(')')
        && texte[debut..fin].matches('(').count() > texte[debut..fin].matches(')').count()
    {
        fin += 1;
    }
    &texte[debut..fin]
}

#[cfg(test)]
mod essais;
