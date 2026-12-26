//! Les tours de l'agent conduits par le serveur (ARCHITECTURE.md § 7) : `POST /api/tours` (la demande),
//! `GET /api/tours/{id}`, `GET /api/tours?conversation=…` (le tour qui tourne dans une conversation),
//! `POST /api/tours/{id}/arreter`, `POST /api/tours/{id}/reponse`. Le reste arrive par le fil (`tour`,
//! `conversation`, `prise`). Et ce que la boucle partage avec les routes de l'ancien serveur : `/api/chat` (un
//! passage, pour l'ancienne page et le juge), `/api/context`, `/api/history/title`.

use std::collections::HashMap;
use std::sync::{Arc, Weak};

use axum::Router;
use axum::body::Body;
use axum::extract::{Path, Query, Request, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::Response;
use axum::routing::{get as route_get, post as route_post};
use futures_util::future::BoxFuture;
use futures_util::{FutureExt, StreamExt};
use serde_json::{Map, Value, json};

use axolithe_agent::formulation::Formulation;
use axolithe_agent::passages::arrangeur::ailleurs;
use axolithe_agent::passages::demande::{Demander, EtatModele as EtatDuPassage, Reponse as ReponseDuPassage};
use axolithe_boucle::conduite::creation::Decision;
use axolithe_boucle::conduite::{Boucle, ModeleActuel, Modeles, Modifier, Nouveau, Reponse, Services, Verdict};
use axolithe_boucle::contexte::{self, CatalogueDuChat, VueDuModele};
use axolithe_boucle::creations::{Accord, Contexte as ContexteDeCreation, Creations, PlaceEnFile, Reglages};
use axolithe_boucle::local::ModeleLocal;
use axolithe_boucle::passage::{self, Relais};
use axolithe_boucle::tour::DemandeDuTour;
use axolithe_core::file::{Acces, Case, Demande as DemandeDePlace, Genre, Lieu, Politique, Rang, Refus};
use axolithe_core::{Annulation, Code, Probleme};
use axolithe_distants::{Demande as DemandeAuModele, Fournisseur, Reponse as ReponseDuModele};
use axolithe_engines::etat::EtatModele;
use axolithe_models::sortie::Sortie;
use axolithe_store::reglages::{self, Cle};

mod arrivees;
pub(crate) mod outils_d_agent;

use crate::corps;
use crate::etat::{Etat, Interieur};
use crate::reponse::{Resultat, json};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/tours", route_post(commencer).get(de_la_conversation))
        .route("/api/tours/modifier", route_post(modifier))
        .route("/api/tours/{id}", route_get(lire))
        .route("/api/sous-agents", route_get(sous_agents))
        .route("/api/history/{conversation}/appels/{appel}", route_get(appel))
        .route("/api/tours/{id}/arreter", route_post(arreter))
        .route("/api/tours/{id}/reponse", route_post(repondre))
        .route("/api/chat", route_post(chat))
        .route("/api/context", route_post(compter))
        .route("/api/history/title", route_post(nommer))
        .route("/api/montages/arrange", route_post(arranger))
        .merge(arrivees::routes())
}

/// La boucle du serveur, avec ce qu'elle partage avec lui.
pub fn boucle(etat: &Etat) -> Boucle {
    let modeles: Arc<dyn Modeles> = Arc::new(ModelesDuServeur::new(etat));
    let creations: Arc<dyn Creations> = Arc::new(CreationsDuServeur { etat: etat.faible() });
    Boucle::new(Arc::new(Services {
        base: etat.base.clone(),
        donnees: etat.dossiers.donnees.clone(),
        historique_dossier: etat.dossiers.historique.clone(),
        session: etat.session.clone(),
        fil: etat.fil.clone(),
        file: etat.file.clone(),
        modeles,
        creations,
    }))
}

/// Les créations du serveur, vues de la boucle : le créateur, et les créations cloud quand c'en est une.
struct CreationsDuServeur {
    etat: Weak<Interieur>,
}

impl CreationsDuServeur {
    fn etat(&self) -> Result<Etat, Probleme> {
        Etat::depuis(&self.etat).ok_or_else(|| Probleme::new(Code::ApplicationFermeture))
    }
}

impl Creations for CreationsDuServeur {
    fn proposer(&self, appel: Value, contexte: ContexteDeCreation) -> BoxFuture<'_, Result<Value, Probleme>> {
        async move {
            let etat = self.etat()?;
            etat.createur
                .proposer(
                    &[appel],
                    axolithe_create::demande::Contexte {
                        conversation: contexte.conversation,
                        tour: contexte.tour,
                        messages: contexte.messages,
                        citees: contexte.citees,
                        gardes: contexte.gardes,
                        ..axolithe_create::demande::Contexte::default()
                    },
                )
                .await
        }
        .boxed()
    }

    fn accepter(&self, accord: Accord) -> BoxFuture<'_, Result<Value, Probleme>> {
        async move {
            let etat = self.etat()?;
            if etat.distant.proposition(&accord.proposition).is_some() {
                return etat
                    .createur
                    .generer_dans_le_cloud(
                        &etat.distant,
                        axolithe_create::distant::creation::Generer {
                            requete: accord.proposition,
                            permission: accord.permission,
                            jeton: accord.jeton,
                            accord: accord.accord_cloud,
                            onglet: accord.onglet,
                            tour_plein: false,
                        },
                    )
                    .await;
            }
            etat.createur
                .accepter_et_suivre(axolithe_create::execution::Acceptation {
                    id: accord.proposition,
                    permission: accord.permission,
                    jeton: accord.jeton,
                    studio: accord.studio,
                    onglet: accord.onglet,
                    bobine: accord.bobine,
                })
                .await
        }
        .boxed()
    }

    fn refuser(&self, proposition: &str) {
        if let Ok(etat) = self.etat()
            && !etat.distant.refuser(proposition)
            && !etat.distant.arreter(Some(proposition), None)
        {
            let _ = etat.createur.arreter(Some(proposition), None);
        }
    }

    fn connue(&self, proposition: &str) -> bool {
        self.etat()
            .is_ok_and(|etat| etat.distant.proposition(proposition).is_some() || etat.createur.connait(proposition))
    }

    fn retenir(&self, proposition: &str) {
        if let Ok(etat) = self.etat() {
            etat.createur.retenir(proposition);
        }
    }

    fn garder_pour_la_file(&self, proposition: &str) {
        if let Ok(etat) = self.etat() {
            etat.createur.garder_pour_la_file(proposition);
        }
    }

    fn arreter(&self, travail: &str) {
        let Ok(etat) = self.etat() else { return };
        if etat.distant.arreter(None, Some(travail)) {
            return;
        }
        let _ = etat.createur.arreter(None, Some(travail));
    }

    fn travail(&self) -> Option<Value> {
        let etat = self.etat().ok()?;
        match crate::routes::creation::derniere_creation(&etat, true)? {
            crate::routes::creation::Derniere::Locale(vue) | crate::routes::creation::Derniere::Distante(vue) => {
                Some(vue)
            }
        }
    }

    fn reprendre_les_modifs<'a>(&'a self, refaite: Value, avant: &'a Value) -> BoxFuture<'a, (Value, bool)> {
        async move {
            match self.etat() {
                Ok(etat) => crate::routes::a_reprendre::reprendre_les_modifs(&etat, refaite, avant).await,
                Err(_) => (refaite, false),
            }
        }
        .boxed()
    }

    fn suivante<'a>(&'a self, serie: &'a str) -> BoxFuture<'a, Result<Value, Probleme>> {
        async move { self.etat()?.createur.suivante(serie).await }.boxed()
    }

    fn finir_serie<'a>(&'a self, serie: &'a str) -> BoxFuture<'a, ()> {
        async move {
            if let Ok(etat) = self.etat() {
                etat.createur.finir_serie(serie).await;
            }
        }
        .boxed()
    }

    fn tours(&self, tour: &str) -> i64 {
        self.etat().map_or(0, |etat| i64::from(etat.createur.tours(tour)))
    }

    fn reglages(&self) -> BoxFuture<'_, Reglages> {
        async move {
            let Ok(etat) = self.etat() else {
                return Reglages::default();
            };
            let lus = etat.createur.reglages().await;
            Reglages {
                tout_autoriser: axolithe_create::execution::part_seule(&lus),
                tours_max: i64::from(lus.max_iterations),
            }
        }
        .boxed()
    }

    fn lit_une_consigne<'a>(&'a self, appel: &'a Value, conversation: &'a str) -> BoxFuture<'a, bool> {
        async move {
            match self.etat() {
                Ok(etat) => etat.createur.lit_une_consigne(appel, conversation).await,
                Err(_) => false,
            }
        }
        .boxed()
    }

    fn modeles_video(&self) -> BoxFuture<'_, Value> {
        async move {
            match self.etat() {
                Ok(etat) => Value::Array(crate::routes::catalogue::modeles_video(&etat).await),
                Err(_) => Value::Array(Vec::new()),
            }
        }
        .boxed()
    }

    fn prendre_place<'a>(
        &'a self,
        demande: &'a Value,
        conversation: &'a str,
        projet: &'a str,
    ) -> BoxFuture<'a, Option<Box<dyn PlaceEnFile>>> {
        async move {
            let etat = self.etat().ok()?;
            let proposition = demande.get("requestId").and_then(Value::as_str).unwrap_or_default();
            if etat.distant.proposition(proposition).is_some() {
                return None;
            }
            let place = crate::routes::file::billets::prendre(&etat, demande, conversation, projet).await;
            Some(Box::new(place) as Box<dyn PlaceEnFile>)
        }
        .boxed()
    }

    fn ecrire_le_film(
        &self,
        film: axolithe_boucle::film::AEcrire,
    ) -> BoxFuture<'_, Result<axolithe_boucle::film::Ecrit, Probleme>> {
        async move { crate::routes::film::ecrire(&self.etat()?, film).await }.boxed()
    }

    fn prises_de_l_appel<'a>(&'a self, conversation: &'a str, appel: &'a str) -> BoxFuture<'a, Vec<Value>> {
        async move {
            match self.etat() {
                Ok(etat) => etat
                    .createur
                    .prises_de_l_appel_rangees(conversation, appel)
                    .await
                    .into_iter()
                    .map(Value::Object)
                    .collect(),
                Err(_) => Vec::new(),
            }
        }
        .boxed()
    }

    fn resultats_arrives(&self, conversation: &str) -> Vec<(String, String)> {
        self.etat()
            .map_or_else(|_| Vec::new(), |etat| etat.arrives.de(conversation))
    }

    fn ecrire_la_scene(
        &self,
        arguments: Value,
        messages: Vec<Value>,
        conversation: String,
        case: Case,
    ) -> BoxFuture<'_, Result<Value, String>> {
        async move {
            let etat = self.etat().map_err(|p| p.texte())?;
            crate::routes::agent::ecrire_la_scene(&etat, &arguments, &messages, &conversation, case).await
        }
        .boxed()
    }

    fn refaire_les_copies<'a>(&'a self, conversation: &'a str, id: &'a str) -> BoxFuture<'a, ()> {
        async move {
            if let Ok(etat) = self.etat() {
                crate::routes::agent::faire_les_copies(&etat, conversation, id).await;
            }
        }
        .boxed()
    }

    fn copies_jointes<'a>(&'a self, conversation: &'a str, messages: &'a [Value]) -> BoxFuture<'a, Map<String, Value>> {
        async move {
            match self.etat() {
                Ok(etat) => crate::routes::agent::copies_jointes(&etat, conversation, messages).await,
                Err(_) => Map::new(),
            }
        }
        .boxed()
    }

    fn fichier_manquant<'a>(&'a self, appel: &'a Value) -> BoxFuture<'a, Result<Option<Value>, Probleme>> {
        async move { self.etat()?.createur.fichier_manquant(appel).await }.boxed()
    }

    fn taille_de_la_source<'a>(&'a self, source: &'a Value, conversation: &'a str) -> BoxFuture<'a, Option<Value>> {
        async move {
            let etat = self.etat().ok()?;
            etat.createur.taille_d_une_source(source, conversation).await
        }
        .boxed()
    }

    fn taille_de_l_image<'a>(&'a self, video: &'a Value) -> BoxFuture<'a, Option<Value>> {
        async move {
            let etat = self.etat().ok()?;
            crate::routes::creation::taille_de_l_image_du_studio(&etat, video).await
        }
        .boxed()
    }

    fn proposer_a_la_main<'a>(
        &'a self,
        nom: &'a str,
        arguments: Value,
        conversation: &'a str,
        projet: &'a str,
    ) -> BoxFuture<'a, Result<Value, Probleme>> {
        async move {
            let etat = self.etat()?;
            // Comme une action du Studio (`/api/tools/action`) : la conversation dans son projet, la main de
            // l'utilisateur (un workflow qu'il n'offre pas à Axolithe reste le sien).
            if !axolithe_agent::passages::studio::STUDIO_VERBES.contains(&nom) || !arguments.is_object() {
                return Err(Probleme::new(Code::ActionInconnue));
            }
            let projet = if axolithe_store::js::projet_valide(projet) {
                projet
            } else {
                axolithe_store::projets::INBOX
            };
            etat.session.nommer_projet(conversation, projet);
            etat.createur
                .proposer(
                    &[crate::routes::creation::appel_a_la_main(nom, &arguments)],
                    axolithe_create::demande::Contexte {
                        conversation: conversation.to_string(),
                        tour: uuid::Uuid::new_v4().to_string(),
                        a_la_main: true,
                        ..axolithe_create::demande::Contexte::default()
                    },
                )
                .await
        }
        .boxed()
    }

    fn planche(&self, prises: Vec<(String, String)>) -> BoxFuture<'_, Option<String>> {
        async move {
            let etat = self.etat().ok()?;
            let ffmpeg = etat.ffmpeg.obtenir().await.ok()?;
            let travail = etat.dossiers.donnees.join("tmp");
            tokio::fs::create_dir_all(&travail).await.ok()?;
            axolithe_media::planche::planche_des_prises(&ffmpeg, &prises, &travail, &Annulation::new())
                .await
                .inspect_err(|probleme| tracing::info!("planche des prises non dessinée : {probleme}"))
                .ok()
        }
        .boxed()
    }
}

/// Au lancement : les tours laissés ouverts par un arrêt ou un plantage, repris.
pub async fn au_lancement(etat: &Etat) {
    match etat.boucle().au_lancement().await {
        Ok(0) => {}
        Ok(nombre) => tracing::info!("{nombre} tour(s) de l’agent repris après un arrêt."),
        Err(probleme) => tracing::warn!("Tours de l’agent non repris : {probleme}"),
    }
}

/// Le modèle de chat du serveur, tel que la boucle le voit.
pub(crate) struct ModelesDuServeur {
    etat: Weak<Interieur>,
    /// Ce que chaque conversation du projet par défaut a lu de ses dossiers de travail.
    dossiers: Arc<axolithe_outils::dossiers::Memoire>,
}

impl ModelesDuServeur {
    pub(crate) fn new(etat: &Etat) -> Self {
        ModelesDuServeur {
            etat: etat.faible(),
            dossiers: Arc::default(),
        }
    }

    fn etat(&self) -> Result<Etat, Probleme> {
        Etat::depuis(&self.etat).ok_or_else(|| Probleme::new(Code::ApplicationFermeture))
    }
}

/// La formulation d'un modèle distant (`wordingOf(connection)`) ; le modèle local lit les consignes simples.
fn formulation(etat: &Etat) -> Formulation {
    match etat.distants.modele.connexion() {
        Some(connexion) => Formulation::de(Some(&connexion.connexion.champs.preset)),
        None => Formulation::de(None),
    }
}

/// Le compte par lequel part ce qu'on demande chez cette connexion.
pub(crate) fn compte(connexion: &axolithe_distants::connexions::AvecCle) -> axolithe_boucle::accords::Fournisseur {
    let (cle, proche) = connexion.connexion.autorisation();
    axolithe_boucle::accords::Fournisseur { cle, proche }
}

/// Le modèle qui répondra maintenant, et ce que le texte en sait.
pub(crate) async fn modele_actuel(etat: &Etat) -> Result<(Arc<dyn Fournisseur>, VueDuModele), Probleme> {
    let config = crate::routes::moteurs::config(etat).await?;
    if let Some(connexion) = etat.distants.modele.connexion() {
        let vision = connexion.connexion.champs.vision;
        let copies = vision && crate::routes::reglage_agent::copies_dites(etat).await?;
        let fournisseur: Arc<dyn Fournisseur> = etat.distants.modele.clone();
        return Ok((
            fournisseur,
            VueDuModele {
                formulation: formulation(etat),
                local: false,
                vision,
                copies,
                sortie: Sortie::Automatique,
                fenetre: etat.distants.modele.capacite(),
                nom: format!(
                    "{}:{}",
                    connexion.connexion.champs.nom, connexion.connexion.champs.modele
                ),
                fournisseur: compte(&connexion),
            },
        ));
    }
    let vision = etat.moteurs.chat.etat().vision;
    Ok((
        Arc::new(ModeleLocal {
            moteur: etat.moteurs.chat.clone(),
            temperature: config.options.temperature,
            historique: crate::routes::donnees::historique_garde(etat).await?,
        }),
        VueDuModele {
            formulation: formulation(etat),
            local: true,
            vision,
            copies: true,
            sortie: config.max_output_tokens,
            fenetre: Some(u64::from(etat.moteurs.chat.contexte().unwrap_or(config.context_size))),
            nom: config.model_path.clone(),
            fournisseur: axolithe_boucle::accords::Fournisseur::local(),
        },
    ))
}

impl Modeles for ModelesDuServeur {
    fn actuel(&self) -> BoxFuture<'_, Result<ModeleActuel, Probleme>> {
        async move { modele_actuel(&self.etat()?).await }.boxed()
    }

    fn a_retenir(&self) {
        if let Ok(etat) = self.etat() {
            etat.a_retenir.sonner();
        }
    }

    fn attendre_pret<'a>(
        &'a self,
        annulation: &'a Annulation,
        en_attente: &'a (dyn Fn() + Send + Sync),
    ) -> BoxFuture<'a, Result<(), Probleme>> {
        async move {
            let etat = self.etat()?;
            if etat.distants.modele.connexion().is_some() {
                return Ok(());
            }
            let moteur = etat.moteurs.chat.clone();
            // Un modèle qui s'en va (le Studio rend la carte) est attendu, puis redémarré.
            loop {
                while moteur.etat_seul() == EtatModele::Stopping || etat.moteurs.se_rouvre() {
                    tokio::select! {
                        () = tokio::time::sleep(std::time::Duration::from_millis(500)) => {}
                        () = annulation.annulee() => return Err(Probleme::new(Code::BoucleModelePasDemarre)),
                    }
                }
                if !matches!(moteur.etat_seul(), EtatModele::Stopped | EtatModele::Error) {
                    break;
                }
                let config = crate::routes::moteurs::config(&etat).await?;
                let Err(probleme) = crate::routes::moteurs::demarrer_le_chat(&etat, &config).await else {
                    break;
                };
                // Interrompu parce que l'utilisateur le rouvre avec un autre contexte : c'est lui qui est attendu.
                if !etat.moteurs.se_rouvre() {
                    if matches!(moteur.etat_seul(), EtatModele::Loading | EtatModele::Ready) {
                        break;
                    }
                    return Err(probleme);
                }
            }
            while moteur.etat_seul() == EtatModele::Loading || etat.moteurs.se_rouvre() {
                en_attente();
                tokio::select! {
                    () = tokio::time::sleep(std::time::Duration::from_millis(500)) => {}
                    () = annulation.annulee() => return Err(Probleme::new(Code::BoucleModelePasDemarre)),
                }
            }
            if moteur.etat_seul() != EtatModele::Ready {
                let erreur = moteur.erreur();
                return Err(if erreur.is_empty() {
                    Probleme::new(Code::BoucleModeleInterrompu)
                } else {
                    Probleme::new(Code::BoucleDit).avec("message", erreur)
                });
            }
            Ok(())
        }
        .boxed()
    }

    fn distant(&self) -> bool {
        self.etat().is_ok_and(|etat| etat.distants.modele.connexion().is_some())
    }

    fn ouvrir_demanderait_windows(&self) -> bool {
        self.etat().is_ok_and(|etat| {
            let chat = &etat.moteurs.chat;
            etat.distants.modele.connexion().is_none()
                && chat.etat_seul() != EtatModele::Ready
                && chat.demanderait_windows()
        })
    }

    fn contexte_max(&self) -> BoxFuture<'_, Option<u64>> {
        async move {
            let etat = self.etat().ok()?;
            if etat.distants.modele.connexion().is_some() {
                return None;
            }
            let chemin = crate::routes::moteurs::config(&etat).await.ok()?.model_path;
            // L'en-tête du fichier : hors du fil des demandes.
            tokio::task::spawn_blocking(move || axolithe_models::faits::faits(std::path::Path::new(&chemin)))
                .await
                .ok()?
                .map(|faits| u64::from(faits.context_max))
        }
        .boxed()
    }

    fn creation_tient_le_chat(&self) -> bool {
        self.etat().is_ok_and(|etat| {
            crate::routes::cartes::creation_tient_le_chat(
                etat.file.en_cours().iter().any(|(genre, _)| *genre == Genre::Creation),
                etat.distant.cree_maintenant(),
                crate::routes::cartes::local(&etat),
                crate::routes::cartes::chat_a_part(&etat),
            )
        })
    }

    fn tombe_en_devinant(&self) -> BoxFuture<'_, bool> {
        async move {
            match self.etat() {
                Ok(etat) => etat.moteurs.chat.tombe_en_devinant().await,
                Err(_) => false,
            }
        }
        .boxed()
    }

    fn repond_pendant_une_creation(&self) -> bool {
        // Avant même qu'elle ne prenne la carte : une création qui la prendra compte déjà.
        self.pret()
            && self.etat().is_ok_and(|etat| {
                !crate::routes::cartes::creation_tient_le_chat(
                    true,
                    false,
                    crate::routes::cartes::local(&etat),
                    crate::routes::cartes::chat_a_part(&etat),
                )
            })
    }

    fn pret(&self) -> bool {
        self.etat().is_ok_and(|etat| {
            etat.distants.modele.connexion().is_some() || etat.moteurs.chat.etat_seul() == EtatModele::Ready
        })
    }

    fn catalogue(&self) -> BoxFuture<'_, Result<CatalogueDuChat, Probleme>> {
        async move {
            let etat = self.etat()?;
            catalogue_du_chat(&etat).await
        }
        .boxed()
    }

    fn lieux_d_une_reponse(&self) -> Vec<(Lieu, Acces)> {
        self.etat()
            .map_or_else(|_| vec![(Lieu::ModeleChat, Acces::Seul)], |etat| cases_du_chat(&etat))
    }

    fn accueillir<'a>(&'a self, conversation: &'a str, annulation: &'a Annulation) -> BoxFuture<'a, ()> {
        async move {
            // Un modèle en ligne n'a que sa cadence.
            if let Ok(etat) = self.etat()
                && !self.distant()
            {
                etat.moteurs.chat.accueillir(conversation, annulation).await;
            }
        }
        .boxed()
    }

    fn congedier(&self, conversation: &str) {
        if let Ok(etat) = self.etat() {
            etat.moteurs.chat.congedier(conversation);
        }
    }

    fn trop_de_demandes(&self) {
        if let Ok(etat) = self.etat()
            && let Some(modele) = etat.distants.modele_de_la_cadence()
        {
            etat.distants.cadence.trop(&modele);
        }
    }

    fn reponse_reussie(&self) {
        if let Ok(etat) = self.etat()
            && let Some(modele) = etat.distants.modele_de_la_cadence()
        {
            etat.distants.cadence.reussie(&modele);
        }
    }

    fn agent<'a>(
        &'a self,
        projet: &'a str,
        conversation: &'a str,
    ) -> BoxFuture<'a, Result<Option<axolithe_outils::Boite>, Probleme>> {
        async move { outils_d_agent::boite(&self.etat()?, projet, conversation, &self.dossiers).await }.boxed()
    }
}

/// Ce que toute demande au modèle de chat prend dans la file : une de ses cases. Un modèle distant en a autant que sa cadence
/// le dit ; celui de cet ordinateur, autant que de places ouvertes.
pub(crate) fn cases_du_chat(etat: &Etat) -> Vec<(Lieu, Acces)> {
    let cases = match etat.distants.modele_de_la_cadence() {
        Some(modele) => etat.distants.cadence.cases(&modele),
        None => etat.moteurs.chat.places(),
    };
    vec![(Lieu::ModeleChat, Acces::Parmi(cases))]
}

/// Ce qu'une réponse attend au plus du moteur des créations qui démarre (une à trois secondes, plus sur un disque occupé).
const DEMARRAGE_ATTENDU: std::time::Duration = std::time::Duration::from_secs(10);

/// Ce que le catalogue des créations donne aux outils du chat : les workflows, les réglages de la génération, la
/// table des modèles quand l'utilisateur a choisi quelque chose ; rien d'offert quand la Création est éteinte.
pub(crate) async fn catalogue_du_chat(etat: &Etat) -> Result<CatalogueDuChat, Probleme> {
    let generation = crate::routes::catalogue::reglages_de_la_generation(etat).await?;
    // La capacité Création éteinte (Paramètres) : aucun outil de création n'est offert au modèle du chat.
    let creation = outils_d_agent::creation_allumee(reglages::lire(&etat.base, Cle::Agent).await?.as_ref());
    let offertes = creation && generation.get("enabled") != Some(&Value::Bool(false));
    // Un message écrit pendant que le moteur des créations démarre : attendu, sinon le modèle n'aurait aucun outil pour créer.
    if offertes {
        etat.moteur_python.attendre_son_demarrage(DEMARRAGE_ATTENDU).await;
    }
    let workflows = crate::routes::catalogue::liste_actuelle(etat).await?;
    // Rien de choisi et aucun compte cloud qui crée (`#idle`) : les outils restent ceux d'avant. Sinon la table telle
    // que les catalogues la gardent, sans attendre le réseau (`state({ wait: false })`).
    let table = if crate::routes::capacites::au_repos(etat).await {
        None
    } else {
        Some(
            crate::routes::capacites::etat_du_directeur(etat, crate::routes::capacites::Lecture::Garde)
                .await?
                .0,
        )
    };
    Ok(CatalogueDuChat {
        workflows,
        familles: etat.modeles.familles.clone(),
        sans_accord: axolithe_create::execution::part_seule(&etat.createur.reglages().await),
        offertes,
        tours_max: generation.get("maxIterations").and_then(Value::as_i64).unwrap_or(10),
        table,
    })
}

async fn objet(requete: Request) -> Result<Map<String, Value>, Probleme> {
    let (parties, corps_) = requete.into_parts();
    corps::objet(&parties.headers, corps_, corps::LIMITE).await
}

fn uuid_de(valeur: Option<&Value>) -> Result<String, Probleme> {
    valeur
        .and_then(Value::as_str)
        .filter(|id| axolithe_store::js::est_uuid(id))
        .map(str::to_string)
        .ok_or_else(|| Probleme::new(Code::BoucleDemandeInvalide))
}

async fn commencer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = objet(requete).await?;
    let conversation = uuid_de(entree.get("conversationId"))?;
    let regenerer = entree.get("regenerer") == Some(&Value::Bool(true));
    let message = entree.get("message").cloned().unwrap_or(Value::Null);
    if !regenerer && message.get("role").and_then(Value::as_str) != Some("user") {
        return Err(Probleme::new(Code::BoucleDemandeInvalide).into());
    }
    let preferences = reglages::lire(&etat.base, Cle::Preferences).await?;
    let historique = preferences
        .as_ref()
        .and_then(|p| p.get("saveHistory"))
        .is_none_or(|garde| garde != &Value::Bool(false));
    let consignes_globales = reglages::lire(&etat.base, Cle::Consignes)
        .await?
        .and_then(|c| c.as_str().map(str::to_string))
        .unwrap_or_default();
    let reprise = conversation.clone();
    // Une maquette, dite par son numéro : ce que le modèle en lira vient de ses versions, pas de la page.
    let screen = match entree.get("screen").and_then(|screen| screen.get("maquette")) {
        Some(numero) => super::apercus::a_l_ecran(&etat, &conversation, numero).await,
        None => entree.get("screen").filter(|v| !v.is_null()).cloned(),
    };
    let nouveau = Nouveau {
        conversation,
        projet: contexte::projet_de(&json!({"project": entree.get("project")})),
        message,
        copies: entree
            .get("copies")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default(),
        demande: DemandeDuTour {
            screen,
            looked_before: entree.get("lookedBefore").filter(|v| !v.is_null()).cloned(),
            in_studio: entree.get("inStudio") == Some(&Value::Bool(true)),
            film: entree.get("film") == Some(&Value::Bool(true)),
            thinking: axolithe_agent::reflexion::Reflexion::lue(entree.get("thinking")),
            studio: entree
                .get("studio")
                .and_then(Value::as_array)
                .map(|verbes| {
                    verbes
                        .iter()
                        .filter_map(Value::as_str)
                        .take(32)
                        .map(str::to_string)
                        .collect()
                })
                .unwrap_or_default(),
        },
        consignes: entree.get("instructions").and_then(Value::as_str).map(str::to_string),
        revision: entree.get("revision").and_then(Value::as_i64),
        historique,
        messages: entree
            .get("messages")
            .and_then(Value::as_array)
            .filter(|_| !historique)
            .cloned(),
        consignes_globales,
        regenerer,
        au_fil: entree.get("auFil") == Some(&Value::Bool(true)),
    };
    // Pendant une création, la réponse commence et attend qu'elle rende la carte du modèle de chat, s'il y est
    // (`conduite/pause.rs`) ; un modèle distant ou sur une autre carte répond aussitôt.
    let mut vue = etat.boucle().commencer(nouveau).await?;
    super::lectures::suivre_la_conversation(&etat, &reprise).await?;
    if let Some(conversation) = vue.get_mut("conversation").map(Value::take) {
        vue["conversation"] = crate::routes::donnees::vue_historique(&etat, conversation);
    }
    Ok(json(StatusCode::ACCEPTED, &vue))
}

/// « Modifier » le dernier message : `{conversationId, message, revision}`, et `messages` quand l'historique est éteint. Rend la
/// conversation gardée, ce message le dernier (`{conversation: {id, messages, revision}}`).
async fn modifier(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = objet(requete).await?;
    let conversation = uuid_de(entree.get("conversationId"))?;
    let historique = crate::routes::donnees::historique_garde(&etat).await?;
    let reprise = Modifier {
        conversation: conversation.clone(),
        message: entree.get("message").cloned().unwrap_or(Value::Null),
        revision: entree.get("revision").and_then(Value::as_i64),
        historique,
        messages: entree.get("messages").and_then(Value::as_array).cloned(),
    };
    let gardee = etat.boucle().modifier(reprise).await?;
    super::lectures::suivre_la_conversation(&etat, &conversation).await?;
    let vue = crate::routes::donnees::vue_historique(&etat, gardee);
    Ok(json(StatusCode::OK, &json!({ "conversation": vue })))
}

/// « La génération utilise le GPU. » quand une création tient la carte (`runtime.active`).
fn refuser_pendant_une_creation(etat: &Etat) -> Result<(), Probleme> {
    if etat.file.en_cours().iter().any(|(genre, _)| *genre == Genre::Creation) {
        return Err(Probleme::new(Code::BoucleGenerationGpu));
    }
    Ok(())
}

/// Le tour de `?conversation=`, ou ce qui l'a laissée sans réponse (`bloque`) ; sans elle, tous ceux qui tournent.
async fn de_la_conversation(State(etat): State<Etat>, Query(question): Query<HashMap<String, String>>) -> Resultat {
    let Some(conversation) = question.get("conversation") else {
        return Ok(json(StatusCode::OK, &etat.boucle().en_cours().await));
    };
    let conversation = uuid_de(Some(&json!(conversation)))?;
    let tour = etat.boucle().de_la_conversation(&conversation).await;
    let bloque = match tour {
        Some(_) => None,
        None => etat.boucle().bloque(&conversation).await?,
    };
    let mut vue = json!({ "tour": tour });
    if let Some(bloque) = bloque {
        vue["bloque"] = bloque;
    }
    Ok(json(StatusCode::OK, &vue))
}

/// Les sous-agents de la conversation `?conversation=` (une page rechargée redessine leurs blocs).
async fn sous_agents(State(etat): State<Etat>, Query(question): Query<HashMap<String, String>>) -> Resultat {
    let conversation = uuid_de(question.get("conversation").map(|c| json!(c)).as_ref())?;
    Ok(json(StatusCode::OK, &etat.boucle().sous_agents(&conversation).await?))
}

/// Un appel d'outil relu : `{nom, arguments, resultat}`, comme la conversation les garde.
async fn appel(State(etat): State<Etat>, Path((conversation, appel)): Path<(String, String)>) -> Resultat {
    let conversation = uuid_de(Some(&json!(conversation)))?;
    let historique = crate::routes::donnees::historique_garde(&etat).await?;
    Ok(json(
        StatusCode::OK,
        &etat.boucle().appel(&conversation, &appel, historique).await?,
    ))
}

async fn lire(State(etat): State<Etat>, Path(id): Path<String>) -> Resultat {
    Ok(json(StatusCode::OK, &etat.boucle().lire(&id).await?))
}

async fn arreter(State(etat): State<Etat>, Path(id): Path<String>) -> Resultat {
    Ok(json(StatusCode::OK, &etat.boucle().arreter(&id).await?))
}

async fn repondre(State(etat): State<Etat>, Path(id): Path<String>, requete: Request) -> Resultat {
    let onglet = crate::routes::creation::onglet(requete.headers());
    let entree = objet(requete).await?;
    // La décision sur une proposition : « Générer » (ce que `/api/tools/execute` recevait), « Refuser », « Annuler ».
    if let Some(decision) = entree.get("decision").and_then(Value::as_str) {
        let proposition = entree
            .get("requestId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let decision = match decision {
            "deny" => Decision::Refuser { carte: false },
            "cancel" => Decision::Refuser { carte: true },
            "execute" => Decision::Executer(Box::new(Accord {
                proposition: proposition.clone(),
                permission: entree.get("permission").and_then(Value::as_str).map(str::to_string),
                jeton: entree.get("approvalToken").and_then(Value::as_str).map(str::to_string),
                studio: entree.get("studio") == Some(&Value::Bool(true)),
                onglet,
                bobine: entree.get("bobine").cloned(),
                accord_cloud: entree.get("cloudAgreement").cloned(),
            })),
            _ => return Err(Probleme::new(Code::BoucleDemandeInvalide).into()),
        };
        let mut vue = etat.boucle().decider(&id, proposition, decision).await?;
        if let Some(fiche) = vue.get("record").filter(|f| f.is_object()).cloned() {
            vue["record"] = crate::routes::creation::vue_de_prise(&etat, &fiche).await;
        }
        return Ok(json(StatusCode::ACCEPTED, &vue));
    }
    // L'image d'un personnage vérifiée dans le Studio : `{decision: ok | again | cancel, prompt}`.
    if let Some(dit) = entree.get("personnage") {
        let verdict = dit
            .get("decision")
            .and_then(Value::as_str)
            .and_then(Verdict::depuis)
            .ok_or_else(|| Probleme::new(Code::BoucleDemandeInvalide))?;
        let prompt = dit
            .get("prompt")
            .and_then(Value::as_str)
            .map(|p| axolithe_agent::passages::texte::trim(p).to_string())
            .unwrap_or_default();
        return Ok(json(
            StatusCode::OK,
            &etat
                .boucle()
                .repondre(&id, Reponse::Personnage { verdict, prompt })
                .await?,
        ));
    }
    // La réponse à une demande d'accord d'un outil d'agent : `{accord: {id, choix: allow | deny | always}}`.
    if let Some(dit) = entree.get("accord") {
        let demande = dit
            .get("id")
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty())
            .ok_or_else(|| Probleme::new(Code::BoucleDemandeInvalide))?
            .to_string();
        let choix = dit
            .get("choix")
            .and_then(Value::as_str)
            .and_then(axolithe_boucle::accords::Choix::depuis)
            .ok_or_else(|| Probleme::new(Code::BoucleDemandeInvalide))?;
        return Ok(json(
            StatusCode::OK,
            &etat
                .boucle()
                .repondre(&id, Reponse::Accord { id: demande, choix })
                .await?,
        ));
    }
    let dit = entree
        .get("said")
        .filter(|dit| dit.is_object())
        .cloned()
        .ok_or_else(|| Probleme::new(Code::BoucleDemandeInvalide))?;
    Ok(json(
        StatusCode::OK,
        &etat.boucle().repondre(&id, Reponse::SurPrises(dit)).await?,
    ))
}

/// Les morceaux d'un passage, écrits pour la page comme l'ancien `/api/chat` les écrivait.
struct VersLaPage(tokio::sync::mpsc::UnboundedSender<String>);

impl Relais for VersLaPage {
    fn morceau(&mut self, valeur: &Value) {
        let _ = self
            .0
            .send(format!("data: {}\n\n", axolithe_core::json::ecrire(valeur)));
    }
}

/// `/api/chat` : un passage (une demande au modèle, son flux, ce que son appel demande), tel que l'ancienne page le
/// demandait. La page de ce serveur passe par `/api/tours` ; le juge compare ici le texte envoyé au modèle.
async fn chat(State(etat): State<Etat>, requete: Request) -> Resultat {
    let demande = Value::Object(objet(requete).await?);
    refuser_pendant_une_creation(&etat)?;
    let (fournisseur, vue) = modele_actuel(&etat).await?;
    if etat.distants.modele.connexion().is_none() && etat.moteurs.chat.etat_seul() != EtatModele::Ready {
        return Err(Probleme::new(Code::BoucleMoteurPasPret).into());
    }
    let catalogue = catalogue_du_chat(&etat).await?;
    let place = etat
        .file
        .prendre(
            DemandeDePlace::new(Genre::ReponseChat, &cases_du_chat(&etat), true),
            Politique::SiLibre,
        )
        .await
        .map_err(|_| Probleme::new(Code::BoucleReponseEnCours))?;
    let (envoi, reception) = tokio::sync::mpsc::unbounded_channel::<String>();
    let suivi = etat.clone();
    tokio::spawn(async move {
        let tour = demande
            .get("turnId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let mut lectures = suivi.lectures_du_tour(&tour);
        let mut relais = VersLaPage(envoi.clone());
        let historique = reglages::lire(&suivi.base, Cle::Preferences)
            .await
            .ok()
            .flatten()
            .and_then(|p| p.get("saveHistory").cloned())
            != Some(Value::Bool(false));
        let fait = passage::passer(
            passage::Entree {
                base: &suivi.base,
                donnees: &suivi.dossiers.donnees,
                session: &suivi.session,
                historique,
                demande: demande.clone(),
                vue: &vue,
                catalogue: &catalogue,
                fournisseur: fournisseur.as_ref(),
                creations: suivi.boucle().services().creations.as_ref(),
                tours: i64::from(suivi.createur.tours(&tour)),
                lectures: &mut lectures,
                case: place.case(),
                annulation: Annulation::new(),
                agent: None,
                repete: &mut axolithe_boucle::repete::Repete::default(),
                controle: None,
            },
            &mut relais,
        )
        .await
        .and_then(passage::Sortie::sans_reprise);
        suivi.compter_les_lectures(&tour, lectures);
        if let Err(probleme) = fait {
            let _ = envoi.send(format!(
                "data: {}\n\n",
                axolithe_core::json::ecrire(&json!({ "error": probleme.texte() }))
            ));
        }
        let _ = envoi.send("data: [DONE]\n\n".into());
    });
    let flux = tokio_stream_de(reception).map(|texte| Ok::<_, std::convert::Infallible>(bytes::Bytes::from(texte)));
    let mut reponse = Response::new(Body::from_stream(flux));
    reponse.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/event-stream; charset=utf-8"),
    );
    reponse
        .headers_mut()
        .insert("X-Accel-Buffering", HeaderValue::from_static("no"));
    Ok(reponse)
}

fn tokio_stream_de(
    mut reception: tokio::sync::mpsc::UnboundedReceiver<String>,
) -> impl futures_util::Stream<Item = String> + Send {
    futures_util::stream::poll_fn(move |contexte| reception.poll_recv(contexte))
}

/// Ce que la conversation de `demande` a reçu de la mémoire : il compte, le modèle le relit.
async fn rappels_de(etat: &Etat, demande: &Value) -> Result<Vec<axolithe_store::souvenirs::rappels::Rappel>, Probleme> {
    let conversation = demande["conversationId"].as_str().unwrap_or_default().to_string();
    etat.base
        .faire(move |connexion| axolithe_store::souvenirs::rappels::donnes(connexion, &conversation))
        .await
}

/// `/api/context` : ce que la conversation occupe du contexte du modèle (la jauge de la boîte du chat).
async fn compter(State(etat): State<Etat>, requete: Request) -> Resultat {
    let mut demande = Value::Object(objet(requete).await?);
    let config = crate::routes::moteurs::config(&etat).await?;
    let (capacite, sortie) = match etat.distants.modele.capacite() {
        Some(capacite) => (capacite, Sortie::Automatique),
        None => (
            u64::from(etat.moteurs.chat.contexte().unwrap_or(config.context_size)),
            config.max_output_tokens,
        ),
    };
    let limites = json!({ "capacity": capacite, "reserved": sortie.gardee(Some(capacite)) });
    let indisponible = || {
        let mut sortie = limites.as_object().cloned().unwrap_or_default();
        sortie.insert("used".into(), Value::Null);
        sortie.insert("precision".into(), json!("unavailable"));
        Value::Object(sortie)
    };
    let distant = etat.distants.modele.connexion().is_some();
    let occupe = etat
        .file
        .en_cours()
        .iter()
        .any(|(genre, _)| matches!(genre, Genre::ReponseChat | Genre::DemandeChat | Genre::Creation));
    if (!distant && etat.moteurs.chat.etat_seul() != EtatModele::Ready) || occupe {
        return Ok(json(StatusCode::OK, &indisponible()));
    }
    // Ses outils et ses indices, comme pour un message ; illisibles (un Workspace disparu), le message part sans eux.
    let ici = demande
        .get("conversationId")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let projet = contexte::projet_de(&demande);
    let boucle = etat.boucle();
    let services = boucle.services();
    let boite = services.modeles.agent(&projet, &ici).await.ok().flatten();
    let boite = boite.map(axolithe_outils::avec_les_sous_agents);
    let (boite, memoire) = axolithe_boucle::anciennes::donner(services, (&projet, &ici), boite).await;
    // La jauge compte ce que le modèle relit : la conversation allégée là où elle l'a été, les consignes et les outils.
    if let Some(entiere) = demande.get("messages").cloned() {
        let mut messages = entiere.as_array().cloned().unwrap_or_default();
        let rappels = rappels_de(&etat, &demande).await?;
        axolithe_agent::rappels::poser_sur_les_messages(&mut messages, &rappels);
        demande["messages"] = Value::Array(axolithe_agent::compaction::vue::vue(
            &axolithe_boucle::anciennes::avec_les_indices(&messages, &memoire.indices),
        ));
        demande[axolithe_agent::corps::ENTIERE] = entiere;
        if let Some(demande) = demande.as_object_mut() {
            axolithe_agent::rappels::confier(demande, &rappels);
        }
    }
    let (fournisseur, vue) = modele_actuel(&etat).await?;
    let catalogue = catalogue_du_chat(&etat).await?;
    let historique = reglages::lire(&etat.base, Cle::Preferences)
        .await?
        .and_then(|p| p.get("saveHistory").cloned())
        != Some(Value::Bool(false));
    let construit = contexte::construire(
        &etat.base,
        &etat.dossiers.donnees,
        &etat.session,
        historique,
        &demande,
        &vue,
        &catalogue,
        0,
        false,
        true,
    )
    .await;
    let Ok(mut construit) = construit else {
        return Ok(json(StatusCode::OK, &indisponible()));
    };
    if let Some(boite) = boite {
        axolithe_boucle::agent::ajouter(&mut construit.charge, &mut construit.definitions, &boite);
    }
    axolithe_agent::rappels::poser_au_debut(&mut construit.charge, &demande);
    let compte = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        fournisseur.compter(&construit.charge),
    )
    .await;
    match compte {
        Ok(Ok(compte)) => {
            let mut sortie = limites.as_object().cloned().unwrap_or_default();
            sortie.insert("used".into(), json!(compte.used));
            sortie.insert(
                "precision".into(),
                serde_json::to_value(compte.precision).unwrap_or(Value::Null),
            );
            Ok(json(StatusCode::OK, &Value::Object(sortie)))
        }
        Ok(Err(_)) | Err(_) => Ok(json(StatusCode::OK, &indisponible())),
    }
}

/// Le modèle de chat pour un passage dédié (le nom d'une conversation) : une réponse entière, sans flux.
pub(crate) struct PourUnPassage {
    pub(crate) fournisseur: Arc<dyn Fournisseur>,
    pub(crate) etat: EtatDuPassage,
    /// La case tenue dans la file.
    pub(crate) case: Case,
}

impl PourUnPassage {
    fn demande(&self, corps: Value, bref: bool) -> DemandeAuModele {
        DemandeAuModele {
            corps,
            breve: bref,
            case: self.case,
            annulation: Annulation::new(),
        }
    }

    /// Attend que le modèle ait de la place pour cette demande, aussi longtemps qu'il le faut.
    pub(crate) async fn attendre_sa_place(&self, corps: &Value) {
        self.fournisseur.attendre(&self.demande(corps.clone(), true)).await;
    }
}

impl Demander for PourUnPassage {
    fn etat(&self) -> EtatDuPassage {
        self.etat
    }

    fn demander(
        &self,
        corps: Value,
        bref: bool,
    ) -> impl Future<Output = Result<ReponseDuPassage, axolithe_agent::passages::demande::Echec>> + Send {
        let (fournisseur, demande) = (self.fournisseur.clone(), self.demande(corps, bref));
        async move {
            match fournisseur.repondre(demande).await {
                Ok(ReponseDuModele::Entiere(corps)) => Ok(ReponseDuPassage::Corps(corps)),
                Ok(ReponseDuModele::Flux(flux)) => match axolithe_distants::flux::entiere(flux).await {
                    Ok(corps) => Ok(ReponseDuPassage::Corps(corps)),
                    Err(echec) => Err(axolithe_agent::passages::demande::Echec::Autre(
                        echec.probleme().texte(),
                    )),
                },
                Err(echec) => {
                    let probleme = echec.probleme();
                    match (probleme.code, probleme.valeur("statut").and_then(|s| s.parse().ok())) {
                        // Le moteur a répondu, et refusé : son statut, comme `response.ok` faux.
                        (Code::MoteurRefuseRequete, Some(statut)) => Ok(ReponseDuPassage::Refusee {
                            statut,
                            texte: probleme.valeur("texte").unwrap_or_default().to_string(),
                        }),
                        _ => Err(axolithe_agent::passages::demande::Echec::Autre(probleme.texte())),
                    }
                }
            }
        }
    }
}

/// Une des places du modèle est à un travail de fond qui la rend bientôt, même si une réponse tient l'autre.
fn un_travail_bref_tient(etat: &Etat) -> bool {
    let en_cours = etat.file.en_cours();
    en_cours
        .iter()
        .any(|(genre, _)| matches!(genre, Genre::LectureFichiers | Genre::Memoire))
}

/// `/api/history/title` : le nom de la conversation en quatre mots au plus, demandé au modèle de chat.
async fn nommer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = objet(requete).await?;
    let preferences = reglages::lire(&etat.base, Cle::Preferences).await?;
    if preferences.as_ref().and_then(|p| p.get("saveHistory")) == Some(&Value::Bool(false)) {
        return Err(Probleme::new(Code::HistoriqueDesactive).into());
    }
    let id = entree.get("id").cloned().unwrap_or(Value::Null);
    let (deja, source) = {
        let id = id.as_str().unwrap_or_default().to_string();
        etat.base
            .faire(move |connexion| {
                let source = axolithe_store::conversations::d_ou_vient_son_nom(connexion, &id)?;
                Ok((axolithe_store::conversations::nommee(connexion, &id)?, source))
            })
            .await
            .unwrap_or_default()
    };
    if deja {
        return Ok(json(StatusCode::OK, &json!({ "named": true })));
    }
    let config = crate::routes::moteurs::config(&etat).await?;
    // Le modèle local est demandé quand il tourne sur la carte (`localTitles`) : au processeur seul, relire un prompt
    // coûterait bien plus qu'un nom ne vaut.
    if formulation(&etat) != Formulation::Capable && config.gpu_layers == 0 {
        return Ok(json(StatusCode::OK, &json!({ "named": false })));
    }
    let plus_tard = || Ok(json(StatusCode::OK, &json!({ "later": true })));
    let de_fond = DemandeDePlace::new(Genre::Titre, &cases_du_chat(&etat), true).de_rang(Rang::Fond);
    let place = match etat.file.prendre(de_fond.clone(), Politique::SiLibre).await {
        // Une lecture la tient le temps d'un fichier, la mémoire celui d'une question : le nom passe avant la suivante.
        Err(Refus::Occupe { .. }) if un_travail_bref_tient(&etat) => {
            etat.file.prendre(de_fond, Politique::Attendre).await
        }
        prise => prise,
    };
    let Ok(place) = place else { return plus_tard() };
    if etat.distants.modele.connexion().is_none() && etat.moteurs.chat.etat_seul() != EtatModele::Ready {
        return plus_tard();
    }
    let (fournisseur, vue) = modele_actuel(&etat).await?;
    let donnes: Vec<Value> = match entree.get("contents").and_then(Value::as_array) {
        Some(contenus) => contenus.iter().take(3).cloned().collect(),
        None => vec![entree.get("content").cloned().unwrap_or(Value::Null)],
    };
    let Some(demande) = donnes
        .iter()
        .find_map(|contenu| axolithe_agent::passages::titre::demande(contenu, vue.vision))
    else {
        return plus_tard();
    };
    let cle = axolithe_agent::valeur::dit(Some(&id));
    let essais = etat.essais_de_nom(&cle);
    if essais >= 2 {
        return Ok(json(StatusCode::OK, &json!({ "named": false })));
    }
    let modele = PourUnPassage {
        fournisseur,
        etat: EtatDuPassage {
            pret: true,
            vision: vue.vision,
            local: vue.local,
        },
        case: place.case(),
    };
    let nom = tokio::select! {
        nom = axolithe_agent::passages::titre::nommer(&modele, demande) => nom,
        // Un autre veut la place : ce n'était pas un essai.
        () = place.annulation().annulee() => {
            etat.rendre_l_essai_de_nom(&cle);
            return plus_tard();
        }
    };
    drop(place);
    if nom.is_empty() {
        return Ok(json(
            StatusCode::OK,
            &if essais > 0 {
                json!({ "named": false })
            } else {
                json!({ "later": true })
            },
        ));
    }
    if etat.arret.est_annulee() {
        return plus_tard();
    }
    let dossier = etat.dossiers.historique.clone();
    let renommee = etat
        .base
        .faire(move |connexion| {
            let sienne = id.as_str().unwrap_or_default();
            // Son message modifié entre-temps : ce nom n'est plus le sien.
            if !axolithe_store::conversations::d_ou_vient_son_nom(connexion, sienne)?.starts_with(&source) {
                return Ok(None);
            }
            let avant = axolithe_store::conversations::lire(connexion, &dossier, sienne)?;
            let renommee = axolithe_store::conversations::renommer(connexion, &id, Some(&json!(nom)), true)?;
            Ok(Some((avant, renommee)))
        })
        .await?;
    // Les deux essais se comptent par nom : modifié, son premier message en demande un autre.
    etat.oublier_les_essais_de_nom(&cle);
    let Some((avant, renommee)) = renommee else {
        return plus_tard();
    };
    crate::routes::donnees::dire_la_conversation(&etat, &renommee);
    super::film::renommer(&etat, &avant, &renommee).await;
    Ok(json(
        StatusCode::OK,
        &json!({ "conversation": crate::routes::donnees::vue_historique(&etat, renommee) }),
    ))
}

/// Les créations du projet, la plus récente d'abord (`projectRuns`), celle de la conversation ouverte comprise.
pub(crate) async fn creations_du_projet(
    etat: &Etat,
    projet: &str,
    ouverte: Option<String>,
) -> Result<Vec<Value>, Probleme> {
    let historique = reglages::lire(&etat.base, Cle::Preferences)
        .await?
        .and_then(|p| p.get("saveHistory").cloned())
        != Some(Value::Bool(false));
    let session = etat.session.clone();
    let projet = projet.to_string();
    etat.base
        .faire(move |connexion| {
            let mut ids: Vec<String> = ouverte.into_iter().collect();
            if historique {
                for resume in axolithe_store::conversations::liste(connexion)? {
                    let son = resume
                        .get("projectId")
                        .and_then(Value::as_str)
                        .filter(|p| !p.is_empty())
                        .unwrap_or("inbox");
                    let id = resume.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
                    if son == projet && !ids.contains(&id) {
                        ids.push(id);
                    }
                }
            }
            let mut creations = Vec::new();
            for id in &ids {
                if let Ok(liste) = axolithe_store::prises::liste(connexion, &session, id, false, false) {
                    creations.extend(liste);
                }
            }
            creations.sort_by(|a, b| {
                let date =
                    |c: &Map<String, Value>| c.get("createdAt").and_then(Value::as_str).unwrap_or("").to_string();
                date(b).cmp(&date(a))
            });
            Ok(creations.into_iter().map(Value::Object).collect())
        })
        .await
}

/// Les personnages et les lieux de la Distribution d'un projet.
pub(crate) async fn membres_du_projet(etat: &Etat, projet: &str) -> Vec<Value> {
    axolithe_store::distribution::lire(&etat.base, projet)
        .await
        .ok()
        .and_then(|d| d.get("members").and_then(Value::as_array).cloned())
        .unwrap_or_default()
}

/// `/api/montages/arrange` : le plan d'une demande écrite dans la Bobine (« invente la suite »), demandé au modèle de
/// chat à part ; rien n'est créé ni posé ici (la page pose le plan).
async fn arranger(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = objet(requete).await?;
    let projet = contexte::projet_de(&json!({"project": entree.get("project")}));
    let dit = |valeur: Option<&Value>| match valeur {
        Some(Value::String(texte)) => axolithe_store::texte::debut(texte, 2000).to_string(),
        Some(_) | None => String::new(),
    };
    let demande = dit(entree.get("request"));
    let avant: Vec<Value> = entree
        .get("previous")
        .and_then(Value::as_array)
        .map(|liste| {
            liste
                .iter()
                .filter(|item| item.is_object() && !dit(item.get("request")).trim().is_empty())
                .map(|item| json!({"request": dit(item.get("request")), "say": dit(item.get("say"))}))
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    let avant = avant[avant.len().saturating_sub(3)..].to_vec();
    if demande.trim().is_empty() {
        return Err(Probleme::new(Code::ArrangeDemandeVide).into());
    }
    let bobine = Value::Object(axolithe_store::bobines::modele::verifier(
        entree.get("montage").unwrap_or(&Value::Null),
        &axolithe_store::instants::maintenant(),
    )?);
    let ouverte = entree.get("conversationId").and_then(Value::as_str).map(str::to_string);
    let mut prises = creations_du_projet(&etat, &projet, ouverte).await?;
    // Une prise d'un autre projet a un numéro d'emprunt, le temps de cet échange (`ailleurs`).
    let citees = super::bobines::prises::d_ailleurs(&etat, &bobine, &prises).await?;
    let (d_ici, d_ailleurs): (Vec<_>, Vec<_>) = citees.into_iter().partition(|citee| citee.projet == projet);
    prises.extend(d_ici.into_iter().map(|citee| Value::Object(citee.fiche)));
    let d_ailleurs = d_ailleurs
        .into_iter()
        .map(|citee| ailleurs::Ailleurs {
            fiche: Value::Object(citee.fiche),
            projet: citee.nom,
        })
        .collect();
    let empruntees = ailleurs::emprunter(&prises, d_ailleurs, &demande);
    prises.extend_from_slice(&empruntees);
    let distribution = membres_du_projet(&etat, &projet).await;
    let consignes = reglages::lire(&etat.base, Cle::Consignes)
        .await?
        .and_then(|c| c.as_str().map(str::to_string))
        .unwrap_or_default();
    let place = etat
        .file
        .prendre(
            DemandeDePlace::new(Genre::DemandeChat, &cases_du_chat(&etat), true),
            Politique::SiLibre,
        )
        .await
        .map_err(|_| Probleme::new(Code::BoucleReponseEnCours))?;
    let (fournisseur, vue) = modele_actuel(&etat).await?;
    let pret = etat.distants.modele.connexion().is_some() || etat.moteurs.chat.etat_seul() == EtatModele::Ready;
    let modele = PourUnPassage {
        fournisseur,
        etat: EtatDuPassage {
            pret,
            vision: vue.vision,
            local: vue.local,
        },
        case: place.case(),
    };
    // La longueur d.une prise est lue par une fonction que le passage garde pendant sa demande (`Longueur`, sans
    // `Sync`) : la demande est tenue sur ce fil, le temps d.attendre le modèle.
    let longueur = |source: &Value| {
        prises
            .iter()
            .find(|c| c.get("id") == source.get("runId") && c.get("conversationId") == source.get("conversationId"))
            .and_then(|c| axolithe_agent::passages::arrangeur::bobine::secondes_de_prise(Some(c)))
    };
    let demande_json = json!(demande);
    let faite = axolithe_agent::passages::arrangeur::demande::Demande {
        bobine: &bobine,
        prises: &prises,
        longueur_de: Some(&longueur),
        demande: &demande_json,
        avant: &avant,
        preferences: &consignes,
        plus: 40.0,
        simple: vue.local,
        distribution: &distribution,
    };
    let delai = std::time::Duration::from_secs(90);
    let fait = tokio::task::block_in_place(|| {
        tokio::runtime::Handle::current().block_on(axolithe_agent::passages::arrangeur::arranger(
            &faite,
            &modele,
            delai,
            Some(place.annulation()),
        ))
    });
    drop(place);
    match fait {
        Ok(arrange) => {
            let (mut plan, mut problemes) = (arrange.lu.plan, arrange.lu.problemes);
            ailleurs::rendre(&empruntees, &mut plan, &mut problemes);
            Ok(json(
                StatusCode::OK,
                &json!({ "arrangement": plan, "problems": problemes }),
            ))
        }
        Err(axolithe_agent::passages::arrangeur::PasDePlan::Raison(raison)) => Err(raison.statut(502).into()),
        Err(axolithe_agent::passages::arrangeur::PasDePlan::Echec(axolithe_agent::passages::demande::Echec::Delai)) => {
            Err(Probleme::new(Code::ModeleChatDelai).avec("secondes", 90).into())
        }
        Err(axolithe_agent::passages::arrangeur::PasDePlan::Echec(echec)) => {
            Err(Probleme::interne(format!("{echec:?}")).into())
        }
    }
}
