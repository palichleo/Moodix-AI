//! Comment Axolithe parle au modèle de chat (lib/model-wording.mjs). Tout ce qu'il dit fut écrit pour le petit modèle
//! de llama.cpp (« rails ») ; les modèles de ChatGPT, de Claude et d'OpenRouter ont leurs mots (« capable ») : les
//! outils dits comme des contrats, la consigne du produit dite une fois, les résultats réduits à leurs faits.

use serde_json::{Map, Value};

use crate::motif;
use crate::textes::consignes;
use crate::valeur::{champ, ecrit_par_l_utilisateur, entier, role_est, texte, vrai};

/// Les mots du modèle qui répond.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Formulation {
    /// Le modèle local, et tout service qui n'est pas l'un des trois grands.
    Rails,
    /// ChatGPT, Claude, OpenRouter.
    Capable,
}

/// Les services qui ont les mots d'un grand modèle (`PROVIDERS` de lib/remote-models.mjs).
pub const FOURNISSEURS: [&str; 3] = ["chatgpt", "claude", "openrouter"];

impl Formulation {
    /// `wordingOf(connection)` : `preset` de la connexion distante, rien pour le modèle local.
    pub fn de(preset: Option<&str>) -> Formulation {
        match preset {
            Some(preset) if FOURNISSEURS.contains(&preset) => Formulation::Capable,
            Some(_) | None => Formulation::Rails,
        }
    }
}

/// Ce qu'une prise est, dit au modèle (`KINDS`).
pub fn sorte(media: &str) -> Option<&'static str> {
    match media {
        "image" => Some("image"),
        "video" => Some("video"),
        "audio" => Some("sound"),
        "object" => Some("object in 3D"),
        _ => None,
    }
}

/// La prise sur l'écran de l'utilisateur (`screenOf`) : un numéro et une sorte connue, sinon rien.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Ecran {
    pub take: i64,
    pub media: String,
}

pub fn ecran(valeur: Option<&Value>) -> Option<Ecran> {
    let valeur = valeur.filter(|v| v.is_object() || v.is_array())?;
    let take = entier(champ(Some(valeur), "take")).filter(|n| (1..=10_000_000).contains(n))?;
    let media = texte(Some(valeur), "media").filter(|media| sorte(media).is_some())?;
    Some(Ecran {
        take,
        media: media.to_string(),
    })
}

motif!(run_id_dit, r#""run_id"\s*:\s*"([^"]+)""#, "");

/// Les créations faites depuis le dernier message de l'utilisateur, d'après leurs résultats : dites par ceux-ci, jamais dans
/// ce message, qui reste le même d'un passage du tour à l'autre.
pub fn faites_depuis(messages: &[Value]) -> std::collections::HashSet<String> {
    let dernier = messages.iter().rposition(ecrit_par_l_utilisateur);
    let resultats = messages.get(dernier.map_or(0, |rang| rang + 1)..).unwrap_or_default();
    let textes = resultats
        .iter()
        .filter(|message| role_est(message, "tool"))
        .filter_map(|message| texte(Some(message), "content"));
    let trouves = textes.flat_map(|contenu| run_id_dit().captures_iter(contenu).flatten());
    trouves
        .filter_map(|trouve| Some(trouve.get(1)?.as_str().to_string()))
        .collect()
}

/// Ce qu'un grand modèle apprend des prises avec le dernier message de l'utilisateur (`takesContext`).
pub fn contexte_des_prises(
    creations: &[Value],
    messages: &[Value],
    ecran_: Option<&Value>,
    avant: Option<&Value>,
) -> String {
    let faites_depuis = faites_depuis(messages);
    let mut derniere: Option<(i64, String)> = None;
    for creation in creations {
        if texte(Some(creation), "id").is_some_and(|id| faites_depuis.contains(id)) {
            continue;
        }
        for sortie in crate::valeur::liste(Some(creation), "outputs") {
            if let Some(prise) = entier(champ(Some(sortie), "take"))
                && !vrai(champ(Some(sortie), "trashed"))
                && prise > derniere.as_ref().map_or(0, |(n, _)| *n)
            {
                let media = texte(Some(creation), "mediaType")
                    .filter(|m| !m.is_empty())
                    .unwrap_or("image");
                derniere = Some((prise, media.to_string()));
            }
        }
    }
    let montre = ecran(ecran_);
    let plus_tot = ecran(avant);
    let dit = |take: i64, media: &str| format!("PRISE {take} ({}).", sorte(media).unwrap_or("image"));
    let mut lignes = Vec::new();
    if let Some((take, media)) = &derniere {
        lignes.push(format!("Latest take of this conversation: {}", dit(*take, media)));
    }
    let numero_derniere = derniere.as_ref().map(|(n, _)| *n);
    if let Some(montre) = &montre
        && Some(montre.take) != numero_derniere
    {
        lignes.push(format!(
            "On the user’s screen (Studio output): {}",
            dit(montre.take, &montre.media)
        ));
    }
    if let Some(plus_tot) = &plus_tot
        && Some(plus_tot.take) != numero_derniere
        && Some(plus_tot.take) != montre.as_ref().map(|m| m.take)
    {
        lignes.push(format!(
            "Looked at earlier, no longer on the user’s screen: {}",
            dit(plus_tot.take, &plus_tot.media)
        ));
    }
    if lignes.is_empty() {
        String::new()
    } else {
        format!("\n\n[Takes, added by Axolithe. {}]", lignes.join(" "))
    }
}

/// La maquette ouverte à l'écran (`screen.maquette`) : `{nom, version, fichier}`, `fichier` étant la version que son fichier
/// contient. `en_ligne` : pour un modèle en ligne, en anglais. Vide sans elle.
pub fn maquette_a_l_ecran(screen: Option<&Value>, en_ligne: bool) -> String {
    let maquette = champ(screen, "maquette");
    let (Some(nom), Some(version)) = (texte(maquette, "nom"), entier(champ(maquette, "version"))) else {
        return String::new();
    };
    let fichier = entier(champ(maquette, "fichier")).filter(|fichier| *fichier != version);
    match (en_ligne, fichier) {
        (true, None) => format!("On the user’s screen: mockup {nom}, version {version}."),
        (true, Some(la)) => {
            format!("On the user’s screen: mockup {nom}, version {version}. The file now holds version {la}.")
        }
        (false, None) => format!("Maquette à l’écran : {nom}, version {version}."),
        (false, Some(la)) => {
            format!("Maquette à l’écran : {nom}, version {version}. Le fichier contient la version {la}.")
        }
    }
}

const PAS_DES_FAITS: [&str; 14] = [
    "note",
    "takes_note",
    "use_as_source",
    "workflow_id",
    "workflow_digest",
    "outputs",
    "reference_default_count",
    "reference_defaults",
    "reference_count",
    "reference_capacity",
    "reference_mode",
    "analysis_outputs",
    "storyboards",
    "inspection_limit",
];
const ORDONNES: [&str; 4] = ["denied", "cancelled", "missing_file", "already_loaded"];

/// Le résultat d'un outil tel qu'un grand modèle le lit : ses faits (`capableResult`).
pub fn resultat_capable(contenu: &str) -> String {
    let Some(Value::Object(mut faits)) = crate::json::lire(contenu) else {
        return contenu.to_string();
    };
    for cle in PAS_DES_FAITS {
        faits.shift_remove(cle);
    }
    let statut = faits.get("status").and_then(Value::as_str).map(str::to_string);
    if statut.as_deref().is_some_and(|statut| ORDONNES.contains(&statut)) {
        faits.shift_remove("message");
    }
    if statut.as_deref() == Some("waiting_for_user") {
        let message = faits.get("message").and_then(Value::as_str);
        if message == Some(consignes().carte.as_str()) {
            faits.insert("message".into(), Value::String(consignes().carte_capable.clone()));
        } else if message == Some(consignes().studio.as_str()) {
            faits.insert("message".into(), Value::String(consignes().studio_capable.clone()));
        }
    }
    crate::json::ecrire(&Value::Object(faits))
}

const INUTILES: [&str; 6] = [
    "use_as_source",
    "workflow_id",
    "workflow_digest",
    "outputs",
    "reference_default_count",
    "reference_defaults",
];
const DEJA_DITS: [&str; 6] = [
    "prompt",
    "note",
    "takes_note",
    "reference_count",
    "reference_capacity",
    "reference_mode",
];

/// Les résultats des créations tels que le modèle local les lit (`localResults`).
pub fn resultats_locaux(messages: &[Value]) -> Vec<Value> {
    let dernier = messages.iter().rposition(|message| role_est(message, "user"));
    messages
        .iter()
        .enumerate()
        .map(|(rang, message)| {
            if !role_est(message, "tool") {
                return message.clone();
            }
            let Some(contenu) = texte(Some(message), "content") else {
                return message.clone();
            };
            let Some(resultat) = crate::json::lire(contenu) else {
                return message.clone();
            };
            let prises = champ(Some(&resultat), "takes").and_then(Value::as_array);
            if !vrai(champ(Some(&resultat), "run_id"))
                || vrai(champ(Some(&resultat), "replace_again"))
                || !prises.is_some_and(|prises| prises.iter().all(|prise| entier(Some(prise)).is_some()))
            {
                return message.clone();
            }
            let Value::Object(mut reste) = resultat else {
                return message.clone();
            };
            for cle in INUTILES {
                reste.shift_remove(cle);
            }
            if dernier.is_some_and(|dernier| rang < dernier) {
                for cle in DEJA_DITS {
                    reste.shift_remove(cle);
                }
            }
            let mut nouveau = message.as_object().cloned().unwrap_or_default();
            nouveau.insert(
                "content".into(),
                Value::String(crate::json::ecrire(&Value::Object(reste))),
            );
            Value::Object(nouveau)
        })
        .collect()
}

/// Les messages tels qu'un grand modèle les reçoit (`capableMessages`).
pub fn messages_capables(messages: &[Value], vision: bool) -> Vec<Value> {
    let c = consignes();
    messages
        .iter()
        .enumerate()
        .map(|(rang, message)| {
            let contenu = texte(Some(message), "content");
            if rang == 0
                && role_est(message, "system")
                && let Some(contenu) = contenu
            {
                return match contenu.strip_prefix(c.ligne_locale.as_str()) {
                    Some(reste) => {
                        let mut nouveau = message.as_object().cloned().unwrap_or_default();
                        let aveugle = if vision { "" } else { c.aveugle.as_str() };
                        nouveau.insert(
                            "content".into(),
                            Value::String(format!("{}{aveugle}{reste}", c.consigne_capable)),
                        );
                        Value::Object(nouveau)
                    }
                    None => message.clone(),
                };
            }
            if role_est(message, "tool")
                && let Some(contenu) = contenu
            {
                let mut nouveau: Map<String, Value> = message.as_object().cloned().unwrap_or_default();
                nouveau.insert("content".into(), Value::String(resultat_capable(contenu)));
                return Value::Object(nouveau);
            }
            message.clone()
        })
        .collect()
}
