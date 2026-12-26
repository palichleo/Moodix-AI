//! Axolithe, les médias : ce qui se lit et s'écrit des fichiers des prises (étape 7).
//!
//! - `fiche` : les réglages d'une création écrits dans son fichier (PNG, MP4, WAV, GLB), jamais un chemin local.
//! - `ondes` : l'onde d'un son pour sa vignette.
//! - `ffmpeg` : le programme FFmpeg, trouvé ou téléchargé, lancé lié à Axolithe ; `sonde` : ce que dit un fichier.
//! - `film` : l'onde et la bande d'images d'une prise ; `image_fixe` : la première ou la dernière image d'une vidéo.
//! - `copie`, `planche` : ce que le modèle de chat regarde (une copie réduite, plusieurs prises ou une vidéo en une image).
//! - `sons` : les sons apportés de l'ordinateur pour les bobines.
//! - `zip` : plusieurs prises téléchargées en une archive.
//! - `assemblage` : un film assemblé de prises (ce que faisait runner/video/montage.py).
//! - `bobine` : une bobine lue, son assemblage, ses fichiers gardés d'eux-mêmes et « Un fichier par prise ».
//!
//! Les médias restent des fichiers ordinaires. Dépend d'`axolithe-core`, `axolithe-machine` et `axolithe-net` ; jamais
//! du store : les bobines et les prises arrivent ici par des types à cette crate.

pub mod assemblage;
pub mod bobine;
pub mod copie;
pub mod ffmpeg;
pub mod fiche;
pub mod film;
pub mod image_fixe;
pub mod ondes;
pub mod planche;
pub mod sonde;
pub mod sons;
pub mod zip;

#[cfg(test)]
mod essais_communs;

/// L'instant présent en ISO 8601 UTC, à la milliseconde (`new Date().toISOString()`).
pub fn maintenant_iso() -> String {
    let depuis = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default();
    iso(depuis.as_millis() as i64)
}

/// Des millisecondes depuis 1970 en ISO 8601 UTC (« 2026-12-15T13:52:00.000Z »).
pub fn iso(ms: i64) -> String {
    let (jours, reste) = (ms.div_euclid(86_400_000), ms.rem_euclid(86_400_000));
    // Le jour civil d'un nombre de jours depuis 1970 (H. Hinnant, « days_from_civil » à l'envers).
    let z = jours + 719_468;
    let ere = z.div_euclid(146_097);
    let jour_ere = z.rem_euclid(146_097);
    let annee_ere = (jour_ere - jour_ere / 1460 + jour_ere / 36_524 - jour_ere / 146_096) / 365;
    let jour_annee = jour_ere - (365 * annee_ere + annee_ere / 4 - annee_ere / 100);
    let mp = (5 * jour_annee + 2) / 153;
    let jour = jour_annee - (153 * mp + 2) / 5 + 1;
    let mois = if mp < 10 { mp + 3 } else { mp - 9 };
    let annee = annee_ere + ere * 400 + i64::from(mois <= 2);
    format!(
        "{annee:04}-{mois:02}-{jour:02}T{:02}:{:02}:{:02}.{:03}Z",
        reste / 3_600_000,
        reste / 60_000 % 60,
        reste / 1000 % 60,
        reste % 1000
    )
}

#[cfg(test)]
mod essais {
    #[test]
    fn une_date_comme_javascript_l_ecrit() {
        assert_eq!(super::iso(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(super::iso(1_797_337_931_123), "2026-12-15T12:32:11.123Z");
        assert_eq!(super::iso(951_782_400_000), "2000-02-29T00:00:00.000Z");
    }
}
