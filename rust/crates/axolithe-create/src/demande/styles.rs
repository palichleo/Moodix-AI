//! Les LoRA d'une proposition, et ceux gardés pour un modèle avec « Enregistrer ».

use axolithe_core::Probleme;
use serde_json::{Map, Value, json};

use crate::createur::Createur;

impl Createur {
    /// Ceux du brouillon ou de la prise refaite (`fiche`), sinon ceux choisis, sinon, dans le Chat (`gardes`), ceux
    /// gardés pour le modèle : avec eux, s'ils l'ont été, et les noms de ceux dont le fichier manque.
    pub(super) async fn styles_de_la_demande(
        &self,
        workflow: &str,
        prend_les_styles: bool,
        fiche: Option<&Map<String, Value>>,
        choisis: Vec<Value>,
        gardes: bool,
    ) -> Result<(Vec<Value>, bool, Vec<Value>), Probleme> {
        if let Some(fiche) = fiche {
            let siens = if prend_les_styles {
                crate::prereglages::styles(
                    fiche
                        .get("parameters")
                        .and_then(|p| p.get("styles"))
                        .unwrap_or(&json!([])),
                )?
            } else {
                Vec::new()
            };
            return Ok((siens, false, Vec::new()));
        }
        if !(gardes && choisis.is_empty() && prend_les_styles) {
            return Ok((choisis, false, Vec::new()));
        }
        let (styles, manquants) = self.styles_gardes(workflow).await?;
        let repris = !styles.is_empty();
        Ok((styles, repris, manquants))
    }

    /// Les LoRA gardés pour un modèle : ceux dont le fichier est encore là (trois au plus), et les noms des autres.
    pub(crate) async fn styles_gardes(&self, workflow: &str) -> Result<(Vec<Value>, Vec<Value>), Probleme> {
        let gardes =
            axolithe_store::reglages::lire(&self.options().base, axolithe_store::reglages::Cle::PrereglagesStudio)
                .await
                .ok()
                .flatten();
        let tous = crate::prereglages::tous(gardes.as_ref());
        let siens = tous
            .get(workflow)
            .and_then(|p| p.get("styles"))
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        if siens.is_empty() {
            return Ok((Vec::new(), Vec::new()));
        }
        let dossiers = self.monde().dossiers_lora();
        let listes = tokio::task::spawn_blocking(move || crate::styles::lister(&dossiers))
            .await
            .unwrap_or_default();
        let (gardes, partis): (Vec<Value>, Vec<Value>) = siens.into_iter().partition(|s| {
            s.get("name")
                .and_then(Value::as_str)
                .is_some_and(|n| listes.iter().any(|l| l == n))
        });
        let styles = crate::prereglages::styles(&Value::Array(gardes.into_iter().take(3).collect()))?;
        let manquants = partis
            .into_iter()
            .filter_map(|s| {
                s.get("name")
                    .and_then(Value::as_str)
                    .filter(|n| !n.is_empty())
                    .map(str::to_string)
            })
            .take(3)
            .map(|n| json!({ "name": n.chars().take(300).collect::<String>() }))
            .collect();
        Ok((styles, manquants))
    }
}
