//! Repris de tests/model-files.mjs.

use std::fs;
use std::path::Path;

use serde_json::{Map, Value, json};

use super::*;

fn u32(valeur: u32) -> Vec<u8> {
    valeur.to_le_bytes().to_vec()
}
fn u64(valeur: u64) -> Vec<u8> {
    valeur.to_le_bytes().to_vec()
}
fn texte(valeur: &str) -> Vec<u8> {
    let mut octets = u64(valeur.len() as u64);
    octets.extend_from_slice(valeur.as_bytes());
    octets
}

/// Un safetensors : des tenseurs `(nom, type, forme, octets)`, des métadonnées, ou un en-tête écrit tel quel.
fn safetensors(tenseurs: &[(&str, &str, Value, Vec<u8>)], metadonnees: Option<Value>, entete: Option<&str>) -> Vec<u8> {
    let mut objet = Map::new();
    let mut donnees = Vec::new();
    for (nom, genre, forme, octets) in tenseurs {
        let debut = donnees.len();
        donnees.extend_from_slice(octets);
        objet.insert(
            (*nom).into(),
            json!({ "dtype": genre, "shape": forme, "data_offsets": [debut, donnees.len()] }),
        );
    }
    if let Some(metadonnees) = metadonnees {
        objet.insert("__metadata__".into(), metadonnees);
    }
    let json = entete.map_or_else(|| Value::Object(objet).to_string(), str::to_string);
    let mut fichier = u64(json.len() as u64);
    fichier.extend_from_slice(json.as_bytes());
    fichier.extend(donnees);
    fichier
}

fn note(valeur: &Value) -> Vec<u8> {
    match valeur {
        Value::String(texte) => texte.as_bytes().to_vec(),
        autre @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_)) => {
            autre.to_string().into_bytes()
        }
    }
}

/// Un en-tête GGUF : des paires `(clé, type, octets)`, des tenseurs `(nom, tailles, type)`.
fn gguf(version: u32, paires: &[(&str, u32, Vec<u8>)], tenseurs: &[(&str, Vec<u64>, u32)]) -> Vec<u8> {
    let mut octets = b"GGUF".to_vec();
    octets.extend(u32(version));
    octets.extend(u64(tenseurs.len() as u64));
    octets.extend(u64(paires.len() as u64));
    for (cle, genre, valeur) in paires {
        octets.extend(texte(cle));
        octets.extend(u32(*genre));
        octets.extend(valeur);
    }
    for (nom, tailles, genre) in tenseurs {
        octets.extend(texte(nom));
        octets.extend(u32(tailles.len() as u32));
        for taille in tailles {
            octets.extend(u64(*taille));
        }
        octets.extend(u32(*genre));
        octets.extend(u64(0));
    }
    octets
}

struct Dossier(tempfile::TempDir, std::cell::Cell<u32>);

impl Dossier {
    fn new() -> Self {
        Dossier(tempfile::tempdir().unwrap(), std::cell::Cell::new(0))
    }
    fn ecrire(&self, octets: &[u8]) -> std::path::PathBuf {
        let rang = self.1.get();
        self.1.set(rang + 1);
        let chemin = self.0.path().join(format!("fichier-{rang}.bin"));
        fs::write(&chemin, octets).unwrap();
        chemin
    }
    fn lire(&self, octets: &[u8]) -> Result<Value, Refus> {
        decrire(&self.ecrire(octets), false)
    }
    fn formes(&self, octets: &[u8]) -> Value {
        decrire(&self.ecrire(octets), true).unwrap()
    }
}

fn zeros(n: usize) -> Vec<u8> {
    vec![0; n]
}

#[test]
fn un_safetensors_dit_son_format_par_ce_que_sont_la_plupart_de_ses_octets() {
    let dossier = Dossier::new();
    let lu = dossier
        .lire(&safetensors(
            &[
                ("blocks.0.fc1.weight", "I8", json!([40, 25]), zeros(1000)),
                (
                    "blocks.0.fc1.comfy_quant",
                    "U8",
                    json!([61]),
                    note(&json!({ "format": "int8_tensorwise", "convrot": true, "convrot_groupsize": 256 })),
                ),
                ("blocks.0.fc1.weight_scale", "BF16", json!([40]), zeros(80)),
                ("blocks.0.norm.weight", "BF16", json!([10]), zeros(20)),
            ],
            Some(json!({ "format": "pt" })),
            None,
        ))
        .unwrap();
    assert_eq!(
        lu,
        json!({
            "container": "safetensors", "format": "INT8", "scheme": "int8_tensorwise", "rotated": true,
            "kinds": [["I8", 1000], ["BF16", 100]], "tensors": 4
        })
    );
    for (genre, format) in [
        ("F8_E4M3", "FP8"),
        ("F8_E5M2", "FP8"),
        ("BF16", "BF16"),
        ("F16", "FP16"),
        ("F32", "FP32"),
        ("I8", "INT8"),
        ("I64", "I64"),
    ] {
        let autre = if genre == "F32" { "BF16" } else { "F32" };
        let dit = dossier
            .lire(&safetensors(
                &[
                    ("layer.weight", genre, json!([4, 4]), zeros(64)),
                    ("layer.bias", autre, json!([4]), zeros(16)),
                ],
                None,
                None,
            ))
            .unwrap();
        assert_eq!(
            [&dit["format"], &dit["scheme"], &dit["rotated"], &dit["kinds"][0]],
            [&json!(format), &json!(""), &json!(false), &json!([genre, 64])],
            "{genre}"
        );
    }
    let melange = dossier
        .lire(&safetensors(
            &[
                ("a.weight", "BF16", json!([4]), zeros(100)),
                ("b.weight", "F8_E4M3", json!([4]), zeros(300)),
                ("c.weight", "BF16", json!([4]), zeros(150)),
            ],
            None,
            None,
        ))
        .unwrap();
    assert_eq!(melange["format"], "FP8");
    assert_eq!(melange["kinds"], json!([["F8_E4M3", 300], ["BF16", 250]]));
}

fn note_de(
    genre: &'static str,
    octets: usize,
    format: Value,
    nom: &str,
) -> Vec<(String, &'static str, Value, Vec<u8>)> {
    vec![
        (format!("{nom}.weight"), genre, json!([4, 4]), zeros(octets)),
        (format!("{nom}.comfy_quant"), "U8", json!([8]), note(&format)),
    ]
}

fn safetensors_de(tenseurs: Vec<(String, &str, Value, Vec<u8>)>) -> Vec<u8> {
    let tenseurs: Vec<(&str, &str, Value, Vec<u8>)> = tenseurs
        .iter()
        .map(|(nom, genre, forme, octets)| (nom.as_str(), *genre, forme.clone(), octets.clone()))
        .collect();
    safetensors(&tenseurs, None, None)
}

#[test]
fn la_note_des_poids_dit_comment_ils_sont_quantifies() {
    let dossier = Dossier::new();
    let mut tenseurs = note_de(
        "I8",
        300,
        json!({ "format": "int8_tensorwise", "convrot": true }),
        "head",
    );
    tenseurs.extend(note_de("I8", 900, json!({ "format": "asym_w4a8_int8" }), "blocks.0"));
    let quatre = dossier.lire(&safetensors_de(tenseurs)).unwrap();
    assert_eq!(
        [&quatre["format"], &quatre["scheme"], &quatre["rotated"]],
        [&json!("W4A8"), &json!("asym_w4a8_int8"), &json!(false)]
    );
    let mut tenseurs = note_de("U8", 400, json!({ "format": "nvfp4" }), "layers.0");
    tenseurs.extend(note_de("U8", 400, json!({ "format": "nvfp4" }), "layers.1"));
    tenseurs.extend(note_de("I8", 500, json!({ "format": "int8_tensorwise" }), "embed"));
    let nvfp4 = dossier.lire(&safetensors_de(tenseurs)).unwrap();
    assert_eq!(
        [&nvfp4["format"], &nvfp4["scheme"], &nvfp4["kinds"][0]],
        [&json!("NVFP4"), &json!("nvfp4"), &json!(["U8", 800])]
    );
    let fp8 = note_de(
        "F8_E4M3",
        64,
        json!({ "format": "float8_e4m3fn", "full_precision_matrix_mult": false }),
        "a",
    );
    assert_eq!(dossier.lire(&safetensors_de(fp8)).unwrap()["format"], "FP8");
    let inconnu = dossier
        .lire(&safetensors_de(note_de(
            "I8",
            64,
            json!({ "format": "int4_blockwise" }),
            "a",
        )))
        .unwrap();
    assert_eq!(
        [&inconnu["format"], &inconnu["scheme"]],
        [&json!("INT4_BLOCKWISE"), &json!("int4_blockwise")]
    );
    let long = dossier
        .lire(&safetensors_de(note_de(
            "I8",
            64,
            json!({ "format": "x".repeat(200) }),
            "a",
        )))
        .unwrap();
    assert_eq!(long["scheme"].as_str().unwrap().len(), 64);
    for ecrit in ["pas du JSON", "[1,2]", "{}", "{\"format\":8}", "\"int8_tensorwise\""] {
        let lu = dossier
            .lire(&safetensors_de(note_de("I8", 64, Value::String(ecrit.into()), "a")))
            .unwrap();
        assert_eq!([&lu["format"], &lu["scheme"]], [&json!("INT8"), &json!("")], "{ecrit}");
    }
    let mut trop_longue = note(&json!({ "format": "nvfp4" }));
    trop_longue.extend(vec![32; 70000]);
    let lu = dossier
        .lire(&safetensors(
            &[
                ("a.weight", "I8", json!([4]), zeros(64)),
                ("a.comfy_quant", "U8", json!([70000]), trop_longue),
            ],
            None,
            None,
        ))
        .unwrap();
    assert_eq!(lu["format"], "INT8");
    let seule = dossier
        .lire(&safetensors(
            &[
                ("a.weight", "I8", json!([4]), zeros(64)),
                ("b.comfy_quant", "U8", json!([8]), note(&json!({ "format": "nvfp4" }))),
            ],
            None,
            None,
        ))
        .unwrap();
    assert_eq!(
        [&seule["format"], &seule["kinds"]],
        [&json!("INT8"), &json!([["I8", 64]])]
    );
}

#[test]
fn un_fichier_qui_n_est_pas_un_modele_est_refuse_avec_ce_qui_ne_va_pas() {
    let dossier = Dossier::new();
    let prefixe = |longueur: u64, reste: &[u8]| {
        let mut octets = u64(longueur);
        octets.extend_from_slice(reste);
        octets
    };
    let refus = |octets: &[u8]| dossier.lire(octets).unwrap_err().0;
    assert_eq!(refus(&[]), "Invalid safetensors header size");
    assert_eq!(refus(&prefixe(1, b"{")), "Invalid safetensors header size");
    assert_eq!(
        refus(&prefixe(300 * 1024 * 1024, b"")),
        "Invalid safetensors header size"
    );
    assert_eq!(refus(&prefixe(50, b"{\"a\":1}")), "Incomplete safetensors header");
    assert_eq!(
        refus(&safetensors(&[], None, Some("{\"a\":"))),
        "Invalid safetensors header JSON"
    );
    assert_eq!(
        refus(&safetensors(&[], None, Some("[1,2]"))),
        "Invalid safetensors header"
    );
    assert_eq!(
        refus(&safetensors(&[], None, Some("null"))),
        "Invalid safetensors header"
    );
    assert_eq!(
        refus(&safetensors(&[], None, None)),
        "Safetensors header contains no tensors"
    );
    assert_eq!(
        refus(&safetensors(&[], Some(json!({ "a": "b" })), None)),
        "Safetensors header contains no tensors"
    );
    for tenseur in [
        json!(null),
        json!({ "dtype": "I8", "shape": [1] }),
        json!({ "dtype": 8, "shape": [1], "data_offsets": [0, 1] }),
        json!({ "dtype": "I8", "shape": 1, "data_offsets": [0, 1] }),
        json!({ "dtype": "I8", "shape": [1], "data_offsets": [4, 1] }),
    ] {
        let entete = json!({ "a.weight": tenseur }).to_string();
        assert_eq!(
            refus(&safetensors(&[], None, Some(&entete))),
            "Invalid safetensors header tensor: a.weight"
        );
    }
}

#[test]
fn un_gguf_dit_les_blocs_de_la_plupart_de_ses_octets_et_ceux_que_le_moteur_ne_deplie_pas() {
    let dossier = Dossier::new();
    let mut noms = u32(8);
    noms.extend(u64(2));
    noms.extend(texte("un"));
    noms.extend(texte("deux"));
    let mut listes = u32(9);
    listes.extend(u64(1));
    listes.extend(u32(4));
    listes.extend(u64(3));
    for valeur in [1, 2, 3] {
        listes.extend(u32(valeur));
    }
    let paires = vec![
        ("general.architecture", 8, texte("ltxv")),
        ("general.quantization_version", 4, u32(2)),
        ("general.alignment", 10, u64(32)),
        ("some.flag", 7, vec![1]),
        ("some.names", 9, noms),
        ("some.lists", 9, listes),
    ];
    let lu = dossier
        .lire(&gguf(
            3,
            &paires,
            &[
                ("blocks.0.weight", vec![32, 64], 8),
                ("blocks.0.bias", vec![10], 1),
                ("blocks.1.weight", vec![32, 2], 8),
            ],
        ))
        .unwrap();
    assert_eq!(
        lu,
        json!({
            "container": "gguf", "format": "GGUF Q8", "kinds": [["Q8_0", (64 + 2) * 34], ["F16", 20]],
            "tensors": 3, "unread": []
        })
    );
    // Ce que sa conversion écrira : une matrice en INT8 (son échelle et sa note à côté), un autre tenseur en blocs en 16
    // bits, le reste tel quel.
    let matrice = dossier.ecrire(&gguf(
        3,
        &[],
        &[
            ("m.weight", vec![512, 64], 8),
            ("etroite.weight", vec![32, 64], 8),
            ("m.bias", vec![10], 1),
        ],
    ));
    assert_eq!(
        octets_convertis(&matrice),
        Some((512 * 64 + 64 * 4 + 72) + 32 * 64 * 2 + 20)
    );
    assert_eq!(octets_convertis(&dossier.ecrire(b"autre chose")), None);
    let quatre = dossier
        .lire(&gguf(2, &[], &[("a", vec![300], 12), ("b", vec![16], 0)]))
        .unwrap();
    assert_eq!(
        [&quatre["format"], &quatre["kinds"], &quatre["unread"]],
        [&json!("GGUF Q4"), &json!([["Q4_K", 2 * 144], ["F32", 64]]), &json!([])]
    );
    for (genre, format) in [(14, "GGUF Q6"), (2, "GGUF Q4"), (30, "GGUF BF16")] {
        let taille = if genre == 14 { 512 } else { 64 };
        assert_eq!(
            dossier.lire(&gguf(3, &[], &[("a", vec![taille], genre)])).unwrap()["format"],
            format
        );
    }
    let trois = dossier
        .lire(&gguf(
            3,
            &[],
            &[("a", vec![4096], 11), ("b", vec![256], 10), ("c", vec![8], 99)],
        ))
        .unwrap();
    // Q2_K et Q3_K se lisent depuis le 22/12 : un « Q3_K_M » mêle Q3, Q4, Q5 et Q6.
    assert_eq!(
        [
            &trois["format"],
            &trois["kinds"][0],
            &trois["kinds"][1],
            &trois["unread"]
        ],
        [
            &json!("GGUF Q3"),
            &json!(["Q3_K", 16 * 110]),
            &json!(["Q2_K", 84]),
            &json!(["type 99"])
        ]
    );
    let quatre_xs = dossier.lire(&gguf(3, &[], &[("a", vec![4096], 23)])).unwrap();
    assert_eq!(quatre_xs["unread"], json!(["IQ4_XS"]));
    assert_eq!(dossier.lire(&gguf(3, &[], &[])).unwrap()["format"], "GGUF");
    let mut grande = u32(0);
    grande.extend(u64(5_000_000));
    grande.extend(zeros(5_000_000));
    let long = dossier
        .lire(&gguf(3, &[("big.list", 9, grande)], &[("a", vec![32], 8)]))
        .unwrap();
    assert_eq!([&long["format"], &long["tensors"]], [&json!("GGUF Q8"), &json!(1)]);
    let refus = |octets: &[u8]| dossier.lire(octets).unwrap_err().0;
    assert_eq!(refus(&gguf(1, &[], &[])), "Unsupported GGUF version 1");
    assert_eq!(refus(&gguf(3, &[], &[("a", vec![1; 9], 0)])), "Invalid GGUF tensor: a");
    assert_eq!(
        refus(&gguf(3, &[("a", 13, zeros(4))], &[])),
        "Unknown GGUF metadata type 13"
    );
    assert_eq!(
        refus(&gguf(3, &[], &[("a", vec![32], 8)])[..40]),
        "Incomplete GGUF header"
    );
    let mut texte_trop_long = b"GGUF".to_vec();
    texte_trop_long.extend(u32(3));
    texte_trop_long.extend(u64(1));
    texte_trop_long.extend(u64(0));
    texte_trop_long.extend(u64(1 << 30));
    texte_trop_long.extend(zeros(64));
    assert_eq!(refus(&texte_trop_long), "Invalid GGUF text length");
}

/// Les types de blocs sont ceux que le moteur nomme (runner/models/gguf.py) : ceux qu'il déplie, et les autres.
#[test]
fn les_types_des_blocs_sont_ceux_du_moteur() {
    let source = fs::read_to_string(racine().join("runner/models/gguf.py")).unwrap();
    let lus: Vec<(u32, String)> = source
        .lines()
        .filter_map(|ligne| {
            let ligne = ligne.trim_start();
            let (numero, reste) = ligne.split_once(": ('")?;
            let (nom, _) = reste.split_once('\'')?;
            ligne.ends_with("),").then_some((numero.parse().ok()?, nom.to_string()))
        })
        .collect();
    assert!(lus.len() >= 13);
    let mut attendus: Vec<(u32, String)> = GGUF_LUS.iter().map(|(n, nom)| (*n, (*nom).to_string())).collect();
    let mut lus_tries = lus.clone();
    attendus.sort();
    lus_tries.sort();
    assert_eq!(attendus, lus_tries);
    let non_lus: Vec<(u32, String)> = source
        .lines()
        .filter(|ligne| ligne.starts_with("UNREAD"))
        .flat_map(|ligne| {
            ligne
                .split(", ")
                .filter_map(|morceau| {
                    let morceau = morceau.trim_start_matches(|c: char| !c.is_ascii_digit());
                    let (numero, nom) = morceau.split_once(": '")?;
                    Some((numero.parse().ok()?, nom.split('\'').next()?.to_string()))
                })
                .collect::<Vec<_>>()
        })
        .collect();
    let mut attendus: Vec<(u32, String)> = GGUF_NON_LUS.iter().map(|(n, nom)| (*n, (*nom).to_string())).collect();
    let mut non_lus = non_lus;
    attendus.sort();
    non_lus.sort();
    assert_eq!(attendus, non_lus);
}

fn racine() -> std::path::PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..")
}

/// Les familles telles que lib/families.mjs les lit (runner/families/*.json, sans celles marquées `hidden`).
fn familles() -> Map<String, Value> {
    let dossier = racine().join("runner/families");
    let mut noms: Vec<String> = fs::read_dir(&dossier)
        .unwrap()
        .map(|entree| entree.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|nom| nom.ends_with(".json"))
        .collect();
    noms.sort();
    let mut familles = Map::new();
    for nom in noms {
        let manifeste: Value = serde_json::from_str(&fs::read_to_string(dossier.join(&nom)).unwrap()).unwrap();
        if manifeste.get("hidden").is_some_and(verite_js) {
            continue;
        }
        familles.insert(nom.trim_end_matches(".json").into(), manifeste);
    }
    familles
}

fn formes(paires: &[(&str, &[u64])]) -> Value {
    Value::Object(
        paires
            .iter()
            .map(|(nom, forme)| ((*nom).into(), json!(forme)))
            .collect(),
    )
}

fn avec(base: &Value, paires: &[(&str, &[u64])]) -> Value {
    let mut objet = base.as_object().unwrap().clone();
    for (nom, forme) in paires {
        objet.insert((*nom).into(), json!(forme));
    }
    Value::Object(objet)
}

fn sans(base: &Value, nom: &str) -> Value {
    let mut objet = base.as_object().unwrap().clone();
    objet.shift_remove(nom);
    Value::Object(objet)
}

fn prefixe(base: &Value, prefixe: &str) -> Value {
    Value::Object(
        base.as_object()
            .unwrap()
            .iter()
            .map(|(nom, forme)| (format!("{prefixe}{nom}"), forme.clone()))
            .collect(),
    )
}

#[test]
fn un_fichier_est_la_version_d_un_seul_modele_par_ce_qu_il_tient() {
    let familles = familles();
    let ltx = formes(&[
        ("adaln_single.linear.weight", &[36864, 4096]),
        ("audio_adaln_single.linear.weight", &[18432, 2048]),
        ("transformer_blocks.0.attn1.to_q.weight", &[4096, 4096]),
        ("transformer_blocks.47.attn1.to_q.weight", &[4096, 4096]),
        ("audio_patchify_proj.weight", &[2048, 128]),
        ("patchify_proj.weight", &[4096, 128]),
    ]);
    let minimax = formes(&[
        ("adaln_t_table", &[1025, 8]),
        ("blocks.0.attn.qkv_proj.weight", &[21504, 5376]),
        ("blocks.49.attn.qkv_proj.weight", &[21504, 5376]),
        ("audio_patch_proj.weight", &[5376, 32]),
        ("video_patch_proj.weight", &[5376, 96]),
    ]);
    let krea = formes(&[
        ("first.weight", &[6144, 64]),
        ("last.linear.weight", &[64, 6144]),
        ("blocks.0.attn.wq.weight", &[6144, 6144]),
    ]);
    let seedvr = formes(&[
        ("vid_in.proj.weight", &[3072, 132]),
        ("blocks.35.attn.proj_qkv.vid.weight", &[9216, 3072]),
    ]);
    let scail = formes(&[
        ("patch_embedding_pose.weight", &[5120, 20, 1, 2, 2]),
        ("patch_embedding_mask.weight", &[5120, 28, 1, 2, 2]),
    ]);
    let wan22 = formes(&[
        ("patch_embedding.weight", &[5120, 36, 1, 2, 2]),
        ("blocks.39.self_attn.q.weight", &[5120, 5120]),
    ]);
    let wan22_camera = avec(
        &wan22,
        &[
            ("control_adapter.conv.weight", &[5120, 1536, 2, 2]),
            ("control_adapter.residual_blocks.0.conv1.weight", &[5120, 5120, 3, 3]),
        ],
    );
    let qwen_edit = formes(&[
        ("img_in.weight", &[3072, 64]),
        ("txt_in.weight", &[3072, 3584]),
        ("transformer_blocks.59.attn.to_q.weight", &[3072, 3072]),
        ("__index_timestep_zero__", &[0]),
    ]);
    let quel = |formes: &Value| familles_de(&json!({ "shapes": formes }), &familles);
    let versionnees: Vec<&str> = familles
        .values()
        .filter(|manifeste| composant_des_versions(manifeste).is_some())
        .map(|manifeste| manifeste["family"].as_str().unwrap())
        .collect();
    assert_eq!(
        versionnees,
        [
            "krea2",
            "ltx25",
            "minimax_h3",
            "qwen_image_edit",
            "seedvr2",
            "wan22",
            "wan22_camera",
            "wan_scail2"
        ]
    );
    for manifeste in familles
        .values()
        .filter(|manifeste| composant_des_versions(manifeste).is_some())
    {
        let (role, spec) = composant_des_versions(manifeste).unwrap();
        let famille = manifeste["family"].as_str().unwrap();
        assert_eq!(role, "model", "{famille}");
        let jamais_essaye = famille.starts_with("wan22") || famille == "qwen_image_edit";
        let attendus: Vec<&str> = ["INT8", "FP8", "BF16", "FP16", "FP32"]
            .into_iter()
            .filter(|format| *format != "FP8" || !jamais_essaye)
            .collect();
        assert_eq!(spec["reads"], json!(attendus), "{famille}");
        assert_eq!(spec["folder"], "diffusion_models");
    }
    for nom in [
        "acestep15",
        "moss_sfx",
        "moss",
        "rife",
        "realesrgan_image",
        "realesrgan_video",
    ] {
        assert!(composant_des_versions(&familles[nom]).is_none(), "{nom}");
    }
    assert!(composant_des_versions(&Value::Null).is_none());
    for (famille, formes) in [
        ("ltx25", &ltx),
        ("minimax_h3", &minimax),
        ("krea2", &krea),
        ("seedvr2", &seedvr),
        ("wan_scail2", &scail),
        ("wan22", &wan22),
        ("wan22_camera", &wan22_camera),
        ("qwen_image_edit", &qwen_edit),
    ] {
        assert_eq!(quel(formes), [famille], "{famille}");
    }
    let rien: [&str; 0] = [];
    assert_eq!(quel(&avec(&wan22, &[("control_adapter.conv.bias", &[5120])])), rien);
    assert_eq!(
        quel(&avec(&wan22, &[("control_adapter.conv.weight", &[5120, 384, 2, 2])])),
        rien
    );
    assert_eq!(quel(&prefixe(&ltx, "model.diffusion_model.")), ["ltx25"]);
    assert_eq!(quel(&prefixe(&ltx, "diffusion_model.")), ["ltx25"]);
    assert_eq!(quel(&prefixe(&krea, "model.diffusion_model.")), ["krea2"]);
    assert_eq!(quel(&sans(&qwen_edit, "__index_timestep_zero__")), rien);
    assert_eq!(
        quel(&prefixe(&qwen_edit, "model.diffusion_model.")),
        ["qwen_image_edit"]
    );
    assert_eq!(
        quel(&avec(
            &qwen_edit,
            &[("transformer_blocks.60.attn.to_q.weight", &[3072, 3072])]
        )),
        rien
    );
    assert_eq!(
        quel(&formes(&[("transformer_blocks.0.attn1.to_q.weight", &[2048, 2048])])),
        rien
    );
    assert_eq!(
        quel(&avec(
            &ltx,
            &[("transformer_blocks.48.attn1.to_q.weight", &[4096, 4096])]
        )),
        rien
    );
    for forme in [[18432u64, 2048], [36864, 2048], [18432, 4096]] {
        assert_eq!(quel(&avec(&ltx, &[("adaln_single.linear.weight", &forme)])), rien);
    }
    for parti in [
        "adaln_single.linear.weight",
        "transformer_blocks.47.attn1.to_q.weight",
        "audio_patchify_proj.weight",
    ] {
        assert_eq!(quel(&sans(&ltx, parti)), rien, "{parti}");
    }
    assert_eq!(quel(&sans(&minimax, "audio_patch_proj.weight")), rien);
    assert_eq!(
        quel(&avec(&minimax, &[("blocks.49.attn.qkv_proj.weight", &[21504, 2688])])),
        rien
    );
    assert_eq!(
        quel(&avec(&minimax, &[("blocks.50.attn.qkv_proj.weight", &[21504, 5376])])),
        rien
    );
    assert_eq!(quel(&avec(&minimax, &[("adaln_t_table", &[1025, 4])])), rien);
    assert_eq!(quel(&prefixe(&minimax, "model.diffusion_model.")), rien);
    assert_eq!(
        quel(&formes(&[
            ("vid_in.proj.weight", &[2560, 132]),
            ("blocks.31.attn.proj_qkv.vid.weight", &[7680, 2560])
        ])),
        rien
    );
    assert_eq!(
        quel(&formes(&[
            ("patch_embedding.weight", &[3072, 48, 1, 2, 2]),
            ("blocks.29.ffn.2.weight", &[3072, 14336])
        ])),
        rien
    );
    assert_eq!(quel(&json!({})), rien);
    assert_eq!(familles_de(&json!({}), &familles), rien);
    assert_eq!(familles_de(&Value::Null, &familles), rien);
    let seule = |nom: &str| -> Map<String, Value> { [(nom.to_string(), familles[nom].clone())].into_iter().collect() };
    assert_eq!(familles_de(&json!({ "shapes": ltx }), &seule("ltx25")), ["ltx25"]);
    assert_eq!(familles_de(&json!({ "shapes": ltx }), &seule("krea2")), rien);
}

#[test]
fn ce_qui_decrit_un_modele() {
    let formes = json!({ "a.weight": [4, 8], "b.0.weight": [2], "b.1.weight": [2] });
    let oui = |entrees: Value| correspond(Some(&formes), Some(&entrees));
    assert!(oui(json!([{ "key": "^a\\.weight$", "shape": [4, 8] }])));
    assert!(oui(json!([{ "key": "^a\\.weight$" }])));
    assert!(oui(json!([{ "key": "^a\\.weight$", "shape": [null, 8] }])));
    assert!(!oui(json!([{ "key": "^a\\.weight$", "shape": [4, 9] }])));
    assert!(!oui(json!([{ "key": "^a\\.weight$", "shape": [4] }])));
    assert!(!oui(json!([{ "key": "^a\\.weight$", "shape": [4, 8, 1] }])));
    assert!(!oui(json!([{ "key": "^c\\." }])));
    assert!(oui(json!([{ "key": "^b\\.\\d+\\.weight$", "shape": [2] }])));
    assert!(!oui(json!([{ "key": "^a\\." }, { "key": "^c\\." }])));
    assert!(oui(json!([{ "key": "^a\\." }, { "key": "^b\\.2\\.", "absent": true }])));
    assert!(!oui(
        json!([{ "key": "^a\\." }, { "key": "^b\\.1\\.", "absent": true }])
    ));
    assert!(oui(json!([{ "key": "^a\\.weight$", "shape": [4, 9], "absent": true }])));
    assert!(!oui(json!([])));
    assert!(!correspond(Some(&formes), None));
    assert!(!correspond(None, Some(&json!([{ "key": "a" }]))));
    assert!(!correspond(Some(&json!({})), Some(&json!([{ "key": "a" }]))));
}

#[test]
fn comment_un_modele_prend_un_fichier() {
    let familles = familles();
    let spec = composant_des_versions(&familles["ltx25"]).unwrap().1.clone();
    let fichier = |format: &str| json!({ "container": "safetensors", "format": format });
    for format in ["INT8", "FP8", "BF16", "FP16", "FP32"] {
        assert_eq!(prise(&spec, &fichier(format)), json!({ "how": "direct" }), "{format}");
    }
    assert_eq!(
        prise(&spec, &fichier("W4A8")),
        json!({ "how": "refused", "reason": "W4A8" })
    );
    assert_eq!(
        prise(&spec, &fichier("NVFP4")),
        json!({ "how": "refused", "reason": "NVFP4" })
    );
    assert_eq!(
        prise(&json!({ "reads": ["INT8", "NVFP4"] }), &fichier("NVFP4")),
        json!({ "how": "direct" })
    );
    let gguf = |non_lus: Value| json!({ "container": "gguf", "format": "GGUF Q8", "unread": non_lus });
    assert_eq!(prise(&spec, &gguf(json!([]))), json!({ "how": "convert" }));
    assert_eq!(
        prise(&spec, &gguf(json!(["Q3_K", "IQ4_XS"]))),
        json!({ "how": "refused", "reason": "Q3_K, IQ4_XS" })
    );
    assert_eq!(
        prise(&json!({ "reads": ["BF16"] }), &gguf(json!([]))),
        json!({ "how": "refused", "reason": "GGUF Q8" })
    );
    assert_eq!(
        prise(&json!({}), &fichier("INT8")),
        json!({ "how": "refused", "reason": "INT8" })
    );
    assert_eq!(
        prise(&Value::Null, &gguf(json!([]))),
        json!({ "how": "refused", "reason": "GGUF Q8" })
    );
    assert_eq!(prise(&spec, &Value::Null), json!({ "how": "refused", "reason": "" }));
}

#[test]
fn les_formes_des_tenseurs_sont_lues_sur_demande_dans_l_ordre_de_pytorch() {
    let dossier = Dossier::new();
    let simple = safetensors(
        &[
            ("a.weight", "BF16", json!([4, 8]), zeros(64)),
            ("a.comfy_quant", "U8", json!([2]), note(&json!({}))),
        ],
        Some(json!({ "x": "y" })),
        None,
    );
    assert!(dossier.lire(&simple).unwrap().get("shapes").is_none());
    let lu = dossier.formes(&simple);
    assert_eq!(lu["shapes"], json!({ "a.weight": [4, 8], "a.comfy_quant": [2] }));
    assert_eq!(lu["metadata"], json!({ "x": "y" }));
    assert!(dossier.lire(&simple).unwrap().get("metadata").is_none());
    let dit = json!({
        "modelspec.title": "MiniMax_H3_Ref2VA", "source": "transformer_ref", "long": "z".repeat(257),
        "edge": "z".repeat(256), "count": 3, "list": ["a"]
    });
    let lu = dossier.formes(&safetensors(
        &[("a.weight", "BF16", json!([4]), zeros(8))],
        Some(dit),
        None,
    ));
    assert_eq!(
        lu["metadata"],
        json!({ "modelspec.title": "MiniMax_H3_Ref2VA", "source": "transformer_ref", "edge": "z".repeat(256) })
    );
    for metadonnees in [None, Some(json!("texte")), Some(json!(["a"])), Some(json!(7))] {
        let mut entete = json!({ "a.weight": { "dtype": "BF16", "shape": [4], "data_offsets": [0, 8] } });
        if let Some(metadonnees) = metadonnees {
            entete["__metadata__"] = metadonnees;
        }
        let mut octets = safetensors(&[], None, Some(&entete.to_string()));
        octets.extend(zeros(8));
        assert_eq!(dossier.formes(&octets)["metadata"], json!({}));
    }
    let deplie = dossier.formes(&gguf(3, &[], &[("a.weight", vec![8, 4], 8), ("a.bias", vec![4], 1)]));
    assert_eq!(deplie["shapes"], json!({ "a.weight": [4, 8], "a.bias": [4] }));
    assert_eq!(deplie["metadata"], json!({}));
    let familles = familles();
    let ltx: Vec<(&str, Vec<u64>, u32)> = [
        ("adaln_single.linear.weight", vec![36864u64, 4096]),
        ("audio_adaln_single.linear.weight", vec![18432, 2048]),
        ("transformer_blocks.0.attn1.to_q.weight", vec![4096, 4096]),
        ("transformer_blocks.47.attn1.to_q.weight", vec![4096, 4096]),
        ("audio_patchify_proj.weight", vec![2048, 128]),
        ("patchify_proj.weight", vec![4096, 128]),
    ]
    .into_iter()
    .map(|(nom, mut forme)| {
        forme.reverse();
        (nom, forme, 8)
    })
    .collect();
    let lu = dossier.formes(&gguf(3, &[], &ltx));
    assert_eq!(familles_de(&lu, &familles), ["ltx25"]);
    let spec = composant_des_versions(&familles["ltx25"]).unwrap().1;
    assert_eq!(prise(spec, &lu), json!({ "how": "convert" }));
}

/// Des tailles et des places qu'aucun ordinateur ne compte : refusées ou bornées, jamais une panique.
#[test]
fn des_nombres_enormes_ne_font_rien_deborder() {
    let dossier = Dossier::new();
    let grand = crate::gguf::lecteur::ENTIER_SUR;
    let lu = dossier
        .lire(&gguf(
            3,
            &[],
            &[("a.weight", vec![grand; 8], 8), ("b.weight", vec![grand; 8], 8)],
        ))
        .unwrap();
    assert_eq!(lu["kinds"], json!([["Q8_0", u64::MAX]]));
    let lu = dossier.lire(&safetensors(
        &[],
        None,
        Some(r#"{"a.weight":{"dtype":"I8","shape":[1],"data_offsets":[1e300,1e301]},"a.comfy_quant":{"dtype":"U8","shape":[9],"data_offsets":[1e300,1e300]}}"#),
    ));
    assert_eq!(lu.unwrap()["tensors"], json!(2));
}

/// Un en-tête de quelques mégaoctets peut nommer un million de tenseurs : le lire ne doit pas prendre des heures, et la
/// bibliothèque attend.
#[test]
fn un_tres_grand_nombre_de_tenseurs_se_lit_sans_attendre() {
    let dossier = Dossier::new();
    let noms: Vec<String> = (0..100_000).map(|rang| format!("t{rang:06}.weight")).collect();
    let tenseurs: Vec<_> = noms
        .iter()
        .enumerate()
        .map(|(rang, nom)| (nom.as_str(), vec![1], 1000 + rang as u32))
        .collect();
    let mut entete = Map::new();
    for nom in &noms {
        let note = nom.replace("weight", "comfy_quant");
        entete.insert(
            nom.clone(),
            json!({"dtype": "I8", "shape": [1], "data_offsets": [0, 1]}),
        );
        entete.insert(note, json!({"dtype": "U8", "shape": [1], "data_offsets": [0, 1]}));
    }
    let entete = Value::Object(entete).to_string();
    for octets in [gguf(3, &[], &tenseurs), safetensors(&[], None, Some(&entete))] {
        let debut = std::time::Instant::now();
        assert!(dossier.lire(&octets).unwrap()["tensors"].as_u64().unwrap() >= 100_000);
        let duree = debut.elapsed();
        assert!(duree < std::time::Duration::from_secs(20), "{duree:?}");
    }
}

/// Des fichiers de modèle abîmés au hasard, toujours le même : chaque lecteur rend quelque chose ou refuse, sans panique.
#[test]
fn un_fichier_de_modele_abime_au_hasard_ne_fait_rien_tomber() {
    use crate::gguf::{self as lecteurs, dflash, mtp, nature};
    let dossier = Dossier::new();
    let paires = [
        ("general.architecture", 8, texte("llama")),
        ("general.alignment", 4, u32(32)),
        ("llama.block_count", 4, u32(2)),
        ("llama.embedding_length", 4, u32(64)),
        ("llama.context_length", 10, u64(4096)),
        (
            "llama.attention.head_count",
            9,
            [u32(4), u64(2), u32(8), u32(8)].concat(),
        ),
        (
            "tokenizer.ggml.tokens",
            9,
            [u32(8), u64(2), texte("a"), texte("b")].concat(),
        ),
        ("tokenizer.chat_template", 8, texte("{{ messages }}")),
    ];
    let modeles = [
        gguf(
            3,
            &paires,
            &[
                ("token_embd.weight", vec![64, 32], 1),
                ("blk.0.attn_k.weight", vec![64, 64], 8),
            ],
        ),
        safetensors(
            &[
                ("a.weight", "I8", json!([4, 4]), zeros(16)),
                ("a.comfy_quant", "U8", json!([2]), note(&json!({"format": "x"}))),
            ],
            Some(json!({"format": "pt"})),
            None,
        ),
    ];
    // Un hasard qui se répète (xorshift).
    let mut graine = 0x9E37_79B9_7F4A_7C15u64;
    let mut tirer = |sous: usize| {
        graine ^= graine << 13;
        graine ^= graine >> 7;
        graine ^= graine << 17;
        (graine % sous.max(1) as u64) as usize
    };
    let chemin = dossier.0.path().join("abime.gguf");
    let mut lus = 0;
    for modele in &modeles {
        for variante in 0..1500 {
            let mut octets = modele.clone();
            match variante % 3 {
                0 => octets.truncate(tirer(modele.len())),
                1 => {
                    for _ in 0..=tirer(4) {
                        let place = tirer(octets.len());
                        octets[place] = tirer(256) as u8;
                    }
                }
                // Un nombre de huit octets à la limite de ce qui se compte.
                _ => {
                    let place = tirer(octets.len() - 8);
                    let limites = [u64::MAX, 1 << 63, (1 << 53) - 1, u64::from(u32::MAX), 0];
                    octets[place..place + 8].copy_from_slice(&limites[tirer(limites.len())].to_le_bytes());
                }
            }
            fs::write(&chemin, &octets).unwrap();
            lus += usize::from(decrire(&chemin, true).is_ok());
            octets_convertis(&chemin);
            lecteurs::defaut(&chemin);
            lecteurs::entete(&chemin, lecteurs::LIMITE_ENTETE);
            nature::fiche(&chemin);
            dflash::octets(&chemin, 8192, 2);
            if let Some(disposition) = lecteurs::disposition(&chemin, lecteurs::LIMITE_DISPOSITION) {
                mtp::octets(&disposition, 8192);
                mtp::remplacement(&disposition);
                crate::moe::parties(&disposition);
            }
        }
    }
    assert!(lus > 100, "{lus}");
}
