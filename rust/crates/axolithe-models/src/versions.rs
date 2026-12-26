//! Les versions d'un modèle (lib/model-versions.mjs) : les fichiers de cet ordinateur qui en sont une, celle qui sert,
//! et le workflow tel qu'il est fait avec elle (la page « Modèles »).
//!
//! Une version est un fichier du modèle, reconnu par ce qu'il tient (`fichiers`) : celui avec lequel Axolithe livre le
//! workflow (« provided »), ceux trouvés dans le dossier des modèles. Rien n'est copié ni déplacé.
//!
//! La règle : Axolithe prend la version livrée. Une version que l'utilisateur choisit est gardée et prise ensuite ; son
//! fichier parti, la livrée revient. Le choix est gardé à côté des workflows, jamais écrit dans un : un workflow livré
//! reste celui livré. Un workflow que l'utilisateur a modifié est laissé comme il l'a écrit, son fichier compris.
//!
//! Certains modèles se calculent de deux façons (MiniMax H3 : distillé en 8 étapes, celui de MiniMax en 20). La
//! famille dit comment un fichier dit laquelle (`recipes`) et ce que chacune règle ; une recette peut venir en deux
//! fichiers (FL2VA, et Ref2VA pour les images de référence) : le second est son `companion`.
//!
//! Ce qui est gardé (`used`, `settings`, `offered`) l'est par l'appelant (une ligne `model-versions` de la base) :
//! lu à la création, réécrit après chaque changement.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant, UNIX_EPOCH};

use axolithe_core::json::vrai;
use axolithe_core::{Code, Probleme};
use regex::Regex;
use serde_json::{Map, Value, json};

use crate::conversion::{Piece, cible};
use crate::familles::Familles;
use crate::fichiers::{composant_des_versions, correspond, decrire, familles_de, octets_convertis, prise};
use crate::registre::{AEnregistrer, Registre};
use crate::workflows::catalogue::Versions as VersionsDuCatalogue;
use crate::workflows::regles::verifier;
use crate::workflows::travail::{DemandeFichier, EchecFichier, chemin_reel};
use crate::workflows::{Workflow, liste_de, objet_de};

mod officiel;

/// Les versions d'un workflow dont les réglages sont gardés, au plus (les plus anciennes partent).
const GARDEES: usize = 24;

fn verrou<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Deux chemins du même fichier (sous Windows, sans la casse).
fn meme(a: &Path, b: &Path) -> bool {
    crate::dossiers::meme_chemin(a, b)
}

fn nom_de(chemin: &Path) -> String {
    chemin
        .file_name()
        .map(|nom| nom.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// Le nom d'un fichier sans sa fin (`.safetensors`, `.gguf`).
fn tige(chemin: &str) -> String {
    let nom = chemin.rsplit(['/', '\\']).next().unwrap_or(chemin);
    let bas = nom.to_lowercase();
    for fin in [".safetensors", ".gguf"] {
        if bas.ends_with(fin) {
            return nom[..nom.len() - fin.len()].to_string();
        }
    }
    nom.to_string()
}

/// `new RegExp(motif, 'i').test(texte)`. La bibliothèque `regex` n'a pas de regard en avant : celui qui ouvre un motif
/// des familles (`^(?!…)reste`, une recette « sauf distillée ») se lit comme « pas `…` au début, puis `reste` ».
fn teste(motif: &str, texte: &str) -> bool {
    let simple = |motif: &str| Regex::new(&format!("(?i){motif}")).is_ok_and(|m| m.is_match(texte));
    let Some(reste) = motif.strip_prefix("^(?!") else {
        return simple(motif);
    };
    let mut profondeur = 1;
    let mut echappe = false;
    for (rang, c) in reste.char_indices() {
        match c {
            _ if echappe => echappe = false,
            '\\' => echappe = true,
            '(' => profondeur += 1,
            ')' => {
                profondeur -= 1;
                if profondeur == 0 {
                    let (interdit, apres) = (&reste[..rang], &reste[rang + 1..]);
                    return !simple(&format!("^(?:{interdit})")) && simple(&format!("^(?:{apres})"));
                }
            }
            _ => {}
        }
    }
    false
}

/// Le nom court d'une version (`versionName`) : celui que sa famille donne aux fichiers qu'elle connaît, sinon le nom
/// du fichier sans son modèle, son format ni sa fabrication ; le nom entier quand il ne reste rien.
pub fn nom_de_version(fichier: &str, manifeste: Option<&Value>) -> String {
    let sans_gguf = officiel::sans_marque_gguf(fichier);
    let modele = manifeste.and_then(|m| m.get("model"));
    for connu in liste_de(modele.and_then(|m| m.get("names"))) {
        if connu
            .get("match")
            .and_then(Value::as_str)
            .is_some_and(|m| teste(m, &sans_gguf))
        {
            return connu
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
        }
    }
    let famille = manifeste
        .and_then(|m| m.get("family"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    let nom_modele = modele
        .and_then(|m| m.get("name"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    let siens: Vec<String> = std::iter::once(famille)
        .chain(nom_modele.split(|c: char| c.is_whitespace() || c == '-'))
        .map(str::to_lowercase)
        .filter(|mot| !mot.is_empty())
        .collect();
    let fabrication = Regex::new(
        r"(?i)^(?:int8|fp8|fp16|fp32|bf16|w4a8|nvfp4|convrot|e4m3fn|e5m2|scaled|pruned|comfy|transformer|model|diffusion|safetensors|gguf|\d+b|\d+[-_]?steps?|q\d(?:[_-][0km])*)$",
    )
    .ok();
    let nom: Vec<&str> = sans_gguf
        .split(|c: char| c.is_whitespace() || c == '_' || c == '-')
        .filter(|mot| {
            !mot.is_empty()
                && !siens.contains(&mot.to_lowercase())
                && !fabrication.as_ref().is_some_and(|f| f.is_match(mot))
        })
        .collect();
    let nom = nom.join(" ");
    let mut lettres = nom.chars();
    match lettres.next() {
        Some(premiere) => premiere.to_uppercase().chain(lettres).collect(),
        None => sans_gguf,
    }
}

/// La recette d'un fichier (`recipeOf`) : la première de la famille dont il a les marques (et le nom, `named`).
fn recette<'a>(spec: &'a Value, decrit: &Value, chemin: &str) -> Option<&'a Value> {
    let nom = tige(chemin);
    liste_de(spec.get("recipes")).iter().find(|recette| {
        let marques = recette
            .get("fingerprint")
            .filter(|f| vrai(Some(f)))
            .is_none_or(|f| correspond(decrit.get("shapes"), Some(f)));
        let nomme = recette
            .get("named")
            .and_then(Value::as_str)
            .filter(|n| !n.is_empty())
            .is_none_or(|n| teste(n, &nom));
        marques && nomme
    })
}

/// Ce que le nom d'un fichier dit de ses réglages (`saidByName`) : ses étapes (« …_8step_… », « 4-steps »), pour une
/// famille dont une recette règle les étapes.
fn dit_par_le_nom(spec: &Value, chemin: &str) -> Map<String, Value> {
    let regle_les_etapes = liste_de(spec.get("recipes"))
        .iter()
        .any(|recette| objet_de(recette.get("parameters")).contains_key("steps"));
    let mut dit = Map::new();
    if !regle_les_etapes {
        return dit;
    }
    let nom = tige(chemin);
    let octets: Vec<char> = nom.chars().collect();
    let alnum = |c: char| c.is_ascii_alphanumeric();
    let mut rang = 0;
    while rang < octets.len() {
        let debut_ok = rang == 0 || !alnum(octets[rang - 1]);
        if octets[rang].is_ascii_digit() && debut_ok {
            let fin = (rang..octets.len())
                .find(|&i| !octets[i].is_ascii_digit())
                .unwrap_or(octets.len());
            if fin - rang <= 3 {
                let mut i = fin;
                if i < octets.len() && (octets[i].is_whitespace() || octets[i] == '_' || octets[i] == '-') {
                    i += 1;
                }
                let reste: String = octets[i..].iter().collect::<String>().to_lowercase();
                if let Some(apres) = reste.strip_prefix("step") {
                    let lettre = |s: &str| s.chars().next().is_some_and(|c| c.is_ascii_alphabetic());
                    let ok = !lettre(apres) || (apres.starts_with('s') && !lettre(&apres[1..]));
                    if ok {
                        let n: u32 = octets[rang..fin].iter().collect::<String>().parse().unwrap_or(0);
                        if (1..=200).contains(&n) {
                            dit.insert("steps".into(), json!(n));
                        }
                        return dit;
                    }
                }
            }
            rang = fin;
        } else {
            rang += 1;
        }
    }
    dit
}

/// Le second fichier de sa recette (`isCompanion`), par le titre qu'il se donne ou par son nom.
fn est_second(recette: Option<&Value>, decrit: &Value, chemin: &Path) -> bool {
    let Some(nomme) = recette
        .and_then(|r| r.get("companion"))
        .and_then(|c| c.get("named"))
        .and_then(Value::as_str)
        .filter(|n| !n.is_empty())
    else {
        return false;
    };
    let titre = decrit
        .get("metadata")
        .and_then(|m| m.get("modelspec.title"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    teste(nomme, titre) || teste(nomme, &nom_de(chemin))
}

/// Ce qu'un fichier est pour une famille.
#[derive(Debug, Clone, PartialEq)]
struct Fait {
    /// `{ format, how, reason?, recipe?, parameters?, bytes }`.
    dit: Map<String, Value>,
    recette: Option<String>,
    parametres: Option<Map<String, Value>>,
    second: bool,
    comment: String,
    /// À convertir : ce que sa conversion écrira.
    convertis: Option<u64>,
}

/// Le choix d'une version, tel qu'un workflow est fait avec (`withVersion`).
#[derive(Debug, Clone, Default)]
pub struct Choix {
    pub role: String,
    pub asset: String,
    pub file: String,
    pub parameters: Map<String, Value>,
    pub companions: Vec<String>,
    /// `(rôle, asset, fichier)` du second fichier de sa recette.
    pub companion: Option<(String, String, String)>,
}

/// Un workflow fait avec une version de son modèle (`withVersion`) : le fichier de la version, ce que sa recette règle
/// (un réglage fixé prend la valeur, un laissé à l'assistant la prend pour défaut, et chaque profil qui le nomme).
pub fn avec_version(workflow: &Value, choix: &Choix, familles: &Familles) -> Result<Workflow, Probleme> {
    let mut suivant = workflow.clone();
    let Some(objet) = suivant.as_object_mut() else {
        return verifier(&suivant, familles);
    };
    let mut composants = objet_de(objet.get("components")).clone();
    composants.insert(
        choix.role.clone(),
        json!({ "policy": "fixed", "asset": choix.asset, "file": choix.file }),
    );
    for autre in &choix.companions {
        composants.shift_remove(autre);
    }
    if let Some((role, asset, fichier)) = &choix.companion {
        composants.insert(
            role.clone(),
            json!({ "policy": "fixed", "asset": asset, "file": fichier }),
        );
    }
    objet.insert("components".into(), Value::Object(composants));
    for (cle, valeur) in &choix.parameters {
        if let Some(Value::Object(politique)) = objet.get_mut("parameters").and_then(|p| p.get_mut(cle)) {
            let ou = if politique.get("policy").and_then(Value::as_str) == Some("fixed") {
                "value"
            } else {
                "default"
            };
            politique.insert(ou.into(), valeur.clone());
        }
        if let Some(Value::Object(profils)) = objet.get_mut("profiles") {
            for profil in profils.values_mut() {
                if let Some(Value::Object(parametres)) = profil.get_mut("parameters")
                    && parametres.contains_key(cle)
                {
                    parametres.insert(cle.clone(), valeur.clone());
                }
            }
        }
    }
    verifier(&suivant, familles)
}

/// `workflow` avec les réglages gardés pour une version de son modèle (`withSettings`) : ceux de ses réglages qu'il a
/// encore. Le même quand rien n'est gardé, ou quand il ne peut pas être fait avec.
pub fn avec_reglages(workflow: &Workflow, garde: Option<&Value>, familles: &Familles) -> Workflow {
    let Some(parametres) = garde.and_then(|g| g.get("parameters")).filter(|p| vrai(Some(p))) else {
        return workflow.clone();
    };
    let mut suivant = workflow.objet().clone();
    if let Some(Value::Object(siens)) = suivant.get_mut("parameters") {
        for (cle, politique) in objet_de(Some(parametres)) {
            if siens.contains_key(cle) {
                siens.insert(cle.clone(), politique.clone());
            }
        }
    }
    if let Some(Value::Object(profils)) = suivant.get_mut("profiles") {
        for (nom, valeurs) in objet_de(garde.and_then(|g| g.get("profiles"))) {
            if let Some(Value::Object(siens)) = profils.get_mut(nom).and_then(|p| p.get_mut("parameters")) {
                for (cle, valeur) in objet_de(Some(valeurs)) {
                    if siens.contains_key(cle) {
                        siens.insert(cle.clone(), valeur.clone());
                    }
                }
            }
        }
    }
    verifier(&Value::Object(suivant), familles).unwrap_or_else(|_| workflow.clone())
}

/// Le modèle d'un workflow : sa famille, le rôle et la spec du composant dont ses versions sont des fichiers.
struct Modele<'a> {
    manifeste: &'a Value,
    famille: String,
    role: String,
    spec: &'a Value,
}

/// Ce qui écrit ce qui est gardé (une ligne de la base).
pub type Ecrivain = Box<dyn Fn(&Value) -> Result<(), Probleme> + Send + Sync>;

/// Ce qui a été trouvé pour le fichier qu'un workflow nomme (`fitted`) : quand, le fichier lu sous son nom, et ce
/// qui en tient lieu.
type Lecture = (Instant, Option<PathBuf>, Option<Choix>);

/// Les versions des modèles de cet ordinateur.
pub struct VersionsDesModeles {
    familles: Arc<Familles>,
    registre: Arc<Registre>,
    etat: Mutex<Map<String, Value>>,
    ecrire: Ecrivain,
    faits: Mutex<HashMap<String, Option<Fait>>>,
    lectures: Mutex<HashMap<String, Lecture>>,
}

fn objet_propre(valeur: Option<&Value>) -> Map<String, Value> {
    valeur.and_then(Value::as_object).cloned().unwrap_or_default()
}

/// Ce qui est gardé, nettoyé comme l'ancien code le lisait (`#state`).
fn lire_etat(garde: Option<&Value>) -> Map<String, Value> {
    let garde = garde.cloned().unwrap_or_default();
    let mut used = Map::new();
    for (famille, choisi) in objet_propre(garde.get("used")) {
        if choisi.get("path").is_some_and(Value::is_string) && choisi.get("asset").is_some_and(Value::is_string) {
            used.insert(famille, choisi);
        }
    }
    let mut added = Map::new();
    for (famille, chemins) in objet_propre(garde.get("added")) {
        if let Value::Array(chemins) = chemins {
            let gardes: Vec<Value> = chemins
                .into_iter()
                .filter(|c| c.as_str().is_some_and(|c| !c.is_empty()))
                .collect();
            added.insert(famille, Value::Array(gardes));
        }
    }
    let mut settings = Map::new();
    for (id, fichiers) in objet_propre(garde.get("settings")) {
        let gardes: Map<String, Value> = objet_propre(Some(&fichiers))
            .into_iter()
            .filter(|(_, tenu)| !objet_propre(tenu.get("parameters")).is_empty())
            .collect();
        if !gardes.is_empty() {
            settings.insert(id, Value::Object(gardes));
        }
    }
    let mut offered = Map::new();
    for (id, fichiers) in objet_propre(garde.get("offered")) {
        let dits: Map<String, Value> = objet_propre(Some(&fichiers))
            .into_iter()
            .filter(|(_, v)| v.is_boolean())
            .collect();
        if !dits.is_empty() {
            offered.insert(id, Value::Object(dits));
        }
    }
    let mut etat = Map::new();
    etat.insert("used".into(), Value::Object(used));
    etat.insert("added".into(), Value::Object(added));
    etat.insert("settings".into(), Value::Object(settings));
    etat.insert("offered".into(), Value::Object(offered));
    etat
}

impl VersionsDesModeles {
    pub fn new(familles: Arc<Familles>, registre: Arc<Registre>, garde: Option<&Value>, ecrire: Ecrivain) -> Self {
        VersionsDesModeles {
            familles,
            registre,
            etat: Mutex::new(lire_etat(garde)),
            ecrire,
            faits: Mutex::new(HashMap::new()),
            lectures: Mutex::new(HashMap::new()),
        }
    }

    fn etat(&self) -> Map<String, Value> {
        verrou(&self.etat).clone()
    }

    /// Change ce qui est gardé, puis l'écrit (`#change`) ; `changer` rend faux pour ne rien écrire.
    fn changer(&self, changer: impl FnOnce(&mut Map<String, Value>) -> Result<bool, Probleme>) -> Result<(), Probleme> {
        let mut etat = verrou(&self.etat);
        let mut suivant = etat.clone();
        if !changer(&mut suivant)? {
            return Ok(());
        }
        let mut ecrit = Map::new();
        ecrit.insert("schemaVersion".into(), json!(1));
        for cle in ["used", "added"] {
            ecrit.insert(cle.into(), suivant.get(cle).cloned().unwrap_or_else(|| json!({})));
        }
        for cle in ["settings", "offered"] {
            if let Some(valeur) = suivant.get(cle).filter(|v| !objet_de(Some(v)).is_empty()) {
                ecrit.insert(cle.into(), valeur.clone());
            }
        }
        (self.ecrire)(&Value::Object(ecrit))?;
        *etat = suivant;
        Ok(())
    }

    fn modele(&self, pipeline: &str) -> Option<Modele<'_>> {
        let manifeste = self.familles.manifestes.get(pipeline)?;
        let (role, spec) = composant_des_versions(manifeste)?;
        Some(Modele {
            manifeste,
            famille: pipeline.to_string(),
            role: role.to_string(),
            spec,
        })
    }

    /// Ce que le fichier à `chemin` est pour une famille (`#fact`) : rien s'il n'est pas là ou n'en est pas une version.
    fn fait(&self, chemin: &Path, modele: &Modele<'_>) -> Option<Fait> {
        let infos = fs::metadata(chemin).ok().filter(fs::Metadata::is_file)?;
        let date = infos
            .modified()
            .ok()
            .and_then(|d| d.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_nanos());
        let cle = format!(
            "{}|{}|{date}|{}",
            chemin.to_string_lossy().to_lowercase(),
            infos.len(),
            modele.famille
        );
        if let Some(connu) = verrou(&self.faits).get(&cle) {
            return connu.clone();
        }
        let fait = decrire(chemin, true).ok().and_then(|decrit| {
            let une: Map<String, Value> = [(modele.famille.clone(), modele.manifeste.clone())]
                .into_iter()
                .collect();
            if familles_de(&decrit, &une).is_empty() {
                return None;
            }
            let chemin_texte = chemin.to_string_lossy();
            let recette = recette(modele.spec, &decrit, &chemin_texte);
            let pris = prise(modele.spec, &decrit);
            let mut dit = Map::new();
            dit.insert("format".into(), decrit.get("format").cloned().unwrap_or(Value::Null));
            let comment = pris.get("how").and_then(Value::as_str).unwrap_or_default().to_string();
            dit.insert("how".into(), json!(comment));
            if let Some(raison) = pris.get("reason").filter(|r| vrai(Some(r))) {
                dit.insert("reason".into(), raison.clone());
            }
            let mut parametres = None;
            if let Some(recette) = recette {
                dit.insert("recipe".into(), recette.get("id").cloned().unwrap_or(Value::Null));
                let mut siens = objet_de(recette.get("parameters")).clone();
                siens.extend(dit_par_le_nom(modele.spec, &chemin_texte));
                dit.insert("parameters".into(), Value::Object(siens.clone()));
                parametres = Some(siens);
            }
            dit.insert("bytes".into(), json!(infos.len()));
            Some(Fait {
                recette: recette
                    .and_then(|r| r.get("id"))
                    .and_then(Value::as_str)
                    .map(str::to_string),
                parametres,
                second: est_second(recette, &decrit, chemin),
                convertis: (comment == "convert").then(|| octets_convertis(chemin)).flatten(),
                comment,
                dit,
            })
        });
        let mut faits = verrou(&self.faits);
        if faits.len() >= 2000 {
            faits.clear();
        }
        faits.insert(cle, fait.clone());
        fait
    }

    /// Les fichiers à regarder pour une famille (`#files`) : ceux de ses dossiers (un niveau plus bas aussi), puis ceux
    /// ajoutés.
    fn fichiers(&self, modele: &Modele<'_>, etat: &Map<String, Value>) -> Vec<(PathBuf, &'static str)> {
        let modele_ou_gguf = |chemin: &Path| {
            chemin.extension().is_some_and(|e| {
                let e = e.to_string_lossy().to_lowercase();
                e == "safetensors" || e == "gguf"
            })
        };
        let mut trouves: Vec<PathBuf> = Vec::new();
        for dossier in self.registre.dossiers(&modele.famille, &modele.role) {
            let Ok(entrees) = fs::read_dir(&dossier) else {
                continue;
            };
            let mut sous = Vec::new();
            for entree in entrees.filter_map(Result::ok) {
                let chemin = entree.path();
                if entree.file_type().is_ok_and(|g| g.is_dir()) {
                    sous.push(chemin);
                } else if modele_ou_gguf(&chemin) {
                    trouves.push(chemin);
                }
            }
            for ici in sous {
                let Ok(entrees) = fs::read_dir(&ici) else {
                    continue;
                };
                trouves.extend(
                    entrees
                        .filter_map(Result::ok)
                        .filter(|e| !e.file_type().is_ok_and(|g| g.is_dir()))
                        .map(|e| e.path())
                        .filter(|c| modele_ou_gguf(c)),
                );
            }
        }
        let mut ici: Vec<PathBuf> = Vec::new();
        for chemin in trouves {
            if !ici.iter().any(|autre| meme(autre, &chemin)) {
                ici.push(chemin);
            }
        }
        let ajoutes: Vec<PathBuf> = liste_de(etat.get("added").and_then(|a| a.get(&modele.famille)))
            .iter()
            .filter_map(Value::as_str)
            .map(PathBuf::from)
            .filter(|c| !ici.iter().any(|autre| meme(autre, c)))
            .collect();
        ici.into_iter()
            .map(|c| (c, "found"))
            .chain(ajoutes.into_iter().map(|c| (c, "added")))
            .collect()
    }

    fn resolu(&self, asset: &str, role: &str, famille: &str, fichier: Option<&str>) -> Option<PathBuf> {
        let demande = DemandeFichier {
            sorte: role,
            famille,
            fichier,
            encodeur: None,
        };
        self.registre.resoudre(asset, demande).ok().map(|f| f.path)
    }

    /// Les versions du modèle de `livre`, un workflow tel qu'Axolithe le livre (`list`) ; rien pour un modèle dont le
    /// fichier n'est pas à choisir. `effectif` : ce workflow tel que le catalogue le liste.
    pub fn liste(&self, livre: &Workflow, effectif: Option<&Workflow>) -> Option<Value> {
        let modele = self.modele(livre.pipeline())?;
        let etat = self.etat();
        let fourni = livre
            .composant(&modele.role)
            .and_then(|c| c.get("file"))
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let mut versions: Vec<Map<String, Value>> = Vec::new();
        let mut seconds: HashMap<String, Vec<(PathBuf, Fait)>> = HashMap::new();
        for (chemin, source) in self.fichiers(&modele, &etat) {
            let Some(fait) = self.fait(&chemin, &modele) else {
                continue;
            };
            if fait.second {
                if let Some(recette) = fait.recette.clone() {
                    seconds.entry(recette).or_default().push((chemin, fait));
                }
                continue;
            }
            let mut version = Map::new();
            version.insert("path".into(), json!(chemin.to_string_lossy()));
            version.insert("file".into(), json!(nom_de(&chemin)));
            version.insert(
                "name".into(),
                json!(nom_de_version(&chemin.to_string_lossy(), Some(modele.manifeste))),
            );
            version.extend(fait.dit.clone());
            if let Some(octets) = fait.convertis {
                version.insert("convertBytes".into(), json!(octets));
                let faite = cible(&chemin);
                if faite.exists() {
                    version.insert("converted".into(), json!(faite.to_string_lossy()));
                }
            }
            let source = if nom_de(&chemin).to_lowercase() == fourni.to_lowercase() {
                "provided"
            } else {
                source
            };
            version.insert("source".into(), json!(source));
            versions.push(version);
        }
        for version in &mut versions {
            let recette = version.get("recipe").and_then(Value::as_str).map(str::to_string);
            let second = recette.as_ref().and_then(|r| {
                liste_de(modele.spec.get("recipes"))
                    .iter()
                    .find(|x| x.get("id").and_then(Value::as_str) == Some(r))
                    .and_then(|x| x.get("companion"))
            });
            // Le second fichier de même sorte que le premier d'abord : lu tel quel ou à convertir, puis le même format.
            let proche = |fait: &Fait| {
                (
                    version.get("how").and_then(Value::as_str) == Some(fait.comment.as_str()),
                    version.get("format") == fait.dit.get("format"),
                )
            };
            let trouve = recette
                .and_then(|r| seconds.get(&r))
                .and_then(|siens| siens.iter().max_by_key(|(_, fait)| proche(fait)));
            if let (Some(second), Some((chemin, fait))) = (second, trouve) {
                let a_convertir = version.get("convertBytes").and_then(Value::as_u64);
                if let (Some(premier), Some(octets)) = (a_convertir, fait.convertis)
                    && !cible(chemin).exists()
                {
                    version.insert("convertBytes".into(), json!(premier.saturating_add(octets)));
                }
                version.insert(
                    "companion".into(),
                    json!({ "role": second.get("role"), "path": chemin.to_string_lossy(), "file": nom_de(chemin) }),
                );
            }
            // Un GGUF pas encore converti d'un modèle qu'Axolithe livre en INT8 : l'officiel, à proposer d'abord.
            if version.get("how").and_then(Value::as_str) == Some("convert") && !version.contains_key("converted") {
                let texte = |v: Option<&Value>| v.and_then(Value::as_str).unwrap_or_default().to_string();
                let (fichier, format) = (texte(version.get("file")), texte(version.get("format")));
                let second = trouve
                    .filter(|_| version.contains_key("companion"))
                    .map(|(chemin, fait)| (nom_de(chemin), texte(fait.dit.get("format"))));
                let officiel = officiel::officiel(
                    modele.spec,
                    version.get("recipe").and_then(Value::as_str),
                    &officiel::Gguf {
                        fichier: &fichier,
                        format: &format,
                    },
                    second
                        .as_ref()
                        .map(|(fichier, format)| officiel::Gguf { fichier, format })
                        .as_ref(),
                );
                if let Some(officiel) = officiel {
                    version.insert("official".into(), json!(officiel));
                }
            }
        }
        let fait = match effectif {
            Some(effectif) => effectif.clone(),
            None => self.applique(livre),
        };
        let utilise = fait.composant(&modele.role).and_then(|c| {
            let asset = c.get("asset").and_then(Value::as_str).filter(|a| !a.is_empty())?;
            self.resolu(
                asset,
                &modele.role,
                &modele.famille,
                c.get("file").and_then(Value::as_str),
            )
        });
        let rang = |v: &Map<String, Value>| {
            if v.get("used") == Some(&Value::Bool(true)) {
                0
            } else if v.get("source").and_then(Value::as_str) == Some("provided") {
                1
            } else {
                2
            }
        };
        // Le registre rend le vrai chemin du fichier utilisé, que le dossier des modèles soit ou non atteint par un lien.
        let utilisee = |chemin: &Path| {
            utilise.as_ref().is_some_and(|utilise| {
                meme(chemin, utilise) || chemin_reel(chemin).is_ok_and(|reel| meme(&reel, utilise))
            })
        };
        for version in &mut versions {
            let chemin = PathBuf::from(version.get("path").and_then(Value::as_str).unwrap_or_default());
            version.insert("used".into(), json!(utilisee(&chemin)));
        }
        versions.sort_by(|a, b| {
            rang(a).cmp(&rang(b)).then_with(|| {
                let f =
                    |v: &Map<String, Value>| v.get("file").and_then(Value::as_str).unwrap_or_default().to_lowercase();
                f(a).cmp(&f(b))
            })
        });
        Some(json!({
            "family": modele.famille,
            "role": modele.role,
            "provided": fourni,
            "used": utilise.map(|u| u.to_string_lossy().into_owned()),
            "versions": versions,
        }))
    }

    /// La version à `chemin` parmi celles de `livre`, quand elle peut servir (`#pick`).
    fn choisir(&self, livre: &Workflow, chemin: &Path) -> Result<(Value, Map<String, Value>), Probleme> {
        let Some(liste) = self.liste(livre, None) else {
            return Err(Probleme::new(Code::VersionAucune).avec("nom", livre.nom()));
        };
        let version = liste_de(liste.get("versions"))
            .iter()
            .find(|v| {
                meme(
                    Path::new(v.get("path").and_then(Value::as_str).unwrap_or_default()),
                    chemin,
                )
            })
            .and_then(Value::as_object)
            .cloned()
            .ok_or_else(|| Probleme::new(Code::VersionAbsente))?;
        let fichier = version
            .get("file")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        match version.get("how").and_then(Value::as_str) {
            Some("direct") => Ok((liste, version)),
            Some("convert") => Err(Probleme::new(Code::VersionGguf).avec("fichier", fichier)),
            Some(_) | None => Err(Probleme::new(Code::VersionIllisible)
                .avec("fichier", fichier)
                .avec("nom", livre.nom())
                .avec(
                    "raison",
                    version.get("reason").and_then(Value::as_str).unwrap_or("undefined"),
                )),
        }
    }

    /// Ce qu'il faut convertir pour que la version à `chemin` serve : son fichier, et le second de sa recette.
    pub fn a_convertir(&self, livre: &Workflow, chemin: &Path) -> Result<Vec<Piece>, Probleme> {
        let (Some(modele), Some(liste)) = (self.modele(livre.pipeline()), self.liste(livre, None)) else {
            return Err(Probleme::new(Code::VersionAucune).avec("nom", livre.nom()));
        };
        let texte = |valeur: Option<&Value>| valeur.and_then(Value::as_str).map(PathBuf::from);
        let version = liste_de(liste.get("versions"))
            .iter()
            .find(|v| texte(v.get("path")).is_some_and(|sien| meme(&sien, chemin)))
            .ok_or_else(|| Probleme::new(Code::VersionAbsente))?;
        if version.get("how").and_then(Value::as_str) == Some("refused") {
            return self.choisir(livre, chemin).map(|_| Vec::new());
        }
        let piece = |de: PathBuf| {
            let octets = self.fait(&de, &modele)?.convertis?;
            Some(Piece {
                vers: cible(&de),
                de,
                octets,
            })
        };
        let premiere = texte(version.get("path")).and_then(piece);
        // Le second déjà converti sert tel quel ; le premier déjà converti se dit à qui le redemande.
        let second = texte(version.get("companion").and_then(|c| c.get("path")))
            .and_then(piece)
            .filter(|piece| !piece.vers.exists());
        Ok(premiere.into_iter().chain(second).collect())
    }

    fn enregistrer(&self, chemin: &str, sorte: &str, famille: &str) -> Result<String, Probleme> {
        self.registre
            .enregistrer(&AEnregistrer {
                id: None,
                name: None,
                path: chemin.to_string(),
                kind: sorte.to_string(),
                family: famille.to_string(),
            })
            .map(|f| f.id)
            .map_err(EchecFichier::en_probleme)
    }

    fn seconds_roles(&self, modele: &Modele<'_>) -> Vec<String> {
        liste_de(modele.spec.get("recipes"))
            .iter()
            .filter_map(|r| r.get("companion").and_then(|c| c.get("role")).and_then(Value::as_str))
            .map(str::to_string)
            .collect()
    }

    /// Garde la version à `chemin` comme celle du modèle de `livre` (`use`) ; la livrée est la règle, gardée en oubliant
    /// toute autre. Rend la liste des versions.
    pub fn utiliser(&self, livre: &Workflow, chemin: &Path) -> Result<Option<Value>, Probleme> {
        let (liste, version) = self.choisir(livre, chemin)?;
        let famille = liste
            .get("family")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let role = liste
            .get("role")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let fourni = version.get("source").and_then(Value::as_str) == Some("provided");
        let mut choisi = None;
        if !fourni {
            let second = match version.get("companion") {
                Some(c) => {
                    let sorte = c.get("role").and_then(Value::as_str).unwrap_or_default();
                    let chemin = c.get("path").and_then(Value::as_str).unwrap_or_default();
                    Some((
                        sorte.to_string(),
                        self.enregistrer(chemin, sorte, &famille)?,
                        chemin.to_string(),
                    ))
                }
                None => None,
            };
            let chemin_version = version.get("path").and_then(Value::as_str).unwrap_or_default();
            let mut garde = Map::new();
            garde.insert("path".into(), json!(chemin_version));
            garde.insert(
                "asset".into(),
                json!(self.enregistrer(chemin_version, &role, &famille)?),
            );
            if let Some(parametres) = version.get("parameters") {
                garde.insert("parameters".into(), parametres.clone());
            }
            if let Some((sorte, asset, chemin)) = second {
                garde.insert(
                    "companion".into(),
                    json!({ "role": sorte, "asset": asset, "path": chemin }),
                );
            }
            choisi = Some(Value::Object(garde));
        }
        self.changer(|etat| {
            if let Some(Value::Object(utilises)) = etat.get_mut("used") {
                match choisi {
                    Some(garde) => {
                        utilises.insert(famille.clone(), garde);
                    }
                    None => {
                        utilises.shift_remove(&famille);
                    }
                }
            }
            Ok(true)
        })?;
        Ok(self.liste(livre, None))
    }

    /// La version à `chemin` comme ce dont un workflow est fait (`made`), ses fichiers enregistrés : pour un workflow que
    /// l'utilisateur a modifié, qui est celui écrit. Rien n'est gardé ici.
    pub fn faite(&self, livre: &Workflow, chemin: &Path) -> Result<Choix, Probleme> {
        let (liste, version) = self.choisir(livre, chemin)?;
        let famille = liste
            .get("family")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let role = liste
            .get("role")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let second = match version.get("companion") {
            Some(c) => {
                let sorte = c.get("role").and_then(Value::as_str).unwrap_or_default().to_string();
                let chemin = c.get("path").and_then(Value::as_str).unwrap_or_default();
                let fichier = c.get("file").and_then(Value::as_str).unwrap_or_default().to_string();
                Some((sorte.clone(), self.enregistrer(chemin, &sorte, &famille)?, fichier))
            }
            None => None,
        };
        let chemin_version = version.get("path").and_then(Value::as_str).unwrap_or_default();
        let modele = self.modele(livre.pipeline());
        Ok(Choix {
            asset: self.enregistrer(chemin_version, &role, &famille)?,
            role,
            file: version
                .get("file")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string(),
            parameters: objet_de(version.get("parameters")).clone(),
            companions: modele.map(|m| self.seconds_roles(&m)).unwrap_or_default(),
            companion: second,
        })
    }

    /// Le second fichier d'une recette parmi les fichiers du modèle (`#beside`).
    fn a_cote(&self, modele: &Modele<'_>, recette: &str) -> Option<PathBuf> {
        let etat = self.etat();
        let mut seconds: Vec<(PathBuf, Fait)> = self
            .fichiers(modele, &etat)
            .into_iter()
            .filter_map(|(chemin, _)| self.fait(&chemin, modele).map(|fait| (chemin, fait)))
            .filter(|(_, fait)| fait.second && fait.recette.as_deref() == Some(recette))
            .collect();
        // Un fichier que le moteur lit, avant un GGUF à convertir.
        seconds.sort_by_key(|(_, fait)| fait.comment != "direct");
        seconds.into_iter().next().map(|(chemin, _)| chemin)
    }

    /// Un workflow tel qu'il est fait avec le fichier qu'il lit vraiment, quand ce n'est pas celui qu'il nomme
    /// (`fitted`) : un autre fichier du modèle tient lieu de celui parti, avec ses réglages à lui et son second fichier.
    /// `sien` : la copie de l'utilisateur, avec les réglages qu'il a donnés à ce fichier.
    pub fn ajuste(&self, workflow: &Workflow, sien: bool) -> Workflow {
        let Some(modele) = self.modele(workflow.pipeline()) else {
            return workflow.clone();
        };
        let Some(composant) = workflow.composant(&modele.role) else {
            return workflow.clone();
        };
        let (Some(asset), Some(fichier)) = (
            composant.get("asset").and_then(Value::as_str).filter(|a| !a.is_empty()),
            composant.get("file").and_then(Value::as_str).filter(|f| !f.is_empty()),
        ) else {
            return workflow.clone();
        };
        let fait_avec = |choix: Option<Choix>| -> Workflow {
            let Some(choix) = choix else {
                return workflow.clone();
            };
            match avec_version(&workflow.clone().en_valeur(), &choix, &self.familles) {
                Ok(suivant) if sien => avec_reglages(
                    &suivant,
                    self.garde_de(workflow.id(), &choix.file).as_ref(),
                    &self.familles,
                ),
                Ok(suivant) => suivant,
                Err(_) => workflow.clone(),
            }
        };
        // À chaque liste des workflows (le Studio qui s'ouvre) : ce qui a été trouvé est tenu une seconde, puis le
        // fichier trouvé sous son nom coûte un regard sur le disque.
        let cle = format!("{asset}|{}", fichier.to_lowercase());
        let avant = verrou(&self.lectures).get(&cle).cloned();
        if let Some((quand, chemin, choix)) = &avant {
            if quand.elapsed() < Duration::from_secs(1) {
                return fait_avec(choix.clone());
            }
            if chemin
                .as_ref()
                .is_some_and(|c| fs::metadata(c).is_ok_and(|i| i.is_file()))
            {
                verrou(&self.lectures).insert(cle, (Instant::now(), chemin.clone(), None));
                return workflow.clone();
            }
        }
        let tenir = |chemin: Option<PathBuf>, choix: Option<Choix>| {
            let mut lectures = verrou(&self.lectures);
            if lectures.len() >= 500 {
                lectures.clear();
            }
            lectures.insert(cle.clone(), (Instant::now(), chemin, choix.clone()));
            fait_avec(choix)
        };
        let Some(lu) = self.resolu(asset, &modele.role, &modele.famille, Some(fichier)) else {
            return tenir(None, None);
        };
        if nom_de(&lu).to_lowercase() == fichier.to_lowercase() {
            return tenir(Some(lu), None);
        }
        let Some(fait) = self.fait(&lu, &modele).filter(|f| f.recette.is_some() && !f.second) else {
            return tenir(None, None);
        };
        let recette = fait.recette.clone().unwrap_or_default();
        let second = liste_de(modele.spec.get("recipes"))
            .iter()
            .find(|r| r.get("id").and_then(Value::as_str) == Some(recette.as_str()))
            .and_then(|r| r.get("companion"))
            .and_then(|c| c.get("role"))
            .and_then(Value::as_str)
            .map(str::to_string);
        let compagnon = match (&second, second.as_ref().and_then(|_| self.a_cote(&modele, &recette))) {
            (Some(sorte), Some(a_cote)) => match self.enregistrer(&a_cote.to_string_lossy(), sorte, &modele.famille) {
                Ok(asset) => Some((sorte.clone(), asset, nom_de(&a_cote))),
                Err(_) => return workflow.clone(),
            },
            (Some(_) | None, _) => None,
        };
        tenir(
            None,
            Some(Choix {
                role: modele.role.clone(),
                asset: asset.to_string(),
                file: nom_de(&lu),
                parameters: fait.parametres.unwrap_or_default(),
                companions: self.seconds_roles(&modele),
                companion: compagnon,
            }),
        )
    }

    /// Les réglages gardés pour la version `fichier` d'un workflow (`keptOf`).
    pub fn garde_de(&self, id: &str, fichier: &str) -> Option<Value> {
        self.etat()
            .get("settings")
            .and_then(|s| s.get(id))
            .and_then(|f| f.get(fichier.to_lowercase()))
            .cloned()
    }

    fn garder_par_version(&self, cle: &str, id: &str, fichier: &str, valeur: Value) -> Result<(), Probleme> {
        if id.is_empty() || fichier.is_empty() {
            return Ok(());
        }
        self.changer(|etat| {
            let tous = etat.entry(cle.to_string()).or_insert_with(|| json!({}));
            let Some(tous) = tous.as_object_mut() else {
                return Ok(false);
            };
            let mut siens = objet_de(tous.get(id)).clone();
            siens.shift_remove(&fichier.to_lowercase());
            siens.insert(fichier.to_lowercase(), valeur);
            // (Écrits en dernier : les plus anciens sont les premiers.)
            let trop = siens.len().saturating_sub(GARDEES);
            let gardes: Map<String, Value> = siens.into_iter().skip(trop).collect();
            tous.insert(id.to_string(), Value::Object(gardes));
            Ok(true)
        })
    }

    /// Chaque version d'un modèle a ses réglages (`keep`) : ceux que l'utilisateur a donnés à la version `fichier` du
    /// workflow qu'il a modifié sont gardés quand il en change, et reviennent avec elle.
    pub fn garder(&self, id: &str, fichier: &str, workflow: &Value) -> Result<(), Probleme> {
        let profils: Map<String, Value> = objet_de(workflow.get("profiles"))
            .iter()
            .filter_map(|(nom, profil)| profil.get("parameters").map(|p| (nom.clone(), p.clone())))
            .collect();
        let valeur = json!({
            "parameters": workflow.get("parameters").cloned().unwrap_or_else(|| json!({})),
            "profiles": profils,
        });
        self.garder_par_version("settings", id, fichier, valeur)
    }

    /// « Proposé à Axolithe » de chaque version (`offer`).
    pub fn proposer(&self, id: &str, fichier: &str, propose: bool) -> Result<(), Probleme> {
        self.garder_par_version("offered", id, fichier, json!(propose))
    }

    /// Ce qui a été dit des versions d'un workflow (`offeredOf`) : `{ fichier en minuscules: proposé }`.
    pub fn proposees(&self, id: &str) -> Map<String, Value> {
        objet_de(self.etat().get("offered").and_then(|o| o.get(id))).clone()
    }

    /// Oublie ce qui est gardé pour les versions d'un workflow (`forget`) : repris tel que livré.
    pub fn oublier(&self, id: &str) -> Result<(), Probleme> {
        self.changer(|etat| {
            let mut change = false;
            for cle in ["settings", "offered"] {
                if let Some(Value::Object(tous)) = etat.get_mut(cle) {
                    change |= tous.shift_remove(id).is_some();
                }
            }
            Ok(change)
        })
    }

    /// `livre` tel qu'il est fait avec la version que l'utilisateur garde (`applied`) ; sans version gardée, ou son
    /// fichier parti, tel qu'il est fait avec le fichier qu'il lit vraiment (`ajuste`).
    pub fn applique(&self, livre: &Workflow) -> Workflow {
        let Some(modele) = self.modele(livre.pipeline()) else {
            return livre.clone();
        };
        let choisi = self.etat().get("used").and_then(|u| u.get(&modele.famille)).cloned();
        let la = |chemin: Option<&str>| chemin.is_some_and(|c| fs::metadata(c).is_ok_and(|i| i.is_file()));
        let Some(choisi) = choisi.filter(|c| la(c.get("path").and_then(Value::as_str))) else {
            return self.ajuste(livre, false);
        };
        let second = choisi
            .get("companion")
            .filter(|c| la(c.get("path").and_then(Value::as_str)))
            .map(|c| {
                (
                    c.get("role").and_then(Value::as_str).unwrap_or_default().to_string(),
                    c.get("asset").and_then(Value::as_str).unwrap_or_default().to_string(),
                    nom_de(Path::new(c.get("path").and_then(Value::as_str).unwrap_or_default())),
                )
            });
        let choix = Choix {
            role: modele.role.clone(),
            asset: choisi
                .get("asset")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string(),
            file: nom_de(Path::new(
                choisi.get("path").and_then(Value::as_str).unwrap_or_default(),
            )),
            parameters: objet_de(choisi.get("parameters")).clone(),
            companions: self.seconds_roles(&modele),
            companion: second,
        };
        avec_version(&livre.clone().en_valeur(), &choix, &self.familles).unwrap_or_else(|_| livre.clone())
    }
}

impl VersionsDuCatalogue for VersionsDesModeles {
    fn ajuste(&self, workflow: Workflow, sien: bool) -> Result<Workflow, Probleme> {
        Ok(VersionsDesModeles::ajuste(self, &workflow, sien))
    }

    fn applique(&self, workflow: Workflow) -> Result<Workflow, Probleme> {
        Ok(VersionsDesModeles::applique(self, &workflow))
    }
}

#[cfg(test)]
mod essais;

/// Deux noms du même fichier, sans la casse.
fn meme_fichier(a: &str, b: &str) -> bool {
    a.to_lowercase() == b.to_lowercase()
}

/// Les versions d'un modèle qu'Axolithe sait télécharger et qui manquent ici (`absentVersions`) : celle avec laquelle il
/// le livre, et celles que sa famille nomme (`model.downloads`). Chacune avec son nom et ce qui la télécharge : le
/// workflow lui-même quand c'est le fichier qu'il lit et que rien n'en tient lieu, sinon cette version seule.
pub fn versions_absentes(workflow: &Value, liste: &Value, manifeste: Option<&Value>) -> Vec<Value> {
    let role = liste.get("role").and_then(Value::as_str).unwrap_or_default();
    let voulu = workflow
        .get("components")
        .and_then(|c| c.get(role))
        .and_then(|c| c.get("file"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    let id = workflow.get("id").and_then(Value::as_str).unwrap_or_default();
    let utilise = liste.get("used").is_some_and(|u| vrai(Some(u)));
    let mut fichiers: Vec<&str> = Vec::new();
    let telechargeables = manifeste.and_then(|m| m.get("model")).and_then(|m| m.get("downloads"));
    for fichier in std::iter::once(liste.get("provided"))
        .chain(liste_de(telechargeables).iter().map(Some))
        .filter_map(|f| f.and_then(Value::as_str))
        .filter(|f| !f.is_empty())
    {
        if !fichiers.contains(&fichier) {
            fichiers.push(fichier);
        }
    }
    fichiers
        .into_iter()
        .filter(|fichier| {
            !liste_de(liste.get("versions"))
                .iter()
                .any(|v| meme_fichier(v.get("file").and_then(Value::as_str).unwrap_or_default(), fichier))
        })
        .map(|fichier| {
            let telecharge = if meme_fichier(fichier, voulu) && !utilise {
                id.to_string()
            } else {
                let empreinte = crate::workflows::regles::sha256(&fichier.to_lowercase());
                format!("{id}_v{}", &empreinte[..16])
            };
            json!({ "file": fichier, "name": nom_de_version(fichier, manifeste), "download": telecharge })
        })
        .collect()
}

impl VersionsDesModeles {
    /// Les lignes de la page « Modèles », dans son ordre (Image, Vidéo, Son, Objet, Retouches) (`models`) : un modèle
    /// par ligne, avec les workflows qu'Axolithe livre pour lui, chacun avec ses versions quand son fichier est à
    /// choisir, et celles qu'Axolithe sait télécharger qui manquent.
    pub fn lignes(&self, workflows: &[Value], livre: &dyn Fn(&str) -> Option<Workflow>) -> Vec<Value> {
        let mut lignes: Vec<(String, Map<String, Value>)> = Vec::new();
        for listee in workflows {
            if listee.get("builtin") != Some(&Value::Bool(true)) {
                continue;
            }
            let pipeline = listee.get("pipeline").and_then(Value::as_str).unwrap_or_default();
            let manifeste = self.familles.manifestes.get(pipeline);
            let Some(modele) = manifeste.and_then(|m| m.get("model")).filter(|m| m.is_object()) else {
                continue;
            };
            let id = listee.get("id").and_then(Value::as_str).unwrap_or_default();
            let livre = livre(id);
            let effectif: Option<Workflow> = serde_json::from_value(listee.clone()).ok();
            let liste = livre.as_ref().and_then(|l| self.liste(l, effectif.as_ref()));
            let nombre = liste.as_ref().map_or(0, |l| liste_de(l.get("versions")).len());
            let dits = if nombre > 1 { self.proposees(id) } else { Map::new() };
            let propose_par_defaut = livre
                .as_ref()
                .is_none_or(|l| l.objet().get("enabled") != Some(&Value::Bool(false)));
            let actif = listee.get("enabled") != Some(&Value::Bool(false));
            let nom = modele
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let mut entree = Map::new();
            entree.insert("id".into(), json!(id));
            entree.insert("family".into(), json!(pipeline));
            if let Some(version) = modele.get("version") {
                entree.insert("version".into(), version.clone());
            }
            if let Some(liste) = &liste {
                entree.insert("used".into(), liste.get("used").cloned().unwrap_or(Value::Null));
                entree.insert("provided".into(), liste.get("provided").cloned().unwrap_or(Value::Null));
                let versions: Vec<Value> = liste_de(liste.get("versions"))
                    .iter()
                    .map(|version| {
                        let mut version = objet_de(Some(version)).clone();
                        let propose = if version.get("used") == Some(&Value::Bool(true)) {
                            actif
                        } else {
                            let fichier = version
                                .get("file")
                                .and_then(Value::as_str)
                                .unwrap_or_default()
                                .to_lowercase();
                            dits.get(&fichier)
                                .and_then(Value::as_bool)
                                .unwrap_or(propose_par_defaut)
                        };
                        version.insert("offered".into(), json!(propose));
                        Value::Object(version)
                    })
                    .collect();
                entree.insert("versions".into(), Value::Array(versions));
                entree.insert(
                    "absent".into(),
                    Value::Array(versions_absentes(listee, liste, manifeste)),
                );
            }
            match lignes.iter_mut().find(|(sien, _)| *sien == nom) {
                Some((_, ligne)) => {
                    if let Some(Value::Array(liste)) = ligne.get_mut("workflows") {
                        liste.push(Value::Object(entree));
                    }
                }
                None => {
                    let mut ligne = Map::new();
                    for cle in ["name", "does", "group", "order"] {
                        ligne.insert(cle.into(), modele.get(cle).cloned().unwrap_or(Value::Null));
                    }
                    if let Some(section) = modele.get("section").filter(|s| vrai(Some(s))) {
                        ligne.insert("section".into(), section.clone());
                    }
                    ligne.insert("workflows".into(), json!([entree]));
                    lignes.push((nom, ligne));
                }
            }
        }
        let rang_media = |entree: &Value| {
            let famille = entree.get("family").and_then(Value::as_str).unwrap_or_default();
            let media = self
                .familles
                .manifestes
                .get(famille)
                .and_then(|m| m.get("mediaType"))
                .and_then(Value::as_str);
            ["image", "video", "audio"]
                .iter()
                .position(|m| Some(*m) == media)
                .map_or(-1, |rang| rang as i64)
        };
        let rang_groupe = |ligne: &Map<String, Value>| {
            let groupe = ligne.get("group").and_then(Value::as_str);
            ["image", "video", "audio", "object", "retouch"]
                .iter()
                .position(|g| Some(*g) == groupe)
                .map_or(-1, |rang| rang as i64)
        };
        let mut lignes: Vec<Map<String, Value>> = lignes.into_iter().map(|(_, ligne)| ligne).collect();
        for ligne in &mut lignes {
            if let Some(Value::Array(liste)) = ligne.get_mut("workflows") {
                liste.sort_by_key(rang_media);
            }
        }
        lignes.sort_by(|a, b| {
            rang_groupe(a).cmp(&rang_groupe(b)).then_with(|| {
                let ordre = |l: &Map<String, Value>| l.get("order").and_then(Value::as_f64).unwrap_or(f64::NAN);
                ordre(a).total_cmp(&ordre(b))
            })
        });
        lignes.into_iter().map(Value::Object).collect()
    }

    /// Une version d'un modèle seule, telle que le téléchargement la prend (`#versionOf`) : le workflow livré, fait avec
    /// ce fichier sous un identifiant à lui, sans le second fichier d'une recette (qu'Axolithe n'a pas de source pour).
    pub fn version_seule(&self, livre: &Workflow, version: &Value) -> Option<Workflow> {
        let modele = self.modele(livre.pipeline())?;
        let fichier = version.get("file").and_then(Value::as_str).unwrap_or_default();
        let livre_avec = livre
            .composant(&modele.role)
            .and_then(|c| c.get("file"))
            .and_then(Value::as_str)
            .unwrap_or_default();
        let empreinte = crate::workflows::regles::sha256(&format!(
            "{}\n{}\n{}",
            livre.pipeline(),
            modele.role,
            fichier.to_lowercase()
        ));
        let choix = Choix {
            role: modele.role.clone(),
            asset: format!("version-{}", &empreinte[..24]),
            file: fichier.to_string(),
            parameters: Map::new(),
            // (La version qu'Axolithe livre garde le second fichier avec lequel il la livre.)
            companions: if meme_fichier(fichier, livre_avec) {
                Vec::new()
            } else {
                self.seconds_roles(&modele)
            },
            companion: None,
        };
        let fait = avec_version(&livre.clone().en_valeur(), &choix, &self.familles).ok()?;
        let nom_modele = modele
            .manifeste
            .get("model")
            .and_then(|m| m.get("name"))
            .and_then(Value::as_str)
            .unwrap_or_default();
        let nom_version = version.get("name").and_then(Value::as_str).unwrap_or_default();
        Some(
            fait.avec_champ("id", version.get("download").cloned().unwrap_or(Value::Null))
                .avec_champ("name", json!(format!("{nom_modele} · {nom_version}")))
                .avec_champ("builtin", json!(true))
                .avec_champ("ready", json!(false)),
        )
    }
}
