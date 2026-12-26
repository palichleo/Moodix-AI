//! Le dossier où mène un chemin écrit dans une réponse : `F:/…/source.png`, `css/style.css:12`, un nom abrégé
//! (`resources/8915231d-.../source.png`). Seul le disque est lu ; rien n'est ouvert, rien n'est changé.

use std::path::{Component, Path, PathBuf};

use axolithe_core::{Code, Probleme};

/// Au-delà, ce n'est pas un chemin.
const LONG: usize = 1000;
/// Les dossiers regardés pour un nom abrégé, au plus.
const PISTES: usize = 200;

/// Le dossier où mène `chemin` : lui-même s'il est un dossier, celui du fichier sinon (présent ou non). Un chemin
/// relatif part de `base`, le dossier de travail de la conversation.
pub fn dossier_de(chemin: &str, base: Option<&Path>) -> Result<PathBuf, Probleme> {
    let refus = || Probleme::new(Code::CheminNonOuvrable);
    let introuvable = || Probleme::new(Code::CheminIntrouvable);
    if chemin.chars().count() > LONG || chemin.chars().any(char::is_control) {
        return Err(refus());
    }
    let chemin = net(chemin);
    if chemin.is_empty() || interdit(chemin) {
        return Err(refus());
    }
    let mut droit = chemin.replace('\\', "/");
    // Git Bash écrit `/f/dossier` : l'agent le recopie, ses outils l'acceptent (`workspace.rs`).
    if cfg!(windows) && matches!(droit.as_bytes(), [b'/', l, b'/', ..] if l.is_ascii_alphabetic()) {
        droit = format!("{}:{}", &droit[1..2], &droit[2..]);
    }
    let entier = lettre(&droit) || (!cfg!(windows) && droit.starts_with('/'));
    if !entier && droit.starts_with('/') {
        return Err(refus());
    }
    let racine = if !entier {
        base.ok_or_else(introuvable)?.to_path_buf()
    } else if lettre(&droit) {
        PathBuf::from(format!("{}{}", &droit[..2], std::path::MAIN_SEPARATOR))
    } else {
        PathBuf::from("/")
    };
    let reste = if lettre(&droit) { &droit[2..] } else { &droit };
    let morceaux: Vec<&str> = reste.split('/').filter(|m| !m.is_empty() && *m != ".").collect();

    let mut trouves = suivre(&racine, &morceaux);
    if trouves.is_empty() {
        // Le fichier manque (pas encore écrit, ou parti) : son dossier, s'il existe.
        let Some((_, parents)) = morceaux.split_last() else {
            return Err(introuvable());
        };
        trouves = suivre(&racine, parents);
        trouves.retain(|p| p.is_dir());
    } else {
        for trouve in &mut trouves {
            if !trouve.is_dir() {
                trouve.pop();
            }
        }
    }
    trouves.sort();
    trouves.dedup();
    match trouves.as_slice() {
        [seul] if seul.is_dir() => std::path::absolute(seul).map_err(|_| refus()),
        [_, _, ..] => Err(Probleme::new(Code::CheminAmbigu)),
        _ => Err(introuvable()),
    }
}

/// Sans les guillemets qui l'entourent, ni la ligne visée à la fin (`:12`, `:12:5`, `#L12`).
fn net(chemin: &str) -> &str {
    let mut texte = chemin.trim().trim_matches(['"', '\'', '«', '»', ' ', '\u{a0}']);
    if let Some((avant, ligne)) = texte.rsplit_once("#L")
        && ligne.starts_with(|c: char| c.is_ascii_digit())
        && ligne.chars().all(|c| c.is_ascii_digit() || c == '-' || c == 'L')
    {
        texte = avant;
    }
    for _ in 0..2 {
        if let Some((avant, ligne)) = texte.rsplit_once(':')
            && !ligne.is_empty()
            && ligne.chars().all(|c| c.is_ascii_digit() || c == '-')
        {
            texte = avant;
        }
    }
    texte.trim_matches(['"', '\'', ' '])
}

fn lettre(chemin: &str) -> bool {
    let octets = chemin.as_bytes();
    octets.len() >= 2 && octets[0].is_ascii_alphabetic() && octets[1] == b':'
}

/// Le réseau, un périphérique, un lecteur sans dossier (`F:dossier`), un flux (`fichier:flux`).
fn interdit(chemin: &str) -> bool {
    let droit = chemin.replace('\\', "/");
    if droit.starts_with("//") {
        return true;
    }
    let reste = if lettre(&droit) {
        if !droit[2..].is_empty() && !droit[2..].starts_with('/') {
            return true;
        }
        &droit[2..]
    } else {
        &droit
    };
    reste.contains([':', '<', '>', '|', '"', '?', '*']) || reste.split('/').any(peripherique)
}

fn peripherique(morceau: &str) -> bool {
    let nom = morceau
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    matches!(nom.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$")
        || (nom.len() == 4
            && (nom.starts_with("COM") || nom.starts_with("LPT"))
            && nom.ends_with(|c: char| c.is_ascii_digit()))
}

/// Les chemins qui existent en suivant ces morceaux ; un morceau abrégé cherche dans son dossier.
fn suivre(racine: &Path, morceaux: &[&str]) -> Vec<PathBuf> {
    let mut pistes = vec![racine.to_path_buf()];
    for morceau in morceaux {
        let coupe = morceau
            .split_once("...")
            .or_else(|| morceau.split_once('…'))
            .filter(|_| *morceau != "..");
        let mut suite = Vec::new();
        for piste in &pistes {
            match coupe {
                None => {
                    let ici = if *morceau == ".." {
                        parent_de(piste)
                    } else {
                        piste.join(morceau)
                    };
                    if ici.exists() {
                        suite.push(ici);
                    }
                }
                Some((debut, fin)) => {
                    let (debut, fin) = (debut.to_lowercase(), fin.trim_start_matches('.').to_lowercase());
                    for entree in std::fs::read_dir(piste).into_iter().flatten().flatten() {
                        let nom = entree.file_name().to_string_lossy().to_lowercase();
                        if nom.len() >= debut.len() + fin.len() && nom.starts_with(&debut) && nom.ends_with(&fin) {
                            suite.push(entree.path());
                        }
                    }
                }
            }
            if suite.len() > PISTES {
                return Vec::new();
            }
        }
        pistes = suite;
    }
    pistes
}

fn parent_de(piste: &Path) -> PathBuf {
    match piste.components().next_back() {
        Some(Component::Normal(_)) => piste.parent().map_or_else(|| piste.to_path_buf(), Path::to_path_buf),
        _ => piste.join(".."),
    }
}

#[cfg(test)]
mod essais;
