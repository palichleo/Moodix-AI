//! Les fichiers GGUF des LLM : leurs morceaux, leur en-tête (l'architecture, les nombres et les mots de leurs
//! métadonnées), la place de chaque tenseur, lus dans l'en-tête seul, jamais dans les poids.

pub mod dflash;
pub mod lecteur;
pub mod mtp;
pub mod nature;

use std::collections::BTreeMap;
use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use serde_json::{Map, Number, Value, json};

use lecteur::{Curseur, Faute, TABLEAU, TEXTE, largeur};

pub const MIO: u64 = 1024 * 1024;

/// Les fichiers d'un modèle : lui-même, ou chaque morceau d'un modèle coupé (`nom-00001-of-00003.gguf`, comme
/// llama.cpp les coupe et les lit), le premier d'abord, quel que soit le morceau donné.
pub fn morceaux(chemin: &Path) -> Vec<PathBuf> {
    let Some(nom) = chemin.file_name().and_then(|nom| nom.to_str()) else {
        return vec![chemin.to_path_buf()];
    };
    let Some((tige, total)) = decouper_nom(nom) else {
        return vec![chemin.to_path_buf()];
    };
    let Ok(nombre) = total.parse::<u32>() else {
        return vec![chemin.to_path_buf()];
    };
    if !(1..=999).contains(&nombre) {
        return vec![chemin.to_path_buf()];
    }
    let dossier = chemin.parent().map(Path::to_path_buf).unwrap_or_default();
    (1..=nombre)
        .map(|rang| dossier.join(format!("{tige}-{rang:05}-of-{total}.gguf")))
        .collect()
}

/// `tige-NNNNN-of-NNNNN.gguf` (sans tenir compte de la casse de `.gguf`) : la tige et le total.
fn decouper_nom(nom: &str) -> Option<(&str, &str)> {
    let longueur = nom.len();
    if longueur < 20 || !nom.is_char_boundary(longueur - 5) {
        return None;
    }
    let (debut, extension) = nom.split_at(longueur - 5);
    if !extension.eq_ignore_ascii_case(".gguf") {
        return None;
    }
    // « -00001-of-00003 » : 15 octets ASCII.
    let coupe = debut.len().checked_sub(15)?;
    if !debut.is_char_boundary(coupe) {
        return None;
    }
    let (tige, fin) = debut.split_at(coupe);
    let fin = fin.as_bytes();
    let chiffres = |morceau: &[u8]| morceau.iter().all(u8::is_ascii_digit);
    if fin[0] != b'-' || !chiffres(&fin[1..6]) || &fin[6..10] != b"-of-" || !chiffres(&fin[10..15]) {
        return None;
    }
    // La tige peut être vide (« -00001-of-00002.gguf ») : l'ancienne expression `(.*)` le permettait.
    Some((tige, &debut[coupe + 10..]))
}

/// Lit le début d'un fichier : `longueur` octets au plus.
pub(crate) fn lire_debut(fichier: &mut File, longueur: u64) -> io::Result<Vec<u8>> {
    fichier.seek(SeekFrom::Start(0))?;
    let mut octets = Vec::new();
    fichier.by_ref().take(longueur).read_to_end(&mut octets)?;
    Ok(octets)
}

/// Une valeur des métadonnées : un nombre, ou oui et non. Rien pour un nombre à virgule qui n'en est pas un.
fn valeur_simple(curseur: &mut Curseur<'_>, genre: u32) -> Result<Option<Value>, Faute> {
    let octets = curseur.morceau(largeur(genre).ok_or(Faute::Invalide)?)?;
    let mut tableau = [0; 8];
    tableau[..octets.len()].copy_from_slice(octets);
    let brut = u64::from_le_bytes(tableau);
    let virgule = |valeur: f64| Number::from_f64(valeur).map(Value::Number);
    // Les plus petits que 64 bits : leurs octets sont les premiers.
    Ok(match genre {
        0 | 2 | 4 | 10 => Some(json!(brut)),
        1 => Some(json!(i8::from_le_bytes([tableau[0]]))),
        3 => Some(json!(i16::from_le_bytes([tableau[0], tableau[1]]))),
        5 => Some(json!(i32::from_le_bytes([
            tableau[0], tableau[1], tableau[2], tableau[3]
        ]))),
        11 => Some(json!(brut.cast_signed())),
        6 => virgule(f64::from(f32::from_le_bytes([
            tableau[0], tableau[1], tableau[2], tableau[3],
        ]))),
        12 => virgule(f64::from_bits(brut)),
        7 => Some(json!(brut != 0)),
        _ => None,
    })
}

/// La plus longue liste gardée (une valeur par couche) : celles du vocabulaire sont passées.
const LISTE_GARDEE: u64 = 4096;

/// Lit `nombre` paires dans `metadonnees` : mots, nombres, oui ou non, et leurs listes courtes. Une coupure ou un
/// type inconnu s'arrête là ; ce qui précède est gardé.
fn lire_paires(curseur: &mut Curseur<'_>, nombre: u64, metadonnees: &mut Map<String, Value>) -> Result<(), Faute> {
    for _ in 0..nombre {
        let cle = curseur.texte()?;
        let genre = curseur.u32()?;
        if genre == TEXTE {
            let texte = curseur.texte()?;
            metadonnees.insert(cle, Value::String(texte));
        } else if genre == TABLEAU {
            let element = curseur.u32()?;
            let longueur = curseur.u64()?;
            if element == TEXTE {
                for _ in 0..longueur {
                    curseur.sauter_texte()?;
                }
            } else if longueur <= LISTE_GARDEE {
                let mut liste = Vec::new();
                for _ in 0..longueur {
                    liste.push(valeur_simple(curseur, element)?.unwrap_or_default());
                }
                metadonnees.insert(cle, Value::Array(liste));
            } else {
                curseur.sauter(largeur(element).ok_or(Faute::Invalide)?, longueur)?;
            }
        } else if let Some(valeur) = valeur_simple(curseur, genre)? {
            metadonnees.insert(cle, valeur);
        }
    }
    Ok(())
}

/// Les versions du format qu'Axolithe et llama.cpp lisent (la 2 et la 3 s'écrivent pareil ; la 1, plus personne).
fn version_lue(version: u32) -> bool {
    matches!(version, 2 | 3)
}

/// L'en-tête d'un fichier, lu en entier.
#[derive(Debug, Clone, Default)]
struct Lue {
    metadonnees: Map<String, Value>,
    /// Les octets de chaque tenseur.
    tenseurs: BTreeMap<String, u64>,
    /// Un tenseur commence après la fin du fichier : il en manque un bout.
    coupe: bool,
}

/// Ce qu'une disposition dit d'un modèle : ce qu'il est, et les octets de chaque tenseur.
#[derive(Debug, Clone, PartialEq)]
pub struct Disposition {
    pub architecture: String,
    pub metadonnees: Map<String, Value>,
    /// Les octets de chaque tenseur, par son nom.
    pub tenseurs: BTreeMap<String, u64>,
    /// Les octets de ses fichiers.
    pub taille: u64,
    pub fichiers: Vec<PathBuf>,
}

/// Les métadonnées et les tenseurs d'un en-tête (lib/gguf-layout.mjs, `parse`).
fn lire_disposition(octets: &[u8], taille_fichier: u64) -> Result<Lue, Faute> {
    if octets.len() < 24 {
        return Err(Faute::Coupe);
    }
    if &octets[..4] != b"GGUF" {
        return Err(Faute::Invalide);
    }
    let mut curseur = Curseur::new(octets, 4);
    if !version_lue(curseur.u32()?) {
        return Err(Faute::Invalide);
    }
    let nombre = curseur.u64()?;
    let paires = curseur.u64()?;
    if nombre > 1_000_000 || paires > 100_000 {
        return Err(Faute::Invalide);
    }
    let mut metadonnees = Map::new();
    lire_paires(&mut curseur, paires, &mut metadonnees)?;
    let mut listes = Vec::new();
    for _ in 0..nombre {
        let nom = curseur.texte()?;
        let dimensions = curseur.u32()?;
        if dimensions > 8 {
            return Err(Faute::Invalide);
        }
        curseur.avancer(u64::from(dimensions) * 8 + 4)?;
        listes.push((nom, curseur.u64()?));
    }
    // Un alignement nul ou négatif (aucun fichier réel) : celui par défaut.
    let alignement = metadonnees
        .get("general.alignment")
        .and_then(Value::as_u64)
        .filter(|alignement| *alignement > 0)
        .unwrap_or(32);
    let fin_entete = curseur.position as u64;
    let donnees = fin_entete.div_ceil(alignement) * alignement;
    listes.sort_by_key(|(_, position)| *position);
    let mut tenseurs = BTreeMap::new();
    let coupe = listes
        .last()
        .is_some_and(|(_, position)| donnees.saturating_add(*position) >= taille_fichier);
    // Les octets d'un tenseur : jusqu'au suivant dans le fichier (son remplissage avec, 31 octets au plus).
    for (rang, (nom, position)) in listes.iter().enumerate() {
        let fin = match listes.get(rang + 1) {
            Some((_, suivante)) => i128::from(*suivante),
            None => i128::from(taille_fichier) - i128::from(donnees),
        };
        let octets = (fin - i128::from(*position)).max(0);
        tenseurs.insert(nom.clone(), u64::try_from(octets).unwrap_or(u64::MAX));
    }
    Ok(Lue {
        metadonnees,
        tenseurs,
        coupe,
    })
}

/// L'en-tête d'un fichier, lu de plus en plus loin tant qu'il dépasse (celui d'un grand vocabulaire fait 10 Mo).
fn lire_entete_entier(chemin: &Path, limite: u64) -> Result<(Lue, u64), Faute> {
    let illisible = |_: io::Error| Faute::Invalide;
    let mut fichier = File::open(chemin).map_err(illisible)?;
    let taille = fichier.metadata().map_err(illisible)?.len();
    let mut longueur = taille.min(4 * MIO);
    loop {
        let octets = lire_debut(&mut fichier, longueur).map_err(illisible)?;
        match lire_disposition(&octets, taille) {
            Ok(lue) => return Ok((lue, taille)),
            Err(Faute::Coupe) if longueur < taille && longueur < limite => {
                longueur = taille.min(longueur.saturating_mul(4));
            }
            Err(faute) => return Err(faute),
        }
    }
}

/// Pourquoi aucun llama.cpp ne lira ce fichier, quelle que soit sa version.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Defaut {
    /// La version 1 du format, que llama.cpp ne lit plus.
    Ancien,
    /// Il en manque un bout, ou son en-tête n'a pas de sens.
    Abime,
}

/// Le défaut du modèle à `chemin`, cherché dans chacun de ses morceaux ; rien quand ses fichiers sont entiers.
pub fn defaut(chemin: &Path) -> Option<Defaut> {
    morceaux(chemin).iter().find_map(|fichier| {
        let debut = File::open(fichier).and_then(|mut fichier| lire_debut(&mut fichier, 8));
        if debut.is_ok_and(|debut| debut == b"GGUF\x01\0\0\0") {
            return Some(Defaut::Ancien);
        }
        match lire_entete_entier(fichier, LIMITE_DISPOSITION) {
            Ok((lue, _)) if !lue.coupe => None,
            Ok(_) | Err(_) => Some(Defaut::Abime),
        }
    })
}

/// La disposition du modèle à `chemin` (n'importe lequel de ses morceaux) ; `None` quand un de ses fichiers ne
/// se lit pas comme un GGUF. `limite` : l'en-tête le plus long lu (512 Mio d'ordinaire).
pub fn disposition(chemin: &Path, limite: u64) -> Option<Disposition> {
    let fichiers = morceaux(chemin);
    let mut metadonnees: Option<Map<String, Value>> = None;
    let mut tenseurs = BTreeMap::new();
    let mut taille = 0;
    for fichier in &fichiers {
        let (lue, sa_taille) = lire_entete_entier(fichier, limite).ok()?;
        // Le premier morceau dit ce qu'est le modèle ; les autres en redisent peu.
        if metadonnees.is_none() {
            metadonnees = Some(lue.metadonnees);
        }
        tenseurs.extend(lue.tenseurs);
        taille += sa_taille;
    }
    let metadonnees = metadonnees.unwrap_or_default();
    let architecture = metadonnees
        .get("general.architecture")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    Some(Disposition {
        architecture,
        metadonnees,
        tenseurs,
        taille,
        fichiers,
    })
}

/// La limite ordinaire d'un en-tête lu pour la disposition.
pub const LIMITE_DISPOSITION: u64 = 512 * MIO;

/// Ce que le début d'un GGUF dit : son architecture et ses métadonnées (lib/llm-profiles.mjs, `modelHeader`). Ce qui
/// vient après le vocabulaire (son modèle de discussion) n'y est pas : `disposition` lit l'en-tête entier.
#[derive(Debug, Clone, PartialEq)]
pub struct Entete {
    pub architecture: String,
    pub metadonnees: Map<String, Value>,
    pub taille: u64,
}

/// L'en-tête lu dans les `limite` premiers octets (2 Mio d'ordinaire) ; `None` quand le fichier ne s'ouvre pas.
pub fn entete(chemin: &Path, limite: u64) -> Option<Entete> {
    let mut fichier = File::open(chemin).ok()?;
    let taille = fichier.metadata().ok()?.len();
    let octets = lire_debut(&mut fichier, limite).ok()?;
    let (architecture, metadonnees) = lire_metadonnees(&octets)?;
    Some(Entete {
        architecture,
        metadonnees,
        taille,
    })
}

pub const LIMITE_ENTETE: u64 = 2 * MIO;

/// Les métadonnées lisibles du début d'un fichier : ce qui précède une coupure reste. `None` : un nombre de
/// tenseurs ou de paires impossible (l'ancien code le refusait ainsi).
fn lire_metadonnees(octets: &[u8]) -> Option<(String, Map<String, Value>)> {
    let mut metadonnees = Map::new();
    if octets.len() < 24 || &octets[..4] != b"GGUF" {
        return Some((String::new(), metadonnees));
    }
    let mut curseur = Curseur::new(octets, 4);
    if !version_lue(curseur.u32().ok()?) {
        return Some((String::new(), metadonnees));
    }
    curseur.u64().ok()?;
    let paires = curseur.u64().ok()?;
    // Coupé à la fin de ce qui a été lu, ou un type inconnu : ce qui précède reste.
    let _ = lire_paires(&mut curseur, paires.min(10_000), &mut metadonnees);
    let architecture = metadonnees
        .get("general.architecture")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    Some((architecture, metadonnees))
}

#[cfg(test)]
mod essais {
    use super::lecteur::fabrique::*;
    use super::*;

    #[test]
    fn les_morceaux_d_un_modele_coupe() {
        let dossier = Path::new("d");
        assert_eq!(
            morceaux(&dossier.join("m-00002-of-00003.GGUF")),
            vec![
                dossier.join("m-00001-of-00003.gguf"),
                dossier.join("m-00002-of-00003.gguf"),
                dossier.join("m-00003-of-00003.gguf")
            ]
        );
        assert_eq!(morceaux(&dossier.join("m.gguf")), vec![dossier.join("m.gguf")]);
        assert_eq!(morceaux(&dossier.join("m-00001-of-00000.gguf")).len(), 1);
        assert_eq!(morceaux(&dossier.join("é-00001-of-00002.gguf")).len(), 2);
    }

    fn modele(paires: &[Paire], tenseurs: &[Tenseur]) -> Vec<u8> {
        gguf(3, paires, tenseurs)
    }

    #[test]
    fn la_disposition_compte_chaque_tenseur_jusqu_au_suivant() {
        let entete = modele(
            &[
                paire_texte("general.architecture", "qwen4exp"),
                paire_u32("general.alignment", 32),
            ],
            &[("b".into(), vec![4], 0, 64), ("a".into(), vec![4], 0, 0)],
        );
        let donnees = (entete.len() as u64).div_ceil(32) * 32;
        let lue = lire_disposition(&entete, donnees + 100).unwrap();
        assert_eq!(lue.metadonnees["general.architecture"], "qwen4exp");
        assert_eq!(lue.tenseurs["a"], 64);
        assert_eq!(lue.tenseurs["b"], 36);
        assert!(!lue.coupe);
        // Le fichier finit avant le début de « b » : il en manque un bout.
        assert!(lire_disposition(&entete, donnees + 64).unwrap().coupe);
    }

    #[test]
    fn chaque_genre_de_valeur_se_lit_dans_les_versions_2_et_3() {
        let liste = |genre: u32, valeurs: &[&[u8]]| {
            let mut octets = u32(genre);
            octets.extend(u64(valeurs.len() as u64));
            octets.extend(valeurs.concat());
            octets
        };
        let paires: Vec<Paire> = vec![
            ("u8".into(), 0, vec![200]),
            ("i8".into(), 1, vec![0xFE]),
            ("u16".into(), 2, 60_000u16.to_le_bytes().to_vec()),
            ("i16".into(), 3, (-2i16).to_le_bytes().to_vec()),
            ("u32".into(), 4, u32(7)),
            ("i32".into(), 5, (-7i32).to_le_bytes().to_vec()),
            ("f32".into(), 6, 0.5f32.to_le_bytes().to_vec()),
            ("oui".into(), 7, vec![1]),
            ("u64".into(), 10, u64(1 << 40)),
            ("i64".into(), 11, (-9i64).to_le_bytes().to_vec()),
            ("f64".into(), 12, 0.25f64.to_le_bytes().to_vec()),
            ("couches".into(), 9, liste(7, &[&[1], &[0], &[1]])),
            (
                "tailles".into(),
                9,
                liste(6, &[&1.5f32.to_le_bytes(), &2f32.to_le_bytes()]),
            ),
            ("mots".into(), 9, liste(8, &[&texte("a"), &texte("bc")])),
            // Après le vocabulaire, comme le modèle de discussion d'un vrai fichier.
            paire_texte("tokenizer.chat_template", "{{ messages }}"),
        ];
        for version in [2, 3] {
            let entete = gguf(version, &paires, &[]);
            let lues = lire_disposition(&entete, entete.len() as u64).unwrap().metadonnees;
            for (cle, valeur) in [
                ("u8", json!(200)),
                ("i8", json!(-2)),
                ("u16", json!(60_000)),
                ("i16", json!(-2)),
                ("u32", json!(7)),
                ("i32", json!(-7)),
                ("f32", json!(0.5)),
                ("oui", json!(true)),
                ("u64", json!(1u64 << 40)),
                ("i64", json!(-9)),
                ("f64", json!(0.25)),
                ("couches", json!([true, false, true])),
                ("tailles", json!([1.5, 2.0])),
                ("tokenizer.chat_template", json!("{{ messages }}")),
            ] {
                assert_eq!(lues[cle], valeur, "{cle}, version {version}");
            }
            assert!(!lues.contains_key("mots"));
            assert_eq!(lire_metadonnees(&entete).unwrap().1, lues);
        }
        assert_eq!(
            lire_disposition(&gguf(1, &paires, &[]), 1000).map(|_| ()),
            Err(Faute::Invalide)
        );
    }

    #[test]
    fn un_fichier_abime_ou_trop_ancien_est_nomme_pour_ce_qu_il_est() {
        let dossier = tempfile::tempdir().unwrap();
        let entete = modele(
            &[paire_texte("general.architecture", "llama")],
            &[("a".into(), vec![4], 0, 0), ("b".into(), vec![4], 0, 4096)],
        );
        let ecrire = |nom: &str, octets: &[u8]| {
            let chemin = dossier.path().join(nom);
            std::fs::write(&chemin, octets).unwrap();
            defaut(&chemin)
        };
        let mut entier = entete.clone();
        entier.resize(entete.len() + 8192, 0);
        assert_eq!(ecrire("entier.gguf", &entier), None);
        assert_eq!(ecrire("coupe.gguf", &entier[..entete.len() + 100]), Some(Defaut::Abime));
        assert_eq!(ecrire("entete.gguf", &entete[..40]), Some(Defaut::Abime));
        assert_eq!(
            ecrire("autre.gguf", b"<html>404</html>, un site a repondu ceci"),
            Some(Defaut::Abime)
        );
        assert_eq!(ecrire("ancien.gguf", &gguf(1, &[], &[])), Some(Defaut::Ancien));
        // Un morceau abîmé suffit.
        ecrire("m-00001-of-00002.gguf", &entier);
        assert_eq!(ecrire("m-00002-of-00002.gguf", &entete[..40]), Some(Defaut::Abime));
    }

    #[test]
    fn un_entete_coupe_le_dit() {
        let entete = modele(
            &[paire_texte("general.architecture", "x")],
            &[("t".into(), vec![1], 0, 0)],
        );
        for longueur in 0..entete.len() {
            assert_eq!(
                lire_disposition(&entete[..longueur], 1000).map(|_| ()),
                Err(Faute::Coupe),
                "coupé à {longueur}"
            );
        }
        assert!(lire_disposition(&entete, 1000).is_ok());
    }

    #[test]
    fn un_compte_impossible_est_refuse_sans_rien_allouer() {
        let mut entete = b"GGUF".to_vec();
        entete.extend(u32(3));
        entete.extend(u64(1));
        entete.extend(u64(1));
        entete.extend(u64(u64::MAX >> 1));
        assert_eq!(lire_disposition(&entete, 0).map(|_| ()), Err(Faute::Invalide));
    }

    #[test]
    fn les_metadonnees_coupees_gardent_ce_qui_precede() {
        let entete = modele(
            &[
                paire_texte("general.architecture", "inkling2_loop"),
                paire_u32("x.block_count", 7),
            ],
            &[],
        );
        let (architecture, metadonnees) = lire_metadonnees(&entete[..entete.len() - 2]).unwrap();
        assert_eq!(architecture, "inkling2_loop");
        assert!(!metadonnees.contains_key("x.block_count"));
        let (_, metadonnees) = lire_metadonnees(&entete).unwrap();
        assert_eq!(metadonnees["x.block_count"], 7);
        assert_eq!(lire_metadonnees(b"pas un gguf du tout, non").unwrap().0, "");
    }
}
