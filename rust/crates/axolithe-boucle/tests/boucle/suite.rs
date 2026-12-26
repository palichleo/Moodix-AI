//! La suite d'une création demandée (« une image, puis une autre »), un message écrit entre les deux : elle part après la
//! réponse à ce message, une fois, ou pas du tout quand le modèle, l'utilisateur ou la création en décident autrement.

use super::*;

pub(super) const QUESTION: &str = "Quelle est la capitale du Japon ?";

pub(super) fn dit(mots: &str) -> Ecrite {
    Ecrite::Morceaux(vec![texte(mots), fin("stop")])
}

/// La création suivante, sous un autre appel que la première.
pub(super) fn seconde() -> Ecrite {
    let mut morceau = appel(
        "create_image",
        &json!({"prompt": PROMPT.replace("lighthouse", "windmill")}),
    );
    morceau["choices"][0]["delta"]["tool_calls"][0]["id"] = json!("call_suite");
    Ecrite::Morceaux(vec![morceau, fin("tool_calls")])
}

/// Une image acceptée qui se fait, un message écrit pendant elle, et ce que le modèle répondra ensuite.
pub(super) async fn interrompue(creations: Arc<FaussesCreations>, ouvert: bool, ensuite: Vec<Ecrite>) -> Monde {
    let (monde, id) = un_tour_qui_propose(creations.clone()).await;
    *monde.modele.reponses.lock().unwrap() = ensuite;
    monde.modele.ouvert.store(ouvert, Ordering::SeqCst);
    generer(&monde, &id, PROPOSITION).await;
    creations.attendre_qu_elle_soit_suivie().await;
    monde.boucle.commencer(nouveau(QUESTION)).await.unwrap();
    monde
}

/// La même, faite dans son tour.
pub(super) async fn faite(ensuite: Vec<Ecrite>) -> Monde {
    let creations = Arc::new(FaussesCreations::default());
    let monde = interrompue(creations.clone(), false, ensuite).await;
    creations.finie.store(true, Ordering::SeqCst);
    monde
}

/// La même, laissée à la file, la réponse au message finie.
pub(super) async fn en_file(ensuite: Vec<Ecrite>) -> Monde {
    let monde = interrompue(Arc::new(a_leur_tour()), true, ensuite).await;
    attendre_les_demandes(&monde, 2).await;
    monde
}

/// La file a fini : son résultat est dans la conversation.
pub(super) async fn resultat_ecrit(monde: &Monde, resultat: Value) {
    let dossier = monde.services.historique_dossier.clone();
    monde
        .services
        .base
        .faire(move |connexion| {
            let mut lue = axolithe_store::conversations::lire(connexion, &dossier, CONVERSATION)?;
            lue["messages"][2]["content"] = json!(resultat.to_string());
            let entree = lue.as_object().cloned().unwrap_or_default();
            axolithe_store::conversations::enregistrer(
                connexion,
                &dossier,
                &entree,
                &axolithe_store::conversations::Options::default(),
            )
        })
        .await
        .unwrap();
    monde.boucle.enchainer(CONVERSATION.into(), None).await;
}

pub(super) fn reussie() -> Value {
    json!({"status": "success", "run_id": PRISE, "takes": [1]})
}

/// Cette réponse est dans la conversation, et la boucle au repos.
pub(super) async fn repondu(monde: &Monde, mots: &str) -> Vec<Value> {
    let gardes = attendre_que(mots, async || {
        let (gardes, incomplete) = messages(monde).await;
        let fini = !incomplete && gardes.last().is_some_and(|m| m["content"] == mots);
        if fini { Ok(gardes) } else { Err(json!(gardes)) }
    })
    .await;
    au_repos(monde).await;
    gardes
}

pub(super) fn demandes(monde: &Monde) -> usize {
    monde.modele.recus.lock().unwrap().len()
}

/// Plus aucune tâche ne tient les services, sauf ce monde et sa boucle. Une réponse s'écrit dans la conversation avant de
/// relire la boîte d'arrivée et ce qui doit la suivre : ce qu'un essai y changerait entre les deux, elle le prendrait.
async fn au_repos(monde: &Monde) {
    attendre_que("la boucle au repos", async || {
        let tenus = Arc::strong_count(&monde.services);
        if tenus == 2 { Ok(()) } else { Err(tenus) }
    })
    .await;
}

/// Rien d'autre n'est demandé au modèle, et aucune réponse ne tourne.
pub(super) async fn rien_ne_suit(monde: &Monde, demandees: usize) {
    tokio::time::sleep(Duration::from_millis(400)).await;
    assert_eq!(demandes(monde), demandees);
    assert_eq!(monde.boucle.en_cours().await, json!({"tours": []}));
}

/// Le tour de suite, qui attend l'accord de sa création.
pub(super) async fn proposee(monde: &Monde) -> Value {
    attendre_que("la suite proposée", async || {
        let tour = monde.boucle.de_la_conversation(CONVERSATION).await.unwrap_or_default();
        let attend = tour["suite"] == true && tour["attente"]["call"]["id"] == "call_suite";
        if attend { Ok(tour) } else { Err(tour) }
    })
    .await
}

#[tokio::test(flavor = "multi_thread")]
async fn la_suite_demandee_part_apres_la_reponse_au_message_ecrit_entre_temps() {
    let monde = faite(vec![dit("Tokyo."), seconde()]).await;
    let tour = proposee(&monde).await;
    let (gardes, _) = messages(&monde).await;
    let roles: Vec<&str> = gardes.iter().filter_map(|m| m["role"].as_str()).collect();
    assert_eq!(
        roles[..7],
        ["user", "assistant", "tool", "user", "assistant", "user", "assistant"],
        "{gardes:?}"
    );
    // La réponse déjà donnée reste la seule, avec son bilan à elle ; la note qui ouvre la suite est interne.
    assert_eq!(gardes[4]["content"], "Tokyo.");
    assert!(gardes[4].get("bilan").is_some(), "{gardes:?}");
    assert_eq!(
        (&gardes[5]["internal"], &gardes[5]["suite"]),
        (&json!(true), &json!(true))
    );
    assert!(
        gardes[5]["content"]
            .as_str()
            .unwrap()
            .contains("la suite demandée se fait")
    );
    assert_eq!(gardes[6]["tool_calls"][0]["id"], "call_suite");
    let recu = monde.modele.recus.lock().unwrap()[2]["messages"].clone();
    let recu = recu.as_array().unwrap();
    assert_eq!(recu[recu.len() - 2]["content"], "Tokyo.");
    let note = recu.last().unwrap()["content"].as_str().unwrap();
    assert!(
        note.starts_with("<axolithe_interface>\nAjouté par l’interface, pas par l’utilisateur."),
        "{note}"
    );
    // Refusée, elle ne revient pas : ni d'elle-même, ni après le message suivant.
    let id = tour["id"].as_str().unwrap();
    let refus = Decision::Refuser { carte: true };
    monde.boucle.decider(id, PROPOSITION.into(), refus).await.unwrap();
    attendre_l_etat(&monde.boucle, id, "fini").await;
    *monde.modele.reponses.lock().unwrap() = vec![dit("De rien.")];
    monde.boucle.commencer(nouveau("Merci")).await.unwrap();
    repondu(&monde, "De rien.").await;
    rien_ne_suit(&monde, 4).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn sans_rien_a_enchainer_la_conversation_et_la_page_n_en_voient_rien() {
    let monde = faite(vec![dit("Tokyo."), dit("rien")]).await;
    attendre_les_demandes(&monde, 3).await;
    rien_ne_suit(&monde, 3).await;
    let gardes = repondu(&monde, "Tokyo.").await;
    assert_eq!(gardes.len(), 5, "{gardes:?}");
    // Le fil n'a parlé que de deux tours : le premier, et la réponse au message.
    let mut suite = monde.services.fil.suivre(Some(0));
    let mut tours = std::collections::HashSet::new();
    while let Ok(axolithe_core::evenements::Recu::Evenement(evenement)) =
        tokio::time::timeout(Duration::from_millis(100), suite.prochain()).await
    {
        if evenement.donnees["quoi"] == "etat" {
            tours.insert(evenement.donnees["id"].to_string());
        }
    }
    assert_eq!(tours.len(), 2, "{tours:?}");
    *monde.modele.reponses.lock().unwrap() = vec![dit("De rien.")];
    monde.boucle.commencer(nouveau("Merci")).await.unwrap();
    repondu(&monde, "De rien.").await;
    rien_ne_suit(&monde, 4).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn laissee_a_la_file_elle_est_suivie_quand_son_resultat_arrive() {
    let monde = en_file(vec![dit("Tokyo."), seconde()]).await;
    repondu(&monde, "Tokyo.").await;
    rien_ne_suit(&monde, 2).await;
    resultat_ecrit(&monde, reussie()).await;
    proposee(&monde).await;
    // Dit une seconde fois (la file relit ses lignes), le résultat ne relance rien.
    monde.boucle.enchainer(CONVERSATION.into(), None).await;
    assert_eq!(demandes(&monde), 3);
}

#[tokio::test(flavor = "multi_thread")]
async fn ratee_ou_arretee_rien_ne_la_suit_meme_refaite() {
    for perdue in [json!({"status": "error"}), json!({"status": "cancelled"})] {
        let monde = en_file(vec![dit("Tokyo."), seconde()]).await;
        repondu(&monde, "Tokyo.").await;
        resultat_ecrit(&monde, perdue).await;
        resultat_ecrit(&monde, reussie()).await;
        rien_ne_suit(&monde, 2).await;
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn arreter_la_reponse_annule_aussi_la_suite() {
    let monde = en_file(vec![Ecrite::Jamais, seconde()]).await;
    let tour = attendre_que("la réponse en cours", async || {
        monde.boucle.de_la_conversation(CONVERSATION).await.ok_or("aucune")
    })
    .await;
    let id = tour["id"].as_str().unwrap();
    monde.boucle.arreter(id).await.unwrap();
    attendre_l_etat(&monde.boucle, id, "interrompu").await;
    *monde.modele.reponses.lock().unwrap() = vec![dit("Me revoilà."), seconde()];
    monde.boucle.commencer(nouveau("Tu es là ?")).await.unwrap();
    repondu(&monde, "Me revoilà.").await;
    resultat_ecrit(&monde, reussie()).await;
    rien_ne_suit(&monde, 3).await;
}

/// Le modèle cherche encore ce qui doit suivre quand l'utilisateur écrit : sa réponse d'abord, la suite reste due.
#[tokio::test(flavor = "multi_thread")]
async fn un_message_passe_devant_la_suite_sans_la_perdre() {
    let monde = faite(vec![
        dit("Tokyo."),
        Ecrite::Jamais,
        dit("Trente-huit millions."),
        seconde(),
    ])
    .await;
    attendre_les_demandes(&monde, 3).await;
    assert_eq!(
        monde.boucle.de_la_conversation(CONVERSATION).await,
        None,
        "encore cachée"
    );
    let vue = monde.boucle.commencer(nouveau("Combien d'habitants ?")).await.unwrap();
    assert!(vue.get("enAttente").is_none(), "{vue}");
    proposee(&monde).await;
    let (gardes, _) = messages(&monde).await;
    assert_eq!(gardes[5]["content"], "Combien d'habitants ?", "{gardes:?}");
    assert_eq!(gardes[6]["content"], "Trente-huit millions.");
    assert_eq!(gardes[8]["tool_calls"][0]["id"], "call_suite");
}

/// L'historique éteint, la conversation n'est que dans la réponse qui la tient : la suite la trouve là, avec le résultat venu
/// de la file.
#[tokio::test(flavor = "multi_thread")]
async fn sans_historique_la_suite_part_aussi() {
    let creations = Arc::new(a_leur_tour());
    let (monde, id) = un_tour_qui_propose(creations.clone()).await;
    monde.boucle.arreter(&id).await.unwrap();
    attendre_l_etat(&monde.boucle, &id, "interrompu").await;
    *monde.modele.reponses.lock().unwrap() = vec![
        Ecrite::Morceaux(vec![
            appel("create_image", &json!({"prompt": PROMPT})),
            fin("tool_calls"),
        ]),
        dit("Tokyo."),
        seconde(),
    ];
    let sans = |mots: &str| Nouveau {
        historique: false,
        messages: Some(Vec::new()),
        ..nouveau(mots)
    };
    let vue = monde.boucle.commencer(sans("Un phare, puis un moulin")).await.unwrap();
    let id = vue["id"].as_str().unwrap().to_string();
    attendre_la_proposition(&monde, &id, PROPOSITION).await;
    monde.modele.ouvert.store(true, Ordering::SeqCst);
    generer(&monde, &id, PROPOSITION).await;
    creations.attendre_qu_elle_soit_suivie().await;
    monde.boucle.commencer(sans(QUESTION)).await.unwrap();
    attendre_les_demandes(&monde, 3).await;
    let venu = (APPEL.to_string(), reussie().to_string());
    monde.boucle.enchainer(CONVERSATION.into(), Some(venu)).await;
    proposee(&monde).await;
    let recu = monde.modele.recus.lock().unwrap()[3]["messages"].to_string();
    assert!(recu.contains(PRISE) && recu.contains("Tokyo."), "{recu}");
}
