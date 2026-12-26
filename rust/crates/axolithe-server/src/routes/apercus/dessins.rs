//! Les maquettes à vérifier : l'outil `preview` en demande une, une page d'Axolithe ouverte la prend, l'ouvre dans un cadre
//! invisible et rend ce qu'elle a vu (`public/chat/apercu/dessin.mjs`). Le serveur n'a pas de navigateur : sans page,
//! la maquette est gardée et montrée, mais pas vérifiée.
//!
//! Une demande n'est prise qu'une fois : une page qu'elle gèle ne la retrouve pas en se rechargeant.

use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::time::Duration;

use axolithe_core::evenements::Genre;
use axolithe_core::{Annulation, Code, Probleme};
use axolithe_outils::apercu::releve::Releve;
use axolithe_outils::apercu::voisins::Voisin;
use axolithe_outils::apercu::{Aveugle, Ecran, Gardee, Regard, Vitrine};
use axolithe_store::apercus::{self, Origine};
use futures_util::future::BoxFuture;
use serde_json::{Value, json};
use tokio::sync::oneshot;

use crate::etat::{Etat, Interieur};

/// Le temps qu'une page a pour la prendre, l'ouvrir et répondre.
const DELAI: Duration = Duration::from_secs(15);

struct EnAttente {
    prise: bool,
    retour: oneshot::Sender<Value>,
}

/// Les maquettes que le modèle attend de voir vérifiées, par identifiant.
#[derive(Default)]
pub struct Dessins(Mutex<HashMap<String, EnAttente>>);

/// Une demande, retirée quand plus personne ne l'attend.
struct Demandee<'a> {
    dessins: &'a Dessins,
    id: String,
}

impl Drop for Demandee<'_> {
    fn drop(&mut self) {
        self.dessins.attendus().remove(&self.id);
    }
}

impl Dessins {
    fn attendus(&self) -> MutexGuard<'_, HashMap<String, EnAttente>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn demander(&self) -> (Demandee<'_>, oneshot::Receiver<Value>) {
        let (retour, recu) = oneshot::channel();
        let id = uuid::Uuid::new_v4().to_string();
        self.attendus().insert(id.clone(), EnAttente { prise: false, retour });
        (Demandee { dessins: self, id }, recu)
    }

    /// Une page prend la demande ; faux : une autre l'a déjà, ou plus personne ne l'attend.
    pub(super) fn prendre(&self, id: &str) -> bool {
        self.attendus()
            .get_mut(id)
            .is_some_and(|attendue| !std::mem::replace(&mut attendue.prise, true))
    }

    /// Ce que la page qui l'a prise a vu ; faux : il n'était plus attendu.
    pub(super) fn rendre(&self, id: &str, vu: Value) -> bool {
        let mut attendus = self.attendus();
        if !attendus.get(id).is_some_and(|attendue| attendue.prise) {
            return false;
        }
        attendus
            .remove(id)
            .is_some_and(|attendue| attendue.retour.send(vu).is_ok())
    }
}

/// Les versions d'une conversation, et les pages ouvertes pour les vérifier.
pub struct VitrineDuServeur {
    etat: Weak<Interieur>,
    conversation: String,
}

fn du_store(ecran: Ecran) -> apercus::Ecran {
    apercus::Ecran {
        largeur: ecran.largeur,
        hauteur: ecran.hauteur,
    }
}

impl VitrineDuServeur {
    pub fn new(etat: &Etat, conversation: &str) -> Arc<Self> {
        Arc::new(Self {
            etat: etat.faible(),
            conversation: conversation.to_string(),
        })
    }

    async fn garder_ici(
        &self,
        chemin: &Path,
        contenu: Vec<u8>,
        voisins: Vec<Voisin>,
        ecran: Ecran,
    ) -> Result<Gardee, Probleme> {
        let etat = Etat::depuis(&self.etat).ok_or_else(|| Probleme::new(Code::ApplicationFermeture))?;
        let (id, chemin) = (self.conversation.clone(), chemin.to_path_buf());
        let version = super::sur_le_disque(&etat, move |historique| {
            let (ecran, origine) = (du_store(ecran), Origine::Montree);
            apercus::garder(historique, &id, &chemin, &contenu, &voisins, ecran, origine)
        })
        .await?;
        super::dire(&etat, &self.conversation);
        Ok(Gardee {
            numero: version.numero,
            version: version.version,
        })
    }

    async fn regarder_ici(&self, gardee: Gardee, ecran: Ecran, annulation: &Annulation) -> Result<Regard, Aveugle> {
        let etat = Etat::depuis(&self.etat).ok_or(Aveugle::SansReponse)?;
        if !etat.fil.est_suivi() {
            return Err(Aveugle::SansPage);
        }
        let (demandee, recu) = etat.dessins.demander();
        etat.fil.publier(
            Genre::Apercu,
            json!({
                "id": demandee.id,
                "conversationId": self.conversation,
                "numero": gardee.numero,
                "largeur": ecran.largeur,
                "hauteur": ecran.hauteur,
                "adresse": super::adresse(&etat, &self.conversation, gardee.numero),
            }),
        );
        let vu = tokio::select! {
            vu = tokio::time::timeout(DELAI, recu) => vu,
            () = annulation.annulee() => return Err(Aveugle::SansReponse),
        };
        let Ok(Ok(vu)) = vu else {
            return Err(Aveugle::SansReponse);
        };
        match vu["etat"].as_str() {
            Some("vue") => {}
            Some("arretee") => return Err(Aveugle::Arretee),
            Some("partie") => return Err(Aveugle::Partie),
            Some("cachee") => return Err(Aveugle::Cachee),
            _ => return Err(Aveugle::SansReponse),
        }
        Ok(Regard {
            releve: Releve::lire(&vu["releve"]),
            image: self.garder_l_image(&etat, gardee, ecran, &vu).await,
        })
    }

    /// L'image que la page a prise, gardée avec la version ; ou pourquoi il n'y en a pas.
    async fn garder_l_image(
        &self,
        etat: &Etat,
        gardee: Gardee,
        ecran: Ecran,
        vu: &Value,
    ) -> Result<std::path::PathBuf, String> {
        let Some(image) = vu["image"].as_str().filter(|image| !image.is_empty()) else {
            // (L'erreur vient de la page où tourne la maquette : une ligne, et courte.)
            let raison: String = vu["erreur"].as_str().unwrap_or("not drawn").chars().take(200).collect();
            return Err(raison.split_whitespace().collect::<Vec<_>>().join(" "));
        };
        let (id, numero, image) = (self.conversation.clone(), gardee.numero, image.to_string());
        super::sur_le_disque(etat, move |historique| {
            apercus::garder_l_image(historique, &id, numero, du_store(ecran), &image)
        })
        .await
        .inspect(|_| super::dire(etat, &self.conversation))
        .map_err(|probleme| probleme.texte())
    }
}

impl Vitrine for VitrineDuServeur {
    fn garder<'a>(
        &'a self,
        chemin: &'a Path,
        contenu: Vec<u8>,
        voisins: Vec<Voisin>,
        ecran: Ecran,
    ) -> BoxFuture<'a, Result<Gardee, Probleme>> {
        Box::pin(self.garder_ici(chemin, contenu, voisins, ecran))
    }

    fn regarder<'a>(
        &'a self,
        gardee: Gardee,
        ecran: Ecran,
        annulation: &'a Annulation,
    ) -> BoxFuture<'a, Result<Regard, Aveugle>> {
        Box::pin(self.regarder_ici(gardee, ecran, annulation))
    }
}
