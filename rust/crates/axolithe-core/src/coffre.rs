//! Le coffre des clés : le jeton Hugging Face, les clés des fournisseurs distants (OpenRouter, Claude, Runware, un
//! autre service « compatible OpenAI ») et le compte ChatGPT. Rangées dans le coffre du système (Gestionnaire d'identification sous Windows,
//! Trousseau sous Mac, Secret Service sous Linux), sous le service « Axolithe », une entrée par clé.
//!
//! Sans coffre du système (un Linux sans Secret Service) : `cles.json` du dossier des données, lisible par
//! l'utilisateur seul (0600 sous Linux et Mac ; sous Windows, le fichier hérite des droits du dossier de
//! l'utilisateur). Une clé ne va jamais dans la
//! base, ni au journal, ni à la page : la page apprend seulement qu'il y en a une. Les outils de fichiers du modèle ne
//! l'ouvrent pas ; une commande le peut, comme elle peut ouvrir le coffre du système (ARCHITECTURE.md § 2).
//!
//! Les essais utilisent `CoffreEnMemoire` : jamais le coffre réel de l'utilisateur.

use std::collections::HashMap;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use serde_json::{Map, Value};
use uuid::Uuid;

use crate::ancien_nom::{avant, sous_l_ancien_nom, variable_texte};
use crate::fichiers::ecrire_entier;
use crate::{Code, Probleme};

mod passage;

pub use passage::CoffreQuiPasse;

/// Le service sous lequel Axolithe range ses clés dans le coffre du système.
pub const SERVICE: &str = "Axolithe";

/// Le fichier des clés, dans le dossier des données, quand le système n'a pas de coffre.
pub const FICHIER: &str = "cles.json";

/// Les clés qu'Axolithe garde : une liste fermée.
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
    /// La clé d'Exa, facultative : la recherche sur le web de l'agent sans la limite gratuite partagée.
    Exa,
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
            NomDeCle::Exa => "exa".into(),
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

/// Un coffre : lire, écrire, effacer une clé. Appels bloquants (le coffre du système parle au système) : à faire
/// hors du fil des demandes (`spawn_blocking`).
pub trait Coffre: Send + Sync {
    fn lire(&self, cle: NomDeCle) -> Result<Option<String>, Probleme>;
    fn ecrire(&self, cle: NomDeCle, valeur: &str) -> Result<(), Probleme>;
    /// Effacer une clé absente n'est pas une erreur.
    fn effacer(&self, cle: NomDeCle) -> Result<(), Probleme>;
}

/// Où les clés sont gardées (axolithe_core::coffre).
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
    /// `AXOLITHE_COFFRE` : `memoire`, `fichier`, sinon le coffre du système.
    pub fn de_l_environnement() -> Self {
        match variable_texte("AXOLITHE_COFFRE").as_deref() {
            Some("memoire") => ChoixCoffre::Memoire,
            Some("fichier") => ChoixCoffre::Fichier,
            Some(_) | None => ChoixCoffre::Systeme,
        }
    }

    /// Le coffre choisi, pour le dossier des données `donnees` (appel bloquant : le coffre du système).
    pub fn ouvrir(self, donnees: &Path) -> Arc<dyn Coffre> {
        match self {
            ChoixCoffre::Systeme => ouvrir(donnees),
            ChoixCoffre::Memoire => Arc::new(CoffreEnMemoire::default()),
            ChoixCoffre::Fichier => Arc::new(CoffreFichier::new(donnees.join(FICHIER))),
        }
    }
}

/// Le coffre du système si le système en a un, sinon `cles.json` du dossier des données. Des données encore sous l'ancien nom
/// (`ancien_nom`) gardent leurs clés où elles sont ; ensuite, chacune passe sous le nouveau à sa lecture.
pub fn ouvrir(donnees: &Path) -> Arc<dyn Coffre> {
    match keyring::Entry::store_status() {
        Ok(()) if sous_l_ancien_nom(donnees) => Arc::new(CoffreSysteme::d_avant()),
        Ok(()) => Arc::new(CoffreQuiPasse::new(
            CoffreSysteme::du_service(SERVICE),
            CoffreSysteme::d_avant(),
        )),
        Err(erreur) => {
            tracing::warn!("Coffre du système indisponible ({erreur}) : les clés vont dans cles.json");
            Arc::new(CoffreFichier::new(donnees.join(FICHIER)))
        }
    }
}

/// Ce qu'une entrée du coffre garde au plus, en unités UTF-16. Windows refuse plus de 2 560 octets (1 280 unités) : le
/// compte ChatGPT, ses trois jetons ensemble, en fait plus du double. Les coffres de Mac et de Linux n'ont pas cette
/// limite, mais le même découpage y vaut : un seul chemin, essayé partout.
const UNE_ENTREE: usize = 1_200;

/// Ce que dit l'entrée d'une valeur découpée : `axolithe-morceaux:<tirage>:<nombre>`. Aucune clé ne commence ainsi.
const DECOUPEE: &str = "axolithe-morceaux:";

/// Un seul à la fois dans ce programme : deux fils ensemble dans le coffre de Windows, et il perd des clés en répondant
/// « fait » (mesuré : jusqu'à six sur huit).
static UN_A_LA_FOIS: Mutex<()> = Mutex::new(());

fn seul() -> MutexGuard<'static, ()> {
    UN_A_LA_FOIS.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Le coffre du système (bibliothèque `keyring`).
pub struct CoffreSysteme {
    service: String,
    /// Ce que dit une entrée découpée, dans les mots de qui lit ce service.
    decoupee: String,
}

impl CoffreSysteme {
    fn du_service(service: &str) -> Self {
        CoffreSysteme {
            service: service.into(),
            decoupee: DECOUPEE.into(),
        }
    }

    /// Celui des versions d'avant (`ancien_nom`), qu'elles relisent si elles reviennent.
    fn d_avant() -> Self {
        CoffreSysteme {
            service: avant(SERVICE),
            decoupee: avant(DECOUPEE),
        }
    }
}

/// `valeur` en morceaux qui tiennent chacun dans une entrée, jamais au milieu d'un caractère.
fn morceaux(valeur: &str) -> Vec<String> {
    let mut faits = vec![String::new()];
    let mut unites = 0;
    for caractere in valeur.chars() {
        if unites + caractere.len_utf16() > UNE_ENTREE {
            faits.push(String::new());
            unites = 0;
        }
        unites += caractere.len_utf16();
        if let Some(dernier) = faits.last_mut() {
            dernier.push(caractere);
        }
    }
    faits
}

/// Le coffre a refusé : la cause au journal, une phrase utile à l'utilisateur (jamais la clé).
fn refuse(erreur: keyring::Error) -> Probleme {
    tracing::error!("Le coffre du système a refusé : {erreur}");
    Probleme::new(Code::CoffreRefuse)
}

impl CoffreSysteme {
    /// Le tirage et le nombre de morceaux que dit une entrée découpée.
    fn decoupage<'a>(&self, entree: &'a str) -> Option<(&'a str, usize)> {
        let (tirage, nombre) = entree.strip_prefix(&self.decoupee)?.split_once(':')?;
        Some((tirage, nombre.parse().ok()?))
    }

    fn lire_entree(&self, nom: &str) -> Result<Option<String>, Probleme> {
        let entree = keyring::Entry::new(&self.service, nom).map_err(refuse)?;
        match entree.get_password() {
            Ok(valeur) => Ok(Some(valeur)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(erreur) => Err(refuse(erreur)),
        }
    }

    fn ecrire_entree(&self, nom: &str, valeur: &str) -> Result<(), Probleme> {
        let entree = keyring::Entry::new(&self.service, nom).map_err(refuse)?;
        entree.set_password(valeur).map_err(refuse)
    }

    fn effacer_entree(&self, nom: &str) -> Result<(), Probleme> {
        let entree = keyring::Entry::new(&self.service, nom).map_err(refuse)?;
        match entree.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(erreur) => Err(refuse(erreur)),
        }
    }

    /// Les morceaux d'une valeur d'avant, dont plus rien ne parle.
    fn effacer_les_morceaux(&self, nom: &str, avant: Option<&str>) -> Result<(), Probleme> {
        let Some((tirage, nombre)) = avant.and_then(|entree| self.decoupage(entree)) else {
            return Ok(());
        };
        (0..nombre).try_for_each(|rang| self.effacer_entree(&format!("{nom}.{tirage}.{rang}")))
    }
}

impl Coffre for CoffreSysteme {
    fn lire(&self, cle: NomDeCle) -> Result<Option<String>, Probleme> {
        let _seul = seul();
        let nom = cle.nom();
        let Some(entree) = self.lire_entree(&nom)? else {
            return Ok(None);
        };
        let Some((tirage, nombre)) = self.decoupage(&entree) else {
            return Ok(Some(entree));
        };
        let mut valeur = String::new();
        for rang in 0..nombre {
            match self.lire_entree(&format!("{nom}.{tirage}.{rang}"))? {
                Some(morceau) => valeur.push_str(&morceau),
                // Un morceau effacé à la main : la clé n'est plus là, et se redemande.
                None => return Ok(None),
            }
        }
        Ok(Some(valeur))
    }

    fn ecrire(&self, cle: NomDeCle, valeur: &str) -> Result<(), Probleme> {
        let _seul = seul();
        let nom = cle.nom();
        let avant = self.lire_entree(&nom)?;
        let parts = morceaux(valeur);
        if let [seul] = parts.as_slice() {
            self.ecrire_entree(&nom, seul)?;
        } else {
            // Les morceaux d'abord, sous un tirage neuf, l'entrée qui les nomme ensuite : coupé entre les deux, la
            // valeur d'avant est encore entière.
            let tirage = Uuid::new_v4().simple().to_string();
            let decoupee = format!("{}{tirage}:{}", self.decoupee, parts.len());
            let ecrite = parts
                .iter()
                .enumerate()
                .try_for_each(|(rang, part)| self.ecrire_entree(&format!("{nom}.{tirage}.{rang}"), part))
                .and_then(|()| self.ecrire_entree(&nom, &decoupee));
            if let Err(probleme) = ecrite {
                // Rien à moitié : ce qui vient d'être posé est retiré, la valeur d'avant reste.
                let _ = self.effacer_les_morceaux(&nom, Some(&decoupee));
                return Err(probleme);
            }
        }
        self.effacer_les_morceaux(&nom, avant.as_deref())
    }

    fn effacer(&self, cle: NomDeCle) -> Result<(), Probleme> {
        let _seul = seul();
        let nom = cle.nom();
        let avant = self.lire_entree(&nom)?;
        self.effacer_entree(&nom)?;
        self.effacer_les_morceaux(&nom, avant.as_deref())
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
}

#[cfg(test)]
mod essais {
    use super::*;

    /// Ce que l'essai du vrai coffre y a mis s'efface même quand il rate : ce coffre est celui de l'utilisateur, et il se
    /// remplit.
    struct Efface<'a>(&'a CoffreSysteme, &'a [NomDeCle]);

    impl Drop for Efface<'_> {
        fn drop(&mut self) {
            for cle in self.1 {
                let _ = self.0.effacer(*cle);
            }
        }
    }

    /// Le VRAI coffre du système, sous un service à part, effacé à la fin : un coffre en mémoire n'a pas ses limites, et
    /// la connexion ChatGPT échouait chez l'utilisateur sans qu'aucun essai ne le voie. (Sans coffre, rien à essayer.)
    #[test]
    fn le_vrai_coffre_garde_un_compte_plus_grand_que_ce_qu_une_entree_prend() {
        if keyring::Entry::store_status().is_err() {
            return;
        }
        let coffre = CoffreSysteme::du_service(&format!("Axolithe-essai-{}", Uuid::new_v4().simple()));
        let _efface = Efface(&coffre, &[NomDeCle::ChatGpt]);
        let presentes = |nom: &str, avant: &str| {
            let (tirage, nombre) = coffre.decoupage(avant).unwrap();
            (0..nombre)
                .filter(|rang| coffre.lire_entree(&format!("{nom}.{tirage}.{rang}")).unwrap().is_some())
                .count()
        };
        // Trois jetons d'environ 2 000 caractères, des accents et un emoji au milieu d'une coupe.
        let compte = format!("{{\"a\":\"{}\"}}", "eyJhbGciOi-é🙂".repeat(460));
        assert!(compte.encode_utf16().count() > 5 * 1_280 / 2);
        coffre.ecrire(NomDeCle::ChatGpt, &compte).unwrap();
        assert_eq!(
            coffre.lire(NomDeCle::ChatGpt).unwrap().as_deref(),
            Some(compte.as_str())
        );
        let premiere = coffre.lire_entree("chatgpt").unwrap().unwrap();
        assert!(presentes("chatgpt", &premiere) > 1);
        // Renouvelé, plus court, puis effacé : aucun morceau d'avant ne reste dans le coffre de l'utilisateur.
        let renouvele = compte.replace("eyJ", "fzK");
        coffre.ecrire(NomDeCle::ChatGpt, &renouvele).unwrap();
        assert_eq!(
            coffre.lire(NomDeCle::ChatGpt).unwrap().as_deref(),
            Some(renouvele.as_str())
        );
        assert_eq!(presentes("chatgpt", &premiere), 0);
        let seconde = coffre.lire_entree("chatgpt").unwrap().unwrap();
        coffre.ecrire(NomDeCle::ChatGpt, "court").unwrap();
        assert_eq!(coffre.lire(NomDeCle::ChatGpt).unwrap().as_deref(), Some("court"));
        assert_eq!(presentes("chatgpt", &seconde), 0);
        coffre.effacer(NomDeCle::ChatGpt).unwrap();
        assert_eq!(coffre.lire(NomDeCle::ChatGpt).unwrap(), None);
    }

    /// Le VRAI coffre encore : un grand compte et des clés courtes, posés comme une version d'avant les posait et lus tous
    /// ensemble, passent entiers sous le nouveau nom ; à la séance suivante, rien n'en reste sous l'ancien.
    #[test]
    fn dans_le_vrai_coffre_les_comptes_passent_de_l_ancien_nom_au_nouveau() {
        if keyring::Entry::store_status().is_err() {
            return;
        }
        let service = format!("Axolithe-essai-{}", Uuid::new_v4().simple());
        let neuf = || CoffreSysteme::du_service(&service);
        let ancien = || CoffreSysteme {
            service: avant(&service),
            ..CoffreSysteme::d_avant()
        };
        let compte = "eyJhbGciOi-é🙂".repeat(460);
        let mut comptes = vec![(NomDeCle::ChatGpt, compte)];
        comptes.extend((0..7).map(|n| (NomDeCle::Connexion(Uuid::new_v4()), format!("cle-{n}"))));
        let cles: Vec<NomDeCle> = comptes.iter().map(|(cle, _)| *cle).collect();
        let (la, la_avant) = (neuf(), ancien());
        let _effaces = [Efface(&la, &cles), Efface(&la_avant, &cles)];
        for (cle, valeur) in &comptes {
            la_avant.ecrire(*cle, valeur).unwrap();
        }
        let posee = la_avant.lire_entree("chatgpt").unwrap().unwrap();
        assert!(posee.starts_with(&avant(DECOUPEE)));
        let (tirage, nombre) = la_avant.decoupage(&posee).unwrap();
        assert!(nombre > 1);

        for _seance in 0..2 {
            let coffre = CoffreQuiPasse::new(neuf(), ancien());
            std::thread::scope(|fils| {
                for (cle, valeur) in &comptes {
                    let coffre = &coffre;
                    fils.spawn(move || assert_eq!(coffre.lire(*cle).unwrap().as_ref(), Some(valeur)));
                }
            });
        }
        for (cle, valeur) in &comptes {
            assert_eq!(la.lire(*cle).unwrap().as_ref(), Some(valeur));
            assert_eq!(la_avant.lire_entree(&cle.nom()).unwrap(), None);
        }
        for rang in 0..nombre {
            let morceau = la_avant.lire_entree(&format!("chatgpt.{tirage}.{rang}"));
            assert_eq!(morceau.unwrap(), None);
        }
    }

    /// Les essais ne touchent jamais au vrai coffre : la variable d'un essai d'avant, sous l'ancien nom, y suffit encore.
    /// (Ce programme se relance, avec elle : changer son propre environnement gênerait les autres essais.)
    #[test]
    fn la_variable_d_un_essai_d_avant_tient_ferme_celui_du_systeme() {
        const DIT: &str = "coffre choisi : ";
        if std::env::var_os("COFFRE_D_ESSAI").is_some() {
            println!("{DIT}{:?}", ChoixCoffre::de_l_environnement());
            return;
        }
        for (nom, valeur, attendu) in [
            (avant("AXOLITHE_COFFRE"), "memoire", ChoixCoffre::Memoire),
            (avant("AXOLITHE_COFFRE"), "fichier", ChoixCoffre::Fichier),
            ("AXOLITHE_COFFRE".into(), "memoire", ChoixCoffre::Memoire),
        ] {
            let sorti = std::process::Command::new(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    "coffre::essais::la_variable_d_un_essai_d_avant_tient_ferme_celui_du_systeme",
                ])
                .arg("--nocapture")
                .env_remove("AXOLITHE_COFFRE")
                .env_remove(avant("AXOLITHE_COFFRE"))
                .env("COFFRE_D_ESSAI", "1")
                .env(&nom, valeur)
                .output()
                .unwrap();
            let dit = String::from_utf8_lossy(&sorti.stdout);
            assert!(dit.contains(&format!("{DIT}{attendu:?}")), "{nom}={valeur} : {dit}");
        }
    }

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
            NomDeCle::Exa,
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
