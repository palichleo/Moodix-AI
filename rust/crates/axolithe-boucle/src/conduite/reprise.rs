//! Un accord, ou « Continuer ? », qui attendait quand Axolithe s'est arrêté : la même question se montre au lancement
//! suivant, et rien d'autre ne se fait avant la réponse. L'appel n'avait rien commencé (un outil demande avant d'agir) : à
//! la réponse, il se refait depuis le début, et sa demande est jugée de nouveau. L'accord ne vaut que si elle est
//! exactement celle qui était montrée ; sinon, elle est reposée. Ce qui était parti avant l'arrêt (un sous-agent, une
//! page, l'appel pendant lequel un sous-agent demandait) garde son résultat et n'est jamais refait.
//!
//! La ligne du tour garde pour cela la réponse en cours (`EnCours`) ; sans elle (une version d'avant), ou si la
//! conversation ne lui correspond plus, le tour finit interrompu. Un sous-agent que la réponse attendait est coupé : sa demande
//! devient « Continuer ? », et le modèle lit qu'il peut le reprendre. En fond, il posait sa question lui-même : elle se remontre
//! comme les autres.

use std::collections::HashMap;

use serde_json::{Value, json};

use super::{Arret, Conduite};
use crate::accords::{Choix, Question};
use crate::tour::{Attente, EnCours, EtatTour};
use axolithe_core::Probleme;
use axolithe_outils::Demande;
use axolithe_store::conversations;
use axolithe_store::etapes::Genre;

/// Ce qu'une réponse reprise sait déjà.
#[derive(Default)]
pub(super) struct Deja {
    /// Les résultats des appels partis avant l'arrêt, par identifiant : rendus à leur place.
    pub rendus: HashMap<String, String>,
    pub reponse: Option<Donnee>,
}

/// La réponse à la question remontrée, pour son appel seulement.
pub(super) struct Donnee {
    pub appel: String,
    pub choix: Choix,
    /// Ce que le modèle lit d'un refus.
    pub refus: String,
    /// La question telle qu'elle était montrée, sans le nom de qui la pose, et ce qu'elle demandait exactement.
    question: Value,
    montree: String,
}

impl Donnee {
    /// Elle répondait à cette demande, jusqu'à ce que la page n'en montre pas (le chemin réel, le projet).
    pub fn vaut_pour(&self, exacte: Option<&str>) -> bool {
        exacte == Some(self.montree.as_str())
    }

    /// … et la question d'aujourd'hui est la même, mot pour mot.
    pub fn repond_a(&self, question: &Question, outil: &str) -> bool {
        question.json(self.question["id"].as_str().unwrap_or_default(), outil) == self.question
    }
}

fn id_de(message: &Value, champ: &str) -> String {
    message[champ].as_str().unwrap_or_default().to_string()
}

/// La réponse du modèle dont les appels se faisaient : son rang, si la conversation finit bien par elle et par les
/// résultats de ses appels.
fn rang_de(en_cours: &EnCours, messages: &[Value]) -> Option<usize> {
    let rang = messages.iter().rposition(|m| m["role"] != "tool")?;
    let gardes: Vec<String> = messages[rang]["tool_calls"]
        .as_array()?
        .iter()
        .map(|appel| id_de(appel, "id"))
        .collect();
    let appels: Vec<String> = en_cours.appels.iter().map(|appel| id_de(appel, "id")).collect();
    let rendu = |appel: &String| messages[rang..].iter().any(|m| m["tool_call_id"] == appel.as_str());
    let entiere = gardes == appels && en_cours.ecrits.len() == appels.len() && en_cours.partis.iter().all(rendu);
    entiere.then_some(rang)
}

/// Ce que le tour repris remontre : la question, et la réponse à reprendre avec elle. Rien : il finit interrompu.
pub(super) fn a_remontrer(attente: &Attente, messages: &[Value]) -> Option<(Value, Option<EnCours>)> {
    let Attente::Accord {
        appel,
        demande,
        reprise,
    } = attente
    else {
        return None;
    };
    let continuer = demande["kind"] == "continuer";
    let Some(en_cours) = reprise.as_deref() else {
        // « Continuer ? » entre deux réponses : aucun appel n'est en route.
        return (continuer && appel.is_empty()).then(|| (demande.clone(), None));
    };
    rang_de(en_cours, messages)?;
    let question = match demande.get("qui") {
        // Celle de l'appel lui-même, ou de ce sous-agent en fond.
        _ if en_cours.montree.is_some() => demande.clone(),
        // Un autre identifiant : une page d'avant montre encore « Autoriser », qui ne vaut pas « Continuer ».
        Some(qui) => json!({"kind": "continuer", "id": uuid::Uuid::new_v4().to_string(), "qui": qui}),
        None if continuer => demande.clone(),
        None => return None,
    };
    Some((question, Some(en_cours.clone())))
}

impl Conduite {
    /// Ce qui est demandé, exactement : ce que la page en montre, et ce qu'elle n'en montre pas. Rien : un chemin qui ne
    /// s'écrit pas, qu'on ne saurait pas comparer.
    pub(super) fn exacte(&self, demande: &Demande) -> Option<String> {
        let demande = self.situee(demande);
        let workspace = self
            .revu
            .as_ref()
            .or(self.agent.as_ref().map(|boite| &boite.workspace))?;
        let racine = match workspace.racine() {
            Some(racine) => Some(racine.to_str()?),
            None => None,
        };
        let ecrit = demande.ecrit.as_deref().map(|ecrit| (&ecrit.texte, ecrit.reste));
        let mut exacte = json!({
            "outil": demande.outil, "genre": demande.genre.mot(), "detail": demande.detail,
            "chemin": demande.chemin.to_str()?, "lieu": format!("{:?}", demande.lieu),
            "lectureSeule": demande.lecture_seule, "supprime": demande.supprime, "ecrit": ecrit,
            "workspace": racine, "projet": self.projet,
        });
        if demande.continue_ {
            exacte["continue"] = json!(true);
        }
        if let Some(liste) = &demande.deplacements {
            let mut endroits = Vec::new();
            for (chemin, lieu) in &liste.endroits {
                endroits.push(json!([chemin.to_str()?, format!("{lieu:?}")]));
            }
            exacte["endroits"] = Value::Array(endroits);
        }
        Some(axolithe_core::json::ecrire(&exacte))
    }

    /// De quoi reprendre la réponse en cours si Axolithe s'arrête pendant l'attente posée à l'appel `appel`. `demande` : ce
    /// que cet appel demande lui-même ; rien : il est parti, un de ses sous-agents demande.
    pub(super) fn a_reprendre(&self, appel: &str, demande: Option<&Demande>) -> Option<Box<EnCours>> {
        let mut en_cours = self.en_cours.clone()?;
        let ids = en_cours.appels.iter().map(|appel| id_de(appel, "id"));
        let faits: Vec<String> = ids.take_while(|id| id != appel).collect();
        en_cours.partis.extend(faits);
        match demande {
            Some(demande) => {
                en_cours.montree = self.exacte(demande);
                en_cours.refus = demande.refus().0;
            }
            None => en_cours.partis.push(appel.to_string()),
        }
        if let Some(boite) = &self.agent {
            en_cours.connues = boite.workspace.empreintes_connues();
        }
        Some(Box::new(en_cours))
    }

    /// La question remontrée, puis la suite de la réponse. Rien n'est écrit, lancé ni demandé au modèle avant le clic.
    pub(super) async fn reprendre_l_accord(
        &mut self,
        appel: String,
        mut question: Value,
        en_cours: Option<EnCours>,
    ) -> Result<(), Arret> {
        let continuer = question["kind"] == "continuer";
        if continuer {
            self.vivant.etape_commence(Genre::Attend, "");
        } else {
            self.vivant
                .etape_attend_l_accord(&id_de(&question, "detail"), Some(&appel));
        }
        let Some(choix) = self.reponse_a(&id_de(&question, "id"), None).await else {
            return Err(Arret::Arrete);
        };
        self.vivant.etape_finie(None);
        self.changer(|d| d.attente = None);
        if continuer && matches!(choix, Choix::Refuser | Choix::Revoir) {
            self.vivant.ne_continue_pas();
            return Err(Arret::Arrete);
        }
        self.prendre_le_projet().await?;
        if let Some(en_cours) = en_cours {
            self.lire_l_agent().await;
            // La conversation a pu changer pendant l'attente : rien ne se refait dans le doute.
            let rang = rang_de(&en_cours, &self.messages).ok_or(Arret::Arrete)?;
            if let Some(boite) = &self.agent {
                boite.workspace.connaitre(&en_cours.connues);
            }
            // Chaque résultat reprend sa place à son tour ; celui d'un appel qui n'était pas parti (« sans suite ») s'en va.
            for message in self.messages.split_off(rang + 1) {
                let id = id_de(&message, "tool_call_id");
                if en_cours.partis.contains(&id) {
                    self.deja.rendus.insert(id, id_de(&message, "content"));
                }
            }
            if let (false, Choix::Autoriser | Choix::ToujoursAutoriser | Choix::Refuser, Some(montree)) =
                (continuer, choix, en_cours.montree)
            {
                if let Some(objet) = question.as_object_mut() {
                    objet.shift_remove("qui");
                }
                self.deja.reponse = Some(Donnee {
                    appel,
                    choix,
                    refus: en_cours.refus,
                    question,
                    montree,
                });
            }
            self.vivant.appels().faits(&en_cours.appels);
            // Les appels de cette réponse étaient comptés : ils le sont de nouveau, une seule fois.
            self.changer(|d| d.compteurs.repete = en_cours.repete);
            self.appels_d_agent(&en_cours.appels, &en_cours.ecrits, &en_cours.laisses)
                .await?;
            self.vue_suivante(EtatTour::Outil).await?;
        }
        self.boucle().await
    }

    /// Le projet que la conversation a maintenant : le sien a pu être supprimé pendant l'attente.
    async fn prendre_le_projet(&mut self) -> Result<(), Arret> {
        let id = self.vivant.conversation.clone();
        let resume = self
            .services
            .base
            .faire(move |connexion| conversations::resume_de(connexion, &id))
            .await
            .map_err(Arret::from)?;
        let projet = resume.as_ref().and_then(|resume| resume["projectId"].as_str());
        self.projet = projet.ok_or(Arret::Arrete)?.to_string();
        let projet = self.projet.clone();
        self.changer(|d| d.projet = projet);
        Ok(())
    }

    /// Ce que l'accord donné retient pour le projet.
    pub(super) async fn retenir(&self, retenu: axolithe_store::accords::Retenu) {
        let projet = self.projet.clone();
        let ecrit: Result<_, Probleme> = self
            .services
            .base
            .faire(move |connexion| axolithe_store::accords::retenir(connexion, &projet, &retenu))
            .await;
        if let Err(probleme) = ecrit {
            tracing::warn!("Accord non retenu : {probleme}");
        }
    }
}
