//! L'appel du modèle de chat pour un passage : une demande, une réponse entière (jamais en flux), dans un délai à
//! elle. Qui sait parler au modèle (llama.cpp, un modèle distant) implémente `Demander` ; les passages ne
//! connaissent que cette interface, et les essais la remplacent par des réponses écrites d'avance.

use std::future::Future;
use std::time::Duration;

use axolithe_core::Annulation;
use serde_json::Value;

/// Ce que le passage sait du modèle de chat avant de lui demander quoi que ce soit (`engine.state`, `vision`,
/// `local`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EtatModele {
    /// Prêt à répondre (`state === 'ready'`).
    pub pret: bool,
    /// Il voit les images.
    pub vision: bool,
    /// Le modèle local (`local !== false`) : il lit la forme simple des consignes.
    pub local: bool,
}

/// La réponse du modèle à une demande.
#[derive(Debug, Clone, PartialEq)]
pub enum Reponse {
    /// Refusée (`!response.ok`) : son statut HTTP et le texte de sa réponse.
    Refusee { statut: u16, texte: String },
    /// Le corps JSON de la réponse, tel que le fournisseur l'a rendu (`choices[0].message.content` y est lu).
    Corps(Value),
}

/// Pourquoi une demande n'a pas eu de réponse.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Echec {
    /// Arrêtée par qui l'avait demandée.
    Arretee,
    /// Pas de réponse dans le délai du passage.
    Delai,
    /// Toute autre panne : connexion coupée, corps illisible. Sa cause pour le journal.
    Autre(String),
}

/// Le modèle de chat, vu d'un passage.
pub trait Demander: Sync {
    fn etat(&self) -> EtatModele;
    /// Attend que le modèle ait de la place pour `corps`. Ce temps-là n'entre pas dans le délai : il ne travaille pas encore.
    fn attendre(&self, _corps: &Value) -> impl Future<Output = ()> + Send {
        std::future::ready(())
    }
    /// Envoie `corps` (messages et réglages, `stream: false`) et rend la réponse entière. `bref` : une réponse courte
    /// suffit, un service distant la fait au moindre effort (`brief`). Le passage tient lui-même son délai et son
    /// arrêt : la demande abandonnée, cette promesse est lâchée.
    fn demander(&self, corps: Value, bref: bool) -> impl Future<Output = Result<Reponse, Echec>> + Send;
}

/// Une demande tenue par son délai et par l'arrêt de qui l'a demandée (`AbortSignal.any([signal, timeout])`).
pub async fn demander<M: Demander>(
    modele: &M,
    corps: Value,
    bref: bool,
    delai: Duration,
    arret: Option<&Annulation>,
) -> Result<Reponse, Echec> {
    let arrete = async {
        match arret {
            Some(arret) => arret.annulee().await,
            None => std::future::pending().await,
        }
    };
    let repondue = async {
        modele.attendre(&corps).await;
        let reponse = modele.demander(corps, bref);
        tokio::time::timeout(delai, reponse).await.unwrap_or(Err(Echec::Delai))
    };
    tokio::select! {
        biased;
        () = arrete => Err(Echec::Arretee),
        reponse = repondue => reponse,
    }
}

/// Ce que le modèle a écrit : `choices[0].message.content`, tel quel (un texte, ou autre chose).
pub fn contenu(corps: &Value) -> Option<&Value> {
    corps.get("choices")?.get(0)?.get("message")?.get("content")
}

/// Le corps d'une demande de passage : ses messages et ses réglages, dans l'ordre de l'ancien serveur.
pub fn corps(messages: Value, max_tokens: u32, temperature: f64) -> Value {
    serde_json::json!({
        "messages": messages,
        "stream": false,
        "max_tokens": max_tokens,
        "temperature": temperature,
        "reasoning_format": "deepseek",
        "chat_template_kwargs": { "enable_thinking": false },
    })
}

#[cfg(test)]
pub(crate) mod essais {
    use std::collections::VecDeque;
    use std::sync::Mutex;

    use super::*;

    /// Un modèle qui rend des réponses écrites d'avance et garde ce qu'on lui a demandé.
    pub struct Faux {
        pub etat: EtatModele,
        pub reponses: Mutex<VecDeque<Result<Reponse, Echec>>>,
        pub demandes: Mutex<Vec<Value>>,
    }

    impl Faux {
        pub fn new(etat: EtatModele, reponses: Vec<Result<Reponse, Echec>>) -> Self {
            Faux {
                etat,
                reponses: Mutex::new(reponses.into()),
                demandes: Mutex::new(Vec::new()),
            }
        }

        /// Un modèle prêt, qui voit, local ou non, qui répond ces textes dans l'ordre.
        pub fn disant(local: bool, textes: &[&str]) -> Self {
            Faux::new(
                EtatModele {
                    pret: true,
                    vision: true,
                    local,
                },
                textes
                    .iter()
                    .map(|texte| {
                        Ok(Reponse::Corps(
                            serde_json::json!({"choices": [{"message": {"content": texte}}]}),
                        ))
                    })
                    .collect(),
            )
        }

        pub fn demandes(&self) -> Vec<Value> {
            self.demandes.lock().unwrap().clone()
        }
    }

    impl Demander for Faux {
        fn etat(&self) -> EtatModele {
            self.etat
        }

        async fn demander(&self, corps: Value, bref: bool) -> Result<Reponse, Echec> {
            self.demandes
                .lock()
                .unwrap()
                .push(serde_json::json!({ "corps": corps, "bref": bref }));
            let suivante = self.reponses.lock().unwrap().pop_front();
            match suivante {
                Some(reponse) => reponse,
                None => std::future::pending().await,
            }
        }
    }

    #[tokio::test]
    async fn une_demande_sans_reponse_finit_par_son_delai_ou_par_l_arret() {
        let faux = Faux::disant(true, &[]);
        let corps = serde_json::json!({});
        let fin = demander(&faux, corps.clone(), false, Duration::from_millis(20), None).await;
        assert_eq!(fin, Err(Echec::Delai));
        let arret = Annulation::new();
        arret.annuler();
        let fin = demander(&faux, corps, false, Duration::from_secs(60), Some(&arret)).await;
        assert_eq!(fin, Err(Echec::Arretee));
    }

    /// Un modèle qui n'a pas de place tout de suite, puis répond aussitôt.
    struct Plein(Faux, Duration);

    impl Demander for Plein {
        fn etat(&self) -> EtatModele {
            self.0.etat()
        }

        async fn attendre(&self, _corps: &Value) {
            tokio::time::sleep(self.1).await;
        }

        async fn demander(&self, corps: Value, bref: bool) -> Result<Reponse, Echec> {
            self.0.demander(corps, bref).await
        }
    }

    #[tokio::test]
    async fn attendre_sa_place_n_entre_pas_dans_le_delai() {
        let (corps, delai) = (serde_json::json!({}), Duration::from_millis(40));
        let plein = Plein(Faux::disant(true, &["oui"]), 5 * delai);
        let fin = demander(&plein, corps.clone(), true, delai, None).await;
        assert!(matches!(fin, Ok(Reponse::Corps(_))), "{fin:?}");
        // Sa place obtenue, le modèle a son délai, pas plus ; et l'arrêt n'attend personne.
        let fin = demander(&plein, corps.clone(), true, delai, None).await;
        assert_eq!(fin, Err(Echec::Delai));
        let arret = Annulation::new();
        arret.annuler();
        let fin = demander(&plein, corps, true, delai, Some(&arret)).await;
        assert_eq!(fin, Err(Echec::Arretee));
    }
}
