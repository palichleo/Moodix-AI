//! La trace d'une création lancée à la main (la file, ou `trace` de `POST /api/tools/execute`) : le serveur lui donne sa
//! place dans sa conversation dès qu'elle est demandée, puis y met son résultat quand elle finit, réussie, ratée ou
//! arrêtée, page fermée comprise. Retirée avant de se faire : rien n'en reste.

use std::time::Duration;

use axolithe_agent::creation as mots;
use axolithe_core::evenements::Genre;
use axolithe_core::{Code, Probleme};
use axolithe_create::travail::part_faite;
use axolithe_store::a_reprendre::Reprise;
use axolithe_store::file_creations::{self, EtatDeLigne, Ligne};
use axolithe_store::refaire::Resultat;
use axolithe_store::reglages::{self, Cle};
use axolithe_store::traces::{self, Ecriture, Lieu, Rangement, Trace};
use serde_json::{Map, Value, json};

use super::a_reprendre;
use crate::etat::Etat;

pub mod arrives;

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
        let (_, a_la_main) = a_reprendre::gardee(etat, &payante.conversation, appel)
            .await?
            .ok_or_else(invalide)?;
        if let Some((conversation, vue)) = a_reprendre::montree(etat, requete) {
            a_reprendre::garder(etat, &conversation, &vue).await;
        }
        return Ok(Some(Depart {
            lieu: Lieu::Studio,
            cloud: Some(payante.appel),
            du_chat: !a_la_main,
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
    if conversation.is_empty() || conversation == axolithe_store::prises::STUDIO_ID {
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
            .and_then(axolithe_agent::json::lire)
            .and_then(|a| a.get("prompt").and_then(Value::as_str).map(str::to_string)),
    ]
    .into_iter()
    .flatten()
    .find(|p| !p.is_empty())
    .unwrap_or_default();
    let trace = Trace {
        id: 0,
        conversation,
        projet: axolithe_store::projets::INBOX.into(),
        lieu: depart.lieu,
        existait: false,
        media: dit("media"),
        prompt: mots::prompt_dit(&prompt),
        appel: mots::appel_dit(&appel),
        du_chat: depart.du_chat,
    };
    let trace = garder(etat, trace).await?;
    let travail = dit("id");
    let faible = etat.faible();
    tokio::spawn(async move {
        // Sa place d'abord, si la file ne la lui a pas déjà donnée.
        ecrire(&faible, trace.clone(), Ecriture::Attente(en_attente())).await;
        // Où elle en est, retenu pour la dire si l'utilisateur l'arrête.
        let mut part = None;
        let fin = loop {
            let Some(etat) = Etat::depuis(&faible) else { return };
            // Remplacée par une autre avant d'être vue finie : ses prises disent si elle a réussi.
            let Some(vue) = travail_de(&etat, &travail) else {
                break None;
            };
            part = part_faite(&vue).or(part);
            if matches!(vue["state"].as_str(), Some("done" | "error" | "cancelled")) {
                break Some(vue);
            }
            drop(etat);
            tokio::time::sleep(PAS).await;
        };
        let Some(etat) = Etat::depuis(&faible) else { return };
        let resultat = resultat_de(&etat, &trace, fin.as_ref()).await;
        // Axolithe se ferme : la file la refera, ou son lancement suivant dira ce qu'il en est.
        if resultat.is_none() && (etat.arret.est_annulee() || etat.createur.ferme()) {
            return;
        }
        let reprise = || {
            etat.createur
                .demande_faite(trace.id_d_appel())
                .map(|d| Reprise::de_la_main(&d))
        };
        let ecriture = match resultat {
            Some(mut resultat) => {
                if resultat.garder {
                    resultat.reprise = reprise();
                }
                Ecriture::Fin(resultat)
            }
            // Un plan de film arrêté se refait dans sa bobine : la conversation n'en garde rien.
            None if trace.lieu == Lieu::Bobine => Ecriture::Retrait,
            None => Ecriture::Fin(Resultat {
                part,
                reprise: reprise(),
                garder: true,
                ..mots::arretee().into()
            }),
        };
        drop(etat);
        ecrire(&faible, trace, ecriture).await;
    });
    Ok(())
}

/// Demandée, pas encore faite.
fn en_attente() -> Resultat {
    Resultat {
        garder: true,
        ..mots::en_file().into()
    }
}

/// L'appel sous lequel une création à la main de la file a déjà sa place ; rien pour celles du Chat, qui ont la leur, et
/// pour un plan de film, qui la prend à son départ.
fn a_sa_place(ligne: &Ligne) -> Option<String> {
    let a_la_main = ligne.plan.is_none()
        && super::file::du_chat(ligne).is_none()
        && ligne.conversation != axolithe_store::prises::STUDIO_ID;
    a_la_main.then(|| super::file::pompe::appel_de(ligne)).flatten()
}

/// Une création à la main entre dans la file (`appel` : le sien) : elle prend sa place dans sa conversation.
pub(super) async fn annoncer(etat: &Etat, ligne: &Ligne, appel: &Value) {
    if a_sa_place(ligne).is_none() {
        return;
    }
    let trace = Trace {
        id: 0,
        conversation: ligne.conversation.clone(),
        projet: ligne.projet.clone(),
        lieu: ligne.lieu,
        existait: false,
        media: ligne.media.clone(),
        prompt: ligne.prompt.clone(),
        appel: mots::appel_dit(appel),
        du_chat: false,
    };
    match garder(etat, trace).await {
        Ok(trace) => {
            let faible = etat.faible();
            tokio::spawn(async move { ecrire(&faible, trace, Ecriture::Attente(en_attente())).await });
        }
        Err(probleme) => tracing::warn!("place d’une création non gardée : {probleme}"),
    }
}

/// Relancée de la file : sa place dans la conversation dit de nouveau qu'elle attend. Sa demande reprise ou effacée de la
/// conversation, rien n'y revient ici : elle reprendra une place à son départ.
pub(super) async fn relancee(etat: &Etat, ligne: &Ligne) {
    let Some(appel) = a_sa_place(ligne) else { return };
    let messages = a_reprendre::messages_de(etat, &ligne.conversation)
        .await
        .unwrap_or_default();
    if let Some((_, appel)) = a_reprendre::appel_dans(&messages, &appel) {
        annoncer(etat, ligne, &appel).await;
    }
}

/// Retirée de la file avant de se faire : ses messages s'en vont.
pub(super) async fn retirer(etat: &Etat, ligne: &Ligne) {
    finir(etat, ligne, Ecriture::Retrait).await;
}

/// Elle n'a pas pu partir : la conversation le dit à sa place, et garde de quoi la reprendre.
pub(super) async fn echouee(etat: &Etat, ligne: &Ligne, raison: &str) {
    let resultat = Resultat {
        reprise: Some(Reprise::de_la_main(&ligne.demande)),
        ..mots::echouee_avant(raison).into()
    };
    finir(etat, ligne, Ecriture::Fin(resultat)).await;
}

async fn finir(etat: &Etat, ligne: &Ligne, ecriture: Ecriture) {
    let Some(appel) = a_sa_place(ligne) else { return };
    let restantes = etat.base.faire(|connexion| traces::restantes(connexion)).await;
    let trace = match restantes {
        Ok(restantes) => restantes.into_iter().find(|trace| trace.id_d_appel() == appel),
        Err(probleme) => return tracing::warn!("place d’une création : {probleme}"),
    };
    if let Some(trace) = trace {
        let faible = etat.faible();
        tokio::spawn(async move { ecrire(&faible, trace, ecriture).await });
    }
}

/// Garde la trace dans son projet ; telle quelle quand l'historique est éteint.
async fn garder(etat: &Etat, mut trace: Trace) -> Result<Trace, Probleme> {
    if !historique_garde(etat).await? {
        return Ok(trace);
    }
    let session = etat.session.clone();
    etat.base
        .faire(move |connexion| {
            trace.projet = axolithe_store::prises::projet_pour(connexion, &session, &trace.conversation)?;
            traces::garder(connexion, &trace)
        })
        .await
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
    tokio::spawn(async move { ecrire(&faible, trace, Ecriture::Fin(resultat)).await });
    Ok(())
}

/// Au lancement, les prises du dernier lancement rangées et la file reprise : les traces qui n'ont pas leur dernier mot.
pub async fn au_lancement(etat: &Etat) {
    let lues = etat
        .base
        .faire(|connexion| Ok((traces::restantes(connexion)?, file_creations::toutes(connexion)?)));
    let (restantes, lignes) = match lues.await {
        Ok(lues) => lues,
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
            let faite = resultat.as_ref().is_some_and(|resultat| !resultat.garder);
            let attend = |ligne: &Ligne| {
                ligne.etat != EtatDeLigne::Echec && a_sa_place(ligne).as_deref() == Some(trace.id_d_appel())
            };
            let d_un_film = |ligne: &Ligne| ligne.plan.is_some() && ligne.conversation == trace.conversation;
            let ecriture = match resultat {
                Some(resultat) if faite => Ecriture::Fin(resultat),
                // La file la refera : elle garde sa place ; un plan de film la reprend à son nouveau départ.
                _ if lignes.iter().any(attend) => Ecriture::Attente(en_attente()),
                _ if trace.lieu == Lieu::Bobine && lignes.iter().any(d_un_film) => Ecriture::Retrait,
                Some(resultat) => Ecriture::Fin(resultat),
                None => Ecriture::Retrait,
            };
            drop(etat);
            ecrire(&faible, trace, ecriture).await;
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

/// Le résultat que la conversation garde (`garder` : rien n'a été fait) ; rien pour une création arrêtée.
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
        return Some(axolithe_agent::serie::contenu_de_serie(&contenus, contenus.len(), "").into());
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

/// Écrit une création dans sa conversation, une réponse en cours finie d'abord, et le dit à la page.
async fn ecrire(faible: &std::sync::Weak<crate::etat::Interieur>, trace: Trace, ecriture: Ecriture) {
    let gardee = trace.id != 0;
    // Son résultat, que le modèle lit dès maintenant si une réponse la fait attendre ; lâché une fois écrit.
    let mut tenu = None;
    let (resume, ajoutee) = loop {
        let Some(etat) = Etat::depuis(faible) else { return };
        if !gardee {
            break (Value::Null, !trace.du_chat && matches!(ecriture, Ecriture::Attente(_)));
        }
        let consignes = reglages::lire(&etat.base, Cle::Consignes)
            .await
            .ok()
            .flatten()
            .and_then(|c| c.as_str().map(str::to_string))
            .unwrap_or_default();
        let (dossier, celle_ci, dite) = (etat.dossiers.historique.clone(), trace.clone(), ecriture.clone());
        let rangee = etat
            .base
            .faire(move |connexion| traces::ranger(connexion, &dossier, &celle_ci, &dite, &consignes))
            .await;
        match rangee {
            Ok(Rangement::Ecrite { resume, ajoutee }) => break (resume, ajoutee),
            Ok(Rangement::Attend) => {
                if let (None, Ecriture::Fin(resultat)) = (&tenu, &ecriture) {
                    tenu = Some(etat.arrives.tenir(&trace, &resultat.contenu));
                }
            }
            Ok(Rangement::Partie | Rangement::Deja) => return,
            // Gardée : elle s'écrira au prochain lancement.
            Err(probleme) => return tracing::warn!("trace d’une création non écrite : {probleme}"),
        }
        drop(etat);
        tokio::time::sleep(PAS).await;
    };
    let Some(etat) = Etat::depuis(faible) else { return };
    let (change, valeur) = match &ecriture {
        Ecriture::Attente(resultat) | Ecriture::Fin(resultat) if ajoutee => {
            ("ajoutes", json!(trace.messages(resultat)))
        }
        Ecriture::Attente(resultat) | Ecriture::Fin(resultat) => {
            let mut remplace = Map::new();
            remplace.insert("role".into(), json!("tool"));
            remplace.insert("tool_call_id".into(), json!(trace.id_d_appel()));
            resultat.poser(&mut remplace);
            ("remplace", Value::Object(remplace))
        }
        Ecriture::Retrait => ("retire", json!(trace.id_d_appel())),
    };
    publier(&etat, &trace.conversation, &resume, change, valeur);
    // Finie sans sa réponse : ce que l'utilisateur avait demandé après elle peut partir (`conduite::suite`).
    if let (true, Ecriture::Fin(resultat)) = (trace.du_chat, &ecriture) {
        let venu = (!gardee).then(|| (trace.id_d_appel().to_string(), resultat.contenu.clone()));
        let boucle = etat.boucle().clone();
        drop((etat, tenu));
        boucle.enchainer(trace.conversation.clone(), venu).await;
    }
}

/// Une conversation que le serveur vient d'écrire, dite aux pages : son résumé, et ce qui y change (`ajoutes`, `remplace`
/// ou `retire`). Une écriture qui ne se dit pas leur ferait refuser le message suivant : leur révision ne serait plus la
/// sienne.
pub(super) fn publier(etat: &Etat, conversation: &str, resume: &Value, change: &str, valeur: Value) {
    let mut dit = json!({
        "id": conversation,
        "revision": resume.get("revision"),
        "title": resume.get("title"),
        "echec": resume.get("echec"),
        "ajoutes": [],
        "remplace": Value::Null,
    });
    dit[change] = valeur;
    etat.fil.publier(Genre::Conversation, dit);
}

#[cfg(test)]
mod essais {
    use super::*;
    use crate::serveur::{ChoixCoffre, Options, lancer};
    use axolithe_core::chemins::Dossiers;
    use axolithe_essais::attendre_que;
    use axolithe_store::{conversations, instants, tours};

    const CONVERSATION: &str = "11111111-2222-4333-8444-777777777777";

    /// Une vidéo de la file finie pendant qu'une réponse se fait dans sa conversation : la boucle a son résultat tout de
    /// suite, la conversation à la fin de la réponse, et il n'en reste rien ailleurs.
    #[tokio::test]
    async fn un_resultat_arrive_pendant_une_reponse_est_lu_avant_d_etre_ecrit() {
        let (donnees, public) = (axolithe_essais::dossier().unwrap(), axolithe_essais::dossier().unwrap());
        std::fs::write(public.path().join("index.html"), "<!doctype html>").unwrap();
        let lance = lancer(Options {
            port: 0,
            dossiers: Dossiers::depuis(donnees.path().to_path_buf(), None, public.path().to_path_buf()),
            coffre: ChoixCoffre::Memoire,
            controle: Default::default(),
        })
        .await
        .unwrap();
        let etat = &lance.etat;
        let trace = Trace {
            id: 0,
            conversation: CONVERSATION.into(),
            projet: axolithe_store::projets::INBOX.into(),
            lieu: Lieu::Studio,
            existait: false,
            media: "video".into(),
            prompt: "Un phare".into(),
            appel: json!({ "id": "a", "type": "function", "function": { "name": "create_video", "arguments": "{}" } }),
            du_chat: false,
        };
        let trace = garder(etat, trace).await.unwrap();
        ecrire(&etat.faible(), trace.clone(), Ecriture::Attente(en_attente())).await;
        let tour = |fini: bool| tours::Ligne {
            id: "22222222-2222-4222-8222-222222222222".into(),
            conversation: CONVERSATION.into(),
            etat: if fini { "fini" } else { "modele" }.into(),
            cree_le: instants::maintenant(),
            modifie_le: String::new(),
            en_cours: None,
            json: json!({}),
        };
        let (ouvert, fini) = (tour(false), tour(true));
        etat.base
            .faire(move |connexion| tours::ecrire(connexion, &ouvert))
            .await
            .unwrap();
        let ratee = mots::echouee_avant("La carte a manqué de mémoire.");
        let ecriture = tokio::spawn({
            let (faible, trace, ratee) = (etat.faible(), trace.clone(), ratee.clone());
            async move { ecrire(&faible, trace, Ecriture::Fin(ratee.into())).await }
        });
        let creations = etat.boucle().services().creations.clone();
        let arrives = attendre_que("le résultat arrivé", async || {
            let arrives = creations.resultats_arrives(CONVERSATION);
            if arrives.is_empty() { Err("rien") } else { Ok(arrives) }
        })
        .await;
        assert_eq!(arrives, [("a".to_string(), ratee.clone())]);
        assert!(creations.resultats_arrives("ailleurs").is_empty());
        let garde = async || {
            let historique = etat.dossiers.historique.clone();
            let lue = etat
                .base
                .faire(move |connexion| conversations::lire(connexion, &historique, CONVERSATION))
                .await
                .unwrap();
            lue["messages"][2]["content"].clone()
        };
        assert_eq!(garde().await, json!(mots::en_file()));
        etat.base
            .faire(move |connexion| tours::ecrire(connexion, &fini))
            .await
            .unwrap();
        ecriture.await.unwrap();
        assert_eq!(garde().await, json!(ratee));
        assert!(creations.resultats_arrives(CONVERSATION).is_empty());
    }
}
