//! Moodix, les modèles : ce qui est sur le disque, ce que chaque fichier est, où le mettre (étape 3).
//!
//! Frontière prévue :
//! - `gguf`, `safetensors` : lecture des en-têtes (lib/gguf.mjs, lib/gguf-layout.mjs, lib/llm-facts.mjs).
//! - `placement` : ce qu'un LLM prend sur la carte et en mémoire (lib/llm-profiles.mjs, lib/moe-placement.mjs).
//! - `bibliotheque` : « Vos LLM » (lib/models.mjs) et les modèles de création, leurs versions, leurs familles
//!   (lib/native-workflows.mjs, lib/model-versions.mjs, lib/families.mjs, lib/generation-assets.mjs).
//! - `telechargements` : les fichiers des modèles, reprenables (lib/model-downloads.mjs), et les builds officiels
//!   de llama.cpp (lib/llama-builds.mjs). Chacun prend sa place dans la file de travail (`Genre::Telechargement`).
//!
//! Dépend de `moodix-core` et `moodix-machine`.
