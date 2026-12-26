//! FFmpeg, un programme à part : jamais lié ni chargé dans Axolithe, lancé comme tout programme par
//! `axolithe_machine::processus` (lié à Axolithe : le serveur mort, FFmpeg l'est aussi).
//!
//! - D'où il vient (`installation`) : téléchargé à la demande, version et empreinte fixées, dans le dossier des
//!   données ; sinon celui du système, s'il a ce qu'il faut (`Capacites::manque`).
//! - Comment il se lance (`lancer`) : chaque argument à part, sans shell ; chaque fichier précédé de `file:` (un nom
//!   n'est jamais lu comme une option ni comme un protocole) ; le graphe des filtres lu dans un fichier ; la
//!   progression lue sur sa sortie (`-progress pipe:1`) ; l'annulation le tue aussitôt avec ce qu'il a lancé.
//! - L'encodeur H.264 (`encodeur`) : celui de la carte s'il marche vraiment, sinon libx264.

pub mod encodeur;
pub mod installation;
pub mod relais;

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::time::Duration;

use axolithe_core::{Annulation, Code, Probleme};
use axolithe_machine::processus::{self, Commande, Lignes};
use tokio::io::AsyncReadExt;
use tokio::sync::OnceCell;

pub use encodeur::Encodeur;

/// La plus ancienne version prise : les coupes des plans ont été mesurées sur FFmpeg 7.0 et 7.1
/// (runner/video/montage.py) ; une plus ancienne n'est jamais essayée.
pub const VERSION_MIN: u32 = 7;
/// Les encodeurs sans lesquels Axolithe n'écrit rien.
const ENCODEURS: &[&str] = &["libx264", "aac", "pcm_s16le", "png", "mjpeg"];
/// Les filtres de l'assemblage, des films des prises et des images d'une vidéo.
const FILTRES: &[&str] = &[
    "fps",
    "trim",
    "tpad",
    "setpts",
    "scale",
    "pad",
    "crop",
    "setsar",
    "setparams",
    "format",
    "color",
    "anullsrc",
    "atrim",
    "asetpts",
    "volume",
    "aresample",
    "aformat",
    "apad",
    "concat",
    "adelay",
    "amix",
    "anull",
    "overlay",
    "showinfo",
];
/// Les formats écrits.
const FORMATS: &[&str] = &["mp4", "wav", "rawvideo", "f32le", "image2", "null"];
/// Ce que FFmpeg garde de ses erreurs : la fin seulement.
const ERREURS_GARDEES: usize = 8000;

/// D'où vient le FFmpeg pris.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Origine {
    /// Téléchargé par Axolithe (`installation::SOURCES`), dans le dossier des données.
    Telecharge,
    /// Celui du système (`PATH`), qui a ce qu'il faut.
    Systeme,
}

/// Un FFmpeg trouvé, avec son ffprobe.
#[derive(Debug)]
pub struct Ffmpeg {
    pub ffmpeg: PathBuf,
    pub ffprobe: PathBuf,
    /// Sa version, telle qu'il la dit (« 8.1.3-… », « 7.0.2-full_build-www.gyan.dev »).
    pub version: String,
    pub origine: Origine,
    /// L'encodeur H.264 choisi, essayé une fois (`encodeur`).
    encodeur: OnceCell<Encodeur>,
    /// Les encodeurs qu'il connaît, pour l'essai de ceux des cartes.
    encodeurs: Vec<String>,
    /// Ce que des fichiers lui ont déjà dit (`sonde::sonder`).
    pub(crate) sondes: crate::sonde::Sondes,
}

/// Ce qu'un FFmpeg sait faire, lu de ses listes.
#[derive(Debug, Default, Clone)]
pub struct Capacites {
    pub version: String,
    pub majeure: Option<u32>,
    pub encodeurs: Vec<String>,
    pub filtres: Vec<String>,
    pub formats: Vec<String>,
}

impl Capacites {
    /// Ce qui lui manque pour Axolithe (vide : il convient).
    pub fn manque(&self) -> Vec<String> {
        let mut manque = Vec::new();
        if self.majeure.is_none_or(|majeure| majeure < VERSION_MIN) {
            manque.push(format!(
                "version {VERSION_MIN} ou plus récente (trouvée : {})",
                self.version
            ));
        }
        for (voulus, presents, genre) in [
            (ENCODEURS, &self.encodeurs, "encodeur"),
            (FILTRES, &self.filtres, "filtre"),
            (FORMATS, &self.formats, "format"),
        ] {
            for voulu in voulus {
                if !presents.iter().any(|present| present == voulu) {
                    manque.push(format!("{genre} {voulu}"));
                }
            }
        }
        manque
    }
}

/// La version d'un FFmpeg dite par sa première ligne (« ffmpeg version 7.0.2-full_build… »), et sa majeure.
/// Une version prise sur la branche de développement (« N-12345-g… ») n'a pas de majeure : jamais prise.
pub fn lire_version(texte: &str) -> (String, Option<u32>) {
    let version = texte
        .lines()
        .next()
        .and_then(|ligne| ligne.strip_prefix("ffmpeg version "))
        .and_then(|reste| reste.split_whitespace().next())
        .unwrap_or("")
        .to_owned();
    let nombre = version.trim_start_matches('n');
    let majeure = nombre
        .split(['.', '-'])
        .next()
        .filter(|tete| !tete.is_empty() && tete.chars().all(|lettre| lettre.is_ascii_digit()))
        .and_then(|tete| tete.parse().ok());
    (version, majeure)
}

/// Les noms d'une liste de FFmpeg (`-encoders`, `-filters`, `-muxers`) : le mot après les drapeaux, une fois passée
/// la ligne de tirets (ou, pour les filtres, les lignes qui commencent par trois drapeaux).
pub fn lire_liste(texte: &str) -> Vec<String> {
    let mut noms = Vec::new();
    let mut apres_tirets = !texte.contains("------") && !texte.contains(" --");
    for ligne in texte.lines() {
        let propre = ligne.trim();
        if propre.starts_with("---") || propre == "--" {
            apres_tirets = true;
            continue;
        }
        let mots: Vec<&str> = propre.split_whitespace().collect();
        if mots.len() < 2 {
            continue;
        }
        // Les filtres : « TSC nom A->A description » ; les autres : « V....D nom description », « E mp4 … ».
        let drapeaux = mots[0];
        let est_drapeau = drapeaux
            .chars()
            .all(|lettre| lettre == '.' || lettre.is_ascii_uppercase())
            && drapeaux.len() <= 6;
        if est_drapeau && mots[1] != "=" && (apres_tirets || mots.get(2).is_some_and(|fleche| fleche.contains("->"))) {
            for nom in mots[1].split(',') {
                noms.push(nom.to_owned());
            }
        }
    }
    noms
}

/// Le nom d'un fichier tel que FFmpeg le reçoit : `file:` d'abord, pour qu'un nom ne soit jamais lu comme une
/// option, un protocole (`concat:`, `http:`…) ou un modèle de suite d'images.
pub fn fichier(chemin: &Path) -> OsString {
    let mut nom = OsString::from("file:");
    nom.push(chemin.as_os_str());
    nom
}

async fn sortie_de(programme: &Path, arguments: &[&str]) -> Option<String> {
    let mut enfant = processus::lancer(Commande::new(programme).arguments(arguments))
        .await
        .ok()?;
    let mut sortie = enfant.sortie()?;
    let mut texte = Vec::new();
    let lu = tokio::time::timeout(Duration::from_secs(20), sortie.read_to_end(&mut texte)).await;
    let fin = enfant.arreter(Duration::from_secs(2)).await.ok()?;
    (lu.is_ok() && fin.success()).then(|| String::from_utf8_lossy(&texte).into_owned())
}

/// Ce que sait faire le FFmpeg `programme`, ou rien s'il ne se lance pas.
pub async fn capacites(programme: &Path) -> Option<Capacites> {
    let (version, majeure) = lire_version(&sortie_de(programme, &["-version"]).await?);
    Some(Capacites {
        version,
        majeure,
        encodeurs: lire_liste(&sortie_de(programme, &["-hide_banner", "-encoders"]).await?),
        filtres: lire_liste(&sortie_de(programme, &["-hide_banner", "-filters"]).await?),
        formats: lire_liste(&sortie_de(programme, &["-hide_banner", "-muxers"]).await?),
    })
}

/// Le nom d'un programme sur ce système.
pub fn nom_programme(nom: &str) -> String {
    if cfg!(windows) {
        format!("{nom}.exe")
    } else {
        nom.to_owned()
    }
}

/// Un programme cherché dans `PATH`.
fn dans_le_chemin(nom: &str) -> Option<PathBuf> {
    let chemins = std::env::var_os("PATH")?;
    std::env::split_paths(&chemins)
        .map(|dossier| dossier.join(nom_programme(nom)))
        .find(|chemin| chemin.is_file())
}

impl Ffmpeg {
    /// Le FFmpeg à prendre : celui qu'Axolithe a téléchargé (`dossier` : là où `installation` le met), sinon celui du
    /// système s'il a ce qu'il faut. Rien : il est à télécharger (`installation::installer`).
    pub async fn trouver(dossier: &Path) -> Option<Ffmpeg> {
        if let Some(installe) = installation::installe(dossier)
            && let Some(trouve) = Ffmpeg::verifier(installe.0, installe.1, Origine::Telecharge).await
        {
            return Some(trouve);
        }
        let (ffmpeg, ffprobe) = (dans_le_chemin("ffmpeg")?, dans_le_chemin("ffprobe")?);
        Ffmpeg::verifier(ffmpeg, ffprobe, Origine::Systeme).await
    }

    /// `ffmpeg` et `ffprobe` donnés, pris s'ils ont ce qu'il faut (sinon dit au journal).
    pub async fn verifier(ffmpeg: PathBuf, ffprobe: PathBuf, origine: Origine) -> Option<Ffmpeg> {
        let trouvees = capacites(&ffmpeg).await?;
        let manque = trouvees.manque();
        if !manque.is_empty() {
            tracing::info!(
                "FFmpeg {} écarté : il lui manque {}",
                ffmpeg.display(),
                manque.join(", ")
            );
            return None;
        }
        // ffprobe doit répondre aussi.
        sortie_de(&ffprobe, &["-version"]).await?;
        Some(Ffmpeg {
            ffmpeg,
            ffprobe,
            version: trouvees.version,
            origine,
            encodeur: OnceCell::new(),
            encodeurs: trouvees.encodeurs,
            sondes: crate::sonde::Sondes::default(),
        })
    }

    /// L'encodeur H.264 des films : choisi une fois par un vrai essai (`encodeur::choisir`), dans `travail`.
    pub async fn encodeur(&self, travail: &Path) -> Encodeur {
        *self
            .encodeur
            .get_or_init(|| encodeur::choisir(self, travail, &self.encodeurs))
            .await
    }

    /// Le même FFmpeg, avec son encodeur imposé (les essais, la comparaison des deux).
    pub fn avec_encodeur(self, encodeur: Encodeur) -> Ffmpeg {
        Ffmpeg {
            encodeur: OnceCell::new_with(Some(encodeur)),
            ..self
        }
    }
}

/// Comment lancer FFmpeg pour un travail.
#[derive(Debug, Default)]
pub struct Lancement<'a> {
    /// À la plus basse priorité du processeur (les fichiers des bobines).
    pub priorite_basse: bool,
    /// Le plus long qu'il peut durer.
    pub delai: Option<Duration>,
    /// La durée du résultat, pour la progression (`-progress pipe:1` doit être dans les arguments).
    pub total: Option<f64>,
    /// Le fichier qu'il écrit : un disque plein est vérifié là quand il échoue.
    pub ecrit_dans: Option<&'a Path>,
}

/// Pourquoi FFmpeg n'a pas fini.
#[derive(Debug)]
pub enum Echec {
    Annule,
    Delai,
    /// Le disque où il écrit est plein : le fichier qu'il écrivait.
    DisquePlein(PathBuf),
    /// Il ne se lance pas.
    Lancement(std::io::Error),
    /// Il a fini en erreur : la fin de ce qu'il a écrit.
    Erreur(String),
}

impl Echec {
    /// Le problème dit à l'utilisateur, `raison` pour une erreur de FFmpeg (son texte va au journal).
    pub fn probleme(self, raison: Code) -> Probleme {
        match self {
            Echec::Annule => Probleme::new(Code::TravailArrete),
            Echec::Delai => Probleme::new(Code::EcritureTropLongue),
            Echec::DisquePlein(fichier) => Probleme::new(Code::DisquePlein).avec("nom", nom_du_fichier(&fichier)),
            Echec::Lancement(erreur) => Probleme::new(Code::FfmpegIntrouvable).cause(erreur),
            Echec::Erreur(texte) => Probleme::new(raison).cause(texte),
        }
    }
}

/// Le nom d'un fichier, pour une phrase.
pub fn nom_du_fichier(chemin: &Path) -> String {
    chemin.file_name().map_or_else(
        || chemin.display().to_string(),
        |nom| nom.to_string_lossy().into_owned(),
    )
}

/// Moins que ceci de libre : le disque est dit plein (FFmpeg a besoin de place pour finir un fichier).
const PLACE_MIN: u64 = 64 * 1024 * 1024;

/// Une erreur de FFmpeg qui dit le disque plein (ENOSPC et sa phrase sous Windows).
fn dit_disque_plein(texte: &str) -> bool {
    let texte = texte.to_lowercase();
    texte.contains("no space left on device")
        || texte.contains("not enough space on the disk")
        || texte.contains("disk full")
}

/// Lance `programme` avec `arguments` ; `progression(secondes faites)` à chaque avancée dite (au plus deux fois par
/// seconde). Rend ce qu'il a écrit sur sa sortie (sans `-progress`) quand il finit bien.
pub async fn lancer(
    programme: &Path,
    arguments: &[OsString],
    lancement: Lancement<'_>,
    annulation: &Annulation,
    mut progression: impl FnMut(f64),
) -> Result<Vec<u8>, Echec> {
    if annulation.est_annulee() {
        return Err(Echec::Annule);
    }
    let mut commande = Commande::new(programme).arguments(arguments);
    if lancement.priorite_basse {
        commande = commande.priorite_basse();
    }
    let mut enfant = processus::lancer(commande).await.map_err(Echec::Lancement)?;
    let sortie = enfant.sortie();
    let suit_progression = lancement.total.is_some();
    let lecture_erreurs = garder_les_erreurs(enfant.erreurs());
    let travail = async {
        let mut rendu = Vec::new();
        if let Some(mut sortie) = sortie {
            if suit_progression {
                let mut lignes = Lignes::new(sortie);
                let mut dit = std::time::Instant::now() - Duration::from_secs(1);
                while let Some(ligne) = lignes.suivante().await.map_err(Echec::Lancement)? {
                    if let Some(valeur) = ligne.strip_prefix("out_time_us=")
                        && let Ok(micro) = valeur.trim().parse::<i64>()
                        && dit.elapsed() > Duration::from_millis(400)
                    {
                        dit = std::time::Instant::now();
                        progression(micro.max(0) as f64 / 1e6);
                    }
                }
            } else {
                sortie.read_to_end(&mut rendu).await.map_err(Echec::Lancement)?;
            }
        }
        let fin = enfant.attendre().await.map_err(Echec::Lancement)?;
        Ok::<_, Echec>((fin, rendu))
    };
    let borne = async {
        match lancement.delai {
            Some(delai) => tokio::time::timeout(delai, travail).await.unwrap_or(Err(Echec::Delai)),
            None => travail.await,
        }
    };
    let resultat = tokio::select! {
        fait = borne => fait,
        () = annulation.annulee() => Err(Echec::Annule),
    };
    // Arrêté, ou fini en erreur : rien ne lui survit (son arbre est tué quand `enfant` est lâché).
    let (fin, rendu) = match resultat {
        Ok(fait) => fait,
        Err(echec) => {
            let _ = enfant.tuer().await;
            lecture_erreurs.abort();
            return Err(echec);
        }
    };
    let erreurs = lecture_erreurs.await.unwrap_or_default();
    if fin.success() {
        return Ok(rendu);
    }
    Err(raison_de(&erreurs, lancement.ecrit_dans))
}

/// Les erreurs d'un FFmpeg lues à part (un tuyau plein l'arrêterait), leur fin gardée.
fn garder_les_erreurs(erreurs: Option<tokio::process::ChildStderr>) -> tokio::task::JoinHandle<String> {
    tokio::spawn(async move {
        let mut gardees = String::new();
        if let Some(erreurs) = erreurs {
            let mut lignes = Lignes::new(erreurs);
            while let Ok(Some(ligne)) = lignes.suivante().await {
                gardees.push_str(&ligne);
                gardees.push('\n');
                if gardees.len() > ERREURS_GARDEES * 2 {
                    let coupe = gardees.len() - ERREURS_GARDEES;
                    let coupe = (coupe..gardees.len())
                        .find(|&rang| gardees.is_char_boundary(rang))
                        .unwrap_or(gardees.len());
                    gardees.drain(..coupe);
                }
            }
        }
        gardees
    })
}

/// Pourquoi un FFmpeg a fini en erreur : le disque où il écrivait est plein, sinon ce qu'il a dit.
fn raison_de(erreurs: &str, ecrit_dans: Option<&Path>) -> Echec {
    if let Some(ecrit) = ecrit_dans {
        let dossier = ecrit.parent().unwrap_or(ecrit);
        let plein = axolithe_core::disque::place(dossier).is_ok_and(|place| place.libre < PLACE_MIN);
        if plein || dit_disque_plein(erreurs) {
            return Echec::DisquePlein(ecrit.to_path_buf());
        }
    }
    Echec::Erreur(erreurs.trim().to_owned())
}

/// Les premiers arguments de chaque appel : rien demandé au clavier, les erreurs seulement.
pub fn debut() -> Vec<OsString> {
    ["-nostdin", "-hide_banner", "-v", "error", "-y"]
        .iter()
        .map(OsString::from)
        .collect()
}

/// Les arguments en `OsString`.
pub fn args<I, A>(arguments: I) -> Vec<OsString>
where
    I: IntoIterator<Item = A>,
    A: AsRef<OsStr>,
{
    arguments
        .into_iter()
        .map(|argument| argument.as_ref().to_owned())
        .collect()
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn la_version_et_sa_majeure() {
        assert_eq!(
            lire_version("ffmpeg version 7.0.2-full_build-www.gyan.dev Copyright (c)"),
            ("7.0.2-full_build-www.gyan.dev".into(), Some(7))
        );
        assert_eq!(
            lire_version("ffmpeg version n8.1.3-1018-g945159fc5b Copyright").1,
            Some(8)
        );
        assert_eq!(lire_version("ffmpeg version N-117000-gabc Copyright").1, None);
        assert_eq!(lire_version("autre chose").1, None);
    }

    #[test]
    fn les_listes_de_ffmpeg() {
        let encodeurs =
            "Encoders:\n V..... = Video\n ------\n V....D libx264              libx264 H.264\n A....D aac   AAC\n";
        assert_eq!(lire_liste(encodeurs), ["libx264", "aac"]);
        let filtres = "Filters:\n  T.. = Timeline support\n  | = Source or sink filter\n TSC aap               AA->A      Apply\n ... abench            A->A       Bench\n ... amix   N->A  Mix\n";
        assert_eq!(lire_liste(filtres), ["aap", "abench", "amix"]);
        let formats = "Muxers:\n D. = Demuxing supported\n --\n  E  mp4             MP4\n  E  f32le  PCM\n";
        assert_eq!(lire_liste(formats), ["mp4", "f32le"]);
    }

    #[test]
    fn ce_qui_manque_est_dit() {
        let rien = Capacites::default();
        assert!(rien.manque().iter().any(|manque| manque.starts_with("version")));
        let complet = Capacites {
            version: "7.1".into(),
            majeure: Some(7),
            encodeurs: ENCODEURS.iter().map(|nom| (*nom).to_owned()).collect(),
            filtres: FILTRES.iter().map(|nom| (*nom).to_owned()).collect(),
            formats: FORMATS.iter().map(|nom| (*nom).to_owned()).collect(),
        };
        assert!(complet.manque().is_empty());
        let sans_x264 = Capacites {
            encodeurs: vec!["aac".into()],
            ..complet
        };
        assert!(sans_x264.manque().contains(&"encodeur libx264".to_owned()));
    }

    #[test]
    fn un_nom_de_fichier_n_est_jamais_une_option() {
        assert_eq!(fichier(Path::new("-y été.mp4")), OsString::from("file:-y été.mp4"));
        assert_eq!(fichier(Path::new("concat:a|b")), OsString::from("file:concat:a|b"));
    }

    #[test]
    fn un_disque_plein_se_reconnait() {
        assert!(dit_disque_plein(
            "av_interleaved_write_frame(): No space left on device"
        ));
        assert!(!dit_disque_plein("Invalid data found when processing input"));
    }
}

/// Le FFmpeg d'Axolithe pour toute sa vie : cherché la première fois qu'on en a besoin, puis gardé ; cherché de
/// nouveau tant qu'il manque (installé entre-temps).
#[derive(Debug)]
pub struct Outil {
    /// Là où `installation` le met (`<données>/engines/ffmpeg`).
    pub dossier: PathBuf,
    trouve: tokio::sync::Mutex<Option<std::sync::Arc<Ffmpeg>>>,
}

impl Outil {
    pub fn new(dossier: PathBuf) -> Outil {
        Outil {
            dossier,
            trouve: tokio::sync::Mutex::new(None),
        }
    }

    /// Le FFmpeg à prendre, ou le refus qui dit qu'il manque.
    pub async fn obtenir(&self) -> Result<std::sync::Arc<Ffmpeg>, Probleme> {
        let mut trouve = self.trouve.lock().await;
        if let Some(ffmpeg) = trouve.as_ref() {
            return Ok(ffmpeg.clone());
        }
        let ffmpeg = std::sync::Arc::new(
            Ffmpeg::trouver(&self.dossier)
                .await
                .ok_or_else(|| Probleme::new(Code::FfmpegIntrouvable))?,
        );
        tracing::info!(
            "FFmpeg {} ({:?}) : {}",
            ffmpeg.version,
            ffmpeg.origine,
            ffmpeg.ffmpeg.display()
        );
        *trouve = Some(ffmpeg.clone());
        Ok(ffmpeg)
    }
}
