//! Les projets (lib/projects.mjs) : « Conversations » (`inbox`) toujours là, 1 000 au plus, des noms de 1 à 80
//! caractères. Supprimer un projet ne supprime rien d'autre : ses conversations vont dans « Sans projet »
//! (`conversations::deplacer_projet`).

use axolithe_core::{Code, Probleme};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};

use crate::Sql;
use crate::js::{espace, longueur, projet_valide};

pub const INBOX: &str = "inbox";
const MAX: i64 = 1000;

/// Un identifiant de projet : `inbox` ou un UUID (`projectId`).
pub fn verifier_id(valeur: Option<&Value>) -> Result<String, Probleme> {
    match valeur {
        Some(Value::String(id)) if projet_valide(id) => Ok(id.clone()),
        Some(_) | None => Err(Probleme::new(Code::ProjetInvalide)),
    }
}

fn nom(valeur: Option<&Value>) -> Result<String, Probleme> {
    let nom = valeur.and_then(Value::as_str).map(|nom| nom.trim_matches(espace));
    match nom {
        Some(nom) if !nom.is_empty() && longueur(nom) <= 80 => Ok(nom.to_string()),
        Some(_) | None => Err(Probleme::new(Code::NomProjetInvalide)),
    }
}

/// Les projets, dans l'ordre de la liste : `[{id, name, workspace?}]`, `workspace` seulement pour qui a un dossier.
pub fn liste(connexion: &Connection) -> Result<Vec<Value>, Probleme> {
    let mut requete = connexion
        .prepare_cached("SELECT id, nom, workspace FROM projets ORDER BY rang, rowid")
        .sql()?;
    let lignes = requete
        .query_map([], |ligne| {
            let mut projet = json!({ "id": ligne.get::<_, String>(0)?, "name": ligne.get::<_, String>(1)? });
            if let Some(dossier) = ligne
                .get::<_, Option<String>>(2)?
                .filter(|dossier| !dossier.trim().is_empty())
            {
                projet["workspace"] = json!(dossier);
            }
            Ok(projet)
        })
        .sql()?;
    lignes.collect::<rusqlite::Result<Vec<_>>>().sql()
}

/// Le projet `id`, ou « Projet introuvable. ».
pub fn exiger(connexion: &Connection, id: &str) -> Result<Value, Probleme> {
    if !projet_valide(id) {
        return Err(Probleme::new(Code::ProjetInvalide));
    }
    connexion
        .query_row("SELECT nom FROM projets WHERE id = ?1", params![id], |ligne| {
            ligne.get::<_, String>(0)
        })
        .optional()
        .sql()?
        .map(|nom| json!({ "id": id, "name": nom }))
        .ok_or_else(|| Probleme::new(Code::ProjetIntrouvable))
}

/// Un projet créé (sans `id`) ou renommé.
pub fn enregistrer(connexion: &Connection, entree: &serde_json::Map<String, Value>) -> Result<Value, Probleme> {
    let titre = nom(entree.get("name"))?;
    match entree.get("id") {
        Some(id) => {
            let id = verifier_id(Some(id))?;
            let change = connexion
                .execute("UPDATE projets SET nom = ?1 WHERE id = ?2", params![titre, id])
                .sql()?;
            if change == 0 {
                return Err(Probleme::new(Code::ProjetIntrouvable));
            }
            Ok(json!({ "id": id, "name": titre }))
        }
        None => {
            let (nombre, rang): (i64, i64) = connexion
                .query_row("SELECT COUNT(*), COALESCE(MAX(rang), 0) FROM projets", [], |ligne| {
                    Ok((ligne.get(0)?, ligne.get(1)?))
                })
                .sql()?;
            if nombre >= MAX {
                return Err(Probleme::new(Code::LimiteProjets));
            }
            let id = uuid::Uuid::new_v4().to_string();
            connexion
                .execute(
                    "INSERT INTO projets (id, nom, rang) VALUES (?1, ?2, ?3)",
                    params![id, titre, rang + 1],
                )
                .sql()?;
            Ok(json!({ "id": id, "name": titre }))
        }
    }
}

/// Retire un projet de la liste ; « Conversations » reste toujours.
pub fn retirer(connexion: &Connection, id: &str) -> Result<(), Probleme> {
    if !projet_valide(id) {
        return Err(Probleme::new(Code::ProjetInvalide));
    }
    if id == INBOX {
        return Err(Probleme::new(Code::ProjetConversationsGarde));
    }
    if connexion
        .execute("DELETE FROM projets WHERE id = ?1", params![id])
        .sql()?
        == 0
    {
        return Err(Probleme::new(Code::ProjetIntrouvable));
    }
    crate::accords::oublier_tout(connexion, id)?;
    Ok(())
}

/// Le Workspace du projet `id` : le dossier que l'agent lit et modifie, partagé par toutes ses conversations ; rien
/// pour un projet sans Workspace ou disparu (l'agent travaille alors sur tout l'ordinateur).
pub fn workspace(connexion: &Connection, id: &str) -> Result<Option<String>, Probleme> {
    Ok(connexion
        .query_row("SELECT workspace FROM projets WHERE id = ?1", params![id], |ligne| {
            ligne.get::<_, Option<String>>(0)
        })
        .optional()
        .sql()?
        .flatten()
        .filter(|dossier| !dossier.trim().is_empty()))
}

/// Le projet dont `dossier` est le Workspace, le premier de la liste ; rien quand aucun ne l'a.
pub fn par_workspace(connexion: &Connection, dossier: &str) -> Result<Option<String>, Probleme> {
    connexion
        .query_row(
            "SELECT id FROM projets WHERE workspace = ?1 ORDER BY rang, rowid LIMIT 1",
            params![dossier],
            |ligne| ligne.get(0),
        )
        .optional()
        .sql()
}

/// Choisit le Workspace du projet `id` (rien : tout l'ordinateur). Le dossier est vérifié avant, par qui sait lire
/// le disque. Rend vrai s'il a changé ; les accords retenus du projet sont alors oubliés : ils valaient pour l'autre dossier.
pub fn choisir_workspace(connexion: &Connection, id: &str, dossier: Option<&str>) -> Result<bool, Probleme> {
    let dossier = dossier.map(str::trim).filter(|dossier| !dossier.is_empty());
    exiger(connexion, id)?;
    let avant = workspace(connexion, id)?;
    if avant.as_deref() == dossier {
        return Ok(false);
    }
    connexion
        .execute("UPDATE projets SET workspace = ?1 WHERE id = ?2", params![dossier, id])
        .sql()?;
    crate::accords::oublier_tout(connexion, id)?;
    Ok(true)
}

/// Le nom d'un projet tel que l'utilisateur le lit ; '' pour « Sans projet » ou un projet disparu.
pub fn nom_de(connexion: &Connection, id: &str) -> Result<String, Probleme> {
    if id == INBOX {
        return Ok(String::new());
    }
    Ok(connexion
        .query_row("SELECT nom FROM projets WHERE id = ?1", params![id], |ligne| {
            ligne.get(0)
        })
        .optional()
        .sql()?
        .unwrap_or_default())
}

#[cfg(test)]
mod essais {
    use super::*;

    fn base() -> (tempfile::TempDir, Connection) {
        let dossier = tempfile::tempdir().unwrap();
        let chemin = dossier.path().join("axolithe.sqlite");
        drop(crate::Base::ouvrir(&chemin).unwrap());
        (dossier, Connection::open(chemin).unwrap())
    }

    #[test]
    fn un_projet_se_cree_se_renomme_et_se_retire_conversations_reste() {
        let (_dossier, connexion) = base();
        let projet = enregistrer(&connexion, json!({"name": "  Film  "}).as_object().unwrap()).unwrap();
        assert_eq!(projet["name"], "Film");
        let id = projet["id"].as_str().unwrap().to_string();
        enregistrer(&connexion, json!({"id": id, "name": "Court"}).as_object().unwrap()).unwrap();
        assert_eq!(
            liste(&connexion).unwrap(),
            vec![
                json!({"id": "inbox", "name": "Conversations"}),
                json!({"id": id, "name": "Court"})
            ]
        );
        assert_eq!(
            retirer(&connexion, INBOX).unwrap_err().code,
            Code::ProjetConversationsGarde
        );
        retirer(&connexion, &id).unwrap();
        assert_eq!(retirer(&connexion, &id).unwrap_err().code, Code::ProjetIntrouvable);
        assert_eq!(exiger(&connexion, &id).unwrap_err().code, Code::ProjetIntrouvable);
    }

    #[test]
    fn un_nom_vide_trop_long_ou_un_id_qui_n_en_est_pas_un_est_refuse() {
        let (_dossier, connexion) = base();
        for nom in [json!(""), json!("   "), json!("x".repeat(81)), json!(3)] {
            let erreur = enregistrer(&connexion, json!({"name": nom}).as_object().unwrap()).unwrap_err();
            assert_eq!(erreur.code, Code::NomProjetInvalide);
        }
        assert!(enregistrer(&connexion, json!({"name": "é".repeat(80)}).as_object().unwrap()).is_ok());
        let erreur = enregistrer(&connexion, json!({"id": ["inbox"], "name": "x"}).as_object().unwrap()).unwrap_err();
        assert_eq!(erreur.code, Code::ProjetInvalide);
        assert_eq!(
            verifier_id(Some(&json!("../x"))).unwrap_err().code,
            Code::ProjetInvalide
        );
    }

    #[test]
    fn le_workspace_d_un_projet_se_choisit_et_se_retire() {
        let (_dossier, connexion) = base();
        let projet = enregistrer(&connexion, json!({"name": "Film"}).as_object().unwrap()).unwrap();
        let id = projet["id"].as_str().unwrap().to_string();
        assert_eq!(workspace(&connexion, &id).unwrap(), None);
        assert!(choisir_workspace(&connexion, &id, Some("  F:\\phare ")).unwrap());
        assert_eq!(workspace(&connexion, &id).unwrap().as_deref(), Some("F:\\phare"));
        // La liste le dit avec lui, et rien pour un projet sans dossier.
        let dits = liste(&connexion).unwrap();
        for projet in &dits {
            let attendu = (projet["id"] == json!(id)).then_some("F:\\phare");
            assert_eq!(projet.get("workspace").and_then(Value::as_str), attendu);
        }
        assert!(dits.len() > 1);
        assert_eq!(par_workspace(&connexion, "F:\\phare").unwrap(), Some(id.clone()));
        assert_eq!(par_workspace(&connexion, "F:\\autre").unwrap(), None);
        // Le même dossier : rien ne change, l'accord retenu pour lui reste. « Sans projet » a le sien, à part.
        crate::accords::retenir(&connexion, &id, &crate::accords::Retenu::EcritureDehors).unwrap();
        assert!(!choisir_workspace(&connexion, &id, Some("F:\\phare")).unwrap());
        assert_eq!(crate::accords::liste(&connexion, &id).unwrap().len(), 1);
        assert_eq!(workspace(&connexion, INBOX).unwrap(), None);
        // Un autre dossier (ici : aucun) : les accords retenus pour l'ancien sont oubliés.
        assert!(choisir_workspace(&connexion, &id, Some(" ")).unwrap());
        assert_eq!(workspace(&connexion, &id).unwrap(), None);
        assert!(crate::accords::liste(&connexion, &id).unwrap().is_empty());
        // Retirer le projet oublie aussi ses accords.
        crate::accords::retenir(&connexion, &id, &crate::accords::Retenu::EcriturePartout).unwrap();
        retirer(&connexion, &id).unwrap();
        assert!(crate::accords::liste(&connexion, &id).unwrap().is_empty());
        // Un projet disparu n'a pas de Workspace, et ne peut pas en recevoir.
        assert_eq!(workspace(&connexion, "inconnu").unwrap(), None);
        assert_eq!(
            choisir_workspace(&connexion, &uuid::Uuid::new_v4().to_string(), Some("F:\\a"))
                .unwrap_err()
                .code,
            Code::ProjetIntrouvable
        );
    }
}
