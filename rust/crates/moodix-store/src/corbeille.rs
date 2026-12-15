//! Les corbeilles, ce qui traverse plusieurs fiches : une conversation ou une prise effacée pour de bon ne laisse
//! rien (« Il faut pas une seule trace de ce qui a été supprimé ») ; ce qui a attendu 30 jours part au lancement ;
//! un projet supprimé envoie tout ce qui est à lui dans « Sans projet ».
//!
//! Chaque effacement est une transaction : la ligne, les prises, leurs numéros gardés seuls, leurs vignettes, et
//! leurs fichiers mis dans la file des effacements ; puis la file est vidée hors de la transaction.

use std::path::Path;

use moodix_core::Probleme;
use rusqlite::Connection;
use serde_json::{Value, json};

use crate::effacement::{self, Bilan, Lieux};
use crate::prises::{self, Partie, Session};
use crate::{Sql, conversations, journal, projets, vignettes};

/// Ce qu'un autre domaine fait quand des prises partent pour de bon (les références tirées de leurs images…),
/// dans la même transaction : la conversation, ses sorties parties.
pub type AutourDUnEffacement = fn(&Connection, &str, &[Partie]) -> Result<(), Probleme>;

/// Les domaines qui suivent un effacement. Les références (« Première image · PRISE 12 ») s'y ajoutent avec leur
/// partie ; la page et le modèle oublient ce qu'ils ont lu avec l'étape 6.
pub const AUTOUR_D_UN_EFFACEMENT: &[AutourDUnEffacement] = &[];

/// Ce qu'un autre domaine fait quand un projet est supprimé : ses fiches vont dans « Sans projet » (`de`, `vers`).
pub type SuitLeProjet = fn(&Connection, &str, &str) -> Result<(), Probleme>;

/// Les domaines dont les fiches suivent les conversations d'un projet supprimé : les références, les bobines et la
/// Distribution s'y ajoutent avec leur partie.
pub const SUIVENT_LE_PROJET: &[SuitLeProjet] = &[];

/// Où vivent les fichiers que les corbeilles touchent.
pub struct Dossiers<'a> {
    pub historique: &'a Path,
    pub sorties: &'a Path,
    pub donnees: &'a Path,
}

impl Dossiers<'_> {
    fn lieux(&self) -> Lieux<'_> {
        Lieux {
            sorties: self.sorties,
            donnees: self.donnees,
        }
    }
}

/// Les fichiers des sorties à effacer : ceux du moteur seulement, jamais d'un ComfyUI d'avant.
fn fichiers(parties: &[Partie]) -> Vec<crate::medias::Source> {
    parties
        .iter()
        .filter(|partie| partie.native)
        .filter_map(|partie| partie.source.clone())
        .collect()
}

fn autour(
    connexion: &Connection,
    dossiers: &Dossiers<'_>,
    conversation: &str,
    parties: &[Partie],
) -> Result<(), Probleme> {
    for partie in parties {
        let oubli = vignettes::Oubli::Sortie(
            conversation.to_string(),
            partie.creation.clone(),
            u32::try_from(partie.rang).unwrap_or(u32::MAX),
        );
        vignettes::oublier_dans(connexion, dossiers.donnees, &oubli)?;
    }
    for suivant in AUTOUR_D_UN_EFFACEMENT {
        suivant(connexion, conversation, parties)?;
    }
    Ok(())
}

/// Pourquoi une conversation est effacée, pour le journal : par l'utilisateur (`user`, « effacée »), ou après ses
/// 30 jours (`trente-jours`, « purgée »), et l'onglet qui l'a demandé.
pub struct Pourquoi<'a> {
    pub raison: &'a str,
    pub evenement: &'a str,
    pub onglet: &'a str,
}

/// Une conversation de la corbeille effacée pour de bon, avec tout ce qui est à elle. `{erased}`.
pub fn effacer_conversation(
    connexion: &mut Connection,
    session: &Session,
    dossiers: &Dossiers<'_>,
    id: &str,
    pourquoi: &Pourquoi<'_>,
    occupe: bool,
) -> Result<bool, Probleme> {
    let transaction = connexion.transaction().sql()?;
    let effacee = conversations::effacer(&transaction, id, pourquoi.raison, pourquoi.evenement, pourquoi.onglet)?;
    let Some(effacee) = effacee else {
        return Ok(false);
    };
    let parties = prises::effacer_conversation(&transaction, id, &effacee.projet)?;
    effacement::retenir(&transaction, &fichiers(&parties))?;
    autour(&transaction, dossiers, id, &parties)?;
    vignettes::oublier_dans(
        &transaction,
        dossiers.donnees,
        &vignettes::Oubli::Conversation(id.to_string()),
    )?;
    transaction.commit().sql()?;
    session.oublier_conversation(id);
    conversations::effacer_dossier(dossiers.historique, id);
    vider(connexion, session, dossiers, occupe);
    Ok(true)
}

/// Une prise de la corbeille des prises effacée pour de bon, avec son fichier. `{erased}`.
pub fn effacer_prise(
    connexion: &mut Connection,
    session: &Session,
    dossiers: &Dossiers<'_>,
    conversation: Option<&Value>,
    lot: Option<&Value>,
    occupe: bool,
) -> Result<bool, Probleme> {
    let entree = prises::entree(connexion, conversation, lot)?;
    let conversation = entree["conversationId"].as_str().unwrap_or_default().to_string();
    let lot = entree["id"].as_str().unwrap_or_default().to_string();
    let transaction = connexion.transaction().sql()?;
    let Some((_, parties)) = prises::effacer_entree(&transaction, &conversation, &lot)? else {
        return Ok(false);
    };
    effacement::retenir(&transaction, &fichiers(&parties))?;
    autour(&transaction, dossiers, &conversation, &parties)?;
    transaction.commit().sql()?;
    vider(connexion, session, dossiers, occupe);
    Ok(true)
}

/// La file des effacements vidée de ce qui peut partir ; une erreur va au journal, jamais en travers.
pub fn vider(connexion: &Connection, session: &Session, dossiers: &Dossiers<'_>, occupe: bool) -> Bilan {
    match effacement::vider(connexion, session, &dossiers.lieux(), occupe) {
        Ok(bilan) => bilan,
        Err(erreur) => {
            tracing::warn!("effacement des fichiers : {erreur}");
            Bilan::default()
        }
    }
}

/// Ce qui a attendu 30 jours dans les corbeilles (conversations et prises) effacé pour de bon ; puis ce que
/// Windows tenait au passage d'avant.
pub fn purger(
    connexion: &mut Connection,
    session: &Session,
    dossiers: &Dossiers<'_>,
    maintenant_ms: i128,
    occupe: bool,
) -> Result<usize, Probleme> {
    let mut purgees = 0;
    for id in conversations::expirees(connexion, maintenant_ms)? {
        let pourquoi = Pourquoi {
            raison: "trente-jours",
            evenement: "purgée",
            onglet: "",
        };
        match effacer_conversation(connexion, session, dossiers, &id, &pourquoi, occupe) {
            Ok(true) => purgees += 1,
            Ok(false) => {}
            Err(erreur) => tracing::warn!("purge d'une conversation : {erreur}"),
        }
    }
    for entree in prises::corbeille(connexion, None)? {
        let depuis = entree["deletedAt"].as_str().and_then(crate::texte::millisecondes);
        if depuis.is_some_and(|depuis| maintenant_ms - depuis > conversations::CORBEILLE_MS) {
            match effacer_prise(
                connexion,
                session,
                dossiers,
                entree.get("conversationId"),
                entree.get("id"),
                occupe,
            ) {
                Ok(true) => purgees += 1,
                Ok(false) => {}
                Err(erreur) => tracing::warn!("purge d'une prise : {erreur}"),
            }
        }
    }
    vider(connexion, session, dossiers, occupe);
    Ok(purgees)
}

/// Un projet supprimé : ses conversations vont dans « Sans projet », leurs prises y prennent les numéros qui
/// suivent (d'abord, pour qu'une suppression arrêtée là se refasse entière), chacune dite au journal ; puis ce
/// que les autres domaines tiennent de lui. Les résumés des conversations déplacées.
pub fn supprimer_projet(
    connexion: &mut Connection,
    session: &Session,
    id: &str,
    onglet: &str,
) -> Result<Vec<Value>, Probleme> {
    let transaction = connexion.transaction().sql()?;
    projets::exiger(&transaction, id)?;
    let partantes = conversations::ids_du_projet(&transaction, id)?;
    prises::renumeroter(&transaction, session, &partantes, projets::INBOX)?;
    let mut deplacees = Vec::with_capacity(partantes.len());
    for conversation in &partantes {
        conversations::changer_de_projet(&transaction, conversation, projets::INBOX)?;
        let resume = conversations::resume_de(&transaction, conversation)?.unwrap_or(Value::Null);
        journal::noter(
            &transaction,
            "déplacée",
            crate::entree! {
                "id": conversation, "title": resume["title"].as_str().unwrap_or_default(), "from": id,
                "to": projets::INBOX, "reason": "projet supprimé", "tab": onglet,
            },
        )
        .sql()?;
        deplacees.push(resume);
    }
    for suivant in SUIVENT_LE_PROJET {
        suivant(&transaction, id, projets::INBOX)?;
    }
    projets::retirer(&transaction, id)?;
    transaction.commit().sql()?;
    Ok(deplacees)
}

/// Une conversation déplacée dans un autre projet : ses prises y prennent les numéros qui suivent (d'abord), sa
/// révision reste, et le journal le dit avec le nombre de prises renumérotées. Son résumé.
pub fn deplacer(
    connexion: &mut Connection,
    session: &Session,
    conversation: &Value,
    projet: &Value,
    onglet: &str,
) -> Result<Value, Probleme> {
    let projet = projets::verifier_id(Some(projet))?;
    let transaction = connexion.transaction().sql()?;
    projets::exiger(&transaction, &projet)?;
    let id = conversations::verifier_id(Some(conversation))?;
    let Some(avant) = conversations::projet_de(&transaction, &id)? else {
        return Err(moodix_core::Probleme::new(
            moodix_core::Code::ConversationOuImageIntrouvable,
        ));
    };
    let renumerotees = if avant == projet {
        0
    } else {
        prises::renumeroter(&transaction, session, std::slice::from_ref(&id), &projet)?
    };
    conversations::changer_de_projet(&transaction, &id, &projet)?;
    let resume = conversations::resume_de(&transaction, &id)?.unwrap_or(Value::Null);
    if avant != projet {
        journal::noter(
            &transaction,
            "déplacée",
            crate::entree! {
                "id": id, "title": resume["title"].as_str().unwrap_or_default(), "from": avant, "to": projet,
                "takes": renumerotees, "tab": onglet,
            },
        )
        .sql()?;
    }
    transaction.commit().sql()?;
    Ok(resume)
}

/// Ce qu'une suppression que la page demande d'elle-même trouve : refusée si la conversation a quelque chose à
/// elle, et le journal le dit.
pub fn refuser_si_elle_a_du_contenu(
    connexion: &Connection,
    session: &Session,
    historique: &Path,
    id: &str,
    raison: conversations::Raison,
    onglet: &str,
) -> Result<bool, Probleme> {
    let contenu = conversations::contenu(connexion, historique, id)?;
    let prises = prises::liste(connexion, session, id, false, false)?.len();
    if contenu.existe && (contenu.a_elle || prises > 0) {
        journal::noter(
            connexion,
            "suppression refusée",
            crate::entree! {
                "id": id, "title": contenu.titre, "messages": contenu.messages, "takes": prises,
                "reason": raison.nom(), "tab": onglet,
            },
        )
        .sql()?;
        return Ok(true);
    }
    Ok(false)
}

/// Ce que la corbeille des prises montre dans Paramètres : chacune sous ses numéros et le nom de sa conversation.
pub fn prises_a_la_corbeille(connexion: &Connection) -> Result<Vec<Value>, Probleme> {
    let titres: std::collections::HashMap<String, String> = conversations::liste(connexion)?
        .into_iter()
        .filter_map(|resume| {
            Some((
                resume["id"].as_str()?.to_string(),
                resume["title"].as_str()?.to_string(),
            ))
        })
        .collect();
    Ok(prises::corbeille(connexion, None)?
        .into_iter()
        .map(|entree| {
            let conversation = entree["conversationId"].as_str().unwrap_or_default().to_string();
            let fiche = &entree["record"];
            let numeros: Vec<Value> = entree["indices"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|rang| fiche["outputs"].get(rang.as_u64()? as usize)?.get("take").cloned())
                .filter(Value::is_i64)
                .collect();
            json!({
                "id": entree["id"],
                "conversationId": conversation,
                "from": if conversation == prises::STUDIO_ID { "Studio".to_string() } else { titres.get(&conversation).cloned().unwrap_or_default() },
                "takes": numeros,
                "mediaType": fiche.get("mediaType").and_then(Value::as_str).unwrap_or("image"),
                "workflowName": fiche["workflowName"],
                "deletedAt": entree["deletedAt"],
            })
        })
        .collect())
}
