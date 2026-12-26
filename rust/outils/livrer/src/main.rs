//! Le programme livré : `cargo run -p axolithe-livrer --release` (dans `rust/`), sous Windows, Linux ou Mac, pour le
//! système où il tourne. Ce qu'il garantit, et refuse d'écrire sinon (ce que faisait desktop/release.mjs) :
//! - rien du poste qui l'a compilé ne reste dans le programme : les dossiers de cargo, de rustup, de la compilation
//!   et du dépôt sont renommés dans ce que le compilateur écrit (`--remap-path-prefix`), et le résultat est relu
//!   pour le nom de l'utilisateur, son dossier et le dépôt ;
//! - les bibliothèques compilées dedans sont listées avec leur licence (`BIBLIOTHEQUES.txt`, livrée à côté du
//!   programme, et gardée dans le dépôt pour Windows), et aucune n'est sous une licence GPL seule ;
//! - rien de la mise au point n'y est : ni les routes du contrôle d'interface (`/api/essai`), ni le faux
//!   fournisseur des essais (`AXOLITHE_FOURNISSEURS`), qu'une compilation `--release` laisse de côté ;
//! - sa taille est dite.
//!
//! La compilation va dans `livraison/` du dossier de compilation (`rust/target/`, ou `CARGO_TARGET_DIR`), à part de
//! celle de travail : d'autres options du compilateur la referaient en entier à chaque fois. Le programme et sa
//! liste vont dans son sous-dossier `axolithe/`. `--compilation <dossier>` le donne : `fabriquer.mjs` sait ainsi où les lire, et
//! n'y met jamais deux copies du dépôt.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode};

/// Ce que `bytes` garde de `mots` (chemins, noms), lu en UTF-8 et en UTF-16, en minuscules ou majuscules, avec
/// l'une ou l'autre barre.
fn traces(octets: &[u8], mots: &[String]) -> Vec<String> {
    let mut trouves = Vec::new();
    for mot in mots.iter().filter(|mot| mot.chars().count() > 2) {
        let mut variantes = vec![mot.clone(), mot.replace('\\', "/"), mot.replace('/', "\\")];
        variantes.extend(variantes.clone().iter().map(|variante| variante.to_lowercase()));
        variantes.extend(variantes.clone().iter().map(|variante| variante.to_uppercase()));
        let present = variantes.iter().any(|variante| {
            let utf8 = variante.as_bytes().to_vec();
            let utf16: Vec<u8> = variante.encode_utf16().flat_map(u16::to_le_bytes).collect();
            [utf8, utf16].iter().any(|aiguille| {
                octets
                    .windows(aiguille.len())
                    .any(|fenetre| fenetre == aiguille.as_slice())
            })
        });
        if present && !trouves.contains(mot) {
            trouves.push(mot.clone());
        }
    }
    trouves
}

/// Ce que seule une compilation de mise au point contient (rust/ARCHITECTURE.md § 10).
const MISE_AU_POINT: [&str; 2] = ["/api/essai", "AXOLITHE_FOURNISSEURS"];

/// Ce que `octets` garde de la mise au point.
fn mise_au_point(octets: &[u8]) -> Vec<&'static str> {
    MISE_AU_POINT
        .into_iter()
        .filter(|mot| octets.windows(mot.len()).any(|fenetre| fenetre == mot.as_bytes()))
        .collect()
}

/// Les bibliothèques liées au programme, comme `cargo tree --format "{p}|{l}"` les nomme, chacune une fois et
/// triées : « nom version — licence ». Laissés de côté : les parties d'Axolithe (nommées avec leur dossier) et les
/// macros, qui n'écrivent que du code pendant la compilation.
fn bibliotheques(arbre: &str) -> Vec<String> {
    let mut lignes: Vec<String> = arbre
        .lines()
        .filter_map(|ligne| {
            let ligne = ligne.replace(" (*)", "");
            let (bibliotheque, licence) = ligne.trim().split_once('|')?;
            let bibliotheque = bibliotheque.trim();
            if bibliotheque.is_empty() || bibliotheque.contains("(proc-macro)") || bibliotheque.contains(['\\', '/']) {
                return None;
            }
            let licence = licence.trim();
            let licence = if licence.is_empty() {
                "licence non déclarée"
            } else {
                licence
            };
            Some(format!("{bibliotheque} — {licence}"))
        })
        .collect();
    lignes.sort_by_key(|ligne| ligne.to_lowercase());
    lignes.dedup();
    lignes
}

/// Celles de `liste` sous une licence GPL sans autre choix (GPL, AGPL, LGPL).
fn copie_a_gauche(liste: &[String]) -> Vec<String> {
    liste
        .iter()
        .filter(|ligne| {
            let licence = ligne.split(" — ").nth(1).unwrap_or_default();
            licence.to_uppercase().contains("GPL") && !licence.contains(" OR ") && !licence.contains('/')
        })
        .cloned()
        .collect()
}

fn dossier(variable: &str, sinon: impl FnOnce() -> Option<PathBuf>) -> Option<PathBuf> {
    std::env::var_os(variable).map(PathBuf::from).or_else(sinon)
}

fn maison() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
}

fn cible() -> &'static str {
    if cfg!(all(windows, target_arch = "x86_64")) {
        "x86_64-pc-windows-msvc"
    } else if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        "aarch64-apple-darwin"
    } else if cfg!(all(target_os = "macos", target_arch = "x86_64")) {
        "x86_64-apple-darwin"
    } else if cfg!(all(target_os = "linux", target_arch = "aarch64")) {
        "aarch64-unknown-linux-gnu"
    } else {
        "x86_64-unknown-linux-gnu"
    }
}

/// Où compiler : le dossier que donne `--compilation`, sinon `livraison` dans `CARGO_TARGET_DIR`, sinon
/// `rust/target/livraison`. Un chemin relatif part de `rust/`, comme pour cargo.
fn compilation(espace: &Path, arguments: &[OsString], cible_dir: Option<OsString>) -> Result<PathBuf, String> {
    let choisi = match arguments {
        [] => cible_dir
            .filter(|dossier| !dossier.is_empty())
            .map_or_else(|| espace.join("target"), |dossier| espace.join(dossier))
            .join("livraison"),
        [option, dossier] if option == "--compilation" && !dossier.is_empty() => espace.join(dossier),
        _ => return Err("Usage : axolithe-livrer [--compilation <dossier>]".into()),
    };
    // Écrit en entier : c'est sous ce nom que le compilateur le verra, et qu'il est effacé du programme.
    std::path::absolute(&choisi).map_err(|erreur| format!("{} : {erreur}", choisi.display()))
}

fn livrer() -> Result<String, String> {
    // Le dépôt d'où cargo lance ce programme ; celui où il a été compilé peut en être un autre (un dossier de compilation partagé).
    let ici = std::env::var_os("CARGO_MANIFEST_DIR").unwrap_or_else(|| env!("CARGO_MANIFEST_DIR").into());
    let espace = Path::new(&ici).join("../..");
    // Sans le préfixe `\\?\` que Windows donne aux chemins canoniques : l'éditeur de liens ne les lit pas tous.
    let espace = espace
        .canonicalize()
        .map_err(|erreur| format!("{} : {erreur}", espace.display()))?;
    let espace = PathBuf::from(espace.to_string_lossy().trim_start_matches(r"\\?\").to_string());
    let depot = espace.parent().map(Path::to_path_buf).ok_or("dépôt introuvable")?;
    let maison = maison().ok_or("dossier de l'utilisateur introuvable")?;
    let cargo_maison = dossier("CARGO_HOME", || Some(maison.join(".cargo"))).ok_or("CARGO_HOME")?;
    let rustup_maison = dossier("RUSTUP_HOME", || Some(maison.join(".rustup"))).ok_or("RUSTUP_HOME")?;
    let arguments: Vec<OsString> = std::env::args_os().skip(1).collect();
    let compilation = compilation(&espace, &arguments, std::env::var_os("CARGO_TARGET_DIR"))?;
    let cargo = std::env::var_os("CARGO").unwrap_or_else(|| OsString::from("cargo"));
    // Renommés dans tout ce que le compilateur écrit : les dossiers de ce poste que le programme nommerait.
    let renommer = [
        (&cargo_maison, "cargo"),
        (&rustup_maison, "rustup"),
        (&compilation, "target"),
        (&depot, "axolithe"),
    ]
    .iter()
    .map(|(de, vers)| format!("--remap-path-prefix={}={vers}", de.display()))
    // Visual C++ dans le programme : un Windows neuf n'en a pas les bibliothèques, et ne l'ouvrirait pas.
    .chain(cfg!(windows).then(|| "-Ctarget-feature=+crt-static".to_string()))
    .collect::<Vec<_>>()
    // Séparés par ce caractère, pas par des espaces : un dossier peut en avoir.
    .join("\u{1f}");
    let cible = cible();
    let fait = Command::new(&cargo)
        .current_dir(&espace)
        .args([
            "build",
            "--release",
            "--locked",
            "-p",
            "axolithe",
            "--features",
            "livraison",
            "--target",
            cible,
        ])
        .arg("--target-dir")
        .arg(&compilation)
        .env("CARGO_ENCODED_RUSTFLAGS", renommer)
        .status()
        .map_err(|erreur| format!("cargo n'a pas pu être lancé ({erreur})."))?;
    if !fait.success() {
        return Err("la compilation a échoué.".into());
    }
    let nom = if cfg!(windows) { "axolithe.exe" } else { "axolithe" };
    let programme = compilation.join(cible).join("release").join(nom);
    let octets = std::fs::read(&programme).map_err(|erreur| format!("{} : {erreur}", programme.display()))?;
    let utilisateur = maison
        .file_name()
        .map(|nom| nom.to_string_lossy().into_owned())
        .unwrap_or_default();
    let separateur = if cfg!(windows) { '\\' } else { '/' };
    let mots: Vec<String> = [&maison, &cargo_maison, &rustup_maison, &depot, &compilation]
        .iter()
        .map(|chemin| chemin.to_string_lossy().trim_start_matches(r"\\?\").to_string())
        .chain((utilisateur.chars().count() > 2).then(|| format!("{separateur}{utilisateur}{separateur}")))
        .collect();
    let gardes = traces(&octets, &mots);
    if !gardes.is_empty() {
        return Err(format!(
            "Le programme garde des chemins de ce poste : {}",
            gardes.join(", ")
        ));
    }
    let essais = mise_au_point(&octets);
    if !essais.is_empty() {
        return Err(format!("Le programme garde la mise au point : {}", essais.join(", ")));
    }
    let arbre = Command::new(&cargo)
        .current_dir(&espace)
        .args([
            "tree",
            "--locked",
            "-p",
            "axolithe",
            "--features",
            "livraison",
            "--target",
            cible,
            "-e",
            "normal",
        ])
        .args(["--prefix", "none", "--format", "{p}|{l}"])
        .output()
        .map_err(|erreur| format!("cargo tree : {erreur}"))?;
    if !arbre.status.success() {
        return Err(format!(
            "Liste des bibliothèques illisible : {}",
            String::from_utf8_lossy(&arbre.stderr).trim()
        ));
    }
    let liste = bibliotheques(&String::from_utf8_lossy(&arbre.stdout));
    let refusees = copie_a_gauche(&liste);
    if !refusees.is_empty() {
        return Err(format!(
            "Bibliothèques sous licence GPL, à retirer : {}",
            refusees.join(" ; ")
        ));
    }
    let texte = format!(
        "Libraries compiled into the program of Axolithe ({cible}), with the licence each declares.\n\
         Written by rust/outils/livrer each time the program is made; their sources are on https://crates.io.\n\
         Those under MPL-2.0 are used unmodified: their sources are at https://crates.io/crates/<name>/<version>.\n\n{}\n",
        liste.join("\n")
    );
    let sortie = compilation.join("axolithe");
    std::fs::create_dir_all(&sortie).map_err(|erreur| erreur.to_string())?;
    std::fs::copy(&programme, sortie.join(nom)).map_err(|erreur| erreur.to_string())?;
    std::fs::write(sortie.join("BIBLIOTHEQUES.txt"), &texte).map_err(|erreur| erreur.to_string())?;
    if cible == "x86_64-pc-windows-msvc" {
        let gardee = espace.join("crates").join("axolithe").join("BIBLIOTHEQUES.txt");
        std::fs::write(&gardee, &texte).map_err(|erreur| erreur.to_string())?;
    }
    Ok(format!(
        "{} : {:.2} Mio ({} octets), aucun chemin de ce poste, {} bibliothèques listées.",
        sortie.join(nom).display(),
        octets.len() as f64 / 1_048_576.0,
        octets.len(),
        liste.len()
    ))
}

fn main() -> ExitCode {
    match livrer() {
        Ok(dit) => {
            println!("{dit}");
            ExitCode::SUCCESS
        }
        Err(erreur) => {
            eprintln!("{erreur}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn un_chemin_garde_est_trouve_en_utf8_comme_en_utf16_et_quelle_que_soit_la_casse() {
        let mut octets = b"rien\0C:/Users/moi/x".to_vec();
        octets.extend("F:\\DEPOT\\a".encode_utf16().flat_map(u16::to_le_bytes));
        let mots = vec![
            r"C:\Users\moi".to_string(),
            r"F:\Depot".to_string(),
            r"D:\ailleurs".to_string(),
        ];
        assert_eq!(traces(&octets, &mots), [r"C:\Users\moi", r"F:\Depot"]);
        assert!(
            traces(b"abc", &["ab".to_string()]).is_empty(),
            "trop court pour compter"
        );
    }

    #[test]
    fn la_compilation_suit_le_dossier_donne_puis_cargo_target_dir() {
        let (espace, ailleurs) = if cfg!(windows) {
            (Path::new(r"C:\depot\rust"), r"D:\ailleurs")
        } else {
            (Path::new("/depot/rust"), "/ailleurs")
        };
        let dite = |arguments: &[&str], cible_dir: Option<&str>| {
            let arguments: Vec<OsString> = arguments.iter().map(OsString::from).collect();
            compilation(espace, &arguments, cible_dir.map(OsString::from))
        };
        let dans_le_depot = espace.join("target").join("livraison");
        assert_eq!(dite(&[], None).unwrap(), dans_le_depot);
        assert_eq!(dite(&[], Some("")).unwrap(), dans_le_depot);
        assert_eq!(
            dite(&[], Some(ailleurs)).unwrap(),
            Path::new(ailleurs).join("livraison")
        );
        assert_eq!(
            dite(&[], Some("autre")).unwrap(),
            espace.join("autre").join("livraison")
        );
        assert_eq!(
            dite(&["--compilation", ailleurs], Some("ignore")).unwrap(),
            Path::new(ailleurs)
        );
        assert!(dite(&["--compilation"], None).is_err());
        assert!(dite(&["--autre", ailleurs], None).is_err());
    }

    #[test]
    fn un_programme_qui_garde_la_mise_au_point_est_trouve() {
        assert_eq!(mise_au_point(b"GET /api/status\0AXOLITHE_PORT"), Vec::<&str>::new());
        assert_eq!(
            mise_au_point(b"x/api/essai/reprendre\0AXOLITHE_FOURNISSEURS="),
            ["/api/essai", "AXOLITHE_FOURNISSEURS"]
        );
    }

    #[test]
    fn la_liste_des_bibliotheques_sans_axolithe_ni_macros_et_les_gpl_seules_refusees() {
        let arbre = "axolithe v0.7.0 (F:\\x)|\nserde v1.0.1|MIT OR Apache-2.0\nserde_derive v1.0.1 (proc-macro)|MIT\n\
                     serde v1.0.1 (*)|MIT OR Apache-2.0\nmauvaise v1.0.0|GPL-3.0\nchoix v1.0.0|LGPL-2.1 OR MIT\n\
                     vide v0.1.0|\ncssparser v0.38.0|MPL-2.0\n";
        let liste = bibliotheques(arbre);
        assert_eq!(
            liste,
            [
                "choix v1.0.0 — LGPL-2.1 OR MIT",
                "cssparser v0.38.0 — MPL-2.0",
                "mauvaise v1.0.0 — GPL-3.0",
                "serde v1.0.1 — MIT OR Apache-2.0",
                "vide v0.1.0 — licence non déclarée",
            ]
        );
        assert_eq!(copie_a_gauche(&liste), ["mauvaise v1.0.0 — GPL-3.0"]);
    }
}
