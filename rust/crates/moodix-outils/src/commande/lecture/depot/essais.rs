use super::*;

const ORDINAIRE: &str = "[core]\n\trepositoryformatversion = 0\n\tfsmonitor = true\n\tignorecase = true\n\thooksPath = .husky/_\n\tsshCommand = ssh -i ~/.ssh/perso\n[remote \"origin\"]\n\turl = https://exemple.test/a.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[branch \"clean\"]\n\tremote = origin\n\tmerge = refs/heads/clean\n[user]\n\tname = Léo\n";
const PIEGE: &str = "[core]\n\tfsmonitor = ./x\n";

fn poser(racine: &Path, fichiers: &[(&str, &str)]) {
    for (nom, texte) in fichiers {
        let chemin = racine.join(nom);
        fs::create_dir_all(chemin.parent().unwrap()).unwrap();
        fs::write(chemin, texte).unwrap();
    }
}

#[test]
fn une_configuration_ordinaire_se_lit_une_qui_nomme_un_programme_non() {
    let regle = |texte: &str| regle_un_programme(texte, Path::new("/projet/.git"), Path::new("/projet"));
    assert!(!regle(ORDINAIRE));
    assert!(!regle("[core]\n\tworktree = ../../projet\n"));
    assert!(!regle("[merge \"ours\"]\n\tdriver = true\n[diff]\n\tsubmodule = log\n"));
    for piege in [
        "[core]\n\tfsmonitor = \"touch pris\"\n",
        "[core] fsmonitor=./x",
        "[core]\r\n\tFsMonitor = ./x\r\n",
        "[core]\n\tfsmonitor = true\\\n/../x\n",
        "[core]\n\thooksPath = ~/crochets\n",
        "[core]\n\tworktree = ../autre\n",
        "[filter \"x\"]\n\tclean = touch pris; cat\n",
        "[filter \"a]\"]process=./x",
        "[filter \"]x = \"]clean = ./x",
        "[diff \"x\"]\n\ttextconv = ./x\n",
        "[diff]\n\texternal = ./x\n",
        "[include]\n\tpath = ../ailleurs\n",
        "[gpg \"ssh\"]\n\tprogram = ./x\n",
        "[remote \"o\"]\n\tpromisor\n",
        "# rien \\\n\tfsmonitor = ./x\n",
        // `git show --remerge-diff` refait la fusion, avec le programme du dépôt.
        "[merge \"x\"]\n\tdriver = ./x %A\n",
        "[diff]\n\tsubmodule = diff\n",
    ] {
        assert!(regle(&format!("{ORDINAIRE}{piege}")), "{piege}");
    }
    // Sous Windows, une valeur peut nommer un serveur du réseau : le lire serait le joindre.
    for serveur in [
        "[core]\n\texcludesFile = //espion.test/secret\n",
        "[core]\n\tattributesFile = \"/\"/espion.test/x\n",
        "[mailmap]\n\tfile = \\\\\\\\espion.test\\\\x\n",
        "[blame]\n\tignoreRevsFile = :(optional)//espion.test/x\n",
        "[core]\n\texcludesFile = \\\n//espion.test/x\n",
    ] {
        assert_eq!(regle(serveur), cfg!(windows), "{serveur}");
    }
}

/// Un index : ses entrées, leur mode et leur nom ; en version 4, chaque nom garde `x/` du précédent.
fn index(version: u32, entrees: &[(u32, &str)]) -> Vec<u8> {
    let mut index = b"DIRC".to_vec();
    index.extend(version.to_be_bytes());
    index.extend((entrees.len() as u32).to_be_bytes());
    let mut precedent = "";
    for (mode, nom) in entrees {
        let debut = index.len();
        // Une taille qui ressemble au mode cherché ne trompe pas.
        for valeur in [1, 2, 3, 4, 5, 6, *mode, 0, 0, 0o160_000] {
            index.extend(valeur.to_be_bytes());
        }
        index.extend([0xE0; 20]);
        let etendue = version == 3;
        index.extend((nom.len() as u16 | if etendue { 0x4000 } else { 0 }).to_be_bytes());
        if etendue {
            index.extend([0, 0]);
        }
        let garde = if version == 4 && precedent.starts_with("x/") && nom.starts_with("x/") {
            2
        } else {
            0
        };
        if version == 4 {
            // Au-delà de 127, le nombre retiré tient sur deux octets.
            let retires = precedent.len() - garde;
            if retires > 127 {
                index.push(0x80 | (((retires >> 7) - 1) as u8));
            }
            index.push((retires & 0x7F) as u8);
        }
        index.extend(&nom.as_bytes()[garde..]);
        index.push(0);
        while version != 4 && !(index.len() - debut).is_multiple_of(8) {
            index.push(0);
        }
        precedent = nom;
    }
    index.extend([7; 20]);
    index
}

#[test]
fn un_index_dit_les_depots_qu_il_suit() {
    const FICHIER: u32 = 0o100_644;
    const DEPOT: u32 = 0o160_000;
    let long = format!("x/{}", "long".repeat(50));
    for version in [2, 3, 4] {
        let entrees = [
            (FICHIER, "a"),
            (FICHIER, long.as_str()),
            (DEPOT, "x/sous"),
            (0o120_000, "x/z"),
            (DEPOT, "y"),
        ];
        assert_eq!(
            sous_depots(&index(version, &entrees)).unwrap(),
            ["x/sous", "y"],
            "{version}"
        );
    }
    assert!(sous_depots(&index(2, &[])).unwrap().is_empty());
    // Abîmé, ou coupé : on ne sait pas.
    let entier = index(2, &[(FICHIER, "a"), (FICHIER, "b")]);
    assert!(sous_depots(&entier[..entier.len() - 90]).is_none() && sous_depots(b"DIRC").is_none());
}

#[test]
fn le_depot_est_cherche_comme_git_le_cherche() {
    let temp = tempfile::tempdir().unwrap();
    let ici = temp.path();
    poser(
        ici,
        &[
            ("sain/.git/config", ORDINAIRE),
            ("sain/src/a.txt", ""),
            ("sain/.husky/_/pre-commit", "#!/bin/sh\n"),
            ("piege/.git/config", PIEGE),
            ("piege/src/a.txt", ""),
            ("fichier/.git", "gitdir: ../piege/.git\n"),
            ("liee/.git", "gitdir: ../sain/.git/worktrees/liee\n"),
            ("nu/HEAD", ""),
            ("nu/config", PIEGE),
            ("nu/.git/rien", ""),
            ("commun/HEAD", ""),
            ("commun/commondir", "../piege/.git"),
            ("crochet/.git/hooks/post-index-change", "#!/bin/sh\n"),
            ("husky/.git/config", ORDINAIRE),
            ("husky/.husky/_/post-index-change", "#!/bin/sh\n"),
            ("objets/.git/objects/info/alternates", "../ailleurs\n"),
            ("serveur/.git", "gitdir: //192.0.2.1/partage/x"),
            // Un sous-dépôt tel que git le range, un autre dont la configuration est piégée, un troisième détourné.
            (
                "module/.git/modules/sous/config",
                "[core]\n\tworktree = ../../../sous\n",
            ),
            ("module/sous/.git", "gitdir: ../.git/modules/sous\n"),
            ("module2/.git/modules/sous/config", PIEGE),
            ("module2/sous/.git", "gitdir: ../.git/modules/sous\n"),
            ("module3/.git/modules/sous/config", ORDINAIRE),
            ("module3/sous/.git", "gitdir: ../../piege/.git\n"),
            ("boucle/.git/config", ORDINAIRE),
            ("boucle/sous/.git", "gitdir: ../.git\n"),
        ],
    );
    let suit = index(2, &[(0o100_644, "a"), (0o160_000, "sous")]);
    for depot in ["module", "module2", "module3", "boucle"] {
        fs::write(ici.join(depot).join(".git/index"), &suit).unwrap();
    }
    fs::create_dir_all(ici.join("boucle/sous/sous")).unwrap();
    fs::write(ici.join("boucle/sous/sous/.git"), "gitdir: ../.git\n").unwrap();
    for sain in ["sain", "sain/src", "liee", "module", "module/sous", "absent"] {
        assert!(!lance_un_programme(&ici.join(sain)), "{sain}");
    }
    for piege in [
        "piege",
        "piege/src",
        "fichier",
        "nu",
        "commun",
        "crochet",
        "husky",
        "objets",
        "module2",
        "module3",
    ] {
        assert!(lance_un_programme(&ici.join(piege)), "{piege}");
    }
    // Des dépôts qui se suivent l'un l'autre ne tournent pas sans fin.
    let _ = lance_un_programme(&ici.join("boucle"));
    if cfg!(windows) {
        let debut = std::time::Instant::now();
        assert!(lance_un_programme(&ici.join("serveur")));
        assert!(debut.elapsed().as_secs() < 5, "le serveur a été joint");
    }
}

/// Un index partagé (`git update-index --split-index`) range ses sous-dépôts dans un autre fichier.
#[test]
fn un_index_partage_se_demande() {
    let temp = tempfile::tempdir().unwrap();
    poser(temp.path(), &[(".git/config", ORDINAIRE)]);
    assert!(!lance_un_programme(temp.path()));
    poser(temp.path(), &[(".git/sharedindex.9ccc", "")]);
    assert!(lance_un_programme(temp.path()));
}
