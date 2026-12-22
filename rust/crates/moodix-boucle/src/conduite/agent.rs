//! Les appels d'agent d'une réponse, faits dans l'ordre (`moodix-outils`). Chacun est noté comme l'effet en cours,
//! la conversation écrite, avant de partir : après un arrêt du serveur, il n'est jamais refait (`reprendre` finit le
//! tour, et son appel sans résultat reçoit « resté sans suite »). Son résultat est rendu au modèle tel que l'outil le
//! donne, erreur exacte comprise. Une image lue lui est montrée dans un message à part, après tous les résultats :
//! un résultat d'outil n'est que du texte pour les gabarits de llama.cpp, et les résultats d'une même réponse doivent
//! se suivre.
//!
//! L'accord de l'utilisateur (une lecture hors du Workspace, une écriture, une commande) : l'outil le demande
//! (`Contexte::obtenir`), la demande arrive ici, qui applique la règle (`crate::accords` : le niveau du fournisseur du
//! modèle qui répond, ce qui est retenu pour le projet), puis, s'il le faut, la pose à la page : le tour attend (`Attente::Accord`, l'étape « attend »), l'effet en
//! cours toujours noté, et lit sa réponse sur `reponses` (Autoriser, Refuser, Toujours autoriser). Un refus est rendu
//! au modèle par l'outil, qui garde ses outils. Arrêté pendant l'attente, rien n'est lancé ; le serveur arrêté
//! pendant l'attente, l'appel n'est jamais refait ; la page fermée, le tour attend sa réponse.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};

use futures_util::future::BoxFuture;
use serde_json::{Value, json};
use tokio::sync::{mpsc, oneshot};

use super::sous_agents::Lance;
use super::{Arret, Conduite};
use crate::accords::{self, Decision, Niveau, Question};
use crate::tour::{Attente, Effet, EtatTour};
use moodix_core::{Code, Probleme};
use moodix_outils::sous_agent::Fin;
use moodix_outils::{Accord, Contexte, Demande, Rendu, plan};
use moodix_store::reglages::{self, Cle};

/// Une demande d'accord en route vers la conduite qui la décide.
pub(super) struct DemandeDAccord {
    demande: Demande,
    /// Le sous-agent qui la fait (son nom) ; rien : la conversation elle-même.
    qui: Option<String>,
    /// L'adresse de la page est déjà dans la conversation du sous-agent (`vues::vue`).
    vue: bool,
    /// Où dire qu'elle est posée à l'utilisateur : une demande que la règle décide ne l'est jamais.
    posee: Option<oneshot::Sender<()>>,
    retour: oneshot::Sender<bool>,
}

/// Ce qu'une conduite fait pour ses outils et ses sous-agents pendant qu'ils travaillent.
pub(super) enum DemandeALaConduite {
    Accord(DemandeDAccord),
    /// Un sous-agent passe le bloc de réponses : la question « Continuer ? » de toute la famille.
    Continuer(oneshot::Sender<bool>),
}

/// L'accord qu'un outil demande, passé à la conduite qui le décide : la règle, puis la page.
struct ParLaConduite {
    envoi: mpsc::UnboundedSender<DemandeALaConduite>,
    /// Un accord a été refusé à cet appel : son étape le dit.
    refuse: AtomicBool,
}

impl Accord for ParLaConduite {
    fn demander<'a>(&'a self, demande: &'a Demande) -> BoxFuture<'a, bool> {
        Box::pin(async move {
            let (retour, recu) = oneshot::channel();
            let envoyee = self.envoi.send(DemandeALaConduite::Accord(DemandeDAccord {
                demande: demande.clone(),
                qui: None,
                vue: false,
                posee: None,
                retour,
            }));
            let accorde = envoyee.is_ok() && recu.await.unwrap_or(false);
            if !accorde {
                self.refuse.store(true, Ordering::Relaxed);
            }
            accorde
        })
    }
}

/// L'outil qu'un appel nomme.
fn nom_de_l_appel(appel: &Value) -> &str {
    appel
        .pointer("/function/name")
        .and_then(Value::as_str)
        .unwrap_or_default()
}

impl Conduite {
    /// Les appels d'agent, dans l'ordre ; `ecrits` : les arguments que le modèle a écrits pour chacun. Coupés en route :
    /// chaque sous-agent lancé dit ce qu'il est devenu, pas seulement celui qui était attendu. `laisses` : les appels de
    /// la réponse qui ne se font pas, dits au modèle après les résultats des autres.
    pub(super) async fn appels_d_agent(
        &mut self,
        appels: &[Value],
        ecrits: &[String],
        laisses: &[String],
    ) -> Result<(), Arret> {
        let mut lances = HashMap::new();
        let fait = self.faire_les_appels(appels, ecrits, &mut lances).await;
        if let Err(arret) = &fait {
            let fin = match arret {
                Arret::Arrete => Fin::Arrete,
                Arret::Probleme { .. } => Fin::Interrompu,
            };
            for appel in appels {
                let id = appel["id"].as_str().unwrap_or_default();
                let mut resultats = self.messages.iter().rev().take_while(|m| m["role"] == "tool");
                if resultats.any(|m| m["tool_call_id"] == id) {
                    continue;
                }
                if let Some(rendu) = lances.get(id).and_then(|lance: &Lance| lance.a_l_arret(&fin)) {
                    self.resultat_texte(id, rendu);
                }
            }
        }
        if !laisses.is_empty() {
            self.messages
                .push(json!({"role": "user", "internal": true, "content": crate::agent::pas_faits(laisses)}));
        }
        fait
    }

    async fn faire_les_appels(
        &mut self,
        appels: &[Value],
        ecrits: &[String],
        lances: &mut HashMap<String, Lance>,
    ) -> Result<(), Arret> {
        let Some(boite) = self.agent.clone() else {
            return Err(Probleme::new(Code::AgentOutilIndisponible).into());
        };
        let annulation = self.vivant.annulation.clone();
        let mut images: Vec<Value> = Vec::new();
        // Les demandes d'accord de cette réponse : celles de ses outils, et celles que ses sous-agents relaient.
        let (envoi, mut demandes) = mpsc::unbounded_channel::<DemandeALaConduite>();
        // Les sous-agents de cette réponse travaillent ensemble : tous lancés d'abord, chaque appel attend le sien.
        // Ceux qui restent quand la réponse s'arrête en route s'arrêtent avec elle.
        let fin_des_appels = moodix_core::Annulation::new();
        let _garde = super::sous_agents::ArretALaFin(fin_des_appels.clone());
        let mut prelances = HashMap::new();
        // Le même appel une troisième fois de suite : pas fait, le modèle lit pourquoi. Compté avant de lancer quoi que
        // ce soit : un sous-agent répété ne part pas.
        let mut repete = self.donnees().compteurs.repete;
        let refaits: Vec<Option<String>> = appels
            .iter()
            .zip(ecrits)
            .map(|(appel, ecrit)| repete.compter(nom_de_l_appel(appel), ecrit))
            .collect();
        self.changer(|d| d.compteurs.repete = repete);
        if self.famille.is_none() {
            for ((appel, ecrit), refait) in appels.iter().zip(ecrits).zip(&refaits) {
                let id = appel["id"].as_str().unwrap_or_default().to_string();
                if refait.is_none()
                    && nom_de_l_appel(appel) == moodix_outils::sous_agent::NOM
                    && let Ok(lus) = moodix_outils::arguments::lire(ecrit)
                    && let Ok(demande) = moodix_outils::sous_agent::lire(&Value::Object(lus))
                {
                    let lance = Lance::default();
                    lances.insert(id.clone(), lance.clone());
                    let lanceur = std::sync::Arc::new(self.lanceur(&id, &envoi, &fin_des_appels, None, lance));
                    let tache = tokio::spawn(async move {
                        moodix_outils::sous_agent::Lanceur::lancer(lanceur.as_ref(), &demande).await
                    });
                    prelances.insert(id, tache);
                }
            }
        }
        for ((appel, ecrit), refait) in appels.iter().zip(ecrits).zip(refaits) {
            let id = appel["id"].as_str().unwrap_or_default().to_string();
            let outil = nom_de_l_appel(appel);
            if let Some(message) = refait {
                self.resultat_texte(&id, message);
                continue;
            }
            // Le plan n'est pas une étape : il se montre à part (son appel reste noté comme les autres).
            let nom = crate::agent::outil_vise(&boite, outil).unwrap_or_else(|| outil.to_string());
            let etape = crate::agent::genre(&nom);
            if let Some(genre) = etape {
                let vise = crate::agent::vise(&boite, outil, ecrit);
                self.vivant.etape_commence(genre, &vise);
                // Une page du web : son bloc la montre pendant qu'elle se lit.
                if nom == moodix_outils::web::lire::NOM {
                    self.vivant.etape_web(crate::agent::page_en_cours(&vise));
                }
                if nom == moodix_outils::web::chercher::NOM {
                    self.vivant.etape_recherche(crate::agent::recherche_en_cours(&vise));
                }
            }
            let effet = Effet::Agent {
                appel: id.clone(),
                outil: outil.to_string(),
            };
            self.ecrire(EtatTour::Effet, Some(&effet), true).await?;
            let accord = ParLaConduite {
                envoi: envoi.clone(),
                refuse: AtomicBool::new(false),
            };
            // Un appel de la conversation principale peut lancer un sous-agent (une seule profondeur) : lancé plus haut
            // avec les autres de la réponse, il est attendu ici.
            let lanceur = self.famille.is_none().then(|| {
                let lance = lances.entry(id.clone()).or_default().clone();
                self.lanceur(&id, &envoi, &fin_des_appels, prelances.remove(&id), lance)
            });
            // Un sous-agent écrit à la conversation principale (`send_message`).
            let messager = self
                .famille
                .clone()
                .map(|famille| super::sous_agents::MessagerDuSousAgent {
                    services: self.services.clone(),
                    famille,
                    conversation: self.vivant.conversation.clone(),
                });
            let contexte = Contexte {
                accord: &accord,
                annulation: &annulation,
                lanceur: lanceur.as_ref().map(|l| l as &dyn moodix_outils::sous_agent::Lanceur),
                messager: messager.as_ref().map(|m| m as &dyn moodix_outils::sous_agent::Messager),
            };
            let fait = {
                let en_cours = boite.appeler(outil, ecrit, &contexte);
                tokio::pin!(en_cours);
                loop {
                    tokio::select! {
                        fait = &mut en_cours => break fait,
                        Some(demande) = demandes.recv() => self.repondre_a_la_famille(&effet, demande).await?,
                    }
                }
            };
            let sortie = match fait {
                Ok(sortie) => sortie,
                // Arrêté par l'utilisateur : l'appel reste sans résultat, le tour s'arrête.
                Err(_) => return Err(Arret::Arrete),
            };
            if let Some(genre) = etape {
                // Refusée : son étape s'est effacée devant l'attente de l'accord et n'a pas repris.
                if !self.vivant.etape_ouverte() {
                    self.vivant.etape_commence(genre, &sortie.detail);
                }
                if nom == moodix_outils::web::lire::NOM {
                    self.vivant
                        .etape_web(crate::agent::page_lue(&sortie.detail, &sortie.rendu, sortie.echoue));
                }
                if nom == moodix_outils::web::chercher::NOM {
                    self.vivant.etape_recherche(crate::agent::recherche_faite(
                        &sortie.detail,
                        &sortie.rendu,
                        sortie.echoue,
                    ));
                }
                let refuse = accord.refuse.load(Ordering::Relaxed);
                if let Some((issue, code)) = crate::agent::issue(&sortie.rendu, sortie.echoue, refuse) {
                    self.vivant.etape_issue(issue, code);
                }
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
                Rendu::Texte(texte) | Rendu::Commande { texte, .. } => self.resultat_texte(&id, texte),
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
    /// Un sous-agent `explore` ne fait que lire : une écriture, une commande qui ne fait pas que lire, est refusée sans
    /// rien demander ; une lecture suit la règle comme celle de la conversation principale.
    fn refuse_par_le_genre(&self, demande: &Demande) -> bool {
        self.famille
            .as_ref()
            .is_some_and(|f| f.genre == moodix_outils::sous_agent::Genre::Explore)
            && !demande.lecture_seule
    }

    /// Ce qu'un outil de cette conduite, ou un de ses sous-agents, lui demande pendant l'appel `effet`.
    async fn repondre_a_la_famille(&mut self, effet: &Effet, demande: DemandeALaConduite) -> Result<(), Arret> {
        let (retour, accorde) = match demande {
            DemandeALaConduite::Continuer(mut retour) => {
                let continuer = self.demander_de_continuer(Some(effet), Some(&mut retour)).await?;
                (retour, continuer)
            }
            DemandeALaConduite::Accord(DemandeDAccord {
                demande,
                qui,
                vue,
                posee,
                mut retour,
            }) => {
                let principale = self
                    .famille
                    .as_ref()
                    .and_then(|famille| Some((famille.accords.clone()?, famille.nom.clone())));
                let accorde = match principale {
                    // Un sous-agent : sa demande va à la conversation principale, qui la pose avec son nom (`explore`
                    // refuse d'abord tout ce qui ne fait pas que lire).
                    Some((principale, nom)) => {
                        !self.refuse_par_le_genre(&demande)
                            && self
                                .accord_de_la_principale(effet, &principale, demande, nom, vue)
                                .await?
                    }
                    None => {
                        self.accord(effet, &demande, qui.as_deref(), vue, posee, &mut retour)
                            .await?
                    }
                };
                (retour, accorde)
            }
        };
        let _ = retour.send(accorde);
        Ok(())
    }

    /// Le lanceur d'un appel `task` de la conversation principale : ses accords passent par `envoi`, il s'arrête avec
    /// la réponse ou à la fin de ses appels ; `prelance` : déjà lancé avec les autres de la réponse.
    fn lanceur(
        &self,
        appel: &str,
        envoi: &mpsc::UnboundedSender<DemandeALaConduite>,
        fin: &moodix_core::Annulation,
        prelance: Option<tokio::task::JoinHandle<Result<String, moodix_outils::outil::Echec>>>,
        lance: super::sous_agents::Lance,
    ) -> super::sous_agents::LanceurDuTour {
        super::sous_agents::LanceurDuTour {
            services: self.services.clone(),
            vivants: self.vivants.clone(),
            suivis: self.suivis.clone(),
            conversation: self.vivant.conversation.clone(),
            tour: self.vivant.id.clone(),
            projet: self.projet.clone(),
            demande: self.donnees().demande,
            historique: self.historique,
            reponses: self.reponses_du_tour.clone(),
            annulation: self.vivant.annulation.clone(),
            fin: fin.clone(),
            accords: envoi.clone(),
            appel: appel.to_string(),
            prelance: std::sync::Mutex::new(prelance),
            lance,
        }
    }

    /// La demande d'un sous-agent, décidée par la conversation principale. Le temps qu'elle vous est posée, son étape
    /// attend votre accord ; décidée par la règle, rien n'en paraît.
    async fn accord_de_la_principale(
        &mut self,
        effet: &Effet,
        principale: &mpsc::UnboundedSender<DemandeALaConduite>,
        demande: Demande,
        nom: String,
        vue: bool,
    ) -> Result<bool, Arret> {
        let (retour, mut recu) = oneshot::channel();
        let (posee, est_posee) = oneshot::channel();
        let envoyee = principale.send(DemandeALaConduite::Accord(DemandeDAccord {
            demande: demande.clone(),
            qui: Some(nom),
            // Une page que le sous-agent a vue (rendue par ses outils) l'est pour lui.
            vue: vue || self.adresse_vue(&demande),
            posee: Some(posee),
            retour,
        }));
        if envoyee.is_err() {
            return Ok(false);
        }
        let annulation = self.vivant.annulation.clone();
        // Posée, ou décidée sans l'être : la réponse arrive alors avec la fin de `posee`.
        let attend = tokio::select! {
            posee = est_posee => posee.is_ok(),
            () = annulation.annulee() => return Ok(false),
        };
        if attend {
            self.vivant.etape_attend_l_accord(&demande.detail);
            self.ecrire(EtatTour::Effet, Some(effet), false).await?;
        }
        let accorde = tokio::select! {
            accorde = &mut recu => accorde.unwrap_or(false),
            () = annulation.annulee() => return Ok(false),
        };
        if attend {
            self.vivant.etape_finie(None);
            if accorde {
                self.etape_de_l_outil(&demande);
            }
            self.ecrire(EtatTour::Effet, Some(effet), false).await?;
        }
        Ok(accorde)
    }

    /// L'étape d'un outil qui a demandé un accord : il fait maintenant ce qu'il a demandé.
    fn etape_de_l_outil(&self, demande: &Demande) {
        let Some(genre) = crate::agent::genre(&demande.outil) else {
            return;
        };
        self.vivant.etape_commence(genre, &demande.detail);
        if demande.outil == moodix_outils::web::lire::NOM {
            self.vivant.etape_web(crate::agent::page_en_cours(&demande.detail));
        }
        if demande.outil == moodix_outils::web::chercher::NOM {
            self.vivant
                .etape_recherche(crate::agent::recherche_en_cours(&demande.detail));
        }
    }

    /// L'adresse de la page que `demande` veut lire est-elle déjà dans cette conversation ?
    fn adresse_vue(&self, demande: &Demande) -> bool {
        demande.genre == moodix_outils::Genre::Web && crate::vues::vue(&self.messages, &demande.detail)
    }

    /// `vue` : l'adresse de la page est déjà dans la conversation du sous-agent qui demande ; `posee` : à qui dire que
    /// la demande vous est posée ; `demandeur` : fermé, il n'attend plus la réponse (un sous-agent arrêté).
    async fn accord(
        &mut self,
        effet: &Effet,
        demande: &Demande,
        qui: Option<&str>,
        vue: bool,
        posee: Option<oneshot::Sender<()>>,
        demandeur: &mut oneshot::Sender<bool>,
    ) -> Result<bool, Arret> {
        if demandeur.is_closed() || self.refuse_par_le_genre(demande) {
            return Ok(false);
        }
        // Le fournisseur du modèle qui répond (celui d'un sous-agent est le même : sa demande est décidée ici).
        let fournisseur = match self.services.modeles.actuel().await {
            Ok((_, vue)) => vue.fournisseur,
            Err(probleme) => {
                tracing::warn!("Accord refusé, modèle illisible : {probleme}");
                return Ok(false);
            }
        };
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
        let vue = vue || self.adresse_vue(demande);
        match accords::decider_vu(Niveau::lu(reglage.as_ref(), &fournisseur), demande, &retenus, vue) {
            Decision::Accorde => Ok(true),
            Decision::Demander(question) => {
                self.demander_l_accord(effet, demande, question, qui, posee, demandeur)
                    .await
            }
        }
    }

    /// La demande posée à l'utilisateur, le tour en attente jusqu'à sa réponse. Arrêté : refusé (l'appel est ensuite
    /// dit arrêté). Le sous-agent qui demandait arrêté : la demande s'efface.
    async fn demander_l_accord(
        &mut self,
        effet: &Effet,
        demande: &Demande,
        question: Question,
        qui: Option<&str>,
        posee: Option<oneshot::Sender<()>>,
        demandeur: &mut oneshot::Sender<bool>,
    ) -> Result<bool, Arret> {
        let id = uuid::Uuid::new_v4().to_string();
        // La demande d'un sous-agent n'interrompt pas ce que la conversation principale fait elle-même : son étape
        // revient ensuite. Celle de son propre outil s'efface : il n'a encore rien fait.
        let suspendue = self.vivant.etape_suspendue().filter(|_| qui.is_some());
        self.vivant.etape_attend_l_accord(&question.detail);
        self.changer(|d| {
            d.attente = Some(Attente::Accord {
                appel: effet.appel().to_string(),
                demande: {
                    // Demandé par un sous-agent : son nom, que la zone dit devant la question.
                    let mut json = question.json(&id, &demande.outil);
                    if let (Some(qui), Some(objet)) = (qui, json.as_object_mut()) {
                        objet.insert("qui".into(), json!(qui));
                    }
                    json
                },
            });
        });
        self.ecrire(EtatTour::Attente, Some(effet), false).await?;
        if let Some(posee) = posee {
            let _ = posee.send(());
        }
        let choix = self.reponse_a(&id, Some(demandeur)).await;
        self.vivant.etape_finie(None);
        self.vivant.etape_reprise(suspendue);
        self.changer(|d| d.attente = None);
        let Some(choix) = choix else {
            if !self.vivant.annulation.est_annulee() {
                self.ecrire(EtatTour::Effet, Some(effet), false).await?;
            }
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
        // Refusé, l'outil ne fait rien : son étape ne reprend pas. Celle de l'outil d'un sous-agent est dans son tour.
        if accorde && qui.is_none() {
            self.etape_de_l_outil(demande);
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
            // La conversation principale lance des sous-agents ; un sous-agent n'a que les outils de son genre.
            Ok(boite) => {
                self.agent = boite
                    .map(|boite| match &self.famille {
                        Some(famille) => super::sous_agents::boite_du_genre(boite, famille.genre),
                        None => moodix_outils::avec_les_sous_agents(boite),
                    })
                    .map(std::sync::Arc::new)
            }
            Err(probleme) => tracing::warn!("Outils d'agent non donnés : {probleme}"),
        }
    }
}
