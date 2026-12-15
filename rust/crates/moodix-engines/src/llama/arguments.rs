//! Les arguments de llama-server, dans l'ordre de l'ancien serveur (lib/engine.mjs `#launch`) : un modèle que la
//! table des profils ne connaît pas est lancé avec exactement les mêmes.

use moodix_models::placement::Placement;
use serde_json::{Value, json};

/// Ce qu'un lancement décide avant d'écrire ses arguments.
#[derive(Debug, Clone, PartialEq)]
pub struct Entrees<'a> {
    /// Le fichier lancé (la copie corrigée d'un Qwen3.5, sinon le premier morceau du modèle).
    pub modele: &'a str,
    pub port: u16,
    pub cle: &'a str,
    /// Le contexte et les couches sur la carte, une fois le placement passé.
    pub contexte: u32,
    pub couches_gpu: i64,
    pub threads: Option<u32>,
    pub threads_batch: Option<u32>,
    pub projecteur: &'a str,
    /// Les valeurs du fichier remplacées en mémoire (`--override-kv`), ou rien.
    pub remplacement: &'a str,
    pub placement: &'a Placement,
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
        "--ctx-size",
        &entrees.contexte.to_string(),
    ]
    .map(String::from)
    .to_vec();
    // Une carte que personne n'a pu mesurer : les couches laissées au placement de llama.cpp lui-même.
    if !entrees.placement.ajuste {
        args.extend(["--n-gpu-layers".to_string(), entrees.couches_gpu.to_string()]);
    }
    args.extend(
        [
            "--parallel",
            "1",
            "--jinja",
            "--reasoning-format",
            "deepseek",
            "--offline",
        ]
        .map(String::from),
    );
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
    // En dernier, après tous ceux d'avant.
    for argument in &entrees.placement.args {
        if argument != "--no-mmproj-offload" || !args.contains(argument) {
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
            couches_gpu: 999,
            threads: None,
            threads_batch: None,
            projecteur: "",
            remplacement: "",
            placement,
        }
    }

    #[test]
    fn un_modele_sans_profil_a_les_arguments_d_avant() {
        let vide = Placement::vide();
        assert_eq!(
            arguments(&entrees(&vide)).join(" "),
            "-m C:\\m\\modele.gguf --host 127.0.0.1 --port 4321 --api-key cle --ctx-size 8192 --n-gpu-layers 999 \
             --parallel 1 --jinja --reasoning-format deepseek --offline"
        );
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
            arguments(&donnees)[12..].join(" "),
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
