//! Ce qu'un tour écrit : sa ligne et sa conversation, ensemble ; la réponse du modèle et le résultat de ses appels, avant.

use serde_json::{Map, Value, json};

use super::{Conduite, suite};
use crate::evenement::EvenementTour;
use crate::passage;
use crate::tour::{Effet, EtatTour};
use axolithe_agent::transcription;
use axolithe_core::evenements::Genre as GenreEvenement;
use axolithe_core::{Code, Probleme};
use axolithe_store::recherche::citations;
use axolithe_store::souvenirs::a_retenir;
use axolithe_store::{Sql, conversations, tours};

impl Conduite {
    /// Écrit le tour (son état, l'effet commencé) et, s'il le faut, la conversation : dans une transaction.
    pub(super) async fn ecrire(
        &mut self,
        etat: EtatTour,
        en_cours: Option<&Effet>,
        conversation: bool,
    ) -> Result<(), Probleme> {
        let rapport = self.rapport_a_deposer(etat);
        let donnees = self.donnees();
        if conversation {
            // Les étapes finies depuis la dernière écriture rejoignent le message d'Axolithe, gardées avec lui.
            let debut = suite::debut(&self.messages);
            self.carnet.poser(&donnees.etapes, &mut self.messages[debut..]);
            // Le plan du tour aussi, sur son dernier message d'Axolithe.
            crate::taches::poser(&donnees.taches, &mut self.messages[debut..]);
        }
        let mut ligne = tours::Ligne {
            id: self.vivant.id.clone(),
            conversation: self.vivant.conversation.clone(),
            etat: etat.nom().into(),
            cree_le: self.cree_le.clone(),
            modifie_le: String::new(),
            en_cours: en_cours
                .map(serde_json::to_value)
                .transpose()
                .map_err(Probleme::interne)?,
            json: serde_json::to_value(&donnees).map_err(Probleme::interne)?,
        };
        let deja = self.revision.is_some();
        let gardee = conversation.then(|| {
            let mut entree = Map::new();
            entree.insert("id".into(), json!(self.vivant.conversation));
            let messages = if donnees.cachee {
                suite::sans_la_note(&self.messages)
            } else {
                &self.messages
            };
            entree.insert("messages".into(), Value::Array(a_garder(messages)));
            // Comme la page : une réponse qui n'a pas fini (arrêtée, en échec) reste « incomplète », sauf le modèle
            // jamais venu et le message resté sans réponse ; reprise après un arrêt du serveur, elle n'attend plus rien.
            let pas_finie = match &donnees.fin {
                Some(fin) if etat.fini() && !self.repris => !fin.complet && !fin.modele_absent && !fin.sans_reponse,
                Some(_) | None => !etat.fini(),
            };
            // Finie sur un message livré, resté sans réponse : il reste là, la page ne l'a plus pour le renvoyer.
            let livre = etat.fini()
                && self.livres
                && self
                    .messages
                    .last()
                    .is_some_and(axolithe_agent::valeur::ecrit_par_l_utilisateur);
            entree.insert("incomplete".into(), json!((pas_finie && !livre) || self.rendu));
            entree.insert("instructions".into(), json!(self.consignes.clone().unwrap_or_default()));
            entree.insert("projectId".into(), json!(self.projet));
            if let Some(revision) = self.revision {
                entree.insert("revision".into(), json!(revision));
            }
            entree
        });
        if let (false, Some(entree)) = (self.historique, &gardee) {
            self.vivant.garder_ceci(Value::Object(entree.clone()));
        }
        let a_ecrire = gardee.filter(|_| self.historique && !donnees.cachee);
        let dossier = self.services.historique_dossier.clone();
        // Les messages de la boîte que cette écriture met dans la conversation : ils partent de la boîte avec elle.
        let effaces = if conversation {
            self.a_effacer.clone()
        } else {
            Vec::new()
        };
        // La conversation d'un sous-agent dit sa parenté dès qu'elle est écrite : jamais montrée seule.
        let parente = self.famille.as_ref().map(|f| (f.parent.clone(), f.appel.clone()));
        let sous_agent = parente.is_some();
        // Finie, ses messages sont à lire par la mémoire : inscrits ici, un arrêt d'Axolithe n'en perd aucun.
        let a_retenir = if etat.fini() { donnees.a_retenir } else { 0 };
        let dehors = donnees.dehors.clone();
        let rendu = self.rendu;
        // Aucun message ne l'a lancée : une suite ne fait jamais revenir une conversation supprimée.
        let de_suite = !donnees.suites.is_empty();
        let ecrite = self
            .services
            .base
            .faire(move |connexion| {
                let transaction = connexion.transaction().sql()?;
                if let Some(etapes) = ligne.json.get_mut("etapes") {
                    citations::dans_un_tour(&transaction, etapes)?;
                }
                let resume = match a_ecrire {
                    Some(_) if de_suite && conversations::resume_de(&transaction, &ligne.conversation)?.is_none() => {
                        return Err(Probleme::new(Code::ConversationOuImageIntrouvable));
                    }
                    // Effacée pour de bon depuis : elle ne revient pas.
                    Some(_) if deja && !conversations::existe(&transaction, &ligne.conversation)? => {
                        return Err(Probleme::new(Code::ConversationOuImageIntrouvable));
                    }
                    Some(mut entree) => {
                        let options = conversations::Options {
                            onglet: "serveur".into(),
                            exiger_projet: true,
                        };
                        match conversations::enregistrer_dans(&transaction, &dossier, &entree, &options) {
                            // Changée ailleurs pendant le tour (ce qu'elle citait s'est effacé) : le tour, qui la conduit,
                            // l'écrit quand même. Aucune page n'y met de message d'ici là (`corbeille::enregistrer`).
                            Err(probleme) if probleme.code == Code::ConversationPerimee => {
                                tracing::info!("Conversation changée pendant un tour : le tour la récrit.");
                                let lue = conversations::resume_de(&transaction, &ligne.conversation)?;
                                entree.insert("revision".into(), lue.unwrap_or_default()["revision"].clone());
                                Some(conversations::enregistrer_dans(
                                    &transaction,
                                    &dossier,
                                    &entree,
                                    &options,
                                )?)
                            }
                            ecrite => Some(ecrite?),
                        }
                    }
                    None => None,
                };
                if let (Some((parent, appel)), Some(_)) = (&parente, &resume) {
                    axolithe_store::sous_agents::poser(&transaction, &ligne.conversation, parent, appel)?;
                }
                if a_retenir > 0 && resume.is_some() && axolithe_store::souvenirs::allumee(&transaction)? {
                    a_retenir::inscrire(&transaction, &ligne.conversation, a_retenir, rendu, &dehors)?;
                }
                tours::ecrire(&transaction, &ligne)?;
                axolithe_store::arrivees::effacer(&transaction, &effaces)?;
                if let Some(depot) = rapport {
                    let (la, agent) = (&depot.principale, &ligne.conversation);
                    axolithe_store::arrivees::deposer_un_rapport(
                        &transaction,
                        la,
                        agent,
                        &depot.rapport,
                        depot.rappelle,
                    )?;
                }
                transaction.commit().sql()?;
                axolithe_store::effacement::finir(connexion);
                Ok(resume)
            })
            .await;
        // Un sous-agent dont la conversation est partie avec la réponse qui l'avait lancé : ce qu'il écrivait encore aussi.
        if sous_agent && matches!(&ecrite, Err(probleme) if probleme.code == Code::ConversationOuImageIntrouvable) {
            let (dossier, id) = (
                self.services.historique_dossier.clone(),
                self.vivant.conversation.clone(),
            );
            let _ = tokio::task::spawn_blocking(move || conversations::effacer_dossier(&dossier, &id)).await;
        }
        // L'état ne se dit qu'une fois écrit : « fini » annoncé avant, le message suivant repartait d'une conversation
        // sans la dernière réponse. Un tour qui finit finit quand même si la base refuse.
        if ecrite.is_ok() || etat.fini() {
            self.vivant
                .etat
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .0 = etat;
        }
        let ecrite = ecrite?;
        if conversation {
            self.a_effacer.clear();
        }
        if let Some(resume) = &ecrite {
            self.revision = resume.get("revision").and_then(Value::as_i64);
        }
        if a_retenir > 0 {
            self.services.modeles.a_retenir();
        }
        if let Some(resume) = ecrite.as_ref().filter(|_| !sous_agent) {
            self.services.fil.publier(
                GenreEvenement::Conversation,
                json!({
                    "id": self.vivant.conversation,
                    "revision": self.revision,
                    "title": resume.get("title"),
                    "echec": resume.get("echec"),
                }),
            );
        }
        self.publier(EvenementTour::Etat {
            etat,
            tour: self.vivant.vue_de(etat, &donnees),
        });
        Ok(())
    }

    /// Une réponse du modèle que d'autres suivront dans ce tour, et ses appels, ajoutés à la conversation.
    pub(super) fn garder_la_reponse(&mut self, sortie: &passage::Sortie, appels: Vec<Value>) {
        let mut message = Map::new();
        message.insert("role".into(), json!("assistant"));
        message.insert("content".into(), json!(sortie.texte));
        if !sortie.raisonnement.is_empty() {
            message.insert("reasoning_content".into(), json!(sortie.raisonnement));
            if let Some(secondes) = self.reflexion {
                message.insert("reasoning_seconds".into(), json!(secondes));
            }
        }
        if !appels.is_empty() {
            self.vivant.appels().faits(&appels);
            message.insert("tool_calls".into(), json!(appels));
        }
        self.messages.push(Value::Object(message));
        self.reflexion = None;
        self.appele = true;
        self.changer(|d| {
            d.texte.clear();
            d.raisonnement.clear();
        });
    }

    /// Le résultat d'un appel, après lui (`JSON.stringify`).
    pub(super) fn resultat(&mut self, appel: &str, resultat: Value) {
        self.resultat_texte(appel, axolithe_core::json::ecrire(&resultat));
    }

    pub(super) fn resultat_texte(&mut self, appel: &str, contenu: String) {
        self.vivant.appels().resultat(appel, &contenu);
        self.messages
            .push(json!({"role": "tool", "tool_call_id": appel, "content": contenu}));
    }

    /// Le résultat écrit, puis le passage suivant sous un nouveau bloc de la réponse (`assistantMessage(view)`).
    pub(super) async fn vue_suivante(&mut self, etat: EtatTour) -> Result<(), Probleme> {
        self.ecrire(etat, None, true).await?;
        let note = self.donnees().note;
        self.publier(EvenementTour::Suite { note });
        self.changer(|d| d.note.clear());
        Ok(())
    }
}

/// Ce que la conversation garde (`archiveMessages` puis `withoutCopies`) : sans les images lues pour ce tour, chaque
/// appel suivi de son résultat, une image jointe par son seul fichier.
pub fn a_garder(messages: &[Value]) -> Vec<Value> {
    let gardes: Vec<Value> = messages
        .iter()
        .filter(|m| {
            m.get("resourceId").is_none() && m.get("outputId").is_none() && m.get(crate::agent::IMAGE_LUE).is_none()
        })
        .map(|m| {
            let copie = |partie: &Value| {
                partie.get("type").and_then(Value::as_str) == Some("image_url") && partie.get("file").is_none()
            };
            let interne = m.get("internal") == Some(&Value::Bool(true));
            match m.get("content").and_then(Value::as_array) {
                Some(parties) if interne && parties.iter().any(copie) => {
                    let mut nouveau = m.clone();
                    nouveau["content"] = Value::Array(parties.iter().filter(|p| !copie(p)).cloned().collect());
                    nouveau
                }
                _ => m.clone(),
            }
        })
        .collect();
    transcription::appels_fermes(&gardes)
        .into_iter()
        .map(|mut message| {
            if let Some(parties) = message.get_mut("content").and_then(Value::as_array_mut) {
                for partie in parties {
                    if partie.get("type").and_then(Value::as_str) == Some("image_url")
                        && let Some(fichier) = partie.get("file").cloned()
                        && let Some(objet) = partie.as_object()
                    {
                        let mut garde = Map::new();
                        garde.insert("type".into(), json!("image_url"));
                        garde.insert("file".into(), fichier);
                        garde.extend(axolithe_store::messages::reference_d_image(objet));
                        *partie = Value::Object(garde);
                    }
                }
            }
            message
        })
        .collect()
}
