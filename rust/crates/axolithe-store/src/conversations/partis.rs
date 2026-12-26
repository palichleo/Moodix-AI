//! Un message modifié, une réponse refaite n'ont jamais existé : ce qu'ils laissaient ailleurs que dans la conversation part avec
//! eux. Ce que l'utilisateur garde ailleurs reste : ses créations, les fichiers de son projet, un souvenir venu d'un message
//! toujours là.

use std::collections::{BTreeSet, HashSet};

use axolithe_core::Probleme;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;

use super::{RESULTATS, oublier_une};
use crate::effacement::{self, Quoi, Reste};
use crate::messages::{CREATIONS, ecrit_par_l_utilisateur, mots_et_images};
use crate::recherche::citations;
use crate::texte::{est_une_creation_du_studio, motifs};
use crate::{Sql, instants, lectures, programmes, sous_agents, tours};

/// Ce qui change dans une conversation, lu avant que ses messages s'écrivent : le reste se fait après (`finir`).
pub(super) struct Partis {
    numeros: HashSet<i64>,
    souvenirs: bool,
}

/// Les appels d'outils de ces messages.
fn appels(messages: &[Value]) -> HashSet<&str> {
    let appels = messages.iter().filter_map(|message| message["tool_calls"].as_array());
    appels.flatten().filter_map(|appel| appel["id"].as_str()).collect()
}

/// Un appel d'une création n'y est plus : ratée, elle n'a pas laissé de prise, seulement son prompt aux caches du moteur.
fn une_creation_partie(avant: &[Value], apres: &[Value]) -> bool {
    let restent = appels(apres);
    let demandes = avant
        .iter()
        .filter_map(|message| message["tool_calls"].as_array())
        .flatten();
    demandes
        .filter(|appel| {
            appel["function"]["name"]
                .as_str()
                .is_some_and(|nom| CREATIONS.contains(&nom))
        })
        .any(|appel| appel["id"].as_str().is_some_and(|id| !restent.contains(id)))
}

/// Les noms que `motif` trouve dans ces messages.
fn noms(messages: &[Value], motif: &regex::Regex) -> BTreeSet<String> {
    let textes: Vec<String> = messages.iter().map(Value::to_string).collect();
    let trouves = textes.iter().flat_map(|texte| motif.find_iter(texte));
    trouves.map(|trouve| trouve.as_str().to_owned()).collect()
}

/// Une réponse de `avant` n'est plus dans `apres`. (Une création du Studio retirée n'en est pas une.)
fn une_reponse_partie(avant: &[Value], apres: &[Value], change: usize) -> bool {
    let echange = avant[..=change.min(avant.len() - 1)]
        .iter()
        .rposition(ecrit_par_l_utilisateur);
    avant[echange.map_or(0, |rang| rang + 1)..]
        .iter()
        .take_while(|message| !est_une_creation_du_studio(message))
        .find(|message| message["role"] == "assistant")
        .is_some_and(|reponse| !apres.contains(reponse))
}

/// Quand le message de l'échange `echange` a été envoyé : ce qui a commencé depuis vient de sa réponse.
fn envoye_le(connexion: &Connection, id: &str, echange: i64) -> Result<Option<String>, Probleme> {
    let passage: Option<String> = connexion
        .query_row(
            "SELECT le FROM passages WHERE conversation = ?1 AND echange = ?2",
            params![id, echange],
            |ligne| ligne.get(0),
        )
        .optional()
        .sql()?;
    let Some(tour) = tours::dernier_message_de(connexion, id)? else {
        return Ok(passage);
    };
    // Écrit pendant une réponse : ce que celle-ci avait fait avant lui reste.
    if let Some(le) = tour.json["messageLe"].as_str() {
        return Ok(Some(passage.unwrap_or_else(|| le.to_owned())));
    }
    Ok(Some(passage.map_or(tour.cree_le.clone(), |le| le.min(tour.cree_le))))
}

/// Les messages de `id` passent de `avant` à `apres`, qui en retire : tout ce que ceux qui partent avaient laissé.
/// `souvenirs` : des souvenirs sont partis avec eux.
pub(super) fn oublier(
    connexion: &Connection,
    id: &str,
    (avant, apres): (&[Value], &[Value]),
    souvenirs: bool,
) -> Result<Partis, Probleme> {
    let change = avant
        .iter()
        .zip(apres)
        .take_while(|(avant, apres)| avant == apres)
        .count();
    let ecrits = |messages: &[Value]| {
        messages
            .iter()
            .filter(|message| ecrit_par_l_utilisateur(message))
            .count()
    };
    let echange = ecrits(&avant[..avant.len().min(change + 1)]).saturating_sub(1) as i64;
    let mut restes = lectures::suivre_la_conversation(connexion, id, avant, apres)?;
    if une_reponse_partie(avant, apres, change)
        && let Some(depuis) = envoye_le(connexion, id, echange)?
    {
        restes.extend(programmes::suivre_la_conversation(connexion, id, &depuis)?);
        tours::oublier(connexion, id, &depuis)?;
        restes.push(Reste {
            conversation: id.to_owned(),
            quoi: Quoi::Entre(depuis, instants::maintenant()),
        });
    }
    restes.extend(les_sous_agents(connexion, id, avant, apres)?);
    restes.extend(les_fichiers(connexion, id, avant, apres)?);
    restes.extend(anciens_resultats(id, avant, apres));
    effacement::messages_partis(connexion, restes, une_creation_partie(avant, apres))?;
    Ok(Partis {
        numeros: citations::numeros(connexion, id, echange)?,
        souvenirs,
    })
}

impl Partis {
    /// Une fois la conversation écrite : les autres ne citent plus ce qui n'y est plus.
    pub(super) fn finir(self, connexion: &Connection, id: &str) -> Result<(), Probleme> {
        citations::changer(connexion, id, self.numeros, self.souvenirs).map(drop)
    }
}

/// Les sous-agents que la réponse partie avait lancés, avec leur dossier. Un que ce qui reste nomme encore (repris depuis) reste.
fn les_sous_agents(connexion: &Connection, id: &str, avant: &[Value], apres: &[Value]) -> Result<Vec<Reste>, Probleme> {
    let (tous, restent) = (appels(avant), appels(apres));
    let partis: HashSet<&str> = tous.difference(&restent).copied().collect();
    if partis.is_empty() {
        return Ok(Vec::new());
    }
    let mut restes = Vec::new();
    for enfant in sous_agents::enfants(connexion, id)? {
        let lance = sous_agents::parente(connexion, &enfant)?.map(|parente| parente.appel);
        let nomme = |message: &Value| mots_et_images(message).0.contains(&enfant);
        if !lance.is_some_and(|appel| partis.contains(appel.as_str())) || apres.iter().any(nomme) {
            continue;
        }
        oublier_une(connexion, &enfant, true)?;
        crate::arrivees::oublier_l_avis(connexion, id, &enfant, "<task id=\"")?;
        restes.push(Reste {
            conversation: enfant,
            quoi: Quoi::Tout,
        });
    }
    Ok(restes)
}

/// Les noms que `motif` trouve dans `avant`, et plus dans `apres`.
fn noms_partis(motif: &regex::Regex, avant: &[Value], apres: &[Value]) -> Vec<String> {
    let restent = noms(apres, motif);
    let tous = noms(avant, motif).into_iter();
    tous.filter(|nom| !restent.contains(nom)).collect()
}

/// Ceux des résultats entiers qui datent d'avant qu'ils soient gardés avec leur conversation.
pub(super) fn anciens_resultats(id: &str, avant: &[Value], apres: &[Value]) -> Vec<Reste> {
    let reste = |nom| Reste {
        conversation: id.to_owned(),
        quoi: Quoi::AncienResultat(nom),
    };
    let partis = noms_partis(motifs::resultat_entier(), avant, apres).into_iter();
    partis.map(reste).collect()
}

/// Les résultats entiers et les pièces jointes que seuls les messages partis nommaient.
fn les_fichiers(connexion: &Connection, id: &str, avant: &[Value], apres: &[Value]) -> Result<Vec<Reste>, Probleme> {
    let mut fichiers: Vec<String> = noms_partis(motifs::resultat_entier(), avant, apres)
        .into_iter()
        .map(|nom| format!("{RESULTATS}/{nom}"))
        .collect();
    for nom in noms_partis(motifs::piece_nommee(), avant, apres) {
        // Une création la prend peut-être encore pour départ.
        let ailleurs: bool = connexion
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM creations WHERE conversation = ?1
                        AND instr(parametres || coalesce(analyse, '') || coalesce(appel, ''), ?2) > 0)
                    OR EXISTS (SELECT 1 FROM file_creations WHERE conversation = ?1
                        AND instr(demande || coalesce(appel, ''), ?2) > 0)
                    OR EXISTS (SELECT 1 FROM traces WHERE conversation = ?1 AND instr(appel, ?2) > 0)
                    OR EXISTS (SELECT 1 FROM arrivees WHERE conversation = ?1 AND instr(nouveau, ?2) > 0)",
                params![id, nom],
                |ligne| ligne.get(0),
            )
            .sql()?;
        if !ailleurs {
            fichiers.push(nom);
        }
    }
    let reste = |nom| Reste {
        conversation: id.to_owned(),
        quoi: Quoi::Fichier(nom),
    };
    Ok(fichiers.into_iter().map(reste).collect())
}

/// D'où vient le nom que le modèle a donné : du premier message de l'utilisateur, ou, s'il n'y a que des images, du premier qui a
/// des mots, avec ceux d'avant.
pub(super) fn d_ou_vient_le_nom(messages: &[Value]) -> Vec<Value> {
    let ecrits = messages.iter().filter(|message| ecrit_par_l_utilisateur(message));
    let mut lus = Vec::new();
    for message in ecrits {
        lus.push(message["content"].clone());
        if !mots_et_images(message).0.trim().is_empty() {
            break;
        }
    }
    lus
}
