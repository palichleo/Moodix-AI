//! Un film demandé dans le Chat passe à la Bobine (lib/film-tool.mjs) : l'outil `make_film`, ce qu'un clip peut
//! durer ici, et la demande de prises de la bobine que l'application fait elle-même pour le modèle local.

pub mod plans;

use serde_json::{Value, json};

use crate::catalogue::Clips;
use crate::json::nombre_js;
use crate::motif;
use crate::motifs::trouve;
use crate::valeur::{champ, ecrit_par_l_utilisateur, texte};

pub const OUTIL_FILM: &str = "make_film";
/// La plus longue demande que le champ de la Bobine prend (`FILM_REQUEST`), en unités UTF-16.
pub const DEMANDE_MAX: usize = 2000;
/// Une vidéo demandée plus longue que ce que son modèle fait d'un coup, de ces secondes, est un film (`FILM_BEYOND`).
pub const AU_DELA: f64 = 2.0;

/// `byLength` : les autres modèles par leur longueur (dite par `dit`), du plus long au plus court.
fn par_longueur(clips: &Clips, dit: impl Fn(f64) -> f64) -> Vec<(f64, String)> {
    let mut autres = clips.others.clone();
    autres.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    let mut nommes: Vec<(f64, Vec<String>)> = Vec::new();
    for (nom, plus_long) in &autres {
        let secondes = dit(*plus_long);
        if secondes != dit(clips.longest) {
            match nommes.iter_mut().find(|(s, _)| *s == secondes) {
                Some((_, noms)) => noms.push(nom.clone()),
                None => nommes.push((secondes, vec![nom.clone()])),
            }
        }
    }
    nommes
        .into_iter()
        .map(|(secondes, noms)| {
            let liste = if noms.len() > 1 {
                format!("{} or {}", noms[..noms.len() - 1].join(", "), noms[noms.len() - 1])
            } else {
                noms[0].clone()
            };
            (secondes, format!("{} with {liste}", nombre_js(secondes)))
        })
        .collect()
}

/// Ce qu'un clip dure au plus, dit à un grand modèle dans la longueur de `create_video` (`clipWords`).
pub fn mots_du_clip(clips: &Clips) -> String {
    let nommes: Vec<String> = par_longueur(clips, |s| s).into_iter().map(|(_, mots)| mots).collect();
    let avec = if nommes.is_empty() {
        String::new()
    } else {
        format!(
            " with {}, the model used when the user names none ({})",
            clips.name,
            nommes.join(", ")
        )
    };
    format!(
        "One clip is {} seconds at most here{avec}; up to {} seconds more are brought back to it. A longer film does not fit in one clip: call {OUTIL_FILM} for it, never this tool.",
        nombre_js(clips.longest),
        nombre_js(AU_DELA)
    )
}

/// « (more than 12 seconds in all…) » : ce qui est un film ici (`beyond`).
fn au_dela(clips: Option<&Clips>) -> String {
    let Some(clips) = clips else { return String::new() };
    let film = |secondes: f64| (secondes + AU_DELA).floor();
    let ici = film(clips.longest);
    let plus_longs: Vec<String> = par_longueur(clips, film)
        .into_iter()
        .filter(|(secondes, _)| *secondes > ici)
        .map(|(_, mots)| mots)
        .collect();
    let quand = if plus_longs.is_empty() {
        String::new()
    } else {
        format!("; {} when the user names it", plus_longs.join(", "))
    };
    format!(" (more than {} seconds in all{quand})", nombre_js(ici))
}

/// L'outil tel que le modèle de chat le reçoit (`filmToolFor`).
pub fn outil_film(capable: bool, clips: Option<&Clips>) -> Value {
    let description = if capable {
        format!(
            "Hand a film over to the Bobine, the editing page of the application, in place of create_video: when the user asks for a film longer than one clip{}, in one shot or in several, for a scenario in several takes, or for takes to add to their bobine (its timeline): its continuation, empty takes with their prompt. Nothing is generated: the shots are laid one take each, with their start and end images, for the user to read and create. One short clip, even with several shots, stays a create_video.",
            au_dela(clips)
        )
    } else {
        format!(
            "A film longer than one clip{}, a scenario, or takes to lay on the Bobine (its timeline) without making them: call this, never create_video. Nothing is generated. The Bobine opens, the editing page of the application, where the film is laid shot by shot.",
            au_dela(clips)
        )
    };
    let demande = if capable {
        "What the user asks for, whole, in their own words and their own language: the subject, the length, the shots, the look. Not a prompt: the Bobine writes the shots."
    } else {
        "What the user asks for, whole, in their own words and their own language. Not a prompt."
    };
    json!({
        "type": "function",
        "function": {
            "name": OUTIL_FILM,
            "description": description,
            "parameters": {
                "type": "object",
                "properties": {"request": {"type": "string", "minLength": 3, "maxLength": DEMANDE_MAX, "description": demande}},
                "required": ["request"],
                "additionalProperties": false,
            },
        },
    })
}

/// Les mots d'un message, sans ses images (`wordsOf`).
pub fn mots_du_contenu(contenu: Option<&Value>) -> String {
    match contenu {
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

/// Ce que l'utilisateur a écrit en dernier, sans les espaces autour (`lastAsked`).
pub fn dernier_demande(messages: &[Value]) -> String {
    let dit = messages.iter().rev().find(|message| ecrit_par_l_utilisateur(message));
    axolithe_store::js::sans_espaces_autour(&mots_du_contenu(dit.and_then(|m| champ(Some(m), "content")))).to_string()
}

motif!(
    sa_bobine,
    r"(?<!\p{L})(?:ma|la|cette|notre|my|the) (?:bobine|timeline)(?!\p{L})",
    "iu"
);
const ECRIT: &str = r"(?<!\p{L})(?:prépar|pose|ajout|rajout|met[sz]?|plac|rempli|compl[èé]t|continu|termin|fini|fai[st]|cré|écri|invent|imagin|propos)\p{L}*(?!\p{L})";
motif!(
    pose_bobine,
    format!(r"{ECRIT}[^.!?]*(?<!\p{{L}})(?:bobine|timeline)(?!\p{{L}})"),
    "iu"
);
motif!(
    pose_scenario,
    format!(r"{ECRIT}[^.!?]*(?<!\p{{L}})(?:scénario|storyboard|découpage)"),
    "iu"
);
motif!(
    pose_prises_vides,
    format!(
        r"{ECRIT}[^.!?]*(?<!\p{{L}})(?:prises|plans)(?!\p{{L}})[^.!?]*(?:vides?(?!\p{{L}})|sans (?:les |rien )?(?:générer|créer|lancer))"
    ),
    "iu"
);
motif!(
    autre_chose,
    r"(?<!\p{L})(?:musique|bruitages?|sons?|voix|export\p{L}*|renomm\p{L}*|(?:une? |l['’])(?:image|photo|vidéo|clip)|juste le texte|texte seulement)(?!\p{L})",
    "iu"
);

/// Si le dernier message de l'utilisateur demande des prises de la bobine (`asksForReel`).
pub fn demande_de_bobine(messages: &[Value]) -> bool {
    let Some(dernier) = messages.last() else { return false };
    let dit = dernier_demande(messages);
    if !ecrit_par_l_utilisateur(dernier) || trouve(autre_chose(), &dit) {
        return false;
    }
    [pose_bobine(), pose_scenario(), pose_prises_vides()]
        .iter()
        .any(|motif| trouve(motif, &dit))
}

/// Si le dernier message parle de la bobine ouverte (« ma bobine ») : `here`.
pub fn sa_bobine_ouverte(messages: &[Value]) -> bool {
    trouve(sa_bobine(), &dernier_demande(messages))
}

/// Ce que la page reçoit pour un film (`filmRequest`) : la demande pour le champ de la Bobine.
#[derive(Debug, Clone, PartialEq)]
pub struct DemandeDeFilm {
    pub demande: String,
    /// Le modèle avait appelé `create_video` pour un clip bien plus long qu'une prise.
    pub propre: bool,
    /// Pour la bobine ouverte, pas une neuve.
    pub ici: bool,
}

/// `filmRequest` : la demande, ou le refus dit au modèle.
pub fn demande_de_film(
    arguments: &str,
    messages: &[Value],
    propre: bool,
) -> Result<DemandeDeFilm, axolithe_core::Probleme> {
    let mut donnee = String::new();
    if !propre
        && let Some(lue) = crate::json::lire(if arguments.is_empty() { "{}" } else { arguments })
        && let Some(demande) = texte(Some(&lue), "request")
    {
        donnee = axolithe_store::js::sans_espaces_autour(demande).to_string();
    }
    let source = if axolithe_store::js::longueur(&donnee) >= 3 {
        donnee
    } else {
        dernier_demande(messages)
    };
    let demande =
        axolithe_store::js::sans_espaces_autour(axolithe_store::texte::debut(&source, DEMANDE_MAX)).to_string();
    if axolithe_store::js::longueur(&demande) < 3 {
        return Err(axolithe_core::Probleme::new(axolithe_core::Code::AgentFilmSansDemande));
    }
    Ok(DemandeDeFilm {
        demande,
        propre,
        ici: sa_bobine_ouverte(messages),
    })
}

impl DemandeDeFilm {
    /// `{ kind: 'film', call, request, own?, here? }`.
    pub fn json(&self, appel: &Value) -> Value {
        let mut objet = serde_json::Map::new();
        objet.insert("kind".into(), json!("film"));
        objet.insert("call".into(), appel.clone());
        objet.insert("request".into(), json!(self.demande));
        if self.propre {
            objet.insert("own".into(), json!(true));
        }
        if self.ici {
            objet.insert("here".into(), json!(true));
        }
        Value::Object(objet)
    }
}
