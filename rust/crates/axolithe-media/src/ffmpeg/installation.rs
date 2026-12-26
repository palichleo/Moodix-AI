//! FFmpeg téléchargé à la demande, depuis les builds que ffmpeg.org renvoie, version et empreinte fixées : jamais
//! dans git, jamais livré avec Axolithe. Linux et Windows : les builds de BtbN (GitHub, la construction de fin de mois,
//! gardée deux ans), en GPL pour libx264 ; Mac : ceux d'evermeet.cx (Intel : sur Apple Silicon, ils tournent par
//! Rosetta). Ce sont des programmes à part, lancés comme tels : leur licence ne touche pas celle d'Axolithe
//! (THIRD_PARTY_NOTICES.md).
//!
//! Installé dans `<dossier>/<version>/` : `ffmpeg`, `ffprobe` et la licence. L'archive est téléchargée à côté
//! (`axolithe_net::telecharger` : reprise, empreinte vérifiée), extraite dans un dossier à part, puis mise à sa place
//! d'un seul renommage : jamais un FFmpeg à moitié installé.

use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};

use axolithe_core::{Annulation, Code, Probleme};

use super::nom_programme;

/// Une archive à télécharger : où, son empreinte et sa taille, et ce qu'on y prend.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Archive {
    pub adresse: &'static str,
    pub sha256: &'static str,
    pub taille: u64,
    pub genre: GenreArchive,
    /// Les fichiers pris : (chemin dans l'archive, nom une fois installé).
    pub fichiers: &'static [(&'static str, &'static str)],
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GenreArchive {
    Zip,
    TarXz,
}

/// Le FFmpeg d'un système : sa version (le nom de son dossier) et ses archives.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SourceFfmpeg {
    pub version: &'static str,
    pub archives: &'static [Archive],
}

/// Les builds pris, un par système.
pub const SOURCES: &[(&str, &str, SourceFfmpeg)] = &[
    (
        "windows",
        "x86_64",
        SourceFfmpeg {
            version: "8.1.3-btbn-2026-11-30",
            archives: &[Archive {
                adresse: "https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-11-30-12-45/ffmpeg-n8.1.3-1018-g945159fc5b-win64-gpl-8.1.zip",
                sha256: "69f58130894c67902d03a475cc3faec8ed621118f803b32a954d430035762264",
                taille: 197_534_738,
                genre: GenreArchive::Zip,
                fichiers: &[
                    (
                        "ffmpeg-n8.1.3-1018-g945159fc5b-win64-gpl-8.1/bin/ffmpeg.exe",
                        "ffmpeg.exe",
                    ),
                    (
                        "ffmpeg-n8.1.3-1018-g945159fc5b-win64-gpl-8.1/bin/ffprobe.exe",
                        "ffprobe.exe",
                    ),
                    (
                        "ffmpeg-n8.1.3-1018-g945159fc5b-win64-gpl-8.1/LICENSE.txt",
                        "LICENSE.txt",
                    ),
                ],
            }],
        },
    ),
    (
        "linux",
        "x86_64",
        SourceFfmpeg {
            version: "8.1.3-btbn-2026-11-30",
            archives: &[Archive {
                adresse: "https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-11-30-12-45/ffmpeg-n8.1.3-1018-g945159fc5b-linux64-gpl-8.1.tar.xz",
                sha256: "3bd3f0fbc19de29dc1ab395ca8539cd4f202d6a95be6a7ff7a8e2ddb966f92da",
                taille: 62_407_624,
                genre: GenreArchive::TarXz,
                fichiers: &[
                    ("ffmpeg-n8.1.3-1018-g945159fc5b-linux64-gpl-8.1/bin/ffmpeg", "ffmpeg"),
                    ("ffmpeg-n8.1.3-1018-g945159fc5b-linux64-gpl-8.1/bin/ffprobe", "ffprobe"),
                    (
                        "ffmpeg-n8.1.3-1018-g945159fc5b-linux64-gpl-8.1/LICENSE.txt",
                        "LICENSE.txt",
                    ),
                ],
            }],
        },
    ),
    (
        "linux",
        "aarch64",
        SourceFfmpeg {
            version: "8.1.3-btbn-2026-11-30",
            archives: &[Archive {
                adresse: "https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-11-30-12-45/ffmpeg-n8.1.3-1018-g945159fc5b-linuxarm64-gpl-8.1.tar.xz",
                sha256: "ecc3b94e08441bbb1d1ed4e1d27c6000d8f8e7069a74661db639b8228fce6fdd",
                taille: 52_312_220,
                genre: GenreArchive::TarXz,
                fichiers: &[
                    ("ffmpeg-n8.1.3-1018-g945159fc5b-linuxarm64-gpl-8.1/bin/ffmpeg", "ffmpeg"),
                    (
                        "ffmpeg-n8.1.3-1018-g945159fc5b-linuxarm64-gpl-8.1/bin/ffprobe",
                        "ffprobe",
                    ),
                    (
                        "ffmpeg-n8.1.3-1018-g945159fc5b-linuxarm64-gpl-8.1/LICENSE.txt",
                        "LICENSE.txt",
                    ),
                ],
            }],
        },
    ),
    (
        "macos",
        "x86_64",
        SourceFfmpeg {
            version: "8.1-evermeet",
            archives: &EVERMEET,
        },
    ),
    // Apple Silicon : le même programme Intel, par Rosetta (evermeet.cx ne construit que pour Intel).
    (
        "macos",
        "aarch64",
        SourceFfmpeg {
            version: "8.1-evermeet",
            archives: &EVERMEET,
        },
    ),
];

const EVERMEET: [Archive; 2] = [
    Archive {
        adresse: "https://evermeet.cx/ffmpeg/ffmpeg-8.1.zip",
        sha256: "d67db25908eff64b7d0eaa73784f0c55728d9e036a96931095fcf8e8968eefab",
        taille: 25_927_146,
        genre: GenreArchive::Zip,
        fichiers: &[("ffmpeg", "ffmpeg")],
    },
    Archive {
        adresse: "https://evermeet.cx/ffmpeg/ffprobe-8.1.zip",
        sha256: "b6e9bf4f4ab2992dace205498d99d9e2ede684e3e8ae89485cadd3b91711ea04",
        taille: 25_833_229,
        genre: GenreArchive::Zip,
        fichiers: &[("ffprobe", "ffprobe")],
    },
];

/// La source de ce système, s'il en a une.
pub fn source() -> Option<SourceFfmpeg> {
    SOURCES
        .iter()
        .find(|(systeme, processeur, _)| *systeme == std::env::consts::OS && *processeur == std::env::consts::ARCH)
        .map(|(_, _, source)| *source)
}

/// `ffmpeg` et `ffprobe` installés dans `dossier` pour la source de ce système, s'ils y sont.
pub fn installe(dossier: &Path) -> Option<(PathBuf, PathBuf)> {
    installe_de(source()?, dossier)
}

/// `ffmpeg` et `ffprobe` de `source` installés dans `dossier`, s'ils y sont.
pub fn installe_de(source: SourceFfmpeg, dossier: &Path) -> Option<(PathBuf, PathBuf)> {
    let ici = dossier.join(source.version);
    let ffmpeg = ici.join(nom_programme("ffmpeg"));
    let ffprobe = ici.join(nom_programme("ffprobe"));
    (ffmpeg.is_file() && ffprobe.is_file()).then_some((ffmpeg, ffprobe))
}

/// Télécharge et installe le FFmpeg de ce système dans `dossier` ; `avancee(reçus, total)` pendant le téléchargement.
/// Les archives sont retirées une fois extraites ; une installation d'avant d'une autre version aussi.
pub async fn installer(
    dossier: &Path,
    annulation: &Annulation,
    avancee: impl FnMut(u64, u64),
) -> Result<(PathBuf, PathBuf), Probleme> {
    let source = source().ok_or_else(|| Probleme::new(Code::FfmpegSansSource))?;
    installer_source(source, dossier, annulation, avancee).await
}

/// Installe `source` dans `dossier` (`installer` : celle de ce système).
pub async fn installer_source(
    source: SourceFfmpeg,
    dossier: &Path,
    annulation: &Annulation,
    mut avancee: impl FnMut(u64, u64),
) -> Result<(PathBuf, PathBuf), Probleme> {
    if let Some(deja) = installe_de(source, dossier) {
        return Ok(deja);
    }
    let total: u64 = source.archives.iter().map(|archive| archive.taille).sum();
    let place = axolithe_core::disque::place(dossier).map_err(Probleme::interne)?;
    // L'archive, puis ce qu'on en tire : deux fois sa taille, et de la marge.
    if place.libre < total * 2 + 64 * 1024 * 1024 {
        return Err(Probleme::new(Code::DisquePlein).avec("nom", "FFmpeg"));
    }
    fs::create_dir_all(dossier).map_err(Probleme::interne)?;
    let travail = dossier.join(format!(".installation-{}", uuid::Uuid::new_v4().simple()));
    let fait = async {
        fs::create_dir_all(&travail).map_err(Probleme::interne)?;
        let mut deja = 0;
        for (rang, archive) in source.archives.iter().enumerate() {
            let vers = dossier.join(format!(".archive-{rang}-{}", nom_archive(archive)));
            let demande = axolithe_net::Demande {
                adresse: archive.adresse.to_owned(),
                vers: vers.clone(),
                taille: Some(archive.taille),
                taille_max: Some(archive.taille),
                sha256: Some(archive.sha256.to_owned()),
                entetes: Vec::new(),
                ..axolithe_net::Demande::default()
            };
            axolithe_net::telecharger(&demande, |etat| avancee(deja + etat.recus, total), annulation).await?;
            deja += archive.taille;
            let extraite = {
                let (vers, travail) = (vers.clone(), travail.clone());
                let archive = *archive;
                tokio::task::spawn_blocking(move || extraire(&vers, archive, &travail))
                    .await
                    .map_err(Probleme::interne)?
            };
            let _ = fs::remove_file(&vers);
            extraite.map_err(|erreur| Probleme::new(Code::FfmpegArchiveIllisible).cause(erreur))?;
        }
        let ici = dossier.join(source.version);
        axolithe_core::fichiers::renommer_avec_reessai(&travail, &ici, axolithe_core::fichiers::ESSAIS_LONGS)
            .map_err(Probleme::interne)?;
        Ok::<_, Probleme>(())
    }
    .await;
    if travail.exists() {
        let _ = fs::remove_dir_all(&travail);
    }
    fait?;
    // Les versions d'avant partent : une seule est gardée.
    if let Ok(entrees) = fs::read_dir(dossier) {
        for entree in entrees.flatten() {
            let nom = entree.file_name();
            if nom != source.version && entree.path().is_dir() && !nom.to_string_lossy().starts_with(".installation") {
                let _ = fs::remove_dir_all(entree.path());
            }
        }
    }
    installe_de(source, dossier).ok_or_else(|| Probleme::new(Code::FfmpegArchiveIllisible))
}

fn nom_archive(archive: &Archive) -> &str {
    archive.adresse.rsplit('/').next().unwrap_or("archive")
}

/// Tire de l'archive les fichiers qu'on y prend, dans `dossier`. Rien d'autre n'est écrit : un nom de l'archive
/// n'est jamais un chemin où écrire.
pub fn extraire(archive: &Path, quoi: Archive, dossier: &Path) -> io::Result<()> {
    let mut trouves = vec![false; quoi.fichiers.len()];
    let mut prendre = |nom: &str, lecteur: &mut dyn Read| -> io::Result<()> {
        if let Some(rang) = quoi.fichiers.iter().position(|(dedans, _)| *dedans == nom) {
            let vers = dossier.join(quoi.fichiers[rang].1);
            let mut fichier = File::create(&vers)?;
            io::copy(lecteur, &mut fichier)?;
            fichier.sync_all()?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&vers, fs::Permissions::from_mode(0o755))?;
            }
            trouves[rang] = true;
        }
        Ok(())
    };
    match quoi.genre {
        GenreArchive::Zip => {
            let mut zip = ::zip::ZipArchive::new(File::open(archive)?).map_err(io::Error::other)?;
            for rang in 0..zip.len() {
                let mut entree = zip.by_index(rang).map_err(io::Error::other)?;
                let nom = entree.name().map_err(io::Error::other)?.into_owned();
                prendre(&nom, &mut entree)?;
            }
        }
        GenreArchive::TarXz => {
            // Décompressée dans un fichier à côté, jamais en mémoire (deux cents mégaoctets).
            let decompressee = dossier.join(".archive.tar");
            {
                let mut sortie = io::BufWriter::new(File::create(&decompressee)?);
                lzma_rs::xz_decompress(&mut io::BufReader::new(File::open(archive)?), &mut sortie)
                    .map_err(io::Error::other)?;
                io::Write::flush(&mut sortie)?;
            }
            let fait = (|| -> io::Result<()> {
                let mut tar = tar::Archive::new(io::BufReader::new(File::open(&decompressee)?));
                for entree in tar.entries()? {
                    let mut entree = entree?;
                    let nom = entree.path()?.to_string_lossy().into_owned();
                    prendre(&nom, &mut entree)?;
                }
                Ok(())
            })();
            let _ = fs::remove_file(&decompressee);
            fait?;
        }
    }
    if let Some(rang) = trouves.iter().position(|trouve| !trouve) {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            format!("{} absent de l'archive", quoi.fichiers[rang].0),
        ));
    }
    Ok(())
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn chaque_systeme_d_axolithe_a_sa_source_et_ses_empreintes() {
        for (systeme, processeur) in [
            ("windows", "x86_64"),
            ("linux", "x86_64"),
            ("linux", "aarch64"),
            ("macos", "x86_64"),
            ("macos", "aarch64"),
        ] {
            let (_, _, source) = SOURCES
                .iter()
                .find(|(s, p, _)| *s == systeme && *p == processeur)
                .unwrap();
            for archive in source.archives {
                assert!(archive.adresse.starts_with("https://"), "{}", archive.adresse);
                assert!(archive.adresse.ends_with(nom_archive(archive)));
                assert_eq!(archive.sha256.len(), 64);
                assert!(archive.sha256.chars().all(|lettre| lettre.is_ascii_hexdigit()));
                assert!(archive.taille > 1_000_000);
                assert!(
                    archive.fichiers.iter().any(|(_, nom)| nom.starts_with("ffmpeg"))
                        || archive.fichiers.iter().any(|(_, nom)| nom.starts_with("ffprobe"))
                );
            }
            // Chaque adresse dit l'archive de son système.
            if systeme != "macos" {
                let adresse = source.archives[0].adresse;
                let attendu = match (systeme, processeur) {
                    ("windows", _) => "win64-gpl",
                    (_, "x86_64") => "linux64-gpl",
                    _ => "linuxarm64-gpl",
                };
                assert!(adresse.contains(attendu), "{adresse}");
                assert!(
                    source.archives[0]
                        .fichiers
                        .iter()
                        .all(|(dedans, _)| adresse.contains(dedans.split('/').next().unwrap()))
                );
            }
        }
    }

    #[test]
    fn seuls_les_fichiers_nommes_sont_tires_d_un_zip() {
        let dossier = tempfile::tempdir().unwrap();
        let archive = dossier.path().join("a.zip");
        {
            let mut zip = ::zip::ZipWriter::new(File::create(&archive).unwrap());
            let options = ::zip::write::SimpleFileOptions::default();
            for (nom, contenu) in [
                ("x/bin/ffmpeg.exe", "m"),
                ("x/bin/ffprobe.exe", "p"),
                ("../../echappe.txt", "non"),
            ] {
                zip.start_file(nom, options).unwrap();
                std::io::Write::write_all(&mut zip, contenu.as_bytes()).unwrap();
            }
            zip.finish().unwrap();
        }
        let installe = dossier.path().join("installe");
        fs::create_dir(&installe).unwrap();
        let quoi = Archive {
            adresse: "https://exemple.test/a.zip",
            sha256: "",
            taille: 0,
            genre: GenreArchive::Zip,
            fichiers: &[("x/bin/ffmpeg.exe", "ffmpeg.exe"), ("x/bin/ffprobe.exe", "ffprobe.exe")],
        };
        extraire(&archive, quoi, &installe).unwrap();
        assert_eq!(fs::read_to_string(installe.join("ffmpeg.exe")).unwrap(), "m");
        assert_eq!(fs::read_dir(&installe).unwrap().count(), 2);
        assert!(!dossier.path().parent().unwrap().join("echappe.txt").exists());
        let manque = Archive {
            fichiers: &[("x/bin/absent", "absent")],
            ..quoi
        };
        assert!(extraire(&archive, manque, &installe).is_err());
    }

    /// Un serveur d'une archive, sur cette machine : il répond la même chose à chaque demande.
    async fn servir(octets: Vec<u8>) -> String {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let ecoute = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let adresse = ecoute.local_addr().unwrap();
        tokio::spawn(async move {
            while let Ok((mut flux, _)) = ecoute.accept().await {
                let octets = octets.clone();
                tokio::spawn(async move {
                    let mut demande = [0u8; 4096];
                    let _ = flux.read(&mut demande).await;
                    let tete = format!(
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        octets.len()
                    );
                    let _ = flux.write_all(tete.as_bytes()).await;
                    let _ = flux.write_all(&octets).await;
                });
            }
        });
        format!("http://{adresse}/ffmpeg.zip")
    }

    #[tokio::test]
    async fn une_archive_telechargee_verifiee_et_installee_d_un_seul_coup() {
        use sha2::Digest;
        let mut octets = Vec::new();
        {
            let mut zip = ::zip::ZipWriter::new(std::io::Cursor::new(&mut octets));
            let options = ::zip::write::SimpleFileOptions::default();
            for (nom, contenu) in [
                ("d/bin/ffmpeg.exe", "m"),
                ("d/bin/ffprobe.exe", "p"),
                ("d/LICENSE.txt", "GPL"),
            ] {
                zip.start_file(nom, options).unwrap();
                std::io::Write::write_all(&mut zip, contenu.as_bytes()).unwrap();
            }
            zip.finish().unwrap();
        }
        let empreinte: String = sha2::Sha256::digest(&octets)
            .iter()
            .map(|octet| format!("{octet:02x}"))
            .collect();
        let adresse: &'static str = Box::leak(servir(octets.clone()).await.into_boxed_str());
        let archive = Archive {
            adresse,
            sha256: Box::leak(empreinte.into_boxed_str()),
            taille: octets.len() as u64,
            genre: GenreArchive::Zip,
            // Installés sous le nom des programmes de ce système (« ffmpeg.exe » sous Windows, « ffmpeg » ailleurs).
            fichiers: if cfg!(windows) {
                &[
                    ("d/bin/ffmpeg.exe", "ffmpeg.exe"),
                    ("d/bin/ffprobe.exe", "ffprobe.exe"),
                    ("d/LICENSE.txt", "LICENSE.txt"),
                ]
            } else {
                &[
                    ("d/bin/ffmpeg.exe", "ffmpeg"),
                    ("d/bin/ffprobe.exe", "ffprobe"),
                    ("d/LICENSE.txt", "LICENSE.txt"),
                ]
            },
        };
        let archives: &'static [Archive] = Box::leak(vec![archive].into_boxed_slice());
        let source = SourceFfmpeg {
            version: "essai-1",
            archives,
        };
        let dossier = tempfile::tempdir().unwrap();
        let ici = dossier.path().join("engines").join("ffmpeg");
        // Une version d'avant : elle part une fois la nouvelle en place.
        fs::create_dir_all(ici.join("essai-0")).unwrap();
        let mut vu = 0;
        let (ffmpeg, ffprobe) = installer_source(source, &ici, &Annulation::new(), |recus, _| vu = recus)
            .await
            .unwrap();
        assert_eq!(vu, octets.len() as u64);
        assert_eq!(fs::read_to_string(&ffmpeg).unwrap(), "m");
        assert_eq!(fs::read_to_string(&ffprobe).unwrap(), "p");
        let mut restes: Vec<String> = fs::read_dir(&ici)
            .unwrap()
            .flatten()
            .map(|entree| entree.file_name().to_string_lossy().into_owned())
            .collect();
        restes.sort();
        assert_eq!(restes, ["essai-1"], "ni l'archive ni la version d'avant");
        // Une empreinte qui ne correspond pas : rien d'installé.
        let fausse = Archive {
            sha256: Box::leak("0".repeat(64).into_boxed_str()),
            ..archive
        };
        let source = SourceFfmpeg {
            version: "essai-2",
            archives: Box::leak(vec![fausse].into_boxed_slice()),
        };
        let refus = installer_source(source, &ici, &Annulation::new(), |_, _| {})
            .await
            .unwrap_err();
        assert_eq!(refus.code, Code::TelechargementEmpreinte);
        assert!(!ici.join("essai-2").exists());
    }
}
