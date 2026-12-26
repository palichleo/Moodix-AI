//! La suite d'une création et ce qui la devance : un message écrit pendant son passage caché a sa réponse, tout de suite et
//! toujours ; la suite n'est ni perdue, ni faite deux fois, ni faite après un « Interrompre ».

use super::suite::{
    QUESTION, demandes, dit, en_file, faite, interrompue, proposee, repondu, resultat_ecrit, reussie, rien_ne_suit,
    seconde,
};
use super::*;

const AUTRE: &str = "Combien d'habitants ?";
const REPONSE: &str = "Trente-huit millions.";

/// `ecrite`, donnée au signal.
fn au_signal(ecrite: Ecrite) -> (Arc<tokio::sync::Notify>, Ecrite) {
    let signal = Arc::new(tokio::sync::Notify::new());
    let Ecrite::Morceaux(morceaux) = ecrite else {
        panic!("des morceaux")
    };
    (signal.clone(), Ecrite::Apres(signal, morceaux))
}

/// La conversation, la réponse au message écrite.
async fn avec_sa_reponse(monde: &Monde) -> Vec<Value> {
    attendre_que("la réponse au message", async || {
        let (gardes, _) = messages(monde).await;
        let repondu = gardes.iter().any(|m| m["content"] == REPONSE);
        if repondu { Ok(gardes) } else { Err(json!(gardes)) }
    })
    .await
}

/// Le message, sa réponse et rien d'autre à la suite de la première.
async fn a_sa_reponse(monde: &Monde) {
    let gardes = avec_sa_reponse(monde).await;
    assert_eq!(gardes[4]["content"], "Tokyo.", "{gardes:?}");
    assert_eq!(gardes[5]["content"], AUTRE, "{gardes:?}");
    assert_eq!(gardes[6]["content"], REPONSE, "{gardes:?}");
}

async fn changer(
    monde: &Monde,
    change: impl FnOnce(&mut rusqlite::Connection) -> Result<(), Probleme> + Send + 'static,
) {
    monde.services.base.faire(change).await.unwrap();
}

/// Le modèle se charge pour le passage caché, et rien n'arrête un chargement : le message n'attend pas dix secondes, et ne
/// reste pas en attente pour toujours.
#[tokio::test(flavor = "multi_thread")]
async fn un_message_n_attend_pas_un_passage_cache_qui_ne_s_arrete_pas() {
    let (signal, tokyo) = au_signal(dit("Tokyo."));
    let monde = faite(vec![tokyo, dit(REPONSE), seconde()]).await;
    attendre_les_demandes(&monde, 2).await;
    monde.modele.se_charge.store(true, Ordering::SeqCst);
    signal.notify_one();
    attendre_que("le passage caché attend le modèle", async || {
        let attendu = monde.modele.attendu.load(Ordering::SeqCst);
        if attendu == 1 { Ok(()) } else { Err(attendu) }
    })
    .await;
    let vue = tokio::time::timeout(Duration::from_secs(5), monde.boucle.commencer(nouveau(AUTRE)))
        .await
        .expect("pris tout de suite")
        .unwrap();
    assert!(vue.get("enAttente").is_none(), "{vue}");
    monde.modele.se_charge.store(false, Ordering::SeqCst);
    a_sa_reponse(&monde).await;
    proposee(&monde).await;
    assert_eq!(demandes(&monde), 4);
}

/// Un message refuse la proposition qui attendait ; son tour finit, une autre suite était due et part au même moment que
/// lui : elle a déjà demandé le modèle, ou pas encore.
#[tokio::test(flavor = "multi_thread")]
async fn un_message_passe_devant_la_suite_que_son_refus_fait_partir() {
    let monde = faite(vec![seconde(), Ecrite::Jamais]).await;
    *monde.modele.gardee.lock().unwrap() = Some((AUTRE, dit(REPONSE)));
    attendre_que("la seconde image proposée", async || {
        let tour = monde.boucle.de_la_conversation(CONVERSATION).await.unwrap_or_default();
        if tour["etat"] == "attente" { Ok(()) } else { Err(tour) }
    })
    .await;
    let vue = monde.boucle.commencer(nouveau(AUTRE)).await.unwrap();
    assert!(vue.get("enAttente").is_none(), "{vue}");
    avec_sa_reponse(&monde).await;
}

/// Un message resté en attente (sa réponse d'avant a échoué) : le passage caché ne le prend pas pour le taire.
#[tokio::test(flavor = "multi_thread")]
async fn un_message_reste_en_attente_n_est_jamais_pris_par_un_passage_cache() {
    let monde = en_file(vec![dit("Tokyo."), dit("rien")]).await;
    repondu(&monde, "Tokyo.").await;
    let depose = json!({"message": {"role": "user", "content": AUTRE}});
    changer(&monde, move |c| {
        axolithe_store::arrivees::deposer(c, CONVERSATION, &depose).map(drop)
    })
    .await;
    resultat_ecrit(&monde, reussie()).await;
    rien_ne_suit(&monde, 2).await;
    let la = monde
        .services
        .base
        .faire(|c| axolithe_store::arrivees::en_attente(c, CONVERSATION))
        .await
        .unwrap();
    assert_eq!(la.len(), 1);
}

/// L'historique éteint, la conversation que tenait le passage caché n'est nulle part ailleurs.
#[tokio::test(flavor = "multi_thread")]
async fn sans_historique_le_message_qui_passe_devant_retrouve_la_conversation() {
    let creations = Arc::new(FaussesCreations::default());
    let (monde, id) = un_tour_qui_propose(creations.clone()).await;
    monde.boucle.arreter(&id).await.unwrap();
    attendre_l_etat(&monde.boucle, &id, "interrompu").await;
    let image = appel("create_image", &json!({"prompt": PROMPT}));
    *monde.modele.reponses.lock().unwrap() = vec![
        Ecrite::Morceaux(vec![image, fin("tool_calls")]),
        dit("Tokyo."),
        Ecrite::Jamais,
        dit(REPONSE),
        seconde(),
    ];
    let sans = |mots: &str, messages: Option<Vec<Value>>| Nouveau {
        historique: false,
        messages,
        ..nouveau(mots)
    };
    let vue = monde
        .boucle
        .commencer(sans("Un phare, puis un moulin", Some(Vec::new())))
        .await
        .unwrap();
    let id = vue["id"].as_str().unwrap().to_string();
    attendre_la_proposition(&monde, &id, PROPOSITION).await;
    generer(&monde, &id, PROPOSITION).await;
    creations.attendre_qu_elle_soit_suivie().await;
    monde.boucle.commencer(sans(QUESTION, None)).await.unwrap();
    creations.finie.store(true, Ordering::SeqCst);
    attendre_les_demandes(&monde, 4).await;
    monde.boucle.commencer(sans(AUTRE, None)).await.unwrap();
    proposee(&monde).await;
    let recu = monde.modele.recus.lock().unwrap()[4]["messages"].to_string();
    for attendu in ["Un phare, puis un moulin", PRISE, "Tokyo.", AUTRE] {
        assert!(recu.contains(attendu), "{attendu} manque : {recu}");
    }
}

/// La conversation, écrite par quelqu'un d'autre : une nouvelle révision.
async fn recrire(monde: &Monde) {
    let dossier = monde.services.historique_dossier.clone();
    changer(monde, move |c| {
        let lue = axolithe_store::conversations::lire(c, &dossier, CONVERSATION)?;
        let options = axolithe_store::conversations::Options::default();
        axolithe_store::conversations::enregistrer(c, &dossier, lue.as_object().unwrap(), &options).map(drop)
    })
    .await;
}

/// Une autre création de la file s'écrit dans la conversation pendant le passage caché : il la relit, et la suite part, une
/// fois.
#[tokio::test(flavor = "multi_thread")]
async fn ecrite_ailleurs_pendant_le_passage_cache_la_suite_part_quand_meme() {
    let (signal, premiere) = au_signal(seconde());
    let monde = faite(vec![dit("Tokyo."), premiere, seconde()]).await;
    attendre_les_demandes(&monde, 3).await;
    recrire(&monde).await;
    signal.notify_one();
    proposee(&monde).await;
    assert_eq!(demandes(&monde), 4);
    let (gardes, _) = messages(&monde).await;
    let notes = gardes.iter().filter(|m| m["suite"] == true).count();
    assert_eq!(notes, 1, "{gardes:?}");
}

async fn effacer(monde: &Monde) {
    changer(monde, |c| {
        let raison = axolithe_store::conversations::Raison::Utilisateur;
        axolithe_store::conversations::mettre_a_la_corbeille(c, CONVERSATION, raison, "essai").map(drop)
    })
    .await;
}

/// Elle reste à la corbeille, et rien n'y tourne.
async fn absente(monde: &Monde) {
    tokio::time::sleep(Duration::from_millis(400)).await;
    assert_eq!(monde.boucle.en_cours().await, json!({"tours": []}));
    let la = monde
        .services
        .base
        .faire(|c| axolithe_store::conversations::resume_de(c, CONVERSATION))
        .await
        .unwrap();
    assert_eq!(la, None);
}

/// Effacée juste avant que le passage caché ne commence, pendant lui, ou pendant que sa création attend l'accord : rien ne la
/// fait revenir, rien n'est créé.
#[tokio::test(flavor = "multi_thread")]
async fn effacee_elle_ne_revient_pas_et_rien_ne_suit() {
    let (signal, premiere) = au_signal(seconde());
    let monde = faite(vec![dit("Tokyo."), premiere, seconde()]).await;
    attendre_les_demandes(&monde, 3).await;
    effacer(&monde).await;
    signal.notify_one();
    absente(&monde).await;

    let copies = (
        Arc::<tokio::sync::Notify>::default(),
        Arc::<tokio::sync::Notify>::default(),
    );
    let creations = Arc::new(FaussesCreations {
        copies: Some(copies.clone()),
        ..FaussesCreations::default()
    });
    let monde = interrompue(creations.clone(), false, vec![dit("Tokyo."), seconde()]).await;
    creations.finie.store(true, Ordering::SeqCst);
    copies.0.notified().await;
    effacer(&monde).await;
    copies.1.notify_one();
    absente(&monde).await;
    assert_eq!(demandes(&monde), 2);

    let creations = Arc::new(FaussesCreations::default());
    let monde = interrompue(creations.clone(), false, vec![dit("Tokyo."), seconde()]).await;
    creations.finie.store(true, Ordering::SeqCst);
    let tour = proposee(&monde).await;
    effacer(&monde).await;
    let refus = Decision::Refuser { carte: true };
    let _ = monde
        .boucle
        .decider(tour["id"].as_str().unwrap(), PROPOSITION.into(), refus)
        .await;
    absente(&monde).await;
    assert_eq!(creations.demandees.lock().unwrap().len(), 1, "la première image seule");
}

/// Changée de projet depuis la demande, puis pendant le passage caché : la suite se fait dans le projet où elle est.
#[tokio::test(flavor = "multi_thread")]
async fn deplacee_la_suite_se_fait_dans_son_nouveau_projet() {
    let deplacer = async |monde: &Monde, nom: &str| {
        let projet = json!({"name": nom});
        let change = move |c: &mut rusqlite::Connection| {
            let projet = axolithe_store::projets::enregistrer(c, projet.as_object().unwrap())?;
            let projet = projet["id"].as_str().unwrap().to_string();
            axolithe_store::conversations::changer_de_projet(c, CONVERSATION, &projet)?;
            Ok(projet)
        };
        monde.services.base.faire(change).await.unwrap()
    };
    let (signal, premiere) = au_signal(seconde());
    let monde = en_file(vec![dit("Tokyo."), premiere, seconde()]).await;
    repondu(&monde, "Tokyo.").await;
    deplacer(&monde, "Voyages").await;
    resultat_ecrit(&monde, reussie()).await;
    attendre_les_demandes(&monde, 3).await;
    let japon = deplacer(&monde, "Japon").await;
    signal.notify_one();
    let id = proposee(&monde).await["id"].as_str().unwrap().to_string();
    let ligne = monde
        .services
        .base
        .faire(move |c| axolithe_store::tours::lire(c, &id))
        .await;
    assert_eq!(ligne.unwrap().unwrap().json["projet"], japon);
    let la = monde
        .services
        .base
        .faire(|c| axolithe_store::conversations::projet_de(c, CONVERSATION))
        .await;
    assert_eq!(la.unwrap(), Some(japon));
}

/// Ce que la réponse a dit pendant que le passage se préparait compte : il est jugé sur la conversation telle qu'elle est.
#[tokio::test(flavor = "multi_thread")]
async fn la_note_cite_ce_qui_a_ete_ecrit_pendant_que_la_suite_se_preparait() {
    let copies = (
        Arc::<tokio::sync::Notify>::default(),
        Arc::<tokio::sync::Notify>::default(),
    );
    let creations = Arc::new(FaussesCreations {
        copies: Some(copies.clone()),
        ..FaussesCreations::default()
    });
    let monde = interrompue(creations.clone(), false, vec![dit("Tokyo."), dit(REPONSE), dit("rien")]).await;
    creations.finie.store(true, Ordering::SeqCst);
    copies.0.notified().await;
    monde.boucle.commencer(nouveau(AUTRE)).await.unwrap();
    a_sa_reponse(&monde).await;
    // La première préparation finit après cette réponse, et la seconde aussi.
    copies.1.notify_one();
    tokio::time::sleep(Duration::from_millis(100)).await;
    copies.1.notify_one();
    copies.1.notify_one();
    attendre_les_demandes(&monde, 4).await;
    copies.1.notify_one();
    rien_ne_suit(&monde, 4).await;
    let recu = monde.modele.recus.lock().unwrap()[3]["messages"].clone();
    let note = recu.as_array().unwrap().last().unwrap()["content"].to_string();
    assert!(note.contains(QUESTION) && note.contains(AUTRE), "{note}");
}

/// Une conversation qui change à chaque essai, pendant qu'il se prépare ou qu'il se juge : cinq essais, puis la suite attend
/// la réponse suivante.
#[tokio::test(flavor = "multi_thread")]
async fn une_conversation_qui_change_sans_cesse_ne_fait_pas_tourner_la_suite_pour_toujours() {
    let copies = (
        Arc::<tokio::sync::Notify>::default(),
        Arc::<tokio::sync::Notify>::default(),
    );
    let creations = Arc::new(FaussesCreations {
        copies: Some(copies.clone()),
        ..FaussesCreations::default()
    });
    let (signal, jugee) = au_signal(seconde());
    let monde = interrompue(
        creations.clone(),
        false,
        vec![dit("Tokyo."), jugee, dit("De rien."), seconde()],
    )
    .await;
    creations.finie.store(true, Ordering::SeqCst);
    copies.0.notified().await;
    copies.1.notify_one();
    attendre_les_demandes(&monde, 3).await;
    recrire(&monde).await;
    signal.notify_one();
    for _ in 0..4 {
        copies.0.notified().await;
        recrire(&monde).await;
        copies.1.notify_one();
    }
    rien_ne_suit(&monde, 3).await;
    let sixieme = tokio::time::timeout(Duration::from_secs(1), copies.0.notified()).await;
    assert!(sixieme.is_err(), "un sixième essai");
    copies.1.notify_one();
    monde.boucle.commencer(nouveau("Merci")).await.unwrap();
    proposee(&monde).await;
    assert_eq!(demandes(&monde), 5);
}

/// « Interrompre » arrivé quand la réponse venait de finir : la suite ne part pas, qu'elle attende encore sa création, soit
/// jugée en ce moment, ou attende l'accord.
#[tokio::test(flavor = "multi_thread")]
async fn interrompre_une_reponse_qui_vient_de_finir_annule_aussi_la_suite() {
    let derniere = async |monde: &Monde| {
        let ligne = monde
            .services
            .base
            .faire(|c| axolithe_store::tours::dernier_message_de(c, CONVERSATION))
            .await
            .unwrap();
        ligne.unwrap().id
    };
    let monde = en_file(vec![dit("Tokyo."), seconde()]).await;
    repondu(&monde, "Tokyo.").await;
    let id = derniere(&monde).await;
    let _ = monde.boucle.arreter(&id).await;
    resultat_ecrit(&monde, reussie()).await;
    rien_ne_suit(&monde, 2).await;

    let (signal, premiere) = au_signal(seconde());
    let monde = faite(vec![dit("Tokyo."), premiere, dit("De rien."), seconde()]).await;
    attendre_les_demandes(&monde, 3).await;
    let id = derniere(&monde).await;
    let _ = monde.boucle.arreter(&id).await;
    signal.notify_one();
    rien_ne_suit(&monde, 3).await;
    monde.boucle.commencer(nouveau("Merci")).await.unwrap();
    repondu(&monde, "De rien.").await;
    rien_ne_suit(&monde, 4).await;

    let monde = faite(vec![dit("Tokyo."), seconde(), dit("De rien."), seconde()]).await;
    let tour = proposee(&monde).await;
    let id = tour["id"].as_str().unwrap();
    monde.boucle.arreter(id).await.unwrap();
    attendre_l_etat(&monde.boucle, id, "interrompu").await;
    monde.boucle.commencer(nouveau("Merci")).await.unwrap();
    repondu(&monde, "De rien.").await;
    rien_ne_suit(&monde, 4).await;
}

/// Deux créations finies au même instant, deux fenêtres : la suite part une fois.
#[tokio::test(flavor = "multi_thread")]
async fn demandee_plusieurs_fois_a_la_fois_la_suite_part_une_fois() {
    let monde = en_file(vec![dit("Tokyo."), seconde(), seconde(), seconde()]).await;
    repondu(&monde, "Tokyo.").await;
    let resultat = resultat_ecrit(&monde, reussie());
    let encore = || monde.boucle.enchainer(CONVERSATION.into(), None);
    tokio::join!(resultat, encore(), encore(), encore());
    proposee(&monde).await;
    assert_eq!(demandes(&monde), 3);
}

/// L'utilisateur choisit un modèle pendant le passage caché : il n'est pas refusé pour une réponse que personne ne voit.
#[tokio::test(flavor = "multi_thread")]
async fn le_passage_cache_lache_le_modele_et_la_suite_repart_apres() {
    let monde = faite(vec![dit("Tokyo."), Ecrite::Jamais, seconde()]).await;
    attendre_les_demandes(&monde, 3).await;
    let libre = async || {
        let lieux = [(Lieu::ModeleChat, Acces::Seul)];
        let demande =
            axolithe_core::file::Demande::new(axolithe_core::file::Genre::ChargementModeleChat, &lieux, false);
        let place = monde
            .services
            .file
            .prendre(demande, axolithe_core::file::Politique::SiLibre);
        place.await.is_ok()
    };
    assert!(!libre().await);
    assert_eq!(monde.boucle.ecarter_les_suites().await, [CONVERSATION]);
    assert!(libre().await);
    monde.boucle.enchainer(CONVERSATION.into(), None).await;
    proposee(&monde).await;
    // Montrée, elle ne s'écarte plus.
    assert!(monde.boucle.ecarter_les_suites().await.is_empty());
    assert_eq!(demandes(&monde), 4);
}

/// Axolithe fermé, ou tué, pendant le passage caché : relancé, il ne fait rien seul ; la suite part après la réponse suivante,
/// une fois.
#[tokio::test(flavor = "multi_thread")]
async fn axolithe_arrete_pendant_le_passage_cache_la_suite_reste_due() {
    for ferme in [true, false] {
        let mut monde = faite(vec![dit("Tokyo."), Ecrite::Jamais, dit("De rien."), seconde()]).await;
        attendre_les_demandes(&monde, 3).await;
        if ferme {
            monde.boucle.fermer().await;
        }
        // Un autre programme sur le même dossier : la file de travail de l'ancien est partie avec lui.
        let avant = monde.services.clone();
        monde.services = Arc::new(Services {
            base: avant.base.clone(),
            donnees: avant.donnees.clone(),
            historique_dossier: avant.historique_dossier.clone(),
            session: avant.session.clone(),
            file: File::new(),
            fil: avant.fil.clone(),
            modeles: avant.modeles.clone(),
            creations: avant.creations.clone(),
        });
        monde.boucle = Boucle::new(monde.services.clone());
        let repris = monde.boucle.au_lancement().await.unwrap();
        assert_eq!(repris, usize::from(!ferme));
        rien_ne_suit(&monde, 3).await;
        let (gardes, incomplete) = messages(&monde).await;
        assert!(gardes.len() == 5 && !incomplete, "{gardes:?}");
        monde.boucle.commencer(nouveau("Merci")).await.unwrap();
        proposee(&monde).await;
        assert_eq!(demandes(&monde), 5);
    }
}
