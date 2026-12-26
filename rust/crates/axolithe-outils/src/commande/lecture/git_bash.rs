//! Ce que Git Bash montre comme des fichiers et qui n'en est pas : le presse-papiers (`/dev/clipboard`), le registre et
//! les noms du système, réseau compris (`/proc`). Aucun détour n'y mène sans accord : `..`, un motif de noms, un `cd`.

use std::path::{Component, Path};

use super::mots::MOTIF;
use crate::workspace::{maison, plus_proche_reel};

/// Un chemin tel que Git Bash le suit, ses `.` et ses `..` défaits.
struct Suivi<'a> {
    absolu: bool,
    /// Les `..` qui remontent plus haut que son départ.
    montees: usize,
    noms: Vec<&'a str>,
    /// Il remonte depuis `/dev/fd`, un lien vers `/proc/self/fd` : `..` y mène dans `/proc`.
    par_un_lien: bool,
}

fn suivre(chemin: &str) -> Suivi<'_> {
    let mut suivi = Suivi {
        absolu: chemin.starts_with(['/', '\\']),
        montees: 0,
        noms: Vec::new(),
        par_un_lien: false,
    };
    for nom in chemin.split(['/', '\\']) {
        match nom {
            "" | "." => {}
            ".." => {
                suivi.par_un_lien |= matches!(suivi.noms.as_slice(), [premier, second, ..]
                    if peut_etre(premier, "dev") && peut_etre(second, "fd") && second.chars().any(|c| c != MOTIF));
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
        _ if suivi.par_un_lien => true,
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

/// À combien de dossiers de la racine de Git Bash se trouve `dossier` ; zéro à cette racine, dans `/dev` ou dans `/proc`. Git
/// Bash montre un disque comme un dossier (`/c`), ses propres dossiers à sa racine, et celui des fichiers temporaires en `/tmp`.
fn profondeur(dossier: &Path) -> usize {
    let noms = |chemin: &Path| -> Vec<String> {
        let noms = chemin.components().filter(|nom| !matches!(nom, Component::RootDir));
        noms.map(|nom| nom.as_os_str().to_string_lossy().to_lowercase())
            .collect()
    };
    let reel = plus_proche_reel(dossier);
    let mut moins = noms(dossier).len();
    for dossier in [dossier, reel.as_path()] {
        let siens = noms(dossier);
        for temporaire in ["TEMP", "TMP"].iter().filter_map(std::env::var_os) {
            let temporaire = Path::new(&temporaire);
            for temporaire in [noms(temporaire), noms(&plus_proche_reel(temporaire))] {
                if !temporaire.is_empty() && siens.starts_with(&temporaire) {
                    moins = moins.min(1 + siens.len() - temporaire.len());
                }
            }
        }
        for racine in dossier.ancestors() {
            if racine.join("usr/bin/msys-2.0.dll").is_file() {
                let dedans = &siens[noms(racine).len()..];
                let systeme = dedans.first().is_some_and(|nom| nom == "dev" || nom == "proc");
                moins = if systeme { 0 } else { moins.min(dedans.len()) };
            }
        }
    }
    moins
}

/// Les dossiers que reçoivent les `cd` d'une ligne lancée dans `depart` peuvent-ils la mener à la racine de Git Bash, ou dans
/// `/dev` et `/proc` ? De là, un nom tout simple désigne l'un d'eux. `boucle` : un `cd ..` peut s'y répéter.
pub(super) fn y_mene(depart: &Path, suivants: &[Option<Vec<String>>], boucle: bool) -> bool {
    let (mut fond, mut montees, mut entre) = (profondeur(depart), 0, false);
    for vises in suivants {
        let Some(vises) = vises else {
            return true;
        };
        let mut plus = 0;
        for vers in vises {
            let vers = match (vers.strip_prefix('~'), maison()) {
                (Some(reste), Some(maison)) => format!("{}{reste}", maison.to_string_lossy()),
                _ => vers.clone(),
            };
            let systeme = |nom: &str| peut_etre(nom, "dev") || peut_etre(nom, "proc");
            let disque = vers.as_bytes().get(1) == Some(&b':');
            let noms: Vec<&str> = vers.split(['/', '\\']).filter(|nom| !["", "."].contains(nom)).collect();
            // Un chemin entier mène d'abord où il le dit, puis remonte : `/c/dossier` et `C:/dossier` sont le même.
            let entier = if disque || vers.starts_with(['/', '\\']) {
                noms.iter().position(|nom| *nom == "..").unwrap_or(noms.len())
            } else {
                0
            };
            if let Some((premier, dossiers)) = noms[..entier].split_first() {
                if systeme(premier) {
                    return true;
                }
                let lettre = premier.strip_suffix(':').unwrap_or(premier);
                fond = fond.min(if lettre.len() == 1 && lettre.is_ascii() {
                    profondeur(Path::new(&format!("{lettre}:/{}", dossiers.join("/"))))
                } else {
                    entier
                });
            } else if disque || vers.starts_with(['/', '\\']) {
                return true;
            }
            let reste = noms[entier..].join("/");
            let suivi = suivre(&reste);
            // `cd */` : un dossier du projet.
            entre |= suivi
                .noms
                .first()
                .is_some_and(|nom| systeme(nom) && nom.chars().any(|c| c != MOTIF));
            plus = plus.max(suivi.montees);
        }
        montees += plus;
    }
    montees >= fond || (montees > 0 && boucle && entre)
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
            "/dev/fd/../../registry",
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
            &["C:/.."],
            &["/c", ".."],
            &["C:/x", "..", "../dev"],
            &["~", "../../../dev"],
            &["/d\u{1}v"],
            &["~/../../../dev"],
            &["/tmp", ".."],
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
            &["C:/x/y", ".."],
            &["\u{1}/", ".."],
        ] {
            assert!(!mene(cd, false), "{cd:?}");
        }
        assert!(!mene(&["a", ".."], true));
    }
}
