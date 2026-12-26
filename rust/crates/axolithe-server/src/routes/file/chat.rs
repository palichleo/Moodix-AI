//! Une création du Chat, acceptée, que son utilisateur laisse à la file en écrivant autre chose : la file la fait comme
//! les siennes, à la place qu'elle avait, et son résultat prend dans la conversation la place de « elle attend son
//! tour ». Une série s'y fait image après image.

use axolithe_agent::creation as mots;
use axolithe_agent::serie;
use axolithe_boucle::creations::{Accord, Confiee};
use axolithe_core::{Code, Probleme};
use axolithe_store::a_reprendre::Reprise;
use axolithe_store::file_creations::{self, EtatDeLigne, Ligne};
use axolithe_store::refaire::Resultat;
use axolithe_store::traces::{Lieu, Trace};
use serde_json::{Value, json};

use super::billets::Billet;
use super::{dit, ligne_neuve};
use crate::etat::Etat;
use crate::routes::{a_reprendre, traces};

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

/// La création d'un billet devient une ligne de la file, à la même place ; déjà partie, elle y est en cours.
pub(super) async fn recevoir(etat: &Etat, billet: Billet, confiee: Confiee) -> Result<Ligne, Probleme> {
    let partie = billet.passe;
    let ligne = Ligne {
        id: billet.id,
        conversation: billet.conversation,
        projet: billet.projet,
        lieu: Lieu::Studio,
        etat: if partie {
            EtatDeLigne::EnCours
        } else {
            EtatDeLigne::Attend
        },
        media: billet.media,
        modele: billet.modele,
        prompt: billet.prompt,
        demande: garde(&confiee)?,
        plan: None,
        appel: partie.then(|| id_d_appel(&confiee)),
        essais: partie.into(),
        erreur: None,
        cree_le: billet.cree_le,
    };
    let gardee = ligne.clone();
    etat.base
        .faire(move |connexion| file_creations::recevoir(connexion, &gardee))
        .await?;
    Ok(ligne)
}

/// Sa proposition, telle qu'acceptée. Axolithe relancé, la même est refaite de son appel, avec ce que l'utilisateur avait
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
        .faire(move |connexion| axolithe_store::conversations::lire(connexion, &historique, &conversation))
        .await?;
    let messages = lue
        .get("messages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let refaite = a_reprendre::proposer(etat, &ligne.conversation, &messages, appel, !confiee.gardee).await?;
    let (refaite, entiere) = etat.createur.reprendre_les_modifs(refaite, &confiee.demande).await;
    let meme_modele = super::pompe::du_modele(&refaite, &dit(&confiee.demande, "workflowName"));
    if !entiere || meme_modele.is_err() {
        let _ = etat.createur.arreter(Some(&dit(&refaite, "requestId")), None);
        return Err(meme_modele.err().unwrap_or_else(|| Probleme::new(Code::AppelExpire)));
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

/// Une création refusée, arrêtée ou ratée que l'utilisateur relance de sa carte revenue (`a_reprendre.rs`), avec ce que sa
/// série avait déjà. La conversation dit aussitôt qu'elle attend.
pub(super) async fn reprendre(
    etat: &Etat,
    (id, jeton): (&str, &str),
    (conversation, projet): (String, String),
) -> Result<Ligne, Probleme> {
    let demande = etat.createur.laisser_du_chat(id, jeton, &conversation)?;
    let appel = demande
        .pointer("/call/id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let verbe = demande.pointer("/call/function/name").and_then(Value::as_str);
    let contenus: Vec<String> = etat
        .createur
        .prises_de_l_appel_rangees(&conversation, &appel)
        .await
        .into_iter()
        .map(|fiche| mots::contenu_de_prise(&Value::Object(fiche), verbe, false, ""))
        .collect();
    let billet = Billet::de(&demande, &conversation, &projet);
    let confiee = Confiee {
        accord: Accord {
            proposition: id.into(),
            permission: Some("once".into()),
            jeton: Some(jeton.into()),
            ..Accord::default()
        },
        total: contenus.len() + en_serie(&demande),
        contenus,
        demande,
        ..Confiee::default()
    };
    let ligne = Ligne {
        media: billet.media,
        modele: billet.modele,
        prompt: billet.prompt,
        demande: garde(&confiee)?,
        ..ligne_neuve(conversation, projet, Lieu::Studio)
    };
    let gardee = ligne.clone();
    let rangee = etat
        .base
        .faire(move |connexion| {
            // Son échec, resté dans la file : elle le remplace.
            for ancienne in file_creations::toutes(connexion)? {
                if ancienne.etat == EtatDeLigne::Echec && de(&ancienne).is_some_and(|c| id_d_appel(&c) == appel) {
                    file_creations::retirer(connexion, &ancienne.id)?;
                }
            }
            file_creations::ajouter(connexion, vec![gardee])
        })
        .await;
    if let Err(probleme) = rangee {
        etat.createur.reprendre_a_la_file(id);
        return Err(probleme);
    }
    attend(etat, &ligne, &confiee).await;
    Ok(ligne)
}

/// Elle attend son tour dans la file : la conversation le dit à la place de son résultat.
pub(super) async fn attend(etat: &Etat, ligne: &Ligne, confiee: &Confiee) {
    let contenu = if confiee.contenus.is_empty() {
        mots::en_file()
    } else {
        serie::contenu_en_cours(&confiee.contenus, total_de(confiee), est_une_video(confiee))
    };
    let resultat = Resultat {
        reprise: reprise_de(confiee, false),
        ..contenu.into()
    };
    repondre(etat, ligne, confiee, resultat).await;
}

/// Combien de créations cette proposition fait, elle comprise.
fn en_serie(demande: &Value) -> usize {
    let total = demande.pointer("/series/total").and_then(Value::as_u64);
    total.map_or(1, |total| total as usize)
}

fn total_de(confiee: &Confiee) -> usize {
    if confiee.total > 0 {
        confiee.total
    } else {
        en_serie(&confiee.demande).max(confiee.contenus.len())
    }
}

/// De quoi reprendre ce qui manque. `faite` : sa dernière proposition l'est (son résultat est déjà dans `contenus`).
fn reprise_de(confiee: &Confiee, faite: bool) -> Option<Reprise> {
    let (faites, total) = (confiee.contenus.len(), total_de(confiee));
    let reprise = Reprise::de(&confiee.demande, faite).dans(faites, total);
    (faites < total).then_some(reprise)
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
    let part = fin.get("part").and_then(Value::as_f64);
    let serie = confiee.demande.get("series").cloned().unwrap_or(Value::Null);
    let total = total_de(&confiee);
    let mut reprise = if fiche.is_some() {
        None
    } else {
        reprise_de(&confiee, false)
    };
    if total <= 1 {
        let resultat = Resultat {
            contenu,
            refaire,
            reprise,
            part,
            ..Resultat::default()
        };
        repondre(etat, ligne, &confiee, resultat).await;
        return Ok(false);
    }
    confiee.contenus.push(contenu);
    if fiche.is_some() {
        reprise = reprise_de(&confiee, true);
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
            (String::new(), true)
        }
        Ok(None) if faites >= total => (String::new(), false),
        Ok(None) if fin["state"] == "cancelled" => (serie::arretee_dit(faites - 1, total, video), false),
        Ok(None) => (
            format!("{} {faites} a échoué : la série s’arrête là.", serie::la_prise(video)),
            false,
        ),
        Err(probleme) => (serie::arretee_a(faites + 1, &probleme.texte(), video), false),
    };
    let resultat = Resultat {
        contenu: if encore {
            serie::contenu_en_cours(&confiee.contenus, total, video)
        } else {
            serie::contenu_de_serie(&confiee.contenus, total, &arret)
        },
        refaire,
        reprise,
        part,
        ..Resultat::default()
    };
    repondre(etat, ligne, &confiee, resultat).await;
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
        let contenu = if confiee.contenus.is_empty() {
            mots::echouee_avant(raison)
        } else {
            let (faites, total) = (confiee.contenus.len(), total_de(&confiee));
            serie::contenu_de_serie(
                &confiee.contenus,
                total,
                &serie::arretee_a(faites + 1, raison, est_une_video(&confiee)),
            )
        };
        let resultat = Resultat {
            reprise: reprise_de(&confiee, false),
            ..contenu.into()
        };
        repondre(etat, ligne, &confiee, resultat).await;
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
        let (faites, total) = (confiee.contenus.len(), total_de(&confiee));
        serie::contenu_de_serie(
            &confiee.contenus,
            total,
            &serie::arretee_dit(faites, total, est_une_video(&confiee)),
        )
    };
    let resultat = Resultat {
        reprise: reprise_de(&confiee, false),
        ..contenu.into()
    };
    repondre(etat, ligne, &confiee, resultat).await;
}

async fn repondre(etat: &Etat, ligne: &Ligne, confiee: &Confiee, mut resultat: Resultat) {
    if confiee.studio && !confiee.gardee {
        resultat.contenu = mots::resultat_studio(&resultat.contenu);
    }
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
    resultat.contenu = mots::avec_question(&resultat.contenu, &dit(&confiee.demande, "question"));
    if let Err(probleme) = traces::repondre_au_chat(etat, trace, resultat).await {
        tracing::warn!("résultat d’une création du Chat non gardé : {probleme}");
    }
}
