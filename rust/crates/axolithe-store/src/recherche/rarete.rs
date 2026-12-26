//! Les anciennes conversations dont un message reprend les mots rares. Un mot compte d'autant plus que peu de conversations le
//! portent ; un mot de tous les jours ne compte pas.

use std::collections::{BTreeSet, HashSet};

use rusqlite::{Connection, params};

use axolithe_core::Probleme;

use super::mots::{mots, une_forme};
use super::passages::{self, jour, nom};
use super::{courants, hasard};
use crate::Sql;

const DITES: usize = 3;

/// Une ancienne conversation dite au modèle : son nom et son jour, tels qu'il les lit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Ancienne {
    pub conversation: String,
    /// Son premier passage.
    pub numero: i64,
    pub titre: String,
    pub le: String,
}

/// Les conversations qui portent un mot de forme `forme`, par leur fiche.
fn qui_portent(connexion: &Connection, forme: &str, sauf: &HashSet<i64>, dernier: i64) -> rusqlite::Result<Vec<i64>> {
    if courants::de_tous_les_jours(connexion, forme, dernier)? {
        return Ok(Vec::new());
    }
    let mut requete = connexion
        .prepare_cached("SELECT rowid >> 20 FROM passages_mots WHERE passages_mots MATCH ?1 ORDER BY rowid")?;
    let lignes = requete.query_map(params![forme], |ligne| ligne.get(0))?;
    // Dans l'ordre : les passages d'une conversation se suivent.
    let mut fiches: Vec<i64> = lignes.collect::<rusqlite::Result<_>>()?;
    fiches.dedup();
    fiches.retain(|fiche| !sauf.contains(fiche));
    Ok(fiches)
}

/// Les anciennes conversations, hors de `sauf`, que `texte` semble reprendre : trois au plus, la plus proche d'abord.
pub fn proches(connexion: &Connection, texte: &str, sauf: &str) -> Result<Vec<Ancienne>, Probleme> {
    let nombre: i64 = connexion
        .prepare_cached("SELECT COUNT(*) FROM conversations WHERE corbeille_le IS NULL AND parent IS NULL AND id <> ?1")
        .and_then(|mut requete| requete.query_row(params![sauf], |ligne| ligne.get(0)))
        .sql()?;
    let ecartees = passages::ecartees(connexion, sauf).sql()?;
    let dernier = courants::dernier(connexion).sql()?;
    // Deux formes d'un même mot n'en font qu'un.
    let formes: BTreeSet<String> = mots(texte).iter().map(|mot| une_forme(mot)).collect();
    let mut portees = Vec::new();
    for forme in formes {
        portees.push(qui_portent(connexion, &forme, &ecartees, dernier).sql()?);
    }
    let mut dites = Vec::new();
    for fiche in hasard::inexpliquees(usize::try_from(nombre).unwrap_or(0), &portees, DITES) {
        let ancienne = connexion
            .prepare_cached(
                "SELECT c.id, c.titre_donne, c.titre_montre, c.premier, p.le
                 FROM passages p JOIN conversations c ON c.id = p.conversation WHERE p.numero = ?1",
            )
            .and_then(|mut requete| {
                requete.query_row(params![fiche], |ligne| {
                    Ok(Ancienne {
                        conversation: ligne.get(0)?,
                        numero: fiche,
                        titre: nom(ligne.get(1)?, &ligne.get::<_, String>(2)?, &ligne.get::<_, String>(3)?),
                        le: jour(&ligne.get::<_, String>(4)?),
                    })
                })
            })
            .sql()?;
        dites.push(ancienne);
    }
    Ok(dites)
}
