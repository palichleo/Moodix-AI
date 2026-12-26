//! Le modèle local (llama.cpp) par le même trait que les modèles distants (`axolithe_distants::Fournisseur`) : la part
//! locale de `request` de lib/chat-model.mjs, `POST /v1/chat/completions` du llama-server prêt, la clé du lancement,
//! le corps dans la forme que son profil demande (`localRequest`). Son flux se lit comme l'ancien serveur le lisait
//! (`readSSE` de public/stream.mjs) : `[DONE]` la fin, une trame `{error}` l'erreur dite, un flux fini sans `[DONE]`
//! interrompu.

use std::sync::Arc;

use futures_util::future::BoxFuture;
use futures_util::{FutureExt, StreamExt};
use serde_json::{Value, json};

use axolithe_core::file::Case;
use axolithe_core::{Annulation, Code, Probleme};
use axolithe_distants::reseau::{LecteurSse, Lu, donnees};
use axolithe_distants::{Compte, Demande, Echec, Flux, Fournisseur, Morceau, Precision, Reponse};
use axolithe_engines::llama::{Adresse, Depart, Moteur, Pour};
use axolithe_models::reglages::Temperature;

/// Ce qu'un refus du moteur dit de son détail, au plus (`.slice(0, 3000)`).
const DETAIL_MAX: usize = 3000;
/// Ce qu'une trame peut peser au plus (`LARGEST`).
const TRAME_MAX: usize = 2 * 1024 * 1024;

pub struct ModeleLocal {
    pub moteur: Arc<Moteur>,
    /// Celle que l'utilisateur lui a choisie.
    pub temperature: Temperature,
    /// L'utilisateur garde ses conversations : ce qu'il écrit peut rester sur le disque.
    pub historique: bool,
}

impl ModeleLocal {
    /// Le corps que le modèle ouvert reçoit, pour répondre comme pour compter.
    fn corps(&self, adresse: &Adresse, charge: &Value) -> Value {
        axolithe_agent::corps::corps_a_l_effort(adresse.architecture, adresse.effort.as_ref(), self.temperature, charge)
    }

    /// Attend que le modèle ait de quoi tenir `corps` où sa conversation est déjà lue : le numéro de la place à lui dire, et ce qui
    /// la lui garde. Une place que le modèle n'a plus (rouvert avec moins) ne se dit pas : il l'attendrait sans fin.
    async fn prendre_sa_place(&self, case: Case, corps: &Value, arret: &Annulation) -> (Option<u16>, Option<Depart>) {
        let places = self.moteur.places();
        let case = match places {
            1 => Case { numero: 0, ..case },
            _ => case,
        };
        if case.numero >= places {
            return (None, None);
        }
        // Les consignes d'Axolithe ne sont que dans ses conversations.
        let consignes = corps.pointer("/messages/0/content").and_then(Value::as_str);
        let siennes = &axolithe_agent::textes::consignes().ligne_locale;
        let pour = Pour {
            conversation: consignes.is_some_and(|consignes| consignes.starts_with(siennes.as_str())),
            historique: self.historique,
        };
        let depart = self.moteur.preparer_la_place(case, corps, pour, arret).await;
        ((places > 1).then_some(case.numero), depart)
    }
}

fn dit(code: Code) -> Echec {
    Echec::dit(Probleme::new(code))
}

impl Fournisseur for ModeleLocal {
    fn attendre<'a>(&'a self, demande: &'a Demande) -> BoxFuture<'a, ()> {
        async move {
            if let Some(adresse) = self.moteur.adresse() {
                let corps = self.corps(&adresse, &demande.corps);
                self.prendre_sa_place(demande.case, &corps, &demande.annulation).await;
            }
        }
        .boxed()
    }

    fn repondre(&self, demande: Demande) -> BoxFuture<'_, Result<Reponse, Echec>> {
        async move {
            let Some(adresse) = self.moteur.adresse() else {
                return Err(dit(Code::BoucleMoteurPasPret));
            };
            let mut corps = self.corps(&adresse, &demande.corps);
            let arret = &demande.annulation;
            let (place, depart) = self.prendre_sa_place(demande.case, &corps, arret).await;
            if arret.est_annulee() {
                return Err(Echec::Arrete);
            }
            if let Some(place) = place {
                corps["id_slot"] = json!(place);
            }
            let en_flux = corps.get("stream") != Some(&Value::Bool(false));
            let client = self.moteur.client()?;
            let envoyer = async |corps: &Value| {
                let envoi = client
                    .post(format!("{}/v1/chat/completions", adresse.base))
                    .header("Content-Type", "application/json")
                    .bearer_auth(&adresse.cle)
                    .body(axolithe_core::json::ecrire(corps))
                    .send();
                tokio::select! {
                    reponse = envoi => reponse.map_err(|erreur| Echec::dit(Probleme::new(Code::BoucleConnexionCoupee).cause(erreur))),
                    () = demande.annulation.annulee() => Err(Echec::Arrete),
                }
            };
            // Ce que l'interface montre va dans le résultat de la création ; un modèle qui n'y lit pas les images refuse
            // la demande aussitôt, et la reçoit telle quelle.
            let reponse = match crate::conduite::regard::dans_le_resultat(&corps) {
                Some(range) => match envoyer(&range).await? {
                    refus if refus.status().is_client_error() || refus.status().is_server_error() => {
                        envoyer(&corps).await?
                    }
                    reponse => reponse,
                },
                None => envoyer(&corps).await?,
            };
            let statut = reponse.status();
            if !statut.is_success() {
                let texte = reponse.text().await.unwrap_or_default();
                return Err(Echec::dit(
                    Probleme::new(Code::MoteurRefuseRequete)
                        .avec("statut", statut.as_u16())
                        .avec("texte", axolithe_store::texte::debut(&texte, DETAIL_MAX)),
                ));
            }
            self.moteur.dire_le_debut_qui_manque();
            if !en_flux {
                let octets = reponse
                    .bytes()
                    .await
                    .map_err(|erreur| Echec::dit(Probleme::new(Code::BoucleConnexionCoupee).cause(erreur)))?;
                let valeur = axolithe_core::json::lire(&octets)
                    .map_err(|erreur| Echec::dit(Probleme::new(Code::BoucleErreurInattendue).cause(erreur)))?;
                return Ok(Reponse::Entiere(valeur));
            }
            Ok(Reponse::Flux(lire_flux(
                LecteurSse::new(reponse, Some(TRAME_MAX)),
                demande.annulation,
                depart,
            )))
        }
        .boxed()
    }

    fn compter<'a>(&'a self, corps: &'a Value) -> BoxFuture<'a, Result<Compte, Echec>> {
        async move {
            let adresse = self.moteur.adresse().ok_or_else(|| dit(Code::BoucleMoteurPasPret))?;
            let client = self.moteur.client()?;
            let charge = self.corps(&adresse, corps);
            let compte = axolithe_engines::contexte::compter(client, &adresse, &charge)
                .await
                .map_err(Echec::dit)?;
            Ok(Compte {
                used: compte.used,
                precision: match compte.precision {
                    axolithe_engines::contexte::Precision::Exacte => Precision::Exact,
                    axolithe_engines::contexte::Precision::Estimee => Precision::Estimated,
                    axolithe_engines::contexte::Precision::TexteSeul => Precision::TextOnly,
                },
            })
        }
        .boxed()
    }
}

/// Ce qu'une trame dit : son JSON, l'erreur qu'elle porte, ou la fin.
pub enum Trame {
    Morceau(Morceau),
    Fin,
    Rien,
}

/// Une trame lue (`readSSE`) : ses lignes `data:` réunies ; `[DONE]` la fin ; `{error}` l'erreur, dite telle quelle.
pub fn lire_trame(bloc: &str) -> Result<Trame, Echec> {
    let lu = donnees(bloc);
    if lu.is_empty() {
        return Ok(Trame::Rien);
    }
    if lu == "[DONE]" {
        return Ok(Trame::Fin);
    }
    let Ok(valeur) = axolithe_core::json::lire(lu.as_bytes()) else {
        return Ok(Trame::Morceau(Morceau::Illisible(lu)));
    };
    if let Some(erreur) = valeur.get("error").filter(|erreur| vrai_js(erreur)) {
        let message = match erreur.as_str() {
            Some(texte) => texte.to_string(),
            None => erreur
                .get("message")
                .and_then(Value::as_str)
                .filter(|texte| !texte.is_empty())
                .map_or_else(|| Probleme::new(Code::BoucleErreurDuMoteur).texte(), str::to_string),
        };
        return Err(Echec::dit(Probleme::new(Code::BoucleDit).avec("message", message)));
    }
    Ok(Trame::Morceau(Morceau::Json(valeur)))
}

/// Ce que JavaScript tient pour vrai dans `if (event.error)`.
fn vrai_js(valeur: &Value) -> bool {
    match valeur {
        Value::Null => false,
        Value::Bool(vrai) => *vrai,
        Value::Number(nombre) => nombre.as_f64().is_some_and(|n| n != 0.0 && !n.is_nan()),
        Value::String(texte) => !texte.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

/// Le flux de llama-server, trame par trame, coupé net par l'arrêt. `depart` : sa part de la réserve, tenue jusqu'à sa fin.
fn lire_flux(lecteur: LecteurSse, annulation: Annulation, depart: Option<Depart>) -> Flux {
    let suite = futures_util::stream::unfold(Some((lecteur, annulation, depart)), |etat| async move {
        let (mut lecteur, annulation, depart) = etat?;
        loop {
            let lu = tokio::select! {
                lu = lecteur.suivant() => lu,
                () = annulation.annulee() => return Some((Err(Echec::Arrete), None)),
            };
            let bloc = match lu {
                Lu::Bloc(bloc) => bloc,
                // Fini sans `[DONE]` (ce qui restait ne fait pas une trame entière) : interrompu.
                Lu::Fin(reste) => match lire_trame(&reste) {
                    Ok(Trame::Fin) => return None,
                    Ok(Trame::Morceau(_) | Trame::Rien) => {
                        return Some((Err(dit(Code::BoucleConnexionInterrompue)), None));
                    }
                    Err(echec) => return Some((Err(echec), None)),
                },
                // Coupée en route (« terminated » de Node) : dite comme l'ancien serveur la disait.
                Lu::Coupe(erreur) => {
                    return Some((
                        Err(Echec::dit(Probleme::new(Code::BoucleConnexionCoupee).cause(erreur))),
                        None,
                    ));
                }
                Lu::TropGrand => return Some((Err(dit(Code::BoucleTrameTropLourde)), None)),
            };
            match lire_trame(&bloc) {
                Ok(Trame::Rien) => continue,
                Ok(Trame::Fin) => return None,
                Ok(Trame::Morceau(morceau)) => return Some((Ok(morceau), Some((lecteur, annulation, depart)))),
                Err(echec) => return Some((Err(echec), None)),
            }
        }
    });
    suite.boxed()
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn une_trame_se_lit_comme_readsse_la_lisait() {
        let Ok(Trame::Morceau(Morceau::Json(valeur))) = lire_trame("data: {\"a\":1}") else {
            panic!("un morceau");
        };
        assert_eq!(valeur, json!({"a": 1}));
        assert!(matches!(lire_trame(": keepalive"), Ok(Trame::Rien)));
        assert!(matches!(lire_trame("data: [DONE]"), Ok(Trame::Fin)));
        let Err(Echec::Dit { probleme, .. }) =
            lire_trame("data: {\"error\":{\"message\":\"Failed to parse input at pos 9\"}}")
        else {
            panic!("une erreur");
        };
        assert_eq!(probleme.texte(), "Failed to parse input at pos 9");
        assert!(matches!(
            lire_trame("data: {coupé"),
            Ok(Trame::Morceau(Morceau::Illisible(_)))
        ));
    }
}
