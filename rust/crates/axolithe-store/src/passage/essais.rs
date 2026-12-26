//! Le passage des données d'un nom à l'autre, coupé, refait, à deux bases, et pendant la mise à l'essai d'une version.

use super::*;
use crate::Base;

fn dossiers(donnees: &Path) -> Dossiers {
    Dossiers::depuis(donnees.to_path_buf(), None, PathBuf::new())
}

/// Une base où l'on a travaillé `le`, dans une conversation nommée `titre`, laissée comme par un serveur planté : le
/// dernier message est encore dans son journal.
fn base(chemin: &Path, titre: &str, le: &str) {
    let ouverte = Base::ouvrir(chemin).unwrap();
    let connexion = ouverte.tenir();
    connexion
        .execute(
            "INSERT INTO conversations (id, projet, titre, titre_montre, cree_le, modifie_le) VALUES (?1, 'inbox', ?1, ?1, ?2, ?2)",
            [titre, le],
        )
        .unwrap();
}

fn titres(base: &Path) -> Vec<String> {
    let connexion = Connection::open(base).unwrap();
    let mut requete = connexion
        .prepare("SELECT titre FROM conversations ORDER BY titre")
        .unwrap();
    requete
        .query_map([], |ligne| ligne.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

fn noms(dossier: &Path) -> Vec<String> {
    let mut noms: Vec<String> = fs::read_dir(dossier)
        .unwrap()
        .map(|entree| entree.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    noms.sort();
    noms
}

/// Des données telles qu'une copie installée sous l'ancien nom les a laissées.
fn d_avant(donnees: &Path) {
    let ancienne = donnees.join(avant(BASE));
    base(&ancienne, "Vacances", "2026-12-20T10:00:00.000Z");
    fs::write(donnees.join(avant("axolithe.sqlite.format-15.sauvegarde")), "15").unwrap();
    fs::write(donnees.join(avant(INSTANCE)), "{}").unwrap();
    fs::write(donnees.join(avant("axolithe.verrou")), "").unwrap();
    let sauvegarde = donnees.join("sauvegardes").join("avant-0.7.348");
    fs::create_dir_all(&sauvegarde).unwrap();
    fs::copy(&ancienne, sauvegarde.join(avant(BASE))).unwrap();
    let journaux = donnees.join("journaux");
    fs::create_dir_all(&journaux).unwrap();
    for jour in ["24", "26"] {
        fs::write(journaux.join(avant(&format!("axolithe.2026-12-{jour}.log"))), jour).unwrap();
    }
    fs::write(journaux.join("axolithe.2026-12-26.log"), "neuf").unwrap();
}

#[test]
fn les_donnees_d_avant_prennent_le_nom_d_aujourd_hui_et_rien_ne_se_perd() {
    let ici = tempfile::tempdir().unwrap();
    d_avant(ici.path());
    let lieu = dossiers(ici.path());
    assert_eq!(lieu.base(), ici.path().join(avant(BASE)));
    let avant_le_passage = copies(&lieu.base()).len();
    // Deux fois : le second passage ne trouve rien à faire.
    for _ in 0..2 {
        passer(&lieu);
        assert_eq!(lieu.base(), ici.path().join(BASE));
        assert_eq!(titres(&lieu.base()), ["Vacances"]);
        assert_eq!(
            noms(ici.path()),
            [
                "axolithe.sqlite",
                "axolithe.sqlite.format-15.sauvegarde",
                "journaux",
                &avant("axolithe.verrou"),
                "sauvegardes"
            ]
        );
        assert_eq!(noms(&ici.path().join("sauvegardes/avant-0.7.348")), [BASE]);
        assert_eq!(
            noms(&lieu.journaux()),
            [
                "axolithe.2026-12-24.log",
                "axolithe.2026-12-26.avant.log",
                "axolithe.2026-12-26.log"
            ]
        );
        assert_eq!(copies(&lieu.base()).len(), avant_le_passage);
    }
}

/// À l'essai, rien ne bouge : la version d'avant peut revenir, et retrouve tout sous le nom qu'elle connaît.
#[test]
fn une_version_a_l_essai_ne_renomme_rien() {
    let ici = tempfile::tempdir().unwrap();
    d_avant(ici.path());
    let statut = |etat: &str| {
        let dit = serde_json::json!({ "state": etat, "version": axolithe_core::VERSION });
        fs::write(ici.path().join("update-status.json"), dit.to_string()).unwrap();
    };
    statut("restarting");
    let avant_tout = noms(ici.path());
    passer(&dossiers(ici.path()));
    assert_eq!(noms(ici.path()), avant_tout);
    assert_eq!(dossiers(ici.path()).base(), ici.path().join(avant(BASE)));
    statut("done");
    passer(&dossiers(ici.path()));
    assert_eq!(dossiers(ici.path()).base(), ici.path().join(BASE));
}

/// Coupé entre deux renommages, le passage finit au démarrage suivant.
#[test]
fn un_passage_coupe_se_finit() {
    let ici = tempfile::tempdir().unwrap();
    d_avant(ici.path());
    passer_la_base(ici.path()).unwrap();
    let copie = ici.path().join("axolithe.sqlite.format-15.sauvegarde");
    assert!(!copie.exists());
    assert_eq!(
        copies(&dossiers(ici.path()).base()).len(),
        2,
        "sous l'ancien nom, encore une copie"
    );
    passer(&dossiers(ici.path()));
    assert!(copie.exists());
}

/// Deux bases : celle où l'on a travaillé en dernier est la bonne, quelle que soit la date de son fichier ; l'autre reste.
#[test]
fn de_deux_bases_la_derniere_travaillee_est_la_bonne() {
    for (de_l_ancienne, de_la_neuve, bonne, autre) in [
        (Some("2026-12-20"), None, vec!["ancienne"], vec![]),
        (Some("2026-12-20"), Some("2026-12-25"), vec!["neuve"], vec!["ancienne"]),
        (Some("2026-12-28"), Some("2026-12-25"), vec!["ancienne"], vec!["neuve"]),
    ] {
        let ici = tempfile::tempdir().unwrap();
        let [neuve, ancienne] = des_deux(ici.path(), BASE);
        for (chemin, titre, le) in [(&ancienne, "ancienne", de_l_ancienne), (&neuve, "neuve", de_la_neuve)] {
            match le {
                Some(le) => base(chemin, titre, &format!("{le}T10:00:00.000Z")),
                None => drop(Base::ouvrir(chemin).unwrap()),
            }
        }
        passer(&dossiers(ici.path()));
        assert_eq!(titres(&neuve), bonne);
        assert_eq!(titres(&ici.path().join("axolithe.sqlite.autre-1")), autre);
        assert!(!ancienne.exists());
        // Écartée, pas effacée : elle n'est pas une copie.
        assert!(copies(&neuve).is_empty());
    }
}

/// Un fichier qui n'est pas une base ne se renomme pas : la page dit ce qu'il a, comme avant.
#[test]
fn une_base_illisible_reste_ou_elle_est() {
    let ici = tempfile::tempdir().unwrap();
    let ancienne = ici.path().join(avant(BASE));
    fs::write(
        &ancienne,
        "pas une base, mais assez longue pour que SQLite la lise en entier. ".repeat(20),
    )
    .unwrap();
    passer(&dossiers(ici.path()));
    assert!(ancienne.exists());
    assert_eq!(dossiers(ici.path()).base(), ancienne);
}
