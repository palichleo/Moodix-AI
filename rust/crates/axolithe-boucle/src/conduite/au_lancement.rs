//! Au lancement, chaque tour laissé ouvert par un arrêt : relu, puis repris là où il attendait l'utilisateur, fini sur ce qu'il avait
//! fait, ou dit interrompu. Ce qu'il reprend se décide une fois (`quoi_reprendre`) ; un module par cas.

mod creation;
mod effet;
mod proposition;
mod question;

use std::collections::HashSet;

use serde_json::Value;

use super::personnage::Pas;
use super::{Arret, Boucle, Conduite, Vivant, reprise, sous_agents, suite};
use crate::etapes::Carnet;
use crate::tour::{Attente, Donnees, Effet, EnCours, EtatTour, Personnage};
use axolithe_agent::transcription;
use axolithe_core::{Code, Probleme};
use axolithe_store::{conversations, tours};

/// Ce qu'un tour laissé ouvert reprend.
enum AReprendre {
    /// Il attendait l'utilisateur : il attend encore.
    Attente(Attend),
    /// Une création acceptée avant l'arrêt : ses prises, rangées au lancement, sont retrouvées par son appel.
    Creation {
        appel: String,
        demande: Value,
        prises: Vec<Value>,
    },
    /// Rien n'attend plus. L'effet commencé, s'il y en a un, a peut-être laissé sa trace.
    Rien(Option<Effet>),
}

/// Ce que l'utilisateur a encore à décider.
enum Attend {
    /// Un personnage mis dans une vidéo : il reprend à son étape (son image à vérifier, sa proposition refaite) ; la
    /// prise faite avant l'arrêt est retrouvée par son appel.
    Personnage(Box<Personnage>, Pas),
    /// « Générer », sur une proposition.
    Proposition { appel: String, demande: Value },
    /// Une question sur des prises.
    Question { appel: String },
    /// Un accord, ou « Continuer ? » : la question se remontre, rien d'autre ne se fait.
    Accord {
        appel: String,
        question: Value,
        en_cours: Option<EnCours>,
    },
}

impl Boucle {
    /// Au lancement, chaque tour laissé ouvert par un arrêt ou un plantage : l'effet commencé retrouvé par sa trace
    /// (sinon son appel reçoit « restée sans suite »), ce qui avait été reçu gardé, le tour dit interrompu. Une
    /// question qui attendait l'utilisateur attend encore. Rend le nombre de tours repris.
    pub async fn au_lancement(&self) -> Result<usize, Probleme> {
        // Un message pris dans la boîte mais jamais écrit (le serveur coupé entre les deux) attend de nouveau.
        self.services
            .base
            .faire(|connexion| axolithe_store::arrivees::remettre(connexion))
            .await?;
        let lignes = self.services.base.faire(|connexion| tours::ouverts(connexion)).await?;
        let nombre = lignes.len();
        for ligne in &lignes {
            // Ce qu'un sous-agent changeait est gardé avec la réponse qui l'a lancé.
            let la = sous_agents::principale_de(&self.services, &ligne.conversation).await;
            self.regler_les_changements(&la).await;
        }
        let coupes = lignes.iter().map(|ligne| ligne.conversation.clone()).collect();
        for ligne in lignes {
            if let Err(probleme) = self.reprendre(ligne, &coupes).await {
                tracing::warn!("Tour non repris : {probleme}");
            }
        }
        Ok(nombre)
    }

    async fn reprendre(&self, ligne: tours::Ligne, coupes: &HashSet<String>) -> Result<(), Probleme> {
        let etat = EtatTour::depuis(&ligne.etat).unwrap_or(EtatTour::Interrompu);
        let dossier = self.services.historique_dossier.clone();
        let conversation = ligne.conversation.clone();
        let lue = self
            .services
            .base
            .faire(
                move |connexion| match conversations::lire(connexion, &dossier, &conversation) {
                    Ok(lue) => Ok(Some(lue)),
                    Err(probleme) if probleme.code == Code::ConversationOuImageIntrouvable => Ok(None),
                    Err(probleme) => Err(probleme),
                },
            )
            .await?;
        // Une ligne abîmée ne se reprend pas ; elle finit quand même, sans quoi elle resterait ouverte pour toujours.
        let mut donnees: Donnees = serde_json::from_value(ligne.json.clone()).unwrap_or_else(|erreur| {
            tracing::warn!("Tour illisible, dit interrompu : {erreur}");
            let projet = lue.as_ref().and_then(|lue| lue["projectId"].as_str());
            Donnees {
                projet: projet.unwrap_or(axolithe_store::projets::INBOX).to_string(),
                ..Donnees::default()
            }
        });
        let mut messages: Vec<Value> = lue
            .as_ref()
            .and_then(|lue| lue.get("messages"))
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        if let Err(probleme) = sous_agents::rendre_les_coupes(&self.services, &ligne, coupes, &mut messages).await {
            tracing::warn!("Sous-agents non relus après un arrêt : {probleme}");
        }
        let famille = sous_agents::reprendre_en_fond(&self.services, &ligne, &mut donnees, &messages)
            .await
            .unwrap_or_else(|probleme| {
                tracing::warn!("Sous-agent en fond non relu après un arrêt : {probleme}");
                None
            });
        let dernier = messages
            .iter()
            .rposition(axolithe_store::messages::ecrit_par_l_utilisateur);
        let appele = dernier.is_some_and(|rang| messages[rang..].iter().any(|m| m.get("tool_calls").is_some()));
        let tour = Vivant::neuf(
            (ligne.id.clone(), ligne.conversation.clone()),
            etat,
            donnees.clone(),
            famille,
            None,
        );
        let vivant = tour.0.clone();
        let carnet = Carnet::repris(&donnees.etapes, &messages[suite::debut(&messages)..]);
        let garde = |champ: &str| lue.as_ref().and_then(|lue| lue.get(champ));
        let mut conduite = Conduite {
            historique: lue.is_some(),
            consignes: garde("instructions").and_then(Value::as_str).map(str::to_string),
            messages,
            revision: garde("revision").and_then(Value::as_i64),
            cree_le: ligne.cree_le.clone(),
            carnet,
            appele,
            repris: true,
            ..Conduite::neuve(&self.services, tour, &self.vivants, &self.suivis)
        };
        let effet = ligne.en_cours.and_then(|effet| serde_json::from_value(effet).ok());
        match conduite.quoi_reprendre(etat, effet).await {
            AReprendre::Attente(attend) => {
                conduite.se_remettre_a_attendre(&attend);
                self.vivants.lock().await.push(vivant);
                tokio::spawn(async move {
                    let fin = conduite.attendre_encore(attend).await;
                    conduite.finir_par(fin).await;
                });
            }
            AReprendre::Creation { appel, demande, prises } => {
                conduite.finir_sur_ses_prises(&appel, &demande, &prises).await
            }
            AReprendre::Rien(effet) => conduite.finir_interrompu(effet).await,
        }
        Ok(())
    }
}

impl Conduite {
    /// Dans l'ordre : ce que l'utilisateur avait devant lui d'abord, puis ce qui s'était fait sans que le tour l'ait écrit.
    async fn quoi_reprendre(&mut self, etat: EtatTour, effet: Option<Effet>) -> AReprendre {
        let Donnees {
            personnage, attente, ..
        } = self.donnees();
        if let Some(personnage) = personnage {
            let pas = self
                .personnage_a_reprendre(&personnage, etat, attente.clone(), effet.clone())
                .await;
            if let Some(pas) = pas {
                return AReprendre::Attente(Attend::Personnage(Box::new(personnage), pas));
            }
        }
        if etat.attend()
            && let Some(Attente::Creation { appel, demande }) = &attente
            && !proposition::suite_de_serie(demande)
        {
            return AReprendre::Attente(Attend::Proposition {
                appel: appel.clone(),
                demande: demande.clone(),
            });
        }
        if let Some((appel, demande)) = creation::acceptee(effet.as_ref(), attente.as_ref()) {
            let prises = self
                .services
                .creations
                .prises_de_l_appel(&self.vivant.conversation, &appel)
                .await;
            if !prises.is_empty() {
                return AReprendre::Creation { appel, demande, prises };
            }
            self.sans_reponse(&appel, &demande);
        }
        if etat != EtatTour::Attente {
            return AReprendre::Rien(effet);
        }
        if let Some(Attente::SurPrises { appel, .. }) = attente {
            return AReprendre::Attente(Attend::Question { appel });
        }
        if self.historique
            && self.famille.as_ref().is_none_or(|famille| !famille.lien.renvoye())
            && let Some(attente) = &attente
            && let Some((question, en_cours)) = reprise::a_remontrer(attente, &self.messages)
        {
            return AReprendre::Attente(Attend::Accord {
                appel: attente.appel().to_string(),
                question,
                en_cours,
            });
        }
        AReprendre::Rien(effet)
    }

    /// Avant que la page le revoie : son appel est de nouveau ouvert, sa question de nouveau posée.
    fn se_remettre_a_attendre(&mut self, attend: &Attend) {
        match attend {
            Attend::Personnage(personnage, _) => self.rouvrir(&personnage.appel),
            Attend::Proposition { appel, .. } | Attend::Question { appel } => self.rouvrir(appel),
            Attend::Accord { appel, question, .. } => self.changer(|d| {
                d.attente = Some(Attente::Accord {
                    appel: appel.clone(),
                    demande: question.clone(),
                    reprise: None,
                });
            }),
        }
    }

    async fn attendre_encore(&mut self, attend: Attend) -> Result<(), Arret> {
        match attend {
            Attend::Personnage(personnage, pas) => self.reprendre_le_personnage(*personnage, pas).await,
            Attend::Proposition { appel, demande } => self.reprendre_la_proposition(&appel, &demande).await,
            Attend::Question { appel } => self.reprendre_l_attente(&appel).await,
            Attend::Accord {
                appel,
                question,
                en_cours,
            } => self.reprendre_l_accord(appel, question, en_cours).await,
        }
    }

    /// La conversation gardée pendant l'attente donnait à son appel ouvert le résultat « resté sans suite »
    /// (`closedCalls`) : il part, la réponse de l'utilisateur prend sa place.
    fn rouvrir(&mut self, appel: &str) {
        self.messages.retain(|message| {
            !(message["role"] == "tool"
                && message["tool_call_id"] == appel
                && message["content"]
                    .as_str()
                    .is_some_and(transcription::reste_sans_reponse))
        });
    }
}
