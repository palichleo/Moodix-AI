//! Les mises à jour d'un Moodix installé.
//!
//! 1. Chercher (le serveur, au lancement et sur le bouton) : le manifeste signé du canal ; une version strictement
//!    plus récente que celle en place, jamais plus ancienne qu'un manifeste déjà vu (`canal`).
//! 2. Préparer (le serveur, sur « Installer », jamais pendant une création) : le paquet téléchargé, vérifié,
//!    extrait dans `versions/<nouvelle>`, à côté de la version en place, qui ne bouge pas.
//! 3. Appliquer (le lanceur de la racine, `--appliquer-maj <plan>`, détaché, une fois le serveur arrêté) : la base
//!    sauvegardée, la bascule (`actuelle.json`), la nouvelle version lancée sur le même port ; si elle ne répond pas
//!    avec sa version et le jeton donné dans la minute, elle est arrêtée, la base remise, la version d'avant
//!    rebasculée et relancée. Ce que la page lit : `update-status.json` des données, comme avant.

use std::fs;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use moodix_core::{Annulation, Code, Probleme};
use serde::{Deserialize, Serialize};

use crate::canal::{self, Canal, DernierVu, Offre, Telechargeable};
use crate::disposition::{self, Actuelle, Disposition};
use crate::installation;
use crate::paquet;
use crate::source::{self, SourcePaquet};
use crate::sur;
use crate::version::Version;

pub const STATUT: &str = "update-status.json";
/// La dernière version qui n'a pas démarré : elle n'est plus proposée (une plus récente, si).
const REFUSEE: &str = "version-refusee.json";
const DOSSIER: &str = "mises-a-jour";

pub fn dossier(donnees: &Path) -> PathBuf {
    donnees.join(DOSSIER)
}

/// Ce qu'un canal propose à l'installation `disposition` ; le dernier manifeste vu est gardé dans les données.
pub async fn chercher(
    disposition: &Disposition,
    donnees: &Path,
    nom: &str,
    adresses: (&str, &str),
) -> Result<Offre, Probleme> {
    let installee = disposition
        .actuelle()
        .and_then(|a| Version::lire(&a.version))
        .ok_or_else(|| disposition::non_installe(&disposition.racine))?;
    let lu: Canal = source::lire_canal(adresses.0, adresses.1, nom).await?;
    let fichier_vu = dossier(donnees).join("canal-vu.json");
    let vu = canal::dernier_vu(&fichier_vu);
    let mut offre = canal::offre(&lu, &installee, &vu)?;
    let refusee: Option<String> = disposition::lire_json(&dossier(donnees).join(REFUSEE));
    if let Offre::Nouvelle { version, .. } = &offre
        && refusee.as_deref() == Some(version.to_string().as_str())
    {
        offre = Offre::Rien;
    }
    if vu.canal != lu.canal || lu.numero > vu.numero {
        disposition::ecrire_json(
            &fichier_vu,
            &DernierVu {
                canal: lu.canal.clone(),
                numero: lu.numero,
            },
        )?;
    }
    Ok(offre)
}

/// Télécharge et extrait la nouvelle version à côté de celle en place. Rien n'est basculé.
pub async fn preparer(
    disposition: &Disposition,
    version: &Version,
    paquet: &Telechargeable,
    annulation: &Annulation,
    avancee: impl FnMut(u64, u64),
) -> Result<(), Probleme> {
    let nom = version.to_string();
    let telechargement = disposition
        .versions()
        .join(".telechargements")
        .join(source::nom_du_paquet(&nom));
    source::telecharger(paquet, &telechargement, annulation, avancee).await?;
    let dossier_version = disposition.version(&nom);
    let partie = paquet::avec_suffixe(&dossier_version, ".partie");
    let resultat = (|| -> Result<(), Probleme> {
        let mut ouvert = SourcePaquet::Fichier(telechargement.clone()).ouvrir()?;
        if ouvert.manifeste.version != nom || !ouvert.manifeste.pour_ce_systeme() {
            return Err(Probleme::new(Code::MiseAJourRefusee).avec("raison", "le paquet n’est pas celui annoncé"));
        }
        let cible = if dossier_version.is_dir() {
            dossier_version.clone()
        } else {
            partie.clone()
        };
        sur::sans_lien_depuis(&disposition.racine, &cible).map_err(Probleme::interne)?;
        fs::create_dir_all(&cible).map_err(paquet::ecriture)?;
        ouvert.extraire(&cible, &Default::default(), |_, _, _| {}, &|| annulation.est_annulee())?;
        if cible == partie {
            moodix_core::fichiers::renommer_avec_reessai(
                &partie,
                &dossier_version,
                moodix_core::fichiers::ESSAIS_LONGS,
            )
            .map_err(paquet::ecriture)?;
        }
        Ok(())
    })();
    let _ = fs::remove_file(&telechargement);
    resultat
}

/// Le plan donné au lanceur.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Plan {
    pub racine: PathBuf,
    pub version: String,
    pub precedente: String,
    pub port: u16,
    pub donnees: PathBuf,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub configuration: Option<PathBuf>,
    /// Le serveur d'avant était tenu par une fenêtre : le nouveau l'est aussi (`moodix serve --controle`).
    #[serde(default)]
    pub controle: bool,
    /// Le temps laissé à une version pour répondre, en secondes (une minute ; moins dans les essais).
    pub delai: u64,
}

/// Ce que la page lit pendant et après (`GET /api/updates/install`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Statut {
    pub state: String,
    pub version: String,
    pub error: String,
    pub pid: Option<u32>,
}

pub fn ecrire_statut(donnees: &Path, state: &str, version: &str, error: &str, pid: Option<u32>) {
    let statut = Statut {
        state: state.into(),
        version: version.into(),
        error: error.into(),
        pid,
    };
    if let Err(probleme) = disposition::ecrire_json(&donnees.join(STATUT), &statut) {
        tracing::warn!("statut de la mise à jour non écrit : {probleme}");
    }
}

/// Écrit le plan et lance le lanceur de la racine qui l'appliquera, détaché du serveur.
pub fn lancer_l_assistant(disposition: &Disposition, plan: &Plan) -> Result<(), Probleme> {
    let chemin = dossier(&plan.donnees).join("plan.json");
    disposition::ecrire_json(&chemin, plan)?;
    let mut commande = Command::new(disposition.lanceur());
    commande
        .arg("--appliquer-maj")
        .arg(&chemin)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    detacher(&mut commande);
    commande
        .spawn()
        .map_err(|erreur| Probleme::new(Code::MiseAJourRefusee).avec("raison", &erreur))?;
    Ok(())
}

/// Un processus qui survit à celui qui l'a lancé, sans fenêtre de console.
pub fn detacher(commande: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        commande.creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        commande.process_group(0);
    }
}

/// Le port répond-il ?
fn repond(port: u16) -> bool {
    TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], port)), Duration::from_millis(300)).is_ok()
}

/// `GET /api/bootstrap?brief=1` sur 127.0.0.1 (sans bibliothèque HTTP : le lanceur reste petit).
fn bootstrap(port: u16) -> Option<serde_json::Value> {
    let mut flux =
        TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], port)), Duration::from_secs(2)).ok()?;
    flux.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
    write!(
        flux,
        "GET /api/bootstrap?brief=1 HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAccept: application/json\r\nConnection: close\r\n\r\n"
    )
    .ok()?;
    let mut reponse = Vec::new();
    flux.take(4 << 20).read_to_end(&mut reponse).ok()?;
    let texte = String::from_utf8_lossy(&reponse);
    let (entetes, corps) = texte.split_once("\r\n\r\n")?;
    if !entetes.starts_with("HTTP/1.1 200") {
        return None;
    }
    let corps = if entetes.to_ascii_lowercase().contains("transfer-encoding: chunked") {
        dechunker(corps)?
    } else {
        corps.to_string()
    };
    serde_json::from_str(&corps).ok()
}

fn dechunker(mut reste: &str) -> Option<String> {
    let mut corps = String::new();
    loop {
        let (taille, apres) = reste.split_once("\r\n")?;
        let taille = usize::from_str_radix(taille.split(';').next()?.trim(), 16).ok()?;
        if taille == 0 {
            return Some(corps);
        }
        corps.push_str(apres.get(..taille)?);
        reste = apres.get(taille + 2..)?;
    }
}

/// Attend que le serveur d'avant soit arrêté : plus rien sur le port, plus de `moodix.instance`.
fn attendre_l_arret(plan: &Plan) -> bool {
    let fin = Instant::now() + Duration::from_secs(plan.delai.max(5));
    while Instant::now() < fin {
        if !repond(plan.port) && !plan.donnees.join("moodix.instance").exists() {
            return true;
        }
        thread::sleep(Duration::from_millis(200));
    }
    false
}

/// La base copiée avant la bascule : la nouvelle version peut changer son format (moodix-store garde aussi sa copie
/// avant une migration), et la version d'avant ne lirait plus une base plus récente.
fn sauvegarder_la_base(plan: &Plan) -> Result<Option<PathBuf>, Probleme> {
    let base = plan.donnees.join("moodix.sqlite");
    if !base.is_file() {
        return Ok(None);
    }
    let sauvegardes = plan.donnees.join("sauvegardes");
    let dossier = sauvegardes.join(format!("avant-{}", plan.version));
    fs::create_dir_all(&dossier).map_err(paquet::ecriture)?;
    for nom in ["moodix.sqlite", "moodix.sqlite-wal"] {
        let source = plan.donnees.join(nom);
        if source.is_file() {
            fs::copy(&source, dossier.join(nom)).map_err(paquet::ecriture)?;
        }
    }
    // Les trois dernières seulement.
    if let Ok(entrees) = fs::read_dir(&sauvegardes) {
        let mut toutes: Vec<(std::time::SystemTime, PathBuf)> = entrees
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with("avant-"))
            .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
            .collect();
        toutes.sort();
        while toutes.len() > 3 {
            let (_, vieille) = toutes.remove(0);
            let _ = sur::effacer_dossier(&vieille);
        }
    }
    Ok(Some(dossier))
}

/// La base remise telle qu'avant la bascule, si la nouvelle version l'a changée.
fn remettre_la_base(plan: &Plan, sauvegarde: &Path) -> Result<(), Probleme> {
    let base = plan.donnees.join("moodix.sqlite");
    let copie = sauvegarde.join("moodix.sqlite");
    let meme = |a: &Path, b: &Path| paquet::empreinte(a).ok() == paquet::empreinte(b).ok();
    if copie.is_file() && !meme(&base, &copie) {
        fs::copy(&copie, &base).map_err(paquet::ecriture)?;
        let wal = sauvegarde.join("moodix.sqlite-wal");
        if wal.is_file() {
            fs::copy(&wal, plan.donnees.join("moodix.sqlite-wal")).map_err(paquet::ecriture)?;
        } else {
            let _ = fs::remove_file(plan.donnees.join("moodix.sqlite-wal"));
        }
        let _ = fs::remove_file(plan.donnees.join("moodix.sqlite-shm"));
    }
    Ok(())
}

/// Lance `version` sur le port du plan ; elle doit répondre avec sa version et le jeton donné.
fn lancer_et_confirmer(plan: &Plan, disposition: &Disposition, version: &str) -> Result<Child, String> {
    let programme = disposition.version(version).join(disposition::nom_programme());
    let jeton = uuid::Uuid::new_v4().to_string();
    let journal = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dossier(&plan.donnees).join("relance.log"))
        .map_err(|e| e.to_string())?;
    let mut commande = Command::new(&programme);
    commande
        .arg("serve")
        .arg("--port")
        .arg(plan.port.to_string())
        .arg("--data-dir")
        .arg(&plan.donnees)
        .env("MOODIX_MAJ_JETON", &jeton)
        .stdin(Stdio::null())
        .stdout(journal.try_clone().map_err(|e| e.to_string())?)
        .stderr(journal);
    if plan.controle {
        commande.arg("--controle");
    }
    if let Some(configuration) = &plan.configuration {
        commande.env("MOODIX_CONFIGURATION", configuration);
    }
    detacher(&mut commande);
    let mut enfant = commande.spawn().map_err(|e| format!("{} : {e}", programme.display()))?;
    let fin = Instant::now() + Duration::from_secs(plan.delai);
    while Instant::now() < fin {
        if let Ok(Some(code)) = enfant.try_wait() {
            return Err(format!("la version {version} s’est arrêtée ({code})"));
        }
        if let Some(reponse) = bootstrap(plan.port)
            && reponse["version"].as_str() == Some(version)
            && reponse["updateNonce"].as_str() == Some(jeton.as_str())
        {
            return Ok(enfant);
        }
        thread::sleep(Duration::from_millis(150));
    }
    let _ = enfant.kill();
    let _ = enfant.wait();
    Err(format!("la version {version} n’a pas répondu dans le temps donné"))
}

/// Applique un plan (le lanceur, détaché). Rend l'état final écrit dans `update-status.json`.
pub fn appliquer(plan: &Plan) -> Statut {
    let disposition = Disposition {
        racine: plan.racine.clone(),
    };
    let lire = || disposition::lire_json::<Statut>(&plan.donnees.join(STATUT));
    let finir = |state: &str, error: String, pid: Option<u32>| {
        ecrire_statut(&plan.donnees, state, &plan.version, &error, pid);
        lire().unwrap_or(Statut {
            state: state.into(),
            version: plan.version.clone(),
            error,
            pid,
        })
    };
    ecrire_statut(&plan.donnees, "installing", &plan.version, "", None);
    if !attendre_l_arret(plan) {
        return finir(
            "error",
            "Moodix ne s’est pas arrêté : la mise à jour attend le prochain lancement.".into(),
            None,
        );
    }
    let sauvegarde = match sauvegarder_la_base(plan) {
        Ok(sauvegarde) => sauvegarde,
        Err(probleme) => return finir("error", probleme.texte(), None),
    };
    if let Err(probleme) = disposition.basculer(&Actuelle {
        version: plan.version.clone(),
        precedente: Some(plan.precedente.clone()),
    }) {
        return finir("error", probleme.texte(), None);
    }
    ecrire_statut(&plan.donnees, "restarting", &plan.version, "", None);
    match lancer_et_confirmer(plan, &disposition, &plan.version) {
        Ok(enfant) => {
            let version = disposition.version(&plan.version);
            for (outil, place) in [
                (disposition::outil_lanceur(), disposition.lanceur()),
                (disposition::outil_installeur(), disposition.installeur()),
            ] {
                if version.join(outil).is_file()
                    && let Err(probleme) = installation::poser_outil(&version.join(outil), &place)
                {
                    tracing::warn!("{} : {probleme}", place.display());
                }
            }
            installation::effacer_anciennes_versions(&disposition);
            finir("done", String::new(), Some(enfant.id()))
        }
        Err(raison) => revenir(plan, &disposition, sauvegarde.as_deref(), &raison),
    }
}

fn revenir(plan: &Plan, disposition: &Disposition, sauvegarde: Option<&Path>, raison: &str) -> Statut {
    let finir = |state: &str, error: String, pid: Option<u32>| {
        ecrire_statut(&plan.donnees, state, &plan.version, &error, pid);
        Statut {
            state: state.into(),
            version: plan.version.clone(),
            error,
            pid,
        }
    };
    if let Some(sauvegarde) = sauvegarde
        && let Err(probleme) = remettre_la_base(plan, sauvegarde)
    {
        return finir(
            "error",
            format!(
                "La mise à jour a échoué ({raison}), et la base n’a pas pu être remise : sa copie est dans {}. {}",
                sauvegarde.display(),
                probleme.texte()
            ),
            None,
        );
    }
    let retour = disposition.basculer(&Actuelle {
        version: plan.precedente.clone(),
        precedente: None,
    });
    if let Err(probleme) = retour {
        return finir(
            "error",
            format!("La mise à jour a échoué ({raison}). {}", probleme.texte()),
            None,
        );
    }
    // Cette version ne sera plus proposée : seule une plus récente le sera. Son dossier part.
    if let Err(probleme) = disposition::ecrire_json(&dossier(&plan.donnees).join(REFUSEE), &plan.version) {
        tracing::warn!("{probleme}");
    }
    let _ = sur::effacer_dossier(&disposition.version(&plan.version));
    match lancer_et_confirmer(plan, disposition, &plan.precedente) {
        Ok(enfant) => finir(
            "rolled-back",
            format!("La mise à jour a échoué ; la version précédente a été restaurée. {raison}"),
            Some(enfant.id()),
        ),
        Err(autre) => finir(
            "error",
            format!("La mise à jour a échoué ({raison}), et la version précédente ne redémarre pas ({autre})."),
            None,
        ),
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn un_corps_en_morceaux_se_relit() {
        assert_eq!(
            dechunker("5\r\nhello\r\n6\r\n world\r\n0\r\n\r\n").as_deref(),
            Some("hello world")
        );
        assert_eq!(dechunker("zz\r\n"), None);
    }
}
