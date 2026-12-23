//! Repris de tests/graphics-cards.mjs (ce que le serveur compte ; le dessin du bloc reste à la page).

use serde_json::json;

use super::*;

const MIO: f64 = 1024.0 * 1024.0;

fn lue(id: &str, nom: &str, memoire: f64, capacite: Option<f64>) -> CarteLue {
    CarteLue {
        id: id.into(),
        name: nom.into(),
        memory: memoire * MIO,
        compute_cap: capacite,
    }
}

fn rtx3090() -> CarteLue {
    lue("GPU-3090", "RTX 3090", 24576.0, Some(8.6))
}
fn rtx4070() -> CarteLue {
    lue("GPU-4070", "RTX 4070 SUPER", 12282.0, Some(8.9))
}
fn rtx4090() -> CarteLue {
    lue("GPU-4090", "RTX 4090", 24564.0, Some(8.9))
}
fn gtx1080() -> CarteLue {
    lue("GPU-1080", "GTX 1080 Ti", 11264.0, Some(6.1))
}

/// Un modèle de `besoin` octets : il tient sur les groupes de cartes qui les ont ensemble (0 : personne ne le sait).
fn local(couches: f64, besoin: f64) -> Llm {
    let cartes = [rtx3090(), rtx4070(), rtx4090(), gtx1080()];
    let groupes = (1..1usize << cartes.len()).map(|masque| {
        let dedans = cartes
            .iter()
            .enumerate()
            .filter(move |(rang, _)| masque & (1 << rang) != 0);
        dedans.map(|(_, carte)| carte).collect::<Vec<_>>()
    });
    let tient = |groupe: &Vec<&CarteLue>| groupe.iter().map(|carte| carte.memory).sum::<f64>() >= besoin;
    Llm {
        place: "local".into(),
        couches_gpu: couches,
        suffisants: (besoin > 0.0).then(|| {
            groupes
                .filter(tient)
                .map(|groupe| groupe.iter().map(|carte| carte.id.clone()).collect())
                .collect()
        }),
    }
}

fn ailleurs(place: &str) -> Llm {
    Llm {
        place: place.into(),
        ..Llm::default()
    }
}

fn contexte(cartes: &[CarteLue], llm: Llm, dictee_sur_carte: bool) -> Contexte {
    Contexte {
        cartes: cartes_nommees(cartes),
        llm,
        dictee: Dictee {
            place: if dictee_sur_carte { "gpu" } else { "cpu" }.into(),
            carte_disponible: Some(true),
            libre: None,
        },
        generation_ailleurs: false,
    }
}

fn p(generation: &[&str], llm: &[&str], dictee: &[&str]) -> Placement {
    let v = |liste: &[&str]| liste.iter().map(|s| (*s).to_string()).collect();
    Placement {
        generation: v(generation),
        llm: v(llm),
        dictation: v(dictee),
    }
}

const GIB: f64 = 1024.0 * MIO;

#[test]
fn la_dictee_en_automatique_va_ou_il_y_a_la_place() {
    let mut contexte = contexte(&[rtx3090(), rtx4070()], Llm::default(), false);
    contexte.dictee.place = "auto".into();
    assert_eq!(automatique(&contexte).dictation, [PROCESSEUR]);
    contexte.dictee.libre = Some("GPU-4070".into());
    assert_eq!(automatique(&contexte).dictation, ["GPU-4070"]);
    // Une carte partie depuis.
    contexte.dictee.libre = Some("GPU-4090".into());
    assert_eq!(automatique(&contexte).dictation, [PROCESSEUR]);
}

#[test]
fn les_cartes_sont_nommees_court_et_les_pareilles_numerotees() {
    assert_eq!(nom_court("NVIDIA GeForce RTX 4070 SUPER"), "RTX 4070 SUPER");
    assert_eq!(nom_court("NVIDIA RTX A6000"), "RTX A6000");
    assert_eq!(taille_carte(12282.0 * MIO), "12 Go");
    assert_eq!(taille_carte(24576.0 * MIO), "24 Go");
    assert_eq!(taille_carte(0.0), "");
    let jumelles = cartes_nommees(&[
        lue("GPU-a", "NVIDIA GeForce RTX 3090", 24576.0, Some(8.6)),
        lue("GPU-b", "RTX 4070 SUPER", 12282.0, None),
        lue("GPU-c", "NVIDIA GeForce RTX 3090", 24576.0, Some(8.6)),
        lue("", "RTX 3060", 12288.0, None),
        lue("deux mots", "RTX 3060", 12288.0, None),
    ]);
    let vues: Vec<(String, String, String, Option<f64>)> = jumelles
        .into_iter()
        .map(|carte| (carte.id, carte.name, carte.size, carte.compute_cap))
        .collect();
    assert_eq!(
        vues,
        vec![
            ("GPU-a".into(), "RTX 3090 #1".into(), "24 Go".into(), Some(8.6)),
            ("GPU-b".into(), "RTX 4070 SUPER".into(), "12 Go".into(), None),
            ("GPU-c".into(), "RTX 3090 #2".into(), "24 Go".into(), Some(8.6)),
        ]
    );
    assert!(cartes_nommees(&[]).is_empty());
}

#[test]
fn les_choix_gardes() {
    assert_eq!(
        serde_json::to_value(choix(&Value::Null)).unwrap(),
        json!({ "generation": "auto", "llm": "auto", "dictation": "auto", "cards": {} })
    );
    assert_eq!(
        serde_json::to_value(choix(
            &json!({ "generation": "cpu", "llm": "all", "dictation": "<script>", "extra": 1, "cards": [] })
        ))
        .unwrap(),
        json!({ "generation": "cpu", "llm": "all", "dictation": "auto", "cards": {} })
    );
    assert_eq!(
        serde_json::to_value(choix(&json!({
            "generation": "GPU-3090", "llm": "GPU-9999",
            "cards": { "GPU-3090": { "name": " RTX 3090 ", "memory": 24576.0 * MIO }, "GPU-4070": { "name": "RTX 4070 SUPER", "memory": 1 } }
        })))
        .unwrap(),
        json!({
            "generation": "GPU-3090", "llm": "GPU-9999", "dictation": "auto",
            "cards": { "GPU-3090": { "name": "RTX 3090", "memory": 25769803776u64 }, "GPU-9999": { "name": "Carte graphique", "memory": 0 } }
        })
    );
    assert_eq!(choix(&json!("n’importe quoi")), Choix::default());
}

#[test]
fn automatique_deux_cartes_et_un_llm_local() {
    let deux = [rtx3090(), rtx4070()];
    assert_eq!(
        automatique(&contexte(&deux, Llm::default(), false)),
        p(&["GPU-3090"], &["GPU-4070"], &["cpu"])
    );
    assert_eq!(
        automatique(&contexte(&[rtx4070(), rtx3090()], Llm::default(), false)).generation,
        ["GPU-3090"]
    );
    assert_eq!(
        automatique(&contexte(&deux, local(999.0, 18.0 * GIB), false)).llm,
        ["GPU-3090"]
    );
    assert_eq!(
        automatique(&contexte(&deux, local(999.0, 30.0 * GIB), false)).llm,
        ["GPU-3090", "GPU-4070"]
    );
    assert_eq!(
        automatique(&contexte(&deux, local(0.0, 0.0), false)),
        p(&["GPU-3090"], &["cpu"], &["cpu"])
    );
}

/// Le moins de cartes qui suffisent : pas les trois quand deux tiennent le modèle, et pas celle des créations quand les
/// autres y arrivent sans elle.
#[test]
fn automatique_trois_cartes_le_moins_qui_suffisent() {
    let trois = [rtx4090(), rtx4070(), gtx1080()];
    let llm = |besoin: f64| automatique(&contexte(&trois, local(999.0, besoin * GIB), false)).llm;
    assert_eq!(llm(9.0), ["GPU-1080"]);
    assert_eq!(llm(11.5), ["GPU-4070"]);
    assert_eq!(llm(20.0), ["GPU-4070", "GPU-1080"]);
    assert_eq!(llm(23.5), ["GPU-4090"]);
    assert_eq!(llm(34.0), ["GPU-4090", "GPU-1080"]);
    assert_eq!(llm(40.0), ["GPU-4090", "GPU-4070", "GPU-1080"]);
    assert_eq!(llm(90.0), ["GPU-4090", "GPU-4070", "GPU-1080"]);
}

#[test]
fn automatique_un_llm_ailleurs_une_carte_une_ancienne_aucune_et_la_dictee() {
    let deux = [rtx3090(), rtx4070()];
    for place in ["cloud", "address"] {
        assert_eq!(
            automatique(&contexte(&deux, ailleurs(place), false)),
            p(&["GPU-3090"], &[], &["cpu"])
        );
    }
    assert_eq!(
        automatique(&contexte(&[rtx4070()], Llm::default(), false)),
        p(&["GPU-4070"], &["GPU-4070"], &["cpu"])
    );
    assert_eq!(
        automatique(&contexte(&[rtx4070(), gtx1080()], Llm::default(), false)),
        p(&["GPU-4070"], &["GPU-1080"], &["cpu"])
    );
    assert_eq!(
        automatique(&contexte(&[], Llm::default(), false)),
        p(&["cpu"], &["cpu"], &["cpu"])
    );
    assert_eq!(
        automatique(&contexte(&deux, Llm::default(), true)).dictation,
        ["GPU-4070"]
    );
    assert_eq!(
        automatique(&contexte(&deux, local(999.0, 18.0 * GIB), true)).dictation,
        ["GPU-3090"]
    );
    assert_eq!(
        automatique(&contexte(&[rtx4090(), rtx3090(), rtx4070()], ailleurs("cloud"), true)).dictation,
        ["GPU-4070"]
    );
    assert_eq!(
        automatique(&contexte(&deux, local(0.0, 0.0), true)).dictation,
        ["GPU-4070"]
    );
    assert_eq!(
        automatique(&contexte(&deux, local(999.0, 30.0 * GIB), true)).dictation,
        ["GPU-4070"]
    );
    assert_eq!(
        automatique(&contexte(&[rtx4070()], Llm::default(), true)).dictation,
        ["GPU-4070"]
    );
    let mut sans_llama = contexte(&[rtx3090()], Llm::default(), true);
    sans_llama.dictee.carte_disponible = Some(false);
    assert_eq!(automatique(&sans_llama).dictation, ["cpu"]);
}

#[test]
fn la_generation_ailleurs_par_defaut() {
    let table = |defauts: &[(&str, &str)], pret: bool| {
        json!({
            "usages": defauts.iter().map(|(id, modele)| json!({ "id": id, "default": { "id": modele } })).collect::<Vec<_>>(),
            "models": [{ "id": "krea2", "where": "local", "ready": pret }, { "id": "seedance", "where": "cloud", "ready": true }]
        })
    };
    assert_eq!(place_generation(None), "local");
    assert_eq!(
        place_generation(Some(&table(&[("image", "krea2"), ("video", "seedance")], true))),
        "local"
    );
    assert_eq!(
        place_generation(Some(&table(&[("image", "seedance"), ("video", "seedance")], true))),
        "cloud"
    );
    assert_eq!(
        place_generation(Some(&table(&[("image", "krea2"), ("video", "seedance")], false))),
        "cloud"
    );
    let nuage = |llm: Llm, cartes: &[CarteLue]| Contexte {
        generation_ailleurs: true,
        ..contexte(cartes, llm, false)
    };
    let deux = [rtx3090(), rtx4070()];
    assert_eq!(
        automatique(&nuage(Llm::default(), &deux)),
        p(&[], &["GPU-3090", "GPU-4070"], &["cpu"])
    );
    assert_eq!(
        automatique(&nuage(local(999.0, 30.0 * GIB), &deux)).llm,
        ["GPU-3090", "GPU-4070"]
    );
    assert_eq!(automatique(&nuage(local(999.0, 8.0 * GIB), &deux)).llm, ["GPU-3090"]);
    assert_eq!(
        automatique(&nuage(local(999.0, 20.0 * GIB), &[rtx4070(), rtx3090(), rtx4090()])).llm,
        ["GPU-3090"]
    );
}

#[test]
fn ou_tourne_chaque_moteur() {
    let deux = contexte(&[rtx3090(), rtx4070()], Llm::default(), false);
    let c = |valeur: Value| choix(&valeur);
    assert_eq!(
        placement(&deux, &Choix::default()),
        p(&["GPU-3090"], &["GPU-4070"], &["cpu"])
    );
    assert_eq!(
        placement(&deux, &c(json!({ "llm": "all", "dictation": "GPU-3090" }))),
        p(&["GPU-3090"], &["GPU-3090", "GPU-4070"], &["GPU-3090"])
    );
    assert_eq!(placement(&deux, &c(json!({ "llm": "GPU-3090" }))).llm, ["GPU-3090"]);
    assert_eq!(
        placement(&deux, &c(json!({ "llm": "cpu", "dictation": "cpu" }))).llm,
        ["cpu"]
    );
    assert_eq!(
        placement(&deux, &c(json!({ "generation": "GPU-4070" }))).generation,
        ["GPU-4070"]
    );
    assert_eq!(
        placement(&deux, &c(json!({ "generation": "all" }))).generation,
        ["GPU-3090"]
    );
    assert_eq!(
        placement(&deux, &c(json!({ "generation": "GPU-9999", "llm": "GPU-9999" }))).llm,
        ["GPU-4070"]
    );
    assert_eq!(
        placement(
            &contexte(&[rtx4070(), gtx1080()], Llm::default(), false),
            &c(json!({ "generation": "GPU-1080" }))
        )
        .generation,
        ["GPU-4070"]
    );
    assert!(
        placement(
            &contexte(&[rtx3090(), rtx4070()], ailleurs("cloud"), false),
            &Choix::default()
        )
        .llm
        .is_empty()
    );
    let nuage = Contexte {
        generation_ailleurs: true,
        ..deux.clone()
    };
    assert_eq!(placement(&nuage, &Choix::default()).generation, ["GPU-3090"]);
    assert_eq!(
        placement(&contexte(&[rtx4070()], Llm::default(), false), &Choix::default()),
        p(&["GPU-4070"], &["GPU-4070"], &["cpu"])
    );
    assert_eq!(
        placement(&contexte(&[], Llm::default(), false), &Choix::default()),
        p(&["cpu"], &["cpu"], &["cpu"])
    );
}

/// Une ligne en Automatique suit ce que les lignes d'avant prennent vraiment, choisies à la main ou non (repris de
/// tests/graphics-cards.mjs).
#[test]
fn l_automatique_suit_les_choix_faits_a_la_main() {
    let deux = contexte(&[rtx3090(), rtx4070()], Llm::default(), true);
    let c = |valeur: Value| choix(&valeur);
    // Toutes les lignes en Automatique : ce que `automatique` prend, au même octet.
    assert_eq!(placement(&deux, &Choix::default()), automatique(&deux));
    // La génération mise sur la 4070 : le LLM en Automatique prend l'autre carte, la dictée le suit.
    assert_eq!(
        placement(&deux, &c(json!({ "generation": "GPU-4070" }))),
        p(&["GPU-4070"], &["GPU-3090"], &["GPU-3090"])
    );
    // Le LLM mis sur la 3090, la génération sur la 4070 : la dictée suit le LLM où il est vraiment.
    assert_eq!(
        placement(&deux, &c(json!({ "generation": "GPU-4070", "llm": "GPU-3090" }))),
        p(&["GPU-4070"], &["GPU-3090"], &["GPU-3090"])
    );
    // Le LLM mis à la main sur la carte que la génération prendrait : la génération passe d'abord, elle la garde.
    assert_eq!(
        placement(&deux, &c(json!({ "llm": "GPU-3090" }))),
        p(&["GPU-3090"], &["GPU-3090"], &["GPU-3090"])
    );
    // Le LLM au processeur : la dictée en Automatique prend la plus petite carte.
    assert_eq!(placement(&deux, &c(json!({ "llm": "cpu" }))).dictation, ["GPU-4070"]);
    // La génération ailleurs par défaut mais mise à la main sur une carte : le LLM prend l'autre.
    let nuage = Contexte {
        generation_ailleurs: true,
        ..deux.clone()
    };
    assert_eq!(
        placement(&nuage, &c(json!({ "generation": "GPU-3090" }))).llm,
        ["GPU-4070"]
    );
    assert_eq!(placement(&nuage, &Choix::default()).llm, ["GPU-3090", "GPU-4070"]);
    // Une carte choisie qui n'est plus là : la génération fait comme en Automatique, le LLM aussi.
    assert_eq!(
        placement(&deux, &c(json!({ "generation": "GPU-9999" }))),
        automatique(&deux)
    );
}
