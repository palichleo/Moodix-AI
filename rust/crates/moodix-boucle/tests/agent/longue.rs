//! Une longue conversation reste juste : des conversations fabriquées au hasard (graine fixe), jouées par la vraie boucle
//! contre un faux modèle qui compte et refuse comme un vrai. Chaque demande qu'il reçoit, et la forme qu'elle prend chez
//! chaque service, tient les mêmes règles (`regles`). Quand l'une rate, l'essai retire de la conversation tout ce qui n'y
//! est pour rien, et dit ce qu'il en reste.

use std::collections::{HashSet, VecDeque};

use super::*;
use moodix_agent::compaction::{estimation, resume};
use moodix_distants::connexions::{AvecCle, Champs, Connexion};
use moodix_distants::{Precision, chatgpt, claude, compatible};

/// Un générateur de quelques lignes (splitmix64) : la même graine donne la même conversation partout.
struct Hasard(u64);

impl Hasard {
    fn tirer(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    /// Un nombre de `min` à `max`.
    fn entre(&mut self, min: usize, max: usize) -> usize {
        min + (self.tirer() % (max - min + 1) as u64) as usize
    }

    /// Vrai une fois sur `n`.
    fn une_fois_sur(&mut self, n: usize) -> bool {
        self.entre(1, n) == 1
    }

    /// Un texte marqué `[marque]`, d'une phrase le plus souvent, parfois de plusieurs pages (`long` octets au plus).
    fn texte(&mut self, marque: &str, long: usize) -> String {
        let octets = match self.entre(0, 9) {
            0 => long,
            1 | 2 => long / 4,
            _ => self.entre(5, 200),
        };
        let mot = ["été ", "fn main() {} ", "phare ", "« dit-il »\n", "0123456789 "][self.entre(0, 4)];
        format!("[{marque}] {}", mot.repeat(octets / mot.len() + 1))
    }
}

/// Le modèle qui répond à un message.
#[derive(Debug, Clone, PartialEq)]
struct Sorte {
    nom: &'static str,
    distant: bool,
    vision: bool,
    /// Ses consignes : celles d'un grand modèle.
    grand: bool,
    /// Ce que sa fenêtre laisse à la conversation, consignes, outils et réponse ôtés.
    libre: u64,
    /// Ses jetons pour cent jetons estimés.
    facteur: u64,
    /// La fenêtre que Moodix lui croit, pour cent jetons de la vraie : réglée trop grande, il refuse des demandes.
    annonce: u64,
}

/// Un modèle de cet ordinateur : il voit les images, et sa fenêtre est celle du moteur.
const fn local(nom: &'static str, libre: u64, facteur: u64) -> Sorte {
    Sorte {
        nom,
        distant: false,
        vision: true,
        grand: false,
        libre,
        facteur,
        annonce: 100,
    }
}

/// Un grand modèle en ligne.
const fn en_ligne(nom: &'static str, libre: u64, facteur: u64) -> Sorte {
    Sorte {
        distant: true,
        grand: true,
        ..local(nom, libre, facteur)
    }
}

const SORTES: [Sorte; 7] = [
    local("petit", 26_000, 100),
    local("qwen", 200_000, 80),
    local("glimmer", 45_000, 110),
    Sorte {
        vision: false,
        grand: false,
        ..en_ligne("mistral", 60_000, 90)
    },
    en_ligne("chatgpt", 330_000, 85),
    en_ligne("claude", 34_000, 115),
    Sorte {
        annonce: 150,
        ..en_ligne("trop annoncé", 40_000, 100)
    },
];
const SORTIE: u64 = 4_096;

/// Une réponse du faux modèle.
#[derive(Debug, Clone)]
enum Dite {
    Mots(String),
    Appels(Vec<(&'static str, Value)>),
    /// Trop de demandes : la même demande revient.
    Trop,
    /// Un message de l'utilisateur arrive pendant qu'il écrit ces appels.
    Coupee(Vec<(&'static str, Value)>, String),
}

/// Un message envoyé, et ce que le modèle y répond.
#[derive(Debug, Clone)]
struct Envoi {
    mots: String,
    sorte: usize,
    reponses: Vec<Dite>,
    /// Ses résumés, quand on lui en demande : ses mots et leur fin.
    resumes: Vec<(String, &'static str)>,
}

/// Une conversation gardée, puis les messages qu'on y envoie.
#[derive(Debug, Clone)]
struct Histoire {
    passe: Vec<Vec<Value>>,
    envois: Vec<Envoi>,
}

fn lecture(h: &mut Hasard) -> (&'static str, Value) {
    match h.entre(0, 4) {
        0 => ("read", json!({"path": "absent.txt"})),
        1 => ("glob", json!({"pattern": format!("*{}.txt", h.entre(0, 9))})),
        _ => {
            let nom = ["a.txt", "b.txt", "c.txt"][h.entre(0, 2)];
            ("read", json!({"path": nom, "offset": h.entre(1, 50)}))
        }
    }
}

/// Un échange gardé : un message (ou deux, l'un arrivé pendant la réponse), des réponses et leurs appels.
fn echange(h: &mut Hasard, rang: usize, image: &str, long: usize) -> Vec<Value> {
    let sien = if h.une_fois_sur(40) { 150_000 } else { long };
    let mots = h.texte(&format!("u{rang}"), sien);
    let mut messages = vec![match h.une_fois_sur(10) {
        true => json!({"role": "user", "content": [
            {"type": "text", "text": mots},
            {"type": "image_url", "file": image, "ref": format!("#ref{}", rang + 1)},
        ]}),
        false => json!({"role": "user", "content": mots}),
    }];
    let mut numero = 0;
    for passage in 0..h.entre(0, 3) {
        let mut appels = Vec::new();
        let mut resultats = Vec::new();
        for _ in 0..h.entre(1, 3) {
            // Un service qui numérote ses appels depuis zéro à chaque réponse.
            let id = if h.une_fois_sur(3) {
                format!("call_{numero}")
            } else {
                format!("call_{rang}_{numero}")
            };
            numero += 1;
            let marque = format!("r{rang}-{numero}");
            let (nom, arguments, contenu) = match h.entre(0, 9) {
                0 => ("shell", json!({"command": "cargo test"}).to_string(), String::new()),
                1 => (
                    "edit",
                    json!({"path": "a.txt", "oldString": "x", "newString": "y"}).to_string(),
                    format!("[{marque}] Error: oldString not found"),
                ),
                2 => (
                    "task",
                    json!({"description": "Chercher", "prompt": "Cherche.", "subagent_type": "explore"}).to_string(),
                    format!(
                        "<task id=\"t{marque}\" state=\"completed\"><task_result>[{marque}] Rien.</task_result></task>"
                    ),
                ),
                3 => (
                    "create_image",
                    json!({"prompt": "Un phare"}).to_string(),
                    json!({"status": "success", "run_id": marque, "takes": [rang + 1], "note": "Faite."}).to_string(),
                ),
                4 => (
                    "glob",
                    ["[]", "null", "\"{\\\"pattern\\\":\\\"*\\\"}\""][h.entre(0, 2)].to_string(),
                    format!("[{marque}] Error: pattern is required"),
                ),
                _ => {
                    let (nom, arguments) = lecture(h);
                    (nom, arguments.to_string(), h.texte(&marque, 2 * long))
                }
            };
            appels.push(json!({"id": id, "type": "function", "function": {"name": nom, "arguments": arguments}}));
            resultats.push(json!({"role": "tool", "tool_call_id": id, "content": contenu}));
        }
        let mut reponse = json!({"role": "assistant", "content": if h.une_fois_sur(2) { String::new() } else { format!("[a{rang}-{passage}] Je regarde.") }, "tool_calls": appels});
        if h.une_fois_sur(2) {
            reponse["reasoning_content"] = json!(h.texte(&format!("p{rang}-{passage}"), long));
        }
        messages.push(reponse);
        messages.extend(resultats);
        if h.une_fois_sur(8) {
            messages.push(json!({"role": "user", "internal": true, "content": format!("[n{rang}-{passage}] Error: 1 tool call(s) of your last answer were not run.")}));
        }
    }
    match h.entre(0, 9) {
        // Arrêtée avant ses mots, ou pendant qu'elle réfléchissait.
        0 => {
            messages.push(json!({"role": "assistant", "content": "", "reasoning_content": format!("[p{rang}] Voyons")}))
        }
        1 => messages.push(json!({"role": "assistant", "content": ""})),
        // Restée sans réponse : le message suivant vient aussitôt après.
        2 => {}
        _ => messages.push(json!({"role": "assistant", "content": h.texte(&format!("a{rang}"), long)})),
    }
    messages
}

fn histoire(graine: u64, image: &str) -> Histoire {
    let mut h = Hasard(graine);
    // Beaucoup d'échanges courts, ou quelques-uns longs.
    let (combien, long) = if h.une_fois_sur(4) {
        (h.entre(80, 200), 900)
    } else {
        (h.entre(0, 20), 12_000)
    };
    let passe = (0..combien).map(|rang| echange(&mut h, rang, image, long)).collect();
    let mut sorte = h.entre(0, SORTES.len() - 1);
    let envois = (0..h.entre(1, 4))
        .map(|rang| {
            if h.une_fois_sur(2) {
                sorte = h.entre(0, SORTES.len() - 1);
            }
            // Le message d'aujourd'hui tient toujours, à lui seul, dans la fenêtre du modèle.
            let mots = h.texte(&format!("m{rang}"), 9_000);
            let mut reponses = Vec::new();
            for passage in 0..h.entre(0, 4) {
                let appels: Vec<_> = (0..h.entre(1, 3)).map(|_| lecture(&mut h)).collect();
                reponses.push(match h.entre(0, 7) {
                    0 => Dite::Trop,
                    1 => Dite::Coupee(appels, h.texte(&format!("m{rang}-{passage}"), 3_000)),
                    _ => Dite::Appels(appels),
                });
            }
            reponses.push(Dite::Mots(h.texte(&format!("s{rang}"), 3_000)));
            let resumes = (0..12)
                .map(|n| match h.entre(0, 5) {
                    0 => ("  ".to_string(), "stop"),
                    1 => ("## Goal\nUn ph".to_string(), "length"),
                    _ => (
                        format!("## Goal\n[g{rang}-{n}] Un phare.\n\n## Summary\nLa nuit."),
                        "stop",
                    ),
                })
                .collect();
            Envoi {
                mots,
                sorte,
                reponses,
                resumes,
            }
        })
        .collect();
    Histoire { passe, envois }
}

/// Une demande reçue par le faux modèle.
#[derive(Clone)]
struct Recue {
    corps: Value,
    sorte: usize,
    /// L'envoi où elle est partie.
    envoi: usize,
    /// Le dernier message de l'utilisateur quand elle est partie, et tous ceux d'avant.
    dernier: String,
    refusee: bool,
}

#[derive(Default)]
struct Suite {
    envoi: usize,
    sorte: usize,
    dernier: String,
    reponses: VecDeque<Dite>,
    resumes: VecDeque<(String, &'static str)>,
    recues: Vec<Recue>,
}

/// Le faux modèle : il suit l'histoire, compte ses jetons à sa façon, et refuse ce qui ne tient pas dans sa fenêtre.
#[derive(Default)]
struct AuHasard {
    suite: Mutex<Suite>,
    /// Ce que chaque sorte a de fixe (consignes et outils), en jetons estimés.
    fixes: Mutex<HashMap<bool, u64>>,
    boucle: Mutex<Option<Boucle>>,
}

impl AuHasard {
    fn sorte(&self) -> &'static Sorte {
        &SORTES[self.suite.lock().unwrap().sorte]
    }

    fn fenetre(&self) -> Option<u64> {
        let sorte = self.sorte();
        let fixe = *self.fixes.lock().unwrap().get(&sorte.grand)?;
        Some(fixe * sorte.facteur / 100 + sorte.libre + SORTIE)
    }

    /// Ses jetons pour cette demande.
    fn jetons(&self, corps: &Value) -> u64 {
        estimation::charge(corps) * self.sorte().facteur / 100
    }
}

impl Fournisseur for AuHasard {
    fn modeles<'a>(&'a self, _: &'a Annulation) -> BoxFuture<'a, Result<Vec<ModeleOffert>, Echec>> {
        async { Ok(Vec::new()) }.boxed()
    }

    fn repondre(&self, demande: Demande) -> BoxFuture<'_, Result<Reponse, Echec>> {
        let entree = self.jetons(&demande.corps);
        let refusee = self.fenetre().is_some_and(|fenetre| entree > fenetre);
        let resume = est_un_resume(&demande.corps);
        let (dite, resume) = {
            let mut suite = self.suite.lock().unwrap();
            let recue = Recue {
                corps: demande.corps,
                sorte: suite.sorte,
                envoi: suite.envoi,
                dernier: suite.dernier.clone(),
                refusee,
            };
            suite.recues.push(recue);
            match (refusee, resume) {
                (true, _) => (None, None),
                (_, true) => (None, Some(suite.resumes.pop_front().unwrap_or_default())),
                _ => {
                    let dite = suite.reponses.pop_front().unwrap_or(Dite::Mots("Fini.".into()));
                    if let Dite::Coupee(_, mots) = &dite {
                        suite.dernier.clone_from(mots);
                    }
                    (Some(dite), None)
                }
            }
        };
        let boucle = self.boucle.lock().unwrap().clone();
        async move {
            if refusee {
                return Err(Echec::dit(
                    Probleme::new(moodix_core::Code::MoteurRefuseRequete)
                        .avec("statut", 400)
                        .avec("texte", "the request exceeds the available context size"),
                ));
            }
            let mut morceaux = match (dite, resume) {
                (Some(Dite::Trop), _) => {
                    return Err(Echec::dit(Probleme::new(moodix_core::Code::DistantLimiteAtteinte)));
                }
                (Some(Dite::Appels(liste)), _) => vec![appels(&liste), fin("tool_calls")],
                (Some(Dite::Coupee(liste, mots)), _) => {
                    if let Some(boucle) = boucle {
                        boucle.commencer(nouveau(&mots)).await.map_err(Echec::dit)?;
                    }
                    vec![appels(&liste), fin("tool_calls")]
                }
                (Some(Dite::Mots(mots)), _) | (None, Some((mots, "stop"))) => vec![texte(&mots), fin("stop")],
                (None, Some((mots, raison))) => vec![texte(&mots), fin(raison)],
                (None, None) => Vec::new(),
            };
            morceaux.push(json!({"choices": [], "usage": {"prompt_tokens": entree, "completion_tokens": 1}}));
            let flux: Flux = Box::pin(futures_util::stream::iter(
                morceaux.into_iter().map(|m| Ok(Morceau::Json(m))),
            ));
            Ok(Reponse::Flux(flux))
        }
        .boxed()
    }

    fn compter<'a>(&'a self, corps: &'a Value) -> BoxFuture<'a, Result<Compte, Echec>> {
        let precision = if self.sorte().distant {
            Precision::Rough
        } else {
            Precision::Exact
        };
        let used = self.jetons(corps);
        async move { Ok(Compte { used, precision }) }.boxed()
    }

    fn voit_les_images(&self) -> bool {
        self.sorte().vision
    }
}

struct ModelesAuHasard {
    modele: Arc<AuHasard>,
    workspace: std::path::PathBuf,
}

impl Modeles for ModelesAuHasard {
    fn actuel(&self) -> BoxFuture<'_, Result<ModeleActuel, Probleme>> {
        let modele: Arc<dyn Fournisseur> = self.modele.clone();
        let sorte = self.modele.sorte();
        let vue = VueDuModele {
            formulation: Formulation::de(sorte.grand.then_some("claude")),
            local: !sorte.distant,
            vision: sorte.vision,
            copies: true,
            sortie: Sortie::Choisie(SORTIE as u32),
            fenetre: self.modele.fenetre().map(|vraie| vraie * sorte.annonce / 100),
            nom: sorte.nom.into(),
            fournisseur: moodix_boucle::accords::Fournisseur::local(),
        };
        async move { Ok((modele, vue)) }.boxed()
    }

    fn attendre_pret<'a>(
        &'a self,
        _: &'a Annulation,
        _: &'a (dyn Fn() + Send + Sync),
    ) -> BoxFuture<'a, Result<(), Probleme>> {
        async { Ok(()) }.boxed()
    }

    fn distant(&self) -> bool {
        self.modele.sorte().distant
    }

    fn pret(&self) -> bool {
        true
    }

    fn catalogue(&self) -> BoxFuture<'_, Result<CatalogueDuChat, Probleme>> {
        async {
            Ok(CatalogueDuChat {
                workflows: Vec::new(),
                familles: Arc::default(),
                offertes: true,
                sans_accord: false,
                tours_max: 10,
                table: None,
            })
        }
        .boxed()
    }

    fn lieux_d_une_reponse(&self) -> Vec<(Lieu, Acces)> {
        vec![(Lieu::ModeleChat, Acces::Parmi(1))]
    }

    fn passages_max(&self) -> u32 {
        400
    }

    fn attente_apres_trop(&self) -> Duration {
        Duration::ZERO
    }

    fn agent<'a>(&'a self, _: &'a str, _: &'a str) -> BoxFuture<'a, Result<Option<Boite>, Probleme>> {
        async move {
            Ok(Some(outils_d_agent(Options {
                workspace: Workspace::dossier(&self.workspace)?,
                creation: true,
                limites: Limites {
                    octets: 8 * 1024,
                    dossier: None,
                },
                images: Some(Arc::new(FaussesImages)),
                interprete: Some(Interprete::detecter()),
                web: None,
                recherche: None,
            })))
        }
        .boxed()
    }
}

pub(super) fn est_un_resume(corps: &Value) -> bool {
    corps["messages"]
        .as_array()
        .and_then(|m| m.last())
        .is_some_and(|m| m["content"] == resume::CONSIGNE)
}

/// Chaque appel a son résultat, juste après lui, une seule fois, et aucun résultat ne vient sans son appel. `appels` et
/// `resultat` : les identifiants que porte un message.
fn chacun_son_resultat(
    messages: &[Value],
    appels: impl Fn(&Value) -> Vec<String>,
    resultat: impl Fn(&Value) -> Vec<String>,
) -> Result<(), String> {
    let (mut attendus, mut vus): (Vec<String>, HashSet<String>) = (Vec::new(), HashSet::new());
    for (rang, message) in messages.iter().enumerate() {
        let rendus = resultat(message);
        for rendu in &rendus {
            let place = attendus.iter().position(|id| id == rendu);
            attendus.remove(place.ok_or(format!("message {rang} : le résultat {rendu} n'a pas d'appel"))?);
        }
        if rendus.is_empty() && !attendus.is_empty() {
            return Err(format!("message {rang} : {attendus:?} n'ont pas de résultat"));
        }
        for id in appels(message) {
            if !vus.insert(id.clone()) {
                return Err(format!("message {rang} : l'identifiant {id} sert deux fois"));
            }
            attendus.push(id);
        }
    }
    match attendus.is_empty() {
        true => Ok(()),
        false => Err(format!("{attendus:?} n'ont pas de résultat")),
    }
}

fn ids(liste: &Value, cle: &str) -> Vec<String> {
    let parties = liste.as_array().into_iter().flatten();
    parties.filter_map(|p| p[cle].as_str()).map(str::to_string).collect()
}

fn liste(valeur: &Value) -> &[Value] {
    valeur.as_array().map_or(&[], Vec::as_slice)
}

/// Les formes que la demande prend chez chaque service.
fn chez_les_services(corps: &Value) -> Result<(), String> {
    let service = |preset: &str| AvecCle {
        connexion: Connexion {
            id: uuid::Uuid::nil(),
            champs: Champs {
                nom: preset.into(),
                preset: preset.into(),
                adresse: "https://essai.test".into(),
                modele: "m".into(),
                vision: true,
                contexte: 0,
                effort: String::new(),
            },
        },
        cle: String::new(),
    };
    for preset in ["mistral", "openrouter"] {
        let envoye = compatible::corps_distant(corps, &service(preset), false);
        let messages = liste(&envoye["messages"]);
        let resultat = |m: &Value| m["tool_call_id"].as_str().map(str::to_string).into_iter().collect();
        chacun_son_resultat(messages, |m| ids(&m["tool_calls"], "id"), resultat)
            .map_err(|e| format!("{preset} : {e}"))?;
        let vide = |m: &Value| m["role"] == "assistant" && m["content"] == "" && liste(&m["tool_calls"]).is_empty();
        if let Some(rang) = messages.iter().position(vide) {
            return Err(format!("{preset} : message {rang} vide, que ce service refuse"));
        }
    }
    let responses = chatgpt::requete_responses(corps, "m", "", "", false);
    let de = |genre: &'static str| {
        move |m: &Value| match m["type"] == genre {
            true => vec![m["call_id"].as_str().unwrap_or_default().to_string()],
            false => Vec::new(),
        }
    };
    // Les appels d'une même réponse se suivent, chacun à part : ils sont réunis pour la même vérification.
    let mut reunis: Vec<Value> = Vec::new();
    for element in liste(&responses["input"]) {
        match reunis.last_mut() {
            Some(avant) if element["type"] == "function_call" && avant["appels"].is_array() => {
                avant["appels"].as_array_mut().unwrap().push(element.clone());
            }
            _ if element["type"] == "function_call" => reunis.push(json!({"appels": [element]})),
            _ => reunis.push(element.clone()),
        }
    }
    chacun_son_resultat(&reunis, |m| ids(&m["appels"], "call_id"), de("function_call_output"))
        .map_err(|e| format!("chatgpt : {e}"))?;
    let (requete, _) = claude::requete_claude(corps, &claude::Reglage::default(), false);
    let messages = liste(&requete["messages"]);
    let attendu = |rang: usize| ["user", "assistant"][rang % 2];
    if let Some((rang, _)) = messages
        .iter()
        .enumerate()
        .find(|(rang, m)| m["role"] != attendu(*rang))
    {
        return Err(format!("claude : les rôles n'alternent pas au message {rang}"));
    }
    if messages.last().is_none_or(|m| m["role"] != "user") {
        return Err("claude : la demande ne finit pas par l'utilisateur".into());
    }
    let blocs = |m: &Value, genre: &str| -> Value {
        liste(&m["content"])
            .iter()
            .filter(|b| b["type"] == genre)
            .cloned()
            .collect()
    };
    chacun_son_resultat(
        messages,
        |m| ids(&blocs(m, "tool_use"), "id"),
        |m| ids(&blocs(m, "tool_result"), "tool_use_id"),
    )
    .map_err(|e| format!("claude : {e}"))
}

/// Les règles que tient chaque demande. `envoyes` : les marques de tous les messages de l'utilisateur jusque-là.
fn regles(recue: &Recue, envoyes: &[String]) -> Result<(), String> {
    let messages = liste(&recue.corps["messages"]);
    let role = |m: &Value| m["role"].as_str().unwrap_or_default().to_string();
    if messages.iter().position(|m| role(m) == "system") != Some(0)
        || messages.iter().filter(|m| role(m) == "system").count() != 1
    {
        return Err("les consignes ne sont pas, seules, au début".into());
    }
    if !matches!(messages.last().map(role).as_deref(), Some("user" | "tool")) {
        return Err("elle ne finit ni par l'utilisateur ni par un résultat".into());
    }
    let resultat = |m: &Value| m["tool_call_id"].as_str().map(str::to_string).into_iter().collect();
    chacun_son_resultat(messages, |m| ids(&m["tool_calls"], "id"), resultat)?;
    for appel in messages.iter().flat_map(|m| liste(&m["tool_calls"])) {
        let ecrit = appel["function"]["arguments"].as_str().unwrap_or_default();
        if !serde_json::from_str::<Value>(ecrit).is_ok_and(|lu| lu.is_object()) {
            return Err(format!(
                "les paramètres {ecrit} ne sont pas un objet, et des gabarits les refusent"
            ));
        }
    }
    chez_les_services(&recue.corps)?;
    // Les textes de la demande, bout à bout.
    let mut tout = String::new();
    for message in messages {
        tout.push_str(message["content"].as_str().unwrap_or_default());
        let parties = liste(&message["content"]).iter();
        parties
            .filter_map(|p| p["text"].as_str())
            .for_each(|dit| tout.push_str(dit));
        tout.push_str(message["reasoning_content"].as_str().unwrap_or_default());
        tout.push('\n');
    }
    if !est_un_resume(&recue.corps) && tout.matches(recue.dernier.trim_end()).count() != 1 {
        let marque = recue.dernier.split(']').next().unwrap_or_default();
        return Err(format!(
            "le dernier message de l'utilisateur, {marque}], n'y est pas entier une seule fois"
        ));
    }
    let mut vues = HashSet::new();
    for (debut, _) in tout.match_indices('[') {
        let marque = tout[debut..].split_inclusive(']').next().unwrap_or_default();
        let des_notres = marque.len() < 14
            && "umarpnsg".contains(marque.chars().nth(1).unwrap_or(' '))
            && marque.chars().nth(2).is_some_and(|c| c.is_ascii_digit());
        if des_notres && !vues.insert(marque.to_string()) {
            return Err(format!("{marque} y est deux fois"));
        }
    }
    // Ce qui manque est dit.
    let manque = envoyes.iter().find(|marque| !vues.contains(*marque));
    if let Some(manque) = manque
        && !(tout.contains("<conversation-summary>") && tout.contains("[…]"))
    {
        return Err(format!("{manque} n'y est plus, et rien ne le dit"));
    }
    Ok(())
}

/// La demande d'après ne change que la fin de celle d'avant, sauf ce qui vient d'être allégé.
fn meme_debut(avant: &Recue, apres: &Recue) -> Result<(), String> {
    let (a, b) = (liste(&avant.corps["messages"]), liste(&apres.corps["messages"]));
    let allege = |liste: &[Value]| {
        let texte = Value::Array(liste.to_vec()).to_string();
        [
            "<conversation-summary>",
            "removed to save context",
            "cleared to save context",
            "[Image already seen",
        ]
        .map(|marque| texte.matches(marque).count())
        .iter()
        .sum::<usize>()
    };
    let pensees = |liste: &[Value]| liste.iter().filter(|m| m["reasoning_content"].is_string()).count();
    let debut = b.get(..a.len()).unwrap_or(b);
    // Le résumé, et où la suite reprend.
    let resume = |liste: &[Value]| {
        let rang = liste
            .iter()
            .position(|m| m["content"].to_string().contains("<conversation-summary>"));
        rang.map(|rang| liste[rang..].iter().take(2).cloned().collect::<Vec<_>>())
    };
    if resume(a) != resume(b) || allege(a) != allege(debut) || pensees(a) != pensees(debut) {
        return Ok(());
    }
    if avant.corps["tools"] != apres.corps["tools"] {
        return Err("ses outils, écrits au début, ont changé".into());
    }
    match a.iter().zip(b).position(|(a, b)| a != b) {
        Some(rang) => Err(format!(
            "le message {rang} n'est plus le même qu'à la demande d'avant : {} puis {}",
            moodix_store::texte::debut(&a[rang].to_string(), 300),
            moodix_store::texte::debut(&b[rang].to_string(), 300)
        )),
        None if b.len() < a.len() => Err("elle est plus courte que celle d'avant".into()),
        None => Ok(()),
    }
}

const PNG: [u8; 8] = [137, 80, 78, 71, 13, 10, 26, 10];
const COPIE: &str = "data:image/png;base64,iVBORw0KGgo=";

/// La marque d'un message, `[u12]`.
fn marque(mots: &str) -> String {
    mots.split_inclusive(']').next().unwrap_or_default().to_string()
}

/// Joue une histoire ; ce qui n'y va pas.
async fn jouer(histoire: &Histoire, fixes: &HashMap<bool, u64>) -> Result<Vec<Recue>, String> {
    let (dossier, workspace) = (moodix_essais::dossier().unwrap(), moodix_essais::dossier().unwrap());
    for nom in ["a.txt", "b.txt", "c.txt"] {
        let lignes: String = (0..200).map(|i| format!("{nom} ligne {i} : du texte\n")).collect();
        std::fs::write(workspace.path().join(nom), lignes).unwrap();
    }
    let modele = Arc::new(AuHasard::default());
    modele.fixes.lock().unwrap().clone_from(fixes);
    let services = Arc::new(Services {
        base: Base::ouvrir(&dossier.path().join("moodix.sqlite")).unwrap(),
        donnees: dossier.path().to_path_buf(),
        historique_dossier: dossier.path().join("history"),
        session: Arc::new(Session::default()),
        file: File::new(),
        fil: Fil::new(1024),
        modeles: Arc::new(ModelesAuHasard {
            modele: modele.clone(),
            workspace: workspace.path().to_path_buf(),
        }),
        creations: Arc::new(SansCreations),
    });
    let garde = moodix_store::conversations::ajouter_original(&services.historique_dossier, CONVERSATION, &PNG);
    let fichier = garde.unwrap()["file"].as_str().unwrap().to_string();
    let passe: Vec<Value> = histoire.passe.concat();
    let mut envoyes: Vec<String> = Vec::new();
    for message in passe.iter().filter(|m| m["role"] == "user" && m["internal"] != true) {
        envoyes.push(marque(
            message["content"]
                .as_str()
                .or(message["content"][0]["text"].as_str())
                .unwrap(),
        ));
    }
    if !passe.is_empty() {
        garder(&services, passe).await;
    }
    let boucle = Boucle::new(services.clone());
    *modele.boucle.lock().unwrap() = Some(boucle.clone());
    let mut resultat = Ok(());
    for (rang, envoi) in histoire.envois.iter().enumerate() {
        let deja = {
            let mut suite = modele.suite.lock().unwrap();
            suite.envoi = rang;
            suite.sorte = envoi.sorte;
            suite.dernier.clone_from(&envoi.mots);
            suite.reponses = envoi.reponses.clone().into();
            suite.resumes = envoi.resumes.clone().into();
            suite.recues.len()
        };
        let mut message = nouveau(&envoi.mots);
        message.copies.insert(fichier.clone(), json!(COPIE));
        let tour = boucle.commencer(message).await.unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string();
        let debut = std::time::Instant::now();
        let vue = loop {
            let vue = boucle.lire(&tour).await.unwrap();
            if ["fini", "echec"].contains(&vue["etat"].as_str().unwrap_or_default()) {
                break vue;
            }
            // Un tour qui tourne en rond n'a pas de fin : ses demandes le disent, il est arrêté. Le temps, lui, dépend de la machine.
            if debut.elapsed() > moodix_essais::AU_PLUS || modele.suite.lock().unwrap().recues.len() > deja + 40 {
                boucle.arreter(&tour).await.ok();
                break json!({"etat": "sans fin"});
            }
            tokio::time::sleep(Duration::from_millis(2)).await;
        };
        if vue["etat"] != "fini" {
            resultat = Err(format!(
                "envoi {rang} ({}) : {} ({})",
                SORTES[envoi.sorte].nom, vue["etat"], vue["fin"]["erreur"]
            ));
            break;
        }
    }
    modele.boucle.lock().unwrap().take();
    let recues = std::mem::take(&mut modele.suite.lock().unwrap().recues);
    for (rang, recue) in recues.iter().enumerate() {
        let mut jusque_la = envoyes.clone();
        for envoi in &histoire.envois[..recue.envoi] {
            jusque_la.push(marque(&envoi.mots));
        }
        let ou = |e: String| {
            format!(
                "demande {rang}, envoi {} ({}) : {e}",
                recue.envoi, SORTES[recue.sorte].nom
            )
        };
        if !est_un_resume(&recue.corps) {
            jusque_la.push(marque(&recue.dernier));
        }
        regles(recue, &jusque_la).map_err(ou)?;
        // Celle d'un résumé redit la conversation d'avant : la demande qui la suit se compare à la dernière du tour.
        let avant = recues[..rang].iter().rfind(|r| !est_un_resume(&r.corps));
        if let Some(avant) = avant.filter(|a| a.envoi == recue.envoi && !a.refusee && !est_un_resume(&recue.corps)) {
            meme_debut(avant, recue).map_err(ou)?;
        }
    }
    resultat.map(|()| recues)
}

/// La conversation gardée avant le premier envoi.
async fn garder(services: &Services, messages: Vec<Value>) {
    let dossier = services.historique_dossier.clone();
    let ecrire = move |connexion: &mut _| {
        let mut entree = Map::new();
        entree.insert("id".into(), json!(CONVERSATION));
        entree.insert("messages".into(), Value::Array(messages));
        entree.insert("projectId".into(), json!("inbox"));
        let options = moodix_store::conversations::Options::default();
        moodix_store::conversations::enregistrer(connexion, &dossier, &entree, &options).map(|_| ())
    };
    services.base.faire(ecrire).await.unwrap();
}

/// Retire de l'histoire tout ce sans quoi elle rate encore.
async fn reduire(mut histoire: Histoire, fixes: &HashMap<bool, u64>) -> Histoire {
    let mut morceau = histoire.passe.len().max(1);
    while morceau > 0 {
        let mut rang = 0;
        while rang < histoire.passe.len() {
            let mut sans = histoire.clone();
            sans.passe.drain(rang..(rang + morceau).min(histoire.passe.len()));
            match jouer(&sans, fixes).await {
                Err(_) => histoire = sans,
                Ok(_) => rang += morceau,
            }
        }
        morceau /= 2;
    }
    let mut rang = 0;
    while histoire.envois.len() > 1 && rang < histoire.envois.len() {
        let mut sans = histoire.clone();
        sans.envois.remove(rang);
        match jouer(&sans, fixes).await {
            Err(_) => histoire = sans,
            Ok(_) => rang += 1,
        }
    }
    histoire
}

/// Une histoire en quelques lignes : les longs textes coupés, leur taille dite.
fn en_bref(histoire: &Histoire) -> String {
    let court = |mots: &str| match mots.char_indices().nth(40) {
        Some((fin, _)) => format!("{}… ({} octets)", &mots[..fin], mots.len()),
        None => mots.to_string(),
    };
    let mut lignes = Vec::new();
    for message in histoire.passe.iter().flatten() {
        let dit = message["content"]
            .as_str()
            .or(message["content"][0]["text"].as_str())
            .unwrap_or_default();
        let appels: Vec<String> = liste(&message["tool_calls"])
            .iter()
            .map(|a| format!("{}({}) {}", a["function"]["name"], a["function"]["arguments"], a["id"]))
            .collect();
        lignes.push(format!("{} : {:?} {}", message["role"], court(dit), appels.join(" ; ")));
    }
    for envoi in &histoire.envois {
        let reponses: Vec<String> = envoi.reponses.iter().map(|r| court(&format!("{r:?}"))).collect();
        lignes.push(format!(
            "ENVOI à {} : {:?} → {}",
            SORTES[envoi.sorte].nom,
            court(&envoi.mots),
            reponses.join(" | ")
        ));
    }
    lignes.join("\n")
}

/// Ce que les consignes et les outils pèsent, avec les mots de chaque sorte de modèle.
async fn fixes() -> HashMap<bool, u64> {
    let mut fixes = HashMap::new();
    for sorte in [0, 4] {
        let envoi = Envoi {
            mots: "[m0] Bonjour.".into(),
            sorte,
            reponses: vec![Dite::Mots("Oui.".into())],
            resumes: Vec::new(),
        };
        let recues = jouer(
            &Histoire {
                passe: Vec::new(),
                envois: vec![envoi],
            },
            &HashMap::new(),
        )
        .await
        .unwrap();
        fixes.insert(SORTES[sorte].grand, estimation::fixe(&recues[0].corps));
    }
    fixes
}

#[tokio::test(flavor = "multi_thread")]
async fn chaque_demande_d_une_conversation_au_hasard_est_juste() {
    let fixes = Arc::new(fixes().await);
    let image = fichier_de_l_image();
    // Une autre fois, d'autres graines : `MOODIX_GRAINES=61-500`.
    let choisies = std::env::var("MOODIX_GRAINES").ok();
    let (de, a) = choisies
        .as_deref()
        .and_then(|g| g.split_once('-'))
        .unwrap_or(("31", "60"));
    let graines: Vec<u64> = (de.parse().unwrap()..=a.parse().unwrap()).collect();
    // Autant à la fois que de cœurs : à trente, chacune attendrait les autres plus longtemps que sa réponse ne dure.
    let coeurs = std::thread::available_parallelism().map_or(4, usize::from);
    let coeurs = Arc::new(tokio::sync::Semaphore::new(coeurs));
    let (mut refus, mut demandes, mut resumees) = (0, 0, 0);
    for ensemble in graines.chunks(30) {
        let mut jouees = tokio::task::JoinSet::new();
        for graine in ensemble.iter().copied() {
            let (histoire, fixes, coeurs) = (histoire(graine, &image), fixes.clone(), coeurs.clone());
            jouees.spawn(async move {
                let _un = coeurs.acquire().await.unwrap();
                (graine, jouer(&histoire, &fixes).await)
            });
        }
        let mut jouees = jouees.join_all().await;
        jouees.sort_by_key(|(graine, _)| *graine);
        for (graine, jouee) in jouees {
            let recues = match jouee {
                Ok(recues) => recues,
                Err(rate) => {
                    let petite = reduire(histoire(graine, &image), &fixes).await;
                    let encore = jouer(&petite, &fixes).await.err().unwrap_or(rate);
                    panic!("graine {graine} : {encore}\n{}", en_bref(&petite));
                }
            };
            refus += recues.iter().filter(|recue| recue.refusee).count();
            demandes += recues.iter().filter(|recue| est_un_resume(&recue.corps)).count();
            let resumee = |recue: &&Recue| recue.corps.to_string().contains("<conversation-summary>");
            resumees += recues.iter().filter(resumee).count();
        }
    }
    // Ce que l'essai cherche s'est vraiment produit.
    assert!(
        refus > 0 && demandes > 0 && resumees > 0,
        "{refus} refus, {demandes} résumés demandés, {resumees} relus"
    );
}

/// Le nom sous lequel l'image jointe est gardée.
fn fichier_de_l_image() -> String {
    let dossier = moodix_essais::dossier().unwrap();
    let garde = moodix_store::conversations::ajouter_original(dossier.path(), CONVERSATION, &PNG).unwrap();
    garde["file"].as_str().unwrap().to_string()
}
