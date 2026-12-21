//! Ce qu'un llama.cpp installé sait faire, demandé à lui-même sur cette machine, sans charger les poids d'un modèle :
//! - ouvre-t-il ce modèle ? Son `llama-tokenize`, rangé à côté de `llama-server`, lit l'en-tête et le vocabulaire
//!   du modèle (une demi-seconde) et s'arrête en échec sur un modèle qu'il ne sait pas ouvrir. Son journal, écrit en
//!   différé, est parfois coupé par sa fin : ce qui lui manque y est lu quand il le dit, sinon l'architecture du
//!   modèle est cherchée dans sa bibliothèque (`llama.dll`, `libllama.so`), qui nomme toutes celles qu'il connaît ;
//! - voit-il une carte graphique ? `llama-server --list-devices` liste les cartes que ses bibliothèques lui donnent.

use std::path::{Path, PathBuf};
use std::time::Duration;

use moodix_core::{Code, Probleme};

use super::environnement::Variables;

/// Ce que `llama-tokenize` a dit du modèle.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ouverture {
    Oui,
    /// Il ne le lit pas : ce qui lui manque, en mots (« architecture « nemochonk » »).
    Non(String),
    /// Personne ne peut le dire (pas de `llama-tokenize` à côté du moteur, une autre fin) : lancé comme avant.
    Inconnue,
}

/// Le `llama-tokenize` rangé à côté du moteur.
pub fn tokeniseur(moteur: &Path) -> Option<PathBuf> {
    let nom = if cfg!(windows) {
        "llama-tokenize.exe"
    } else {
        "llama-tokenize"
    };
    let chemin = moteur.parent()?.join(nom);
    chemin.is_file().then_some(chemin)
}

/// Ce qui manque au moteur pour lire le modèle, d'après ce qu'il a écrit ; rien quand il n'en dit rien.
pub fn ce_qui_manque(sortie: &str) -> Option<String> {
    let lignes: Vec<String> = sortie.lines().map(String::from).collect();
    let (genre, nom) = moodix_models::profils::inconnu_du_moteur(&lignes)?;
    let code = match genre {
        moodix_models::profils::Inconnu::Architecture => Code::MoteurArchitectureInconnue,
        moodix_models::profils::Inconnu::Decoupage => Code::MoteurDecoupageInconnu,
    };
    Some(Probleme::new(code).avec("nom", nom).texte())
}

/// La bibliothèque de llama.cpp rangée à côté du moteur nomme-t-elle cette architecture ? Rien quand elle n'est pas là.
pub fn connue_du_moteur(moteur: &Path, architecture: &str) -> Option<bool> {
    let dossier = moteur.parent()?;
    let bibliotheques: Vec<PathBuf> = std::fs::read_dir(dossier)
        .ok()?
        .flatten()
        .map(|entree| entree.path())
        .filter(|chemin| {
            let nom = chemin
                .file_name()
                .map(|nom| nom.to_string_lossy().to_ascii_lowercase())
                .unwrap_or_default();
            nom == "llama.dll" || nom.starts_with("libllama.so") || nom == "libllama.dylib"
        })
        .collect();
    if bibliotheques.is_empty() || architecture.is_empty() {
        return None;
    }
    let cherche = architecture.as_bytes();
    Some(bibliotheques.iter().any(|chemin| {
        std::fs::read(chemin).is_ok_and(|octets| octets.windows(cherche.len()).any(|morceau| morceau == cherche))
    }))
}

/// Le moteur ouvre-t-il ce modèle (d'architecture `architecture`, lue dans son en-tête) ? (`llama-tokenize -m
/// <modèle> -p x --ids`, 30 s au plus.)
pub async fn ouvre(moteur: &Path, modele: &Path, architecture: Option<&str>, variables: &Variables) -> Ouverture {
    let Some(tokeniseur) = tokeniseur(moteur) else {
        return Ouverture::Inconnue;
    };
    let modele = modele.to_string_lossy().into_owned();
    // Sans `--log-disable` : c'est son journal qui dit ce qui lui manque.
    let arguments = ["-m", modele.as_str(), "-p", "x", "--ids"];
    let variables = en_texte(variables);
    let reponse =
        moodix_machine::commande::executer(&tokeniseur, &arguments, &variables, Duration::from_secs(30)).await;
    match reponse {
        Some(reponse) if reponse.code == Some(0) => Ouverture::Oui,
        Some(reponse) if reponse.code.is_some() => Ouverture::Non(
            ce_qui_manque(&reponse.sortie)
                .or_else(|| {
                    let architecture = architecture?;
                    (connue_du_moteur(moteur, architecture) == Some(false)).then(|| {
                        Probleme::new(Code::MoteurArchitectureInconnue)
                            .avec("nom", architecture)
                            .texte()
                    })
                })
                .unwrap_or_else(|| Probleme::new(Code::MoteurLectureEchouee).texte()),
        ),
        Some(_) | None => Ouverture::Inconnue,
    }
}

/// Les cartes que le moteur voit (« CUDA0: NVIDIA GeForce RTX 3090 (24575 MiB, 23332 MiB free) ») ; rien quand il
/// ne répond pas (personne ne peut le dire).
pub async fn appareils(moteur: &Path, variables: &Variables) -> Option<Vec<String>> {
    let variables = en_texte(variables);
    let reponse =
        moodix_machine::commande::executer(moteur, &["--list-devices"], &variables, Duration::from_secs(60)).await?;
    // Un programme qui ne connaît pas `--list-devices` (un build trop ancien, un faux) ne dit pas « Available
    // devices » : personne ne peut le dire.
    if !reponse.sortie.to_ascii_lowercase().contains("available devices") {
        return None;
    }
    Some(moodix_models::llama::appareils(&reponse.sortie))
}

fn en_texte(variables: &Variables) -> Vec<(String, String)> {
    variables
        .iter()
        .map(|(nom, valeur)| (nom.clone(), valeur.to_string_lossy().into_owned()))
        .collect()
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn ce_qui_manque_se_dit_en_mots() {
        let sortie = "0.00.28 E llama_model_load: error loading model: unknown model architecture: 'nemochonk'\n\
                      0.00.28 E llama_model_load_from_file_impl: failed to load model";
        assert_eq!(ce_qui_manque(sortie).unwrap(), "architecture « nemochonk »");
        assert_eq!(
            ce_qui_manque("llama_model_load: error loading model: unknown pre-tokenizer type: 'qwen4'").unwrap(),
            "découpage du texte « qwen4 »"
        );
        assert_eq!(ce_qui_manque("error: failed to open file"), None);
    }

    #[test]
    fn l_architecture_est_cherchee_dans_la_bibliotheque_du_moteur() {
        let dossier = tempfile::tempdir().unwrap();
        let moteur = dossier.path().join("llama-server.exe");
        assert_eq!(connue_du_moteur(&moteur, "nemochonk"), None);
        std::fs::write(dossier.path().join("llama.dll"), b"MZ\0qwen4exp\0inkling2_loop\0").unwrap();
        assert_eq!(connue_du_moteur(&moteur, "qwen4exp"), Some(true));
        assert_eq!(connue_du_moteur(&moteur, "nemochonk"), Some(false));
    }

    #[test]
    fn le_tokeniseur_est_cherche_a_cote_du_moteur() {
        let dossier = tempfile::tempdir().unwrap();
        let moteur = dossier.path().join("llama-server.exe");
        assert_eq!(tokeniseur(&moteur), None);
        let nom = if cfg!(windows) {
            "llama-tokenize.exe"
        } else {
            "llama-tokenize"
        };
        std::fs::write(dossier.path().join(nom), b"").unwrap();
        assert_eq!(tokeniseur(&moteur), Some(dossier.path().join(nom)));
    }
}
