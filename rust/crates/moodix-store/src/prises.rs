//! Les prises (lib/gallery.mjs, lib/takes.mjs) : chaque création (« run ») et ses sorties à leur rang, numérotées
//! par projet (« PRISE n »). Ce qui ne change pas :
//! - le rang d'une sortie ne change jamais (les adresses des médias, les références et les bobines le nomment) ;
//!   une sortie retirée garde sa ligne ;
//! - un numéro est donné quand la prise est faite et ne change qu'avec le projet de sa conversation (il prend
//!   alors les suivants du projet qu'il rejoint) ; un numéro n'est jamais redonné : un compteur ne fait que monter ;
//! - une prise supprimée seule va à la corbeille des prises (30 jours), sous son numéro ; rendue, elle revient à
//!   sa place ; effacée pour de bon, son numéro seul est gardé (« supprimée définitivement ») ;
//! - les copies d'analyse pour le modèle ne vivent que le temps de la session, jamais écrites ;
//! - l'historique désactivé, les prises restent en mémoire (`Session`), jamais écrites.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::{Mutex, MutexGuard, PoisonError};

use base64::Engine as _;
use moodix_core::{Code, Probleme};
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde_json::{Map, Value, json};

use crate::Sql;
use crate::instants;
use crate::js::{self, est_uuid, longueur};
use crate::medias::{Source, dossier_de_sortie};
use crate::projets::INBOX;
use crate::texte::{self, motifs};

/// La conversation du Studio d'avant les conversations : ses prises sont « Sans projet ».
pub const STUDIO_ID: &str = "57ad1000-0000-4000-8000-000000000001";
/// Les sorties d'une création, au plus.
pub const SORTIES_MAX: usize = 64;
const IMAGE_MAX: usize = 5 * 1024 * 1024;

fn refus(code: Code) -> Probleme {
    Probleme::new(code)
}

/// Un identifiant de galerie (conversation, création, entrée de la corbeille).
pub fn verifier_id(valeur: Option<&Value>) -> Result<String, Probleme> {
    match valeur {
        Some(Value::String(id)) if est_uuid(id) => Ok(id.clone()),
        Some(_) | None => Err(refus(Code::GalerieIdInvalide)),
    }
}

/// Un rang de sortie (0 à 63), ou « Index de sortie invalide. ».
pub fn verifier_rang(valeur: Option<&Value>) -> Result<usize, Probleme> {
    valeur
        .and_then(Value::as_u64)
        .filter(|rang| *rang <= 63 && valeur.is_some_and(|valeur| valeur.is_u64()))
        .map(|rang| rang as usize)
        .ok_or_else(|| refus(Code::IndexSortieInvalide))
}

fn texte_galerie(valeur: Option<&Value>, max: usize, requis: bool) -> Result<String, Probleme> {
    match valeur {
        Some(Value::String(texte))
            if longueur(texte) <= max && (!requis || !texte.trim_matches(js::espace).is_empty()) =>
        {
            Ok(texte.clone())
        }
        Some(_) | None => Err(refus(Code::GalerieTexteInvalide)),
    }
}

/// Des métadonnées sans image en data URL, 20 niveaux au plus, `max` octets de JSON au plus (`metadata`).
fn metadonnees(valeur: &Value, max: usize) -> Result<Value, Probleme> {
    fn visiter(valeur: &Value, profondeur: usize) -> Result<(), Probleme> {
        if profondeur > 20 {
            return Err(refus(Code::GalerieMetadonneesProfondes));
        }
        match valeur {
            Value::String(texte) => {
                if texte.to_ascii_lowercase().contains("data:image/") {
                    return Err(refus(Code::GalerieImagesSeparees));
                }
                Ok(())
            }
            Value::Null | Value::Bool(_) | Value::Number(_) => Ok(()),
            Value::Array(liste) => liste.iter().try_for_each(|enfant| visiter(enfant, profondeur + 1)),
            Value::Object(objet) => objet.values().try_for_each(|enfant| visiter(enfant, profondeur + 1)),
        }
    }
    visiter(valeur, 0)?;
    if valeur.to_string().len() > max {
        return Err(refus(Code::GalerieMetadonneesLourdes));
    }
    Ok(valeur.clone())
}

/// La source d'une sortie, vérifiée (`source`).
fn source(valeur: Option<&Value>) -> Result<Value, Probleme> {
    let Some(valeur) = valeur.filter(|valeur| valeur.get("type").and_then(Value::as_str) == Some("output")) else {
        return Err(refus(Code::SourceSortieInvalide));
    };
    let segment = |texte: &str| {
        !texte.is_empty()
            && longueur(texte) <= 255
            && !texte
                .chars()
                .any(|c| matches!(c, '\\' | '/' | ':' | '%') || (c as u32) < 0x20 || c == '\u{7f}')
            && texte != "."
            && texte != ".."
            && !texte.ends_with(['.', ' '])
    };
    let nom = valeur.get("filename").and_then(Value::as_str);
    let dossier = valeur.get("subfolder").and_then(Value::as_str);
    match (nom, dossier) {
        (Some(nom), Some(dossier))
            if segment(nom) && longueur(dossier) <= 1000 && (dossier.is_empty() || dossier.split('/').all(segment)) =>
        {
            Ok(json!({ "filename": nom, "subfolder": dossier, "type": "output" }))
        }
        (Some(_) | None, Some(_) | None) => Err(refus(Code::CheminSortieInvalide)),
    }
}

/// Une image d'analyse en data URL (PNG ou JPEG, 5 Mo au plus, base64 exacte).
fn image_d_analyse(valeur: Option<&Value>) -> Result<String, Probleme> {
    let Some(texte) = valeur.and_then(Value::as_str) else {
        return Err(refus(Code::CopieAnalyseInvalide));
    };
    let (png, reste) = if let Some(reste) = texte.strip_prefix("data:image/png;base64,") {
        (true, reste)
    } else if let Some(reste) = texte.strip_prefix("data:image/jpeg;base64,") {
        (false, reste)
    } else {
        return Err(refus(Code::CopieAnalyseInvalide));
    };
    let forme = reste
        .trim_end_matches('=')
        .bytes()
        .all(|o| o.is_ascii_alphanumeric() || o == b'+' || o == b'/')
        && reste.len() - reste.trim_end_matches('=').len() <= 2
        && !reste.is_empty();
    if texte.len() > 4 * IMAGE_MAX.div_ceil(3) + 30 || !forme {
        return Err(refus(Code::CopieAnalyseInvalide));
    }
    let moteur = base64::engine::general_purpose::STANDARD;
    let octets = moteur
        .decode(reste)
        .map_err(|_| refus(Code::ContenuCopieAnalyseInvalide))?;
    let bon = if png {
        octets.starts_with(&[137, 80, 78, 71, 13, 10, 26, 10])
    } else {
        octets.starts_with(&[255, 216, 255])
    };
    if octets.len() > IMAGE_MAX || moteur.encode(&octets) != reste || !bon {
        return Err(refus(Code::ContenuCopieAnalyseInvalide));
    }
    Ok(texte.to_string())
}

fn images_video(valeur: &Value) -> Result<Value, Probleme> {
    let mut derniere = -1.0f64;
    let mut gardees = Vec::new();
    for image in valeur.as_array().into_iter().flatten() {
        let temps = image.get("time").and_then(Value::as_f64);
        let Some(temps) =
            temps.filter(|temps| temps.is_finite() && *temps >= 0.0 && *temps <= 86400.0 && *temps > derniere)
        else {
            return Err(refus(Code::HorodatageVideoInvalide));
        };
        derniere = temps;
        let url = image_d_analyse(image.get("url"))?;
        gardees.push(json!({ "time": image.get("time").cloned().unwrap_or(Value::Null), "url": url }));
    }
    Ok(Value::Array(gardees))
}

/// Où va une prise demandée dans la Bobine : `{id, plan, from}`, ou rien (`bobinePlace`).
pub fn place_en_bobine(valeur: Option<&Value>) -> Option<Value> {
    let objet = valeur?.as_object()?;
    let id = objet.get("id")?.as_str().filter(|id| est_uuid(id))?;
    let plan = objet.get("plan")?.as_str().filter(|plan| est_uuid(plan))?;
    let depuis = match objet.get("from") {
        None => Value::from(0),
        Some(Value::Number(nombre))
            if nombre
                .as_f64()
                .is_some_and(|n| n.is_finite() && (0.0..=86400.0).contains(&n)) =>
        {
            Value::Number(nombre.clone())
        }
        Some(_) => return None,
    };
    Some(json!({ "id": id, "plan": plan, "from": depuis }))
}

/// L'avis de l'utilisateur sur une prise.
pub const AVIS: [&str; 2] = ["like", "dislike"];

/// L'étoile et l'avis d'une sortie tels qu'ils sont gardés (`marksOf`).
fn marques(sortie: &Value, dans: &mut Map<String, Value>) {
    if sortie.get("favorite") == Some(&Value::Bool(true)) {
        dans.insert("favorite".into(), Value::Bool(true));
    }
    if let Some(avis) = sortie
        .get("opinion")
        .and_then(Value::as_str)
        .filter(|avis| AVIS.contains(avis))
    {
        dans.insert("opinion".into(), json!(avis));
    }
}

/// Les copies d'analyse d'une sortie, gardées pour la session seulement.
pub type Copies = Vec<Option<Map<String, Value>>>;

/// Une création vérifiée et remise dans sa forme (`record`), et ses copies d'analyse mises à part.
pub fn verifier(entree: &Value) -> Result<(Map<String, Value>, Copies), Probleme> {
    let Some(entree) = entree.as_object() else {
        return Err(refus(Code::GalerieEntreeInvalide));
    };
    let media = match entree.get("mediaType") {
        None => None,
        Some(Value::String(media)) if ["image", "video", "audio", "object"].contains(&media.as_str()) => Some(media),
        Some(_) => return Err(refus(Code::TypeMediaInvalide)),
    };
    let natif = match entree.get("provider") {
        None => false,
        Some(Value::String(fournisseur)) if fournisseur == "native" => true,
        Some(Value::String(fournisseur)) if fournisseur == "comfy" => false,
        Some(_) => return Err(refus(Code::FournisseurInvalide)),
    };
    let workflow = entree
        .get("workflowId")
        .and_then(Value::as_str)
        .filter(|id| motifs::workflow().is_match(id))
        .ok_or_else(|| refus(Code::WorkflowGalerieInvalide))?;
    let parametres = entree
        .get("parameters")
        .filter(|valeur| valeur.is_object())
        .ok_or_else(|| refus(Code::ParametresGalerieInvalides))?;
    let cree_le = entree
        .get("createdAt")
        .and_then(Value::as_str)
        .filter(|date| longueur(date) <= 40 && instants::ms(date).is_some())
        .ok_or_else(|| refus(Code::DateGalerieInvalide))?;
    let sorties = entree
        .get("outputs")
        .and_then(Value::as_array)
        .filter(|sorties| !sorties.is_empty() && sorties.len() <= SORTIES_MAX)
        .ok_or_else(|| refus(Code::SortiesGalerieInvalides))?;
    let mut forme = Map::new();
    if let Some(media) = media {
        forme.insert("mediaType".into(), json!(media));
    }
    forme.insert("id".into(), json!(verifier_id(entree.get("id"))?));
    forme.insert(
        "conversationId".into(),
        json!(verifier_id(entree.get("conversationId"))?),
    );
    forme.insert("workflowId".into(), json!(workflow));
    forme.insert(
        "workflowName".into(),
        json!(texte_galerie(entree.get("workflowName"), 200, true)?),
    );
    forme.insert(
        "prompt".into(),
        json!(texte_galerie(entree.get("prompt"), 200_000, true)?),
    );
    forme.insert(
        "parameters".into(),
        metadonnees(parametres, if natif { 64_000 } else { 20_000 })?,
    );
    if natif {
        forme.insert("provider".into(), json!("native"));
    } else {
        let adresse = entree
            .get("comfyUrl")
            .and_then(Value::as_str)
            .filter(|adresse| longueur(adresse) <= 2048)
            .ok_or_else(|| refus(Code::AdresseComfyInvalide))?;
        forme.insert("comfyUrl".into(), json!(adresse));
    }
    forme.insert("createdAt".into(), json!(cree_le));
    let mut copies: Copies = Vec::with_capacity(sorties.len());
    let mut gardees = Vec::with_capacity(sorties.len());
    for sortie in sorties {
        if sortie.get("removed") == Some(&Value::Bool(true)) {
            gardees.push(json!({ "removed": true }));
            copies.push(None);
            continue;
        }
        let mut garde = Map::new();
        let la_source = source(sortie.get("source"))?;
        if natif && !dossier_de_sortie(la_source["subfolder"].as_str().unwrap_or("/")) {
            return Err(refus(Code::CheminSortieInvalide));
        }
        garde.insert("source".into(), la_source);
        if let Some(prise) = sortie.get("take") {
            let prise = prise
                .as_u64()
                .filter(|prise| (1..=10_000_000).contains(prise) && sortie.get("take").is_some_and(Value::is_u64))
                .ok_or_else(|| refus(Code::NumeroPriseInvalide))?;
            garde.insert("take".into(), json!(prise));
        }
        marques(sortie, &mut garde);
        if sortie.get("width").is_some() || sortie.get("height").is_some() {
            let cote = |cle: &str| {
                sortie
                    .get(cle)
                    .and_then(Value::as_u64)
                    .filter(|cote| (1..=131_072).contains(cote))
                    .filter(|_| sortie.get(cle).is_some_and(Value::is_u64))
            };
            let (Some(largeur), Some(hauteur)) = (cote("width"), cote("height")) else {
                return Err(refus(Code::ResolutionInvalide));
            };
            garde.insert("width".into(), json!(largeur));
            garde.insert("height".into(), json!(hauteur));
        }
        let mut copie = Map::new();
        if sortie.get("analysisDataUrl").is_some() {
            copie.insert(
                "analysisDataUrl".into(),
                json!(image_d_analyse(sortie.get("analysisDataUrl"))?),
            );
        }
        if let Some(images) = sortie.get("analysisFrames") {
            let liste = images.as_array().filter(|liste| !liste.is_empty() && liste.len() <= 3);
            if media.map(String::as_str) != Some("video") || liste.is_none() {
                return Err(refus(Code::ImagesAnalyseVideoInvalides));
            }
            copie.insert("analysisFrames".into(), images_video(images)?);
        }
        copies.push(Some(copie).filter(|copie| !copie.is_empty()));
        gardees.push(Value::Object(garde));
    }
    forme.insert("outputs".into(), Value::Array(gardees));
    if let Some(analyse) = entree.get("analysis") {
        forme.insert("analysis".into(), metadonnees(analyse, 200_000)?);
    }
    if let Some(appel) = entree
        .get("callId")
        .and_then(Value::as_str)
        .filter(|appel| motifs::appel_galerie().is_match(appel))
    {
        forme.insert("callId".into(), json!(appel));
    }
    if let Some(place) = place_en_bobine(entree.get("bobine")) {
        forme.insert("bobine".into(), place);
    }
    Ok((forme, copies))
}

fn retiree(sortie: &Value) -> bool {
    sortie.get("removed") == Some(&Value::Bool(true))
}

/// Ce que la session garde : les créations jamais écrites (l'historique désactivé), les copies d'analyse pour le
/// modèle, et le projet que la page a nommé pour une conversation pas encore enregistrée.
#[derive(Default)]
pub struct Session {
    creations: Mutex<BTreeMap<(String, String), Map<String, Value>>>,
    copies: Mutex<HashMap<(String, String), Copies>>,
    projets_nommes: Mutex<HashMap<String, String>>,
}

fn tenir<T>(verrou: &Mutex<T>) -> MutexGuard<'_, T> {
    verrou.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Session {
    /// Le projet qu'une page a nommé pour une conversation qu'elle n'a pas encore enregistrée.
    pub fn nommer_projet(&self, conversation: &str, projet: &str) {
        tenir(&self.projets_nommes).insert(conversation.to_string(), projet.to_string());
    }

    fn projet_nomme(&self, conversation: &str) -> Option<String> {
        tenir(&self.projets_nommes).get(conversation).cloned()
    }

    pub fn creation(&self, conversation: &str, creation: &str) -> Option<Map<String, Value>> {
        tenir(&self.creations)
            .get(&(conversation.to_string(), creation.to_string()))
            .cloned()
    }

    /// Les créations de la session, d'une conversation ou de toutes.
    pub fn creations(&self, conversation: Option<&str>) -> Vec<Map<String, Value>> {
        tenir(&self.creations)
            .iter()
            .filter(|((de, _), _)| conversation.is_none_or(|voulue| de == voulue))
            .map(|(_, creation)| creation.clone())
            .collect()
    }

    /// Oublie ce que la session tient d'une conversation (supprimée).
    pub fn oublier_conversation(&self, conversation: &str) {
        tenir(&self.creations).retain(|(de, _), _| de != conversation);
        tenir(&self.copies).retain(|(de, _), _| de != conversation);
    }

    /// Oublie tout (l'historique supprimé).
    pub fn vider(&self) {
        tenir(&self.creations).clear();
        tenir(&self.copies).clear();
    }

    /// Une création avec ses copies d'analyse de la session (`#withAnalysis`), quand on demande les images.
    pub fn avec_copies(&self, creation: &Map<String, Value>, images: bool, rang: Option<usize>) -> Map<String, Value> {
        let mut avec = creation.clone();
        if !images {
            return avec;
        }
        let cle = (
            creation
                .get("conversationId")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string(),
            creation
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string(),
        );
        let copies = tenir(&self.copies);
        let Some(copies) = copies.get(&cle) else {
            return avec;
        };
        if let Some(Value::Array(sorties)) = avec.get_mut("outputs") {
            for (ici, sortie) in sorties.iter_mut().enumerate() {
                if retiree(sortie) || rang.is_some_and(|rang| rang != ici) {
                    continue;
                }
                if let (Some(Some(copie)), Some(sortie)) = (copies.get(ici), sortie.as_object_mut()) {
                    for cle in ["analysisDataUrl", "analysisFrames"] {
                        if let Some(valeur) = copie.get(cle) {
                            sortie.insert(cle.into(), valeur.clone());
                        }
                    }
                }
            }
        }
        avec
    }
}

/// Le projet où une prise d'une conversation prend son numéro : celui de la conversation enregistrée, sinon
/// celui que la page a nommé, sinon « Sans projet ».
pub fn projet_pour(connexion: &Connection, session: &Session, conversation: &str) -> Result<String, Probleme> {
    if conversation == STUDIO_ID {
        return Ok(INBOX.into());
    }
    if let Some(projet) = crate::conversations::projet_de(connexion, conversation)? {
        return Ok(projet);
    }
    Ok(session.projet_nomme(conversation).unwrap_or_else(|| INBOX.into()))
}

/// Les numéros de `nombre` nouvelles prises de `projet`, ceux qui suivent son compteur.
pub fn numeros_suivants(connexion: &Connection, projet: &str, nombre: usize) -> Result<Vec<i64>, Probleme> {
    if nombre == 0 {
        return Ok(Vec::new());
    }
    let premier = dernier_numero(connexion, projet)? + 1;
    let dernier = premier + nombre as i64 - 1;
    connexion
        .execute(
            "INSERT INTO compteurs_prises (projet, dernier) VALUES (?1, ?2)
             ON CONFLICT (projet) DO UPDATE SET dernier = excluded.dernier",
            params![projet, dernier],
        )
        .sql()?;
    Ok((premier..=dernier).collect())
}

/// Le dernier numéro donné dans un projet (0 avant le premier).
pub fn dernier_numero(connexion: &Connection, projet: &str) -> Result<i64, Probleme> {
    Ok(connexion
        .query_row(
            "SELECT dernier FROM compteurs_prises WHERE projet = ?1",
            params![projet],
            |ligne| ligne.get(0),
        )
        .optional()
        .sql()?
        .unwrap_or(0))
}

/// Les numéros des prises effacées pour de bon dans un projet : la page et le modèle disent « supprimée
/// définitivement », jamais « n'existe pas ».
pub fn numeros_effaces(connexion: &Connection, projet: &str) -> Result<Vec<i64>, Probleme> {
    let mut requete = connexion
        .prepare_cached("SELECT prise FROM prises_effacees WHERE projet = ?1 ORDER BY prise")
        .sql()?;
    let lignes = requete.query_map(params![projet], |ligne| ligne.get(0)).sql()?;
    lignes.collect::<rusqlite::Result<Vec<_>>>().sql()
}

fn noter_effaces(connexion: &Connection, projet: &str, numeros: &[i64]) -> Result<(), Probleme> {
    for numero in numeros.iter().filter(|numero| **numero > 0) {
        connexion
            .execute(
                "INSERT OR IGNORE INTO prises_effacees (projet, prise) VALUES (?1, ?2)",
                params![projet, numero],
            )
            .sql()?;
    }
    Ok(())
}

/// Les colonnes d'une création et de ses sorties, lues d'une traite.
const COLONNES: &str = "c.id, c.conversation, c.media, c.fournisseur, c.workflow_id, c.workflow_nom, c.prompt,
    c.parametres, c.cree_le, c.comfy_url, c.analyse, c.appel, c.bobine,
    s.rang, s.retiree, s.source_dossier, s.source_nom, s.prise, s.largeur, s.hauteur, s.favori, s.avis,
    s.corbeille_le, s.corbeille_lot, s.corbeille_projet";

/// Ce qu'une ligne de sortie dit, et sa corbeille.
struct LigneSortie {
    rang: usize,
    sortie: Value,
    /// Dans la corbeille des prises : `(depuis, lot, projet)`.
    corbeille: Option<(String, String, String)>,
}

/// Ce qu'une création lue tient : sa forme sans ses sorties, et chaque sortie.
struct Lue {
    tete: Map<String, Value>,
    queue: Map<String, Value>,
    sorties: Vec<LigneSortie>,
}

fn lire_ligne(ligne: &Row<'_>, lues: &mut Vec<Lue>) -> rusqlite::Result<()> {
    let id: String = ligne.get(0)?;
    let nouvelle = lues
        .last()
        .is_none_or(|derniere| derniere.tete.get("id").and_then(Value::as_str) != Some(id.as_str()));
    if nouvelle {
        let mut tete = Map::new();
        if let Some(media) = ligne.get::<_, Option<String>>(2)? {
            tete.insert("mediaType".into(), json!(media));
        }
        tete.insert("id".into(), json!(id));
        tete.insert("conversationId".into(), json!(ligne.get::<_, String>(1)?));
        tete.insert("workflowId".into(), json!(ligne.get::<_, String>(4)?));
        tete.insert("workflowName".into(), json!(ligne.get::<_, String>(5)?));
        tete.insert("prompt".into(), json!(ligne.get::<_, String>(6)?));
        let parametres: String = ligne.get(7)?;
        tete.insert(
            "parameters".into(),
            moodix_core::json::lire(parametres.as_bytes()).unwrap_or_else(|_| json!({})),
        );
        if ligne.get::<_, String>(3)? == "native" {
            tete.insert("provider".into(), json!("native"));
        } else {
            tete.insert(
                "comfyUrl".into(),
                json!(ligne.get::<_, Option<String>>(9)?.unwrap_or_default()),
            );
        }
        tete.insert("createdAt".into(), json!(ligne.get::<_, String>(8)?));
        let mut queue = Map::new();
        for (colonne, cle) in [(10, "analysis"), (12, "bobine")] {
            if let Some(texte) = ligne.get::<_, Option<String>>(colonne)?
                && let Ok(valeur) = moodix_core::json::lire(texte.as_bytes())
            {
                queue.insert(cle.into(), valeur);
            }
        }
        if let Some(appel) = ligne.get::<_, Option<String>>(11)? {
            queue.insert("callId".into(), json!(appel));
        }
        // L'ordre de l'ancien `record()` : analysis, callId, bobine.
        let mut ordonnee = Map::new();
        for cle in ["analysis", "callId", "bobine"] {
            if let Some(valeur) = queue.remove(cle) {
                ordonnee.insert(cle.into(), valeur);
            }
        }
        lues.push(Lue {
            tete,
            queue: ordonnee,
            sorties: Vec::new(),
        });
    }
    let Some(rang) = ligne.get::<_, Option<i64>>(13)? else {
        return Ok(());
    };
    let sortie = if ligne.get::<_, bool>(14)? {
        json!({ "removed": true })
    } else {
        let mut sortie = Map::new();
        sortie.insert(
            "source".into(),
            json!({
                "filename": ligne.get::<_, Option<String>>(16)?.unwrap_or_default(),
                "subfolder": ligne.get::<_, Option<String>>(15)?.unwrap_or_default(),
                "type": "output",
            }),
        );
        if let Some(prise) = ligne.get::<_, Option<i64>>(17)? {
            sortie.insert("take".into(), json!(prise));
        }
        if ligne.get::<_, bool>(20)? {
            sortie.insert("favorite".into(), json!(true));
        }
        if let Some(avis) = ligne.get::<_, Option<String>>(21)? {
            sortie.insert("opinion".into(), json!(avis));
        }
        if let (Some(largeur), Some(hauteur)) = (ligne.get::<_, Option<i64>>(18)?, ligne.get::<_, Option<i64>>(19)?) {
            sortie.insert("width".into(), json!(largeur));
            sortie.insert("height".into(), json!(hauteur));
        }
        Value::Object(sortie)
    };
    let corbeille = match (
        ligne.get::<_, Option<String>>(22)?,
        ligne.get::<_, Option<String>>(23)?,
        ligne.get::<_, Option<String>>(24)?,
    ) {
        (Some(le), Some(lot), projet) => Some((le, lot, projet.unwrap_or_else(|| INBOX.into()))),
        (_, _, _) => None,
    };
    if let Some(lue) = lues.last_mut() {
        lue.sorties.push(LigneSortie {
            rang: rang as usize,
            sortie,
            corbeille,
        });
    }
    Ok(())
}

/// Comment une création lue montre les sorties de la corbeille des prises.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Vue {
    /// Retirées : ce que les listes et les médias voient.
    Retirees,
    /// Rendues à leur place, dites `trashed` : ce que le modèle peut encore lire.
    Rendues,
}

impl Lue {
    fn creation(&self, vue: Vue) -> Map<String, Value> {
        let mut creation = self.tete.clone();
        let taille = self.sorties.iter().map(|ligne| ligne.rang + 1).max().unwrap_or(0);
        let mut sorties = vec![json!({ "removed": true }); taille];
        for ligne in &self.sorties {
            sorties[ligne.rang] = match (&ligne.corbeille, vue) {
                (None, Vue::Retirees | Vue::Rendues) => ligne.sortie.clone(),
                (Some(_), Vue::Retirees) => json!({ "removed": true }),
                (Some(_), Vue::Rendues) => {
                    let mut rendue = ligne.sortie.clone();
                    if let Some(objet) = rendue.as_object_mut() {
                        objet.insert("trashed".into(), json!(true));
                    }
                    rendue
                }
            };
        }
        creation.insert("outputs".into(), Value::Array(sorties));
        for (cle, valeur) in &self.queue {
            creation.insert(cle.clone(), valeur.clone());
        }
        creation
    }

    /// Si une sortie au moins est là (ni retirée ni à la corbeille) : sinon la création n'est plus montrée.
    fn vivante(&self) -> bool {
        self.sorties
            .iter()
            .any(|ligne| ligne.corbeille.is_none() && !retiree(&ligne.sortie))
    }

    fn a_la_corbeille(&self) -> bool {
        self.sorties.iter().any(|ligne| ligne.corbeille.is_some())
    }
}

fn lire_creations(
    connexion: &Connection,
    filtre: &str,
    valeurs: &[&dyn rusqlite::ToSql],
) -> Result<Vec<Lue>, Probleme> {
    let mut requete = connexion
        .prepare_cached(&format!(
            "SELECT {COLONNES} FROM creations c LEFT JOIN sorties s ON s.creation = c.id
             WHERE {filtre} ORDER BY c.id, s.rang"
        ))
        .sql()?;
    let mut lignes = requete.query(valeurs).sql()?;
    let mut lues = Vec::new();
    while let Some(ligne) = lignes.next().sql()? {
        lire_ligne(ligne, &mut lues).sql()?;
    }
    Ok(lues)
}

fn lire_une(connexion: &Connection, conversation: &str, creation: &str) -> Result<Option<Lue>, Probleme> {
    let mut lues = lire_creations(
        connexion,
        "c.id = ?1 AND c.conversation = ?2",
        &[&creation, &conversation],
    )?;
    Ok(lues.pop())
}

fn conversation_a_la_corbeille(connexion: &Connection, conversation: &str) -> Result<bool, Probleme> {
    connexion
        .query_row(
            "SELECT EXISTS (SELECT 1 FROM conversations WHERE id = ?1 AND corbeille_le IS NOT NULL)",
            params![conversation],
            |ligne| ligne.get(0),
        )
        .sql()
}

/// Une création telle que la base la tient, ses sorties à la corbeille retirées ; rien si elle n'est pas là (ou
/// plus montrée : aucune sortie vivante, ou sa conversation à la corbeille).
pub fn lire(
    connexion: &Connection,
    conversation: &str,
    creation: &str,
) -> Result<Option<Map<String, Value>>, Probleme> {
    if conversation_a_la_corbeille(connexion, conversation)? {
        return Ok(None);
    }
    Ok(lire_une(connexion, conversation, creation)?
        .filter(Lue::vivante)
        .map(|lue| lue.creation(Vue::Retirees)))
}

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
fn sorties_mut(creation: &mut Map<String, Value>) -> Option<&mut Vec<Value>> {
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
fn reordonner(creation: &Map<String, Value>) -> Map<String, Value> {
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

/// Une création (`Gallery.get`) : de la session, sinon de la base. `corbeille` : ses sorties de la corbeille des
/// prises rendues à leur place, dites `trashed` ; une création qui n'est nulle part est dite en mots.
pub fn obtenir(
    connexion: &Connection,
    session: &Session,
    conversation: &str,
    creation: &str,
    corbeille: bool,
) -> Result<Map<String, Value>, Probleme> {
    let conversation = verifier_id(Some(&json!(conversation)))?;
    let creation = verifier_id(Some(&json!(creation)))?;
    if let Some(gardee) = session.creation(&conversation, &creation) {
        return Ok(gardee);
    }
    let a_la_corbeille = conversation_a_la_corbeille(connexion, &conversation)?;
    let lue = if a_la_corbeille {
        None
    } else {
        lire_une(connexion, &conversation, &creation)?
    };
    match (lue, corbeille) {
        (Some(lue), false) if lue.vivante() => Ok(lue.creation(Vue::Retirees)),
        (Some(lue), true) if lue.vivante() || lue.a_la_corbeille() => Ok(lue.creation(Vue::Rendues)),
        (Some(_) | None, false) => Err(refus(Code::EntreeIntrouvable)),
        (Some(_) | None, true) if a_la_corbeille => Err(refus(Code::PriseDansCorbeilleConversation)),
        (Some(_) | None, true) => Err(refus(Code::PriseEffacee)),
    }
}

/// Les créations d'une conversation, la plus récente d'abord (`Gallery.list`).
pub fn liste(
    connexion: &Connection,
    session: &Session,
    conversation: &str,
    images: bool,
    corbeille: bool,
) -> Result<Vec<Map<String, Value>>, Probleme> {
    let conversation = verifier_id(Some(&json!(conversation)))?;
    let mut creations: BTreeMap<String, Map<String, Value>> = BTreeMap::new();
    if !conversation_a_la_corbeille(connexion, &conversation)? {
        for lue in lire_creations(connexion, "c.conversation = ?1", &[&conversation])? {
            let montree = if corbeille {
                lue.vivante() || lue.a_la_corbeille()
            } else {
                lue.vivante()
            };
            if montree {
                let vue = if corbeille { Vue::Rendues } else { Vue::Retirees };
                let creation = lue.creation(vue);
                creations.insert(creation["id"].as_str().unwrap_or_default().to_string(), creation);
            }
        }
    }
    for gardee in session.creations(Some(&conversation)) {
        creations.insert(gardee["id"].as_str().unwrap_or_default().to_string(), gardee);
    }
    let mut liste: Vec<Map<String, Value>> = creations
        .into_values()
        .map(|creation| session.avec_copies(&creation, images, None))
        .collect();
    trier(&mut liste);
    Ok(liste)
}

/// La plus récente d'abord ; à date égale, l'ordre d'avant (celui des identifiants) reste.
pub fn trier(liste: &mut [Map<String, Value>]) {
    liste.sort_by(|a, b| {
        let date = |creation: &Map<String, Value>| {
            creation
                .get("createdAt")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string()
        };
        date(b).cmp(&date(a))
    });
}

/// Les créations de plusieurs conversations (`Gallery.lists`) : pour chacune, sa liste, la plus récente d'abord.
/// `toutes` : en plus, chaque conversation qui tient des créations (de la base, puis de la session).
pub struct Listes {
    pub listes: HashMap<String, Vec<Map<String, Value>>>,
    pub conversations: Vec<String>,
}

pub fn listes(
    connexion: &Connection,
    session: &Session,
    ids: &[String],
    images: bool,
    toutes: bool,
) -> Result<Listes, Probleme> {
    let voulues: HashSet<&str> = ids.iter().map(String::as_str).filter(|id| est_uuid(id)).collect();
    let mut listes: HashMap<String, Vec<Map<String, Value>>> = HashMap::new();
    const HORS_CORBEILLE: &str = "c.conversation NOT IN (SELECT id FROM conversations WHERE corbeille_le IS NOT NULL)";
    let lues = if toutes {
        lire_creations(connexion, HORS_CORBEILLE, &[])?
    } else {
        // Une seule lecture pour toutes : une par conversation, l'ouverture attendait quand il y en a beaucoup.
        let filtre = format!("c.conversation IN (SELECT value FROM json_each(?1)) AND {HORS_CORBEILLE}");
        lire_creations(connexion, &filtre, &[&json!(voulues).to_string()])?
    };
    let mut nommees: Vec<String> = Vec::new();
    for lue in lues {
        let conversation = lue.tete["conversationId"].as_str().unwrap_or_default().to_string();
        if toutes && !listes.contains_key(&conversation) {
            nommees.push(conversation.clone());
        }
        let liste = listes.entry(conversation).or_default();
        if lue.vivante() {
            liste.push(lue.creation(Vue::Retirees));
        }
    }
    nommees.sort();
    for gardee in session.creations(None) {
        let conversation = gardee["conversationId"].as_str().unwrap_or_default().to_string();
        if !toutes && !voulues.contains(conversation.as_str()) {
            continue;
        }
        if toutes && !nommees.contains(&conversation) {
            nommees.push(conversation.clone());
        }
        let liste = listes.entry(conversation).or_default();
        liste.retain(|creation| creation.get("id") != gardee.get("id"));
        liste.push(gardee);
    }
    for id in &voulues {
        listes.entry((*id).to_string()).or_default();
    }
    for liste in listes.values_mut() {
        // Les copies de la session seulement quand on les demande et qu'il y en a : 10 000 fiches ne se recopient pas.
        if images && !tenir(&session.copies).is_empty() {
            for creation in liste.iter_mut() {
                *creation = session.avec_copies(creation, images, None);
            }
        }
        trier(liste);
    }
    Ok(Listes {
        listes,
        conversations: if toutes { nommees } else { Vec::new() },
    })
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

/// Les numéros des prises d'une création donnés de nouveau, un par sortie (`setTakes`).
pub fn donner_numeros(
    connexion: &Connection,
    session: &Session,
    conversation: &str,
    creation: &str,
    numeros: &[Option<i64>],
) -> Result<(), Probleme> {
    if let Some(mut gardee) = session.creation(conversation, creation) {
        for (sortie, numero) in sorties_mut(&mut gardee).into_iter().flatten().zip(numeros) {
            if let (Some(numero), false) = (numero, retiree(sortie))
                && let Some(objet) = sortie.as_object_mut()
            {
                objet.insert("take".into(), json!(numero));
            }
        }
        let gardee = reordonner(&gardee);
        tenir(&session.creations).insert((conversation.to_string(), creation.to_string()), gardee);
    }
    for (rang, numero) in numeros.iter().enumerate() {
        if let Some(numero) = numero {
            connexion
                .execute(
                    "UPDATE sorties SET prise = ?1 WHERE creation = ?2 AND rang = ?3 AND retiree = 0
                        AND corbeille_lot IS NULL",
                    params![numero, creation, rang as i64],
                )
                .sql()?;
        }
    }
    Ok(())
}

/// Les conversations qui changent de projet : leurs prises prennent les numéros qui suivent dans celui-ci, dans
/// l'ordre de leur création. Combien.
pub fn renumeroter(
    connexion: &Connection,
    session: &Session,
    conversations: &[String],
    projet: &str,
) -> Result<usize, Probleme> {
    let mut creations = Vec::new();
    for conversation in conversations {
        creations.extend(liste(connexion, session, conversation, false, false)?);
    }
    creations.sort_by(|a, b| {
        let cle = |creation: &Map<String, Value>| {
            (
                creation
                    .get("createdAt")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                creation.get("id").and_then(Value::as_str).unwrap_or("").to_string(),
            )
        };
        cle(a).cmp(&cle(b))
    });
    let nombre: usize = creations
        .iter()
        .map(|creation| {
            creation["outputs"]
                .as_array()
                .map_or(0, |sorties| sorties.iter().filter(|s| !retiree(s)).count())
        })
        .sum();
    if nombre == 0 {
        return Ok(0);
    }
    let mut numeros = numeros_suivants(connexion, projet, nombre)?.into_iter();
    for creation in &creations {
        let donnes: Vec<Option<i64>> = creation["outputs"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|sortie| if retiree(sortie) { None } else { numeros.next() })
            .collect();
        donner_numeros(
            connexion,
            session,
            creation["conversationId"].as_str().unwrap_or_default(),
            creation["id"].as_str().unwrap_or_default(),
            &donnes,
        )?;
    }
    Ok(nombre)
}

/// Une sortie retirée de la session (l'historique désactivé), ou la création entière.
pub fn retirer_de_la_session(session: &Session, conversation: &str, creation: &str, rang: Option<usize>) {
    let cle = (conversation.to_string(), creation.to_string());
    let mut creations = tenir(&session.creations);
    let entiere = match (rang, creations.get_mut(&cle)) {
        (Some(rang), Some(gardee)) => {
            let Some(sorties) = sorties_mut(gardee) else {
                return;
            };
            let autres = sorties
                .iter()
                .enumerate()
                .any(|(ici, sortie)| ici != rang && !retiree(sortie));
            if autres && let Some(sortie) = sorties.get_mut(rang) {
                *sortie = json!({ "removed": true });
            }
            !autres
        }
        (None, _) | (Some(_), None) => true,
    };
    if entiere {
        creations.remove(&cle);
        tenir(&session.copies).remove(&cle);
    } else if let (Some(rang), Some(copies)) = (rang, tenir(&session.copies).get_mut(&cle))
        && let Some(copie) = copies.get_mut(rang)
    {
        *copie = None;
    }
}

/// Une prise de la corbeille des prises : un lot (une suppression), ses sorties, et ce que sa création disait.
pub fn entree_de_corbeille(
    lot: &str,
    conversation: &str,
    creation: &str,
    rangs: &[usize],
    projet: &str,
    le: &str,
    fiche: Map<String, Value>,
) -> Value {
    json!({
        "id": lot,
        "conversationId": conversation,
        "runId": creation,
        "indices": rangs,
        "project": projet,
        "deletedAt": le,
        "record": fiche,
    })
}

/// Les entrées de la corbeille des prises lues dans une création.
fn entrees_de(lue: &Lue) -> Vec<Value> {
    let mut lots: BTreeMap<String, (String, String, Vec<usize>)> = BTreeMap::new();
    for ligne in &lue.sorties {
        if let Some((le, lot, projet)) = &ligne.corbeille {
            lots.entry(lot.clone())
                .or_insert_with(|| (le.clone(), projet.clone(), Vec::new()))
                .2
                .push(ligne.rang);
        }
    }
    let base = lue.creation(Vue::Rendues);
    lots.into_iter()
        .map(|(lot, (le, projet, rangs))| {
            let mut fiche = base.clone();
            if let Some(Value::Array(sorties)) = fiche.get_mut("outputs") {
                for (rang, sortie) in sorties.iter_mut().enumerate() {
                    if rangs.contains(&rang) {
                        if let Some(objet) = sortie.as_object_mut() {
                            objet.remove("trashed");
                        }
                    } else {
                        *sortie = json!({ "removed": true });
                    }
                }
            }
            entree_de_corbeille(
                &lot,
                lue.tete["conversationId"].as_str().unwrap_or_default(),
                lue.tete["id"].as_str().unwrap_or_default(),
                &rangs,
                &projet,
                &le,
                fiche,
            )
        })
        .collect()
}

/// Une prise, ou la création entière, à la corbeille des prises (`trashTake`). Rien quand la création n'est pas
/// dans la base (l'historique désactivé) : le retrait de la session revient à l'appelant.
pub fn mettre_a_la_corbeille(
    connexion: &Connection,
    conversation: &str,
    creation: &str,
    rang: Option<usize>,
    projet: &str,
) -> Result<Option<Value>, Probleme> {
    let Some(lue) = lire_une(connexion, conversation, creation)?.filter(|lue| lue.vivante()) else {
        return Ok(None);
    };
    if conversation_a_la_corbeille(connexion, conversation)? {
        return Ok(None);
    }
    let vivantes: Vec<usize> = lue
        .sorties
        .iter()
        .filter(|ligne| ligne.corbeille.is_none() && !retiree(&ligne.sortie))
        .map(|ligne| ligne.rang)
        .collect();
    let rangs = match rang {
        Some(rang) if vivantes.contains(&rang) => vec![rang],
        Some(_) => return Err(refus(Code::SortieIntrouvable)),
        None => vivantes,
    };
    if rangs.is_empty() {
        return Ok(None);
    }
    let lot = uuid::Uuid::new_v4().to_string();
    let le = instants::maintenant();
    let projet: String = texte::debut(projet, 80).to_string();
    for rang in &rangs {
        connexion
            .execute(
                "UPDATE sorties SET corbeille_le = ?1, corbeille_lot = ?2, corbeille_projet = ?3
                 WHERE creation = ?4 AND rang = ?5",
                params![le, lot, projet, creation, *rang as i64],
            )
            .sql()?;
    }
    let lue = lire_une(connexion, conversation, creation)?.ok_or_else(|| refus(Code::EntreeIntrouvable))?;
    Ok(entrees_de(&lue)
        .into_iter()
        .find(|entree| entree["id"].as_str() == Some(lot.as_str())))
}

/// Les prises de la corbeille des prises (des conversations `ids`, ou de toutes), la plus récemment supprimée
/// d'abord. Celles d'une conversation à la corbeille n'y sont pas : elles sont dans la sienne.
pub fn corbeille(connexion: &Connection, ids: Option<&[String]>) -> Result<Vec<Value>, Probleme> {
    let filtre = "c.id IN (SELECT creation FROM sorties WHERE corbeille_lot IS NOT NULL)
        AND c.conversation NOT IN (SELECT id FROM conversations WHERE corbeille_le IS NOT NULL)";
    let mut entrees: Vec<Value> = lire_creations(connexion, filtre, &[])?
        .iter()
        .filter(|lue| {
            ids.is_none_or(|ids| {
                ids.iter()
                    .any(|id| lue.tete["conversationId"].as_str() == Some(id.as_str()))
            })
        })
        .flat_map(entrees_de)
        .collect();
    entrees.sort_by(|a, b| {
        let cle = |entree: &Value| {
            (
                entree["deletedAt"].as_str().unwrap_or("").to_string(),
                entree["id"].as_str().unwrap_or("").to_string(),
            )
        };
        let (date_a, id_a) = cle(a);
        let (date_b, id_b) = cle(b);
        date_b.cmp(&date_a).then(id_a.cmp(&id_b))
    });
    Ok(entrees)
}

/// Une prise de la corbeille des prises, ou « Cette prise n'est plus dans la corbeille. ».
pub fn entree(connexion: &Connection, conversation: Option<&Value>, lot: Option<&Value>) -> Result<Value, Probleme> {
    let conversation = verifier_id(conversation)?;
    let lot = verifier_id(lot)?;
    if conversation_a_la_corbeille(connexion, &conversation)? {
        return Err(refus(Code::PrisePlusDansCorbeille));
    }
    let filtre = "c.conversation = ?1 AND c.id IN (SELECT creation FROM sorties WHERE corbeille_lot = ?2)";
    lire_creations(connexion, filtre, &[&conversation, &lot])?
        .iter()
        .flat_map(entrees_de)
        .find(|entree| entree["id"].as_str() == Some(lot.as_str()))
        .ok_or_else(|| refus(Code::PrisePlusDansCorbeille))
}

/// Une prise de la corbeille rendue à sa création, là où elle était (`restoreTake`). `numeros` : ses nouveaux
/// numéros, un par sortie rendue, quand sa conversation a changé de projet entre-temps. La création maintenant.
pub fn rendre(
    connexion: &Connection,
    conversation: &str,
    lot: &str,
    numeros: Option<&[i64]>,
) -> Result<Map<String, Value>, Probleme> {
    let entree = entree(connexion, Some(&json!(conversation)), Some(&json!(lot)))?;
    let creation = entree["runId"].as_str().unwrap_or_default().to_string();
    let rangs: Vec<i64> = entree["indices"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_i64)
        .collect();
    for (ici, rang) in rangs.iter().enumerate() {
        let numero = numeros.and_then(|numeros| numeros.get(ici)).copied();
        connexion
            .execute(
                "UPDATE sorties SET corbeille_le = NULL, corbeille_lot = NULL, corbeille_projet = NULL,
                    prise = COALESCE(?1, prise)
                 WHERE creation = ?2 AND rang = ?3 AND corbeille_lot = ?4",
                params![numero, creation, rang, lot],
            )
            .sql()?;
    }
    lire(connexion, conversation, &creation)?.ok_or_else(|| refus(Code::EntreeIntrouvable))
}

/// Une sortie partie pour de bon : son numéro, son fichier, et si son fichier est un fichier du moteur.
#[derive(Debug, Clone)]
pub struct Partie {
    pub creation: String,
    pub rang: usize,
    pub prise: Option<i64>,
    pub source: Option<Source>,
    pub native: bool,
}

/// Les sorties d'une création pas encore retirées (vivantes ou à la corbeille), à effacer avec elle.
fn parties_de(lue: &Lue, rangs: Option<&[usize]>) -> Vec<Partie> {
    let native = lue.tete.get("provider").and_then(Value::as_str) == Some("native");
    lue.sorties
        .iter()
        .filter(|ligne| !retiree(&ligne.sortie) && rangs.is_none_or(|rangs| rangs.contains(&ligne.rang)))
        .map(|ligne| Partie {
            creation: lue.tete["id"].as_str().unwrap_or_default().to_string(),
            rang: ligne.rang,
            prise: ligne.sortie.get("take").and_then(Value::as_i64),
            source: ligne.sortie.get("source").and_then(Source::depuis),
            native,
        })
        .collect()
}

/// Une prise de la corbeille effacée pour de bon (`dropTake`), dans `connexion` (une transaction) : ses sorties
/// retirées (leur rang n'est jamais redonné), son numéro gardé seul. Ce qui est parti, ou rien.
pub fn effacer_entree(
    connexion: &Connection,
    conversation: &str,
    lot: &str,
) -> Result<Option<(String, Vec<Partie>)>, Probleme> {
    let entree = match entree(connexion, Some(&json!(conversation)), Some(&json!(lot))) {
        Ok(entree) => entree,
        Err(probleme) if probleme.code == Code::PrisePlusDansCorbeille => return Ok(None),
        Err(probleme) => return Err(probleme),
    };
    let creation = entree["runId"].as_str().unwrap_or_default().to_string();
    let projet = entree["project"].as_str().unwrap_or(INBOX).to_string();
    let rangs: Vec<usize> = entree["indices"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_u64)
        .map(|rang| rang as usize)
        .collect();
    let lue = lire_une(connexion, conversation, &creation)?.ok_or_else(|| refus(Code::PrisePlusDansCorbeille))?;
    let parties = parties_de(&lue, Some(&rangs));
    retirer_parties(connexion, &creation, &rangs)?;
    noter_effaces(
        connexion,
        &projet,
        &parties.iter().filter_map(|partie| partie.prise).collect::<Vec<_>>(),
    )?;
    Ok(Some((projet, parties)))
}

fn retirer_parties(connexion: &Connection, creation: &str, rangs: &[usize]) -> Result<(), Probleme> {
    for rang in rangs {
        connexion
            .execute(
                "UPDATE sorties SET retiree = 1, source_dossier = NULL, source_nom = NULL, prise = NULL, largeur = NULL,
                    hauteur = NULL, favori = 0, avis = NULL, corbeille_le = NULL, corbeille_lot = NULL,
                    corbeille_projet = NULL
                 WHERE creation = ?1 AND rang = ?2",
                params![creation, *rang as i64],
            )
            .sql()?;
    }
    // Une création dont plus aucune sortie n'est là ni à la corbeille n'a plus rien à garder.
    connexion
        .execute(
            "DELETE FROM creations WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM sorties WHERE creation = ?1 AND retiree = 0)",
            params![creation],
        )
        .sql()?;
    Ok(())
}

/// Les prises d'une conversation effacée pour de bon, dans `connexion` (une transaction) : toutes ses créations
/// partent, leurs numéros gardés seuls dans `projet`. Ce qui est parti.
pub fn effacer_conversation(connexion: &Connection, conversation: &str, projet: &str) -> Result<Vec<Partie>, Probleme> {
    let lues = lire_creations(connexion, "c.conversation = ?1", &[&conversation])?;
    let parties: Vec<Partie> = lues.iter().flat_map(|lue| parties_de(lue, None)).collect();
    connexion
        .execute("DELETE FROM creations WHERE conversation = ?1", params![conversation])
        .sql()?;
    noter_effaces(
        connexion,
        projet,
        &parties.iter().filter_map(|partie| partie.prise).collect::<Vec<_>>(),
    )?;
    Ok(parties)
}

/// Chaque fichier que nomme encore une prise (vivante, à la corbeille, d'une conversation à la corbeille, ou de
/// la session) : ce qu'un effacement ne touche jamais (`citedSources`).
pub fn sources_citees(connexion: &Connection, session: &Session) -> Result<HashSet<String>, Probleme> {
    let mut cles = HashSet::new();
    let mut requete = connexion
        .prepare("SELECT source_dossier, source_nom FROM sorties WHERE retiree = 0 AND source_nom IS NOT NULL")
        .sql()?;
    let lignes = requete
        .query_map([], |ligne| {
            Ok(Source {
                dossier: ligne.get::<_, Option<String>>(0)?.unwrap_or_default(),
                nom: ligne.get(1)?,
            })
        })
        .sql()?;
    for source in lignes {
        cles.insert(source.sql()?.cle());
    }
    for creation in session.creations(None) {
        for sortie in creation.get("outputs").and_then(Value::as_array).into_iter().flatten() {
            if let Some(source) = sortie
                .get("source")
                .and_then(Source::depuis)
                .filter(|_| !retiree(sortie))
            {
                cles.insert(source.cle());
            }
        }
    }
    Ok(cles)
}

/// Les numéros à donner, création par création (une valeur par sortie, rien pour une sortie retirée).
pub type Numeros = Vec<(String, Vec<Option<i64>>)>;

/// Les numéros des créations d'avant les numéros, dans leur ordre de création : chaque sortie garde son numéro,
/// celles sans numéro prennent ceux qui suivent `dernier` (`numbered`). Les numéros à écrire, et le compteur.
pub fn numerotees(creations: &[Map<String, Value>], dernier: i64) -> (Numeros, i64) {
    let mut compteur = creations
        .iter()
        .flat_map(|creation| creation["outputs"].as_array().into_iter().flatten())
        .filter_map(|sortie| sortie.get("take").and_then(Value::as_i64))
        .fold(dernier.max(0), i64::max);
    let mut ordre: Vec<&Map<String, Value>> = creations.iter().collect();
    ordre.sort_by(|a, b| {
        let cle = |creation: &Map<String, Value>| {
            (
                creation
                    .get("createdAt")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                creation.get("id").and_then(Value::as_str).unwrap_or("").to_string(),
            )
        };
        cle(a).cmp(&cle(b))
    });
    let mut changees = Vec::new();
    for creation in ordre {
        let sorties = creation["outputs"].as_array().cloned().unwrap_or_default();
        if sorties
            .iter()
            .all(|sortie| retiree(sortie) || sortie.get("take").is_some_and(Value::is_i64))
        {
            continue;
        }
        let numeros = sorties
            .iter()
            .map(|sortie| {
                if retiree(sortie) {
                    None
                } else {
                    Some(sortie.get("take").and_then(Value::as_i64).unwrap_or_else(|| {
                        compteur += 1;
                        compteur
                    }))
                }
            })
            .collect();
        changees.push((creation["id"].as_str().unwrap_or_default().to_string(), numeros));
    }
    (changees, compteur)
}

#[cfg(test)]
mod essais;
