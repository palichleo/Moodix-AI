//! Les réglages : un objet JSON par clé, écrit en entier, ses clés dans leur ordre. Ce qui les vérifie vit dans
//! leur domaine (les réglages du chat dans `moodix-engines`, ceux de la génération dans `moodix-create`…).

use moodix_core::Probleme;
use rusqlite::{OptionalExtension, params};
use serde_json::Value;

use crate::Base;

/// Les clés connues : une par ancien fichier de réglages.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Cle {
    /// Le modèle de chat local (config.json).
    Config,
    /// Les préférences de la page (preferences.json).
    Preferences,
    /// La génération (generation.json).
    Generation,
    /// Les consignes globales (global-context.json).
    Consignes,
    /// « Vos LLM » (models.json) : les LLM enregistrés, ceux retirés, la mémoire de chacun.
    Modeles,
}

impl Cle {
    pub fn nom(self) -> &'static str {
        match self {
            Cle::Config => "config",
            Cle::Preferences => "preferences",
            Cle::Generation => "generation",
            Cle::Consignes => "consignes",
            Cle::Modeles => "models",
        }
    }
}

/// Le réglage `cle`, tel qu'il a été écrit ; rien s'il ne l'a jamais été. Un JSON illisible est une erreur
/// inattendue : la base n'écrit que ce qu'elle a vérifié.
pub async fn lire(base: &Base, cle: Cle) -> Result<Option<Value>, Probleme> {
    let texte: Option<String> = base
        .avec(move |connexion| {
            connexion
                .query_row(
                    "SELECT json FROM reglages WHERE cle = ?1",
                    params![cle.nom()],
                    |ligne| ligne.get(0),
                )
                .optional()
        })
        .await?;
    texte
        .map(|texte| serde_json::from_str(&texte).map_err(Probleme::interne))
        .transpose()
}

/// Écrit le réglage `cle` en entier.
pub async fn ecrire(base: &Base, cle: Cle, valeur: &Value) -> Result<(), Probleme> {
    let texte = serde_json::to_string(valeur).map_err(Probleme::interne)?;
    base.avec(move |connexion| {
        connexion.execute(
            "INSERT INTO reglages (cle, json) VALUES (?1, ?2) ON CONFLICT (cle) DO UPDATE SET json = excluded.json",
            params![cle.nom(), texte],
        )
    })
    .await?;
    Ok(())
}

#[cfg(test)]
mod essais {
    use super::*;

    #[tokio::test]
    async fn un_reglage_se_relit_tel_qu_il_a_ete_ecrit() {
        let dossier = tempfile::tempdir().unwrap();
        let base = Base::ouvrir(&dossier.path().join("moodix.sqlite")).unwrap();
        assert_eq!(lire(&base, Cle::Preferences).await.unwrap(), None);
        let valeur: Value = serde_json::from_str(r#"{"zeta":1,"alpha":{"b":2,"a":"été"}}"#).unwrap();
        ecrire(&base, Cle::Preferences, &valeur).await.unwrap();
        ecrire(&base, Cle::Preferences, &valeur).await.unwrap();
        let relu = lire(&base, Cle::Preferences).await.unwrap().unwrap();
        assert_eq!(
            serde_json::to_string(&relu).unwrap(),
            r#"{"zeta":1,"alpha":{"b":2,"a":"été"}}"#
        );
    }
}
