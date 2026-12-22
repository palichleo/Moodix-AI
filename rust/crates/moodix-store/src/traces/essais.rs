use std::path::PathBuf;

use serde_json::json;

use super::*;
use crate::Base;

const ID: &str = "11111111-2222-4333-8444-555555555555";
const RATEE: &str = r#"{"status":"error","message":"La mémoire a manqué."}"#;

struct Banc {
    base: Base,
    historique: PathBuf,
    // Effacé après la base (Windows refuse sinon).
    _dossier: tempfile::TempDir,
}

fn banc() -> Banc {
    let dossier = tempfile::tempdir().unwrap();
    Banc {
        base: Base::ouvrir(&dossier.path().join("moodix.sqlite")).unwrap(),
        historique: dossier.path().join("history"),
        _dossier: dossier,
    }
}

impl Banc {
    fn garder(&self, lieu: Lieu, media: &str) -> Trace {
        let trace = Trace {
            id: 0,
            conversation: ID.into(),
            projet: "effacé depuis".into(),
            lieu,
            existait: false,
            media: media.into(),
            prompt: "Un phare".into(),
            appel: json!({ "id": "a", "type": "function",
                "function": { "name": "create_video", "arguments": "{\"prompt\":\"Un phare\"}" } }),
            du_chat: false,
        };
        garder(&self.base.tenir(), &trace).unwrap()
    }

    fn ranger(&self, trace: &Trace, resultat: &str) -> Rangement {
        ranger(
            &mut self.base.tenir(),
            &self.historique,
            trace,
            &resultat.to_string().into(),
            "Réponds court.",
        )
        .unwrap()
    }

    fn enregistrer(&self, messages: Value, incomplete: bool) {
        let entree = json!({ "id": ID, "messages": messages, "incomplete": incomplete });
        conversations::enregistrer(
            &mut self.base.tenir(),
            &self.historique,
            entree.as_object().unwrap(),
            &conversations::Options::default(),
        )
        .unwrap();
    }

    fn lue(&self) -> Value {
        conversations::lire(&self.base.tenir(), &self.historique, ID).unwrap()
    }
}

#[test]
fn une_creation_ratee_commence_sa_conversation_avec_ses_trois_messages() {
    let banc = banc();
    let trace = banc.garder(Lieu::Studio, "video");
    assert_eq!(restantes(&banc.base.tenir()).unwrap(), std::slice::from_ref(&trace));
    let Rangement::Ecrite(resume) = banc.ranger(&trace, RATEE) else {
        panic!("la trace s'écrit")
    };
    assert_eq!(resume["echec"], "a", "la liste montre sa création ratée");
    let lue = banc.lue();
    assert_eq!(lue["projectId"], projets::INBOX, "un projet effacé entre-temps");
    assert_eq!(lue["instructions"], "Réponds court.");
    assert_eq!(lue["incomplete"], false);
    assert_eq!(
        lue["messages"],
        json!([
            { "role": "user", "internal": true, "content": format!("Studio · Vidéo : Un phare\n\n{NOTE_STUDIO}") },
            { "role": "assistant", "content": "", "tool_calls": [trace.appel] },
            { "role": "tool", "tool_call_id": "a", "content": RATEE },
        ])
    );
    assert!(
        restantes(&banc.base.tenir()).unwrap().is_empty(),
        "écrite une seule fois"
    );
}

#[test]
fn elle_s_ajoute_au_bout_avant_le_message_qui_attendait() {
    let banc = banc();
    banc.enregistrer(
        json!([
            { "role": "user", "content": "Bonjour" },
            { "role": "assistant", "content": "Bonjour." },
            { "role": "user", "content": "Pas encore parti" },
        ]),
        true,
    );
    let trace = banc.garder(Lieu::Bobine, "audio");
    assert!(matches!(
        banc.ranger(&trace, r#"{"status":"success","run_id":"r"}"#),
        Rangement::Ecrite(_)
    ));
    let lue = banc.lue();
    let dits: Vec<&str> = lue["messages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["content"].as_str().unwrap())
        .collect();
    let ligne = format!("Bobine · Son : Un phare\n\n{NOTE_BOBINE}");
    assert_eq!(
        dits,
        [
            "Bonjour",
            "Bonjour.",
            &ligne,
            "",
            r#"{"status":"success","run_id":"r"}"#,
            "Pas encore parti"
        ]
    );
    assert_eq!(lue["incomplete"], true);
    assert_eq!(lue["echec"], Value::Null);
}

#[test]
fn celle_du_chat_laissee_a_la_file_met_son_resultat_a_sa_place() {
    let banc = banc();
    let messages = |contenu: &str| {
        json!([
            { "role": "user", "content": "Un phare" },
            { "role": "assistant", "content": "", "tool_calls": [{ "id": "a", "type": "function",
                "function": { "name": "create_video", "arguments": "{}" } }] },
            { "role": "tool", "tool_call_id": "a", "content": contenu },
            { "role": "user", "content": "Et la météo ?" },
            { "role": "assistant", "content": "Je ne sais pas." },
        ])
    };
    banc.enregistrer(messages(r#"{"status":"queued"}"#), false);
    let faite = r#"{"status":"success","run_id":"r"}"#;
    // Moodix relancé : la trace est reconnue à son appel, déjà dans la conversation.
    let trace = banc.garder(Lieu::Studio, "video");
    let trace = reconnaitre(&banc.base.tenir(), &banc.historique, trace);
    assert!(trace.du_chat);
    assert!(matches!(banc.ranger(&trace, faite), Rangement::Ecrite(_)));
    assert_eq!(banc.lue()["messages"], messages(faite), "rien d'autre ne bouge");
    // Un résultat dépassé par un plus récent ne s'écrit plus.
    assert_eq!(banc.ranger(&trace, RATEE), Rangement::Partie);
    assert_eq!(banc.lue()["messages"], messages(faite));
    // Le message repris depuis : rien ne s'ajoute.
    let trace = Trace {
        du_chat: true,
        ..banc.garder(Lieu::Studio, "video")
    };
    banc.enregistrer(json!([{ "role": "user", "content": "Autre chose" }]), false);
    assert_eq!(banc.ranger(&trace, faite), Rangement::Partie);
    assert_eq!(banc.lue()["messages"].as_array().unwrap().len(), 1);
    assert!(restantes(&banc.base.tenir()).unwrap().is_empty());
}

#[test]
fn une_reponse_en_cours_finit_d_abord() {
    let banc = banc();
    banc.enregistrer(json!([{ "role": "user", "content": "Bonjour" }]), false);
    let trace = banc.garder(Lieu::Studio, "image");
    let tour = |etat: &str| tours::Ligne {
        id: "t".into(),
        conversation: ID.into(),
        etat: etat.into(),
        cree_le: "2026-12-22T00:00:00.000Z".into(),
        modifie_le: String::new(),
        en_cours: None,
        json: json!({}),
    };
    tours::ecrire(&banc.base.tenir(), &tour("modele")).unwrap();
    assert_eq!(banc.ranger(&trace, RATEE), Rangement::Attend);
    assert_eq!(banc.lue()["messages"].as_array().unwrap().len(), 1);
    tours::ecrire(&banc.base.tenir(), &tour("fini")).unwrap();
    assert!(matches!(banc.ranger(&trace, RATEE), Rangement::Ecrite(_)));
}

#[test]
fn une_conversation_effacee_ne_revient_pas() {
    let banc = banc();
    banc.enregistrer(json!([{ "role": "user", "content": "Bonjour" }]), false);
    let trace = banc.garder(Lieu::Studio, "image");
    conversations::mettre_a_la_corbeille(&banc.base.tenir(), ID, conversations::Raison::lire("user").unwrap(), "")
        .unwrap();
    assert_eq!(banc.ranger(&trace, RATEE), Rangement::Partie);
    let trace = banc.garder(Lieu::Studio, "image");
    banc.base
        .tenir()
        .execute("DELETE FROM conversations WHERE id = ?1", params![ID])
        .unwrap();
    assert_eq!(banc.ranger(&trace, RATEE), Rangement::Partie);
    assert!(restantes(&banc.base.tenir()).unwrap().is_empty());
}
