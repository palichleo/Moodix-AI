use serde_json::json;

use super::*;
use crate::Base;

const BOBINE: &str = "aaaaaaaa-2222-4333-8444-555555555555";

fn base() -> (Base, tempfile::TempDir) {
    let dossier = tempfile::tempdir().unwrap();
    (Base::ouvrir(&dossier.path().join("axolithe.sqlite")).unwrap(), dossier)
}

fn une(id: &str, plan: Option<&str>) -> Ligne {
    Ligne {
        id: id.into(),
        conversation: "c".into(),
        projet: "inbox".into(),
        lieu: if plan.is_some() { Lieu::Bobine } else { Lieu::Studio },
        etat: EtatDeLigne::Attend,
        media: "video".into(),
        modele: "LTX 2.5".into(),
        prompt: "Un phare".into(),
        demande: json!({ "name": "create_video" }),
        plan: plan.map(|p| (BOBINE.into(), p.into())),
        appel: None,
        essais: 0,
        erreur: None,
        cree_le: "2026-12-22T10:00:00.000Z".into(),
    }
}

fn ids(connexion: &Connection) -> Vec<(String, &'static str)> {
    toutes(connexion)
        .unwrap()
        .into_iter()
        .map(|l| (l.id, l.etat.nom()))
        .collect()
}

#[test]
fn une_seule_part_a_la_fois_et_jamais_deux_fois() {
    let (base, _dossier) = base();
    let mut c = base.tenir();
    ajouter(&mut c, vec![une("a", None), une("b", None)]).unwrap();
    assert!(partir(&c, "a", "appel-a", None).unwrap());
    assert!(!partir(&c, "a", "encore", None).unwrap());
    assert!(!partir(&c, "b", "appel-b", None).unwrap());
    let partie = &toutes(&c).unwrap()[0];
    assert_eq!((partie.appel.as_deref(), partie.essais), (Some("appel-a"), 1));
    // Celle qui se crée ne se retire pas, et reste quand la file se vide.
    assert!(!retirer(&c, "a").unwrap());
    vider(&c).unwrap();
    assert_eq!(ids(&c), [("a".to_string(), "encours")]);
    finir(&c, "a").unwrap();
    assert!(ids(&c).is_empty());
}

/// Rien ne se crée pour une conversation à la corbeille ; rendue, ce qu'elle attendait reprend sa place.
#[test]
fn ce_qu_attend_une_conversation_a_la_corbeille_attend_avec_elle() {
    let (base, dossier) = base();
    let mut c = base.tenir();
    let id = "11111111-2222-4333-8444-555555555555";
    let entree = json!({ "id": id, "messages": [{ "role": "user", "content": "Un phare" }] });
    let options = crate::conversations::Options::default();
    crate::conversations::enregistrer(&mut c, dossier.path(), entree.as_object().unwrap(), &options).unwrap();
    let sienne = Ligne {
        conversation: id.into(),
        ..une("a", None)
    };
    ajouter(&mut c, vec![sienne, une("b", None)]).unwrap();
    crate::conversations::mettre_a_la_corbeille(&c, id, crate::conversations::Raison::Utilisateur, "").unwrap();
    assert_eq!(ids(&c), [("b".to_string(), "attend")]);
    // « Vider la file » ne touche pas ce qu'elle ne montre pas.
    vider(&c).unwrap();
    crate::conversations::rendre(&c, Some(&json!(id)), "").unwrap();
    assert_eq!(ids(&c), [("a".to_string(), "attend")]);
}

#[test]
fn en_pause_rien_ne_part() {
    let (base, _dossier) = base();
    let mut c = base.tenir();
    ajouter(&mut c, vec![une("a", None)]).unwrap();
    mettre_en_pause(&c, true).unwrap();
    assert!(en_pause(&c).unwrap() && !partir(&c, "a", "x", None).unwrap());
    mettre_en_pause(&c, false).unwrap();
    assert!(!en_pause(&c).unwrap() && partir(&c, "a", "x", None).unwrap());
}

#[test]
fn vingt_places_et_un_film_n_en_prend_qu_une() {
    let (base, _dossier) = base();
    let mut c = base.tenir();
    let film: Vec<Ligne> = (0..30).map(|n| une(&format!("f{n}"), Some(&format!("p{n}")))).collect();
    assert_eq!(ajouter(&mut c, film.clone()).unwrap().len(), 30);
    // Le même film encore : ses plans y sont déjà.
    assert!(ajouter(&mut c, film).unwrap().is_empty());
    for n in 1..PLACES {
        ajouter(&mut c, vec![une(&format!("s{n}"), None)]).unwrap();
    }
    let refus = ajouter(&mut c, vec![une("trop", None)]).unwrap_err();
    assert_eq!(refus.code, Code::FilePleine);
    assert_eq!(toutes(&c).unwrap().len(), 30 + PLACES - 1);
}

#[test]
fn un_echec_reste_dit_puis_se_relance_au_bout() {
    let (base, _dossier) = base();
    let mut c = base.tenir();
    ajouter(&mut c, vec![une("a", None), une("b", None)]).unwrap();
    partir(&c, "a", "x", None).unwrap();
    echouer(&c, "a", "La mémoire a manqué.").unwrap();
    assert_eq!(toutes(&c).unwrap()[0].erreur.as_deref(), Some("La mémoire a manqué."));
    assert!(relancer(&c, "a").unwrap() && !relancer(&c, "b").unwrap());
    assert_eq!(ids(&c), [("b".to_string(), "attend"), ("a".to_string(), "attend")]);
}

#[test]
fn celle_du_chat_garde_sa_place_meme_quand_la_file_est_pleine() {
    let (base, _dossier) = base();
    let mut c = base.tenir();
    let pleine: Vec<Ligne> = (0..PLACES)
        .map(|n| Ligne {
            cree_le: format!("2026-12-22T10:00:{n:02}.000Z"),
            ..une(&format!("s{n}"), None)
        })
        .collect();
    ajouter(&mut c, pleine).unwrap();
    let du_chat = Ligne {
        cree_le: "2026-12-22T10:00:01.500Z".into(),
        ..une("chat", None)
    };
    recevoir(&c, &du_chat).unwrap();
    let rang = ids(&c).iter().position(|(id, _)| id == "chat");
    assert_eq!(rang, Some(2), "après les deux demandées avant elle");
    redemander(&c, "chat", &json!({ "chat": 2 })).unwrap();
    assert_eq!(toutes(&c).unwrap()[2].demande, json!({ "chat": 2 }));
}
