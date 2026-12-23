//! Claude comme modèle du chat, avec la clé d'API de la Claude Console de l'utilisateur (`lib/claude.mjs`) :
//! Anthropic ne laisse aucune application se connecter avec un compte Claude.ai ni utiliser un abonnement Pro ou
//! Max, « associer son compte » est donc coller une clé.
//!
//! L'ancien serveur passait par la bibliothèque officielle (`@anthropic-ai/sdk` 1.4.0, installée à la demande) ; ici,
//! les mêmes appels HTTP à l'API Messages (`POST /v1/messages`, son flux d'événements) et à l'API Models : mêmes
//! corps, mêmes en-têtes utiles (`Authorization`, `anthropic-version`, `anthropic-beta`), mêmes réessais, sauf
//! qu'une demande qui a pu être comptée n'est jamais renvoyée. La réponse est faite « chat completions », ce que le
//! reste de Moodix lit. La réflexion est adaptative, sa profondeur la force choisie ; aucun bloc de réflexion d'un
//! tour passé n'est renvoyé (Moodix refait le début d'une conversation à chaque tour : il serait refusé).

use std::time::Duration;

use futures_util::stream;
use moodix_core::{Annulation, Code, Probleme};
use serde_json::{Map, Value, json};

use super::compatible::BREF;
use super::flux::{self, Flux, Morceau};
use super::js::{chaine, court, lire_json, plusieurs_appels, sans_blancs, texte_du_contenu, vrai, vrai_de};
use super::reseau::{self, LecteurSse, Lu, TRENTE_SECONDES};
use super::{Echec, ModeleOffert, Reponse};

/// L'hôte que les erreurs du réseau nomment.
pub const HOTE: &str = "api.anthropic.com";
/// La version de l'API que la bibliothèque officielle demandait.
pub const VERSION_API: &str = "2026-10-21";
/// Les modèles du jour, dans l'ordre où ils sont proposés quand l'API Models ne peut pas répondre.
pub const MODELES: [(&str, &str); 4] = [
    ("claude-opus-5-5", "Claude Opus 5.5"),
    ("claude-sonnet-5-5", "Claude Sonnet 5.5"),
    ("claude-haiku-5-5", "Claude Haiku 5.5"),
    ("claude-fable-5-2", "Claude Fable 5.2"),
];
pub const PAR_DEFAUT: &str = "claude-opus-5-5";
pub const EFFORTS: [&str; 5] = ["low", "medium", "high", "xhigh", "max"];
/// Un modèle qui décline une demande par ses filtres de sécurité est remplacé par celui qu'Anthropic conseille pour
/// ce cas (repli côté serveur) : un faux positif n'est pas une impasse.
const AVEC_REPLI: [&str; 3] = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-2"];
const BETA_REPLI: &str = "server-side-fallback-2026-07-01";
/// Les réessais après une surcharge ou une limite, comme la bibliothèque (2).
pub const REESSAIS: u32 = 2;
/// Un délai demandé plus long n'est pas attendu : la limite est dite tout de suite.
const ATTENTE_MAX: Duration = Duration::from_secs(60);

/// Une image d'un message (une adresse `data:` PNG ou JPEG) comme l'API Messages la prend.
fn bloc_d_image(adresse: Option<&Value>) -> Option<Value> {
    let adresse = adresse?.as_str()?;
    let reste = adresse.strip_prefix("data:")?;
    let (genre, donnees) = reste.split_once(";base64,")?;
    let bon_genre = matches!(genre, "image/png" | "image/jpeg");
    // `(.+)$` : au moins un caractère, aucun saut de ligne.
    let bonnes_donnees = !donnees.is_empty() && !donnees.contains(['\n', '\r', '\u{2028}', '\u{2029}']);
    (bon_genre && bonnes_donnees)
        .then(|| json!({ "type": "image", "source": { "type": "base64", "media_type": genre, "data": donnees } }))
}

/// La conversation du chat (« chat completions », comme `chatPayload` la fait) comme l'API Messages la prend : le
/// premier message système à part, l'appel d'un outil en bloc `tool_use` de son tour, son résultat en
/// `tool_result` du tour suivant de l'utilisateur ; les tours d'un même interlocuteur joints.
pub fn messages_claude(messages: &[Value]) -> (String, Vec<Value>) {
    let mut liste = messages.to_vec();
    let systeme = if liste.first().and_then(|premier| premier.get("role")) == Some(&json!("system")) {
        texte_du_contenu(liste.remove(0).get("content"))
    } else {
        String::new()
    };
    let mut tours: Vec<(String, Vec<Value>)> = Vec::new();
    let mut ajouter = |role: &str, blocs: Vec<Value>| {
        if blocs.is_empty() {
            return;
        }
        match tours.last_mut() {
            Some((sien, contenu)) if sien == role => contenu.extend(blocs),
            Some(_) | None => tours.push((role.to_string(), blocs)),
        }
    };
    for message in &liste {
        match message.get("role").and_then(Value::as_str) {
            Some("user" | "system") => {
                let parties: Vec<Value> = match message.get("content") {
                    Some(Value::String(texte)) => vec![json!({ "type": "text", "text": texte })],
                    Some(Value::Array(parties)) => parties
                        .iter()
                        .filter_map(|partie| {
                            if partie.get("type").and_then(Value::as_str) == Some("image_url") {
                                bloc_d_image(partie.pointer("/image_url/url"))
                            } else {
                                let mut bloc = Map::new();
                                bloc.insert("type".into(), json!("text"));
                                if let Some(texte) = partie.get("text") {
                                    bloc.insert("text".into(), texte.clone());
                                }
                                Some(Value::Object(bloc))
                            }
                        })
                        .collect(),
                    Some(_) | None => Vec::new(),
                };
                let gardees = parties
                    .into_iter()
                    .filter(|partie| {
                        partie.get("type") != Some(&json!("text"))
                            || partie
                                .get("text")
                                .and_then(Value::as_str)
                                .is_some_and(|texte| !sans_blancs(texte).is_empty())
                    })
                    .collect();
                ajouter("user", gardees);
            }
            Some("assistant") => {
                let dit = sans_blancs(&texte_du_contenu(message.get("content"))).to_string();
                let mut blocs = if dit.is_empty() {
                    Vec::new()
                } else {
                    vec![json!({ "type": "text", "text": dit })]
                };
                for appel in message
                    .get("tool_calls")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                {
                    let fonction = appel.get("function");
                    let arguments = fonction
                        .and_then(|fonction| fonction.get("arguments"))
                        .filter(|arguments| vrai(arguments))
                        .map(chaine)
                        .unwrap_or_else(|| "{}".into());
                    // Des arguments qui ne se lisaient pas ont reçu une erreur : l'appel reste, vide.
                    // L'API ne prend qu'un objet : encodés deux fois par un autre modèle, ils sont relus.
                    let entree = match lire_json(&arguments) {
                        Some(Value::String(encodes)) => lire_json(&encodes),
                        lue => lue,
                    }
                    .filter(Value::is_object)
                    .unwrap_or_else(|| json!({}));
                    let mut bloc = Map::new();
                    bloc.insert("type".into(), json!("tool_use"));
                    if let Some(id) = appel.get("id") {
                        bloc.insert("id".into(), id.clone());
                    }
                    if let Some(nom) = fonction.and_then(|fonction| fonction.get("name")) {
                        bloc.insert("name".into(), nom.clone());
                    }
                    bloc.insert("input".into(), entree);
                    blocs.push(Value::Object(bloc));
                }
                ajouter("assistant", blocs);
            }
            Some("tool") => {
                let contenu = texte_du_contenu(message.get("content"));
                let contenu = if contenu.is_empty() {
                    "(vide)".to_string()
                } else {
                    contenu
                };
                // Un résultat qui dit un échec (une création ratée, un appel refusé) : dit à Claude comme tel.
                let echoue = lire_json(&contenu).is_some_and(|lu| lu.get("status") == Some(&json!("error")));
                let mut bloc = Map::new();
                bloc.insert("type".into(), json!("tool_result"));
                if let Some(id) = message.get("tool_call_id") {
                    bloc.insert("tool_use_id".into(), id.clone());
                }
                bloc.insert("content".into(), json!(contenu));
                if echoue {
                    bloc.insert("is_error".into(), json!(true));
                }
                ajouter("user", vec![Value::Object(bloc)]);
            }
            Some(_) | None => {}
        }
    }
    // Une conversation commence par l'utilisateur, et une réponse se demande après un tour de l'utilisateur.
    if tours.first().is_none_or(|(role, _)| role != "user") {
        tours.insert(
            0,
            (
                "user".into(),
                vec![json!({ "type": "text", "text": "(début de la conversation)" })],
            ),
        );
    }
    let messages = tours
        .into_iter()
        .map(|(role, contenu)| json!({ "role": role, "content": contenu }))
        .collect();
    (systeme, messages)
}

/// Le modèle, la force choisie, et la plus faible force que son modèle prend (un tour rapide).
#[derive(Debug, Clone, Default)]
pub struct Reglage {
    pub modele: String,
    pub effort: String,
    pub rapide: String,
}

/// La demande pour Claude : réflexion adaptative avec son résumé, la force choisie (la plus faible quand le chat ne
/// demande pas de réflexion : une décision rapide), un appel d'outil à la fois sauf pour l'agent, la consigne en
/// cache, le repli d'Anthropic sur un refus. Pas de température : ces modèles la refusent. `breve` : quelques mots
/// demandés à côté de la conversation ; rien d'écrit dans le cache pour une demande faite une fois. Rend aussi les
/// `betas`, qui vont dans un en-tête.
pub fn requete_claude(corps: &Value, reglage: &Reglage, breve: bool) -> (Value, Option<Vec<&'static str>>) {
    let messages = corps
        .get("messages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let (systeme, messages) = messages_claude(&messages);
    let rapide = breve || corps.pointer("/chat_template_kwargs/enable_thinking") == Some(&Value::Bool(false));
    let en_flux = vrai_de(corps, "stream");
    let outils: Vec<Value> = corps
        .get("tools")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|outil| {
            let fonction = outil.get("function");
            let mut bloc = Map::new();
            if let Some(nom) = fonction.and_then(|fonction| fonction.get("name")) {
                bloc.insert("name".into(), nom.clone());
            }
            let present = |cle: &str| {
                fonction
                    .and_then(|fonction| fonction.get(cle))
                    .filter(|valeur| !valeur.is_null())
            };
            bloc.insert(
                "description".into(),
                present("description").cloned().unwrap_or(json!("")),
            );
            bloc.insert(
                "input_schema".into(),
                present("parameters")
                    .cloned()
                    .unwrap_or_else(|| json!({ "type": "object", "properties": {} })),
            );
            // Les arguments arrivent au fil de leur écriture ; lib/tool-runtime.mjs les vérifie avant que rien ne parte.
            if en_flux {
                bloc.insert("eager_input_streaming".into(), json!(true));
            }
            Value::Object(bloc)
        })
        .collect();
    let mut requete = Map::new();
    requete.insert("model".into(), json!(reglage.modele));
    // De la place pour la réflexion comme pour la réponse : elle compte dans max_tokens.
    let longueur = if breve {
        BREF
    } else if en_flux {
        64_000
    } else {
        16_000
    };
    requete.insert("max_tokens".into(), json!(longueur));
    if !systeme.is_empty() {
        requete.insert("system".into(), json!(systeme));
    }
    requete.insert("messages".into(), Value::Array(messages));
    requete.insert(
        "thinking".into(),
        json!({ "type": "adaptive", "display": "summarized" }),
    );
    let force = if rapide {
        if reglage.rapide.is_empty() {
            "low"
        } else {
            reglage.rapide.as_str()
        }
    } else if EFFORTS.contains(&reglage.effort.as_str()) {
        reglage.effort.as_str()
    } else {
        "medium"
    };
    requete.insert("output_config".into(), json!({ "effort": force }));
    if !outils.is_empty() {
        requete.insert("tools".into(), Value::Array(outils));
        let choix = if plusieurs_appels(corps) {
            json!({ "type": "auto" })
        } else {
            json!({ "type": "auto", "disable_parallel_tool_use": true })
        };
        requete.insert("tool_choice".into(), choix);
    }
    if !breve {
        requete.insert("cache_control".into(), json!({ "type": "ephemeral" }));
    }
    let betas = AVEC_REPLI.contains(&reglage.modele.as_str()).then(|| {
        requete.insert("fallbacks".into(), json!("default"));
        vec![BETA_REPLI]
    });
    (Value::Object(requete), betas)
}

/// L'accès à Claude : où est son API, combien de réessais.
#[derive(Debug, Clone)]
pub struct AccesClaude {
    pub adresse: String,
    pub reessais: u32,
}

/// Ce que l'API a répondu d'un refus : son statut et son corps.
struct Refus {
    statut: u16,
    corps: Option<Value>,
    texte: String,
}

impl Refus {
    /// `error.error.error.message`, sinon le message que la bibliothèque faisait (`APIError.makeMessage`).
    fn dit(&self) -> String {
        let message = self
            .corps
            .as_ref()
            .and_then(|corps| corps.pointer("/error/message"))
            .filter(|message| !message.is_null());
        if let Some(message) = message {
            return court(&chaine(message));
        }
        court(&message_de_la_bibliotheque(
            Some(self.statut),
            self.corps.as_ref(),
            &self.texte,
        ))
    }

    fn genre(&self) -> Option<&str> {
        self.corps
            .as_ref()
            .and_then(|corps| corps.pointer("/error/type"))
            .and_then(Value::as_str)
    }
}

/// `APIError.makeMessage(status, error, message)`.
fn message_de_la_bibliotheque(statut: Option<u16>, erreur: Option<&Value>, message: &str) -> String {
    let dit = match erreur {
        Some(erreur) => match erreur.get("message").filter(|message| vrai(message)) {
            Some(Value::String(message)) => message.clone(),
            Some(message) => message.to_string(),
            None => erreur.to_string(),
        },
        None => message.to_string(),
    };
    match (statut, dit.is_empty()) {
        (Some(statut), false) => format!("{statut} {dit}"),
        (Some(statut), true) => format!("{statut} status code (no body)"),
        (None, false) => dit,
        (None, true) => "(no status code or body)".into(),
    }
}

fn entre(dit: &str) -> String {
    if dit.is_empty() {
        String::new()
    } else {
        format!(" ({dit})")
    }
}

fn credit() -> Echec {
    Echec::dit(Probleme::new(Code::ClaudeCreditEpuise))
}

/// Un refus de l'API, dit à l'utilisateur (toujours un 502 pour la page, jamais son 401).
fn explique(refus: &Refus, modele: &str) -> Echec {
    let dit = refus.dit();
    if refus.statut == 402 || refus.genre() == Some("billing_error") {
        return credit();
    }
    let probleme = |code: Code| {
        Probleme::new(code)
            .avec("modele", modele)
            .avec("statut", refus.statut)
            .avec("detail", entre(&dit))
    };
    match refus.statut {
        // La clé elle-même est refusée, quoi qu'on demande : la barre du chat grise son modèle.
        401 => Echec::perdu(probleme(Code::ClaudeCleRefusee)),
        403 => Echec::perdu(probleme(Code::ClaudeAccesRefuse)),
        404 => Echec::dit(probleme(Code::ClaudeModeleInconnu)),
        429 => Echec::dit(probleme(Code::ClaudeLimiteAtteinte)),
        400 if dit.to_lowercase().contains("credit balance") => credit(),
        400 => Echec::dit(probleme(Code::ClaudeRefuse)),
        500.. => Echec::dit(probleme(Code::ClaudeSurcharge)),
        _ => Echec::dit(probleme(Code::ClaudeErreur)),
    }
}

/// Une erreur du flux (`event: error`), comme la bibliothèque la levait : un refus sans statut.
fn erreur_du_flux(donnees: &str) -> Echec {
    let corps = lire_json(donnees).unwrap_or_else(|| json!(donnees));
    if corps.pointer("/error/type").and_then(Value::as_str) == Some("billing_error") {
        return credit();
    }
    let dit = match corps.pointer("/error/message").filter(|message| !message.is_null()) {
        Some(message) => court(&chaine(message)),
        None => court(&message_de_la_bibliotheque(None, Some(&corps), "")),
    };
    Echec::dit(Probleme::new(Code::ClaudeErreur).avec("detail", entre(&dit)))
}

/// Si la bibliothèque aurait réessayé cette réponse : une limite, une surcharge, un délai passé, un verrou ; ce que
/// le serveur dit (`x-should-retry`) passe avant. Aucune de ces réponses n'a produit de texte : rien n'a été compté.
fn a_reessayer(reponse: &reqwest::Response) -> bool {
    match reponse
        .headers()
        .get("x-should-retry")
        .and_then(|valeur| valeur.to_str().ok())
    {
        Some("true") => return true,
        Some("false") => return false,
        Some(_) | None => {}
    }
    matches!(reponse.status().as_u16(), 408 | 409 | 429 | 500..)
}

/// Combien attendre avant de réessayer : ce que le serveur demande (`retry-after-ms`, `retry-after`), sinon 0,5 s
/// doublé à chaque fois (8 s au plus), un peu moins au hasard. Rien : le délai demandé est trop long.
fn attente(entetes: &reqwest::header::HeaderMap, deja: u32) -> Option<Duration> {
    let lu = |nom: &str| entetes.get(nom).and_then(|valeur| valeur.to_str().ok());
    let demande = lu("retry-after-ms")
        .and_then(|ms| ms.trim().parse::<f64>().ok())
        .or_else(|| {
            let apres = lu("retry-after")?;
            match apres.trim().parse::<f64>() {
                Ok(secondes) => Some(secondes * 1000.0),
                Err(_) => {
                    let date =
                        time::OffsetDateTime::parse(apres, &time::format_description::well_known::Rfc2822).ok()?;
                    Some((date - time::OffsetDateTime::now_utc()).whole_milliseconds() as f64)
                }
            }
        })
        .filter(|ms| *ms > 0.0 && *ms <= f64::from(i32::MAX));
    match demande {
        Some(ms) if ms > ATTENTE_MAX.as_millis() as f64 => None,
        Some(ms) => Some(Duration::from_millis(ms as u64)),
        None => {
            let secondes = (0.5 * 2f64.powi(deja as i32)).min(8.0);
            let hasard = 1.0 - rand::random::<f64>() * 0.25;
            Some(Duration::from_secs_f64(secondes * hasard))
        }
    }
}

impl AccesClaude {
    fn requete(
        &self,
        client: &reqwest::Client,
        methode: reqwest::Method,
        chemin: &str,
        cle: &str,
    ) -> reqwest::RequestBuilder {
        client
            .request(methode, format!("{}{chemin}", self.adresse))
            .header("Accept", "application/json")
            .header("anthropic-version", VERSION_API)
            .bearer_auth(cle)
    }

    /// Envoie la demande ; réessaie comme la bibliothèque tant que la réponse dit que rien n'a été fait, ou que la
    /// connexion n'a pas pu s'ouvrir (la demande n'est jamais partie). Rend la réponse acceptée ou le refus.
    async fn envoyer(
        &self,
        faire: impl Fn() -> reqwest::RequestBuilder,
        annulation: &Annulation,
    ) -> Result<Result<reqwest::Response, Refus>, Echec> {
        let mut deja = 0;
        loop {
            let reponse = tokio::select! {
                biased;
                () = annulation.annulee() => return Err(Echec::Arrete),
                envoyee = faire().send() => envoyee,
            };
            let reponse = match reponse {
                Ok(reponse) => reponse,
                Err(erreur) => {
                    if erreur.is_connect() && deja < self.reessais {
                        let pause = attente(&reqwest::header::HeaderMap::new(), deja).unwrap_or_default();
                        dormir(pause, annulation).await?;
                        deja += 1;
                        continue;
                    }
                    return Err(Echec::dit(reseau::echec_reseau(erreur, HOTE)));
                }
            };
            if reponse.status().is_success() {
                return Ok(Ok(reponse));
            }
            if deja < self.reessais
                && a_reessayer(&reponse)
                && let Some(pause) = attente(reponse.headers(), deja)
            {
                drop(reponse);
                dormir(pause, annulation).await?;
                deja += 1;
                continue;
            }
            let statut = reponse.status().as_u16();
            let texte = reseau::texte(reponse).await;
            let corps = lire_json(&texte);
            return Ok(Err(Refus { statut, corps, texte }));
        }
    }

    /// Les modèles du compte que la clé ouvre, avec ce que chacun prend. Seulement ceux à réflexion adaptative (les
    /// modèles du jour) ; ceux connus quand aucun n'est listé.
    pub async fn modeles(&self, cle: &str, annulation: &Annulation) -> Result<Vec<ModeleOffert>, Echec> {
        if cle.is_empty() {
            return Err(Echec::dit(Probleme::new(Code::ClaudeAssociezLaCle)));
        }
        let client = moodix_net::client()?;
        let lister = async {
            let mut trouves = Vec::new();
            let mut apres: Option<String> = None;
            loop {
                let mut chemin = "/v1/models?limit=100".to_string();
                if let Some(apres) = &apres {
                    chemin.push_str("&after_id=");
                    chemin.push_str(&url::form_urlencoded::byte_serialize(apres.as_bytes()).collect::<String>());
                }
                let reponse = self
                    .envoyer(|| self.requete(&client, reqwest::Method::GET, &chemin, cle), annulation)
                    .await?
                    .map_err(|refus| explique(&refus, ""))?;
                let page = lire_json(&reseau::texte(reponse).await).unwrap_or_else(|| json!({}));
                trouves.extend(page.get("data").and_then(Value::as_array).cloned().unwrap_or_default());
                let suite = vrai_de(&page, "has_more");
                apres = page.get("last_id").filter(|id| vrai(id)).map(chaine);
                if !suite || apres.is_none() {
                    return Ok::<_, Echec>(trouves);
                }
            }
        };
        let listes = reseau::borne(lister, annulation, Some(TRENTE_SECONDES), HOTE).await?;
        let mut trouves = Vec::new();
        for modele in &listes {
            let capacites = modele.get("capabilities").cloned().unwrap_or_else(|| json!({}));
            if capacites.pointer("/thinking/types/adaptive/supported") == Some(&json!(false)) {
                continue;
            }
            let efforts = if capacites.pointer("/effort/supported") == Some(&json!(false)) {
                Vec::new()
            } else {
                EFFORTS
                    .iter()
                    .filter(|niveau| capacites.pointer(&format!("/effort/{niveau}/supported")) != Some(&json!(false)))
                    .map(|niveau| niveau.to_string())
                    .collect()
            };
            let id = modele.get("id").map(chaine).unwrap_or_default();
            let nom = modele
                .get("display_name")
                .filter(|nom| vrai(nom))
                .map(chaine)
                .unwrap_or_else(|| id.clone());
            trouves.push(ModeleOffert {
                id,
                nom,
                efforts,
                vision: Some(capacites.pointer("/image_input/supported") != Some(&json!(false))),
                contexte: super::js::entier_sur(modele.get("max_input_tokens")).and_then(|n| u64::try_from(n).ok()),
            });
        }
        // Les modèles retirés ou d'avant (pas de réflexion adaptative, une famille ancienne) sont laissés : Moodix
        // demande à la façon d'aujourd'hui.
        let du_jour: Vec<ModeleOffert> = trouves.into_iter().filter(|modele| du_jour(&modele.id)).collect();
        if !du_jour.is_empty() {
            return Ok(du_jour);
        }
        Ok(MODELES
            .iter()
            .map(|(id, nom)| ModeleOffert {
                id: (*id).into(),
                nom: (*nom).into(),
                efforts: EFFORTS.iter().map(|niveau| niveau.to_string()).collect(),
                vision: Some(true),
                contexte: None,
            })
            .collect())
    }

    /// Demande à Claude : `corps` comme les « chat completions » le prennent, répondu comme elles.
    pub async fn repondre(
        &self,
        corps: &Value,
        cle: &str,
        reglage: &Reglage,
        breve: bool,
        annulation: &Annulation,
    ) -> Result<Reponse, Echec> {
        if cle.is_empty() {
            return Err(Echec::dit(Probleme::new(Code::ClaudeAssociezLaCle)));
        }
        let (requete, betas) = requete_claude(corps, reglage, breve);
        let mut envoyee = requete;
        if let Value::Object(objet) = &mut envoyee {
            objet.insert("stream".into(), json!(true));
        }
        let texte = moodix_agent::json::ecrire(&envoyee);
        let client = moodix_net::client()?;
        let faire = || {
            let mut requete = self
                .requete(&client, reqwest::Method::POST, "/v1/messages", cle)
                .header("Content-Type", "application/json")
                .body(texte.clone());
            if let Some(betas) = &betas {
                requete = requete.header("anthropic-beta", betas.join(","));
            }
            requete
        };
        let reponse = self
            .envoyer(faire, annulation)
            .await?
            .map_err(|refus| explique(&refus, &reglage.modele))?;
        let flux = morceaux(
            LecteurSse::new(reponse, None),
            plusieurs_appels(corps),
            annulation.clone(),
        );
        if vrai_de(corps, "stream") {
            Ok(Reponse::Flux(flux))
        } else {
            Ok(Reponse::Entiere(flux::entiere(flux).await?))
        }
    }
}

fn du_jour(id: &str) -> bool {
    let famille = ["opus", "sonnet", "haiku", "fable", "mythos"].iter().any(|famille| {
        id.strip_prefix(&format!("claude-{famille}-"))
            .is_some_and(|reste| reste.starts_with(|c: char| c.is_ascii_digit()))
    });
    let date = id.len() >= 9 && {
        let fin = &id[id.len() - 9..];
        fin.starts_with("-20") && fin[1..].bytes().all(|octet| octet.is_ascii_digit())
    };
    famille && !date
}

async fn dormir(pause: Duration, annulation: &Annulation) -> Result<(), Echec> {
    tokio::select! {
        biased;
        () = annulation.annulee() => Err(Echec::Arrete),
        () = tokio::time::sleep(pause) => Ok(()),
    }
}

/// Un appel en cours d'écriture.
struct AppelDeClaude {
    /// L'indice de son bloc.
    bloc: Value,
    id: Value,
    nom: Value,
    arguments: String,
}

/// Ce que la lecture d'un flux Messages a appris.
#[derive(Default)]
struct EtatClaude {
    /// Tous les appels de la réponse passent (l'agent), sinon le premier.
    plusieurs: bool,
    /// Les appels, dans l'ordre où Claude les écrit.
    appels: Vec<AppelDeClaude>,
    arret: Option<Value>,
    details: Option<Value>,
    entree: i64,
    cache: i64,
    sortie: i64,
    fini: bool,
}

impl EtatClaude {
    /// Un événement du flux : un morceau à dire tout de suite, ou rien (ce qu'il apprend est gardé pour la fin).
    fn lire(&mut self, evenement: &Value) -> Option<Morceau> {
        let nombre = |valeur: Option<&Value>| valeur.and_then(Value::as_i64);
        match evenement.get("type").and_then(Value::as_str) {
            Some("message_start") => {
                let usage = evenement
                    .pointer("/message/usage")
                    .cloned()
                    .unwrap_or_else(|| json!({}));
                let lu = |cle: &str| nombre(usage.get(cle)).unwrap_or(0);
                self.entree = lu("input_tokens") + lu("cache_read_input_tokens") + lu("cache_creation_input_tokens");
                self.cache = lu("cache_read_input_tokens");
                self.sortie = lu("output_tokens");
                None
            }
            Some("content_block_start") => {
                let bloc = evenement.get("content_block");
                let genre = bloc.and_then(|bloc| bloc.get("type")).and_then(Value::as_str);
                let texte = |cle: &str| bloc.and_then(|bloc| bloc.get(cle)).filter(|texte| vrai(texte)).cloned();
                match genre {
                    // Un autre modèle répond désormais : ce que le premier avait commencé d'un appel est laissé.
                    Some("fallback") => {
                        self.appels.clear();
                        None
                    }
                    Some("tool_use") if self.plusieurs || self.appels.is_empty() => {
                        let lu = |cle: &str| bloc.and_then(|bloc| bloc.get(cle)).cloned().unwrap_or(Value::Null);
                        self.appels.push(AppelDeClaude {
                            bloc: evenement.get("index").cloned().unwrap_or(Value::Null),
                            id: lu("id"),
                            nom: lu("name"),
                            arguments: String::new(),
                        });
                        None
                    }
                    Some("thinking") => {
                        texte("thinking").map(|pensee| flux::dit(json!({ "reasoning_content": pensee })))
                    }
                    Some("text") => texte("text").map(|mots| flux::dit(json!({ "content": mots }))),
                    Some(_) | None => None,
                }
            }
            Some("content_block_delta") => {
                let delta = evenement.get("delta");
                let genre = delta.and_then(|delta| delta.get("type")).and_then(Value::as_str);
                let texte = |cle: &str| {
                    delta
                        .and_then(|delta| delta.get(cle))
                        .filter(|texte| vrai(texte))
                        .cloned()
                };
                match genre {
                    Some("text_delta") => texte("text").map(|mots| flux::dit(json!({ "content": mots }))),
                    Some("thinking_delta") => {
                        texte("thinking").map(|pensee| flux::dit(json!({ "reasoning_content": pensee })))
                    }
                    Some("input_json_delta") => {
                        let indice = evenement.get("index").cloned().unwrap_or(Value::Null);
                        if let Some(appel) = self.appels.iter_mut().rfind(|appel| appel.bloc == indice)
                            && let Some(morceau) = texte("partial_json")
                        {
                            appel.arguments.push_str(&chaine(&morceau));
                        }
                        None
                    }
                    Some(_) | None => None,
                }
            }
            Some("message_delta") => {
                if let Some(raison) = evenement
                    .pointer("/delta/stop_reason")
                    .filter(|raison| !raison.is_null())
                {
                    self.arret = Some(raison.clone());
                }
                if let Some(dit) = evenement.pointer("/delta/stop_details").filter(|dit| !dit.is_null()) {
                    self.details = Some(dit.clone());
                }
                if let Some(sorties) = nombre(evenement.pointer("/usage/output_tokens")) {
                    self.sortie = sorties;
                }
                None
            }
            Some("message_stop") => {
                self.fini = true;
                None
            }
            Some(_) | None => None,
        }
    }

    /// La fin du flux : un refus, une réponse coupée, ou les appels entiers, la raison de la fin et l'usage.
    fn fin(&mut self) -> Vec<Result<Morceau, Echec>> {
        if self.arret.as_ref() == Some(&json!("refusal")) {
            let motif = self
                .details
                .as_ref()
                .and_then(|details| details.get("category"))
                .filter(|motif| vrai(motif))
                .map(|motif| format!(" (motif : {})", chaine(motif)))
                .unwrap_or_default();
            return vec![Err(Echec::dit(Probleme::new(Code::ClaudeARefuse).avec("motif", motif)))];
        }
        if !self.fini {
            return vec![Err(Echec::dit(Probleme::new(Code::ClaudeReponseInterrompue)))];
        }
        let mut morceaux = Vec::new();
        // Chaque appel, entier (un appel sans argument : un objet vide, qui se lit comme tel), à son rang.
        for (rang, appel) in std::mem::take(&mut self.appels).into_iter().enumerate() {
            let AppelDeClaude { id, nom, arguments, .. } = appel;
            let arguments = if arguments.is_empty() {
                "{}".to_string()
            } else {
                arguments
            };
            let mut fait = Map::new();
            fait.insert("index".into(), json!(rang));
            if !id.is_null() {
                fait.insert("id".into(), id);
            }
            fait.insert("type".into(), json!("function"));
            let mut fonction = Map::new();
            if !nom.is_null() {
                fonction.insert("name".into(), nom);
            }
            fonction.insert("arguments".into(), json!(arguments));
            fait.insert("function".into(), Value::Object(fonction));
            morceaux.push(Ok(flux::dit(json!({ "tool_calls": [Value::Object(fait)] }))));
        }
        let raison = match self.arret.as_ref().and_then(Value::as_str) {
            Some("tool_use") => "tool_calls",
            Some("max_tokens" | "model_context_window_exceeded") => "length",
            Some(_) | None => "stop",
        };
        morceaux.push(Ok(Morceau::Json(
            json!({ "choices": [{ "index": 0, "delta": {}, "finish_reason": raison }] }),
        )));
        morceaux.push(Ok(Morceau::Json(json!({
            "choices": [],
            "usage": {
                "prompt_tokens": self.entree,
                "completion_tokens": self.sortie,
                "total_tokens": self.entree + self.sortie,
                // Ce qui a été lu du cache de la consigne (compté dans prompt_tokens), comme OpenAI le dit.
                "prompt_tokens_details": { "cached_tokens": self.cache },
            }
        }))));
        morceaux
    }
}

/// Les événements d'un flux Messages faits morceaux de « chat completions » : les mots, le résumé de la réflexion,
/// les appels d'outil (`plusieurs` ; sinon le premier), la fin et son usage. Un appel est donné entier à la fin : après
/// un repli d'Anthropic au milieu de la réponse (un bloc `fallback`), ceux que le premier modèle avait commencés sont
/// laissés. Un refus ou un échec est dit à l'utilisateur ; un flux coupé avant sa fin aussi.
pub fn morceaux(lecteur: LecteurSse, plusieurs: bool, annulation: Annulation) -> Flux {
    struct Lecture {
        lecteur: LecteurSse,
        annulation: Annulation,
        etat: EtatClaude,
        en_attente: std::collections::VecDeque<Result<Morceau, Echec>>,
        termine: bool,
    }
    let lecture = Lecture {
        lecteur,
        annulation,
        etat: EtatClaude {
            plusieurs,
            ..EtatClaude::default()
        },
        en_attente: std::collections::VecDeque::new(),
        termine: false,
    };
    Box::pin(stream::unfold(lecture, |mut lecture| async move {
        loop {
            if let Some(morceau) = lecture.en_attente.pop_front() {
                return Some((morceau, lecture));
            }
            if lecture.termine {
                return None;
            }
            let lu = tokio::select! {
                biased;
                () = lecture.annulation.annulee() => {
                    lecture.termine = true;
                    return Some((Err(Echec::Arrete), lecture));
                }
                lu = lecture.lecteur.suivant() => lu,
            };
            let bloc = match lu {
                Lu::Bloc(bloc) => bloc,
                Lu::Fin(_) => {
                    lecture.termine = true;
                    let fin = lecture.etat.fin();
                    lecture.en_attente.extend(fin);
                    continue;
                }
                // Au milieu de la réponse : une connexion perdue est une réponse coupée.
                Lu::Coupe(_) | Lu::TropGrand => {
                    lecture.termine = true;
                    return Some((Err(Echec::dit(Probleme::new(Code::ClaudeConnexionCoupee))), lecture));
                }
            };
            let (nom, donnees) = reseau::evenement(&bloc);
            match nom.as_deref() {
                None | Some("ping") => continue,
                Some("error") => {
                    lecture.termine = true;
                    return Some((Err(erreur_du_flux(&donnees)), lecture));
                }
                Some(_) => {}
            }
            if donnees.is_empty() {
                continue;
            }
            let Some(evenement) = lire_json(&donnees) else {
                lecture.termine = true;
                return Some((Err(Echec::dit(Probleme::new(Code::ClaudeConnexionCoupee))), lecture));
            };
            if let Some(morceau) = lecture.etat.lire(&evenement) {
                return Some((Ok(morceau), lecture));
            }
            // Entière dès `message_stop` : ce que la connexion devient ensuite n'y change rien.
            if lecture.etat.fini {
                lecture.termine = true;
                let fin = lecture.etat.fin();
                lecture.en_attente.extend(fin);
            }
        }
    }))
}

#[cfg(test)]
mod essais_internes {
    use super::*;

    #[test]
    fn les_modeles_du_jour() {
        assert!(du_jour("claude-opus-5-5"));
        assert!(du_jour("claude-mythos-1"));
        assert!(!du_jour("claude-3-5-sonnet-20241022"));
        assert!(!du_jour("claude-opus-4-20250514"));
        assert!(!du_jour("gpt-4o"));
    }

    #[test]
    fn la_bibliotheque_disait_ses_refus_ainsi() {
        assert_eq!(
            message_de_la_bibliotheque(Some(404), None, "Not Found"),
            "404 Not Found"
        );
        assert_eq!(
            message_de_la_bibliotheque(Some(500), None, ""),
            "500 status code (no body)"
        );
        assert_eq!(
            message_de_la_bibliotheque(Some(409), Some(&json!({ "detail": "x" })), ""),
            "409 {\"detail\":\"x\"}"
        );
        assert_eq!(
            message_de_la_bibliotheque(None, Some(&json!({ "message": "Overloaded" })), ""),
            "Overloaded"
        );
    }
}
