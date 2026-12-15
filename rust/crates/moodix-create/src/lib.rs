//! Moodix, la création : de la demande à la prise rangée (étape 5).
//!
//! Frontière prévue :
//! - `propositions` : ce qu'un appel d'outil ou le Studio propose, son accord, son exécution, sa reprise
//!   (lib/tool-runtime.mjs, lib/tool-catalog.mjs, lib/remake.mjs, lib/refilm.mjs) ; une création tient sa carte
//!   et le moteur Python dans la file de travail (`Genre::Creation`), annulable.
//! - `service` : le moteur des créations vu d'ici, ses réglages et ses dossiers (lib/generation-service.mjs).
//! - `cloud` : les créations faites par un service distant, leur accord et leur registre (lib/cloud/).
//! - `maquette` : la scène et le guide d'une vidéo (lib/maquette.mjs).
//!
//! Aujourd'hui : les réglages par défaut de la génération. Le moteur Python lui-même (démarrer, créer, annuler,
//! libérer, son état) est `moodix_engines::python::MoteurPython`.
//! Dépend de `moodix-core`, `moodix-store`, `moodix-machine`, `moodix-models`, `moodix-engines` et `moodix-media`.

pub mod reglages;
