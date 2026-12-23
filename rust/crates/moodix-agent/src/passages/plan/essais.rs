//! Les essais de tests/plan-prompt.mjs.

use super::*;
use crate::passages::demande::EtatModele;
use crate::passages::demande::essais::Faux as Modele;
use crate::passages::scene::Lues;
use crate::textes::taches;

const A: &str = "data:image/jpeg;base64,AAAA";
const B: &str = "data:image/jpeg;base64,BBBB";
const LONG: &str = "An old fisherman sits on a wooden pier at dawn, mending a net. He slowly lifts his eyes towards the open sea while the mist rises. The camera stays still.";

fn textes(messages: &Value) -> Vec<String> {
    messages[1]["content"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|p| p["type"] == "text")
        .map(|p| p["text"].as_str().unwrap().to_string())
        .collect()
}
fn montrees(messages: &Value) -> Vec<String> {
    messages[1]["content"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|p| p["type"] == "image_url")
        .map(|p| p["image_url"]["url"].as_str().unwrap().to_string())
        .collect()
}
fn consigne(messages: &Value) -> &str {
    messages[0]["content"].as_str().unwrap()
}

#[test]
fn chaque_motif_se_compile() {
    assert!(!choisie().as_str().is_empty() && !separateurs().as_str().is_empty());
}

#[test]
fn la_demande_montre_les_images_dans_leur_ordre_et_dit_ce_qu_est_chacune() {
    let plan = Plan {
        debut: A,
        fin: B,
        secondes: 5.0,
        avant: "An old fisherman mends his net.",
        ..Plan::default()
    };
    let m = messages(&plan, taches());
    assert_eq!(montrees(&m), [A, B]);
    assert_eq!(
        textes(&m),
        [
            "The picture the shot starts on:",
            "The picture the shot ends on:",
            "The shot lasts 5 seconds.\nWhat happens in the shot before it, for the story to go on: An old fisherman mends his net.\nWrite the prompt now.",
        ]
    );
    assert!(consigne(&m).contains("You are shown the picture the shot starts on, then the picture it ends on."));
    assert!(consigne(&m).contains("What the prompt must be: The whole clip, written for a video model"));
    assert!(
        consigne(&m)
            .contains("Never mention a picture, a photo, a frame or another shot. Answer with the prompt alone")
    );
    let m = messages(
        &Plan {
            debut: A,
            secondes: 2.04,
            ..Plan::default()
        },
        taches(),
    );
    assert_eq!(
        (montrees(&m), textes(&m)),
        (
            vec![A.to_string()],
            vec![
                "The picture the shot starts on:".to_string(),
                "The shot lasts 2 seconds.\nWrite the prompt now.".into()
            ]
        )
    );
    assert!(
        consigne(&m).contains(
            "You are shown the picture the shot starts on. Say what the picture shows, then what happens next"
        )
    );
    let m = messages(
        &Plan {
            fin: B,
            secondes: 3.0,
            ..Plan::default()
        },
        taches(),
    );
    assert_eq!(textes(&m)[0], "The picture the shot ends on:");
    assert!(consigne(&m).contains("a shot that ends exactly as the picture shows it"));
    let m = messages(
        &Plan {
            debut: A,
            secondes: 4.0,
            suite: true,
            ..Plan::default()
        },
        taches(),
    );
    assert_eq!(textes(&m)[0], "The last picture of the shot before:");
    assert!(consigne(&m).contains("the last picture of the shot before it: this shot goes on from there"));
    assert!(consigne(&m).contains(
        "What the prompt must be: What happens next, written for a video model that only sees the last frames"
    ));
    let m = messages(
        &Plan {
            debut: A,
            secondes: 5.0,
            preferences: "  Toujours en plan fixe.  ",
            ..Plan::default()
        },
        taches(),
    );
    assert!(
        consigne(&m).ends_with(
            "\nThe user's standing instructions, which come first where they differ: Toujours en plan fixe."
        )
    );
    assert!(
        !consigne(&messages(
            &Plan {
                debut: A,
                secondes: 5.0,
                ..Plan::default()
            },
            taches()
        ))
        .contains("standing instructions")
    );
}

/// Une image dont la petite image est gardée, une dont seul le fichier est là, une vidéo (trois de ses images).
struct Lieu;

impl Sources for Lieu {
    async fn ressource(&self, _id: &str) -> Result<Value, Probleme> {
        Err(Probleme::interne("aucune"))
    }
    async fn images_de_sortie(&self, _conversation: &str, sortie: &str, _rang: f64) -> Option<Lues> {
        Some(match sortie {
            "clip" => Lues {
                adresses: vec![json!("f1"), json!("f2"), json!("f3")],
                video: Some(true),
            },
            "busy" => Lues {
                adresses: vec![],
                video: Some(true),
            },
            _ => Lues {
                adresses: vec![],
                video: Some(false),
            },
        })
    }
    async fn vignette(&self, cle: &str) -> Option<Vec<u8>> {
        (cle == "c1.photo.0").then(|| b"small".to_vec())
    }
    async fn original(&self, conversation: Option<&str>, sortie: &str, rang: f64) -> Option<String> {
        matches!(sortie, "file" | "busy")
            .then(|| format!("file:{}.{sortie}.{rang}", conversation.unwrap_or("undefined")))
    }
}

fn lieux() -> Lieux<'static, Lieu> {
    Lieux {
        sources: &Lieu,
        messages: &[],
        conversation: Some("c1"),
    }
}

fn petite() -> String {
    "data:image/jpeg;base64,c21hbGw=".into()
}

#[tokio::test]
async fn l_image_d_une_source_la_petite_d_une_image_sinon_son_fichier_la_derniere_d_une_video() {
    let l = lieux();
    assert_eq!(image_de(&json!({ "output": "photo" }), &l).await, petite());
    assert_eq!(image_de(&json!({ "output": "file" }), &l).await, "file:c1.file.0");
    assert_eq!(
        image_de(&json!({ "output": "file", "conversation": "c2", "index": 1 }), &l).await,
        "file:c2.file.1"
    );
    assert_eq!(image_de(&json!({ "output": "clip", "frame": "last" }), &l).await, "f3");
    assert_eq!(image_de(&json!({ "output": "gone" }), &l).await, "");
    assert_eq!(image_de(&json!({ "output": "busy", "frame": "last" }), &l).await, "");
    for aucune in [Value::Null, json!("x"), json!({})] {
        assert_eq!(image_de(&aucune, &l).await, "");
    }
}

fn demande<'a>(debut: &'a Value, fin: &'a Value, avant: &'a str) -> Demande<'a> {
    Demande {
        debut,
        fin,
        secondes: 5.0,
        suite: false,
        avant,
        preferences: "",
        durees: None,
    }
}

async fn ecrit(modele: &Modele, d: &Demande<'_>) -> Result<Ecrit, PasEcrit> {
    ecrire(d, modele, &lieux(), taches(), Duration::from_secs(90), None).await
}

fn raison(fait: Result<Ecrit, PasEcrit>) -> String {
    match fait {
        Err(PasEcrit::Raison(probleme)) => probleme.texte(),
        Err(PasEcrit::Echec(echec)) => panic!("{echec:?}"),
        Ok(ecrit) => panic!("{ecrit:?}"),
    }
}

#[tokio::test]
async fn le_texte_d_une_prise_est_la_reponse_du_modele_pourquoi_pas_est_dit() {
    let (photo, fichier, perdue) = (
        json!({ "output": "photo" }),
        json!({ "output": "file" }),
        json!({ "output": "gone" }),
    );
    let distant = Modele::disant(false, &[&format!("\"{LONG}\"\n")]);
    let d = Demande {
        preferences: "Court.",
        ..demande(&photo, &fichier, "Avant.")
    };
    assert_eq!(
        ecrit(&distant, &d).await.unwrap(),
        Ecrit {
            prompt: LONG.into(),
            secondes: None
        }
    );
    let envoye = distant.demandes()[0]["corps"].clone();
    assert_eq!(montrees(&envoye["messages"]), [petite(), "file:c1.file.0".into()]);
    assert!(
        textes(&envoye["messages"])
            .last()
            .unwrap()
            .contains("shot before it, for the story to go on: Avant.")
    );
    assert!(
        consigne(&envoye["messages"]).ends_with("standing instructions, which come first where they differ: Court.")
    );
    assert_eq!(
        (envoye["stream"].clone(), envoye["max_tokens"].clone()),
        (json!(false), json!(600))
    );
    let moitie = Modele::disant(true, &[LONG]);
    ecrit(
        &moitie,
        &Demande {
            secondes: 3.0,
            ..demande(&perdue, &fichier, "")
        },
    )
    .await
    .unwrap();
    let envoye = moitie.demandes()[0]["corps"]["messages"].clone();
    assert_eq!(
        (montrees(&envoye), textes(&envoye)[0].clone()),
        (
            vec!["file:c1.file.0".to_string()],
            "The picture the shot ends on:".to_string()
        )
    );
    let rien = Value::Null;
    let pret = EtatModele {
        pret: true,
        vision: true,
        local: true,
    };
    for (etat, dit) in [
        (
            EtatModele { vision: false, ..pret },
            "Ce modèle de chat ne voit pas les images : écrivez vous-même ce qui se passe dans cette prise.",
        ),
        (EtatModele { pret: false, ..pret }, "Le modèle de chat n’est pas prêt."),
    ] {
        let modele = Modele::new(etat, vec![]);
        assert_eq!(raison(ecrit(&modele, &demande(&photo, &rien, "")).await), dit);
        assert!(modele.demandes().is_empty());
    }
    let aucun = Modele::disant(true, &[LONG]);
    assert_eq!(
        raison(ecrit(&aucun, &demande(&perdue, &rien, "")).await),
        "Les images de cette prise sont introuvables."
    );
    assert!(aucun.demandes().is_empty());
    let refus = Modele::new(
        pret,
        vec![Ok(Reponse::Refusee {
            statut: 500,
            texte: String::new(),
        })],
    );
    assert_eq!(
        raison(ecrit(&refus, &demande(&photo, &rien, "")).await),
        "Le modèle de chat a refusé la demande (500)."
    );
    let court = Modele::disant(true, &["<think>hmm</think>A man looks up."]);
    assert_eq!(
        raison(ecrit(&court, &demande(&photo, &rien, "")).await),
        "Le modèle de chat a répondu trop court. Réessayez."
    );
    let lent = Modele::new(pret, vec![Err(Echec::Delai)]);
    assert!(matches!(
        ecrit(&lent, &demande(&photo, &rien, "")).await,
        Err(PasEcrit::Echec(Echec::Delai))
    ));
}

#[tokio::test]
async fn le_modele_local_ne_voit_pas_la_prise_d_avant_et_une_reponse_qui_la_redit_est_redemandee() {
    let suivant = "The old fisherman lets go of the net and stands up slowly, one hand on his knee. He turns towards the boat that leaves the pier and watches it go. The camera follows him up.";
    let (photo, fichier) = (json!({ "output": "photo" }), json!({ "output": "file" }));
    let d = Demande {
        secondes: 2.0,
        ..demande(&photo, &fichier, LONG)
    };
    let local = Modele::disant(true, &[suivant]);
    assert_eq!(ecrit(&local, &d).await.unwrap().prompt, suivant);
    let envoye = &local.demandes()[0]["corps"];
    assert_eq!(
        textes(&envoye["messages"]).last().unwrap(),
        "The shot lasts 2 seconds.\nWrite the prompt now."
    );
    assert_eq!(envoye["temperature"], 0.4);
    let redit = Modele::disant(true, &[LONG, suivant]);
    assert_eq!(ecrit(&redit, &d).await.unwrap().prompt, suivant);
    let second = redit.demandes()[1]["corps"].clone();
    let dit = textes(&second["messages"]).last().unwrap().clone();
    assert!(dit.starts_with("The shot lasts 2 seconds.\nAnother shot of the film shows the same people in the same place. Say precisely what is different in this one"));
    assert!(!dit.contains("for the story to go on"));
    assert_eq!(second["temperature"], 0.8);
    let distant = Modele::disant(false, &[&LONG.replace("at dawn", "at sunrise"), suivant]);
    assert_eq!(ecrit(&distant, &d).await.unwrap().prompt, suivant);
    assert!(
        textes(&distant.demandes()[0]["corps"]["messages"])
            .last()
            .unwrap()
            .contains("for the story to go on: An old fisherman sits")
    );
    let pret = EtatModele {
        pret: true,
        vision: true,
        local: true,
    };
    let corps = |texte: &str| {
        Ok(Reponse::Corps(
            json!({ "choices": [{ "message": { "content": texte } }] }),
        ))
    };
    for second in [
        Ok(Reponse::Refusee {
            statut: 500,
            texte: String::new(),
        }),
        corps("Too short."),
        corps(LONG),
    ] {
        let deux = Modele::new(pret, vec![corps(LONG), second]);
        assert_eq!(ecrit(&deux, &d).await.unwrap().prompt, LONG);
        assert_eq!(deux.demandes().len(), 2);
    }
    let premier = Modele::disant(true, &[LONG]);
    ecrit(&premier, &Demande { avant: "", ..d }).await.unwrap();
    assert_eq!(premier.demandes().len(), 1);
}

#[test]
fn deux_prompts_disent_la_meme_chose_quand_leurs_suites_de_trois_mots_sont_dans_l_autre() {
    let un = json!("An old fisherman sits on a wooden pier at dawn, mending a net. He lifts his eyes towards the sea.");
    assert_eq!(memes_mots(&un, &un), 1.0);
    assert_eq!(
        memes_mots(
            &un,
            &json!(
                "  AN OLD FISHERMAN sits on a wooden pier at dawn — mending a net! He lifts his eyes towards the sea  "
            )
        ),
        1.0
    );
    let autre = json!(
        "An old fisherman sits on a wooden pier at dawn. He stands up slowly and watches the boat leave, one hand raised."
    );
    assert!(memes_mots(&un, &autre) < 0.5);
    let plus = json!(format!(
        "{} The camera stays still while the mist rises over the water.",
        un.as_str().unwrap()
    ));
    assert_eq!(memes_mots(&un, &plus), 1.0);
    assert_eq!(
        memes_mots(
            &un,
            &json!("A red car drives fast through a city at night under the rain.")
        ),
        0.0
    );
    for aucun in [json!(""), Value::Null, json!("two words")] {
        assert_eq!(memes_mots(&un, &aucun), 0.0);
    }
}

#[tokio::test]
async fn animer_la_duree_est_au_modele_sur_une_derniere_ligne_dans_ses_bornes() {
    let durees = Durees {
        min: 2.0,
        max: 20.0,
        habituelle: 5.0,
    };
    let m = messages(
        &Plan {
            debut: A,
            secondes: 5.0,
            durees: Some(durees),
            ..Plan::default()
        },
        taches(),
    );
    assert_eq!(
        textes(&m),
        [
            "The picture the shot starts on:",
            "The shot lasts between 2 and 20 seconds: choose.\nWrite the prompt now."
        ]
    );
    assert!(consigne(&m).contains("Choose how long the shot lasts, between 2 and 20 seconds, for the action to be seen whole (about 5 seconds suits most actions), and write it after the prompt on a last line of its own: \"Seconds: <number>\"."));
    assert!(
        !consigne(&messages(
            &Plan {
                debut: A,
                secondes: 5.0,
                ..Plan::default()
            },
            taches()
        ))
        .contains("Choose how long")
    );
    assert_eq!(
        duree_de(&format!("{LONG}\nSeconds: 7"), &durees),
        (LONG.into(), Some(7.0))
    );
    assert_eq!(
        duree_de(&format!("{LONG} Seconds: 45"), &durees),
        (LONG.into(), Some(20.0))
    );
    assert_eq!(
        duree_de(&format!("{LONG}\n(Durée : 6,5 s)"), &durees),
        (LONG.into(), Some(6.5))
    );
    assert_eq!(duree_de(LONG, &durees), (LONG.into(), None));
    assert_eq!(
        duree_de(&format!("{LONG}\nſeconds: 7"), &durees).1,
        None,
        "« ſ » n'est pas un « s » pour JavaScript"
    );
    let photo = json!({ "output": "photo" });
    let rien = Value::Null;
    let d = Demande {
        durees: Some(durees),
        ..demande(&photo, &rien, "")
    };
    let choisit = Modele::disant(true, &[&format!("\"{LONG}\"\nSeconds: 8\n")]);
    assert_eq!(
        ecrit(&choisit, &d).await.unwrap(),
        Ecrit {
            prompt: LONG.into(),
            secondes: Some(8.0)
        }
    );
    let sans = Modele::disant(true, &[LONG]);
    assert_eq!(
        ecrit(&sans, &d).await.unwrap(),
        Ecrit {
            prompt: LONG.into(),
            secondes: None
        }
    );
}
