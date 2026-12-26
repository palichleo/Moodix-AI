//! Un service « compatible OpenAI » (OpenRouter, Mistral, Ollama, « Autre service ») : la demande sans ce que seul
//! llama.cpp connaît, allégée tant que le service refuse un champ qu'il ne connaît pas, sa réponse lue comme celle de
//! llama.cpp, ses refus dits à l'utilisateur (`lib/chat-model.mjs`).

use std::sync::LazyLock;

use axolithe_core::{Annulation, Code, Probleme};
use futures_util::stream;
use regex::Regex;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

use super::connexions::{AvecCle, hote_de};
use super::flux::{Flux, Morceau};
use super::js::{chaine, court, entier_sur, lire_json, plusieurs_appels, sans_blancs, texte_du_contenu, vrai, vrai_de};
use super::reseau::{self, LecteurSse, Lu, TRENTE_SECONDES};
use super::{Compte, Echec, Precision, Reponse};

/// La plus longue réponse demandée à côté de la conversation (son nom, quelques mots) : de quoi faire la courte
/// réflexion que certains modèles ne savent pas sauter, qui compte dedans, et rien de plus.
pub const BREF: u64 = 400;

/// Ce que `obj?.cle` donne, `undefined` compris.
fn champ<'a>(objet: &'a Value, cle: &str) -> Option<&'a Value> {
    objet.get(cle)
}

/// La demande pour un service : les champs de llama.cpp retirés (son gabarit, sa façon de dire la réflexion,
/// `top_k`), le modèle de la connexion nommé, la réflexion gardée par la conversation laissée hors de ce qui est
/// renvoyé. Quelques services veulent leur propre mot pour un champ.
pub fn corps_distant(corps: &Value, connexion: &AvecCle, breve: bool) -> Value {
    let champs = &connexion.connexion.champs;
    let Value::Object(objet) = corps else {
        return corps.clone();
    };
    let reflexion_coupee = objet
        .get("chat_template_kwargs")
        .and_then(|kwargs| kwargs.get("enable_thinking"))
        == Some(&Value::Bool(false));
    let mut resultat = objet.clone();
    for cle in [
        "reasoning_format",
        "reasoning_budget_tokens",
        "timings_per_token",
        "return_progress",
        "chat_template_kwargs",
        "top_k",
        "model",
        "thinking",
    ] {
        resultat.shift_remove(cle);
    }
    if let Some(Value::Array(messages)) = resultat.get_mut("messages") {
        for message in messages.iter_mut() {
            if let Value::Object(message) = message {
                message.shift_remove("reasoning_content");
            }
        }
        // Une réponse arrêtée avant ses mots n'a plus rien à dire, et Mistral refuse un message vide : comme à ChatGPT et à
        // Claude, elle n'est pas renvoyée.
        messages.retain(|message| {
            message.get("role") != Some(&json!("assistant"))
                || message.get("tool_calls").is_some_and(vrai)
                || !sans_blancs(&texte_du_contenu(message.get("content"))).is_empty()
        });
        identifiants_du_service(messages, &champs.preset);
    }
    resultat.insert("model".into(), json!(champs.modele));
    // La plus longue réponse du modèle local n'est pas une limite pour un modèle distant, qui peut réfléchir dedans.
    resultat.shift_remove("max_tokens");
    // Quelques mots demandés à côté de la conversation : une réponse courte, sous le nom qu'OpenAI donne à cette
    // limite désormais (ses modèles qui réfléchissent refusent l'ancien).
    if breve {
        let nom = if champs.preset == "openai" {
            "max_completion_tokens"
        } else {
            "max_tokens"
        };
        resultat.insert(nom.into(), json!(BREF));
    }
    // Ses modèles qui réfléchissent refusent une température ou un top_p à eux : ceux du service alors.
    if champs.preset == "openai" {
        resultat.shift_remove("temperature");
        resultat.shift_remove("top_p");
    }
    // Mistral refuse tout champ qu'il ne connaît pas.
    if champs.preset == "mistral" {
        resultat.shift_remove("stream_options");
    }
    // La force choisie dans la barre du chat, la plus faible pour une décision rapide ; pour une demande brève,
    // aucune réflexion (« none », qu'OpenRouter prend pour un modèle qui réfléchit) : elle compterait dans la courte
    // réponse demandée.
    let effort = if breve && !champs.effort.is_empty() {
        "none"
    } else if reflexion_coupee && !champs.effort.is_empty() {
        "low"
    } else {
        champs.effort.as_str()
    };
    if !effort.is_empty() && champs.preset == "openrouter" {
        resultat.insert("reasoning".into(), json!({ "effort": effort }));
    }
    Value::Object(resultat)
}

/// La même demande avec seulement ce que tout service prend : sa forme la plus légère (niveau 2).
pub fn corps_minimal(corps: &Value) -> Value {
    let mut minimal = Map::new();
    for cle in ["model", "messages", "stream", "tools", "tool_choice"] {
        if let Some(valeur) = corps.get(cle) {
            minimal.insert(cle.into(), valeur.clone());
        }
    }
    Value::Object(minimal)
}

/// Une demande aussi légère que `niveau` le dit : 0 entière ; 1 sans les champs qu'un service peut ne pas
/// connaître (température, top_p, stream_options), la force et un appel à la fois gardés ; 2 sa forme la plus
/// légère (la force n'est plus envoyée).
pub fn corps_allege(corps: &Value, niveau: u8) -> Value {
    match niveau {
        0 => corps.clone(),
        1 => {
            let mut allege = corps.clone();
            if let Value::Object(objet) = &mut allege {
                for cle in ["temperature", "top_p", "stream_options"] {
                    objet.shift_remove(cle);
                }
            }
            allege
        }
        _ => corps_minimal(corps),
    }
}

/// Ce qu'un service dit d'un refus, dans ses mots quand il en donne.
pub fn detail_du_service(dit: &Value) -> String {
    let corps = match dit {
        Value::String(texte) => match lire_json(texte) {
            Some(lu) => lu,
            None => return court(texte),
        },
        autre @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_)) => autre.clone(),
    };
    if let Value::String(texte) = &corps {
        return court(texte);
    }
    let erreur = champ(&corps, "error");
    let message = erreur.and_then(|erreur| champ(erreur, "message"));
    let brut = erreur.and_then(|erreur| erreur.pointer("/metadata/raw"));
    let present = |valeur: Option<&Value>| valeur.filter(|valeur| !valeur.is_null()).cloned();
    let trouve = present(message)
        .or_else(|| present(brut))
        .or_else(|| erreur.filter(|erreur| erreur.is_string()).cloned())
        .or_else(|| present(champ(&corps, "message")))
        .or_else(|| match champ(&corps, "detail") {
            Some(Value::String(texte)) => Some(json!(texte)),
            Some(detail) => present(detail.pointer("/0/msg")),
            None => None,
        });
    match trouve {
        Some(trouve) if vrai(&trouve) => court(&chaine(&trouve)),
        Some(_) | None => String::new(),
    }
}

/// Si un refus dit que quelque chose (`quoi`, des mots séparés par `|`) n'est pas pris : « does not support tool
/// use », « tools are not supported », « no endpoints found that support tool use ».
fn ne_prend_pas(detail: &str, quoi: &str) -> bool {
    let chose = format!("(?:{quoi})");
    let motif = format!(
        r"(?i)(?:not|n't|no (?:endpoints?|providers?) found that)\s+(?:\w+\s+){{0,2}}supports?\s+(?:\w+\s+){{0,2}}{chose}\b|\b{chose}\s+(?:\w+\s+){{0,2}}(?:is|are)\s+not\s+(?:supported|available)|\bunsupported\s+(?:\w+\s+){{0,1}}{chose}\b"
    );
    Regex::new(&motif).is_ok_and(|motif| motif.is_match(detail))
}

/// Un texte renvoyé par un service, sans la clé qu'on lui a donnée (un intermédiaire peut la répéter).
pub fn masque(texte: &str, cle: &str) -> String {
    if cle.chars().count() >= 8 {
        texte.replace(cle, "••••")
    } else {
        texte.to_string()
    }
}

/// Le refus d'un service, dit à l'utilisateur : la clé, le modèle, le crédit, le quota, ce que le modèle ne sait
/// pas prendre (outils, images), une panne. Toujours un 502 pour la page (jamais 401 : elle le prendrait pour sa
/// propre clé).
pub fn refus_du_service(statut: u16, dit: &Value, hote: &str, modele: &str) -> Probleme {
    let detail = detail_du_service(dit);
    let entre = if detail.is_empty() {
        String::new()
    } else {
        format!(" ({detail})")
    };
    let probleme = |code: Code| {
        Probleme::new(code)
            .avec("hote", hote)
            .avec("modele", modele)
            .avec("statut", statut)
            .avec("detail", &entre)
    };
    // Ce que le modèle ne sait pas faire du tout, dit seulement sur les refus qui le disent.
    let capacite = matches!(statut, 400 | 404 | 415 | 422);
    if capacite && ne_prend_pas(&detail, "tool|tools|tool use|tool calling|function calling|functions") {
        return probleme(Code::DistantSansOutils);
    }
    if capacite && ne_prend_pas(&detail, "image|images|image input|vision|multimodal input") {
        return probleme(Code::DistantSansImages);
    }
    static CLE: LazyLock<Option<Regex>> = LazyLock::new(|| Regex::new("(?i)key|token|auth").ok());
    static MODELE: LazyLock<Option<Regex>> = LazyLock::new(|| Regex::new("(?i)model").ok());
    let dit_par = |motif: &LazyLock<Option<Regex>>| motif.as_ref().is_some_and(|motif| motif.is_match(&detail));
    match statut {
        401 => probleme(Code::DistantCleRefusee),
        403 if dit_par(&CLE) => probleme(Code::DistantCleRefusee),
        403 => probleme(Code::DistantAccesRefuse),
        402 => probleme(Code::DistantCreditEpuise),
        404 if dit_par(&MODELE) || detail.is_empty() => probleme(Code::DistantModeleInconnu),
        404 => probleme(Code::DistantAdresseIntrouvable),
        429 => probleme(Code::DistantLimiteAtteinte),
        500.. => probleme(Code::DistantPanne),
        _ => probleme(Code::DistantRefuse),
    }
}

/// Un identifiant d'appel gardé d'un autre service, tel que celui-ci le prend : `max` caractères au plus, et seulement
/// des lettres et des chiffres, `max` exactement, quand il est `strict` (Mistral). Le même donne toujours le même.
pub fn id_pour_le_service(id: &str, max: usize, strict: bool) -> String {
    let bon = if strict {
        id.len() == max && id.bytes().all(|octet| octet.is_ascii_alphanumeric())
    } else {
        id.len() <= max
    };
    if bon {
        return id.to_string();
    }
    const SIGNES: &[u8; 62] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    Sha256::digest(id.as_bytes())
        .iter()
        .take(max)
        .map(|octet| char::from(SIGNES[usize::from(*octet) % SIGNES.len()]))
        .collect()
}

/// Les identifiants des appels et de leurs résultats, comme `preset` les prend.
fn identifiants_du_service(messages: &mut [Value], preset: &str) {
    let (max, strict) = match preset {
        "mistral" => (9, true),
        "openai" => (40, false),
        _ => return,
    };
    let refaire = |id: Option<&mut Value>| {
        if let Some(Value::String(id)) = id {
            *id = id_pour_le_service(id, max, strict);
        }
    };
    for message in messages {
        refaire(message.get_mut("tool_call_id"));
        for appel in message
            .get_mut("tool_calls")
            .and_then(Value::as_array_mut)
            .into_iter()
            .flatten()
        {
            refaire(appel.get_mut("id"));
        }
    }
}

/// Un identifiant d'appel tel que l'historique d'Axolithe le garde (certains services écrivent `functions.x:0`) :
/// chaque unité UTF-16 hors de `[-A-Za-z0-9_]` devient `_`, 128 au plus.
pub fn id_d_appel(id: &str) -> String {
    let mut propre = String::new();
    for c in id.chars() {
        if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
            propre.push(c);
        } else {
            for _ in 0..c.len_utf16() {
                propre.push('_');
            }
        }
    }
    propre.truncate(128);
    propre
}

/// Un appel d'une réponse, tel que le service l'a commencé. Sa place dans la liste est son rang.
#[derive(Debug, Default)]
struct AppelOuvert {
    /// Son identifiant, tel que le service l'écrit.
    id: Option<String>,
    /// L'indice que le service lui donne.
    indice: Option<i64>,
    nomme: bool,
    arguments: String,
}

/// Où en sont les appels d'outil d'une réponse, d'un morceau au suivant. `plusieurs` : tous passent, chacun avec son
/// rang ; sinon le premier seulement.
#[derive(Debug, Default)]
pub struct EtatDesAppels {
    plusieurs: bool,
    ouverts: Vec<AppelOuvert>,
    /// Celui de la dernière partie lue.
    courant: Option<usize>,
}

impl EtatDesAppels {
    pub fn new(plusieurs: bool) -> Self {
        EtatDesAppels {
            plusieurs,
            ..EtatDesAppels::default()
        }
    }

    /// À quel appel une partie appartient, ouvert si c'est un nouveau. Son identifiant le dit d'abord, puis son
    /// indice ; sans l'un ni l'autre, elle suit celle d'avant. Certains services mettent tous leurs appels au même
    /// indice, ou sans identifiant : un nouveau nom ouvre un appel quand celui d'avant est entier, ou déjà lu dans
    /// ce morceau (`lus`).
    fn rang(&mut self, partie: &Value, lus: &[usize]) -> usize {
        let id = partie.get("id").filter(|id| vrai(id)).map(chaine);
        let indice = entier_sur(partie.get("index"));
        let fonction = partie.get("function");
        let nomme = fonction
            .and_then(|fonction| fonction.get("name"))
            .and_then(Value::as_str)
            .is_some_and(|nom| !nom.is_empty());
        let meme_indice = |sien: Option<i64>| indice.is_none() || sien.is_none() || sien == indice;
        let connu = id
            .as_ref()
            .and_then(|id| {
                self.ouverts
                    .iter()
                    .rposition(|appel| appel.id.as_ref() == Some(id) && meme_indice(appel.indice))
            })
            .or_else(|| match indice {
                Some(_) => self.ouverts.iter().rposition(|appel| appel.indice == indice),
                None if id.is_none() => self.courant,
                None => None,
            })
            .filter(|rang| {
                let appel = &self.ouverts[*rang];
                match (&id, &appel.id) {
                    (Some(id), Some(sien)) if id == sien => true,
                    // Un autre identifiant : un autre appel, sauf une suite sans nom (un identifiant par morceau).
                    (Some(_), Some(_)) => appel.nomme && !nomme,
                    (Some(_), None) => !(appel.nomme && nomme),
                    (None, _) => !(appel.nomme && nomme && (lus.contains(rang) || entier(&appel.arguments))),
                }
            });
        let rang = connu.unwrap_or_else(|| {
            self.ouverts.push(AppelOuvert::default());
            self.ouverts.len() - 1
        });
        let appel = &mut self.ouverts[rang];
        appel.id = appel.id.take().or(id);
        appel.indice = appel.indice.or(indice);
        appel.nomme |= nomme;
        if let Some(arguments) = fonction
            .and_then(|fonction| fonction.get("arguments"))
            .and_then(Value::as_str)
        {
            appel.arguments.push_str(arguments);
        }
        self.courant = Some(rang);
        rang
    }

    /// Les parties d'un morceau comme la boucle les lit : le rang de leur appel et son identifiant.
    fn parties(&mut self, parties: Vec<Value>) -> Vec<Value> {
        let mut lus = Vec::new();
        let mut gardees = Vec::new();
        for partie in parties {
            let rang = self.rang(&partie, &lus);
            lus.push(rang);
            if rang > 0 && !self.plusieurs {
                continue;
            }
            let mut gardee = match partie {
                Value::Object(objet) => objet,
                Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) => Map::new(),
            };
            gardee.insert("index".into(), json!(rang));
            if gardee.get("id").is_some_and(vrai)
                && let Some(id) = &self.ouverts[rang].id
            {
                gardee.insert("id".into(), json!(id_d_appel(id)));
            }
            gardees.push(Value::Object(gardee));
        }
        gardees
    }

    /// Les appels venus sans identifiant en reçoivent un à la fin (l'historique garde un appel par lui).
    fn identifiants_manquants(&mut self) -> Vec<Value> {
        let passes = if self.plusieurs { self.ouverts.len() } else { 1 };
        let mut donnes = Vec::new();
        for (rang, appel) in self.ouverts.iter_mut().take(passes).enumerate() {
            if appel.id.is_none() {
                let id = format!("call_{}", &uuid::Uuid::new_v4().simple().to_string()[..24]);
                appel.id = Some(id.clone());
                donnes.push(json!({ "index": rang, "id": id }));
            }
        }
        donnes
    }
}

/// Des arguments écrits en entier : un objet JSON.
fn entier(arguments: &str) -> bool {
    lire_json(arguments).is_some_and(|lu| lu.is_object())
}

/// Le texte d'un contenu donné en liste (Mistral : sa réflexion dedans).
fn parties_du_contenu(parties: &[Value]) -> (String, String) {
    let mut texte = String::new();
    let mut pensee = String::new();
    for partie in parties {
        match partie {
            Value::String(mots) => texte.push_str(mots),
            Value::Object(_) => match partie.get("type").and_then(Value::as_str) {
                Some("text") => {
                    if let Some(mots) = partie.get("text").filter(|mots| !mots.is_null()) {
                        texte.push_str(&chaine(mots));
                    }
                }
                Some("thinking") => {
                    let liste = match partie.get("thinking") {
                        Some(Value::Array(liste)) => liste.clone(),
                        Some(autre) => vec![autre.clone()],
                        None => vec![Value::Null],
                    };
                    for element in liste {
                        match element {
                            Value::String(mots) => pensee.push_str(&mots),
                            Value::Null => {}
                            autre @ (Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_)) => {
                                match autre.get("text") {
                                    Some(Value::Null) | None => {}
                                    Some(mots) => pensee.push_str(&chaine(mots)),
                                }
                            }
                        }
                    }
                }
                Some(_) | None => {}
            },
            Value::Null | Value::Bool(_) | Value::Number(_) | Value::Array(_) => {}
        }
    }
    (texte, pensee)
}

/// L'erreur qu'un corps JSON dit (`{ error }`), s'il en dit une.
fn erreur_de(corps: &str) -> Option<Value> {
    lire_json(corps)?.get("error").filter(|erreur| vrai(erreur)).cloned()
}

/// `{hote} a interrompu la réponse : …`, avec ce que le service dit de son erreur.
fn interrompu(erreur: &Value, hote: &str) -> Probleme {
    let detail = detail_du_service(&json!({ "error": erreur }));
    let detail = if detail.is_empty() {
        "erreur sans détail.".to_string()
    } else {
        detail
    };
    Probleme::new(Code::DistantInterrompu)
        .avec("hote", hote)
        .avec("detail", detail)
}

/// Un événement d'un service tel que le chat le lit : la réflexion nommée `reasoning_content` quel que soit son nom
/// là-bas, un contenu en liste fait texte, les appels d'outil chacun à son rang (`EtatDesAppels`), leurs identifiants
/// faits de ceux que l'historique garde, une erreur dite à l'utilisateur.
pub fn evenement_normalise(evenement: Value, hote: &str, etat: &mut EtatDesAppels) -> Value {
    if let Some(erreur) = evenement.get("error").filter(|erreur| vrai(erreur)) {
        return json!({ "error": interrompu(erreur, hote).texte() });
    }
    let Some(choix) = evenement
        .pointer("/choices/0")
        .filter(|choix| choix.get("delta").is_some_and(vrai))
    else {
        return evenement;
    };
    let mut choix = choix.clone();
    let mut delta = match choix.get("delta") {
        Some(Value::Object(delta)) => delta.clone(),
        Some(_) | None => Map::new(),
    };
    if let Some(Value::Array(parties)) = delta.get("content") {
        let (texte, pensee) = parties_du_contenu(parties);
        delta.insert("content".into(), json!(texte));
        if !pensee.is_empty() {
            let avant = match delta.get("reasoning_content") {
                None | Some(Value::Null) => String::new(),
                Some(avant) => chaine(avant),
            };
            delta.insert("reasoning_content".into(), json!(avant + &pensee));
        }
    }
    if let Some(Value::String(reflexion)) = delta.get("reasoning").cloned()
        && !delta.get("reasoning_content").is_some_and(vrai)
    {
        delta.insert("reasoning_content".into(), json!(reflexion));
    }
    // Un refus de répondre (OpenAI) vient à la place du texte : ses mots sont la réponse.
    if let Some(Value::String(refus)) = delta.shift_remove("refusal")
        && !delta.get("content").is_some_and(vrai)
    {
        delta.insert("content".into(), json!(refus));
    }
    delta.shift_remove("reasoning");
    delta.shift_remove("reasoning_details");
    if let Some(Value::Array(appels)) = delta.get("tool_calls").cloned() {
        let gardes = etat.parties(appels);
        if gardes.is_empty() {
            delta.shift_remove("tool_calls");
        } else {
            delta.insert("tool_calls".into(), Value::Array(gardes));
        }
    }
    // Un appel entier mais fini comme une réponse (« stop ») : lu comme l'appel qu'il est.
    let fin = choix.get("finish_reason").cloned().unwrap_or(Value::Null);
    let raison = if fin == json!("stop") && !etat.ouverts.is_empty() {
        json!("tool_calls")
    } else {
        fin
    };
    if vrai(&raison) {
        let donnes = etat.identifiants_manquants();
        if !donnes.is_empty() {
            let mut appels = match delta.get("tool_calls") {
                Some(Value::Array(appels)) => appels.clone(),
                Some(_) | None => Vec::new(),
            };
            appels.extend(donnes);
            delta.insert("tool_calls".into(), Value::Array(appels));
        }
    }
    if let Value::Object(objet) = &mut choix {
        objet.insert("delta".into(), Value::Object(delta));
        if vrai(&raison) {
            objet.insert("finish_reason".into(), raison);
        }
    }
    let mut evenement = evenement;
    if let Value::Object(objet) = &mut evenement {
        objet.insert("choices".into(), json!([choix]));
    }
    evenement
}

/// Le flux d'un service fait celui que le chat lit, sa fin dite une fois. Un flux coupé avant sa fin est dit, avec
/// le nom du service. `cle` : masquée dans une erreur qui la répète. `plusieurs` : tous les appels d'outil d'une réponse passent, sinon le premier.
pub fn flux_normalise(lecteur: LecteurSse, hote: String, cle: String, plusieurs: bool, annulation: Annulation) -> Flux {
    struct Lecture {
        lecteur: LecteurSse,
        hote: String,
        cle: String,
        annulation: Annulation,
        etat: EtatDesAppels,
        fini_dit: bool,
        termine: bool,
        reste: Option<String>,
    }
    let lecture = Lecture {
        lecteur,
        hote,
        cle,
        annulation,
        etat: EtatDesAppels::new(plusieurs),
        fini_dit: false,
        termine: false,
        reste: None,
    };
    Box::pin(stream::unfold(lecture, |mut lecture| async move {
        loop {
            if lecture.termine {
                return None;
            }
            let mut nu = false;
            // Ce qui restait après la fin du flux, sans ligne vide : lu comme un dernier bloc.
            let bloc = if let Some(reste) = lecture.reste.take() {
                nu = true;
                Some(reste)
            } else {
                let lu = tokio::select! {
                    biased;
                    () = lecture.annulation.annulee() => {
                        lecture.termine = true;
                        return Some((Err(Echec::Arrete), lecture));
                    }
                    lu = lecture.lecteur.suivant() => lu,
                };
                match lu {
                    Lu::Bloc(bloc) => Some(bloc),
                    Lu::Fin(reste) => {
                        if super::js::sans_blancs(&reste).is_empty() {
                            None
                        } else {
                            lecture.reste = Some(reste);
                            continue;
                        }
                    }
                    // Sa fin déjà dite : la réponse est entière, ce que la connexion devient n'y change rien.
                    Lu::Coupe(_) if lecture.fini_dit => return None,
                    Lu::Coupe(_) | Lu::TropGrand => {
                        lecture.termine = true;
                        let probleme = Probleme::new(Code::DistantConnexionCoupee).avec("hote", &lecture.hote);
                        return Some((Err(Echec::dit(probleme)), lecture));
                    }
                }
            };
            let Some(bloc) = bloc else {
                lecture.termine = true;
                if lecture.fini_dit {
                    return None;
                }
                // Un service qui finit sans dire sa fin : coupé, et dit.
                let probleme = Probleme::new(Code::DistantReponseArreteeAvantSaFin).avec("hote", &lecture.hote);
                return Some((Err(Echec::dit(probleme)), lecture));
            };
            let mut donnees = reseau::donnees(&bloc);
            // Une erreur en JSON à la place du flux, sous un code 200 : sa raison est dite.
            if nu && donnees.is_empty() && erreur_de(&bloc).is_some() {
                donnees = bloc;
            }
            if donnees.is_empty() {
                continue;
            }
            if donnees == "[DONE]" {
                return None;
            }
            let Some(evenement) = lire_json(&donnees) else {
                // Illisible : passé tel quel, le lecteur du chat le dit.
                return Some((Ok(Morceau::Illisible(donnees)), lecture));
            };
            if evenement.pointer("/choices/0/finish_reason").is_some_and(vrai) {
                lecture.fini_dit = true;
            }
            // Seulement dans une erreur, avant qu'elle soit raccourcie : les mots du modèle passent tels quels.
            let evenement = if evenement.get("error").is_some_and(vrai) {
                lire_json(&masque(&donnees, &lecture.cle)).unwrap_or(evenement)
            } else {
                evenement
            };
            let evenement = evenement_normalise(evenement, &lecture.hote, &mut lecture.etat);
            return Some((Ok(Morceau::Json(evenement)), lecture));
        }
    }))
}

/// Le niveau d'allègement qu'un service a pris avec ce modèle (`#lighterLevel`), et ce qu'il faut garder quand il
/// en prend un autre.
pub struct Allegement<'a> {
    pub niveau: u8,
    pub retenir: Box<dyn FnOnce(u8) + Send + 'a>,
}

/// Demande à un service « compatible OpenAI » (`connexion` : adresse, clé, modèle). Refusée pour un champ qu'il ne
/// connaît pas (400, 422), redemandée plus légère : un refus n'a rien coûté, la demande qui passe n'est envoyée
/// qu'une fois.
pub async fn demander(
    connexion: &AvecCle,
    corps: &Value,
    breve: bool,
    allegement: Allegement<'_>,
    annulation: &Annulation,
    delai: Option<std::time::Duration>,
) -> Result<Reponse, Echec> {
    let hote = hote_de(&connexion.connexion.champs.adresse);
    let adresse = format!("{}/chat/completions", connexion.connexion.champs.adresse);
    let entier = corps_distant(corps, connexion, breve);
    let client = axolithe_net::client()?;
    let envoyer = |charge: &Value| {
        let mut requete = client
            .post(&adresse)
            .header("Content-Type", "application/json")
            .body(axolithe_agent::json::ecrire(charge));
        if !connexion.cle.is_empty() {
            requete = requete.bearer_auth(&connexion.cle);
        }
        reseau::envoyer(requete, &hote)
    };
    let Allegement { niveau, retenir } = allegement;
    let envoi = async {
        // Depuis la forme la plus légère que ce service a prise avec ce modèle, plus légère encore tant qu'il refuse
        // un champ qu'il ne connaît pas ; la forme qui passe est gardée.
        let mut a = niveau;
        let mut envoye = corps_allege(&entier, a);
        let mut reponse = envoyer(&envoye).await?;
        while matches!(reponse.status().as_u16(), 400 | 422) && a < 2 {
            let suivant = corps_allege(&entier, a + 1);
            a += 1;
            if super::js::meme_json(&suivant, &envoye) {
                continue;
            }
            envoye = suivant;
            reponse = envoyer(&envoye).await?;
        }
        if reponse.status().is_success() && a != niveau {
            retenir(a);
        }
        Ok(reponse)
    };
    let reponse = reseau::borne(envoi, annulation, delai, &hote).await?;
    let statut = reponse.status().as_u16();
    if !reponse.status().is_success() {
        let dit = reseau::borne(async { Ok(reseau::texte(reponse).await) }, annulation, delai, &hote).await?;
        let dit = masque(&dit, &connexion.cle);
        return Err(Echec::dit(refus_du_service(
            statut,
            &json!(dit),
            &hote,
            &connexion.connexion.champs.modele,
        )));
    }
    // Une page d'un site, pas un service de modèles : l'adresse n'est pas celle de son API.
    let genre = reponse
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|valeur| valeur.to_str().ok())
        .unwrap_or_default()
        .to_lowercase();
    if !genre.contains("json") && !genre.contains("event-stream") {
        return Err(Echec::dit(Probleme::new(Code::DistantPasUnService).avec("hote", &hote)));
    }
    if !vrai_de(corps, "stream") {
        let texte = reseau::borne(async { Ok(reseau::texte(reponse).await) }, annulation, delai, &hote).await?;
        if let Some(erreur) = erreur_de(&masque(&texte, &connexion.cle)) {
            return Err(Echec::dit(interrompu(&erreur, &hote)));
        }
        return Ok(Reponse::Entiere(lire_json(&texte).unwrap_or(Value::Null)));
    }
    Ok(Reponse::Flux(flux_normalise(
        LecteurSse::new(reponse, None),
        hote,
        connexion.cle.clone(),
        plusieurs_appels(corps),
        annulation.clone(),
    )))
}

/// « Tester la connexion » : un mot demandé au modèle, qui dit d'un coup si l'adresse, la clé et le nom du modèle
/// sont justes. Ce qu'il a répondu, en quelques mots.
pub fn reponse_d_essai(reponse: &Value, adresse: &str) -> Result<Value, Probleme> {
    let Some(choix) = reponse.get("choices").and_then(Value::as_array) else {
        return Err(Probleme::new(Code::DistantRepondMaisPasUnService).avec("hote", hote_de(adresse)));
    };
    let dit = choix
        .first()
        .and_then(|premier| premier.pointer("/message/content"))
        .filter(|contenu| !contenu.is_null())
        .map(chaine)
        .unwrap_or_default();
    Ok(json!({ "ok": true, "said": super::js::debut(&court(&dit), 80) }))
}

/// Le corps de « Tester la connexion ».
pub fn corps_d_essai() -> Value {
    json!({ "messages": [{ "role": "user", "content": "Réponds seulement : OK" }], "stream": false, "max_tokens": 32 })
}

/// Les modèles qu'un service liste (`GET /models`), pour le champ de l'éditeur ; aucun s'il n'en liste pas.
pub async fn lister(connexion: &AvecCle, annulation: &Annulation) -> Result<Vec<String>, Echec> {
    let champs = &connexion.connexion.champs;
    let hote = hote_de(&champs.adresse);
    let client = axolithe_net::client()?;
    let mut requete = client.get(format!("{}/models", champs.adresse));
    if !connexion.cle.is_empty() {
        requete = requete.bearer_auth(&connexion.cle);
    }
    let lu = async {
        let reponse = reseau::envoyer(requete, &hote).await?;
        let statut = reponse.status();
        Ok((statut, reseau::texte(reponse).await))
    };
    let (statut, texte) = reseau::borne(lu, annulation, Some(TRENTE_SECONDES), &hote).await?;
    if !statut.is_success() {
        return Err(Echec::dit(refus_du_service(
            statut.as_u16(),
            &json!(masque(&texte, &connexion.cle)),
            &hote,
            &champs.modele,
        )));
    }
    let liste = lire_json(&texte).unwrap_or_else(|| json!({}));
    let elements = match (liste.get("data"), liste.get("models")) {
        (Some(Value::Array(elements)), _) | (_, Some(Value::Array(elements))) => elements.clone(),
        _ => Vec::new(),
    };
    let mut ids: Vec<String> = Vec::new();
    for element in &elements {
        let id = ["id", "slug", "name"]
            .into_iter()
            .find_map(|cle| element.get(cle).filter(|valeur| !valeur.is_null()));
        if let Some(Value::String(id)) = id
            && super::js::longueur(id) <= 200
            && !ids.contains(id)
        {
            ids.push(id.clone());
        }
    }
    ids.sort_by(|a, b| comme_locale_compare(a, b));
    ids.truncate(2000);
    Ok(ids)
}

/// L'ordre de `localeCompare` (la collation racine d'ICU) pour des identifiants de modèles : la ponctuation
/// d'abord, dans son ordre à elle, puis les chiffres, puis les lettres sans tenir compte de la casse ; à égalité, la
/// minuscule avant la majuscule.
fn comme_locale_compare(a: &str, b: &str) -> std::cmp::Ordering {
    const PONCTUATION: &str = "_-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$";
    let cle = |c: char| -> (u8, u32) {
        if let Some(rang) = PONCTUATION.find(c) {
            (0, rang as u32)
        } else if c.is_ascii_digit() {
            (1, c as u32)
        } else if c.is_alphabetic() {
            (2, c.to_lowercase().next().unwrap_or(c) as u32)
        } else {
            (0, 1000 + c as u32)
        }
    };
    let primaire = a.chars().map(cle).cmp(b.chars().map(cle));
    primaire.then_with(|| {
        let casse = |texte: &str| texte.chars().map(|c| c.is_uppercase()).collect::<Vec<_>>();
        casse(a).cmp(&casse(b))
    })
}

/// Le contexte compté pour un modèle distant, d'après la longueur de ce qui est envoyé : un service n'a pas de
/// route pour cela. Exact après chaque réponse (l'usage qu'il donne, `public/context-meter.mjs`).
pub fn estimer(corps: &Value) -> Compte {
    let mut caracteres = 0usize;
    let mut images = 0usize;
    let messages = corps
        .get("messages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    for message in &messages {
        match message.get("content") {
            Some(Value::String(texte)) => caracteres += super::js::longueur(texte),
            Some(Value::Array(parties)) => {
                for partie in parties {
                    if partie.get("type").and_then(Value::as_str) == Some("text") {
                        caracteres += partie
                            .get("text")
                            .map(|texte| super::js::longueur(&chaine(texte)))
                            .unwrap_or(0);
                    } else {
                        images += 1;
                    }
                }
            }
            Some(_) | None => {}
        }
        if let Some(appels) = message.get("tool_calls").filter(|appels| vrai(appels)) {
            caracteres += super::js::longueur(&appels.to_string());
        }
    }
    if let Some(outils) = corps.get("tools").filter(|outils| vrai(outils)) {
        caracteres += super::js::longueur(&outils.to_string());
    }
    let jetons = (caracteres as f64 / 3.6).ceil() as u64 + 4 * messages.len() as u64;
    Compte {
        used: jetons,
        precision: if images > 0 {
            Precision::TextOnly
        } else {
            Precision::Rough
        },
    }
}
