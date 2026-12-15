//! Au lancement : les créations envoyées au moteur et pas rangées (le serveur arrêté entre-temps) sont reprises
//! (ARCHITECTURE.md § 11). Le moteur écrit, avec le fichier d'une création, sa fiche (`output-manifests/<nom>.json`,
//! runner/media.py) : ce qu'il aurait répondu. Trouvée, la prise est rangée sous son identifiant (rangée deux fois,
//! c'est la même) ; sinon les fichiers à moitié écrits sont effacés et la création oubliée.

use moodix_core::Probleme;
use moodix_store::en_cours;
use serde_json::Value;

use crate::createur::Createur;
use crate::execution::effacer_les_temporaires;

/// Ce que la reprise a fait.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Reprise {
    /// Les prises rangées, par leur identifiant.
    pub rangees: Vec<String>,
    /// Les créations qui n'avaient rien laissé.
    pub oubliees: Vec<String>,
}

impl Createur {
    /// Reprend les créations que le dernier lancement n'a pas rangées.
    pub async fn reprendre_au_lancement(&self) -> Result<Reprise, Probleme> {
        let toutes = self
            .options()
            .base
            .faire(|connexion| en_cours::toutes(connexion))
            .await?;
        let mut reprise = Reprise::default();
        for creation in toutes {
            let fiche = self
                .options()
                .donnees
                .join("output-manifests")
                .join(format!("{}.json", creation.nom_de_sortie));
            let nom_sur = !creation.nom_de_sortie.is_empty()
                && !creation.nom_de_sortie.contains(['/', '\\'])
                && !creation.nom_de_sortie.contains("..");
            let lue = if nom_sur && !creation.fiche.is_empty() {
                let chemin = fiche.clone();
                tokio::task::spawn_blocking(move || std::fs::read(chemin).ok())
                    .await
                    .ok()
                    .flatten()
                    .and_then(|octets| moodix_core::json::lire(&octets).ok())
                    .filter(|reponse| {
                        reponse
                            .get("outputs")
                            .and_then(Value::as_array)
                            .is_some_and(|sorties| !sorties.is_empty())
                    })
            } else {
                None
            };
            match lue {
                Some(reponse) => match self.ranger(&creation, &reponse, None).await {
                    Ok(_) => {
                        tracing::info!("prise reprise au lancement : {}", creation.id);
                        reprise.rangees.push(creation.id.clone());
                    }
                    Err(probleme) => {
                        tracing::warn!("prise non reprise au lancement ({}) : {probleme}", creation.id);
                    }
                },
                None => {
                    let sorties = self.options().sorties.clone();
                    let nom = creation.nom_de_sortie.clone();
                    let _ = tokio::task::spawn_blocking(move || effacer_les_temporaires(&sorties, &nom)).await;
                    let id = creation.id.clone();
                    self.options()
                        .base
                        .faire(move |connexion| en_cours::retirer(connexion, &id))
                        .await?;
                    reprise.oubliees.push(creation.id.clone());
                }
            }
        }
        Ok(reprise)
    }
}
