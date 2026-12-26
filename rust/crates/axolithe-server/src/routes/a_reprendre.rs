//! « Modifier » une création du Chat qui n'est pas allée au bout (refusée, arrêtée, ratée, restée sans réponse, une série
//! coupée en chemin) : la même demande revient avec tous ses réglages, sans le modèle de chat, et ce qu'elle donne prend
//! dans la conversation la place de son ancien résultat. Celle de cet ordinateur part par la file (`file/chat.rs`), une
//! payante par `tools/execute` avec son accord.

use axolithe_core::{Code, Probleme};
use axolithe_store::a_reprendre::{CHAMP, Reprise};
use axolithe_store::file_creations::{self, EtatDeLigne};
use axolithe_store::{conversations, tours, traces};
use serde_json::{Map, Value, json};

use crate::etat::Etat;

fn dit<'v>(objet: &'v Value, cle: &str) -> &'v str {
    objet.get(cle).and_then(Value::as_str).unwrap_or_default()
}

/// L'appel `id` dans une conversation, et le message qui le porte.
pub(super) fn appel_dans(messages: &[Value], id: &str) -> Option<(usize, Value)> {
    messages.iter().enumerate().find_map(|(rang, message)| {
        let appels = message.get("tool_calls")?.as_array()?;
        let sien = appels.iter().find(|appel| dit(appel, "id") == id)?;
        Some((rang, sien.clone()))
    })
}

fn resultat_dans<'v>(messages: &'v [Value], id: &str) -> Option<&'v Value> {
    messages
        .iter()
        .rev()
        .find(|message| message["role"] == "tool" && dit(message, "tool_call_id") == id)
}

pub(super) async fn messages_de(etat: &Etat, conversation: &str) -> Result<Vec<Value>, Probleme> {
    let id = conversation.to_string();
    etat.base
        .faire(move |connexion| conversations::messages_de(connexion, &id))
        .await
}

/// Ce que la conversation garde de cette création, quand cet appel est le sien et qu'aucune réponse ne l'attend encore ; et
/// si l'utilisateur l'avait lancée à la main (le Chat sinon).
pub(super) async fn gardee(etat: &Etat, conversation: &str, appel: &str) -> Result<Option<(Reprise, bool)>, Probleme> {
    let messages = messages_de(etat, conversation).await?;
    if appel.is_empty() || appel_dans(&messages, appel).is_none() {
        return Ok(None);
    }
    let id = conversation.to_string();
    let ouvert = etat
        .base
        .faire(move |connexion| tours::ouvert_de(connexion, &id))
        .await?;
    if ouvert.is_some_and(|tour| dit(&tour.json["attente"], "appel") == appel) {
        return Err(Probleme::new(Code::AppelExpire));
    }
    let reprise = resultat_dans(&messages, appel).map(Reprise::lire).unwrap_or_default();
    Ok(Some((reprise, traces::a_la_main(&messages, appel))))
}

/// L'appel proposé tel que le Chat le propose, sous son identifiant à lui, d'après les messages qui le précèdent.
pub(super) async fn proposer(
    etat: &Etat,
    conversation: &str,
    messages: &[Value],
    appel: Value,
    gardes: bool,
) -> Result<Value, Probleme> {
    let rang = appel_dans(messages, dit(&appel, "id")).map_or(messages.len(), |(rang, _)| rang);
    // Un personnage mis dans une vidéo : proposé par l'application, avec l'image que l'utilisateur a gardée.
    let a_la_main = appel.pointer("/function/name").and_then(Value::as_str) == Some("replace_character");
    etat.createur
        .proposer(
            &[appel],
            axolithe_create::demande::Contexte {
                conversation: conversation.to_string(),
                tour: uuid::Uuid::new_v4().to_string(),
                messages: axolithe_agent::transcription::messages_de_la_page(&messages[..rang], None, false, ""),
                gardes,
                meme_appel: true,
                tel_quel: true,
                a_la_main,
                ..axolithe_create::demande::Contexte::default()
            },
        )
        .await
}

/// Ce que l'utilisateur avait changé sur la carte d'`avant` est repris, d'ici ou payante. Faux : tout n'a pas pu l'être.
pub(super) async fn reprendre_les_modifs(etat: &Etat, refaite: Value, avant: &Value) -> (Value, bool) {
    if etat.distant.proposition(dit(&refaite, "requestId")).is_some() {
        etat.distant.reprendre_les_modifs(refaite, avant)
    } else {
        etat.createur.reprendre_les_modifs(refaite, avant).await
    }
}

/// L'appel à proposer : celui du modèle, ou celui que la reprise garde ; d'une série de prompts, ceux qui manquent.
fn appel_a_refaire(garde: &Value, reprise: &Reprise) -> Result<(Value, bool), Probleme> {
    let refuse = || Probleme::new(Code::NePeutPlusEtreRelancee);
    let mut appel = garde.clone();
    if let Some(sien) = &reprise.appel {
        appel["function"] = sien.clone();
    }
    let mut arguments: Map<String, Value> = appel
        .pointer("/function/arguments")
        .and_then(Value::as_str)
        .and_then(axolithe_agent::json::lire)
        .and_then(|lus| lus.as_object().cloned())
        .ok_or_else(refuse)?;
    // Arrêté avant que son image soit gardée : le personnage est à refaire du début, avec le modèle.
    if appel["function"]["name"] == "replace_character" && !arguments.contains_key("reference") {
        return Err(refuse());
    }
    let Some(autres) = arguments.get("series").and_then(Value::as_array).cloned() else {
        return Ok((appel, false));
    };
    if reprise.faites > 0 {
        let mut restent = autres.into_iter().skip(reprise.faites - 1);
        arguments.insert("prompt".into(), restent.next().ok_or_else(refuse)?);
        let restent: Vec<Value> = restent.collect();
        if restent.is_empty() {
            arguments.shift_remove("series");
        } else {
            arguments.insert("series".into(), json!(restent));
        }
        appel["function"]["arguments"] = json!(axolithe_core::json::ecrire(&Value::Object(arguments)));
    }
    Ok((appel, true))
}

/// La demande revenue : elle attend toujours l'utilisateur. `reproposed` : un réglage qu'il avait changé ne se fait plus, ou
/// ce n'est plus le modèle qu'il avait vu (un autre par défaut, un fichier parti) ; « Refaire » la montre alors d'abord.
pub(super) async fn reproposer(etat: &Etat, conversation: &str, appel: &str) -> Result<Value, Probleme> {
    let refuse = || Probleme::new(Code::NePeutPlusEtreRelancee);
    let messages = messages_de(etat, conversation).await?;
    let (_, garde) = appel_dans(&messages, appel).ok_or_else(refuse)?;
    let resultat = resultat_dans(&messages, appel);
    let reprise = resultat.map(Reprise::lire).unwrap_or_default();
    // Faite en entier : « Refaire » en fait une autre, la sienne reste.
    if resultat.is_none_or(|message| message.get(CHAMP).is_none())
        && !etat
            .createur
            .prises_de_l_appel_rangees(conversation, appel)
            .await
            .is_empty()
    {
        return Err(refuse());
    }
    let lignes = etat.base.faire(|connexion| file_creations::toutes(connexion)).await?;
    if lignes
        .iter()
        .any(|ligne| ligne.etat != EtatDeLigne::Echec && super::file::pompe::appel_de(ligne).as_deref() == Some(appel))
    {
        return Err(Probleme::new(Code::GenerationDejaEnCours));
    }
    if traces::a_la_main(&messages, appel) {
        return a_la_main(etat, conversation, &garde, reprise).await;
    }
    let (a_refaire, une_par_prompt) = appel_a_refaire(&garde, &reprise)?;
    let proposee = proposer(etat, conversation, &messages, a_refaire, true).await?;
    if dit(&proposee, "requestId").is_empty() {
        return if proposee.get("missing").is_some_and(|m| !m.is_null()) {
            Ok(proposee)
        } else {
            Err(Probleme::new(Code::BoucleDit)
                .avec("message", dit(&proposee, "message"))
                .statut(400))
        };
    }
    let mut modifs = reprise.modifs.clone();
    if reprise.faites > 0 && !une_par_prompt && reprise.manquent() > 1 {
        modifs.push(json!({ "nombre": reprise.manquent() }));
    }
    let (mut refaite, entiere) = reprendre_les_modifs(etat, proposee, &json!({ "modifs": modifs })).await;
    etat.createur.retenir(dit(&refaite, "requestId"));
    refaite["autoAllow"] = json!(false);
    refaite["remplace"] = json!(appel);
    let autre_modele = reprise
        .modele
        .is_some_and(|modele| modele != dit(&refaite, "workflowName"));
    if !entiere || autre_modele {
        refaite["reproposed"] = json!(true);
    }
    Ok(refaite)
}

/// Celle que l'utilisateur avait lancée à la main, refaite comme la file la referait.
async fn a_la_main(etat: &Etat, conversation: &str, garde: &Value, reprise: Reprise) -> Result<Value, Probleme> {
    let appel = dit(garde, "id");
    let mut demande = reprise.a_la_main.unwrap_or_else(|| {
        let fonction = &garde["function"];
        let arguments = axolithe_agent::json::lire(dit(fonction, "arguments")).unwrap_or(Value::Null);
        json!({ "name": fonction["name"], "arguments": arguments })
    });
    demande["modifs"] = json!(reprise.modifs);
    let mut refaite = super::file::pompe::reproposer(etat, conversation, &demande, &json!({ "callId": appel })).await?;
    etat.createur.retenir(dit(&refaite, "requestId"));
    refaite["autoAllow"] = json!(false);
    refaite["remplace"] = json!(appel);
    Ok(refaite)
}

/// La carte revenue que l'utilisateur quitte ou lance (`proposee`) : ce qu'il vient d'y changer reste avec sa création.
pub(super) async fn garder(etat: &Etat, conversation: &str, proposee: &Value) {
    let appel = proposee
        .pointer("/call/id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    if !matches!(gardee(etat, conversation, &appel).await, Ok(Some(_))) {
        return;
    }
    let neuve = Reprise::de(proposee, false);
    let (historique, id) = (etat.dossiers.historique.clone(), conversation.to_string());
    let notee = etat
        .base
        .faire(move |connexion| traces::noter_la_reprise(connexion, &historique, &id, &appel, neuve))
        .await;
    match notee {
        Ok(Some((resume, resultat))) => {
            super::traces::publier(etat, conversation, &resume, "remplace", resultat);
        }
        Ok(None) => {}
        Err(probleme) => tracing::warn!("réglages d’une création non gardés : {probleme}"),
    }
}

/// Une proposition encore là, telle que la page l'a : sa conversation et sa vue.
pub(super) fn montree(etat: &Etat, id: &str) -> Option<(String, Value)> {
    match etat.distant.proposition(id) {
        Some(payante) => Some((
            payante.conversation.clone(),
            axolithe_create::distant::creation::vue_de(id, &payante, None),
        )),
        None => etat.createur.montree(id),
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    fn appel(nom: &str, arguments: &Value) -> Value {
        json!({ "id": "a", "type": "function", "function": { "name": nom, "arguments": arguments.to_string() } })
    }

    fn arguments(appel: &Value) -> Value {
        axolithe_agent::json::lire(appel["function"]["arguments"].as_str().unwrap()).unwrap()
    }

    #[test]
    fn une_serie_de_prompts_ne_redemande_que_ceux_qui_manquent() {
        let garde = appel(
            "create_image",
            &json!({ "prompt": "un", "format": "16:9", "series": ["deux", "trois"] }),
        );
        let reste = |faites| {
            let reprise = Reprise::default().dans(faites, 3);
            appel_a_refaire(&garde, &reprise).map(|(appel, _)| arguments(&appel))
        };
        assert_eq!(reste(0).unwrap(), arguments(&garde));
        assert_eq!(
            reste(1).unwrap(),
            json!({ "prompt": "deux", "format": "16:9", "series": ["trois"] })
        );
        assert_eq!(reste(2).unwrap(), json!({ "prompt": "trois", "format": "16:9" }));
        assert!(reste(3).is_err());
    }

    #[test]
    fn un_personnage_ne_revient_qu_avec_son_image() {
        let garde = appel("replace_character", &json!({ "character": "Un pirate" }));
        assert!(appel_a_refaire(&garde, &Reprise::default()).is_err());
        let sien = json!({ "name": "replace_character", "arguments": "{\"reference\":{\"output\":\"x\"}}" });
        let reprise = Reprise {
            appel: Some(sien.clone()),
            ..Reprise::default()
        };
        let (appel, _) = appel_a_refaire(&garde, &reprise).unwrap();
        assert_eq!((&appel["id"], &appel["function"]), (&json!("a"), &sien));
    }
}
