//! L'installation en arrière-plan, telle que la fenêtre et le terminal la suivent : le programme (tout ou rien),
//! puis chaque élément l'un après l'autre (Visual C++ s'il manque, la reprise, FFmpeg, le moteur du chat, la dictée, Python, le modèle de
//! chat choisi). Un élément qui échoue n'arrête pas les autres : il dit sa raison et se réessaie seul. Une barre pour
//! l'ensemble, chaque élément pesé par ce qu'il télécharge ; un journal vrai (dossiers, fichiers, téléchargements).
//!
//! Le modèle de chat se choisit pendant que tout s'installe : son fichier est pris dès que le programme est là ; un
//! modèle du catalogue conseillé se télécharge à la suite des autres. Annulée, l'installation ne laisse rien : ce
//! qu'elle a posé est retiré (une installation qui était déjà là reste).

use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError};

use axolithe_core::{Annulation, Code, Probleme};
use axolithe_models::visual_cpp::VisualCpp;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::configuration::Axolithe;
use crate::disposition::{self, Disposition};
use crate::installation::{self, Choix, EtatTravail, Provenance, Suivi, Travail};
use crate::moteurs::{self, Avancee};
use crate::mots;
use crate::souvenirs;
use crate::suite::{self, Suite};

/// Ce qu'un élément pèse dans la barre quand sa taille n'est pas encore connue (mesures du premier lancement).
pub const POIDS_PROGRAMME: u64 = 300 << 20;
pub const POIDS_REPRISE: u64 = 64 << 20;
pub const POIDS_LLAMA: u64 = 578 << 20;
pub const POIDS_FFMPEG: u64 = 200 << 20;
pub const POIDS_DICTEE: u64 = 2_680 << 20;
/// La place sur le disque, plus grande que ce qui se télécharge : l'archive et ses fichiers décompressés, ensemble un
/// moment (llama.cpp pour CUDA : 578 Mo puis 805 ; FFmpeg : 198 Mo puis deux programmes d'environ 200).
const PLACE_LLAMA: u64 = 1_400 << 20;
const PLACE_FFMPEG: u64 = 600 << 20;
const VISUAL_CPP: &str = "Microsoft Visual C++";
/// Les lignes du journal gardées.
const JOURNAL: usize = 400;

/// Où en est un élément.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "etat", rename_all = "kebab-case")]
pub enum Etat {
    Attente,
    EnCours { fait: u64, total: u64 },
    Pret,
    Echec { raison: String },
}

/// Le modèle de chat choisi pendant l'installation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "genre", rename_all = "kebab-case")]
pub enum ModeleVoulu {
    /// Un fichier GGUF de l'utilisateur, et son projecteur s'il en a un.
    Fichier {
        modele: PathBuf,
        projecteur: Option<PathBuf>,
    },
    /// Un modèle du catalogue conseillé, téléchargé avec l'installation.
    Conseille {
        id: String,
    },
    /// Un modèle en ligne : déjà associé à son écran.
    EnLigne,
    PlusTard,
}

#[derive(Debug, Clone, Serialize)]
pub struct Ligne {
    pub element: Travail,
    #[serde(flatten)]
    pub etat: Etat,
    pub poids: u64,
}

/// Ce que l'écran montre.
#[derive(Debug, Clone, Serialize)]
pub struct Vue {
    pub elements: Vec<Ligne>,
    /// De 0 à 100, l'ensemble.
    pub pourcent: u64,
    pub journal: Vec<String>,
    /// Tout ce qui pouvait l'être est fait (des échecs peuvent rester).
    pub fini: bool,
    /// Le programme est installé : Axolithe peut s'ouvrir.
    pub programme: bool,
    pub annulee: bool,
    /// Le modèle de chat choisi, tel que la page l'a donné.
    pub modele: Option<ModeleVoulu>,
}

struct Interne {
    elements: Vec<Ligne>,
    journal: VecDeque<String>,
    modele: Option<ModeleVoulu>,
    modele_pris: bool,
    disposition: Option<Disposition>,
    version: Option<String>,
    /// La boucle des éléments a fini : un modèle choisi ensuite se prend seul.
    boucle_finie: bool,
    en_cours: usize,
    annulee: bool,
    /// Le dernier fichier ou téléchargement dit au journal, pour ne pas le redire.
    dernier: String,
}

pub struct Parcours {
    pub choix: Choix,
    /// D'où vient le programme ; rien quand il est déjà posé (la suite d'une installation coupée).
    provenance: Option<Provenance>,
    /// Une installation était déjà là : l'annulation ne la retire pas.
    existante: bool,
    /// Ce que ces dossiers tenaient avant elle (les créations, les modèles d'un Axolithe désinstallé) : l'annulation ne
    /// l'emporte jamais.
    creations_d_avant: bool,
    modeles_d_avant: bool,
    interne: Mutex<Interne>,
    annulation: Annulation,
    avis: Box<dyn Fn() + Send + Sync>,
    axolithe: tokio::sync::Mutex<Option<Arc<Axolithe>>>,
    /// Ce qu'il faut à Windows pour les moteurs.
    visual_cpp: VisualCpp,
    /// Le LLM conseillé choisi (sa fiche et sa version) et la machine qui l'a choisi.
    conseil: Mutex<Option<(Value, Value)>>,
    /// Le coffre des clés : celui d'`AXOLITHE_COFFRE`, sinon celui du système ; les essais en prennent un en mémoire.
    pub coffre: axolithe_core::coffre::ChoixCoffre,
}

impl Parcours {
    /// `avis` : appelé à chaque changement (l'écran le relit quand il veut).
    pub fn new(choix: Choix, provenance: Provenance, avis: Box<dyn Fn() + Send + Sync>) -> Arc<Parcours> {
        Parcours::avec_coffre(
            choix,
            provenance,
            avis,
            axolithe_core::coffre::ChoixCoffre::de_l_environnement(),
        )
    }

    pub fn avec_coffre(
        choix: Choix,
        provenance: Provenance,
        avis: Box<dyn Fn() + Send + Sync>,
        coffre: axolithe_core::coffre::ChoixCoffre,
    ) -> Arc<Parcours> {
        Parcours::avec_visual_cpp(choix, provenance, avis, coffre, VisualCpp::du_systeme())
    }

    /// `avec_coffre`, avec ce Visual C++ (les essais en prennent un faux).
    pub fn avec_visual_cpp(
        choix: Choix,
        provenance: Provenance,
        avis: Box<dyn Fn() + Send + Sync>,
        coffre: axolithe_core::coffre::ChoixCoffre,
        visual_cpp: VisualCpp,
    ) -> Arc<Parcours> {
        let existante = Disposition::depuis_dossier(&choix.emplacements.programme)
            .installation()
            .is_some();
        let poids_programme = match &provenance {
            Provenance::Locale(source) => crate::source::manifeste(source).map_or(POIDS_PROGRAMME, |m| m.taille()),
            Provenance::Canal(paquet) => paquet.taille.max(1),
        };
        let mut suivants = Vec::new();
        // En premier : la question de Windows vient pendant que l'utilisateur est là.
        if choix.moteurs && visual_cpp.manque() {
            suivants.push(Travail::VisualCpp);
        }
        if choix.ancien.is_some() {
            suivants.push(Travail::Reprise);
        }
        if choix.moteurs {
            suivants.extend([Travail::Ffmpeg, Travail::MoteurChat]);
            if choix.dictee {
                suivants.push(Travail::Dictee);
            }
            if choix.creation_possible {
                suivants.push(Travail::Python);
            }
        }
        let mut elements = vec![ligne(Travail::Programme, poids_programme)];
        elements.extend(suivants.into_iter().map(|t| ligne(t, poids_de(t, None))));
        Parcours::fait_de(choix, Some(provenance), existante, elements, avis, coffre, visual_cpp)
    }

    fn fait_de(
        choix: Choix,
        provenance: Option<Provenance>,
        existante: bool,
        elements: Vec<Ligne>,
        avis: Box<dyn Fn() + Send + Sync>,
        coffre: axolithe_core::coffre::ChoixCoffre,
        visual_cpp: VisualCpp,
    ) -> Arc<Parcours> {
        Arc::new(Parcours {
            creations_d_avant: souvenirs::rempli(&choix.emplacements.donnees),
            modeles_d_avant: souvenirs::rempli(&choix.emplacements.modeles),
            choix,
            provenance,
            existante,
            interne: Mutex::new(Interne {
                elements,
                journal: VecDeque::new(),
                modele: None,
                modele_pris: false,
                disposition: None,
                version: None,
                boucle_finie: false,
                en_cours: 0,
                annulee: false,
                dernier: String::new(),
            }),
            annulation: Annulation::new(),
            avis,
            axolithe: tokio::sync::Mutex::new(None),
            visual_cpp,
            conseil: Mutex::new(None),
            coffre,
        })
    }

    /// La suite d'une installation dont le programme est posé (`suite`) : seulement ce qui manque. Rien si elle n'est
    /// plus là.
    pub fn reprendre(
        disposition: &Disposition,
        suite: Suite,
        avis: Box<dyn Fn() + Send + Sync>,
        coffre: axolithe_core::coffre::ChoixCoffre,
    ) -> Option<Arc<Parcours>> {
        let version = disposition.actuelle()?.version;
        let mut elements = vec![Ligne {
            etat: Etat::Pret,
            ..ligne(Travail::Programme, POIDS_PROGRAMME)
        }];
        let restants = suite.restants.iter().filter(|t| **t != Travail::Programme);
        elements.extend(restants.map(|t| ligne(*t, poids_de(*t, suite.conseil.as_ref()))));
        // L'installation était déjà là : arrêter ici ne la retire jamais.
        let visual_cpp = VisualCpp::du_systeme();
        let parcours = Parcours::fait_de(suite.choix, None, true, elements, avis, coffre, visual_cpp);
        {
            let mut interne = parcours.interne();
            interne.disposition = Some(disposition.clone());
            interne.version = Some(version);
            interne.modele = suite.modele;
            interne.modele_pris = interne.elements.iter().any(|l| l.element == Travail::ModeleChat);
        }
        *parcours.conseil.lock().unwrap_or_else(PoisonError::into_inner) = suite.conseil;
        Some(parcours)
    }

    /// Ce qui reste, écrit dans l'installation à chaque pas : une coupure ne fait rien perdre.
    fn garder_la_suite(&self) {
        let (disposition, suite) = {
            let interne = self.interne();
            let Some(disposition) = interne.disposition.clone() else {
                return;
            };
            if interne.annulee {
                return;
            }
            // Un modèle en ligne est déjà associé, « Plus tard » ne demande rien : seul un fichier reste à prendre.
            let a_prendre = !interne.modele_pris || modele_attendu(&interne);
            let modele = interne
                .modele
                .clone()
                .filter(|m| a_prendre && matches!(m, ModeleVoulu::Fichier { .. } | ModeleVoulu::Conseille { .. }));
            let suite = Suite {
                choix: self.choix.clone(),
                restants: interne
                    .elements
                    .iter()
                    .filter(|l| l.etat != Etat::Pret)
                    .map(|l| l.element)
                    .collect(),
                modele,
                conseil: self.conseil.lock().unwrap_or_else(PoisonError::into_inner).clone(),
            };
            (disposition, suite)
        };
        if let Err(probleme) = suite::ecrire(&disposition, &suite) {
            tracing::warn!("suite de l'installation non notée : {probleme}");
        }
    }

    fn interne(&self) -> std::sync::MutexGuard<'_, Interne> {
        self.interne.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn vue(&self) -> Vue {
        let interne = self.interne();
        let (mut tout, mut fait) = (0u128, 0u128);
        for ligne in &interne.elements {
            tout += u128::from(ligne.poids);
            fait += match &ligne.etat {
                Etat::Attente => 0,
                Etat::EnCours { fait, total } if *total > 0 => {
                    u128::from(ligne.poids) * u128::from((*fait).min(*total)) / u128::from(*total)
                }
                Etat::EnCours { .. } => 0,
                Etat::Pret | Etat::Echec { .. } => u128::from(ligne.poids),
            };
        }
        let pourcent = (fait * 100).checked_div(tout).map_or(100, |p| p.min(100) as u64);
        let fini = interne.boucle_finie && interne.en_cours == 0;
        Vue {
            elements: interne.elements.clone(),
            pourcent: if fini { 100 } else { pourcent.min(99) },
            journal: interne.journal.iter().cloned().collect(),
            fini,
            programme: interne.version.is_some(),
            annulee: interne.annulee,
            modele: interne.modele.clone(),
        }
    }

    fn noter(&self, ligne: String) {
        {
            let mut interne = self.interne();
            interne.journal.push_back(ligne);
            while interne.journal.len() > JOURNAL {
                interne.journal.pop_front();
            }
        }
        (self.avis)();
    }

    fn poser(&self, element: Travail, etat: Etat) {
        {
            let mut interne = self.interne();
            if let Some(ligne) = interne.elements.iter_mut().find(|l| l.element == element) {
                ligne.etat = etat;
            }
        }
        (self.avis)();
    }

    /// Un téléchargement ou un fichier, dit une fois au journal.
    fn detail(&self, modele: &str, detail: &str) {
        if detail.is_empty() {
            return;
        }
        let nouveau = {
            let mut interne = self.interne();
            if interne.dernier == detail {
                false
            } else {
                interne.dernier = detail.to_string();
                true
            }
        };
        if nouveau {
            self.noter(modele.replace("{}", detail));
        }
    }

    /// L'Axolithe installé, sa base ouverte à la première demande.
    pub async fn axolithe(&self) -> Result<Arc<Axolithe>, Probleme> {
        let mut tenu = self.axolithe.lock().await;
        if let Some(axolithe) = tenu.as_ref() {
            return Ok(axolithe.clone());
        }
        let e = &self.choix.emplacements;
        let axolithe = Arc::new(Axolithe::ouvrir(&e.donnees, &e.modeles, self.coffre).await?);
        *tenu = Some(axolithe.clone());
        Ok(axolithe)
    }

    /// Commence tout, en arrière-plan.
    pub fn lancer(self: &Arc<Self>) {
        let moi = self.clone();
        tokio::spawn(async move { moi.tout().await });
    }

    async fn tout(self: Arc<Self>) {
        let e = &self.choix.emplacements;
        self.noter(mots::DOSSIER.replace("{}", &e.programme.to_string_lossy()));
        let pose = self.interne().version.is_some();
        if !pose && !self.executer(Travail::Programme).await {
            self.finir_la_boucle().await;
            return;
        }
        self.garder_la_suite();
        let suivants: Vec<Travail> = self
            .interne()
            .elements
            .iter()
            .filter(|l| l.etat != Etat::Pret)
            .map(|l| l.element)
            .collect();
        for element in suivants {
            if self.annulation.est_annulee() {
                break;
            }
            self.executer(element).await;
        }
        self.finir_la_boucle().await;
    }

    /// La fin de la boucle : le modèle choisi entre-temps se prend, puis un modèle choisi plus tard se prendra seul.
    async fn finir_la_boucle(self: &Arc<Self>) {
        loop {
            let a_prendre = {
                let mut interne = self.interne();
                let pret = interne.version.is_some() && !interne.modele_pris && interne.modele.is_some();
                if !pret || self.annulation.est_annulee() {
                    interne.boucle_finie = true;
                    None
                } else {
                    interne.modele_pris = true;
                    interne.modele.clone()
                }
            };
            match a_prendre {
                Some(modele) => self.prendre_le_modele(modele).await,
                None => break,
            }
        }
        (self.avis)();
    }

    /// Le modèle de chat choisi à son écran ; pris tout de suite si le reste est déjà fait.
    pub fn choisir_modele(self: &Arc<Self>, modele: ModeleVoulu, conseil: Option<(Value, Value)>) {
        *self.conseil.lock().unwrap_or_else(PoisonError::into_inner) = conseil.clone();
        let seul = {
            let mut interne = self.interne();
            interne.modele = Some(modele.clone());
            interne.modele_pris = false;
            if let (ModeleVoulu::Conseille { .. }, Some((_, version))) = (&modele, &conseil) {
                interne.elements.retain(|l| l.element != Travail::ModeleChat);
                interne
                    .elements
                    .push(ligne(Travail::ModeleChat, octets_du_conseil(version)));
            } else {
                interne.elements.retain(|l| l.element != Travail::ModeleChat);
            }
            if interne.boucle_finie && interne.version.is_some() {
                interne.boucle_finie = false;
                interne.modele_pris = true;
                true
            } else {
                false
            }
        };
        self.garder_la_suite();
        if seul {
            let moi = self.clone();
            tokio::spawn(async move {
                moi.prendre_le_modele(modele).await;
                moi.finir_la_boucle().await;
            });
        }
        (self.avis)();
    }

    async fn prendre_le_modele(self: &Arc<Self>, modele: ModeleVoulu) {
        match modele {
            ModeleVoulu::Fichier { modele, projecteur } => {
                let fait = match self.axolithe().await {
                    Ok(axolithe) => axolithe.modele_local(&modele, projecteur.as_deref()).await,
                    Err(probleme) => Err(probleme),
                };
                match fait {
                    Ok(()) => {
                        self.garder_la_suite();
                        self.noter(mots::MODELE_PRIS.replace("{}", &modele.to_string_lossy()));
                    }
                    Err(probleme) => self.noter(mots::ECHEC.replace("{}", &probleme.texte())),
                }
            }
            ModeleVoulu::Conseille { .. } => {
                self.executer(Travail::ModeleChat).await;
            }
            ModeleVoulu::EnLigne | ModeleVoulu::PlusTard => {}
        }
    }

    /// Réessaie un élément qui a échoué (le programme : toute l'installation).
    pub fn reessayer(self: &Arc<Self>, element: Travail) {
        let moi = self.clone();
        if element == Travail::Programme {
            {
                let mut interne = self.interne();
                interne.boucle_finie = false;
                for ligne in &mut interne.elements {
                    ligne.etat = Etat::Attente;
                }
            }
            tokio::spawn(async move { moi.tout().await });
            return;
        }
        {
            let mut interne = self.interne();
            if interne.boucle_finie {
                interne.boucle_finie = false;
            }
        }
        let elements = self.a_refaire(element);
        // Dits en attente tout de suite : aucun ne se redemande pendant que celui d'avant se fait.
        for un in &elements {
            self.poser(*un, Etat::Attente);
        }
        tokio::spawn(async move {
            for element in elements {
                // Sans Visual C++, les moteurs qui attendaient après lui échoueraient pareil.
                if !moi.executer(element).await && element == Travail::VisualCpp {
                    break;
                }
            }
            moi.finir_la_boucle().await;
        });
    }

    /// Ce que « Réessayer » refait. Visual C++ raté, un moteur ne pourrait pas s'ouvrir : « Réessayer » sur lui ou sur
    /// l'un d'eux le redemande d'abord, puis refait les moteurs ratés.
    fn a_refaire(&self, element: Travail) -> Vec<Travail> {
        let interne = self.interne();
        let rate = |ligne: &&Ligne| matches!(ligne.etat, Etat::Echec { .. });
        let moteur = |t: Travail| matches!(t, Travail::MoteurChat | Travail::Dictee | Travail::Python);
        let sans_visual_cpp = interne
            .elements
            .iter()
            .filter(rate)
            .any(|l| l.element == Travail::VisualCpp);
        if !sans_visual_cpp || !(element == Travail::VisualCpp || moteur(element)) {
            return vec![element];
        }
        let rates = interne.elements.iter().filter(rate).map(|l| l.element);
        std::iter::once(Travail::VisualCpp)
            .chain(rates.filter(|t| moteur(*t)))
            .collect()
    }

    /// Celui des moteurs : quand Visual C++ a sa propre ligne, eux ne demandent rien à Windows. Une seule question.
    fn visual_cpp_des_moteurs(&self) -> VisualCpp {
        let sa_ligne = self.interne().elements.iter().any(|l| l.element == Travail::VisualCpp);
        if sa_ligne {
            self.visual_cpp.sans_demander()
        } else {
            self.visual_cpp.clone()
        }
    }

    /// Un llama-server choisi à la main : le moteur du chat est prêt.
    pub async fn localiser_le_moteur(&self, chemin: PathBuf) -> Result<(), Probleme> {
        self.axolithe().await?.moteur_choisi(&chemin).await?;
        self.noter(mots::MOTEUR_CHOISI.replace("{}", &chemin.to_string_lossy()));
        self.poser(Travail::MoteurChat, Etat::Pret);
        self.garder_la_suite();
        Ok(())
    }

    /// Fait un élément ; vrai s'il est prêt.
    async fn executer(self: &Arc<Self>, element: Travail) -> bool {
        self.interne().en_cours += 1;
        self.poser(element, Etat::EnCours { fait: 0, total: 0 });
        let mut faites = 0;
        let fait = loop {
            match self.faire(element).await {
                // (Le programme a déjà ses reprises : `source::telecharger`.)
                Err(probleme)
                    if element != Travail::Programme
                        && crate::source::se_reprend(&probleme, faites, &self.annulation).await =>
                {
                    faites += 1;
                }
                fait => break fait,
            }
        };
        self.interne().en_cours -= 1;
        match fait {
            Ok(()) => {
                self.poser(element, Etat::Pret);
                self.garder_la_suite();
                true
            }
            Err(probleme) => {
                let raison = probleme.texte();
                if probleme.code != Code::InstallationArretee {
                    self.noter(mots::ECHEC.replace("{}", &raison));
                }
                self.poser(element, Etat::Echec { raison });
                false
            }
        }
    }

    fn avancee(self: &Arc<Self>, element: Travail, modele: &'static str) -> impl Fn(u64, u64, String) + Send + Sync {
        let moi = self.clone();
        move |fait, total, detail| {
            moi.detail(modele, &detail);
            let change = {
                let mut interne = moi.interne();
                match interne.elements.iter_mut().find(|l| l.element == element) {
                    Some(ligne) => {
                        let neuf = Etat::EnCours { fait, total };
                        let change = ligne.etat != neuf;
                        ligne.etat = neuf;
                        change
                    }
                    None => false,
                }
            };
            if change {
                (moi.avis)();
            }
        }
    }

    async fn faire(self: &Arc<Self>, element: Travail) -> Result<(), Probleme> {
        let e = self.choix.emplacements.clone();
        let annulation = &self.annulation;
        let version = || {
            let interne = self.interne();
            interne
                .disposition
                .as_ref()
                .zip(interne.version.as_ref())
                .map(|(d, v)| d.version(v))
                .unwrap_or_default()
        };
        match element {
            Travail::Programme => {
                let Some(provenance) = &self.provenance else {
                    return Ok(());
                };
                let suivi = SuiviDuProgramme { parcours: self.clone() };
                let (disposition, version) =
                    installation::installer_le_programme(&self.choix, provenance, &suivi).await?;
                let mut interne = self.interne();
                interne.disposition = Some(disposition);
                interne.version = Some(version.to_string());
                Ok(())
            }
            Travail::VisualCpp => {
                let avancee = self.avancee(element, mots::TELECHARGEMENT);
                self.detail(mots::TELECHARGEMENT, VISUAL_CPP);
                moteurs::installer_visual_cpp(&self.visual_cpp, annulation, &avancee as Avancee<'_>).await?;
                self.noter(mots::PRET.replace("{}", VISUAL_CPP));
                Ok(())
            }
            Travail::Reprise => {
                let ancien = self.choix.ancien.clone().unwrap_or_default();
                let programme = version().join(disposition::nom_programme());
                let configuration = e.configuration_redirigee.then(|| e.configuration.clone());
                let donnees = e.donnees.clone();
                let rapport = tokio::task::spawn_blocking(move || {
                    crate::reprise::reprendre(&programme, &ancien, &donnees, configuration.as_deref())
                })
                .await
                .map_err(Probleme::interne)??;
                for ligne in crate::reprise::en_clair(&rapport) {
                    self.noter(format!("{} : {}", ligne.nom, ligne.detail));
                }
                Ok(())
            }
            Travail::Ffmpeg => {
                let avancee = self.avancee(element, mots::TELECHARGEMENT);
                self.detail(mots::TELECHARGEMENT, "FFmpeg");
                let version = moteurs::installer_ffmpeg(&e.donnees, annulation, &avancee as Avancee<'_>).await?;
                self.noter(mots::PRET.replace("{}", &format!("FFmpeg {version}")));
                Ok(())
            }
            Travail::MoteurChat => {
                let avancee = self.avancee(element, mots::TELECHARGEMENT);
                let visual_cpp = self.visual_cpp_des_moteurs();
                let (nom, chemin) =
                    moteurs::installer_llama(&e.donnees, visual_cpp, annulation, &avancee as Avancee<'_>).await?;
                self.axolithe().await?.moteur_du_chat(&chemin).await?;
                self.noter(mots::PRET.replace("{}", &nom));
                Ok(())
            }
            Travail::Dictee => {
                let avancee = self.avancee(element, mots::TELECHARGEMENT);
                let visual_cpp = self.visual_cpp_des_moteurs();
                moteurs::installer_dictee(
                    &version(),
                    &e.donnees,
                    &e.modeles,
                    visual_cpp,
                    annulation,
                    &avancee as Avancee<'_>,
                )
                .await?;
                self.noter(mots::PRET.replace("{}", "Qwen3-ASR"));
                Ok(())
            }
            Travail::Python => {
                let avancee = self.avancee(element, mots::PYTHON);
                let visual_cpp = self.visual_cpp_des_moteurs();
                moteurs::preparer_python(&version(), &e.donnees, visual_cpp, annulation, &avancee as Avancee<'_>)
                    .await?;
                self.noter(mots::PRET.replace("{}", "Python"));
                Ok(())
            }
            Travail::ModeleChat => {
                let conseil = self.conseil.lock().unwrap_or_else(PoisonError::into_inner).clone();
                let Some((modele, version)) = conseil else {
                    return Ok(());
                };
                let avancee = self.avancee(element, mots::TELECHARGEMENT);
                let axolithe = self.axolithe().await?;
                let (chemin, projecteur) = moteurs::telecharger_conseil(
                    &modele,
                    &version,
                    &e.modeles,
                    axolithe.coffre.clone(),
                    annulation,
                    &avancee as Avancee<'_>,
                )
                .await?;
                let projecteur = (!projecteur.as_os_str().is_empty()).then_some(projecteur);
                axolithe.modele_local(&chemin, projecteur.as_deref()).await?;
                self.noter(mots::MODELE_PRIS.replace("{}", &chemin.to_string_lossy()));
                Ok(())
            }
        }
    }

    /// S'arrête là où elle en est : rien n'est retiré, l'installeur rouvert la reprend (le journal du programme, ou la
    /// suite). Ce qui ne veut pas s'arrêter en `delai` ne retient pas la fenêtre.
    pub async fn suspendre(self: &Arc<Self>, delai: std::time::Duration) {
        self.annulation.annuler();
        let fin = std::time::Instant::now() + delai;
        while self.interne().en_cours > 0 && std::time::Instant::now() < fin {
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
        self.garder_la_suite();
        // La base relâchée : rien ne reste ouvert.
        drop(self.axolithe.lock().await.take());
    }

    /// Annule : tout s'arrête, puis ce qui a été posé est retiré (une installation d'avant reste). Rend ce qui n'a
    /// pas pu l'être.
    pub async fn annuler(self: &Arc<Self>) -> Vec<String> {
        self.annulation.annuler();
        while self.interne().en_cours > 0 {
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
        let mut restes = Vec::new();
        let axolithe = self.axolithe.lock().await.take();
        if let Some(axolithe) = axolithe {
            if !self.existante && !self.creations_d_avant {
                axolithe.oublier_les_comptes().await;
            }
            drop(axolithe);
        }
        let programme = self.choix.emplacements.programme.clone();
        let disposition = Disposition::depuis_dossier(&programme);
        if installation::interrompue(&programme).is_some() {
            restes.extend(installation::annuler_interrompue(&programme));
        } else if !self.existante
            && let Some(posee) = disposition.installation()
        {
            let donnees = posee.donnees_creees && !self.creations_d_avant;
            let modeles = posee.modeles_crees && !self.modeles_d_avant;
            match crate::entretien::desinstaller(&disposition, donnees, modeles) {
                Ok(fait) => restes.extend(fait.restes),
                Err(probleme) => restes.push(probleme.texte()),
            }
        }
        self.interne().annulee = true;
        (self.avis)();
        restes
    }
}

/// Un modèle qui se télécharge n'est pris qu'une fois son fichier là.
fn modele_attendu(interne: &Interne) -> bool {
    interne
        .elements
        .iter()
        .any(|l| l.element == Travail::ModeleChat && l.etat != Etat::Pret)
}

/// Le poids d'un élément repris : ce qu'il télécharge.
fn poids_de(element: Travail, conseil: Option<&(Value, Value)>) -> u64 {
    match element {
        Travail::Programme => POIDS_PROGRAMME,
        Travail::VisualCpp => axolithe_models::visual_cpp::POIDS,
        Travail::Reprise => POIDS_REPRISE,
        Travail::Ffmpeg => POIDS_FFMPEG,
        Travail::MoteurChat => POIDS_LLAMA,
        Travail::Dictee => POIDS_DICTEE,
        Travail::Python => {
            let os = axolithe_engines::python::environnement::Systeme::courant().os;
            axolithe_engines::python::environnement::octets_a_telecharger(os).max(1)
        }
        Travail::ModeleChat => conseil.map_or(1, |(_, version)| octets_du_conseil(version)),
    }
}

/// Ce que pèse un modèle conseillé, avec son projecteur.
fn octets_du_conseil(version: &Value) -> u64 {
    axolithe_models::conseil::fichiers_de(version)
        .iter()
        .map(|(_, source)| source["size"].as_u64().unwrap_or(0))
        .sum::<u64>()
        .max(1)
}

fn ligne(element: Travail, poids: u64) -> Ligne {
    Ligne {
        element,
        etat: Etat::Attente,
        poids,
    }
}

/// Le programme dit son avancée au parcours : chaque fichier extrait au journal.
struct SuiviDuProgramme {
    parcours: Arc<Parcours>,
}

impl Suivi for SuiviDuProgramme {
    fn dire(&self, travail: Travail, etat: EtatTravail) {
        match etat {
            EtatTravail::EnCours { fait, total, detail } => {
                let modele = if detail.is_empty() {
                    mots::TELECHARGEMENT
                } else {
                    mots::EXTRACTION
                };
                let detail = if detail.is_empty() {
                    mots::LE_PROGRAMME.to_string()
                } else {
                    detail
                };
                (self.parcours.avancee(travail, modele))(fait, total, detail);
            }
            EtatTravail::Pret { .. } => {}
        }
    }

    fn arrete(&self) -> bool {
        self.parcours.annulation.est_annulee()
    }
}

/// La place qu'Axolithe prendra, disque par disque : `(disque, besoin, libre, total)`.
pub fn place(choix: &Choix, programme: u64, reprise: u64) -> Vec<(String, u64, u64, u64)> {
    let e = &choix.emplacements;
    let python = if choix.creation_possible {
        axolithe_engines::python::environnement::place_prise(
            axolithe_engines::python::environnement::Systeme::courant().os,
        )
    } else {
        0
    };
    let moteurs = if choix.moteurs {
        PLACE_LLAMA + PLACE_FFMPEG + python
    } else {
        0
    };
    let mut besoins: Vec<(PathBuf, u64)> =
        vec![(e.programme.clone(), programme), (e.donnees.clone(), moteurs + reprise)];
    if choix.dictee && choix.moteurs {
        besoins.push((e.modeles.clone(), POIDS_DICTEE));
    }
    let mut disques: Vec<(String, u64, u64, u64)> = Vec::new();
    for (dossier, besoin) in besoins {
        let disque = installation::disque_de(&dossier);
        let (libre, total) = crate::machine::place_libre(&dossier).unwrap_or((0, 0));
        match disques.iter_mut().find(|d| d.0 == disque) {
            Some(d) => d.1 += besoin,
            None => disques.push((disque, besoin, libre, total)),
        }
    }
    disques
}

#[cfg(test)]
mod essais;
