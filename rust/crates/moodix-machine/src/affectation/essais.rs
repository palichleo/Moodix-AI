//! Repris de tests/gpu-devices.mjs (le compte ; le lancement des moteurs avec lui vient à l'étape 4).

use serde_json::json;

use super::*;
use crate::cartes::{CarteLue, cartes_nommees};

const MIO: f64 = 1024.0 * 1024.0;
const RTX3090: &str = "GPU-3090aaaa-0000-0000-0000-000000000000";
const RTX4070: &str = "GPU-4070bbbb-0000-0000-0000-000000000000";

fn lues(liste: &[(&str, f64)]) -> Vec<CarteLue> {
    liste
        .iter()
        .map(|(id, memoire)| CarteLue {
            id: (*id).into(),
            name: "Carte".into(),
            memory: memoire * MIO,
            compute_cap: Some(8.6),
        })
        .collect()
}

fn une() -> Vec<Carte> {
    cartes_nommees(&lues(&[(RTX4070, 12282.0)]))
}
fn deux() -> Vec<Carte> {
    cartes_nommees(&lues(&[(RTX3090, 24576.0), (RTX4070, 12282.0)]))
}

fn s(liste: &[&str]) -> Vec<String> {
    liste.iter().map(|id| (*id).to_string()).collect()
}

fn v(liste: &[(&str, &str)]) -> Vec<(String, String)> {
    liste
        .iter()
        .map(|(a, b)| ((*a).to_string(), (*b).to_string()))
        .collect()
}

#[test]
fn une_carte_est_donnee_par_son_uuid_ou_sa_place_jamais_quand_cela_ne_change_rien() {
    let cartes = deux();
    assert_eq!(
        environnement_cuda(&s(&[RTX4070]), &cartes, false),
        v(&[("CUDA_VISIBLE_DEVICES", RTX4070)])
    );
    assert!(environnement_cuda(&s(&[RTX3090, RTX4070]), &cartes, false).is_empty());
    assert!(environnement_cuda(&s(&[RTX4070]), &une(), false).is_empty());
    assert!(environnement_cuda(&s(&["cpu"]), &cartes, false).is_empty());
    assert!(environnement_cuda(&[], &cartes, false).is_empty());
    assert!(environnement_cuda(&s(&[RTX4070]), &cartes, true).is_empty());
    let anciennes = cartes_nommees(&lues(&[("pci:00000000:01:00.0", 1.0), ("pci:00000000:02:00.0", 1.0)]));
    assert_eq!(
        environnement_cuda(&s(&["pci:00000000:02:00.0"]), &anciennes, false),
        v(&[("CUDA_DEVICE_ORDER", "PCI_BUS_ID"), ("CUDA_VISIBLE_DEVICES", "1")])
    );
    assert_eq!(
        [id_smi(RTX4070), id_smi("pci:00000000:02:00.0"), id_smi("index:1")],
        [RTX4070, "00000000:02:00.0", "1"]
    );
    assert_eq!(
        build_cuda("F:\\data\\engines\\llama.cpp\\b13010-cuda-13.4\\llama-server.exe", None),
        Some(true)
    );
    assert_eq!(
        build_cuda("/data/engines/llama.cpp/b13010-vulkan/bin/llama-server", None),
        Some(false)
    );
    assert_eq!(
        build_cuda("F:\\data\\engines\\dictation\\b13010-cpu\\llama-server.exe", None),
        Some(false)
    );
    assert_eq!(
        build_cuda(
            "C:\\Ollama\\llama-server.exe",
            Some("C:\\Ollama\\cuda_v12\\ggml-cuda.dll")
        ),
        Some(true)
    );
    assert_eq!(build_cuda("C:\\llama\\llama-server.exe", None), None);
    assert!(a_part(&s(&[RTX4070]), &s(&[RTX3090])));
    assert!(!a_part(&s(&[RTX4070, RTX3090]), &s(&[RTX3090])));
    assert!(!a_part(&[], &s(&[RTX3090])));
    assert!(!a_part(&s(&[RTX4070]), &s(&[""])));
    assert!(!a_part(&s(&["cpu"]), &s(&[RTX3090])));
}

fn plan_de(
    cartes: Vec<Carte>,
    propre: bool,
    choix: Value,
    llm: Llm,
    dictee: &str,
    table: Option<Value>,
) -> (Planificateur, Plan) {
    let planificateur = Planificateur::new(cartes, propre);
    let table = move || table.clone();
    let plan = planificateur.plan(&Entrees {
        choix: &choix,
        llm,
        dictee: dictee.into(),
        dictee_libre: None,
        table_generation: &table,
    });
    (planificateur, plan)
}

#[test]
fn une_carte_les_preferences_par_defaut_aucun_moteur_ne_recoit_rien() {
    for (choix, llm, dictee) in [
        (json!(null), Llm::default(), "cpu"),
        (
            json!(null),
            Llm {
                couches_gpu: 0.0,
                ..Llm::default()
            },
            "cpu",
        ),
        (json!(null), Llm::default(), "gpu"),
        (json!({ "generation": RTX4070, "llm": RTX4070 }), Llm::default(), "cpu"),
    ] {
        let (planificateur, plan) = plan_de(une(), false, choix, llm, dictee, None);
        assert_eq!(planificateur.generation(&plan, None), (Vec::new(), None));
        let llm = planificateur.peripheriques(&plan, Ligne::Llm);
        assert!(llm.is_none_or(|llm| llm.env.is_empty() && llm.card.is_none() && !llm.several && !llm.cpu));
        assert_eq!(planificateur.place_dictee(&plan), None);
    }
    let (planificateur, plan) = plan_de(Vec::new(), false, json!(null), Llm::default(), "cpu", None);
    assert_eq!(planificateur.peripheriques(&plan, Ligne::Llm), None);
    assert_eq!(planificateur.peripheriques(&plan, Ligne::Dictation), None);
}

#[test]
fn deux_cartes_la_generation_sur_la_plus_grande_le_llm_sur_l_autre() {
    let (planificateur, plan) = plan_de(deux(), false, json!(null), Llm::default(), "cpu", None);
    assert_eq!(
        planificateur.generation(&plan, None),
        (v(&[("CUDA_VISIBLE_DEVICES", RTX3090)]), Some(RTX3090.to_string()))
    );
    assert_eq!(
        serde_json::to_value(planificateur.peripheriques(&plan, Ligne::Llm)).unwrap(),
        json!({ "cpu": false, "cards": [RTX4070], "env": { "CUDA_VISIBLE_DEVICES": RTX4070 }, "card": RTX4070, "several": false })
    );
    let (p, plan) = plan_de(deux(), false, json!({ "llm": "all" }), Llm::default(), "cpu", None);
    assert_eq!(
        serde_json::to_value(p.peripheriques(&plan, Ligne::Llm)).unwrap(),
        json!({ "cpu": false, "cards": [RTX3090, RTX4070], "env": {}, "card": null, "several": true })
    );
    let (p, plan) = plan_de(deux(), false, json!({ "llm": "cpu" }), Llm::default(), "cpu", None);
    assert!(p.peripheriques(&plan, Ligne::Llm).unwrap().cpu);
    let (p, plan) = plan_de(une(), false, json!({ "llm": "cpu" }), Llm::default(), "cpu", None);
    assert!(p.peripheriques(&plan, Ligne::Llm).unwrap().cpu);
    let (p, plan) = plan_de(deux(), false, json!(null), Llm::default(), "gpu", None);
    assert_eq!(p.place_dictee(&plan), None);
    assert_eq!(
        p.peripheriques(&plan, Ligne::Dictation).unwrap().env,
        v(&[("CUDA_VISIBLE_DEVICES", RTX4070)])
    );
    let (p, plan) = plan_de(
        deux(),
        false,
        json!({ "dictation": RTX3090 }),
        Llm::default(),
        "cpu",
        None,
    );
    assert_eq!(p.place_dictee(&plan), Some("gpu"));
    let (p, plan) = plan_de(
        deux(),
        false,
        json!({ "dictation": "cpu" }),
        Llm::default(),
        "gpu",
        None,
    );
    assert_eq!(p.place_dictee(&plan), Some("cpu"));
    let (p, plan) = plan_de(
        deux(),
        false,
        json!({ "dictation": "GPU-gone" }),
        Llm::default(),
        "cpu",
        None,
    );
    assert_eq!(p.place_dictee(&plan), None);
    let (propre, plan) = plan_de(deux(), true, json!(null), Llm::default(), "cpu", None);
    assert_eq!(propre.generation(&plan, None), (Vec::new(), None));
    let llm = propre.peripheriques(&plan, Ligne::Llm).unwrap();
    assert_eq!((llm.env, llm.card), (Vec::new(), None));
    let nuage = json!({ "usages": [{ "id": "image", "default": { "id": "seedance" } }], "models": [{ "id": "seedance", "where": "cloud" }] });
    let (p, plan) = plan_de(deux(), false, json!(null), Llm::default(), "cpu", Some(nuage));
    assert_eq!(p.peripheriques(&plan, Ligne::Llm).unwrap().cards, [RTX3090, RTX4070]);
    assert_eq!(p.generation(&plan, None).1.as_deref(), Some(RTX3090));
    // Une carte : la table n'est jamais demandée.
    let demandee = std::cell::Cell::new(0);
    let table = || {
        demandee.set(demandee.get() + 1);
        None
    };
    let planificateur = Planificateur::new(une(), false);
    planificateur.plan(&Entrees {
        choix: &json!(null),
        llm: Llm::default(),
        dictee: "cpu".into(),
        dictee_libre: None,
        table_generation: &table,
    });
    assert_eq!(demandee.get(), 0);
}
