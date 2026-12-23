use super::*;
use crate::affectation::{Entrees, Planificateur};
use crate::cartes::{CarteLue, Llm, cartes_nommees};
use serde_json::{Value, json};

const GRANDE: &str = "GPU-24aaaaaa-0000-0000-0000-000000000000";
const PETITE: &str = "GPU-12bbbbbb-0000-0000-0000-000000000000";
const TROISIEME: &str = "GPU-16cccccc-0000-0000-0000-000000000000";

fn plan_de(cartes: &[(&str, f64, f64)], choix: &Value) -> Plan {
    let lues: Vec<CarteLue> = cartes
        .iter()
        .map(|(id, go, capacite)| CarteLue {
            id: (*id).into(),
            name: "Carte".into(),
            memory: go * GIO,
            compute_cap: Some(*capacite),
        })
        .collect();
    Planificateur::new(cartes_nommees(&lues), false).plan(&Entrees {
        choix,
        llm: Llm::default(),
        dictee: "cpu".into(),
        dictee_libre: None,
        table_generation: &|| None,
    })
}

fn deux(choix: &Value) -> Plan {
    plan_de(&[(GRANDE, 24.0, 8.6), (PETITE, 12.0, 8.9)], choix)
}

fn chat(cartes: &[&str], ailleurs: Ailleurs) -> ChatOuvert {
    ChatOuvert {
        cartes: cartes.iter().map(|id| (*id).to_string()).collect(),
        ailleurs,
    }
}

fn image(go: f64) -> Besoin {
    Besoin {
        legere: true,
        octets: go * GIO,
    }
}

/// La carte prise et si le chat reste, chaque carte ayant toute sa mémoire libre, et `vive` Go de mémoire vive sur 32.
fn prise(plan: &Plan, besoin: Besoin, chat: Option<&ChatOuvert>, vive: f64) -> (String, bool) {
    let choisie = choisir(
        plan,
        besoin,
        &Moment {
            chat,
            libre: &|carte: &Carte| carte.memory,
            vive: (32.0 * GIO, vive * GIO),
        },
    )
    .unwrap();
    (choisie.carte, choisie.chat_reste)
}

#[test]
fn une_carte_seule_n_a_rien_a_choisir() {
    let plan = plan_de(&[(PETITE, 12.0, 8.9)], &Value::Null);
    let ouvert = chat(&[PETITE], Ailleurs::Rien);
    let moment = Moment {
        chat: Some(&ouvert),
        libre: &|carte: &Carte| carte.memory,
        vive: (32.0 * GIO, 20.0 * GIO),
    };
    assert_eq!(choisir(&plan, image(5.0), &moment), None);
}

#[test]
fn une_image_se_fait_a_cote_du_chat_ouvert_sur_la_grande_carte() {
    let plan = deux(&Value::Null);
    let grande = |reste| (GRANDE.to_string(), reste);
    let petite = (PETITE.to_string(), true);
    let entier = chat(&[GRANDE], Ailleurs::Rien);
    assert_eq!(prise(&plan, image(12.6), Some(&entier), 20.0), petite);
    // Sans chat ouvert : la plus grande, comme avant.
    assert_eq!(prise(&plan, image(12.6), None, 20.0), grande(false));
    // Le chat sur la petite : la plus grande est déjà à côté de lui.
    let ailleurs = chat(&[PETITE], Ailleurs::Rien);
    assert_eq!(prise(&plan, image(12.6), Some(&ailleurs), 20.0), grande(true));
    // Il a besoin des deux cartes : il en sort, comme avant.
    let deux_cartes = chat(&[GRANDE, PETITE], Ailleurs::Reserve);
    assert_eq!(prise(&plan, image(12.6), Some(&deux_cartes), 20.0), grande(false));
    // Une vidéo ou un objet : la plus grande.
    let video = Besoin {
        legere: false,
        ..image(20.0)
    };
    assert_eq!(prise(&plan, video, Some(&entier), 20.0), grande(false));
    assert_eq!(prise(&plan, video, Some(&ailleurs), 20.0), grande(true));
}

#[test]
fn la_carte_choisie_a_la_main_est_toujours_prise() {
    let entier = chat(&[GRANDE], Ailleurs::Rien);
    let plan = deux(&json!({ "generation": GRANDE }));
    assert_eq!(
        prise(&plan, image(5.0), Some(&entier), 20.0),
        (GRANDE.to_string(), false)
    );
    let plan = deux(&json!({ "generation": PETITE }));
    let video = Besoin {
        legere: false,
        ..image(20.0)
    };
    assert_eq!(prise(&plan, video, Some(&entier), 20.0), (PETITE.to_string(), true));
}

#[test]
fn un_modele_trop_gros_pour_la_carte_libre_va_sur_la_plus_grande() {
    let entier = chat(&[GRANDE], Ailleurs::Rien);
    let plan = plan_de(&[(GRANDE, 24.0, 8.6), (PETITE, 6.0, 8.9)], &Value::Null);
    // 6 Go, dont 2,5 pour le modèle : assez pour un tiers de 5 Go, pas de 12,6.
    assert_eq!(
        prise(&plan, image(5.0), Some(&entier), 20.0),
        (PETITE.to_string(), true)
    );
    assert_eq!(
        prise(&plan, image(12.6), Some(&entier), 20.0),
        (GRANDE.to_string(), false)
    );
    // Une carte d'avant Turing ne crée pas.
    let plan = plan_de(&[(GRANDE, 24.0, 8.6), (PETITE, 11.0, 6.1)], &Value::Null);
    assert_eq!(
        prise(&plan, image(5.0), Some(&entier), 20.0),
        (GRANDE.to_string(), false)
    );
    // Occupée par un jeu : elle n'a plus la place.
    let plan = deux(&Value::Null);
    let moment = Moment {
        chat: Some(&entier),
        libre: &|_: &Carte| 3.0 * GIO,
        vive: (32.0 * GIO, 20.0 * GIO),
    };
    assert_eq!(choisir(&plan, image(5.0), &moment).unwrap().carte, GRANDE);
}

#[test]
fn un_chat_en_partie_en_memoire_vive_reste_quand_elle_suffit_aux_deux() {
    let plan = deux(&Value::Null);
    let en_partie = chat(&[GRANDE], Ailleurs::Reserve);
    // 12,6 Go de modèle, 8,5 sur la petite carte : 4,1 en mémoire vive, et 4 pour les autres programmes.
    assert_eq!(
        prise(&plan, image(12.6), Some(&en_partie), 9.0),
        (PETITE.to_string(), true)
    );
    assert_eq!(
        prise(&plan, image(12.6), Some(&en_partie), 7.0),
        (GRANDE.to_string(), false)
    );
    // Une part relue dans son fichier : la création la chasserait.
    let partage = chat(&[GRANDE], Ailleurs::Partage);
    assert_eq!(
        prise(&plan, image(5.0), Some(&partage), 30.0),
        (GRANDE.to_string(), false)
    );
}

#[test]
fn entre_deux_cartes_libres_la_plus_grande() {
    let plan = plan_de(
        &[(PETITE, 12.0, 8.9), (GRANDE, 24.0, 8.6), (TROISIEME, 16.0, 8.9)],
        &Value::Null,
    );
    let entier = chat(&[GRANDE], Ailleurs::Rien);
    assert_eq!(
        prise(&plan, image(12.6), Some(&entier), 20.0),
        (TROISIEME.to_string(), true)
    );
}
