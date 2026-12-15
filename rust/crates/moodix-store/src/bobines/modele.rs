//! Ce qu'est une bobine, et ce que le serveur en vérifie (lib/montages.mjs `validateMontage`, et de
//! public/montage-model.mjs ce dont il a besoin : ses tailles, ses limites, ses instants, sa longueur).
//!
//! Une bobine gardée : `{ schemaVersion: 1, id, name, format, width, height, fps, plans, sounds, createdAt,
//! updatedAt, archived? }`. Un plan montre sa prise (`source` : `{ conversationId, runId, output }`) de `from` à
//! `to` secondes, à son instant `at` ; un plan **à créer** n'a pas encore de prise mais `todo` (son texte, son
//! modèle, ses sujets, ses réglages du Studio, sa Distribution). Un son joue sa source de `from` à `to`, à `at`
//! secondes du film ; un son à créer a `todo`. `archived` : la bobine telle que « Enregistrer » l'a mise dans les
//! Archives.
//!
//! La vérification garde chaque champ connu, refuse en mots ce qui ne peut pas être une bobine, et ne retire
//! jamais un plan : une bobine qui ne passe plus reste gardée telle quelle (voir `bobines`).

use serde_json::{Map, Value, json};

use moodix_core::{Code, Probleme};

use crate::js::{self, est_uuid, nombre};

/// Les limites d'une bobine (`MONTAGE_LIMITS`).
pub const PLANS_MAX: usize = 200;
pub const SONS_MAX: usize = 64;
pub const NOM_MAX: usize = 80;
pub const PLUS_COURT: f64 = 0.1;
pub const PLUS_LONG: f64 = 600.0;
/// Les images par seconde d'un film (`MONTAGE_RATES`) : LTX 2.5 et MiniMax H3 en dessinent 24.
pub const CADENCES: [i64; 1] = [24];
/// Les limites d'une prise à créer (`TODO_LIMITS`).
pub const A_CREER_PLUS_COURT: f64 = 1.0;
pub const A_CREER_PLUS_LONG: f64 = 60.0;
pub const TEXTE_MAX: usize = 4000;
pub const SUJETS_MAX: usize = 9;
/// L'instant le plus lointain d'une bobine : autant de prises qu'elle peut en tenir, chacune aussi longue qu'une
/// prise peut l'être (200 de dix minutes).
pub const PLUS_LOIN: f64 = PLANS_MAX as f64 * PLUS_LONG;
/// Les réglages du Studio gardés avec une prise ou un son à créer, en caractères JSON.
const REGLAGES_MAX: usize = 32_000;

/// Une taille d'image.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Taille {
    pub largeur: i64,
    pub hauteur: i64,
}

const fn t(largeur: i64, hauteur: i64) -> Taille {
    Taille { largeur, hauteur }
}

const PAYSAGE: [Taille; 6] = [
    t(512, 288),
    t(768, 448),
    t(1024, 576),
    t(1344, 768),
    t(1600, 896),
    t(1920, 1088),
];
const CLASSIQUE: [Taille; 7] = [
    t(384, 288),
    t(512, 384),
    t(640, 480),
    t(768, 576),
    t(1024, 768),
    t(1280, 960),
    t(1536, 1152),
];
const PHOTO: [Taille; 7] = [
    t(384, 256),
    t(576, 384),
    t(768, 512),
    t(960, 640),
    t(1152, 768),
    t(1344, 896),
    t(1536, 1024),
];
const CARRE: [Taille; 6] = [
    t(384, 384),
    t(512, 512),
    t(768, 768),
    t(1024, 1024),
    t(1280, 1280),
    t(1536, 1536),
];
const CINEMA: [Taille; 4] = [t(672, 288), t(896, 384), t(1344, 576), t(1792, 768)];

/// Les tailles d'un format (public/formats.mjs `FORMATS`).
fn tailles_du_format(format: &str) -> Option<Vec<Taille>> {
    let tournees = |liste: &[Taille]| liste.iter().map(|taille| t(taille.hauteur, taille.largeur)).collect();
    Some(match format {
        "16:9" => PAYSAGE.to_vec(),
        "9:16" => tournees(&PAYSAGE),
        "1:1" => CARRE.to_vec(),
        "4:3" => CLASSIQUE.to_vec(),
        "3:4" => tournees(&CLASSIQUE),
        "3:2" => PHOTO.to_vec(),
        "2:3" => tournees(&PHOTO),
        "21:9" => CINEMA.to_vec(),
        _ => return None,
    })
}

/// Les tailles qu'un film de ce format peut avoir : celles du format, à partir de 512 de large ou de haut.
pub fn tailles(format: &str) -> Vec<Taille> {
    tailles_du_format(format)
        .unwrap_or_default()
        .into_iter()
        .filter(|taille| taille.largeur.max(taille.hauteur) >= 512)
        .collect()
}

/// La taille habituelle d'un format : environ un million de points (1344 × 768 en 16:9).
pub fn taille_habituelle(format: &str) -> Option<Taille> {
    let points = |taille: &Taille| (taille.largeur * taille.hauteur - 1344 * 768).abs();
    tailles(format).into_iter().reduce(|meilleure, taille| {
        if points(&taille) < points(&meilleure) {
            taille
        } else {
            meilleure
        }
    })
}

fn invalide(code: Code, etiquette: &str) -> Probleme {
    Probleme::new(code).avec("etiquette", etiquette)
}

fn objet(valeur: Option<&Value>) -> Option<&Map<String, Value>> {
    valeur.and_then(Value::as_object)
}

/// Des secondes entre `bas` et `haut`, arrondies au millième (plus fin qu'une image).
fn secondes(valeur: Option<&Value>, etiquette: &str, bas: f64, haut: f64) -> Result<f64, Probleme> {
    js::fini(valeur)
        .filter(|secondes| (bas..=haut).contains(secondes))
        .map(js::au_millieme)
        .ok_or_else(|| invalide(Code::BobineDureeInvalide, etiquette))
}

/// La longueur d'une partie de prise, au millième comme ses instants (en virgule flottante, 1.083 − 0.983 vaut
/// 0.0999… : une prise ramenée à son plus court était refusée, et toute la bobine avec elle).
fn duree(de: f64, a: f64) -> f64 {
    js::au_millieme(a - de)
}

/// Une prise du projet : `{ conversationId, runId, output }`.
pub fn source(valeur: Option<&Value>, etiquette: &str) -> Result<Value, Probleme> {
    let mauvaise = || invalide(Code::BobinePriseInvalide, etiquette);
    let source = objet(valeur).ok_or_else(mauvaise)?;
    let id = |cle: &str| source.get(cle).and_then(Value::as_str).filter(|id| est_uuid(id));
    let (Some(conversation), Some(creation)) = (id("conversationId"), id("runId")) else {
        return Err(mauvaise());
    };
    let sortie = match source.get("output") {
        None | Some(Value::Null) => 0,
        autre => js::entier(autre)
            .filter(|sortie| (0..=63).contains(sortie))
            .ok_or_else(mauvaise)?,
    };
    Ok(json!({ "conversationId": conversation, "runId": creation, "output": sortie }))
}

/// Le fichier d'un son apporté de l'ordinateur : `<id>.wav`, rien d'autre.
pub fn fichier_son(nom: &str) -> bool {
    nom.strip_suffix(".wav").is_some_and(est_uuid)
}

/// Ce qu'un son joue : une prise du projet, ou un son apporté de l'ordinateur (`{ file }`).
fn source_son(valeur: Option<&Value>, etiquette: &str) -> Result<Value, Probleme> {
    let Some(fichier) = objet(valeur).and_then(|source| source.get("file")) else {
        return source(valeur, etiquette);
    };
    match fichier.as_str() {
        Some(nom) if fichier_son(nom) => Ok(json!({ "file": nom })),
        _ => Err(invalide(Code::BobineSonImporteInvalide, etiquette)),
    }
}

fn volume(valeur: Option<&Value>, etiquette: &str) -> Result<Value, Probleme> {
    let Some(valeur) = valeur else {
        return Ok(json!(1));
    };
    js::fini(Some(valeur))
        .filter(|volume| (0.0..=2.0).contains(volume))
        .map(|volume| nombre(js::au_centieme(volume)))
        .ok_or_else(|| invalide(Code::BobineVolumeInvalide, etiquette))
}

fn propre(valeur: Option<&Value>, etiquette: &str) -> Result<String, Probleme> {
    valeur
        .and_then(Value::as_str)
        .filter(|id| est_uuid(id))
        .map(str::to_string)
        .ok_or_else(|| invalide(Code::BobineIdentifiantInvalide, etiquette))
}

/// Une donnée simple du Studio, gardée telle qu'elle est donnée, 32 000 caractères au plus.
fn reglages(valeur: &Value, code: Code, etiquette: &str) -> Result<Value, Probleme> {
    if valeur.is_object() && js::longueur_json(valeur) <= REGLAGES_MAX {
        Ok(valeur.clone())
    } else {
        Err(invalide(code, etiquette))
    }
}

/// Un instant gardé : celui qui est donné, sinon `secours`.
fn date(valeur: Option<&Value>, secours: &str) -> Value {
    json!(crate::instants::date_gardee(valeur).unwrap_or_else(|| secours.to_string()))
}

/// Les identifiants déjà vus dans la bobine : chacun une fois.
struct Vus(Vec<String>);

impl Vus {
    fn une_fois(&mut self, id: String) -> Result<String, Probleme> {
        if self.0.contains(&id) {
            return Err(Probleme::new(Code::BobineIdentifiantDouble));
        }
        self.0.push(id.clone());
        Ok(id)
    }
}

/// La Distribution d'une prise à créer : ceux ajoutés à la main (`hand`), ceux retirés à la main (`off`), et les
/// images qu'elle a mises parmi ses sujets (`given`). Rien quand tout est vide.
fn distribution(donnee: &Value, etiquette: &str) -> Result<Option<Value>, Probleme> {
    let mauvaise = || invalide(Code::BobineDistributionACreer, etiquette);
    let donnee = donnee.as_object().ok_or_else(mauvaise)?;
    if donnee
        .keys()
        .any(|cle| !matches!(cle.as_str(), "hand" | "off" | "given"))
    {
        return Err(mauvaise());
    }
    if let Some(donnees) = donnee.get("given")
        && !donnees.as_array().is_some_and(|liste| liste.len() <= SUJETS_MAX)
    {
        return Err(mauvaise());
    }
    let ids = |liste: Option<&Value>, plus: usize| -> Result<Vec<Value>, Probleme> {
        let Some(liste) = liste else {
            return Ok(Vec::new());
        };
        let liste = liste
            .as_array()
            .filter(|liste| liste.len() <= plus)
            .ok_or_else(mauvaise)?;
        let mut uniques: Vec<Value> = Vec::new();
        for item in liste {
            if !item.as_str().is_some_and(est_uuid) {
                return Err(mauvaise());
            }
            if !uniques.contains(item) {
                uniques.push(item.clone());
            }
        }
        Ok(uniques)
    };
    let main = ids(donnee.get("hand"), SUJETS_MAX)?;
    let retires = ids(donnee.get("off"), 60)?;
    let etiquette_images = format!("{etiquette}, distribution");
    let images = donnee
        .get("given")
        .and_then(Value::as_array)
        .map(|liste| {
            liste
                .iter()
                .map(|item| source(Some(item), &etiquette_images))
                .collect::<Result<Vec<_>, _>>()
        })
        .transpose()?
        .unwrap_or_default();
    if main.is_empty() && retires.is_empty() && images.is_empty() {
        return Ok(None);
    }
    let mut gardee = Map::new();
    if !main.is_empty() {
        gardee.insert("hand".into(), Value::Array(main));
    }
    if !retires.is_empty() {
        gardee.insert("off".into(), Value::Array(retires));
    }
    if !images.is_empty() {
        gardee.insert("given".into(), Value::Array(images));
    }
    Ok(Some(Value::Object(gardee)))
}

/// Les photos par lesquelles passe une prise à créer : celle où elle commence, celle où elle arrive.
fn photos(plan: &Map<String, Value>, etiquette: &str) -> Result<Option<Value>, Probleme> {
    let Some(donnees) = plan.get("photos") else {
        return Ok(None);
    };
    let donnees = donnees
        .as_object()
        .filter(|photos| photos.keys().all(|cote| cote == "start" || cote == "end"))
        .ok_or_else(|| invalide(Code::BobinePhotosInvalides, etiquette))?;
    let mut gardees = Map::new();
    for cote in ["start", "end"] {
        if let Some(photo) = donnees.get(cote) {
            gardees.insert(cote.into(), source(Some(photo), &format!("{etiquette}, photo"))?);
        }
    }
    Ok((!gardees.is_empty()).then_some(Value::Object(gardees)))
}

/// Un plan à créer : un clip qui n'existe pas encore.
fn plan_a_creer(plan: &Map<String, Value>, etiquette: &str, vus: &mut Vus) -> Result<Map<String, Value>, Probleme> {
    let a_faire = plan.get("todo").and_then(Value::as_object);
    let texte = a_faire.and_then(|todo| todo.get("prompt")).and_then(Value::as_str);
    let (Some(a_faire), Some(texte)) = (a_faire, texte.filter(|texte| js::longueur(texte) <= TEXTE_MAX)) else {
        return Err(invalide(Code::BobineTexteACreer, etiquette));
    };
    if a_faire.get("suite").is_some_and(|suite| !suite.is_boolean()) {
        return Err(invalide(Code::BobineSuiteInvalide, etiquette));
    }
    // Le modèle avec lequel elle sera faite : la famille de son workflow (« ltx25 », « minimax_h3 »).
    if let Some(modele) = a_faire.get("model") {
        let bon = modele.as_str().is_some_and(|nom| {
            (1..=40).contains(&nom.len())
                && nom
                    .bytes()
                    .all(|o| o.is_ascii_lowercase() || o.is_ascii_digit() || o == b'_')
        });
        if !bon {
            return Err(invalide(Code::BobineModeleACreer, etiquette));
        }
    }
    // Ses sujets, des images du projet : neuf au plus.
    let sujets = match a_faire.get("subjects") {
        None => Vec::new(),
        Some(sujets) => {
            let sujets = sujets
                .as_array()
                .filter(|liste| liste.len() <= SUJETS_MAX)
                .ok_or_else(|| invalide(Code::BobineSujetsACreer, etiquette).avec("max", SUJETS_MAX))?;
            let etiquette_sujet = format!("{etiquette}, sujet");
            sujets
                .iter()
                .map(|sujet| source(Some(sujet), &etiquette_sujet))
                .collect::<Result<Vec<_>, _>>()?
        }
    };
    let studio = a_faire
        .get("studio")
        .map(|studio| reglages(studio, Code::BobineReglagesACreer, etiquette))
        .transpose()?;
    let distribution = match a_faire.get("cast") {
        Some(donnee) => distribution(donnee, etiquette)?,
        None => None,
    };
    let depart_nul = plan.get("from").is_none_or(|de| de.as_f64() == Some(0.0));
    if plan.get("kind").and_then(Value::as_str) != Some("video") || plan.contains_key("source") || !depart_nul {
        return Err(invalide(Code::BobineACreerVideo, etiquette));
    }
    let jusqu_a = secondes(plan.get("to"), etiquette, A_CREER_PLUS_COURT, A_CREER_PLUS_LONG)?;
    let cadre = cadre(plan, etiquette)?;
    let remplace = match plan.get("replaces") {
        None => None,
        Some(remplace) => {
            let remplace = remplace
                .as_object()
                .ok_or_else(|| invalide(Code::BobineRemplaceInvalide, etiquette))?;
            let de = secondes(remplace.get("from"), etiquette, 0.0, 36_000.0)?;
            let jusqu_a = secondes(remplace.get("to"), etiquette, 0.0, 36_000.0)?;
            if jusqu_a <= de {
                return Err(invalide(Code::BobineRemplaceInvalide, etiquette));
            }
            let source = source(remplace.get("source"), etiquette)?;
            Some(json!({ "source": source, "from": nombre(de), "to": nombre(jusqu_a) }))
        }
    };
    let mut gardee = Map::new();
    gardee.insert("id".into(), json!(vus.une_fois(propre(plan.get("id"), etiquette)?)?));
    if let Some(a) = instant(plan, etiquette)? {
        gardee.insert("at".into(), a);
    }
    gardee.insert("kind".into(), json!("video"));
    let mut todo = Map::new();
    todo.insert("prompt".into(), json!(texte));
    if js::vrai(a_faire.get("suite")) {
        todo.insert("suite".into(), json!(true));
    }
    if js::vrai(a_faire.get("model")) {
        todo.insert("model".into(), a_faire.get("model").cloned().unwrap_or(Value::Null));
    }
    if !sujets.is_empty() {
        todo.insert("subjects".into(), Value::Array(sujets));
    }
    if let Some(studio) = studio {
        todo.insert("studio".into(), studio);
    }
    if let Some(distribution) = distribution {
        todo.insert("cast".into(), distribution);
    }
    gardee.insert("todo".into(), Value::Object(todo));
    gardee.insert("from".into(), json!(0));
    gardee.insert("to".into(), nombre(jusqu_a));
    gardee.insert("frame".into(), json!(cadre));
    gardee.insert("volume".into(), volume(plan.get("volume"), etiquette)?);
    if let Some(photos) = photos(plan, etiquette)? {
        gardee.insert("photos".into(), photos);
    }
    if let Some(remplace) = remplace {
        gardee.insert("replaces".into(), remplace);
    }
    Ok(gardee)
}

fn cadre<'a>(plan: &'a Map<String, Value>, etiquette: &str) -> Result<&'a str, Probleme> {
    match plan.get("frame") {
        None => Ok("fit"),
        Some(cadre) => match cadre.as_str() {
            Some(cadre @ ("fit" | "fill")) => Ok(cadre),
            _ => Err(invalide(Code::BobineCadreInvalide, etiquette)),
        },
    }
}

/// Son instant dans la bobine ; un fichier d'avant les instants n'en a pas (voir `places`).
fn instant(plan: &Map<String, Value>, etiquette: &str) -> Result<Option<Value>, Probleme> {
    plan.get("at")
        .map(|a| secondes(Some(a), etiquette, 0.0, PLUS_LOIN).map(nombre))
        .transpose()
}

fn plan(valeur: &Value, rang: usize, vus: &mut Vus) -> Result<Map<String, Value>, Probleme> {
    let etiquette = format!("Prise {}", rang + 1);
    let plan = valeur
        .as_object()
        .ok_or_else(|| invalide(Code::BobineNiVideoNiImage, &etiquette))?;
    let genre = match plan.get("kind").and_then(Value::as_str) {
        Some(genre @ ("video" | "image")) => genre,
        _ => return Err(invalide(Code::BobineNiVideoNiImage, &etiquette)),
    };
    if plan.contains_key("todo") {
        return plan_a_creer(plan, &etiquette, vus);
    }
    let image = genre == "image";
    let de = if image {
        0.0
    } else {
        secondes(plan.get("from"), &etiquette, 0.0, 36_000.0)?
    };
    let jusqu_a = secondes(plan.get("to"), &etiquette, 0.0, 36_000.0)?;
    if image && plan.get("from").is_some_and(|de| de.as_f64() != Some(0.0)) {
        return Err(invalide(Code::BobineImageCommence, &etiquette));
    }
    let longueur = duree(de, jusqu_a);
    if !(PLUS_COURT..=PLUS_LONG).contains(&longueur) {
        return Err(invalide(Code::BobineDureePrise, &etiquette)
            .avec("min", js::nombre_dit(PLUS_COURT))
            .avec("max", js::nombre_dit(PLUS_LONG)));
    }
    let cadre = cadre(plan, &etiquette)?;
    let mut gardee = Map::new();
    gardee.insert("id".into(), json!(vus.une_fois(propre(plan.get("id"), &etiquette)?)?));
    if let Some(a) = instant(plan, &etiquette)? {
        gardee.insert("at".into(), a);
    }
    gardee.insert("source".into(), source(plan.get("source"), &etiquette)?);
    gardee.insert("kind".into(), json!(genre));
    gardee.insert("from".into(), nombre(de));
    gardee.insert("to".into(), nombre(jusqu_a));
    gardee.insert("frame".into(), json!(cadre));
    // Une image n'a pas de son à elle. Pas de photos : ce sont celles d'une prise à créer ; une bobine d'avant
    // portait celles de la prise d'où elle venait, montrées au-dessus d'elle pour toujours.
    if !image {
        gardee.insert("volume".into(), volume(plan.get("volume"), &etiquette)?);
    }
    Ok(gardee)
}

fn son(valeur: &Value, rang: usize, vus: &mut Vus) -> Result<Map<String, Value>, Probleme> {
    let etiquette = format!("Son {}", rang + 1);
    let son = valeur
        .as_object()
        .filter(|son| matches!(son.get("track").and_then(Value::as_str), Some("music" | "effects")))
        .ok_or_else(|| invalide(Code::BobinePisteInconnue, &etiquette))?;
    let piste = son.get("track").cloned().unwrap_or(Value::Null);
    let de = secondes(son.get("from"), &etiquette, 0.0, 36_000.0)?;
    let jusqu_a = secondes(son.get("to"), &etiquette, 0.0, 36_000.0)?;
    if duree(de, jusqu_a) < PLUS_COURT {
        return Err(invalide(Code::BobineSonTropCourt, &etiquette));
    }
    let mut gardee = Map::new();
    // Un son à créer : pas encore de fichier, son texte et son modèle ; fait par le Studio, il devient le son
    // d'une prise.
    if let Some(a_faire) = son.get("todo") {
        let mauvais = || invalide(Code::BobineSonACreer, &etiquette);
        let a_faire = a_faire
            .as_object()
            .filter(|_| !son.contains_key("source"))
            .ok_or_else(mauvais)?;
        let texte = a_faire
            .get("prompt")
            .and_then(Value::as_str)
            .filter(|texte| js::longueur(texte) <= TEXTE_MAX)
            .ok_or_else(mauvais)?;
        if let Some(workflow) = a_faire.get("workflow")
            && !workflow.as_str().is_some_and(est_uuid)
        {
            return Err(invalide(Code::BobineModeleSonACreer, &etiquette));
        }
        let studio = a_faire
            .get("studio")
            .map(|studio| reglages(studio, Code::BobineReglagesSonACreer, &etiquette))
            .transpose()?;
        gardee.insert("id".into(), json!(vus.une_fois(propre(son.get("id"), &etiquette)?)?));
        let mut todo = Map::new();
        todo.insert("prompt".into(), json!(texte));
        if js::vrai(a_faire.get("workflow")) {
            todo.insert(
                "workflow".into(),
                a_faire.get("workflow").cloned().unwrap_or(Value::Null),
            );
        }
        if let Some(studio) = studio {
            todo.insert("studio".into(), studio);
        }
        gardee.insert("todo".into(), Value::Object(todo));
        gardee.insert("track".into(), piste);
        gardee.insert(
            "at".into(),
            nombre(secondes(son.get("at"), &etiquette, 0.0, PLUS_LOIN)?),
        );
        gardee.insert("from".into(), json!(0));
        let longueur = secondes(Some(&nombre(jusqu_a)), &etiquette, A_CREER_PLUS_COURT, PLUS_LONG)?;
        gardee.insert("to".into(), nombre(longueur));
        gardee.insert("volume".into(), volume(son.get("volume"), &etiquette)?);
        return Ok(gardee);
    }
    gardee.insert("id".into(), json!(vus.une_fois(propre(son.get("id"), &etiquette)?)?));
    gardee.insert("source".into(), source_son(son.get("source"), &etiquette)?);
    gardee.insert("track".into(), piste);
    gardee.insert(
        "at".into(),
        nombre(secondes(son.get("at"), &etiquette, 0.0, PLUS_LOIN)?),
    );
    gardee.insert("from".into(), nombre(de));
    gardee.insert("to".into(), nombre(jusqu_a));
    gardee.insert("volume".into(), volume(son.get("volume"), &etiquette)?);
    Ok(gardee)
}

fn est_a_creer(plan: &Map<String, Value>) -> bool {
    js::vrai(plan.get("todo"))
}

fn nombre_de(plan: &Map<String, Value>, cle: &str) -> f64 {
    plan.get(cle).and_then(Value::as_f64).unwrap_or(0.0)
}

fn longueur_plan(plan: &Map<String, Value>) -> f64 {
    nombre_de(plan, "to") - nombre_de(plan, "from")
}

/// Chaque plan à son instant (`placed`). Une bobine d'avant les instants n'en avait pas : ses plans se suivaient,
/// et un plan à créer sans photo de départ juste après une vidéo ou un autre plan à créer continuait ce qui était
/// avant lui. Ils sont posés bout à bout comme ils étaient montrés, et ces continuations sont dites suites.
/// Ensuite, aucun plan sur celui d'avant : ce qui le chevauche va après lui, rien d'autre ne bouge. Aucun plan
/// n'est retiré.
pub fn places(plans: &[Value]) -> Vec<Value> {
    let instant_fini = |plan: &Value| plan.get("at").and_then(Value::as_f64).is_some_and(f64::is_finite);
    let ancien = plans.iter().any(|plan| !instant_fini(plan));
    let mut fin = 0.0;
    plans
        .iter()
        .enumerate()
        .map(|(rang, valeur)| {
            let Some(plan) = valeur.as_object() else {
                return valeur.clone();
            };
            let mut plan = plan.clone();
            if ancien && !instant_fini(valeur) && est_a_creer(&plan) && rang > 0 {
                let avant = plans[rang - 1].get("kind").and_then(Value::as_str) == Some("video");
                let a_faire = plan.get("todo").and_then(Value::as_object).cloned().unwrap_or_default();
                let depart = plan.get("photos").and_then(|photos| photos.get("start"));
                if avant && !js::vrai(a_faire.get("suite")) && !js::vrai(depart) {
                    let mut a_faire = a_faire;
                    a_faire.insert("suite".into(), json!(true));
                    plan.insert("todo".into(), Value::Object(a_faire));
                }
            }
            let donne = plan.get("at").and_then(Value::as_f64).filter(|a| a.is_finite());
            let a = js::au_millieme(donne.unwrap_or(fin).max(fin));
            fin = js::au_millieme(a + longueur_plan(&plan));
            if donne != Some(a) {
                plan.insert("at".into(), nombre(a));
            }
            Value::Object(plan)
        })
        .collect()
}

/// Les plans d'une bobine.
fn plans_de(bobine: &Value) -> &[Value] {
    bobine
        .get("plans")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default()
}

/// La longueur du film, en secondes : jusqu'à la fin de son dernier plan (un son ne l'allonge jamais).
pub fn secondes_du_film(bobine: &Value) -> f64 {
    places(plans_de(bobine))
        .last()
        .and_then(Value::as_object)
        .map_or(0.0, |dernier| {
            js::au_millieme(nombre_de(dernier, "at") + longueur_plan(dernier))
        })
}

/// Quand chaque plan commence dans le film, dans l'ordre de la liste.
pub fn debuts(bobine: &Value) -> Vec<f64> {
    places(plans_de(bobine))
        .iter()
        .map(|plan| plan.get("at").and_then(Value::as_f64).unwrap_or(0.0))
        .collect()
}

/// Ce dont une bobine est faite, sans son identité ni ses dates : ce qu'« Enregistrer » en garde.
pub fn contenu(bobine: &Map<String, Value>) -> Map<String, Value> {
    ["name", "format", "width", "height", "fps", "plans", "sounds"]
        .into_iter()
        .filter_map(|cle| bobine.get(cle).map(|valeur| (cle.to_string(), valeur.clone())))
        .collect()
}

/// La bobine mise dans les Archives, vérifiée comme une bobine ; une qui ne se lit plus (une règle d'une version
/// plus récente) est laissée de côté, la bobine elle-même reste.
fn archivee(entree: &Map<String, Value>, maintenant: &str) -> Option<Value> {
    let archivee = entree.get("archived")?.as_object()?;
    let mut comme_bobine = archivee.clone();
    comme_bobine.insert("schemaVersion".into(), json!(1));
    comme_bobine.insert("id".into(), entree.get("id").cloned().unwrap_or(Value::Null));
    let gardee = verifier_avec(&Value::Object(comme_bobine), maintenant, true).ok()?;
    let mut sortie = Map::new();
    sortie.insert("at".into(), date(archivee.get("at"), maintenant));
    sortie.extend(contenu(&gardee));
    Some(Value::Object(sortie))
}

/// Une bobine telle qu'elle est gardée : chaque champ vérifié, rien d'autre emporté (`validateMontage`).
pub fn verifier(entree: &Value, maintenant: &str) -> Result<Map<String, Value>, Probleme> {
    verifier_avec(entree, maintenant, false)
}

fn verifier_avec(entree: &Value, maintenant: &str, dedans: bool) -> Result<Map<String, Value>, Probleme> {
    let entree = entree.as_object().ok_or_else(|| Probleme::new(Code::BobineInvalide))?;
    if entree.get("schemaVersion").and_then(Value::as_f64) != Some(1.0) {
        return Err(Probleme::new(Code::BobineVersionInconnue));
    }
    let nom = entree
        .get("name")
        .and_then(Value::as_str)
        .map(js::sans_espaces_autour)
        .unwrap_or_default();
    if nom.is_empty() || js::longueur(nom) > NOM_MAX {
        return Err(Probleme::new(Code::BobineNom).avec("max", NOM_MAX));
    }
    let format = entree.get("format").and_then(Value::as_str).unwrap_or_default();
    let tailles = tailles(format);
    if tailles.is_empty() {
        return Err(Probleme::new(Code::BobineFormatInconnu));
    }
    let largeur = entree.get("width").and_then(Value::as_f64);
    let hauteur = entree.get("height").and_then(Value::as_f64);
    if !tailles
        .iter()
        .any(|taille| largeur == Some(taille.largeur as f64) && hauteur == Some(taille.hauteur as f64))
    {
        return Err(Probleme::new(Code::BobineTaille).avec("format", format));
    }
    let cadence = entree.get("fps").and_then(Value::as_f64);
    if !CADENCES.iter().any(|bonne| cadence == Some(*bonne as f64)) {
        return Err(Probleme::new(Code::BobineCadence));
    }
    let plans = entree
        .get("plans")
        .and_then(Value::as_array)
        .filter(|plans| plans.len() <= PLANS_MAX)
        .ok_or_else(|| Probleme::new(Code::BobineTropDePrises).avec("max", PLANS_MAX))?;
    let sons = entree
        .get("sounds")
        .and_then(Value::as_array)
        .filter(|sons| sons.len() <= SONS_MAX)
        .ok_or_else(|| Probleme::new(Code::BobineTropDeSons).avec("max", SONS_MAX))?;
    let mut vus = Vus(Vec::new());
    let listes = plans
        .iter()
        .enumerate()
        .map(|(rang, valeur)| plan(valeur, rang, &mut vus).map(Value::Object))
        .collect::<Result<Vec<_>, _>>()?;
    // Chacun à son instant, aucun sur celui d'avant ; ceux d'un fichier plus ancien bout à bout.
    let plans = places(&listes);
    let sons = sons
        .iter()
        .enumerate()
        .map(|(rang, valeur)| son(valeur, rang, &mut vus).map(Value::Object))
        .collect::<Result<Vec<_>, _>>()?;
    let mut gardee = Map::new();
    gardee.insert("schemaVersion".into(), json!(1));
    gardee.insert("id".into(), json!(propre(entree.get("id"), "Bobine")?));
    gardee.insert("name".into(), json!(nom));
    gardee.insert("format".into(), json!(format));
    gardee.insert("width".into(), entree.get("width").cloned().unwrap_or(Value::Null));
    gardee.insert("height".into(), entree.get("height").cloned().unwrap_or(Value::Null));
    gardee.insert("fps".into(), entree.get("fps").cloned().unwrap_or(Value::Null));
    gardee.insert("plans".into(), Value::Array(plans));
    gardee.insert("sounds".into(), Value::Array(sons));
    gardee.insert("createdAt".into(), date(entree.get("createdAt"), maintenant));
    gardee.insert("updatedAt".into(), date(entree.get("updatedAt"), maintenant));
    if !dedans && let Some(archivee) = archivee(entree, maintenant) {
        gardee.insert("archived".into(), archivee);
    }
    Ok(gardee)
}

/// Une bobine vide, à la taille habituelle de son format.
pub fn nouvelle(nom: &str, format: &str, id: &str, maintenant: &str) -> Result<Map<String, Value>, Probleme> {
    let taille = taille_habituelle(format).ok_or_else(|| Probleme::new(Code::BobineFormatInconnu))?;
    verifier(
        &json!({
            "schemaVersion": 1, "id": id, "name": nom, "format": format, "width": taille.largeur,
            "height": taille.hauteur, "fps": CADENCES[0], "plans": [], "sounds": [],
        }),
        maintenant,
    )
}

#[cfg(test)]
mod essais;
