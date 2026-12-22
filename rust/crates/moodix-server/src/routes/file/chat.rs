//! Une création du Chat, acceptée, que son utilisateur laisse à la file en écrivant autre chose : la file la fait comme
//! les siennes, à la place qu'elle avait, et son résultat prend dans la conversation la place de « elle attend son
//! tour ». Une série s'y fait image après image.

use moodix_agent::creation as mots;
use moodix_agent::serie;
use moodix_boucle::creations::{Accord, Confiee};
use moodix_core::{Code, Probleme};
use moodix_store::file_creations::{self, EtatDeLigne, Ligne};
use moodix_store::refaire::Resultat;
use moodix_store::traces::{Lieu, Trace};
use serde_json::{Value, json};

use super::billets::Billet;
use super::dit;
use crate::etat::Etat;
use crate::routes::traces;

const CHAT: &str = "chat";

/// Ce que le Chat a confié avec cette ligne ; rien pour une création du Studio ou d'une bobine.
pub(super) fn de(ligne: &Ligne) -> Option<Confiee> {
    serde_json::from_value(ligne.demande.get(CHAT)?.clone()).ok()
}

fn garde(confiee: &Confiee) -> Result<Value, Probleme> {
    Ok(json!({ CHAT: serde_json::to_value(confiee).map_err(Probleme::interne)? }))
}

fn appel(confiee: &Confiee) -> Value {
    confiee.demande.get("call").cloned().unwrap_or(Value::Null)
}

fn est_une_video(confiee: &Confiee) -> bool {
    confiee.demande["mediaType"] == "video"
}

/// L'appel sous lequel sa prise se range : celui du message.
pub(super) fn id_d_appel(confiee: &Confiee) -> String {
    dit(&appel(confiee), "id")
}

/// La création d'un billet devient une ligne de la file, à la même place.
pub(super) async fn recevoir(etat: &Etat, billet: Billet, confiee: Confiee) -> Result<(), Probleme> {
    let ligne = Ligne {
        id: billet.id,
        conversation: billet.conversation,
        projet: billet.projet,
        lieu: Lieu::Studio,
        etat: EtatDeLigne::Attend,
        media: billet.media,
        modele: billet.modele,
        prompt: billet.prompt,
        demande: garde(&confiee)?,
        plan: None,
        appel: None,
        essais: 0,
        erreur: None,
        cree_le: billet.cree_le,
    };
    etat.base
        .faire(move |connexion| file_creations::recevoir(connexion, &ligne))
        .await
}

/// Sa proposition, telle qu'acceptée. Moodix relancé, la même est refaite de son appel, avec ce que l'utilisateur avait
/// changé sur sa carte ; quand cela ne se peut plus, elle ne l'est pas : il la redemande.
pub(super) async fn proposer(etat: &Etat, ligne: &Ligne, mut confiee: Confiee) -> Result<Confiee, Probleme> {
    if etat.createur.connait(&confiee.accord.proposition) {
        return Ok(confiee);
    }
    if confiee.accord.proposition != dit(&confiee.demande, "requestId") {
        return Err(Probleme::new(Code::AppelExpire));
    }
    let appel = appel(&confiee);
    let (conversation, historique) = (ligne.conversation.clone(), etat.dossiers.historique.clone());
    let lue = etat
        .base
        .faire(move |connexion| moodix_store::conversations::lire(connexion, &historique, &conversation))
        .await?;
    let messages = lue
        .get("messages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let rang = messages
        .iter()
        .position(|m| {
            m.get("tool_calls")
                .and_then(Value::as_array)
                .is_some_and(|appels| appels.iter().any(|a| a.get("id") == appel.get("id")))
        })
        .unwrap_or(messages.len());
    let refaite = etat
        .createur
        .proposer(
            &[appel],
            moodix_create::demande::Contexte {
                conversation: ligne.conversation.clone(),
                tour: uuid::Uuid::new_v4().to_string(),
                messages: moodix_agent::transcription::messages_de_la_page(&messages[..rang], None, false, ""),
                gardes: !confiee.gardee,
                ..moodix_create::demande::Contexte::default()
            },
        )
        .await?;
    let (refaite, entiere) = etat.createur.reprendre_les_modifs(refaite, &confiee.demande).await;
    if !entiere {
        let _ = etat.createur.arreter(Some(&dit(&refaite, "requestId")), None);
        return Err(Probleme::new(Code::AppelExpire));
    }
    confiee.accord.proposition = dit(&refaite, "requestId");
    confiee.accord.jeton = Some(dit(&refaite, "approvalToken"));
    let question = confiee.demande.get("question").cloned();
    confiee.demande = refaite;
    if let Some(question) = question {
        confiee.demande["question"] = question;
    }
    etat.createur.garder_pour_la_file(&confiee.accord.proposition);
    redemander(etat, &ligne.id, &confiee).await?;
    Ok(confiee)
}

async fn redemander(etat: &Etat, id: &str, confiee: &Confiee) -> Result<(), Probleme> {
    let (id, demande) = (id.to_string(), garde(confiee)?);
    etat.base
        .faire(move |connexion| file_creations::redemander(connexion, &id, &demande))
        .await
}

/// Sa création est finie, faite (`fiche`) ou non : son résultat est écrit dans la conversation. Vrai : l'image suivante
/// de sa série attend à sa place.
pub(super) async fn finir(etat: &Etat, ligne: &Ligne, fin: &Value, fiche: Option<&Value>) -> Result<bool, Probleme> {
    // Sa proposition a pu être refaite à son départ : relue.
    let id = ligne.id.clone();
    let relue = etat
        .base
        .faire(move |connexion| Ok(file_creations::toutes(connexion)?.into_iter().find(|l| l.id == id)))
        .await?;
    let Some(mut confiee) = relue.as_ref().and_then(de) else {
        return Ok(false);
    };
    let verbe = appel(&confiee)
        .pointer("/function/name")
        .and_then(Value::as_str)
        .map(str::to_string);
    let erreur = match dit(fin, "state").as_str() {
        "error" => dit(fin, "error"),
        _ => String::new(),
    };
    let contenu = match fiche {
        Some(fiche) => mots::contenu_de_prise(fiche, verbe.as_deref(), confiee.gardee, &erreur),
        None if fin["state"] == "cancelled" => mots::arretee(),
        None => mots::echouee_avant(&match erreur {
            vide if vide.is_empty() => Probleme::new(Code::CreationInterrompue).texte(),
            erreur => erreur,
        }),
    };
    // La mémoire de la carte n'a pas suffi : la conversation garde la taille plus petite à proposer.
    let refaire = fin.get("refaire").filter(|r| fiche.is_none() && r.is_object()).cloned();
    confiee.contenus.push(contenu);
    let serie = confiee.demande.get("series").cloned().unwrap_or(Value::Null);
    let total = serie.get("total").and_then(Value::as_u64).unwrap_or(1) as usize;
    if total <= 1 {
        let contenu = confiee.contenus.pop().unwrap_or_default();
        repondre(etat, ligne, &confiee, Resultat { contenu, refaire }).await;
        return Ok(false);
    }
    let faites = confiee.contenus.len();
    let video = est_une_video(&confiee);
    let numero = dit(&serie, "id");
    let suivante = if faites < total && fiche.is_some() && erreur_vide(fin) {
        etat.createur.suivante(&numero).await.map(Some)
    } else {
        Ok(None)
    };
    let (arret, encore) = match suivante {
        Ok(Some(proposee)) => {
            confiee.accord = Accord {
                proposition: dit(&proposee, "requestId"),
                permission: confiee.accord.permission.clone(),
                jeton: Some(dit(&proposee, "approvalToken")),
                ..Accord::default()
            };
            etat.createur.garder_pour_la_file(&confiee.accord.proposition);
            confiee.demande = proposee;
            redemander(etat, &ligne.id, &confiee).await?;
            (serie::interrompue_dit(faites, total, video), true)
        }
        Ok(None) if faites >= total => (String::new(), false),
        Ok(None) if fin["state"] == "cancelled" => (serie::arretee_dit(faites - 1, total, video), false),
        Ok(None) => (
            format!("{} {faites} a échoué : la série s’arrête là.", serie::la_prise(video)),
            false,
        ),
        Err(probleme) => (serie::arretee_a(faites + 1, &probleme.texte(), video), false),
    };
    let contenu = serie::contenu_de_serie(&confiee.contenus, total, &arret);
    repondre(etat, ligne, &confiee, Resultat { contenu, refaire }).await;
    if !encore {
        let createur = etat.createur.clone();
        tokio::spawn(async move { createur.finir_serie(&numero).await });
    }
    Ok(encore)
}

fn erreur_vide(fin: &Value) -> bool {
    fin["state"] != "error"
}

/// Elle n'a pas pu partir : la conversation le dit, la file la garde avec sa raison.
pub(super) async fn echouee(etat: &Etat, ligne: &Ligne, raison: &str) {
    if let Some(confiee) = de(ligne) {
        repondre(etat, ligne, &confiee, mots::echouee_avant(raison).into()).await;
    }
}

/// Retirée de la file par l'utilisateur : refusée, comme par « Annuler » de sa carte.
pub(super) async fn retiree(etat: &Etat, ligne: &Ligne) {
    let Some(confiee) = de(ligne) else { return };
    let _ = etat.createur.arreter(Some(&confiee.accord.proposition), None);
    // Un échec est déjà dit.
    if ligne.etat == EtatDeLigne::Echec {
        return;
    }
    let contenu = if confiee.contenus.is_empty() {
        mots::refusee(true)
    } else {
        let total = confiee.demande.pointer("/series/total").and_then(Value::as_u64);
        let faites = confiee.contenus.len();
        let total = total.map_or(faites, |total| total as usize);
        serie::contenu_de_serie(
            &confiee.contenus,
            total,
            &serie::arretee_dit(faites, total, est_une_video(&confiee)),
        )
    };
    repondre(etat, ligne, &confiee, contenu.into()).await;
}

async fn repondre(etat: &Etat, ligne: &Ligne, confiee: &Confiee, resultat: Resultat) {
    let Resultat { contenu, refaire } = resultat;
    let contenu = if confiee.studio && !confiee.gardee {
        mots::resultat_studio(&contenu)
    } else {
        contenu
    };
    let trace = Trace {
        id: 0,
        conversation: ligne.conversation.clone(),
        projet: ligne.projet.clone(),
        lieu: Lieu::Studio,
        existait: true,
        media: ligne.media.clone(),
        prompt: ligne.prompt.clone(),
        appel: appel(confiee),
        du_chat: true,
    };
    let contenu = mots::avec_question(&contenu, &dit(&confiee.demande, "question"));
    if let Err(probleme) = traces::repondre_au_chat(etat, trace, Resultat { contenu, refaire }).await {
        tracing::warn!("résultat d’une création du Chat non gardé : {probleme}");
    }
}
