//! Une création faite, proposée de nouveau : « Relancer » celle qui a échoué, « Refaire » une prise (`again`, `remake` de
//! lib/tool-runtime.mjs).

use axolithe_core::{Code, Probleme};
use axolithe_store::js::est_uuid;
use serde_json::{Map, Value, json};

use crate::createur::Createur;
use crate::demande::{Contexte, appel_neuf};
use crate::proposition::{self, Depart};

/// Les images jointes au Chat d'où une prise est partie, rendues à « Refaire » comme le message qui les portait : celles
/// gardées en original (`attachment` de sa fiche) à leur rang (`image`), lues dans le dossier de sa conversation. Sans
/// elles, ses arguments nommaient une image d'un message que « Refaire » n'a pas, et la prise ne se refaisait jamais
/// (« La référence demandée par le modèle est introuvable. »). Une image dont seule la copie du modèle a servi n'est
/// pas gardée : elle reste introuvable.
fn images_jointes_de(fiche: &Map<String, Value>) -> Vec<Value> {
    const AU_PLUS: usize = 64;
    let vide = || json!({ "type": "image_url", "image_url": { "url": "" } });
    let mut parties: Vec<Value> = Vec::new();
    let references = fiche
        .get("parameters")
        .and_then(|p| p.get("references"))
        .and_then(Value::as_array);
    for reference in references.into_iter().flatten() {
        let rang = axolithe_agent::valeur::entier(reference.get("image"))
            .and_then(|r| usize::try_from(r).ok())
            .filter(|r| *r < AU_PLUS);
        let piece = reference
            .get("attachment")
            .and_then(Value::as_str)
            .filter(|p| crate::entrees::piece_d_origine(p));
        let (Some(rang), Some(piece)) = (rang, piece) else {
            continue;
        };
        if parties.len() <= rang {
            parties.resize_with(rang + 1, vide);
        }
        parties[rang] = json!({ "type": "image_url", "image_url": { "url": "" }, "file": piece });
    }
    if parties.is_empty() {
        return Vec::new();
    }
    vec![json!({ "role": "user", "content": parties })]
}

impl Createur {
    /// Une création qui a échoué, proposée de nouveau avec les mêmes réglages (`again`, « Relancer ») ; `modifier` :
    /// « Modifier la proposition », qui attend « Générer ».
    pub async fn relancer(&self, id: &str, modifier: bool) -> Result<Value, Probleme> {
        self.ouvert()?;
        let faite = self.etat().faites.iter().find(|p| p.id == id).cloned();
        let Some(mut faite) = faite else {
            return Err(Probleme::new(Code::NePeutPlusEtreRelancee));
        };
        let workflow = self.monde().lire_workflow(faite.workflow.id().to_string()).await?;
        if workflow.empreinte() != faite.empreinte {
            return Err(Probleme::new(Code::WorkflowChangeDepuis));
        }
        if let Ok(mut arguments) = Self::arguments_de(&faite.appel)
            && arguments.shift_remove("series").is_some()
        {
            faite.appel["function"]["arguments"] = json!(axolithe_core::json::ecrire(&Value::Object(arguments)));
        }
        faite.appel["id"] = json!(appel_neuf());
        faite.serie = None;
        if faite.depart == Depart::Suit {
            faite.depart = Depart::Seule;
        }
        faite.id = uuid::Uuid::new_v4().to_string();
        faite.jeton = uuid::Uuid::new_v4().to_string();
        faite.tour = uuid::Uuid::new_v4().to_string();
        faite.studio = false;
        faite.bobine = None;
        if modifier {
            faite.depart = Depart::Retenue;
        }
        let familles = self.monde().familles();
        let auto = self.depart_de(&faite).await;
        self.lire_la_carte(&mut faite).await;
        let vue = proposition::vue(&mut faite, self.monde(), &familles, auto);
        self.etat().garder(faite);
        Ok(vue)
    }

    /// « Relancer » une création ratée relue dans sa conversation (rouverte, la page rechargée) : retrouvée par son
    /// appel, avec les réglages qu'elle avait. Le créateur ne la connaît plus (Axolithe relancé) : refusé, à celui qui
    /// demande de la proposer de nouveau.
    pub async fn relancer_l_appel(&self, conversation: &str, appel: &str, modifier: bool) -> Result<Value, Probleme> {
        let faite = self
            .etat()
            .faites
            .iter()
            .rev()
            .find(|p| p.conversation == conversation && p.appel.get("id").and_then(Value::as_str) == Some(appel))
            .map(|p| p.id.clone());
        match faite {
            Some(id) => self.relancer(&id, modifier).await,
            None => Err(Probleme::new(Code::NePeutPlusEtreRelancee)),
        }
    }

    /// « Refaire » d'une prise (`remake`) : la même création proposée de nouveau d'après sa fiche, avec une nouvelle
    /// graine.
    pub async fn refaire(&self, conversation: &str, id: &str, rang: usize) -> Result<Value, Probleme> {
        self.refaire_sous(conversation, id, rang, appel_neuf()).await
    }

    /// `refaire`, sous cet appel : une proposition de la file, reprise après un redémarrage, garde le sien.
    pub async fn refaire_sous(
        &self,
        conversation: &str,
        id: &str,
        rang: usize,
        appel: String,
    ) -> Result<Value, Probleme> {
        self.ouvert()?;
        if !est_uuid(conversation) || !est_uuid(id) {
            return Err(Probleme::new(Code::PriseInvalide));
        }
        let fiche = match self.fiche(conversation, id, true).await {
            Ok(fiche) => fiche,
            Err(probleme) if probleme.code == Code::PriseEffacee => return Err(probleme.statut(404)),
            Err(_) => return Err(Probleme::new(Code::RefaireDisparue).statut(404)),
        };
        let sortie = fiche.get("outputs").and_then(Value::as_array).and_then(|s| s.get(rang));
        if sortie.is_none_or(|s| axolithe_store::js::vrai(s.get("removed"))) {
            return Err(Probleme::new(Code::RefaireDisparue).statut(404));
        }
        if axolithe_store::js::vrai(fiche.get("parameters").and_then(|p| p.get("cloud"))) {
            return Err(Probleme::new(Code::PriseCloudPasRefaite));
        }
        let valeur = Value::Object(fiche.clone());
        if let Some(retenue) = axolithe_agent::passages::refaire::retenue(&valeur) {
            return Err(retenue);
        }
        let workflow_id = axolithe_agent::valeur::dit(
            fiche
                .get("parameters")
                .and_then(|p| p.get("replay_args"))
                .and_then(|r| r.get("workflow_id")),
        );
        let Ok(workflow) = self.monde().lire_workflow(workflow_id).await else {
            let nom = fiche
                .get("workflowName")
                .and_then(Value::as_str)
                .filter(|n| !n.is_empty())
                .unwrap_or("Son modèle");
            return Err(Probleme::new(Code::RefaireModele).avec("nom", nom));
        };
        let familles = self.monde().familles();
        let manifestes: Map<String, Value> = familles
            .manifestes
            .iter()
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        let verbe = axolithe_agent::passages::refaire::verbe(&valeur, &workflow.en_valeur(), &manifestes)?;
        let Some(verbe) = verbe
            .as_str()
            .filter(|v| axolithe_agent::textes::taches().contains_key(*v))
        else {
            return Err(Probleme::new(Code::RefaireAncienne));
        };
        // Un clip filmé de nouveau : demandé comme le Studio le demande, le même clip et la même caméra.
        let arguments = if verbe == axolithe_agent::passages::refilm::REFILM {
            let filme = axolithe_agent::passages::refaire::refilm_de_nouveau(&valeur);
            if filme.is_null() {
                return Err(Probleme::new(Code::RefaireAncienne));
            }
            filme
        } else {
            let mut arguments = Map::new();
            if let Some(prompt) = fiche.get("prompt").and_then(Value::as_str).filter(|p| !p.is_empty()) {
                arguments.insert("prompt".into(), json!(prompt.chars().take(4000).collect::<String>()));
            }
            let mut remake = Map::new();
            remake.insert("output".into(), json!(id));
            if rang != 0 {
                remake.insert("index".into(), json!(rang));
            }
            arguments.insert("remake".into(), Value::Object(remake));
            Value::Object(arguments)
        };
        let appel = json!({
            "id": appel,
            "type": "function",
            "function": { "name": verbe, "arguments": axolithe_core::json::ecrire(&arguments) },
        });
        let messages = images_jointes_de(&fiche);
        self.proposer(
            &[appel],
            Contexte {
                conversation: conversation.to_string(),
                tour: uuid::Uuid::new_v4().to_string(),
                a_la_main: true,
                messages,
                refaite: Some((fiche, rang)),
                ..Contexte::default()
            },
        )
        .await
    }
}
