//! Une carte qu'un autre programme occupe, quand le modèle de chat s'en ressent : le placement est refait comme si cette
//! carte était vide, et rien n'est dit s'il n'y gagne pas. Ce qu'Axolithe y tient lui-même n'accuse personne.

use std::sync::Arc;

use axolithe_core::{Code, Probleme};
use axolithe_models::placement::{GIO, Memoire, Placement};
use axolithe_models::profils::AUTRES;

/// La part d'une carte que les autres programmes tiennent au moins pour être dits : l'écran et le navigateur en prennent un peu.
const OCCUPEE: f64 = 0.25;

/// Une carte telle que l'utilisateur la connaît, et ce qu'Axolithe y tient en dehors du modèle de chat, en octets (l'infini :
/// personne ne sait).
#[derive(Debug, Clone, PartialEq)]
pub struct Tenue {
    pub nom: String,
    pub a_axolithe: f64,
}

/// Lit la carte donnée (rien : la seule) ; rien quand elle n'est pas connue.
pub type LireTenue = Arc<dyn Fn(Option<&str>) -> Option<Tenue> + Send + Sync>;

/// Ce que l'utilisateur apprend quand `placement` souffre d'un autre programme. `cartes` : celles que le modèle a reçues ;
/// `liberee` : le placement si la carte de ce rang avait tant d'octets libres.
pub(super) fn dire(
    cartes: &[(Option<String>, Memoire)],
    tenue: &LireTenue,
    placement: &Placement,
    liberee: impl Fn(usize, f64) -> Placement,
) -> Option<String> {
    let mut occupees: Vec<(usize, Memoire, String, f64)> = cartes
        .iter()
        .enumerate()
        .filter_map(|(rang, (id, carte))| {
            let tenue = tenue(id.as_deref())?;
            let prise = carte.totale - carte.libre - tenue.a_axolithe;
            (prise >= carte.totale * OCCUPEE).then_some((rang, *carte, tenue.nom, prise))
        })
        .collect();
    occupees.sort_by(|a, b| b.3.total_cmp(&a.3));
    let go = |octets: f64| format!("{:.0}", octets / GIO);
    occupees
        .into_iter()
        .find(|(rang, carte, _, prise)| placement.souffre(&liberee(*rang, carte.libre + prise - AUTRES)))
        .map(|(_, carte, nom, prise)| {
            Probleme::new(Code::MoteurCarteOccupee)
                .avec("carte", nom)
                .avec("prise", go(prise))
                .avec("totale", go(carte.totale))
                .texte()
        })
}

#[cfg(test)]
mod essais {
    use super::*;

    const LENT: Placement = Placement {
        args: Vec::new(),
        prises: Vec::new(),
        dit: String::new(),
        avis: None,
        attendu: None,
        conversation_en_vive: false,
        suite: None,
        couches_gpu: Some(0),
        cartes: None,
        entier: false,
        hors: None,
        ajuste: false,
    };

    fn entier() -> Placement {
        Placement {
            couches_gpu: None,
            entier: true,
            ..LENT
        }
    }

    fn cartes(libres: [f64; 2]) -> Vec<(Option<String>, Memoire)> {
        let carte = |id: &str, totale: f64, libre: f64| {
            let memoire = Memoire {
                totale: totale * GIO,
                libre: libre * GIO,
            };
            (Some(id.to_string()), memoire)
        };
        vec![carte("grande", 24.0, libres[0]), carte("petite", 12.0, libres[1])]
    }

    fn tenue(a_axolithe: f64) -> LireTenue {
        Arc::new(move |id| {
            Some(Tenue {
                nom: if id == Some("grande") {
                    "RTX 3090"
                } else {
                    "RTX 4070 SUPER"
                }
                .to_string(),
                a_axolithe: a_axolithe * GIO,
            })
        })
    }

    #[test]
    fn un_autre_programme_est_dit_quand_c_est_lui_la_cause() {
        let vide_suffit = |place: f64| move |_: usize, libre: f64| if libre >= place * GIO { entier() } else { LENT };
        assert_eq!(
            dire(&cartes([1.0, 11.0]), &tenue(0.0), &LENT, vide_suffit(20.0)).unwrap(),
            "Un autre programme occupe la RTX 3090 (23 Go sur 24) : ce modèle sera plus lent. Fermez-le, puis rouvrez le \
             modèle."
        );
        // La plus prise n'y changerait rien : celle qui compte est dite.
        let petite = |rang: usize, _: f64| if rang == 1 { entier() } else { LENT };
        let dite = dire(&cartes([1.0, 2.0]), &tenue(0.0), &LENT, petite).unwrap();
        assert!(dite.contains("RTX 4070 SUPER (10 Go sur 12)"), "{dite}");
        // Le modèle est trop gros même pour une carte vide.
        assert_eq!(dire(&cartes([1.0, 11.0]), &tenue(0.0), &LENT, vide_suffit(40.0)), None);
        // Il ne souffre de rien.
        assert_eq!(
            dire(&cartes([1.0, 11.0]), &tenue(0.0), &entier(), vide_suffit(20.0)),
            None
        );
        // L'écran et un navigateur.
        assert_eq!(dire(&cartes([20.0, 11.0]), &tenue(0.0), &LENT, vide_suffit(20.0)), None);
    }

    #[test]
    fn ce_qu_axolithe_tient_n_accuse_personne() {
        let toujours = |_: usize, _: f64| entier();
        assert_eq!(dire(&cartes([4.0, 11.0]), &tenue(15.0), &LENT, toujours), None);
        assert_eq!(dire(&cartes([1.0, 1.0]), &tenue(f64::INFINITY), &LENT, toujours), None);
        // Sa part n'est ni dite, ni rendue.
        let rendus = std::cell::Cell::new(0.0);
        let dite = dire(&cartes([2.0, 11.0]), &tenue(3.0), &LENT, |_, libre| {
            rendus.set(libre / GIO);
            entier()
        });
        assert!(dite.unwrap().contains("(19 Go sur 24)"));
        assert_eq!(rendus.get(), 20.0);
    }
}
