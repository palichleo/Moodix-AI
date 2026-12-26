//! Ce que les essais des créations cloud partagent : un `Distant` sur un dossier neuf, contre les faux services.

#![allow(dead_code, reason = "chaque fichier d'essais n'utilise pas tout")]

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use axolithe_core::Probleme;
use axolithe_core::coffre::{Coffre, CoffreEnMemoire, NomDeCle};
use axolithe_core::file::File;
use axolithe_create::distant::creation::{Generer, Proposer};
use axolithe_create::distant::{Adresses, Distant, Options, table};
use axolithe_essais::attendre_que;
use axolithe_store::Base;
use axolithe_store::prises::Session;
use serde_json::{Map, Value, json};

pub const CONVERSATION: &str = "11111111-2222-4333-8444-555555555555";

pub struct Monde {
    pub distant: Arc<Distant>,
    pub base: Base,
    pub coffre: Arc<CoffreEnMemoire>,
    pub sorties: std::path::PathBuf,
    pub file: Arc<File>,
}

/// Le tour (le message) des propositions des essais.
pub const TOUR: &str = "tour-essai";

pub fn adresses(openrouter: Option<&super::faux_cloud::Faux>, runware: Option<&super::faux_cloud::Faux>) -> Adresses {
    Adresses {
        openrouter: openrouter.map(|faux| faux.base.clone()),
        runware: runware.map(|faux| faux.base.clone()),
        runware_catalogue: runware.map(|faux| faux.base_catalogue.clone()),
    }
}

pub fn monde_avec(dossier: &Path, adresses: Adresses, options: impl FnOnce(&mut Options)) -> Monde {
    let base = Base::ouvrir(&dossier.join("axolithe.sqlite")).unwrap();
    let coffre = Arc::new(CoffreEnMemoire::default());
    let sorties = dossier.join("output");
    let mut reglees = Options {
        adresses,
        suivi: Duration::from_millis(5),
        ..Options::default()
    };
    options(&mut reglees);
    let file = File::new();
    let distant = Distant::new(
        base.clone(),
        Arc::new(Session::default()),
        coffre.clone(),
        file.clone(),
        sorties.clone(),
        reglees,
    );
    Monde {
        distant,
        base,
        coffre,
        sorties,
        file,
    }
}

pub fn monde(dossier: &Path, adresses: Adresses) -> Monde {
    monde_avec(dossier, adresses, |_| {})
}

pub const ACCORD: &str = r#"{ "adult": true, "understood": true, "cap": 10 }"#;

pub fn accord(plafond: Value) -> Value {
    let mut accord: Value = serde_json::from_str(ACCORD).unwrap();
    accord["cap"] = plafond;
    accord
}

impl Monde {
    /// La connexion OpenRouter du chat, avec sa clé de test.
    pub fn cle_openrouter(&self) {
        self.coffre.ecrire(NomDeCle::OpenRouter, "sk-or-test").unwrap();
    }

    /// Une demande du Studio nommant un modèle cloud (ce que ModelDirector.steer donne).
    pub async fn proposer(
        &self,
        ajoutes: &[&str],
        nom: &str,
        verbe: &str,
        arguments: Value,
    ) -> Result<Value, Probleme> {
        let ajoutes: Vec<String> = ajoutes.iter().map(|id| (*id).to_owned()).collect();
        let modeles = self.distant.modeles(&ajoutes, true).await?;
        let mut entrees = table::entrees(&modeles, Some(&ajoutes), &Map::new());
        Distant::prix_de_tout(&mut entrees);
        let entree = entrees
            .iter()
            .find(|entree| entree.nom == nom)
            .unwrap_or_else(|| panic!("{nom} n'est pas dans la table"));
        let mut tout = json!({ "prompt": "A red fox runs through snow.", "duration": 5 });
        for (cle, valeur) in arguments.as_object().unwrap() {
            tout[cle] = valeur.clone();
        }
        self.distant
            .proposer(
                entree,
                Proposer {
                    appel: json!({ "id": format!("call_{}", uuid::Uuid::new_v4().simple()), "function": { "name": verbe, "arguments": "{}" } }),
                    arguments: tout.as_object().unwrap().clone(),
                    conversation: CONVERSATION.into(),
                    tour: Some(TOUR.into()),
                    ..Proposer::default()
                },
            )
            .await
    }

    pub async fn video(&self, arguments: Value) -> Result<Value, Probleme> {
        self.proposer(
            &["cloud:seedance-2-0-mini"],
            "Seedance 2.0 Mini",
            "create_video",
            arguments,
        )
        .await
    }

    pub async fn generer(&self, proposition: &Value) -> Result<Value, Probleme> {
        self.generer_avec(proposition, |_| {}).await
    }

    pub async fn generer_avec(
        &self,
        proposition: &Value,
        changer: impl FnOnce(&mut Generer),
    ) -> Result<Value, Probleme> {
        let mut demande = Generer {
            requete: proposition["requestId"].as_str().unwrap().into(),
            permission: Some("once".into()),
            jeton: proposition["approvalToken"].as_str().map(str::to_owned),
            accord: Some(proposition["cloud"]["agreement"].clone()),
            onglet: String::new(),
            tour_plein: false,
        };
        changer(&mut demande);
        self.distant.generer(demande).await
    }

    /// Attend la fin de la création en cours.
    pub async fn fini(&self) -> Value {
        attendre_que("la fin de la création", async || {
            let travail = self.distant.travail().unwrap_or_default();
            if matches!(travail["state"].as_str(), Some("done" | "error" | "cancelled")) {
                Ok(travail)
            } else {
                Err(travail)
            }
        })
        .await
    }

    pub async fn resume(&self) -> Value {
        self.distant.resume().await.unwrap()
    }

    pub async fn lignes(&self) -> Vec<Value> {
        self.distant.registre().await.unwrap()["entries"]
            .as_array()
            .unwrap()
            .clone()
    }
}
