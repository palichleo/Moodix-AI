//! Le corps JSON d'une demande, lu comme `jsonBody` de server.mjs : son type, sa taille (dite avant, puis comptée
//! en le lisant), son JSON, et le temps qu'il a pour arriver en entier.

use std::time::Duration;

use axolithe_core::{Code, Probleme};
use axum::body::Body;
use axum::http::{HeaderMap, header};
use http_body_util::BodyExt;
use serde_json::{Map, Value};

/// La taille d'une demande JSON, au plus.
pub const LIMITE: usize = 20 * 1024 * 1024;
/// Le temps qu'une demande a pour arriver en entier, son corps avec elle (une vidéo de 512 Mo sur un disque lent).
pub const DELAI: Duration = Duration::from_secs(10 * 60);

fn est_json(entetes: &HeaderMap) -> bool {
    let valeur = entetes
        .get(header::CONTENT_TYPE)
        .and_then(|valeur| valeur.to_str().ok())
        .unwrap_or_default();
    let valeur = valeur.to_ascii_lowercase();
    valeur
        .strip_prefix("application/json")
        .is_some_and(|reste| reste.is_empty() || reste.trim_start().starts_with(';'))
}

/// Les mégaoctets de `limite`, arrondis comme l'ancien serveur les disait.
fn mo(limite: usize) -> u64 {
    // Une limite de quelques dizaines de Mo : la conversion est exacte.
    ((limite as f64) / 1024.0 / 1024.0).round() as u64
}

/// Le corps JSON d'une demande, au plus `limite` octets.
pub async fn json(entetes: &HeaderMap, corps: Body, limite: usize) -> Result<Value, Probleme> {
    if !est_json(entetes) {
        return Err(Probleme::new(Code::FormatJsonAttendu));
    }
    let annoncee = entetes
        .get(header::CONTENT_LENGTH)
        .and_then(|valeur| valeur.to_str().ok())
        .and_then(|valeur| valeur.trim().parse::<u64>().ok())
        .unwrap_or(0);
    if annoncee > limite as u64 {
        return Err(Probleme::new(Code::RequeteTropLourdeConseil).avec("mo", mo(limite)));
    }
    let lu = tokio::time::timeout(DELAI, async {
        let mut octets = Vec::new();
        let mut corps = corps;
        while let Some(morceau) = corps.frame().await {
            let morceau = morceau.map_err(Probleme::interne)?;
            if let Some(donnees) = morceau.data_ref() {
                if octets.len() + donnees.len() > limite {
                    return Err(Probleme::new(Code::RequeteTropLourde).avec("mo", mo(limite)));
                }
                octets.extend_from_slice(donnees);
            }
        }
        Ok(octets)
    })
    .await
    .map_err(|_| Probleme::interne("corps de demande trop lent"))??;
    axolithe_core::json::lire(&lu).map_err(|_| Probleme::new(Code::JsonInvalide))
}

/// Le corps JSON d'une demande, qui doit être un objet.
pub async fn objet(entetes: &HeaderMap, corps: Body, limite: usize) -> Result<Map<String, Value>, Probleme> {
    match json(entetes, corps, limite).await? {
        Value::Object(objet) => Ok(objet),
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) => {
            Err(Probleme::new(Code::ObjetJsonAttendu))
        }
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use axum::http::HeaderValue;

    fn entetes(type_contenu: &str, longueur: Option<usize>) -> HeaderMap {
        let mut entetes = HeaderMap::new();
        entetes.insert(header::CONTENT_TYPE, HeaderValue::from_str(type_contenu).unwrap());
        if let Some(longueur) = longueur {
            entetes.insert(header::CONTENT_LENGTH, HeaderValue::from(longueur));
        }
        entetes
    }

    #[tokio::test]
    async fn le_type_doit_etre_json() {
        assert!(est_json(&entetes("application/json", None)));
        assert!(est_json(&entetes("Application/JSON ; charset=utf-8", None)));
        assert!(!est_json(&entetes("application/jsonx", None)));
        let erreur = json(&entetes("text/plain", None), Body::from("{}"), LIMITE)
            .await
            .unwrap_err();
        assert_eq!((erreur.code, erreur.statut), (Code::FormatJsonAttendu, 415));
    }

    #[tokio::test]
    async fn la_taille_est_dite_avant_puis_comptee() {
        let annoncee = json(&entetes("application/json", Some(30)), Body::from("{}"), 20)
            .await
            .unwrap_err();
        assert_eq!(annoncee.code, Code::RequeteTropLourdeConseil);
        let comptee = json(
            &entetes("application/json", None),
            Body::from("[1,2,3,4,5,6,7,8,9,10,11]"),
            20,
        )
        .await;
        assert_eq!(comptee.unwrap_err().code, Code::RequeteTropLourde);
        assert_eq!(
            Probleme::new(Code::RequeteTropLourdeConseil)
                .avec("mo", mo(LIMITE))
                .texte(),
            "La requête dépasse 20 Mo. Réduisez le nombre d’images ou commencez une nouvelle conversation."
        );
    }

    #[tokio::test]
    async fn un_json_invalide_ou_qui_n_est_pas_un_objet_est_refuse() {
        let invalide = json(&entetes("application/json", None), Body::from("{"), LIMITE)
            .await
            .unwrap_err();
        assert_eq!(invalide.code, Code::JsonInvalide);
        let tableau = objet(&entetes("application/json", None), Body::from("[]"), LIMITE)
            .await
            .unwrap_err();
        assert_eq!(tableau.code, Code::ObjetJsonAttendu);
        let bon = objet(&entetes("application/json", None), Body::from(r#"{"a":1}"#), LIMITE)
            .await
            .unwrap();
        assert_eq!(bon.get("a"), Some(&Value::from(1)));
    }

    #[tokio::test]
    async fn un_demi_caractere_envoye_par_la_page_est_lu() {
        // `JSON.stringify` de la page écrit un demi-caractère seul (un émoji coupé) `\ud83c` : Node le prenait.
        let lu = objet(
            &entetes("application/json", None),
            Body::from(r#"{"text":"coupé \ud83c"}"#),
            LIMITE,
        )
        .await
        .unwrap();
        assert_eq!(lu.get("text"), Some(&Value::from("coupé \u{fffd}")));
    }
}
