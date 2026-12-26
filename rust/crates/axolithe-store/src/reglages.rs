//! Les réglages : un objet JSON par clé, écrit en entier, ses clés dans leur ordre. Ce qui les vérifie vit dans
//! leur domaine (les réglages du chat dans `axolithe-engines`, ceux de la génération dans `axolithe-create`…).

use axolithe_core::Probleme;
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
    /// Les fichiers des prises effacées que Windows tenait encore, réessayés (effacements.json).
    Effacements,
    /// Les comptes cloud : créations, accord, plafond, « Vos données », le compte de chaque modèle
    /// (cloud-settings.json).
    Cloud,
    /// Le registre des dépenses cloud d'avant, illisible, mis de côté et pas encore vu
    /// (cloud-spending.set-aside.json).
    CloudRegistreDeCote,
    /// Le registre des fichiers des modèles d'une création (generation-assets.json).
    FichiersGeneration,
    /// L'état des workflows : modifications, cachés, parties changées (workflow-natives.json).
    EtatWorkflows,
    /// Les réglages gardés par le Studio pour chaque modèle (studio-presets.json).
    PrereglagesStudio,
    /// La dernière durée de chaque création, par workflow et par taille (generation-timing.json).
    DureesGeneration,
    /// Les versions des modèles choisies, leurs réglages et « Proposé à Axolithe » (model-versions.json).
    VersionsModeles,
    /// Les choix de l'utilisateur sur ses modèles : défauts par usage, mots réécrits, modèles CLOUD ajoutés et
    /// proposés (model-choices.json).
    ChoixModeles,
    /// La dictée : sa langue, sa place, ses mots (dictation.json).
    Dictee,
    /// La voix : son modèle et le dossier de ses fichiers (voice.json).
    Voix,
    /// Les modèles de chat distants (remote-llms.json) : les connexions et celle du chat, jamais leurs clés.
    Distants,
    /// La capacité Agent (agent.json) : allumée ou non (allumée s'il n'est pas écrit). Le Workspace est gardé avec
    /// son projet (`projets::workspace`).
    Agent,
}

impl Cle {
    pub fn nom(self) -> &'static str {
        match self {
            Cle::Config => "config",
            Cle::Preferences => "preferences",
            Cle::Generation => "generation",
            Cle::Consignes => "consignes",
            Cle::Modeles => "models",
            Cle::Effacements => "effacements",
            Cle::Cloud => "cloud-settings",
            Cle::CloudRegistreDeCote => "cloud-spending-set-aside",
            Cle::FichiersGeneration => "generation-assets",
            Cle::EtatWorkflows => "workflow-natives",
            Cle::PrereglagesStudio => "studio-presets",
            Cle::DureesGeneration => "generation-timing",
            Cle::VersionsModeles => "model-versions",
            Cle::ChoixModeles => "model-choices",
            Cle::Dictee => "dictee",
            Cle::Voix => "voix",
            Cle::Distants => "remote-llms",
            Cle::Agent => "agent",
        }
    }
}

/// Le réglage `cle` lu dans une connexion déjà tenue (une transaction).
pub fn lire_dans(connexion: &rusqlite::Connection, cle: Cle) -> Result<Option<Value>, Probleme> {
    let texte: Option<String> = connexion
        .query_row(
            "SELECT json FROM reglages WHERE cle = ?1",
            params![cle.nom()],
            |ligne| ligne.get(0),
        )
        .optional()
        .map_err(Probleme::interne)?;
    texte
        .map(|texte| axolithe_core::json::lire(texte.as_bytes()).map_err(Probleme::interne))
        .transpose()
}

/// Le réglage `cle` écrit dans une connexion déjà tenue (une transaction) ; rien l'efface.
pub fn ecrire_dans(connexion: &rusqlite::Connection, cle: Cle, valeur: Option<&Value>) -> Result<(), Probleme> {
    match valeur {
        Some(valeur) => connexion.execute(
            "INSERT INTO reglages (cle, json) VALUES (?1, ?2) ON CONFLICT (cle) DO UPDATE SET json = excluded.json",
            params![cle.nom(), valeur.to_string()],
        ),
        None => connexion.execute("DELETE FROM reglages WHERE cle = ?1", params![cle.nom()]),
    }
    .map_err(Probleme::interne)?;
    Ok(())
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
        .map(|texte| axolithe_core::json::lire(texte.as_bytes()).map_err(Probleme::interne))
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

/// Change le réglage `cle` d'un seul geste : `changer` reçoit ce qui est gardé et rend ce qui l'est ensuite. Lu puis écrit
/// en deux fois, deux changements arrivés ensemble en perdaient un.
pub async fn changer(
    base: &Base,
    cle: Cle,
    changer: impl FnOnce(Option<&Value>) -> Result<Value, Probleme> + Send + 'static,
) -> Result<Value, Probleme> {
    base.faire(move |connexion| {
        let suivant = changer(lire_dans(connexion, cle)?.as_ref())?;
        ecrire_dans(connexion, cle, Some(&suivant))?;
        Ok(suivant)
    })
    .await
}

#[cfg(test)]
mod essais {
    use super::*;

    #[tokio::test]
    async fn des_changements_arrives_ensemble_sont_tous_gardes() {
        let dossier = tempfile::tempdir().unwrap();
        let base = Base::ouvrir(&dossier.path().join("axolithe.sqlite")).unwrap();
        let mut faits = tokio::task::JoinSet::new();
        for n in 0..20 {
            let base = base.clone();
            faits.spawn(async move {
                changer(&base, Cle::Preferences, move |avant| {
                    let mut suivant = avant.cloned().unwrap_or_else(|| serde_json::json!({}));
                    suivant[format!("reglage-{n}")] = serde_json::json!(n);
                    Ok(suivant)
                })
                .await
            });
        }
        while let Some(fait) = faits.join_next().await {
            fait.unwrap().unwrap();
        }
        let garde = lire(&base, Cle::Preferences).await.unwrap().unwrap();
        assert_eq!(garde.as_object().unwrap().len(), 20);
        // Refusé : rien n'est écrit.
        let refus = changer(&base, Cle::Preferences, |_| {
            Err(Probleme::new(axolithe_core::Code::ActionInvalide))
        })
        .await;
        assert!(refus.is_err());
        assert_eq!(lire(&base, Cle::Preferences).await.unwrap().unwrap(), garde);
    }

    #[tokio::test]
    async fn un_reglage_se_relit_tel_qu_il_a_ete_ecrit() {
        let dossier = tempfile::tempdir().unwrap();
        let base = Base::ouvrir(&dossier.path().join("axolithe.sqlite")).unwrap();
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
