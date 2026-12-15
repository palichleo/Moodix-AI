//! Certaines conversions de Qwen3.5 déclarent un bloc MTP (la tête qui devine les jetons suivants) sans exporter
//! ses tenseurs : llama.cpp refuse alors le fichier. Moodix le lit tel quel avec deux valeurs remplacées au
//! lancement (`--override-kv`), ou, quand des tableaux de métadonnées comptent ce bloc, avec une copie dont
//! l'en-tête est corrigé, faite à part : le fichier de l'utilisateur n'est jamais réécrit.

use std::collections::{BTreeMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use sha2::{Digest, Sha256};

use super::lecteur::{Curseur, Faute, TABLEAU, TEXTE, ecrire_u32, ecrire_u64, largeur, lire_u64};
use super::{MIO, lire_debut};

/// Ce qu'il faut pour lire le fichier.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Correction {
    /// Lancer avec ces valeurs remplacées (`--override-kv`).
    Remplacer(String),
    /// Lancer une copie dont l'en-tête est celui-ci (de même longueur que l'original).
    Copier(Vec<u8>),
}

/// Le fichier déclare un bloc absent, mais d'une façon que Moodix ne sait pas corriger.
pub const STRUCTURE_INCORRIGIBLE: &str =
    "Le GGUF déclare une couche MTP absente. Sa structure nécessite une nouvelle conversion par son auteur.";

struct Fiche {
    genre: u32,
    /// Où commence sa valeur (la longueur d'un texte, le type des éléments d'un tableau).
    debut: usize,
    tableau: Option<InfosTableau>,
}

#[derive(Clone, Copy)]
struct InfosTableau {
    nombre: u64,
    position_nombre: usize,
    position_donnees: usize,
    largeur: Option<u64>,
}

enum Valeur {
    Texte(String),
    Nombre(i64),
    Rien,
}

fn valeur(
    curseur: &mut Curseur<'_>,
    genre: u32,
    garder: bool,
    profondeur: u32,
) -> Result<(Valeur, Option<InfosTableau>), Faute> {
    if profondeur > 3 {
        return Err(Faute::Invalide);
    }
    if genre == TEXTE {
        if garder {
            return Ok((Valeur::Texte(curseur.texte()?), None));
        }
        curseur.sauter_texte()?;
        return Ok((Valeur::Rien, None));
    }
    if genre == TABLEAU {
        let element = curseur.u32()?;
        let position_nombre = curseur.position;
        let nombre = curseur.u64()?;
        let position_donnees = curseur.position;
        if nombre > curseur.octets.len() as u64 {
            return Err(Faute::Invalide);
        }
        let taille = largeur(element);
        match taille {
            Some(taille) => curseur.sauter(taille, nombre)?,
            None => {
                for _ in 0..nombre {
                    valeur(curseur, element, false, profondeur + 1)?;
                }
            }
        }
        let infos = InfosTableau {
            nombre,
            position_nombre,
            position_donnees,
            largeur: taille,
        };
        return Ok((Valeur::Rien, Some(infos)));
    }
    let taille = largeur(genre).ok_or(Faute::Invalide)?;
    let debut = curseur.avancer(taille)?;
    let octets = &curseur.octets[debut..curseur.position];
    Ok((
        match (garder, genre) {
            (true, 4) => Valeur::Nombre(i64::from(u32::from_le_bytes([
                octets[0], octets[1], octets[2], octets[3],
            ]))),
            (true, 5) => Valeur::Nombre(i64::from(i32::from_le_bytes([
                octets[0], octets[1], octets[2], octets[3],
            ]))),
            _ => Valeur::Rien,
        },
        None,
    ))
}

/// Lit l'en-tête (ses 32 premiers Mio au plus). `Ok(None)` : rien à corriger, ou un fichier que cette lecture ne
/// comprend pas (llama.cpp dira lui-même ce qui ne va pas).
pub fn examiner_octets(octets: &[u8]) -> Result<Option<Correction>, String> {
    match examiner(octets) {
        Ok(correction) => Ok(correction),
        Err(Erreur::Lecture) => Ok(None),
        Err(Erreur::Structure(message)) => Err(message),
    }
}

enum Erreur {
    /// Une lecture que l'en-tête ne permet pas : rien à corriger.
    Lecture,
    Structure(String),
}

impl From<Faute> for Erreur {
    fn from(_: Faute) -> Self {
        Erreur::Lecture
    }
}

const VOULUES: [&str; 4] = [
    "general.architecture",
    "general.name",
    "qwen35.block_count",
    "qwen35.nextn_predict_layers",
];

fn examiner(octets: &[u8]) -> Result<Option<Correction>, Erreur> {
    let mut curseur = Curseur::new(octets, 4);
    if octets.get(..4) != Some(b"GGUF".as_slice()) || curseur.u32()? != 3 {
        return Ok(None);
    }
    let tenseurs = curseur.u64()?;
    let paires = curseur.u64()?;
    if tenseurs > 100_000 || paires > 10_000 {
        return Ok(None);
    }
    let mut metadonnees: BTreeMap<&str, Valeur> = BTreeMap::new();
    let mut fiches: Vec<(String, Fiche)> = Vec::new();
    for _ in 0..paires {
        let cle = curseur.texte()?;
        let genre = curseur.u32()?;
        let debut = curseur.position;
        let voulue = VOULUES.iter().find(|voulue| **voulue == cle).copied();
        let (lue, tableau) = valeur(&mut curseur, genre, voulue.is_some(), 0)?;
        if cle == "general.architecture" && !matches!(&lue, Valeur::Texte(texte) if texte == "qwen35") {
            return Ok(None);
        }
        if let Some(voulue) = voulue {
            metadonnees.insert(voulue, lue);
        }
        // Une clé redite : la dernière compte, comme dans l'ancien code.
        fiches.retain(|(sienne, _)| *sienne != cle);
        fiches.push((cle, Fiche { genre, debut, tableau }));
    }
    let nombre = |cle: &str| match metadonnees.get(cle) {
        Some(Valeur::Nombre(nombre)) => Some(*nombre),
        Some(Valeur::Texte(_) | Valeur::Rien) | None => None,
    };
    let architecture_ok =
        matches!(metadonnees.get("general.architecture"), Some(Valeur::Texte(texte)) if texte == "qwen35");
    let Some(blocs) = nombre("qwen35.block_count") else {
        return Ok(None);
    };
    if !architecture_ok || nombre("qwen35.nextn_predict_layers") != Some(1) || !(2..=256).contains(&blocs) {
        return Ok(None);
    }
    let dernier = format!("blk.{}.", blocs - 1);
    let mut noms = HashSet::new();
    for _ in 0..tenseurs {
        let nom = curseur.texte()?;
        let dimensions = curseur.u32()?;
        if dimensions > 8 {
            return Ok(None);
        }
        curseur.avancer(u64::from(dimensions) * 8 + 12)?;
        if nom.starts_with(&dernier) || nomme_mtp(&nom) {
            return Ok(None);
        }
        noms.insert(nom);
    }
    if (0..blocs - 1).any(|rang| !noms.contains(&format!("blk.{rang}.attn_norm.weight"))) {
        return Ok(None);
    }
    let remplacement = format!("qwen35.block_count=int:{},qwen35.nextn_predict_layers=int:0", blocs - 1);
    let blocs = u64::try_from(blocs).map_err(|_| Erreur::Lecture)?;
    let tableaux: Vec<InfosTableau> = fiches
        .iter()
        .filter(|(cle, fiche)| cle.starts_with("qwen35.") && fiche.genre == TABLEAU)
        .filter_map(|(_, fiche)| fiche.tableau)
        .filter(|tableau| tableau.nombre == blocs)
        .collect();
    if tableaux.is_empty() {
        return Ok(Some(Correction::Remplacer(remplacement)));
    }
    let fiche = |cle: &str| fiches.iter().find(|(sienne, _)| sienne == cle).map(|(_, fiche)| fiche);
    let incorrigible = || Erreur::Structure(STRUCTURE_INCORRIGIBLE.to_string());
    let (Some(nom), Some(compte), Some(suivants)) = (
        fiche("general.name"),
        fiche("qwen35.block_count"),
        fiche("qwen35.nextn_predict_layers"),
    ) else {
        return Err(incorrigible());
    };
    if nom.genre != TEXTE || compte.genre != 4 || suivants.genre != 4 || tableaux.iter().any(|t| t.largeur.is_none()) {
        return Err(incorrigible());
    }
    let mut entete = octets[..curseur.position].to_vec();
    let compte_ecrit = u32::try_from(blocs - 1).map_err(|_| incorrigible())?;
    let mut ecrit = ecrire_u32(&mut entete, compte.debut, compte_ecrit) && ecrire_u32(&mut entete, suivants.debut, 0);
    // Les morceaux retirés (le dernier élément de chaque tableau) et l'espace ajouté au nom pour les compenser :
    // la table des tenseurs et le début des poids gardent leur place.
    let mut retraits: Vec<(usize, usize, usize)> = Vec::new();
    let mut retire = 0usize;
    for tableau in &tableaux {
        let largeur = usize::try_from(tableau.largeur.unwrap_or(0)).map_err(|_| incorrigible())?;
        ecrit &= ecrire_u64(&mut entete, tableau.position_nombre, blocs - 1);
        let debut = tableau.position_donnees + usize::try_from(blocs - 1).map_err(|_| incorrigible())? * largeur;
        retraits.push((debut, debut + largeur, 0));
        retire += largeur;
    }
    let longueur_nom = lire_u64(&entete, nom.debut).ok_or_else(incorrigible)?;
    ecrit &= ecrire_u64(&mut entete, nom.debut, longueur_nom + retire as u64);
    let fin_nom = nom.debut + 8 + usize::try_from(longueur_nom).map_err(|_| incorrigible())?;
    retraits.push((fin_nom, fin_nom, retire));
    if !ecrit {
        return Err(incorrigible());
    }
    retraits.sort_by_key(|(debut, _, _)| *debut);
    let mut corrige = Vec::with_capacity(entete.len());
    let mut depuis = 0;
    for (debut, fin, espaces) in retraits {
        let morceau = entete.get(depuis..debut).ok_or_else(incorrigible)?;
        corrige.extend_from_slice(morceau);
        corrige.extend(std::iter::repeat_n(b' ', espaces));
        depuis = fin;
    }
    corrige.extend_from_slice(entete.get(depuis..).ok_or_else(incorrigible)?);
    if corrige.len() != entete.len() {
        return Err(Erreur::Structure("Longueur de métadonnées incompatible.".into()));
    }
    Ok(Some(Correction::Copier(corrige)))
}

/// `(?:^|\.)mtp(?:\.|$)` : « mtp » comme un segment du nom.
fn nomme_mtp(nom: &str) -> bool {
    nom.split('.').any(|segment| segment == "mtp")
}

/// La correction du fichier à `chemin`, lue dans ses 32 premiers Mio.
pub fn examiner_fichier(chemin: &Path) -> io::Result<Result<Option<Correction>, String>> {
    let mut fichier = File::open(chemin)?;
    let taille = fichier.metadata()?.len();
    let octets = lire_debut(&mut fichier, taille.min(32 * MIO))?;
    Ok(examiner_octets(&octets))
}

/// Les valeurs à remplacer au lancement (`missingMtpOverride`) : vide quand il n'y a rien à faire ou qu'une
/// copie est nécessaire.
pub fn remplacement(chemin: &Path) -> io::Result<Result<String, String>> {
    Ok(examiner_fichier(chemin)?.map(|correction| match correction {
        Some(Correction::Remplacer(texte)) => texte,
        Some(Correction::Copier(_)) | None => String::new(),
    }))
}

/// Le modèle à lancer : le fichier et ses valeurs remplacées, ou la copie corrigée (`prepareModel`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Prepare {
    pub chemin: PathBuf,
    pub remplacement: String,
}

const INDEX: &str = "index.json";

fn nom_de_copie_valide(nom: &str) -> bool {
    nom.strip_prefix("qwen35-compatible-")
        .and_then(|reste| reste.strip_suffix(".gguf"))
        .is_some_and(|cle| cle.len() == 20 && cle.bytes().all(|octet| matches!(octet, b'0'..=b'9' | b'a'..=b'f')))
}

/// Nommée d'après le nom du fichier, sa taille et sa date, pas son dossier : déplacer le modèle garde sa copie.
fn nom_de_copie(chemin: &Path, infos: &fs::Metadata) -> String {
    let nom = chemin
        .file_name()
        .map(|nom| nom.to_string_lossy().into_owned())
        .unwrap_or_default();
    let date = infos
        .modified()
        .ok()
        .and_then(|date| date.duration_since(UNIX_EPOCH).ok())
        // Comme Node calcule `mtimeMs` : secondes × 1000 + nanosecondes / 10⁶.
        .map(|duree| duree.as_secs() as f64 * 1000.0 + f64::from(duree.subsec_nanos()) / 1e6)
        .unwrap_or(0.0);
    let cle = Sha256::digest(format!("{nom}\0{}\0{}", infos.len(), nombre_js(date)));
    format!("qwen35-compatible-{}.gguf", &hex::encode(cle)[..20])
}

/// Un nombre écrit comme JavaScript l'écrit (`mtimeMs` : des millisecondes avec leurs décimales).
fn nombre_js(valeur: f64) -> String {
    if valeur.fract() == 0.0 && valeur.abs() < 1e21 {
        format!("{valeur:.0}")
    } else {
        format!("{valeur}")
    }
}

/// La copie à `fichier` porte-t-elle cet en-tête corrigé, à la taille de la source ?
fn meme_copie(fichier: &Path, taille: u64, entete: &[u8]) -> io::Result<bool> {
    match fs::metadata(fichier) {
        Ok(infos) if infos.len() != taille => return Ok(false),
        Ok(_) => {}
        Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(erreur) => return Err(erreur),
    }
    let mut copie = File::open(fichier)?;
    Ok(lire_debut(&mut copie, entete.len() as u64)? == entete)
}

fn lire_index(dossier: &Path) -> serde_json::Map<String, serde_json::Value> {
    fs::read_to_string(dossier.join(INDEX))
        .ok()
        .and_then(|texte| serde_json::from_str::<serde_json::Value>(&texte).ok())
        .and_then(|valeur| valeur.get("copies").and_then(|copies| copies.as_object().cloned()))
        .unwrap_or_default()
}

/// Une copie par modèle : celles dont la source a disparu ou changé, et celles d'avant l'index, s'en vont.
fn elaguer(
    dossier: &Path,
    copies: &serde_json::Map<String, serde_json::Value>,
    journal: &mut dyn FnMut(String),
) -> io::Result<()> {
    let mut gardees = serde_json::Map::new();
    for entree in fs::read_dir(dossier)? {
        let nom = entree?.file_name().to_string_lossy().into_owned();
        if !nom_de_copie_valide(&nom) {
            continue;
        }
        let a_jour = copies
            .get(&nom)
            .and_then(|source| source.as_str())
            .filter(|source| fs::metadata(source).is_ok_and(|infos| nom_de_copie(Path::new(source), &infos) == nom));
        match a_jour {
            Some(source) => {
                gardees.insert(nom, source.into());
            }
            None => {
                // Encore ouverte (une autre instance) : réessayé au prochain lancement.
                if fs::remove_file(dossier.join(&nom)).is_ok() {
                    journal(format!("Ancienne copie de compatibilité supprimée : {nom}."));
                }
            }
        }
    }
    let index = serde_json::json!({ "copies": gardees });
    let texte = serde_json::to_string_pretty(&index).map_err(io::Error::other)?;
    moodix_core::fichiers::ecrire_entier(&dossier.join(INDEX), texte.as_bytes())
}

/// Prépare le modèle à `chemin` (`prepareModel`) : rien à faire, des valeurs à remplacer, ou une copie corrigée
/// dans `cache`, faite une fois et gardée tant que la source ne change pas. `Err` : la phrase à dire.
pub fn preparer(chemin: &Path, cache: &Path, journal: &mut dyn FnMut(String)) -> Result<Prepare, String> {
    let correction = examiner_fichier(chemin).map_err(|erreur| erreur.to_string())??;
    let entete = match correction {
        None => {
            return Ok(Prepare {
                chemin: chemin.to_path_buf(),
                remplacement: String::new(),
            });
        }
        Some(Correction::Remplacer(remplacement)) => {
            return Ok(Prepare {
                chemin: chemin.to_path_buf(),
                remplacement,
            });
        }
        Some(Correction::Copier(entete)) => entete,
    };
    let source = fs::metadata(chemin).map_err(|erreur| erreur.to_string())?;
    fs::create_dir_all(cache).map_err(|erreur| erreur.to_string())?;
    let nom = nom_de_copie(chemin, &source);
    let cible = cache.join(&nom);
    let mut copies = lire_index(cache);
    let source_texte = serde_json::Value::String(chemin.to_string_lossy().into_owned());
    let mut prete = meme_copie(&cible, source.len(), &entete).map_err(|erreur| erreur.to_string())?;
    // Une copie faite sous un autre nom (un autre dossier) est reprise plutôt que refaite.
    if !prete {
        for entree in fs::read_dir(cache).map_err(|erreur| erreur.to_string())? {
            let autre = entree
                .map_err(|erreur| erreur.to_string())?
                .file_name()
                .to_string_lossy()
                .into_owned();
            if autre != nom
                && nom_de_copie_valide(&autre)
                && meme_copie(&cache.join(&autre), source.len(), &entete).map_err(|erreur| erreur.to_string())?
            {
                fs::rename(cache.join(&autre), &cible).map_err(|erreur| erreur.to_string())?;
                copies.remove(&autre);
                prete = true;
                break;
            }
        }
    }
    copies.insert(nom.clone(), source_texte);
    if prete {
        let _ = elaguer(cache, &copies, journal);
        journal("Copie de compatibilité Qwen3.5 déjà prête. Le fichier original reste inchangé.".into());
        return Ok(Prepare {
            chemin: cible,
            remplacement: String::new(),
        });
    }
    journal(format!(
        "Préparation d’une copie de compatibilité Qwen3.5 ({:.2} Go). Le fichier original reste inchangé.",
        source.len() as f64 / 1e9
    ));
    let temporaire = cache.join(format!("{nom}.{}.tmp", hex::encode(uuid::Uuid::new_v4().as_bytes())));
    let copie = (|| -> io::Result<()> {
        fs::copy(chemin, &temporaire)?;
        let mut fichier = OpenOptions::new().write(true).open(&temporaire)?;
        fichier.seek(SeekFrom::Start(0))?;
        fichier.write_all(&entete)?;
        fichier.sync_all()?;
        drop(fichier);
        moodix_core::fichiers::renommer_avec_reessai(&temporaire, &cible, moodix_core::fichiers::ESSAIS_DONNEES)
    })();
    if let Err(erreur) = copie {
        let _ = fs::remove_file(&temporaire);
        return Err(format!(
            "Impossible de préparer la copie de compatibilité. Vérifiez l’espace disque et les permissions. {erreur}"
        ));
    }
    let _ = elaguer(cache, &copies, journal);
    journal("Copie de compatibilité prête : métadonnées MTP corrigées, poids conservés.".into());
    Ok(Prepare {
        chemin: cible,
        remplacement: String::new(),
    })
}

#[cfg(test)]
mod essais {
    use super::super::lecteur::fabrique::*;
    use super::*;

    fn qwen35(blocs: u32, avec_tableau: bool, nom_present: bool) -> Vec<u8> {
        let mut paires = vec![paire_texte("general.architecture", "qwen35")];
        if nom_present {
            paires.push(paire_texte("general.name", "Essai"));
        }
        paires.push(paire_u32("qwen35.block_count", blocs));
        paires.push(paire_u32("qwen35.nextn_predict_layers", 1));
        if avec_tableau {
            let mut valeur = u32(4);
            valeur.extend(u64(u64::from(blocs)));
            for rang in 0..blocs {
                valeur.extend(u32(rang + 10));
            }
            paires.push(("qwen35.head_count".into(), 9, valeur));
        }
        let tenseurs: Vec<Tenseur> = (0..blocs - 1)
            .map(|rang| (format!("blk.{rang}.attn_norm.weight"), vec![4], 0, u64::from(rang) * 32))
            .collect();
        gguf(3, &paires, &tenseurs)
    }

    #[test]
    fn un_bloc_mtp_absent_sans_tableau_se_remplace_au_lancement() {
        assert_eq!(
            examiner_octets(&qwen35(4, false, true)),
            Ok(Some(Correction::Remplacer(
                "qwen35.block_count=int:3,qwen35.nextn_predict_layers=int:0".into()
            )))
        );
    }

    #[test]
    fn avec_des_tableaux_l_entete_est_corrige_a_longueur_egale() {
        let octets = qwen35(4, true, true);
        let Ok(Some(Correction::Copier(entete))) = examiner_octets(&octets) else {
            panic!("une copie était attendue");
        };
        assert_eq!(entete.len(), octets.len());
        // Le compte et les tableaux disent trois blocs, le nom a pris les quatre octets retirés.
        let mut curseur = Curseur::new(&entete, 24);
        assert_eq!(curseur.texte().unwrap(), "general.architecture");
        curseur.u32().unwrap();
        curseur.texte().unwrap();
        assert_eq!(curseur.texte().unwrap(), "general.name");
        curseur.u32().unwrap();
        assert_eq!(curseur.texte().unwrap(), "Essai    ");
        // Relu, il ne demande plus rien.
        assert_eq!(examiner_octets(&entete), Ok(None));
    }

    #[test]
    fn sans_nom_la_structure_est_dite_incorrigible() {
        assert_eq!(
            examiner_octets(&qwen35(4, true, false)),
            Err(STRUCTURE_INCORRIGIBLE.to_string())
        );
    }

    #[test]
    fn un_autre_modele_ou_un_fichier_coupe_ne_demande_rien() {
        let octets = qwen35(4, true, true);
        for longueur in [0, 10, 30, octets.len() / 2, octets.len() - 1] {
            assert_eq!(examiner_octets(&octets[..longueur]), Ok(None), "coupé à {longueur}");
        }
        let autre = gguf(3, &[paire_texte("general.architecture", "llama")], &[]);
        assert_eq!(examiner_octets(&autre), Ok(None));
    }

    #[test]
    fn la_copie_est_faite_une_fois_et_le_fichier_reste_inchange() {
        let dossier = tempfile::tempdir().unwrap();
        let source = dossier.path().join("modele.gguf");
        let mut octets = qwen35(4, true, true);
        octets.extend(vec![7u8; 4096]);
        fs::write(&source, &octets).unwrap();
        let cache = dossier.path().join("cache");
        let mut dits = Vec::new();
        let prepare = preparer(&source, &cache, &mut |ligne| dits.push(ligne)).unwrap();
        assert_ne!(prepare.chemin, source);
        assert_eq!(fs::read(&source).unwrap(), octets);
        let copie = fs::read(&prepare.chemin).unwrap();
        assert_eq!(copie.len(), octets.len());
        assert_eq!(&copie[copie.len() - 4096..], &octets[octets.len() - 4096..]);
        let encore = preparer(&source, &cache, &mut |ligne| dits.push(ligne)).unwrap();
        assert_eq!(encore, prepare);
        assert!(dits.last().unwrap().contains("déjà prête"));
        let index: serde_json::Value = serde_json::from_str(&fs::read_to_string(cache.join(INDEX)).unwrap()).unwrap();
        assert_eq!(index["copies"].as_object().unwrap().len(), 1);
    }
}
