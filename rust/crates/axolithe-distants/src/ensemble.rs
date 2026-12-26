//! Les modèles distants d'un programme (le serveur, l'installeur) : les connexions, le modèle du chat, les comptes,
//! faits d'une base et d'un coffre ; et le compte d'un fournisseur associé au chat, la même chose partout.

use std::sync::Arc;

use axolithe_core::coffre::Coffre;
use axolithe_core::{Annulation, Code, Probleme};
use axolithe_store::Base;
use serde_json::{Value, json};
use uuid::Uuid;

use crate::adresses::Adresses;
use crate::chatgpt::{self, CompteChatGpt};
use crate::claude::{self, AccesClaude};
use crate::connexions::{self, Connexions, FOURNISSEURS};
use crate::modele::ModeleDistant;
use crate::openrouter::ConnexionOpenRouter;

pub struct Ensemble {
    pub connexions: Arc<Connexions>,
    pub modele: Arc<ModeleDistant>,
    pub openrouter: Arc<ConnexionOpenRouter>,
    /// Combien de réponses le modèle distant choisi reçoit à la fois (`cadence`).
    pub cadence: crate::cadence::Cadence,
}

impl Ensemble {
    /// Ce qui nomme le modèle distant choisi pour sa cadence (sa connexion et son modèle) ; rien : un modèle local.
    pub fn modele_de_la_cadence(&self) -> Option<String> {
        self.modele.connexion().map(|avec| {
            let modele = avec
                .connexion
                .json()
                .get("model")
                .and_then(|m| m.as_str())
                .unwrap_or_default()
                .to_string();
            format!("{}/{modele}", avec.connexion.id)
        })
    }

    /// Les fournisseurs à leurs vraies adresses, sauf le faux d'une compilation de mise au point
    /// (`AXOLITHE_FOURNISSEURS`) : alors aucun navigateur ne s'ouvre, l'adresse va au journal. `ouvrir_lien` : le navigateur du
    /// système (axolithe-machine).
    pub async fn new(base: Base, coffre: Arc<dyn Coffre>, ouvrir_lien: fn(&str)) -> Self {
        let adresses = Adresses::du_lancement();
        let faux = adresses != Adresses::officielles();
        let ouvrir: chatgpt::Ouvrir = Arc::new(move |adresse: &str| {
            if faux {
                tracing::info!("Page de connexion (non ouverte : faux fournisseur) : {adresse}");
            } else {
                ouvrir_lien(adresse);
            }
        });
        let connexions = Arc::new(Connexions::new(base, coffre.clone()));
        let compte = CompteChatGpt::new(
            coffre,
            adresses.chatgpt_connexion.clone(),
            adresses.chatgpt_api.clone(),
            ouvrir.clone(),
            chatgpt::horloge_du_systeme(),
        );
        let acces = AccesClaude {
            adresse: adresses.claude.clone(),
            reessais: claude::REESSAIS,
        };
        let modele = Arc::new(ModeleDistant::new(
            connexions.clone(),
            compte,
            acces,
            chatgpt::horloge_du_systeme(),
        ));
        modele.charger().await;
        let suivi = modele.clone();
        let openrouter = ConnexionOpenRouter::new(
            connexions.clone(),
            adresses.openrouter_site,
            adresses.openrouter_api,
            ouvrir,
            // Le chat qui répond avec OpenRouter prend sa nouvelle clé tout de suite.
            Arc::new(move |id| {
                let suivi = suivi.clone();
                Box::pin(async move {
                    if let Err(probleme) = suivi.changee(id).await {
                        tracing::warn!("Connexion OpenRouter relue : {probleme}");
                    }
                })
            }),
        );
        Ensemble {
            connexions,
            modele,
            openrouter,
            cadence: crate::cadence::Cadence::default(),
        }
    }

    /// Les pages de connexion fermées à l'arrêt.
    pub fn fermer(&self) {
        self.modele.chatgpt.fermer();
        self.openrouter.fermer();
    }

    /// ChatGPT, Claude ou OpenRouter choisi pour le chat (son compte associé : `cle` pour Claude, sinon celle gardée).
    /// Sa connexion est faite la première fois, avec un modèle qu'il propose. Rend son identifiant, et si le modèle
    /// local doit quitter la carte.
    pub async fn associer(&self, nom: &str, cle: Option<&str>) -> Result<(Uuid, bool), Probleme> {
        if !FOURNISSEURS.contains(&nom) {
            return Err(Probleme::new(Code::DistantFournisseurInconnu));
        }
        let existante = self.connexions.du_fournisseur(nom).await?;
        let mut modele = existante
            .as_ref()
            .map(|existante| existante.connexion.champs.modele.clone());
        let mut cle_gardee = None;
        let annulation = Annulation::new();
        match nom {
            "chatgpt" => {
                let compte = self.modele.chatgpt.statut().await?;
                if compte["expired"] == json!(true) {
                    return Err(Probleme::new(Code::ChatgptConnexionExpiree));
                }
                if compte["connected"] != json!(true) {
                    return Err(Probleme::new(Code::ChatgptConnectezVous));
                }
                // Ses modèles demandés à chaque choix, avant que rien ne change : un compte qui ne peut plus servir
                // dit pourquoi là où il a été choisi.
                let listes = self
                    .modele
                    .chatgpt
                    .modeles(&annulation)
                    .await
                    .map_err(crate::Echec::probleme)?;
                let Some(premier) = listes.first() else {
                    return Err(Probleme::new(Code::ChatgptAucunModele));
                };
                if !modele
                    .as_ref()
                    .is_some_and(|modele| listes.iter().any(|offert| &offert.id == modele))
                {
                    modele = Some(premier.id.clone());
                }
            }
            "claude" => {
                let donnee = cle.filter(|cle| !crate::js::sans_blancs(cle).is_empty());
                let cle = match donnee {
                    Some(cle) => connexions::cle_d_api(Some(&json!(cle)))?,
                    None => existante
                        .as_ref()
                        .map(|existante| existante.cle.clone())
                        .unwrap_or_default(),
                };
                if cle.is_empty() {
                    return Err(Probleme::new(Code::ClaudeCollezLaCle));
                }
                // La clé vérifiée par la liste de ses modèles, avant d'être gardée.
                let listes = self
                    .modele
                    .claude
                    .modeles(&cle, &annulation)
                    .await
                    .map_err(crate::Echec::probleme)?;
                if !modele
                    .as_ref()
                    .is_some_and(|modele| listes.iter().any(|offert| &offert.id == modele))
                {
                    modele = listes
                        .iter()
                        .find(|offert| offert.id == claude::PAR_DEFAUT)
                        .or(listes.first())
                        .map(|offert| offert.id.clone());
                }
                cle_gardee = Some(cle);
            }
            _ => {
                let Some(existante) = existante.as_ref().filter(|existante| !existante.cle.is_empty()) else {
                    return Err(Probleme::new(Code::OpenrouterConnectezVous));
                };
                // Lui aussi répond avant que rien ne change, comme choisi dans la barre du chat.
                crate::openrouter::modeles(existante, &annulation)
                    .await
                    .map_err(crate::Echec::probleme)?;
            }
        }
        let mut saisie = existante
            .as_ref()
            .map(|existante| existante.connexion.json())
            .unwrap_or_default();
        saisie.insert("preset".into(), json!(nom));
        saisie.insert("model".into(), modele.map(Value::String).unwrap_or(Value::Null));
        let vision = existante
            .as_ref()
            .map(|existante| existante.connexion.champs.vision)
            .unwrap_or(nom != "openrouter");
        saisie.insert("vision".into(), json!(vision));
        if let Some(cle) = cle_gardee {
            saisie.insert("key".into(), json!(cle));
        }
        let gardee = self.connexions.garder(&Value::Object(saisie)).await?;
        let id = connexions::id_donne(gardee.get("id"))?;
        self.modele.changee(id).await?;
        let liberer = self.modele.utiliser(Some(id)).await?;
        // Ce que le modèle prend (images, contexte, forces), d'après sa liste ; une liste qui ne répond pas laisse ce
        // qui était gardé.
        if let Err(probleme) = self.modele.choisir(gardee.get("model"), None).await {
            tracing::warn!("Modèles de {nom} : {probleme}");
        }
        Ok((id, liberer))
    }
}
