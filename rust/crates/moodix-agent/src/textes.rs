//! Les textes lus par le modèle de chat, rangés dans `textes/` et recopiés de l'ancien code au caractère près :
//! les verbes et leurs rôles (`tasks.json`, les mots des grands modèles dans `tasks-capable.json`) et les consignes
//! d'un seul tenant (`consignes.json`). Les petits morceaux assemblés avec des valeurs restent dans le code qui les
//! assemble.

use std::sync::OnceLock;

use serde::Deserialize;
use serde_json::{Map, Value};

const TACHES: &str = include_str!("../textes/tasks.json");
const TACHES_CAPABLES: &str = include_str!("../textes/tasks-capable.json");
const CONSIGNES: &str = include_str!("../textes/consignes.json");

/// Les consignes d'un seul tenant, chacune sous son nom (`textes/consignes.json`).
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Consignes {
    /// La ligne que la page met en tête de chaque demande, pour le modèle local (LOCAL_LINE).
    pub ligne_locale: String,
    /// La consigne d'un grand modèle, à la place de cette ligne (CAPABLE_SYSTEM).
    pub consigne_capable: String,
    /// Ajoutée pour un modèle qui ne voit pas les images (BLIND).
    /// Pourquoi cet ordinateur ne crée rien (`{raison}`), quand le modèle n'a donc aucun outil pour créer.
    pub rien_ici: String,
    pub aveugle: String,
    pub carte_capable: String,
    pub studio_capable: String,
    /// Les mots à écrire au-dessus de la carte d'une vidéo (cardBrief, studioBrief de lib/video-brief.mjs).
    pub carte: String,
    pub studio: String,
    /// Après une création qui n'a rien produit, l'Agent éteint : plus aucun outil pour ce message.
    pub echec: String,
    /// La même chose l'Agent allumé : seuls les outils de création sont partis, ceux de l'agent restent.
    pub echec_agent: String,
    pub echec_passe: String,
    pub copies_passees: String,
    pub sans_reponse: String,
    pub serie_faite: String,
    pub suite_non_demandee: String,
    pub prompt_mince: String,
    pub references_non_vues: String,
    /// Ce que la carte d'une vidéo bien plus longue qu'un clip dit (FILM_NOTE).
    pub film: String,
    pub lecture_sortie: String,
    pub lecture_prises_capable: String,
    pub lecture_references: String,
    pub lecture_prises: String,
    /// Ce que dit l’outil à un modèle qui ne voit pas les images : il ne fait que nommer les références.
    pub liste_des_references: String,
    pub note_de_la_liste: String,
    pub references_capable_avant: String,
    pub references_capable_apres: String,
}

// Des fichiers livrés dans le programme, lus par un essai (`les_textes_se_lisent`) : jamais illisibles ici.
#[allow(clippy::expect_used, reason = "fichiers inclus dans le programme, lus par un essai")]
fn lu<T: for<'a> Deserialize<'a>>(cellule: &'static OnceLock<T>, texte: &str) -> &'static T {
    cellule.get_or_init(|| serde_json::from_str(texte).expect("texte livré"))
}

pub fn consignes() -> &'static Consignes {
    static CELLULE: OnceLock<Consignes> = OnceLock::new();
    lu(&CELLULE, CONSIGNES)
}

/// lib/tasks.json : les verbes, dans leur ordre.
pub fn taches() -> &'static Map<String, Value> {
    static CELLULE: OnceLock<Map<String, Value>> = OnceLock::new();
    lu(&CELLULE, TACHES)
}

/// lib/tasks-capable.json : les mots des verbes pour un grand modèle.
pub fn taches_capables() -> &'static Map<String, Value> {
    static CELLULE: OnceLock<Map<String, Value>> = OnceLock::new();
    lu(&CELLULE, TACHES_CAPABLES)
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_textes_se_lisent() {
        assert!(consignes().consigne_capable.starts_with("You are Moodix AI"));
        assert!(taches().contains_key("create_image"));
        assert!(taches_capables().contains_key("create_video"));
    }
}
