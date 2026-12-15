//! Les passages dédiés du modèle de chat : une demande à part de la conversation, avec sa propre consigne, et la
//! lecture de sa réponse. Chaque passage est fait de deux fonctions pures, la demande (le corps envoyé, au caractère
//! près comme l'ancien serveur l'écrivait) et la lecture (vérifiée, refusée avec les mots d'origine) ; l'appel du
//! modèle passe par `Demander`, que la boucle de l'agent et les fournisseurs implémentent.

pub mod arrangeur;
pub mod demande;
pub mod maquette;
pub mod orbite;
pub mod plan;
pub mod refaire;
pub mod refilm;
pub mod scene;
pub mod studio;
pub mod texte;
pub mod titre;
pub mod video;

#[cfg(test)]
pub(crate) mod essais_communs;

pub use demande::{Demander, Echec, EtatModele, Reponse};

/// Les motifs des passages par leur nom, pour les comparer un à un à ceux de JavaScript qu'ils remplacent
/// (rust/outils/comparer-passages.mjs, sur des phrases françaises qui les piègent).
pub fn motifs() -> Vec<(&'static str, &'static regex::Regex)> {
    vec![
        ("titre.image", titre::image()),
        ("titre.reflexion", titre::reflexion()),
        ("titre.annonce", titre::annonce()),
        ("titre.etiquette", titre::etiquette()),
        ("titre.autour_large", titre::autour_large()),
        ("titre.ponctuation_finale", titre::ponctuation_finale()),
        ("titre.autour", titre::autour()),
        ("titre.refus", titre::refus()),
        ("studio.reflexion", studio::reflexion()),
        ("studio.etiquette_prompt", studio::etiquette_prompt()),
        ("lecture.gabarit", arrangeur::lecture::gabarit()),
        ("lecture.secondes_dites", arrangeur::lecture::secondes_dites()),
        ("lecture.nu", arrangeur::lecture::nu()),
        ("lecture.nomme", arrangeur::lecture::nomme()),
        ("lecture.bloc_dit", arrangeur::lecture::bloc_dit()),
        ("video.vue", video::vue()),
        ("video.reprise_d_un_brouillon", video::reprise_d_un_brouillon()),
        ("scene.remplace", scene::remplace()),
        ("scene.fin_de_phrase", scene::fin_de_phrase()),
        ("scene.article", scene::article()),
        ("plan.choisie", plan::choisie()),
        ("plan.separateurs", plan::separateurs()),
        ("demande.uuid", arrangeur::demande::uuid()),
        ("demande.dernier_mot", arrangeur::demande::dernier_mot()),
        ("demande.fin_ponctuee", arrangeur::demande::fin_ponctuee()),
        ("demande.fin_de_phrase", arrangeur::demande::fin_de_phrase()),
        ("bobine.musique", arrangeur::bobine::musique()),
    ]
}
