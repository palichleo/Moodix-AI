//! Les essais de tests/video-brief.mjs.

use serde_json::json;

use super::*;
use crate::textes::consignes;

fn user(texte: &str) -> Value {
    json!({ "role": "user", "content": texte })
}
fn says(texte: &str) -> Value {
    json!({ "role": "assistant", "content": texte })
}
fn swing() -> Value {
    json!({ "prompt": "A girl on a swing points to the right.", "duration": 5, "start_image": { "output": "run-1" } })
}
fn calls(id: &str, nom: &str, arguments: &Value) -> Value {
    json!({
        "role": "assistant",
        "content": "",
        "tool_calls": [{ "id": id, "type": "function", "function": { "name": nom, "arguments": arguments.to_string() } }],
    })
}
/// Ses mots écrits, sa carte ou le Studio ensuite (`planned`, posé par la page).
fn planned(id: &str, nom: &str, arguments: &Value) -> Value {
    let mut message = calls(id, nom, arguments);
    message["content"] = json!("Elle pointe à droite. Cela vous convient ?");
    message["planned"] = json!(true);
    message
}
fn result(id: &str, statut: &str, plus: Value) -> Value {
    let mut contenu = json!({ "status": statut });
    if let Value::Object(plus) = plus {
        contenu.as_object_mut().unwrap().extend(plus);
    }
    json!({ "role": "tool", "tool_call_id": id, "content": contenu.to_string() })
}
fn call(nom: &str, arguments: &Value) -> Value {
    json!({ "function": { "name": nom, "arguments": arguments.to_string() } })
}
fn manque(messages: &[Value], appel: &Value) -> bool {
    annonce_manquante(messages, appel, false)
}
fn joint(parties: &[&[Value]]) -> Vec<Value> {
    parties.concat()
}

#[test]
fn chaque_motif_se_compile() {
    assert!(!vue().as_str().is_empty() && !reprise_d_un_brouillon().as_str().is_empty());
}

#[test]
fn une_video_est_mise_sous_les_yeux_avec_les_mots_d_axolithe_sauf_la_meme_revenue_apres_sa_reponse() {
    let s = swing();
    let asked = [user("une vidéo de la fille sur la balançoire")];
    assert!(manque(&asked, &call("create_video", &s)));
    assert!(manque(&asked, &call("extend_video", &s)));
    assert!(!manque(&asked, &call("replace_character", &s)));
    let replaced = joint(&[
        &asked,
        &[
            calls("r", "replace_character", &s),
            result("r", "success", Value::Null),
            user("maintenant une vidéo du verger"),
        ],
    ]);
    assert!(manque(&replaced, &call("create_video", &s)));
    let shown = joint(&[
        &asked,
        &[planned("a", "create_video", &s), result("a", "denied", Value::Null)],
    ]);
    assert!(manque(&shown, &call("create_video", &s)));
    let answered = joint(&[&shown, &[user("go")]]);
    assert!(!manque(&answered, &call("create_video", &s)));
    let ordre = json!({ "start_image": { "output": "run-1" }, "duration": 5.0, "prompt": s["prompt"] });
    assert!(!manque(&answered, &call("create_video", &ordre)));
    for change in [
        json!({ "prompt": "A girl on a swing points to the left.", "duration": 5, "start_image": { "output": "run-1" } }),
        json!({ "prompt": s["prompt"], "duration": 8, "start_image": { "output": "run-1" } }),
        json!({ "prompt": s["prompt"], "duration": 5, "start_image": { "output": "run-2" } }),
        json!({ "prompt": s["prompt"], "duration": 5, "start_image": { "output": "run-1" }, "end_image": { "output": "run-2" } }),
        json!({ "prompt": s["prompt"], "duration": 5 }),
        json!({ "prompt": s["prompt"], "duration": 5, "start_image": { "output": "run-1" }, "reference": [{ "output": "run-1" }] }),
    ] {
        assert!(manque(&answered, &call("create_video", &change)), "{change}");
    }
    assert!(manque(&answered, &call("extend_video", &s)));
    let listed = json!({ "prompt": "p", "reference": [{ "output": "a" }, { "output": "b" }] });
    let two = joint(&[
        &asked,
        &[
            planned("l", "create_video", &listed),
            result("l", "denied", Value::Null),
            user("go"),
        ],
    ]);
    assert!(!manque(&two, &call("create_video", &listed)));
    let inverse = json!({ "prompt": "p", "reference": [{ "output": "b" }, { "output": "a" }] });
    assert!(manque(&two, &call("create_video", &inverse)));
    assert!(manque(
        &answered,
        &json!({ "function": { "name": "create_video", "arguments": "{\"prompt\":" } })
    ));
    let mut illisible = planned("u", "create_video", &s);
    illisible["tool_calls"][0]["function"]["arguments"] = json!("pas du JSON");
    let unread = joint(&[&asked, &[illisible, result("u", "denied", Value::Null), user("go")]]);
    assert!(manque(&unread, &call("create_video", &s)));
    assert!(manque(
        &joint(&[&asked, &[says("Plan : … Go ?"), user("oui, 8 secondes")]]),
        &call("create_video", &s)
    ));
}

#[test]
fn ce_qu_est_devenue_une_proposition_dit_si_l_utilisateur_l_a_vue() {
    let s = swing();
    let asked = [user("une vidéo de la fille sur la balançoire")];
    let after = |suite: &[Value]| manque(&joint(&[&asked, suite, &[user("go")]]), &call("create_video", &s));
    let c = || calls("a", "create_video", &s);
    let p = || planned("a", "create_video", &s);
    assert!(!after(&[c(), result("a", "denied", Value::Null)]));
    assert!(!after(&[c(), result("a", "denied", json!({ "cancelled": "card" }))]));
    assert!(!after(&[
        c(),
        result("a", "cancelled", json!({ "unanswered": true, "message": "x" }))
    ]));
    assert!(!after(&[c()]), "un appel laissé sans résultat reçoit celui-là");
    assert!(!after(&[
        c(),
        result("a", "waiting_for_user", Value::Null),
        says("Elle pointe à droite. Go ?")
    ]));
    assert!(!after(&[p(), result("a", "cancelled", Value::Null)]));
    assert!(!after(&[
        p(),
        result("a", "error", json!({ "message": "Mémoire vidéo insuffisante." }))
    ]));
    assert!(after(&[c(), result("a", "nothing_generated", Value::Null)]));
    assert!(after(&[
        c(),
        result(
            "a",
            "error",
            json!({ "message": "La prise 99 n’existe pas dans ce projet." })
        )
    ]));
    assert!(after(&[c(), result("a", "missing_file", Value::Null)]));
    let mut sans_plan = c();
    sans_plan["content"] = json!("Elle pointe");
    assert!(after(&[sans_plan, result("a", "cancelled", Value::Null)]));
    let interne = json!({ "role": "user", "internal": true, "content": "Copies." });
    assert!(manque(
        &joint(&[&asked, &[p(), result("a", "denied", Value::Null), interne]]),
        &call("create_video", &s)
    ));
}

#[test]
fn une_video_finie_y_met_fin_la_suivante_est_remise_sous_les_yeux() {
    let s = swing();
    let agreed = [
        user("une vidéo"),
        planned("a", "create_video", &s),
        result("a", "denied", Value::Null),
        user("go"),
        calls("b", "create_video", &s),
    ];
    let made = joint(&[
        &agreed,
        &[
            result("b", "success", Value::Null),
            json!({ "role": "user", "internal": true, "content": "Voici les sorties du workflow." }),
            says("La vidéo correspond à la demande."),
        ],
    ]);
    assert!(manque(&made, &call("create_video", &s)));
    assert!(manque(
        &joint(&[&made, &[user("la même, encore")]]),
        &call("create_video", &s)
    ));
    let next = joint(&[
        &made,
        &[
            user("la même, encore"),
            planned("c", "create_video", &s),
            result("c", "denied", Value::Null),
            user("go"),
        ],
    ]);
    assert!(!manque(&next, &call("create_video", &s)));
}

#[test]
fn images_boutons_et_brouillons_promus_ne_demandent_pas_d_accord() {
    let s = swing();
    let asked = [user("une image de chat")];
    assert!(!manque(&asked, &call("create_image", &s)));
    assert!(!manque(&asked, &call("upscale", &s)));
    assert!(!manque(&[], &call("create_video", &s)));
    assert!(!manque(
        &asked,
        &call("create_video", &json!({ "reuse_output": "run", "stage": "final" }))
    ));
}

#[test]
fn ce_qui_est_dit_a_axolithe_pour_ses_mots_court() {
    let (carte, studio) = (&consignes().carte, &consignes().studio);
    assert!(carte.contains("Nothing is generated yet") && carte.contains("« Créer » and « Refuser »"));
    assert!(
        studio.contains(
            "The Studio now shows this proposal to the user (its length, its format, its prompt, its images)"
        )
    );
    assert!(!studio.contains("card") && !studio.contains("Annuler"));
    for texte in [carte, studio] {
        assert!(texte.encode_utf16().count() < 600);
    }
}

#[test]
fn une_suite_refaite_en_video_se_reconnait_par_l_appel_garde() {
    let remade = json!({ "prompt": "The galaxy, a slow pull back.", "duration": 5.17, "workflow": "w", "reference": [{ "output": "run-1" }] });
    let suite = json!({ "prompt": remade["prompt"], "duration": 5, "source": { "output": "run-2" } });
    let talk = [
        user("modifie cette prise, je veux un dézoom lent"),
        planned("a", "create_video", &remade),
        result("a", "denied", Value::Null),
        user("ok vas-y"),
    ];
    assert!(!manque(&talk, &call("create_video", &remade)));
    assert!(manque(&talk, &call("extend_video", &suite)));
}

#[test]
fn le_petit_modele_local_un_plan_en_mots_auquel_l_utilisateur_a_repondu_est_l_accord() {
    let appel = json!({ "id": "c1", "type": "function", "function": { "name": "create_video", "arguments": "{\"prompt\":\"A boat.\",\"duration\":5}" } });
    let talk = [
        user("Une vidéo du bateau"),
        says("Le bateau quitte le port, cinq secondes. Cela vous convient ?"),
        user("go"),
    ];
    assert!(manque(&talk, &appel));
    assert!(!annonce_manquante(&talk, &appel, true));
    assert!(annonce_manquante(&talk[..2], &appel, true));
    assert!(annonce_manquante(&talk[..1], &appel, true));
    let made = joint(&[
        &talk,
        &[
            json!({ "role": "assistant", "content": "", "tool_calls": [appel] }),
            json!({ "role": "tool", "tool_call_id": "c1", "content": "{\"status\":\"success\",\"run_id\":\"r\"}" }),
            user("Une autre, de nuit"),
        ],
    ]);
    let mut autre = appel.clone();
    autre["id"] = json!("c2");
    assert!(annonce_manquante(&made, &autre, true));
    let bateau = json!({ "prompt": "A cat jumps over a fence.", "duration": 5 });
    let hello = [
        user("bonjour"),
        says("Bonjour ! Que voulez-vous créer ?"),
        user("fais une vidéo d’un chat qui saute"),
    ];
    assert!(!annonce_manquante(&hello, &call("create_video", &bateau), true));
    assert!(!vue_avant(&hello, &call("create_video", &bateau)));
    let back = joint(&[
        &hello,
        &[
            calls("a", "create_video", &bateau),
            result("a", "denied", Value::Null),
            user("oui vas-y"),
        ],
    ]);
    assert!(vue_avant(&back, &call("create_video", &bateau)));
    assert!(!vue_avant(
        &back,
        &call("create_video", &json!({ "prompt": bateau["prompt"], "duration": 10 }))
    ));
    assert!(vue_avant(&hello, &call("create_image", &json!({ "prompt": "A cat." }))));
    assert!(vue_avant(
        &hello,
        &call("create_video", &json!({ "prompt": "x", "reuse_output": "run-1" }))
    ));
}
