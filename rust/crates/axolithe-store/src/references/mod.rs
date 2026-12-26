//! Les références d'un projet (lib/resources.mjs) : des images et des vidéos que l'utilisateur garde pour un
//! projet, nommées #ref1, #ref2… dans chacun. Leurs fichiers restent des fichiers (`resources/<id>/` du dossier des
//! données : `source.<ext>`, l'original tel qu'il a été envoyé, et `frame-<n>.<ext>`, les images que la page en a
//! tirées) ; leur fiche est dans la base.
//!
//! Ce qui compte :
//! - le numéro d'une référence n'est jamais redonné : le compteur de son projet ne redescend pas, même quand elle
//!   est supprimée (une conversation qui disait « ref 34 » nomme toujours la même image ou plus rien) ;
//! - un même fichier envoyé deux fois dans un projet est la même référence, reconnue par son empreinte (SHA-256) ;
//! - une référence n'est vue du modèle qu'une fois prête (ses images tirées) et active.

pub mod cites;
pub mod vues;

use std::collections::HashSet;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use axolithe_core::{Code, Probleme};
use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use rusqlite::{OptionalExtension, Transaction, params};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;

use crate::Base;
use crate::Sql;
use crate::aides::{dossier_simple, fichier_sur, retirer_dossier};
use crate::{effacement, instants, js};

/// Les formats gardés, et l'extension de leur fichier.
pub const FORMATS: [(&str, &str); 5] = [
    ("image/png", "png"),
    ("image/jpeg", "jpg"),
    ("image/webp", "webp"),
    ("video/mp4", "mp4"),
    ("video/webm", "webm"),
];
/// La taille d'une image envoyée, au plus ; celle d'une vidéo.
pub const LIMITE_IMAGE: u64 = 64 * 1024 * 1024;
pub const LIMITE_VIDEO: u64 = 512 * 1024 * 1024;
/// La place laissée à la liste des références lue par le modèle, en caractères (`shownCatalog`).
pub const BUDGET: usize = 120_000;

/// L'extension du fichier d'un format gardé.
pub fn extension(mime: &str) -> Option<&'static str> {
    FORMATS
        .iter()
        .find(|(nom, _)| *nom == mime)
        .map(|(_, extension)| *extension)
}

/// Le dossier des références, dans le dossier des données.
pub fn dossier(donnees: &Path) -> PathBuf {
    donnees.join("resources")
}

/// L'identifiant d'une référence, vérifié.
pub fn identifiant(valeur: &str) -> Result<&str, Probleme> {
    if js::est_uuid(valeur) {
        Ok(valeur)
    } else {
        Err(Probleme::new(Code::RessourceInvalide))
    }
}

fn projet(valeur: &str) -> Result<&str, Probleme> {
    if js::projet_valide(valeur) {
        Ok(valeur)
    } else {
        Err(Probleme::new(Code::ProjetInvalide))
    }
}

/// Le nom d'une référence : le nom de son fichier, sans barre ni caractère de commande.
pub fn nom_valide(valeur: &str) -> bool {
    !js::sans_espaces_autour(valeur).is_empty()
        && js::longueur(valeur) <= 255
        && !valeur
            .chars()
            .any(|c| c == '\\' || c == '/' || c < '\u{20}' || c == '\u{7f}')
}

/// Ce que l'application a tiré elle-même pour faire une référence (la première image d'une vidéo, `keepStill`) :
/// un court texte imprimable, le même pour la même image demandée deux fois.
pub fn origine_valide(valeur: &str) -> bool {
    (1..=200).contains(&valeur.len()) && valeur.bytes().all(|octet| (0x21..=0x7e).contains(&octet))
}

/// Les premiers octets du fichier disent bien son format.
pub fn signature(octets: &[u8], mime: &str) -> bool {
    match mime {
        "image/png" => octets.starts_with(&[137, 80, 78, 71, 13, 10, 26, 10]),
        "image/jpeg" => octets.starts_with(&[255, 216, 255]),
        "image/webp" => octets.len() >= 12 && &octets[..4] == b"RIFF" && &octets[8..12] == b"WEBP",
        "video/mp4" => octets.len() >= 8 && &octets[4..8] == b"ftyp",
        "video/webm" => octets.starts_with(&[26, 69, 223, 163]),
        _ => false,
    }
}

/// Une image tirée par la page, en adresse `data:` PNG ou JPEG : ses octets et son extension.
fn image_tiree(valeur: Option<&Value>) -> Result<(Vec<u8>, &'static str), Probleme> {
    let invalide = || Probleme::new(Code::CopieVisuelleInvalide);
    let texte = valeur.and_then(Value::as_str).ok_or_else(invalide)?;
    let (format, donnees) = if let Some(reste) = texte.strip_prefix("data:image/png;base64,") {
        ("png", reste)
    } else if let Some(reste) = texte.strip_prefix("data:image/jpeg;base64,") {
        ("jpeg", reste)
    } else {
        return Err(invalide());
    };
    let sans_egal = donnees.trim_end_matches('=');
    if donnees.len() - sans_egal.len() > 2
        || sans_egal.is_empty()
        || !sans_egal
            .bytes()
            .all(|o| o.is_ascii_alphanumeric() || o == b'+' || o == b'/')
        || texte.len() > 7 * 1024 * 1024
    {
        return Err(invalide());
    }
    let octets = BASE64.decode(donnees).map_err(|_| invalide())?;
    let mime = if format == "png" { "image/png" } else { "image/jpeg" };
    if octets.len() > 5 * 1024 * 1024 || BASE64.encode(&octets) != donnees || !signature(&octets, mime) {
        return Err(invalide());
    }
    Ok((octets, if format == "png" { "png" } else { "jpg" }))
}

/// Une fiche relue de la base : son JSON, son projet et son numéro.
struct Ligne {
    json: Map<String, Value>,
    projet: String,
    numero: i64,
}

impl Ligne {
    /// Ce que la page lit : la fiche, son projet, son numéro et son nom (« #ref2 »).
    fn vue(self) -> Value {
        let mut fiche = self.json;
        fiche.insert("project".into(), json!(self.projet));
        fiche.insert("reference".into(), json!(self.numero));
        fiche.insert("label".into(), json!(format!("#ref{}", self.numero)));
        Value::Object(fiche)
    }

    fn texte(&self, cle: &str) -> &str {
        self.json.get(cle).and_then(Value::as_str).unwrap_or_default()
    }

    fn vrai(&self, cle: &str) -> bool {
        self.json.get(cle).and_then(Value::as_bool).unwrap_or(false)
    }

    fn est_video(&self) -> bool {
        self.texte("mime").starts_with("video/")
    }
}

const COLONNES: &str = "json, projet, numero";

fn ligne(rangee: &rusqlite::Row<'_>) -> rusqlite::Result<(String, String, i64)> {
    Ok((rangee.get(0)?, rangee.get(1)?, rangee.get(2)?))
}

fn lue((texte, projet, numero): (String, String, i64)) -> Result<Ligne, Probleme> {
    match axolithe_core::json::lire(texte.as_bytes()).map_err(Probleme::interne)? {
        Value::Object(json) => Ok(Ligne { json, projet, numero }),
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) => {
            Err(Probleme::interne("fiche de référence qui n'est pas un objet"))
        }
    }
}

fn une(connexion: &rusqlite::Connection, id: &str) -> Result<Ligne, Probleme> {
    let trouvee = connexion
        .query_row(
            &format!("SELECT {COLONNES} FROM references_projet WHERE id = ?1"),
            params![id],
            ligne,
        )
        .optional()
        .sql()?;
    lue(trouvee.ok_or_else(|| Probleme::new(Code::RessourceIntrouvable))?)
}

/// Toutes les fiches (d'un projet, ou de tous), par numéro.
fn toutes(connexion: &rusqlite::Connection, projet: Option<&str>) -> Result<Vec<Ligne>, Probleme> {
    let mut requete = connexion
        .prepare(&format!(
            "SELECT {COLONNES} FROM references_projet WHERE ?1 IS NULL OR projet = ?1 ORDER BY numero, cree_le DESC"
        ))
        .sql()?;
    let lignes = requete
        .query_map(params![projet], ligne)
        .sql()?
        .collect::<rusqlite::Result<Vec<_>>>()
        .sql()?;
    lignes.into_iter().map(lue).collect()
}

/// Le prochain numéro du projet, pris : il ne sera jamais redonné.
fn prendre_numero(transaction: &Transaction<'_>, projet: &str) -> Result<i64, Probleme> {
    let prochain: i64 = transaction
        .query_row(
            "SELECT prochain FROM compteurs_references WHERE projet = ?1",
            params![projet],
            |rangee| rangee.get(0),
        )
        .optional()
        .sql()?
        .unwrap_or(1);
    transaction
        .execute(
            "INSERT INTO compteurs_references (projet, prochain) VALUES (?1, ?2) \
             ON CONFLICT (projet) DO UPDATE SET prochain = excluded.prochain",
            params![projet, prochain + 1],
        )
        .sql()?;
    Ok(prochain)
}

/// Écrit la fiche et ses copies cherchables (une seule source : le JSON).
pub(crate) fn ecrire(
    transaction: &Transaction<'_>,
    fiche: &Map<String, Value>,
    projet: &str,
    numero: i64,
) -> Result<(), Probleme> {
    let texte = |cle: &str| fiche.get(cle).and_then(Value::as_str).unwrap_or_default().to_string();
    let vrai = |cle: &str| fiche.get(cle).and_then(Value::as_bool).unwrap_or(false);
    transaction
        .execute(
            "INSERT INTO references_projet (id, projet, numero, sha256, nom, mime, taille, cree_le, active, prete, \
             utilisations, dernier_usage, origine, json) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, \
             ?13, ?14) ON CONFLICT (id) DO UPDATE SET projet = excluded.projet, numero = excluded.numero, \
             sha256 = excluded.sha256, nom = excluded.nom, mime = excluded.mime, taille = excluded.taille, \
             cree_le = excluded.cree_le, active = excluded.active, prete = excluded.prete, \
             utilisations = excluded.utilisations, dernier_usage = excluded.dernier_usage, \
             origine = excluded.origine, json = excluded.json",
            params![
                texte("id"),
                projet,
                numero,
                texte("sha256"),
                texte("name"),
                texte("mime"),
                fiche.get("size").and_then(Value::as_i64).unwrap_or(0),
                texte("createdAt"),
                vrai("enabled"),
                vrai("ready"),
                fiche.get("uses").and_then(Value::as_i64).unwrap_or(0),
                fiche.get("usedAt").and_then(Value::as_str),
                fiche.get("origin").and_then(Value::as_str),
                Value::Object(fiche.clone()).to_string(),
            ],
        )
        .sql()?;
    Ok(())
}

/// Toutes les références (`projet` : `None`), ou celles d'un projet, par numéro : ce que la page lit.
pub async fn lister(base: &Base, projet_choisi: Option<String>) -> Result<Vec<Value>, Probleme> {
    if let Some(projet_choisi) = &projet_choisi {
        projet(projet_choisi)?;
    }
    base.faire(move |connexion| {
        Ok(toutes(connexion, projet_choisi.as_deref())?
            .into_iter()
            .map(Ligne::vue)
            .collect())
    })
    .await
}

/// La fiche d'une référence.
pub async fn fiche(base: &Base, id: &str) -> Result<Value, Probleme> {
    let id = identifiant(id)?.to_string();
    base.faire(move |connexion| Ok(une(connexion, &id)?.vue())).await
}

/// Ce qu'un envoi annonce avant ses octets.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Annonce {
    pub nom: String,
    pub mime: String,
    /// `Content-Length`, quand la page l'a dit.
    pub longueur: Option<u64>,
    pub projet: String,
    pub origine: Option<String>,
}

/// Un fichier en train d'arriver : écrit dans le dossier de sa future référence, compté et lu en passant. Lâché
/// sans être fini (la demande coupée, l'application fermée), son dossier est retiré.
#[derive(Debug)]
pub struct Envoi {
    annonce: Annonce,
    id: String,
    dossier: PathBuf,
    fichier: Option<tokio::fs::File>,
    limite: u64,
    taille: u64,
    debut: Vec<u8>,
    empreinte: Sha256,
    fini: bool,
}

/// Commence l'envoi d'une référence dans le dossier des données `donnees`.
pub async fn commencer(donnees: &Path, annonce: Annonce) -> Result<Envoi, Probleme> {
    if !nom_valide(&annonce.nom) {
        return Err(Probleme::new(Code::NomRessourceInvalide));
    }
    projet(&annonce.projet)?;
    if annonce
        .origine
        .as_deref()
        .is_some_and(|origine| !origine_valide(origine))
    {
        return Err(Probleme::new(Code::OrigineRessourceInvalide));
    }
    let Some(extension) = extension(&annonce.mime) else {
        return Err(Probleme::new(Code::FormatRessource));
    };
    let limite = if annonce.mime.starts_with("video/") {
        LIMITE_VIDEO
    } else {
        LIMITE_IMAGE
    };
    if annonce.longueur.is_some_and(|longueur| longueur > limite) {
        return Err(Probleme::new(Code::RessourceTropVolumineuseLimites));
    }
    let racine = dossier(donnees);
    let id = uuid::Uuid::new_v4().to_string();
    let dossier = racine.join(&id);
    let preparer = {
        let racine = racine.clone();
        let dossier = dossier.clone();
        move || -> io::Result<()> {
            dossier_simple(&racine, true)?;
            fs::create_dir(&dossier)
        }
    };
    tokio::task::spawn_blocking(preparer)
        .await
        .map_err(Probleme::interne)?
        .map_err(Probleme::interne)?;
    let mut envoi = Envoi {
        annonce,
        id,
        dossier,
        fichier: None,
        limite,
        taille: 0,
        debut: Vec::new(),
        empreinte: Sha256::new(),
        fini: false,
    };
    let chemin = envoi.dossier.join(format!("source.{extension}"));
    let mut options = tokio::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    options.mode(0o600);
    envoi.fichier = Some(options.open(chemin).await.map_err(Probleme::interne)?);
    Ok(envoi)
}

impl Envoi {
    /// Un morceau du fichier.
    pub async fn ajouter(&mut self, morceau: &[u8]) -> Result<(), Probleme> {
        self.taille += morceau.len() as u64;
        if self.taille > self.limite {
            return Err(Probleme::new(Code::RessourceTropVolumineuse));
        }
        if self.debut.len() < 64 {
            let manque = 64 - self.debut.len();
            self.debut.extend_from_slice(&morceau[..manque.min(morceau.len())]);
        }
        self.empreinte.update(morceau);
        let fichier = self
            .fichier
            .as_mut()
            .ok_or_else(|| Probleme::interne("envoi déjà fermé"))?;
        fichier.write_all(morceau).await.map_err(Probleme::interne)
    }

    /// Le fichier arrivé en entier : la référence nouvelle, ou celle du même fichier déjà gardée dans ce projet
    /// (`existing`, et le dossier de l'envoi retiré).
    pub async fn finir(mut self, base: &Base) -> Result<Value, Probleme> {
        if let Some(mut fichier) = self.fichier.take() {
            fichier.flush().await.map_err(Probleme::interne)?;
            fichier.sync_all().await.map_err(Probleme::interne)?;
        }
        if self.taille == 0 || !signature(&self.debut, &self.annonce.mime) {
            return Err(Probleme::new(Code::ContenuFormatFichier));
        }
        let empreinte = hex::encode(self.empreinte.clone().finalize());
        let mut fiche = Map::new();
        fiche.insert("version".into(), json!(1));
        fiche.insert("id".into(), json!(self.id));
        fiche.insert("project".into(), json!(self.annonce.projet));
        fiche.insert("sha256".into(), json!(empreinte));
        if let Some(origine) = &self.annonce.origine {
            fiche.insert("origin".into(), json!(origine));
        }
        fiche.insert("name".into(), json!(self.annonce.nom));
        fiche.insert("mime".into(), json!(self.annonce.mime));
        fiche.insert("size".into(), json!(self.taille));
        fiche.insert("createdAt".into(), json!(instants::maintenant()));
        fiche.insert("description".into(), json!(""));
        fiche.insert("enabled".into(), json!(true));
        fiche.insert("ready".into(), json!(false));
        fiche.insert("frames".into(), json!([]));
        let projet = self.annonce.projet.clone();
        let resultat = base
            .faire(move |connexion| {
                let transaction = connexion.transaction().sql()?;
                // Le même fichier déjà gardé (et prêt) dans ce projet : cette référence, pas une seconde (déposée
                // deux fois, une image était #ref1 et #ref3).
                let jumelle = transaction
                    .query_row(
                        &format!(
                            "SELECT {COLONNES} FROM references_projet WHERE projet = ?1 AND sha256 = ?2 AND prete = 1 \
                         ORDER BY numero LIMIT 1"
                        ),
                        params![projet, empreinte],
                        ligne,
                    )
                    .optional()
                    .sql()?;
                if let Some(jumelle) = jumelle {
                    let mut vue = lue(jumelle)?.vue();
                    if let Value::Object(vue) = &mut vue {
                        vue.insert("existing".into(), json!(true));
                    }
                    return Ok((vue, true));
                }
                let numero = prendre_numero(&transaction, &projet)?;
                ecrire(&transaction, &fiche, &projet, numero)?;
                transaction.commit().sql()?;
                Ok((
                    Ligne {
                        json: fiche,
                        projet,
                        numero,
                    }
                    .vue(),
                    false,
                ))
            })
            .await;
        let (vue, jumelle) = resultat?;
        if !jumelle {
            self.fini = true;
        }
        Ok(vue)
    }
}

impl Drop for Envoi {
    fn drop(&mut self) {
        if self.fini {
            return;
        }
        drop(self.fichier.take());
        if let Err(erreur) = retirer_dossier(&self.dossier) {
            tracing::warn!("envoi de référence laissé : {} ({erreur})", self.dossier.display());
        }
    }
}

/// Ce qu'une modification peut changer.
fn patch_valide(patch: &Value) -> Option<&Map<String, Value>> {
    let patch = patch.as_object()?;
    patch
        .keys()
        .all(|cle| matches!(cle.as_str(), "description" | "enabled" | "prepared"))
        .then_some(patch)
}

/// Change la description, l'activation, ou rend prête une référence (ses images tirées par la page).
pub async fn modifier(base: &Base, donnees: &Path, id: &str, patch: &Value) -> Result<Value, Probleme> {
    let id = identifiant(id)?.to_string();
    let patch = patch_valide(patch)
        .ok_or_else(|| Probleme::new(Code::ModificationRessourceInvalide))?
        .clone();
    let dossier = dossier(donnees).join(&id);
    base.faire(move |connexion| {
        let transaction = connexion.transaction().sql()?;
        let mut ligne = une(&transaction, &id)?;
        if let Some(description) = patch.get("description") {
            let description = description
                .as_str()
                .filter(|texte| js::longueur(texte) <= 300)
                .ok_or_else(|| Probleme::new(Code::DescriptionTropLongue))?;
            ligne
                .json
                .insert("description".into(), json!(js::sans_espaces_autour(description)));
        }
        if let Some(active) = patch.get("enabled") {
            let active = active
                .as_bool()
                .ok_or_else(|| Probleme::new(Code::ActivationInvalide))?;
            ligne.json.insert("enabled".into(), json!(active));
        }
        if let Some(preparee) = patch.get("prepared") {
            preparer(&mut ligne, preparee, &dossier)?;
        }
        ecrire(&transaction, &ligne.json, &ligne.projet, ligne.numero)?;
        transaction.commit().sql()?;
        Ok(ligne.vue())
    })
    .await
}

/// Les images tirées d'une référence par la page : écrites à côté de son original, la référence prête.
fn preparer(ligne: &mut Ligne, preparee: &Value, dossier: &Path) -> Result<(), Probleme> {
    let invalide = || Probleme::new(Code::PreparationRessourceInvalide);
    let video = ligne.est_video();
    let taille = |cle: &str| js::entier(preparee.get(cle)).filter(|n| (1..=131_072).contains(n));
    let images = preparee.get("frames").and_then(Value::as_array);
    let (Some(largeur), Some(hauteur), Some(images)) = (taille("width"), taille("height"), images) else {
        return Err(invalide());
    };
    if ligne.vrai("ready") || images.is_empty() || images.len() > if video { 3 } else { 1 } {
        return Err(invalide());
    }
    let duree = js::fini(preparee.get("duration"));
    if video && !duree.is_some_and(|duree| duree > 0.0 && duree <= 86_400.0) {
        return Err(Probleme::new(Code::DureeVideoInvalide));
    }
    let mut tirees = Vec::new();
    for (rang, image) in images.iter().enumerate() {
        let temps = if video {
            let temps = js::fini(image.get("time"))
                .filter(|temps| *temps >= 0.0 && Some(*temps) <= duree)
                .ok_or_else(|| Probleme::new(Code::ImageVideoInvalide))?;
            js::nombre(temps)
        } else {
            Value::Null
        };
        let (octets, extension) = image_tiree(image.get("url"))?;
        tirees.push((format!("frame-{rang}.{extension}"), octets, temps));
    }
    for (fichier, octets, _) in &tirees {
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut ouvert = options.open(dossier.join(fichier)).map_err(Probleme::interne)?;
        io::Write::write_all(&mut ouvert, octets).map_err(Probleme::interne)?;
    }
    ligne.json.insert("width".into(), json!(largeur));
    ligne.json.insert("height".into(), json!(hauteur));
    if let Some(duree) = duree.filter(|duree| *duree != 0.0) {
        ligne.json.insert("duration".into(), js::nombre(duree));
    }
    ligne.json.insert(
        "frames".into(),
        Value::Array(
            tirees
                .into_iter()
                .map(|(file, _, time)| json!({ "file": file, "time": time }))
                .collect(),
        ),
    );
    ligne.json.insert("ready".into(), json!(true));
    Ok(())
}

/// Retire une référence : sa fiche, puis ses fichiers (des copies gardées par l'application, jamais les originaux
/// de l'utilisateur). Son numéro n'est pas redonné.
pub async fn retirer(base: &Base, donnees: &Path, id: &str) -> Result<(), Probleme> {
    let id = identifiant(id)?.to_string();
    let dossier = dossier(donnees).join(&id);
    base.faire(move |connexion| {
        // Déjà partie (« Supprimer » deux fois, ou dans deux onglets) : dite comme toute référence qui n'est plus.
        let transaction = connexion.transaction().sql()?;
        let retirees = transaction
            .execute("DELETE FROM references_projet WHERE id = ?1", params![id])
            .sql()?;
        if retirees == 0 {
            return Err(Probleme::new(Code::RessourceIntrouvable));
        }
        effacement::pour_de_bon(&transaction)?;
        transaction.commit().sql()?;
        effacement::finir(connexion);
        Ok(())
    })
    .await?;
    tokio::task::spawn_blocking(move || retirer_dossier(&dossier))
        .await
        .map_err(Probleme::interne)?
        .map_err(Probleme::interne)
}

/// Compte une utilisation de chaque référence (passée à une création, lue par le modèle) : les moins utilisées
/// quittent les premières la liste du modèle quand elle est trop longue.
pub async fn utiliser(base: &Base, ids: &[String]) -> Result<(), Probleme> {
    let mut uniques: Vec<String> = Vec::new();
    for id in ids {
        if js::est_uuid(id) && !uniques.contains(id) {
            uniques.push(id.clone());
        }
    }
    if uniques.is_empty() {
        return Ok(());
    }
    base.faire(move |connexion| {
        let transaction = connexion.transaction().sql()?;
        let maintenant = instants::maintenant();
        for id in &uniques {
            // Retirée entre-temps : rien à compter.
            let mut ligne = match une(&transaction, id) {
                Ok(ligne) => ligne,
                Err(probleme) if probleme.code == Code::RessourceIntrouvable => continue,
                Err(probleme) => return Err(probleme),
            };
            let utilisations = ligne.json.get("uses").and_then(Value::as_i64).unwrap_or(0);
            ligne.json.insert("uses".into(), json!(utilisations + 1));
            ligne.json.insert("usedAt".into(), json!(maintenant));
            ecrire(&transaction, &ligne.json, &ligne.projet, ligne.numero)?;
        }
        transaction.commit().sql()
    })
    .await
}

/// Un projet supprimé : ses références vont dans `vers` (Conversations) avec ses conversations, numérotées là après
/// celles qui y sont, dans l'ordre qu'elles avaient.
pub async fn deplacer_projet(base: &Base, de: &str, vers: &str) -> Result<(), Probleme> {
    let de = projet(de)?.to_string();
    let vers = projet(vers)?.to_string();
    if de == vers {
        return Ok(());
    }
    base.faire(move |connexion| {
        let transaction = connexion.transaction().sql()?;
        for ligne in toutes(&transaction, Some(&de))? {
            let mut fiche = ligne.json;
            fiche.insert("project".into(), json!(vers));
            let numero = prendre_numero(&transaction, &vers)?;
            ecrire(&transaction, &fiche, &vers, numero)?;
        }
        transaction
            .execute("DELETE FROM compteurs_references WHERE projet = ?1", params![de])
            .sql()?;
        transaction.commit().sql()
    })
    .await
}

/// Une référence telle que le modèle d'une conversation de son projet la connaît, avec combien elle a servi.
#[derive(Debug, Clone, PartialEq)]
pub struct Article {
    /// Ce que le modèle en lit : id, reference, label, name, description, type, width, height, et pour une vidéo
    /// duration et frameTimes.
    pub montre: Map<String, Value>,
    pub utilisations: i64,
    /// Sa dernière utilisation, ou son arrivée.
    pub dernier_usage: String,
}

impl Article {
    pub fn id(&self) -> &str {
        self.montre.get("id").and_then(Value::as_str).unwrap_or_default()
    }

    pub fn numero(&self) -> i64 {
        self.montre.get("reference").and_then(Value::as_i64).unwrap_or(0)
    }

    pub fn est_image(&self) -> bool {
        self.montre.get("type").and_then(Value::as_str) == Some("image")
    }

    /// L'article tel que `catalog` le rendait, utilisations comprises.
    pub fn entier(&self) -> Value {
        let mut tout = self.montre.clone();
        tout.insert("uses".into(), json!(self.utilisations));
        tout.insert("usedAt".into(), json!(self.dernier_usage));
        Value::Object(tout)
    }
}

fn article(ligne: Ligne) -> Article {
    let video = ligne.est_video();
    let mut montre = Map::new();
    montre.insert("id".into(), ligne.json.get("id").cloned().unwrap_or(Value::Null));
    montre.insert("reference".into(), json!(ligne.numero));
    montre.insert("label".into(), json!(format!("#ref{}", ligne.numero)));
    for cle in ["name", "description"] {
        montre.insert(cle.into(), ligne.json.get(cle).cloned().unwrap_or(Value::Null));
    }
    montre.insert("type".into(), json!(if video { "video" } else { "image" }));
    for cle in ["width", "height"] {
        if let Some(valeur) = ligne.json.get(cle) {
            montre.insert(cle.into(), valeur.clone());
        }
    }
    let duree = ligne
        .json
        .get("duration")
        .filter(|duree| duree.as_f64().is_some_and(|d| d != 0.0));
    if let Some(duree) = duree {
        montre.insert("duration".into(), duree.clone());
        let temps = ligne
            .json
            .get("frames")
            .and_then(Value::as_array)
            .map(|images| {
                images
                    .iter()
                    .map(|image| image.get("time").cloned().unwrap_or(Value::Null))
                    .collect()
            })
            .unwrap_or_default();
        montre.insert("frameTimes".into(), Value::Array(temps));
    }
    let dernier_usage = [ligne.texte("usedAt"), ligne.texte("createdAt")]
        .into_iter()
        .find(|texte| !texte.is_empty())
        .unwrap_or_default()
        .to_string();
    Article {
        montre,
        utilisations: ligne.json.get("uses").and_then(Value::as_i64).unwrap_or(0),
        dernier_usage,
    }
}

/// Les références actives et prêtes d'un projet, telles que le modèle les connaît, par numéro.
pub async fn catalogue(base: &Base, projet_choisi: &str) -> Result<Vec<Article>, Probleme> {
    let projet_choisi = projet(projet_choisi)?.to_string();
    base.faire(move |connexion| {
        Ok(toutes(connexion, Some(&projet_choisi))?
            .into_iter()
            .filter(|ligne| ligne.vrai("enabled") && ligne.vrai("ready"))
            .map(article)
            .collect())
    })
    .await
}

/// La liste lue par le modèle (`shownCatalog`). Trop longue pour `budget` caractères : les moins utilisées la
/// quittent une à une, autant qu'il faut ; entre deux aussi utilisées, celle dont le dernier usage (ou l'arrivée)
/// est le plus ancien. Celles que le dernier message nomme (`cites`, leurs numéros) restent toujours.
pub fn catalogue_montre(catalogue: &[Article], cites: &[i64], budget: usize) -> Vec<Article> {
    let mesure = |articles: &[&Article]| {
        js::longueur_json(&Value::Array(
            articles
                .iter()
                .map(|article| Value::Object(article.montre.clone()))
                .collect(),
        ))
    };
    let mut gardes: Vec<&Article> = catalogue.iter().collect();
    let mut partants: Vec<&Article> = catalogue
        .iter()
        .filter(|article| !cites.contains(&article.numero()))
        .collect();
    partants.sort_by(|a, b| {
        a.utilisations
            .cmp(&b.utilisations)
            .then_with(|| a.dernier_usage.cmp(&b.dernier_usage))
    });
    let mut partants = partants.into_iter();
    while mesure(&gardes) > budget {
        let Some(partant) = partants.next() else {
            break;
        };
        gardes.retain(|article| !std::ptr::eq(*article, partant));
    }
    gardes.into_iter().cloned().collect()
}

/// Trop de références dans le projet pour la liste du modèle : les moins utilisées sont retirées du disque, autant
/// qu'il faut (des copies gardées par l'application ; l'utilisateur l'a demandé). Celles que son dernier message
/// nomme restent. Rend celles qui sont parties (id, label, name) : la page le dit.
pub async fn ranger(
    base: &Base,
    donnees: &Path,
    projet_choisi: &str,
    cites: &[i64],
    budget: usize,
) -> Result<Vec<Value>, Probleme> {
    let tout = catalogue(base, projet_choisi).await?;
    let gardes: HashSet<String> = catalogue_montre(&tout, cites, budget)
        .iter()
        .map(|article| article.id().to_string())
        .collect();
    let mut partis = Vec::new();
    for article in tout.iter().filter(|article| !gardes.contains(article.id())) {
        retirer(base, donnees, article.id()).await?;
        partis.push(json!({
            "id": article.id(),
            "label": article.montre.get("label").cloned().unwrap_or(Value::Null),
            "name": article.montre.get("name").cloned().unwrap_or(Value::Null),
        }));
    }
    Ok(partis)
}

/// Une référence prête et active, ou le refus qui la dit indisponible.
pub async fn active(base: &Base, id: &str) -> Result<Value, Probleme> {
    let vue = fiche(base, id).await?;
    let prete = vue.get("ready").and_then(Value::as_bool) == Some(true);
    let allumee = vue.get("enabled").and_then(Value::as_bool) == Some(true);
    if !prete || !allumee {
        return Err(Probleme::new(Code::RessourceInactive));
    }
    Ok(vue)
}

/// Une référence active avec ses images, en adresses `data:` : ce que le modèle regarde.
pub async fn lire_active(base: &Base, donnees: &Path, id: &str) -> Result<Value, Probleme> {
    let mut vue = active(base, id).await?;
    let dossier = dossier(donnees).join(identifiant(id)?);
    let images = vue.get("frames").and_then(Value::as_array).cloned().unwrap_or_default();
    let lues = tokio::task::spawn_blocking(move || -> Result<Vec<Value>, Probleme> {
        images
            .iter()
            .map(|image| {
                let fichier = image.get("file").and_then(Value::as_str).unwrap_or_default();
                let chemin = dossier.join(fichier);
                fichier_sur(&chemin, 5 * 1024 * 1024).map_err(|_| Probleme::new(Code::FichierRessourceNonSur))?;
                let octets = fs::read(&chemin).map_err(Probleme::interne)?;
                let format = if fichier.ends_with(".png") { "png" } else { "jpeg" };
                Ok(json!({
                    "time": image.get("time").cloned().unwrap_or(Value::Null),
                    "url": format!("data:image/{format};base64,{}", BASE64.encode(octets)),
                }))
            })
            .collect()
    })
    .await
    .map_err(Probleme::interne)??;
    if let Value::Object(vue) = &mut vue {
        vue.insert("frames".into(), Value::Array(lues));
    }
    Ok(vue)
}

/// Les identifiants des références actives d'un projet dont le fichier a l'une de ces empreintes : les images que
/// l'utilisateur a jointes à un message, gardées chacune comme référence quand elle a été jointe.
pub async fn jointes(base: &Base, projet_choisi: &str, empreintes: &[String]) -> Result<Vec<String>, Probleme> {
    if empreintes.is_empty() {
        return Ok(Vec::new());
    }
    let projet_choisi = projet(projet_choisi)?.to_string();
    let voulues: HashSet<String> = empreintes.iter().cloned().collect();
    base.faire(move |connexion| {
        Ok(toutes(connexion, Some(&projet_choisi))?
            .into_iter()
            .filter(|ligne| ligne.vrai("enabled") && ligne.vrai("ready") && voulues.contains(ligne.texte("sha256")))
            .map(|ligne| ligne.texte("id").to_string())
            .collect())
    })
    .await
}

/// Ce qu'une adresse de média sert d'une référence.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Partie {
    /// Le fichier envoyé, tel quel.
    Original,
    /// Sa première image tirée.
    Apercu,
}

impl Partie {
    pub fn depuis(nom: &str) -> Option<Partie> {
        match nom {
            "original" => Some(Partie::Original),
            "preview" => Some(Partie::Apercu),
            _ => None,
        }
    }

    pub fn nom(self) -> &'static str {
        match self {
            Partie::Original => "original",
            Partie::Apercu => "preview",
        }
    }
}

/// Un fichier d'une référence à servir.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Media {
    pub chemin: PathBuf,
    pub mime: String,
    pub nom: String,
}

/// Le fichier d'une partie d'une référence, vérifié (un fichier ordinaire, pas un lien).
pub async fn media(base: &Base, donnees: &Path, id: &str, partie: Partie) -> Result<Media, Probleme> {
    let vue = fiche(base, id).await?;
    let texte = |cle: &str| vue.get(cle).and_then(Value::as_str).unwrap_or_default().to_string();
    let (fichier, mime) = match partie {
        Partie::Original => {
            let mime = texte("mime");
            let extension = extension(&mime).ok_or_else(|| Probleme::interne("format de référence inconnu"))?;
            (format!("source.{extension}"), mime)
        }
        Partie::Apercu => {
            let premiere = vue
                .get("frames")
                .and_then(Value::as_array)
                .and_then(|images| images.first())
                .and_then(|image| image.get("file"))
                .and_then(Value::as_str)
                .ok_or_else(|| Probleme::new(Code::ApercuIntrouvable))?;
            let mime = if premiere.ends_with(".png") {
                "image/png"
            } else {
                "image/jpeg"
            };
            (premiere.to_string(), mime.to_string())
        }
    };
    let chemin = dossier(donnees).join(identifiant(id)?).join(fichier);
    let verifie = chemin.clone();
    tokio::task::spawn_blocking(move || fichier_sur(&verifie, u64::MAX))
        .await
        .map_err(Probleme::interne)?
        .map_err(|erreur| {
            if erreur.kind() == io::ErrorKind::NotFound {
                Probleme::new(Code::RessourceIntrouvable)
            } else {
                Probleme::new(Code::FichierRessourceNonSur)
            }
        })?;
    Ok(Media {
        chemin,
        mime,
        nom: texte("name"),
    })
}

/// Une image que l'application a faite elle-même (la première ou la dernière image d'une vidéo) gardée comme
/// référence ordinaire de `projet`, prête aussitôt : `octets` son PNG en entier, `apercu` la petite copie gardée
/// pour le modèle et la page (une adresse `data:`). La même image déjà gardée revient telle qu'elle est (`existing`).
pub async fn garder_image(base: &Base, donnees: &Path, image: ImageFaite<'_>) -> Result<Value, Probleme> {
    let ImageFaite {
        projet: projet_choisi,
        nom,
        origine,
        octets,
        apercu,
        largeur,
        hauteur,
    } = image;
    let mut envoi = commencer(
        donnees,
        Annonce {
            nom: nom.to_string(),
            mime: "image/png".into(),
            longueur: Some(octets.len() as u64),
            projet: projet_choisi.to_string(),
            origine: Some(origine.to_string()),
        },
    )
    .await?;
    envoi.ajouter(octets).await?;
    let gardee = envoi.finir(base).await?;
    if gardee.get("existing").is_some() {
        return Ok(gardee);
    }
    let id = gardee.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
    let preparee =
        json!({ "prepared": { "width": largeur, "height": hauteur, "frames": [{ "url": apercu, "time": null }] } });
    match modifier(base, donnees, &id, &preparee).await {
        Ok(vue) => Ok(vue),
        Err(probleme) => {
            // Jamais à moitié faite : une référence qui n'est pas prête, personne ne peut s'en servir ni la voir.
            if let Err(autre) = retirer(base, donnees, &id).await {
                tracing::warn!("référence à moitié faite laissée : {autre}");
            }
            Err(probleme)
        }
    }
}

/// Une image faite par l'application, à garder comme référence (`garder_image`).
#[derive(Debug, Clone, Copy)]
pub struct ImageFaite<'a> {
    pub projet: &'a str,
    pub nom: &'a str,
    pub origine: &'a str,
    pub octets: &'a [u8],
    pub apercu: &'a str,
    pub largeur: u32,
    pub hauteur: u32,
}

/// La référence de `projet` tirée de `origine` (`garder_image`), prête et active, ou rien.
pub async fn image_de(base: &Base, projet_choisi: &str, origine: &str) -> Result<Option<Value>, Probleme> {
    Ok(lister(base, Some(projet_choisi.to_string()))
        .await?
        .into_iter()
        .find(|vue| {
            vue.get("origin").and_then(Value::as_str) == Some(origine)
                && vue.get("ready").and_then(Value::as_bool) == Some(true)
                && vue.get("enabled").and_then(Value::as_bool) == Some(true)
        }))
}

/// Les références tirées des prises effacées pour de bon (leur origine commence par l'un de ces préfixes,
/// « take/<conversation>/<création>/<sortie>/ ») : retirées avec elles.
pub async fn retirer_par_origines(base: &Base, donnees: &Path, prefixes: &[String]) -> Result<usize, Probleme> {
    let mut retirees = 0;
    for vue in lister(base, None).await? {
        let origine = vue.get("origin").and_then(Value::as_str).unwrap_or_default();
        if origine.is_empty() || !prefixes.iter().any(|prefixe| origine.starts_with(prefixe.as_str())) {
            continue;
        }
        let id = vue.get("id").and_then(Value::as_str).unwrap_or_default();
        match retirer(base, donnees, id).await {
            Ok(()) => retirees += 1,
            Err(probleme) => tracing::warn!("référence non effacée : {probleme}"),
        }
    }
    Ok(retirees)
}

#[cfg(test)]
mod essais;
