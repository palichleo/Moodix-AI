//! L'allègement du contexte, côté boucle : ce que coûte chaque passage (`mesure`), lu dans les morceaux du modèle, et
//! le refus d'un modèle dont la fenêtre déborde (`depassement`). Les règles elles-mêmes (ce qu'on retire, ce qu'on
//! garde) sont des fonctions pures, dans `axolithe_agent::compaction`.

pub mod bloc;
pub mod depassement;
pub mod mesure;
