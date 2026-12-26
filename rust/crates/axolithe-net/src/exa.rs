//! Chercher sur le web par Exa, sans clé ni compte (comme OpenCode, `plugin/websearch/exa.ts` et `mcp.ts`, licence
//! MIT) : un appel `tools/call` de l'outil `web_search_exa` au serveur MCP public d'Exa (`https://mcp.exa.ai/mcp`), sans
//! session, la réponse en JSON ou en flux d'événements (SSE). Exa rend chaque résultat en texte (`Title:`, `URL:`,
//! `Published:`, `Highlights:`), séparés par `---`.
//!
//! - Par le client du web de l'agent (`toile`), en IPv4 seulement : Exa refuse une recherche sans clé venue d'IPv6.
//! - 8 résultats, 25 s, 256 Kio au plus (OpenCode).
//! - Exa demande maintenant un objectif (`objective`) en plus de la requête : la requête le remplit. Si Exa refuse les
//!   arguments (le schéma de l'outil a changé), sa liste d'outils (`tools/list`) est lue une fois et l'appel refait avec
//!   les seuls arguments qu'elle connaît. Jamais d'autre nouvel essai.
//! - Chaque refus d'Exa est rendu tel quel, avec sa raison (`ErreurRecherche`) : jamais un résultat vide en silence.
//!   La limite gratuite (sans clé) est reconnue à la forme de la réponse, jamais à sa phrase (source du serveur MCP
//!   d'Exa 3.7.0) : un statut 429 (son limiteur par adresse), ou un résultat `isError` marqué
//!   `_meta["ai.exa/rateLimited"]` (l'API d'Exa qui refuse sa propre clé gratuite).
//! - Des arguments refusés arrivent, eux, en résultat `isError` « MCP error -32602 … » (écrit par le SDK MCP) : ce
//!   préfixe-là, du texte, relance aussi la relecture du schéma.
//! - Une clé d'Exa, facultative (Paramètres › Cloud) : envoyée dans l'en-tête `x-api-key`, celui que le serveur d'Exa
//!   recommande et lit en premier, jamais dans l'adresse (une adresse peut finir dans un message d'erreur, donc chez le
//!   modèle ou à l'écran). Sans clé, rien ne change.

use axolithe_core::{Annulation, Probleme};
use serde_json::{Map, Value, json};
use std::time::Duration;

use crate::toile::{Envoi, ErreurWeb, Toile};

/// Le serveur MCP public d'Exa.
pub const ADRESSE: &str = "https://mcp.exa.ai/mcp";
/// L'outil de recherche d'Exa.
pub const OUTIL: &str = "web_search_exa";
/// Les résultats demandés (OpenCode).
pub const RESULTATS: u64 = 8;
/// Le temps laissé à une recherche (OpenCode).
pub const DELAI: Duration = Duration::from_secs(25);
/// La plus grande réponse lue (OpenCode).
pub const MAX_OCTETS: usize = 256 * 1024;

/// Un résultat de recherche.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Resultat {
    pub adresse: String,
    pub titre: Option<String>,
    /// La date de publication telle qu'Exa la dit.
    pub publie: Option<String>,
    /// Les extraits de la page choisis par Exa.
    pub contenu: Option<String>,
}

/// Pourquoi une recherche n'a pas abouti. `pour_le_modele` est ce que le modèle lit (les textes d'OpenCode quand ils
/// existent) ; `code` ce que la page lit pour le dire en français.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ErreurRecherche {
    /// Trop de recherches (429) : la limite gratuite d'Exa.
    Limite,
    /// La limite gratuite d'Exa, dite par Exa dans un résultat marqué `ai.exa/rateLimited` : son message entier.
    LimiteGratuite(String),
    /// Exa refuse l'accès (401, 403) : connexion refusée, gratuité retirée.
    Refus(u16),
    /// Un autre statut.
    Statut(u16),
    /// Exa a répondu une erreur avec son message (un quota épuisé, une requête refusée).
    Service(String),
    /// La réponse n'a pas la forme attendue : le service a changé.
    Change(String),
    Delai,
    TropGros,
    Reseau(String),
    Arrete,
}

impl ErreurRecherche {
    pub fn pour_le_modele(&self) -> String {
        match self {
            ErreurRecherche::Limite => "Web search rate limited (HTTP 429)".into(),
            ErreurRecherche::LimiteGratuite(message) => format!("Web search rate limited: {message}"),
            ErreurRecherche::Refus(401) => "Web search authentication failed (HTTP 401)".into(),
            ErreurRecherche::Refus(code) | ErreurRecherche::Statut(code) => {
                format!("Web search request failed (HTTP {code})")
            }
            ErreurRecherche::Service(message) => format!("Web search failed: {message}"),
            ErreurRecherche::Change(detail) => {
                format!("Web search failed: the search service answered in an unexpected form ({detail})")
            }
            ErreurRecherche::Delai => format!("{OUTIL} request timed out"),
            ErreurRecherche::TropGros => format!("{OUTIL} response exceeded {MAX_OCTETS} bytes"),
            ErreurRecherche::Reseau(detail) => format!("Unable to search the web: {detail}"),
            ErreurRecherche::Arrete => "The user stopped this request.".into(),
        }
    }

    /// Le mot que la page lit.
    pub fn code(&self) -> &'static str {
        match self {
            ErreurRecherche::Limite | ErreurRecherche::LimiteGratuite(_) => "limite",
            ErreurRecherche::Refus(_) => "refus",
            ErreurRecherche::Statut(_) => "statut",
            ErreurRecherche::Service(_) => "service",
            ErreurRecherche::Change(_) => "change",
            ErreurRecherche::Delai => "delai",
            ErreurRecherche::TropGros => "trop-gros",
            ErreurRecherche::Reseau(_) => "reseau",
            ErreurRecherche::Arrete => "arrete",
        }
    }
}

fn depuis_le_web(erreur: ErreurWeb) -> ErreurRecherche {
    match erreur {
        ErreurWeb::Statut(429) => ErreurRecherche::Limite,
        ErreurWeb::Statut(code @ (401 | 403)) | ErreurWeb::Defi(code) => ErreurRecherche::Refus(code),
        ErreurWeb::Statut(code) => ErreurRecherche::Statut(code),
        ErreurWeb::Delai(_) => ErreurRecherche::Delai,
        ErreurWeb::TropGros(_) => ErreurRecherche::TropGros,
        ErreurWeb::Arrete => ErreurRecherche::Arrete,
        autre @ (ErreurWeb::AdresseInvalide(_)
        | ErreurWeb::Refus(_)
        | ErreurWeb::TropDeRedirections
        | ErreurWeb::Reseau(_)) => ErreurRecherche::Reseau(autre.pour_le_modele()),
    }
}

/// La réponse à un appel JSON-RPC, dans un corps en JSON ou en flux d'événements : le message qui a un `id` et pas de
/// `method` (un serveur peut envoyer d'autres messages avant). `Err` : son erreur (code, message).
pub fn reponse(corps: &str) -> Option<Result<Value, (i64, String)>> {
    let lire = |texte: &str| -> Option<Result<Value, (i64, String)>> {
        let message: Value = serde_json::from_str(texte.trim()).ok()?;
        if message.get("id").is_none() || message.get("method").is_some() {
            return None;
        }
        if let Some(erreur) = message.get("error") {
            let code = erreur.get("code").and_then(Value::as_i64).unwrap_or(0);
            let texte = erreur
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("MCP request failed");
            return Some(Err((code, texte.to_string())));
        }
        message.get("result").cloned().map(Ok)
    };
    lire(corps).or_else(|| {
        corps
            .lines()
            .filter_map(|ligne| ligne.strip_prefix("data:"))
            .find_map(lire)
    })
}

/// Les résultats dans le texte d'Exa (OpenCode, `parseResults`).
pub fn resultats(texte: &str) -> Vec<Resultat> {
    texte
        .split("\n\n---\n\n")
        .filter_map(|bloc| {
            let champ = |nom: &str| {
                bloc.lines()
                    .find_map(|ligne| ligne.strip_prefix(nom))
                    .map(str::trim)
                    .filter(|valeur| !valeur.is_empty() && *valeur != "N/A")
                    .map(str::to_string)
            };
            let adresse = champ("URL:")?;
            let contenu = ["\nHighlights:", "\nText:"]
                .iter()
                .find_map(|marque| bloc.find(marque).map(|debut| &bloc[debut + marque.len()..]))
                .map(str::trim)
                .filter(|contenu| !contenu.is_empty())
                .map(str::to_string);
            Some(Resultat {
                adresse,
                titre: champ("Title:"),
                publie: champ("Published:"),
                contenu,
            })
        })
        .collect()
}

/// Exa a refusé les arguments : l'erreur JSON-RPC -32602, ou le résultat `isError` que le SDK MCP écrit pour elle
/// (« MCP error -32602: … »).
fn arguments_refuses(repondu: &Result<Value, (i64, String)>) -> bool {
    match repondu {
        Err((code, _)) => *code == -32602,
        Ok(resultat) => {
            resultat["isError"] == true
                && resultat["content"]
                    .as_array()
                    .and_then(|parties| parties.first())
                    .and_then(|partie| partie["text"].as_str())
                    .is_some_and(|texte| texte.starts_with("MCP error -32602"))
        }
    }
}

/// Le client d'Exa.
#[derive(Clone)]
pub struct Exa {
    toile: Toile,
    adresse: String,
    cle: Option<String>,
}

impl Exa {
    /// Exa sans clé, par le client du web en IPv4.
    pub fn new() -> Result<Exa, Probleme> {
        Ok(Exa {
            toile: Toile::ipv4()?,
            adresse: ADRESSE.into(),
            cle: None,
        })
    }

    /// Pour les essais : un faux Exa sur le faux Internet.
    pub fn pour_essais(toile: Toile, adresse: &str) -> Exa {
        Exa {
            toile,
            adresse: adresse.into(),
            cle: None,
        }
    }

    /// Avec la clé d'Exa de l'utilisateur, envoyée dans l'en-tête `x-api-key` ; vide : sans clé.
    pub fn avec_cle(mut self, cle: Option<String>) -> Exa {
        self.cle = cle.map(|cle| cle.trim().to_string()).filter(|cle| !cle.is_empty());
        self
    }

    /// La recherche part avec une clé.
    pub fn a_une_cle(&self) -> bool {
        self.cle.is_some()
    }

    /// Un appel JSON-RPC ; son résultat, ou son erreur (`Err(Ok(..))` : l'erreur JSON-RPC, code et message).
    async fn appeler(
        &self,
        methode: &str,
        params: Value,
        annulation: &Annulation,
    ) -> Result<Result<Value, (i64, String)>, ErreurRecherche> {
        let corps = json!({"jsonrpc": "2.0", "id": 1, "method": methode, "params": params}).to_string();
        let entetes: Vec<(&str, &str)> = self.cle.iter().map(|cle| ("x-api-key", cle.as_str())).collect();
        let recue = self
            .toile
            .envoyer(
                &Envoi {
                    adresse: &self.adresse,
                    accept: "application/json, text/event-stream",
                    content_type: "application/json",
                    entetes: &entetes,
                    corps: corps.as_bytes(),
                    delai: DELAI,
                    max_octets: MAX_OCTETS,
                },
                annulation,
            )
            .await
            .map_err(depuis_le_web)?;
        let texte = String::from_utf8_lossy(&recue.corps);
        reponse(&texte).ok_or_else(|| ErreurRecherche::Change("no JSON-RPC response".into()))
    }

    /// Les arguments que l'outil connaît, d'après sa liste (`tools/list`) ; rien s'il n'y est pas.
    async fn arguments_connus(
        &self,
        requete: &str,
        annulation: &Annulation,
    ) -> Result<Map<String, Value>, ErreurRecherche> {
        let liste = match self.appeler("tools/list", json!({}), annulation).await? {
            Ok(liste) => liste,
            Err((_, message)) => return Err(ErreurRecherche::Service(message)),
        };
        let outil = liste["tools"]
            .as_array()
            .and_then(|outils| outils.iter().find(|outil| outil["name"] == OUTIL))
            .ok_or_else(|| ErreurRecherche::Change(format!("tool {OUTIL} not found")))?;
        let proprietes = outil["inputSchema"]["properties"]
            .as_object()
            .ok_or_else(|| ErreurRecherche::Change(format!("tool {OUTIL} has no parameters")))?;
        let mut arguments = Map::new();
        for (nom, valeur) in [
            ("query", json!(requete)),
            ("numResults", json!(RESULTATS)),
            ("objective", json!(requete)),
        ] {
            if proprietes.contains_key(nom) {
                arguments.insert(nom.into(), valeur);
            }
        }
        if !arguments.contains_key("query") {
            return Err(ErreurRecherche::Change(format!("tool {OUTIL} has no query")));
        }
        Ok(arguments)
    }

    /// Cherche `requete` ; les résultats, peut-être aucun.
    pub async fn chercher(&self, requete: &str, annulation: &Annulation) -> Result<Vec<Resultat>, ErreurRecherche> {
        let arguments = json!({"query": requete, "numResults": RESULTATS, "objective": requete});
        let mut repondu = self
            .appeler("tools/call", json!({"name": OUTIL, "arguments": arguments}), annulation)
            .await?;
        // Les arguments refusés (-32602, en erreur JSON-RPC ou en résultat `isError`) : le schéma a changé ; une fois,
        // avec ceux que la liste connaît.
        if arguments_refuses(&repondu) {
            let arguments = self.arguments_connus(requete, annulation).await?;
            repondu = self
                .appeler("tools/call", json!({"name": OUTIL, "arguments": arguments}), annulation)
                .await?;
        }
        let resultat = repondu.map_err(|(_, message)| ErreurRecherche::Service(message))?;
        let textes: Vec<&str> = resultat["content"]
            .as_array()
            .ok_or_else(|| ErreurRecherche::Change("no content".into()))?
            .iter()
            .filter_map(|partie| partie["text"].as_str())
            .collect();
        // Une erreur de l'outil vient avec un statut 200 et `isError` (un quota sans clé épuisé, par exemple).
        if resultat["isError"] == true {
            let message = textes.join("\n");
            let message = if message.trim().is_empty() {
                format!("{OUTIL} returned an error")
            } else {
                message
            };
            // La limite gratuite : le marqueur d'Exa, pas sa phrase.
            if resultat["_meta"]["ai.exa/rateLimited"] == true {
                return Err(ErreurRecherche::LimiteGratuite(message));
            }
            return Err(ErreurRecherche::Service(message));
        }
        Ok(textes.iter().flat_map(|texte| resultats(texte)).collect())
    }
}

#[cfg(test)]
mod essais;
