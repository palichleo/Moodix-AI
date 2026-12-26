//! La Distribution d'un projet (lib/distribution.mjs) : ses personnages et ses lieux. Rien n'est copié : les images
//! d'un membre sont des prises du projet, nommées comme la bobine les nomme (conversation, création, sortie).
//!
//! Les membres sont gardés dans leur ordre, chacun dans sa forme JSON ; un membre qui ne se lit plus (une règle
//! plus dure, une main) n'est pas montré mais reste gardé à sa place, et suit le projet comme les autres.

use axolithe_core::{Code, Probleme};
use rusqlite::{Transaction, params};
use serde_json::{Map, Value, json};
use unicode_normalization::UnicodeNormalization;

use crate::Base;
use crate::Sql;
use crate::{effacement, instants, js};

/// Les limites d'une Distribution (public/distribution-model.mjs `CAST_LIMITS`).
pub const MEMBRES_MAX: usize = 60;
pub const NOM_MAX: usize = 40;
pub const AUTRES_MOTS_MAX: usize = 8;
pub const AUTRE_MOT_MAX: usize = 40;
pub const TOUJOURS_MAX: usize = 400;
pub const IMAGES_MAX: usize = 6;
/// La voix d'un membre, en caractères JSON : réservée, rien ne s'en sert encore.
const VOIX_MAX: usize = 4000;

fn projet(valeur: &str) -> Result<&str, Probleme> {
    if js::projet_valide(valeur) {
        Ok(valeur)
    } else {
        Err(Probleme::new(Code::ProjetInvalide))
    }
}

/// Un mot comparé : sans accents, sans majuscules, les apostrophes et les espaces réduits (`folded`).
pub fn replie(texte: &str) -> String {
    let sans_accents: String = texte
        .nfd()
        .filter(|c| !('\u{0300}'..='\u{036f}').contains(c))
        .collect::<String>()
        .to_lowercase()
        .chars()
        .map(|c| if c == '’' { '\'' } else { c })
        .collect();
    js::espaces_reduits(&sans_accents)
}

/// Une ligne de texte d'un membre : ses espaces réduits, vide refusée sauf si `vide` le permet.
fn ligne(valeur: Option<&Value>, champ: &str, plus: usize, vide: bool) -> Result<String, Probleme> {
    let texte = match valeur {
        None => "",
        Some(Value::String(texte)) => texte.as_str(),
        Some(_) => return Err(Probleme::new(Code::DistributionChampInvalide).avec("champ", champ)),
    };
    let texte = js::espaces_reduits(texte);
    if texte.is_empty() && !vide {
        return Err(Probleme::new(Code::DistributionChampAEcrire).avec("champ", champ));
    }
    if js::longueur(&texte) > plus {
        return Err(Probleme::new(Code::DistributionChampTropLong)
            .avec("champ", champ)
            .avec("max", plus));
    }
    Ok(texte)
}

fn prise(valeur: &Value, champ: &str) -> Result<Value, Probleme> {
    let mauvaise = || Probleme::new(Code::DistributionPriseInvalide).avec("champ", champ);
    let source = valeur.as_object().ok_or_else(mauvaise)?;
    let id = |cle: &str| source.get(cle).and_then(Value::as_str).filter(|id| js::est_uuid(id));
    let (Some(conversation), Some(creation)) = (id("conversationId"), id("runId")) else {
        return Err(mauvaise());
    };
    let sortie = match source.get("output") {
        None | Some(Value::Null) => 0,
        autre => js::entier(autre)
            .filter(|sortie| (0..=63).contains(sortie))
            .ok_or_else(mauvaise)?,
    };
    Ok(json!({ "conversationId": conversation, "runId": creation, "output": sortie }))
}

/// Un membre tel qu'il est gardé, d'après ce que la page envoie (`validateMember`) : `id` donné quand il est
/// nouveau ; `maintenant` sa date de changement.
pub fn verifier_membre(entree: &Value, maintenant: &str, id: Option<&str>) -> Result<Map<String, Value>, Probleme> {
    let entree = entree
        .as_object()
        .ok_or_else(|| Probleme::new(Code::DistributionMembreInvalide))?;
    let genre = match entree.get("kind") {
        None | Some(Value::Null) => "character",
        Some(genre) => match genre.as_str() {
            Some(genre @ ("character" | "place")) => genre,
            _ => return Err(Probleme::new(Code::DistributionNiPersonnageNiLieu)),
        },
    };
    let nom = ligne(entree.get("name"), "Nom", NOM_MAX, false)?;
    let autres = match entree.get("aliases") {
        None => Vec::new(),
        Some(autres) => autres
            .as_array()
            .cloned()
            .ok_or_else(|| Probleme::new(Code::DistributionAutresMotsInvalides))?,
    };
    let mut gardes: Vec<String> = Vec::new();
    for mot in &autres {
        let texte = ligne(Some(mot), "Autre mot", AUTRE_MOT_MAX, true)?;
        if !texte.is_empty()
            && replie(&texte) != replie(&nom)
            && !gardes.iter().any(|autre| replie(autre) == replie(&texte))
        {
            gardes.push(texte);
        }
    }
    if gardes.len() > AUTRES_MOTS_MAX {
        return Err(Probleme::new(Code::DistributionTropDAutresMots).avec("max", AUTRES_MOTS_MAX));
    }
    let toujours = ligne(entree.get("always"), "Toujours", TOUJOURS_MAX, true)?;
    let donnees = match entree.get("pictures") {
        None => Vec::new(),
        Some(images) => images
            .as_array()
            .cloned()
            .ok_or_else(|| Probleme::new(Code::DistributionImagesInvalides))?,
    };
    let mut images: Vec<Value> = Vec::new();
    for donnee in &donnees {
        let image = prise(donnee, "Image")?;
        if !images.contains(&image) {
            images.push(image);
        }
    }
    if images.len() > IMAGES_MAX {
        return Err(Probleme::new(Code::DistributionTropDImages).avec("max", IMAGES_MAX));
    }
    // La voix : réservée, rien ne s'en sert encore. Une donnée simple, gardée telle qu'elle est donnée.
    let voix = match entree.get("voice") {
        None | Some(Value::Null) => Value::Null,
        Some(voix) if voix.is_object() && js::longueur_json(voix) <= VOIX_MAX => voix.clone(),
        Some(_) => return Err(Probleme::new(Code::DistributionVoixInvalide)),
    };
    let propre = match entree.get("id") {
        None | Some(Value::Null) => id.map(str::to_string),
        Some(valeur) => valeur.as_str().map(str::to_string),
    };
    let propre = propre
        .filter(|id| js::est_uuid(id))
        .ok_or_else(|| Probleme::new(Code::DistributionIdentifiantInvalide))?;
    let mut membre = Map::new();
    membre.insert("id".into(), json!(propre));
    membre.insert("kind".into(), json!(genre));
    membre.insert("name".into(), json!(nom));
    membre.insert("aliases".into(), json!(gardes));
    membre.insert("always".into(), json!(toujours));
    membre.insert("pictures".into(), Value::Array(images));
    membre.insert("voice".into(), voix);
    membre.insert(
        "createdAt".into(),
        json!(instants::date_gardee(entree.get("createdAt")).unwrap_or_else(|| maintenant.to_string())),
    );
    membre.insert("updatedAt".into(), json!(maintenant));
    Ok(membre)
}

/// Les membres d'un projet : ceux qui se lisent (vérifiés), puis ceux qui ne se lisent plus, tels qu'ils sont gardés.
struct Lus {
    membres: Vec<Map<String, Value>>,
    illisibles: Vec<Value>,
}

fn lire_tous(connexion: &rusqlite::Connection, projet: &str) -> Result<Lus, Probleme> {
    let mut requete = connexion
        .prepare("SELECT json FROM distribution WHERE projet = ?1 ORDER BY rang")
        .sql()?;
    let textes = requete
        .query_map(params![projet], |rangee| rangee.get::<_, String>(0))
        .sql()?
        .collect::<rusqlite::Result<Vec<_>>>()
        .sql()?;
    let mut lus = Lus {
        membres: Vec::new(),
        illisibles: Vec::new(),
    };
    for texte in textes {
        let valeur: Value = axolithe_core::json::lire(texte.as_bytes()).map_err(Probleme::interne)?;
        let maintenant = instants::maintenant();
        let quand = instants::date_gardee(valeur.get("updatedAt")).unwrap_or(maintenant);
        match verifier_membre(&valeur, &quand, None) {
            Ok(membre) => lus.membres.push(membre),
            Err(_) => lus.illisibles.push(valeur),
        }
    }
    Ok(lus)
}

/// Réécrit les membres d'un projet, dans l'ordre donné.
fn ecrire_tous(transaction: &Transaction<'_>, projet: &str, membres: &[Value]) -> Result<(), Probleme> {
    transaction
        .execute("DELETE FROM distribution WHERE projet = ?1", params![projet])
        .sql()?;
    for (rang, membre) in membres.iter().enumerate() {
        transaction
            .execute(
                "INSERT INTO distribution (projet, rang, json) VALUES (?1, ?2, ?3)",
                params![projet, rang as i64, membre.to_string()],
            )
            .sql()?;
    }
    Ok(())
}

/// Ce que la page lit : `{ members }`, ceux qui se lisent, dans leur ordre.
pub async fn lire(base: &Base, projet_choisi: &str) -> Result<Value, Probleme> {
    let projet_choisi = projet(projet_choisi)?.to_string();
    let lus = base
        .faire(move |connexion| lire_tous(connexion, &projet_choisi))
        .await?;
    Ok(json!({ "members": lus.membres }))
}

/// Ajoute un membre (sans `id`) ou change celui qui a cet `id`. Un nom ou un autre mot ne nomme qu'un membre :
/// sinon un texte joindrait l'un pour l'autre. Le membre gardé.
pub async fn enregistrer(base: &Base, projet_choisi: &str, entree: &Value) -> Result<Value, Probleme> {
    let projet_choisi = projet(projet_choisi)?.to_string();
    let entree = entree.clone();
    base.faire(move |connexion| {
        let transaction = connexion.transaction().sql()?;
        let mut lus = lire_tous(&transaction, &projet_choisi)?;
        let donne = entree
            .get("id")
            .filter(|id| js::vrai(Some(id)))
            .and_then(Value::as_str)
            .map(str::to_string);
        let a = donne.as_ref().and_then(|id| {
            lus.membres
                .iter()
                .position(|membre| membre.get("id").and_then(Value::as_str) == Some(id))
        });
        if donne.is_some() && a.is_none() {
            return Err(Probleme::new(Code::DistributionMembreParti));
        }
        if a.is_none() && lus.membres.len() >= MEMBRES_MAX {
            return Err(Probleme::new(Code::DistributionTropDeMembres).avec("max", MEMBRES_MAX));
        }
        let mut donnee = entree.as_object().cloned().unwrap_or_default();
        let nouvel_id = uuid::Uuid::new_v4().to_string();
        match a {
            None => {
                donnee.remove("id");
            }
            Some(rang) => {
                let cree = lus.membres[rang].get("createdAt").cloned().unwrap_or(Value::Null);
                donnee.insert("createdAt".into(), cree);
            }
        }
        let id = if a.is_none() {
            Some(nouvel_id.as_str())
        } else {
            donne.as_deref()
        };
        let membre = verifier_membre(&Value::Object(donnee), &instants::maintenant(), id)?;
        let mots = |membre: &Map<String, Value>| -> Vec<String> {
            let mut mots = vec![
                membre
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string(),
            ];
            mots.extend(
                membre
                    .get("aliases")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .map(str::to_string),
            );
            mots
        };
        let mut pris: Vec<(String, String)> = Vec::new();
        for autre in &lus.membres {
            if autre.get("id") != membre.get("id") {
                let son_nom = autre
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                for mot in mots(autre) {
                    let replie = replie(&mot);
                    match pris.iter_mut().find(|(deja, _)| *deja == replie) {
                        Some(entree) => entree.1 = son_nom.clone(),
                        None => pris.push((replie, son_nom.clone())),
                    }
                }
            }
        }
        for mot in mots(&membre) {
            if let Some((_, qui)) = pris.iter().find(|(deja, _)| *deja == replie(&mot)) {
                let qui = if *qui == mot {
                    "un autre membre".to_string()
                } else {
                    format!("« {qui} »")
                };
                return Err(Probleme::new(Code::DistributionMotPris)
                    .avec("mot", mot)
                    .avec("qui", qui));
            }
        }
        match a {
            Some(rang) => lus.membres[rang] = membre.clone(),
            None => lus.membres.push(membre.clone()),
        }
        ecrire_tous(&transaction, &projet_choisi, &dans_l_ordre(&lus))?;
        transaction.commit().sql()?;
        Ok(Value::Object(membre))
    })
    .await
}

/// Les membres gardés : d'abord ceux qui se lisent, puis ceux qui ne se lisent plus (comme l'ancien fichier).
fn dans_l_ordre(lus: &Lus) -> Vec<Value> {
    let mut tous: Vec<Value> = lus.membres.iter().cloned().map(Value::Object).collect();
    tous.extend(lus.illisibles.iter().cloned());
    tous
}

/// Retire un membre : les prises de la bobine qui le contenaient ne le contiennent plus (leur texte reste).
pub async fn retirer(base: &Base, projet_choisi: &str, id: &Value) -> Result<Value, Probleme> {
    let projet_choisi = projet(projet_choisi)?.to_string();
    let id = id
        .as_str()
        .filter(|id| js::est_uuid(id))
        .ok_or_else(|| Probleme::new(Code::DistributionIdentifiantInvalide))?
        .to_string();
    base.faire(move |connexion| {
        let transaction = connexion.transaction().sql()?;
        let mut lus = lire_tous(&transaction, &projet_choisi)?;
        let avant = lus.membres.len();
        lus.membres
            .retain(|membre| membre.get("id").and_then(Value::as_str) != Some(id.as_str()));
        if lus.membres.len() == avant {
            return Err(Probleme::new(Code::DistributionMembreParti));
        }
        ecrire_tous(&transaction, &projet_choisi, &dans_l_ordre(&lus))?;
        effacement::pour_de_bon(&transaction)?;
        transaction.commit().sql()?;
        effacement::finir(connexion);
        Ok(json!({ "removed": id }))
    })
    .await
}

/// Un projet supprimé : sa Distribution rejoint celle de `vers` (« Sans projet »), comme ses bobines. Un membre
/// dont un mot nomme déjà un membre de `vers` y garde son nom suivi de « (2) », et perd ses autres mots qui y sont
/// pris. Tous, même au-delà de la limite (elle refuse seulement d'en ajouter un de plus), et ceux qui ne se lisent
/// plus avec eux.
pub async fn deplacer_projet(base: &Base, de: &str, vers: &str) -> Result<(), Probleme> {
    let de = projet(de)?.to_string();
    let vers = projet(vers)?.to_string();
    if de == vers {
        return Ok(());
    }
    base.faire(move |connexion| {
        let transaction = connexion.transaction().sql()?;
        let partants = lire_tous(&transaction, &de)?;
        if partants.membres.is_empty() && partants.illisibles.is_empty() {
            return Ok(());
        }
        let restants = lire_tous(&transaction, &vers)?;
        let mut pris: Vec<String> = restants
            .membres
            .iter()
            .flat_map(|membre| {
                let mut mots = vec![
                    membre
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string(),
                ];
                mots.extend(
                    membre
                        .get("aliases")
                        .and_then(Value::as_array)
                        .into_iter()
                        .flatten()
                        .filter_map(Value::as_str)
                        .map(str::to_string),
                );
                mots
            })
            .map(|mot| replie(&mot))
            .collect();
        let mut venus = Vec::new();
        for membre in &partants.membres {
            let nom_donne = membre.get("name").and_then(Value::as_str).unwrap_or_default();
            let mut nom = nom_donne.to_string();
            let mut n = 2;
            while pris.contains(&replie(&nom)) {
                let mut unites = 0;
                let court: String = nom_donne
                    .chars()
                    .take_while(|c| {
                        unites += c.len_utf16();
                        unites <= NOM_MAX - 5
                    })
                    .collect();
                nom = format!("{court} ({n})");
                n += 1;
            }
            let autres: Vec<String> = membre
                .get("aliases")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .filter(|mot| !pris.contains(&replie(mot)))
                .map(str::to_string)
                .collect();
            pris.push(replie(&nom));
            pris.extend(autres.iter().map(|mot| replie(mot)));
            let mut venu = membre.clone();
            venu.insert("name".into(), json!(nom));
            venu.insert("aliases".into(), json!(autres));
            venus.push(Value::Object(venu));
        }
        let mut tous = dans_l_ordre(&restants);
        // Ceux qui se lisent d'abord, puis ceux qui ne se lisent pas, d'ici puis de là-bas.
        let illisibles_ici = tous.split_off(restants.membres.len());
        tous.extend(venus);
        tous.extend(illisibles_ici);
        tous.extend(dans_l_ordre(&partants).split_off(partants.membres.len()));
        ecrire_tous(&transaction, &vers, &tous)?;
        transaction
            .execute("DELETE FROM distribution WHERE projet = ?1", params![de])
            .sql()?;
        transaction.commit().sql()
    })
    .await
}

#[cfg(test)]
mod essais;
