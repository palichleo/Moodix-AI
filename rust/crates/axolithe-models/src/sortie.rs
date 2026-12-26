//! La plus longue réponse d'un modèle de chat (« Sortie maximale ») : automatique, ou un nombre que l'utilisateur a
//! choisi. Dans les réglages gardés, `maxOutputTokens` : `null` (ou rien) pour automatique, sinon ce nombre.
//!
//! Avant le 23/12, le défaut était un nombre, 4 096, réflexion comprise : une page HTML écrite d'un trait n'y tenait pas.
//! Un 4 096 gardé peut donc être le défaut ou un choix (`bibliotheque::origine` dit quand on le sait).

use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::Value;

use crate::contexte;

/// Ce qu'un utilisateur peut choisir.
pub const MIN: u32 = 128;
pub const MAX: u32 = 32_768;
/// Le plus long qu'une réponse automatique demande : le plafond d'OpenCode 1.x (`OUTPUT_TOKEN_MAX`), qu'OpenCode 2.4.5
/// garde quand un modèle n'annonce pas sa limite (`OUTPUT_TOKEN_FALLBACK`).
pub const MAX_AUTOMATIQUE: u64 = 32_000;
/// La place gardée pour une réponse automatique quand la conversation grandit : 15 % de la fenêtre, comme OpenCode
/// (`RESERVE_SHARE`), jamais moins que l'ancien défaut.
const PART_GARDEE: u64 = 15;
const GARDEE_MIN: u64 = 4_096;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Sortie {
    /// Ce que le contexte laisse, au plus `MAX_AUTOMATIQUE`.
    #[default]
    Automatique,
    /// Le nombre de l'utilisateur, jamais changé.
    Choisie(u32),
}

impl Sortie {
    /// Celle d'une demande : rien pour ce qui n'en est pas une, ou ne tient pas dans `contexte`.
    pub fn recue(valeur: Option<&Value>, contexte: u64) -> Option<Sortie> {
        match valeur {
            None | Some(Value::Null) => Some(Sortie::Automatique),
            Some(donnee) => {
                let nombre = donnee.as_f64()?;
                (nombre.fract() == 0.0 && nombre >= f64::from(MIN) && nombre <= u64::from(MAX).min(contexte) as f64)
                    .then_some(Sortie::Choisie(nombre as u32))
            }
        }
    }

    /// Celle qui était gardée ; abîmée : automatique.
    pub fn relue(valeur: Option<&Value>, contexte: u64) -> Sortie {
        Sortie::recue(valeur, contexte).unwrap_or_default()
    }

    /// Les jetons demandés au modèle, au plus, dans une fenêtre de `fenetre` jetons. Le moteur s'arrête de lui-même au bout
    /// de la fenêtre : ce que la conversation y prend n'a pas à être deviné ici.
    pub fn demandee(self, fenetre: Option<u64>) -> u64 {
        match self {
            Sortie::Choisie(jetons) => u64::from(jetons),
            Sortie::Automatique => fenetre.map_or(MAX_AUTOMATIQUE, |fenetre| fenetre.min(MAX_AUTOMATIQUE)),
        }
    }

    /// Les jetons de la fenêtre que la conversation laisse à la réponse : au-delà, elle est allégée.
    pub fn gardee(self, fenetre: Option<u64>) -> u64 {
        match self {
            Sortie::Choisie(jetons) => u64::from(jetons),
            Sortie::Automatique => {
                let fenetre = fenetre.unwrap_or(u64::from(contexte::MIN));
                (fenetre * PART_GARDEE / 100).clamp(GARDEE_MIN, MAX_AUTOMATIQUE)
            }
        }
    }
}

impl Serialize for Sortie {
    fn serialize<S: Serializer>(&self, ecrivain: S) -> Result<S::Ok, S::Error> {
        match self {
            Sortie::Automatique => ecrivain.serialize_none(),
            Sortie::Choisie(jetons) => ecrivain.serialize_u32(*jetons),
        }
    }
}

impl<'de> Deserialize<'de> for Sortie {
    fn deserialize<D: Deserializer<'de>>(lecteur: D) -> Result<Self, D::Error> {
        Ok(Option::<u32>::deserialize(lecteur)?.map_or(Sortie::Automatique, Sortie::Choisie))
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    #[test]
    fn automatique_s_ecrit_null_et_un_nombre_choisi_ne_bouge_jamais() {
        assert_eq!(json!(Sortie::Automatique), Value::Null);
        assert_eq!(json!(Sortie::Choisie(4096)), json!(4096));
        for sortie in [Sortie::Automatique, Sortie::Choisie(128), Sortie::Choisie(4096)] {
            assert_eq!(serde_json::from_value::<Sortie>(json!(sortie)).unwrap(), sortie);
            assert_eq!(Sortie::recue(Some(&json!(sortie)), 32_768), Some(sortie));
        }
        assert_eq!(Sortie::recue(None, 32_768), Some(Sortie::Automatique));
        for refusee in [json!(127), json!(32_769), json!(4096.5), json!("auto"), json!(-1)] {
            assert_eq!(Sortie::recue(Some(&refusee), 1_048_576), None, "{refusee}");
            assert_eq!(Sortie::relue(Some(&refusee), 1_048_576), Sortie::Automatique);
        }
        for fenetre in [None, Some(32_768), Some(262_144)] {
            assert_eq!(Sortie::Choisie(4096).demandee(fenetre), 4096);
            assert_eq!(Sortie::Choisie(4096).gardee(fenetre), 4096);
        }
    }

    #[test]
    fn automatique_suit_la_fenetre_du_modele() {
        let auto = Sortie::Automatique;
        for (fenetre, demandee, gardee) in [
            (Some(16_384), 16_384, 4_096),
            (Some(32_768), 32_000, 4_915),
            (Some(65_536), 32_000, 9_830),
            (Some(200_000), 32_000, 30_000),
            (Some(1_048_576), 32_000, 32_000),
            (None, 32_000, 4_915),
        ] {
            assert_eq!(
                (auto.demandee(fenetre), auto.gardee(fenetre)),
                (demandee, gardee),
                "{fenetre:?}"
            );
        }
    }
}
