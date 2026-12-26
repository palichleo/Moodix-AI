//! La couleur de la salle : la barre et le cadre ont exactement la couleur du fond de la page, le `--room-bg` de la
//! salle choisie (public/axolithe.css). Au démarrage, celle de la salle enregistrée (les préférences, dans la base des
//! données) ; puis celle que la page dit (son titre). Salle inconnue : la Salle.

use std::path::Path;

use rusqlite::{Connection, OpenFlags};
use serde_json::Value;
use tauri::window::Color;

/// Le `--room-bg` de chaque salle de public/axolithe.css (un essai le vérifie).
pub const SALLES: [(&str, Color); 6] = [
    ("salle", Color(0x0b, 0x0b, 0x0a, 255)),
    ("ecran", Color(0x16, 0x15, 0x1a, 255)),
    ("nuit", Color(0x0a, 0x0d, 0x14, 255)),
    ("velours", Color(0x13, 0x0b, 0x10, 255)),
    ("tirage", Color(0x0f, 0x0d, 0x0b, 255)),
    ("lavande", Color(0x11, 0x0f, 0x18, 255)),
];

/// « #rrggbb », comme la page et les feuilles de style l'écrivent.
pub fn en_css(couleur: Color) -> String {
    format!("#{:02x}{:02x}{:02x}", couleur.0, couleur.1, couleur.2)
}

/// Une couleur dite par la page : « #rrggbb » seulement.
pub fn lire_css(texte: &str) -> Option<Color> {
    let hexa = texte
        .strip_prefix('#')
        .filter(|hexa| hexa.len() == 6 && hexa.is_ascii())?;
    let part = |ou: usize| u8::from_str_radix(&hexa[ou..ou + 2], 16).ok();
    Some(Color(part(0)?, part(2)?, part(4)?, 255))
}

/// Les préférences enregistrées, lues sans rien écrire (le serveur peut tenir la base : elle est en WAL) ; rien sans
/// base, ou si elle est illisible.
fn preferences(donnees: &Path) -> Option<Value> {
    let base = Connection::open_with_flags(
        axolithe_core::ancien_nom::dans(donnees, "axolithe.sqlite"),
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .ok()?;
    base.busy_timeout(std::time::Duration::from_millis(500)).ok()?;
    let texte: String = base
        .query_row("SELECT json FROM reglages WHERE cle = 'preferences'", [], |ligne| {
            ligne.get(0)
        })
        .ok()?;
    serde_json::from_str(&texte).ok()
}

/// La salle enregistrée (Paramètres › Interface), avant que la page soit là : rien ne change de couleur à son
/// arrivée. Son nom aussi, que la scène pose dans la page dès sa première image.
pub fn salle_enregistree(donnees: &Path) -> (&'static str, Color) {
    let salle = preferences(donnees).and_then(|preferences| preferences["room"]["room"].as_str().map(str::to_string));
    SALLES
        .iter()
        .find(|(nom, _)| Some(*nom) == salle.as_deref())
        .copied()
        .unwrap_or(SALLES[0])
}
