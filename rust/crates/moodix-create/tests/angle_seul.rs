//! Changer d'angle une image sans rien écrire : la page envoie le nom de l'angle, le modèle ne reçoit que la phrase de la caméra.

#![cfg(test)]

mod commun;

use commun::{Banc, banc_dans, workflow_de};
use moodix_create::demande::Contexte;
use moodix_create::execution::Acceptation;
use serde_json::{Value, json};

async fn faire(banc: &Banc, arguments: Value) -> Value {
    let vue = banc
        .createur
        .proposer(
            &[json!({
                "id": "call_essai000000000000000003",
                "type": "function",
                "function": { "name": "create_image", "arguments": arguments.to_string() },
            })],
            Contexte {
                conversation: "33333333-3333-4333-8333-333333333333".into(),
                tour: uuid::Uuid::new_v4().to_string(),
                a_la_main: true,
                ..Contexte::default()
            },
        )
        .await
        .unwrap_or_else(|refus| panic!("{arguments} : {}", refus.texte()));
    banc.createur
        .accepter(Acceptation {
            id: vue["requestId"].as_str().unwrap().into(),
            permission: Some("once".into()),
            jeton: vue["approvalToken"].as_str().map(str::to_string),
            studio: false,
            onglet: String::new(),
            bobine: None,
        })
        .await
        .unwrap();
    for _ in 0..6000 {
        if let Some(etat) = banc.createur.etat_dit(false)
            && matches!(etat["state"].as_str(), Some("done" | "error" | "cancelled"))
        {
            return etat;
        }
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
    panic!("la création ne finit pas");
}

#[tokio::test]
async fn un_angle_suffit_a_qwen() {
    let dossier = moodix_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    let image = faire(
        &banc,
        json!({ "prompt": "Une rue", "workflow": workflow_de("krea2"), "format": "16:9" }),
    )
    .await["record"]["id"]
        .clone();
    let faite = faire(
        &banc,
        json!({
            "prompt": "Profil droit, plongée forte",
            "workflow": workflow_de("qwen_image_edit"),
            "source": { "output": image },
            "camera": "turn:right:high:medium",
        }),
    )
    .await;
    assert_eq!(faite["state"], "done", "{faite}");
    // La prise porte le nom de l'angle ; le moteur ne reçoit que la phrase.
    assert_eq!(faite["record"]["prompt"], "Profil droit, plongée forte");
    let recus = banc.moteur.recus();
    assert_eq!(
        recus.last().unwrap()["parameters"]["prompt"],
        "将镜头向右旋转90度 Rotate the camera 90 degrees to the right. High-angle shot."
    );
}
