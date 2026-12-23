//! Les mots que la page écrivait d'elle-même pendant un tour : la ligne sous un appel (`refusedLine`, `callNote` de
//! public/transcript.mjs), les mots d'un film confié à la Bobine (`FILM_SAID`, `REEL_SAID`, `filmProposed` de
//! public/film-card.mjs), les réponses de remplacement d'un appel écrit en texte (public/app.js).

use serde_json::{Value, json};

/// Un film bien plus long qu'un clip, quand c'est l'application qui le confie.
pub const FILM_DIT: &str = "Un film de cette longueur se monte dans la Bobine, un plan par prise.";
/// Des prises demandées pour la bobine, quand aucun mot n'est venu avec l'appel.
pub const BOBINE_DIT: &str = "Je prépare ces prises dans la Bobine : rien n’est généré avant « Créer ».";
/// Un appel écrit en texte quand des outils étaient offerts, et sans autre mot.
pub const OUTIL_PAS_LANCE: &str = "Je n’ai pas pu lancer cet outil : la génération est peut-être indisponible en ce moment (voir les réglages). Renvoyez votre demande pour que je réessaie.";
/// Le même sans outil offert.
pub const PLUS_DE_GENERATION: &str =
    "Je ne peux pas lancer d’autre génération dans ce message. Renvoyez votre demande pour que je réessaie.";
/// La note d'un appel refusé, dite au modèle ; son début est `moodix_store::messages::APPEL_REFUSE` (un essai le tient).
pub const NOTE_REFUS: &str =
    "Appel refusé avant toute génération. Corrige les arguments sans inventer d’identifiant, ou réponds sans outil.";
/// Les notes de la fin d'une réponse (coupée : `conduite::coupee`).
pub const REFLEXION_TROP_LONGUE: &str = "Réflexion trop longue : Moodix AI répond sans réfléchir…";
pub const REFLEXION_EN_ROND: &str = "Réflexion qui tourne en rond : Moodix AI répond sans réfléchir…";
pub const SANS_REFLEXION: &str = "Répondu sans réflexion · ";

/// `filmProposed(request)` : ce que la conversation garde d'un film qui attend d'être posé.
pub fn film_propose(demande: &str) -> Value {
    json!({
        "status": "film_proposed",
        "request": demande,
        "message": "Ce film attend dans la conversation d’être posé dans la Bobine, la page de montage : rien n’est créé ici. N’écris rien de plus et n’appelle aucun outil pour ce film.",
    })
}

/// « prise 2 », « prises 2, 3 et 5 ».
fn prises_dites(prises: &[i64]) -> String {
    let liste = match prises {
        [] => String::new(),
        [une] => une.to_string(),
        [debut @ .., derniere] => format!(
            "{} et {derniere}",
            debut.iter().map(i64::to_string).collect::<Vec<_>>().join(", ")
        ),
    };
    format!("prise{} {liste}", if prises.len() > 1 { "s" } else { "" })
}

/// La ligne sous un appel renvoyé au modèle avant tout (`refusedLine`) : ce que l'utilisateur lit, jamais les
/// mots écrits pour le modèle. Les images qu'il a citées et que l'appel laissait, par leur étiquette.
pub fn ligne_de_refus(message: &str) -> String {
    let etiquettes: Vec<String> = message
        .strip_prefix("L’utilisateur cite ")
        .and_then(|reste| {
            [
                " : ce qu’il cite n’est pas transmise à l’outil",
                " : ce qu’il cite n’est pas transmis à l’outil",
            ]
            .iter()
            .filter_map(|fin| reste.find(fin))
            .min()
            .map(|fin| &reste[..fin])
        })
        .map(etiquettes_de)
        .unwrap_or_default();
    if etiquettes.is_empty() {
        return "Moodix AI a revu sa demande.".into();
    }
    let liste = match etiquettes.as_slice() {
        [une] => une.clone(),
        [debut @ .., derniere] => format!("{} et {derniere}", debut.join(", ")),
        [] => String::new(),
    };
    format!(
        "Moodix AI a revu sa demande : {liste} n’y {} pas.",
        if etiquettes.len() > 1 { "étaient" } else { "était" }
    )
}

/// `#ref\d+` dans l'ordre.
fn etiquettes_de(texte: &str) -> Vec<String> {
    let mut trouvees = Vec::new();
    let mut reste = texte;
    while let Some(debut) = reste.find("#ref") {
        let chiffres: String = reste[debut + 4..].chars().take_while(char::is_ascii_digit).collect();
        if !chiffres.is_empty() {
            trouvees.push(format!("#ref{chiffres}"));
        }
        reste = &reste[debut + 4 + chiffres.len()..];
    }
    trouvees
}

/// La ligne d'un avis posé (`callNote` de `mark_takes`).
pub fn ligne_d_avis(resultat: &Value) -> String {
    let prises: Vec<i64> = resultat
        .get("takes")
        .and_then(Value::as_array)
        .map(|prises| prises.iter().filter_map(Value::as_i64).collect())
        .unwrap_or_default();
    if resultat.get("status").and_then(Value::as_str) == Some("error") {
        return String::new();
    }
    if prises.is_empty() {
        return "Avis laissé comme il était.".into();
    }
    let dites = prises_dites(&prises);
    let s = if prises.len() > 1 { "s" } else { "" };
    let retire = resultat.get("removed") == Some(&Value::Bool(true));
    match resultat.get("mark").and_then(Value::as_str) {
        Some("favorite") => format!(
            "P{} {} favoris.",
            &dites[1..],
            if retire {
                format!("retirée{s} des")
            } else {
                format!("ajoutée{s} aux")
            }
        ),
        avis => {
            let (de, sur) = if s.is_empty() {
                ("de la", "sur la")
            } else {
                ("des", "sur les")
            };
            format!(
                "« {} » {} {dites}.",
                if avis == Some("like") {
                    "J’aime"
                } else {
                    "Je n’aime pas"
                },
                if retire {
                    format!("retiré {de}")
                } else {
                    format!("posé {sur}")
                }
            )
        }
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_lignes_sont_celles_de_la_page() {
        assert_eq!(ligne_de_refus("Le prompt est vide."), "Moodix AI a revu sa demande.");
        assert_eq!(
            ligne_de_refus("L’utilisateur cite #ref9 et #ref2 : ce qu’il cite n’est pas transmis à l’outil ({…})"),
            "Moodix AI a revu sa demande : #ref9 et #ref2 n’y étaient pas."
        );
        assert_eq!(
            ligne_d_avis(&json!({"status": "marked", "takes": [2], "mark": "favorite"})),
            "Prise 2 ajoutée aux favoris."
        );
        assert_eq!(
            ligne_d_avis(&json!({"status": "marked", "takes": [2, 3, 5], "mark": "dislike", "removed": true})),
            "« Je n’aime pas » retiré des prises 2, 3 et 5."
        );
    }
}
