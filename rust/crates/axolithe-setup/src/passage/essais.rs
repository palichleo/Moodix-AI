use super::*;
use axolithe_core::ancien_nom::avant;

use crate::disposition::ACTUELLE;
use crate::entretien::desinstaller;
use crate::essais_communs::{Muet, choix, fausse_version, faux_paquet};
use crate::installation::{Provenance, installer_le_programme};
use crate::source::SourcePaquet;

/// Une installation sous l'ancien nom, et la version neuve qui tourne et a fait ses preuves : ses données ont pris le nom neuf.
struct Chez {
    ici: tempfile::TempDir,
    disposition: Disposition,
    donnees: PathBuf,
}

const NEUVE: &str = "0.7.400";

/// `chemin` prend l'ancien nom, là où il est.
fn vieillir(chemin: &Path) -> PathBuf {
    let vieux = chemin.with_file_name(avant(&chemin.file_name().unwrap().to_string_lossy()));
    fs::rename(chemin, &vieux).unwrap();
    vieux
}

async fn d_avant() -> Chez {
    let ici = tempfile::tempdir().unwrap();
    let choix = choix(ici.path());
    let provenance = Provenance::Locale(SourcePaquet::Fichier(faux_paquet(ici.path(), "0.7.349")));
    let (disposition, _) = installer_le_programme(&choix, &provenance, &Muet::new()).await.unwrap();
    // Tout ce que l'installeur a posé, comme celui d'avant le posait.
    let version = disposition.version("0.7.349");
    for nom in [
        disposition::outil_lanceur(),
        disposition::outil_installeur(),
        disposition::nom_programme(),
    ] {
        vieillir(&version.join(nom));
    }
    let places = disposition.places().map(|place| vieillir(&place));
    let mut installation = disposition.installation().unwrap();
    integration::retirer(&installation.integration, &installation.programme);
    let raccourci = |dossier: &Option<PathBuf>| {
        let place = dossier.as_ref().unwrap().join(avant("Axolithe.lnk"));
        fs::create_dir_all(place.parent().unwrap()).unwrap();
        fs::write(&place, places[0].to_string_lossy().as_bytes()).unwrap();
        Some(place)
    };
    let e = &choix.emplacements;
    fs::create_dir_all(&e.configuration).unwrap();
    let dossiers = e.configuration.join("dossiers.json");
    fs::write(&dossiers, "{}").unwrap();
    installation.integration = Integration {
        menu: raccourci(&e.menu),
        bureau: raccourci(&e.bureau),
        icone: None,
        registre: e.registre.as_deref().map(avant),
        dossiers: Some(dossiers),
    };
    #[cfg(windows)]
    if let Some(cle) = &installation.integration.registre {
        let (cle, _) = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
            .create_subkey(cle)
            .unwrap();
        cle.set_value("InstallLocation", &installation.programme.display().to_string())
            .unwrap();
    }
    disposition.ecrire_installation(&installation).unwrap();
    // La version neuve, à côté ; son relais porte l'ancien nom du programme.
    let neuve = disposition.version(NEUVE);
    fausse_version(&neuve, NEUVE);
    fs::write(neuve.join(avant(disposition::nom_programme())), "relais").unwrap();
    disposition
        .basculer(&Actuelle {
            version: NEUVE.into(),
            precedente: Some("0.7.349".into()),
        })
        .unwrap();
    let donnees = installation.donnees;
    fs::create_dir_all(&donnees).unwrap();
    fs::write(donnees.join("axolithe.sqlite"), "").unwrap();
    Chez {
        ici,
        disposition,
        donnees,
    }
}

impl Chez {
    fn passer(&self) {
        couper_le_retour(&self.disposition).unwrap();
        passer(&self.disposition).unwrap();
    }

    /// Plus rien de l'ancien nom, hors du relais ; `epingle` : l'ancien lanceur reste, et c'est le nôtre.
    fn verifier(&self, epingle: bool) {
        let [lanceur, installeur] = self.disposition.places();
        let [ancien_lanceur, ancien_installeur] = self.disposition.anciennes_places();
        let notre = format!("lanceur{NEUVE}").into_bytes();
        assert_eq!(fs::read(&lanceur).unwrap(), notre);
        assert!(installeur.is_file() && !ancien_installeur.exists());
        assert_eq!(fs::read(&ancien_lanceur).ok(), epingle.then_some(notre));
        let installation = self.disposition.installation().unwrap();
        assert!(installation.ancienne.is_none() && !integration::d_avant(&installation.integration));
        let e = Emplacements::rediriger(self.ici.path());
        for dossier in [e.menu, e.bureau].into_iter().flatten() {
            let noms: Vec<_> = fs::read_dir(&dossier)
                .unwrap()
                .flatten()
                .map(|e| e.file_name())
                .collect();
            if cfg!(windows) {
                assert_eq!(noms, ["Axolithe.lnk"], "{}", dossier.display());
            }
        }
        assert!(installation.integration.dossiers.as_deref().is_some_and(Path::is_file));
        if let Some(cle) = &installation.integration.registre {
            assert_eq!(integration::installee_selon(cle), Some(installation.programme.clone()));
            assert_eq!(integration::installee_selon(&avant(cle)), None);
        }
        assert!(!self.disposition.version("0.7.349").exists());
        assert_eq!(self.disposition.actuelle().unwrap().precedente, None);
    }
}

#[tokio::test]
async fn l_installation_passe_une_seule_fois_quand_ses_donnees_l_ont_fait() {
    let chez = d_avant().await;
    let racine = &chez.disposition.racine;
    let vue = || {
        (
            fs::read(racine.join("installation.json")).unwrap(),
            fs::read(racine.join(ACTUELLE)).unwrap(),
        )
    };
    let photo = vue();
    // Les données encore sous l'ancien nom, ou la version encore à l'essai : rien ne bouge.
    let base = vieillir(&chez.donnees.join("axolithe.sqlite"));
    passer(&chez.disposition).unwrap();
    assert_eq!(vue(), photo);
    fs::rename(&base, chez.donnees.join("axolithe.sqlite")).unwrap();
    crate::mise_a_jour::ecrire_statut(&chez.donnees, "restarting", axolithe_core::VERSION, "", None);
    passer(&chez.disposition).unwrap();
    assert_eq!(vue(), photo);
    crate::mise_a_jour::ecrire_statut(&chez.donnees, "done", axolithe_core::VERSION, "", None);
    chez.passer();
    chez.verifier(false);
    let photo = vue();
    chez.passer();
    assert_eq!(vue(), photo);
    let retrait = desinstaller(&chez.disposition, true, true).unwrap();
    assert!(retrait.restes.is_empty(), "{:?}", retrait.restes);
    assert!(!racine.exists() && !chez.donnees.exists());
}

/// Une épingle de la barre des tâches vise l'ancien lanceur : il reste, sous nos octets, jusqu'à ce qu'elle parte.
#[cfg(windows)]
#[tokio::test]
async fn l_ancien_lanceur_reste_tant_qu_une_epingle_le_vise() {
    let chez = d_avant().await;
    let [ancien_lanceur, _] = chez.disposition.anciennes_places();
    let epingle = chez.ici.path().join("Epingles").join("TaskBar").join("a-moi.lnk");
    fs::create_dir_all(epingle.parent().unwrap()).unwrap();
    // Comme Windows l'écrit : deux octets par lettre.
    let vise: Vec<u8> = ancien_lanceur
        .to_string_lossy()
        .encode_utf16()
        .flat_map(u16::to_le_bytes)
        .collect();
    fs::write(&epingle, [b"L\0\0\0".as_slice(), &vise].concat()).unwrap();
    chez.passer();
    chez.verifier(true);
    fs::remove_file(&epingle).unwrap();
    chez.passer();
    chez.verifier(false);
    desinstaller(&chez.disposition, true, true).unwrap();
}

/// Un raccourci jeté par l'utilisateur ne revient pas sous le nom neuf.
#[cfg(windows)]
#[tokio::test]
async fn un_raccourci_jete_ne_revient_pas() {
    let chez = d_avant().await;
    let bureau = Emplacements::rediriger(chez.ici.path()).bureau.unwrap();
    fs::remove_file(bureau.join(avant("Axolithe.lnk"))).unwrap();
    chez.passer();
    assert_eq!(fs::read_dir(&bureau).unwrap().count(), 0);
    desinstaller(&chez.disposition, true, true).unwrap();
}

/// Coupé après chacun de ses pas, le passage se finit au lancement suivant.
#[tokio::test]
async fn coupe_n_importe_ou_il_se_finit() {
    for coupe in 0..4 {
        let chez = d_avant().await;
        let disposition = &chez.disposition;
        let version = disposition.version(NEUVE);
        couper_le_retour(disposition).unwrap();
        // 0 : le lanceur neuf seul ; 1 : les deux outils ; 2 : le système neuf noté, l'ancien pas retiré ; 3 : l'ancien lanceur
        // pas encore retiré.
        installation::poser_outil(&version.join(disposition::outil_lanceur()), &disposition.places()[0]).unwrap();
        if coupe >= 1 {
            installation::poser_outil(&version.join(disposition::outil_installeur()), &disposition.places()[1])
                .unwrap();
        }
        if coupe >= 2 {
            let ancienne = disposition.installation().unwrap().integration;
            let mut passee = le_systeme(disposition, disposition.installation().unwrap(), NEUVE).unwrap();
            if coupe == 2 {
                passee.ancienne = Some(ancienne);
                disposition.ecrire_installation(&passee).unwrap();
            }
        }
        passer(disposition).unwrap();
        chez.verifier(false);
        desinstaller(disposition, true, true).unwrap();
    }
}
