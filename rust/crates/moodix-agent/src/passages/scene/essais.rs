//! Les essais de tests/scene-prompt.mjs (sauf ceux de lib/unasked-suite.mjs, portés avec l'autre partie).

use std::sync::Mutex;

use super::*;
use crate::passages::demande::EtatModele;
use crate::passages::demande::essais::Faux as FauxModele;

fn frame(nom: &str) -> Value {
    json!(format!("data:image/jpeg;base64,{nom}"))
}

const ECRIT: &str = "A young woman with dark hair pulled back, in a white sleeveless top, stands in an apple orchard in daylight. She wipes a red apple with a white handkerchief, smells it, then bites into it with her eyes closed.";

/// La bibliothèque, les vignettes et les fichiers des résultats, en mémoire.
#[derive(Default)]
struct Faux {
    /// Les images lues des fichiers : rien, ou ce qui est rendu pour chaque sortie.
    sorties: Option<fn(&str) -> Option<Lues>>,
    vignettes: bool,
    demandes: Mutex<Vec<(String, String, f64)>>,
}

impl Sources for Faux {
    async fn ressource(&self, id: &str) -> Result<Value, Probleme> {
        match id {
            "clip" => Ok(
                json!({ "mime": "video/mp4", "frames": [{ "url": frame("a") }, { "url": frame("b") }, { "url": frame("c") }, { "url": frame("d") }] }),
            ),
            "person" => Ok(json!({ "mime": "image/png", "frames": [{ "url": frame("p") }] })),
            _ => Err(Probleme::interne("inactive")),
        }
    }
    async fn images_de_sortie(&self, conversation: &str, sortie: &str, rang: f64) -> Option<Lues> {
        self.demandes
            .lock()
            .unwrap()
            .push((conversation.into(), sortie.into(), rang));
        self.sorties.and_then(|lire| lire(sortie))
    }
    async fn vignette(&self, _cle: &str) -> Option<Vec<u8>> {
        self.vignettes.then(|| b"small".to_vec())
    }
    async fn original(&self, _conversation: Option<&str>, _sortie: &str, _rang: f64) -> Option<String> {
        None
    }
}

fn args() -> Value {
    json!({ "prompt": "A woman stands in a room.", "source": { "resource": "clip" }, "reference": { "resource": "person" } })
}

fn lieux<'a>(sources: &'a Faux, messages: &'a [Value], conversation: Option<&'a str>) -> Lieux<'a, Faux> {
    Lieux {
        sources,
        messages,
        conversation,
    }
}

fn ecrire(demande: &Value, jet: Option<&Value>) -> Ecrire<'static> {
    let demande: &'static Value = Box::leak(Box::new(demande.clone()));
    let jet: Option<&'static Value> = jet.map(|jet| &*Box::leak(Box::new(jet.clone())));
    Ecrire {
        demande,
        jet,
        delai: Duration::from_secs(90),
    }
}

#[test]
fn chaque_motif_se_compile() {
    for motif in [remplace(), fin_de_phrase(), article()] {
        assert!(!motif.as_str().is_empty());
    }
}

#[tokio::test]
async fn le_prompt_d_un_personnage_s_ecrit_d_apres_les_images_de_la_video_et_l_image() {
    let faux = Faux::default();
    let (images, personnage) = images_de_la_scene(&args(), &lieux(&faux, &[], None)).await.unwrap();
    assert_eq!(images, [frame("a"), frame("b"), frame("c")]);
    assert_eq!(personnage, frame("p"));
    let demande = messages(&images, &personnage, &json!("remplace la fille"), &args()["prompt"]);
    let consigne = demande[0]["content"].as_str().unwrap();
    assert!(consigne.contains("Never describe the place, the pose or the background of that image"));
    assert!(consigne.contains("nothing of their face, their hair, their clothes"));
    let parties = demande[1]["content"].as_array().unwrap();
    let urls: Vec<&Value> = parties
        .iter()
        .filter(|p| p["type"] == "image_url")
        .map(|p| &p["image_url"]["url"])
        .collect();
    assert_eq!(urls, [&frame("a"), &frame("b"), &frame("c"), &frame("p")]);
    assert!(parties.last().unwrap()["text"].as_str().unwrap().contains(
        "What the user asked, in their own language (it must be in the prompt, in English): « remplace la fille »"
    ));
    let modele = FauxModele::disant(true, &[ECRIT]);
    let fait = avec_prompt(
        &args(),
        &modele,
        &lieux(&faux, &[], None),
        &ecrire(&json!("elle porte une robe rouge"), Some(&json!(""))),
        None,
    )
    .await
    .unwrap();
    let envoye = &modele.demandes()[0]["corps"];
    let dit = envoye["messages"][1]["content"].as_array().unwrap().last().unwrap()["text"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(dit.contains("« elle porte une robe rouge »") && !dit.contains("first draft"));
    assert_eq!(
        (envoye["stream"].clone(), envoye["max_tokens"].clone()),
        (json!(false), json!(500))
    );
    let mut attendu = args();
    attendu["prompt"] = json!(ECRIT);
    assert_eq!(fait, Ecrit::Prompt(attendu));
}

#[tokio::test]
async fn un_prompt_qui_ne_peut_pas_s_ecrire_n_arrete_jamais_la_video() {
    let faux = Faux::default();
    let l = lieux(&faux, &[], None);
    let e = ecrire(&Value::Null, None);
    let etat = EtatModele {
        pret: true,
        vision: true,
        local: true,
    };
    let garde = |fait: Result<Ecrit, Echec>| match fait.unwrap() {
        Ecrit::Garde(pourquoi) => pourquoi,
        Ecrit::Prompt(_) => panic!("un prompt"),
    };
    let aveugle = FauxModele::new(EtatModele { vision: false, ..etat }, vec![]);
    assert_eq!(
        garde(avec_prompt(&args(), &aveugle, &l, &e, None).await),
        "le modèle de chat ne voit pas les images"
    );
    let charge = FauxModele::new(EtatModele { pret: false, ..etat }, vec![]);
    assert_eq!(
        garde(avec_prompt(&args(), &charge, &l, &e, None).await),
        "le modèle de chat n’est pas prêt"
    );
    let refus = FauxModele::new(
        etat,
        vec![Ok(Reponse::Refusee {
            statut: 503,
            texte: String::new(),
        })],
    );
    assert_eq!(
        garde(avec_prompt(&args(), &refus, &l, &e, None).await),
        "le modèle de chat a refusé la demande (503)"
    );
    let panne = FauxModele::new(etat, vec![Err(Echec::Autre("timeout".into()))]);
    assert_eq!(
        garde(avec_prompt(&args(), &panne, &l, &e, None).await),
        "erreur de la demande"
    );
    let court = FauxModele::disant(true, &["A woman."]);
    assert_eq!(
        garde(avec_prompt(&args(), &court, &l, &e, None).await),
        "le modèle de chat a répondu trop court"
    );
    let lent = FauxModele::disant(true, &[]);
    let vite = Ecrire {
        demande: e.demande,
        jet: None,
        delai: Duration::from_millis(30),
    };
    assert_eq!(
        garde(avec_prompt(&args(), &lent, &l, &vite, None).await),
        "pas de réponse en 0 s"
    );
    let mut autre = args();
    autre["source"] = json!({ "output": "run" });
    assert_eq!(images_de_la_scene(&autre, &l).await, None);
    let modele = FauxModele::disant(true, &[ECRIT]);
    assert_eq!(
        garde(avec_prompt(&autre, &modele, &l, &e, None).await),
        "les images de la vidéo ou du personnage sont introuvables"
    );
    for (cle, valeur) in [
        ("reference", json!({ "image": 0 })),
        ("source", json!({ "resource": "gone" })),
        ("source", json!({ "resource": "person" })),
    ] {
        let mut changes = args();
        changes[cle] = valeur;
        assert_eq!(images_de_la_scene(&changes, &l).await, None, "{changes}");
    }
    assert_eq!(
        images_de_la_scene(&json!({ "source": { "resource": "clip" } }), &l).await,
        None
    );
}

#[tokio::test]
async fn les_images_se_trouvent_d_ou_qu_elles_viennent() {
    let jointe = json!("data:image/png;base64,attached");
    let messages = [
        json!({ "role": "user", "content": [{ "type": "text", "text": "voici" }, { "type": "image_url", "image_url": { "url": jointe } }] }),
        json!({ "role": "user", "internal": true, "content": [{ "type": "image_url", "image_url": { "url": "data:image/png;base64,shown" } }] }),
    ];
    let faux = Faux {
        vignettes: true,
        ..Faux::default()
    };
    let conversation = "11111111-1111-4111-8111-111111111111";
    let mut jointe_args = args();
    jointe_args["reference"] = json!({ "image": 0 });
    let (_, personnage) = images_de_la_scene(&jointe_args, &lieux(&faux, &messages, None))
        .await
        .unwrap();
    assert_eq!(personnage, jointe);
    let mut avant = args();
    avant["source"] = json!({ "output": "22222222-2222-4222-8222-222222222222" });
    let (images, _) = images_de_la_scene(&avant, &lieux(&faux, &[], Some(conversation)))
        .await
        .unwrap();
    assert_eq!(
        images,
        [json!(format!("data:image/jpeg;base64,{}", base64_de(b"small")))]
    );
    let mut nommee = args();
    nommee["reference"] = json!({ "resource": "clip", "frame": 1 });
    assert_eq!(
        images_de_la_scene(&nommee, &lieux(&faux, &[], None)).await.unwrap().1,
        frame("b")
    );
}

#[tokio::test]
async fn une_video_faite_avant_se_voit_par_les_images_de_son_fichier_sinon_sa_petite_image() {
    let faux = Faux {
        vignettes: true,
        sorties: Some(|sortie| {
            Some(if sortie == "run" {
                Lues {
                    adresses: ["f1", "f2", "f3", "f4"].map(|f| json!(f)).to_vec(),
                    video: Some(true),
                }
            } else {
                Lues {
                    adresses: vec![],
                    video: Some(false),
                }
            })
        }),
        ..Faux::default()
    };
    let l = lieux(&faux, &[], Some("conv"));
    let appel = json!({ "source": { "output": "run" }, "reference": { "resource": "person" } });
    assert_eq!(
        images_de_la_scene(&appel, &l).await.unwrap().0,
        [json!("f1"), json!("f2"), json!("f3")]
    );
    assert_eq!(faux.demandes.lock().unwrap()[0], ("conv".into(), "run".into(), 0.0));
    let image = json!({ "source": { "output": "other" }, "reference": { "resource": "person" } });
    assert_eq!(images_de_la_scene(&image, &l).await, None);
    let ailleurs =
        json!({ "source": { "output": "run", "conversation": "autre" }, "reference": { "resource": "person" } });
    images_de_la_scene(&ailleurs, &l).await.unwrap();
    assert_eq!(faux.demandes.lock().unwrap().last().unwrap().0, "autre");
}

#[test]
fn le_prompt_de_l_image_d_un_personnage_seul_sur_fond_gris() {
    let image = prompt_du_personnage(&json!(
        "a male volleyball player with short dark hair, a blue jersey and white shorts."
    ));
    assert!(image.starts_with(
        "A full-length photo of a male volleyball player with short dark hair, a blue jersey and white shorts, alone,"
    ));
    assert!(image.contains("Plain light grey studio background with nothing else in it"));
    assert!(
        prompt_du_personnage(&json!(
            "A male volleyball player with short hair, a blue jersey and white shorts replaces the girl."
        ))
        .starts_with(
            "A full-length photo of a male volleyball player with short hair, a blue jersey and white shorts, alone,"
        )
    );
    assert!(
        prompt_du_personnage(&json!("An old robot, who takes the place of the man"))
            .starts_with("A full-length photo of an old robot, alone,")
    );
    // « ſ » n'est pas un « s » pour `/i` de JavaScript : la phrase reste.
    assert!(prompt_du_personnage(&json!("A cat replaceſ the dog")).contains("replaceſ the dog"));
    assert_eq!(
        personnage_de(&json!(
            "A male volleyball player in a blue jersey stands in an orchard. Rain falls on the leaves."
        )),
        "A male volleyball player in a blue jersey stands in an orchard."
    );
}

fn fait(id: &str, run: &str, statut: &str, encore: Value) -> [Value; 2] {
    [
        json!({ "role": "assistant", "content": "", "tool_calls": [{ "id": id, "function": { "name": "replace_character", "arguments": "{}" } }] }),
        json!({ "role": "tool", "tool_call_id": id, "content": json!({ "status": statut, "run_id": run, "replace_again": encore }).to_string() }),
    ]
}

#[test]
fn ce_que_l_utilisateur_a_demande_depuis_le_dernier_remplacement() {
    assert_eq!(
        demande_depuis(&[json!({ "role": "user", "content": "remplace le pingouin" })]),
        "remplace le pingouin"
    );
    let messages = [
        vec![json!({ "role": "user", "content": "remplace le pingouin" })],
        fait("a", "r", "success", Value::Null).to_vec(),
        vec![
            json!({ "role": "user", "content": "on voit encore un bout du terrain" }),
            json!({ "role": "user", "internal": true, "content": "shown pictures" }),
        ],
        fait("b", "r", "cancelled", Value::Null).to_vec(),
        vec![json!({ "role": "user", "content": "refais-le" })],
    ]
    .concat();
    assert_eq!(
        demande_depuis(&messages),
        "on voit encore un bout du terrain\nrefais-le"
    );
    assert_eq!(demande_depuis(&[]), "");
    let montre = |texte: &str| json!([{ "type": "text", "text": texte }, { "type": "image_url", "file": "a.png" }]);
    assert_eq!(
        demande_depuis(&[
            json!({ "role": "user", "content": "un" }),
            json!({ "role": "user", "content": "deux" }),
            json!({ "role": "user", "content": "trois" }),
            json!({ "role": "user", "content": montre("Décris les images.") }),
        ]),
        "un\ndeux\ntrois"
    );
    assert_eq!(
        demande_depuis(&[
            json!({ "role": "user", "content": [{ "type": "text", "text": " le premier " }, { "type": "image_url" }, null, { "type": "text", "text": "puis le second" }] }),
            json!({ "role": "user", "content": null }),
            json!({ "role": "user", "internal": true, "content": montre("shown pictures") }),
        ]),
        "le premier\npuis le second"
    );
}

#[test]
fn un_changement_demande_pour_un_remplacement_fait_garde_son_personnage() {
    let clip = json!({ "resource": "d276" });
    let garde = json!({ "output": "image-1" });
    let encore = json!({ "source": clip, "reference": garde });
    let messages = [
        vec![json!({ "role": "user", "content": "remplace la fille" })],
        fait("a", "video-1", "success", encore.clone()).to_vec(),
    ]
    .concat();
    assert_eq!(
        dernier_remplacement(&messages, &json!({ "resource": "d276" })),
        Some(encore.clone())
    );
    assert_eq!(
        dernier_remplacement(&messages, &json!({ "output": "video-1" })),
        Some(encore.clone())
    );
    assert_eq!(dernier_remplacement(&messages, &json!({ "resource": "other" })), None);
    assert_eq!(
        dernier_remplacement(&fait("b", "video-2", "cancelled", encore.clone()), &clip),
        None
    );
    assert_eq!(dernier_remplacement(&messages, &Value::Null), None);
    let plus_tard = [
        messages.clone(),
        fait(
            "c",
            "video-3",
            "success",
            json!({ "source": clip, "reference": { "output": "image-2" } }),
        )
        .to_vec(),
    ]
    .concat();
    assert_eq!(
        dernier_remplacement(&plus_tard, &clip).unwrap()["reference"],
        json!({ "output": "image-2" })
    );
    for (statut, faite) in [
        ("success", true),
        ("generated", true),
        ("error", false),
        ("denied", false),
    ] {
        let remplace = [
            vec![json!({ "role": "user", "content": "remplace la fille" })],
            fait("r", "video-1", statut, encore.clone()).to_vec(),
        ]
        .concat();
        assert_eq!(dernier_remplacement(&remplace, &clip).is_some(), faite, "{statut}");
        let suite = [
            remplace,
            vec![json!({ "role": "user", "content": "il devrait pleuvoir" })],
        ]
        .concat();
        assert_eq!(
            demande_depuis(&suite),
            if faite {
                "il devrait pleuvoir"
            } else {
                "remplace la fille\nil devrait pleuvoir"
            },
            "{statut}"
        );
    }
}

#[tokio::test]
async fn un_prompt_ecrit_d_apres_les_images_s_arrete_avec_la_demande() {
    let faux = Faux::default();
    let l = lieux(&faux, &[], None);
    let e = ecrire(&Value::Null, None);
    let parti = Annulation::new();
    parti.annuler();
    let modele = FauxModele::disant(true, &[ECRIT]);
    assert_eq!(
        avec_prompt(&args(), &modele, &l, &e, Some(&parti)).await,
        Err(Echec::Arretee)
    );
    assert!(modele.demandes().is_empty());
    let page = Annulation::new();
    let lent = FauxModele::disant(true, &[]);
    let arret = {
        let page = page.clone();
        async move {
            tokio::time::sleep(Duration::from_millis(20)).await;
            page.annuler();
        }
    };
    let appel = args();
    let (fait, ()) = tokio::join!(avec_prompt(&appel, &lent, &l, &e, Some(&page)), arret);
    assert_eq!(fait, Err(Echec::Arretee));
}
