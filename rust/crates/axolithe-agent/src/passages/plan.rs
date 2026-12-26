//! Ce qui se passe dans une prise à faire d'une bobine, écrit par le modèle de chat d'après ses images
//! (lib/plan-prompt.mjs) : l'image où elle commence, celle où elle arrive, ou la fin de la vidéo qu'elle continue.
//! « Le modèle s'occupe de combler les trous » : ici l'application montre elle-même les images à une demande qui ne
//! fait rien d'autre, une prise à la fois, et prend sa réponse pour le texte de la prise. Rien n'est créé par elle.
//!
//! Vu sur sa carte : montré ce qui se passe dans la prise d'avant « pour que l'histoire continue », son modèle local
//! l'a rendu mot pour mot comme seconde prise. Ce texte n'est donc montré qu'à un modèle qui n'est pas le local, et
//! une réponse qui redit la prise d'avant est redemandée une fois, sans lui, pour ce qui diffère dans celle-ci.
//! Sert aussi « Animer » de la fenêtre d'une image : la durée est alors au modèle de choisir.

use std::collections::HashSet;
use std::time::Duration;

use axolithe_core::{Annulation, Code, Probleme};
use serde_json::{Map, Value, json};

use super::demande::{self, Demander, Echec, Reponse};
use super::scene::{Lieux, Sources, image, images_de, mots, nombre_js, sans_casse};
use super::studio::{chaine_js, prompt_enrichi};
use super::texte::{au_dixieme, motif, mots_js, nombre, nombre_lu, s, trim};

/// Sous ce nombre de mots, une réponse n'est pas la description d'une prise.
const MOINS: usize = 15;
/// À partir de cette part de ses suites de mots en commun avec la prise d'avant, une réponse la redit.
const MEME: f64 = 0.7;

/// Une durée dite au modèle : au dixième (« 5 », « 5.2 »).
fn chiffre(valeur: f64) -> String {
    nombre(au_dixieme(valeur))
}

/// Les bornes de la durée qu'il choisit (`lengths`), en secondes.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Durees {
    pub min: f64,
    pub max: f64,
    pub habituelle: f64,
}

motif!(
    /// La durée choisie, à la fin de sa réponse : « Seconds: 6 », sur sa ligne ou non.
    choisie,
    format!(
        r"{s}*\(?{s}*(?:{secondes}|{seconde}|{fr_s}|{fr}|{duree}|{durée}|{longueur}){s}*[:=]{s}*([0-9]+(?:[.,][0-9]+)?){s}*(?:{u_s}|{u_sec}|{secondes}|{seconde}|{fr_s}|{fr})?{s}*\)?\.?{s}*$",
        s = s(),
        secondes = sans_casse("seconds"),
        seconde = sans_casse("second"),
        fr_s = sans_casse("secondes"),
        fr = sans_casse("seconde"),
        duree = sans_casse("duration"),
        durée = format!("{}[éÉ]{}", sans_casse("dur"), sans_casse("e")),
        longueur = sans_casse("length"),
        u_s = sans_casse("s"),
        u_sec = sans_casse("sec"),
    )
);

/// La réponse d'une demande qui choisit la durée de sa prise (`lengthOf`) : le prompt sans la ligne de sa durée, et
/// cette durée tenue dans `durees` ; rien quand il n'en a pas écrit.
pub fn duree_de(texte: &str, durees: &Durees) -> (String, Option<f64>) {
    let Some(trouve) = choisie().captures(texte) else {
        return (trim(texte).to_string(), None);
    };
    let (Some(tout), Some(chiffres)) = (trouve.get(0), trouve.get(1)) else {
        return (trim(texte).to_string(), None);
    };
    let valeur = nombre_lu(&chiffres.as_str().replacen(',', ".", 1));
    let secondes = valeur.is_finite().then(|| durees.max.min(durees.min.max(valeur)));
    (trim(&texte[..tout.start()]).to_string(), secondes)
}

/// Ce que la demande montre et dit.
#[derive(Debug, Clone, Default)]
pub struct Plan<'a> {
    /// Les images où la prise commence et où elle finit (`data:`), une au moins.
    pub debut: &'a str,
    pub fin: &'a str,
    /// Sa durée ; ignorée quand `durees` la laisse au modèle.
    pub secondes: f64,
    /// `extend_video` quand la prise continue une vidéo (`debut` est alors sa dernière image).
    pub suite: bool,
    /// Ce qui se passe dans la prise d'avant, pour que l'histoire continue.
    pub avant: &'a str,
    /// Les consignes de l'utilisateur, qui l'emportent.
    pub preferences: &'a str,
    /// Redemandé après une réponse qui redisait la prise d'avant.
    pub different: bool,
    pub durees: Option<Durees>,
}

/// Les messages de la demande (`planMessages`). `taches` : les verbes des outils (lib/tasks.json).
pub fn messages(plan: &Plan<'_>, taches: &Map<String, Value>) -> Value {
    let (debut, fin, suite) = (plan.debut, plan.fin, plan.suite);
    let souhaits = mots(&json!(plan.preferences), 2000);
    let montre = match (!debut.is_empty(), !fin.is_empty()) {
        (true, true) => format!(
            "{}, then the picture it ends on",
            if suite {
                "the last picture of the shot before it"
            } else {
                "the picture the shot starts on"
            }
        ),
        (true, false) if suite => "the last picture of the shot before it: this shot goes on from there".into(),
        (true, false) => "the picture the shot starts on".into(),
        (false, true | false) => "the picture the shot ends on".into(),
    };
    let demande = match (!debut.is_empty(), !fin.is_empty()) {
        (true, true) => {
            "Say what the first picture shows, then what happens to go from it to the last picture, in the order things happen: who or what moves and how, how the camera moves, and how the shot ends, as the last picture shows it. "
        }
        (true, false) => {
            "Say what the picture shows, then what happens next, in the order things happen: who or what moves and how, how the camera moves, how the shot ends. The same people, the same place and the same light as in the picture. "
        }
        (false, true | false) => {
            "Say what happens in a shot that ends exactly as the picture shows it: the place, who or what is there, what they do to come to that last picture, how the camera moves. "
        }
    };
    let guide = super::studio::guide_du_verbe(taches, if suite { "extend_video" } else { "create_video" });
    let mut consigne = format!(
        "You write the prompt of one shot of a film, for a video model that is given the same pictures and reads nothing else than this prompt. You are shown {montre}. {demande}Only concrete things, seen or heard; nothing the pictures contradict; a simple action that fits the length of the shot. What the prompt must be: {guide} Never mention a picture, a photo, a frame or another shot. Answer with the prompt alone: no preamble, no title, no quotes, no list."
    );
    if let Some(d) = &plan.durees {
        consigne.push_str(&format!(
            " Choose how long the shot lasts, between {} and {} seconds, for the action to be seen whole (about {} seconds suits most actions), and write it after the prompt on a last line of its own: \"Seconds: <number>\".",
            chiffre(d.min),
            chiffre(d.max),
            chiffre(d.habituelle)
        ));
    }
    if !souhaits.is_empty() {
        consigne.push_str(&format!(
            "\nThe user's standing instructions, which come first where they differ: {souhaits}"
        ));
    }
    let mut contenu = Vec::new();
    if !debut.is_empty() {
        let dit = if suite {
            "The last picture of the shot before:"
        } else {
            "The picture the shot starts on:"
        };
        contenu.push(json!({ "type": "text", "text": dit }));
        contenu.push(image(&json!(debut)));
    }
    if !fin.is_empty() {
        contenu.push(json!({ "type": "text", "text": "The picture the shot ends on:" }));
        contenu.push(image(&json!(fin)));
    }
    let mut texte = match &plan.durees {
        Some(d) => format!(
            "The shot lasts between {} and {} seconds: choose.\n",
            chiffre(d.min),
            chiffre(d.max)
        ),
        None => format!("The shot lasts {} seconds.\n", chiffre(plan.secondes)),
    };
    let avant = mots(&json!(plan.avant), 2000);
    if !avant.is_empty() {
        texte.push_str(&format!(
            "What happens in the shot before it, for the story to go on: {}\n",
            mots(&json!(plan.avant), 1200)
        ));
    }
    if plan.different {
        texte.push_str("Another shot of the film shows the same people in the same place. Say precisely what is different in this one: the pose, the hands, the gaze, what has moved, what the camera does.\n");
    }
    texte.push_str("Write the prompt now.");
    contenu.push(json!({ "type": "text", "text": texte }));
    json!([{ "role": "system", "content": consigne }, { "role": "user", "content": contenu }])
}

motif!(separateurs, r"[^\p{L}\p{N}]+");

/// Combien deux prompts disent la même chose avec les mêmes mots (`sameWords`) : la part des suites de trois mots
/// du plus court que l'autre a aussi (1 : le même texte, ou l'un dans l'autre).
pub fn memes_mots(a: &Value, b: &Value) -> f64 {
    let suites = |texte: &Value| -> HashSet<String> {
        let bas = chaine_js(texte).to_lowercase();
        let mots: Vec<&str> = separateurs().split(&bas).filter(|mot| !mot.is_empty()).collect();
        (0..mots.len().saturating_sub(2))
            .map(|rang| format!("{} {} {}", mots[rang], mots[rang + 1], mots[rang + 2]))
            .collect()
    };
    let (x, y) = (suites(a), suites(b));
    let (un, autre) = if y.len() < x.len() { (y, x) } else { (x, y) };
    if un.is_empty() {
        return 0.0;
    }
    un.iter().filter(|suite| autre.contains(*suite)).count() as f64 / un.len() as f64
}

/// Une image d'une source telle que le modèle la voit (`pictureOf`), ou rien : une image par sa petite image
/// gardée, sinon par son fichier ; une vidéo par sa dernière image (la prise continue d'où elle finit).
pub async fn image_de<S: Sources>(source: &Value, lieux: &Lieux<'_, S>) -> String {
    if !source.is_object() {
        return String::new();
    }
    let Ok(lues) = images_de(source, lieux).await else {
        return String::new();
    };
    let adresse = if lues.video == Some(true) {
        lues.adresses.last()
    } else {
        lues.adresses.first()
    };
    if let Some(adresse) = adresse {
        return chaine_js(adresse);
    }
    // Une vidéo que le moteur ne pouvait pas lire à l'instant : rien à montrer d'elle.
    let Some(sortie) = source.get("output").and_then(Value::as_str) else {
        return String::new();
    };
    if lues.video == Some(true) {
        return String::new();
    }
    let conversation = match source.get("conversation") {
        None | Some(Value::Null) => lieux.conversation.map(str::to_string),
        Some(autre) => Some(chaine_js(autre)),
    };
    lieux
        .sources
        .original(conversation.as_deref(), sortie, nombre_js(source.get("index")))
        .await
        .unwrap_or_default()
}

/// Ce que la page demande d'une prise à écrire.
pub struct Demande<'a> {
    pub debut: &'a Value,
    pub fin: &'a Value,
    pub secondes: f64,
    pub suite: bool,
    pub avant: &'a str,
    pub preferences: &'a str,
    pub durees: Option<Durees>,
}

/// Le texte écrit, et la durée choisie quand il l'a écrite.
#[derive(Debug, Clone, PartialEq)]
pub struct Ecrit {
    pub prompt: String,
    pub secondes: Option<f64>,
}

/// Pourquoi le texte n'est pas écrit.
#[derive(Debug, Clone)]
pub enum PasEcrit {
    /// Dit dans les mots de l'utilisateur.
    Raison(Probleme),
    /// Trop lente ou arrêtée : dit par qui l'a demandée.
    Echec(Echec),
}

/// Le texte d'une prise écrit d'après ses images (`planPrompt`), ou pourquoi pas.
pub async fn ecrire<M: Demander, S: Sources>(
    demande: &Demande<'_>,
    modele: &M,
    lieux: &Lieux<'_, S>,
    taches: &Map<String, Value>,
    delai: Duration,
    arret: Option<&Annulation>,
) -> Result<Ecrit, PasEcrit> {
    let etat = modele.etat();
    if !etat.vision {
        return Err(PasEcrit::Raison(Probleme::new(Code::PlanSansVision)));
    }
    if !etat.pret {
        return Err(PasEcrit::Raison(Probleme::new(Code::ModeleChatPasPret)));
    }
    let (debut, fin) = (image_de(demande.debut, lieux).await, image_de(demande.fin, lieux).await);
    if debut.is_empty() && fin.is_empty() {
        return Err(PasEcrit::Raison(Probleme::new(Code::PlanImagesIntrouvables)));
    }
    let demander = |avant: &str, different: bool, temperature: f64| {
        let plan = Plan {
            debut: &debut,
            fin: &fin,
            secondes: demande.secondes,
            suite: demande.suite,
            avant,
            preferences: demande.preferences,
            different,
            durees: demande.durees,
        };
        let corps = demande::corps(messages(&plan, taches), 600, temperature);
        async move {
            match demande::demander(modele, corps, false, delai, arret).await {
                Ok(Reponse::Refusee { statut, .. }) => Err(PasEcrit::Raison(
                    Probleme::new(Code::ModeleChatRefuse).avec("statut", statut),
                )),
                Ok(Reponse::Corps(corps)) => {
                    let dit = chaine_js(demande::contenu(&corps).unwrap_or(&Value::Null));
                    let dit = super::studio::sans_reflexion(&dit);
                    // La ligne de sa durée retirée d'abord : le prompt est ensuite nettoyé comme toujours.
                    let (ecrit, secondes) = match &demande.durees {
                        Some(durees) => duree_de(&dit, durees),
                        None => (dit, None),
                    };
                    let prompt = prompt_enrichi(&json!(ecrit));
                    if mots_js(&prompt).iter().filter(|mot| !mot.is_empty()).count() < MOINS {
                        return Err(PasEcrit::Raison(Probleme::new(Code::PlanTropCourt)));
                    }
                    Ok(Ecrit { prompt, secondes })
                }
                Err(echec) => Err(PasEcrit::Echec(echec)),
            }
        }
    };
    // Ce qui se passe dans la prise d'avant n'est montré qu'à un modèle qui n'est pas le local : celui-là le rend.
    let premier = demander(if etat.local { "" } else { demande.avant }, false, 0.4).await;
    let avant = json!(demande.avant);
    match &premier {
        Ok(ecrit) if !mots(&avant, 2000).is_empty() && memes_mots(&json!(ecrit.prompt), &avant) >= MEME => {}
        Ok(_) | Err(_) => return premier,
    }
    // Il redit la prise d'avant : redemandé une fois pour ce qui diffère. Sa première réponse reste si cela échoue.
    match demander("", true, 0.8).await {
        Ok(second) => Ok(second),
        Err(PasEcrit::Echec(echec)) => Err(PasEcrit::Echec(echec)),
        Err(PasEcrit::Raison(_)) => premier,
    }
}

#[cfg(test)]
mod essais;
