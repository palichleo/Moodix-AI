use serde_json::{Value, json};

use super::*;

fn dit(secondes: Option<f64>, prises: Option<usize>, reprises: Option<&[i64]>) -> Dit {
    Dit {
        secondes,
        prises,
        reprises: reprises.map(<[i64]>::to_vec),
    }
}

/// La prise 2 est la vidéo déjà faite.
fn faute_de(dit: &Dit, ajouts: Value) -> Option<String> {
    faute(dit, ajouts.as_array().unwrap(), |numero| numero == 2, |_| false)
}

#[test]
fn la_vieille_barque_posee_sans_etre_demandee() {
    let trois = dit(Some(20.0), Some(3), Some(&[]));
    let ajouts = json!([{ "text": "Un phare." }, { "take": 2 }, { "text": "L’aube." }]);
    let dite = faute_de(&trois, ajouts).unwrap();
    assert!(dite.contains("add lays prise 2"), "{dite}");
    assert_eq!(
        faute_de(&trois, json!([{ "text": "a" }, { "text": "b" }, { "text": "c" }])),
        None
    );
    // Une image posée n'est pas une vidéo déjà faite.
    assert_eq!(
        faute_de(&trois, json!([{ "take": 1 }, { "text": "b" }, { "text": "c" }])),
        None
    );
}

#[test]
fn une_prise_demandee_passe_comptee_ou_en_plus() {
    let barque = json!([{ "take": 2 }, { "text": "b" }, { "text": "c" }]);
    for prises in [3, 2] {
        assert_eq!(faute_de(&dit(None, Some(prises), Some(&[2])), barque.clone()), None);
    }
    let dite = faute_de(&dit(None, Some(3), Some(&[2])), json!([{ "take": 2 }, { "text": "b" }])).unwrap();
    assert_eq!(dite, "asked.shots is 3 and your add has 2 takes.");
}

#[test]
fn une_reprise_annoncee_puis_oubliee() {
    let voulue = dit(None, Some(2), Some(&[2]));
    let dite = faute_de(&voulue, json!([{ "text": "a", "end": 2 }, { "text": "b" }])).unwrap();
    assert!(dite.contains(r#"write {"take": 2} as an item of add"#), "{dite}");
    // Une image reprise comme image de début est posée ; une prise déjà sur la bobine aussi.
    let image = dit(None, None, Some(&[1]));
    assert_eq!(faute_de(&image, json!([{ "text": "a", "start": 1 }])), None);
    let ajouts = json!([{ "text": "a" }, { "text": "b" }]);
    assert_eq!(faute(&voulue, ajouts.as_array().unwrap(), |_| true, |_| true), None);
}

#[test]
fn ce_qui_n_est_pas_dit_n_est_pas_tenu() {
    let ajouts = json!([{ "take": 2 }]);
    assert_eq!(faute_de(&Dit::default(), ajouts), None);
    assert_eq!(longueurs_voulues(&Dit::default(), &[7.0, 1.0], 0.0), None);
}

#[test]
fn les_longueurs_tenues() {
    let tenues =
        |secondes, longueurs: &[f64], posees| longueurs_voulues(&dit(Some(secondes), None, None), longueurs, posees);
    assert_eq!(tenues(20.0, &[7.0, 1.0, 7.0], 0.0), Some(vec![9.3, 1.3, 9.4]));
    // Dix pour cent d'écart restent.
    assert_eq!(tenues(20.0, &[8.0, 6.0, 4.0], 0.0), None);
    // Une prise posée garde sa longueur ; les autres se partagent le reste.
    assert_eq!(tenues(20.0, &[5.0, 5.0], 4.0), Some(vec![8.0, 8.0]));
}
