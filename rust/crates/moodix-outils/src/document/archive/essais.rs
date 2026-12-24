//! Les bornes de l'archive : ce qui les dépasse est refusé avec sa raison, sans panique.

use std::io::Write as _;

use zip::ZipWriter;
use zip::write::SimpleFileOptions;

use super::*;

fn archive(dossier: &tempfile::TempDir, parties: &[(&str, &[u8])]) -> std::path::PathBuf {
    let chemin = dossier.path().join("essai.zip");
    let mut zip = ZipWriter::new(File::create(&chemin).unwrap());
    for (nom, contenu) in parties {
        zip.start_file(*nom, SimpleFileOptions::default()).unwrap();
        zip.write_all(contenu).unwrap();
    }
    zip.finish().unwrap();
    chemin
}

/// Lit une partie jusqu'au bout : combien de balises, ou le refus.
fn parcourir(archive: &mut Archive, nom: &str) -> Result<usize, Refus> {
    let mut lecteur = archive.xml_exige(nom)?;
    let mut balises = 0;
    loop {
        match lecteur.suivant()? {
            Evenement::Debut(_) => balises += 1,
            Evenement::Bout => return Ok(balises),
            Evenement::Fin(_) | Evenement::Texte(_) | Evenement::Autre => {}
        }
    }
}

#[test]
fn tout_ce_qui_est_decompresse_compte_dans_la_meme_borne() {
    let dossier = tempfile::tempdir().unwrap();
    let xml = format!("<a>{}</a>", "<b/>".repeat(30_000));
    let chemin = archive(&dossier, &[("un.xml", xml.as_bytes()), ("deux.xml", xml.as_bytes())]);
    let mut lue = Archive::ouvrir(&chemin, &Annulation::new()).unwrap();
    lue.bornes.decompresse.set(200_000);
    assert_eq!(parcourir(&mut lue, "un.xml"), Ok(30_001));
    assert_eq!(
        parcourir(&mut lue, "deux.xml"),
        Err(Refus::TropGros("its content exceeds 256 MB once decompressed".into()))
    );
}

#[test]
fn un_seul_morceau_enorme_est_refuse() {
    let dossier = tempfile::tempdir().unwrap();
    let xml = [b"<a>".as_slice(), &vec![b'x'; 17 * 1024 * 1024], b"</a>"].concat();
    let chemin = archive(&dossier, &[("un.xml", &xml)]);
    // Vingt kilo-octets sur le disque, dix-sept mégaoctets une fois ouverts.
    assert!(std::fs::metadata(&chemin).unwrap().len() < 100_000);
    let mut lue = Archive::ouvrir(&chemin, &Annulation::new()).unwrap();
    assert_eq!(
        parcourir(&mut lue, "un.xml"),
        Err(Refus::TropGros("one of its elements exceeds 16 MB".into()))
    );
}

#[test]
fn ce_qui_est_garde_et_le_temps_passe_sont_bornes() {
    let dossier = tempfile::tempdir().unwrap();
    let xml = format!("<a>{}</a>", "<b/>".repeat(30_000));
    let relations = format!("<a>{}</a>", r#"<Relationship Id="r"/>"#.repeat(1000));
    let chemin = archive(
        &dossier,
        &[("un.xml", xml.as_bytes()), ("_rels/.rels", relations.as_bytes())],
    );
    let mut lue = Archive::ouvrir(&chemin, &Annulation::new()).unwrap();
    assert_eq!(lue.relations("").unwrap().len(), 1000);
    lue.bornes.garde.set(100_000);
    assert_eq!(
        lue.relations("").err(),
        Some(Refus::TropGros("it has too many elements".into()))
    );

    let mut lue = Archive::ouvrir(&chemin, &Annulation::new()).unwrap();
    lue.bornes.fin.set(Instant::now());
    assert_eq!(
        parcourir(&mut lue, "un.xml"),
        Err(Refus::TropGros("reading it takes more than a minute".into()))
    );
}

#[test]
fn trop_d_entrees_ou_de_profondeur_est_refuse() {
    let dossier = tempfile::tempdir().unwrap();
    let noms: Vec<String> = (0..=MAX_ENTREES).map(|rang| rang.to_string()).collect();
    let parties: Vec<(&str, &[u8])> = noms.iter().map(|nom| (nom.as_str(), b"".as_slice())).collect();
    let chemin = archive(&dossier, &parties);
    let refus = Archive::ouvrir(&chemin, &Annulation::new()).err();
    assert_eq!(refus, Some(Refus::TropGros("its archive has too many entries".into())));

    let profond = format!("{}{}", "<a>".repeat(300), "</a>".repeat(300));
    let chemin = archive(&dossier, &[("un.xml", profond.as_bytes())]);
    let mut lue = Archive::ouvrir(&chemin, &Annulation::new()).unwrap();
    assert_eq!(
        parcourir(&mut lue, "un.xml"),
        Err(Refus::TropGros("un.xml is nested deeper than 256 levels".into()))
    );
}

#[test]
fn un_arret_arrete_la_lecture_en_cours() {
    let dossier = tempfile::tempdir().unwrap();
    let xml = format!("<a>{}</a>", "<b/>".repeat(30_000));
    let chemin = archive(&dossier, &[("un.xml", xml.as_bytes())]);
    let annulation = Annulation::new();
    let mut lue = Archive::ouvrir(&chemin, &annulation).unwrap();
    let mut lecteur = lue.xml_exige("un.xml").unwrap();
    assert!(matches!(lecteur.suivant(), Ok(Evenement::Debut(_))));
    annulation.annuler();
    // Ce qui est déjà en mémoire (un morceau de fichier) se finit, rien de plus n'est lu.
    let mut lus = 0;
    let refus = loop {
        match lecteur.suivant() {
            Ok(_) => lus += 1,
            Err(refus) => break refus,
        }
    };
    assert_eq!(refus, Refus::Annule);
    assert!(lus < 10_000, "{lus}");
}

#[test]
fn une_cible_reste_un_nom_de_l_archive() {
    for (dossier, cible, attendu) in [
        ("word", "styles.xml", "word/styles.xml"),
        (
            "ppt/slides",
            "../notesSlides/notesSlide1.xml",
            "ppt/notesSlides/notesSlide1.xml",
        ),
        ("xl", "/xl/worksheets/sheet1.xml", "xl/worksheets/sheet1.xml"),
        ("", "word/document.xml", "word/document.xml"),
        ("word", "../../../../Windows/win.ini", "Windows/win.ini"),
    ] {
        assert_eq!(situer(dossier, cible), attendu);
    }
}
