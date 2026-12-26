//! Les fichiers fixes d'un modèle de la dictée ou de la voix, téléchargés de Hugging Face d'après
//! `runner/downloads.json`, par les téléchargements des modèles (`axolithe_models::telechargements`, comme l'ancien serveur
//! passait par `ModelDownloads`) : repris où ils en étaient, vérifiés par
//! leur empreinte, un à la fois. L'état a la forme que la page lit (`ModelDownloads.status`).

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};

use axolithe_core::coffre::CoffreEnMemoire;
use axolithe_core::{Annulation, Code, Probleme};
use axolithe_models::sources;
use axolithe_models::telechargements::{self as modeles, DossierDe, EtatTache, RegistreFichiers};
use axolithe_models::workflows::Workflow;

use serde_json::{Value, json};

const HUGGING_FACE: &str = "https://huggingface.co";

/// Une source du catalogue : où la prendre, sa taille, son empreinte, sa licence.
#[derive(Debug, Clone, PartialEq)]
pub struct Source {
    pub depot: String,
    pub revision: String,
    pub chemin: String,
    pub taille: u64,
    pub sha256: String,
    pub licence: Option<(String, String)>,
}

/// Le catalogue (`runner/downloads.json`), lu une fois.
pub struct Catalogue {
    chemin: PathBuf,
    lu: Mutex<Option<Arc<sources::Catalogue>>>,
}

impl Catalogue {
    pub fn new(chemin: PathBuf) -> Self {
        Catalogue {
            chemin,
            lu: Mutex::new(None),
        }
    }

    fn tout(&self) -> Arc<sources::Catalogue> {
        let mut lu = self.lu.lock().unwrap_or_else(PoisonError::into_inner);
        lu.get_or_insert_with(|| Arc::new(sources::lire_catalogue(&self.chemin)))
            .clone()
    }

    pub fn source(&self, fichier: &str) -> Option<Source> {
        let tout = self.tout();
        let source = tout.get(fichier)?;
        Some(Source {
            depot: source.repo.clone().unwrap_or_default(),
            revision: source.revision.clone().unwrap_or_default(),
            chemin: source.path.clone().unwrap_or_default(),
            taille: source.size,
            sha256: source.sha256.clone().unwrap_or_default(),
            licence: source
                .license
                .as_ref()
                .map(|licence| (licence.name.clone(), licence.url.clone().unwrap_or_default())),
        })
    }

    /// La taille d'un fichier d'après le catalogue (0 : inconnue).
    pub fn taille(&self, fichier: &str) -> u64 {
        self.source(fichier).map_or(0, |source| source.taille)
    }
}

/// Un fichier attendu dans `dossier` : là s'il existe à sa taille (une taille inconnue : là s'il existe).
pub fn present(dossier: &Path, fichier: &str, taille: u64) -> bool {
    std::fs::metadata(dossier.join(fichier))
        .is_ok_and(|infos| infos.is_file() && (taille == 0 || infos.len() == taille))
}

/// Ce que les téléchargements des modèles voient d'un modèle de la dictée ou de la voix : ses fichiers fixes,
/// présents dans son dossier à la taille de leur source ; arrivés, rien à enregistrer (ils sont lus par leur nom).
struct RegistreDuDossier {
    dossier: PathBuf,
    catalogue: Arc<Catalogue>,
}

impl RegistreFichiers for RegistreDuDossier {
    fn absent(&self, _workflow: &Workflow, _role: &str, _asset: &str, fichier: &str) -> bool {
        !present(&self.dossier, fichier, self.catalogue.taille(fichier))
    }

    fn enregistrer(&self, _id: &str, _chemin: &Path, _role: &str, _famille: &str) -> Result<(), Probleme> {
        Ok(())
    }
}

#[derive(Default)]
struct Interne {
    /// Un départ demandé (`commencer`), pas encore remis aux téléchargements des modèles : son total, son arrêt.
    reserve: Option<(u64, Annulation)>,
    /// Le téléchargement remis aux téléchargements des modèles, le dernier.
    modeles: Option<Arc<modeles::Telechargements>>,
    /// Refusé avant de partir (la place, une source…), ou arrêté avant : ce que la page lit alors.
    fin: Option<(&'static str, String)>,
}

/// Les téléchargements d'un modèle : un à la fois, arrêtables, par les téléchargements des modèles (repris où ils en
/// étaient, vérifiés par leur empreinte, la place du disque comptée, une coupure réessayée).
pub struct Telechargements {
    pub catalogue: Arc<Catalogue>,
    interne: Mutex<Interne>,
    /// L'adresse de Hugging Face, remplacée dans les essais.
    pub base: String,
}

impl Telechargements {
    pub fn new(catalogue: Arc<Catalogue>) -> Self {
        Telechargements {
            catalogue,
            interne: Mutex::new(Interne::default()),
            base: HUGGING_FACE.into(),
        }
    }

    fn interne(&self) -> std::sync::MutexGuard<'_, Interne> {
        self.interne.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// `{ state, received, total, current, error }`, la forme que la page lit.
    pub fn etat(&self) -> Value {
        let interne = self.interne();
        let vue = |etat: &str, recus: u64, total: u64, courant: &str, erreur: &str| json!({ "state": etat, "received": recus, "total": total, "current": courant, "error": erreur });
        if let Some((total, _)) = &interne.reserve {
            return vue("running", 0, *total, "", "");
        }
        if let Some((etat, erreur)) = &interne.fin {
            return vue(etat, 0, 0, "", erreur);
        }
        let Some(modeles) = &interne.modeles else {
            return vue("idle", 0, 0, "", "");
        };
        let lu = modeles.etat();
        let etat = match lu.state {
            EtatTache::Idle => "idle",
            EtatTache::Running => "running",
            EtatTache::Done => "done",
            EtatTache::Error => "error",
            EtatTache::Cancelled => "cancelled",
        };
        let erreur = if lu.state == EtatTache::Cancelled {
            Probleme::new(Code::TelechargementArrete).texte()
        } else {
            lu.error
        };
        vue(etat, lu.received, lu.total, &lu.current, &erreur)
    }

    pub fn annuler(&self) {
        let interne = self.interne();
        if let Some((_, annulation)) = &interne.reserve {
            annulation.annuler();
        }
        if let Some(modeles) = &interne.modeles {
            modeles.arreter();
        }
    }

    /// Les fichiers de `fichiers` qui manquent dans `dossier`.
    pub fn manquants(&self, dossier: &Path, fichiers: &[&str]) -> Vec<String> {
        fichiers
            .iter()
            .filter(|fichier| !present(dossier, fichier, self.catalogue.taille(fichier)))
            .map(|fichier| (*fichier).to_string())
            .collect()
    }

    /// Télécharge ce qui manque de `fichiers` dans `dossier`, jusqu'au bout ou à l'arrêt ; l'état le dit. Refusé
    /// quand un autre est en cours.
    pub async fn telecharger(&self, dossier: &Path, fichiers: &[String]) -> Result<(), Probleme> {
        let annulation = self
            .commencer(fichiers)
            .ok_or_else(|| Probleme::new(Code::TelechargementEnCours))?;
        self.poursuivre(dossier, fichiers, annulation).await
    }

    /// Dit le téléchargement de `fichiers` en cours, d'un coup : deux demandes ensemble (un double clic, deux
    /// onglets) n'en commencent qu'un, et l'état le dit dès la réponse. Rien : un autre est déjà en cours.
    pub fn commencer(&self, fichiers: &[String]) -> Option<Annulation> {
        let total: u64 = fichiers.iter().map(|fichier| self.catalogue.taille(fichier)).sum();
        let mut interne = self.interne();
        let en_cours = interne
            .modeles
            .as_ref()
            .is_some_and(|modeles| modeles.etat().state == EtatTache::Running);
        if interne.reserve.is_some() || en_cours {
            return None;
        }
        let annulation = Annulation::new();
        interne.reserve = Some((total, annulation.clone()));
        interne.fin = None;
        Some(annulation)
    }

    /// Le téléchargement commencé par `commencer`, jusqu'au bout ou à l'arrêt : remis aux téléchargements des
    /// modèles, sous un workflow fait de ces fichiers.
    pub async fn poursuivre(
        &self,
        dossier: &Path,
        fichiers: &[String],
        annulation: Annulation,
    ) -> Result<(), Probleme> {
        let finir = |etat: &'static str, probleme: Probleme| {
            let mut interne = self.interne();
            interne.reserve = None;
            interne.fin = Some((etat, probleme.texte()));
            Err(probleme)
        };
        if annulation.est_annulee() {
            return finir("cancelled", Probleme::new(Code::TelechargementArrete));
        }
        let tout = self.catalogue.tout();
        let mut sources = sources::Catalogue::new();
        let mut composants = serde_json::Map::new();
        for (rang, fichier) in fichiers.iter().enumerate() {
            let Some(source) = tout.get(fichier) else {
                return finir(
                    "error",
                    Probleme::new(Code::TelechargementSourceRepond)
                        .avec("statut", 404)
                        .avec("nom", fichier),
                );
            };
            sources.insert(fichier.clone(), source.clone());
            composants.insert(
                format!("fichier-{rang}"),
                json!({ "policy": "fixed", "file": fichier, "asset": fichier }),
            );
        }
        let workflow: Workflow = match serde_json::from_value(json!({
            "id": "moteur", "name": "Moteur", "builtin": true, "pipeline": "moteur", "components": composants,
        })) {
            Ok(workflow) => workflow,
            Err(erreur) => return finir("error", Probleme::interne(erreur)),
        };
        let ici = dossier.to_path_buf();
        let dossier_de: Arc<DossierDe> = Arc::new(move |_famille: &str, _role: &str| Some(ici.clone()));
        let registre = Arc::new(RegistreDuDossier {
            dossier: dossier.to_path_buf(),
            catalogue: self.catalogue.clone(),
        });
        let mut modeles =
            modeles::Telechargements::new(sources, registre, dossier_de, Arc::new(CoffreEnMemoire::default()));
        modeles.hub = self.base.clone();
        let modeles = Arc::new(modeles);
        if let Err(probleme) = std::fs::create_dir_all(dossier) {
            return finir("error", Probleme::interne(probleme));
        }
        if let Err(probleme) = modeles.commencer(&workflow, true, false).await {
            return finir("error", probleme);
        }
        {
            let mut interne = self.interne();
            interne.reserve = None;
            interne.modeles = Some(modeles.clone());
        }
        tokio::select! {
            () = modeles.attendre() => {}
            () = annulation.annulee() => {
                modeles.arreter();
                modeles.attendre().await;
            }
        }
        let lu = modeles.etat();
        match lu.state {
            EtatTache::Done => Ok(()),
            EtatTache::Cancelled => Err(Probleme::new(Code::TelechargementArrete)),
            EtatTache::Idle | EtatTache::Running | EtatTache::Error => {
                Err(Probleme::new(Code::RaisonDite).avec("raison", lu.error))
            }
        }
    }
}

#[cfg(test)]
mod essais {
    use sha2::{Digest, Sha256};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    use super::*;

    #[test]
    fn la_presence_d_un_fichier() {
        let dossier = tempfile::tempdir().unwrap();
        std::fs::write(dossier.path().join("a.gguf"), b"GGUF").unwrap();
        assert!(present(dossier.path(), "a.gguf", 4));
        assert!(present(dossier.path(), "a.gguf", 0));
        assert!(!present(dossier.path(), "a.gguf", 5));
        assert!(!present(dossier.path(), "b.gguf", 0));
    }

    /// Un Hub local qui sert le même fichier à toute adresse.
    async fn hub(octets: &'static [u8]) -> String {
        let ecoute = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = format!("http://{}", ecoute.local_addr().unwrap());
        tokio::spawn(async move {
            while let Ok((mut flux, _)) = ecoute.accept().await {
                let mut tampon = [0u8; 4096];
                let _ = flux.read(&mut tampon).await;
                let tete = format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    octets.len()
                );
                let _ = flux.write_all(tete.as_bytes()).await;
                let _ = flux.write_all(octets).await;
            }
        });
        adresse
    }

    #[tokio::test]
    async fn un_fichier_passe_par_les_telechargements_des_modeles_et_l_etat_garde_sa_forme() {
        const MODELE: &[u8] = b"GGUF du modele de la dictee";
        let dossier = tempfile::tempdir().unwrap();
        let catalogue = dossier.path().join("downloads.json");
        let empreinte = hex::encode(Sha256::digest(MODELE));
        std::fs::write(
            &catalogue,
            json!({ "dictee.gguf": { "repo": "Org/Dictee", "revision": "r", "path": "dictee.gguf", "size": MODELE.len(), "sha256": empreinte } })
                .to_string(),
        )
        .unwrap();
        let mut telechargements = Telechargements::new(Arc::new(Catalogue::new(catalogue)));
        telechargements.base = hub(MODELE).await;
        assert_eq!(
            telechargements.etat(),
            json!({ "state": "idle", "received": 0, "total": 0, "current": "", "error": "" })
        );
        let ici = dossier.path().join("dictation");
        let manquants = telechargements.manquants(&ici, &["dictee.gguf"]);
        assert_eq!(manquants, ["dictee.gguf"]);
        let annulation = telechargements.commencer(&manquants).unwrap();
        assert_eq!(telechargements.etat()["state"], "running");
        assert!(telechargements.commencer(&manquants).is_none());
        telechargements.poursuivre(&ici, &manquants, annulation).await.unwrap();
        assert_eq!(std::fs::read(ici.join("dictee.gguf")).unwrap(), MODELE);
        assert_eq!(
            telechargements.etat(),
            json!({ "state": "done", "received": MODELE.len(), "total": MODELE.len(), "current": "", "error": "" })
        );
        assert!(telechargements.manquants(&ici, &["dictee.gguf"]).is_empty());
        // Arrêté avant de partir : dit arrêté, comme avant.
        let annulation = telechargements.commencer(&manquants).unwrap();
        telechargements.annuler();
        assert!(telechargements.poursuivre(&ici, &manquants, annulation).await.is_err());
        assert_eq!(telechargements.etat()["state"], "cancelled");
        assert_eq!(telechargements.etat()["error"], "Téléchargement arrêté.");
    }
}
