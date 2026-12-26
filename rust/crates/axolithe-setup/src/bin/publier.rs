//! L'outil de publication (rust/outils/CLES.md, rust/outils/fabriquer.mjs) :
//! - `cle` : crée la clé privée qui signe les manifestes (gardée par l'utilisateur, jamais dans git) et dit la
//!   clé publique, à mettre dans `crates/axolithe-setup/cle-publique.txt` ;
//! - `paquet` : le paquet d'une version (le dossier de la version tel qu'il sera installé) ;
//! - `complet` : l'installeur complet (l'installeur et le paquet collés) ;
//! - `canal` : le manifeste d'un canal et sa signature ;
//! - `verifier` : un manifeste et sa signature, avec les clés de ce programme.

use std::path::PathBuf;
use std::process::ExitCode;

use axolithe_setup::canal::{self, Canal, Telechargeable};
use axolithe_setup::version::Version;
use axolithe_setup::{paquet, source};
use clap::{Parser, Subcommand};

#[derive(Parser)]
#[command(
    name = "axolithe-publier",
    about = "Publier une version d'Axolithe : clé, paquet, manifeste signé."
)]
struct Ligne {
    #[command(subcommand)]
    commande: Commande,
}

#[derive(Subcommand)]
enum Commande {
    /// Crée une clé de signature dans `vers` (refusé s'il existe), et dit sa clé publique.
    Cle {
        #[arg(long)]
        vers: PathBuf,
    },
    /// Fabrique le paquet de `dossier` (la version telle qu'elle sera installée).
    Paquet {
        #[arg(long)]
        dossier: PathBuf,
        #[arg(long)]
        version: String,
        #[arg(long)]
        vers: PathBuf,
    },
    /// Colle un paquet à la fin de l'installeur : l'installeur complet.
    Complet {
        #[arg(long)]
        installeur: PathBuf,
        #[arg(long)]
        paquet: PathBuf,
        #[arg(long)]
        vers: PathBuf,
    },
    /// Écrit `canal.json` et `canal.json.sig` dans `vers` : la version, ses paquets (un par système, nommés
    /// `axolithe-<version>-<système>-<processeur>.zip`, publiés sous `adresse`), signés par la clé `cle`.
    Canal {
        #[arg(long)]
        version: String,
        #[arg(long)]
        numero: u64,
        #[arg(long, default_value = "stable")]
        canal: String,
        /// Les paquets (plusieurs systèmes : l'option répétée).
        #[arg(long = "paquet", required = true)]
        paquets: Vec<PathBuf>,
        /// Les installeurs complets, le cas échéant.
        #[arg(long = "installeur")]
        installeurs: Vec<PathBuf>,
        /// L'adresse où les fichiers seront publiés (sans le nom du fichier).
        #[arg(long)]
        adresse: String,
        #[arg(long)]
        cle: PathBuf,
        #[arg(long)]
        vers: PathBuf,
    },
    /// Vérifie un manifeste et sa signature (`<fichier>.sig`) avec les clés de ce programme.
    Verifier {
        canal: PathBuf,
        #[arg(long, default_value = "stable")]
        nom: String,
    },
}

fn main() -> ExitCode {
    match executer(Ligne::parse().commande) {
        Ok(()) => ExitCode::SUCCESS,
        Err(texte) => {
            eprintln!("{texte}");
            ExitCode::FAILURE
        }
    }
}

fn lire_cle(chemin: &std::path::Path) -> Result<[u8; 32], String> {
    let texte = std::fs::read_to_string(chemin).map_err(|e| format!("{} : {e}", chemin.display()))?;
    hex::decode(texte.trim())
        .ok()
        .and_then(|octets| octets.try_into().ok())
        .ok_or_else(|| format!("{} : pas une clé (64 caractères hexadécimaux)", chemin.display()))
}

/// Le système et le processeur d'un paquet, lus dans son manifeste.
fn decrire(chemin: &std::path::Path, adresse: &str) -> Result<(Telechargeable, String), String> {
    let lu = source::SourcePaquet::Fichier(chemin.to_path_buf());
    let manifeste = source::manifeste(&lu).map_err(|p| p.texte())?;
    let (sha256, taille) = paquet::empreinte(chemin).map_err(|e| e.to_string())?;
    let nom = chemin
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    Ok((
        Telechargeable {
            systeme: manifeste.systeme,
            processeur: manifeste.processeur,
            adresse: format!("{}/{nom}", adresse.trim_end_matches('/')),
            taille,
            sha256,
        },
        manifeste.version,
    ))
}

/// Le jour, en temps universel : `2026-12-22` (le calendrier grégorien, compté depuis le 1er mars de l'an 0).
fn aujourd_hui() -> String {
    let secondes = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    jour_de(secondes / 86_400)
}

fn jour_de(depuis_1970: u64) -> String {
    let jours = depuis_1970 + 719_468;
    let (ere, reste) = (jours / 146_097, jours % 146_097);
    let annee = (reste - reste / 1_460 + reste / 36_524 - reste / 146_096) / 365;
    let du_1er_mars = reste - (365 * annee + annee / 4 - annee / 100);
    let mois = (5 * du_1er_mars + 2) / 153;
    let jour = du_1er_mars - (153 * mois + 2) / 5 + 1;
    let (mois, plus) = if mois < 10 { (mois + 3, 0) } else { (mois - 9, 1) };
    format!("{:04}-{mois:02}-{jour:02}", annee + ere * 400 + plus)
}

#[cfg(test)]
#[test]
fn le_jour_se_dit_comme_dans_un_calendrier() {
    for (jours, dit) in [
        (0, "1970-01-01"),
        (11_016, "2000-02-29"),
        (20_809, "2026-12-22"),
        (20_818, "2026-12-31"),
    ] {
        assert_eq!(jour_de(jours), dit);
    }
}

fn executer(commande: Commande) -> Result<(), String> {
    match commande {
        Commande::Cle { vers } => {
            if vers.exists() {
                return Err(format!("{} existe déjà : une clé ne s'écrase jamais.", vers.display()));
            }
            let privee: [u8; 32] = rand::random();
            std::fs::write(&vers, hex::encode(privee)).map_err(|e| e.to_string())?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&vers, std::fs::Permissions::from_mode(0o600)).map_err(|e| e.to_string())?;
            }
            println!("{}", canal::publique(&privee));
            eprintln!(
                "Clé privée écrite dans {}. Gardez-la hors du dépôt, et une copie hors de cet ordinateur.\n\
                 La clé publique (ci-dessus) va dans rust/crates/axolithe-setup/cle-publique.txt.",
                vers.display()
            );
            Ok(())
        }
        Commande::Paquet { dossier, version, vers } => {
            let version = Version::lire(&version).ok_or("version illisible")?;
            let manifeste = paquet::fabriquer(&dossier, &version, &vers).map_err(|p| p.texte())?;
            eprintln!(
                "{} : {} fichiers, {} octets",
                vers.display(),
                manifeste.fichiers.len(),
                manifeste.taille()
            );
            Ok(())
        }
        Commande::Complet {
            installeur,
            paquet: le_paquet,
            vers,
        } => {
            source::coller(&installeur, &le_paquet, &vers).map_err(|e| e.to_string())?;
            if source::integre(&vers).is_none() {
                return Err("l'installeur complet ne se relit pas".into());
            }
            Ok(())
        }
        Commande::Canal {
            version,
            numero,
            canal: nom,
            paquets,
            installeurs,
            adresse,
            cle,
            vers,
        } => {
            let privee = lire_cle(&cle)?;
            let mut decrits = Vec::new();
            for chemin in &paquets {
                let (decrit, sa_version) = decrire(chemin, &adresse)?;
                if sa_version != version {
                    return Err(format!(
                        "{} est la version {sa_version}, pas {version}",
                        chemin.display()
                    ));
                }
                decrits.push(decrit);
            }
            let mut complets = Vec::new();
            for chemin in &installeurs {
                let porte =
                    source::integre(chemin).ok_or_else(|| format!("{} ne porte pas de paquet", chemin.display()))?;
                let manifeste = porte.ouvrir().map_err(|p| p.texte())?.manifeste;
                let (sha256, taille) = paquet::empreinte(chemin).map_err(|e| e.to_string())?;
                let nom_fichier = chemin
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default();
                complets.push(Telechargeable {
                    systeme: manifeste.systeme,
                    processeur: manifeste.processeur,
                    adresse: format!("{}/{nom_fichier}", adresse.trim_end_matches('/')),
                    taille,
                    sha256,
                });
            }
            let manifeste = Canal {
                format: 1,
                canal: nom,
                numero,
                version,
                publie: aujourd_hui(),
                paquets: decrits,
                installeurs: complets,
            };
            let octets = serde_json::to_vec_pretty(&manifeste).map_err(|e| e.to_string())?;
            std::fs::create_dir_all(&vers).map_err(|e| e.to_string())?;
            std::fs::write(vers.join("canal.json"), &octets).map_err(|e| e.to_string())?;
            std::fs::write(vers.join("canal.json.sig"), canal::signer(&octets, &privee)).map_err(|e| e.to_string())?;
            eprintln!(
                "canal.json et canal.json.sig écrits dans {} (clé publique {}).",
                vers.display(),
                canal::publique(&privee)
            );
            Ok(())
        }
        Commande::Verifier { canal: chemin, nom } => {
            let octets = std::fs::read(&chemin).map_err(|e| e.to_string())?;
            let signature =
                std::fs::read_to_string(paquet::avec_suffixe(&chemin, ".sig")).map_err(|e| e.to_string())?;
            let lu = canal::verifier(&octets, &signature, &canal::cles_du_programme(), &nom).map_err(|p| p.texte())?;
            println!(
                "{} n° {} : version {}, {} paquets",
                lu.canal,
                lu.numero,
                lu.version,
                lu.paquets.len()
            );
            Ok(())
        }
    }
}
