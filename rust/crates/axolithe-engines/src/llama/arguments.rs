//! Les arguments de llama-server, dans l'ordre de l'ancien serveur (lib/engine.mjs `#launch`) : un modèle que la
//! table des profils ne connaît pas est lancé avec exactement les mêmes.

use axolithe_models::placement::Placement;
use serde_json::{Value, json};

use super::places;

/// Ce que le moteur lit d'un coup (`--batch-size`) avant de rendre la main aux autres réponses, au lieu de 2 048. Mesuré le
/// 24/12 à trois places : sur une carte, le premier mot vient trois fois plus tôt pendant que les autres lisent, et rien
/// n'est perdu ; sur deux, qui se passent ces bouchées, la lecture perd un tiers.
const BOUCHEE: &str = "512";

/// Le contexte de tout modèle, sur la carte ou en mémoire vive (`axolithe_models::moe` dit pourquoi).
pub const HUIT_BITS: [&str; 4] = ["--cache-type-k", "q8_0", "--cache-type-v", "q8_0"];

/// Ce qu'un lancement décide avant d'écrire ses arguments.
#[derive(Debug, Clone, PartialEq)]
pub struct Entrees<'a> {
    /// Le fichier lancé, l'original : le premier morceau d'un modèle qui en a plusieurs.
    pub modele: &'a str,
    pub port: u16,
    pub cle: &'a str,
    /// Le contexte de chaque réponse, combien il en écrit ensemble, et les couches sur la carte, une fois le placement passé.
    pub contexte: u32,
    pub places: u16,
    /// Un contexte en 16 bits, sans rien en dire : ce moteur refuse les 8 pour ce modèle, ou c'est la voix.
    pub seize: bool,
    /// Tout le modèle est sur une seule carte ; ne compte qu'avec plusieurs places.
    pub une_carte: bool,
    pub couches_gpu: i64,
    pub threads: Option<u32>,
    pub threads_batch: Option<u32>,
    pub projecteur: &'a str,
    /// Les valeurs du fichier remplacées en mémoire (`--override-kv`), ou rien.
    pub remplacement: &'a str,
    pub placement: &'a Placement,
    /// Les Mio de mémoire vive où le moteur range les conversations qui n'ont plus de place (reserve) ; avec plusieurs places.
    pub vive: u32,
}

pub fn arguments(entrees: &Entrees<'_>) -> Vec<String> {
    let mut args: Vec<String> = [
        "-m",
        entrees.modele,
        "--host",
        "127.0.0.1",
        "--port",
        &entrees.port.to_string(),
        "--api-key",
        entrees.cle,
    ]
    .map(String::from)
    .to_vec();
    if !entrees.seize {
        args.extend(HUIT_BITS.map(String::from));
    }
    args.extend([
        "--ctx-size".to_string(),
        places::total(entrees.contexte, entrees.places).to_string(),
    ]);
    // Une carte que personne n'a pu mesurer : les couches laissées au placement de llama.cpp lui-même.
    if !entrees.placement.ajuste {
        args.extend(["--n-gpu-layers".to_string(), entrees.couches_gpu.to_string()]);
    }
    args.extend(["--parallel".to_string(), entrees.places.to_string()]);
    // Une réserve commune, où chacune peut aller jusqu'au contexte choisi ; la conversation qui attend y reste.
    if entrees.places > 1 {
        let contexte = entrees.contexte.to_string();
        args.extend(
            [
                "--kv-unified",
                "--kv-unified-per-slot",
                &contexte,
                "--no-cache-idle-slots",
                "--cache-ram",
                &entrees.vive.to_string(),
            ]
            .map(String::from),
        );
        if entrees.une_carte {
            args.extend(["--batch-size", BOUCHEE].map(String::from));
        }
    }
    args.extend(["--jinja", "--reasoning-format", "deepseek", "--offline"].map(String::from));
    // La dictée donne les fils qu'elle a mesurés ; le chat les laisse à llama.cpp.
    if let Some(threads) = entrees.threads.filter(|threads| *threads > 0) {
        args.extend(["--threads".to_string(), threads.to_string()]);
    }
    if let Some(threads) = entrees.threads_batch.filter(|threads| *threads > 0) {
        args.extend(["--threads-batch".to_string(), threads.to_string()]);
    }
    if !entrees.projecteur.is_empty() {
        args.extend(["--mmproj".to_string(), entrees.projecteur.to_string()]);
    }
    if entrees.couches_gpu == 0 {
        args.push("--no-mmproj-offload".into());
    }
    if !entrees.remplacement.is_empty() {
        args.extend(["--override-kv".to_string(), entrees.remplacement.to_string()]);
    }
    // En dernier, après tous ceux d'avant. Ce qu'il disait de la mémoire vive valait pour une seule place.
    let mut passer = false;
    for argument in &entrees.placement.args {
        if std::mem::take(&mut passer) {
            continue;
        }
        if argument == "--cache-ram" && entrees.places > 1 {
            passer = true;
        } else if argument != "--no-mmproj-offload" || !args.contains(argument) {
            args.push(argument.clone());
        }
    }
    args
}

/// Ce qui distingue un lancement d'un autre pour son placement (`placedKey`) : le modèle, son contexte, ses couches,
/// ses cartes ; le texte JSON de l'ancien serveur.
pub fn cle_placee(
    modele: &str,
    projecteur: &str,
    contexte: u32,
    couches_gpu: i64,
    cartes: Option<&[String]>,
) -> String {
    json!([
        modele,
        projecteur,
        contexte,
        couches_gpu,
        cartes.map_or(Value::Null, |cartes| json!(cartes))
    ])
    .to_string()
}

#[cfg(test)]
mod essais {
    use super::*;

    fn entrees<'a>(placement: &'a Placement) -> Entrees<'a> {
        Entrees {
            modele: "C:\\m\\modele.gguf",
            port: 4321,
            cle: "cle",
            contexte: 8192,
            places: 1,
            seize: false,
            une_carte: true,
            couches_gpu: 999,
            threads: None,
            threads_batch: None,
            projecteur: "",
            remplacement: "",
            placement,
            vive: 12_288,
        }
    }

    #[test]
    fn un_modele_sans_profil_a_les_arguments_d_avant_et_son_contexte_en_8_bits() {
        let vide = Placement::vide();
        let mut donnees = entrees(&vide);
        for (seize, contexte) in [
            (false, "--cache-type-k q8_0 --cache-type-v q8_0 --ctx-size 8192"),
            (true, "--ctx-size 8192"),
        ] {
            donnees.seize = seize;
            assert_eq!(
                arguments(&donnees).join(" "),
                format!(
                    "-m C:\\m\\modele.gguf --host 127.0.0.1 --port 4321 --api-key cle {contexte} --n-gpu-layers 999 \
                     --parallel 1 --jinja --reasoning-format deepseek --offline"
                )
            );
        }
    }

    #[test]
    fn plusieurs_places_ont_une_reserve_commune_en_plus_du_contexte_choisi() {
        let vide = Placement::vide();
        let mut donnees = entrees(&vide);
        (donnees.contexte, donnees.places) = (131_072, 3);
        for (une_carte, bouchee) in [(true, "--batch-size 512 "), (false, "")] {
            donnees.une_carte = une_carte;
            assert_eq!(
                arguments(&donnees)[12..].join(" "),
                format!(
                    "--ctx-size 163840 --n-gpu-layers 999 --parallel 3 --kv-unified --kv-unified-per-slot 131072 \
                     --no-cache-idle-slots --cache-ram 12288 {bouchee}--jinja --reasoning-format deepseek --offline"
                )
            );
        }
    }

    #[test]
    fn la_dictee_le_projecteur_et_le_placement_s_ajoutent_dans_l_ordre() {
        let placement = Placement {
            args: vec!["--no-mmproj-offload".into(), "--override-tensor".into(), "x=CPU".into()],
            ..Placement::vide()
        };
        let mut donnees = entrees(&placement);
        donnees.couches_gpu = 0;
        donnees.threads = Some(8);
        donnees.threads_batch = Some(14);
        donnees.projecteur = "p.gguf";
        donnees.remplacement = "qwen35.nextn_predict_layers=int:0";
        assert_eq!(
            arguments(&donnees)[16..].join(" "),
            "--parallel 1 --jinja --reasoning-format deepseek --offline --threads 8 --threads-batch 14 --mmproj p.gguf \
             --no-mmproj-offload --override-kv qwen35.nextn_predict_layers=int:0 --override-tensor x=CPU"
        );
        let ajuste = Placement {
            ajuste: true,
            ..Placement::vide()
        };
        assert!(!arguments(&entrees(&ajuste)).contains(&"--n-gpu-layers".to_string()));
    }

    #[test]
    fn la_cle_placee_est_le_json_de_l_ancien_serveur() {
        assert_eq!(cle_placee("a", "", 8192, 999, None), r#"["a","",8192,999,null]"#);
        assert_eq!(
            cle_placee("a", "p", 4096, 0, Some(&["GPU-1".to_string()])),
            r#"["a","p",4096,0,["GPU-1"]]"#
        );
    }
}
