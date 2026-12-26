//! Le moteur Python des créations, piloté (lib/generation-worker.mjs) : le lancer, attendre qu'il soit prêt, lui
//! passer les demandes une à une, suivre leur progression, les arrêter, le relancer, le fermer.
//!
//! Le moteur répond aux demandes l'une après l'autre (runner/protocol.py : il lit une ligne, la fait jusqu'au bout,
//! répond, lit la suivante). Elles lui sont donc écrites une à la fois : celles d'après attendent ici, d'où l'une
//! peut être retirée sans arrêter le moteur, et le délai de chacune court du moment où elle lui est écrite. Écrites
//! d'un coup, une libération de 60 s envoyée derrière un film de deux minutes expirait dans le tuyau, et le moteur
//! était arrêté pour elle, le film perdu avec.
//!
//! Une création en cours ne s'interrompt qu'en arrêtant le moteur : il est arrêté (avec tout ce qu'il a lancé,
//! `axolithe-machine::processus`), sa réponse « Génération arrêtée. » ne part qu'une fois le processus mort, donc la
//! carte rendue, et un moteur neuf est lancé aussitôt ; ce qui attendait derrière lui est demandé au neuf.
//!
//! Tout passe par une seule tâche (le pilote), qui reçoit les ordres et les événements des processus dans l'ordre :
//! aucun verrou à tenir, aucun ordre d'arrivée à deviner.

use std::collections::{HashMap, VecDeque};
use std::ffi::{OsStr, OsString};
use std::path::PathBuf;
use std::process::ExitStatus;
use std::sync::Arc;
use std::time::Duration;

use axolithe_core::{Annulation, Code, Probleme};
use axolithe_machine::processus::{self, Commande, Enfant};
use serde_json::{Map, Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::{broadcast, mpsc, oneshot, watch};
use tokio::task::AbortHandle;

use super::etat::{EtatMoteur, EtatMoteurCreation};
use super::protocole::{self, AMORCE, BIBLIOTHEQUES_EN_ECHEC, Contenu, LecteurLignes, Ligne, Methode};

/// La sortie d'erreur gardée du moteur (ses derniers caractères), et la part dite quand il s'arrête.
const ERREURS_GARDEES: usize = 8000;
const ERREURS_DITES: usize = 1500;

/// Comment lancer le moteur avec un Python donné. Par défaut : `python -s -u -c <amorce> <racine> --config <fichier>`
/// (`commande_par_defaut`) ; les essais en donnent une autre.
pub type FaconCommande = Arc<dyn Fn(&OsStr, &Demarrage) -> Commande + Send + Sync>;

/// Ce que le moteur reçoit pour démarrer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Demarrage {
    /// Le Python à lancer ; rien : `ATELIER_PYTHON`, puis `python` et `python3`.
    pub python: Option<PathBuf>,
    /// Le fichier des réglages du moteur (`runner-config.json`).
    pub configuration: PathBuf,
    /// Les variables d'environnement en plus de celles du serveur (l'environnement privé, la carte choisie).
    pub variables: Vec<(OsString, OsString)>,
    /// La carte que le moteur voit, gardée avec ce qu'il a reçu (rien : celle que CUDA lui montre).
    pub carte: Option<String>,
}

#[derive(Clone)]
pub struct Options {
    /// Le dossier qui tient `runner/`.
    pub racine: PathBuf,
    /// Le temps laissé au moteur pour dire `ready`.
    pub poignee: Duration,
    /// Le temps laissé au moteur pour s'arrêter de lui-même avant d'être tué.
    pub arret: Duration,
    pub commande: Option<FaconCommande>,
}

impl Options {
    pub fn new(racine: PathBuf) -> Self {
        Options {
            racine,
            poignee: Duration::from_secs(60),
            arret: Duration::from_secs(3),
            commande: None,
        }
    }
}

/// La commande du vrai moteur.
pub fn commande_par_defaut(racine: &std::path::Path, python: &OsStr, demarrage: &Demarrage) -> Commande {
    let mut commande = Commande::new(python)
        .arguments(["-s", "-u", "-c", AMORCE])
        .argument(racine)
        .argument("--config")
        .argument(&demarrage.configuration)
        .dossier(racine)
        .avec_entree();
    for (nom, valeur) in &demarrage.variables {
        commande = commande.variable(nom, valeur);
    }
    commande
        .variable("HF_HUB_OFFLINE", "1")
        .variable("TRANSFORMERS_OFFLINE", "1")
        .variable("PYTHONIOENCODING", "utf-8")
        .variable("PYTHONNOUSERSITE", "1")
}

/// Ce qu'une demande reçoit en plus de sa méthode et de ses paramètres.
#[derive(Default)]
pub struct OptionsDemande {
    /// Arrêtée par l'utilisateur : retirée de la file si elle attend, le moteur relancé si elle tourne.
    pub annulation: Option<Annulation>,
    /// Où envoyer ce que le moteur dit en chemin (`progress`).
    pub progression: Option<mpsc::UnboundedSender<Value>>,
    /// Son délai, compté du moment où le moteur l'a (rien : celui de sa méthode).
    pub delai: Option<Duration>,
}

/// Ce que le pilote montre à chaque changement.
#[derive(Debug, Clone, PartialEq)]
pub struct Instantane {
    pub etat: EtatMoteurCreation,
    /// Prêt et ne fait rien : une courte demande a sa réponse aussitôt.
    pub inactif: bool,
    /// La carte du moteur qui tourne, s'il en a reçu une.
    pub carte: Option<String>,
}

/// Le moteur des créations, vu d'ici. Se clone : toutes les copies pilotent le même moteur.
#[derive(Clone)]
pub struct Moteur {
    ordres: mpsc::UnboundedSender<Ordre>,
    instantane: watch::Receiver<Instantane>,
    bibliotheques: broadcast::Sender<String>,
}

impl Moteur {
    /// Le moteur, arrêté ; son pilote tourne dans le runtime de tokio courant.
    pub fn new(options: Options) -> Self {
        let (ordres, reception) = mpsc::unbounded_channel();
        let (envoi_instantane, instantane) = watch::channel(Instantane {
            etat: EtatMoteurCreation::arrete(),
            inactif: false,
            carte: None,
        });
        let (bibliotheques, _) = broadcast::channel(16);
        let pilote = Pilote {
            options,
            ordres: ordres.downgrade(),
            instantane: envoi_instantane,
            bibliotheques: bibliotheques.clone(),
            envois: Arc::default(),
            etat: EtatMoteur::Stopped,
            erreur: String::new(),
            capacites: Map::new(),
            fermeture: false,
            reprise: false,
            config: None,
            processus: None,
            generation: 0,
            demandes: HashMap::new(),
            attente: VecDeque::new(),
            envoyee: None,
            demarrage: None,
            relances: Vec::new(),
            fermetures: Vec::new(),
            differes: Vec::new(),
        };
        tokio::spawn(pilote.conduire(reception));
        Moteur {
            ordres,
            instantane,
            bibliotheques,
        }
    }

    pub fn etat(&self) -> EtatMoteurCreation {
        self.instantane.borrow().etat.clone()
    }

    pub fn instantane(&self) -> Instantane {
        self.instantane.borrow().clone()
    }

    /// Suit les changements (pour dire l'état à la page, ou attendre qu'il soit prêt).
    pub fn suivre(&self) -> watch::Receiver<Instantane> {
        self.instantane.clone()
    }

    /// Les mots du moteur quand il n'a pas pu importer une de ses bibliothèques, au démarrage ou pour une demande.
    pub fn bibliotheques(&self) -> broadcast::Receiver<String> {
        self.bibliotheques.subscribe()
    }

    fn envoyer(&self, ordre: Ordre) -> Result<(), Probleme> {
        self.ordres.send(ordre).map_err(|_| Probleme::new(Code::PythonFerme))
    }

    /// Démarre le moteur (rien s'il est prêt ; attend le démarrage en cours s'il y en a un).
    pub async fn demarrer(&self, demarrage: Demarrage) -> Result<EtatMoteurCreation, Probleme> {
        let (reponse, recue) = oneshot::channel();
        self.envoyer(Ordre::Demarrer(demarrage, reponse))?;
        recue.await.unwrap_or_else(|_| Err(Probleme::new(Code::PythonFerme)))
    }

    /// Une demande au moteur : sa réponse (`result`), ou l'erreur dite.
    pub async fn demander(&self, methode: Methode, params: Value, options: OptionsDemande) -> Result<Value, Probleme> {
        if options.annulation.as_ref().is_some_and(Annulation::est_annulee) {
            return Err(Probleme::new(Code::OperationAnnulee));
        }
        let id = uuid::Uuid::new_v4().to_string();
        let (reponse, mut recue) = oneshot::channel();
        self.envoyer(Ordre::Demander {
            id: id.clone(),
            methode,
            params,
            delai: options.delai.unwrap_or_else(|| methode.delai()),
            progression: options.progression,
            reponse,
        })?;
        let ferme = || Err(Probleme::new(Code::PythonFerme));
        if let Some(annulation) = options.annulation {
            tokio::select! {
                recu = &mut recue => return recu.unwrap_or_else(|_| ferme()),
                () = annulation.annulee() => {
                    // La réponse vient quand même : retirée de la file, ou le moteur arrêté puis rendu.
                    self.envoyer(Ordre::Annuler(id))?;
                }
            }
        }
        recue.await.unwrap_or_else(|_| ferme())
    }

    /// La carte rendue ; avec `garder_au_dessus` (octets), la mémoire vive aussi, jusqu'à en laisser autant de libre.
    /// `delai` : le temps laissé au moteur une fois son tour venu (60 s sinon).
    pub async fn liberer(&self, garder_au_dessus: Option<u64>, delai: Option<Duration>) -> Result<Value, Probleme> {
        // Un moteur qui démarre n'a pas encore touché la carte.
        if self.instantane.borrow().etat.state != EtatMoteur::Ready {
            return Ok(json!({ "released": true, "allocatedGiB": 0 }));
        }
        let params = match garder_au_dessus.filter(|octets| *octets > 0) {
            Some(octets) => json!({ "keepAbove": octets }),
            None => json!({}),
        };
        let resultat = self
            .demander(
                Methode::Release,
                params,
                OptionsDemande {
                    delai,
                    ..OptionsDemande::default()
                },
            )
            .await?;
        if resultat.get("released") != Some(&Value::Bool(true)) {
            return Err(Probleme::new(Code::LiberationNonConfirmee));
        }
        Ok(resultat)
    }

    /// Les fichiers des modèles gardés en mémoire vive entre deux créations rendus, puis la carte.
    pub async fn decharger(&self) -> Result<Value, Probleme> {
        if self.instantane.borrow().etat.state != EtatMoteur::Ready {
            return Ok(json!({ "released": true, "allocatedGiB": 0, "freedRamGiB": 0 }));
        }
        let resultat = self
            .demander(Methode::Unload, json!({}), OptionsDemande::default())
            .await?;
        if resultat.get("released") != Some(&Value::Bool(true)) {
            return Err(Probleme::new(Code::DechargementNonConfirme));
        }
        Ok(resultat)
    }

    /// Le ferme : `shutdown` s'il ne fait rien, sinon arrêté ; tout ce qui attendait reçoit « fermé ».
    pub async fn fermer(&self) {
        let (reponse, recue) = oneshot::channel();
        if self.ordres.send(Ordre::Fermer(reponse)).is_ok() {
            let _ = recue.await;
        }
    }
}

type Reponse<T> = oneshot::Sender<Result<T, Probleme>>;

/// Les réponses d'un ordre, envoyées une fois l'état montré : qui reçoit sa réponse lit un état à jour.
type Envois = Arc<std::sync::Mutex<Vec<Box<dyn FnOnce() + Send>>>>;

fn differer(envois: &Envois, envoi: impl FnOnce() + Send + 'static) {
    envois
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .push(Box::new(envoi));
}

enum Ordre {
    Demarrer(Demarrage, Reponse<EtatMoteurCreation>),
    Demander {
        id: String,
        methode: Methode,
        params: Value,
        delai: Duration,
        progression: Option<mpsc::UnboundedSender<Value>>,
        reponse: Reponse<Value>,
    },
    Annuler(String),
    Fermer(oneshot::Sender<()>),
    // Ce que les tâches d'un processus disent au pilote, avec le numéro de ce processus.
    Lue(u64, Lue),
    Fin(u64, String),
    EcritureRatee(u64, String, String),
    Delai(String),
    PoigneeExpiree(u64),
}

enum Lue {
    Ligne(String),
    TropLongue,
}

/// Comment arrêter un processus.
#[derive(Debug, Clone, Copy)]
enum Arret {
    /// Il a reçu `shutdown` : on lui laisse ce temps avant de le tuer.
    Doux(Duration),
    /// Tout de suite (Windows), ou `SIGTERM` puis la force après ce temps (Linux, Mac).
    Ferme(Duration),
}

struct Processus {
    generation: u64,
    /// Son entrée : lâchée, elle est fermée.
    ecrivain: Option<mpsc::UnboundedSender<(String, String)>>,
    arret: Option<oneshot::Sender<Arret>>,
    pret: bool,
    poignee: Option<AbortHandle>,
}

struct Demande {
    methode: Methode,
    params: Value,
    delai: Duration,
    progression: Option<mpsc::UnboundedSender<Value>>,
    reponse: Option<Reponse<Value>>,
    minuteur: Option<AbortHandle>,
    envois: Envois,
}

impl Demande {
    fn repondre(&mut self, resultat: Result<Value, Probleme>) {
        if let Some(minuteur) = self.minuteur.take() {
            minuteur.abort();
        }
        if let Some(reponse) = self.reponse.take() {
            // Celui qui attendait est peut-être parti.
            differer(&self.envois, move || {
                let _ = reponse.send(resultat);
            });
        }
    }
}

/// Un démarrage en cours : les Python à essayer encore, ceux qui attendent sa fin, l'échec du dernier essayé.
struct EnDemarrage {
    candidats: VecDeque<OsString>,
    attendent: Vec<Reponse<EtatMoteurCreation>>,
    echec: Option<Probleme>,
}

struct Pilote {
    options: Options,
    ordres: mpsc::WeakUnboundedSender<Ordre>,
    instantane: watch::Sender<Instantane>,
    bibliotheques: broadcast::Sender<String>,
    envois: Envois,
    etat: EtatMoteur,
    erreur: String,
    capacites: Map<String, Value>,
    /// Fermé (ou en train) : plus rien ne redémarre de lui-même.
    fermeture: bool,
    /// Arrêté exprès et en train de revenir.
    reprise: bool,
    config: Option<Demarrage>,
    processus: Option<Processus>,
    generation: u64,
    /// Les demandes en cours : celle écrite au moteur et celles qui attendent.
    demandes: HashMap<String, Demande>,
    attente: VecDeque<String>,
    envoyee: Option<String>,
    demarrage: Option<EnDemarrage>,
    /// Les demandes arrêtées (par l'utilisateur ou leur délai) : leur réponse part une fois le moteur mort.
    relances: Vec<(Demande, Probleme)>,
    fermetures: Vec<oneshot::Sender<()>>,
    /// Les démarrages demandés pendant un arrêt : faits après lui.
    differes: Vec<(Demarrage, Reponse<EtatMoteurCreation>)>,
}

impl Pilote {
    async fn conduire(mut self, mut reception: mpsc::UnboundedReceiver<Ordre>) {
        while let Some(ordre) = reception.recv().await {
            self.traiter(ordre).await;
            self.montrer();
            let envois = std::mem::take(&mut *self.envois.lock().unwrap_or_else(std::sync::PoisonError::into_inner));
            for envoi in envois {
                envoi();
            }
        }
    }

    fn occupe(&self) -> bool {
        self.demandes.values().any(|demande| demande.methode.longue())
    }

    fn montrer(&self) {
        let instantane = Instantane {
            etat: EtatMoteurCreation {
                state: self.etat,
                error: self.erreur.clone(),
                capabilities: self.capacites.clone(),
                busy: self.occupe(),
                recovering: self.reprise,
                progress: None,
            },
            inactif: self.etat == EtatMoteur::Ready && self.processus.is_some() && self.demandes.is_empty(),
            carte: match self.etat {
                EtatMoteur::Ready => self.config.as_ref().and_then(|config| config.carte.clone()),
                EtatMoteur::Stopped
                | EtatMoteur::Starting
                | EtatMoteur::Stopping
                | EtatMoteur::Unavailable
                | EtatMoteur::Installing => None,
            },
        };
        self.instantane.send_if_modified(|ancien| {
            let change = *ancien != instantane;
            *ancien = instantane;
            change
        });
    }

    fn arrete_en_cours(&self) -> bool {
        self.processus
            .as_ref()
            .is_some_and(|processus| processus.arret.is_none())
    }

    async fn traiter(&mut self, ordre: Ordre) {
        match ordre {
            Ordre::Demarrer(demarrage, reponse) => self.demarrer(demarrage, reponse).await,
            Ordre::Demander {
                id,
                methode,
                params,
                delai,
                progression,
                reponse,
            } => self.demander(id, methode, params, delai, progression, reponse),
            Ordre::Annuler(id) => self.arreter_demande(&id, Code::GenerationArretee).await,
            Ordre::Delai(id) => self.arreter_demande(&id, Code::PythonDelaiDepasse).await,
            Ordre::Fermer(reponse) => self.fermer(reponse).await,
            Ordre::Lue(generation, lue) if self.est_le_processus(generation) => self.lire(lue),
            Ordre::Fin(generation, fin) if self.est_le_processus(generation) => self.fin(fin).await,
            Ordre::EcritureRatee(generation, id, raison) if self.est_le_processus(generation) => {
                if let Some(mut demande) = self.demandes.remove(&id) {
                    demande.repondre(Err(Probleme::new(Code::PythonDit).avec("message", raison)));
                    self.fait(&id);
                }
            }
            Ordre::PoigneeExpiree(generation) if self.est_le_processus(generation) => {
                if self.processus.as_ref().is_some_and(|processus| !processus.pret) {
                    if let Some(demarrage) = &mut self.demarrage {
                        demarrage.echec = Some(Probleme::new(Code::PythonNeRepondPas));
                    }
                    self.terminer(Arret::Ferme(self.options.arret));
                }
            }
            // D'un processus qui n'est plus le courant : sans objet.
            Ordre::Lue(..) | Ordre::Fin(..) | Ordre::EcritureRatee(..) | Ordre::PoigneeExpiree(..) => {}
        }
    }

    fn est_le_processus(&self, generation: u64) -> bool {
        self.processus
            .as_ref()
            .is_some_and(|processus| processus.generation == generation)
    }

    fn instantane_etat(&self) -> EtatMoteurCreation {
        EtatMoteurCreation {
            state: self.etat,
            error: self.erreur.clone(),
            capabilities: self.capacites.clone(),
            busy: self.occupe(),
            recovering: self.reprise,
            progress: None,
        }
    }

    async fn demarrer(&mut self, demarrage: Demarrage, reponse: Reponse<EtatMoteurCreation>) {
        if !self.fermetures.is_empty() || self.arrete_en_cours() {
            self.differes.push((demarrage, reponse));
            return;
        }
        if self.etat == EtatMoteur::Ready {
            let etat = self.instantane_etat();
            differer(&self.envois, move || {
                let _ = reponse.send(Ok(etat));
            });
            return;
        }
        if let Some(en_cours) = &mut self.demarrage {
            en_cours.attendent.push(reponse);
            return;
        }
        self.fermeture = false;
        let candidats: VecDeque<OsString> = match &demarrage.python {
            Some(python) => VecDeque::from([python.clone().into_os_string()]),
            None => std::env::var_os("ATELIER_PYTHON")
                .into_iter()
                .chain(
                    if cfg!(windows) {
                        ["python", "python3"]
                    } else {
                        ["python3", "python"]
                    }
                    .map(OsString::from),
                )
                .collect(),
        };
        self.config = Some(demarrage);
        self.demarrage = Some(EnDemarrage {
            candidats,
            attendent: vec![reponse],
            echec: None,
        });
        self.candidat_suivant().await;
    }

    /// Lance le Python suivant ; aucun : le démarrage a échoué, avec l'échec du dernier.
    async fn candidat_suivant(&mut self) {
        loop {
            let Some(demarrage) = &mut self.demarrage else { return };
            let echec = demarrage.echec.take();
            let suivant = if self.fermeture {
                None
            } else {
                demarrage.candidats.pop_front()
            };
            let Some(python) = suivant else {
                let probleme = if self.fermeture {
                    self.etat = EtatMoteur::Stopped;
                    Probleme::new(Code::PythonFerme)
                } else {
                    self.etat = EtatMoteur::Unavailable;
                    echec.unwrap_or_else(|| Probleme::new(Code::PythonIntrouvable))
                };
                self.erreur = probleme.texte();
                self.echouer(&probleme, false);
                self.reprise = false;
                if let Some(demarrage) = self.demarrage.take() {
                    for reponse in demarrage.attendent {
                        let probleme = probleme.clone();
                        differer(&self.envois, move || {
                            let _ = reponse.send(Err(probleme));
                        });
                    }
                }
                return;
            };
            self.etat = EtatMoteur::Starting;
            self.erreur.clear();
            match self.lancer(&python).await {
                Ok(()) => return,
                Err(probleme) => {
                    self.echouer(&probleme, false);
                    if let Some(demarrage) = &mut self.demarrage {
                        demarrage.echec = Some(probleme);
                    }
                }
            }
        }
    }

    async fn lancer(&mut self, python: &OsStr) -> Result<(), Probleme> {
        let config = self.config.clone().ok_or_else(|| Probleme::new(Code::PythonFerme))?;
        let commande = match &self.options.commande {
            Some(faconner) => faconner(python, &config),
            None => commande_par_defaut(&self.options.racine, python, &config),
        };
        let mut enfant = processus::lancer(commande)
            .await
            .map_err(|erreur| Probleme::new(Code::PythonIndisponible).avec("raison", erreur))?;
        let ordres = self.ordres.upgrade().ok_or_else(|| Probleme::new(Code::PythonFerme))?;
        self.generation += 1;
        let generation = self.generation;
        let (ecrivain, lignes) = mpsc::unbounded_channel();
        if let Some(entree) = enfant.entree() {
            tokio::spawn(ecrire(generation, entree, lignes, ordres.clone()));
        }
        let (arret, arret_recu) = oneshot::channel();
        let delai = self.options.poignee;
        let poignee = {
            let ordres = ordres.clone();
            tokio::spawn(async move {
                tokio::time::sleep(delai).await;
                let _ = ordres.send(Ordre::PoigneeExpiree(generation));
            })
            .abort_handle()
        };
        tokio::spawn(suivre(generation, enfant, ordres, arret_recu));
        self.processus = Some(Processus {
            generation,
            ecrivain: Some(ecrivain),
            arret: Some(arret),
            pret: false,
            poignee: Some(poignee),
        });
        Ok(())
    }

    /// Arrête le processus courant (son entrée fermée d'abord) ; sa fin arrive par `Ordre::Fin`.
    fn terminer(&mut self, comment: Arret) {
        let Some(processus) = &mut self.processus else { return };
        let Some(arret) = processus.arret.take() else { return };
        processus.ecrivain = None;
        if let Some(poignee) = processus.poignee.take() {
            poignee.abort();
        }
        self.etat = EtatMoteur::Stopping;
        let _ = arret.send(comment);
    }

    /// Une faute du protocole : tout ce qui attendait reçoit `probleme`, le moteur est arrêté.
    fn faute(&mut self, probleme: Probleme) {
        let pret = self.processus.as_ref().is_some_and(|processus| processus.pret);
        if !pret && let Some(demarrage) = &mut self.demarrage {
            demarrage.echec = Some(probleme.clone());
        }
        self.echouer(&probleme, false);
        self.terminer(Arret::Ferme(self.options.arret));
    }

    fn lire(&mut self, lue: Lue) {
        let texte = match lue {
            Lue::TropLongue => return self.faute(Probleme::new(Code::PythonReponseTropLongue)),
            Lue::Ligne(texte) => texte,
        };
        let ligne = match protocole::lire(&texte) {
            Ok(Some(ligne)) => ligne,
            Ok(None) => return,
            Err(_) => return self.faute(Probleme::new(Code::PythonJsonInvalide)),
        };
        let pret = self.processus.as_ref().is_some_and(|processus| processus.pret);
        match ligne {
            Ligne::Pret(capacites) => {
                // Une seconde annonce, une autre version ou des capacités absentes : pas ce moteur-là.
                let (Ok(capacites), false) = (capacites, pret) else {
                    return self.faute(Probleme::new(Code::PythonProtocoleIncompatible));
                };
                self.pret(capacites);
            }
            Ligne::Bibliotheques(_) | Ligne::Demande { .. } | Ligne::Autre if !pret => {
                self.faute(Probleme::new(Code::PythonDemarrageNonConfirme));
            }
            Ligne::Bibliotheques(mots) => {
                let _ = self.bibliotheques.send(mots);
            }
            Ligne::Autre => {}
            Ligne::Demande { id, contenu } => self.repondre(&id, contenu),
        }
    }

    fn pret(&mut self, capacites: Map<String, Value>) {
        if let Some(processus) = &mut self.processus {
            processus.pret = true;
            if let Some(poignee) = processus.poignee.take() {
                poignee.abort();
            }
        }
        self.capacites = capacites;
        self.etat = EtatMoteur::Ready;
        self.erreur.clear();
        self.reprise = false;
        let etat = self.instantane_etat();
        if let Some(demarrage) = self.demarrage.take() {
            for reponse in demarrage.attendent {
                let etat = etat.clone();
                differer(&self.envois, move || {
                    let _ = reponse.send(Ok(etat));
                });
            }
        }
        // Ce qui attendait derrière une demande arrêtée exprès est demandé au moteur neuf.
        self.suivante();
    }

    fn repondre(&mut self, id: &str, contenu: Contenu) {
        if let Contenu::Progression(donnees) = contenu {
            if let Some(progression) = self.demandes.get(id).and_then(|demande| demande.progression.as_ref()) {
                let _ = progression.send(donnees);
            }
            return;
        }
        let Some(mut demande) = self.demandes.remove(id) else {
            return;
        };
        let resultat = match contenu {
            Contenu::Resultat(valeur) => Ok(valeur),
            Contenu::Erreur { message, code } => {
                if code.as_deref() == Some(BIBLIOTHEQUES_EN_ECHEC) {
                    let _ = self.bibliotheques.send(message.clone());
                }
                Err(Probleme::new(Code::PythonDit).avec("message", message))
            }
            Contenu::Invalide => Err(Probleme::new(Code::PythonReponseInvalide)),
            Contenu::Progression(_) => return,
        };
        demande.repondre(resultat);
        self.fait(id);
    }

    fn demander(
        &mut self,
        id: String,
        methode: Methode,
        params: Value,
        delai: Duration,
        progression: Option<mpsc::UnboundedSender<Value>>,
        reponse: Reponse<Value>,
    ) {
        if self.etat != EtatMoteur::Ready || self.processus.is_none() {
            let probleme = if self.erreur.is_empty() {
                Probleme::new(Code::PythonMoteurIndisponible)
            } else {
                Probleme::new(Code::PythonDit).avec("message", &self.erreur)
            };
            differer(&self.envois, move || {
                let _ = reponse.send(Err(probleme));
            });
            return;
        }
        if methode == Methode::Generate && self.occupe() {
            differer(&self.envois, move || {
                let _ = reponse.send(Err(Probleme::new(Code::PythonOccupe)));
            });
            return;
        }
        self.demandes.insert(
            id.clone(),
            Demande {
                methode,
                params,
                delai,
                progression,
                reponse: Some(reponse),
                minuteur: None,
                envois: self.envois.clone(),
            },
        );
        self.attente.push_back(id);
        self.suivante();
    }

    /// Écrit la demande suivante au moteur, une fois qu'il a répondu à celle d'avant.
    fn suivante(&mut self) {
        if self.envoyee.is_some() || self.etat != EtatMoteur::Ready {
            return;
        }
        let Some(processus) = &self.processus else { return };
        let Some(ecrivain) = processus.ecrivain.clone() else {
            return;
        };
        let Some(id) = self.attente.pop_front() else { return };
        let Some(demande) = self.demandes.get_mut(&id) else {
            return;
        };
        let ligne = protocole::ligne_demande(&id, demande.methode, &demande.params);
        // Son délai, du moment où le moteur l'a : dépassé, le moteur est arrêté.
        if let Some(ordres) = self.ordres.upgrade() {
            let (delai, sien) = (demande.delai, id.clone());
            demande.minuteur = Some(
                tokio::spawn(async move {
                    super::eveil::attendre(delai).await;
                    let _ = ordres.send(Ordre::Delai(sien));
                })
                .abort_handle(),
            );
        }
        self.envoyee = Some(id.clone());
        if ecrivain.send((id.clone(), ligne)).is_err()
            && let Some(mut demande) = self.demandes.remove(&id)
        {
            demande.repondre(Err(Probleme::new(Code::PythonMoteurIndisponible)));
            self.fait(&id);
        }
    }

    fn fait(&mut self, id: &str) {
        if self.envoyee.as_deref() == Some(id) {
            self.envoyee = None;
        }
        self.suivante();
    }

    /// Arrête une demande : celle qui attend quitte la file, le moteur continue ; celle qu'il fait ne s'interrompt
    /// qu'en l'arrêtant, et sa réponse part une fois le moteur mort.
    async fn arreter_demande(&mut self, id: &str, code: Code) {
        let Some(mut demande) = self.demandes.remove(id) else {
            return;
        };
        if let Some(minuteur) = demande.minuteur.take() {
            minuteur.abort();
        }
        if let Some(position) = self.attente.iter().position(|sien| sien == id) {
            self.attente.remove(position);
            demande.repondre(Err(Probleme::new(Code::GenerationArretee)));
            return;
        }
        self.reprise = true;
        self.relances.push((demande, Probleme::new(code)));
        self.terminer(Arret::Ferme(self.options.arret));
        if self.processus.is_none() {
            self.relancer().await;
        }
    }

    /// Le moteur arrêté exprès est mort : un neuf est lancé (sauf fermeture), puis les demandes arrêtées ont leur
    /// réponse.
    async fn relancer(&mut self) {
        let relances = std::mem::take(&mut self.relances);
        if relances.is_empty() {
            return;
        }
        match (self.config.clone(), self.fermeture) {
            (Some(config), false) => {
                // Lancé avant la réponse des demandes arrêtées : ce qui attend derrière elles ira au neuf.
                let (reponse, _) = oneshot::channel();
                self.demarrer(config, reponse).await;
            }
            (Some(_) | None, _) => {
                self.reprise = false;
                let probleme = if self.erreur.is_empty() {
                    Probleme::new(Code::PythonFerme)
                } else {
                    Probleme::new(Code::PythonDit).avec("message", &self.erreur)
                };
                self.echouer(&probleme, false);
            }
        }
        for (mut demande, probleme) in relances {
            demande.repondre(Err(probleme));
        }
    }

    /// Le processus courant est fini (`fin` : son code ou son signal, et la fin de sa sortie d'erreur).
    async fn fin(&mut self, fin: String) {
        let Some(processus) = self.processus.take() else { return };
        if let Some(poignee) = processus.poignee {
            poignee.abort();
        }
        self.etat = if self.fermeture {
            EtatMoteur::Stopped
        } else {
            EtatMoteur::Unavailable
        };
        let probleme = Probleme::new(Code::PythonArrete);
        let (code, sortie) = fin.split_once('\n').unwrap_or((fin.as_str(), ""));
        let probleme = probleme.avec("fin", code).avec("sortie", sortie);
        self.erreur = probleme.texte();
        // Arrêté exprès et revenant : ce qui attendait ne lui a jamais été écrit, et reste pour le neuf.
        self.echouer(&probleme, self.reprise);
        if !processus.pret && self.demarrage.is_some() {
            if let Some(demarrage) = &mut self.demarrage
                && demarrage.echec.is_none()
            {
                demarrage.echec = Some(probleme);
            }
            self.candidat_suivant().await;
        }
        if self.processus.is_some() {
            return;
        }
        self.relancer().await;
        if !self.fermetures.is_empty() && self.demarrage.is_none() {
            self.fini_de_fermer();
        }
        if self.processus.is_none() && self.fermetures.is_empty() {
            for (demarrage, reponse) in std::mem::take(&mut self.differes) {
                self.demarrer(demarrage, reponse).await;
            }
        }
    }

    /// Tout ce qui attend reçoit `probleme` ; avec `garder`, ce qui n'a pas encore été écrit au moteur reste.
    fn echouer(&mut self, probleme: &Probleme, garder: bool) {
        self.erreur = probleme.texte();
        let gardees: Vec<String> = if garder {
            self.attente.iter().cloned().collect()
        } else {
            Vec::new()
        };
        let ids: Vec<String> = self
            .demandes
            .keys()
            .filter(|id| !gardees.contains(id))
            .cloned()
            .collect();
        for id in ids {
            if let Some(mut demande) = self.demandes.remove(&id) {
                demande.repondre(Err(probleme.clone()));
            }
        }
        self.attente.retain(|id| gardees.contains(id));
        self.envoyee = None;
    }

    async fn fermer(&mut self, reponse: oneshot::Sender<()>) {
        self.fermetures.push(reponse);
        if self.fermetures.len() > 1 {
            return;
        }
        self.fermeture = true;
        let doux = self.etat == EtatMoteur::Ready && !self.occupe();
        match self.processus.as_mut() {
            Some(processus) if doux && processus.arret.is_some() => {
                // `shutdown`, puis son entrée fermée : il rend la carte et s'arrête de lui-même.
                if let Some(ecrivain) = processus.ecrivain.take() {
                    let id = uuid::Uuid::new_v4().to_string();
                    let ligne = protocole::ligne_demande(&id, Methode::Shutdown, &json!({}));
                    let _ = ecrivain.send((id, ligne));
                }
                self.terminer(Arret::Doux(self.options.arret));
            }
            Some(_) => self.terminer(Arret::Ferme(self.options.arret)),
            None => {
                // Un démarrage qui lançait son Python s'arrête là.
                if self.demarrage.is_some() {
                    self.candidat_suivant().await;
                }
                self.fini_de_fermer();
                for (demarrage, reponse) in std::mem::take(&mut self.differes) {
                    self.demarrer(demarrage, reponse).await;
                }
            }
        }
    }

    fn fini_de_fermer(&mut self) {
        self.etat = EtatMoteur::Stopped;
        self.echouer(&Probleme::new(Code::PythonFerme), false);
        for (mut demande, probleme) in std::mem::take(&mut self.relances) {
            demande.repondre(Err(probleme));
        }
        self.reprise = false;
        for reponse in std::mem::take(&mut self.fermetures) {
            differer(&self.envois, move || {
                let _ = reponse.send(());
            });
        }
    }
}

/// Écrit les demandes sur l'entrée du moteur, dans l'ordre. Lâchée, l'entrée est fermée.
async fn ecrire(
    generation: u64,
    mut entree: tokio::process::ChildStdin,
    mut lignes: mpsc::UnboundedReceiver<(String, String)>,
    ordres: mpsc::UnboundedSender<Ordre>,
) {
    while let Some((id, ligne)) = lignes.recv().await {
        let ecrit = async {
            entree.write_all(ligne.as_bytes()).await?;
            entree.flush().await
        };
        if let Err(erreur) = ecrit.await {
            let _ = ordres.send(Ordre::EcritureRatee(generation, id, erreur.to_string()));
        }
    }
}

/// Suit un processus : ses lignes, sa sortie d'erreur, l'ordre de l'arrêter ; puis sa fin, dite au pilote.
async fn suivre(
    generation: u64,
    mut enfant: Enfant,
    ordres: mpsc::UnboundedSender<Ordre>,
    mut arret: oneshot::Receiver<Arret>,
) {
    let erreurs = enfant.erreurs().map(|erreurs| tokio::spawn(garder_erreurs(erreurs)));
    let mut demande = None;
    if let Some(sortie) = enfant.sortie() {
        let mut lecteur = LecteurLignes::new(sortie);
        loop {
            tokio::select! {
                ordre = &mut arret => {
                    // Le pilote parti : arrêté aussi.
                    demande = Some(ordre.unwrap_or(Arret::Ferme(Duration::ZERO)));
                    break;
                }
                lue = lecteur.suivante() => match lue {
                    Ok(Some(Ok(ligne))) => {
                        let _ = ordres.send(Ordre::Lue(generation, Lue::Ligne(ligne)));
                    }
                    Ok(Some(Err(protocole::TropLongue))) => {
                        let _ = ordres.send(Ordre::Lue(generation, Lue::TropLongue));
                    }
                    Ok(None) | Err(_) => break,
                },
            }
        }
    }
    let statut = match demande {
        Some(comment) => arreter(&mut enfant, comment).await,
        None => tokio::select! {
            statut = enfant.attendre() => statut,
            ordre = &mut arret => arreter(&mut enfant, ordre.unwrap_or(Arret::Ferme(Duration::ZERO))).await,
        },
    };
    // Tout ce qu'il a lancé fini aussi (le vrai Python derrière le lanceur du venv) : sa carte est alors rendue.
    if !enfant.attendre_arbre(Duration::from_secs(10)).await {
        tracing::warn!("le moteur Python {generation} laisse des processus après 10 s");
    }
    let erreurs = match erreurs {
        Some(tache) => tokio::time::timeout(Duration::from_secs(2), tache)
            .await
            .ok()
            .and_then(Result::ok)
            .unwrap_or_default(),
        None => String::new(),
    };
    let fin = match &statut {
        Ok(statut) => fin_du_statut(statut),
        Err(erreur) => erreur.to_string(),
    };
    let sortie = if erreurs.is_empty() {
        String::new()
    } else {
        let gardee = erreurs.trim();
        let debut = gardee
            .char_indices()
            .rev()
            .nth(ERREURS_DITES - 1)
            .map_or(0, |(debut, _)| debut);
        format!(" {}", &gardee[debut..])
    };
    let _ = ordres.send(Ordre::Fin(generation, format!("{fin}\n{sortie}")));
}

async fn arreter(enfant: &mut Enfant, comment: Arret) -> std::io::Result<ExitStatus> {
    match comment {
        Arret::Doux(delai) => match tokio::time::timeout(delai, enfant.attendre()).await {
            Ok(statut) => statut,
            Err(_) => arreter_vite(enfant, delai).await,
        },
        Arret::Ferme(delai) => arreter_vite(enfant, delai).await,
    }
}

/// Sous Windows, tué tout de suite avec ce qu'il a lancé (ce que faisait `taskkill /T /F`) ; sous Linux et Mac,
/// `SIGTERM` à son groupe, puis la force après `delai`.
pub(crate) async fn arreter_vite(enfant: &mut Enfant, delai: Duration) -> std::io::Result<ExitStatus> {
    #[cfg(windows)]
    {
        let _ = delai;
        enfant.tuer().await
    }
    #[cfg(not(windows))]
    {
        enfant.arreter(delai).await
    }
}

/// Garde la fin de la sortie d'erreur (le moteur y dit ce qui ne va pas, ses bibliothèques y bavardent).
async fn garder_erreurs(mut erreurs: tokio::process::ChildStderr) -> String {
    let mut gardee = String::new();
    let mut tampon = vec![0u8; 8192];
    let mut reste: Vec<u8> = Vec::new();
    while let Ok(lus) = erreurs.read(&mut tampon).await {
        if lus == 0 {
            break;
        }
        reste.extend_from_slice(&tampon[..lus]);
        // Un caractère coupé entre deux lectures attend la suivante.
        let valide = match std::str::from_utf8(&reste) {
            Ok(_) => reste.len(),
            Err(erreur) if erreur.error_len().is_none() => erreur.valid_up_to(),
            Err(_) => reste.len(),
        };
        gardee.push_str(&String::from_utf8_lossy(&reste[..valide]));
        reste.drain(..valide);
        let nombre = gardee.chars().count();
        if nombre > ERREURS_GARDEES {
            let debut = gardee
                .char_indices()
                .nth(nombre - ERREURS_GARDEES)
                .map_or(0, |(debut, _)| debut);
            gardee.drain(..debut);
        }
    }
    gardee
}

/// Ce que l'ancien serveur disait d'une fin : le nom du signal qui l'a tué, sinon son code.
fn fin_du_statut(statut: &ExitStatus) -> String {
    #[cfg(unix)]
    {
        use std::os::unix::process::ExitStatusExt;
        if let Some(signal) = statut.signal() {
            return match signal {
                1 => "SIGHUP".into(),
                2 => "SIGINT".into(),
                6 => "SIGABRT".into(),
                9 => "SIGKILL".into(),
                11 => "SIGSEGV".into(),
                15 => "SIGTERM".into(),
                autre => format!("SIG{autre}"),
            };
        }
    }
    statut.code().map_or_else(|| "null".to_owned(), |code| code.to_string())
}
