//! Les essais des fonctions pures de l'ancien code, repris : tests/refused-call.mjs, tests/images-asked.mjs.

#![allow(clippy::unwrap_used, reason = "des essais : un échec fait tomber l'essai")]

use moodix_agent::appel_refuse::appel_refuse;
use moodix_agent::images::{avec_images_demandees, images_demandees, sans_images_en_trop};
use serde_json::{Value, json};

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
fn l_outil_d_image_tient_le_nombre_demande() {
    let outil = || json!({"function": {"name": "create_image", "parameters": {"properties": {"series": {"type": "array", "minItems": 1, "maxItems": 19}}, "required": ["prompt"]}}});
    let mut outils = vec![outil()];
    avec_images_demandees(&mut outils, Some(3));
    let serie = &outils[0]["function"]["parameters"]["properties"]["series"];
    assert_eq!(
        (serie["minItems"].clone(), serie["maxItems"].clone()),
        (json!(2), json!(2))
    );
    assert_eq!(
        outils[0]["function"]["parameters"]["required"],
        json!(["prompt", "series"])
    );
    assert!(
        serie["description"]
            .as_str()
            .unwrap()
            .contains("asks for 3 images: prompt is the first, series the 2 others")
    );
    let mut inchanges = vec![outil()];
    avec_images_demandees(&mut inchanges, None);
    assert_eq!(inchanges, vec![outil()]);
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
