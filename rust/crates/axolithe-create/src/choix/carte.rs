//! Ce qu'une proposition lit une fois avant de se montrer : les modèles qu'elle peut prendre, et la taille de l'image ou
//! de la vidéo qui lui donne sa forme.

use axolithe_agent::catalogue::Catalogue;
use serde_json::Value;

use super::{Carte, change_de_modele};
use crate::Media;
use crate::cadre::entree_de_forme;
use crate::createur::Createur;
use crate::proposition::{Proposition, verbe_de_regle};
use crate::revision::entrees_par_role;

impl Createur {
    /// Lit la carte de cette proposition ; ce qui ne se lit pas y manque, sans la refuser.
    pub(crate) async fn lire_la_carte(&self, proposition: &mut Proposition) {
        proposition.carte = Carte {
            modeles: self.modeles_possibles(proposition).await,
            source: self.taille_de_la_forme(proposition).await,
        };
    }

    async fn modeles_possibles(&self, proposition: &Proposition) -> Vec<axolithe_agent::catalogue::ModeleOffert> {
        if !change_de_modele(proposition) {
            return Vec::new();
        }
        let Ok(workflows) = self.monde().workflows().await else {
            return Vec::new();
        };
        let familles = self.monde().familles();
        let verbe = verbe_de_regle(proposition.verbe(), &proposition.entrees);
        let entrees = entrees_par_role(
            &familles,
            &proposition.workflow,
            &verbe,
            &proposition.entrees,
            &proposition.tenues,
        );
        Catalogue {
            workflows: &workflows,
            familles: &familles,
        }
        .modeles_du_verbe(&verbe, &entrees, proposition.workflow.id(), proposition.a_la_main)
    }

    async fn taille_de_la_forme(&self, proposition: &Proposition) -> Option<(f64, f64)> {
        if proposition.taille_source.is_some() {
            return proposition.taille_source;
        }
        if !matches!(proposition.media, Media::Image | Media::Video) {
            return None;
        }
        let entree = entree_de_forme(proposition, &self.monde().familles())?.clone();
        let conversation = &proposition.conversation;
        if entree.contains_key("output_id") || entree.contains_key("resource_id") {
            return self
                .taille_d_une_entree(&entree, conversation, false)
                .await
                .ok()
                .flatten();
        }
        let dit = |cle: &str| entree.get(cle).and_then(Value::as_str);
        self.taille_d_une_image_jointe(dit("attachment"), dit("url"), conversation)
            .await
    }
}
