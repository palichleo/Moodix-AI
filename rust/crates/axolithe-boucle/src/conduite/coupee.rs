//! Une réponse coupée (« length ») : par quoi, et ce qui en est dit. Un appel d'outil coupé n'est jamais lancé, ni gardé.

use axolithe_core::{Code, Probleme};
use axolithe_models::sortie::Sortie;

use crate::contexte::VueDuModele;

/// Ce qui l'a arrêtée, et son nombre de jetons.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Limite {
    /// Le nombre gardé dans les réglages du modèle.
    Reglage(u64),
    /// La fenêtre du modèle, pleine.
    Contexte(u64),
    /// Le plus long qu'une réponse automatique demande.
    Plafond(u64),
    /// Celle d'un service en ligne : Axolithe ne lui en donne pas (`axolithe_distants`), la sienne ne se dit pas.
    Service,
}

/// `ecrits` : les jetons que le modèle dit avoir écrits. Moins que demandé : c'est la fenêtre qui a manqué.
fn limite(vue: &VueDuModele, ecrits: Option<u64>) -> Limite {
    if !vue.local {
        return Limite::Service;
    }
    let demandee = vue.sortie.demandee(vue.fenetre);
    let atteinte = ecrits.is_none_or(|ecrits| ecrits >= demandee);
    match (vue.sortie, vue.fenetre) {
        (_, Some(fenetre)) if !atteinte => Limite::Contexte(fenetre),
        (Sortie::Choisie(jetons), _) => Limite::Reglage(u64::from(jetons)),
        // Une fenêtre plus petite que le plafond se remplit toujours la première.
        (Sortie::Automatique, Some(fenetre)) if fenetre <= demandee => Limite::Contexte(fenetre),
        (Sortie::Automatique, _) => Limite::Plafond(demandee),
    }
}

/// Alléger la conversation lui rendrait de la place.
pub(super) fn contexte_plein(vue: &VueDuModele, ecrits: Option<u64>) -> bool {
    matches!(limite(vue, ecrits), Limite::Contexte(_))
}

fn dite(limite: Limite, codes: [Code; 4]) -> Probleme {
    let [reglage, contexte, plafond, service] = codes;
    let (code, n) = match limite {
        Limite::Reglage(n) => (reglage, n),
        Limite::Contexte(n) => (contexte, n),
        Limite::Plafond(n) => (plafond, n),
        Limite::Service => return Probleme::new(service),
    };
    Probleme::new(code).avec("n", axolithe_models::placement::milliers(n as f64))
}

/// Un appel d'outil coupé.
pub(super) fn appel(vue: &VueDuModele, ecrits: Option<u64>) -> Probleme {
    dite(
        limite(vue, ecrits),
        [
            Code::BoucleAppelCoupe,
            Code::BoucleAppelCoupeContexte,
            Code::BoucleAppelCoupePlafond,
            Code::BoucleAppelCoupeEnLigne,
        ],
    )
}

/// Un texte coupé : la ligne sous le message.
pub(super) fn reponse(vue: &VueDuModele, ecrits: Option<u64>) -> Probleme {
    dite(
        limite(vue, ecrits),
        [
            Code::BoucleReponseCoupee,
            Code::BoucleReponseCoupeeContexte,
            Code::BoucleReponseCoupeePlafond,
            Code::BoucleReponseCoupeeEnLigne,
        ],
    )
}

#[cfg(test)]
mod essais {
    use super::*;
    use axolithe_agent::formulation::Formulation;

    fn vue(local: bool, sortie: Sortie, fenetre: Option<u64>) -> VueDuModele {
        VueDuModele {
            formulation: Formulation::de(None),
            local,
            vision: false,
            copies: true,
            sortie,
            fenetre,
            nom: "m".into(),
            fournisseur: crate::accords::Fournisseur::local(),
        }
    }

    #[test]
    fn ce_qui_a_coupe_est_dit_exactement() {
        let (auto, choisie) = (Sortie::Automatique, Sortie::Choisie(4096));
        for (local, sortie, fenetre, ecrits, attendu) in [
            (true, choisie, Some(32_768), Some(4096), Limite::Reglage(4096)),
            (true, choisie, Some(32_768), None, Limite::Reglage(4096)),
            // Un nombre choisi, mais la conversation prenait déjà presque tout.
            (true, choisie, Some(32_768), Some(900), Limite::Contexte(32_768)),
            (true, auto, Some(32_768), Some(20_000), Limite::Contexte(32_768)),
            (true, auto, Some(16_384), None, Limite::Contexte(16_384)),
            (true, auto, Some(262_144), Some(32_000), Limite::Plafond(32_000)),
            (true, auto, Some(262_144), Some(31_000), Limite::Contexte(262_144)),
            (false, auto, Some(200_000), Some(64_000), Limite::Service),
        ] {
            let vue = vue(local, sortie, fenetre);
            assert_eq!(limite(&vue, ecrits), attendu, "{sortie:?} {fenetre:?} {ecrits:?}");
            assert_eq!(contexte_plein(&vue, ecrits), matches!(attendu, Limite::Contexte(_)));
        }
        let coupe = vue(true, auto, Some(32_768));
        assert_eq!(appel(&coupe, Some(20_000)).code, Code::BoucleAppelCoupeContexte);
        assert!(
            reponse(&vue(true, choisie, None), None)
                .texte()
                .contains("« Automatique »")
        );
    }
}
