//! Les accords retenus pour un projet (« Toujours autoriser »), valables pour toutes ses conversations, quel que soit
//! le fournisseur du modèle : une commande exacte, lire ou écrire dans un dossier hors du Workspace (ou, retenu avant le
//! 22/12, partout hors de lui), écrire dans le Workspace, ou lire
//! ou écrire sur tout l'ordinateur quand le projet n'a pas de Workspace. Ils ne
//! s'écrivent que sur une réponse de l'utilisateur (la zone de demande) ; ils se retirent un par un, et tous quand le
//! Workspace du projet change ou que le projet est retiré.

use axolithe_core::Probleme;
use rusqlite::{Connection, params};
use serde_json::{Value, json};

use crate::Sql;

/// Un accord retenu.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Retenu {
    /// Cette commande, au caractère près.
    Commande(String),
    /// Lire hors du Workspace, partout : retenu par une version d'avant, toujours honoré.
    LectureDehors,
    /// Sans Workspace, lire sur tout l'ordinateur.
    LecturePartout,
    /// Écrire dans le Workspace (demandé au niveau « Toujours demander »).
    EcritureDedans,
    /// Écrire hors du Workspace, partout : retenu par une version d'avant, toujours honoré.
    EcritureDehors,
    /// Sans Workspace, écrire sur tout l'ordinateur.
    EcriturePartout,
    /// Lire dans ce dossier, hors du Workspace (son chemin réel, gardé à la place de la commande).
    LectureDossier(String),
    /// Écrire dans ce dossier, hors du Workspace.
    EcritureDossier(String),
    /// Lire les pages de ce site (son hôte, gardé à la place de la commande).
    Site(String),
    /// Chercher sur le web (demandé au niveau « Toujours demander »).
    Recherche,
    /// Chercher dans les autres conversations avec un modèle en ligne (demandé au niveau « Toujours demander »).
    Conversations,
}

/// Les genres retenus sans commande.
const SANS_COMMANDE: [Retenu; 7] = [
    Retenu::Conversations,
    Retenu::Recherche,
    Retenu::LectureDehors,
    Retenu::LecturePartout,
    Retenu::EcritureDedans,
    Retenu::EcritureDehors,
    Retenu::EcriturePartout,
];

impl Retenu {
    /// Son genre, tel que la base et la page le disent.
    pub fn genre(&self) -> &'static str {
        match self {
            Retenu::Commande(_) => "commande",
            Retenu::LectureDehors => "lecture-dehors",
            Retenu::LecturePartout => "lecture-partout",
            Retenu::EcritureDedans => "ecriture-dedans",
            Retenu::EcritureDehors => "ecriture-dehors",
            Retenu::EcriturePartout => "ecriture-partout",
            Retenu::LectureDossier(_) => "lecture-dossier",
            Retenu::EcritureDossier(_) => "ecriture-dossier",
            Retenu::Site(_) => "site",
            Retenu::Recherche => "recherche",
            Retenu::Conversations => "conversations",
        }
    }

    fn commande(&self) -> &str {
        match self {
            Retenu::Commande(commande)
            | Retenu::Site(commande)
            | Retenu::LectureDossier(commande)
            | Retenu::EcritureDossier(commande) => commande,
            Retenu::LectureDehors
            | Retenu::LecturePartout
            | Retenu::EcritureDedans
            | Retenu::EcritureDehors
            | Retenu::EcriturePartout
            | Retenu::Recherche
            | Retenu::Conversations => "",
        }
    }

    /// Lu tel que la page le dit (`{genre, commande}`) ; rien s'il n'en est pas un.
    pub fn depuis(genre: &str, commande: &str) -> Option<Retenu> {
        match genre {
            "commande" if !commande.is_empty() => Some(Retenu::Commande(commande.to_string())),
            "site" if !commande.is_empty() => Some(Retenu::Site(commande.to_string())),
            "lecture-dossier" if !commande.is_empty() => Some(Retenu::LectureDossier(commande.to_string())),
            "ecriture-dossier" if !commande.is_empty() => Some(Retenu::EcritureDossier(commande.to_string())),
            _ => SANS_COMMANDE.into_iter().find(|retenu| retenu.genre() == genre),
        }
    }

    /// Ce que la page en lit.
    pub fn json(&self) -> Value {
        json!({ "genre": self.genre(), "commande": self.commande() })
    }
}

/// Retient `retenu` pour le projet `projet`.
pub fn retenir(connexion: &Connection, projet: &str, retenu: &Retenu) -> Result<(), Probleme> {
    connexion
        .execute(
            "INSERT INTO accords (projet, genre, commande, retenu_le) VALUES (?1, ?2, ?3, ?4) \
             ON CONFLICT (projet, genre, commande) DO NOTHING",
            params![projet, retenu.genre(), retenu.commande(), crate::instants::maintenant()],
        )
        .sql()?;
    Ok(())
}

/// Les accords retenus du projet, dans l'ordre où ils l'ont été.
pub fn liste(connexion: &Connection, projet: &str) -> Result<Vec<Retenu>, Probleme> {
    let mut requete = connexion
        .prepare_cached("SELECT genre, commande FROM accords WHERE projet = ?1 ORDER BY retenu_le, rowid")
        .sql()?;
    let lignes = requete
        .query_map(params![projet], |ligne| {
            Ok((ligne.get::<_, String>(0)?, ligne.get::<_, String>(1)?))
        })
        .sql()?
        .collect::<rusqlite::Result<Vec<_>>>()
        .sql()?;
    Ok(lignes
        .iter()
        .filter_map(|(genre, commande)| Retenu::depuis(genre, commande))
        .collect())
}

/// Retire un accord retenu ; vrai s'il l'était.
pub fn oublier(connexion: &Connection, projet: &str, retenu: &Retenu) -> Result<bool, Probleme> {
    let retires = connexion
        .execute(
            "DELETE FROM accords WHERE projet = ?1 AND genre = ?2 AND commande = ?3",
            params![projet, retenu.genre(), retenu.commande()],
        )
        .sql()?;
    Ok(retires > 0)
}

/// Retire tous les accords du projet.
pub fn oublier_tout(connexion: &Connection, projet: &str) -> Result<(), Probleme> {
    connexion
        .execute("DELETE FROM accords WHERE projet = ?1", params![projet])
        .sql()?;
    Ok(())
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
    fn un_accord_retenu_vaut_pour_son_projet_seulement_et_se_retire() {
        let (_dossier, connexion) = base();
        let npm = Retenu::Commande("npm test".into());
        retenir(&connexion, "inbox", &npm).unwrap();
        retenir(&connexion, "inbox", &npm).unwrap();
        retenir(&connexion, "inbox", &Retenu::EcritureDehors).unwrap();
        // Un site retenu (format 7) : son hôte à la place de la commande.
        let site = Retenu::Site("docs.rs".into());
        retenir(&connexion, "inbox", &site).unwrap();
        assert!(liste(&connexion, "inbox").unwrap().contains(&site));
        assert!(oublier(&connexion, "inbox", &site).unwrap());
        assert_eq!(
            liste(&connexion, "inbox").unwrap(),
            vec![npm.clone(), Retenu::EcritureDehors]
        );
        assert!(liste(&connexion, "autre").unwrap().is_empty());
        // Une autre commande n'est pas la même : « npm test -- a » n'est pas « npm test ».
        assert!(
            !liste(&connexion, "inbox")
                .unwrap()
                .contains(&Retenu::Commande("npm test -- a".into()))
        );
        assert!(oublier(&connexion, "inbox", &npm).unwrap());
        assert!(!oublier(&connexion, "inbox", &npm).unwrap());
        assert_eq!(liste(&connexion, "inbox").unwrap(), vec![Retenu::EcritureDehors]);
        oublier_tout(&connexion, "inbox").unwrap();
        assert!(liste(&connexion, "inbox").unwrap().is_empty());
    }

    #[test]
    fn un_genre_inconnu_ou_une_commande_vide_n_est_pas_un_accord() {
        assert_eq!(Retenu::depuis("commande", ""), None);
        assert_eq!(Retenu::depuis("site", ""), None);
        assert_eq!(Retenu::depuis("site", "docs.rs"), Some(Retenu::Site("docs.rs".into())));
        assert_eq!(
            Retenu::Site("docs.rs".into()).json(),
            json!({"genre": "site", "commande": "docs.rs"})
        );
        assert_eq!(Retenu::depuis("ecriture-dossier", ""), None);
        for retenu in [
            Retenu::LectureDossier("F:\\Documents".into()),
            Retenu::EcritureDossier("F:\\Documents".into()),
        ] {
            assert_eq!(retenu.json()["commande"], "F:\\Documents");
            assert_eq!(Retenu::depuis(retenu.genre(), "F:\\Documents"), Some(retenu));
        }
        assert_eq!(Retenu::depuis("tout", ""), None);
        for retenu in SANS_COMMANDE {
            assert_eq!(Retenu::depuis(retenu.genre(), ""), Some(retenu.clone()));
        }
        assert_eq!(Retenu::depuis("lecture-dehors", ""), Some(Retenu::LectureDehors));
        assert_eq!(
            Retenu::depuis("commande", "npm test"),
            Some(Retenu::Commande("npm test".into()))
        );
        assert_eq!(
            Retenu::EcriturePartout.json(),
            json!({"genre": "ecriture-partout", "commande": ""})
        );
    }
}
