//! Moodix, les moteurs : les programmes qui font le travail, lancés et suivis d'ici (étape 4).
//!
//! Frontière prévue :
//! - `llama` : le llama-server du chat local, son lancement, son état, ses requêtes (lib/engine.mjs,
//!   lib/context-count.mjs) ; il tient `Lieu::ModeleChat`, et sa carte quand il y a des couches.
//! - `python` : le moteur des créations, son environnement et son protocole d'une ligne JSON par demande
//!   (lib/generation-worker.mjs, lib/python-environment.mjs, runner/protocol.py).
//! - `dictee`, `voix` : leurs llama-server à eux (lib/dictation.mjs, lib/voice.mjs).
//!
//! Aujourd'hui : l'état du modèle de chat tel que `/api/status` le dit, et ses réglages (`config.json`) ; le moteur
//! Python (`python`).
//! Dépend de `moodix-core`, `moodix-machine`, `moodix-net` et `moodix-models`.

pub mod etat;
pub mod python;
pub mod reglages;
