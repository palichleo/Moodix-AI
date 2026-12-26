//! Remettre le disque comme avant une réponse, ou la rétablir, au clic de l'utilisateur (`crate::changements`). Jamais pendant
//! qu'une réponse de cette conversation travaille ou attend, et aucune n'y commence avant la fin. Le modèle l'apprend par une
//! note au bout de la conversation, qu'il lira avec le message suivant.

use std::collections::BTreeSet;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use serde_json::{Value, json};
use tokio::sync::{Mutex as MutexAsync, MutexGuard as MutexGuardAsync};

use super::{Boucle, Services, Vivant};
use crate::changements::{self, Sens, note};
use axolithe_core::evenements::Genre;
use axolithe_core::{Code, Probleme};
use axolithe_store::changements::Carnet;
use axolithe_store::conversations;

/// Les conversations dont une remise se fait en ce moment, par leur dossier.
static EN_ROUTE: Mutex<BTreeSet<PathBuf>> = Mutex::new(BTreeSet::new());
/// Le temps entre deux regards d'un message qui attend la fin d'une remise.
const REGARD: Duration = Duration::from_millis(20);

fn en_route() -> MutexGuard<'static, BTreeSet<PathBuf>> {
    EN_ROUTE.lock().unwrap_or_else(PoisonError::into_inner)
}

/// La place d'une remise dans sa conversation, rendue quand elle finit.
struct Place(PathBuf);

impl Drop for Place {
    fn drop(&mut self) {
        en_route().remove(&self.0);
    }
}

fn dossier(services: &Services, conversation: &str) -> PathBuf {
    conversations::dossier(&services.historique_dossier, conversation)
}

/// Attend un instant la fin d'une remise.
async fn attendre() {
    tokio::time::sleep(REGARD).await;
}

/// Les tours vivants, tenus une fois qu'aucune remise ne se fait dans `conversation` : ce qui y commence, ou y change, vient après
/// elle, et le modèle la lira.
pub(super) async fn vivants_libres<'a>(
    services: &Services,
    vivants: &'a MutexAsync<Vec<Arc<Vivant>>>,
    conversation: &str,
) -> MutexGuardAsync<'a, Vec<Arc<Vivant>>> {
    loop {
        let gardes = vivants.lock().await;
        if !en_route().contains(&dossier(services, conversation)) {
            return gardes;
        }
        drop(gardes);
        attendre().await;
    }
}

/// Un travail sur le disque, hors des tâches du serveur.
async fn sur_le_disque<T: Send + 'static>(
    travail: impl FnOnce() -> Result<T, Probleme> + Send + 'static,
) -> Result<T, Probleme> {
    tokio::task::spawn_blocking(travail).await.map_err(Probleme::interne)?
}

impl Boucle {
    fn carnet(&self, conversation: &str) -> Result<Carnet, Probleme> {
        Carnet::de(&self.services.historique_dossier, conversation)
    }

    /// Ce que chaque réponse de `conversation` a changé sur le disque : `{reponses, oublie, enCours}`.
    pub async fn changements(&self, conversation: &str) -> Result<Value, Probleme> {
        let carnet = self.carnet(conversation)?;
        let place = self.place(conversation).await;
        let en_cours = place.is_none();
        sur_le_disque(move || changements::vue(&carnet, en_cours)).await
    }

    /// La place d'une remise dans `conversation`, une autre finie d'abord ; rien quand une réponse y travaille ou y attend.
    async fn place(&self, conversation: &str) -> Option<Place> {
        loop {
            // Sous le verrou : rien ne commence entre la question et la place prise.
            let vivants = self.vivants.lock().await;
            if vivants.iter().any(|vivant| vivant.travaille_pour(Some(conversation))) {
                return None;
            }
            let la = dossier(&self.services, conversation);
            if en_route().insert(la.clone()) {
                return Some(Place(la));
            }
            drop(vivants);
            attendre().await;
        }
    }

    /// Au lancement : ce que l'arrêt a coupé dans `conversation` est lu sur le disque, avant que rien n'y touche.
    pub(super) async fn regler_les_changements(&self, conversation: &str) {
        let Ok(carnet) = self.carnet(conversation) else { return };
        if let Err(probleme) = sur_le_disque(move || changements::regler(&carnet)).await {
            tracing::warn!("Changements coupés par l'arrêt non relus : {probleme}");
        }
    }

    /// Ce que `remettre` ferait maintenant, sans rien toucher : `{sens, reviennent, deplaces, retires, laisses, commande}`. Les
    /// mêmes refus.
    pub async fn prevoir_la_remise(&self, conversation: &str, reponse: &str, sens: Sens) -> Result<Value, Probleme> {
        let carnet = self.carnet(conversation)?;
        let _place = self
            .place(conversation)
            .await
            .ok_or_else(|| Probleme::new(Code::BoucleTourEnCours))?;
        let id = reponse.to_string();
        sur_le_disque(move || changements::prevoir(&carnet, &id, sens))
            .await?
            .map(|remise| remise.prevision(sens))
            .ok_or_else(|| Probleme::new(Code::BoucleTourIntrouvable))
    }

    /// Remet le disque comme avant `reponse`, ou la rétablit : `{revenus, laisses, reponses, message, revision}`. `message` : la
    /// note ajoutée à la conversation, que la page garde avec les siens ; rien quand rien n'est revenu. `historique` : la
    /// conversation est gardée.
    pub async fn remettre(
        &self,
        conversation: &str,
        reponse: &str,
        sens: Sens,
        historique: bool,
    ) -> Result<Value, Probleme> {
        let carnet = self.carnet(conversation)?;
        let _place = self
            .place(conversation)
            .await
            .ok_or_else(|| Probleme::new(Code::BoucleTourEnCours))?;
        let id = reponse.to_string();
        let (remise, vue) = sur_le_disque(move || {
            let remise = changements::appliquer(&carnet, &id, sens)?;
            Ok((remise, changements::vue(&carnet, false)?))
        })
        .await?;
        let remise = remise.ok_or_else(|| Probleme::new(Code::BoucleTourIntrouvable))?;
        crate::maquettes::suivre_et_dire(&self.services, conversation, None).await;
        let message = note::note(&remise, sens);
        let revision = match &message {
            Some(message) => self.dire(conversation, message, historique).await,
            None => Value::Null,
        };
        let mut dit = remise.json();
        dit["reponses"] = vue["reponses"].clone();
        dit["message"] = message.unwrap_or(Value::Null);
        dit["revision"] = revision;
        Ok(dit)
    }

    /// L'utilisateur vient de remettre une maquette à l'une de ses versions : le modèle le lira avec le message suivant. Pendant
    /// une réponse, rien n'est ajouté ; s'il y touche, ses outils l'arrêtent.
    pub async fn maquette_revenue(&self, conversation: &str, nom: &str, version: u32, historique: bool) {
        if let Some(_place) = self.place(conversation).await {
            self.dire(conversation, &note::maquette(nom, version), historique).await;
        }
    }

    /// La note `message` au bout de la conversation, dite aux pages ; sa révision. Le disque est déjà remis : une conversation
    /// qui ne s'écrit pas n'en fait pas un échec.
    async fn dire(&self, conversation: &str, message: &Value, historique: bool) -> Value {
        if !historique {
            let vivants = self.vivants.lock().await;
            if let Some(vivant) = vivants.iter().find(|vivant| vivant.conversation == conversation) {
                vivant.garder_aussi(message);
            }
            return Value::Null;
        }
        let (dossier, id, contenu) = (
            self.services.historique_dossier.clone(),
            conversation.to_string(),
            message.clone(),
        );
        let ecrite = self
            .services
            .base
            .faire(move |connexion| conversations::ajouter_une_note(connexion, &dossier, &id, &contenu))
            .await;
        match ecrite {
            Ok(Some(resume)) => {
                self.services.fil.publier(
                    Genre::Conversation,
                    json!({
                        "id": conversation,
                        "revision": resume.get("revision"),
                        "title": resume.get("title"),
                        "echec": resume.get("echec"),
                        "ajoutes": [message],
                        "remplace": Value::Null,
                    }),
                );
                resume.get("revision").cloned().unwrap_or(Value::Null)
            }
            Ok(None) => Value::Null,
            Err(probleme) => {
                tracing::warn!("Remise non dite dans la conversation : {probleme}");
                Value::Null
            }
        }
    }
}
