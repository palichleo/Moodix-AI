//! Les programmes que l'agent laisse tourner (format 13), gardés avec leur conversation : `history/<conversation>/programmes/`
//! tient leur sortie, la base ce qu'on en sait. Ce qu'un programme devient et l'avis que sa conversation en reçoit
//! (`arrivees`) s'écrivent ensemble : sa fin se dit une fois, même si Axolithe s'arrête au même moment.

use std::path::{Path, PathBuf};

use axolithe_core::Probleme;
use axolithe_core::ancien_nom::CAUSE_DE_L_APPLICATION;
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde_json::{Value, json};

use crate::Sql;
use crate::arrivees;
use crate::effacement::{Quoi, Reste};

/// Le dossier des sorties, dans celui de la conversation.
pub const DOSSIER: &str = "programmes";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Etat {
    EnCours,
    /// De lui-même, avec son code s'il est connu.
    Fini(Option<i32>),
    Arrete(Cause),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Cause {
    Utilisateur,
    Modele,
    Axolithe,
    Conversation,
}

impl Cause {
    const TOUTES: [Cause; 4] = [Cause::Utilisateur, Cause::Modele, Cause::Axolithe, Cause::Conversation];

    pub fn nom(self) -> &'static str {
        match self {
            Cause::Utilisateur => "utilisateur",
            Cause::Modele => "modele",
            Cause::Axolithe => CAUSE_DE_L_APPLICATION,
            Cause::Conversation => "conversation",
        }
    }
}

impl Etat {
    pub fn nom(self) -> &'static str {
        match self {
            Etat::EnCours => "en-cours",
            Etat::Fini(_) => "fini",
            Etat::Arrete(_) => "arrete",
        }
    }

    fn code(self) -> Option<i32> {
        match self {
            Etat::Fini(code) => code,
            Etat::EnCours | Etat::Arrete(_) => None,
        }
    }

    fn cause(self) -> Option<&'static str> {
        match self {
            Etat::Arrete(cause) => Some(cause.nom()),
            Etat::EnCours | Etat::Fini(_) => None,
        }
    }
}

/// Un programme.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Programme {
    pub conversation: String,
    pub numero: u32,
    pub commande: String,
    pub dossier: String,
    /// Une commande ordinaire qui a dépassé son délai.
    pub automatique: bool,
    pub etat: Etat,
    /// Sa dernière ligne écrite.
    pub derniere: String,
    /// L'adresse de cet ordinateur qu'il annonce.
    pub adresse: Option<String>,
    pub lance_le: String,
    pub fini_le: Option<String>,
}

impl Programme {
    /// Ce que la page en lit.
    pub fn json(&self) -> Value {
        json!({
            "conversation": self.conversation,
            "numero": self.numero,
            "commande": self.commande,
            "dossier": self.dossier,
            "automatique": self.automatique,
            "etat": self.etat.nom(),
            "cause": self.etat.cause(),
            "code": self.etat.code(),
            "derniere": self.derniere,
            // Il ne répond plus à son adresse une fois fini.
            "adresse": self.adresse.as_ref().filter(|_| self.etat == Etat::EnCours),
            "depuis": self.lance_le,
            "fini": self.fini_le,
        })
    }
}

/// Le dossier des sorties de `conversation` ; rien si ce n'est pas un identifiant.
pub fn dossier(historique: &Path, conversation: &str) -> Option<PathBuf> {
    crate::js::est_uuid(conversation).then(|| crate::conversations::dossier(historique, conversation).join(DOSSIER))
}

/// Celle du programme `numero`, dans ce dossier.
pub fn fichier(dossier: &Path, numero: u32) -> PathBuf {
    dossier.join(format!("{numero}.log"))
}

/// Le fichier où va la sortie du programme `numero`.
pub fn sortie(historique: &Path, conversation: &str, numero: u32) -> Option<PathBuf> {
    Some(fichier(&dossier(historique, conversation)?, numero))
}

const COLONNES: &str =
    "conversation, numero, commande, dossier, automatique, etat, cause, code, derniere, adresse, lance_le, fini_le";

fn lu(ligne: &Row<'_>) -> rusqlite::Result<Programme> {
    let etat: String = ligne.get(5)?;
    let cause: Option<String> = ligne.get(6)?;
    Ok(Programme {
        conversation: ligne.get(0)?,
        numero: ligne.get(1)?,
        commande: ligne.get(2)?,
        dossier: ligne.get(3)?,
        automatique: ligne.get(4)?,
        etat: match etat.as_str() {
            "en-cours" => Etat::EnCours,
            "arrete" => Etat::Arrete(
                Cause::TOUTES
                    .into_iter()
                    .find(|une| Some(une.nom()) == cause.as_deref())
                    .unwrap_or(Cause::Axolithe),
            ),
            _ => Etat::Fini(ligne.get(7)?),
        },
        derniere: ligne.get(8)?,
        adresse: ligne.get(9)?,
        lance_le: ligne.get(10)?,
        fini_le: ligne.get(11)?,
    })
}

/// Un programme part : son numéro dans sa conversation, qu'aucun autre n'y aura. (`neuf.numero` n'est pas lu.)
pub fn commencer(connexion: &mut Connection, neuf: &Programme) -> Result<u32, Probleme> {
    let transaction = connexion.transaction().sql()?;
    let numero: u32 = transaction
        .query_row(
            "SELECT COALESCE(MAX(numero), 0) + 1 FROM programmes WHERE conversation = ?1",
            params![neuf.conversation],
            |ligne| ligne.get(0),
        )
        .sql()?;
    transaction
        .execute(
            "INSERT INTO programmes (conversation, numero, commande, dossier, automatique, lance_le) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                neuf.conversation,
                numero,
                neuf.commande,
                neuf.dossier,
                neuf.automatique,
                neuf.lance_le
            ],
        )
        .sql()?;
    transaction.commit().sql()?;
    Ok(numero)
}

/// Un programme est fini ; `avis` : ce que sa conversation en apprend, dans la même écriture. Faux : sa ligne n'est plus là
/// (sa conversation effacée) ou disait déjà sa fin ; rien n'est alors écrit. Orphelin (`suivre_la_conversation`), il ne laisse rien.
pub fn finir(connexion: &mut Connection, fini: &Programme, avis: Option<&str>) -> Result<bool, Probleme> {
    let transaction = connexion.transaction().sql()?;
    let orphelins = transaction
        .execute(
            "DELETE FROM programmes WHERE conversation = ?1 AND numero = ?2 AND orphelin = 1",
            params![fini.conversation, fini.numero],
        )
        .sql()?;
    if orphelins > 0 {
        crate::effacement::messages_partis(&transaction, vec![sa_sortie(&fini.conversation, fini.numero)], false)?;
        transaction.commit().sql()?;
        return Ok(false);
    }
    let changees = transaction
        .execute(
            "UPDATE programmes SET etat = ?3, cause = ?4, code = ?5, derniere = ?6, adresse = ?7, fini_le = ?8 \
             WHERE conversation = ?1 AND numero = ?2 AND etat = 'en-cours'",
            params![
                fini.conversation,
                fini.numero,
                fini.etat.nom(),
                fini.etat.cause(),
                fini.etat.code(),
                fini.derniere,
                fini.adresse,
                fini.fini_le
            ],
        )
        .sql()?;
    if changees == 0 {
        return Ok(false);
    }
    if let Some(avis) = avis {
        arrivees::deposer_un_avis(&transaction, &fini.conversation, fini.numero, avis, false)?;
    }
    transaction.commit().sql()?;
    Ok(true)
}

fn lister(connexion: &Connection, ou: &str, valeurs: &[&dyn rusqlite::ToSql]) -> Result<Vec<Programme>, Probleme> {
    let mut requete = connexion
        .prepare(&format!(
            "SELECT {COLONNES} FROM programmes WHERE {ou} ORDER BY lance_le, conversation, numero"
        ))
        .sql()?;
    let lignes = requete.query_map(valeurs, lu).sql()?;
    lignes.collect::<rusqlite::Result<Vec<_>>>().sql()
}

/// Ceux de `conversation`, dans l'ordre où ils sont partis.
pub fn de(connexion: &Connection, conversation: &str) -> Result<Vec<Programme>, Probleme> {
    lister(connexion, "conversation = ?1", &[&conversation])
}

/// Ceux que la base dit en cours : au lancement, ceux d'un Axolithe qui n'est plus.
pub fn en_cours(connexion: &Connection) -> Result<Vec<Programme>, Probleme> {
    lister(connexion, "etat = 'en-cours'", &[])
}

pub fn un(connexion: &Connection, conversation: &str, numero: u32) -> Result<Option<Programme>, Probleme> {
    connexion
        .query_row(
            &format!("SELECT {COLONNES} FROM programmes WHERE conversation = ?1 AND numero = ?2"),
            params![conversation, numero],
            lu,
        )
        .optional()
        .sql()
}

fn sa_sortie(conversation: &str, numero: u32) -> Reste {
    Reste {
        conversation: conversation.to_owned(),
        quoi: Quoi::Fichier(format!("{DOSSIER}/{numero}.log")),
    }
}

/// La réponse que `conversation` donnait depuis `depuis` n'y est plus : ce qu'elle a lancé et qui a fini part, son avis aussi ;
/// ce qui tourne encore se voit toujours, et ne laissera rien en finissant (`finir`). Leurs sorties, à effacer.
pub(crate) fn suivre_la_conversation(
    connexion: &Connection,
    conversation: &str,
    depuis: &str,
) -> Result<Vec<Reste>, Probleme> {
    let siens = "conversation = ?1 AND lance_le >= ?2";
    connexion
        .execute(
            &format!("UPDATE programmes SET orphelin = 1 WHERE {siens} AND etat = 'en-cours'"),
            params![conversation, depuis],
        )
        .sql()?;
    let finis: Vec<u32> = connexion
        .prepare(&format!(
            "DELETE FROM programmes WHERE {siens} AND etat <> 'en-cours' RETURNING numero"
        ))
        .and_then(|mut requete| {
            let lignes = requete.query_map(params![conversation, depuis], |ligne| ligne.get(0))?;
            lignes.collect()
        })
        .sql()?;
    for numero in &finis {
        arrivees::oublier_l_avis(connexion, conversation, &numero.to_string(), "<axolithe_program>")?;
    }
    Ok(finis
        .into_iter()
        .map(|numero| sa_sortie(conversation, numero))
        .collect())
}

/// Oublie ceux de `conversation` (effacée pour de bon) ; leurs fichiers partent avec son dossier.
pub fn vider(connexion: &Connection, conversation: &str) -> Result<(), Probleme> {
    connexion
        .execute("DELETE FROM programmes WHERE conversation = ?1", params![conversation])
        .sql()?;
    Ok(())
}

/// Oublie ceux d'une conversation jamais enregistrée (l'historique éteint) dont le dossier n'est plus là, et les avis qui
/// l'attendaient.
pub fn elaguer(connexion: &Connection, historique: &Path) -> Result<(), Probleme> {
    let orphelines: Vec<String> = {
        let mut requete = connexion
            .prepare(
                "SELECT DISTINCT conversation FROM programmes \
                 WHERE etat <> 'en-cours' AND conversation NOT IN (SELECT id FROM conversations)",
            )
            .sql()?;
        let lignes = requete.query_map([], |ligne| ligne.get(0)).sql()?;
        lignes.collect::<rusqlite::Result<Vec<_>>>().sql()?
    };
    for conversation in orphelines {
        if !crate::conversations::dossier(historique, &conversation).exists() {
            vider(connexion, &conversation)?;
            arrivees::oublier_les_avis(connexion, &conversation)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod essais {
    use super::*;

    const UNE: &str = "11111111-1111-4111-8111-111111111111";
    const AUTRE: &str = "22222222-2222-4222-8222-222222222222";

    fn base() -> (tempfile::TempDir, Connection) {
        let dossier = tempfile::tempdir().unwrap();
        let chemin = dossier.path().join("axolithe.sqlite");
        drop(crate::Base::ouvrir(&chemin).unwrap());
        (dossier, Connection::open(chemin).unwrap())
    }

    fn neuf(conversation: &str) -> Programme {
        Programme {
            conversation: conversation.into(),
            numero: 0,
            commande: "npm run dev".into(),
            dossier: "F:\\site".into(),
            automatique: false,
            etat: Etat::EnCours,
            derniere: String::new(),
            adresse: None,
            lance_le: "2026-12-24T09:00:00.000Z".into(),
            fini_le: None,
        }
    }

    /// La réponse qui les avait lancés n'y est plus : le fini part avec son avis et sa sortie, celui qui tourne se voit encore, et ne
    /// laisse rien en finissant. Un d'avant reste.
    #[test]
    fn les_programmes_d_une_reponse_partie_ne_laissent_rien() {
        let (dossier, mut connexion) = base();
        let lance = |heure: &str| Programme {
            lance_le: format!("2026-12-24T{heure}:00:00.000Z"),
            ..neuf(UNE)
        };
        let sorties = dossier.path().join("history").join(UNE).join(DOSSIER);
        std::fs::create_dir_all(&sorties).unwrap();
        for heure in ["08", "09", "10"] {
            let numero = commencer(&mut connexion, &lance(heure)).unwrap();
            std::fs::write(sorties.join(format!("{numero}.log")), "sortie").unwrap();
        }
        let finie = |numero: u32| Programme {
            numero,
            etat: Etat::Fini(Some(0)),
            ..neuf(UNE)
        };
        let avis = |numero: u32| format!("<axolithe_program>\nProgram {numero} (npm run dev) ended.");
        for numero in [1, 2] {
            assert!(finir(&mut connexion, &finie(numero), Some(&avis(numero))).unwrap());
        }
        let restes = suivre_la_conversation(&connexion, UNE, "2026-12-24T08:30:00.000Z").unwrap();
        assert_eq!(restes, [sa_sortie(UNE, 2)]);
        let numeros =
            |connexion: &Connection| -> Vec<u32> { de(connexion, UNE).unwrap().iter().map(|un| un.numero).collect() };
        assert_eq!(numeros(&connexion), [1, 3]);
        assert!(
            !finir(&mut connexion, &finie(3), Some(&avis(3))).unwrap(),
            "rien ne s'annonce"
        );
        assert_eq!(numeros(&connexion), [1]);
        crate::effacement::finir(&connexion);
        assert!(sorties.join("1.log").exists() && !sorties.join("3.log").exists());
        let dits = arrivees::prendre(&connexion, UNE, usize::MAX).unwrap();
        assert_eq!(dits.len(), 1);
        assert_eq!(dits[0].nouveau["message"]["content"], avis(1));
    }

    #[test]
    fn un_programme_garde_son_numero_et_sa_fin_se_dit_une_fois() {
        let (_dossier, mut connexion) = base();
        assert_eq!(commencer(&mut connexion, &neuf(UNE)).unwrap(), 1);
        assert_eq!(commencer(&mut connexion, &neuf(UNE)).unwrap(), 2);
        assert_eq!(commencer(&mut connexion, &neuf(AUTRE)).unwrap(), 1);
        assert_eq!(en_cours(&connexion).unwrap().len(), 3);
        let fini = Programme {
            numero: 2,
            etat: Etat::Fini(Some(-1)),
            derniere: "port pris".into(),
            adresse: Some("http://localhost:4173/".into()),
            fini_le: Some("2026-12-24T09:05:00.000Z".into()),
            ..neuf(UNE)
        };
        assert!(finir(&mut connexion, &fini, Some("Program 2 ended")).unwrap());
        assert_eq!(un(&connexion, UNE, 2).unwrap().unwrap(), fini);
        assert_eq!(
            fini.json(),
            json!({"conversation": UNE, "numero": 2, "commande": "npm run dev", "dossier": "F:\\site", "automatique": false,
                "etat": "fini", "cause": null, "code": -1, "derniere": "port pris", "adresse": null,
                "depuis": "2026-12-24T09:00:00.000Z", "fini": "2026-12-24T09:05:00.000Z"})
        );
        // Une seconde fin (Axolithe relancé entre-temps) ne change rien et ne redit rien.
        let encore = Programme {
            etat: Etat::Arrete(Cause::Axolithe),
            ..fini.clone()
        };
        assert!(!finir(&mut connexion, &encore, Some("encore")).unwrap());
        let avis = arrivees::prendre(&connexion, UNE, usize::MAX).unwrap();
        assert_eq!(avis.len(), 1);
        assert_eq!(avis[0].nouveau["message"]["content"], "Program 2 ended");

        let arrete = Programme {
            numero: 1,
            etat: Etat::Arrete(Cause::Utilisateur),
            ..neuf(UNE)
        };
        assert!(finir(&mut connexion, &arrete, None).unwrap());
        assert_eq!(un(&connexion, UNE, 1).unwrap().unwrap().etat, arrete.etat);
        assert_eq!(arrete.json()["cause"], "utilisateur");
        assert_eq!(de(&connexion, UNE).unwrap().len(), 2);
        vider(&connexion, UNE).unwrap();
        assert!(de(&connexion, UNE).unwrap().is_empty() && de(&connexion, AUTRE).unwrap().len() == 1);
    }

    #[test]
    fn ceux_d_une_conversation_jamais_enregistree_partent_avec_son_dossier() {
        let (dossier, mut connexion) = base();
        let historique = dossier.path().join("history");
        let fichier = sortie(&historique, UNE, 1).unwrap();
        std::fs::create_dir_all(fichier.parent().unwrap()).unwrap();
        commencer(&mut connexion, &neuf(UNE)).unwrap();
        let fini = Programme {
            numero: 1,
            etat: Etat::Fini(Some(0)),
            ..neuf(UNE)
        };
        finir(&mut connexion, &fini, Some("fini")).unwrap();
        elaguer(&connexion, &historique).unwrap();
        assert_eq!(de(&connexion, UNE).unwrap().len(), 1);
        std::fs::remove_dir_all(&historique).unwrap();
        elaguer(&connexion, &historique).unwrap();
        assert!(de(&connexion, UNE).unwrap().is_empty());
        assert!(arrivees::prendre(&connexion, UNE, usize::MAX).unwrap().is_empty());
        assert_eq!(sortie(&historique, "../ailleurs", 1), None);
    }
}
