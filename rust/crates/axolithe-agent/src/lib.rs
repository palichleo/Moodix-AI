//! Axolithe, l'agent : le texte envoyé au modèle de chat et ses outils, en fonctions pures (les données entrent, le texte
//! sort ; ni réseau, ni moteur, ni base). Ce que le modèle lit se construit ici au caractère près comme l'ancien code
//! le construisait (`chatPayload`, `includeTools` de server.mjs ; lib/tool-catalog.mjs et les modules de consignes),
//! et chaque appel du modèle se lit ici dans un type vérifié, ses refus avec les mots d'origine.
//!
//! La boucle d'une demande (le tour, ses états, les effets) vit au-dessus, dans `axolithe-boucle` ; `axolithe-create`
//! dépend de cette crate pour le catalogue des outils. `textes/` : les consignes lues par les modèles, des fichiers à
//! part, recopiés mot pour mot.
//!
//! Dépend d'`axolithe-core`, `axolithe-store` et `axolithe-models`. Les modèles distants : `axolithe-distants`.

// Le texte envoyé au modèle de chat et les outils qu'il reçoit (étape 6, première partie).
pub mod appel;
pub mod appel_en_texte;
pub mod avis;
pub mod camera;
pub mod catalogue;
pub mod chaque_fichier;
pub mod choix;
pub mod citees;
pub mod compaction;
pub mod corps;
pub mod creation;
pub mod directeur;
pub mod film;
pub mod formulation;
pub mod garde;
pub mod images;
pub mod json;
pub mod listees;
pub mod longueur;
pub mod motifs;
pub mod politiques;
pub mod prises;
pub mod prompt_mince;
pub mod question;
pub mod rappels;
pub mod references;
pub mod reflexion;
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
