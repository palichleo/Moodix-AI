//! Plusieurs images demandées en un appel de `create_image` (public/image-series.mjs) : le modèle reçoit un seul
//! résultat pour son appel, chaque prise, et où la série s'est arrêtée.

use serde_json::{Map, Value, json};

use crate::motif;
use crate::valeur::champ;

/// Les statuts d'un résultat qui disent que sa prise est faite (`MADE`).
pub const FAITS: [&str; 2] = ["success", "generated"];

pub fn fait(statut: &str) -> bool {
    FAITS.contains(&statut)
}

motif!(fait_dans_le_texte, r#""status"\s*:\s*"(?:success|generated)""#, "");
motif!(interrompue, r"^Série interrompue avant sa fin : ", "");

/// La même chose dans le texte d'un résultat que personne ne lit (`MADE_TEXT`).
pub fn texte_fait(texte: &str) -> bool {
    crate::motifs::trouve(fait_dans_le_texte(), texte)
}

/// Un résultat gardé ainsi : la série a peut-être plus d'images faites qu'il n'en dit (`INTERRUPTED`).
pub fn texte_interrompu(texte: &str) -> bool {
    crate::motifs::trouve(interrompue(), texte)
}

/// Ce qu'une série compte : des images, ou des vidéos.
fn prise(video: bool) -> &'static str {
    if video { "vidéo" } else { "image" }
}

/// « L’image », « La vidéo ».
pub fn la_prise(video: bool) -> &'static str {
    if video { "La vidéo" } else { "L’image" }
}

/// Arrêtée avant de faire celle de ce rang.
pub fn arretee_a(rang: usize, raison: &str, video: bool) -> String {
    let la = if video { "la vidéo" } else { "l’image" };
    format!("Série arrêtée à {la} {rang} : {raison}")
}

fn pluriel(n: usize) -> &'static str {
    if n > 1 { "s" } else { "" }
}

/// Ce que le modèle apprend d'une série arrêtée en route (`seriesNote`).
pub fn note_de_serie(faites: usize, total: usize, video: bool) -> String {
    format!(
        "Série incomplète : {faites} {}{} sur {total} {} à l’utilisateur, les autres non. Ne refais jamais celles qui existent. Si l’utilisateur demande la suite, appelle l’outil pour celles qui manquent seulement.",
        prise(video),
        pluriel(faites),
        if faites > 1 {
            "sont faites et montrées"
        } else {
            "est faite et montrée"
        }
    )
}

/// Ce que la conversation garde pendant que la série se fait (`interrupted`).
pub fn interrompue_dit(faites: usize, total: usize, video: bool) -> String {
    format!(
        "Série interrompue avant sa fin : {faites} {}{} sur {total} {}.",
        prise(video),
        pluriel(faites),
        if faites > 1 {
            "ont été faites"
        } else {
            "a été faite"
        }
    )
}

/// Ce que la conversation garde d'une série que la file fait encore, une prise après l'autre.
fn en_cours_dit(faites: usize, total: usize, video: bool) -> String {
    format!(
        "Série en cours : {faites} {}{} sur {total} {}, la suite se fait seule et viendra ici. Ne la redemande pas.",
        prise(video),
        pluriel(faites),
        if faites > 1 { "sont faites" } else { "est faite" }
    )
}

/// Ce résultat est encore celui de `contenu_en_cours` : la file fait la suite.
pub fn est_en_cours(contenu: &str) -> bool {
    crate::json::lire(contenu).is_some_and(|resultat| {
        resultat["status"] == "partial"
            && resultat["message"]
                .as_str()
                .is_some_and(|dit| dit.starts_with("Série en cours : "))
    })
}

/// Arrêtée par l'utilisateur (`stoppedAfter`).
pub fn arretee_dit(faites: usize, total: usize, video: bool) -> String {
    format!(
        "Série arrêtée par l’utilisateur : {faites} {}{} sur {total} {}.",
        prise(video),
        pluriel(faites),
        if faites > 1 {
            "ont été faites"
        } else {
            "a été faite"
        }
    )
}

/// Ce que le modèle apprend d'une série entière.
fn faite_dit(video: bool) -> String {
    let dite = &crate::textes::consignes().serie_faite;
    if video {
        dite.replacen("Images", "Vidéos", 1)
            .replacen("une image à la fois", "une vidéo à la fois", 1)
    } else {
        dite.clone()
    }
}

/// Les résultats des images d'une série en un seul (`seriesContent`). `arret` : pourquoi elle en a moins.
pub fn contenu_de_serie(contenus: &[String], total: usize, arret: &str) -> String {
    crate::json::ecrire(&Value::Object(reunir(contenus, total, arret)))
}

/// Les mêmes, quand la file fait encore les suivantes : rien n'est à redemander.
pub fn contenu_en_cours(contenus: &[String], total: usize, video: bool) -> String {
    let mut reunis = reunir(contenus, total, &en_cours_dit(contenus.len(), total, video));
    reunis.shift_remove("note");
    crate::json::ecrire(&Value::Object(reunis))
}

fn reunir(contenus: &[String], total: usize, arret: &str) -> Map<String, Value> {
    let resultats: Vec<Map<String, Value>> = contenus
        .iter()
        .map(|contenu| match serde_json::from_str::<Value>(contenu) {
            Ok(Value::Object(objet)) => objet,
            Ok(Value::Array(_)) => Map::new(),
            Ok(_) => json!({"status": "error"}).as_object().cloned().unwrap_or_default(),
            Err(_) => json!({"status": "error", "message": contenu})
                .as_object()
                .cloned()
                .unwrap_or_default(),
        })
        .collect();
    let statut = |r: &Map<String, Value>| r.get("status").and_then(Value::as_str).is_some_and(fait);
    let faites: Vec<&Map<String, Value>> = resultats.iter().filter(|r| statut(r)).collect();
    let vide = Map::new();
    let premier = faites.first().copied().or(resultats.first()).unwrap_or(&vide);
    let echec = resultats.iter().find(|r| !statut(r));
    let mut partage = premier.clone();
    for cle in [
        "run_id",
        "use_as_source",
        "prompt",
        "takes",
        "parameters",
        "status",
        "message",
        "note",
    ] {
        partage.shift_remove(cle);
    }
    let parametres = premier.get("parameters");
    let video = premier.get("media_type").and_then(Value::as_str) == Some("video");
    let mut sortie = Map::new();
    let etat = if faites.len() == total {
        "success"
    } else if !faites.is_empty() {
        "partial"
    } else {
        "error"
    };
    sortie.insert("status".into(), json!(etat));
    sortie.extend(partage);
    sortie.insert("made".into(), json!(faites.len()));
    sortie.insert("asked".into(), json!(total));
    let prises: Vec<Value> = faites
        .iter()
        .flat_map(|r| match r.get("takes") {
            Some(Value::Array(liste)) => liste.clone(),
            Some(Value::Null) | None => Vec::new(),
            Some(autre) => vec![autre.clone()],
        })
        .collect();
    sortie.insert("takes".into(), Value::Array(prises));
    let images: Vec<Value> = resultats
        .iter()
        .map(|r| {
            let mut image = Map::new();
            image.insert("status".into(), r.get("status").cloned().unwrap_or(Value::Null));
            if let Some(id) = r.get("run_id").filter(|v| v.is_string()) {
                image.insert("run_id".into(), id.clone());
            }
            if let Some(prises) = r.get("takes").filter(|v| crate::valeur::vrai(Some(v))) {
                image.insert("takes".into(), prises.clone());
            }
            if let Some(graine) = champ(r.get("parameters"), "seed") {
                image.insert("seed".into(), graine.clone());
            }
            if let Some(message) = r.get("message").filter(|v| crate::valeur::vrai(Some(v))) {
                image.insert("message".into(), message.clone());
            }
            Value::Object(image)
        })
        .collect();
    sortie.insert("images".into(), Value::Array(images));
    if let Some(parametres) = parametres.filter(|p| crate::valeur::vrai(Some(p))) {
        let mut reglages = parametres.as_object().cloned().unwrap_or_default();
        reglages.shift_remove("seed");
        sortie.insert("parameters".into(), Value::Object(reglages));
    }
    if !arret.is_empty() {
        sortie.insert("message".into(), json!(arret));
    }
    if !faites.is_empty() && faites.len() < total {
        sortie.insert("note".into(), json!(note_de_serie(faites.len(), total, video)));
    } else if let Some(note) = echec
        .and_then(|e| e.get("note"))
        .filter(|n| crate::valeur::vrai(Some(n)))
    {
        sortie.insert("note".into(), note.clone());
    } else if faites.len() == total {
        sortie.insert("note".into(), json!(faite_dit(video)));
    }
    sortie
}
