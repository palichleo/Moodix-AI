//! Le travail que le moteur Python reçoit (`resolveNativeWorkflow`) : chaque réglage à sa valeur, chaque fichier
//! à son chemin, les entrées données. Ce que l'utilisateur peut changer avant une création (`editableParameters`),
//! ce que le moteur ne lit pas sans une entrée (`unreadParameters`), et le schéma de l'outil que le modèle lit
//! (`workflowSchema`, recopié au caractère près).
//!
//! Le travail s'écrit avec `axolithe_core::json::ecrire` : ses clés dans l'ordre de l'ancien serveur, ses nombres comme
//! JavaScript les écrit.

use std::path::{Path, PathBuf};

use axolithe_core::formats::{self, Taille};
use axolithe_core::json::{self, ENTIER_SUR, entier, fini, nombre, vrai};
use axolithe_core::{Code, Probleme};
use serde_json::{Map, Value, json};

use super::regles::{
    self, Politique, Spec, appele, arrondi, bornes_dites, composant_remplacant, convient, effectif, famille,
    lora_eteint, lora_intensite, objet_spec, politique_faite, remplacant, roles_seuls, spec_intensite,
};
use super::{Workflow, cles, egal_js, identifiant, liste_de, objet_de, refus, texte};
use crate::familles::Familles;
use crate::noms::nom;

/// Ce qu'une création demande d'un fichier au registre (`assets.resolve(id, { kind, family, file, encoder })`).
#[derive(Debug, Clone, Copy)]
pub struct DemandeFichier<'a> {
    pub sorte: &'a str,
    pub famille: &'a str,
    /// Le nom du fichier là où le workflow a été enregistré.
    pub fichier: Option<&'a str>,
    /// L'encodeur de texte déjà choisi, pour le tokenizer qui doit lui aller.
    pub encodeur: Option<&'a Path>,
}

/// Un fichier trouvé pour un composant.
#[derive(Debug, Clone, PartialEq)]
pub struct Trouve {
    pub chemin: PathBuf,
    /// Pris dans les dossiers des réglages, et non celui que le workflow nomme.
    pub automatique: bool,
    /// Le nombre de jetons d'un tokenizer (`inspection.vocabulary`).
    pub vocabulaire: Option<i64>,
}

/// Pourquoi un fichier n'a pas été trouvé.
#[derive(Debug)]
pub enum EchecFichier {
    /// Il n'est pas ici du tout : on peut le télécharger.
    Absent(Probleme),
    /// Il est là, et ce n'est pas le bon.
    Refuse(Probleme),
}

impl EchecFichier {
    pub fn en_probleme(self) -> Probleme {
        match self {
            EchecFichier::Absent(probleme) | EchecFichier::Refuse(probleme) => probleme,
        }
    }
}

/// Les fichiers des modèles, vus par un workflow (lib/generation-assets.mjs ; `registre::Registre` le fait).
pub trait Fichiers {
    /// Le fichier d'un identifiant, ou ce qui le remplace ici (`resolve`).
    fn resoudre(&self, id: &str, demande: DemandeFichier<'_>) -> Result<Trouve, EchecFichier>;
    /// Le fichier des dossiers des réglages qui convient à un composant que le workflow ne fixe pas (`pick`).
    fn choisir(&self, sorte: &str, famille: &str, encodeur: Option<&Path>) -> Option<Trouve>;
    /// Le nombre de jetons qu'un encodeur de texte comprend (`encoderVocabulary`), s'il se lit.
    fn vocabulaire_encodeur(&self, chemin: &Path) -> Option<i64>;
}

/// Ce qu'une création ajoute à la demande (`resolveNativeWorkflow`, ses options).
#[derive(Debug, Clone, Default)]
pub struct Options {
    /// La graine, quand elle est donnée (une reprise) ; tirée sinon.
    pub graine: Option<Value>,
    /// L'identifiant du travail ; un neuf sinon.
    pub id: Option<String>,
    /// Les fichiers déjà prêts de chaque entrée, par place.
    pub entrees: Map<String, Value>,
    /// Une entrée pas encore prête est permise (le chemin vient plus tard).
    pub entrees_a_venir: bool,
    /// La taille de la vidéo qu'une continuation prolonge.
    pub taille_source: Option<Taille>,
    /// Le format demandé, ou la taille de l'image d'où part la vidéo (`aspect`).
    pub format: Option<Aspect>,
    /// Les valeurs que l'utilisateur a changées avant de confirmer.
    pub changes: Map<String, Value>,
    /// Demandé de la main de l'utilisateur (le Studio, les boutons d'une prise) : un workflow qu'Axolithe n'a
    /// pas dans ses outils reste à lui.
    pub a_la_main: bool,
    /// Le prompt est déjà écrit en entier (par Axolithe, ou celui d'une prise refaite) : le modèle ne le réécrit pas.
    pub tel_quel: bool,
}

/// À partir de cette longueur, un prompt tapé est déjà détaillé : réécrit, il n'y gagne rien, et peut perdre un détail
/// demandé (mesuré avec Krea 2 : gagné jusqu'à 76 caractères, plus rien à 155, un tabouret perdu à 262).
const PROMPT_DETAILLE: usize = 140;

/// Le format demandé (`{ format: '9:16' }`), ou la taille dont le prendre (`aspect`).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Aspect {
    pub format: Option<String>,
    pub largeur: Option<f64>,
    pub hauteur: Option<f64>,
}

fn appeler(etiquette: &str) -> String {
    format!("« {etiquette} »")
}

/// La valeur d'un réglage dans un travail (`resolvePolicy`).
fn valeur_du_reglage(
    politique: &Spec,
    spec: &Spec,
    arguments: &Map<String, Value>,
    cle: &str,
    graine: Option<&Value>,
    etiquette: &str,
    modele: Option<&Value>,
) -> Result<Value, Probleme> {
    let donnee = arguments.contains_key(cle);
    let genre = Politique::de(Some(&Value::Object(politique.clone())));
    if genre != Some(Politique::Modele) && donnee {
        return Err(if cle == "prompt" {
            Probleme::new(Code::PromptFixe)
        } else if genre == Some(Politique::Hasard) {
            Probleme::new(Code::ReglageTire).avec("nom", nom(etiquette))
        } else {
            Probleme::new(Code::ReglageFixe).avec("nom", nom(etiquette))
        });
    }
    match genre {
        Some(Politique::Eteint) => Ok(Value::Bool(false)),
        Some(Politique::Fixe) => Ok(politique.get("value").cloned().unwrap_or(Value::Null)),
        Some(Politique::Hasard) => {
            let tiree = graine
                .cloned()
                .unwrap_or_else(|| Value::from(rand::random::<u64>() & ENTIER_SUR as u64));
            convient(Some(&tiree), spec, etiquette)?;
            Ok(tiree)
        }
        Some(Politique::Modele) | None => {
            let valeur = if donnee {
                arguments.get(cle).cloned()
            } else {
                remplacant(politique, spec, modele)
            };
            let Some(valeur) = valeur else {
                return Err(Probleme::new(Code::ReglageSansValeur).avec("nom", nom(etiquette)));
            };
            convient(Some(&valeur), &effectif(politique, spec), etiquette)?;
            Ok(valeur)
        }
    }
}

/// Les composants dans l'ordre où ils se règlent (`settled`) : un tokenizer après l'encodeur qu'il doit suivre.
pub fn dans_l_ordre<'a>(
    entrees: impl Iterator<Item = (&'a String, &'a Value)>,
    composants: &Map<String, Value>,
) -> Vec<(&'a String, &'a Value)> {
    let mut liste: Vec<_> = entrees.collect();
    liste.sort_by_key(|(role, _)| vrai(composants.get(role.as_str()).and_then(|spec| spec.get("vocabularyOf"))));
    liste
}

fn vocabulaire_de<'a>(composants: &'a Map<String, Value>, role: &str) -> Option<&'a str> {
    composants
        .get(role)
        .and_then(|spec| spec.get("vocabularyOf"))
        .and_then(Value::as_str)
}

/// Un fichier qu'on ne trouve pas du tout ici (et non trouvé mais impropre) (`absentAsset`).
pub fn absent(fichiers: &dyn Fichiers, id: &str, demande: DemandeFichier<'_>) -> bool {
    matches!(fichiers.resoudre(id, demande), Err(EchecFichier::Absent(_)))
}

/// Le fichier d'un composant requis que le workflow ne fixe pas (`unsetComponent`), pris dans les dossiers des
/// réglages ; `encodeur` : l'encodeur de texte déjà réglé.
pub fn composant_non_fixe(
    fichiers: &dyn Fichiers,
    spec: &Map<String, Value>,
    role: &str,
    famille: &str,
    encodeur: Option<&Path>,
) -> Result<Trouve, Probleme> {
    fichiers.choisir(role, famille, encodeur).ok_or_else(|| {
        let quoi = spec
            .get("label")
            .and_then(Value::as_str)
            .filter(|label| !label.is_empty())
            .map_or_else(|| role.to_string(), appeler);
        Probleme::new(Code::AucunFichierPour).avec("quoi", quoi)
    })
}

fn est_uuid(valeur: Option<&Value>) -> bool {
    let Some(texte) = valeur.and_then(Value::as_str) else {
        return false;
    };
    let octets = texte.as_bytes();
    octets.len() == 36
        && octets.iter().enumerate().all(|(rang, octet)| match rang {
            8 | 13 | 18 | 23 => *octet == b'-',
            _ => octet.is_ascii_hexdigit(),
        })
}

fn entier_dans(valeur: Option<&Value>, bas: i64, haut: i64) -> bool {
    entier(valeur).is_some_and(|n| (bas..=haut).contains(&n))
}

fn place_de<'a>(workflow: &'a Workflow, entree: Option<&Value>) -> Option<&'a Map<String, Value>> {
    workflow
        .places()
        .iter()
        .filter_map(Value::as_object)
        .find(|place| entree.is_some_and(|entree| place.get("id") == Some(entree)))
}

/// Les entrées données à un workflow (`nativeWorkflowReferences`), vérifiées contre ses places.
pub fn entrees_demandees(workflow: &Workflow, arguments: &Value, familles: &Familles) -> Result<Vec<Value>, Probleme> {
    let Some(arguments) = arguments.as_object() else {
        return Err(refus("Workflow arguments must be an object"));
    };
    let donnees = match arguments.get("references") {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Array(liste)) if liste.len() <= 64 => liste.clone(),
        Some(_) => return Err(refus("References must be an array of at most 64 assignments")),
    };
    let roles = famille(familles, workflow.pipeline()).map(|m| objet_de(m.get("roles")))?;
    let mut vues: Vec<Value> = Vec::new();
    for donnee in &donnees {
        let objet = cles(
            Some(donnee),
            &[
                "input",
                "image",
                "resource_id",
                "frame",
                "output_id",
                "output_index",
                "output_conversation",
            ],
            "reference source",
        )?;
        let entree = objet.get("input");
        let place = place_de(workflow, entree);
        if place.is_none() || entree.is_some_and(|entree| vues.iter().any(|vue| egal_js(vue, entree))) {
            return Err(refus("Select distinct declared reference inputs"));
        }
        if let Some(entree) = entree {
            vues.push(entree.clone());
        }
        let sources = ["image", "resource_id", "output_id"]
            .iter()
            .filter(|cle| objet.contains_key(**cle))
            .count();
        if sources != 1 {
            return Err(refus(
                "Each reference requires exactly one image, resource_id or output_id source",
            ));
        }
        let role = place
            .and_then(|place| place.get("role"))
            .and_then(Value::as_str)
            .unwrap_or_default();
        let video = roles.get(role).and_then(|r| r.get("media")).and_then(Value::as_str) == Some("video");
        if objet.contains_key("output_id") {
            if !est_uuid(objet.get("output_id"))
                || objet.contains_key("frame")
                || (objet.contains_key("output_index") && !entier_dans(objet.get("output_index"), 0, 255))
                || (objet.contains_key("output_conversation") && !est_uuid(objet.get("output_conversation")))
            {
                return Err(refus("Invalid output video reference"));
            }
            continue;
        }
        if objet.contains_key("output_conversation") {
            return Err(refus("A conversation goes only with an output"));
        }
        if objet.contains_key("output_index") || (video && (objet.contains_key("image") || objet.contains_key("frame")))
        {
            return Err(refus("A video slot requires an original video resource or output"));
        }
        if objet.contains_key("image") {
            if !entier_dans(objet.get("image"), 0, 6399) || objet.contains_key("frame") {
                return Err(refus("Invalid reference image index"));
            }
        } else if !est_uuid(objet.get("resource_id"))
            || (objet.contains_key("frame") && !entier_dans(objet.get("frame"), 0, 2))
        {
            return Err(refus("Invalid resource reference or frame"));
        }
    }
    for place in workflow.places().iter().filter_map(Value::as_object) {
        let requise = place.get("required") == Some(&Value::Bool(true));
        let id = place.get("id").unwrap_or(&Value::Null);
        if requise && !vues.iter().any(|vue| egal_js(vue, id)) {
            let dit = place
                .get("name")
                .filter(|n| !n.is_null())
                .or(place.get("id"))
                .and_then(Value::as_str)
                .unwrap_or_default();
            return Err(Probleme::new(Code::EntreeObligatoire).avec("nom", dit));
        }
    }
    Ok(donnees)
}

/// Les réglages que le moteur ne lit pas avec ces entrées (`unreadParameters`, `onlyWith` de la famille), chacun avec
/// la valeur qu'un travail a vraiment (`otherwise`), ou rien quand il n'en a pas. `entrees` : par place (`input`).
pub fn reglages_non_lus(
    workflow: &Workflow,
    entrees: &[Value],
    familles: &Familles,
) -> Result<Vec<(String, Option<Value>)>, Probleme> {
    let manifeste = famille(familles, workflow.pipeline())?;
    let donnes: Vec<&str> = entrees
        .iter()
        .filter_map(|entree| place_de(workflow, entree.get("input")))
        .filter_map(|place| place.get("role").and_then(Value::as_str))
        .collect();
    let mut non_lus = Vec::new();
    for (nom, spec) in objet_de(manifeste.get("parameters")) {
        let spec = objet_de(Some(spec));
        if vrai(spec.get("onlyWith")) && !roles_seuls(spec).iter().any(|role| donnes.contains(role)) {
            let sinon = spec.get("onlyWith").and_then(|seul| seul.get("otherwise")).cloned();
            non_lus.push((nom.clone(), sinon));
        }
    }
    Ok(non_lus)
}

/// La place d'un LoRA dont dépendent les entrées de sujet d'un workflow (`referenceLora`) : le premier laissé au
/// modèle, dans un workflow qui prend de telles entrées. Il n'est pas un réglage : allumé exactement quand une
/// de ces entrées est donnée ; ni l'utilisateur ni le modèle ne le voient.
pub fn lora_des_sujets(workflow: &Workflow, familles: &Familles) -> Option<usize> {
    let roles = objet_de(famille(familles, workflow.pipeline()).ok()?.get("roles"));
    let prend = workflow.places().iter().any(|place| {
        let role = place.get("role").and_then(Value::as_str).unwrap_or_default();
        vrai(roles.get(role).and_then(|spec| spec.get("requiresLora")))
    });
    if !prend {
        return None;
    }
    workflow
        .loras()
        .iter()
        .position(|lora| Politique::de(lora.get("enabled")) == Some(Politique::Modele))
}

/// La taille nette du format le plus proche de `aspect`, la plus proche de `points`, que le modèle prend
/// (`sizeInFormat`) ; rien quand aucun format n'est proche.
pub fn taille_dans_le_format(
    aspect: &Aspect,
    points: f64,
    largeur: Option<&Value>,
    hauteur: Option<&Value>,
    famille: Option<&str>,
) -> Option<Taille> {
    let (l, h) = (aspect.largeur.unwrap_or(f64::NAN), aspect.hauteur.unwrap_or(f64::NAN));
    let format = aspect
        .format
        .as_deref()
        .and_then(formats::format_nomme)
        .or_else(|| formats::format_de(l, h))
        .or_else(|| {
            if !(l > 0.0 && h > 0.0) {
                return None;
            }
            // Un rapport rare (un panorama) : le format le plus proche, sauf s'il est loin.
            let distance = |format: &formats::Format| (l / h / format.rapport).ln().abs();
            let proche = formats::FORMATS.iter().reduce(|meilleur, format| {
                if distance(format) < distance(meilleur) {
                    format
                } else {
                    meilleur
                }
            })?;
            (distance(proche) < 1.25_f64.ln()).then_some(proche)
        })?;
    formats::taille_la_plus_proche(&formats::tailles_pour(format, largeur, hauteur, famille), points)
}

const ETAPES: [&str; 3] = ["prompt", "stage", "expandPrompt"];

/// Les réglages qu'on peut changer avant de confirmer (`editableParameters`), avec les bornes qui s'appliquent.
/// `entrees` : celles de la proposition quand elle les dit ; un réglage lu avec une entrée absente n'est pas à
/// changer.
pub fn reglages_modifiables(
    workflow: &Workflow,
    parametres: &Map<String, Value>,
    continuation: bool,
    entrees: Option<&[Value]>,
    familles: &Familles,
) -> Result<Vec<Map<String, Value>>, Probleme> {
    let manifeste = famille(familles, workflow.pipeline())?;
    let specs = objet_de(manifeste.get("parameters"));
    let profils: Vec<&String> = workflow
        .profils()
        .map(|profils| {
            profils
                .values()
                .flat_map(|profil| objet_de(profil.get("parameters")).keys())
                .collect()
        })
        .unwrap_or_default();
    // Un personnage mis dans une vidéo : la vidéo faite a la forme de celle qu'elle suit.
    let suit = liste_de(manifeste.get("tasks"))
        .iter()
        .any(|tache| tache.as_str() == Some("replace_character"));
    let non_lus = match entrees {
        Some(entrees) => reglages_non_lus(workflow, entrees, familles)?,
        None => Vec::new(),
    };
    let mut liste = Vec::new();
    for (cle, valeur) in parametres {
        let Some(spec_famille) = specs.get(cle).filter(|s| vrai(Some(s))) else {
            continue;
        };
        let spec_famille = objet_de(Some(spec_famille));
        let politique = workflow.parametres().get(cle).and_then(Value::as_object);
        if ETAPES.contains(&cle.as_str())
            || vrai(spec_famille.get("unused"))
            || non_lus.iter().any(|(nom, _)| nom == cle)
            || !(politique.is_some() || profils.contains(&cle))
            || politique.is_some_and(|p| p.get("policy").and_then(Value::as_str) == Some("off"))
        {
            continue;
        }
        let spec = match politique {
            Some(politique) => effectif(politique, spec_famille),
            None => spec_famille.clone(),
        };
        let mut element = Map::new();
        element.insert("key".into(), Value::String(cle.clone()));
        element.insert("value".into(), valeur.clone());
        if let Some(genre) = spec.get("type") {
            element.insert("type".into(), genre.clone());
        }
        for borne in ["min", "max", "maxLength", "multipleOf", "choices", "note"] {
            if let Some(valeur) = spec.get(borne) {
                element.insert(borne.into(), valeur.clone());
            }
        }
        // Ce que l'éditeur dit du réglage (`help`) est dit ici aussi.
        if !element.contains_key("note")
            && let Some(aide) = spec.get("help").filter(|aide| vrai(Some(aide)))
        {
            element.insert("note".into(), aide.clone());
        }
        if vrai(spec.get("exclusiveMin")) {
            element.insert("exclusiveMin".into(), Value::Bool(true));
        }
        let cote = cle == "width" || cle == "height";
        if continuation && cote {
            element.insert(
                "locked".into(),
                Value::String(Probleme::new(Code::ContinuationGardeTaille).texte()),
            );
        } else if suit && cote {
            element.insert(
                "locked".into(),
                Value::String(Probleme::new(Code::VideoPrendForme).texte()),
            );
            element.insert("follows".into(), Value::Bool(true));
        }
        liste.push(element);
    }
    Ok(liste)
}

/// Le chemin réel d'un fichier, comme `fs.realpath` le donne (sans le préfixe `\\?\` de Windows).
pub fn chemin_reel(chemin: &Path) -> std::io::Result<PathBuf> {
    let reel = std::fs::canonicalize(chemin)?;
    Ok(sans_prefixe(reel))
}

#[cfg(windows)]
fn sans_prefixe(chemin: PathBuf) -> PathBuf {
    let texte = chemin.to_string_lossy();
    if let Some(reste) = texte.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{reste}"));
    }
    match texte.strip_prefix(r"\\?\") {
        Some(reste) => PathBuf::from(reste),
        None => chemin,
    }
}

#[cfg(not(windows))]
fn sans_prefixe(chemin: PathBuf) -> PathBuf {
    chemin
}

fn chemin_texte(chemin: &Path) -> Value {
    Value::String(chemin.to_string_lossy().into_owned())
}

/// Le travail que le moteur reçoit pour ce workflow et ces arguments (`resolveNativeWorkflow`).
pub fn travail(
    entree: &Value,
    arguments: &Value,
    fichiers: &dyn Fichiers,
    options: &Options,
    familles: &Familles,
) -> Result<Value, Probleme> {
    let workflow = regles::verifier(entree, familles)?;
    let arguments_valeur = json::normaliser(arguments.clone());
    let manifeste = famille(familles, workflow.pipeline())?;
    if workflow.import_draft().is_some() {
        return Err(Probleme::new(Code::WorkflowBrouillon));
    }
    if !workflow.active() && !options.a_la_main {
        return Err(Probleme::new(Code::WorkflowNonPropose).avec("nom", workflow.nom()));
    }
    let specs = objet_de(manifeste.get("parameters"));
    let facultatifs = objet_de(workflow.objet().get("optional"));
    let video = workflow.media() == "video";
    let mut permises: Vec<&str> = vec!["workflow_id"];
    permises.extend(workflow.parametres().keys().map(String::as_str));
    permises.extend(facultatifs.keys().map(String::as_str));
    permises.extend(["components", "loras", "references"]);
    if video {
        permises.extend(["intention", "reuse_output"]);
    }
    let arguments = cles(Some(&arguments_valeur), &permises, "workflow arguments")?;
    if arguments
        .get("workflow_id")
        .is_some_and(|id| id.as_str() != Some(workflow.id()))
    {
        return Err(refus("workflow_id does not match the selected workflow"));
    }
    if video {
        texte(arguments.get("intention"), 2000, "Video intention", true)?;
    }
    if arguments.get("reuse_output").is_some_and(|r| !est_uuid(Some(r))) {
        return Err(refus("Invalid reuse_output"));
    }
    let id_du_travail = options.id.clone().unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    identifiant(Some(&Value::String(id_du_travail.clone())), "job id")?;
    let mut parametres = objet_de(manifeste.get("implicitParameters")).clone();
    for (nom_reglage, politique) in workflow.parametres() {
        let valeur = valeur_du_reglage(
            objet_de(Some(politique)),
            objet_de(specs.get(nom_reglage)),
            arguments,
            nom_reglage,
            options.graine.as_ref(),
            nom_reglage,
            manifeste
                .get("template")
                .and_then(|m| m.get("parameters"))
                .and_then(|p| p.get(nom_reglage)),
        )?;
        parametres.insert(nom_reglage.clone(), valeur);
    }
    // Ses entrées facultatives : données, vérifiées dans ce que le workflow permet, et envoyées ; pas données,
    // absentes du travail, qui est alors celui d'avant qu'elles n'existent. Une largeur va avec sa hauteur.
    for (nom_reglage, spec) in facultatifs {
        if let Some(valeur) = arguments.get(nom_reglage) {
            convient(
                Some(valeur),
                &effectif(objet_de(Some(spec)), objet_de(specs.get(nom_reglage))),
                nom_reglage,
            )?;
            parametres.insert(nom_reglage.clone(), valeur.clone());
        }
    }
    if facultatifs.contains_key("width")
        && facultatifs.contains_key("height")
        && arguments.contains_key("width") != arguments.contains_key("height")
    {
        return Err(Probleme::new(Code::LargeurEtHauteur));
    }
    let demandees = entrees_demandees(&workflow, &arguments_valeur, familles)?;
    // Un prompt n'est enrichi qu'une fois, et seulement pour créer : une image à modifier garde les mots de l'utilisateur.
    if vrai(parametres.get("expandPrompt")) {
        let long = parametres
            .get("prompt")
            .and_then(Value::as_str)
            .is_some_and(|prompt| prompt.trim().chars().count() >= PROMPT_DETAILLE);
        if options.tel_quel || long || !demandees.is_empty() {
            parametres.insert("expandPrompt".into(), Value::Bool(false));
        }
    }
    if !vrai(parametres.get("expandPrompt"))
        && let Some(modele) = workflow.objet().get("promptTemplate").and_then(Value::as_str)
        && !modele.is_empty()
    {
        let prompt = match parametres.get("prompt") {
            Some(Value::String(texte)) => texte.clone(),
            Some(autre) => json::ecrire(autre),
            None => "undefined".into(),
        };
        let fait = modele.replacen("{{prompt}}", &prompt, 1);
        parametres.insert("prompt".into(), Value::String(fait));
        convient(
            parametres.get("prompt"),
            objet_de(specs.get("prompt")),
            "Templated prompt",
        )?;
    }
    if let Some(profils) = workflow.profils()
        && let Some(etape) = parametres.get("stage").filter(|e| vrai(Some(e))).cloned()
    {
        let Some(profil) = etape
            .as_str()
            .and_then(|etape| profils.get(etape))
            .filter(|p| vrai(Some(p)))
        else {
            return Err(refus("Select an available draft/final profile"));
        };
        // Une valeur que le modèle pouvait choisir et a choisie (une durée) passe avant le profil.
        for (cle, valeur) in objet_de(profil.get("parameters")) {
            let choisie =
                arguments.contains_key(cle) && Politique::de(workflow.parametres().get(cle)) == Some(Politique::Modele);
            if !choisie {
                parametres.insert(cle.clone(), valeur.clone());
            }
        }
    }
    let selections = match arguments.get("components") {
        None | Some(Value::Null) => Map::new(),
        Some(_) => cles(
            arguments.get("components"),
            &workflow.composants().keys().map(String::as_str).collect::<Vec<_>>(),
            "component arguments",
        )?
        .clone(),
    };
    let specs_composants = objet_de(manifeste.get("components"));
    let pipeline = workflow.pipeline();
    let mut composants = Map::new();
    let mut chemins: Vec<(String, PathBuf)> = Vec::new();
    let chemin_de = |chemins: &[(String, PathBuf)], role: Option<&str>| -> Option<PathBuf> {
        role.and_then(|role| {
            chemins
                .iter()
                .find(|(sien, _)| sien == role)
                .map(|(_, chemin)| chemin.clone())
        })
    };
    for (role, politique) in dans_l_ordre(workflow.composants().iter(), specs_composants) {
        let spec = objet_de(specs_composants.get(role));
        let etiquette = appeler(
            spec.get("label")
                .and_then(Value::as_str)
                .filter(|label| !label.is_empty())
                .unwrap_or(role),
        );
        let politique = objet_de(Some(politique));
        let fixe = politique.get("policy").and_then(Value::as_str) == Some("fixed");
        if fixe && selections.contains_key(role) {
            return Err(Probleme::new(Code::FichierFixe).avec("quoi", etiquette));
        }
        let id = if fixe {
            politique.get("asset").and_then(Value::as_str).map(str::to_string)
        } else {
            match selections.get(role).filter(|choix| !choix.is_null()) {
                Some(choix) => Some(choix.as_str().map_or_else(|| choix.to_string(), str::to_string)),
                None => composant_remplacant(politique).map(str::to_string),
            }
        };
        let Some(id) = id else {
            return Err(Probleme::new(Code::AucunFichierParDefaut).avec("quoi", etiquette));
        };
        if !fixe
            && !liste_de(politique.get("choices"))
                .iter()
                .any(|choix| choix.as_str() == Some(id.as_str()))
        {
            return Err(Probleme::new(Code::FichierNonAutorise).avec("quoi", etiquette));
        }
        let encodeur = chemin_de(&chemins, vocabulaire_de(specs_composants, role));
        let demande = DemandeFichier {
            sorte: role,
            famille: pipeline,
            fichier: politique.get("file").and_then(Value::as_str),
            encodeur: encodeur.as_deref(),
        };
        // Un workflow livré peut nommer un fichier facultatif que cette installation n'a pas (le latent upscaler
        // de LTX) : la famille fait alors sans.
        let requis = spec.get("required") == Some(&Value::Bool(true));
        if !requis && absent(fichiers, &id, demande) {
            continue;
        }
        let trouve = fichiers.resoudre(&id, demande).map_err(EchecFichier::en_probleme)?;
        composants.insert(role.clone(), chemin_texte(&trouve.chemin));
        chemins.push((role.clone(), trouve.chemin));
    }
    // Un composant requis que le workflow ne fixe pas : les dossiers des réglages en répondent.
    for (role, spec) in dans_l_ordre(specs_composants.iter(), specs_composants) {
        let spec = objet_de(Some(spec));
        if spec.get("required") != Some(&Value::Bool(true)) || workflow.composants().contains_key(role) {
            continue;
        }
        let encodeur = chemin_de(&chemins, vocabulaire_de(specs_composants, role));
        let trouve = composant_non_fixe(fichiers, spec, role, pipeline, encodeur.as_deref())?;
        composants.insert(role.clone(), chemin_texte(&trouve.chemin));
        chemins.push((role.clone(), trouve.chemin));
    }
    let ids_loras: Vec<&str> = workflow
        .loras()
        .iter()
        .filter_map(|lora| lora.get("id").and_then(Value::as_str))
        .collect();
    let arguments_loras = match arguments.get("loras") {
        None | Some(Value::Null) => Map::new(),
        Some(_) => cles(arguments.get("loras"), &ids_loras, "LoRA arguments")?.clone(),
    };
    // Des entrées ne marchent qu'avec leur LoRA (les images de sujet de LTX) : en donner une l'allume, et lui
    // seul. L'utilisateur donne une image, pas un réglage, et le modèle non plus.
    let roles = objet_de(manifeste.get("roles"));
    let dependante = demandees
        .iter()
        .filter_map(|entree| place_de(&workflow, entree.get("input")))
        .filter_map(|place| place.get("role").and_then(Value::as_str))
        .filter_map(|role| roles.get(role))
        .find(|role| vrai(role.get("requiresLora")));
    let liee = lora_des_sujets(&workflow, familles);
    let spec_force = spec_intensite(manifeste);
    let booleen = objet_spec(json!({ "type": "boolean" }));
    let mut loras = Vec::new();
    for (rang, lora) in workflow.loras().iter().enumerate() {
        let lora = objet_de(Some(lora));
        let id = lora.get("id").and_then(Value::as_str).unwrap_or_default();
        let selection = match arguments_loras.get(id) {
            None | Some(Value::Null) => Map::new(),
            Some(selection) => cles(
                Some(selection),
                &["enabled", "strength"],
                &format!("LoRA {id} arguments"),
            )?
            .clone(),
        };
        let appele = appele(lora);
        let intensite_de = |donnee: &Map<String, Value>| {
            valeur_du_reglage(
                objet_de(lora.get("strength")),
                &spec_force,
                donnee,
                "strength",
                None,
                &format!("Intensité {appele}"),
                Some(&lora_intensite()),
            )
        };
        let demande = DemandeFichier {
            sorte: "lora",
            famille: pipeline,
            fichier: lora.get("file").and_then(Value::as_str),
            encodeur: None,
        };
        let asset = lora.get("asset").and_then(Value::as_str).unwrap_or_default();
        if liee == Some(rang) {
            if dependante.is_some() {
                let chemin = fichiers
                    .resoudre(asset, demande)
                    .map_err(EchecFichier::en_probleme)?
                    .chemin;
                loras.push(json!({ "id": id, "path": chemin_texte(&chemin), "strength": intensite_de(&Map::new())? }));
            }
            continue;
        }
        let active = valeur_du_reglage(
            objet_de(lora.get("enabled")),
            &booleen,
            &selection,
            "enabled",
            None,
            &format!("Activation {appele}"),
            Some(&lora_eteint()),
        )?;
        if !vrai(Some(&active)) && selection.contains_key("strength") {
            return Err(Probleme::new(Code::LoraNonActive).avec("lora", appele));
        }
        if vrai(Some(&active)) {
            let intensite = intensite_de(&selection)?;
            let chemin = fichiers
                .resoudre(asset, demande)
                .map_err(EchecFichier::en_probleme)?
                .chemin;
            loras.push(json!({ "id": id, "path": chemin_texte(&chemin), "strength": intensite }));
        }
    }
    if let Some(dependante) = dependante
        && loras.is_empty()
    {
        let quoi = dependante
            .get("label")
            .and_then(Value::as_str)
            .unwrap_or("undefined")
            .to_lowercase();
        return Err(Probleme::new(Code::LoraNecessaire)
            .avec("nom", workflow.nom())
            .avec("quoi", quoi));
    }
    // Une continuation garde la taille de sa vidéo source (quoi que dise le profil) : la fin de la source est
    // encodée sur les premières images latentes de la nouvelle fenêtre, à la même grille.
    let continuation = demandees.iter().any(|entree| {
        place_de(&workflow, entree.get("input"))
            .and_then(|place| place.get("role"))
            .and_then(Value::as_str)
            == Some("source_video")
    });
    if let Some(source) = options.taille_source
        && continuation
        && vrai(specs.get("width"))
        && vrai(specs.get("height"))
    {
        let (largeur, hauteur) = (Value::from(source.largeur), Value::from(source.hauteur));
        convient(Some(&largeur), objet_de(specs.get("width")), "width")
            .and_then(|()| convient(Some(&hauteur), objet_de(specs.get("height")), "height"))
            .map_err(|refus| {
                let raison = refus.texte();
                Probleme::new(Code::ContinuationTaille)
                    .avec("largeur", source.largeur)
                    .avec("hauteur", source.hauteur)
                    .avec("nom", workflow.nom())
                    .avec("raison", raison.strip_suffix('.').unwrap_or(&raison))
            })?;
        parametres.insert("width".into(), largeur);
        parametres.insert("height".into(), hauteur);
    }
    // Une taille que le workflow fixe prend le format demandé, ou celui de l'image d'où part la vidéo, à l'échelle
    // de son profil : une image en portrait n'est pas animée en paysage.
    if let Some(aspect) = &options.format
        && !continuation
        && !arguments.contains_key("width")
        && !arguments.contains_key("height")
        && let (Some(largeur), Some(hauteur)) = (entier(parametres.get("width")), entier(parametres.get("height")))
        && let Some(taille) = taille_dans_le_format(
            aspect,
            (largeur * hauteur) as f64,
            specs.get("width"),
            specs.get("height"),
            Some(pipeline),
        )
    {
        parametres.insert("width".into(), Value::from(taille.largeur));
        parametres.insert("height".into(), Value::from(taille.hauteur));
    }
    // Une continuation refait son recouvrement avec la source : à la longueur de son profil un brouillon court
    // n'ajouterait presque rien. Sauf longueur choisie, elle ajoute un clip de la longueur du profil.
    if continuation
        && Politique::de(workflow.parametres().get("frames")) == Some(Politique::Modele)
        && !arguments.contains_key("frames")
        && let (Some(images), Some(recouvrement)) = (
            entier(parametres.get("frames")),
            entier(parametres.get("overlap_frames")),
        )
    {
        let spec = effectif(
            objet_de(workflow.parametres().get("frames")),
            objet_de(specs.get("frames")),
        );
        let voulu = (images + recouvrement) as f64;
        let choix: Vec<Value> = match spec.get("choices").filter(|c| vrai(Some(c))) {
            Some(choix) => liste_de(Some(choix)).to_vec(),
            None => {
                let pas = fini(spec.get("multipleOf")).filter(|p| *p != 0.0).unwrap_or(1.0);
                let bas = fini(spec.get("min")).unwrap_or(1.0);
                let haut = fini(spec.get("max")).unwrap_or(f64::INFINITY);
                vec![nombre(haut.min(bas.max(arrondi(voulu / pas) * pas)))]
            }
        };
        if let Some(premier) = choix.first() {
            let ecart = |v: &Value| (v.as_f64().unwrap_or(f64::NAN) - voulu).abs();
            let pres = choix.iter().skip(1).fold(
                premier,
                |meilleur, un| {
                    if ecart(un) < ecart(meilleur) { un } else { meilleur }
                },
            );
            parametres.insert("frames".into(), pres.clone());
        }
    }
    // Les valeurs que l'utilisateur a changées en confirmant : il peut changer aussi un réglage « Fixe » (les
    // politiques tiennent le modèle, pas l'utilisateur), dans les bornes du workflow.
    let non_lus = reglages_non_lus(&workflow, &demandees, familles)?;
    let modifiables = reglages_modifiables(&workflow, &parametres, continuation, None, familles)?;
    for (cle, valeur) in &options.changes {
        let valeur = json::normaliser(valeur.clone());
        // Ce que la famille dit inutilisé, et un réglage dont l'entrée n'est pas là : un changement gardé d'une prise
        // précédente est laissé de côté, pas refusé.
        let inutile =
            vrai(specs.get(cle).and_then(|spec| spec.get("unused"))) || non_lus.iter().any(|(nom, _)| nom == cle);
        if inutile && workflow.parametres().contains_key(cle) {
            continue;
        }
        let Some(element) = modifiables
            .iter()
            .find(|element| element.get("key").and_then(Value::as_str) == Some(cle.as_str()))
        else {
            return Err(refus(format!("{cle} cannot be edited in this workflow")));
        };
        if let Some(verrou) = element.get("locked") {
            return Err(refus(verrou.as_str().unwrap_or_default()));
        }
        if let Some(n) = fini(Some(&valeur)) {
            let hors = fini(element.get("min")).is_some_and(|min| n < min)
                || fini(element.get("max")).is_some_and(|max| n > max);
            if hors {
                return Err(bornes_dites(element, nom(cle)));
            }
        }
        convient(Some(&valeur), element, cle)?;
        parametres.insert(cle.clone(), valeur);
    }
    // Sans cette entrée, le travail dit la valeur avec laquelle il est vraiment fait (du bruit pur, un débruitage
    // de 1) ; un réglage sans telle valeur sort du travail.
    for (nom_reglage, valeur) in non_lus {
        if !parametres.contains_key(&nom_reglage) {
            continue;
        }
        match valeur {
            None => {
                parametres.shift_remove(&nom_reglage);
            }
            Some(valeur) => {
                parametres.insert(nom_reglage, valeur);
            }
        }
    }
    let ids_places: Vec<&str> = workflow
        .places()
        .iter()
        .filter_map(|place| place.get("id").and_then(Value::as_str))
        .collect();
    cles(
        Some(&Value::Object(options.entrees.clone())),
        &ids_places,
        "staged references",
    )?;
    let mut entrees = Vec::new();
    for demandee in &demandees {
        let Some(place) = place_de(&workflow, demandee.get("input")) else {
            continue;
        };
        let id = place.get("id").and_then(Value::as_str).unwrap_or_default();
        let role = place.get("role").cloned().unwrap_or(Value::Null);
        let source = options.entrees.get(id);
        if source.is_none() && options.entrees_a_venir {
            entrees.push(json!({ "input": id, "role": role, "path": null }));
            continue;
        }
        let Some(source) = source
            .and_then(Value::as_str)
            .map(Path::new)
            .filter(|chemin| chemin.is_absolute())
        else {
            return Err(refus(format!("A staged absolute local reference is required for {id}")));
        };
        let chemin = chemin_reel(source).map_err(Probleme::interne)?;
        if !std::fs::symlink_metadata(&chemin).is_ok_and(|infos| infos.is_file()) {
            return Err(refus(format!("Reference {id} must be a regular local file")));
        }
        entrees.push(json!({ "input": id, "role": role, "path": chemin_texte(&chemin) }));
    }
    let mut travail = Map::new();
    travail.insert("schemaVersion".into(), json!(1));
    travail.insert("id".into(), Value::String(id_du_travail));
    travail.insert("pipeline".into(), Value::String(pipeline.to_string()));
    travail.insert("mediaType".into(), Value::String(workflow.media().to_string()));
    travail.insert("workflowId".into(), Value::String(workflow.id().to_string()));
    travail.insert("workflowDigest".into(), Value::String(workflow.empreinte().to_string()));
    let enrichi = vrai(parametres.get("expandPrompt"));
    travail.insert("parameters".into(), Value::Object(parametres));
    travail.insert("components".into(), Value::Object(composants));
    travail.insert("loras".into(), Value::Array(loras));
    travail.insert("references".into(), Value::Array(entrees));
    if enrichi {
        let enrichissement = workflow.objet().get("promptExpansion").cloned();
        // `structuredClone(undefined)` : la clé est écrite sans valeur, JSON.stringify l'omet.
        if let Some(enrichissement) = enrichissement {
            travail.insert("promptExpansion".into(), enrichissement);
        }
    }
    Ok(Value::Object(travail))
}

/// Le schéma JSON d'un réglage laissé au modèle (`policySchema`).
pub fn schema_du_reglage(politique: &Spec, spec: &Spec) -> Value {
    let pris = effectif(politique, spec);
    let mut schema = Map::new();
    if let Some(genre) = spec.get("type") {
        schema.insert("type".into(), genre.clone());
    }
    if let Some(min) = pris.get("min") {
        let cle = if vrai(pris.get("exclusiveMin")) {
            "exclusiveMinimum"
        } else {
            "minimum"
        };
        schema.insert(cle.into(), min.clone());
    }
    if let Some(max) = pris.get("max") {
        schema.insert("maximum".into(), max.clone());
    }
    if let Some(longueur) = pris.get("maxLength") {
        schema.insert("maxLength".into(), longueur.clone());
    }
    if vrai(pris.get("nonempty")) {
        schema.insert("minLength".into(), json!(1));
    }
    if let Some(pas) = pris.get("multipleOf").filter(|pas| vrai(Some(pas))) {
        schema.insert("multipleOf".into(), pas.clone());
    }
    if let Some(choix) = pris.get("choices").filter(|c| vrai(Some(c))) {
        schema.insert("enum".into(), choix.clone());
    }
    if let Some(description) = politique.get("description").filter(|d| vrai(Some(d))) {
        schema.insert("description".into(), description.clone());
    }
    if let Some(defaut) = politique.get("default") {
        schema.insert("default".into(), defaut.clone());
    }
    Value::Object(schema)
}

/// Les places d'un workflow telles que l'outil les décrit (`nativeWorkflowImageInputs`).
pub fn places_decrites(workflow: &Workflow) -> Vec<Value> {
    workflow
        .places()
        .iter()
        .map(|place| {
            let mut place = objet_de(Some(place)).clone();
            let nom = place.get("name").filter(|n| !n.is_null()).or(place.get("id")).cloned();
            place.insert("name".into(), nom.unwrap_or(Value::Null));
            let description = place.get("description").filter(|d| !d.is_null()).cloned();
            place.insert("description".into(), description.unwrap_or_else(|| json!("")));
            Value::Object(place)
        })
        .collect()
}

/// Le schéma de l'outil d'un workflow, lu par le modèle (`workflowSchema`).
pub fn schema(workflow: &Workflow, familles: &Familles) -> Result<Value, Probleme> {
    let manifeste = famille(familles, workflow.pipeline())?;
    let specs = objet_de(manifeste.get("parameters"));
    let mut proprietes = Map::new();
    proprietes.insert(
        "workflow_id".into(),
        json!({ "type": "string", "enum": [workflow.id()] }),
    );
    let mut requis = vec![json!("workflow_id")];
    // Ce qui est fait quand rien n'est donné est dit comme le défaut : requis seulement quand rien n'en tient lieu.
    for (nom_reglage, politique) in workflow.parametres() {
        if Politique::de(Some(politique)) != Some(Politique::Modele) {
            continue;
        }
        let faite = politique_faite(workflow, nom_reglage, familles).unwrap_or_default();
        proprietes.insert(
            nom_reglage.clone(),
            schema_du_reglage(&faite, objet_de(specs.get(nom_reglage))),
        );
        if !faite.contains_key("default") {
            requis.push(json!(nom_reglage));
        }
    }
    let liee = lora_des_sujets(workflow, familles);
    let spec_force = spec_intensite(manifeste);
    let booleen = objet_spec(json!({ "type": "boolean" }));
    let mut loras = Map::new();
    for (rang, lora) in workflow.loras().iter().enumerate() {
        if liee == Some(rang) {
            continue;
        }
        let lora = objet_de(Some(lora));
        let active = lora.get("enabled");
        match Politique::de(active) {
            Some(Politique::Eteint) => continue,
            Some(Politique::Fixe) if !vrai(active.and_then(|a| a.get("value"))) => continue,
            Some(Politique::Fixe | Politique::Modele | Politique::Hasard) | None => {}
        }
        let fait = regles::lora_fait(lora, manifeste);
        let mut ecrivables = Map::new();
        if Politique::de(lora.get("enabled")) == Some(Politique::Modele) {
            ecrivables.insert(
                "enabled".into(),
                schema_du_reglage(objet_de(fait.get("enabled")), &booleen),
            );
        }
        if Politique::de(lora.get("strength")) == Some(Politique::Modele) {
            ecrivables.insert(
                "strength".into(),
                schema_du_reglage(objet_de(fait.get("strength")), &spec_force),
            );
        }
        if !ecrivables.is_empty() {
            let mut entree = Map::new();
            entree.insert("type".into(), json!("object"));
            entree.insert("properties".into(), Value::Object(ecrivables));
            entree.insert("additionalProperties".into(), json!(false));
            if let Some(description) = lora.get("description") {
                entree.insert("description".into(), description.clone());
            }
            let id = lora.get("id").and_then(Value::as_str).unwrap_or_default();
            loras.insert(id.to_string(), Value::Object(entree));
        }
    }
    if !loras.is_empty() {
        proprietes.insert(
            "loras".into(),
            json!({ "type": "object", "properties": loras, "additionalProperties": false }),
        );
    }
    let places = workflow.places();
    if !places.is_empty() {
        let ids: Vec<Value> = places.iter().filter_map(|place| place.get("id").cloned()).collect();
        let mut champs = Map::new();
        champs.insert("input".into(), json!({ "type": "string", "enum": ids }));
        champs.insert(
            "image".into(),
            json!({ "type": "integer", "minimum": 0, "maximum": 6399 }),
        );
        champs.insert("resource_id".into(), json!({ "type": "string" }));
        champs.insert("frame".into(), json!({ "type": "integer", "minimum": 0, "maximum": 2 }));
        if places
            .iter()
            .any(|place| place.get("role").and_then(Value::as_str) == Some("source_video"))
        {
            champs.insert(
                "output_id".into(),
                json!({
                    "type": "string",
                    "description": "ID of a native video output in this conversation; uses its original file for continuation."
                }),
            );
            champs.insert(
                "output_index".into(),
                json!({ "type": "integer", "minimum": 0, "maximum": 255 }),
            );
        }
        proprietes.insert(
            "references".into(),
            json!({
                "type": "array",
                "maxItems": places.len(),
                "items": {
                    "type": "object",
                    "properties": champs,
                    "required": ["input"],
                    "additionalProperties": false
                },
                "description": json::ecrire(&Value::Array(places_decrites(workflow)))
            }),
        );
        if places
            .iter()
            .any(|place| place.get("required") == Some(&Value::Bool(true)))
        {
            requis.push(json!("references"));
        }
    }
    let mut reprise = false;
    if workflow.media() == "video" {
        proprietes.insert(
            "intention".into(),
            json!({
                "type": "string",
                "minLength": 1,
                "maxLength": 2000,
                "description": "Explain the concrete video proposal for mandatory user approval."
            }),
        );
        requis.push(json!("intention"));
        if workflow.profils().is_some_and(|profils| vrai(profils.get("final"))) {
            reprise = true;
            proprietes.insert(
                "reuse_output".into(),
                json!({
                    "type": "string",
                    "description": "Promote an approved draft run_id from this conversation to the final profile, retaining its seed, prompt, references, components and LoRA choices. Supply stage=final and intention; do not change other inputs."
                }),
            );
        }
    }
    if reprise {
        return Ok(json!({
            "type": "object",
            "properties": proprietes,
            "required": ["workflow_id", "intention"],
            "anyOf": [{ "required": requis }, { "required": ["reuse_output", "stage"] }],
            "additionalProperties": false
        }));
    }
    Ok(json!({ "type": "object", "properties": proprietes, "required": requis, "additionalProperties": false }))
}
