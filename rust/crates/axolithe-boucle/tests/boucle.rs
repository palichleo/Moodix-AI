//! La boucle d'un tour, contre un faux modèle dont les réponses sont écrites d'avance, sur une vraie base : le chat,
//! l'arrêt, une question sur des prises et sa réponse, un refus qui laisse ses outils au modèle et un troisième appel
//! identique qui n'est pas fait, un seul tour par conversation, et
//! la reprise après un arrêt net (un tour laissé au milieu d'une réponse, un autre qui attendait l'utilisateur), et la
//! fin d'un tour toujours écrite et dite (la conversation enregistrée ailleurs pendant qu'il répond, une fin impossible
//! à écrire).

// Les aides ci-dessous sont des essais elles aussi : leurs `unwrap` font échouer l’essai qui les appelle.
#![cfg(test)]

#[path = "boucle/memoire.rs"]
mod memoire;
#[path = "boucle/suite.rs"]
mod suite;
#[path = "boucle/suite_devancee.rs"]
mod suite_devancee;

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::future::BoxFuture;
use futures_util::{FutureExt, StreamExt};
use serde_json::{Map, Value, json};

use axolithe_agent::formulation::Formulation;
use axolithe_boucle::conduite::creation::Decision;
use axolithe_boucle::conduite::{Boucle, ModeleActuel, Modeles, Nouveau, Reponse as ReponseUtilisateur, Services};
use axolithe_boucle::contexte::{CatalogueDuChat, VueDuModele};
use axolithe_boucle::creations::{Accord, Confiee, Contexte, Creations, Reglages, SansCreations};
use axolithe_boucle::film::{AEcrire, Ecrit, PlanEcrit};
use axolithe_boucle::tour::DemandeDuTour;
use axolithe_core::evenements::Fil;
use axolithe_core::file::{Acces, File, Lieu};
use axolithe_core::{Annulation, Code, Probleme};
use axolithe_distants::flux::dit;
use axolithe_distants::{Compte, Demande, Echec, Flux, Fournisseur, Morceau, Reponse};
use axolithe_essais::attendre_que;
use axolithe_models::reglages::Temperature;
use axolithe_models::sortie::Sortie;
use axolithe_store::Base;
use axolithe_store::prises::Session;

const CONVERSATION: &str = "11111111-1111-4111-8111-111111111111";

/// Une réponse écrite d'avance : ses morceaux, ses morceaux puis plus rien jusqu'à son arrêt, une réponse qui ne vient
/// jamais (pour l'arrêt), ou ses morceaux une fois le signal donné (pour faire autre chose pendant qu'il répond).
#[derive(Clone)]
enum Ecrite {
    Morceaux(Vec<Value>),
    SansFin(Vec<Value>),
    Jamais,
    Apres(Arc<tokio::sync::Notify>, Vec<Value>),
}

#[derive(Default)]
struct FauxModele {
    reponses: Mutex<Vec<Ecrite>>,
    /// La réponse à ce message : un passage qui demande avant lui n'en prend pas la place.
    gardee: Mutex<Option<(&'static str, Ecrite)>>,
    recus: Mutex<Vec<Value>>,
    /// Il voit les images.
    voit: AtomicBool,
    /// Il répond en ligne.
    distant: AtomicBool,
    /// Son service, hors de la maison ; vide : il répond à la maison.
    service: Mutex<&'static str>,
    /// En ligne, l'utilisateur sait que les copies partent chez son service.
    annonce: AtomicBool,
    /// Son service refuse toute demande qui porte une image (« ce modèle ne les voit pas »).
    refuse_les_images: AtomicBool,
    /// Une création tient sa carte (`Modeles::creation_tient_le_chat`).
    creation: AtomicBool,
    /// Il répond pendant une création (`Modeles::repond_pendant_une_creation`).
    ouvert: AtomicBool,
    /// Il se charge : rien ne l'interrompt, même une réponse arrêtée. Et combien de réponses l'attendent.
    se_charge: AtomicBool,
    attendu: AtomicUsize,
}

impl Fournisseur for FauxModele {
    fn repondre(&self, demande: Demande) -> BoxFuture<'_, Result<Reponse, Echec>> {
        self.recus.lock().unwrap().push(demande.corps.clone());
        if self.refuse_les_images.load(Ordering::SeqCst) && demande.corps["messages"].to_string().contains("image_url")
        {
            let probleme = axolithe_core::Probleme::new(axolithe_core::Code::DistantSansImages);
            return async move { Err(Echec::dit(probleme)) }.boxed();
        }
        let dernier = demande.corps["messages"]
            .as_array()
            .and_then(|messages| messages.last())
            .map(Value::to_string)
            .unwrap_or_default();
        let gardee = self
            .gardee
            .lock()
            .unwrap()
            .take_if(|(message, _)| dernier.contains(*message));
        let ecrite = gardee.map(|(_, ecrite)| ecrite).unwrap_or_else(|| {
            let mut reponses = self.reponses.lock().unwrap();
            if reponses.is_empty() {
                Ecrite::Morceaux(vec![])
            } else {
                reponses.remove(0)
            }
        });
        async move {
            match ecrite {
                Ecrite::Morceaux(morceaux) => {
                    let flux: Flux = Box::pin(futures_util::stream::iter(
                        morceaux.into_iter().map(|m| Ok(Morceau::Json(m))).collect::<Vec<_>>(),
                    ));
                    Ok(Reponse::Flux(flux))
                }
                Ecrite::Apres(signal, morceaux) => {
                    signal.notified().await;
                    let flux: Flux = Box::pin(futures_util::stream::iter(
                        morceaux.into_iter().map(|m| Ok(Morceau::Json(m))).collect::<Vec<_>>(),
                    ));
                    Ok(Reponse::Flux(flux))
                }
                Ecrite::Jamais => {
                    let annulation = demande.annulation.clone();
                    let flux: Flux = Box::pin(futures_util::stream::once(async move {
                        annulation.annulee().await;
                        Err(Echec::Arrete)
                    }));
                    Ok(Reponse::Flux(flux))
                }
                Ecrite::SansFin(morceaux) => {
                    let annulation = demande.annulation.clone();
                    let flux: Flux = Box::pin(
                        futures_util::stream::iter(
                            morceaux.into_iter().map(|m| Ok(Morceau::Json(m))).collect::<Vec<_>>(),
                        )
                        .chain(futures_util::stream::once(async move {
                            annulation.annulee().await;
                            Err(Echec::Arrete)
                        })),
                    );
                    Ok(Reponse::Flux(flux))
                }
            }
        }
        .boxed()
    }

    fn compter<'a>(&'a self, _: &'a Value) -> BoxFuture<'a, Result<Compte, Echec>> {
        async { Err(Echec::Arrete) }.boxed()
    }
}

/// Le faux modèle, et les workflows que le catalogue des créations lui offre avec leurs familles (aucun : il ne peut
/// que discuter).
struct FauxModeles(Arc<FauxModele>, Vec<Value>, Arc<axolithe_models::familles::Familles>);

impl Modeles for FauxModeles {
    fn actuel(&self) -> BoxFuture<'_, Result<ModeleActuel, Probleme>> {
        let modele: Arc<dyn Fournisseur> = self.0.clone();
        let vision = self.0.voit.load(Ordering::SeqCst);
        let local = !self.distant();
        let copies = local || self.0.annonce.load(Ordering::SeqCst);
        let fournisseur = match *self.0.service.lock().unwrap() {
            "" => axolithe_boucle::accords::Fournisseur::local(),
            cle => axolithe_boucle::accords::Fournisseur {
                cle: cle.into(),
                proche: false,
            },
        };
        async move {
            Ok((
                modele,
                VueDuModele {
                    formulation: Formulation::de(None),
                    local,
                    vision,
                    copies,
                    sortie: Sortie::Choisie(4096),
                    fenetre: None,
                    nom: "faux".into(),
                    fournisseur,
                },
            ))
        }
        .boxed()
    }

    fn attendre_pret<'a>(
        &'a self,
        _: &'a Annulation,
        _: &'a (dyn Fn() + Send + Sync),
    ) -> BoxFuture<'a, Result<(), Probleme>> {
        async {
            self.0.attendu.fetch_add(1, Ordering::SeqCst);
            while self.0.se_charge.load(Ordering::SeqCst) {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            self.0.attendu.fetch_sub(1, Ordering::SeqCst);
            Ok(())
        }
        .boxed()
    }

    fn distant(&self) -> bool {
        self.0.distant.load(Ordering::SeqCst)
    }

    fn pret(&self) -> bool {
        true
    }

    fn repond_pendant_une_creation(&self) -> bool {
        self.0.ouvert.load(Ordering::SeqCst)
    }

    fn creation_tient_le_chat(&self) -> bool {
        self.0.creation.load(Ordering::SeqCst)
    }

    fn catalogue(&self) -> BoxFuture<'_, Result<CatalogueDuChat, Probleme>> {
        async {
            Ok(CatalogueDuChat {
                workflows: self.1.clone(),
                familles: self.2.clone(),
                offertes: true,
                sans_accord: false,
                tours_max: 10,
                table: None,
            })
        }
        .boxed()
    }

    fn lieux_d_une_reponse(&self) -> Vec<(Lieu, Acces)> {
        vec![(Lieu::ModeleChat, Acces::Seul)]
    }
}

struct Monde {
    _dossier: axolithe_essais::Dossier,
    modele: Arc<FauxModele>,
    boucle: Boucle,
    services: Arc<Services>,
}

fn monde_sur(dossier: axolithe_essais::Dossier, reponses: Vec<Ecrite>) -> Monde {
    monde_avec(dossier, reponses, Vec::new(), Arc::new(SansCreations))
}

/// Un monde dont le modèle se voit offrir ces workflows, et dont les créations sont celles données.
fn monde_avec(
    dossier: axolithe_essais::Dossier,
    reponses: Vec<Ecrite>,
    workflows: Vec<Value>,
    creations: Arc<dyn Creations>,
) -> Monde {
    let base = Base::ouvrir(&dossier.path().join("axolithe.sqlite")).unwrap();
    // Les familles livrées, quand des workflows sont offerts : les outils de création se disent d'après elles.
    let familles = if workflows.is_empty() {
        Arc::default()
    } else {
        Arc::new(axolithe_models::familles::lire(&livre("runner/families")).unwrap())
    };
    let modele = Arc::new(FauxModele::default());
    *modele.reponses.lock().unwrap() = reponses;
    let fil = Fil::new(1024);
    let services = Arc::new(Services {
        base,
        donnees: dossier.path().to_path_buf(),
        historique_dossier: dossier.path().join("history"),
        session: Arc::new(Session::default()),
        file: File::new(),
        fil,
        modeles: Arc::new(FauxModeles(modele.clone(), workflows, familles)),
        creations,
    });
    Monde {
        _dossier: dossier,
        modele,
        boucle: Boucle::new(services.clone()),
        services,
    }
}

fn monde(reponses: Vec<Ecrite>) -> Monde {
    monde_sur(axolithe_essais::dossier().unwrap(), reponses)
}

fn texte(mots: &str) -> Value {
    dit(json!({"content": mots})).json()
}

trait EnJson {
    fn json(self) -> Value;
}

impl EnJson for Morceau {
    fn json(self) -> Value {
        match self {
            Morceau::Json(valeur) => valeur,
            Morceau::Illisible(texte) => Value::String(texte),
        }
    }
}

fn fin(raison: &str) -> Value {
    json!({"choices": [{"index": 0, "delta": {}, "finish_reason": raison}]})
}

fn appel(nom: &str, arguments: &Value) -> Value {
    json!({"choices": [{"index": 0, "delta": {"tool_calls": [{"index": 0, "id": format!("call_{nom}"), "function": {"name": nom, "arguments": arguments.to_string()}}]}}]})
}

fn nouveau(mots: &str) -> Nouveau {
    Nouveau {
        conversation: CONVERSATION.into(),
        projet: "inbox".into(),
        message: json!({"role": "user", "content": mots}),
        copies: Map::new(),
        demande: DemandeDuTour::default(),
        consignes: None,
        revision: None,
        historique: true,
        messages: None,
        consignes_globales: String::new(),
        regenerer: false,
        au_fil: false,
    }
}

/// Le tour arrivé à cet état.
async fn attendre_l_etat(boucle: &Boucle, id: &str, voulu: &str) -> Value {
    attendre_la_vue(boucle, id, &format!("le tour à « {voulu} »"), |vue| {
        vue["etat"] == voulu
    })
    .await
}

/// La vue du tour `id`, une fois que `est` y reconnaît ce que l'essai attend.
async fn attendre_la_vue(boucle: &Boucle, id: &str, attendu: &str, est: impl Fn(&Value) -> bool) -> Value {
    attendre_que(attendu, async || {
        let vue = boucle.lire(id).await.unwrap();
        if est(&vue) { Ok(vue) } else { Err(vue) }
    })
    .await
}

/// Le modèle a reçu `combien` demandes.
async fn attendre_les_demandes(monde: &Monde, combien: usize) {
    attendre_que(&format!("{combien} demandes au modèle"), async || {
        let recues = monde.modele.recus.lock().unwrap().len();
        if recues >= combien { Ok(()) } else { Err(recues) }
    })
    .await;
}

async fn messages(monde: &Monde) -> (Vec<Value>, bool) {
    let dossier = monde.services.historique_dossier.clone();
    let lue = monde
        .services
        .base
        .faire(move |connexion| axolithe_store::conversations::lire(connexion, &dossier, CONVERSATION))
        .await
        .unwrap();
    (
        lue["messages"].as_array().cloned().unwrap_or_default(),
        lue["incomplete"] == true,
    )
}

#[tokio::test(flavor = "multi_thread")]
async fn une_question_simple_est_repondue_et_gardee() {
    let monde = monde(vec![Ecrite::Morceaux(vec![
        dit(json!({"reasoning_content": "Je réfléchis."})).json(),
        texte("Bonjour, "),
        texte("je suis Axolithe."),
        fin("stop"),
    ])]);
    let vue = monde.boucle.commencer(nouveau("Qui es-tu ?")).await.unwrap();
    let id = vue["id"].as_str().unwrap().to_string();
    let fini = attendre_l_etat(&monde.boucle, &id, "fini").await;
    assert_eq!(fini["fin"]["complet"], true);
    let (gardes, incomplete) = messages(&monde).await;
    assert!(!incomplete);
    assert_eq!(gardes.len(), 2);
    assert_eq!(gardes[1]["content"], "Bonjour, je suis Axolithe.");
    assert_eq!(gardes[1]["reasoning_content"], "Je réfléchis.");
    let recus = monde.modele.recus.lock().unwrap().clone();
    assert_eq!(recus.len(), 1);
    assert_eq!(recus[0]["messages"][0]["role"], "system");
    assert_eq!(recus[0]["messages"][1]["content"], "Qui es-tu ?");
    // Un second tour dans la même conversation : la conversation gardée est relue.
    *monde.modele.reponses.lock().unwrap() = vec![Ecrite::Morceaux(vec![texte("Encore moi."), fin("stop")])];
    let vue = monde.boucle.commencer(nouveau("Et maintenant ?")).await.unwrap();
    attendre_l_etat(&monde.boucle, vue["id"].as_str().unwrap(), "fini").await;
    assert_eq!(messages(&monde).await.0.len(), 4);
}

#[tokio::test(flavor = "multi_thread")]
async fn un_seul_tour_par_conversation_et_l_arret_rend_le_message() {
    let monde = monde(vec![Ecrite::Jamais]);
    let vue = monde.boucle.commencer(nouveau("Réponds lentement.")).await.unwrap();
    let id = vue["id"].as_str().unwrap().to_string();
    attendre_l_etat(&monde.boucle, &id, "modele").await;
    // Un second message pendant la réponse ne lance pas un second tour : il attend dans la boîte de la conversation.
    let attend = monde.boucle.commencer(nouveau("Encore ?")).await.unwrap();
    assert_eq!(attend["enAttente"]["message"]["content"], "Encore ?", "{attend}");
    assert!(attend.get("id").is_none(), "{attend}");
    assert_eq!(monde.boucle.de_la_conversation(CONVERSATION).await.unwrap()["id"], id);
    assert_eq!(
        monde.boucle.en_cours().await,
        json!({"tours": [{"id": id, "conversationId": CONVERSATION, "racine": CONVERSATION, "etat": "modele"}]})
    );
    // « Régénérer » pendant la réponse reste refusé.
    let mut regenerer = nouveau("");
    regenerer.regenerer = true;
    let refus = monde.boucle.commencer(regenerer).await.unwrap_err();
    assert_eq!(refus.code, axolithe_core::Code::BoucleTourEnCours);
    monde.boucle.arreter(&id).await.unwrap();
    let fin = attendre_l_etat(&monde.boucle, &id, "interrompu").await;
    // Rien reçu : le message revient dans la boîte de la page, et reste le dernier, pas parti.
    assert_eq!(fin["fin"]["rendu"], true);
    // Dit « arrêté » : la fenêtre qui n'a rien demandé n'y voit pas une coupure.
    assert_eq!(fin["fin"]["arrete"], true);
    assert!(fin["fin"].get("sansReponse").is_none());
    assert_eq!(monde.boucle.bloque(CONVERSATION).await.unwrap(), None);
    assert_eq!(monde.boucle.en_cours().await, json!({"tours": []}));
    let (gardes, incomplete) = messages(&monde).await;
    assert!(incomplete);
    assert_eq!(gardes.last().unwrap()["content"], "Réponds lentement.");
}

/// La base occupée par un autre travail quand le tour finit : il ne se dit fini qu'une fois la conversation écrite,
/// sinon le message suivant repartirait sans elle.
#[tokio::test(flavor = "multi_thread")]
async fn un_tour_ne_se_dit_fini_qu_une_fois_ecrit() {
    let monde = monde(vec![Ecrite::Jamais]);
    let vue = monde.boucle.commencer(nouveau("Réponds lentement.")).await.unwrap();
    let id = vue["id"].as_str().unwrap().to_string();
    attendre_l_etat(&monde.boucle, &id, "modele").await;
    // Le modèle a la demande : plus rien à écrire avant la fin du tour.
    attendre_les_demandes(&monde, 1).await;
    let base = monde.services.base.clone();
    let (tenue, est_tenue) = tokio::sync::oneshot::channel();
    let (lacher, est_lachee) = std::sync::mpsc::channel::<()>();
    let occupee = std::thread::spawn(move || {
        let _connexion = base.tenir();
        tenue.send(()).unwrap();
        let _ = est_lachee.recv();
    });
    est_tenue.await.unwrap();
    monde.boucle.arreter(&id).await.unwrap();
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(monde.boucle.lire(&id).await.unwrap()["etat"], "modele");
    lacher.send(()).unwrap();
    occupee.join().unwrap();
    attendre_l_etat(&monde.boucle, &id, "interrompu").await;
    assert!(messages(&monde).await.1);
}

/// Les tours encore ouverts dans la base.
async fn ouverts(monde: &Monde) -> Vec<axolithe_store::tours::Ligne> {
    monde
        .services
        .base
        .faire(|c| axolithe_store::tours::ouverts(c))
        .await
        .unwrap()
}

/// Les états de tour dits sur le fil depuis le début, jusqu'à `dernier` : il s'y dit juste après s'être montré.
async fn etats_dits(monde: &Monde, dernier: &str) -> Vec<Value> {
    let mut suite = monde.services.fil.suivre(Some(0));
    let mut dits = Vec::new();
    let tous = async {
        while dits.last().is_none_or(|dit: &Value| dit["etat"] != dernier) {
            match suite.prochain().await {
                axolithe_core::evenements::Recu::Evenement(evenement) if evenement.donnees["quoi"] == "etat" => {
                    dits.push(evenement.donnees.clone());
                }
                axolithe_core::evenements::Recu::Evenement(_) => {}
                axolithe_core::evenements::Recu::Trou => panic!("le fil n'a pas tout gardé"),
            }
        }
    };
    tokio::time::timeout(axolithe_essais::AU_PLUS, tous)
        .await
        .unwrap_or_else(|_| panic!("« {dernier} » n'est jamais dit sur le fil"));
    dits
}

/// La page enregistre la conversation pendant que le tour répond (« Nouvelle conversation » cliqué : sa copie, le
/// message seul, avec la révision que le fil lui a dite) : le tour l'écrit quand même à sa fin, la réponse gardée.
#[tokio::test(flavor = "multi_thread")]
async fn la_conversation_enregistree_ailleurs_pendant_la_reponse_garde_la_reponse() {
    let signal = Arc::new(tokio::sync::Notify::new());
    let monde = monde(vec![Ecrite::Apres(
        signal.clone(),
        vec![texte("Voici ma réponse."), fin("stop")],
    )]);
    let vue = monde.boucle.commencer(nouveau("Réponds lentement.")).await.unwrap();
    let id = vue["id"].as_str().unwrap().to_string();
    attendre_l_etat(&monde.boucle, &id, "modele").await;
    attendre_les_demandes(&monde, 1).await;
    let dossier = monde.services.historique_dossier.clone();
    monde
        .services
        .base
        .faire(move |connexion| {
            let lue = axolithe_store::conversations::lire(connexion, &dossier, CONVERSATION)?;
            let mut entree = Map::new();
            entree.insert("id".into(), json!(CONVERSATION));
            entree.insert(
                "messages".into(),
                json!([{"role": "user", "content": "Réponds lentement."}]),
            );
            entree.insert("incomplete".into(), json!(true));
            entree.insert("projectId".into(), json!("inbox"));
            entree.insert("revision".into(), lue["revision"].clone());
            axolithe_store::conversations::enregistrer(
                connexion,
                &dossier,
                &entree,
                &axolithe_store::conversations::Options::default(),
            )
        })
        .await
        .unwrap();
    signal.notify_one();
    let fini = attendre_l_etat(&monde.boucle, &id, "fini").await;
    assert_eq!(fini["fin"]["complet"], true);
    let (gardes, incomplete) = messages(&monde).await;
    assert!(!incomplete);
    assert_eq!(gardes.len(), 2);
    assert_eq!(gardes[1]["content"], "Voici ma réponse.");
    assert!(ouverts(&monde).await.is_empty(), "rien ne reste ouvert");
    etats_dits(&monde, "fini").await;
}

/// Mise à la corbeille dans une autre fenêtre, une conversation où l'on écrit encore en sort entière : le message la
/// continue, il ne prend pas sa place.
#[tokio::test(flavor = "multi_thread")]
async fn un_message_dans_une_conversation_mise_a_la_corbeille_ailleurs_la_continue() {
    let monde = monde(vec![
        Ecrite::Morceaux(vec![texte("Un."), fin("stop")]),
        Ecrite::Morceaux(vec![texte("Deux."), fin("stop")]),
    ]);
    let vue = monde.boucle.commencer(nouveau("Premier.")).await.unwrap();
    attendre_l_etat(&monde.boucle, vue["id"].as_str().unwrap(), "fini").await;
    monde
        .services
        .base
        .faire(|connexion| {
            use axolithe_store::conversations::{Raison, mettre_a_la_corbeille, renommer};
            renommer(connexion, &json!(CONVERSATION), Some(&json!("Le phare")), false)?;
            mettre_a_la_corbeille(connexion, CONVERSATION, Raison::Utilisateur, "ailleurs")
        })
        .await
        .unwrap();
    let vue = monde.boucle.commencer(nouveau("Second.")).await.unwrap();
    attendre_l_etat(&monde.boucle, vue["id"].as_str().unwrap(), "fini").await;
    let (gardes, _) = messages(&monde).await;
    let dits: Vec<&str> = gardes.iter().filter_map(|m| m["content"].as_str()).collect();
    assert_eq!(dits, ["Premier.", "Un.", "Second.", "Deux."]);
    let resume = monde
        .services
        .base
        .faire(|connexion| axolithe_store::conversations::resume_de(connexion, CONVERSATION))
        .await
        .unwrap();
    assert_eq!(resume.unwrap()["title"], "Le phare");
}

/// Sa question sans réponse, une conversation supprimée reste supprimée : son tour finit d'abord, il ne la réécrit plus.
#[tokio::test(flavor = "multi_thread")]
async fn le_tour_d_une_conversation_supprimee_s_arrete_avant_elle_et_ne_la_ramene_pas() {
    let monde = monde(vec![Ecrite::Morceaux(vec![
        texte("Je te demande."),
        appel(
            "ask_between",
            &json!({"question": "Laquelle garder ?", "takes": [2, 3]}),
        ),
        fin("tool_calls"),
    ])]);
    let commence = monde
        .boucle
        .commencer(nouveau("Entre [Prise 2] et [Prise 3], aide-moi."))
        .await
        .unwrap();
    // Tout juste reçu, rien n'est encore demandé au modèle : il travaille déjà, ici et pas ailleurs.
    assert!(monde.boucle.travaille(Some(CONVERSATION)).await);
    assert!(monde.boucle.travaille(None).await);
    assert!(
        !monde
            .boucle
            .travaille(Some("99999999-9999-4999-8999-999999999999"))
            .await
    );
    let id = commence["id"].as_str().unwrap().to_string();
    attendre_l_etat(&monde.boucle, &id, "attente").await;
    // Il attend l'utilisateur : rien ne retient la suppression, qui l'arrête.
    assert!(!monde.boucle.travaille(None).await);
    monde.boucle.arreter_avant_la_corbeille(Some(CONVERSATION)).await;
    assert_eq!(monde.boucle.lire(&id).await.unwrap()["etat"], "interrompu");
    assert!(ouverts(&monde).await.is_empty(), "sa fin est écrite");
}

/// Axolithe fermé pendant que le modèle s'ouvre ou répond : le tour s'arrête sans échec ; une question, elle, attend encore.
#[tokio::test(flavor = "multi_thread")]
async fn la_fermeture_arrete_les_reponses_et_laisse_les_questions() {
    let monde = monde(vec![
        Ecrite::Jamais,
        Ecrite::Morceaux(vec![
            appel(
                "ask_between",
                &json!({"question": "Laquelle garder ?", "takes": [2, 3]}),
            ),
            fin("tool_calls"),
        ]),
    ]);
    let repond = monde.boucle.commencer(nouveau("Réponds lentement.")).await.unwrap();
    attendre_les_demandes(&monde, 1).await;
    monde.boucle.fermer().await;
    let vue = monde.boucle.lire(repond["id"].as_str().unwrap()).await.unwrap();
    assert_eq!(
        (&vue["etat"], &vue["fin"]["rendu"]),
        (&json!("interrompu"), &json!(true))
    );
    let demande = monde
        .boucle
        .commencer(nouveau("Entre [Prise 2] et [Prise 3], aide-moi."))
        .await
        .unwrap();
    let id = demande["id"].as_str().unwrap();
    attendre_l_etat(&monde.boucle, id, "attente").await;
    monde.boucle.fermer().await;
    assert_eq!(monde.boucle.lire(id).await.unwrap()["etat"], "attente");
}

/// La fin impossible à écrire (ici le projet de la conversation effacé sous le tour, de quoi faire refuser son
/// enregistrement) : le tour finit quand même, en échec, sa raison dans sa ligne et sur le fil ; rien ne reste
/// « en cours ».
#[tokio::test(flavor = "multi_thread")]
async fn un_tour_dont_la_fin_ne_s_ecrit_pas_finit_quand_meme_et_le_dit() {
    const PROJET: &str = "33333333-3333-4333-8333-333333333333";
    let signal = Arc::new(tokio::sync::Notify::new());
    let monde = monde(vec![Ecrite::Apres(
        signal.clone(),
        vec![texte("Voici ma réponse."), fin("stop")],
    )]);
    let projet = |sql: &'static str| {
        monde
            .services
            .base
            .faire(move |c| c.execute(sql, [PROJET]).map_err(axolithe_core::Probleme::interne))
    };
    projet("INSERT INTO projets (id, nom, rang) VALUES (?1, 'Essai', 1)")
        .await
        .unwrap();
    let mut demande = nouveau("Réponds lentement.");
    demande.projet = PROJET.into();
    let vue = monde.boucle.commencer(demande).await.unwrap();
    let id = vue["id"].as_str().unwrap().to_string();
    attendre_l_etat(&monde.boucle, &id, "modele").await;
    attendre_les_demandes(&monde, 1).await;
    projet("DELETE FROM projets WHERE id = ?1").await.unwrap();
    signal.notify_one();
    let echec = attendre_l_etat(&monde.boucle, &id, "echec").await;
    assert_eq!(echec["fin"]["erreur"], "Projet introuvable.");
    assert!(ouverts(&monde).await.is_empty(), "rien ne reste ouvert");
    let dits = etats_dits(&monde, "echec").await;
    assert_eq!(dits.last().unwrap()["tour"]["fin"]["erreur"], "Projet introuvable.");
}

#[tokio::test(flavor = "multi_thread")]
async fn une_question_entre_deux_prises_attend_sa_reponse_puis_le_modele_reprend() {
    let monde = monde(vec![
        Ecrite::Morceaux(vec![
            texte("Je te demande."),
            appel(
                "ask_between",
                &json!({"question": "Laquelle garder ?", "takes": [2, 3]}),
            ),
            fin("tool_calls"),
        ]),
        Ecrite::Morceaux(vec![texte("Entendu, la 3."), fin("stop")]),
    ]);
    let vue = monde
        .boucle
        .commencer(nouveau("Entre [Prise 2] et [Prise 3], aide-moi."))
        .await
        .unwrap();
    let id = vue["id"].as_str().unwrap().to_string();
    let attente = attendre_l_etat(&monde.boucle, &id, "attente").await;
    assert_eq!(attente["attente"]["kind"], "choice");
    // L'appel est gardé avant la question : la page rechargée le retrouve.
    let (gardes, _) = messages(&monde).await;
    assert_eq!(gardes[1]["tool_calls"][0]["function"]["name"], "ask_between");
    monde
        .boucle
        .repondre(
            &id,
            ReponseUtilisateur::SurPrises(json!({"status": "chosen", "take": 3})),
        )
        .await
        .unwrap();
    attendre_l_etat(&monde.boucle, &id, "fini").await;
    let (gardes, _) = messages(&monde).await;
    let roles: Vec<&str> = gardes.iter().map(|m| m["role"].as_str().unwrap()).collect();
    assert_eq!(roles, ["user", "assistant", "tool", "assistant"]);
    assert_eq!(gardes[2]["content"], r#"{"status":"chosen","take":3}"#);
    assert_eq!(gardes[3]["content"], "Entendu, la 3.");
    // Le second passage a lu le résultat.
    let recus = monde.modele.recus.lock().unwrap().clone();
    assert_eq!(recus.len(), 2);
    assert!(recus[1]["messages"].to_string().contains("chosen"));
}

#[tokio::test(flavor = "multi_thread")]
async fn une_decision_d_une_carte_d_avant_ne_coupe_pas_une_question() {
    let monde = monde(vec![
        Ecrite::Morceaux(vec![
            appel(
                "ask_between",
                &json!({"question": "Laquelle garder ?", "takes": [2, 3]}),
            ),
            fin("tool_calls"),
        ]),
        Ecrite::Morceaux(vec![texte("Entendu, la 3."), fin("stop")]),
    ]);
    let vue = monde
        .boucle
        .commencer(nouveau("Entre [Prise 2] et [Prise 3], aide-moi."))
        .await
        .unwrap();
    let id = vue["id"].as_str().unwrap().to_string();
    attendre_l_etat(&monde.boucle, &id, "attente").await;
    // « Refuser » d'une proposition restée dans un autre onglet : refusé à sa page, la question attend encore.
    let refus = monde
        .boucle
        .decider(&id, "une-carte-d-avant".into(), Decision::Refuser { carte: false })
        .await
        .unwrap_err();
    assert_eq!(refus.code, axolithe_core::Code::BoucleTourSansAttente);
    assert_eq!(monde.boucle.lire(&id).await.unwrap()["etat"], "attente");
    monde
        .boucle
        .repondre(
            &id,
            ReponseUtilisateur::SurPrises(json!({"status": "chosen", "take": 3})),
        )
        .await
        .unwrap();
    attendre_l_etat(&monde.boucle, &id, "fini").await;
    assert_eq!(messages(&monde).await.0[3]["content"], "Entendu, la 3.");
}

#[tokio::test(flavor = "multi_thread")]
async fn arrete_pendant_qu_il_attend_sa_place_il_s_arrete_aussitot() {
    let monde = monde(vec![Ecrite::Morceaux(vec![texte("Bonjour."), fin("stop")])]);
    // La réponse d'une autre conversation tient le modèle de chat.
    let tenue = monde
        .services
        .file
        .prendre(
            axolithe_core::file::Demande::new(
                axolithe_core::file::Genre::ReponseChat,
                &[(Lieu::ModeleChat, Acces::Seul)],
                true,
            ),
            axolithe_core::file::Politique::SiLibre,
        )
        .await
        .unwrap();
    let vue = monde.boucle.commencer(nouveau("Bonjour ?")).await.unwrap();
    let id = vue["id"].as_str().unwrap().to_string();
    attendre_l_etat(&monde.boucle, &id, "modele").await;
    monde.boucle.arreter(&id).await.unwrap();
    attendre_l_etat(&monde.boucle, &id, "interrompu").await;
    assert!(
        monde.modele.recus.lock().unwrap().is_empty(),
        "le modèle n'est jamais demandé"
    );
    drop(tenue);
}

/// Avant le 20/12/2026, deux refus retiraient les outils au modèle. Maintenant il les garde : chaque refus lui dit
/// l'erreur exacte, et le troisième appel identique de suite n'est pas fait (le texte d'Agentix, mot pour mot).
#[tokio::test(flavor = "multi_thread")]
async fn un_refus_laisse_ses_outils_au_modele_et_le_troisieme_appel_identique_n_est_pas_fait() {
    let mauvais = || {
        Ecrite::Morceaux(vec![
            appel("mark_takes", &json!({"takes": [42], "mark": "favorite"})),
            fin("tool_calls"),
        ])
    };
    let monde = monde(vec![
        mauvais(),
        mauvais(),
        mauvais(),
        Ecrite::Morceaux(vec![texte("Je n'ai pas trouvé cette prise."), fin("stop")]),
    ]);
    let vue = monde
        .boucle
        .commencer(nouveau("Mets la prise 42 dans mes favoris."))
        .await
        .unwrap();
    attendre_l_etat(&monde.boucle, vue["id"].as_str().unwrap(), "fini").await;
    let recus = monde.modele.recus.lock().unwrap().clone();
    assert_eq!(recus.len(), 4);
    for recu in &recus {
        assert!(recu.get("tools").is_some(), "les outils ne sont jamais retirés");
    }
    let (gardes, _) = messages(&monde).await;
    for rang in [2, 4] {
        let refus: Value = serde_json::from_str(gardes[rang]["content"].as_str().unwrap()).unwrap();
        assert_eq!(refus["status"], "error");
        assert!(
            refus["note"]
                .as_str()
                .unwrap()
                .starts_with("Appel refusé avant toute génération.")
        );
    }
    assert_eq!(
        gardes[6]["content"],
        "Error: this exact mark_takes call was just made 2 times in a row and was not run again. Its result is above. Take a different action or give your answer."
    );
    assert_eq!(gardes[7]["content"], "Je n'ai pas trouvé cette prise.");
}

/// Ce qu'un serveur coupé net laisse : la conversation écrite jusque-là, et la ligne du tour dans son état.
async fn laisse(monde: &Monde, messages: Value, etat: &str, json_du_tour: Value, en_cours: Option<Value>) -> String {
    let id = "22222222-2222-4222-8222-222222222222".to_string();
    let dossier = monde.services.historique_dossier.clone();
    let ligne = axolithe_store::tours::Ligne {
        id: id.clone(),
        conversation: CONVERSATION.into(),
        etat: etat.into(),
        cree_le: axolithe_store::instants::maintenant(),
        modifie_le: String::new(),
        en_cours,
        json: json_du_tour,
    };
    monde
        .services
        .base
        .faire(move |connexion| {
            let mut entree = Map::new();
            entree.insert("id".into(), json!(CONVERSATION));
            entree.insert("messages".into(), messages);
            entree.insert("incomplete".into(), json!(true));
            entree.insert("projectId".into(), json!("inbox"));
            axolithe_store::conversations::enregistrer(
                connexion,
                &dossier,
                &entree,
                &axolithe_store::conversations::Options::default(),
            )?;
            axolithe_store::tours::ecrire(connexion, &ligne)
        })
        .await
        .unwrap();
    id
}

fn donnees_du_tour(texte: &str, attente: Option<Value>) -> Value {
    let mut donnees = json!({"projet": "inbox", "demande": {}, "compteurs": {"outils": true, "iterations": 1, "refus": 0,
        "lectures": 0, "lecturesComptees": 0, "redemande": false, "sansReflexion": false}, "texte": texte, "raisonnement": ""});
    if let Some(attente) = attente {
        donnees["attente"] = attente;
    }
    donnees
}

#[tokio::test(flavor = "multi_thread")]
async fn un_tour_coupe_au_milieu_d_une_reponse_garde_ce_qui_etait_recu() {
    let monde = monde(vec![]);
    laisse(
        &monde,
        json!([{"role": "user", "content": "Raconte."}]),
        "modele",
        donnees_du_tour("Il était une fois", None),
        None,
    )
    .await;
    assert_eq!(monde.boucle.au_lancement().await.unwrap(), 1);
    let (gardes, incomplete) = messages(&monde).await;
    assert_eq!(gardes.last().unwrap()["content"], "Il était une fois");
    assert!(!incomplete);
    let ouverts = monde
        .services
        .base
        .faire(|c| axolithe_store::tours::ouverts(c))
        .await
        .unwrap();
    assert!(ouverts.is_empty(), "rien ne reste ouvert");
    // Rien n'est fait deux fois : le modèle n'est pas redemandé.
    assert!(monde.modele.recus.lock().unwrap().is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn un_avis_commence_sans_trace_est_dit_sans_suite_apres_l_arret() {
    let monde = monde(vec![]);
    let appel = json!({"id": "call_mark", "type": "function", "function": {"name": "mark_takes", "arguments": "{}"}});
    laisse(
        &monde,
        json!([{"role": "user", "content": "Mets la prise 1 en favori."}, {"role": "assistant", "content": "", "tool_calls": [appel]}]),
        "effet",
        donnees_du_tour("", None),
        Some(json!({"genre": "avis", "appel": "call_mark",
            "prises": [{"take": 1, "id": "33333333-3333-4333-8333-333333333333", "index": 0, "conversationId": CONVERSATION}],
            "changement": {"favorite": true}, "resultat": {"status": "marked", "takes": [1]}})),
    )
    .await;
    monde.boucle.au_lancement().await.unwrap();
    // La prise n'existe pas : l'avis n'a pas laissé de trace, son appel est dit sans suite.
    let (gardes, _) = messages(&monde).await;
    let resultat: Value = serde_json::from_str(gardes[2]["content"].as_str().unwrap()).unwrap();
    assert_eq!(resultat["status"], "cancelled");
    assert_eq!(resultat["unanswered"], true);
}

#[tokio::test(flavor = "multi_thread")]
async fn une_question_qui_attendait_attend_encore_apres_l_arret() {
    let monde = monde(vec![Ecrite::Morceaux(vec![texte("Gardons la 2."), fin("stop")])]);
    let appel = json!({"id": "call_ask", "type": "function", "function": {"name": "ask_between",
        "arguments": "{\"question\":\"Laquelle ?\",\"takes\":[2,3]}"}});
    let id = laisse(
        &monde,
        // Gardée pendant l’attente, la conversation donnait à l’appel ouvert le résultat « resté sans suite ».
        json!([{"role": "user", "content": "[Prise 2] ou [Prise 3] ?"}, {"role": "assistant", "content": "", "tool_calls": [appel]},
            {"role": "tool", "tool_call_id": "call_ask", "content": "{\"status\":\"cancelled\",\"unanswered\":true,\"message\":\"…\"}"}]),
        "attente",
        donnees_du_tour("", Some(json!({"genre": "sur-prises", "appel": "call_ask", "demande": {"kind": "choice"}}))),
        None,
    )
    .await;
    monde.boucle.au_lancement().await.unwrap();
    let vue = monde.boucle.lire(&id).await.unwrap();
    assert_eq!(vue["etat"], "attente");
    assert_eq!(vue["attente"]["kind"], "choice");
    monde
        .boucle
        .repondre(
            &id,
            ReponseUtilisateur::SurPrises(json!({"status": "chosen", "take": 2})),
        )
        .await
        .unwrap();
    attendre_l_etat(&monde.boucle, &id, "fini").await;
    let (gardes, _) = messages(&monde).await;
    assert_eq!(gardes[2]["content"], r#"{"status":"chosen","take":2}"#);
    assert_eq!(gardes[3]["content"], "Gardons la 2.");
}

const PROPOSITION: &str = "proposition-1";
/// L'identifiant que `appel` donne au premier appel d'une réponse.
const APPEL: &str = "call_create_image";
const TRAVAIL: &str = "travail-1";
const PRISE: &str = "44444444-4444-4444-8444-444444444444";
static SANS: SansCreations = SansCreations;

/// De fausses créations : chaque appel reçoit une proposition qui attend « Générer » ; acceptée, elle se fait
/// jusqu'à ce que l'essai la dise faite (`finie`), et rend sa prise. Le reste est refusé comme sans créations.
/// Ce que des réponses ont laissé à la file, chacune avec son travail si elle se faisait déjà.
type Laissees = Arc<std::sync::Mutex<Vec<(Confiee, Option<String>)>>>;

#[derive(Default)]
struct FaussesCreations {
    acceptee: AtomicBool,
    finie: AtomicBool,
    /// Le film qu'elles écrivent : combien de plans, et s'il s'arrête en chemin.
    plans: usize,
    coupe: bool,
    /// Le film attend que l'utilisateur l'arrête, avant son premier plan.
    attend: bool,
    /// La création rate : la mémoire de la carte n'a pas suffi.
    sans_memoire: bool,
    /// La création s'arrête seule (« Arrêter » de sa carte), pas la réponse.
    arretee_seule: bool,
    /// L'arrêt de la réponse arrive trop tard : sa prise est déjà faite.
    trop_tard: bool,
    arretee: AtomicBool,
    /// Le créateur la vérifie encore (le moteur, le compte) : son accord n'aboutit que si elle est refusée entre-temps.
    en_verification: Option<Arc<tokio::sync::Notify>>,
    /// Pourquoi le créateur ne la lance pas, la première fois.
    refus: std::sync::Mutex<Option<Probleme>>,
    /// Elle a une place dans la file : son tour vient quand l'essai le dit.
    file: Option<Arc<AtomicBool>>,
    /// Ce que ses réponses ont laissé à la file, avec son travail ; `plein` : elle ne prend rien.
    confiees: Laissees,
    plein: bool,
    /// La deuxième de sa série se fait encore quand la première est finie.
    deuxieme_en_route: bool,
    /// Les propositions acceptées, et les séries dont la suivante est demandée.
    demandees: std::sync::Mutex<Vec<String>>,
    /// Combien de fois elle a été vue en route.
    vue_en_route: AtomicUsize,
    /// Les résultats arrivés pendant une réponse, et combien de fois elle les demande avant qu'ils ne soient là.
    arrives: Vec<(String, String)>,
    pas_encore: AtomicUsize,
    /// Axolithe dit d'abord ce qu'elle sera, sa carte vient sous ses mots.
    annoncee: bool,
    /// Les copies des images jointes, refaites pour un tour du serveur : il dit qu'il les demande, puis attend de les avoir.
    copies: Option<(Arc<tokio::sync::Notify>, Arc<tokio::sync::Notify>)>,
}

impl FaussesCreations {
    /// Le tour sait où elle en est : il l'a vue en route, puis il est revenu la voir.
    async fn attendre_qu_elle_soit_suivie(&self) {
        attendre_que("la création suivie par le tour", async || {
            let vue = self.vue_en_route.load(Ordering::SeqCst);
            if vue >= 2 { Ok(()) } else { Err(vue) }
        })
        .await;
    }
}

struct FaussePlace {
    venu: Arc<AtomicBool>,
    confiees: Laissees,
    plein: bool,
}

impl axolithe_boucle::creations::PlaceEnFile for FaussePlace {
    fn a_son_tour(&self) -> BoxFuture<'_, bool> {
        let venu = self.venu.load(Ordering::SeqCst);
        async move { venu }.boxed()
    }

    fn confier(&self, confiee: Confiee, travail: Option<String>) -> BoxFuture<'_, bool> {
        if !self.plein {
            self.confiees.lock().unwrap().push((confiee, travail));
        }
        async { !self.plein }.boxed()
    }

    fn dire(&self) -> BoxFuture<'_, ()> {
        async {}.boxed()
    }
}

impl Creations for FaussesCreations {
    fn proposer(&self, appel: Value, _: Contexte) -> BoxFuture<'_, Result<Value, Probleme>> {
        let mut proposee = json!({"requestId": PROPOSITION, "approvalToken": "jeton", "call": appel, "tool": "create_image",
            "workflowName": "Krea 2", "autoAllow": false});
        if self.annoncee {
            proposee["brief"] = json!(true);
            proposee["cardBrief"] = json!("Dis ce qu'elle sera.");
        }
        async move { Ok(proposee) }.boxed()
    }

    fn accepter(&self, accord: Accord) -> BoxFuture<'_, Result<Value, Probleme>> {
        if self.deuxieme_en_route && accord.proposition == "proposition-3" {
            self.vue_en_route.store(0, Ordering::SeqCst);
            self.finie.store(false, Ordering::SeqCst);
        }
        self.demandees.lock().unwrap().push(accord.proposition);
        if let Some(refusee) = &self.en_verification {
            return async move {
                refusee.notified().await;
                Err(Probleme::new(Code::CloudArreteeAvantEnvoi))
            }
            .boxed();
        }
        if let Some(refus) = self.refus.lock().unwrap().take() {
            return async { Err(refus) }.boxed();
        }
        self.acceptee.store(true, Ordering::SeqCst);
        async { Ok(json!({"id": TRAVAIL, "state": "running"})) }.boxed()
    }

    fn refuser(&self, _: &str) {
        if let Some(refusee) = &self.en_verification {
            refusee.notify_one();
        }
    }

    fn resultats_arrives(&self, conversation: &str) -> Vec<(String, String)> {
        assert_eq!(conversation, CONVERSATION);
        let encore = self
            .pas_encore
            .try_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1));
        if encore.is_ok() {
            return Vec::new();
        }
        self.arrives.clone()
    }

    fn connue(&self, proposition: &str) -> bool {
        proposition == PROPOSITION
    }

    fn retenir(&self, _: &str) {}

    fn arreter(&self, _: &str) {
        self.arretee.store(!self.trop_tard, Ordering::SeqCst);
        self.finie.store(true, Ordering::SeqCst);
    }

    fn travail(&self) -> Option<Value> {
        if !self.acceptee.load(Ordering::SeqCst) {
            return None;
        }
        if !self.finie.load(Ordering::SeqCst) {
            self.vue_en_route.fetch_add(1, Ordering::SeqCst);
            return Some(json!({"id": TRAVAIL, "state": "running", "fraction": 0.42}));
        }
        if self.arretee_seule || self.arretee.load(Ordering::SeqCst) {
            return Some(json!({"id": TRAVAIL, "state": "cancelled"}));
        }
        if self.sans_memoire {
            return Some(
                json!({"id": TRAVAIL, "state": "error", "error": "La carte a manqué de mémoire.",
                "refaire": {"mot": "768 × 448", "change": {"width": 768, "height": 448}}}),
            );
        }
        let fiche = json!({"id": PRISE, "conversationId": CONVERSATION, "workflowName": "Krea 2", "prompt": "Un phare.",
            "outputs": [{"take": 1}], "parameters": {}});
        Some(json!({"id": TRAVAIL, "state": "done", "record": fiche}))
    }

    fn prendre_place<'a>(
        &'a self,
        _: &'a Value,
        _: &'a str,
        _: &'a str,
    ) -> BoxFuture<'a, Option<Box<dyn axolithe_boucle::creations::PlaceEnFile>>> {
        let place = self.file.clone().map(|venu| FaussePlace {
            venu,
            confiees: self.confiees.clone(),
            plein: self.plein,
        });
        async move { place.map(|place| Box::new(place) as Box<dyn axolithe_boucle::creations::PlaceEnFile>) }.boxed()
    }

    fn suivante<'a>(&'a self, serie: &'a str) -> BoxFuture<'a, Result<Value, Probleme>> {
        async move {
            if serie != "serie-1" {
                return SANS.suivante(serie).await;
            }
            self.demandees.lock().unwrap().push(serie.into());
            Ok(json!({"requestId": "proposition-3", "approvalToken": "jeton", "call": {"id": APPEL}, "tool": "create_image",
                "workflowName": "Krea 2", "autoAllow": true, "series": {"id": serie, "index": 2, "total": 2}}))
        }
        .boxed()
    }

    fn finir_serie<'a>(&'a self, serie: &'a str) -> BoxFuture<'a, ()> {
        SANS.finir_serie(serie)
    }

    fn tours(&self, tour: &str) -> i64 {
        SANS.tours(tour)
    }

    fn reglages(&self) -> BoxFuture<'_, Reglages> {
        SANS.reglages()
    }

    fn lit_une_consigne<'a>(&'a self, appel: &'a Value, conversation: &'a str) -> BoxFuture<'a, bool> {
        SANS.lit_une_consigne(appel, conversation)
    }

    fn modeles_video(&self) -> BoxFuture<'_, Value> {
        SANS.modeles_video()
    }

    fn prises_de_l_appel<'a>(&'a self, conversation: &'a str, appel: &'a str) -> BoxFuture<'a, Vec<Value>> {
        SANS.prises_de_l_appel(conversation, appel)
    }

    fn ecrire_la_scene(
        &self,
        arguments: Value,
        messages: Vec<Value>,
        conversation: String,
        case: axolithe_core::file::Case,
    ) -> BoxFuture<'_, Result<Value, String>> {
        SANS.ecrire_la_scene(arguments, messages, conversation, case)
    }

    fn refaire_les_copies<'a>(&'a self, conversation: &'a str, id: &'a str) -> BoxFuture<'a, ()> {
        SANS.refaire_les_copies(conversation, id)
    }

    fn copies_jointes<'a>(&'a self, _: &'a str, _: &'a [Value]) -> BoxFuture<'a, Map<String, Value>> {
        async {
            if let Some((demandees, rendues)) = &self.copies {
                demandees.notify_one();
                rendues.notified().await;
            }
            Map::new()
        }
        .boxed()
    }

    fn planche(&self, prises: Vec<(String, String)>) -> BoxFuture<'_, Option<String>> {
        SANS.planche(prises)
    }

    fn fichier_manquant<'a>(&'a self, appel: &'a Value) -> BoxFuture<'a, Result<Option<Value>, Probleme>> {
        SANS.fichier_manquant(appel)
    }

    fn taille_de_la_source<'a>(&'a self, source: &'a Value, conversation: &'a str) -> BoxFuture<'a, Option<Value>> {
        SANS.taille_de_la_source(source, conversation)
    }

    fn taille_de_l_image<'a>(&'a self, video: &'a Value) -> BoxFuture<'a, Option<Value>> {
        SANS.taille_de_l_image(video)
    }

    fn proposer_a_la_main<'a>(
        &'a self,
        nom: &'a str,
        arguments: Value,
        conversation: &'a str,
        projet: &'a str,
    ) -> BoxFuture<'a, Result<Value, Probleme>> {
        SANS.proposer_a_la_main(nom, arguments, conversation, projet)
    }

    fn ecrire_le_film(&self, film: AEcrire) -> BoxFuture<'_, Result<Ecrit, Probleme>> {
        async move {
            if self.attend {
                film.annulation.annulee().await;
                return Err(Probleme::new(Code::FilmCoupe));
            }
            for rang in 1..=self.plans {
                let _ = film.plans.send(PlanEcrit {
                    bobine: json!({"projet": film.projet, "id": "bobine-1", "name": "Film"}),
                    rang,
                    plan: json!({"id": format!("p{rang}"), "prompt": "Une rue", "secondes": 5}),
                });
            }
            Ok(Ecrit {
                total: self.plans,
                coupe: self.coupe.then(|| Probleme::new(Code::BoucleReponseEnCours)),
                ..Ecrit::default()
            })
        }
        .boxed()
    }
}

/// Un film que la page laisse écrire au serveur : ce que la conversation en garde, l'état du tour et son erreur.
async fn un_film(creations: FaussesCreations) -> (Value, Value) {
    let (fini, garde, _) = un_film_demande(creations, "Fais un film de trente secondes dans une rue.").await;
    (fini, garde)
}

/// … et les mots d'Axolithe au-dessus de lui.
async fn un_film_demande(creations: FaussesCreations, mots: &str) -> (Value, Value, Value) {
    let attend = creations.attend;
    let monde = monde_avec(
        axolithe_essais::dossier().unwrap(),
        vec![Ecrite::Morceaux(vec![
            appel(
                "make_film",
                &json!({"request": "Un film de trente secondes dans une rue."}),
            ),
            fin("tool_calls"),
        ])],
        livres(),
        Arc::new(creations),
    );
    let mut demande = nouveau(mots);
    demande.demande.film = true;
    let vue = monde.boucle.commencer(demande).await.unwrap();
    let id = vue["id"].as_str().unwrap().to_string();
    if attend {
        attendre_l_etat(&monde.boucle, &id, "outil").await;
        monde.boucle.arreter(&id).await.unwrap();
    }
    let fini = attendre_la_vue(&monde.boucle, &id, "la fin du tour", |vue| {
        ["fini", "echec", "interrompu"].iter().any(|etat| vue["etat"] == *etat)
    })
    .await;
    let (gardes, _) = messages(&monde).await;
    let garde = gardes
        .iter()
        .rev()
        .find(|m| m["role"] == "tool")
        .map(|m| serde_json::from_str(m["content"].as_str().unwrap()).unwrap())
        .unwrap_or(Value::Null);
    (fini, garde, gardes[1]["content"].clone())
}

#[tokio::test(flavor = "multi_thread")]
async fn un_film_ecrit_par_le_serveur_dit_ou_il_est_et_s_il_s_est_arrete_en_chemin() {
    let (tour, garde) = un_film(FaussesCreations {
        plans: 3,
        ..FaussesCreations::default()
    })
    .await;
    assert_eq!(tour["etat"], "fini", "{tour}");
    assert_eq!(garde["status"], "film_sent");
    assert_eq!(
        garde["bobine"],
        json!({"project": "inbox", "id": "bobine-1", "name": "Film"})
    );
    assert!(garde.get("erreur").is_none(), "{garde}");
    // Coupé : les plans écrits restent où ils sont, et le tour le dit.
    let (tour, garde) = un_film(FaussesCreations {
        plans: 2,
        coupe: true,
        ..FaussesCreations::default()
    })
    .await;
    assert_eq!(tour["etat"], "echec", "{tour}");
    assert!(tour["fin"].to_string().contains("arrêté en chemin"), "{tour}");
    assert_eq!(garde["bobine"]["id"], "bobine-1");
    assert!(garde["erreur"].is_string(), "{garde}");
    // Aucun plan : pas de bobine, la raison.
    let (tour, garde) = un_film(FaussesCreations::default()).await;
    assert_eq!(tour["etat"], "echec", "{tour}");
    assert_eq!(garde["status"], "error");
    // Arrêté par l'utilisateur avant le premier plan : rien n'a été écrit, et ce n'est pas une erreur.
    let (tour, garde) = un_film(FaussesCreations {
        attend: true,
        ..FaussesCreations::default()
    })
    .await;
    assert_eq!(tour["etat"], "interrompu", "{tour}");
    assert_eq!(garde["status"], "cancelled");
}

/// Un dossier livré avec Axolithe, depuis la racine du dépôt.
fn livre(dossier: &str) -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../..")
        .join(dossier)
}

/// Les workflows livrés, tous prêts, comme sur un ordinateur qui a tous leurs fichiers.
fn livres() -> Vec<Value> {
    let mut noms: Vec<std::path::PathBuf> = std::fs::read_dir(livre("runner/workflows"))
        .unwrap()
        .map(|entree| entree.unwrap().path())
        .filter(|chemin| chemin.extension().is_some_and(|e| e == "json"))
        .collect();
    noms.sort();
    noms.iter()
        .map(|chemin| {
            let mut workflow: Value = serde_json::from_str(&std::fs::read_to_string(chemin).unwrap()).unwrap();
            workflow["ready"] = json!(true);
            workflow["builtin"] = json!(true);
            workflow
        })
        .collect()
}

/// Les étapes gardées avec un message : `(genre, millisecondes, résumé)`.
fn etapes_de(message: &Value) -> Vec<(&'static str, u64, String)> {
    axolithe_store::etapes::lire(message)
        .into_iter()
        .map(|etape| (etape.genre.nom(), etape.ms, etape.resume))
        .collect()
}

fn genres_de(message: &Value) -> Vec<&'static str> {
    etapes_de(message).iter().map(|etape| etape.0).collect()
}

/// Un tour de création, de la pensée du modèle à la prise faite : chaque étape (il pense, attend l'accord, génère) est
/// gardée avec le message d'Axolithe, relue avec la conversation, et ne part jamais au modèle.
#[tokio::test(flavor = "multi_thread")]
async fn les_etapes_d_un_tour_de_creation_sont_gardees_avec_son_message_et_relues() {
    // Assez de mots pour qu'il ne soit pas renvoyé comme trop mince.
    let creations = Arc::new(FaussesCreations::default());
    let prompt = "A tall white lighthouse stands on a rocky cliff at dusk, its beam drawn as one flat shape across a warm orange sky. Below it a calm dark sea meets a very low horizon. Wide shot, soft film grain, flat warm colours, round lettering, in the style of a seventies travel poster.";
    let monde = monde_avec(
        axolithe_essais::dossier().unwrap(),
        vec![
            Ecrite::Morceaux(vec![
                dit(json!({"reasoning_content": "Un phare au crépuscule.\nJe prépare l'image."})).json(),
                appel("create_image", &json!({"prompt": prompt})),
                fin("tool_calls"),
                // Ce que llama.cpp dit à la fin de sa réponse : ses vitesses, avec l'usage.
                json!({"choices": [], "usage": {"prompt_tokens": 880, "completion_tokens": 29},
                    "timings": {"prompt_n": 880, "prompt_ms": 500.0, "predicted_n": 29, "predicted_ms": 500.0}}),
            ]),
            // Après la création il n'a rien à ajouter : ce qu'il a pensé là reste une étape du tour.
            Ecrite::Morceaux(vec![
                dit(json!({"reasoning_content": "Rien à ajouter."})).json(),
                fin("stop"),
            ]),
        ],
        livres(),
        creations.clone(),
    );
    let depart = std::time::Instant::now();
    let vue = monde
        .boucle
        .commencer(nouveau("Fais-moi l'image d'un phare au crépuscule."))
        .await
        .unwrap();
    let id = vue["id"].as_str().unwrap().to_string();
    let attente = attendre_l_etat(&monde.boucle, &id, "attente").await;
    assert_eq!(attente["attente"]["requestId"], PROPOSITION);
    // La page qui suit le tour lit ses étapes finies et celle en cours : il attend l'accord, depuis un instant.
    assert_eq!(genres_de(&attente), ["pense"]);
    assert_eq!(attente["etape"]["genre"], "attend");
    assert_eq!(attente["etape"]["resume"], "Krea 2");
    assert!(attente["etape"]["ms"].is_u64());
    // Sa pensée d'avant l'appel est gardée dès que l'appel l'est : la page rechargée pendant l'attente la retrouve.
    let (gardes, _) = messages(&monde).await;
    assert_eq!(genres_de(&gardes[1]), ["pense"]);
    tokio::time::sleep(Duration::from_millis(80)).await;
    let accord = Accord {
        proposition: PROPOSITION.into(),
        permission: Some("once".into()),
        jeton: Some("jeton".into()),
        ..Accord::default()
    };
    monde
        .boucle
        .decider(&id, PROPOSITION.into(), Decision::Executer(Box::new(accord)))
        .await
        .unwrap();
    // Pendant qu'elle se fait, l'étape en cours est la création.
    let effet = attendre_l_etat(&monde.boucle, &id, "effet").await;
    assert_eq!(effet["etape"]["genre"], "genere");
    assert_eq!(genres_de(&effet), ["pense", "attend"]);
    // Elle dure au moins ce temps-là, puis elle est faite.
    tokio::time::sleep(Duration::from_millis(250)).await;
    creations.finie.store(true, Ordering::SeqCst);
    let fini = attendre_l_etat(&monde.boucle, &id, "fini").await;
    assert_eq!(genres_de(&fini), ["pense", "attend", "genere", "pense"]);
    assert!(fini["etape"].is_null(), "plus rien n'est en cours");
    // Le bilan du tour : son temps sans l'attente de l'accord, et les vitesses moyennes du modèle.
    let ecoule = u64::try_from(depart.elapsed().as_millis()).unwrap();
    assert_eq!(fini["bilan"]["lus"], 1760.0);
    assert_eq!(fini["bilan"]["ecrits"], 58.0);
    let (duree, attendu, creation) = (
        fini["bilan"]["ms"].as_u64().unwrap(),
        fini["etapes"][1]["ms"].as_u64().unwrap(),
        fini["etapes"][2]["ms"].as_u64().unwrap(),
    );
    assert!(duree >= creation, "au moins le temps de la création : {duree} ms");
    assert!(
        duree + attendu <= ecoule,
        "sans l'attente : {duree} + {attendu} ms sur {ecoule}"
    );
    // Relu dans la base après sa fin (le tour n'est plus vivant) : les mêmes étapes.
    let dossier_des_tours = id.clone();
    let ligne = monde
        .services
        .base
        .faire(move |c| axolithe_store::tours::lire(c, &dossier_des_tours))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(ligne.json["etapes"], fini["etapes"]);
    let (gardes, incomplete) = messages(&monde).await;
    assert!(!incomplete);
    let roles: Vec<&str> = gardes.iter().map(|m| m["role"].as_str().unwrap()).collect();
    assert_eq!(roles, ["user", "assistant", "tool"]);
    assert_eq!(gardes[1]["etapes"], fini["etapes"]);
    assert_eq!(gardes[1]["bilan"], fini["bilan"]);
    let etapes = etapes_de(&gardes[1]);
    assert_eq!(genres_de(&gardes[1]), ["pense", "attend", "genere", "pense"]);
    assert_eq!(etapes[0].2, "Un phare au crépuscule.");
    assert_eq!(etapes[1].2, "Krea 2");
    assert!(etapes[1].1 >= 50, "l'accord a été attendu : {} ms", etapes[1].1);
    assert_eq!(etapes[2].2, "Krea 2");
    assert!(etapes[2].1 >= 250, "la création a duré : {} ms", etapes[2].1);
    assert_eq!(etapes[3].2, "Rien à ajouter.");
    // Seul le message d'Axolithe les porte.
    assert!(gardes[0].get("etapes").is_none() && gardes[2].get("etapes").is_none());
    // Au message suivant, le modèle relit la conversation sans ses étapes ; elles restent gardées.
    *monde.modele.reponses.lock().unwrap() = vec![Ecrite::Morceaux(vec![texte("Avec plaisir."), fin("stop")])];
    let vue = monde.boucle.commencer(nouveau("Merci.")).await.unwrap();
    attendre_l_etat(&monde.boucle, vue["id"].as_str().unwrap(), "fini").await;
    let recus = monde.modele.recus.lock().unwrap().clone();
    assert_eq!(recus.len(), 3);
    assert!(
        recus[2]["messages"].to_string().contains("create_image"),
        "il relit son appel"
    );
    for recu in &recus {
        assert!(
            !recu.to_string().contains("\"etapes\"") && !recu.to_string().contains("\"bilan\""),
            "rien des étapes ni du bilan ne part au modèle"
        );
    }
    let (gardes, _) = messages(&monde).await;
    assert_eq!(gardes.len(), 5);
    assert_eq!(etapes_de(&gardes[1]), etapes);
    // Le tour suivant a son bilan à lui, sur son message.
    assert!(gardes[4]["bilan"]["ms"].is_u64());
    assert_ne!(gardes[4]["bilan"], gardes[1]["bilan"]);
}

/// Le tour qui propose une image, l'accepte, et la reçoit ; puis ce que le modèle répond après elle.
async fn apres_une_image(pensee: Value, apres: Vec<Vec<Value>>) -> (Monde, Value) {
    let prompt = "A tall white lighthouse stands on a rocky cliff at dusk, its beam drawn as one flat shape across a warm orange sky. Below it a calm dark sea meets a very low horizon. Wide shot, soft film grain, flat warm colours, round lettering, in the style of a seventies travel poster.";
    let creations = Arc::new(FaussesCreations::default());
    creations.finie.store(true, Ordering::SeqCst);
    let mut reponses = vec![Ecrite::Morceaux(vec![
        appel("create_image", &json!({"prompt": prompt})),
        fin("tool_calls"),
    ])];
    reponses.extend(apres.into_iter().map(Ecrite::Morceaux));
    let monde = monde_avec(axolithe_essais::dossier().unwrap(), reponses, livres(), creations);
    let mut message = nouveau("Fais-moi l'image d'un phare au crépuscule.");
    message.demande.thinking = serde_json::from_value(pensee).unwrap();
    let vue = monde.boucle.commencer(message).await.unwrap();
    let id = vue["id"].as_str().unwrap().to_string();
    attendre_l_etat(&monde.boucle, &id, "attente").await;
    let accord = Accord {
        proposition: PROPOSITION.into(),
        permission: Some("once".into()),
        jeton: Some("jeton".into()),
        ..Accord::default()
    };
    monde
        .boucle
        .decider(&id, PROPOSITION.into(), Decision::Executer(Box::new(accord)))
        .await
        .unwrap();
    let fini = attendre_l_etat(&monde.boucle, &id, "fini").await;
    (monde, fini)
}

/// Ce qu'une demande dit de la réflexion : au gabarit, et le budget donné à llama.cpp.
fn reflexion_de(recu: &Value) -> (bool, Option<u64>) {
    (
        recu["chat_template_kwargs"]["enable_thinking"].as_bool().unwrap(),
        recu.get("reasoning_budget_tokens").and_then(Value::as_u64),
    )
}

/// Après une création, le modèle se tait ou enchaîne, sans réfléchir. Dans un tour qui réfléchit, sa demande dit la
/// même chose à son gabarit que celle d'avant (Qwen4 l'écrit au tout début : autrement, tout est relu), avec un budget
/// nul. Dans un tour qui ne réfléchit pas, rien ne change.
#[tokio::test(flavor = "multi_thread")]
async fn apres_une_creation_la_demande_garde_son_debut_et_le_modele_ne_reflechit_pas() {
    for (pensee, avant, apres) in [
        (json!(true), (true, None), (true, Some(0))),
        (json!("low"), (true, Some(256)), (true, Some(0))),
        (json!(false), (false, None), (false, None)),
    ] {
        let (monde, _) = apres_une_image(pensee.clone(), vec![vec![fin("stop")]]).await;
        let recus = monde.modele.recus.lock().unwrap().clone();
        assert_eq!(recus.len(), 2, "{pensee}");
        assert_eq!(reflexion_de(&recus[0]), avant, "{pensee}");
        assert_eq!(reflexion_de(&recus[1]), apres, "{pensee}");
    }
}

/// Un gabarit qui écrit au tout début le mot de `reasoning_effort` (Muse Glimmer) : tous les passages d'un tour gardent celui
/// de son niveau, le passage muet compris, et celui redemandé parce que le modèle y a réfléchi quand même.
#[tokio::test(flavor = "multi_thread")]
async fn tous_les_passages_d_un_tour_disent_le_meme_effort() {
    let mots = axolithe_models::effort::MOTS.map(|mot| {
        ["low", "medium", "high", "xhigh"]
            .contains(&mot)
            .then(|| mot.to_string())
    });
    let effort = axolithe_models::effort::Effort::d_apres("xhigh", None, &mots, Map::new());
    let pensee = json!({"choices": [{"index": 0, "delta": {"reasoning_content": "Que dire ? ".repeat(40)}}]});
    for (niveau, mot) in [
        (json!(true), "high"),
        (json!("medium"), "medium"),
        (json!("low"), "low"),
        (json!(false), "low"),
    ] {
        let apres = vec![vec![pensee.clone(), fin("stop")], vec![fin("stop")]];
        let (monde, _) = apres_une_image(niveau.clone(), apres).await;
        let recus = monde.modele.recus.lock().unwrap().clone();
        assert_eq!(recus.len(), if niveau == json!(false) { 2 } else { 3 }, "{niveau}");
        for (rang, recu) in recus.iter().enumerate() {
            let envoye = axolithe_agent::corps::corps_a_l_effort(None, effort.as_ref(), Temperature::Auto, recu);
            assert_eq!(
                envoye["chat_template_kwargs"]["reasoning_effort"], mot,
                "{niveau}, passage {rang}"
            );
            // Après la création, il se tait : seul le budget le dit.
            if rang > 0 {
                assert_eq!(envoye["reasoning_budget_tokens"], 0, "{niveau}, passage {rang}");
            }
            assert!(envoye.get("thinking").is_none());
            // Tout autre modèle reçoit la même requête qu'avant : ce que la boucle ajoute au corps n'y arrive pas.
            let mut avant = recu.clone();
            avant.as_object_mut().unwrap().shift_remove("thinking");
            assert_eq!(
                axolithe_core::json::ecrire(&axolithe_agent::corps::corps_a_l_effort(
                    None,
                    None,
                    Temperature::Auto,
                    recu
                )),
                axolithe_core::json::ecrire(&avant)
            );
        }
    }
}

/// Le gabarit écrit les outils puis les consignes au tout début de la demande : un mot qui y change fait relire toute la
/// conversation au moteur. La première prise d'un projet y apporte une fois ce qui part d'une prise ; ensuite, une
/// vidéo, une autre image, un autre message ou un autre passage du tour n'y changent plus rien.
#[tokio::test(flavor = "multi_thread")]
async fn le_debut_de_la_demande_ne_change_pas_quand_la_conversation_a_de_nouvelles_prises() {
    let creations = Arc::new(FaussesCreations::default());
    creations.finie.store(true, Ordering::SeqCst);
    let propose = || {
        Ecrite::Morceaux(vec![
            appel("create_image", &json!({"prompt": PROMPT})),
            fin("tool_calls"),
        ])
    };
    let monde = monde_avec(
        axolithe_essais::dossier().unwrap(),
        vec![propose()],
        livres(),
        creations,
    );
    monde.modele.voit.store(true, Ordering::SeqCst);
    let fiche = |id: u32, media: &str, take: i64| {
        json!({"mediaType": media, "id": format!("0000000{id}-3f2a-4b1c-8d7e-9a0b1c2d3e4f"), "conversationId": CONVERSATION,
            "workflowId": "ltx", "workflowName": "LTX 2.5", "prompt": "Un phare.", "provider": "native",
            "parameters": {"stage": "draft", "replay_args": {}}, "createdAt": axolithe_store::instants::maintenant(),
            "outputs": [{"source": {"filename": "phare.mp4", "subfolder": "video", "type": "output"}, "take": take}]})
    };
    // Un tour qui crée : sa prise est là quand le modèle est redemandé.
    let vue = monde
        .boucle
        .commencer(nouveau("Fais-moi l'image d'un phare."))
        .await
        .unwrap();
    let id = vue["id"].as_str().unwrap().to_string();
    attendre_l_etat(&monde.boucle, &id, "attente").await;
    une_image_du_studio(&monde).await;
    monde
        .modele
        .reponses
        .lock()
        .unwrap()
        .push(Ecrite::Morceaux(vec![texte("Voilà."), fin("stop")]));
    generer(&monde, &id, PROPOSITION).await;
    attendre_l_etat(&monde.boucle, &id, "fini").await;
    dire(&monde, nouveau("Merci !")).await;
    ranger(&monde, fiche(1, "video", 6)).await;
    // Un tour qui en crée une autre : le modèle est redemandé avec tout ce qu'il a déjà lu.
    *monde.modele.reponses.lock().unwrap() = vec![propose(), Ecrite::Morceaux(vec![texte("Voilà."), fin("stop")])];
    let vue = monde.boucle.commencer(nouveau("Encore une.")).await.unwrap();
    let id = vue["id"].as_str().unwrap().to_string();
    attendre_l_etat(&monde.boucle, &id, "attente").await;
    generer(&monde, &id, PROPOSITION).await;
    attendre_l_etat(&monde.boucle, &id, "fini").await;
    ranger(&monde, fiche(2, "image", 7)).await;
    dire(&monde, nouveau("Fais trois variantes de la prise 7")).await;

    let recus = monde.modele.recus.lock().unwrap().clone();
    assert_eq!(recus.len(), 6);
    let noms = |recu: &Value| -> Vec<String> {
        liste_de(&recu["tools"])
            .iter()
            .map(|outil| outil["function"]["name"].as_str().unwrap().to_string())
            .collect()
    };
    // Avant la première prise : seulement les outils qui créent de rien.
    let (avant, apres) = (noms(&recus[0]), noms(&recus[1]));
    assert!(avant.iter().any(|nom| nom == "create_image"), "{avant:?}");
    for nom in ["upscale", "extend_video", "local_read_output"] {
        assert!(
            !avant.iter().any(|n| n == nom) && apres.iter().any(|n| n == nom),
            "{nom} : {avant:?} {apres:?}"
        );
    }
    assert_eq!(recus[0]["messages"][0], recus[1]["messages"][0], "les consignes");
    for (rang, deux) in recus.windows(2).enumerate().skip(1) {
        for (avant, apres) in liste_de(&deux[0]["tools"]).iter().zip(liste_de(&deux[1]["tools"])) {
            assert_eq!(avant, apres, "un outil a changé après la demande {rang}");
        }
        assert_eq!(noms(&deux[0]), noms(&deux[1]), "la liste des outils, demande {rang}");
        assert_eq!(
            deux[0]["messages"][0], deux[1]["messages"][0],
            "les consignes, demande {rang}"
        );
        assert_eq!(
            deux[0]["chat_template_kwargs"], deux[1]["chat_template_kwargs"],
            "le gabarit, demande {rang}"
        );
    }
    // Dans le même tour, tout ce qui était écrit l'est encore.
    let ecrits = liste_de(&recus[0]["messages"]);
    assert_eq!(ecrits, &liste_de(&recus[1]["messages"])[..ecrits.len()]);
    // Les prises se disent avec le dernier message.
    let dernier = recus[5]["messages"].to_string();
    assert!(dernier.contains("images 5, 7 ; vidéos 6."), "{dernier}");
}

/// Citer une prise, en citer deux, demander un favori : les outils restent les mêmes avant, pendant et après. Ce que le
/// message change se dit juste avant lui ; un petit outil appelé sans qu'il le demande est refusé, et rien ne change.
#[tokio::test(flavor = "multi_thread")]
async fn une_prise_citee_ne_change_pas_les_outils() {
    let monde = monde(Vec::new());
    monde.modele.voit.store(true, Ordering::SeqCst);
    une_image_du_studio(&monde).await;
    for mots in [
        "Bonjour",
        "[Prise 5] Mets-la de nuit",
        "Merci !",
        "[Prise 5] Plus claire. [Prise 6] Plus sombre.",
        "Merci !",
        "Mets la prise 5 en favori",
        "Merci !",
    ] {
        let vu = dire(&monde, nouveau(mots)).await.to_string();
        assert_eq!(
            vu.contains("nomme les prises 5 et 6."),
            mots.contains("[Prise 6]"),
            "{vu}"
        );
        assert_eq!(
            vu.contains("poser ou de retirer un avis"),
            mots.contains("favori"),
            "{vu}"
        );
        assert_eq!(
            vu.contains("La prise 6 n’existe pas dans ce projet."),
            mots.contains("[Prise 6]"),
            "{vu}"
        );
    }
    let recus = monde.modele.recus.lock().unwrap().clone();
    assert_eq!(recus.len(), 7);
    let outils = recus[0]["tools"].to_string();
    for nom in ["confirm_remarks", "ask_between", "mark_takes", "local_read_output"] {
        assert!(outils.contains(&format!(r#""name":"{nom}""#)), "{nom} : {outils}");
    }
    for (rang, recu) in recus.iter().enumerate() {
        assert_eq!(recu["tools"].to_string(), outils, "les outils, demande {rang}");
        assert_eq!(
            recu["messages"][0], recus[0]["messages"][0],
            "les consignes, demande {rang}"
        );
    }
    // Un avis que le message ne demande pas.
    *monde.modele.reponses.lock().unwrap() = vec![
        Ecrite::Morceaux(vec![
            appel("mark_takes", &json!({"takes": [5], "mark": "favorite"})),
            fin("tool_calls"),
        ]),
        Ecrite::Morceaux(vec![texte("Avec plaisir."), fin("stop")]),
    ];
    let vue = monde.boucle.commencer(nouveau("Elle est très belle.")).await.unwrap();
    attendre_l_etat(&monde.boucle, vue["id"].as_str().unwrap(), "fini").await;
    let (gardes, _) = messages(&monde).await;
    let refus = gardes[gardes.len() - 2]["content"].to_string();
    assert!(refus.contains("n’a pas demandé de changer un avis"), "{refus}");
}

fn liste_de(valeur: &Value) -> &[Value] {
    valeur.as_array().map_or(&[], Vec::as_slice)
}

/// Un moteur ou un modèle qui ignore ce budget se met à réfléchir : le passage est redemandé, réflexion coupée par le
/// gabarit, et les suivants de cette conversation la coupent ainsi tout de suite. Rien de ce qu'il pensait ne reste.
#[tokio::test(flavor = "multi_thread")]
async fn un_modele_qui_reflechit_malgre_un_budget_nul_est_redemande_sans() {
    let longue = "Je me demande si cette image convient. ".repeat(20);
    let (monde, fini) = apres_une_image(
        json!(true),
        vec![
            vec![
                dit(json!({"reasoning_content": longue})).json(),
                texte("Perdu."),
                fin("stop"),
            ],
            vec![fin("stop")],
        ],
    )
    .await;
    let recus = monde.modele.recus.lock().unwrap().clone();
    let dites: Vec<_> = recus.iter().map(reflexion_de).collect();
    assert_eq!(dites, [(true, None), (true, Some(0)), (false, None)]);
    assert_eq!(recus[1]["messages"], recus[2]["messages"]);
    let (gardes, _) = messages(&monde).await;
    assert!(!json!(gardes).to_string().contains("Perdu."), "{gardes:?}");
    assert!(
        !json!(gardes[1..]).to_string().contains("reasoning_content"),
        "{gardes:?}"
    );
    assert_eq!(fini["etat"], "fini");
}

/// Un tour laissé par un arrêt du serveur pendant qu'il attendait une réponse : les étapes déjà gardées restent, et
/// celles d'après la reprise s'y ajoutent.
#[tokio::test(flavor = "multi_thread")]
async fn un_tour_repris_apres_un_arret_garde_ses_etapes_et_y_ajoute_les_suivantes() {
    let monde = monde(vec![Ecrite::Morceaux(vec![texte("Gardons la 2."), fin("stop")])]);
    let appel = json!({"id": "call_ask", "type": "function", "function": {"name": "ask_between",
        "arguments": "{\"question\":\"Laquelle ?\",\"takes\":[2,3]}"}});
    let id = laisse(
        &monde,
        json!([{"role": "user", "content": "[Prise 2] ou [Prise 3] ?"},
            {"role": "assistant", "content": "", "tool_calls": [appel], "reasoning_content": "Je compare.",
                "etapes": [{"genre": "pense", "ms": 3000, "resume": "Je compare."}]},
            {"role": "tool", "tool_call_id": "call_ask", "content": "{\"status\":\"cancelled\",\"unanswered\":true,\"message\":\"…\"}"}]),
        "attente",
        donnees_du_tour(
            "",
            Some(json!({"genre": "sur-prises", "appel": "call_ask", "demande": {"kind": "choice", "question": "Laquelle ?"}})),
        ),
        None,
    )
    .await;
    monde.boucle.au_lancement().await.unwrap();
    attendre_l_etat(&monde.boucle, &id, "attente").await;
    tokio::time::sleep(Duration::from_millis(80)).await;
    monde
        .boucle
        .repondre(
            &id,
            ReponseUtilisateur::SurPrises(json!({"status": "chosen", "take": 2})),
        )
        .await
        .unwrap();
    attendre_l_etat(&monde.boucle, &id, "fini").await;
    let (gardes, _) = messages(&monde).await;
    let etapes = etapes_de(&gardes[1]);
    assert_eq!(genres_de(&gardes[1]), ["pense", "attend"]);
    assert_eq!(etapes[0], ("pense", 3000, "Je compare.".to_string()));
    assert_eq!(etapes[1].2, "Laquelle ?");
    assert!(etapes[1].1 >= 50, "la réponse a été attendue : {} ms", etapes[1].1);
    // Sa réponse, sans réflexion ni rien d'autre avant elle : aucune étape.
    assert_eq!(gardes[3]["content"], "Gardons la 2.");
    assert!(gardes[3].get("etapes").is_none());
}

/// Une conversation gardée telle quelle, sans tour en cours.
async fn garder(monde: &Monde, messages: Value) {
    let dossier = monde.services.historique_dossier.clone();
    monde
        .services
        .base
        .faire(move |connexion| {
            let mut entree = Map::new();
            entree.insert("id".into(), json!(CONVERSATION));
            entree.insert("messages".into(), messages);
            entree.insert("projectId".into(), json!("inbox"));
            axolithe_store::conversations::enregistrer(
                connexion,
                &dossier,
                &entree,
                &axolithe_store::conversations::Options::default(),
            )
            .map(|_| ())
        })
        .await
        .unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn une_conversation_allegee_est_relue_allegee_par_le_modele_et_gardee_entiere() {
    let monde = monde(vec![Ecrite::Morceaux(vec![texte("Oui."), fin("stop")])]);
    let long = "1: fn main() {}\n".repeat(300);
    garder(
        &monde,
        json!([
            {"role": "user", "content": "Lis a.rs."},
            {"role": "assistant", "content": "", "reasoning_content": "Je lis.", "allege": {"reflexion": false},
             "tool_calls": [{"id": "call_1", "type": "function", "function": {"name": "read", "arguments": "{\"path\":\"a.rs\"}"}}]},
            {"role": "tool", "tool_call_id": "call_1", "content": long, "allege": {"texte": "[Old tool output cleared.]"}},
            {"role": "assistant", "content": "Lu."},
        ]),
    )
    .await;
    let vue = monde.boucle.commencer(nouveau("C'est tout ?")).await.unwrap();
    let id = vue["id"].as_str().unwrap().to_string();
    attendre_l_etat(&monde.boucle, &id, "fini").await;
    let recus = monde.modele.recus.lock().unwrap().clone();
    let lus = recus[0]["messages"].as_array().unwrap();
    // Le modèle relit l'appel, mais plus le résultat ni la réflexion allégés ; le reste tel quel.
    assert_eq!(lus[2]["tool_calls"][0]["function"]["name"], "read");
    assert!(lus[2].get("reasoning_content").is_none());
    assert_eq!(lus[3]["content"], "[Old tool output cleared.]");
    assert_eq!(lus[1]["content"], "Lis a.rs.");
    assert_eq!(lus[5]["content"], "C'est tout ?");
    assert!(lus.iter().all(|m| m.get("allege").is_none()));
    // La conversation gardée est entière, ses allègements avec elle.
    let (gardes, _) = messages(&monde).await;
    assert_eq!(gardes[2]["content"], long);
    assert_eq!(gardes[2]["allege"], json!({"texte": "[Old tool output cleared.]"}));
    assert_eq!(gardes[1]["reasoning_content"], "Je lis.");
    assert_eq!(gardes[5]["content"], "Oui.");
}

/// Une image du Studio rangée maintenant dans la conversation, sa copie réduite en mémoire.
async fn une_image_du_studio(monde: &Monde) {
    let entree = json!({"mediaType": "image", "id": PRISE, "conversationId": CONVERSATION, "workflowId": "krea-2",
        "workflowName": "Krea 2", "prompt": "Un phare.", "parameters": {}, "provider": "native",
        "createdAt": axolithe_store::instants::maintenant(),
        "outputs": [{"source": {"filename": "phare.png", "subfolder": "image", "type": "output"}, "take": 5,
            "width": 1280, "height": 720, "analysisDataUrl": COPIE}]});
    ranger(monde, entree).await;
}

/// Une création rangée comme le font celles d'Axolithe.
async fn ranger(monde: &Monde, entree: Value) {
    let session = monde.services.session.clone();
    monde
        .services
        .base
        .faire(move |connexion| axolithe_store::prises::mettre(connexion, &session, &entree, true))
        .await
        .unwrap();
}

const COPIE: &str = "data:image/png;base64,iVBORw0KGgo=";

/// Un message, sa réponse, et ce que le modèle a reçu en dernier : ce message, précédé de ce que l'interface a joint.
async fn dire(monde: &Monde, message: Nouveau) -> Value {
    *monde.modele.reponses.lock().unwrap() = vec![Ecrite::Morceaux(vec![texte("Oui."), fin("stop")])];
    let vue = monde.boucle.commencer(message).await.unwrap();
    attendre_l_etat(&monde.boucle, vue["id"].as_str().unwrap(), "fini").await;
    // Deux dates de la même milliseconde ne se départagent pas.
    tokio::time::sleep(Duration::from_millis(5)).await;
    let recus = monde.modele.recus.lock().unwrap();
    let messages = recus.last().unwrap()["messages"].as_array().cloned().unwrap();
    let siens = messages.rsplit(|m| m["role"] != "user").next().unwrap_or_default();
    json!(siens.iter().map(|m| m["content"].clone()).collect::<Vec<_>>())
}

#[tokio::test(flavor = "multi_thread")]
async fn ce_qui_a_ete_cree_depuis_le_message_precedent_est_montre_une_fois_avec_le_suivant() {
    let monde = monde(Vec::new());
    monde.modele.voit.store(true, Ordering::SeqCst);
    assert_eq!(dire(&monde, nouveau("Bonjour")).await, json!(["Bonjour"]));
    une_image_du_studio(&monde).await;
    let vu = dire(&monde, nouveau("Merci !")).await;
    let dit = vu[0][0]["text"].as_str().unwrap();
    assert!(
        dit.starts_with("<axolithe_interface>") && dit.contains("PRISE 5, image, Krea 2, 1280 × 720"),
        "{vu}"
    );
    // Puis ce que ses outils peuvent nommer, et les mots de l'utilisateur en dernier.
    assert_eq!(
        (&vu[0][1]["image_url"]["url"], &vu[2]),
        (&json!(COPIE), &json!("Merci !"))
    );
    assert!(vu[1].as_str().unwrap().contains("dans les outils : images 5."), "{vu}");
    assert_eq!(vu.as_array().unwrap().len(), 3);
    // Régénéré, le même message montre la même chose.
    let mut regenerer = nouveau("");
    regenerer.regenerer = true;
    assert_eq!(dire(&monde, regenerer).await, vu);
    // Ni la conversation gardée, ni le message d'après n'en portent rien.
    let gardes = messages(&monde).await.0;
    assert_eq!(gardes[2]["content"], "Merci !");
    let vu = dire(&monde, nouveau("Et ensuite ?")).await;
    assert_eq!((vu.as_array().unwrap().len(), &vu[1]), (2, &json!("Et ensuite ?")));
    let recus = monde.modele.recus.lock().unwrap().last().unwrap().to_string();
    assert!(!recus.contains("Créé depuis") && !recus.contains(COPIE), "{recus}");
}

#[tokio::test(flavor = "multi_thread")]
async fn un_modele_en_ligne_recoit_les_copies_une_fois_dit_qu_elles_partent() {
    let monde = monde(Vec::new());
    monde.modele.voit.store(true, Ordering::SeqCst);
    monde.modele.distant.store(true, Ordering::SeqCst);
    dire(&monde, nouveau("Bonjour")).await;
    une_image_du_studio(&monde).await;
    let vu = dire(&monde, nouveau("Merci !")).await;
    assert_eq!(vu[0].as_array().unwrap().len(), 1, "{vu}");
    assert!(vu.to_string().contains("PRISE 5, image, Krea 2, 1280 × 720"), "{vu}");
    // Rien de toute la demande n'est une image, ni n'en annonce une.
    let recu = monde.modele.recus.lock().unwrap().last().unwrap().to_string();
    assert!(
        !recu.contains("image_url") && !recu.contains(COPIE) && !recu.contains("jointe"),
        "{recu}"
    );
    // Dit à l'utilisateur, puis le même message régénéré : la copie y est, une fois ; un modèle d'ici reçoit la même chose.
    monde.modele.annonce.store(true, Ordering::SeqCst);
    let mut vus = Vec::new();
    for distant in [true, false] {
        monde.modele.distant.store(distant, Ordering::SeqCst);
        let mut regenerer = nouveau("");
        regenerer.regenerer = true;
        vus.push(dire(&monde, regenerer).await);
        let recu = monde.modele.recus.lock().unwrap().last().unwrap().to_string();
        assert_eq!(recu.matches(COPIE).count(), 1, "{recu}");
    }
    assert_eq!(vus[0][0][1]["image_url"]["url"], COPIE, "{vus:?}");
    assert_eq!(vus[0], vus[1]);
    // Au message d'après, rien de neuf : elle ne repart pas.
    monde.modele.distant.store(true, Ordering::SeqCst);
    dire(&monde, nouveau("Et maintenant ?")).await;
    let recu = monde.modele.recus.lock().unwrap().last().unwrap().to_string();
    assert!(!recu.contains("image_url"), "{recu}");
}

#[tokio::test(flavor = "multi_thread")]
async fn un_modele_qui_ne_voit_pas_en_recoit_les_mots() {
    let monde = monde(Vec::new());
    dire(&monde, nouveau("Bonjour")).await;
    une_image_du_studio(&monde).await;
    let vu = dire(&monde, nouveau("Merci !")).await;
    assert_eq!(vu.as_array().unwrap().len(), 3, "{vu}");
    assert_eq!(vu[0].as_array().unwrap().len(), 1, "{vu}");
    assert!(
        !vu.to_string().contains("jointe") && vu.to_string().contains("PRISE 5"),
        "{vu}"
    );
}

/// Un service qui refuse les images refuse le message qui en porte une ; ceux d'après passent, les images d'avant dites
/// en mots. Gardées telles quelles, elles faisaient refuser la conversation à chaque message.
#[tokio::test(flavor = "multi_thread")]
async fn une_image_refusee_par_le_service_ne_bloque_pas_la_suite() {
    let monde = monde(Vec::new());
    monde.modele.voit.store(true, Ordering::SeqCst);
    monde.modele.distant.store(true, Ordering::SeqCst);
    monde.modele.refuse_les_images.store(true, Ordering::SeqCst);
    let png = [137u8, 80, 78, 71, 13, 10, 26, 10];
    let gardee =
        axolithe_store::conversations::ajouter_original(&monde.services.historique_dossier, CONVERSATION, &png);
    let fichier = gardee.unwrap()["file"].as_str().unwrap().to_string();
    let mut avec_image = nouveau("");
    avec_image.message = json!({"role": "user", "content": [{"type": "text", "text": "Regarde."},
        {"type": "image_url", "file": fichier, "image_url": {"url": COPIE}}]});
    let vue = monde.boucle.commencer(avec_image).await.unwrap();
    // Celle du message d'aujourd'hui n'est pas retirée en silence : il est refusé, et le dit.
    attendre_l_etat(&monde.boucle, vue["id"].as_str().unwrap(), "echec").await;
    // La page rend la copie réduite de chaque image de la conversation.
    let mut suite = nouveau("Et sans la voir ?");
    suite.copies.insert(fichier, json!(COPIE));
    dire(&monde, suite).await;
    let recu = monde.modele.recus.lock().unwrap().last().unwrap().to_string();
    assert!(
        !recu.contains("image_url") && recu.contains("Image jointe non montrée") && recu.contains("Regarde."),
        "{recu}"
    );
}

const PROMPT: &str = "A tall white lighthouse stands on a rocky cliff at dusk, its beam drawn as one flat shape across a warm orange sky. Below it a calm dark sea meets a very low horizon. Wide shot, soft film grain, flat warm colours, round lettering, in the style of a seventies travel poster.";

/// Un tour qui propose une image et attend « Générer ».
async fn un_tour_qui_propose(creations: Arc<FaussesCreations>) -> (Monde, String) {
    let prompt = PROMPT;
    let monde = monde_avec(
        axolithe_essais::dossier().unwrap(),
        vec![
            Ecrite::Morceaux(vec![
                appel("create_image", &json!({"prompt": prompt})),
                fin("tool_calls"),
            ]),
            Ecrite::Morceaux(vec![texte("Voilà."), fin("stop")]),
        ],
        livres(),
        creations,
    );
    let vue = monde
        .boucle
        .commencer(nouveau("Fais-moi l'image d'un phare."))
        .await
        .unwrap();
    let id = vue["id"].as_str().unwrap().to_string();
    attendre_l_etat(&monde.boucle, &id, "attente").await;
    (monde, id)
}

/// Le tour attend « Générer » de cette proposition-là.
async fn attendre_la_proposition(monde: &Monde, tour: &str, proposition: &str) -> Value {
    attendre_la_vue(&monde.boucle, tour, proposition, |vue| {
        vue["etat"] == "attente" && vue["attente"]["requestId"] == proposition
    })
    .await
}

async fn generer(monde: &Monde, tour: &str, proposition: &str) {
    let accord = Accord {
        proposition: proposition.into(),
        permission: Some("once".into()),
        jeton: Some("jeton".into()),
        ..Accord::default()
    };
    monde
        .boucle
        .decider(tour, proposition.into(), Decision::Executer(Box::new(accord)))
        .await
        .unwrap();
}

/// Un réglage changé sur la carte (« × 2 ») : le tour garde la proposition qui remplace la sienne, deux de suite aussi,
/// et fait toute la série d'un seul accord ; son résultat les dit toutes.
#[tokio::test(flavor = "multi_thread")]
async fn un_reglage_change_sur_la_carte_est_celui_que_le_tour_fait() {
    let creations = Arc::new(FaussesCreations::default());
    creations.finie.store(true, Ordering::SeqCst);
    let (monde, id) = un_tour_qui_propose(creations.clone()).await;
    let revue = |proposition: &str| {
        json!({"requestId": proposition, "approvalToken": "jeton", "call": {"id": APPEL}, "tool": "create_image",
            "workflowName": "MOSS Image", "autoAllow": false, "series": {"id": "serie-1", "index": 1, "total": 2}})
    };
    // Celle d'une autre conversation ne change rien ici.
    let mut ailleurs = revue("ailleurs");
    ailleurs["call"]["id"] = json!("un-autre-appel");
    monde.boucle.revue(&ailleurs).await;
    monde.boucle.revue(&revue("entre-deux")).await;
    monde.boucle.revue(&revue("proposition-2")).await;
    let vue = attendre_la_proposition(&monde, &id, "proposition-2").await;
    assert_eq!(vue["attente"]["workflowName"], "MOSS Image");
    generer(&monde, &id, "proposition-2").await;
    attendre_l_etat(&monde.boucle, &id, "fini").await;
    assert_eq!(
        *creations.demandees.lock().unwrap(),
        ["proposition-2", "serie-1", "proposition-3"]
    );
    let (gardes, _) = messages(&monde).await;
    let resultat: Value = serde_json::from_str(gardes[2]["content"].as_str().unwrap()).unwrap();
    assert_eq!(
        (&resultat["made"], &resultat["asked"]),
        (&json!(2), &json!(2)),
        "{resultat}"
    );
}

/// Ratée faute de mémoire : la taille plus petite reste à côté du résultat dans la conversation, le modèle ne la lit
/// jamais.
#[tokio::test(flavor = "multi_thread")]
async fn une_taille_plus_petite_se_garde_a_cote_du_resultat_jamais_pour_le_modele() {
    let creations = Arc::new(FaussesCreations {
        sans_memoire: true,
        ..FaussesCreations::default()
    });
    creations.finie.store(true, Ordering::SeqCst);
    let (monde, id) = un_tour_qui_propose(creations).await;
    generer(&monde, &id, PROPOSITION).await;
    attendre_l_etat(&monde.boucle, &id, "fini").await;
    let (gardes, _) = messages(&monde).await;
    assert_eq!(gardes[2]["refaire"]["mot"], "768 × 448", "{gardes:?}");
    assert!(!gardes[2]["content"].as_str().unwrap().contains("768"));
    let recus = monde.modele.recus.lock().unwrap();
    assert!(recus.len() > 1, "le modèle a repris après elle");
    assert!(
        recus.iter().all(|recu| !recu.to_string().contains("refaire")),
        "jamais lue"
    );
}

/// Un message écrit pendant que la création du tour se fait, faite ou ratée : ce tour finit sur elle, et le message ouvre
/// la réponse suivante. Rien n'est perdu, et la conversation garde l'ordre vu à l'écran.
#[tokio::test(flavor = "multi_thread")]
async fn un_message_ecrit_pendant_une_creation_a_sa_reponse_apres_elle() {
    for sans_memoire in [false, true] {
        let creations = Arc::new(FaussesCreations {
            sans_memoire,
            ..FaussesCreations::default()
        });
        let (monde, id) = un_tour_qui_propose(creations.clone()).await;
        generer(&monde, &id, PROPOSITION).await;
        creations.attendre_qu_elle_soit_suivie().await;
        let question = "Quelle est la capitale du Japon ?";
        let depose = monde.boucle.commencer(nouveau(question)).await.unwrap();
        assert_eq!(depose["enAttente"]["message"]["content"], question, "{depose}");
        creations.finie.store(true, Ordering::SeqCst);
        let gardes = attendre_que("la réponse à la question", async || {
            let (gardes, _) = messages(&monde).await;
            let repondu = gardes.last().is_some_and(|m| m["content"] == "Voilà.");
            if repondu { Ok(gardes) } else { Err(json!(gardes)) }
        })
        .await;
        let dits: Vec<&str> = gardes.iter().filter_map(|m| m["role"].as_str()).collect();
        assert_eq!(dits, ["user", "assistant", "tool", "user", "assistant"], "{gardes:?}");
        let resultat: Value = serde_json::from_str(gardes[2]["content"].as_str().unwrap()).unwrap();
        assert_eq!(resultat["status"], if sans_memoire { "error" } else { "success" });
        assert_eq!(gardes[3]["content"], question);
        // Le modèle n'est rappelé que pour elle (et, l'image faite, pour ce qui devait la suivre), et c'est une autre réponse
        // qui la donne.
        attendre_les_demandes(&monde, if sans_memoire { 2 } else { 3 }).await;
        assert_eq!(
            monde.modele.recus.lock().unwrap().len(),
            if sans_memoire { 2 } else { 3 }
        );
        assert_eq!(messages(&monde).await.0, gardes);
        let premiere = monde.boucle.lire(&id).await.unwrap();
        assert_eq!((&premiere["etat"], &premiere["texte"]), (&json!("fini"), &json!("")));
    }
}

/// Des créations qui ont leur place dans la file, déjà venue.
fn a_leur_tour() -> FaussesCreations {
    FaussesCreations {
        file: Some(Arc::new(AtomicBool::new(true))),
        ..FaussesCreations::default()
    }
}

/// Le modèle répond pendant une création : elle est laissée à la file en chemin, sans être arrêtée, et le message a sa
/// réponse aussitôt. Le modèle y lit qu'elle se fait encore.
#[tokio::test(flavor = "multi_thread")]
async fn un_message_ecrit_pendant_une_creation_a_sa_reponse_sans_attendre_sa_fin() {
    let creations = Arc::new(a_leur_tour());
    let (monde, id) = un_tour_qui_propose(creations.clone()).await;
    monde.modele.ouvert.store(true, Ordering::SeqCst);
    generer(&monde, &id, PROPOSITION).await;
    creations.attendre_qu_elle_soit_suivie().await;
    assert!(creations.confiees.lock().unwrap().is_empty(), "personne n'attend");
    let question = "Quelle est la capitale du Japon ?";
    let depose = monde.boucle.commencer(nouveau(question)).await.unwrap();
    assert_eq!(depose["enAttente"]["message"]["content"], question, "{depose}");
    attendre_les_demandes(&monde, 2).await;
    let fini = attendre_l_etat(&monde.boucle, &id, "fini").await;
    assert_eq!((&fini["creation"], &fini["attente"]), (&Value::Null, &Value::Null));
    let gardes = attendre_que("la réponse à la question", async || {
        let (gardes, _) = messages(&monde).await;
        let repondu = gardes.last().is_some_and(|m| m["content"] == "Voilà.");
        if repondu { Ok(gardes) } else { Err(json!(gardes)) }
    })
    .await;
    let dits: Vec<&str> = gardes.iter().filter_map(|m| m["role"].as_str()).collect();
    assert_eq!(dits, ["user", "assistant", "tool", "user", "assistant"], "{gardes:?}");
    assert_eq!(gardes[2]["content"], axolithe_agent::creation::en_cours());
    assert!(gardes[2].get("reprise").is_none(), "{gardes:?}");
    assert!(!creations.arretee.load(Ordering::SeqCst) && !creations.finie.load(Ordering::SeqCst));
    let confiees = creations.confiees.lock().unwrap();
    assert_eq!(confiees.len(), 1);
    let (confiee, travail) = &confiees[0];
    assert_eq!(
        (
            travail.as_deref(),
            confiee.accord.proposition.as_str(),
            confiee.contenus.len()
        ),
        (Some(TRAVAIL), PROPOSITION, 0)
    );
    assert_eq!(confiee.demande["call"]["id"], APPEL);
    let recus = monde.modele.recus.lock().unwrap();
    let lu = recus[1]["messages"].to_string();
    assert!(
        lu.contains("elle se crée en ce moment") && lu.contains(question),
        "{lu}"
    );
}

/// Le modèle ne peut pas répondre pendant elle, ou la file ne la prend pas : le tour la garde, et le message attend sa fin.
#[tokio::test(flavor = "multi_thread")]
async fn sans_modele_ou_sans_file_une_creation_en_cours_reste_a_son_tour() {
    for ouvert in [false, true] {
        let creations = Arc::new(FaussesCreations {
            plein: true,
            ..a_leur_tour()
        });
        let (monde, id) = un_tour_qui_propose(creations.clone()).await;
        monde.modele.ouvert.store(ouvert, Ordering::SeqCst);
        generer(&monde, &id, PROPOSITION).await;
        creations.attendre_qu_elle_soit_suivie().await;
        monde.boucle.commencer(nouveau("Et demain ?")).await.unwrap();
        let vues = creations.vue_en_route.load(Ordering::SeqCst);
        attendre_que("la création suivie encore", async || {
            let vue = creations.vue_en_route.load(Ordering::SeqCst);
            if vue > vues + 2 { Ok(()) } else { Err(vue) }
        })
        .await;
        assert_eq!(monde.boucle.lire(&id).await.unwrap()["etat"], "effet");
        assert_eq!(monde.modele.recus.lock().unwrap().len(), 1);
        creations.finie.store(true, Ordering::SeqCst);
        attendre_les_demandes(&monde, 2).await;
        let (gardes, _) = messages(&monde).await;
        assert!(gardes[2]["content"].as_str().unwrap().contains(PRISE), "{gardes:?}");
        assert_eq!(gardes[3]["content"], "Et demain ?");
    }
}

/// La deuxième image d'une série se fait : elle part à la file avec ce que la première a donné, et la conversation dit que
/// la suite vient.
#[tokio::test(flavor = "multi_thread")]
async fn une_serie_en_cours_est_laissee_a_la_file_avec_ce_qui_est_fait() {
    let creations = Arc::new(FaussesCreations {
        deuxieme_en_route: true,
        ..a_leur_tour()
    });
    let (monde, id) = un_tour_qui_propose(creations.clone()).await;
    monde.modele.ouvert.store(true, Ordering::SeqCst);
    let revue = json!({"requestId": "proposition-2", "approvalToken": "jeton", "call": {"id": APPEL}, "tool": "create_image",
        "workflowName": "Krea 2", "autoAllow": false, "series": {"id": "serie-1", "index": 1, "total": 2}});
    monde.boucle.revue(&revue).await;
    attendre_la_proposition(&monde, &id, "proposition-2").await;
    creations.finie.store(true, Ordering::SeqCst);
    generer(&monde, &id, "proposition-2").await;
    creations.attendre_qu_elle_soit_suivie().await;
    monde.boucle.commencer(nouveau("Et demain ?")).await.unwrap();
    attendre_les_demandes(&monde, 2).await;
    let (gardes, _) = messages(&monde).await;
    let resultat: Value = serde_json::from_str(gardes[2]["content"].as_str().unwrap()).unwrap();
    assert_eq!(
        (
            &resultat["status"],
            &resultat["made"],
            &resultat["asked"],
            &resultat["note"]
        ),
        (&json!("partial"), &json!(1), &json!(2), &Value::Null),
        "{resultat}"
    );
    assert!(
        resultat["message"]
            .as_str()
            .unwrap()
            .starts_with("Série en cours : 1 image sur 2 est faite")
    );
    let confiees = creations.confiees.lock().unwrap();
    let (confiee, travail) = &confiees[0];
    assert_eq!((confiees.len(), travail.as_deref()), (1, Some(TRAVAIL)));
    assert!(
        confiee.contenus.len() == 1 && confiee.contenus[0].contains(PRISE),
        "{confiee:?}"
    );
    assert_eq!(confiee.demande["series"]["index"], 2);
}

/// L'annonce d'une vidéo n'appelle rien, mais ses outils restent écrits : retirés, la demande commencerait autrement et
/// le moteur, qui ne tient qu'une conversation, oublierait celle-ci. Un appel qu'elle ferait quand même est laissé.
#[tokio::test(flavor = "multi_thread")]
async fn l_annonce_garde_le_debut_de_la_demande_et_n_appelle_rien() {
    let creations = Arc::new(FaussesCreations {
        annoncee: true,
        ..FaussesCreations::default()
    });
    creations.finie.store(true, Ordering::SeqCst);
    let demande = || appel("create_image", &json!({"prompt": PROMPT}));
    let reponses = vec![
        Ecrite::Morceaux(vec![demande(), fin("tool_calls")]),
        Ecrite::Morceaux(vec![texte("Voici un phare."), demande(), fin("tool_calls")]),
        Ecrite::Morceaux(vec![texte("Voilà."), fin("stop")]),
    ];
    let monde = monde_avec(axolithe_essais::dossier().unwrap(), reponses, livres(), creations);
    let vue = monde.boucle.commencer(nouveau("Un phare.")).await.unwrap();
    let id = vue["id"].as_str().unwrap().to_string();
    attendre_la_proposition(&monde, &id, PROPOSITION).await;
    let recus = monde.modele.recus.lock().unwrap().clone();
    assert_eq!(recus.len(), 2);
    assert!(recus[0]["tools"].as_array().is_some_and(|outils| !outils.is_empty()));
    assert_eq!(recus[0]["tools"], recus[1]["tools"]);
    assert_eq!(recus[0]["tool_choice"], "auto");
    assert_eq!(recus[1]["tool_choice"], "none");
    let ecrits = |recu: &Value| recu["messages"].as_array().unwrap().clone();
    assert!(ecrits(&recus[1]).starts_with(&ecrits(&recus[0])));
    generer(&monde, &id, PROPOSITION).await;
    attendre_l_etat(&monde.boucle, &id, "fini").await;
    let (gardes, _) = messages(&monde).await;
    let annonce = gardes.iter().find(|m| m["tool_calls"][0]["id"] == APPEL).unwrap();
    assert_eq!(annonce["content"], "Voici un phare.", "{gardes:?}");
}

/// Un message écrit pendant qu'Axolithe annonce ce qu'il propose : il garde son texte et sa place. Il attend la fin de la
/// proposition, créée ou arrêtée, et les mots de l'annonce restent sur son appel.
#[tokio::test(flavor = "multi_thread")]
async fn un_message_ecrit_pendant_une_annonce_garde_son_texte_et_sa_place() {
    for creee in [true, false] {
        let creations = Arc::new(FaussesCreations {
            annoncee: true,
            ..FaussesCreations::default()
        });
        creations.finie.store(true, Ordering::SeqCst);
        let (porte, annonce) = (
            Arc::new(tokio::sync::Notify::new()),
            Arc::new(tokio::sync::Notify::new()),
        );
        // Arrêtée, l'annonce ne vient jamais.
        let mots = vec![texte("Voici ce que je propose : un phare."), fin("stop")];
        let reponses = vec![
            Ecrite::Apres(
                porte.clone(),
                vec![appel("create_image", &json!({"prompt": PROMPT})), fin("tool_calls")],
            ),
            if creee {
                Ecrite::Apres(annonce.clone(), mots)
            } else {
                Ecrite::Jamais
            },
            Ecrite::Morceaux(vec![texte("Tokyo."), fin("stop")]),
        ];
        let monde = monde_avec(axolithe_essais::dossier().unwrap(), reponses, livres(), creations);
        let vue = monde.boucle.commencer(nouveau("Un phare.")).await.unwrap();
        let id = vue["id"].as_str().unwrap().to_string();
        attendre_les_demandes(&monde, 1).await;
        let question = "Quelle est la capitale du Japon ?";
        let depose = monde.boucle.commencer(nouveau(question)).await.unwrap();
        assert_eq!(depose["enAttente"]["message"]["content"], question, "{depose}");
        porte.notify_one();
        attendre_les_demandes(&monde, 2).await;
        if creee {
            annonce.notify_one();
            attendre_la_proposition(&monde, &id, PROPOSITION).await;
            generer(&monde, &id, PROPOSITION).await;
            attendre_que("la réponse à la question", async || {
                let (gardes, _) = messages(&monde).await;
                let repondu = gardes.last().is_some_and(|m| m["content"] == "Tokyo.");
                if repondu { Ok(()) } else { Err(json!(gardes)) }
            })
            .await;
        } else {
            monde.boucle.arreter(&id).await.unwrap();
            attendre_l_etat(&monde.boucle, &id, "interrompu").await;
        }
        let (gardes, _) = messages(&monde).await;
        let ecrits: Vec<&Value> = gardes
            .iter()
            .filter(|m| m["role"] == "user" && m["internal"] != true)
            .map(|m| &m["content"])
            .collect();
        let attendus = if creee {
            vec!["Un phare.", question]
        } else {
            vec!["Un phare."]
        };
        assert_eq!(ecrits, attendus, "{gardes:?}");
        // Son appel, suivi de son seul résultat.
        let rang = gardes.iter().position(|m| m["tool_calls"][0]["id"] == APPEL).unwrap();
        let resultat: Value = serde_json::from_str(gardes[rang + 1]["content"].as_str().unwrap()).unwrap();
        assert_eq!(
            resultat["status"],
            if creee { "success" } else { "cancelled" },
            "{gardes:?}"
        );
        assert_eq!(
            gardes.iter().filter(|m| m["tool_call_id"] == APPEL).count(),
            1,
            "{gardes:?}"
        );
        if creee {
            assert_eq!(gardes[rang]["content"], "Voici ce que je propose : un phare.");
            assert_eq!(gardes[rang + 2]["content"], question);
        }
    }
}

/// Une création de la file finie pendant qu'une réponse l'attendait : le modèle lit son résultat, laissé arriver un
/// instant ; la conversation garde « elle attend son tour » jusqu'à la fin de la réponse, où le serveur l'écrit.
#[tokio::test(flavor = "multi_thread")]
async fn le_modele_lit_le_resultat_arrive_pendant_que_la_reponse_attendait() {
    let video =
        |id: &str| json!({"id": id, "type": "function", "function": {"name": "create_video", "arguments": "{}"}});
    let en_file = axolithe_agent::creation::en_file();
    let ratee = r#"{"status":"error","message":"La carte a manqué de mémoire."}"#;
    let monde = monde_avec(
        axolithe_essais::dossier().unwrap(),
        vec![Ecrite::Morceaux(vec![texte("Tokyo."), fin("stop")])],
        Vec::new(),
        Arc::new(FaussesCreations {
            arrives: vec![("video-1".into(), ratee.into())],
            pas_encore: AtomicUsize::new(3),
            ..FaussesCreations::default()
        }),
    );
    garder(
        &monde,
        json!([
            {"role": "user", "content": "Anime-les."},
            {"role": "assistant", "content": "", "tool_calls": [video("video-1"), video("video-2")]},
            {"role": "tool", "tool_call_id": "video-1", "content": en_file},
            {"role": "tool", "tool_call_id": "video-2", "content": en_file},
        ]),
    )
    .await;
    monde.modele.creation.store(true, Ordering::SeqCst);
    let vue = monde
        .boucle
        .commencer(nouveau("Quelle est la capitale du Japon ?"))
        .await
        .unwrap();
    let id = vue["id"].as_str().unwrap().to_string();
    attendre_la_vue(&monde.boucle, &id, "la réponse en pause", |vue| {
        vue["etape"]["genre"] == "attend"
    })
    .await;
    monde.modele.creation.store(false, Ordering::SeqCst);
    attendre_l_etat(&monde.boucle, &id, "fini").await;
    let recus = monde.modele.recus.lock().unwrap().clone();
    let lu = |appel: &str| {
        let messages = recus[0]["messages"].as_array().unwrap();
        messages.iter().find(|m| m["tool_call_id"] == appel).unwrap()["content"].clone()
    };
    assert_eq!((lu("video-1"), lu("video-2")), (json!(ratee), json!(en_file)));
    let (gardes, _) = messages(&monde).await;
    assert_eq!(gardes[2]["content"], en_file, "{gardes:?}");
}

/// Refusée : ce que l'utilisateur avait changé sur la carte reste à côté du résultat, jamais lu par le
/// modèle.
#[tokio::test(flavor = "multi_thread")]
async fn une_creation_refusee_garde_ses_reglages() {
    let creations = Arc::new(FaussesCreations::default());
    let (monde, id) = un_tour_qui_propose(creations).await;
    let revue = json!({"requestId": "proposition-2", "approvalToken": "jeton", "call": {"id": APPEL}, "tool": "create_image",
        "workflowName": "Krea 2", "autoAllow": false, "modifs": [{"width": 768, "height": 448}, {"nombre": 2}],
        "series": {"id": "serie-1", "index": 1, "total": 2}});
    monde.boucle.revue(&revue).await;
    attendre_la_proposition(&monde, &id, "proposition-2").await;
    monde
        .boucle
        .decider(&id, "proposition-2".into(), Decision::Refuser { carte: false })
        .await
        .unwrap();
    attendre_l_etat(&monde.boucle, &id, "fini").await;
    let (gardes, _) = messages(&monde).await;
    assert_eq!(
        gardes[2]["reprise"],
        json!({"modele": "Krea 2", "modifs": [{"width": 768, "height": 448}, {"nombre": 2}], "faites": 0, "total": 2})
    );
    assert!(gardes[2]["content"].as_str().unwrap().contains("denied"));
    assert!(gardes[2].get("part").is_none());
    monde
        .modele
        .reponses
        .lock()
        .unwrap()
        .insert(0, Ecrite::Morceaux(vec![texte("D’accord."), fin("stop")]));
    let vue = monde.boucle.commencer(nouveau("Merci.")).await.unwrap();
    attendre_l_etat(&monde.boucle, vue["id"].as_str().unwrap(), "fini").await;
    let recus = monde.modele.recus.lock().unwrap();
    assert!(
        recus.iter().all(|recu| !recu.to_string().contains("reprise")),
        "jamais lue"
    );
}

/// Arrêtée en route : où elle en était se garde aussi.
#[tokio::test(flavor = "multi_thread")]
async fn une_creation_arretee_garde_ou_elle_en_etait() {
    let creations = Arc::new(FaussesCreations::default());
    let (monde, id) = un_tour_qui_propose(creations.clone()).await;
    generer(&monde, &id, PROPOSITION).await;
    creations.attendre_qu_elle_soit_suivie().await;
    monde.boucle.arreter(&id).await.unwrap();
    attendre_l_etat(&monde.boucle, &id, "interrompu").await;
    let (gardes, _) = messages(&monde).await;
    assert_eq!(
        (&gardes[2]["part"], &gardes[2]["reprise"]),
        (&json!(0.42), &json!({"modele": "Krea 2"})),
        "{gardes:?}"
    );
}

/// Arrêtée quand sa prise était déjà faite (la carte se libérait) : la conversation garde la prise, et la réponse s'arrête.
#[tokio::test(flavor = "multi_thread")]
async fn une_creation_arretee_trop_tard_garde_sa_prise() {
    let creations = Arc::new(FaussesCreations {
        trop_tard: true,
        ..FaussesCreations::default()
    });
    let (monde, id) = un_tour_qui_propose(creations.clone()).await;
    generer(&monde, &id, PROPOSITION).await;
    creations.attendre_qu_elle_soit_suivie().await;
    monde.boucle.arreter(&id).await.unwrap();
    attendre_l_etat(&monde.boucle, &id, "interrompu").await;
    let (gardes, _) = messages(&monde).await;
    let resultat: Value = serde_json::from_str(gardes[2]["content"].as_str().unwrap()).unwrap();
    assert_eq!(
        (&resultat["status"], &resultat["run_id"]),
        (&json!("success"), &json!(PRISE)),
        "{gardes:?}"
    );
    assert!(gardes[2].get("part").is_none() && gardes[2].get("reprise").is_none());
    assert_eq!(monde.modele.recus.lock().unwrap().len(), 1, "la réponse s'arrête là");
}

/// « Arrêter » juste après « Générer », pendant que le créateur la vérifie : elle est arrêtée là, avant de partir (et d'être
/// payée), sans attendre.
#[tokio::test(flavor = "multi_thread")]
async fn une_creation_arretee_pendant_sa_verification_ne_part_pas() {
    let creations = Arc::new(FaussesCreations {
        en_verification: Some(Arc::default()),
        ..FaussesCreations::default()
    });
    let (monde, id) = un_tour_qui_propose(creations.clone()).await;
    let accord = Accord {
        proposition: PROPOSITION.into(),
        permission: Some("once".into()),
        jeton: Some("jeton".into()),
        ..Accord::default()
    };
    let decision = Decision::Executer(Box::new(accord));
    let (refus, ()) = tokio::join!(monde.boucle.decider(&id, PROPOSITION.into(), decision), async {
        attendre_que("la vérification", async || {
            (!creations.demandees.lock().unwrap().is_empty())
                .then_some(())
                .ok_or("pas encore")
        })
        .await;
        monde.boucle.arreter(&id).await.unwrap();
    });
    assert_eq!(refus.unwrap_err().code, Code::CloudArreteeAvantEnvoi);
    attendre_l_etat(&monde.boucle, &id, "interrompu").await;
    let (gardes, _) = messages(&monde).await;
    let resultat: Value = serde_json::from_str(gardes[2]["content"].as_str().unwrap()).unwrap();
    assert_eq!(resultat["status"], "cancelled", "{gardes:?}");
}

/// Payante, elle ne part pas pendant qu'autre chose tourne : rien n'est perdu, elle attend toujours l'utilisateur, et le
/// tour le dit déjà quand sa page apprend pourquoi.
#[tokio::test(flavor = "multi_thread")]
async fn une_creation_payante_qui_ne_peut_pas_partir_attend_encore() {
    let creations = Arc::new(FaussesCreations::default());
    *creations.refus.lock().unwrap() = Some(Probleme::new(Code::CloudCreationEnCours));
    let (monde, id) = un_tour_qui_propose(creations.clone()).await;
    let accord = Accord {
        proposition: PROPOSITION.into(),
        permission: Some("once".into()),
        jeton: Some("jeton".into()),
        ..Accord::default()
    };
    let refus = monde
        .boucle
        .decider(&id, PROPOSITION.into(), Decision::Executer(Box::new(accord)))
        .await
        .unwrap_err();
    assert_eq!(refus.code, Code::CloudCreationEnCours);
    let vue = monde.boucle.lire(&id).await.unwrap();
    assert_eq!(
        (&vue["etat"], &vue["attente"]["requestId"], &vue["creation"]),
        (&json!("attente"), &json!(PROPOSITION), &Value::Null)
    );
    creations.finie.store(true, Ordering::SeqCst);
    generer(&monde, &id, PROPOSITION).await;
    attendre_l_etat(&monde.boucle, &id, "fini").await;
    let (gardes, _) = messages(&monde).await;
    assert!(gardes[2]["content"].as_str().unwrap().contains(PRISE), "{gardes:?}");
}

/// Historique éteint : rien ne s'écrit, et le modèle relit quand même la conversation, que la page la redonne avec son
/// message ou qu'il ait attendu dans la boîte.
#[tokio::test(flavor = "multi_thread")]
async fn sans_historique_le_modele_relit_la_conversation() {
    let signal = Arc::new(tokio::sync::Notify::new());
    let monde = monde(vec![
        Ecrite::Morceaux(vec![texte("Bonjour Zoé."), fin("stop")]),
        Ecrite::Apres(signal.clone(), vec![texte("Zoé."), fin("stop")]),
        Ecrite::Morceaux(vec![texte("Toujours Zoé."), fin("stop")]),
    ]);
    let sans = |mots: &str, messages: Option<Vec<Value>>| Nouveau {
        historique: false,
        messages,
        consignes: Some("Tutoie-moi.".into()),
        ..nouveau(mots)
    };
    let vue = monde.boucle.commencer(sans("Je m'appelle Zoé.", None)).await.unwrap();
    attendre_l_etat(&monde.boucle, vue["id"].as_str().unwrap(), "fini").await;
    // La page la relit au serveur, qui ne l'a qu'en mémoire.
    let gardee = monde.boucle.gardee(CONVERSATION).await.unwrap();
    let tenus = gardee["messages"].as_array().cloned();
    assert_eq!(tenus.as_ref().map(Vec::len), Some(2));
    let ecrite = monde
        .services
        .base
        .faire(|connexion| axolithe_store::conversations::resume_de(connexion, CONVERSATION))
        .await
        .unwrap();
    assert!(ecrite.is_none(), "rien n'est écrit");

    let vue = monde
        .boucle
        .commencer(sans("Comment je m'appelle ?", tenus))
        .await
        .unwrap();
    attendre_l_etat(&monde.boucle, vue["id"].as_str().unwrap(), "modele").await;
    let attend = monde.boucle.commencer(sans("Et encore ?", None)).await.unwrap();
    assert!(attend.get("enAttente").is_some(), "{attend}");
    signal.notify_one();
    attendre_les_demandes(&monde, 3).await;
    let recus = monde.modele.recus.lock().unwrap().clone();
    let lus = |rang: usize| -> Vec<Value> {
        let messages = recus[rang]["messages"].as_array().cloned().unwrap_or_default();
        assert!(
            messages[0]["content"].to_string().contains("Tutoie-moi."),
            "{messages:?}"
        );
        messages[1..].iter().map(|message| message["content"].clone()).collect()
    };
    assert_eq!(lus(1), ["Je m'appelle Zoé.", "Bonjour Zoé.", "Comment je m'appelle ?"]);
    assert_eq!(
        lus(2),
        [
            "Je m'appelle Zoé.",
            "Bonjour Zoé.",
            "Comment je m'appelle ?",
            "Zoé.",
            "Et encore ?"
        ]
    );
}

/// Axolithe fermé pendant qu'elle se faisait, sans prise : restée sans réponse, elle garde de quoi revenir.
#[tokio::test(flavor = "multi_thread")]
async fn une_creation_restee_sans_reponse_garde_ses_reglages() {
    let monde = monde(vec![]);
    let appel = json!({"id": APPEL, "type": "function", "function": {"name": "create_image", "arguments": "{\"prompt\":\"Un phare\"}"}});
    let demande = json!({"requestId": PROPOSITION, "call": appel, "modifs": [{"seed": 7}]});
    laisse(
        &monde,
        json!([{"role": "user", "content": "Un phare."}, {"role": "assistant", "content": "", "tool_calls": [appel]}]),
        "effet",
        donnees_du_tour("", None),
        Some(json!({"genre": "creation", "appel": APPEL, "proposition": PROPOSITION, "demande": demande})),
    )
    .await;
    monde.boucle.au_lancement().await.unwrap();
    let (gardes, _) = messages(&monde).await;
    assert!(
        gardes[2]["content"].as_str().unwrap().contains("\"unanswered\":true"),
        "{gardes:?}"
    );
    assert_eq!(gardes[2]["reprise"], json!({"modifs": [{"seed": 7}]}));
}

/// Acceptée, elle attend derrière une autre : le tour relu montre la création, et ne demande plus rien ; elle se refuse
/// encore.
#[tokio::test(flavor = "multi_thread")]
async fn une_creation_acceptee_qui_attend_son_tour_ne_demande_plus_rien() {
    for refusee in [false, true] {
        let venu = Arc::new(AtomicBool::new(false));
        let creations = Arc::new(FaussesCreations {
            file: Some(venu.clone()),
            ..FaussesCreations::default()
        });
        creations.finie.store(true, Ordering::SeqCst);
        let (monde, id) = un_tour_qui_propose(creations).await;
        let decision = |decision| monde.boucle.decider(&id, PROPOSITION.into(), decision);
        let accord = Accord {
            proposition: PROPOSITION.into(),
            permission: Some("once".into()),
            jeton: Some("jeton".into()),
            ..Accord::default()
        };
        let suite = async {
            let vue = attendre_l_etat(&monde.boucle, &id, "file").await;
            assert_eq!(
                (&vue["attente"], &vue["creation"]["requestId"], &vue["etape"]["genre"]),
                (&Value::Null, &json!(PROPOSITION), &json!("attend"))
            );
            if refusee {
                decision(Decision::Refuser { carte: true }).await.unwrap();
            }
            venu.store(true, Ordering::SeqCst);
        };
        let (lancee, ()) = tokio::join!(decision(Decision::Executer(Box::new(accord))), suite);
        assert_eq!(lancee.is_err(), refusee);
        let fini = attendre_l_etat(&monde.boucle, &id, "fini").await;
        assert_eq!(fini["creation"], Value::Null);
        let (gardes, _) = messages(&monde).await;
        let resultat: Value = serde_json::from_str(gardes[2]["content"].as_str().unwrap()).unwrap();
        assert_eq!(resultat["status"], if refusee { "denied" } else { "success" });
    }
}

/// Arrêtée seule, sans la réponse : un arrêt, que le modèle n'explique pas, et qui garde de quoi revenir.
#[tokio::test(flavor = "multi_thread")]
async fn une_creation_arretee_seule_n_est_pas_un_echec() {
    let creations = Arc::new(FaussesCreations {
        arretee_seule: true,
        ..FaussesCreations::default()
    });
    let (monde, id) = un_tour_qui_propose(creations.clone()).await;
    generer(&monde, &id, PROPOSITION).await;
    creations.attendre_qu_elle_soit_suivie().await;
    creations.finie.store(true, Ordering::SeqCst);
    attendre_l_etat(&monde.boucle, &id, "fini").await;
    let (gardes, _) = messages(&monde).await;
    let resultat: Value = serde_json::from_str(gardes[2]["content"].as_str().unwrap()).unwrap();
    assert_eq!(
        (&resultat["status"], &gardes[2]["part"], &gardes[2]["reprise"]),
        (&json!("cancelled"), &json!(0.42), &json!({"modele": "Krea 2"}))
    );
    assert_eq!(
        monde.modele.recus.lock().unwrap().len(),
        1,
        "le modèle n'a rien à en dire"
    );
}

/// « Ma bobine » : la page pose les plans sur celle qui est ouverte, le serveur n'en écrit pas une neuve.
#[tokio::test(flavor = "multi_thread")]
async fn un_film_pour_la_bobine_ouverte_revient_a_la_page() {
    let creations = || FaussesCreations {
        plans: 2,
        ..FaussesCreations::default()
    };
    let (_, neuve, dit) = un_film_demande(creations(), "Fais un film de trente secondes dans une rue.").await;
    assert_eq!(neuve["status"], "film_sent", "{neuve}");
    assert_eq!(dit, "", "il se fait sous les yeux : rien n'envoie dans la Bobine");
    let (fini, ouverte, dit) = un_film_demande(creations(), "Ajoute deux plans à ma bobine.").await;
    assert_eq!(fini["etat"], "fini");
    assert!(dit.as_str().unwrap().contains("dans la Bobine"), "{dit}");
    assert!(
        ouverte.get("bobine").is_none() && ouverte["status"] != "film_sent",
        "{ouverte}"
    );
}

/// Un appel commencé, puis la réponse arrêtée à cette fin : ses arguments ne sont pas entiers.
fn appel_coupe(raison: &str) -> Vec<Value> {
    vec![
        dit(json!({"reasoning_content": "Un phare, la nuit, une aurore."})).json(),
        texte("Je la prépare."),
        json!({"choices": [{"index": 0, "delta": {"tool_calls": [{"index": 0, "id": "call_coupe", "function": {"name": "create_image", "arguments": "{\"prompt\": \"A lightho"}}]}}]}),
        fin(raison),
    ]
}

/// Le tour qui demande une image, avec ces réponses du modèle, jusqu'à sa fin ou son arrêt.
async fn un_appel_qui_finit(pensee: Value, distant: bool, reponses: Vec<Vec<Value>>) -> (Monde, Value) {
    un_tour_qui_finit(pensee, distant, reponses.into_iter().map(Ecrite::Morceaux).collect()).await
}

async fn un_tour_qui_finit(pensee: Value, distant: bool, reponses: Vec<Ecrite>) -> (Monde, Value) {
    let monde = monde_avec(
        axolithe_essais::dossier().unwrap(),
        reponses,
        livres(),
        Arc::new(FaussesCreations::default()),
    );
    monde.modele.distant.store(distant, Ordering::SeqCst);
    let mut message = nouveau("Fais-moi une image d'un phare, de nuit, sous une aurore.");
    message.demande.thinking = serde_json::from_value(pensee).unwrap();
    let vue = monde.boucle.commencer(message).await.unwrap();
    let id = vue["id"].as_str().unwrap().to_string();
    let fini = attendre_la_vue(&monde.boucle, &id, "le tour fini ou arrêté", |vue| {
        vue["etat"] == "fini" || vue["etat"] == "echec"
    })
    .await;
    (monde, fini)
}

/// La réflexion a pris toute la longueur et l'appel est coupé : redemandé une fois, sans réflexion. Rien de l'appel
/// coupé ne reste.
#[tokio::test(flavor = "multi_thread")]
async fn un_appel_coupe_par_la_longueur_maximale_est_redemande_sans_reflexion() {
    let (monde, fini) = un_appel_qui_finit(
        json!(true),
        false,
        vec![appel_coupe("length"), vec![texte("Voici."), fin("stop")]],
    )
    .await;
    assert_eq!(fini["etat"], "fini", "{fini}");
    let recus = monde.modele.recus.lock().unwrap().clone();
    let dites: Vec<_> = recus.iter().map(reflexion_de).collect();
    assert_eq!(dites, [(true, None), (false, None)]);
    // La même demande, et ce que la coupure apprend au modèle.
    let relus = recus[1]["messages"].as_array().unwrap();
    assert_eq!(recus[0]["messages"], json!(relus[..relus.len() - 1]));
    let appris = relus.last().unwrap()["content"].as_str().unwrap();
    assert!(
        appris.contains("inside the arguments of a `create_image` call"),
        "{appris}"
    );
    let (gardes, _) = messages(&monde).await;
    assert_eq!(gardes.len(), 2, "{gardes:?}");
    assert_eq!(gardes[1]["content"], "Voici.");
    assert!(!json!(gardes).to_string().contains("tool_calls"), "{gardes:?}");
}

/// La réflexion réécrit sans fin le même passage : elle est arrêtée, et la réponse redemandée sans réflexion. Son temps reste
/// dans la trace ; rien de ce qu'elle répétait n'est gardé.
#[tokio::test(flavor = "multi_thread")]
async fn une_reflexion_qui_tourne_en_rond_est_arretee_et_la_reponse_redemandee() {
    let passage: String = (0..80).map(|n| format!("Peut-être montrer l'écume {n} ? ")).collect();
    let sans_fin = Ecrite::SansFin(
        (0..9)
            .map(|_| dit(json!({"reasoning_content": passage})).json())
            .collect(),
    );
    let suite = Ecrite::Morceaux(vec![texte("Voici."), fin("stop")]);
    let (monde, fini) = un_tour_qui_finit(json!(true), false, vec![sans_fin, suite]).await;
    assert_eq!(fini["etat"], "fini", "{fini}");
    let recus = monde.modele.recus.lock().unwrap().clone();
    let dites: Vec<_> = recus.iter().map(reflexion_de).collect();
    assert_eq!(dites, [(true, None), (false, None)]);
    assert_eq!(recus[0]["messages"], recus[1]["messages"]);
    let (gardes, _) = messages(&monde).await;
    assert_eq!(gardes.len(), 2, "{gardes:?}");
    assert_eq!(gardes[1]["content"], "Voici.");
    assert!(gardes[1].get("reasoning_content").is_none(), "{gardes:?}");
    assert_eq!(gardes[1]["etapes"][0]["genre"], "pense", "{gardes:?}");
}

/// Un modèle dont le calcul déraille écrit « //// » sans fin dans sa réponse : elle s'arrête, gardée avec ce qu'il pensait,
/// et l'erreur se dit. D'un service en ligne aussi.
#[tokio::test(flavor = "multi_thread")]
async fn une_reponse_d_un_seul_motif_sans_fin_est_arretee_et_gardee() {
    for distant in [false, true] {
        let mut morceaux = vec![dit(json!({"reasoning_content": "Un phare."})).json(), texte("Voici : ")];
        morceaux.extend((0..200).map(|_| texte(&"/".repeat(40))));
        let (monde, fini) = un_tour_qui_finit(json!(true), distant, vec![Ecrite::SansFin(morceaux)]).await;
        assert_eq!(fini["etat"], "echec", "{fini}");
        assert_eq!(fini["fin"]["code"], Code::BoucleErreurInattendue.cle(), "{fini}");
        assert_eq!(monde.modele.recus.lock().unwrap().len(), 1);
        let (gardes, _) = messages(&monde).await;
        assert_eq!(gardes.len(), 2, "{gardes:?}");
        assert!(gardes[1]["content"].as_str().unwrap().starts_with("Voici : ////"));
        assert_eq!(gardes[1]["reasoning_content"], "Un phare.");
    }
}

/// Le même motif sans fin dans les paramètres d'un appel d'outil : arrêté aussi, l'appel ne part pas, le texte d'avant reste.
#[tokio::test(flavor = "multi_thread")]
async fn un_motif_sans_fin_dans_les_parametres_d_un_appel_est_arrete() {
    let appel = |arguments: &str| json!({"choices": [{"index": 0, "delta": {"tool_calls": [{"index": 0, "id": "call_fou", "function": {"name": "create_image", "arguments": arguments}}]}}]});
    let mut morceaux = vec![texte("Je la prépare."), appel("{\"prompt\": \"")];
    morceaux.extend((0..200).map(|_| {
        json!({"choices": [{"index": 0, "delta": {"tool_calls": [{"index": 0, "function": {"arguments": "/".repeat(40)}}]}}]})
    }));
    let (monde, fini) = un_tour_qui_finit(json!(false), false, vec![Ecrite::SansFin(morceaux)]).await;
    assert_eq!(fini["etat"], "echec", "{fini}");
    assert_eq!(fini["fin"]["code"], Code::BoucleErreurInattendue.cle(), "{fini}");
    assert_eq!(monde.modele.recus.lock().unwrap().len(), 1);
    let (gardes, _) = messages(&monde).await;
    assert_eq!(gardes.len(), 2, "{gardes:?}");
    assert_eq!(gardes[1]["content"], "Je la prépare.");
    assert!(gardes[1].get("tool_calls").is_none(), "{gardes:?}");
}

/// Coupé encore, une fois tout expliqué au modèle de cet ordinateur : la vraie cause et son remède. Un service en ligne,
/// payant, n'est pas redemandé.
#[tokio::test(flavor = "multi_thread")]
async fn un_appel_coupe_sans_remede_dit_la_longueur_maximale_et_son_reglage() {
    for (pensee, distant, demandes, code) in [
        (json!(true), false, 3, "boucle-appel-coupe"),
        (json!(false), false, 3, "boucle-appel-coupe"),
        (json!(true), true, 1, "boucle-appel-coupe-en-ligne"),
    ] {
        let reponses = vec![appel_coupe("length"); 4];
        let (monde, fini) = un_appel_qui_finit(pensee.clone(), distant, reponses).await;
        assert_eq!(monde.modele.recus.lock().unwrap().len(), demandes, "{pensee} {distant}");
        let attendu = axolithe_core::textes::texte(
            match code {
                "boucle-appel-coupe" => Code::BoucleAppelCoupe,
                _ => Code::BoucleAppelCoupeEnLigne,
            },
            &[("n", "4\u{202f}096".to_string())],
        );
        assert!(fini.to_string().contains(&attendu), "{fini}");
        let (gardes, _) = messages(&monde).await;
        assert!(!json!(gardes).to_string().contains("tool_calls"), "{gardes:?}");
    }
}

/// Un appel incomplet pour une autre raison : redemandé trois fois au modèle de cet ordinateur, jamais à un service en
/// ligne, puis l'erreur d'avant.
#[tokio::test(flavor = "multi_thread")]
async fn un_appel_incomplet_pour_une_autre_raison_garde_son_erreur() {
    for (raison, code) in [
        ("stop", Code::BoucleAppelIncomplet),
        ("tool_calls", Code::ParametresAppelInvalides),
    ] {
        for (distant, demandes) in [(false, 4), (true, 1)] {
            let (monde, fini) = un_appel_qui_finit(json!(true), distant, vec![appel_coupe(raison); 5]).await;
            assert_eq!(monde.modele.recus.lock().unwrap().len(), demandes, "{raison} {distant}");
            assert_eq!(fini["fin"]["code"], code.cle(), "{fini}");
        }
    }
}

/// Après une création, Axolithe n'attend plus rien du modèle : un appel illisible ne le relance pas, et rien ne se dit.
#[tokio::test(flavor = "multi_thread")]
async fn un_appel_illisible_apres_une_creation_ne_relance_rien() {
    let rate = vec![texte("[TOOL_CALLS]create_image[ARGS]{prompt"), fin("stop")];
    let (monde, fini) = apres_une_image(json!(false), vec![rate; 3]).await;
    assert_eq!(monde.modele.recus.lock().unwrap().len(), 2);
    assert_eq!(fini["texte"], "");
}
