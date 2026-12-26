//! Ce qui est vérifié avant de lancer llama-server (lib/engine.mjs `checkFile`, `#checkEngine`) : des fichiers
//! là et lisibles, un GGUF qui en est un, et un programme qui est bien llama-server.

use std::io::Read;
use std::path::Path;
use std::sync::LazyLock;
use std::time::Duration;

use axolithe_core::{Annulation, Code, Probleme};

use super::environnement::Variables;

/// Le fichier à `chemin` est-il là, lisible (exécutable pour le moteur hors Windows), et un GGUF quand `gguf` ?
pub fn fichier(chemin: &str, etiquette: &str, gguf: bool) -> Result<(), Probleme> {
    let avec = |code: Code| Probleme::new(code).avec("etiquette", etiquette).avec("chemin", chemin);
    if chemin.is_empty() || !Path::new(chemin).is_absolute() {
        return Err(avec(Code::MoteurCheminAbsolu));
    }
    let lisible = std::fs::metadata(chemin)
        .ok()
        .filter(std::fs::Metadata::is_file)
        .filter(|_| std::fs::File::open(chemin).is_ok());
    let Some(infos) = lisible else {
        return Err(avec(Code::MoteurFichierIntrouvable));
    };
    if !gguf && !executable(&infos) {
        return Err(avec(if cfg!(target_os = "linux") {
            Code::MoteurNonExecutable
        } else {
            Code::MoteurFichierIntrouvable
        }));
    }
    if !gguf {
        return Ok(());
    }
    let extension = Path::new(chemin).extension().and_then(|extension| extension.to_str());
    if !extension.is_some_and(|extension| extension.eq_ignore_ascii_case("gguf")) {
        return Err(avec(Code::MoteurGgufAttendu));
    }
    let mut debut = [0u8; 4];
    let lu = std::fs::File::open(chemin).and_then(|mut fichier| fichier.read_exact(&mut debut));
    if lu.is_err() || &debut != b"GGUF" {
        return Err(avec(Code::MoteurGgufInvalide));
    }
    Ok(())
}

#[cfg(unix)]
fn executable(infos: &std::fs::Metadata) -> bool {
    use std::os::unix::fs::PermissionsExt;
    infos.permissions().mode() & 0o111 != 0
}

#[cfg(not(unix))]
fn executable(_infos: &std::fs::Metadata) -> bool {
    true
}

/// Le programme du moteur, tel que l'utilisateur le choisit.
pub fn nom_du_programme() -> &'static str {
    if cfg!(windows) {
        "llama-server.exe"
    } else {
        "llama-server"
    }
}

/// Ce que llama-server répond à `--version`, ou rien quand il ne dit rien à temps (le lancement le dira). Un autre
/// programme d'un dossier de llama.cpp, un lanceur, Ollama… est nommé pour ce qu'il est : il échouerait plus tard
/// sur ses propres arguments (« unknown command '-m' »).
pub async fn moteur(chemin: &str, variables: &Variables, arret: &Annulation) -> Result<String, Probleme> {
    let variables: Vec<(String, String)> = variables
        .iter()
        .map(|(nom, valeur)| (nom.clone(), valeur.to_string_lossy().into_owned()))
        .collect();
    let reponse = tokio::select! {
        reponse = axolithe_machine::commande::executer(chemin, &["--version"], &variables, Duration::from_secs(15)) => reponse,
        () = arret.annulee() => return Err(Probleme::new(Code::MoteurDemarrageInterrompu)),
    };
    let Some(reponse) = reponse.filter(|reponse| reponse.code.is_some()) else {
        return Ok(String::new());
    };
    let sortie: String = reponse.sortie.chars().take(4000).collect();
    if dit_sa_version(&sortie) {
        return Ok(sortie);
    }
    let nom = Path::new(chemin)
        .file_name()
        .map(|nom| nom.to_string_lossy().into_owned())
        .unwrap_or_default();
    let dit = sortie.lines().map(str::trim).find(|ligne| !ligne.is_empty());
    Err(match dit {
        Some(dit) => Probleme::new(Code::MoteurPasLlamaServerRepond)
            .avec("nom", nom)
            .avec("dit", crate::texte::debut(dit, 160))
            .avec("programme", nom_du_programme()),
        None => Probleme::new(Code::MoteurPasLlamaServerMuet)
            .avec("nom", nom)
            .avec("programme", nom_du_programme()),
    })
}

fn dit_sa_version(sortie: &str) -> bool {
    static MOTIF: LazyLock<Option<regex::Regex>> = LazyLock::new(|| regex::Regex::new(r"(?i)\bversion:\s*\d+").ok());
    MOTIF.as_ref().is_some_and(|motif| motif.is_match(sortie))
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_fichiers_sont_nommes_par_ce_qui_ne_va_pas() {
        let dossier = tempfile::tempdir().unwrap();
        let texte = |chemin: &str, gguf: bool| fichier(chemin, "Modèle", gguf).unwrap_err().texte();
        assert_eq!(
            texte("modele.gguf", true),
            "Modèle : indique un chemin absolu vers le fichier."
        );
        let absent = dossier.path().join("absent.gguf");
        assert_eq!(
            texte(&absent.to_string_lossy(), true),
            format!("Modèle introuvable ou inaccessible : {}", absent.display())
        );
        let bin = dossier.path().join("modele.bin");
        std::fs::write(&bin, b"GGUF").unwrap();
        assert_eq!(
            texte(&bin.to_string_lossy(), true),
            "Modèle : un fichier .gguf est attendu."
        );
        let faux = dossier.path().join("faux.gguf");
        std::fs::write(&faux, b"PK\x03\x04").unwrap();
        assert_eq!(
            texte(&faux.to_string_lossy(), true),
            "Modèle : le fichier n’est pas un GGUF valide."
        );
        let vrai = dossier.path().join("vrai.GGUF");
        std::fs::write(&vrai, b"GGUF\x03\0\0\0").unwrap();
        assert!(fichier(&vrai.to_string_lossy(), "Modèle", true).is_ok());
    }

    #[test]
    fn la_version_se_reconnait() {
        assert!(dit_sa_version(
            "ggml_cuda_init: found 1 CUDA devices\nversion: 6912 (a1b2c3d)\nbuilt with MSVC"
        ));
        assert!(dit_sa_version("Version: 1 (fake)"));
        assert!(!dit_sa_version("error: unknown command '--version'"));
    }
}
