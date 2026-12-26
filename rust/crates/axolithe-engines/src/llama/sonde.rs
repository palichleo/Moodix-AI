//! Ce qu'un llama.cpp installé sait faire, demandé à lui-même sur cette machine, sans charger les poids d'un modèle :
//! - ouvre-t-il ce modèle ? Son `llama-tokenize`, rangé à côté de `llama-server`, lit l'en-tête et le vocabulaire
//!   du modèle (une demi-seconde) et s'arrête en échec sur un modèle qu'il ne sait pas ouvrir. Son journal, écrit en
//!   différé, est parfois coupé par sa fin : ce qui lui manque y est lu quand il le dit, sinon l'architecture du
//!   modèle est cherchée dans sa bibliothèque (`llama.dll`, `libllama.so`), qui nomme toutes celles qu'il connaît ;
//! - voit-il une carte graphique ? `llama-server --list-devices` liste les cartes que ses bibliothèques lui donnent ;
//! - connaît-il une option, une valeur d'une option ? `llama-server --help`, lu une fois par moteur ;
//! - combien de couches mettra-t-il sur la carte ? Son `llama-fit-params`, rangé à côté, le calcule d'après l'en-tête
//!   du modèle (moins de deux secondes). llama-server ne l'écrit pas dans son journal ordinaire.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex, PoisonError};
use std::time::{Duration, SystemTime};

use axolithe_core::{Code, Probleme};

use axolithe_models::besoin::Mesure;

use super::arguments::HUIT_BITS;
use super::choix::AMesurer;
use super::environnement::Variables;

/// Ce que `llama-tokenize` a dit du modèle.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ouverture {
    Oui,
    /// Il ne le lit pas : ce qui lui manque, en mots (« architecture « nemochonk » »).
    Non(String),
    /// Il s'arrête en le lisant, sans rien nommer qu'il ne connaisse pas : ce qu'il en dit.
    Echoue(String),
    /// Le fichier est abîmé ou incomplet : aucun moteur ne le lira.
    Abime,
    /// Personne ne peut le dire (pas de `llama-tokenize` à côté du moteur, une autre fin) : lancé comme avant.
    Inconnue,
}

/// Le programme de llama.cpp de ce nom rangé à côté du moteur.
fn a_cote(moteur: &Path, programme: &str) -> Option<PathBuf> {
    let suffixe = if cfg!(windows) { ".exe" } else { "" };
    let chemin = moteur.parent()?.join(format!("{programme}{suffixe}"));
    chemin.is_file().then_some(chemin)
}

/// Le `llama-tokenize` rangé à côté du moteur.
pub fn tokeniseur(moteur: &Path) -> Option<PathBuf> {
    a_cote(moteur, "llama-tokenize")
}

/// Ce que `llama-server --help` liste : chaque option, sous chacun de ses noms, et les valeurs qu'il nomme.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Aide {
    options: HashMap<String, HashSet<String>>,
}

impl Aide {
    /// Une option commence en tête de ligne : « -fit,  --fit [on|off]      whether… » (ses noms, puis ses valeurs à
    /// un espace du dernier). Ses valeurs sont aussi les puces « - none: … » et la liste « allowed values: … » des
    /// lignes qui suivent.
    pub fn lire(sortie: &str) -> Self {
        let decoupe = |texte: &str| -> Vec<String> {
            texte
                .split(|c: char| c.is_whitespace() || "{}[]<>|,".contains(c))
                .filter(|mot| !mot.is_empty())
                .map(String::from)
                .collect()
        };
        let mut options: HashMap<String, HashSet<String>> = HashMap::new();
        let mut noms: Vec<String> = Vec::new();
        // « allowed values: » continue à la ligne tant qu'elle finit par une virgule.
        let mut liste = false;
        for ligne in sortie.lines() {
            let mut valeurs = Vec::new();
            if ligne.starts_with('-') && !ligne.starts_with("-----") {
                noms.clear();
                liste = false;
                let mut reste = ligne;
                while reste.starts_with('-') {
                    let fin = reste.find(char::is_whitespace).unwrap_or(reste.len());
                    let (mot, suite) = reste.split_at(fin);
                    noms.push(mot.trim_end_matches(',').to_string());
                    if !mot.ends_with(',') {
                        if let Some(dites) = suite.strip_prefix(' ').filter(|dites| !dites.starts_with(' ')) {
                            valeurs = decoupe(dites.split("  ").next().unwrap_or_default());
                        }
                        break;
                    }
                    reste = suite.trim_start();
                }
                for nom in &noms {
                    options.entry(nom.clone()).or_default();
                }
            } else {
                let dit = ligne.trim();
                if let Some(puce) = dit.strip_prefix("- ") {
                    valeurs = decoupe(puce.split(':').next().unwrap_or_default());
                } else if let Some((_, permises)) = dit.split_once("allowed values:") {
                    valeurs = decoupe(permises);
                    liste = dit.ends_with(',');
                } else if liste {
                    valeurs = decoupe(dit);
                    liste = dit.ends_with(',');
                }
            }
            for nom in &noms {
                options.entry(nom.clone()).or_default().extend(valeurs.iter().cloned());
            }
        }
        Aide { options }
    }

    pub fn connait(&self, option: &str) -> bool {
        self.options.contains_key(option)
    }

    pub fn connait_valeur(&self, option: &str, valeur: &str) -> bool {
        self.options.get(option).is_some_and(|valeurs| valeurs.contains(valeur))
    }
}

/// Un moteur, reconnu à son chemin, sa taille et la date de son fichier.
type Fichier = (PathBuf, u64, SystemTime);

/// Les aides déjà lues.
static AIDES: LazyLock<Mutex<HashMap<Fichier, Arc<Aide>>>> = LazyLock::new(Mutex::default);

/// L'aide de ce moteur (`--help`, 15 s au plus) ; rien quand il n'en donne pas : redemandée au lancement suivant.
pub async fn aide(moteur: &Path, variables: &Variables) -> Option<Arc<Aide>> {
    let infos = std::fs::metadata(moteur).ok()?;
    let cle = (moteur.to_path_buf(), infos.len(), infos.modified().ok()?);
    let lues = || AIDES.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some(aide) = lues().get(&cle) {
        return Some(aide.clone());
    }
    let variables = en_texte(variables);
    let reponse = axolithe_machine::commande::executer_en_gardant(
        moteur,
        &["--help"],
        &variables,
        Duration::from_secs(15),
        1 << 20,
    )
    .await
    .filter(|reponse| reponse.code == Some(0))?;
    let aide = Arc::new(Aide::lire(&reponse.sortie));
    if aide.options.is_empty() {
        return None;
    }
    lues().insert(cle, aide.clone());
    Some(aide)
}

/// Les couches que ce moteur mettra sur la carte avec ces variables (-1 : toutes), demandées à son
/// `llama-fit-params` (30 s au plus) ; rien quand il n'est pas là ou ne le dit pas. Il ne compte ni le projecteur ni
/// le MTP, que llama-server compte.
pub async fn couches_sur_la_carte(demande: &AMesurer<'_>, variables: &Variables) -> Option<i64> {
    let programme = a_cote(demande.moteur, "llama-fit-params")?;
    let contexte = demande.contexte.to_string();
    let arguments = a_compter(demande, &contexte);
    let variables = en_texte(variables);
    let reponse = axolithe_machine::commande::executer(&programme, &arguments, &variables, Duration::from_secs(30))
        .await
        .filter(|reponse| reponse.code == Some(0))?;
    // « -c 32768 -ngl 25 », avec « -ts … » sur plusieurs cartes.
    let mut mots = reponse
        .sortie
        .lines()
        .find(|ligne| ligne.starts_with("-c "))?
        .split_whitespace();
    mots.find(|mot| *mot == "-ngl")?;
    mots.next()?.parse().ok()
}

/// Le modèle tel que `llama-fit-params` doit le compter, à une place.
fn a_compter<'a>(demande: &AMesurer<'a>, contexte: &'a str) -> Vec<&'a str> {
    let mut arguments = vec!["-m", demande.modele, "-c", contexte, "--offline"];
    if !demande.seize {
        arguments.extend(HUIT_BITS);
    }
    if demande.table {
        arguments.extend(["--lazy-mode", "on"]);
    }
    if !demande.remplacement.is_empty() {
        arguments.extend(["--override-kv", demande.remplacement]);
    }
    arguments
}

/// La mémoire que ce modèle demande à ses cartes, tout entier, comptée par le `llama-fit-params` du moteur sans charger
/// ses poids (30 s au plus) ; rien quand il n'est pas là, qu'il est trop ancien, ou qu'il refuse ce réglage.
pub async fn mesure(demande: &AMesurer<'_>, variables: &Variables) -> Option<Mesure> {
    let programme = a_cote(demande.moteur, "llama-fit-params")?;
    let (contexte, places) = (demande.contexte.to_string(), demande.places.to_string());
    let mut arguments = a_compter(demande, &contexte);
    arguments.extend(["-ngl", "999", "--fit-print", "on"]);
    if demande.places > 1 {
        arguments.extend(["--parallel", &places]);
    }
    let variables = en_texte(variables);
    let reponse = axolithe_machine::commande::executer(&programme, &arguments, &variables, Duration::from_secs(30))
        .await
        .filter(|reponse| reponse.code == Some(0))?;
    Mesure::lire(&reponse.sortie)
}

/// Ce qui manque au moteur pour lire le modèle, d'après ce qu'il a écrit ; rien quand il n'en dit rien.
pub fn ce_qui_manque(sortie: &str) -> Option<String> {
    let lignes: Vec<String> = sortie.lines().map(String::from).collect();
    let (genre, nom) = axolithe_models::profils::inconnu_du_moteur(&lignes)?;
    let code = match genre {
        axolithe_models::profils::Inconnu::Architecture => Code::MoteurArchitectureInconnue,
        axolithe_models::profils::Inconnu::Decoupage => Code::MoteurDecoupageInconnu,
    };
    Some(Probleme::new(code).avec("nom", nom).texte())
}

/// La bibliothèque de llama.cpp rangée à côté du moteur nomme-t-elle cette architecture ? Rien quand elle n'est pas là.
pub fn connue_du_moteur(moteur: &Path, architecture: &str) -> Option<bool> {
    let dossier = moteur.parent()?;
    let bibliotheques: Vec<PathBuf> = std::fs::read_dir(dossier)
        .ok()?
        .flatten()
        .map(|entree| entree.path())
        .filter(|chemin| {
            let nom = chemin
                .file_name()
                .map(|nom| nom.to_string_lossy().to_ascii_lowercase())
                .unwrap_or_default();
            nom == "llama.dll" || nom.starts_with("libllama.so") || nom == "libllama.dylib"
        })
        .collect();
    if bibliotheques.is_empty() || architecture.is_empty() {
        return None;
    }
    let cherche = architecture.as_bytes();
    Some(bibliotheques.iter().any(|chemin| {
        std::fs::read(chemin).is_ok_and(|octets| octets.windows(cherche.len()).any(|morceau| morceau == cherche))
    }))
}

/// Le moteur ouvre-t-il ce modèle (d'architecture `architecture`, lue dans son en-tête) ? (`llama-tokenize -m
/// <modèle> -p x --ids`, 30 s au plus.)
pub async fn ouvre(moteur: &Path, modele: &Path, architecture: Option<&str>, variables: &Variables) -> Ouverture {
    let Some(tokeniseur) = tokeniseur(moteur) else {
        return Ouverture::Inconnue;
    };
    let modele = modele.to_string_lossy().into_owned();
    // Sans `--log-disable` : c'est son journal qui dit ce qui lui manque.
    let arguments = ["-m", modele.as_str(), "-p", "x", "--ids"];
    let variables = en_texte(variables);
    let reponse =
        axolithe_machine::commande::executer(&tokeniseur, &arguments, &variables, Duration::from_secs(30)).await;
    match reponse {
        Some(reponse) if reponse.code == Some(0) => Ouverture::Oui,
        Some(reponse) if reponse.code.is_some() => refus(moteur, architecture, &reponse.sortie),
        Some(_) | None => Ouverture::Inconnue,
    }
}

/// Pourquoi ce moteur, qui a fini en erreur, ne lit pas le modèle.
fn refus(moteur: &Path, architecture: Option<&str>, sortie: &str) -> Ouverture {
    if let Some(manque) = ce_qui_manque(sortie) {
        return Ouverture::Non(manque);
    }
    if let Some(architecture) = architecture.filter(|nom| connue_du_moteur(moteur, nom) == Some(false)) {
        return Ouverture::Non(
            Probleme::new(Code::MoteurArchitectureInconnue)
                .avec("nom", architecture)
                .texte(),
        );
    }
    let lignes: Vec<String> = sortie.lines().map(String::from).collect();
    if axolithe_models::profils::fichier_abime(&lignes) {
        return Ouverture::Abime;
    }
    Ouverture::Echoue(
        axolithe_models::profils::cause_dite(&lignes)
            .unwrap_or_else(|| Probleme::new(Code::MoteurLectureEchouee).texte()),
    )
}

/// Les cartes que le moteur voit (« CUDA0: NVIDIA GeForce RTX 3090 (24575 MiB, 23332 MiB free) ») ; rien quand il
/// ne répond pas (personne ne peut le dire).
pub async fn appareils(moteur: &Path, variables: &Variables) -> Option<Vec<String>> {
    let variables = en_texte(variables);
    let reponse =
        axolithe_machine::commande::executer(moteur, &["--list-devices"], &variables, Duration::from_secs(60)).await?;
    // Un programme qui ne connaît pas `--list-devices` (un build trop ancien, un faux) ne dit pas « Available
    // devices » : personne ne peut le dire.
    if !reponse.sortie.to_ascii_lowercase().contains("available devices") {
        return None;
    }
    Some(axolithe_models::llama::appareils(&reponse.sortie))
}

fn en_texte(variables: &Variables) -> Vec<(String, String)> {
    variables
        .iter()
        .map(|(nom, valeur)| (nom.clone(), valeur.to_string_lossy().into_owned()))
        .collect()
}

#[cfg(test)]
mod essais {
    use super::*;

    /// Des lignes de l'aide de llama-server b13465, telles qu'elle les écrit.
    #[test]
    fn l_aide_dit_les_options_et_leurs_valeurs() {
        let aide = Aide::lire(
            "----- common params -----\r\n\r\n\
             -lm,   --load-mode MODE                 model loading mode (default: auto)\r\n\
             \x20                                       - auto: mmap, unless a device does not support it\r\n\
             \x20                                       - none: no special loading mode\r\n\
             -fit,  --fit [on|off]                   whether to adjust unset arguments to fit in device memory\r\n\
             \x20                                       (env: LLAMA_ARG_FIT)\r\n\
             -ctk,  --cache-type-k TYPE              KV cache data type for K\r\n\
             \x20                                       allowed values: f32, f16, iq4_nl,\r\n\
             \x20                                       q5_0, q5_1\r\n\
             \x20                                       (default: f16)\r\n\
             --log-disable                           Log disable\r\n\
             --spec-type none,draft-simple,draft-mtp,ngram-mod\r\n\
             \x20                                       comma-separated list of types of speculative decoding\r\n",
        );
        for option in ["-fit", "--fit", "-lm", "--load-mode", "--log-disable", "--spec-type"] {
            assert!(aide.connait(option), "{option}");
        }
        assert!(!aide.connait("--moe-cache-mib") && !aide.connait("-----"));
        for (option, valeur) in [
            ("--fit", "off"),
            ("--load-mode", "none"),
            ("-ctk", "f16"),
            ("--cache-type-k", "q5_1"),
            ("--spec-type", "draft-mtp"),
        ] {
            assert!(aide.connait_valeur(option, valeur), "{option} {valeur}");
        }
        assert!(!aide.connait_valeur("--load-mode", "draft-mtp"));
        assert!(!aide.connait_valeur("--log-disable", "Log"));
        assert!(!aide.connait_valeur("--spec-type", "comma-separated"));
        assert_eq!(Aide::lire("error: invalid argument: --help"), Aide::default());
    }

    #[test]
    fn ce_qui_manque_se_dit_en_mots() {
        let sortie = "0.00.28 E llama_model_load: error loading model: unknown model architecture: 'nemochonk'\n\
                      0.00.28 E llama_model_load_from_file_impl: failed to load model";
        assert_eq!(ce_qui_manque(sortie).unwrap(), "architecture « nemochonk »");
        assert_eq!(
            ce_qui_manque("llama_model_load: error loading model: unknown pre-tokenizer type: 'qwen4'").unwrap(),
            "découpage du texte « qwen4 »"
        );
        assert_eq!(ce_qui_manque("error: failed to open file"), None);
    }

    #[test]
    fn un_refus_nomme_le_moteur_ou_le_fichier() {
        let moteur = Path::new("/nulle/part/llama-server");
        let dit = |sortie: &str| refus(moteur, Some("llama"), sortie);
        assert_eq!(
            dit("E llama_model_load: error loading model: unknown model architecture: 'x'"),
            Ouverture::Non("architecture « x »".into())
        );
        assert_eq!(
            dit(
                "E llama_model_load: error loading model: tensor 'blk.3.ffn_up.weight' data is not within the file \
                 bounds, model is corrupted or incomplete"
            ),
            Ouverture::Abime
        );
        assert_eq!(
            dit("E llama_model_load: error loading model: missing tensor 'blk.32.attn_norm.weight'"),
            Ouverture::Echoue("il dit : « missing tensor 'blk.32.attn_norm.weight' »".into())
        );
        assert_eq!(
            dit("Segmentation fault"),
            Ouverture::Echoue("il s’arrête en le lisant".into())
        );
    }

    #[test]
    fn l_architecture_est_cherchee_dans_la_bibliotheque_du_moteur() {
        let dossier = tempfile::tempdir().unwrap();
        let moteur = dossier.path().join("llama-server.exe");
        assert_eq!(connue_du_moteur(&moteur, "nemochonk"), None);
        std::fs::write(dossier.path().join("llama.dll"), b"MZ\0qwen4exp\0inkling2_loop\0").unwrap();
        assert_eq!(connue_du_moteur(&moteur, "qwen4exp"), Some(true));
        assert_eq!(connue_du_moteur(&moteur, "nemochonk"), Some(false));
    }

    #[test]
    fn le_tokeniseur_est_cherche_a_cote_du_moteur() {
        let dossier = tempfile::tempdir().unwrap();
        let moteur = dossier.path().join("llama-server.exe");
        assert_eq!(tokeniseur(&moteur), None);
        let nom = if cfg!(windows) {
            "llama-tokenize.exe"
        } else {
            "llama-tokenize"
        };
        std::fs::write(dossier.path().join(nom), b"").unwrap();
        assert_eq!(tokeniseur(&moteur), Some(dossier.path().join(nom)));
    }
}
