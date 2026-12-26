//! Ce qui finit un tour : pourquoi il s'arrête, ce qui a été reçu gardé avec son bilan, sa fin dite et écrite.

use std::sync::atomic::Ordering;

use serde_json::{Map, Value, json};

use super::{Conduite, arrivees, sous_agents, suite};
use crate::evenement::EvenementTour;
use crate::tour::{EtatTour, Fin};
use axolithe_core::{Code, Probleme};
use axolithe_store::etapes::Issue;

/// Pourquoi un tour s'est arrêté avant sa fin.
pub(super) enum Arret {
    Arrete,
    Probleme { probleme: Probleme, modele_absent: bool },
}

impl From<Probleme> for Arret {
    fn from(probleme: Probleme) -> Self {
        Arret::Probleme {
            probleme,
            modele_absent: false,
        }
    }
}

impl Conduite {
    /// Conduit le tour jusqu'à sa fin ; l'état où il finit.
    pub(super) async fn conduire(mut self) -> EtatTour {
        let fin = self.boucle().await;
        let (etat, fin) = self.fin_de(fin);
        self.finir(etat, fin).await;
        etat
    }

    /// La fin d'une conduite reprise.
    pub(super) async fn finir_par(mut self, fin: Result<(), Arret>) {
        let (etat, fin) = self.fin_de(fin);
        self.finir(etat, fin).await;
        let (services, vivants, suivis) = (self.services.clone(), self.vivants.clone(), self.suivis.clone());
        sous_agents::apres_la_fin(services, vivants, suivis, &self.vivant).await;
    }

    /// L'état où un tour finit, et ce qui s'en dit.
    pub(super) fn fin_de(&self, fin: Result<(), Arret>) -> (EtatTour, Fin) {
        match fin {
            Ok(()) => (
                EtatTour::Fini,
                Fin {
                    complet: true,
                    ..Fin::default()
                },
            ),
            Err(Arret::Arrete) => (EtatTour::Interrompu, Fin::default()),
            Err(Arret::Probleme {
                probleme,
                modele_absent,
            }) => {
                let trop_petit = self.trop_petit.filter(|_| probleme.code == Code::CompactionImpossible);
                let fin = Fin {
                    modele_absent,
                    contexte: trop_petit.and_then(|(contexte, _)| contexte),
                    maximum: trop_petit.and_then(|(_, maximum)| maximum),
                    ..Fin::ratee(&probleme)
                };
                (EtatTour::Echec, fin)
            }
        }
    }

    /// La fin d'un tour (`finally` de sendMessage) : ce qui a été reçu est gardé, sinon le message revient à la page.
    pub(super) async fn finir(&mut self, etat: EtatTour, mut fin: Fin) {
        self.ranger_les_dossiers();
        if self.vivant.parent().is_some() {
            self.services.modeles.congedier(&self.vivant.conversation);
        }
        fin.arrete = etat == EtatTour::Interrompu && self.vivant.arret_demande.load(Ordering::SeqCst);
        if self.vivant.cachee() {
            return self.finir_cachee(etat, &fin).await;
        }
        // L'étape en cours quand le tour s'arrête (une attente, une lecture) finit avec lui, et le dit.
        if etat == EtatTour::Interrompu {
            self.vivant.etape_issue(Issue::Arrete, None);
        } else if etat == EtatTour::Echec {
            self.vivant.etape_issue(Issue::Echec, None);
        }
        self.vivant.etape_finie(None);
        // Arrêtée pendant les mots d'Axolithe au-dessus d'une carte : la carte n'est jamais venue.
        self.plan_jamais_montre();
        let donnees = self.donnees();
        let a_appele = self.appele;
        let rien = fin.complet && donnees.texte.is_empty() && donnees.raisonnement.is_empty() && !a_appele;
        if !donnees.texte.is_empty() || !donnees.raisonnement.is_empty() || rien {
            let mut message = Map::new();
            message.insert("role".into(), json!("assistant"));
            message.insert("content".into(), json!(donnees.texte));
            if !donnees.raisonnement.is_empty() {
                message.insert("reasoning_content".into(), json!(donnees.raisonnement));
                if let Some(secondes) = self.reflexion {
                    message.insert("reasoning_seconds".into(), json!(secondes));
                }
            }
            self.messages.push(Value::Object(message));
        } else if !a_appele && etat == EtatTour::Interrompu && !self.livres {
            // Arrêté avant le premier mot : le message revient dans la boîte de la page, et reste gardé comme le dernier,
            // pas parti.
            fin.rendu = true;
            self.rendu = true;
        } else if !a_appele && etat == EtatTour::Echec {
            fin.sans_reponse = true;
        }
        // Le bilan du tour : ce qu'il a duré, les vitesses du modèle ; dit à la page, gardé avec son dernier message. Coupé
        // en blocs, ce message garde celui du sien.
        let (lus, ecrits) = self
            .vitesses
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .moyennes();
        let bilan = crate::bilan::du_tour(self.vivant.debut.map(|debut| debut.elapsed()), &donnees.etapes)
            .avec_vitesses(lus, ecrits);
        let bloc = self.avant_le_bloc.map(|_| self.bilan_du_bloc(bilan.ms));
        let debut = suite::debut(&self.messages);
        crate::bilan::poser(bloc.as_ref().unwrap_or(&bilan), &mut self.messages[debut..]);
        self.changer(|donnees| {
            donnees.fin = Some(fin.clone());
            donnees.attente = None;
            donnees.bilan = (!bilan.vide()).then(|| bilan.json());
            donnees.bloc = bloc.filter(|bloc| !bloc.vide()).map(|bloc| bloc.json());
        });
        if let Err(probleme) = self.ecrire(etat, None, true).await {
            tracing::warn!("Tour {} non écrit à sa fin : {probleme}", self.vivant.id);
            self.finir_sans_la_conversation(probleme).await;
        }
    }

    /// La conversation n'a pas pu être écrite à la fin du tour : il finit quand même, en échec, sa raison dite. Sa
    /// ligne est écrite seule ; si même elle ne l'est pas, la page apprend la fin par le fil.
    pub(super) async fn finir_sans_la_conversation(&mut self, probleme: Probleme) {
        let fin = Fin::ratee(&probleme);
        self.changer(|donnees| donnees.fin = Some(fin));
        // Les messages de la boîte que la conversation n'a pas pu garder y retournent.
        arrivees::remettre(&self.services, std::mem::take(&mut self.a_effacer)).await;
        if let Err(probleme) = self.ecrire(EtatTour::Echec, None, false).await {
            tracing::warn!("Tour {} non écrit à sa fin : {probleme}", self.vivant.id);
            let donnees = self.donnees();
            self.publier(EvenementTour::Etat {
                etat: EtatTour::Echec,
                tour: self.vivant.vue_de(EtatTour::Echec, &donnees),
            });
        }
    }
}
