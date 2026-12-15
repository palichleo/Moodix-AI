//! Le modèle d'une vidéo du Chat est le choix de l'application, sauf si l'utilisateur en nomme un
//! (lib/unnamed-workflow.mjs). Le modèle de chat local en nomme un quand même : pour « une vidéo de 8 secondes d'un
//! renard », il passait MiniMax H3 Omni (son essai réel du 28/11), bien que son outil dise « quand l'utilisateur le
//! nomme ». La consigne n'est pas suivie : l'application regarde elle-même. Un workflow passé pour une vidéo que les
//! messages de l'utilisateur ne nomment pas est retiré de l'appel, qui est alors routé comme si aucun n'était passé.
//!
//! `withChosenDefault` (le modèle par défaut choisi pour un usage) attend le directeur des modèles et la table des
//! usages : étape 6.

use moodix_core::json::{self, ecrire};
use serde_json::Value;
use unicode_normalization::UnicodeNormalization;

/// Lettres et chiffres seuls, sans accents ni casse : « MiniMax H3 » et « minimax-h3 » sont le même.
fn simple(texte: &str) -> String {
    texte
        .nfd()
        .filter(|c| !('\u{300}'..='\u{36f}').contains(c))
        .collect::<String>()
        .to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        .collect()
}

/// Les mots d'un message de l'utilisateur, sans ses images.
fn mots_de(contenu: Option<&Value>) -> String {
    match contenu {
        Some(Value::String(texte)) => texte.clone(),
        Some(Value::Array(parties)) => parties
            .iter()
            .filter(|partie| partie.get("type").and_then(Value::as_str) == Some("text"))
            .filter_map(|partie| partie.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join("\n"),
        Some(_) | None => String::new(),
    }
}

fn mot_ascii(c: char) -> bool {
    c.is_ascii_lowercase() || c.is_ascii_digit()
}

/// `(^|[^a-z0-9])mot([^a-z0-9]|$)` : `mot` seul, comme un mot à lui.
fn mot_seul(texte: &str, mot: &str) -> bool {
    texte.match_indices(mot).any(|(debut, _)| {
        let avant = texte[..debut].chars().next_back();
        let apres = texte[debut + mot.len()..].chars().next();
        !avant.is_some_and(mot_ascii) && !apres.is_some_and(mot_ascii)
    })
}

/// Ce que l'utilisateur a écrit dans cette conversation nomme-t-il le modèle (`namesModel`) : un de ses noms entier,
/// quelle que soit son écriture (« minimax h3 », « LTX-2.5 »), ou son premier mot quand c'est un nom à lui
/// (« minimax », cinq lettres au moins ; « wan » ou « ltx » comme un mot seul).
pub fn nomme(messages: &Value, noms: &[&str]) -> bool {
    let dit = messages
        .as_array()
        .map(|liste| {
            liste
                .iter()
                .filter(|m| m.get("role").and_then(Value::as_str) == Some("user") && !json::vrai(m.get("internal")))
                .map(|m| mots_de(m.get("content")))
                .collect::<Vec<_>>()
                .join("\n")
        })
        .unwrap_or_default();
    let joint = simple(&dit);
    let bas = dit.to_lowercase();
    noms.iter().filter(|nom| !nom.is_empty()).any(|nom| {
        let entier = simple(nom);
        if entier.len() >= 3 && joint.contains(&entier) {
            return true;
        }
        let premier = simple(
            json::sans_espaces_autour(nom)
                .split(json::espace)
                .next()
                .unwrap_or_default(),
        );
        (premier.len() >= 5 && joint.contains(&premier)) || (premier.len() >= 3 && mot_seul(&bas, &premier))
    })
}

fn entree_texte<'a>(entree: Option<&'a Value>, cle: &str) -> Option<&'a str> {
    entree?.get(cle)?.as_str()
}

/// Les arguments d'un appel (leur texte) sans le workflow d'une vidéo que l'utilisateur n'a pas nommé
/// (`withoutUnnamedWorkflow`). `modeles` : les modèles qui font des vidéos, comme le catalogue les liste
/// (`[{ name, create_video: { id, name }, extend_video }]`). Tout le reste revient tel quel.
pub fn sans_workflow_non_nomme(texte: &str, verbe: &str, messages: &Value, modeles: &Value) -> String {
    if verbe != "create_video" && verbe != "extend_video" {
        return texte.to_string();
    }
    let Ok(arguments) = serde_json::from_str::<Value>(texte).map(json::normaliser) else {
        return texte.to_string();
    };
    let Some(objet) = arguments.as_object() else {
        return texte.to_string();
    };
    let Some(workflow) = objet.get("workflow").and_then(Value::as_str) else {
        return texte.to_string();
    };
    let liste = modeles.as_array().map_or(&[][..], Vec::as_slice);
    let trouve = liste.iter().find(|modele| {
        ["create_video", "extend_video"].iter().any(|verbe| {
            let entree = modele.get(*verbe).filter(|e| json::vrai(Some(e)));
            entree_texte(entree, "id") == Some(workflow) || entree_texte(entree, "name") == Some(workflow)
        })
    });
    let Some(trouve) = trouve else {
        return texte.to_string();
    };
    let noms: Vec<&str> = [
        trouve.get("name").and_then(Value::as_str),
        entree_texte(trouve.get("create_video"), "name"),
        entree_texte(trouve.get("extend_video"), "name"),
    ]
    .into_iter()
    .flatten()
    .collect();
    if nomme(messages, &noms) {
        return texte.to_string();
    }
    let mut reste = objet.clone();
    reste.shift_remove("workflow");
    ecrire(&Value::Object(reste))
}

#[cfg(test)]
mod essais {
    use serde_json::json;

    use super::*;

    fn modeles() -> Value {
        json!([
            { "family": "ltx25", "name": "LTX 2.5", "create_video": { "id": "ltx-id", "name": "LTX 2.5" }, "extend_video": { "id": "ltx-id", "name": "LTX 2.5" } },
            { "family": "minimax_h3", "name": "MiniMax H3", "create_video": { "id": "h3-id", "name": "MiniMax H3 Omni" }, "extend_video": null },
            { "family": "pi_h3", "name": "pi H3", "create_video": { "id": "pi-id", "name": "pi H3" }, "extend_video": null },
            { "family": "wan22", "name": "Wan 2.2", "create_video": { "id": "wan-id", "name": "Wan 2.2" }, "extend_video": null }
        ])
    }

    fn utilisateur(contenu: &str) -> Value {
        json!([{ "role": "user", "content": contenu }])
    }

    fn arguments(plus: Value) -> String {
        let mut base = json!({ "prompt": "A fox runs in the snow.", "duration": 8 });
        for (cle, valeur) in plus.as_object().unwrap() {
            base[cle] = valeur.clone();
        }
        ecrire(&base)
    }

    fn laisse(demande: &str, plus: Value, verbe: &str) -> Value {
        serde_json::from_str(&sans_workflow_non_nomme(
            &arguments(plus),
            verbe,
            &utilisateur(demande),
            &modeles(),
        ))
        .unwrap()
    }

    #[test]
    fn un_workflow_que_l_utilisateur_n_a_pas_nomme_est_retire() {
        assert_eq!(
            laisse(
                "Fais-moi une vidéo de 8 secondes d’un renard qui court dans la neige.",
                json!({ "workflow": "h3-id" }),
                "create_video"
            ),
            json!({ "prompt": "A fox runs in the snow.", "duration": 8 })
        );
        assert!(
            laisse(
                "Une vidéo d’un renard.",
                json!({ "workflow": "MiniMax H3 Omni" }),
                "create_video"
            )
            .get("workflow")
            .is_none()
        );
        assert!(
            laisse(
                "Prolonge-la.",
                json!({ "workflow": "ltx-id", "source": { "take": 3 } }),
                "extend_video"
            )
            .get("workflow")
            .is_none()
        );
    }

    #[test]
    fn un_workflow_que_l_utilisateur_nomme_est_garde() {
        for demande in [
            "Fais une vidéo d’un renard avec MiniMax H3.",
            "une vidéo d’un renard, avec minimax-h3 omni",
            "Utilise Minimax pour cette vidéo.",
            "avec MINIMAXH3 stp",
        ] {
            assert_eq!(
                laisse(demande, json!({ "workflow": "h3-id" }), "create_video")["workflow"],
                "h3-id",
                "{demande}"
            );
        }
        assert_eq!(
            laisse("Fais-la avec Wan 2.2.", json!({ "workflow": "wan-id" }), "create_video")["workflow"],
            "wan-id"
        );
        assert_eq!(
            laisse("fais la avec wan", json!({ "workflow": "wan-id" }), "create_video")["workflow"],
            "wan-id"
        );
        assert_eq!(
            laisse("Essaie avec pi H3.", json!({ "workflow": "pi-id" }), "create_video")["workflow"],
            "pi-id"
        );
        assert_eq!(
            laisse("avec LTX-2.5", json!({ "workflow": "ltx-id" }), "create_video")["workflow"],
            "ltx-id"
        );
        let avant = json!([
            { "role": "user", "content": "Pour les vidéos, prends MiniMax H3." },
            { "role": "assistant", "content": "D’accord." },
            { "role": "user", "content": [{ "type": "text", "text": "Une vidéo d’un renard." }] }
        ]);
        let garde = sans_workflow_non_nomme(
            &arguments(json!({ "workflow": "h3-id" })),
            "create_video",
            &avant,
            &modeles(),
        );
        assert_eq!(serde_json::from_str::<Value>(&garde).unwrap()["workflow"], "h3-id");
    }

    #[test]
    fn un_mot_qui_ressemble_a_un_nom_ne_nomme_rien() {
        assert!(!nomme(
            &utilisateur("A swan on a lake, wanted in pixel art."),
            &["Wan 2.2", "pi H3"]
        ));
        assert!(
            laisse(
                "Fais une vidéo avec LTX 2.5.",
                json!({ "workflow": "h3-id" }),
                "create_video"
            )
            .get("workflow")
            .is_none()
        );
        let dit = json!([
            { "role": "user", "content": "Une vidéo d’un renard." },
            { "role": "assistant", "content": "Un clip pour MiniMax H3 Omni." },
            { "role": "user", "internal": true, "content": "Référence : MiniMax H3." }
        ]);
        let laisse = sans_workflow_non_nomme(
            &arguments(json!({ "workflow": "h3-id" })),
            "create_video",
            &dit,
            &modeles(),
        );
        assert!(
            serde_json::from_str::<Value>(&laisse)
                .unwrap()
                .get("workflow")
                .is_none()
        );
    }

    #[test]
    fn tout_le_reste_revient_tel_quel() {
        let pareil = |texte: &str, verbe: &str| {
            assert_eq!(
                sans_workflow_non_nomme(texte, verbe, &utilisateur("Un renard."), &modeles()),
                texte
            );
        };
        pareil(&arguments(json!({ "workflow": "h3-id" })), "create_audio");
        pareil(&arguments(json!({ "workflow": "h3-id" })), "create_image");
        pareil(&arguments(json!({})), "create_video");
        pareil(&arguments(json!({ "workflow": "inconnu" })), "create_video");
        pareil("{pas du JSON", "create_video");
        pareil(&arguments(json!({ "workflow": 12 })), "create_video");
    }
}
