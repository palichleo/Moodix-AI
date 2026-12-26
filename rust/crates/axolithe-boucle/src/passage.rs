//! Un passage : une demande au modèle et la lecture de sa réponse (`/api/chat` de server.mjs), avec ce que la page
//! faisait du flux (les mots et la réflexion accumulés, un appel écrit en texte coupé, la raison de la fin). Ce
//! qu'un appel demande à la boucle (`local_tool_request`) est rendu dans `Demande`, sous la forme exacte que la
//! page recevait.

use std::path::Path;
use std::sync::Arc;

use futures_util::StreamExt;
use serde_json::{Map, Value, json};

use crate::appels::{self, Appel};
use crate::contexte::{self, CatalogueDuChat, VueDuModele};
use crate::lectures;
use axolithe_agent::appel::Outil;
use axolithe_agent::appel_en_texte::{
    Recherche, appel_ecrit_a, appels_ecrits, noms_offerts, outil_nomme, suite_refusee,
};
use axolithe_agent::corps::{conversation, plafond_des_lectures};
use axolithe_agent::formulation::Formulation;
use axolithe_agent::reflexion::borner_l_entiere;
use axolithe_agent::valeur::liste;
use axolithe_agent::{avis, film, references, remarques, sorties};
use axolithe_core::file::Case;
use axolithe_core::{Annulation, Code, Probleme};
use axolithe_distants::{Demande as DemandeAuModele, Echec, Fournisseur, Morceau, Reponse};
use axolithe_outils::Boite;
use axolithe_store::prises::Session;
use axolithe_store::{Base, messages};

/// Dans la demande : les outils restent écrits, et le modèle ne peut en appeler aucun (l'annonce d'une vidéo).
pub(crate) const SANS_APPEL: &str = "sansAppel";

/// Une prise que le modèle demande à regarder.
#[derive(Debug, Clone, PartialEq)]
pub struct PriseDemandee {
    pub appel: Value,
    pub run_id: Value,
    pub index: Value,
    /// Sa conversation, quand c.est une autre du projet.
    pub conversation: Option<Value>,
    pub workflow: Value,
}

/// Ce que l'appel du modèle demande à la boucle (`local_tool_request`), et son JSON pour la page.
#[derive(Debug, Clone, PartialEq)]
pub enum Demande {
    /// Refusé avant toute lecture ou création : le modèle apprend pourquoi.
    Invalide { appel: Value, message: String },
    /// Un outil qui n'est pas offert dans cette demande (un autre nom, un outil inventé, une création retirée après
    /// un échec) : pas fait, et pas gardé comme un appel (l'historique ne connaît que ses outils). Le modèle lit
    /// l'erreur exacte (`message`) dans une note interne et peut se corriger ; la réponse continue.
    Inconnu { nom: String, message: String },
    /// Une prise à lire.
    Sortie(Box<PriseDemandee>),
    /// Plusieurs prises, montrées ensemble sur une planche.
    Sorties {
        appel: Value,
        prises: Vec<Value>,
        workflow: String,
    },
    /// Des références à regarder ; `note` : montrées avant une création que le modèle a demandée.
    Ressources {
        appel: Value,
        ids: Vec<String>,
        workflow: String,
        note: Option<String>,
    },
    /// Quelles références a le projet : `liste`, le résultat que le modèle lit.
    ListeDesReferences { appel: Value, liste: Value },
    /// Des remarques sur des prises, ou une question entre deux : la page demande, la réponse est le résultat.
    SurPrises { appel: Value, json: Value },
    /// Un avis à poser sur des prises.
    Avis { appel: Value, json: Value },
    /// Un film confié à la Bobine.
    Film { appel: Value, json: Value },
    /// Une création proposée (ou un fichier à télécharger d'abord) : la vue que la page montre.
    Creation { appel: Value, json: Value },
    /// Renvoyée avant toute création avec ce qu'il faut améliorer (`retry`).
    Relance { appel: Value, message: String },
    /// Un personnage à mettre dans une vidéo sans son image (`character`) : l'application la fait d'abord.
    Personnage { appel: Value, json: Value },
    /// Le même appel une troisième fois de suite : il n'est pas fait, le modèle lit pourquoi (`message`).
    Repete { appel: Value, message: String },
    /// Des appels d'agent qui se suivent dans la réponse (`axolithe-outils`), faits dans l'ordre par la conduite :
    /// tels que la conversation les garde, et les arguments que le modèle a vraiment écrits, pour l'outil. `laisses` :
    /// les noms des appels de la réponse qui ne sont pas faits (trop nombreux, ou après un autre outil), à dire au modèle.
    Agent {
        appels: Vec<Value>,
        ecrits: Vec<String>,
        laisses: Vec<String>,
    },
}

impl Demande {
    pub fn appel(&self) -> &Value {
        match self {
            Demande::Invalide { appel, .. }
            | Demande::Sorties { appel, .. }
            | Demande::Ressources { appel, .. }
            | Demande::ListeDesReferences { appel, .. }
            | Demande::SurPrises { appel, .. }
            | Demande::Avis { appel, .. }
            | Demande::Film { appel, .. }
            | Demande::Creation { appel, .. }
            | Demande::Relance { appel, .. }
            | Demande::Personnage { appel, .. }
            | Demande::Repete { appel, .. } => appel,
            Demande::Sortie(prise) => &prise.appel,
            Demande::Agent { appels, .. } => appels.first().unwrap_or(&Value::Null),
            Demande::Inconnu { .. } => &Value::Null,
        }
    }

    /// Les appels que la réponse garde : un seul, sauf des appels d'agent qui se suivent.
    pub fn appels(&self) -> Vec<Value> {
        match self {
            Demande::Agent { appels, .. } => appels.clone(),
            Demande::Inconnu { .. } => Vec::new(),
            Demande::Invalide { .. }
            | Demande::Sortie(_)
            | Demande::Sorties { .. }
            | Demande::Ressources { .. }
            | Demande::ListeDesReferences { .. }
            | Demande::SurPrises { .. }
            | Demande::Avis { .. }
            | Demande::Film { .. }
            | Demande::Creation { .. }
            | Demande::Relance { .. }
            | Demande::Personnage { .. }
            | Demande::Repete { .. } => vec![self.appel().clone()],
        }
    }

    /// L'identifiant de l'appel.
    pub fn id(&self) -> String {
        self.appel()
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string()
    }

    /// Ce que la page recevait (`local_tool_request`).
    pub fn json(&self) -> Value {
        match self {
            Demande::Invalide { appel, message } | Demande::Repete { appel, message } => {
                json!({"kind": "invalid", "call": appel, "message": message})
            }
            Demande::Inconnu { nom, message } => {
                json!({"kind": "invalid", "call": {"type": "function", "function": {"name": nom}}, "message": message})
            }
            Demande::Sortie(prise) => {
                let PriseDemandee {
                    appel,
                    run_id,
                    index,
                    conversation,
                    workflow,
                } = prise.as_ref();
                let mut objet = Map::new();
                objet.insert("kind".into(), json!("output"));
                objet.insert("call".into(), appel.clone());
                objet.insert("runId".into(), run_id.clone());
                objet.insert("outputIndex".into(), index.clone());
                if let Some(conversation) = conversation {
                    objet.insert("conversationId".into(), conversation.clone());
                }
                objet.insert("workflowName".into(), workflow.clone());
                Value::Object(objet)
            }
            Demande::Sorties {
                appel,
                prises,
                workflow,
            } => {
                json!({"kind": "outputs", "call": appel, "takes": prises, "workflowName": workflow})
            }
            Demande::Ressources {
                appel,
                ids,
                workflow,
                note,
            } => {
                let mut objet = Map::new();
                objet.insert("kind".into(), json!("resource"));
                objet.insert("call".into(), appel.clone());
                objet.insert("resourceId".into(), json!(ids.first()));
                objet.insert("resourceIds".into(), json!(ids));
                objet.insert("workflowName".into(), json!(workflow));
                if let Some(note) = note {
                    objet.insert("note".into(), json!(note));
                }
                Value::Object(objet)
            }
            Demande::ListeDesReferences { appel, .. } => json!({"kind": "references", "call": appel}),
            Demande::Relance { appel, message } => json!({"kind": "retry", "call": appel, "message": message}),
            Demande::Agent { appels, .. } => json!({"kind": "agent", "calls": appels}),
            Demande::SurPrises { json, .. }
            | Demande::Avis { json, .. }
            | Demande::Film { json, .. }
            | Demande::Creation { json, .. }
            | Demande::Personnage { json, .. } => json.clone(),
        }
    }
}

/// Un appel d'outil que la réponse portait et que rien n'a pu lire en entier : rien n'en est fait. La conduite le
/// redemande au modèle (`conduite/manque.rs`), sinon la réponse finit comme le dit `raison`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Manque {
    /// L'outil offert qu'il nommait ; rien : pas su.
    pub outil: Option<String>,
    pub raison: Raison,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Raison {
    /// La réponse s'est arrêtée à sa longueur maximale au milieu de l'appel.
    Coupe,
    /// Écrit dans les mots de la réponse, qui gardent ce qui le précède.
    EnTexte,
    /// Illisible, et l'erreur que cela donne.
    Illisible(Code),
}

/// Ce qu'un passage a reçu du modèle.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Sortie {
    /// Les mots montrés (sans l'appel écrit en texte).
    pub texte: String,
    pub raisonnement: String,
    /// `finish_reason` du dernier morceau qui en avait un.
    pub fin: String,
    /// Un appel écrit en texte a été coupé (`leaked`).
    pub coupe: bool,
    pub demande: Option<Demande>,
    /// À la place de `demande` : l'appel qui n'a pas pu être lu.
    pub manque: Option<Manque>,
    /// Les références retirées pour la liste du modèle.
    pub retirees: Vec<Value>,
    /// Ce que le passage a coûté (jetons, cache repris, vitesses), tel que le modèle l'a dit.
    pub mesure: crate::compaction::mesure::Mesure,
    /// La taille estimée de la demande (sans le modèle), et celle de ce qu'elle a de fixe (système, outils).
    pub estime: u64,
    pub fixe_estime: u64,
    /// La demande dépassait le seuil : elle n'est pas partie, et voici sa taille. La conduite allège, puis recommence.
    pub trop_plein: Option<u64>,
    /// L'empreinte de chaque partie de la demande (outils, messages) : le début a-t-il changé depuis la précédente ?
    pub empreintes: Vec<u64>,
}

impl Sortie {
    /// Cette réponse, dont l'appel n'a pas pu être lu ; sans outil offert, l'erreur tout de suite.
    fn manquee(mut self, outil: Option<String>, raison: Raison, definitions: &[Value]) -> Result<Sortie, Probleme> {
        if let (Raison::Illisible(code), []) = (raison, definitions) {
            return Err(Probleme::new(code));
        }
        let offert = |nom: &String| definitions.iter().any(|d| nom_de(d) == nom);
        let outil = outil.filter(offert);
        tracing::warn!("Appel d'outil pas lu ({raison:?}, outil {outil:?}).");
        self.manque = Some(Manque { outil, raison });
        Ok(self)
    }

    /// Pour qui ne redemande rien : un appel illisible est l'erreur de la réponse.
    pub fn sans_reprise(self) -> Result<Sortie, Probleme> {
        match &self.manque {
            Some(Manque {
                raison: Raison::Illisible(code),
                ..
            }) => Err(Probleme::new(*code)),
            _ => Ok(self),
        }
    }
}

/// Le contrôle de la taille d'une demande avant qu'elle parte.
pub struct Controle<'a> {
    /// Ce que les comptes du modèle ont appris de la conversation (le facteur qui corrige l'estimation).
    pub suivi: &'a axolithe_agent::compaction::suivi::Suivi,
    /// Le seuil (H) : au-delà, la demande ne part pas.
    pub seuil: u64,
}

/// Ce qu'un passage reçoit de la boucle.
pub struct Entree<'a> {
    pub base: &'a Base,
    pub donnees: &'a Path,
    pub session: &'a Arc<Session>,
    pub historique: bool,
    /// La demande comme la page l'envoyait à `/api/chat` (`chatRequest` et ce qui l'accompagne).
    pub demande: Value,
    pub vue: &'a VueDuModele,
    pub catalogue: &'a CatalogueDuChat,
    pub fournisseur: &'a dyn Fournisseur,
    pub creations: &'a dyn crate::creations::Creations,
    /// Les outils déjà donnés dans ce tour (`runtime.turns`).
    pub tours: i64,
    /// Les lectures comptées pour ce tour (`readsOf(turnId)`), augmentées ici.
    pub lectures: &'a mut i64,
    /// La case qu'il tient (`axolithe_core::file`).
    pub case: Case,
    pub annulation: Annulation,
    /// Les outils d'agent, quand la capacité Agent est allumée : donnés au modèle avec ceux de la création.
    pub agent: Option<&'a Boite>,
    /// Le dernier appel du tour et combien de fois de suite (`repete`), augmenté ici pour un outil d'Axolithe.
    pub repete: &'a mut crate::repete::Repete,
    /// Le contrôle de sa taille ; rien : la demande part telle quelle (fenêtre inconnue, ou rien à alléger).
    pub controle: Option<Controle<'a>>,
}

/// Chaque morceau reçu du modèle, tel quel (le flux de `/api/chat`), et la demande de la boucle quand il y en a une.
pub trait Relais: Send {
    fn morceau(&mut self, valeur: &Value);
}

/// Une erreur du passage : la phrase, et si elle finit le tour sans rien montrer d'autre.
pub fn echec_en_probleme(echec: Echec) -> Probleme {
    echec.probleme()
}

fn porte_une_image(message: &Value) -> bool {
    let parties = message.get("content").and_then(Value::as_array);
    parties.is_some_and(|parties| parties.iter().any(|partie| partie["type"] == "image_url"))
}

/// Fait un passage entier.
pub async fn passer(entree: Entree<'_>, relais: &mut dyn Relais) -> Result<Sortie, Probleme> {
    let construit = contexte::construire(
        entree.base,
        entree.donnees,
        entree.session,
        entree.historique,
        &entree.demande,
        entree.vue,
        entree.catalogue,
        entree.tours,
        true,
        false,
    )
    .await?;
    let page = conversation(&entree.demande);
    let outils_permis = entree.demande.get("tools") != Some(&Value::Bool(false));
    // Après une création ratée, l'Agent allumé : plus d'outil de création, ceux de l'agent restent.
    let agent_permis = outils_permis || entree.demande.get("agentTools") == Some(&Value::Bool(true));
    let sans_appel = entree.demande.get(SANS_APPEL) == Some(&Value::Bool(true));
    let mut sortie = Sortie {
        retirees: construit.retirees.clone(),
        ..Sortie::default()
    };
    let mut definitions = construit.definitions;
    let mut charge = construit.charge;
    // Les outils de la création (et des lectures), avant ceux de l'agent : une création reste seule dans sa réponse.
    let noms_d_axolithe: Vec<String> = definitions.iter().map(|d| nom_de(d).to_string()).collect();
    let agent = entree.agent.filter(|_| agent_permis);
    if let Some(boite) = agent {
        crate::agent::ajouter(&mut charge, &mut definitions, boite);
    }
    axolithe_agent::rappels::poser_au_debut(&mut charge, &entree.demande);
    let offerts = noms_offerts(&definitions);
    let recherche = if !sans_appel && (outils_permis || agent.is_some()) {
        Recherche::AppelSur(&offerts)
    } else {
        Recherche::TouteBalise
    };
    if sans_appel && charge.get("tools").is_some() {
        charge["tool_choice"] = json!("none");
    }
    // La bobine du modèle local, confiée par l'application : ses mots sont tout ce que l'outil prend ; le modèle
    // n'est demandé que pour les plans (/api/montages/arrange), pas pour cet appel.
    if entree.vue.formulation != Formulation::Capable
        && !sans_appel
        && film::demande_de_bobine(page)
        && definitions.iter().any(|d| nom_de(d) == film::OUTIL_FILM)
    {
        let arguments = axolithe_core::json::ecrire(
            &json!({"request": axolithe_store::texte::debut(&film::dernier_demande(page), film::DEMANDE_MAX)}),
        );
        let appel = Appel {
            id: appels::nouvel_id(),
            nom: film::OUTIL_FILM.into(),
            arguments: arguments.clone(),
        }
        .json();
        let fin = json!({"choices": [{"delta": {}, "finish_reason": "tool_calls"}]});
        relais.morceau(&fin);
        sortie.fin = "tool_calls".into();
        let demande = match film::demande_de_film(&arguments, page, false) {
            Ok(film) => Demande::Film {
                json: film.json(&appel),
                appel,
            },
            Err(probleme) => Demande::Invalide {
                appel,
                message: probleme.texte(),
            },
        };
        relais.morceau(&json!({"local_tool_request": demande.json()}));
        sortie.demande = Some(demande);
        return Ok(sortie);
    }
    // Sa taille : estimée, corrigée par ce que le modèle a compté jusque-là ; près du seuil, comptée par le modèle
    // quand il sait compter. Au-delà, elle ne part pas : la conduite allège la conversation d'abord.
    sortie.estime = axolithe_agent::compaction::estimation::charge(&charge);
    sortie.fixe_estime = axolithe_agent::compaction::estimation::fixe(&charge);
    sortie.empreintes = axolithe_agent::compaction::rythme::empreintes(&charge);
    let prise = match &entree.controle {
        Some(controle) => controle.suivi.corrige(sortie.estime),
        None => sortie.estime,
    };
    if let Some(place) = entree.vue.place_d_une_reponse(prise) {
        borner_l_entiere(&mut charge, place);
    }
    if let Some(controle) = &entree.controle
        && controle.suivi.corrige(sortie.estime) > controle.seuil
    {
        let corrigee = controle.suivi.corrige(sortie.estime);
        // Le compte du moteur quand il est exact ; sans ses images, au moins l'estimation ; d'après la longueur
        // seule (un service), l'estimation corrigée.
        let taille = match entree.fournisseur.compter(&charge).await {
            Ok(compte) => match compte.precision {
                axolithe_distants::Precision::Exact | axolithe_distants::Precision::Estimated => compte.used,
                axolithe_distants::Precision::TextOnly => compte.used.max(corrigee),
                axolithe_distants::Precision::Rough => corrigee,
            },
            Err(_) => corrigee,
        };
        if taille > controle.seuil {
            sortie.trop_plein = Some(taille);
            return Ok(sortie);
        }
    }
    // Un service peut dire que ce modèle ne voit pas les images. Celle du message d'aujourd'hui : il est refusé, et le
    // dit. Celles d'avant faisaient refuser chaque message suivant : la demande repart en les disant en mots, comme à un
    // modèle connu pour ne pas les voir.
    let d_aujourd_hui = page.iter().rfind(|message| messages::ecrit_par_l_utilisateur(message));
    let en_mots = (!d_aujourd_hui.is_some_and(porte_une_image)
        && liste(Some(&charge), "messages").iter().any(porte_une_image))
    .then(|| axolithe_agent::corps::sans_images(&charge));
    let repondre = |corps| {
        entree.fournisseur.repondre(DemandeAuModele {
            corps,
            breve: false,
            case: entree.case,
            annulation: entree.annulation.clone(),
        })
    };
    let reponse = match (repondre(charge).await, en_mots) {
        (Err(Echec::Dit { probleme, .. }), Some(en_mots)) if probleme.code == Code::DistantSansImages => {
            repondre(en_mots).await
        }
        (reponse, _) => reponse,
    };
    let Reponse::Flux(mut flux) = reponse.map_err(echec_en_probleme)? else {
        return Err(Probleme::new(Code::BoucleErreurInattendue));
    };
    let mut appels: Vec<Appel> = Vec::new();
    let mut en_trop = std::collections::BTreeMap::new();
    let mut illisible: Option<String> = None;
    let mut en_texte = String::new();
    while let Some(morceau) = flux.next().await {
        let valeur = match morceau {
            Ok(Morceau::Json(valeur)) => valeur,
            // `JSON.parse` refusait la trame : une erreur que personne n'avait dite.
            Ok(Morceau::Illisible(_)) => return Err(Probleme::new(Code::BoucleErreurInattendue)),
            Err(echec) => {
                let probleme = echec.probleme();
                illisible = suite_refusee(&probleme.texte()).map(str::to_string);
                if illisible.is_some() {
                    break;
                }
                return Err(probleme);
            }
        };
        sortie.mesure.lire(&valeur);
        let choix = valeur.pointer("/choices/0");
        let delta = choix.and_then(|c| c.get("delta")).cloned().unwrap_or(Value::Null);
        appels::recueillir(&mut appels, &mut en_trop, &delta)?;
        if let Some(raison) = choix.and_then(|c| c.get("finish_reason")).and_then(Value::as_str) {
            sortie.fin = raison.to_string();
        }
        relais.morceau(&valeur);
        accumuler(&mut sortie, &mut en_texte, &delta, recherche);
    }
    // Écrite en entier : des accents graves restés ouverts sont du texte, comme Markdown les montre.
    couper(&mut sortie, &mut en_texte, recherche, false);
    if sans_appel {
        return Ok(sortie);
    }
    // Un appel que le moteur n'a pas su relire (juste, mais ses paramètres dans un autre ordre), ou que le modèle a écrit
    // dans ses mots : lu ici, et fait comme les autres.
    let ecrit = match &illisible {
        Some(suite) if appels::premier_entier(&appels).is_none() => {
            Some((suite.as_str(), Raison::Illisible(Code::BoucleMoteurIllisible)))
        }
        Some(_) => None,
        None => (sortie.coupe && appels.is_empty() && !definitions.is_empty() && sortie.fin != "length")
            .then_some((en_texte.as_str(), Raison::EnTexte)),
    };
    if let Some((texte, raison)) = ecrit {
        let commence = appels.first().map(|a| a.nom.clone()).unwrap_or_default();
        let lus = appels_ecrits(texte, &definitions, &commence).filter(|_| appels.len() <= 1);
        let Some(lus) = lus else {
            let nom = if commence.is_empty() {
                outil_nomme(texte, &definitions)
            } else {
                Some(commence)
            };
            return sortie.manquee(nom, raison, &definitions);
        };
        appels = lus
            .into_iter()
            .map(|(nom, arguments)| Appel {
                id: appels::nouvel_id(),
                nom,
                arguments,
            })
            .collect();
    }
    if illisible.is_some() || ecrit.is_some() {
        sortie.fin = "tool_calls".into();
    }
    if appels.is_empty() {
        return Ok(sortie);
    }
    appels::distinguer(&mut appels, page);
    // La réponse s'est arrêtée dans le dernier appel : à sa longueur maximale, ou pour une autre raison.
    if sortie.fin != "tool_calls" {
        let raison = if sortie.fin == "length" {
            Raison::Coupe
        } else {
            Raison::Illisible(Code::BoucleAppelIncomplet)
        };
        return sortie.manquee(appels.pop().map(|appel| appel.nom), raison, &definitions);
    }
    // Des appels d'agent qui se suivent : tous, dans l'ordre (jusqu'au premier qui n'en est pas un).
    if let Some(boite) = agent
        && let Some(demande) = appels_d_agent(boite, &appels, en_trop.into_values(), &noms_d_axolithe)
    {
        sortie.demande = Some(demande);
        return Ok(sortie);
    }
    // Un outil par message : le premier, s'il est entier ; le modèle demandera les autres ensuite.
    if appels.len() > 1 && appels::premier_entier(&appels).is_some() {
        appels.truncate(1);
    }
    if appels.len() != 1 || definitions.is_empty() {
        let nom = appels.swap_remove(0).nom;
        return sortie.manquee(Some(nom), Raison::Illisible(Code::AgentOutilIndisponible), &definitions);
    }
    // Un outil qui n'est pas offert : le modèle lit l'erreur exacte et peut se corriger, la réponse continue.
    if !definitions.iter().any(|d| nom_de(d) == appels[0].nom) {
        let demande = Demande::Inconnu {
            nom: appels[0].nom.clone(),
            message: inconnu(&appels[0].nom, &definitions),
        };
        relais.morceau(&json!({"local_tool_request": demande.json()}));
        sortie.demande = Some(demande);
        return Ok(sortie);
    }
    // Ses arguments réparés quand le schéma de l'outil ne laisse aucun doute, avant tout refus.
    let appel = reparer(&appels[0], &definitions);
    if axolithe_core::json::lire(appel.arguments.as_bytes()).is_err() {
        let raison = Raison::Illisible(Code::ParametresAppelInvalides);
        return sortie.manquee(Some(appel.nom), raison, &definitions);
    }
    // Le même appel une troisième fois de suite : il n'est pas fait, le modèle lit pourquoi.
    if let Some(message) = entree.repete.compter(&appel.nom, &appel.arguments) {
        let demande = Demande::Repete {
            appel: appel_natif(&appel)?,
            message,
        };
        relais.morceau(&json!({"local_tool_request": demande.json()}));
        sortie.demande = Some(demande);
        return Ok(sortie);
    }
    let lu = Lecture {
        creations: entree.creations,
        catalogue: entree.catalogue,
        base: entree.base,
        session: entree.session,
        historique: entree.historique,
        demande: &entree.demande,
        page,
        vue: entree.vue,
        lectures: entree.lectures,
        case: entree.case,
    };
    let demande = interpreter(lu, &appel).await?;
    if let Some(demande) = &demande {
        relais.morceau(&json!({"local_tool_request": demande.json()}));
    }
    sortie.demande = demande;
    Ok(sortie)
}

/// La demande d'un résumé (l'allègement du contexte, niveau 4) : la même que celle d'un passage, sur la conversation
/// telle que le modèle vient de la lire (le moteur en reprend le début de son cache), avec `consigne` ajoutée à la
/// fin en message interne, sa réponse bornée à `sortie_max` jetons ; elle dit déjà de ne pas réfléchir. Les outils y
/// restent (les retirer changerait son début) ; la consigne interdit de les appeler.
pub async fn charge_du_resume(entree: Entree<'_>, consigne: &str, sortie_max: u64) -> Result<Value, Probleme> {
    let mut demande = entree.demande.clone();
    if let Some(messages) = demande.get_mut("messages").and_then(Value::as_array_mut) {
        messages.push(json!({"role": "user", "internal": true, "content": consigne}));
    }
    let construit = contexte::construire(
        entree.base,
        entree.donnees,
        entree.session,
        entree.historique,
        &demande,
        entree.vue,
        entree.catalogue,
        entree.tours,
        false,
        false,
    )
    .await?;
    let mut charge = construit.charge;
    let mut definitions = construit.definitions;
    let outils_permis = demande.get("tools") != Some(&Value::Bool(false));
    let agent_permis = outils_permis || demande.get("agentTools") == Some(&Value::Bool(true));
    if let Some(boite) = entree.agent.filter(|_| agent_permis) {
        crate::agent::ajouter(&mut charge, &mut definitions, boite);
    }
    axolithe_agent::rappels::poser_au_debut(&mut charge, &demande);
    if let Some(objet) = charge.as_object_mut() {
        objet.insert("max_tokens".into(), json!(sortie_max));
    }
    Ok(charge)
}

/// Les appels d'agent en tête de la réponse, tels que la conversation les garde ; rien quand le premier appel n'en
/// est pas un. Un nom d'un autre outil prend celui de l'outil visé ; des arguments qui ne sont pas du JSON sont
/// gardés vides dans la conversation (l'outil rend au modèle l'erreur exacte sur ceux qu'il a écrits). Un identifiant
/// déjà pris dans la réponse, ou que l'historique refuse, est remplacé : un résultat répond à un seul appel.
/// `en_trop` : les noms des appels au-delà du plafond.
fn appels_d_agent(
    boite: &Boite,
    appels: &[Appel],
    en_trop: impl Iterator<Item = String>,
    noms_d_axolithe: &[String],
) -> Option<Demande> {
    let vise = |appel: &Appel| {
        if noms_d_axolithe.contains(&appel.nom) {
            None
        } else {
            crate::agent::outil_vise(boite, &appel.nom)
        }
    };
    vise(appels.first()?)?;
    let mut pris = std::collections::HashSet::new();
    let (gardes, ecrits): (Vec<Value>, Vec<String>) = appels
        .iter()
        .map_while(|appel| {
            let outil = vise(appel)?;
            let lisibles = axolithe_core::json::lire(appel.arguments.as_bytes()).is_ok()
                && axolithe_store::js::longueur(&appel.arguments) <= messages::ARGUMENTS_MAX;
            let id = if axolithe_store::texte::motifs::appel_id().is_match(&appel.id) && pris.insert(appel.id.clone()) {
                appel.id.clone()
            } else {
                appels::nouvel_id()
            };
            let garde = Appel {
                id,
                nom: outil,
                arguments: if lisibles { appel.arguments.clone() } else { "{}".into() },
            };
            Some((garde.json(), appel.arguments.clone()))
        })
        .unzip();
    let laisses = appels[gardes.len()..]
        .iter()
        .map(|appel| appel.nom.clone())
        .chain(en_trop)
        .collect();
    Some(Demande::Agent {
        appels: gardes,
        ecrits,
        laisses,
    })
}

/// Les arguments d'un appel réparés d'après le schéma de son outil (`axolithe_outils::arguments`, comme pour l'agent) :
/// un nombre écrit en texte, un champ facultatif à `null`, un paramètre nommé à la casse près, des arguments encodés
/// deux fois. Rien n'est réparé dans le doute : l'appel part tel quel, et l'outil dit au modèle ce qui ne va pas.
fn reparer(appel: &Appel, definitions: &[Value]) -> Appel {
    let schema = definitions
        .iter()
        .find(|d| nom_de(d) == appel.nom)
        .and_then(|d| d.pointer("/function/parameters"));
    let (Some(schema), Ok(saisis)) = (schema, axolithe_outils::arguments::lire(&appel.arguments)) else {
        return appel.clone();
    };
    match axolithe_outils::arguments::reparer(saisis, schema) {
        Ok(repares) if axolithe_core::json::lire(appel.arguments.as_bytes()).ok().as_ref() != Some(&repares) => Appel {
            arguments: axolithe_core::json::ecrire(&repares),
            ..appel.clone()
        },
        Ok(_) | Err(_) => appel.clone(),
    }
}

/// L'erreur qu'un appel d'un outil non offert rend au modèle : son nom exact, et les outils qu'il a. Une création
/// retirée pour la suite du message (après un échec, à la limite des créations) le dit.
pub fn inconnu(nom: &str, definitions: &[Value]) -> String {
    let offerts: Vec<&str> = definitions.iter().map(nom_de).collect();
    let raison = if axolithe_store::messages::OUTILS.contains(&nom) {
        "is not available for the rest of this message"
    } else {
        "does not exist"
    };
    format!(
        "Error: the tool \"{nom}\" {raison}; this call was not run. Available tools: {}.",
        offerts.join(", ")
    )
}

fn nom_de(definition: &Value) -> &str {
    definition
        .pointer("/function/name")
        .and_then(Value::as_str)
        .unwrap_or_default()
}

/// Ce que la page faisait d'un morceau : les mots (coupés à un appel écrit en texte, gardé dans `en_texte`), la réflexion.
fn accumuler(sortie: &mut Sortie, en_texte: &mut String, delta: &Value, recherche: Recherche<'_>) {
    let mots = delta.get("content").and_then(Value::as_str).unwrap_or_default();
    if sortie.coupe {
        en_texte.push_str(mots);
    } else {
        sortie.texte.push_str(mots);
        couper(sortie, en_texte, recherche, true);
    }
    sortie.raisonnement.push_str(
        delta
            .get("reasoning_content")
            .and_then(Value::as_str)
            .unwrap_or_default(),
    );
}

/// Les mots de la réponse, sans l'appel écrit en texte qu'ils portent (`ouvert` : elle arrive encore).
fn couper(sortie: &mut Sortie, en_texte: &mut String, recherche: Recherche<'_>, ouvert: bool) {
    if !sortie.coupe
        && let Some(coupe) = appel_ecrit_a(&sortie.texte, recherche, ouvert)
    {
        *en_texte = sortie.texte.split_off(coupe);
        sortie.texte.truncate(sortie.texte.trim_end().len());
        sortie.coupe = true;
    }
}

/// Ce qu'il faut pour lire un appel.
struct Lecture<'a> {
    creations: &'a dyn crate::creations::Creations,
    catalogue: &'a CatalogueDuChat,
    base: &'a Base,
    session: &'a Arc<Session>,
    historique: bool,
    demande: &'a Value,
    page: &'a [Value],
    vue: &'a VueDuModele,
    lectures: &'a mut i64,
    case: Case,
}

/// L'appel tel que la conversation le garde (`nativeFields`).
pub(crate) fn appel_natif(appel: &Appel) -> Result<Value, Probleme> {
    let mut message = Map::new();
    message.insert("role".into(), json!("assistant"));
    message.insert("tool_calls".into(), json!([appel.json()]));
    let champs = messages::champs_natifs(&message)?;
    champs
        .get("tool_calls")
        .and_then(Value::as_array)
        .and_then(|appels| appels.first())
        .cloned()
        .ok_or_else(|| Probleme::new(Code::BoucleAppelInvalide))
}

/// Un refus dit au modèle (`rejectCall`) : ses arguments étaient faux, il peut corriger. Une panne de fonctionnement
/// (carte prise, application qui ferme, erreur imprévue) finit le tour.
fn refuser(appel: Value, probleme: Probleme) -> Result<Option<Demande>, Probleme> {
    match probleme.statut {
        409 | 503 | 500 => Err(probleme),
        _ => Ok(Some(Demande::Invalide {
            appel,
            message: probleme.texte(),
        })),
    }
}

/// Le refus de `voulues` images de plus quand le message n'en a plus autant à regarder.
fn trop_de_lectures(lu: &Lecture<'_>, voulues: usize) -> Option<Probleme> {
    let reste = (plafond_des_lectures(lu.demande) - *lu.lectures).max(0);
    (voulues as i64 > reste).then(|| {
        Probleme::new(Code::BoucleLecturesRestantes)
            .avec("n", reste)
            .avec("s", if reste > 1 { "s" } else { "" })
    })
}

fn conversation_de(demande: &Value) -> String {
    demande
        .get("conversationId")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

/// Ce que l'appel demande (`local_tool_request`), ou rien (une création : la boucle la fait).
async fn interpreter(lu: Lecture<'_>, appel: &Appel) -> Result<Option<Demande>, Probleme> {
    let conversation = conversation_de(lu.demande);
    let projet = contexte::projet_de(lu.demande);
    match Outil::depuis(&appel.nom) {
        Some(Outil::LectureSortie) => {
            let natif = appel_natif(appel)?;
            let Some(arguments) = axolithe_agent::json::lire(&texte_des_arguments(&natif)) else {
                return Err(Probleme::new(Code::BoucleParametresSortie));
            };
            if let Some(probleme) = trop_de_lectures(&lu, 1) {
                return refuser(natif, probleme);
            }
            let session = lu.session.clone();
            let historique = lu.historique;
            let lue = lu
                .base
                .faire(move |connexion| {
                    lire_les_prises(connexion, &session, &conversation, &projet, &arguments, historique)
                })
                .await;
            match lue {
                Err(probleme) => refuser(natif, probleme),
                Ok(Lues::Plusieurs(prises)) => {
                    *lu.lectures += 1;
                    let workflow = prises
                        .iter()
                        .map(|p| format!("PRISE {}", p["take"]))
                        .collect::<Vec<_>>()
                        .join(", ");
                    Ok(Some(Demande::Sorties {
                        appel: natif,
                        prises,
                        workflow,
                    }))
                }
                Ok(Lues::Une {
                    metadonnees,
                    conversation,
                }) => {
                    *lu.lectures += 1;
                    Ok(Some(Demande::Sortie(Box::new(PriseDemandee {
                        appel: natif,
                        run_id: metadonnees["run_id"].clone(),
                        index: metadonnees["output_index"].clone(),
                        conversation,
                        workflow: metadonnees.get("workflow").cloned().unwrap_or(Value::Null),
                    }))))
                }
            }
        }
        Some(Outil::LectureReference) if !lu.vue.vision || references::demande_la_liste(&appel.arguments) => {
            let mut sans_numero = appel.clone();
            sans_numero.arguments = "{}".into();
            let catalogue = axolithe_store::references::catalogue(lu.base, &projet).await?;
            Ok(Some(Demande::ListeDesReferences {
                appel: appel_natif(&sans_numero)?,
                liste: references::liste_du_projet(&catalogue),
            }))
        }
        Some(Outil::LectureReference) => {
            let catalogue = references_vues(lu.base, &projet).await?;
            let numerotes = references::numeros_en_ids(&appel.arguments, &catalogue);
            let mut appel_lu = appel.clone();
            if let Ok(arguments) = &numerotes {
                appel_lu.arguments = arguments.clone();
            }
            let natif = appel_natif(&appel_lu)?;
            let Some(arguments) = axolithe_agent::json::lire(&texte_des_arguments(&natif)) else {
                return Err(Probleme::new(Code::BoucleParametresRessource));
            };
            if let Err(probleme) = numerotes {
                return refuser(natif, probleme);
            }
            let ids = match references::ids_a_lire(&arguments) {
                Ok(ids) => ids,
                Err(probleme) => return refuser(natif, probleme),
            };
            if let Some(probleme) = trop_de_lectures(&lu, ids.len()) {
                return refuser(natif, probleme);
            }
            let mut choisies = Vec::new();
            for id in &ids {
                match axolithe_store::references::active(lu.base, id).await {
                    Ok(fiche) => choisies.push(fiche),
                    Err(probleme) => return refuser(natif, probleme),
                }
            }
            *lu.lectures += ids.len() as i64;
            let workflow = choisies
                .iter()
                .map(|f| {
                    format!(
                        "{} · {}",
                        axolithe_agent::valeur::dit(f.get("label")),
                        axolithe_agent::valeur::dit(f.get("name"))
                    )
                })
                .collect::<Vec<_>>()
                .join(", ");
            Ok(Some(Demande::Ressources {
                appel: natif,
                ids,
                workflow,
                note: None,
            }))
        }
        Some(Outil::Remarques | Outil::Choix) => {
            let natif = appel_natif(appel)?;
            let arguments = texte_des_arguments(&natif);
            match remarques::demande_sur_prises(&appel.nom, Some(&arguments), lu.page) {
                Some(Ok(demande)) => Ok(Some(Demande::SurPrises {
                    json: demande.json(&natif),
                    appel: natif,
                })),
                Some(Err(probleme)) => refuser(natif, probleme),
                None => Err(Probleme::new(Code::AgentOutilIndisponible)),
            }
        }
        Some(Outil::Avis) => {
            let natif = appel_natif(appel)?;
            let arguments = texte_des_arguments(&natif);
            let session = lu.session.clone();
            let historique = lu.historique;
            let lu_projet = projet.clone();
            let prises = lu
                .base
                .faire(move |connexion| {
                    let prises = contexte::prises_du_projet(
                        connexion,
                        &session,
                        Some(&conversation).filter(|c| !c.is_empty()).map(String::as_str),
                        &lu_projet,
                        historique,
                    )?;
                    let effacees = axolithe_store::prises::numeros_effaces(connexion, &lu_projet)?;
                    Ok((prises, effacees))
                })
                .await?;
            match avis::demande_d_avis(&arguments, lu.page, &prises.0, &prises.1) {
                Ok(demande) => Ok(Some(Demande::Avis {
                    json: demande.json(&natif),
                    appel: natif,
                })),
                Err(probleme) => refuser(natif, probleme),
            }
        }
        Some(Outil::Film) => {
            let natif = appel_natif(appel)?;
            let arguments = texte_des_arguments(&natif);
            match film::demande_de_film(&arguments, lu.page, false) {
                Ok(demande) => Ok(Some(Demande::Film {
                    json: demande.json(&natif),
                    appel: natif,
                })),
                Err(probleme) => refuser(natif, probleme),
            }
        }
        Some(Outil::Creation(_)) => creation(lu, appel, &conversation, &projet).await,
        None => Err(Probleme::new(Code::AgentOutilIndisponible)),
    }
}

/// Un appel de création : ce que l'ancien serveur lisait pour lui (les références, les prises du projet), puis
/// `demande_de_creation`.
async fn creation(
    lu: Lecture<'_>,
    appel: &Appel,
    conversation: &str,
    projet: &str,
) -> Result<Option<Demande>, Probleme> {
    let catalogue = axolithe_store::references::catalogue(lu.base, projet).await?;
    let capable = lu.vue.formulation == Formulation::Capable;
    let jointes = if capable {
        let empreintes = axolithe_store::references::vues::empreintes_jointes(lu.page);
        axolithe_store::references::jointes(lu.base, projet, &empreintes).await?
    } else {
        Vec::new()
    };
    let session = lu.session.clone();
    let historique = lu.historique;
    let (ici, lu_projet) = (conversation.to_string(), projet.to_string());
    let (prises, effacees) = lu
        .base
        .faire(move |connexion| {
            let prises = contexte::prises_du_projet(
                connexion,
                &session,
                Some(&ici).filter(|c| !c.is_empty()).map(String::as_str),
                &lu_projet,
                historique,
            )?;
            let effacees = axolithe_store::prises::numeros_effaces(connexion, &lu_projet)?;
            Ok((prises, effacees))
        })
        .await?;
    crate::demande_de_creation::lire(
        crate::demande_de_creation::Lecture {
            creations: lu.creations,
            demande: lu.demande,
            page: lu.page,
            formulation: lu.vue.formulation,
            vision: lu.vue.vision,
            catalogue: &catalogue,
            jointes: &jointes,
            prises: &prises,
            effacees: &effacees,
            directeur: lu.catalogue.table.as_ref(),
            lectures: lu.lectures,
            case: lu.case,
        },
        appel,
    )
    .await
}

fn texte_des_arguments(appel: &Value) -> String {
    appel
        .pointer("/function/arguments")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

async fn references_vues(base: &Base, projet: &str) -> Result<Vec<Value>, Probleme> {
    Ok(axolithe_store::references::catalogue(base, projet)
        .await?
        .iter()
        .map(axolithe_store::references::Article::entier)
        .collect())
}

/// Ce qu'une lecture de prises a trouvé.
enum Lues {
    Une {
        metadonnees: Value,
        conversation: Option<Value>,
    },
    Plusieurs(Vec<Value>),
}

/// Les prises nommées par leur numéro (`takesToRead`) ou par leur création (`readOutput`, sans images).
fn lire_les_prises(
    connexion: &rusqlite::Connection,
    session: &Session,
    conversation: &str,
    projet: &str,
    arguments: &Value,
    historique: bool,
) -> Result<Lues, Probleme> {
    let mut lus = arguments.clone();
    let mut ailleurs: Option<Value> = None;
    if arguments.get("takes").is_some() {
        let creations: Vec<Value> = axolithe_store::prises::liste(connexion, session, conversation, false, true)?
            .into_iter()
            .map(Value::Object)
            .collect();
        let effacees = axolithe_store::prises::numeros_effaces(connexion, projet)?;
        let prises = contexte::prises_du_projet(connexion, session, Some(conversation), projet, historique)?;
        let nommees = sorties::prises_a_lire(arguments, &creations, &effacees, &prises)?;
        if nommees.len() > 1 {
            return Ok(Lues::Plusieurs(
                nommees
                    .iter()
                    .map(|p| {
                        let mut objet = Map::new();
                        objet.insert("take".into(), json!(p.take));
                        objet.insert("runId".into(), p.run_id.clone());
                        objet.insert("outputIndex".into(), p.output_index.clone());
                        if let Some(conversation) = p.conversation_id.as_ref().filter(|c| !c.is_null()) {
                            objet.insert("conversationId".into(), conversation.clone());
                        }
                        Value::Object(objet)
                    })
                    .collect(),
            ));
        }
        let Some(premiere) = nommees.first() else {
            return Err(Probleme::new(Code::AgentNumerosDePriseInvalides));
        };
        lus = json!({"run_id": premiere.run_id, "output_index": premiere.output_index});
        ailleurs = premiere.conversation_id.clone().filter(|c| !c.is_null());
    }
    let ici = ailleurs
        .as_ref()
        .and_then(Value::as_str)
        .unwrap_or(conversation)
        .to_string();
    let lue = lectures::lire_sortie(connexion, session, &ici, &lus, false)?;
    Ok(Lues::Une {
        metadonnees: lue.metadonnees,
        conversation: ailleurs,
    })
}

#[cfg(test)]
mod essais {
    use super::*;

    fn appel(arguments: &str) -> Appel {
        Appel {
            id: "call_1".into(),
            nom: "create_image".into(),
            arguments: arguments.into(),
        }
    }

    #[test]
    fn les_arguments_d_une_creation_sont_repares_seulement_sans_doute() {
        let definitions = [
            json!({"type": "function", "function": {"name": "create_image", "parameters": {
                "type": "object",
                "properties": {"prompt": {"type": "string"}, "seed": {"type": "integer"}, "negative_prompt": {"type": "string"}},
                "required": ["prompt"],
                "additionalProperties": false,
            }}}),
        ];
        // Un nombre écrit en texte, un nom à la casse près, un champ facultatif à null.
        let repare = reparer(
            &appel(r#"{"prompt":"Un phare","seed":"42","negativePrompt":"flou","width":null}"#),
            &definitions,
        );
        assert_eq!(
            axolithe_core::json::lire(repare.arguments.as_bytes()).expect("JSON"),
            json!({"prompt": "Un phare", "seed": 42, "negative_prompt": "flou"})
        );
        assert_eq!((repare.id.as_str(), repare.nom.as_str()), ("call_1", "create_image"));
        // Encodés deux fois : lus.
        let deux_fois = reparer(&appel(r#""{\"prompt\":\"Un phare\"}""#), &definitions);
        assert_eq!(deux_fois.arguments, r#"{"prompt":"Un phare"}"#);
        // Juste : tel quel, au caractère près.
        let juste = r#"{"seed": 7, "prompt": "Un phare"}"#;
        assert_eq!(reparer(&appel(juste), &definitions).arguments, juste);
        // Dans le doute (le prompt manque, un nombre illisible, du JSON coupé) : tel quel, l'outil dira pourquoi.
        for douteux in [
            r#"{"seed":"42"}"#,
            r#"{"prompt":"a","seed":"beaucoup"}"#,
            r#"{"prompt":"#,
        ] {
            assert_eq!(reparer(&appel(douteux), &definitions).arguments, douteux);
        }
        // Un outil inconnu des définitions : tel quel.
        let ailleurs = Appel {
            nom: "mark_takes".into(),
            ..appel(r#"{"takes":["2"]}"#)
        };
        assert_eq!(reparer(&ailleurs, &definitions).arguments, r#"{"takes":["2"]}"#);
    }
}
