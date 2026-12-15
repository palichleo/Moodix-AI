//! La reprise des conversations (`history/<id>/conversation.json`, et la corbeille `history/.corbeille/<id>/`) :
//! chacune lue comme l'ancien serveur la lisait (`summary`, `#stored`), réparée comme il l'aurait réparée (sa
//! version d'avant, `conversation.json.prev` ; la copie d'un premier enregistrement que Windows tenait), ses
//! messages repris tels qu'écrits, ses versions gardées et ses pièces jointes copiées.

use std::fs;
use std::path::{Path, PathBuf};

use moodix_core::Probleme;
use moodix_core::chemins::Dossiers;
use rusqlite::{Connection, params};
use serde_json::{Map, Value};

use super::{Copie, Lu, Rapport, lire_json};
use crate::conversations::{Raison, deriver};
use crate::instants;
use crate::js::{self, est_uuid, longueur};
use crate::texte::motifs;
use crate::{Sql, projets};

const PARTIE: &str = "conversations";
/// Le dossier de la corbeille des conversations, sous `history/`.
const CORBEILLE: &str = ".corbeille";
const ENREGISTREMENT_MAX: u64 = 32 * 1024 * 1024;

/// Une conversation lue comme `summary` et `#stored` la lisaient : rien si elle ne se lit pas.
fn valable(id: &str, valeur: Value) -> Option<Map<String, Value>> {
    let Value::Object(fiche) = valeur else {
        return None;
    };
    let chaine = |cle: &str| fiche.get(cle).and_then(Value::as_str);
    let titre = chaine("title")?;
    let projet = match fiche.get("projectId") {
        None | Some(Value::Null) => projets::INBOX.to_string(),
        Some(Value::String(projet)) if projet.is_empty() => projets::INBOX.to_string(),
        Some(Value::String(projet)) if js::projet_valide(projet) => projet.clone(),
        Some(_) => return None,
    };
    let bon = chaine("id") == Some(id)
        && est_uuid(id)
        && longueur(titre) <= 120
        && chaine("createdAt").and_then(instants::ms).is_some()
        && chaine("updatedAt").and_then(instants::ms).is_some()
        && fiche.get("incomplete").is_some_and(Value::is_boolean)
        && fiche.get("messages").is_some_and(Value::is_array)
        && projet.len() <= 80;
    bon.then_some(fiche)
}

/// Ce qu'un dossier de conversation tient.
enum Etat {
    /// Aucune conversation : des pièces jointes seules (jamais enregistrée).
    Aucune,
    Lue(Map<String, Value>),
    /// Illisible, sa version d'avant reprise à sa place.
    Precedente(Map<String, Value>),
    /// Sans `conversation.json`, la copie d'un enregistrement que Windows n'avait pas pu mettre en place.
    Retrouvee(Map<String, Value>),
    Illisible,
}

fn lire(dossier: &Path, id: &str) -> Result<Etat, Probleme> {
    match lire_json(&dossier.join("conversation.json"), ENREGISTREMENT_MAX)? {
        Lu::Json(valeur) => {
            if let Some(fiche) = valable(id, valeur) {
                return Ok(Etat::Lue(fiche));
            }
        }
        Lu::Illisible => {}
        Lu::Absent => return Ok(retrouvee(dossier, id)?.map_or(Etat::Aucune, Etat::Retrouvee)),
    }
    Ok(
        match lire_json(&dossier.join("conversation.json.prev"), ENREGISTREMENT_MAX)? {
            Lu::Json(valeur) => valable(id, valeur).map_or(Etat::Illisible, Etat::Precedente),
            Lu::Absent | Lu::Illisible => Etat::Illisible,
        },
    )
}

/// La plus récente copie `conversation.json.<uuid>.tmp` qui se lit entière, avec des messages (`#found`).
fn retrouvee(dossier: &Path, id: &str) -> Result<Option<Map<String, Value>>, Probleme> {
    let Ok(entrees) = fs::read_dir(dossier) else {
        return Ok(None);
    };
    let mut copies: Vec<(std::time::SystemTime, PathBuf)> = entrees
        .flatten()
        .filter(|entree| {
            let nom = entree.file_name().to_string_lossy().into_owned();
            nom.strip_prefix("conversation.json.")
                .and_then(|reste| reste.strip_suffix(".tmp"))
                .is_some_and(|milieu| milieu.len() == 36 && milieu.chars().all(|c| c.is_ascii_hexdigit() || c == '-'))
        })
        .filter_map(|entree| Some((entree.metadata().ok()?.modified().ok()?, entree.path())))
        .collect();
    copies.sort_by_key(|copie| std::cmp::Reverse(copie.0));
    for (_, chemin) in copies {
        if let Lu::Json(valeur) = lire_json(&chemin, ENREGISTREMENT_MAX)?
            && let Some(fiche) = valable(id, valeur).filter(|fiche| {
                fiche
                    .get("messages")
                    .and_then(Value::as_array)
                    .is_some_and(|liste| !liste.is_empty())
            })
        {
            return Ok(Some(fiche));
        }
    }
    Ok(None)
}

/// Les dossiers des conversations : ceux de l'historique, puis ceux de la corbeille.
fn dossiers(ancien: &Path) -> Vec<(String, PathBuf, bool)> {
    let historique = ancien.join("history");
    let mut trouves = Vec::new();
    for (racine, a_la_corbeille) in [(historique.clone(), false), (historique.join(CORBEILLE), true)] {
        let Ok(entrees) = fs::read_dir(&racine) else {
            continue;
        };
        let mut noms: Vec<(String, PathBuf)> = entrees
            .flatten()
            .filter(|entree| entree.file_type().is_ok_and(|genre| genre.is_dir()))
            .map(|entree| (entree.file_name().to_string_lossy().into_owned(), entree.path()))
            .filter(|(nom, _)| est_uuid(nom))
            .collect();
        noms.sort();
        trouves.extend(noms.into_iter().map(|(nom, chemin)| (nom, chemin, a_la_corbeille)));
    }
    trouves
}

/// Les pièces jointes, et le fichier abîmé d'une conversation qui ne se lit plus (gardé tel quel à côté).
pub(super) fn medias(ancien: &Path, cible: &Dossiers, rapport: &mut Rapport) -> Result<Vec<Copie>, Probleme> {
    let mut copies = Vec::new();
    for (id, dossier, _) in dossiers(ancien) {
        let vers = cible.historique.join(&id);
        let Ok(entrees) = fs::read_dir(&dossier) else {
            rapport.ecarter(PARTIE, "dossier illisible");
            continue;
        };
        for entree in entrees.flatten() {
            let nom = entree.file_name().to_string_lossy().into_owned();
            let piece = motifs::original().is_match(&nom) || motifs::image_ancienne().is_match(&nom);
            if piece && entree.file_type().is_ok_and(|genre| genre.is_file()) {
                copies.push(Copie {
                    de: entree.path(),
                    vers: vers.join(&nom),
                });
            }
        }
        if matches!(lire(&dossier, &id)?, Etat::Illisible | Etat::Precedente(_)) {
            copies.push(Copie {
                de: dossier.join("conversation.json"),
                vers: vers.join("conversation.illisible.json"),
            });
        }
    }
    Ok(copies)
}

/// La date ISO d'un nom de version (« 2026-11-18T18-30-05-123Z.json »).
fn date_de_version(nom: &str) -> Option<String> {
    let tige = nom.strip_suffix(".json")?;
    let (jour, heure) = tige.split_once('T')?;
    let parties: Vec<&str> = heure.trim_end_matches('Z').split('-').collect();
    let [h, m, s, ms] = parties.as_slice() else {
        return None;
    };
    let date = format!("{jour}T{h}:{m}:{s}.{ms}Z");
    instants::ms(&date).map(|_| date)
}

fn date_de_fichier(chemin: &Path) -> String {
    fs::metadata(chemin)
        .and_then(|info| info.modified())
        .ok()
        .and_then(|quand| quand.duration_since(std::time::UNIX_EPOCH).ok())
        .and_then(|duree| i64::try_from(duree.as_millis()).ok())
        .map_or_else(instants::maintenant, instants::iso)
}

pub(super) fn reprendre(
    connexion: &Connection,
    ancien: &Path,
    _cible: &Dossiers,
    rapport: &mut Rapport,
) -> Result<(), Probleme> {
    let mut reprises: std::collections::HashSet<String> = std::collections::HashSet::new();
    for (id, dossier, a_la_corbeille) in dossiers(ancien) {
        let fiche = match lire(&dossier, &id)? {
            Etat::Aucune => {
                rapport.compter(PARTIE, "jamais-enregistrees", 1);
                continue;
            }
            Etat::Illisible => {
                rapport.ecarter(
                    PARTIE,
                    "fichier abîmé sans version d'avant (gardé en conversation.illisible.json)",
                );
                continue;
            }
            Etat::Lue(fiche) => fiche,
            Etat::Precedente(fiche) => {
                rapport.compter(PARTIE, "reprises-de-leur-version-d-avant", 1);
                fiche
            }
            Etat::Retrouvee(fiche) => {
                rapport.compter(PARTIE, "retrouvees-d-une-copie", 1);
                fiche
            }
        };
        if reprises.contains(&id) {
            rapport.ecarter(
                PARTIE,
                "à la corbeille et dans l'historique : celle de l'historique gardée",
            );
            continue;
        }
        let corbeille = if a_la_corbeille {
            let note = match lire_json(&dossier.join("corbeille.json"), 64 * 1024)? {
                Lu::Json(note) => note,
                Lu::Absent | Lu::Illisible => Value::Null,
            };
            if note.get("saved") == Some(&Value::Bool(false)) {
                rapport.compter(PARTIE, "jamais-enregistrees", 1);
                continue;
            }
            let le = note
                .get("deletedAt")
                .and_then(Value::as_str)
                .filter(|date| instants::ms(date).is_some())
                .map_or_else(|| date_de_fichier(&dossier), str::to_string);
            let raison = note
                .get("reason")
                .and_then(Value::as_str)
                .and_then(Raison::lire)
                .unwrap_or(Raison::Utilisateur);
            Some((le, raison))
        } else {
            None
        };
        ecrire(connexion, &id, &fiche, corbeille.as_ref())?;
        versions(connexion, &id, &dossier, rapport)?;
        reprises.insert(id);
        rapport.compter(PARTIE, if a_la_corbeille { "a-la-corbeille" } else { "reprises" }, 1);
    }
    Ok(())
}

fn ecrire(
    connexion: &Connection,
    id: &str,
    fiche: &Map<String, Value>,
    corbeille: Option<&(String, Raison)>,
) -> Result<(), Probleme> {
    let messages = fiche
        .get("messages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let titre = fiche.get("title").and_then(Value::as_str).unwrap_or_default();
    let donne = match fiche.get("titled") {
        Some(Value::Bool(true)) => Some("utilisateur"),
        Some(Value::String(auto)) if auto == "auto" => Some("auto"),
        Some(_) | None => None,
    };
    let projet = match fiche.get("projectId").and_then(Value::as_str) {
        Some(projet) if !projet.is_empty() => projet,
        Some(_) | None => projets::INBOX,
    };
    let revision = fiche
        .get("revision")
        .and_then(Value::as_i64)
        .filter(|revision| *revision >= 0)
        .unwrap_or(0);
    let consignes = fiche
        .get("instructions")
        .and_then(Value::as_str)
        .filter(|texte| !texte.is_empty());
    let derive = deriver(titre, donne.is_some(), &messages);
    connexion
        .execute(
            "INSERT INTO conversations (id, projet, titre, titre_montre, titre_donne, cree_le, modifie_le, incomplete,
                revision, consignes, premier, apercu, nombre_messages, corbeille_le, corbeille_raison)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
            params![
                id,
                projet,
                titre,
                derive.titre_montre,
                donne,
                fiche.get("createdAt").and_then(Value::as_str),
                fiche.get("updatedAt").and_then(Value::as_str),
                fiche.get("incomplete") == Some(&Value::Bool(true)),
                revision,
                consignes,
                derive.premier,
                derive.apercu,
                messages.len() as i64,
                corbeille.map(|(le, _)| le.as_str()),
                corbeille.map(|(_, raison)| raison.nom()),
            ],
        )
        .sql()?;
    crate::conversations::ecrire_messages(connexion, id, &messages)
}

/// Les versions gardées avant un enregistrement qui retirait des messages (`versions/`), les cinq dernières.
fn versions(connexion: &Connection, id: &str, dossier: &Path, rapport: &mut Rapport) -> Result<(), Probleme> {
    let Ok(entrees) = fs::read_dir(dossier.join("versions")) else {
        return Ok(());
    };
    let mut noms: Vec<(String, PathBuf)> = entrees
        .flatten()
        .map(|entree| (entree.file_name().to_string_lossy().into_owned(), entree.path()))
        .filter(|(nom, _)| nom.ends_with(".json"))
        .collect();
    noms.sort();
    let debut = noms.len().saturating_sub(5);
    for (nom, chemin) in &noms[debut..] {
        match (lire_json(chemin, ENREGISTREMENT_MAX)?, date_de_version(nom)) {
            (Lu::Json(version), Some(le)) => {
                connexion
                    .execute(
                        "INSERT INTO versions_conversation (conversation, garde_le, json) VALUES (?1, ?2, ?3)",
                        params![id, le, version.to_string()],
                    )
                    .sql()?;
                rapport.compter(PARTIE, "versions", 1);
            }
            (Lu::Json(_) | Lu::Absent | Lu::Illisible, _) => rapport.ecarter(PARTIE, "version gardée illisible"),
        }
    }
    Ok(())
}
