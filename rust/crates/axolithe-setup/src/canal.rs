//! Le manifeste d'un canal (`stable`) : la dernière version publiée et ses paquets, un par système, avec leur
//! adresse, leur taille et leur empreinte. Publié sur la branche `canal` du dépôt (`canal.json` et sa signature
//! `canal.json.sig`, Ed25519), les paquets chez GitHub Releases ; la clé publique est dans le programme (`cle-publique.txt`, rust/outils/CLES.md pour la
//! créer). Un manifeste mal signé, d'un autre canal, plus ancien qu'un manifeste déjà vu (`numero`), ou qui
//! propose une version qui n'est pas plus récente, n'installe rien.

use std::path::Path;

use axolithe_core::{Code, Probleme};
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use serde::{Deserialize, Serialize};

use crate::version::Version;

/// Le dépôt (lib/updates.mjs).
pub const DEPOT: &str = "palichleo/Moodix-AI";
/// Un manifeste ne pèse jamais plus (il n'est lu qu'entier).
pub const TAILLE_MAX: usize = 256 * 1024;

/// Les clés publiques qui signent les manifestes, en hexadécimal, une par ligne (`#` : un commentaire). Plusieurs
/// pour changer de clé sans couper les copies installées : la nouvelle est ajoutée une version avant de servir.
const CLES: &str = include_str!("../cle-publique.txt");

/// L'adresse du manifeste d'un canal, et celle de sa signature : la branche `canal` du dépôt, qui ne tient que cela
/// (`rust/outils/publier.mjs` l'écrit).
pub fn adresses(canal: &str) -> (String, String) {
    let base = format!("https://raw.githubusercontent.com/{DEPOT}/canal/{canal}/canal.json");
    let signature = format!("{base}.sig");
    (base, signature)
}

/// Les clés du programme ; aucune tant que l'utilisateur n'a pas créé la sienne. Un programme de travail (compilé
/// sans optimisation, jamais distribué) prend aussi celle d'`AXOLITHE_CLE_PUBLIQUE_ESSAI` : les essais signent
/// avec une clé fabriquée à la volée.
pub fn cles_du_programme() -> Vec<VerifyingKey> {
    let mut cles = lire_cles(CLES);
    if cfg!(debug_assertions)
        && let Some(essai) = axolithe_core::ancien_nom::variable_texte("AXOLITHE_CLE_PUBLIQUE_ESSAI")
    {
        cles.extend(lire_cles(&essai));
    }
    cles
}

pub fn lire_cles(texte: &str) -> Vec<VerifyingKey> {
    texte
        .lines()
        .map(str::trim)
        .filter(|ligne| !ligne.is_empty() && !ligne.starts_with('#'))
        .filter_map(|ligne| {
            let octets: [u8; 32] = hex::decode(ligne).ok()?.try_into().ok()?;
            VerifyingKey::from_bytes(&octets).ok()
        })
        .collect()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Telechargeable {
    pub systeme: String,
    pub processeur: String,
    pub adresse: String,
    pub taille: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Canal {
    pub format: u32,
    pub canal: String,
    /// Croît à chaque publication : un manifeste plus ancien que le dernier vu est refusé (on ne fait pas revenir
    /// une copie en arrière en lui resservant un vieux manifeste signé).
    pub numero: u64,
    pub version: String,
    #[serde(default)]
    pub publie: String,
    /// Les paquets de la version (ce que les mises à jour installent).
    pub paquets: Vec<Telechargeable>,
    /// Les installeurs complets (ce que l'installeur seul télécharge s'il ne porte pas de paquet).
    #[serde(default)]
    pub installeurs: Vec<Telechargeable>,
}

impl Canal {
    pub fn version(&self) -> Option<Version> {
        Version::lire(&self.version)
    }

    /// Le paquet de ce système.
    pub fn paquet(&self) -> Option<&Telechargeable> {
        self.paquets
            .iter()
            .find(|p| p.systeme == std::env::consts::OS && p.processeur == std::env::consts::ARCH)
    }
}

/// Vérifie la signature (hexadécimal, 128 caractères) de `octets` par l'une des `cles`, puis lit le manifeste.
pub fn verifier(octets: &[u8], signature: &str, cles: &[VerifyingKey], canal: &str) -> Result<Canal, Probleme> {
    let refus = |raison: &str| Probleme::new(Code::MiseAJourRefusee).avec("raison", raison);
    if cles.is_empty() {
        return Err(refus("aucune clé publique dans ce programme"));
    }
    if octets.len() > TAILLE_MAX {
        return Err(refus("manifeste trop gros"));
    }
    let signature: [u8; 64] = hex::decode(signature.trim())
        .ok()
        .and_then(|octets| octets.try_into().ok())
        .ok_or_else(|| refus("signature illisible"))?;
    let signature = Signature::from_bytes(&signature);
    if !cles.iter().any(|cle| cle.verify(octets, &signature).is_ok()) {
        return Err(refus("signature fausse"));
    }
    let lu: Canal = serde_json::from_slice(octets).map_err(|erreur| refus("manifeste illisible").cause(erreur))?;
    if lu.format != 1 {
        return Err(refus("format inconnu"));
    }
    if lu.canal != canal {
        return Err(refus("autre canal"));
    }
    if lu.version().is_none() {
        return Err(refus("version illisible"));
    }
    for paquet in lu.paquets.iter().chain(&lu.installeurs) {
        let empreinte =
            paquet.sha256.len() == 64 && paquet.sha256.bytes().all(|o| matches!(o, b'0'..=b'9' | b'a'..=b'f'));
        if !empreinte || !reqwest::Url::parse(&paquet.adresse).is_ok_and(|a| axolithe_net::adresse_permise(&a)) {
            return Err(refus("paquet mal décrit"));
        }
    }
    Ok(lu)
}

/// Le dernier manifeste accepté, gardé dans les données : `{canal, numero}`.
#[derive(Debug, Default, Clone, Serialize, Deserialize)]
pub struct DernierVu {
    pub canal: String,
    pub numero: u64,
}

pub fn dernier_vu(fichier: &Path) -> DernierVu {
    std::fs::read(fichier)
        .ok()
        .and_then(|octets| serde_json::from_slice(&octets).ok())
        .unwrap_or_default()
}

/// Ce qu'un manifeste vérifié propose à cette copie : une version à installer, ou rien.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Offre {
    Rien,
    Nouvelle {
        version: Version,
        paquet: Telechargeable,
        /// Le jour de sa publication (`2026-12-22`) ; vide : pas dit.
        publie: String,
    },
}

/// Le manifeste face à ce qui est installé : refusé s'il est plus ancien que le dernier vu ; une version seulement
/// si elle est strictement plus récente que `installee`, et qu'un paquet existe pour ce système.
pub fn offre(canal: &Canal, installee: &Version, vu: &DernierVu) -> Result<Offre, Probleme> {
    if vu.canal == canal.canal && canal.numero < vu.numero {
        return Err(
            Probleme::new(Code::MiseAJourRefusee).avec("raison", "manifeste plus ancien qu’un manifeste déjà vu")
        );
    }
    let Some(version) = canal.version() else {
        return Ok(Offre::Rien);
    };
    if !version.plus_recente_que(installee) {
        return Ok(Offre::Rien);
    }
    Ok(match canal.paquet() {
        Some(paquet) => Offre::Nouvelle {
            version,
            paquet: paquet.clone(),
            publie: canal.publie.clone(),
        },
        None => Offre::Rien,
    })
}

/// Signe `octets` avec une clé privée de 32 octets : l'outil de publication (`axolithe-publier signer`) et les essais.
pub fn signer(octets: &[u8], privee: &[u8; 32]) -> String {
    use ed25519_dalek::Signer;
    let cle = ed25519_dalek::SigningKey::from_bytes(privee);
    hex::encode(cle.sign(octets).to_bytes())
}

/// La clé publique (hexadécimal) d'une clé privée.
pub fn publique(privee: &[u8; 32]) -> String {
    hex::encode(ed25519_dalek::SigningKey::from_bytes(privee).verifying_key().to_bytes())
}

#[cfg(test)]
mod essais {
    use super::*;

    fn cle() -> ([u8; 32], VerifyingKey) {
        let privee: [u8; 32] = rand::random();
        let publique = ed25519_dalek::SigningKey::from_bytes(&privee).verifying_key();
        (privee, publique)
    }

    fn manifeste(numero: u64, version: &str) -> Vec<u8> {
        serde_json::to_vec(&serde_json::json!({
            "format": 1, "canal": "stable", "numero": numero, "version": version,
            "paquets": [{
                "systeme": std::env::consts::OS, "processeur": std::env::consts::ARCH,
                "adresse": "https://exemple.invalid/p.zip", "taille": 10, "sha256": "a".repeat(64)
            }]
        }))
        .unwrap()
    }

    #[test]
    fn seule_une_signature_juste_d_une_cle_connue_passe() {
        let (privee, publique) = cle();
        let (autre, _) = cle();
        let octets = manifeste(3, "0.7.1");
        let signature = signer(&octets, &privee);
        assert!(verifier(&octets, &signature, &[publique], "stable").is_ok());
        assert_eq!(
            verifier(&octets, &signer(&octets, &autre), &[publique], "stable")
                .unwrap_err()
                .valeur("raison"),
            Some("signature fausse")
        );
        let mut change = octets.clone();
        let fin = change.len() - 2;
        change[fin] ^= 1;
        assert!(verifier(&change, &signature, &[publique], "stable").is_err());
        assert!(verifier(&octets, &signature, &[publique], "essai").is_err());
        assert!(verifier(&octets, &signature, &[], "stable").is_err());
        assert!(verifier(&octets, "zz", &[publique], "stable").is_err());
    }

    #[test]
    fn jamais_en_arriere() {
        let (privee, publique) = cle();
        let lire = |numero, version: &str| {
            let octets = manifeste(numero, version);
            verifier(&octets, &signer(&octets, &privee), &[publique], "stable").unwrap()
        };
        let installee = Version::lire("0.7.0").unwrap();
        let vu = DernierVu {
            canal: "stable".into(),
            numero: 5,
        };
        assert!(matches!(
            offre(&lire(6, "0.7.1"), &installee, &vu),
            Ok(Offre::Nouvelle { .. })
        ));
        assert_eq!(offre(&lire(6, "0.7.0"), &installee, &vu).unwrap(), Offre::Rien);
        assert_eq!(offre(&lire(7, "0.6.947"), &installee, &vu).unwrap(), Offre::Rien);
        // Un vieux manifeste signé, resservi : refusé, même s'il propose une version plus récente que l'installée.
        assert!(offre(&lire(4, "0.7.1"), &installee, &vu).is_err());
    }

    #[test]
    fn les_cles_se_lisent_ligne_a_ligne() {
        let (privee, _) = cle();
        let texte = format!("# commentaire\n\n{}\npas une clé\n", publique(&privee));
        assert_eq!(lire_cles(&texte).len(), 1);
    }
}
