//! Ce que la boucle de l'agent lit du créateur pendant un tour : les créations acceptées dans ce tour (`turns`), les
//! prises d'un appel (retrouvées après un arrêt), et si un appel donne une consigne à un modèle qui retouche les
//! images (`readsInstruction`).

use moodix_core::Probleme;
use serde_json::{Map, Value};

use crate::createur::Createur;
use crate::demande::Contexte;

impl Createur {
    /// Les créations acceptées dans le tour `tour` (`turns`).
    pub fn tours_du_tour(&self, tour: &str) -> u32 {
        self.etat().tours_de(tour)
    }

    /// Les prises rangées pour l'appel `appel` dans la conversation, la plus ancienne d'abord.
    pub async fn prises_de_l_appel_rangees(&self, conversation: &str, appel: &str) -> Vec<Map<String, Value>> {
        let mut fiches: Vec<Map<String, Value>> = self
            .fiches(conversation)
            .await
            .unwrap_or_default()
            .into_iter()
            .filter(|f| f.get("callId").and_then(Value::as_str) == Some(appel))
            .collect();
        fiches.sort_by(|a, b| {
            let date = |f: &Map<String, Value>| f.get("createdAt").and_then(Value::as_str).unwrap_or("").to_string();
            date(a).cmp(&date(b))
        });
        fiches
    }

    /// Le verbe de l'appel n'est fait par aucun workflow prêt et son workflow livré manque d'un fichier (`lackingFile`) :
    /// la carte de son téléchargement, avant que rien ne soit fait pour lui ; sinon rien.
    pub async fn fichier_manquant(&self, appel: &Value) -> Result<Option<Value>, Probleme> {
        let nom = appel
            .pointer("/function/name")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let workflows = self.monde().workflows().await?;
        let familles = self.monde().familles();
        let catalogue = moodix_agent::catalogue::Catalogue {
            workflows: &workflows,
            familles: &familles,
        };
        let Some(workflow) = catalogue.manquant(nom).cloned() else {
            return Ok(None);
        };
        self.manquant(&workflow, appel).await.map(Some)
    }

    /// La largeur et la hauteur de la vidéo où un personnage est mis, comme sa fiche ou sa référence les dit
    /// (`sourceSize` de server.mjs) : `{width, height}` ; rien quand elles ne se lisent pas (l'image du personnage
    /// garde alors la taille de son workflow).
    pub async fn taille_d_une_source(&self, source: &Value, conversation: &str) -> Option<Value> {
        let positive = |v: Option<&Value>| v.filter(|v| v.as_f64().is_some_and(|n| n > 0.0)).cloned();
        if let Some(id) = source.get("resource").and_then(Value::as_str) {
            let fiche = moodix_store::references::active(&self.options().base, id).await.ok()?;
            return Some(serde_json::json!({
                "width": positive(fiche.get("width"))?,
                "height": positive(fiche.get("height"))?,
            }));
        }
        let id = source.get("output").and_then(Value::as_str)?;
        let place = source
            .get("conversation")
            .and_then(Value::as_str)
            .unwrap_or(conversation);
        let fiche = self.fiche(place, id, true).await.ok()?;
        let rang = moodix_agent::valeur::entier(source.get("index")).unwrap_or(0).max(0) as usize;
        let sortie = fiche
            .get("outputs")
            .and_then(Value::as_array)
            .and_then(|s| s.get(rang))
            .cloned()
            .unwrap_or(Value::Null);
        let parametres = fiche.get("parameters");
        let cote = |cle: &str| {
            sortie
                .get(cle)
                .filter(|v| !v.is_null())
                .or_else(|| parametres.and_then(|p| p.get(cle)))
        };
        Some(serde_json::json!({ "width": positive(cote("width"))?, "height": positive(cote("height"))? }))
    }

    /// L'appel donne ses images à un modèle qui lit une consigne (Qwen-Image-Edit) : son prompt de une à trois phrases
    /// n'est pas trop mince (`readsInstruction`).
    pub async fn lit_une_consigne(&self, appel: &Value, conversation: &str) -> bool {
        let nom = appel
            .pointer("/function/name")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let Ok(mut arguments) = Self::arguments_de(appel) else {
            return false;
        };
        let images = moodix_agent::catalogue::roles_d_image(&nom);
        if !images
            .iter()
            .any(|role| arguments.get(role).is_some_and(|v| moodix_store::js::vrai(Some(v))))
        {
            return false;
        }
        let contexte = Contexte {
            conversation: conversation.to_string(),
            ..Contexte::default()
        };
        let mut notes = Vec::new();
        let mut avant = Vec::new();
        match self
            .router(&nom, appel, &mut arguments, &contexte, &mut notes, &mut avant)
            .await
        {
            Ok(crate::demande::Routee::Faite(route)) => {
                let pipeline = route
                    .workflow
                    .get("pipeline")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                let familles = self.monde().familles();
                !moodix_agent::politiques::prompt_de_famille(&familles, &pipeline, &nom).is_empty()
            }
            Ok(crate::demande::Routee::Manque(_) | crate::demande::Routee::Cloud(_)) | Err(_) => false,
        }
    }
}
