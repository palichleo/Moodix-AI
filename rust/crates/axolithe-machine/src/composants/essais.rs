//! Repris de tests/components.mjs. La ligne « Node.js » n'existe plus : le serveur est Axolithe lui-même.

use std::sync::Mutex;

use super::*;

#[test]
fn les_versions_de_llama_cpp_par_numero_ou_par_commit() {
    let lue = |texte: &str| version_llama(texte).map(|t| (t.version, t.detail));
    assert_eq!(
        lue(
            "ggml_cuda_init: found 1 CUDA devices:\n  Device 0: NVIDIA GeForce RTX 4070, compute capability 8.9\nversion: 6912 (a1b2c3d4e)\nbuilt with MSVC"
        ),
        Some(("b6912".into(), "commit a1b2c3d · NVIDIA GeForce RTX 4070".into()))
    );
    assert_eq!(
        lue("version: 1 (6f3a9f3de)\nbuilt with Clang 18.1.8 for Windows AMD64"),
        Some(("6f3a9f3".into(), "build hors versions publiées".into()))
    );
    assert_eq!(lue("Usage: ollama [command]"), None);
    assert_eq!(
        lue("version: 0.9.0-dev (build 12110, commit cd959bae9)\nbuilt with Clang 20.1.8 for Windows x86_64"),
        Some(("b12110".into(), "0.9.0-dev · commit cd959ba".into()))
    );
    assert_eq!(
        lue("version: 0.9.1 (build 12200)"),
        Some(("b12200".into(), "0.9.1".into()))
    );
}

#[test]
fn les_versions_de_pytorch_et_du_pilote() {
    assert_eq!(version_torch("2.14.0+cu130"), ("2.14.0".into(), "13.0".into(), false));
    assert_eq!(version_torch("2.9.1+cu128"), ("2.9.1".into(), "12.8".into(), false));
    assert_eq!(version_torch("2.9.1+cpu"), ("2.9.1".into(), String::new(), true));
    assert_eq!(
        version_nvidia("NVIDIA GeForce RTX 4070 SUPER, 610.88, 12282\n"),
        Some(Trouvee {
            version: "610.88".into(),
            detail: "NVIDIA GeForce RTX 4070 SUPER · 12 Go".into()
        })
    );
    assert_eq!(version_nvidia(""), None);
}

struct Faux {
    moteur: std::path::PathBuf,
    appels: Mutex<Vec<String>>,
}

impl Lanceur for Faux {
    async fn lancer(
        &self,
        programme: &Path,
        arguments: &[&str],
        _v: &[(String, String)],
        _d: Duration,
    ) -> Option<Reponse> {
        self.appels
            .lock()
            .unwrap()
            .push(programme.to_string_lossy().into_owned());
        if programme == self.moteur {
            return Some(Reponse {
                code: Some(0),
                sortie: "version: 7001 (0123abcd)".into(),
            });
        }
        if arguments.contains(&"-c") {
            return Some(Reponse {
                code: Some(0),
                sortie: r#"{"python":"3.13.14","torch":"2.9.1+cpu","diffusers":"0.41.0","transformers":""}"#.into(),
            });
        }
        None
    }
}

#[tokio::test]
async fn les_lignes_disent_ce_qui_manque_ce_qui_echoue_et_ce_qui_ne_sert_pas() {
    let dossier = tempfile::tempdir().unwrap();
    let moteur = dossier.path().join("llama-server.exe");
    std::fs::write(&moteur, "").unwrap();
    let dossier_python = dossier.path().join("runtime");
    let faux = Faux {
        moteur: moteur.clone(),
        appels: Mutex::new(Vec::new()),
    };
    let entrees = |moteur: Option<std::path::PathBuf>| Entrees {
        moteur: moteur.map(|chemin| (chemin, Vec::new())),
        python: None,
        dossier_python: dossier_python.clone(),
        variables_python: Vec::new(),
    };
    let lignes = versions(&entrees(Some(moteur.clone())), &faux).await;
    assert_eq!(
        lignes.iter().map(|l| l.id.as_str()).collect::<Vec<_>>(),
        ["llama", "nvidia", "python"]
    );
    assert_eq!((lignes[0].version.as_str(), lignes[0].state), ("b7001", Etat::Ok));
    assert_eq!(lignes[1].state, Etat::Off);
    assert_eq!(lignes[2].state, Etat::Missing);
    assert!(lignes[2].detail.contains("le premier « Télécharger » d’un modèle"));
    assert!(
        !faux
            .appels
            .lock()
            .unwrap()
            .iter()
            .any(|appel| appel.to_lowercase().contains("python"))
    );
    let python = dossier_python
        .join("venv")
        .join(if cfg!(windows) { "Scripts" } else { "bin" });
    std::fs::create_dir_all(&python).unwrap();
    std::fs::write(python.join(if cfg!(windows) { "python.exe" } else { "python" }), "").unwrap();
    let lignes = versions(&entrees(None), &faux).await;
    let par_id = |id: &str| lignes.iter().find(|l| l.id == id).unwrap().clone();
    assert_eq!(par_id("llama").state, Etat::Missing);
    assert_eq!(par_id("python").version, "3.13.14");
    assert_eq!(
        (par_id("torch").state, par_id("torch").detail.as_str()),
        (Etat::Error, "Sans CUDA")
    );
    assert_eq!(par_id("diffusers").version, "0.41.0");
    assert_eq!(par_id("transformers").state, Etat::Missing);
}

/// Un build CUDA officiel sans ses bibliothèques (cudart) ne voit aucune carte : sa ligne dit le problème, jamais
/// « prêt » ; avec elles, elle est bonne.
#[tokio::test]
async fn un_build_cuda_sans_ses_bibliotheques_n_est_pas_dit_pret() {
    let dossier = tempfile::tempdir().unwrap();
    let build = dossier.path().join("b13465-cuda-13.5");
    std::fs::create_dir_all(&build).unwrap();
    let moteur = build.join("llama-server.exe");
    std::fs::write(&moteur, "").unwrap();
    let faux = Faux {
        moteur: moteur.clone(),
        appels: Mutex::new(Vec::new()),
    };
    let entrees = Entrees {
        moteur: Some((moteur.clone(), Vec::new())),
        python: None,
        dossier_python: dossier.path().join("runtime"),
        variables_python: Vec::new(),
    };
    let lignes = versions(&entrees, &faux).await;
    assert_eq!(
        (lignes[0].state, lignes[0].detail.as_str(), lignes[0].version.as_str()),
        (
            Etat::Error,
            "Ses bibliothèques CUDA manquent : Axolithe les télécharge au prochain lancement du modèle.",
            "b7001"
        )
    );
    std::fs::write(build.join("cudart64_13.dll"), "").unwrap();
    assert_eq!(versions(&entrees, &faux).await[0].state, Etat::Ok);
}
