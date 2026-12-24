//! Une création cloud, de la proposition à la prise : son prix et son accord, son envoi noté au registre avant de
//! partir, son suivi, son fichier rangé comme une prise ordinaire avec sa fiche.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use futures_util::future::BoxFuture;
use moodix_core::file::{Acces, Demande as DemandeDePlace, Genre, Lieu, Place, Politique, Refus};
use moodix_core::{Annulation, Code, Probleme};
use moodix_store::js::{entier, nombre, sans_espaces_autour};
use moodix_store::medias::nom_de_creation;
use moodix_store::reglages::{self, Cle};
use moodix_store::{image_taille, preferences, prises};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

use crate::etapes::Phase;

use super::modele::{Compte, Demande, Estimation, Fichier, Fichiers, Media, ModeleDistant, Role, Verbe};
use super::nombres::{au_dixieme, dollars, nombre_lu};
use super::service::{Echec, Envoye, Fait, Panne, Rendu, Suivi, chaine};
use super::table::{self, Entree, cloud_name, cloud_workflow_id};
use super::{Distant, Etape, choix, depassement, estimer, libelle_du_prix, registre, registre_de_cote, tenir, vrai};

/// Un accord vaut quinze minutes.
pub const ACCORD_VALIDITE: Duration = Duration::from_secs(15 * 60);
/// Jamais plus de propositions cloud gardées à la fois.
const PROPOSITIONS_MAX: usize = 32;
const EXTENSIONS: [(&str, &str); 9] = [
    ("image/png", "png"),
    ("image/jpeg", "jpg"),
    ("image/webp", "webp"),
    ("video/mp4", "mp4"),
    ("video/webm", "webm"),
    ("audio/wav", "wav"),
    ("audio/x-wav", "wav"),
    ("audio/wave", "wav"),
    ("audio/mpeg", "mp3"),
];

/// Les entrées données, place par place (les objets de l'appel).
pub type Places = Vec<(Role, Vec<Value>)>;

/// Une entrée d'une demande à lire de cet ordinateur.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SourceEntree {
    /// Une pièce jointe de la conversation (`original-<empreinte>.png`).
    PieceJointe(String),
    /// Une sortie d'une prise.
    Sortie {
        id: String,
        rang: u64,
        conversation: Option<String>,
    },
    /// Une référence du projet.
    Reference(String),
}

/// Où lire les entrées (la conduite des créations le donne : pièces jointes, prises, références).
pub trait Sources: Send + Sync {
    fn lire<'a>(&'a self, source: &'a SourceEntree, conversation: &'a str) -> BoxFuture<'a, Result<Fichier, Probleme>>;
}

/// Le prix accordé.
#[derive(Debug, Clone, PartialEq)]
pub struct PrixAccorde {
    pub usd: f64,
    pub max: bool,
    pub detail: String,
    pub libelle: String,
}

impl PrixAccorde {
    fn de(estimation: &Estimation, media: Media, demande: &Demande) -> PrixAccorde {
        PrixAccorde {
            usd: estimation.usd,
            max: estimation.max,
            detail: estimation.detail.clone(),
            libelle: libelle_du_prix(estimation, media, demande),
        }
    }
}

/// Ce qu'une proposition cloud garde : sa demande, son prix, son accord.
#[derive(Debug, Clone)]
pub struct Nuage {
    pub entree: String,
    pub nom: String,
    pub compte: Compte,
    pub modele: String,
    pub media: Media,
    pub demande: Demande,
    pub sources: Places,
    pub prix: PrixAccorde,
    pub limites: Vec<String>,
    /// Le jeton de l'accord de cette demande, à ce prix.
    pub accord: String,
    pub empreinte: String,
}

impl Nuage {
    fn empreinte(&self) -> String {
        let mut tout = match self.demande.json() {
            Value::Object(tout) => tout,
            autre @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_)) => {
                Map::from_iter([("demande".to_owned(), autre)])
            }
        };
        tout.insert("account".into(), json!(self.compte.id()));
        tout.insert("providerModel".into(), json!(self.modele));
        tout.insert("usd".into(), nombre(self.prix.usd));
        hex::encode(Sha256::digest(Value::Object(tout).to_string().as_bytes()))
    }
}

/// Une proposition cloud qui attend « Générer ».
#[derive(Debug, Clone)]
pub struct Proposition {
    pub nuage: Nuage,
    /// Le modèle tel que son service le dit : ses formats, ses durées, son prix.
    pub modele: ModeleDistant,
    /// L'appel d'outil qui l'a demandée (`{ id, function: { name, arguments } }`).
    pub appel: Value,
    pub conversation: String,
    pub tour: Option<String>,
    /// Les messages de la conversation (ses images jointes).
    pub messages: Value,
    pub cree: Instant,
    /// Le jeton de cette proposition.
    pub jeton: String,
    pub notes: Vec<String>,
    /// Celles qui disent un format ou une durée pas faits : elles partent quand l'utilisateur les change.
    pub ecarts: Vec<String>,
    /// Ce que l'utilisateur a changé sur sa carte, dans l'ordre.
    pub modifs: Vec<Value>,
}

/// Ce qu'on demande d'une proposition.
#[derive(Debug, Clone, Default)]
pub struct Proposer {
    pub appel: Value,
    pub arguments: Map<String, Value>,
    pub notes: Vec<String>,
    pub conversation: String,
    pub tour: Option<String>,
    pub messages: Value,
    /// Les références que l'utilisateur nomme : `(id, « #ref2 »)`.
    pub citees: Vec<(String, String)>,
}

/// Ce que « Générer » envoie.
#[derive(Debug, Clone, Default)]
pub struct Generer {
    pub requete: String,
    pub permission: Option<String>,
    pub jeton: Option<String>,
    pub accord: Option<Value>,
    pub onglet: String,
    /// La limite de générations de ce message est atteinte (la conduite des créations la compte).
    pub tour_plein: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EtatTravail {
    Verification,
    Creation,
    Fait,
    Erreur,
    Arrete,
}

impl EtatTravail {
    pub fn nom(self) -> &'static str {
        match self {
            EtatTravail::Verification => "checking",
            EtatTravail::Creation => "generating",
            EtatTravail::Fait => "done",
            EtatTravail::Erreur => "error",
            EtatTravail::Arrete => "cancelled",
        }
    }

    pub fn fini(self) -> bool {
        match self {
            EtatTravail::Fait | EtatTravail::Erreur | EtatTravail::Arrete => true,
            EtatTravail::Verification | EtatTravail::Creation => false,
        }
    }
}

/// La création cloud en cours ou la dernière : ce que toute page suit.
#[derive(Debug, Clone)]
pub struct Travail {
    pub id: String,
    pub requete: String,
    pub etat: EtatTravail,
    pub progression: String,
    pub conversation: String,
    pub media: Media,
    pub nom: String,
    pub appel: Option<String>,
    /// Son compte et son prix, que toute page dit en la suivant.
    pub cloud: Map<String, Value>,
    pub onglet: Option<String>,
    pub debut: i64,
    pub fin: Option<i64>,
    pub fiche: Option<Value>,
    pub erreur: Option<String>,
    annulation: Annulation,
}

impl Travail {
    /// Ce que la page lit (`ToolRuntime.status`).
    pub fn vue(&self, maintenant: i64) -> Value {
        let mut vue = Map::new();
        vue.insert("id".into(), json!(self.id));
        vue.insert("state".into(), json!(self.etat.nom()));
        vue.insert("progress".into(), json!(self.progression));
        let phase = match self.etat {
            EtatTravail::Verification => Phase::Chargement,
            EtatTravail::Creation => Phase::Creation,
            EtatTravail::Fait | EtatTravail::Erreur | EtatTravail::Arrete => Phase::Fin,
        };
        vue.insert("phase".into(), json!(phase.nom()));
        vue.insert("fraction".into(), Value::Null);
        if let Some(erreur) = &self.erreur {
            vue.insert("error".into(), json!(erreur));
        }
        if let Some(fiche) = &self.fiche {
            vue.insert("record".into(), fiche.clone());
        }
        vue.insert("blocked".into(), json!(false));
        vue.insert(
            "elapsed".into(),
            json!({
                "ms": (self.fin.unwrap_or(maintenant) - self.debut).max(0),
                "running": self.fin.is_none() && !self.etat.fini(),
            }),
        );
        vue.insert("conversationId".into(), json!(self.conversation));
        vue.insert("media".into(), json!(self.media.nom()));
        vue.insert("workflowName".into(), json!(self.nom));
        if let Some(appel) = &self.appel {
            vue.insert("callId".into(), json!(appel));
        }
        vue.insert("cloud".into(), Value::Object(self.cloud.clone()));
        if let Some(onglet) = &self.onglet {
            vue.insert("owner".into(), json!(onglet));
        }
        Value::Object(vue)
    }
}

/// `chatImageParts` : les images jointes par l'utilisateur, dans l'ordre.
pub fn images_jointes(messages: &Value) -> Vec<&Value> {
    messages
        .as_array()
        .into_iter()
        .flatten()
        .filter(|message| message.get("role") == Some(&json!("user")) && !vrai(message.get("internal")))
        .flat_map(|message| message.get("content").and_then(Value::as_array).into_iter().flatten())
        .filter(|partie| partie.get("type") == Some(&json!("image_url")))
        .collect()
}

/// `original-<64 hexadécimaux>.(png|jpg|webp)`.
fn piece_jointe(nom: &str) -> bool {
    let Some(reste) = nom.strip_prefix("original-") else {
        return false;
    };
    let Some((empreinte, extension)) = reste.split_once('.') else {
        return false;
    };
    empreinte.len() == 64
        && empreinte
            .bytes()
            .all(|octet| octet.is_ascii_digit() || (b'a'..=b'f').contains(&octet))
        && matches!(extension, "png" | "jpg" | "webp")
}

/// `data:image/…;base64,…`.
fn image_data(adresse: &str) -> Option<Fichier> {
    let reste = adresse
        .get(..5)
        .filter(|debut| debut.eq_ignore_ascii_case("data:"))
        .map(|_| &adresse[5..])?;
    let (mime, donnees) = reste.split_once(";base64,").or_else(|| {
        let bas = reste.to_ascii_lowercase();
        bas.find(";base64,").map(|rang| (&reste[..rang], &reste[rang + 8..]))
    })?;
    let genre = mime.get(..6).filter(|debut| debut.eq_ignore_ascii_case("image/"))?;
    let reste_du_mime = &mime[genre.len()..];
    if reste_du_mime.is_empty()
        || !reste_du_mime
            .bytes()
            .all(|octet| octet.is_ascii_alphabetic() || matches!(octet, b'+' | b'.' | b'-'))
        || donnees.is_empty()
    {
        return None;
    }
    Some(Fichier {
        octets: super::service::base64_lu(donnees),
        mime: mime.to_owned(),
    })
}

/// Ce que la carte d'une proposition dit de l'intention de l'appel.
fn intention(appel: &Value) -> String {
    let arguments = appel
        .pointer("/function/arguments")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let arguments = if arguments.is_empty() { "{}" } else { arguments };
    moodix_core::json::lire(arguments.as_bytes())
        .ok()
        .and_then(|lus| lus.get("intention").and_then(Value::as_str).map(str::to_owned))
        .unwrap_or_default()
}

/// `Number(valeur)` pour une durée demandée : un nombre, ou un texte qui en est un ; NaN sinon.
fn nombre_demande(valeur: Option<&Value>) -> f64 {
    match valeur {
        Some(Value::Null) => 0.0,
        Some(Value::Bool(vrai)) => f64::from(u8::from(*vrai)),
        Some(Value::Number(_) | Value::String(_)) => nombre_lu(valeur).unwrap_or(f64::NAN),
        Some(Value::Array(_) | Value::Object(_)) | None => f64::NAN,
    }
}

/// Le plus proche de `voulue` dans `liste` (le premier à égalité).
fn plus_proche(liste: &[f64], voulue: f64) -> f64 {
    liste[1..].iter().fold(liste[0], |mieux, valeur| {
        if (valeur - voulue).abs() < (mieux - voulue).abs() {
            *valeur
        } else {
            mieux
        }
    })
}

/// La demande telle qu'elle part : prompt, durée (une de celles du modèle), format, entrées (comptées), et ce que le
/// modèle ne fait pas de ce qui est demandé, dit sur la carte.
pub fn demande_de(
    verbe: Verbe,
    arguments: &Map<String, Value>,
    modele: &ModeleDistant,
) -> (Demande, Places, Vec<String>) {
    let usage = modele.usage(verbe);
    let durees = usage.and_then(|usage| usage.durees.as_ref());
    let demandee = nombre_demande(arguments.get("duration"));
    let donnee = demandee.is_finite() && demandee > 0.0;
    let mut secondes = None;
    if let (Media::Video, Some(durees)) = (modele.media, durees) {
        let liste = durees.liste.as_ref();
        let voulue = if donnee {
            demandee
        } else if liste.is_some_and(|liste| liste.contains(&5.0)) {
            5.0
        } else {
            durees.min.max(5.0)
        };
        secondes = Some(match liste.filter(|liste| !liste.is_empty()) {
            Some(liste) => plus_proche(liste, voulue),
            None => durees.max.min(durees.min.max(moodix_store::js::arrondi(voulue))),
        });
    }
    // Un son qui dit ses durées : la plus longue, celle qui est envoyée et qui fait son prix.
    if let (Media::Audio, Some(durees)) = (modele.media, durees) {
        secondes = Some(
            durees
                .max
                .min(durees.min.max(if donnee { demandee } else { durees.max })),
        );
    }
    // La résolution choisie une fois, ici : le prix et l'envoi lisent la même.
    let resolutions = usage.map(|usage| usage.resolutions.liste()).unwrap_or_default();
    let resolution = resolutions.first().map(|premiere| {
        if resolutions.iter().any(|resolution| resolution == "720p") {
            "720p".to_owned()
        } else {
            premiere.clone()
        }
    });
    let mut sources = Vec::new();
    for role in verbe.roles() {
        let Some(valeur) = arguments.get(role.nom()).filter(|valeur| !valeur.is_null()) else {
            continue;
        };
        let liste: Vec<Value> = match valeur {
            Value::Array(liste) => liste.iter().filter(|element| element.is_object()).cloned().collect(),
            Value::Object(_) => vec![valeur.clone()],
            Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Null => Vec::new(),
        };
        sources.push((*role, liste));
    }
    let nom = cloud_name(&modele.nom);
    let mut notes = Vec::new();
    let ratio = arguments
        .get("format")
        .and_then(Value::as_str)
        .filter(|ratio| !ratio.is_empty());
    let formats = usage.and_then(|usage| usage.formats.as_ref());
    let ratio_pris = ratio.filter(|ratio| formats.is_none_or(|formats| formats.iter().any(|format| format == ratio)));
    let formats = formats.map(Vec::as_slice).unwrap_or_default();
    // Une vidéo part toujours avec le format de son prix : sans format envoyé, le service prend le sien.
    let repli = (modele.media == Media::Video && !formats.is_empty()).then(|| {
        if formats.iter().any(|format| format == "16:9") {
            "16:9".to_owned()
        } else {
            formats[0].clone()
        }
    });
    let format = ratio_pris.map(str::to_owned).or(repli);
    if let Some(secondes) = secondes
        && donnee
        && (secondes - demandee).abs() > 0.05
    {
        notes.push(format!(
            "{nom} ne fait pas {} s : la proposition est de {} s.",
            au_dixieme(demandee),
            au_dixieme(secondes)
        ));
    }
    if let Some(ratio) = ratio
        && ratio_pris.is_none()
    {
        notes.push(match &format {
            Some(format) => format!("{nom} ne fait pas le format {ratio} : la proposition est en {format}."),
            None => format!("{nom} ne fait pas le format {ratio} : il garde le sien."),
        });
    }
    let demande = Demande {
        verbe,
        prompt: sans_espaces_autour(&chaine(arguments.get("prompt"))).to_owned(),
        secondes,
        resolution,
        format,
        graine: entier(arguments.get("seed")),
        son: true,
        entrees: sources.iter().map(|(role, liste)| (*role, liste.len())).collect(),
    };
    (demande, sources, notes)
}

/// La phrase des images nommées qui ne partent pas (`citedNote`).
fn note_citees(laissees: &[(String, String)], modele: &str, aucune: bool) -> String {
    let plusieurs = laissees.len() > 1;
    let noms: Vec<&str> = laissees.iter().map(|(_, nom)| nom.as_str()).collect();
    let liste = if plusieurs {
        format!("{} et {}", noms[..noms.len() - 1].join(", "), noms[noms.len() - 1])
    } else {
        noms.first().copied().unwrap_or_default().to_owned()
    };
    let la = if plusieurs { "les" } else { "la" };
    let pourquoi = if aucune {
        format!(" : {modele} ne prend pas d’image")
    } else {
        format!(
            " : {modele} n’a pas de place pour {} avec les autres entrées",
            if plusieurs { "elles" } else { "elle" }
        )
    };
    format!(
        "{liste} {}{pourquoi}. Le générateur ne {la} verra pas, seul le prompt peut {la} décrire.",
        if plusieurs {
            "ne sont pas transmises"
        } else {
            "n’est pas transmise"
        }
    )
}

/// Retire les fichiers déjà écrits à mesure d'un résultat abandonné.
pub fn retirer_rendus(fichiers: &[super::service::FichierRendu]) {
    for fichier in fichiers {
        if let Rendu::Chemin(chemin) = &fichier.rendu {
            let _ = std::fs::remove_file(chemin);
        }
    }
}

/// Pourquoi une création n'est pas allée au bout.
pub(super) enum Fin {
    /// Dit tel quel.
    Dit(Probleme),
    /// « La création CLOUD a échoué : … ».
    Echec(Probleme),
    Arret,
}

/// Ce que le rangement d'une prise demande.
pub(super) struct Rangement<'a> {
    pub id: &'a str,
    pub nom: &'a str,
    pub media: Media,
    pub entree: &'a str,
    pub compte: Compte,
    pub modele: &'a str,
    pub prix: f64,
    pub prix_max: bool,
    pub prompt: &'a str,
    pub secondes: Option<f64>,
    pub format: Option<&'a str>,
    pub roles: Vec<Role>,
    pub conversation: &'a str,
    pub appel: Option<&'a str>,
    pub notes: &'a [String],
    pub duree_ms: i64,
}

impl Distant {
    fn sources(&self) -> Option<Arc<dyn Sources>> {
        tenir(&self.sources).clone()
    }

    /// Une proposition cloud : rangée avec son prix et son accord à donner ; rendue sous la forme d'une proposition
    /// locale, avec `cloud`.
    pub async fn proposer(self: &Arc<Self>, entree: &Entree, demande: Proposer) -> Result<Value, Probleme> {
        if !self.cree().await? {
            return Err(Probleme::new(Code::CloudAucunCompte));
        }
        let nom_verbe = demande
            .appel
            .pointer("/function/name")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let Some(verbe) = Verbe::depuis(nom_verbe) else {
            return Err(
                Probleme::new(Code::CloudRienPropose).avec("raison", format!("{} ne fait pas cela", entree.nom))
            );
        };
        // Une image tirée d'une vidéo ne part pas encore en cloud : refusée avant le prix, pas après.
        for role in verbe.roles() {
            let valeur = demande.arguments.get(role.nom());
            let elements: Vec<&Value> = match valeur {
                Some(Value::Array(liste)) => liste.iter().collect(),
                Some(autre) => vec![autre],
                None => Vec::new(),
            };
            if elements.iter().any(|element| element.get("frame").is_some()) {
                return Err(Probleme::new(Code::CloudImageDeVideo));
            }
        }
        let Some(route) = self.route_de(entree).await? else {
            return Err(Probleme::new(Code::CloudAucunCompteNeDonne).avec("modele", &entree.nom));
        };
        let modele = self.modele_de(route.compte, &route.modele).await?;
        let (requete, sources, dits) = demande_de(verbe, &demande.arguments, &modele);
        if requete.prompt.is_empty() {
            return Err(Probleme::new(Code::CloudIlFautUnPrompt));
        }
        // Le garde-fou encore, sur le modèle lu en entier : jamais avec une entrée qu'il ne prend pas.
        let donne = table::donne_en_images(verbe, &demande.arguments);
        if let Some(refus) = table::refus(&entree.nom, true, modele.usage(verbe), &donne) {
            return Err(Probleme::new(Code::CloudRienPropose).avec("raison", refus));
        }
        let Some(estimation) = super::modele::prix_reel(estimer(&modele, &requete)) else {
            return Err(Probleme::new(Code::CloudPrixNonPublie).avec("modele", &entree.nom));
        };
        let reglages = self.reglages().await?;
        let totaux = registre::totaux(&self.base, self.maintenant()).await?;
        if let Some(de_cote) = &totaux.de_cote {
            return Err(registre_de_cote(de_cote));
        }
        let mois = totaux.compte(route.compte.id()).mois;
        if let Some(plafond) = reglages.plafond(route.compte)
            && mois + estimation.usd > plafond + 1e-9
        {
            return Err(Probleme::new(Code::CloudPlafondAtteintProposition)
                .avec("plafond", dollars(plafond))
                .avec("compte", route.compte.nom())
                .avec("mois", dollars(mois))
                .avec("prix", dollars(estimation.usd)));
        }
        let mut nuage = Nuage {
            entree: entree.id.clone(),
            nom: entree.nom.clone(),
            compte: route.compte,
            modele: route.modele.clone(),
            media: modele.media,
            prix: PrixAccorde::de(&estimation, modele.media, &requete),
            demande: requete,
            sources,
            // Ce que dit le compte qui crée, pas l'union de tous ses comptes.
            limites: if modele.limites.is_empty() {
                entree.limites.clone()
            } else {
                modele.limites.clone()
            },
            accord: uuid::Uuid::new_v4().to_string(),
            empreinte: String::new(),
        };
        nuage.empreinte = nuage.empreinte();
        // Rien de laissé de côté sans le dire : une série demandée, les images nommées que la demande ne passe pas.
        let mut dit = Vec::new();
        if let Some(serie) = demande
            .arguments
            .get("series")
            .and_then(Value::as_array)
            .filter(|serie| !serie.is_empty())
        {
            dit.push(format!(
                "En CLOUD, une création à la fois : seule la première image est proposée ; les {} autres se demandent \
                 ensuite, chacune avec son prix.",
                serie.len()
            ));
        }
        let tous: Vec<&Value> = nuage.sources.iter().flat_map(|(_, liste)| liste).collect();
        let passees: Vec<String> = tous
            .iter()
            .filter_map(|source| source.get("resource"))
            .map(|id| chaine(Some(id)))
            .collect();
        let laissees: Vec<(String, String)> = if tous.iter().any(|source| source.get("image").is_some()) {
            Vec::new()
        } else {
            demande
                .citees
                .iter()
                .filter(|(id, _)| !passees.contains(id))
                .cloned()
                .collect()
        };
        if !laissees.is_empty() {
            let aucune = modele.usage(verbe).is_none_or(|usage| usage.roles.is_empty());
            dit.push(note_citees(&laissees, &entree.nom, aucune));
        }
        let mut notes = demande.notes.clone();
        notes.extend(dits.iter().cloned());
        notes.extend(dit);
        let requete_id = uuid::Uuid::new_v4().to_string();
        let proposition = Proposition {
            nuage,
            modele,
            appel: demande.appel,
            conversation: demande.conversation,
            tour: demande.tour,
            messages: demande.messages,
            cree: Instant::now(),
            jeton: uuid::Uuid::new_v4().to_string(),
            notes,
            ecarts: dits,
            modifs: Vec::new(),
        };
        let vue = vue_de(&requete_id, &proposition, Some(entree));
        let mut etat = tenir(&self.etat);
        // Les propositions cloud vieillies sont retirées, et jamais plus de PROPOSITIONS_MAX à la fois.
        etat.propositions
            .retain(|_, gardee| gardee.cree.elapsed() <= ACCORD_VALIDITE);
        while etat.propositions.len() >= PROPOSITIONS_MAX {
            let plus_vieille = etat
                .propositions
                .iter()
                .min_by_key(|(_, gardee)| gardee.cree)
                .map(|(id, _)| id.clone());
            match plus_vieille {
                Some(id) => etat.propositions.remove(&id),
                None => break,
            };
        }
        etat.propositions.insert(requete_id, proposition);
        Ok(vue)
    }

    /// Une proposition cloud gardée (pour la conduite des créations : `pending.get(requestId)?.cloud`).
    pub fn proposition(&self, requete: &str) -> Option<Proposition> {
        tenir(&self.etat).propositions.get(requete).cloned()
    }

    /// Une proposition revue sur sa carte : son prompt, son format, sa durée ; un nouveau prix, un nouvel accord. Rien si
    /// ce n'est pas une proposition cloud.
    pub fn reviser(&self, requete: &str, changements: &Map<String, Value>) -> Option<Result<Value, Probleme>> {
        let mut etat = tenir(&self.etat);
        let proposition = etat.propositions.get_mut(requete)?;
        if changements
            .keys()
            .any(|cle| !matches!(cle.as_str(), "prompt" | "format" | "duration"))
        {
            return Some(Err(Probleme::new(Code::CloudSeChangeParSonPrompt)));
        }
        // Changée sur une copie : refusée, la proposition reste celle d'avant, à son prix.
        let mut revu = proposition.nuage.clone();
        if let Some(Value::String(prompt)) = changements.get("prompt") {
            let prompt = sans_espaces_autour(prompt);
            if prompt.is_empty() || prompt.encode_utf16().count() > 8000 {
                return Some(Err(Probleme::new(Code::CloudPromptInvalide)));
            }
            revu.demande.prompt = prompt.to_owned();
        }
        match choix::changer(&mut revu, &proposition.modele, changements) {
            Ok(false) => {}
            Ok(true) => {
                let Some(estimation) = super::modele::prix_reel(estimer(&proposition.modele, &revu.demande)) else {
                    return Some(Err(Probleme::new(Code::CloudPrixNonPublie).avec("modele", &revu.nom)));
                };
                revu.prix = PrixAccorde::de(&estimation, revu.media, &revu.demande);
                let ecarts = std::mem::take(&mut proposition.ecarts);
                proposition.notes.retain(|note| !ecarts.contains(note));
            }
            Err(probleme) => return Some(Err(probleme)),
        }
        revu.empreinte = revu.empreinte();
        proposition.nuage = revu;
        proposition.modifs.push(Value::Object(changements.clone()));
        if proposition.modifs.len() > crate::revision::MODIFS_MAX {
            proposition.modifs.remove(0);
        }
        proposition.jeton = uuid::Uuid::new_v4().to_string();
        proposition.nuage.accord = uuid::Uuid::new_v4().to_string();
        proposition.cree = Instant::now();
        Some(Ok(vue_de(requete, proposition, None)))
    }

    /// Une proposition refaite de son appel reprend ce que l'utilisateur avait changé sur la carte d'`avant` ; faux : l'un
    /// d'eux ne se fait plus, elle est rendue telle qu'avant lui.
    pub fn reprendre_les_modifs(&self, mut refaite: Value, avant: &Value) -> (Value, bool) {
        let id = chaine(refaite.get("requestId"));
        for modif in avant.get("modifs").and_then(Value::as_array).into_iter().flatten() {
            let modif = modif.as_object().cloned().unwrap_or_default();
            match self.reviser(&id, &modif) {
                Some(Ok(revue)) => refaite = revue,
                Some(Err(_)) | None => return (refaite, false),
            }
        }
        (refaite, true)
    }

    /// La création cloud en cours ou la dernière, comme la page la suit.
    pub fn travail(&self) -> Option<Value> {
        let maintenant = self.maintenant();
        tenir(&self.etat)
            .travail
            .as_ref()
            .map(|travail| travail.vue(maintenant))
    }

    /// Une création cloud se fait : elle occupe le créateur, jamais la carte de cet ordinateur.
    pub fn cree_maintenant(&self) -> bool {
        tenir(&self.etat)
            .travail
            .as_ref()
            .is_some_and(|travail| !travail.etat.fini())
    }

    /// Une proposition cloud refusée (« Annuler », une carte laissée) : elle part. Faux si ce n'en est pas une.
    pub fn refuser(&self, requete: &str) -> bool {
        tenir(&self.etat).propositions.remove(requete).is_some()
    }

    /// Arrête la création cloud en cours, si elle est celle de `requete` et de `travail` (ceux donnés) : une vidéo
    /// partie continue chez le service et sera payée. Un arrêt visant une autre carte ne la touche pas.
    pub fn arreter(&self, requete: Option<&str>, travail: Option<&str>) -> bool {
        match tenir(&self.etat).travail.as_ref().filter(|en_cours| {
            !en_cours.etat.fini()
                && requete.is_none_or(|id| id == en_cours.requete)
                && travail.is_none_or(|id| id == en_cours.id)
        }) {
            Some(travail) => {
                travail.annulation.annuler();
                true
            }
            None => false,
        }
    }

    fn changer_le_travail(&self, change: impl FnOnce(&mut Travail)) {
        if let Some(travail) = tenir(&self.etat).travail.as_mut() {
            change(travail);
        }
    }

    /// « Générer » d'une proposition cloud : seulement au clic de l'utilisateur (`once`), avec le jeton de cette
    /// proposition et l'accord de cette demande à ce prix. Puis le plafond, le compte, le garde-fou.
    ///
    /// Dans une tâche à part : une demande que la page lâche (rechargée, fermée) est abandonnée par le serveur HTTP, et
    /// sa future avec elle ; la création restait « Vérification du compte… », sans proposition ni travail.
    pub async fn generer(self: &Arc<Self>, demande: Generer) -> Result<Value, Probleme> {
        let distant = self.clone();
        tokio::spawn(async move { distant.generer_jusqu_au_bout(demande).await })
            .await
            .map_err(Probleme::interne)?
    }

    async fn generer_jusqu_au_bout(self: &Arc<Self>, demande: Generer) -> Result<Value, Probleme> {
        // Une réponse du modèle de chat en cours : refusée, comme une création qui tourne (`engine.busy`).
        if self
            .file
            .en_cours()
            .iter()
            .any(|(genre, _)| matches!(genre, Genre::ReponseChat | Genre::DemandeChat))
        {
            return Err(Probleme::new(Code::CloudCreationEnCours));
        }
        // La place d'abord (une création à la fois, cloud compris) : deux « Générer » simultanés avec le même accord,
        // ou deux créations, ne partent jamais tous les deux.
        let place = self
            .file
            .prendre(
                DemandeDePlace::new(Genre::Creation, &[(Lieu::MoteurCreation, Acces::Seul)], true),
                Politique::SiLibre,
            )
            .await
            .map_err(|refus| match refus {
                Refus::Fermee => Probleme::new(Code::ApplicationFermeture),
                Refus::Occupe { .. } | Refus::Annule => Probleme::new(Code::CloudCreationEnCours),
            })?;
        let eveil = self.options.eveil.garder();
        let (proposition, avant) = {
            let mut etat = tenir(&self.etat);
            let proposition = etat
                .propositions
                .get(&demande.requete)
                .filter(|proposition| proposition.cree.elapsed() <= ACCORD_VALIDITE)
                .cloned()
                .ok_or_else(|| Probleme::new(Code::CloudAppelExpire))?;
            if demande.permission.as_deref() != Some("once")
                || demande.jeton.as_deref() != Some(proposition.jeton.as_str())
            {
                return Err(Probleme::new(Code::CloudAccordAChaqueFois));
            }
            let accord = demande.accord.as_ref();
            let bon = accord.is_some_and(|accord| {
                accord.get("token").and_then(Value::as_str) == Some(proposition.nuage.accord.as_str())
                    && accord
                        .get("usd")
                        .and_then(Value::as_f64)
                        .is_some_and(|usd| (usd - proposition.nuage.prix.usd).abs() <= 1e-9)
            });
            if !bon {
                return Err(Probleme::new(Code::CloudAccordNeCorrespondPas));
            }
            if proposition.nuage.empreinte() != proposition.nuage.empreinte {
                return Err(Probleme::new(Code::CloudCreationChangee));
            }
            if demande.tour_plein {
                return Err(Probleme::new(Code::CloudLimiteGenerations));
            }
            etat.propositions.remove(&demande.requete);
            let nuage = &proposition.nuage;
            let travail = Travail {
                id: uuid::Uuid::new_v4().to_string(),
                requete: demande.requete.clone(),
                etat: EtatTravail::Verification,
                progression: "Vérification du compte…".into(),
                conversation: proposition.conversation.clone(),
                media: nuage.media,
                nom: nuage.nom.clone(),
                appel: proposition.appel.get("id").and_then(Value::as_str).map(str::to_owned),
                cloud: Map::from_iter([
                    ("account".to_owned(), json!(nuage.compte.id())),
                    ("accountName".to_owned(), json!(nuage.compte.id())),
                    ("price".to_owned(), nombre(nuage.prix.usd)),
                ]),
                onglet: Some(demande.onglet.chars().take(64).collect::<String>()).filter(|onglet| !onglet.is_empty()),
                debut: self.maintenant(),
                fin: None,
                fiche: None,
                erreur: None,
                annulation: place.annulation().clone(),
            };
            let avant = etat.travail.replace(travail);
            (proposition, avant)
        };
        match self.verifier_avant_l_envoi(&proposition, place.annulation()).await {
            Ok((modele, cle, sien)) => {
                let distant = self.clone();
                tokio::spawn(async move {
                    let _eveil = eveil;
                    distant.envoyer(proposition, place, modele, cle, sien).await;
                });
                Ok(self.travail().unwrap_or(Value::Null))
            }
            Err(probleme) => {
                // Refusée avant l'envoi : la place est rendue, la proposition aussi (son accord vaut encore).
                let mut etat = tenir(&self.etat);
                etat.travail = avant;
                etat.propositions.insert(demande.requete, proposition);
                drop(place);
                Err(probleme)
            }
        }
    }

    async fn verifier_avant_l_envoi(
        self: &Arc<Self>,
        proposition: &Proposition,
        annulation: &Annulation,
    ) -> Result<(ModeleDistant, String, Map<String, Value>), Probleme> {
        let nuage = &proposition.nuage;
        let compte = nuage.compte;
        self.changer_le_travail(|travail| {
            travail.cloud.insert("accountName".into(), json!(compte.nom()));
            travail.progression = format!("Envoi à {}…", compte.nom());
        });
        let reglages = self.reglages().await?;
        let sien = reglages.compte(compte);
        if !vrai(sien.get("creations")) {
            return Err(Probleme::new(Code::CloudCreationsCoupees).avec("compte", compte.nom()));
        }
        let cle = self.cle(compte).await?;
        if cle.is_empty() {
            return Err(Probleme::new(Code::CloudCompteDeconnecte).avec("compte", compte.nom()));
        }
        let totaux = registre::totaux(&self.base, self.maintenant()).await?;
        if let Some(de_cote) = &totaux.de_cote {
            return Err(registre_de_cote(de_cote));
        }
        let mois = totaux.compte(compte.id()).mois;
        let prix = nuage.prix.usd;
        if let Some(plafond) = sien.get("cap").and_then(Value::as_f64)
            && mois + prix > plafond + 1e-9
        {
            return Err(Probleme::new(Code::CloudPlafondAtteint)
                .avec("plafond", dollars(plafond))
                .avec("compte", compte.nom())
                .avec("mois", dollars(mois))
                .avec("prix", dollars(prix)));
        }
        let modele = self.modele_de(compte, &nuage.modele).await?;
        // Le catalogue relu depuis la proposition (gardé une heure) : la demande qui part est faite d'après lui. Son
        // prix est compté de nouveau ; autre que l'accordé, rien ne part.
        let maintenant = super::modele::prix_reel(estimer(&modele, &nuage.demande));
        match &maintenant {
            Some(maintenant) if (maintenant.usd - prix).abs() <= 1e-9 => {}
            Some(maintenant) => {
                return Err(Probleme::new(Code::CloudPrixChange)
                    .avec("modele", &nuage.nom)
                    .avec("compte", compte.nom())
                    .avec("maintenant", dollars(maintenant.usd))
                    .avec("prix", dollars(prix)));
            }
            None => {
                return Err(Probleme::new(Code::CloudPrixPlusLu)
                    .avec("modele", &nuage.nom)
                    .avec("compte", compte.nom()));
            }
        }
        // Au même prix, le service ne fait peut-être plus la résolution, le format ou la durée accordés : la demande
        // partirait autre que celle montrée. Rien ne part.
        let mut arguments = Map::new();
        if let Some(format) = &nuage.demande.format {
            arguments.insert("format".into(), json!(format));
        }
        if let Some(secondes) = nuage.demande.secondes {
            arguments.insert("duration".into(), nombre(secondes));
        }
        let (actuelle, _, _) = demande_de(nuage.demande.verbe, &arguments, &modele);
        if actuelle.resolution != nuage.demande.resolution
            || actuelle.format != nuage.demande.format
            || actuelle.secondes != nuage.demande.secondes
        {
            let base = |code| {
                Probleme::new(code)
                    .avec("modele", &nuage.nom)
                    .avec("compte", compte.nom())
            };
            return Err(match (&nuage.demande.resolution, &actuelle.resolution) {
                (Some(demandee), maintenant) if actuelle.resolution != nuage.demande.resolution => match maintenant {
                    Some(maintenant) => base(Code::CloudPlusFaitResolution)
                        .avec("demandee", demandee)
                        .avec("maintenant", maintenant),
                    None => base(Code::CloudPlusFaitSansResolution).avec("demandee", demandee),
                },
                (Some(_) | None, _) => base(Code::CloudPlusFait),
            });
        }
        let donne: table::Donne = nuage
            .sources
            .iter()
            .map(|(role, liste)| (*role, liste.iter().map(|_| "image").collect()))
            .collect();
        if let Some(refus) = table::refus(&nuage.nom, true, modele.usage(nuage.demande.verbe), &donne) {
            return Err(Probleme::new(Code::CloudRienEnvoye).avec("raison", refus));
        }
        if annulation.est_annulee() {
            return Err(Probleme::new(Code::CloudArreteeAvantEnvoi));
        }
        Ok((modele, cle, sien))
    }

    /// Les fichiers des entrées, lus de cet ordinateur.
    async fn fichiers(&self, proposition: &Proposition) -> Result<Fichiers, Probleme> {
        let jointes = images_jointes(&proposition.messages);
        let mut fichiers = Vec::new();
        for (role, liste) in &proposition.nuage.sources {
            let mut lus = Vec::new();
            for source in liste {
                let fichier = if let Some(rang) = source.get("image") {
                    let partie = rang
                        .as_u64()
                        .and_then(|rang| jointes.get(usize::try_from(rang).ok()?).copied());
                    let nom = partie.and_then(|partie| partie.get("file")).and_then(Value::as_str);
                    match nom.filter(|nom| piece_jointe(nom)) {
                        Some(nom) => {
                            self.lire(&SourceEntree::PieceJointe(nom.to_owned()), proposition)
                                .await?
                        }
                        None => partie
                            .and_then(|partie| partie.pointer("/image_url/url"))
                            .and_then(Value::as_str)
                            .and_then(image_data)
                            .ok_or_else(|| Probleme::new(Code::CloudImageIntrouvable))?,
                    }
                } else if let Some(id) = source.get("output") {
                    let conversation = source
                        .get("conversation")
                        .and_then(Value::as_str)
                        .filter(|id| !id.is_empty());
                    let quoi = SourceEntree::Sortie {
                        id: chaine(Some(id)),
                        rang: source.get("index").and_then(Value::as_u64).unwrap_or(0),
                        conversation: conversation.map(str::to_owned),
                    };
                    self.lire(&quoi, proposition).await?
                } else if let (Some(id), None) = (source.get("resource"), source.get("frame")) {
                    self.lire(&SourceEntree::Reference(chaine(Some(id))), proposition)
                        .await?
                } else {
                    return Err(Probleme::new(Code::CloudImageDUneVideo));
                };
                if !fichier.mime.starts_with("image/") {
                    return Err(Probleme::new(Code::CloudQueDesImages));
                }
                lus.push(fichier);
            }
            fichiers.push((*role, lus));
        }
        Ok(fichiers)
    }

    async fn lire(&self, source: &SourceEntree, proposition: &Proposition) -> Result<Fichier, Probleme> {
        let Some(sources) = self.sources() else {
            return Err(Probleme::new(Code::CloudEntreeIndisponible));
        };
        sources.lire(source, &proposition.conversation).await
    }

    pub(super) fn echec_du_service(compte: Compte, panne: &Panne, nom: &str) -> Echec {
        match compte {
            Compte::OpenRouter => super::openrouter::echec(panne, nom),
            Compte::Runware => super::runware::echec(panne, nom),
        }
    }

    /// Un dossier pour les fichiers téléchargés à mesure, sur le disque des créations.
    fn dossier_des_telechargements(&self) -> PathBuf {
        self.sorties.join(super::DOSSIER_DES_TELECHARGEMENTS)
    }

    async fn envoyer(
        self: Arc<Self>,
        mut proposition: Proposition,
        place: Place,
        modele: ModeleDistant,
        cle: String,
        sien: Map<String, Value>,
    ) {
        let annulation = place.annulation().clone();
        let mut ligne: Option<String> = None;
        let mut reglee = false;
        let mut cout_recu: Option<f64> = None;
        let fin = self
            .derouler(
                &mut proposition,
                &modele,
                &cle,
                &sien,
                &annulation,
                &mut ligne,
                &mut reglee,
                &mut cout_recu,
            )
            .await;
        let maintenant = self.maintenant();
        let compte = proposition.nuage.compte;
        match fin {
            Ok(fiche) => self.changer_le_travail(|travail| {
                travail.fiche = Some(fiche);
                travail.etat = EtatTravail::Fait;
                travail.progression = "Terminé.".into();
            }),
            Err(fin) => {
                // Partie et jamais réglée (arrêtée, fichier d'un autre genre, prise non écrite) : due.
                if let (Some(ligne), false) = (&ligne, reglee) {
                    let change = Map::from_iter([
                        ("state".to_owned(), json!("unknown")),
                        ("cost".to_owned(), cout_recu.map_or(Value::Null, nombre)),
                    ]);
                    let _ = registre::regler(&self.base, ligne, change).await;
                }
                let partie = ligne.is_some();
                // Plus suivie : « Retrouver » la relit tout de suite, sans attendre le lancement suivant.
                if let Some(ligne) = &ligne {
                    tenir(&self.etat).miennes.remove(ligne);
                }
                self.changer_le_travail(|travail| {
                    travail.fin.get_or_insert(maintenant);
                    if annulation.est_annulee() {
                        travail.etat = EtatTravail::Arrete;
                        // Arrêtée trop tard pour ne rien coûter : la page le dit.
                        if partie {
                            travail.cloud.insert("sent".into(), json!(true));
                        }
                        travail.erreur = Some(
                            if proposition.nuage.media == Media::Video && partie {
                                Probleme::new(Code::CloudVideoPlusSuivie).avec("compte", compte.nom())
                            } else if partie {
                                Probleme::new(Code::CloudArreteeApresEnvoi).avec("compte", compte.nom())
                            } else {
                                Probleme::new(Code::CloudArretee)
                            }
                            .texte(),
                        );
                    } else {
                        travail.etat = EtatTravail::Erreur;
                        travail.erreur = Some(match fin {
                            Fin::Dit(probleme) => probleme.texte(),
                            Fin::Echec(probleme) => {
                                Probleme::new(Code::CloudEchec).avec("raison", probleme.texte()).texte()
                            }
                            Fin::Arret => Probleme::new(Code::CloudArretee).texte(),
                        });
                    }
                });
            }
        }
        drop(place);
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "une étape d'`envoyer`, qui lui rend ce qu'elle a noté (la ligne, son règlement, le coût reçu)"
    )]
    async fn derouler(
        &self,
        proposition: &mut Proposition,
        modele: &ModeleDistant,
        cle: &str,
        sien: &Map<String, Value>,
        annulation: &Annulation,
        ligne: &mut Option<String>,
        reglee: &mut bool,
        cout_recu: &mut Option<f64>,
    ) -> Result<Value, Fin> {
        let nuage = proposition.nuage.clone();
        let compte = nuage.compte;
        let nom = nuage.nom.clone();
        let base = self.options.adresses.base(compte);
        let fichiers = self.fichiers(proposition).await.map_err(Fin::Echec)?;
        if annulation.est_annulee() {
            return Err(Fin::Arret);
        }
        let collecte = if sien.get("training") == Some(&json!("allow")) {
            "allow"
        } else {
            "deny"
        };
        let appel = proposition.appel.get("id").and_then(Value::as_str).map(str::to_owned);
        // Sa ligne au registre avant l'envoi : une panne du service pendant l'envoi la compte quand même. Elle dit de
        // quoi la retrouver après un arrêt de Moodix : son genre, son appel, ce que sa fiche dira (jamais une clé).
        let mut entree = Map::new();
        entree.insert("account".into(), json!(compte.id()));
        entree.insert("model".into(), json!(nuage.entree));
        entree.insert("modelName".into(), json!(nom));
        entree.insert("providerModel".into(), json!(nuage.modele));
        entree.insert("estimate".into(), nombre(nuage.prix.usd));
        entree.insert("requestId".into(), json!(self.travail_requete()));
        entree.insert("runId".into(), json!(self.travail_id()));
        entree.insert("conversationId".into(), json!(proposition.conversation));
        entree.insert("media".into(), json!(nuage.media.nom()));
        if let Some(appel) = &appel {
            entree.insert("callId".into(), json!(appel));
        }
        entree.insert("prompt".into(), json!(nuage.demande.prompt));
        if let Some(secondes) = nuage.demande.secondes.filter(|secondes| *secondes != 0.0) {
            entree.insert("seconds".into(), nombre(secondes));
        }
        if let Some(format) = &nuage.demande.format {
            entree.insert("format".into(), json!(format));
        }
        if nuage.prix.max {
            entree.insert("priceMax".into(), json!(true));
        }
        let ecrite = registre::ajouter(&self.base, entree).await.map_err(Fin::Echec)?;
        let id_ligne = chaine(ecrite.get("id"));
        *ligne = Some(id_ligne.clone());
        tenir(&self.etat).miennes.insert(id_ligne.clone());
        self.etape(Etape::LigneEcrite);
        self.changer_le_travail(|travail| {
            travail.etat = EtatTravail::Creation;
            travail.progression = format!("Chez {}…", compte.nom());
        });
        let regler = |change: Map<String, Value>| {
            let id = id_ligne.clone();
            async move { registre::regler(&self.base, &id, change).await }
        };
        let etat = |nom: &str| Map::from_iter([("state".to_owned(), json!(nom))]);
        let perdue = |cout: Option<f64>| {
            let mut change = etat("unknown");
            change.insert("cost".into(), cout.map_or(Value::Null, nombre));
            change
        };
        // Arrêtée pendant que sa ligne s'écrivait : rien n'est parti.
        if annulation.est_annulee() {
            let _ = regler(etat("refused")).await;
            *reglee = true;
            *ligne = None;
            return Err(Fin::Arret);
        }
        let dossier = self.dossier_des_telechargements();
        let _ = tokio::fs::create_dir_all(&dossier).await;
        let envoi = match compte {
            Compte::OpenRouter => {
                let corps = super::openrouter::corps(modele, &nuage.demande, &fichiers, collecte);
                let visible = sien.get("visible") == Some(&Value::Bool(true));
                super::openrouter::envoyer(cle, &base, modele, corps, visible, annulation).await
            }
            Compte::Runware => {
                let tache_id = uuid::Uuid::new_v4().to_string();
                let tache = super::runware::corps(modele, &nuage.demande, &fichiers, &tache_id);
                // Son identifiant vient d'ici : noté avant l'envoi, une vidéo payée dont la réponse se perd se retrouve.
                if modele.media == Media::Video {
                    let note = Map::from_iter([("job".to_owned(), json!(tache_id))]);
                    let _ = registre::noter(&self.base, &id_ligne, note).await;
                }
                super::runware::envoyer(cle, &base, modele, tache, &dossier, annulation).await
            }
        };
        let envoye = match envoi {
            Ok(envoye) => envoye,
            Err(panne) if panne.produite() => {
                let _ = regler(perdue(panne.cout())).await;
                *reglee = true;
                return Err(if annulation.est_annulee() {
                    Fin::Arret
                } else {
                    Fin::Dit(Probleme::new(Code::CloudFichierPerdu).avec("compte", compte.nom()))
                });
            }
            Err(panne) => {
                let echec = Distant::echec_du_service(compte, &panne, &nom);
                let _ = regler(etat(if echec.parti { "unknown" } else { "refused" })).await;
                *reglee = true;
                return Err(Fin::Dit(echec.probleme));
            }
        };
        self.etape(Etape::Envoyee);
        let fait = match envoye {
            Envoye::Fait(fait) => fait,
            Envoye::Travail { id, suivi } => {
                let _ = regler(Map::from_iter([("job".to_owned(), json!(id))])).await;
                self.etape(Etape::TravailNote);
                self.suivre(
                    compte,
                    cle,
                    &base,
                    &id,
                    &suivi,
                    modele.media,
                    &nom,
                    annulation,
                    &dossier,
                    reglee,
                    &id_ligne,
                )
                .await?
            }
        };
        *cout_recu = fait.cout;
        self.etape(Etape::Recue);
        let fin = self.maintenant();
        self.changer_le_travail(|travail| travail.fin = Some(fin));
        // Facturée plus que l'accord : la dépense réelle est comptée, la fiche de la prise le dit. Jamais en silence.
        let depasse = depassement(nuage.prix.usd, fait.cout, compte.nom());
        if let Some(depasse) = &depasse {
            proposition.notes.push(depasse.clone());
            self.changer_le_travail(|travail| {
                travail
                    .cloud
                    .insert("cost".into(), fait.cout.map_or(Value::Null, nombre));
                travail.cloud.insert("over".into(), json!(depasse));
            });
        }
        let debut = tenir(&self.etat).travail.as_ref().map_or(fin, |travail| travail.debut);
        let rangement = Rangement {
            id: &self.travail_id(),
            nom: &nom,
            media: nuage.media,
            entree: &nuage.entree,
            compte,
            modele: &nuage.modele,
            prix: nuage.prix.usd,
            prix_max: nuage.prix.max,
            prompt: &nuage.demande.prompt,
            secondes: nuage.demande.secondes,
            format: nuage.demande.format.as_deref(),
            roles: nuage
                .sources
                .iter()
                .flat_map(|(role, liste)| liste.iter().map(|_| *role))
                .collect(),
            conversation: &proposition.conversation,
            appel: appel.as_deref(),
            notes: &proposition.notes,
            duree_ms: moodix_store::js::arrondi((fin - debut) as f64) as i64,
        };
        let fiche = self.ranger(&rangement, fait).await?;
        self.etape(Etape::PriseRangee);
        let prise = fiche.pointer("/outputs/0/take").cloned().unwrap_or(Value::Null);
        let fini = Map::from_iter([
            ("state".to_owned(), json!("done")),
            ("cost".to_owned(), cout_recu.map_or(Value::Null, nombre)),
            ("take".to_owned(), prise),
        ]);
        if regler(fini.clone()).await.is_err() {
            let _ = regler(fini).await;
        }
        *reglee = true;
        Ok(fiche)
    }

    fn travail_id(&self) -> String {
        tenir(&self.etat)
            .travail
            .as_ref()
            .map(|travail| travail.id.clone())
            .unwrap_or_default()
    }

    fn travail_requete(&self) -> String {
        tenir(&self.etat)
            .travail
            .as_ref()
            .map(|travail| travail.requete.clone())
            .unwrap_or_default()
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "le suivi d'un travail : ce que le service a donné et ce que la ligne du registre en dit"
    )]
    async fn suivre(
        &self,
        compte: Compte,
        cle: &str,
        base: &str,
        travail: &str,
        suivi: &str,
        media: Media,
        nom: &str,
        annulation: &Annulation,
        dossier: &Path,
        reglee: &mut bool,
        ligne: &str,
    ) -> Result<Fait, Fin> {
        let debut = Instant::now();
        let regler = |change: Map<String, Value>| async move { registre::regler(&self.base, ligne, change).await };
        let etat = |nom: &str| Map::from_iter([("state".to_owned(), json!(nom))]);
        loop {
            tokio::select! {
                biased;
                () = annulation.annulee() => return Err(Fin::Arret),
                () = tokio::time::sleep(self.options.suivi) => {}
            }
            let lu = match compte {
                Compte::OpenRouter => super::openrouter::suivre(cle, base, travail, suivi, dossier, annulation).await,
                Compte::Runware => super::runware::suivre(cle, base, travail, media, dossier, annulation).await,
            };
            let trop_long = debut.elapsed() > self.options.limite_suivi;
            match lu {
                Err(_) if annulation.est_annulee() => return Err(Fin::Arret),
                Err(panne) => {
                    // Faite, son fichier refusé ou effacé : due, et dite ; le réseau seul : relu plus tard.
                    if panne.produite() && !panne.reseau() {
                        let mut change = etat("unknown");
                        change.insert("cost".into(), panne.cout().map_or(Value::Null, nombre));
                        let _ = regler(change).await;
                        *reglee = true;
                        return Err(Fin::Dit(
                            Probleme::new(Code::CloudFichierPerdu).avec("compte", compte.nom()),
                        ));
                    }
                    let statut = panne.statut();
                    // Le service refuse le suivi : la clé ; la création continue peut-être chez lui, comptée et dite.
                    if matches!(statut, Some(401 | 403)) {
                        let _ = regler(etat("unknown")).await;
                        *reglee = true;
                        let phrase = Distant::echec_du_service(compte, &panne, nom).probleme.texte();
                        return Err(Fin::Dit(
                            Probleme::new(Code::CloudCleRefuseeSuivi)
                                .avec("phrase", phrase)
                                .avec("compte", compte.nom()),
                        ));
                    }
                    // Une autre réponse 4xx (sauf 408, 409, 429) dit un travail raté, non compté.
                    if statut.is_some_and(|statut| (400..500).contains(&statut) && !matches!(statut, 408 | 409 | 429)) {
                        let _ = regler(etat("failed")).await;
                        *reglee = true;
                        return Err(Fin::Dit(Distant::echec_du_service(compte, &panne, nom).probleme));
                    }
                    // Un suivi qui échoue une fois (le réseau) n'arrête rien : la création continue chez le service.
                    if trop_long {
                        let mut change = etat("unknown");
                        change.insert("cost".into(), panne.cout().map_or(Value::Null, nombre));
                        let _ = regler(change).await;
                        *reglee = true;
                        return Err(Fin::Dit(
                            Probleme::new(Code::CloudNeRepondPlus).avec("compte", compte.nom()),
                        ));
                    }
                }
                Ok(Suivi::Fait(fait)) => return Ok(fait),
                Ok(Suivi::Rate(probleme)) => {
                    let _ = regler(etat("failed")).await;
                    *reglee = true;
                    return Err(Fin::Dit(probleme));
                }
                Ok(Suivi::EnCours { progression }) => {
                    let dit = match progression {
                        Some(progression) => format!(
                            "Chez {} : en cours ({} %)",
                            compte.nom(),
                            super::nombres::texte_js(moodix_store::js::arrondi(progression))
                        ),
                        None => format!("Chez {} : en cours…", compte.nom()),
                    };
                    self.changer_le_travail(|travail| travail.progression = dit);
                    if trop_long {
                        let _ = regler(etat("unknown")).await;
                        *reglee = true;
                        return Err(Fin::Dit(Probleme::new(Code::CloudPasFini).avec("compte", compte.nom())));
                    }
                }
            }
        }
    }

    /// La prise : son fichier dans le dossier de son genre, sa fiche (modèle, compte, prix), son numéro.
    pub(super) async fn ranger(&self, rangement: &Rangement<'_>, fait: Fait) -> Result<Value, Fin> {
        let compte = rangement.compte;
        let dossier = rangement.media.dossier();
        // Un fichier d'un autre genre que la création (une page d'erreur) n'est jamais rangé comme une prise.
        let attendu = format!("{}/", rangement.media.nom());
        if let Some(autre) = fait.fichiers.iter().find(|fichier| !fichier.mime.starts_with(&attendu)) {
            retirer_rendus(&fait.fichiers);
            let mime = if autre.mime.is_empty() {
                "?"
            } else {
                autre.mime.as_str()
            };
            return Err(Fin::Dit(
                Probleme::new(Code::CloudGenreInattendu)
                    .avec("compte", compte.nom())
                    .avec("mime", mime),
            ));
        }
        if fait.fichiers.is_empty() {
            return Err(Fin::Echec(
                Probleme::new(Code::CloudAucunFichier).avec("compte", compte.nom()),
            ));
        }
        let ici = self.sorties.join(dossier);
        tokio::fs::create_dir_all(&ici)
            .await
            .map_err(|erreur| Fin::Echec(Probleme::interne(erreur)))?;
        let mut sorties = Vec::new();
        let mut chemins = Vec::new();
        for fichier in &fait.fichiers {
            let extension = EXTENSIONS.iter().find(|(mime, _)| *mime == fichier.mime).map_or(
                match rangement.media {
                    Media::Image => "png",
                    Media::Video => "mp4",
                    Media::Audio => "wav",
                },
                |(_, extension)| extension,
            );
            let nom_du_fichier = format!("{}.{extension}", nom_de_creation(rangement.nom));
            let chemin = ici.join(&nom_du_fichier);
            let taille = match &fichier.rendu {
                Rendu::Octets(octets) => {
                    ecrire_nouveau(&chemin, octets)
                        .await
                        .map_err(|erreur| Fin::Echec(Probleme::interne(erreur)))?;
                    (rangement.media == Media::Image)
                        .then(|| image_taille::taille_image(octets))
                        .flatten()
                }
                Rendu::Chemin(rendu) => {
                    deplacer(rendu, &chemin)
                        .await
                        .map_err(|erreur| Fin::Echec(Probleme::interne(erreur)))?;
                    if rangement.media == Media::Image {
                        tokio::fs::read(&chemin)
                            .await
                            .ok()
                            .and_then(|octets| image_taille::taille_image(&octets))
                    } else {
                        None
                    }
                }
            };
            let mut sortie = Map::new();
            sortie.insert(
                "source".into(),
                json!({ "filename": nom_du_fichier, "subfolder": dossier, "type": "output" }),
            );
            if let Some(taille) = taille {
                sortie.insert("width".into(), json!(taille.largeur));
                sortie.insert("height".into(), json!(taille.hauteur));
            }
            sorties.push(Value::Object(sortie));
            chemins.push(chemin);
        }
        let mut cloud = Map::new();
        cloud.insert("where".into(), json!("CLOUD"));
        cloud.insert("model".into(), json!(rangement.nom));
        cloud.insert("modelId".into(), json!(rangement.entree));
        cloud.insert("account".into(), json!(compte.id()));
        cloud.insert("accountName".into(), json!(compte.nom()));
        cloud.insert("providerModel".into(), json!(rangement.modele));
        cloud.insert("price".into(), nombre(rangement.prix));
        if rangement.prix_max {
            cloud.insert("priceMax".into(), json!(true));
        }
        if let Some(cout) = fait.cout {
            cloud.insert("cost".into(), nombre(cout));
        }
        if depassement(rangement.prix, fait.cout, compte.nom()).is_some() {
            cloud.insert("over".into(), json!(true));
        }
        let mut parametres = Map::new();
        parametres.insert("cloud".into(), Value::Object(cloud));
        if let Some(secondes) = rangement
            .secondes
            .filter(|secondes| *secondes != 0.0 && !secondes.is_nan())
        {
            parametres.insert("duration".into(), nombre(secondes));
        }
        if let Some(format) = rangement.format {
            parametres.insert("format".into(), json!(format));
        }
        let duree = rangement.duree_ms;
        parametres.insert(
            "generation_time".into(),
            json!({ "total_ms": duree, "prepare_ms": 0, "engine_ms": duree }),
        );
        parametres.insert("generation_duration_ms".into(), json!(duree));
        parametres.insert(
            "references".into(),
            Value::Array(
                rangement
                    .roles
                    .iter()
                    .map(|role| json!({ "role": role.nom() }))
                    .collect(),
            ),
        );
        if !rangement.notes.is_empty() {
            parametres.insert("routing_notes".into(), json!(rangement.notes));
        }
        let mut fiche = Map::new();
        if rangement.media != Media::Image {
            fiche.insert("mediaType".into(), json!(rangement.media.nom()));
        }
        fiche.insert("provider".into(), json!("native"));
        fiche.insert("id".into(), json!(rangement.id));
        fiche.insert("conversationId".into(), json!(rangement.conversation));
        if let Some(appel) = rangement.appel {
            fiche.insert("callId".into(), json!(appel));
        }
        fiche.insert("workflowId".into(), json!(cloud_workflow_id(rangement.nom)));
        fiche.insert("workflowName".into(), json!(rangement.nom));
        fiche.insert(
            "prompt".into(),
            json!(if rangement.prompt.is_empty() {
                rangement.nom
            } else {
                rangement.prompt
            }),
        );
        fiche.insert("parameters".into(), Value::Object(parametres));
        fiche.insert("createdAt".into(), json!(moodix_store::instants::maintenant()));
        fiche.insert("outputs".into(), Value::Array(sorties));
        let fiche = Value::Object(fiche);
        let gardee = self.garder(&fiche).await.map_err(Fin::Echec)?;
        // Sa fiche dans son fichier, par la même voie qu'une prise locale ; sans elle, la création est faite quand même.
        let version = self.options.version.clone();
        let ecrite = Value::Object(gardee.clone());
        let _ = tokio::task::spawn_blocking(move || {
            moodix_media::fiche::ecrire_creation(&ecrite, &version, |rang| chemins.get(rang).cloned())
        })
        .await;
        Ok(Value::Object(gardee))
    }

    /// La prise rangée dans les Archives (gardée pour la session seulement quand l'historique ne l'est pas).
    async fn garder(&self, fiche: &Value) -> Result<Map<String, Value>, Probleme> {
        let preferences = reglages::lire(&self.base, Cle::Preferences).await?;
        let ecrite = preferences::garde_l_historique(&preferences::relire(preferences.as_ref()));
        let session = self.session.clone();
        let entree = fiche.clone();
        let essai = self
            .base
            .faire(move |connexion| prises::mettre(connexion, &session, &entree, ecrite))
            .await;
        match essai {
            Ok(gardee) => Ok(gardee),
            Err(probleme) if !ecrite => Err(probleme),
            Err(_) => {
                let session = self.session.clone();
                let entree = fiche.clone();
                self.base
                    .faire(move |connexion| prises::mettre(connexion, &session, &entree, false))
                    .await
            }
        }
    }
}

/// Écrit un fichier qui n'existe pas encore (`flag: 'wx'`).
async fn ecrire_nouveau(chemin: &Path, octets: &[u8]) -> std::io::Result<()> {
    use tokio::io::AsyncWriteExt;
    let mut fichier = tokio::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(chemin)
        .await?;
    fichier.write_all(octets).await?;
    fichier.sync_all().await
}

/// Déplace un fichier téléchargé à sa place (copié puis retiré s'il est sur un autre disque).
async fn deplacer(de: &Path, vers: &Path) -> std::io::Result<()> {
    if tokio::fs::try_exists(vers).await? {
        return Err(std::io::Error::new(
            std::io::ErrorKind::AlreadyExists,
            "le fichier existe déjà",
        ));
    }
    if tokio::fs::rename(de, vers).await.is_ok() {
        return Ok(());
    }
    tokio::fs::copy(de, vers).await?;
    tokio::fs::remove_file(de).await
}

/// Ce que la page reçoit d'une proposition cloud : la forme d'une proposition locale, et `cloud`.
pub fn vue_de(requete: &str, proposition: &Proposition, entree: Option<&Entree>) -> Value {
    let nuage = &proposition.nuage;
    let demande = &nuage.demande;
    let mut parametres = Map::new();
    if let Some(secondes) = demande
        .secondes
        .filter(|secondes| *secondes != 0.0 && !secondes.is_nan())
    {
        parametres.insert("duration".into(), nombre(secondes));
    }
    if let Some(format) = &demande.format {
        parametres.insert("format".into(), json!(format));
    }
    let mut arguments = Map::new();
    arguments.insert("prompt".into(), json!(demande.prompt));
    arguments.extend(parametres.clone());
    let mut vue = Map::new();
    vue.insert("requestId".into(), json!(requete));
    vue.insert("call".into(), proposition.appel.clone());
    vue.insert(
        "tool".into(),
        proposition
            .appel
            .pointer("/function/name")
            .cloned()
            .unwrap_or(Value::Null),
    );
    vue.insert("workflowName".into(), json!(nuage.nom));
    vue.insert("args".into(), Value::Object(arguments));
    if !proposition.notes.is_empty() {
        vue.insert("notes".into(), json!(proposition.notes));
    }
    // Jamais de départ tout seul : ni par un réglage, ni par la page.
    vue.insert("autoAllow".into(), json!(false));
    if nuage.media != Media::Image {
        vue.insert("mediaType".into(), json!(nuage.media.nom()));
    }
    vue.insert("approvalToken".into(), json!(proposition.jeton));
    vue.insert("expiresIn".into(), json!(ACCORD_VALIDITE.as_millis() as u64));
    vue.insert(
        "referenceCount".into(),
        json!(demande.entrees.iter().map(|(_, nombre)| nombre).sum::<usize>()),
    );
    vue.insert(
        "plan".into(),
        json!({
            "defaultReferences": [],
            "prompt": demande.prompt,
            "intention": intention(&proposition.appel),
            "parameters": parametres,
            "references": [],
            "editable": { "references": [], "prompt": true, "stages": [], "parameters": [] },
        }),
    );
    let mut cloud = Map::new();
    cloud.insert("where".into(), json!("CLOUD"));
    cloud.insert("model".into(), json!(nuage.nom));
    cloud.insert("modelId".into(), json!(nuage.entree));
    cloud.insert("account".into(), json!(nuage.compte.id()));
    cloud.insert("accountName".into(), json!(nuage.compte.nom()));
    cloud.insert("price".into(), nombre(nuage.prix.usd));
    cloud.insert("max".into(), json!(nuage.prix.max));
    cloud.insert("priceLabel".into(), json!(nuage.prix.libelle));
    cloud.insert("detail".into(), json!(nuage.prix.detail));
    cloud.insert("limits".into(), json!(nuage.limites));
    // Ce que le clic « Générer » renvoie, et rien d'autre : l'accord de cette demande, à ce prix.
    cloud.insert(
        "agreement".into(),
        json!({ "token": nuage.accord, "usd": nombre(nuage.prix.usd) }),
    );
    if let Some(entree) = entree.filter(|entree| entree.routes.len() > 1) {
        cloud.insert(
            "accounts".into(),
            Value::Array(entree.routes.iter().map(|route| json!(route.compte.id())).collect()),
        );
    }
    vue.insert("cloud".into(), Value::Object(cloud));
    if !proposition.modifs.is_empty() {
        vue.insert("modifs".into(), json!(proposition.modifs));
    }
    vue.insert("cadre".into(), choix::cadre(nuage));
    vue.insert("choix".into(), choix::choix(nuage, &proposition.modele));
    Value::Object(vue)
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_images_jointes_et_leurs_noms() {
        assert!(piece_jointe(&format!("original-{}.png", "a".repeat(64))));
        assert!(!piece_jointe(&format!("original-{}.gif", "a".repeat(64))));
        assert!(!piece_jointe("original-abc.png"));
        let image = image_data("data:image/png;base64,aGVsbG8=").unwrap();
        assert_eq!(image.octets, b"hello");
        assert_eq!(image.mime, "image/png");
        assert!(image_data("data:text/plain;base64,aGVsbG8=").is_none());
        let messages = json!([
            { "role": "user", "content": [{ "type": "image_url", "image_url": { "url": "x" } }, { "type": "text" }] },
            { "role": "user", "internal": true, "content": [{ "type": "image_url" }] },
            { "role": "assistant", "content": [{ "type": "image_url" }] },
        ]);
        assert_eq!(images_jointes(&messages).len(), 1);
    }

    #[test]
    fn les_images_nommees_qui_ne_partent_pas() {
        assert_eq!(
            note_citees(&[("a".into(), "#ref1".into())], "Seedance 2.0 Mini", false),
            "#ref1 n’est pas transmise : Seedance 2.0 Mini n’a pas de place pour elle avec les autres entrées. Le \
             générateur ne la verra pas, seul le prompt peut la décrire."
        );
        assert_eq!(
            note_citees(
                &[
                    ("a".into(), "#ref1".into()),
                    ("b".into(), "#ref2".into()),
                    ("c".into(), "#ref3".into())
                ],
                "X",
                true
            ),
            "#ref1, #ref2 et #ref3 ne sont pas transmises : X ne prend pas d’image. Le générateur ne les verra pas, \
             seul le prompt peut les décrire."
        );
    }
}
