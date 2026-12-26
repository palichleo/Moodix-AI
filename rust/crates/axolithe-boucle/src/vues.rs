//! Les adresses du web déjà vues dans une conversation : celles que l'utilisateur a écrites, et celles qui viennent du
//! web (une page lue, une recherche) ou de ses fichiers. Jamais celles que le modèle écrit lui-même, ni celles des
//! consignes : au niveau « Dans le Workspace », une page dont l'adresse n'a pas été vue se demande. C'est la parade
//! de l'API d'Anthropic (`web_fetch`) contre un modèle trompé qui glisserait un secret dans une adresse inventée.
//!
//! Le modèle ne blanchit pas la sienne en la faisant répéter : un outil qui la redit (« File not found: … »), la tâche
//! qu'il écrit à un sous-agent, une note qu'Axolithe ajoute ne comptent pas. Ni en la recomposant de morceaux, qu'aucun
//! de ses messages ne contient alors en entier : ce qu'une commande affiche et ce qu'un sous-agent rapporte ne comptent
//! pas, un fichier non plus dès que la conversation a pu en écrire un. Une page ou une recherche ne redisent que ce que
//! le web contient.
//!
//! Deux adresses sont les mêmes à leur protocole, leur `www.`, leur fragment (`#…`) et leur `/` final près ; un
//! paramètre (`?…`) en plus suffit à en faire une autre.

use std::collections::HashSet;
use std::path::Path;
use std::sync::LazyLock;

use axolithe_outils::{sous_agent, web, workspace};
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

/// La tâche que le modèle donne à un sous-agent, au début de sa conversation.
fn tache_d_un_sous_agent(message: &Value) -> bool {
    message["role"] == "user" && textes(message).iter().any(|texte| texte.starts_with(sous_agent::DEBUT))
}

/// Un message que l'utilisateur a écrit : ni une note d'Axolithe, ni la tâche que le modèle donne à un sous-agent.
fn de_l_utilisateur(message: &Value) -> bool {
    axolithe_store::messages::ecrit_par_l_utilisateur(message) && !tache_d_un_sous_agent(message)
}

/// Les appels d'un message du modèle : leur identifiant, le nom de l'outil et ses arguments.
fn appels(message: &Value) -> impl Iterator<Item = [&str; 3]> {
    message["tool_calls"].as_array().into_iter().flatten().map(|appel| {
        let fonction = &appel["function"];
        [&appel["id"], &fonction["name"], &fonction["arguments"]].map(|valeur| valeur.as_str().unwrap_or_default())
    })
}

/// `nom` est-il l'un de ces outils ? À la casse près, comme `appel` les reconnaît.
fn est(nom: &str, outils: &[&str]) -> bool {
    outils.iter().any(|outil| outil.eq_ignore_ascii_case(nom))
}

/// Tous les textes d'une valeur JSON, noms compris.
fn textes_de(valeur: &Value) -> Vec<&str> {
    match valeur {
        Value::String(texte) => vec![texte],
        Value::Array(valeurs) => valeurs.iter().flat_map(textes_de).collect(),
        Value::Object(objet) => objet
            .iter()
            .flat_map(|(nom, valeur)| [vec![nom.as_str()], textes_de(valeur)].concat())
            .collect(),
        Value::Null | Value::Bool(_) | Value::Number(_) => Vec::new(),
    }
}

/// `texte` contient-il l'adresse `cherchee` (déjà réduite) ?
fn dite(texte: &str, cherchee: &str) -> bool {
    ADRESSE.as_ref().is_some_and(|motif| {
        motif
            .find_iter(texte)
            .map(|trouvee| avec_ses_parentheses(texte, trouvee.end(), trouvee.as_str()))
            .any(|trouvee| reduite(trouvee).as_deref() == Some(cherchee))
    })
}

/// `adresse` a-t-elle été écrite par l'utilisateur dans `messages`, ou rendue par le web ou par un de ses fichiers ?
pub fn vue(messages: &[Value], adresse: &str) -> bool {
    let Some(cherchee) = reduite(adresse) else {
        return false;
    };
    // Le modèle l'a écrite avant qu'un outil ne la rende : elle peut n'être que répétée.
    let mut ecrite = false;
    // Un fichier relu peut être du modèle. Un sous-agent ne sait pas ce qu'a écrit la conversation qui l'a lancé ; une
    // commande qui écrit, elle, se demande.
    let mut a_ecrit = messages.iter().any(tache_d_un_sous_agent);
    let mut du_web: HashSet<&str> = HashSet::new();
    let mut des_fichiers: HashSet<&str> = HashSet::new();
    for message in messages {
        let contient = || textes(message).iter().any(|texte| dite(texte, &cherchee));
        if de_l_utilisateur(message) {
            if contient() {
                return true;
            }
        } else if message["role"] == "tool" {
            // L'erreur d'un appel mal écrit redit ce que le modèle y a mis.
            let rendu = textes(message).iter().all(|texte| !texte.starts_with("Error"));
            let appel = message["tool_call_id"].as_str().unwrap_or_default();
            let compte = du_web.contains(appel) || (!ecrite && des_fichiers.contains(appel));
            if rendu && compte && contient() {
                return true;
            }
        } else if message["role"] != "system" {
            ecrite |= contient();
            // Avant de regarder ce qu'il lit : des appels du même message peuvent se faire ensemble.
            a_ecrit |= appels(message).any(|[_, nom, _]| est(nom, &["write", "edit", sous_agent::NOM]));
            for [id, nom, ecrit] in appels(message) {
                if est(nom, &[web::lire::NOM, web::chercher::NOM]) {
                    du_web.insert(id);
                } else if !a_ecrit && est(nom, &["read", "grep"]) {
                    des_fichiers.insert(id);
                }
                // Les arguments tels que l'outil les lit : `https:\/\/` y est `https://`.
                ecrite |= dite(ecrit, &cherchee)
                    || serde_json::from_str::<Value>(ecrit)
                        .is_ok_and(|lus| textes_de(&lus).iter().any(|texte| dite(texte, &cherchee)));
            }
        }
    }
    false
}

/// L'utilisateur a-t-il nommé dans `messages` le serveur du réseau de `chemin` (`\\serveur\…`) ?
pub fn serveur_nomme(messages: &[Value], chemin: &Path) -> bool {
    let Some(serveur) = workspace::serveur(chemin) else {
        return false;
    };
    let nomme = format!("//{serveur}/");
    let ecrits = messages
        .iter()
        .filter(|message| de_l_utilisateur(message))
        .flat_map(textes);
    ecrits
        .into_iter()
        .any(|texte| texte.replace('\\', "/").to_lowercase().contains(&nomme))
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
