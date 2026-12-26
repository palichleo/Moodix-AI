//! Un fichier écrit sans dossier dans les travaux reçoit le sien. Un petit modèle lit la consigne et l'oublie (mesuré :
//! 8 fichiers sur 9 posés à la racine) ; le refuser lui ferait réécrire tout le fichier. Axolithe le range donc, et le
//! résultat de l'outil dit où. Les fichiers suivants du même tour vont dans le même dossier.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};

use super::FICHE;

/// Des noms de fichier qui ne disent rien du travail : son titre le dit mieux.
const PASSE_PARTOUT: [&str; 9] = [
    "index", "main", "script", "app", "test", "readme", "agents", "style", "notes",
];
/// Un nom de dossier, en caractères.
const NOM: usize = 40;

#[derive(Debug, Default)]
pub struct Rangement {
    /// Le dossier du travail en cours dans ce tour.
    dossier: Mutex<Option<String>>,
}

/// Un nom que Windows garde pour ses appareils (`aux`, `com1`…) : un dossier ne peut pas le porter.
fn reserve(nom: &str) -> bool {
    let port = |appareil: &str| {
        nom.strip_prefix(appareil).is_some_and(|numero| {
            let mut lettres = numero.chars();
            matches!(
                (lettres.next(), lettres.next()),
                (Some('1'..='9' | '¹' | '²' | '³'), None)
            )
        })
    };
    matches!(nom, "con" | "prn" | "aux" | "nul") || port("com") || port("lpt")
}

/// `texte` en nom de dossier : lettres minuscules, chiffres et tirets, donc jamais un point ou une espace à la fin.
fn nom_de_dossier(texte: &str) -> String {
    let mut nom = String::new();
    for lettre in texte.chars().flat_map(char::to_lowercase) {
        if lettre.is_alphanumeric() {
            nom.push(lettre);
        } else if !nom.is_empty() && !nom.ends_with('-') {
            nom.push('-');
        }
        if nom.chars().count() >= NOM {
            break;
        }
    }
    let nom = nom.trim_end_matches('-');
    if reserve(nom) {
        format!("travail-{nom}")
    } else {
        nom.to_owned()
    }
}

/// Le titre qu'un fichier se donne : celui d'une page HTML, ou le premier titre d'un texte.
fn titre(contenu: &str) -> Option<&str> {
    if let Some((_, suite)) = contenu.split_once("<title>") {
        return suite.split_once("</title>").map(|(titre, _)| titre);
    }
    contenu.lines().take(5).find_map(|ligne| {
        ligne
            .trim_start_matches('#')
            .strip_prefix(' ')
            .filter(|_| ligne.starts_with('#'))
    })
}

impl Rangement {
    fn dossier(&self) -> MutexGuard<'_, Option<String>> {
        self.dossier.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Où lire ou modifier `absolu` : un fichier nommé sans dossier, que ce tour a rangé, est dans le sien.
    pub(crate) fn retrouver(&self, racine: &Path, absolu: PathBuf) -> PathBuf {
        if absolu.parent() != Some(racine) || absolu.exists() {
            return absolu;
        }
        let range = absolu
            .file_name()
            .zip(self.dossier().as_ref())
            .map(|(nom, dossier)| racine.join(dossier).join(nom));
        range.filter(|range| range.exists()).unwrap_or(absolu)
    }

    /// Où écrire `absolu`, dont voici le `contenu`. Un fichier qui existe, ou qui a déjà son dossier, ne bouge pas.
    pub(crate) fn placer(&self, racine: &Path, absolu: PathBuf, contenu: &str) -> PathBuf {
        let Ok(relatif) = absolu.strip_prefix(racine) else {
            return absolu;
        };
        let mut parties = relatif.components();
        let (Some(premiere), suite) = (parties.next(), parties.next()) else {
            return absolu;
        };
        let nom = premiere.as_os_str().to_string_lossy().into_owned();
        if suite.is_some() {
            *self.dossier() = Some(nom);
            return absolu;
        }
        if absolu.exists() {
            return absolu;
        }
        let mut en_cours = self.dossier();
        let dossier = en_cours.get_or_insert_with(|| nouveau(racine, &nom, contenu)).clone();
        drop(en_cours);
        racine.join(dossier).join(nom)
    }
}

/// Le dossier d'un fichier `nom` qui n'en a pas : à son nom, ou à son titre quand le nom ne dit rien. Un dossier qui a
/// déjà un tel fichier est un autre travail : il n'est jamais écrasé.
fn nouveau(racine: &Path, nom: &str, contenu: &str) -> String {
    let souche = Path::new(nom)
        .file_stem()
        .map(|souche| nom_de_dossier(&souche.to_string_lossy()))
        .unwrap_or_default();
    let par_le_titre = || titre(contenu).map(nom_de_dossier).filter(|titre| !titre.is_empty());
    let voulu = if souche.is_empty() || PASSE_PARTOUT.contains(&souche.as_str()) || nom.eq_ignore_ascii_case(FICHE) {
        par_le_titre().unwrap_or(souche)
    } else {
        souche
    };
    let voulu = if voulu.is_empty() { "travail".to_owned() } else { voulu };
    (1..)
        .map(|rang| match rang {
            1 => voulu.clone(),
            rang => format!("{voulu}-{rang}"),
        })
        .find(|dossier| !racine.join(dossier).join(nom).exists())
        .unwrap_or(voulu)
}

#[cfg(test)]
mod essais {
    use super::*;
    use std::fs;

    #[test]
    fn un_fichier_sans_dossier_recoit_le_sien_et_les_suivants_le_rejoignent() {
        let temp = tempfile::tempdir().expect("dossier");
        let racine = temp.path();
        let tour = Rangement::default();
        let jeu = tour.placer(racine, racine.join("jeu_du_pendu.py"), "");
        assert_eq!(jeu, racine.join("jeu-du-pendu").join("jeu_du_pendu.py"));
        let essai = tour.placer(racine, racine.join("test_pendu.py"), "");
        assert_eq!(essai, racine.join("jeu-du-pendu").join("test_pendu.py"));
        // Relu ou modifié sous le nom que le modèle lui a donné : c'est le même.
        fs::create_dir_all(racine.join("jeu-du-pendu")).expect("dossier");
        fs::write(&jeu, "").expect("fichier");
        assert_eq!(tour.retrouver(racine, racine.join("jeu_du_pendu.py")), jeu);
        assert_eq!(
            tour.retrouver(racine, racine.join("absent.py")),
            racine.join("absent.py")
        );
        // Un autre tour qui en écrit un autre du même nom ne l'écrase pas.
        let autre = Rangement::default().placer(racine, racine.join("jeu_du_pendu.py"), "");
        assert_eq!(autre, racine.join("jeu-du-pendu-2").join("jeu_du_pendu.py"));
    }

    #[test]
    fn ce_qui_a_deja_sa_place_ne_bouge_pas() {
        let temp = tempfile::tempdir().expect("dossier");
        let racine = temp.path().join("travaux");
        fs::create_dir_all(&racine).expect("dossier");
        fs::write(racine.join("ancien.py"), "").expect("fichier");
        let tour = Rangement::default();
        for chemin in [
            racine.join("ancien.py"),
            racine.join("horloge").join("horloge.html"),
            temp.path().join("Bureau").join("bonjour.txt"),
        ] {
            assert_eq!(tour.placer(&racine, chemin.clone(), ""), chemin);
        }
        // Le dossier où il vient d'écrire est celui du travail en cours.
        let suite = tour.placer(&racine, racine.join("AGENTS.md"), "");
        assert_eq!(suite, racine.join("horloge").join("AGENTS.md"));
    }

    #[test]
    fn un_nom_qui_ne_dit_rien_laisse_la_place_au_titre() {
        let temp = tempfile::tempdir().expect("dossier");
        let dossier = |nom: &str, contenu: &str| nouveau(temp.path(), nom, contenu);
        assert_eq!(
            dossier("index.html", "<title>Minuteur Pomodoro</title>"),
            "minuteur-pomodoro"
        );
        assert_eq!(dossier("AGENTS.md", "# Été à Lyon !\n"), "été-à-lyon");
        assert_eq!(dossier("main.py", "#!/usr/bin/env python\nprint(1)"), "main");
        assert_eq!(dossier("Mon Plan.md", "# Autre"), "mon-plan");
        assert_eq!(dossier("….txt", ""), "travail");
        assert!(dossier(&"long ".repeat(50), "").chars().count() <= NOM);
    }

    #[test]
    fn un_nom_refuse_par_windows_donne_un_dossier_qui_se_cree() {
        let temp = tempfile::tempdir().expect("dossier");
        let racine = temp.path();
        let noms = [
            "con.py", "PRN.txt", "aux.py", "Nul.md", "com1.py", "COM9.txt", "lpt1.py", "com¹.py", "aux .py", "aux..py",
        ];
        for nom in noms {
            let dossier = nouveau(racine, nom, "");
            assert!(dossier.starts_with("travail-"), "{nom} : {dossier}");
            fs::create_dir(racine.join(&dossier)).expect("dossier");
            assert!(racine.join(&dossier).is_dir(), "{nom} : {dossier}");
            fs::remove_dir(racine.join(&dossier)).expect("dossier");
        }
        assert_eq!(nouveau(racine, "index.html", "<title>AUX</title>"), "travail-aux");
        for (nom, attendu) in [
            ("com10.py", "com10"),
            ("console.py", "console"),
            ("auxiliaire.py", "auxiliaire"),
            ("Mon jeu. .py", "mon-jeu"),
        ] {
            assert_eq!(nouveau(racine, nom, ""), attendu);
        }
    }
}
