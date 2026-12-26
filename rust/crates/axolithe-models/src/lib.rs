//! Axolithe, les modèles : ce qui est sur le disque, ce que chaque fichier est, où le mettre.
//!
//! - `gguf` : les en-têtes des LLM (lib/gguf.mjs, lib/gguf-layout.mjs, l'en-tête de lib/llm-profiles.mjs).
//! - `fichiers` : ce qu'un fichier de modèle est, et quelle famille il sert (lib/model-files.mjs).
//! - `placement`, `moe`, `profils` : où vont les poids d'un LLM, ce que son architecture demande
//!   (lib/moe-placement.mjs, lib/llm-profiles.mjs).
//! - `faits` : ce que « Vos LLM » dit d'un LLM (lib/llm-facts.mjs).
//! - `conseil` : le LLM conseillé pour cette carte (lib/llm-advice.mjs).
//! - `arbre`, `familles` : les dossiers d'un dossier de modèles, les familles (lib/model-tree.mjs, lib/families.mjs).
//! - `workflows` : les modes de création, leur vérification, leur travail et leur catalogue (lib/native-workflows.mjs).
//! - `effort` : la force de réflexion des modèles dont le gabarit lit `reasoning_effort`.
//! - `reglages` : les mots devinés et la température, réglés pour un LLM.
//! - `registre` : les fichiers des modèles d'une création, vérifiés par leur en-tête (lib/generation-assets.mjs).
//! - `noms` : le nom de chaque réglage tel que la page le montre (public/setting-names.mjs).
//! - `dossiers` : où chaque sorte de fichier est rangée (foldersOf de lib/generation-service.mjs).
//! - `sources` : runner/downloads.json et les licences (lib/model-license-list.mjs).
//! - `telechargements` : les fichiers des modèles livrés (lib/model-downloads.mjs).
//! - `bibliotheque` : « Vos LLM » (lib/models.mjs, lib/relocate.mjs).
//! - `besoin` : la mémoire qu'un modèle demande à ses cartes, comptée par son moteur.
//! - `leger` : ouvrir un modèle sans que l'ordinateur en garde une copie en mémoire vive.
//! - `propose` : le contexte plus petit à proposer quand celui réglé ralentit un modèle.
//! - `copies` : les copies de modèles des versions d'avant, qu'Axolithe n'ouvre plus.
//!
//! - `llama` : les builds officiels de llama.cpp, choisis, téléchargés, vérifiés, essayés (lib/llama-builds.mjs).
//! - `visual_cpp` : Microsoft Visual C++, dont les moteurs ont besoin, posé quand il manque.
//!
//! - `versions` : les versions d'un modèle, celle qui sert, et le workflow fait avec elle (lib/model-versions.mjs).
//!
//! Dépend d'`axolithe-core` et `axolithe-machine`.

pub mod arbre;
pub mod besoin;
pub mod bibliotheque;
pub mod conseil;
pub mod contexte;
pub mod conversion;
pub mod copies;
pub mod dossiers;
pub mod effort;
pub mod faits;
pub mod familles;
pub mod fichiers;
pub mod gguf;
pub mod leger;
pub mod llama;
pub mod moe;
pub mod noms;
pub mod placement;
pub mod profils;
pub mod propose;
pub mod registre;
pub mod reglages;
pub mod sortie;
pub mod sources;
pub mod telechargements;
pub mod versions;
pub mod visual_cpp;
pub mod workflows;
