use super::*;
use serde_json::json;

use crate::corps::images_jointes;
use crate::transcription::messages_de_la_page;

fn conversation() -> Vec<Value> {
    vec![
        json!({"role": "user", "content": [
            {"type": "text", "text": "Corrige le test."},
            {"type": "image_url", "image_url": {"url": "data:image/png;base64,iVBORw0KGgo="}},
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

#[test]
fn un_resume_remplace_le_debut_et_garde_les_images_jointes_et_leur_numero() {
    let mut messages = conversation();
    // Le résumé porté par le dernier message de l'utilisateur : tout ce qui le précède est remplacé.
    messages[5]["allege"] = json!({"resume": "<conversation-summary>Résumé.</conversation-summary>"});
    let vu = vue(&messages);
    assert_eq!(vu.len(), 3);
    assert_eq!(vu[0]["role"], "user");
    assert_eq!(
        vu[0]["content"][0]["text"],
        "<conversation-summary>Résumé.</conversation-summary>"
    );
    // L'image jointe par l'utilisateur au début est toujours là, avec son numéro ; pas l'image lue par le modèle.
    assert_eq!(vu[0]["content"][1], messages[0]["content"][1]);
    assert_eq!(images_jointes(&vu), images_jointes(&messages));
    // Deux messages de l'utilisateur ne se suivent pas : Moodix répond au bloc.
    assert_eq!(vu[1], json!({"role": "assistant", "content": ACCORD}));
    assert_eq!(vu[2], conversation()[5]);
    // La conversation gardée n'a pas changé ; la demande reste valable.
    assert_eq!(messages[0], conversation()[0]);
    let demande = json!({"messages": vu});
    crate::corps::charge(&demande, true, &json!(4096), false).expect("demande valable");
}

/// Le numéro d'une image jointe, dit au modèle devant elle, la suit dans le bloc du résumé, et n'est jamais écrit sans
/// elle ; les mots de l'utilisateur gardés par le résumé n'en ont pas.
#[test]
fn un_resume_garde_le_numero_devant_son_image_et_jamais_sans_elle() {
    let mut messages = conversation();
    messages[0]["content"][1]["ref"] = json!("#ref5");
    messages[5]["allege"] = json!({"resume": "<conversation-summary>Résumé.</conversation-summary>"});
    let lus = |messages: &[Value]| {
        let demande = json!({"messages": vue(messages)});
        crate::corps::charge(&demande, true, &json!(4096), false).expect("demande valable")["messages"].clone()
    };
    let bloc = lus(&messages)[0]["content"].as_array().expect("bloc").clone();
    assert_eq!(bloc[1], json!({"type": "text", "text": "#ref5"}));
    assert_eq!(bloc[2]["type"], "image_url");
    assert_eq!(bloc.len(), 3);
    // L'image retirée de la conversation : son numéro part avec elle.
    messages[0]["content"].as_array_mut().expect("parties").remove(1);
    assert!(!lus(&messages).to_string().contains("#ref5"));
}

#[test]
fn un_second_resume_remplace_le_premier_et_un_resume_sans_image_est_du_texte() {
    let mut messages = conversation();
    messages[0]["content"] = json!("Corrige le test.");
    messages[1]["allege"] = json!({"resume": "Premier."});
    messages[4]["allege"] = json!({"resume": "Second."});
    let vu = vue(&messages);
    // Le résumé le plus récent compte seul ; la suite commence par une réponse de Moodix : pas d'accord ajouté.
    assert_eq!(vu[0], json!({"role": "user", "content": "Second."}));
    assert_eq!(vu[1]["content"], "C'est corrigé.");
    assert_eq!(vu.len(), 3);
}

/// La jauge compte une demande qui commence par ses consignes : elles ne se résument pas.
#[test]
fn les_consignes_en_tete_restent_devant_le_resume() {
    let consignes = json!({"role": "system", "content": "Consignes."});
    let mut messages = conversation();
    messages[5]["allege"] = json!({"resume": "Résumé."});
    let sans = vue(&messages);
    messages.insert(0, consignes.clone());
    let avec = vue(&messages);
    assert_eq!((&avec[0], &avec[1..]), (&consignes, sans.as_slice()));
}

#[test]
fn les_plus_vieilles_images_d_un_resume_ne_sont_que_nommees_quand_leur_place_manque() {
    let image = |numero: &str| json!({"type": "image_url", "image_url": {"url": "data:image/png;base64,iVBORw0KGgo="}, "ref": numero});
    let mut suite = json!({"role": "user", "content": "Et maintenant ?"});
    suite[allege::CHAMP] = json!({"resume": "Le résumé.", "images": 1});
    let vus = vue(&[
        json!({"role": "user", "content": [image("#ref1"), image("#ref2")]}),
        json!({"role": "assistant", "content": "Vu."}),
        json!({"role": "user", "content": [image("#ref3")]}),
        suite,
    ]);
    let nommees = "Le résumé.\n[Image already seen: #ref1]\n[Image already seen: #ref2]";
    assert_eq!(
        vus[0]["content"],
        json!([{"type": "text", "text": nommees}, image("#ref3")])
    );
    assert_eq!(vus.len(), 3);
}

#[test]
fn plus_d_images_qu_un_message_n_en_porte_se_suivent_dans_plusieurs() {
    let image = json!({"type": "image_url", "image_url": {"url": "data:image/png;base64,iVBORw0KGgo="}});
    let jointes = |combien: usize| json!({"role": "user", "content": vec![image.clone(); combien]});
    let mut suite = json!({"role": "user", "content": "Et maintenant ?"});
    suite[allege::CHAMP] = json!({"resume": "Le résumé."});
    let vus = vue(&[
        jointes(40),
        json!({"role": "assistant", "content": "Vu."}),
        jointes(30),
        json!({"role": "assistant", "content": "Vu."}),
        suite,
    ]);
    let roles: Vec<&str> = vus.iter().map(|m| m["role"].as_str().unwrap()).collect();
    assert_eq!(roles, ["user", "assistant", "user", "assistant", "user"]);
    let parties = |rang: usize| vus[rang]["content"].as_array().unwrap().len();
    assert_eq!((parties(0), parties(2)), (IMAGES_MAX + 1, 6));
    assert_eq!(vus[0]["content"][0]["text"], "Le résumé.");
}
