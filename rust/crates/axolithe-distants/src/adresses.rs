//! Où sont les fournisseurs. Les vraies adresses, sauf pour le juge et les essais : une compilation de mise au point
//! (jamais un programme livré) vise le faux fournisseur d'`AXOLITHE_FOURNISSEURS` (`axolithe_net::service`).

/// Les adresses des trois fournisseurs de la liste.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Adresses {
    /// L'API Messages de Claude (sans `/v1`).
    pub claude: String,
    /// Le serveur de connexion de ChatGPT (OpenID).
    pub chatgpt_connexion: String,
    /// L'API Responses de ChatGPT (avec `/v1`).
    pub chatgpt_api: String,
    /// La page où l'utilisateur accepte de donner une clé OpenRouter à Axolithe.
    pub openrouter_site: String,
    /// L'API d'OpenRouter (avec `/v1`).
    pub openrouter_api: String,
}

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

    /// Celles du lancement : les officielles, ou le faux fournisseur que lit `axolithe_net::service::faux_fournisseur`
    /// (une compilation de mise au point, `AXOLITHE_FOURNISSEURS`), le même que celui des créations cloud.
    pub fn du_lancement() -> Self {
        axolithe_net::service::faux_fournisseur()
            .and_then(|base| Adresses::du_faux(&base))
            .unwrap_or_else(Adresses::officielles)
    }

    /// Le faux fournisseur à `base` (`http://127.0.0.1:<port>`, rien d'autre), chaque fournisseur sous son chemin.
    pub fn du_faux(base: &str) -> Option<Self> {
        if !axolithe_net::service::base_du_faux(base) {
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
