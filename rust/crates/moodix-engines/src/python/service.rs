//! Le moteur Python tel que le reste de Moodix le voit (la part de lib/generation-service.mjs qui démarre, prépare
//! et ferme le moteur, et lib/first-launch.mjs) : préparer, créer, annuler, libérer, son état.
//!
//! Une création prend sa place dans la file de travail (`Genre::Creation` : sa carte et le moteur, seuls) et la
//! garde jusqu'à la réponse du moteur. Arrêtée, cette réponse ne part qu'une fois le moteur mort (`moteur`) : le
//! travail suivant ne commence donc jamais avant que la carte soit rendue.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use futures_util::future::BoxFuture;
use moodix_core::file::{Acces, Demande, File, Genre, Lieu, Politique, Refus};
use moodix_core::{Annulation, Code, Probleme};
use serde::Serialize;
use serde_json::{Map, Value, json};
use tokio::sync::{OnceCell, mpsc};

use super::environnement::{
    Environnement, EtatPreparation, OptionsEnvironnement, Systeme, dossier_ordinaire, environnement_verifie,
    octets_a_telecharger, preparable, variables,
};
use super::etat::{EtatMoteur, EtatMoteurCreation};
use super::materiel::{InterrogerNvidia, Materiel, materiel, nvidia_smi, selon_le_systeme};
use super::moteur::{Demarrage, Moteur, Options, OptionsDemande};
use super::protocole::Methode;

/// Ce que la mémoire vive garde de libre à côté du modèle de chat qui revient (les fichiers du moteur partent,
/// les moins récents d'abord, jusque-là) : 2 Gio, mesuré sur 32 Gio après une image de Krea 2.
pub const GARDER_A_COTE: u64 = 2 * 1024 * 1024 * 1024;

/// Les réglages de la génération qui touchent au moteur (`generation.json`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReglagesMoteur {
    /// La génération locale est allumée.
    pub active: bool,
    /// Le Python de l'utilisateur (Paramètres › Génération) ; rien : l'environnement privé.
    pub python: Option<PathBuf>,
    /// Le moteur importe ses bibliothèques en démarrant (`warmEngine`).
    pub prechauffage: bool,
}

impl Default for ReglagesMoteur {
    fn default() -> Self {
        ReglagesMoteur {
            active: true,
            python: None,
            prechauffage: true,
        }
    }
}

pub struct OptionsMoteurPython {
    /// Le dossier du programme, qui tient `runner/`.
    pub racine: PathBuf,
    /// Le dossier des données.
    pub donnees: PathBuf,
    /// Le dossier des créations.
    pub sorties: PathBuf,
    /// Les environnements d'une ancienne version (`<ancien dossier>/data/runtime`), pris tels quels s'ils sont les
    /// bons.
    pub anciens: Vec<PathBuf>,
    pub reglages: ReglagesMoteur,
    pub systeme: Systeme,
    /// Comment interroger `nvidia-smi` ; les essais en donnent un autre.
    pub nvidia: InterrogerNvidia,
    /// Le moteur lui-même (sa commande, ses délais) ; rien : le vrai.
    pub moteur: Option<Options>,
    /// L'environnement (son exécuteur, ses sources) ; rien : le vrai, dans le dossier choisi.
    pub environnement: Option<OptionsEnvironnement>,
    /// La carte donnée au moteur à son démarrage : ses variables (`CUDA_VISIBLE_DEVICES`…) et son nom
    /// (`moodix_machine::affectation::Planificateur::generation`). Rien : il voit ce que CUDA lui montre.
    pub cartes: Option<Cartes>,
}

/// Les variables et le nom de la carte du moteur, demandés à chaque démarrage (le choix peut avoir changé).
pub type Cartes = Arc<dyn Fn() -> BoxFuture<'static, (Vec<(String, String)>, Option<String>)> + Send + Sync>;

impl OptionsMoteurPython {
    pub fn new(racine: PathBuf, donnees: PathBuf, sorties: PathBuf) -> Self {
        OptionsMoteurPython {
            racine,
            donnees,
            sorties,
            anciens: Vec::new(),
            reglages: ReglagesMoteur::default(),
            systeme: Systeme::courant(),
            nvidia: nvidia_smi(),
            moteur: None,
            environnement: None,
            cartes: None,
        }
    }
}

/// Python et ses bibliothèques, tels qu'un écran d'installation les montre (`vue_installation`, `python`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct VuePython {
    pub available: bool,
    pub state: EtatPreparation,
    pub progress: String,
    pub error: String,
    pub bytes: u64,
}

/// Le dossier des modèles et la place de son disque (`folder`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct VueDossier {
    pub path: String,
    pub free: Option<u64>,
    pub total: Option<u64>,
    pub disk: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct VueInstallation {
    pub python: VuePython,
    pub folder: VueDossier,
}

/// Le disque d'un chemin, comme l'ancien serveur le disait : « D: » sous Windows, « / » ailleurs.
fn disque_de(chemin: &Path) -> String {
    match chemin.components().next() {
        Some(std::path::Component::Prefix(prefixe)) => prefixe
            .as_os_str()
            .to_string_lossy()
            .trim_end_matches(['\\', '/'])
            .to_owned(),
        Some(_) | None => "/".to_owned(),
    }
}

/// Le dossier des modèles et la place du disque qui le tient, lue sur le plus proche dossier qui existe.
pub fn vue_dossier(chemin: &Path) -> VueDossier {
    let absolu = std::path::absolute(chemin).unwrap_or_else(|_| chemin.to_path_buf());
    let lu = absolu
        .ancestors()
        .find(|dossier| dossier.exists())
        .map(Path::to_path_buf)
        .unwrap_or_else(|| absolu.clone());
    match moodix_core::disque::place(&absolu) {
        Ok(place) => VueDossier {
            path: chemin.to_string_lossy().into_owned(),
            free: Some(place.libre),
            total: Some(place.totale),
            disk: disque_de(&lu),
        },
        Err(_) => VueDossier {
            path: chemin.to_string_lossy().into_owned(),
            free: None,
            total: None,
            disk: String::new(),
        },
    }
}

struct Interieur {
    options: OptionsMoteurPython,
    moteur: Moteur,
    environnement: Environnement,
    file: Arc<File>,
    reglages: Mutex<ReglagesMoteur>,
    materiel: OnceCell<Materiel>,
    fermeture: AtomicBool,
    /// Jamais préparé ici : ce que « Télécharger » d'un modèle apporte avec lui.
    pas_prepare: AtomicBool,
    /// Un démarrage à la fois.
    demarrage: tokio::sync::Mutex<()>,
    /// Il vient de passer sur une autre carte : ses bibliothèques se relisent encore, sa première vérification a plus de
    /// temps.
    tout_neuf: AtomicBool,
    /// Il passe sur une autre carte, une seconde ou deux : ce qu'il savait faire juste avant, que `etat` dit encore.
    en_chemin: Mutex<Option<Map<String, Value>>>,
}

/// Le temps qu'il passe sur une autre carte.
struct EnChemin<'a>(&'a Interieur);

impl<'a> EnChemin<'a> {
    fn partir(service: &'a Interieur) -> Self {
        *service.en_chemin.lock().unwrap_or_else(PoisonError::into_inner) = Some(service.moteur.etat().capabilities);
        EnChemin(service)
    }
}

impl Drop for EnChemin<'_> {
    fn drop(&mut self) {
        *self.0.en_chemin.lock().unwrap_or_else(PoisonError::into_inner) = None;
    }
}

/// Le temps laissé à la première vérification d'un moteur qui vient de changer de carte. Une minute n'a pas suffi pendant
/// que d'autres programmes occupaient le disque.
const PREMIERE_VERIFICATION: Duration = Duration::from_secs(180);

/// Le moteur Python des créations, avec son environnement. Se clone.
#[derive(Clone)]
pub struct MoteurPython(Arc<Interieur>);

impl MoteurPython {
    /// `file` : la file de travail du serveur, où une création prend sa place.
    pub fn new(options: OptionsMoteurPython, file: Arc<File>) -> Self {
        let moteur = Moteur::new(
            options
                .moteur
                .clone()
                .unwrap_or_else(|| Options::new(options.racine.clone())),
        );
        let environnement = Environnement::new(options.environnement.clone().unwrap_or_else(|| {
            // Le dossier de cette version ; à défaut, celui d'une ancienne version vérifié pour les mêmes
            // bibliothèques, pris à sa place.
            let neuf = options.donnees.join("runtime");
            let candidats: Vec<PathBuf> = std::iter::once(neuf.clone())
                .chain(options.anciens.iter().cloned())
                .collect();
            let dossier =
                environnement_verifie(&candidats, &options.racine.join("runner"), options.systeme.os).unwrap_or(neuf);
            let mut environnement = OptionsEnvironnement::new(options.racine.clone(), dossier);
            environnement.systeme = options.systeme;
            environnement
        }));
        let service = MoteurPython(Arc::new(Interieur {
            reglages: Mutex::new(options.reglages.clone()),
            options,
            moteur,
            environnement,
            file,
            materiel: OnceCell::new(),
            fermeture: AtomicBool::new(false),
            pas_prepare: AtomicBool::new(false),
            demarrage: tokio::sync::Mutex::new(()),
            tout_neuf: AtomicBool::new(false),
            en_chemin: Mutex::new(None),
        }));
        service.surveiller_les_bibliotheques();
        service
    }

    pub fn moteur(&self) -> &Moteur {
        &self.0.moteur
    }

    /// Un démarrage est en cours (son environnement préparé, ou le moteur lancé) : sa carte est déjà lue.
    pub fn demarre(&self) -> bool {
        self.0.demarrage.try_lock().is_err()
    }

    /// Attend la fin d'un démarrage en cours, `au_plus` ce temps ; rien pendant une installation, qui prend des minutes.
    pub async fn attendre_son_demarrage(&self, au_plus: Duration) {
        if self.demarre() && self.etat().state != EtatMoteur::Installing {
            let _ = tokio::time::timeout(au_plus, self.0.demarrage.lock()).await;
        }
    }

    pub fn environnement(&self) -> &Environnement {
        &self.0.environnement
    }

    fn reglages(&self) -> MutexGuard<'_, ReglagesMoteur> {
        self.0.reglages.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn reglages_actuels(&self) -> ReglagesMoteur {
        self.reglages().clone()
    }

    /// Les réglages ont changé (étape 5 : `generation.save`). Un autre Python ou la génération coupée arrêtent ce
    /// qui tourne.
    pub async fn regler(&self, reglages: ReglagesMoteur) {
        let ancien = std::mem::replace(&mut *self.reglages(), reglages.clone());
        if ancien.python != reglages.python || (ancien.active && !reglages.active) {
            self.0.environnement.annuler().await;
            self.0.moteur.fermer().await;
        }
    }

    /// Le matériel de cette machine, lu une fois.
    pub async fn materiel(&self) -> Materiel {
        *self
            .0
            .materiel
            .get_or_init(|| materiel(self.0.options.systeme, &self.0.options.nvidia))
            .await
    }

    /// Ce qu'on sait du matériel sans attendre : le système, puis ce que `nvidia-smi` a dit s'il l'a déjà dit.
    fn materiel_connu(&self) -> Materiel {
        if let Some(dit) = selon_le_systeme(self.0.options.systeme) {
            return dit;
        }
        self.0.materiel.get().copied().unwrap_or(Materiel::Possible)
    }

    /// Pourquoi rien ne se crée sur cette machine. Un Python de l'utilisateur passe outre : il est ce qu'il a choisi.
    pub fn impossible(&self) -> Option<Code> {
        match (self.materiel_connu(), self.reglages().python.is_some()) {
            (Materiel::Impossible(code), false) => Some(code),
            (Materiel::Impossible(_) | Materiel::Possible, true) | (Materiel::Possible, false) => None,
        }
    }

    /// L'état que `/api/status` donne (`runner`) : celui de la préparation pendant qu'elle tourne ou après son
    /// échec, sinon celui du moteur ; sur une machine qui ne peut pas créer, pourquoi. Pendant qu'il passe sur une autre
    /// carte, il revient : ce qu'il savait faire reste offert, sinon une réponse qui commence à ce moment-là part sans
    /// aucun outil de création (vu le 23/12).
    pub fn etat(&self) -> EtatMoteurCreation {
        let mut moteur = self.0.moteur.etat();
        let en_chemin = self.0.en_chemin.lock().unwrap_or_else(PoisonError::into_inner).clone();
        if let Some(capacites) = en_chemin.filter(|_| moteur.state != EtatMoteur::Ready) {
            // Fermé exprès : ce n'est pas une panne.
            moteur.error.clear();
            moteur.capabilities = capacites;
            moteur.recovering = true;
        }
        if let Some(code) = self.impossible() {
            return EtatMoteurCreation {
                state: EtatMoteur::Unavailable,
                error: Probleme::new(code).texte(),
                ..moteur
            };
        }
        let preparation = self.0.environnement.statut();
        match (self.reglages().python.is_some(), preparation.state) {
            (false, EtatPreparation::Installing) => EtatMoteurCreation {
                state: EtatMoteur::Installing,
                error: preparation.error,
                progress: Some(preparation.progress),
                ..moteur
            },
            (false, EtatPreparation::Error) => EtatMoteurCreation {
                state: EtatMoteur::Unavailable,
                error: preparation.error,
                progress: Some(preparation.progress),
                ..moteur
            },
            (true, _) | (false, EtatPreparation::Idle | EtatPreparation::Ready) => moteur,
        }
    }

    /// Jamais préparé ici (une installation neuve, ou une préparation arrêtée en chemin) : ce qu'un modèle qui
    /// l'attend dit. Faux avec un Python de l'utilisateur, pendant une préparation, ou le moteur prêt.
    pub fn pas_encore_prepare(&self) -> bool {
        let pas_prepare = self.reglages().python.is_none()
            && !self.0.fermeture.load(Ordering::SeqCst)
            && self.0.moteur.etat().state != EtatMoteur::Ready
            && self.0.environnement.statut().state != EtatPreparation::Installing
            && !self.0.environnement.prepare();
        self.0.pas_prepare.store(pas_prepare, Ordering::SeqCst);
        pas_prepare
    }

    /// Démarre le moteur : son environnement préparé s'il le faut, ses réglages écrits, puis lancé.
    pub async fn demarrer(&self) -> Result<EtatMoteurCreation, Probleme> {
        if self.0.fermeture.load(Ordering::SeqCst) {
            return Err(Probleme::new(Code::MoteurGenerationFerme));
        }
        if let Materiel::Impossible(code) = self.materiel().await
            && self.reglages().python.is_none()
        {
            return Err(Probleme::new(code));
        }
        let _un_a_la_fois = self.0.demarrage.lock().await;
        if self.0.moteur.etat().state == EtatMoteur::Ready {
            return Ok(self.0.moteur.etat());
        }
        let reglages = self.reglages().clone();
        let donnees = &self.0.options.donnees;
        let dossier = self.0.environnement.dossier().to_path_buf();
        std::fs::create_dir_all(donnees).map_err(Probleme::interne)?;
        std::fs::create_dir_all(&self.0.options.sorties).map_err(Probleme::interne)?;
        if reglages.python.is_none() {
            dossier_ordinaire(&dossier.join("tmp"), true)?;
        }
        let configuration = donnees.join("runner-config.json");
        let contenu = json!({
            "cacheRoot": donnees.join("generation-cache"),
            "outputRoot": self.0.options.sorties,
            // Le manifeste de chaque création (son travail entier, pour la refaire) à part : le dossier des créations
            // ne tient qu'elles.
            "manifestRoot": donnees.join("output-manifests"),
            // Ses bibliothèques importées au démarrage, pas à sa première création (runner/warm.py).
            "warm": reglages.prechauffage,
        });
        ecrire_prive(&configuration, contenu.to_string().as_bytes()).map_err(Probleme::interne)?;
        if self.0.fermeture.load(Ordering::SeqCst) {
            return Err(Probleme::new(Code::MoteurGenerationFerme));
        }
        // Un moteur qui importe ses bibliothèques en démarrant est leur vérification : celle faite dans un processus
        // à part est sautée tant que rien n'a changé.
        let python = match &reglages.python {
            Some(python) => python.clone(),
            None => self.0.environnement.assurer(reglages.prechauffage).await?,
        };
        self.0.pas_prepare.store(false, Ordering::SeqCst);
        if self.0.fermeture.load(Ordering::SeqCst) {
            return Err(Probleme::new(Code::MoteurGenerationFerme));
        }
        let (de_la_carte, carte) = match &self.0.options.cartes {
            Some(cartes) => cartes().await,
            None => Default::default(),
        };
        let variables = variables(&dossier)
            .into_iter()
            .map(|(nom, valeur)| (nom.into(), valeur))
            .chain(de_la_carte.into_iter().map(|(nom, valeur)| (nom.into(), valeur.into())))
            .collect();
        self.0
            .moteur
            .demarrer(Demarrage {
                python: Some(python),
                configuration,
                variables,
                carte,
            })
            .await
    }

    /// Une autre carte choisie pour la génération (`applyCards`) : le moteur démarré qui ne fait rien redémarre
    /// aussitôt sur elle, la création suivante le trouve chaud. Occupé, il garde sa carte : le démarrage suivant prend
    /// la nouvelle. Ce qu'il fait n'est jamais coupé. Vrai quand il a redémarré.
    pub async fn changer_de_carte(&self) -> bool {
        let Some(cartes) = &self.0.options.cartes else {
            return false;
        };
        let libre = || {
            let etat = self.0.moteur.etat();
            etat.state == EtatMoteur::Ready
                && !etat.busy
                && self.reglages().active
                && !self.0.fermeture.load(Ordering::SeqCst)
                && !self
                    .0
                    .file
                    .vue()
                    .iter()
                    .any(|vue| vue.lieux.contains(&Lieu::MoteurCreation))
        };
        if !libre() {
            return false;
        }
        let (_, carte) = cartes().await;
        // Demandé entre-temps : ce qu'il fait n'est jamais coupé.
        if carte == self.0.moteur.instantane().carte || !libre() {
            return false;
        }
        if let Err(probleme) = self.redemarrer().await {
            tracing::warn!("moteur Python sur sa nouvelle carte : {probleme}");
        }
        true
    }

    /// Sous la place d'une création, qui le tient seul : le moteur prêt passe sur la carte qu'elle prend, redémarré s'il
    /// est sur une autre (1,3 s mesuré, et ses bibliothèques relues en arrière-plan). Vrai quand il a redémarré.
    pub async fn prendre_sa_carte(&self) -> Result<bool, Probleme> {
        let Some(cartes) = &self.0.options.cartes else {
            return Ok(false);
        };
        let pret = || {
            let etat = self.0.moteur.etat();
            etat.state == EtatMoteur::Ready && !etat.busy
        };
        if !pret() || cartes().await.1 == self.0.moteur.instantane().carte || !pret() {
            return Ok(false);
        }
        self.redemarrer().await.map(|_| true)
    }

    async fn redemarrer(&self) -> Result<EtatMoteurCreation, Probleme> {
        let depart = std::time::Instant::now();
        let _en_chemin = EnChemin::partir(&self.0);
        self.0.moteur.fermer().await;
        self.0.tout_neuf.store(true, Ordering::SeqCst);
        let etat = self.demarrer().await?;
        tracing::info!(
            "moteur des créations passé sur une autre carte en {} ms",
            depart.elapsed().as_millis()
        );
        Ok(etat)
    }

    /// L'environnement préparé maintenant, pour tous les modèles, puis le moteur démarré si la
    /// génération est allumée. Rien avec un Python de l'utilisateur, pendant une préparation, s'il est déjà prêt,
    /// ou sur une machine qui ne peut pas créer.
    pub fn preparer(&self) {
        let (python, active, prechauffage) = {
            let reglages = self.reglages();
            (reglages.python.is_some(), reglages.active, reglages.prechauffage)
        };
        if self.0.fermeture.load(Ordering::SeqCst)
            || python
            || self.0.environnement.statut().state == EtatPreparation::Installing
            || self.impossible().is_some()
        {
            return;
        }
        let service = self.clone();
        tokio::spawn(async move {
            if service.0.environnement.prepare() || service.impossible().is_some() {
                return;
            }
            if let Materiel::Impossible(_) = service.materiel().await {
                return;
            }
            let fait = if active {
                service.demarrer().await.map(|_| ())
            } else {
                service.0.environnement.assurer(prechauffage).await.map(|_| ())
            };
            match fait {
                Ok(()) => service.0.pas_prepare.store(false, Ordering::SeqCst),
                Err(probleme) => tracing::debug!("préparation du moteur : {probleme}"),
            }
        });
    }

    /// Au lancement : le moteur démarre avec l'application si son environnement est là (ou un Python de
    /// l'utilisateur) ; une installation neuve ne télécharge rien tant qu'on ne le demande pas.
    pub async fn au_lancement(&self) {
        let reglages = self.reglages().clone();
        let pret = reglages.python.is_some() || self.0.environnement.existe().unwrap_or(false);
        if self.0.fermeture.load(Ordering::SeqCst) || !pret || self.impossible().is_some() {
            return;
        }
        if let Materiel::Impossible(_) = self.materiel().await
            && reglages.python.is_none()
        {
            return;
        }
        let fait = if reglages.active {
            self.demarrer().await.map(|_| ())
        } else if reglages.python.is_none() {
            self.0.environnement.assurer(false).await.map(|_| ())
        } else {
            Ok(())
        };
        if let Err(probleme) = fait {
            tracing::warn!("moteur Python : {probleme}");
        }
    }

    /// Une création : sa place prise dans la file (sa carte et le moteur, seuls), le moteur démarré s'il ne l'est
    /// pas, puis `generate`. La place est rendue avec la réponse ; arrêtée (`annulation`, ou la file), la réponse
    /// ne vient qu'une fois le moteur mort et la carte rendue.
    pub async fn creer(
        &self,
        travail: Value,
        carte: u32,
        annulation: Option<Annulation>,
        progression: Option<mpsc::UnboundedSender<Value>>,
    ) -> Result<Value, Probleme> {
        let demande = Demande::new(
            Genre::Creation,
            &[(Lieu::Carte(carte), Acces::Seul), (Lieu::MoteurCreation, Acces::Seul)],
            true,
        );
        let attente = self.0.file.prendre(demande, Politique::Attendre);
        let place = match &annulation {
            Some(annulation) => tokio::select! {
                place = attente => place,
                () = annulation.annulee() => return Err(Probleme::new(Code::GenerationArretee)),
            },
            None => attente.await,
        }
        .map_err(|refus| match refus {
            Refus::Annule | Refus::Occupe { .. } => Probleme::new(Code::GenerationArretee),
            Refus::Fermee => Probleme::new(Code::ApplicationFermeture),
        })?;
        let resultat = self
            .generer(travail, Some(place.annulation().clone()), annulation, progression)
            .await;
        drop(place);
        resultat
    }

    /// `generate`, sous la place qu'un travail de la création tient déjà (sa carte et le moteur) : le moteur démarré
    /// s'il ne l'est pas. Arrêtée (`arret` de la file ou `annulation` de l'appelant), la réponse ne vient qu'une fois le
    /// moteur mort.
    pub async fn generer(
        &self,
        travail: Value,
        arret_de_la_file: Option<Annulation>,
        annulation: Option<Annulation>,
        progression: Option<mpsc::UnboundedSender<Value>>,
    ) -> Result<Value, Probleme> {
        // L'arrêt vient de l'appelant ou de la file (l'arrêt de l'application) : un seul signal pour le moteur.
        let arret = Annulation::new();
        let relais = tokio::spawn({
            let (arret, depuis_la_file, depuis_l_appelant) =
                (arret.clone(), arret_de_la_file.unwrap_or_default(), annulation);
            async move {
                match depuis_l_appelant {
                    Some(appelant) => tokio::select! {
                        () = depuis_la_file.annulee() => {}
                        () = appelant.annulee() => {}
                    },
                    None => depuis_la_file.annulee().await,
                }
                arret.annuler();
            }
        });
        let resultat = async {
            if arret.est_annulee() {
                return Err(Probleme::new(Code::GenerationArretee));
            }
            if self.0.moteur.etat().state != EtatMoteur::Ready {
                tokio::select! {
                    demarre = self.demarrer() => { demarre?; }
                    () = arret.annulee() => return Err(Probleme::new(Code::GenerationArretee)),
                }
            }
            self.0
                .moteur
                .demander(
                    Methode::Generate,
                    travail,
                    OptionsDemande {
                        annulation: Some(arret.clone()),
                        progression,
                        delai: None,
                    },
                )
                .await
        }
        .await;
        relais.abort();
        resultat
    }

    /// Arrête le travail `id` de la file (une création qui attend ou tourne).
    pub fn annuler(&self, id: u64) -> bool {
        self.0.file.annuler(id)
    }

    /// Les vérifications d'une création faites sans la carte (`preflight`), avant que le modèle de chat ne parte.
    pub async fn verifier(&self, travail: Value, annulation: Option<Annulation>) -> Result<Value, Probleme> {
        if self.0.moteur.etat().state != EtatMoteur::Ready {
            self.demarrer().await?;
        }
        let delai = (self.0.tout_neuf.load(Ordering::SeqCst)).then_some(PREMIERE_VERIFICATION);
        let vu = self
            .0
            .moteur
            .demander(
                Methode::Preflight,
                travail,
                OptionsDemande {
                    annulation,
                    delai,
                    ..OptionsDemande::default()
                },
            )
            .await;
        if vu.is_ok() {
            self.0.tout_neuf.store(false, Ordering::SeqCst);
        }
        vu
    }

    /// La carte rendue ; avec `reserve` (octets : le modèle de chat qui revient), les fichiers gardés en mémoire
    /// vive partent jusqu'à lui laisser sa place et 2 Gio à côté.
    pub async fn liberer(&self, reserve: Option<u64>, delai: Option<Duration>) -> Result<Value, Probleme> {
        let garder = reserve
            .filter(|octets| *octets > 0)
            .map(|octets| GARDER_A_COTE + octets);
        self.0.moteur.liberer(garder, delai).await
    }

    /// Les modèles gardés en mémoire vive et sur la carte entre deux créations, rendus.
    pub async fn decharger(&self) -> Result<Value, Probleme> {
        self.0.moteur.decharger().await
    }

    /// La scène d'une image pour la maquette du Studio (`make_scene`, runner/scene.py, sur le processeur) : trois
    /// minutes au plus. Le moteur pas prêt : refusé (503), il n'est pas démarré pour elle.
    pub async fn faire_scene(&self, params: Value) -> Result<Value, Probleme> {
        if self.0.moteur.etat().state != EtatMoteur::Ready {
            return Err(Probleme::new(Code::MaquetteMoteur));
        }
        self.0
            .moteur
            .demander(
                Methode::MakeScene,
                params,
                OptionsDemande {
                    delai: Some(Duration::from_secs(180)),
                    ..OptionsDemande::default()
                },
            )
            .await
    }

    /// Les images d'une maquette écrites en vidéo (runner/video/guide.py) par le Python du moteur, dans une commande
    /// à part, sur le processeur ; l'environnement pris tel qu'il est (jamais préparé pour elle).
    pub async fn encoder_guide(&self, images: &Path, sortie: &Path, annulation: Annulation) -> Result<(), Probleme> {
        let arguments = [images.as_os_str(), sortie.as_os_str()];
        self.a_part("runner.video.guide", &arguments, Code::MaquetteSansMoteur, annulation)
            .await
    }

    /// Un modèle que le moteur ne lit pas, réécrit en INT8 dans `sortie` (runner/convert.py) : dans une commande à part,
    /// sur le processeur, la carte laissée à qui la tient.
    pub async fn convertir(&self, source: &Path, sortie: &Path, annulation: Annulation) -> Result<(), Probleme> {
        let arguments = [
            source.as_os_str(),
            sortie.as_os_str(),
            "--device".as_ref(),
            "cpu".as_ref(),
        ];
        self.a_part("runner.convert", &arguments, Code::ConversionSansMoteur, annulation)
            .await
    }

    /// Un Python est là pour une commande à part.
    pub fn a_un_python(&self) -> bool {
        self.interprete().is_some()
    }

    fn interprete(&self) -> Option<PathBuf> {
        self.reglages().python.clone().or_else(|| {
            self.0
                .environnement
                .existe()
                .unwrap_or(false)
                .then(|| self.0.environnement.interprete())
        })
    }

    async fn a_part(&self, module: &str, dits: &[&OsStr], sans: Code, annulation: Annulation) -> Result<(), Probleme> {
        let Some(python) = self.interprete() else {
            return Err(Probleme::new(sans));
        };
        let mut arguments: Vec<OsString> = vec!["-s".into(), "-m".into(), module.into()];
        arguments.extend(dits.iter().map(|dit| dit.to_os_string()));
        super::environnement::executer(super::environnement::Appel {
            programme: python,
            arguments,
            dossier: self.0.options.racine.clone(),
            variables: variables(self.0.environnement.dossier()),
            annulation,
        })
        .await
        .map(|_| ())
    }

    /// Ce qu'un écran d'installation montre : Python et ses bibliothèques, le dossier des modèles et son disque.
    pub async fn vue_installation(&self, modeles: &Path) -> VueInstallation {
        let reglages = self.reglages().clone();
        let propre = reglages.python.is_some();
        let possible = propre || (preparable(self.0.options.systeme) && self.materiel().await == Materiel::Possible);
        let statut = self.0.environnement.statut();
        let mut etat = if propre { EtatPreparation::Ready } else { statut.state };
        if possible && etat == EtatPreparation::Idle && self.0.environnement.prepare() {
            etat = EtatPreparation::Ready;
        }
        let dossier = modeles.to_path_buf();
        let folder = tokio::task::spawn_blocking(move || vue_dossier(&dossier))
            .await
            .unwrap_or_else(|_| vue_dossier(modeles));
        VueInstallation {
            python: VuePython {
                available: possible,
                progress: if etat == EtatPreparation::Installing {
                    statut.progress
                } else {
                    String::new()
                },
                error: if etat == EtatPreparation::Error {
                    statut.error
                } else {
                    String::new()
                },
                state: etat,
                bytes: if propre {
                    0
                } else {
                    octets_a_telecharger(self.0.options.systeme.os)
                },
            },
            folder,
        }
    }

    /// Le moteur n'a pas pu importer une de ses bibliothèques. Si ce démarrage avait pris l'environnement pour
    /// vérifié sans le vérifier, cette confiance est retirée et le moteur relancé : le démarrage vérifie alors, et
    /// dit ce qu'il trouve. Un environnement vérifié à ce démarrage est laissé : l'échec est celui de la création.
    fn surveiller_les_bibliotheques(&self) {
        let mut dites = self.0.moteur.bibliotheques();
        let service = Arc::downgrade(&self.0);
        tokio::spawn(async move {
            while let Ok(mots) = dites.recv().await {
                let Some(interieur) = service.upgrade() else { return };
                let service = MoteurPython(interieur);
                tracing::warn!("moteur Python, bibliothèque : {mots}");
                if service.0.fermeture.load(Ordering::SeqCst)
                    || service.reglages().python.is_some()
                    || !service.0.environnement.mefiance()
                {
                    continue;
                }
                {
                    let _demarrage_fini = service.0.demarrage.lock().await;
                }
                service.0.moteur.fermer().await;
                if let Err(probleme) = service.demarrer().await {
                    tracing::warn!("moteur Python relancé : {probleme}");
                }
            }
        });
    }

    /// Le moteur fermé et la préparation arrêtée ; plus rien ne démarre.
    pub async fn fermer(&self) {
        self.0.fermeture.store(true, Ordering::SeqCst);
        self.0.environnement.fermer().await;
        self.0.moteur.fermer().await;
    }
}

/// Écrit un fichier lisible par l'utilisateur seul (sous Linux et Mac), en entier ou pas du tout.
fn ecrire_prive(chemin: &Path, octets: &[u8]) -> std::io::Result<()> {
    moodix_core::fichiers::ecrire_entier(chemin, octets)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(chemin, std::fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn le_disque_se_dit_comme_avant() {
        #[cfg(windows)]
        assert_eq!(disque_de(Path::new("D:\\Moodix\\models")), "D:");
        assert_eq!(disque_de(Path::new("/home/moodix/models")), "/");
    }

    #[test]
    fn la_place_se_lit_sur_le_plus_proche_dossier_qui_existe() {
        let dossier = tempfile::tempdir().unwrap();
        let vue = vue_dossier(&dossier.path().join("models").join("pas-encore"));
        assert!(vue.free.is_some() && vue.total.is_some());
        assert!(vue.path.ends_with("pas-encore"));
        assert!(!vue.disk.is_empty());
        assert!(!dossier.path().join("models").exists());
    }
}
