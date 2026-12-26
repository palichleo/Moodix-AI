//! Ce qui devine les mots suivants : la tête MTP du modèle, ou le fichier DFLASH posé à côté de lui. Ce que son moteur sait en
//! faire, les arguments qu'il reçoit, et la place que cela prend. Quand s'en servir : `devine.rs`.

use std::path::Path;

use axolithe_core::Code;
use axolithe_models::gguf::{Disposition, dflash, mtp};
use serde_json::json;

use super::places;
use super::sonde::Aide;

/// Les mots devinés d'un coup : plus, et les essais ratés coûtent plus que les bons ne rapportent (mesuré le 21/12).
const MOTS_DEVINES: &str = "2";
/// Avec un fichier DFLASH, et comment ils sont tirés : le plus rapide mesuré le 24/12 (conversation, code, long document).
const MOTS_DFLASH: &str = "7";
const TIRAGE_DFLASH: &str = "probabilistic";

pub(super) struct Devineur {
    /// Ce que llama-server reçoit pour s'en servir.
    pub args: Vec<String>,
    /// Ce qu'il prend en plus du modèle, en octets, puis pour chaque place de plus.
    prise: f64,
    par_place: f64,
    /// Un fichier DFLASH : sa clé dans les constats, avec ce moteur, quels que soient les réglages.
    pub dflash: Option<String>,
}

impl Devineur {
    /// Ce qu'il prend en plus du modèle, avec tant de places.
    pub fn prise(&self, places: u16) -> f64 {
        self.prise + self.par_place * f64::from(places - 1)
    }
}

/// Le fichier DFLASH posé à côté de ce modèle, entier, prêt à deviner ses mots à ce contexte.
pub(super) fn avec_dflash(modele: &Path, moteur: &str, contexte: u32) -> Option<Devineur> {
    let fichier = dflash::trouver(modele)?;
    let prise = |places| dflash::octets(&fichier, places::total(contexte, places), places);
    let (prise, a_deux) = (prise(1)?, prise(2)?);
    let octets = std::fs::metadata(&fichier).ok()?.len();
    let fichier = fichier.to_string_lossy().into_owned();
    Some(Devineur {
        dflash: Some(json!(["dflash", fichier, octets, moteur]).to_string()),
        args: vec![
            "--spec-type".into(),
            "draft-dflash2".into(),
            "--spec-draft-model".into(),
            fichier,
            "--spec-draft-n-max".into(),
            MOTS_DFLASH.into(),
            "--spec-draft-sampling".into(),
            TIRAGE_DFLASH.into(),
        ],
        prise,
        par_place: a_deux - prise,
    })
}

/// Ce moteur sait-il deviner avec un fichier DFLASH, tel qu'il lui serait demandé ?
pub(super) fn sait_dflash(aide: &Aide) -> bool {
    aide.connait_valeur("--spec-type", "draft-dflash2")
        && aide.connait_valeur("--spec-draft-sampling", TIRAGE_DFLASH)
        && ["--spec-draft-model", "--spec-draft-n-max"]
            .into_iter()
            .all(|option| aide.connait(option))
}

/// La tête MTP du modèle, si son moteur sait s'en servir ; sinon, pourquoi il est lancé sans.
pub(super) fn tete_mtp(
    disposition: Option<&Disposition>,
    aide: Option<&Aide>,
    contexte: u32,
) -> (Option<Devineur>, Option<Code>) {
    let Some(disposition) = disposition.filter(|disposition| mtp::present(disposition)) else {
        return (None, Some(Code::MoteurMtpAbsent));
    };
    let connait = |genre| aide.is_some_and(|aide| aide.connait_valeur("--spec-type", genre));
    if !connait("draft-mtp") {
        return (None, Some(Code::MoteurMtpInconnu));
    }
    // Avec elle, les suites déjà écrites sont reprises : mesuré le 21/12, trois fois plus vite quand il recopie.
    let genre = if connait("ngram-mod") {
        "ngram-mod,draft-mtp"
    } else {
        "draft-mtp"
    };
    let prise = |places| mtp::octets(disposition, places::total(contexte, places));
    let devineur = Devineur {
        args: ["--spec-type", genre, "--spec-draft-n-max", MOTS_DEVINES]
            .map(String::from)
            .to_vec(),
        prise: prise(1),
        par_place: prise(2) - prise(1),
        dflash: None,
    };
    (Some(devineur), None)
}
