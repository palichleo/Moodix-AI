//! Les moteurs (étape 4, `axolithe-engines`) : le chat local (démarrer, arrêter, ses réglages), la mémoire rendue, la
//! dictée et la voix ; et ce qu'une création demande d'eux quand elle prend la carte.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, PoisonError, RwLock};
use std::time::Duration;

use axolithe_core::chemins::Dossiers;
use axolithe_core::file::{Acces, Demande, File, Genre, Lieu, Politique, Rang, Refus};
use axolithe_core::{Code, Probleme};
use axolithe_engines::dictee::{self, Dictee};
use axolithe_engines::etat::EtatModele;
use axolithe_engines::llama::choix::Systeme;
use axolithe_engines::llama::constats::Constats;
use axolithe_engines::llama::part::Parts;
use axolithe_engines::llama::retenues::Retenues;
use axolithe_engines::llama::{Lancement, Moteur, Options, Raison};
use axolithe_engines::reglages::{self as reglages_llm, ConfigLlm};
use axolithe_engines::telechargement::Catalogue;
use axolithe_engines::voix::{self, Voix};
use axolithe_models::llama::{Builds, VERSIONS};
use axolithe_models::reglages as reglages_du_llm;
use axolithe_store::reglages::{self, Cle};
use axolithe_store::{prises, projets};
use axum::Router;
use axum::body::Body;
use axum::extract::{Path as Chemin, Query, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::Response;
use axum::routing::{get as route_get, post as route_post};
use http_body_util::BodyExt;
use serde_json::{Map, Value, json};
use tokio::sync::Notify;

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};
use crate::routes::cartes::{self, Affectation};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/config", route_post(configurer))
        .route("/api/settings", route_post(reglages_de_tout))
        .route("/api/start", route_post(demarrer))
        .route("/api/stop", route_post(arreter))
        .route("/api/llm/context", route_post(changer_le_contexte))
        .route("/api/memory/free", route_post(liberer))
        .route("/api/studio/release", route_post(studio_rend))
        .route("/api/dictation", route_get(dictee_etat))
        .route("/api/dictation/transcribe", route_post(dictee_ecrire))
        .route("/api/dictation/live", route_post(dictee_apercu))
        .route("/api/dictation/download", route_post(dictee_telecharger))
        .route("/api/dictation/cancel", route_post(dictee_annuler))
        .route("/api/dictation/remove", route_post(dictee_retirer))
        .route("/api/dictation/settings", route_post(dictee_reglages))
        .route("/api/dictation/warm", route_post(dictee_chauffer))
        .route("/api/voice", route_get(voix_etat))
        .route("/api/voice/samples/{echantillon}", route_get(voix_ecouter))
        .route("/api/voice/samples", route_post(voix_enregistrement))
        .route("/api/voice/import", route_post(voix_importer))
        .route("/api/voice/speak", route_post(voix_dire))
        .route("/api/voice/download", route_post(voix_telecharger))
        .route("/api/voice/cancel", route_post(voix_annuler))
        .route("/api/voice/settings", route_post(voix_reglages))
}

/// Les moteurs du serveur : le modèle de chat, la dictée, la voix.
pub struct Moteurs {
    pub chat: Arc<Moteur>,
    /// Le modèle de chat est refermé pour être rouvert autrement : ce qui l'attend continue de l'attendre.
    rouvre: AtomicUsize,
    pub dictee: Arc<Dictee>,
    pub voix: Arc<Voix>,
    /// Réveillé à chaque changement d'un moteur : l'état est redit sur le fil.
    pub change: Arc<Notify>,
    /// Le dossier des modèles tel qu'il est maintenant (celui des réglages de la génération).
    pub modeles: Arc<RwLock<PathBuf>>,
    /// Le bloc des cartes graphiques : où chaque moteur tourne.
    pub cartes: Arc<Affectation>,
}

/// Ce qui est demandé au modèle de chat, regardé de nouveau après cela.
const REGARD: Duration = Duration::from_millis(100);

/// Le modèle de chat se rouvre, tant que ceci est tenu.
struct Rouvre<'a>(&'a AtomicUsize);

impl Drop for Rouvre<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

/// Un moteur de llama.cpp.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Qui {
    Chat,
    Dictee,
    Voix,
}

/// Une création tient-elle la carte ?
fn creation_en_cours(file: &File) -> bool {
    file.en_cours().iter().any(|(genre, _)| *genre == Genre::Creation)
}

impl Moteurs {
    /// `cartes` : le bloc des cartes graphiques, qui dit à chaque moteur ses cartes à son démarrage.
    pub fn new(
        dossiers: &Dossiers,
        file: Arc<File>,
        cartes: Arc<Affectation>,
        builds: Arc<axolithe_models::llama::Builds>,
    ) -> Moteurs {
        let change = Arc::new(Notify::new());
        let avertir = {
            let change = change.clone();
            Arc::new(move || change.notify_one()) as Arc<dyn Fn() + Send + Sync>
        };
        let builds_du_chat = dossiers.donnees.join("engines").join("llama.cpp");
        let constats = dossiers.donnees.join("moteur-constats.json");
        let reponses = dossiers.donnees.join("moteur-reponses.json");
        let parts = dossiers.donnees.join("moteur-cartes.json");
        let journaux = dossiers.journaux();
        let reprise = dossiers.donnees.join("conversation-gardee");
        let moteur = |qui: Qui| {
            let chat = qui == Qui::Chat;
            let cartes = cartes.clone();
            let (lire_carte, lire_disque) = (cartes.lecture_de_carte(), cartes.lecture_du_disque());
            let tenues = cartes.clone();
            let donnees: axolithe_engines::llama::Cartes = Arc::new(move || {
                let cartes = cartes.clone();
                Box::pin(async move {
                    match qui {
                        Qui::Voix => cartes.voix().await,
                        Qui::Chat => cartes.a_l_ouverture().await,
                        Qui::Dictee => cartes.peripheriques_de_la_dictee(),
                    }
                })
            });
            Moteur::new(Options {
                avertir: Some(avertir.clone()),
                cartes: Some(donnees),
                lire_carte,
                lire_disque,
                lire_tenue: chat.then(|| {
                    let cartes = tenues.clone();
                    Arc::new(move |carte: Option<&str>| cartes.tenue(carte))
                        as axolithe_engines::llama::occupee::LireTenue
                }),
                // Le chat choisit son llama.cpp parmi ceux qu'Axolithe installe ; la dictée et la voix prennent les mêmes, à
                // leur façon.
                builds: chat.then(|| builds_du_chat.clone()),
                // Un build incomplet est complété par le chemin des installations, dit dans les réglages.
                completer: chat.then(|| {
                    let builds = builds.clone();
                    Arc::new(move |serveur: PathBuf, en_usage: String| {
                        let builds = builds.clone();
                        Box::pin(async move { builds.completer(&serveur, &en_usage).await })
                            as futures_util::future::BoxFuture<'static, _>
                    }) as axolithe_engines::llama::Completer
                }),
                // Ce que ses moteurs ont déjà dit se garde : ils ne sont pas questionnés à chaque lancement.
                sondes: Arc::new(Retenues::new(Arc::new(Systeme), chat.then(|| reponses.clone()))),
                // Ce que le chat a montré aussi, et son journal, sur le disque.
                constats: Arc::new(Constats::new(chat.then(|| constats.clone()))),
                parts: Arc::new(Parts::new(chat.then(|| parts.clone()))),
                creation: chat.then(|| {
                    let file = file.clone();
                    Arc::new(move || creation_en_cours(&file)) as Arc<dyn Fn() -> bool + Send + Sync>
                }),
                journaux: chat.then(|| journaux.clone()),
                reprise: chat.then(|| reprise.clone()),
                // Et la file oublie qui était passé dans ses places.
                places_vides: chat.then(|| {
                    let file = file.clone();
                    Arc::new(move |sauf: Option<u16>| file.vider(Lieu::ModeleChat, sauf))
                        as Arc<dyn Fn(Option<u16>) + Send + Sync>
                }),
                ..Options::systeme()
            })
        };
        let modeles = Arc::new(RwLock::new(dossiers.modeles.clone()));
        let lire_modeles = {
            let modeles = modeles.clone();
            Arc::new(move || modeles.read().unwrap_or_else(PoisonError::into_inner).clone())
                as Arc<dyn Fn() -> PathBuf + Send + Sync>
        };
        // Le catalogue des téléchargements est livré avec Axolithe, à côté de sa page (`runner/downloads.json`).
        let catalogue = Arc::new(Catalogue::new(
            dossiers
                .page
                .parent()
                .map_or_else(|| PathBuf::from("runner"), |racine| racine.join("runner"))
                .join("downloads.json"),
        ));
        let builds_de_la_dictee = dossiers.donnees.join("engines").join("dictation");
        // La dictée et la voix ne prennent leur carte que le temps de s'y charger : la dictée la sienne, la voix celle
        // de la génération.
        let dans_la_file = |carte: Arc<dyn Fn() -> u32 + Send + Sync>| axolithe_engines::place::DansLaFile {
            file: file.clone(),
            carte,
        };
        let carte_de_la_dictee = {
            let cartes = cartes.clone();
            Arc::new(move || cartes.carte_de_la_dictee()) as Arc<dyn Fn() -> u32 + Send + Sync>
        };
        let carte_des_creations = {
            let cartes = cartes.clone();
            Arc::new(move || cartes.carte_des_creations()) as Arc<dyn Fn() -> u32 + Send + Sync>
        };
        let dictee = Dictee::new(dictee::Options {
            modeles: lire_modeles.clone(),
            // L'ancien dossier des modèles de l'application : la reprise ne déplace rien, son modèle y reste lu.
            modeles_d_avant: None,
            catalogue: catalogue.clone(),
            builds_du_chat: builds_du_chat.clone(),
            builds: Builds::new(
                builds_de_la_dictee.clone(),
                VERSIONS.into(),
                axolithe_engines::builds::processeur_seul(),
            ),
            // Les noms des modèles et des LoRA viennent avec la bibliothèque des modèles ; d'ici là, ses mots seuls.
            noms: Arc::new(|| Box::pin(async { Vec::new() })),
            voisin: {
                let (cartes, file) = (cartes.clone(), file.clone());
                Arc::new(move || cartes.voisin_de_la_dictee(&file))
            },
            cartes: Some(cartes.pour_la_dictee()),
            moteur: moteur(Qui::Dictee),
            repos: dictee::REPOS,
            file: Some(dans_la_file(carte_de_la_dictee)),
        });
        let voix = Voix::new(voix::Options {
            donnees: dossiers.donnees.clone(),
            modeles: lire_modeles,
            catalogue,
            builds_du_chat: builds_du_chat.clone(),
            builds_de_la_dictee,
            carte_occupee: {
                let file = file.clone();
                Arc::new(move || creation_en_cours(&file))
            },
            // La mémoire de la carte de la génération, où elle tourne.
            lire_carte: {
                let (cartes, lire) = (cartes.clone(), axolithe_engines::llama::carte::carte_systeme());
                Arc::new(move |_| {
                    let (cartes, lire) = (cartes.clone(), lire.clone());
                    Box::pin(async move { lire(cartes.voix().await.and_then(|p| p.card)).await })
                })
            },
            moteur: moteur(Qui::Voix),
            repos: voix::REPOS,
            file: Some(dans_la_file(carte_des_creations)),
        });
        // La dictée et la voix tournent sur les builds du chat : une mise à jour n'efface pas celui qui sert.
        builds.demander_qui_tourne({
            let (dictee, voix) = (Arc::downgrade(&dictee), Arc::downgrade(&voix));
            Arc::new(move || {
                let dictee = dictee.upgrade().and_then(|dictee| dictee.moteur_en_marche());
                let voix = voix.upgrade().and_then(|voix| voix.moteur_en_marche());
                dictee
                    .into_iter()
                    .chain(voix)
                    .map(|moteur| moteur.to_string_lossy().into_owned())
                    .collect()
            })
        });
        Moteurs {
            chat: moteur(Qui::Chat).avec_ses_invites(&dictee, &voix),
            rouvre: AtomicUsize::new(0),
            dictee,
            voix,
            change,
            modeles,
            cartes,
        }
    }

    /// Le modèle de chat est refermé pour être rouvert autrement (`changer_le_contexte`).
    pub fn se_rouvre(&self) -> bool {
        self.rouvre.load(Ordering::SeqCst) > 0
    }

    /// Une création prend la carte : le modèle de chat la rend, sauf tout entier sur d'autres cartes que la sienne
    /// (`chatApart`, alors la création ne l'appelle pas) ; la dictée aussi, sauf sur une carte que la génération
    /// n'utilise pas ; la voix aussi. Rend vrai si le modèle de chat était là. `garder` : la conversation où l'utilisateur a
    /// parlé en dernier, telle que le modèle l'a lue, peut attendre son retour sur le disque.
    pub async fn ceder_la_carte(&self, file: &File, garder: bool) -> bool {
        let etait = matches!(self.chat.etat_seul(), EtatModele::Ready | EtatModele::Loading);
        let sa_place = || file.derniere_conversation(Lieu::ModeleChat).unwrap_or(0);
        self.chat.ceder(garder.then(sa_place)).await;
        let dictee = async {
            if !self.cartes.dictee_a_part() {
                self.dictee.ceder().await;
            }
        };
        let _ = tokio::join!(dictee, self.voix.ceder());
        etait
    }

    /// Une création se fait à côté du modèle de chat, qui reste : la dictée et la voix seules lui laissent sa carte, si
    /// elles y sont.
    pub async fn ceder_la_carte_sans_le_chat(&self) {
        let sienne = self.cartes.carte_de_la_generation();
        let sur_la_sienne = |cartes: Option<Vec<String>>| {
            sienne
                .as_ref()
                .is_some_and(|sienne| cartes.is_some_and(|cartes| cartes.contains(sienne)))
        };
        if sur_la_sienne(self.dictee.moteur().pose().and_then(|pose| pose.cartes)) {
            self.dictee.ceder().await;
        }
        if sur_la_sienne(self.cartes.voix().await.map(|voix| voix.cards)) {
            self.voix.ceder().await;
        }
    }

    /// La création finie : le modèle de chat revient s'il était là et que rien d'autre ne l'a remplacé.
    pub async fn reprendre_la_carte(&self, etait: bool, config: &ConfigLlm) -> Result<(), Probleme> {
        if !etait || self.chat.etat_seul() != EtatModele::Stopped || config.model_path.is_empty() {
            return Ok(());
        }
        self.chat.demarrer(Lancement::depuis(config)).await
    }

    /// Qui tient la carte, pour les courbes de la machine : `creation`, `ai`, `dictation` ou rien.
    pub fn qui(&self, file: &File) -> &'static str {
        if creation_en_cours(file) {
            return "creation";
        }
        // Plusieurs cartes : seul ce qui tourne sur celle que les courbes mesurent compte.
        let mesuree = self.cartes.carte_mesuree();
        let dessus = |cartes: Option<Vec<String>>| {
            mesuree
                .as_ref()
                .is_none_or(|mesuree| cartes.as_ref().is_none_or(|c| c.is_empty() || c.contains(mesuree)))
        };
        let pose = self.chat.pose();
        let couches = pose.as_ref().is_some_and(|pose| pose.couches_gpu != 0);
        if matches!(self.chat.etat_seul(), EtatModele::Loading | EtatModele::Ready)
            && couches
            && dessus(pose.and_then(|pose| pose.cartes))
        {
            return "ai";
        }
        if self.dictee.place() == Some("gpu") && dessus(self.dictee.moteur().pose().and_then(|pose| pose.cartes)) {
            return "dictation";
        }
        ""
    }

    /// L'application se ferme : chaque moteur s'arrête, et la carte est rendue.
    pub async fn fermer(&self) {
        tokio::join!(
            self.chat.arreter_pour(Raison::Fermeture),
            self.dictee.fermer(),
            self.voix.fermer()
        );
        self.chat.oublier_la_reprise();
    }
}

/// Les réglages du modèle de chat, relus (ceux par défaut s'ils ne se lisent pas).
pub async fn config(etat: &Etat) -> Result<ConfigLlm, Probleme> {
    Ok(reglages_llm::relire(
        reglages::lire(&etat.base, Cle::Config).await?.as_ref(),
    ))
}

pub(super) fn occupe(etat: &Etat, genres: &[Genre]) -> bool {
    etat.file.en_cours().iter().any(|(genre, _)| genres.contains(genre))
}

/// Une réponse du modèle de chat est-elle en cours (la sienne, ou une demande à part) ?
fn reponse_en_cours(etat: &Etat) -> bool {
    occupe(etat, &[Genre::ReponseChat, Genre::DemandeChat])
}

fn statut(etat: &Etat) -> Value {
    crate::routes::systeme::statut(etat)
}

async fn configurer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let corps = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let chat = &etat.moteurs.chat;
    if occupe(
        &etat,
        &[Genre::ChoixFichier, Genre::Creation, Genre::ChargementModeleChat],
    ) || chat.tourne()
        || matches!(chat.etat_seul(), EtatModele::Loading | EtatModele::Stopping)
    {
        return Err(Probleme::new(Code::MoteurArreterAvantConfig).into());
    }
    let suivante = reglages_llm::normaliser_depuis(&Value::Object(corps), &config(&etat).await?)?;
    let _place = etat
        .file
        .prendre(
            Demande::new(Genre::ChargementModeleChat, &[(Lieu::ModeleChat, Acces::Seul)], false),
            Politique::SiLibre,
        )
        .await
        .map_err(|refus| refus_du_modele(refus, Code::MoteurArreterAvantConfig))?;
    reglages::ecrire(&etat.base, Cle::Config, &suivante.en_json()).await?;
    Ok(json(StatusCode::OK, &json!({ "config": suivante.en_json() })))
}

fn refus_du_modele(refus: Refus, occupe: Code) -> Probleme {
    match refus {
        Refus::Occupe { .. } => Probleme::new(occupe),
        Refus::Fermee => Probleme::new(Code::ApplicationFermeture),
    }
}

async fn demarrer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    corps::objet(&entetes, corps, corps::LIMITE).await?;
    let config = config(&etat).await?;
    if occupe(&etat, &[Genre::Creation]) && !cartes::demarre_a_part(&etat, &config).await {
        return Err(Probleme::new(Code::MoteurGenerationGpu).into());
    }
    if occupe(&etat, &[Genre::ChoixFichier, Genre::ChargementModeleChat]) {
        return Err(Probleme::new(Code::MoteurChoixEnCours).into());
    }
    // Un modèle distant choisi ne prend rien de cette machine : il est prêt, llama.cpp n'est pas lancé
    // (`ChatModel.start` d'un modèle distant).
    if let Some(distant) = etat.distants.modele.statut(reponse_en_cours(&etat)) {
        return Ok(json(StatusCode::ACCEPTED, &distant));
    }
    demarrer_le_chat(&etat, &config).await?;
    // L'état du modèle de chat seul (`chat.status()`), sans la création ni le moteur des créations.
    Ok(json(StatusCode::ACCEPTED, &etat.moteurs.chat.etat()))
}

/// Le modèle de chat local démarré (par `/api/start` ou par un tour qui l'attend, comme `waitForModel` passait par
/// `/api/start`). Pendant une création : seulement sur d'autres cartes que la sienne, tout entier. Sinon il prend la
/// carte : ce que le Studio a laissé dans le moteur des créations part d'abord ; pas sous une création, ni quand il
/// démarre tout entier sur d'autres cartes que celle de la génération : le moteur garde alors ses modèles.
pub async fn demarrer_le_chat(etat: &Etat, config: &ConfigLlm) -> Result<(), Probleme> {
    let creation = occupe(etat, &[Genre::Creation]);
    let a_part = cartes::demarre_a_part(etat, config).await;
    if creation && !a_part {
        return Err(Probleme::new(Code::MoteurGenerationGpu));
    }
    if !creation && !a_part {
        etat.createur.rendre_la_carte().await;
    }
    etat.moteurs.chat.demarrer(Lancement::depuis(config)).await
}

/// La mémoire d'un LLM telle que ses réglages la gardent, celui de `config`.
fn memoire_reglee(config: &ConfigLlm) -> Value {
    let mut memoire = axolithe_models::bibliotheque::memoire_de(&config.en_json());
    for (cle, valeur) in config.options.explicites() {
        memoire[cle] = valeur;
    }
    memoire
}

/// Le contexte que l'utilisateur accepte à la place du sien (`suggestedContext`) : gardé dans les réglages du modèle, qui
/// est rouvert avec lui s'il s'ouvrait ou s'il était ouvert. Un message qui l'attend l'attend encore. Pas sous une réponse
/// ni une création.
async fn changer_le_contexte(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let corps = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let avant = config(&etat).await?;
    let mut voulue = match avant.en_json() {
        Value::Object(objet) => objet,
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) => Map::new(),
    };
    voulue.insert(
        "contextSize".into(),
        corps.get("contextSize").cloned().unwrap_or(Value::Null),
    );
    let suivante = reglages_llm::normaliser(&Value::Object(voulue))?;
    let chat = &etat.moteurs.chat;
    if reponse_en_cours(&etat) || occupe(&etat, &[Genre::Creation, Genre::ChargementModeleChat]) {
        return Err(Probleme::new(Code::MoteurArreterAvantReglages).into());
    }
    if suivante != avant {
        etat.moteurs.rouvre.fetch_add(1, Ordering::SeqCst);
        let _rouvre = Rouvre(&etat.moteurs.rouvre);
        let ouvert = matches!(chat.etat_seul(), EtatModele::Loading | EtatModele::Ready);
        if ouvert {
            chat.arreter_pour(Raison::AutreContexte).await;
        }
        let id = axolithe_models::bibliotheque::identifiant(&suivante.model_path, &suivante.projector_path);
        let siennes = json!({ (id): memoire_reglee(&suivante) });
        super::modeles::retenir_les_llm(&etat, &siennes, &avant.en_json()).await?;
        reglages::ecrire(&etat.base, Cle::Config, &suivante.en_json()).await?;
        if ouvert {
            demarrer_le_chat(&etat, &suivante).await?;
        }
    }
    Ok(json(
        StatusCode::OK,
        &json!({ "config": suivante.en_json(), "status": statut(&etat) }),
    ))
}

/// Pourquoi la mémoire ne peut pas être rendue maintenant (rien : elle peut l'être) ; jamais sous un travail.
fn memoire_tenue(etat: &Etat) -> Option<Code> {
    if occupe(etat, &[Genre::Creation]) {
        Some(Code::MemoireCreation)
    } else if reponse_en_cours(etat) {
        Some(Code::MemoireReponse)
    } else if occupe(etat, &[Genre::ExportBobine]) {
        Some(Code::MemoireBobine)
    } else if occupe(etat, &[Genre::ChargementModeleChat])
        || matches!(
            etat.moteurs.chat.etat_seul(),
            EtatModele::Loading | EtatModele::Stopping
        )
    {
        Some(Code::MemoireModeleChange)
    } else {
        None
    }
}

/// Ce qu'Axolithe tient en mémoire et sur la carte, rendu (« Arrêter », « Libérer la mémoire ») : le modèle de chat
/// arrêté, les modèles que le moteur des créations garde entre deux créations, les moteurs de la dictée et de la
/// voix. Le moteur des créations lui-même reste démarré. Dit ce qui est parti, dont ce qu'une création a laissé sur la
/// carte (`card`).
async fn rendre_la_memoire(etat: &Etat, arreter_le_chat: bool) -> Value {
    let mut chat = false;
    if arreter_le_chat {
        chat = matches!(etat.moteurs.chat.etat_seul(), EtatModele::Loading | EtatModele::Ready);
        etat.moteurs.chat.arreter().await;
    }
    let carte = etat.createur.rendre_la_carte().await;
    let modeles = match etat.moteur_python.decharger().await {
        Ok(rendu) => {
            let plus = |cle: &str| {
                rendu
                    .get(cle)
                    .and_then(Value::as_f64)
                    .is_some_and(|valeur| valeur > 0.0)
            };
            plus("freedRamGiB") || plus("allocatedGiB")
        }
        Err(probleme) => {
            tracing::warn!("déchargement des modèles : {probleme}");
            false
        }
    };
    tokio::join!(etat.moteurs.dictee.decharger(), etat.moteurs.voix.decharger());
    json!({ "chat": chat, "card": carte, "models": modeles, "dictation": true, "voice": true })
}

async fn arreter(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    corps::objet(&entetes, corps, corps::LIMITE).await?;
    if occupe(&etat, &[Genre::ChargementModeleChat]) {
        return Err(Probleme::new(Code::MoteurChangementModele).into());
    }
    if occupe(&etat, &[Genre::Creation]) {
        return Err(Probleme::new(Code::MoteurAnnulerGeneration).into());
    }
    rendre_la_memoire(&etat, true).await;
    Ok(json(StatusCode::OK, &statut(&etat)))
}

async fn liberer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    corps::objet(&entetes, corps, corps::LIMITE).await?;
    if let Some(code) = memoire_tenue(&etat) {
        return Err(Probleme::new(code).into());
    }
    let liberee = rendre_la_memoire(&etat, true).await;
    let mut reponse = match statut(&etat) {
        Value::Object(objet) => objet,
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) => Map::new(),
    };
    reponse.insert("freed".into(), liberee);
    Ok(json(StatusCode::OK, &Value::Object(reponse)))
}

/// Un mode du Studio s'ouvre : le modèle de chat quitte la carte avant la première création, chargé ou en train de
/// charger. Jamais sous une réponse, une création ou un changement de modèle ; jamais quand il est tout entier sur
/// d'autres cartes que celle de la génération (une création l'y laisse).
async fn studio_rend(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    corps::objet(&entetes, corps, corps::LIMITE).await?;
    let rendu = matches!(
        etat.moteurs.chat.etat_seul(),
        EtatModele::Ready | EtatModele::Loading | EtatModele::Stopping
    ) && !reponse_en_cours(&etat)
        && !occupe(&etat, &[Genre::Creation, Genre::ChargementModeleChat])
        && !cartes::chat_a_part(&etat)
        && !etat.moteurs.cartes.laisse_le_chat("image").await;
    if rendu {
        etat.moteurs.chat.arreter_pour(Raison::Studio).await;
    }
    Ok(json(
        StatusCode::OK,
        &json!({ "released": rendu, "status": statut(&etat) }),
    ))
}

// La dictée.

async fn dictee_etat(State(etat): State<Etat>) -> Resultat {
    Ok(json(StatusCode::OK, &etat.moteurs.dictee.etat()))
}

/// Le corps brut d'une demande, au plus `max` octets (dit avant, puis compté en le lisant).
async fn octets(entetes: &HeaderMap, corps: Body, max: usize, trop: Probleme) -> Result<Vec<u8>, Probleme> {
    let annoncee: usize = entetes
        .get(header::CONTENT_LENGTH)
        .and_then(|valeur| valeur.to_str().ok())
        .and_then(|valeur| valeur.parse().ok())
        .unwrap_or(0);
    if annoncee > max {
        return Err(trop);
    }
    let mut lus = Vec::new();
    let mut corps = corps;
    while let Some(morceau) = corps.frame().await {
        let morceau = morceau.map_err(Probleme::interne)?;
        if let Some(donnees) = morceau.data_ref() {
            if lus.len() + donnees.len() > max {
                return Err(trop);
            }
            lus.extend_from_slice(donnees);
        }
    }
    Ok(lus)
}

fn application_occupee(etat: &Etat) -> bool {
    occupe(etat, &[Genre::Arret, Genre::MiseAJour, Genre::Relance]) || etat.arret.est_annulee()
}

/// Ce qui a été dit au micro, en WAV (PCM 16 bits, mono, 16 kHz, deux minutes au plus) : son texte. Le son n'est
/// gardé nulle part ; la page qui ferme la demande l'abandonne.
async fn dictee_ecrire(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    if application_occupee(&etat) {
        return Err(Probleme::new(Code::ApplicationOccupee).into());
    }
    let wav = octets(
        &entetes,
        corps,
        dictee::OCTETS_MAX,
        Probleme::new(Code::DicteeTropLongue),
    )
    .await?;
    Ok(json(StatusCode::OK, &etat.moteurs.dictee.transcrire(wav).await?))
}

/// Les mots pendant qu'on parle : le son de la fenêtre (`sound`) et la suite du passage d'avant (`next`). Rien n'en est
/// gardé ; la page qui ferme la demande arrête le passage.
async fn dictee_apercu(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    if application_occupee(&etat) {
        return Err(Probleme::new(Code::ApplicationOccupee).into());
    }
    let mut corps = corps::objet(&entetes, corps, dictee::direct::CORPS_MAX).await?;
    let suite = corps
        .remove("next")
        .and_then(|suite| serde_json::from_value(suite).ok())
        .unwrap_or_default();
    let son = corps.get("sound").and_then(Value::as_str).unwrap_or_default();
    Ok(json(StatusCode::OK, &etat.moteurs.dictee.apercu(son, suite).await?))
}

async fn dictee_telecharger(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    corps::objet(&entetes, corps, corps::LIMITE).await?;
    super::dossier_modeles::exiger(&etat, &etat.moteurs.dictee.dossier()).await?;
    Ok(json(StatusCode::ACCEPTED, &etat.moteurs.dictee.telecharger()?))
}

async fn dictee_annuler(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    corps::objet(&entetes, corps, corps::LIMITE).await?;
    etat.moteurs.dictee.annuler();
    Ok(json(StatusCode::OK, &etat.moteurs.dictee.etat()))
}

async fn dictee_retirer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    corps::objet(&entetes, corps, corps::LIMITE).await?;
    Ok(json(StatusCode::OK, &etat.moteurs.dictee.retirer().await?))
}

async fn dictee_reglages(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let corps = Value::Object(corps::objet(&entetes, corps, corps::LIMITE).await?);
    let suivants = etat.moteurs.dictee.suivants(&corps);
    reglages::ecrire(&etat.base, Cle::Dictee, &suivants.en_json()).await?;
    Ok(json(StatusCode::OK, &etat.moteurs.dictee.appliquer(suivants)))
}

async fn dictee_chauffer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    corps::objet(&entetes, corps, corps::LIMITE).await?;
    drop(etat.moteurs.dictee.chauffer());
    Ok(json(StatusCode::ACCEPTED, &json!({})))
}

// La voix.

async fn voix_etat(State(etat): State<Etat>) -> Resultat {
    let mut vue = match etat.moteurs.voix.etat() {
        Value::Object(objet) => objet,
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) => Map::new(),
    };
    vue.insert("samples".into(), json!(etat.moteurs.voix.enregistrements()));
    Ok(json(StatusCode::OK, &Value::Object(vue)))
}

fn son_reponse(octets: Vec<u8>, type_mime: &'static str, secondes: Option<f64>) -> Response {
    let mut reponse = Response::new(Body::from(octets));
    reponse
        .headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static(type_mime));
    if let Some(secondes) = secondes
        && let Ok(valeur) = HeaderValue::from_str(&nombre_js(secondes))
    {
        reponse.headers_mut().insert("x-voice-seconds", valeur);
    }
    reponse
}

/// Un nombre comme `String(n)` l'écrit.
fn nombre_js(nombre: f64) -> String {
    if nombre.fract() == 0.0 && nombre.abs() < 1e15 {
        format!("{}", nombre as i64)
    } else {
        format!("{nombre}")
    }
}

async fn voix_ecouter(State(etat): State<Etat>, Chemin(echantillon): Chemin<String>) -> Resultat {
    // Comme avant : seul un identifiant de 36 signes est une route de la voix.
    if echantillon.len() != 36 || !echantillon.bytes().all(|o| o.is_ascii_hexdigit() || o == b'-') {
        return Err(Probleme::new(Code::RouteIntrouvable).into());
    }
    let (octets, type_mime) = etat.moteurs.voix.son_enregistre(&echantillon)?;
    Ok(son_reponse(octets, type_mime, None))
}

async fn voix_enregistrement(
    State(etat): State<Etat>,
    Query(question): Query<std::collections::HashMap<String, String>>,
    entetes: HeaderMap,
    corps: Body,
) -> Resultat {
    if application_occupee(&etat) {
        return Err(Probleme::new(Code::ApplicationOccupee).into());
    }
    let lus = octets(
        &entetes,
        corps,
        voix::OCTETS_ENREGISTREMENT,
        Probleme::new(Code::VoixEnregistrementLourd),
    )
    .await?;
    let nom = question.get("name").map_or("", String::as_str);
    let accord = question.get("consent").map(String::as_str) == Some("1");
    Ok(json(
        StatusCode::CREATED,
        &etat.moteurs.voix.ajouter(&lus, nom, accord)?,
    ))
}

/// Le projet qu'une demande nomme ; « Conversations » quand elle n'en nomme aucun ou un invalide.
fn projet_nomme(valeur: Option<&str>) -> String {
    let donne = valeur.filter(|valeur| !valeur.is_empty()).unwrap_or(projets::INBOX);
    projets::verifier_id(Some(&json!(donne))).unwrap_or_else(|_| projets::INBOX.to_string())
}

/// Garde un son comme une prise de la conversation (les Archives de son projet).
pub(crate) async fn garder(etat: &Etat, fiche: Value) -> Result<Map<String, Value>, Probleme> {
    let ecrite = axolithe_store::preferences::garde_l_historique(&axolithe_store::preferences::relire(
        reglages::lire(&etat.base, Cle::Preferences).await?.as_ref(),
    ));
    let session = etat.session.clone();
    let essai = fiche.clone();
    let mise = etat
        .base
        .faire(move |connexion| prises::mettre(connexion, &session, &essai, ecrite))
        .await;
    match mise {
        Ok(creation) => Ok(creation),
        // Le disque refuse l'historique : la prise reste pour la session.
        Err(probleme) if !ecrite => Err(probleme),
        Err(_) => {
            let session = etat.session.clone();
            etat.base
                .faire(move |connexion| prises::mettre(connexion, &session, &fiche, false))
                .await
        }
    }
}

/// Écrit un son neuf dans le dossier des sons, sous un nom de création.
fn ecrire_son(sorties: &Path, modele: &str, octets: &[u8]) -> Result<String, Probleme> {
    let dossier = sorties.join("son");
    std::fs::create_dir_all(&dossier).map_err(Probleme::interne)?;
    let nom = format!("{}.wav", axolithe_store::medias::nom_de_creation(modele));
    use std::io::Write;
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(dossier.join(&nom))
        .and_then(|mut fichier| fichier.write_all(octets))
        .map_err(Probleme::interne)?;
    Ok(nom)
}

/// Un WAV de l'ordinateur posé dans la case « Réplique » du Studio : une prise de son de sa conversation. Rien n'y
/// dit une voix de synthèse : c'est le fichier de l'utilisateur, nommé « Son importé ».
async fn voix_importer(
    State(etat): State<Etat>,
    Query(question): Query<std::collections::HashMap<String, String>>,
    entetes: HeaderMap,
    corps: Body,
) -> Resultat {
    if application_occupee(&etat) {
        return Err(Probleme::new(Code::ApplicationOccupee).into());
    }
    let conversation = question.get("conversationId").cloned().unwrap_or_default();
    if !voix::identifiant_valide(&conversation) {
        return Err(Probleme::new(Code::VoixSonConversationInvalide).into());
    }
    let lus = octets(&entetes, corps, voix::OCTETS_IMPORT, Probleme::new(Code::VoixSonLourd)).await?;
    if question.contains_key("project") {
        etat.session.nommer_projet(
            &conversation,
            &projet_nomme(question.get("project").map(String::as_str)),
        );
    }
    let (genre, secondes) = axolithe_engines::son::son(&lus)?;
    if genre != axolithe_engines::son::Genre::Wav {
        return Err(Probleme::new(Code::VoixRepliqueWav).into());
    }
    if secondes <= 0.0 {
        return Err(Probleme::new(Code::VoixSonVide).into());
    }
    let sorties = etat.dossiers.sorties.clone();
    let nom = tokio::task::spawn_blocking(move || ecrire_son(&sorties, "son importé", &lus))
        .await
        .map_err(Probleme::interne)??;
    let donne: String = question
        .get("name")
        .map(|nom| {
            let sans = if nom.to_ascii_lowercase().ends_with(".wav") {
                &nom[..nom.len() - 4]
            } else {
                nom.as_str()
            };
            reduit(sans, 120)
        })
        .unwrap_or_default();
    let fiche = json!({
        "mediaType": "audio",
        "provider": "native",
        "id": uuid::Uuid::new_v4().to_string(),
        "conversationId": conversation,
        "workflowId": "import-son",
        "workflowName": "Son importé",
        "prompt": if donne.is_empty() { "Son importé".to_string() } else { donne },
        "parameters": { "imported": true, "seconds": (secondes * 100.0).round() / 100.0 },
        "createdAt": axolithe_store::instants::maintenant(),
        "outputs": [{ "source": { "filename": nom, "subfolder": "son", "type": "output" } }],
    });
    Ok(json(
        StatusCode::CREATED,
        &json!({ "record": garder(&etat, fiche).await? }),
    ))
}

/// Les espaces réduits à un seul, au plus `longueur` unités UTF-16.
fn reduit(texte: &str, longueur: usize) -> String {
    let net = texte.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut compte = 0;
    net.chars()
        .take_while(|caractere| {
            compte += caractere.len_utf16();
            compte <= longueur
        })
        .collect()
}

/// Une réplique dite : gardée comme une prise (par défaut), ou le WAV seul (`keep: false`, « Écouter »).
async fn voix_dire(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let demande = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let garde = demande.get("keep") != Some(&Value::Bool(false));
    let conversation = demande
        .get("conversationId")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    if garde {
        if !voix::identifiant_valide(&conversation) {
            return Err(Probleme::new(Code::VoixConversationInvalide).into());
        }
        if let Some(projet) = demande.get("project") {
            etat.session
                .nommer_projet(&conversation, &projet_nomme(projet.as_str()));
        }
    }
    let mut choisie = demande.get("voice").and_then(voix::choisie);
    let mut personnage = demande
        .get("character")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    // Dite par un personnage de la Distribution : la voix de sa fiche, et son nom.
    if let Some(membre) = demande.get("member") {
        let trouve = match (demande.get("project").and_then(Value::as_str), membre.as_str()) {
            (Some(projet), Some(id)) => {
                let lus = axolithe_store::distribution::lire(&etat.base, &projet_nomme(Some(projet))).await?;
                lus["members"]
                    .as_array()
                    .and_then(|membres| membres.iter().find(|membre| membre["id"] == id).cloned())
            }
            (Some(_) | None, _) => None,
        };
        let Some(trouve) = trouve else {
            return Err(Probleme::new(Code::VoixPersonnageParti).into());
        };
        let nom = trouve["name"].as_str().unwrap_or_default().to_string();
        choisie = trouve.get("voice").and_then(voix::choisie).or(choisie);
        if choisie.is_none() {
            return Err(Probleme::new(Code::VoixPersonnageSansVoix).avec("nom", nom).into());
        }
        personnage = nom;
    }
    // Une voix du modèle parle sa langue, sauf si la page en demande une ; un enregistrement, le français.
    let langue = match demande.get("language") {
        Some(Value::String(langue)) => langue.clone(),
        Some(_) | None => voix::langue_de(choisie.as_ref()),
    };
    let texte = demande.get("text").and_then(Value::as_str).unwrap_or_default();
    let dite = etat
        .moteurs
        .voix
        .dire(texte, &langue, demande.get("seed"), choisie.as_ref())
        .await?;
    if !garde {
        return Ok(son_reponse(dite.octets, "audio/wav", Some(dite.secondes)));
    }
    let modele = etat.moteurs.voix.modele();
    let sorties = etat.dossiers.sorties.clone();
    let octets = dite.octets.clone();
    let nom = tokio::task::spawn_blocking(move || ecrire_son(&sorties, modele.nom, &octets))
        .await
        .map_err(Probleme::interne)??;
    let mut parametres = Map::new();
    // Ce que le fichier dit de lui où qu'il aille : une voix de synthèse, et par quoi.
    parametres.insert(
        "synthetic_voice".into(),
        json!(format!(
            "Voix de synthèse faite par {} ({}) avec Axolithe.",
            modele.nom, modele.auteur
        )),
    );
    parametres.insert("voice_model".into(), json!(modele.id));
    parametres.insert("voice".into(), dite.fiche.clone());
    let personnage = coupe(&personnage, 80);
    if !personnage.is_empty() {
        parametres.insert("character".into(), json!(personnage));
    }
    parametres.insert("language".into(), json!(dite.langue));
    parametres.insert("seed".into(), json!(dite.graine));
    if !dite.tiree {
        parametres.insert("seed_given".into(), json!(true));
    }
    parametres.insert("seconds".into(), json!(dite.secondes));
    parametres.insert("generation_time".into(), dite.temps.clone());
    let dit = texte.split_whitespace().collect::<Vec<_>>().join(" ");
    let fiche = json!({
        "mediaType": "audio",
        "provider": "native",
        "id": uuid::Uuid::new_v4().to_string(),
        "conversationId": conversation,
        "workflowId": format!("voice-{}", modele.id),
        "workflowName": format!("Voix · {}", modele.nom),
        "prompt": dit,
        "parameters": parametres,
        "createdAt": axolithe_store::instants::maintenant(),
        "outputs": [{ "source": { "filename": nom, "subfolder": "son", "type": "output" } }],
    });
    let rangee = garder(&etat, fiche).await?;
    estampiller(&etat, &rangee).await;
    Ok(json(StatusCode::OK, &json!({ "record": rangee })))
}

/// Le texte coupé sans toucher ses espaces (`trim().slice(0, n)`).
fn coupe(texte: &str, longueur: usize) -> String {
    let mut compte = 0;
    texte
        .trim()
        .chars()
        .take_while(|caractere| {
            compte += caractere.len_utf16();
            compte <= longueur
        })
        .collect()
}

async fn voix_telecharger(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    corps::objet(&entetes, corps, corps::LIMITE).await?;
    super::dossier_modeles::exiger(&etat, &etat.moteurs.voix.dossier()).await?;
    Ok(json(StatusCode::ACCEPTED, &etat.moteurs.voix.telecharger()))
}

async fn voix_annuler(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    corps::objet(&entetes, corps, corps::LIMITE).await?;
    etat.moteurs.voix.annuler();
    Ok(json(StatusCode::OK, &etat.moteurs.voix.etat()))
}

async fn voix_reglages(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let corps = Value::Object(corps::objet(&entetes, corps, corps::LIMITE).await?);
    let suivants = etat.moteurs.voix.suivants(&corps);
    reglages::ecrire(&etat.base, Cle::Voix, &suivants.en_json()).await?;
    Ok(json(StatusCode::OK, &etat.moteurs.voix.appliquer(suivants).await))
}

/// Le dossier des modèles relu (celui des réglages de la génération), pour la dictée et la voix.
pub async fn relire_le_dossier_des_modeles(etat: &Etat) {
    match crate::routes::machine::dossier_des_modeles(etat).await {
        Ok(dossier) => *etat.moteurs.modeles.write().unwrap_or_else(PoisonError::into_inner) = dossier,
        Err(probleme) => tracing::warn!("dossier des modèles : {probleme}"),
    }
}

/// Au lancement : les réglages de la dictée et de la voix relus, le dossier des modèles lu, et l'état redit sur
/// le fil à chaque changement d'un moteur.
pub async fn au_lancement(etat: &Etat) {
    match reglages::lire(&etat.base, Cle::Dictee).await {
        Ok(lus) => etat.moteurs.dictee.charger(lus.as_ref()),
        Err(probleme) => tracing::warn!("réglages de la dictée : {probleme}"),
    }
    match reglages::lire(&etat.base, Cle::Voix).await {
        Ok(lus) => etat.moteurs.voix.charger(lus.as_ref()),
        Err(probleme) => tracing::warn!("réglages de la voix : {probleme}"),
    }
    relire_le_dossier_des_modeles(etat).await;
    if let Err(probleme) = super::modeles::sortie_d_origine(etat).await {
        tracing::warn!("sortie maximale d'origine : {probleme}");
    }
    tokio::spawn(lire_les_debuts(etat.clone()));
    let lui = etat.clone();
    tokio::spawn(async move {
        let mut avant = lui.moteurs.chat.etat_seul();
        loop {
            tokio::select! {
                () = lui.moteurs.change.notified() => {}
                () = lui.arret.annulee() => return,
            }
            crate::routes::systeme::dire_statut(&lui);
            // Ouvert ou fermé : la carte où la prochaine création se fera n'est plus la même (deux cartes ou plus).
            let chat = lui.moteurs.chat.etat_seul();
            if chat != avant && chat == EtatModele::Ready {
                lui.a_retenir.sonner();
            }
            if chat != avant && matches!(chat, EtatModele::Ready | EtatModele::Stopped) {
                let cartes = lui.moteurs.cartes.clone();
                tokio::spawn(async move { cartes.suivre_le_chat().await });
            }
            avant = chat;
            // Au plus dix fois par seconde : un chargement dit sa progression chaque seconde, un journal bavard plus.
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    });
}

/// Ce que toutes les conversations lisent d'abord, lu d'avance par le modèle de cet ordinateur (`llama/debut.rs`) quand
/// personne ne lui demande rien, à la place où ira la prochaine conversation ; dès que quelqu'un arrive, la suite attend. Plus
/// de place vide : ce sera à sa prochaine ouverture.
async fn lire_les_debuts(etat: Etat) {
    let chat = &etat.moteurs.chat;
    // `demandes` : combien lui sont faites en ce moment.
    let tant_que = async |encore: fn(usize) -> bool| {
        while encore(etat.file.combien(Lieu::ModeleChat)) {
            tokio::time::sleep(REGARD).await;
        }
    };
    let lire = async || {
        chat.debut_voulu().await;
        while etat.distants.modele.connexion().is_none() {
            tant_que(|demandes| demandes > 0).await;
            let lieux = [(Lieu::ModeleChat, Acces::Neuve(chat.places()))];
            let demande = Demande::new(Genre::Debut, &lieux, true).de_rang(Rang::Fond);
            let Ok(place) = etat.file.prendre(demande, Politique::SiLibre).await else {
                return;
            };
            tokio::select! {
                () = chat.lire_le_debut(place.case().numero) => return,
                () = place.annulation().annulee() => {}
                () = tant_que(|demandes| demandes == 1) => {}
            }
        }
    };
    loop {
        tokio::select! {
            () = lire() => {}
            () = etat.arret.annulee() => return,
        }
    }
}

/// `POST /api/settings` : les réglages qui s'enregistrent d'eux-mêmes, une partie à la fois. Une partie que la page
/// n'envoie pas reste comme elle est gardée : le modèle de chat (`config`), la génération (`generation` : son moteur
/// arrêté ou démarré s'il le faut), les consignes globales (`instructions`), la mémoire et le calcul de chaque LLM
/// (`llms` : id → valeurs ; celles du LLM en usage vont aussi dans `config`, que son moteur lit).
async fn reglages_de_tout(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let demande = corps::objet(&entetes, corps, corps::LIMITE).await?;
    if occupe(
        &etat,
        &[Genre::ChoixFichier, Genre::Creation, Genre::ChargementModeleChat],
    ) || reponse_en_cours(&etat)
    {
        return Err(Probleme::new(Code::OperationEnCours).into());
    }
    let avant = config(&etat).await?;
    let mut suivante = match demande.get("config") {
        None => avant.clone(),
        Some(donnee) => reglages_llm::normaliser_depuis(&reglages_llm::completer(donnee, &avant), &avant)?,
    };
    let generation = match demande.get("generation") {
        Some(envoyee) => {
            let envoyee = super::catalogue::avec_ce_qui_est_garde(&etat, envoyee).await?;
            Some(axolithe_create::reglages::verifier(&envoyee)?)
        }
        None => None,
    };
    let consignes_avant = reglages::lire(&etat.base, Cle::Consignes)
        .await?
        .and_then(|v| v.as_str().map(str::to_string))
        .unwrap_or_default();
    let consignes = match demande.get("instructions") {
        None => consignes_avant.clone(),
        donnee => axolithe_store::conversations::consignes(donnee)?,
    };
    let llms = valeurs_des_llm(demande.get("llms"))?;
    let actif = if suivante.model_path.is_empty() {
        String::new()
    } else {
        axolithe_models::bibliotheque::identifiant(&suivante.model_path, &suivante.projector_path)
    };
    let mut llms = llms;
    if let Some(Value::Object(siennes)) = llms.get(&actif) {
        let mut fusion = match suivante.en_json() {
            Value::Object(objet) => objet,
            Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) => Map::new(),
        };
        fusion.extend(siennes.clone());
        suivante = reglages_llm::normaliser(&Value::Object(fusion))?;
    }
    if !actif.is_empty() {
        llms.insert(actif, memoire_reglee(&suivante));
    }
    let change = suivante != avant;
    let chat = &etat.moteurs.chat;
    // Sa température se règle aussi pendant qu'il est ouvert : elle part avec sa réponse suivante.
    if suivante.a_l_arret() != avant.a_l_arret()
        && (chat.tourne() || matches!(chat.etat_seul(), EtatModele::Loading | EtatModele::Stopping))
    {
        return Err(Probleme::new(Code::MoteurArreterAvantReglages).into());
    }
    if let Some(generation) = &generation
        && occupe(&etat, &[Genre::ExportBobine])
    {
        let reglages_moteur = etat.moteur_python.reglages_actuels();
        let python = generation
            .get("pythonPath")
            .and_then(Value::as_str)
            .filter(|c| !c.is_empty())
            .map(PathBuf::from);
        let eteinte = generation.get("enabled") == Some(&Value::Bool(false));
        if python != reglages_moteur.python || (reglages_moteur.active && eteinte) {
            return Err(Probleme::new(Code::BobineExporte).into());
        }
    }
    let _place = etat
        .file
        .prendre(
            Demande::new(Genre::ChargementModeleChat, &[(Lieu::ModeleChat, Acces::Seul)], false),
            Politique::SiLibre,
        )
        .await
        .map_err(|refus| refus_du_modele(refus, Code::OperationEnCours))?;
    if let Err(probleme) = super::modeles::retenir_les_llm(&etat, &Value::Object(llms), &avant.en_json()).await
        && demande
            .get("llms")
            .and_then(Value::as_object)
            .is_some_and(|donnees| !donnees.is_empty())
    {
        return Err(probleme.into());
    }
    if change {
        reglages::ecrire(&etat.base, Cle::Config, &suivante.en_json()).await?;
    }
    if let Some(generation) = generation {
        super::catalogue::garder_les_reglages(&etat, &Value::Object(generation)).await?;
    }
    if consignes != consignes_avant {
        reglages::ecrire(&etat.base, Cle::Consignes, &json!(consignes)).await?;
    }
    let generation = super::catalogue::config(reglages::lire(&etat.base, Cle::Generation).await?.as_ref());
    let workflows = super::catalogue::liste_actuelle(&etat).await?;
    Ok(json(
        StatusCode::OK,
        &json!({
            "config": suivante.en_json(),
            "instructions": consignes,
            "generation": generation,
            "runner": serde_json::to_value(etat.moteur_python.etat()).unwrap_or(Value::Null),
            "workflows": workflows,
        }),
    ))
}

/// Les valeurs données pour plusieurs LLM (`llmSettings`) : chacune vérifiée ; rien quand il n'y en a pas.
fn valeurs_des_llm(donnees: Option<&Value>) -> Result<Map<String, Value>, Probleme> {
    let donnees = match donnees {
        None | Some(Value::Null) => return Ok(Map::new()),
        Some(Value::Object(donnees)) if donnees.len() <= 1000 => donnees,
        Some(_) => return Err(Probleme::new(Code::ReglagesDesLlmInvalides)),
    };
    let mut verifiees = Map::new();
    for (id, valeurs) in donnees {
        let valide = id.len() == 64 && id.bytes().all(|o| o.is_ascii_digit() || (b'a'..=b'f').contains(&o));
        if !valide {
            return Err(Probleme::new(Code::IdentifiantModeleInvalide));
        }
        let memoire = axolithe_models::bibliotheque::valeurs_memoire(valeurs, reglages_du_llm::Options::default())?;
        let mut verifiee = json!(memoire);
        // « Automatique » se dit ; un réglage que la page n'envoie pas garde sa valeur d'avant.
        for (cle, valeur) in memoire.options.explicites() {
            if valeurs.get(&cle).is_some_and(|donnee| !donnee.is_null()) {
                verifiee[cle] = valeur;
            }
        }
        verifiees.insert(id.clone(), verifiee);
    }
    Ok(verifiees)
}

/// La fiche d'une réplique écrite dans son WAV (`stamp`) : ce que le fichier dit de lui où qu'il aille. Ratée, la
/// prise reste, et le journal le dit.
pub(crate) async fn estampiller(etat: &Etat, rangee: &Map<String, Value>) {
    let sorties = etat.dossiers.sorties.clone();
    let fiche = Value::Object(rangee.clone());
    let _ = tokio::task::spawn_blocking(move || {
        axolithe_media::fiche::ecrire_creation(&fiche, axolithe_core::VERSION, |rang| {
            let source = fiche
                .get("outputs")
                .and_then(|s| s.get(rang))
                .and_then(|s| s.get("source"))
                .and_then(axolithe_store::medias::Source::depuis)?;
            axolithe_store::medias::fichier_genere(&sorties, &source)
                .ok()
                .map(|(chemin, _)| chemin)
        })
    })
    .await;
}
