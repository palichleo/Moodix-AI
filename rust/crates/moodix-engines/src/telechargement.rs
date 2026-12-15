//! Les fichiers fixes d'un modèle de la dictée ou de la voix, téléchargés de Hugging Face d'après
//! `runner/downloads.json` (lu par moodix-models::sources ; ce que lib/model-downloads.mjs fait pour eux) : repris où ils en étaient, vérifiés par
//! leur empreinte, un à la fois. L'état a la forme que la page lit (`ModelDownloads.status`).

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};

use moodix_core::{Annulation, Code, Probleme};
use moodix_models::sources;
use moodix_net::{Avancee, Demande};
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

fn adresse(source: &Source) -> String {
    let chemin: Vec<String> = source.chemin.split('/').map(encoder).collect();
    format!(
        "{HUGGING_FACE}/{}/resolve/{}/{}",
        source.depot,
        source.revision,
        chemin.join("/")
    )
}

/// `encodeURIComponent` : tout sauf les lettres, les chiffres et `-_.!~*'()`.
fn encoder(morceau: &str) -> String {
    let mut sortie = String::new();
    for octet in morceau.bytes() {
        if octet.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&octet) {
            sortie.push(char::from(octet));
        } else {
            sortie.push_str(&format!("%{octet:02X}"));
        }
    }
    sortie
}

#[derive(Debug, Clone, PartialEq)]
struct Travail {
    etat: &'static str,
    recus: u64,
    total: u64,
    courant: String,
    erreur: String,
}

/// Les téléchargements d'un modèle : un à la fois, arrêtables.
pub struct Telechargements {
    pub catalogue: Arc<Catalogue>,
    travail: Mutex<Travail>,
    annulation: Mutex<Option<Annulation>>,
    /// L'adresse de Hugging Face, remplacée dans les essais.
    pub base: String,
}

impl Telechargements {
    pub fn new(catalogue: Arc<Catalogue>) -> Self {
        Telechargements {
            catalogue,
            travail: Mutex::new(Travail {
                etat: "idle",
                recus: 0,
                total: 0,
                courant: String::new(),
                erreur: String::new(),
            }),
            annulation: Mutex::new(None),
            base: HUGGING_FACE.into(),
        }
    }

    fn travail(&self) -> std::sync::MutexGuard<'_, Travail> {
        self.travail.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// `{ state, received, total, current, error }`.
    pub fn etat(&self) -> Value {
        let travail = self.travail();
        json!({
            "state": travail.etat,
            "received": travail.recus,
            "total": travail.total,
            "current": travail.courant,
            "error": travail.erreur,
        })
    }

    pub fn en_cours(&self) -> bool {
        self.travail().etat == "running"
    }

    pub fn annuler(&self) {
        if let Some(annulation) = self.annulation.lock().unwrap_or_else(PoisonError::into_inner).as_ref() {
            annulation.annuler();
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
        let mut travail = self.travail();
        if travail.etat == "running" {
            return None;
        }
        *travail = Travail {
            etat: "running",
            recus: 0,
            total,
            courant: String::new(),
            erreur: String::new(),
        };
        let annulation = Annulation::new();
        *self.annulation.lock().unwrap_or_else(PoisonError::into_inner) = Some(annulation.clone());
        Some(annulation)
    }

    /// Le téléchargement commencé par `commencer`, jusqu'au bout ou à l'arrêt.
    pub async fn poursuivre(
        &self,
        dossier: &Path,
        fichiers: &[String],
        annulation: Annulation,
    ) -> Result<(), Probleme> {
        let sources: Vec<(String, Option<Source>)> = fichiers
            .iter()
            .map(|fichier| (fichier.clone(), self.catalogue.source(fichier)))
            .collect();
        let mut avant = 0u64;
        let mut resultat = Ok(());
        for (fichier, source) in sources {
            let Some(source) = source else {
                resultat = Err(Probleme::new(Code::TelechargementSourceRepond)
                    .avec("statut", 404)
                    .avec("nom", &fichier));
                break;
            };
            self.travail().courant = fichier.clone();
            let base = self.base.clone();
            let demande = Demande {
                adresse: adresse(&source).replacen(HUGGING_FACE, &base, 1),
                vers: dossier.join(&fichier),
                taille: Some(source.taille).filter(|taille| *taille > 0),
                taille_max: None,
                sha256: Some(source.sha256.clone()).filter(|sha| !sha.is_empty()),
                entetes: Vec::new(),
                // Un `.part` d'avant n'est jamais repris ici : la dictée et la voix ont leur fichier entier ou rien.
                reprendre_sans_marque: false,
            };
            let fait = moodix_net::telecharger(
                &demande,
                |avancee: Avancee| self.travail().recus = avant + avancee.recus,
                &annulation,
            )
            .await;
            match fait {
                Ok(fait) => avant += fait.octets,
                Err(probleme) => {
                    resultat = Err(probleme);
                    break;
                }
            }
        }
        *self.annulation.lock().unwrap_or_else(PoisonError::into_inner) = None;
        let mut travail = self.travail();
        match &resultat {
            Ok(()) => {
                travail.etat = "done";
                travail.courant.clear();
            }
            Err(probleme) => {
                travail.etat = if annulation.est_annulee() { "cancelled" } else { "error" };
                travail.erreur = if annulation.est_annulee() {
                    Probleme::new(Code::TelechargementArrete).texte()
                } else {
                    probleme.texte()
                };
            }
        }
        resultat
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn l_adresse_et_la_presence() {
        let source = Source {
            depot: "ggml-org/Qwen3-ASR-1.7B-GGUF".into(),
            revision: "3b2c".into(),
            chemin: "sous dossier/Qwen3-ASR-1.7B-Q8_0.gguf".into(),
            taille: 4,
            sha256: String::new(),
            licence: None,
        };
        assert_eq!(
            adresse(&source),
            "https://huggingface.co/ggml-org/Qwen3-ASR-1.7B-GGUF/resolve/3b2c/sous%20dossier/Qwen3-ASR-1.7B-Q8_0.gguf"
        );
        let dossier = tempfile::tempdir().unwrap();
        std::fs::write(dossier.path().join("a.gguf"), b"GGUF").unwrap();
        assert!(present(dossier.path(), "a.gguf", 4));
        assert!(present(dossier.path(), "a.gguf", 0));
        assert!(!present(dossier.path(), "a.gguf", 5));
        assert!(!present(dossier.path(), "b.gguf", 0));
    }
}
