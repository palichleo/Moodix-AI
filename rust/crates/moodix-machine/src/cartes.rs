//! Paramètres › Application › Cartes graphiques, côté serveur : les cartes nommées, les choix gardés, ce que
//! « Automatique » prend, et où chaque moteur tourne (`placement`). La page fait le même compte pour se dessiner
//! (public/graphics-cards.mjs, `blockModel`) ; le serveur lance les moteurs d'après celui-ci : ce que la page
//! montre en Automatique est ce que font les moteurs.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

/// Les lignes du bloc.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Ligne {
    Generation,
    Llm,
    Dictation,
}

pub const LIGNES: [Ligne; 3] = [Ligne::Generation, Ligne::Llm, Ligne::Dictation];

pub const AUTO: &str = "auto";
pub const TOUTES: &str = "all";
pub const PROCESSEUR: &str = "cpu";

/// Le moteur de génération est PyTorch pour CUDA 13, qui ne sert plus les cartes d'avant Turing (7.5, les
/// GeForce RTX 20) : la même limite que les builds CUDA 13 de llama.cpp. Ces cartes prennent encore llama.cpp.
pub const CAPACITE_GENERATION: f64 = 7.5;

const GIO: f64 = 1024.0 * 1024.0 * 1024.0;

/// Un identifiant de carte comme nvidia-smi le donne (GPU-…), ou sa place quand il n'en donne pas (pci:…, index:…).
pub fn identifiant_valide(id: &str) -> bool {
    let octets = id.as_bytes();
    !octets.is_empty()
        && octets.len() <= 80
        && octets[0].is_ascii_alphanumeric()
        && octets[1..]
            .iter()
            .all(|o| o.is_ascii_alphanumeric() || matches!(o, b':' | b'.' | b'_' | b'-'))
}

/// « NVIDIA GeForce RTX 4070 SUPER » devient « RTX 4070 SUPER ».
pub fn nom_court(nom: &str) -> String {
    let mut reste = nom.trim_start();
    if reste.len() >= 6 && reste[..6].eq_ignore_ascii_case("nvidia") && reste[6..].starts_with(char::is_whitespace) {
        reste = reste[6..].trim_start();
    }
    if reste.len() >= 7 && reste[..7].eq_ignore_ascii_case("geforce") && reste[7..].starts_with(char::is_whitespace) {
        reste = reste[7..].trim_start();
    }
    let court = reste.split_whitespace().collect::<Vec<_>>().join(" ");
    if court.is_empty() {
        "Carte graphique".into()
    } else {
        court
    }
}

/// « 24 Go » : la mémoire d'une carte, arrondie comme la ligne des moteurs la dit.
pub fn taille_carte(octets: f64) -> String {
    if octets.is_finite() && octets > 0.0 {
        format!("{} Go", ((octets / GIO + 0.5).floor()).max(1.0))
    } else {
        String::new()
    }
}

/// Une carte telle que le serveur la lit (`readCards`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CarteLue {
    pub id: String,
    pub name: String,
    pub memory: f64,
    pub compute_cap: Option<f64>,
}

/// Une carte nommée pour la page : son nom court, et #1, #2… après celui des cartes identiques.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Carte {
    pub id: String,
    pub name: String,
    pub memory: f64,
    pub size: String,
    pub compute_cap: Option<f64>,
    /// Choisie sur une ligne, plus détectée.
    #[serde(skip)]
    pub absente: bool,
}

pub fn cartes_nommees(lues: &[CarteLue]) -> Vec<Carte> {
    let liste: Vec<&CarteLue> = lues.iter().filter(|carte| identifiant_valide(&carte.id)).collect();
    let courts: Vec<String> = liste.iter().map(|carte| nom_court(&carte.name)).collect();
    let mut vus: Map<String, Value> = Map::new();
    liste
        .iter()
        .zip(&courts)
        .map(|(carte, court)| {
            let pareilles = courts.iter().filter(|autre| *autre == court).count();
            let numero = if pareilles > 1 {
                let rang = vus.get(court).and_then(Value::as_u64).unwrap_or(0) + 1;
                vus.insert(court.clone(), json!(rang));
                format!(" #{rang}")
            } else {
                String::new()
            };
            Carte {
                id: carte.id.clone(),
                name: format!("{court}{numero}"),
                memory: if carte.memory > 0.0 { carte.memory } else { 0.0 },
                size: taille_carte(carte.memory),
                compute_cap: carte.compute_cap.filter(|c| c.is_finite() && *c > 0.0),
                absente: false,
            }
        })
        .collect()
}

/// Une carte choisie, nommée là où elle n'est plus.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CarteGardee {
    pub name: String,
    pub memory: f64,
}

/// Les choix gardés (`gpus` des préférences) : chaque ligne Automatique, le processeur, toutes, ou une carte.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Choix {
    pub generation: String,
    pub llm: String,
    pub dictation: String,
    pub cards: Map<String, Value>,
}

impl Default for Choix {
    fn default() -> Self {
        choix(&Value::Null)
    }
}

impl Choix {
    pub fn de(&self, ligne: Ligne) -> &str {
        match ligne {
            Ligne::Generation => &self.generation,
            Ligne::Llm => &self.llm,
            Ligne::Dictation => &self.dictation,
        }
    }
}

fn special(valeur: &str) -> bool {
    matches!(valeur, AUTO | TOUTES | PROCESSEUR)
}

/// Les choix gardés, quoi qu'on ait écrit (`gpuChoices`).
pub fn choix(valeur: &Value) -> Choix {
    let donne = valeur.as_object();
    let connues = donne.and_then(|donne| donne.get("cards")).and_then(Value::as_object);
    let lire = |cle: &str| {
        let choisi = match donne.and_then(|donne| donne.get(cle)) {
            None | Some(Value::Null) => AUTO.to_string(),
            Some(Value::String(texte)) => texte.clone(),
            Some(autre) => autre.to_string(),
        };
        if special(&choisi) || identifiant_valide(&choisi) {
            choisi
        } else {
            AUTO.to_string()
        }
    };
    let mut resultat = Choix {
        generation: lire("generation"),
        llm: lire("llm"),
        dictation: lire("dictation"),
        cards: Map::new(),
    };
    for ligne in LIGNES {
        let id = resultat.de(ligne).to_string();
        if special(&id) || resultat.cards.contains_key(&id) {
            continue;
        }
        let carte = connues.and_then(|connues| connues.get(&id)).and_then(Value::as_object);
        let nom = carte
            .and_then(|carte| carte.get("name"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|nom| !nom.is_empty())
            .map_or_else(|| "Carte graphique".to_string(), |nom| nom.chars().take(80).collect());
        let memoire = carte
            .and_then(|carte| carte.get("memory"))
            .and_then(Value::as_f64)
            .filter(|m| m.is_finite() && *m > 0.0)
            .unwrap_or(0.0);
        resultat
            .cards
            .insert(id, json!({ "name": nom, "memory": crate::nombre_json(memoire) }));
    }
    resultat
}

/// Où tourne le LLM en usage, combien de ses couches vont sur sa carte, et quelles cartes lui suffisent.
#[derive(Debug, Clone, PartialEq)]
pub struct Llm {
    /// `local`, `cloud` ou `address`.
    pub place: String,
    pub couches_gpu: f64,
    /// Les groupes de cartes qui le tiennent, par leurs identifiants ; rien : personne ne peut le dire.
    pub suffisants: Option<Vec<Vec<String>>>,
}

impl Default for Llm {
    fn default() -> Self {
        Llm {
            place: "local".into(),
            couches_gpu: 999.0,
            suffisants: None,
        }
    }
}

/// Où la dictée tourne (`cpu`, `gpu`, ou `auto` : là où il y a la place), et si elle peut prendre une carte.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Dictee {
    pub place: String,
    /// `Some(false)` : pas de llama.cpp fait pour une carte.
    pub carte_disponible: Option<bool>,
    /// `auto` : la carte qui a la place maintenant (`affectation::dictee`) ; rien : aucune.
    pub libre: Option<String>,
}

/// Ce que le compte sait.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Contexte {
    pub cartes: Vec<Carte>,
    pub llm: Llm,
    pub dictee: Dictee,
    /// `cloud` : les créations passent par défaut par des modèles distants (`place_generation`).
    pub generation_ailleurs: bool,
}

/// Où tourne la génération par défaut, d'après la table des usages (`/api/capabilities`) : `cloud` quand aucun
/// usage ne prend un modèle de cet ordinateur par défaut, ou quand aucun n'est prêt ; sinon `local`.
pub fn place_generation(table: Option<&Value>) -> &'static str {
    let usages = table.and_then(|table| table.get("usages")).and_then(Value::as_array);
    let Some(usages) = usages.filter(|usages| !usages.is_empty()) else {
        return "local";
    };
    let vide = Vec::new();
    let modeles = table
        .and_then(|table| table.get("models"))
        .and_then(Value::as_array)
        .unwrap_or(&vide);
    let ou = |id: &Value| {
        modeles
            .iter()
            .find(|modele| modele.get("id") == Some(id))
            .and_then(|modele| modele.get("where"))
            .and_then(Value::as_str)
    };
    let par_defaut_ici = usages.iter().any(|usage| {
        usage
            .get("default")
            .and_then(|defaut| defaut.get("id"))
            .filter(|id| !id.is_null() && *id != &json!("") && *id != &json!(false) && *id != &json!(0))
            .is_some_and(|id| ou(id) == Some("local"))
    });
    let pret_ici = modeles.iter().any(|modele| {
        modele.get("where").and_then(Value::as_str) == Some("local") && modele.get("ready") == Some(&json!(true))
    });
    if par_defaut_ici && pret_ici { "local" } else { "cloud" }
}

/// La carte peut-elle servir la ligne ?
fn utilisable(ligne: Ligne, carte: &Carte, contexte: &Contexte) -> bool {
    if carte.absente {
        return false;
    }
    match ligne {
        Ligne::Generation => carte.compute_cap.is_none_or(|capacite| capacite >= CAPACITE_GENERATION),
        Ligne::Dictation => contexte.dictee.carte_disponible != Some(false),
        Ligne::Llm => true,
    }
}

fn utilisables(ligne: Ligne, contexte: &Contexte) -> Vec<&Carte> {
    contexte
        .cartes
        .iter()
        .filter(|carte| utilisable(ligne, carte, contexte))
        .collect()
}

fn ids(cartes: &[&Carte]) -> Vec<String> {
    cartes.iter().map(|carte| carte.id.clone()).collect()
}

fn par_taille<'a>(cartes: &[&'a Carte]) -> Vec<&'a Carte> {
    let mut triees = cartes.to_vec();
    triees.sort_by(|a, b| a.memory.total_cmp(&b.memory));
    triees
}

/// La plus grande carte qui peut générer.
fn la_plus_grande(contexte: &Contexte) -> Option<&Carte> {
    let mut cartes = utilisables(Ligne::Generation, contexte);
    // Tri stable, la plus grande d'abord : à mémoire égale, l'ordre de nvidia-smi.
    cartes.sort_by(|a, b| b.memory.total_cmp(&a.memory));
    cartes.first().copied()
}

/// Ce qu'une ligne prend : des identifiants de cartes, `cpu`, ou rien (le LLM qui tourne ailleurs).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Placement {
    pub generation: Vec<String>,
    pub llm: Vec<String>,
    pub dictation: Vec<String>,
}

impl Placement {
    pub fn de(&self, ligne: Ligne) -> &[String] {
        match ligne {
            Ligne::Generation => &self.generation,
            Ligne::Llm => &self.llm,
            Ligne::Dictation => &self.dictation,
        }
    }
}

/// Ce que Moodix prend de lui-même pour chaque ligne (`automatic`) : la génération sur la plus grande carte qui
/// peut générer ; le LLM local sur la plus petite autre carte qui le tient (sinon celle de la génération si elle
/// le tient, sinon toutes) ; la génération ailleurs par défaut, le LLM sur toutes (ou la plus grande s'il y
/// tient) ; une carte : elle, pour les deux ; la dictée sur la carte du LLM quand il en a une ; aucune carte qui
/// peut générer : le processeur.
pub fn automatique(contexte: &Contexte) -> Placement {
    let generation = generation_automatique(contexte);
    let llm = llm_automatique(contexte, &generation);
    let dictation = dictee_automatique(contexte, &llm);
    Placement {
        generation,
        llm,
        dictation,
    }
}

/// La génération en Automatique : la plus grande carte qui peut générer (le processeur sans elle) ; rien quand elle
/// passe ailleurs par défaut. Un choix fait à la main sur une autre ligne n'y change rien : la génération passe d'abord.
fn generation_automatique(contexte: &Contexte) -> Vec<String> {
    match (contexte.generation_ailleurs, la_plus_grande(contexte)) {
        (true, _) => Vec::new(),
        (false, None) => vec![PROCESSEUR.to_string()],
        (false, Some(grande)) => vec![grande.id.clone()],
    }
}

/// Le LLM en Automatique, placé par rapport à la génération en vigueur (`generation` : son choix fait à la main, ou
/// ce qu'elle prend en Automatique ; vide quand elle passe ailleurs par défaut).
fn llm_automatique(contexte: &Contexte, generation: &[String]) -> Vec<String> {
    let llm_cartes = utilisables(Ligne::Llm, contexte);
    let llm = &contexte.llm;
    let llm_ici = llm.place == "local";
    let llm_sur_carte = llm_ici && llm.couches_gpu != 0.0 && !llm_cartes.is_empty();
    let generation_ici = !generation.is_empty();
    if !llm_ici {
        Vec::new()
    } else if !llm_sur_carte {
        vec![PROCESSEUR.to_string()]
    } else if llm_cartes.len() == 1 || (llm.suffisants.is_none() && !generation_ici) {
        ids(&llm_cartes)
    } else {
        // Sur d'autres cartes que celle des créations d'abord : le chat répond alors pendant qu'elles se font.
        let autres: Vec<&Carte> = llm_cartes
            .iter()
            .copied()
            .filter(|carte| !generation.contains(&carte.id))
            .collect();
        let permis = if generation_ici {
            vec![&autres, &llm_cartes]
        } else {
            vec![&llm_cartes]
        };
        permis
            .into_iter()
            .find_map(|cartes| le_moins_de_cartes(llm, cartes, generation_ici))
            .unwrap_or_else(|| ids(&llm_cartes))
    }
}

/// Le plus petit groupe de `cartes` qui suffit au LLM : une seule carte va plus vite que deux. Entre des groupes du même
/// nombre, les plus petites cartes (`petites`), ou les plus grandes. Rien : aucun ne suffit.
fn le_moins_de_cartes(llm: &Llm, cartes: &[&Carte], petites: bool) -> Option<Vec<String>> {
    let Some(suffisants) = &llm.suffisants else {
        return par_taille(cartes).first().map(|carte| vec![carte.id.clone()]);
    };
    let memoire = |id: &String| cartes.iter().find(|carte| &carte.id == id).map(|carte| carte.memory);
    let total = |groupe: &[String]| groupe.iter().map(memoire).sum::<Option<f64>>();
    suffisants
        .iter()
        .filter_map(|groupe| Some((groupe, total(groupe)?)))
        .min_by(|(un, a), (autre, b)| {
            let taille = if petites { a.total_cmp(b) } else { b.total_cmp(a) };
            un.len().cmp(&autre.len()).then(taille)
        })
        .map(|(groupe, _)| {
            let dedans = |carte: &&&Carte| groupe.contains(&carte.id);
            cartes.iter().filter(dedans).map(|carte| carte.id.clone()).collect()
        })
}

/// La dictée en Automatique : où « Où » de sa page la met (là aussi en Automatique : la carte qui a la place) ; sur une carte, une seule, celle du LLM en vigueur
/// (`llm` : son choix fait à la main, ou ce qu'il prend en Automatique ; la plus petite des siennes), sinon la
/// plus petite.
fn dictee_automatique(contexte: &Contexte, llm: &[String]) -> Vec<String> {
    let dictee_cartes = utilisables(Ligne::Dictation, contexte);
    if contexte.dictee.place == "auto" {
        let libre = contexte.dictee.libre.as_ref();
        let prise = libre.filter(|libre| dictee_cartes.iter().any(|carte| carte.id == **libre));
        return vec![prise.cloned().unwrap_or_else(|| PROCESSEUR.to_string())];
    }
    if contexte.dictee.place != "gpu" || dictee_cartes.is_empty() {
        return vec![PROCESSEUR.to_string()];
    }
    let avec_llm: Vec<&Carte> = dictee_cartes
        .iter()
        .copied()
        .filter(|carte| llm.contains(&carte.id))
        .collect();
    let parmi = if avec_llm.is_empty() { &dictee_cartes } else { &avec_llm };
    par_taille(parmi)
        .first()
        .map_or_else(|| vec![PROCESSEUR.to_string()], |petite| vec![petite.id.clone()])
}

/// Les cartes détectées, puis celles choisies sur une ligne qui ne sont plus là (nommées comme elles l'étaient).
fn avec_absentes(contexte: &Contexte, choix: &Choix) -> Vec<Carte> {
    let mut toutes = contexte.cartes.clone();
    for ligne in LIGNES {
        let id = choix.de(ligne);
        if special(id) || toutes.iter().any(|carte| carte.id == id) {
            continue;
        }
        let gardee = choix.cards.get(id);
        toutes.push(Carte {
            id: id.to_string(),
            name: gardee
                .and_then(|g| g.get("name"))
                .and_then(Value::as_str)
                .filter(|n| !n.is_empty())
                .unwrap_or("Carte graphique")
                .to_string(),
            memory: gardee
                .and_then(|g| g.get("memory"))
                .and_then(Value::as_f64)
                .unwrap_or(0.0),
            size: String::new(),
            compute_cap: None,
            absente: true,
        });
    }
    toutes
}

/// Le choix `valeur` de la ligne peut-il être pris ? (Le bloc de la page en dit la raison.)
fn choix_possible(ligne: Ligne, valeur: &str, contexte: &Contexte, cartes: &[Carte]) -> bool {
    if ligne == Ligne::Llm && contexte.llm.place != "local" {
        return false;
    }
    match valeur {
        AUTO => true,
        PROCESSEUR => !(ligne == Ligne::Generation && !utilisables(Ligne::Generation, contexte).is_empty()),
        TOUTES => match ligne {
            Ligne::Dictation => false,
            Ligne::Generation => false,
            Ligne::Llm => contexte.cartes.len() >= 2 && utilisables(ligne, contexte).len() >= 2,
        },
        id => cartes
            .iter()
            .find(|carte| carte.id == id)
            .is_some_and(|carte| utilisable(ligne, carte, contexte)),
    }
}

/// Ce qu'une ligne prend avec ces choix : son choix quand il peut être pris, sinon `auto`, ce qu'elle prend en
/// Automatique.
fn en_vigueur(ligne: Ligne, choix: &Choix, contexte: &Contexte, auto: Vec<String>, cartes: &[Carte]) -> Vec<String> {
    let valeur = choix.de(ligne);
    if valeur == AUTO || !choix_possible(ligne, valeur, contexte, cartes) {
        return auto;
    }
    match valeur {
        PROCESSEUR => vec![PROCESSEUR.to_string()],
        TOUTES => ids(&utilisables(ligne, contexte)),
        id => vec![id.to_string()],
    }
}

/// Où tourne chaque moteur maintenant (`placement`) : le choix de la ligne quand il peut être pris, sinon
/// Automatique. Une ligne en Automatique suit ce que les lignes d'avant prennent vraiment : le LLM se place par
/// rapport à la génération en vigueur (choisie à la main ou non), la dictée suit le LLM en vigueur ; la génération
/// passe d'abord. Toutes les lignes en Automatique : `automatique`. La génération ailleurs par défaut ne garde
/// aucune carte en Automatique, et une création faite ici quand même prend la plus grande qui peut générer.
pub fn placement(contexte: &Contexte, choix: &Choix) -> Placement {
    let cartes = avec_absentes(contexte, choix);
    let generation = en_vigueur(
        Ligne::Generation,
        choix,
        contexte,
        generation_automatique(contexte),
        &cartes,
    );
    let llm = en_vigueur(
        Ligne::Llm,
        choix,
        contexte,
        llm_automatique(contexte, &generation),
        &cartes,
    );
    let dictation = en_vigueur(
        Ligne::Dictation,
        choix,
        contexte,
        dictee_automatique(contexte, &llm),
        &cartes,
    );
    let mut resultat = Placement {
        generation,
        llm,
        dictation,
    };
    if resultat.generation.is_empty() {
        resultat.generation =
            vec![la_plus_grande(contexte).map_or_else(|| PROCESSEUR.to_string(), |carte| carte.id.clone())];
    }
    resultat
}

#[cfg(test)]
mod essais;
