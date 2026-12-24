//! Ce qu'est un fichier GGUF, lu dans son en-tête et jamais dans son nom : un modèle qui discute, un projecteur (la
//! vision ou l'écoute d'un modèle), un modèle qui classe des textes sans répondre, ou une pièce d'un autre modèle.
//! Un en-tête qui ne se lit pas ne dit rien : le nom du fichier décide alors, comme avant.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex, PoisonError};
use std::time::SystemTime;

use serde_json::{Map, Value};

use super::{LIMITE_ENTETE, dflash, lire_debut, lire_disposition, lire_metadonnees};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Nature {
    /// Il discute : un modèle principal.
    Discussion,
    /// La vision ou l'écoute d'un modèle (« mmproj »).
    Projecteur,
    /// Il range des textes par leur sens (« embeddings »), il ne répond pas.
    Classement,
    /// Une pièce faite pour un autre modèle : une table, une tête MTP, un fichier DFLASH, un LoRA.
    Piece,
    /// Son en-tête ne se lit pas.
    #[default]
    Inconnue,
}

/// Ce que l'en-tête d'un fichier dit de sa place parmi les autres.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Fiche {
    pub nature: Nature,
    /// La largeur des mots qu'un modèle lit, ou de ceux qu'un projecteur écrit : égales, ils vont ensemble.
    pub largeur: Option<u64>,
    /// Ses couches (`block_count`), quand il les dit.
    pub couches: Option<u64>,
    /// Les couches de son modèle qu'un fichier DFLASH lit (`dflash.rs`) ; vide pour tous les autres.
    pub visees: Vec<u64>,
    /// Ce qui est pareil dans toutes les versions compressées d'un même fichier.
    pub famille: String,
}

fn nombre(metadonnees: &Map<String, Value>, cle: &str) -> Option<u64> {
    metadonnees.get(cle)?.as_u64()
}

fn mot<'a>(metadonnees: &'a Map<String, Value>, cle: &str) -> &'a str {
    metadonnees.get(cle).and_then(Value::as_str).unwrap_or_default()
}

/// `tenseurs` : ceux du fichier, quand son en-tête tient dans ce qui a été lu (celui d'une pièce est court).
fn decrire(architecture: &str, metadonnees: &Map<String, Value>, tenseurs: Option<&BTreeMap<String, u64>>) -> Fiche {
    if metadonnees.is_empty() && tenseurs.is_none_or(BTreeMap::is_empty) {
        return Fiche::default();
    }
    let genre = mot(metadonnees, "general.type");
    if genre == "mmproj" || architecture == "clip" {
        let sens = ["clip.vision", "clip.audio"];
        let dit = |suite: &str| {
            sens.iter()
                .find_map(|sens| nombre(metadonnees, &format!("{sens}.{suite}")))
        };
        return Fiche {
            nature: Nature::Projecteur,
            largeur: dit("projection_dim").filter(|largeur| *largeur > 0),
            famille: format!(
                "{} {:?} {:?}",
                mot(metadonnees, "clip.projector_type"),
                dit("block_count"),
                dit("embedding_length")
            ),
            ..Fiche::default()
        };
    }
    let sien = |suite: &str| format!("{architecture}.{suite}");
    let devine = architecture == dflash::ARCHITECTURE;
    let visees = metadonnees
        .get(&sien("target_layers"))
        .filter(|_| devine)
        .and_then(Value::as_array);
    // Un en-tête qui n'annonce aucun tenseur (le premier morceau d'un modèle coupé, parfois) n'en dit rien.
    let sans_mots = !metadonnees.contains_key("tokenizer.ggml.model")
        && tenseurs.is_some_and(|tenseurs| !tenseurs.is_empty() && !tenseurs.contains_key("token_embd.weight"));
    let classe = nombre(metadonnees, &sien("pooling_type")).is_some_and(|genre| genre > 0)
        || metadonnees.get(&sien("attention.causal")) == Some(&Value::Bool(false));
    Fiche {
        nature: if sans_mots || devine || !matches!(genre, "" | "model") {
            Nature::Piece
        } else if classe {
            Nature::Classement
        } else {
            Nature::Discussion
        },
        largeur: nombre(metadonnees, &sien("embedding_length")),
        couches: nombre(metadonnees, &sien("block_count")),
        // Une couche qui ne se lit pas : ce fichier ne va à personne.
        visees: visees.map_or_else(Vec::new, |visees| {
            visees.iter().map(|visee| visee.as_u64().unwrap_or(u64::MAX)).collect()
        }),
        famille: format!("{architecture} {:?}", nombre(metadonnees, &sien("block_count"))),
    }
}

/// Un fichier, reconnu à son chemin, sa taille et sa date.
type Fichier = (PathBuf, u64, SystemTime);

/// Les fiches déjà lues : la liste des modèles est refaite à chaque ouverture des Paramètres.
static LUES: LazyLock<Mutex<HashMap<Fichier, Arc<Fiche>>>> = LazyLock::new(Mutex::default);

/// La fiche du fichier à `chemin`, lue dans ses 2 premiers Mio et gardée tant qu'il ne change pas.
pub fn fiche(chemin: &Path) -> Arc<Fiche> {
    let lire = || {
        let mut fichier = std::fs::File::open(chemin).ok()?;
        let infos = fichier.metadata().ok()?;
        let cle = (chemin.to_path_buf(), infos.len(), infos.modified().ok()?);
        let lues = || LUES.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(fiche) = lues().get(&cle) {
            return Some(fiche.clone());
        }
        let octets = lire_debut(&mut fichier, LIMITE_ENTETE).ok()?;
        let (architecture, metadonnees) = lire_metadonnees(&octets)?;
        let entier = lire_disposition(&octets, infos.len()).ok();
        let fiche = Arc::new(decrire(
            &architecture,
            &metadonnees,
            entier.as_ref().map(|lue| &lue.tenseurs),
        ));
        lues().insert(cle, fiche.clone());
        Some(fiche)
    };
    lire().unwrap_or_default()
}

#[cfg(test)]
pub mod essais {
    use super::super::lecteur::fabrique::*;
    use super::*;

    /// Un modèle qui discute, de cette largeur.
    pub fn modele(architecture: &str, largeur: u32) -> Vec<u8> {
        avec(
            &[
                paire_texte("general.architecture", architecture),
                paire_u32(&format!("{architecture}.embedding_length"), largeur),
                paire_u32(&format!("{architecture}.block_count"), 32),
                paire_texte("tokenizer.ggml.model", "gpt2"),
            ],
            "token_embd.weight",
        )
    }

    /// Un projecteur qui écrit des mots de cette largeur ; `couches` : ce qui distingue deux projecteurs.
    pub fn projecteur(largeur: u32, couches: u32) -> Vec<u8> {
        avec(
            &[
                paire_texte("general.architecture", "clip"),
                paire_texte("general.type", "mmproj"),
                paire_u32("clip.vision.projection_dim", largeur),
                paire_u32("clip.vision.block_count", couches),
            ],
            "v.patch_embd.weight",
        )
    }

    /// Une pièce d'un autre modèle : ni mots, ni vocabulaire.
    pub fn piece() -> Vec<u8> {
        avec(&[paire_texte("general.architecture", "qwen4exp-mtp")], "eh_proj.weight")
    }

    /// Un fichier DFLASH pour un modèle de cette largeur, dont il lit ces couches. Comme les vrais, il a un vocabulaire.
    pub fn dflash(largeur: u32, couches: &[u32]) -> Vec<u8> {
        let mut visees = u32(4);
        visees.extend(u64(couches.len() as u64));
        visees.extend(couches.iter().flat_map(|couche| u32(*couche)));
        avec(
            &[
                paire_texte("general.architecture", "dflash"),
                paire_texte("general.type", "model"),
                paire_u32("dflash.block_count", 5),
                paire_u32("dflash.embedding_length", largeur),
                ("dflash.target_layers".into(), 9, visees),
                paire_texte("tokenizer.ggml.model", "gpt2"),
            ],
            "fc.weight",
        )
    }

    pub fn avec(paires: &[Paire], tenseur: &str) -> Vec<u8> {
        let mut octets = gguf(3, paires, &[(tenseur.into(), vec![4], 0, 0)]);
        octets.resize(octets.len() + 64, 0);
        octets
    }

    fn lue(octets: &[u8]) -> Fiche {
        let fichier = tempfile::NamedTempFile::new().unwrap();
        std::fs::write(fichier.path(), octets).unwrap();
        (*fiche(fichier.path())).clone()
    }

    #[test]
    fn la_nature_vient_du_contenu() {
        assert_eq!(lue(&modele("jamais_vue", 4096)).nature, Nature::Discussion);
        assert_eq!(lue(&modele("jamais_vue", 4096)).largeur, Some(4096));
        assert_eq!(lue(&projecteur(2048, 27)).nature, Nature::Projecteur);
        assert_eq!(lue(&projecteur(2048, 27)).largeur, Some(2048));
        assert_eq!(lue(&piece()).nature, Nature::Piece);
        assert_eq!(lue(&dflash(4096, &[2, 14])).nature, Nature::Piece);
        assert_eq!(lue(&dflash(4096, &[2, 14])).visees, [2, 14]);
        for (cle, genre, valeur) in [("bert.pooling_type", 4, u32(1)), ("bert.attention.causal", 7, vec![0])] {
            let octets = avec(
                &[
                    paire_texte("general.architecture", "bert"),
                    paire_texte("tokenizer.ggml.model", "bert"),
                    (cle.into(), genre, valeur),
                ],
                "token_embd.weight",
            );
            assert_eq!(lue(&octets).nature, Nature::Classement, "{cle}");
        }
        let lora = [
            paire_texte("general.architecture", "llama"),
            paire_texte("general.type", "adapter"),
            paire_texte("tokenizer.ggml.model", "gpt2"),
        ];
        assert_eq!(lue(&avec(&lora, "blk.0.attn_q.weight.lora_a")).nature, Nature::Piece);
        for illisible in [b"GGUF\x03\0\0\0".as_slice(), b"rien", b""] {
            assert_eq!(lue(illisible), Fiche::default());
        }
    }

    #[test]
    fn un_projecteur_qui_entend_dit_aussi_sa_largeur() {
        let octets = avec(
            &[
                paire_texte("general.architecture", "clip"),
                paire_u32("clip.audio.projection_dim", 1024),
            ],
            "a.conv1d.weight",
        );
        assert_eq!(lue(&octets).largeur, Some(1024));
    }
}
