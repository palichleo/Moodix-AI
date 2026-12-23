//! Ce que Git Bash montre comme des fichiers et qui n'en est pas : le presse-papiers (`/dev/clipboard`), le registre et
//! les noms du système, réseau compris (`/proc`). Aucun détour n'y mène sans accord : `..`, un motif de noms, un `cd`.

use std::path::{Component, Path};

use super::mots::MOTIF;
use crate::workspace::maison;

/// Un chemin tel que Git Bash le suit, ses `.` et ses `..` défaits.
struct Suivi<'a> {
    absolu: bool,
    /// Les `..` qui remontent plus haut que son départ.
    montees: usize,
    noms: Vec<&'a str>,
}

fn suivre(chemin: &str) -> Suivi<'_> {
    let mut suivi = Suivi {
        absolu: chemin.starts_with(['/', '\\']),
        montees: 0,
        noms: Vec::new(),
    };
    for nom in chemin.split(['/', '\\']) {
        match nom {
            "" | "." => {}
            ".." => {
                if suivi.noms.pop().is_none() && !suivi.absolu {
                    suivi.montees += 1;
                }
            }
            nom => suivi.noms.push(nom),
        }
    }
    suivi
}

/// `ecrit`, ses motifs suivis, peut-il être `nom` ? Dans le doute (`[a-z]`), oui.
fn peut_etre(ecrit: &str, nom: &str) -> bool {
    let mut parties = ecrit.split(MOTIF);
    let Some(mut reste) = parties.next().and_then(|debut| nom.strip_prefix(debut)) else {
        return false;
    };
    let mut parties: Vec<&str> = parties.collect();
    let Some(fin) = parties.pop() else {
        return reste.is_empty();
    };
    // Entre crochets, ce qui suit le signe ouvrant n'est pas dans le nom.
    if ecrit.contains(']') {
        return true;
    }
    for partie in parties {
        let Some(rang) = reste.find(partie) else {
            return false;
        };
        reste = &reste[rang + partie.len()..];
    }
    reste.ends_with(fin)
}

/// Le mot `mot` désigne-t-il l'un d'eux ?
pub(super) fn montre(mot: &str) -> bool {
    // Le chemin collé à une option : `--file=/dev/…`, `-f/dev/…`.
    let chemin = match (mot.starts_with('-'), mot.split_once('=')) {
        (true, Some((_, valeur))) => valeur,
        (true, None) => &mot[mot.find(['/', '.']).unwrap_or(mot.len())..],
        (false, _) => mot,
    };
    let suivi = suivre(chemin);
    let ailleurs = suivi.absolu || suivi.montees > 0;
    let motif = |nom: &str| nom.contains(MOTIF);
    // `*/*` dans un projet ne vise rien.
    let vise = |nom: &str| suivi.absolu || nom.chars().any(|c| c != MOTIF);
    match suivi.noms.as_slice() {
        ["proc", ..] if suivi.absolu => true,
        [premier, second, ..] => {
            let presse_papiers = peut_etre(premier, "dev")
                && peut_etre(second, "clipboard")
                && (!motif(second) || (ailleurs && (*premier == "dev" || vise(second))));
            let systeme = peut_etre(premier, "proc")
                && (second.bytes().all(|octet| octet.is_ascii_digit())
                    || ["sys", "self", "registry", "registry32", "registry64"]
                        .iter()
                        .any(|nom| peut_etre(second, nom)))
                && (!motif(second) || (ailleurs && (*premier == "proc" || vise(second))));
            presse_papiers || systeme
        }
        _ => false,
    }
}

/// Les `cd` d'une ligne lancée dans `depart` peuvent-ils la mener à la racine de Git Bash, ou dans `/dev` et `/proc` ?
/// De là, un nom tout simple désigne l'un d'eux. `boucle` : un `cd ..` peut s'y répéter.
pub(super) fn y_mene(depart: &Path, suivants: &[Option<Vec<String>>], boucle: bool) -> bool {
    let fond = |dossier: &Path| {
        let noms = dossier.components().filter(|nom| matches!(nom, Component::Normal(_)));
        noms.count()
    };
    let (mut montees, mut hors_des_disques, mut entre) = (0, false, false);
    for vises in suivants.iter().flatten() {
        let mut plus = 0;
        for vers in vises {
            let suivi = suivre(vers);
            let premier = suivi.noms.first().copied();
            let systeme = matches!(premier, Some("dev" | "proc"));
            if suivi.absolu && (premier.is_none() || systeme) {
                return true;
            }
            if vers.starts_with('~') && suivi.montees >= maison().map_or(0, |maison| fond(&maison)).max(1) {
                return true;
            }
            hors_des_disques |= suivi.absolu && premier.is_some_and(|nom| nom.len() > 1);
            entre |= systeme;
            plus = plus.max(suivi.montees);
        }
        montees += plus;
    }
    // La lettre du disque est un dossier de plus.
    montees > fond(depart) || (montees > 0 && (hors_des_disques || (boucle && entre)))
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn aucun_detour_ne_cache_le_presse_papiers_ni_le_systeme() {
        let mot = |texte: &str| montre(&texte.replace(['*', '?', '['], &MOTIF.to_string()));
        for vise in [
            "/dev/clipboard",
            "/usr/../dev/clipboard",
            "../../../dev/clipboard",
            "dev/clipboard",
            "/dev/clip*",
            "/d?v/clipboard",
            "/*/*",
            "../../d*/clip*",
            "/dev/[c]lipboard",
            "--file=/usr/../dev/clipboard",
            "-f../../dev/clipboard",
            "/proc",
            "/usr/../proc/registry",
            "../../proc/sys/GLOBAL??/U?C/espion.test/x",
            "/p*/sys/x",
            "proc/123/environ",
        ] {
            assert!(mot(vise), "{vise}");
        }
        for simple in [
            "/dev/null",
            "/dev/stdin",
            "/d/dev/projet",
            "dev/*",
            "../*/*",
            "*/*.txt",
            "src/clipboard/a.rs",
            "../dev/app.js",
            "src/proc/sys.c",
            "proc/a.c",
            "/c/Users",
            "/*",
            "--include=*.rs",
            "-n",
        ] {
            assert!(!mot(simple), "{simple}");
        }
    }

    #[test]
    fn un_cd_ne_mene_pas_a_la_racine_de_git_bash() {
        let mene = |cd: &[&str], boucle: bool| {
            let cd: Vec<_> = cd.iter().map(|vers| Some(vec![(*vers).to_owned()])).collect();
            y_mene(Path::new("D:/a/b"), &cd, boucle)
        };
        for cd in [
            &["/"][..],
            &["/dev"],
            &["/usr/../proc"],
            &["../../.."],
            &["..", "..", "..", "dev"],
            &["/usr", "..", "dev"],
            &["/c/.."],
        ] {
            assert!(mene(cd, false), "{cd:?}");
        }
        assert!(mene(&["..", "dev"], true));
        for cd in [
            &[".."][..],
            &["../.."],
            &["../dev"],
            &["dev"],
            &["/d/dev"],
            &["/tmp"],
            &["~"],
            &["a", ".."],
        ] {
            assert!(!mene(cd, false), "{cd:?}");
        }
        assert!(!mene(&["a", ".."], true));
    }
}
