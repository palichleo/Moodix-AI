//! Ce que l'utilisateur pense de ses prises (lib/marked-takes.mjs) : l'étoile (« Favoris »), « J’aime », « Je n’aime
//! pas ». Le modèle de chat en est informé quand l'utilisateur en parle, et seulement alors ; l'application lit ses
//! mots elle-même. L'outil `mark_takes` pose ou retire un avis, offert aux messages qui le demandent.

use serde_json::{Map, Value, json};
use unicode_normalization::UnicodeNormalization;

use crate::formulation::Formulation;
use crate::motif;
use crate::motifs::{remplacer_tout, trouve};
use crate::valeur::{champ, ecrit_par_l_utilisateur, entier, texte, vrai};
use axolithe_core::{Code, Probleme};

/// Un avis, dans l'ordre où l'ancien code les dit (`MARKS`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Avis {
    Favorite,
    Like,
    Dislike,
}

impl Avis {
    pub const TOUS: [Avis; 3] = [Avis::Favorite, Avis::Like, Avis::Dislike];

    pub fn nom(self) -> &'static str {
        match self {
            Avis::Favorite => "favorite",
            Avis::Like => "like",
            Avis::Dislike => "dislike",
        }
    }

    pub fn depuis(nom: &str) -> Option<Avis> {
        Avis::TOUS.into_iter().find(|avis| avis.nom() == nom)
    }
}

/// Si une prise, ou une sortie de la galerie, a cet avis (`hasMark`).
pub fn a_l_avis(prise: &Value, avis: Avis) -> bool {
    match avis {
        Avis::Favorite => champ(Some(prise), "favorite") == Some(&Value::Bool(true)),
        Avis::Like | Avis::Dislike => texte(Some(prise), "opinion") == Some(avis.nom()),
    }
}

const PRISE: &str = r"(?<!\p{L})(?:celles?|ceux|celui|images?|photos?|vidéos?|videos?|clips?|prises?|plans?|sons?|musiques?|objets?|essais?|versions?|créations?)(?: [\p{L}\p{N}'-]+){0,3}?";
const CELLES: &str =
    r"(?<!\p{L})(?:ones?|those|takes?|images?|pictures?|videos?|shots?|clips?)(?: that)? i (?:really )?";
const NOMME: &str = r"(?<!\p{L})(?:mes|les|des|un|en|prises?|images?|vidéos?|marquée?s?) (?:[\x22«“] ?)?";

motif!(
    pas_aime_1,
    format!(r"{PRISE} que (?:je n'|j')(?:aime (?:\p{{L}}+ )?(?:pas|plus)|ai (?:\p{{L}}+ )?pas (?:\p{{L}}+ )?aimé)"),
    "u"
);
motif!(pas_aime_2, format!(r"{PRISE} que (?:je déteste|j'ai détesté)"), "u");
motif!(
    pas_aime_3,
    format!(r"{PRISE} qui (?:ne )?(?:me pla[iî]\p{{L}}*|m'(?:a|ont)) pas"),
    "u"
);
motif!(pas_aime_4, format!(r"{NOMME}je n'aime pas(?!\p{{L}})"), "u");
motif!(
    pas_aime_5,
    r"(?:évite|oublie|écarte|enlève|sans)\p{L}* (?:tout )?ce que (?:je n'|j')aime pas",
    "u"
);
motif!(
    pas_aime_6,
    format!(r"{CELLES}(?:don't|do not|didn't|did not) like"),
    "u"
);
motif!(pas_aime_7, r"(?<!\p{L})disliked?(?!\p{L})", "u");
motif!(
    aime_1,
    format!(r"{PRISE} que j'(?:ai |avais )?(?:(?:bien|vraiment|beaucoup|le plus) )?(?:aim|ador|liké)"),
    "u"
);
motif!(
    aime_2,
    format!(r"{PRISE} qui (?:me pla[iî]|m'(?:a|ont) (?:bien |vraiment )?plu)"),
    "u"
);
motif!(aime_3, format!(r"{NOMME}j'aime(?!\p{{L}})"), "u");
motif!(aime_4, format!(r"{CELLES}(?:like|love)d?(?!\p{{L}})"), "u");
motif!(aime_5, r"(?<!\p{L})(?:likée?s?|(?:mes|les|my) likes)(?!\p{L})", "u");
motif!(
    favori_1,
    r"(?<!\p{L})(?:favori(?:s|te|tes|to|tos|ta|tas)?|favourites?|starred)(?!\p{L})",
    "u"
);
motif!(
    favori_2,
    r"(?<!\p{L})(?:mon|ma|mes)(?: [\p{L}\p{N}'-]+){0,3}? (?:préférée?s?|preferees?)(?!\p{L})",
    "u"
);
motif!(favori_3, format!(r"{PRISE} que (?:je préfère|j'ai préféré)"), "u");
motif!(favori_4, r"(?<!\p{L})coups? de c(?:œ|oe)ur(?!\p{L})", "u");
motif!(
    gouts,
    r"(?<!\p{L})(?:mes go[uû]ts|mes avis|my tastes?|qui (?:pourrait )?me plai(?:se|ra|ront|rait|raient|re))(?!\p{L})",
    "u"
);
motif!(
    pose_un_avis,
    concat!(
        r"(?<!\p{L})(?:me(?:ts?|ttre|ttez)|r?ajout|marqu|pass|class|gard|retir|enl[eè]v|ôt|add|put|mark|remove)\p{L}*",
        r"(?:[ -][^.!?]{0,80}?)?[ -]",
        r"(?:(?:en|aux?|dans|des?|comme|parmi|un|une|le|as|to|from) (?:(?:mes|les|vos|my|the) )?[\x22«“]? ?|[\x22«“] ?)",
        r"(?:favori|favourite|coups? de c|j'aime|je n'aime pas)",
        r"|(?<!\p{L})(?:un)?(?:like|star)r? (?:la |le |les |take |this |it)"
    ),
    "u"
);

type Motif = fn() -> &'static fancy_regex::Regex;

/// Les motifs de chaque avis, dans l'ordre où l'ancien code les lit (ce qui n'est pas aimé d'abord).
const DITS: [(Avis, &[Motif]); 3] = [
    (
        Avis::Dislike,
        &[
            pas_aime_1, pas_aime_2, pas_aime_3, pas_aime_4, pas_aime_5, pas_aime_6, pas_aime_7,
        ],
    ),
    (Avis::Like, &[aime_1, aime_2, aime_3, aime_4, aime_5]),
    (Avis::Favorite, &[favori_1, favori_2, favori_3, favori_4]),
];

motif!(apostrophes, r"[’ʼ´]", "");

/// Les mots d'un message sur une ligne, tels qu'ils sont cherchés (`plain`).
pub fn a_plat(message: &Value) -> String {
    let texte = match champ(Some(message), "content") {
        Some(Value::String(texte)) => texte.clone(),
        Some(Value::Array(parties)) => parties
            .iter()
            .map(|partie| texte(Some(partie), "text").unwrap_or_default())
            .collect::<Vec<_>>()
            .join(" "),
        _ => String::new(),
    };
    let bas = texte.nfc().collect::<String>().to_lowercase();
    let droit = remplacer_tout(apostrophes(), &bas, "'");
    espaces_simples(&droit)
}

/// `texte.replace(/\s+/g, ' ')`.
pub fn espaces_simples(texte: &str) -> String {
    let mut sortie = String::with_capacity(texte.len());
    let mut dans = false;
    for c in texte.chars() {
        if axolithe_store::js::espace(c) {
            if !dans {
                sortie.push(' ');
            }
            dans = true;
        } else {
            dans = false;
            sortie.push(c);
        }
    }
    sortie
}

/// Les avis dont l'utilisateur parle dans son dernier message, ou celui d'avant (`marksAsked`).
pub fn avis_demandes(messages: &[Value]) -> Vec<Avis> {
    let ecrits: Vec<&Value> = messages.iter().filter(|m| ecrit_par_l_utilisateur(m)).collect();
    let mut demandes = std::collections::HashSet::new();
    for message in &ecrits[ecrits.len().saturating_sub(2)..] {
        let mut texte = a_plat(message);
        if trouve(gouts(), &texte) {
            demandes.extend(Avis::TOUS);
        }
        for (avis, motifs) in DITS {
            for motif in motifs {
                let reste = remplacer_tout(motif(), &texte, " ");
                if reste != texte {
                    demandes.insert(avis);
                }
                texte = reste;
            }
        }
    }
    Avis::TOUS.into_iter().filter(|avis| demandes.contains(avis)).collect()
}

pub const OUTIL_AVIS: &str = "mark_takes";
const PRISES_MAX: usize = 50;

/// Le dernier message demande-t-il de poser ou de retirer un avis ?
fn pose_demandee(messages: &[Value]) -> bool {
    let dernier = messages.iter().rev().find(|m| ecrit_par_l_utilisateur(m));
    dernier.is_some_and(|dernier| trouve(pose_un_avis(), &a_plat(dernier)))
}

/// Ce que l'interface dit à un modèle local, juste avant un message qui demande de poser ou de retirer un avis.
pub fn avis_a_poser(messages: &[Value]) -> Option<String> {
    pose_demandee(messages)
        .then(|| "Le message demande de poser ou de retirer un avis : seul un appel de mark_takes le fait.".to_string())
}

/// L'outil qui pose ou retire un avis (`markToolFor`) : quand le dernier message le demande, ou `toujours`, comme les
/// outils des prises (`remarques::outils_des_prises`).
pub fn outil_avis(messages: &[Value], capable: bool, toujours: bool) -> Option<Value> {
    if !toujours && !pose_demandee(messages) {
        return None;
    }
    let description = if capable {
        "Set a mark of the user on takes of the project, or take it off, when they ask for it: favorite (the star, « Favoris »), like (« J’aime ») or dislike (« Je n’aime pas »); a take has one of these last two at most. Nothing is generated."
    } else {
        "Set or remove the mark the user asks for on takes: favorite (« Favoris »), like (« J’aime »), dislike (« Je n’aime pas »). Nothing is generated."
    };
    Some(json!({
        "type": "function",
        "function": {
            "name": OUTIL_AVIS,
            "description": description,
            "parameters": {
                "type": "object",
                "properties": {
                    "takes": {"type": "array", "items": {"type": "integer", "minimum": 1}, "minItems": 1, "maxItems": PRISES_MAX, "description": "The numbers of the takes (« Prise n »)."},
                    "mark": {"type": "string", "enum": ["favorite", "like", "dislike"]},
                    "remove": {"type": "boolean", "description": "true to take the mark off."},
                },
                "required": ["takes", "mark"],
                "additionalProperties": false,
            },
        },
    }))
}

/// Un appel de `mark_takes` lu et vérifié (`markRequest`).
#[derive(Debug, Clone, PartialEq)]
pub struct DemandeDAvis {
    pub avis: Avis,
    pub retirer: bool,
    /// Les prises du projet, avec ce qu'elles ont déjà : `{take, id, index, conversationId, favorite?, opinion?}`.
    pub prises: Vec<Value>,
}

impl DemandeDAvis {
    /// Ce que la page reçoit (`local_tool_request`).
    pub fn json(&self, appel: &Value) -> Value {
        let change = match self.avis {
            Avis::Favorite => json!({"favorite": !self.retirer}),
            Avis::Like | Avis::Dislike => {
                json!({"opinion": if self.retirer { Value::Null } else { json!(self.avis.nom()) }})
            }
        };
        json!({"kind": "mark", "call": appel, "mark": self.avis.nom(), "remove": self.retirer, "change": change, "takes": self.prises})
    }
}

/// `markRequest(call, takes, erased)` : `prises`, celles du projet ; `effacees`, les numéros effacés pour de bon. Un avis
/// que le dernier message ne demande pas n'est jamais posé.
pub fn demande_d_avis(
    arguments: &str,
    messages: &[Value],
    prises: &[Value],
    effacees: &[i64],
) -> Result<DemandeDAvis, Probleme> {
    if !pose_demandee(messages) {
        return Err(Probleme::new(Code::AgentAvisPasDemande));
    }
    let lus = crate::json::lire(arguments);
    let mut numeros: Vec<&Value> = Vec::new();
    for numero in crate::valeur::liste(lus.as_ref(), "takes") {
        if !numeros.iter().any(|deja| crate::valeur::identiques(deja, numero)) {
            numeros.push(numero);
        }
    }
    let retirer = champ(lus.as_ref(), "remove") == Some(&Value::Bool(true));
    let avis = texte(lus.as_ref(), "mark").and_then(Avis::depuis);
    let entiers: Option<Vec<i64>> = numeros.iter().map(|n| entier(Some(n)).filter(|n| *n >= 1)).collect();
    let (Some(avis), Some(entiers)) = (avis, entiers) else {
        return Err(Probleme::new(Code::AgentAvisInvalide));
    };
    if entiers.is_empty() || entiers.len() > PRISES_MAX {
        return Err(Probleme::new(Code::AgentAvisInvalide));
    }
    let mut trouvees = Vec::new();
    for numero in entiers {
        let prise = prises
            .iter()
            .find(|item| entier(champ(Some(item), "take")) == Some(numero) && !vrai(champ(Some(item), "trashed")));
        match prise {
            Some(prise) => trouvees.push(prise),
            None => return Err(crate::prises::absente(&json!(numero), prises, effacees)),
        }
    }
    if trouvees.iter().all(|prise| a_l_avis(prise, avis) != retirer) {
        return Err(Probleme::new(Code::AgentAvisDejaAinsi));
    }
    let prises = trouvees
        .iter()
        .map(|prise| {
            let mut objet = Map::new();
            for cle in ["take", "id", "index", "conversationId"] {
                if let Some(valeur) = champ(Some(prise), cle) {
                    objet.insert(cle.into(), valeur.clone());
                }
            }
            for cle in ["favorite", "opinion"] {
                if let Some(valeur) = champ(Some(prise), cle).filter(|v| vrai(Some(v))) {
                    objet.insert(cle.into(), valeur.clone());
                }
            }
            Value::Object(objet)
        })
        .collect();
    Ok(DemandeDAvis { avis, retirer, prises })
}

/// Les prises du projet qui ont un avis demandé, les plus récentes d'abord, `par` de chaque sorte (`markedTakes`).
#[derive(Debug, Clone, PartialEq)]
pub struct Section {
    pub avis: Avis,
    pub prises: Vec<Value>,
    pub total: usize,
}

pub fn prises_marquees(prises: &[Value], demandes: &[Avis], par: usize) -> Vec<Section> {
    if demandes.is_empty() {
        return Vec::new();
    }
    let mut siennes: Vec<&Value> = prises
        .iter()
        .filter(|prise| !vrai(champ(Some(prise), "trashed")))
        .collect();
    let numero = |prise: &Value| crate::valeur::fini(champ(Some(prise), "take")).unwrap_or(f64::NAN);
    siennes.sort_by(|a, b| numero(b).partial_cmp(&numero(a)).unwrap_or(std::cmp::Ordering::Equal));
    let en_a = |avis: Avis| siennes.iter().any(|prise| a_l_avis(prise, avis));
    let mut voulus: Vec<Avis> = demandes.to_vec();
    for (un, autre) in [(Avis::Favorite, Avis::Like), (Avis::Like, Avis::Favorite)] {
        if voulus.contains(&un) && !en_a(un) && en_a(autre) && !voulus.contains(&autre) {
            voulus.push(autre);
        }
    }
    let mut dites: Vec<*const Value> = Vec::new();
    Avis::TOUS
        .into_iter()
        .filter(|avis| voulus.contains(avis))
        .map(|avis| {
            let toutes: Vec<&Value> = siennes
                .iter()
                .copied()
                .filter(|prise| a_l_avis(prise, avis) && !dites.contains(&std::ptr::from_ref(*prise)))
                .collect();
            let mut comptes: Vec<(String, usize)> = Vec::new();
            let gardees = toutes
                .iter()
                .filter(|prise| {
                    let sorte = crate::valeur::dit(champ(Some(prise), "mediaType"));
                    let compte = match comptes.iter_mut().find(|(s, _)| *s == sorte) {
                        Some((_, n)) => {
                            *n += 1;
                            *n
                        }
                        None => {
                            comptes.push((sorte, 1));
                            1
                        }
                    };
                    compte <= par
                })
                .map(|prise| (*prise).clone())
                .collect();
            dites.extend(toutes.iter().map(|prise| std::ptr::from_ref(*prise)));
            Section {
                avis,
                prises: gardees,
                total: toutes.len(),
            }
        })
        .collect()
}

motif!(fin_de_mot, r"[\s,;:.]*\s\S*$", "");
motif!(guillemets, r#"["«»\[\]]"#, "");

/// Le prompt d'une prise, sur une ligne, coupé à un mot (`about`).
fn a_propos(prise: &Value, longueur: usize) -> String {
    let legende = axolithe_store::texte::legende(texte(Some(prise), "prompt").unwrap_or_default());
    let texte = espaces_simples(&legende);
    let texte = remplacer_tout(guillemets(), &texte, "");
    let texte = axolithe_store::js::sans_espaces_autour(&texte).to_string();
    if axolithe_store::js::longueur(&texte) <= longueur {
        return texte;
    }
    let coupe = axolithe_store::texte::debut(&texte, longueur);
    format!("{}…", remplacer_tout(fin_de_mot(), coupe, ""))
}

/// `markedText` : ce que le modèle de chat apprend des avis, à la fin du dernier message ; '' sans demande.
/// `lieu` : le nom du projet ('' : « Sans projet ») ; `ailleurs` : les autres projets qui ont des prises d'un avis
/// que celui-ci n'a pas, `(avis, [(nom, nombre)])`.
pub fn texte_des_avis(
    sections: &[Section],
    formulation: Formulation,
    lieu: &str,
    ailleurs: &[(Avis, Vec<(String, usize)>)],
) -> String {
    if sections.is_empty() {
        return String::new();
    }
    let capable = formulation == Formulation::Capable;
    let (budget, plus) = if capable { (6000, 300) } else { (2000, 160) };
    let compte: usize = sections.iter().map(|section| section.prises.len()).sum();
    let longueur = 60usize.max(plus.min(budget / compte.max(1)));
    let nom_avis = |avis: Avis| match (capable, avis) {
        (true, Avis::Favorite) => "Favourites",
        (true, Avis::Like) => "Liked",
        (true, Avis::Dislike) => "Not liked",
        (false, Avis::Favorite) => "Favoris",
        (false, Avis::Like) => "J’aime",
        (false, Avis::Dislike) => "Je n’aime pas",
    };
    let sorte = |media: Option<&str>| -> &'static str {
        if capable {
            media.and_then(crate::formulation::sorte).unwrap_or("image")
        } else {
            match media {
                Some("video") => "vidéo",
                Some("audio") => "son",
                Some("object") => "objet 3D",
                _ => "image",
            }
        }
    };
    let deux_points = if capable { ": " } else { " : " };
    let lignes: Vec<String> = sections
        .iter()
        .map(|section| {
            let lieux = ailleurs
                .iter()
                .find(|(avis, _)| *avis == section.avis)
                .map(|(_, l)| l.as_slice())
                .unwrap_or_default();
            if section.prises.is_empty() {
                let loin = if lieux.is_empty() {
                    String::new()
                } else {
                    let chaque = lieux
                        .iter()
                        .map(|(nom, n)| format!("{n} {} « {nom} »", if capable { "in" } else { "dans" }))
                        .collect::<Vec<_>>()
                        .join(", ");
                    if capable {
                        format!(" ({chaque}; takes of another project cannot be used here)")
                    } else {
                        format!(" ({chaque} ; celles d’un autre projet ne servent pas ici)")
                    }
                };
                return format!(
                    "{}{deux_points}{}{loin}.",
                    nom_avis(section.avis),
                    if capable { "no take" } else { "aucune prise" }
                );
            }
            let liste: Vec<String> = section
                .prises
                .iter()
                .map(|prise| {
                    let montre = a_propos(prise, longueur);
                    let opinion = texte(Some(prise), "opinion");
                    let autre =
                        section.avis == Avis::Favorite && sections.iter().any(|s| Some(s.avis.nom()) == opinion);
                    let mut quoi = sorte(texte(Some(prise), "mediaType").filter(|m| sorte_connue(m))).to_string();
                    if autre {
                        let aussi = match (capable, opinion) {
                            (true, Some("like")) => "liked too",
                            (true, _) => "yet not liked",
                            (false, Some("like")) => "J’aime aussi",
                            (false, _) => "pourtant Je n’aime pas",
                        };
                        quoi = format!("{quoi}, {aussi}");
                    }
                    let a_dire = if montre.is_empty() {
                        String::new()
                    } else if capable {
                        format!(" \"{montre}\"")
                    } else {
                        format!(" « {montre} »")
                    };
                    format!(
                        "PRISE {} ({quoi}){a_dire}",
                        crate::valeur::dit(champ(Some(prise), "take"))
                    )
                })
                .collect();
            let coupe = if section.total > section.prises.len() {
                if capable {
                    format!(" ({} in all, the newest of each kind here)", section.total)
                } else {
                    format!(" ({} en tout, les plus récentes de chaque type ici)", section.total)
                }
            } else {
                String::new()
            };
            format!("{}{coupe}{deux_points}{}.", nom_avis(section.avis), liste.join(" ; "))
        })
        .collect();
    let ouvre = if capable {
        format!(
            "What the user thinks of the takes of {}, added by Axolithe",
            if lieu.is_empty() {
                "« Sans projet » (those of no project)".to_string()
            } else {
                format!("the project « {lieu} »")
            }
        )
    } else {
        format!(
            "Avis de l’utilisateur sur ses prises {}, ajoutés par Axolithe",
            if lieu.is_empty() {
                "de « Sans projet »".to_string()
            } else {
                format!("du projet « {lieu} »")
            }
        )
    };
    let (ordre, ferme) = match (compte > 0, capable) {
        (true, true) => (": the newest first, each with the prompt that made it", ""),
        (true, false) => (
            " : les plus récentes d’abord, avec le prompt qui a fait chacune",
            " Nomme une prise par son numéro.",
        ),
        (false, true) => ("", ""),
        (false, false) => ("", " Dis-le en une phrase, sans citer ni inventer de prise."),
    };
    format!("\n\n[{ouvre}{ordre}. {}{ferme}]", lignes.join(" "))
}

/// Une sorte que les deux listes de mots connaissent (`kinds[take.mediaType]`).
fn sorte_connue(media: &str) -> bool {
    matches!(media, "image" | "video" | "audio" | "object")
}
