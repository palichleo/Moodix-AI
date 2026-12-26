//! La mémoire dans un tour à plusieurs passages : rien n'y bouge, un résumé redit tout au début, un sous-agent n'en lit rien.

use axolithe_store::souvenirs::a_retenir::{ALire, Trouve, inscrire, noter};
use axolithe_store::souvenirs::{Ou, liste};

use super::*;

const AILLEURS: &str = "99999999-9999-4999-8999-999999999999";
const TITRE: &str = "[Added by Axolithe. The user said these things in earlier conversations:";

/// Ce que l'utilisateur a dit de lui dans une autre conversation, déjà retenu.
pub(super) async fn retenu_ailleurs(monde: &Monde, mots: &'static str) {
    let dossier = monde.services.historique_dossier.clone();
    let faire = move |connexion: &mut _| {
        let message = json!({"role": "user", "content": mots});
        // (À la suite de ce qu'il y a déjà dit : ce qui en a été retenu reste.)
        let mut messages = axolithe_store::conversations::messages_de(connexion, AILLEURS)?;
        let rang = messages.len();
        messages.extend([message.clone(), json!({"role": "assistant", "content": "Noté."})]);
        let entree = json!({"id": AILLEURS, "projectId": "inbox", "messages": messages});
        let options = axolithe_store::conversations::Options::default();
        axolithe_store::conversations::enregistrer(connexion, &dossier, entree.as_object().unwrap(), &options)?;
        inscrire(connexion, AILLEURS, 1, false, "")?;
        let lu = ALire {
            conversation: AILLEURS.into(),
            rang: rang as i64,
            projet: String::new(),
            message,
            avant: Vec::new(),
            gardes: Vec::new(),
        };
        let trouve = Trouve {
            texte: mots.into(),
            dit: mots.into(),
            ou: Ou::Partout,
            remplace: None,
        };
        assert!(noter(connexion, &lu, &[trouve])?);
        assert!(liste(connexion)?.iter().any(|un| un.texte == mots));
        Ok(())
    };
    monde.services.base.faire(faire).await.unwrap();
}

fn demandes(monde: &Monde) -> Vec<Vec<Value>> {
    let recus = monde.modele.recus.lock().unwrap();
    let siens = recus.iter().map(|recu| recu["messages"].as_array().unwrap().clone());
    siens.collect()
}

fn dit(message: &Value) -> &str {
    message["content"].as_str().unwrap_or_default()
}

#[tokio::test(flavor = "multi_thread")]
async fn chaque_passage_d_un_tour_commence_par_le_precedent() {
    let monde = monde(vec![
        vec![texte("Oui."), fin("stop")],
        vec![appels(&[("glob", json!({"pattern": "*.txt"}))]), fin("tool_calls")],
        vec![appels(&[("glob", json!({"pattern": "*.md"}))]), fin("tool_calls")],
        vec![texte("Rien."), fin("stop")],
    ]);
    retenu_ailleurs(&monde, "S'appelle Zoé.").await;
    un_tour_qui_finit(&monde, "Un ?").await;
    retenu_ailleurs(&monde, "Habite à Brest.").await;
    un_tour_qui_finit(&monde, "Cherche.").await;
    let demandes = demandes(&monde);
    assert_eq!(demandes.len(), 4);
    for deux in demandes.windows(2) {
        assert_eq!(deux[0][..], deux[1][..deux[0].len()]);
    }
    // Avec le premier message ; jamais dans les consignes, qu'un modèle peut lire avant ses outils.
    let premier = dit(&demandes[3][1]);
    let rappele = format!("Un ?\n\n{TITRE}\nAbout the user:\n- S'appelle Zoé.\n");
    assert!(premier.starts_with(&rappele), "{premier}");
    assert!(!dit(&demandes[3][0]).contains("Zoé"));
    assert!(dit(&demandes[3][3]).starts_with("Cherche.\n\n[Added by Axolithe."));
}

/// Le début résumé : la demande du résumé redit la conversation telle que le moteur l'a lue ; ensuite tout est au début, une
/// fois, et n'y bouge plus.
#[tokio::test(flavor = "multi_thread")]
async fn apres_un_resume_tout_est_redit_au_debut() {
    let monde = monde_a_resumer(vec![
        vec![texte("D'accord."), fin("stop")],
        vec![texte("## Goal\nUn phare dans la nuit."), fin("stop")],
        vec![texte("Voilà."), fin("stop")],
        vec![texte("Encore."), fin("stop")],
    ])
    .await;
    // La conversation a commencé sans : il vient avec le message suivant.
    retenu_ailleurs(&monde, "S'appelle Zoé.").await;
    un_tour_qui_finit(&monde, "Retiens bien.").await;
    let long = format!("Voici le texte à relire : {}", "x".repeat(40_000));
    un_tour_qui_finit(&monde, &long).await;
    un_tour_qui_finit(&monde, "Merci.").await;
    let demandes = demandes(&monde);
    assert_eq!(demandes.len(), 4);
    assert!(dit(demandes[0].last().unwrap()).contains("- S'appelle Zoé."));
    assert!(!dit(&demandes[0][1]).contains(TITRE));
    assert_eq!(demandes[0][..], demandes[1][..demandes[0].len()]);
    assert!(longue::est_un_resume(&json!({"messages": demandes[1]})));
    for demande in &demandes[2..] {
        let resume = dit(&demande[1]);
        assert!(
            resume.contains(&format!("{TITRE}\nAbout the user:\n- S'appelle Zoé.\n")),
            "{resume}"
        );
        assert_eq!(json!(demande).to_string().matches("Added by Axolithe").count(), 1);
    }
    assert_eq!(demandes[2][..], demandes[3][..demandes[2].len()]);
}

#[tokio::test(flavor = "multi_thread")]
async fn un_sous_agent_ne_recoit_aucun_souvenir_et_n_en_donne_pas() {
    let monde = monde(vec![
        task("explore", "Trouve les fichiers .txt."),
        vec![texte("Aucun fichier."), fin("stop")],
        vec![texte("Rien trouvé."), fin("stop")],
    ]);
    retenu_ailleurs(&monde, "S'appelle Zoé.").await;
    un_tour_qui_finit(&monde, "Cherche.").await;
    let demandes = demandes(&monde);
    assert_eq!(demandes.len(), 3);
    let porte: Vec<bool> = demandes.iter().map(|d| json!(d).to_string().contains(TITRE)).collect();
    assert_eq!(porte, [true, false, true]);
    let inscrits = |c: &mut rusqlite::Connection| {
        Ok(
            c.query_row("SELECT COUNT(*) FROM a_retenir", [], |l| l.get::<_, i64>(0))
                .unwrap(),
        )
    };
    assert_eq!(monde.services.base.faire(inscrits).await.unwrap(), 1);
}
