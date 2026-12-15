//! Au lancement : les créations envoyées au moteur et pas rangées (le serveur arrêté entre-temps) sont reprises
//! (ARCHITECTURE.md § 11). Le moteur écrit, avec le fichier d'une création, sa fiche (`output-manifests/<nom>.json`,
//! runner/media.py) : ce qu'il aurait répondu. Trouvée avec ses fichiers entiers, la prise est rangée sous son
//! identifiant (rangée deux fois, c'est la même), avec le temps de son moteur quand il se lit ; sinon les fichiers à
//! moitié écrits sont effacés et la création oubliée. La même lecture sert quand le moteur répond une erreur après avoir
//! tout écrit (`reponse_ecrite`).

use moodix_core::Probleme;
use moodix_store::en_cours::{self, EnCours};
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
    /// La fiche que le moteur a écrite pour cette création (`output-manifests/<nom>.json`), quand chacun de ses fichiers
    /// est là, entier (à sa place, pas un `.tmp`, non vide) : ce qu'il aurait répondu. Sinon rien.
    pub(crate) async fn reponse_ecrite(&self, creation: &EnCours) -> Option<Value> {
        let nom = &creation.nom_de_sortie;
        if nom.is_empty() || nom.contains(['/', '\\']) || nom.contains("..") || creation.fiche.is_empty() {
            return None;
        }
        let fiche = self
            .options()
            .donnees
            .join("output-manifests")
            .join(format!("{nom}.json"));
        let sorties = self.options().sorties.clone();
        tokio::task::spawn_blocking(move || {
            let reponse = moodix_core::json::lire(&std::fs::read(fiche).ok()?).ok()?;
            let rendues = reponse.get("outputs").and_then(Value::as_array)?;
            let entieres = !rendues.is_empty()
                && rendues.iter().all(|sortie| {
                    moodix_store::medias::Source::depuis(sortie)
                        .and_then(|source| moodix_store::medias::fichier_genere(&sorties, &source).ok())
                        .and_then(|(chemin, _)| std::fs::metadata(chemin).ok())
                        .is_some_and(|infos| infos.is_file() && infos.len() > 0)
                });
            entieres.then_some(reponse)
        })
        .await
        .ok()
        .flatten()
    }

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
            match self.reponse_ecrite(&creation).await {
                Some(reponse) => match self
                    .ranger(&creation, &reponse, temps_du_moteur(&creation, &fiche).as_ref())
                    .await
                {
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

/// Le temps du moteur d'une création reprise, quand il se lit : de sa ligne gardée (écrite quand le moteur reçoit le
/// travail) à sa fiche écrite par le moteur (avec son fichier). Le temps d'avant le moteur, et donc le temps entier,
/// ne se savent pas : la prise dit celui du moteur seul (`generation_duration_ms`), comme les prises d'avant la 0.6.93.
fn temps_du_moteur(creation: &en_cours::EnCours, fiche: &std::path::Path) -> Option<Value> {
    let debut = moodix_store::instants::ms(&creation.commencee_le)?;
    let ecrite = std::fs::metadata(fiche).ok()?.modified().ok()?;
    let fin = i64::try_from(ecrite.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis()).ok()?;
    let moteur = u64::try_from(fin - debut).ok()?;
    Some(serde_json::json!({ "engine_ms": moteur }))
}
