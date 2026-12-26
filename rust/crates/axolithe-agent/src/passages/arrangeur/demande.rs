//! Ce que le modèle de chat lit quand on lui demande d'arranger une bobine (lib/arrange-prompt.mjs) : une demande à
//! part de la conversation, dont la réponse est un plan en JSON (`lecture`).
//!
//! Son premier lecteur est le petit modèle local, qui suit mal les longues consignes. Donc :
//! - les consignes sont constantes et courtes, en anglais : la bobine, les prises et la demande sont dans le message
//!   de l'utilisateur, et rien d'elles n'est jamais écrit dans les consignes ;
//! - elles ne disent jamais ce qui arrive une fois le plan donné, et ne tiennent aucun exemple à recopier : la forme
//!   du plan seulement, avec « ... » à la place des mots ;
//! - ce que le modèle aurait à déduire lui est dit dans le message : le numéro de chaque bloc, ses instants, ce qu'il
//!   continue, les blocs sans texte, si une suite peut suivre la fin ;
//! - aucun identifiant n'est montré : les blocs par leur numéro, les prises comme « prise 12 », comme la page les dit.

use std::cmp::Ordering;

use axolithe_store::bobines::modele;
use axolithe_store::texte::legende;
use serde_json::{Value, json};

use super::ailleurs;
use super::bobine::{
    A_CREER_COURTE, A_CREER_HABITUELLE, A_CREER_LONGUE, IMAGE_FIXE, Lien, Longueur, Piste, a_creer, lien, piste,
    secondes_de_prise,
};
use crate::avis::{Avis, a_l_avis, avis_demandes};
use crate::citees::{Genre, cites_dans};
use crate::passages::studio::chaine_js;
use crate::passages::texte::{BLANCS, au_dixieme, blancs_en_un, couper, longueur, motif, nombre, trim};

/// Ce qu'un prompt décrit d'une prise, le texte d'une prise à créer, ce que l'utilisateur a écrit.
const DECRIT: usize = 160;
const ECRIT: usize = 240;
const DEMANDE: usize = 2000;
const DIT: usize = 300;
/// Les demandes d'avant montrées, les dernières.
const AVANT: usize = 3;
/// Sous ce temps, un trou noir entre deux blocs n'est pas montré (il se lirait « 0 s »).
const TROU: f64 = 0.05;

fn consigne() -> String {
    format!(
        "You arrange the bobine of a short film: its takes, one after the other on a timeline. You are given the bobine as it is now, in numbered blocks, the takes of the project you may use, and the user's request. Answer with a plan in JSON and nothing else: no words before or after it, no code fence.\n\nA plan does two things:\n- add: new takes after the end of the bobine, in the order of the film, each right after the one before. Only what is new: the blocks already there are never written again, changed or moved.\n- fill: the text of each take to create on the bobine that has none yet, as {{\"block\": its number, \"text\": \"...\"}}.\n\nAn item of add is either a take to create, a new moving shot:\n{{\"text\": \"...\", \"seconds\": 5, \"link\": \"cut\" or \"suite\", \"start\": \"prise N\" or null, \"end\": \"prise N\" or null}}\nor a video of the project, laid whole as it is:\n{{\"take\": \"prise N\"}}\nIt keeps its own length: a shot whose length is asked is a take to create.\n\ntext: the prompt of the video, always in English: two or three sentences, who and what is seen, where and in what light, what happens, how the camera moves. Each text stands on its own: name who and where again, never \"he\" or \"the same place\", and never a take or block number.\nseconds: from {court} to {long}, {usuel} when nothing says otherwise.\nlink: \"suite\" goes on without a cut from the take right before it (a video or a take to create): the same people, the same place, the action continues. \"cut\" starts a new shot. A suite never follows an image, never opens an empty bobine and never has a start image.\nstart, end: the image the take starts on, the image it arrives on, or null. Only an image can be a start or an end, never a video. The same image may end one take and start the next.\nAn image of the project is never laid by itself: to show it, a take to create starts on it or arrives on it, and its text says what moves. Only when the request asks for a still image: {{\"take\": \"prise N\", \"seconds\": {fixe}}}.\nTo go on from a video of the project: lay it, then a suite.\n\nName takes only as \"prise N\" with a number from the list, and blocks only by their number. When the request says neither how many takes nor how long, add three to five. When something asked cannot be done, do the rest.\nsay: one or two sentences for the user: what you arranged, and what you could not do.\nsay is in the language the request itself is written in; every text is in English.\n\nThe plan:\n{{\"asked\": {{\"seconds\": ..., \"shots\": ..., \"reuse\": [...]}}, \"say\": \"...\", \"fill\": [...], \"add\": [...]}}\nasked: what the request's own words fix, written first: seconds, how long all of add must last; shots, how many takes it asks for; reuse, the numbers of the takes already made that it asks you to use. null when its words give no number, [] when they ask for none.\nfill and add may be empty lists.",
        court = nombre(A_CREER_COURTE),
        long = nombre(A_CREER_LONGUE),
        usuel = nombre(A_CREER_HABITUELLE),
        fixe = nombre(IMAGE_FIXE),
    )
}

/// La même pour le modèle local (`simple`) : une seule liste, pas de `fill`, les images et les vidéos du projet en
/// deux listes à elles (mesuré sur sa carte : avec deux listes, il écrivait son film dans `fill`).
fn consigne_simple() -> String {
    format!(
        "You arrange the bobine of a short film: its takes, one after the other on a timeline. You are given the bobine as it is now, the images and the videos of the project, and the user's request. Answer with a plan in JSON and nothing else: no words before or after it, no code fence.\n\nThe plan:\n{{\"asked\": {{\"seconds\": ..., \"shots\": ..., \"reuse\": [...]}}, \"say\": \"...\", \"add\": [...]}}\nasked: what the request's own words fix, written first: seconds, how long all of add must last; shots, how many takes it asks for; reuse, the numbers of the takes already made that it asks you to use. null when its words give no number, [] when they ask for none.\nadd: the new takes, in the order of the film. They go after the end of the bobine. Every take of your film is in add; the blocks already on the bobine are not.\n\nEach item of add is a take to create, a new moving shot:\n{{\"text\": \"...\", \"seconds\": 5, \"link\": \"cut\" or \"suite\", \"start\": \"prise N\" or null, \"end\": \"prise N\" or null}}\ntext: always in English: one or two sentences, what is seen and what happens in that take. Each text stands on its own: name who and where again, and never a take number.\nseconds: from {court} to {long}, {usuel} when nothing says otherwise. A length the request gives is kept exactly.\nstart: an image of the list the take starts on, or null. end: an image of the list it arrives on, or null. Only images, never a video.\nlink: \"cut\" is a new shot. \"suite\" is the same shot going on from the take right before it, with no start image. The first take of an empty bobine is a cut.\nTo show an image of the project, start or end a take on it.\nA video of the project is laid whole as it is with {{\"take\": \"prise N\"}}, in place of a take to create.\n\nWhen the request says neither how many takes nor how long, add three to five. When something asked cannot be done, do the rest.\nsay: one or two sentences for the user: what you arranged, and what you could not do.\nsay is in the language the request itself is written in; every text is in English.",
        court = nombre(A_CREER_COURTE),
        long = nombre(A_CREER_LONGUE),
        usuel = nombre(A_CREER_HABITUELLE),
    )
}

motif!(
    /// Ce qui laisserait le modèle écrire un identifiant de l'application : aucun n'atteint un message.
    uuid,
    r"(?i)[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
);
motif!(dernier_mot, format!(r"[{BLANCS}]+[^{BLANCS}]*$"));
motif!(fin_ponctuee, format!(r"[{BLANCS},;:.]+$"));
motif!(fin_de_phrase, r"[.!?…]$");

/// Un texte sur une ligne, sans identifiants, coupé à un mot dans `plus` caractères (`plain`).
fn a_plat(texte: &Value, plus: usize) -> String {
    let sans = uuid().replace_all(&chaine_js(texte), "…").into_owned();
    let plat = trim(&blancs_en_un(&sans)).to_string();
    if longueur(&plat) <= plus {
        return plat;
    }
    let tete = couper(&plat, plus - 1);
    let mot = dernier_mot().replace(&tete, "").into_owned();
    let garde = if longueur(&mot) as f64 > plus as f64 / 2.0 {
        mot
    } else {
        tete
    };
    fin_ponctuee().replace(&garde, "").into_owned() + "…"
}

/// Ce qu'une prise montre, entre les guillemets du message (les siens deviennent simples).
fn cite(texte: &Value, plus: usize) -> String {
    a_plat(texte, plus).replace('"', "'")
}

fn secs(valeur: f64) -> String {
    nombre(au_dixieme(valeur))
}

fn liste(valeur: Option<&Value>) -> Vec<&Value> {
    valeur
        .and_then(Value::as_array)
        .map(|l| l.iter().filter(|v| v.is_object()).collect())
        .unwrap_or_default()
}

fn f(plan: &Value, cle: &str) -> f64 {
    plan.get(cle).and_then(Value::as_f64).unwrap_or(f64::NAN)
}

/// La légende d'un prompt de boîtes (MOSS Image), jamais leur JSON ; tout autre texte tel quel.
fn legende_de(prompt: Option<&Value>) -> Value {
    match prompt {
        Some(Value::String(texte)) => json!(legende(texte)),
        Some(autre) => autre.clone(),
        None => Value::Null,
    }
}

/// Les prises du projet, et celles que la bobine montre d'ailleurs (`ailleurs`), lues une fois.
struct Prises<'a> {
    fiches: Vec<&'a Value>,
}

impl<'a> Prises<'a> {
    /// Le numéro d'une prise comme la page le montre (« Prise 12 »), ou rien.
    fn numero(fiche: &Value, sortie: Option<&Value>) -> Option<i64> {
        let sorties = fiche.get("outputs");
        let rang = sortie.map_or(0.0, |s| s.as_f64().unwrap_or(f64::NAN));
        let a = if rang.fract() == 0.0 && rang >= 0.0 {
            sorties
                .and_then(|s| s.get(rang as usize))
                .and_then(|s| s.get("take"))
                .filter(|t| !t.is_null())
        } else {
            None
        };
        let take = a.or_else(|| sorties.and_then(|s| s.get(0)).and_then(|s| s.get("take")));
        axolithe_store::js::entier(take)
    }

    /// Son numéro, et d'où elle vient quand ce n'est pas du projet.
    fn nom(fiche: &Value, sortie: Option<&Value>) -> Option<String> {
        let numero = Prises::numero(fiche, sortie).filter(|n| *n != 0)?;
        Some(format!("prise {numero}{}", ailleurs::d_ou(fiche, sortie)))
    }

    fn vrai_numero(fiche: &Value) -> Option<i64> {
        Prises::numero(fiche, None).filter(|n| *n != 0)
    }

    /// La fiche d'une source (`recordOf`) : la prise de son `runId`, dans sa conversation.
    fn de_source(&self, source: Option<&Value>) -> Option<usize> {
        let source = source.filter(|s| axolithe_store::js::vrai(Some(s)))?;
        self.fiches.iter().position(|fiche| {
            let meme_id = match (fiche.get("id"), source.get("runId")) {
                (None, None) => true,
                (Some(a), Some(b)) => crate::valeur::identiques(a, b),
                (Some(_), None) | (None, Some(_)) => false,
            };
            fn conversation(v: &Value) -> Option<&Value> {
                v.get("conversationId").filter(|c| axolithe_store::js::vrai(Some(c)))
            }
            let meme_conversation = match (conversation(source), conversation(fiche)) {
                (Some(a), Some(b)) => crate::valeur::identiques(a, b),
                (Some(_) | None, Some(_) | None) => true,
            };
            meme_id && meme_conversation
        })
    }

    fn nom_de(&self, source: Option<&Value>) -> Option<String> {
        let fiche = self.fiches[self.de_source(source)?];
        let sortie = source.and_then(|s| s.get("output")).filter(|s| !s.is_null());
        Prises::nom(fiche, Some(sortie.unwrap_or(&json!(0))))
    }

    fn par_numero(&self, numero: i64) -> Option<usize> {
        self.fiches
            .iter()
            .position(|fiche| Prises::numero(fiche, None) == Some(numero))
    }
}

fn montree(fiche: &Value) -> bool {
    matches!(piste(fiche), Piste::Video | Piste::Image)
}

fn blocs(liste: &[usize]) -> String {
    format!(
        "block{} {}",
        if liste.len() > 1 { "s" } else { "" },
        liste.iter().map(usize::to_string).collect::<Vec<_>>().join(", ")
    )
}

/// Un bloc de la bobine : son numéro, ses instants, ce qu'il est, et ce qu'il continue.
fn ligne_de_bloc(
    bobine: &Value,
    plans: &[Value],
    rang: usize,
    prises: &Prises<'_>,
    longueur_de: Longueur<'_>,
) -> String {
    let plan = &plans[rang];
    let duree = f(plan, "to") - f(plan, "from");
    let tete = format!(
        "Block {}, from {} to {} s ({} s): ",
        rang + 1,
        secs(f(plan, "at")),
        secs(f(plan, "at") + duree),
        secs(duree)
    );
    if a_creer(plan) {
        // Lu comme la Bobine le lit : seule une suite jointe à ce qui est avant elle le continue.
        let comment = match lien(bobine, plan.get("id").unwrap_or(&Value::Null), longueur_de) {
            Lien::Image | Lien::Propre => "cut".to_string(),
            Lien::Detachee => "suite, not joined to the block before it".to_string(),
            Lien::Faite => "suite of block undefined".to_string(),
            Lien::Attente { avant } | Lien::Coupe { avant } | Lien::Suite { avant, .. } => {
                format!("suite of block {avant}")
            }
        };
        let prompt = plan
            .get("todo")
            .and_then(|t| t.get("prompt"))
            .and_then(Value::as_str)
            .map(trim)
            .unwrap_or_default();
        let image = |cote: &str| {
            let source = plan
                .get("photos")
                .and_then(|p| p.get(cote))
                .filter(|s| axolithe_store::js::vrai(Some(s)));
            let Some(source) = source else {
                return String::new();
            };
            let qui = if cote == "start" { "Starts" } else { "Ends" };
            match prises.nom_de(Some(source)) {
                Some(nom) => format!(" {qui} on image {nom}."),
                None => format!(" {qui} on an image no longer in the project."),
            }
        };
        let texte = if prompt.is_empty() {
            "No text yet.".to_string()
        } else {
            format!("Text: \"{}\"", cite(&json!(prompt), ECRIT))
        };
        return format!(
            "{tete}take to create, {comment}. {texte}{}{}",
            image("start"),
            image("end")
        );
    }
    let fiche = prises.de_source(plan.get("source")).map(|rang| prises.fiches[rang]);
    let nom = prises.nom_de(plan.get("source"));
    let dit = cite(&legende_de(fiche.and_then(|f| f.get("prompt"))), DECRIT);
    let apropos = if dit.is_empty() {
        ".".to_string()
    } else {
        format!(": \"{dit}\"")
    };
    let image = plan.get("kind").and_then(Value::as_str) == Some("image");
    let Some(nom) = nom else {
        return format!(
            "{tete}{} {}.",
            if image { "an image" } else { "a video" },
            if fiche.is_some() {
                "that has no number"
            } else {
                "no longer in the project"
            }
        );
    };
    if image {
        return format!("{tete}image {nom}, still{apropos}");
    }
    let entiere = longueur_de(plan.get("source").unwrap_or(&Value::Null));
    let montre = match entiere.filter(|e| *e > 0.0) {
        None => String::new(),
        Some(entiere) if f(plan, "from") < 0.06 && (f(plan, "to") - entiere).abs() <= 0.06 => ", shown whole".into(),
        Some(entiere) => format!(
            ", shown from {} to {} s of its {} s",
            secs(f(plan, "from")),
            secs(f(plan, "to")),
            secs(entiere)
        ),
    };
    format!("{tete}video {nom}{montre}{apropos}")
}

/// Ce qui peut suivre la fin de la bobine : une suite, ou d'abord une coupe.
fn ligne_de_fin(bobine: &Value, plans: &[Value], longueur_de: Longueur<'_>) -> String {
    let Some(dernier) = plans.last() else {
        return "The bobine is empty: what you add opens the film, and its first take is a cut.".into();
    };
    let video = dernier.get("kind").and_then(Value::as_str) == Some("video");
    let quoi = if a_creer(dernier) {
        "a take to create: a suite may continue it"
    } else if dernier.get("kind").and_then(Value::as_str) == Some("image") {
        "an image: what you add first is a cut"
    } else {
        let entiere = if video {
            longueur_de(dernier.get("source").unwrap_or(&Value::Null))
        } else {
            None
        };
        match entiere.filter(|e| *e > 0.0) {
            None => "a video: what you add first is a cut",
            Some(entiere) if (f(dernier, "to") - entiere).abs() <= 0.06 => {
                "a video shown to its end: a suite may continue it"
            }
            Some(_) => "a video cut before its end: what you add first is a cut",
        }
    };
    format!(
        "The bobine ends at {} s with block {}, {quoi}.",
        secs(modele::secondes_du_film(bobine)),
        plans.len()
    )
}

/// Où la bobine montre les prises du projet : pour chaque fiche (par son rang), les blocs qui sont cette prise, et
/// ceux qui commencent ou finissent sur elle, dans l'ordre où la bobine les rencontre.
fn places_des_prises(plans: &[Value], prises: &Prises<'_>) -> Vec<(usize, Vec<usize>, Vec<usize>)> {
    let mut posees: Vec<(usize, usize, bool)> = Vec::new();
    for (rang, plan) in plans.iter().enumerate() {
        if let Some(fiche) = prises.de_source(plan.get("source")) {
            posees.push((fiche, rang + 1, true));
        }
        for cote in ["start", "end"] {
            if let Some(fiche) = prises.de_source(plan.get("photos").and_then(|p| p.get(cote))) {
                posees.push((fiche, rang + 1, false));
            }
        }
    }
    let mut sortie: Vec<(usize, Vec<usize>, Vec<usize>)> = Vec::new();
    for (fiche, bloc, posee) in posees {
        let place = match sortie.iter().position(|(rang, _, _)| *rang == fiche) {
            Some(place) => place,
            None => {
                sortie.push((fiche, Vec::new(), Vec::new()));
                sortie.len() - 1
            }
        };
        if posee {
            sortie[place].1.push(bloc);
        } else if !sortie[place].2.contains(&bloc) {
            sortie[place].2.push(bloc);
        }
    }
    sortie
}

/// Les deux avis que le monteur regarde, et leur nom dit au modèle.
const MEILLEURS: [(Avis, &str); 2] = [(Avis::Favorite, "favourite"), (Avis::Like, "liked")];

/// Si l'utilisateur a donné cet avis à une prise de la liste (sa première sortie, qui porte son numéro).
fn marquee(fiche: &Value, avis: Avis) -> bool {
    let premiere = fiche.get("outputs").and_then(|s| s.get(0)).filter(|p| !p.is_null());
    a_l_avis(premiere.unwrap_or(&json!({})), avis)
}

/// Les prises du projet comme le modèle les lit (`takesText`).
fn texte_des_prises(plans: &[Value], prises: &Prises<'_>, plus: f64, demande: &str, simple: bool) -> String {
    let toutes: Vec<usize> = (0..prises.fiches.len())
        .filter(|rang| montree(prises.fiches[*rang]) && Prises::vrai_numero(prises.fiches[*rang]).is_some())
        .collect();
    let demandees: Vec<i64> = cites_dans(demande)
        .into_iter()
        .filter(|c| c.genre == Genre::Prise)
        .map(|c| c.numero)
        .collect();
    let voulus = avis_demandes(&[json!({ "role": "user", "content": demande })]);
    let places = places_des_prises(plans, prises);
    let nommees: Vec<usize> = places
        .iter()
        .map(|(rang, _, _)| Some(*rang))
        .chain(demandees.iter().map(|n| prises.par_numero(*n)))
        .flatten()
        .filter(|rang| toutes.contains(rang))
        .collect();
    let gardables: Vec<usize> = toutes
        .iter()
        .copied()
        .filter(|rang| {
            !marquee(prises.fiches[*rang], Avis::Dislike) || voulus.contains(&Avis::Dislike) || nommees.contains(rang)
        })
        .collect();
    let numero = |rang: usize| Prises::numero(prises.fiches[rang], None).unwrap_or(0);
    let date = |rang: usize| prises.fiches[rang].get("createdAt").map(chaine_js).unwrap_or_default();
    let mut recentes = gardables.clone();
    // (Les plus récentes par leur date, sinon par leur numéro : les numéros d'un projet ne font que croître.)
    recentes.sort_by(|a, b| match date(*b).cmp(&date(*a)) {
        Ordering::Equal => numero(*b).cmp(&numero(*a)),
        autre @ (Ordering::Less | Ordering::Greater) => autre,
    });
    let place = if plus.is_finite() {
        plus.floor().max(0.0) as usize
    } else {
        40
    };
    let meilleures: Vec<usize> = MEILLEURS
        .iter()
        .flat_map(|(avis, _)| {
            recentes
                .iter()
                .copied()
                .filter(|rang| marquee(prises.fiches[*rang], *avis))
                .collect::<Vec<_>>()
        })
        .collect();
    let premieres = &meilleures[..meilleures.len().min(if voulus.is_empty() { place / 2 } else { place })];
    let mut gardees: Vec<usize> = Vec::new();
    for rang in nommees.iter().chain(premieres).chain(&recentes) {
        if !gardees.contains(rang) {
            gardees.push(*rang);
        }
    }
    gardees.truncate(place);
    let ligne = |rang: usize| {
        let fiche = prises.fiches[rang];
        let quoi = if piste(fiche) == Piste::Video {
            match secondes_de_prise(Some(fiche)) {
                Some(s) if s != 0.0 => format!("video of {} s", secs(s)),
                Some(_) | None => "video".into(),
            }
        } else {
            "image".into()
        };
        let avis = MEILLEURS
            .iter()
            .find(|(avis, _)| marquee(fiche, *avis))
            .map_or(String::new(), |(_, nom)| format!(", {nom}"));
        let (posee, image) = places
            .iter()
            .find(|(r, _, _)| *r == rang)
            .map_or((Vec::new(), Vec::new()), |(_, p, i)| (p.clone(), i.clone()));
        let ou = format!(
            "{}{}",
            if posee.is_empty() {
                String::new()
            } else {
                format!(", laid as {}", blocs(&posee))
            },
            if image.is_empty() {
                String::new()
            } else {
                format!(", photo of {}", blocs(&image))
            }
        );
        let dit = cite(&legende_de(fiche.get("prompt")), DECRIT);
        let apropos = if !posee.is_empty() {
            String::new()
        } else if dit.is_empty() {
            ", no description".into()
        } else {
            format!(": \"{dit}\"")
        };
        let nom = Prises::nom(fiche, None).unwrap_or_default();
        format!("{nom}, {quoi}{avis}{ou}{apropos}")
    };
    let mut triees = gardees.clone();
    triees.sort_by_key(|rang| numero(*rang));
    let mut lignes: Vec<String> = Vec::new();
    if gardables.is_empty() {
        lignes.push(format!(
            "{}: start and end stay null, and add holds only takes to create.",
            if toutes.is_empty() {
                "The project has no image or video yet"
            } else {
                "No take of the project may be used"
            }
        ));
    } else if simple {
        // Pour le modèle local : ce qui peut commencer ou finir une prise, à part de ce qui ne peut que se poser.
        let images: Vec<usize> = triees
            .iter()
            .copied()
            .filter(|r| piste(prises.fiches[*r]) == Piste::Image)
            .collect();
        let videos: Vec<usize> = triees
            .iter()
            .copied()
            .filter(|r| piste(prises.fiches[*r]) == Piste::Video)
            .collect();
        if !images.is_empty() {
            lignes.push("The images of the project, to start or to end a take on:".into());
            lignes.extend(images.iter().map(|r| ligne(*r)));
        }
        if !videos.is_empty() {
            lignes.push(format!(
                "{}The videos already made, never a start nor an end; lay one only if the request asks for it:",
                if images.is_empty() { "" } else { "\n" }
            ));
            lignes.extend(videos.iter().map(|r| ligne(*r)));
        }
        if gardees.len() < gardables.len() {
            lignes.push(format!(
                "({} older takes of the project are left out.)",
                gardables.len() - gardees.len()
            ));
        }
    } else {
        lignes.push(if gardees.len() < gardables.len() {
            format!(
                "The takes already made that you may name ({} of {}, the older ones left out); lay a video of them only if the request asks for it:",
                gardees.len(),
                gardables.len()
            )
        } else {
            "The takes already made that you may name; lay a video of them only if the request asks for it:".into()
        });
        lignes.extend(triees.iter().map(|r| ligne(*r)));
    }
    if gardees.iter().any(|r| meilleures.contains(r)) {
        lignes.push(
            "favourite, liked: the takes the user marked as their best. When several would do, use one of these."
                .into(),
        );
    }
    for avis in &voulus {
        let Some((_, nom)) = MEILLEURS.iter().find(|(a, _)| a == avis) else {
            continue;
        };
        if !meilleures.iter().any(|r| marquee(prises.fiches[*r], *avis)) {
            lignes.push(format!("No take of the project is marked {nom}: say so."));
        }
    }
    if toutes.len() > gardables.len() {
        lignes.push(format!(
            "(Takes the user does not like, left out: {}.)",
            toutes.len() - gardables.len()
        ));
    }
    // Ce que la demande nomme et qu'aucun plan ne pose est dit, pour que le modèle le dise plutôt que de l'inventer.
    let manquantes: Vec<i64> = demandees
        .iter()
        .copied()
        .filter(|n| prises.par_numero(*n).is_none())
        .collect();
    let non_montrees: Vec<i64> = demandees
        .iter()
        .copied()
        .filter(|n| prises.par_numero(*n).is_some_and(|r| !montree(prises.fiches[r])))
        .collect();
    let (objets, sons): (Vec<i64>, Vec<i64>) = non_montrees.into_iter().partition(|n| {
        prises
            .par_numero(*n)
            .is_some_and(|r| piste(prises.fiches[r]) == Piste::Objet)
    });
    let noms = |liste: &[i64]| {
        liste
            .iter()
            .map(|n| format!("prise {n}"))
            .collect::<Vec<_>>()
            .join(", ")
    };
    if !objets.is_empty() {
        lignes.push(format!("An object in 3D, which a plan cannot lay: {}.", noms(&objets)));
    }
    if !manquantes.is_empty() {
        lignes.push(format!("Not in this project: {}.", noms(&manquantes)));
    }
    if !sons.is_empty() {
        lignes.push(format!("A sound, which a plan cannot lay: {}.", noms(&sons)));
    }
    lignes.join("\n")
}

/// L'état de la bobine et les prises du projet, comme le modèle les lit (`bobineText`). Les blocs sont numérotés de
/// 1 dans l'ordre du film, les trous noirs entre eux sans numéro. `longueur_de(source)` : la longueur d'une vidéo du
/// projet en secondes, ou rien (par défaut lue dans `prises`). `demande` : ce que l'utilisateur demande, pour que les
/// prises qu'elle nomme soient listées d'abord.
pub fn texte_de_bobine(
    bobine: &Value,
    prises: &[Value],
    longueur_de: Option<Longueur<'_>>,
    plus: f64,
    demande: &str,
    simple: bool,
) -> String {
    let fiches = Prises {
        fiches: prises.iter().filter(|p| p.is_object()).collect(),
    };
    let par_defaut = |source: &Value| secondes_de_prise(fiches.de_source(Some(source)).map(|r| fiches.fiches[r]));
    let longueur_de: Longueur<'_> = match longueur_de {
        Some(longueur_de) => longueur_de,
        None => &par_defaut,
    };
    let mut formee = match bobine {
        Value::Object(objet) => objet.clone(),
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) => serde_json::Map::new(),
    };
    formee.insert(
        "plans".into(),
        Value::Array(liste(bobine.get("plans")).into_iter().cloned().collect()),
    );
    let formee = Value::Object(formee);
    let plans = modele::places(formee["plans"].as_array().map(Vec::as_slice).unwrap_or_default());
    // (Son nom quand il en a reçu un : « Le renard en hiver » dit de quoi parle le film.)
    let nom = cite(formee.get("name").unwrap_or(&Value::Null), 80);
    let mut lignes: Vec<String> = Vec::new();
    if !plans.is_empty() {
        let nomme = if nom.is_empty() || nom == "Sans titre" {
            String::new()
        } else {
            format!(" \"{nom}\"")
        };
        lignes.push(format!("The bobine{nomme} now:"));
    }
    let mut fin = 0.0;
    for rang in 0..plans.len() {
        let plan = &plans[rang];
        if f(plan, "at") - fin >= TROU {
            lignes.push(format!(
                "Black gap, from {} to {} s ({} s): not a block.",
                secs(fin),
                secs(f(plan, "at")),
                secs(f(plan, "at") - fin)
            ));
        }
        lignes.push(ligne_de_bloc(&formee, &plans, rang, &fiches, longueur_de));
        fin = f(plan, "at") + (f(plan, "to") - f(plan, "from"));
    }
    lignes.push(ligne_de_fin(&formee, &plans, longueur_de));
    let vides: Vec<usize> = plans
        .iter()
        .enumerate()
        .filter(|(_, plan)| {
            a_creer(plan)
                && plan
                    .get("todo")
                    .and_then(|t| t.get("prompt"))
                    .and_then(Value::as_str)
                    .map(trim)
                    .unwrap_or_default()
                    .is_empty()
        })
        .map(|(rang, _)| rang + 1)
        .collect();
    // (Pas dit au modèle local, qui n'a pas de `fill` : ce serait l'inviter à les écrire.)
    if !vides.is_empty() && !simple {
        lignes.push(format!("Takes to create with no text yet: {}.", blocs(&vides)));
    }
    format!(
        "{}\n\n{}",
        lignes.join("\n"),
        texte_des_prises(&plans, &fiches, plus, demande, simple)
    )
}

/// La Distribution du projet dite au modèle (`castText`) : les noms à écrire tels quels dans les textes des prises
/// (la page y joint leurs images et leur ligne « Toujours »). Vide quand elle l'est.
pub fn texte_de_distribution(membres: &[Value]) -> String {
    let lignes: Vec<String> = membres
        .iter()
        .filter(|m| m.is_object())
        .take(60)
        .filter(|m| !a_plat(m.get("name").unwrap_or(&Value::Null), 40).is_empty())
        .map(|membre| {
            let autres: Vec<String> = membre
                .get("aliases")
                .and_then(Value::as_array)
                .map(|mots| {
                    mots.iter()
                        .map(|mot| a_plat(mot, 40))
                        .filter(|mot| !mot.is_empty())
                        .collect()
                })
                .unwrap_or_default();
            let allure = a_plat(membre.get("always").unwrap_or(&Value::Null), 400);
            let genre = match membre.get("kind").and_then(Value::as_str) {
                Some("place") => "place",
                Some(_) | None => "character",
            };
            format!(
                "- {} ({genre}{}){}",
                a_plat(membre.get("name").unwrap_or(&Value::Null), 40),
                if autres.is_empty() {
                    String::new()
                } else {
                    format!(", also called {}", autres.join(", "))
                },
                if allure.is_empty() {
                    String::new()
                } else {
                    format!(": {allure}")
                }
            )
        })
        .collect();
    if lignes.is_empty() {
        return String::new();
    }
    format!(
        "The characters and places of this project. When a take shows one of them, write its name as it is here in its text: the application then gives the model its picture and adds its look after the text, so do not describe that look again.\n{}",
        lignes.join("\n")
    )
}

/// Ce que reçoit une demande à l'arrangeur.
#[derive(Clone, Copy)]
pub struct Demande<'a> {
    pub bobine: &'a Value,
    pub prises: &'a [Value],
    pub longueur_de: Option<Longueur<'a>>,
    pub demande: &'a Value,
    /// Les demandes d'avant sur cette bobine, `[{ request, say }]`, les plus anciennes d'abord.
    pub avant: &'a [Value],
    pub preferences: &'a str,
    pub plus: f64,
    pub simple: bool,
    pub distribution: &'a [Value],
}

/// Les messages de la demande (`arrangeMessages`) : les consignes, les mêmes pour toute bobine et toute demande ;
/// puis la bobine, les prises, la Distribution, les demandes d'avant, les consignes de l'utilisateur (qui
/// l'emportent), et la demande en dernier, au plus près de la réponse.
pub fn messages(d: &Demande<'_>) -> Value {
    let demande = a_plat(d.demande, DEMANDE);
    let avant: Vec<String> = d
        .avant
        .iter()
        .filter(|item| item.is_object() && !a_plat(item.get("request").unwrap_or(&Value::Null), DIT).is_empty())
        .collect::<Vec<_>>()
        .iter()
        .rev()
        .take(AVANT)
        .rev()
        .map(|item| {
            let dit = a_plat(item.get("say").unwrap_or(&Value::Null), DIT);
            format!(
                "- « {} »{}",
                a_plat(item.get("request").unwrap_or(&Value::Null), DIT),
                if dit.is_empty() {
                    String::new()
                } else {
                    format!(" You answered: « {dit} »")
                }
            )
        })
        .collect();
    let souhaits = a_plat(&json!(d.preferences), DEMANDE);
    let mut parts = vec![texte_de_bobine(
        d.bobine,
        d.prises,
        d.longueur_de,
        d.plus,
        &demande,
        d.simple,
    )];
    let distribution = texte_de_distribution(d.distribution);
    if !distribution.is_empty() {
        parts.push(distribution);
    }
    if !avant.is_empty() {
        parts.push(format!(
            "Earlier requests on this bobine, oldest first (the bobine above is what came of them):\n{}",
            avant.join("\n")
        ));
    }
    if !souhaits.is_empty() {
        parts.push(format!(
            "The user's standing instructions, which come first where they differ: {souhaits}"
        ));
    }
    parts.push(format!(
        "The request (say in its language, every text in English):\n{}\nAnswer with the JSON plan only.",
        if demande.is_empty() {
            "(no words: go on with the film)".to_string()
        } else {
            format!("« {demande} »")
        }
    ));
    json!([
        { "role": "system", "content": if d.simple { consigne_simple() } else { consigne() } },
        { "role": "user", "content": parts.join("\n\n") },
    ])
}

/// Le message qui redemande le plan après une réponse illisible (une fois) : ce qui n'allait pas, puis la forme.
pub fn message_de_reprise(raison: &str, simple: bool) -> Value {
    let pourquoi = a_plat(&json!(raison), DIT);
    let forme = if simple {
        r#"{"asked": {...}, "say": "...", "add": [...]}"#
    } else {
        r#"{"asked": {...}, "say": "...", "fill": [...], "add": [...]}"#
    };
    let dit = if pourquoi.is_empty() {
        ".".to_string()
    } else {
        format!(
            ": {pourquoi}{}",
            if fin_de_phrase().is_match(&pourquoi) { "" } else { "." }
        )
    };
    json!({
        "role": "user",
        "content": format!("Your answer could not be read as the plan{dit}\nAnswer again with the JSON plan only, {forme}, with no words before or after it."),
    })
}
