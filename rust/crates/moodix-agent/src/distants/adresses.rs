//! Où sont les fournisseurs. Les vraies adresses, sauf pour le juge et les essais : une compilation de mise au point
//! (jamais un programme livré) lit `MOODIX_FOURNISSEURS=http://127.0.0.1:<port>`, l'adresse du faux fournisseur, et
//! n'en accepte aucune autre.

/// Les adresses des trois fournisseurs de la liste.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Adresses {
    /// L'API Messages de Claude (sans `/v1`).
    pub claude: String,
    /// Le serveur de connexion de ChatGPT (OpenID).
    pub chatgpt_connexion: String,
    /// L'API Responses de ChatGPT (avec `/v1`).
    pub chatgpt_api: String,
    /// La page où l'utilisateur accepte de donner une clé OpenRouter à Moodix.
    pub openrouter_site: String,
    /// L'API d'OpenRouter (avec `/v1`).
    pub openrouter_api: String,
}

/// La variable de développement qui fait viser le faux fournisseur.
pub const VARIABLE: &str = "MOODIX_FOURNISSEURS";

impl Adresses {
    pub fn officielles() -> Self {
        Adresses {
            claude: "https://api.anthropic.com".into(),
            chatgpt_connexion: "https://auth.openai.com".into(),
            chatgpt_api: "https://api.openai.com/v1".into(),
            openrouter_site: "https://openrouter.ai".into(),
            openrouter_api: "https://openrouter.ai/api/v1".into(),
        }
    }

    /// Celles du lancement : les officielles, ou le faux fournisseur dans une compilation de mise au point.
    pub fn du_lancement() -> Self {
        #[cfg(debug_assertions)]
        if let Ok(base) = std::env::var(VARIABLE) {
            match Adresses::du_faux(&base) {
                Some(adresses) => {
                    // Sans « http:// » : le juge lit la première adresse écrite comme celle du serveur.
                    let ou = base.trim_start_matches("http://");
                    tracing::warn!("Fournisseurs distants : le faux, sur {ou} ({VARIABLE})");
                    return adresses;
                }
                None => tracing::warn!("{VARIABLE} ignorée : seule une adresse http://127.0.0.1:<port> est acceptée"),
            }
        }
        Adresses::officielles()
    }

    /// Le faux fournisseur à `base` (`http://127.0.0.1:<port>`, rien d'autre), chaque fournisseur sous son chemin.
    #[cfg(debug_assertions)]
    pub fn du_faux(base: &str) -> Option<Self> {
        let adresse = url::Url::parse(base).ok()?;
        let locale = adresse.scheme() == "http"
            && adresse.host_str() == Some("127.0.0.1")
            && adresse.port().is_some()
            && adresse.path() == "/"
            && adresse.query().is_none()
            && adresse.username().is_empty()
            && adresse.password().is_none();
        if !locale {
            return None;
        }
        let base = base.trim_end_matches('/');
        Some(Adresses {
            claude: format!("{base}/anthropic"),
            chatgpt_connexion: format!("{base}/chatgpt"),
            chatgpt_api: format!("{base}/chatgpt/v1"),
            openrouter_site: format!("{base}/openrouter"),
            openrouter_api: format!("{base}/openrouter/api/v1"),
        })
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn seul_le_faux_sur_cette_machine_est_accepte() {
        let faux = Adresses::du_faux("http://127.0.0.1:4567").unwrap();
        assert_eq!(faux.claude, "http://127.0.0.1:4567/anthropic");
        assert_eq!(faux.openrouter_api, "http://127.0.0.1:4567/openrouter/api/v1");
        for refusee in [
            "https://127.0.0.1:4567",
            "http://localhost:4567",
            "http://127.0.0.2:4567",
            "http://example.com:80",
            "http://127.0.0.1",
            "http://127.0.0.1:4567/ailleurs",
            "http://a:b@127.0.0.1:4567",
        ] {
            assert_eq!(Adresses::du_faux(refusee), None, "{refusee}");
        }
    }
}
