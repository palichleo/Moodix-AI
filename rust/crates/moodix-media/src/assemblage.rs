//! Un film assemblé de prises : les plans bout à bout, les sons dessous, en un fichier (runner/video/montage.py, que
//! FFmpeg piloté d'ici remplace, au filtre près).
//!
//! Rien n'est dessiné ici : FFmpeg coupe chaque plan à sa longueur, l'amène à la taille et à la cadence du film, les
//! joint, et mêle les sons à ceux des clips. Les prises sont seulement lues ; le film est un nouveau fichier.
//!
//! - Chaque plan est amené entier à la taille du film, avec du noir sur deux côtés (`Ajuste`), ou remplit l'image,
//!   ce qui dépasse coupé également des deux côtés (`Remplit`). Chacun a exactement sa longueur, image et son : un
//!   clip plus court que demandé tient sa dernière image, en silence.
//! - Un plan peut dire son instant dans le film (`a`) : les plans sont dans leur ordre, aucun sur celui d'avant, et
//!   un trou entre deux (ou avant le premier) est noir et muet, aussi long qu'il est.
//! - Chaque bord, où un plan commence et où il finit, est l'image du film la plus proche de son instant, comptée du
//!   début du film (`images_des_plans`) : aucun plan n'est jamais à plus d'une demi-image de là où la bobine le dit
//!   (coupés chacun à leur propre longueur, les plans dérivaient : mesuré, douze prises de Wan 2.2, la douzième
//!   0,22 s en retard).
//! - Un clip est amené à la cadence du film, coupé en images du film (depuis l'image la plus proche de `de`) et tenu,
//!   avant que son temps reparte de 0 et avant sa taille (mesuré sur FFmpeg 7.1 : coupé en secondes, un plan depuis
//!   5,042 s commençait une image en retard ; `fps` après `scale` perdait la dernière image de chaque plan).
//! - Ce qui sort de Moodix peut porter un filigrane : une des images de `filigranes/`, amenée à la taille du film et
//!   posée dessus, en bas à droite, ou en haut à gauche en 9:16, là où TikTok ne couvre rien. Jamais sur un plan qui
//!   en porte déjà un (un film exporté avant, `deja_marque`) : un seul sur chaque image.
//! - Les couleurs du film sont dites dans son fichier, celles qu'un lecteur devine pour sa hauteur (`matrice`). Une
//!   image, un clip qui dit les siennes ou qu'un lecteur devinerait autrement y sont amenés (`Couleurs`).
//! - Au-delà de `ENSEMBLE` plans, il est fait par morceaux (`ffmpeg::relais`) : le même film, sans les ouvrir tous.

use std::ffi::OsString;
use std::fmt::Write as _;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use moodix_core::{Annulation, Code, Probleme};

use crate::ffmpeg::{self, Echec, Encodeur, Ffmpeg, Lancement, args, debut, fichier, relais};
use crate::sonde;

/// La fréquence du son du film.
pub const FREQUENCE: u32 = 48_000;
/// Le son d'un fichier, mis au format du film ; il commence plus tard que l'image : le silence d'avant est rendu.
const SON: &str = "aresample=48000:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo";
pub const PLANS_MAX: usize = 200;
pub const SONS_MAX: usize = 64;
pub const PLUS_COURT: f64 = 0.1;
pub const PLUS_LONG: f64 = 600.0;
/// L'instant le plus loin d'un film : autant de plans qu'il peut en avoir, chacun aussi long qu'il peut l'être.
pub const PLUS_LOIN: f64 = PLANS_MAX as f64 * PLUS_LONG;
/// L'instant le plus loin dans un fichier.
const DANS_UN_FICHIER: f64 = 36_000.0;
pub const COTES: (u32, u32) = (128, 4096);
pub const CADENCES: (u32, u32) = (1, 60);
const ANIMES: &[&str] = &["mp4", "webm"];
const FIXES: &[&str] = &["png", "jpg", "jpeg", "webp"];
const ENTENDUS: &[&str] = &["wav", "mp4", "webm"];
/// Les plans qu'un seul FFmpeg ouvre ensemble.
const ENSEMBLE: usize = 4;

/// Un plan : une vidéo de `de` à `jusqua` secondes, ou une image montrée aussi longtemps.
#[derive(Debug, Clone, PartialEq, Eq, Copy)]
pub enum GenrePlan {
    Video,
    Image,
}

/// Comment un plan prend la taille du film.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Cadre {
    /// Entier, du noir sur deux côtés (`fit`).
    Ajuste,
    /// L'image remplie, ce qui dépasse coupé (`fill`).
    Remplit,
}

/// Les filigranes de Moodix (Paramètres › Interface).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Filigrane {
    /// L'Éclipse.
    Eclipse,
    /// L'Éclipse et le nom.
    EclipseNom,
}

impl Filigrane {
    /// Le nom de la page (public/watermark.mjs) ; « aucun » n'en est pas un.
    pub fn depuis_nom(nom: &str) -> Option<Filigrane> {
        match nom {
            "eclipse" => Some(Filigrane::Eclipse),
            "eclipse-nom" => Some(Filigrane::EclipseNom),
            _ => None,
        }
    }

    pub fn nom(self) -> &'static str {
        match self {
            Filigrane::Eclipse => "eclipse",
            Filigrane::EclipseNom => "eclipse-nom",
        }
    }

    /// Ses images, faites pour un petit côté de 1080 et de 2160 : (largeur, hauteur, (gauche, haut, droite, bas) du
    /// dessin dedans), et leurs octets. Autour du dessin, une marge transparente pour l'ombre : les marges du film se
    /// comptent depuis le dessin.
    fn image(self, faite: u32) -> (u32, u32, (u32, u32, u32, u32), &'static [u8]) {
        match (self, faite) {
            (Filigrane::Eclipse, 1080) => (
                169,
                169,
                (45, 45, 124, 124),
                include_bytes!("../filigranes/moodix-watermark-eclipse-1080.png"),
            ),
            (Filigrane::Eclipse, _) => (
                336,
                336,
                (89, 89, 247, 247),
                include_bytes!("../filigranes/moodix-watermark-eclipse-2160.png"),
            ),
            (Filigrane::EclipseNom, 1080) => (
                311,
                137,
                (44, 47, 267, 88),
                include_bytes!("../filigranes/moodix-watermark-eclipse-nom-1080.png"),
            ),
            (Filigrane::EclipseNom, _) => (
                619,
                272,
                (87, 95, 534, 176),
                include_bytes!("../filigranes/moodix-watermark-eclipse-nom-2160.png"),
            ),
        }
    }
}

/// Un plan demandé.
#[derive(Debug, Clone, PartialEq)]
pub struct PlanDemande {
    pub chemin: PathBuf,
    /// Son instant dans le film ; sans instant, il suit le plan d'avant.
    pub a: Option<f64>,
    pub genre: GenrePlan,
    pub de: f64,
    pub jusqua: f64,
    pub cadre: Cadre,
    pub volume: f64,
    /// Un film exporté avant, avec son filigrane : aucun autre n'est posé sur lui.
    pub deja_marque: bool,
}

/// Un son demandé, posé à l'instant `a` du film.
#[derive(Debug, Clone, PartialEq)]
pub struct SonDemande {
    pub chemin: PathBuf,
    pub a: f64,
    pub de: f64,
    pub jusqua: f64,
    pub volume: f64,
}

/// Le film à assembler (lib/montages.mjs `assemblyOf` le donnait au moteur).
#[derive(Debug, Clone, PartialEq)]
pub struct Demande {
    pub largeur: u32,
    pub hauteur: u32,
    pub cadence: u32,
    pub plans: Vec<PlanDemande>,
    pub sons: Vec<SonDemande>,
    pub filigrane: Option<Filigrane>,
}

/// Les couleurs d'un plan, face à celles du film.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Couleurs {
    /// Celles du film : gardées telles quelles.
    DuFilm,
    /// Le fichier les dit (une image, un clip d'un service) : amenées à celles du film.
    Dites,
    /// Non dites, et un lecteur les devine autrement que celles du film : celles-là, amenées à celles du film.
    Devinees(&'static str),
}

/// Les couleurs qu'un lecteur donne à une vidéo qui ne les dit pas : celles de la télévision d'avant sous 720 de haut,
/// celles de la haute définition ensuite (Chromium, `AVStreamToVideoDecoderConfig`).
fn matrice(hauteur: u32) -> &'static str {
    if hauteur < 720 { "smpte170m" } else { "bt709" }
}

impl Couleurs {
    fn du_clip(video: &sonde::Video, film: u32) -> Couleurs {
        if video.couleurs_dites {
            Couleurs::Dites
        } else if matrice(video.hauteur) == matrice(film) {
            Couleurs::DuFilm
        } else {
            Couleurs::Devinees(matrice(video.hauteur))
        }
    }

    /// Ce que la mise à la taille ajoute pour les amener à celles d'un film de cette hauteur, et la fin du plan : ses
    /// images ne disent plus leurs couleurs, comme celles des autres plans (FFmpeg convertirait l'un vers l'autre).
    fn filtres(self, hauteur: u32) -> (String, &'static str) {
        const MUETTES: &str = ",setparams=range=unknown:color_primaries=unknown:color_trc=unknown:colorspace=unknown";
        let vers = format!(":out_color_matrix={}:out_range=tv", matrice(hauteur));
        match self {
            Couleurs::DuFilm => (String::new(), ""),
            Couleurs::Dites => (vers, MUETTES),
            Couleurs::Devinees(lues) => (format!(":in_color_matrix={lues}{vers}"), MUETTES),
        }
    }
}

/// Ce que le fichier du film dit de ses couleurs.
fn dire_les_couleurs(hauteur: u32) -> String {
    let matrice = matrice(hauteur);
    format!("setparams=range=tv:color_primaries={matrice}:color_trc={matrice}:colorspace={matrice}")
}

/// Un plan vérifié, à son instant.
#[derive(Debug, Clone, PartialEq)]
pub struct Plan {
    pub chemin: PathBuf,
    pub a: f64,
    pub genre: GenrePlan,
    pub de: f64,
    pub jusqua: f64,
    pub cadre: Cadre,
    pub volume: f64,
    pub deja_marque: bool,
    pub couleurs: Couleurs,
}

/// Le film vérifié : chaque valeur dans ses bornes, chaque fichier un fichier du bon genre.
#[derive(Debug, Clone, PartialEq)]
pub struct Film {
    pub largeur: u32,
    pub hauteur: u32,
    pub cadence: u32,
    /// L'image où il commence : 0, sauf un morceau de film.
    pub depart: u64,
    pub plans: Vec<Plan>,
    pub sons: Vec<SonDemande>,
    pub filigrane: Option<Filigrane>,
}

/// `round(x, 3)` de Python, assez près : les instants se gardent à la milliseconde.
pub fn milli(valeur: f64) -> f64 {
    (valeur * 1000.0).round() / 1000.0
}

/// Un nombre de secondes comme FFmpeg le lit, à la milliseconde (« 1.5 », « 0 »).
pub fn secondes(valeur: f64) -> String {
    let texte = format!("{valeur:.3}");
    let texte = texte.trim_end_matches('0').trim_end_matches('.');
    if texte.is_empty() || texte == "-0" {
        "0".to_owned()
    } else {
        texte.to_owned()
    }
}

/// Un volume comme Python l'écrivait (`repr` d'un nombre à virgule : « 1.0 », « 0.5 »).
fn volume_ecrit(valeur: f64) -> String {
    if valeur.fract() == 0.0 {
        format!("{valeur:.1}")
    } else {
        format!("{valeur}")
    }
}

fn invalide(raison: impl Into<String>) -> Probleme {
    Probleme::new(Code::FilmInvalide).avec("raison", raison.into())
}

fn extension(chemin: &Path) -> String {
    chemin
        .extension()
        .map(|extension| extension.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

fn fichier_de(chemin: &Path, genres: &[&str], etiquette: &str) -> Result<PathBuf, Probleme> {
    if chemin.as_os_str().is_empty() || !chemin.is_absolute() {
        return Err(invalide(format!("{etiquette}: invalid path")));
    }
    if !genres.contains(&extension(chemin).as_str()) {
        return Err(invalide(format!("{etiquette}: not a file of that kind")));
    }
    if !chemin.is_file() {
        return Err(Probleme::new(Code::FichierDisparu).avec("etiquette", etiquette));
    }
    Ok(chemin.to_path_buf())
}

fn secondes_bornees(valeur: f64, etiquette: &str, haut: f64) -> Result<f64, Probleme> {
    if !valeur.is_finite() || !(0.0..=haut).contains(&valeur) {
        return Err(invalide(format!("{etiquette}: invalid time")));
    }
    Ok(milli(valeur))
}

fn volume(valeur: f64, etiquette: &str) -> Result<f64, Probleme> {
    if !valeur.is_finite() || !(0.0..=2.0).contains(&valeur) {
        return Err(invalide(format!("{etiquette}: invalid volume")));
    }
    Ok((valeur * 100.0).round() / 100.0)
}

/// Le film demandé, chaque valeur vérifiée.
pub fn verifier(demande: &Demande) -> Result<Film, Probleme> {
    for (cote, nom) in [(demande.largeur, "width"), (demande.hauteur, "height")] {
        if !(COTES.0..=COTES.1).contains(&cote) || cote % 2 == 1 {
            return Err(invalide(format!("Invalid film {nom}")));
        }
    }
    if !(CADENCES.0..=CADENCES.1).contains(&demande.cadence) {
        return Err(invalide("Invalid film rate"));
    }
    if demande.plans.is_empty() || demande.plans.len() > PLANS_MAX {
        return Err(invalide("A film has 1 to 200 plans"));
    }
    if demande.sons.len() > SONS_MAX {
        return Err(invalide("A film has 64 sounds at most"));
    }
    let mut plans: Vec<Plan> = Vec::new();
    for (rang, plan) in demande.plans.iter().enumerate() {
        let etiquette = format!("Plan {}", rang + 1);
        let de = secondes_bornees(plan.de, &etiquette, DANS_UN_FICHIER)?;
        let jusqua = secondes_bornees(plan.jusqua, &etiquette, DANS_UN_FICHIER)?;
        // À la milliseconde, comme l'application garde ses instants : 1,083 − 0,983 vaut 0,0999… en virgule flottante.
        let longueur = milli(jusqua - de);
        if !(PLUS_COURT..=PLUS_LONG).contains(&longueur) || (plan.genre == GenrePlan::Image && de != 0.0) {
            return Err(invalide(format!("{etiquette}: invalid length")));
        }
        // Son instant : après la fin du plan d'avant (une milliseconde d'arrondi permise).
        let suit = plans
            .last()
            .map_or(0.0, |avant| milli(avant.a + avant.jusqua - avant.de));
        let a = match plan.a {
            Some(a) => secondes_bornees(a, &etiquette, PLUS_LOIN)?,
            None => suit,
        };
        if a < suit - 0.001 {
            return Err(invalide(format!(
                "{etiquette}: starts before the end of the plan before it"
            )));
        }
        let genres = match plan.genre {
            GenrePlan::Video => ANIMES,
            GenrePlan::Image => FIXES,
        };
        plans.push(Plan {
            chemin: fichier_de(&plan.chemin, genres, &etiquette)?,
            a: a.max(suit),
            genre: plan.genre,
            de,
            jusqua,
            cadre: plan.cadre,
            volume: volume(plan.volume, &etiquette)?,
            deja_marque: plan.deja_marque,
            couleurs: match plan.genre {
                GenrePlan::Video => Couleurs::DuFilm,
                GenrePlan::Image => Couleurs::Dites,
            },
        });
    }
    let mut sons = Vec::new();
    for (rang, son) in demande.sons.iter().enumerate() {
        let etiquette = format!("Son {}", rang + 1);
        let de = secondes_bornees(son.de, &etiquette, DANS_UN_FICHIER)?;
        let jusqua = secondes_bornees(son.jusqua, &etiquette, DANS_UN_FICHIER)?;
        if milli(jusqua - de) < PLUS_COURT {
            return Err(invalide(format!("{etiquette}: invalid length")));
        }
        sons.push(SonDemande {
            chemin: fichier_de(&son.chemin, ENTENDUS, &etiquette)?,
            a: secondes_bornees(son.a, &etiquette, PLUS_LOIN)?,
            de,
            jusqua,
            volume: volume(son.volume, &etiquette)?,
        });
    }
    Ok(Film {
        largeur: demande.largeur,
        hauteur: demande.hauteur,
        cadence: demande.cadence,
        depart: 0,
        plans,
        sons,
        filigrane: demande.filigrane,
    })
}

/// L'image du film la plus proche de cet instant (une demi-image : la suivante).
fn image_a(instant: f64, cadence: u32) -> u64 {
    let milli = (instant * 1000.0).round_ties_even().max(0.0) as u64;
    (milli * u64::from(cadence) + 500) / 1000
}

/// L'échantillon du son du film où cette image commence.
fn echantillon(image: u64, cadence: u32) -> u64 {
    image * u64::from(FREQUENCE) / u64::from(cadence)
}

/// (sa première image, ses images) de chaque plan dans le film. Un film est fait d'images entières.
pub fn images_des_plans(film: &Film) -> Vec<(u64, u64)> {
    let mut trouves = Vec::new();
    let mut fin = film.depart;
    for plan in &film.plans {
        let premiere = fin.max(image_a(plan.a, film.cadence));
        fin = (premiere + 1).max(image_a(plan.a + plan.jusqua - plan.de, film.cadence));
        trouves.push((premiere, fin - premiere));
    }
    trouves
}

/// Ses images : jusqu'à la fin de son dernier plan.
pub fn images(film: &Film) -> u64 {
    images_des_plans(film)
        .last()
        .map_or(0, |(premiere, compte)| premiere + compte - film.depart)
}

/// Sa durée, en images entières.
pub fn duree(film: &Film) -> f64 {
    milli(images(film) as f64 / f64::from(film.cadence))
}

/// Le film en morceaux d'au plus `ENSEMBLE` plans, chacun à partir de l'image où l'autre s'arrête ; sans ses sons, qui
/// se mêlent au film entier.
fn morceaux(film: &Film) -> Vec<Film> {
    let mut depart = film.depart;
    film.plans
        .chunks(ENSEMBLE)
        .map(|plans| {
            let morceau = Film {
                depart,
                plans: plans.to_vec(),
                sons: Vec::new(),
                ..film.clone()
            };
            depart += images(&morceau);
            morceau
        })
        .collect()
}

/// Où va le filigrane sur un film de cette taille : (largeur et hauteur une fois amené au film, x, y de son coin
/// en haut à gauche), et l'image faite pour 1080 ou 2160. P, le petit côté du film : l'image faite pour 1080 telle
/// quelle, toute autre taille depuis celle faite pour 2160, dans le rapport P / 2160. Son dessin à 4 % de P de la
/// droite et du bas ; en 9:16 (TikTok couvre le bas et la droite), à 150/1080 de la largeur depuis la gauche et
/// 270/1920 de la hauteur depuis le haut.
pub fn place_du_filigrane(filigrane: Filigrane, largeur: u32, hauteur: u32) -> (u32, u32, i64, i64, &'static [u8]) {
    let petit = largeur.min(hauteur);
    let faite = if petit == 1080 { 1080 } else { 2160 };
    let (large, haut, (gauche, dessus, droite, dessous), octets) = filigrane.image(faite);
    let rapport = f64::from(petit) / f64::from(faite);
    let taille = |cote: u32| ((f64::from(cote) * rapport).round_ties_even() as u32).max(2);
    let (l, h) = (f64::from(largeur), f64::from(hauteur));
    let (x, y) = if (l / h / (9.0 / 16.0) - 1.0).abs() <= 0.04 {
        (
            l * 150.0 / 1080.0 - f64::from(gauche) * rapport,
            h * 270.0 / 1920.0 - f64::from(dessus) * rapport,
        )
    } else {
        (
            l - 0.04 * f64::from(petit) - f64::from(droite) * rapport,
            h - 0.04 * f64::from(petit) - f64::from(dessous) * rapport,
        )
    };
    (
        taille(large),
        taille(haut),
        x.round_ties_even() as i64,
        y.round_ties_even() as i64,
        octets,
    )
}

/// Le graphe d'un film : (les fichiers qu'il lit, dans leur ordre, le graphe des filtres, l'étiquette de son son, sa durée).
/// `entendus[rang]` : le fichier de ce plan a un son à lui. `filigrane` : le fichier de son image, la dernière entrée.
pub fn graphe(film: &Film, entendus: &[bool], filigrane: Option<&Path>) -> (Vec<PathBuf>, String, &'static str, f64) {
    let (largeur, hauteur, cadence, total) = (film.largeur, film.hauteur, film.cadence, duree(film));
    let mut entrees = Vec::new();
    let mut filtres: Vec<String> = Vec::new();
    let mut joints = String::new();
    let mut fin = film.depart;
    let places = images_des_plans(film);
    let mut compte_joints = 0;
    for (rang, (plan, (debut, compte))) in film.plans.iter().zip(&places).enumerate() {
        let (debut, compte) = (*debut, *compte);
        if debut > fin {
            // Un trou avant ce plan : noir et muet, aussi long qu'il est, fait dans le graphe, en images et en
            // échantillons comme chaque plan.
            let (trou, muet) = (debut - fin, echantillon(debut, cadence) - echantillon(fin, cadence));
            filtres.push(format!(
                "color=c=black:s={largeur}x{hauteur}:r={cadence},trim=end_frame={trou},setsar=1,format=yuv420p[g{rang}]"
            ));
            filtres.push(format!(
                "anullsrc=r={FREQUENCE}:cl=stereo,atrim=end_sample={muet}[h{rang}]"
            ));
            let _ = write!(joints, "[g{rang}][h{rang}]");
            compte_joints += 1;
        }
        fin = debut + compte;
        let entendu = echantillon(fin, cadence) - echantillon(debut, cadence);
        let longueur = secondes(plan.jusqua - plan.de);
        let fixe = plan.genre == GenrePlan::Image;
        entrees.push(plan.chemin.clone());
        let ouverture = image_a(plan.de, cadence);
        let tenu = format!("tpad=stop_mode=clone:stop_duration={longueur}");
        let coupe = if fixe {
            String::new()
        } else {
            format!(
                "fps={cadence}:start_time=0,trim=start_frame={ouverture}:end_frame={},{tenu},setpts=PTS-STARTPTS,",
                ouverture + compte
            )
        };
        let cadence_fixe = if fixe {
            format!(",fps={cadence},{tenu}")
        } else {
            String::new()
        };
        let (vers, muettes) = plan.couleurs.filtres(hauteur);
        let taille = match plan.cadre {
            Cadre::Remplit => {
                format!("scale={largeur}:{hauteur}:force_original_aspect_ratio=increase{vers},crop={largeur}:{hauteur}")
            }
            Cadre::Ajuste => format!(
                "scale={largeur}:{hauteur}:force_original_aspect_ratio=decrease{vers},pad={largeur}:{hauteur}:(ow-iw)/2:(oh-ih)/2:black"
            ),
        };
        filtres.push(format!(
            "[{rang}:v]{coupe}{taille}{cadence_fixe},trim=end_frame={compte},setsar=1,format=yuv420p{muettes}[v{rang}]"
        ));
        if entendus.get(rang).copied().unwrap_or(false) && plan.volume > 0.0 {
            let de = secondes(plan.de);
            filtres.push(format!(
                "[{rang}:a]atrim=start={de}:end={},asetpts=PTS-{de}/TB,volume={},{SON},apad,atrim=end_sample={entendu}[a{rang}]",
                secondes(plan.jusqua),
                volume_ecrit(plan.volume)
            ));
        } else {
            filtres.push(format!(
                "anullsrc=r={FREQUENCE}:cl=stereo,atrim=end_sample={entendu}[a{rang}]"
            ));
        }
        let _ = write!(joints, "[v{rang}][a{rang}]");
        compte_joints += 1;
    }
    filtres.push(format!("{joints}concat=n={compte_joints}:v=1:a=1[plain][clips]"));
    let dites = dire_les_couleurs(hauteur);
    let son = meler("[clips]", film, &mut entrees, &mut filtres);
    if let (Some(nom), Some(image)) = (film.filigrane, filigrane) {
        // Son image, la dernière entrée, amenée au film et posée sur chaque image (une image fixe : la pose la
        // répète jusqu'au bout).
        let (large, haut, x, y, _) = place_du_filigrane(nom, largeur, hauteur);
        let numero = entrees.len();
        entrees.push(image.to_path_buf());
        filtres.push(format!("[{numero}:v]scale={large}:{haut}:flags=area,format=rgba[mark]"));
        // Jamais sur un plan qui en porte déjà un : de sa première image à sa dernière, les images du film comme
        // la pose les compte (`n`, depuis 0).
        let portes: Vec<String> = film
            .plans
            .iter()
            .zip(&places)
            .filter(|(plan, _)| plan.deja_marque)
            .map(|(_, (debut, compte))| {
                let debut = debut - film.depart;
                format!("between(n,{debut},{})", debut + compte - 1)
            })
            .collect();
        let sauf = if portes.is_empty() {
            String::new()
        } else {
            format!(":enable='not({})'", portes.join("+"))
        };
        filtres.push(format!(
            "[plain][mark]overlay=x={x}:y={y}:format=auto{sauf},format=yuv420p,{dites}[film]"
        ));
    } else {
        filtres.push(format!("[plain]{dites}[film]"));
    }
    (entrees, filtres.join(";"), son, total)
}

/// Les sons posés sous le film, mêlés à celui de ses clips (`clips`) : leurs entrées et leurs filtres ajoutés ; rend
/// l'étiquette de tout son son.
fn meler(clips: &'static str, film: &Film, entrees: &mut Vec<PathBuf>, filtres: &mut Vec<String>) -> &'static str {
    let total = duree(film);
    let mut meles = vec![clips.to_owned()];
    for (rang, son) in film.sons.iter().enumerate() {
        // Ce qui reste du film quand il commence : un son n'allonge jamais le film.
        let longueur = (son.jusqua - son.de).min(total - son.a);
        if longueur <= 0.0 {
            continue;
        }
        entrees.push(son.chemin.clone());
        let (numero, de) = (entrees.len() - 1, secondes(son.de));
        filtres.push(format!(
            "[{numero}:a]atrim=start={de}:end={},asetpts=PTS-{de}/TB,volume={},{SON},adelay={}:all=1[s{rang}]",
            secondes(son.de + longueur),
            volume_ecrit(son.volume),
            (son.a * 1000.0).round_ties_even() as u64
        ));
        meles.push(format!("[s{rang}]"));
    }
    if meles.len() == 1 {
        return clips;
    }
    // normalize=0 : chacun garde le volume qu'on lui a donné, le mélange ne les baisse pas tous.
    filtres.push(format!(
        "{}amix=inputs={}:duration=first:normalize=0[sound]",
        meles.concat(),
        meles.len()
    ));
    "[sound]"
}

/// Comment le film s'écrit.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ecriture {
    /// Un fichier neuf : refusé si un fichier est déjà là (rien n'est écrit par-dessus).
    Neuf,
    /// Il prend la place du fichier qui est là, d'un seul renommage (jamais un instant sans lui).
    Remplace,
}

/// Ce qu'un film assemblé est.
#[derive(Debug, Clone, PartialEq)]
pub struct Assemble {
    pub secondes: f64,
    pub images: u64,
    pub encodeur: Encodeur,
}

/// Où et comment assembler.
#[derive(Debug)]
pub struct Travail<'a> {
    pub ffmpeg: &'a Ffmpeg,
    /// Un dossier de l'application où mettre le graphe et le filigrane le temps du travail.
    pub travail: &'a Path,
    pub annulation: &'a Annulation,
    /// À la plus basse priorité du processeur (les fichiers des bobines, faits en fond).
    pub priorite_basse: bool,
    pub delai: Option<Duration>,
    /// libx264, sans essayer l'encodeur de la carte : une création la tient (`ffmpeg::carte_prise`), sa mémoire est à
    /// elle.
    pub processeur_seul: bool,
}

/// Le nom du fichier écrit en attendant sa place, à côté d'elle.
fn provisoire(sortie: &Path, extension: &str) -> PathBuf {
    let nom = sortie
        .file_name()
        .map(|nom| nom.to_string_lossy().into_owned())
        .unwrap_or_default();
    sortie.with_file_name(format!(".{nom}.{}.tmp.{extension}", uuid::Uuid::new_v4().simple()))
}

/// Assemble `demande` dans `sortie` (un MP4) ; `progression(secondes faites, total)` en chemin. Le film est écrit à
/// côté puis mis à sa place : jamais un fichier à moitié écrit, rien laissé s'il échoue ou s'il est arrêté.
pub async fn assembler(
    demande: &Demande,
    sortie: &Path,
    ecriture: Ecriture,
    travail: &Travail<'_>,
    mut progression: impl FnMut(f64, f64),
) -> Result<Assemble, Probleme> {
    let mut film = verifier(demande)?;
    if ecriture == Ecriture::Neuf && sortie.exists() {
        return Err(Probleme::new(Code::FichierDejaLa));
    }
    let entendus = lire_les_fichiers(travail, &mut film).await?;
    let dossier = travail.travail.join(format!("film-{}", uuid::Uuid::new_v4().simple()));
    fs::create_dir_all(&dossier).map_err(Probleme::interne)?;
    if let Some(parent) = sortie.parent() {
        fs::create_dir_all(parent).map_err(Probleme::interne)?;
    }
    let temporaire = provisoire(sortie, "mp4");
    let total = duree(&film);
    let fait = async {
        let image_filigrane = match film.filigrane {
            Some(nom) => {
                let chemin = dossier.join("filigrane.png");
                let (.., octets) = place_du_filigrane(nom, film.largeur, film.hauteur);
                fs::write(&chemin, octets).map_err(Probleme::interne)?;
                Some(chemin)
            }
            None => None,
        };
        let mut encodeur = if travail.processeur_seul {
            Encodeur::Libx264
        } else {
            travail.ffmpeg.encodeur(travail.travail).await
        };
        loop {
            let atelier = Atelier {
                film: &film,
                entendus: &entendus,
                filigrane: image_filigrane.as_deref(),
                dossier: &dossier,
                sortie: &temporaire,
                encodeur,
                travail,
            };
            let mut avancer = |faites: f64| progression((faites.clamp(0.0, total) * 100.0).round() / 100.0, total);
            let fin = if film.plans.len() > ENSEMBLE {
                atelier.par_morceaux(&mut avancer).await
            } else {
                atelier.d_un_coup(&mut avancer).await
            };
            match fin {
                Ok(()) => break,
                // L'encodeur de la carte a refusé ce film (une taille qu'il ne prend pas) : refait par le processeur.
                Err(Echec::Erreur(texte)) if encodeur != Encodeur::Libx264 => {
                    tracing::warn!("{} a refusé un film, refait par libx264 : {texte}", encodeur.nom());
                    let _ = fs::remove_file(&temporaire);
                    encodeur = Encodeur::Libx264;
                }
                Err(echec) => return Err(echec.probleme(Code::AssemblageEchoue)),
            }
        }
        match ecriture {
            Ecriture::Neuf if sortie.exists() => return Err(Probleme::new(Code::FichierDejaLa)),
            Ecriture::Neuf | Ecriture::Remplace => {}
        }
        moodix_core::fichiers::renommer_avec_reessai(&temporaire, sortie, moodix_core::fichiers::ESSAIS_LONGS)
            .map_err(|erreur| {
                Probleme::new(Code::FichierTenu)
                    .avec("fichier", nom_de(sortie))
                    .cause(erreur)
            })?;
        progression(total, total);
        Ok(Assemble {
            secondes: total,
            images: images(&film),
            encodeur,
        })
    }
    .await;
    let _ = fs::remove_file(&temporaire);
    let _ = fs::remove_dir_all(&dossier);
    fait
}

/// Un film qui s'écrit : ce qu'il est, où, par quel encodeur.
struct Atelier<'a> {
    film: &'a Film,
    entendus: &'a [bool],
    filigrane: Option<&'a Path>,
    /// Ses fichiers le temps du travail.
    dossier: &'a Path,
    sortie: &'a Path,
    encodeur: Encodeur,
    travail: &'a Travail<'a>,
}

/// La fin d'une commande qui écrit le film : son son, son fichier.
const SON_ET_FICHIER: &[&str] = &["-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-f", "mp4"];

impl Atelier<'_> {
    /// Le début d'une commande : ses entrées, et son graphe lu dans un fichier (il grandit avec les plans, et n'a ainsi
    /// pas de limite de longueur).
    fn commande(&self, nom: &str, entrees: &[PathBuf], graphe: &str) -> Result<Vec<OsString>, Echec> {
        let script = self.dossier.join(nom);
        fs::write(&script, graphe).map_err(|erreur| Echec::Erreur(erreur.to_string()))?;
        let mut arguments = debut();
        for entree in entrees {
            // Deux fils pour le décoder : le film se décode bien plus vite qu'il ne s'encode, et chaque fil tient des images.
            arguments.extend(args(["-threads", "2", "-i"]));
            arguments.push(fichier(entree));
        }
        arguments.push("-/filter_complex".into());
        arguments.push(script.into_os_string());
        Ok(arguments)
    }

    /// La cadence des images écrites : celle du film, sans une de plus ni de moins.
    fn cadence(&self) -> Vec<OsString> {
        args(["-r", &self.film.cadence.to_string(), "-fps_mode", "cfr"])
    }

    fn lancement(&self) -> Lancement<'_> {
        Lancement {
            priorite_basse: self.travail.priorite_basse,
            delai: self.travail.delai,
            ecrit_dans: Some(self.sortie),
            ..Lancement::default()
        }
    }

    async fn lancer(&self, mut arguments: Vec<OsString>, progression: &mut impl FnMut(f64)) -> Result<(), Echec> {
        arguments.extend(args(["-progress", "pipe:1", "-nostats"]));
        let lancement = Lancement {
            total: Some(duree(self.film)),
            ..self.lancement()
        };
        let ffmpeg = &self.travail.ffmpeg.ffmpeg;
        ffmpeg::lancer(ffmpeg, &arguments, lancement, self.travail.annulation, progression)
            .await
            .map(|_| ())
    }

    /// Le film entier dans un seul FFmpeg.
    async fn d_un_coup(&self, progression: &mut impl FnMut(f64)) -> Result<(), Echec> {
        let (entrees, filtres, son, _) = graphe(self.film, self.entendus, self.filigrane);
        let mut arguments = self.commande("graphe.txt", &entrees, &filtres)?;
        arguments.extend(args(["-map", "[film]", "-map", son]));
        arguments.extend(self.cadence());
        arguments.extend(self.encodeur.arguments());
        arguments.extend(args(SON_ET_FICHIER));
        arguments.push(fichier(self.sortie));
        self.lancer(arguments, progression).await
    }

    /// Le film par morceaux : leurs images encodées par un seul FFmpeg (`relais`), leur son gardé à côté tel quel ; puis
    /// ses images recopiées, son son mêlé et encodé.
    async fn par_morceaux(&self, progression: &mut impl FnMut(f64)) -> Result<(), Echec> {
        let film = self.film;
        let mut commandes = Vec::new();
        let mut clips = OsString::from("concat:");
        for (rang, (morceau, entendus)) in morceaux(film).iter().zip(self.entendus.chunks(ENSEMBLE)).enumerate() {
            let (entrees, filtres, son, _) = graphe(morceau, entendus, self.filigrane);
            let mut arguments = self.commande(&format!("graphe-{rang}.txt"), &entrees, &filtres)?;
            arguments.extend(args(["-map", "[film]"]));
            arguments.extend(self.cadence());
            arguments.extend(args(["-f", "rawvideo", "-pix_fmt", "yuv420p", "pipe:1"]));
            arguments.extend(args(["-map", son, "-f", "f32le"]));
            let son = fichier(&self.dossier.join(format!("clips-{rang}.f32")));
            if rang > 0 {
                clips.push("|");
            }
            clips.push(&son);
            arguments.push(son);
            commandes.push(arguments);
        }
        let images = self.dossier.join("images.mp4");
        let mut arguments = debut();
        arguments.extend(args(["-f", "rawvideo", "-pix_fmt", "yuv420p", "-video_size"]));
        arguments.push(format!("{}x{}", film.largeur, film.hauteur).into());
        arguments.extend(args(["-framerate", &film.cadence.to_string(), "-i", "pipe:0", "-vf"]));
        arguments.push(dire_les_couleurs(film.hauteur).into());
        arguments.extend(self.cadence());
        arguments.extend(self.encodeur.arguments());
        arguments.extend(args(["-f", "mp4"]));
        arguments.push(fichier(&images));
        let image = f64::from(film.largeur) * f64::from(film.hauteur) * 1.5 * f64::from(film.cadence);
        let ffmpeg = &self.travail.ffmpeg.ffmpeg;
        let annulation = self.travail.annulation;
        relais::relayer(ffmpeg, &arguments, &commandes, self.lancement(), annulation, |verses| {
            progression(verses as f64 / image);
        })
        .await?;
        let (mut entrees, mut filtres) = (Vec::new(), Vec::new());
        let son = meler("[clips]", film, &mut entrees, &mut filtres);
        filtres.push(format!("[{}:a]anull[clips]", entrees.len()));
        let mut arguments = self.commande("graphe-son.txt", &entrees, &filtres.join(";"))?;
        arguments.extend(args(["-f", "f32le", "-ar", &FREQUENCE.to_string(), "-ac", "2", "-i"]));
        arguments.push(clips);
        arguments.push("-i".into());
        arguments.push(fichier(&images));
        arguments.extend(args([
            "-map",
            &format!("{}:v", entrees.len() + 1),
            "-c:v",
            "copy",
            "-map",
            son,
        ]));
        arguments.extend(args(SON_ET_FICHIER));
        arguments.push(fichier(self.sortie));
        self.lancer(arguments, &mut |_| {}).await
    }
}

/// Ce que disent les fichiers du film : ses clips qui ont un son, leurs couleurs (gardées dans leur plan) ; un son posé
/// sous le film doit en être un. Quatre fichiers lus en même temps : 200 prises l'une après l'autre, c'est le plus long.
async fn lire_les_fichiers(travail: &Travail<'_>, film: &mut Film) -> Result<Vec<bool>, Probleme> {
    let clips = film.plans.iter().enumerate();
    let mut a_lire: Vec<(&Path, String)> = clips
        .filter(|(_, plan)| plan.genre == GenrePlan::Video)
        .map(|(rang, plan)| (plan.chemin.as_path(), format!("Plan {}", rang + 1)))
        .collect();
    let sons = film.sons.iter().enumerate();
    a_lire.extend(sons.map(|(rang, son)| (son.chemin.as_path(), format!("Son {}", rang + 1))));
    let suivant = AtomicUsize::new(0);
    let lues = Mutex::new(vec![None; a_lire.len()]);
    let lecteur = || async {
        while let Some((rang, (chemin, etiquette))) = {
            let rang = suivant.fetch_add(1, Ordering::Relaxed);
            a_lire.get(rang).map(|un| (rang, un))
        } {
            let lue = lire(travail, chemin, etiquette).await?;
            lues.lock().unwrap_or_else(PoisonError::into_inner)[rang] = Some(lue);
        }
        Ok::<_, Probleme>(())
    };
    tokio::try_join!(lecteur(), lecteur(), lecteur(), lecteur())?;
    let mut lues = lues
        .into_inner()
        .unwrap_or_else(PoisonError::into_inner)
        .into_iter()
        .flatten();
    let mut entendus = Vec::new();
    for plan in &mut film.plans {
        let lue = if plan.genre == GenrePlan::Video {
            lues.next()
        } else {
            None
        };
        if let Some(video) = lue.as_ref().and_then(|lue| lue.video.as_ref()) {
            plan.couleurs = Couleurs::du_clip(video, film.hauteur);
        }
        entendus.push(lue.is_some_and(|lue| lue.son.is_some()));
    }
    for (rang, lue) in lues.enumerate() {
        if lue.son.is_none() {
            return Err(Probleme::new(Code::SonSansSon).avec("etiquette", format!("Son {}", rang + 1)));
        }
    }
    Ok(entendus)
}

/// Un nom que `provisoire` a donné : ce qu'un arrêt brutal a laissé à côté d'un film.
pub(crate) fn est_provisoire(nom: &str) -> bool {
    nom.starts_with('.') && (nom.ends_with(".tmp.mp4") || nom.ends_with(".tmp.wav"))
}

fn nom_de(chemin: &Path) -> String {
    chemin
        .file_name()
        .map(|nom| nom.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// Ce que dit un fichier du film ; un fichier qui ne se lit pas est dit avec son étiquette.
async fn lire(travail: &Travail<'_>, chemin: &Path, etiquette: &str) -> Result<sonde::Sonde, Probleme> {
    sonde::sonder(travail.ffmpeg, chemin, travail.annulation)
        .await
        .map_err(|echec| match echec {
            Echec::Erreur(texte) => Probleme::new(Code::FichierIllisible)
                .avec("etiquette", etiquette)
                .cause(texte),
            autre @ (Echec::Annule | Echec::Delai | Echec::DisquePlein(_) | Echec::Lancement(_)) => {
                autre.probleme(Code::AssemblageEchoue)
            }
        })
}

/// Le son d'une prise seule, de `de` à `de + longueur` secondes, à son volume, écrit en WAV (16 bits) dans `sortie` :
/// ce que la bobine garde d'un son qui est une prise. Écrit à côté puis mis à sa place.
pub async fn ecrire_son(
    chemin: &Path,
    de: f64,
    longueur: f64,
    volume: f64,
    sortie: &Path,
    travail: &Travail<'_>,
) -> Result<(), Probleme> {
    if lire(travail, chemin, "Son").await?.son.is_none() {
        return Err(Probleme::new(Code::FichierSansSon));
    }
    let temporaire = provisoire(sortie, "wav");
    let mut arguments = debut();
    arguments.extend(args(["-ss", &secondes(de), "-t", &secondes(longueur), "-i"]));
    arguments.push(fichier(chemin));
    arguments.extend(args(["-map", "0:a:0", "-af"]));
    arguments.push(format!("volume={},aresample=first_pts=0", nombre_js(volume)).into());
    arguments.extend(args(["-c:a", "pcm_s16le", "-f", "wav"]));
    arguments.push(fichier(&temporaire));
    let lancement = Lancement {
        priorite_basse: travail.priorite_basse,
        delai: travail.delai,
        ecrit_dans: Some(&temporaire),
        ..Lancement::default()
    };
    let fait = match ffmpeg::lancer(
        &travail.ffmpeg.ffmpeg,
        &arguments,
        lancement,
        travail.annulation,
        |_| {},
    )
    .await
    {
        Ok(_) => moodix_core::fichiers::renommer_avec_reessai(&temporaire, sortie, moodix_core::fichiers::ESSAIS_LONGS)
            .map_err(|erreur| {
                Probleme::new(Code::FichierTenu)
                    .avec("fichier", nom_de(sortie))
                    .cause(erreur)
            }),
        Err(echec) => Err(echec.probleme(Code::SonNonEcrit)),
    };
    let _ = fs::remove_file(&temporaire);
    fait
}

/// Un nombre comme JavaScript l'écrit (`String(0.5)`, `String(1)`).
pub fn nombre_js(valeur: f64) -> String {
    format!("{valeur}")
}

#[cfg(test)]
mod essais;
