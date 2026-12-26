//! Plusieurs prises choisies dans les Archives téléchargées d'un coup (lib/takes-zip.mjs) : un ZIP de leurs fichiers
//! tels qu'ils sont, sans compression (images, clips et sons le sont déjà), écrit au fil de l'envoi. Un en-tête local
//! et les octets de chaque fichier, puis le répertoire central et sa fin. Pas de ZIP64 : une archive plus grande que
//! `LIMITE` est refusée avant d'être commencée.
//!
//! Chaque fichier est lu deux fois (son CRC d'abord, puis ses octets) plutôt que gardé entier en mémoire.

use std::path::PathBuf;
use std::time::SystemTime;

use tokio::io::{AsyncReadExt, AsyncWrite, AsyncWriteExt};

use crate::fiche::crc32_suite;

/// La plus grande archive écrite : sous 4 Gio, de la place gardée pour ses en-têtes.
pub const LIMITE: u64 = 0xffff_ffff - 16 * 1024 * 1024;
/// Le plus de prises dans une archive (un ZIP sans ZIP64 tient 65 535 fichiers).
pub const FICHIERS: usize = 5000;
const MORCEAU: usize = 1024 * 1024;

/// Un fichier de l'archive : son nom dedans, son chemin, sa taille mesurée, sa date.
#[derive(Debug, Clone)]
pub struct FichierZip {
    pub nom: String,
    pub chemin: PathBuf,
    pub taille: u64,
    pub date: Option<SystemTime>,
}

/// La longueur de l'archive, connue avant de l'écrire (son `Content-Length`).
pub fn longueur(fichiers: &[FichierZip]) -> u64 {
    fichiers
        .iter()
        .map(|fichier| 30 + 46 + 2 * fichier.nom.len() as u64 + fichier.taille)
        .sum::<u64>()
        + 22
}

/// Les noms des fichiers dans l'archive, dans leur ordre : chacun le sien ; un second « nuit.png » devient
/// « nuit (2).png » (sans tenir compte des majuscules).
pub fn noms(noms: &[String]) -> Vec<String> {
    let mut pris = std::collections::HashSet::new();
    noms.iter()
        .map(|nom| {
            let (tige, extension) = match nom.rfind('.') {
                Some(point) if point > 0 => (&nom[..point], &nom[point..]),
                _ => (nom.as_str(), ""),
            };
            let mut donne = nom.clone();
            let mut compte = 1;
            while pris.contains(&donne.to_lowercase()) {
                compte += 1;
                donne = format!("{tige} ({compte}){extension}");
            }
            pris.insert(donne.to_lowercase());
            donne
        })
        .collect()
}

/// L'heure et le jour d'une date comme un ZIP les écrit (depuis 1980), à l'heure de cet ordinateur comme le font les
/// outils d'archive (`dosTime`) ; avant 1980 ou illisible : le 1er janvier 1980.
fn dos(date: Option<SystemTime>) -> (u16, u16) {
    dos_dans(date, &jiff::tz::TimeZone::system())
}

fn dos_dans(date: Option<SystemTime>, zone: &jiff::tz::TimeZone) -> (u16, u16) {
    let locale = date
        .and_then(|date| jiff::Timestamp::try_from(date).ok())
        .map(|instant| instant.to_zoned_datetime(zone.clone()))
        .filter(|locale| locale.year() >= 1980);
    let Some(locale) = locale else {
        return (0, (1 << 5) | 1);
    };
    let nombre = |valeur: i8| u16::try_from(valeur).unwrap_or(0);
    let heure = (nombre(locale.hour()) << 11) | (nombre(locale.minute()) << 5) | (nombre(locale.second()) / 2);
    let annee = u16::try_from(locale.year() - 1980).unwrap_or(0);
    let jour = (annee << 9) | (nombre(locale.month()) << 5) | nombre(locale.day());
    (heure, jour)
}

/// Écrit l'archive de `fichiers` dans `sortie`. Un fichier dont la taille a changé depuis sa mesure l'arrête.
pub async fn ecrire<W: AsyncWrite + Unpin>(fichiers: &[FichierZip], sortie: &mut W) -> std::io::Result<()> {
    struct Entree {
        nom: Vec<u8>,
        crc: u32,
        taille: u32,
        heure: u16,
        jour: u16,
        decalage: u32,
    }
    let change = || std::io::Error::other("Un fichier a changé pendant la préparation de l’archive.");
    let trop = || std::io::Error::other("archive trop grande");
    let mut entrees = Vec::new();
    let mut decalage: u64 = 0;
    let mut tampon = vec![0u8; MORCEAU];
    for fichier in fichiers {
        // Son CRC d'abord.
        let mut lu = tokio::fs::File::open(&fichier.chemin).await?;
        let mut crc = 0;
        let mut taille: u64 = 0;
        loop {
            let n = lu.read(&mut tampon).await?;
            if n == 0 {
                break;
            }
            crc = crc32_suite(crc, &tampon[..n]);
            taille += n as u64;
        }
        if taille != fichier.taille {
            return Err(change());
        }
        let nom = fichier.nom.as_bytes().to_vec();
        let (heure, jour) = dos(fichier.date);
        let taille32 = u32::try_from(taille).map_err(|_| trop())?;
        let mut tete = Vec::with_capacity(30 + nom.len());
        tete.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        tete.extend_from_slice(&20u16.to_le_bytes());
        // Son nom en UTF-8 (bit 11), gardé tel quel (méthode 0).
        tete.extend_from_slice(&0x0800u16.to_le_bytes());
        tete.extend_from_slice(&0u16.to_le_bytes());
        tete.extend_from_slice(&heure.to_le_bytes());
        tete.extend_from_slice(&jour.to_le_bytes());
        tete.extend_from_slice(&crc.to_le_bytes());
        tete.extend_from_slice(&taille32.to_le_bytes());
        tete.extend_from_slice(&taille32.to_le_bytes());
        tete.extend_from_slice(&u16::try_from(nom.len()).map_err(|_| trop())?.to_le_bytes());
        tete.extend_from_slice(&0u16.to_le_bytes());
        tete.extend_from_slice(&nom);
        sortie.write_all(&tete).await?;
        // Puis ses octets, au fil de l'envoi.
        let mut lu = tokio::fs::File::open(&fichier.chemin).await?;
        let mut envoye: u64 = 0;
        let mut verifie = 0;
        loop {
            let n = lu.read(&mut tampon).await?;
            if n == 0 {
                break;
            }
            verifie = crc32_suite(verifie, &tampon[..n]);
            envoye += n as u64;
            if envoye > taille {
                return Err(change());
            }
            sortie.write_all(&tampon[..n]).await?;
        }
        if envoye != taille || verifie != crc {
            return Err(change());
        }
        entrees.push(Entree {
            crc,
            taille: taille32,
            heure,
            jour,
            decalage: u32::try_from(decalage).map_err(|_| trop())?,
            nom: nom.clone(),
        });
        decalage += 30 + nom.len() as u64 + taille;
    }
    let mut repertoire = Vec::new();
    for entree in &entrees {
        repertoire.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
        repertoire.extend_from_slice(&20u16.to_le_bytes());
        repertoire.extend_from_slice(&20u16.to_le_bytes());
        repertoire.extend_from_slice(&0x0800u16.to_le_bytes());
        repertoire.extend_from_slice(&0u16.to_le_bytes());
        repertoire.extend_from_slice(&entree.heure.to_le_bytes());
        repertoire.extend_from_slice(&entree.jour.to_le_bytes());
        repertoire.extend_from_slice(&entree.crc.to_le_bytes());
        repertoire.extend_from_slice(&entree.taille.to_le_bytes());
        repertoire.extend_from_slice(&entree.taille.to_le_bytes());
        repertoire.extend_from_slice(&(entree.nom.len() as u16).to_le_bytes());
        repertoire.extend_from_slice(&[0; 12]);
        repertoire.extend_from_slice(&entree.decalage.to_le_bytes());
        repertoire.extend_from_slice(&entree.nom);
    }
    let nombre = u16::try_from(entrees.len()).map_err(|_| trop())?;
    let mut fin = Vec::with_capacity(22);
    fin.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    fin.extend_from_slice(&[0; 4]);
    fin.extend_from_slice(&nombre.to_le_bytes());
    fin.extend_from_slice(&nombre.to_le_bytes());
    fin.extend_from_slice(&u32::try_from(repertoire.len()).map_err(|_| trop())?.to_le_bytes());
    fin.extend_from_slice(&u32::try_from(decalage).map_err(|_| trop())?.to_le_bytes());
    fin.extend_from_slice(&[0; 2]);
    sortie.write_all(&repertoire).await?;
    sortie.write_all(&fin).await?;
    sortie.flush().await
}

/// Les archives demandées, gardées quelques minutes à une adresse à elles (`/media/zips/<id>`).
#[derive(Debug, Default)]
pub struct Archives {
    gardees: std::sync::Mutex<std::collections::HashMap<String, (Vec<FichierZip>, std::time::Instant)>>,
}

/// Le temps qu'une archive demandée reste à son adresse.
pub const GARDEE: std::time::Duration = std::time::Duration::from_secs(30 * 60);

impl Archives {
    /// Garde `fichiers` sous un identifiant neuf (et oublie celles de plus de `GARDEE`).
    pub fn garder(&self, fichiers: Vec<FichierZip>) -> String {
        let id = uuid::Uuid::new_v4().to_string();
        let mut gardees = self.gardees.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        gardees.retain(|_, (_, quand)| quand.elapsed() <= GARDEE);
        gardees.insert(id.clone(), (fichiers, std::time::Instant::now()));
        id
    }

    pub fn lire(&self, id: &str) -> Option<Vec<FichierZip>> {
        let gardees = self.gardees.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        gardees
            .get(id)
            .filter(|(_, quand)| quand.elapsed() <= GARDEE)
            .map(|(fichiers, _)| fichiers.clone())
    }
}

/// Le nom de l'archive de `nombre` prises : « Axolithe · 3 prises.zip ».
pub fn nom_d_archive(nombre: usize) -> String {
    format!(
        "Axolithe · {nombre} {}.zip",
        if nombre > 1 { "prises" } else { "prise" }
    )
}

#[cfg(test)]
mod essais {
    use super::*;
    use std::io::Read;

    #[test]
    fn chaque_nom_le_sien() {
        let donnes: Vec<String> = ["nuit.png", "Nuit.png", "nuit.png", "clip", ".cache"]
            .iter()
            .map(|nom| (*nom).to_owned())
            .collect();
        assert_eq!(
            noms(&donnes),
            ["nuit.png", "Nuit (2).png", "nuit (3).png", "clip", ".cache"]
        );
    }

    /// La date de chaque fichier à l'heure locale, comme l'ancien serveur l'écrivait (`getHours`, `getDate`).
    #[test]
    fn la_date_d_un_fichier_a_l_heure_locale() {
        let paris = jiff::tz::TimeZone::get("Europe/Paris").unwrap();
        let date = |texte: &str| Some(SystemTime::try_from(texte.parse::<jiff::Timestamp>().unwrap()).unwrap());
        // 14 h 30 min 06 s le 14/07/2026 à Paris (heure d'été), 12 h 30 en temps universel.
        assert_eq!(
            dos_dans(date("2026-07-14T12:30:06Z"), &paris),
            ((14 << 11) | (30 << 5) | 3, (46 << 9) | (7 << 5) | 14)
        );
        // Le 31/12 à 23 h 30 en temps universel est le 1er janvier à Paris.
        assert_eq!(
            dos_dans(date("2026-12-31T23:30:00Z"), &paris),
            (30 << 5, (47 << 9) | (1 << 5) | 1)
        );
        assert_eq!(dos_dans(date("1979-06-01T12:00:00Z"), &paris), (0, (1 << 5) | 1));
        assert_eq!(dos_dans(None, &paris), (0, (1 << 5) | 1));
    }

    #[tokio::test]
    async fn l_archive_de_plusieurs_prises_leurs_fichiers_tels_quels_sa_longueur_connue() {
        let dossier = tempfile::tempdir().unwrap();
        let mut fichiers = Vec::new();
        for (nom, contenu) in [
            ("été.png", &b"image"[..]),
            ("clip.mp4", &[7u8; 3000][..]),
            ("vide.wav", &b""[..]),
        ] {
            let chemin = dossier.path().join(nom);
            std::fs::write(&chemin, contenu).unwrap();
            fichiers.push(FichierZip {
                nom: nom.to_owned(),
                chemin,
                taille: contenu.len() as u64,
                date: Some(SystemTime::now()),
            });
        }
        let mut archive = Vec::new();
        ecrire(&fichiers, &mut archive).await.unwrap();
        assert_eq!(archive.len() as u64, longueur(&fichiers));
        // Relue par une autre bibliothèque : les mêmes fichiers, les mêmes octets.
        let mut lu = ::zip::ZipArchive::new(std::io::Cursor::new(archive)).unwrap();
        assert_eq!(lu.len(), 3);
        let mut contenu = Vec::new();
        lu.by_name("clip.mp4").unwrap().read_to_end(&mut contenu).unwrap();
        assert_eq!(contenu, vec![7u8; 3000]);
        let mut image = String::new();
        lu.by_name("été.png").unwrap().read_to_string(&mut image).unwrap();
        assert_eq!(image, "image");
        // Un fichier qui a changé depuis sa mesure arrête l'archive.
        fichiers[1].taille = 10;
        assert!(ecrire(&fichiers, &mut Vec::new()).await.is_err());
    }
}
