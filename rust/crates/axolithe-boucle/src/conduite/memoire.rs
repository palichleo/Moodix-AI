//! La mémoire dans un tour (`axolithe_store::souvenirs`) : ce qui en est rappelé au modèle avec le message de l'utilisateur, une
//! fois, gardé tel quel d'un passage à l'autre ; ce que la page en lit ; et les messages du tour, à lire à sa fin
//! (`ecriture::ecrire`). Un sous-agent n'en reçoit rien : la conversation qui l'a lancé lui confie ce qui compte.

use axolithe_agent::rappels::place;
use axolithe_agent::valeur::ecrit_par_l_utilisateur;
use axolithe_core::Probleme;
use axolithe_store::souvenirs::{self, etapes, rappels};
use axolithe_store::{Base, Sql, tours};
use serde_json::{Value, json};

use super::Conduite;

/// Ce que le passage suivant doit faire avant sa demande.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum ARappeler {
    /// Ce qui a été rappelé est déjà lu.
    Rien,
    /// Le relire : le tour commence sans message neuf (régénéré, repris, la suite d'une création).
    Relire,
    /// Un message neuf : ce que le modèle ne sait pas encore part avec lui.
    Donner,
}

impl Conduite {
    /// Avant une demande au modèle, dont la fenêtre est `fenetre`. La mémoire illisible ne retient pas une réponse.
    pub(super) async fn rappeler(&mut self, fenetre: Option<u64>) {
        let voulu = std::mem::replace(&mut self.a_rappeler, ARappeler::Rien);
        if voulu == ARappeler::Rien || !self.historique || self.famille.is_some() {
            return;
        }
        let conversation = self.vivant.conversation.clone();
        let lus = self.services.base.faire(move |connexion| {
            let transaction = connexion.transaction().sql()?;
            if voulu == ARappeler::Donner && souvenirs::allumee(&transaction)? {
                rappels::donner(&transaction, &conversation, place(fenetre))?;
            }
            let donnes = rappels::donnes(&transaction, &conversation)?;
            let etape = etapes::de_la_derniere_reponse(&transaction, &conversation)?.rappelle;
            transaction.commit().sql()?;
            Ok((donnes, etape))
        });
        match lus.await {
            Ok((donnes, etape)) => {
                self.rappels = donnes;
                // La réponse à un message commence par là ; ce qu'Axolithe fait de lui-même n'en est pas une.
                let donnees = self.donnees();
                let repond = voulu == ARappeler::Donner || (!donnees.rappel && donnees.suites.is_empty());
                if let Some(etape) = etape.filter(|_| repond) {
                    self.vivant.rappels().push((donnees.etapes.len(), etape));
                }
            }
            Err(probleme) => tracing::warn!("Mémoire non rappelée : {probleme}"),
        }
    }

    /// Le début de la conversation vient d'être résumé : tout ce qui vaut là est redit au début.
    pub(super) async fn redire(&mut self, fenetre: Option<u64>) {
        if !self.historique || self.famille.is_some() {
            return;
        }
        let conversation = self.vivant.conversation.clone();
        let redits = self.services.base.faire(move |connexion| {
            let transaction = connexion.transaction().sql()?;
            if souvenirs::allumee(&transaction)? {
                rappels::redonner(&transaction, &conversation, place(fenetre))?;
            }
            let donnes = rappels::donnes(&transaction, &conversation)?;
            transaction.commit().sql()?;
            Ok(donnes)
        });
        match redits.await {
            Ok(donnes) => self.rappels = donnes,
            Err(probleme) => tracing::warn!("Mémoire non redite : {probleme}"),
        }
    }
}

/// Les messages que l'utilisateur vient d'écrire dans `messages`.
pub(super) fn a_retenir(messages: &[Value]) -> usize {
    messages
        .iter()
        .filter(|message| ecrit_par_l_utilisateur(message))
        .count()
}

/// Les messages de `conversation`, gardés, avec les étapes de la mémoire pour la page.
pub(super) async fn avec_les_etapes(base: &Base, conversation: &str, mut messages: Vec<Value>) -> Vec<Value> {
    let (conversation, copie) = (conversation.to_string(), messages.clone());
    let poses = base.faire(move |connexion| {
        let mut messages = copie;
        etapes::poser(connexion, &conversation, &mut messages)?;
        Ok(messages)
    });
    match poses.await {
        Ok(poses) => messages = poses,
        Err(probleme) => tracing::warn!("Étapes de la mémoire non lues : {probleme}"),
    }
    messages
}

/// La vue d'un tour fini, avec ce qui a été retenu depuis ; relu dans la base (`relu`), aussi ce qui lui avait été rappelé.
pub(super) async fn vue_finie(base: &Base, mut vue: Value, relu: bool) -> Result<Value, Probleme> {
    let texte = |cle: &str| vue[cle].as_str().unwrap_or_default().to_string();
    let (id, conversation) = (texte("id"), texte("conversationId"));
    let siennes = base
        .faire(move |connexion| {
            // Seul le dernier tour répond au dernier message.
            let dernier = tours::dernier_message_de(connexion, &conversation)?;
            if dernier.is_none_or(|dernier| dernier.id != id) {
                return Ok(etapes::Reponse::default());
            }
            etapes::de_la_derniere_reponse(connexion, &conversation)
        })
        .await?;
    if !vue["etapes"].is_array() {
        vue["etapes"] = json!([]);
    }
    if let Some(etapes) = vue["etapes"].as_array_mut() {
        if let Some(rappelle) = siennes.rappelle.filter(|_| relu) {
            etapes.insert(0, rappelle);
        }
        etapes.extend(siennes.retient);
    }
    Ok(vue)
}
