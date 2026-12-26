//! Ce que le moteur dit d'une création en chemin : une étape, ou un aperçu de l'image. La barre et le temps attendu se
//! comptent dans `axolithe-create` (`durees`).

use base64::Engine;
use serde_json::Value;

/// Le plus gros aperçu accepté, une fois décodé.
const APERCU_MAX: usize = 2 * 1024 * 1024;

/// Ce que le moteur dit en chemin.
#[derive(Debug, Clone, PartialEq)]
pub enum Progression {
    /// Une étape, un pas, telle que le moteur la dit.
    Etape(Value),
    /// L'image en cours : un JPEG.
    Apercu { octets: Vec<u8>, mime: &'static str },
}

/// Ce que le moteur dit en chemin, lu : un aperçu doit être un vrai JPEG d'une taille raisonnable, sinon il est
/// laissé (`None`) ; le reste passe tel quel.
pub fn lire_progression(donnees: Value) -> Option<Progression> {
    let Some(apercu) = donnees.as_object().and_then(|objet| objet.get("preview")) else {
        return Some(Progression::Etape(donnees));
    };
    let texte = apercu.get("data").and_then(Value::as_str)?;
    if apercu.get("mime").and_then(Value::as_str) != Some("image/jpeg") || texte.len() > APERCU_MAX / 3 * 4 {
        return None;
    }
    let octets = base64::engine::general_purpose::STANDARD.decode(texte).ok()?;
    if octets.len() < 4 || octets[..3] != [0xff, 0xd8, 0xff] {
        return None;
    }
    Some(Progression::Apercu {
        octets,
        mime: "image/jpeg",
    })
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    #[test]
    fn un_apercu_doit_etre_un_vrai_jpeg() {
        let jpeg = base64::engine::general_purpose::STANDARD.encode([0xff, 0xd8, 0xff, 0xe0, 1, 2]);
        assert_eq!(
            lire_progression(json!({ "preview": { "mime": "image/jpeg", "data": jpeg } })),
            Some(Progression::Apercu {
                octets: vec![0xff, 0xd8, 0xff, 0xe0, 1, 2],
                mime: "image/jpeg"
            })
        );
        let png = base64::engine::general_purpose::STANDARD.encode([0x89, b'P', b'N', b'G']);
        assert_eq!(
            lire_progression(json!({ "preview": { "mime": "image/jpeg", "data": png } })),
            None
        );
        assert_eq!(
            lire_progression(json!({ "preview": { "mime": "image/png", "data": jpeg } })),
            None
        );
        assert_eq!(lire_progression(json!({ "preview": null })), None);
        let etape = json!({ "stage": "decoding", "step": 1 });
        assert_eq!(lire_progression(etape.clone()), Some(Progression::Etape(etape)));
    }
}
