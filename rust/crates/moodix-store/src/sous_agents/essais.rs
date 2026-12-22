use std::path::PathBuf;

use serde_json::json;

use super::*;
use crate::Base;
use crate::conversations::{self, Options, Raison};

const PARENT: &str = "11111111-2222-4333-8444-555555555555";
const ENFANT: &str = "22222222-2222-4333-8444-555555555555";

struct Lieu {
    historique: PathBuf,
    base: Base,
    // Effacés après tout le reste : la base doit être fermée (Windows refuse sinon).
    _dossier: tempfile::TempDir,
}

fn lieu() -> Lieu {
    let dossier = tempfile::tempdir().unwrap();
    let historique = dossier.path().join("history");
    let base = Base::ouvrir(&dossier.path().join("moodix.sqlite")).unwrap();
    Lieu {
        _dossier: dossier,
        historique,
        base,
    }
}

/// Une conversation et celle d'un de ses sous-agents.
fn famille(lieu: &Lieu) {
    let mut connexion = lieu.base.tenir();
    for (id, texte) in [
        (PARENT, "Ajoute un export WebP."),
        (ENFANT, "You are a subagent spawned by another session."),
    ] {
        let entree = json!({"id": id, "messages": [{"role": "user", "content": texte}], "projectId": "inbox"});
        conversations::enregistrer(
            &mut connexion,
            &lieu.historique,
            entree.as_object().unwrap(),
            &Options {
                exiger_projet: true,
                ..Options::default()
            },
        )
        .unwrap();
    }
    poser(&connexion, ENFANT, PARENT, "call_task_1").unwrap();
}

fn ids(liste: &[Value]) -> Vec<&str> {
    liste.iter().filter_map(|c| c["id"].as_str()).collect()
}

#[test]
fn la_conversation_d_un_sous_agent_connait_son_parent_et_n_est_jamais_listee() {
    let lieu = lieu();
    famille(&lieu);
    let connexion = lieu.base.tenir();
    assert_eq!(
        parente(&connexion, ENFANT).unwrap(),
        Some(Parente {
            parent: PARENT.into(),
            appel: "call_task_1".into()
        })
    );
    assert_eq!(parente(&connexion, PARENT).unwrap(), None);
    assert_eq!(enfants(&connexion, PARENT).unwrap(), [ENFANT]);
    assert_eq!(ids(&conversations::liste(&connexion).unwrap()), [PARENT]);
    assert_eq!(conversations::ids_du_projet(&connexion, "inbox").unwrap(), [PARENT]);
    // Jamais son propre sous-agent, ni d'une conversation qui n'existe pas.
    assert!(poser(&connexion, PARENT, PARENT, "x").is_err());
    assert!(poser(&connexion, "33333333-2222-4333-8444-555555555555", PARENT, "x").is_err());
}

#[test]
fn elle_suit_son_parent_a_la_corbeille_dans_un_autre_projet_et_quand_il_est_supprime() {
    let lieu = lieu();
    famille(&lieu);
    let mut connexion = lieu.base.tenir();
    connexion
        .execute("INSERT INTO projets (id, nom, rang) VALUES ('p1', 'Film', 1)", [])
        .unwrap();
    conversations::changer_de_projet(&connexion, PARENT, "p1").unwrap();
    assert_eq!(
        conversations::projet_de(&connexion, ENFANT).unwrap().as_deref(),
        Some("p1")
    );
    assert!(conversations::mettre_a_la_corbeille(&connexion, PARENT, Raison::Utilisateur, "t").unwrap());
    // La corbeille ne montre que le parent ; l'enfant y est avec lui.
    assert_eq!(ids(&conversations::corbeille(&connexion).unwrap()), [PARENT]);
    assert!(conversations::resume_de(&connexion, ENFANT).unwrap().is_none());
    conversations::rendre(&mut connexion, Some(&json!(PARENT)), "t").unwrap();
    assert!(conversations::resume_de(&connexion, ENFANT).unwrap().is_some());
    assert!(conversations::mettre_a_la_corbeille(&connexion, PARENT, Raison::Utilisateur, "t").unwrap());
    assert!(
        conversations::effacer(&connexion, PARENT, "user", "supprimée", "t")
            .unwrap()
            .is_some()
    );
    assert!(enfants(&connexion, PARENT).unwrap().is_empty());
    let restants: i64 = connexion
        .query_row("SELECT COUNT(*) FROM conversations", [], |l| l.get(0))
        .unwrap();
    assert_eq!(restants, 0);
}

#[test]
fn l_origine_d_un_message_depose_au_nom_d_un_sous_agent_est_gardee_si_elle_a_sa_forme() {
    let bonne = json!({"role": "user", "internal": true, "content": "Rapport.",
        "origine": {"genre": "sous-agent", "conversation": ENFANT, "nom": "Tests des exports", "autre": 1}});
    assert_eq!(
        garde(bonne.as_object().unwrap()),
        Some(json!({"genre": "sous-agent", "conversation": ENFANT, "nom": "Tests des exports"}))
    );
    for mauvaise in [
        json!({"origine": {"genre": "page", "conversation": ENFANT, "nom": "x"}}),
        json!({"origine": {"genre": "sous-agent", "conversation": "pas-un-uuid", "nom": "x"}}),
        json!({"origine": {"genre": "sous-agent", "conversation": ENFANT}}),
        json!({"origine": "sous-agent"}),
    ] {
        assert_eq!(garde(mauvaise.as_object().unwrap()), None, "{mauvaise}");
    }
}
