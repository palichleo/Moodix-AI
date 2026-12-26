//! Les essais de tests/conversation-title.mjs qui ne passent pas par le serveur.

use serde_json::json;

use super::*;
use crate::passages::demande::essais::Faux;

const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6rLkAAAAASUVORK5CYII=";

fn titre(texte: &str) -> String {
    titre_court(&json!(texte))
}

#[test]
fn chaque_motif_se_compile() {
    for motif in [
        image(),
        reflexion(),
        annonce(),
        etiquette(),
        autour_large(),
        ponctuation_finale(),
        autour(),
        refus(),
    ] {
        assert!(!motif.as_str().is_empty());
    }
}

#[test]
fn la_reponse_du_modele_fait_un_nom_de_quatre_mots_au_plus() {
    assert_eq!(MOTS_DU_TITRE, 4);
    assert_eq!(titre("Renard dans la neige"), "Renard dans la neige");
    assert_eq!(titre("Un renard qui court dans la neige"), "Un renard qui court...");
    assert_eq!(titre("Titre : « Escalier de pierre »."), "Escalier de pierre");
    assert_eq!(
        titre("<think>Le sujet est un chat.</think>\n\"Chat roux\"\nC’est un bon titre."),
        "Chat roux"
    );
    assert_eq!(titre("**Title:** Fox in the snow!"), "Fox in the snow");
    assert_eq!(
        titre("Musique calme au piano, trente secondes."),
        "Musique calme au piano..."
    );
    assert_eq!(titre("Phare, barque, aube — un film"), "Phare, barque, aube...");
    assert_eq!(titre(""), "");
    assert_eq!(titre_court(&Value::Null), "");
    assert_eq!(titre("  \n « » \n"), "");
}

#[test]
fn une_reponse_qui_n_est_pas_un_nom_ne_nomme_rien() {
    for dit in [
        json!([{ "type": "text", "text": "Renard" }]),
        json!({ "text": "Renard" }),
        json!("Je suis désolé, je ne peux pas identifier cette image."),
        json!("Désolé, je ne vois pas d’image."),
        json!("I’m sorry, but I can’t help with that."),
        json!("I can't name this conversation."),
        json!("<think>Le sujet est un chat"),
        json!("Ceci est une phrase entière qui décrit longuement ce que la conversation contient vraiment"),
        json!(""),
        Value::Null,
    ] {
        assert_eq!(titre_court(&dit), "", "{dit}");
    }
    assert_eq!(titre("Voici un titre : Renard dans la neige"), "Renard dans la neige");
    assert_eq!(titre("Sure! Here is a title: Fox"), "Fox");
    assert_eq!(titre("<think>x</think>Chat sur un toit"), "Chat sur un toit");
    assert_eq!(titre("Paris : la nuit"), "Paris : la nuit");
    assert_eq!(
        titre("Un escalier ancien dans les nuages"),
        "Un escalier ancien dans..."
    );
}

#[test]
fn desole_suivi_d_une_lettre_n_est_pas_un_refus() {
    // `(?![a-zà-ÿ])` sans casse : « Désolées » est un mot, « Désolé, » une excuse.
    assert!(desole_seul("Désolé, non"));
    assert!(desole_seul("DÉSOLÉE"));
    assert!(!desole_seul("Désolées"));
    assert!(!desole_seul("désoléÉtoile"));
    // Une lettre que JavaScript ne rapproche pas de la classe (« ſ », le signe Kelvin) laisse l'excuse dite.
    assert!(desole_seul("désoléſ"));
    assert!(desole_seul("désolé\u{212A}"));
    assert!(!refus_dit("Sorrys"));
    assert!(refus_dit("SORRY!"));
}

#[test]
fn une_conversation_ouverte_sur_une_image_est_nommee_d_apres_elle_sinon_d_apres_ses_mots() {
    let mots = demande(
        &json!("Fais une vidéo de 5 secondes : un renard court dans la neige."),
        false,
    )
    .unwrap();
    assert_eq!(
        mots[1]["content"],
        "Fais une vidéo de 5 secondes : un renard court dans la neige."
    );
    assert!(mots[0]["content"].as_str().unwrap().contains("at most four words"));
    assert!(mots[0]["content"].as_str().unwrap().contains("language of the message"));
    let contenu = json!([
        { "type": "text", "text": "Anime cette image" },
        { "type": "image_url", "image_url": { "url": PNG } },
    ]);
    let image = demande(&contenu, true).unwrap();
    assert_eq!(
        image[1]["content"],
        json!([{ "type": "image_url", "image_url": { "url": PNG } }])
    );
    assert!(image[0]["content"].as_str().unwrap().contains("what the image shows"));
    assert_eq!(demande(&contenu, false).unwrap()[1]["content"], "Anime cette image");
    let sans_mots = json!([
        { "type": "text", "text": "Décris les images." },
        { "type": "image_url", "image_url": { "url": PNG } },
    ]);
    assert_eq!(demande(&sans_mots, false), None);
    let fichier = json!([
        { "type": "text", "text": "Un chat" },
        { "type": "image_url", "image_url": { "url": "a.png" } },
    ]);
    assert_eq!(demande(&fichier, true).unwrap()[1]["content"], "Un chat");
    let studio = json!(
        "Studio · Image : A red fox in fresh snow\n\n(Créée dans le Studio : l’utilisateur a réglé et lancé cette génération lui-même.)"
    );
    assert_eq!(
        demande(&studio, false).unwrap()[1]["content"],
        "A red fox in fresh snow"
    );
    assert_eq!(demande(&json!(""), false), None);
    assert_eq!(demande(&Value::Null, false), None);
}

#[tokio::test]
async fn le_nom_est_demande_brievement_et_lu() {
    let faux = Faux::disant(true, &["Titre : Renard dans la neige."]);
    let messages = demande(&json!("Un renard"), false).unwrap();
    assert_eq!(nommer(&faux, messages.clone()).await, "Renard dans la neige");
    let envoye = &faux.demandes()[0];
    assert_eq!(envoye["bref"], true);
    assert_eq!(
        envoye["corps"],
        json!({
            "messages": messages,
            "stream": false,
            "max_tokens": 40,
            "temperature": 0.2,
            "reasoning_format": "deepseek",
            "chat_template_kwargs": { "enable_thinking": false },
        })
    );
    let refus = Faux::new(
        faux.etat,
        vec![Ok(Reponse::Refusee {
            statut: 503,
            texte: String::new(),
        })],
    );
    assert_eq!(nommer(&refus, messages).await, "");
}
