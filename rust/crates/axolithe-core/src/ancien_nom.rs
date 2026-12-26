//! L'ancien nom d'Axolithe, « Moodix » (jusqu'à la 0.7.349) : tout ce que le programme en sait encore tient ici. Une copie
//! installée sous ce nom, ses données, ses clés et ses créations se retrouvent ainsi, sans que le mot revienne ailleurs
//! (un essai le vérifie : `tests/ancien-nom.mjs`). Côté page, le même rôle est tenu par `public/ancien-nom.mjs`.
//!
//! Un nom d'avant se tire de celui d'aujourd'hui : `avant("axolithe.sqlite")`, `avant("AXOLITHE_PORT")`.
//!
//! Le passage d'un nom à l'autre se fait une seule fois, quand la nouvelle version a prouvé qu'elle marche
//! (`peut_passer`) : jusque-là, l'ancienne peut revenir et doit tout retrouver. Les données passent au démarrage du
//! serveur (`moodix-store::passage`), les clés à leur lecture (`coffre::CoffreQuiPasse`), le programme installé et ce
//! qu'il a posé dans le système juste après (`moodix-setup::passage`).

use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};

/// Le même texte sous l'ancien nom.
pub fn avant(texte: &str) -> String {
    texte
        .replace("Axolithe", "Moodix")
        .replace("axolithe", "moodix")
        .replace("AXOLITHE", "MOODIX")
}

/// `texte` commence par `debut`, sous l'un ou l'autre nom : ce qui est déjà écrit dans une conversation ne se réécrit pas.
pub fn commence_par(texte: &str, debut: &str) -> bool {
    texte.starts_with(debut) || texte.starts_with(&avant(debut))
}

/// Une variable de l'environnement sous son nom, sinon sous l'ancien : celles que l'utilisateur a posées restent lues.
pub fn variable(nom: &str) -> Option<OsString> {
    std::env::var_os(nom).or_else(|| std::env::var_os(avant(nom)))
}

/// La même, en texte.
pub fn variable_texte(nom: &str) -> Option<String> {
    variable(nom)?.into_string().ok()
}

/// `nom` dans `dossier`, sous les deux noms : celui d'aujourd'hui, puis l'ancien.
pub fn des_deux(dossier: &Path, nom: &str) -> [PathBuf; 2] {
    [dossier.join(nom), dossier.join(avant(nom))]
}

/// `nom` dans `dossier`, là où il est : sous l'ancien nom tant que lui seul y est.
pub fn en_place(dossier: &Path, nom: &str) -> PathBuf {
    let [neuf, ancien] = des_deux(dossier, nom);
    if ancien.exists() && !neuf.exists() {
        ancien
    } else {
        neuf
    }
}

/// `fichier` d'un dossier à notre nom (celui de la configuration) : dedans, sinon dans celui qui portait l'ancien nom.
pub fn retrouve(dossier: &Path, fichier: &str) -> PathBuf {
    let ici = dossier.join(fichier);
    let nom = dossier.file_name().and_then(|nom| nom.to_str()).unwrap_or_default();
    let ailleurs = dossier.with_file_name(avant(nom)).join(fichier);
    if ailleurs.is_file() && !ici.is_file() {
        ailleurs
    } else {
        ici
    }
}

const BASE: &str = "axolithe.sqlite";

/// Ces données sont encore sous l'ancien nom. Les deux bases là (l'ancien programme rouvert après le passage) : celle
/// d'où vient la mise à l'essai tant qu'elle dure ; ensuite, le passage n'en laisse qu'une.
pub fn sous_l_ancien_nom(donnees: &Path) -> bool {
    let [neuf, ancien] = des_deux(donnees, BASE);
    ancien.is_file() && (!neuf.is_file() || !peut_passer(donnees))
}

/// `nom` dans les données, sous le nom que porte leur base : tout y change de nom ensemble.
pub fn dans(donnees: &Path, nom: &str) -> PathBuf {
    if sous_l_ancien_nom(donnees) {
        donnees.join(avant(nom))
    } else {
        donnees.join(nom)
    }
}

/// Un dossier de données : il tient une base, sous l'un ou l'autre nom.
pub fn tient_une_base(dossier: &Path) -> bool {
    des_deux(dossier, BASE).iter().any(|base| base.is_file())
}

/// La version qui tourne a prouvé qu'elle marche : rien ne la ramènera à celle d'avant. Sa première séance, lancée par une
/// mise à jour (le jeton), garde les anciens noms : la fenêtre d'avant est encore ouverte autour d'elle et les lit.
pub fn peut_passer(donnees: &Path) -> bool {
    let relancee = variable("AXOLITHE_MAJ_JETON").is_some_and(|jeton| !jeton.is_empty());
    let statut = fs::read(donnees.join("update-status.json"))
        .ok()
        .and_then(|octets| crate::json::lire(&octets).ok())
        .unwrap_or_default();
    let finie = matches!(statut["state"].as_str(), Some("done" | "rolled-back"));
    !relancee && (finie || statut["version"].as_str() != Some(crate::VERSION))
}

/// Le mot, la boîte et le morceau qui tiennent la fiche des créations d'avant (`media::fiche`).
pub const MOT: &str = "moodix";
pub const BOITE: &[u8; 16] = b"moodix.creation!";
pub const MORCEAU: &[u8; 4] = b"MDIX";

/// Les mots que la dictée connaissait d'office : gardés tels quels dans des réglages, ils valent ceux d'aujourd'hui.
pub const MOTS_DE_LA_DICTEE: &str = "Moodix, Moodix AI, LoRA, prompt, 4K";

/// Deux noms restés dans la base, jamais montrés : la colonne de ce que l'assistant a répondu (`passages_mots`, migration
/// 16) et la cause d'un programme arrêté avec l'application (`programmes.cause`, migration 13). Les changer demanderait un
/// format de plus, que la version d'avant ne lirait plus.
pub const COLONNE_DES_REPONSES: &str = "moodix";
pub const CAUSE_DE_L_APPLICATION: &str = "moodix";

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn un_nom_d_avant_se_tire_de_celui_d_aujourd_hui() {
        assert_eq!(avant("axolithe.sqlite"), "moodix.sqlite");
        assert_eq!(avant("Installer Axolithe.exe"), "Installer Moodix.exe");
        assert_eq!(avant("AXOLITHE_COFFRE"), "MOODIX_COFFRE");
        assert!(commence_par("<moodix_program>", "<axolithe_program>"));
        assert!(commence_par("<axolithe_program>", "<axolithe_program>"));
        assert!(!commence_par("<task>", "<axolithe_program>"));
    }

    #[test]
    fn le_nom_neuf_des_qu_il_est_la_sinon_l_ancien_s_il_est_seul() {
        let ici = tempfile::tempdir().unwrap();
        let en_place = || en_place(ici.path(), "axolithe.log");
        assert_eq!(en_place(), ici.path().join("axolithe.log"));
        fs::write(ici.path().join("moodix.log"), "").unwrap();
        assert_eq!(en_place(), ici.path().join("moodix.log"));
        fs::write(ici.path().join("axolithe.log"), "").unwrap();
        assert_eq!(en_place(), ici.path().join("axolithe.log"));
    }

    /// Tout ce qui est dans les données suit le nom de leur base ; les deux bases là, une version à l'essai garde celle
    /// d'avant, et l'essai fini, rien n'empêche plus le passage.
    #[test]
    fn les_donnees_gardent_un_seul_nom_a_la_fois() {
        let ici = tempfile::tempdir().unwrap();
        let instance = || dans(ici.path(), "axolithe.instance");
        let (neuve, ancienne) = (ici.path().join("axolithe.instance"), ici.path().join("moodix.instance"));
        assert_eq!(instance(), neuve);
        assert!(!tient_une_base(ici.path()));
        fs::write(ici.path().join("moodix.sqlite"), "").unwrap();
        assert_eq!(instance(), ancienne);
        assert!(tient_une_base(ici.path()));
        fs::write(ici.path().join("axolithe.sqlite"), "").unwrap();
        assert_eq!(instance(), neuve);
        let dire = |state: &str, version: &str| {
            let statut = serde_json::json!({ "state": state, "version": version });
            fs::write(ici.path().join("update-status.json"), statut.to_string()).unwrap();
        };
        dire("restarting", crate::VERSION);
        assert_eq!((instance(), peut_passer(ici.path())), (ancienne, false));
        dire("done", crate::VERSION);
        assert_eq!((instance(), peut_passer(ici.path())), (neuve.clone(), true));
        dire("error", "0.0.1");
        assert_eq!((instance(), peut_passer(ici.path())), (neuve, true));
    }
}
