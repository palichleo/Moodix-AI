//! Des serveurs ferment une connexion qui n'a pas servi depuis cinq secondes (Node, par défaut). Une demande partie à cet
//! instant se croise avec la fermeture : elle se perd, sans réponse. Elle ne se renvoie pas d'elle-même (elle a pu être
//! faite, et comptée) : une connexion restée inactive presque aussi longtemps ne ressert donc pas, une neuve s'ouvre.

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "des essais : un échec fait tomber l'essai"
)]

use std::net::{IpAddr, Ipv4Addr};
use std::time::{Duration, Instant};

use axolithe_core::Annulation;
use axolithe_net::service::{Appel, Reponse, appeler};
use axolithe_net::toile::{Demande, Toile};
use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

/// Une demande après l'autre, le serveur fermant entre-temps.
const ENTRE: Duration = Duration::from_secs(5);
/// Inactive depuis ce temps, la connexion se ferme quand la demande suivante y arrive : les deux se croisent.
const INACTIVE: Duration = Duration::from_millis(4500);

/// Une demande entière est arrivée : sa tête, et le corps qu'elle annonce.
fn entiere(lu: &[u8]) -> bool {
    let Some(fin) = lu.windows(4).position(|morceau| morceau == b"\r\n\r\n") else {
        return false;
    };
    let tete = String::from_utf8_lossy(&lu[..fin]).to_ascii_lowercase();
    let corps = tete
        .lines()
        .find_map(|ligne| ligne.strip_prefix("content-length:")?.trim().parse::<usize>().ok())
        .unwrap_or(0);
    lu.len() >= fin + 4 + corps
}

async fn tenir(mut flux: TcpStream) {
    let mut libre: Option<Instant> = None;
    loop {
        let (mut lu, mut tampon) = (Vec::new(), [0u8; 4096]);
        while !entiere(&lu) {
            match flux.read(&mut tampon).await {
                Ok(0) | Err(_) => return,
                Ok(n) => lu.extend_from_slice(&tampon[..n]),
            }
        }
        if libre.is_some_and(|depuis| depuis.elapsed() > INACTIVE) {
            return;
        }
        let reponse = b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}";
        flux.write_all(reponse).await.unwrap();
        libre = Some(Instant::now());
    }
}

async fn serveur() -> String {
    let ecoute = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let adresse = format!("http://{}", ecoute.local_addr().unwrap());
    tokio::spawn(async move {
        while let Ok((flux, _)) = ecoute.accept().await {
            tokio::spawn(tenir(flux));
        }
    });
    adresse
}

/// Deux demandes, cinq secondes entre elles ; ce que la seconde a donné.
async fn deux_fois<T>(mut demander: impl AsyncFnMut() -> Result<T, String>) -> Result<T, String> {
    demander().await.expect("la première, sur une connexion neuve");
    tokio::time::sleep(ENTRE).await;
    demander().await
}

#[tokio::test]
async fn une_demande_ne_part_pas_sur_une_connexion_que_le_serveur_ferme() {
    let adresse = serveur().await;
    let direct = async |client: reqwest::Client| {
        deux_fois(async || {
            let reponse = client.post(&adresse).body("{}").send().await;
            reponse
                .map(|reponse| reponse.status().as_u16())
                .map_err(|e| e.to_string())
        })
        .await
    };
    let service = deux_fois(async || {
        let reponse = appeler(Appel::envoyer(&*adresse, json!({})), None).await;
        reponse.map_err(|erreur| erreur.message())
    });
    let toile = Toile::pour_essais(&[], &[IpAddr::V4(Ipv4Addr::LOCALHOST)]).unwrap();
    let web = deux_fois(async || {
        let page = Demande {
            adresse: &adresse,
            accept: "application/json",
            delai: axolithe_essais::AU_PLUS,
            max_octets: 1024,
        };
        let reponse = toile.charger(&page, &Annulation::new()).await;
        reponse.map(|reponse| reponse.statut).map_err(|e| e.pour_le_modele())
    });
    let (partage, local, service, web) = tokio::join!(
        direct(axolithe_net::client().unwrap()),
        direct(axolithe_net::client_local().unwrap()),
        service,
        web
    );
    assert_eq!(
        (partage, local, service, web),
        (Ok(200), Ok(200), Ok(Reponse::Json(json!({}))), Ok(200)),
        "(partagé, moteurs de cette machine, services, web)"
    );
}
