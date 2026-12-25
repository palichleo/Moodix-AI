//! Repris de tests/llama-builds.mjs (la détection de la machine).

use serde_json::json;

use super::*;

/// Un système qui répond ce que l'essai dit.
struct Faux {
    smi: Option<(String, String)>,
    wmi: String,
    cartes: Vec<String>,
    fabricants: Box<dyn Fn(&str) -> String + Send + Sync>,
}

impl Systeme for Faux {
    async fn executer(&self, programme: &str, arguments: &[&str], _delai: Duration) -> Option<Reponse> {
        let sortie = if programme == "nvidia-smi" {
            let (liste, entete) = self.smi.as_ref()?;
            if arguments.is_empty() {
                entete.clone()
            } else {
                liste.clone()
            }
        } else {
            self.wmi.clone()
        };
        Some(Reponse { code: Some(0), sortie })
    }

    async fn lire_texte(&self, chemin: &str) -> Option<String> {
        Some((self.fabricants)(chemin))
    }

    async fn lister(&self, _dossier: &str) -> Vec<String> {
        self.cartes.clone()
    }
}

#[test]
fn le_cuda_d_un_pilote_se_lit_des_deux_facons() {
    assert_eq!(
        cuda_de("| NVIDIA-SMI 610.88   KMD Version: 610.88   CUDA UMD Version: 13.3 |"),
        Some([13, 3])
    );
    assert_eq!(
        cuda_de("| NVIDIA-SMI 581.57   Driver Version: 581.57   CUDA Version: 13.0 |"),
        Some([13, 0])
    );
    assert_eq!(cuda_de("nothing"), None);
}

#[tokio::test]
async fn les_cartes_nvidia_avec_leur_generation_les_autres_par_leur_fabricant() {
    let wmi = "NVIDIA|NVIDIA GeForce RTX 4070 SUPER\r\nIntel Corporation|Intel(R) UHD Graphics 770\r\nMicrosoft|Microsoft Basic Display Adapter\r\n";
    let windows = Faux {
        smi: Some((
            "NVIDIA GeForce RTX 4070 SUPER, 8.9\n".into(),
            "| NVIDIA-SMI 610.88  KMD Version: 610.88  CUDA UMD Version: 13.3 |".into(),
        )),
        wmi: wmi.into(),
        cartes: Vec::new(),
        fabricants: Box::new(|_| String::new()),
    };
    let vu = detecter(&windows, "win32", "x64").await;
    assert_eq!(
        serde_json::to_value(&vu.gpus).unwrap(),
        json!([
            { "vendor": "nvidia", "name": "NVIDIA GeForce RTX 4070 SUPER", "computeCap": 8.9, "cuda": [13, 3] },
            { "vendor": "intel", "name": "Intel(R) UHD Graphics 770" }
        ])
    );
    let linux = Faux {
        smi: None,
        wmi: String::new(),
        cartes: ["card0", "card0-DP-1", "card1", "renderD128"]
            .map(String::from)
            .to_vec(),
        fabricants: Box::new(|chemin| {
            if chemin.contains("card1") {
                "0x10de\n"
            } else {
                "0x1002\n"
            }
            .into()
        }),
    };
    assert_eq!(
        serde_json::to_value(detecter(&linux, "linux", "x64").await.gpus).unwrap(),
        json!([{ "vendor": "amd", "name": "card0" }, { "vendor": "nvidia", "name": "card1", "computeCap": null, "cuda": null }])
    );
    let mac = Faux {
        smi: None,
        wmi: String::new(),
        cartes: Vec::new(),
        fabricants: Box::new(|_| String::new()),
    };
    assert_eq!(
        serde_json::to_value(detecter(&mac, "darwin", "arm64").await).unwrap(),
        json!({ "platform": "darwin", "arch": "arm64", "gpus": [{ "vendor": "apple", "name": "Apple Silicon" }] })
    );
    assert!(detecter(&mac, "darwin", "x64").await.gpus.is_empty());
}

/// Un pilote d'avant la question « compute_cap » : il la refuse, et dit encore sa carte et son CUDA.
#[tokio::test]
async fn un_pilote_qui_ne_connait_pas_la_generation_dit_quand_meme_son_cuda() {
    struct Ancien;
    impl Systeme for Ancien {
        async fn executer(&self, programme: &str, arguments: &[&str], _delai: Duration) -> Option<Reponse> {
            let (code, sortie) = match (programme, arguments.first()) {
                ("nvidia-smi", None) => (0, "| NVIDIA-SMI 456.71  Driver Version: 456.71  CUDA Version: 11.1 |"),
                ("nvidia-smi", Some(&"--query-gpu=name")) => (0, "GeForce RTX 2060\r\n"),
                ("nvidia-smi", Some(_)) => (2, "Field \"compute_cap\" is not a valid field to query.\r\n"),
                _ => (0, "NVIDIA|NVIDIA GeForce RTX 2060\r\n"),
            };
            Some(Reponse {
                code: Some(code),
                sortie: sortie.into(),
            })
        }
        async fn lire_texte(&self, _chemin: &str) -> Option<String> {
            None
        }
        async fn lister(&self, _dossier: &str) -> Vec<String> {
            Vec::new()
        }
    }
    assert_eq!(
        serde_json::to_value(detecter(&Ancien, "win32", "x64").await.gpus).unwrap(),
        json!([{ "vendor": "nvidia", "name": "GeForce RTX 2060", "computeCap": null, "cuda": [11, 1] }])
    );
}

#[tokio::test]
async fn une_carte_nvidia_se_voit_sans_nvidia_smi_et_jamais_deux_fois() {
    let windows = Faux {
        smi: None,
        wmi: "NVIDIA|NVIDIA GeForce RTX 4070 SUPER\r\nIntel Corporation|Intel(R) UHD Graphics 770\r\n".into(),
        cartes: Vec::new(),
        fabricants: Box::new(|_| String::new()),
    };
    assert_eq!(
        serde_json::to_value(detecter(&windows, "win32", "x64").await.gpus).unwrap(),
        json!([
            { "vendor": "nvidia", "name": "NVIDIA GeForce RTX 4070 SUPER", "computeCap": null, "cuda": null },
            { "vendor": "intel", "name": "Intel(R) UHD Graphics 770" }
        ])
    );
    let linux = Faux {
        smi: Some(("NVIDIA GeForce RTX 3060, 8.6\n".into(), "CUDA Version: 12.8".into())),
        wmi: String::new(),
        cartes: vec!["card0".into()],
        fabricants: Box::new(|_| "0x10de\n".into()),
    };
    assert_eq!(
        serde_json::to_value(detecter(&linux, "linux", "x64").await.gpus).unwrap(),
        json!([{ "vendor": "nvidia", "name": "NVIDIA GeForce RTX 3060", "computeCap": 8.6, "cuda": [12, 8] }])
    );
}
