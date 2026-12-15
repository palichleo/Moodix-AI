//! Moodix, la machine : ce que l'ordinateur a et ce qu'il fait tourner pour Moodix (étape 3 ; les processus,
//! dès l'étape 4).
//!
//! Frontière prévue :
//! - `cartes` : les cartes graphiques lues (NVIDIA d'abord), leur mémoire libre et prise, le choix de la carte de
//!   chaque moteur (lib/gpu-devices.mjs, lib/system-live.mjs, public/graphics-cards.mjs).
//! - `memoire` : la mémoire vive libre et totale, le disque des modèles.
//! - `processus` : lancer un programme lié à Moodix. Il meurt avec le serveur, même s'il plante : Job Object
//!   « tuer à la fermeture » sous Windows, `PR_SET_PDEATHSIG` et groupe de processus sous Linux, gardien
//!   `moodix garde` sous Mac (rust/ARCHITECTURE.md, « Processus »). Le seul `unsafe` permis vit là, isolé.
//! - `systeme` : choisir un fichier (lib/file-picker.mjs), ouvrir un dossier ou un lien (lib/open-folder.mjs).
//!
//! Ne dépend que de `moodix-core`.
