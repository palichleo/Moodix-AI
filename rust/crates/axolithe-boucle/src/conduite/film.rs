//! Le film d'un tour, écrit par le serveur (`crate::film`) : chaque plan est dit à la page dès qu'il est gardé, et la
//! conversation sait dès le premier où est le film. Arrêté, coupé ou mal écrit en chemin, les plans déjà écrits restent
//! et le tour le dit.

use axolithe_core::{Code, Probleme};
use serde_json::json;
use tokio::sync::mpsc;

use super::{Arret, Conduite};
use crate::evenement::EvenementTour;
use crate::film::{self, AEcrire, PlanEcrit};
use crate::tour::EtatTour;

impl Conduite {
    pub(super) async fn ecrire_le_film(&mut self, appel: &str, demande: &str) -> Result<(), Arret> {
        let (envoi, mut plans) = mpsc::unbounded_channel();
        let creations = self.services.creations.clone();
        let mut ecriture = creations.ecrire_le_film(AEcrire {
            demande: demande.to_string(),
            conversation: self.vivant.conversation.clone(),
            projet: self.projet.clone(),
            annulation: self.vivant.annulation.clone(),
            plans: envoi,
        });
        let mut bobine = None;
        let ecrit = loop {
            tokio::select! {
                biased;
                Some(plan) = plans.recv() => self.plan_ecrit(appel, demande, plan, &mut bobine).await?,
                fini = &mut ecriture => break fini,
            }
        };
        while let Ok(plan) = plans.try_recv() {
            self.plan_ecrit(appel, demande, plan, &mut bobine).await?;
        }
        let ecrit = ecrit.unwrap_or_else(|probleme| film::Ecrit {
            coupe: Some(probleme),
            ..film::Ecrit::default()
        });
        let Some(bobine) = bobine else {
            // Aucun plan : pas de bobine, et la raison dans la conversation.
            let probleme = ecrit.coupe.unwrap_or_else(|| Probleme::new(Code::FilmSansPlan));
            // Arrêté par l'utilisateur : rien n'a été écrit, et ce n'est pas une erreur.
            if self.vivant.annulation.est_annulee() {
                self.resultat_texte(appel, axolithe_agent::creation::arretee());
            } else {
                self.resultat(appel, json!({ "status": "error", "message": probleme.texte() }));
            }
            self.ecrire(EtatTour::Outil, None, true).await?;
            return Err(self.fin_du_film(probleme));
        };
        if ecrit.coupe.is_none()
            && let Some(garde) = self.messages.last_mut()
        {
            garde["content"] = json!(axolithe_core::json::ecrire(&film::confie(demande, &bobine, false)));
        }
        self.ecrire(EtatTour::Outil, None, true).await?;
        self.publier(EvenementTour::FilmEcrit {
            appel: appel.to_string(),
            bobine,
            total: ecrit.total,
            en_file: ecrit.en_file,
            retenu: ecrit.retenu,
            complet: ecrit.coupe.is_none(),
        });
        match ecrit.coupe {
            None => Ok(()),
            Some(probleme) => {
                tracing::warn!("film coupé après {} plans : {probleme}", ecrit.total);
                Err(self.fin_du_film(Probleme::new(Code::FilmCoupe)))
            }
        }
    }

    fn fin_du_film(&self, probleme: Probleme) -> Arret {
        if self.vivant.annulation.est_annulee() {
            return Arret::Arrete;
        }
        Arret::Probleme {
            probleme,
            modele_absent: false,
        }
    }

    /// Un plan gardé dans la bobine, dit à la page. Au premier, la conversation garde où est le film, et qu'il s'arrête
    /// là : ce qu'elle dirait si Axolithe se fermait maintenant.
    async fn plan_ecrit(
        &mut self,
        appel: &str,
        demande: &str,
        ecrit: PlanEcrit,
        bobine: &mut Option<serde_json::Value>,
    ) -> Result<(), Arret> {
        if bobine.is_none() {
            self.resultat(appel, film::confie(demande, &ecrit.bobine, true));
            self.ecrire(EtatTour::Outil, None, true).await?;
            *bobine = Some(ecrit.bobine.clone());
        }
        self.publier(EvenementTour::FilmPlan {
            appel: appel.to_string(),
            bobine: ecrit.bobine,
            rang: ecrit.rang,
            plan: ecrit.plan,
        });
        Ok(())
    }
}
