//! Les endroits où un autre programme lance de lui-même ce qu'il trouve : git à sa prochaine commande, l'éditeur quand il
//! ouvre le dossier, l'ordinateur quand un terminal ou une session s'ouvre. Y écrire, c'est lancer un programme plus tard, sans
//! que personne ne le voie : une écriture s'y demande toujours (`Lieu::SeLance`), quel que soit le dossier déjà accordé.
//!
//! La liste ne tient que ce qu'un travail ordinaire ne touche presque jamais. Un `package.json`, un `Makefile`, une
//! configuration de `pre-commit`, un flux de GitHub lancent aussi des programmes, mais c'est le travail lui-même qui les écrit :
//! ils restent libres.

use std::path::Path;

/// En minuscules ; un dossier vaut pour tout ce qu'il contient.
const LANCENT: &[&str] = &[
    // Git : ses crochets et ses réglages, ceux d'un dépôt ou de tous.
    ".git",
    ".husky",
    ".githooks",
    ".gitconfig",
    ".config/git",
    // L'éditeur ou l'agent qui ouvre le dossier : ses tâches, ses crochets, les programmes que ses réglages nomment.
    ".vscode",
    ".idea",
    ".vs",
    "roaming/code/user",
    "roaming/cursor/user",
    ".claude/settings.json",
    ".claude/settings.local.json",
    ".claude/hooks",
    ".cursor/hooks.json",
    ".cursor/mcp.json",
    ".gemini/settings.json",
    ".codex/config.toml",
    ".codex/hooks.json",
    // Le terminal qui s'ouvre, et `ssh`.
    ".bashrc",
    ".bash_profile",
    ".bash_login",
    ".bash_logout",
    ".bash_aliases",
    ".profile",
    ".zshenv",
    ".zprofile",
    ".zshrc",
    ".zlogin",
    ".zlogout",
    ".config/fish",
    "microsoft.powershell_profile.ps1",
    "microsoft.powershellise_profile.ps1",
    "microsoft.vscode_profile.ps1",
    "windowspowershell/profile.ps1",
    "powershell/profile.ps1",
    // (Ses modules aussi se chargent d'eux-mêmes.)
    "documents/windowspowershell",
    "documents/powershell",
    "microsoft.windowsterminal_8wekyb3d8bbwe",
    ".ssh",
    // Là où le terminal trouve ses commandes : un fichier y prend le nom de l'une d'elles.
    "roaming/npm",
    ".local/bin",
    ".cargo/bin",
    // La session qui s'ouvre : Windows, Linux, Mac.
    "start menu/programs/startup",
    ".config/autostart",
    ".config/systemd",
    ".local/share/systemd",
    ".xprofile",
    ".xsessionrc",
    "library/launchagents",
];

/// `chemin` est-il l'un d'eux, ou dedans ? Ceux où se trouve déjà `racine`, le Workspace que l'utilisateur a choisi, ne
/// comptent pas.
pub(crate) fn se_lance(chemin: &Path, racine: Option<&Path>) -> bool {
    let chemin = parties(chemin);
    let choisi = racine
        .map(parties)
        .filter(|racine| chemin.starts_with(racine.as_str()))
        .map_or(0, |racine| racine.len());
    LANCENT.iter().any(|nom| {
        let nom = format!("/{nom}/");
        chemin
            .match_indices('/')
            .any(|(rang, _)| chemin[rang..].starts_with(&nom) && rang + nom.len() > choisi)
    })
}

/// Les parties d'un chemin en minuscules, une barre entre elles et autour. Windows ne garde ni les points et les espaces de
/// la fin d'un nom, ni le flux qui le suit : `.git.` et `.git::$INDEX_ALLOCATION` y sont `.git`.
pub(crate) fn parties(chemin: &Path) -> String {
    let mut parties = String::from("/");
    for partie in chemin.components() {
        let entier = partie.as_os_str().to_string_lossy().to_lowercase();
        let nom = if cfg!(windows) {
            let sans_flux = entier.split(':').next().unwrap_or_default();
            sans_flux.trim_end_matches(['.', ' '])
        } else {
            entier.as_str()
        };
        if !["", "/", "\\"].contains(&nom) {
            parties.push_str(nom);
            parties.push('/');
        }
    }
    parties
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn ce_qui_se_lance_tout_seul_est_reconnu_et_un_travail_ordinaire_non() {
        for lance in [
            "projet/.git/hooks/pre-commit",
            "projet/.git/config",
            "projet/sous/.git",
            "projet/.GIT/config",
            "projet/.husky/pre-commit",
            "projet/.vscode/tasks.json",
            "projet/.idea/watcherTasks.xml",
            "projet/.claude/settings.json",
            "maison/.bashrc",
            "maison/.config/git/config",
            "maison/.ssh/config",
            "maison/Documents/WindowsPowerShell/Microsoft.PowerShell_profile.ps1",
            "maison/AppData/Roaming/Microsoft/Windows/Start Menu/Programs/Startup/a.bat",
            "maison/Documents/WindowsPowerShell/Microsoft.VSCode_profile.ps1",
            "maison/Documents/PowerShell/Modules/a/a.psm1",
            "maison/.bash_aliases",
            "maison/.config/systemd/user/a.service",
            "maison/AppData/Roaming/Code/User/settings.json",
            "maison/AppData/Local/Packages/Microsoft.WindowsTerminal_8wekyb3d8bbwe/LocalState/settings.json",
            "maison/AppData/Roaming/npm/npm.cmd",
            "maison/.local/bin/a",
            "projet/.cursor/hooks.json",
            "projet/.gemini/settings.json",
            "projet/.codex/config.toml",
            "projet/.claude/hooks/a.py",
        ] {
            assert!(se_lance(Path::new(lance), None), "{lance}");
        }
        for ordinaire in [
            "projet/.gitignore",
            "projet/.gitattributes",
            "projet/.github/workflows/essais.yml",
            "projet/git/config",
            "projet/package.json",
            "projet/.pre-commit-config.yaml",
            "projet/.claude/skills/a.md",
            "projet/Startup/a.cs",
            "projet/src/profile.ps1",
            "projet/.config/autre.json",
            "projet/.cursor/rules/a.mdc",
            "projet/PowerShell/Modules/a.psm1",
            "projet/npm/a.cmd",
            "projet/code/user/settings.json",
            "maison/Documents/lettre.md",
        ] {
            assert!(!se_lance(Path::new(ordinaire), None), "{ordinaire}");
        }
        if cfg!(windows) {
            for detourne in [
                r"C:\p\.git.\config",
                r"C:\p\.git \config",
                r"C:\p\.git::$INDEX_ALLOCATION\config",
            ] {
                assert!(se_lance(Path::new(detourne), None), "{detourne}");
            }
        }
    }

    #[test]
    fn le_workspace_choisi_ne_compte_pas_ce_qu_il_contient_si() {
        let se_lance = |chemin: &str, racine: &str| se_lance(Path::new(chemin), Some(Path::new(racine)));
        assert!(!se_lance("m/.vscode/extensions/moi/a.js", "m/.vscode/extensions/moi"));
        assert!(se_lance(
            "m/.vscode/extensions/moi/.git/config",
            "m/.vscode/extensions/moi"
        ));
        assert!(se_lance("m/.config/git/config", "m/.config"));
        // Hors du Workspace, tout le chemin compte.
        assert!(se_lance("m/.vscode/tasks.json", "autre"));
    }
}
