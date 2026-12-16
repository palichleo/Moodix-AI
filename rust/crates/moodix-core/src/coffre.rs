//! Le coffre des clés : le jeton Hugging Face, les clés des fournisseurs distants (OpenRouter, Claude, Runware, un
//! autre service « compatible OpenAI ») et le compte ChatGPT. Rangées dans le coffre du système (Gestionnaire d'identification sous Windows,
//! Trousseau sous Mac, Secret Service sous Linux), sous le service « Moodix », une entrée par clé.
//!
//! Sans coffre du système (un Linux sans Secret Service) : `cles.json` du dossier des données, lisible par
//! l'utilisateur seul (0600 sous Linux et Mac ; sous Windows, le fichier hérite des droits du dossier de
//! l'utilisateur), et `Lieu::Fichier` le dit pour que Paramètres l'écrive en clair. Une clé ne va jamais dans la
//! base, ni au journal, ni à la page : la page apprend seulement qu'il y en a une.
//!
//! Les essais utilisent `CoffreEnMemoire` : jamais le coffre réel de l'utilisateur.

use std::collections::HashMap;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};

use serde_json::{Map, Value};
use uuid::Uuid;

use crate::fichiers::ecrire_entier;
use crate::{Code, Probleme};

/// Le service sous lequel Moodix range ses clés dans le coffre du système.
pub const SERVICE: &str = "Moodix";

/// Les clés que Moodix garde : une liste fermée.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum NomDeCle {
    /// Le jeton de lecture Hugging Face (les modèles à licence acceptée sur un compte).
    HuggingFace,
    /// La clé de la connexion OpenRouter du chat (celle que sa connexion a faite, ou collée).
    OpenRouter,
    /// La clé de la Claude Console.
    Claude,
    Runware,
    /// Le compte ChatGPT : ses jetons de connexion et son enregistrement, en un JSON.
    ChatGpt,
    /// La clé d'une autre connexion du chat (« Autre service » : un serveur « compatible OpenAI »).
    Connexion(Uuid),
}

impl NomDeCle {
    /// Le nom de l'entrée dans le coffre et dans `cles.json`.
    pub fn nom(self) -> String {
        match self {
            NomDeCle::HuggingFace => "huggingface".into(),
            NomDeCle::OpenRouter => "openrouter".into(),
            NomDeCle::Claude => "claude".into(),
            NomDeCle::Runware => "runware".into(),
            NomDeCle::ChatGpt => "chatgpt".into(),
            NomDeCle::Connexion(id) => format!("connexion-{id}"),
        }
    }

    /// La clé d'une connexion du chat : celle de son fournisseur pour Claude et OpenRouter (une connexion chacun),
    /// la sienne pour un autre service. ChatGPT n'a pas de clé (son compte est à part) : rien.
    pub fn de_connexion(preset: &str, id: Uuid) -> Option<NomDeCle> {
        match preset {
            "claude" => Some(NomDeCle::Claude),
            "openrouter" => Some(NomDeCle::OpenRouter),
            "chatgpt" => None,
            _ => Some(NomDeCle::Connexion(id)),
        }
    }
}

/// Une clé d'API telle que l'utilisateur l'a collée (`apiKey`) : un texte de 4 096 unités au plus, sans caractère de
/// contrôle ; sans ses blancs autour ni « Bearer » devant ; sans blanc dedans.
pub fn cle_d_api(valeur: &str) -> Result<String, Probleme> {
    if crate::json::longueur(valeur) > 4096 || valeur.chars().any(|c| c <= '\u{1f}' || c == '\u{7f}') {
        return Err(Probleme::new(Code::CleInvalide));
    }
    let cle = crate::json::sans_espaces_autour(valeur);
    let cle = match (cle.get(..6), cle.get(6..)) {
        (Some(debut), Some(reste))
            if debut.eq_ignore_ascii_case("bearer") && reste.starts_with(crate::json::espace) =>
        {
            reste.trim_start_matches(crate::json::espace)
        }
        _ => cle,
    };
    if cle.chars().any(crate::json::espace) {
        return Err(Probleme::new(Code::CleAvecEspace));
    }
    Ok(cle.to_string())
}

/// Où les clés sont gardées, pour que Paramètres le dise.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Lieu {
    Systeme,
    /// Le repli : un fichier des données.
    Fichier(PathBuf),
    /// Les essais.
    Memoire,
}

/// Un coffre : lire, écrire, effacer une clé. Appels bloquants (le coffre du système parle au système) : à faire
/// hors du fil des demandes (`spawn_blocking`).
pub trait Coffre: Send + Sync {
    fn lire(&self, cle: NomDeCle) -> Result<Option<String>, Probleme>;
    fn ecrire(&self, cle: NomDeCle, valeur: &str) -> Result<(), Probleme>;
    /// Effacer une clé absente n'est pas une erreur.
    fn effacer(&self, cle: NomDeCle) -> Result<(), Probleme>;
    fn lieu(&self) -> Lieu;
}

/// Où les clés sont gardées (moodix_core::coffre).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChoixCoffre {
    /// Le coffre du système, ou cles.json sans lui.
    Systeme,
    /// Un coffre qui oublie tout à l'arrêt : les essais, jamais le coffre réel de l'utilisateur.
    Memoire,
    /// `cles.json` du dossier des données (le repli sans coffre du système) : le juge, dont la reprise et le
    /// serveur sont deux processus qui partagent les clés d'un dossier de travail.
    Fichier,
}

impl ChoixCoffre {
    /// `MOODIX_COFFRE` : `memoire`, `fichier`, sinon le coffre du système.
    pub fn de_l_environnement() -> Self {
        match std::env::var("MOODIX_COFFRE").as_deref() {
            Ok("memoire") => ChoixCoffre::Memoire,
            Ok("fichier") => ChoixCoffre::Fichier,
            Ok(_) | Err(_) => ChoixCoffre::Systeme,
        }
    }

    /// Le coffre choisi, pour le dossier des données `donnees` (appel bloquant : le coffre du système).
    pub fn ouvrir(self, donnees: &Path) -> Arc<dyn Coffre> {
        match self {
            ChoixCoffre::Systeme => ouvrir(donnees),
            ChoixCoffre::Memoire => Arc::new(CoffreEnMemoire::default()),
            ChoixCoffre::Fichier => Arc::new(CoffreFichier::new(donnees.join("cles.json"))),
        }
    }
}

/// Le coffre du système si le système en a un, sinon `cles.json` du dossier des données.
pub fn ouvrir(donnees: &Path) -> Arc<dyn Coffre> {
    match keyring::Entry::store_status() {
        Ok(()) => Arc::new(CoffreSysteme),
        Err(erreur) => {
            tracing::warn!("Coffre du système indisponible ({erreur}) : les clés vont dans cles.json");
            Arc::new(CoffreFichier::new(donnees.join("cles.json")))
        }
    }
}

/// Le coffre du système (bibliothèque `keyring`).
pub struct CoffreSysteme;

impl CoffreSysteme {
    fn entree(cle: NomDeCle) -> Result<keyring::Entry, Probleme> {
        keyring::Entry::new(SERVICE, &cle.nom()).map_err(Probleme::interne)
    }
}

impl Coffre for CoffreSysteme {
    fn lire(&self, cle: NomDeCle) -> Result<Option<String>, Probleme> {
        match Self::entree(cle)?.get_password() {
            Ok(valeur) => Ok(Some(valeur)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(erreur) => Err(Probleme::interne(erreur)),
        }
    }

    fn ecrire(&self, cle: NomDeCle, valeur: &str) -> Result<(), Probleme> {
        Self::entree(cle)?.set_password(valeur).map_err(Probleme::interne)
    }

    fn effacer(&self, cle: NomDeCle) -> Result<(), Probleme> {
        match Self::entree(cle)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(erreur) => Err(Probleme::interne(erreur)),
        }
    }

    fn lieu(&self) -> Lieu {
        Lieu::Systeme
    }
}

/// Le repli : `cles.json`, `{ "<nom>": "<valeur>" }`, réécrit en entier à chaque changement.
pub struct CoffreFichier {
    chemin: PathBuf,
    verrou: Mutex<()>,
}

impl CoffreFichier {
    pub fn new(chemin: PathBuf) -> Self {
        CoffreFichier {
            chemin,
            verrou: Mutex::new(()),
        }
    }

    fn lire_tout(&self) -> Result<Map<String, Value>, Probleme> {
        match std::fs::read(&self.chemin) {
            Ok(octets) => match serde_json::from_slice(&octets) {
                Ok(Value::Object(cles)) => Ok(cles),
                // Un fichier abîmé ne se devine pas : aucune clé lue, et le journal le dit.
                Ok(_) | Err(_) => {
                    tracing::warn!("cles.json ne se lit pas : aucune clé lue");
                    Ok(Map::new())
                }
            },
            Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => Ok(Map::new()),
            Err(erreur) => Err(Probleme::interne(erreur)),
        }
    }

    fn ecrire_tout(&self, cles: &Map<String, Value>) -> Result<(), Probleme> {
        let texte = serde_json::to_vec(cles).map_err(Probleme::interne)?;
        ecrire_entier(&self.chemin, &texte).map_err(Probleme::interne)?;
        restreindre(&self.chemin).map_err(Probleme::interne)
    }

    fn changer(&self, changer: impl FnOnce(&mut Map<String, Value>)) -> Result<(), Probleme> {
        let _tenu = self.verrou.lock().unwrap_or_else(PoisonError::into_inner);
        let mut cles = self.lire_tout()?;
        changer(&mut cles);
        self.ecrire_tout(&cles)
    }
}

/// Le fichier lisible par l'utilisateur seul.
#[cfg(unix)]
fn restreindre(chemin: &Path) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(chemin, std::fs::Permissions::from_mode(0o600))
}

/// Sous Windows, le dossier des données est celui de l'utilisateur : le fichier en hérite les droits.
#[cfg(not(unix))]
fn restreindre(_chemin: &Path) -> io::Result<()> {
    Ok(())
}

impl Coffre for CoffreFichier {
    fn lire(&self, cle: NomDeCle) -> Result<Option<String>, Probleme> {
        let _tenu = self.verrou.lock().unwrap_or_else(PoisonError::into_inner);
        Ok(self
            .lire_tout()?
            .get(&cle.nom())
            .and_then(Value::as_str)
            .map(str::to_string))
    }

    fn ecrire(&self, cle: NomDeCle, valeur: &str) -> Result<(), Probleme> {
        self.changer(|cles| {
            cles.insert(cle.nom(), Value::String(valeur.into()));
        })
    }

    fn effacer(&self, cle: NomDeCle) -> Result<(), Probleme> {
        self.changer(|cles| {
            cles.remove(&cle.nom());
        })
    }

    fn lieu(&self) -> Lieu {
        Lieu::Fichier(self.chemin.clone())
    }
}

/// Un coffre qui oublie tout à l'arrêt : les essais, le juge.
#[derive(Default)]
pub struct CoffreEnMemoire {
    cles: Mutex<HashMap<NomDeCle, String>>,
}

impl Coffre for CoffreEnMemoire {
    fn lire(&self, cle: NomDeCle) -> Result<Option<String>, Probleme> {
        Ok(self
            .cles
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(&cle)
            .cloned())
    }

    fn ecrire(&self, cle: NomDeCle, valeur: &str) -> Result<(), Probleme> {
        self.cles
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(cle, valeur.into());
        Ok(())
    }

    fn effacer(&self, cle: NomDeCle) -> Result<(), Probleme> {
        self.cles.lock().unwrap_or_else(PoisonError::into_inner).remove(&cle);
        Ok(())
    }

    fn lieu(&self) -> Lieu {
        Lieu::Memoire
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn en_memoire_une_cle_se_relit_puis_s_efface() {
        let coffre = CoffreEnMemoire::default();
        assert_eq!(coffre.lire(NomDeCle::HuggingFace).unwrap(), None);
        coffre.ecrire(NomDeCle::HuggingFace, "hf_abcdefgh").unwrap();
        assert_eq!(
            coffre.lire(NomDeCle::HuggingFace).unwrap().as_deref(),
            Some("hf_abcdefgh")
        );
        assert_eq!(coffre.lire(NomDeCle::Claude).unwrap(), None);
        coffre.effacer(NomDeCle::HuggingFace).unwrap();
        coffre.effacer(NomDeCle::HuggingFace).unwrap();
        assert_eq!(coffre.lire(NomDeCle::HuggingFace).unwrap(), None);
    }

    #[test]
    fn le_repli_garde_chaque_cle_dans_un_fichier_de_l_utilisateur_seul() {
        let dossier = tempfile::tempdir().unwrap();
        let chemin = dossier.path().join("cles.json");
        let coffre = CoffreFichier::new(chemin.clone());
        assert_eq!(coffre.lieu(), Lieu::Fichier(chemin.clone()));
        coffre.ecrire(NomDeCle::HuggingFace, "hf_un").unwrap();
        coffre.ecrire(NomDeCle::OpenRouter, "sk-deux").unwrap();
        let relu = CoffreFichier::new(chemin.clone());
        assert_eq!(relu.lire(NomDeCle::HuggingFace).unwrap().as_deref(), Some("hf_un"));
        relu.effacer(NomDeCle::HuggingFace).unwrap();
        assert_eq!(coffre.lire(NomDeCle::HuggingFace).unwrap(), None);
        assert_eq!(coffre.lire(NomDeCle::OpenRouter).unwrap().as_deref(), Some("sk-deux"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&chemin).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        std::fs::write(&chemin, "abîmé").unwrap();
        assert_eq!(coffre.lire(NomDeCle::OpenRouter).unwrap(), None);
    }

    #[test]
    fn la_cle_collee() {
        assert_eq!(cle_d_api("  rw-test ").unwrap(), "rw-test");
        assert_eq!(cle_d_api("Bearer rw-test").unwrap(), "rw-test");
        assert_eq!(cle_d_api("bearer   rw-test").unwrap(), "rw-test");
        assert_eq!(cle_d_api("Bearertest").unwrap(), "Bearertest");
        assert_eq!(cle_d_api("rw test").unwrap_err().code, Code::CleAvecEspace);
        assert_eq!(cle_d_api("rw\ttest").unwrap_err().code, Code::CleInvalide);
        assert_eq!(cle_d_api(&"a".repeat(4097)).unwrap_err().code, Code::CleInvalide);
    }

    #[test]
    fn les_noms_sont_uniques() {
        let noms = [
            NomDeCle::HuggingFace,
            NomDeCle::OpenRouter,
            NomDeCle::Claude,
            NomDeCle::Runware,
            NomDeCle::ChatGpt,
            NomDeCle::Connexion(Uuid::nil()),
            NomDeCle::Connexion(Uuid::from_u128(1)),
        ]
        .map(NomDeCle::nom);
        let mut uniques = noms.to_vec();
        uniques.sort_unstable();
        uniques.dedup();
        assert_eq!(uniques.len(), noms.len());
        let id = Uuid::from_u128(7);
        assert_eq!(NomDeCle::de_connexion("claude", id), Some(NomDeCle::Claude));
        assert_eq!(NomDeCle::de_connexion("openrouter", id), Some(NomDeCle::OpenRouter));
        assert_eq!(NomDeCle::de_connexion("chatgpt", id), None);
        assert_eq!(NomDeCle::de_connexion("mistral", id), Some(NomDeCle::Connexion(id)));
    }
}
