//! Les écritures de fichiers qui ne laissent jamais un fichier à moitié écrit : écrit à côté, mis sur le disque,
//! puis mis à sa place. Windows refuse parfois le remplacement un instant (un antivirus, l'indexeur, un lecteur
//! de l'application) : le renommage est alors réessayé, comme le faisait lib/update-files.mjs.

use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;

/// Les essais d'un fichier des données : une seconde environ.
pub const ESSAIS_DONNEES: u32 = 12;
/// Les essais de ce qui vient d'être téléchargé ou décompressé, qu'un antivirus lit plus longtemps : une minute.
pub const ESSAIS_LONGS: u32 = 600;

/// Un refus passager du système : un autre programme tient le fichier à cet instant.
pub fn refus_passager(erreur: &io::Error) -> bool {
    if matches!(
        erreur.kind(),
        io::ErrorKind::PermissionDenied | io::ErrorKind::ResourceBusy
    ) {
        return true;
    }
    // ERROR_SHARING_VIOLATION (32) et ERROR_LOCK_VIOLATION (33), que la bibliothèque standard ne range pas.
    cfg!(windows) && matches!(erreur.raw_os_error(), Some(32 | 33))
}

/// Le temps laissé avant l'essai `essai` (compté de 0) : 25 ms, 50, 75, puis 100.
fn attente(essai: u32) -> Duration {
    Duration::from_millis(u64::from((essai + 1) * 25).min(100))
}

/// `de` renommé en `vers`, réessayé `essais` fois tant que le refus est passager.
pub fn renommer_avec_reessai(de: &Path, vers: &Path, essais: u32) -> io::Result<()> {
    renommer_avec(de, vers, essais, |de, vers| fs::rename(de, vers), thread::sleep)
}

fn renommer_avec(
    de: &Path,
    vers: &Path,
    essais: u32,
    mut renommer: impl FnMut(&Path, &Path) -> io::Result<()>,
    mut attendre: impl FnMut(Duration),
) -> io::Result<()> {
    let mut essai = 0;
    loop {
        match renommer(de, vers) {
            Ok(()) => return Ok(()),
            Err(erreur) if essai < essais && refus_passager(&erreur) => {
                attendre(attente(essai));
                essai += 1;
            }
            Err(erreur) => return Err(erreur),
        }
    }
}

/// `nom`, un chemin écrit avec des `/`, reste dans le dossier d'où il part, et aucune de ses parties n'est cachée (`.git`).
pub fn reste_dedans(nom: &str) -> bool {
    nom.split('/').all(|partie| {
        !partie.is_empty()
            && !partie.starts_with('.')
            && !partie.contains(|c: char| c.is_control() || "\\:".contains(c))
    })
}

/// Le fichier en place n'est ni un lien ni autre chose qu'un fichier : on n'écrit jamais à travers.
fn cible_sure(chemin: &Path) -> io::Result<()> {
    match fs::symlink_metadata(chemin) {
        Ok(infos) if infos.file_type().is_symlink() || !infos.is_file() => Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("{} n'est pas un fichier ordinaire", chemin.display()),
        )),
        Ok(_) => Ok(()),
        Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(erreur) => Err(erreur),
    }
}

/// Le nom de la copie écrite à côté : un nom à elle, qu'une copie laissée par un arrêt brutal ne bloque jamais.
fn copie_de(chemin: &Path) -> PathBuf {
    let mut nom = chemin.as_os_str().to_owned();
    nom.push(format!(".{}.tmp", uuid::Uuid::new_v4()));
    PathBuf::from(nom)
}

/// Les copies de `chemin` qu'un arrêt brutal a laissées à côté de lui.
pub fn copies_laissees(chemin: &Path) -> Vec<PathBuf> {
    let est_une_copie = |entree: &fs::DirEntry| {
        let (nom, sien) = (entree.file_name(), chemin.file_name().unwrap_or_default());
        nom.to_string_lossy()
            .strip_prefix(&*sien.to_string_lossy())
            .and_then(|suite| suite.strip_prefix('.')?.strip_suffix(".tmp"))
            .is_some_and(|tirage| uuid::Uuid::try_parse(tirage).is_ok())
    };
    let autour = chemin.parent().and_then(|dossier| fs::read_dir(dossier).ok());
    autour
        .into_iter()
        .flatten()
        .flatten()
        .filter(est_une_copie)
        .map(|entree| entree.path())
        .collect()
}

fn creer_copie(copie: &Path, octets: &[u8]) -> io::Result<()> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut fichier = options.open(copie)?;
    fichier.write_all(octets)?;
    // Sur le disque avant de prendre la place du fichier : un ordinateur coupé juste après garderait sinon le
    // nouveau nom sur des octets jamais écrits. Un disque qui refuse la demande a son fichier mis en place quand même.
    if let Err(erreur) = fichier.sync_all() {
        tracing::debug!("sync refusé pour {} : {erreur}", copie.display());
    }
    Ok(())
}

/// Remplace `chemin` en entier ou pas du tout par `octets`.
pub fn ecrire_entier(chemin: &Path, octets: &[u8]) -> io::Result<()> {
    ecrire_entier_avec(chemin, octets, ESSAIS_DONNEES)
}

/// Comme `ecrire_entier`, avec le nombre d'essais du renommage.
pub fn ecrire_entier_avec(chemin: &Path, octets: &[u8], essais: u32) -> io::Result<()> {
    cible_sure(chemin)?;
    let copie = copie_de(chemin);
    let resultat = creer_copie(&copie, octets).and_then(|()| renommer_avec_reessai(&copie, chemin, essais));
    if resultat.is_err() {
        retirer_copie(&copie);
    }
    resultat
}

/// La copie laissée par un échec, retirée si on le peut ; tenue elle aussi, elle reste (l'erreur dite est celle
/// de l'écriture, pas celle-ci).
fn retirer_copie(copie: &Path) {
    for essai in 0..3 {
        match fs::remove_file(copie) {
            Ok(()) => return,
            Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => return,
            Err(erreur) if refus_passager(&erreur) && essai < 2 => thread::sleep(Duration::from_millis(100)),
            Err(erreur) => {
                tracing::warn!("copie laissée : {} ({erreur})", copie.display());
                return;
            }
        }
    }
}

/// `ecrire_entier` hors du fil des demandes : ses attentes ne bloquent pas le serveur.
pub async fn ecrire_entier_async(chemin: PathBuf, octets: Vec<u8>) -> io::Result<()> {
    tokio::task::spawn_blocking(move || ecrire_entier(&chemin, &octets))
        .await
        .map_err(io::Error::other)?
}

/// Le nombre de noms d'un fichier (ses liens physiques) : 1 pour un fichier ordinaire, plus quand un autre nom, ailleurs,
/// désigne les mêmes octets. Ce que `nlink` de Node disait partout, Windows compris, où la bibliothèque standard ne le
/// lit pas : le fichier y est ouvert (sans rien empêcher aux autres programmes) pour le demander au système.
pub fn nombre_de_noms(chemin: &Path) -> io::Result<u64> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Ok(fs::symlink_metadata(chemin)?.nlink())
    }
    #[cfg(windows)]
    {
        let fichier = fs::File::open(chemin)?;
        Ok(winapi_util::file::information(&fichier)?.number_of_links())
    }
}

/// Deux chemins mènent-ils au même fichier, par un lien, un second nom ou une autre écriture du chemin ? Non si l'un des
/// deux n'existe pas.
pub fn meme_fichier(un: &Path, autre: &Path) -> bool {
    let identite = |chemin: &Path| -> io::Result<(u64, u64)> {
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let infos = fs::metadata(chemin)?;
            Ok((infos.dev(), infos.ino()))
        }
        #[cfg(windows)]
        {
            let infos = winapi_util::file::information(&fs::File::open(chemin)?)?;
            Ok((infos.volume_serial_number(), infos.file_index()))
        }
    };
    matches!((identite(un), identite(autre)), (Ok(un), Ok(autre)) if un == autre)
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn une_ecriture_coupee_se_retrouve_a_cote_de_son_fichier() {
        let dossier = tempfile::tempdir().unwrap();
        let chemin = dossier.path().join("un.json");
        assert!(copies_laissees(&chemin).is_empty());
        let laissee = copie_de(&chemin);
        for sien in [&laissee, &copie_de(&dossier.path().join("deux.json"))] {
            fs::write(sien, b"{").unwrap();
        }
        fs::write(dossier.path().join("un.json.a-moi.tmp"), b"x").unwrap();
        assert_eq!(copies_laissees(&chemin), [laissee]);
    }

    #[test]
    fn un_meme_fichier_se_reconnait_sous_un_autre_nom() {
        let dossier = tempfile::tempdir().unwrap();
        let (un, deux, copie) = (
            dossier.path().join("un"),
            dossier.path().join("deux"),
            dossier.path().join("copie"),
        );
        fs::write(&un, b"x").unwrap();
        fs::write(&copie, b"x").unwrap();
        fs::hard_link(&un, &deux).unwrap();
        assert!(meme_fichier(&un, &deux));
        assert!(meme_fichier(&un, &dossier.path().join(".").join("un")));
        assert!(!meme_fichier(&un, &copie));
        assert!(!meme_fichier(&un, &dossier.path().join("absent")));
        if cfg!(windows) {
            assert!(meme_fichier(&un, &dossier.path().join("UN")));
            assert!(meme_fichier(&un, &dossier.path().join("un::$DATA")));
        }
    }

    #[test]
    fn un_fichier_lie_d_ailleurs_a_deux_noms() {
        let dossier = tempfile::tempdir().unwrap();
        let un = dossier.path().join("un");
        fs::write(&un, b"x").unwrap();
        assert_eq!(nombre_de_noms(&un).unwrap(), 1);
        fs::hard_link(&un, dossier.path().join("deux")).unwrap();
        assert_eq!(nombre_de_noms(&un).unwrap(), 2);
        assert_eq!(
            nombre_de_noms(&dossier.path().join("absent")).unwrap_err().kind(),
            io::ErrorKind::NotFound
        );
    }

    fn refus() -> io::Error {
        io::Error::from(io::ErrorKind::PermissionDenied)
    }

    #[test]
    fn un_refus_passager_est_reessaye() {
        let mut appels = 0;
        let mut attentes = Vec::new();
        let resultat = renommer_avec(
            Path::new("a"),
            Path::new("b"),
            ESSAIS_DONNEES,
            |_, _| {
                appels += 1;
                if appels < 4 { Err(refus()) } else { Ok(()) }
            },
            |duree| attentes.push(duree.as_millis()),
        );
        assert!(resultat.is_ok());
        assert_eq!(attentes, vec![25, 50, 75]);
    }

    #[test]
    fn un_autre_refus_n_est_pas_reessaye() {
        let mut appels = 0;
        let resultat = renommer_avec(
            Path::new("a"),
            Path::new("b"),
            ESSAIS_DONNEES,
            |_, _| {
                appels += 1;
                Err(io::Error::from(io::ErrorKind::NotFound))
            },
            |_| {},
        );
        assert!(resultat.is_err());
        assert_eq!(appels, 1);
    }

    #[test]
    fn les_essais_ont_une_fin() {
        let mut appels = 0;
        let resultat = renommer_avec(
            Path::new("a"),
            Path::new("b"),
            3,
            |_, _| {
                appels += 1;
                Err(refus())
            },
            |_| {},
        );
        assert_eq!(
            resultat.map_err(|erreur| erreur.kind()),
            Err(io::ErrorKind::PermissionDenied)
        );
        assert_eq!(appels, 4);
    }

    #[test]
    fn le_fichier_est_remplace_sans_copie_laissee() {
        let dossier = tempfile::tempdir().unwrap();
        let chemin = dossier.path().join("reglages.json");
        ecrire_entier(&chemin, b"{\"a\":1}").unwrap();
        ecrire_entier(&chemin, b"{\"a\":2}").unwrap();
        assert_eq!(fs::read(&chemin).unwrap(), b"{\"a\":2}");
        assert_eq!(fs::read_dir(dossier.path()).unwrap().count(), 1);
    }

    #[test]
    fn un_dossier_n_est_pas_remplace() {
        let dossier = tempfile::tempdir().unwrap();
        let chemin = dossier.path().join("un-dossier");
        fs::create_dir(&chemin).unwrap();
        assert!(ecrire_entier(&chemin, b"x").is_err());
        assert!(chemin.is_dir());
        assert_eq!(fs::read_dir(dossier.path()).unwrap().count(), 1);
    }

    /// Sous Windows, un fichier ouvert sans partage refuse d'être remplacé : l'écriture attend qu'il soit rendu.
    #[cfg(windows)]
    #[test]
    fn un_fichier_tenu_un_instant_est_remplace_quand_il_est_rendu() {
        use std::os::windows::fs::OpenOptionsExt;
        let dossier = tempfile::tempdir().unwrap();
        let chemin = dossier.path().join("tenu.json");
        fs::write(&chemin, b"avant").unwrap();
        let tenu = OpenOptions::new().read(true).share_mode(0).open(&chemin).unwrap();
        let rendu = thread::spawn(move || {
            thread::sleep(Duration::from_millis(150));
            drop(tenu);
        });
        // Avec une longue patience : sur un ordinateur chargé, il est rendu bien plus tard que prévu.
        ecrire_entier_avec(&chemin, b"apres", ESSAIS_LONGS).unwrap();
        rendu.join().unwrap();
        assert_eq!(fs::read(&chemin).unwrap(), b"apres");
        assert_eq!(fs::read_dir(dossier.path()).unwrap().count(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn un_lien_n_est_pas_suivi() {
        let dossier = tempfile::tempdir().unwrap();
        let vrai = dossier.path().join("vrai.json");
        let lien = dossier.path().join("lien.json");
        fs::write(&vrai, b"garde").unwrap();
        std::os::unix::fs::symlink(&vrai, &lien).unwrap();
        assert!(ecrire_entier(&lien, b"x").is_err());
        assert_eq!(fs::read(&vrai).unwrap(), b"garde");
    }
}
