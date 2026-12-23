//! Les essais de tests/montage-arrange.mjs qui portent sur `readArrangement` ; ceux de `withArrangement` (le plan
//! posé sur la bobine) restent avec la page.

use super::*;

const ILLISIBLE: &str = "Moodix AI n’a pas rendu de plan lisible.";

fn contrat() -> Value {
    json!({
        "say": "J’ai ajouté trois prises.",
        "fill": [{ "block": 4, "text": "Ce qui se passe dans cette prise." }],
        "add": [
            { "text": "Ce qui se passe.", "seconds": 4, "link": "cut", "start": "prise 3", "end": null },
            { "text": "Ce qui se passe ensuite.", "seconds": 5, "link": "suite", "start": null, "end": "prise 12" },
            { "take": "prise 9", "seconds": 3 },
        ],
    })
}

fn lu_attendu() -> Value {
    json!({
        "say": "J’ai ajouté trois prises.",
        "fill": [{ "block": 4, "text": "Ce qui se passe dans cette prise." }],
        "add": [
            { "text": "Ce qui se passe.", "seconds": 4, "link": "cut", "start": 3, "end": null },
            { "text": "Ce qui se passe ensuite.", "seconds": 5, "link": "suite", "start": null, "end": 12 },
            { "take": 9, "seconds": 3 },
        ],
    })
}

fn lire_texte(texte: &str) -> Result<Lu, Probleme> {
    lire(&json!(texte))
}

fn a_creer(texte: &str, secondes: Value) -> Value {
    json!({ "text": texte, "seconds": secondes, "link": "cut", "start": null, "end": null })
}

#[test]
fn chaque_motif_se_compile() {
    for motif in [gabarit(), secondes_dites(), nu(), nomme(), bloc_dit()] {
        assert!(!motif.as_str().is_empty());
    }
}

#[test]
fn le_plan_du_contrat_est_lu_tel_qu_il_est_ecrit_les_prises_par_leur_numero() {
    let json = contrat().to_string();
    assert_eq!(
        lire_texte(&json).unwrap(),
        Lu {
            plan: lu_attendu(),
            problemes: vec![],
            dit: Default::default(),
        }
    );
    let large = serde_json::to_string_pretty(&contrat()).unwrap();
    assert_eq!(lire_texte(&large).unwrap().plan, lu_attendu());
}

#[test]
fn le_plan_se_trouve_seul_dans_un_bloc_ou_parmi_des_phrases() {
    let json = contrat().to_string();
    for reponse in [
        format!("Voici le plan :\n```json\n{json}\n```\nBonne création !"),
        format!("```\n{json}\n```"),
        format!("D’accord. {json} Voilà ce que je propose."),
        format!("Je propose {{trois plans}} : {json}"),
        format!("{{\"note\": 1}} puis {json}"),
        json!({ "plan": contrat() }).to_string(),
        format!(
            "{json}\n{}",
            json!({ "say": "Un autre.", "add": [{ "text": "Autre chose." }] })
        ),
    ] {
        assert_eq!(lire_texte(&reponse).unwrap().plan, lu_attendu(), "{reponse}");
    }
    let accolades = lire_texte(
        r#"Plan : {"say": "Il dessine {une étoile} et \"}\".", "add": [{"text": "Un rond } {", "seconds": 2}]} Fin."#,
    )
    .unwrap();
    assert_eq!(
        accolades.plan,
        json!({ "say": "Il dessine {une étoile} et \"}\".", "fill": [], "add": [a_creer("Un rond } {", json!(2))] })
    );
    let virgules = lire_texte(r#"{"say": "Ok", "add": [{"text": "La mer, au loin.", "seconds": 3,},],}"#).unwrap();
    assert_eq!(
        virgules.plan,
        json!({ "say": "Ok", "fill": [], "add": [a_creer("La mer, au loin.", json!(3))] })
    );
}

#[test]
fn les_secondes_se_lisent_en_nombre_en_4_s_ou_4_5() {
    let secondes_de = |valeur: Value| {
        let mut ajout = json!({ "text": "La mer." });
        ajout["seconds"] = valeur;
        lire(&json!(json!({ "add": [ajout] }).to_string())).unwrap().plan["add"][0]["seconds"].clone()
    };
    let lues: Vec<Value> = [
        json!(4),
        json!(4.5),
        json!("4"),
        json!("4 s"),
        json!("4,5"),
        json!("4.5s"),
        json!("5 secondes"),
        json!(" 6 sec "),
        json!(90),
        json!(-3),
    ]
    .into_iter()
    .map(secondes_de)
    .collect();
    assert_eq!(
        lues,
        [
            json!(4),
            json!(4.5),
            json!(4),
            json!(4),
            json!(4.5),
            json!(4.5),
            json!(5),
            json!(6),
            json!(90),
            json!(-3)
        ]
    );
    for valeur in [
        Value::Null,
        json!(""),
        json!("environ 4 s"),
        json!("quatre"),
        json!("4 min"),
        json!(true),
        json!([4]),
        json!("ſec 4"),
    ] {
        assert_eq!(secondes_de(valeur.clone()), Value::Null, "{valeur}");
    }
    assert_eq!(
        secondes_de(json!("4 ſ")),
        Value::Null,
        "« ſ » n'est pas un « s » pour JavaScript"
    );
    assert_eq!(
        lire_texte(r#"{"add": [{"take": "prise 1", "seconds": "2,5 s"}]}"#)
            .unwrap()
            .plan["add"],
        json!([{ "take": 1, "seconds": 2.5 }])
    );
}

#[test]
fn une_suite_se_dit_suite_continuation_ou_continue() {
    let lien_de = |valeur: Value| {
        lire(&json!(
            json!({ "add": [{ "text": "La mer.", "link": valeur }] }).to_string()
        ))
        .unwrap()
        .plan["add"][0]["link"]
            .clone()
    };
    for valeur in [
        json!("suite"),
        json!("Suite"),
        json!("continuation"),
        json!(" CONTINUE "),
    ] {
        assert_eq!(lien_de(valeur), "suite");
    }
    for valeur in [
        json!("cut"),
        json!("coupe"),
        json!("new"),
        Value::Null,
        json!("fondu"),
        json!(true),
    ] {
        assert_eq!(lien_de(valeur), "cut");
    }
}

#[test]
fn une_prise_se_nomme_prise_3_take_3_ou_3_ce_qui_ne_se_lit_pas_est_dit() {
    let lu = |cote: &str, valeur: Value| {
        let mut ajout = json!({ "text": "La mer." });
        ajout[cote] = valeur;
        lire(&json!(json!({ "add": [ajout] }).to_string())).unwrap()
    };
    for nom in [
        json!("prise 3"),
        json!("Prise 3"),
        json!("take 3"),
        json!("#3"),
        json!(3),
        json!("PRISE #3"),
        json!(" prise n°3 "),
        json!(3.0),
        json!("prise3"),
        json!("image prise 3"),
        json!("video prise 3"),
        json!("vidéo prise 3"),
        json!("la prise 3"),
        json!("the image prise 3"),
        json!("Image Take 3"),
        json!("TA\u{212A}E 3"),
    ] {
        for cote in ["start", "end"] {
            let lu = lu(cote, nom.clone());
            assert_eq!(
                (lu.plan["add"][0][cote].clone(), lu.problemes),
                (json!(3), vec![]),
                "{cote} {nom}"
            );
        }
    }
    for nom in [
        Value::Null,
        json!(""),
        json!("none"),
        json!("aucune"),
        json!("Aucune"),
        json!("  "),
    ] {
        for cote in ["start", "end"] {
            let lu = lu(cote, nom.clone());
            assert_eq!(
                (lu.plan["add"][0][cote].clone(), lu.problemes),
                (Value::Null, vec![]),
                "{cote} {nom}"
            );
        }
    }
    for (nom, montre) in [
        (json!("ref2"), "« ref2 »"),
        (json!("la fusée"), "« la fusée »"),
        (json!("image 3"), "« image 3 »"),
        (json!("surprise 3"), "« surprise 3 »"),
        (json!("prise 3 de la fusée"), "« prise 3 de la fusée »"),
        (json!(3.5), "« 3.5 »"),
        (json!(-1), "« -1 »"),
        (json!({}), "« {} »"),
        (json!("prise ٣"), "« prise ٣ »"),
    ] {
        let debut = lu("start", nom.clone());
        assert_eq!(
            debut.plan,
            json!({ "say": "", "fill": [], "add": [a_creer("La mer.", Value::Null)] })
        );
        assert_eq!(
            debut.problemes,
            [format!(
                "Le 1er ajout du plan a une image de début illisible ({montre}) : elle est laissée de côté."
            )]
        );
        assert_eq!(
            lu("end", nom).problemes,
            [format!(
                "Le 1er ajout du plan a une image de fin illisible ({montre}) : elle est laissée de côté."
            )]
        );
    }
    for nom in [
        json!("prise 9"),
        json!("Take 9"),
        json!("#9"),
        json!(9),
        json!("video prise 9"),
        json!("image prise 9"),
    ] {
        let plan = lire(&json!(json!({ "add": [{ "take": nom }] }).to_string()))
            .unwrap()
            .plan;
        assert_eq!(plan["add"], json!([{ "take": 9, "seconds": null }]));
    }
}

#[test]
fn les_textes_sont_coupes_a_leurs_limites_les_champs_inconnus_laisses_de_cote() {
    let long = "a".repeat(700);
    let lu = lire(&json!(json!({
        "say": format!("  {}", "b".repeat(500)),
        "mood": "calme",
        "add": [{ "text": long, "seconds": 2, "link": "cut", "camera": "drone" }, { "text": "  La mer.  ", "start": "prise 1" }],
        "fill": [{ "block": 1, "text": long, "color": "rouge" }],
    })
    .to_string()))
    .unwrap();
    assert_eq!(lu.plan["say"], "b".repeat(PLAN_DIT));
    assert_eq!(lu.plan["add"][0]["text"], "a".repeat(PLAN_TEXTE));
    assert_eq!(lu.plan["fill"][0]["text"], "a".repeat(PLAN_TEXTE));
    let cles = |valeur: &Value| valeur.as_object().unwrap().keys().cloned().collect::<Vec<_>>();
    assert_eq!(cles(&lu.plan), ["say", "fill", "add"]);
    assert_eq!(cles(&lu.plan["add"][0]), ["text", "seconds", "link", "start", "end"]);
    assert_eq!(cles(&lu.plan["fill"][0]), ["block", "text"]);
    assert_eq!(
        lu.plan["add"][1],
        json!({ "text": "La mer.", "seconds": null, "link": "cut", "start": 1, "end": null })
    );
    assert!(lu.problemes.is_empty());
}

#[test]
fn ce_qui_est_laisse_de_cote_est_dit_element_par_element() {
    let lu = lire(&json!(json!({
        "say": "Voilà.",
        "fill": [
            { "block": "quatre", "text": "x" },
            { "block": 4.5, "text": "x" },
            { "text": "x" },
            { "block": "2", "text": "  " },
            "bloc 3",
            { "block": "bloc 3", "text": "Il pleut." },
            { "block": "#5", "text": "Il neige." },
            { "block": 6.0, "text": "Il vente." },
        ],
        "add": [{ "seconds": 4 }, "prise 3", { "take": "la fusée" }, { "take": "la fusée", "text": "Une fusée décolle." }, { "take": "prise 9", "text": "Ignoré." }, null],
    })
    .to_string()))
    .unwrap();
    assert_eq!(
        lu.plan,
        json!({
            "say": "Voilà.",
            "fill": [{ "block": 3, "text": "Il pleut." }, { "block": 5, "text": "Il neige." }, { "block": 6, "text": "Il vente." }],
            "add": [a_creer("Une fusée décolle.", Value::Null), { "take": 9, "seconds": null }],
        })
    );
    assert_eq!(
        lu.problemes,
        [
            "Le 1er texte du plan ne dit pas quel bloc il écrit (« quatre ») : il est laissé de côté.",
            "Le 2e texte du plan ne dit pas quel bloc il écrit (« 4.5 ») : il est laissé de côté.",
            "Le 3e texte du plan ne dit pas quel bloc il écrit : il est laissé de côté.",
            "Le 4e texte du plan (bloc 2) est vide : il est laissé de côté.",
            "Le 5e texte du plan n’est pas le texte d’un bloc : il est laissé de côté.",
            "Le 1er ajout du plan n’a ni texte ni prise : il est laissé de côté.",
            "Le 2e ajout du plan n’est ni une prise à créer ni une prise du projet : il est laissé de côté.",
            "Le 3e ajout du plan nomme une prise illisible (« la fusée ») : elle est laissée de côté.",
            "Le 4e ajout du plan nomme une prise illisible (« la fusée ») : elle est laissée de côté.",
            "Le 6e ajout du plan n’est ni une prise à créer ni une prise du projet : il est laissé de côté.",
        ]
    );
    assert_eq!(
        lire_texte(r#"{"add": {"text": "La mer."}}"#).unwrap().plan["add"],
        json!([a_creer("La mer.", Value::Null)])
    );
    assert_eq!(
        lire_texte(r#"{"say": "Ok", "add": "prise 3", "fill": 4}"#).unwrap(),
        Lu {
            plan: json!({ "say": "Ok", "fill": [], "add": [] }),
            problemes: vec![
                "Les textes à écrire du plan ne sont pas une liste : ils sont laissés de côté.".into(),
                "Les prises à ajouter du plan ne sont pas une liste : elles sont laissées de côté.".into(),
            ],
            dit: Default::default(),
        }
    );
}

#[test]
fn un_texte_recopie_de_la_forme_du_plan_n_est_pas_un_texte() {
    for points in ["...", "…", ". . .", " … ", "....", ". … .", "\n...\n"] {
        let vide = json!({ "say": points, "fill": [], "add": [] }).to_string();
        assert_eq!(lire_texte(&vide).unwrap_err().texte(), ILLISIBLE, "{points}");
        let lu = lire(&json!(json!({
            "say": points,
            "fill": [{ "block": 1, "text": points }, { "block": 2, "text": "Il pleut." }],
            "add": [{ "text": points, "seconds": 5, "link": "cut", "start": null, "end": null }, { "text": "La mer." }],
        })
        .to_string()))
        .unwrap();
        assert_eq!(
            lu.plan,
            json!({ "say": "", "fill": [{ "block": 2, "text": "Il pleut." }], "add": [a_creer("La mer.", Value::Null)] })
        );
        assert_eq!(
            lu.problemes,
            [
                "Le 1er texte du plan (bloc 1) est vide : il est laissé de côté.",
                "Le 1er ajout du plan n’a ni texte ni prise : il est laissé de côté."
            ]
        );
    }
    assert_eq!(
        lire_texte(r#"{"say": "Voilà...", "add": [{"text": "Il attend…"}]}"#)
            .unwrap()
            .plan,
        json!({ "say": "Voilà...", "fill": [], "add": [a_creer("Il attend…", Value::Null)] })
    );
}

#[test]
fn un_plan_qui_ne_fait_que_dire_est_lu() {
    assert_eq!(
        lire_texte(r#"{ "say": "Je ne trouve pas la prise 42.", "add": [], "fill": [] }"#).unwrap(),
        Lu {
            plan: json!({ "say": "Je ne trouve pas la prise 42.", "fill": [], "add": [] }),
            problemes: vec![],
            dit: Default::default(),
        }
    );
    assert_eq!(
        lire_texte(r#"Bien sûr. {"say": "Rien à faire ici."}"#).unwrap().plan,
        json!({ "say": "Rien à faire ici.", "fill": [], "add": [] })
    );
}

#[test]
fn une_reponse_sans_plan_est_refusee() {
    for reponse in [
        "",
        "Je ne peux pas faire ça.",
        "```json\n```",
        r#"{"say": "Je pose la première"#,
        "[1, 2, 3]",
        "{}",
        r#"{"answer": "oui"}"#,
        r#"{"say": "  ", "add": [], "fill": []}"#,
        r#"{"add": [{}], "fill": [{"block": "x"}]}"#,
        r#"{"say": 4, "add": "prise 3"}"#,
        r#"{ say: "non" }"#,
    ] {
        assert_eq!(lire_texte(reponse).unwrap_err().texte(), ILLISIBLE, "{reponse}");
    }
    for donne in [Value::Null, json!(42), json!({ "say": "Un objet, pas un texte." })] {
        assert_eq!(lire(&donne).unwrap_err().texte(), ILLISIBLE);
    }
    assert_eq!((PLAN_AJOUTS, PLAN_TEXTES, PLAN_DIT, PLAN_TEXTE), (24, 24, 400, 600));
}
