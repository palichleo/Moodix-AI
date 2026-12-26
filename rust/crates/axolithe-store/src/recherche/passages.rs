//! Ce que l'index trouve : les passages les plus proches des mots cherchés, et la conversation entière d'un passage.

use std::collections::HashSet;

use rusqlite::{Connection, OptionalExtension, Row, params};

use axolithe_core::Probleme;
use axolithe_core::ancien_nom::COLONNE_DES_REPONSES;

use super::courants;
use super::extrait::{Morceau, extrait};
use super::index::Echange;

use super::mots::{self, demande};
use crate::Sql;
use crate::js::espaces_reduits;
use crate::messages::{ecrit_par_l_utilisateur, mots_et_images};
use crate::texte::{debut, separer_videos};

/// Les mots d'un nom de conversation qu'Axolithe a pris dans son premier message.
const MOTS_DU_NOM: usize = 7;
const NOM_MAX: usize = 120;

/// Une ancienne conversation : ce qui la désigne.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fiche {
    pub id: String,
    pub titre: String,
    /// L'instant du passage trouvé.
    pub le: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Passage {
    pub numero: i64,
    pub fiche: Fiche,
    pub dit: Echange,
}

/// Une conversation ouverte par le numéro d'un de ses passages.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Ouverte {
    pub fiche: Fiche,
    /// Ses messages, dans l'ordre : écrit par l'utilisateur ou non, et ce qu'il dit.
    pub messages: Vec<(bool, String)>,
}

/// Le nom d'une conversation : celui qui lui a été donné, sinon les premiers mots de son premier message.
pub(super) fn nom(donne: Option<String>, titre: &str, premier: &str) -> String {
    let nom = match donne {
        Some(_) => espaces_reduits(titre),
        None => premier
            .split_whitespace()
            .take(MOTS_DU_NOM)
            .collect::<Vec<_>>()
            .join(" "),
    };
    let nom = if nom.is_empty() { espaces_reduits(titre) } else { nom };
    debut(&nom, NOM_MAX).to_string()
}

/// Le jour d'un instant, dans l'heure de cet ordinateur : « 2026-10-12 ».
pub fn jour(instant: &str) -> String {
    instant.parse::<jiff::Timestamp>().map_or_else(
        |_| debut(instant, 10).to_string(),
        |lu| lu.to_zoned_datetime(jiff::tz::TimeZone::system()).date().to_string(),
    )
}

/// Dans un grand historique, les mots trouvent des passages du plus rare au plus courant, jusqu'à en faire lire tant ; les
/// autres ne font que départager ceux-là. Le temps d'une recherche ne grandit ni avec l'historique, ni avec la phrase.
const LUS_MAX: i64 = 6000;
/// Les passages que les autres mots départagent.
const DEPARTAGES: usize = 100;

/// Les mots d'une recherche : ceux qui trouvent, et ceux qui départagent, chacun avec ce qu'il ajoute.
#[derive(Default)]
struct Mots {
    trouvent: Vec<String>,
    departagent: Vec<(String, f64)>,
}

fn partager(connexion: &Connection, cherches: &[String]) -> rusqlite::Result<Mots> {
    let dernier = courants::dernier(connexion)?;
    if !courants::grand(dernier) || cherches.len() < 2 {
        return Ok(Mots {
            trouvent: cherches.to_vec(),
            ..Mots::default()
        });
    }
    let mut requete = connexion
        .prepare_cached("SELECT COUNT(*) FROM (SELECT 1 FROM passages_mots WHERE passages_mots MATCH ?1 LIMIT ?2)")?;
    let mut comptes: Vec<(i64, &String)> = Vec::new();
    for mot in cherches {
        let forme = mots::une_forme(mot);
        if !courants::de_tous_les_jours(connexion, &forme, dernier)? {
            comptes.push((requete.query_row(params![forme, LUS_MAX], |ligne| ligne.get(0))?, mot));
        }
    }
    comptes.sort_by_key(|(portent, _)| *portent);
    let (mut partages, mut lus) = (Mots::default(), 0);
    for (portent, mot) in comptes {
        lus += portent;
        // Le plus rare trouve toujours.
        if lus <= LUS_MAX || partages.trouvent.is_empty() {
            partages.trouvent.push(mot.clone());
        } else {
            let poids = (dernier as f64 / portent as f64).ln();
            partages.departagent.push((mot.clone(), poids));
        }
    }
    if partages.trouvent.is_empty() {
        partages.trouvent.extend(cherches.first().cloned());
    }
    Ok(partages)
}

/// Les fiches où ne rien chercher : la conversation `sauf`, et la corbeille.
pub(super) fn ecartees(connexion: &Connection, sauf: &str) -> rusqlite::Result<HashSet<i64>> {
    let mut requete = connexion.prepare_cached(&format!("SELECT fiche FROM ({ECARTEES})"))?;
    let lignes = requete.query_map(params![sauf], |ligne| ligne.get(0))?;
    lignes.collect()
}

const ECARTEES: &str = "SELECT fiche FROM passages WHERE conversation = ?1 AND echange = 0
     UNION ALL SELECT p.fiche FROM conversations c JOIN passages p ON p.conversation = c.id AND p.echange = 0
     WHERE c.corbeille_le IS NOT NULL";

const COLONNES: &str = "p.numero, p.conversation, c.titre_donne, c.titre_montre, c.premier, p.le, m.lui";

fn passage(ligne: &Row<'_>) -> rusqlite::Result<Passage> {
    Ok(Passage {
        numero: ligne.get(0)?,
        fiche: Fiche {
            id: ligne.get(1)?,
            titre: nom(ligne.get(2)?, &ligne.get::<_, String>(3)?, &ligne.get::<_, String>(4)?),
            le: ligne.get(5)?,
        },
        dit: Echange {
            lui: ligne.get(6)?,
            axolithe: ligne.get(7)?,
        },
    })
}

/// Les `combien` passages les plus proches des mots `cherches`, le meilleur d'abord, hors de la conversation `sauf` et de la
/// corbeille.
pub fn chercher(
    connexion: &Connection,
    cherches: &[String],
    sauf: &str,
    combien: usize,
) -> Result<Vec<Passage>, Probleme> {
    if cherches.is_empty() {
        return Ok(Vec::new());
    }
    let mots = partager(connexion, cherches).sql()?;
    let demande = mots
        .trouvent
        .iter()
        .map(|mot| demande(mot))
        .collect::<Vec<_>>()
        .join(" OR ");
    let lus = if mots.departagent.is_empty() {
        combien
    } else {
        combien.max(DEPARTAGES)
    };
    let mut notes: Vec<(f64, Passage)> = connexion
        .prepare_cached(&format!(
            "SELECT {COLONNES}, m.{COLONNE_DES_REPONSES}, t.note FROM (
                SELECT rowid AS cle, bm25(passages_mots) AS note FROM passages_mots
                WHERE passages_mots MATCH ?2 AND (rowid >> 20) NOT IN ({ECARTEES}) ORDER BY note LIMIT ?3
             ) t JOIN passages premier ON premier.numero = t.cle >> 20
             JOIN passages p ON p.conversation = premier.conversation AND p.echange = t.cle & 1048575
             JOIN passages_mots m ON m.rowid = t.cle JOIN conversations c ON c.id = p.conversation ORDER BY t.note"
        ))
        .and_then(|mut requete| {
            let lignes = requete.query_map(params![sauf, demande, lus as i64], |ligne| {
                Ok((ligne.get(8)?, passage(ligne)?))
            })?;
            lignes.collect()
        })
        .sql()?;
    if !mots.departagent.is_empty() {
        for (note, passage) in &mut notes {
            let dits = mots::tous(&format!("{} {}", passage.dit.lui, passage.dit.axolithe));
            for (mot, poids) in &mots.departagent {
                // La note de l'index est négative : la plus basse est la meilleure.
                if dits.iter().any(|dit| mots::repond(dit, std::slice::from_ref(mot))) {
                    *note -= poids;
                }
            }
        }
        notes.sort_by(|a, b| a.0.total_cmp(&b.0));
        notes.truncate(combien);
    }
    Ok(notes.into_iter().map(|(_, passage)| passage).collect())
}

/// La conversation d'un passage ; rien pour un numéro inconnu, à la corbeille, ou de la conversation `sauf`.
pub fn ouvrir(connexion: &Connection, numero: i64, sauf: &str) -> Result<Option<Ouverte>, Probleme> {
    let trouve = connexion
        .query_row(
            &format!(
                "SELECT {COLONNES}, m.{COLONNE_DES_REPONSES} FROM passages p JOIN passages_mots m ON m.rowid = (p.fiche << 20) | p.echange
                 JOIN conversations c ON c.id = p.conversation WHERE p.numero = ?1 AND p.conversation <> ?2 AND c.corbeille_le IS NULL"
            ),
            params![numero, sauf],
            passage,
        )
        .optional()
        .sql()?;
    let Some(Passage { fiche, .. }) = trouve else {
        return Ok(None);
    };
    let messages = crate::conversations::messages_de(connexion, &fiche.id)?;
    let messages = messages.iter().filter_map(|message| {
        let lui = ecrit_par_l_utilisateur(message);
        if !lui && (message["role"] != "assistant" || message["internal"] == true) {
            return None;
        }
        let dit = mots_et_images(message).0;
        let dit = if lui {
            separer_videos(&dit).texte
        } else {
            dit.trim().to_string()
        };
        (!dit.is_empty()).then_some((lui, dit))
    });
    Ok(Some(Ouverte {
        messages: messages.collect(),
        fiche,
    }))
}

/// Une conversation trouvée par l'utilisateur : la sienne, et le passage où sont ses mots.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Trouvee {
    pub conversation: String,
    pub extrait: Vec<Morceau>,
}

/// Les conversations où est ce que l'utilisateur a tapé, `combien` au plus, la meilleure d'abord.
pub fn conversations(connexion: &Connection, saisie: &str, combien: usize) -> Result<Vec<Trouvee>, Probleme> {
    let cherches = mots::tapes(saisie);
    let mut trouvees: Vec<Trouvee> = Vec::new();
    // Une conversation peut tenir plusieurs des meilleurs passages.
    for passage in chercher(connexion, &cherches, "", combien * 4)? {
        if trouvees.len() == combien {
            break;
        }
        if trouvees.iter().any(|trouvee| trouvee.conversation == passage.fiche.id) {
            continue;
        }
        let (lui, axolithe) = (
            extrait(&passage.dit.lui, &cherches),
            extrait(&passage.dit.axolithe, &cherches),
        );
        let meilleur = match (lui, axolithe) {
            (Some(lui), Some(axolithe)) if axolithe.0 > lui.0 => Some(axolithe),
            (Some(lui), _) => Some(lui),
            (None, axolithe) => axolithe,
        };
        trouvees.push(Trouvee {
            conversation: passage.fiche.id,
            extrait: meilleur.map(|(_, morceaux)| morceaux).unwrap_or_default(),
        });
    }
    Ok(trouvees)
}

/// S'il y a une autre conversation que `sauf` où chercher.
pub fn une_autre(connexion: &Connection, sauf: &str) -> Result<bool, Probleme> {
    connexion
        .prepare_cached(
            "SELECT EXISTS (SELECT 1 FROM conversations WHERE corbeille_le IS NULL AND parent IS NULL AND id <> ?1)",
        )
        .and_then(|mut requete| requete.query_row(params![sauf], |ligne| ligne.get(0)))
        .sql()
}
