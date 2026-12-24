//! Les phrases dites à l'utilisateur, lues dans `textes/fr.toml` (compilé dans le programme). Une autre langue
//! sera un autre fichier, avec les mêmes clés.

use std::collections::BTreeMap;
use std::sync::OnceLock;

use crate::erreur::Code;

const FRANCAIS: &str = include_str!("../textes/fr.toml");

fn table() -> &'static BTreeMap<String, String> {
    static TABLE: OnceLock<BTreeMap<String, String>> = OnceLock::new();
    // Le fichier est vérifié par les essais (chaque code a sa phrase) : illisible, aucune phrase, et la clé est dite.
    TABLE.get_or_init(|| toml::from_str(FRANCAIS).unwrap_or_default())
}

/// La phrase de `code`, ses `{nom}` remplacés par `valeurs`. Sans phrase (ce que les essais empêchent), sa clé.
pub fn texte(code: Code, valeurs: &[(&'static str, String)]) -> String {
    let Some(modele) = table().get(code.cle()) else {
        return code.cle().to_string();
    };
    let mut phrase = modele.clone();
    for (nom, valeur) in valeurs {
        phrase = phrase.replace(&format!("{{{nom}}}"), valeur);
    }
    phrase
}

/// Une même raison dans ses deux langues : ce que le modèle en lit, en anglais, et la courte phrase que l'utilisateur en lit. Elle
/// ne se fait que des deux ensemble.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Raison {
    pub au_modele: String,
    pub a_l_utilisateur: String,
}

impl Raison {
    pub fn new(code: Code, valeurs: &[(&'static str, String)], au_modele: impl Into<String>) -> Self {
        Raison {
            au_modele: au_modele.into(),
            a_l_utilisateur: texte(code, valeurs),
        }
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    fn lue() -> BTreeMap<String, String> {
        toml::from_str(FRANCAIS).expect("textes/fr.toml se lit")
    }

    #[test]
    fn chaque_code_a_sa_phrase_et_chaque_phrase_son_code() {
        let phrases = lue();
        for code in Code::TOUS {
            assert!(phrases.contains_key(code.cle()), "pas de phrase pour {}", code.cle());
        }
        for cle in phrases.keys() {
            assert!(
                Code::TOUS.iter().any(|code| code.cle() == cle),
                "phrase sans code : {cle}"
            );
        }
    }

    #[test]
    fn les_accolades_ne_servent_qu_aux_valeurs() {
        for (cle, phrase) in lue() {
            let mut reste = phrase.as_str();
            while let Some(debut) = reste.find('{') {
                let fin = reste[debut..].find('}').map(|fin| debut + fin);
                let nom = fin.map(|fin| &reste[debut + 1..fin]);
                assert!(
                    nom.is_some_and(|nom| !nom.is_empty() && nom.chars().all(|c| c.is_ascii_lowercase() || c == '_')),
                    "accolade mal fermée dans {cle}"
                );
                reste = &reste[fin.unwrap_or(reste.len()) + 1..];
            }
        }
    }

    #[test]
    fn les_valeurs_remplacent_leur_nom() {
        let phrase = texte(Code::PortOccupe, &[("port", "8787".into())]);
        assert!(phrase.starts_with("Le port 8787 est déjà utilisé."));
    }
}
