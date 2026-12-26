//! Ce que l'étape d'une recherche dans les anciennes conversations (`recall`) garde avec son message : celles trouvées (genre
//! `cherche`, champ `conversations`), ou celle lue (genre `lit`, champ `conversation`).

use serde_json::{Value, json};

use super::passages::Fiche;
use crate::etapes::Genre;
use crate::js::{espaces_reduits, est_uuid};
use crate::texte::debut;

/// Les conversations d'une recherche, au plus.
pub const TROUVEES_MAX: usize = 5;
const TITRE_MAX: usize = 120;
const EXTRAIT_MAX: usize = 300;

/// Une conversation dans une étape : un clic sur son nom l'ouvre. Effacée depuis, elle n'a plus rien à elle.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Vue {
    pub id: String,
    pub titre: String,
    pub le: String,
    pub extrait: String,
}

impl Vue {
    pub fn new(fiche: &Fiche, extrait: &str) -> Vue {
        Vue {
            id: fiche.id.clone(),
            titre: debut(&espaces_reduits(&fiche.titre), TITRE_MAX).to_string(),
            le: fiche.le.clone(),
            extrait: debut(&espaces_reduits(extrait), EXTRAIT_MAX).to_string(),
        }
    }

    pub fn effacee() -> Vue {
        let vide = String::new;
        Vue {
            id: vide(),
            titre: vide(),
            le: vide(),
            extrait: vide(),
        }
    }

    pub fn json(&self) -> Value {
        if self.id.is_empty() {
            return json!({"effacee": true});
        }
        json!({"id": self.id, "titre": self.titre, "le": self.le, "extrait": self.extrait})
    }

    /// Relue ; rien quand elle ne désigne pas une conversation.
    pub fn lire(valeur: &Value) -> Option<Vue> {
        if valeur.get("effacee") == Some(&Value::Bool(true)) {
            return Some(Vue::effacee());
        }
        let texte = |cle: &str| valeur.get(cle).and_then(Value::as_str).unwrap_or_default().to_string();
        let fiche = Fiche {
            id: texte("id"),
            titre: texte("titre"),
            le: crate::instants::date_gardee(valeur.get("le")).unwrap_or_default(),
        };
        est_uuid(&fiche.id).then(|| Vue::new(&fiche, &texte("extrait")))
    }
}

/// Ce que l'étape garde : les conversations trouvées (aucune compris), ou celle qui a été lue.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Anciennes {
    Trouvees(Vec<Vue>),
    Lue(Vue),
}

impl Anciennes {
    pub fn genre(&self) -> Genre {
        match self {
            Anciennes::Trouvees(_) => Genre::Cherche,
            Anciennes::Lue(_) => Genre::Lit,
        }
    }

    /// Le champ de l'étape, et ce qu'il tient.
    pub fn champ(&self) -> (&'static str, Value) {
        match self {
            Anciennes::Trouvees(vues) => ("conversations", vues.iter().map(Vue::json).collect()),
            Anciennes::Lue(vue) => ("conversation", vue.json()),
        }
    }

    /// Relu dans une étape.
    pub fn lire(etape: &Value) -> Option<Anciennes> {
        if let Some(vue) = etape.get("conversation").and_then(Vue::lire) {
            return Some(Anciennes::Lue(vue));
        }
        let vues = etape.get("conversations")?.as_array()?;
        Some(Anciennes::Trouvees(
            vues.iter().filter_map(Vue::lire).take(TROUVEES_MAX).collect(),
        ))
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use crate::etapes::Etape;

    /// La forme que la page attend, à l'octet près, et relue telle quelle ; un champ qui n'est pas celui du genre est laissé.
    #[test]
    fn une_etape_garde_les_conversations_trouvees_ou_celle_lue() {
        let vue = json!({"id": "11111111-2222-4333-8444-555555555555", "titre": "Trouver un logo",
            "le": "2026-10-12T10:00:00.000Z", "extrait": "On garde la lampe"});
        let cherche =
            json!({"genre": "cherche", "ms": 6, "resume": "logo lampe", "conversations": [vue], "appel": "a1"});
        let lit = json!({"genre": "lit", "ms": 2, "resume": "Trouver un logo", "conversation": vue, "appel": "a1"});
        let rien = json!({"genre": "cherche", "ms": 6, "resume": "logo", "conversations": []});
        for etape in [cherche, lit, rien] {
            assert_eq!(Etape::lire(&etape).unwrap().json().to_string(), etape.to_string());
        }
        let melee = json!({"genre": "lit", "ms": 6, "resume": "logo", "conversations": [vue]});
        assert_eq!(Etape::lire(&melee).unwrap().anciennes, None);
        let fausse = json!({"genre": "lit", "ms": 6, "resume": "logo", "conversation": {"id": "../x"}});
        assert_eq!(Etape::lire(&fausse).unwrap().anciennes, None);
    }
}
