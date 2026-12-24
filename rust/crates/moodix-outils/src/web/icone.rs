//! L'icône d'un site lu par l'agent, pour son bloc à l'écran (jamais pour le modèle) : cherchée une fois par site
//! après la lecture d'une de ses pages, par le même client du web (jamais cet ordinateur ni la maison), petite
//! (64 Kio), seulement une vraie image (PNG, JPEG, GIF, WebP, ICO ; jamais SVG), gardée dans le dossier des icônes et
//! servie par le serveur de Moodix : la page de Moodix ne joint jamais un site elle-même.
//!
//! L'icône que la page annonce n'est prise que sur son site (ou un de ses sous-domaines) : une page ne fait pas
//! joindre à Moodix un autre site de son choix. Sinon, `/favicon.ico` du site.

use std::path::{Path, PathBuf};
use std::time::Duration;

use moodix_core::Annulation;
use moodix_net::toile::{self, Toile};
use url::Url;

/// Le dossier des icônes, à côté de celui des sorties gardées (`tmp/agent` → `tmp/icones`).
pub const DOSSIER: &str = "icones";
/// La plus grande icône gardée.
pub const MAX_OCTETS: usize = 64 * 1024;
/// Le temps laissé à une icône.
const DELAI: Duration = Duration::from_secs(4);

/// Le site d'une adresse : son hôte en minuscules, sans `www.` ni point final ; l'adresse elle-même si elle n'en a
/// pas.
pub fn site(adresse: &str) -> String {
    Url::parse(adresse.trim())
        .ok()
        .and_then(|url| url.host_str().map(str::to_ascii_lowercase))
        .map(|hote| hote.trim_end_matches('.').trim_start_matches("www.").to_string())
        .unwrap_or_else(|| adresse.trim().to_string())
}

/// Un site dont le nom peut servir de nom de fichier : lettres, chiffres, points, tirets ; sans `..`.
pub fn site_valide(site: &str) -> bool {
    !site.is_empty()
        && site.len() <= 253
        && !site.contains("..")
        && !site.starts_with('.')
        && site
            .bytes()
            .all(|o| o.is_ascii_lowercase() || o.is_ascii_digit() || o == b'.' || o == b'-')
}

/// Le fichier de l'icône de `site` dans `dossier` ; rien pour un site au nom inutilisable.
pub fn fichier(dossier: &Path, site: &str) -> Option<PathBuf> {
    site_valide(site).then(|| dossier.join(site))
}

/// Le type d'une icône d'après ses premiers octets ; rien si ce n'est pas une image permise.
pub fn type_d_icone(octets: &[u8]) -> Option<&'static str> {
    if octets.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if octets.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if octets.starts_with(b"GIF87a") || octets.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if octets.starts_with(b"RIFF") && octets.get(8..12) == Some(b"WEBP") {
        Some("image/webp")
    } else if octets.starts_with(&[0, 0, 1, 0]) {
        Some("image/x-icon")
    } else {
        None
    }
}

/// `hote` est-il `site` ou un de ses sous-domaines, ou l'inverse ?
fn meme_site(hote: &str, site: &str) -> bool {
    let hote = hote.trim_start_matches("www.");
    hote == site || hote.ends_with(&format!(".{site}")) || (hote.contains('.') && site.ends_with(&format!(".{hote}")))
}

/// L'adresse de l'icône à chercher pour la page `page` : celle qu'elle annonce si elle est sur son site, sinon
/// `/favicon.ico`.
pub fn adresse(page: &Url, annoncee: Option<&Url>) -> Option<Url> {
    let site = site(page.as_str());
    annoncee
        .filter(|icone| {
            icone
                .host_str()
                .is_some_and(|hote| meme_site(&hote.to_ascii_lowercase(), &site))
        })
        .cloned()
        .or_else(|| page.join("/favicon.ico").ok())
}

/// Cherche et garde l'icône du site de `page` si elle ne l'est pas déjà (ni dite absente). Rien ne remonte : sans
/// icône, le bloc montre l'initiale du site.
pub async fn garder(toile: &Toile, dossier: &Path, page: &Url, annoncee: Option<&Url>, annulation: &Annulation) {
    let Some(chemin) = fichier(dossier, &site(page.as_str())) else {
        return;
    };
    let absente = dossier.join(format!("{}.absente", site(page.as_str())));
    if chemin.exists() || absente.exists() {
        return;
    }
    let Some(adresse) = adresse(page, annoncee) else {
        return;
    };
    let lue = toile
        .charger(
            &toile::Demande {
                adresse: adresse.as_str(),
                accept: "image/avif,image/webp,image/png,image/x-icon,image/*;q=0.8",
                delai: DELAI,
                max_octets: MAX_OCTETS,
            },
            annulation,
        )
        .await
        .ok()
        .filter(|reponse| reponse.type_contenu != "image/svg+xml" && type_d_icone(&reponse.corps).is_some());
    // (Arrêtée par l'utilisateur, la recherche ne dit rien du site.)
    if (lue.is_none() && annulation.est_annulee()) || std::fs::create_dir_all(dossier).is_err() {
        return;
    }
    let _ = match lue {
        Some(reponse) => {
            let partie = dossier.join(format!("{}.partie", site(page.as_str())));
            std::fs::write(&partie, &reponse.corps).and_then(|()| std::fs::rename(&partie, &chemin))
        }
        None => std::fs::write(&absente, b""),
    };
}

#[cfg(test)]
mod essais;
