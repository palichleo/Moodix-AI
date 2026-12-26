//! Les tours de l'agent conduits par le serveur (table `tours`, ARCHITECTURE.md § 7) : une ligne par demande, son
//! état, l'effet commencé et son JSON. La crate `axolithe-boucle` en donne le sens (états fermés, effets) ; ici, la
//! ligne seule, lue et écrite dans la transaction de l'appelant.

use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;

use crate::Sql;
use crate::instants;
use axolithe_core::Probleme;

/// Les états d'un tour fini : sa ligne n'est plus lue au lancement.
pub const FINIS: [&str; 3] = ["fini", "interrompu", "echec"];

/// Les tours gardés, au plus : les plus anciens finis partent (un tour fini ne sert plus qu'à le relire un moment).
const GARDES: i64 = 500;

/// Une ligne de la table.
#[derive(Debug, Clone, PartialEq)]
pub struct Ligne {
    pub id: String,
    pub conversation: String,
    pub etat: String,
    pub cree_le: String,
    pub modifie_le: String,
    /// L'effet commencé et pas encore enregistré comme fini (son JSON).
    pub en_cours: Option<Value>,
    pub json: Value,
}

/// Une ligne telle que SQLite la rend, colonne par colonne.
type Brute = (String, String, String, String, String, Option<String>, String);

fn depuis(ligne: &rusqlite::Row<'_>) -> rusqlite::Result<Brute> {
    Ok((
        ligne.get(0)?,
        ligne.get(1)?,
        ligne.get(2)?,
        ligne.get(3)?,
        ligne.get(4)?,
        ligne.get(5)?,
        ligne.get(6)?,
    ))
}

fn lue(brute: Brute) -> Result<Ligne, Probleme> {
    let (id, conversation, etat, cree_le, modifie_le, en_cours, json) = brute;
    let lire = |texte: &str| axolithe_core::json::lire(texte.as_bytes()).map_err(Probleme::interne);
    Ok(Ligne {
        id,
        conversation,
        etat,
        cree_le,
        modifie_le,
        en_cours: en_cours.as_deref().map(lire).transpose()?,
        json: lire(&json)?,
    })
}

const COLONNES: &str = "id, conversation, etat, cree_le, modifie_le, en_cours, json";

/// Écrit la ligne (la crée ou la remplace) ; `modifie_le` devient maintenant.
pub fn ecrire(connexion: &Connection, ligne: &Ligne) -> Result<(), Probleme> {
    let maintenant = instants::maintenant();
    connexion
        .execute(
            "INSERT INTO tours (id, conversation, etat, cree_le, modifie_le, en_cours, json)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT (id) DO UPDATE SET etat = excluded.etat, modifie_le = excluded.modifie_le,
                en_cours = excluded.en_cours, json = excluded.json",
            params![
                ligne.id,
                ligne.conversation,
                ligne.etat,
                ligne.cree_le,
                maintenant,
                ligne.en_cours.as_ref().map(Value::to_string),
                ligne.json.to_string(),
            ],
        )
        .sql()?;
    if FINIS.contains(&ligne.etat.as_str()) {
        connexion
            .execute(
                "DELETE FROM tours WHERE etat IN ('fini', 'interrompu', 'echec') AND id NOT IN (
                    SELECT id FROM tours ORDER BY modifie_le DESC, id DESC LIMIT ?1)",
                params![GARDES],
            )
            .sql()?;
    }
    Ok(())
}

pub fn lire(connexion: &Connection, id: &str) -> Result<Option<Ligne>, Probleme> {
    let brute = connexion
        .query_row(
            &format!("SELECT {COLONNES} FROM tours WHERE id = ?1"),
            params![id],
            depuis,
        )
        .optional()
        .sql()?;
    brute.map(lue).transpose()
}

/// Les tours pas finis, du plus ancien au plus récent. Un JSON abîmé y est `null` : sa ligne reste à finir, et n'empêche
/// pas de lire les autres.
pub fn ouverts(connexion: &Connection) -> Result<Vec<Ligne>, Probleme> {
    let mut requete = connexion
        .prepare_cached(&format!(
            "SELECT {COLONNES} FROM tours WHERE etat NOT IN ('fini', 'interrompu', 'echec') ORDER BY cree_le, id"
        ))
        .sql()?;
    let lignes = requete.query_map([], depuis).sql()?;
    let mut tours = Vec::new();
    let lisible = |texte: &String| axolithe_core::json::lire(texte.as_bytes()).is_ok();
    for brute in lignes {
        let mut brute = brute.sql()?;
        brute.5 = brute.5.filter(lisible);
        if !lisible(&brute.6) {
            brute.6 = Value::Null.to_string();
        }
        tours.push(lue(brute)?);
    }
    Ok(tours)
}

/// Les étapes gardées avec chaque tour de `conversation`.
pub(crate) fn etapes_de(connexion: &Connection, conversation: &str) -> Result<Vec<(String, Value)>, Probleme> {
    let mut requete = connexion
        .prepare_cached(
            "SELECT id, json_extract(json, '$.etapes') FROM tours WHERE conversation = ?1 AND json_valid(json)
             AND json_type(json, '$.etapes') = 'array'",
        )
        .sql()?;
    let lignes = requete
        .query_map(params![conversation], |ligne| {
            Ok((ligne.get(0)?, ligne.get::<_, String>(1)?))
        })
        .sql()?;
    lignes
        .map(|ligne| {
            let (id, etapes) = ligne.sql()?;
            Ok((
                id,
                axolithe_core::json::lire(etapes.as_bytes()).map_err(Probleme::interne)?,
            ))
        })
        .collect()
}

pub(crate) fn remplacer_les_etapes(connexion: &Connection, id: &str, etapes: &Value) -> Result<(), Probleme> {
    connexion
        .execute(
            "UPDATE tours SET json = json_set(json, '$.etapes', json(?2)) WHERE id = ?1",
            params![id, etapes.to_string()],
        )
        .sql()?;
    Ok(())
}

/// La réponse que `conversation` donnait depuis `depuis` n'y est plus : ses tours finis oublient ce qu'elle disait, et gardent ce
/// qu'une réponse suivante lit encore d'eux (quand ils ont eu lieu, comment ils ont fini, ce qui leur était montré).
pub(crate) fn oublier(connexion: &Connection, conversation: &str, depuis: &str) -> Result<(), Probleme> {
    connexion
        .execute(
            "UPDATE tours SET en_cours = NULL, json = json_remove(
                json_set(json, '$.texte', '', '$.raisonnement', '', '$.note', ''),
                '$.etapes', '$.taches', '$.attente', '$.creation', '$.plan', '$.personnage', '$.bloc', '$.fin.erreur',
                '$.demande.screen', '$.demande.lookedBefore')
             WHERE conversation = ?1 AND modifie_le >= ?2 AND etat IN ('fini', 'interrompu', 'echec')",
            params![conversation, depuis],
        )
        .sql()?;
    Ok(())
}

/// Le tour pas fini d'une conversation, s'il y en a un (il n'y en a jamais deux).
pub fn ouvert_de(connexion: &Connection, conversation: &str) -> Result<Option<Ligne>, Probleme> {
    let brute = connexion
        .query_row(
            &format!(
                "SELECT {COLONNES} FROM tours WHERE conversation = ?1
                 AND etat NOT IN ('fini', 'interrompu', 'echec') ORDER BY cree_le DESC LIMIT 1"
            ),
            params![conversation],
            depuis,
        )
        .optional()
        .sql()?;
    brute.map(lue).transpose()
}

/// Le dernier tour d'une conversation, fini ou non.
pub fn dernier_de(connexion: &Connection, conversation: &str) -> Result<Option<Ligne>, Probleme> {
    let brute = connexion
        .query_row(
            &format!("SELECT {COLONNES} FROM tours WHERE conversation = ?1 ORDER BY cree_le DESC, id DESC LIMIT 1"),
            params![conversation],
            depuis,
        )
        .optional()
        .sql()?;
    brute.map(lue).transpose()
}

/// Le dernier tour d'une conversation qu'un message a commencé : jamais la suite d'une création.
pub fn dernier_message_de(connexion: &Connection, conversation: &str) -> Result<Option<Ligne>, Probleme> {
    let brute = connexion
        .query_row(
            &format!(
                "SELECT {COLONNES} FROM tours WHERE conversation = ?1 AND instr(json, '\"suites\":') = 0
                 ORDER BY cree_le DESC, id DESC LIMIT 1"
            ),
            params![conversation],
            depuis,
        )
        .optional()
        .sql()?;
    brute.map(lue).transpose()
}

/// Les tours d'une conversation qui disent quelque chose de la suite d'une création (`suiteDue`, `suites`), et ceux que
/// l'utilisateur a arrêtés, le plus ancien d'abord.
pub fn suites_de(connexion: &Connection, conversation: &str) -> Result<Vec<Ligne>, Probleme> {
    let mut requete = connexion
        .prepare_cached(&format!(
            "SELECT {COLONNES} FROM tours WHERE conversation = ?1 AND (etat = 'interrompu'
                OR instr(json, '\"suiteDue\":') > 0 OR instr(json, '\"suites\":') > 0) ORDER BY cree_le, rowid"
        ))
        .sql()?;
    let lignes = requete.query_map(params![conversation], depuis).sql()?;
    lignes.map(|brute| lue(brute.sql()?)).collect()
}

#[cfg(test)]
mod essais {
    use super::*;
    use crate::Base;
    use serde_json::json;

    fn ligne(id: &str, conversation: &str, etat: &str) -> Ligne {
        Ligne {
            id: id.into(),
            conversation: conversation.into(),
            etat: etat.into(),
            cree_le: instants::maintenant(),
            modifie_le: String::new(),
            en_cours: None,
            json: json!({"compteurs": {"lectures": 0}}),
        }
    }

    #[test]
    fn une_ligne_se_relit_telle_qu_ecrite_et_les_ouverts_se_trouvent() {
        let dossier = tempfile::tempdir().expect("dossier");
        let base = Base::ouvrir(&dossier.path().join("axolithe.sqlite")).expect("base");
        let connexion = base.tenir();
        let mut premier = ligne("t1", "c1", "modele");
        premier.en_cours = Some(json!({"genre": "avis", "appel": "call_1"}));
        ecrire(&connexion, &premier).expect("écrit");
        ecrire(&connexion, &ligne("t2", "c2", "fini")).expect("écrit");
        let relu = lire(&connexion, "t1").expect("lu").expect("trouvé");
        assert_eq!(relu.en_cours, premier.en_cours);
        assert_eq!(relu.json, premier.json);
        assert_eq!(ouverts(&connexion).expect("lus").len(), 1);
        assert_eq!(
            ouvert_de(&connexion, "c1").expect("lu").map(|l| l.id),
            Some("t1".into())
        );
        assert_eq!(ouvert_de(&connexion, "c2").expect("lu"), None);
        assert_eq!(
            dernier_de(&connexion, "c2").expect("lu").map(|l| l.etat),
            Some("fini".into())
        );
        premier.etat = "interrompu".into();
        premier.en_cours = None;
        ecrire(&connexion, &premier).expect("écrit");
        assert!(ouverts(&connexion).expect("lus").is_empty());
        assert_eq!(lire(&connexion, "t1").expect("lu").expect("trouvé").en_cours, None);
    }
}
