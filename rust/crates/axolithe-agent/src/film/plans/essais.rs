use serde_json::{Value, json};

use super::*;

fn bobine(plans: Value) -> Value {
    json!({
        "schemaVersion": 1, "id": "b", "name": "Film", "format": "16:9", "width": 1280, "height": 720, "fps": 24,
        "plans": plans, "sounds": [],
    })
}

fn video(id: &str, secondes: f64) -> Value {
    json!({ "id": id, "conversationId": "c", "status": "success", "mediaType": "video",
        "parameters": { "seconds": secondes }, "outputs": [{ "take": 7, "mediaType": "video" }] })
}

fn image(id: &str, numero: i64) -> Value {
    json!({ "id": id, "conversationId": "c", "status": "success", "mediaType": "image",
        "outputs": [{ "take": numero, "mediaType": "image" }] })
}

fn ltx() -> Value {
    json!({ "family": "ltx25", "name": "LTX 2.5",
        "create_video": { "id": "ltx-creer", "longest": 20, "roles": { "start_image": { "count": 1 }, "end_image": { "count": 1 } } },
        "extend_video": { "id": "ltx-suite", "longest": 10, "roles": {} } })
}

fn a_creer_ici(id: &str, at: f64, secondes: f64, prompt: &str) -> Value {
    json!({ "id": id, "at": at, "from": 0, "to": secondes, "kind": "video", "frame": "fit", "volume": 1,
        "todo": { "prompt": prompt } })
}

fn faite(id: &str, at: f64, secondes: f64, prise: &str) -> Value {
    json!({ "id": id, "at": at, "from": 0, "to": secondes, "kind": "video", "frame": "fit", "volume": 1,
        "source": { "conversationId": "c", "runId": prise, "output": 0 } })
}

fn rien() -> Projet<'static> {
    Projet {
        prises: &[],
        modeles: &[],
        membres: &[],
    }
}

fn code<T: std::fmt::Debug>(rendu: Result<T, Probleme>) -> Code {
    rendu.expect_err("refusé").code
}

#[test]
fn un_plan_neuf_se_demande_avec_son_texte_et_la_taille_du_film() {
    let modeles = [ltx()];
    let membres = [
        json!({ "id": "m1", "name": "Nora", "kind": "person", "always": "manteau rouge" }),
        json!({ "id": "m2", "name": "Milo", "kind": "person", "always": "chapeau" }),
    ];
    let film = bobine(json!([a_creer_ici("p1", 0.0, 6.0, "Nora marche sous la pluie")]));
    let projet = Projet {
        modeles: &modeles,
        membres: &membres,
        ..rien()
    };
    let dite = demande(&film, "p1", projet).expect("demande");
    assert_eq!(dite.verbe, "create_video");
    assert_eq!(dite.arguments["prompt"], "Nora marche sous la pluie");
    assert_eq!(dite.arguments["workflow"], "ltx-creer");
    assert_eq!(dite.arguments["format"], "16:9");
    assert_eq!(dite.arguments["duration"].as_f64(), Some(6.0));
    // Seule celle que le texte nomme.
    assert_eq!(
        dite.arguments["cast"],
        json!([{ "name": "Nora", "always": "manteau rouge" }])
    );
    assert_eq!(dite.taille, json!({ "width": 1280, "height": 720 }));
    assert_eq!(dite.depart.parties, 1);
}

#[test]
fn les_noms_d_un_plan_ecrit_dans_un_autre_projet_ne_sont_pas_ceux_d_ici() {
    let modeles = [ltx()];
    let membres = [
        json!({ "id": "m1", "name": "Nora", "kind": "person", "always": "manteau rouge" }),
        json!({ "id": "m2", "name": "Milo", "kind": "person", "always": "chapeau" }),
    ];
    let mut plan = a_creer_ici("p1", 0.0, 6.0, "Nora marche sous la pluie");
    plan["todo"]["cast"] =
        json!({ "hand": ["m2"], "given": [{ "conversationId": "c", "runId": "nora", "output": 0 }] });
    let film = bobine(json!([plan]));
    let dits = |prise: Value| {
        let prises = [prise];
        let projet = Projet {
            prises: &prises,
            modeles: &modeles,
            membres: &membres,
        };
        demande(&film, "p1", projet).expect("demande").arguments["cast"].clone()
    };
    let (nora, milo) = (
        json!({ "name": "Nora", "always": "manteau rouge" }),
        json!({ "name": "Milo", "always": "chapeau" }),
    );
    assert_eq!(dits(image("nora", 3)), json!([nora, milo]));
    // Son image vient d'un autre projet : seul celui posé à la main est d'ici.
    let mut la_bas = image("nora", 3);
    la_bas["autreProjet"] = json!("Le renard");
    assert_eq!(dits(la_bas), json!([milo]));
}

#[test]
fn un_plan_fait_ou_parti_ne_se_demande_pas() {
    let film = bobine(json!([faite("p1", 0.0, 5.0, "v1"), a_creer_ici("p2", 5.0, 5.0, "  ")]));
    assert_eq!(code(demande(&film, "p1", rien())), Code::PlanDejaFait);
    assert_eq!(code(demande(&film, "absent", rien())), Code::PlanDejaFait);
    assert_eq!(code(demande(&film, "p2", rien())), Code::PlanSansTexte);
    assert_eq!(a_faire(&film).len(), 1);
}

#[test]
fn une_suite_attend_la_prise_d_avant_puis_la_continue() {
    let mut suite = a_creer_ici("p2", 5.0, 5.0, "Elle se retourne");
    suite["todo"]["suite"] = json!(true);
    let modeles = [ltx()];
    let avant = bobine(json!([a_creer_ici("p1", 0.0, 5.0, "Nora marche"), suite]));
    let projet = Projet {
        modeles: &modeles,
        ..rien()
    };
    assert_eq!(code(demande(&avant, "p2", projet)), Code::PlanAttendCeluiDAvant);

    let prises = [video("v1", 5.0)];
    let depart = demande(&avant, "p1", projet).expect("p1").depart;
    let apres = poser_la_prise(&avant, "p1", &prises[0], &depart, "neuf").expect("posée");
    let projet = Projet {
        prises: &prises,
        ..projet
    };
    let dite = demande(&apres, "p2", projet).expect("p2");
    assert_eq!(dite.verbe, "extend_video");
    assert_eq!(dite.arguments["source"], json!({ "output": "v1", "conversation": "c" }));
    assert!(
        !dite.arguments.contains_key("format"),
        "une suite garde le format de sa vidéo"
    );
    assert_eq!(dite.depart.de, 5.0);
}

#[test]
fn la_prise_prend_la_place_de_son_plan_et_les_suivants_suivent() {
    let film = bobine(json!([
        a_creer_ici("p1", 0.0, 5.0, "Un"),
        a_creer_ici("p2", 5.0, 5.0, "Deux"),
    ]));
    let depart = demande(&film, "p1", rien()).expect("p1").depart;
    let apres = poser_la_prise(&film, "p1", &video("v1", 5.4), &depart, "neuf").expect("posée");
    let plans = apres["plans"].as_array().expect("plans");
    assert_eq!(plans.len(), 2);
    assert_eq!(plans[0]["id"], "p1");
    assert_eq!(plans[0]["source"]["runId"], "v1");
    assert!(plans[0].get("todo").is_none());
    assert_eq!(plans[1]["at"].as_f64(), Some(5.4), "sans trou ni recouvrement");
    // Déjà posée : une seconde fois ne fait rien (Axolithe relancé au milieu).
    assert_eq!(poser_la_prise(&apres, "p1", &video("v1", 5.4), &depart, "autre"), None);
}

#[test]
fn un_plan_change_pendant_sa_creation_garde_sa_prise_et_reste_a_refaire() {
    let film = bobine(json!([a_creer_ici("p1", 0.0, 5.0, "Un")]));
    let depart = demande(&film, "p1", rien()).expect("p1").depart;
    let mut change = film.clone();
    change["plans"][0]["todo"]["prompt"] = json!("Un autre texte");
    let apres = poser_la_prise(&change, "p1", &video("v1", 5.0), &depart, "neuf").expect("posée");
    assert_eq!(apres["plans"][0]["todo"]["prompt"], "Un autre texte");
    assert_eq!(apres["plans"][0]["replaces"]["source"]["runId"], "v1");
    assert_eq!(a_faire(&apres).len(), 1);
}

/// Son image de début, son modèle, un sujet, un réglage du panneau : autant que son texte. Ce que la page y range d'elle-même
/// (les images de la Distribution, le guide de sa caméra, son cadre) ne le refait pas.
#[test]
fn une_image_ou_un_modele_changes_pendant_sa_creation_le_laissent_a_refaire() {
    let film = bobine(json!([a_creer_ici("p1", 0.0, 5.0, "Un phare")]));
    let depart = demande(&film, "p1", rien()).expect("p1").depart;
    let apres = |changement: Value| {
        let mut change = film.clone();
        for (cle, valeur) in changement.as_object().expect("changement") {
            let plan = &mut change["plans"][0];
            match cle.strip_prefix("todo.") {
                Some(cle) => plan["todo"][cle] = valeur.clone(),
                None => plan[cle] = valeur.clone(),
            }
        }
        poser_la_prise(&change, "p1", &video("v1", 5.0), &depart, "neuf").expect("posée")["plans"][0].clone()
    };
    let phare = json!({ "conversationId": "c", "runId": "i1", "output": 0 });
    for change in [
        json!({ "photos": { "start": phare } }),
        json!({ "todo.model": "wan22" }),
        json!({ "todo.subjects": [phare] }),
        json!({ "todo.studio": { "draft": {}, "extra": { "args": { "seed": 7 } } } }),
    ] {
        let plan = apres(change.clone());
        assert_eq!(plan["replaces"]["source"]["runId"], "v1", "{change}");
        assert!(plan["todo"].is_object(), "{change}");
    }
    for change in [
        json!({ "todo.subjects": [phare], "todo.cast": { "given": [phare] } }),
        json!({ "todo.studio": { "draft": { "advanced": true }, "extra": { "args": {}, "guide": { "ball": {} } } } }),
        json!({ "frame": "fill" }),
    ] {
        let plan = apres(change.clone());
        assert_eq!(
            (&plan["source"]["runId"], plan.get("todo")),
            (&json!("v1"), None),
            "{change}"
        );
    }
    // Une file écrite par un Axolithe d'avant ne dit que son texte et sa durée.
    let ancien: Depart =
        serde_json::from_value(json!({ "prompt": "Un phare", "secondes": 5.0, "de": 0.0, "parties": 1 })).expect("lue");
    let mut change = film.clone();
    change["plans"][0]["photos"] = json!({ "start": phare });
    let posee = poser_la_prise(&change, "p1", &video("v1", 5.0), &ancien, "neuf").expect("posée");
    assert_eq!(posee["plans"][0]["source"]["runId"], "v1");
}

#[test]
fn un_plan_trop_long_se_fait_en_plusieurs_prises() {
    let modeles = [ltx()];
    let film = bobine(json!([a_creer_ici("p1", 0.0, 24.0, "Une longue marche")]));
    let projet = Projet {
        modeles: &modeles,
        ..rien()
    };
    let dite = demande(&film, "p1", projet).expect("p1");
    assert_eq!(dite.depart.parties, 3);
    assert_eq!(dite.arguments["duration"].as_f64(), Some(8.0));
    let apres = poser_la_prise(&film, "p1", &video("v1", 8.0), &dite.depart, "neuf").expect("posée");
    let plans = apres["plans"].as_array().expect("plans");
    assert_eq!(plans.len(), 2);
    assert_eq!((&plans[0]["id"], &plans[1]["id"]), (&json!("neuf"), &json!("p1")));
    assert_eq!(plans[1]["todo"]["suite"], true);
    assert_eq!(plans[1]["to"].as_f64(), Some(16.0));
}

#[test]
fn un_plan_ecrit_se_pose_au_bout() {
    let prises = [image("i1", 3), video("v1", 4.0)];
    let projet = Projet {
        prises: &prises,
        ..rien()
    };
    let vide = bobine(json!([]));
    let un = poser_l_ecrit(
        &vide,
        &json!({ "text": "La mer", "seconds": 6, "start": 3 }),
        projet,
        "a",
    )
    .expect("un");
    assert_eq!(un["plans"][0]["photos"]["start"]["runId"], "i1");
    let deux = poser_l_ecrit(&un, &json!({ "text": "Une vague", "link": "suite" }), projet, "b").expect("deux");
    assert_eq!(deux["plans"][1]["at"].as_f64(), Some(6.0));
    assert_eq!(deux["plans"][1]["todo"]["suite"], true);
    let trois = poser_l_ecrit(&deux, &json!({ "take": 7 }), projet, "d").expect("trois");
    assert_eq!(trois["plans"][2]["source"]["runId"], "v1");
    assert_eq!(a_faire(&trois).len(), 2);
    assert_eq!(
        poser_l_ecrit(&trois, &json!({ "take": 99 }), projet, "e"),
        None,
        "une prise inconnue"
    );
    // Une suite sans rien avant elle est une prise neuve.
    let seule = poser_l_ecrit(&vide, &json!({ "text": "Une vague", "link": "suite" }), projet, "f").expect("seule");
    assert!(seule["plans"][0]["todo"].get("suite").is_none());
    assert_eq!(
        vue(&seule["plans"][0]),
        json!({ "id": "f", "prompt": "Une vague", "secondes": 5 })
    );
}
