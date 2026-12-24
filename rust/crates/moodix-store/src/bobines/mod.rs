//! Les bobines des projets (lib/montages.mjs) : des prises d'un projet posées les unes après les autres, avec des
//! sons dessous, lues comme un seul film. Rien n'est copié : les prises restent où elles sont, une bobine dit
//! seulement lesquelles et quand.
//!
//! Chaque bobine est gardée dans son texte JSON exact, champs inconnus compris : elle se relit telle qu'elle a été
//! écrite. La page reçoit la bobine vérifiée (`modele::verifier`), comme l'ancien serveur la lui donnait ; une
//! bobine qui ne passe plus la vérification (abîmée, ou refusée par une règle d'aujourd'hui) n'est jamais écrasée :
//! elle est listée « illisible », et peut aller à la corbeille telle quelle.
//!
//! Supprimée, une bobine est mise de côté (la corbeille), jamais détruite ; elle revient telle qu'elle était, et part
//! pour de bon après 30 jours, comme une conversation.

pub mod modele;

use std::collections::{BTreeSet, HashMap};

use moodix_core::{Code, Probleme};
use rusqlite::{OptionalExtension, Transaction, params};
use serde_json::{Map, Value, json};

use crate::Base;
use crate::Sql;
use crate::{instants, js};

/// Les jours qu'une bobine passe dans la corbeille avant de partir pour de bon (`TRASH_DAYS`).
pub const JOURS_CORBEILLE: i64 = 30;

fn projet(valeur: &str) -> Result<&str, Probleme> {
    if js::projet_valide(valeur) {
        Ok(valeur)
    } else {
        Err(Probleme::new(Code::ProjetInvalide))
    }
}

fn identifiant(valeur: &str) -> Result<&str, Probleme> {
    if js::est_uuid(valeur) {
        Ok(valeur)
    } else {
        Err(Probleme::new(Code::BobineIdentifiantInvalide).avec("etiquette", "Bobine"))
    }
}

/// Un projet où l'on écrit une bobine ou un membre de la Distribution existe (`projects.require`) : un onglet
/// resté sur un projet supprimé depuis écrivait ce qu'aucune liste ne montrait. « inbox » est toujours là.
pub async fn projet_requis(base: &Base, projet_choisi: &str) -> Result<(), Probleme> {
    let projet_choisi = projet(projet_choisi)?.to_string();
    if projet_choisi == "inbox" {
        return Ok(());
    }
    base.faire(move |connexion| crate::projets::exiger(connexion, &projet_choisi).map(|_| ()))
        .await
}

/// Le nom d'une bobine dont le texte ne se lit pas, aussi loin que ce texte le dit encore.
pub fn nom_illisible(texte: &str) -> String {
    let nom = nom_dans_le_texte(texte)
        .map(|nom| {
            let nom = js::sans_espaces_autour(&nom);
            let mut unites = 0;
            nom.chars()
                .take_while(|c| {
                    unites += c.len_utf16();
                    unites <= modele::NOM_MAX
                })
                .collect::<String>()
        })
        .unwrap_or_default();
    if nom.is_empty() {
        "Bobine illisible".into()
    } else {
        format!("{nom} (illisible)")
    }
}

/// `/"name"\s*:\s*"((?:[^"\\]|\\.){1,240})"/`, lu comme `JSON.parse` le lirait.
fn nom_dans_le_texte(texte: &str) -> Option<String> {
    for (rang, cle) in texte.match_indices("\"name\"") {
        let reste = texte[rang + cle.len()..].trim_start_matches(js::espace);
        let Some(reste) = reste.strip_prefix(':') else {
            continue;
        };
        let Some(reste) = reste.trim_start_matches(js::espace).strip_prefix('"') else {
            continue;
        };
        let mut unites = 0;
        let mut fin = None;
        let mut lettres = reste.char_indices();
        while let Some((position, c)) = lettres.next() {
            match c {
                '"' => {
                    fin = (unites > 0).then_some(position);
                    break;
                }
                '\\' => match lettres.next() {
                    Some((_, suivante))
                        if suivante != '\n' && suivante != '\r' && suivante != '\u{2028}' && suivante != '\u{2029}' =>
                    {
                        unites += 1 + suivante.len_utf16();
                    }
                    _ => break,
                },
                _ => unites += c.len_utf16(),
            }
            if unites > 240 {
                break;
            }
        }
        if let Some(fin) = fin {
            return Some(
                moodix_core::json::lire(format!("\"{}\"", &reste[..fin]).as_bytes())
                    .ok()
                    .and_then(|nom| nom.as_str().map(str::to_string))
                    .unwrap_or_default(),
            );
        }
    }
    None
}

/// Une ligne de la table : une bobine ouverte ou mise de côté.
struct Ligne {
    rang: i64,
    id: String,
    modifie_le: String,
    texte: String,
}

/// Une bobine relue : vérifiée, ou illisible (et pourquoi).
enum Lue {
    Bonne(Map<String, Value>),
    Illisible(Probleme),
}

fn lire_texte(texte: &str) -> Lue {
    match moodix_core::json::lire(texte.as_bytes()) {
        Ok(valeur) => match modele::verifier(&valeur, &instants::maintenant()) {
            Ok(bobine) => Lue::Bonne(bobine),
            Err(probleme) => Lue::Illisible(probleme),
        },
        Err(_) => Lue::Illisible(Probleme::new(Code::BobineAbimee)),
    }
}

fn ligne(rangee: &rusqlite::Row<'_>) -> rusqlite::Result<Ligne> {
    Ok(Ligne {
        rang: rangee.get(0)?,
        id: rangee.get(1)?,
        modifie_le: rangee.get(2)?,
        texte: rangee.get(3)?,
    })
}

const COLONNES: &str = "rang, id, modifie_le, texte";

/// Les bobines ouvertes d'un projet (`dans_corbeille` : celles mises de côté, avec elles).
fn lignes(connexion: &rusqlite::Connection, projet: &str, dans_corbeille: bool) -> Result<Vec<Ligne>, Probleme> {
    let mut requete = connexion
        .prepare(&format!(
            "SELECT {COLONNES} FROM bobines WHERE projet = ?1 AND (?2 OR corbeille_le IS NULL) ORDER BY rang"
        ))
        .sql()?;
    requete
        .query_map(params![projet, dans_corbeille], ligne)
        .sql()?
        .collect::<rusqlite::Result<Vec<_>>>()
        .sql()
}

fn ouverte(connexion: &rusqlite::Connection, projet: &str, id: &str) -> Result<Option<Ligne>, Probleme> {
    connexion
        .query_row(
            &format!("SELECT {COLONNES} FROM bobines WHERE projet = ?1 AND id = ?2 AND corbeille_le IS NULL"),
            params![projet, id],
            ligne,
        )
        .optional()
        .sql()
}

/// Écrit une bobine vérifiée à sa place (ouverte), nouvelle ou changée.
fn ecrire(transaction: &Transaction<'_>, projet: &str, bobine: &Map<String, Value>) -> Result<(), Probleme> {
    let id = bobine.get("id").and_then(Value::as_str).unwrap_or_default();
    let modifie_le = bobine.get("updatedAt").and_then(Value::as_str).unwrap_or_default();
    let texte = serde_json::to_string_pretty(bobine).map_err(Probleme::interne)?;
    let changees = transaction
        .execute(
            "UPDATE bobines SET modifie_le = ?3, texte = ?4 WHERE projet = ?1 AND id = ?2 AND corbeille_le IS NULL",
            params![projet, id, modifie_le, texte],
        )
        .sql()?;
    if changees == 0 {
        transaction
            .execute(
                "INSERT INTO bobines (id, projet, modifie_le, texte) VALUES (?1, ?2, ?3, ?4)",
                params![id, projet, modifie_le, texte],
            )
            .sql()?;
    }
    Ok(())
}

/// Une image par plan réalisé, dans l'ordre du montage, même si une prise est réutilisée.
fn images(bobine: &Map<String, Value>) -> Vec<Value> {
    bobine
        .get("plans")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|plan| plan.get("source"))
        .filter(|source| !source.is_null())
        .cloned()
        .collect()
}

fn nombre_de(bobine: &Map<String, Value>, cle: &str) -> usize {
    bobine.get(cle).and_then(Value::as_array).map_or(0, Vec::len)
}

/// Ce qu'une liste montre d'une bobine. Mise dans les Archives : quand, et tout le reste de la bobine telle qu'elle
/// est maintenant (un clic sur sa carte ouvre celle-là).
fn resume(bobine: &Map<String, Value>) -> Value {
    let comme_valeur = Value::Object(bobine.clone());
    let mut resume = Map::new();
    for cle in ["id", "name", "format"] {
        resume.insert(cle.into(), bobine.get(cle).cloned().unwrap_or(Value::Null));
    }
    resume.insert("plans".into(), json!(nombre_de(bobine, "plans")));
    resume.insert("sounds".into(), json!(nombre_de(bobine, "sounds")));
    resume.insert("seconds".into(), js::nombre(modele::secondes_du_film(&comme_valeur)));
    resume.insert(
        "updatedAt".into(),
        bobine.get("updatedAt").cloned().unwrap_or(Value::Null),
    );
    let prises = images(bobine);
    if let Some(archivee) = bobine.get("archived") {
        resume.insert(
            "archived".into(),
            json!({
                "at": archivee.get("at").cloned().unwrap_or(Value::Null),
                "seconds": js::nombre(modele::secondes_du_film(&comme_valeur)),
                "plans": nombre_de(bobine, "plans"),
                "pictures": prises,
            }),
        );
    }
    resume.insert("pictures".into(), Value::Array(prises));
    Value::Object(resume)
}

/// Les bobines d'un projet, la dernière changée d'abord : ce qu'une liste montre de chacune. Une qui ne se lit pas
/// est dite telle, par son nom aussi loin que son texte le dit et la date de son dernier changement.
pub async fn lister(base: &Base, projet_choisi: &str) -> Result<Vec<Value>, Probleme> {
    let projet_choisi = projet(projet_choisi)?.to_string();
    let mut trouvees = base
        .faire(move |connexion| lignes(connexion, &projet_choisi, false))
        .await?
        .into_iter()
        .map(|ligne| match lire_texte(&ligne.texte) {
            Lue::Bonne(bobine) => resume(&bobine),
            Lue::Illisible(_) => json!({
                "id": ligne.id,
                "name": nom_illisible(&ligne.texte),
                "updatedAt": ligne.modifie_le,
                "unreadable": true,
            }),
        })
        .collect::<Vec<_>>();
    let changee = |bobine: &Value| {
        bobine
            .get("updatedAt")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string()
    };
    trouvees.sort_by_key(|bobine| std::cmp::Reverse(changee(bobine)));
    Ok(trouvees)
}

/// Une bobine ouverte, vérifiée ; abîmée, le refus qui le dit.
pub async fn lire(base: &Base, projet_choisi: &str, id: &str) -> Result<Value, Probleme> {
    let projet_choisi = projet(projet_choisi)?.to_string();
    let id = identifiant(id)?.to_string();
    let ligne = base
        .faire(move |connexion| ouverte(connexion, &projet_choisi, &id))
        .await?;
    let ligne = ligne.ok_or_else(|| Probleme::new(Code::BobineNExistePlus))?;
    match lire_texte(&ligne.texte) {
        Lue::Bonne(bobine) => Ok(Value::Object(bobine)),
        Lue::Illisible(probleme) => Err(probleme),
    }
}

/// Garde une bobine, nouvelle ou changée ; sa date de création reste celle de la première fois. `archiver` :
/// « Enregistrer », la bobine telle qu'elle est mise dans les Archives, maintenant ; sinon ce qui y était reste tel
/// quel (ce que la page envoie d'elle n'est jamais pris).
pub async fn enregistrer(base: &Base, projet_choisi: &str, entree: &Value, archiver: bool) -> Result<Value, Probleme> {
    enregistrer_depuis(base, projet_choisi, entree, archiver, None).await
}

/// Comme `enregistrer` ; `depuis` : la révision (`updatedAt`) que la page a lue. Une autre est gardée depuis (un plan
/// écrit, une prise posée par le serveur) : rien n'est écrit par-dessus. Supprimée depuis : elle n'est pas refaite.
pub async fn enregistrer_depuis(
    base: &Base,
    projet_choisi: &str,
    entree: &Value,
    archiver: bool,
    depuis: Option<&str>,
) -> Result<Value, Probleme> {
    let depuis = depuis.map(str::to_string);
    let projet_choisi = projet(projet_choisi)?.to_string();
    let maintenant = instants::maintenant();
    let mut donnee = entree.as_object().cloned().unwrap_or_default();
    donnee.insert("updatedAt".into(), json!(maintenant));
    let mut bobine = modele::verifier(&Value::Object(donnee), &maintenant)?;
    bobine.remove("archived");
    base.faire(move |connexion| {
        let transaction = connexion.transaction().sql()?;
        let id = bobine.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
        let avant = match ouverte(&transaction, &projet_choisi, &id)? {
            None => None,
            Some(ligne) => match lire_texte(&ligne.texte) {
                Lue::Bonne(avant) => Some(avant),
                // Jamais écrite par-dessus quand son texte ne se lit pas : rien ne dit ce qu'il tenait, et seul
                // l'utilisateur envoie une bobine à la corbeille.
                Lue::Illisible(_) => return Err(Probleme::new(Code::BobineIllisibleGardee)),
            },
        };
        if let Some(depuis) = &depuis {
            let avant = avant.as_ref().ok_or_else(|| Probleme::new(Code::BobineNExistePlus))?;
            if avant.get("updatedAt").and_then(Value::as_str) != Some(depuis) {
                return Err(Probleme::new(Code::BobineChangeeDepuis));
            }
        }
        bobine.insert("updatedAt".into(), json!(apres(&maintenant, avant.as_ref())));
        if let Some(avant) = &avant {
            bobine.insert(
                "createdAt".into(),
                avant.get("createdAt").cloned().unwrap_or(Value::Null),
            );
        }
        if archiver {
            mettre_aux_archives(&mut bobine, &maintenant);
        } else if let Some(archivee) = avant.as_ref().and_then(|avant| avant.get("archived")) {
            bobine.insert("archived".into(), archivee.clone());
        }
        ecrire(&transaction, &projet_choisi, &bobine)?;
        transaction.commit().sql()?;
        Ok(Value::Object(bobine))
    })
    .await
}

/// La bobine mise dans les Archives telle qu'elle est, à cet instant.
fn mettre_aux_archives(bobine: &mut Map<String, Value>, maintenant: &str) {
    let mut archivee = Map::new();
    archivee.insert("at".into(), json!(maintenant));
    archivee.extend(modele::contenu(bobine));
    bobine.insert("archived".into(), Value::Object(archivee));
}

/// L'instant d'une écriture, toujours après celui de la précédente : il est la révision de la bobine.
fn apres(maintenant: &str, avant: Option<&Map<String, Value>>) -> String {
    let avant = avant
        .and_then(|bobine| bobine.get("updatedAt"))
        .and_then(Value::as_str)
        .and_then(instants::ms);
    match (avant, instants::ms(maintenant)) {
        (Some(avant), Some(ici)) if ici <= avant => instants::iso(avant + 1),
        _ => maintenant.to_string(),
    }
}

/// Change une bobine telle qu'elle est maintenant, d'un seul geste : ce que la page a enregistré entre-temps reste.
/// `changer` rend la bobine changée, ou rien quand il n'y a rien à y faire. Rend la bobine écrite. Ce que le serveur y
/// écrit (un plan du Chat, une prise faite) la met dans les Archives, comme un changement fait dans la page ; vide, elle
/// n'y entre pas.
pub async fn changer(
    base: &Base,
    projet_choisi: &str,
    id: &str,
    changer: impl FnOnce(&Value) -> Option<Value> + Send + 'static,
) -> Result<Option<Value>, Probleme> {
    let projet_choisi = projet(projet_choisi)?.to_string();
    let id = identifiant(id)?.to_string();
    let maintenant = instants::maintenant();
    base.faire(move |connexion| {
        let transaction = connexion.transaction().sql()?;
        let ligne =
            ouverte(&transaction, &projet_choisi, &id)?.ok_or_else(|| Probleme::new(Code::BobineNExistePlus))?;
        let avant = match lire_texte(&ligne.texte) {
            Lue::Bonne(avant) => avant,
            Lue::Illisible(probleme) => return Err(probleme),
        };
        let maintenant = apres(&maintenant, Some(&avant));
        let archivee = avant.get("archived").cloned();
        let Some(mut changee) = changer(&Value::Object(avant)) else {
            return Ok(None);
        };
        changee["updatedAt"] = json!(maintenant);
        let mut bobine = modele::verifier(&changee, &maintenant)?;
        if nombre_de(&bobine, "plans") + nombre_de(&bobine, "sounds") > 0 {
            mettre_aux_archives(&mut bobine, &maintenant);
        } else if let Some(archivee) = archivee {
            bobine.insert("archived".into(), archivee);
        }
        ecrire(&transaction, &projet_choisi, &bobine)?;
        transaction.commit().sql()?;
        Ok(Some(Value::Object(bobine)))
    })
    .await
}

/// Une bobine renommée depuis son menu pendant qu'une autre est ouverte : son nom seul change, sa date de
/// changement et sa version des Archives restent.
pub async fn renommer(base: &Base, projet_choisi: &str, id: &str, nom: &Value) -> Result<Value, Probleme> {
    let projet_choisi = projet(projet_choisi)?.to_string();
    let id = identifiant(id)?.to_string();
    let nom = nom.clone();
    base.faire(move |connexion| {
        let transaction = connexion.transaction().sql()?;
        let ligne =
            ouverte(&transaction, &projet_choisi, &id)?.ok_or_else(|| Probleme::new(Code::BobineNExistePlus))?;
        let mut avant = match lire_texte(&ligne.texte) {
            Lue::Bonne(avant) => avant,
            Lue::Illisible(probleme) => return Err(probleme),
        };
        let changee_le = avant
            .get("updatedAt")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        avant.insert("name".into(), nom);
        let bobine = modele::verifier(&Value::Object(avant), &changee_le)?;
        ecrire(&transaction, &projet_choisi, &bobine)?;
        transaction.commit().sql()?;
        Ok(Value::Object(bobine))
    })
    .await
}

/// Sort une bobine de son projet : mise de côté telle qu'elle est (même illisible : l'utilisateur le demande),
/// jamais détruite ici ; les prises qu'elle nommait ne sont pas touchées.
pub async fn retirer(base: &Base, projet_choisi: &str, id: &str) -> Result<Value, Probleme> {
    let projet_choisi = projet(projet_choisi)?.to_string();
    let id = identifiant(id)?.to_string();
    base.faire(move |connexion| {
        let mises = connexion
            .execute(
                "UPDATE bobines SET corbeille_le = ?3 WHERE projet = ?1 AND id = ?2 AND corbeille_le IS NULL",
                params![projet_choisi, id, instants::maintenant()],
            )
            .sql()?;
        if mises == 0 {
            return Err(Probleme::new(Code::BobineNExistePlus));
        }
        Ok(json!({ "removed": id }))
    })
    .await
}

/// Une bobine de la corbeille revient dans son projet telle qu'elle a été mise de côté, sa carte des Archives avec
/// elle. Mise de côté plusieurs fois, la dernière copie revient. Jamais par-dessus une bobine ouverte du même
/// identifiant.
pub async fn restaurer(base: &Base, projet_choisi: &str, id: &str) -> Result<Value, Probleme> {
    let projet_choisi = projet(projet_choisi)?.to_string();
    let id = identifiant(id)?.to_string();
    base.faire(move |connexion| {
        let transaction = connexion.transaction().sql()?;
        let derniere: Option<i64> = transaction
            .query_row(
                "SELECT rang FROM bobines WHERE projet = ?1 AND id = ?2 AND corbeille_le IS NOT NULL \
                 ORDER BY corbeille_le DESC, rang DESC LIMIT 1",
                params![projet_choisi, id],
                |rangee| rangee.get(0),
            )
            .optional()
            .sql()?;
        let derniere = derniere.ok_or_else(|| Probleme::new(Code::BobineHorsCorbeille))?;
        if ouverte(&transaction, &projet_choisi, &id)?.is_some() {
            return Err(Probleme::new(Code::BobineMemeIdentifiant));
        }
        transaction
            .execute(
                "UPDATE bobines SET corbeille_le = NULL WHERE rang = ?1",
                params![derniere],
            )
            .sql()?;
        transaction.commit().sql()?;
        Ok(json!({ "restored": id }))
    })
    .await
}

/// Les bobines de la corbeille, tous projets confondus, la dernière supprimée d'abord : ce que la Corbeille des
/// Paramètres en montre. D'une bobine supprimée plusieurs fois, la dernière copie : celle que `restaurer` rend.
pub async fn a_la_corbeille(base: &Base) -> Result<Vec<Value>, Probleme> {
    base.faire(|connexion| {
        let mut requete = connexion
            .prepare(
                "SELECT projet, id, texte, corbeille_le FROM bobines WHERE corbeille_le IS NOT NULL \
                 ORDER BY corbeille_le DESC, rang DESC",
            )
            .sql()?;
        let mises: Vec<(String, String, String, String)> = requete
            .query_map([], |rangee| {
                Ok((rangee.get(0)?, rangee.get(1)?, rangee.get(2)?, rangee.get(3)?))
            })
            .sql()?
            .collect::<rusqlite::Result<_>>()
            .sql()?;
        let mut vues = BTreeSet::new();
        Ok(mises
            .into_iter()
            .filter(|(projet, id, ..)| vues.insert((projet.clone(), id.clone())))
            .map(|(projet, id, texte, le)| {
                let nom = match lire_texte(&texte) {
                    Lue::Bonne(bobine) => bobine.get("name").cloned().unwrap_or(Value::Null),
                    Lue::Illisible(_) => json!(nom_illisible(&texte)),
                };
                json!({ "project": projet, "id": id, "name": nom, "deletedAt": le })
            })
            .collect())
    })
    .await
}

/// Une bobine de la corbeille effacée tout de suite, avec ses copies plus anciennes. Une bobine ouverte du même
/// identifiant n'y perd rien.
pub async fn effacer(base: &Base, projet_choisi: &str, id: &str) -> Result<Value, Probleme> {
    let projet_choisi = projet(projet_choisi)?.to_string();
    let id = identifiant(id)?.to_string();
    base.faire(move |connexion| {
        let parties = connexion
            .execute(
                "DELETE FROM bobines WHERE projet = ?1 AND id = ?2 AND corbeille_le IS NOT NULL",
                params![projet_choisi, id],
            )
            .sql()?;
        if parties == 0 {
            return Err(Probleme::new(Code::BobineHorsCorbeille));
        }
        Ok(json!({ "erased": id }))
    })
    .await
}

/// Au lancement : les bobines mises de côté depuis plus de 30 jours partent pour de bon. Celles parties :
/// `(projet, id)`.
pub async fn vider_corbeille(base: &Base, maintenant_ms: i64) -> Result<Vec<(String, String)>, Probleme> {
    base.faire(move |connexion| {
        let transaction = connexion.transaction().sql()?;
        let mises: Vec<(i64, String, String, String)> = {
            let mut requete = transaction
                .prepare(
                    "SELECT rang, projet, id, corbeille_le FROM bobines WHERE corbeille_le IS NOT NULL ORDER BY rang",
                )
                .sql()?;
            requete
                .query_map([], |rangee| {
                    Ok((rangee.get(0)?, rangee.get(1)?, rangee.get(2)?, rangee.get(3)?))
                })
                .sql()?
                .collect::<rusqlite::Result<Vec<_>>>()
                .sql()?
        };
        let mut parties = Vec::new();
        for (rang, projet, id, le) in mises {
            let Some(le) = instants::ms(&le) else {
                continue;
            };
            if maintenant_ms - le > JOURS_CORBEILLE * 24 * 3600 * 1000 {
                transaction
                    .execute("DELETE FROM bobines WHERE rang = ?1", params![rang])
                    .sql()?;
                parties.push((projet, id));
            }
        }
        transaction.commit().sql()?;
        Ok(parties)
    })
    .await
}

/// Les bobines d'un projet qui part suivent ses prises, telles qu'elles sont, et celles mises de côté avec elles.
/// Rien n'est écrit par-dessus là où elles arrivent : une bobine dont l'identifiant y est pris en reçoit un autre,
/// dit aussi dans son texte quand il se lit. Leurs plans qui attendent dans la file des créations suivent aussi. Les sons
/// apportés de l'ordinateur (`montages/<projet>/sons/`) sont des fichiers : ils suivent avec les médias (étape 7).
pub async fn deplacer_projet(base: &Base, de: &str, vers: &str) -> Result<Value, Probleme> {
    let de = projet(de)?.to_string();
    let vers = projet(vers)?.to_string();
    if de == vers {
        return Ok(json!({ "moved": 0 }));
    }
    base.faire(move |connexion| {
        let transaction = connexion.transaction().sql()?;
        let mut deplacees = 0;
        for ligne in lignes(&transaction, &de, false)? {
            if ouverte(&transaction, &vers, &ligne.id)?.is_some() {
                let id = uuid::Uuid::new_v4().to_string();
                let texte = match moodix_core::json::lire(ligne.texte.as_bytes()) {
                    Ok(Value::Object(mut bobine)) => {
                        bobine.insert("id".into(), json!(id));
                        serde_json::to_string_pretty(&bobine).map_err(Probleme::interne)?
                    }
                    _ => ligne.texte.clone(),
                };
                transaction
                    .execute(
                        "UPDATE bobines SET id = ?2, texte = ?3 WHERE rang = ?1",
                        params![ligne.rang, id, texte],
                    )
                    .sql()?;
                crate::file_creations::renommer_la_bobine(&transaction, &de, &ligne.id, &id)?;
            }
            transaction
                .execute(
                    "UPDATE bobines SET projet = ?2 WHERE rang = ?1",
                    params![ligne.rang, vers],
                )
                .sql()?;
            deplacees += 1;
        }
        transaction
            .execute(
                "UPDATE bobines SET projet = ?2 WHERE projet = ?1 AND corbeille_le IS NOT NULL",
                params![de, vers],
            )
            .sql()?;
        crate::file_creations::deplacer_projet(&transaction, &de, &vers)?;
        transaction.commit().sql()?;
        Ok(json!({ "moved": deplacees }))
    })
    .await
}

/// Les prises que les bobines d'un projet emploient, par « conversation/création » (`par_sortie` : avec
/// « /sortie ») : les noms de ces bobines, la dernière changée d'abord, chacun une fois. Celles mises de côté et
/// les versions des Archives comptent : la question « Supprimer la prise 12 ? » les dit avant qu'une prise parte.
pub async fn utilisations(
    base: &Base,
    projet_choisi: &str,
    par_sortie: bool,
) -> Result<Vec<(String, Vec<String>)>, Probleme> {
    let projet_choisi = projet(projet_choisi)?.to_string();
    let lignes = base
        .faire(move |connexion| lignes(connexion, &projet_choisi, true))
        .await?;
    let mut bobines: Vec<Map<String, Value>> = lignes
        .iter()
        .filter_map(|ligne| match lire_texte(&ligne.texte) {
            Lue::Bonne(bobine) => Some(bobine),
            Lue::Illisible(_) => None,
        })
        .collect();
    let changee = |bobine: &Map<String, Value>| {
        bobine
            .get("updatedAt")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string()
    };
    bobines.sort_by_key(|bobine| std::cmp::Reverse(changee(bobine)));
    let mut trouvees: Vec<(String, Vec<String>)> = Vec::new();
    let mut rangs: HashMap<String, usize> = HashMap::new();
    for bobine in &bobines {
        let nom = bobine
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let versions = std::iter::once(bobine).chain(bobine.get("archived").and_then(Value::as_object));
        let mut sources: Vec<&Value> = Vec::new();
        for version in versions {
            for plan in version.get("plans").and_then(Value::as_array).into_iter().flatten() {
                sources.extend(plan.get("source"));
                sources.extend(plan.get("photos").and_then(|photos| photos.get("start")));
                sources.extend(plan.get("photos").and_then(|photos| photos.get("end")));
                sources.extend(plan.get("replaces").and_then(|remplace| remplace.get("source")));
                sources.extend(
                    plan.get("todo")
                        .and_then(|todo| todo.get("subjects"))
                        .and_then(Value::as_array)
                        .into_iter()
                        .flatten(),
                );
            }
            for son in version.get("sounds").and_then(Value::as_array).into_iter().flatten() {
                sources.extend(son.get("source"));
            }
        }
        for source in sources {
            // Un son apporté de l'ordinateur n'est pas une prise.
            let Some(creation) = source.get("runId").and_then(Value::as_str).filter(|id| !id.is_empty()) else {
                continue;
            };
            let conversation = source.get("conversationId").and_then(Value::as_str).unwrap_or_default();
            let mut cle = format!("{conversation}/{creation}");
            if par_sortie {
                cle.push_str(&format!(
                    "/{}",
                    source.get("output").and_then(Value::as_i64).unwrap_or(0)
                ));
            }
            let rang = *rangs.entry(cle).or_insert_with_key(|cle| {
                trouvees.push((cle.clone(), Vec::new()));
                trouvees.len() - 1
            });
            let noms = &mut trouvees[rang].1;
            if !noms.contains(&nom) {
                noms.push(nom.clone());
            }
        }
    }
    Ok(trouvees)
}

/// Les sons apportés de l'ordinateur que nomment les bobines d'un projet, celles de la corbeille et des Archives
/// comprises, lues telles qu'elles sont écrites. Rien quand l'une d'elles ne se lit pas : on ne sait pas ce
/// qu'elle nomme, et rien du projet ne doit partir.
pub async fn sons_importes(base: &Base, projet_choisi: &str) -> Result<Option<BTreeSet<String>>, Probleme> {
    let projet_choisi = projet(projet_choisi)?.to_string();
    let lignes = base
        .faire(move |connexion| lignes(connexion, &projet_choisi, true))
        .await?;
    let mut nommes = BTreeSet::new();
    for ligne in lignes {
        let Ok(bobine) = moodix_core::json::lire(ligne.texte.as_bytes()) else {
            return Ok(None);
        };
        let versions = [Some(&bobine), bobine.get("archived")];
        for version in versions.into_iter().flatten() {
            for son in version.get("sounds").and_then(Value::as_array).into_iter().flatten() {
                if let Some(fichier) = son
                    .get("source")
                    .and_then(|source| source.get("file"))
                    .and_then(Value::as_str)
                    && modele::fichier_son(fichier)
                {
                    nommes.insert(fichier.to_string());
                }
            }
        }
    }
    Ok(Some(nommes))
}

#[cfg(test)]
mod essais;
