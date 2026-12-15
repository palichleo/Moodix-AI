//! Moodix, l'agent : la boucle d'une demande, conduite par le serveur et non plus par la page (étape 6).
//!
//! Frontière prévue (rust/ARCHITECTURE.md, « La boucle de l'agent ») :
//! - `tour` : un tour de conversation, ses états, enregistré avant chaque effet, repris après une coupure ; la
//!   boucle `sendMessage` de public/app.js passe ici.
//! - `requete` : le texte envoyé au modèle, construit au caractère près comme `includeTools` et `chatPayload`
//!   (server.mjs) le font, avec les modules de consignes (lib/model-wording.mjs, lib/native-messages.mjs…).
//! - `outils` : ce que chaque appel d'outil devient (proposition, lecture d'une prise, bobine, avis).
//! - `distants` : ChatGPT, Claude, OpenRouter et les adresses compatibles (lib/chat-model.mjs,
//!   lib/remote-models.mjs, lib/chatgpt.mjs, lib/claude.mjs, lib/openrouter.mjs) ; leurs clés dans le coffre du
//!   système.
//! - `textes/` : les consignes lues par les modèles, des fichiers à part, recopiés mot pour mot.
//!
//! Dépend de `moodix-core`, `moodix-store`, `moodix-engines` et `moodix-create`.

// Les passages dédiés du modèle de chat : des demandes à part, avec leur propre consigne.
pub mod passages;
