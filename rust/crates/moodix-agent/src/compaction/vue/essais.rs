use super::*;
use serde_json::json;

use crate::corps::images_jointes;
use crate::transcription::messages_de_la_page;

fn conversation() -> Vec<Value> {
    vec![
        json!({"role": "user", "content": [
            {"type": "text", "text": "Corrige le test."},
            {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}},
        ]}),
        json!({"role": "assistant", "content": "", "reasoning_content": "Je lis d'abord.",
            "tool_calls": [{"id": "call_1", "type": "function", "function": {"name": "read", "arguments": "{\"path\":\"a.rs\"}"}}]}),
        json!({"role": "tool", "tool_call_id": "call_1", "content": "1: fn main() {}\n".repeat(200)}),
        json!({"role": "user", "internal": true, "imageLue": "call_1", "content": [
            {"type": "text", "text": "Image file: a.png"},
            {"type": "image_url", "image_url": {"url": "data:image/png;base64,BBBB"}},
        ]}),
        json!({"role": "assistant", "content": "C'est corrigé."}),
        json!({"role": "user", "content": "Merci."}),
    ]
}

#[test]
fn sans_allegement_la_vue_est_la_conversation_au_caractere_pres() {
    let messages = conversation();
    assert_eq!(vue(&messages), messages);
    assert!(!allegee(&messages));
    // Et ce que le modèle reçoit ne change pas d'un octet.
    assert_eq!(
        serde_json::to_string(&messages_de_la_page(&vue(&messages), Some("Projet"), false, "")).unwrap(),
        serde_json::to_string(&messages_de_la_page(&messages, Some("Projet"), false, "")).unwrap()
    );
}

#[test]
fn un_resultat_une_image_lue_et_une_reflexion_alleges_sont_remplaces_dans_la_vue_seulement() {
    let mut messages = conversation();
    messages[1]["allege"] = json!({"reflexion": false});
    messages[2]["allege"] = json!({"texte": "[Old tool output cleared to save context.]"});
    messages[3]["allege"] = json!({"texte": "[Image already seen: a.png]"});
    let gardee = messages.clone();
    let vue = vue(&messages);
    assert!(allegee(&messages));
    // La conversation gardée ne change pas.
    assert_eq!(messages, gardee);
    assert!(vue[1].get("reasoning_content").is_none());
    assert_eq!(vue[1]["tool_calls"], messages[1]["tool_calls"]);
    assert_eq!(vue[2]["content"], "[Old tool output cleared to save context.]");
    assert_eq!(vue[2]["tool_call_id"], "call_1");
    assert_eq!(vue[3]["content"], "[Image already seen: a.png]");
    assert!(vue.iter().all(|m| m.get("allege").is_none()));
    // Le même nombre de messages, dans le même ordre : chaque appel reste suivi de son résultat.
    assert_eq!(vue.len(), messages.len());
    let roles: Vec<&Value> = vue.iter().map(|m| &m["role"]).collect();
    let avant: Vec<&Value> = messages.iter().map(|m| &m["role"]).collect();
    assert_eq!(roles, avant);
}

#[test]
fn un_message_de_l_utilisateur_et_la_numerotation_des_images_ne_bougent_jamais() {
    let mut messages = conversation();
    // Même marqué (par erreur), un message écrit par l'utilisateur reste entier.
    messages[0]["allege"] = json!({"texte": "rien", "reflexion": false});
    messages[5]["allege"] = json!({"texte": "rien"});
    messages[3]["allege"] = json!({"texte": "[Image already seen: a.png]"});
    let vue = vue(&messages);
    assert_eq!(vue[0], conversation()[0]);
    assert_eq!(vue[5], conversation()[5]);
    // Les images jointes gardent leur numéro : seules celles de l'utilisateur comptent.
    assert_eq!(images_jointes(&vue), images_jointes(&conversation()));
    assert_eq!(images_jointes(&vue), 1);
}

#[test]
fn la_vue_est_la_meme_apres_rechargement() {
    let mut messages = conversation();
    // Une image jointe est gardée par son fichier : la conversation relue n'a pas sa copie.
    messages[0]["content"][1] = json!({"type": "image_url", "file": "a.png"});
    // L'image lue n'est jamais gardée (`a_garder`) : seul ce qui reste dans la conversation est relu.
    messages.remove(3);
    messages[1]["allege"] = json!({"reflexion": false});
    messages[2]["allege"] = json!({"texte": "[Old tool output cleared to save context.]"});
    let mut image = |partie: &Map<String, Value>, _: &Map<String, Value>| Ok(Some(partie.clone()));
    let relue = moodix_store::messages::normaliser(Some(&Value::Array(messages.clone())), &mut image).unwrap();
    assert_eq!(relue[1]["allege"], json!({"reflexion": false}));
    assert_eq!(vue(&relue), vue(&messages));
}
