use super::*;

/// Un vrai dossier `d` avec `x/a`, `x/b/c`, et un fichier `f`.
fn monde() -> (tempfile::TempDir, impl Fn(&str) -> PathBuf) {
    let temp = tempfile::tempdir().unwrap();
    let racine = temp.path().join("d");
    fs::create_dir_all(racine.join("x").join("b")).unwrap();
    for (nom, contenu) in [("x/a", "a"), ("x/b/c", "cc"), ("f", "fff")] {
        fs::write(racine.join(nom), contenu).unwrap();
    }
    (temp, move |nom: &str| racine.join(nom))
}

fn contenu(octets: &[u8]) -> Contenu {
    Contenu::de(octets)
}

#[test]
fn ce_qui_s_y_deplace_emporte_ce_qu_il_contient_et_le_vrai_disque_ne_bouge_pas() {
    let (_temp, ici) = monde();
    let mut couche = Couche::default();
    // Un fichier du dossier est changé, le dossier part, un autre du même nom prend sa place.
    couche.poser(&ici("x/a"), &contenu(b"neuf"));
    couche.deplacer(&ici("x"), &ici("loin/y"));
    couche.deplacer(&ici("f"), &ici("x"));
    assert!(couche.absent(&ici("f")) && couche.absent(&ici("x/a")));
    assert_eq!(couche.leger(&ici("x")).unwrap().taille, 3);
    assert_eq!(couche.leger(&ici("loin/y/a")).unwrap().taille, 4);
    assert_eq!(couche.leger(&ici("loin/y/b/c")).unwrap().taille, 2);
    assert_eq!(couche.leger(&ici("loin")).unwrap().nature, Nature::Dossier);
    assert!(couche.sous_un_fichier(&ici("x/a/z")) && !couche.sous_un_fichier(&ici("loin/z/t")));
    // Tout revient : comme si de rien n'était.
    couche.deplacer(&ici("x"), &ici("f"));
    couche.deplacer(&ici("loin/y"), &ici("x"));
    assert!(couche.est_vide(&ici("loin")) && !couche.est_vide(&ici("x")));
    couche.retirer(&ici("loin"));
    couche.poser(&ici("x/a"), &contenu(b"a"));
    let vrai = Etat::lire(&ici("x"), &mut 0).unwrap();
    assert!(couche.est_encore(&vrai, &ici("x")).unwrap());
    couche.poser(&ici("x/de plus"), &contenu(b""));
    assert!(!couche.est_encore(&vrai, &ici("x")).unwrap());
    assert_eq!(fs::read(ici("x/a")).unwrap(), b"a");
    assert!(!ici("loin").exists());
}

#[test]
fn un_dossier_est_vide_quand_tout_en_est_parti() {
    let (_temp, ici) = monde();
    let mut couche = Couche::default();
    couche.deplacer(&ici("x/b/c"), &ici("c"));
    assert!(couche.est_vide(&ici("x/b")) && !couche.est_vide(&ici("x")));
    couche.retirer(&ici("x/b"));
    couche.retirer(&ici("x/a"));
    assert!(couche.est_vide(&ici("x")));
    couche.poser(&ici("x/neuf/z"), &contenu(b"z"));
    assert!(!couche.est_vide(&ici("x")));
}

#[test]
fn savoir_si_un_nom_partirait_ne_change_ni_lui_ni_sa_date() {
    let (_temp, ici) = monde();
    let couche = Couche::default();
    let vu = |nom: &str| {
        let infos = fs::metadata(ici(nom)).unwrap();
        (infos.modified().unwrap(), infos.len())
    };
    let avant = [vu("x"), vu("x/a"), vu("f"), vu("")];
    let noms = || {
        let mut noms: Vec<_> = fs::read_dir(ici("")).unwrap().map(|e| e.unwrap().file_name()).collect();
        noms.sort();
        noms
    };
    let avant_noms = noms();
    std::thread::sleep(std::time::Duration::from_millis(20));
    // Même écrit dans une autre casse, le dossier garde la sienne.
    for nom in ["x", "x/a", "f"] {
        couche.part(&ici(nom)).unwrap();
        if cfg!(windows) {
            couche.part(&ici(&nom.to_uppercase())).unwrap();
        }
    }
    couche.s_ecrit(&ici("f")).unwrap();
    assert_eq!([vu("x"), vu("x/a"), vu("f"), vu("")], avant);
    assert_eq!(noms(), avant_noms);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // Un fichier ouvert, même partagé, retient son dossier ; sans partage, il se retient lui-même.
        let tenu = fs::OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(ici("x/a"))
            .unwrap();
        assert!(couche.part(&ici("x")).is_err() && couche.part(&ici("x/a")).is_err());
        assert!(couche.s_ecrit(&ici("x/a")).is_err());
        drop(tenu);
        couche.part(&ici("x")).unwrap();
    }
}
