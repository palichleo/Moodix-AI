//! Le programme qui lance les commandes du modèle (Agentix, `Shell::detect`). Les modèles écrivent le shell POSIX
//! bien plus sûrement que PowerShell : sous Windows, Git Bash quand Git est installé (un « bash » nu y serait le
//! lanceur de WSL), sinon PowerShell ; ailleurs, le shell de l'utilisateur.

use std::env;
use std::ffi::OsString;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Interprete {
    /// Son nom pour le modèle (« Git Bash (bash) », « PowerShell », « sh »).
    pub nom: String,
    programme: PathBuf,
    powershell: bool,
}

/// Git Bash réduit `\\` à `\` dans une ligne que lui donne un programme de Windows (sauf devant un guillemet) : `\\'` y
/// deviendrait `\'`, et la commande lancée ne serait plus celle qui a été montrée. Une suite de barres est donc doublée,
/// moins une quand leur nombre est impair : pair ou impair, il le reste, même si Git Bash n'y touchait plus.
fn pour_git_bash(ligne: &str) -> String {
    if !cfg!(windows) {
        return ligne.to_owned();
    }
    let mut donnee = String::with_capacity(ligne.len() + 1);
    // Sans espace, la ligne lui serait donnée sans guillemets : il la couperait à ses sauts de ligne, lui ôterait ses
    // apostrophes et suivrait ses motifs de noms. Une espace devant ne change rien à ce qu'elle fait.
    if !ligne.contains([' ', '\t']) {
        donnee.push(' ');
    }
    let mut barres = 0;
    for c in ligne.chars() {
        if c == '\\' {
            barres += 1;
        } else {
            if c != '"' {
                donnee.extend(std::iter::repeat_n('\\', barres - barres % 2));
            }
            barres = 0;
        }
        donnee.push(c);
    }
    donnee
}

impl Interprete {
    /// `programme` : PowerShell si son nom le dit, un shell POSIX sinon.
    pub fn new(programme: &Path) -> Self {
        let nom = programme
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .to_lowercase();
        let powershell = nom.contains("powershell") || nom.contains("pwsh");
        Self {
            nom: if powershell { "PowerShell".into() } else { "bash".into() },
            programme: programme.to_owned(),
            powershell,
        }
    }

    /// Celui de cette machine.
    pub fn detecter() -> Self {
        let posix = |programme: PathBuf, nom: &str| Self {
            nom: nom.into(),
            programme,
            powershell: false,
        };
        if !cfg!(windows) {
            let shell = env::var_os("SHELL")
                .map(PathBuf::from)
                .filter(|chemin| chemin.is_file());
            return posix(shell.unwrap_or_else(|| "/bin/sh".into()), "sh");
        }
        for dossier in env::split_paths(&env::var_os("PATH").unwrap_or_default()) {
            if !dossier.join("git.exe").is_file() {
                continue;
            }
            for candidat in [dossier.join("../bin/bash.exe"), dossier.join("../../bin/bash.exe")] {
                if candidat.is_file() {
                    return posix(candidat, "Git Bash (bash)");
                }
            }
        }
        Self {
            nom: "PowerShell".into(),
            programme: "powershell.exe".into(),
            powershell: true,
        }
    }

    pub fn programme(&self) -> &Path {
        &self.programme
    }

    pub fn est_powershell(&self) -> bool {
        self.powershell
    }

    /// Son langage est de ceux que la règle des lectures sait lire (`lecture`) ; pas fish, par exemple.
    pub(crate) fn se_lit(&self) -> bool {
        let nom = self
            .programme
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .to_lowercase();
        self.powershell || ["bash", "sh", "dash", "zsh", "ksh"].contains(&nom.as_str())
    }

    /// Les arguments qui lui font lancer `ligne`.
    pub(crate) fn arguments(&self, ligne: &str) -> Vec<OsString> {
        if self.powershell {
            vec![
                "-NoProfile".into(),
                "-NonInteractive".into(),
                "-Command".into(),
                ligne.into(),
            ]
        } else {
            vec!["-c".into(), pour_git_bash(ligne).into()]
        }
    }
}
