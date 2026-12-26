//! Les plans d'un film, par le serveur : un plan écrit par Axolithe posé au bout de sa bobine (`poser_l_ecrit`), ce
//! qu'il faut demander pour le créer (`demande`), et sa prise mise à sa place (`poser_la_prise`). Les mêmes règles que
//! la page Bobine (public/montage-model.mjs, public/montage-arrange.mjs) ; rien n'est écrit ici.

use axolithe_core::{Code, Probleme};
use axolithe_store::bobines::modele;
use axolithe_store::distribution::replie;
use axolithe_store::js::{self, au_millieme};
use serde_json::{Map, Value, json};

pub mod modeles;

use crate::passages::arrangeur::bobine::{self as lecture, Lien, Piste, a_creer, lien, secondes_de_prise};

/// Une prise à créer dure entre ces secondes, celles-ci d'ordinaire (`TODO_LIMITS`).
const COURTE: f64 = 1.0;
const LONGUE: f64 = 60.0;
const HABITUELLE: f64 = 5.0;
/// La partie la plus longue d'une prise faite en plusieurs, quand son modèle ne dit pas la sienne.
const PARTIE: f64 = 20.0;
/// Les plans d'une bobine, au plus.
const PLANS_MAX: usize = 200;
/// La famille d'une prise qui n'en nomme pas, quand elle est là.
const D_ORDINAIRE: &str = "ltx25";
/// Les membres de la Distribution qu'une prise peut contenir.
const MEMBRES: usize = 9;
const PRES: f64 = 0.002;

/// Ce que l'on sait du projet pour lire un plan : ses prises, les modèles vidéo de cet ordinateur (`videoModels`), sa
/// Distribution.
#[derive(Clone, Copy)]
pub struct Projet<'a> {
    pub prises: &'a [Value],
    pub modeles: &'a [Value],
    pub membres: &'a [Value],
}

/// Ce qu'il faut demander au créateur pour un plan.
#[derive(Debug, Clone, PartialEq)]
pub struct Demande {
    pub verbe: &'static str,
    pub arguments: Map<String, Value>,
    /// La taille du film : une suite garde celle de sa vidéo, le créateur y veille.
    pub taille: Value,
    pub styles: Option<Value>,
    pub changements: Option<Value>,
    pub depart: Depart,
}

/// Le plan au départ de sa création : ce qui dit, sa prise faite, où elle se pose et s'il a changé entre-temps.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Depart {
    pub prompt: String,
    /// La longueur du plan.
    pub secondes: f64,
    /// Où la prise commence dans son fichier (une suite : là où finit la vidéo qu'elle continue).
    pub de: f64,
    /// Le nombre de prises qu'il faut pour le faire.
    pub parties: usize,
    /// Le reste de ce qu'il demande (`demandee`) ; rien dans une file écrite par un Axolithe d'avant.
    #[serde(default)]
    pub demandee: Value,
}

fn nombre(objet: &Value, cle: &str) -> f64 {
    objet.get(cle).and_then(Value::as_f64).unwrap_or(0.0)
}

fn longueur(plan: &Value) -> f64 {
    nombre(plan, "to") - nombre(plan, "from")
}

fn fin(plan: &Value) -> f64 {
    au_millieme(nombre(plan, "at") + longueur(plan))
}

fn dixieme(valeur: f64) -> f64 {
    (valeur * 10.0).round() / 10.0
}

fn texte<'a>(objet: &'a Value, cle: &str) -> &'a str {
    objet.get(cle).and_then(Value::as_str).unwrap_or_default()
}

fn prompt_de(plan: &Value) -> &str {
    plan.pointer("/todo/prompt")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim()
}

fn plans(bobine: &Value) -> Vec<Value> {
    modele::places(
        bobine
            .get("plans")
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or_default(),
    )
}

/// Les plans à créer d'une bobine, dans l'ordre du film.
pub fn a_faire(bobine: &Value) -> Vec<Value> {
    plans(bobine).into_iter().filter(a_creer).collect()
}

/// Une prise à créer comme la page la montre : son identifiant, son texte, sa longueur.
pub fn vue(plan: &Value) -> Value {
    json!({ "id": plan.get("id"), "prompt": prompt_de(plan), "secondes": js::nombre(dixieme(longueur(plan))) })
}

fn source_de(fiche: &Value) -> Value {
    json!({ "conversationId": fiche.get("conversationId"), "runId": fiche.get("id"), "output": 0 })
}

impl<'a> Projet<'a> {
    /// La fiche d'une prise du projet, d'après la source d'un plan.
    pub fn prise(&self, source: &Value) -> Option<&'a Value> {
        self.prises.iter().find(|prise| {
            prise.get("id") == source.get("runId") && prise.get("conversationId") == source.get("conversationId")
        })
    }

    fn secondes(&self, source: &Value) -> Option<f64> {
        secondes_de_prise(self.prise(source))
    }

    /// Une prise du projet, comme un outil la nomme ; refusée quand elle n'y est plus.
    fn nommee(&self, source: &Value, quoi: &str) -> Result<Value, Probleme> {
        let prise = self
            .prise(source)
            .ok_or_else(|| Probleme::new(Code::PlanSansSaPrise).avec("quoi", quoi))?;
        let mut nommee = json!({ "output": prise["id"], "conversation": prise["conversationId"] });
        if let Some(rang) = source.get("output").and_then(Value::as_u64).filter(|rang| *rang > 0) {
            nommee["index"] = json!(rang);
        }
        Ok(nommee)
    }

    /// Le modèle d'un plan : le sien quand cet ordinateur le connaît ; sinon LTX 2.5 quand il est prêt, ou le premier
    /// prêt qui le fait tel qu'il est.
    fn modele(&self, plan: &Value, verbe: &str) -> Option<&'a Value> {
        let famille = |nom: &str| self.modeles.iter().find(|m| m.get("family") == Some(&json!(nom)));
        if let Some(choisi) = plan.pointer("/todo/model").and_then(Value::as_str).and_then(famille) {
            return Some(choisi);
        }
        let pret = |m: &&Value| {
            m.get(verbe)
                .is_some_and(|v| v.is_object() && v.get("missing").is_none() && v.get("unavailable").is_none())
        };
        let prend = |m: &&Value| {
            let place = |role: &str| m.pointer(&format!("/{verbe}/roles/{role}"));
            let compte = |role: &str| place(role).map_or(0.0, |r| nombre(r, "count"));
            let a = |cote: &str| js::vrai(plan.pointer(&format!("/photos/{cote}")));
            (!a("start") || compte("start_image") > 0.0)
                && (!a("end") || compte("end_image") > 0.0)
                && (a("start") || place("start_image").is_none_or(|r| !js::vrai(r.get("required"))))
        };
        famille(D_ORDINAIRE)
            .filter(|m| pret(m))
            .or_else(|| self.modeles.iter().find(|m| pret(m) && prend(m)))
            .or_else(|| famille(D_ORDINAIRE))
    }

    /// La ligne « Toujours » des membres qu'un plan contient (`castOf`, `castArgs`) : nommés dans son texte ou posés à la
    /// main, jamais ceux retirés à la main, les personnages avant les lieux.
    fn distribution(&self, plan: &Value) -> Vec<Value> {
        // La Distribution d'un autre projet y a mis ses images : les noms de son texte sont ceux de là-bas (`castDe`).
        let donnees = plan.pointer("/todo/cast/given").and_then(Value::as_array);
        let d_ailleurs = donnees.into_iter().flatten().any(|image| {
            self.prise(image)
                .is_some_and(|fiche| fiche.get("autreProjet").is_some())
        });
        let texte_lu = if d_ailleurs { "" } else { prompt_de(plan) };
        let dit = format!(" {} ", replie(texte_lu));
        let place_de = |membre: &Value| -> Option<usize> {
            let noms = std::iter::once(membre.get("name")).chain(
                membre
                    .get("aliases")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .map(Some),
            );
            noms.flatten()
                .filter_map(Value::as_str)
                .map(replie)
                .filter(|nom| !nom.is_empty())
                .filter_map(|nom| {
                    dit.match_indices(nom.as_str()).map(|(ici, _)| ici).find(|ici| {
                        let lettre = |c: Option<char>| c.is_some_and(char::is_alphanumeric);
                        !lettre(dit[..*ici].chars().next_back()) && !lettre(dit[ici + nom.len()..].chars().next())
                    })
                })
                .min()
        };
        let de_la_main = |cle: &str| {
            plan.pointer(&format!("/todo/cast/{cle}"))
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default()
        };
        let (poses, retires) = (de_la_main("hand"), de_la_main("off"));
        let mut dedans: Vec<(bool, usize, &Value)> = self
            .membres
            .iter()
            .filter_map(|membre| {
                let id = membre.get("id")?;
                if retires.contains(id) {
                    return None;
                }
                let pose = poses.iter().position(|p| p == id).map(|rang| dit.len() + rang);
                let ici = place_de(membre).or(pose)?;
                Some((texte(membre, "kind") == "place", ici, membre))
            })
            .collect();
        dedans.sort_by_key(|(lieu, ici, _)| (*lieu, *ici));
        dedans
            .into_iter()
            .take(MEMBRES)
            .filter(|(_, _, membre)| !texte(membre, "always").is_empty())
            .map(|(_, _, membre)| json!({ "name": membre["name"], "always": membre["always"] }))
            .collect()
    }
}

/// Ce que son modèle fait au plus avec ce verbe : rien quand il ne le fait pas.
fn au_plus(modele: Option<&Value>, verbe: &str) -> Option<f64> {
    match modele {
        None => Some(PARTIE),
        Some(modele) => modele
            .get(verbe)
            .filter(|v| v.is_object())
            .map(|v| match nombre(v, "longest") {
                longue if longue > 0.0 => longue,
                _ => PARTIE,
            }),
    }
}

/// En combien de prises un plan se fait, et la longueur de chacune (`partsOf`).
fn parties(plan: &Value, modele: Option<&Value>, suite: bool) -> (usize, f64) {
    let secondes = longueur(plan);
    let seule = au_plus(modele, if suite { "extend_video" } else { "create_video" }).unwrap_or(PARTIE);
    match au_plus(modele, "extend_video") {
        Some(prolonge) if secondes > seule + 1e-9 => {
            let chacune = if suite { seule } else { seule.min(prolonge) };
            let compte = (secondes / chacune - 1e-9).ceil().max(1.0);
            (compte as usize, au_millieme(secondes / compte))
        }
        Some(_) | None => (1, au_millieme(secondes)),
    }
}

/// Ce qu'il faut demander pour créer le plan `id` de la bobine (`creationOf`, `argsOf`), ou la raison qui l'empêche.
pub fn demande(bobine: &Value, id: &str, projet: Projet<'_>) -> Result<Demande, Probleme> {
    let tous = plans(bobine);
    let rang = tous
        .iter()
        .position(|plan| texte(plan, "id") == id)
        .filter(|rang| a_creer(&tous[*rang]))
        .ok_or_else(|| Probleme::new(Code::PlanDejaFait))?;
    let plan = &tous[rang];
    let prompt = prompt_de(plan);
    if prompt.is_empty() {
        return Err(Probleme::new(Code::PlanSansTexte));
    }
    let lien = lien(bobine, &json!(id), &|source| projet.secondes(source));
    let suite = match lien {
        Lien::Suite { .. } => true,
        Lien::Image | Lien::Propre => false,
        Lien::Attente { .. } => return Err(Probleme::new(Code::PlanAttendCeluiDAvant)),
        Lien::Detachee => return Err(Probleme::new(Code::PlanSuiteDetachee)),
        Lien::Coupe { .. } => return Err(Probleme::new(Code::PlanAvantCoupe)),
        Lien::Faite => return Err(Probleme::new(Code::PlanDejaFait)),
    };
    let verbe = if suite { "extend_video" } else { "create_video" };
    let modele = projet.modele(plan, verbe);
    let sien = modele.and_then(|m| m.get(verbe)).filter(|v| v.is_object());
    if let Some(refus) = modele.and_then(|modele| modeles::refus(plan, modele, suite)) {
        return Err(refus);
    }
    let places = |role: &str| match sien {
        None => usize::MAX,
        Some(sien) => sien
            .pointer(&format!("/roles/{role}"))
            .filter(|r| r.get("lora") != Some(&json!(false)))
            .map_or(0, |r| nombre(r, "count") as usize),
    };
    let debut = plan.pointer("/photos/start").filter(|p| js::vrai(Some(p)));
    let arrivee = plan.pointer("/photos/end").filter(|p| js::vrai(Some(p)));
    let (compte, secondes) = parties(plan, modele, suite);
    if compte > 1 && tous.len() + compte - 1 > PLANS_MAX {
        return Err(Probleme::new(Code::PlanBobinePleine).avec("max", PLANS_MAX));
    }
    let mut arguments = Map::new();
    arguments.insert("prompt".into(), json!(prompt));
    arguments.insert(
        "intention".into(),
        json!("Prise d’une bobine, demandée dans la Bobine."),
    );
    arguments.insert("duration".into(), js::nombre(dixieme(secondes)));
    if let Some(workflow) = sien.and_then(|v| v.get("id")).filter(|id| id.is_string()) {
        arguments.insert("workflow".into(), workflow.clone());
    }
    if !suite {
        arguments.insert("format".into(), bobine.get("format").cloned().unwrap_or(Value::Null));
        if let Some(debut) = debut.filter(|_| places("start_image") > 0) {
            arguments.insert("start_image".into(), projet.nommee(debut, "L’image de début")?);
        }
    }
    if let Some(arrivee) = arrivee.filter(|_| compte == 1 && places("end_image") > 0) {
        arguments.insert("end_image".into(), projet.nommee(arrivee, "L’image de fin")?);
    }
    let mut de = 0.0;
    if suite {
        let source = tous[rang - 1].get("source").unwrap_or(&Value::Null);
        arguments.insert("source".into(), projet.nommee(source, "La vidéo continuée")?);
        de = projet.secondes(source).unwrap_or(0.0);
    }
    let sujets = plan
        .pointer("/todo/subjects")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .take(places("reference"))
        .enumerate()
        .map(|(rang, sujet)| projet.nommee(sujet, &format!("Le sujet {}", rang + 1)))
        .collect::<Result<Vec<_>, _>>()?;
    if !sujets.is_empty() {
        arguments.insert("reference".into(), Value::Array(sujets));
    }
    // Ce que le panneau de création a réglé pour elle en plus, jamais à la place de ce que la bobine dit elle-même.
    let reglee = plan.pointer("/todo/studio/extra");
    for (cle, valeur) in reglee
        .and_then(|r| r.get("args"))
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
    {
        if !arguments.contains_key(cle) {
            arguments.insert(cle.clone(), valeur.clone());
        }
    }
    let distribution = projet.distribution(plan);
    if !distribution.is_empty() {
        arguments.insert("cast".into(), Value::Array(distribution));
    }
    Ok(Demande {
        verbe,
        arguments,
        taille: json!({ "width": bobine.get("width"), "height": bobine.get("height") }),
        styles: reglee.and_then(|r| r.get("styles")).filter(|s| s.is_array()).cloned(),
        changements: reglee
            .and_then(|r| r.get("edits"))
            .filter(|e| e.as_object().is_some_and(|e| !e.is_empty()))
            .cloned(),
        depart: Depart {
            prompt: prompt.to_string(),
            secondes: longueur(plan),
            de,
            parties: compte,
            demandee: demandee(plan),
        },
    })
}

/// Ce qu'un plan demande en plus de son texte et de sa longueur : son modèle, ses images, ses sujets, ses réglages. Sans ce
/// que la page y range d'elle-même : les images de la Distribution, le guide de sa caméra (public/studio/reunir.mjs).
fn demandee(plan: &Value) -> Value {
    let todo = &plan["todo"];
    let donnees = todo.pointer("/cast/given").and_then(Value::as_array);
    let sujets: Vec<&Value> = todo["subjects"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|sujet| !donnees.is_some_and(|donnees| donnees.contains(sujet)))
        .collect();
    let extra = |cle: &str| {
        let regle = todo.pointer(&format!("/studio/extra/{cle}"));
        regle.filter(|r| **r != json!({}) && **r != json!([])).cloned()
    };
    json!({
        "model": todo.get("model"), "suite": todo.get("suite"), "sujets": sujets, "photos": plan.get("photos"),
        "poses": todo.pointer("/cast/hand"), "retires": todo.pointer("/cast/off"),
        "args": extra("args"), "edits": extra("edits"), "styles": extra("styles"),
    })
}

/// La prise `fiche`, faite pour le plan `id`, mise à sa place dans la bobine telle qu'elle est maintenant
/// (`withTodoMade`) ; rien quand le plan n'y est plus à créer. Faite en plusieurs, ce qui reste attend sous le même
/// plan, sa première partie devient `neuf`. Ce qu'il demande changé pendant qu'elle se créait : elle est là, et le plan
/// dit qu'il est à refaire (`replaces`).
pub fn poser_la_prise(bobine: &Value, id: &str, fiche: &Value, depart: &Depart, neuf: &str) -> Option<Value> {
    let avant = plans(bobine);
    let rang = avant.iter().position(|plan| texte(plan, "id") == id)?;
    let plan = avant[rang].clone();
    if !a_creer(&plan) {
        return None;
    }
    let entiere = secondes_de_prise(Some(fiche));
    let de = au_millieme(depart.de.clamp(0.0, entiere.map_or(depart.de, |e| (e - 0.1).max(0.0))));
    let jusqu_a = au_millieme(entiere.unwrap_or(de + longueur(&plan)).max(de + 0.1));
    let source = source_de(fiche);
    let change = prompt_de(&plan) != depart.prompt
        || (longueur(&plan) - depart.secondes).abs() > 0.05
        || (!depart.demandee.is_null() && demandee(&plan) != depart.demandee);
    let mut apres = avant.clone();
    let suivants = colles_apres(&avant, rang);
    let mut renomme = false;
    let decalage = if change {
        apres[rang]["replaces"] = json!({ "source": source, "from": js::nombre(de), "to": js::nombre(jusqu_a) });
        0.0
    } else {
        let mut faite = Map::new();
        for cle in ["id", "at", "frame", "volume"] {
            if let Some(valeur) = plan.get(cle) {
                faite.insert(cle.into(), valeur.clone());
            }
        }
        faite.insert("source".into(), source);
        faite.insert("kind".into(), json!("video"));
        faite.insert("from".into(), js::nombre(de));
        faite.insert("to".into(), js::nombre(jusqu_a));
        let mut faite = Value::Object(faite);
        if depart.parties > 1 && avant.len() < PLANS_MAX {
            faite["id"] = json!(neuf);
            let mut reste = plan.clone();
            reste["todo"]["suite"] = json!(true);
            reste["at"] = js::nombre(fin(&faite));
            reste["from"] = json!(0);
            reste["to"] = js::nombre(au_millieme((longueur(&plan) - longueur(&faite)).max(COURTE)));
            if let Some(objet) = reste.as_object_mut() {
                objet.remove("replaces");
                if let Some(photos) = objet.get_mut("photos").and_then(Value::as_object_mut) {
                    photos.remove("start");
                    if photos.is_empty() {
                        objet.remove("photos");
                    }
                }
            }
            let decalage = fin(&reste) - fin(&plan);
            apres[rang] = reste;
            renomme = true;
            decaler(&mut apres, &suivants, decalage);
            apres.insert(rang, faite);
            0.0
        } else {
            let decalage = fin(&faite) - fin(&plan);
            apres[rang] = faite;
            decalage
        }
    };
    decaler(&mut apres, &suivants, decalage);
    Some(avec_les_plans(bobine, &avant, &apres, renomme.then_some((id, neuf))))
}

/// Les plans collés l'un à l'autre après celui-ci : ce qui suit sa fin quand elle bouge.
fn colles_apres(plans: &[Value], rang: usize) -> Vec<usize> {
    (rang + 1..plans.len())
        .take_while(|ici| (nombre(&plans[*ici], "at") - fin(&plans[ici - 1])).abs() < PRES)
        .collect()
}

/// La bobine avec cette longueur pour un plan à créer ; ce qui est collé à sa fin la suit. Rien quand il est déjà fait.
pub fn changer_la_longueur(bobine: &Value, id: &str, secondes: f64) -> Option<Value> {
    let avant = plans(bobine);
    let rang = avant.iter().position(|plan| texte(plan, "id") == id && a_creer(plan))?;
    let mut apres = avant.clone();
    apres[rang]["to"] = js::nombre(au_millieme(nombre(&avant[rang], "from") + secondes));
    let decalage = fin(&apres[rang]) - fin(&avant[rang]);
    decaler(&mut apres, &colles_apres(&avant, rang), decalage);
    Some(avec_les_plans(bobine, &avant, &apres, None))
}

fn decaler(plans: &mut [Value], rangs: &[usize], de: f64) {
    if de != 0.0 {
        for rang in rangs {
            plans[*rang]["at"] = js::nombre(au_millieme((nombre(&plans[*rang], "at") + de).max(0.0)));
        }
    }
}

/// La bobine avec ces plans : aucun sur celui d'avant, et chaque son avec la prise sous laquelle il commence
/// (`soundsAfter`).
fn avec_les_plans(bobine: &Value, avant: &[Value], apres: &[Value], renomme: Option<(&str, &str)>) -> Value {
    let apres = modele::places(apres);
    let bout = apres.last().map_or(0.0, fin);
    let mut nouvelle = bobine.clone();
    for son in nouvelle
        .get_mut("sounds")
        .and_then(Value::as_array_mut)
        .into_iter()
        .flatten()
    {
        let la = nombre(son, "at");
        let Some(dessous) = avant
            .iter()
            .find(|p| nombre(p, "at") <= la + 1e-9 && la + 1e-9 < fin(p))
        else {
            continue;
        };
        let id = texte(dessous, "id");
        let id = renomme.filter(|(de, _)| *de == id).map_or(id, |(_, vers)| vers);
        let ici = match apres.iter().find(|p| texte(p, "id") == id) {
            Some(garde) => la + nombre(garde, "at") - nombre(dessous, "at"),
            None => la.min(bout),
        };
        son["at"] = js::nombre(au_millieme(ici));
    }
    nouvelle["plans"] = Value::Array(apres);
    nouvelle
}

/// Un ajout du plan d'Axolithe (`ajout_lu` de l'arrangeur), posé au bout de la bobine sous l'identifiant `neuf`
/// (`todoLaid`, `takeLaid`) ; rien quand il ne peut pas l'être (une prise qui n'est pas une vidéo ni une image du projet).
/// Une image de début ou de fin qui n'en est pas une est laissée ; une suite sans rien à continuer est une prise neuve.
pub fn poser_l_ecrit(bobine: &Value, ajout: &Value, projet: Projet<'_>, neuf: &str) -> Option<Value> {
    let mut tous = plans(bobine);
    if tous.len() >= PLANS_MAX {
        return None;
    }
    let numerotee = |cle: &str| {
        let numero = ajout.get(cle).and_then(Value::as_i64)?;
        projet
            .prises
            .iter()
            .find(|prise| prise.pointer("/outputs/0/take").and_then(Value::as_i64) == Some(numero))
    };
    let dites = ajout.get("seconds").and_then(Value::as_f64);
    let mut plan = json!({ "id": neuf, "at": js::nombre(tous.last().map_or(0.0, fin)), "from": 0, "frame": "fit" });
    if ajout.get("take").is_some_and(Value::is_i64) {
        let prise = numerotee("take")?;
        let (genre, secondes) = match lecture::piste(prise) {
            Piste::Video => ("video", secondes_de_prise(Some(prise)).unwrap_or(HABITUELLE)),
            Piste::Image => ("image", dites.unwrap_or(3.0).clamp(0.1, 600.0)),
            Piste::Musique | Piste::Effets | Piste::Objet => return None,
        };
        plan["source"] = source_de(prise);
        plan["kind"] = json!(genre);
        plan["to"] = js::nombre(au_millieme(secondes));
        if genre == "video" {
            plan["volume"] = json!(1);
        }
    } else {
        let dit = texte(ajout, "text");
        if dit.is_empty() {
            return None;
        }
        plan["kind"] = json!("video");
        plan["volume"] = json!(1);
        plan["todo"] = json!({ "prompt": dit });
        plan["to"] = js::nombre(dixieme(dites.unwrap_or(HABITUELLE).clamp(COURTE, LONGUE)));
        let mut photos = Map::new();
        for (cle, cote) in [("start", "start"), ("end", "end")] {
            if let Some(image) = numerotee(cle).filter(|p| matches!(lecture::piste(p), Piste::Image)) {
                photos.insert(cote.into(), source_de(image));
            }
        }
        let suite = texte(ajout, "link") == "suite" && !photos.contains_key("start");
        if !photos.is_empty() {
            plan["photos"] = Value::Object(photos);
        }
        if suite {
            let mut essai = plan.clone();
            essai["todo"]["suite"] = json!(true);
            let mut avec = tous.clone();
            avec.push(essai.clone());
            let lie = lien(&json!({ "plans": avec }), &json!(neuf), &|source| {
                projet.secondes(source)
            });
            if matches!(lie, Lien::Suite { .. } | Lien::Attente { .. }) {
                plan = essai;
            }
        }
    }
    tous.push(plan);
    let mut nouvelle = bobine.clone();
    nouvelle["plans"] = Value::Array(tous);
    Some(nouvelle)
}

#[cfg(test)]
mod essais;
