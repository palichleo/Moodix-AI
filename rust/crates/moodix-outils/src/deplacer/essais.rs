use super::*;

fn vers_un_autre_disque(de: &Path, vers: &Path) -> Result<(), Saute> {
    super::vers_un_autre_disque(de, vers, &Annulation::new(), &|| Ok(()))
}

/// Les gestes d'un disque à l'autre, joués sur un seul : la copie sous un nom de travail, relue, puis nommée.
#[test]
fn une_copie_ne_prend_jamais_une_place_et_l_original_ne_part_qu_apres_elle() {
    let temp = tempfile::tempdir().unwrap();
    let ici = |nom: &str| temp.path().join(nom);
    fs::write(ici("a"), "a").unwrap();
    fs::write(ici("pris"), "pris").unwrap();
    // Laissée par un arrêt au milieu d'une copie : la suivante la remplace.
    fs::write(copie_de(&ici("a"), &ici("b")).unwrap(), "à moitié").unwrap();
    assert_eq!(vers_un_autre_disque(&ici("a"), &ici("pris")), Err(Saute::Prise));
    assert_eq!(fs::read(ici("pris")).unwrap(), b"pris");
    assert_eq!(fs::read(ici("a")).unwrap(), b"a");
    assert_eq!(vers_un_autre_disque(&ici("a"), &ici("b")), Ok(()));
    assert_eq!(fs::read(ici("b")).unwrap(), b"b".map(|_| b'a'));
    let mut noms: Vec<_> = fs::read_dir(temp.path())
        .unwrap()
        .map(|entree| entree.unwrap().file_name())
        .collect();
    noms.sort();
    assert_eq!(noms, ["b", "pris"]);
    fs::create_dir(ici("dossier")).unwrap();
    assert_eq!(
        vers_un_autre_disque(&ici("dossier"), &ici("c")),
        Err(Saute::AutreDisque)
    );
}

#[cfg(windows)]
#[test]
fn un_original_qui_ne_part_pas_ne_laisse_pas_de_double() {
    use std::os::windows::fs::OpenOptionsExt;
    // Lisible par tous, mais tenu : ni effacé, ni renommé.
    const LIRE: u32 = 1;
    let temp = tempfile::tempdir().unwrap();
    let ici = |nom: &str| temp.path().join(nom);
    fs::write(ici("a"), "a").unwrap();
    let tenu = fs::OpenOptions::new()
        .read(true)
        .share_mode(LIRE)
        .open(ici("a"))
        .unwrap();
    assert_eq!(
        vers_un_autre_disque(&ici("a"), &ici("b")),
        Err(Saute::Systeme("in use by another program".into()))
    );
    drop(tenu);
    assert_eq!(fs::read(ici("a")).unwrap(), b"a");
    assert_eq!(fs::read_dir(temp.path()).unwrap().count(), 1);
    // Ce que Windows répond quand l'arrivée est sur un autre disque.
    assert_eq!(io::Error::from_raw_os_error(17).kind(), io::ErrorKind::CrossesDevices);
}

/// « Arrêter » pendant une longue copie agit tout de suite, et ne laisse que l'original.
#[test]
fn un_arret_pendant_la_copie_laisse_l_original_seul() {
    let temp = tempfile::tempdir().unwrap();
    let ici = |nom: &str| temp.path().join(nom);
    let gros = fs::File::create(ici("film")).unwrap();
    gros.set_len(512 * 1024 * 1024).unwrap();
    drop(gros);
    let (copie, annulation) = (copie_de(&ici("film"), &ici("b")).unwrap(), Annulation::new());
    let arret = annulation.clone();
    let arreter = std::thread::spawn(move || {
        while !copie.exists() {
            std::thread::yield_now();
        }
        arret.annuler();
    });
    let fait = super::vers_un_autre_disque(&ici("film"), &ici("b"), &annulation, &|| Ok(()));
    arreter.join().unwrap();
    assert_eq!(fait, Err(Saute::Arrete));
    assert_eq!(fs::read_dir(temp.path()).unwrap().count(), 1);
    assert_eq!(fs::metadata(ici("film")).unwrap().len(), 512 * 1024 * 1024);
}

/// Le dossier d'arrivée est devenu un lien pendant une longue copie : elle n'y prend pas sa place.
#[test]
fn ce_qui_n_est_plus_permis_une_fois_la_copie_faite_ne_se_fait_pas() {
    let temp = tempfile::tempdir().unwrap();
    let ici = |nom: &str| temp.path().join(nom);
    fs::write(ici("a"), "a").unwrap();
    let non = || Err(Saute::Refuse("non".into()));
    let fait = super::vers_un_autre_disque(&ici("a"), &ici("b"), &Annulation::new(), &non);
    assert_eq!(fait, Err(Saute::Refuse("non".into())));
    assert_eq!(fs::read(ici("a")).unwrap(), b"a");
    assert_eq!(fs::read_dir(temp.path()).unwrap().count(), 1);
}

#[test]
fn les_textes_offerts_au_modele_restent_courts() {
    let temp = tempfile::tempdir().unwrap();
    let outil = Deplacer::new(Arc::new(Workspace::dossier(temp.path()).unwrap()));
    let offert = outil.spec().pour_le_modele().to_string();
    assert!(offert.len() < 900, "{} octets : {offert}", offert.len());
}
