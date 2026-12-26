//! La place d'une création du Chat dans la file : la carte en fait une à la fois, d'où qu'elle vienne. Son tour l'attend
//! et la conduit lui-même ; son billet, en mémoire, la montre avec les autres et retient la suivante. Axolithe fermé, le
//! tour repris dit ce qu'il en est (`axolithe-boucle`).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::time::Duration;

use axolithe_boucle::creations::{Confiee, PlaceEnFile};
use axolithe_store::file_creations::{self, EtatDeLigne, Ligne};
use axolithe_store::instants;
use futures_util::FutureExt;
use futures_util::future::BoxFuture;
use serde_json::{Value, json};
use tokio::sync::Notify;

use crate::etat::{Etat, Interieur};

/// Le temps laissé à la file pour s'écrire quand Axolithe se ferme.
const FERMETURE: Duration = Duration::from_secs(3);

/// Une création du Chat, qui attend son tour ou se crée.
#[derive(Debug, Clone)]
pub struct Billet {
    pub id: String,
    pub conversation: String,
    pub projet: String,
    /// L'appel sous lequel sa prise se range.
    pub appel: String,
    pub media: String,
    pub modele: String,
    pub prompt: String,
    pub cree_le: String,
    /// Son tour est venu : elle se crée.
    pub passe: bool,
    /// L'image suivante d'une série : elle passe devant ce qui attend, la série ne se coupe pas.
    suite: bool,
}

impl Billet {
    /// Celui de cette proposition.
    pub(super) fn de(demande: &Value, conversation: &str, projet: &str) -> Billet {
        let dit = |cle: &str| demande.get(cle).and_then(Value::as_str).unwrap_or_default().to_string();
        Billet {
            id: uuid::Uuid::new_v4().to_string(),
            conversation: conversation.into(),
            projet: projet.into(),
            appel: demande
                .pointer("/call/id")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .into(),
            media: super::media_de(demande),
            modele: dit("workflowName"),
            prompt: super::prompt_de(demande, &Value::Null),
            cree_le: instants::maintenant(),
            passe: false,
            suite: demande
                .pointer("/series/index")
                .and_then(Value::as_u64)
                .is_some_and(|rang| rang > 1),
        }
    }

    pub(super) fn element(&self, travail: Option<&Value>) -> Value {
        let mut element = json!({
            "id": self.id,
            "etat": if self.passe { "encours" } else { "attend" },
            "conversationId": self.conversation,
            "projet": self.projet,
            "callId": self.appel,
            "media": self.media,
            "workflowName": self.modele,
            "prompt": self.prompt,
            "origine": "chat",
            // Sa réponse tourne encore : elle s'arrête ou se refuse là, pas dans la file.
            "tour": true,
            "creeLe": self.cree_le,
        });
        if self.passe
            && let Some(travail) = travail
        {
            element["jobId"] = travail.clone();
        }
        element
    }
}

/// Ce que la file tient en mémoire : les billets du Chat, ce qui la réveille.
#[derive(Default)]
pub struct ACreer {
    billets: Mutex<Vec<Billet>>,
    pub(super) reveil: Arc<Notify>,
    /// Une seule décision de départ à la fois, d'une ligne ou d'un billet.
    pub(super) depart: tokio::sync::Mutex<()>,
    /// La tâche qui la fait avancer (`pompe`).
    pompe: Mutex<Option<tokio::task::JoinHandle<()>>>,
    /// Une création que sa réponse vient de lui laisser, déjà partie : sa ligne et son travail, que la `pompe` va suivre.
    partie: Mutex<Option<(Ligne, String)>>,
    /// L'utilisateur a demandé quelque chose à la file depuis ce lancement.
    geste: AtomicBool,
}

impl ACreer {
    fn tenir(&self) -> MutexGuard<'_, Vec<Billet>> {
        self.billets.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn billets(&self) -> Vec<Billet> {
        self.tenir().clone()
    }

    pub(super) fn un_geste_fait(&self) {
        self.geste.store(true, Ordering::Relaxed);
    }

    pub(super) fn un_geste(&self) -> bool {
        self.geste.load(Ordering::Relaxed)
    }

    pub fn reveiller(&self) {
        self.reveil.notify_one();
    }

    pub(super) fn prendre_la_partie(&self) -> Option<(Ligne, String)> {
        self.partie.lock().unwrap_or_else(PoisonError::into_inner).take()
    }

    pub(super) fn suivre(&self, pompe: tokio::task::JoinHandle<()>) {
        *self.pompe.lock().unwrap_or_else(PoisonError::into_inner) = Some(pompe);
    }

    /// Axolithe se ferme, la création en cours arrêtée : elle est remise en attente avant la fermeture de la base.
    pub async fn fermer(&self) {
        self.reveiller();
        let pompe = self.pompe.lock().unwrap_or_else(PoisonError::into_inner).take();
        if let Some(pompe) = pompe
            && tokio::time::timeout(FERMETURE, pompe).await.is_err()
        {
            tracing::warn!("arrêt sans attendre la file des créations");
        }
    }
}

/// La place d'une création du Chat, rendue quand elle est lâchée.
pub struct Place {
    etat: Weak<Interieur>,
    id: String,
}

/// Donne sa place à la création du Chat que `demande` propose.
pub async fn prendre(etat: &Etat, demande: &Value, conversation: &str, projet: &str) -> Place {
    let billet = Billet::de(demande, conversation, projet);
    let place = Place {
        etat: etat.faible(),
        id: billet.id.clone(),
    };
    etat.a_creer.tenir().push(billet);
    place
}

impl PlaceEnFile for Place {
    fn a_son_tour(&self) -> BoxFuture<'_, bool> {
        self.passer().boxed()
    }

    fn confier(&self, confiee: Confiee, travail: Option<String>) -> BoxFuture<'_, bool> {
        async move {
            let Some(etat) = Etat::depuis(&self.etat) else {
                return false;
            };
            let _depart = etat.a_creer.depart.lock().await;
            // Axolithe se ferme : la réponse qui la conduit l'arrête et le dit.
            if travail.is_some() && etat.arret.est_annulee() {
                return false;
            }
            let mienne = |b: &Billet| b.id == self.id && b.passe == travail.is_some();
            let Some(billet) = etat.a_creer.billets().into_iter().find(mienne) else {
                return false;
            };
            let ligne = match super::chat::recevoir(&etat, billet, confiee).await {
                Ok(ligne) => ligne,
                Err(probleme) => {
                    tracing::warn!("création du Chat non confiée à la file : {probleme}");
                    return false;
                }
            };
            if let Some(travail) = travail {
                let mut partie = etat.a_creer.partie.lock().unwrap_or_else(PoisonError::into_inner);
                *partie = Some((ligne, travail));
            }
            etat.a_creer.tenir().retain(|b| b.id != self.id);
            etat.a_creer.reveiller();
            true
        }
        .boxed()
    }

    fn dire(&self) -> BoxFuture<'_, ()> {
        async move {
            if let Some(etat) = Etat::depuis(&self.etat) {
                super::dire(&etat).await;
            }
        }
        .boxed()
    }
}

impl Place {
    /// Est-ce son tour ? Rien ne se crée, et rien de demandé avant elle n'attend (une file en pause ne la retient pas).
    async fn passer(&self) -> bool {
        let Some(etat) = Etat::depuis(&self.etat) else {
            return true;
        };
        let _depart = etat.a_creer.depart.lock().await;
        let billets = etat.a_creer.billets();
        let Some(rang) = billets.iter().position(|b| b.id == self.id) else {
            return true;
        };
        let moi = &billets[rang];
        if moi.passe {
            return true;
        }
        if super::pompe::une_creation_se_fait(&etat) || billets.iter().any(|b| b.passe) || (rang > 0 && !moi.suite) {
            return false;
        }
        let (cree_le, suite, conversation) = (moi.cree_le.clone(), moi.suite, moi.conversation.clone());
        let media = moi.media.clone();
        // Une file que l'annonce d'une mise à jour retient non plus : la réponse en cours finit.
        let annoncee = etat.mises_a_jour.annoncee();
        let retenue = etat
            .base
            .faire(move |connexion| {
                let pause = annoncee || file_creations::en_pause(connexion)?;
                Ok(file_creations::toutes(connexion)?.iter().any(|l| match l.etat {
                    EtatDeLigne::EnCours => true,
                    EtatDeLigne::Attend => !suite && !pause && l.cree_le <= cree_le,
                    EtatDeLigne::Echec => false,
                }))
            })
            .await
            .unwrap_or(false);
        if retenue || super::pompe::une_reponse_d_abord(&etat, &media, &conversation).await {
            return false;
        }
        if let Some(billet) = etat.a_creer.tenir().iter_mut().find(|b| b.id == self.id) {
            billet.passe = true;
        }
        true
    }
}

impl Drop for Place {
    fn drop(&mut self) {
        let Some(etat) = Etat::depuis(&self.etat) else { return };
        etat.a_creer.tenir().retain(|billet| billet.id != self.id);
        if let Ok(fil) = tokio::runtime::Handle::try_current() {
            fil.spawn(async move { super::dire(&etat).await });
        }
    }
}
