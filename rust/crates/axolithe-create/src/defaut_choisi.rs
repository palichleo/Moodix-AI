//! Le modèle choisi par défaut pour un usage est celui avec lequel Axolithe crée (`withChosenDefault` de
//! lib/unnamed-workflow.mjs) : un workflow que les messages de l'utilisateur ne nomment pas, pour un appel dont l'usage
//! a un défaut choisi (Paramètres › Modèles), est retiré de l'appel, et le directeur prend ce défaut. Un son (musique
//! ou bruitages, que le modèle de chat distingue par le workflow qu'il passe) reçoit le défaut de son usage à la place.

use axolithe_agent::directeur::defaut_choisi;
use axolithe_core::json::{ecrire, lire};
use serde_json::{Map, Value};

use crate::modele_nomme::nomme;

/// `withChosenDefault(text, verb, messages, { entries, defaults })` : les arguments de l'appel, changés ou tels
/// quels. `entrees`, `defauts` : l'état du directeur (`axolithe_agent::directeur::Etat`).
pub fn avec_defaut_choisi(
    texte: &str,
    verbe: &str,
    messages: &Value,
    entrees: &[Value],
    defauts: &Map<String, Value>,
) -> String {
    let Ok(Value::Object(arguments)) = lire(texte.as_bytes()) else {
        return texte.to_string();
    };
    let Some(propose) = defaut_choisi(&arguments, verbe, entrees, defauts) else {
        return texte.to_string();
    };
    let noms: Vec<&str> = propose
        .noms
        .iter()
        .map(String::as_str)
        .filter(|nom| !nom.is_empty())
        .collect();
    if nomme(messages, &noms) {
        return texte.to_string();
    }
    ecrire(&Value::Object(propose.arguments))
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    fn entrees() -> Vec<Value> {
        let image = |id: &str, nom: &str, famille: &str| {
            json!({"id": id, "name": nom, "where": "local", "family": famille, "offered": true, "ready": true,
                "uses": {"create_image": {"roles": {"source": 1}, "needs": []}}, "usages": ["image", "image_edit"]})
        };
        let son = |id: &str, nom: &str, usage: &str| {
            json!({"id": id, "name": nom, "where": "local", "family": "moss_sfx", "offered": true, "ready": true,
                "uses": {"create_audio": {"roles": {}, "needs": []}}, "usages": [usage]})
        };
        vec![
            image("krea", "Krea 2", "krea2"),
            image("moss", "MOSS Image", "moss"),
            son("sfx", "Bruitages (MOSS-SoundEffect v2)", "sound"),
            son("musique", "Musique (ACE-Step 1.5 XL)", "music"),
        ]
    }

    #[test]
    fn un_workflow_que_l_utilisateur_ne_nomme_pas_laisse_la_place_au_defaut_choisi() {
        let defauts = json!({"image": {"id": "moss", "explicit": true}, "sound": {"id": "sfx", "explicit": true}});
        let defauts = defauts.as_object().unwrap();
        let messages = json!([{"role": "user", "content": "Fais une affiche de concert"}]);
        let appel = r#"{"prompt":"A poster","workflow":"Krea 2"}"#;
        assert_eq!(
            avec_defaut_choisi(appel, "create_image", &messages, &entrees(), defauts),
            r#"{"prompt":"A poster"}"#
        );
        // Nommé par l'utilisateur : gardé.
        let nomme = json!([{"role": "user", "content": "Fais-la avec Krea 2"}]);
        assert_eq!(
            avec_defaut_choisi(appel, "create_image", &nomme, &entrees(), defauts),
            appel
        );
        // Le défaut lui-même, un modèle inconnu, des arguments illisibles : tels quels.
        let moss = r#"{"prompt":"x","workflow":"MOSS Image"}"#;
        assert_eq!(
            avec_defaut_choisi(moss, "create_image", &messages, &entrees(), defauts),
            moss
        );
        assert_eq!(
            avec_defaut_choisi(r#"{"workflow":"Sora"}"#, "create_image", &messages, &entrees(), defauts),
            r#"{"workflow":"Sora"}"#
        );
        assert_eq!(
            avec_defaut_choisi("pas du JSON", "create_image", &messages, &entrees(), defauts),
            "pas du JSON"
        );
        // Un son : le défaut de son usage, à la place du workflow passé.
        let pluie = json!([{"role": "user", "content": "Un bruit de pluie"}]);
        let sfx = r#"{"prompt":"rain","workflow":"Bruitages (MOSS-SoundEffect v2)"}"#;
        assert_eq!(
            avec_defaut_choisi(sfx, "create_audio", &pluie, &entrees(), defauts),
            sfx
        );
        let defauts_musique = json!({"music": {"id": "musique", "explicit": true}});
        let musique = r#"{"prompt":"piano","workflow":"musique"}"#;
        assert_eq!(
            avec_defaut_choisi(
                musique,
                "create_audio",
                &pluie,
                &entrees(),
                defauts_musique.as_object().unwrap()
            ),
            musique
        );
    }
}
