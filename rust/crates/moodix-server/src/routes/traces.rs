//! La trace d'une création lancée à la main (`trace` de `POST /api/tools/execute`) : le serveur l'écrit dans sa
//! conversation quand elle finit, réussie ou ratée, page fermée comprise. Arrêtée par l'utilisateur : rien.

use std::time::Duration;

use moodix_agent::creation as mots;
use moodix_core::evenements::Genre;
use moodix_core::{Code, Probleme};
use moodix_store::refaire::Resultat;
use moodix_store::reglages::{self, Cle};
use moodix_store::traces::{self, Lieu, Rangement, Trace};
use serde_json::{Map, Value, json};

use super::a_reprendre;
use crate::etat::Etat;

/// Le pas du suivi.
const PAS: Duration = Duration::from_millis(250);

/// Ce que la trace dira, lu avant que la création ne parte.
pub struct Depart {
    lieu: Lieu,
    /// Une création cloud : son appel et ce qu'elle fait ; celle de cet ordinateur les a dans son travail.
    cloud: Option<Value>,
    /// Une création du Chat relancée de sa carte revenue : son résultat prend la place de l'ancien.
    du_chat: bool,
}

impl Depart {
    /// Celle d'une création de la file, toujours de cet ordinateur.
    pub(super) fn de_la_file(lieu: Lieu) -> Depart {
        Depart {
            lieu,
            cloud: None,
            du_chat: false,
        }
    }
}

/// La trace demandée avec une création (`studio`, `bobine`), rien sinon. `chat` : une création payante du Chat, relancée de
/// sa carte revenue.
pub async fn preparer(etat: &Etat, demandee: Option<&Value>, requete: &str) -> Result<Option<Depart>, Probleme> {
    let Some(lieu) = demandee else {
        return Ok(None);
    };
    if lieu == "chat" {
        let invalide = || Probleme::new(Code::ActionInvalide);
        let payante = etat.distant.proposition(requete).ok_or_else(invalide)?;
        let appel = payante.appel["id"].as_str().unwrap_or_default();
        a_reprendre::du_chat(etat, &payante.conversation, appel)
            .await?
            .ok_or_else(invalide)?;
        if let Some((conversation, vue)) = a_reprendre::montree(etat, requete) {
            a_reprendre::garder(etat, &conversation, &vue).await;
        }
        return Ok(Some(Depart {
            lieu: Lieu::Studio,
            cloud: Some(payante.appel),
            du_chat: true,
        }));
    }
    let lieu = lieu
        .as_str()
        .and_then(Lieu::lire)
        .ok_or_else(|| Probleme::new(Code::ActionInvalide))?;
    Ok(Some(Depart {
        lieu,
        cloud: etat.distant.proposition(requete).map(|p| p.appel),
        du_chat: false,
    }))
}

/// La création partie (`vue`, son état) : sa trace gardée, et suivie jusqu'à sa fin. Une trace qui ne se garde pas
/// n'arrête pas une création déjà partie.
pub async fn commencer(etat: &Etat, depart: Option<Depart>, vue: &Value) {
    if let Some(depart) = depart
        && let Err(probleme) = suivre(etat, depart, vue).await
    {
        tracing::warn!("trace d’une création non gardée : {probleme}");
    }
}

async fn suivre(etat: &Etat, depart: Depart, vue: &Value) -> Result<(), Probleme> {
    let dit = |cle: &str| vue.get(cle).and_then(Value::as_str).unwrap_or_default().to_string();
    let conversation = dit("conversationId");
    if conversation.is_empty() || conversation == moodix_store::prises::STUDIO_ID {
        return Ok(());
    }
    let proposition = etat
        .createur
        .etat_dit(true)
        .filter(|travail| travail.get("id") == vue.get("id"))
        .and_then(|travail| travail.get("proposal").cloned())
        .unwrap_or(Value::Null);
    let Some(appel) = depart.cloud.or_else(|| proposition.get("call").cloned()) else {
        return Err(Probleme::interne("création sans son appel"));
    };
    let prompt = [
        proposition
            .pointer("/plan/prompt")
            .and_then(Value::as_str)
            .map(str::to_string),
        appel
            .pointer("/function/arguments")
            .and_then(Value::as_str)
            .and_then(moodix_agent::json::lire)
            .and_then(|a| a.get("prompt").and_then(Value::as_str).map(str::to_string)),
    ]
    .into_iter()
    .flatten()
    .find(|p| !p.is_empty())
    .unwrap_or_default();
    let mut trace = Trace {
        id: 0,
        conversation,
        projet: moodix_store::projets::INBOX.into(),
        lieu: depart.lieu,
        existait: false,
        media: dit("media"),
        prompt: mots::prompt_dit(&prompt),
        appel: mots::appel_dit(&appel),
        du_chat: depart.du_chat,
    };
    if historique_garde(etat).await? {
        let session = etat.session.clone();
        trace = etat
            .base
            .faire(move |connexion| {
                trace.projet = moodix_store::prises::projet_pour(connexion, &session, &trace.conversation)?;
                traces::garder(connexion, &trace)
            })
            .await?;
    }
    let travail = dit("id");
    let faible = etat.faible();
    tokio::spawn(async move {
        let fin = loop {
            let Some(etat) = Etat::depuis(&faible) else { return };
            // Remplacée par une autre avant d'être vue finie : ses prises disent si elle a réussi.
            let Some(vue) = travail_de(&etat, &travail) else {
                break None;
            };
            if matches!(vue["state"].as_str(), Some("done" | "error" | "cancelled")) {
                break Some(vue);
            }
            drop(etat);
            tokio::time::sleep(PAS).await;
        };
        let Some(etat) = Etat::depuis(&faible) else { return };
        let resultat = resultat_de(&etat, &trace, fin.as_ref()).await;
        drop(etat);
        ecrire(&faible, trace, resultat).await;
    });
    Ok(())
}

/// Le résultat d'une création du Chat laissée à la file, écrit à la place de « elle attend son tour ».
pub(super) async fn repondre_au_chat(etat: &Etat, trace: Trace, resultat: Resultat) -> Result<(), Probleme> {
    let trace = if historique_garde(etat).await? {
        etat.base
            .faire(move |connexion| {
                traces::oublier_l_appel(connexion, trace.id_d_appel())?;
                traces::garder(connexion, &trace)
            })
            .await?
    } else {
        trace
    };
    let faible = etat.faible();
    tokio::spawn(async move { ecrire(&faible, trace, Some(resultat)).await });
    Ok(())
}

/// Au lancement, les prises du dernier lancement rangées : les traces qu'il n'a pas écrites.
pub async fn au_lancement(etat: &Etat) {
    let restantes = match etat.base.faire(|connexion| traces::restantes(connexion)).await {
        Ok(restantes) => restantes,
        Err(probleme) => return tracing::warn!("traces des créations : {probleme}"),
    };
    if restantes.is_empty() {
        return;
    }
    let faible = etat.faible();
    tokio::spawn(async move {
        for trace in restantes {
            let Some(etat) = Etat::depuis(&faible) else { return };
            let historique = etat.dossiers.historique.clone();
            let reconnue = etat
                .base
                .faire(move |connexion| Ok(traces::reconnaitre(connexion, &historique, trace)))
                .await;
            let Ok(trace) = reconnue else { return };
            let resultat = resultat_de(&etat, &trace, None).await;
            drop(etat);
            ecrire(&faible, trace, resultat).await;
        }
    });
}

async fn historique_garde(etat: &Etat) -> Result<bool, Probleme> {
    Ok(reglages::lire(&etat.base, Cle::Preferences)
        .await?
        .and_then(|p| p.get("saveHistory").cloned())
        != Some(Value::Bool(false)))
}

/// L'état de cette création, sur cet ordinateur ou dans le cloud.
pub(super) fn travail_de(etat: &Etat, id: &str) -> Option<Value> {
    [etat.createur.etat_dit(false), etat.distant.travail()]
        .into_iter()
        .flatten()
        .find(|vue| vue["id"] == id)
}

/// Le résultat que la conversation garde ; rien pour une création arrêtée.
async fn resultat_de(etat: &Etat, trace: &Trace, fin: Option<&Value>) -> Option<Resultat> {
    let dit = |cle: &str| {
        fin.and_then(|vue| vue.get(cle))
            .and_then(Value::as_str)
            .unwrap_or_default()
    };
    let mut rangees = etat
        .createur
        .prises_de_l_appel_rangees(&trace.conversation, trace.id_d_appel())
        .await;
    let verbe = trace.appel.pointer("/function/name").and_then(Value::as_str);
    if trace.du_chat && rangees.len() > 1 {
        // Une série du Chat : toutes ses images.
        let contenus: Vec<String> = rangees
            .into_iter()
            .map(|fiche| mots::contenu_de_prise(&Value::Object(fiche), verbe, false, ""))
            .collect();
        return Some(moodix_agent::serie::contenu_de_serie(&contenus, contenus.len(), "").into());
    }
    let rangee = rangees
        .pop()
        .map(Value::Object)
        .or_else(|| fin.and_then(|vue| vue.get("record")).filter(|r| r.is_object()).cloned());
    if let Some(fiche) = rangee {
        let erreur = if dit("state") == "error" { dit("error") } else { "" };
        return Some(mots::contenu_de_prise(&fiche, verbe, !trace.du_chat, erreur).into());
    }
    if dit("state") == "cancelled" {
        return None;
    }
    Some(Resultat {
        garder: true,
        ..mots::echouee_avant(&match dit("error") {
            "" => Probleme::new(Code::CreationInterrompue).texte(),
            erreur => erreur.to_string(),
        })
        .into()
    })
}

/// Écrit la trace, une réponse en cours dans sa conversation finie d'abord, et le dit à la page.
async fn ecrire(faible: &std::sync::Weak<crate::etat::Interieur>, trace: Trace, resultat: Option<Resultat>) {
    let gardee = trace.id != 0;
    let Some(resultat) = resultat else {
        if gardee
            && let Some(etat) = Etat::depuis(faible)
            && let Err(probleme) = etat
                .base
                .faire(move |connexion| traces::oublier(connexion, trace.id))
                .await
        {
            tracing::warn!("trace d’une création arrêtée : {probleme}");
        }
        return;
    };
    let mut remplace = Map::new();
    remplace.insert("role".into(), json!("tool"));
    remplace.insert("tool_call_id".into(), json!(trace.id_d_appel()));
    resultat.poser(&mut remplace);
    let (ajoutes, remplace) = if !trace.du_chat {
        (json!(trace.messages(&resultat.contenu)), Value::Null)
    } else {
        (json!([]), Value::Object(remplace))
    };
    let resume = loop {
        let Some(etat) = Etat::depuis(faible) else { return };
        if !gardee {
            break Value::Null;
        }
        let consignes = reglages::lire(&etat.base, Cle::Consignes)
            .await
            .ok()
            .flatten()
            .and_then(|c| c.as_str().map(str::to_string))
            .unwrap_or_default();
        let (dossier, celle_ci, dite) = (etat.dossiers.historique.clone(), trace.clone(), resultat.clone());
        let rangee = etat
            .base
            .faire(move |connexion| traces::ranger(connexion, &dossier, &celle_ci, &dite, &consignes))
            .await;
        match rangee {
            Ok(Rangement::Ecrite(resume)) => break resume,
            Ok(Rangement::Attend) => {}
            Ok(Rangement::Partie) => return,
            // Gardée : elle s'écrira au prochain lancement.
            Err(probleme) => return tracing::warn!("trace d’une création non écrite : {probleme}"),
        }
        drop(etat);
        tokio::time::sleep(PAS).await;
    };
    let Some(etat) = Etat::depuis(faible) else { return };
    etat.fil.publier(
        Genre::Conversation,
        json!({
            "id": trace.conversation,
            "revision": resume.get("revision"),
            "title": resume.get("title"),
            "echec": resume.get("echec"),
            "ajoutes": ajoutes,
            "remplace": remplace,
        }),
    );
}
