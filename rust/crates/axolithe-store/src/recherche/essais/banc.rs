//! Le banc du 25/12 (`banc-chercher.mjs`, `banc-indice.mjs`) refait sans modèle : 80 fausses conversations, 50 demandes, et les
//! mots qu'un petit modèle a demandés pour chacune. Les comptes sont ceux que ce banc a donnés.

use serde_json::Value;

use super::super::{mots::mots, passages, proches};
use super::{Lieu, corpus, messages};

fn rempli() -> (Lieu, Value) {
    let (lieu, corpus) = (Lieu::new(), corpus());
    for une in corpus["conversations"].as_array().unwrap() {
        lieu.ecrire(une["id"].as_str().unwrap(), &messages(une));
    }
    (lieu, corpus)
}

/// Combien de demandes de `genre` sont suivies de la bonne conversation, `trouver` rendant celles qui sont proposées.
fn justes(corpus: &Value, genre: &str, trouver: impl Fn(&Value) -> Vec<String>) -> usize {
    let demandes = corpus["demandes"].as_array().unwrap().iter();
    demandes
        .filter(|demande| demande["genre"] == genre)
        .filter(|demande| trouver(demande).iter().any(|id| demande["attendu"] == id.as_str()))
        .count()
}

#[test]
fn la_recherche_trouve_aussi_souvent_que_le_banc() {
    let (lieu, corpus) = rempli();
    let connexion = lieu.base.tenir();
    let du_modele: Value = serde_json::from_str(include_str!("../../../essais/mots-du-modele.json")).unwrap();
    let chercher = |texte: &str| -> Vec<String> {
        let trouves = passages::chercher(&connexion, &mots(texte), "", 5).unwrap();
        trouves.into_iter().map(|passage| passage.fiche.id).collect()
    };
    let avec_la_phrase = |demande: &Value| chercher(demande["texte"].as_str().unwrap());
    let avec_ses_mots =
        |demande: &Value| chercher(du_modele[demande["id"].as_str().unwrap()].as_str().unwrap_or_default());
    let comptes = ["proche", "lointaine"].map(|genre| {
        (
            justes(&corpus, genre, avec_la_phrase),
            justes(&corpus, genre, avec_ses_mots),
        )
    });
    assert_eq!(comptes, [(20, 20), (2, 9)]);
}

#[test]
fn l_indice_trouve_les_proches_et_se_tait_quand_rien_n_y_ressemble() {
    let (lieu, corpus) = rempli();
    let connexion = lieu.base.tenir();
    let indice = |demande: &Value| -> Vec<String> {
        let dites = proches(&connexion, demande["texte"].as_str().unwrap(), "").unwrap();
        assert!(dites.len() <= 3);
        dites.into_iter().map(|une| une.conversation).collect()
    };
    let comptes = ["proche", "lointaine"].map(|genre| justes(&corpus, genre, indice));
    // La règle réglée sur ces conversations en trouvait [19, 1] ; celle-ci n'a rien appris d'elles.
    assert_eq!(comptes, [17, 2]);
    for absente in corpus["demandes"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|q| q["genre"] == "absente")
    {
        assert!(indice(absente).is_empty(), "{absente}");
    }
}
