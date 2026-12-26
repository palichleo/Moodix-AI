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
        base: Base::ouvrir(&dossier.path().join("axolithe.sqlite")).unwrap(),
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
            &Ecriture::Fin(resultat.to_string().into()),
            "Réponds court.",
        )
        .unwrap()
    }

    fn enregistrer(&self, messages: Value, incomplete: bool) {
        let mut connexion = self.base.tenir();
        let revision = conversations::lire(&connexion, &self.historique, ID).map(|lue| lue["revision"].clone());
        let entree = json!({ "id": ID, "revision": revision.unwrap_or_default(), "messages": messages, "incomplete": incomplete });
        conversations::enregistrer(
            &mut connexion,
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
    let Rangement::Ecrite { resume, ajoutee: true } = banc.ranger(&trace, RATEE) else {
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
        Rangement::Ecrite { .. }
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
    // Axolithe relancé : la trace est reconnue à son appel, déjà dans la conversation.
    let trace = banc.garder(Lieu::Studio, "video");
    let trace = reconnaitre(&banc.base.tenir(), &banc.historique, trace);
    assert!(trace.du_chat);
    assert!(matches!(banc.ranger(&trace, faite), Rangement::Ecrite { .. }));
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
    assert!(matches!(banc.ranger(&trace, RATEE), Rangement::Ecrite { .. }));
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

const EN_FILE: &str = r#"{"status":"queued"}"#;

impl Banc {
    fn ecrire(&self, trace: &Trace, ecriture: &Ecriture) -> Rangement {
        ranger(&mut self.base.tenir(), &self.historique, trace, ecriture, "").unwrap()
    }

    fn contenus(&self) -> Vec<String> {
        let lue = self.lue();
        let messages = lue["messages"].as_array().unwrap().iter();
        messages.map(|m| m["content"].as_str().unwrap().to_string()).collect()
    }
}

/// Demandée avant un message, elle reste avant lui : sa place est prise tout de suite, son résultat s'y remplace.
#[test]
fn elle_prend_sa_place_des_qu_elle_est_demandee() {
    let banc = banc();
    banc.enregistrer(
        json!([{ "role": "user", "content": "Bonjour" }, { "role": "assistant", "content": "Oui ?" }]),
        false,
    );
    let trace = banc.garder(Lieu::Studio, "video");
    let attente = Ecriture::Attente(EN_FILE.to_string().into());
    assert!(matches!(
        banc.ecrire(&trace, &attente),
        Rangement::Ecrite { ajoutee: true, .. }
    ));
    assert_eq!(banc.ecrire(&trace, &attente), Rangement::Deja);
    assert_eq!(
        banc.garder(Lieu::Studio, "video").id,
        trace.id,
        "une seule trace par appel"
    );
    let mut messages = banc.lue()["messages"].as_array().unwrap().clone();
    assert!(a_la_main(&messages, "a") && !a_la_main(&messages, "b"));
    let gardee = restantes(&banc.base.tenir()).unwrap().remove(0);
    let relue = reconnaitre(&banc.base.tenir(), &banc.historique, gardee);
    assert!(!relue.du_chat, "lancée à la main, même relue");
    messages.extend([
        json!({ "role": "user", "content": "Merci !" }),
        json!({ "role": "assistant", "content": "Avec plaisir." }),
    ]);
    banc.enregistrer(json!(messages), false);

    let resultat = Resultat {
        part: Some(0.42),
        reprise: Some(Reprise::de_la_main(
            &json!({ "name": "create_video", "arguments": {}, "modifs": [{ "seed": 4 }],
            "proposition": { "callId": "a" } }),
        )),
        ..RATEE.to_string().into()
    };
    assert!(matches!(
        banc.ecrire(&relue, &Ecriture::Fin(resultat)),
        Rangement::Ecrite { ajoutee: false, .. }
    ));
    let dits = banc.contenus();
    assert_eq!((dits[4].as_str(), dits[5].as_str(), dits.len()), (RATEE, "Merci !", 7));
    let sien = &banc.lue()["messages"][4];
    assert_eq!(sien["part"], 0.42);
    assert_eq!(
        sien["reprise"],
        json!({ "aLaMain": { "name": "create_video", "arguments": {} }, "modifs": [{ "seed": 4 }] })
    );
    assert_eq!(
        banc.ecrire(&relue, &attente),
        Rangement::Partie,
        "son dernier mot est dit"
    );
}

/// Retirée avant de se faire, elle ne laisse rien ; une conversation qu'elle avait commencée part avec elle.
#[test]
fn retiree_elle_ne_laisse_rien() {
    for avant in [json!([]), json!([{ "role": "user", "content": "Bonjour" }])] {
        let banc = banc();
        let commencee = avant.as_array().unwrap().is_empty();
        if !commencee {
            banc.enregistrer(avant.clone(), false);
        }
        let trace = banc.garder(Lieu::Bobine, "image");
        banc.ecrire(&trace, &Ecriture::Attente(EN_FILE.to_string().into()));
        assert!(matches!(
            banc.ecrire(&trace, &Ecriture::Retrait),
            Rangement::Ecrite { .. }
        ));
        assert!(restantes(&banc.base.tenir()).unwrap().is_empty());
        if commencee {
            assert!(conversations::lire(&banc.base.tenir(), &banc.historique, ID).is_err());
        } else {
            assert_eq!(banc.lue()["messages"], avant);
        }
    }
    // Jamais écrite encore : rien n'y vient.
    let banc = banc();
    let trace = banc.garder(Lieu::Studio, "image");
    assert_eq!(banc.ecrire(&trace, &Ecriture::Retrait), Rangement::Partie);
    assert!(conversations::lire(&banc.base.tenir(), &banc.historique, ID).is_err());
}

/// « Modifier », puis « Refuser » : les réglages changés se gardent, et la conversation écrite se dit, sans quoi le message
/// suivant d'une page serait refusé pour une révision qu'elle ne connaît pas.
#[test]
fn des_reglages_repris_disent_la_conversation_qu_ils_ecrivent() {
    let banc = banc();
    let appel = json!({ "id": "a", "type": "function",
        "function": { "name": "create_image", "arguments": "{\"prompt\":\"Un phare\"}" } });
    banc.enregistrer(
        json!([
            { "role": "user", "content": "Un phare" },
            { "role": "assistant", "content": "", "tool_calls": [appel] },
            { "role": "tool", "tool_call_id": "a", "content": r#"{"status":"denied"}"#, "reprise": {} },
        ]),
        false,
    );
    let avant = banc.lue()["revision"].as_i64().unwrap();
    let noter = || {
        let neuve = Reprise::de(&json!({ "modifs": [{ "seed": 4 }] }), false);
        noter_la_reprise(&mut banc.base.tenir(), &banc.historique, ID, "a", neuve).unwrap()
    };
    let (resume, resultat) = noter().unwrap();
    assert_eq!(resume["revision"], json!(avant + 1));
    assert_eq!(resultat["reprise"], json!({ "modifs": [{ "seed": 4 }] }));
    assert_eq!(resultat, banc.lue()["messages"][2]);
    // Rien n'y change : rien ne s'écrit, rien ne se dit.
    assert!(noter().is_none());
    assert_eq!(banc.lue()["revision"], json!(avant + 1));
}
