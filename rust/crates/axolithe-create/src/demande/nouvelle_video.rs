//! Une suite que personne n'a demandée, refaite en la nouvelle vidéo qu'elle représente.

use serde_json::{Value, json};

use super::{Contexte, Refaite};
use crate::createur::Createur;

impl Createur {
    /// Une suite que personne n'a demandée, comme la nouvelle vidéo qu'elle représente (`#asNewVideo`).
    pub(super) async fn comme_nouvelle_video(&self, appel: &Value, contexte: &Contexte) -> Option<Refaite> {
        let demande = Self::arguments_de(appel).ok()?;
        let source = demande.get("source").and_then(Value::as_object)?.clone();
        let fiche = self.fiche_native(&source, &contexte.conversation).await?;
        let workflow_id = axolithe_agent::valeur::dit(fiche.get("workflowId"));
        let workflow = self.monde().lire_workflow(workflow_id).await.ok()?;
        let familles = self.monde().familles();
        let dernier = contexte
            .messages
            .iter()
            .rev()
            .find(|m| axolithe_store::messages::ecrit_par_l_utilisateur(m));
        let dit = dernier.map(axolithe_agent::suite::texte_du_message).unwrap_or_default();
        let roles = familles
            .manifestes
            .get(workflow.pipeline())
            .and_then(|m| m.get("roles"))
            .cloned()
            .unwrap_or(json!({}));
        let pris = axolithe_agent::textes::taches()
            .get("create_video")
            .and_then(|t| t.get("roles"))
            .cloned()
            .unwrap_or(json!({}));
        let nouvelle = axolithe_agent::suite::nouvelle_video(
            &Value::Object(demande.clone()),
            &Value::Object(fiche.clone()),
            &workflow.clone().en_valeur(),
            &roles,
            &pris,
            axolithe_agent::longueur::parle_de_longueur(&dit),
        )?;
        let rang = axolithe_agent::valeur::entier(source.get("index")).unwrap_or(0).max(0) as usize;
        let sortie = fiche
            .get("outputs")
            .and_then(Value::as_array)
            .and_then(|s| s.get(rang))
            .cloned();
        let lu = |cle: &str| {
            sortie
                .as_ref()
                .and_then(|s| axolithe_agent::valeur::entier(s.get(cle)))
                .or_else(|| axolithe_agent::valeur::entier(fiche.get("parameters").and_then(|p| p.get(cle))))
        };
        let taille = match (lu("width"), lu("height")) {
            (Some(l), Some(h)) => Some((l as f64, h as f64)),
            _ => None,
        };
        // Un format que l'appel disait l'emporte sur celui de la prise : la note ne dit pas l'avoir gardé.
        let garde_son_format = taille.is_some() && nouvelle.arguments.get("format").is_none();
        let mut nouvel_appel = appel.clone();
        nouvel_appel["function"]["name"] = json!("create_video");
        nouvel_appel["function"]["arguments"] = json!(axolithe_core::json::ecrire(&nouvelle.arguments));
        Some(Refaite {
            appel: nouvel_appel,
            taille,
            longueur_gardee: nouvelle.longueur_gardee,
            note: axolithe_agent::suite::note_refaite(
                sortie.as_ref().and_then(|s| s.get("take")),
                nouvelle.images,
                nouvelle.longueur_gardee,
                garde_son_format,
            ),
        })
    }
}
