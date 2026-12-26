//! Le prompt d'un personnage mis dans une vidéo existante, écrit par un passage à lui (lib/scene-prompt.mjs).
//!
//! Ce prompt dit deux choses de deux sources : ce que la vidéo montre (le lieu, la lumière, ce que sa personne fait
//! et tient) et l'allure du personnage. Laissé au modèle de chat au milieu d'une conversation, il était écrit sans
//! la vidéo sous les yeux : une pomme essuyée d'un mouchoir devenait un mouchoir seul, puis un verger une pièce aux
//! murs blancs. Ici l'application montre elle-même les images de la vidéo et celle du personnage à une demande qui
//! ne fait rien d'autre : à l'appel de l'outil du chat, et quand « Enrichir » est cliqué dans le Studio.
//!
//! Les images viennent de la bibliothèque, de la conversation ou d'un résultat d'avant : `Sources` les donne.

use std::future::Future;
use std::time::Duration;

use axolithe_core::{Annulation, Code, Probleme};
use serde_json::{Value, json};

use super::demande::{self, Demander, Echec, Reponse};
use super::studio::{chaine_js, prompt_enrichi};
use super::texte::{BLANCS, couper, motif, mots_js, s, trim};
use crate::serie::{fait, texte_fait};
use crate::valeur::ecrit_par_l_utilisateur;

/// Les images de la vidéo montrées, au plus.
const IMAGES: usize = 3;
/// Sous ce nombre de mots, une réponse n'est pas la description d'une vidéo.
const MOINS: usize = 25;

const CONSIGNE: &str = "You write the prompt of a video for a video model that knows nothing but this prompt. In that video, the character of an image takes the place of a person (or an animal) of an existing video. You are shown frames of the existing video, in order, then the image of the character. From the frames: the place, the light, the framing, and what the person does from the first frame to the last, with every object they hold or touch. All of it stays exactly as the frames show it. The person of the frames is not in the video: nothing of their face, their hair, their clothes or what they wear on their head is described. From the image of the character: only how the character looks (age, hair with its colour, clothes with their colours). Never describe the place, the pose or the background of that image. What the user asks for comes first: when they ask for a change (other clothes, another object, another weather), write that change in place of what the pictures show for that detail, as if it had always been so, and keep everything else. Write one paragraph of four to six sentences in English, present tense: the character with that look, doing what the person of the frames does, in the place of the frames. Only concrete, visible things. Never mention frames, a source video, a reference image or that someone is replaced. Answer with the prompt alone: no preamble, no title, no quotes, no list.";

/// Une image montrée au modèle.
pub fn image(adresse: &Value) -> Value {
    json!({ "type": "image_url", "image_url": { "url": adresse } })
}

/// `String(texte ?? '').trim().slice(0, plus)`.
pub fn mots(texte: &Value, plus: usize) -> String {
    couper(trim(&chaine_js(texte)), plus)
}

/// Les messages de la demande : les images de la vidéo dans l'ordre, celle du personnage, ce que l'utilisateur a
/// demandé dans ses mots, et un premier jet écrit sans les images, gardé pour ce qu'il demandait au-delà d'elles.
pub fn messages(images: &[Value], personnage: &Value, demande: &Value, jet: &Value) -> Value {
    let (demande, jet) = (mots(demande, 2000), mots(jet, 2000));
    let mut texte = String::new();
    if !demande.is_empty() {
        texte.push_str(&format!(
            "What the user asked, in their own language (it must be in the prompt, in English): « {demande} »\n"
        ));
    }
    if !jet.is_empty() {
        texte.push_str(&format!(
            "A first draft, written without seeing the frames (keep only what the user asked for): {jet}\n"
        ));
    }
    texte.push_str("Write the prompt now.");
    let mut contenu =
        vec![json!({ "type": "text", "text": format!("Frames of the existing video, in order ({}):", images.len()) })];
    contenu.extend(images.iter().map(image));
    contenu.push(json!({ "type": "text", "text": "The image of the character:" }));
    contenu.push(image(personnage));
    contenu.push(json!({ "type": "text", "text": texte }));
    json!([{ "role": "system", "content": CONSIGNE }, { "role": "user", "content": contenu }])
}

/// `/(?:…)\b/i` de JavaScript sans `u` : chaque lettre ASCII en classe, pour que « ſ » et le signe Kelvin n'y
/// entrent pas.
pub(crate) fn sans_casse(mot: &str) -> String {
    mot.chars()
        .map(|c| {
            if c.is_ascii_alphabetic() {
                format!("[{}{}]", c.to_ascii_lowercase(), c.to_ascii_uppercase())
            } else {
                c.to_string()
            }
        })
        .collect()
}

motif!(
    /// Qui il remplace, et tout ce qui suit.
    remplace,
    format!(
        r"[{BLANCS},;]+(?:{qui}{s}+)?(?:{a}|{b}|{c}|{d})(?-u:\b)[\s\S]*$",
        s = s(),
        qui = sans_casse("who"),
        a = sans_casse("replaces"),
        b = sans_casse("replacing"),
        c = sans_casse("takes the place of"),
        d = sans_casse("taking the place of"),
    )
);
motif!(fin_de_phrase, format!(r"[.{BLANCS}]+$"));
motif!(article, r"^(A|An|The)(?-u:\b)");

/// Le prompt de l'image d'un personnage à mettre dans une vidéo, faite avant la vidéo (`characterPrompt`) : le
/// personnage seul, entier et grand dans le cadre, sur un fond uni. Qui il remplace n'en fait pas partie.
pub fn prompt_du_personnage(decrit: &Value) -> String {
    let qui = mots(decrit, 600);
    let qui = remplace().replace(&qui, "");
    let qui = fin_de_phrase().replace(&qui, "");
    let qui = article().replace(&qui, |trouve: &regex::Captures<'_>| trouve[0].to_lowercase());
    format!(
        "A full-length photo of {qui}, alone, standing and facing the camera, the whole figure from head to feet filling the height of the frame. Plain light grey studio background with nothing else in it, soft even light, sharp and realistic, true colours."
    )
}

/// Qui dessiner quand `replace_character` vient sans personnage (`characterOf`) : la première phrase de son prompt.
pub fn personnage_de(prompt: &Value) -> String {
    let texte = mots(prompt, 600);
    let mut precedent: Option<char> = None;
    for (octet, c) in texte.char_indices() {
        if super::texte::blanc(c) && precedent.is_some_and(|p| matches!(p, '.' | '!' | '?')) {
            return trim(&texte[..octet]).to_string();
        }
        precedent = Some(c);
    }
    trim(&texte).to_string()
}

/// Les images d'une source, en adresses `data:`.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Lues {
    pub adresses: Vec<Value>,
    /// Ce qui est donné comme vidéo l'est-il ? Rien quand on ne le sait pas.
    pub video: Option<bool>,
}

/// D'où viennent les images d'un appel : la bibliothèque, les vignettes, les fichiers des résultats.
pub trait Sources: Sync {
    /// La fiche active d'une ressource de la bibliothèque (`resources.readActive`) : `{ mime, frames: [{ url }] }`.
    fn ressource(&self, id: &str) -> impl Future<Output = Result<Value, Probleme>> + Send;
    /// Quelques images de la vidéo d'un résultat, lues de son fichier (`outputFrames`) ; rien sinon.
    fn images_de_sortie(
        &self,
        conversation: &str,
        sortie: &str,
        rang: f64,
    ) -> impl Future<Output = Option<Lues>> + Send;
    /// La petite image gardée d'un résultat, sous sa clé `conversation.sortie.rang`.
    fn vignette(&self, cle: &str) -> impl Future<Output = Option<Vec<u8>>> + Send;
    /// Le fichier d'un résultat en adresse `data:` (`original`) ; rien sans lui.
    fn original(
        &self,
        conversation: Option<&str>,
        sortie: &str,
        rang: f64,
    ) -> impl Future<Output = Option<String>> + Send;
}

/// `Number(valeur ?? 0)` de JavaScript.
pub(crate) fn nombre_js(valeur: Option<&Value>) -> f64 {
    match valeur {
        None | Some(Value::Null) => 0.0,
        Some(Value::Bool(oui)) => f64::from(u8::from(*oui)),
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(texte)) => {
            let texte = trim(texte);
            if texte.is_empty() {
                0.0
            } else {
                texte.parse().unwrap_or(f64::NAN)
            }
        }
        Some(Value::Array(_) | Value::Object(_)) => f64::NAN,
    }
}

/// Les images jointes par l'utilisateur à la conversation, par leur rang (celles que la page a montrées au modèle
/// laissées de côté).
fn images_jointes(messages: &[Value]) -> Vec<&Value> {
    messages
        .iter()
        .filter(|message| ecrit_par_l_utilisateur(message))
        .filter_map(|message| message.get("content").and_then(Value::as_array))
        .flatten()
        .filter(|partie| partie.get("type").and_then(Value::as_str) == Some("image_url"))
        .filter_map(|partie| {
            partie
                .get("image_url")
                .and_then(|i| i.get("url"))
                .filter(|u| u.is_string())
        })
        .collect()
}

/// Où chercher : les sources, les messages de la conversation et la conversation de l'appel.
pub struct Lieux<'a, S> {
    pub sources: &'a S,
    pub messages: &'a [Value],
    pub conversation: Option<&'a str>,
}

/// Les images d'une source d'un appel (`picturesOf`) : les images gardées d'une ressource, une image jointe (par
/// son rang), ou un résultat d'avant : quelques images de sa vidéo lues de son fichier, sinon sa petite image.
pub async fn images_de<S: Sources>(source: &Value, lieux: &Lieux<'_, S>) -> Result<Lues, Probleme> {
    if !source.is_object() {
        return Ok(Lues::default());
    }
    if let Some(id) = source.get("resource").and_then(Value::as_str) {
        let fiche = lieux.sources.ressource(id).await?;
        let adresses: Vec<Value> = fiche
            .get("frames")
            .and_then(Value::as_array)
            .map(|images| {
                images
                    .iter()
                    .map(|image| image.get("url").cloned().unwrap_or(Value::Null))
                    .collect()
            })
            .unwrap_or_default();
        // Une image nommée (une vidéo donnée comme image) est celle voulue.
        let nommee = axolithe_store::js::entier(source.get("frame"))
            .and_then(|rang| usize::try_from(rang).ok())
            .and_then(|rang| adresses.get(rang))
            .filter(|adresse| axolithe_store::js::vrai(Some(adresse)))
            .cloned();
        let video = fiche
            .get("mime")
            .and_then(Value::as_str)
            .is_some_and(|mime| mime.starts_with("video/"));
        return Ok(Lues {
            adresses: nommee.map_or(adresses, |nommee| vec![nommee]),
            video: Some(video),
        });
    }
    if axolithe_store::js::entier(source.get("image")).is_some() {
        let jointes = images_jointes(lieux.messages);
        let rang = axolithe_store::js::entier(source.get("image")).and_then(|rang| usize::try_from(rang).ok());
        let adresse = rang
            .and_then(|rang| jointes.get(rang))
            .filter(|a| axolithe_store::js::vrai(Some(a)));
        return Ok(Lues {
            adresses: adresse.map(|a| vec![(*a).clone()]).unwrap_or_default(),
            video: None,
        });
    }
    let sortie = source.get("output").and_then(Value::as_str);
    // Faite dans une autre conversation du projet (la Sortie du Studio est celle du projet).
    let conversation = match (sortie, source.get("conversation").and_then(Value::as_str)) {
        (Some(_), Some(autre)) => Some(autre),
        (Some(_) | None, Some(_) | None) => lieux.conversation,
    };
    let (Some(sortie), Some(conversation)) = (sortie, conversation.filter(|c| !c.is_empty())) else {
        return Ok(Lues::default());
    };
    let rang = nombre_js(source.get("index"));
    // Une vidéo faite avant : ce qui s'y passe, pas seulement sa première image.
    let lues = lieux.sources.images_de_sortie(conversation, sortie, rang).await;
    if let Some(lues) = &lues
        && !lues.adresses.is_empty()
    {
        return Ok(lues.clone());
    }
    let cle = format!("{conversation}.{sortie}.{}", super::texte::nombre(rang));
    let adresses = match lieux.sources.vignette(&cle).await {
        Some(octets) => vec![json!(format!("data:image/jpeg;base64,{}", base64_de(&octets)))],
        None => Vec::new(),
    };
    Ok(Lues {
        adresses,
        video: lues.and_then(|lues| lues.video),
    })
}

fn base64_de(octets: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.encode(octets)
}

/// Les images qu'un appel donne (`scenePictures`) : des images de sa vidéo et celle de son personnage, d'où
/// qu'elles viennent. Rien quand elles ne peuvent pas être montrées, ou quand ce qui est donné comme vidéo est une
/// image.
pub async fn images_de_la_scene<S: Sources>(arguments: &Value, lieux: &Lieux<'_, S>) -> Option<(Vec<Value>, Value)> {
    let null = Value::Null;
    let (clip, personne) = (
        images_de(arguments.get("source").unwrap_or(&null), lieux).await.ok()?,
        images_de(arguments.get("reference").unwrap_or(&null), lieux)
            .await
            .ok()?,
    );
    if clip.adresses.is_empty() || clip.video == Some(false) || personne.adresses.is_empty() {
        return None;
    }
    Some((
        clip.adresses.into_iter().take(IMAGES).collect(),
        personne.adresses[0].clone(),
    ))
}

/// Ce que devient l'appel.
#[derive(Debug, Clone, PartialEq)]
pub enum Ecrit {
    /// Les arguments, avec le prompt écrit d'après les images.
    Prompt(Value),
    /// Les arguments tels qu'ils sont venus, et pourquoi le prompt n'a pas été écrit (dit par qui l'a demandé).
    Garde(String),
}

/// Ce qu'un appel reçoit pour écrire son prompt d'après les images.
pub struct Ecrire<'a> {
    /// Ce que l'utilisateur a demandé dans ses mots.
    pub demande: &'a Value,
    /// Un prompt écrit sans les images, quand il y en a un à côté de la demande ; rien : celui de l'appel.
    pub jet: Option<&'a Value>,
    pub delai: Duration,
}

/// Les arguments d'un appel avec son prompt écrit d'après les images (`withScenePrompt`), ou tels quels quand il
/// ne peut pas l'être : pas de vision, images hors de portée, modèle muet ou lent. Un prompt moins bon n'arrête
/// jamais une vidéo. Arrêté par qui l'a demandé, il s'arrête aussi (`Echec::Arretee`).
pub async fn avec_prompt<M: Demander, S: Sources>(
    arguments: &Value,
    modele: &M,
    lieux: &Lieux<'_, S>,
    ecrire: &Ecrire<'_>,
    arret: Option<&Annulation>,
) -> Result<Ecrit, Echec> {
    let arrete = || arret.is_some_and(Annulation::est_annulee);
    if arrete() {
        return Err(Echec::Arretee);
    }
    let garde = |code: Code| Ok(Ecrit::Garde(Probleme::new(code).texte()));
    let etat = modele.etat();
    if !etat.vision || !etat.pret {
        return garde(if etat.vision {
            Code::SceneModelePasPret
        } else {
            Code::SceneSansVision
        });
    }
    let Some((images, personnage)) = images_de_la_scene(arguments, lieux).await else {
        return garde(Code::SceneImagesIntrouvables);
    };
    let null = Value::Null;
    let jet = ecrire.jet.unwrap_or_else(|| arguments.get("prompt").unwrap_or(&null));
    let corps = demande::corps(messages(&images, &personnage, ecrire.demande, jet), 500, 0.2);
    let reponse = demande::demander(modele, corps, false, ecrire.delai, arret).await;
    if arrete() {
        return Err(Echec::Arretee);
    }
    match reponse {
        Ok(Reponse::Corps(corps)) => {
            let prompt = prompt_enrichi(demande::contenu(&corps).unwrap_or(&Value::Null));
            if mots_js(&prompt).len() >= MOINS {
                let mut ecrits = arguments.clone();
                if let Some(objet) = ecrits.as_object_mut() {
                    objet.insert("prompt".into(), json!(prompt));
                }
                return Ok(Ecrit::Prompt(ecrits));
            }
            garde(Code::SceneTropCourt)
        }
        Ok(Reponse::Refusee { statut, .. }) => Ok(Ecrit::Garde(
            Probleme::new(Code::SceneRefusee).avec("statut", statut).texte(),
        )),
        Err(Echec::Arretee) => Err(Echec::Arretee),
        Err(Echec::Delai) => {
            let secondes = super::texte::nombre(axolithe_store::js::arrondi(ecrire.delai.as_secs_f64()));
            Ok(Ecrit::Garde(
                Probleme::new(Code::SceneSansReponse).avec("secondes", secondes).texte(),
            ))
        }
        Err(Echec::Autre(_)) => garde(Code::SceneErreur),
    }
}

/// `sameVideo` : la même vidéo, ressource ou résultat (et son rang).
fn meme_video(a: &Value, b: &Value) -> bool {
    if !axolithe_store::js::vrai(Some(a)) || !axolithe_store::js::vrai(Some(b)) {
        return false;
    }
    let ressource = a.get("resource").and_then(Value::as_str);
    if ressource.is_some()
        && a.get("resource")
            .zip(b.get("resource"))
            .is_some_and(|(x, y)| crate::valeur::identiques(x, y))
    {
        return true;
    }
    a.get("output").and_then(Value::as_str).is_some()
        && a.get("output")
            .zip(b.get("output"))
            .is_some_and(|(x, y)| crate::valeur::identiques(x, y))
        && nombre_js(a.get("index")) == nombre_js(b.get("index"))
}

/// La vidéo et le personnage du dernier remplacement fait dans la conversation depuis la vidéo `source`, ou de
/// celui qui a fait `source` (`lastReplacement`) : `{ source, reference }`, comme `replace_character` les prend.
pub fn dernier_remplacement(messages: &[Value], source: &Value) -> Option<Value> {
    if !source.is_object() {
        return None;
    }
    for message in messages.iter().rev() {
        let Some(contenu) = message.get("content").and_then(Value::as_str) else {
            continue;
        };
        if message.get("role").and_then(Value::as_str) != Some("tool") || !contenu.contains("\"replace_again\"") {
            continue;
        }
        let Ok(resultat) = axolithe_core::json::lire(contenu.as_bytes()) else {
            continue;
        };
        let Some(encore) = resultat.get("replace_again") else {
            continue;
        };
        let vrai = |cle: &str| axolithe_store::js::vrai(encore.get(cle));
        if !resultat.get("status").and_then(Value::as_str).is_some_and(fait) || !vrai("source") || !vrai("reference") {
            continue;
        }
        let de_lui = json!({ "output": resultat.get("run_id").cloned().unwrap_or(Value::Null) });
        let de_lui = match resultat.get("run_id") {
            Some(_) => de_lui,
            None => json!({}),
        };
        if meme_video(source, &encore["source"]) || meme_video(source, &de_lui) {
            return Some(encore.clone());
        }
    }
    None
}

/// Les mots d'un message de l'utilisateur. Un message envoyé avec une image est une liste, ses mots puis ses
/// images : lu comme un texte seul, il était passé. Ce que la page écrit pour des images sans un mot n'en est pas un.
fn dit(message: &Value) -> String {
    match message.get("content") {
        Some(Value::String(texte)) => trim(texte).to_string(),
        Some(Value::Array(parties)) => {
            let texte = parties
                .iter()
                .filter(|partie| partie.get("type").and_then(Value::as_str) == Some("text"))
                .filter_map(|partie| partie.get("text").and_then(Value::as_str))
                .map(trim)
                .filter(|texte| !texte.is_empty())
                .collect::<Vec<_>>()
                .join("\n");
            if texte == "Décris les images." {
                String::new()
            } else {
                texte
            }
        }
        Some(_) | None => String::new(),
    }
}

/// Ce que l'utilisateur a demandé du remplacement dans ses mots (`askedSince`) : ses messages depuis le dernier
/// remplacement fait (une correction se dit souvent en deux), les trois derniers au plus.
pub fn demande_depuis(messages: &[Value]) -> String {
    let appels: Vec<Option<&Value>> = messages
        .iter()
        .filter(|message| message.get("role").and_then(Value::as_str) == Some("assistant"))
        .filter_map(|message| message.get("tool_calls").and_then(Value::as_array))
        .flatten()
        .filter(|appel| {
            appel
                .get("function")
                .and_then(|f| f.get("name"))
                .and_then(Value::as_str)
                == Some("replace_character")
        })
        .map(|appel| appel.get("id"))
        .collect();
    let fait = messages.iter().rposition(|message| {
        message.get("role").and_then(Value::as_str) == Some("tool")
            && appels.iter().any(|id| match (id, message.get("tool_call_id")) {
                (None, None) => true,
                (Some(a), Some(b)) => crate::valeur::identiques(a, b),
                (Some(_), None) | (None, Some(_)) => false,
            })
            && message.get("content").and_then(Value::as_str).is_some_and(texte_fait)
    });
    let depuis = fait.map_or(0, |fait| fait + 1);
    let dits: Vec<String> = messages[depuis..]
        .iter()
        .filter(|message| ecrit_par_l_utilisateur(message))
        .map(dit)
        .filter(|texte| !texte.is_empty())
        .collect();
    let derniers = &dits[dits.len().saturating_sub(3)..];
    couper(&derniers.join("\n"), 2000)
}

#[cfg(test)]
mod essais;
