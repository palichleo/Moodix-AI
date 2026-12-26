//! Les réponses : du JSON comme l'ancien serveur l'écrivait (`application/json; charset=utf-8`), et les erreurs
//! dites par leur code et leur phrase.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock, PoisonError};
use std::time::{Duration, Instant};

use axolithe_core::{Code, Probleme};
use axum::body::Body;
use axum::http::{HeaderValue, Method, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde::Serialize;

pub const TYPE_JSON: &str = "application/json; charset=utf-8";

/// `valeur` en JSON, avec le statut `statut`.
pub fn json(statut: StatusCode, valeur: &impl Serialize) -> Response {
    match serde_json::to_vec(valeur) {
        Ok(octets) => {
            let mut reponse = Response::new(Body::from(octets));
            *reponse.status_mut() = statut;
            reponse
                .headers_mut()
                .insert(header::CONTENT_TYPE, HeaderValue::from_static(TYPE_JSON));
            reponse
        }
        Err(erreur) => Erreur(Probleme::interne(erreur)).into_response(),
    }
}

/// Une erreur dite à la page. Le détail d'une erreur inattendue va au journal, jamais dans la réponse.
#[derive(Debug)]
pub struct Erreur(pub Probleme);

impl From<Probleme> for Erreur {
    fn from(probleme: Probleme) -> Self {
        Erreur(probleme)
    }
}

impl IntoResponse for Erreur {
    fn into_response(self) -> Response {
        let probleme = self.0;
        if probleme.statut >= 500 {
            tracing::error!("{probleme}");
        } else if let Some(cause) = probleme.cause_journal() {
            tracing::debug!("{} : {cause}", probleme.code.cle());
        }
        let statut = StatusCode::from_u16(probleme.statut).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        let mut reponse = json(statut, &probleme.corps());
        reponse.extensions_mut().insert(ErreurDite {
            cle: probleme.code.cle(),
            statut: probleme.statut,
            occupe: probleme.drapeaux.occupe,
        });
        reponse
    }
}

pub type Resultat<T = Response> = Result<T, Erreur>;

/// Ce qu'une erreur dite à la page laisse sur sa réponse : le serveur, qui connaît la route, la note au journal
/// (`noter_l_erreur_dite`). Ni sa phrase (elle peut citer un nom donné par l'utilisateur) ni la question de l'adresse
/// (la clé des médias y est) : son code, son statut, la méthode et le chemin.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ErreurDite {
    pub cle: &'static str,
    pub statut: u16,
    /// Occupé : la page redemande d'elle-même.
    pub occupe: bool,
}

/// Une même erreur sur une même route n'est notée qu'une fois pendant ce temps : la page en redemande certaines en
/// boucle.
const MEME_ERREUR: Duration = Duration::from_secs(60);
/// Au-delà, les erreurs déjà vues sont oubliées (une route par conversation ou par prise peut en faire beaucoup).
const ERREURS_GARDEES: usize = 512;

/// Les erreurs déjà notées, et quand.
#[derive(Default)]
pub struct ErreursNotees {
    vues: Mutex<HashMap<(&'static str, String), Instant>>,
}

impl ErreursNotees {
    /// À noter : une erreur de moins de 500 (au-delà, `into_response` l'a déjà notée en erreur), sauf ce qui revient
    /// sans rien apprendre (l'accès refusé d'une page restée ouverte pendant un redémarrage, une demande refusée
    /// pendant un travail que la page redemande, le contrôle déjà tenu qu'une fenêtre redemande), et pas deux fois
    /// la même sur la même route en une minute.
    pub fn a_noter(&self, dite: ErreurDite, chemin: &str, maintenant: Instant) -> bool {
        if dite.statut >= 500 || dite.statut == 401 || dite.occupe || dite.cle == Code::DejaControlee.cle() {
            return false;
        }
        let mut vues = self.vues.lock().unwrap_or_else(PoisonError::into_inner);
        let cle = (dite.cle, chemin.to_string());
        if vues
            .get(&cle)
            .is_some_and(|quand| maintenant.saturating_duration_since(*quand) < MEME_ERREUR)
        {
            return false;
        }
        if vues.len() >= ERREURS_GARDEES {
            vues.retain(|_, quand| maintenant.saturating_duration_since(*quand) < MEME_ERREUR);
            if vues.len() >= ERREURS_GARDEES {
                vues.clear();
            }
        }
        vues.insert(cle, maintenant);
        true
    }
}

/// Note au journal, en `info`, l'erreur que `reponse` dit à la page (`ErreurDite`), s'il y a lieu (`a_noter`).
pub fn noter_l_erreur_dite(methode: &Method, chemin: &str, reponse: &Response) {
    static NOTEES: OnceLock<ErreursNotees> = OnceLock::new();
    let Some(dite) = reponse.extensions().get::<ErreurDite>().copied() else {
        return;
    };
    if NOTEES
        .get_or_init(ErreursNotees::default)
        .a_noter(dite, chemin, Instant::now())
    {
        tracing::info!(
            "erreur dite à la page : {} ({}) pour {methode} {chemin}",
            dite.cle,
            dite.statut
        );
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    fn dite(code: Code) -> ErreurDite {
        let probleme = Probleme::new(code);
        ErreurDite {
            cle: probleme.code.cle(),
            statut: probleme.statut,
            occupe: probleme.drapeaux.occupe,
        }
    }

    #[test]
    fn une_erreur_dite_a_la_page_est_notee_une_fois_par_minute_sauf_ce_qui_revient_en_boucle() {
        let notees = ErreursNotees::default();
        let debut = Instant::now();
        let refus = dite(Code::RelanceOccupee);
        assert!(notees.a_noter(refus, "/api/relaunch", debut));
        // La même, sur la même route : pas avant une minute ; sur une autre route, si.
        assert!(!notees.a_noter(refus, "/api/relaunch", debut + Duration::from_secs(5)));
        assert!(notees.a_noter(refus, "/api/autre", debut + Duration::from_secs(5)));
        assert!(notees.a_noter(refus, "/api/relaunch", debut + Duration::from_secs(61)));
        // Jamais : l'accès refusé après un redémarrage, le contrôle déjà tenu, ce que la page redemande d'elle-même,
        // ni ce qui a déjà été noté en erreur.
        assert!(!notees.a_noter(dite(Code::AccesRefuseRecharger), "/api/status", debut));
        assert!(!notees.a_noter(dite(Code::DejaControlee), "/api/lifecycle", debut));
        let occupee = ErreurDite {
            occupe: true,
            ..dite(Code::MiseAJourOccupe)
        };
        assert!(!notees.a_noter(occupee, "/api/updates/install", debut));
        assert!(!notees.a_noter(dite(Code::DemarrageNonConfirme), "/api/x", debut));
    }

    #[test]
    fn la_reponse_d_une_erreur_porte_ce_qu_il_faut_noter() {
        let reponse = Erreur(Probleme::new(Code::RelanceOccupee)).into_response();
        let portee = reponse.extensions().get::<ErreurDite>().copied().unwrap();
        assert_eq!(portee, dite(Code::RelanceOccupee));
        assert!(json(StatusCode::OK, &1).extensions().get::<ErreurDite>().is_none());
    }
}
