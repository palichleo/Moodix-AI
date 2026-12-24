//! Les séries : plusieurs images demandées en un appel (`next`, `endSeries`, `#owe`, `#settle`, `#chatBack` de
//! lib/tool-runtime.mjs). L'image suivante est l'appel du modèle avec son prompt suivant, sans redemander au modèle ;
//! entre deux images, le modèle de chat local reste hors de la carte, et revient après la dernière, quand la série
//! s'arrête, ou quand aucune image ne suit pendant une minute (la page partie).

use std::collections::VecDeque;
use std::time::Instant;

use serde_json::{Value, json};

use moodix_core::{Code, Probleme};

use crate::createur::{Createur, Serie};
use crate::demande::Contexte;
use crate::proposition::{self, Depart, PlaceEnSerie, Proposition, Vie};

/// Le plus grand entier que la page lit sans le changer : une graine n'est jamais plus grande.
const GRAINE_MAX: u64 = 9_007_199_254_740_991;

impl Createur {
    /// L'image suivante d'une série (`next`) : proposée comme celle du modèle, avec sa propre graine. La dernière finit
    /// la série.
    pub async fn suivante(&self, serie: &str) -> Result<Value, Probleme> {
        self.ouvert()?;
        // Le modèle de chat qui revient (la page tardait) : l'image suivante l'attend.
        drop(self.0.retour.lock().await);
        let gardee = self.etat().series.iter().find(|s| s.id == serie && s.reste()).cloned();
        let Some(gardee) = gardee else {
            return Err(Probleme::new(Code::SerieTermineeOuExpiree));
        };
        let vue = if gardee.meme {
            self.la_meme(&gardee).await?
        } else {
            let proposee = self.au_prompt_suivant(&gardee).await?;
            self.comme_la_precedente(serie, proposee).await?
        };
        let id = vue
            .get("requestId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let (place, seule) = {
            let mut etat = self.etat();
            let (rang, total, convenue) = match etat.series.iter_mut().find(|s| s.id == serie) {
                Some(s) => {
                    s.prompts.pop_front();
                    s.rang += 1;
                    (s.rang, s.total, s.convenue)
                }
                None => (gardee.rang + 1, gardee.total, gardee.convenue),
            };
            etat.series.retain(|s| s.id != serie || s.reste());
            let place = PlaceEnSerie {
                serie: serie.to_string(),
                rang,
                total,
                meme: gardee.meme,
            };
            let mut seule = false;
            if let Some(p) = etat.proposition(&id) {
                p.serie = Some(place.clone());
                if convenue && (gardee.meme || p.depart != Depart::Retenue) {
                    p.depart = Depart::Suit;
                }
                seule = p.depart.seule();
            }
            (place, seule)
        };
        if self.etat().du.as_deref() == Some(serie) {
            self.devoir(serie);
        }
        let mut vue = vue;
        if let Some(objet) = vue.as_object_mut() {
            objet.insert("autoAllow".into(), json!(seule));
            objet.insert("series".into(), place.vue());
        }
        Ok(vue)
    }

    /// La même création, faite `nombre` fois (« × 3 » de sa carte) ; une fois : sa série est défaite.
    pub(crate) fn repeter(&self, proposition: &mut Proposition, nombre: usize) -> Result<(), Probleme> {
        if !crate::choix::se_repete(proposition) {
            return Err(Probleme::new(Code::NombrePasIci));
        }
        if let Some(avant) = proposition.serie.take() {
            self.etat().series.retain(|s| s.id != avant.serie);
        }
        if nombre <= 1 {
            return Ok(());
        }
        let id = uuid::Uuid::new_v4().to_string();
        self.garder_la_serie(Serie {
            id: id.clone(),
            appel: proposition.appel.clone(),
            conversation: proposition.conversation.clone(),
            tour: proposition.tour.clone(),
            messages: Vec::new(),
            styles: Vec::new(),
            citees: Vec::new(),
            gardes: proposition.gardes,
            a_la_main: proposition.a_la_main,
            prompts: VecDeque::new(),
            rang: 1,
            total: nombre,
            creee: Instant::now(),
            convenue: false,
            meme: true,
        });
        proposition.serie = Some(PlaceEnSerie {
            serie: id,
            rang: 1,
            total: nombre,
            meme: true,
        });
        Ok(())
    }

    /// L'image suivante d'une série prend ce que l'utilisateur a changé sur la carte de la précédente (son modèle, sa
    /// taille, ses LoRA…) ; le prompt et la graine sont ceux d'une seule image. Ce qui ne se peut plus arrête la série :
    /// un réglage choisi ne change jamais en silence.
    async fn comme_la_precedente(&self, serie: &str, proposee: Value) -> Result<Value, Probleme> {
        let modifs: Vec<Value> = self
            .derniere_faite(serie)
            .map(|p| p.modifs)
            .unwrap_or_default()
            .into_iter()
            .map(|mut modif| {
                if let Some(modif) = modif.as_object_mut() {
                    modif.shift_remove("prompt");
                    modif.shift_remove("seed");
                }
                modif
            })
            .collect();
        let (reprise, entiere) = self
            .reprendre_les_modifs(proposee, &json!({ "modifs": modifs, "series": { "index": 2 } }))
            .await;
        if !entiere {
            let _ = self.arreter(reprise.get("requestId").and_then(Value::as_str), None);
            return Err(Probleme::new(Code::SerieTermineeOuExpiree));
        }
        Ok(reprise)
    }

    /// La dernière création acceptée de cette série.
    fn derniere_faite(&self, serie: &str) -> Option<Proposition> {
        self.etat()
            .faites
            .iter()
            .rev()
            .find(|p| p.serie.as_ref().is_some_and(|place| place.serie == serie))
            .cloned()
    }

    /// La création acceptée d'une série « × 3 », proposée de nouveau telle quelle avec sa graine à elle : la suivante de
    /// celle que l'utilisateur a choisie, une autre tirée sinon.
    async fn la_meme(&self, serie: &Serie) -> Result<Value, Probleme> {
        let Some(mut meme) = self.derniere_faite(&serie.id) else {
            return Err(Probleme::new(Code::SerieTermineeOuExpiree));
        };
        let workflow = self.monde().lire_workflow(meme.workflow.id().to_string()).await?;
        if workflow.empreinte() != meme.empreinte {
            return Err(Probleme::new(Code::WorkflowChangeDepuis));
        }
        let choisie = meme.graine_donnee || meme.changes.contains_key("seed");
        let graine = moodix_agent::valeur::entier_sur(meme.parametres().get("seed"))
            .and_then(|g| u64::try_from(g).ok())
            .filter(|g| choisie && *g < GRAINE_MAX)
            .map_or_else(|| (uuid::Uuid::new_v4().as_u128() as u64) & GRAINE_MAX, |g| g + 1);
        meme.travail["parameters"]["seed"] = json!(graine);
        meme.travail["id"] = json!(uuid::Uuid::new_v4().to_string());
        meme.graine_de_base = Some(json!(graine));
        if meme.changes.contains_key("seed") {
            meme.changes.insert("seed".into(), json!(graine));
        }
        meme.id = uuid::Uuid::new_v4().to_string();
        meme.jeton = uuid::Uuid::new_v4().to_string();
        meme.creee = Instant::now();
        meme.vie = Vie::Proposee;
        let vue = proposition::vue(&mut meme, self.monde(), &self.monde().familles(), true);
        self.etat().garder(meme);
        Ok(vue)
    }

    /// L'image du prompt suivant d'une série, proposée comme celle du modèle.
    async fn au_prompt_suivant(&self, gardee: &Serie) -> Result<Value, Probleme> {
        let mut arguments = Self::arguments_de(&gardee.appel)?;
        arguments.shift_remove("series");
        arguments.insert(
            "prompt".into(),
            json!(gardee.prompts.front().cloned().unwrap_or_default()),
        );
        // La série reste du modèle de sa dernière image : un autre, choisi par défaut depuis, ne prend pas sa place en
        // silence. Changé sur sa carte, c'est ce changement qui la suit (`comme_la_precedente`).
        if let Some(faite) = self.derniere_faite(&gardee.id)
            && !faite.modifs.iter().any(|modif| modif.get("workflow").is_some())
        {
            arguments.insert("workflow".into(), json!(faite.workflow.id()));
        }
        let mut appel = gardee.appel.clone();
        appel["function"]["arguments"] = json!(moodix_core::json::ecrire(&Value::Object(arguments)));
        self.proposer(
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
        .await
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
