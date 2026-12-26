//! Les conversations (lib/history.mjs) : enregistrées en une transaction, leurs messages dans leur forme exacte,
//! leurs pièces jointes en fichiers à côté (`history/<id>/`). Ce qui ne change pas :
//! - la révision : une page enregistre sur celle qu'elle a lue ; un autre onglet a écrit depuis : 409 `stale`. Sans elle, un
//!   enregistrement ne retire aucun message : il ne les a pas lus ;
//! - un message modifié, une réponse refaite n'ont jamais existé : rien n'en reste (`partis`) ;
//! - une conversation supprimée va à la corbeille 30 jours, ses prises avec elle ; rendue, elle revient entière ;
//!   effacée pour de bon, il ne reste d'elle que « effacée » dans le journal.
//!
//! Ce qui disparaît avec la base : la copie `.prev`, la réparation d'un fichier abîmé (la reprise la fait une fois),
//! les copies laissées par Windows, les files d'écriture.

use std::collections::BTreeSet;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use axolithe_core::{Code, Drapeaux, Probleme};
use base64::Engine as _;
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

use crate::journal::noter;
use crate::js::{est_uuid, longueur};
use crate::messages::normaliser;
use crate::recherche::citations;
use crate::texte::{self, debut, motifs, separer_videos};
use crate::{Sql, effacement, entree, instants, journal, js, projets, souvenirs};

mod partis;

/// Une pièce jointe telle que l'utilisateur l'a donnée, au plus.
pub const ORIGINAL_MAX: usize = 64 * 1024 * 1024;
/// Une conversation enregistrée, au plus (avec ses retraits et ses métadonnées, comme l'ancien fichier).
const ENREGISTREMENT_MAX: usize = 32 * 1024 * 1024;
/// Les jours qu'une conversation attend dans la corbeille.
pub const JOURS_CORBEILLE: i64 = 30;
pub const CORBEILLE_MS: i64 = 30 * 24 * 60 * 60 * 1000;

/// Pourquoi une conversation quitte l'historique : l'utilisateur, ou la page d'elle-même (vérifié sur la base).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Raison {
    Utilisateur,
    Tout,
    Elaguee,
    StudioVide,
    RepriseVide,
}

impl Raison {
    pub fn nom(self) -> &'static str {
        match self {
            Raison::Utilisateur => "user",
            Raison::Tout => "user-all",
            Raison::Elaguee => "prune",
            Raison::StudioVide => "studio-empty",
            Raison::RepriseVide => "recovery-empty",
        }
    }

    pub fn lire(texte: &str) -> Option<Raison> {
        [
            Raison::Utilisateur,
            Raison::Tout,
            Raison::Elaguee,
            Raison::StudioVide,
            Raison::RepriseVide,
        ]
        .into_iter()
        .find(|raison| raison.nom() == texte)
    }

    /// Une raison que la page donne d'elle-même : la conversation part seulement si elle n'a rien à elle.
    pub fn automatique(self) -> bool {
        match self {
            Raison::StudioVide | Raison::RepriseVide => true,
            Raison::Utilisateur | Raison::Tout | Raison::Elaguee => false,
        }
    }
}

/// Un identifiant de conversation, ou « Identifiant de conversation invalide. ».
pub fn verifier_id(valeur: Option<&Value>) -> Result<String, Probleme> {
    match valeur {
        Some(Value::String(id)) if est_uuid(id) => Ok(id.clone()),
        Some(_) | None => Err(Probleme::new(Code::ConversationIdInvalide)),
    }
}

/// Les consignes d'une conversation ou globales : 16 000 caractères au plus, jamais de caractère nul.
pub fn consignes(valeur: Option<&Value>) -> Result<String, Probleme> {
    match valeur {
        None => Ok(String::new()),
        Some(Value::String(texte)) if longueur(texte) <= 16_000 && !texte.contains('\0') => Ok(texte.clone()),
        Some(_) => Err(Probleme::new(Code::ConsignesTropLongues)),
    }
}

/// La forme d'une image jointe d'après son nom : son empreinte et son type, ou rien.
fn nom_de_piece(nom: &str) -> Option<(&str, &str, bool)> {
    if let Some(trouve) = motifs::original().captures(nom) {
        return Some((trouve.get(1)?.as_str(), trouve.get(2)?.as_str(), true));
    }
    let trouve = motifs::image_ancienne().captures(nom)?;
    Some((trouve.get(1)?.as_str(), trouve.get(2)?.as_str(), false))
}

pub fn mime_de(extension: &str) -> &'static str {
    match extension {
        "png" => "image/png",
        "webp" => "image/webp",
        _ => "image/jpeg",
    }
}

/// Le type d'une image donnée, d'après ses premiers octets.
fn type_d_original(octets: &[u8]) -> Option<&'static str> {
    if octets.starts_with(&[137, 80, 78, 71, 13, 10, 26, 10]) {
        return Some("png");
    }
    if octets.starts_with(&[255, 216, 255]) {
        return Some("jpg");
    }
    if octets.len() >= 12 && &octets[..4] == b"RIFF" && &octets[8..12] == b"WEBP" {
        return Some("webp");
    }
    None
}

/// Le dossier des fichiers d'une conversation.
pub fn dossier(historique: &Path, id: &str) -> PathBuf {
    historique.join(id)
}

/// Dans ce dossier, celui des résultats d'outils trop longs pour le modèle, gardés entiers.
const RESULTATS: &str = "resultats";

/// Le dossier des résultats entiers de `conversation` ; rien si ce n'est pas un identifiant.
pub fn resultats(historique: &Path, conversation: &str) -> Option<PathBuf> {
    est_uuid(conversation).then(|| dossier(historique, conversation).join(RESULTATS))
}

/// Un fichier ordinaire, jamais un lien, au plus `max` octets.
fn fichier_ordinaire(chemin: &Path, max: usize) -> io::Result<bool> {
    let info = fs::symlink_metadata(chemin)?;
    Ok(info.is_file() && !info.file_type().is_symlink() && info.len() <= max as u64)
}

/// Ce que la liste dit d'une conversation (`summary`), d'après sa ligne.
const COLONNES_RESUME: &str =
    "id, titre_montre, cree_le, modifie_le, incomplete, projet, premier, apercu, revision, echec";

fn resume(ligne: &Row<'_>) -> rusqlite::Result<Value> {
    let apercu: Option<String> = ligne.get(7)?;
    let apercu = apercu
        .and_then(|texte| axolithe_core::json::lire(texte.as_bytes()).ok())
        .unwrap_or(Value::Null);
    Ok(json!({
        "id": ligne.get::<_, String>(0)?,
        "title": ligne.get::<_, String>(1)?,
        "createdAt": ligne.get::<_, String>(2)?,
        "updatedAt": ligne.get::<_, String>(3)?,
        "incomplete": ligne.get::<_, bool>(4)?,
        "projectId": ligne.get::<_, String>(5)?,
        "firstPrompt": ligne.get::<_, String>(6)?,
        "preview": apercu,
        "revision": ligne.get::<_, i64>(8)?,
        "echec": ligne.get::<_, Option<String>>(9)?,
    }))
}

/// Les conversations de l'historique, la plus récemment créée d'abord.
pub fn liste(connexion: &Connection) -> Result<Vec<Value>, Probleme> {
    let mut requete = connexion
        .prepare_cached(&format!(
            "SELECT {COLONNES_RESUME} FROM conversations WHERE corbeille_le IS NULL AND parent IS NULL ORDER BY cree_le DESC, id ASC"
        ))
        .sql()?;
    let lignes = requete.query_map([], resume).sql()?;
    lignes.collect::<rusqlite::Result<Vec<_>>>().sql()
}

/// Le résumé d'une conversation de l'historique (hors corbeille).
pub fn resume_de(connexion: &Connection, id: &str) -> Result<Option<Value>, Probleme> {
    connexion
        .query_row(
            &format!("SELECT {COLONNES_RESUME} FROM conversations WHERE id = ?1 AND corbeille_le IS NULL"),
            params![id],
            resume,
        )
        .optional()
        .sql()
}

/// Les sources de la couverture d'une conversation, la plus récente d'abord (`previewSources`).
pub fn sources_apercu(messages: &[Value]) -> Vec<Value> {
    let mut sources = Vec::new();
    for message in messages.iter().rev() {
        let role = message.get("role").and_then(Value::as_str);
        if role == Some("tool")
            && let Some(Value::String(contenu)) = message.get("content")
            && let Ok(resultat) = axolithe_core::json::lire(contenu.as_bytes())
        {
            match resultat.get("run_id").and_then(Value::as_str).filter(|id| est_uuid(id)) {
                Some(id) => sources.push(json!({ "kind": "generation", "runId": id })),
                None => {
                    if let Some(images) = resultat.get("images").and_then(Value::as_array) {
                        for image in images.iter().rev() {
                            if let Some(id) = image.get("run_id").and_then(Value::as_str).filter(|id| est_uuid(id)) {
                                sources.push(json!({ "kind": "generation", "runId": id }));
                            }
                        }
                    }
                }
            }
        }
        if crate::messages::ecrit_par_l_utilisateur(message)
            && let Some(Value::Array(parties)) = message.get("content")
        {
            let image = parties.iter().find_map(|partie| {
                let url = partie.get("image_url")?.get("url")?.as_str()?;
                (partie.get("type").and_then(Value::as_str) == Some("image_url") && nom_de_piece(url).is_some())
                    .then_some(url)
            });
            if let Some(nom) = image {
                sources.push(json!({ "kind": "attachment", "name": nom }));
            }
        }
    }
    sources
}

/// L'appel de la dernière création d'une conversation quand elle a échoué sans rien produire. Arrêtée, refusée, ou
/// suivie d'une création faite : rien. Un appel renvoyé au modèle avant de partir n'est pas une création.
pub fn derniere_ratee(messages: &[Value]) -> Option<String> {
    for (rang, message) in messages.iter().enumerate().rev() {
        if message.get("role").and_then(Value::as_str) != Some("tool") {
            continue;
        }
        let Some(id) = message.get("tool_call_id").and_then(Value::as_str) else {
            continue;
        };
        let nom = messages[..rang].iter().rev().find_map(|avant| {
            avant
                .get("tool_calls")
                .and_then(Value::as_array)?
                .iter()
                .find(|appel| appel.get("id").and_then(Value::as_str) == Some(id))
                .and_then(|appel| appel.pointer("/function/name"))
                .and_then(Value::as_str)
        });
        if !nom.is_some_and(|nom| crate::messages::CREATIONS.contains(&nom)) {
            continue;
        }
        let resultat = message
            .get("content")
            .and_then(Value::as_str)
            .and_then(|contenu| axolithe_core::json::lire(contenu.as_bytes()).ok())
            .unwrap_or(Value::Null);
        let dit = |cle: &str| resultat.get(cle).and_then(Value::as_str).unwrap_or_default();
        if dit("note").starts_with(crate::messages::APPEL_REFUSE) {
            continue;
        }
        return (dit("status") == "error" && resultat.get("run_id").is_none()).then(|| id.to_string());
    }
    None
}

/// Le premier message de l'utilisateur, pour la liste (`firstPrompt`), 360 unités au plus.
fn premier_message(messages: &[Value], titre: &str) -> String {
    let premier = messages
        .iter()
        .find(|message| crate::messages::ecrit_par_l_utilisateur(message));
    let texte = match premier.and_then(|message| message.get("content")) {
        Some(Value::String(texte)) => texte.clone(),
        Some(Value::Array(parties)) => parties
            .iter()
            .filter(|partie| partie.get("type").and_then(Value::as_str) == Some("text"))
            .map(|partie| partie.get("text").and_then(Value::as_str).unwrap_or_default())
            .collect::<Vec<_>>()
            .join(" "),
        Some(_) | None => String::new(),
    };
    let dit = separer_videos(&texte).texte;
    debut(if dit.is_empty() { titre } else { &dit }, 360).to_string()
}

/// Ce qu'une conversation enregistre d'elle à côté de ses messages, pour la liste.
pub struct Derive {
    pub titre_montre: String,
    pub premier: String,
    pub apercu: Option<String>,
    /// L'appel de sa dernière création, si elle a raté (`derniere_ratee`).
    pub echec: Option<String>,
}

pub fn deriver(titre: &str, donne: bool, messages: &[Value]) -> Derive {
    let titre_montre = texte::titre_montre(titre, donne, messages);
    let premier = premier_message(messages, &titre_montre);
    let apercu = sources_apercu(messages).first().map(Value::to_string);
    Derive {
        titre_montre,
        premier,
        apercu,
        echec: derniere_ratee(messages),
    }
}

/// Si un enregistrement de `suivants` retire des messages de `precedents` : moins de messages, ou un message de
/// l'utilisateur changé.
fn retire_des_messages(precedents: &[Value], suivants: &[Value]) -> bool {
    if suivants.len() < precedents.len() {
        return true;
    }
    precedents.iter().enumerate().any(|(rang, message)| {
        crate::messages::ecrit_par_l_utilisateur(message)
            && message.get("content") != suivants.get(rang).and_then(|suivant| suivant.get("content"))
    })
}

/// Ce que la base garde d'une conversation : sa ligne et ses messages tels qu'enregistrés.
struct Gardee {
    titre: String,
    donne: Option<String>,
    projet: String,
    cree_le: String,
    modifie_le: String,
    incomplete: bool,
    revision: i64,
    consignes: Option<String>,
    corbeille: bool,
}

fn gardee(connexion: &Connection, id: &str) -> Result<Option<Gardee>, Probleme> {
    connexion
        .query_row(
            "SELECT titre, titre_donne, projet, cree_le, modifie_le, incomplete, revision, consignes, corbeille_le
             FROM conversations WHERE id = ?1",
            params![id],
            |ligne| {
                Ok(Gardee {
                    titre: ligne.get(0)?,
                    donne: ligne.get(1)?,
                    projet: ligne.get(2)?,
                    cree_le: ligne.get(3)?,
                    modifie_le: ligne.get(4)?,
                    incomplete: ligne.get(5)?,
                    revision: ligne.get(6)?,
                    consignes: ligne.get(7)?,
                    corbeille: ligne.get::<_, Option<String>>(8)?.is_some(),
                })
            },
        )
        .optional()
        .sql()
}

/// Les messages enregistrés d'une conversation, dans leur ordre.
pub fn messages_de(connexion: &Connection, id: &str) -> Result<Vec<Value>, Probleme> {
    let mut requete = connexion
        .prepare_cached("SELECT json FROM messages WHERE conversation = ?1 ORDER BY rang")
        .sql()?;
    let lignes = requete
        .query_map(params![id], |ligne| ligne.get::<_, String>(0))
        .sql()?;
    let mut messages = Vec::new();
    for texte in lignes {
        messages.push(axolithe_core::json::lire(texte.sql()?.as_bytes()).map_err(Probleme::interne)?);
    }
    Ok(messages)
}

/// Le nom donné à `titled` dans l'ancien fichier.
fn donne_en_json(donne: Option<&str>) -> Option<Value> {
    match donne {
        Some("utilisateur") => Some(Value::Bool(true)),
        Some("auto") => Some(Value::String("auto".into())),
        Some(_) | None => None,
    }
}

/// L'enregistrement entier d'une conversation, comme l'ancien fichier `conversation.json` : ce qu'elle pèse.
fn enregistrement(id: &str, garde: &Gardee, messages: &[Value]) -> Value {
    let mut objet = Map::new();
    objet.insert("version".into(), json!(1));
    objet.insert("id".into(), json!(id));
    objet.insert("title".into(), json!(garde.titre));
    objet.insert("projectId".into(), json!(garde.projet));
    objet.insert("createdAt".into(), json!(garde.cree_le));
    objet.insert("updatedAt".into(), json!(garde.modifie_le));
    objet.insert("incomplete".into(), json!(garde.incomplete));
    if let Some(donne) = donne_en_json(garde.donne.as_deref()) {
        objet.insert("titled".into(), donne);
    }
    if let Some(consignes) = garde.consignes.as_ref().filter(|texte| !texte.is_empty()) {
        objet.insert("instructions".into(), json!(consignes));
    }
    objet.insert("revision".into(), json!(garde.revision));
    objet.insert("messages".into(), Value::Array(messages.to_vec()));
    Value::Object(objet)
}

/// Ce qu'un enregistrement reçoit en plus de la conversation.
#[derive(Debug, Clone, Default)]
pub struct Options {
    /// L'onglet qui enregistre, pour le journal.
    pub onglet: String,
    /// Le projet nommé doit exister (l'enregistrement d'une page, pas un déplacement fait par le serveur).
    pub exiger_projet: bool,
}

/// Enregistre une conversation (`History.save`) et rend son résumé.
pub fn enregistrer(
    connexion: &mut Connection,
    historique: &Path,
    entree: &Map<String, Value>,
    options: &Options,
) -> Result<Value, Probleme> {
    let transaction = connexion.transaction().sql()?;
    let resume = enregistrer_dans(&transaction, historique, entree, options)?;
    transaction.commit().sql()?;
    effacement::finir(connexion);
    Ok(resume)
}

pub(crate) fn perimee() -> Probleme {
    Probleme::new(Code::ConversationPerimee).drapeaux(Drapeaux {
        perime: true,
        ..Drapeaux::default()
    })
}

/// `enregistrer`, dans la transaction de l'appelant : ce qu'il écrit avec la conversation l'est avec elle, ou rien ne
/// l'est. La transaction finie, il appelle `effacement::finir`.
pub fn enregistrer_dans(
    connexion: &Connection,
    historique: &Path,
    entree: &Map<String, Value>,
    options: &Options,
) -> Result<Value, Probleme> {
    let id = verifier_id(entree.get("id"))?;
    let consignes = consignes(entree.get("instructions"))?;
    let projet_demande = match entree.get("projectId") {
        Some(valeur) => Some(projets::verifier_id(Some(valeur))?),
        None => None,
    };
    if entree.get("incomplete").is_some_and(|valeur| !valeur.is_boolean()) {
        return Err(Probleme::new(Code::EtatConversationInvalide));
    }
    // Les images sont gardées comme des noms de fichiers de la conversation ; les pixels du modèle jamais : les
    // images des messages internes sont laissées de côté.
    let mut nommees: BTreeSet<String> = BTreeSet::new();
    let mut image = |partie: &Map<String, Value>, message: &Map<String, Value>| {
        let nom = partie.get("file").and_then(Value::as_str).unwrap_or_default();
        if nom_de_piece(nom).is_some() {
            nommees.insert(nom.to_string());
            let mut garde = Map::new();
            garde.insert("type".into(), json!("image_url"));
            garde.insert("image_url".into(), json!({ "url": nom }));
            return Ok(Some(garde));
        }
        if message.get("internal") == Some(&Value::Bool(true)) {
            return Ok(None);
        }
        Err(Probleme::new(Code::OriginalJointIntrouvable))
    };
    let mut normalises = normaliser(entree.get("messages"), &mut image)?;
    let mut titre = texte::titre_depuis(&normalises);
    let mut donne: Option<String> = None;
    let gardee = gardee(connexion, &id)?;
    let mut cree_le = instants::maintenant();
    let mut precedents = Vec::new();
    let mut retire = false;
    if let Some(garde) = &gardee {
        let revision = entree.get("revision").and_then(Value::as_i64);
        if revision.is_some_and(|revision| revision != garde.revision) {
            return Err(perimee());
        }
        precedents = messages_de(connexion, &id)?;
        retire = retire_des_messages(&precedents, &normalises);
        if retire && revision.is_none() {
            return Err(perimee());
        }
        cree_le = garde.cree_le.clone();
        // Changé là d'où il vient, le nom que le modèle a donné part, du journal aussi.
        let reste = garde.donne.as_deref() != Some("auto")
            || partis::d_ou_vient_le_nom(&normalises).starts_with(&partis::d_ou_vient_le_nom(&precedents));
        if garde.donne.is_some() && reste {
            titre = garde.titre.clone();
            donne = garde.donne.clone();
        }
    }
    citations::a_l_ecriture(connexion, &precedents, &mut normalises)?;
    let dossier = dossier(historique, &id);
    for nom in &nommees {
        match fichier_ordinaire(&dossier.join(nom), ORIGINAL_MAX) {
            Ok(true) => {}
            Ok(false) => return Err(Probleme::new(Code::ImageJointeInvalide)),
            Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => {
                return Err(Probleme::new(Code::OriginalJointManquant));
            }
            Err(erreur) => return Err(Probleme::interne(erreur)),
        }
    }
    // Elle ne change de projet que par un déplacement (`corbeille::deplacer`) : ses prises y prennent d'autres numéros.
    let exiger_projet = projet_demande.is_some() && options.exiger_projet;
    let projet = match &gardee {
        Some(garde) => garde.projet.clone(),
        None => projet_demande.unwrap_or_else(|| projets::INBOX.into()),
    };
    if exiger_projet {
        projets::exiger(connexion, &projet)?;
    }
    let nouvelle = Gardee {
        titre: titre.clone(),
        donne: donne.clone(),
        projet,
        cree_le: cree_le.clone(),
        modifie_le: instants::maintenant(),
        incomplete: entree.get("incomplete") == Some(&Value::Bool(true)),
        revision: gardee.as_ref().map_or(0, |garde| garde.revision) + 1,
        consignes: Some(consignes.clone()).filter(|texte| !texte.is_empty()),
        corbeille: false,
    };
    let complet = enregistrement(&id, &nouvelle, &normalises);
    let taille = serde_json::to_string_pretty(&complet).map_err(Probleme::interne)?.len();
    if taille > ENREGISTREMENT_MAX {
        return Err(Probleme::new(Code::ConversationTropLourde));
    }
    let mut partis = None;
    if let Some(garde) = gardee.as_ref() {
        let oublies = souvenirs::suivre::les_messages(connexion, &id, &precedents, &normalises)?;
        if retire {
            partis = Some(partis::oublier(connexion, &id, (&precedents, &normalises), oublies)?);
            if garde.titre != titre {
                journal::oublier_le_nom(connexion, &id).sql()?;
            }
            // Des nombres : ce qui est parti ne se dit nulle part.
            noter(
                connexion,
                "messages retirés",
                entree! {
                    "id": id, "messages": precedents.len(), "after": normalises.len(),
                    "takes": nombre_de_prises(connexion, &id)?, "tab": options.onglet,
                },
            )
            .sql()?;
        }
    }
    let derive = deriver(&titre, donne.is_some(), &normalises);
    connexion
        .execute(
            "INSERT INTO conversations (id, projet, titre, titre_montre, titre_donne, cree_le, modifie_le, incomplete,
                revision, consignes, premier, apercu, nombre_messages, echec, corbeille_le, corbeille_raison,
                corbeille_onglet)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, NULL, NULL, NULL)
             ON CONFLICT (id) DO UPDATE SET projet = excluded.projet, titre = excluded.titre,
                titre_montre = excluded.titre_montre, titre_donne = excluded.titre_donne, cree_le = excluded.cree_le,
                modifie_le = excluded.modifie_le, incomplete = excluded.incomplete, revision = excluded.revision,
                consignes = excluded.consignes, premier = excluded.premier, apercu = excluded.apercu,
                nombre_messages = excluded.nombre_messages, echec = excluded.echec, corbeille_le = NULL,
                corbeille_raison = NULL, corbeille_onglet = NULL",
            params![
                id,
                nouvelle.projet,
                nouvelle.titre,
                derive.titre_montre,
                nouvelle.donne,
                nouvelle.cree_le,
                nouvelle.modifie_le,
                nouvelle.incomplete,
                nouvelle.revision,
                nouvelle.consignes,
                derive.premier,
                derive.apercu,
                normalises.len() as i64,
                derive.echec,
            ],
        )
        .sql()?;
    ecrire_messages(connexion, &id, &normalises)?;
    if let Some(partis) = partis {
        partis.finir(connexion, &id)?;
    }
    let resume = resume_de(connexion, &id)?.ok_or_else(|| Probleme::interne("conversation écrite introuvable"))?;
    Ok(resume)
}

/// Les messages d'une conversation remplacés par `messages`. Seuls ceux qui changent s'écrivent : une réponse enregistre sa
/// conversation à chaque pas, et une longue se réécrivait en entier.
pub fn ecrire_messages(connexion: &Connection, id: &str, messages: &[Value]) -> Result<(), Probleme> {
    let retires = connexion
        .execute(
            "DELETE FROM messages WHERE conversation = ?1 AND rang >= ?2",
            params![id, messages.len() as i64],
        )
        .sql()?;
    let mut premier_change = (retires > 0).then_some(messages.len());
    let mut requete = connexion
        .prepare_cached(
            "INSERT INTO messages (conversation, rang, json) VALUES (?1, ?2, ?3)
             ON CONFLICT (conversation, rang) DO UPDATE SET json = excluded.json WHERE json <> excluded.json",
        )
        .sql()?;
    for (rang, message) in messages.iter().enumerate() {
        let change = requete.execute(params![id, rang as i64, message.to_string()]).sql()?;
        if change > 0 {
            premier_change = Some(premier_change.map_or(rang, |premier| premier.min(rang)));
        }
    }
    premier_change.map_or(Ok(()), |premier| {
        crate::recherche::index::suivre(connexion, id, messages, premier)
    })
}

/// Les prises qu'une conversation garde (ses créations).
pub fn nombre_de_prises(connexion: &Connection, id: &str) -> Result<i64, Probleme> {
    connexion
        .query_row(
            "SELECT COUNT(*) FROM creations WHERE conversation = ?1",
            params![id],
            |ligne| ligne.get(0),
        )
        .sql()
}

/// Ajoute `note`, un message interne d'Axolithe, à la fin d'une conversation de l'historique où aucune réponse ne tourne ; un
/// message de l'utilisateur resté sans réponse demeure le dernier. Son résumé ; rien quand elle n'est pas là, ou qu'une réponse y
/// tourne.
pub fn ajouter_une_note(
    connexion: &mut Connection,
    historique: &Path,
    id: &str,
    note: &Value,
) -> Result<Option<Value>, Probleme> {
    let transaction = connexion.transaction().sql()?;
    if resume_de(&transaction, id)?.is_none() || crate::tours::ouvert_de(&transaction, id)?.is_some() {
        return Ok(None);
    }
    let Value::Object(lue) = lire(&transaction, historique, id)? else {
        return Err(Probleme::interne("conversation inattendue"));
    };
    let mut messages = lue
        .get("messages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let sans_reponse = crate::messages::attend_sa_reponse(&messages);
    messages.insert(messages.len() - usize::from(sans_reponse), note.clone());
    let mut entree = Map::new();
    entree.insert("id".into(), json!(id));
    for cle in ["instructions", "incomplete"] {
        if let Some(valeur) = lue.get(cle) {
            entree.insert(cle.into(), valeur.clone());
        }
    }
    entree.insert("messages".into(), Value::Array(messages));
    let options = Options {
        onglet: "serveur".into(),
        ..Options::default()
    };
    let resume = enregistrer_dans(&transaction, historique, &entree, &options)?;
    transaction.commit().sql()?;
    Ok(Some(resume))
}

/// Relit une conversation (`History.read`) : son résumé, ses consignes et ses messages, chaque image jointe par
/// son nom (l'original) ou, pour une copie compressée d'avant, en data URL.
pub fn lire(connexion: &Connection, historique: &Path, id: &str) -> Result<Value, Probleme> {
    let id = verifier_id(Some(&Value::String(id.to_string())))?;
    let Some(resume) = resume_de(connexion, &id)? else {
        return Err(Probleme::new(Code::ConversationOuImageIntrouvable));
    };
    let consignes: Option<String> = connexion
        .query_row(
            "SELECT consignes FROM conversations WHERE id = ?1",
            params![id],
            |ligne| ligne.get(0),
        )
        .sql()?;
    let enregistres = messages_de(connexion, &id)?;
    let dossier = dossier(historique, &id);
    let mut image = |partie: &Map<String, Value>, _: &Map<String, Value>| {
        let nom = partie
            .get("image_url")
            .and_then(|image| image.get("url"))
            .and_then(Value::as_str)
            .unwrap_or_default();
        let Some((empreinte, extension, original)) = nom_de_piece(nom) else {
            return Err(Probleme::new(Code::CheminImageHistoriqueInvalide));
        };
        let mut garde = Map::new();
        garde.insert("type".into(), json!("image_url"));
        if !original {
            let octets = match fs::read(dossier.join(nom)) {
                Ok(octets) => octets,
                Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => {
                    return Err(Probleme::new(Code::ConversationOuImageIntrouvable));
                }
                Err(erreur) => return Err(Probleme::interne(erreur)),
            };
            if octets.len() > 5 * 1024 * 1024 || hex::encode(Sha256::digest(&octets)) != empreinte {
                return Err(Probleme::new(Code::ImageEnregistreeEndommagee));
            }
            let genre = if extension == "png" { "png" } else { "jpeg" };
            let url = format!(
                "data:image/{genre};base64,{}",
                base64::engine::general_purpose::STANDARD.encode(&octets)
            );
            garde.insert("image_url".into(), json!({ "url": url }));
        }
        garde.insert("file".into(), json!(nom));
        Ok(Some(garde))
    };
    let messages = normaliser(Some(&Value::Array(enregistres)), &mut image)?;
    let Value::Object(mut lu) = resume else {
        return Err(Probleme::interne("résumé inattendu"));
    };
    if let Some(consignes) = consignes.filter(|texte| !texte.is_empty()) {
        lu.insert("instructions".into(), json!(consignes));
    }
    lu.insert("messages".into(), Value::Array(messages));
    Ok(Value::Object(lu))
}

/// Renomme une conversation (le crayon, ou `auto` : le nom que le modèle a donné, jamais par-dessus un nom donné).
pub fn renommer(connexion: &mut Connection, id: &Value, nom: Option<&Value>, auto: bool) -> Result<Value, Probleme> {
    let id = verifier_id(Some(id))?;
    let titre = nom
        .and_then(Value::as_str)
        .map(|nom| {
            nom.split(js::espace)
                .filter(|mot| !mot.is_empty())
                .collect::<Vec<_>>()
                .join(" ")
        })
        .unwrap_or_default();
    if titre.is_empty() || longueur(&titre) > 120 {
        return Err(Probleme::new(Code::NomConversationInvalide));
    }
    let transaction = connexion.transaction().sql()?;
    let Some(garde) = gardee(&transaction, &id)?.filter(|garde| !garde.corbeille) else {
        return Err(Probleme::new(Code::ConversationIntrouvable));
    };
    if !(auto && garde.donne.is_some()) {
        let donne = if auto { "auto" } else { "utilisateur" };
        let messages = messages_de(&transaction, &id)?;
        let derive = deriver(&titre, true, &messages);
        transaction
            .execute(
                "UPDATE conversations SET titre = ?1, titre_donne = ?2, titre_montre = ?3, premier = ?4 WHERE id = ?5",
                params![titre, donne, derive.titre_montre, derive.premier, id],
            )
            .sql()?;
    }
    let resume = resume_de(&transaction, &id)?.ok_or_else(|| Probleme::interne("conversation renommée introuvable"))?;
    transaction.commit().sql()?;
    Ok(resume)
}

/// Si une conversation enregistrée a déjà son nom (donné par l'utilisateur ou le modèle).
pub fn nommee(connexion: &Connection, id: &str) -> Result<bool, Probleme> {
    Ok(gardee(connexion, id)?.is_some_and(|garde| !garde.corbeille && garde.donne.is_some()))
}

/// Les messages d'où le modèle tire son nom : changés pendant qu'il le cherchait, ce nom ne se donne plus.
pub fn d_ou_vient_son_nom(connexion: &Connection, id: &str) -> Result<Vec<Value>, Probleme> {
    Ok(partis::d_ou_vient_le_nom(&messages_de(connexion, id)?))
}

/// Le projet d'une conversation enregistrée ; rien quand elle ne l'est pas.
pub fn projet_de(connexion: &Connection, id: &str) -> Result<Option<String>, Probleme> {
    Ok(gardee(connexion, id)?
        .filter(|garde| !garde.corbeille)
        .map(|garde| garde.projet))
}

/// Ce que la base tient d'une conversation, pour une suppression que la page demande d'elle-même : si elle est là,
/// et si elle a quelque chose à elle (un message de l'utilisateur, des mots d'Axolithe) hors des créations du Studio
/// qui n'ont rien fait.
pub struct Contenu {
    pub existe: bool,
    pub a_elle: bool,
    pub titre: String,
    pub messages: usize,
}

pub fn contenu(connexion: &Connection, historique: &Path, id: &str) -> Result<Contenu, Probleme> {
    let Some(garde) = gardee(connexion, id)?.filter(|garde| !garde.corbeille) else {
        return Ok(Contenu {
            existe: fs::symlink_metadata(dossier(historique, id)).is_ok(),
            a_elle: false,
            titre: String::new(),
            messages: 0,
        });
    };
    let messages = messages_de(connexion, id)?;
    let a_elle = messages
        .iter()
        .any(|message| match message.get("role").and_then(Value::as_str) {
            Some("tool") => false,
            Some("assistant") => match message.get("content") {
                Some(Value::String(texte)) => !texte.trim_matches(js::espace).is_empty(),
                Some(_) | None => true,
            },
            Some(_) | None => {
                !(message.get("internal") == Some(&Value::Bool(true))
                    && message
                        .get("content")
                        .and_then(Value::as_str)
                        .is_some_and(|texte| motifs::ligne_studio().is_match(texte)))
            }
        });
    Ok(Contenu {
        existe: true,
        a_elle,
        titre: garde.titre,
        messages: messages.len(),
    })
}

/// Une conversation hors de l'historique : à la corbeille, 30 jours, avec ses prises. `{trashed, …}`.
pub fn mettre_a_la_corbeille(connexion: &Connection, id: &str, raison: Raison, onglet: &str) -> Result<bool, Probleme> {
    let Some(garde) = gardee(connexion, id)?.filter(|garde| !garde.corbeille) else {
        return Ok(false);
    };
    let nombre: i64 = connexion
        .query_row(
            "SELECT nombre_messages FROM conversations WHERE id = ?1",
            params![id],
            |ligne| ligne.get(0),
        )
        .sql()?;
    connexion
        .execute(
            "UPDATE conversations SET corbeille_le = ?1, corbeille_raison = ?2, corbeille_onglet = ?3 WHERE id = ?4",
            params![instants::maintenant(), raison.nom(), onglet, id],
        )
        .sql()?;
    // Les conversations de ses sous-agents la suivent.
    connexion
        .execute(
            "UPDATE conversations SET corbeille_le = ?1, corbeille_raison = ?2, corbeille_onglet = ?3 \
             WHERE parent = ?4 AND corbeille_le IS NULL",
            params![instants::maintenant(), raison.nom(), onglet, id],
        )
        .sql()?;
    let prises = nombre_de_prises(connexion, id)?;
    noter(
        connexion,
        "corbeille",
        entree! {
            "id": id, "title": debut(&garde.titre, 120), "projectId": garde.projet, "messages": nombre,
            "takes": prises, "saved": true, "reason": raison.nom(), "tab": onglet,
        },
    )
    .sql()?;
    Ok(true)
}

/// « Supprimer l'historique » : chaque conversation à la corbeille, chacune dite au journal. Combien.
pub fn tout_a_la_corbeille(connexion: &mut Connection, onglet: &str) -> Result<usize, Probleme> {
    let transaction = connexion.transaction().sql()?;
    let ids: Vec<String> = {
        let mut requete = transaction
            .prepare("SELECT id FROM conversations WHERE corbeille_le IS NULL AND parent IS NULL ORDER BY id")
            .sql()?;
        let lignes = requete.query_map([], |ligne| ligne.get(0)).sql()?;
        lignes.collect::<rusqlite::Result<Vec<_>>>().sql()?
    };
    for id in &ids {
        mettre_a_la_corbeille(&transaction, id, Raison::Tout, onglet)?;
    }
    transaction.commit().sql()?;
    Ok(ids.len())
}

/// Ce que la corbeille tient, la plus récemment supprimée d'abord.
pub fn corbeille(connexion: &Connection) -> Result<Vec<Value>, Probleme> {
    let mut requete = connexion
        .prepare(
            "SELECT c.id, c.titre, c.projet, c.corbeille_le, c.corbeille_raison, c.nombre_messages,
                (SELECT COUNT(*) FROM creations WHERE conversation = c.id),
                (SELECT COUNT(*) FROM souvenirs WHERE conversation = c.id AND ou <> 'conversation'
                    AND remplace_par IS NULL AND oublie_le IS NULL)
             FROM conversations c WHERE c.corbeille_le IS NOT NULL AND c.parent IS NULL ORDER BY c.corbeille_le DESC",
        )
        .sql()?;
    let lignes = requete
        .query_map([], |ligne| {
            let raison: Option<String> = ligne.get(4)?;
            let raison = raison.as_deref().and_then(Raison::lire).unwrap_or(Raison::Utilisateur);
            Ok(json!({
                "id": ligne.get::<_, String>(0)?,
                "title": debut(&ligne.get::<_, String>(1)?, 120),
                "projectId": ligne.get::<_, String>(2)?,
                "deletedAt": ligne.get::<_, String>(3)?,
                "reason": raison.nom(),
                "messages": ligne.get::<_, i64>(5)?,
                "takes": ligne.get::<_, i64>(6)?,
                // Ceux qui servent ailleurs qu'en elle, et partiraient avec elle.
                "memories": ligne.get::<_, i64>(7)?,
                "saved": true,
            }))
        })
        .sql()?;
    lignes.collect::<rusqlite::Result<Vec<_>>>().sql()
}

/// Une conversation de la corbeille rendue à l'historique, comme elle était, ses prises avec elle, dans `connexion`
/// (une transaction) : `corbeille::rendre_conversation` la remet aussi dans un projet qui existe.
pub fn rendre(connexion: &Connection, id: Option<&Value>, onglet: &str) -> Result<Value, Probleme> {
    let id = verifier_id(id)?;
    let raison: Option<Option<String>> = connexion
        .query_row(
            "SELECT corbeille_raison FROM conversations WHERE id = ?1 AND corbeille_le IS NOT NULL",
            params![id],
            |ligne| ligne.get(0),
        )
        .optional()
        .sql()?;
    let Some(raison) = raison else {
        return Err(Probleme::new(Code::PlusDansLaCorbeille));
    };
    let garde = gardee(connexion, &id)?.ok_or_else(|| Probleme::new(Code::PlusDansLaCorbeille))?;
    connexion
        .execute(
            "UPDATE conversations SET corbeille_le = NULL, corbeille_raison = NULL, corbeille_onglet = NULL \
             WHERE id = ?1 OR parent = ?1",
            params![id],
        )
        .sql()?;
    let nombre: i64 = connexion
        .query_row(
            "SELECT nombre_messages FROM conversations WHERE id = ?1",
            params![id],
            |ligne| ligne.get(0),
        )
        .sql()?;
    let prises = nombre_de_prises(connexion, &id)?;
    noter(
        connexion,
        "restaurée",
        entree! {
            "id": id, "title": debut(&garde.titre, 120), "messages": nombre, "takes": prises,
            "reason": raison.unwrap_or_else(|| "user".into()), "tab": onglet,
        },
    )
    .sql()?;
    Ok(resume_de(connexion, &id)?.unwrap_or(Value::Null))
}

/// Si la conversation `id` est dans la base, à la corbeille ou non.
pub fn existe(connexion: &Connection, id: &str) -> Result<bool, Probleme> {
    Ok(gardee(connexion, id)?.is_some())
}

/// Si la conversation `id` attend dans la corbeille.
pub fn a_la_corbeille(connexion: &Connection, id: &str) -> Result<bool, Probleme> {
    Ok(gardee(connexion, id)?.is_some_and(|garde| garde.corbeille))
}

/// Les conversations qui ont attendu plus de 30 jours dans la corbeille.
pub fn expirees(connexion: &Connection, maintenant_ms: i64) -> Result<Vec<String>, Probleme> {
    let mut requete = connexion
        .prepare(
            "SELECT id, corbeille_le FROM conversations WHERE corbeille_le IS NOT NULL AND parent IS NULL ORDER BY corbeille_le",
        )
        .sql()?;
    let lignes = requete
        .query_map([], |ligne| Ok((ligne.get::<_, String>(0)?, ligne.get::<_, String>(1)?)))
        .sql()?;
    let mut ids = Vec::new();
    for ligne in lignes {
        let (id, le) = ligne.sql()?;
        if instants::ms(&le).is_some_and(|le| maintenant_ms - le > CORBEILLE_MS) {
            ids.push(id);
        }
    }
    Ok(ids)
}

/// Ce que l'effacement d'une conversation dit d'elle au journal, et son projet.
pub struct Effacee {
    pub projet: String,
    /// Celles qui la citaient, et ne la citent plus.
    pub touchees: Vec<String>,
}

/// La raison d'un effacement après `JOURS_CORBEILLE` jours ; toute autre est un geste de l'utilisateur.
pub const EXPIREE: &str = "trente-jours";

/// Une conversation de la corbeille effacée pour de bon, dans `connexion` (une transaction) : sa ligne, ses messages et
/// les conversations de ses sous-agents ; le journal ne garde d'elle que « effacée », sans son nom. Ses prises sont celles
/// de l'appelant (`prises::effacer_conversation`), lues avant ; ses fichiers et les copies de la base, après la transaction
/// (`effacement::finir`).
pub fn effacer(
    connexion: &Connection,
    id: &str,
    raison: &str,
    evenement: &str,
    onglet: &str,
) -> Result<Option<Effacee>, Probleme> {
    let ligne: Option<(String, i64)> = connexion
        .query_row(
            "SELECT projet, nombre_messages FROM conversations WHERE id = ?1 AND corbeille_le IS NOT NULL",
            params![id],
            |ligne| Ok((ligne.get(0)?, ligne.get(1)?)),
        )
        .optional()
        .sql()?;
    let Some((projet, nombre)) = ligne else {
        return Ok(None);
    };
    let prises = nombre_de_prises(connexion, id)?;
    let sous_agents = crate::sous_agents::enfants(connexion, id)?;
    // Après son temps dans la corbeille, ce que l'utilisateur en retient ailleurs reste.
    let par_l_utilisateur = raison != EXPIREE;
    for une in &sous_agents {
        oublier_une(connexion, une, par_l_utilisateur)?;
    }
    let touchees = oublier_une(connexion, id, par_l_utilisateur)?;
    let mut dossiers: Vec<&str> = sous_agents.iter().map(String::as_str).collect();
    dossiers.push(id);
    effacement::dossiers(connexion, &dossiers)?;
    effacement::pour_de_bon(connexion)?;
    noter(
        connexion,
        evenement,
        entree! { "id": id, "messages": nombre, "takes": prises, "reason": raison, "tab": onglet },
    )
    .sql()?;
    Ok(Some(Effacee { projet, touchees }))
}

/// Tout ce que la base tient d'une conversation, et ce que les autres en citent. Celles-ci.
fn oublier_une(connexion: &Connection, une: &str, par_l_utilisateur: bool) -> Result<Vec<String>, Probleme> {
    let anciens = partis::anciens_resultats(une, &messages_de(connexion, une)?, &[]);
    effacement::messages_partis(connexion, anciens, false)?;
    journal::oublier(connexion, une).sql()?;
    crate::arrivees::vider(connexion, une)?;
    crate::programmes::vider(connexion, une)?;
    crate::lectures::vider(connexion, une)?;
    let oublies = souvenirs::suivre::conversation_effacee(connexion, une, par_l_utilisateur)?;
    let touchees = citations::effacer(connexion, une, oublies)?;
    // Les mots de ses réponses, le prompt de ses créations.
    for (table, colonne) in [
        ("tours", "conversation"),
        ("traces", "conversation"),
        ("file_creations", "conversation"),
        ("conversations", "id"),
    ] {
        connexion
            .execute(&format!("DELETE FROM {table} WHERE {colonne} = ?1"), params![une])
            .sql()?;
    }
    Ok(touchees)
}

/// Le dossier des fichiers d'une conversation effacée, retiré du disque (réessayé quand Windows le tient un instant). Faux : il y
/// est encore.
pub fn effacer_dossier(historique: &Path, id: &str) -> bool {
    if !est_uuid(id) {
        return true;
    }
    let chemin = dossier(historique, id);
    for essai in 0..6 {
        match fs::remove_dir_all(&chemin) {
            Ok(()) => return true,
            Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => return true,
            Err(erreur) if essai < 5 && axolithe_core::fichiers::refus_passager(&erreur) => {
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            Err(erreur) => {
                tracing::warn!("dossier d'une conversation effacée pas encore parti : {erreur}");
                return false;
            }
        }
    }
    false
}

/// Une pièce jointe gardée telle que l'utilisateur l'a donnée (PNG, JPEG ou WebP, 64 Mo au plus), avant que la
/// conversation elle-même soit enregistrée : `{file, size}`.
pub fn ajouter_original(historique: &Path, id: &str, octets: &[u8]) -> Result<Value, Probleme> {
    let id = verifier_id(Some(&Value::String(id.to_string())))?;
    if octets.len() > ORIGINAL_MAX {
        return Err(Probleme::new(Code::ImageJointeTropLourde));
    }
    let Some(extension) = type_d_original(octets) else {
        return Err(Probleme::new(Code::ImageJointeType));
    };
    let nom = format!("original-{}.{extension}", hex::encode(Sha256::digest(octets)));
    let dossier = dossier(historique, &id);
    dossier_prive(&dossier)?;
    let chemin = dossier.join(&nom);
    match fs::symlink_metadata(&chemin) {
        Ok(info) if info.is_file() && !info.file_type().is_symlink() => {}
        Ok(_) => return Err(Probleme::new(Code::ImageJointeInvalide)),
        Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => {
            axolithe_core::fichiers::ecrire_entier(&chemin, octets).map_err(Probleme::interne)?;
        }
        Err(erreur) => return Err(Probleme::interne(erreur)),
    }
    Ok(json!({ "file": nom, "size": octets.len() }))
}

/// Un dossier à soi, jamais un lien : créé s'il manque (lisible par l'utilisateur seul sous Linux et Mac).
pub fn dossier_prive(chemin: &Path) -> Result<(), Probleme> {
    match fs::symlink_metadata(chemin) {
        Ok(info) if info.is_dir() && !info.file_type().is_symlink() => return Ok(()),
        Ok(_) => return Err(Probleme::new(Code::ImageJointeInvalide)),
        Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => {}
        Err(erreur) => return Err(Probleme::interne(erreur)),
    }
    fs::create_dir_all(chemin).map_err(Probleme::interne)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(chemin, fs::Permissions::from_mode(0o700)).map_err(Probleme::interne)?;
    }
    Ok(())
}

/// Une pièce jointe à servir : son chemin vérifié et son type.
pub fn piece_jointe(historique: &Path, id: &str, nom: &str) -> Result<(PathBuf, &'static str), Probleme> {
    let id = verifier_id(Some(&Value::String(id.to_string())))?;
    let Some((_, extension, _)) = nom_de_piece(nom) else {
        return Err(Probleme::new(Code::ImageJointeInvalide));
    };
    let chemin = dossier(historique, &id).join(nom);
    let dossier_ok =
        fs::symlink_metadata(dossier(historique, &id)).map(|info| info.is_dir() && !info.file_type().is_symlink());
    match (dossier_ok, fichier_ordinaire(&chemin, ORIGINAL_MAX)) {
        (Ok(true), Ok(true)) => Ok((chemin, mime_de(extension))),
        (Err(erreur), _) | (Ok(true), Err(erreur)) if erreur.kind() == io::ErrorKind::NotFound => {
            Err(Probleme::new(Code::ImageJointeIntrouvable))
        }
        (Err(erreur), _) | (Ok(true), Err(erreur)) => Err(Probleme::interne(erreur)),
        (Ok(false), _) | (Ok(true), Ok(false)) => Err(Probleme::new(Code::ImageJointeInvalide)),
    }
}

/// Le contenu d'une pièce jointe pour la couverture, vérifié par son empreinte.
pub fn couverture_jointe(historique: &Path, id: &str, nom: &str) -> Result<Option<(Vec<u8>, &'static str)>, Probleme> {
    let Some((empreinte, extension, _)) = nom_de_piece(nom) else {
        return Ok(None);
    };
    let chemin = dossier(historique, id).join(nom);
    match fichier_ordinaire(&chemin, ORIGINAL_MAX) {
        Ok(true) => {}
        Ok(false) => return Err(Probleme::new(Code::ImageJointeInvalide)),
        Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(erreur) => return Err(Probleme::interne(erreur)),
    }
    let octets = fs::read(&chemin).map_err(Probleme::interne)?;
    if hex::encode(Sha256::digest(&octets)) != empreinte {
        return Err(Probleme::new(Code::ApercuEndommage));
    }
    Ok(Some((octets, mime_de(extension))))
}

/// Les pièces jointes de conversations jamais enregistrées (l'historique désactivé, une conversation fermée avant
/// son premier enregistrement) : un dossier qui ne tient que des originaux, des maquettes, des sorties de programmes, des
/// résultats entiers et les changements de l'agent, sans conversation ni prise, est effacé 30 jours après son dernier fichier. `garder` : les
/// conversations de la session reprise.
pub fn elaguer_jamais_enregistrees(
    connexion: &Connection,
    historique: &Path,
    garder: &[String],
    maintenant_ms: i64,
) -> Result<usize, Probleme> {
    let Ok(entrees) = fs::read_dir(historique) else {
        return Ok(0);
    };
    let mut effaces = 0;
    for entree in entrees.flatten() {
        let nom = entree.file_name().to_string_lossy().into_owned();
        if !est_uuid(&nom) || garder.contains(&nom) || !entree.file_type().is_ok_and(|genre| genre.is_dir()) {
            continue;
        }
        let connue: bool = connexion
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM conversations WHERE id = ?1)
                     OR EXISTS (SELECT 1 FROM creations WHERE conversation = ?1)",
                params![nom],
                |ligne| ligne.get(0),
            )
            .sql()?;
        if connue {
            continue;
        }
        let Ok(fichiers) = fs::read_dir(entree.path()) else {
            continue;
        };
        let mut seulement_des_originaux = true;
        let mut dernier = 0i64;
        let mut aucun = true;
        for fichier in fichiers.flatten() {
            aucun = false;
            let nom = fichier.file_name().to_string_lossy().into_owned();
            let info = fichier.metadata().ok();
            let connus = [
                crate::apercus::DOSSIER,
                crate::programmes::DOSSIER,
                crate::lectures::DOSSIER,
                crate::changements::DOSSIER,
                RESULTATS,
            ];
            let des_notres = connus.contains(&nom.as_str()) && info.as_ref().is_some_and(fs::Metadata::is_dir);
            if !des_notres && (!motifs::original().is_match(&nom) || !info.as_ref().is_some_and(fs::Metadata::is_file))
            {
                seulement_des_originaux = false;
                break;
            }
            // Un journal qui s'allonge ne change pas la date de son dossier.
            let modifie = if nom == crate::changements::DOSSIER {
                crate::changements::modifie_le(&fichier.path())
            } else {
                info.and_then(|info| info.modified().ok())
            };
            if let Some(modifie) = modifie {
                let ms = modifie
                    .duration_since(std::time::UNIX_EPOCH)
                    .map_or(0, |duree| i64::try_from(duree.as_millis()).unwrap_or(i64::MAX));
                dernier = dernier.max(ms);
            }
        }
        if aucun || !seulement_des_originaux || maintenant_ms - dernier <= CORBEILLE_MS {
            continue;
        }
        effacer_dossier(historique, &nom);
        effaces += 1;
    }
    Ok(effaces)
}

/// Les résultats entiers d'avant qu'ils soient gardés avec leur conversation : de vieilles conversations y renvoient encore.
pub(crate) fn anciens_resultats(donnees: &Path) -> PathBuf {
    donnees.join("tmp").join("agent")
}

/// Chacun part 30 jours après sa dernière écriture ; le dossier, une fois vide. Combien sont partis.
pub fn elaguer_anciens_resultats(donnees: &Path, maintenant_ms: i64) -> usize {
    let dossier = anciens_resultats(donnees);
    let Ok(entrees) = fs::read_dir(&dossier) else {
        return 0;
    };
    let vieux = |chemin: &Path| {
        let info = fs::symlink_metadata(chemin).ok().filter(fs::Metadata::is_file)?;
        let ecrit = info.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?;
        Some(maintenant_ms - i64::try_from(ecrit.as_millis()).ok()? > CORBEILLE_MS)
    };
    let partis = entrees
        .flatten()
        .filter(|entree| vieux(&entree.path()) == Some(true) && fs::remove_file(entree.path()).is_ok())
        .count();
    // Refusé tant qu'il en reste.
    let _ = fs::remove_dir(&dossier);
    partis
}

/// Les conversations de `projet` (hors corbeille), pour un projet supprimé.
pub fn ids_du_projet(connexion: &Connection, projet: &str) -> Result<Vec<String>, Probleme> {
    let mut requete = connexion
        .prepare(
            "SELECT id FROM conversations WHERE projet = ?1 AND corbeille_le IS NULL AND parent IS NULL ORDER BY cree_le, id",
        )
        .sql()?;
    let lignes = requete.query_map(params![projet], |ligne| ligne.get(0)).sql()?;
    lignes.collect::<rusqlite::Result<Vec<_>>>().sql()
}

/// Une conversation qui change de projet sans qu'aucun message ne change : sa révision reste, et sa date, celle de sa dernière
/// activité.
pub fn changer_de_projet(connexion: &Connection, id: &str, projet: &str) -> Result<(), Probleme> {
    connexion
        .execute(
            "UPDATE conversations SET projet = ?1 WHERE id = ?2 OR parent = ?2",
            params![projet, id],
        )
        .sql()?;
    Ok(())
}

#[cfg(test)]
mod essais;
