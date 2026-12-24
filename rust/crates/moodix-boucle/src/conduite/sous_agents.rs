//! Les sous-agents dans la boucle (sous-agents-plan.md, option A) : le modèle de la conversation principale appelle
//! `task` ; Moodix lance un sous-agent dans une conversation à lui (rattachée à la principale, cachée des listes),
//! attend sa fin en tenant la réponse principale ouverte, puis rend son rapport comme le résultat de l'appel. Le
//! sous-agent a le même modèle, la même réflexion, le même Workspace, les mêmes accords retenus, jamais plus de
//! droits ; il partage le compte des réponses du message (« Continuer ? ») et s'arrête avec la réponse principale.
//! Une seule profondeur : un sous-agent ne lance pas de sous-agent.

use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;

use futures_util::future::BoxFuture;
use serde_json::{Map, Value, json};
use tokio::sync::Mutex as MutexAsync;
use tokio::sync::mpsc;

use super::agent::DemandeALaConduite;
use super::reponses::Reponses;
use super::{Commence, Nouveau, Services, Suivis, Vivant, commencer_avec};
use crate::tour::DemandeDuTour;
use moodix_core::{Annulation, Code, Probleme};
use moodix_outils::Boite;
use moodix_outils::outil::Echec;
use moodix_outils::sous_agent::{self, DEBUT, Demande, Fin, Genre, Lanceur, Messager, rendu};
use moodix_store::{conversations, tours};

/// Le temps entre deux regards sur un sous-agent qui travaille.
const REGARD: Duration = Duration::from_millis(100);

/// Ce qu'une conduite de sous-agent sait de sa famille.
#[derive(Clone)]
pub struct Famille {
    /// La conversation principale, et l'appel `task` qui l'a lancé.
    pub parent: String,
    pub appel: String,
    pub genre: Genre,
    /// Son nom montré (la `description` de l'appel).
    pub nom: String,
    /// Le compte des réponses du message, partagé avec la conversation principale.
    pub reponses: Arc<Reponses>,
    /// Où passent ses demandes d'accord et « Continuer ? » : la conversation principale les pose dans sa zone, les
    /// premières avec son nom.
    pub accords: Option<mpsc::UnboundedSender<DemandeALaConduite>>,
    /// Les rapports qu'il avait finis quand un message de l'utilisateur est arrivé : son dernier les suit.
    pub rapports: Arc<std::sync::Mutex<Vec<String>>>,
    /// Les messages qu'il écrit en route (`send_message`), et le tour principal qui les montre aussitôt.
    pub messages: Arc<std::sync::Mutex<Vec<String>>>,
    pub tour_parent: String,
}

/// Le message d'un sous-agent : montré aussitôt dans la conversation principale (`message-du-sous-agent`), et gardé
/// pour son rapport.
pub struct MessagerDuSousAgent {
    pub services: Arc<Services>,
    pub famille: Famille,
    /// Sa conversation à lui.
    pub conversation: String,
}

impl Messager for MessagerDuSousAgent {
    fn envoyer(&self, texte: &str) {
        self.famille
            .messages
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .push(texte.to_string());
        crate::evenement::publier(
            &self.services.fil,
            &self.famille.tour_parent,
            &self.famille.parent,
            &crate::evenement::EvenementTour::MessageDuSousAgent {
                qui: self.famille.nom.clone(),
                conversation: self.conversation.clone(),
                texte: texte.to_string(),
            },
        );
    }
}

/// Arrête ce qui reste des sous-agents d'une réponse quand ses appels finissent, même en route.
pub struct ArretALaFin(pub Annulation);

impl Drop for ArretALaFin {
    fn drop(&mut self) {
        self.0.annuler();
    }
}

/// Rend la main une fois la réponse de `vivant` finie.
async fn finie(vivant: &Vivant) {
    while !vivant.etat().fini() {
        tokio::time::sleep(REGARD).await;
    }
}

/// La boîte d'outils d'un sous-agent : ceux de son genre, avec les consignes de l'agent (et celles d'`explore`). Rien de ce
/// qu'il lance ne lui survit.
pub fn boite_du_genre(boite: Boite, genre: Genre) -> Boite {
    let consignes = match genre {
        Genre::Explore => format!(
            "{}\n\n{}",
            boite.consignes_d_un_sous_agent(),
            sous_agent::CONSIGNES_EXPLORE
        ),
        Genre::General => boite.consignes_d_un_sous_agent().to_string(),
    };
    boite
        .sans_programmes()
        .seulement(genre.outils())
        .avec(Box::new(sous_agent::Message::new()))
        .avec_consignes(consignes)
}

/// Le sous-agent qu'un appel a lancé, une fois parti.
#[derive(Clone, Default)]
pub struct Lance(Arc<std::sync::Mutex<Option<Parti>>>);

#[derive(Clone)]
struct Parti {
    conversation: String,
    rapports: Arc<std::sync::Mutex<Vec<String>>>,
    messages: Arc<std::sync::Mutex<Vec<String>>>,
    /// Son tour, une fois commencé.
    vivant: Option<Arc<Vivant>>,
}

impl Parti {
    fn rendu(&self, fin: &Fin) -> String {
        let lus = |liste: &std::sync::Mutex<Vec<String>>| {
            liste.lock().unwrap_or_else(std::sync::PoisonError::into_inner).clone()
        };
        let mut ecrits = lus(&self.messages);
        let mut rapports = lus(&self.rapports);
        if let Fin::Fini(texte) = fin {
            rapports.push(texte.clone());
            return rendu(&self.conversation, &Fin::Fini(rapports.join("\n\n")), &ecrits);
        }
        // Arrêté ou en échec après un premier rapport : ce rapport reste lu.
        ecrits.extend(rapports);
        rendu(&self.conversation, fin, &ecrits)
    }
}

/// Comment s'est arrêté un sous-agent dont la réponse est finie.
fn issue(vivant: &Vivant) -> Fin {
    let vue = vivant.vue();
    match vue["etat"].as_str() {
        Some("fini") => Fin::Fini(vue["texte"].as_str().unwrap_or_default().trim().to_string()),
        Some("interrompu") => Fin::Arrete,
        _ => Fin::Echec(erreur_dite(&vue["fin"])),
    }
}

/// L'erreur d'un tour en échec, telle que l'utilisateur la lit.
fn erreur_dite(fin: &Value) -> String {
    fin["erreur"]
        .as_str()
        .filter(|erreur| !erreur.is_empty())
        .unwrap_or("The subagent failed.")
        .to_string()
}

impl Lance {
    fn poser(&self, parti: Option<Parti>) {
        *self.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = parti;
    }

    /// Le résultat de l'appel quand la réponse principale s'arrête avant de le lire : le rapport d'un sous-agent déjà
    /// fini, sinon `fin`. Rien : aucun sous-agent n'est parti.
    pub fn a_l_arret(&self, fin: &Fin) -> Option<String> {
        let parti = self
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()?;
        let deja = parti.vivant.as_ref().filter(|vivant| vivant.etat().fini());
        Some(parti.rendu(&deja.map_or_else(|| fin.clone(), |vivant| issue(vivant))))
    }
}

/// Le lanceur d'un appel `task` de la conversation principale.
pub struct LanceurDuTour {
    pub services: Arc<Services>,
    pub vivants: Arc<MutexAsync<Vec<Arc<Vivant>>>>,
    pub suivis: Suivis,
    /// La conversation principale : la sienne, son projet, ce que sa page avait demandé, son historique gardé.
    pub conversation: String,
    pub projet: String,
    pub demande: DemandeDuTour,
    pub historique: bool,
    pub reponses: Arc<Reponses>,
    /// Le tour de la conversation principale : il montre les messages de ses sous-agents.
    pub tour: String,
    /// L'arrêt de la réponse principale : il arrête ses sous-agents ; et la fin de ses appels.
    pub annulation: Annulation,
    pub fin: Annulation,
    /// Les demandes d'accord de la réponse principale.
    pub accords: mpsc::UnboundedSender<DemandeALaConduite>,
    pub appel: String,
    /// Déjà lancé avec les autres sous-agents de la réponse : il n'y a qu'à l'attendre.
    pub prelance: std::sync::Mutex<Option<tokio::task::JoinHandle<Result<String, Echec>>>>,
    /// Le sous-agent lancé pour cet appel, une fois parti (partagé avec son lancement d'avance).
    pub lance: Lance,
}

impl LanceurDuTour {
    /// La conversation du sous-agent : celle de `task_id` (un sous-agent de cette conversation, à reprendre), ou une
    /// neuve.
    async fn conversation(&self, demande: &Demande) -> Result<String, Echec> {
        let Some(id) = &demande.task_id else {
            return Ok(uuid::Uuid::new_v4().to_string());
        };
        let lu = {
            let id = id.clone();
            self.services
                .base
                .faire(move |connexion| moodix_store::sous_agents::parente(connexion, &id))
                .await
        };
        match lu {
            Ok(Some(parente)) if parente.parent == self.conversation => Ok(id.clone()),
            _ => Err(Echec::new(format!(
                "Unknown task_id: {id} is not a subagent of this conversation. Leave task_id empty to start a new one."
            ))),
        }
    }
}

impl Lanceur for LanceurDuTour {
    fn lancer<'a>(&'a self, demande: &'a Demande) -> BoxFuture<'a, Result<String, Echec>> {
        Box::pin(async move {
            let prelance = self
                .prelance
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .take();
            if let Some(prelance) = prelance {
                return prelance
                    .await
                    .unwrap_or_else(|erreur| Err(Echec::new(erreur.to_string())));
            }
            let conversation = self.conversation(demande).await?;
            let nouveau = Nouveau {
                conversation: conversation.clone(),
                projet: self.projet.clone(),
                message: json!({"role": "user", "content": format!("{DEBUT}{}", demande.prompt)}),
                copies: Map::new(),
                demande: self.demande.clone(),
                consignes: Some(String::new()),
                revision: None,
                historique: self.historique,
                messages: None,
                consignes_globales: String::new(),
                regenerer: false,
            };
            let famille = Famille {
                parent: self.conversation.clone(),
                appel: self.appel.clone(),
                genre: demande.genre,
                nom: demande.description.clone(),
                reponses: self.reponses.clone(),
                accords: Some(self.accords.clone()),
                rapports: Arc::default(),
                messages: Arc::default(),
                tour_parent: self.tour.clone(),
            };
            let mut parti = Parti {
                conversation: conversation.clone(),
                rapports: famille.rapports.clone(),
                messages: famille.messages.clone(),
                vivant: None,
            };
            self.lance.poser(Some(parti.clone()));
            let commence = commencer_avec(
                self.services.clone(),
                nouveau,
                self.vivants.clone(),
                self.suivis.clone(),
                None,
                Some(famille),
            )
            .await;
            let vivant = match commence {
                Ok(Commence::Tour(vivant)) => {
                    // La page de la conversation principale dessine son bloc et suit son tour.
                    crate::evenement::publier(
                        &self.services.fil,
                        &self.tour,
                        &self.conversation,
                        &crate::evenement::EvenementTour::SousAgent {
                            appel: self.appel.clone(),
                            conversation: conversation.clone(),
                            nom: demande.description.clone(),
                            genre: demande.genre.nom().to_string(),
                        },
                    );
                    parti.vivant = Some(vivant.clone());
                    self.lance.poser(Some(parti.clone()));
                    vivant
                }
                autre => {
                    self.lance.poser(None);
                    return Err(Echec::new(match autre {
                        Err(probleme) if probleme.code != Code::BoucleTourEnCours => {
                            format!("This subagent could not start: {}", probleme.texte())
                        }
                        _ => format!(
                            "This subagent is still working: wait for its result before resuming it (task_id: {conversation})."
                        ),
                    }));
                }
            };
            // Moodix attend sa fin ; la réponse principale arrêtée l'arrête, une seule fois : un arrêt donné le reste, et
            // le regarder de nouveau tournerait à vide sans laisser le sous-agent finir.
            let arretee = tokio::select! {
                () = finie(&vivant) => false,
                () = self.annulation.annulee() => true,
                () = self.fin.annulee() => true,
            };
            if arretee {
                vivant.annulation.annuler();
                finie(&vivant).await;
            }
            Ok(parti.rendu(&issue(&vivant)))
        })
    }
}

/// Au lancement, dans la conversation d'un tour coupé (`ligne`), chaque appel `task` « resté sans suite » dit ce que son
/// sous-agent est devenu : son rapport s'il avait fini, sinon qu'il se reprend. `coupes` : les conversations dont le
/// tour était ouvert à l'arrêt.
pub(super) async fn rendre_les_coupes(
    services: &Services,
    ligne: &tours::Ligne,
    coupes: &HashSet<String>,
    messages: &mut [Value],
) -> Result<(), Probleme> {
    let debut = messages
        .iter()
        .rposition(|m| m["role"] == "user" && m.get("internal") != Some(&Value::Bool(true)))
        .unwrap_or_default();
    for message in &mut messages[debut..] {
        let sans_suite = message["role"] == "tool"
            && message["content"]
                .as_str()
                .is_some_and(|contenu| contenu.contains("\"unanswered\":true"));
        let Some(appel) = message["tool_call_id"].as_str().filter(|_| sans_suite) else {
            continue;
        };
        let (parent, appel) = (ligne.conversation.clone(), appel.to_string());
        let dossier = services.historique_dossier.clone();
        let lu = services
            .base
            .faire(move |connexion| {
                let Some(id) = moodix_store::sous_agents::de_l_appel(connexion, &parent, &appel)? else {
                    return Ok(None);
                };
                let tour = tours::dernier_de(connexion, &id)?;
                let conversation = conversations::lire(connexion, &dossier, &id)?;
                Ok(tour.map(|tour| (id, tour, conversation)))
            })
            .await?;
        // Un appel du même nom dans une réponse d'avant n'est pas celui-ci.
        let Some((id, tour, conversation)) = lu.filter(|(_, tour, _)| tour.cree_le >= ligne.cree_le) else {
            continue;
        };
        let (rapports, ecrits) = dits(conversation["messages"].as_array().map_or(&[], Vec::as_slice));
        let parti = Parti {
            conversation: id.clone(),
            rapports: Arc::new(std::sync::Mutex::new(rapports)),
            messages: Arc::new(std::sync::Mutex::new(ecrits)),
            vivant: None,
        };
        let fin = match tour.etat.as_str() {
            _ if coupes.contains(&id) => Fin::Interrompu,
            "fini" => {
                let dernier = parti
                    .rapports
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                    .pop();
                Fin::Fini(dernier.unwrap_or_default())
            }
            "echec" => Fin::Echec(erreur_dite(&tour.json["fin"])),
            _ => Fin::Arrete,
        };
        message["content"] = json!(parti.rendu(&fin));
    }
    Ok(())
}

/// Ce qu'un sous-agent a dit depuis sa dernière tâche : ses rapports (ses réponses sans appel), et ce qu'il a écrit en
/// route à la conversation principale.
fn dits(messages: &[Value]) -> (Vec<String>, Vec<String>) {
    let debut = messages
        .iter()
        .rposition(|m| m["role"] == "user" && m["content"].as_str().is_some_and(|c| c.starts_with(DEBUT)))
        .unwrap_or_default();
    let (mut rapports, mut ecrits) = (Vec::new(), Vec::new());
    for message in messages[debut..].iter().filter(|m| m["role"] == "assistant") {
        let appels = message["tool_calls"].as_array().map_or(&[][..], Vec::as_slice);
        if appels.is_empty() {
            rapports.push(message["content"].as_str().unwrap_or_default().trim().to_string());
        }
        for appel in appels {
            if appel["function"]["name"] == sous_agent::MESSAGE
                && let Ok(lus) =
                    moodix_outils::arguments::lire(appel["function"]["arguments"].as_str().unwrap_or_default())
                && let Some(texte) = lus.get("message").and_then(Value::as_str)
            {
                ecrits.push(texte.trim().to_string());
            }
        }
    }
    (rapports, ecrits)
}
