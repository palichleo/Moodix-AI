//! « Continuer avec ChatGPT » (`lib/chatgpt.mjs`) : le modèle du chat répond avec l'abonnement ChatGPT de
//! l'utilisateur (Plus ou Pro), sans clé d'API. La voie qu'OpenAI ouvre aux applications lancées sur l'ordinateur
//! de leur utilisateur : Moodix s'enregistre dans le compte à la première connexion (`dynamic_agent_client`), le
//! navigateur revient à une page de Moodix sur 127.0.0.1, les jetons vont dans le coffre du système. Les réponses
//! viennent de l'API Responses (`POST /v1/responses`, `store: false`, `stream: true`), faites ici « chat
//! completions », ce que le reste de Moodix lit.

use std::sync::{Arc, Mutex, PoisonError, Weak};
use std::time::{Duration, Instant};

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use futures_util::FutureExt;
use futures_util::future::{BoxFuture, Shared};
use futures_util::stream;
use moodix_core::coffre::{Coffre, NomDeCle};
use moodix_core::{Annulation, Code, Probleme};
use ring::signature::{self, RsaPublicKeyComponents, UnparsedPublicKey};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use tokio::task::AbortHandle;

use super::connexions::hote_de;
use super::flux::{self, Flux, Morceau};
use super::js::{chaine, court, entier_sur, lire_json, plusieurs_appels, texte_du_contenu, vrai, vrai_de};
use super::reseau::{self, LecteurSse, Lu, TRENTE_SECONDES};
use super::retour::{self, Retour};
use super::{Echec, ModeleOffert, Reponse};

const PORTEES: &str = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const FORFAIT: &str = "chatgpt.tokens.use.direct";
/// Ce que les jetons ouvrent : l'API d'OpenAI, quelle que soit l'adresse visée.
const RESSOURCE: &str = "https://api.openai.com/v1";
/// Les outils de Moodix, rangés comme cette voie le demande (« group function tools in namespaces »).
pub const ESPACE: &str = "moodix";
const DIX_MINUTES: Duration = Duration::from_secs(10 * 60);
/// Une connexion redemandée avant ce temps est le second clic d'un double clic : la page qui vient de s'ouvrir sert, au
/// lieu d'une seconde qui rendrait la première inutilisable.
pub(crate) const DOUBLE_CLIC: Duration = Duration::from_secs(2);
/// Une trame de réponse plus grande est refusée.
const TRAME_MAX: usize = 4 * 1024 * 1024;
/// Les refus qui sont ceux du compte, pas de la demande.
const CODES_PERDUS: [&str; 2] = [
    "subscription_sharing_user_not_eligible",
    "subscription_sharing_invalid_user",
];

fn base64url(octets: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(octets)
}

fn de_base64url(texte: &str) -> Option<Vec<u8>> {
    URL_SAFE_NO_PAD.decode(texte.trim_end_matches('=')).ok()
}

/// Un refus de l'API Responses pour un abonnement ChatGPT, dit à l'utilisateur (toujours un 502 pour la page).
pub fn refus_chatgpt(statut: u16, dit: &Value) -> Echec {
    let corps = match dit {
        Value::String(texte) => lire_json(texte),
        autre @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_)) => {
            Some(autre.clone())
        }
    };
    let (code, message) = match &corps {
        Some(corps) => {
            let erreur = corps.get("error").filter(|erreur| erreur.is_object());
            let present = |valeur: Option<&Value>| valeur.filter(|valeur| !valeur.is_null()).cloned();
            let code = present(erreur.and_then(|erreur| erreur.get("code")))
                .or_else(|| present(corps.get("code")))
                .map(|code| chaine(&code))
                .unwrap_or_default();
            let message = present(erreur.and_then(|erreur| erreur.get("message")))
                .or_else(|| present(corps.get("message")))
                .map(|message| chaine(&message))
                .or_else(|| corps.get("detail").and_then(Value::as_str).map(str::to_string))
                .unwrap_or_default();
            (code, message)
        }
        None => (String::new(), court(dit.as_str().unwrap_or_default())),
    };
    let entre = if message.is_empty() {
        String::new()
    } else {
        format!(" ({})", court(&message))
    };
    let dire = |code: Code| Probleme::new(code).avec("statut", statut).avec("detail", &entre);
    let connu = match code.as_str() {
        "subscription_sharing_user_not_eligible" => Some(Code::ChatgptNonEligible),
        "subscription_sharing_usage_limit_exceeded" => Some(Code::ChatgptLimiteAtteinte),
        "subscription_sharing_usage_unavailable" => Some(Code::ChatgptUtilisationIndisponible),
        "subscription_sharing_invalid_user" => Some(Code::ChatgptConnexionInconnue),
        "subscription_sharing_user_unavailable" => Some(Code::ChatgptCompteIndisponible),
        "subscription_sharing_route_not_supported" => Some(Code::ChatgptRouteRefusee),
        _ => None,
    };
    if let Some(connu) = connu {
        return if CODES_PERDUS.contains(&code.as_str()) {
            Echec::perdu(dire(connu))
        } else {
            Echec::dit(dire(connu))
        };
    }
    if code.contains("usage_limit") || code.contains("insufficient_quota") {
        return Echec::dit(dire(Code::ChatgptLimiteAtteinte));
    }
    if code.contains("rate_limit") || code.contains("too_many_requests") {
        return Echec::dit(dire(Code::ChatgptTropDeDemandes));
    }
    let reflexion = format!("{code} {message}").to_lowercase();
    if (reflexion.contains("reasoning") || reflexion.contains("effort")) && matches!(statut, 0 | 400) {
        return Echec::dit(dire(Code::ChatgptForceRefusee));
    }
    match statut {
        401 => Echec::perdu(dire(Code::ChatgptConnexionRefusee)),
        403 => Echec::perdu(dire(Code::ChatgptAccesRefuse)),
        404 => Echec::dit(dire(Code::ChatgptModeleIndisponible)),
        429 => Echec::dit(dire(Code::ChatgptTropDeDemandes)),
        500.. => Echec::dit(dire(Code::ChatgptPanne)),
        0 => Echec::dit(dire(Code::ChatgptRefuse)),
        _ => Echec::dit(dire(Code::ChatgptRefuseStatut)),
    }
}

/// Un identifiant d'appel comme l'API Responses le prend : 64 caractères au plus (l'historique en garde 128).
fn id_de_responses(id: &Value) -> Value {
    match id {
        Value::String(id) => json!(super::compatible::id_pour_le_service(id, 64, false)),
        autre @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_)) => autre.clone(),
    }
}

/// Une demande du chat (« chat completions », comme `chatPayload` la fait) comme l'API Responses la prend pour un
/// abonnement ChatGPT : le premier message système en `instructions`, la conversation en `input` (les appels et
/// leurs résultats comme des éléments à eux), les outils dans un espace. Ni température ni longueur de réponse :
/// cette voie les refuse. `breve` : quelques mots demandés à côté de la conversation (son nom) ; sans limite à
/// donner, la plus faible force que le modèle prend, et pas de résumé d'une réflexion que rien ne montre.
pub fn requete_responses(corps: &Value, modele: &str, effort: &str, rapide: &str, breve: bool) -> Value {
    let mut messages: Vec<Value> = corps
        .get("messages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let instructions = if messages.first().and_then(|premier| premier.get("role")) == Some(&json!("system")) {
        let premier = messages.remove(0);
        texte_du_contenu(premier.get("content"))
    } else {
        String::new()
    };
    let mut entree = Vec::new();
    for message in &messages {
        let contenu = message.get("content");
        match message.get("role").and_then(Value::as_str) {
            Some("system") => entree.push(json!({ "role": "developer", "content": texte_du_contenu(contenu) })),
            Some("user") => {
                let contenu = match contenu {
                    Some(Value::String(texte)) => json!(texte),
                    Some(Value::Array(parties)) => Value::Array(
                        parties
                            .iter()
                            .map(|partie| {
                                let mut element = Map::new();
                                if partie.get("type").and_then(Value::as_str) == Some("image_url") {
                                    element.insert("type".into(), json!("input_image"));
                                    if let Some(adresse) = partie.pointer("/image_url/url") {
                                        element.insert("image_url".into(), adresse.clone());
                                    }
                                    element.insert("detail".into(), json!("auto"));
                                } else {
                                    element.insert("type".into(), json!("input_text"));
                                    if let Some(texte) = partie.get("text") {
                                        element.insert("text".into(), texte.clone());
                                    }
                                }
                                Value::Object(element)
                            })
                            .collect(),
                    ),
                    Some(autre) => autre.clone(),
                    None => Value::Null,
                };
                let mut element = Map::new();
                element.insert("role".into(), json!("user"));
                if !contenu.is_null() {
                    element.insert("content".into(), contenu);
                }
                entree.push(Value::Object(element));
            }
            Some("assistant") => {
                let dit = texte_du_contenu(contenu);
                if !dit.is_empty() {
                    entree.push(json!({ "role": "assistant", "content": dit }));
                }
                for appel in message
                    .get("tool_calls")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                {
                    let mut element = Map::new();
                    element.insert("type".into(), json!("function_call"));
                    let fonction = appel.get("function");
                    if let Some(id) = appel.get("id") {
                        element.insert("call_id".into(), id_de_responses(id));
                    }
                    if let Some(nom) = fonction.and_then(|fonction| fonction.get("name")) {
                        element.insert("name".into(), nom.clone());
                    }
                    element.insert("namespace".into(), json!(ESPACE));
                    if let Some(arguments) = fonction.and_then(|fonction| fonction.get("arguments")) {
                        element.insert("arguments".into(), arguments.clone());
                    }
                    entree.push(Value::Object(element));
                }
            }
            Some("tool") => {
                let mut element = Map::new();
                element.insert("type".into(), json!("function_call_output"));
                if let Some(id) = message.get("tool_call_id") {
                    element.insert("call_id".into(), id_de_responses(id));
                }
                element.insert("output".into(), json!(texte_du_contenu(contenu)));
                entree.push(Value::Object(element));
            }
            Some(_) | None => {}
        }
    }
    let reflexion_coupee = corps.pointer("/chat_template_kwargs/enable_thinking") == Some(&Value::Bool(false));
    // La force choisie dans la barre du chat ; un tour rapide : la plus faible que le modèle prend, aucune dite
    // quand elle n'est pas connue ; son résumé montré quand il y en a un.
    let mut reflexion = Map::new();
    let force = if reflexion_coupee || breve { rapide } else { effort };
    if !force.is_empty() {
        reflexion.insert("effort".into(), json!(force));
    }
    if !breve {
        reflexion.insert("summary".into(), json!("auto"));
    }
    let mut requete = Map::new();
    requete.insert("model".into(), json!(modele));
    if !instructions.is_empty() {
        requete.insert("instructions".into(), json!(instructions));
    }
    requete.insert("input".into(), Value::Array(entree));
    requete.insert("store".into(), json!(false));
    requete.insert("stream".into(), json!(true));
    if let Some(outils) = corps
        .get("tools")
        .and_then(Value::as_array)
        .filter(|outils| !outils.is_empty())
    {
        let outils: Vec<Value> = outils
            .iter()
            .map(|outil| {
                let mut element = Map::new();
                element.insert("type".into(), json!("function"));
                let fonction = outil.get("function");
                for cle in ["name", "description", "parameters"] {
                    if let Some(valeur) = fonction.and_then(|fonction| fonction.get(cle)) {
                        element.insert(cle.into(), valeur.clone());
                    }
                }
                element.insert("strict".into(), json!(false));
                Value::Object(element)
            })
            .collect();
        requete.insert(
            "tools".into(),
            json!([{
                "type": "namespace",
                "name": ESPACE,
                "description": "Les outils de Moodix : créer des images, des vidéos et des sons, regarder les références.",
                "tools": outils,
            }]),
        );
        requete.insert("tool_choice".into(), json!("auto"));
        requete.insert("parallel_tool_calls".into(), json!(plusieurs_appels(corps)));
    }
    if !reflexion.is_empty() {
        requete.insert("reasoning".into(), Value::Object(reflexion));
    }
    Value::Object(requete)
}

/// La même demande sans ce qu'un modèle peut ne pas prendre : le choix de ses outils, le résumé de sa réflexion.
/// La force choisie reste (retirée en silence, la barre dirait une force que le modèle n'utilise pas) : un modèle
/// qui la refuse est dit.
pub fn requete_allegee(requete: &Value) -> Value {
    let mut allegee = requete.clone();
    if let Value::Object(objet) = &mut allegee {
        let reflexion = objet.shift_remove("reasoning");
        objet.shift_remove("tool_choice");
        objet.shift_remove("parallel_tool_calls");
        if let Some(effort) = reflexion
            .as_ref()
            .and_then(|reflexion| reflexion.get("effort"))
            .filter(|effort| vrai(effort))
        {
            objet.insert("reasoning".into(), json!({ "effort": effort }));
        }
    }
    allegee
}

/// Les événements d'un flux Responses faits morceaux de « chat completions » : les mots, le résumé de la réflexion,
/// les appels d'outil (`plusieurs` ; sinon le premier), la fin et son usage. Un échec est dit à l'utilisateur ; un flux
/// coupé avant sa fin aussi.
pub fn morceaux(lecteur: LecteurSse, plusieurs: bool, annulation: Annulation) -> Flux {
    struct Lecture {
        lecteur: LecteurSse,
        annulation: Annulation,
        en_attente: std::collections::VecDeque<Morceau>,
        etat: EtatResponses,
        termine: bool,
    }
    let lecture = Lecture {
        lecteur,
        annulation,
        en_attente: std::collections::VecDeque::new(),
        etat: EtatResponses {
            plusieurs,
            ..EtatResponses::default()
        },
        termine: false,
    };
    let coupe = |code: Code| Err(Echec::dit(Probleme::new(code)));
    Box::pin(stream::unfold(lecture, move |mut lecture| async move {
        loop {
            if let Some(morceau) = lecture.en_attente.pop_front() {
                return Some((Ok(morceau), lecture));
            }
            if lecture.termine || lecture.etat.fini {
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
                    return Some((coupe(Code::ChatgptReponseInterrompue), lecture));
                }
                Lu::Coupe(_) => {
                    lecture.termine = true;
                    return Some((coupe(Code::ChatgptConnexionCoupee), lecture));
                }
                Lu::TropGrand => {
                    lecture.termine = true;
                    return Some((coupe(Code::ChatgptTrameTropGrande), lecture));
                }
            };
            let donnees = reseau::donnees(&bloc);
            if donnees.is_empty() || donnees == "[DONE]" {
                continue;
            }
            let Some(evenement) = lire_json(&donnees) else {
                lecture.termine = true;
                return Some((coupe(Code::ChatgptReponseIllisible), lecture));
            };
            if let Err(echec) =
                traduire(&evenement, &mut lecture.etat).map(|morceaux| lecture.en_attente.extend(morceaux))
            {
                lecture.termine = true;
                return Some((Err(echec), lecture));
            }
        }
    }))
}

/// Ce que la lecture d'un flux Responses a appris.
#[derive(Default)]
struct EtatResponses {
    /// Tous les appels de la réponse passent (l'agent), sinon le premier.
    plusieurs: bool,
    /// L'élément de chaque appel commencé (`output_index`, ou son identifiant), à son rang.
    appels: Vec<Value>,
    fini: bool,
}

/// Un événement Responses en morceaux de « chat completions ».
fn traduire(evenement: &Value, etat: &mut EtatResponses) -> Result<Vec<Morceau>, Echec> {
    let delta = evenement.get("delta").filter(|delta| vrai(delta));
    let mut dits = Vec::new();
    match evenement.get("type").and_then(Value::as_str) {
        // Un refus de répondre vient à la place du texte : ses mots sont la réponse.
        Some("response.output_text.delta" | "response.refusal.delta") => {
            if let Some(delta) = delta {
                dits.push(flux::dit(json!({ "content": delta })));
            }
        }
        Some("response.reasoning_summary_part.added") => {
            if evenement
                .get("summary_index")
                .and_then(Value::as_f64)
                .is_some_and(|indice| indice > 0.0)
            {
                dits.push(flux::dit(json!({ "reasoning_content": "\n\n" })));
            }
        }
        Some("response.reasoning_summary_text.delta" | "response.reasoning_text.delta") => {
            if let Some(delta) = delta {
                dits.push(flux::dit(json!({ "reasoning_content": delta })));
            }
        }
        Some("response.output_item.added") => {
            let element = evenement.get("item");
            // L'agent éteint, une création à la fois : un second appel dans la même réponse est laissé.
            if element.and_then(|element| element.get("type")) != Some(&json!("function_call"))
                || !(etat.plusieurs || etat.appels.is_empty())
            {
                return Ok(dits);
            }
            let element = element.cloned().unwrap_or(Value::Null);
            let rang = etat.appels.len();
            let sien = evenement.get("output_index").or_else(|| element.get("id"));
            etat.appels.push(sien.cloned().unwrap_or(Value::Null));
            let nom = match element.get("name") {
                None | Some(Value::Null) => String::new(),
                Some(nom) => chaine(nom),
            };
            let nom = [format!("{ESPACE}."), format!("{ESPACE}:")]
                .iter()
                .find_map(|debut| nom.strip_prefix(debut.as_str()))
                .map(str::to_string)
                .unwrap_or(nom);
            let mut fait = Map::new();
            fait.insert("index".into(), json!(rang));
            if let Some(id) = element.get("call_id") {
                fait.insert("id".into(), id.clone());
            }
            fait.insert("type".into(), json!("function"));
            let arguments = match element.get("arguments") {
                None | Some(Value::Null) => json!(""),
                Some(arguments) => arguments.clone(),
            };
            fait.insert("function".into(), json!({ "name": nom, "arguments": arguments }));
            dits.push(flux::dit(json!({ "tool_calls": [Value::Object(fait)] })));
        }
        Some("response.function_call_arguments.delta") => {
            let sien = evenement
                .get("output_index")
                .or_else(|| evenement.get("item_id"))
                .unwrap_or(&Value::Null);
            if let Some(rang) = etat.appels.iter().rposition(|appel| appel == sien)
                && let Some(delta) = delta
            {
                dits.push(flux::dit(
                    json!({ "tool_calls": [{ "index": rang, "function": { "arguments": delta } }] }),
                ));
            }
        }
        Some(genre @ ("response.completed" | "response.incomplete")) => {
            etat.fini = true;
            let raison = if genre == "response.incomplete" {
                "length"
            } else if !etat.appels.is_empty() {
                "tool_calls"
            } else {
                "stop"
            };
            dits.push(Morceau::Json(
                json!({ "choices": [{ "index": 0, "delta": {}, "finish_reason": raison }] }),
            ));
            let usage = evenement.pointer("/response/usage");
            let entrees = entier_sur(usage.and_then(|usage| usage.get("input_tokens")));
            let sorties = entier_sur(usage.and_then(|usage| usage.get("output_tokens")));
            if let (Some(entrees), Some(sorties)) = (entrees, sorties) {
                // Ce qui a été lu du cache du service (compté dans prompt_tokens), comme OpenAI le dit.
                let cache = match usage.and_then(|usage| usage.pointer("/input_tokens_details/cached_tokens")) {
                    None | Some(Value::Null) => json!(0),
                    Some(cache) => cache.clone(),
                };
                dits.push(Morceau::Json(json!({
                    "choices": [],
                    "usage": {
                        "prompt_tokens": entrees,
                        "completion_tokens": sorties,
                        "total_tokens": entrees + sorties,
                        "prompt_tokens_details": { "cached_tokens": cache },
                    }
                })));
            }
        }
        Some("response.failed") => {
            let erreur = match evenement.pointer("/response/error") {
                None | Some(Value::Null) => json!({}),
                Some(erreur) => erreur.clone(),
            };
            return Err(refus_chatgpt(0, &json!({ "error": erreur })));
        }
        Some("error") => {
            let mut erreur = Map::new();
            for cle in ["code", "message"] {
                if let Some(valeur) = evenement.get(cle) {
                    erreur.insert(cle.into(), valeur.clone());
                }
            }
            return Err(refus_chatgpt(0, &json!({ "error": erreur })));
        }
        Some(_) | None => {}
    }
    Ok(dits)
}

/// Une connexion qui attend le retour du navigateur.
struct Attente {
    numero: u64,
    etat: String,
    nonce: String,
    verifieur: String,
    retour_adresse: String,
    client: String,
    retour: Retour,
    minuterie: AbortHandle,
    /// La page ouverte dans le navigateur, et quand.
    page: String,
    ouverte: Instant,
}

#[derive(Default)]
struct Etat {
    attente: Option<Attente>,
    erreur: String,
    suivante: u64,
}

type Demarrage = Shared<BoxFuture<'static, Result<Value, Probleme>>>;

/// Ce qui ouvre une adresse dans le navigateur du système.
pub type Ouvrir = Arc<dyn Fn(&str) + Send + Sync>;
/// L'heure, en millisecondes (les essais donnent la leur).
pub type Horloge = Arc<dyn Fn() -> i64 + Send + Sync>;

pub fn horloge_du_systeme() -> Horloge {
    Arc::new(|| {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duree| duree.as_millis() as i64)
            .unwrap_or(0)
    })
}

/// Un refus du serveur de connexion, avec son code (`invalid_grant`…).
struct RefusDeJeton {
    probleme: Probleme,
    code: String,
}

impl From<Probleme> for RefusDeJeton {
    fn from(probleme: Probleme) -> Self {
        RefusDeJeton {
            probleme,
            code: String::new(),
        }
    }
}

/// Le compte ChatGPT de l'utilisateur : sa connexion, ses jetons (dans le coffre), ses modèles, ses réponses.
pub struct CompteChatGpt {
    coffre: Arc<dyn Coffre>,
    emetteur: String,
    api: String,
    /// Le nom que l'utilisateur lit dans la page de ChatGPT qui lui demande son accord.
    nom: String,
    ouvrir: Ouvrir,
    maintenant: Horloge,
    moi: Weak<CompteChatGpt>,
    etat: Mutex<Etat>,
    demarrage: Mutex<Option<Demarrage>>,
    /// Tenu pour changer les jetons : un renouvellement à la fois, et jamais pendant une connexion ou une déconnexion.
    renouvellement: tokio::sync::Mutex<()>,
    decouverte: tokio::sync::Mutex<Option<Value>>,
}

impl CompteChatGpt {
    pub fn new(
        coffre: Arc<dyn Coffre>,
        emetteur: String,
        api: String,
        ouvrir: Ouvrir,
        maintenant: Horloge,
    ) -> Arc<Self> {
        Arc::new_cyclic(|moi| CompteChatGpt {
            coffre,
            emetteur,
            api,
            nom: "Moodix".into(),
            ouvrir,
            maintenant,
            moi: moi.clone(),
            etat: Mutex::new(Etat::default()),
            demarrage: Mutex::new(None),
            renouvellement: tokio::sync::Mutex::new(()),
            decouverte: tokio::sync::Mutex::new(None),
        })
    }

    fn etat(&self) -> std::sync::MutexGuard<'_, Etat> {
        self.etat.lock().unwrap_or_else(PoisonError::into_inner)
    }

    async fn fiche(&self) -> Result<Map<String, Value>, Probleme> {
        let coffre = self.coffre.clone();
        let texte = tokio::task::spawn_blocking(move || coffre.lire(NomDeCle::ChatGpt))
            .await
            .map_err(Probleme::interne)??;
        Ok(match texte.as_deref().and_then(lire_json) {
            Some(Value::Object(fiche)) => fiche,
            Some(_) | None => Map::new(),
        })
    }

    async fn garder(&self, fiche: Map<String, Value>) -> Result<(), Probleme> {
        let coffre = self.coffre.clone();
        let texte = Value::Object(fiche).to_string();
        tokio::task::spawn_blocking(move || coffre.ecrire(NomDeCle::ChatGpt, &texte))
            .await
            .map_err(Probleme::interne)?
    }

    /// Ce que les réglages montrent : connecté ou non, l'adresse du compte, si son abonnement peut servir.
    /// `expired` : sa session a fini d'elle-même, et personne ne s'est connecté ni déconnecté depuis.
    pub async fn statut(&self) -> Result<Value, Probleme> {
        let fiche = self.fiche().await?;
        let connecte = vrai_de(&Value::Object(fiche.clone()), "refresh_token")
            || vrai_de(&Value::Object(fiche.clone()), "access_token");
        let courriel = if connecte {
            fiche
                .get("email")
                .filter(|courriel| vrai(courriel))
                .cloned()
                .unwrap_or(json!(""))
        } else {
            json!("")
        };
        let forfait = fiche
            .get("scopes")
            .and_then(Value::as_array)
            .is_some_and(|portees| portees.contains(&json!(FORFAIT)));
        let etat = self.etat();
        Ok(json!({
            "connected": connecte,
            "expired": !connecte && fiche.get("lapsed") == Some(&Value::Bool(true)),
            "email": courriel,
            "plan": forfait,
            "pending": etat.attente.is_some(),
            "error": etat.erreur,
        }))
    }

    /// Pour les essais : la page de la connexion qui attend s'est ouverte à cet instant.
    #[cfg(test)]
    pub(crate) fn ouverte_a(&self, quand: Instant) {
        if let Some(attente) = self.etat().attente.as_mut() {
            attente.ouverte = quand;
        }
    }

    /// Commence la connexion : une page de Moodix écoute sur 127.0.0.1 le retour du navigateur, la page de ChatGPT
    /// s'ouvre. `{ url }` pour les réglages, qui la proposent encore si aucun navigateur ne s'est ouvert. Demandée
    /// deux fois (un double clic) : la même connexion, que la première s'ouvre encore ou vienne de s'ouvrir.
    pub async fn se_connecter(&self) -> Result<Value, Probleme> {
        let demarrage = {
            let mut tenu = self.demarrage.lock().unwrap_or_else(PoisonError::into_inner);
            match &*tenu {
                Some(demarrage) => demarrage.clone(),
                None => {
                    let a_l_instant = self.etat().attente.as_ref().and_then(|attente| {
                        (attente.ouverte.elapsed() < DOUBLE_CLIC).then(|| json!({ "url": attente.page }))
                    });
                    if let Some(page) = a_l_instant {
                        return Ok(page);
                    }
                    let moi = self.moi.clone();
                    let demarrage = async move {
                        match moi.upgrade() {
                            Some(moi) => {
                                let fait = moi.commencer().await;
                                *moi.demarrage.lock().unwrap_or_else(PoisonError::into_inner) = None;
                                fait
                            }
                            None => Err(Probleme::new(Code::ApplicationFermeture)),
                        }
                    }
                    .boxed()
                    .shared();
                    *tenu = Some(demarrage.clone());
                    demarrage
                }
            }
        };
        demarrage.await
    }

    async fn commencer(&self) -> Result<Value, Probleme> {
        self.finir(false);
        let mut fiche = self.fiche().await?;
        // Cet ordinateur, le même d'une connexion à l'autre (« ext_agent_host_id »).
        let hote = match fiche.get("ext_agent_host_id").filter(|hote| vrai(hote)) {
            Some(hote) => chaine(hote),
            None => {
                let hote = format!("urn:uuid:{}", uuid::Uuid::new_v4());
                fiche.insert("ext_agent_host_id".into(), json!(hote));
                self.garder(fiche.clone()).await?;
                hote
            }
        };
        let etat = base64url(&rand::random::<[u8; 24]>());
        let nonce = base64url(&rand::random::<[u8; 24]>());
        let verifieur = base64url(&rand::random::<[u8; 48]>());
        let defi = base64url(&Sha256::digest(verifieur.as_bytes()));
        let numero = {
            let mut etat = self.etat();
            etat.suivante += 1;
            etat.suivante
        };
        let moi = self.moi.clone();
        let gestionnaire: retour::Gestionnaire = Arc::new(move |demande| {
            let moi = moi.clone();
            async move {
                match moi.upgrade() {
                    Some(moi) => moi.retour(demande, numero).await,
                    None => retour::Page::vide(404),
                }
            }
            .boxed()
        });
        let retour = Retour::ecouter(false, gestionnaire).await?;
        let retour_adresse = format!("http://127.0.0.1:{}/auth/callback", retour.port);
        let client_enregistre = fiche.get("client_id").filter(|client| vrai(client)).map(chaine);
        let client = client_enregistre
            .clone()
            .unwrap_or_else(|| "dynamic_agent_client".into());
        let mut parametres = url::form_urlencoded::Serializer::new(String::new());
        parametres.append_pair("client_id", &client);
        if client_enregistre.is_none() {
            parametres.append_pair("agent_name_hint", &self.nom);
        }
        parametres
            .append_pair("ext_agent_host_id", &hote)
            .append_pair("response_type", "code")
            .append_pair("redirect_uri", &retour_adresse)
            .append_pair("scope", PORTEES)
            .append_pair("resource", RESSOURCE)
            .append_pair("state", &etat)
            .append_pair("nonce", &nonce)
            .append_pair("code_challenge_method", "S256")
            .append_pair("code_challenge", &defi);
        let adresse = format!("{}/api/accounts/authorize?{}", self.emetteur, parametres.finish());
        let moi = self.moi.clone();
        let minuterie = tokio::spawn(async move {
            tokio::time::sleep(DIX_MINUTES).await;
            if let Some(moi) = moi.upgrade() {
                let attend = moi
                    .etat()
                    .attente
                    .as_ref()
                    .is_some_and(|attente| attente.numero == numero);
                if attend {
                    moi.etat().erreur = Probleme::new(Code::ChatgptConnexionPasTerminee).texte();
                    moi.finir(false);
                }
            }
        })
        .abort_handle();
        {
            let mut tenu = self.etat();
            tenu.attente = Some(Attente {
                numero,
                etat,
                nonce,
                verifieur,
                retour_adresse,
                client,
                retour,
                minuterie,
                page: adresse.clone(),
                ouverte: Instant::now(),
            });
            tenu.erreur = String::new();
        }
        (self.ouvrir)(&adresse);
        Ok(json!({ "url": adresse }))
    }

    /// La connexion s'arrête : sa page ne l'écoute plus. `doucement` : une fois la page qui répond au navigateur
    /// partie.
    fn finir(&self, doucement: bool) {
        let attente = self.etat().attente.take();
        if let Some(attente) = attente {
            attente.minuterie.abort();
            attente.retour.fermer(doucement);
        }
    }

    pub fn annuler_la_connexion(&self) {
        self.finir(false);
    }

    async fn retour(&self, demande: retour::Demande, numero: u64) -> retour::Page {
        if demande.chemin != "/auth/callback" || !demande.get {
            return retour::Page::vide(404);
        }
        let attendue = {
            let etat = self.etat();
            etat.attente
                .as_ref()
                .filter(|attente| attente.numero == numero && demande.parametre("state") == Some(attente.etat.as_str()))
                .map(|attente| {
                    (
                        attente.client.clone(),
                        attente.verifieur.clone(),
                        attente.retour_adresse.clone(),
                        attente.nonce.clone(),
                    )
                })
        };
        let Some((client_attendu, verifieur, retour_adresse, nonce)) = attendue else {
            return retour::Page::message(400, &Probleme::new(Code::ConnexionPagePerimee).texte());
        };
        let page = match self
            .accepter(&demande, &client_attendu, &verifieur, &retour_adresse, &nonce)
            .await
        {
            Ok(forfait) => {
                let erreur = if forfait {
                    String::new()
                } else {
                    Probleme::new(Code::ChatgptForfaitNonAccepte).texte()
                };
                self.etat().erreur = erreur.clone();
                retour::Page::message(
                    200,
                    &if forfait {
                        Probleme::new(Code::ChatgptConnecte).texte()
                    } else {
                        erreur
                    },
                )
            }
            Err(probleme) => {
                let erreur = probleme.texte();
                self.etat().erreur = erreur.clone();
                retour::Page::message(400, &erreur)
            }
        };
        let encore = self
            .etat()
            .attente
            .as_ref()
            .is_some_and(|attente| attente.numero == numero);
        if encore {
            self.finir(true);
        }
        page
    }

    /// Le code échangé contre des jetons, le jeton d'identité vérifié, le compte gardé. Rend si l'usage de
    /// l'abonnement a été accepté.
    async fn accepter(
        &self,
        demande: &retour::Demande,
        client_attendu: &str,
        verifieur: &str,
        retour_adresse: &str,
        nonce: &str,
    ) -> Result<bool, Probleme> {
        if let Some(refus) = demande.parametre("error") {
            return Err(if refus == "access_denied" {
                Probleme::new(Code::ChatgptConnexionRefuseeDansLaPage)
            } else {
                Probleme::new(Code::ChatgptConnexionRefuseeAvec).avec("detail", court(refus))
            });
        }
        let Some(code) = demande.parametre("code").filter(|code| !code.is_empty()) else {
            return Err(Probleme::new(Code::ChatgptSansCode));
        };
        let donne = demande.parametre("client_id").filter(|client| !client.is_empty());
        // Reconnecté : le même enregistrement, jamais un autre à sa place.
        if client_attendu != "dynamic_agent_client" && donne.is_some_and(|donne| donne != client_attendu) {
            return Err(Probleme::new(Code::ChatgptAutreCompte));
        }
        let client = if client_attendu == "dynamic_agent_client" {
            donne.ok_or_else(|| Probleme::new(Code::ChatgptEnregistrementIncomplet))?
        } else {
            client_attendu
        };
        let jetons = self
            .jeton(&[
                ("grant_type", "authorization_code"),
                ("client_id", client),
                ("code", code),
                ("code_verifier", verifieur),
                ("redirect_uri", retour_adresse),
                ("resource", RESSOURCE),
            ])
            .await
            .map_err(|refus| refus.probleme)?;
        let identite = self.identite(jetons.get("id_token"), client, nonce).await?;
        let _tenu = self.renouvellement.lock().await;
        let fiche = self.fiche().await?;
        let sujet = identite.get("sub").cloned().unwrap_or(Value::Null);
        if fiche.get("subject").is_some_and(vrai)
            && fiche.get("client_id").and_then(Value::as_str) == Some(client)
            && fiche.get("subject") != Some(&sujet)
        {
            return Err(Probleme::new(Code::ChatgptAutreCompte));
        }
        let portees: Vec<String> = match jetons.get("scope") {
            None | Some(Value::Null) => Vec::new(),
            Some(portees) => chaine(portees)
                .split(super::js::blanc)
                .filter(|portee| !portee.is_empty())
                .map(str::to_string)
                .collect(),
        };
        let mut gardee = fiche;
        gardee.shift_remove("lapsed");
        gardee.extend(self.jetons_gardes(&jetons, &portees));
        gardee.insert(
            "email".into(),
            identite
                .get("email")
                .filter(|courriel| vrai(courriel))
                .cloned()
                .unwrap_or(json!("")),
        );
        gardee.insert("subject".into(), sujet);
        gardee.insert("client_id".into(), json!(client));
        self.garder(gardee).await?;
        Ok(portees.iter().any(|portee| portee == FORFAIT))
    }

    fn jetons_gardes(&self, jetons: &Value, portees: &[String]) -> Map<String, Value> {
        let maintenant = (self.maintenant)();
        let mut gardes = Map::new();
        if let Some(identite) = jetons.get("id_token").filter(|identite| vrai(identite)) {
            gardes.insert("id_token".into(), identite.clone());
        }
        gardes.insert(
            "access_token".into(),
            jetons.get("access_token").cloned().unwrap_or(Value::Null),
        );
        if let Some(renouvellement) = jetons
            .get("refresh_token")
            .filter(|renouvellement| vrai(renouvellement))
        {
            gardes.insert("refresh_token".into(), renouvellement.clone());
        }
        gardes.insert(
            "token_type".into(),
            jetons
                .get("token_type")
                .filter(|genre| vrai(genre))
                .cloned()
                .unwrap_or(json!("Bearer")),
        );
        let duree = jetons
            .get("expires_in")
            .and_then(|duree| match duree {
                Value::Number(nombre) => nombre.as_f64(),
                Value::String(texte) => texte.trim().parse().ok(),
                Value::Null | Value::Bool(_) | Value::Array(_) | Value::Object(_) => None,
            })
            .filter(|duree| *duree != 0.0 && duree.is_finite())
            .unwrap_or(3600.0);
        gardes.insert("expires_at".into(), json!(maintenant + (duree * 1000.0) as i64));
        gardes.insert("scopes".into(), json!(portees));
        gardes.insert("saved_at".into(), json!(iso(maintenant)));
        gardes
    }

    fn hote_connexion(&self) -> String {
        hote_de(&self.emetteur)
    }

    async fn jeton(&self, formulaire: &[(&str, &str)]) -> Result<Value, RefusDeJeton> {
        let hote = self.hote_connexion();
        let corps = url::form_urlencoded::Serializer::new(String::new())
            .extend_pairs(formulaire)
            .finish();
        let requete = moodix_net::client()?
            .post(format!("{}/api/accounts/oauth/token", self.emetteur))
            .header("Content-Type", "application/x-www-form-urlencoded")
            .body(corps);
        let lu = async {
            let reponse = reseau::envoyer(requete, &hote).await?;
            let statut = reponse.status();
            Ok((statut, reseau::texte(reponse).await))
        };
        let (statut, texte) = reseau::borne(lu, &Annulation::new(), Some(TRENTE_SECONDES), &hote)
            .await
            .map_err(|echec| RefusDeJeton::from(echec.probleme()))?;
        let corps = lire_json(&texte).filter(Value::is_object).unwrap_or_else(|| json!({}));
        if !statut.is_success() {
            // Son refus en un mot (« invalid_grant ») ou en objet ({ code, message }).
            let present = |valeur: Option<&Value>| valeur.filter(|valeur| !valeur.is_null()).map(chaine);
            let code = match corps.get("error") {
                Some(Value::String(code)) => code.clone(),
                erreur => present(erreur.and_then(|erreur| erreur.get("code")))
                    .or_else(|| present(corps.get("code")))
                    .unwrap_or_default(),
            };
            let dit = present(corps.get("error_description"))
                .or_else(|| present(corps.get("error").and_then(|erreur| erreur.get("message"))))
                .or_else(|| present(corps.get("message")))
                .unwrap_or_default();
            let ensemble = [code.as_str(), dit.as_str()]
                .into_iter()
                .filter(|partie| !partie.is_empty())
                .collect::<Vec<_>>()
                .join(" : ");
            let ensemble = if ensemble.is_empty() {
                statut.as_u16().to_string()
            } else {
                ensemble
            };
            return Err(RefusDeJeton {
                probleme: Probleme::new(Code::ChatgptRefuseLaConnexion).avec("detail", court(&ensemble)),
                code,
            });
        }
        if !corps.get("access_token").is_some_and(Value::is_string) {
            return Err(Probleme::new(Code::ChatgptSansJetonDAcces).into());
        }
        Ok(corps)
    }

    async fn configuration(&self) -> Result<Value, Probleme> {
        let mut decouverte = self.decouverte.lock().await;
        if let Some(lue) = &*decouverte {
            return Ok(lue.clone());
        }
        let hote = self.hote_connexion();
        let requete = moodix_net::client()?.get(format!("{}/.well-known/openid-configuration", self.emetteur));
        let lu = async {
            let reponse = reseau::envoyer(requete, &hote).await?;
            if !reponse.status().is_success() {
                return Err(Echec::dit(Probleme::new(Code::ChatgptConfigurationIllisible)));
            }
            Ok(reseau::texte(reponse).await)
        };
        let texte = reseau::borne(lu, &Annulation::new(), Some(TRENTE_SECONDES), &hote)
            .await
            .map_err(Echec::probleme)?;
        let lue = lire_json(&texte).ok_or_else(|| Probleme::new(Code::ChatgptConfigurationIllisible))?;
        *decouverte = Some(lue.clone());
        Ok(lue)
    }

    /// Le jeton d'identité vérifié : sa signature contre les clés publiées, son émetteur, son public, son heure,
    /// son nonce.
    async fn identite(&self, jeton: Option<&Value>, client: &str, nonce: &str) -> Result<Value, Probleme> {
        let parties: Vec<&str> = jeton
            .and_then(Value::as_str)
            .map(|jeton| jeton.split('.').collect())
            .unwrap_or_default();
        let [tete, corps, signature] = parties.as_slice() else {
            return Err(Probleme::new(Code::ChatgptSansJetonDIdentite));
        };
        let lire = |partie: &str| de_base64url(partie).and_then(|octets| serde_json::from_slice::<Value>(&octets).ok());
        let (Some(entete), Some(revendications)) = (lire(tete), lire(corps)) else {
            return Err(Probleme::new(Code::ChatgptJetonDIdentiteIllisible));
        };
        let configuration = self.configuration().await?;
        let adresse_des_cles = configuration
            .get("jwks_uri")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let hote = self.hote_connexion();
        let requete = moodix_net::client()?.get(adresse_des_cles);
        let lu = async {
            let reponse = reseau::envoyer(requete, &hote).await?;
            Ok(reseau::texte(reponse).await)
        };
        let texte = reseau::borne(lu, &Annulation::new(), Some(TRENTE_SECONDES), &hote)
            .await
            .map_err(Echec::probleme)?;
        let cles = lire_json(&texte)
            .and_then(|lues| lues.get("keys").and_then(Value::as_array).cloned())
            .unwrap_or_default();
        let kid = entete.get("kid");
        let cle = cles
            .iter()
            .find(|cle| cle.get("kid") == kid)
            .or_else(|| if cles.len() == 1 { cles.first() } else { None })
            .ok_or_else(|| Probleme::new(Code::ChatgptCleDeSignatureIntrouvable))?;
        let signe = format!("{tete}.{corps}");
        let bonne = de_base64url(signature).is_some_and(|signature| {
            verifier(
                entete.get("alg").and_then(Value::as_str),
                cle,
                signe.as_bytes(),
                &signature,
            )
        });
        let public = match revendications.get("aud") {
            Some(Value::Array(publics)) => publics.contains(&json!(client)),
            Some(public) => public == &json!(client),
            None => false,
        };
        let expire = revendications
            .get("exp")
            .and_then(Value::as_f64)
            .is_some_and(|fin| fin * 1000.0 > ((self.maintenant)() - 60_000) as f64);
        let valable = bonne
            && revendications.get("iss") == Some(&json!(self.emetteur))
            && public
            && expire
            && revendications.get("nonce") == Some(&json!(nonce))
            && revendications.get("sub").is_some_and(Value::is_string);
        if !valable {
            return Err(Probleme::new(Code::ChatgptJetonDIdentiteInvalide));
        }
        Ok(revendications)
    }

    /// Le jeton d'accès, renouvelé peu avant sa fin ; un renouvellement à la fois. `refuse` : celui qu'un service
    /// vient de refuser (révoqué, renouvelé ailleurs), à renouveler même s'il n'est pas à sa fin.
    async fn acces(&self, refuse: Option<&str>) -> Result<String, Echec> {
        let fiche = self.fiche().await?;
        let acces = fiche.get("access_token").filter(|acces| vrai(acces)).map(chaine);
        let Some(acces) = acces else {
            return Err(sans_session(&fiche));
        };
        if refuse.is_none() && self.encore_bon(&fiche) {
            return Ok(acces);
        }
        if !fiche.get("refresh_token").is_some_and(vrai) {
            return Err(Echec::perdu(Probleme::new(Code::ChatgptConnexionExpiree)));
        }
        // Dans sa propre tâche : un jeton de renouvellement ne sert qu'une fois, et « Arrêter » lâche cette demande. Le
        // nouveau, qu'OpenAI a déjà donné, était perdu, et la session avec lui.
        let moi = self
            .moi
            .upgrade()
            .ok_or_else(|| Probleme::new(Code::ApplicationFermeture))?;
        tokio::spawn(async move { moi.renouveler(&acces).await })
            .await
            .map_err(Probleme::interne)?
    }

    fn encore_bon(&self, fiche: &Map<String, Value>) -> bool {
        fiche
            .get("expires_at")
            .and_then(Value::as_f64)
            .is_some_and(|fin| fin > ((self.maintenant)() + 120_000) as f64)
    }

    /// Un jeton neuf à la place d'`acces`, gardé avant d'être rendu.
    async fn renouveler(&self, acces: &str) -> Result<String, Echec> {
        let _tenu = self.renouvellement.lock().await;
        let fiche = self.fiche().await?;
        // Pendant l'attente : renouvelé par une autre demande, le nouveau sert ; déconnecté, plus rien à renouveler.
        let Some(garde) = fiche.get("access_token").filter(|garde| vrai(garde)).map(chaine) else {
            return Err(sans_session(&fiche));
        };
        if garde != acces && self.encore_bon(&fiche) {
            return Ok(garde);
        }
        let client = fiche.get("client_id").map(chaine).unwrap_or_else(|| "undefined".into());
        let renouvellement = fiche.get("refresh_token").map(chaine).unwrap_or_default();
        let jetons = self
            .jeton(&[
                ("grant_type", "refresh_token"),
                ("client_id", &client),
                ("refresh_token", &renouvellement),
                ("resource", RESSOURCE),
            ])
            .await;
        match jetons {
            Ok(jetons) => {
                let portees: Vec<String> = match jetons.get("scope").filter(|portees| vrai(portees)) {
                    Some(portees) => chaine(portees)
                        .split(super::js::blanc)
                        .filter(|portee| !portee.is_empty())
                        .map(str::to_string)
                        .collect(),
                    None => fiche
                        .get("scopes")
                        .and_then(Value::as_array)
                        .map(|portees| portees.iter().map(chaine).collect())
                        .unwrap_or_default(),
                };
                let mut gardee = self.fiche().await?;
                gardee.extend(self.jetons_gardes(&jetons, &portees));
                self.garder(gardee).await?;
                Ok(jetons.get("access_token").map(chaine).unwrap_or_default())
            }
            Err(refus) => {
                let pour_de_bon = [
                    "invalid_grant",
                    "invalid_refresh_token",
                    "token_expired",
                    "refresh_token_",
                ]
                .iter()
                .any(|motif| refus.code.contains(motif));
                if !pour_de_bon {
                    return Err(Echec::dit(refus.probleme));
                }
                // Un renouvellement refusé pour de bon : les jetons partent, l'enregistrement reste pour la prochaine
                // connexion, et les réglages le disent (`expired`).
                let mut gardee = self.fiche().await?;
                for cle in ["access_token", "refresh_token", "id_token", "expires_at"] {
                    gardee.shift_remove(cle);
                }
                gardee.insert("lapsed".into(), json!(true));
                self.garder(gardee).await?;
                Err(Echec::perdu(Probleme::new(Code::ChatgptConnexionExpiree)))
            }
        }
    }

    /// Les modèles du compte, pour en choisir un : `[{ id, name, efforts, vision }]`.
    pub async fn modeles(&self, annulation: &Annulation) -> Result<Vec<ModeleOffert>, Echec> {
        let hote = hote_de(&self.api);
        let jeton = self.acces(None).await?;
        let requete = moodix_net::client()?
            .get(format!("{}/models", self.api))
            .bearer_auth(jeton);
        let lu = async {
            let reponse = reseau::envoyer(requete, &hote).await?;
            let statut = reponse.status();
            Ok((statut, reseau::texte(reponse).await))
        };
        let (statut, texte) = reseau::borne(lu, annulation, Some(TRENTE_SECONDES), &hote).await?;
        if !statut.is_success() {
            return Err(refus_chatgpt(statut.as_u16(), &json!(texte)));
        }
        let liste = lire_json(&texte).unwrap_or_else(|| json!({}));
        let elements = match (liste.get("models"), liste.get("data")) {
            (Some(Value::Array(elements)), _) | (_, Some(Value::Array(elements))) => elements.clone(),
            _ => Vec::new(),
        };
        let present = |element: &Value, cle: &str| element.get(cle).filter(|valeur| !valeur.is_null()).cloned();
        Ok(elements
            .iter()
            .filter(|element| match element.get("visibility") {
                None => true,
                Some(visibilite) => !vrai(visibilite) || visibilite == &json!("list"),
            })
            .filter_map(|element| {
                let id = present(element, "slug").or_else(|| present(element, "id"))?;
                let Value::String(id) = id else { return None };
                let nom = present(element, "display_name")
                    .or_else(|| present(element, "slug"))
                    .or_else(|| present(element, "id"))
                    .map(|nom| chaine(&nom))
                    .unwrap_or_default();
                // Les forces qu'il prend, quand sa liste les dit (`supported_reasoning_levels`).
                let efforts = element
                    .get("supported_reasoning_levels")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(|niveau| match niveau {
                        Value::String(niveau) => Some(niveau.as_str()),
                        autre @ (Value::Null
                        | Value::Bool(_)
                        | Value::Number(_)
                        | Value::Array(_)
                        | Value::Object(_)) => autre.get("effort").and_then(Value::as_str),
                    })
                    .filter(|niveau| {
                        (1..=16).contains(&niveau.len()) && niveau.bytes().all(|octet| octet.is_ascii_lowercase())
                    })
                    .map(str::to_string)
                    .collect();
                let vision = match element.get("input_modalities") {
                    Some(Value::Array(modalites)) => modalites.contains(&json!("image")),
                    Some(_) | None => true,
                };
                Some(ModeleOffert {
                    id,
                    nom,
                    efforts,
                    vision: Some(vision),
                    contexte: None,
                })
            })
            .collect())
    }

    /// Se déconnecte : la session renouvelable révoquée chez OpenAI quand c'est possible, les jetons retirés ici.
    pub async fn se_deconnecter(&self) -> Result<Value, Probleme> {
        self.finir(false);
        let _tenu = self.renouvellement.lock().await;
        let fiche = self.fiche().await?;
        let renouvellement = fiche
            .get("refresh_token")
            .filter(|renouvellement| vrai(renouvellement))
            .map(chaine);
        let revoque = match &renouvellement {
            None => true,
            Some(renouvellement) => {
                let client = fiche.get("client_id").map(chaine).unwrap_or_else(|| "undefined".into());
                self.revoquer(renouvellement, &client).await
            }
        };
        // Déconnecté : le compte part avec ses jetons (un autre peut se connecter ensuite, enregistré à nouveau) ;
        // cet ordinateur garde son identifiant.
        let mut gardee = fiche;
        for cle in [
            "access_token",
            "refresh_token",
            "id_token",
            "expires_at",
            "scopes",
            "email",
            "subject",
            "client_id",
            "lapsed",
        ] {
            gardee.shift_remove(cle);
        }
        self.garder(gardee).await?;
        self.etat().erreur = String::new();
        Ok(json!({ "revoked": revoque }))
    }

    async fn revoquer(&self, renouvellement: &str, client: &str) -> bool {
        let Ok(configuration) = self.configuration().await else {
            return false;
        };
        let Some(adresse) = configuration.get("revocation_endpoint").and_then(Value::as_str) else {
            return false;
        };
        let corps = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("token", renouvellement)
            .append_pair("token_type_hint", "refresh_token")
            .append_pair("client_id", client)
            .finish();
        let Ok(client_http) = moodix_net::client() else {
            return false;
        };
        let requete = client_http
            .post(adresse)
            .header("Content-Type", "application/x-www-form-urlencoded")
            .body(corps);
        let hote = self.hote_connexion();
        let envoi = async { reseau::envoyer(requete, &hote).await };
        reseau::borne(envoi, &Annulation::new(), Some(TRENTE_SECONDES), &hote)
            .await
            .is_ok_and(|reponse| reponse.status().is_success())
    }

    /// Demande au modèle avec l'abonnement du compte : `corps` comme les « chat completions » le prennent,
    /// répondu comme elles.
    pub async fn repondre(
        &self,
        corps: &Value,
        reglage: &Reglage,
        breve: bool,
        annulation: &Annulation,
    ) -> Result<Reponse, Echec> {
        let hote = hote_de(&self.api);
        let adresse = format!("{}/responses", self.api);
        let client = moodix_net::client()?;
        let envoyer = |requete: &Value, jeton: String| {
            reseau::envoyer(
                client
                    .post(&adresse)
                    .header("Content-Type", "application/json")
                    .bearer_auth(jeton)
                    .body(moodix_agent::json::ecrire(requete)),
                &hote,
            )
        };
        let travail = async {
            let mut requete = requete_responses(corps, &reglage.modele, &reglage.effort, &reglage.rapide, breve);
            let jeton = self.acces(None).await?;
            let mut reponse = envoyer(&requete, jeton.clone()).await?;
            // Refusé avant son heure (révoqué, renouvelé ailleurs) : renouvelé une fois.
            if reponse.status().as_u16() == 401 {
                let jeton = self.acces(Some(&jeton)).await?;
                reponse = envoyer(&requete, jeton).await?;
            }
            // Un modèle qui ne prend ni la force de sa réflexion ni le choix de ses outils : une fois sans.
            if reponse.status().as_u16() == 400 {
                let dit = reseau::texte(reponse).await;
                let allegee = requete_allegee(&requete);
                if super::js::meme_json(&allegee, &requete) {
                    return Err(refus_chatgpt(400, &json!(dit)));
                }
                requete = allegee;
                reponse = envoyer(&requete, self.acces(None).await?).await?;
            }
            if !reponse.status().is_success() {
                let statut = reponse.status().as_u16();
                return Err(refus_chatgpt(statut, &json!(reseau::texte(reponse).await)));
            }
            Ok(reponse)
        };
        let reponse = reseau::borne(travail, annulation, None, &hote).await?;
        let flux = morceaux(
            LecteurSse::new(reponse, Some(TRAME_MAX)),
            plusieurs_appels(corps),
            annulation.clone(),
        );
        if vrai_de(corps, "stream") {
            Ok(Reponse::Flux(flux))
        } else {
            Ok(Reponse::Entiere(flux::entiere(flux).await?))
        }
    }

    pub fn fermer(&self) {
        self.finir(false);
    }
}

/// Aucun jeton d'accès : une session finie d'elle-même le dit jusqu'à une connexion ou une déconnexion.
fn sans_session(fiche: &Map<String, Value>) -> Echec {
    let code = if fiche.get("lapsed") == Some(&Value::Bool(true)) {
        Code::ChatgptConnexionExpiree
    } else {
        Code::ChatgptConnectezVous
    };
    Echec::perdu(Probleme::new(code))
}

/// Le modèle et la force d'une connexion ChatGPT, et la plus faible force que son modèle prend (un tour rapide).
#[derive(Debug, Clone, Default)]
pub struct Reglage {
    pub modele: String,
    pub effort: String,
    pub rapide: String,
}

/// La signature d'un jeton, vérifiée avec la clé publiée (RS256 ou ES256).
pub(crate) fn verifier(algorithme: Option<&str>, cle: &Value, donnees: &[u8], signature: &[u8]) -> bool {
    let octets = |nom: &str| cle.get(nom).and_then(Value::as_str).and_then(de_base64url);
    match algorithme {
        Some("RS256") => match (octets("n"), octets("e")) {
            (Some(n), Some(e)) => RsaPublicKeyComponents { n, e }
                .verify(&signature::RSA_PKCS1_2048_8192_SHA256, donnees, signature)
                .is_ok(),
            _ => false,
        },
        Some("ES256") => match (octets("x"), octets("y")) {
            (Some(x), Some(y)) => {
                let mut point = vec![4u8];
                point.extend(x);
                point.extend(y);
                UnparsedPublicKey::new(&signature::ECDSA_P256_SHA256_FIXED, point)
                    .verify(donnees, signature)
                    .is_ok()
            }
            _ => false,
        },
        Some(_) | None => false,
    }
}

/// `new Date(ms).toISOString()`.
fn iso(millisecondes: i64) -> String {
    let Ok(date) = time::OffsetDateTime::from_unix_timestamp_nanos(i128::from(millisecondes) * 1_000_000) else {
        return String::new();
    };
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        date.year(),
        u8::from(date.month()),
        date.day(),
        date.hour(),
        date.minute(),
        date.second(),
        date.millisecond()
    )
}

#[cfg(test)]
mod essais_internes {
    use super::*;

    #[test]
    fn la_date_comme_to_iso_string() {
        assert_eq!(iso(1_781_517_600_123), "2026-06-15T10:00:00.123Z");
    }
}
