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

/// Les résultats d'une recherche gardés, au plus.
pub const RESULTATS_MAX: usize = 25;

/// Un résultat d'une recherche : son adresse, son site, son titre.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Trouve {
    pub adresse: String,
    pub site: String,
    pub titre: Option<String>,
}

/// Une recherche sur le web (`websearch`), gardée avec son étape « Cherche » (son champ `recherche`) : la requête, ses
/// résultats, le début du texte du premier ; ou l'erreur exacte du service de recherche. Pendant la recherche, la
/// requête seule.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Recherche {
    pub requete: String,
    pub resultats: Vec<Trouve>,
    pub extrait: Option<String>,
    pub erreur: Option<String>,
    /// Finie (rien trouvé compris) ; faux pendant qu'elle se fait.
    pub finie: bool,
}

impl Recherche {
    /// Tenue dans ses tailles.
    pub fn tenue(self) -> Recherche {
        let page = |adresse: String, titre: Option<String>| {
            PageLue {
                adresse: adresse.clone(),
                site: String::new(),
                titre,
                ..PageLue::default()
            }
            .tenue()
        };
        Recherche {
            requete: debut(&espaces_reduits(&self.requete), TITRE_MAX).to_string(),
            resultats: self
                .resultats
                .into_iter()
                .filter(|trouve| !trouve.adresse.is_empty() && !trouve.site.is_empty())
                .take(RESULTATS_MAX)
                .map(|trouve| {
                    let tenue = page(trouve.adresse, trouve.titre);
                    Trouve {
                        adresse: tenue.adresse,
                        site: debut(&trouve.site, ADRESSE_MAX).to_string(),
                        titre: tenue.titre,
                    }
                })
                .collect(),
            extrait: self
                .extrait
                .map(|e| debut(e.trim(), EXTRAIT_MAX).to_string())
                .filter(|e| !e.is_empty()),
            erreur: self
                .erreur
                .map(|e| debut(e.trim(), ERREUR_MAX).to_string())
                .filter(|e| !e.is_empty()),
            finie: self.finie,
        }
    }

    /// Telle qu'elle se garde.
    pub fn json(&self) -> Value {
        let mut objet = Map::new();
        objet.insert("requete".into(), json!(self.requete));
        let resultats: Vec<Value> = self
            .resultats
            .iter()
            .map(|trouve| {
                let mut un = json!({"adresse": trouve.adresse, "site": trouve.site});
                if let (Some(titre), Some(objet)) = (&trouve.titre, un.as_object_mut()) {
                    objet.insert("titre".into(), json!(titre));
                }
                un
            })
            .collect();
        objet.insert("resultats".into(), Value::Array(resultats));
        for (cle, valeur) in [("extrait", &self.extrait), ("erreur", &self.erreur)] {
            if let Some(valeur) = valeur {
                objet.insert(cle.into(), json!(valeur));
            }
        }
        objet.insert("finie".into(), json!(self.finie));
        Value::Object(objet)
    }

    /// Relue ; rien sans requête.
    pub fn lire(valeur: &Value) -> Option<Recherche> {
        let resultats = valeur
            .get("resultats")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|un| {
                Some(Trouve {
                    adresse: texte(un.get("adresse"), ADRESSE_MAX)?,
                    site: texte(un.get("site"), ADRESSE_MAX)?,
                    titre: texte(un.get("titre"), TITRE_MAX),
                })
            })
            .collect();
        Some(
            Recherche {
                requete: texte(valeur.get("requete"), TITRE_MAX)?,
                resultats,
                extrait: texte(valeur.get("extrait"), EXTRAIT_MAX),
                erreur: texte(valeur.get("erreur"), ERREUR_MAX),
                finie: valeur.get("finie").and_then(Value::as_bool).unwrap_or(true),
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

    #[test]
    fn une_recherche_se_garde_avec_ses_resultats_et_se_relit() {
        let recherche = Recherche {
            requete: "webview2  avif".into(),
            resultats: (0..30)
                .map(|i| Trouve {
                    adresse: format!("https://s{i}.test/"),
                    site: format!("s{i}.test"),
                    titre: Some(format!("T{i}")),
                })
                .collect(),
            extrait: Some("Le début.".into()),
            erreur: None,
            finie: true,
        }
        .tenue();
        assert_eq!(recherche.requete, "webview2 avif");
        assert_eq!(recherche.resultats.len(), RESULTATS_MAX);
        assert_eq!(Recherche::lire(&recherche.json()), Some(recherche));
        let en_cours = json!({"requete": "x", "resultats": [], "finie": false});
        assert_eq!(Recherche::lire(&en_cours).map(|r| r.json()), Some(en_cours));
        assert_eq!(Recherche::lire(&json!({"resultats": []})), None);
    }
}
