//! Le Studio : les outils de création à la main, sans le modèle de chat (lib/studio.mjs). Ses résultats sont gardés
//! comme ceux d'une conversation, sous un identifiant fixe qui n'est celui d'aucune conversation. Et « Enrichir » :
//! ce que l'utilisateur a tapé, réécrit par le modèle de chat en un prompt entier.

use std::time::Duration;

use moodix_core::{Annulation, Code, Probleme};
use serde_json::{Map, Value, json};

use super::demande::{self, Demander, Echec, Reponse};
use super::texte::{couper, lettre, motif, s, trim};

/// L'identifiant sous lequel le Studio garde ses créations.
pub const STUDIO_ID: &str = "57ad1000-0000-4000-8000-000000000001";

/// Ce que le Studio peut lancer lui-même : le clic sur « Générer » est l'accord. « Changer la caméra » d'un clip et
/// l'objet 3D d'une image ne se font qu'à la main, jamais par un outil de Moodix AI.
pub const STUDIO_VERBES: [&str; 9] = [
    "create_image",
    "create_video",
    "extend_video",
    "replace_character",
    "create_audio",
    "upscale",
    "interpolate",
    "refilm_video",
    "create_object",
];

/// Ce que chaque verbe crée, dit au modèle de chat ; un autre verbe est une image.
fn cree(verbe: &str) -> Option<&'static str> {
    Some(match verbe {
        "create_image" => "an image",
        "create_video" => "a video clip",
        "extend_video" => "the continuation of a video clip",
        "replace_character" => {
            "a video in which the character of an image takes the place of a person of an existing video"
        }
        "create_audio" => "a sound",
        _ => return None,
    })
}

/// Ce qu'une image donnée au générateur est, dit au modèle de chat avant elle. Une vidéo donne sa dernière image.
fn etiquette(role: &str, verbe: &str, rang: usize) -> String {
    match role {
        "start_image" => "The picture the clip starts on:".into(),
        "end_image" => "The picture the clip ends on:".into(),
        "reference" => {
            format!("Subject {rang}, a character, an object or a place to show as it looks here:")
        }
        _ => match verbe {
            "create_image" => "The image to edit:".into(),
            "extend_video" => "The last picture of the clip this one goes on from:".into(),
            "create_audio" => "A picture of what the sound goes with:".into(),
            _ => "A picture given to the generator:".into(),
        },
    }
}

/// `String(valeur ?? '')` de JavaScript.
pub fn chaine_js(valeur: &Value) -> String {
    match valeur {
        Value::Null => String::new(),
        Value::String(texte) => texte.clone(),
        Value::Bool(oui) => oui.to_string(),
        Value::Number(nombre) => super::texte::nombre(nombre.as_f64().unwrap_or(f64::NAN)),
        Value::Array(elements) => elements
            .iter()
            .map(|element| match element {
                Value::Null => String::new(),
                Value::String(_) | Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_) => {
                    chaine_js(element)
                }
            })
            .collect::<Vec<_>>()
            .join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}

/// Le prompt d'une famille qui lit le sien à sa façon (`familyPrompt`) : Qwen-Image-Edit, une consigne qui modifie
/// les images données. Vide pour toute autre.
pub fn prompt_de_famille<'a>(manifestes: &'a Map<String, Value>, famille: &Value, verbe: &str) -> &'a str {
    famille
        .as_str()
        .and_then(|nom| manifestes.get(nom))
        .and_then(|manifeste| manifeste.get("prompts"))
        .and_then(|prompts| prompts.get(verbe))
        .and_then(Value::as_str)
        .unwrap_or_default()
}

/// Ce que doit être le prompt d'un verbe (`TASKS[verbe].prompt`).
pub fn guide_du_verbe<'a>(taches: &'a Map<String, Value>, verbe: &str) -> &'a str {
    taches
        .get(verbe)
        .and_then(|tache| tache.get("prompt"))
        .and_then(Value::as_str)
        .unwrap_or_default()
}

/// Ce qu'« Enrichir » reçoit de la page.
#[derive(Debug, Clone, Default)]
pub struct Enrichir<'a> {
    pub prompt: &'a Value,
    pub verbe: &'a Value,
    /// Les consignes de l'utilisateur (celles de toute l'application), qui l'emportent.
    pub preferences: &'a str,
    pub famille: &'a Value,
    /// Les images données au générateur, montrées au modèle : `[{ role, url }]`.
    pub images: &'a [Value],
}

/// Les messages qui font du texte tapé dans le Studio le prompt entier d'un générateur (`enrichMessages`) : rien de
/// demandé n'est retiré, ce qui manque est ajouté.
pub fn messages(demande: &Enrichir<'_>, taches: &Map<String, Value>, manifestes: &Map<String, Value>) -> Value {
    let verbe = demande
        .verbe
        .as_str()
        .filter(|verbe| cree(verbe).is_some())
        .unwrap_or("create_image");
    let ce_qui_est_cree = cree(verbe).unwrap_or("an image");
    let idee = couper(trim(&chaine_js(demande.prompt)), 4000);
    let souhaits = couper(trim(demande.preferences), 2000);
    let montrees: Vec<&Value> = demande
        .images
        .iter()
        .filter(|image| {
            image
                .get("url")
                .and_then(Value::as_str)
                .is_some_and(|url| !url.is_empty())
        })
        .collect();
    let propre = prompt_de_famille(manifestes, demande.famille, verbe);
    let mut consigne = if propre.is_empty() {
        format!(
            "You rewrite what the user typed into the prompt of {ce_qui_est_cree}, for a generator that {}Keep everything the user asked for (the subject, the action, the place, the mood, any words to show or to say) and add what is missing. What the prompt must be: {} ",
            if montrees.is_empty() {
                "only reads this prompt. "
            } else {
                "is given the pictures shown here and this prompt. "
            },
            guide_du_verbe(taches, verbe)
        )
    } else {
        format!(
            "You rewrite what the user typed into the prompt of {ce_qui_est_cree}. Keep everything the user asked for. What the prompt must be: {propre} "
        )
    };
    if !montrees.is_empty() {
        // Le prompt s'accorde aux images que le générateur reçoit : un astronaute sur la Lune le reste.
        consigne.push_str("The prompt must agree with the pictures shown: the same people, things, place, light and style, described as they look there, nothing they contradict. What the user typed says what must happen or change: it stays the heart of the prompt. Never mention a picture, a photo or a frame. ");
    }
    consigne.push_str("Answer with the prompt alone: no preamble, no title, no quotes, no list, no explanation.");
    if !souhaits.is_empty() {
        consigne.push_str(&format!(
            "\nThe user's standing instructions, which come first where they differ: {souhaits}"
        ));
    }
    let contenu = if montrees.is_empty() {
        json!(idee)
    } else {
        let mut rang = 0;
        let mut parties = Vec::new();
        for image in montrees {
            let role = image.get("role").and_then(Value::as_str).unwrap_or_default();
            if role == "reference" {
                rang += 1;
            }
            parties.push(json!({ "type": "text", "text": etiquette(role, verbe, rang) }));
            parties.push(json!({ "type": "image_url", "image_url": { "url": image["url"] } }));
        }
        parties.push(json!({ "type": "text", "text": format!("What the user typed:\n{idee}") }));
        Value::Array(parties)
    };
    json!([
        { "role": "system", "content": consigne },
        { "role": "user", "content": contenu },
    ])
}

motif!(reflexion, r"<think>[\s\S]*?</think>");
motif!(
    etiquette_prompt,
    format!("(?i)^(?:enriched |rewritten |final )?prompt{s}*:{s}*", s = s())
);

/// Un texte sans la paire de guillemets qui l'entoure tout entier, et seulement elle : une qui finit ou commence les
/// paroles dites (`A man says: "Hello."`) reste. Une apostrophe entre deux lettres (`'A fox's tail'`) n'en est pas.
fn sans_guillemets(texte: &str) -> String {
    let entier = trim(texte);
    let mut lettres = entier.chars();
    let ouvrant = lettres.next();
    let fermant = match ouvrant {
        Some('"') => '"',
        Some('\'') => '\'',
        Some('«') => '»',
        Some('“') => '”',
        Some(_) | None => return entier.to_string(),
    };
    if entier.chars().count() < 2 || !entier.ends_with(fermant) {
        return entier.to_string();
    }
    let ouvrant = ouvrant.unwrap_or_default();
    let dedans: String = {
        let mut tous: Vec<char> = entier.chars().collect();
        tous.remove(0);
        tous.pop();
        tous.into_iter().collect()
    };
    let marques: String = if ouvrant == '\'' {
        let tous: Vec<char> = dedans.chars().collect();
        tous.iter()
            .enumerate()
            .filter(|&(rang, &c)| {
                !(c == '\''
                    && rang > 0
                    && lettre(tous[rang - 1])
                    && tous.get(rang + 1).is_some_and(|apres| lettre(*apres)))
            })
            .map(|(_, c)| *c)
            .collect()
    } else {
        dedans.clone()
    };
    if marques.contains(ouvrant) || marques.contains(fermant) {
        entier.to_string()
    } else {
        trim(&dedans).to_string()
    }
}

/// La réponse du modèle faite prompt seul (`enrichedPrompt`) : sans réflexion, étiquette ni guillemets autour ;
/// 4 000 caractères au plus.
pub fn prompt_enrichi(reponse: &Value) -> String {
    let texte = reflexion().replace_all(&chaine_js(reponse), " ").into_owned();
    let lignes: Vec<&str> = texte.split('\n').map(trim).filter(|ligne| !ligne.is_empty()).collect();
    let lignes = lignes.join("\n");
    let sans = sans_guillemets(&lignes);
    let sans = etiquette_prompt().replace(&sans, "");
    trim(&couper(&sans_guillemets(&sans), 4000)).to_string()
}

/// Le corps de la demande d'« Enrichir ».
pub fn corps(messages: Value) -> Value {
    demande::corps(messages, 700, 0.7)
}

/// « Enrichir » : le prompt écrit par le modèle, ou le refus dans les mots de l'ancien serveur. `delai` : celui des
/// passages (`enrichTimeoutMs`) ; `arret` : la page partie.
pub async fn enrichir<M: Demander>(
    modele: &M,
    messages: Value,
    delai: Duration,
    arret: Option<&Annulation>,
) -> Result<String, Probleme> {
    let secondes = super::texte::nombre(moodix_store::js::arrondi(delai.as_secs_f64()));
    match demande::demander(modele, corps(messages), false, delai, arret).await {
        Ok(Reponse::Corps(corps)) => {
            let prompt = prompt_enrichi(demande::contenu(&corps).unwrap_or(&Value::Null));
            if prompt.is_empty() {
                Err(Probleme::new(Code::ModeleRienEcrit))
            } else {
                Ok(prompt)
            }
        }
        Ok(Reponse::Refusee { statut, texte }) => Err(Probleme::new(Code::MoteurRefuseRequete)
            .avec("statut", statut)
            .avec("texte", couper(&texte, 500))),
        Err(Echec::Delai) => Err(Probleme::new(if modele.etat().local {
            Code::EnrichirDelaiLocal
        } else {
            Code::EnrichirDelaiDistant
        })
        .avec("secondes", secondes)),
        Err(Echec::Arretee) => Err(Probleme::interne("demande arrêtée par la page")),
        Err(Echec::Autre(cause)) => Err(Probleme::interne(cause)),
    }
}

#[cfg(test)]
mod essais;
