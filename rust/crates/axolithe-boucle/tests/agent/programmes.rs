//! Les programmes laissés en marche, vus de la boucle : la fin de l'un d'eux rejoint la conversation avant la réponse
//! suivante du modèle, sans se montrer ni en lancer une ; un sous-agent n'en a pas. Et le geste proposé, pas allumé : le
//! modèle rappelé pour la dire.

use super::*;
use std::sync::atomic::Ordering;

const AVIS: &str = "<axolithe_program>\nProgram 1 (`npm run build`) ended.\n</axolithe_program>";

async fn deposer(monde: &Monde, avis: &'static str) {
    let depot = move |c: &mut _| axolithe_store::arrivees::deposer_un_avis(c, CONVERSATION, 1, avis, false);
    monde.services.base.faire(depot).await.unwrap();
}

/// Ce que la demande `rang` donnait à lire, sans les consignes : le rôle et le texte de chaque message.
fn lus(monde: &Monde, rang: usize) -> Vec<(String, String)> {
    let recus = monde.modele.recus.lock().unwrap();
    let messages = recus[rang]["messages"].as_array().unwrap();
    messages
        .iter()
        .filter(|message| message["role"] != "system")
        .map(|message| {
            let texte = |cle: &str| message[cle].as_str().unwrap_or_default().to_string();
            (texte("role"), texte("content"))
        })
        .collect()
}

async fn reste(monde: &Monde) -> usize {
    let prendre = |c: &mut _| axolithe_store::arrivees::prendre(c, CONVERSATION, 9);
    monde.services.base.faire(prendre).await.unwrap().len()
}

/// Personne ne répond quand le programme finit : l'avis attend, puis part devant le message suivant.
#[tokio::test(flavor = "multi_thread")]
async fn la_fin_d_un_programme_attend_le_message_suivant() {
    let monde = monde(vec![
        vec![texte("Lancé."), fin("stop")],
        vec![texte("Oui, il est fini."), fin("stop")],
    ]);
    un_tour(&monde, "Construis le site.").await;
    deposer(&monde, AVIS).await;
    monde.boucle.programme_fini(CONVERSATION.into()).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(
        monde.modele.recus.lock().unwrap().len(),
        1,
        "l'avis ne lance aucune réponse"
    );

    un_tour(&monde, "C'est fini ?").await;
    let lus = lus(&monde, 1);
    let fin: Vec<&str> = lus.iter().rev().take(2).map(|(_, texte)| texte.as_str()).collect();
    assert_eq!(fin, ["C'est fini ?", AVIS]);
    let gardes = messages(&monde).await;
    let avis = gardes.iter().find(|message| message["content"] == AVIS).unwrap();
    assert_eq!(avis["internal"], true, "la page ne le montre pas");
    assert_eq!(reste(&monde).await, 0);
}

/// Il finit pendant une réponse : le passage suivant du modèle le lit, la page n'a rien à montrer de plus.
#[tokio::test(flavor = "multi_thread")]
async fn la_fin_d_un_programme_pendant_une_reponse_part_avant_le_passage_suivant() {
    let monde = monde(vec![
        vec![
            json!({"attendre": true}),
            appels(&[("glob", json!({"pattern": "*.txt"}))]),
            fin("tool_calls"),
        ],
        vec![texte("Le site est construit."), fin("stop")],
    ]);
    let vue = monde.boucle.commencer(nouveau("Et le site ?")).await.unwrap();
    attendre_la_demande(&monde, 0).await;
    deposer(&monde, AVIS).await;
    monde.boucle.programme_fini(CONVERSATION.into()).await;
    monde.modele.porte.notify_one();
    attendre_l_etat(&monde.boucle, vue["id"].as_str().unwrap(), "fini").await;
    let lus = lus(&monde, 1);
    assert_eq!(lus.last().unwrap(), &("user".to_string(), AVIS.to_string()));
    assert_eq!(lus[lus.len() - 2].0, "tool");
    let dits = dit_sur_le_fil(&monde).await;
    assert!(dits.iter().all(|dit| dit["quoi"] != "livres"), "{dits:?}");
    assert_eq!(reste(&monde).await, 0);
}

/// Il finit pendant que la réponse attend le modèle, puis l'utilisateur l'interrompt avant son premier mot : le message revenu
/// dans la saisie, envoyé de nouveau, n'est pas deux fois dans la conversation.
#[tokio::test(flavor = "multi_thread")]
async fn un_message_rendu_apres_la_fin_d_un_programme_ne_se_garde_pas_deux_fois() {
    let monde = monde(vec![
        vec![texte("Lancé."), fin("stop")],
        vec![json!({"attendre": true}), texte("Oui."), fin("stop")],
        vec![texte("Oui."), fin("stop")],
    ]);
    un_tour(&monde, "Construis le site.").await;
    monde.modele.creation.store(true, Ordering::SeqCst);
    let vue = monde.boucle.commencer(nouveau("C'est fini ?")).await.unwrap();
    deposer(&monde, AVIS).await;
    monde.modele.creation.store(false, Ordering::SeqCst);
    attendre_la_demande(&monde, 1).await;
    let id = vue["id"].as_str().unwrap();
    monde.boucle.arreter(id).await.unwrap();
    let fini = attendre_l_etat(&monde.boucle, id, "interrompu").await;
    assert_eq!(fini["fin"]["rendu"], true, "{fini}");
    un_tour(&monde, "C'est fini ?").await;
    let gardes = messages(&monde).await;
    let dits: Vec<&str> = gardes
        .iter()
        .filter_map(|message| message["content"].as_str())
        .collect();
    assert_eq!(dits, ["Construis le site.", "Lancé.", AVIS, "C'est fini ?", "Oui."]);
}

/// Un message écrit en même temps : lui se montre, l'avis non, et le modèle lit les deux dans l'ordre.
#[tokio::test(flavor = "multi_thread")]
async fn un_message_et_la_fin_d_un_programme_partent_ensemble() {
    let monde = monde(vec![
        vec![json!({"attendre": true}), texte("Voilà."), fin("stop")],
        vec![texte("Bien sûr."), fin("stop")],
    ]);
    monde.boucle.commencer(nouveau("Construis le site.")).await.unwrap();
    attendre_la_demande(&monde, 0).await;
    monde.boucle.commencer(nouveau("Et en bleu.")).await.unwrap();
    deposer(&monde, AVIS).await;
    monde.modele.porte.notify_one();
    attendre_la_demande(&monde, 1).await;
    let lus = lus(&monde, 1);
    let fin: Vec<&str> = lus.iter().rev().take(2).map(|(_, texte)| texte.as_str()).collect();
    assert_eq!(fin, ["Et en bleu.", AVIS]);
}

/// Le geste proposé, allumé pour l'essai : le modèle est rappelé avec cet avis seul, et ses mots se montrent.
#[tokio::test(flavor = "multi_thread")]
async fn allume_le_modele_est_rappele_pour_dire_la_fin() {
    let monde = monde(vec![
        vec![texte("Lancé."), fin("stop")],
        vec![texte("Vos vidéos sont converties."), fin("stop")],
    ]);
    monde.modele.rappele.store(true, Ordering::SeqCst);
    un_tour(&monde, "Convertis mes vidéos et préviens-moi.").await;
    deposer(&monde, AVIS).await;
    monde.boucle.programme_fini(CONVERSATION.into()).await;
    let gardes = attendre_que("la réponse à la fin du programme", async || {
        let gardes = messages(&monde).await;
        if gardes.len() == 4 {
            Ok(gardes)
        } else {
            Err(json!(gardes))
        }
    })
    .await;
    assert_eq!(gardes[3]["content"], "Vos vidéos sont converties.");
    let dit = gardes[2]["content"].as_str().unwrap();
    assert!(gardes[2]["internal"] == true && dit.starts_with(AVIS) && dit.contains("Nobody has written to you"));
    assert_eq!(reste(&monde).await, 0);
}

/// Allumé, il se tait quand même après une réponse arrêtée ; l'avis attend.
#[tokio::test(flavor = "multi_thread")]
async fn allume_rien_ne_part_apres_une_reponse_arretee() {
    let monde = monde(vec![vec![json!({"attendre": true}), texte("Lancé."), fin("stop")]]);
    monde.modele.rappele.store(true, Ordering::SeqCst);
    let vue = monde.boucle.commencer(nouveau("Convertis.")).await.unwrap();
    let id = vue["id"].as_str().unwrap();
    attendre_la_demande(&monde, 0).await;
    deposer(&monde, AVIS).await;
    monde.boucle.arreter(id).await.unwrap();
    attendre_l_etat(&monde.boucle, id, "interrompu").await;
    monde.boucle.programme_fini(CONVERSATION.into()).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(monde.modele.recus.lock().unwrap().len(), 1);
    assert_eq!(reste(&monde).await, 1);
}

/// Visual C++ retiré : la fin d'une lecture ne lance rien tout seul (Windows demanderait sans un geste) ; son avis
/// attend le message suivant.
#[tokio::test(flavor = "multi_thread")]
async fn sans_visual_c_la_fin_d_une_lecture_attend_le_message_suivant() {
    let monde = monde(vec![
        vec![texte("Je lis."), fin("stop")],
        vec![texte("Le total est de 12 €."), fin("stop")],
    ]);
    un_tour(&monde, "Fais le total.").await;
    monde.modele.sans_visual_cpp.store(true, Ordering::SeqCst);
    let depot = |c: &mut _| axolithe_store::arrivees::deposer_un_avis(c, CONVERSATION, 1, "Tout est lu.", true);
    monde.services.base.faire(depot).await.unwrap();
    monde.boucle.programme_fini(CONVERSATION.into()).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(monde.modele.recus.lock().unwrap().len(), 1);
    un_tour(&monde, "Alors ?").await;
    let lus = lus(&monde, 1);
    let fin: Vec<&str> = lus.iter().rev().take(2).map(|(_, texte)| texte.as_str()).collect();
    assert_eq!(fin, ["Alors ?", "Tout est lu."]);
    assert_eq!(reste(&monde).await, 0);
}

/// La fin d'une lecture, elle, rappelle toujours le modèle, même après une réponse arrêtée ; son avis part tel quel.
#[tokio::test(flavor = "multi_thread")]
async fn la_fin_d_une_lecture_rappelle_le_modele() {
    let monde = monde(vec![
        vec![json!({"attendre": true}), texte("Je lis."), fin("stop")],
        vec![texte("Le total est de 12 €."), fin("stop")],
    ]);
    let vue = monde.boucle.commencer(nouveau("Fais le total.")).await.unwrap();
    let id = vue["id"].as_str().unwrap();
    attendre_la_demande(&monde, 0).await;
    monde.boucle.arreter(id).await.unwrap();
    attendre_l_etat(&monde.boucle, id, "interrompu").await;
    let depot = |c: &mut _| axolithe_store::arrivees::deposer_un_avis(c, CONVERSATION, 1, "Tout est lu.", true);
    monde.services.base.faire(depot).await.unwrap();
    monde.boucle.programme_fini(CONVERSATION.into()).await;
    attendre_que("la réponse à la fin de la lecture", async || {
        let gardes = messages(&monde).await;
        let dernier = gardes.last().unwrap()["content"] == "Le total est de 12 €.";
        if dernier { Ok(()) } else { Err(json!(gardes)) }
    })
    .await;
    let lu = lus(&monde, 1).pop().unwrap();
    assert_eq!(lu, ("user".to_string(), "Tout est lu.".to_string()));
    assert_eq!(reste(&monde).await, 0);
}

/// Un carnet qui ne garde rien : seules les descriptions comptent ici.
struct SansCarnet;

impl axolithe_outils::programmes::Carnet for SansCarnet {
    fn commencer<'a>(
        &'a self,
        _: &'a axolithe_outils::programmes::Neuf,
    ) -> BoxFuture<'a, Result<(u32, std::path::PathBuf), Probleme>> {
        async { Err(Probleme::interne("aucun programme dans cet essai")) }.boxed()
    }
    fn dossier(&self, _: &str) -> Option<std::path::PathBuf> {
        None
    }
    fn changer(&self, _: &axolithe_outils::programmes::Vue) {}
    fn finir<'a>(&'a self, _: &'a axolithe_outils::programmes::Vue, _: Option<&'a str>) -> BoxFuture<'a, ()> {
        async {}.boxed()
    }
}

/// Un carnet qui numérote, et range les sorties dans un dossier à lui.
struct Cahier(axolithe_essais::Dossier, std::sync::atomic::AtomicU32);

impl axolithe_outils::programmes::Carnet for Cahier {
    fn commencer<'a>(
        &'a self,
        _: &'a axolithe_outils::programmes::Neuf,
    ) -> BoxFuture<'a, Result<(u32, std::path::PathBuf), Probleme>> {
        let numero = self.1.fetch_add(1, Ordering::SeqCst) + 1;
        async move { Ok((numero, self.0.path().join(format!("{numero}.log")))) }.boxed()
    }
    fn dossier(&self, _: &str) -> Option<std::path::PathBuf> {
        Some(self.0.path().to_path_buf())
    }
    fn changer(&self, _: &axolithe_outils::programmes::Vue) {}
    fn finir<'a>(&'a self, _: &'a axolithe_outils::programmes::Vue, _: Option<&'a str>) -> BoxFuture<'a, ()> {
        async {}.boxed()
    }
}

/// L'étape d'un arrêt dit la commande arrêtée, pas son numéro ; déjà fini, c'est encore la sienne, et l'arrêt est raté.
#[tokio::test(flavor = "multi_thread")]
async fn l_etape_d_un_arret_dit_la_commande_du_programme() {
    const DURE: &str = "sleep 60";
    let arret = || vec![appels(&[("stop_program", json!({"program": 1}))]), fin("tool_calls")];
    let monde = monde(vec![
        vec![
            appels(&[("shell", json!({"command": DURE, "timeout": 300}))]),
            fin("tool_calls"),
        ],
        arret(),
        arret(),
        vec![texte("Arrêté."), fin("stop")],
    ]);
    let cahier = Cahier(axolithe_essais::dossier().unwrap(), Default::default());
    let programmes = axolithe_outils::programmes::Programmes::new(Arc::new(cahier));
    *monde.modele.programmes.lock().unwrap() = Some(programmes.clone());
    let vue = monde.boucle.commencer(nouveau("Lance, puis arrête.")).await.unwrap();
    let tour = vue["id"].as_str().unwrap();
    let (_, id) = attendre_l_accord(&monde, tour).await;
    repondre(&monde, tour, &id, Choix::Autoriser).await.unwrap();
    let fini = attendre_l_etat(&monde.boucle, tour, "fini").await;
    let etapes: Vec<(&Value, &Value, &Value)> = fini["etapes"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|etape| etape["genre"] != "attend")
        .map(|etape| (&etape["genre"], &etape["resume"], &etape["issue"]))
        .collect();
    let (commande, arrete, dite) = (json!("commande"), json!("arrete"), json!(DURE));
    assert_eq!(
        etapes,
        [
            (&commande, &dite, &Value::Null),
            (&arrete, &dite, &Value::Null),
            (&arrete, &dite, &json!("echec")),
        ]
    );
    assert!(programmes.en_cours(None).is_empty());
    // Gardée avec la conversation, elle se relit.
    let gardees: Vec<Value> = messages(&monde)
        .await
        .iter()
        .filter_map(|message| message["etapes"].as_array().cloned())
        .flatten()
        .filter(|etape| etape["genre"] == "arrete")
        .collect();
    assert_eq!(gardees.len(), 2);
    assert_eq!(gardees[0]["resume"], DURE);
}

/// Offerts à la conversation principale, les programmes ne le sont pas à son sous-agent : sa commande est celle
/// d'aujourd'hui, au caractère près.
#[tokio::test(flavor = "multi_thread")]
async fn un_sous_agent_garde_la_commande_qui_ne_laisse_rien_tourner() {
    let ecrites = || {
        vec![
            task("general", "Range les photos."),
            vec![texte("C'est rangé."), fin("stop")],
            vec![texte("Voilà."), fin("stop")],
        ]
    };
    let shell = |monde: &Monde, rang: usize| {
        let recus = monde.modele.recus.lock().unwrap();
        let outils = recus[rang]["tools"].as_array().unwrap().clone();
        outils
            .into_iter()
            .find(|outil| outil["function"]["name"] == "shell")
            .unwrap()
    };
    let sans = monde(ecrites());
    un_tour(&sans, "Range mes photos.").await;
    let avec = monde(ecrites());
    let programmes = axolithe_outils::programmes::Programmes::new(Arc::new(SansCarnet));
    *avec.modele.programmes.lock().unwrap() = Some(programmes);
    un_tour(&avec, "Range mes photos.").await;
    assert_ne!(shell(&avec, 0), shell(&sans, 0));
    assert!(outils_de(&avec, 0).iter().any(|outil| outil == "stop_program"));
    assert_eq!(shell(&avec, 1), shell(&sans, 1));
    assert_eq!(outils_de(&avec, 1), outils_de(&sans, 1));
}
