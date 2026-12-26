//! Microsoft Visual C++ : les moteurs (llama.cpp, PyTorch) s'en servent, un Windows neuf ne l'a pas. Une seule pièce pour
//! l'installateur et le programme : manque-t-il ; sinon le fichier officiel de Microsoft, téléchargé, sa signature
//! vérifiée avant d'être lancé, posé sans fenêtre à lui (Windows demande l'accord de l'utilisateur : c'est la seule
//! question), puis relu. Rien sous Linux ni Mac, où il ne manque jamais.

mod systeme;

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};

use axolithe_core::{Annulation, Code, Probleme};
use futures_util::future::BoxFuture;

pub use systeme::Systeme;

/// L'adresse permanente de la dernière version, x64 et ARM64 ensemble (learn.microsoft.com, « Latest supported Visual
/// C++ Redistributable downloads », lue le 26/12/2026 : elle a changé avec Visual Studio 2026).
pub const ADRESSE: &str = "https://aka.ms/vc14/vc_redist.x64.exe";
const FICHIER: &str = "vc_redist.x64.exe";
/// Ce qu'il pèse environ, pour la barre de l'installateur avant que son serveur ne le dise.
pub const POIDS: u64 = 25 << 20;
/// Plus gros, ce n'est pas lui.
const TAILLE_MAX: u64 = 200 << 20;
/// Le nom que porte la signature de Microsoft sur ce fichier.
const SIGNATAIRE: &str = "Microsoft Corporation";
/// « Réussi, un redémarrage le finit » (3010), « un redémarrage est lancé » (1641), de Windows Installer. Ses autres codes
/// (posé, déjà plus récent : 1638, refusé : 1602) ne décident rien : ce qui compte est relu.
const REDEMARRAGE: [i32; 2] = [3010, 1641];

/// Ce que l'ordinateur fait pour lui (faux dans les essais).
pub trait Poste: Send + Sync {
    /// Une de ses bibliothèques n'est pas là.
    fn manque(&self) -> bool;
    /// Le nom de qui a signé ce fichier ; rien : pas signé, changé depuis, ou d'une signature à laquelle Windows ne se
    /// fie pas.
    fn signataire(&self, fichier: &Path) -> BoxFuture<'static, Option<String>>;
    /// Le lance sans fenêtre à lui et l'attend : son code de sortie ; rien : il n'a pas démarré.
    fn poser(&self, fichier: &Path) -> BoxFuture<'static, Option<i32>>;
}

/// Où il en est.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pas {
    /// `total` : 0 tant que le serveur ne l'a pas dit.
    Telechargement { recus: u64, total: u64 },
    /// Windows demande son accord, puis il se pose.
    Accord,
}

impl Pas {
    /// La phrase à montrer pendant ce pas.
    pub fn texte(self) -> String {
        let code = match self {
            Pas::Telechargement { .. } => Code::VisualCppTelechargement,
            Pas::Accord => Code::VisualCppAccord,
        };
        Probleme::new(code).texte()
    }
}

/// Une demande à la fois : ceux qui attendaient pendant l'une prennent sa réponse, Windows ne redemande rien.
#[derive(Default)]
struct Tour {
    finies: AtomicU64,
    refus: Arc<tokio::sync::Mutex<Option<Probleme>>>,
}

#[derive(Clone)]
pub struct VisualCpp {
    adresse: String,
    /// Où le fichier attend d'être lancé : effacé ensuite.
    dossier: PathBuf,
    poste: Arc<dyn Poste>,
    tour: Arc<Tour>,
    demande: bool,
}

impl VisualCpp {
    pub fn new(adresse: String, dossier: PathBuf, poste: Arc<dyn Poste>) -> Self {
        VisualCpp {
            adresse,
            dossier,
            poste,
            tour: Arc::default(),
            demande: true,
        }
    }

    /// Celui de cet ordinateur, le même pour tout le programme.
    pub fn du_systeme() -> Self {
        static UN: OnceLock<VisualCpp> = OnceLock::new();
        UN.get_or_init(|| {
            let dossier = std::env::temp_dir().join("axolithe-visual-cpp");
            VisualCpp::new(ADRESSE.into(), dossier, Arc::new(Systeme))
        })
        .clone()
    }

    /// Le même, qui ne pose rien et ne demande rien : qu'il manque est seulement dit, avec pourquoi la dernière fois.
    pub fn sans_demander(&self) -> Self {
        VisualCpp {
            demande: false,
            ..self.clone()
        }
    }

    pub fn manque(&self) -> bool {
        self.poste.manque()
    }

    /// Le pose s'il manque. Arrêté par `annulation`, le téléchargement s'arrête ; lancé, il finit de lui-même.
    pub async fn assurer(&self, annulation: &Annulation, dire: &(dyn Fn(Pas) + Send + Sync)) -> Result<(), Probleme> {
        if !self.manque() {
            return Ok(());
        }
        if !self.demande {
            let dernier = self.tour.refus.try_lock().ok().and_then(|refus| refus.clone());
            return Err(dernier.unwrap_or_else(|| Probleme::new(Code::VisualCppNonInstalle)));
        }
        let arrete = || Probleme::new(Code::TelechargementArrete);
        let avant = self.tour.finies.load(Ordering::SeqCst);
        let mut refus = tokio::select! {
            () = annulation.annulee() => return Err(arrete()),
            refus = self.tour.refus.clone().lock_owned() => refus,
        };
        if !self.manque() {
            return Ok(());
        }
        if self.tour.finies.load(Ordering::SeqCst) != avant
            && let Some(refus) = refus.clone()
        {
            return Err(refus);
        }
        let fichier = match self.telecharger(annulation, dire).await {
            Ok(fichier) => fichier,
            Err(probleme) => {
                // Sa réponse aussi à ceux qui attendaient ; arrêté par celui-ci seul, un autre essaie.
                if probleme.code != Code::TelechargementArrete {
                    *refus = Some(probleme.clone());
                    self.tour.finies.fetch_add(1, Ordering::SeqCst);
                }
                return Err(probleme);
            }
        };
        dire(Pas::Accord);
        // À part : un démarrage abandonné ne coupe pas une installation, et la demande suivante attend sa fin.
        let moi = self.clone();
        let pose = tokio::spawn(async move {
            let resultat = moi.verifier_et_poser(&fichier).await;
            let _ = std::fs::remove_file(&fichier);
            let _ = std::fs::remove_dir(&moi.dossier);
            *refus = resultat.clone().err();
            moi.tour.finies.fetch_add(1, Ordering::SeqCst);
            resultat
        });
        tokio::select! {
            () = annulation.annulee() => Err(arrete()),
            resultat = pose => resultat.map_err(Probleme::interne)?,
        }
    }

    async fn telecharger(
        &self,
        annulation: &Annulation,
        dire: &(dyn Fn(Pas) + Send + Sync),
    ) -> Result<PathBuf, Probleme> {
        let demande = axolithe_net::Demande {
            adresse: self.adresse.clone(),
            vers: self.dossier.join(FICHIER),
            // L'adresse mène à la dernière version : ni taille ni empreinte d'avance, sa signature la vérifie.
            taille_max: Some(TAILLE_MAX),
            ..axolithe_net::Demande::default()
        };
        let progression = |avancee: axolithe_net::Avancee| {
            dire(Pas::Telechargement {
                recus: avancee.recus,
                total: avancee.total.unwrap_or(0),
            });
        };
        progression(axolithe_net::Avancee {
            recus: 0,
            total: None,
            source_repondue: false,
        });
        match axolithe_net::telecharger(&demande, progression, annulation).await {
            Ok(_) => Ok(demande.vers),
            Err(probleme) if matches!(probleme.code, Code::TelechargementArrete | Code::DisquePlein) => Err(probleme),
            Err(probleme) => {
                tracing::warn!("Visual C++ non téléchargé : {probleme}");
                Err(Probleme::new(Code::VisualCppNonTelecharge).cause(probleme))
            }
        }
    }

    async fn verifier_et_poser(&self, fichier: &Path) -> Result<(), Probleme> {
        // Tenu en lecture de la vérification au lancement : personne ne peut le changer entre les deux.
        let tenu = tenir(fichier).map_err(|erreur| axolithe_net::disque(erreur, FICHIER))?;
        let signataire = self.poste.signataire(fichier).await;
        if signataire.as_deref() != Some(SIGNATAIRE) {
            tracing::warn!("Visual C++ non lancé : signé par {signataire:?}");
            return Err(Probleme::new(Code::VisualCppNonSigne));
        }
        let code = self.poste.poser(fichier).await;
        drop(tenu);
        if !self.manque() {
            return Ok(());
        }
        tracing::warn!("Visual C++ toujours absent après son installation, code {code:?}");
        if code.is_some_and(|code| REDEMARRAGE.contains(&code)) {
            Err(Probleme::new(Code::VisualCppARedemarrer))
        } else {
            Err(Probleme::new(Code::VisualCppNonInstalle))
        }
    }
}

/// Ouvert en lecture, et sous Windows personne d'autre ne peut l'écrire, le renommer ni l'effacer tant qu'il l'est.
fn tenir(fichier: &Path) -> std::io::Result<std::fs::File> {
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        /// `FILE_SHARE_READ` : les autres ne peuvent que le lire.
        const LECTURE_SEULE: u32 = 1;
        options.share_mode(LECTURE_SEULE);
    }
    options.open(fichier)
}

#[cfg(test)]
mod essais;
