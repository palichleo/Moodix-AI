//! Les essais de tests/arrange.mjs, et ceux de tests/arrange-prompt.mjs qui ne se refont pas déjà, cas par cas,
//! dans la grille de rust/outils/comparer-passages.mjs (1 200 bobines tirées au hasard).

use serde_json::json;

use super::*;
use crate::passages::demande::EtatModele;
use crate::passages::demande::essais::Faux;

const C: &str = "11111111-1111-4111-8111-111111111111";

fn id(n: u32) -> String {
    format!("{n:08}-0000-4000-8000-000000000000")
}

fn prises() -> Vec<Value> {
    vec![
        json!({ "id": id(1), "conversationId": C, "mediaType": "image", "prompt": "A small red rocket on a launch pad in the desert at sunrise.", "parameters": {}, "outputs": [{ "take": 1 }] }),
        json!({ "id": id(2), "conversationId": C, "mediaType": "video", "prompt": "The red rocket lifts off in a burst of flame and white smoke.", "parameters": { "frames": 120, "fps": 24 }, "outputs": [{ "take": 2 }] }),
    ]
}

fn vide() -> Value {
    json!({ "schemaVersion": 1, "id": id(900), "name": "Sans titre", "format": "16:9", "width": 1280, "height": 720, "fps": 24, "plans": [], "sounds": [] })
}

const PLAN: &str = r#"{"say":"J’ai posé deux prises qui suivent la fusée.","add":[{"text":"Une petite fusée rouge décolle du désert à l’aube.","seconds":5,"link":"cut","start":"prise 1","end":null},{"text":"La fusée rouge traverse les nuages au-dessus du désert.","seconds":4,"link":"suite","start":null,"end":null},{"take":"la fusée"}]}"#;
const MOTS: &str = "Voici une belle idée : la fusée décolle, puis elle arrive sur la Lune.";
const RIEN: &str = r#"{"fill": [], "add": []}"#;

fn lu(texte: &str) -> Lu {
    lecture::lire(&json!(texte)).unwrap()
}

async fn arranger_avec(modele: &Faux, bobine: &Value, prises: &[Value], demande: &Value) -> Result<Arrange, PasDePlan> {
    let d = demande::Demande {
        bobine,
        prises,
        longueur_de: None,
        demande,
        avant: &[],
        preferences: "",
        plus: 40.0,
        simple: true,
        distribution: &[],
    };
    arranger(&d, modele, Duration::from_secs(90), None).await
}

fn raison(fait: Result<Arrange, PasDePlan>) -> String {
    match fait {
        Err(PasDePlan::Raison(probleme)) => probleme.texte(),
        Err(PasDePlan::Echec(echec)) => panic!("{echec:?}"),
        Ok(plan) => panic!("{plan:?}"),
    }
}

#[test]
fn chaque_motif_se_compile() {
    for motif in [
        demande::uuid(),
        demande::dernier_mot(),
        demande::fin_ponctuee(),
        demande::fin_de_phrase(),
        bobine::musique(),
        ailleurs::chiffres(),
        ailleurs::numero_dit(),
    ] {
        assert!(!motif.as_str().is_empty());
    }
}

#[tokio::test]
async fn un_modele_qui_n_est_pas_pret_n_est_rien_demande() {
    let faux = Faux::new(
        EtatModele {
            pret: false,
            vision: true,
            local: true,
        },
        vec![],
    );
    let fait = arranger_avec(&faux, &vide(), &prises(), &json!("invente la suite")).await;
    assert_eq!(raison(fait), "Le modèle de chat n’est pas prêt.");
    assert!(faux.demandes().is_empty());
}

#[tokio::test]
async fn un_plan_lu_a_la_premiere_reponse() {
    let faux = Faux::disant(true, &[PLAN]);
    let fait = arranger_avec(&faux, &vide(), &prises(), &json!("invente la suite"))
        .await
        .unwrap();
    assert_eq!(
        fait,
        Arrange {
            lu: lu(PLAN),
            essais: 1
        }
    );
    assert_eq!(
        (fait.lu.plan["add"].as_array().unwrap().len(), fait.lu.problemes.len()),
        (2, 1)
    );
    let corps = &faux.demandes()[0]["corps"];
    assert_eq!(
        corps.as_object().unwrap().keys().collect::<Vec<_>>(),
        [
            "messages",
            "stream",
            "max_tokens",
            "temperature",
            "reasoning_format",
            "chat_template_kwargs"
        ]
    );
    assert_eq!(
        (corps["max_tokens"].clone(), corps["temperature"].clone()),
        (json!(1500), json!(0.6))
    );
    assert!(!corps["messages"][0]["content"].as_str().unwrap().contains("fill"));
}

#[tokio::test]
async fn la_forme_simple_pour_le_modele_local_entiere_pour_un_autre_et_redemandee_ainsi() {
    for local in [true, false] {
        let faux = Faux::disant(local, &[MOTS, PLAN]);
        assert_eq!(
            arranger_avec(&faux, &vide(), &prises(), &json!("invente la suite"))
                .await
                .unwrap()
                .essais,
            2
        );
        let demandes = faux.demandes();
        let (premier, second) = (&demandes[0]["corps"]["messages"], &demandes[1]["corps"]["messages"]);
        assert_eq!(premier[0]["content"].as_str().unwrap().contains("fill"), !local);
        let attendu = demande::message_de_reprise("Moodix AI n’a pas rendu de plan lisible.", local);
        assert_eq!(second.as_array().unwrap().last().unwrap(), &attendu);
        let mut suite = premier.as_array().unwrap().clone();
        suite.push(json!({ "role": "assistant", "content": MOTS }));
        suite.push(attendu);
        assert_eq!(second, &Value::Array(suite));
    }
}

#[tokio::test]
async fn une_reponse_illisible_est_redemandee_une_fois_avec_ce_qu_elle_disait() {
    let pret = EtatModele {
        pret: true,
        vision: true,
        local: true,
    };
    let corps = |contenu: Value| Ok(Reponse::Corps(contenu));
    for (premiere, dit) in [
        (json!({ "choices": [{ "message": { "content": MOTS } }] }), MOTS),
        (json!({ "choices": [{ "message": { "content": RIEN } }] }), RIEN),
        (json!({ "choices": [] }), ""),
    ] {
        let faux = Faux::new(
            pret,
            vec![
                corps(premiere),
                corps(json!({ "choices": [{ "message": { "content": PLAN } }] })),
            ],
        );
        assert_eq!(
            arranger_avec(&faux, &vide(), &prises(), &json!("x")).await.unwrap(),
            Arrange {
                lu: lu(PLAN),
                essais: 2
            }
        );
        assert_eq!(
            faux.demandes()[1]["corps"]["messages"]
                .as_array()
                .unwrap()
                .iter()
                .rev()
                .nth(1)
                .unwrap()["content"],
            dit
        );
    }
    for (un, deux) in [(MOTS, RIEN), (RIEN, MOTS), (MOTS, MOTS)] {
        let faux = Faux::disant(true, &[un, deux, PLAN]);
        let fait = arranger_avec(&faux, &vide(), &prises(), &json!("x")).await;
        assert_eq!(
            raison(fait),
            "Moodix AI n’a pas rendu de plan lisible. Réessayez, ou dites-le autrement."
        );
        assert_eq!(faux.demandes().len(), 2);
    }
}

#[tokio::test]
async fn un_refus_est_dit_avec_son_statut_trop_lent_ou_arrete_rend_son_echec() {
    let pret = EtatModele {
        pret: true,
        vision: true,
        local: true,
    };
    let texte = |t: &str| Ok(Reponse::Corps(json!({ "choices": [{ "message": { "content": t } }] })));
    let refus = |statut| {
        Ok(Reponse::Refusee {
            statut,
            texte: String::new(),
        })
    };
    let faux = Faux::new(pret, vec![refus(503), texte(PLAN)]);
    assert_eq!(
        raison(arranger_avec(&faux, &vide(), &prises(), &json!("x")).await),
        "Le modèle de chat a refusé la demande (503)."
    );
    assert_eq!(faux.demandes().len(), 1);
    let faux = Faux::new(pret, vec![texte(MOTS), refus(429), texte(PLAN)]);
    assert_eq!(
        raison(arranger_avec(&faux, &vide(), &prises(), &json!("x")).await),
        "Le modèle de chat a refusé la demande (429)."
    );
    let faux = Faux::new(pret, vec![texte(MOTS), Err(Echec::Arretee)]);
    assert!(matches!(
        arranger_avec(&faux, &vide(), &prises(), &json!("x")).await,
        Err(PasDePlan::Echec(Echec::Arretee))
    ));
    let faux = Faux::new(pret, vec![Err(Echec::Autre("corps illisible".into()))]);
    assert!(matches!(
        arranger_avec(&faux, &vide(), &prises(), &json!("x")).await,
        Err(PasDePlan::Echec(Echec::Autre(_)))
    ));
}

#[tokio::test]
async fn les_demandes_d_avant_les_consignes_les_prises_et_leurs_longueurs_vont_dans_le_message() {
    let montree = json!({ "id": id(11), "at": 0, "kind": "video", "source": { "conversationId": C, "runId": id(2), "output": 0 }, "from": 0, "to": 5, "frame": "fit", "volume": 1 });
    let mut bobine = vide();
    bobine["plans"] = json!([montree]);
    let huit = |_: &Value| Some(8.0);
    let avant = [json!({ "request": "crée une vidéo sur le thème de l’espace", "say": "J’ai posé quatre prises." })];
    let p = prises();
    let demande = json!("invente la suite");
    let d = demande::Demande {
        bobine: &bobine,
        prises: &p,
        longueur_de: Some(&huit),
        demande: &demande,
        avant: &avant,
        preferences: "Des plans courts, en noir et blanc.",
        plus: 40.0,
        simple: true,
        distribution: &[],
    };
    let faux = Faux::disant(true, &[PLAN]);
    arranger(&d, &faux, Duration::from_secs(90), None).await.unwrap();
    let utilisateur = faux.demandes()[0]["corps"]["messages"][1]["content"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(
        utilisateur
            .contains("\n- « crée une vidéo sur le thème de l’espace » You answered: « J’ai posé quatre prises. »")
    );
    assert!(utilisateur.contains(
        "The user's standing instructions, which come first where they differ: Des plans courts, en noir et blanc."
    ));
    assert!(utilisateur.contains("video prise 2, shown from 0 to 5 s of its 8 s"));
    assert!(utilisateur.contains("prise 1, image: \"A small red rocket"));
    assert!(utilisateur.ends_with("« invente la suite »\nAnswer with the JSON plan only."));
    for vide_dit in [json!(""), json!("   \n "), Value::Null] {
        let faux = Faux::disant(true, &[PLAN]);
        arranger_avec(&faux, &vide(), &prises(), &vide_dit).await.unwrap();
        let message = faux.demandes()[0]["corps"]["messages"][1]["content"]
            .as_str()
            .unwrap()
            .to_string();
        assert!(message.ends_with("(no words: go on with the film)\nAnswer with the JSON plan only."));
    }
}

#[test]
fn aucun_identifiant_n_atteint_un_message_et_les_sons_ne_sont_jamais_listes() {
    let mut p = prises();
    p.push(json!({ "id": id(5), "conversationId": C, "mediaType": "audio", "prompt": "Slow synth.", "parameters": { "seconds": 30 }, "outputs": [{ "take": 5 }] }));
    p[0]["prompt"] = json!(format!("A rocket {} on a pad.", id(77)));
    let texte = demande::texte_de_bobine(&vide(), &p, None, 40.0, "pose la prise 5 et la prise 9", false);
    assert!(!texte.contains(&id(77)) && texte.contains("A rocket … on a pad."));
    assert!(!texte.contains("prise 5,"));
    assert!(texte.contains("A sound, which a plan cannot lay: prise 5."));
    assert!(texte.contains("Not in this project: prise 9."));
    assert!(texte.starts_with("The bobine is empty: what you add opens the film, and its first take is a cut."));
}

#[test]
fn la_piste_et_la_longueur_d_une_prise() {
    use bobine::{Piste, piste, secondes_de_prise};
    assert_eq!(
        piste(&json!({ "mediaType": "audio", "workflowName": "ACE-Step 1.5" })),
        Piste::Musique
    );
    assert_eq!(
        piste(&json!({ "mediaType": "audio", "workflowName": "Bruits", "parameters": { "seconds": 21 } })),
        Piste::Musique
    );
    assert_eq!(
        piste(&json!({ "mediaType": "audio", "workflowName": "Bruitſ muſique" })),
        Piste::Effets
    );
    assert_eq!(piste(&json!({ "mediaType": "object" })), Piste::Objet);
    assert_eq!(piste(&json!({})), Piste::Image);
    let suite = json!({ "parameters": { "frames": 241, "fps": 24, "continuation": { "sourceFrames": 241, "newFrames": 232 } } });
    assert_eq!(secondes_de_prise(Some(&suite)), Some(19.708));
    assert_eq!(
        secondes_de_prise(Some(&json!({ "parameters": { "seconds": "6" } }))),
        Some(6.0)
    );
    assert_eq!(secondes_de_prise(Some(&json!({ "parameters": {} }))), None);
}

#[tokio::test]
async fn un_plan_qui_manque_est_redemande_une_fois_et_la_duree_tenue() {
    const DEUX: &str = r#"{"asked":{"seconds":20,"shots":3,"reuse":[]},"say":"","add":[{"text":"Un phare.","seconds":10},{"take":"prise 2"}]}"#;
    const TROIS: &str = r#"{"say":"","add":[{"text":"Un phare.","seconds":5},{"text":"Une barque.","seconds":1},{"text":"L’aube.","seconds":5}]}"#;
    let demande = json!("Fais un film de vingt secondes en trois plans : un phare, une barque, puis l’aube.");
    let longueurs = |fait: &Arrange| {
        fait.lu.plan["add"]
            .as_array()
            .unwrap()
            .iter()
            .map(|a| a["seconds"].as_f64().unwrap())
            .collect::<Vec<_>>()
    };
    let modele = Faux::disant(true, &[DEUX, TROIS]);
    let fait = arranger_avec(&modele, &vide(), &prises(), &demande).await.unwrap();
    assert_eq!((fait.essais, longueurs(&fait)), (2, vec![9.1, 1.8, 9.1]));
    let demandes = modele.demandes();
    // La vidéo déjà faite reste montrée, sous un titre qui le dit.
    assert!(
        demandes[0]
            .to_string()
            .contains("lay one only if the request asks for it")
    );
    assert!(demandes[0].to_string().contains("video of 5 s"));
    let refus = demandes[1].to_string();
    assert!(refus.contains("asked.shots is 3 and your add has 2 takes.") && refus.contains("add lays prise 2"));
    // Après le second refus, la proposition passe telle quelle : pas de troisième demande.
    let modele = Faux::disant(true, &[DEUX, DEUX]);
    let fait = arranger_avec(&modele, &vide(), &prises(), &demande).await.unwrap();
    assert_eq!(
        (fait.lu.plan["add"].as_array().unwrap().len(), modele.demandes().len()),
        (2, 2)
    );
    // Sans `asked`, rien n'est tenu.
    let modele = Faux::disant(true, &[TROIS]);
    let fait = arranger_avec(&modele, &vide(), &prises(), &demande).await.unwrap();
    assert_eq!((fait.essais, longueurs(&fait)), (1, vec![5.0, 1.0, 5.0]));
}
