//! Les appels d'agent d'une réponse, faits dans l'ordre (`moodix-outils`). Chacun est noté comme l'effet en cours,
//! la conversation écrite, avant de partir : après un arrêt du serveur, il n'est jamais refait (`reprendre` finit le
//! tour, et son appel sans résultat reçoit « resté sans suite »). Son résultat est rendu au modèle tel que l'outil le
//! donne, erreur exacte comprise. Une image lue lui est montrée dans un message à part, après tous les résultats :
//! un résultat d'outil n'est que du texte pour les gabarits de llama.cpp, et les résultats d'une même réponse doivent
//! se suivre.
//!
//! L'accord de l'utilisateur (une écriture hors du Workspace, une commande) n'a pas encore d'écran : il est refusé,
//! et le modèle lit pourquoi. L'écran se branchera ici, à la place de `Refus` : une `Accord` qui met le tour en
//! attente (`Attente`, `EtatTour::Attente`) et lit la réponse de la page sur `reponses`, comme une question sur des
//! prises (`reponse_sur_prises`).

use serde_json::{Value, json};

use super::{Arret, Conduite};
use crate::tour::{Effet, EtatTour};
use moodix_outils::{Contexte, Refus, Rendu};

impl Conduite {
    /// Les appels d'agent, dans l'ordre ; `ecrits` : les arguments que le modèle a écrits pour chacun.
    pub(super) async fn appels_d_agent(&mut self, appels: &[Value], ecrits: &[String]) -> Result<(), Arret> {
        let Some(boite) = self.agent.clone() else {
            return Err(moodix_core::Probleme::new(moodix_core::Code::AgentOutilIndisponible).into());
        };
        let annulation = self.vivant.annulation.clone();
        let accord = Refus;
        let mut images: Vec<Value> = Vec::new();
        for (appel, ecrit) in appels.iter().zip(ecrits) {
            let id = appel["id"].as_str().unwrap_or_default().to_string();
            let outil = appel
                .pointer("/function/name")
                .and_then(Value::as_str)
                .unwrap_or_default();
            // Le même appel une troisième fois de suite : pas fait, le modèle lit pourquoi.
            let mut repete = self.donnees().compteurs.repete;
            let refait = repete.compter(outil, ecrit);
            self.changer(|d| d.compteurs.repete = repete);
            if let Some(message) = refait {
                self.resultat_texte(&id, message);
                continue;
            }
            self.vivant.etape_commence(crate::agent::genre(outil), "");
            let effet = Effet::Agent {
                appel: id.clone(),
                outil: outil.to_string(),
            };
            self.ecrire(EtatTour::Effet, Some(&effet), true).await?;
            let contexte = Contexte {
                accord: &accord,
                annulation: &annulation,
            };
            let fait = boite.appeler(outil, ecrit, &contexte).await;
            let sortie = match fait {
                Ok(sortie) => sortie,
                // Arrêté par l'utilisateur : l'appel reste sans résultat, le tour s'arrête.
                Err(_) => return Err(Arret::Arrete),
            };
            self.vivant.etape_finie(Some(&sortie.detail));
            match sortie.rendu {
                Rendu::Texte(texte) => self.resultat_texte(&id, texte),
                Rendu::Image { adresse, texte } => {
                    images.push(json!({
                        "role": "user",
                        "internal": true,
                        crate::agent::IMAGE_LUE: id,
                        "content": [
                            {"type": "text", "text": texte},
                            {"type": "image_url", "image_url": {"url": adresse}},
                        ],
                    }));
                    self.resultat_texte(&id, texte);
                }
            }
        }
        self.messages.extend(images);
        Ok(())
    }

    /// Les outils d'agent du tour, lus une fois : rien quand la capacité est éteinte, ou son réglage illisible.
    pub(super) async fn lire_l_agent(&mut self) {
        if self.agent.is_some() {
            return;
        }
        match self.services.modeles.agent(&self.projet).await {
            Ok(boite) => self.agent = boite.map(std::sync::Arc::new),
            Err(probleme) => tracing::warn!("Outils d'agent non donnés : {probleme}"),
        }
    }
}
