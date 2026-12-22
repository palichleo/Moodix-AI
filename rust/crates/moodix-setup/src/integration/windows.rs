//! Windows : les raccourcis (faits par le shell de Windows, WScript.Shell, les chemins passés par l'environnement,
//! jamais écrits dans la commande), l'entrée de « Applications installées » sous HKEY_CURRENT_USER, WebView2.

use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::Command;

use moodix_core::{Code, Probleme};
use winreg::RegKey;
use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ};

use super::{APoser, Fenetre};
use crate::disposition::Integration;

/// Le dossier et le programme que vise un raccourci `.lnk` ; rien s'il ne se lit pas.
pub fn vise(place: &Path) -> Option<std::path::PathBuf> {
    const LIRE: &str = "[Console]::OutputEncoding = [Text.Encoding]::UTF8; \
[Console]::Write((New-Object -ComObject WScript.Shell).CreateShortcut($env:MOODIX_LNK).TargetPath)";
    if !place.is_file() {
        return None;
    }
    let sortie = Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            LIRE,
        ])
        .env("MOODIX_LNK", place)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    let vise = String::from_utf8(sortie.stdout).ok()?;
    let vise = vise.trim();
    (sortie.status.success() && !vise.is_empty()).then(|| vise.into())
}

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const RACCOURCI: &str = "$l = (New-Object -ComObject WScript.Shell).CreateShortcut($env:MOODIX_LNK); \
$l.TargetPath = $env:MOODIX_CIBLE; $l.WorkingDirectory = $env:MOODIX_DOSSIER; \
$l.IconLocation = $env:MOODIX_CIBLE + ',0'; $l.Description = 'Moodix'; $l.Save(); \
if (Test-Path -LiteralPath $env:MOODIX_LNK) { exit 0 } else { exit 1 }";

/// Un raccourci `.lnk` à `place`, vers `cible`.
fn raccourci(place: &Path, cible: &Path) -> Result<(), Probleme> {
    if let Some(dossier) = place.parent() {
        std::fs::create_dir_all(dossier).map_err(crate::paquet::ecriture)?;
    }
    let dossier = cible.parent().unwrap_or(cible);
    let sortie = Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            RACCOURCI,
        ])
        .env("MOODIX_LNK", place)
        .env("MOODIX_CIBLE", cible)
        .env("MOODIX_DOSSIER", dossier)
        // Sans elle, une fenêtre de terminal passe devant l'installeur.
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|erreur| Probleme::new(Code::RaccourciEchoue).avec("raison", &erreur))?;
    if !sortie.status.success() {
        let raison = String::from_utf8_lossy(&sortie.stderr).trim().to_string();
        return Err(Probleme::new(Code::RaccourciEchoue).avec("raison", raison));
    }
    Ok(())
}

/// Un raccourci refusé (un antivirus, PowerShell interdit par l'entreprise) n'empêche pas Moodix de s'installer : l'écran
/// de fin le dit, et « Réparer » le repose.
pub fn poser(a_poser: &APoser<'_>, faite: &mut Integration) -> Result<(), Probleme> {
    let cible = a_poser.disposition.lanceur();
    let essayer = |dossier: &Path| {
        let place = dossier.join("Moodix.lnk");
        match raccourci(&place, &cible) {
            Ok(()) => Some(place),
            Err(probleme) => {
                tracing::warn!("{} : {probleme}", place.display());
                None
            }
        }
    };
    if let Some(menu) = &a_poser.emplacements.menu {
        faite.menu = essayer(menu).or_else(|| faite.menu.take());
    }
    if a_poser.bureau
        && let Some(bureau) = &a_poser.emplacements.bureau
    {
        faite.bureau = essayer(bureau).or_else(|| faite.bureau.take());
    }
    if let Some(cle) = &a_poser.emplacements.registre {
        // La clé est notée avant d'être écrite : une écriture coupée est retirée avec le reste.
        faite.registre = Some(cle.clone());
        ecrire_cle(cle, a_poser).map_err(|erreur| Probleme::new(Code::InstallationEcriture).avec("raison", &erreur))?;
    }
    Ok(())
}

fn ecrire_cle(cle: &str, a_poser: &APoser<'_>) -> std::io::Result<()> {
    let (entree, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(cle)?;
    let lanceur = a_poser.disposition.lanceur();
    let installeur = a_poser.disposition.installeur();
    let entre_guillemets = |chemin: &Path| format!("\"{}\"", chemin.display());
    entree.set_value("DisplayName", &"Moodix")?;
    entree.set_value("DisplayVersion", &a_poser.version)?;
    entree.set_value("Publisher", &"Moodix")?;
    entree.set_value("InstallLocation", &a_poser.emplacements.programme.display().to_string())?;
    entree.set_value("DisplayIcon", &format!("{},0", lanceur.display()))?;
    entree.set_value(
        "UninstallString",
        &format!("{} --desinstaller", entre_guillemets(&installeur)),
    )?;
    entree.set_value("ModifyPath", &format!("{} --entretien", entre_guillemets(&installeur)))?;
    entree.set_value("NoRepair", &1u32)?;
    let ko = u32::try_from(a_poser.taille / 1024).unwrap_or(u32::MAX);
    entree.set_value("EstimatedSize", &ko)?;
    Ok(())
}

pub fn retirer_cle(cle: &str) -> std::io::Result<()> {
    let utilisateur = RegKey::predef(HKEY_CURRENT_USER);
    let sans_absente = |resultat: std::io::Result<()>| match resultat {
        Ok(()) => Ok(()),
        Err(erreur) if erreur.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(erreur) => Err(erreur),
    };
    sans_absente(utilisateur.delete_subkey_all(cle))?;
    // Une clé d'essai part avec ses parents à elle (jamais ceux de « Applications installées ») : la racine d'essai
    // entière, puis `Moodix-Essais` s'il ne tient plus rien.
    if let Some(reste) = cle.strip_prefix(ESSAIS)
        && let Some(propre) = reste.split('\\').next().filter(|p| !p.is_empty())
    {
        sans_absente(utilisateur.delete_subkey_all(format!("{ESSAIS}{propre}")))?;
        let vide = utilisateur
            .open_subkey_with_flags(ESSAIS.trim_end_matches('\\'), KEY_READ)
            .is_ok_and(|k| k.enum_keys().next().is_none());
        if vide {
            sans_absente(utilisateur.delete_subkey(ESSAIS.trim_end_matches('\\')))?;
        }
    }
    Ok(())
}

/// Le parent des clés d'essai (`Emplacements::rediriger`).
const ESSAIS: &str = r"Software\Moodix-Essais\";

/// La version écrite sous une clé, `None` si elle manque.
pub fn lire_valeur(racine: &RegKey, cle: &str, nom: &str) -> Option<String> {
    racine
        .open_subkey_with_flags(cle, KEY_READ)
        .ok()?
        .get_value::<String, _>(nom)
        .ok()
}

/// WebView2 : la version que son programme de mise à jour a notée (pour la machine ou pour l'utilisateur).
pub fn webview2() -> Fenetre {
    const CLIENT: &str = r"Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
    let machine = RegKey::predef(HKEY_LOCAL_MACHINE);
    let utilisateur = RegKey::predef(HKEY_CURRENT_USER);
    let version = [
        (&machine, format!(r"SOFTWARE\WOW6432Node\{CLIENT}")),
        (&machine, format!(r"SOFTWARE\{CLIENT}")),
        (&utilisateur, format!(r"Software\{CLIENT}")),
    ]
    .into_iter()
    .find_map(|(racine, cle)| lire_valeur(racine, &cle, "pv").filter(|v| !v.is_empty() && v != "0.0.0.0"));
    Fenetre {
        nom: "WebView2",
        presente: version.is_some(),
        version,
        commande: None,
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn une_cle_d_essai_s_ecrit_et_se_retire() {
        let cle = format!(
            r"Software\Moodix-Essais\unitaire-{}\Uninstall\Moodix",
            std::process::id()
        );
        let ici = tempfile::tempdir().unwrap();
        let emplacements = crate::emplacements::Emplacements::rediriger(ici.path());
        let disposition = crate::disposition::Disposition::depuis_dossier(&emplacements.programme);
        let a_poser = APoser {
            emplacements: &emplacements,
            disposition: &disposition,
            version: "0.7.0",
            bureau: false,
            taille: 10 << 20,
        };
        ecrire_cle(&cle, &a_poser).unwrap();
        let racine = RegKey::predef(HKEY_CURRENT_USER);
        assert_eq!(lire_valeur(&racine, &cle, "DisplayVersion").as_deref(), Some("0.7.0"));
        retirer_cle(&cle).unwrap();
        assert_eq!(lire_valeur(&racine, &cle, "DisplayName"), None);
        // Retirer une clé absente n'est pas une erreur.
        retirer_cle(&cle).unwrap();
    }
}
