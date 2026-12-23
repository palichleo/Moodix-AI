//! Les builds officiels de llama.cpp que la dictée et la voix prennent : le plus récent d'un dossier dont le genre
//! convient (lib/dictation.mjs et lib/voice.mjs, `#buildIn`), et les builds de la dictée, faits pour le processeur.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use futures_util::future::BoxFuture;
use moodix_core::Probleme;
use moodix_machine::detection::Appareil;
use moodix_models::llama::{Outils, Systeme, serveur_dans};

use crate::llama::verifier::nom_du_programme;

/// Un build trouvé : son programme, son numéro (`b13010`) et son genre (`cpu`, `cuda-13.4`, `vulkan`…).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Build {
    pub chemin: PathBuf,
    pub tag: String,
    pub genre: String,
}

/// Les genres que chacun prend.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Genres {
    /// `cpu` ou `metal` : le build de la dictée.
    ProcesseurOuMetal,
    /// `cpu` seul.
    Processeur,
    /// `metal` seul (un Mac à puce Apple : son build tourne aussi sur sa carte).
    Metal,
    /// Un build fait pour une carte : `cuda-<version>`, `vulkan`, `rocm…`.
    Carte,
    /// Une carte, ou `metal`.
    CarteOuMetal,
    /// Tous : les moteurs du chat qu'un modèle peut demander (choix.rs).
    Tous,
}

impl Genres {
    fn prend(self, genre: &str) -> bool {
        let genre = genre.to_ascii_lowercase();
        let carte = || {
            genre
                .strip_prefix("cuda-")
                .is_some_and(|version| !version.is_empty() && version.bytes().all(|o| o.is_ascii_digit() || o == b'.'))
                || genre == "vulkan"
                || genre
                    .strip_prefix("rocm")
                    .is_some_and(|reste| reste.bytes().all(|o| o.is_ascii_digit() || o == b'.' || o == b'-'))
        };
        match self {
            Genres::ProcesseurOuMetal => genre == "cpu" || genre == "metal",
            Genres::Processeur => genre == "cpu",
            Genres::Metal => genre == "metal",
            Genres::Carte => carte(),
            Genres::CarteOuMetal => carte() || genre == "metal",
            Genres::Tous => true,
        }
    }
}

/// Le plus récent build de `racine` (`b<numéro>-<genre>`) dont le genre convient et qui a son programme ; à numéro
/// égal, CUDA avant Vulkan.
pub fn build_dans(racine: &Path, genres: Genres) -> Option<Build> {
    builds_dans(racine, genres).into_iter().next()
}

/// Les builds de `racine` dont le genre convient et qui ont leur programme, du plus récent au plus ancien ; à numéro
/// égal, CUDA avant Vulkan.
pub fn builds_dans(racine: &Path, genres: Genres) -> Vec<Build> {
    let Ok(entrees) = std::fs::read_dir(racine) else {
        return Vec::new();
    };
    let mut trouves: Vec<(u64, String, String)> = entrees
        .flatten()
        .filter(|entree| entree.file_type().is_ok_and(|genre| genre.is_dir()))
        .filter_map(|entree| {
            let nom = entree.file_name().to_string_lossy().into_owned();
            let (numero, genre) = nom.strip_prefix(['b', 'B'])?.split_once('-')?;
            let numero: u64 = numero
                .parse()
                .ok()
                .filter(|_| numero.bytes().all(|o| o.is_ascii_digit()))?;
            let genre = genre.to_string();
            (!genre.is_empty() && genres.prend(&genre)).then_some((numero, genre, nom))
        })
        .collect();
    let cuda = |genre: &str| genre.to_ascii_lowercase().starts_with("cuda");
    trouves.sort_by(|a, b| b.0.cmp(&a.0).then(cuda(&b.1).cmp(&cuda(&a.1))));
    trouves
        .into_iter()
        .filter_map(|(numero, genre, nom)| {
            serveur_dans(&racine.join(nom), nom_du_programme(), 3).map(|chemin| Build {
                chemin,
                tag: format!("b{numero}"),
                genre,
            })
        })
        .collect()
}

/// Les builds qui font tourner la dictée et la voix au processeur, dans l'ordre où les essayer : ceux que Moodix a
/// installés pour le chat (`du_chat`), le plus récent puis le précédent, et la copie à part (`a_part`), qu'un ordinateur
/// sans llama.cpp du chat télécharge. Un build fait pour une carte a aussi ce qu'il faut au processeur ; la carte lui est
/// cachée (`environnement::sans_carte`).
pub fn au_processeur(du_chat: &Path, a_part: &Path) -> Vec<Build> {
    builds_dans(du_chat, Genres::Tous)
        .into_iter()
        .filter(|build| {
            ![".unpack", ".libraries", ".parti"]
                .iter()
                .any(|reste| build.genre.ends_with(reste))
        })
        .take(2)
        .chain(builds_dans(a_part, Genres::ProcesseurOuMetal))
        .collect()
}

/// Les outils de l'installation des builds de la dictée : ceux du système, sur un ordinateur vu sans carte (le build
/// du processeur seul ; la carte, quand elle est choisie, prend celui du chat).
pub struct ProcesseurSeul;

impl Outils for ProcesseurSeul {
    fn essayer(
        &self,
        serveur: &Path,
        variables: Vec<(String, String)>,
    ) -> BoxFuture<'static, Option<(Option<i32>, String)>> {
        Systeme.essayer(serveur, variables)
    }

    fn decompresser(&self, archive: &Path, vers: &Path) -> BoxFuture<'static, Result<(), Probleme>> {
        Systeme.decompresser(archive, vers)
    }

    fn appareil(&self) -> BoxFuture<'static, Appareil> {
        let appareil = Systeme.appareil();
        Box::pin(async move {
            Appareil {
                gpus: Vec::new(),
                ..appareil.await
            }
        })
    }
}

pub fn processeur_seul() -> Arc<dyn Outils> {
    Arc::new(ProcesseurSeul)
}

#[cfg(test)]
mod essais {
    use super::*;

    fn build(racine: &Path, nom: &str) {
        let dossier = racine.join(nom);
        std::fs::create_dir_all(&dossier).unwrap();
        std::fs::write(dossier.join(nom_du_programme()), b"").unwrap();
    }

    #[test]
    fn au_processeur_les_builds_du_chat_d_abord() {
        let racine = tempfile::tempdir().unwrap();
        let (chat, a_part) = (racine.path().join("chat"), racine.path().join("a_part"));
        let noms = || -> Vec<String> {
            au_processeur(&chat, &a_part)
                .into_iter()
                .map(|build| build.tag)
                .collect()
        };
        assert!(noms().is_empty());
        build(&a_part, "b12000-cpu");
        assert_eq!(noms(), ["b12000"]);
        for nom in [
            "b12977-cuda-13.5",
            "b13465-cuda-13.5",
            "b13368-vulkan",
            "b13500-cuda-13.5.unpack",
        ] {
            build(&chat, nom);
        }
        assert_eq!(noms(), ["b13465", "b13368", "b12000"]);
    }

    #[test]
    fn le_plus_recent_du_bon_genre_cuda_avant_vulkan() {
        let racine = tempfile::tempdir().unwrap();
        build(racine.path(), "b12000-cpu");
        build(racine.path(), "b12774-vulkan");
        build(racine.path(), "b12774-cuda-13.5");
        build(racine.path(), "b11000-cuda-12.4");
        std::fs::create_dir_all(racine.path().join("b13000-cuda-13.5")).unwrap();
        let carte = build_dans(racine.path(), Genres::Carte).unwrap();
        assert_eq!((carte.tag.as_str(), carte.genre.as_str()), ("b12774", "cuda-13.5"));
        let processeur = build_dans(racine.path(), Genres::ProcesseurOuMetal).unwrap();
        assert_eq!(processeur.tag, "b12000");
        assert!(build_dans(racine.path(), Genres::Metal).is_none());
        assert!(build_dans(&racine.path().join("absent"), Genres::Carte).is_none());
        let tous: Vec<String> = builds_dans(racine.path(), Genres::Tous)
            .into_iter()
            .map(|build| format!("{}-{}", build.tag, build.genre))
            .collect();
        assert_eq!(
            tous,
            ["b12774-cuda-13.5", "b12774-vulkan", "b12000-cpu", "b11000-cuda-12.4"]
        );
    }
}
