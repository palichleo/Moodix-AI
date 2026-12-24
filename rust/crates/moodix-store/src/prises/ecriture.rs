//! Ce qui écrit une prise : sa création et ses sorties à leur rang, son numéro à la première fois, son étoile et son
//! avis.

use moodix_core::{Code, Probleme};
use rusqlite::{Connection, params};
use serde_json::{Map, Value, json};

use super::lecture::{Vue, lire, lire_une};
use super::numeros::{numeros_suivants, projet_pour};
use super::session::{Session, tenir};
use super::verification::{AVIS, marques, verifier, verifier_id, verifier_rang};
use super::{refus, retiree};
use crate::Sql;

/// Écrit une création : sa ligne et ses sorties. Une sortie qui attend dans la corbeille des prises garde sa ligne.
pub fn ecrire(connexion: &Connection, creation: &Map<String, Value>) -> Result<(), Probleme> {
    let id = creation.get("id").and_then(Value::as_str).unwrap_or_default();
    let texte_de = |cle: &str| creation.get(cle).map(Value::to_string);
    connexion
        .execute(
            "INSERT INTO creations (id, conversation, media, fournisseur, workflow_id, workflow_nom, prompt, parametres,
                cree_le, comfy_url, analyse, appel, bobine)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
             ON CONFLICT (id) DO UPDATE SET conversation = excluded.conversation, media = excluded.media,
                fournisseur = excluded.fournisseur, workflow_id = excluded.workflow_id,
                workflow_nom = excluded.workflow_nom, prompt = excluded.prompt, parametres = excluded.parametres,
                cree_le = excluded.cree_le, comfy_url = excluded.comfy_url, analyse = excluded.analyse,
                appel = excluded.appel, bobine = excluded.bobine",
            params![
                id,
                creation.get("conversationId").and_then(Value::as_str),
                creation.get("mediaType").and_then(Value::as_str),
                if creation.get("provider").and_then(Value::as_str) == Some("native") {
                    "native"
                } else {
                    "comfy"
                },
                creation.get("workflowId").and_then(Value::as_str),
                creation.get("workflowName").and_then(Value::as_str),
                creation.get("prompt").and_then(Value::as_str),
                texte_de("parameters").unwrap_or_else(|| "{}".into()),
                creation.get("createdAt").and_then(Value::as_str),
                creation.get("comfyUrl").and_then(Value::as_str),
                texte_de("analysis"),
                creation.get("callId").and_then(Value::as_str),
                texte_de("bobine"),
            ],
        )
        .sql()?;
    let mut requete = connexion
        .prepare_cached(
            "INSERT INTO sorties (creation, rang, retiree, source_dossier, source_nom, prise, largeur, hauteur, favori, avis)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT (creation, rang) DO UPDATE SET retiree = excluded.retiree,
                source_dossier = excluded.source_dossier, source_nom = excluded.source_nom, prise = excluded.prise,
                largeur = excluded.largeur, hauteur = excluded.hauteur, favori = excluded.favori, avis = excluded.avis
             WHERE sorties.corbeille_lot IS NULL",
        )
        .sql()?;
    for (rang, sortie) in creation
        .get("outputs")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .enumerate()
    {
        let source = sortie.get("source");
        requete
            .execute(params![
                id,
                rang as i64,
                retiree(sortie),
                source
                    .and_then(|source| source.get("subfolder"))
                    .and_then(Value::as_str),
                source.and_then(|source| source.get("filename")).and_then(Value::as_str),
                sortie.get("take").and_then(Value::as_i64),
                sortie.get("width").and_then(Value::as_i64),
                sortie.get("height").and_then(Value::as_i64),
                sortie.get("favorite") == Some(&Value::Bool(true)),
                sortie.get("opinion").and_then(Value::as_str),
            ])
            .sql()?;
    }
    Ok(())
}

/// Les sorties d'une création vérifiée (toujours une liste).
pub(super) fn sorties_mut(creation: &mut Map<String, Value>) -> Option<&mut Vec<Value>> {
    creation.get_mut("outputs").and_then(Value::as_array_mut)
}

/// Ajoute ou réécrit une création (`Gallery.put`) : une sortie retirée le reste ; une prise enregistrée de
/// nouveau garde ses dimensions, son numéro, son étoile et son avis ; une nouvelle prise est numérotée.
/// `ecrite` : dans la base (l'historique gardé), sinon pour la session seulement.
pub fn mettre(
    connexion: &mut Connection,
    session: &Session,
    entree: &Value,
    ecrite: bool,
) -> Result<Map<String, Value>, Probleme> {
    mettre_et_finir(connexion, session, entree, ecrite, None)
}

/// Comme `mettre`, et la création en cours `en_cours` retirée dans la même transaction (`creations_en_cours`) : la
/// prise rangée, plus rien n'est à reprendre au lancement.
pub fn mettre_et_finir(
    connexion: &mut Connection,
    session: &Session,
    entree: &Value,
    ecrite: bool,
    en_cours: Option<&str>,
) -> Result<Map<String, Value>, Probleme> {
    let (mut creation, copies_donnees) = verifier(entree)?;
    let conversation = creation["conversationId"].as_str().unwrap_or_default().to_string();
    let id = creation["id"].as_str().unwrap_or_default().to_string();
    let cle = (conversation.clone(), id.clone());
    let transaction = connexion.transaction().sql()?;
    let precedente = match session.creation(&conversation, &id) {
        Some(precedente) => Some(precedente),
        None if ecrite => lire_une(&transaction, &conversation, &id)?.map(|lue| lue.creation(Vue::Retirees)),
        None => None,
    };
    let anciennes: Vec<Value> = precedente
        .as_ref()
        .and_then(|precedente| precedente.get("outputs"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    {
        let mut copies = tenir(&session.copies);
        let gardees = copies.entry(cle.clone()).or_default();
        for (rang, sortie) in sorties_mut(&mut creation).into_iter().flatten().enumerate() {
            if anciennes.get(rang).is_some_and(retiree) || retiree(sortie) {
                *sortie = json!({ "removed": true });
                if let Some(copie) = gardees.get_mut(rang) {
                    *copie = None;
                }
                continue;
            }
            let avant = anciennes
                .iter()
                .find(|ancienne| ancienne.get("source").is_some() && ancienne.get("source") == sortie.get("source"));
            if let (Some(objet), Some(avant)) = (sortie.as_object_mut(), avant) {
                if !objet.contains_key("width")
                    && let (Some(largeur), Some(hauteur)) = (avant.get("width"), avant.get("height"))
                {
                    objet.insert("width".into(), largeur.clone());
                    objet.insert("height".into(), hauteur.clone());
                }
                if !objet.contains_key("take")
                    && let Some(prise) = avant.get("take")
                {
                    objet.insert("take".into(), prise.clone());
                }
                if !objet.contains_key("favorite") && !objet.contains_key("opinion") {
                    marques(avant, objet);
                }
            }
            if let Some(Some(donnee)) = copies_donnees.get(rang) {
                if gardees.len() <= rang {
                    gardees.resize(rang + 1, None);
                }
                let copie = gardees[rang].get_or_insert_with(Map::new);
                for (cle, valeur) in donnee {
                    copie.insert(cle.clone(), valeur.clone());
                }
            }
        }
        if gardees.iter().all(Option::is_none) {
            copies.remove(&cle);
        }
    }
    let sans_numero: Vec<usize> = creation["outputs"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
        .filter(|(_, sortie)| !retiree(sortie) && sortie.get("take").is_none())
        .map(|(rang, _)| rang)
        .collect();
    if !sans_numero.is_empty() {
        let projet = projet_pour(&transaction, session, &conversation)?;
        let numeros = numeros_suivants(&transaction, &projet, sans_numero.len())?;
        for (rang, numero) in sans_numero.into_iter().zip(numeros) {
            if let Some(sortie) = sorties_mut(&mut creation)
                .and_then(|sorties| sorties.get_mut(rang))
                .and_then(Value::as_object_mut)
            {
                // Le numéro va après la source, comme `record()` l'écrit.
                let mut rangee = Map::new();
                for (cle, valeur) in std::mem::take(sortie) {
                    let source = cle == "source";
                    rangee.insert(cle, valeur);
                    if source {
                        rangee.insert("take".into(), json!(numero));
                    }
                }
                *sortie = rangee;
            }
        }
    }
    let creation = reordonner(&creation);
    if ecrite {
        ecrire(&transaction, &creation)?;
        tenir(&session.creations).remove(&cle);
    } else {
        tenir(&session.creations).insert(cle, creation.clone());
    }
    if let Some(en_cours) = en_cours {
        transaction
            .execute("DELETE FROM creations_en_cours WHERE id = ?1", params![en_cours])
            .sql()?;
    }
    transaction.commit().sql()?;
    Ok(session.avec_copies(&creation, true, None))
}

/// Une création dans l'ordre des clés de `record()`, ses sorties aussi.
pub(super) fn reordonner(creation: &Map<String, Value>) -> Map<String, Value> {
    let mut rangee = Map::new();
    for cle in [
        "mediaType",
        "id",
        "conversationId",
        "workflowId",
        "workflowName",
        "prompt",
        "parameters",
        "provider",
        "comfyUrl",
        "createdAt",
        "outputs",
        "analysis",
        "callId",
        "bobine",
    ] {
        if let Some(valeur) = creation.get(cle) {
            let valeur = if cle == "outputs" {
                Value::Array(
                    valeur
                        .as_array()
                        .into_iter()
                        .flatten()
                        .map(|sortie| {
                            let mut rangee = Map::new();
                            for cle in [
                                "removed", "source", "take", "favorite", "opinion", "width", "height", "trashed",
                            ] {
                                if let Some(valeur) = sortie.get(cle) {
                                    rangee.insert(cle.into(), valeur.clone());
                                }
                            }
                            Value::Object(rangee)
                        })
                        .collect(),
                )
            } else {
                valeur.clone()
            };
            rangee.insert(cle.into(), valeur);
        }
    }
    rangee
}

/// L'étoile et l'avis d'une sortie (`Gallery.mark`) : `favori` vrai ou faux, `avis` 'like', 'dislike' ou rien.
pub fn marquer(
    connexion: &Connection,
    session: &Session,
    entree: &Map<String, Value>,
) -> Result<Map<String, Value>, Probleme> {
    let conversation = verifier_id(entree.get("conversationId"))?;
    let creation = verifier_id(entree.get("id"))?;
    let rang = match entree.get("index") {
        None => 0,
        Some(rang) => verifier_rang(Some(rang))?,
    };
    let favori = match entree.get("favorite") {
        None => None,
        Some(Value::Bool(favori)) => Some(*favori),
        Some(_) => return Err(refus(Code::FavoriInvalide)),
    };
    // `Some(None)` : l'avis retiré.
    let avis = match entree.get("opinion") {
        None => None,
        Some(Value::Null) => Some(None),
        Some(Value::String(avis)) if AVIS.contains(&avis.as_str()) => Some(Some(avis.clone())),
        Some(_) => return Err(refus(Code::AvisInvalide)),
    };
    let appliquer = |creation: &mut Map<String, Value>| -> Result<(), Probleme> {
        let sortie = sorties_mut(creation)
            .and_then(|sorties| sorties.get_mut(rang))
            .filter(|sortie| !retiree(sortie))
            .and_then(Value::as_object_mut)
            .ok_or_else(|| refus(Code::SortieIntrouvable))?;
        match favori {
            Some(true) => {
                sortie.insert("favorite".into(), json!(true));
            }
            Some(false) => {
                sortie.remove("favorite");
            }
            None => {}
        }
        match &avis {
            Some(Some(avis)) => {
                sortie.insert("opinion".into(), json!(avis));
            }
            Some(None) => {
                sortie.remove("opinion");
            }
            None => {}
        }
        *creation = reordonner(creation);
        Ok(())
    };
    let gardee = session.creation(&conversation, &creation);
    let lue = lire(connexion, &conversation, &creation)?;
    if lue.is_none() && gardee.is_none() {
        return Err(refus(Code::EntreeIntrouvable));
    }
    let mut rendue = None;
    if let Some(mut lue) = lue {
        appliquer(&mut lue)?;
        let sortie = &lue["outputs"][rang];
        connexion
            .execute(
                "UPDATE sorties SET favori = ?1, avis = ?2 WHERE creation = ?3 AND rang = ?4",
                params![
                    sortie.get("favorite") == Some(&Value::Bool(true)),
                    sortie.get("opinion").and_then(Value::as_str),
                    creation,
                    rang as i64
                ],
            )
            .sql()?;
        rendue = Some(lue);
    }
    if let Some(mut gardee) = gardee {
        appliquer(&mut gardee)?;
        tenir(&session.creations).insert((conversation.clone(), creation.clone()), gardee.clone());
        rendue = Some(gardee);
    }
    rendue.ok_or_else(|| refus(Code::EntreeIntrouvable))
}
