//! Ce que le modèle demande par son appel d'outil, fait : un cas par genre de demande. Son résultat est écrit, puis le modèle
//! reprend, ou le tour finit là.

use serde_json::{Value, json};

use super::creation::Apres;
use super::prises::question_de;
use super::{Arret, Conduite};
use crate::evenement::EvenementTour;
use crate::notes;
use crate::passage::Demande;
use crate::tour::{Attente, EtatTour};
use axolithe_agent::appel_en_texte::texte_dit;
use axolithe_store::etapes::Genre;

impl Conduite {
    /// Fait ce que l'appel demande ; ce que la boucle fait après.
    pub(super) async fn faire_la_demande(&mut self, demande: Demande) -> Result<Apres, Arret> {
        let id = demande.id();
        match demande {
            Demande::Invalide { message, .. } => {
                // Refusé : le modèle lit l'erreur exacte et garde ses outils pour corriger son appel.
                self.changer(|d| d.note = notes::ligne_de_refus(&message));
                self.resultat(
                    &id,
                    json!({"status": "error", "message": message, "note": notes::NOTE_REFUS}),
                );
                self.vue_suivante(EtatTour::Outil).await?;
            }
            Demande::Inconnu { message, .. } => {
                // Un outil non offert : pas fait ; le modèle lit l'erreur exacte dans une note interne, avec
                // ses outils, et peut se corriger.
                self.changer(|d| d.note = notes::ligne_de_refus(&message));
                self.messages
                    .push(json!({"role": "user", "internal": true, "content": message}));
                self.vue_suivante(EtatTour::Outil).await?;
            }
            Demande::Repete { message, .. } => {
                // Le même appel une troisième fois de suite, pas fait : le modèle lit pourquoi, mot pour mot.
                self.changer(|d| d.note = notes::ligne_de_refus(&message));
                self.resultat_texte(&id, message);
                self.vue_suivante(EtatTour::Outil).await?;
            }
            Demande::SurPrises { json, .. } => {
                self.changer(|d| {
                    d.compteurs.iterations += 1;
                    d.attente = Some(Attente::SurPrises {
                        appel: id.clone(),
                        demande: json.clone(),
                    });
                });
                self.vivant.etape_de_l_appel(Genre::Attend, question_de(&json), &id);
                self.ecrire(EtatTour::Attente, None, false).await?;
                let dit = self.reponse_sur_prises().await?;
                self.changer(|d| d.attente = None);
                self.resultat_texte(&id, axolithe_core::json::ecrire(&dit));
                self.vue_suivante(EtatTour::Outil).await?;
            }
            Demande::Avis { json, .. } => {
                self.changer(|d| d.compteurs.iterations += 1);
                let resultat = self.poser_l_avis(&id, &json).await?;
                let note = notes::ligne_d_avis(&resultat);
                self.changer(|d| d.note = note);
                self.resultat(&id, resultat);
                self.vue_suivante(EtatTour::Outil).await?;
            }
            Demande::Film { json, .. } => {
                self.changer(|d| d.compteurs.iterations += 1);
                let propre = json.get("own") == Some(&Value::Bool(true));
                let demande_du_film = json
                    .get("request")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                let rang = self.messages.len() - 1;
                let dit = self.messages[rang]["content"].as_str().unwrap_or_default().to_string();
                // Pour la bobine ouverte : la page y pose ses plans, rien de neuf n'est écrit.
                let ici = self.donnees().demande.film && json.get("here") != Some(&Value::Bool(true));
                if ici {
                    // Il se fait sous les yeux de l'utilisateur : rien ne l'envoie dans la Bobine.
                    if propre {
                        self.messages[rang]["content"] = json!("");
                    }
                    self.ecrire_le_film(&id, &demande_du_film).await?;
                    return Ok(Apres::Fin);
                }
                if propre || texte_dit(&dit).is_empty() {
                    self.messages[rang]["content"] = json!(if propre { notes::FILM_DIT } else { notes::BOBINE_DIT });
                }
                let garde = notes::film_propose(&demande_du_film);
                self.resultat(&id, garde.clone());
                self.ecrire(EtatTour::Outil, None, true).await?;
                self.publier(EvenementTour::Film {
                    demande: json,
                    garde: self.messages.last().cloned().unwrap_or(Value::Null),
                    mots: self.messages[rang]["content"].clone(),
                });
                return Ok(Apres::Fin);
            }
            Demande::Sortie(prise) => {
                let crate::passage::PriseDemandee {
                    run_id,
                    index,
                    conversation,
                    ..
                } = *prise;
                self.lire_une_prise(&id, run_id, index, conversation).await?;
                self.vue_suivante(EtatTour::Outil).await?;
            }
            Demande::Sorties { prises, .. } => {
                self.lire_des_prises(&id, &prises).await?;
                self.vue_suivante(EtatTour::Outil).await?;
            }
            Demande::Ressources { ids, note, .. } => {
                self.lire_des_references(&id, &ids, note.as_deref()).await?;
                self.vue_suivante(EtatTour::Outil).await?;
            }
            Demande::ListeDesReferences { liste, .. } => {
                self.vivant.etape_de_l_appel(Genre::Lit, "Références du projet", &id);
                self.changer(|d| d.compteurs.iterations += 1);
                self.resultat(&id, liste);
                self.vivant.etape_finie(None);
                self.vue_suivante(EtatTour::Outil).await?;
            }
            Demande::Relance { message, .. } => {
                // Renvoyée avant toute création avec ce qu'il faut améliorer : le modèle refait son appel.
                self.resultat_texte(&id, axolithe_agent::creation::rien_de_cree(&message));
                self.ecrire(EtatTour::Outil, None, true).await?;
            }
            Demande::Creation { json, .. } => {
                if json.get("missing").is_some_and(|m| !m.is_null()) {
                    // Il manque un fichier : la carte propose de le télécharger, puis la demande repart.
                    let workflow = json.get("workflowName").cloned().unwrap_or(Value::Null);
                    self.resultat_texte(&id, axolithe_agent::creation::fichier_manquant(&workflow));
                    self.ecrire(EtatTour::Outil, None, true).await?;
                    return Ok(Apres::Fin);
                }
                if self.annoncer(json.clone()).await? {
                    return Ok(Apres::Suite);
                }
                return self.creer(json).await;
            }
            Demande::Personnage { json, .. } => {
                // Son image faite, vérifiée, puis le remplacement : le tour finit là, sans un mot de plus.
                self.mettre_le_personnage(id, json).await?;
                return Ok(Apres::Fin);
            }
            Demande::Agent {
                appels,
                ecrits,
                laisses,
            } => {
                self.appels_d_agent(&appels, &ecrits, &laisses).await?;
                self.vue_suivante(EtatTour::Outil).await?;
            }
        }
        Ok(Apres::Suite)
    }
}
