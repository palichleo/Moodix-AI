//! Une question qui attendait l'utilisateur attend encore : le tour reprend à sa réponse.

use crate::conduite::{Arret, Conduite};
use crate::tour::EtatTour;

impl Conduite {
    /// Une question reprise après un redémarrage : sa réponse écrite, puis le modèle reprend.
    pub(super) async fn reprendre_l_attente(&mut self, appel: &str) -> Result<(), Arret> {
        let dit = self.reponse_sur_prises().await?;
        self.changer(|d| d.attente = None);
        self.resultat_texte(appel, axolithe_core::json::ecrire(&dit));
        self.vue_suivante(EtatTour::Outil).await?;
        self.boucle().await
    }
}
