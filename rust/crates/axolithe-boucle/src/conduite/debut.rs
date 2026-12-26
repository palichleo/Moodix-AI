//! Ce qui commence un tour : la conversation lue, ce qui attendait dans la boîte livré avec le message, le tout écrit d'une
//! seule transaction ; ou le message mis en attente, quand une réponse y tourne déjà.

use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Instant;

use futures_util::future::BoxFuture;
use serde_json::{Map, Value, json};
use tokio::sync::Mutex as MutexAsync;

use super::memoire::{self, ARappeler};
use super::vivant::{oublier_les_finis, une_reponse_en_cours};
use super::{
    Commence, Conduite, Nouveau, Reponse, Services, Suivis, Verdict, Vivant, a_garder, arrivees, creation, regard,
    remise, repartir, sous_agents, suite,
};
use crate::tour::{Attente, Compteurs, Donnees, EtatTour};
use axolithe_agent::transcription;
use axolithe_core::{Code, Probleme};

/// Démarre un tour, ou met le message en attente quand une réponse tourne déjà dans sa conversation. Le message est
/// écrit avec le tour, dans une seule transaction.
pub async fn commencer(
    services: Arc<Services>,
    nouveau: Nouveau,
    vivants: Arc<MutexAsync<Vec<Arc<Vivant>>>>,
    suivis: Suivis,
) -> Result<Commence, Probleme> {
    commencer_avec(services, nouveau, vivants, suivis, None, None).await
}

/// `commencer`, avec les messages déjà pris dans la boîte quand c'est elle qui lance la réponse (`boite`). Une réponse
/// qui finit peut en lancer une autre par ici : le type nommé rompt ce cercle.
pub(super) fn commencer_avec(
    services: Arc<Services>,
    nouveau: Nouveau,
    vivants: Arc<MutexAsync<Vec<Arc<Vivant>>>>,
    suivis: Suivis,
    boite: Option<arrivees::DeLaBoite>,
    famille: Option<sous_agents::Famille>,
) -> BoxFuture<'static, Result<Commence, Probleme>> {
    Box::pin(async move {
        let mut pris: Vec<i64> = boite.as_ref().map(|boite| boite.ids.clone()).unwrap_or_default();
        let commence = commencer_dedans(services.clone(), nouveau, vivants, suivis, boite, famille, &mut pris).await;
        // Rien n'a commencé : les messages pris dans la boîte y retournent.
        if commence.is_err() {
            arrivees::remettre(&services, pris).await;
        }
        commence
    })
}

/// `pris` : les messages pris dans la boîte, à y remettre si rien ne commence.
async fn commencer_dedans(
    services: Arc<Services>,
    nouveau: Nouveau,
    vivants: Arc<MutexAsync<Vec<Arc<Vivant>>>>,
    suivis: Suivis,
    boite: Option<arrivees::DeLaBoite>,
    famille: Option<sous_agents::Famille>,
    pris: &mut Vec<i64>,
) -> Result<Commence, Probleme> {
    if let Some(famille) = &famille {
        tracing::info!(
            "Sous-agent « {} » ({}) de la conversation {}",
            famille.nom,
            famille.genre.nom(),
            famille.parent
        );
    }
    let mut gardes = remise::vivants_libres(&services, &vivants, &nouveau.conversation).await;
    let suite = boite.as_ref().and_then(|boite| boite.suite.clone());
    if let Some(suite) = &suite {
        let occupee = une_reponse_en_cours(&gardes, &nouveau.conversation);
        if occupee || !suite::encore_dues(&services.base, &nouveau.conversation, suite).await? {
            return Err(Probleme::new(Code::BoucleTourEnCours));
        }
    }
    let mut en_memoire = oublier_les_finis(&mut gardes, &nouveau.conversation);
    // Une proposition ou l'image d'un personnage y attendait une réponse : ce message lui en tient lieu.
    let en_attente = gardes
        .iter()
        .find(|vivant| vivant.conversation == nouveau.conversation)
        .filter(|vivant| {
            matches!(
                vivant.attente(),
                Some(Attente::Creation { .. } | Attente::Personnage { .. })
            )
        })
        .cloned();
    if let Some(ancien) = en_attente {
        drop(gardes);
        refuser_ce_qui_attend(&ancien).await;
        gardes = vivants.lock().await;
        en_memoire = oublier_les_finis(&mut gardes, &nouveau.conversation).or(en_memoire);
    }
    // Ici, d'où les tours vivants ne sont plus lâchés : la proposition refusée plus haut a pu faire partir une suite.
    if suite.is_none() {
        en_memoire = suite::ceder(&mut gardes, &nouveau.conversation).or(en_memoire);
    }
    let en_cours = gardes.iter().find(|vivant| vivant.conversation == nouveau.conversation);
    if let Some(en_cours) = en_cours {
        // Une réponse tourne : le message attend dans la boîte de la conversation (la régénération, elle, attend la
        // fin). Lancée par la boîte et devancée par un autre message : ses messages y retournent.
        // Régénérer attend la fin ; un sous-agent qui travaille encore ne se reprend pas.
        if boite.is_some() || nouveau.regenerer || famille.is_some() {
            return Err(Probleme::new(Code::BoucleTourEnCours));
        }
        // Un sous-agent qui a dit ses derniers mots ne lira plus rien.
        if en_cours.close.load(Ordering::SeqCst) {
            return Err(Probleme::new(Code::SousAgentFini));
        }
        let conversation = nouveau.conversation.clone();
        let depose = arrivees::a_deposer(&nouveau);
        let arrivee = services
            .base
            .faire(move |connexion| axolithe_store::arrivees::deposer(connexion, &conversation, &depose))
            .await?;
        // Dans la boîte d'abord : sa création, que le tour peut laisser à la file, ne le fait plus attendre (`suivre`), ni ses
        // sous-agents.
        en_cours.message_depose.store(true, Ordering::SeqCst);
        sous_agents::laisser_en_fond(&services.fil, &gardes, &nouveau.conversation);
        return Ok(Commence::EnAttente(arrivee));
    }
    // La conversation d'un sous-agent qui a fini ne repart pas seule (son genre et ses outils sont ceux que la
    // conversation principale lui a donnés) : la principale peut le reprendre par `task_id`.
    if famille.is_none() && !nouveau.regenerer {
        let conversation = nouveau.conversation.clone();
        let parente = services
            .base
            .faire(move |connexion| axolithe_store::sous_agents::parente(connexion, &conversation))
            .await?;
        if parente.is_some() {
            return Err(Probleme::new(Code::SousAgentFini));
        }
    }
    let id = uuid::Uuid::new_v4().to_string();
    let conversation = nouveau.conversation.clone();
    let historique = nouveau.historique;
    let lue = match historique {
        true => repartir::lue(&services, &conversation, suite.is_none() && famille.is_none()).await?,
        false => None,
    };
    // Effacée pendant que la suite se préparait : elle ne revient pas.
    if suite.is_some() && historique && lue.is_none() {
        return Err(Probleme::new(Code::ConversationOuImageIntrouvable));
    }
    // Commencée par un avis : personne n'a de message à reprendre si elle s'arrête, et elle est à part dans le fil.
    let rappel = suite.is_none() && !nouveau.regenerer && nouveau.message["internal"] == true;
    let incomplete = lue.as_ref().is_some_and(|lue| lue["incomplete"] == true);
    let (mut messages, revision, consignes) = match &lue {
        Some(lue) => {
            if repartir::a_change(lue, nouveau.revision) {
                return Err(repartir::perimee(Code::BoucleConversationChangee));
            }
            let mut messages = repartir::messages_de(lue);
            // Son dernier message jamais parti attend dans la saisie de la page (`au_fil`, non) : c'est lui qui repart. Celui d'un
            // sous-agent n'attend nulle part ailleurs : il reste ; de même quand Axolithe reprend seul, personne ne le renvoie.
            if famille.is_none()
                && !rappel
                && !nouveau.regenerer
                && !nouveau.au_fil
                && incomplete
                && axolithe_store::messages::attend_sa_reponse(&messages)
            {
                messages.pop();
            }
            (
                messages,
                lue.get("revision").and_then(Value::as_i64),
                lue.get("instructions").and_then(Value::as_str).map(str::to_string),
            )
        }
        None => {
            let messages = nouveau.messages.clone().or(en_memoire).filter(|_| !historique);
            (transcription::appels_fermes(&messages.unwrap_or_default()), None, None)
        }
    };
    let message = if nouveau.regenerer {
        let depart = repartir::couper(messages, incomplete, &nouveau.message)?;
        messages = depart.restent;
        depart.message
    } else {
        nouveau.message.clone()
    };
    let consignes = consignes.or_else(|| {
        // (Sans historique, seule la page les tient : elle les redonne à chaque message.)
        if messages.is_empty() || !historique {
            Some(
                nouveau
                    .consignes
                    .clone()
                    .unwrap_or_else(|| nouveau.consignes_globales.clone()),
            )
        } else {
            None
        }
    });
    // Les messages qui attendaient dans la boîte (écrits pendant la réponse d'avant) passent avant celui-ci.
    let boite = match boite {
        Some(boite) => boite,
        None if nouveau.regenerer => arrivees::DeLaBoite {
            avant: Vec::new(),
            ids: Vec::new(),
            suite: None,
        },
        None => {
            let conversation = conversation.clone();
            let avant = services
                .base
                .faire(move |connexion| axolithe_store::arrivees::prendre(connexion, &conversation, usize::MAX))
                .await?;
            let ids: Vec<i64> = avant.iter().map(|a| a.id).collect();
            pris.clone_from(&ids);
            arrivees::DeLaBoite {
                avant: arrivees::messages_de(&avant),
                ids,
                suite: None,
            }
        }
    };
    crate::bilan::clore(&mut messages);
    let mut message = message;
    if rappel {
        message[axolithe_store::suite::CHAMP] = json!(true);
    }
    // Ce que l'utilisateur vient d'écrire : à lire par la mémoire quand la réponse finira. Régénéré, il l'a déjà été.
    let a_retenir = match famille.is_none() && !nouveau.regenerer {
        true => memoire::a_retenir(&boite.avant) + memoire::a_retenir(std::slice::from_ref(&message)),
        false => 0,
    };
    messages.extend(boite.avant);
    messages.push(message);
    remettre_les_copies(&mut messages, &nouveau.copies);
    suite::poser_le_venu(&mut messages, suite.as_ref().and_then(|suite| suite.venu.as_ref()));
    let vu_depuis = if famille.is_none() && suite.is_none() {
        regard::depuis(&services.base, &conversation, nouveau.regenerer).await?
    } else {
        None
    };
    let essais = suite.as_ref().map_or(0, |suite| suite.essais);
    // Celui où elle est maintenant : une autre fenêtre a pu la déplacer depuis que celle-ci l'a lue.
    let projet = lue.as_ref().and_then(|lue| lue["projectId"].as_str());
    let donnees = Donnees {
        projet: projet.unwrap_or(&nouveau.projet).to_string(),
        demande: nouveau.demande.clone(),
        // Un sous-agent n'a jamais les outils de création : ceux de l'agent seuls.
        compteurs: Compteurs {
            creations: famille.is_none(),
            iterations: suite.as_ref().map_or(0, |suite| suite.iterations),
            ..Compteurs::default()
        },
        texte: String::new(),
        raisonnement: String::new(),
        note: String::new(),
        attente: None,
        fin: None,
        creation: None,
        plan: None,
        personnage: None,
        etapes: Vec::new(),
        bilan: None,
        bloc: None,
        taches: Vec::new(),
        vu_depuis,
        message_le: None,
        suite_due: None,
        cachee: suite.is_some(),
        suites: suite.map(|suite| suite.appels).unwrap_or_default(),
        rappel,
        fond: None,
        a_retenir,
        dehors: String::new(),
    };
    let tour = Vivant::neuf(
        (id, conversation.clone()),
        EtatTour::Recu,
        donnees,
        famille,
        Some(Instant::now()),
    );
    let vivant = tour.0.clone();
    let mut conduite = Conduite {
        historique,
        consignes,
        messages,
        revision,
        livres: rappel,
        a_rappeler: match a_retenir {
            0 => ARappeler::Relire,
            _ => ARappeler::Donner,
        },
        ..Conduite::neuve(&services, tour, &vivants, &suivis)
    };
    // Le message et le tour écrits ensemble : le tour existe dès que le message est gardé.
    conduite.a_effacer = boite.ids;
    conduite.ecrire(EtatTour::Recu, None, true).await?;
    sous_agents::suivre(&gardes, &conversation, &conduite.messages);
    let repartie = nouveau.regenerer.then(|| a_garder(&conduite.messages));
    gardes.push(vivant.clone());
    drop(gardes);
    let relance = (services, vivants.clone(), suivis, conversation, vivant.clone());
    tokio::spawn(async move {
        let etat = conduite.conduire().await;
        let (services, vivants, suivis, conversation, vivant) = relance;
        arrivees::relancer(services, vivants, suivis, conversation, etat, vivant, essais).await;
    });
    Ok(Commence::Tour(vivant, repartie))
}

/// Un message sur une conversation dont la proposition attend « Générer » : elle est refusée, son tour finit,
/// et le message part (la page le faisait par « Refuser » du Studio) ; acceptée, et qui attend son tour dans la
/// file, elle y garde sa place et se fera seule. L'image d'un personnage qui attend d'être
/// vérifiée : le remplacement est annulé (`decline` du Studio).
async fn refuser_ce_qui_attend(ancien: &Vivant) {
    let mut retour_de_la_creation = None;
    let reponse = match ancien.attente() {
        Some(Attente::Personnage { .. }) => Reponse::Personnage {
            verdict: Verdict::Annuler,
            prompt: String::new(),
        },
        Some(Attente::Creation { demande, .. }) => {
            let (retour, recu) = tokio::sync::oneshot::channel();
            retour_de_la_creation = Some(recu);
            Reponse::Decision(Box::new(creation::Decidee {
                proposition: demande
                    .get("requestId")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string(),
                decision: creation::Decision::Laisser,
                retour,
            }))
        }
        Some(Attente::SurPrises { .. } | Attente::Accord { .. }) | None => {
            let (retour, _recu) = tokio::sync::oneshot::channel();
            Reponse::Decision(Box::new(creation::Decidee {
                proposition: String::new(),
                decision: creation::Decision::Refuser { carte: false },
                retour,
            }))
        }
    };
    let _ = ancien.repondre(reponse);
    for _ in 0..200 {
        // Elle garde son tour (une série commencée, une étape d'un personnage) : le message attend dans la boîte.
        let reste = retour_de_la_creation
            .as_mut()
            .is_some_and(|recu| matches!(recu.try_recv(), Ok(Err(_))));
        if reste || ancien.etat().fini() {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
}

/// Les copies réduites données par la page, posées sur les images qui n'en ont pas.
pub(super) fn remettre_les_copies(messages: &mut [Value], copies: &Map<String, Value>) {
    for message in messages {
        let Some(parties) = message.get_mut("content").and_then(Value::as_array_mut) else {
            continue;
        };
        for partie in parties {
            if partie.get("type").and_then(Value::as_str) != Some("image_url") || partie.get("image_url").is_some() {
                continue;
            }
            let copie = partie
                .get("file")
                .and_then(Value::as_str)
                .and_then(|fichier| copies.get(fichier))
                .cloned();
            if let (Some(copie), Some(objet)) = (copie, partie.as_object_mut()) {
                objet.insert("image_url".into(), json!({"url": copie}));
            }
        }
    }
}
