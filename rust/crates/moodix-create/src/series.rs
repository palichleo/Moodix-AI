//! Les séries : plusieurs images demandées en un appel (`next`, `endSeries`, `#owe`, `#settle`, `#chatBack` de
//! lib/tool-runtime.mjs). L'image suivante est l'appel du modèle avec son prompt suivant, sans redemander au modèle ;
//! entre deux images, le modèle de chat local reste hors de la carte, et revient après la dernière, quand la série
//! s'arrête, ou quand aucune image ne suit pendant une minute (la page partie).

use serde_json::{Value, json};

use moodix_core::{Code, Probleme};

use crate::createur::Createur;
use crate::demande::Contexte;
use crate::proposition::{Depart, PlaceEnSerie};

impl Createur {
    /// L'image suivante d'une série (`next`) : proposée comme celle du modèle, avec sa propre graine. La dernière finit
    /// la série.
    pub async fn suivante(&self, serie: &str) -> Result<Value, Probleme> {
        self.ouvert()?;
        // Le modèle de chat qui revient (la page tardait) : l'image suivante l'attend.
        drop(self.0.retour.lock().await);
        let gardee = self
            .etat()
            .series
            .iter()
            .find(|s| s.id == serie && !s.prompts.is_empty())
            .cloned();
        let Some(gardee) = gardee else {
            return Err(Probleme::new(Code::SerieTermineeOuExpiree));
        };
        let mut arguments = Self::arguments_de(&gardee.appel)?;
        arguments.shift_remove("series");
        arguments.insert(
            "prompt".into(),
            json!(gardee.prompts.front().cloned().unwrap_or_default()),
        );
        let mut appel = gardee.appel.clone();
        appel["function"]["arguments"] = json!(moodix_core::json::ecrire(&Value::Object(arguments)));
        let vue = self
            .proposer(
                &[appel],
                Contexte {
                    conversation: gardee.conversation.clone(),
                    tour: gardee.tour.clone(),
                    messages: gardee.messages.clone(),
                    styles: Some(Value::Array(gardee.styles.clone())),
                    citees: gardee.citees.clone(),
                    gardes: gardee.gardes,
                    suite_de_serie: true,
                    a_la_main: gardee.a_la_main,
                    ..Contexte::default()
                },
            )
            .await?;
        let id = vue
            .get("requestId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let (rang, total, seule) = {
            let mut etat = self.etat();
            let (rang, total, convenue) = match etat.series.iter_mut().find(|s| s.id == serie) {
                Some(s) => {
                    s.prompts.pop_front();
                    s.rang += 1;
                    (s.rang, s.total, s.convenue)
                }
                None => (gardee.rang + 1, gardee.total, gardee.convenue),
            };
            etat.series.retain(|s| s.id != serie || !s.prompts.is_empty());
            let mut seule = false;
            if let Some(p) = etat.proposition(&id) {
                p.serie = Some(PlaceEnSerie {
                    serie: serie.to_string(),
                    rang,
                    total,
                });
                if convenue && p.depart != Depart::Retenue {
                    p.depart = Depart::Suit;
                }
                seule = p.depart.seule();
            }
            (rang, total, seule)
        };
        if self.etat().du.as_deref() == Some(serie) {
            self.devoir(serie);
        }
        let mut vue = vue;
        if let Some(objet) = vue.as_object_mut() {
            objet.insert("autoAllow".into(), json!(seule));
            objet.insert("series".into(), json!({ "id": serie, "index": rang, "total": total }));
        }
        Ok(vue)
    }

    /// La page dit qu'une série s'arrête avant sa dernière image (`endSeries`) : ses prompts sont oubliés, et le modèle
    /// de chat que ses images laissaient hors de la carte revient ; la réponse l'attend.
    pub async fn finir_serie(&self, serie: &str) -> Value {
        if serie.is_empty() {
            return json!({ "ended": false });
        }
        let finie = {
            let mut etat = self.etat();
            let avant = etat.series.len();
            etat.series.retain(|s| s.id != serie);
            avant != etat.series.len()
        };
        if self.etat().du.as_deref() == Some(serie) {
            self.attendre_la_fin().await;
            if self.etat().du.as_deref() == Some(serie) {
                self.retour_du_chat().await;
            }
        }
        // Un retour déjà en route (le temps passé) : la réponse l'attend aussi, la page peut écrire au modèle ensuite.
        drop(self.0.retour.lock().await);
        json!({ "ended": finie })
    }

    /// Le modèle de chat reste hors de la carte pour cette série (`#owe`) ; sans image pendant une minute, il revient.
    pub(crate) fn devoir(&self, serie: &str) {
        let numero = {
            let mut etat = self.etat();
            etat.du = Some(serie.to_string());
            etat.du_numero += 1;
            etat.du_numero
        };
        let createur = self.clone();
        let attente = self.options().entre_deux_images;
        let serie = serie.to_string();
        tokio::spawn(async move {
            tokio::time::sleep(attente).await;
            let (encore, active) = {
                let etat = createur.etat();
                (etat.du_numero == numero, etat.active())
            };
            if !encore {
                return;
            }
            if active {
                createur.devoir(&serie);
            } else {
                createur.retour_du_chat().await;
            }
        });
    }

    /// Le modèle de chat de retour sur la carte après une série arrêtée avant sa dernière image (`#chatBack`) : le
    /// moteur rend la carte, puis le modèle redémarre. Rien quand il a été redémarré entre-temps, ni sous une
    /// création, dont la fin décide.
    pub(crate) async fn retour_du_chat(&self) {
        {
            let mut etat = self.etat();
            if etat.du.is_none() {
                return;
            }
            etat.du = None;
            etat.du_numero += 1;
        }
        let _retour = self.0.retour.lock().await;
        let libre = || !self.ferme() && !self.active() && self.monde().chat().local() && self.monde().chat().arrete();
        if !libre() {
            return;
        }
        self.rendre_la_carte().await;
        if !libre() {
            return;
        }
        let _ = self.monde().chat().reprendre(true).await;
    }
}
