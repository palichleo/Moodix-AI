//! La mémoire du modèle est pleine : un sous-agent qui commence attend sans tenir de case, puis rend la sienne à la fin.

use super::*;

/// Il dit qu'il attend son tour, et la case reste à qui en a besoin. De la place revient : il travaille, puis le modèle
/// apprend qu'il a fini. La conversation, elle, n'est jamais retenue ni congédiée.
#[tokio::test(flavor = "multi_thread")]
async fn un_sous_agent_attend_la_memoire_sans_tenir_de_case() {
    let monde = monde(vec![
        plusieurs_task(&["un"]),
        vec![texte("Rapport un."), fin("stop")],
        vec![texte("Fait."), fin("stop")],
    ]);
    let plein = Annulation::new();
    *monde.modele.plein.lock().unwrap() = Some(plein.clone());
    monde.modele.places.store(2, std::sync::atomic::Ordering::SeqCst);
    let tour = monde.boucle.commencer(nouveau("Délègue.")).await.unwrap();
    attendre_les_sous_agents(&monde, 1).await;
    let enfant = sous_agents(&monde).await.remove(0);
    attendre_l_enfant(&monde, &enfant, "il attend son tour", |vue| {
        vue["etape"]["resume"] == "son tour"
    })
    .await;
    assert_eq!(monde.modele.recus.lock().unwrap().len(), 1, "il n'a rien demandé");
    assert!(monde.services.file.vue().is_empty(), "il ne tient ni n'attend de case");

    plein.annuler();
    attendre_l_etat(&monde.boucle, tour["id"].as_str().unwrap(), "fini").await;
    assert_eq!(monde.modele.recus.lock().unwrap().len(), 3);
    assert_eq!(*monde.modele.congedies.lock().unwrap(), [enfant]);
}
