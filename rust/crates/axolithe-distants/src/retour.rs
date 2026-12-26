//! La page d'Axolithe où le navigateur revient après une connexion (ChatGPT, OpenRouter) : un petit serveur sur
//! cette machine, le temps de la connexion, qui ne répond qu'à son chemin de retour.

use std::convert::Infallible;
use std::io;
use std::net::{Ipv4Addr, Ipv6Addr, SocketAddr};
use std::sync::{Arc, Mutex, PoisonError};

use axolithe_core::{Code, Probleme};
use bytes::Bytes;
use futures_util::future::BoxFuture;
use http_body_util::Full;
use hyper::body::Incoming;
use hyper::header::{HeaderMap, HeaderValue};
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::{Request, Response, StatusCode};
use hyper_util::rt::TokioIo;
use tokio::net::TcpListener;
use tokio::task::AbortHandle;

/// Ce que le navigateur demande.
pub struct Demande {
    pub get: bool,
    pub chemin: String,
    /// Les paramètres de l'adresse, décodés, dans leur ordre.
    pub parametres: Vec<(String, String)>,
    pub entetes: HeaderMap,
}

impl Demande {
    pub fn parametre(&self, nom: &str) -> Option<&str> {
        self.parametres
            .iter()
            .find(|(sien, _)| sien == nom)
            .map(|(_, valeur)| valeur.as_str())
    }
}

/// Ce que la page répond.
pub struct Page {
    statut: u16,
    corps: Option<String>,
}

impl Page {
    /// La page que le navigateur montre au retour : un message, dans les couleurs d'Axolithe.
    pub fn message(statut: u16, message: &str) -> Self {
        let echappe = message
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
            .replace('"', "&quot;");
        Page {
            statut,
            corps: Some(format!(
                "<!doctype html><html lang=\"fr\"><meta charset=\"utf-8\"><title>Axolithe</title>\
                 <body style=\"font:16px/1.5 system-ui,sans-serif;background:#0f0e0d;color:#eee8de;display:grid;\
                 place-items:center;min-height:100vh;margin:0\"><p style=\"max-width:32em;padding:0 24px\">{echappe}\
                 </p></body></html>"
            )),
        }
    }

    /// Une réponse sans corps (un autre chemin : 404 ; un navigateur qui lit la page d'avance : 503).
    pub fn vide(statut: u16) -> Self {
        Page { statut, corps: None }
    }

    fn reponse(self) -> Response<Full<Bytes>> {
        let statut = StatusCode::from_u16(self.statut).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        let Some(corps) = self.corps else {
            let mut reponse = Response::new(Full::new(Bytes::new()));
            *reponse.status_mut() = statut;
            if statut == StatusCode::SERVICE_UNAVAILABLE {
                reponse
                    .headers_mut()
                    .insert("Cache-Control", HeaderValue::from_static("no-store"));
            }
            return reponse;
        };
        let mut reponse = Response::new(Full::new(Bytes::from(corps)));
        *reponse.status_mut() = statut;
        let entetes = reponse.headers_mut();
        entetes.insert("Content-Type", HeaderValue::from_static("text/html; charset=utf-8"));
        entetes.insert("Cache-Control", HeaderValue::from_static("no-store"));
        entetes.insert(
            "Content-Security-Policy",
            HeaderValue::from_static("default-src 'none'; style-src 'unsafe-inline'"),
        );
        entetes.insert("Referrer-Policy", HeaderValue::from_static("no-referrer"));
        entetes.insert("Connection", HeaderValue::from_static("close"));
        reponse
    }
}

/// Ce qui répond à une demande du navigateur.
pub type Gestionnaire = Arc<dyn Fn(Demande) -> BoxFuture<'static, Page> + Send + Sync>;

/// Le serveur de retour, tant qu'une connexion attend.
pub struct Retour {
    pub port: u16,
    ecoutes: Vec<AbortHandle>,
    connexions: Arc<Mutex<Vec<AbortHandle>>>,
}

impl Retour {
    /// Écoute sur 127.0.0.1, et sur ::1 au même port quand `aussi_ipv6` et que cette machine l'a (un navigateur
    /// peut essayer l'un avant l'autre pour « localhost »). Un port qu'un autre programme tient sur ::1 est laissé
    /// pour un autre : le code ne revient qu'ici.
    pub async fn ecouter(aussi_ipv6: bool, gestionnaire: Gestionnaire) -> Result<Retour, Probleme> {
        for _ in 0..8 {
            let premiere = TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, 0)))
                .await
                .map_err(Probleme::interne)?;
            let port = premiere.local_addr().map_err(Probleme::interne)?.port();
            let mut ecoutes = vec![premiere];
            if aussi_ipv6 {
                match TcpListener::bind(SocketAddr::from((Ipv6Addr::LOCALHOST, port))).await {
                    Ok(seconde) => ecoutes.push(seconde),
                    Err(erreur) if erreur.kind() == io::ErrorKind::AddrInUse => continue,
                    // Pas de ::1 sur cette machine : 127.0.0.1 seulement.
                    Err(_) => {}
                }
            }
            let connexions = Arc::new(Mutex::new(Vec::new()));
            let ecoutes = ecoutes
                .into_iter()
                .map(|ecoute| tokio::spawn(accepter(ecoute, gestionnaire.clone(), connexions.clone())).abort_handle())
                .collect();
            return Ok(Retour {
                port,
                ecoutes,
                connexions,
            });
        }
        Err(Probleme::new(Code::DistantPasDePortLibre))
    }

    /// Plus d'écoute. `doucement` : la page qui répond au navigateur part quand même (sa connexion se ferme avec).
    pub fn fermer(&self, doucement: bool) {
        for ecoute in &self.ecoutes {
            ecoute.abort();
        }
        if !doucement {
            for connexion in self.connexions.lock().unwrap_or_else(PoisonError::into_inner).drain(..) {
                connexion.abort();
            }
        }
    }
}

impl Drop for Retour {
    fn drop(&mut self) {
        for ecoute in &self.ecoutes {
            ecoute.abort();
        }
    }
}

async fn accepter(ecoute: TcpListener, gestionnaire: Gestionnaire, connexions: Arc<Mutex<Vec<AbortHandle>>>) {
    loop {
        let Ok((flux, _)) = ecoute.accept().await else {
            // Un refus passager du système : réessayé un peu plus tard.
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            continue;
        };
        let gestionnaire = gestionnaire.clone();
        let service = service_fn(move |requete: Request<Incoming>| {
            let gestionnaire = gestionnaire.clone();
            async move {
                let demande = demande(&requete);
                Ok::<_, Infallible>(gestionnaire(demande).await.reponse())
            }
        });
        let tache = tokio::spawn(async move {
            let _ = http1::Builder::new()
                .keep_alive(false)
                .serve_connection(TokioIo::new(flux), service)
                .await;
        });
        let mut tenues = connexions.lock().unwrap_or_else(PoisonError::into_inner);
        tenues.retain(|connexion| !connexion.is_finished());
        tenues.push(tache.abort_handle());
    }
}

fn demande(requete: &Request<Incoming>) -> Demande {
    let parametres = url::form_urlencoded::parse(requete.uri().query().unwrap_or_default().as_bytes())
        .map(|(nom, valeur)| (nom.into_owned(), valeur.into_owned()))
        .collect();
    Demande {
        get: requete.method() == hyper::Method::GET,
        chemin: requete.uri().path().to_string(),
        parametres,
        entetes: requete.headers().clone(),
    }
}
