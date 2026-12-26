//! La pause d'une réponse pendant une création (21/12) : quand une création prend la carte du modèle de chat local,
//! les réponses de toutes les conversations s'arrêtent avant leur passage suivant, en le disant (l'étape « Attend ·
//! la fin de la création »), puis reprennent seules quand la création a rendu le modèle, sans rien perdre et sans
//! geste. Celle qui s'écrivait quand la création a commencé finit d'abord : la création attend sa place dans la file
//! (`axolithe-create`, `place_du_chat`). Un modèle distant, ou local tout entier sur une autre carte, ne s'arrête pas.

use std::time::{Duration, Instant};

use super::{Arret, Conduite};
use crate::evenement::EvenementTour;
use crate::tour::EtatTour;
use axolithe_core::{Code, Probleme, textes};
use axolithe_store::etapes::Genre;

/// Le temps entre deux regards sur la création qui tient la carte.
const REGARD: Duration = Duration::from_millis(250);

impl Conduite {
    /// Une création tient la carte du modèle de chat : la réponse attend sa fin, puis le modèle revenu.
    pub(super) async fn attendre_la_creation(&mut self) -> Result<(), Arret> {
        if !self.services.modeles.creation_tient_le_chat() {
            return Ok(());
        }
        let annulation = self.vivant.annulation.clone();
        let sans_resultat = self.sans_resultat();
        self.vivant
            .etape_commence(Genre::Attend, &textes::texte(Code::BoucleAttendCreation, &[]));
        self.ecrire(EtatTour::Contexte, None, false).await?;
        while self.services.modeles.creation_tient_le_chat() {
            tokio::select! {
                () = tokio::time::sleep(REGARD) => {}
                () = annulation.annulee() => {
                    self.vivant.etape_finie(None);
                    return Err(Arret::Arrete);
                }
            }
        }
        self.vivant.etape_finie(None);
        let finie = Instant::now();
        self.modele_rendu().await?;
        self.laisser_arriver(sans_resultat, finie).await;
        Ok(())
    }

    /// Le moteur est tombé en devinant les mots suivants, ou à plusieurs places : rouvert sans, il refait la même réponse. Ce qui en était reçu
    /// s'efface, le reste du tour est gardé.
    pub(super) async fn refaire_sans_deviner(&mut self, sans_reflexion: bool) -> Result<(), Arret> {
        tracing::warn!(
            "Moteur arrêté en devinant les mots suivants ou à plusieurs places, conversation {} : la réponse est refaite sans.",
            self.vivant.conversation
        );
        self.reponses_du_tour.rendre();
        self.changer(|d| {
            d.compteurs.sans_reflexion = sans_reflexion;
            d.texte.clear();
            d.raisonnement.clear();
        });
        self.publier(EvenementTour::Redemande { note: String::new() });
        self.attendre_le_modele().await
    }

    /// Le modèle prêt à répondre, ouvert s'il le faut ; la page dit qu'il se charge.
    pub(super) async fn attendre_le_modele(&self) -> Result<(), Arret> {
        let annulation = &self.vivant.annulation;
        let attend = || self.publier(EvenementTour::AttendModele { apres: false });
        match self.services.modeles.attendre_pret(annulation, &attend).await {
            Ok(()) => Ok(()),
            Err(_) if annulation.est_annulee() => Err(Arret::Arrete),
            Err(probleme) => Err(Arret::Probleme {
                probleme,
                modele_absent: true,
            }),
        }
    }

    /// Après une création qui a pris sa carte, le modèle de chat local revient : attendu comme après une création du
    /// tour (cinq minutes au plus), sinon la réponse finit en le disant.
    pub(super) async fn modele_rendu(&mut self) -> Result<(), Arret> {
        if self.services.modeles.distant() || self.services.modeles.pret() {
            return Ok(());
        }
        if self.modele_revenu().await? {
            return Ok(());
        }
        Err(Arret::Probleme {
            probleme: Probleme::new(Code::BoucleModeleInterrompu),
            modele_absent: true,
        })
    }
}
