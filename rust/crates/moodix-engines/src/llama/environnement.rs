//! Ce que llama-server reçoit en plus de l'environnement du serveur (lib/engine.mjs `nativeEnvironment`, et les
//! variables posées par `start`).

use std::ffi::OsString;
use std::path::{Path, PathBuf};

/// Les variables à poser, dans l'ordre : chacune remplace celle du serveur.
pub type Variables = Vec<(String, OsString)>;

/// Où trouver une variable du serveur (remplacé dans les essais).
pub trait Lire: Fn(&str) -> Option<OsString> {}
impl<F: Fn(&str) -> Option<OsString>> Lire for F {}

fn separateur() -> &'static str {
    if cfg!(windows) { ";" } else { ":" }
}

/// Le dossier du moteur en tête des chemins des bibliothèques, et la bibliothèque CUDA qu'Ollama range à côté de
/// son moteur sans l'ajouter au chemin d'un processus lancé seul.
pub fn natif(moteur: &Path, couches_gpu: i64, lire: &impl Lire) -> Variables {
    let dossier_moteur = moteur.parent().map(Path::to_path_buf).unwrap_or_default();
    let mut dossiers: Vec<PathBuf> = vec![dossier_moteur.clone()];
    let mut variables = Variables::new();
    if couches_gpu > 0 && lire("GGML_BACKEND_PATH").is_none() {
        let nom = if cfg!(windows) {
            "ggml-cuda.dll"
        } else {
            "libggml-cuda.so"
        };
        for sous_dossier in ["cuda_v12", "cuda_v13"] {
            let dossier = dossier_moteur.join(sous_dossier);
            let bibliotheque = dossier.join(nom);
            if std::fs::File::open(&bibliotheque).is_err() {
                continue;
            }
            variables.push(("GGML_BACKEND_PATH".into(), bibliotheque.into_os_string()));
            dossiers.insert(0, dossier);
            break;
        }
    }
    let devant = |valeur: Option<OsString>| -> OsString {
        let mut vus: Vec<String> = Vec::new();
        let existants = valeur
            .map(|valeur| valeur.to_string_lossy().into_owned())
            .unwrap_or_default();
        for morceau in dossiers
            .iter()
            .map(|dossier| dossier.to_string_lossy().into_owned())
            .chain(
                existants
                    .split(separateur())
                    .filter(|morceau| !morceau.is_empty())
                    .map(String::from),
            )
        {
            if !vus.contains(&morceau) {
                vus.push(morceau);
            }
        }
        OsString::from(vus.join(separateur()))
    };
    // Sous Windows, le nom se lit sans tenir compte de la casse (`Path`) : celui du serveur est gardé.
    let nom_du_chemin = if cfg!(windows) {
        std::env::vars_os()
            .map(|(nom, _)| nom.to_string_lossy().into_owned())
            .find(|nom| nom.eq_ignore_ascii_case("path"))
            .unwrap_or_else(|| "PATH".into())
    } else {
        "PATH".into()
    };
    let chemin = devant(lire(&nom_du_chemin));
    variables.push((nom_du_chemin, chemin));
    if cfg!(target_os = "linux") {
        let bibliotheques = devant(lire("LD_LIBRARY_PATH"));
        variables.push(("LD_LIBRARY_PATH".into(), bibliotheques));
    }
    variables
}

/// La valeur d'une variable pour ce lancement : celle posée ici, sinon celle du serveur.
pub fn valeur(variables: &Variables, nom: &str, lire: &impl Lire) -> Option<OsString> {
    variables
        .iter()
        .rev()
        .find(|(cle, _)| cle == nom)
        .map(|(_, valeur)| valeur.clone())
        .or_else(|| lire(nom))
}

/// Pose `nom` quand ni le serveur ni ce lancement ne l'ont (`env.X ??= valeur`).
pub fn par_defaut(variables: &mut Variables, nom: &str, defaut: &str, lire: &impl Lire) {
    if valeur(variables, nom, lire).is_none() {
        variables.push((nom.into(), defaut.into()));
    }
}

/// Pose `nom`, qu'il soit déjà là ou non.
pub fn poser(variables: &mut Variables, nom: &str, valeur: &str) {
    variables.retain(|(cle, _)| cle != nom);
    variables.push((nom.into(), valeur.into()));
}

/// Aucune carte pour ce moteur : « --n-gpu-layers 0 » n'y met aucune couche, mais un build fait pour une carte y ouvre
/// quand même son contexte, quelques centaines de Mo.
pub fn sans_carte(variables: &mut Variables) {
    for (nom, aucune) in [
        ("CUDA_VISIBLE_DEVICES", "-1"),
        ("HIP_VISIBLE_DEVICES", "-1"),
        ("GGML_VK_VISIBLE_DEVICES", ""),
    ] {
        poser(variables, nom, aucune);
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn le_dossier_du_moteur_passe_devant_sans_doublon() {
        let dossier = tempfile::tempdir().unwrap();
        let moteur = dossier.path().join("llama-server");
        let deja = dossier.path().to_string_lossy().into_owned();
        let ailleurs = if cfg!(windows) { "C:\\ailleurs" } else { "/ailleurs" };
        let lire = |nom: &str| {
            (nom.eq_ignore_ascii_case("path") || nom == "LD_LIBRARY_PATH")
                .then(|| OsString::from(format!("{deja}{}{ailleurs}", separateur())))
        };
        let variables = natif(&moteur, 0, &lire);
        let chemin = variables
            .iter()
            .find(|(nom, _)| nom.eq_ignore_ascii_case("path"))
            .unwrap();
        assert_eq!(chemin.1, OsString::from(format!("{deja}{}{ailleurs}", separateur())));
        assert!(variables.iter().all(|(nom, _)| nom != "GGML_BACKEND_PATH"));
    }

    #[test]
    fn la_bibliotheque_cuda_d_ollama_est_donnee_quand_des_couches_vont_sur_la_carte() {
        let dossier = tempfile::tempdir().unwrap();
        let moteur = dossier.path().join("ollama").join("llama-server");
        let cuda = dossier.path().join("ollama").join("cuda_v13");
        std::fs::create_dir_all(&cuda).unwrap();
        let nom = if cfg!(windows) {
            "ggml-cuda.dll"
        } else {
            "libggml-cuda.so"
        };
        std::fs::write(cuda.join(nom), b"").unwrap();
        let rien = |_: &str| None;
        let variables = natif(&moteur, 999, &rien);
        assert_eq!(variables[0].0, "GGML_BACKEND_PATH");
        assert_eq!(variables[0].1, cuda.join(nom).into_os_string());
        let chemin = variables
            .iter()
            .find(|(nom, _)| nom.eq_ignore_ascii_case("path"))
            .unwrap();
        assert!(chemin.1.to_string_lossy().starts_with(&*cuda.to_string_lossy()));
        // Sur le processeur, rien de CUDA.
        assert!(
            natif(&moteur, 0, &rien)
                .iter()
                .all(|(nom, _)| nom != "GGML_BACKEND_PATH")
        );
        let mut posees = Variables::new();
        par_defaut(&mut posees, "LLAMA_ARG_FIT", "off", &rien);
        par_defaut(&mut posees, "LLAMA_ARG_FIT", "on", &rien);
        assert_eq!(posees, vec![("LLAMA_ARG_FIT".to_string(), OsString::from("off"))]);
        let donnee = |nom: &str| (nom == "LLAMA_ARG_FIT").then(|| OsString::from("on"));
        let mut gardee = Variables::new();
        par_defaut(&mut gardee, "LLAMA_ARG_FIT", "off", &donnee);
        assert!(gardee.is_empty());
    }
}
