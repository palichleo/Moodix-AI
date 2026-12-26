//! La demande faite au modèle : ce qu'il lit de la conversation, sa réflexion, ses outils, les images qu'il peut encore
//! regarder.

use serde_json::{Map, Value, json};

use super::Conduite;
use crate::anciennes::avec_les_indices;
use crate::tour::Compteurs;
use axolithe_agent::compaction::vue::vue;
use axolithe_agent::corps::LECTURES_PAR_TOUR;
use axolithe_agent::reflexion::Reflexion;
use axolithe_agent::transcription;

impl Conduite {
    /// La demande comme la page l'envoyait à `/api/chat` : `chatRequest` et ce qui l'accompagne.
    /// `coupee` : la réflexion d'un passage muet, à la place de celle du tour.
    pub(super) fn demande_au_modele(&self, compteurs: &Compteurs, coupee: Option<Reflexion>, distant: bool) -> Value {
        let explique = self.manques.expliquer(&self.messages);
        self.demande_sur(
            explique.as_deref().unwrap_or(&self.messages),
            compteurs,
            coupee,
            distant,
        )
    }

    /// La même demande, sur `messages` (le début de la conversation, pour un résumé).
    pub(super) fn demande_sur(
        &self,
        messages: &[Value],
        compteurs: &Compteurs,
        coupee: Option<Reflexion>,
        distant: bool,
    ) -> Value {
        let donnees = self.donnees();
        let consignes = self.consignes.clone().unwrap_or_default();
        let transcrits = |vus: &[Value]| transcription::messages_de_la_page(vus, Some(&consignes), false, "");
        // Ce qui a été rappelé avec un message se lit à sa fin, à chaque passage, puis son indice ; l'application, elle, lit ce
        // que l'utilisateur a écrit.
        let mut portes = messages.to_vec();
        let rappele = axolithe_agent::rappels::poser_sur_les_messages(&mut portes, &self.rappels);
        // Ce que le modèle relit : la conversation, allégée là où elle l'a été (identique sinon).
        let vus = vue(&avec_les_indices(&portes, &self.memoire.indices));
        let mut demande = Map::new();
        if axolithe_agent::compaction::niveau_quatre::dernier_resume(messages).is_some() {
            demande.insert(axolithe_agent::corps::ENTIERE.into(), json!(messages));
        } else if rappele || !self.memoire.indices.is_empty() {
            let ecrits = transcrits(&vue(messages));
            demande.insert(axolithe_agent::corps::ENTIERE.into(), Value::Array(ecrits));
        }
        axolithe_agent::rappels::confier(&mut demande, &self.rappels);
        // Les consignes d'un sous-agent sont celles de l'agent et de son genre, ajoutées avec ses outils
        // (`agent::ajouter`) : rien de celles de la création.
        let messages = if self.famille.is_some() {
            demande.insert("sousAgent".into(), json!(true));
            let mut tous = vec![json!({"role": "system", "content": ""})];
            tous.extend(vus.iter().cloned());
            tous
        } else {
            transcrits(&vus)
        };
        demande.insert("messages".into(), Value::Array(messages));
        // Un modèle distant a sa propre force (celle de sa connexion) : le niveau du modèle local ne le concerne pas.
        let reflexion = if distant {
            json!(true)
        } else {
            donnees.demande.thinking.en_json()
        };
        if !distant {
            demande.insert(axolithe_agent::corps::REFLEXION_DU_TOUR.into(), reflexion.clone());
        }
        demande.insert("thinking".into(), reflexion);
        demande.insert("tools".into(), json!(compteurs.outils && compteurs.creations));
        // Les outils de création retirés seuls (l'Agent allumé) : ceux de l'agent restent offerts.
        if compteurs.outils && !compteurs.creations {
            demande.insert("agentTools".into(), json!(true));
        }
        demande.insert("resources".into(), json!(!compteurs.lectures_coupees));
        demande.insert("project".into(), json!(self.projet));
        if let Some(coupee) = coupee {
            demande.insert("thinking".into(), coupee.en_json());
        }
        if let Some(ecran) = &donnees.demande.screen {
            demande.insert("screen".into(), ecran.clone());
        }
        if let Some(avant) = &donnees.demande.looked_before {
            demande.insert("lookedBefore".into(), avant.clone());
        }
        if donnees.demande.in_studio {
            demande.insert("inStudio".into(), json!(true));
        }
        demande.insert("conversationId".into(), json!(self.vivant.conversation));
        demande.insert("turnId".into(), json!(self.vivant.id));
        let mut demande = Value::Object(demande);
        self.dire_les_resultats(&mut demande);
        demande
    }

    /// Les lectures d'images que ce message peut avoir faites au plus, celles déjà faites comprises
    /// (`lectures_comptees`). Coupées : celles déjà faites. Fenêtre connue : autant d'images de plus que la place sous
    /// le seuil de l'allègement en laisse (une image comptée comme le modèle l'a corrigée) ; le niveau 1 retire les
    /// images déjà vues, ce qui en libère pour les suivantes. Fenêtre inconnue : `LECTURES_PAR_TOUR`, comme avant.
    pub(super) fn plafond_des_lectures(
        &self,
        compteurs: &Compteurs,
        budget: Option<axolithe_agent::compaction::budget::Budget>,
    ) -> i64 {
        let faites = compteurs.lectures_comptees;
        if compteurs.lectures_coupees {
            return faites;
        }
        let Some(budget) = budget else {
            return LECTURES_PAR_TOUR;
        };
        let relus = vue(&self.messages);
        let estimation = axolithe_agent::compaction::estimation::messages(&relus);
        let taille = self.suivi.corrige(estimation) + self.suivi.fixe();
        let image = self
            .suivi
            .corrige(axolithe_agent::compaction::estimation::JETONS_PAR_IMAGE)
            .max(1);
        let places = budget.images_en_place(taille, image);
        faites.saturating_add(i64::try_from(places).unwrap_or(i64::MAX))
    }
}
