use std::fs;
use std::time::{Duration, SystemTime};

use super::*;
use crate::Base;
use crate::effacement::{finir, pour_de_bon};

struct Monde {
    base: Base,
    dossier: tempfile::TempDir,
}

impl Monde {
    /// Une base, la copie d'avant son format, et celles d'avant deux mises à jour : une vieille, et celle de cette version.
    fn new() -> Monde {
        let dossier = tempfile::tempdir().unwrap();
        let chemin = dossier.path().join("axolithe.sqlite");
        let base = Base::ouvrir(&chemin).unwrap();
        fs::write(avant_le_format(&chemin, 16), "copie").unwrap();
        for version in ["0.7.1", axolithe_core::VERSION] {
            let copie = avant(dossier.path(), version);
            fs::create_dir_all(&copie).unwrap();
            fs::write(copie.join("axolithe.sqlite"), "copie").unwrap();
        }
        Monde { base, dossier }
    }

    fn dire(&self, etat: &str, version: &str) {
        let statut = serde_json::json!({"state": etat, "version": version, "error": "", "pid": null});
        fs::write(self.dossier.path().join(STATUT), statut.to_string()).unwrap();
    }

    fn effacer(&self) -> bool {
        let connexion = self.base.tenir();
        pour_de_bon(&connexion).unwrap();
        finir(&connexion)
    }

    /// Les copies encore là : celle d'avant le format, puis les versions.
    fn restent(&self) -> Vec<String> {
        let mut noms: Vec<String> = toutes(&self.base.tenir())
            .iter()
            .map(|copie| copie.file_name().unwrap().to_string_lossy().into_owned())
            .collect();
        noms.sort();
        noms
    }
}

fn celle_de_cette_version() -> Vec<String> {
    vec![format!("avant-{}", axolithe_core::VERSION)]
}

#[test]
fn sans_mise_a_jour_en_cours_toutes_les_copies_partent() {
    // Aucune, une finie, une qui n'a pas abouti, une autre qui se prépare : cette version-ci n'est pas à l'essai.
    for statut in [
        None,
        Some(("done", axolithe_core::VERSION)),
        Some(("rolled-back", axolithe_core::VERSION)),
        Some(("installing", "99.0.0")),
    ] {
        let monde = Monde::new();
        if let Some((etat, version)) = statut {
            monde.dire(etat, version);
        }
        assert_eq!(monde.restent().len(), 3);
        assert!(!monde.effacer(), "rien n'attend : {statut:?}");
        assert!(monde.restent().is_empty(), "{statut:?}");
    }
}

#[test]
fn pendant_l_essai_d_une_version_sa_seule_copie_attend_puis_part_des_qu_elle_est_confirmee() {
    let monde = Monde::new();
    monde.dire("restarting", axolithe_core::VERSION);
    assert!(a_l_essai(monde.dossier.path()));
    assert!(monde.effacer(), "il en reste une");
    assert_eq!(monde.restent(), celle_de_cette_version());
    // Rien ne la redemande : la file s'en souvient, même fermée.
    assert!(finir(&monde.base.tenir()));
    assert_eq!(monde.restent(), celle_de_cette_version());
    monde.dire("done", axolithe_core::VERSION);
    assert!(!a_l_essai(monde.dossier.path()));
    assert!(!finir(&monde.base.tenir()));
    assert!(monde.restent().is_empty());
}

#[test]
fn une_copie_de_plus_de_trente_jours_part_d_elle_meme() {
    let monde = Monde::new();
    let vieille = avant(monde.dossier.path(), "0.7.1");
    let maintenant = crate::instants::maintenant_ms();
    let connexion = monde.base.tenir();
    let dans = |jours: i64| maintenant + jours * 24 * 3600 * 1000;
    effacer_les_vieilles(&connexion, dans(29));
    assert!(vieille.exists());
    // Celle qu'une version à l'essai demande attend, quel que soit son âge.
    monde.dire("restarting", axolithe_core::VERSION);
    effacer_les_vieilles(&connexion, dans(31));
    drop(connexion);
    assert_eq!(monde.restent(), celle_de_cette_version());
}

#[test]
fn une_copie_que_windows_tient_part_au_passage_suivant() {
    let monde = Monde::new();
    let tenue = avant(monde.dossier.path(), "0.7.1").join("axolithe.sqlite");
    let fichier = fs::File::open(&tenue).unwrap();
    let en_reste = monde.effacer();
    drop(fichier);
    if cfg!(windows) {
        // (Ouvert en partage, Windows le laisse effacer : il n'y a rien à reprendre.)
        assert_eq!(en_reste, tenue.exists());
    }
    std::thread::sleep(Duration::from_millis(1));
    assert!(!finir(&monde.base.tenir()));
    assert!(monde.restent().is_empty());
    assert!(SystemTime::now() > SystemTime::UNIX_EPOCH);
}
