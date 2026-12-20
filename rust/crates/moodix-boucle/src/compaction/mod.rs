//! L'allègement du contexte, côté boucle : ce que coûte chaque passage (`mesure`), lu dans les morceaux du modèle.
//! Les règles elles-mêmes (ce qu'on retire, ce qu'on garde) sont des fonctions pures, dans
//! `moodix_agent::compaction`.

pub mod mesure;
