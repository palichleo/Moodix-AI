//! Les créations cloud et celles de cet ordinateur d'un même message : une seule limite de générations par message
//! (100), comptée pour les deux, comme l'ancien `runtime.turns`.

#![cfg(test)]

mod commun;
mod commun_cloud;
mod faux_cloud;

use commun_cloud::{TOUR, accord, adresses, monde};
use moodix_core::Code;
use moodix_create::distant::creation::Generer;
use moodix_create::distant::modele::Compte;
use serde_json::{Value, json};

fn generer(proposition: &Value) -> Generer {
    Generer {
        requete: proposition["requestId"].as_str().unwrap().into(),
        permission: Some("once".into()),
        jeton: proposition["approvalToken"].as_str().map(str::to_owned),
        accord: Some(proposition["cloud"]["agreement"].clone()),
        onglet: String::new(),
        tour_plein: false,
    }
}

#[tokio::test]
async fn la_limite_de_generations_d_un_message_compte_le_cloud() {
    let faux = faux_cloud::openrouter(1).await;
    let dossier = moodix_essais::dossier().unwrap();
    let banc = commun::banc_dans(&dossier.path().join("ici"));
    let monde = monde(dossier.path(), adresses(Some(&faux), None));
    monde.cle_openrouter();
    monde
        .distant
        .activer(Compte::OpenRouter, true, Some(&accord(Value::Null)))
        .await
        .unwrap();
    for rang in 0..100 {
        let proposition = monde.video(json!({})).await.unwrap();
        banc.createur
            .generer_dans_le_cloud(&monde.distant, generer(&proposition))
            .await
            .unwrap_or_else(|probleme| panic!("création {rang} : {}", probleme.texte()));
        monde.fini().await;
    }
    assert_eq!(banc.createur.tours(TOUR), 100);
    let proposition = monde.video(json!({})).await.unwrap();
    let refus = banc
        .createur
        .generer_dans_le_cloud(&monde.distant, generer(&proposition))
        .await
        .unwrap_err();
    assert_eq!(refus.code, Code::CloudLimiteGenerations);
    assert_eq!(faux.envois("/api/v1/videos"), 100);
}
