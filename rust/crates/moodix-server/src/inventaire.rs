//! L'inventaire des routes de l'ancien serveur qui ne sont pas encore portées, et ce que le serveur répond à ce
//! qu'aucune route ne prend : un fichier de la page, une route connue pas encore portée (501), ou ce que
//! l'ancien serveur répondait (404 « Page introuvable. », 405, 404 « Route introuvable. »).

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{HeaderValue, Method, header};
use axum::response::{IntoResponse, Response};
use moodix_core::{Code, Probleme};

use crate::corps;
use crate::etat::Etat;
use crate::reponse::Erreur;
use crate::routes;

/// À qui revient une route, et donc dans quel fichier de `routes/` et quelle partie elle sera portée.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Domaine {
    /// Les fiches : conversations, prises, références, bobines, corbeille (`moodix-store`).
    Donnees,
    /// La machine : cartes, mémoire, fichiers et dossiers du système (`moodix-machine`).
    Machine,
    /// Les modèles : bibliothèque, versions, téléchargements, llama.cpp (`moodix-models`).
    Modeles,
    /// Les moteurs : chat local, dictée, voix, réglages des moteurs (`moodix-engines`).
    Moteurs,
    /// La création : propositions, Studio, cloud (`moodix-create`).
    Creation,
    /// L'agent : chat, modèles distants, demandes au modèle (`moodix-agent`).
    Agent,
    /// Les médias : vignettes, films, ondes, exports, archives (`moodix-media`).
    Medias,
    /// L'installation et les mises à jour (`moodix-setup`).
    Installation,
    /// Le serveur lui-même : démarrage, état, arrêt, fenêtre (`moodix-server`, puis `moodix-app`).
    Serveur,
}

/// Une route connue : sa méthode (`GET` prend aussi `HEAD`), son chemin (`{nom}` : un segment), son domaine et
/// l'étape du plan qui la porte.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RouteConnue {
    pub methode: Methode,
    pub chemin: &'static str,
    pub domaine: Domaine,
    pub etape: u8,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Methode {
    Get,
    Post,
}

impl Methode {
    fn prend(self, methode: &Method) -> bool {
        match self {
            Methode::Get => methode == Method::GET || methode == Method::HEAD,
            Methode::Post => methode == Method::POST,
        }
    }

    pub fn nom(self) -> &'static str {
        match self {
            Methode::Get => "GET",
            Methode::Post => "POST",
        }
    }
}

/// Raccourcis pour écrire les listes des domaines.
pub const fn get(chemin: &'static str, domaine: Domaine, etape: u8) -> RouteConnue {
    RouteConnue {
        methode: Methode::Get,
        chemin,
        domaine,
        etape,
    }
}
pub const fn post(chemin: &'static str, domaine: Domaine, etape: u8) -> RouteConnue {
    RouteConnue {
        methode: Methode::Post,
        chemin,
        domaine,
        etape,
    }
}

/// Combien de segments écrits en toutes lettres `modele` a en commun avec `chemin`, s'il le prend ; le modèle le
/// plus précis l'emporte (`/api/montages/autoexport` avant `/api/montages/{projet}`).
fn precision(modele: &str, chemin: &str) -> Option<usize> {
    let attendus: Vec<&str> = modele.split('/').collect();
    let donnes: Vec<&str> = chemin.split('/').collect();
    if attendus.len() != donnes.len() {
        return None;
    }
    let mut ecrits = 0;
    for (attendu, donne) in attendus.iter().zip(&donnes) {
        if attendu.starts_with('{') && attendu.ends_with('}') {
            if donne.is_empty() {
                return None;
            }
        } else if attendu == donne {
            ecrits += 1;
        } else {
            return None;
        }
    }
    Some(ecrits)
}

/// La route connue et pas encore portée qui prend cette demande, s'il y en a une.
pub fn non_portee(methode: &Method, chemin: &str) -> Option<RouteConnue> {
    routes::non_portees()
        .filter(|route| route.methode.prend(methode))
        .filter_map(|route| precision(route.chemin, chemin).map(|ecrits| (ecrits, route)))
        .max_by_key(|(ecrits, _)| *ecrits)
        .map(|(_, route)| route)
}

/// La réponse d'une route connue pas encore portée (501), aussi pour une route portée dont le chemin en prend une
/// plus précise (`GET /api/montages/autoexport` sous `GET /api/montages/{projet}`).
pub fn reponse_non_portee(route: RouteConnue) -> Response {
    let probleme = Probleme::new(Code::RouteNonPortee)
        .avec("route", format!("{} {}", route.methode.nom(), route.chemin))
        .avec("etape", route.etape);
    Erreur(probleme).into_response()
}

/// Ce qu'aucune route ne prend.
pub async fn ailleurs(State(etat): State<Etat>, requete: Request) -> Response {
    let (parties, corps) = requete.into_parts();
    let chemin = parties.uri.path();
    if parties.method == Method::GET
        && let Some(fichier) = etat.page.fichier(chemin)
    {
        let mut reponse = Response::new(Body::from(fichier.contenu.clone()));
        reponse
            .headers_mut()
            .insert(header::CONTENT_TYPE, HeaderValue::from_static(fichier.type_mime));
        return reponse;
    }
    if let Some(route) = non_portee(&parties.method, chemin) {
        return reponse_non_portee(route);
    }
    if !chemin.starts_with("/api/") {
        return Erreur(Probleme::new(Code::PageIntrouvable)).into_response();
    }
    if parties.method != Method::POST {
        return Erreur(Probleme::new(Code::MethodeNonPriseEnCharge)).into_response();
    }
    // Comme avant : le corps est lu (et refusé s'il n'est pas un objet JSON) avant de dire la route inconnue.
    match corps::objet(&parties.headers, corps, corps::LIMITE).await {
        Ok(_) => Erreur(Probleme::new(Code::RouteIntrouvable)).into_response(),
        Err(probleme) => Erreur(probleme).into_response(),
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn le_modele_le_plus_precis_l_emporte() {
        let autoexport = non_portee(&Method::GET, "/api/montages/autoexport").unwrap();
        assert_eq!(autoexport.domaine, Domaine::Medias);
        // Les bobines d'un projet sont portées : seule la route plus précise reste à porter.
        assert!(non_portee(&Method::GET, "/api/montages/inbox").is_none());
        assert!(non_portee(&Method::GET, "/api/montages").is_none());
        assert!(non_portee(&Method::GET, "/api/gallery//x").is_none());
    }

    #[test]
    fn get_prend_head_et_pas_post() {
        assert!(non_portee(&Method::HEAD, "/media/films/a/b/0").is_some());
        assert!(non_portee(&Method::POST, "/media/films/a/b/0").is_none());
    }

    #[test]
    fn chaque_route_est_unique() {
        let toutes: Vec<RouteConnue> = routes::non_portees().collect();
        for (rang, route) in toutes.iter().enumerate() {
            assert!(
                !toutes[rang + 1..]
                    .iter()
                    .any(|autre| autre.methode == route.methode && autre.chemin == route.chemin),
                "{} {} en double",
                route.methode.nom(),
                route.chemin
            );
        }
    }
}
