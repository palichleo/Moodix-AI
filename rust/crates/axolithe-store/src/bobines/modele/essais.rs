//! tests/montages.mjs (ce qui vérifie une bobine) et tests/montage-model.mjs (ses tailles, ses instants).

use super::*;

const C: &str = "11111111-1111-4111-8111-111111111111";
const MAINTENANT: &str = "2026-11-20T03:00:00.000Z";

fn id(n: u32) -> String {
    format!("{n:08}-0000-4000-8000-000000000000")
}

fn prise(n: u32) -> Value {
    json!({ "conversationId": C, "runId": id(n), "output": 0 })
}

/// La bobine des essais : deux vidéos, une image, une musique.
fn film() -> Map<String, Value> {
    let mut bobine = nouvelle("Le pêcheur à l’aube", "16:9", &id(900), MAINTENANT).unwrap();
    bobine.insert(
        "plans".into(),
        json!([
            { "id": id(1), "source": prise(12), "kind": "video", "from": 0, "to": 5 },
            { "id": id(2), "source": prise(14), "kind": "video", "from": 1, "to": 4, "frame": "fill", "volume": 0.5 },
            { "id": id(3), "source": prise(9), "kind": "image", "to": 2 },
        ]),
    );
    bobine.insert(
        "sounds".into(),
        json!([{ "id": id(4), "source": prise(16), "track": "music", "at": 0, "from": 0, "to": 30, "volume": 0.4 }]),
    );
    bobine
}

fn avec(changes: Value) -> Value {
    let mut bobine = film();
    for (cle, valeur) in changes.as_object().unwrap() {
        bobine.insert(cle.clone(), valeur.clone());
    }
    Value::Object(bobine)
}

fn gardee(entree: &Value) -> Map<String, Value> {
    verifier(entree, MAINTENANT).unwrap()
}

fn refus(entree: &Value) -> String {
    verifier(entree, MAINTENANT).unwrap_err().texte()
}

#[test]
fn une_nouvelle_bobine_est_vide_a_la_taille_habituelle_de_son_format() {
    let neuve = nouvelle("Sans titre", "16:9", &id(1), MAINTENANT).unwrap();
    assert_eq!(
        Value::Object(neuve.clone()),
        json!({
            "schemaVersion": 1, "id": id(1), "name": "Sans titre", "format": "16:9", "width": 1344, "height": 768,
            "fps": 24, "plans": [], "sounds": [], "createdAt": MAINTENANT, "updatedAt": MAINTENANT,
        })
    );
    for (format, largeur, hauteur) in [("9:16", 768, 1344), ("1:1", 1024, 1024)] {
        assert_eq!(taille_habituelle(format), Some(Taille { largeur, hauteur }));
    }
    let largeurs: Vec<i64> = tailles("16:9").iter().map(|taille| taille.largeur).collect();
    assert_eq!(largeurs, [512, 768, 1024, 1344, 1600, 1920]);
    assert!(tailles("7:5").is_empty());
    assert_eq!(
        nouvelle("X", "7:5", &id(1), MAINTENANT).unwrap_err().texte(),
        "Format de bobine inconnu."
    );
}

#[test]
fn une_bobine_est_gardee_comme_elle_est_dite_rien_d_autre_n_est_emporte() {
    let mut entree = film();
    entree.insert("extra".into(), json!("x"));
    let plans: Vec<Value> = entree["plans"]
        .as_array()
        .unwrap()
        .iter()
        .map(|plan| {
            let mut plan = plan.as_object().unwrap().clone();
            plan.insert("note".into(), json!("x"));
            Value::Object(plan)
        })
        .collect();
    entree.insert("plans".into(), Value::Array(plans));
    let bobine = gardee(&Value::Object(entree));
    assert!(!bobine.contains_key("extra"));
    let plans = bobine["plans"].as_array().unwrap();
    // Sans instants (un fichier d'avant), chacun reçoit le sien, bout à bout.
    assert_eq!(
        plans[0],
        json!({ "id": id(1), "at": 0, "source": prise(12), "kind": "video", "from": 0, "to": 5, "frame": "fit", "volume": 1 })
    );
    assert_eq!(
        plans[1],
        json!({ "id": id(2), "at": 5, "source": prise(14), "kind": "video", "from": 1, "to": 4, "frame": "fill", "volume": 0.5 })
    );
    // Une image commence à 0 et n'a pas de son à elle.
    assert_eq!(
        plans[2],
        json!({ "id": id(3), "at": 8, "source": prise(9), "kind": "image", "from": 0, "to": 2, "frame": "fit" })
    );
    let comme_valeur = Value::Object(bobine.clone());
    assert_eq!(secondes_du_film(&comme_valeur), 10.0);
    // Avec eux, chacun où il est dit, un trou entre deux ; un sur le plan d'avant va après lui.
    let troue: Vec<Value> = film()["plans"]
        .as_array()
        .unwrap()
        .iter()
        .zip([0.0, 7.0, 8.2])
        .map(|(plan, a)| {
            let mut plan = plan.as_object().unwrap().clone();
            plan.insert("at".into(), json!(a));
            Value::Object(plan)
        })
        .collect();
    let troue = Value::Object(gardee(&avec(json!({ "plans": troue }))));
    let debuts: Vec<&Value> = troue["plans"]
        .as_array()
        .unwrap()
        .iter()
        .map(|plan| &plan["at"])
        .collect();
    assert_eq!(
        (debuts, secondes_du_film(&troue)),
        (vec![&json!(0), &json!(7), &json!(10)], 12.0)
    );
    // Un plan à créer garde la marque d'une suite ; autre chose que oui ou non est refusé.
    let a_creer = json!({ "id": id(6), "at": 12, "kind": "video", "todo": { "prompt": "Il se lève.", "suite": true }, "from": 0, "to": 2, "frame": "fit", "volume": 1 });
    let mut plans = film()["plans"].as_array().unwrap().clone();
    plans.push(a_creer.clone());
    assert_eq!(gardee(&avec(json!({ "plans": plans })))["plans"][3], a_creer);
    let mut sans_suite = a_creer.clone();
    sans_suite["todo"] = json!({ "prompt": "", "suite": false });
    assert_eq!(
        gardee(&avec(json!({ "plans": [sans_suite] })))["plans"][0]["todo"],
        json!({ "prompt": "" })
    );
    let mut mauvaise_suite = a_creer.clone();
    mauvaise_suite["todo"] = json!({ "prompt": "", "suite": "oui" });
    assert_eq!(
        refus(&avec(json!({ "plans": [mauvaise_suite] }))),
        "Prise 1 : suite invalide."
    );
    // Le modèle choisi dans sa carte, la famille de son workflow ; rien d'autre.
    let mut choisie = a_creer.clone();
    choisie["todo"] = json!({ "prompt": "Il se lève.", "suite": true, "model": "minimax_h3" });
    assert_eq!(
        gardee(&avec(json!({ "plans": [choisie.clone()] })))["plans"][0],
        choisie
    );
    for modele in [
        json!(""),
        json!("MiniMax"),
        json!("a/b"),
        json!(3),
        json!("x".repeat(41)),
    ] {
        let mut mauvais = a_creer.clone();
        mauvais["todo"] = json!({ "prompt": "", "model": modele });
        assert_eq!(
            refus(&avec(json!({ "plans": [mauvais] }))),
            "Prise 1 : modèle de la prise à créer invalide."
        );
    }
    // Ses sujets, des images du projet : neuf au plus ; une liste vide n'est pas gardée.
    let mut sujets = a_creer.clone();
    sujets["todo"] = json!({ "prompt": "Il se lève.", "model": "minimax_h3", "subjects": [prise(5), prise(6)] });
    assert_eq!(
        gardee(&avec(json!({ "plans": [sujets.clone()] })))["plans"][0]["todo"],
        sujets["todo"]
    );
    let mut vide = a_creer.clone();
    vide["todo"] = json!({ "prompt": "", "subjects": [] });
    assert_eq!(
        gardee(&avec(json!({ "plans": [vide] })))["plans"][0]["todo"],
        json!({ "prompt": "" })
    );
    let dix: Vec<Value> = (0..10).map(|n| prise(20 + n)).collect();
    for mauvais in [prise(5), Value::Array(dix)] {
        let mut trop = a_creer.clone();
        trop["todo"] = json!({ "prompt": "", "subjects": mauvais });
        assert_eq!(
            refus(&avec(json!({ "plans": [trop] }))),
            "Prise 1 : sujets de la prise à créer invalides (9 au plus)."
        );
    }
    let mut sujet_faux = a_creer.clone();
    sujet_faux["todo"] = json!({ "prompt": "", "subjects": [{ "runId": "x" }] });
    assert_eq!(
        refus(&avec(json!({ "plans": [sujet_faux] }))),
        "Prise 1, sujet : prise invalide."
    );
    // Ce que la page calcule en tirant est arrondi au millième.
    let tire = gardee(&avec(
        json!({ "plans": [{ "id": id(1), "source": prise(1), "kind": "video", "from": 0.1 + 0.2, "to": 1.3004 }] }),
    ));
    assert_eq!(
        (tire["plans"][0]["from"].clone(), tire["plans"][0]["to"].clone()),
        (json!(0.3), json!(1.3))
    );
    assert_eq!(secondes_du_film(&Value::Object(tire)), 1.0);
}

#[test]
fn une_prise_ou_un_son_ramene_a_un_dixieme_de_seconde_est_garde() {
    for (de, jusqu_a) in [(0.983, 1.083), (7.65, 7.75), (11.271, 11.371)] {
        let bobine = gardee(&avec(json!({
            "plans": [{ "id": id(1), "source": prise(1), "kind": "video", "from": de, "to": jusqu_a }],
            "sounds": [{ "id": id(4), "source": prise(16), "track": "effects", "at": 0, "from": de, "to": jusqu_a, "volume": 1 }],
        })));
        assert_eq!(bobine["plans"][0]["from"], json!(de));
        assert_eq!(bobine["sounds"][0]["to"], json!(jusqu_a));
    }
    let court =
        avec(json!({ "plans": [{ "id": id(1), "source": prise(1), "kind": "video", "from": 7.65, "to": 7.749 }] }));
    assert!(refus(&court).starts_with("Prise 1 : sa durée"));
    let mut son = film()["sounds"][0].clone();
    son["from"] = json!(7.65);
    son["to"] = json!(7.749);
    assert_eq!(refus(&avec(json!({ "sounds": [son] }))), "Son 1 : trop court.");
}

#[test]
fn ce_qui_ne_peut_pas_etre_une_bobine_est_refuse_dans_les_mots_de_l_utilisateur() {
    let plan = film()["plans"][0].clone();
    let son = film()["sounds"][0].clone();
    let change = |base: &Value, cle: &str, valeur: Value| {
        let mut copie = base.clone();
        copie[cle] = valeur;
        copie
    };
    let deux_fois = change(&film()["plans"][1].clone(), "id", plan["id"].clone());
    let trop: Vec<Value> = (0..=PLANS_MAX as u32)
        .map(|n| change(&plan, "id", json!(id(n + 1))))
        .collect();
    let cas = [
        (
            json!({ "name": "  " }),
            "Le nom de la bobine doit contenir entre 1 et 80 caractères.",
        ),
        (
            json!({ "name": "x".repeat(81) }),
            "Le nom de la bobine doit contenir entre 1 et 80 caractères.",
        ),
        (json!({ "format": "7:5" }), "Format de bobine inconnu."),
        (
            json!({ "width": 1000 }),
            "Cette taille n’est pas une taille du format 16:9.",
        ),
        (json!({ "fps": 16 }), "Cadence de bobine invalide."),
        (json!({ "schemaVersion": 2 }), "Version de bobine inconnue."),
        (
            json!({ "plans": [change(&plan, "to", json!(0.05))] }),
            "Prise 1 : sa durée va de 0.1 à 600 secondes.",
        ),
        (
            json!({ "plans": [change(&change(&plan, "from", json!(3)), "to", json!(2))] }),
            "Prise 1 : sa durée va de 0.1 à 600 secondes.",
        ),
        (
            json!({ "plans": [change(&plan, "kind", json!("audio"))] }),
            "Prise 1 : ni vidéo ni image.",
        ),
        (
            json!({ "plans": [change(&change(&change(&plan, "kind", json!("image")), "from", json!(1)), "to", json!(3))] }),
            "Prise 1 : une image commence à 0.",
        ),
        (
            json!({ "plans": [change(&plan, "frame", json!("stretch"))] }),
            "Prise 1 : cadre invalide.",
        ),
        (
            json!({ "plans": [change(&plan, "volume", json!(3))] }),
            "Prise 1 : volume invalide.",
        ),
        (
            json!({ "plans": [change(&plan, "source", json!({ "conversationId": C, "runId": "../x" }))] }),
            "Prise 1 : prise invalide.",
        ),
        (
            json!({ "plans": [change(&plan, "at", json!(-1))] }),
            "Prise 1 : durée invalide.",
        ),
        (
            json!({ "plans": [change(&plan, "at", json!("5"))] }),
            "Prise 1 : durée invalide.",
        ),
        (
            json!({ "plans": [plan.clone(), deux_fois] }),
            "Deux éléments de la bobine ont le même identifiant.",
        ),
        (json!({ "plans": trop }), "Une bobine compte au plus 200 prises."),
        (
            json!({ "sounds": [change(&son, "track", json!("voice"))] }),
            "Son 1 : piste inconnue.",
        ),
        (
            json!({ "sounds": [change(&son, "at", json!(-1))] }),
            "Son 1 : durée invalide.",
        ),
        (
            json!({ "sounds": [change(&son, "to", json!(0))] }),
            "Son 1 : trop court.",
        ),
        (
            json!({ "sounds": [change(&son, "source", json!({ "file": "x.wav" }))] }),
            "Son 1 : son importé invalide.",
        ),
    ];
    for (changes, dit) in cas {
        assert_eq!(refus(&avec(changes.clone())), dit, "{changes}");
    }
    for mauvaise in [json!(null), json!([]), json!("x")] {
        assert_eq!(refus(&mauvaise), "Bobine invalide.");
    }
    // Un son apporté de l'ordinateur : son fichier seul.
    let importe = change(&son, "source", json!({ "file": format!("{}.wav", id(7)), "autre": 1 }));
    assert_eq!(
        gardee(&avec(json!({ "sounds": [importe] })))["sounds"][0]["source"],
        json!({ "file": format!("{}.wav", id(7)) })
    );
}

#[test]
fn une_prise_et_un_son_vont_aussi_loin_qu_une_bobine_peut_aller() {
    let loin = 199.0 * 600.0;
    let plan = json!({ "id": id(1), "source": prise(1), "kind": "video", "from": 0, "to": 600, "at": loin });
    let mut son = film()["sounds"][0].clone();
    son["at"] = json!(loin);
    let bobine = gardee(&avec(json!({ "plans": [plan.clone()], "sounds": [son.clone()] })));
    assert_eq!(
        (bobine["plans"][0]["at"].clone(), bobine["sounds"][0]["at"].clone()),
        (json!(119_400), json!(119_400))
    );
    let au_dela = 200.0 * 600.0 + 1.0;
    let mut plan_loin = plan;
    plan_loin["at"] = json!(au_dela);
    assert_eq!(
        refus(&avec(json!({ "plans": [plan_loin] }))),
        "Prise 1 : durée invalide."
    );
    son["at"] = json!(au_dela);
    assert_eq!(refus(&avec(json!({ "sounds": [son] }))), "Son 1 : durée invalide.");
}

#[test]
fn une_bobine_d_avant_les_instants_est_lue_bout_a_bout_ses_suites_dites() {
    let a_creer = |n: u32, secondes: f64, plus: Value| {
        let mut plan = json!({ "id": id(n), "kind": "video", "todo": { "prompt": "" }, "from": 0, "to": nombre(secondes), "frame": "fit", "volume": 1 });
        for (cle, valeur) in plus.as_object().unwrap() {
            plan[cle] = valeur.clone();
        }
        plan
    };
    let video =
        json!({ "id": id(11), "source": prise(1), "kind": "video", "from": 0, "to": 5, "frame": "fit", "volume": 1 });
    let image = json!({ "id": id(12), "source": prise(2), "kind": "image", "from": 0, "to": 3, "frame": "fit" });
    let ancienne = vec![
        video,
        a_creer(13, 2.0, json!({})),
        a_creer(14, 2.0, json!({})),
        image,
        a_creer(15, 2.0, json!({})),
        a_creer(16, 2.0, json!({ "photos": { "start": prise(2) } })),
    ];
    let lue = places(&ancienne);
    let debuts: Vec<f64> = lue.iter().map(|plan| plan["at"].as_f64().unwrap()).collect();
    assert_eq!(debuts, [0.0, 5.0, 7.0, 9.0, 12.0, 14.0]);
    let suites: Vec<Value> = lue.iter().map(|plan| plan["todo"]["suite"].clone()).collect();
    assert_eq!(
        suites,
        [
            Value::Null,
            json!(true),
            json!(true),
            Value::Null,
            Value::Null,
            Value::Null
        ]
    );
    // Le serveur la lit pareil ; relue, elle ne change plus ; aucune prise n'est perdue.
    let gardee = gardee(&avec(json!({ "plans": ancienne })));
    assert_eq!(gardee["plans"].as_array().unwrap(), &lue);
    assert_eq!(places(&lue), lue);
    assert!(places(&[]).is_empty());
}

#[test]
fn la_version_des_archives_illisible_est_laissee_la_bobine_reste() {
    let mut entree = film();
    let mut archivee = contenu(&film());
    archivee.insert("at".into(), json!("2026-11-21T00:00:00.000Z"));
    entree.insert("archived".into(), Value::Object(archivee.clone()));
    let bobine = gardee(&Value::Object(entree.clone()));
    assert_eq!(bobine["archived"]["at"], "2026-11-21T00:00:00.000Z");
    assert_eq!(bobine["archived"]["plans"].as_array().unwrap().len(), 3);
    archivee.insert("fps".into(), json!(7));
    entree.insert("archived".into(), Value::Object(archivee));
    assert!(!gardee(&Value::Object(entree)).contains_key("archived"));
}
