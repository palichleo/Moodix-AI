//! La version finale d'un brouillon : ses arguments repris de sa fiche, vérifiés.

use axolithe_core::{Code, Probleme};
use axolithe_models::workflows::Workflow;
use axolithe_store::js::est_uuid;
use serde_json::{Map, Value, json};

use crate::createur::Createur;

impl Createur {
    /// Ce qu'un appel avec `reuse_output` donne au workflow du brouillon.
    pub(super) async fn arguments_du_brouillon(
        &self,
        brouillon: Value,
        arguments: &Map<String, Value>,
        conversation: &str,
        notes: &mut Vec<String>,
    ) -> Result<Map<String, Value>, Probleme> {
        let id = brouillon
            .as_str()
            .filter(|b| est_uuid(b))
            .ok_or_else(|| Probleme::new(Code::BrouillonInvalide))?;
        let fiche = self.fiche(conversation, id, false).await?;
        let mut args = Map::new();
        args.insert(
            "workflow_id".into(),
            fiche.get("workflowId").cloned().unwrap_or(Value::Null),
        );
        args.insert("reuse_output".into(), brouillon.clone());
        for cle in ["stage", "intention"] {
            if let Some(v) = arguments.get(cle) {
                args.insert(cle.into(), v.clone());
            }
        }
        if arguments
            .keys()
            .any(|cle| !["reuse_output", "stage", "intention", "prompt", "duration"].contains(&cle.as_str()))
        {
            return Err(Probleme::new(Code::BrouillonEntrees));
        }
        let siens: Vec<String> = [
            fiche.get("prompt"),
            fiche
                .get("parameters")
                .and_then(|p| p.get("replay_args"))
                .and_then(|r| r.get("prompt")),
        ]
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(|t| t.trim_matches(axolithe_core::json::espace).to_string())
        .collect();
        if let Some(prompt) = arguments.get("prompt").and_then(Value::as_str)
            && !siens
                .iter()
                .any(|s| s == prompt.trim_matches(axolithe_core::json::espace))
        {
            notes.push("Version finale du brouillon : son prompt est repris tel quel.".into());
        }
        Ok(args)
    }

    /// Le brouillon repris, quand `args` en nomme un : ses arguments rejoués en version finale prennent leur place.
    pub(super) async fn reprendre_le_brouillon(
        &self,
        workflow: &Workflow,
        args: &mut Map<String, Value>,
        conversation: &str,
    ) -> Result<Option<Map<String, Value>>, Probleme> {
        let reprise = if args.contains_key("reuse_output") {
            Some(self.brouillon_a_promouvoir(workflow, args, conversation).await?)
        } else {
            None
        };
        if let Some(brouillon) = &reprise {
            let mut rejoue = brouillon
                .get("parameters")
                .and_then(|p| p.get("replay_args"))
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            rejoue.insert("stage".into(), json!("final"));
            match args.get("intention") {
                Some(intention) => rejoue.insert("intention".into(), intention.clone()),
                None => rejoue.shift_remove("intention"),
            };
            rejoue.insert(
                "reuse_output".into(),
                args.get("reuse_output").cloned().unwrap_or(Value::Null),
            );
            *args = rejoue;
        }
        Ok(reprise)
    }

    /// Le brouillon qu'une version finale promeut, vérifié (`#draftToPromote`).
    async fn brouillon_a_promouvoir(
        &self,
        workflow: &axolithe_models::workflows::Workflow,
        args: &Map<String, Value>,
        conversation: &str,
    ) -> Result<Map<String, Value>, Probleme> {
        if !workflow.profils().is_some_and(|p| p.contains_key("final")) {
            return Err(Probleme::new(Code::WorkflowSansProfilFinal));
        }
        let id = args
            .get("reuse_output")
            .and_then(Value::as_str)
            .filter(|b| est_uuid(b))
            .ok_or_else(|| Probleme::new(Code::BrouillonInvalide))?;
        let brouillon = self.fiche(conversation, id, false).await?;
        let parametres = brouillon.get("parameters");
        if brouillon.get("provider").and_then(Value::as_str) != Some("native")
            || brouillon.get("mediaType").and_then(Value::as_str) != Some("video")
            || brouillon.get("workflowId").and_then(Value::as_str) != Some(workflow.id())
            || parametres
                .and_then(|p| p.get("workflow_digest"))
                .and_then(Value::as_str)
                != Some(workflow.empreinte())
            || parametres.and_then(|p| p.get("stage")).and_then(Value::as_str) != Some("draft")
            || !axolithe_store::js::vrai(parametres.and_then(|p| p.get("replay_args")))
        {
            return Err(Probleme::new(Code::BrouillonPasRepris));
        }
        if args.get("stage").and_then(Value::as_str) != Some("final")
            || args
                .keys()
                .any(|cle| !["workflow_id", "reuse_output", "stage", "intention"].contains(&cle.as_str()))
        {
            return Err(Probleme::new(Code::BrouillonEntrees));
        }
        Ok(brouillon)
    }
}
