//! « Vos LLM » (lib/models.mjs) : les LLM enregistrés (leurs deux chemins et leur nom), ceux trouvés dans les
//! dossiers cherchés, ceux retirés de la liste, et la mémoire et le calcul de chacun.
//!
//! Ce que l'ancien serveur gardait dans `models.json` est une valeur JSON de même forme (`ecrire`, `lire`), que le
//! serveur range dans la base (une ligne de `reglages`) : ce module ne touche jamais la base, seulement les GGUF.
//!
//! L'identifiant d'un LLM est l'empreinte de ses deux chemins, sans casse sous Windows : deux écritures d'un même
//! fichier sont un seul LLM. Un chemin gardé par une installation déplacée est cherché sous ses `models/` ou `data/`
//! d'aujourd'hui (`relocate`).

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

use indexmap::IndexMap;
use moodix_core::{Code, Probleme};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

use crate::arbre;
use crate::contexte;
use crate::familles::Familles;
use crate::gguf::nature::{Nature, fiche};
use crate::reglages;

mod projecteurs;

/// Les trois réglages de mémoire et de calcul d'un LLM (ceux de config.json que le moteur lit).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Memoire {
    pub context_size: u64,
    pub max_output_tokens: u64,
    pub gpu_layers: u64,
    #[serde(flatten)]
    pub options: reglages::Options,
}

/// Un LLM de la liste : `{ id, name, modelPath, projectorPath }`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Llm {
    pub id: String,
    pub name: String,
    pub model_path: String,
    pub projector_path: String,
}

/// Ce que `models.json` tient.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Donnees {
    pub models: Vec<Llm>,
    pub excluded: Vec<String>,
    pub settings: IndexMap<String, Memoire>,
    pub initial: Option<Memoire>,
    /// Le modèle et le projecteur en usage (config.json, jamais écrits ici) : la recherche les laisse ensemble.
    pub en_usage: (String, String),
}

/// Un dossier cherché qui ne s'est pas lu, et pourquoi.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Erreur {
    pub name: String,
    pub error: String,
}

/// Ce que la recherche trouve : les LLM (hors ceux retirés) et les dossiers qui ne se lisent pas.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Trouves {
    pub detected: Vec<Llm>,
    pub errors: Vec<Erreur>,
}

fn identifiant_valide(id: &str) -> bool {
    id.len() == 64
        && id
            .bytes()
            .all(|octet| octet.is_ascii_digit() || (b'a'..=b'f').contains(&octet))
}

fn sans_casse(texte: &str) -> String {
    if cfg!(windows) {
        texte.to_lowercase()
    } else {
        texte.to_string()
    }
}

/// L'identifiant d'un LLM : ses deux chemins, quelle que soit leur casse sous Windows (`modelId`).
pub fn identifiant(modele: &str, projecteur: &str) -> String {
    let paire = [sans_casse(modele), sans_casse(projecteur)];
    let texte = serde_json::to_string(&paire).unwrap_or_default();
    hex::encode(Sha256::digest(texte.as_bytes()))
}

fn meme_fichier(un: &str, autre: &str) -> bool {
    sans_casse(un) == sans_casse(autre)
}

/// Le nom montré du LLM en usage : celui de sa ligne, sinon d'une ligne du même fichier (son projecteur a changé
/// depuis), sinon celui que dit son fichier.
pub fn nom_en_usage(liste: &[Llm], modele: &str, projecteur: &str) -> String {
    let id = identifiant(modele, projecteur);
    liste
        .iter()
        .find(|llm| llm.id == id)
        .or_else(|| liste.iter().find(|llm| meme_fichier(&llm.model_path, modele)))
        .map_or_else(|| nom_du_modele(modele), |llm| llm.name.clone())
}

/// Le nom d'un LLM qui n'en a pas reçu : celui de son fichier, comme dans la liste. Un fichier au nom de tout le monde
/// (« model-Q4_K_M.gguf ») prend celui de son en-tête ; pas les autres : on y lit parfois « Hf_Nano_Src », et le même
/// nom pour deux versions. Jamais celui d'un dossier : beaucoup de LLM sont posés dans le même.
pub fn nom_du_modele(chemin: &str) -> String {
    let fichier = Path::new(chemin)
        .file_name()
        .map(|nom| nom.to_string_lossy().into_owned())
        .unwrap_or_default();
    let nom = nom_du_fichier(&fichier);
    if !nom.is_empty() && de_tout_le_monde(&nom) {
        return nom_de_l_entete(Path::new(chemin)).unwrap_or(nom);
    }
    nom
}

/// Un nom qui ne dit pas quel modèle c'est, sa quantification mise à part.
fn de_tout_le_monde(nom: &str) -> bool {
    const MOTS: [&str; 10] = [
        "model", "modele", "modèle", "ggml", "gguf", "main", "merged", "output", "unsloth", "weights",
    ];
    let quantification = crate::faits::quantification(Path::new(nom), &Map::new()).to_lowercase();
    nom.to_lowercase()
        .replace(&quantification, "")
        .split(['-', '_', '.', ' '])
        .all(|mot| mot.is_empty() || MOTS.contains(&mot))
}

/// `general.name`, quand il se lit et qu'il en dit plus que le fichier.
fn nom_de_l_entete(chemin: &Path) -> Option<String> {
    let entete = crate::gguf::entete(chemin, crate::gguf::LIMITE_ENTETE)?;
    let dit = entete.metadonnees.get("general.name").cloned();
    let lu = nom(Some(&dit?), String::new).ok()?;
    (!de_tout_le_monde(&lu)).then_some(lu)
}

/// Un nombre entier d'un JSON (`Number.isInteger`), dans ses bornes.
fn entier(valeur: Option<&Value>, min: u64, max: u64) -> Option<u64> {
    let nombre = valeur?.as_f64()?;
    (nombre.fract() == 0.0 && nombre >= min as f64 && nombre <= max as f64).then_some(nombre as u64)
}

/// Les valeurs vérifiées comme config.json les vérifie (`memoryValues`) ; un refus dit pourquoi. Un réglage facultatif
/// que la page n'envoie pas garde sa valeur d'`avant`.
pub fn valeurs_memoire(entree: &Value, avant: reglages::Options) -> Result<Memoire, Probleme> {
    let Value::Object(entree) = entree else {
        return Err(Probleme::new(Code::ReglagesLlmInvalides));
    };
    let contexte = entier(
        entree.get("contextSize"),
        u64::from(contexte::MIN),
        u64::from(contexte::MAX),
    )
    .ok_or_else(|| contexte::hors_bornes(Code::LlmContexteHorsBornes))?;
    let sortie = match entree.get("maxOutputTokens") {
        None | Some(Value::Null) => Some(4096.min(contexte)),
        donnee => entier(donnee, 128, 32_768.min(contexte)),
    }
    .ok_or_else(|| Probleme::new(Code::LlmSortieHorsBornes))?;
    let couches = entier(entree.get("gpuLayers"), 0, 999).ok_or_else(|| Probleme::new(Code::LlmCouchesHorsBornes))?;
    Ok(Memoire {
        context_size: contexte,
        max_output_tokens: sortie,
        gpu_layers: couches,
        options: reglages::Options::recevoir(entree, avant)
            .map_err(|cle| Probleme::new(Code::LlmReglageInconnu).avec("cle", cle))?,
    })
}

/// Des valeurs gardées, relues : un contexte d'avant le minimum d'aujourd'hui y est monté, une valeur abîmée prend
/// celle d'origine, les autres restent.
fn valeurs_gardees(gardees: &Value) -> Option<Memoire> {
    let gardees = gardees.as_object()?;
    let (min, max) = (u64::from(contexte::MIN), u64::from(contexte::MAX));
    let context_size = entier(Some(&contexte::releve(gardees.get("contextSize"))), min, max).unwrap_or(min);
    let sortie_max = 32_768.min(context_size);
    Some(Memoire {
        context_size,
        max_output_tokens: entier(gardees.get("maxOutputTokens"), 128, sortie_max).unwrap_or(4096.min(sortie_max)),
        gpu_layers: entier(gardees.get("gpuLayers"), 0, 999).unwrap_or(999),
        options: reglages::Options::relire(gardees),
    })
}

/// Les valeurs de config.json, telles qu'elles sont (`memoryOf`), un contexte d'avant monté au minimum.
pub fn memoire_de(config: &Value) -> Value {
    let mut valeurs = json!({
        "contextSize": contexte::releve(config.get("contextSize")),
        "maxOutputTokens": config.get("maxOutputTokens").cloned().unwrap_or(Value::Null),
        "gpuLayers": config.get("gpuLayers").cloned().unwrap_or(Value::Null),
    });
    if let (Value::Object(valeurs), Some(config)) = (&mut valeurs, config.as_object())
        && let Value::Object(options) = json!(reglages::Options::relire(config))
    {
        valeurs.extend(options);
    }
    valeurs
}

/// Un chemin écrit avec des guillemets autour (copié depuis l'Explorateur) : sans eux.
fn nettoye(chemin: &str) -> String {
    let chemin = chemin.trim();
    match chemin.strip_prefix('"').and_then(|reste| reste.strip_suffix('"')) {
        Some(dedans) => dedans.to_string(),
        None => chemin.to_string(),
    }
}

/// Un chemin absolu sous Linux ou Mac, ou sous Windows (`posix.isAbsolute || win32.isAbsolute`).
fn absolu_partout(chemin: &str) -> bool {
    let octets = chemin.as_bytes();
    chemin.starts_with('/')
        || chemin.starts_with('\\')
        || (octets.len() >= 3
            && octets[0].is_ascii_alphabetic()
            && octets[1] == b':'
            && matches!(octets[2], b'\\' | b'/'))
}

/// Les deux chemins d'un LLM, vérifiés (`paths`). `gardes` : lus dans models.json, pris tels quels (absolus pour un
/// système ou l'autre) ; sinon absolus ici, et rendus complets.
fn chemins(modele: Option<&Value>, projecteur: Option<&Value>, gardes: bool) -> Result<(String, String), Probleme> {
    let mut lus = Vec::new();
    for (rang, valeur) in [modele, projecteur].into_iter().enumerate() {
        let texte = match valeur {
            None | Some(Value::Null) => "",
            Some(Value::String(texte)) => texte.as_str(),
            Some(_) => return Err(Probleme::new(Code::CheminModeleInvalide)),
        };
        if texte.encode_utf16().count() > 4096 || texte.contains(['\0', '\r', '\n']) {
            return Err(Probleme::new(Code::CheminModeleInvalide));
        }
        let chemin = nettoye(texte);
        let absolu = if gardes {
            absolu_partout(&chemin)
        } else {
            Path::new(&chemin).is_absolute()
        };
        if (rang == 0 || !chemin.is_empty()) && !absolu {
            return Err(Probleme::new(Code::CheminAbsoluGguf));
        }
        lus.push(if chemin.is_empty() || gardes {
            chemin
        } else {
            std::path::absolute(&chemin)
                .map(|complet| complet.to_string_lossy().into_owned())
                .unwrap_or(chemin)
        });
    }
    let projecteur = lus.pop().unwrap_or_default();
    let modele = lus.pop().unwrap_or_default();
    Ok((modele, projecteur))
}

/// Un fichier GGUF lisible : `GGUF` puis la version 2 ou 3.
fn gguf(chemin: &str) -> Result<(), Probleme> {
    if !chemin.to_lowercase().ends_with(".gguf") {
        return Err(Probleme::new(Code::GgufAttendu));
    }
    let lisible = (|| {
        if !fs::symlink_metadata(chemin).ok()?.is_file() {
            return None;
        }
        let mut entete = [0u8; 8];
        fs::File::open(chemin).ok()?.read_exact(&mut entete).ok()?;
        let version = u32::from_le_bytes([entete[4], entete[5], entete[6], entete[7]]);
        (&entete[..4] == b"GGUF" && matches!(version, 2 | 3)).then_some(())
    })();
    lisible.ok_or_else(|| Probleme::new(Code::GgufInvalide).avec("chemin", chemin))
}

fn nom_seul(chemin: &Path) -> String {
    chemin.file_name().unwrap_or_default().to_string_lossy().into_owned()
}

/// Ce modèle peut-il tenir une conversation ? Une pièce d'un autre modèle et un modèle qui classe des textes, non :
/// dit avant de lancer un moteur pour rien.
pub fn discute(modele: &Path) -> Result<(), Probleme> {
    let code = match fiche(modele).nature {
        Nature::Discussion | Nature::Inconnue => return Ok(()),
        Nature::Projecteur => return Err(Probleme::new(Code::MmprojPasPrincipal)),
        Nature::Piece => Code::GgufPiece,
        Nature::Classement => Code::GgufClassement,
    };
    Err(Probleme::new(code).avec("nom", nom_seul(modele)))
}

/// `validate` : les deux chemins, puis leurs fichiers.
fn verifier(modele: Option<&Value>, projecteur: Option<&Value>) -> Result<(String, String), Probleme> {
    let (modele, projecteur) = chemins(modele, projecteur, false)?;
    if projecteurs::est_un_projecteur(Path::new(&modele)) {
        return Err(Probleme::new(Code::MmprojPasPrincipal));
    }
    if projecteur == modele {
        return Err(Probleme::new(Code::ModeleProjecteurDifferents));
    }
    gguf(&modele)?;
    discute(Path::new(&modele))?;
    if !projecteur.is_empty() {
        gguf(&projecteur)?;
        if !matches!(
            fiche(Path::new(&projecteur)).nature,
            Nature::Projecteur | Nature::Inconnue
        ) {
            return Err(Probleme::new(Code::ProjecteurAttendu).avec("nom", nom_seul(Path::new(&projecteur))));
        }
    }
    Ok((modele, projecteur))
}

/// Le nom d'un LLM (`modelName`) : celui donné, de 1 à 120 caractères, sinon `sinon`.
fn nom(valeur: Option<&Value>, sinon: impl FnOnce() -> String) -> Result<String, Probleme> {
    match valeur {
        None => Ok(sinon()),
        Some(Value::String(texte))
            if !texte.trim().is_empty()
                && texte.trim().encode_utf16().count() <= 120
                && !texte.chars().any(|lettre| lettre.is_ascii_control()) =>
        {
            Ok(texte.trim().to_string())
        }
        Some(_) => Err(Probleme::new(Code::NomLlmLongueur)),
    }
}

fn profil(modele: String, projecteur: String, name: String) -> Llm {
    Llm {
        id: identifiant(&modele, &projecteur),
        name,
        model_path: modele,
        projector_path: projecteur,
    }
}

/// `relocate` : un chemin gardé par cette installation quand elle vivait ailleurs ; s'il n'existe plus, le même
/// fichier sous les `models/` ou `data/` d'aujourd'hui, s'il y est.
pub fn relocaliser(chemin: &str, racine: &Path) -> String {
    if chemin.is_empty() || Path::new(chemin).exists() {
        return chemin.to_string();
    }
    let parts: Vec<&str> = chemin.split(['\\', '/']).filter(|part| !part.is_empty()).collect();
    for ancre in ["models", "data"] {
        let Some(rang) = parts.iter().rposition(|part| part.to_lowercase() == ancre) else {
            continue;
        };
        if rang == parts.len() - 1 {
            continue;
        }
        let candidat = parts[rang + 1..]
            .iter()
            .fold(racine.join(ancre), |dossier, part| dossier.join(part));
        if candidat.exists() {
            return candidat.to_string_lossy().into_owned();
        }
    }
    chemin.to_string()
}

fn invalide() -> Probleme {
    Probleme::new(Code::BibliothequeModelesInvalide)
}

/// Les réglages lisibles de chaque LLM ; les autres laissés de côté (le LLM prend `initial`).
fn reglages_gardes(valeur: Option<&Value>) -> IndexMap<String, Memoire> {
    let Some(Value::Object(lus)) = valeur else {
        return IndexMap::new();
    };
    lus.iter()
        .take(10_000)
        .filter(|(id, _)| identifiant_valide(id))
        .filter_map(|(id, valeurs)| Some((id.clone(), valeurs_gardees(valeurs)?)))
        .collect()
}

/// La bibliothèque : le dossier des modèles de Moodix, et les autres dossiers cherchés (`extra`).
#[derive(Debug, Clone)]
pub struct Bibliotheque {
    pub dossier: PathBuf,
    pub autres: Vec<PathBuf>,
}

impl Donnees {
    /// Le LLM en usage reste dans la liste avec le projecteur qu'il a : la recherche lui en donne parfois un autre, et
    /// il y serait deux fois. Un projecteur qui n'est plus là ne le retient pas.
    fn garder_l_usage(&self, llm: &mut Llm) {
        let (modele, projecteur) = &self.en_usage;
        if meme_fichier(&llm.model_path, modele) && (projecteur.is_empty() || Path::new(projecteur).is_file()) {
            llm.model_path.clone_from(modele);
            llm.projector_path.clone_from(projecteur);
            llm.id = identifiant(modele, projecteur);
        }
    }
}

impl Bibliotheque {
    /// Les dossiers cherchés : `<modèles>/LLMs`, `<modèles>`, puis les autres, chacun une fois.
    pub fn dossiers(&self) -> Vec<PathBuf> {
        let cle = |chemin: &Path| sans_casse(&std::path::absolute(chemin).unwrap_or_default().to_string_lossy());
        let mut trouves = vec![self.dossier.join("LLMs"), self.dossier.clone()];
        for autre in &self.autres {
            if autre.is_absolute() && !trouves.iter().any(|deja| cle(deja) == cle(autre)) {
                trouves.push(std::path::absolute(autre).unwrap_or_else(|_| autre.clone()));
            }
        }
        trouves
    }

    /// Lit ce que `models.json` tenait (rien : une liste vide).
    pub fn lire(&self, valeur: Option<&Value>) -> Result<Donnees, Probleme> {
        let Some(valeur) = valeur else {
            return Ok(Donnees::default());
        };
        let settings = reglages_gardes(valeur.get("settings"));
        let initial = valeur.get("initial").and_then(valeurs_gardees);
        let modeles = match (valeur.get("version").and_then(Value::as_f64), valeur.get("models")) {
            (Some(version), Some(Value::Array(modeles))) if version == 1.0 && modeles.len() <= 1000 => modeles,
            _ => return Err(invalide()),
        };
        let excluded = match valeur.get("excluded") {
            None | Some(Value::Null) => Vec::new(),
            Some(Value::Array(ids)) if ids.len() <= 10_000 => ids
                .iter()
                .map(|id| id.as_str().filter(|id| identifiant_valide(id)).map(str::to_string))
                .collect::<Option<Vec<String>>>()
                .ok_or_else(invalide)?,
            Some(_) => return Err(invalide()),
        };
        let racine = self.dossier.parent().unwrap_or(&self.dossier);
        let mut models = Vec::new();
        for item in modeles {
            let relu = |cle: &str| {
                item.get(cle)
                    .and_then(Value::as_str)
                    .map(|chemin| Value::String(relocaliser(chemin, racine)))
                    .or_else(|| item.get(cle).cloned())
            };
            let (modele, projecteur) = chemins(relu("modelPath").as_ref(), relu("projectorPath").as_ref(), true)?;
            let name = nom(item.get("name"), || self.nom_trouve(&modele))?;
            models.push(profil(modele, projecteur, name));
        }
        Ok(Donnees {
            models,
            excluded,
            settings,
            initial,
            en_usage: Default::default(),
        })
    }

    /// Le nom d'un LLM ajouté sans le sien : celui de son dossier quand il y est seul, sinon celui de son fichier. Un
    /// dossier cherché (« LLMs ») n'est à aucun LLM.
    fn nom_trouve(&self, modele: &str) -> String {
        let cherches = self.dossiers();
        let cherche = |dossier: &Path| {
            let egal = |autre: &PathBuf| meme_fichier(&autre.to_string_lossy(), &dossier.to_string_lossy());
            cherches.iter().any(egal)
        };
        Path::new(modele)
            .parent()
            .filter(|dossier| !cherche(dossier))
            .filter(|dossier| principaux(dossier, &fichiers_de(dossier).unwrap_or_default()).len() == 1)
            .and_then(Path::file_name)
            .map_or_else(|| nom_du_modele(modele), |nom| nom.to_string_lossy().into_owned())
    }

    /// La forme de `models.json` : ses LLM (chemins et noms), ceux retirés, les valeurs de chacun.
    pub fn ecrire(donnees: &Donnees) -> Value {
        let mut valeur = Map::new();
        valeur.insert("version".into(), json!(1));
        valeur.insert(
            "models".into(),
            Value::Array(
                donnees
                    .models
                    .iter()
                    .map(|llm| json!({ "modelPath": llm.model_path, "projectorPath": llm.projector_path, "name": llm.name }))
                    .collect(),
            ),
        );
        valeur.insert("excluded".into(), json!(donnees.excluded));
        if !donnees.settings.is_empty() {
            valeur.insert("settings".into(), json!(donnees.settings));
        }
        if let Some(initial) = donnees.initial {
            valeur.insert("initial".into(), json!(initial));
        }
        Value::Object(valeur)
    }

    /// Les valeurs du LLM `id`, `config` étant config.json tel qu'il est.
    pub fn memoire(donnees: &Donnees, id: &str, config: &Value) -> Value {
        match donnees.settings.get(id).or(donnees.initial.as_ref()) {
            Some(memoire) => json!(memoire),
            None => memoire_de(config),
        }
    }

    /// config.json une fois le LLM `choisi` pris pour le chat : ses chemins et sa mémoire (celle d'avant pour un
    /// LLM jamais réglé). Paramètres et l'installeur le choisissent ainsi.
    pub fn config_choisie(donnees: &Donnees, choisi: &Llm, config: &Value) -> Value {
        let mut suivante = config.as_object().cloned().unwrap_or_default();
        suivante.insert("modelPath".into(), json!(choisi.model_path));
        suivante.insert("projectorPath".into(), json!(choisi.projector_path));
        // Ceux du LLM d'avant ne passent pas au suivant.
        for cle in reglages::CLES {
            suivante.shift_remove(cle);
        }
        if let Value::Object(memoire) = Bibliotheque::memoire(donnees, &choisi.id, config) {
            suivante.extend(memoire);
        }
        Value::Object(suivante)
    }

    /// Garde des valeurs à eux pour les LLM donnés (id → valeurs), `config` étant config.json avant le changement.
    /// Des valeurs que le LLM a déjà ne changent rien ; le premier LLM qui a les siennes fige `initial`. Rend si
    /// quelque chose a changé (à écrire), et les valeurs des LLM donnés.
    pub fn retenir(
        donnees: &mut Donnees,
        entrees: &Value,
        config: &Value,
    ) -> Result<(bool, Map<String, Value>), Probleme> {
        let donnees_entrees = match entrees {
            Value::Object(entrees) => entrees.clone(),
            Value::Null => Map::new(),
            Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) => {
                return Err(Probleme::new(Code::ReglagesLlmInvalides));
            }
        };
        if donnees_entrees.len() > 1000 {
            return Err(Probleme::new(Code::TropDeLlm));
        }
        let mut verifiees = Vec::new();
        for (id, valeurs) in &donnees_entrees {
            if !identifiant_valide(id) {
                return Err(Probleme::new(Code::IdentifiantModeleInvalide));
            }
            let avant = donnees
                .settings
                .get(id)
                .map(|memoire| memoire.options)
                .unwrap_or_default();
            verifiees.push((id.clone(), valeurs_memoire(valeurs, avant)?));
        }
        let mut change = false;
        for (id, valeurs) in &verifiees {
            if Self::memoire(donnees, id, config) == json!(valeurs) {
                continue;
            }
            if donnees.initial.is_none() {
                donnees.initial = Some(valeurs_memoire(&memoire_de(config), reglages::Options::default())?);
            }
            donnees.settings.insert(id.clone(), *valeurs);
            change = true;
        }
        let rendues = verifiees
            .iter()
            .map(|(id, _)| (id.clone(), Self::memoire(donnees, id, config)))
            .collect();
        Ok((change, rendues))
    }

    /// Ajoute (ou renomme) un LLM. Rend le LLM, et si la liste a changé.
    pub fn ajouter(&self, donnees: &mut Donnees, entree: &Map<String, Value>) -> Result<(Llm, bool), Probleme> {
        let (modele, projecteur) = verifier(entree.get("modelPath"), entree.get("projectorPath"))?;
        let name = nom(entree.get("name"), || self.nom_trouve(&modele))?;
        let item = profil(modele, projecteur, name);
        let id_donne = match entree.get("id") {
            None => None,
            Some(Value::String(id)) if identifiant_valide(id) => Some(id.clone()),
            Some(_) => return Err(Probleme::new(Code::IdentifiantModeleInvalide)),
        };
        let existant = donnees.models.iter().find(|llm| llm.id == item.id).cloned();
        if let Some(id) = &id_donne {
            if !donnees.models.iter().any(|llm| &llm.id == id) {
                return Err(Probleme::new(Code::ModeleEnregistreIntrouvable));
            }
            if existant.as_ref().is_some_and(|existant| &existant.id != id) {
                return Err(Probleme::new(Code::CheminsAutreLlm));
            }
        }
        if let Some(existant) = existant.filter(|_| !entree.contains_key("name")) {
            return Ok((existant, false));
        }
        let remplace = id_donne.unwrap_or_else(|| item.id.clone());
        // Un fichier de vision ajouté, changé ou retiré change l'identifiant du LLM, pas ses réglages : ils le suivent.
        if !donnees.settings.contains_key(&item.id) {
            let sien = [remplace.clone(), identifiant(&item.model_path, "")]
                .iter()
                .chain(
                    donnees
                        .models
                        .iter()
                        .filter(|llm| llm.model_path == item.model_path)
                        .map(|llm| &llm.id),
                )
                .find_map(|id| donnees.settings.get(id))
                .copied();
            if let Some(memoire) = sien {
                donnees.settings.insert(item.id.clone(), memoire);
            }
        }
        donnees.models.retain(|llm| llm.id != remplace);
        if donnees.models.len() >= 1000 {
            return Err(Probleme::new(Code::BibliothequeLimitee));
        }
        donnees.models.push(item.clone());
        donnees.excluded.retain(|id| *id != item.id);
        Ok((item, true))
    }

    /// Un fichier .gguf montré par l'utilisateur (« Ajouter un LLM »), ajouté tout de suite : `(llm, connu)`. Un LLM
    /// déjà fait de ce fichier est rendu tel quel. Sinon il est gardé avec le projecteur de son dossier quand il y en a
    /// un pour lui (projecteurs.rs), et nommé d'après son fichier.
    pub fn localiser(
        &self,
        donnees: &mut Donnees,
        chemin: &Value,
        familles: &Familles,
    ) -> Result<(Llm, bool, bool), Probleme> {
        let (modele, _) = verifier(Some(chemin), None).map_err(|erreur| {
            if erreur.code == Code::GgufInvalide {
                let nom = Path::new(&chemin.as_str().map_or_else(|| chemin.to_string(), str::to_string))
                    .file_name()
                    .map(|nom| nom.to_string_lossy().into_owned())
                    .unwrap_or_default();
                Probleme::new(Code::GgufIllisible).avec("nom", nom)
            } else {
                erreur
            }
        })?;
        let trouves = self.chercher(donnees, familles);
        let connu = donnees
            .models
            .iter()
            .chain(&trouves.detected)
            .find(|llm| sans_casse(&llm.model_path) == sans_casse(&modele));
        if let Some(connu) = connu {
            return Ok((connu.clone(), true, false));
        }
        let fichier = Path::new(&modele)
            .file_name()
            .map(|nom| nom.to_string_lossy().into_owned())
            .unwrap_or_default();
        let sans_extension = if fichier.to_lowercase().ends_with(".gguf") {
            fichier[..fichier.len() - 5].to_string()
        } else {
            fichier
        };
        let nom: String = String::from_utf16_lossy(&sans_extension.encode_utf16().take(120).collect::<Vec<u16>>());
        let dossier = Path::new(&modele).parent().map(Path::to_path_buf).unwrap_or_default();
        let visions: Vec<PathBuf> = projecteurs_de(&dossier, &fichiers_de(&dossier).unwrap_or_default())
            .into_iter()
            .filter(|chemin| chemin.to_string_lossy().to_lowercase().ends_with(".gguf"))
            .collect();
        let entree = |projecteur: &str| {
            let mut entree = Map::new();
            entree.insert("modelPath".into(), json!(modele));
            entree.insert("projectorPath".into(), json!(projecteur));
            entree.insert("name".into(), json!(nom));
            entree
        };
        if let Some(projecteur) = projecteurs::d_un_modele_seul(&nom, Path::new(&modele), &visions) {
            match self.ajouter(donnees, &entree(&projecteur.to_string_lossy())) {
                Ok((llm, change)) => return Ok((llm, false, change)),
                // Un projecteur qui n'en est pas un (son en-tête) : le LLM seul ; tout autre refus est dit.
                Err(erreur) if erreur.code == Code::GgufInvalide => {}
                Err(erreur) => return Err(erreur),
            }
        }
        let (llm, change) = self.ajouter(donnees, &entree(""))?;
        Ok((llm, false, change))
    }

    /// Retire un LLM de la liste (enregistré ou trouvé) : il ne revient pas par la recherche. Le fichier reste.
    pub fn retirer(&self, donnees: &mut Donnees, id: &Value, familles: &Familles) -> Result<Llm, Probleme> {
        let id = id
            .as_str()
            .filter(|id| identifiant_valide(id))
            .ok_or_else(|| Probleme::new(Code::IdentifiantModeleInvalide))?;
        let item = match donnees.models.iter().find(|llm| llm.id == id) {
            Some(llm) => llm.clone(),
            None => self
                .chercher(donnees, familles)
                .detected
                .into_iter()
                .find(|llm| llm.id == id)
                .ok_or_else(|| Probleme::new(Code::ModeleEnregistreIntrouvable))?,
        };
        if !donnees.excluded.iter().any(|retire| retire == id) {
            donnees.excluded.push(id.to_string());
        }
        if donnees.excluded.len() > 10_000 {
            return Err(Probleme::new(Code::TropDeModelesRetires));
        }
        donnees.models.retain(|llm| llm.id != id);
        Ok(item)
    }

    /// Le LLM `id` de la liste, ses fichiers vérifiés.
    pub fn obtenir(donnees: &Donnees, id: &Value) -> Result<Llm, Probleme> {
        let id = id
            .as_str()
            .filter(|id| identifiant_valide(id))
            .ok_or_else(|| Probleme::new(Code::IdentifiantModeleInvalide))?;
        let item = donnees
            .models
            .iter()
            .find(|llm| llm.id == id)
            .cloned()
            .ok_or_else(|| Probleme::new(Code::ModeleEnregistreIntrouvable))?;
        verifier(Some(&json!(item.model_path)), Some(&json!(item.projector_path)))?;
        Ok(item)
    }

    /// Les dossiers du dossier des modèles qui tiennent des fichiers de génération, pas des LLM.
    fn dossiers_de_generation(familles: &Familles) -> Vec<String> {
        let mut noms: Vec<String> = ["llms", "vision", "lora", "controlnet", "audio_encoders", "dictation"]
            .map(str::to_string)
            .to_vec();
        noms.extend(arbre::tous_les_noms().into_iter().map(str::to_lowercase));
        for famille in familles.familles.values() {
            noms.extend(famille.components.values().map(|spec| spec.folder.to_lowercase()));
        }
        noms
    }

    /// Cherche les LLM (`scan`) dans `<modèles>/LLMs`, `<modèles>` et les autres dossiers cherchés qui existent : un
    /// dossier par LLM (ou par lot de LLM), et chaque `.gguf` posé là tel quel. Le dossier des modèles et son `LLMs`
    /// sont faits s'ils manquent.
    pub fn chercher(&self, donnees: &Donnees, familles: &Familles) -> Trouves {
        let llms = self.dossier.join("LLMs");
        let _ = fs::create_dir_all(&llms);
        let generation = Self::dossiers_de_generation(familles);
        let mut parents = vec![llms, self.dossier.clone()];
        parents.extend(
            self.dossiers()
                .into_iter()
                .skip(2)
                .filter(|dossier| dossier_ordinaire(dossier)),
        );
        let mut vus: Vec<String> = Vec::new();
        let mut dossiers: Vec<(String, PathBuf)> = Vec::new();
        let mut poses: Vec<(String, Result<Llm, Probleme>)> = Vec::new();
        for parent in &parents {
            let Ok(entrees) = fs::read_dir(parent) else { continue };
            if dossier_ordinaire(parent) {
                self.poses_dans(parent, &mut poses);
            }
            let mut entrees: Vec<fs::DirEntry> = entrees.filter_map(Result::ok).collect();
            entrees.sort_by_key(fs::DirEntry::file_name);
            for entree in entrees {
                let chemin = parent.join(entree.file_name());
                let cle = sans_casse(&chemin.to_string_lossy());
                if vus.contains(&cle) {
                    continue;
                }
                vus.push(cle);
                let nom = entree.file_name().to_string_lossy().into_owned();
                let dossier = entree
                    .file_type()
                    .is_ok_and(|genre| genre.is_dir() && !genre.is_symlink());
                if !dossier || (parent == &self.dossier && generation.contains(&nom.to_lowercase())) {
                    continue;
                }
                dossiers.push((nom, chemin));
            }
        }
        dossiers.sort_by(|(un, _), (autre, _)| comparer_noms(un, autre));
        let mut trouves = Trouves::default();
        for (nom, dossier) in dossiers {
            let lu = self.lire_dossier(&dossier, &nom, &mut poses);
            let dit = match lu {
                Ok(None) => None,
                Ok(Some((mut llm, dit))) => {
                    donnees.garder_l_usage(&mut llm);
                    // Enregistré avec un autre projecteur : pas une seconde fois.
                    let siens = || {
                        donnees
                            .models
                            .iter()
                            .filter(|autre| meme_fichier(&autre.model_path, &llm.model_path))
                    };
                    let connu = siens().next().is_some() && !siens().any(|autre| autre.id == llm.id);
                    if !connu && !donnees.excluded.contains(&llm.id) {
                        trouves.detected.push(llm);
                    }
                    dit
                }
                Err(erreur) => Some(erreur),
            };
            trouves.errors.extend(dit.map(|erreur| Erreur {
                name: nom,
                error: erreur.texte(),
            }));
        }
        for (nom, lu) in poses {
            match lu {
                Ok(mut llm) => {
                    let seul = identifiant(&llm.model_path, "");
                    // Réglé par l'utilisateur quand rien ne lui donnait ce projecteur : il reste tel qu'il l'a réglé.
                    if projecteurs::sans_nom(Path::new(&llm.projector_path))
                        && donnees.settings.contains_key(&seul)
                        && !donnees.settings.contains_key(&llm.id)
                    {
                        llm.projector_path.clear();
                        llm.id.clone_from(&seul);
                    }
                    donnees.garder_l_usage(&mut llm);
                    // Déjà dans la liste (avec un autre projecteur, ou sans), ou retiré d'elle : pas une seconde fois.
                    let meme = |autre: &Llm| meme_fichier(&autre.model_path, &llm.model_path);
                    if !donnees.models.iter().chain(&trouves.detected).any(meme)
                        && !donnees.excluded.iter().any(|id| *id == llm.id || *id == seul)
                    {
                        trouves.detected.push(llm);
                    }
                }
                Err(erreur) => trouves.errors.push(Erreur {
                    name: nom,
                    error: erreur.texte(),
                }),
            }
        }
        trouves
            .detected
            .sort_by(|un, autre| comparer_noms(&un.name, &autre.name));
        trouves
    }

    /// Les LLM posés tels quels dans `parent`, sans dossier à eux : un par fichier, nommé d'après lui, avec le
    /// projecteur qui porte son nom (à côté, ou dans `<modèles>/vision`).
    fn poses_dans(&self, parent: &Path, poses: &mut Vec<(String, Result<Llm, Probleme>)>) {
        let fichiers = fichiers_de(parent).unwrap_or_default();
        let principaux = principaux(parent, &fichiers);
        if principaux.is_empty() {
            return;
        }
        let mut visions = projecteurs_de(parent, &fichiers);
        let vision = self.dossier.join("vision");
        if dossier_ordinaire(&vision) {
            visions.extend(projecteurs_de(&vision, &fichiers_de(&vision).unwrap_or_default()));
        }
        Self::poser(parent, &fichiers, &principaux, &visions, poses);
    }

    /// Plusieurs LLM côte à côte dans `dossier` : un par fichier, nommé d'après lui, chacun avec son projecteur.
    fn poser(
        dossier: &Path,
        fichiers: &[String],
        principaux: &[&String],
        visions: &[PathBuf],
        poses: &mut Vec<(String, Result<Llm, Probleme>)>,
    ) {
        let voisins: Vec<PathBuf> = principaux.iter().map(|nom| dossier.join(nom)).collect();
        for (fichier, chemin) in principaux.iter().zip(&voisins) {
            let nom = nom_du_fichier(fichier);
            let lu = complet(fichiers, fichier).and_then(|()| {
                let projecteur = projecteurs::d_un_modele_parmi(&nom, chemin, &voisins, visions).unwrap_or_default();
                let (modele, projecteur) = verifier(
                    Some(&json!(chemin.to_string_lossy())),
                    Some(&json!(projecteur.to_string_lossy())),
                )?;
                Ok(profil(modele, projecteur, nom.clone()))
            });
            poses.push((nom, lu));
        }
    }

    /// Le LLM d'un dossier, son projecteur (à côté, ou dans `<modèles>/vision/<nom>`), et ce qu'il faut dire de lui.
    /// Un dossier de plusieurs LLM les donne à `poses`, comme s'ils étaient posés là.
    fn lire_dossier(
        &self,
        dossier: &Path,
        nom: &str,
        poses: &mut Vec<(String, Result<Llm, Probleme>)>,
    ) -> Result<Option<(Llm, Option<Probleme>)>, Probleme> {
        if !dossier_ordinaire(dossier) {
            return Err(Probleme::new(Code::DossierNonSur));
        }
        let fichiers = fichiers_de(dossier).map_err(Probleme::interne)?;
        let principaux = principaux(dossier, &fichiers);
        let mut visions = projecteurs_de(dossier, &fichiers);
        if visions.is_empty() {
            let apparie = self.dossier.join("vision").join(nom);
            if apparie.exists() {
                if !dossier_ordinaire(&apparie) {
                    return Err(Probleme::new(Code::DossierNonSur));
                }
                visions = projecteurs_de(&apparie, &fichiers_de(&apparie).map_err(Probleme::interne)?);
            }
        }
        if principaux.is_empty()
            && visions.is_empty()
            && fichiers.iter().all(|nom| !nom.to_lowercase().ends_with(".gguf"))
        {
            return Ok(None);
        }
        let principal = match principaux.as_slice() {
            [] => return Err(Probleme::new(Code::ModeleAbsentDuDossier)),
            [seul] => *seul,
            plusieurs => {
                Self::poser(dossier, &fichiers, plusieurs, &visions, poses);
                return Ok(None);
            }
        };
        complet(&fichiers, principal)?;
        let modele = dossier.join(principal);
        let projecteur = projecteurs::d_un_modele_seul(&nom_du_fichier(principal), &modele, &visions);
        let dit = (projecteur.is_none() && !visions.is_empty()).then(|| Probleme::new(Code::ProjecteursAuChoix));
        let (modele, projecteur) = verifier(
            Some(&json!(modele.to_string_lossy())),
            Some(&json!(projecteur.unwrap_or_default().to_string_lossy())),
        )?;
        Ok(Some((profil(modele, projecteur, nom.to_string()), dit)))
    }
}

/// Le rang et le nombre d'un morceau (`…-00001-of-00002.gguf`), et le nom du modèle sans eux. llama.cpp charge le
/// premier, qui trouve les autres à côté de lui.
fn morceau(fichier: &str) -> Option<(&str, u32, u32)> {
    let corps = fichier.get(..fichier.len().checked_sub(5)?)?;
    let (debut, nombre) = corps.rsplit_once("-of-")?;
    let (nom, rang) = debut.rsplit_once('-')?;
    let lu = |texte: &str| (texte.len() == 5).then(|| texte.parse::<u32>().ok()).flatten();
    Some((nom, lu(rang)?, lu(nombre)?))
}

/// Les projecteurs parmi les fichiers de `dossier`.
fn projecteurs_de(dossier: &Path, fichiers: &[String]) -> Vec<PathBuf> {
    fichiers
        .iter()
        .map(|nom| dossier.join(nom))
        .filter(|chemin| projecteurs::est_un_projecteur(chemin))
        .collect()
}

/// Les GGUF principaux parmi les fichiers de `dossier` : ni un projecteur, ni la suite d'un modèle en morceaux. Une
/// pièce d'un autre modèle, un modèle qui ne discute pas : seulement quand il n'y a qu'eux, pour dire ce qu'ils sont.
fn principaux<'a>(dossier: &Path, fichiers: &'a [String]) -> Vec<&'a String> {
    let mut trouves: Vec<&String> = fichiers
        .iter()
        .filter(|nom| {
            nom.to_lowercase().ends_with(".gguf")
                && !projecteurs::est_un_projecteur(&dossier.join(nom))
                && morceau(nom).is_none_or(|(base, rang, nombre)| {
                    // Sans son premier morceau, la suite parle pour lui : le modèle est dit incomplet, pas oublié.
                    rang == 1
                        || !(1..rang).any(|avant| fichiers.contains(&format!("{base}-{avant:05}-of-{nombre:05}.gguf")))
                })
        })
        .collect();
    let discute = |nom: &&String| discute(&dossier.join(nom)).is_ok() || morceau(nom).is_some();
    if trouves.iter().any(discute) {
        trouves.retain(discute);
    }
    trouves
}

/// Un modèle en morceaux les a tous, à côté de `fichier`.
fn complet(fichiers: &[String], fichier: &str) -> Result<(), Probleme> {
    let Some((base, _, nombre)) = morceau(fichier) else {
        return Ok(());
    };
    match (1..=nombre.min(1_000)).find(|rang| !fichiers.contains(&format!("{base}-{rang:05}-of-{nombre:05}.gguf"))) {
        None => Ok(()),
        Some(rang) => Err(Probleme::new(Code::MorceauDeModeleAbsent)
            .avec("rang", rang)
            .avec("nombre", nombre)),
    }
}

/// Le nom d'un LLM d'après son fichier : sans `.gguf` ni son rang de morceau, 120 caractères au plus.
fn nom_du_fichier(fichier: &str) -> String {
    let sans = crate::faits::sans_extension(fichier);
    String::from_utf16_lossy(&sans.encode_utf16().take(120).collect::<Vec<u16>>())
}

/// Les fichiers ordinaires d'un dossier, par nom.
fn fichiers_de(dossier: &Path) -> std::io::Result<Vec<String>> {
    let mut noms: Vec<String> = fs::read_dir(dossier)?
        .filter_map(Result::ok)
        .filter(|entree| entree.file_type().is_ok_and(|genre| genre.is_file()))
        .map(|entree| entree.file_name().to_string_lossy().into_owned())
        .collect();
    noms.sort();
    Ok(noms)
}

/// `plainFolder` : chaque élément du chemin est un dossier, et aucun n'est un lien.
fn dossier_ordinaire(chemin: &Path) -> bool {
    let complet = std::path::absolute(chemin).unwrap_or_else(|_| chemin.to_path_buf());
    let mut courant = PathBuf::new();
    for morceau in complet.components() {
        courant.push(morceau);
        if matches!(morceau, std::path::Component::Normal(_)) {
            match fs::symlink_metadata(&courant) {
                Ok(infos) if infos.is_dir() && !infos.file_type().is_symlink() => {}
                Ok(_) | Err(_) => return false,
            }
        }
    }
    true
}

/// Les signes dans l'ordre d'ICU (`localeCompare`), avant les chiffres puis les lettres.
const SIGNES: &str = " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$";

/// Une lettre sans son accent.
fn sans_accent(lettre: char) -> char {
    match lettre {
        'à' | 'â' | 'ä' | 'á' | 'ã' | 'å' => 'a',
        'é' | 'è' | 'ê' | 'ë' => 'e',
        'î' | 'ï' | 'í' | 'ì' => 'i',
        'ô' | 'ö' | 'ó' | 'ò' | 'õ' => 'o',
        'ù' | 'û' | 'ü' | 'ú' => 'u',
        'ç' => 'c',
        'ñ' => 'n',
        'ÿ' => 'y',
        autre => autre,
    }
}

/// L'ordre de `localeCompare` pour des noms de dossiers, à ses trois niveaux : les lettres (sans casse ni accent ;
/// les signes, puis les chiffres, puis les lettres), puis les accents, puis la casse (minuscule d'abord).
pub fn comparer_noms(un: &str, autre: &str) -> std::cmp::Ordering {
    let base = |texte: &str| -> Vec<(u8, usize, char)> {
        texte
            .chars()
            .flat_map(char::to_lowercase)
            .map(sans_accent)
            .map(|lettre| match SIGNES.find(lettre) {
                Some(rang) => (0, rang, lettre),
                None if lettre.is_numeric() => (1, 0, lettre),
                None => (2, 0, lettre),
            })
            .collect()
    };
    let accents = |texte: &str| -> Vec<bool> {
        texte
            .chars()
            .flat_map(char::to_lowercase)
            .map(|lettre| sans_accent(lettre) != lettre)
            .collect()
    };
    let casse = |texte: &str| -> Vec<bool> { texte.chars().map(char::is_uppercase).collect() };
    base(un)
        .cmp(&base(autre))
        .then_with(|| accents(un).cmp(&accents(autre)))
        .then_with(|| casse(un).cmp(&casse(autre)))
}

#[cfg(test)]
mod essais;
