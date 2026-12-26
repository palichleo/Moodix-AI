//! Les anciennes conversations dans un tour (`crate::anciennes`) : l'outil donné avec ceux du tour, et l'indice cherché une fois,
//! quand le message part.

use axolithe_outils::Boite;
use axolithe_store::messages::{attend_sa_reponse, ecrit_par_l_utilisateur, mots_et_images};
use axolithe_store::recherche::{indices, proches};
use axolithe_store::texte::separer_videos;

use super::Conduite;
use crate::anciennes;

impl Conduite {
    /// La boîte du tour, `recall` en dernier quand il a où chercher. Un sous-agent ne l'a jamais, ni un tour qui ne s'enregistre pas.
    pub(super) async fn avec_les_anciennes(&mut self, boite: Option<Boite>) -> Option<Boite> {
        if self.famille.is_some() || !self.historique || self.vivant.cachee() {
            return boite;
        }
        let ici = (self.projet.as_str(), self.vivant.conversation.as_str());
        let (boite, memoire) = anciennes::donner(&self.services, ici, boite).await;
        self.memoire = memoire;
        boite
    }

    /// La capacité Agent est allumée : le tour a d'autres outils que `recall`.
    pub(super) fn agent_allume(&self) -> bool {
        self.agent.as_ref().is_some_and(|boite| !anciennes::lui_seul(boite))
    }

    /// Cherche l'indice du message qui attend sa réponse, s'il n'en a pas encore, et le garde avec lui.
    pub(super) async fn chercher_l_indice(&mut self) {
        if !self.memoire.libre || !attend_sa_reponse(&self.messages) {
            return;
        }
        let rang = self
            .messages
            .iter()
            .filter(|message| ecrit_par_l_utilisateur(message))
            .count()
            - 1;
        if self.memoire.indices.contains_key(&rang) {
            return;
        }
        let Some(message) = self.messages.last().cloned() else {
            return;
        };
        // (Seuls le rang et le texte du message comptent : ses images ne vont pas à la base.)
        let texte = mots_et_images(&message).0;
        let conversation = self.vivant.conversation.clone();
        let trouve = self
            .services
            .base
            .faire(move |connexion| {
                let anciennes = proches(connexion, &separer_videos(&texte).texte, &conversation)?;
                indices::poser(connexion, &conversation, rang, &texte, &anciennes)?;
                Ok(anciennes)
            })
            .await;
        match trouve {
            Ok(anciennes) if anciennes.is_empty() => {}
            Ok(anciennes) => {
                self.memoire.indices.insert(rang, indices::dit(&anciennes));
            }
            Err(probleme) => tracing::warn!("Anciennes conversations non cherchées : {probleme}"),
        }
    }
}
