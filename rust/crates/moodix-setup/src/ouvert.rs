//! Moodix ouvert sur ces données : ce qu'il fait, et le fermer proprement quand il ne fait rien. L'installeur n'a donc
//! pas à demander à l'utilisateur de le fermer ; il ne coupe jamais une création ni une réponse, il les attend.

use std::net::{SocketAddr, TcpStream};
use std::path::Path;
use std::time::{Duration, Instant};

use serde_json::Value;

use crate::disposition;
use crate::local;

/// Ce que Moodix fait en ce moment.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Etat {
    /// Il n'est pas ouvert.
    Ferme,
    /// Ouvert, sans rien en cours : il peut se fermer.
    Libre { port: u16, jeton: String, pid: Option<u32> },
    /// Une création, une réponse, un téléchargement ou sa propre mise à jour : à attendre.
    Occupe,
    /// Son port est tenu, et rien n'y répond : seul l'utilisateur peut le fermer.
    Muet,
}

/// Quelque chose écoute-t-il sur ce port de cet ordinateur ?
fn ecoute(port: u16) -> bool {
    TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], port)), Duration::from_millis(500)).is_ok()
}

/// Lu dans `moodix.instance` des données, puis demandé au serveur lui-même.
pub fn etat(donnees: &Path) -> Etat {
    let port = disposition::lire_json::<Value>(&donnees.join("moodix.instance"))
        .and_then(|instance| u16::try_from(instance["port"].as_u64()?).ok());
    let Some(port) = port.filter(|port| ecoute(*port)) else {
        return Etat::Ferme;
    };
    match local::bootstrap(port) {
        Some(dit) => ce_qu_il_dit(port, &dit),
        None => Etat::Muet,
    }
}

fn ce_qu_il_dit(port: u16, dit: &Value) -> Etat {
    let Some(jeton) = dit["token"].as_str() else {
        return Etat::Muet;
    };
    let statut = &dit["status"];
    if dit["updating"] == true || statut["busy"] == true || !statut["toolJob"].is_null() {
        return Etat::Occupe;
    }
    Etat::Libre {
        port,
        jeton: jeton.to_string(),
        pid: dit["pid"].as_u64().and_then(|pid| u32::try_from(pid).ok()),
    }
}

/// Le ferme par son arrêt propre (la conversation, les prises et les onglets sont déjà écrits), et attend qu'il soit
/// vraiment parti : son serveur, ses moteurs et sa fenêtre. Vrai s'il l'est.
pub fn fermer(port: u16, jeton: &str, pid: Option<u32>, delai: Duration) -> bool {
    if local::demander(
        port,
        "POST",
        "/api/shutdown",
        Some(jeton),
        "{}",
        Duration::from_secs(10),
    )
    .is_none_or(|reponse| reponse.statut != 202)
    {
        return false;
    }
    let fin = Instant::now() + delai;
    // La fenêtre tient le port d'avant celui du serveur (moodix-app, `une_fenetre`) jusqu'à sa fin.
    let la = || ecoute(port) || ecoute(port.wrapping_sub(1)) || pid.is_some_and(moodix_machine::processus::vivant);
    while la() {
        if Instant::now() >= fin {
            return false;
        }
        std::thread::sleep(Duration::from_millis(150));
    }
    true
}

#[cfg(test)]
mod essais {
    use std::io::{Read, Write};
    use std::net::TcpListener;

    use serde_json::json;

    use super::*;

    #[test]
    fn une_creation_une_reponse_ou_une_mise_a_jour_s_attendent() {
        let dit =
            |statut: Value, maj: bool| ce_qu_il_dit(1, &json!({ "token": "t", "status": statut, "updating": maj }));
        let libre = json!({ "state": "ready", "busy": false, "toolJob": null });
        assert!(matches!(dit(libre.clone(), false), Etat::Libre { .. }));
        assert_eq!(dit(libre, true), Etat::Occupe);
        assert_eq!(dit(json!({ "busy": true, "toolJob": null }), false), Etat::Occupe);
        assert_eq!(
            dit(json!({ "busy": false, "toolJob": { "id": 1 } }), false),
            Etat::Occupe
        );
        // Un autre programme sur ce port : jamais arrêté.
        assert_eq!(ce_qu_il_dit(1, &json!({ "bonjour": 1 })), Etat::Muet);
    }

    #[test]
    fn ferme_par_son_arret_propre_puis_vraiment_parti() {
        let ici = tempfile::tempdir().unwrap();
        assert_eq!(etat(ici.path()), Etat::Ferme);
        let ecoute = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = ecoute.local_addr().unwrap().port();
        std::fs::write(ici.path().join("moodix.instance"), format!(r#"{{"port":{port}}}"#)).unwrap();
        let serveur = std::thread::spawn(move || {
            for flux in ecoute.incoming() {
                let mut flux = flux.unwrap();
                let mut lu = [0u8; 2048];
                let n = flux.read(&mut lu).unwrap_or(0);
                let demande = String::from_utf8_lossy(&lu[..n]).into_owned();
                if demande.starts_with("GET /api/bootstrap") {
                    let corps = r#"{"token":"clé-d-essai","status":{"busy":false,"toolJob":null}}"#;
                    let _ = write!(
                        flux,
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{corps}",
                        corps.len()
                    );
                } else if demande.starts_with("POST /api/shutdown") {
                    assert!(demande.contains("Bearer clé-d-essai"));
                    let _ = write!(flux, "HTTP/1.1 202 Accepted\r\nContent-Length: 2\r\n\r\n{{}}");
                    return;
                }
            }
        });
        let Etat::Libre { port, jeton, pid } = etat(ici.path()) else {
            panic!("ouvert, sans rien en cours");
        };
        assert!(fermer(port, &jeton, pid, Duration::from_secs(10)));
        serveur.join().unwrap();
        assert_eq!(etat(ici.path()), Etat::Ferme);
    }
}
