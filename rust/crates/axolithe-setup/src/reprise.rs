//! Reprendre une ancienne version (en Node) : l'installeur lance `axolithe reprendre <ancien> --data-dir <données>` (la reprise
//! d'axolithe-store, qui lit l'ancien dossier sans jamais l'écrire) et montre son rapport en clair. Ses modèles peuvent
//! rester où ils sont : le dossier des modèles est alors le sien.

use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(windows)]
use axolithe_core::ancien_nom::avant;
use axolithe_core::{Code, Probleme};
use serde::Serialize;
use serde_json::Value;

/// Une ligne du rapport, pour l'écran.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Ligne {
    pub nom: String,
    pub detail: String,
    /// Une chose laissée de côté (dite en ambre).
    pub ecart: bool,
}

/// Ce qu'une partie a repris, nommé comme l'utilisateur la connaît, et le compte qui la dit le mieux.
const PARTIES: &[(&str, &str, &[&str])] = &[
    ("conversations", "conversations", &["reprises", "repris", "lues"]),
    ("prises", "prises", &["creations", "reprises", "lues"]),
    ("projets", "projets", &["repris", "reprises", "lues"]),
    ("bobines", "bobines", &["reprises", "repris", "lues"]),
    ("references", "références", &["reprises", "repris", "lues"]),
    (
        "distribution",
        "fiches de la Distribution",
        &["reprises", "repris", "lues"],
    ),
];

/// Le rapport (`{comptes: {partie: {quoi: n}}, ecartes: {partie: {raison: n}}}`) en lignes : ce qui est repris, puis
/// ce qui est laissé de côté, avec sa raison.
pub fn en_clair(rapport: &Value) -> Vec<Ligne> {
    let mut lignes = Vec::new();
    let comptes = &rapport["comptes"];
    let mut repris = Vec::new();
    for (partie, nom, preferes) in PARTIES {
        let compte = preferes.iter().find_map(|quoi| comptes[partie][quoi].as_u64());
        if let Some(n) = compte.filter(|n| *n > 0) {
            repris.push(format!("{} {nom}", nombre(n)));
        }
    }
    if let Some(octets) = comptes["medias"]["octets"].as_u64().filter(|n| *n > 0) {
        repris.push(format!("{} de médias", crate::taille_en_mots(octets)));
    }
    lignes.push(Ligne {
        nom: "Repris".into(),
        detail: if repris.is_empty() {
            "Rien à reprendre".into()
        } else {
            repris.join(" · ")
        },
        ecart: false,
    });
    if let Some(ecartes) = rapport["ecartes"].as_object() {
        for (partie, raisons) in ecartes {
            let Some(raisons) = raisons.as_object() else { continue };
            for (raison, n) in raisons {
                lignes.push(Ligne {
                    nom: format!("Laissé de côté · {partie}"),
                    detail: format!("{} : {raison}", nombre(n.as_u64().unwrap_or(0))),
                    ecart: true,
                });
            }
        }
    }
    lignes
}

/// « 3 108 » : les milliers séparés d'une espace fine insécable.
pub fn nombre(n: u64) -> String {
    let chiffres = n.to_string();
    let mut texte = String::new();
    for (i, c) in chiffres.chars().enumerate() {
        if i > 0 && (chiffres.len() - i).is_multiple_of(3) {
            texte.push('\u{202f}');
        }
        texte.push(c);
    }
    texte
}

/// L'ancien dossier : celui de `history/`, `output/` ou `data/` (axolithe-store le vérifie de nouveau).
pub fn ressemble_a_un_ancien(dossier: &Path) -> bool {
    ["history", "output", "data"]
        .iter()
        .any(|nom| dossier.join(nom).is_dir())
}

/// L'ancienne version de cet ordinateur, trouvée toute seule : son raccourci, sur le Bureau ou dans le menu, vise le programme
/// posé à la racine de son dossier. Rien si ce raccourci est celui d'une version d'aujourd'hui, ou d'autre chose.
pub fn trouver(raccourcis: &[PathBuf]) -> Option<PathBuf> {
    #[cfg(windows)]
    {
        raccourcis
            .iter()
            .filter_map(|dossier| crate::integration::vise(&dossier.join(avant("Axolithe.lnk"))))
            .find_map(|programme| ancien_autour(&programme))
    }
    #[cfg(not(windows))]
    {
        let _ = raccourcis;
        None
    }
}

/// Le dossier de `programme`, si c'est celui d'une ancienne version (en Node) qui a servi. Son serveur (`server.mjs`) n'y est plus quand
/// ses sources ont été mises à jour par git ; ses dossiers restent, et un Axolithe d'aujourd'hui se reconnaît à sa fiche.
#[cfg_attr(
    not(windows),
    allow(dead_code, reason = "sans raccourci à suivre, rien à reconnaître")
)]
fn ancien_autour(programme: &Path) -> Option<PathBuf> {
    let dossier = programme.parent()?;
    let aujourd_hui = dossier.join(crate::disposition::INSTALLATION).is_file();
    (!aujourd_hui && ressemble_a_un_ancien(dossier)).then(|| dossier.to_path_buf())
}

/// Les modèles de l'ancien dossier, s'il en a (`models/` avec au moins un fichier) : ils peuvent y rester.
pub fn modeles_de_l_ancien(dossier: &Path) -> Option<PathBuf> {
    let modeles = dossier.join("models");
    let rempli = std::fs::read_dir(&modeles).is_ok_and(|mut entrees| {
        entrees.any(|e| e.is_ok_and(|e| e.file_name() != "README.md" && e.file_name() != ".gitkeep"))
    });
    rempli.then_some(modeles)
}

/// Lance la reprise par le programme installé ; rend son rapport.
pub fn reprendre(
    programme: &Path,
    ancien: &Path,
    donnees: &Path,
    configuration: Option<&Path>,
) -> Result<Value, Probleme> {
    let mut commande = Command::new(programme);
    commande.arg("reprendre").arg(ancien).arg("--data-dir").arg(donnees);
    if let Some(configuration) = configuration {
        crate::disposition::donner(&mut commande, programme, "AXOLITHE_CONFIGURATION", configuration);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        commande.creation_flags(crate::integration::SANS_FENETRE);
    }
    let sortie = commande
        .output()
        .map_err(|erreur| Probleme::new(Code::RepriseEchouee).avec("raison", &erreur))?;
    if !sortie.status.success() {
        let raison = String::from_utf8_lossy(&sortie.stderr).trim().to_string();
        return Err(Probleme::new(Code::RepriseEchouee).avec("raison", raison));
    }
    let texte = String::from_utf8_lossy(&sortie.stdout);
    let ligne = texte
        .lines()
        .rev()
        .find(|l| l.trim_start().starts_with('{'))
        .unwrap_or_default();
    serde_json::from_str(ligne).map_err(|erreur| Probleme::new(Code::RepriseEchouee).avec("raison", &erreur))
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    #[test]
    fn un_ancien_axolithe_se_reconnait_a_son_dossier() {
        let ici = tempfile::tempdir().unwrap();
        let dossier = ici.path().join("Axolithe été");
        std::fs::create_dir_all(dossier.join("history")).unwrap();
        let programme = dossier.join("Axolithe.exe");
        // Même sans son programme ni son serveur : `git pull` les a retirés.
        assert_eq!(ancien_autour(&programme), Some(dossier.clone()));
        std::fs::write(dossier.join(crate::disposition::INSTALLATION), b"{}").unwrap();
        assert_eq!(ancien_autour(&programme), None, "celui d'aujourd'hui");
        assert_eq!(ancien_autour(&ici.path().join("ailleurs").join("Axolithe.exe")), None);
    }

    #[test]
    fn le_rapport_se_lit_en_clair() {
        let rapport = json!({
            "comptes": {
                "conversations": {"lues": 220, "reprises": 214},
                "prises": {"creations": 3108},
                "bobines": {"reprises": 12},
                "medias": {"octets": 5u64 << 30}
            },
            "ecartes": {"conversations": {"fichier illisible": 2}}
        });
        let lignes = en_clair(&rapport);
        assert_eq!(
            lignes[0].detail,
            "214 conversations · 3\u{202f}108 prises · 12 bobines · 5,0 Go de médias"
        );
        assert_eq!(lignes[1].detail, "2 : fichier illisible");
        assert!(lignes[1].ecart);
        assert_eq!(en_clair(&json!({}))[0].detail, "Rien à reprendre");
    }
}
