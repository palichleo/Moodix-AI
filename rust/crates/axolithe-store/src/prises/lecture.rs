//! Les créations lues dans la base : chaque ligne remise dans la forme que la page et le modèle connaissent, les
//! sorties de la corbeille des prises retirées ou dites `trashed`.

use axolithe_core::Probleme;
use rusqlite::{Connection, Row, params};
use serde_json::{Map, Value, json};

use super::retiree;
use crate::Sql;
use crate::projets::INBOX;

/// Les prises d'une conversation à la corbeille ne se montrent pas : elles sont dans la sienne.
pub(super) const HORS_CORBEILLE: &str =
    "c.conversation NOT IN (SELECT id FROM conversations WHERE corbeille_le IS NOT NULL)";

/// Les colonnes d'une création et de ses sorties, lues d'une traite.
const COLONNES: &str = "c.id, c.conversation, c.media, c.fournisseur, c.workflow_id, c.workflow_nom, c.prompt,
    c.parametres, c.cree_le, c.comfy_url, c.analyse, c.appel, c.bobine,
    s.rang, s.retiree, s.source_dossier, s.source_nom, s.prise, s.largeur, s.hauteur, s.favori, s.avis,
    s.corbeille_le, s.corbeille_lot, s.corbeille_projet";

/// Ce qu'une ligne de sortie dit, et sa corbeille.
pub(super) struct LigneSortie {
    pub(super) rang: usize,
    pub(super) sortie: Value,
    /// Dans la corbeille des prises : `(depuis, lot, projet)`.
    pub(super) corbeille: Option<(String, String, String)>,
}

/// Ce qu'une création lue tient : sa forme sans ses sorties, et chaque sortie.
pub(super) struct Lue {
    pub(super) tete: Map<String, Value>,
    queue: Map<String, Value>,
    pub(super) sorties: Vec<LigneSortie>,
}

fn lire_ligne(ligne: &Row<'_>, lues: &mut Vec<Lue>) -> rusqlite::Result<()> {
    let id: String = ligne.get(0)?;
    let nouvelle = lues
        .last()
        .is_none_or(|derniere| derniere.tete.get("id").and_then(Value::as_str) != Some(id.as_str()));
    if nouvelle {
        let mut tete = Map::new();
        if let Some(media) = ligne.get::<_, Option<String>>(2)? {
            tete.insert("mediaType".into(), json!(media));
        }
        tete.insert("id".into(), json!(id));
        tete.insert("conversationId".into(), json!(ligne.get::<_, String>(1)?));
        tete.insert("workflowId".into(), json!(ligne.get::<_, String>(4)?));
        tete.insert("workflowName".into(), json!(ligne.get::<_, String>(5)?));
        tete.insert("prompt".into(), json!(ligne.get::<_, String>(6)?));
        let parametres: String = ligne.get(7)?;
        tete.insert(
            "parameters".into(),
            axolithe_core::json::lire(parametres.as_bytes()).unwrap_or_else(|_| json!({})),
        );
        if ligne.get::<_, String>(3)? == "native" {
            tete.insert("provider".into(), json!("native"));
        } else {
            tete.insert(
                "comfyUrl".into(),
                json!(ligne.get::<_, Option<String>>(9)?.unwrap_or_default()),
            );
        }
        tete.insert("createdAt".into(), json!(ligne.get::<_, String>(8)?));
        let mut queue = Map::new();
        for (colonne, cle) in [(10, "analysis"), (12, "bobine")] {
            if let Some(texte) = ligne.get::<_, Option<String>>(colonne)?
                && let Ok(valeur) = axolithe_core::json::lire(texte.as_bytes())
            {
                queue.insert(cle.into(), valeur);
            }
        }
        if let Some(appel) = ligne.get::<_, Option<String>>(11)? {
            queue.insert("callId".into(), json!(appel));
        }
        // L'ordre de l'ancien `record()` : analysis, callId, bobine.
        let mut ordonnee = Map::new();
        for cle in ["analysis", "callId", "bobine"] {
            if let Some(valeur) = queue.remove(cle) {
                ordonnee.insert(cle.into(), valeur);
            }
        }
        lues.push(Lue {
            tete,
            queue: ordonnee,
            sorties: Vec::new(),
        });
    }
    let Some(rang) = ligne.get::<_, Option<i64>>(13)? else {
        return Ok(());
    };
    let sortie = if ligne.get::<_, bool>(14)? {
        json!({ "removed": true })
    } else {
        let mut sortie = Map::new();
        sortie.insert(
            "source".into(),
            json!({
                "filename": ligne.get::<_, Option<String>>(16)?.unwrap_or_default(),
                "subfolder": ligne.get::<_, Option<String>>(15)?.unwrap_or_default(),
                "type": "output",
            }),
        );
        if let Some(prise) = ligne.get::<_, Option<i64>>(17)? {
            sortie.insert("take".into(), json!(prise));
        }
        if ligne.get::<_, bool>(20)? {
            sortie.insert("favorite".into(), json!(true));
        }
        if let Some(avis) = ligne.get::<_, Option<String>>(21)? {
            sortie.insert("opinion".into(), json!(avis));
        }
        if let (Some(largeur), Some(hauteur)) = (ligne.get::<_, Option<i64>>(18)?, ligne.get::<_, Option<i64>>(19)?) {
            sortie.insert("width".into(), json!(largeur));
            sortie.insert("height".into(), json!(hauteur));
        }
        Value::Object(sortie)
    };
    let corbeille = match (
        ligne.get::<_, Option<String>>(22)?,
        ligne.get::<_, Option<String>>(23)?,
        ligne.get::<_, Option<String>>(24)?,
    ) {
        (Some(le), Some(lot), projet) => Some((le, lot, projet.unwrap_or_else(|| INBOX.into()))),
        (_, _, _) => None,
    };
    if let Some(lue) = lues.last_mut() {
        lue.sorties.push(LigneSortie {
            rang: rang as usize,
            sortie,
            corbeille,
        });
    }
    Ok(())
}

/// Comment une création lue montre les sorties de la corbeille des prises.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Vue {
    /// Retirées : ce que les listes et les médias voient.
    Retirees,
    /// Rendues à leur place, dites `trashed` : ce que le modèle peut encore lire.
    Rendues,
}

impl Lue {
    pub(super) fn creation(&self, vue: Vue) -> Map<String, Value> {
        let mut creation = self.tete.clone();
        let taille = self.sorties.iter().map(|ligne| ligne.rang + 1).max().unwrap_or(0);
        let mut sorties = vec![json!({ "removed": true }); taille];
        for ligne in &self.sorties {
            sorties[ligne.rang] = match (&ligne.corbeille, vue) {
                (None, Vue::Retirees | Vue::Rendues) => ligne.sortie.clone(),
                (Some(_), Vue::Retirees) => json!({ "removed": true }),
                (Some(_), Vue::Rendues) => {
                    let mut rendue = ligne.sortie.clone();
                    if let Some(objet) = rendue.as_object_mut() {
                        objet.insert("trashed".into(), json!(true));
                    }
                    rendue
                }
            };
        }
        creation.insert("outputs".into(), Value::Array(sorties));
        for (cle, valeur) in &self.queue {
            creation.insert(cle.clone(), valeur.clone());
        }
        creation
    }

    /// Si une sortie au moins est là (ni retirée ni à la corbeille) : sinon la création n'est plus montrée.
    pub(super) fn vivante(&self) -> bool {
        self.sorties
            .iter()
            .any(|ligne| ligne.corbeille.is_none() && !retiree(&ligne.sortie))
    }

    pub(super) fn a_la_corbeille(&self) -> bool {
        self.sorties.iter().any(|ligne| ligne.corbeille.is_some())
    }
}

pub(super) fn lire_creations(
    connexion: &Connection,
    filtre: &str,
    valeurs: &[&dyn rusqlite::ToSql],
) -> Result<Vec<Lue>, Probleme> {
    let mut requete = connexion
        .prepare_cached(&format!(
            "SELECT {COLONNES} FROM creations c LEFT JOIN sorties s ON s.creation = c.id
             WHERE {filtre} ORDER BY c.id, s.rang"
        ))
        .sql()?;
    let mut lignes = requete.query(valeurs).sql()?;
    let mut lues = Vec::new();
    while let Some(ligne) = lignes.next().sql()? {
        lire_ligne(ligne, &mut lues).sql()?;
    }
    Ok(lues)
}

pub(super) fn lire_une(connexion: &Connection, conversation: &str, creation: &str) -> Result<Option<Lue>, Probleme> {
    let mut lues = lire_creations(
        connexion,
        "c.id = ?1 AND c.conversation = ?2",
        &[&creation, &conversation],
    )?;
    Ok(lues.pop())
}

pub(super) fn conversation_a_la_corbeille(connexion: &Connection, conversation: &str) -> Result<bool, Probleme> {
    connexion
        .query_row(
            "SELECT EXISTS (SELECT 1 FROM conversations WHERE id = ?1 AND corbeille_le IS NOT NULL)",
            params![conversation],
            |ligne| ligne.get(0),
        )
        .sql()
}

/// Une création telle que la base la tient, ses sorties à la corbeille retirées ; rien si elle n'est pas là (ou
/// plus montrée : aucune sortie vivante, ou sa conversation à la corbeille).
pub fn lire(
    connexion: &Connection,
    conversation: &str,
    creation: &str,
) -> Result<Option<Map<String, Value>>, Probleme> {
    if conversation_a_la_corbeille(connexion, conversation)? {
        return Ok(None);
    }
    Ok(lire_une(connexion, conversation, creation)?
        .filter(Lue::vivante)
        .map(|lue| lue.creation(Vue::Retirees)))
}
