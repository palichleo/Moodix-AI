//! Les essais de tests/studio.mjs qui portent sur lib/studio.mjs (le reste du fichier essaie la page).

use serde_json::json;

use super::*;
use crate::passages::demande::essais::Faux;
use crate::passages::essais_communs::manifestes;
use crate::textes::taches;

fn enrichir_messages(prompt: &str, verbe: &str, preferences: &str, famille: &Value, images: &[Value]) -> Value {
    let prompt = json!(prompt);
    let verbe = json!(verbe);
    let demande = Enrichir {
        prompt: &prompt,
        verbe: &verbe,
        preferences,
        famille,
        images,
    };
    messages(&demande, taches(), manifestes())
}

fn simple(prompt: &str, verbe: &str) -> Value {
    enrichir_messages(prompt, verbe, "", &Value::Null, &[])
}

fn consigne(messages: &Value) -> &str {
    messages[0]["content"].as_str().unwrap()
}

#[test]
fn chaque_motif_se_compile() {
    assert!(!reflexion().as_str().is_empty());
    assert!(!etiquette_prompt().as_str().is_empty());
}

#[test]
fn un_prompt_est_enrichi_de_ce_que_l_utilisateur_a_tape_pour_la_creation_qu_il_sert() {
    let image = simple("  un renard dans la neige  ", "create_image");
    assert_eq!(image[1]["content"], "un renard dans la neige");
    assert!(consigne(&image).contains("the prompt of an image"));
    assert!(consigne(&image).contains("Keep everything the user asked for"));
    assert!(consigne(&image).contains("Answer with the prompt alone"));
    assert!(consigne(&image).contains("three to six sentences in English"));
    let video = simple("un renard", "create_video");
    assert!(consigne(&video).contains("the prompt of a video clip"));
    assert!(consigne(&video).contains("present tense"));
    assert!(consigne(&simple("la suite", "extend_video")).contains("continuation of a video clip"));
    assert!(consigne(&simple("x", "nope")).contains("the prompt of an image"));
    assert!(!consigne(&image).contains("standing instructions"));
    let souhaite = enrichir_messages("un renard", "", " 500 caractères, en anglais ", &Value::Null, &[]);
    assert!(
        consigne(&souhaite)
            .ends_with("standing instructions, which come first where they differ: 500 caractères, en anglais")
    );
    assert!(consigne(&simple("une pluie fine", "create_audio")).contains("the prompt of a sound"));
}

#[test]
fn les_images_donnees_au_generateur_sont_montrees_au_modele_avec_leur_etiquette() {
    let images = [
        json!({ "role": "start_image", "url": "data:image/png;base64,AAAA" }),
        json!({ "role": "reference", "url": "data:image/png;base64,BBBB" }),
        json!({ "role": "reference", "url": "" }),
        json!({ "role": "end_image", "url": "data:image/png;base64,CCCC" }),
    ];
    let messages = enrichir_messages("il lève la main", "create_video", "", &Value::Null, &images);
    assert!(consigne(&messages).contains("a generator that is given the pictures shown here and this prompt."));
    assert!(consigne(&messages).contains("What the user typed says what must happen or change"));
    let parties: Vec<&str> = messages[1]["content"]
        .as_array()
        .unwrap()
        .iter()
        .map(|partie| partie["text"].as_str().or(partie["image_url"]["url"].as_str()).unwrap())
        .collect();
    assert_eq!(
        parties,
        [
            "The picture the clip starts on:",
            "data:image/png;base64,AAAA",
            "Subject 1, a character, an object or a place to show as it looks here:",
            "data:image/png;base64,BBBB",
            "The picture the clip ends on:",
            "data:image/png;base64,CCCC",
            "What the user typed:\nil lève la main",
        ]
    );
    let source = [json!({ "role": "source", "url": "u" })];
    let a_modifier = enrichir_messages("en rouge", "", "", &Value::Null, &source);
    assert_eq!(a_modifier[1]["content"][0]["text"], "The image to edit:");
    let suite = enrichir_messages("la suite", "extend_video", "", &Value::Null, &source);
    assert_eq!(
        suite[1]["content"][0]["text"],
        "The last picture of the clip this one goes on from:"
    );
    let sans = enrichir_messages("il lève la main", "create_video", "", &Value::Null, &[]);
    assert_eq!(sans[1]["content"], "il lève la main");
    assert!(!consigne(&sans).contains("pictures"));
}

#[test]
fn qwen_image_edit_recoit_une_consigne_qui_modifie_ses_images_tout_autre_modele_ce_qu_il_recevait() {
    let habituel = simple("la voiture en rouge", "create_image");
    assert_eq!(
        consigne(&habituel),
        format!(
            "You rewrite what the user typed into the prompt of an image, for a generator that only reads this prompt. Keep everything the user asked for (the subject, the action, the place, the mood, any words to show or to say) and add what is missing. What the prompt must be: {} Answer with the prompt alone: no preamble, no title, no quotes, no list, no explanation.",
            taches()["create_image"]["prompt"].as_str().unwrap()
        )
    );
    for famille in [
        json!("krea2"),
        json!("moss"),
        json!("nope"),
        json!("__proto__"),
        json!(""),
        Value::Null,
        json!(7),
    ] {
        let messages = enrichir_messages("la voiture en rouge", "create_image", "", &famille, &[]);
        assert_eq!(consigne(&messages), consigne(&habituel), "{famille}");
    }
    let qwen = json!("qwen_image_edit");
    assert_eq!(
        consigne(&enrichir_messages("un renard", "create_video", "", &qwen, &[])),
        consigne(&simple("un renard", "create_video"))
    );
    let modifie = enrichir_messages("  la voiture en rouge ", "create_image", "", &qwen, &[]);
    assert_eq!(modifie[1]["content"], "la voiture en rouge");
    let texte = consigne(&modifie);
    assert!(texte.starts_with(
        "You rewrite what the user typed into the prompt of an image. Keep everything the user asked for. "
    ));
    assert!(texte.contains(
        "What the prompt must be: An editing instruction in English, for a model that sees the images given"
    ));
    assert!(texte.contains("what is not named stays as it is. Answer with the prompt alone"));
    assert!(!texte.contains("three to six sentences") && !texte.contains("only reads this prompt"));
    let court = enrichir_messages("x", "create_image", " court ", &qwen, &[]);
    assert!(consigne(&court).ends_with("standing instructions, which come first where they differ: court"));
}

#[test]
fn la_reponse_est_gardee_comme_le_prompt_seul() {
    assert_eq!(
        prompt_enrichi(&json!(
            "<think>hmm</think>\n\"Prompt: A red fox sits in fresh snow.\n\nSoft morning light.\"\n"
        )),
        "A red fox sits in fresh snow.\nSoft morning light."
    );
    assert_eq!(prompt_enrichi(&json!("Enriched prompt: « A fox »")), "A fox");
    assert_eq!(prompt_enrichi(&json!("x".repeat(5000))).len(), 4000);
    assert_eq!(prompt_enrichi(&Value::Null), "");
    assert_eq!(prompt_enrichi(&json!("'A fox's tail'")), "A fox's tail");
    assert_eq!(
        prompt_enrichi(&json!("A man says: \"Hello.\"")),
        "A man says: \"Hello.\""
    );
    assert_eq!(
        prompt_enrichi(&json!("\"Hello,\" she says. \"Come back.\"")),
        "\"Hello,\" she says. \"Come back.\""
    );
}

#[test]
fn le_studio_a_son_identifiant_et_les_verbes_qu_il_lance() {
    assert!(moodix_store::js::est_uuid(STUDIO_ID));
    for verbe in ["create_image", "create_video", "extend_video", "create_audio"] {
        assert!(STUDIO_VERBES.contains(&verbe));
    }
}

#[tokio::test]
async fn enrichir_demande_et_lit_ou_refuse_dans_les_mots_d_origine() {
    let faux = Faux::disant(true, &["\"Prompt: A fox.\""]);
    let messages = simple("un renard", "create_image");
    assert_eq!(
        enrichir(&faux, messages.clone(), Duration::from_secs(90), None)
            .await
            .unwrap(),
        "A fox."
    );
    let envoye = &faux.demandes()[0]["corps"];
    assert_eq!(
        (envoye["max_tokens"].as_u64(), envoye["temperature"].as_f64()),
        (Some(700), Some(0.7))
    );
    let vide = Faux::disant(true, &["<think>rien</think>"]);
    let refus = enrichir(&vide, messages.clone(), Duration::from_secs(90), None)
        .await
        .unwrap_err();
    assert_eq!(refus.texte(), "Le modèle n’a rien écrit. Réessayez.");
    let refuse = Faux::new(
        faux.etat,
        vec![Ok(Reponse::Refusee {
            statut: 503,
            texte: "occupé".into(),
        })],
    );
    let refus = enrichir(&refuse, messages.clone(), Duration::from_secs(90), None)
        .await
        .unwrap_err();
    assert_eq!(
        (refus.texte().as_str(), refus.statut),
        ("Le moteur refuse la requête (503). occupé", 502)
    );
    let muet = Faux::disant(true, &[]);
    let refus = enrichir(&muet, messages.clone(), Duration::from_millis(30), None)
        .await
        .unwrap_err();
    assert_eq!(
        refus.texte(),
        "Le modèle n’a pas répondu en 0 secondes : la carte graphique est peut-être occupée par un autre programme. Réessayez une fois qu’elle est libre."
    );
    let distant = Faux::disant(false, &[]);
    let refus = enrichir(&distant, messages, Duration::from_millis(30), None)
        .await
        .unwrap_err();
    assert_eq!(
        refus.texte(),
        "Le modèle distant n’a pas répondu en 0 secondes. Réessayez dans un moment."
    );
}
