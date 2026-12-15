//! Mac : `Moodix.app` est un dossier ordinaire que le système lit grâce à `Contents/Info.plist`. Écrit, jamais
//! essayé (aucun Mac disponible) ; sans signature d'Apple, le premier lancement demande un clic droit › Ouvrir.

use moodix_core::Probleme;

use super::APoser;
use crate::disposition::Integration;

fn info_plist(version: &str) -> String {
    let courte = version.split('-').next().unwrap_or(version);
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Moodix</string>
  <key>CFBundleDisplayName</key><string>Moodix</string>
  <key>CFBundleIdentifier</key><string>app.moodix.Moodix</string>
  <key>CFBundleExecutable</key><string>Moodix</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>{courte}</string>
  <key>CFBundleVersion</key><string>{courte}</string>
  <key>CFBundleIconFile</key><string>moodix</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
"#
    )
}

pub fn poser(a_poser: &APoser<'_>, _faite: &mut Integration) -> Result<(), Probleme> {
    // Le plist et l'icône sont dans Moodix.app : ils partent avec lui, rien à noter.
    let contenu = a_poser.emplacements.programme.join("Contents");
    std::fs::create_dir_all(&contenu).map_err(crate::paquet::ecriture)?;
    moodix_core::fichiers::ecrire_entier(&contenu.join("Info.plist"), info_plist(a_poser.version).as_bytes())
        .map_err(crate::paquet::ecriture)?;
    let icone = a_poser
        .disposition
        .version(a_poser.version)
        .join("outils")
        .join("moodix.icns");
    if icone.is_file() {
        let place = contenu.join("Resources").join("moodix.icns");
        std::fs::copy(&icone, &place).map_err(crate::paquet::ecriture)?;
    }
    Ok(())
}
