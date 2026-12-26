//! Ce qu'un sous-agent rend : son rapport, qu'il soit lu comme le résultat de l'appel ou plus tard, et ce qu'il devient après un
//! arrêt d'Axolithe.

use std::collections::HashSet;
use std::sync::{Arc, Mutex, PoisonError};

use serde_json::{Value, json};

use super::Famille;
use super::fond::Lien;
use crate::conduite::reponses::Reponses;
use crate::conduite::{Services, Vivant};
use crate::tour::{Donnees, EtatTour, Fond};
use axolithe_core::Probleme;
use axolithe_outils::sous_agent::{self, DEBUT, Fin, Genre, en_fond, est_en_fond, rendu};
use axolithe_store::{conversations, tours};

/// Le rapport du sous-agent `conversation` : `rapports`, ceux d'avant son dernier, `ecrits`, ses messages écrits en route.
fn avec_le_reste(conversation: &str, fin: &Fin, mut rapports: Vec<String>, mut ecrits: Vec<String>) -> String {
    if let Fin::Fini(texte) = fin {
        rapports.push(texte.clone());
        return rendu(conversation, &Fin::Fini(rapports.join("\n\n")), &ecrits);
    }
    // Arrêté ou en échec après un premier rapport : ce rapport reste lu.
    ecrits.extend(rapports);
    rendu(conversation, fin, &ecrits)
}

impl Famille {
    /// Le rapport du sous-agent, dont la conversation est `conversation`.
    pub(super) fn rendre(&self, conversation: &str, fin: &Fin) -> String {
        let lus = |liste: &Mutex<Vec<String>>| liste.lock().unwrap_or_else(PoisonError::into_inner).clone();
        avec_le_reste(conversation, fin, lus(&self.rapports), lus(&self.messages))
    }
}

/// Comment s'est arrêté un sous-agent que sa réponse attendait : avec elle, ou depuis sa vue.
pub(super) fn issue(vivant: &Vivant) -> Fin {
    let fin = fin_de(vivant.etat(), &vivant.donnees());
    if fin == Fin::Interrompu { Fin::Arrete } else { fin }
}

/// Comment finit un sous-agent, son tour en étant là : coupé sans que l'utilisateur l'arrête, il se reprend.
pub(super) fn fin_de(etat: EtatTour, donnees: &Donnees) -> Fin {
    let fin = donnees.fin.as_ref();
    if etat == EtatTour::Fini {
        Fin::Fini(donnees.texte.trim().to_string())
    } else if etat == EtatTour::Interrompu {
        let arrete = fin.is_some_and(|fin| fin.arrete);
        if arrete { Fin::Arrete } else { Fin::Interrompu }
    } else {
        Fin::Echec(erreur_dite(fin.and_then(|fin| fin.erreur.as_deref())))
    }
}

/// L'erreur d'un tour en échec, telle que l'utilisateur la lit.
fn erreur_dite(erreur: Option<&str>) -> String {
    erreur
        .filter(|erreur| !erreur.is_empty())
        .unwrap_or("The subagent failed.")
        .to_string()
}

/// L'appel `appel` dans une conversation, et ce qu'il a rendu.
pub(super) fn appel_de<'a>(messages: &'a [Value], appel: &str) -> Option<(&'a Value, Option<&'a str>)> {
    let (rang, sien) = messages.iter().enumerate().rev().find_map(|(rang, message)| {
        let appels = message["tool_calls"].as_array()?;
        Some((rang, appels.iter().find(|un| un["id"] == appel)?))
    })?;
    let resultat = messages[rang..].iter().find(|message| message["tool_call_id"] == appel);
    Some((sien, resultat.and_then(|message| message["content"].as_str())))
}

/// La conversation principale de `conversation`, ou elle-même.
pub(in crate::conduite) async fn principale_de(services: &Services, conversation: &str) -> String {
    let id = conversation.to_string();
    let lue = services
        .base
        .faire(move |connexion| axolithe_store::sous_agents::parente(connexion, &id))
        .await;
    match lue {
        Ok(Some(parente)) => parente.parent,
        Ok(None) | Err(_) => conversation.to_string(),
    }
}

/// Au lancement, le tour `ligne` d'un sous-agent que l'arrêt a surpris en fond : sa famille, et `donnees` qui le dit de nouveau. Sa
/// ligne a pu être écrite un instant avant qu'il n'y passe : le résultat de son appel fait foi. Rien : une réponse l'attendait, ou
/// ce n'est pas un sous-agent.
pub(in crate::conduite) async fn reprendre_en_fond(
    services: &Services,
    ligne: &tours::Ligne,
    donnees: &mut Donnees,
    messages: &[Value],
) -> Result<Option<Famille>, Probleme> {
    let id = ligne.conversation.clone();
    let lu = services
        .base
        .faire(move |connexion| {
            let Some(parente) = axolithe_store::sous_agents::parente(connexion, &id)? else {
                return Ok(None);
            };
            let messages = conversations::messages_de(connexion, &parente.parent)?;
            Ok(Some((parente, messages)))
        })
        .await?;
    let Some((parente, principale)) = lu else {
        return Ok(None);
    };
    let appel = appel_de(&principale, &parente.appel);
    let laisse = appel.and_then(|(_, resultat)| resultat).is_some_and(est_en_fond);
    if donnees.fond.is_none() && !laisse {
        return Ok(None);
    }
    let demande = appel
        .and_then(|(appel, _)| appel["function"]["arguments"].as_str())
        .and_then(|arguments| axolithe_outils::arguments::lire(arguments).ok())
        .and_then(|lus| sous_agent::lire(&Value::Object(lus)).ok());
    let fond = donnees.fond.get_or_insert_with(|| Fond {
        principale: parente.parent,
        appel: parente.appel,
        reponse: String::new(),
        nom: demande
            .as_ref()
            .map(|demande| demande.description.clone())
            .unwrap_or_default(),
        genre: demande
            .map_or(Genre::Explore, |demande| demande.genre)
            .nom()
            .to_string(),
    });
    let (rapports, ecrits) = dits(messages);
    Ok(Some(Famille {
        parent: fond.principale.clone(),
        appel: fond.appel.clone(),
        // Pas su : celui qui ne peut que lire.
        genre: Genre::depuis(&fond.genre).unwrap_or(Genre::Explore),
        nom: fond.nom.clone(),
        reponses: Arc::new(Reponses::new(services.modeles.passages_max())),
        accords: None,
        rapports: Arc::new(Mutex::new(rapports)),
        messages: Arc::new(Mutex::new(ecrits)),
        tour_parent: fond.reponse.clone(),
        lien: Arc::new(Lien::retrouve(appel.is_none())),
    }))
}

/// Au lancement, dans la conversation d'un tour coupé (`ligne`), chaque appel `task` « resté sans suite » dit ce que son
/// sous-agent est devenu : son rapport s'il avait fini, qu'il se reprend, ou qu'il est en fond (son rapport viendra par la boîte).
/// `coupes` : les conversations dont le tour était ouvert à l'arrêt.
pub(in crate::conduite) async fn rendre_les_coupes(
    services: &Services,
    ligne: &tours::Ligne,
    coupes: &HashSet<String>,
    messages: &mut [Value],
) -> Result<(), Probleme> {
    let debut = messages
        .iter()
        .rposition(axolithe_store::messages::ecrit_par_l_utilisateur)
        .unwrap_or_default();
    for message in &mut messages[debut..] {
        let sans_suite = message["role"] == "tool"
            && message["content"]
                .as_str()
                .is_some_and(axolithe_agent::transcription::reste_sans_reponse);
        let Some(appel) = message["tool_call_id"].as_str().filter(|_| sans_suite) else {
            continue;
        };
        let (parent, appel) = (ligne.conversation.clone(), appel.to_string());
        let dossier = services.historique_dossier.clone();
        let lu = services
            .base
            .faire(move |connexion| {
                let Some(id) = axolithe_store::sous_agents::de_l_appel(connexion, &parent, &appel)? else {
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
        if tour.json["fond"].is_object() {
            message["content"] = json!(en_fond(&id));
            continue;
        }
        let (mut rapports, ecrits) = dits(conversation["messages"].as_array().map_or(&[], Vec::as_slice));
        let fin = match tour.etat.as_str() {
            _ if coupes.contains(&id) => Fin::Interrompu,
            "fini" => Fin::Fini(rapports.pop().unwrap_or_default()),
            "echec" => Fin::Echec(erreur_dite(tour.json["fin"]["erreur"].as_str())),
            _ => Fin::Arrete,
        };
        message["content"] = json!(avec_le_reste(&id, &fin, rapports, ecrits));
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
                    axolithe_outils::arguments::lire(appel["function"]["arguments"].as_str().unwrap_or_default())
                && let Some(texte) = lus.get("message").and_then(Value::as_str)
            {
                ecrits.push(texte.trim().to_string());
            }
        }
    }
    (rapports, ecrits)
}
