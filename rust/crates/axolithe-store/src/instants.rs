//! Les instants des fiches, écrits comme `toISOString` (« 2026-12-15T11:56:51.123Z », UTC à la milliseconde), et
//! relus de même.

use std::time::{SystemTime, UNIX_EPOCH};

/// Les millisecondes depuis 1970 de maintenant.
pub fn maintenant_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |duree| i64::try_from(duree.as_millis()).unwrap_or(i64::MAX))
}

/// Maintenant, comme `new Date().toISOString()`.
pub fn maintenant() -> String {
    iso(maintenant_ms())
}

/// Le jour (année, mois, jour) d'un nombre de jours depuis 1970 (algorithme de H. Hinnant).
fn civil(jours: i64) -> (i64, i64, i64) {
    let z = jours + 719_468;
    let ere = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let jour = doy - (153 * mp + 2) / 5 + 1;
    let mois = if mp < 10 { mp + 3 } else { mp - 9 };
    let annee = yoe + ere * 400 + i64::from(mois <= 2);
    (annee, mois, jour)
}

/// Le nombre de jours depuis 1970 d'un jour.
fn jours_de(annee: i64, mois: i64, jour: i64) -> i64 {
    let annee = if mois <= 2 { annee - 1 } else { annee };
    let ere = annee.div_euclid(400);
    let yoe = annee.rem_euclid(400);
    let mp = if mois > 2 { mois - 3 } else { mois + 9 };
    let doy = (153 * mp + 2) / 5 + jour - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    ere * 146_097 + doe - 719_468
}

/// Un instant en millisecondes, écrit comme `toISOString`.
pub fn iso(ms: i64) -> String {
    let jours = ms.div_euclid(86_400_000);
    let reste = ms.rem_euclid(86_400_000);
    let (annee, mois, jour) = civil(jours);
    format!(
        "{annee:04}-{mois:02}-{jour:02}T{:02}:{:02}:{:02}.{:03}Z",
        reste / 3_600_000,
        reste / 60_000 % 60,
        reste / 1000 % 60,
        reste % 1000
    )
}

fn chiffres(texte: &str) -> Option<i64> {
    (!texte.is_empty() && texte.bytes().all(|octet| octet.is_ascii_digit()))
        .then(|| texte.parse().ok())
        .flatten()
}

/// Les millisecondes d'un instant écrit en ISO 8601 (« 2026-11-20 », « 2026-11-20T03:00 », « …:00.000Z »,
/// « …+01:00 ») ; rien pour un autre texte. `Date.parse` lisait aussi d'autres formes qu'Axolithe n'écrit jamais.
pub fn ms(texte: &str) -> Option<i64> {
    let (date, heure) = match texte.split_once('T') {
        Some((date, heure)) => (date, Some(heure)),
        None => (texte, None),
    };
    let mut parties = date.split('-');
    let (annee, mois, jour) = (parties.next()?, parties.next()?, parties.next()?);
    if parties.next().is_some() || annee.len() != 4 || mois.len() != 2 || jour.len() != 2 {
        return None;
    }
    let (annee, mois, jour) = (chiffres(annee)?, chiffres(mois)?, chiffres(jour)?);
    if !(1..=12).contains(&mois) || !(1..=31).contains(&jour) {
        return None;
    }
    let mut total = jours_de(annee, mois, jour) * 86_400_000;
    let Some(heure) = heure else {
        return Some(total);
    };
    let (heure, decalage) = if let Some(sans) = heure.strip_suffix('Z') {
        (sans, 0)
    } else if let Some(rang) = heure.rfind(['+', '-']) {
        let (sans, zone) = heure.split_at(rang);
        let (signe, zone) = zone.split_at(1);
        let (h, m) = zone.split_once(':')?;
        if h.len() != 2 || m.len() != 2 {
            return None;
        }
        let minutes = chiffres(h)? * 60 + chiffres(m)?;
        (sans, if signe == "+" { -minutes } else { minutes } * 60_000)
    } else {
        (heure, 0)
    };
    let (secondes_entieres, fraction) = match heure.split_once('.') {
        Some((avant, fraction)) => (avant, Some(fraction)),
        None => (heure, None),
    };
    let mut morceaux = secondes_entieres.split(':');
    let h = chiffres(morceaux.next()?)?;
    let m = chiffres(morceaux.next()?)?;
    let s = morceaux.next().map_or(Some(0), chiffres)?;
    if morceaux.next().is_some() || h > 24 || m > 59 || s > 59 {
        return None;
    }
    let milliemes = match fraction {
        Some(fraction) if !fraction.is_empty() && fraction.bytes().all(|octet| octet.is_ascii_digit()) => {
            let trois: String = fraction.chars().chain("00".chars()).take(3).collect();
            trois.parse::<i64>().ok()?
        }
        Some(_) => return None,
        None => 0,
    };
    total += h * 3_600_000 + m * 60_000 + s * 1000 + milliemes + decalage;
    Some(total)
}

/// Un instant que la fiche peut garder (`date` de lib/montages.mjs) : un texte de 40 caractères au plus, lisible.
pub fn date_gardee(valeur: Option<&serde_json::Value>) -> Option<String> {
    let texte = valeur?.as_str()?;
    (crate::js::longueur(texte) <= 40 && ms(texte).is_some()).then(|| texte.to_string())
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn un_instant_s_ecrit_et_se_relit_comme_toisostring() {
        assert_eq!(iso(0), "1970-01-01T00:00:00.000Z");
        let ms_reel = 1_797_335_811_123;
        let texte = iso(ms_reel);
        assert_eq!(texte, "2026-12-15T11:56:51.123Z");
        assert_eq!(ms(&texte), Some(ms_reel));
        assert_eq!(
            ms("2026-12-15"),
            Some(ms_reel - (11 * 3600 + 56 * 60 + 51) * 1000 - 123)
        );
        assert_eq!(ms("2026-12-15T12:56:51.123+01:00"), Some(ms_reel));
        assert_eq!(ms("2024-02-29T00:00:00Z"), Some(1_709_164_800_000));
        assert_eq!(ms("pas une date"), None);
        assert_eq!(ms("2026-13-01"), None);
    }
}
