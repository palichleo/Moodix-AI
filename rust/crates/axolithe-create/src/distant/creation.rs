//! Une proposition cloud : la demande telle qu'elle partira, son prix et l'accord qu'elle attend, revue ou refusée sur sa
//! carte. Son envoi : `envoi.rs` ; sa prise : `rangement.rs`.

use std::sync::Arc;
use std::time::Instant;

use axolithe_core::{Code, Probleme};
use axolithe_store::js::{entier, nombre, sans_espaces_autour};
use futures_util::future::BoxFuture;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

use super::modele::{Compte, Demande, Estimation, Fichier, Media, ModeleDistant, Role, Verbe};
use super::nombres::{au_dixieme, dollars, nombre_lu};
use super::service::chaine;
use super::table::{self, Entree, cloud_name};
use super::{Distant, choix, estimer, libelle_du_prix, registre, registre_de_cote, tenir};

/// Les propositions cloud gardées, au plus. Rien d'autre ne les fait partir : le compte, le plafond, le prix et ce que le
/// modèle fait sont relus avant l'envoi (`verifier_avant_l_envoi`).
const PROPOSITIONS_MAX: usize = 32;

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
    pub(super) fn empreinte(&self) -> String {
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

/// Ce que la carte d'une proposition dit de l'intention de l'appel.
fn intention(appel: &Value) -> String {
    let arguments = appel
        .pointer("/function/arguments")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let arguments = if arguments.is_empty() { "{}" } else { arguments };
    axolithe_core::json::lire(arguments.as_bytes())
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
            None => durees.max.min(durees.min.max(axolithe_store::js::arrondi(voulue))),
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

impl Distant {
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
                "En ligne, une création à la fois : seule la première image est proposée ; les {} autres se demandent \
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

    /// Une proposition cloud refusée (« Annuler », une carte laissée) : elle part. Faux si ce n'en est pas une.
    pub fn refuser(&self, requete: &str) -> bool {
        tenir(&self.etat).propositions.remove(requete).is_some()
    }

    /// Les propositions d'une conversation effacée (toutes, sans la nommer) sont oubliées, avec les messages qu'elles gardent.
    pub fn oublier_les_propositions(&self, conversation: Option<&str>) {
        tenir(&self.etat)
            .propositions
            .retain(|_, gardee| conversation.is_some_and(|effacee| gardee.conversation != effacee));
    }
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
