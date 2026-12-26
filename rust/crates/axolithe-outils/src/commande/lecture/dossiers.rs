//! Les dossiers où une ligne passe : celui où elle se lance, puis ceux de ses `cd`.

use std::fs;
use std::path::{Path, PathBuf};

use super::mots::{MOTIF, Mot, Valeurs};
use crate::workspace::{defait, maison};

/// Les dossiers suivis d'une ligne à plusieurs `cd`, au plus.
const TROP: usize = 64;
/// Les noms regardés pour un motif, au plus.
const NOMS: usize = 20_000;

/// Ce que `cd` reçoit avec ces arguments, motifs compris ; une variable inconnue y vaut tout ce qu'elle peut valoir.
pub(super) fn ecrits_apres_cd(arguments: &[&Mot], valeurs: &Valeurs) -> Option<Vec<String>> {
    let mots = arguments
        .iter()
        .filter(|mot| !matches!(mot.nu(), Some("-P" | "-L" | "--")));
    let mut ecrits = Vec::new();
    for mot in mots {
        ecrits.extend(mot.chemins(valeurs).or_else(|| mot.devient(valeurs))?);
    }
    if ecrits.is_empty() {
        ecrits.push("~".into());
    }
    Some(ecrits)
}

/// Où `cd` peut mener avec ces arguments ; rien quand cela ne se devine pas.
pub(super) fn vises_par_cd(arguments: &[&Mot], valeurs: &Valeurs) -> Option<Vec<String>> {
    let option = |mot: &&&Mot| matches!(mot.nu(), Some("-P" | "-L" | "--"));
    let noms: Vec<&&Mot> = arguments.iter().filter(|mot| !option(mot)).collect();
    match noms.as_slice() {
        [] => Some(vec!["~".into()]),
        // Sous PowerShell, `/x` est sur le disque où l'on est.
        [mot] => mot.chemins(valeurs).filter(|vises| {
            let inconnu = |vers: &String| vers.contains(MOTIF) || (valeurs.powershell && vers.starts_with('/'));
            !vises.iter().any(inconnu)
        }),
        _ => None,
    }
}

/// Tous les dossiers où une ligne peut se trouver, lancée dans `depart` puis passée par ses `cd` (`suivants`), dans n'importe
/// quel ordre et autant de fois qu'une boucle les répète. Rien quand l'un ne se devine pas.
pub(super) fn visites(depart: &Path, suivants: &[Option<Vec<String>>]) -> Option<Vec<PathBuf>> {
    let mut dossiers = vec![depart.to_owned()];
    let mut rang = 0;
    while let Some(dossier) = dossiers.get(rang).cloned() {
        for suivant in suivants {
            for vers in suivant.as_ref()? {
                let vers = joindre(&dossier, vers)?;
                // Un `cd` vers un dossier absent échoue : la ligne reste où elle était.
                if !dossiers.contains(&vers) && vers.is_dir() {
                    dossiers.push(vers);
                }
            }
        }
        if dossiers.len() > TROP {
            return None;
        }
        rang += 1;
    }
    Some(dossiers)
}

/// Où mène `cd vers` depuis `dossier`.
fn joindre(dossier: &Path, vers: &str) -> Option<PathBuf> {
    if vers.is_empty() || vers == "-" {
        return Some(dossier.to_owned());
    }
    if let Some(reste) = vers.strip_prefix('~') {
        let reste = if reste.is_empty() {
            ""
        } else {
            reste.strip_prefix(['/', '\\'])?
        };
        return Some(maison()?.join(reste));
    }
    // Git Bash : `/c/dossier` est un disque ; le reste de `/` n'est qu'à lui.
    if cfg!(windows) && vers.starts_with(['/', '\\']) {
        let chemin = vers.strip_prefix('/')?;
        let (disque, reste) = chemin.split_once('/').unwrap_or((chemin, ""));
        let lettre = disque.len() == 1 && disque.bytes().all(|o| o.is_ascii_alphabetic());
        return lettre.then(|| PathBuf::from(format!("{disque}:/{reste}")));
    }
    // `D:` seul est le dossier où ce disque en était.
    Some(defait(&dossier.join(vers))).filter(|vers| vers.has_root())
}

/// Ce que `$PWD` vaut dans `dossier` : Git Bash écrit `/f/projet` ; lancé dans son propre dossier, `/`.
pub(super) fn tel_que_le_shell_l_ecrit(dossier: &Path) -> Vec<String> {
    let mut texte = dossier.to_string_lossy().into_owned();
    if cfg!(windows) {
        texte = format!("/{}", texte.replacen(':', "", 1).replace('\\', "/"));
    }
    let racine = cfg!(windows) && dossier.join("usr").join("bin").is_dir();
    if racine { vec![texte, "/".into()] } else { vec![texte] }
}

/// Un nom du dossier commence-t-il par un tiret ? `*` en ferait une option.
pub(super) fn a_un_nom_d_option(dossier: &Path) -> bool {
    let mut noms = fs::read_dir(dossier).into_iter().flatten().flatten();
    noms.any(|entree| entree.file_name().to_string_lossy().starts_with('-'))
}

/// Un des noms que `motif` trouve depuis `dossier`, coupé à ses espaces, donne-t-il une option (`vide -delete`) ? Dans le
/// doute, oui.
pub(super) fn a_un_nom_qui_se_coupe_en_option(dossier: &Path, motif: &str) -> bool {
    let debut = motif.find(MOTIF).unwrap_or(motif.len());
    // Jusqu'au dossier dont les noms sont cherchés.
    let (depart, suite) = motif.split_at(motif[..debut].rfind('/').map_or(0, |barre| barre + 1));
    let parties: Vec<&str> = suite.split('/').filter(|partie| !partie.is_empty()).collect();
    let mut reste = NOMS;
    joindre(dossier, depart).is_none_or(|depart| se_coupe(&depart, &parties, &mut reste))
}

fn se_coupe(dossier: &Path, parties: &[&str], reste: &mut usize) -> bool {
    let Some((premiere, suite)) = parties.split_first() else {
        return false;
    };
    if !premiere.contains(MOTIF) {
        return se_coupe(&dossier.join(premiere), suite, reste);
    }
    let mut noms = fs::read_dir(dossier).into_iter().flatten().flatten();
    noms.any(|entree| {
        *reste = reste.saturating_sub(1);
        let nom = entree.file_name().to_string_lossy().into_owned();
        *reste == 0
            || nom
                .split([' ', '\t', '\n'])
                .any(|mot| mot.len() > 1 && mot.starts_with('-'))
            || (!suite.is_empty() && se_coupe(&entree.path(), suite, reste))
    })
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn chaque_dossier_ou_un_cd_peut_mener_compte() {
        let temp = tempfile::tempdir().unwrap();
        let ici = temp.path();
        let cd = |noms: &[&str]| Some(noms.iter().map(|nom| (*nom).to_owned()).collect::<Vec<_>>());
        let vus = |suivants: &[Option<Vec<String>>]| {
            let mut vus = visites(ici, suivants).unwrap();
            vus.sort();
            vus
        };
        for dossier in ["a/c", "b", "c/c/c"] {
            fs::create_dir_all(ici.join(dossier)).unwrap();
        }
        assert_eq!(vus(&[]), [ici]);
        assert_eq!(vus(&[cd(&["-"]), cd(&["", "absent"])]), [ici]);
        assert_eq!(vus(&[cd(&["a", "b"])]), [ici.to_owned(), ici.join("a"), ici.join("b")]);
        // Une boucle peut les répéter, dans tous les ordres.
        let c = ici.join("c");
        assert_eq!(
            vus(&[cd(&["a"]), cd(&["c"])]),
            [
                ici.to_owned(),
                ici.join("a"),
                ici.join("a/c"),
                c.clone(),
                c.join("c"),
                c.join("c/c")
            ]
        );
        // Un dossier inconnu, ou trop de dossiers.
        assert!(visites(ici, &[None]).is_none() && visites(ici, &[cd(&["~autre"])]).is_none());
        let mille: Vec<String> = (0..=TROP).map(|rang| rang.to_string()).collect();
        for dossier in &mille {
            fs::create_dir(ici.join(dossier)).unwrap();
        }
        assert!(visites(ici, &[Some(mille)]).is_none());
        if cfg!(windows) {
            assert!(vus(&[cd(&["/c/Windows"])]).contains(&PathBuf::from("c:/Windows")));
            for inconnu in ["/usr/bin", r"\Windows", "D:"] {
                assert!(visites(ici, &[cd(&[inconnu])]).is_none(), "{inconnu}");
            }
        }
        fs::write(ici.join("a.txt"), "").unwrap();
        assert!(!a_un_nom_d_option(ici));
        fs::write(ici.join("-ob.txt"), "").unwrap();
        assert!(a_un_nom_d_option(ici));
    }
}
