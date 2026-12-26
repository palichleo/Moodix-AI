//! Les essais des fonctions pures de l'ancien code, repris : tests/refused-call.mjs, tests/images-asked.mjs.

#![allow(clippy::unwrap_used, reason = "des essais : un échec fait tomber l'essai")]

use axolithe_agent::appel_en_texte::{appels_ecrits, outil_nomme, suite_refusee};
use axolithe_agent::images::{images_demandees, images_demandees_dites, images_qui_manquent, sans_images_en_trop};
use serde_json::{Value, json};

#[test]
fn la_maquette_a_l_ecran_se_dit_avec_sa_version_et_celle_du_fichier_si_c_est_une_autre() {
    use axolithe_agent::formulation::maquette_a_l_ecran as dite;
    let ecran = |fichier: Value| json!({"maquette": {"nom": "accueil.html", "version": 1, "fichier": fichier}});
    for meme in [json!(1), Value::Null] {
        assert_eq!(
            dite(Some(&ecran(meme.clone())), false),
            "Maquette à l’écran : accueil.html, version 1."
        );
        assert_eq!(
            dite(Some(&ecran(meme)), true),
            "On the user’s screen: mockup accueil.html, version 1."
        );
    }
    assert_eq!(
        dite(Some(&ecran(json!(3))), false),
        "Maquette à l’écran : accueil.html, version 1. Le fichier contient la version 3."
    );
    assert_eq!(
        dite(Some(&ecran(json!(3))), true),
        "On the user’s screen: mockup accueil.html, version 1. The file now holds version 3."
    );
    for sans in [
        None,
        Some(json!({"take": 4, "media": "image"})),
        Some(json!({"maquette": 3})),
    ] {
        assert_eq!(dite(sans.as_ref(), true), "");
    }
}

const WORKFLOW: &str = "e06b6ac9-0d3f-4538-b9ff-bf41cf3ef38f";
const PROMPT: &str = "A red fox with fluffy fur and pointed ears runs at full speed through a snow-covered forest at dawn. The white snow crunches under its paws.\nTall pine trees line the path.";

fn outils() -> Vec<Value> {
    vec![
        json!({"type": "function", "function": {"name": "create_video", "parameters": {"type": "object", "properties": {
            "prompt": {"type": "string", "minLength": 1, "maxLength": 8000},
            "workflow": {"type": "string", "enum": [WORKFLOW, "eaec4e2f-0649-4e56-9bd9-809dc9390452"]},
            "duration": {"type": ["number", "null"], "minimum": 0.5, "maximum": 120},
            "format": {"type": "string"}, "seed": {"type": "integer"}, "stage": {"type": "string"}, "intention": {"type": "string"},
            "reference": {"type": "array", "items": {"type": "object"}},
            "start_image": {"anyOf": [{"type": "object", "properties": {"take": {"type": "integer"}}}]},
        }, "required": ["prompt", "duration", "intention"], "additionalProperties": false}}}),
        json!({"type": "function", "function": {"name": "make_film", "parameters": {"type": "object", "properties": {"request": {"type": "string"}}, "required": ["request"]}}}),
    ]
}

fn dit(parametres: &[(&str, &str)], nom: &str) -> String {
    let corps: String = parametres
        .iter()
        .map(|(cle, valeur)| format!("<parameter={cle}>\n{valeur}\n</parameter>\n"))
        .collect();
    format!("Failed to parse input at pos 397: <tool_call>\n<function={nom}>\n{corps}</function>\n</tool_call>")
}

/// L'appel que l'erreur du moteur donne à lire.
fn appel_refuse(message: &str, definitions: &[Value], attendu: &str) -> Option<(String, String)> {
    let mut lus = appels_ecrits(suite_refusee(message)?, definitions, attendu)?;
    assert_eq!(lus.len(), 1);
    lus.pop()
}

fn lus(message: &str) -> Value {
    serde_json::from_str(&appel_refuse(message, &outils(), "").unwrap().1).unwrap()
}

#[test]
fn l_appel_refuse_pour_l_ordre_de_ses_parametres_est_lu_dans_les_types_de_son_outil() {
    let intention = "An 8-second video of a fox running through snow in a forest, with MiniMax H3.";
    let refuse = dit(
        &[
            ("prompt", PROMPT),
            ("duration", "8"),
            ("workflow", WORKFLOW),
            ("intention", intention),
        ],
        "create_video",
    );
    let (nom, arguments) = appel_refuse(&refuse, &outils(), "create_video").unwrap();
    assert_eq!(nom, "create_video");
    assert_eq!(
        serde_json::from_str::<Value>(&arguments).unwrap(),
        json!({"prompt": PROMPT, "duration": 8, "workflow": WORKFLOW, "intention": intention})
    );
    let types = lus(&dit(
        &[
            ("prompt", "A fox."),
            ("duration", "null"),
            ("seed", "42"),
            ("start_image", "{\"take\": 12}"),
            ("reference", "[{\"take\": 3}, {\"take\": 4}]"),
            ("intention", "Un renard."),
        ],
        "create_video",
    ));
    assert_eq!(
        types,
        json!({"prompt": "A fox.", "duration": null, "seed": 42, "start_image": {"take": 12}, "reference": [{"take": 3}, {"take": 4}], "intention": "Un renard."})
    );
    assert_eq!(
        lus(&dit(
            &[("prompt", "x"), ("duration", "7.5"), ("intention", "y")],
            "create_video"
        ))["duration"],
        7.5
    );
    assert_eq!(
        lus(&dit(
            &[("prompt", "2001"), ("duration", "5"), ("intention", "y")],
            "create_video"
        ))["prompt"],
        "2001"
    );
    let json = "Failed to parse input at pos 12: <tool_call>\n{\"name\": \"make_film\", \"arguments\": {\"request\": \"Un film de 30 s.\"}}\n</tool_call>";
    assert_eq!(
        appel_refuse(json, &outils(), ""),
        Some(("make_film".into(), "{\"request\":\"Un film de 30 s.\"}".into()))
    );
}

#[test]
fn rien_n_est_devine() {
    let bon = [("prompt", "x"), ("duration", "5"), ("intention", "y")];
    let avec = |plus: &[(&'static str, &'static str)]| {
        let mut tous = bon.to_vec();
        tous.extend_from_slice(plus);
        dit(&tous, "create_video")
    };
    let refuse = dit(
        &[
            ("prompt", PROMPT),
            ("duration", "8"),
            ("workflow", WORKFLOW),
            ("intention", "y"),
        ],
        "create_video",
    );
    for (message, attendu) in [
        ("terminated".to_string(), ""),
        (dit(&bon, "modify_video"), ""),
        (dit(&bon, "create_video"), "make_film"),
        (refuse[..refuse.len() - 20].to_string(), ""),
        (dit(&bon[..2], "create_video"), ""),
        (avec(&[("camera", "zoom")]), ""),
        (avec(&[("duration", "6")]), ""),
        (dit(&[("prompt", "x"), ("duration", "huit secondes"), ("intention", "y")], "create_video"), ""),
        (avec(&[("seed", "4.5")]), ""),
        (avec(&[("start_image", "prise 12")]), ""),
        (refuse.replace("<parameter=duration>", "et aussi <parameter=duration>"), ""),
        (
            "Failed to parse input at pos 1: <tool_call>{\"name\":\"make_film\",\"arguments\":{\"request\":\"x\",\"plans\":3}}</tool_call>".to_string(),
            "",
        ),
    ] {
        assert_eq!(appel_refuse(&message, &outils(), attendu), None, "{message}");
    }
}

#[test]
fn un_appel_ecrit_en_texte_est_lu_dans_chaque_forme() {
    let film = |demande: &str| ("make_film".to_string(), json!({"request": demande}).to_string());
    for texte in [
        r#"[TOOL_CALLS]make_film[ARGS]{"request": "Un {phare}."}"#,
        r#"[TOOL_CALLS]make_film[CALL_ID]a1b2c3d4e[ARGS]{"request": "Un {phare}."} Voilà."#,
        r#"make_film{"request": "Un {phare}."}"#,
        "\n<function=make_film>\n<parameter=request>\nUn {phare}.\n</parameter>\n</function>",
        r#"<tool_call>{"name": "make_film", "arguments": {"request": "Un {phare}."}}</tool_call>"#,
    ] {
        assert_eq!(
            appels_ecrits(texte, &outils(), ""),
            Some(vec![film("Un {phare}.")]),
            "{texte}"
        );
        assert_eq!(outil_nomme(texte, &outils()).as_deref(), Some("make_film"), "{texte}");
    }
    // Deux de suite : les deux, dans l'ordre. Ce que l'un d'eux contient n'est pas un appel.
    let deux =
        r#"[TOOL_CALLS]make_film[ARGS]{"request": "<function=make_film>"}[TOOL_CALLS]make_film[ARGS]{"request": "b"}"#;
    assert_eq!(
        appels_ecrits(deux, &outils(), ""),
        Some(vec![film("<function=make_film>"), film("b")])
    );
    // Coupé, abîmé, incomplet, un outil inconnu, ou un seul des deux illisible : aucun.
    for texte in [
        r#"[TOOL_CALLS]make_film[ARGS]{"request": "Un ph"#,
        r#"[TOOL_CALLS]make_film[ARGS]{request: "Un phare"}"#,
        r#"[TOOL_CALLS]make_film[ARGS]{}"#,
        r#"[TOOL_CALLS]make_movie[ARGS]{"request": "a"}"#,
        r#"[TOOL_CALLS]make_film[ARGS]{"request": "a"}[TOOL_CALLS]make_film[ARGS]{"requ"#,
    ] {
        assert_eq!(appels_ecrits(texte, &outils(), ""), None, "{texte}");
    }
    assert_eq!(outil_nomme("[TOOL_CALLS]make_movie[ARGS]{", &outils()), None);
    assert_eq!(suite_refusee("Failed to parse input at pos x: a"), None);
}

fn demande(texte: &str) -> Option<i64> {
    images_demandees(&[json!({"role": "user", "content": texte})])
}

#[test]
fn combien_d_images_un_message_demande() {
    for (texte, nombre) in [
        ("Fais trois variantes d’un logo de café", Some(3)),
        ("Trois versions de la prise 32, de nuit", Some(3)),
        ("Génère-moi cinq portraits différents d’une vieille femme", Some(5)),
        ("Fais 10 images de ce style", Some(10)),
        ("Deux autres images comme la prise 32", Some(2)),
        ("Fais une dizaine d'images de phares", Some(10)),
        ("Encore six belles petites illustrations", Some(6)),
        ("Fais 50 images de chats", Some(20)),
        ("Fais une image avec trois chats", None),
        ("Une pièce avec deux photos au mur", None),
        ("Une image de deux portraits encadrés", None),
        ("Modifie les 4 images", None),
        ("Anime mes trois images", None),
        ("Fais une vidéo à partir de ces 2 images", None),
        ("Fais une image en 4K", None),
        ("Fais 1 image", None),
        ("Une photo des années 70 : deux femmes", None),
    ] {
        assert_eq!(demande(texte), nombre, "{texte}");
    }
    let dit = |texte: &str| json!({"role": "user", "content": texte});
    assert_eq!(images_demandees(&[dit("Fais 3 images"), dit("Merci")]), None);
    assert_eq!(
        images_demandees(&[
            dit("Fais 3 images"),
            json!({"role": "user", "content": "Voici 4 images", "internal": true})
        ]),
        Some(3)
    );
    assert_eq!(images_demandees(&[]), None);
}

#[test]
fn le_nombre_d_images_demande_se_dit_avec_le_message_et_se_tient() {
    let demande = |mots: &str| images_demandees_dites(&[json!({"role": "user", "content": mots})]);
    let dit = demande("Fais trois variantes d’un logo de café").unwrap();
    assert!(
        dit.contains("Images demandées : 3") && dit.contains("la liste de 2 autres prompts"),
        "{dit}"
    );
    assert_eq!(demande("Fais une image d’un renard"), None);
    // Un appel qui en oublie est refusé, avec ce qu'il manque ; complet, ou sans nombre demandé, il passe.
    let refus = images_qui_manquent(r#"{"prompt":"A"}"#, Some(3)).unwrap().texte();
    assert!(
        refus.contains("3 images") && refus.contains(r#""series": ["…", "…"]"#),
        "{refus}"
    );
    assert!(images_qui_manquent(r#"{"prompt":"A","series":["B","C"]}"#, Some(3)).is_none());
    assert!(images_qui_manquent(r#"{"prompt":"A"}"#, None).is_none());
    // Une image de trop, la première redite dans la série, est retirée de l'appel.
    let trop = r#"{"prompt":"A","series":["A","B","C","D"]}"#;
    assert_eq!(
        sans_images_en_trop(trop, Some(3)),
        r#"{"prompt":"A","series":["B","C"]}"#
    );
    assert_eq!(
        sans_images_en_trop(r#"{"prompt":"A","series":["B"]}"#, Some(3)),
        r#"{"prompt":"A","series":["B"]}"#
    );
}

#[test]
fn une_source_du_mauvais_genre_est_refusee_avec_celui_qu_il_faut() {
    use axolithe_agent::catalogue::{Catalogue, OptionsRoute};
    let familles = Default::default();
    let catalogue = Catalogue {
        workflows: &[],
        familles: &familles,
    };
    let refus = |verbe: &str, role: &str, media: &str| {
        let source = json!({"resource": "a", "media": media}).as_object().unwrap().clone();
        let options = OptionsRoute {
            a_la_main: false,
            choisi: false,
            origines: &[],
            noms_des_loras: None,
        };
        catalogue
            .router(
                verbe,
                &serde_json::Map::new(),
                &vec![(role.to_string(), vec![source])],
                options,
            )
            .err()
            .unwrap()
            .to_string()
    };
    assert!(
        refus("interpolate", "source", "image")
            .contains("interpolate attend une vidéo pour source, et c’est une image.")
    );
    assert!(refus("create_image", "source", "video").contains("attend une image pour source, et c’est une vidéo."));
    assert!(!refus("interpolate", "source", "video").contains("attend une"));
}

/// Un modèle local a toujours les trois outils des prises quand son projet en a ; sinon, ils viennent quand le message
/// s'y prête. Dans les deux cas, ils ne servent qu'à ce moment-là.
#[test]
fn les_outils_des_prises_ne_servent_que_quand_le_message_s_y_prete() {
    use axolithe_agent::avis::{demande_d_avis, outil_avis};
    use axolithe_agent::remarques::{demande_sur_prises, outils_des_prises};
    let message = |mots: &str| [json!({"role": "user", "content": mots})];
    let remarques = r#"{"items":[{"take":5,"understood":"plus claire"}]}"#;
    let choix = r#"{"question":"Laquelle garder ?","takes":[5,6]}"#;
    let prises = [json!({"take": 5, "id": "a", "index": 0, "conversationId": "c"})];
    for (mots, nommees, avis) in [
        ("Bonjour", 0, false),
        ("J’adore la prise 5", 0, false),
        ("[Prise 5] Plus claire", 1, false),
        ("[Prise 5] Plus claire. [Prise 6] Plus sombre.", 2, false),
        ("Mets la prise 5 en favori", 0, true),
    ] {
        let message = message(mots);
        assert_eq!(outils_des_prises(&message, false, true).len(), 2, "{mots}");
        assert!(outil_avis(&message, false, true).is_some(), "{mots}");
        for capable in [false, true] {
            assert_eq!(outils_des_prises(&message, capable, false).len(), nommees, "{mots}");
            assert_eq!(outil_avis(&message, capable, false).is_some(), avis, "{mots}");
        }
        let passe = |nom: &str, arguments: &str| demande_sur_prises(nom, Some(arguments), &message).unwrap().is_ok();
        assert_eq!(passe("confirm_remarks", remarques), nommees >= 2, "{mots}");
        assert_eq!(passe("ask_between", choix), nommees >= 1, "{mots}");
        let pose = demande_d_avis(r#"{"takes":[5],"mark":"favorite"}"#, &message, &prises, &[]);
        assert_eq!(pose.is_ok(), avis, "{mots}");
    }
}

#[test]
fn une_prise_nommee_que_le_projet_n_a_pas_se_dit_avec_le_message() {
    let prises = [json!({"take": 1}), json!({"take": 2, "trashed": true})];
    let dit = |mots: &str| {
        axolithe_agent::prises::nommees_absentes(&[json!({"role": "user", "content": mots})], &prises)
            .unwrap_or_default()
    };
    assert_eq!(dit("Anime la prise 1"), "");
    assert_eq!(dit("Anime la prise 2"), "", "à la corbeille, elle est encore là");
    assert_eq!(dit("Fais 7 images"), "");
    assert_eq!(dit("Anime la prise 7"), "La prise 7 n’existe pas dans ce projet.");
    assert_eq!(
        dit("Compare les prises 1, 7 et 9"),
        "Les prises 7 et 9 n’existent pas dans ce projet."
    );
}
