//! Certaines conversions annoncent une couche MTP (la tête qui devine les jetons suivants) sans en donner les poids.
//! llama.cpp les lit telles quelles depuis longtemps ; un moteur plus ancien les refuse, et les ouvre avec deux
//! valeurs remplacées au lancement (`--override-kv`). Le fichier n'est jamais réécrit, ni copié.

use serde_json::{Map, Value};

use super::Disposition;
use crate::moe;

/// Les couches MTP que ce modèle annonce (`<architecture>.nextn_predict_layers`).
fn annoncees(disposition: &Disposition) -> u64 {
    disposition
        .metadonnees
        .get(&format!("{}.nextn_predict_layers", disposition.architecture))
        .and_then(Value::as_u64)
        .unwrap_or(0)
}

/// Le modèle a une tête MTP, poids compris : la règle de llama.cpp, son tenseur `nextn.eh_proj`.
pub fn present(disposition: &Disposition) -> bool {
    annoncees(disposition) > 0
        && disposition
            .tenseurs
            .keys()
            .any(|nom| nom.ends_with(".nextn.eh_proj.weight"))
}

/// Un nombre, plus grand que zéro, que l'en-tête d'un modèle dit de lui.
pub(super) fn nombre(architecture: &str, metadonnees: &Map<String, Value>, cle: &str) -> Option<f64> {
    metadonnees
        .get(&format!("{architecture}.{cle}"))
        .and_then(Value::as_f64)
        .filter(|nombre| *nombre > 0.0)
}

/// Ce qu'une couche garde d'un jeton, en 16 bits : en octets.
pub(super) fn par_jeton(architecture: &str, metadonnees: &Map<String, Value>) -> f64 {
    let nombre = |cle: &str| nombre(architecture, metadonnees, cle);
    let largeur = nombre("embedding_length").unwrap_or(LARGEUR);
    let tetes = nombre("attention.head_count").unwrap_or(1.0);
    let gardees = nombre("attention.head_count_kv").unwrap_or(tetes);
    let cle = nombre("attention.key_length").unwrap_or(largeur / tetes);
    let valeur = nombre("attention.value_length").unwrap_or(cle);
    gardees * (cle + valeur) * 2.0
}

/// La largeur d'un modèle qui ne la dit pas.
const LARGEUR: f64 = 4096.0;

/// Ce que la tête MTP prend sur la carte en plus du modèle, en octets : ses poids, que llama.cpp laisse de côté sans
/// elle, sa propre mémoire de `contexte` jetons, gardée en 16 bits, et ses tampons de calcul.
pub fn octets(disposition: &Disposition, contexte: u32) -> f64 {
    let (architecture, metadonnees) = (&disposition.architecture, &disposition.metadonnees);
    let nombre = |cle: &str| nombre(architecture, metadonnees, cle);
    let sienne = |nom: &str| {
        let reste = nombre("block_count").unwrap_or(0.0) - annoncees(disposition) as f64;
        nom.strip_prefix("blk.")
            .and_then(|nom| nom.split('.').next()?.parse::<f64>().ok())
            .is_some_and(|rang| rang >= reste)
    };
    let poids: u64 = disposition
        .tenseurs
        .iter()
        .filter(|(nom, _)| sienne(nom))
        .map(|(_, octets)| *octets)
        .sum();
    let jetons = f64::from(contexte);
    let memoire = annoncees(disposition) as f64 * par_jeton(architecture, metadonnees) * jetons;
    poids as f64 + memoire + moe::tampons(nombre("embedding_length").unwrap_or(LARGEUR), jetons)
}

/// Les valeurs qui retirent la couche annoncée sans poids, pour un moteur qui refuse le fichier. Rien quand tout est
/// là, ou quand une liste compte aussi cette couche : llama.cpp ne sait pas remplacer une liste.
pub fn remplacement(disposition: &Disposition) -> Option<String> {
    let architecture = &disposition.architecture;
    let annoncees = annoncees(disposition);
    if annoncees == 0 || present(disposition) {
        return None;
    }
    let blocs = disposition
        .metadonnees
        .get(&format!("{architecture}.block_count"))?
        .as_u64()?;
    let reste = blocs.checked_sub(annoncees).filter(|reste| *reste > 0)?;
    // Ses poids sont là sous d'autres noms : rien à retirer.
    if disposition
        .tenseurs
        .keys()
        .any(|nom| nom.starts_with(&format!("blk.{reste}.")))
    {
        return None;
    }
    let sienne = format!("{architecture}.");
    let en_liste = disposition.metadonnees.iter().any(|(cle, valeur)| {
        cle.starts_with(&sienne) && valeur.as_array().is_some_and(|liste| liste.len() as u64 == blocs)
    });
    (!en_liste).then(|| format!("{architecture}.block_count=int:{reste},{architecture}.nextn_predict_layers=int:0"))
}

#[cfg(test)]
mod essais {
    use std::collections::BTreeMap;

    use serde_json::{Map, json};

    use super::*;

    fn modele(architecture: &str, metadonnees: &Value, tenseurs: &[&str]) -> Disposition {
        Disposition {
            architecture: architecture.into(),
            metadonnees: metadonnees.as_object().cloned().unwrap_or_else(Map::new),
            tenseurs: tenseurs
                .iter()
                .map(|nom| ((*nom).to_string(), 32))
                .collect::<BTreeMap<_, _>>(),
            taille: 0,
            fichiers: Vec::new(),
        }
    }

    #[test]
    fn une_couche_annoncee_sans_poids_se_retire_pour_toute_architecture() {
        for architecture in ["qwen35", "jamais_vue"] {
            let cle = |suite: &str| format!("{architecture}.{suite}");
            let en_tete = json!({ cle("block_count"): 4, cle("nextn_predict_layers"): 1 });
            let sans = modele(architecture, &en_tete, &["blk.2.attn_norm.weight"]);
            assert!(!present(&sans));
            assert_eq!(
                remplacement(&sans).unwrap(),
                format!("{architecture}.block_count=int:3,{architecture}.nextn_predict_layers=int:0")
            );
            let avec = modele(architecture, &en_tete, &["blk.3.nextn.eh_proj.weight"]);
            assert!(present(&avec));
            assert_eq!(remplacement(&avec), None);
        }
    }

    #[test]
    fn rien_a_remplacer_quand_une_liste_compte_la_couche_ou_que_ses_poids_sont_la() {
        let en_tete = json!({
            "qwen35.block_count": 4,
            "qwen35.nextn_predict_layers": 1,
            "qwen35.attention.recurrent_layers": [true, true, true, false],
        });
        assert_eq!(
            remplacement(&modele("qwen35", &en_tete, &["blk.2.attn_norm.weight"])),
            None
        );
        let en_tete = json!({ "qwen35.block_count": 4, "qwen35.nextn_predict_layers": 1 });
        assert_eq!(
            remplacement(&modele("qwen35", &en_tete, &["blk.3.attn_norm.weight"])),
            None
        );
        assert_eq!(
            remplacement(&modele("qwen35", &json!({ "qwen35.block_count": 4 }), &[])),
            None
        );
    }
}
