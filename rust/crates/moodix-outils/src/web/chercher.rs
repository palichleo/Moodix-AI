//! Chercher sur le web (`websearch`, le texte et l'argument d'OpenCode v2.4.5, licence MIT,
//! `packages/core/src/tool/plugin/websearch.ts`, sans « using the user's selected search integration » : il n'y a pas
//! de choix ici) : le modèle pose une requête, Moodix la pose à Exa sans clé (`moodix_net::exa`) et rend les
//! résultats comme OpenCode (`## [titre](adresse)`, `Published: …`, les extraits), ou l'erreur exacte. Aucun résultat
//! est dit au modèle (« No search results found… »), jamais un vide.
//!
//! L'accord est demandé avant (genre `Recherche`, la requête en détail) : la requête part chez Exa. Ce qui revient est
//! borné à la part de la fenêtre du modèle (`Limites`).

use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use futures_util::future::BoxFuture;
use moodix_net::exa::{Exa, Resultat};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::accord::{Contexte, Demande, Genre};
use crate::outil::{Echec, Outil, Rendu, Spec, lire_arguments, texte};
use crate::taille::Limites;
use crate::workspace::Lieu;

pub const NOM: &str = "websearch";
/// Aucun résultat (OpenCode).
pub const AUCUN: &str = "No search results found. Please try a different query.";

pub struct Chercher {
    spec: Spec,
    exa: Exa,
    limites: Limites,
}

#[derive(Deserialize)]
struct Saisie {
    query: String,
}

/// L'année d'un instant (calendrier grégorien, en UTC).
pub fn annee(instant: SystemTime) -> i64 {
    let jours = instant.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() / 86_400) as i64;
    // Les jours depuis 1970 en date civile (Howard Hinnant, `civil_from_days`).
    let z = jours + 719_468;
    let ere = z.div_euclid(146_097);
    let jour_de_l_ere = z.rem_euclid(146_097);
    let annee_de_l_ere =
        (jour_de_l_ere - jour_de_l_ere / 1460 + jour_de_l_ere / 36_524 - jour_de_l_ere / 146_096) / 365;
    let jour_de_l_annee = jour_de_l_ere - (365 * annee_de_l_ere + annee_de_l_ere / 4 - annee_de_l_ere / 100);
    let mois = (5 * jour_de_l_annee + 2) / 153;
    annee_de_l_ere + ere * 400 + i64::from(mois >= 10)
}

/// Le texte d'OpenCode, l'année de `maintenant`.
fn spec(maintenant: SystemTime) -> Spec {
    let annee = annee(maintenant);
    Spec {
        nom: NOM.into(),
        description: format!(
            "Search the web. Use this for current information beyond knowledge cutoff.\n\nThe current year is {annee}. \
             Use this year when searching for recent information or current events."
        ),
        parametres: json!({
            "additionalProperties": false,
            "properties": {"query": {"description": "Websearch query", "type": "string"}},
            "required": ["query"],
            "type": "object",
        }),
    }
}

/// Les résultats tels que le modèle les lit (OpenCode).
pub fn rendu(resultats: &[Resultat]) -> String {
    if resultats.is_empty() {
        return AUCUN.into();
    }
    resultats
        .iter()
        .map(|resultat| {
            let titre = resultat.titre.as_deref().unwrap_or(&resultat.adresse);
            let publie = resultat
                .publie
                .as_ref()
                .map(|date| format!("\nPublished: {date}"))
                .unwrap_or_default();
            let contenu = resultat
                .contenu
                .as_ref()
                .map(|contenu| format!("\n\n{contenu}"))
                .unwrap_or_default();
            format!("## [{titre}]({}){publie}{contenu}", resultat.adresse)
        })
        .collect::<Vec<_>>()
        .join("\n\n")
}

impl Chercher {
    pub fn new(exa: Exa, limites: Limites) -> Self {
        Chercher {
            spec: spec(SystemTime::now()),
            exa,
            limites,
        }
    }

    async fn chercher(&self, saisie: Saisie, contexte: &Contexte<'_>) -> Result<Rendu, Echec> {
        let requete = saisie.query.trim();
        if requete.is_empty() {
            return Err(Echec::new("Websearch query is empty"));
        }
        contexte
            .obtenir(Demande {
                outil: NOM.into(),
                genre: Genre::Recherche,
                detail: requete.to_string(),
                chemin: PathBuf::new(),
                lieu: Lieu::Dehors,
                lecture_seule: true,
                supprime: false,
                continue_: false,
                ecrit: None,
                deplacements: None,
            })
            .await?;
        let resultats = self
            .exa
            .chercher(requete, contexte.annulation)
            .await
            .map_err(|erreur| Echec(erreur.pour_le_modele()))?;
        Ok(Rendu::Texte(self.limites.borner(&rendu(&resultats))))
    }
}

impl Outil for Chercher {
    fn spec(&self) -> &Spec {
        &self.spec
    }
    fn decrire(&self, arguments: &Value) -> String {
        texte(arguments, "query")
    }
    fn executer<'a>(&'a self, arguments: &'a Value, contexte: &'a Contexte<'a>) -> BoxFuture<'a, Result<Rendu, Echec>> {
        Box::pin(async move { self.chercher(lire_arguments(arguments)?, contexte).await })
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use std::time::Duration;

    #[test]
    fn l_annee_est_celle_du_calendrier() {
        let a = |secondes: u64| annee(UNIX_EPOCH + Duration::from_secs(secondes));
        assert_eq!(a(0), 1970);
        // 31/12/2026 23:59:59 et 01/01/2027 00:00:00, en UTC.
        assert_eq!(a(1_798_761_599), 2026);
        assert_eq!(a(1_798_761_600), 2027);
        // 29/02/2024.
        assert_eq!(a(1_709_164_800), 2024);
    }

    #[test]
    fn les_resultats_sont_rendus_comme_opencode() {
        let resultats = [
            Resultat {
                adresse: "https://a.test/".into(),
                titre: Some("A".into()),
                publie: Some("2026-03-01T00:00:00.000Z".into()),
                contenu: Some("Extrait A.".into()),
            },
            Resultat {
                adresse: "https://b.test/".into(),
                titre: None,
                publie: None,
                contenu: None,
            },
        ];
        assert_eq!(
            rendu(&resultats),
            "## [A](https://a.test/)\nPublished: 2026-03-01T00:00:00.000Z\n\nExtrait A.\n\n## [https://b.test/](https://b.test/)"
        );
        assert_eq!(rendu(&[]), AUCUN);
    }
}
