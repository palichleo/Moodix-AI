//! Le nouveau Moodix configuré par l'installeur : sa base ouverte, et ce que Paramètres y écrirait (le moteur du
//! chat, le modèle de chat local, les connexions en ligne par moodix-distants), ses clés dans le coffre. Moodix
//! s'ouvre ensuite déjà prêt, ou sans modèle (« Choisir plus tard »).

use std::path::{Path, PathBuf};
use std::sync::Arc;

use moodix_core::Probleme;
use moodix_core::coffre::{ChoixCoffre, Coffre};
use moodix_distants::ensemble::Ensemble;
use moodix_models::bibliotheque::Bibliotheque;
use moodix_store::Base;
use moodix_store::reglages::{self, Cle};
use serde_json::{Map, Value, json};
use tokio::sync::OnceCell;

/// La base et le coffre du Moodix installé, et ses modèles en ligne (faits à la première demande).
pub struct Moodix {
    pub base: Base,
    pub coffre: Arc<dyn Coffre>,
    pub modeles: PathBuf,
    distants: OnceCell<Ensemble>,
}

impl Moodix {
    /// Ouvre (ou crée) la base des données `donnees`, avec le coffre `coffre`.
    pub async fn ouvrir(donnees: &Path, modeles: &Path, coffre: ChoixCoffre) -> Result<Moodix, Probleme> {
        std::fs::create_dir_all(donnees).map_err(crate::paquet::ecriture)?;
        let dossiers = moodix_core::chemins::Dossiers::depuis(donnees.to_path_buf(), None, PathBuf::new());
        let chemin = dossiers.base();
        let lieu = donnees.to_path_buf();
        let (base, coffre) =
            tokio::task::spawn_blocking(move || Base::ouvrir(&chemin).map(|base| (base, coffre.ouvrir(&lieu))))
                .await
                .map_err(Probleme::interne)??;
        Ok(Moodix {
            base,
            coffre,
            modeles: modeles.to_path_buf(),
            distants: OnceCell::new(),
        })
    }

    pub async fn distants(&self) -> &Ensemble {
        self.distants
            .get_or_init(|| {
                Ensemble::new(
                    self.base.clone(),
                    self.coffre.clone(),
                    moodix_machine::systeme::ouvrir_lien,
                )
            })
            .await
    }

    async fn config(&self) -> Result<Map<String, Value>, Probleme> {
        Ok(reglages::lire(&self.base, Cle::Config)
            .await?
            .and_then(|config| config.as_object().cloned())
            .unwrap_or_default())
    }

    /// Le moteur du chat installé : pris s'il n'y en a pas déjà un qui existe (une reprise peut en avoir un).
    pub async fn moteur_du_chat(&self, chemin: &Path) -> Result<(), Probleme> {
        let mut config = self.config().await?;
        let deja = config
            .get("enginePath")
            .and_then(Value::as_str)
            .is_some_and(|chemin| !chemin.is_empty() && Path::new(chemin).is_file());
        if deja {
            return Ok(());
        }
        config.insert("enginePath".into(), json!(chemin.to_string_lossy()));
        reglages::ecrire(&self.base, Cle::Config, &Value::Object(config)).await
    }

    /// Un llama-server choisi à la main : il remplace celui qui n'a pas pu s'installer.
    pub async fn moteur_choisi(&self, chemin: &Path) -> Result<(), Probleme> {
        let mut config = self.config().await?;
        config.insert("enginePath".into(), json!(chemin.to_string_lossy()));
        reglages::ecrire(&self.base, Cle::Config, &Value::Object(config)).await
    }

    /// Un fichier GGUF (et son projecteur) ajouté à « Vos LLM » et pris pour le chat, comme Paramètres le fait ;
    /// le modèle en ligne laissé.
    pub async fn modele_local(&self, modele: &Path, projecteur: Option<&Path>) -> Result<(), Probleme> {
        let bibliotheque = Bibliotheque {
            dossier: self.modeles.clone(),
            autres: vec![self.modeles.join("LLMs")],
        };
        let mut donnees = bibliotheque.lire(reglages::lire(&self.base, Cle::Modeles).await?.as_ref())?;
        let nom = modele
            .file_stem()
            .map(|nom| nom.to_string_lossy().into_owned())
            .unwrap_or_default();
        let mut entree = Map::new();
        entree.insert("name".into(), json!(nom));
        entree.insert("modelPath".into(), json!(modele.to_string_lossy()));
        entree.insert(
            "projectorPath".into(),
            json!(projecteur.map(|p| p.to_string_lossy().into_owned()).unwrap_or_default()),
        );
        let (profil, change) = bibliotheque.ajouter(&mut donnees, &entree)?;
        if change {
            reglages::ecrire(&self.base, Cle::Modeles, &Bibliotheque::ecrire(&donnees)).await?;
        }
        let config = Value::Object(self.config().await?);
        let suivante = Bibliotheque::config_choisie(&donnees, &profil, &config);
        reglages::ecrire(&self.base, Cle::Config, &suivante).await?;
        self.distants().await.modele.utiliser(None).await?;
        Ok(())
    }

    /// Les comptes en ligne associés ici : retirés (une installation annulée ne laisse aucune clé).
    pub async fn oublier_les_comptes(&self) {
        let distants = self.distants().await;
        for nom in moodix_distants::connexions::FOURNISSEURS {
            if let Ok(Some(gardee)) = distants.connexions.du_fournisseur(nom).await {
                let _ = distants.connexions.retirer(gardee.connexion.id).await;
            }
        }
        if let Ok(Value::Object(liste)) = distants.connexions.liste().await {
            for connexion in liste.get("connections").and_then(Value::as_array).into_iter().flatten() {
                if let Ok(id) = moodix_distants::connexions::id_donne(connexion.get("id")) {
                    let _ = distants.connexions.retirer(id).await;
                }
            }
        }
        let _ = distants.modele.chatgpt.se_deconnecter().await;
        distants.fermer();
    }
}
