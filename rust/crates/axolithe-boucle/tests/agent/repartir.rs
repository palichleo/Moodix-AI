//! Repartir du dernier message : ce que « Régénérer » et « Modifier » laissent de la conversation, et rien ne s'y perd.

use axolithe_boucle::conduite::Modifier;
use axolithe_core::Code;

use super::*;

/// La conversation telle qu'une page l'enregistre ; `incomplete` : son dernier message attend dans la saisie.
async fn garder(monde: &Monde, messages: Value, incomplete: bool) {
    let entree = json!({"id": CONVERSATION, "projectId": "inbox", "incomplete": incomplete, "messages": messages});
    let dossier = monde.services.historique_dossier.clone();
    let options = axolithe_store::conversations::Options::default();
    let ecrire =
        move |c: &mut _| axolithe_store::conversations::enregistrer(c, &dossier, entree.as_object().unwrap(), &options);
    monde.services.base.faire(ecrire).await.unwrap();
}

fn vous(mots: &str) -> Value {
    json!({"role": "user", "content": mots})
}

fn axolithe(mots: &str) -> Value {
    json!({"role": "assistant", "content": mots})
}

/// Le message jamais parti (repris par « Modifier », l'envoi raté ensuite) est celui qui repart, pas celui d'avant.
#[tokio::test(flavor = "multi_thread")]
async fn regenerer_renvoie_le_message_jamais_parti_et_garde_la_reponse_d_avant() {
    let monde = monde(vec![vec![texte("Deux."), fin("stop")]]);
    garder(&monde, json!([vous("Un ?"), axolithe("Un."), vous("Deux ?")]), true).await;
    let regenerer = Nouveau {
        regenerer: true,
        ..nouveau("")
    };
    let vue = monde.boucle.commencer(regenerer).await.unwrap();
    attendre_l_etat(&monde.boucle, vue["id"].as_str().unwrap(), "fini").await;
    assert_eq!(
        echanges(&monde).await,
        ["user : Un ?", "assistant : Un.", "user : Deux ?", "assistant : Deux."]
    );
}

/// Une réponse coupée par la limite du modèle de cet ordinateur : « Régénérer » redemande la même chose, comme si elle n'avait
/// pas eu lieu. Le modèle ne lit rien d'elle, la nouvelle la remplace, et sa note part avec elle.
#[tokio::test(flavor = "multi_thread")]
async fn regenerer_une_reponse_coupee_repart_de_la_meme_demande() {
    let monde = monde_a_fenetre(
        vec![
            vec![texte("Il était une"), fin("length")],
            vec![texte("Il était une fois."), fin("stop")],
        ],
        Some(65_536),
        true,
    );
    let coupee = un_tour_qui_finit(&monde, "Raconte.").await;
    assert_ne!(coupee["note"].as_str().unwrap_or_default(), "", "{coupee}");
    let regenerer = Nouveau {
        regenerer: true,
        ..nouveau("Raconte.")
    };
    let vue = monde.boucle.commencer(regenerer).await.unwrap();
    let entiere = attendre_l_etat(&monde.boucle, vue["id"].as_str().unwrap(), "fini").await;
    assert_eq!(entiere["note"].as_str().unwrap_or_default(), "", "{entiere}");
    let recus = monde.modele.recus.lock().unwrap().clone();
    assert_eq!(recus.len(), 2);
    for quoi in ["messages", "max_tokens", "chat_template_kwargs"] {
        assert_eq!(recus[0][quoi], recus[1][quoi], "{quoi}");
    }
    assert_eq!(
        echanges(&monde).await,
        ["user : Raconte.", "assistant : Il était une fois."]
    );
}

/// Un message jamais parti, repris dans la saisie d'une fenêtre : celle-ci le renvoie, changé ; une autre, qui le montre dans son
/// fil, en envoie un différent et il reste dans la conversation.
#[tokio::test(flavor = "multi_thread")]
async fn un_message_en_attente_reste_quand_une_autre_fenetre_en_envoie_un() {
    for (au_fil, dit, attendus) in [
        (true, "Trois ?", vec!["user : Deux ?", "user : Trois ?"]),
        (false, "Deux, vraiment ?", vec!["user : Deux, vraiment ?"]),
    ] {
        let monde = monde(vec![vec![texte("Voilà."), fin("stop")]]);
        garder(&monde, json!([vous("Un ?"), axolithe("Un."), vous("Deux ?")]), true).await;
        let message = Nouveau { au_fil, ..nouveau(dit) };
        let vue = monde.boucle.commencer(message).await.unwrap();
        attendre_l_etat(&monde.boucle, vue["id"].as_str().unwrap(), "fini").await;
        let mut tout = vec!["user : Un ?", "assistant : Un."];
        tout.extend(attendus);
        tout.push("assistant : Voilà.");
        assert_eq!(echanges(&monde).await, tout);
    }
}

/// Un message attend dans la saisie quand une lecture finit : Axolithe ne reprend pas seul par-dessus lui. L'avis part avec le
/// message suivant, et la conversation garde celui qui attend.
#[tokio::test(flavor = "multi_thread")]
async fn un_message_repris_dans_la_saisie_reste_quand_axolithe_reprendrait_seul() {
    let monde = monde(vec![
        vec![texte("Un."), fin("stop")],
        vec![texte("Le total est de 12 €."), fin("stop")],
    ]);
    un_tour(&monde, "Fais le total.").await;
    garder(
        &monde,
        json!([vous("Fais le total."), axolithe("Un."), vous("Et en dollars ?")]),
        true,
    )
    .await;
    let depot = |c: &mut _| axolithe_store::arrivees::deposer_un_avis(c, CONVERSATION, 1, "Tout est lu.", true);
    monde.services.base.faire(depot).await.unwrap();
    monde.boucle.programme_fini(CONVERSATION.into()).await;
    tokio::time::sleep(Duration::from_millis(400)).await;
    assert_eq!(messages(&monde).await.last().unwrap()["content"], "Et en dollars ?");
    assert!(incomplete(&monde).await);
    un_tour(&monde, "Et en euros ?").await;
    let gardes = messages(&monde).await;
    let dits: Vec<&str> = gardes
        .iter()
        .filter_map(|message| message["content"].as_str())
        .collect();
    assert_eq!(
        dits,
        [
            "Fais le total.",
            "Un.",
            "Tout est lu.",
            "Et en euros ?",
            "Le total est de 12 €."
        ]
    );
}

/// Arrêté avant son premier mot, un message revient dans la saisie, et ce qu'Axolithe finit de lire le rappelle quand même : la
/// conversation garde les deux.
#[tokio::test(flavor = "multi_thread")]
async fn un_message_rendu_reste_quand_axolithe_reprend_seul() {
    let monde = monde(vec![
        vec![json!({"attendre": true}), texte("Je lis."), fin("stop")],
        vec![texte("Le total est de 12 €."), fin("stop")],
    ]);
    let vue = monde.boucle.commencer(nouveau("Fais le total.")).await.unwrap();
    let id = vue["id"].as_str().unwrap();
    attendre_la_demande(&monde, 0).await;
    monde.boucle.arreter(id).await.unwrap();
    assert_eq!(
        attendre_l_etat(&monde.boucle, id, "interrompu").await["fin"]["rendu"],
        true
    );
    let depot = |c: &mut _| axolithe_store::arrivees::deposer_un_avis(c, CONVERSATION, 1, "Tout est lu.", true);
    monde.services.base.faire(depot).await.unwrap();
    monde.boucle.programme_fini(CONVERSATION.into()).await;
    let gardes = attendre_que("la réponse à la fin de la lecture", async || {
        let gardes = messages(&monde).await;
        let dernier = gardes.last().unwrap()["content"] == "Le total est de 12 €.";
        if dernier { Ok(gardes) } else { Err(json!(gardes)) }
    })
    .await;
    assert_eq!(gardes[0]["content"], "Fais le total.");
}

const REMISE: &str = "Note from Axolithe, not written by the user: the user undid…";

fn modifier(mots: &str, revision: Option<i64>) -> Modifier {
    Modifier {
        conversation: CONVERSATION.into(),
        message: vous(mots),
        revision,
        historique: true,
        messages: None,
    }
}

fn revision(monde: &Monde) -> i64 {
    let resume = axolithe_store::conversations::resume_de(&monde.services.base.tenir(), CONVERSATION).unwrap();
    resume.unwrap()["revision"].as_i64().unwrap()
}

/// Sa réponse part, ce qui reste vrai non ; le message est le dernier, pas parti, et l'envoyer de nouveau ne le double pas.
#[tokio::test(flavor = "multi_thread")]
async fn modifier_rend_le_message_a_la_saisie_et_garde_ce_qui_reste_vrai() {
    let monde = monde(vec![vec![texte("Deux."), fin("stop")]]);
    let note = json!({"role": "user", "internal": true, "content": REMISE});
    let deux = [
        vous("Un ?"),
        axolithe("Un."),
        vous("Deux ?"),
        axolithe("Hein ?"),
        note.clone(),
        axolithe("Deux."),
    ];
    garder(&monde, json!(deux), false).await;
    let avant = revision(&monde);
    let rendue = monde.boucle.modifier(modifier("Deux ?", Some(avant))).await.unwrap();
    let attendus = [vous("Un ?"), axolithe("Un."), note, vous("Deux ?")];
    assert_eq!(
        (&rendue["messages"], &rendue["revision"]),
        (&json!(attendus), &json!(avant + 1))
    );
    assert_eq!(messages(&monde).await, attendus);
    assert!(incomplete(&monde).await);
    // Les autres fenêtres l'apprennent ; de ce qui est parti, il ne reste pas un octet.
    let dite = dit_sur_le_fil(&monde).await.pop().unwrap();
    assert_eq!(
        (&dite["id"], &dite["revision"]),
        (&json!(CONVERSATION), &json!(avant + 1))
    );
    {
        let connexion = monde.services.base.tenir();
        let fichier = connexion.path().unwrap();
        for octets in [std::fs::read(fichier), std::fs::read(format!("{fichier}-wal"))] {
            assert!(!octets.unwrap_or_default().windows(6).any(|bout| bout == b"Hein ?"));
        }
    }

    un_tour(&monde, "Deux, plutôt ?").await;
    assert_eq!(
        echanges(&monde).await,
        [
            "user : Un ?",
            "assistant : Un.",
            "user : Deux, plutôt ?",
            "assistant : Deux."
        ]
    );
}

/// La page d'une autre fenêtre ne tient plus la même conversation, ou son message n'est jamais arrivé ici : rien ne change.
#[tokio::test(flavor = "multi_thread")]
async fn repartir_d_une_conversation_changee_ailleurs_ne_change_rien() {
    let monde = monde(vec![vec![texte("Jamais."), fin("stop")]]);
    let tous = json!([vous("Un ?"), axolithe("Un."), vous("Deux ?"), axolithe("Deux.")]);
    garder(&monde, tous.clone(), false).await;
    let la = revision(&monde);
    for (mots, tenue) in [
        ("Deux ?", Some(la - 1)),
        ("Un ?", Some(la)),
        ("Trois ?", Some(la)),
        ("Trois ?", None),
    ] {
        let refus = monde.boucle.modifier(modifier(mots, tenue)).await.unwrap_err();
        assert_eq!(
            (refus.code, refus.drapeaux.perime),
            (Code::ConversationPerimee, true),
            "{mots}"
        );
        let regenerer = Nouveau {
            regenerer: true,
            revision: tenue,
            ..nouveau(mots)
        };
        assert!(
            monde.boucle.commencer(regenerer).await.unwrap_err().drapeaux.perime,
            "{mots}"
        );
    }
    assert_eq!((json!(messages(&monde).await), revision(&monde)), (tous, la));
    assert!(monde.modele.recus.lock().unwrap().is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn rien_ne_se_reprend_pendant_une_reponse_ni_dans_une_conversation_absente() {
    let monde = monde(vec![vec![json!({"attendre": true}), texte("Un."), fin("stop")]]);
    let absente = monde.boucle.modifier(modifier("Un ?", None)).await.unwrap_err();
    assert_eq!(absente.code, Code::ConversationOuImageIntrouvable);
    let vue = monde.boucle.commencer(nouveau("Un ?")).await.unwrap();
    attendre_la_demande(&monde, 0).await;
    let refus = monde.boucle.modifier(modifier("Un ?", None)).await.unwrap_err();
    assert_eq!(refus.code, Code::BoucleTourEnCours);
    monde.modele.porte.notify_one();
    attendre_l_etat(&monde.boucle, vue["id"].as_str().unwrap(), "fini").await;
    assert_eq!(echanges(&monde).await, ["user : Un ?", "assistant : Un."]);
}

/// L'historique éteint : la page donne sa conversation, rien ne s'écrit, et la page rechargée la relit reprise.
#[tokio::test(flavor = "multi_thread")]
async fn sans_historique_modifier_et_regenerer_partent_de_ce_que_la_page_tient() {
    let monde = monde(vec![
        vec![texte("Un."), fin("stop")],
        vec![texte("Un, encore."), fin("stop")],
    ]);
    let sans = |regenerer: bool, messages: Vec<Value>| Nouveau {
        historique: false,
        messages: Some(messages),
        regenerer,
        ..nouveau("Un ?")
    };
    let vue = monde.boucle.commencer(sans(false, Vec::new())).await.unwrap();
    attendre_l_etat(&monde.boucle, vue["id"].as_str().unwrap(), "fini").await;
    let page = vec![vous("Un ?"), axolithe("Un.")];
    let vue = monde.boucle.commencer(sans(true, page)).await.unwrap();
    assert_eq!(vue["conversation"]["messages"], json!([vous("Un ?")]));
    attendre_l_etat(&monde.boucle, vue["id"].as_str().unwrap(), "fini").await;
    let page = vec![vous("Un ?"), axolithe("Un, encore.")];
    let reprise = Modifier {
        historique: false,
        messages: Some(page),
        ..modifier("Un ?", None)
    };
    let rendue = monde.boucle.modifier(reprise).await.unwrap();
    assert_eq!(
        (&rendue["messages"], &rendue["revision"]),
        (&json!([vous("Un ?")]), &Value::Null)
    );
    let gardee = monde.boucle.gardee(CONVERSATION).await.unwrap();
    assert_eq!(
        (&gardee["messages"], &gardee["incomplete"]),
        (&json!([vous("Un ?")]), &json!(true))
    );
    let resume = axolithe_store::conversations::resume_de(&monde.services.base.tenir(), CONVERSATION).unwrap();
    assert_eq!(resume, None);
}
