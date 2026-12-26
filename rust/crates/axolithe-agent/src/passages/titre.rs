//! Le nom d'une conversation, demandé au modèle de chat une fois qu'il a répondu (lib/conversation-title.mjs) :
//! quatre mots au plus, pour que la liste des conversations ne montre plus une phrase entière. Une conversation qui
//! s'ouvre sur une image est nommée d'après ce qu'elle montre ; une qui s'ouvre sur des mots, d'après ce qu'ils
//! demandent. Une demande à part, courte, sans outils ni réflexion, la même pour le petit modèle local et un modèle
//! distant : une consigne ajoutée à la conversation elle-même est mal suivie par le modèle local. Tant qu'il ne
//! répond pas, et quand il ne peut pas (occupé, pas de vision pour une image), la conversation garde le nom fait de
//! son premier message.

use axolithe_store::texte::{separer_videos, titre_de_conversation};
use serde_json::{Value, json};
use std::time::Duration;

use super::demande::{self, Demander, Reponse};

use super::texte::{BLANCS, blancs_en_un, couper, motif, s, trim};

pub const MOTS_DU_TITRE: usize = 4;
const TEXTE_MAX: usize = 2000;

const CONSIGNE_TEXTE: &str = "You name conversations. Reply with a title of at most four words that says what the message asks for, in the language of the message. Only the title: no quotes, no final punctuation, no explanation.";
const CONSIGNE_IMAGE: &str = "You name conversations. Reply with a title of at most four words, in French, that says what the image shows. Only the title: no quotes, no final punctuation, no explanation.";

motif!(image, r"^data:image/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$");
motif!(
    /// Une réflexion (`<think>…</think>`), retirée.
    reflexion,
    r"<think>[\s\S]*?</think>"
);
motif!(
    /// Ce qu'il dit avant le nom (« Voici un titre : », « Sure! Here is a title: »). Sans `s` ni `k` : `(?i)`
    /// rapproche les mêmes lettres que `/i` de JavaScript.
    annonce,
    r"(?i)^[^:]{0,60}(?-u:\b)(?:titre|title|nom|name|voici|here)(?-u:\b)[^:]{0,40}:".to_string() + &s() + "*"
);
motif!(
    etiquette,
    r"(?i)^(?:\*\*)?(?:titre|title|nom)".to_string() + &s() + "*:" + &s() + "*"
);
motif!(autour_large, format!(r#"^[{BLANCS}"'«“*#-]+|[{BLANCS}"'»”*]+$"#));
motif!(ponctuation_finale, r"[.!?;:,…]+$");
motif!(autour, format!(r#"^[{BLANCS}"'«“*]+|[{BLANCS}"'»”*]+$"#));
motif!(
    /// Les refus de `REFUSAL`, sauf « désolé » seul (son regard en avant est écrit à la main, `desole_seul`). Le
    /// `/i` de JavaScript sans `u` : les lettres s et k en classes (« ſ » et le signe Kelvin n'y entrent pas).
    refus,
    {
        let s = s();
        format!(
            "^(?:[jJ][eE]{s}+(?:[sS][uU][iI][sS]{s}+)?[dD][éÉeE][sS][oO][lL][éÉeE]|[jJ][eE]{s}+[nN][eE]{s}+[pP][eE][uU][xX]|[iI](?:'|’|{a}){m}{s}+[sS][oO][rR][rR][yY]|[sS][oO][rR][rR][yY](?-u:\\b)|[iI]{s}+[cC][aA][nN](?:'|’)?(?:[nN][oO])?[tT](?-u:\\b)|[aA][sS] [aA][nN] [aA][iI])",
            a = " [aA]",
            m = "[mM]",
        )
    }
);

/// Une lettre de `[a-zà-ÿ]` lue sans casse par JavaScript (`/i` sans `u` : une lettre compte si sa majuscule, d'un
/// seul caractère et pas ASCII pour une lettre qui ne l'est pas, est dans la classe mise en majuscules).
fn lettre_de_la_classe(c: char) -> bool {
    let haute = {
        let mut majuscules = c.to_uppercase();
        match (majuscules.next(), majuscules.next()) {
            (Some(seule), None) if !(c as u32 >= 128 && (seule as u32) < 128) => seule,
            (Some(_), _) | (None, _) => c,
        }
    };
    let dans = |x: char| x.is_ascii_lowercase() || ('à'..='ÿ').contains(&x);
    let classe_haute = |x: char| {
        let mut majuscules = x.to_uppercase();
        match (majuscules.next(), majuscules.next()) {
            (Some(seule), None) if !(x as u32 >= 128 && (seule as u32) < 128) => seule,
            (Some(_), _) | (None, _) => x,
        }
    };
    // La classe mise en majuscules : ses lettres, chacune par sa majuscule.
    ('a'..='z')
        .chain('à'..='ÿ')
        .filter(|x| dans(*x))
        .any(|x| classe_haute(x) == haute)
}

/// « désolé » ou « désolée » au début, sans lettre après (`d[ée]sol[ée]e?(?![a-zà-ÿ])`, sans casse).
fn desole_seul(ligne: &str) -> bool {
    let lettres: Vec<char> = ligne.chars().collect();
    let est = |rang: usize, choix: &[char]| lettres.get(rang).is_some_and(|c| choix.contains(c));
    let debut = est(0, &['d', 'D'])
        && est(1, &['é', 'É', 'e', 'E'])
        && est(2, &['s', 'S'])
        && est(3, &['o', 'O'])
        && est(4, &['l', 'L'])
        && est(5, &['é', 'É', 'e', 'E']);
    if !debut {
        return false;
    }
    let libre = |rang: usize| lettres.get(rang).is_none_or(|c| !lettre_de_la_classe(*c));
    (est(6, &['e', 'E']) && libre(7)) || libre(6)
}

fn refus_dit(ligne: &str) -> bool {
    refus().is_match(ligne) || desole_seul(ligne)
}

/// Ce que le modèle reçoit pour le premier message d'une conversation (`content`, tel que la page l'envoie au
/// chat) : la demande, ou rien quand il n'y a de quoi la nommer. `vision` : le modèle voit les images ; sans elle,
/// une image est laissée de côté pour les mots qui l'accompagnent.
pub fn demande(contenu: &Value, vision: bool) -> Option<Value> {
    let une = [json!({"type": "text", "text": contenu})];
    let parties: &[Value] = match contenu {
        Value::String(_) => &une,
        Value::Array(parties) => parties,
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::Object(_) => &[],
    };
    if vision {
        let trouvee = parties.iter().find_map(|partie| {
            if partie.get("type").and_then(Value::as_str) != Some("image_url") {
                return None;
            }
            let adresse = partie.get("image_url")?.get("url")?.as_str()?;
            image().is_match(adresse).then_some(adresse)
        });
        if let Some(adresse) = trouvee {
            return Some(json!([
                { "role": "system", "content": CONSIGNE_IMAGE },
                { "role": "user", "content": [{ "type": "image_url", "image_url": { "url": adresse } }] },
            ]));
        }
    }
    // Les mots de l'utilisateur : le prompt seul d'une création du Studio, sans la ligne d'une vidéo jointe.
    let dit: Vec<String> = parties
        .iter()
        .filter(|partie| partie.get("type").and_then(Value::as_str) == Some("text"))
        .filter_map(|partie| partie.get("text").and_then(Value::as_str))
        .map(|texte| separer_videos(&titre_de_conversation(texte)).texte)
        .collect();
    let joint = dit.join("\n");
    let mut dit = trim(&joint);
    // Ce que la page écrit pour un message d'images seules : pas un mot de l'utilisateur.
    if dit == "Décris les images." {
        dit = "";
    }
    let dit = couper(dit, TEXTE_MAX);
    if dit.is_empty() {
        return None;
    }
    Some(json!([
        { "role": "system", "content": CONSIGNE_TEXTE },
        { "role": "user", "content": dit },
    ]))
}

/// La réponse du modèle faite nom : sa première ligne, sans réflexion, étiquette (« Titre : »), guillemets ni
/// ponctuation finale ; quatre mots au plus, « ... » après le quatrième quand il en a écrit plus. Vide quand rien
/// d'utilisable n'est revenu.
pub fn titre_court(reponse: &Value) -> String {
    // Une réponse qui n'est pas des mots (une liste de parties, un objet) n'est pas un nom : écrite telle quelle,
    // la conversation s'appelait « [object Object] » pour de bon.
    let Some(texte) = reponse.as_str() else {
        return String::new();
    };
    let sans_reflexion = reflexion().replace_all(texte, " ");
    // Une réflexion laissée ouverte, un refus ou une excuse : pas de nom non plus (coupé à quatre mots, « Je suis
    // désolé, je... » remplaçait un premier message qui en disait plus, et n'est jamais redemandé).
    if sans_reflexion.to_ascii_lowercase().contains("<think") {
        return String::new();
    }
    let ligne = sans_reflexion
        .split('\n')
        .map(trim)
        .find(|ligne| !ligne.is_empty())
        .unwrap_or("");
    if refus_dit(ligne) {
        return String::new();
    }
    let nettoye = annonce().replace(ligne, "");
    let nettoye = etiquette().replace(&nettoye, "");
    let nettoye = autour_large().replace_all(&nettoye, "");
    let nettoye = ponctuation_finale().replace(&nettoye, "");
    let nettoye = autour().replace_all(&nettoye, "");
    let nettoye = blancs_en_un(&nettoye);
    let nettoye = trim(&nettoye);
    if nettoye.is_empty() {
        return String::new();
    }
    let mots: Vec<&str> = nettoye.split(' ').collect();
    // Une phrase entière n'est pas un nom : celui fait du premier message reste.
    if mots.len() > MOTS_DU_TITRE * 2 {
        return String::new();
    }
    let garde = couper(&mots[..mots.len().min(MOTS_DU_TITRE)].join(" "), 100);
    if mots.len() > MOTS_DU_TITRE {
        // Un tiret coupé de sa suite ne reste pas (« Phare, barque, aube — un film »), ni dans le nom d'un dossier.
        let garde = garde.trim_end_matches([' ', '-', '–', '—']);
        ponctuation_finale().replace(garde, "").into_owned() + "..."
    } else {
        garde
    }
}

/// Le corps de la demande : quelques mots, sans outil ni réflexion.
pub fn corps(messages: Value) -> Value {
    demande::corps(messages, 40, 0.2)
}

/// Le nom demandé au modèle (`demande`), lu par `titre_court` ; vide sans réponse en 30 s, refusée ou
/// illisible : le nom fait du premier message reste, et la route redemande plus tard.
pub async fn nommer<M: Demander>(modele: &M, messages: Value) -> String {
    let reponse = demande::demander(modele, corps(messages), true, Duration::from_secs(30), None).await;
    match reponse {
        Ok(Reponse::Corps(corps)) => titre_court(demande::contenu(&corps).unwrap_or(&Value::Null)),
        Ok(Reponse::Refusee { .. }) | Err(_) => String::new(),
    }
}

#[cfg(test)]
mod essais;
