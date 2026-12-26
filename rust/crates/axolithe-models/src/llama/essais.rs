//! Repris de tests/llama-builds.mjs : les fichiers d'une version, les builds offerts à chaque ordinateur, et
//! l'installation contre un faux GitHub local (le téléchargement repris lui-même est essayé par axolithe-net).

use std::collections::HashMap;
use std::sync::Mutex as Verrou;
use std::sync::atomic::{AtomicBool, Ordering};

#[cfg(windows)]
use axolithe_essais::attendre_vu;
use axolithe_machine::detection::{CarteVue, Fabricant};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use super::*;

const NOMS: &[&str] = &[
    "llama-b12110-bin-win-cpu-x64.zip",
    "llama-b12110-bin-win-cpu-arm64.zip",
    "llama-b12110-bin-win-cuda-12.4-x64.zip",
    "llama-b12110-bin-win-cuda-13.4-x64.zip",
    "llama-b12110-bin-win-cuda-13.4-arm64.zip",
    "cudart-llama-bin-win-cuda-12.4-x64.zip",
    "cudart-llama-bin-win-cuda-13.4-x64.zip",
    "cudart-llama-bin-win-cuda-13.4-arm64.zip",
    "llama-b12110-bin-win-vulkan-x64.zip",
    "llama-b12110-bin-win-vulkan-arm64.zip",
    "llama-b12110-bin-win-rocm-10.0-x64.zip",
    "llama-b12110-bin-win-sycl-x64.zip",
    "llama-b12110-bin-win-openvino-2026.4.1-x64.zip",
    "llama-b12110-bin-win-opencl-adreno-arm64.zip",
    "llama-b12110-bin-ubuntu-x64.tar.gz",
    "llama-b12110-bin-ubuntu-arm64.tar.gz",
    "llama-b12110-bin-ubuntu-s390x.tar.gz",
    "llama-b12110-bin-ubuntu-26.04-s390x.tar.gz",
    "llama-b12110-bin-ubuntu-zdnn-s390x.tar.gz",
    "llama-b12110-bin-ubuntu-vulkan-x64.tar.gz",
    "llama-b12110-bin-ubuntu-vulkan-arm64.tar.gz",
    "llama-b12110-bin-ubuntu-cuda-12.8-x64.tar.gz",
    "llama-b12110-bin-ubuntu-cuda-13.4-x64.tar.gz",
    "llama-b12110-bin-ubuntu-cuda-13.4-arm64.tar.gz",
    "cudart-llama-b12110-bin-ubuntu-cuda-12.8-x64.tar.gz",
    "cudart-llama-b12110-bin-ubuntu-cuda-13.4-x64.tar.gz",
    "cudart-llama-b12110-bin-ubuntu-cuda-13.4-arm64.tar.gz",
    "llama-b12110-bin-ubuntu-rocm-10.0-x64.tar.gz",
    "llama-b12110-bin-ubuntu-sycl-fp32-x64.tar.gz",
    "llama-b12110-bin-ubuntu-sycl-fp16-x64.tar.gz",
    "llama-b12110-bin-ubuntu-openvino-2026.4.1-x64.tar.gz",
    "llama-b12110-bin-linux-arm64-snapdragon.tar.gz",
    "llama-b12110-bin-macos-arm64.tar.gz",
    "llama-b12110-bin-macos-x64.tar.gz",
    "llama-b12110-xcframework.zip",
    "llama-b12110-bin-android-arm64.tar.gz",
    "llama-b12110-ui.tar.gz",
];

fn fichiers() -> Vec<Fichier> {
    NOMS.iter()
        .map(|nom| Fichier {
            nom: (*nom).into(),
            taille: 100,
            adresse: format!("https://files/{nom}"),
            sha256: String::new(),
        })
        .collect()
}

fn nvidia(capacite: f64, cuda: [u32; 2]) -> CarteVue {
    CarteVue {
        vendor: Fabricant::Nvidia,
        name: "card".into(),
        compute_cap: Some(Some(capacite)),
        cuda: Some(Some(cuda)),
    }
}

fn autre(fabricant: Fabricant) -> CarteVue {
    CarteVue {
        vendor: fabricant,
        name: "card0".into(),
        compute_cap: None,
        cuda: None,
    }
}

fn appareil(systeme: &str, arch: &str, cartes: Vec<CarteVue>) -> Appareil {
    Appareil {
        platform: systeme.into(),
        arch: arch.into(),
        gpus: cartes,
    }
}

fn ids(appareil: &Appareil) -> Vec<String> {
    candidats(appareil, &fichiers()).into_iter().map(|c| c.id).collect()
}

#[test]
fn les_fichiers_d_une_version_se_lisent_par_leur_forme() {
    assert_eq!(
        fichier_de_version("llama-b12110-bin-win-cuda-13.4-x64.zip"),
        Some(Forme {
            genre: "llama",
            build: "b12110".into(),
            systeme: "win32",
            moteur: "cuda",
            version: "13.4".into(),
            variante: String::new(),
            arch: "x64".into(),
        })
    );
    assert_eq!(
        fichier_de_version("llama-b12110-bin-ubuntu-x64.tar.gz").unwrap().moteur,
        "cpu"
    );
    assert_eq!(
        fichier_de_version("llama-b12110-bin-win-cpu-arm64.zip").unwrap().arch,
        "arm64"
    );
    assert_eq!(
        fichier_de_version("llama-b12110-bin-macos-arm64.tar.gz")
            .unwrap()
            .systeme,
        "darwin"
    );
    assert_eq!(
        fichier_de_version("llama-b12110-bin-ubuntu-sycl-fp16-x64.tar.gz")
            .unwrap()
            .variante,
        "fp16"
    );
    let bibliotheque = fichier_de_version("cudart-llama-bin-win-cuda-12.4-x64.zip").unwrap();
    assert_eq!(
        (
            bibliotheque.genre,
            bibliotheque.systeme,
            bibliotheque.version.as_str(),
            bibliotheque.arch.as_str()
        ),
        ("cudart", "win32", "12.4", "x64")
    );
    assert_eq!(
        fichier_de_version("cudart-llama-b12110-bin-ubuntu-cuda-12.8-x64.tar.gz")
            .unwrap()
            .systeme,
        "linux"
    );
    for nom in [
        "llama-b12110-bin-ubuntu-s390x.tar.gz",
        "llama-b12110-bin-ubuntu-26.04-s390x.tar.gz",
        "llama-b12110-bin-linux-arm64-snapdragon.tar.gz",
        "llama-b12110-bin-android-arm64.tar.gz",
        "llama-b12110-xcframework.zip",
        "llama-b12110-ui.tar.gz",
        "llama-b12110-bin-win-openvino-2026.4.1-x64.zip",
        "llama-b12110-bin-win-opencl-adreno-arm64.zip",
        "nightly-tag.txt",
    ] {
        assert_eq!(fichier_de_version(nom), None, "{nom}");
    }
}

#[test]
fn chaque_ordinateur_recoit_ses_builds_le_meilleur_d_abord() {
    let ici = candidats(&appareil("win32", "x64", vec![nvidia(8.9, [13, 3])]), &fichiers());
    assert_eq!(
        ici.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(),
        ["cuda-13.4", "cuda-12.4", "vulkan", "cpu"]
    );
    assert_eq!(
        ici[0].fichiers.iter().map(|f| f.nom.as_str()).collect::<Vec<_>>(),
        [
            "llama-b12110-bin-win-cuda-13.4-x64.zip",
            "cudart-llama-bin-win-cuda-13.4-x64.zip"
        ]
    );
    assert_eq!(ici[0].attendu, Some("CUDA"));
    assert_eq!(ici.last().unwrap().attendu, None);
    assert_eq!(
        ids(&appareil("win32", "x64", vec![nvidia(6.1, [13, 0])])),
        ["cuda-12.4", "vulkan", "cpu"]
    );
    assert_eq!(
        ids(&appareil("win32", "x64", vec![nvidia(8.6, [12, 8])])),
        ["cuda-12.4", "vulkan", "cpu"]
    );
    assert_eq!(
        ids(&appareil("win32", "x64", vec![nvidia(12.0, [13, 4])])),
        ["cuda-13.4", "cuda-12.4", "vulkan", "cpu"]
    );
    assert_eq!(
        ids(&appareil(
            "win32",
            "x64",
            vec![nvidia(8.9, [13, 3]), nvidia(6.1, [13, 3])]
        )),
        ["cuda-12.4", "vulkan", "cpu"]
    );
    assert_eq!(
        ids(&appareil("win32", "x64", vec![autre(Fabricant::Amd)])),
        ["vulkan", "cpu"]
    );
    assert_eq!(ids(&appareil("win32", "x64", vec![])), ["cpu"]);
    assert_eq!(ids(&appareil("win32", "arm64", vec![])), ["cpu"]);
    let linux = candidats(&appareil("linux", "x64", vec![nvidia(8.6, [13, 0])]), &fichiers());
    assert_eq!(
        linux.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(),
        ["cuda-13.4", "cuda-12.8", "vulkan", "cpu"]
    );
    assert_eq!(
        linux[1].fichiers[1].nom,
        "cudart-llama-b12110-bin-ubuntu-cuda-12.8-x64.tar.gz"
    );
    assert_eq!(ids(&appareil("linux", "arm64", vec![])), ["cpu"]);
    assert_eq!(
        ids(&appareil("linux", "x64", vec![autre(Fabricant::Intel)])),
        ["vulkan", "cpu"]
    );
    let mac = candidats(&appareil("darwin", "arm64", vec![autre(Fabricant::Apple)]), &fichiers());
    assert_eq!(
        (
            mac.len(),
            mac[0].id.as_str(),
            mac[0].attendu,
            mac[0].fichiers[0].nom.as_str()
        ),
        (1, "metal", Some("Metal"), "llama-b12110-bin-macos-arm64.tar.gz")
    );
    assert_eq!(ids(&appareil("darwin", "x64", vec![])), ["cpu"]);
    // Une carte NVIDIA vue sans nvidia-smi : chaque build CUDA est offert, son essai décide.
    let sans_smi = CarteVue {
        vendor: Fabricant::Nvidia,
        name: "RTX".into(),
        compute_cap: Some(None),
        cuda: Some(None),
    };
    assert_eq!(
        ids(&appareil("win32", "x64", vec![sans_smi])),
        ["cuda-13.4", "cuda-12.4", "vulkan", "cpu"]
    );
}

#[test]
fn il_voit_nomme_les_appareils_listes_pas_les_lignes_du_journal() {
    let sortie = "ggml_cuda_init: found 1 CUDA devices:\nload_backend: loaded CUDA backend from x\nAvailable devices:\n  CUDA0: NVIDIA GeForce RTX 4070 SUPER (12281 MiB, 11000 MiB free)\nload_backend: loaded CPU backend\n  Vulkan0: NVIDIA GeForce RTX 4070 SUPER (12281 MiB)\n";
    assert_eq!(
        appareils(sortie),
        [
            "CUDA0: NVIDIA GeForce RTX 4070 SUPER (12281 MiB, 11000 MiB free)",
            "Vulkan0: NVIDIA GeForce RTX 4070 SUPER (12281 MiB)"
        ]
    );
    assert!(voit(sortie, "CUDA") && voit(sortie, "Vulkan") && !voit(sortie, "Metal"));
    assert!(voit("  Metal: Apple M2", "Metal") && voit("MTL0: Apple M3", "Metal"));
    assert!(appareils("rien").is_empty());
}

/// Un faux GitHub local : la version stable, son pointeur, puis celle de nuit et ses fichiers.
async fn github(contenus: HashMap<String, Vec<u8>>, empreintes_fausses: bool) -> (String, Arc<Verrou<Vec<String>>>) {
    github_et_ses_nuits(contenus, empreintes_fausses, &[]).await
}

/// Le même, avec ses dernières versions de nuit : leur nom, et les fichiers qui n'y sont pas (encore). Aucune : il refuse.
async fn github_et_ses_nuits(
    contenus: HashMap<String, Vec<u8>>,
    empreintes_fausses: bool,
    nuits: &'static [(&'static str, &'static str)],
) -> (String, Arc<Verrou<Vec<String>>>) {
    let ecoute = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let adresse = format!("http://{}", ecoute.local_addr().unwrap());
    let demandes: Arc<Verrou<Vec<String>>> = Arc::default();
    let (base, vues) = (adresse.clone(), demandes.clone());
    tokio::spawn(async move {
        while let Ok((mut flux, _)) = ecoute.accept().await {
            let (base, vues, contenus) = (base.clone(), vues.clone(), contenus.clone());
            tokio::spawn(async move {
                let mut lu = Vec::new();
                let mut tampon = [0u8; 4096];
                while !lu.windows(4).any(|f| f == b"\r\n\r\n") {
                    let Ok(n) = flux.read(&mut tampon).await else { return };
                    if n == 0 {
                        return;
                    }
                    lu.extend_from_slice(&tampon[..n]);
                }
                let texte = String::from_utf8_lossy(&lu).into_owned();
                let chemin = texte.split_whitespace().nth(1).unwrap_or_default().to_string();
                vues.lock().unwrap().push(chemin.clone());
                // Une version de nuit a les fichiers de la stable, à son nom.
                let publiee = |tag: &str, absents: &str| {
                    let fichiers: Vec<Value> = contenus
                        .iter()
                        .filter(|(nom, _)| absents.is_empty() || !nom.contains(absents))
                        .map(|(nom, octets)| {
                            let nom = nom.replace("b12110", tag);
                            let empreinte = if empreintes_fausses { "0".repeat(64) } else { hex::encode(Sha256::digest(octets)) };
                            json!({ "name": nom, "size": octets.len(), "browser_download_url": format!("{base}/files/{nom}"), "digest": format!("sha256:{empreinte}") })
                        })
                        .collect();
                    json!({ "tag_name": tag, "assets": fichiers })
                };
                let demandee = nuits
                    .iter()
                    .copied()
                    .chain([("b12110", "")])
                    .find(|(tag, _)| chemin == format!("/releases/tags/{tag}"));
                let (statut, corps): (u16, Vec<u8>) = if chemin == "/releases/latest" {
                    (200, json!({ "tag_name": "v0.9.0", "assets": [{ "name": "nightly-tag.txt", "browser_download_url": format!("{base}/files/nightly-tag.txt") }] }).to_string().into_bytes())
                } else if chemin == "/files/nightly-tag.txt" {
                    (200, b"b12110\n".to_vec())
                } else if let Some((tag, absents)) = demandee {
                    (200, publiee(tag, absents).to_string().into_bytes())
                } else if chemin == "/releases?per_page=5" && !nuits.is_empty() {
                    let toutes: Vec<Value> = nuits.iter().map(|(tag, absents)| publiee(tag, absents)).collect();
                    (200, json!(toutes).to_string().into_bytes())
                } else if let Some(octets) = chemin.strip_prefix("/files/").and_then(|nom| {
                    let stable = nuits
                        .iter()
                        .fold(nom.to_string(), |nom, (tag, _)| nom.replace(tag, "b12110"));
                    contenus.get(&stable)
                }) {
                    (200, octets.clone())
                } else {
                    (404, Vec::new())
                };
                let entete = format!(
                    "HTTP/1.1 {statut} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    corps.len()
                );
                let _ = flux.write_all(entete.as_bytes()).await;
                let _ = flux.write_all(&corps).await;
            });
        }
    });
    (format!("{adresse}/releases"), demandes)
}

/// De faux outils : une « décompression » qui pose le programme, un essai qui ne voit la carte que pour Vulkan.
struct Faux {
    appareil: Appareil,
    essais: Verrou<Vec<String>>,
}

impl Outils for Faux {
    fn essayer(
        &self,
        serveur: &Path,
        _v: Vec<(String, String)>,
    ) -> futures_util::future::BoxFuture<'static, Option<(Option<i32>, String)>> {
        let chemin = serveur.to_string_lossy().into_owned();
        self.essais.lock().unwrap().push(chemin.clone());
        Box::pin(async move {
            if chemin.contains("vulkan") {
                Some((
                    Some(0),
                    "Available devices:\n  Vulkan0: NVIDIA GeForce RTX 4070 SUPER (12281 MiB)\n".into(),
                ))
            } else {
                Some((Some(0), "Available devices:\n".into()))
            }
        })
    }

    fn decompresser(
        &self,
        archive: &Path,
        vers: &Path,
    ) -> futures_util::future::BoxFuture<'static, Result<(), Probleme>> {
        let (archive, vers) = (archive.to_path_buf(), vers.to_path_buf());
        Box::pin(async move {
            let nom = archive.file_name().unwrap().to_string_lossy().into_owned();
            if nom.starts_with("cudart") {
                std::fs::write(vers.join("cudart64_13.dll"), b"bibliotheque").unwrap();
            } else {
                std::fs::create_dir_all(vers.join("build").join("bin")).unwrap();
                std::fs::write(vers.join("build").join("bin").join(PROGRAMME), b"programme").unwrap();
            }
            Ok(())
        })
    }

    fn appareil(&self) -> futures_util::future::BoxFuture<'static, Appareil> {
        let appareil = self.appareil.clone();
        Box::pin(async move { appareil })
    }
}

/// Un ordinateur à qui il manque quelque chose : `code`, ce que rend un programme essayé ; `libre`, la place du disque.
struct Demuni {
    code: i32,
    libre: u64,
}

impl Outils for Demuni {
    fn essayer(
        &self,
        _serveur: &Path,
        _v: Vec<(String, String)>,
    ) -> futures_util::future::BoxFuture<'static, Option<(Option<i32>, String)>> {
        let code = self.code;
        Box::pin(async move { Some((Some(code), String::new())) })
    }

    fn decompresser(
        &self,
        _archive: &Path,
        vers: &Path,
    ) -> futures_util::future::BoxFuture<'static, Result<(), Probleme>> {
        let vers = vers.to_path_buf();
        Box::pin(async move { std::fs::write(vers.join(PROGRAMME), b"programme").map_err(Probleme::interne) })
    }

    fn appareil(&self) -> futures_util::future::BoxFuture<'static, Appareil> {
        Box::pin(async { appareil("win32", "x64", vec![autre(Fabricant::Intel)]) })
    }

    fn libre(&self, _dossier: &Path) -> Option<u64> {
        Some(self.libre)
    }
}

/// Un faux Windows pour Visual C++ : il manque tant que `pose` est faux ; son installation est acceptée ou refusée.
struct FauxWindows {
    pose: Arc<AtomicBool>,
    accepte: bool,
}

impl crate::visual_cpp::Poste for FauxWindows {
    fn manque(&self) -> bool {
        !self.pose.load(Ordering::SeqCst)
    }

    fn signataire(&self, _fichier: &Path) -> futures_util::future::BoxFuture<'static, Option<String>> {
        Box::pin(async { Some("Microsoft Corporation".into()) })
    }

    fn poser(&self, _fichier: &Path) -> futures_util::future::BoxFuture<'static, Option<i32>> {
        let (pose, accepte) = (self.pose.clone(), self.accepte);
        Box::pin(async move {
            pose.store(accepte, Ordering::SeqCst);
            Some(if accepte { 0 } else { 1602 })
        })
    }
}

/// Un ordinateur dont le moteur ne s'ouvre pas tant que Visual C++ n'y est pas.
struct SansVisualCpp {
    demuni: Demuni,
    pose: Arc<AtomicBool>,
}

impl Outils for SansVisualCpp {
    fn essayer(
        &self,
        _serveur: &Path,
        _v: Vec<(String, String)>,
    ) -> futures_util::future::BoxFuture<'static, Option<(Option<i32>, String)>> {
        let essai = if self.pose.load(Ordering::SeqCst) {
            (Some(0), "Available devices:\n  Vulkan0: Intel\n".to_string())
        } else {
            (Some(axolithe_machine::commande::SANS_BIBLIOTHEQUE), String::new())
        };
        Box::pin(async move { Some(essai) })
    }

    fn decompresser(
        &self,
        archive: &Path,
        vers: &Path,
    ) -> futures_util::future::BoxFuture<'static, Result<(), Probleme>> {
        self.demuni.decompresser(archive, vers)
    }

    fn appareil(&self) -> futures_util::future::BoxFuture<'static, Appareil> {
        self.demuni.appareil()
    }
}

/// Le faux serveur de Microsoft est le faux GitHub : il sert le faux fichier à `/files/vc_redist.x64.exe`.
async fn windows_neuf(accepte: bool) -> (tempfile::TempDir, Arc<Builds>, Arc<Verrou<Vec<String>>>) {
    let racine = tempfile::tempdir().unwrap();
    let mut contenus = contenus();
    contenus.insert("vc_redist.x64.exe".into(), b"un faux vc_redist".to_vec());
    let (base, demandes) = github(contenus, false).await;
    let fichier = base.replace("/releases", "/files/vc_redist.x64.exe");
    let pose = Arc::new(AtomicBool::new(false));
    let outils = SansVisualCpp {
        demuni: Demuni {
            code: 0,
            libre: u64::MAX,
        },
        pose: pose.clone(),
    };
    let builds = Builds::new(racine.path().to_path_buf(), base, Arc::new(outils));
    let windows = FauxWindows { pose, accepte };
    let dossier = racine.path().join("attente");
    builds.poser_visual_cpp(crate::visual_cpp::VisualCpp::new(fichier, dossier, Arc::new(windows)));
    (racine, builds, demandes)
}

/// Un Windows neuf n'a pas Visual C++ : Axolithe le pose, puis le même build s'ouvre, sans en télécharger un autre.
#[tokio::test]
async fn sans_visual_c_il_est_pose_puis_le_meme_build_est_essaye() {
    let (racine, builds, demandes) = windows_neuf(true).await;
    let installe = builds.installer("").await.unwrap();
    assert_eq!(installe.id, "vulkan");
    let demandes = demandes.lock().unwrap();
    assert_eq!(demandes.iter().filter(|d| d.ends_with(".zip")).count(), 1);
    assert_eq!(demandes.iter().filter(|d| d.ends_with("vc_redist.x64.exe")).count(), 1);
    assert!(!racine.path().join("attente").exists());
}

/// Refusé à Windows : l'installation s'arrête là et le dit, sans télécharger les autres builds ; rien n'est à reprendre.
#[tokio::test]
async fn visual_c_refuse_l_installation_s_arrete_et_le_dit() {
    let (racine, builds, demandes) = windows_neuf(false).await;
    let refus = builds.installer("").await.unwrap_err().texte();
    assert_eq!(
        refus,
        "Visual C++ n’a pas pu être installé. Acceptez la demande de Windows, puis réessayez."
    );
    let pris = demandes.lock().unwrap().iter().filter(|d| d.ends_with(".zip")).count();
    assert_eq!(pris, 1);
    assert!(racine.path().join("b12110-vulkan").join(PROGRAMME).exists());
}

/// Visual C++ là, une bibliothèque introuvable ne le concerne pas : le build suivant est essayé, rien n'est demandé.
#[tokio::test]
async fn visual_c_present_un_build_sans_sa_bibliotheque_laisse_la_place_au_suivant() {
    let racine = tempfile::tempdir().unwrap();
    let (base, demandes) = github(contenus(), false).await;
    let demuni = Demuni {
        code: axolithe_machine::commande::SANS_BIBLIOTHEQUE,
        libre: u64::MAX,
    };
    let builds = Builds::new(racine.path().to_path_buf(), base, Arc::new(demuni));
    let windows = FauxWindows {
        pose: Arc::new(AtomicBool::new(true)),
        accepte: false,
    };
    let dossier = racine.path().join("attente");
    builds.poser_visual_cpp(crate::visual_cpp::VisualCpp::new(
        String::new(),
        dossier,
        Arc::new(windows),
    ));
    let refus = builds.installer("").await.unwrap_err();
    assert_eq!(refus.code, Code::LlamaAucuneNeFonctionne, "{}", refus.texte());
    assert_eq!(
        demandes.lock().unwrap().iter().filter(|d| d.ends_with(".zip")).count(),
        2
    );
}

/// La place se compte avant : un disque plein ne se découvre pas au milieu d'une décompression, dite « impossible ».
#[tokio::test]
async fn un_disque_presque_plein_est_dit_avant_de_telecharger() {
    let racine = tempfile::tempdir().unwrap();
    let (base, demandes) = github(contenus(), false).await;
    let demuni = Demuni {
        code: 0,
        libre: 20 << 20,
    };
    let builds = Builds::new(racine.path().to_path_buf(), base, Arc::new(demuni));
    let refus = builds.installer("").await.unwrap_err().texte();
    assert!(refus.starts_with("Pas assez de place dans"), "{refus}");
    assert!(refus.contains("20 Mo libres"), "{refus}");
    assert!(!demandes.lock().unwrap().iter().any(|d| d.ends_with(".zip")));
}

#[tokio::test]
async fn sans_internet_c_est_la_connexion_qui_est_dite() {
    let racine = tempfile::tempdir().unwrap();
    let demuni = Demuni {
        code: 0,
        libre: u64::MAX,
    };
    let builds = Builds::new(
        racine.path().to_path_buf(),
        "http://127.0.0.1:9/releases".into(),
        Arc::new(demuni),
    );
    let refus = builds.installer("").await.unwrap_err().texte();
    assert_eq!(
        refus,
        "GitHub ne répond pas à temps : vérifiez la connexion à Internet."
    );
}

/// Le `tar` de Windows lit ses arguments dans la page de code du système : « C:\Users\Dvořák » n'y existe pas partout. Les
/// chemins qu'il reçoit partent du dossier où il tourne.
#[tokio::test]
async fn une_archive_se_decompresse_chez_un_nom_que_la_page_de_code_n_a_pas() {
    let ici = tempfile::tempdir().unwrap();
    let racine = ici.path().join("Dvořák 李明").join("llama.cpp");
    let (archives, vers) = (racine.join("downloads"), racine.join("b1-cpu.unpack"));
    std::fs::create_dir_all(&archives).unwrap();
    std::fs::create_dir_all(&vers).unwrap();
    let archive = archives.join("a.tar.gz");
    std::fs::write(ici.path().join(PROGRAMME), b"programme").unwrap();
    let fait = std::process::Command::new(tar())
        .current_dir(&archives)
        .args(["-czf", "a.tar.gz", "-C", "../../..", PROGRAMME])
        .status()
        .unwrap();
    assert!(fait.success());
    let vue = vue_depuis(&archive, &vers);
    assert_eq!(vue, Path::new("..").join("downloads").join("a.tar.gz"));
    Systeme.decompresser(&archive, &vers).await.unwrap();
    assert_eq!(std::fs::read(vers.join(PROGRAMME)).unwrap(), b"programme");
    // Sur un autre disque, il n'y a pas d'autre chemin.
    if cfg!(windows) {
        let ailleurs = Path::new(r"Q:\x\a.zip");
        assert_eq!(vue_depuis(ailleurs, Path::new(r"R:\y")), ailleurs);
    }
}

fn contenus() -> HashMap<String, Vec<u8>> {
    [
        "llama-b12110-bin-win-cuda-13.4-x64.zip",
        "cudart-llama-bin-win-cuda-13.4-x64.zip",
        "llama-b12110-bin-win-vulkan-x64.zip",
        "llama-b12110-bin-win-cpu-x64.zip",
    ]
    .into_iter()
    .map(|nom| (nom.to_string(), format!("contenu de {nom}").into_bytes()))
    .collect()
}

#[tokio::test]
async fn un_build_qui_ne_voit_pas_la_carte_laisse_la_place_au_suivant() {
    let racine = tempfile::tempdir().unwrap();
    let (base, demandes) = github(contenus(), false).await;
    let outils = Arc::new(Faux {
        appareil: appareil("win32", "x64", vec![nvidia(8.9, [13, 3])]),
        essais: Verrou::new(Vec::new()),
    });
    // Un build d'avant, en usage : il reste.
    let ancien = racine.path().join("b100-cpu");
    std::fs::create_dir_all(&ancien).unwrap();
    std::fs::write(ancien.join(PROGRAMME), b"ancien").unwrap();
    // Deux autres, plus vieux : un modèle ne s'ouvre qu'avec le premier.
    let [utile, dictee, inutile] = ["b90-cpu", "b85-cpu", "b80-cpu"].map(|nom| {
        let dossier = racine.path().join(nom);
        std::fs::create_dir_all(&dossier).unwrap();
        std::fs::write(dossier.join(PROGRAMME), b"ancien").unwrap();
        dossier
    });
    let builds = Builds::new(racine.path().to_path_buf(), base, outils.clone());
    builds.garder(vec![
        utile.join(PROGRAMME).to_string_lossy().into_owned(),
        "C:\\ailleurs\\x.exe".into(),
    ]);
    // La dictée tourne sur un troisième pendant l'installation.
    let en_marche = dictee.join(PROGRAMME).to_string_lossy().into_owned();
    builds.demander_qui_tourne(Arc::new(move || vec![en_marche.clone()]));
    let en_usage = ancien.join(PROGRAMME).to_string_lossy().into_owned();
    let installe = builds.installer(&en_usage).await.unwrap();
    assert_eq!((installe.id.as_str(), installe.tag.as_str()), ("vulkan", "b12110"));
    assert_eq!(
        installe.appareils,
        ["Vulkan0: NVIDIA GeForce RTX 4070 SUPER (12281 MiB)"]
    );
    assert!(installe.chemin.starts_with(racine.path().join("b12110-vulkan")));
    let etat = builds.etat();
    assert_eq!(etat["state"], "done");
    assert_eq!(
        etat["tried"],
        json!([{ "label": "CUDA 13.4", "reason": "il ne voit pas la carte graphique (CUDA absent)" }])
    );
    assert_eq!(etat["result"]["id"], "vulkan");
    // Les bibliothèques CUDA allaient à côté du programme ; le build qui a échoué ne prend plus de place.
    assert!(!racine.path().join("b12110-cuda-13.4").exists());
    assert!(ancien.exists(), "le build en usage reste");
    assert!(utile.exists() && !inutile.exists(), "celui d'un modèle aussi");
    assert!(dictee.exists(), "celui de la dictée en marche aussi");
    assert!(
        std::fs::read_dir(racine.path().join("downloads"))
            .unwrap()
            .next()
            .is_none()
    );
    assert!(builds.possede(&installe.chemin.to_string_lossy()));
    assert!(!builds.possede("C:\\ailleurs\\llama-server.exe"));
    assert!(
        demandes
            .lock()
            .unwrap()
            .iter()
            .any(|d| d == "/files/llama-b12110-bin-win-vulkan-x64.zip")
    );
    // Vérifié de nouveau sans redemander GitHub dans l'heure.
    let avant = demandes.lock().unwrap().len();
    let verifie = builds.verifier(false).await.unwrap();
    assert_eq!(demandes.lock().unwrap().len(), avant);
    assert_eq!(verifie["tag"], "b12110");
    assert_eq!(verifie["candidates"][0]["id"], "cuda-13.4");
}

/// Un ordinateur dont la carte n'est vue que par Vulkan (`Faux`), sur ce faux GitHub.
fn builds_sur(racine: &Path, base: String) -> Arc<Builds> {
    let outils = Arc::new(Faux {
        appareil: appareil("win32", "x64", vec![nvidia(8.9, [13, 3])]),
        essais: Verrou::new(Vec::new()),
    });
    Builds::new(racine.to_path_buf(), base, outils)
}

/// La stable et l'expérimentale, offertes ensemble : celle de nuit la plus récente qui a tout ce qu'il faut ici, et c'est bien
/// celle qui est choisie qui s'installe.
#[tokio::test]
async fn la_stable_et_l_experimentale_sont_offertes_et_celle_qui_est_choisie_s_installe() {
    let racine = tempfile::tempdir().unwrap();
    // La toute dernière n'a pas encore son build CUDA, la suivante pas encore ses bibliothèques ; une plus vieille que la stable.
    let nuits = &[
        ("b12204", "win-cuda"),
        ("b12203", "cudart"),
        ("b12201", ""),
        ("b12199", ""),
        ("b12100", ""),
    ];
    let (base, demandes) = github_et_ses_nuits(contenus(), false, nuits).await;
    let builds = builds_sur(racine.path(), base);
    let offres = builds.offres().await;
    let cuda = [
        "llama-b12110-bin-win-cuda-13.4-x64.zip",
        "cudart-llama-bin-win-cuda-13.4-x64.zip",
    ];
    let taille: usize = cuda.iter().map(|nom| contenus()[*nom].len()).sum();
    assert_eq!(
        offres,
        json!({
            "stable": { "tag": "b12110", "label": "CUDA 13.4", "size": taille, "here": false },
            "experimental": { "tag": "b12201", "label": "CUDA 13.4", "size": taille, "here": false },
            "error": "",
        })
    );
    // Dans l'heure, GitHub n'est pas redemandé.
    let avant = demandes.lock().unwrap().len();
    assert_eq!(builds.offres().await, offres);
    assert_eq!(demandes.lock().unwrap().len(), avant);
    let installe = builds.installer_version("", Some("b12201")).await.unwrap();
    assert_eq!((installe.id.as_str(), installe.tag.as_str()), ("vulkan", "b12201"));
    assert_eq!(
        (&builds.etat()["state"], &builds.etat()["tag"]),
        (&json!("done"), &json!("b12201"))
    );
    // Sans version choisie, la stable, comme avant.
    assert_eq!(builds.installer("").await.unwrap().tag, "b12110");
    assert_eq!(builds.etat().get("tag"), None);
    // Un nom qui n'est pas celui d'une version ne fait ni adresse ni dossier.
    let avant = demandes.lock().unwrap().len();
    for nom in ["", "b", "12201", "b12201/../..", "b12201-cpu"] {
        let refus = builds.installer_version("", Some(nom)).await.unwrap_err();
        assert_eq!(refus.code, Code::LlamaNuitIllisible, "{nom}");
    }
    assert_eq!(demandes.lock().unwrap().len(), avant);
}

/// Ce qui est déjà sur le disque se dit : le reprendre ne télécharge rien.
#[tokio::test]
async fn une_version_deja_la_se_dit() {
    let racine = tempfile::tempdir().unwrap();
    let (base, _) = github_et_ses_nuits(contenus(), false, &[("b12201", "")]).await;
    let builds = builds_sur(racine.path(), base);
    let ici = async || {
        let offres = builds.offres().await;
        [offres["stable"]["here"].clone(), offres["experimental"]["here"].clone()]
    };
    assert_eq!(ici().await, [json!(false), json!(false)]);
    let dossier = racine.path().join("b12110-cuda-13.4");
    std::fs::create_dir_all(&dossier).unwrap();
    std::fs::write(dossier.join(PROGRAMME), b"programme").unwrap();
    assert_eq!(ici().await, [json!(true), json!(false)]);
}

/// Pas d'expérimentale quand rien n'est plus récent que la stable. GitHub qui refuse leur liste est dit, sans cacher la stable
/// ni empêcher de l'installer ; il est redemandé la fois suivante.
#[tokio::test]
async fn sans_experimentale_la_stable_reste() {
    let racine = tempfile::tempdir().unwrap();
    let (base, _) = github_et_ses_nuits(contenus(), false, &[("b12110", ""), ("b12109", "")]).await;
    let offres = builds_sur(racine.path(), base).offres().await;
    assert_eq!((&offres["experimental"], &offres["error"]), (&Value::Null, &json!("")));

    let (base, demandes) = github(contenus(), false).await;
    let builds = builds_sur(racine.path(), base);
    for _ in 0..2 {
        let offres = builds.offres().await;
        assert_eq!(
            (&offres["stable"]["tag"], &offres["experimental"]),
            (&json!("b12110"), &Value::Null)
        );
        assert_eq!(
            offres["error"],
            json!("GitHub répond 404 pour les versions de llama.cpp.")
        );
    }
    let listes = demandes
        .lock()
        .unwrap()
        .iter()
        .filter(|d| d.starts_with("/releases?"))
        .count();
    assert_eq!(listes, 2);
    assert_eq!(builds.installer("").await.unwrap().tag, "b12110");
}

#[tokio::test]
async fn un_fichier_qui_ne_correspond_pas_a_son_empreinte_arrete_l_installation() {
    let racine = tempfile::tempdir().unwrap();
    let (base, _) = github(contenus(), true).await;
    let outils = Arc::new(Faux {
        appareil: appareil("win32", "x64", vec![nvidia(8.9, [13, 3])]),
        essais: Verrou::new(Vec::new()),
    });
    let builds = Builds::new(racine.path().to_path_buf(), base, outils.clone());
    let probleme = builds.installer("").await.unwrap_err();
    assert_eq!(probleme.code, Code::LlamaArretee);
    let texte = probleme.texte();
    assert!(texte.contains("ne correspond pas à l’original"), "{texte}");
    assert!(
        texte.contains("L’installation de llama.cpp b12110 (CUDA 13.4) s’est arrêtée là"),
        "{texte}"
    );
    // Aucun autre build essayé.
    assert!(outils.essais.lock().unwrap().is_empty());
    assert_eq!(builds.etat()["state"], "error");
    assert_eq!(builds.etat()["error"], json!(texte));
}

#[tokio::test]
async fn aucun_build_pour_ce_systeme() {
    let racine = tempfile::tempdir().unwrap();
    let (base, _) = github(contenus(), false).await;
    let outils = Arc::new(Faux {
        appareil: appareil("freebsd", "x64", vec![]),
        essais: Verrou::new(Vec::new()),
    });
    let builds = Builds::new(racine.path().to_path_buf(), base, outils);
    assert_eq!(
        builds.installer("").await.unwrap_err().code,
        Code::LlamaAucunePublication
    );
}

/// Ce qui vient d'être décompressé, tenu un instant par Windows (un antivirus qui le lit) : mis à sa place une fois
/// rendu, et l'attente dite pendant ce temps.
#[cfg(windows)]
#[tokio::test(flavor = "multi_thread")]
async fn un_fichier_tenu_un_instant_prend_sa_place_une_fois_rendu() {
    use std::os::windows::fs::OpenOptionsExt;
    let racine = tempfile::tempdir().unwrap();
    let de = racine.path().join("cudart64_13.dll");
    std::fs::write(&de, b"bibliotheque").unwrap();
    let tenu = std::fs::OpenOptions::new().read(true).share_mode(0).open(&de).unwrap();
    let outils = Arc::new(Faux {
        appareil: appareil("win32", "x64", vec![]),
        essais: Verrou::new(Vec::new()),
    });
    let builds = Builds::new(racine.path().to_path_buf(), "http://127.0.0.1:9".into(), outils);
    builds.poser(&[("step", json!("Décompression (CUDA 13.4)…"))]);
    // Rendu une fois l'attente dite.
    let rendu = {
        let builds = builds.clone();
        tokio::spawn(async move {
            attendre_vu("l'attente dite", || {
                let etape = builds.etat()["step"].clone();
                if etape == "Installation de llama.cpp : en attente que Windows libère ses fichiers…" {
                    Ok(())
                } else {
                    Err(etape)
                }
            })
            .await;
            drop(tenu);
        })
    };
    let vers = racine.path().join("place.dll");
    builds.deplacer(&de, &vers, &Annulation::new()).await.unwrap();
    rendu.await.unwrap();
    assert_eq!(builds.etat()["step"], json!("Décompression (CUDA 13.4)…"));
    assert_eq!(std::fs::read(&vers).unwrap(), b"bibliotheque");
}

/// De faux outils où le build ne voit la carte CUDA que si ses bibliothèques sont à côté de lui.
struct FauxCuda(Faux);

impl Outils for FauxCuda {
    fn essayer(
        &self,
        serveur: &Path,
        _v: Vec<(String, String)>,
    ) -> futures_util::future::BoxFuture<'static, Option<(Option<i32>, String)>> {
        let voit = bibliotheques_presentes(serveur);
        Box::pin(async move {
            Some((
                Some(0),
                if voit {
                    "Available devices:\n  CUDA0: NVIDIA GeForce RTX 4070 SUPER (12281 MiB, 11069 MiB free)\n".into()
                } else {
                    "Available devices:\n".into()
                },
            ))
        })
    }

    fn decompresser(
        &self,
        archive: &Path,
        vers: &Path,
    ) -> futures_util::future::BoxFuture<'static, Result<(), Probleme>> {
        self.0.decompresser(archive, vers)
    }

    fn appareil(&self) -> futures_util::future::BoxFuture<'static, Appareil> {
        self.0.appareil()
    }
}

fn faux_cuda() -> Arc<FauxCuda> {
    Arc::new(FauxCuda(Faux {
        appareil: appareil("win32", "x64", vec![nvidia(8.9, [13, 3])]),
        essais: Verrou::new(Vec::new()),
    }))
}

/// Un build CUDA posé sans ses bibliothèques (`racine/b12110-cuda-13.4`, le programme seul).
fn build_sans_bibliotheques(racine: &Path) -> PathBuf {
    let dossier = racine.join("b12110-cuda-13.4");
    std::fs::create_dir_all(&dossier).unwrap();
    std::fs::write(dossier.join(PROGRAMME), b"programme").unwrap();
    dossier.join(PROGRAMME)
}

/// Un build CUDA sans ses bibliothèques n'est jamais pris pour complet : Axolithe les prend sur la page officielle de
/// sa version (l'empreinte vérifiée), les pose à côté de lui et l'essaie sur la carte ; le moteur réglé est rendu
/// tel quel. Complet, il n'est plus touché.
#[tokio::test]
async fn un_build_incomplet_est_complete_par_ses_bibliotheques_officielles() {
    let racine = tempfile::tempdir().unwrap();
    let (base, demandes) = github(contenus(), false).await;
    let builds = Builds::new(racine.path().to_path_buf(), base, faux_cuda());
    let serveur = build_sans_bibliotheques(racine.path());
    assert_eq!(builds.incomplet(&serveur), Some(("b12110".into(), "13.4".into())));
    assert_eq!(builds.incomplet(Path::new("C:\\ailleurs\\llama-server.exe")), None);
    builds.completer(&serveur, "C:\\regle\\llama-server.exe").await.unwrap();
    assert!(bibliotheques_presentes(&serveur));
    let etat = builds.etat();
    assert_eq!(etat["state"], "done");
    assert_eq!(etat["result"]["enginePath"], "C:\\regle\\llama-server.exe");
    assert_eq!(etat["result"]["tag"], "b12110");
    assert_eq!(etat["result"]["label"], "CUDA 13.4");
    assert_eq!(
        etat["result"]["devices"],
        json!(["CUDA0: NVIDIA GeForce RTX 4070 SUPER (12281 MiB, 11069 MiB free)"])
    );
    let vues = demandes.lock().unwrap().clone();
    assert!(vues.contains(&"/releases/tags/b12110".to_string()));
    assert!(vues.contains(&"/files/cudart-llama-bin-win-cuda-13.4-x64.zip".to_string()));
    assert!(
        !vues.iter().any(|vue| vue.contains("llama-b12110")),
        "le build lui-même n'est pas retéléchargé"
    );
    assert!(
        std::fs::read_dir(racine.path().join("downloads"))
            .unwrap()
            .next()
            .is_none()
    );
    assert_eq!(builds.incomplet(&serveur), None);
    let avant = demandes.lock().unwrap().len();
    builds.completer(&serveur, "C:\\regle\\llama-server.exe").await.unwrap();
    assert_eq!(demandes.lock().unwrap().len(), avant);
}

/// Des bibliothèques dont l'empreinte ne correspond pas ne sont jamais posées ; une version qui n'en publie pas pour ce
/// système le dit.
#[tokio::test]
async fn un_complement_douteux_ou_introuvable_ne_pose_rien() {
    let racine = tempfile::tempdir().unwrap();
    let (base, _) = github(contenus(), true).await;
    let builds = Builds::new(racine.path().to_path_buf(), base, faux_cuda());
    let serveur = build_sans_bibliotheques(racine.path());
    assert!(builds.completer(&serveur, "").await.is_err());
    assert!(!bibliotheques_presentes(&serveur));
    assert_eq!(builds.etat()["state"], "error");
    let sans: HashMap<String, Vec<u8>> = contenus()
        .into_iter()
        .filter(|(nom, _)| !nom.starts_with("cudart"))
        .collect();
    let (base, _) = github(sans, false).await;
    let builds = Builds::new(racine.path().to_path_buf(), base, faux_cuda());
    assert_eq!(
        builds.completer(&serveur, "").await.unwrap_err().texte(),
        "La page officielle de llama.cpp b12110 ne publie pas ses bibliothèques CUDA 13.4 pour ce système : mettez \
         llama.cpp à jour."
    );
    assert_eq!(
        builds.etat()["error"],
        "La page officielle de llama.cpp b12110 ne publie pas ses bibliothèques CUDA 13.4 pour ce système : mettez \
         llama.cpp à jour."
    );
}

/// Installer la version d'un build déjà là sans ses bibliothèques : elles sont téléchargées et posées, le build gardé
/// (avant : essayé tel quel, il ne voyait pas la carte et cédait sa place à Vulkan).
#[tokio::test]
async fn installer_complete_un_build_deja_la_sans_ses_bibliotheques() {
    let racine = tempfile::tempdir().unwrap();
    let (base, demandes) = github(contenus(), false).await;
    let builds = Builds::new(racine.path().to_path_buf(), base, faux_cuda());
    let serveur = build_sans_bibliotheques(racine.path());
    let installe = builds.installer("").await.unwrap();
    assert_eq!(installe.id, "cuda-13.4");
    assert_eq!(installe.chemin, serveur);
    assert!(bibliotheques_presentes(&serveur));
    let vues = demandes.lock().unwrap().clone();
    assert!(vues.contains(&"/files/cudart-llama-bin-win-cuda-13.4-x64.zip".to_string()));
    assert!(!vues.contains(&"/files/llama-b12110-bin-win-cuda-13.4-x64.zip".to_string()));
}
