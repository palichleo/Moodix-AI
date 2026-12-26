//! Le registre des tours vivants, un par conversation au plus : ce que les routes y commencent, lisent, arrêtent et répondent.

use std::sync::Arc;
use std::sync::atomic::Ordering;

use serde_json::{Value, json};
use tokio::sync::Mutex as MutexAsync;

use super::debut::commencer;
use super::vivant::{arreter_et_attendre, ms_du_bilan, vue_du_tour};
use super::{Commence, Nouveau, Reponse, Services, Suivis, Vivant, creation, memoire};
use crate::tour::{Attente, Donnees, EtatTour};
use axolithe_core::{Code, Probleme};
use axolithe_store::{conversations, tours};

/// Le temps qu'un réglage changé sur une carte attend que le tour prenne celui d'avant.
const REVUE_MAX: std::time::Duration = std::time::Duration::from_secs(5);

/// Les tours vivants du serveur : un par conversation au plus.
#[derive(Clone)]
pub struct Boucle {
    pub(super) services: Arc<Services>,
    pub(super) vivants: Arc<MutexAsync<Vec<Arc<Vivant>>>>,
    /// Ce que l'allègement du contexte a appris de chaque conversation, d'un message à l'autre.
    pub(super) suivis: Suivis,
}

impl Boucle {
    pub fn new(services: Arc<Services>) -> Self {
        Boucle {
            services,
            vivants: Arc::default(),
            suivis: Suivis::default(),
        }
    }

    pub fn services(&self) -> &Arc<Services> {
        &self.services
    }

    /// Un tour neuf, et ce que la page en lit aussitôt : la vue du tour qui commence (régénérée, avec ce que la conversation garde : `conversation: {id, messages}`, son message le
    /// dernier) ; ou, une réponse tournant déjà dans la conversation, le message mis en attente
    /// (`{enAttente: {id, conversationId, message, deposeLe}}`).
    pub async fn commencer(&self, nouveau: Nouveau) -> Result<Value, Probleme> {
        let commence = commencer(
            self.services.clone(),
            nouveau,
            self.vivants.clone(),
            self.suivis.clone(),
        )
        .await?;
        Ok(match commence {
            Commence::Tour(vivant, None) => vivant.vue(),
            Commence::Tour(vivant, Some(messages)) => {
                let mut vue = vivant.vue();
                let messages = memoire::avec_les_etapes(&self.services.base, &vivant.conversation, messages).await;
                vue["conversation"] = json!({ "id": vivant.conversation, "messages": messages });
                vue
            }
            Commence::EnAttente(arrivee) => json!({ "enAttente": arrivee.json() }),
        })
    }

    /// Une réponse, autre que celle de `sauf`, a encore à écrire : aucune création de la file ne commence avant sa fin.
    /// Celle qui attend l'utilisateur, ou son tour dans la file (elle-même ou un sous-agent qu'elle attend), ne retient rien ; un
    /// sous-agent en fond non plus : il laisse la carte entre deux réponses.
    pub async fn une_reponse_avance(&self, sauf: &str) -> bool {
        let vivants = self.vivants.lock().await;
        let attend = |conversation: &str| {
            vivants
                .iter()
                .any(|v| v.attendu_par() == Some(conversation) && v.etat().attend())
        };
        vivants.iter().any(|v| {
            let etat = v.etat();
            !etat.fini() && !etat.attend() && !v.en_fond() && v.conversation != sauf && !attend(&v.conversation)
        })
    }

    pub(super) async fn vivant(&self, id: &str) -> Option<Arc<Vivant>> {
        self.vivants.lock().await.iter().find(|v| v.id == id).cloned()
    }

    /// Une conversation dont l'historique est éteint, telle que sa réponse la tient, jusqu'à la suivante.
    pub async fn gardee(&self, conversation: &str) -> Option<Value> {
        let vivants = self.vivants.lock().await;
        vivants.iter().find(|v| v.conversation == conversation)?.gardee()
    }

    /// Un appel d'outil d'une conversation, relu : `{nom, arguments, resultat}`. Le dernier tour d'abord, à jour dès que
    /// l'appel finit ; puis la conversation gardée, quand l'historique l'est (`historique`).
    pub async fn appel(&self, conversation: &str, appel: &str, historique: bool) -> Result<Value, Probleme> {
        let sien = {
            let vivants = self.vivants.lock().await;
            vivants.iter().find(|v| v.conversation == conversation).cloned()
        };
        if let Some(relu) = sien.as_ref().and_then(|vivant| vivant.appels().lire(appel)) {
            return Ok(relu.json());
        }
        let absent = || Probleme::new(Code::AppelAbsent);
        if !historique {
            return Err(absent());
        }
        let id = conversation.to_string();
        let messages = self
            .services
            .base
            .faire(move |connexion| {
                Ok(match conversations::resume_de(connexion, &id)? {
                    Some(_) => conversations::messages_de(connexion, &id)?,
                    None => Vec::new(),
                })
            })
            .await?;
        crate::relire::dans(&messages, appel)
            .map(|relu| relu.json())
            .ok_or_else(absent)
    }

    /// Le tour qui tourne dans une conversation, s'il y en a un.
    pub async fn de_la_conversation(&self, conversation: &str) -> Option<Value> {
        let vivants = self.vivants.lock().await;
        vivants
            .iter()
            .find(|v| v.repond_dans(conversation) && !v.cachee())
            .map(|v| v.vue())
    }

    /// Tous les tours qui tournent : où, et sous quelle conversation (`racine` : celle qui a lancé ce sous-agent, ou
    /// elle-même) ; `fond` : un sous-agent que plus aucune réponse n'attend.
    pub async fn en_cours(&self) -> Value {
        let vivants = self.vivants.lock().await;
        let tours: Vec<Value> = vivants
            .iter()
            .map(|v| (v, v.etat()))
            .filter(|(v, etat)| !etat.fini() && !v.cachee())
            .map(|(v, etat)| {
                let mut dit = json!({
                    "id": v.id,
                    "conversationId": v.conversation,
                    "racine": v.parent().unwrap_or(&v.conversation),
                    "etat": etat.nom(),
                });
                if let Some(fond) = v.donnees().fond {
                    dit["fond"] = json!(fond);
                }
                dit
            })
            .collect();
        json!({ "tours": tours })
    }

    /// Le dernier message d'une conversation est resté sans réponse, son tour en échec avant le premier mot : sa fin, qui
    /// dit pourquoi.
    pub async fn bloque(&self, conversation: &str) -> Result<Option<Value>, Probleme> {
        let id = conversation.to_string();
        self.services
            .base
            .faire(move |connexion| {
                let Some(mut tour) = tours::dernier_de(connexion, &id)? else {
                    return Ok(None);
                };
                let fin = tour.json["fin"].take();
                if fin["sansReponse"] != true || conversations::resume_de(connexion, &id)?.is_none() {
                    return Ok(None);
                }
                let messages = conversations::messages_de(connexion, &id)?;
                let attend = axolithe_store::messages::attend_sa_reponse(&messages);
                Ok(attend.then(|| json!({ "fin": fin })))
            })
            .await
    }

    /// Où en est un tour : vivant, ou relu dans la base.
    pub async fn lire(&self, id: &str) -> Result<Value, Probleme> {
        if let Some(vivant) = self.vivant(id).await {
            let vue = vivant.vue();
            return match vivant.etat().fini() {
                true => memoire::vue_finie(&self.services.base, vue, false).await,
                false => Ok(vue),
            };
        }
        let id = id.to_string();
        let ligne = self
            .services
            .base
            .faire(move |connexion| tours::lire(connexion, &id))
            .await?
            .ok_or_else(|| Probleme::new(Code::BoucleTourIntrouvable))?;
        let etat = EtatTour::depuis(&ligne.etat).ok_or_else(|| Probleme::interne("état de tour inconnu"))?;
        let donnees: Donnees = serde_json::from_value(ligne.json).map_err(Probleme::interne)?;
        let ms = ms_du_bilan(&donnees);
        let vue = vue_du_tour(&ligne.id, &ligne.conversation, etat, &donnees, None, ms);
        match etat.fini() {
            true => memoire::vue_finie(&self.services.base, vue, true).await,
            false => Ok(vue),
        }
    }

    /// « Interrompre » : le tour s'arrête aussitôt (la réponse en cours coupée, l'attente levée). Il venait de finir : ce
    /// qui devait le suivre ne part pas.
    pub async fn arreter(&self, id: &str) -> Result<Value, Probleme> {
        let vivant = self.vivant(id).await;
        if let Some(vivant) = &vivant {
            vivant.arret_demande.store(true, Ordering::SeqCst);
            vivant.annulation.annuler();
        }
        if vivant.as_ref().is_none_or(|vivant| vivant.etat().fini()) {
            self.renoncer_a_la_suite(id).await?;
        }
        vivant
            .map(|vivant| vivant.vue())
            .ok_or_else(|| Probleme::new(Code::BoucleTourIntrouvable))
    }

    /// La réponse de l'utilisateur à ce que le tour attend.
    pub async fn repondre(&self, id: &str, reponse: Reponse) -> Result<Value, Probleme> {
        let vivant = if let Reponse::Accord { id: demande, .. } = &reponse {
            self.qui_pose(id, demande).await
        } else {
            self.vivant(id).await
        };
        let vivant = vivant.ok_or_else(|| Probleme::new(Code::BoucleTourIntrouvable))?;
        // Chaque réponse à ce qu'elle concerne : le verdict d'un personnage à sa vérification, une réponse sur des
        // prises à sa question.
        let attendue = match (&reponse, vivant.attente()) {
            (Reponse::Personnage { .. }, Some(attente)) => matches!(attente, Attente::Personnage { .. }),
            (Reponse::SurPrises(_), Some(attente)) => matches!(attente, Attente::SurPrises { .. }),
            // Un accord, à la demande montrée seulement : une page d'avant ne répond pas à une autre.
            (Reponse::Accord { id, choix }, Some(attente)) => {
                // « Revoir » ne vaut que pour un accord : « Continuer ? » n'a rien à juger de nouveau.
                matches!(&attente, Attente::Accord { demande, .. } if demande["id"].as_str() == Some(id.as_str())
                    && (*choix != crate::accords::Choix::Revoir || demande["kind"] == "accord"))
            }
            (Reponse::Decision(_), Some(_)) => true,
            (Reponse::Revue(revue), Some(attente)) => {
                matches!(attente, Attente::Creation { ref appel, .. } if revue.pointer("/call/id").and_then(Value::as_str) == Some(appel))
            }
            (_, None) => false,
        };
        if !attendue || vivant.repondre(reponse).is_err() {
            return Err(Probleme::new(Code::BoucleTourSansAttente));
        }
        Ok(vivant.vue())
    }

    /// Une proposition changée sur sa carte : le tour qui l'attend prend celle qui la remplace (sa taille, son nombre,
    /// son modèle), et la garde. Rien à faire quand aucun ne l'attend (le Studio).
    pub async fn revue(&self, revue: &Value) {
        let appel = revue.pointer("/call/id").and_then(Value::as_str);
        let vivants = self.vivants.lock().await.clone();
        let attend = |vivant: &Vivant| {
            vivant.etat() == EtatTour::Attente
                && matches!(vivant.attente(), Some(Attente::Creation { appel: sien, .. }) if Some(sien.as_str()) == appel)
        };
        let Some(vivant) = vivants.iter().find(|vivant| attend(vivant)) else {
            return;
        };
        // Deux réglages changés coup sur coup : le second attend que le tour ait pris le premier, il ne se perd pas.
        let prise = vivant.reponses.send(Reponse::Revue(Box::new(revue.clone())));
        if tokio::time::timeout(REVUE_MAX, prise).await.is_err() {
            tracing::warn!("réglage changé que le tour n'a pas pris : {}", vivant.id);
        }
    }

    /// La décision de la page sur une proposition du tour : l'état de la création qui part (comme
    /// `/api/tools/execute`), ou le refus gardé. Partie seule entre-temps, c'est cette création qui est rendue.
    pub async fn decider(
        &self,
        id: &str,
        proposition: String,
        decision: creation::Decision,
    ) -> Result<Value, Probleme> {
        let vivant = self
            .vivant(id)
            .await
            .ok_or_else(|| Probleme::new(Code::BoucleTourIntrouvable))?;
        let (retour, recu) = tokio::sync::oneshot::channel();
        let refus = matches!(decision, creation::Decision::Refuser { .. });
        match vivant.repondre(Reponse::Decision(Box::new(creation::Decidee {
            proposition,
            decision,
            retour,
        }))) {
            Ok(()) => recu.await.map_err(|_| Probleme::new(Code::BoucleTourSansAttente))?,
            Err(_) => {
                let travail =
                    self.services.creations.travail().filter(|t| {
                        t.get("conversationId").and_then(Value::as_str) == Some(vivant.conversation.as_str())
                    });
                match travail {
                    Some(travail) if !refus => Ok(travail),
                    Some(_) | None => Err(Probleme::new(Code::BoucleTourSansAttente)),
                }
            }
        }
    }

    /// L'arrêt du serveur : chaque tour qui attend le modèle ou sa réponse est arrêté, puis attendu (il écrit sa fin).
    /// Les autres (une question, une création, un outil) sont repris au lancement (`au_lancement`).
    pub async fn fermer(&self) {
        let mut vivants = self.vivants.lock().await.clone();
        vivants.retain(|v| matches!(v.etat(), EtatTour::Recu | EtatTour::Contexte | EtatTour::Modele));
        arreter_et_attendre(&vivants).await;
    }

    /// Un tour travaille, sans attendre l'utilisateur ni la file (lui-même ou un sous-agent qu'il attend) : dans
    /// `conversation`, ou n'importe où. Entre deux réponses du modèle aussi : la file de travail, elle, n'en dit rien.
    pub async fn travaille(&self, conversation: Option<&str>) -> bool {
        self.au_travail(conversation, |_| true).await
    }

    /// De même, sans les sous-agents en fond : supprimer leur conversation les arrête, ils ne la retiennent pas.
    pub async fn repond(&self, conversation: Option<&str>) -> bool {
        self.au_travail(conversation, |vivant| !vivant.en_fond()).await
    }

    /// Une autre conversation que `conversation` est au modèle, sa réponse ou l'un de ses sous-agents.
    pub async fn au_modele_ailleurs(&self, conversation: &str) -> bool {
        let ailleurs = |vivant: &Vivant| !vivant.est_de(Some(conversation)) && vivant.etat() == EtatTour::Modele;
        self.au_travail(None, ailleurs).await
    }

    async fn au_travail(&self, conversation: Option<&str>, compte: impl Fn(&Vivant) -> bool) -> bool {
        let vivants = self.vivants.lock().await;
        let attend = |v: &Vivant| {
            v.etat().attend()
                || vivants
                    .iter()
                    .any(|fils| fils.attendu_par() == Some(v.conversation.as_str()) && fils.etat().attend())
        };
        vivants
            .iter()
            .any(|v| v.travaille_pour(conversation) && !attend(v) && compte(v))
    }

    /// Un tour de `conversation` (ou d'un de ses sous-agents) n'est pas fini, qu'il travaille ou qu'il attende.
    pub async fn pas_fini(&self, conversation: &str) -> bool {
        let vivants = self.vivants.lock().await;
        vivants.iter().any(|v| v.travaille_pour(Some(conversation)))
    }

    /// `conversation` (ou toutes) part à la corbeille : son tour qui attend une réponse finit d'abord. Il la
    /// réécrivait à sa fin, et elle en revenait.
    pub async fn arreter_avant_la_corbeille(&self, conversation: Option<&str>) {
        let mut vivants = self.vivants.lock().await.clone();
        vivants.retain(|v| v.travaille_pour(conversation));
        arreter_et_attendre(&vivants).await;
    }
}
