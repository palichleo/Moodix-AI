//! Moodix, l'agent : la boucle d'une demande, conduite par le serveur et non plus par la page (étape 6).
//!
//! Frontière prévue (rust/ARCHITECTURE.md, « La boucle de l'agent ») :
//! - `tour` : un tour de conversation, ses états, enregistré avant chaque effet, repris après une coupure ; la
//!   boucle `sendMessage` de public/app.js passe ici.
//! - le texte envoyé au modèle (ci-dessous), construit au caractère près comme `includeTools` et `chatPayload`
//!   (server.mjs) le font.
//! - `distants` : ChatGPT, Claude, OpenRouter et les adresses compatibles ; leurs clés dans le coffre du système.
//! - `textes/` : les consignes lues par les modèles, des fichiers à part, recopiés mot pour mot.
//!
//! Dépend de `moodix-core`, `moodix-store` et `moodix-models`.

// Le texte envoyé au modèle de chat et les outils qu'il reçoit (étape 6, première partie).
pub mod appel;
pub mod appel_refuse;
pub mod avis;
pub mod catalogue;
pub mod citees;
pub mod corps;
pub mod film;
pub mod formulation;
pub mod images;
pub mod json;
pub mod listees;
pub mod motifs;
pub mod politiques;
pub mod prises;
pub mod prompt_mince;
pub mod question;
pub mod references;
pub mod remarques;
pub mod serie;
pub mod sorties;
pub mod suite;
pub mod table;
pub mod textes;
pub mod transcription;
pub mod valeur;

// Les passages dédiés du modèle de chat : des demandes à part, avec leur propre consigne.
pub mod passages;
