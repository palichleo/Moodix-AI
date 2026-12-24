//! La mémoire que le modèle demande à ses cartes, comptée par son moteur avant de l'ouvrir (`sonde.rs`) : à une place, et au
//! plus de places quand il sait en tenir plusieurs (`places.rs`). Entre les deux, seule la conversation s'allonge.
//!
//! `llama-fit-params` ne connaît pas la réserve commune (`--kv-unified`) : à plusieurs places, il compte des conversations
//! séparées. Leur mémoire est juste, pas ses tampons de calcul : 2 209 Mio au lieu des 1 784 d'une place, qui sont ceux que
//! le moteur prend vraiment (24/12, Qwen 4 à 524 288 jetons). Ils sont donc demandés à une place, pour le même contexte.

use futures_util::future::join_all;
use moodix_models::besoin::Mesures;
use moodix_models::moe::TypeContexte;

use super::choix::{AMesurer, Sondes};
use super::environnement::Variables;
use super::places::{self, AU_PLUS};

#[derive(Debug, Clone, Copy, Default)]
pub(super) struct Comptes {
    une: Mesures,
    /// Rien : une seule place. Son moteur ne sait pas en tenir plusieurs, ne l'a pas compté, ou y a échoué.
    au_plus: Option<Mesures>,
}

impl Comptes {
    /// `modele` : ce qu'il y a à compter, à une place ; `genres` : chaque façon de garder la conversation.
    pub async fn demander(
        sondes: &dyn Sondes,
        modele: AMesurer<'_>,
        genres: &[TypeContexte],
        plusieurs: bool,
        variables: &Variables,
    ) -> Self {
        let total = places::total(modele.contexte, AU_PLUS);
        let mut voulues = vec![(modele.contexte, 1)];
        if plusieurs {
            voulues.push((total, AU_PLUS));
        }
        // Un grand contexte ne s'allonge pas : déjà demandé.
        if plusieurs && total != modele.contexte {
            voulues.push((total, 1));
        }
        let demandes: Vec<_> = voulues
            .iter()
            .flat_map(|&(contexte, places)| {
                genres.iter().map(move |genre| AMesurer {
                    contexte,
                    places,
                    genre: *genre,
                    ..modele
                })
            })
            .collect();
        let dites = join_all(demandes.iter().map(|demande| sondes.mesure(demande, variables))).await;
        let toutes = plusieurs && dites.iter().all(Option::is_some);
        let pour = |contexte: u32, places: u16| {
            let mut mesures = Mesures::default();
            for (demande, dite) in demandes.iter().zip(&dites) {
                if (demande.contexte, demande.places) == (contexte, places) {
                    mesures.poser(demande.genre, *dite);
                }
            }
            mesures
        };
        Comptes {
            une: pour(modele.contexte, 1),
            au_plus: toutes.then(|| pour(total, AU_PLUS).avec_les_tampons_de(&pour(total, 1))),
        }
    }

    /// Ce que le modèle demande avec tant de places.
    pub fn a(&self, places: u16) -> Mesures {
        match &self.au_plus {
            Some(au_plus) if places > 1 => {
                let part = f64::from(places - 1) / f64::from(AU_PLUS - 1);
                self.une.vers(au_plus, part)
            }
            Some(_) | None => self.une,
        }
    }

    pub fn a_plusieurs(&self) -> bool {
        self.au_plus.is_some()
    }

    /// Plusieurs places ne tiennent pas : ce démarrage n'en essaie plus.
    pub fn une_seule(&mut self) {
        self.au_plus = None;
    }
}

#[cfg(test)]
mod essais {
    use std::path::Path;
    use std::sync::{Arc, Mutex};

    use futures_util::future::BoxFuture;
    use moodix_models::besoin::Mesure;

    use super::super::sonde::{Aide, Ouverture};
    use super::*;

    /// Compte comme `llama-fit-params` : la conversation suit sa longueur, 63 par place de plus, et des tampons trop grands à
    /// plusieurs places. Retient ce qui lui est demandé.
    #[derive(Default)]
    struct Compteur(Mutex<Vec<(u32, u16)>>);

    impl Sondes for Compteur {
        fn ouvre<'a>(
            &'a self,
            _: &'a Path,
            _: &'a Path,
            _: Option<&'a str>,
            _: &'a Variables,
        ) -> BoxFuture<'a, Ouverture> {
            Box::pin(async { Ouverture::Inconnue })
        }

        fn appareils<'a>(&'a self, _: &'a Path, _: &'a Variables) -> BoxFuture<'a, Option<Vec<String>>> {
            Box::pin(async { None })
        }

        fn aide<'a>(&'a self, _: &'a Path, _: &'a Variables) -> BoxFuture<'a, Option<Arc<Aide>>> {
            Box::pin(async { None })
        }

        fn couches_sur_la_carte<'a>(
            &'a self,
            _: &'a Path,
            _: &'a str,
            _: u32,
            _: &'a str,
            _: &'a Variables,
        ) -> BoxFuture<'a, Option<i64>> {
            Box::pin(async { None })
        }

        fn mesure<'a>(&'a self, demande: &'a AMesurer<'a>, _: &'a Variables) -> BoxFuture<'a, Option<Mesure>> {
            self.0.lock().unwrap().push((demande.contexte, demande.places));
            let (jetons, places) = (f64::from(demande.contexte), f64::from(demande.places));
            Box::pin(async move {
                Some(Mesure {
                    poids: 20_163.0,
                    contexte: jetons / 1024.0 * 13.0 + 63.0 * places,
                    calcul: 1000.0 + jetons / 1024.0 + if places > 1.0 { 425.0 } else { 0.0 },
                })
            })
        }
    }

    #[tokio::test]
    async fn les_tampons_de_plusieurs_places_sont_ceux_d_une() {
        // Un grand contexte sert de réserve : sa demande à une place dit déjà ses tampons. Un plus petit s'allonge.
        for (contexte, total, demandes) in [
            (524_288, 524_288, vec![(524_288, 1), (524_288, 4)]),
            (131_072, 180_224, vec![(131_072, 1), (180_224, 4), (180_224, 1)]),
        ] {
            let compteur = Compteur::default();
            let modele = AMesurer {
                moteur: Path::new("llama-server"),
                modele: "modele.gguf",
                contexte,
                places: 1,
                genre: TypeContexte::F16,
                remplacement: "",
                table: false,
                cartes: 2,
            };
            let genres = [TypeContexte::Q8_0];
            let comptes = Comptes::demander(&compteur, modele, &genres, true, &Variables::default()).await;
            assert_eq!(*compteur.0.lock().unwrap(), demandes);
            let compte = |places| comptes.a(places).de(TypeContexte::Q8_0).unwrap();
            let kio = |jetons: u32| f64::from(jetons) / 1024.0;
            assert_eq!(compte(1).calcul, 1000.0 + kio(contexte));
            for places in 2..=AU_PLUS {
                assert_eq!(compte(places).calcul, 1000.0 + kio(total), "{contexte} à {places}");
                let jetons = places::total(contexte, places);
                let attendu = kio(jetons) * 13.0 + 63.0 * f64::from(places);
                assert!(
                    (compte(places).contexte - attendu).abs() < 0.01,
                    "{contexte} à {places}"
                );
            }
            // Un moteur qui ne sait pas en tenir plusieurs : une seule demande.
            let seul = Compteur::default();
            let comptes = Comptes::demander(&seul, modele, &genres, false, &Variables::default()).await;
            assert_eq!(*seul.0.lock().unwrap(), [(contexte, 1)]);
            assert!(!comptes.a_plusieurs());
        }
    }
}
