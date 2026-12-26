//! Les deux notes d'un tour de suite : celle que le modèle lit pour juger de la suite, celle que la conversation garde.

use serde_json::{Value, json};

use axolithe_agent::suite::texte_du_message;
use axolithe_agent::valeur::ecrit_par_l_utilisateur;
use axolithe_store::suite::CHAMP;

/// Ce qu'une note cite d'un message, au plus.
const CITE_MAX: usize = 1000;
/// La note du modèle, une fois la suite partie : ce que la conversation garde.
const FAITE: &str = "La création demandée plus haut est finie : la suite demandée se fait maintenant.";

/// La note du modèle, une fois la suite partie.
pub(super) fn faite() -> Value {
    note(FAITE)
}

fn note(dit: &str) -> Value {
    let contenu =
        format!("<axolithe_interface>\nAjouté par l’interface, pas par l’utilisateur.\n{dit}\n</axolithe_interface>");
    json!({"role": "user", "internal": true, CHAMP: true, "content": contenu})
}

/// Ce que le modèle lit à la place d'un message : la demande dont la création vient de finir, ce que l'utilisateur a écrit
/// depuis, et ce que cela veut dire. En trois cas, le 9B ne lance plus ce à quoi il renonce ; en une phrase, il le faisait
/// deux ou trois fois sur quatre (`juge/banc/regard.mjs`, `REGARD_CAS=suite`, `suiteg`).
pub(super) fn a_faire(messages: &[Value], appel: &str) -> Value {
    let du_modele = |message: &Value| {
        let appels = message["tool_calls"].as_array();
        appels.is_some_and(|appels| appels.iter().any(|sien| sien["id"] == appel))
    };
    let rang = messages.iter().rposition(du_modele).unwrap_or(messages.len());
    let (avant, apres) = messages.split_at(rang);
    let siens = |message: &&Value| ecrit_par_l_utilisateur(message);
    let demande = avant.iter().rfind(siens).map(cite).unwrap_or_default();
    let ecrits: Vec<String> = apres.iter().filter(siens).map(cite).collect();
    let prises = prises(apres, appel);
    let (faite, entree) = match prises.as_slice() {
        [] => (String::new(), "donne-la-lui en entrée".to_string()),
        [une] => (format!(" : PRISE {une}"), format!("donne-lui la prise {une} en entrée")),
        [une, .., derniere] => (
            format!(" : PRISES {une} à {derniere}"),
            "donne-lui la bonne prise en entrée".to_string(),
        ),
    };
    let (image, cette) = match du_type_image(apres, appel) {
        true => ("Son image", "cette image"),
        false => ("Sa création", "cette création"),
    };
    note(&format!(
        "Demande de l’utilisateur : {demande}. {image} est finie{faite}.\n\
         Écrit depuis : {}. Tu y as déjà répondu.\n\
         - S’il y renonce à la suite ou la remet à plus tard : réponds seulement « rien ».\n\
         - Si la demande n’a pas de suite, ou qu’elle est déjà faite : réponds seulement « rien ».\n\
         - Sinon, même s’il a parlé d’autre chose, la suite est attendue : appelle maintenant l’outil qui la crée, avec ce \
         qu’il a précisé. Si elle part de {cette}, {entree}.",
        ecrits.join(", puis ")
    ))
}

/// L'appel dû a fait une image.
fn du_type_image(messages: &[Value], appel: &str) -> bool {
    let appels = messages
        .iter()
        .filter_map(|message| message["tool_calls"].as_array())
        .flatten();
    appels
        .filter(|sien| sien["id"] == appel)
        .any(|sien| sien["function"]["name"] == "create_image")
}

/// Les numéros des prises que cet appel a faites.
fn prises(messages: &[Value], appel: &str) -> Vec<u64> {
    let rendu = messages
        .iter()
        .rfind(|message| message["role"] == "tool" && message["tool_call_id"] == appel);
    let lu = rendu.and_then(|rendu| axolithe_agent::json::lire(rendu["content"].as_str()?));
    let prises = lu.as_ref().and_then(|lu| lu["takes"].as_array());
    prises.into_iter().flatten().filter_map(Value::as_u64).collect()
}

/// « ses mots », sur une ligne.
fn cite(message: &Value) -> String {
    let mots = texte_du_message(message)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let mut debut: String = mots.chars().take(CITE_MAX).collect();
    if debut.len() < mots.len() {
        debut.push('…');
    }
    format!("« {debut} »")
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn la_note_cite_la_demande_ce_qui_est_ecrit_depuis_et_la_prise() {
        let appel =
            |id: &str| json!({"role": "assistant", "tool_calls": [{"id": id, "function": {"name": "create_image"}}]});
        let rendu = |id: &str, prises: Value| {
            let contenu = json!({"status": "success", "takes": prises}).to_string();
            json!({"role": "tool", "tool_call_id": id, "content": contenu})
        };
        let messages = [
            json!({"role": "user", "content": "Avant."}),
            json!({"role": "user", "content": [{"type": "text", "text": "Un phare,\npuis sa vidéo"}]}),
            appel("a"),
            rendu("a", json!([5])),
            json!({"role": "user", "content": "Il pleut ?"}),
            json!({"role": "user", "internal": true, "content": "Copies."}),
            json!({"role": "user", "content": "Laisse la vidéo"}),
            json!({"role": "assistant", "content": "D’accord."}),
        ];
        let dit = a_faire(&messages, "a")["content"].as_str().unwrap().to_string();
        for attendu in [
            "Demande de l’utilisateur : « Un phare, puis sa vidéo ». Son image est finie : PRISE 5.\n",
            "\nÉcrit depuis : « Il pleut ? », puis « Laisse la vidéo ». Tu y as déjà répondu.\n",
            "Si elle part de cette image, donne-lui la prise 5 en entrée.",
        ] {
            assert!(dit.contains(attendu), "{dit}");
        }
        assert!(!dit.contains("Avant") && !dit.contains("Copies"), "{dit}");
        let serie = [appel("b"), rendu("b", json!([5, 6, 7]))];
        let dit = a_faire(&serie, "b")["content"].as_str().unwrap().to_string();
        assert!(dit.contains("PRISES 5 à 7."), "{dit}");
    }
}
