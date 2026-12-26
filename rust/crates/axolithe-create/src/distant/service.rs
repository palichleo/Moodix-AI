//! Ce que les deux services ont en commun : leurs réponses et leurs pannes vues d'ici, les fichiers qu'ils rendent,
//! et les petites écritures de JavaScript qu'ils demandent (`encodeURIComponent`, `slice`, `String`).

use std::path::PathBuf;
use std::time::Duration;

use axolithe_core::{Annulation, Probleme};
use axolithe_net::service::{Appel, ErreurService, Reponse, appeler};
use base64::Engine;
use serde_json::Value;

use super::modele::Fichier;
use super::nombres::texte_js;

/// Le temps laissé à la réponse d'une création déjà demandée, une fois arrêtée.
const APRES_L_ARRET: Duration = Duration::from_secs(15);

/// La réponse d'une création envoyée. Arrêtée (ou Axolithe fermé) pendant que la demande est en route, elle est peut-être déjà
/// prise, et payée : sa réponse, seul endroit où se lit son fichier ou son travail, est encore attendue un moment.
pub(super) async fn reponse_payee(appel: Appel, annulation: &Annulation) -> Result<Reponse, ErreurService> {
    let mut demande = std::pin::pin!(appeler(appel, None));
    tokio::select! {
        biased;
        reponse = &mut demande => reponse,
        () = annulation.annulee() => tokio::time::timeout(APRES_L_ARRET, demande)
            .await
            .unwrap_or(Err(ErreurService::Arrete)),
    }
}

/// Un fichier rendu par un service : ses octets (une image, un son en base64), ou le fichier déjà écrit à mesure
/// (une vidéo téléchargée).
#[derive(Debug, Clone, PartialEq)]
pub enum Rendu {
    Octets(Vec<u8>),
    Chemin(PathBuf),
}

#[derive(Debug, Clone, PartialEq)]
pub struct FichierRendu {
    pub rendu: Rendu,
    pub mime: String,
}

/// Une création faite : ses fichiers et son coût, quand le service le dit.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Fait {
    pub fichiers: Vec<FichierRendu>,
    pub cout: Option<f64>,
}

/// Ce que l'envoi rend : la création faite tout de suite, ou son travail à suivre.
#[derive(Debug, Clone)]
pub enum Envoye {
    Fait(Fait),
    Travail { id: String, suivi: String },
}

/// Où en est un travail chez le service.
#[derive(Debug, Clone)]
pub enum Suivi {
    EnCours {
        progression: Option<f64>,
    },
    Fait(Fait),
    /// Ratée chez le service : ce qu'il en dit.
    Rate(Probleme),
}

/// Ce qui empêche une réponse utile.
#[derive(Debug, Clone)]
pub enum Panne {
    /// Le réseau ou une réponse d'erreur du service.
    Service(ErreurService),
    /// Une réponse sans ce qu'il fallait (aucun travail donné, aucun fichier) : rien ne dit que rien n'est parti.
    Autre(Probleme),
    /// La création est faite chez le service, mais son fichier ne se récupère pas : elle est due (son coût, quand il
    /// est dit, la compte), jamais « refusée » ni « ratée » (`produced`).
    Faite { cause: Box<Panne>, cout: Option<f64> },
}

impl Panne {
    pub fn faite(self, cout: Option<f64>) -> Panne {
        Panne::Faite {
            cause: Box::new(self),
            cout,
        }
    }

    /// Un délai, une connexion coupée ou jamais faite, le service en panne ou débordé : se relit plus tard.
    pub fn reseau(&self) -> bool {
        match self {
            Panne::Service(ErreurService::Delai | ErreurService::JamaisParti(_) | ErreurService::Coupe(_)) => true,
            Panne::Service(ErreurService::Http { statut, .. }) => *statut >= 500 || *statut == 429,
            Panne::Service(
                ErreurService::Arrete
                | ErreurService::Redirection(_)
                | ErreurService::TropVolumineux
                | ErreurService::AdresseRefusee
                | ErreurService::Disque(_),
            )
            | Panne::Autre(_) => false,
            Panne::Faite { cause, .. } => cause.reseau(),
        }
    }

    pub fn statut(&self) -> Option<u16> {
        match self {
            Panne::Service(erreur) => erreur.statut(),
            Panne::Autre(_) => None,
            Panne::Faite { cause, .. } => cause.statut(),
        }
    }

    /// Le coût dit d'une création faite.
    pub fn cout(&self) -> Option<f64> {
        match self {
            Panne::Faite { cout, .. } => *cout,
            Panne::Service(_) | Panne::Autre(_) => None,
        }
    }

    pub fn produite(&self) -> bool {
        matches!(self, Panne::Faite { .. })
    }

    /// Ce que l'ancien serveur disait de cette erreur (`error.message`).
    pub fn message(&self) -> String {
        match self {
            Panne::Service(erreur) => erreur.message(),
            Panne::Autre(probleme) => probleme.texte(),
            Panne::Faite { cause, .. } => cause.message(),
        }
    }

    /// Le corps d'une réponse d'erreur du service.
    pub fn corps(&self) -> Option<&Value> {
        match self {
            Panne::Service(ErreurService::Http { corps, .. }) => corps.as_ref(),
            Panne::Service(_) | Panne::Autre(_) => None,
            Panne::Faite { cause, .. } => cause.corps(),
        }
    }

    /// La demande a pu partir (`mayHaveLeft`) : tout sauf une connexion jamais établie.
    pub fn a_pu_partir(&self) -> bool {
        match self {
            Panne::Service(erreur) => erreur.a_pu_partir(),
            Panne::Autre(_) | Panne::Faite { .. } => true,
        }
    }
}

impl From<ErreurService> for Panne {
    fn from(erreur: ErreurService) -> Panne {
        Panne::Service(erreur)
    }
}

/// Une panne dite en français, et si la création a pu partir (ne pas la renvoyer).
#[derive(Debug, Clone)]
pub struct Echec {
    pub probleme: Probleme,
    pub parti: bool,
}

/// `encodeURIComponent` de JavaScript.
pub fn encoder_composant(texte: &str) -> String {
    let mut sortie = String::new();
    for octet in texte.bytes() {
        if octet.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&octet) {
            sortie.push(char::from(octet));
        } else {
            sortie.push_str(&format!("%{octet:02X}"));
        }
    }
    sortie
}

/// `texte.slice(0, longueur)` : les `longueur` premières unités UTF-16 (un caractère hors du plan de base n'est
/// jamais coupé en deux, Rust ne sait pas garder une moitié).
pub fn tranche(texte: &str, longueur: usize) -> String {
    let mut compte = 0;
    let mut sortie = String::new();
    for caractere in texte.chars() {
        compte += caractere.len_utf16();
        if compte > longueur {
            break;
        }
        sortie.push(caractere);
    }
    sortie
}

/// `String(valeur ?? '')` d'une valeur JSON.
pub fn chaine(valeur: Option<&Value>) -> String {
    match valeur {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(texte)) => texte.clone(),
        Some(Value::Number(nombre)) => nombre.as_f64().map(texte_js).unwrap_or_default(),
        Some(Value::Bool(vrai)) => vrai.to_string(),
        Some(Value::Array(liste)) => liste
            .iter()
            .map(|element| match element {
                Value::Null => String::new(),
                autre @ (Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) | Value::Object(_)) => {
                    chaine(Some(autre))
                }
            })
            .collect::<Vec<_>>()
            .join(","),
        Some(Value::Object(_)) => "[object Object]".into(),
    }
}

/// Une image en adresse `data:` (ce que les services acceptent pour un fichier de l'ordinateur).
pub fn adresse_data(fichier: &Fichier) -> String {
    format!(
        "data:{};base64,{}",
        fichier.mime,
        base64::engine::general_purpose::STANDARD.encode(&fichier.octets)
    )
}

/// `Buffer.from(texte, 'base64')` : Node lit aussi le base64 sans remplissage et saute ce qui n'en est pas.
pub fn base64_lu(texte: &str) -> Vec<u8> {
    let net: String = texte
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '/' | '-' | '_'))
        .map(|c| match c {
            '-' => '+',
            '_' => '/',
            autre => autre,
        })
        .collect();
    base64::engine::general_purpose::STANDARD_NO_PAD
        .decode(net.as_bytes())
        .or_else(|_| {
            // Une fin qui ne fait pas un octet entier : Node l'ignore.
            let utile = net.len() - net.len() % 4;
            let reste = &net[utile..];
            let mut lu = base64::engine::general_purpose::STANDARD_NO_PAD.decode(&net.as_bytes()[..utile])?;
            if reste.len() >= 2 {
                lu.extend(base64::engine::general_purpose::STANDARD_NO_PAD.decode(reste.as_bytes())?);
            }
            Ok::<_, base64::DecodeError>(lu)
        })
        .unwrap_or_default()
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    #[test]
    fn les_ecritures_de_javascript() {
        assert_eq!(encoder_composant("gen-vid-1"), "gen-vid-1");
        assert_eq!(encoder_composant("a/b c?é"), "a%2Fb%20c%3F%C3%A9");
        assert_eq!(tranche("abc", 2), "ab");
        assert_eq!(tranche("a🎬b", 2), "a");
        assert_eq!(chaine(Some(&json!(5))), "5");
        assert_eq!(chaine(Some(&json!("x"))), "x");
        assert_eq!(chaine(None), "");
        assert_eq!(chaine(Some(&json!({ "a": 1 }))), "[object Object]");
        assert_eq!(base64_lu("aGVsbG8="), b"hello");
        assert_eq!(base64_lu("aGVsbG8"), b"hello");
        assert_eq!(
            adresse_data(&Fichier {
                octets: b"hello".to_vec(),
                mime: "image/png".into()
            }),
            "data:image/png;base64,aGVsbG8="
        );
    }
}
