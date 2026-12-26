//! La reprise des prises : les fiches des créations (`history/<id>/generated/<création>/manifest.json`, de
//! l'historique et de sa corbeille), la corbeille des prises (`history/<id>/corbeille-prises/<lot>.json`), les
//! compteurs et les numéros effacés (`data/takes.json`), et les fichiers des sorties (`output/`, copiés entiers).

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use axolithe_core::Probleme;
use axolithe_core::chemins::Dossiers;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Map, Value, json};

use super::{Copie, Lu, Rapport, fichiers_sous, lire_json};
use crate::Sql;
use crate::instants;
use crate::js::{self, est_uuid};
use crate::prises::{self, STUDIO_ID, Session};
use crate::projets::INBOX;

const PARTIE: &str = "prises";
const FICHE_MAX: u64 = 2 * 1024 * 1024;

/// Les fichiers des sorties, tous, et les fiches que le moteur écrit de chaque création (`output-manifests/`,
/// et celles que les versions d'avant laissaient à côté des créations, `lib/output-manifests.mjs`).
pub(super) fn medias(ancien: &Path, cible: &Dossiers, rapport: &mut Rapport) -> Result<Vec<Copie>, Probleme> {
    let sorties = ancien.join("output");
    let mut copies: Vec<Copie> = Vec::new();
    let mut fiches_a_cote = 0;
    for chemin in fichiers_sous(&sorties) {
        let Ok(relatif) = chemin.strip_prefix(&sorties) else {
            continue;
        };
        let nom = chemin
            .file_name()
            .map(|nom| nom.to_string_lossy().into_owned())
            .unwrap_or_default();
        // Une fiche du moteur laissée à côté de sa création (le dossier des sorties lui-même) va dans son dossier.
        let a_cote = relatif.parent().is_some_and(|parent| parent.as_os_str().is_empty())
            && nom.ends_with(".json")
            && [".png", ".mp4", ".wav", ".webm", ".jpg", ".webp", ".glb"]
                .iter()
                .any(|extension| sorties.join(format!("{}{extension}", &nom[..nom.len() - 5])).is_file());
        if a_cote {
            fiches_a_cote += 1;
            copies.push(Copie {
                de: chemin.clone(),
                vers: cible.donnees.join("output-manifests").join(&nom),
            });
            continue;
        }
        copies.push(Copie {
            de: chemin.clone(),
            vers: cible.sorties.join(relatif),
        });
    }
    let fiches = super::dossier_data(ancien).join("output-manifests");
    for chemin in fichiers_sous(&fiches) {
        if let Ok(relatif) = chemin.strip_prefix(&fiches) {
            copies.push(Copie {
                de: chemin.clone(),
                vers: cible.donnees.join("output-manifests").join(relatif),
            });
        }
    }
    rapport.compter(PARTIE, "fiches-du-moteur-a-cote", fiches_a_cote);
    Ok(copies)
}

/// Les dossiers des conversations qui tiennent des prises : de l'historique, puis de sa corbeille.
fn dossiers(ancien: &Path) -> Vec<(String, PathBuf)> {
    let historique = ancien.join("history");
    let mut trouves = Vec::new();
    for racine in [historique.clone(), historique.join(".corbeille")] {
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
        trouves.extend(noms);
    }
    trouves
}

/// Une fiche de création lue comme `manifest()` la lisait, puis vérifiée comme `record()`.
fn fiche(chemin: &Path, conversation: &str, creation: &str) -> Result<Option<Map<String, Value>>, Probleme> {
    let Lu::Json(Value::Object(gardee)) = lire_json(chemin, FICHE_MAX)? else {
        return Ok(None);
    };
    let bonne = gardee.get("version") == Some(&json!(1))
        && gardee.get("id").and_then(Value::as_str) == Some(creation)
        && gardee.get("conversationId").and_then(Value::as_str) == Some(conversation);
    let Some(sorties) = gardee.get("outputs").and_then(Value::as_array).filter(|_| bonne) else {
        return Ok(None);
    };
    // Les copies d'analyse des versions d'avant ne sont plus lues : refaites des originaux dans la session.
    let sorties: Vec<Value> = sorties.iter().map(sortie_gardee).collect();
    let mut entree = gardee.clone();
    entree.insert("outputs".into(), Value::Array(sorties));
    Ok(prises::verifier(&Value::Object(entree))
        .ok()
        .map(|(creation, _)| creation))
}

fn sortie_gardee(sortie: &Value) -> Value {
    if sortie.get("removed") == Some(&Value::Bool(true)) {
        return json!({ "removed": true });
    }
    let mut gardee = Map::new();
    for cle in ["source", "take", "width", "height", "favorite", "opinion"] {
        if let Some(valeur) = sortie.get(cle) {
            gardee.insert(cle.into(), valeur.clone());
        }
    }
    Value::Object(gardee)
}

/// Une prise de la corbeille des prises lue comme `readEntry` la lisait.
struct Entree {
    lot: String,
    creation: Map<String, Value>,
    rangs: Vec<usize>,
    projet: String,
    le: String,
}

fn entree(chemin: &Path, conversation: &str) -> Result<Option<Entree>, Probleme> {
    let lot = chemin
        .file_stem()
        .map(|nom| nom.to_string_lossy().into_owned())
        .unwrap_or_default();
    if !est_uuid(&lot) {
        return Ok(None);
    }
    let Lu::Json(Value::Object(gardee)) = lire_json(chemin, FICHE_MAX)? else {
        return Ok(None);
    };
    Ok(entree_lue(lot, &gardee, conversation))
}

fn entree_lue(lot: String, gardee: &Map<String, Value>, conversation: &str) -> Option<Entree> {
    let creation = gardee
        .get("runId")
        .and_then(Value::as_str)
        .filter(|id| est_uuid(id))?
        .to_string();
    let rangs: Vec<usize> = gardee
        .get("indices")
        .and_then(Value::as_array)?
        .iter()
        .map(|rang| rang.as_u64().filter(|rang| *rang <= 63).map(|rang| rang as usize))
        .collect::<Option<Vec<_>>>()?;
    let le = gardee
        .get("deletedAt")
        .and_then(Value::as_str)
        .filter(|le| instants::ms(le).is_some())?;
    let fiche = gardee.get("record").and_then(Value::as_object)?;
    let bonne = gardee.get("version") == Some(&json!(1))
        && gardee.get("id").and_then(Value::as_str) == Some(lot.as_str())
        && gardee.get("conversationId").and_then(Value::as_str) == Some(conversation)
        && !rangs.is_empty();
    let sorties = fiche.get("outputs").and_then(Value::as_array).filter(|_| bonne)?;
    let sorties: Vec<Value> = sorties
        .iter()
        .enumerate()
        .map(|(rang, sortie)| {
            if rangs.contains(&rang) {
                sortie_gardee(sortie)
            } else {
                json!({ "removed": true })
            }
        })
        .collect();
    let mut entree = fiche.clone();
    entree.insert("id".into(), json!(creation));
    entree.insert("conversationId".into(), json!(conversation));
    entree.insert("outputs".into(), Value::Array(sorties));
    let (creation, _) = prises::verifier(&Value::Object(entree)).ok()?;
    let sorties = creation["outputs"].as_array()?;
    if rangs
        .iter()
        .any(|rang| sorties.get(*rang).is_none_or(|sortie| sortie.get("source").is_none()))
    {
        return None;
    }
    let mut rangs = rangs;
    rangs.sort_unstable();
    rangs.dedup();
    let projet = gardee
        .get("project")
        .and_then(Value::as_str)
        .filter(|projet| js::longueur(projet) <= 80)
        .unwrap_or(INBOX)
        .to_string();
    Some(Entree {
        lot,
        creation,
        rangs,
        projet,
        le: le.to_string(),
    })
}

fn existe(connexion: &Connection, creation: &str) -> Result<bool, Probleme> {
    connexion
        .query_row("SELECT 1 FROM creations WHERE id = ?1", params![creation], |_| Ok(()))
        .optional()
        .sql()
        .map(|trouvee| trouvee.is_some())
}

pub(super) fn reprendre(
    connexion: &Connection,
    ancien: &Path,
    _cible: &Dossiers,
    rapport: &mut Rapport,
) -> Result<(), Probleme> {
    let mut entrees = Vec::new();
    for (conversation, dossier) in dossiers(ancien) {
        let generees = dossier.join("generated");
        if let Ok(liste) = fs::read_dir(&generees) {
            let mut noms: Vec<String> = liste
                .flatten()
                .filter(|entree| entree.file_type().is_ok_and(|genre| genre.is_dir()))
                .map(|entree| entree.file_name().to_string_lossy().into_owned())
                .filter(|nom| est_uuid(nom))
                .collect();
            noms.sort();
            for creation in noms {
                if existe(connexion, &creation)? {
                    rapport.ecarter(PARTIE, "création en double (historique et corbeille)");
                    continue;
                }
                match fiche(
                    &generees.join(&creation).join("manifest.json"),
                    &conversation,
                    &creation,
                )? {
                    Some(fiche) => {
                        prises::ecrire(connexion, &fiche)?;
                        rapport.compter(PARTIE, "creations", 1);
                        let vivantes = fiche["outputs"].as_array().map_or(0, |sorties| {
                            sorties.iter().filter(|s| s.get("removed").is_none()).count()
                        });
                        rapport.compter(PARTIE, "sorties", vivantes as u64);
                    }
                    None => rapport.ecarter(PARTIE, "fiche de création illisible ou incohérente"),
                }
            }
        }
        let corbeille = dossier.join("corbeille-prises");
        if let Ok(liste) = fs::read_dir(&corbeille) {
            let mut chemins: Vec<PathBuf> = liste
                .flatten()
                .map(|entree| entree.path())
                .filter(|chemin| chemin.extension().is_some_and(|extension| extension == "json"))
                .collect();
            chemins.sort();
            for chemin in chemins {
                match entree(&chemin, &conversation)? {
                    Some(entree) => entrees.push(entree),
                    None => rapport.ecarter(PARTIE, "prise de la corbeille illisible"),
                }
            }
        }
    }
    for entree in entrees {
        mettre_en_corbeille(connexion, &entree)?;
        rapport.compter(PARTIE, "a-la-corbeille-des-prises", entree.rangs.len() as u64);
    }
    compteurs(connexion, ancien, rapport)
}

/// Une prise de la corbeille des prises remise dans sa création, à sa place, dite à la corbeille.
fn mettre_en_corbeille(connexion: &Connection, entree: &Entree) -> Result<(), Probleme> {
    let id = entree.creation["id"].as_str().unwrap_or_default();
    if !existe(connexion, id)? {
        // Partie entière : sa fiche est celle que la prise gardait, ses autres sorties retirées.
        prises::ecrire(connexion, &entree.creation)?;
    }
    for rang in &entree.rangs {
        let sortie = &entree.creation["outputs"][*rang];
        let source = &sortie["source"];
        connexion
            .execute(
                "INSERT INTO sorties (creation, rang, retiree, source_dossier, source_nom, prise, largeur, hauteur, favori,
                    avis, corbeille_le, corbeille_lot, corbeille_projet)
                 VALUES (?1, ?2, 0, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
                 ON CONFLICT (creation, rang) DO UPDATE SET retiree = 0, source_dossier = excluded.source_dossier,
                    source_nom = excluded.source_nom, prise = excluded.prise, largeur = excluded.largeur,
                    hauteur = excluded.hauteur, favori = excluded.favori, avis = excluded.avis,
                    corbeille_le = excluded.corbeille_le, corbeille_lot = excluded.corbeille_lot,
                    corbeille_projet = excluded.corbeille_projet",
                params![
                    id,
                    *rang as i64,
                    source["subfolder"].as_str(),
                    source["filename"].as_str(),
                    sortie.get("take").and_then(Value::as_i64),
                    sortie.get("width").and_then(Value::as_i64),
                    sortie.get("height").and_then(Value::as_i64),
                    sortie.get("favorite") == Some(&Value::Bool(true)),
                    sortie.get("opinion").and_then(Value::as_str),
                    entree.le,
                    entree.lot,
                    entree.projet,
                ],
            )
            .sql()?;
    }
    Ok(())
}

/// Le projet où les prises d'une conversation sont numérotées.
fn projet_de(connexion: &Connection, conversation: &str) -> Result<String, Probleme> {
    if conversation == STUDIO_ID {
        return Ok(INBOX.into());
    }
    Ok(connexion
        .query_row(
            "SELECT projet FROM conversations WHERE id = ?1",
            params![conversation],
            |ligne| ligne.get(0),
        )
        .optional()
        .sql()?
        .unwrap_or_else(|| INBOX.into()))
}

/// Les compteurs et les numéros effacés (`takes.json`) ; sans eux, les prises d'avant les numéros numérotées une
/// fois dans leur ordre de création (`numberEarlierTakes`). Un compteur sous le plus grand numéro d'un projet est
/// remonté : un numéro n'est jamais redonné.
fn compteurs(connexion: &Connection, ancien: &Path, rapport: &mut Rapport) -> Result<(), Probleme> {
    let mut compteurs: HashMap<String, i64> = HashMap::new();
    let lu = lire_json(&super::dossier_data(ancien).join("takes.json"), 8 * 1024 * 1024)?;
    let connus = match &lu {
        Lu::Json(gardes)
            if gardes.get("version") == Some(&json!(1)) && gardes.get("projects").is_some_and(Value::is_object) =>
        {
            for (projet, dernier) in gardes["projects"].as_object().into_iter().flatten() {
                if let Some(dernier) = dernier.as_i64().filter(|dernier| *dernier >= 0) {
                    compteurs.insert(projet.clone(), dernier);
                }
            }
            true
        }
        Lu::Json(_) | Lu::Illisible => {
            rapport.ecarter(PARTIE, "takes.json illisible : compteurs refaits des fiches");
            false
        }
        Lu::Absent => false,
    };
    if let Lu::Json(gardes) = &lu
        && let Some(effaces) = gardes.get("erased").and_then(Value::as_object)
    {
        for (projet, numeros) in effaces {
            for numero in numeros
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_i64)
                .filter(|n| *n > 0)
            {
                connexion
                    .execute(
                        "INSERT OR IGNORE INTO prises_effacees (projet, prise) VALUES (?1, ?2)",
                        params![projet, numero],
                    )
                    .sql()?;
                rapport.compter(PARTIE, "numeros-effaces", 1);
            }
        }
    }
    let session = Session::default();
    if !connus {
        let mut par_projet: HashMap<String, Vec<Map<String, Value>>> = HashMap::new();
        let conversations: Vec<String> = {
            let mut requete = connexion
                .prepare(
                    "SELECT DISTINCT conversation FROM creations WHERE conversation NOT IN
                        (SELECT id FROM conversations WHERE corbeille_le IS NOT NULL) ORDER BY conversation",
                )
                .sql()?;
            let lignes = requete.query_map([], |ligne| ligne.get(0)).sql()?;
            lignes.collect::<rusqlite::Result<Vec<_>>>().sql()?
        };
        for conversation in conversations {
            let projet = projet_de(connexion, &conversation)?;
            par_projet.entry(projet).or_default().extend(prises::liste(
                connexion,
                &session,
                &conversation,
                false,
                false,
            )?);
        }
        compteurs.insert(INBOX.into(), 0);
        for (projet, creations) in par_projet {
            let (changees, dernier) = prises::numerotees(&creations, 0);
            for (creation, numeros) in changees {
                let conversation = creations
                    .iter()
                    .find(|fiche| fiche["id"].as_str() == Some(creation.as_str()))
                    .and_then(|fiche| fiche["conversationId"].as_str())
                    .unwrap_or_default()
                    .to_string();
                prises::donner_numeros(connexion, &session, &conversation, &creation, &numeros)?;
                rapport.compter(PARTIE, "numerotees", numeros.iter().flatten().count() as u64);
            }
            compteurs.insert(projet, dernier);
        }
    }
    // Le plus grand numéro de chaque projet, prises vivantes, à la corbeille, et conversations à la corbeille.
    let mut requete = connexion
        .prepare(
            "SELECT c.conversation, MAX(s.prise) FROM sorties s JOIN creations c ON c.id = s.creation
             WHERE s.prise IS NOT NULL GROUP BY c.conversation",
        )
        .sql()?;
    let maxima: Vec<(String, i64)> = requete
        .query_map([], |ligne| Ok((ligne.get(0)?, ligne.get(1)?)))
        .sql()?
        .collect::<rusqlite::Result<Vec<_>>>()
        .sql()?;
    for (conversation, plus_grand) in maxima {
        let projet = projet_de(connexion, &conversation)?;
        let compteur = compteurs.entry(projet).or_insert(0);
        if *compteur < plus_grand {
            *compteur = plus_grand;
            rapport.compter(PARTIE, "compteurs-remontes", 1);
        }
    }
    for (projet, dernier) in compteurs {
        if !js::projet_valide(&projet) {
            rapport.ecarter(PARTIE, "compteur d'un projet invalide");
            continue;
        }
        connexion
            .execute(
                "INSERT INTO compteurs_prises (projet, dernier) VALUES (?1, ?2)
                 ON CONFLICT (projet) DO UPDATE SET dernier = excluded.dernier",
                params![projet, dernier],
            )
            .sql()?;
        rapport.compter(PARTIE, "compteurs", 1);
    }
    Ok(())
}
