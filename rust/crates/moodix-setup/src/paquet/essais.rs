use std::collections::BTreeSet;
use std::io::Write;

use super::*;
use crate::essais_communs::{fausse_version, faux_paquet};
use crate::source::{Lecteur, SourcePaquet};

fn ouvrir(chemin: &Path) -> Result<Paquet<Lecteur>, Probleme> {
    SourcePaquet::Fichier(chemin.to_path_buf()).ouvrir()
}

#[test]
fn un_paquet_fabrique_s_extrait_verifie() {
    let ici = tempfile::tempdir().unwrap();
    let chemin = faux_paquet(ici.path(), "0.7.0");
    let mut paquet = ouvrir(&chemin).unwrap();
    assert_eq!(paquet.manifeste.version, "0.7.0");
    assert!(paquet.manifeste.pour_ce_systeme());
    assert_eq!(paquet.manifeste.fichiers.len(), 6);
    let vers = ici.path().join("installe");
    let mut vu = 0;
    paquet
        .extraire(&vers, &BTreeSet::new(), |fait, _, _| vu = fait, &|| false)
        .unwrap();
    assert_eq!(vu, paquet.manifeste.taille());
    assert_eq!(
        fs::read(vers.join("runner/moteur.py")).unwrap(),
        b"print('moteur')0.7.0"
    );
    assert!(vers.join(MANIFESTE).is_file());
    assert!(fichiers_abimes(&vers, &paquet.manifeste, |_, _| {}).is_empty());
    // Un fichier changé, un autre perdu : les deux sont dits, et seuls eux sont remis.
    fs::write(vers.join("public/index.html"), b"change").unwrap();
    fs::remove_file(vers.join("runner/moteur.py")).unwrap();
    let abimes = fichiers_abimes(&vers, &paquet.manifeste, |_, _| {});
    assert_eq!(
        abimes,
        BTreeSet::from(["public/index.html".to_string(), "runner/moteur.py".to_string()])
    );
    paquet.extraire(&vers, &abimes, |_, _, _| {}, &|| false).unwrap();
    assert!(fichiers_abimes(&vers, &paquet.manifeste, |_, _| {}).is_empty());
}

/// Une archive faite à la main : un manifeste et des fichiers au choix.
fn archive(chemin: &Path, manifeste: &serde_json::Value, fichiers: &[(&str, &[u8])]) {
    let mut zip = zip::ZipWriter::new(File::create(chemin).unwrap());
    let options = zip::write::SimpleFileOptions::default();
    zip.start_file(MANIFESTE, options).unwrap();
    zip.write_all(&serde_json::to_vec(manifeste).unwrap()).unwrap();
    for (nom, octets) in fichiers {
        zip.start_file(*nom, options).unwrap();
        zip.write_all(octets).unwrap();
    }
    zip.finish().unwrap();
}

fn manifeste_de(fichiers: &[(&str, &[u8])]) -> serde_json::Value {
    serde_json::json!({
        "format": 1, "version": "0.7.0", "systeme": std::env::consts::OS, "processeur": std::env::consts::ARCH,
        "fichiers": fichiers.iter().map(|(nom, octets)| serde_json::json!({
            "chemin": nom, "taille": octets.len(), "sha256": hex::encode(Sha256::digest(octets))
        })).collect::<Vec<_>>()
    })
}

#[test]
fn rien_ne_s_ecrit_hors_du_manifeste_ni_faux() {
    let ici = tempfile::tempdir().unwrap();
    let chemin = ici.path().join("p.zip");
    // Un fichier de l'archive que le manifeste ne nomme pas : refusé à l'ouverture.
    archive(
        &chemin,
        &manifeste_de(&[("a.txt", b"a")]),
        &[("a.txt", b"a"), ("b.txt", b"b")],
    );
    assert_eq!(
        ouvrir(&chemin).err().unwrap().valeur("raison"),
        Some("fichier hors du manifeste")
    );
    // Un chemin qui sort du dossier : refusé par le manifeste.
    archive(&chemin, &manifeste_de(&[("../x.txt", b"x")]), &[]);
    assert!(ouvrir(&chemin).is_err());
    // Deux noms qui ne diffèrent que par la casse, ou un fichier qui serait aussi un dossier.
    archive(
        &chemin,
        &manifeste_de(&[("A.txt", b"a"), ("a.txt", b"a")]),
        &[("A.txt", b"a"), ("a.txt", b"a")],
    );
    assert!(ouvrir(&chemin).is_err());
    archive(
        &chemin,
        &manifeste_de(&[("a", b"a"), ("a/b", b"b")]),
        &[("a", b"a"), ("a/b", b"b")],
    );
    assert!(ouvrir(&chemin).is_err());
    // Des octets qui ne sont pas ceux du manifeste : refusés, rien n'est laissé à leur place.
    let mut faux = manifeste_de(&[("a.txt", b"bon")]);
    faux["fichiers"][0]["sha256"] = serde_json::json!(hex::encode(Sha256::digest(b"autre")));
    archive(&chemin, &faux, &[("a.txt", b"bon")]);
    let vers = ici.path().join("v");
    let erreur = ouvrir(&chemin)
        .unwrap()
        .extraire(&vers, &BTreeSet::new(), |_, _, _| {}, &|| false)
        .unwrap_err();
    assert_eq!(erreur.valeur("raison"), Some("empreinte"));
    assert!(!vers.join("a.txt").exists() && !vers.join("a.txt.partie").exists());
}

#[test]
fn une_extraction_arretee_se_reprend_sans_refaire_ce_qui_est_juste() {
    let ici = tempfile::tempdir().unwrap();
    let chemin = faux_paquet(ici.path(), "0.7.0");
    let vers = ici.path().join("v");
    let mut paquet = ouvrir(&chemin).unwrap();
    let mut appels = 0;
    let arret = std::cell::Cell::new(0);
    let erreur = paquet
        .extraire(&vers, &BTreeSet::new(), |_, _, _| {}, &|| {
            arret.set(arret.get() + 1);
            arret.get() > 2
        })
        .unwrap_err();
    assert_eq!(erreur.code, Code::InstallationArretee);
    assert!(!vers.join(MANIFESTE).exists());
    let deja: u64 = fs::read_dir(&vers).map(|_| 1).unwrap_or(0);
    assert_eq!(deja, 1);
    paquet
        .extraire(&vers, &BTreeSet::new(), |_, _, _| appels += 1, &|| false)
        .unwrap();
    assert!(appels > 0);
    assert!(fichiers_abimes(&vers, &paquet.manifeste, |_, _| {}).is_empty());
}

#[test]
fn un_lien_dans_la_source_est_refuse() {
    let ici = tempfile::tempdir().unwrap();
    let source = ici.path().join("s");
    fausse_version(&source, "x");
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink("/etc", source.join("public/etc")).unwrap();
        assert!(fabriquer(&source, &Version::lire("0.7.0").unwrap(), &ici.path().join("p.zip")).is_err());
    }
    #[cfg(windows)]
    {
        let fait = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(source.join("public").join("lien"))
            .arg(ici.path())
            .output()
            .unwrap();
        if fait.status.success() {
            assert!(fabriquer(&source, &Version::lire("0.7.0").unwrap(), &ici.path().join("p.zip")).is_err());
        }
    }
}
