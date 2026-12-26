use super::*;

fn creation(id: &str, date: &str, media: &str, sorties: Value) -> Map<String, Value> {
    let fiche = json!({"id": id, "createdAt": date, "mediaType": media, "workflowName": "Krea 2", "outputs": sorties});
    fiche.as_object().cloned().unwrap_or_default()
}

#[test]
fn seules_les_creations_d_apres_le_message_precedent_sont_dites_dans_l_ordre() {
    let creations = [
        creation("c", "2026-12-22T10:03:00.000Z", "audio", json!([{"take": 9}])),
        creation(
            "b",
            "2026-12-22T10:02:00.000Z",
            "image",
            json!([{"take": 7, "width": 1280, "height": 720}, {"removed": true}, {"take": 8}]),
        ),
        creation("a", "2026-12-22T09:00:00.000Z", "image", json!([{"take": 1}])),
    ];
    let dites: Vec<String> = creees(&creations, "2026-12-22T10:00:00.000Z", "2026-12-22T10:04:00.000Z")
        .into_iter()
        .map(|creee| format!("{} [{}/{}]", creee.dite, creee.creation, creee.rang))
        .collect();
    assert_eq!(
        dites,
        [
            "PRISE 7, image, Krea 2, 1280 × 720 [b/0]",
            "PRISE 8, image, Krea 2 [b/2]",
            "PRISE 9, son, Krea 2 [c/0]"
        ]
    );
    // Une prise faite pendant la réponse n'est pas de ce message.
    assert_eq!(
        creees(&creations, "2026-12-22T10:00:00.000Z", "2026-12-22T10:02:30.000Z").len(),
        2
    );
    // Sans date sûre, rien n'est montré plutôt que tout.
    assert!(creees(&creations, "", "2026-12-22T10:04:00.000Z").is_empty());
}

#[test]
fn le_bloc_se_pose_juste_avant_le_message_de_l_utilisateur_et_ne_le_change_pas() {
    let regard = Regard {
        faits: "PRISE 5, vidéo, LTX 2.5".into(),
        joint: joint_d_une_prise("video", 3, &[json!(0), json!(3.02), json!(6.04)]),
        images: vec!["data:image/png;base64,AAAA".into()],
    };
    let depart = json!({"messages": [
        {"role": "user", "content": "Fais une vidéo"},
        {"role": "assistant", "content": "C’est prêt."},
        {"role": "user", "content": "Merci !"},
        {"role": "user", "internal": true, "content": "Note de l’application"},
    ]});
    let mut demande = depart.clone();
    regard.poser(&mut demande, true);
    let parties = demande["messages"][2]["content"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    assert_eq!(parties.len(), 2);
    assert_eq!(demande["messages"][2]["internal"], true);
    assert_eq!(
        parties[0]["text"],
        "<axolithe_interface>\nAjouté par l’interface, pas par l’utilisateur.\nCréé depuis son dernier message : PRISE 5, vidéo, LTX 2.5. Trois images de cette vidéo sont jointes par l’interface (0,0 s, 3,0 s, 6,0 s).\n</axolithe_interface>"
    );
    assert_eq!(parties[1]["type"], "image_url");
    for (rang, avant) in [(0, 0), (1, 1), (3, 2), (4, 3)] {
        assert_eq!(demande["messages"][rang], depart["messages"][avant]);
    }
    // Un modèle qui ne voit pas : la ligne seule, sans parler d'images jointes.
    let mut aveugle = depart;
    regard.poser(&mut aveugle, false);
    let parties = aveugle["messages"][2]["content"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    assert_eq!(parties.len(), 1);
    assert!(!parties[0]["text"].as_str().unwrap_or_default().contains("joint"));
}

#[test]
fn le_modele_local_recoit_le_bloc_dans_le_resultat_de_la_creation() {
    let regard = Regard {
        faits: "PRISE 5, image, Krea 2".into(),
        joint: joint_d_une_prise("image", 1, &[]),
        images: vec!["data:image/png;base64,AAAA".into()],
    };
    let depart = json!({"model": "local", "messages": [
        {"role": "user", "content": "Fais une image"},
        {"role": "assistant", "content": "", "tool_calls": [{"id": "a"}]},
        {"role": "tool", "tool_call_id": "a", "content": "{\"take\":5}"},
        {"role": "assistant", "content": "C’est prêt."},
        {"role": "user", "content": "Merci !"},
    ]});
    let mut demande = depart.clone();
    regard.poser(&mut demande, true);
    let range = dans_le_resultat(&demande).expect("le bloc a sa place");
    let messages = range["messages"].as_array().cloned().unwrap_or_default();
    assert_eq!(messages.len(), 5);
    let resultat = messages[2]["content"].as_array().cloned().unwrap_or_default();
    assert_eq!(resultat.len(), 3);
    assert_eq!(resultat[0]["text"], "{\"take\":5}");
    assert_eq!(resultat[1]["text"], regard.texte(true));
    assert_eq!(resultat[2]["type"], "image_url");
    assert_eq!(messages[2]["tool_call_id"], "a");
    for rang in [0, 1, 3, 4] {
        assert_eq!(messages[rang], depart["messages"][rang]);
    }
    // Rien à ranger : pas de bloc, ou aucun outil depuis le message d'avant (une prise venue du Studio).
    assert_eq!(dans_le_resultat(&depart), None);
    let mut du_studio = json!({"messages": [
        {"role": "tool", "tool_call_id": "a", "content": "{}"},
        {"role": "user", "content": "Bonjour"},
        {"role": "assistant", "content": "Bonjour."},
        {"role": "user", "content": "Merci !"},
    ]});
    regard.poser(&mut du_studio, true);
    assert_eq!(dans_le_resultat(&du_studio), None);
}
