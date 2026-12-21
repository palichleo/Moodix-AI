//! Les appels d'agent d'une réponse, faits dans l'ordre (`moodix-outils`). Chacun est noté comme l'effet en cours,
//! la conversation écrite, avant de partir : après un arrêt du serveur, il n'est jamais refait (`reprendre` finit le
//! tour, et son appel sans résultat reçoit « resté sans suite »). Son résultat est rendu au modèle tel que l'outil le
//! donne, erreur exacte comprise. Une image lue lui est montrée dans un message à part, après tous les résultats :
//! un résultat d'outil n'est que du texte pour les gabarits de llama.cpp, et les résultats d'une même réponse doivent
//! se suivre.
//!
//! L'accord de l'utilisateur (une écriture hors du Workspace, une commande) : l'outil le demande (`Contexte::obtenir`),
//! la demande arrive ici, qui applique la règle (`crate::accords` : le réglage général, ce qui est retenu pour le
//! projet), puis, s'il le faut, la pose à la page : le tour attend (`Attente::Accord`, l'étape « attend »), l'effet en
//! cours toujours noté, et lit sa réponse sur `reponses` (Autoriser, Refuser, Toujours autoriser). Un refus est rendu
//! au modèle par l'outil, qui garde ses outils. Arrêté pendant l'attente, rien n'est lancé ; le serveur arrêté
//! pendant l'attente, l'appel n'est jamais refait ; la page fermée, le tour attend sa réponse.

use futures_util::future::BoxFuture;
use serde_json::{Value, json};
use tokio::sync::{mpsc, oneshot};

use super::{Arret, Conduite, Reponse};
use crate::accords::{self, Decision, Question, Reglage};
use crate::tour::{Attente, Effet, EtatTour};
use moodix_core::{Code, Probleme};
use moodix_outils::{Accord, Contexte, Demande, Rendu, plan};
use moodix_store::etapes::Genre;
use moodix_store::reglages::{self, Cle};

/// L'accord qu'un outil demande, passé à la conduite qui le décide : la règle, puis la page.
struct ParLaConduite {
    envoi: mpsc::UnboundedSender<(Demande, oneshot::Sender<bool>)>,
}

impl Accord for ParLaConduite {
    fn demander<'a>(&'a self, demande: &'a Demande) -> BoxFuture<'a, bool> {
        Box::pin(async move {
            let (retour, recu) = oneshot::channel();
            if self.envoi.send((demande.clone(), retour)).is_err() {
                return false;
            }
            recu.await.unwrap_or(false)
        })
    }
}

impl Conduite {
    /// Les appels d'agent, dans l'ordre ; `ecrits` : les arguments que le modèle a écrits pour chacun.
    pub(super) async fn appels_d_agent(&mut self, appels: &[Value], ecrits: &[String]) -> Result<(), Arret> {
        let Some(boite) = self.agent.clone() else {
            return Err(Probleme::new(Code::AgentOutilIndisponible).into());
        };
        let annulation = self.vivant.annulation.clone();
        let mut images: Vec<Value> = Vec::new();
        for (appel, ecrit) in appels.iter().zip(ecrits) {
            let id = appel["id"].as_str().unwrap_or_default().to_string();
            let outil = appel
                .pointer("/function/name")
                .and_then(Value::as_str)
                .unwrap_or_default();
            // Le même appel une troisième fois de suite : pas fait, le modèle lit pourquoi.
            let mut repete = self.donnees().compteurs.repete;
            let refait = repete.compter(outil, ecrit);
            self.changer(|d| d.compteurs.repete = repete);
            if let Some(message) = refait {
                self.resultat_texte(&id, message);
                continue;
            }
            // Le plan n'est pas une étape : il se montre à part (son appel reste noté comme les autres).
            let nom = crate::agent::outil_vise(&boite, outil).unwrap_or_else(|| outil.to_string());
            let etape = crate::agent::genre(&nom);
            if let Some(genre) = etape {
                self.vivant
                    .etape_commence(genre, &crate::agent::vise(&boite, outil, ecrit));
            }
            let effet = Effet::Agent {
                appel: id.clone(),
                outil: outil.to_string(),
            };
            self.ecrire(EtatTour::Effet, Some(&effet), true).await?;
            let (envoi, mut demandes) = mpsc::unbounded_channel();
            let accord = ParLaConduite { envoi };
            let contexte = Contexte {
                accord: &accord,
                annulation: &annulation,
                lanceur: None,
            };
            let fait = {
                let en_cours = boite.appeler(outil, ecrit, &contexte);
                tokio::pin!(en_cours);
                loop {
                    tokio::select! {
                        fait = &mut en_cours => break fait,
                        Some((demande, retour)) = demandes.recv() => {
                            let accorde = self.accord(&effet, &demande).await?;
                            let _ = retour.send(accorde);
                        }
                    }
                }
            };
            let sortie = match fait {
                Ok(sortie) => sortie,
                // Arrêté par l'utilisateur : l'appel reste sans résultat, le tour s'arrête.
                Err(_) => return Err(Arret::Arrete),
            };
            if etape.is_some() {
                self.vivant.etape_finie(Some(&sortie.detail));
            }
            // Un plan accepté devient celui du tour : la page le montre, la conversation le garde.
            if nom == plan::NOM
                && !sortie.echoue
                && let Some(taches) = plan::Plan::new().lire_l_appel(ecrit)
            {
                self.changer(|d| d.taches = crate::taches::du_plan(&taches));
            }
            match sortie.rendu {
                Rendu::Texte(texte) => self.resultat_texte(&id, texte),
                Rendu::Image { adresse, texte } => {
                    images.push(json!({
                        "role": "user",
                        "internal": true,
                        crate::agent::IMAGE_LUE: id,
                        "content": [
                            {"type": "text", "text": texte},
                            {"type": "image_url", "image_url": {"url": adresse}},
                        ],
                    }));
                    self.resultat_texte(&id, texte);
                }
            }
        }
        self.messages.extend(images);
        Ok(())
    }

    /// Ce que devient la demande d'accord d'un outil : la règle d'abord, puis l'utilisateur. Une erreur de lecture
    /// de la base vaut un refus.
    async fn accord(&mut self, effet: &Effet, demande: &Demande) -> Result<bool, Arret> {
        let projet = self.projet.clone();
        let lu = self
            .services
            .base
            .faire(move |connexion| {
                Ok((
                    reglages::lire_dans(connexion, Cle::Agent)?,
                    moodix_store::accords::liste(connexion, &projet)?,
                ))
            })
            .await;
        let (reglage, retenus) = match lu {
            Ok(lu) => lu,
            Err(probleme) => {
                tracing::warn!("Accord refusé, réglage illisible : {probleme}");
                return Ok(false);
            }
        };
        match accords::decider(Reglage::lu(reglage.as_ref()), demande, &retenus) {
            Decision::Accorde => Ok(true),
            Decision::Refuse => Ok(false),
            Decision::Demander(question) => self.demander_l_accord(effet, demande, question).await,
        }
    }

    /// La demande posée à l'utilisateur, le tour en attente jusqu'à sa réponse. Arrêté : refusé (l'appel est ensuite
    /// dit arrêté).
    async fn demander_l_accord(&mut self, effet: &Effet, demande: &Demande, question: Question) -> Result<bool, Arret> {
        let id = uuid::Uuid::new_v4().to_string();
        self.vivant.etape_commence(Genre::Attend, &question.detail);
        self.changer(|d| {
            d.attente = Some(Attente::Accord {
                appel: effet.appel().to_string(),
                demande: question.json(&id, &demande.outil),
            });
        });
        self.ecrire(EtatTour::Attente, Some(effet), false).await?;
        let annulation = self.vivant.annulation.clone();
        let choix = loop {
            let recue = tokio::select! {
                reponse = self.reponses.recv() => reponse,
                () = annulation.annulee() => None,
            };
            match recue {
                Some(Reponse::Accord { id: dit, choix }) if dit == id => break Some(choix),
                // Une décision sur une proposition d'avant restée dans un autre onglet : refusée, l'accord attend.
                Some(Reponse::Decision(decidee)) => {
                    let _ = decidee.retour.send(Err(Probleme::new(Code::BoucleTourSansAttente)));
                }
                Some(Reponse::Accord { .. } | Reponse::SurPrises(_) | Reponse::Personnage { .. }) => {}
                None => break None,
            }
        };
        self.vivant.etape_finie(None);
        self.changer(|d| d.attente = None);
        let Some(choix) = choix else {
            return Ok(false);
        };
        let (accorde, retenu) = accords::repondre(&question, choix);
        if let Some(retenu) = retenu {
            let projet = self.projet.clone();
            let ecrit = self
                .services
                .base
                .faire(move |connexion| moodix_store::accords::retenir(connexion, &projet, &retenu))
                .await;
            if let Err(probleme) = ecrit {
                tracing::warn!("Accord non retenu : {probleme}");
            }
        }
        if let Some(genre) = crate::agent::genre(&demande.outil) {
            self.vivant.etape_commence(genre, &demande.detail);
        }
        self.ecrire(EtatTour::Effet, Some(effet), false).await?;
        Ok(accorde)
    }

    /// Les outils d'agent du tour, lus une fois : rien quand la capacité est éteinte, ou son réglage illisible.
    pub(super) async fn lire_l_agent(&mut self) {
        if self.agent.is_some() {
            return;
        }
        match self.services.modeles.agent(&self.projet).await {
            Ok(boite) => self.agent = boite.map(std::sync::Arc::new),
            Err(probleme) => tracing::warn!("Outils d'agent non donnés : {probleme}"),
        }
    }
}
