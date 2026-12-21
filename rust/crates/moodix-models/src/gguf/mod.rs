//! Les fichiers GGUF des LLM : leurs morceaux, leur en-tête (l'architecture, les nombres et les mots de leurs
//! métadonnées), la place de chaque tenseur, lus dans l'en-tête seul, jamais dans les poids.

pub mod lecteur;
pub mod mtp;

use std::collections::BTreeMap;
use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use serde_json::{Map, Value, json};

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

/// Une valeur gardée des métadonnées : mot, nombre entier, booléen.
fn valeur_simple(curseur: &mut Curseur<'_>, genre: u32, booleens: bool) -> Result<Option<Value>, Faute> {
    let taille = largeur(genre).ok_or(Faute::Invalide)?;
    let debut = curseur.avancer(taille)?;
    let octets = &curseur.octets[debut..curseur.position];
    Ok(match genre {
        4 => Some(json!(u32::from_le_bytes([octets[0], octets[1], octets[2], octets[3]]))),
        5 => Some(json!(i32::from_le_bytes([octets[0], octets[1], octets[2], octets[3]]))),
        7 if booleens => Some(json!(octets[0] != 0)),
        10 => {
            let mut tableau = [0; 8];
            tableau.copy_from_slice(octets);
            Some(json!(u64::from_le_bytes(tableau)))
        }
        _ => None,
    })
}

/// La plus longue liste d'entiers gardée (une valeur par couche).
const LISTE_GARDEE: u64 = 4096;

/// Les métadonnées gardées et les octets de chaque tenseur d'un fichier.
type Lue = (Map<String, Value>, BTreeMap<String, u64>);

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

/// Les métadonnées gardées (textes, entiers, booléens) et les tenseurs d'un en-tête (lib/gguf-layout.mjs, `parse`).
fn lire_disposition(octets: &[u8], taille_fichier: u64) -> Result<Lue, Faute> {
    if octets.len() < 24 {
        return Err(Faute::Coupe);
    }
    if &octets[..4] != b"GGUF" {
        return Err(Faute::Invalide);
    }
    let mut curseur = Curseur::new(octets, 4);
    if curseur.u32()? != 3 {
        return Err(Faute::Invalide);
    }
    let nombre = curseur.u64()?;
    let paires = curseur.u64()?;
    if nombre > 1_000_000 || paires > 100_000 {
        return Err(Faute::Invalide);
    }
    let mut metadonnees = Map::new();
    for _ in 0..paires {
        let cle = curseur.texte()?;
        let genre = curseur.u32()?;
        if genre == TEXTE {
            let texte = curseur.texte()?;
            metadonnees.insert(cle, Value::String(texte));
        } else if genre == TABLEAU {
            let element = curseur.u32()?;
            let longueur = curseur.u64()?;
            // Une liste d'entiers par couche (les têtes gardées de chaque couche d'un modèle hybride) : gardée.
            if matches!(element, 4 | 5) && longueur <= LISTE_GARDEE {
                let mut liste = Vec::new();
                for _ in 0..longueur {
                    liste.extend(valeur_simple(&mut curseur, element, false)?);
                }
                metadonnees.insert(cle, Value::Array(liste));
            } else if let Some(taille) = largeur(element) {
                curseur.sauter(taille, longueur)?;
            } else if element == TEXTE {
                for _ in 0..longueur {
                    curseur.sauter_texte()?;
                }
            } else {
                return Err(Faute::Invalide);
            }
        } else if let Some(valeur) = valeur_simple(&mut curseur, genre, true)? {
            metadonnees.insert(cle, valeur);
        }
    }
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
    // Les octets d'un tenseur : jusqu'au suivant dans le fichier (son remplissage avec, 31 octets au plus).
    for (rang, (nom, position)) in listes.iter().enumerate() {
        let fin = match listes.get(rang + 1) {
            Some((_, suivante)) => i128::from(*suivante),
            None => i128::from(taille_fichier) - i128::from(donnees),
        };
        let octets = (fin - i128::from(*position)).max(0);
        tenseurs.insert(nom.clone(), u64::try_from(octets).unwrap_or(u64::MAX));
    }
    Ok((metadonnees, tenseurs))
}

/// L'en-tête d'un fichier, lu de plus en plus loin tant qu'il dépasse (celui d'un grand vocabulaire fait 10 Mo).
fn lire_entete_entier(chemin: &Path, limite: u64) -> Option<(Lue, u64)> {
    let mut fichier = File::open(chemin).ok()?;
    let taille = fichier.metadata().ok()?.len();
    let mut longueur = taille.min(4 * MIO);
    loop {
        let octets = lire_debut(&mut fichier, longueur).ok()?;
        match lire_disposition(&octets, taille) {
            Ok(lue) => return Some((lue, taille)),
            Err(Faute::Coupe) if longueur < taille && longueur < limite => {
                longueur = taille.min(longueur.saturating_mul(4));
            }
            Err(Faute::Coupe | Faute::Invalide) => return None,
        }
    }
}

/// La disposition du modèle à `chemin` (n'importe lequel de ses morceaux) ; `None` quand un de ses fichiers ne
/// se lit pas comme un GGUF. `limite` : l'en-tête le plus long lu (512 Mio d'ordinaire).
pub fn disposition(chemin: &Path, limite: u64) -> Option<Disposition> {
    let fichiers = morceaux(chemin);
    let mut metadonnees: Option<Map<String, Value>> = None;
    let mut tenseurs = BTreeMap::new();
    let mut taille = 0;
    for fichier in &fichiers {
        let ((siennes, ses_tenseurs), sa_taille) = lire_entete_entier(fichier, limite)?;
        // Le premier morceau dit ce qu'est le modèle ; les autres en redisent peu.
        if metadonnees.is_none() {
            metadonnees = Some(siennes);
        }
        tenseurs.extend(ses_tenseurs);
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

/// Ce que le début d'un GGUF dit : son architecture et les nombres et mots de ses métadonnées (lib/llm-profiles.mjs,
/// `modelHeader`). Les tables du tokenizer, après, ne servent pas.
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
    if curseur.u32().ok()? != 3 {
        return Some((String::new(), metadonnees));
    }
    curseur.u64().ok()?;
    let paires = curseur.u64().ok()?;
    // Coupé à la fin de ce qui a été lu, ou un type inconnu : ce qui précède reste.
    let _ = (|| -> Result<(), Faute> {
        for _ in 0..paires.min(10_000) {
            let cle = curseur.texte()?;
            let genre = curseur.u32()?;
            if genre == TEXTE {
                let texte = curseur.texte()?;
                metadonnees.insert(cle, Value::String(texte));
            } else if genre == TABLEAU {
                let element = curseur.u32()?;
                let nombre = curseur.u64()?;
                if let Some(taille) = largeur(element) {
                    curseur.sauter(taille, nombre)?;
                } else if element == TEXTE {
                    for _ in 0..nombre {
                        curseur.sauter_texte()?;
                    }
                } else {
                    return Ok(());
                }
            } else if largeur(genre).is_some() {
                if let Some(valeur) = valeur_simple(&mut curseur, genre, false)? {
                    metadonnees.insert(cle, valeur);
                }
            } else {
                return Ok(());
            }
        }
        Ok(())
    })();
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
        let (metadonnees, tenseurs) = lire_disposition(&entete, donnees + 100).unwrap();
        assert_eq!(metadonnees["general.architecture"], "qwen4exp");
        assert_eq!(tenseurs["a"], 64);
        assert_eq!(tenseurs["b"], 36);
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
