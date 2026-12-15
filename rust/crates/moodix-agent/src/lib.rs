//! Moodix, l'agent : le texte envoyé au modèle de chat et ses outils, en fonctions pures (les données entrent, le texte
//! sort ; ni réseau, ni moteur, ni base), et les modèles de chat distants (`distants` : le réseau, le coffre et la
//! base des connexions, derrière l'interface `Fournisseur`). Ce que le modèle lit se construit ici au caractère
//! près comme l'ancien code le construisait (`chatPayload`, `includeTools` de server.mjs ; lib/tool-catalog.mjs et les modules de consignes),
//! et chaque appel du modèle se lit ici dans un type vérifié, ses refus avec les mots d'origine.
//!
//! La boucle d'une demande (le tour, ses états, les effets) vit au-dessus, dans `moodix-boucle` ; `moodix-create`
//! dépend de cette crate pour le catalogue des outils. `textes/` : les consignes lues par les modèles, des fichiers à
//! part, recopiés mot pour mot.
//!
//! Dépend de `moodix-core`, `moodix-store`, `moodix-models` et `moodix-net` (les modèles distants).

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
// Les modèles de chat distants : ChatGPT, Claude, OpenRouter, « Autre service » (étape 6, deuxième partie).
pub mod distants;
