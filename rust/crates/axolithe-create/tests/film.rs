//! Le film vu du Chat : chaque clic proposé est accepté, donne le mot annoncé et ne touche à rien d'autre ; ses plans
//! disent où ils en sont.

#![cfg(test)]

mod commun;

use axolithe_agent::catalogue::Catalogue;
use axolithe_agent::film::plans::Projet;
use axolithe_core::formats::Taille;
use axolithe_core::{Code, Probleme};
use axolithe_create::film::{EnFile, Film};
use axolithe_create::monde::Monde;
use axolithe_store::bobines::modele;
use axolithe_store::file_creations::EtatDeLigne;
use commun::{Banc, banc_dans, monde_de};
use serde_json::{Value, json};

const MAINTENANT: &str = "2026-12-22T12:00:00.000Z";
const CONVERSATION: &str = "22222222-2222-4222-8222-222222222222";

fn id(n: u32) -> String {
    format!("{n:08}-0000-4000-8000-000000000000")
}

/// Trois plans : le premier et le troisième à créer, le deuxième en est la suite.
fn film_neuf() -> Value {
    let plan = |n: u32, at: f64, todo: Value| json!({ "id": id(n), "at": at, "from": 0, "to": 5, "kind": "video", "frame": "fit", "volume": 1, "todo": todo });
    verifiee(&json!({
        "schemaVersion": 1, "id": id(9), "name": "Le phare", "format": "16:9", "width": 1344, "height": 768, "fps": 24,
        "plans": [
            plan(1, 0.0, json!({ "prompt": "Un phare" })),
            plan(2, 5.0, json!({ "prompt": "La lampe s'allume", "suite": true })),
            plan(3, 10.0, json!({ "prompt": "La mer" })),
        ],
        "sounds": [],
    }))
}

fn verifiee(bobine: &Value) -> Value {
    let mut bobine = bobine.clone();
    bobine["updatedAt"] = json!(MAINTENANT);
    Value::Object(modele::verifier(&bobine, MAINTENANT).unwrap())
}

struct Lu {
    banc: Banc,
    workflows: Vec<Value>,
    modeles: Vec<Value>,
    prises: Vec<Value>,
}

impl Lu {
    async fn dans(dossier: &std::path::Path) -> Lu {
        let banc = banc_dans(dossier);
        let workflows = monde_de(&banc).workflows().await.unwrap();
        let modeles = Catalogue {
            workflows: &workflows,
            familles: &banc.monde.familles,
        }
        .modeles_video(false);
        Lu {
            banc,
            workflows,
            modeles,
            prises: Vec::new(),
        }
    }

    fn film<'a>(&'a self, bobine: &'a Value, file: &'a [EnFile]) -> Film<'a> {
        Film {
            bobine,
            projet: Projet {
                prises: &self.prises,
                modeles: &self.modeles,
                membres: &[],
            },
            catalogue: Catalogue {
                workflows: &self.workflows,
                familles: &self.banc.monde.familles,
            },
            file,
        }
    }

    fn vue(&self, bobine: &Value, file: &[EnFile]) -> Value {
        Value::Object(
            self.film(bobine, file)
                .vue(&|fiche, rang| (json!(format!("/apercu/{}/{rang}", fiche["id"])), json!("/film"))),
        )
    }

    fn change(&self, bobine: &Value, file: &[EnFile], change: &Value) -> Result<Value, Probleme> {
        self.film(bobine, file)
            .changer(change.as_object().unwrap())
            .map(|bobine| verifiee(&bobine))
    }
}

fn ligne<'a>(vue: &'a Value, cle: &str) -> Option<&'a Value> {
    vue["choix"].as_array()?.iter().find(|ligne| ligne["cle"] == cle)
}

fn mot(vue: &Value, cle: &str) -> Value {
    ligne(vue, cle).map_or(Value::Null, |ligne| ligne["mot"].clone())
}

fn en_file(n: u32, etat: EtatDeLigne) -> EnFile {
    EnFile {
        plan: id(n),
        ligne: id(100 + n),
        etat,
        travail: (etat == EtatDeLigne::EnCours).then(|| "travail".into()),
        erreur: (etat == EtatDeLigne::Echec).then(|| "La carte n'a pas assez de mémoire.".into()),
        sans_memoire: None,
    }
}

#[tokio::test]
async fn chaque_clic_du_film_donne_le_mot_annonce() {
    let dossier = axolithe_essais::dossier().unwrap();
    let lu = Lu::dans(dossier.path()).await;
    let bobine = film_neuf();
    let vue = lu.vue(&bobine, &[]);
    assert_eq!(
        (&vue["name"], &vue["revision"]),
        (&json!("Le phare"), &bobine["updatedAt"])
    );
    assert_eq!(vue["secondes"], 15);
    let cles: Vec<&str> = vue["choix"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|l| l["cle"].as_str())
        .collect();
    assert_eq!(cles, ["modele", "format", "taille"]);
    assert_eq!(
        (mot(&vue, "format"), mot(&vue, "taille")),
        (json!("16:9"), json!("1344 × 768"))
    );
    let mut clics = 0;
    for reglage in vue["choix"].as_array().unwrap() {
        let cle = reglage["cle"].as_str().unwrap();
        for possible in reglage["liste"].as_array().unwrap() {
            if possible["choisi"] == true {
                assert_eq!(possible["mot"], reglage["mot"]);
                continue;
            }
            let Some(change) = possible.get("change") else {
                assert!(possible["eteint"].is_string(), "{possible}");
                continue;
            };
            let changee = lu.change(&bobine, &[], change).unwrap();
            let apres = lu.vue(&changee, &[]);
            assert_eq!(mot(&apres, cle), possible["mot"], "{change}");
            for autre in ["modele", "format"].iter().filter(|autre| **autre != cle) {
                assert_eq!(mot(&apres, autre), mot(&vue, autre), "{change}");
            }
            assert_eq!(apres["plans"], vue["plans"], "{change}");
            clics += 1;
        }
    }
    assert!(clics > 8, "{clics}");
    assert_eq!(
        lu.change(&bobine, &[], &json!({ "width": 1000, "height": 600 }))
            .unwrap_err()
            .code,
        Code::ModificationsInvalides
    );
}

/// Un modèle qui ne prolonge pas une vidéo reste dans la liste d'un film qui a une suite, avec sa raison.
#[tokio::test]
async fn un_modele_qui_ne_fait_pas_tous_les_plans_dit_pourquoi() {
    let dossier = axolithe_essais::dossier().unwrap();
    let mut lu = Lu::dans(dossier.path()).await;
    lu.modeles.push(json!({
        "family": "demain", "name": "Demain", "create_video": { "id": "demain", "longest": 8, "shortest": 2, "roles": {} },
        "extend_video": null,
    }));
    let raison = |vue: &Value| {
        let liste = ligne(vue, "modele").unwrap()["liste"].as_array().unwrap().clone();
        liste.iter().find(|m| m["mot"] == "Demain").unwrap()["eteint"].clone()
    };
    let mut bobine = film_neuf();
    assert_eq!(raison(&lu.vue(&bobine, &[])), "Demain ne prolonge pas une vidéo.");
    // Sans la suite, il ne reste que sa longueur.
    bobine["plans"].as_array_mut().unwrap().remove(1);
    bobine["plans"][0]["to"] = json!(9);
    assert!(
        raison(&lu.vue(&bobine, &[]))
            .as_str()
            .unwrap()
            .starts_with("Demain fait 8 s au plus")
    );
}

#[tokio::test]
async fn la_longueur_d_un_plan_se_rend_a_une_valeur_possible_et_la_suite_suit() {
    let dossier = axolithe_essais::dossier().unwrap();
    let lu = Lu::dans(dossier.path()).await;
    let bobine = film_neuf();
    let durees = lu.vue(&bobine, &[])["durees"].clone();
    let (min, max) = (durees["min"].as_f64().unwrap(), durees["max"].as_f64().unwrap());
    assert!((1.0..5.0).contains(&min) && max > 5.0 && max <= 60.0, "{durees}");
    for voulue in [0.2, 3.0, 5.2, 7.77, max, 400.0] {
        let changee = lu
            .change(&bobine, &[], &json!({ "plan": id(1), "secondes": voulue }))
            .unwrap();
        let vue = lu.vue(&changee, &[]);
        let rendue = vue["plans"][0]["secondes"].as_f64().unwrap();
        assert!(rendue >= 1.0 && rendue <= max + 0.3, "{voulue} → {rendue}");
        if (min..=max).contains(&voulue) {
            assert!((rendue - voulue).abs() < 0.5, "{voulue} → {rendue}");
        }
        // Une valeur possible se garde telle quelle ; les plans restent collés.
        let encore = lu
            .change(&changee, &[], &json!({ "plan": id(1), "secondes": rendue }))
            .unwrap();
        assert_eq!(encore["plans"], changee["plans"]);
        assert!(
            (vue["secondes"].as_f64().unwrap() - rendue - 10.0).abs() < 0.01,
            "{vue}"
        );
    }
    for file in [vec![en_file(1, EtatDeLigne::EnCours)], Vec::new()] {
        let plan = if file.is_empty() { id(77) } else { id(1) };
        let refus = lu
            .change(&bobine, &file, &json!({ "plan": plan, "secondes": 4 }))
            .unwrap_err();
        let voulu = if file.is_empty() {
            Code::PlanDejaFait
        } else {
            Code::PlanSeCree
        };
        assert_eq!(refus.code, voulu);
    }
}

#[tokio::test]
async fn les_plans_disent_ou_ils_en_sont() {
    let dossier = axolithe_essais::dossier().unwrap();
    let mut lu = Lu::dans(dossier.path()).await;
    let mut bobine = film_neuf();
    let mut ratee = en_file(1, EtatDeLigne::Echec);
    ratee.sans_memoire = Some(Taille {
        largeur: 1344,
        hauteur: 768,
    });
    let file = [ratee, en_file(2, EtatDeLigne::Attend)];
    let vue = lu.vue(&bobine, &file);
    let etats = |vue: &Value| -> Vec<String> {
        let plans = vue["plans"].as_array().unwrap();
        plans
            .iter()
            .map(|plan| plan["etat"].as_str().unwrap().to_string())
            .collect()
    };
    assert_eq!(etats(&vue), ["echec", "attend", "a-creer"]);
    assert_eq!(
        (&vue["plans"][0]["rang"], &vue["plans"][0]["file"]),
        (&json!(1), &json!(id(101)))
    );
    // Faute de mémoire : une taille plus petite, que la page renvoie telle quelle ; choisie, elle n'est plus proposée.
    let refaire = &vue["plans"][0]["refaire"];
    let petite = lu.change(&bobine, &file, &refaire["change"]).unwrap();
    let apres = lu.vue(&petite, &file);
    assert_eq!(
        (mot(&apres, "taille"), mot(&apres, "format")),
        (refaire["mot"].clone(), json!("16:9"))
    );
    assert!(apres["plans"][0].get("refaire").is_none(), "{apres}");

    // Un plan se crée : la taille ne bouge plus, et lui garde son modèle.
    let file = [en_file(1, EtatDeLigne::EnCours)];
    let vue = lu.vue(&bobine, &file);
    assert_eq!(
        (&vue["plans"][0]["etat"], &vue["plans"][0]["travail"]),
        (&json!("encours"), &json!("travail"))
    );
    assert!(ligne(&vue, "taille").unwrap()["eteint"].is_string());
    assert_eq!(ligne(&vue, "format").unwrap()["liste"], json!([]));

    // Fait : sa prise, avec son numéro, sa taille et ses adresses.
    lu.prises = vec![json!({
        "id": id(50), "conversationId": CONVERSATION, "mediaType": "video", "prompt": "Un phare dans la brume",
        "parameters": { "width": 1344, "height": 768, "seconds": 5 }, "outputs": [{ "take": 12, "mediaType": "video" }],
    })];
    let source = json!({ "conversationId": CONVERSATION, "runId": id(50), "output": 0 });
    let plan = bobine["plans"][0].as_object_mut().unwrap();
    plan.shift_remove("todo");
    plan.insert("source".into(), source);
    let bobine = verifiee(&bobine);
    let vue = lu.vue(&bobine, &[]);
    assert_eq!(etats(&vue), ["fait", "a-creer", "a-creer"]);
    assert_eq!(vue["plans"][0]["prompt"], "Un phare dans la brume");
    assert_eq!(
        vue["plans"][0]["prise"],
        json!({
            "conversation": CONVERSATION, "id": id(50), "index": 0, "take": 12, "largeur": 1344, "hauteur": 768,
            "apercu": format!("/apercu/\"{}\"/0", id(50)), "adresse": "/film",
        })
    );
    assert!(
        ligne(&vue, "taille").unwrap()["eteint"].is_string(),
        "une vidéo faite tient la taille"
    );
    assert!(ligne(&vue, "modele").is_some());
}
