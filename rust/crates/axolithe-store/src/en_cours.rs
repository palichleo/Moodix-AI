//! Les créations envoyées au moteur et pas encore rangées (`creations_en_cours`) : écrites avant que le moteur ne
//! reçoive le travail, retirées avec la prise rangée (`prises::mettre_et_finir`) ou quand la création n'a rien fait.
//! Une ligne qui reste au lancement est reprise par la création (rust/ARCHITECTURE.md § 11).

use rusqlite::{Connection, params};
use serde_json::{Map, Value};

use crate::Sql;
use axolithe_core::Probleme;

/// Une création en cours : ce qu'il faut pour ranger sa prise.
#[derive(Debug, Clone, PartialEq)]
pub struct EnCours {
    /// L'identifiant de la prise à venir.
    pub id: String,
    pub conversation: String,
    pub appel: Option<String>,
    /// Le nom du fichier que le moteur écrit, sans son extension.
    pub nom_de_sortie: String,
    /// `image`, `video`, `audio` ou `object`.
    pub media: String,
    /// La prise se range dans la base (l'historique gardé), sinon pour la session.
    pub ecrite: bool,
    pub commencee_le: String,
    /// La fiche de la prise, sans ses sorties.
    pub fiche: Map<String, Value>,
}

/// Garde une création en cours (la remplace si elle l'était déjà).
pub fn garder(connexion: &Connection, en_cours: &EnCours) -> Result<(), Probleme> {
    connexion
        .execute(
            "INSERT OR REPLACE INTO creations_en_cours \
             (id, conversation, appel, nom_de_sortie, media, ecrite, commencee_le, fiche) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                en_cours.id,
                en_cours.conversation,
                en_cours.appel,
                en_cours.nom_de_sortie,
                en_cours.media,
                en_cours.ecrite,
                en_cours.commencee_le,
                Value::Object(en_cours.fiche.clone()).to_string(),
            ],
        )
        .sql()?;
    Ok(())
}

/// La création n'a rien fait (arrêtée, échouée) : plus rien à reprendre.
pub fn retirer(connexion: &Connection, id: &str) -> Result<(), Probleme> {
    connexion
        .execute("DELETE FROM creations_en_cours WHERE id = ?1", params![id])
        .sql()?;
    Ok(())
}

/// Toutes les créations en cours, la plus ancienne d'abord. Une fiche qui ne se lit pas est rendue vide : la reprise
/// la retire sans rien ranger.
pub fn toutes(connexion: &Connection) -> Result<Vec<EnCours>, Probleme> {
    let mut requete = connexion
        .prepare(
            "SELECT id, conversation, appel, nom_de_sortie, media, ecrite, commencee_le, fiche \
             FROM creations_en_cours ORDER BY commencee_le, id",
        )
        .sql()?;
    let lignes = requete
        .query_map([], |ligne| {
            let fiche: String = ligne.get(7)?;
            Ok(EnCours {
                id: ligne.get(0)?,
                conversation: ligne.get(1)?,
                appel: ligne.get(2)?,
                nom_de_sortie: ligne.get(3)?,
                media: ligne.get(4)?,
                ecrite: ligne.get(5)?,
                commencee_le: ligne.get(6)?,
                fiche: serde_json::from_str::<Value>(&fiche)
                    .ok()
                    .and_then(|valeur| valeur.as_object().cloned())
                    .unwrap_or_default(),
            })
        })
        .sql()?;
    lignes.collect::<Result<Vec<_>, _>>().sql()
}

#[cfg(test)]
mod essais {
    use super::*;
    use crate::Base;

    #[test]
    fn une_creation_en_cours_se_garde_se_relit_et_se_retire() {
        let dossier = tempfile::tempdir().unwrap();
        let base = Base::ouvrir(&dossier.path().join("axolithe.sqlite")).unwrap();
        let connexion = base.tenir();
        let mut fiche = Map::new();
        fiche.insert("workflowName".into(), Value::from("Krea 2"));
        let en_cours = EnCours {
            id: "11111111-1111-4111-8111-111111111111".into(),
            conversation: "22222222-2222-4222-8222-222222222222".into(),
            appel: Some("call_1".into()),
            nom_de_sortie: "2026-12-15_10-00-00_krea-2_ab12".into(),
            media: "image".into(),
            ecrite: true,
            commencee_le: "2026-12-15T10:00:00.000Z".into(),
            fiche,
        };
        garder(&connexion, &en_cours).unwrap();
        assert_eq!(toutes(&connexion).unwrap(), vec![en_cours.clone()]);
        retirer(&connexion, &en_cours.id).unwrap();
        assert!(toutes(&connexion).unwrap().is_empty());
    }
}
