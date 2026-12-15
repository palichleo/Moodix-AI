//! Les planches que le modèle de chat regarde, dessinées ici où la page les dessinait sur son canevas : plusieurs prises
//! sur une image, chacune sous son numéro (`contactSheet`, public/contact-sheet.mjs), et une vidéo en une image, ses
//! instants pris au milieu de tranches égales, chacun marqué de son rang et de son temps (`prepareStoryboard`,
//! public/resource-preparation.mjs). Le serveur les fait même la page fermée : la même disposition, les mêmes tailles,
//! le même JPEG. Les lettres seules changent : une police à pixels faite ici (FFmpeg n'écrit pas sans fichier de police).

use std::fs;
use std::path::Path;
use std::time::Duration;

use moodix_core::{Annulation, Code, Probleme};

use crate::copie;
use crate::ffmpeg::{self, Echec, Ffmpeg, Lancement, args, debut, fichier};
use crate::image_fixe::base64;
use crate::sonde;

const DELAI: Duration = Duration::from_secs(60);

/// Les prises qu'une planche tient : trois rangées de quatre, chacune assez grande pour être reconnue (`SHEET_TAKES`).
pub const PRISES_MAX: usize = 12;

/// Où va chaque prise (`sheetLayout`) : le moins de rangées d'au plus quatre colonnes ; chaque case est une bande pour
/// son numéro (`etiquette`) au-dessus d'un carré de `case` pixels où son image tient.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Disposition {
    pub colonnes: u32,
    pub lignes: u32,
    pub case: u32,
    pub etiquette: u32,
    pub largeur: u32,
    pub hauteur: u32,
    pub cases: Vec<(u32, u32)>,
}

pub fn disposition(nombre: usize) -> Disposition {
    let (case, ecart, etiquette) = (320, 8, 34);
    let montrees = nombre.clamp(1, PRISES_MAX) as u32;
    let colonnes = match montrees {
        1..=3 => montrees,
        4 => 2,
        5 | 6 => 3,
        _ => 4,
    };
    let lignes = montrees.div_ceil(colonnes);
    Disposition {
        colonnes,
        lignes,
        case,
        etiquette,
        largeur: colonnes * case + (colonnes + 1) * ecart,
        hauteur: lignes * (case + etiquette) + (lignes + 1) * ecart,
        cases: (0..montrees)
            .map(|rang| {
                (
                    ecart + (rang % colonnes) * (case + ecart),
                    ecart + (rang / colonnes) * (case + etiquette + ecart),
                )
            })
            .collect(),
    }
}

/// Combien d'instants pour une vidéo : environ une image sur six, jamais moins de 3 ni plus de 16 (`storyboardCount`).
pub fn instants(duree: f64, fps: f64) -> usize {
    ((duree * fps) / 6.0).ceil().clamp(3.0, 16.0) as usize
}

/// La grille qui donne à chaque instant le plus de place dans une image de `cote` × `cote` : colonnes, lignes, et la
/// taille d'une case.
pub fn grille(nombre: usize, largeur: u32, hauteur: u32, cote: u32) -> (u32, u32, u32, u32) {
    let aspect = f64::from(hauteur) / f64::from(largeur.max(1));
    let cote = f64::from(cote);
    let (mut colonnes, mut case) = (1u32, 0u32);
    for essai in 1..=nombre as u32 {
        let lignes = (nombre as u32).div_ceil(essai);
        let large = (cote / f64::from(essai))
            .min(cote / (f64::from(lignes) * aspect))
            .floor() as u32;
        if large > case {
            (colonnes, case) = (essai, large);
        }
    }
    let lignes = (nombre as u32).div_ceil(colonnes);
    let haute = ((f64::from(case) * aspect).floor() as u32).max(1);
    (colonnes, lignes, case, haute)
}

/// Une image en pixels (RVB, ligne après ligne).
struct Toile {
    largeur: u32,
    hauteur: u32,
    pixels: Vec<u8>,
}

impl Toile {
    fn new(largeur: u32, hauteur: u32, couleur: [u8; 3]) -> Toile {
        let mut pixels = Vec::with_capacity((largeur * hauteur * 3) as usize);
        for _ in 0..largeur * hauteur {
            pixels.extend_from_slice(&couleur);
        }
        Toile {
            largeur,
            hauteur,
            pixels,
        }
    }

    /// Un rectangle peint ; `opacite` sous 1 : mêlé à ce qui est dessous.
    fn rectangle(&mut self, x: u32, y: u32, largeur: u32, hauteur: u32, couleur: [u8; 3], opacite: f32) {
        for ligne in y..(y + hauteur).min(self.hauteur) {
            for colonne in x..(x + largeur).min(self.largeur) {
                let ici = ((ligne * self.largeur + colonne) * 3) as usize;
                for canal in 0..3 {
                    let dessous = f32::from(self.pixels[ici + canal]);
                    let mele = dessous + (f32::from(couleur[canal]) - dessous) * opacite;
                    self.pixels[ici + canal] = mele.round().clamp(0.0, 255.0) as u8;
                }
            }
        }
    }

    /// Une image de `largeur` × `hauteur` pixels posée en `x`, `y`.
    fn poser(&mut self, image: &[u8], x: u32, y: u32, largeur: u32, hauteur: u32) {
        for ligne in 0..hauteur.min(self.hauteur.saturating_sub(y)) {
            let n = largeur.min(self.largeur.saturating_sub(x)) as usize * 3;
            let de = (ligne * largeur * 3) as usize;
            let vers = (((y + ligne) * self.largeur + x) * 3) as usize;
            if de + n <= image.len() {
                self.pixels[vers..vers + n].copy_from_slice(&image[de..de + n]);
            }
        }
    }

    /// Un texte en blanc, chaque point de la police à pixels un rectangle de `point` (largeur, hauteur), son haut en `y`.
    fn ecrire(&mut self, texte: &str, x: u32, y: u32, (large, haut): (u32, u32)) {
        let mut ici = x;
        for lettre in texte.chars() {
            let dessin = glyphe(lettre);
            for (ligne, bits) in dessin.iter().enumerate() {
                for colonne in 0..5u32 {
                    if bits & (0b10000 >> colonne) != 0 {
                        self.rectangle(
                            ici + colonne * large,
                            y + ligne as u32 * haut,
                            large,
                            haut,
                            [255, 255, 255],
                            1.0,
                        );
                    }
                }
            }
            ici += 6 * large;
        }
    }
}

/// La police à pixels : sept rangées de cinq points par lettre, ce que les planches écrivent.
fn glyphe(lettre: char) -> [u8; 7] {
    match lettre {
        '0' => [0x0E, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0E],
        '1' => [0x04, 0x0C, 0x04, 0x04, 0x04, 0x04, 0x0E],
        '2' => [0x0E, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1F],
        '3' => [0x1F, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0E],
        '4' => [0x02, 0x06, 0x0A, 0x12, 0x1F, 0x02, 0x02],
        '5' => [0x1F, 0x10, 0x1E, 0x01, 0x01, 0x11, 0x0E],
        '6' => [0x06, 0x08, 0x10, 0x1E, 0x11, 0x11, 0x0E],
        '7' => [0x1F, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
        '8' => [0x0E, 0x11, 0x11, 0x0E, 0x11, 0x11, 0x0E],
        '9' => [0x0E, 0x11, 0x11, 0x0F, 0x01, 0x02, 0x0C],
        'P' => [0x1E, 0x11, 0x11, 0x1E, 0x10, 0x10, 0x10],
        'R' => [0x1E, 0x11, 0x11, 0x1E, 0x14, 0x12, 0x11],
        'I' => [0x0E, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0E],
        'S' => [0x0F, 0x10, 0x10, 0x0E, 0x01, 0x01, 0x1E],
        'E' => [0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x1F],
        's' => [0x00, 0x00, 0x0E, 0x10, 0x0E, 0x01, 0x1E],
        '.' => [0x00, 0x00, 0x00, 0x00, 0x00, 0x0C, 0x0C],
        '·' => [0x00, 0x00, 0x00, 0x0C, 0x0C, 0x00, 0x00],
        _ => [0; 7],
    }
}

fn lancement() -> Lancement<'static> {
    Lancement {
        delai: Some(DELAI),
        ..Lancement::default()
    }
}

fn pourquoi(echec: Echec) -> Probleme {
    match echec {
        Echec::Erreur(raison) => {
            tracing::info!("planche pour le modèle illisible : {raison}");
            Probleme::new(Code::ImageIntrouvable)
        }
        autre @ (Echec::Annule | Echec::Delai | Echec::DisquePlein(_) | Echec::Lancement(_)) => {
            autre.probleme(Code::ImageIntrouvable)
        }
    }
}

/// Une image d'adresse `data:` : son extension et ses octets.
pub fn lire_adresse(adresse: &str) -> Option<(&'static str, Vec<u8>)> {
    use base64::Engine;
    let (tete, donnees) = adresse.strip_prefix("data:")?.split_once(',')?;
    let extension = match tete.strip_suffix(";base64")? {
        "image/png" => "png",
        "image/jpeg" | "image/jpg" => "jpg",
        "image/webp" => "webp",
        _ => return None,
    };
    let octets = base64::engine::general_purpose::STANDARD.decode(donnees).ok()?;
    Some((extension, octets))
}

/// La toile écrite en JPEG (`toDataURL('image/jpeg', …)`), dans `dossier`.
async fn en_jpeg(ffmpeg: &Ffmpeg, toile: &Toile, dossier: &Path, annulation: &Annulation) -> Result<Vec<u8>, Probleme> {
    let brut = dossier.join("planche.rgb");
    let jpeg = dossier.join("planche.jpg");
    fs::write(&brut, &toile.pixels).map_err(Probleme::interne)?;
    let dimensions = format!("{}x{}", toile.largeur, toile.hauteur);
    let mut arguments = debut();
    arguments.extend(args([
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        dimensions.as_str(),
        "-i",
    ]));
    arguments.push(fichier(&brut));
    arguments.extend(args(["-frames:v", "1", "-q:v", "3", "-f", "image2", "-c:v", "mjpeg"]));
    arguments.push(fichier(&jpeg));
    ffmpeg::lancer(&ffmpeg.ffmpeg, &arguments, lancement(), annulation, |_| {})
        .await
        .map_err(pourquoi)?;
    fs::read(&jpeg).map_err(Probleme::interne)
}

/// Une image lue en pixels, à `largeur` × `hauteur` : tenue dans ce cadre, centrée sur `fond` (`contain`), ou
/// étirée à sa taille (`drawImage` d'une vidéo).
async fn pixels_de(
    ffmpeg: &Ffmpeg,
    entree: &[std::ffi::OsString],
    (largeur, hauteur): (u32, u32),
    fond: Option<&str>,
    annulation: &Annulation,
) -> Result<Vec<u8>, Echec> {
    let filtre = match fond {
        Some(fond) => format!(
            "scale={largeur}:{hauteur}:force_original_aspect_ratio=decrease:flags=bicubic,pad={largeur}:{hauteur}:(ow-iw)/2:(oh-ih)/2:color={fond}"
        ),
        None => format!("scale={largeur}:{hauteur}:flags=bicubic"),
    };
    let mut arguments = debut();
    arguments.extend(entree.iter().cloned());
    arguments.extend(args(["-frames:v", "1", "-vf", filtre.as_str()]));
    arguments.extend(args(["-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"]));
    let pixels = ffmpeg::lancer(&ffmpeg.ffmpeg, &arguments, lancement(), annulation, |_| {}).await?;
    if pixels.len() < (largeur * hauteur * 3) as usize {
        return Err(Echec::Erreur("image incomplète".into()));
    }
    Ok(pixels)
}

/// La planche de plusieurs prises (`contactSheet`) : `prises`, leur numéro dit (« PRISE 3 ») et leur copie (une
/// adresse `data:`), les douze premières. Une image illisible laisse sa case vide sous son numéro. Rend l'adresse
/// `data:` d'un JPEG.
pub async fn planche_des_prises(
    ffmpeg: &Ffmpeg,
    prises: &[(String, String)],
    travail: &Path,
    annulation: &Annulation,
) -> Result<String, Probleme> {
    let montrees = &prises[..prises.len().min(PRISES_MAX)];
    let place = disposition(montrees.len());
    let dossier = travail.join(format!("planche-{}", uuid::Uuid::new_v4().simple()));
    fs::create_dir_all(&dossier).map_err(Probleme::interne)?;
    let fait = async {
        let mut toile = Toile::new(place.largeur, place.hauteur, [0x10, 0x10, 0x12]);
        for (rang, (numero, adresse)) in montrees.iter().enumerate() {
            let (x, y) = place.cases[rang];
            let haut = y + place.etiquette;
            // `600 22px sans-serif`, au milieu de sa bande : trois pixels par point, 21 de haut.
            toile.ecrire(numero, x + 4, y + (place.etiquette - 21) / 2, (3, 3));
            toile.rectangle(x, haut, place.case, place.case, [0x1c, 0x1c, 0x20], 1.0);
            let Some((extension, octets)) = lire_adresse(adresse) else {
                continue;
            };
            let chemin = dossier.join(format!("prise-{rang}.{extension}"));
            fs::write(&chemin, octets).map_err(Probleme::interne)?;
            let mut entree = args(["-i"]);
            entree.push(fichier(&chemin));
            // Illisible : laissée vide sous son numéro, les autres valent encore d'être montrées.
            if let Ok(pixels) = pixels_de(ffmpeg, &entree, (place.case, place.case), Some("0x1c1c20"), annulation).await
            {
                toile.poser(&pixels, x, haut, place.case, place.case);
            }
        }
        let jpeg = en_jpeg(ffmpeg, &toile, &dossier, annulation).await?;
        Ok(format!("data:image/jpeg;base64,{}", base64(&jpeg)))
    }
    .await;
    let _ = fs::remove_dir_all(&dossier);
    fait
}

/// La planche d'une vidéo et trois de ses instants (`prepareStoryboard`).
#[derive(Debug, Clone)]
pub struct PlancheVideo {
    /// La planche, en adresse `data:`, à la taille d'une seule image du message (`compressImage`, une image).
    pub planche: String,
    /// Le premier instant, celui du milieu et le dernier : leur temps et leur copie (`{ time, url }`).
    pub images: Vec<(f64, String)>,
    pub largeur: u32,
    pub hauteur: u32,
    pub duree: f64,
}

/// La planche de la vidéo `chemin` : ses instants au milieu de tranches égales (`fps` : celui de la prise, 24 sinon),
/// de gauche à droite et de haut en bas, chacun marqué « 1 · 0,21 s » sur un fond sombre.
pub async fn planche_de_video(
    ffmpeg: &Ffmpeg,
    chemin: &Path,
    fps: f64,
    travail: &Path,
    annulation: &Annulation,
) -> Result<PlancheVideo, Probleme> {
    let sonde = sonde::sonder(ffmpeg, chemin, annulation).await.map_err(pourquoi)?;
    let video = sonde.video.ok_or_else(|| Probleme::new(Code::ImageIntrouvable))?;
    let duree = video
        .duree
        .or(sonde.duree)
        .filter(|d| *d > 0.0)
        .ok_or_else(|| Probleme::new(Code::ImageIntrouvable))?;
    let nombre = instants(duree, if fps > 0.0 { fps } else { 24.0 });
    let temps: Vec<f64> = (0..nombre)
        .map(|rang| duree * (rang as f64 + 0.5) / nombre as f64)
        .collect();
    let (colonnes, lignes, large, haute) = grille(nombre, video.largeur, video.hauteur, 1024);
    let dossier = travail.join(format!("planche-{}", uuid::Uuid::new_v4().simple()));
    fs::create_dir_all(&dossier).map_err(Probleme::interne)?;
    let fait = async {
        let mut toile = Toile::new(large * colonnes, haute * lignes, [0, 0, 0]);
        let etiquette = ((f64::from(haute) / 10.0).round() as u32).max(10);
        let choisis = [0, (nombre - 1) / 2, nombre - 1];
        let mut images = Vec::new();
        for (rang, instant) in temps.iter().enumerate() {
            let mut entree = args(["-ss", format!("{instant:.3}").as_str(), "-i"]);
            entree.push(fichier(chemin));
            let pixels = pixels_de(ffmpeg, &entree, (large, haute), None, annulation)
                .await
                .map_err(pourquoi)?;
            let (x, y) = ((rang as u32 % colonnes) * large, (rang as u32 / colonnes) * haute);
            toile.poser(&pixels, x, y, large, haute);
            let texte = format!("{} · {:.2} s", rang + 1, instant);
            let boite = (texte.chars().count() as f64 * f64::from(etiquette) * 0.62).ceil() as u32 + 8;
            toile.rectangle(x, y, boite, etiquette + 8, [0, 0, 0], 0.65);
            // `bold {etiquette}px sans-serif` : la hauteur de la lettre, et sa largeur moyenne (0,62 de sa taille).
            let point = (
                ((f64::from(etiquette) * 0.62 / 6.0).floor() as u32).max(1),
                (etiquette / 7).max(1),
            );
            toile.ecrire(&texte, x + 4, y + 4 + etiquette.saturating_sub(7 * point.1) / 2, point);
            if choisis.contains(&rang) && !images.iter().any(|(t, _): &(f64, String)| *t == *instant) {
                let png = dossier.join(format!("instant-{rang}.png"));
                let mut arguments = debut();
                arguments.extend(entree.iter().cloned());
                arguments.extend(args(["-frames:v", "1", "-f", "image2", "-c:v", "png"]));
                arguments.push(fichier(&png));
                ffmpeg::lancer(&ffmpeg.ffmpeg, &arguments, lancement(), annulation, |_| {})
                    .await
                    .map_err(pourquoi)?;
                images.push((
                    *instant,
                    copie::copie_reduite(ffmpeg, &png, 3, &dossier, annulation).await?,
                ));
            }
        }
        let jpeg = en_jpeg(ffmpeg, &toile, &dossier, annulation).await?;
        let fichier_jpeg = dossier.join("planche-video.jpg");
        fs::write(&fichier_jpeg, jpeg).map_err(Probleme::interne)?;
        let planche = copie::copie_reduite(ffmpeg, &fichier_jpeg, 1, &dossier, annulation).await?;
        Ok(PlancheVideo {
            planche,
            images,
            largeur: video.largeur,
            hauteur: video.hauteur,
            duree,
        })
    }
    .await;
    let _ = fs::remove_dir_all(&dossier);
    fait
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn la_disposition_des_prises_est_celle_de_la_page() {
        // `sheetLayout` : 1 à 3 sur une rangée, 4 en deux sur deux, 5 et 6 sur trois colonnes, puis quatre.
        let une = disposition(1);
        assert_eq!((une.colonnes, une.lignes, une.largeur, une.hauteur), (1, 1, 336, 370));
        let quatre = disposition(4);
        assert_eq!((quatre.colonnes, quatre.lignes), (2, 2));
        assert_eq!(quatre.cases[3], (336, 370));
        let douze = disposition(20);
        assert_eq!((douze.colonnes, douze.lignes, douze.cases.len()), (4, 3, 12));
        assert_eq!((douze.largeur, douze.hauteur), (1320, 1094));
    }

    #[test]
    fn les_instants_et_la_grille_d_une_video_sont_ceux_de_la_page() {
        // `storyboardCount` : 5 s à 24 images par seconde, 20 ; jamais plus de 16 ni moins de 3.
        assert_eq!(instants(5.0, 24.0), 16);
        assert_eq!(instants(1.0, 24.0), 4);
        assert_eq!(instants(0.2, 24.0), 3);
        // Une vidéo de 16 instants en 16:9 : la grille de la page (3 colonnes de cases de 303 × 170).
        assert_eq!(grille(16, 1280, 720, 1024), (3, 6, 303, 170));
        // En portrait.
        assert_eq!(grille(3, 720, 1280, 1024), (3, 1, 341, 606));
    }

    #[test]
    fn une_adresse_data_se_lit() {
        let (extension, octets) = lire_adresse("data:image/png;base64,iVBORw0KGgo=").unwrap();
        assert_eq!((extension, octets.len()), ("png", 8));
        assert!(lire_adresse("https://exemple.org/a.png").is_none());
        assert!(lire_adresse("data:text/plain;base64,QQ==").is_none());
    }

    /// La taille d'un JPEG, lue dans son en-tête (SOF0).
    fn taille_jpeg(octets: &[u8]) -> (u32, u32) {
        let ici = octets.windows(2).position(|deux| deux == [0xFF, 0xC0]).unwrap();
        let lire = |a: usize| u32::from(octets[a]) << 8 | u32::from(octets[a + 1]);
        (lire(ici + 7), lire(ici + 5))
    }

    #[tokio::test]
    async fn la_planche_de_trois_prises_et_celle_d_une_video_sont_dessinees() {
        let Some(ffmpeg) = crate::essais_communs::ffmpeg_d_essai("planches").await else {
            return;
        };
        let dossier = tempfile::tempdir().unwrap();
        let rouge = crate::essais_communs::lavfi(
            &ffmpeg,
            &dossier.path().join("rouge.png"),
            &["color=c=red:s=640x360"],
            &["-frames:v", "1"],
        )
        .await;
        let copie = copie::copie_reduite(&ffmpeg, &rouge, 1, dossier.path(), &Annulation::new())
            .await
            .unwrap();
        let prises = vec![
            ("PRISE 1".to_string(), copie.clone()),
            ("PRISE 2".to_string(), "data:image/png;base64,illisible".to_string()),
            ("PRISE 3".to_string(), copie),
        ];
        let planche = planche_des_prises(&ffmpeg, &prises, dossier.path(), &Annulation::new())
            .await
            .unwrap();
        let (_, octets) = lire_adresse(&planche).unwrap();
        // Trois prises sur une rangée : 3 × 320 + 4 × 8 de large, 320 + 34 + 2 × 8 de haut ; la seconde, illisible,
        // laisse sa case vide.
        assert_eq!(taille_jpeg(&octets), (992, 370));
        let video = crate::essais_communs::lavfi(
            &ffmpeg,
            &dossier.path().join("clip.mp4"),
            &["testsrc2=s=320x180:r=24:d=2"],
            &["-pix_fmt", "yuv420p", "-c:v", "libx264"],
        )
        .await;
        let planche = planche_de_video(&ffmpeg, &video, 24.0, dossier.path(), &Annulation::new())
            .await
            .unwrap();
        // 2 s à 24 images : 8 instants ; le premier, celui du milieu et le dernier gardés à part.
        assert_eq!(planche.images.len(), 3);
        assert_eq!((planche.largeur, planche.hauteur), (320, 180));
        let temps: Vec<f64> = planche.images.iter().map(|(t, _)| *t).collect();
        assert_eq!(temps, vec![0.125, 0.875, 1.875]);
        let (_, octets) = lire_adresse(&planche.planche).unwrap();
        assert!(!octets.is_empty());
        // Rien ne reste dans le dossier de travail.
        assert_eq!(
            fs::read_dir(dossier.path())
                .unwrap()
                .filter(|e| e
                    .as_ref()
                    .unwrap()
                    .file_name()
                    .to_string_lossy()
                    .starts_with("planche-"))
                .count(),
            0
        );
    }

    #[test]
    fn un_texte_s_ecrit_en_blanc_et_un_fond_se_mele() {
        let mut toile = Toile::new(40, 10, [0, 0, 0]);
        toile.ecrire("1", 0, 0, (1, 1));
        // Le haut du « 1 » : le point du milieu de la première rangée.
        assert_eq!(&toile.pixels[2 * 3..2 * 3 + 3], &[255, 255, 255]);
        assert_eq!(&toile.pixels[0..3], &[0, 0, 0]);
        let mut grise = Toile::new(2, 2, [200, 200, 200]);
        grise.rectangle(0, 0, 1, 1, [0, 0, 0], 0.65);
        assert_eq!(grise.pixels[0], 70);
        assert_eq!(grise.pixels[3], 200);
    }
}
