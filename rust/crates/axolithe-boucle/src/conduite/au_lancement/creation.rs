//! Une création acceptée avant l'arrêt et faite sans lui : le tour finit là, son résultat écrit.

use serde_json::Value;

use crate::conduite::{Conduite, creation};
use crate::tour::{Attente, Effet, EtatTour, Fin};
use axolithe_store::a_reprendre::Reprise;

/// L'appel et la demande de la création acceptée : l'effet commencé, sinon la proposition qui attendait.
pub(super) fn acceptee(effet: Option<&Effet>, attente: Option<&Attente>) -> Option<(String, Value)> {
    match (effet, attente) {
        (Some(Effet::Creation { appel, demande, .. }), _) | (_, Some(Attente::Creation { appel, demande })) => {
            Some((appel.clone(), demande.clone()))
        }
        _ => None,
    }
}

impl Conduite {
    pub(super) async fn finir_sur_ses_prises(&mut self, appel: &str, demande: &Value, prises: &[Value]) {
        self.rouvrir(appel);
        self.repondre_a(appel, creation::contenu_retrouve(demande, prises, false));
        let mut reprise = Reprise::de(demande, true);
        reprise.faites = prises.len();
        if reprise.faites < reprise.total {
            self.laisser_a_reprendre(appel, &reprise, None);
        }
        self.changer(|d| d.attente = None);
        let fin = Fin {
            complet: true,
            ..Fin::default()
        };
        self.finir(EtatTour::Fini, fin).await;
    }
}
