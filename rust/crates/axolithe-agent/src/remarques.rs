//! Deux outils pour les prises dont l'utilisateur parle (lib/remarks-tool.mjs) : `confirm_remarks` (ce qu'Axolithe
//! a compris de chaque prise) et `ask_between` (une question entre deux prises). Rien n'est créé ; la page montre un
//! bloc « Compris » et rend la réponse comme leur résultat.

use serde_json::{Value, json};

use crate::motif;
use crate::valeur::{champ, ecrit_par_l_utilisateur, role_est, texte};
use axolithe_core::{Code, Probleme};

pub const OUTIL_REMARQUES: &str = "confirm_remarks";
pub const OUTIL_CHOIX: &str = "ask_between";
const PLUS: usize = 12;

motif!(marque_prise, r"\[Prise (\d+)\]", "");

/// Les prises nommées « [Prise 183] » dans un texte, dans leur ordre, une fois chacune (`namedTakes`).
pub fn prises_nommees(texte: &str) -> Vec<f64> {
    let mut vues: Vec<f64> = Vec::new();
    for trouve in marque_prise().captures_iter(texte).flatten() {
        let numero: f64 = trouve
            .get(1)
            .map_or(f64::NAN, |m| m.as_str().parse().unwrap_or(f64::INFINITY));
        if !vues.contains(&numero) {
            vues.push(numero);
        }
    }
    vues
}

/// Les mots du dernier message de l'utilisateur (`lastWords`).
pub(crate) fn derniers_mots(messages: &[Value]) -> String {
    let dit = messages.iter().rev().find(|m| ecrit_par_l_utilisateur(m));
    match dit.and_then(|m| champ(Some(m), "content")) {
        Some(Value::String(texte)) => texte.clone(),
        Some(Value::Array(parties)) => parties
            .iter()
            .filter(|partie| texte(Some(partie), "type") == Some("text"))
            .filter_map(|partie| texte(Some(partie), "text"))
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

/// Le dernier message nomme-t-il assez de prises pour l'un de ces outils ? Deux pour les remarques, une pour le choix.
fn a_propos(messages: &[Value], nom: &str) -> bool {
    prises_nommees(&derniers_mots(messages)).len() >= if nom == OUTIL_REMARQUES { 2 } else { 1 }
}

/// Les outils offerts (`takeToolsFor`) : quand le dernier message s'y prête, ou `toujours`, à un modèle local dont le
/// projet a des prises. Les outils commencent sa demande : une liste qui suivait le message lui faisait tout relire à
/// chaque prise citée. Le moment est vérifié à l'appel (`demande_sur_prises`).
pub fn outils_des_prises(messages: &[Value], capable: bool, toujours: bool) -> Vec<Value> {
    let mut outils = Vec::new();
    if toujours || a_propos(messages, OUTIL_REMARQUES) {
        outils.push(outil_remarques(capable));
    }
    if toujours || a_propos(messages, OUTIL_CHOIX) {
        outils.push(outil_choix(capable));
    }
    outils
}

/// Ce que l'interface dit à un modèle local, juste avant un message qui nomme plusieurs prises.
pub fn plusieurs_nommees(messages: &[Value]) -> Option<String> {
    let numeros: Vec<String> = prises_nommees(&derniers_mots(messages))
        .iter()
        .map(ToString::to_string)
        .collect();
    let (derniere, avant) = numeros.split_last().filter(|(_, avant)| !avant.is_empty())?;
    Some(format!(
        "Le message nomme les prises {} et {derniere}. S’il dit quoi y changer, ton premier appel est confirm_remarks, avec \
         une ligne pour chacune.",
        avant.join(", ")
    ))
}

pub fn outil_remarques(capable: bool) -> Value {
    let description = if capable {
        "The user made remarks about several takes, named in their message as « [Prise n] ». Before doing anything about them, show what you understood of each, one short line a take in the language of the user, for them to correct and validate. Act once they validated, as their answer says."
    } else {
        "Remarks about several takes (« [Prise n] »): call this first, one short line a take, what you understood. Act after the answer."
    };
    json!({
        "type": "function",
        "function": {
            "name": OUTIL_REMARQUES,
            "description": description,
            "parameters": {
                "type": "object",
                "properties": {
                    "items": {
                        "type": "array",
                        "minItems": 1,
                        "maxItems": PLUS,
                        "items": {
                            "type": "object",
                            "properties": {
                                "take": {"type": "integer", "minimum": 1, "description": "The number of the take (« Prise n »)."},
                                "understood": {"type": "string", "minLength": 2, "maxLength": 200, "description": "What you understood."},
                            },
                            "required": ["take", "understood"],
                            "additionalProperties": false,
                        },
                    },
                },
                "required": ["items"],
                "additionalProperties": false,
            },
        },
    })
}

pub fn outil_choix(capable: bool) -> Value {
    let description = if capable {
        "In doubt about which take the user means (« plus comme celle d’avant »), ask them between two takes, shown in pictures: a short question in their language, and the two numbers. Their click is the answer."
    } else {
        "In doubt between two takes: a short question and the two take numbers. The user clicks one."
    };
    json!({
        "type": "function",
        "function": {
            "name": OUTIL_CHOIX,
            "description": description,
            "parameters": {
                "type": "object",
                "properties": {
                    "question": {"type": "string", "minLength": 3, "maxLength": 200},
                    "takes": {"type": "array", "items": {"type": "integer", "minimum": 1}, "minItems": 2, "maxItems": 2},
                },
                "required": ["question", "takes"],
                "additionalProperties": false,
            },
        },
    })
}

/// `argsOf` : les arguments d'un appel, `{}` quand ils ne se lisent pas.
fn arguments_de(texte: Option<&str>) -> Value {
    match crate::json::lire(texte.unwrap_or("{}")) {
        Some(lus) if lus.is_object() || lus.is_array() => lus,
        _ => json!({}),
    }
}

/// `Number(x)` de JavaScript, pour un numéro de prise.
fn nombre(valeur: Option<&Value>) -> f64 {
    match valeur {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(oui)) => f64::from(u8::from(*oui)),
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(texte)) => {
            let net = axolithe_store::js::sans_espaces_autour(texte);
            if net.is_empty() {
                0.0
            } else {
                net.parse().unwrap_or(f64::NAN)
            }
        }
        Some(Value::Array(liste)) => match liste.as_slice() {
            [] => 0.0,
            [seul] => nombre(Some(seul)),
            _ => f64::NAN,
        },
        Some(Value::Object(_)) => f64::NAN,
    }
}

fn entier_positif(x: f64) -> bool {
    x.is_finite() && x.fract() == 0.0 && x > 0.0
}

/// Les prises qu'un `ask_between` nomme (`takesOf`).
fn prises_de(arguments: &Value) -> Vec<f64> {
    crate::valeur::liste(Some(arguments), "takes")
        .iter()
        .map(|prise| nombre(Some(prise)))
        .filter(|prise| entier_positif(*prise))
        .collect()
}

/// Les appels de `nom` auxquels l'utilisateur a répondu depuis son dernier message (`answeredCalls`).
fn appels_repondus<'a>(messages: &'a [Value], nom: &str) -> Vec<&'a Value> {
    let depuis = messages
        .iter()
        .rposition(ecrit_par_l_utilisateur)
        .map_or(0, |rang| rang + 1);
    let depuis = &messages[depuis.min(messages.len())..];
    let refuses: Vec<Option<&Value>> = depuis
        .iter()
        .filter(|message| {
            role_est(message, "tool") && trouve_erreur(&crate::valeur::dit(champ(Some(message), "content")))
        })
        .map(|message| champ(Some(message), "tool_call_id"))
        .collect();
    depuis
        .iter()
        .filter(|message| role_est(message, "assistant"))
        .flat_map(|message| crate::valeur::liste(Some(message), "tool_calls"))
        .filter(|appel| texte(champ(Some(appel), "function"), "name") == Some(nom))
        .filter(|appel| !refuses.contains(&champ(Some(appel), "id")))
        .collect()
}

motif!(statut_erreur, r#""status"\s*:\s*"error""#, "");
fn trouve_erreur(texte: &str) -> bool {
    crate::motifs::trouve(statut_erreur(), texte)
}

/// Une remarque comprise d'une prise.
#[derive(Debug, Clone, PartialEq)]
pub struct Remarque {
    pub take: i64,
    pub understood: String,
}

/// Ce que la page reçoit pour un de ces appels (`takeToolRequest`).
#[derive(Debug, Clone, PartialEq)]
pub enum DemandeSurPrises {
    Remarques(Vec<Remarque>),
    Choix { question: String, prises: [i64; 2] },
}

impl DemandeSurPrises {
    pub fn json(&self, appel: &Value) -> Value {
        match self {
            DemandeSurPrises::Remarques(remarques) => {
                let items: Vec<Value> = remarques
                    .iter()
                    .map(|r| json!({"take": r.take, "understood": r.understood}))
                    .collect();
                json!({"kind": "remarks", "call": appel, "items": items})
            }
            DemandeSurPrises::Choix { question, prises } => {
                json!({"kind": "choice", "call": appel, "question": question, "takes": prises})
            }
        }
    }
}

/// Une chaîne tronquée à `n` unités UTF-16, sans les espaces autour (`.trim().slice(0, n)`).
fn coupe(texte: &str, n: usize) -> String {
    axolithe_store::texte::debut(axolithe_store::js::sans_espaces_autour(texte), n).to_string()
}

/// `String(x ?? '')`.
fn chaine(valeur: Option<&Value>) -> String {
    match valeur {
        None | Some(Value::Null) => String::new(),
        autre => crate::valeur::dit(autre),
    }
}

/// `takeToolRequest(call, messages)` : rien pour un autre outil, sinon la demande ou le refus dit au modèle.
pub fn demande_sur_prises(
    nom: &str,
    arguments: Option<&str>,
    messages: &[Value],
) -> Option<Result<DemandeSurPrises, Probleme>> {
    let lus = arguments_de(arguments);
    let repondus = appels_repondus(messages, nom);
    if nom == OUTIL_REMARQUES {
        if !a_propos(messages, nom) {
            return Some(Err(Probleme::new(Code::AgentRemarquesSansPrises)));
        }
        if !repondus.is_empty() {
            return Some(Err(Probleme::new(Code::AgentRemarquesDejaRepondues)));
        }
        let remarques: Vec<Remarque> = crate::valeur::liste(Some(&lus), "items")
            .iter()
            .map(|item| {
                (
                    nombre(champ(Some(item), "take")),
                    coupe(&chaine(champ(Some(item), "understood")), 200),
                )
            })
            .filter(|(take, compris)| entier_positif(*take) && axolithe_store::js::longueur(compris) >= 2)
            .take(PLUS)
            .map(|(take, understood)| Remarque {
                take: take as i64,
                understood,
            })
            .collect();
        if remarques.is_empty() {
            return Some(Err(Probleme::new(Code::AgentRemarquesVides)));
        }
        return Some(Ok(DemandeSurPrises::Remarques(remarques)));
    }
    if nom == OUTIL_CHOIX {
        if !a_propos(messages, nom) {
            return Some(Err(Probleme::new(Code::AgentChoixSansPrise)));
        }
        let question = coupe(&chaine(champ(Some(&lus), "question")), 200);
        let prises = prises_de(&lus);
        if axolithe_store::js::longueur(&question) < 3 || prises.len() != 2 || prises[0] == prises[1] {
            return Some(Err(Probleme::new(Code::AgentChoixInvalide)));
        }
        let deja = repondus.iter().any(|ancien| {
            let siennes = prises_de(&arguments_de(texte(champ(Some(ancien), "function"), "arguments")));
            prises.iter().all(|prise| siennes.contains(prise))
        });
        if deja {
            return Some(Err(Probleme::new(Code::AgentChoixDejaRepondu)));
        }
        return Some(Ok(DemandeSurPrises::Choix {
            question,
            prises: [prises[0] as i64, prises[1] as i64],
        }));
    }
    None
}
