//! Les références qu'une conversation a déjà montrées au modèle (lib/seen-resources.mjs). Un prompt écrit sans
//! voir les images dont il parle est vide ou faux (un « escalier en bois » pour un escalier de pierre dans les
//! nuages) : quand un appel de création passe des images que le modèle n'a jamais regardées dans cette
//! conversation, elles lui sont montrées d'abord. La note qu'il lit alors (`SEEN_NOTE`) vient avec l'agent (étape 6).

use std::collections::HashSet;

use serde_json::Value;

use super::Article;
use crate::messages::ecrit_par_l_utilisateur;

/// Les créations qui passent des images. Un personnage mis dans une vidéo n'en est pas : son prompt est écrit par
/// l'application elle-même, d'après la vidéo et l'image (renvoyé les regarder, le modèle répondait « fait » sans rien
/// créer).
const CREATIONS: [&str; 2] = ["create_image", "create_video"];

/// L'empreinte d'une image jointe telle que la conversation la nomme : `original-<sha256>.<png|jpg|webp>`.
fn empreinte_jointe(fichier: &str) -> Option<&str> {
    let reste = fichier.strip_prefix("original-")?;
    let (empreinte, extension) = reste.split_once('.')?;
    let bonne = empreinte.len() == 64
        && empreinte
            .bytes()
            .all(|o| o.is_ascii_digit() || (b'a'..=b'f').contains(&o));
    (bonne && matches!(extension, "png" | "jpg" | "webp")).then_some(empreinte)
}

/// Les empreintes des images jointes au dernier message écrit par l'utilisateur, chacune une fois (`joinedDigests`) :
/// le modèle les voit avec lui. Chacune est le fichier que la page a gardé comme référence quand elle a été jointe
/// (`jointes` les retrouve).
pub fn empreintes_jointes(messages: &[Value]) -> Vec<String> {
    let Some(dernier) = messages.iter().rev().find(|message| ecrit_par_l_utilisateur(message)) else {
        return Vec::new();
    };
    let Some(parties) = dernier.get("content").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut trouvees: Vec<String> = Vec::new();
    for partie in parties {
        if partie.get("type").and_then(Value::as_str) != Some("image_url") {
            continue;
        }
        let fichier = partie.get("file").and_then(Value::as_str).unwrap_or_default();
        if let Some(empreinte) = empreinte_jointe(fichier)
            && !trouvees.iter().any(|deja| deja == empreinte)
        {
            trouvees.push(empreinte.to_string());
        }
    }
    trouvees
}

/// Les références images actives que cet appel passe et que la conversation n'a jamais montrées au modèle
/// (`unseenResources`). `jointes` : celles jointes au dernier message, montrées avec lui.
pub fn non_vues<'a>(
    messages: &[Value],
    catalogue: &'a [Article],
    appel: &Value,
    jointes: &[String],
) -> Vec<&'a Article> {
    let fonction = appel.get("function");
    let nom = fonction
        .and_then(|f| f.get("name"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    if !CREATIONS.contains(&nom) {
        return Vec::new();
    }
    let passe = match fonction.and_then(|f| f.get("arguments")) {
        Some(Value::String(texte)) => texte.clone(),
        None | Some(Value::Null) => String::new(),
        Some(autre) => autre.to_string(),
    };
    // La page marque chaque image qu'elle montre de sa référence ; ces copies durent un tour, et le résultat de la
    // lecture (« loaded », avec les identifiants) reste dans la conversation. Une image jointe au message aussi.
    let mut vues: HashSet<&str> = messages
        .iter()
        .filter_map(|message| message.get("resourceId").and_then(Value::as_str))
        .filter(|id| !id.is_empty())
        .collect();
    vues.extend(jointes.iter().map(String::as_str));
    let lues: Vec<&str> = messages
        .iter()
        .filter(|message| message.get("role").and_then(Value::as_str) == Some("tool"))
        .filter_map(|message| message.get("content").and_then(Value::as_str))
        .filter(|texte| statut_lu(texte))
        .collect();
    catalogue
        .iter()
        .filter(|article| {
            let id = article.id();
            article.est_image()
                && passe.contains(id)
                && !vues.contains(id)
                && !lues.iter().any(|texte| texte.contains(id))
        })
        .collect()
}

/// `/"status"\s*:\s*"(?:loaded|nothing_generated)"/`.
fn statut_lu(texte: &str) -> bool {
    texte.match_indices("\"status\"").any(|(rang, cle)| {
        let reste = texte[rang + cle.len()..].trim_start_matches(crate::js::espace);
        reste.strip_prefix(':').is_some_and(|reste| {
            let reste = reste.trim_start_matches(crate::js::espace);
            reste.starts_with("\"loaded\"") || reste.starts_with("\"nothing_generated\"")
        })
    })
}

#[cfg(test)]
mod essais {
    //! tests/seen-resources.mjs (sans la note, qui vient à l'étape 6).
    use super::*;
    use serde_json::{Map, json};

    const A: &str = "3c037171-3a50-48bc-9705-9bcbfb223f6a";
    const B: &str = "a34fed7a-57f5-49cc-a0bd-7955eb05d5d2";

    fn catalogue() -> Vec<Article> {
        [(A, "image"), (B, "image"), ("v", "video")]
            .into_iter()
            .map(|(id, genre)| {
                let mut montre = Map::new();
                montre.insert("id".into(), json!(id));
                montre.insert("type".into(), json!(genre));
                Article {
                    montre,
                    utilisations: 0,
                    dernier_usage: String::new(),
                }
            })
            .collect()
    }

    fn appel(nom: &str, arguments: Value) -> Value {
        json!({ "function": { "name": nom, "arguments": arguments.to_string() } })
    }

    fn ids(trouves: Vec<&Article>) -> Vec<&str> {
        trouves.into_iter().map(Article::id).collect()
    }

    fn video() -> Value {
        appel(
            "create_video",
            json!({ "prompt": "x", "start_image": { "resource": A }, "reference": [{ "resource": B }] }),
        )
    }

    #[test]
    fn les_images_jamais_regardees_sont_montrees_d_abord() {
        let catalogue = catalogue();
        let demande = vec![json!({ "role": "user", "content": "une vidéo avec la balançoire puis l’escalier" })];
        assert_eq!(ids(non_vues(&demande, &catalogue, &video(), &[])), vec![A, B]);
        let mut montree = demande.clone();
        montree.push(json!({ "role": "user", "internal": true, "resourceId": A, "content": [] }));
        assert_eq!(ids(non_vues(&montree, &catalogue, &video(), &[])), vec![B]);
        for statut in ["loaded", "nothing_generated"] {
            let mut lue = demande.clone();
            lue.push(json!({ "role": "tool", "content": json!({ "status": statut, "resources": [{ "id": A }, { "id": B }] }).to_string() }));
            assert!(non_vues(&lue, &catalogue, &video(), &[]).is_empty());
        }
    }

    #[test]
    fn rien_a_montrer_pour_un_personnage_un_autre_outil_ou_sans_image() {
        let catalogue = catalogue();
        let demande = vec![json!({ "role": "user", "content": "une vidéo" })];
        let remplace = appel(
            "replace_character",
            json!({ "prompt": "x", "source": { "resource": "v" }, "reference": { "resource": A } }),
        );
        assert!(non_vues(&demande, &catalogue, &remplace, &[]).is_empty());
        assert!(
            non_vues(
                &demande,
                &catalogue,
                &appel("create_video", json!({ "prompt": "x" })),
                &[]
            )
            .is_empty()
        );
        assert!(
            non_vues(
                &demande,
                &catalogue,
                &appel("upscale", json!({ "source": { "resource": A } })),
                &[]
            )
            .is_empty()
        );
        assert!(non_vues(&[], &catalogue, &video(), &[]).len() == 2);
        let image = appel("create_image", json!({ "prompt": "x", "source": { "resource": "v" } }));
        assert!(non_vues(&demande, &catalogue, &image, &[]).is_empty());
    }

    #[test]
    fn une_image_jointe_au_dernier_message_est_sous_ses_yeux() {
        let catalogue = catalogue();
        let empreinte = "ab".repeat(32);
        let image = |fichier: Value| json!({ "type": "image_url", "image_url": { "url": "data:image/png;base64," }, "file": fichier });
        let mots = json!({ "type": "text", "text": "une vidéo dans ce genre" });
        let demande =
            vec![json!({ "role": "user", "content": [mots, image(json!(format!("original-{empreinte}.png")))] })];
        assert_eq!(empreintes_jointes(&demande), vec![empreinte.clone()]);
        assert_eq!(ids(non_vues(&demande, &catalogue, &video(), &[A.to_string()])), vec![B]);
        assert!(non_vues(&demande, &catalogue, &video(), &[A.to_string(), B.to_string()]).is_empty());
        let encore = json!({ "role": "user", "content": [image(json!(format!("original-{empreinte}.jpg"))), image(json!(format!("original-{empreinte}.png")))] });
        let mut suite = demande.clone();
        suite.push(json!({ "role": "assistant", "content": "voilà" }));
        suite.push(encore);
        assert_eq!(empreintes_jointes(&suite), vec![empreinte.clone()]);
        let mut autre = demande.clone();
        autre.push(json!({ "role": "user", "content": "une autre" }));
        assert!(empreintes_jointes(&autre).is_empty());
        let mut interne = demande.clone();
        interne.push(json!({ "role": "user", "internal": true, "content": [image(json!("x"))] }));
        assert_eq!(empreintes_jointes(&interne), vec![empreinte]);
        assert!(
            empreintes_jointes(&[
                json!({ "role": "user", "content": [image(json!("copie.png")), image(Value::Null)] })
            ])
            .is_empty()
        );
    }
}
