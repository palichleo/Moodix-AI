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

use std::ffi::OsString;
use std::fmt::Write as _;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

use moodix_core::{Annulation, Code, Probleme};

use crate::ffmpeg::{self, Echec, Encodeur, Ffmpeg, Lancement, args, debut, fichier};
use crate::sonde;

/// La fréquence du son du film.
pub const FREQUENCE: u32 = 48_000;
const SON: &str = "aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo";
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
/// Ce que Windows donne à un programme sur sa ligne de commande (32 767), avec de la marge.
const LIGNE_MAX: usize = 30_000;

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
}

/// Le film vérifié : chaque valeur dans ses bornes, chaque fichier un fichier du bon genre.
#[derive(Debug, Clone, PartialEq)]
pub struct Film {
    pub largeur: u32,
    pub hauteur: u32,
    pub cadence: u32,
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
    let mut fin = 0;
    for plan in &film.plans {
        let premiere = fin.max(image_a(plan.a, film.cadence));
        fin = (premiere + 1).max(image_a(plan.a + plan.jusqua - plan.de, film.cadence));
        trouves.push((premiere, fin - premiere));
    }
    trouves
}

/// La durée du film : jusqu'à la fin de son dernier plan, en images entières.
pub fn duree(film: &Film) -> f64 {
    let (premiere, compte) = images_des_plans(film).last().copied().unwrap_or((0, 0));
    milli((premiere + compte) as f64 / f64::from(film.cadence))
}

/// Ses images.
pub fn images(film: &Film) -> u64 {
    images_des_plans(film)
        .last()
        .map_or(0, |(premiere, compte)| premiere + compte)
}

/// [(rang du plan après lui, secondes)] : les trous du film, noirs et muets.
pub fn trous(film: &Film) -> Vec<(usize, f64)> {
    let mut trouves = Vec::new();
    let mut fin = 0.0;
    for (rang, plan) in film.plans.iter().enumerate() {
        if plan.a - fin > 0.0005 {
            trouves.push((rang, milli(plan.a - fin)));
        }
        fin = milli(plan.a + plan.jusqua - plan.de);
    }
    trouves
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

/// Une entrée de la commande : un fichier, montré `duree` secondes en boucle s'il est une image.
#[derive(Debug, Clone, PartialEq)]
pub struct Entree {
    pub chemin: PathBuf,
    pub boucle: Option<String>,
}

/// Le graphe d'un film : (entrées de la commande, le graphe des filtres, l'étiquette de son son, sa durée).
/// `entendus[rang]` : le fichier de ce plan a un son à lui. `filigrane` : le fichier de son image, la dernière entrée.
pub fn graphe(film: &Film, entendus: &[bool], filigrane: Option<&Path>) -> (Vec<Entree>, String, &'static str, f64) {
    let (largeur, hauteur, cadence, total) = (film.largeur, film.hauteur, film.cadence, duree(film));
    let mut entrees = Vec::new();
    let mut filtres: Vec<String> = Vec::new();
    let mut joints = String::new();
    let mut fin = 0;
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
        entrees.push(Entree {
            chemin: plan.chemin.clone(),
            boucle: fixe.then(|| longueur.clone()),
        });
        let ouverture = image_a(plan.de, cadence);
        let tenu = format!("tpad=stop_mode=clone:stop_duration={longueur}");
        let coupe = if fixe {
            String::new()
        } else {
            format!(
                "fps={cadence},trim=start_frame={ouverture}:end_frame={},{tenu},setpts=PTS-STARTPTS,",
                ouverture + compte
            )
        };
        let cadence_fixe = if fixe {
            format!(",fps={cadence},{tenu}")
        } else {
            String::new()
        };
        let taille = match plan.cadre {
            Cadre::Remplit => {
                format!("scale={largeur}:{hauteur}:force_original_aspect_ratio=increase,crop={largeur}:{hauteur}")
            }
            Cadre::Ajuste => format!(
                "scale={largeur}:{hauteur}:force_original_aspect_ratio=decrease,pad={largeur}:{hauteur}:(ow-iw)/2:(oh-ih)/2:black"
            ),
        };
        filtres.push(format!(
            "[{rang}:v]{coupe}{taille}{cadence_fixe},trim=end_frame={compte},setsar=1,format=yuv420p[v{rang}]"
        ));
        if entendus.get(rang).copied().unwrap_or(false) && plan.volume > 0.0 {
            filtres.push(format!(
                "[{rang}:a]atrim=start={}:end={},asetpts=PTS-STARTPTS,volume={},{SON},apad,atrim=end_sample={entendu}[a{rang}]",
                secondes(plan.de),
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
    let marque = film.filigrane.is_some() && filigrane.is_some();
    filtres.push(format!(
        "{joints}concat=n={compte_joints}:v=1:a=1[{}][clips]",
        if marque { "plain" } else { "film" }
    ));
    let mut meles = vec!["[clips]".to_owned()];
    let premier = film.plans.len();
    for (rang, son) in film.sons.iter().enumerate() {
        // Ce qui reste du film quand il commence : un son n'allonge jamais le film.
        let longueur = (son.jusqua - son.de).min(total - son.a);
        if longueur <= 0.0 {
            continue;
        }
        entrees.push(Entree {
            chemin: son.chemin.clone(),
            boucle: None,
        });
        let numero = premier + meles.len() - 1;
        filtres.push(format!(
            "[{numero}:a]atrim=start={}:end={},asetpts=PTS-STARTPTS,volume={},{SON},adelay={}:all=1[s{rang}]",
            secondes(son.de),
            secondes(son.de + longueur),
            volume_ecrit(son.volume),
            (son.a * 1000.0).round_ties_even() as u64
        ));
        meles.push(format!("[s{rang}]"));
    }
    if let (Some(nom), Some(image)) = (film.filigrane, filigrane) {
        // Son image, la dernière entrée, amenée au film et posée sur chaque image (une image fixe : la pose la
        // répète jusqu'au bout).
        let (large, haut, x, y, _) = place_du_filigrane(nom, largeur, hauteur);
        let numero = premier + meles.len() - 1;
        entrees.push(Entree {
            chemin: image.to_path_buf(),
            boucle: None,
        });
        filtres.push(format!("[{numero}:v]scale={large}:{haut}:flags=area,format=rgba[mark]"));
        // Jamais sur un plan qui en porte déjà un : de sa première image à sa dernière, les images du film comme
        // la pose les compte (`n`, depuis 0).
        let portes: Vec<String> = film
            .plans
            .iter()
            .zip(&places)
            .filter(|(plan, _)| plan.deja_marque)
            .map(|(_, (debut, compte))| format!("between(n,{debut},{})", debut + compte - 1))
            .collect();
        let sauf = if portes.is_empty() {
            String::new()
        } else {
            format!(":enable='not({})'", portes.join("+"))
        };
        filtres.push(format!(
            "[plain][mark]overlay=x={x}:y={y}:format=auto{sauf},format=yuv420p[film]"
        ));
    }
    if meles.len() == 1 {
        return (entrees, filtres.join(";"), "[clips]", total);
    }
    // normalize=0 : chacun garde le volume qu'on lui a donné, le mélange ne les baisse pas tous.
    filtres.push(format!(
        "{}amix=inputs={}:duration=first:normalize=0[sound]",
        meles.concat(),
        meles.len()
    ));
    (entrees, filtres.join(";"), "[sound]", total)
}

/// Le chemin `chemin` vu depuis `dossier` (`./…`), s'il est dedans.
fn relatif(chemin: &Path, dossier: &Path) -> Option<PathBuf> {
    let reste = chemin.strip_prefix(dossier).ok()?;
    reste
        .components()
        .all(|partie| matches!(partie, Component::Normal(_)))
        .then(|| Path::new(".").join(reste))
}

/// Le plus long dossier commun à tous ces chemins.
fn dossier_commun<'a>(chemins: impl IntoIterator<Item = &'a Path>) -> Option<PathBuf> {
    let mut commun: Option<PathBuf> = None;
    for chemin in chemins {
        let parent = chemin.parent()?.to_path_buf();
        commun = Some(match commun {
            None => parent,
            Some(avant) => {
                let mut garde = PathBuf::new();
                for (a, b) in avant.components().zip(parent.components()) {
                    if a != b {
                        break;
                    }
                    garde.push(a.as_os_str());
                }
                garde
            }
        });
    }
    commun.filter(|dossier| dossier.components().count() > 1)
}

/// Ce qu'une commande prend de la ligne de Windows : chaque partie, ses guillemets et son espace.
fn longueur_ligne(arguments: &[OsString]) -> usize {
    arguments.iter().map(|partie| partie.len() + 3).sum()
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

fn a_un_son(sonde: &sonde::Sonde) -> bool {
    sonde.son.is_some()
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
    let film = verifier(demande)?;
    if ecriture == Ecriture::Neuf && sortie.exists() {
        return Err(Probleme::new(Code::FichierDejaLa));
    }
    let mut entendus = Vec::new();
    for (rang, plan) in film.plans.iter().enumerate() {
        entendus.push(match plan.genre {
            GenrePlan::Image => false,
            GenrePlan::Video => a_un_son(&lire(travail, &plan.chemin, &format!("Plan {}", rang + 1)).await?),
        });
    }
    for (rang, son) in film.sons.iter().enumerate() {
        let etiquette = format!("Son {}", rang + 1);
        if !a_un_son(&lire(travail, &son.chemin, &etiquette).await?) {
            return Err(Probleme::new(Code::SonSansSon).avec("etiquette", etiquette));
        }
    }
    let dossier = travail.travail.join(format!("film-{}", uuid::Uuid::new_v4().simple()));
    fs::create_dir_all(&dossier).map_err(Probleme::interne)?;
    if let Some(parent) = sortie.parent() {
        fs::create_dir_all(parent).map_err(Probleme::interne)?;
    }
    let temporaire = provisoire(sortie, "mp4");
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
        let (entrees, filtres, son, total) = graphe(&film, &entendus, image_filigrane.as_deref());
        // Le graphe grandit avec les plans : lu dans un fichier, il n'a pas de limite de longueur.
        let script = dossier.join("graphe.txt");
        fs::write(&script, filtres.as_bytes()).map_err(Probleme::interne)?;
        let mut encodeur = if travail.processeur_seul {
            Encodeur::Libx264
        } else {
            travail.ffmpeg.encodeur(travail.travail).await
        };
        loop {
            let commande = |depuis: Option<&Path>| {
                let nom = |chemin: &Path| match depuis.and_then(|dossier| relatif(chemin, dossier)) {
                    Some(proche) => fichier(&proche),
                    None => fichier(chemin),
                };
                let mut arguments = debut();
                arguments.extend(args(["-progress", "pipe:1", "-nostats"]));
                for entree in &entrees {
                    if let Some(duree) = &entree.boucle {
                        arguments.extend(args(["-loop", "1", "-t", duree.as_str()]));
                    }
                    arguments.push("-i".into());
                    arguments.push(nom(&entree.chemin));
                }
                arguments.extend(args(["-/filter_complex"]));
                arguments.push(script.clone().into_os_string());
                arguments.extend(args(["-map", "[film]", "-map", son, "-r"]));
                arguments.push(film.cadence.to_string().into());
                arguments.extend(args(["-fps_mode", "cfr"]));
                arguments.extend(encodeur.arguments());
                arguments.extend(args([
                    "-c:a",
                    "aac",
                    "-b:a",
                    "192k",
                    "-movflags",
                    "+faststart",
                    "-f",
                    "mp4",
                ]));
                arguments.push(nom(&temporaire));
                arguments
            };
            let mut arguments = commande(None);
            let mut depuis = None;
            if longueur_ligne(&arguments) > LIGNE_MAX {
                // Trop longue avec le chemin entier de chaque fichier (200 plans et 64 sons, le dossier loin dans le
                // disque) : FFmpeg tourne dans leur dossier commun et lit chacun depuis là.
                depuis = dossier_commun(
                    entrees
                        .iter()
                        .map(|entree| entree.chemin.as_path())
                        .chain([temporaire.as_path()]),
                );
                arguments = commande(depuis.as_deref());
            }
            if longueur_ligne(&arguments) > LIGNE_MAX {
                return Err(Probleme::new(Code::MontageTropLong));
            }
            let lancement = Lancement {
                dossier: depuis.as_deref(),
                priorite_basse: travail.priorite_basse,
                delai: travail.delai,
                total: Some(total),
                ecrit_dans: Some(&temporaire),
            };
            let fin = ffmpeg::lancer(
                &travail.ffmpeg.ffmpeg,
                &arguments,
                lancement,
                travail.annulation,
                |faites| {
                    progression((faites.clamp(0.0, total) * 100.0).round() / 100.0, total);
                },
            )
            .await;
            match fin {
                Ok(_) => break,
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
    if !a_un_son(&lire(travail, chemin, "Son").await?) {
        return Err(Probleme::new(Code::FichierSansSon));
    }
    let temporaire = provisoire(sortie, "wav");
    let mut arguments = debut();
    arguments.extend(args(["-ss", &secondes(de), "-t", &secondes(longueur), "-i"]));
    arguments.push(fichier(chemin));
    arguments.extend(args(["-map", "0:a:0", "-af"]));
    arguments.push(format!("volume={}", nombre_js(volume)).into());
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
