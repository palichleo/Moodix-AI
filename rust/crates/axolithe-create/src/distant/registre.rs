//! Le registre local des dépenses cloud (table `depenses_cloud`) : une ligne par création envoyée, notée AVANT l'envoi,
//! avec son compte, son modèle, son prix estimé (celui de l'accord), puis réglée après : son état, son coût réel quand
//! le service le dit, sa prise. Une coupure entre les deux laisse la ligne « sent » : comptée, à vérifier, jamais
//! renvoyée d'elle-même.
//!
//! Ce qui compte : le coût réel quand il est connu ; sinon le prix de l'accord, tant que la création est partie (en
//! cours, faite, ou d'issue inconnue) ; rien pour une création refusée avant de partir ou ratée chez le fournisseur.
//! Les périodes sont celles de l'heure de cet ordinateur : aujourd'hui, cette semaine (du lundi), ce mois-ci (du 1er).

use std::collections::BTreeMap;

use axolithe_core::Probleme;
use axolithe_store::reglages::{self, Cle};
use axolithe_store::{Base, Sql, instants};
use jiff::civil::Date;
use jiff::tz::TimeZone;
use jiff::{Span, Timestamp};
use rusqlite::{OptionalExtension, params};
use serde_json::{Map, Value, json};

use axolithe_store::js::nombre;

/// Les lignes gardées.
const GARDEES: i64 = 5000;

/// Une ligne du registre, dans sa forme JSON.
pub type Ligne = Map<String, Value>;

/// Ce qu'une ligne compte (jamais moins que rien).
pub fn depense(ligne: &Ligne) -> f64 {
    let fini = |cle: &str| {
        ligne
            .get(cle)
            .and_then(Value::as_f64)
            .filter(|nombre| nombre.is_finite())
    };
    let partie = matches!(
        ligne.get("state").and_then(Value::as_str),
        Some("sent" | "done" | "unknown")
    );
    let compte = match fini("cost") {
        Some(cout) => cout,
        None if partie => fini("estimate").unwrap_or(0.0),
        None => 0.0,
    };
    compte.max(0.0)
}

/// Le début de chaque période, à l'heure de cet ordinateur : `(aujourd'hui, cette semaine, ce mois-ci)`.
pub fn periodes(maintenant: i64) -> (i64, i64, i64) {
    periodes_dans(maintenant, &TimeZone::system())
}

/// Le début de chaque période dans le fuseau `zone` (`periods` : `new Date(année, mois, jour)`, le premier instant du
/// jour quand minuit n'existe pas, un changement d'heure compris).
fn periodes_dans(maintenant: i64, zone: &TimeZone) -> (i64, i64, i64) {
    let instant = Timestamp::from_millisecond(maintenant).unwrap_or(Timestamp::UNIX_EPOCH);
    let jour = instant.to_zoned_datetime(zone.clone()).date();
    let lundi = jour.saturating_sub(Span::new().days(jour.weekday().to_monday_zero_offset()));
    let debut = |date: Date| {
        date.to_zoned_datetime(zone.clone())
            .map_or(maintenant, |minuit| minuit.timestamp().as_millisecond())
    };
    (debut(jour), debut(lundi), debut(jour.first_of_month()))
}

/// Les sommes d'une période.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Sommes {
    pub aujourd_hui: f64,
    pub semaine: f64,
    pub mois: f64,
    pub toujours: f64,
}

impl Sommes {
    pub fn json(&self) -> Value {
        json!({
            "today": nombre(self.aujourd_hui),
            "week": nombre(self.semaine),
            "month": nombre(self.mois),
            "ever": nombre(self.toujours),
        })
    }
}

/// Les totaux : tous comptes, par compte, et le registre d'avant mis de côté et pas encore vu.
#[derive(Debug, Clone, Default)]
pub struct Totaux {
    pub tous: Sommes,
    pub comptes: BTreeMap<String, Sommes>,
    pub de_cote: Option<Value>,
}

impl Totaux {
    pub fn compte(&self, compte: &str) -> Sommes {
        self.comptes.get(compte).copied().unwrap_or_default()
    }

    /// Ce que `/api/cloud/spending` dit : `{ today, week, month, ever, accounts, setAside? }`.
    pub fn json(&self) -> Value {
        let mut totaux = match self.tous.json() {
            Value::Object(totaux) => totaux,
            autre @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_)) => {
                Map::from_iter([("total".to_owned(), autre)])
            }
        };
        totaux.insert(
            "accounts".into(),
            Value::Object(
                self.comptes
                    .iter()
                    .map(|(compte, sommes)| (compte.clone(), sommes.json()))
                    .collect(),
            ),
        );
        if let Some(de_cote) = &self.de_cote {
            totaux.insert("setAside".into(), de_cote.clone());
        }
        Value::Object(totaux)
    }
}

/// Les lignes, dans leur ordre.
pub async fn lignes(base: &Base) -> Result<Vec<Ligne>, Probleme> {
    base.faire(|connexion| lignes_dans(connexion)).await
}

fn lignes_dans(connexion: &rusqlite::Connection) -> Result<Vec<Ligne>, Probleme> {
    let mut requete = connexion
        .prepare("SELECT json FROM depenses_cloud ORDER BY rang")
        .sql()?;
    let textes = requete
        .query_map([], |ligne| ligne.get::<_, String>(0))
        .sql()?
        .collect::<Result<Vec<_>, _>>()
        .sql()?;
    Ok(textes
        .iter()
        .filter_map(|texte| match axolithe_core::json::lire(texte.as_bytes()) {
            Ok(Value::Object(ligne)) => Some(ligne),
            Ok(_) | Err(_) => None,
        })
        .collect())
}

/// Une ligne, par son identifiant.
pub async fn ligne(base: &Base, id: &str) -> Result<Option<Ligne>, Probleme> {
    let id = id.to_owned();
    base.faire(move |connexion| ligne_dans(connexion, &id)).await
}

fn ligne_dans(connexion: &rusqlite::Connection, id: &str) -> Result<Option<Ligne>, Probleme> {
    let texte: Option<String> = connexion
        .query_row("SELECT json FROM depenses_cloud WHERE id = ?1", params![id], |ligne| {
            ligne.get(0)
        })
        .optional()
        .sql()?;
    Ok(
        texte.and_then(|texte| match axolithe_core::json::lire(texte.as_bytes()) {
            Ok(Value::Object(ligne)) => Some(ligne),
            Ok(_) | Err(_) => None,
        }),
    )
}

/// Une création qui part : sa ligne, avant même la réponse du service (une panne la compte quand même).
pub async fn ajouter(base: &Base, entree: Ligne) -> Result<Ligne, Probleme> {
    let mut ligne = Map::new();
    ligne.insert("id".into(), json!(uuid::Uuid::new_v4().to_string()));
    ligne.insert("at".into(), json!(instants::maintenant()));
    ligne.insert("state".into(), json!("sent"));
    ligne.insert("cost".into(), Value::Null);
    for (cle, valeur) in entree {
        ligne.insert(cle, valeur);
    }
    let ecrite = ligne.clone();
    base.faire(move |connexion| {
        let transaction = connexion.transaction().sql()?;
        let id = ecrite.get("id").and_then(Value::as_str).unwrap_or_default().to_owned();
        transaction
            .execute(
                "INSERT INTO depenses_cloud (id, json) VALUES (?1, ?2)",
                params![id, Value::Object(ecrite).to_string()],
            )
            .sql()?;
        transaction
            .execute(
                "DELETE FROM depenses_cloud WHERE rang <= (SELECT MAX(rang) FROM depenses_cloud) - ?1",
                params![GARDEES],
            )
            .sql()?;
        transaction.commit().sql()
    })
    .await?;
    Ok(ligne)
}

async fn changer(base: &Base, id: &str, change: Ligne, reglee: bool) -> Result<Option<Ligne>, Probleme> {
    let id = id.to_owned();
    base.faire(move |connexion| {
        let transaction = connexion.transaction().sql()?;
        let Some(mut ligne) = ligne_dans(&transaction, &id)? else {
            return Ok(None);
        };
        for (cle, valeur) in change {
            ligne.insert(cle, valeur);
        }
        if reglee {
            ligne.insert("settledAt".into(), json!(instants::maintenant()));
        }
        transaction
            .execute(
                "UPDATE depenses_cloud SET json = ?2 WHERE id = ?1",
                params![id, Value::Object(ligne.clone()).to_string()],
            )
            .sql()?;
        transaction.commit().sql()?;
        Ok(Some(ligne))
    })
    .await
}

/// Son issue : `state` (« done », « failed », « unknown », « refused »), son coût réel, sa prise.
pub async fn regler(base: &Base, id: &str, change: Ligne) -> Result<Option<Ligne>, Probleme> {
    changer(base, id, change, true).await
}

/// Une marque qui ne change pas ce que la ligne compte (« J'ai vu »), ni le moment où elle a été réglée.
pub async fn noter(base: &Base, id: &str, change: Ligne) -> Result<Option<Ligne>, Probleme> {
    changer(base, id, change, false).await
}

/// Le registre d'avant mis de côté, et pas encore vu.
pub async fn de_cote(base: &Base) -> Result<Option<Value>, Probleme> {
    reglages::lire(base, Cle::CloudRegistreDeCote).await
}

/// L'utilisateur a vu que le registre d'avant a été mis de côté : les créations reprennent.
pub async fn vu(base: &Base) -> Result<(), Probleme> {
    base.faire(|connexion| reglages::ecrire_dans(connexion, Cle::CloudRegistreDeCote, None))
        .await
}

/// Les totaux, à `maintenant` (ms).
pub async fn totaux(base: &Base, maintenant: i64) -> Result<Totaux, Probleme> {
    let lignes = lignes(base).await?;
    let de_cote = de_cote(base).await?;
    Ok(sommer(&lignes, maintenant, de_cote))
}

/// Les totaux de ces lignes.
pub fn sommer(lignes: &[Ligne], maintenant: i64, de_cote: Option<Value>) -> Totaux {
    let (jour, semaine, mois) = periodes(maintenant);
    let mut totaux = Totaux {
        de_cote,
        ..Totaux::default()
    };
    for ligne in lignes {
        let depense = depense(ligne);
        // `Date.parse` d'une date illisible : NaN, qui n'est d'aucune période.
        let le = ligne.get("at").and_then(Value::as_str).and_then(instants::ms);
        let compte = ligne
            .get("account")
            .map(|compte| super::service::chaine(Some(compte)))
            .unwrap_or_else(|| "undefined".into());
        let sommes = totaux.comptes.entry(compte).or_default();
        for somme in [&mut totaux.tous, sommes] {
            somme.toujours += depense;
            if le.is_some_and(|le| le >= mois) {
                somme.mois += depense;
            }
            if le.is_some_and(|le| le >= semaine) {
                somme.semaine += depense;
            }
            if le.is_some_and(|le| le >= jour) {
                somme.aujourd_hui += depense;
            }
        }
    }
    totaux
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn une_ligne_ne_compte_jamais_moins_que_rien() {
        let ligne = |valeur: Value| valeur.as_object().cloned().unwrap();
        assert_eq!(depense(&ligne(json!({ "state": "done", "cost": -5 }))), 0.0);
        assert_eq!(
            depense(&ligne(json!({ "state": "sent", "cost": null, "estimate": -360 }))),
            0.0
        );
        assert_eq!(
            depense(&ligne(json!({ "state": "sent", "cost": null, "estimate": 0.38 }))),
            0.38
        );
        assert_eq!(depense(&ligne(json!({ "state": "unknown", "estimate": 0.4 }))), 0.4);
        assert_eq!(depense(&ligne(json!({ "state": "failed", "estimate": 0.4 }))), 0.0);
        assert_eq!(depense(&ligne(json!({ "state": "refused", "estimate": 0.4 }))), 0.0);
        assert_eq!(depense(&ligne(json!({ "state": "failed", "cost": 0.1 }))), 0.1);
    }

    /// L'heure locale sur les trois systèmes (le fuseau du système), changements d'heure compris.
    #[test]
    fn les_periodes_suivent_l_heure_locale_et_ses_changements() {
        let ms = |texte: &str| texte.parse::<Timestamp>().unwrap().as_millisecond();
        let paris = TimeZone::get("Europe/Paris").unwrap();
        // Le jour du passage à l'heure d'été (dimanche 29/03/2026) : minuit était à +01:00.
        assert_eq!(
            periodes_dans(ms("2026-03-29T10:00:00Z"), &paris),
            (
                ms("2026-03-28T23:00:00Z"),
                ms("2026-03-22T23:00:00Z"),
                ms("2026-02-28T23:00:00Z")
            )
        );
        // Le lendemain, un lundi : la semaine commence le jour même, à +02:00.
        assert_eq!(
            periodes_dans(ms("2026-03-30T10:00:00Z"), &paris),
            (
                ms("2026-03-29T22:00:00Z"),
                ms("2026-03-29T22:00:00Z"),
                ms("2026-02-28T23:00:00Z")
            )
        );
        // Le retour à l'heure d'hiver (dimanche 25/10/2026), et le dimanche soir à 23 h 30 : encore ce jour-là.
        assert_eq!(
            periodes_dans(ms("2026-10-25T22:30:00Z"), &paris),
            (
                ms("2026-10-24T22:00:00Z"),
                ms("2026-10-18T22:00:00Z"),
                ms("2026-09-30T22:00:00Z")
            )
        );
        // Un fuseau où minuit n'existe pas ce jour-là (La Havane passe de 0 h à 1 h) : le jour commence à 1 h, comme
        // `new Date(2026, 2, 8)`.
        let havane = TimeZone::get("America/Havana").unwrap();
        assert_eq!(
            periodes_dans(ms("2026-03-08T16:00:00Z"), &havane).0,
            ms("2026-03-08T05:00:00Z")
        );
        // Le temps universel n'est pas l'heure locale : à Paris, 23 h 30 le 31/12 est déjà le 1er janvier.
        let (jour, _, mois) = periodes_dans(ms("2026-12-31T23:30:00Z"), &paris);
        assert_eq!((jour, mois), (ms("2026-12-31T23:00:00Z"), ms("2026-12-31T23:00:00Z")));
    }

    #[test]
    fn les_periodes_commencent_a_minuit_le_lundi_et_le_premier() {
        // Le 15/12/2026 est un mardi : la semaine commence le 14, le mois le 1er.
        let midi = 1_797_336_000_000; // 2026-12-15T12:00:00Z
        let (jour, semaine, mois) = periodes(midi);
        assert!(jour <= midi && midi - jour < 86_400_000 + 3_600_000 * 14);
        assert_eq!((jour - semaine) % 3_600_000, 0);
        assert!((jour - semaine) >= 86_400_000 - 3_600_000 && (jour - semaine) <= 86_400_000 + 3_600_000);
        assert!(mois < semaine);
        let lignes: Vec<Ligne> = [
            json!({ "account": "openrouter", "state": "done", "cost": 0.37, "at": instants::iso(midi - 1000) }),
            json!({ "account": "runware", "state": "sent", "cost": null, "estimate": 0.41, "at": instants::iso(midi - 40 * 86_400_000) }),
            json!({ "account": "runware", "state": "failed", "estimate": 9, "at": instants::iso(midi) }),
        ]
        .into_iter()
        .map(|valeur| valeur.as_object().cloned().unwrap())
        .collect();
        let totaux = sommer(&lignes, midi, None);
        assert!((totaux.tous.toujours - 0.78).abs() < 1e-12);
        assert!((totaux.tous.mois - 0.37).abs() < 1e-12);
        assert!((totaux.compte("openrouter").aujourd_hui - 0.37).abs() < 1e-12);
        assert_eq!(totaux.compte("runware").mois, 0.0);
        assert_eq!(totaux.json()["accounts"]["runware"]["month"], json!(0));
    }
}
