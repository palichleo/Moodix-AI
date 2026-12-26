//! La mémoire dans une conversation : ce qui est rappelé au modèle garde sa place d'un message à l'autre, et ce que
//! l'utilisateur écrit s'inscrit pour être lu.

use axolithe_boucle::conduite::Modifier;
use axolithe_store::souvenirs::a_retenir::{ALire, Trouve, inscrire, noter, prochain};
use axolithe_store::souvenirs::{self, Ou, etapes};

use super::*;

const AILLEURS: &str = "99999999-9999-4999-8999-999999999999";

fn oui() -> Ecrite {
    Ecrite::Morceaux(vec![texte("Oui."), fin("stop")])
}

/// Ce que l'utilisateur a dit de lui dans une autre conversation, déjà retenu, à la place de `remplace` s'il y en a un ; son
/// identifiant.
async fn retenu_ailleurs(monde: &Monde, mots: &'static str, remplace: Option<String>) -> String {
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
            gardes: souvenirs::liste(connexion)?,
        };
        assert!(noter(connexion, &lu, &[trouve(mots, remplace)])?);
        let liste = souvenirs::liste(connexion)?;
        Ok(liste.into_iter().find(|un| un.texte == mots).unwrap().id)
    };
    monde.services.base.faire(faire).await.unwrap()
}

fn trouve(mots: &str, remplace: Option<String>) -> Trouve {
    Trouve {
        texte: mots.into(),
        dit: mots.into(),
        ou: Ou::Partout,
        remplace,
    }
}

async fn couper_la_memoire(monde: &Monde) {
    let cle = axolithe_store::reglages::Cle::Preferences;
    let preferences = json!({"saveHistory": true, "memory": false});
    axolithe_store::reglages::ecrire(&monde.services.base, cle, &preferences)
        .await
        .unwrap();
}

/// Le message que la mémoire lirait maintenant.
async fn a_lire(monde: &Monde) -> Option<ALire> {
    monde.services.base.faire(|c| prochain(c, "")).await.unwrap()
}

/// Lu, sans rien y trouver.
async fn lu(monde: &Monde, message: ALire) {
    let noter = move |c: &mut _| noter(c, &message, &[]);
    assert!(monde.services.base.faire(noter).await.unwrap());
}

/// Le contenu du message que la mémoire lit, retiré ensuite de ceux qui restent.
async fn lire_le_prochain(monde: &Monde) -> Option<Value> {
    let message = a_lire(monde).await?;
    let mots = message.message["content"].clone();
    lu(monde, message).await;
    Some(mots)
}

fn recus(monde: &Monde) -> Vec<Value> {
    monde.modele.recus.lock().unwrap().clone()
}

/// Le premier message de l'utilisateur, tel que le modèle le lit.
fn premier_de(recu: &Value) -> &str {
    recu["messages"][1]["content"].as_str().unwrap()
}

async fn un_tour(monde: &Monde, message: Nouveau) -> Value {
    let vue = monde.boucle.commencer(message).await.unwrap();
    attendre_l_etat(&monde.boucle, vue["id"].as_str().unwrap(), "fini").await
}

/// Rien n'est relu par le moteur : chaque demande commence par celle d'avant, à l'octet près, quoi qu'il se retienne ailleurs
/// entre deux.
#[tokio::test(flavor = "multi_thread")]
async fn chaque_demande_commence_par_celle_d_avant_avec_des_souvenirs() {
    let monde = monde(vec![oui(), oui(), oui(), oui()]);
    let courtes = retenu_ailleurs(&monde, "Préfère les réponses courtes.", None).await;
    un_tour(&monde, nouveau("Un ?")).await;
    retenu_ailleurs(&monde, "Préfère les réponses détaillées.", Some(courtes)).await;
    retenu_ailleurs(&monde, "S'appelle Zoé.", None).await;
    un_tour(&monde, nouveau("Deux ?")).await;
    un_tour(&monde, nouveau("Trois ?")).await;
    // Coupée, la mémoire laisse ce qui a été dit, et ne dit plus rien de neuf.
    couper_la_memoire(&monde).await;
    retenu_ailleurs(&monde, "Habite à Brest.", None).await;
    un_tour(&monde, nouveau("Quatre ?")).await;

    let recus = recus(&monde);
    assert_eq!(recus.len(), 4);
    for deux in recus.windows(2) {
        let (avant, apres) = (&deux[0]["messages"], &deux[1]["messages"]);
        let avant = avant.as_array().unwrap();
        assert_eq!(avant[..], apres.as_array().unwrap()[..avant.len()]);
    }
    let premier = premier_de(&recus[0]);
    assert!(premier.starts_with("Un ?\n\n[Added by Axolithe."), "{premier}");
    assert!(
        premier.contains("About the user:\n- Préfère les réponses courtes.\n"),
        "{premier}"
    );
    let deux = recus[1]["messages"].as_array().unwrap().last().unwrap()["content"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(deux.starts_with("Deux ?\n\n[Added by Axolithe."), "{deux}");
    assert!(
        deux.contains("- Préfère les réponses détaillées. (it was: Préfère les réponses courtes.)\n- S'appelle Zoé.\n"),
        "{deux}"
    );
    assert_eq!(
        recus[3]["messages"].as_array().unwrap().last().unwrap()["content"],
        "Quatre ?"
    );
    // Rien de cela n'est dans la conversation gardée.
    let gardes = json!(messages(&monde).await.0).to_string();
    assert!(!gardes.contains("Axolithe") && !gardes.contains("rappelle"), "{gardes}");
}

/// Aucun souvenir, ou la mémoire coupée : la demande est la même, entière, et rien n'y parle de la mémoire.
#[tokio::test(flavor = "multi_thread")]
async fn sans_souvenir_la_demande_part_comme_avant() {
    let mut demandes = Vec::new();
    for coupee in [false, true] {
        let monde = monde(vec![oui(), oui()]);
        if coupee {
            retenu_ailleurs(&monde, "S'appelle Zoé.", None).await;
            couper_la_memoire(&monde).await;
        }
        let vue = un_tour(&monde, nouveau("Un ?")).await;
        assert!(!vue.to_string().contains("rappelle"), "{vue}");
        un_tour(&monde, nouveau("Deux ?")).await;
        demandes.push(recus(&monde));
    }
    assert_eq!(demandes[0], demandes[1]);
    let tout = json!(demandes).to_string();
    assert!(!tout.contains("remembers") && !tout.contains("souvenirs"), "{tout}");
    let lus = &demandes[0][1]["messages"].as_array().unwrap()[1..];
    let mots: Vec<&Value> = lus.iter().map(|message| &message["content"]).collect();
    assert_eq!(mots, ["Un ?", "Oui.", "Deux ?"]);
}

/// Ce qui a été rappelé est la première étape de la réponse : pendant qu'elle s'écrit, une fois finie, et relue dans la base.
#[tokio::test(flavor = "multi_thread")]
async fn la_page_voit_ce_qui_a_ete_rappele() {
    let signal = Arc::new(tokio::sync::Notify::new());
    let monde = monde(vec![Ecrite::Apres(signal.clone(), vec![texte("Oui."), fin("stop")])]);
    retenu_ailleurs(&monde, "S'appelle Zoé.", None).await;
    let vue = monde.boucle.commencer(nouveau("Un ?")).await.unwrap();
    let id = vue["id"].as_str().unwrap().to_string();
    attendre_les_demandes(&monde, 1).await;
    let rappelle = |vue: &Value| {
        let siennes: Vec<usize> = liste_de(&vue["etapes"])
            .iter()
            .enumerate()
            .filter(|(_, etape)| etape["genre"] == "rappelle")
            .map(|(rang, _)| rang)
            .collect();
        assert_eq!(siennes, [0], "{vue}");
        assert_eq!(vue["etapes"][0]["resume"], "1 souvenir");
        assert_eq!(vue["etapes"][0]["souvenirs"][0]["texte"], "S'appelle Zoé.");
    };
    rappelle(&monde.boucle.lire(&id).await.unwrap());
    signal.notify_one();
    rappelle(&attendre_l_etat(&monde.boucle, &id, "fini").await);
    // Un serveur neuf ne l'a que dans la base.
    rappelle(&Boucle::new(monde.services.clone()).lire(&id).await.unwrap());
    let gardes = messages(&monde).await.0;
    assert!(!json!(gardes).to_string().contains("rappelle"));
}

/// Chaque message écrit par l'utilisateur est à lire une fois sa réponse finie ; « Régénérer » ne le redonne pas à lire,
/// « Modifier » donne le nouveau.
#[tokio::test(flavor = "multi_thread")]
async fn un_message_s_inscrit_quand_sa_reponse_finit() {
    let signal = Arc::new(tokio::sync::Notify::new());
    let monde = monde(vec![
        Ecrite::Apres(signal.clone(), vec![texte("Oui."), fin("stop")]),
        oui(),
        oui(),
        oui(),
    ]);
    let vue = monde.boucle.commencer(nouveau("Je m'appelle Zoé.")).await.unwrap();
    let id = vue["id"].as_str().unwrap().to_string();
    attendre_les_demandes(&monde, 1).await;
    assert_eq!(a_lire(&monde).await, None);
    signal.notify_one();
    attendre_l_etat(&monde.boucle, &id, "fini").await;
    assert_eq!(lire_le_prochain(&monde).await.unwrap(), "Je m'appelle Zoé.");

    let regenerer = Nouveau {
        regenerer: true,
        ..nouveau("")
    };
    un_tour(&monde, regenerer).await;
    assert_eq!(a_lire(&monde).await, None);

    let modifier = Modifier {
        conversation: CONVERSATION.into(),
        message: json!({"role": "user", "content": "Je m'appelle Zoé."}),
        revision: None,
        historique: true,
        messages: None,
    };
    monde.boucle.modifier(modifier).await.unwrap();
    assert_eq!(a_lire(&monde).await, None);
    un_tour(&monde, nouveau("Je m'appelle Zoé, et j'habite Brest.")).await;
    assert_eq!(
        lire_le_prochain(&monde).await.unwrap(),
        "Je m'appelle Zoé, et j'habite Brest."
    );

    couper_la_memoire(&monde).await;
    un_tour(&monde, nouveau("Et demain ?")).await;
    assert_eq!(a_lire(&monde).await, None);
}

/// Il s'inscrit avec le service en ligne qui y a répondu : la mémoire ne l'enverra pas chez un autre.
#[tokio::test(flavor = "multi_thread")]
async fn un_message_s_inscrit_avec_le_service_qui_y_a_repondu() {
    let monde = monde(vec![oui(), oui()]);
    let lu = async |dehors: &'static str| {
        let lu = monde.services.base.faire(move |c| prochain(c, dehors)).await.unwrap()?;
        Some(lu.message["content"].clone())
    };
    un_tour(&monde, nouveau("Un ?")).await;
    assert_eq!(lu("claude").await, None);
    *monde.modele.service.lock().unwrap() = "claude";
    un_tour(&monde, nouveau("Deux ?")).await;
    assert_eq!(lu("claude").await.unwrap(), "Deux ?");
    assert_eq!(lu("openrouter").await, None);
    assert_eq!(lu("").await.unwrap(), "Un ?");
}

/// Un message arrivé pendant la réponse s'inscrit avec l'autre ; un message rendu à la saisie, non.
#[tokio::test(flavor = "multi_thread")]
async fn chaque_message_du_tour_s_inscrit_sauf_celui_rendu_a_la_saisie() {
    let signal = Arc::new(tokio::sync::Notify::new());
    let monde = monde(vec![
        Ecrite::Apres(signal.clone(), vec![texte("Oui."), fin("stop")]),
        oui(),
        Ecrite::Jamais,
    ]);
    monde.boucle.commencer(nouveau("Un ?")).await.unwrap();
    attendre_les_demandes(&monde, 1).await;
    monde.boucle.commencer(nouveau("Deux ?")).await.unwrap();
    signal.notify_one();
    attendre_que("les deux messages répondus", async || {
        let gardes = messages(&monde).await.0;
        let en_cours = monde.boucle.en_cours().await;
        if gardes.len() == 4 && liste_de(&en_cours["tours"]).is_empty() {
            Ok(())
        } else {
            Err(json!(gardes))
        }
    })
    .await;
    assert_eq!(lire_le_prochain(&monde).await.unwrap(), "Un ?");
    assert_eq!(lire_le_prochain(&monde).await.unwrap(), "Deux ?");

    let vue = monde.boucle.commencer(nouveau("Trois ?")).await.unwrap();
    let id = vue["id"].as_str().unwrap().to_string();
    attendre_les_demandes(&monde, 3).await;
    monde.boucle.arreter(&id).await.unwrap();
    let fini = attendre_l_etat(&monde.boucle, &id, "interrompu").await;
    assert_eq!(fini["fin"]["rendu"], true);
    assert_eq!(a_lire(&monde).await, None);
}

/// La mémoire note le message d'avant pendant que le tour suivant tourne : la conversation, sa révision et le souvenir restent.
#[tokio::test(flavor = "multi_thread")]
async fn noter_pendant_un_tour_ne_perd_rien() {
    let signal = Arc::new(tokio::sync::Notify::new());
    let monde = monde(vec![
        oui(),
        Ecrite::Apres(signal.clone(), vec![texte("Encore oui."), fin("stop")]),
    ]);
    un_tour(&monde, nouveau("Je m'appelle Zoé.")).await;
    let vue = monde.boucle.commencer(nouveau("Et toi ?")).await.unwrap();
    let id = vue["id"].as_str().unwrap().to_string();
    attendre_les_demandes(&monde, 2).await;
    let revision = async || {
        let resume = |c: &mut _| axolithe_store::conversations::resume_de(c, CONVERSATION);
        monde.services.base.faire(resume).await.unwrap().unwrap()["revision"].clone()
    };
    let avant = revision().await;
    let message = a_lire(&monde).await.unwrap();
    let ecrire = move |c: &mut _| noter(c, &message, &[trouve("S'appelle Zoé.", None)]);
    assert!(monde.services.base.faire(ecrire).await.unwrap());
    assert_eq!(revision().await, avant);
    signal.notify_one();
    let fini = attendre_l_etat(&monde.boucle, &id, "fini").await;
    assert!(fini["fin"]["erreur"].is_null(), "{fini}");
    let (gardes, _) = messages(&monde).await;
    assert_eq!(gardes.len(), 4);
    assert_eq!(gardes[3]["content"], "Encore oui.");
    let poser = move |c: &mut _| {
        let mut messages = gardes;
        etapes::poser(c, CONVERSATION, &mut messages)?;
        Ok(messages)
    };
    let poses = monde.services.base.faire(poser).await.unwrap();
    let retient = liste_de(&poses[1]["etapes"]).last().unwrap();
    assert_eq!(
        (&retient["genre"], &retient["souvenir"]["texte"]),
        (&json!("retient"), &json!("S'appelle Zoé."))
    );
}
