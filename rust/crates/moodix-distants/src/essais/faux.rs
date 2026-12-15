//! Un faux fournisseur sur 127.0.0.1, pour les essais : il garde chaque requête reçue et répond ce qu'on lui dit,
//! morceau par morceau (`Transfer-Encoding: chunked`), avec des pauses, et peut couper la connexion au milieu.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::Value;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

/// Une requête reçue.
#[derive(Debug, Clone)]
pub struct Recue {
    pub methode: String,
    pub chemin: String,
    /// Les en-têtes, leurs noms en minuscules, dans leur ordre.
    pub entetes: Vec<(String, String)>,
    pub corps: String,
}

impl Recue {
    pub fn entete(&self, nom: &str) -> Option<&str> {
        self.entetes
            .iter()
            .find(|(sien, _)| sien == nom)
            .map(|(_, valeur)| valeur.as_str())
    }

    pub fn json(&self) -> Value {
        serde_json::from_str(&self.corps).unwrap_or(Value::Null)
    }
}

/// Un morceau de la réponse.
#[derive(Debug, Clone)]
pub enum Piece {
    Octets(Vec<u8>),
    Pause(Duration),
    /// Ne finit jamais (un service qui ne répond plus).
    Attendre,
}

/// La réponse à donner.
#[derive(Debug, Clone)]
pub struct Envoi {
    pub statut: u16,
    pub entetes: Vec<(String, String)>,
    pub pieces: Vec<Piece>,
    /// La connexion coupée au lieu de finir la réponse.
    pub coupe: bool,
}

impl Envoi {
    /// Aucune réponse, jamais.
    pub fn muet() -> Self {
        Envoi {
            statut: 0,
            entetes: Vec::new(),
            pieces: Vec::new(),
            coupe: false,
        }
    }

    pub fn json(statut: u16, valeur: &Value) -> Self {
        Envoi {
            statut,
            entetes: vec![("Content-Type".into(), "application/json".into())],
            pieces: vec![Piece::Octets(valeur.to_string().into_bytes())],
            coupe: false,
        }
    }

    pub fn texte(statut: u16, genre: &str, texte: &str) -> Self {
        Envoi {
            statut,
            entetes: vec![("Content-Type".into(), genre.into())],
            pieces: vec![Piece::Octets(texte.as_bytes().to_vec())],
            coupe: false,
        }
    }

    /// Un flux d'événements : chaque bloc `(nom, données)` écrit à part.
    pub fn sse(blocs: &[(Option<&str>, String)]) -> Self {
        Envoi {
            statut: 200,
            entetes: vec![("Content-Type".into(), "text/event-stream".into())],
            pieces: blocs
                .iter()
                .map(|(nom, donnees)| {
                    let nom = nom.map(|nom| format!("event: {nom}\n")).unwrap_or_default();
                    Piece::Octets(format!("{nom}data: {donnees}\n\n").into_bytes())
                })
                .collect(),
            coupe: false,
        }
    }

    pub fn avec_entete(mut self, nom: &str, valeur: &str) -> Self {
        self.entetes.push((nom.into(), valeur.into()));
        self
    }
}

type Reponse = Arc<dyn Fn(&Recue) -> Envoi + Send + Sync>;

/// Le faux fournisseur, tant qu'il vit.
pub struct Faux {
    pub base: String,
    pub recues: Arc<Mutex<Vec<Recue>>>,
    tache: tokio::task::JoinHandle<()>,
}

impl Drop for Faux {
    fn drop(&mut self) {
        self.tache.abort();
    }
}

impl Faux {
    pub async fn lancer(reponse: impl Fn(&Recue) -> Envoi + Send + Sync + 'static) -> Faux {
        let ecoute = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", ecoute.local_addr().unwrap());
        let recues: Arc<Mutex<Vec<Recue>>> = Arc::default();
        let reponse: Reponse = Arc::new(reponse);
        let gardees = recues.clone();
        let tache = tokio::spawn(async move {
            loop {
                let Ok((flux, _)) = ecoute.accept().await else { continue };
                let reponse = reponse.clone();
                let gardees = gardees.clone();
                tokio::spawn(async move {
                    let _ = servir(flux, reponse, gardees).await;
                });
            }
        });
        Faux { base, recues, tache }
    }

    pub fn recues(&self) -> Vec<Recue> {
        self.recues.lock().unwrap().clone()
    }

    pub fn nombre(&self) -> usize {
        self.recues.lock().unwrap().len()
    }
}

async fn servir(mut flux: TcpStream, reponse: Reponse, gardees: Arc<Mutex<Vec<Recue>>>) -> std::io::Result<()> {
    loop {
        let mut lu = Vec::new();
        let fin_des_entetes = loop {
            let mut octet = [0u8; 1024];
            let n = flux.read(&mut octet).await?;
            if n == 0 {
                return Ok(());
            }
            lu.extend_from_slice(&octet[..n]);
            if let Some(position) = lu.windows(4).position(|fenetre| fenetre == b"\r\n\r\n") {
                break position + 4;
            }
        };
        let tete = String::from_utf8_lossy(&lu[..fin_des_entetes]).into_owned();
        let mut lignes = tete.split("\r\n");
        let premiere = lignes.next().unwrap_or_default();
        let mut parties = premiere.split(' ');
        let methode = parties.next().unwrap_or_default().to_string();
        let chemin = parties.next().unwrap_or_default().to_string();
        let entetes: Vec<(String, String)> = lignes
            .filter_map(|ligne| ligne.split_once(':'))
            .map(|(nom, valeur)| (nom.trim().to_lowercase(), valeur.trim().to_string()))
            .collect();
        let longueur: usize = entetes
            .iter()
            .find(|(nom, _)| nom == "content-length")
            .and_then(|(_, valeur)| valeur.parse().ok())
            .unwrap_or(0);
        let mut corps = lu[fin_des_entetes..].to_vec();
        while corps.len() < longueur {
            let mut octet = [0u8; 8192];
            let n = flux.read(&mut octet).await?;
            if n == 0 {
                return Ok(());
            }
            corps.extend_from_slice(&octet[..n]);
        }
        let recue = Recue {
            methode,
            chemin,
            entetes,
            corps: String::from_utf8_lossy(&corps).into_owned(),
        };
        gardees.lock().unwrap().push(recue.clone());
        let envoi = reponse(&recue);
        if envoi.statut == 0 {
            // Ne répond jamais : attend que l'autre bout ferme.
            let mut octet = [0u8; 64];
            while flux.read(&mut octet).await.unwrap_or(0) > 0 {}
            return Ok(());
        }
        let mut tete = format!("HTTP/1.1 {} X\r\nTransfer-Encoding: chunked\r\n", envoi.statut);
        for (nom, valeur) in &envoi.entetes {
            tete.push_str(&format!("{nom}: {valeur}\r\n"));
        }
        tete.push_str("\r\n");
        flux.write_all(tete.as_bytes()).await?;
        flux.flush().await?;
        for piece in &envoi.pieces {
            match piece {
                Piece::Octets(octets) => {
                    if octets.is_empty() {
                        continue;
                    }
                    flux.write_all(format!("{:x}\r\n", octets.len()).as_bytes()).await?;
                    flux.write_all(octets).await?;
                    flux.write_all(b"\r\n").await?;
                    flux.flush().await?;
                }
                Piece::Pause(duree) => tokio::time::sleep(*duree).await,
                Piece::Attendre => {
                    // Lit jusqu'à ce que l'autre bout ferme : dit quand la demande a été coupée.
                    let mut octet = [0u8; 64];
                    while flux.read(&mut octet).await.unwrap_or(0) > 0 {}
                    return Ok(());
                }
            }
        }
        if envoi.coupe {
            let _ = flux.shutdown().await;
            return Ok(());
        }
        flux.write_all(b"0\r\n\r\n").await?;
        flux.flush().await?;
    }
}
