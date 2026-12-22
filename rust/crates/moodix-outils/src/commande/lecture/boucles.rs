//! Les mots-clés du shell devant une commande, et ce que ses boucles `for` donnent à leurs variables.

use std::path::Path;

use super::mots::{MOTIF, Mot, Valeurs};
use super::{Commande, dossiers, options};

/// Les boucles qui se donnent leurs valeurs l'une à l'autre, au plus.
const TROP: usize = 8;

/// Ce qui suit les mots-clés du shell devant une commande, et combien de boucles `while` ils ouvrent.
fn apres_les_mots_cles<'a, 'b>(mut mots: &'a [&'b Mot]) -> (&'a [&'b Mot], usize) {
    let mut ouvertes = 0;
    while let Some(mot @ ("do" | "then" | "else" | "!" | "if" | "while" | "until")) =
        mots.first().and_then(|mot| mot.nu())
    {
        ouvertes += usize::from(mot == "while" || mot == "until");
        mots = &mots[1..];
    }
    (mots, ouvertes)
}

/// La commande que ces mots lancent, sans ses mots-clés ; aucune pour une boucle ou une fin de bloc.
pub(super) fn sans_mot_cle<'a, 'b>(mots: &'a [&'b Mot]) -> Option<&'a [&'b Mot]> {
    let (mots, _) = apres_les_mots_cles(mots);
    match mots.first().and_then(|mot| mot.nu()) {
        Some("done" | "fi") => (mots.len() == 1).then_some(&[]),
        // Sa liste n'est que des mots (`valeurs`).
        Some("for") => Some(&[]),
        Some(_) | None => Some(mots),
    }
}

/// Le nom et la liste de la boucle `for nom in mots…` que ces mots commencent ; un nom vide quand elle n'a pas de liste.
fn boucle<'a, 'b>(mots: &'a [&'b Mot]) -> Option<(&'b str, &'a [&'b Mot])> {
    match mots {
        [pour, nom, dans, liste @ ..] if pour.nu() == Some("for") && dans.nu() == Some("in") => {
            Some((nom.nu().unwrap_or_default(), liste))
        }
        [pour, ..] if pour.nu() == Some("for") => Some(("", &[])),
        _ => None,
    }
}

/// Les boucles ouvertes, que chaque commande de la ligne ouvre ou ferme : le nom de leur variable, vide pour un `while`.
#[derive(Default)]
pub(super) struct Ouvertes(Vec<String>);

impl Ouvertes {
    pub(super) fn passer(&mut self, mots: &[&Mot]) {
        let (mots, sans_variable) = apres_les_mots_cles(mots);
        self.0.extend(vec![String::new(); sans_variable]);
        if let Some((nom, _)) = boucle(mots) {
            self.0.push(nom.to_owned());
        } else if mots.first().and_then(|mot| mot.nu()) == Some("done") {
            self.0.pop();
        }
    }

    pub(super) fn donne(&self, nom: &str) -> bool {
        self.0.iter().any(|ouverte| ouverte == nom)
    }
}

/// Ce que valent les variables de la ligne. Rien quand une boucle change ce qui sera lancé, ou où.
pub(super) fn valeurs(commandes: &[Commande], powershell: bool, dossier: &Path) -> Option<Valeurs> {
    let bouge = commandes
        .iter()
        .any(|commande| commande.mots.iter().any(|mot| mot.nu() == Some("cd")));
    let mut valeurs = Valeurs {
        ici: (!bouge).then(|| dossiers::tel_que_le_shell_l_ecrit(dossier)),
        powershell,
        ..Valeurs::default()
    };
    if powershell {
        return Some(valeurs);
    }
    // Une boucle dans une autre : la valeur de l'une dépend de celle de l'autre.
    for _ in 0..TROP {
        let avant = valeurs.boucles.clone();
        valeurs.ouvertes = Ouvertes::default();
        for commande in commandes {
            if let Some((nom, liste)) = boucle(apres_les_mots_cles(&commande.mots).0) {
                if !libre(nom) {
                    return None;
                }
                // Un nom de fichier coupé à ses espaces deviendrait n'importe quel mot.
                if liste.iter().any(|mot| mot.coupe_des_noms(&valeurs)) {
                    return None;
                }
                let mut siennes = Vec::new();
                for mot in liste {
                    siennes.extend(mot.devient(&valeurs)?);
                }
                if siennes.iter().any(|valeur| options::hors_des_fichiers(valeur)) {
                    return None;
                }
                let connues = valeurs.boucles.entry(nom.to_owned()).or_default();
                connues.extend(siennes);
                connues.sort();
                connues.dedup();
            }
            valeurs.ouvertes.passer(&commande.mots);
        }
        if valeurs.boucles == avant {
            valeurs.ouvertes = Ouvertes::default();
            return Some(valeurs);
        }
    }
    None
}

/// Les motifs de noms des listes de la ligne, tels qu'ils seront suivis. Rien quand l'un ne se devine pas.
pub(super) fn motifs(commandes: &[Commande], valeurs: &Valeurs) -> Option<Vec<String>> {
    let listes = commandes
        .iter()
        .filter_map(|commande| boucle(apres_les_mots_cles(&commande.mots).0));
    let mut motifs = Vec::new();
    for mot in listes.flat_map(|(_, liste)| liste) {
        if mot.devient(valeurs)?.iter().any(|valeur| valeur.contains(MOTIF)) {
            motifs.extend(
                mot.chemins(valeurs)?
                    .into_iter()
                    .filter(|chemin| chemin.contains(MOTIF)),
            );
        }
    }
    Some(motifs)
}

/// Une boucle peut-elle porter ce nom ? Une variable que le shell ou les programmes lisent (`PATH`, `HOME`, `GIT_PAGER`…)
/// changerait ce qui est lancé, ou comment la suite est lue.
fn libre(nom: &str) -> bool {
    let du_shell = |nom: &str| {
        [
            "PATH",
            "HOME",
            "IFS",
            "CDPATH",
            "LANG",
            "PWD",
            "OLDPWD",
            "POSIXLY_CORRECT",
            "GLOBIGNORE",
        ]
        .contains(&nom)
            || nom.starts_with("LC_")
            || nom.starts_with("BASH")
    };
    !nom.is_empty()
        && nom.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
        && !du_shell(nom)
        // Pour zsh, `path` est `PATH`.
        && (cfg!(windows) || !du_shell(&nom.to_uppercase()))
        // Git Bash écrit en majuscules le nom de certaines variables de Windows.
        && !std::env::vars_os().any(|(autre, _)| {
            let autre = autre.to_string_lossy();
            autre == nom || autre.to_uppercase() == nom
        })
}
