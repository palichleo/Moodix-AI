//! Le protocole du moteur Python (runner/protocol.py, version 1), vu d'ici : une ligne JSON par demande sur son
//! entrée (`{"id", "method", "params"}`), une ligne JSON par événement sur sa sortie. Le moteur annonce `ready`
//! avec ses capacités, dit de lui-même une bibliothèque qui ne s'importe pas (`libraries`), puis répond aux
//! demandes une à une : des `progress` (avec les aperçus), puis `result` ou `error`.

use std::io;
use std::time::Duration;

use serde_json::{Map, Value, json};
use tokio::io::{AsyncBufReadExt, AsyncRead, BufReader};

/// La version du protocole que Moodix parle.
pub const PROTOCOLE: u64 = 1;
/// La plus longue ligne lue du moteur (une réponse de `frames` : huit images de 512 px) ; au-delà, il est arrêté.
pub const LIGNE_MAX: usize = 2 * 1024 * 1024;
/// L'amorce donnée à `python -c` : le dossier qui tient `runner/` en tête du chemin, puis `python -m runner`.
pub const AMORCE: &str =
    "import runpy,sys;sys.path.insert(0,sys.argv.pop(1));runpy.run_module('runner',run_name='__main__')";
/// Le code d'erreur du moteur pour une bibliothèque qui ne s'importe pas.
pub const BIBLIOTHEQUES_EN_ECHEC: &str = "LIBRARIES_FAILED";

/// Ce que le moteur sait faire (runner/protocol.py, `known`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Methode {
    Diagnostics,
    Preflight,
    Generate,
    Frames,
    Assemble,
    MakeScene,
    Release,
    Unload,
    Shutdown,
}

impl Methode {
    pub fn nom(self) -> &'static str {
        match self {
            Methode::Diagnostics => "diagnostics",
            Methode::Preflight => "preflight",
            Methode::Generate => "generate",
            Methode::Frames => "frames",
            Methode::Assemble => "assemble",
            Methode::MakeScene => "make_scene",
            Methode::Release => "release",
            Methode::Unload => "unload",
            Methode::Shutdown => "shutdown",
        }
    }

    /// Ce qui tient le moteur longtemps : une création, un film assemblé. Pendant l'une d'elles, le moteur est
    /// occupé : aucune autre création ne part derrière.
    pub fn longue(self) -> bool {
        match self {
            Methode::Generate | Methode::Assemble => true,
            Methode::Diagnostics
            | Methode::Preflight
            | Methode::Frames
            | Methode::MakeScene
            | Methode::Release
            | Methode::Unload
            | Methode::Shutdown => false,
        }
    }

    /// Le délai d'une demande, compté du moment où le moteur l'a : une heure pour une création, une minute sinon.
    pub fn delai(self) -> Duration {
        match self {
            Methode::Generate => Duration::from_secs(3600),
            Methode::Diagnostics
            | Methode::Preflight
            | Methode::Frames
            | Methode::Assemble
            | Methode::MakeScene
            | Methode::Release
            | Methode::Unload
            | Methode::Shutdown => Duration::from_secs(60),
        }
    }
}

/// La ligne d'une demande, telle que l'ancien serveur l'écrivait (`JSON.stringify`, clés dans cet ordre).
pub fn ligne_demande(id: &str, methode: Methode, params: &Value) -> String {
    let mut ligne = json!({ "id": id, "method": methode.nom(), "params": params }).to_string();
    ligne.push('\n');
    ligne
}

/// Une ligne du moteur, lue.
#[derive(Debug, Clone, PartialEq)]
pub enum Ligne {
    /// `ready` : ses capacités, ou `Err` si ce n'est pas la version 1 ou si elles manquent.
    Pret(Result<Map<String, Value>, ()>),
    /// Une bibliothèque qu'il n'a pas pu importer, dite d'elle-même : ses mots.
    Bibliotheques(String),
    /// Ce qui se rapporte à une demande.
    Demande { id: String, contenu: Contenu },
    /// Rien qui se rapporte à une demande connue (un objet sans identifiant, un nombre…).
    Autre,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Contenu {
    Progression(Value),
    Erreur {
        message: String,
        code: Option<String>,
    },
    Resultat(Value),
    /// Ni `result` ni `error`.
    Invalide,
}

/// Lit une ligne du moteur : `Ok(None)` pour une ligne vide, `Err` si ce n'est pas du JSON.
pub fn lire(texte: &str) -> Result<Option<Ligne>, serde_json::Error> {
    let texte = texte.trim();
    if texte.is_empty() {
        return Ok(None);
    }
    let valeur: Value = serde_json::from_str(texte)?;
    let Value::Object(objet) = valeur else {
        return Ok(Some(Ligne::Autre));
    };
    let evenement = objet.get("event").and_then(Value::as_str);
    if evenement == Some("ready") {
        let capacites = match (objet.get("protocol").and_then(Value::as_u64), objet.get("capabilities")) {
            (Some(PROTOCOLE), Some(Value::Object(capacites))) => Ok(capacites.clone()),
            _ => Err(()),
        };
        return Ok(Some(Ligne::Pret(capacites)));
    }
    if evenement == Some("libraries") {
        return Ok(Some(Ligne::Bibliotheques(
            objet.get("error").map(dit).unwrap_or_default(),
        )));
    }
    let Some(id) = objet.get("id").and_then(Value::as_str) else {
        return Ok(Some(Ligne::Autre));
    };
    let contenu = if evenement == Some("progress") {
        Contenu::Progression(objet.get("data").cloned().unwrap_or(Value::Null))
    } else if let Some(erreur) = objet.get("error").filter(|erreur| vrai(erreur)) {
        let message = erreur
            .get("message")
            .filter(|message| vrai(message))
            .map(dit)
            .unwrap_or_else(|| ERREUR_DU_MOTEUR.to_owned());
        let code = erreur.get("code").and_then(Value::as_str).map(str::to_owned);
        Contenu::Erreur { message, code }
    } else if let Some(resultat) = objet.get("result") {
        Contenu::Resultat(resultat.clone())
    } else {
        Contenu::Invalide
    };
    Ok(Some(Ligne::Demande {
        id: id.to_owned(),
        contenu,
    }))
}

/// Ce que l'ancien serveur disait d'une erreur sans message.
pub const ERREUR_DU_MOTEUR: &str = "Erreur du moteur Python.";

/// Une valeur « vraie » au sens de JavaScript (ce que l'ancien serveur testait).
fn vrai(valeur: &Value) -> bool {
    match valeur {
        Value::Null => false,
        Value::Bool(oui) => *oui,
        Value::Number(nombre) => nombre.as_f64().is_some_and(|nombre| nombre != 0.0),
        Value::String(texte) => !texte.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

/// Une valeur dite en texte, comme `String(valeur)` (un texte tel quel).
fn dit(valeur: &Value) -> String {
    match valeur {
        Value::String(texte) => texte.clone(),
        Value::Null => String::new(),
        Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_) => valeur.to_string(),
    }
}

/// Une ligne trop longue : le moteur est arrêté.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TropLongue;

/// Lit la sortie du moteur ligne par ligne, chacune bornée à `LIGNE_MAX` octets.
pub struct LecteurLignes<R> {
    lecteur: BufReader<R>,
    ligne: Vec<u8>,
}

impl<R: AsyncRead + Unpin> LecteurLignes<R> {
    pub fn new(lecteur: R) -> Self {
        LecteurLignes {
            lecteur: BufReader::new(lecteur),
            ligne: Vec::new(),
        }
    }

    /// La ligne suivante (le texte abîmé lu au mieux) ; `None` à la fin.
    pub async fn suivante(&mut self) -> io::Result<Option<Result<String, TropLongue>>> {
        self.ligne.clear();
        loop {
            let tampon = self.lecteur.fill_buf().await?;
            if tampon.is_empty() {
                if self.ligne.is_empty() {
                    return Ok(None);
                }
                break;
            }
            let (morceau, fin) = match tampon.iter().position(|&octet| octet == b'\n') {
                Some(position) => (&tampon[..position], Some(position + 1)),
                None => (tampon, None),
            };
            if self.ligne.len() + morceau.len() > LIGNE_MAX {
                return Ok(Some(Err(TropLongue)));
            }
            self.ligne.extend_from_slice(morceau);
            let consomme = fin.unwrap_or(tampon.len());
            self.lecteur.consume(consomme);
            if fin.is_some() {
                break;
            }
        }
        Ok(Some(Ok(String::from_utf8_lossy(&self.ligne).into_owned())))
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn une_demande_s_ecrit_comme_avant() {
        assert_eq!(
            ligne_demande("a1", Methode::Release, &json!({ "keepAbove": 3 })),
            "{\"id\":\"a1\",\"method\":\"release\",\"params\":{\"keepAbove\":3}}\n"
        );
        assert_eq!(
            ligne_demande("é", Methode::MakeScene, &json!({})),
            "{\"id\":\"é\",\"method\":\"make_scene\",\"params\":{}}\n"
        );
    }

    #[test]
    fn ready_demande_la_version_1_et_des_capacites() {
        let pret = |texte| lire(texte).unwrap().unwrap();
        assert_eq!(
            pret(r#"{"event":"ready","protocol":1,"capabilities":{"krea2":{"ready":true}}}"#),
            Ligne::Pret(Ok(json!({"krea2":{"ready":true}}).as_object().unwrap().clone()))
        );
        assert_eq!(
            pret(r#"{"event":"ready","protocol":2,"capabilities":{}}"#),
            Ligne::Pret(Err(()))
        );
        assert_eq!(
            pret(r#"{"event":"ready","protocol":1,"capabilities":null}"#),
            Ligne::Pret(Err(()))
        );
        assert_eq!(pret(r#"{"event":"ready","protocol":1}"#), Ligne::Pret(Err(())));
    }

    #[test]
    fn les_reponses_se_lisent_comme_l_ancien_serveur() {
        let lue = |texte| lire(texte).unwrap().unwrap();
        assert_eq!(
            lue(r#"{"id":"x","error":{"message":"No module named 'diffusers'","code":"LIBRARIES_FAILED"}}"#),
            Ligne::Demande {
                id: "x".into(),
                contenu: Contenu::Erreur {
                    message: "No module named 'diffusers'".into(),
                    code: Some(BIBLIOTHEQUES_EN_ECHEC.into())
                }
            }
        );
        // Une erreur sans message dit celle de l'ancien serveur ; une erreur fausse n'en est pas une.
        assert!(matches!(
            lue(r#"{"id":"x","error":{"message":""}}"#),
            Ligne::Demande { contenu: Contenu::Erreur { message, .. }, .. } if message == ERREUR_DU_MOTEUR
        ));
        assert_eq!(
            lue(r#"{"id":"x","error":null,"result":null}"#),
            Ligne::Demande {
                id: "x".into(),
                contenu: Contenu::Resultat(Value::Null)
            }
        );
        assert_eq!(
            lue(r#"{"id":"x"}"#),
            Ligne::Demande {
                id: "x".into(),
                contenu: Contenu::Invalide
            }
        );
        assert_eq!(
            lue(r#"{"event":"progress","id":"x","data":{"step":1,"total":8}}"#),
            Ligne::Demande {
                id: "x".into(),
                contenu: Contenu::Progression(json!({"step":1,"total":8}))
            }
        );
        assert_eq!(
            lue(r#"{"event":"libraries","error":"torch: DLL load failed"}"#),
            Ligne::Bibliotheques("torch: DLL load failed".into())
        );
        assert_eq!(lue("5"), Ligne::Autre);
        assert_eq!(lue(r#"{"result":1}"#), Ligne::Autre);
        assert_eq!(lire("  \r").unwrap(), None);
        assert!(lire("not json").is_err());
    }

    #[tokio::test]
    async fn une_ligne_trop_longue_est_dite() {
        let mut octets = b"{\"a\":1}\r\n".to_vec();
        octets.extend(vec![b'x'; LIGNE_MAX + 1]);
        octets.push(b'\n');
        let mut lecteur = LecteurLignes::new(&octets[..]);
        assert_eq!(lecteur.suivante().await.unwrap(), Some(Ok("{\"a\":1}\r".into())));
        assert_eq!(lecteur.suivante().await.unwrap(), Some(Err(TropLongue)));
    }
}
