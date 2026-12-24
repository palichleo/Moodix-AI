//! Un fichier DFLASH : le petit modèle que des auteurs livrent à côté du leur, et qui en devine les mots suivants. Son
//! en-tête dit pour qui il est fait : la même largeur de mots, et des couches lues (`dflash.target_layers`) que ce
//! modèle a. Son nom ne sert qu'à départager.

use std::cmp::Reverse;
use std::path::{Path, PathBuf};

use serde_json::Value;

use super::mtp::{nombre, par_jeton};
use super::nature::fiche;
use super::{LIMITE_ENTETE, defaut, entete};

/// L'architecture qu'il dit.
pub const ARCHITECTURE: &str = "dflash";

/// Ce que llama.cpp lit d'une conversation en une fois, et en un calcul (`--batch-size`, `--ubatch-size`), tant que
/// personne ne les change.
const LOT: f64 = 2048.0;
const CALCUL: f64 = 512.0;

/// Le fichier DFLASH posé à côté de `modele`, fait pour lui ; de plusieurs, celui de son nom, puis le plus léger.
pub fn trouver(modele: &Path) -> Option<PathBuf> {
    let lui = fiche(modele);
    let (largeur, couches) = (lui.largeur?, lui.couches?);
    let siens = std::fs::read_dir(modele.parent()?)
        .ok()?
        .filter_map(Result::ok)
        .map(|entree| entree.path())
        .filter(|chemin| chemin.extension().is_some_and(|fin| fin.eq_ignore_ascii_case("gguf")))
        .filter(|chemin| {
            let fiche = fiche(chemin);
            fiche.largeur == Some(largeur)
                && !fiche.visees.is_empty()
                && fiche.visees.iter().all(|visee| *visee < couches)
        });
    let nom = nom_en_bas(modele);
    siens.max_by_key(|chemin| {
        let octets = std::fs::metadata(chemin).map_or(u64::MAX, |infos| infos.len());
        (en_commun(&nom, &nom_en_bas(chemin)), Reverse((octets, chemin.clone())))
    })
}

fn nom_en_bas(chemin: &Path) -> String {
    chemin.file_stem().unwrap_or_default().to_string_lossy().to_lowercase()
}

/// Les lettres par lesquelles commencent le nom du modèle et celui que porte son fichier DFLASH (« dflash-Muse-9B-Q4 »,
/// « Muse-9B.dflash »).
fn en_commun(modele: &str, dflash: &str) -> usize {
    let porte = dflash
        .split(ARCHITECTURE)
        .map(|part| part.trim_matches(['-', '_', '.', ' ']))
        .find(|part| !part.is_empty())
        .unwrap_or_default();
    modele
        .chars()
        .zip(porte.chars())
        .take_while(|(un, autre)| un == autre)
        .count()
}

/// Ce qu'il prend sur la carte en plus de son modèle, en octets : ses poids, sa mémoire de `contexte` jetons, gardée en
/// 16 bits (une couche à fenêtre glissante n'en garde que sa fenêtre, à chacune des `places` qui se la partagent), et ce
/// qu'il lit des couches du modèle. Rien : il n'est pas entier.
pub fn octets(fichier: &Path, contexte: u32, places: u16) -> Option<f64> {
    if defaut(fichier).is_some() {
        return None;
    }
    let lu = entete(fichier, LIMITE_ENTETE)?;
    let dit = |cle: &str| nombre(ARCHITECTURE, &lu.metadonnees, cle);
    let liste = |cle: &str| {
        lu.metadonnees
            .get(&format!("{ARCHITECTURE}.{cle}"))
            .and_then(Value::as_array)
    };
    let jetons = f64::from(contexte);
    let couches = dit("block_count")?;
    let glissantes = liste("attention.sliding_window_pattern").map_or(0.0, |couches| {
        couches.iter().filter(|glisse| **glisse == Value::Bool(true)).count() as f64
    });
    let fenetre =
        dit("attention.sliding_window").map_or(jetons, |fenetre| (fenetre * f64::from(places) + CALCUL).min(jetons));
    let gardes = glissantes * fenetre + (couches - glissantes).max(0.0) * jetons;
    let visees = liste("target_layers").map_or(0.0, |visees| visees.len() as f64);
    let lues = visees * dit("embedding_length")? * 4.0 * LOT;
    Some(lu.taille as f64 + gardes * par_jeton(ARCHITECTURE, &lu.metadonnees) + lues)
}

#[cfg(test)]
mod essais {
    use super::super::lecteur::fabrique::*;
    use super::super::nature::essais::{avec, dflash, modele, projecteur};
    use super::*;

    #[test]
    fn le_sien_se_reconnait_a_son_en_tete_et_son_nom_departage() {
        let dossier = tempfile::tempdir().unwrap();
        let poser = |nom: &str, octets: &[u8]| {
            let chemin = dossier.path().join(nom);
            std::fs::write(&chemin, octets).unwrap();
            chemin
        };
        let lourd = |mut octets: Vec<u8>, plus: usize| {
            octets.resize(octets.len() + plus, 0);
            octets
        };
        let q4 = poser("Muse-9B-INT4-Q4.gguf", &modele("muse", 4096));
        let q8 = poser("Muse-9B-Q8_0.gguf", &modele("muse", 4096));
        poser("mmproj-F16.gguf", &projecteur(4096, 27));
        assert_eq!(trouver(&q4), None);
        // D'une autre largeur, ou qui lit une couche que ce modèle n'a pas (il en a 32) : pas pour lui.
        poser("dflash-Muse-9B-INT4-Q4.gguf", &dflash(2048, &[2, 14]));
        poser("dflash-Muse-9B.gguf", &dflash(4096, &[2, 32]));
        assert_eq!(trouver(&q4), None);
        // Le seul qui va, quel que soit son nom.
        let seul = poser("autre-chose.gguf", &lourd(dflash(4096, &[2, 31]), 64));
        assert_eq!(trouver(&q4), Some(seul.clone()));
        // Plusieurs : le plus léger, sauf quand un nom en désigne un.
        let leger = poser("devineur.gguf", &dflash(4096, &[2, 31]));
        assert_eq!(trouver(&q4), Some(leger));
        let sien = poser("Muse-9B-Q8_0.DFlash.gguf", &lourd(dflash(4096, &[2, 31]), 512));
        assert_eq!(trouver(&q8), Some(sien.clone()));
        let du_q4 = poser("dflash-Muse-9B-INT4-Q8.gguf", &lourd(dflash(4096, &[2, 31]), 512));
        assert_eq!((trouver(&q4), trouver(&q8)), (Some(du_q4), Some(sien)));
        assert_eq!(trouver(&dossier.path().join("absent.gguf")), None);
    }

    /// Les nombres de celui de Muse Glimmer 1.5 (30B), sans ses 1,75 Gio de poids : 312 Mio de plus.
    #[test]
    fn sa_place_compte_sa_memoire_et_ce_qu_il_lit() {
        let dossier = tempfile::tempdir().unwrap();
        let chemin = dossier.path().join("dflash.gguf");
        let liste = |cle: &str, genre: u32, valeurs: &[Vec<u8>]| -> Paire {
            let mut octets = u32(genre);
            octets.extend(u64(valeurs.len() as u64));
            octets.extend(valeurs.concat());
            (format!("dflash.{cle}"), 9, octets)
        };
        let visees: Vec<Vec<u8>> = [2, 14, 26, 38, 50].map(u32).to_vec();
        let mut paires = vec![
            paire_texte("general.architecture", "dflash"),
            paire_u32("dflash.block_count", 5),
            paire_u32("dflash.embedding_length", 6656),
            paire_u32("dflash.attention.head_count", 32),
            paire_u32("dflash.attention.head_count_kv", 8),
            paire_u32("dflash.attention.key_length", 128),
            paire_u32("dflash.attention.value_length", 128),
            liste("target_layers", 4, &visees),
        ];
        let en_plus = |paires: &[Paire], contexte| {
            let octets = avec(paires, "fc.weight");
            std::fs::write(&chemin, &octets).unwrap();
            octets_en_mio(super::octets(&chemin, contexte, 1).unwrap() - octets.len() as f64)
        };
        assert_eq!(en_plus(&paires, 32_768), 260 + 640);
        paires.push(paire_u32("dflash.attention.sliding_window", 2048));
        paires.push(liste("attention.sliding_window_pattern", 7, &vec![vec![1]; 5]));
        assert_eq!(en_plus(&paires, 32_768), 260 + 50);
        assert_eq!(en_plus(&paires, 1024), 260 + 20);
        // Trois places : trois fenêtres.
        let a = |places| super::octets(&chemin, 32_768, places).unwrap();
        assert_eq!(octets_en_mio(a(3) - a(1)), 80);
        // Un téléchargement interrompu.
        std::fs::write(&chemin, &avec(&paires, "fc.weight")[..64]).unwrap();
        assert_eq!(super::octets(&chemin, 8192, 1), None);
    }

    fn octets_en_mio(octets: f64) -> u64 {
        (octets / 1024.0 / 1024.0).round() as u64
    }
}
