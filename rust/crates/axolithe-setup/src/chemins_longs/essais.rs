use super::*;
use crate::essais_communs::{Muet, choix, faux_paquet};
use crate::installation::{Provenance, installer_le_programme};
use crate::source::SourcePaquet;
use axolithe_core::Code;

/// `racine` allongée d'un dossier jusqu'à `voulue` unités.
fn de_longueur(voulue: usize) -> PathBuf {
    let debut = r"C:\a\";
    PathBuf::from(format!("{debut}{}", "x".repeat(voulue - debut.len())))
}

#[test]
fn la_limite_est_celle_de_windows_moins_ce_qu_on_ecrira() {
    if !cfg!(windows) {
        return;
    }
    let mut e = Emplacements::rediriger(Path::new(r"C:\essai"));
    // Python : 259 unités en tout, la barre et le zéro comptés.
    let juste = WINDOWS - 2 - PYTHON.len();
    e.donnees = de_longueur(juste);
    assert_eq!(trop_profond(&e, true, None), None);
    e.donnees = de_longueur(juste + 1);
    assert_eq!(trop_profond(&e, true, None), Some(e.donnees.clone()));
    // Sans création, Python ne s'installe pas : la même profondeur passe.
    assert_eq!(trop_profond(&e, false, None), None);
    // Le dossier choisi pour le programme contient les créations : c'est lui qui est montré.
    e.choisir_programme(&de_longueur(juste - 10), Default::default());
    assert_eq!(trop_profond(&e, true, None), Some(e.programme.clone()));
    // Des lettres hors d'ASCII comptent comme Windows les compte, pas en octets.
    e.donnees = PathBuf::from(format!(r"C:\{}", "é".repeat(juste - 3)));
    e.programme = PathBuf::from(r"C:\p");
    assert_eq!(trop_profond(&e, true, None), None);
}

#[test]
fn les_chemins_releves_sont_ceux_des_versions_installees() {
    let verrou = include_str!("../../../../../runner/uv.lock").replace('\r', "");
    let torch = verrou
        .split("name = \"torch\"\nversion = \"")
        .nth(1)
        .and_then(|reste| reste.split('"').next())
        .unwrap();
    assert!(
        PYTHON.contains(&format!("torch-{torch}.dist-info")),
        "PyTorch {torch} : relever à nouveau le plus long chemin"
    );
}

#[tokio::test]
async fn une_installation_trop_profonde_est_refusee_sans_rien_ecrire() {
    if !cfg!(windows) {
        return;
    }
    let ici = tempfile::tempdir().unwrap();
    let paquet = faux_paquet(ici.path(), "0.7.0");
    let mut choix = choix(&ici.path().join("racine"));
    choix.creation_possible = true;
    choix.emplacements.donnees = ici.path().join("x".repeat(100));
    let refus = installer_le_programme(&choix, &Provenance::Locale(SourcePaquet::Fichier(paquet)), &Muet::new())
        .await
        .unwrap_err();
    assert_eq!(refus.code, Code::InstallationCheminTropLong);
    assert_eq!(
        refus.texte(),
        "Ce dossier est trop profond pour Windows : choisissez-en un au chemin plus court."
    );
    assert!(!choix.emplacements.programme.exists() && !choix.emplacements.donnees.exists());
}
