//! Ce que le bloc d'une page lue par l'agent (`webfetch`) montre, gardé avec son étape « Lit » (son champ `web`) pour
//! revenir identique après un rechargement et dans une conversation rouverte : l'adresse lue, son site, son titre, le
//! début de son texte, ou l'erreur qui l'a empêchée. Pendant la lecture, seuls l'adresse et le site sont connus.

use serde_json::{Map, Value, json};

use crate::js::espaces_reduits;
use crate::texte::debut;

/// Le début du texte d'une page montré dans son bloc, au plus (en unités UTF-16).
pub const EXTRAIT_MAX: usize = 1500;
/// Un titre, au plus (en unités UTF-16).
pub const TITRE_MAX: usize = 300;
/// Une adresse, au plus (en unités UTF-16).
pub const ADRESSE_MAX: usize = 2000;
/// Une erreur, au plus (en unités UTF-16).
pub const ERREUR_MAX: usize = 500;

/// Une page lue, ou en train de l'être.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PageLue {
    /// L'adresse lue (la finale, après les redirections, une fois la page reçue).
    pub adresse: String,
    /// Son site : l'hôte, sans `www.`.
    pub site: String,
    pub titre: Option<String>,
    /// Le début de son texte, tel que le modèle l'a reçu.
    pub extrait: Option<String>,
    /// L'erreur exacte rendue au modèle, quand la page n'a pas été lue.
    pub erreur: Option<String>,
}

fn texte(valeur: Option<&Value>, max: usize) -> Option<String> {
    valeur
        .and_then(Value::as_str)
        .map(|texte| debut(texte.trim(), max).to_string())
        .filter(|texte| !texte.is_empty())
}

impl PageLue {
    /// Une page tenue dans ses tailles : le titre sur une ligne, l'extrait et l'erreur coupés à leur place.
    pub fn tenue(self) -> PageLue {
        PageLue {
            adresse: debut(&self.adresse, ADRESSE_MAX).to_string(),
            site: debut(&self.site, ADRESSE_MAX).to_string(),
            titre: self
                .titre
                .map(|titre| debut(&espaces_reduits(&titre), TITRE_MAX).to_string())
                .filter(|titre| !titre.is_empty()),
            extrait: self
                .extrait
                .map(|extrait| debut(extrait.trim(), EXTRAIT_MAX).to_string())
                .filter(|extrait| !extrait.is_empty()),
            erreur: self
                .erreur
                .map(|erreur| debut(erreur.trim(), ERREUR_MAX).to_string())
                .filter(|erreur| !erreur.is_empty()),
        }
    }

    /// Telle qu'elle se garde.
    pub fn json(&self) -> Value {
        let mut objet = Map::new();
        objet.insert("adresse".into(), json!(self.adresse));
        objet.insert("site".into(), json!(self.site));
        for (cle, valeur) in [
            ("titre", &self.titre),
            ("extrait", &self.extrait),
            ("erreur", &self.erreur),
        ] {
            if let Some(valeur) = valeur {
                objet.insert(cle.into(), json!(valeur));
            }
        }
        Value::Object(objet)
    }

    /// Relue ; rien quand elle n'a pas sa forme (une adresse et un site au moins).
    pub fn lire(valeur: &Value) -> Option<PageLue> {
        Some(
            PageLue {
                adresse: texte(valeur.get("adresse"), ADRESSE_MAX)?,
                site: texte(valeur.get("site"), ADRESSE_MAX)?,
                titre: texte(valeur.get("titre"), TITRE_MAX),
                extrait: texte(valeur.get("extrait"), EXTRAIT_MAX),
                erreur: texte(valeur.get("erreur"), ERREUR_MAX),
            }
            .tenue(),
        )
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn une_page_lue_se_garde_et_se_relit_tenue_dans_ses_tailles() {
        let page = PageLue {
            adresse: "https://docs.rs/reqwest/".into(),
            site: "docs.rs".into(),
            titre: Some("  reqwest \n - Rust ".into()),
            extrait: Some(format!("# Titre\n\n{}", "é".repeat(3000))),
            erreur: None,
        }
        .tenue();
        assert_eq!(page.titre.as_deref(), Some("reqwest - Rust"));
        assert_eq!(
            page.extrait.as_ref().map(|e| e.encode_utf16().count()),
            Some(EXTRAIT_MAX)
        );
        let json = page.json();
        assert_eq!(json["site"], "docs.rs");
        assert_eq!(json.get("erreur"), None);
        assert_eq!(PageLue::lire(&json), Some(page));
        // En cours de lecture : l'adresse et le site seulement.
        let en_cours = json!({"adresse": "https://a.test/", "site": "a.test"});
        assert_eq!(PageLue::lire(&en_cours).map(|p| p.json()), Some(en_cours));
        // Une erreur, sans titre ni extrait.
        let echec = json!({"adresse": "https://b.test/", "site": "b.test", "erreur": "Request timed out after 30 s"});
        assert_eq!(
            PageLue::lire(&echec).and_then(|p| p.erreur).as_deref(),
            Some("Request timed out after 30 s")
        );
        // Sans adresse ou sans site, ce n'en est pas une.
        assert_eq!(PageLue::lire(&json!({"site": "c.test"})), None);
        assert_eq!(PageLue::lire(&json!({"adresse": "https://c.test/", "site": ""})), None);
    }
}
