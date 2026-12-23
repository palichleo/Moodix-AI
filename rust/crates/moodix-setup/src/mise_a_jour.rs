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
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use moodix_core::{Annulation, Code, Probleme};
use serde::{Deserialize, Serialize};

use crate::canal::{self, Canal, DernierVu, Offre, Telechargeable};
use crate::disposition::{self, Actuelle, Disposition};
use crate::installation;
use crate::local::{bootstrap, repond};
use crate::paquet;
use crate::source::{self, SourcePaquet};
use crate::sur;
use crate::verrou;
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

/// Ce que `preparer` fait en ce moment.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pas {
    Telechargement,
    Installation,
}

/// Cette version est déjà là, entière et vérifiée : une mise à jour préparée, puis remise à plus tard.
fn deja_prete(dossier: &Path, version: &str) -> bool {
    disposition::lire_json::<paquet::Manifeste>(&dossier.join(paquet::MANIFESTE)).is_some_and(|manifeste| {
        manifeste.version == version && paquet::fichiers_abimes(dossier, &manifeste, |_, _| {}).is_empty()
    })
}

/// Télécharge et extrait la nouvelle version à côté de celle en place. Rien n'est basculé. `avancee(pas, fait, total)`,
/// en octets. Coupée, elle reprend où elle en était.
pub async fn preparer(
    disposition: &Disposition,
    version: &Version,
    paquet: &Telechargeable,
    annulation: &Annulation,
    mut avancee: impl FnMut(Pas, u64, u64),
) -> Result<(), Probleme> {
    let nom = version.to_string();
    if deja_prete(&disposition.version(&nom), &nom) {
        return Ok(());
    }
    let telechargement = disposition
        .versions()
        .join(".telechargements")
        .join(source::nom_du_paquet(&nom));
    source::telecharger(paquet, &telechargement, annulation, |fait, total| {
        avancee(Pas::Telechargement, fait, total)
    })
    .await?;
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
        ouvert.extraire(
            &cible,
            &Default::default(),
            |fait, total, _| avancee(Pas::Installation, fait, total),
            &|| annulation.est_annulee(),
        )?;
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
    // Annulée : gardé, il est déjà vérifié ; « Mettre à jour » de nouveau ne le télécharge pas une seconde fois.
    if !annulation.est_annulee() {
        let _ = fs::remove_file(&telechargement);
    }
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

/// Attend que le serveur d'avant soit arrêté : plus rien sur le port, plus de `moodix.instance`.
fn attendre_l_arret(plan: &Plan) -> bool {
    let fin = Instant::now() + Duration::from_secs(plan.delai.max(5));
    // Un serveur qui plante en s'arrêtant laisse son fichier : son processus fini suffit alors.
    let instance = plan.donnees.join("moodix.instance");
    let parti = || match disposition::lire_json::<serde_json::Value>(&instance) {
        Some(dite) => dite["pid"]
            .as_u64()
            .and_then(|pid| u32::try_from(pid).ok())
            .is_some_and(|pid| !moodix_machine::processus::vivant(pid)),
        None => !instance.exists(),
    };
    while Instant::now() < fin {
        if !repond(plan.port) && parti() {
            return true;
        }
        thread::sleep(Duration::from_millis(200));
    }
    false
}

/// La base copiée avant la bascule : la nouvelle version peut changer son format (moodix-store garde aussi sa copie
/// avant une migration), et la version d'avant ne lirait plus une base plus récente.
pub fn sauvegarder_la_base(donnees: &Path, version: &str) -> Result<Option<PathBuf>, Probleme> {
    let base = donnees.join("moodix.sqlite");
    if !base.is_file() {
        return Ok(None);
    }
    let sauvegardes = donnees.join("sauvegardes");
    let dossier = sauvegardes.join(format!("avant-{version}"));
    fs::create_dir_all(&dossier).map_err(paquet::ecriture)?;
    for nom in ["moodix.sqlite", "moodix.sqlite-wal"] {
        let source = donnees.join(nom);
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
    let copie = sauvegarde.join("moodix.sqlite");
    // Tuée avant d'avoir fini, la nouvelle version a pu ne changer que le journal de la base (`-wal`), son format compris.
    let meme =
        |nom: &str| paquet::empreinte(&plan.donnees.join(nom)).ok() == paquet::empreinte(&sauvegarde.join(nom)).ok();
    if copie.is_file() && !(meme("moodix.sqlite") && meme("moodix.sqlite-wal")) {
        // Copiés à côté d'abord : la place manque, et rien de la base n'a encore bougé.
        let pret = |nom: &str| plan.donnees.join(format!("{nom}.remis"));
        let mut noms = vec!["moodix.sqlite", "moodix.sqlite-wal"];
        noms.retain(|nom| sauvegarde.join(nom).is_file());
        for nom in &noms {
            fs::copy(sauvegarde.join(nom), pret(nom)).map_err(|erreur| {
                let _ = fs::remove_file(pret(nom));
                paquet::ecriture(erreur)
            })?;
        }
        // Le journal d'abord : laissé, il se rejouerait sur la base remise.
        for nom in ["moodix.sqlite-wal", "moodix.sqlite-shm"] {
            match fs::remove_file(plan.donnees.join(nom)) {
                Err(erreur) if erreur.kind() != std::io::ErrorKind::NotFound => return Err(paquet::ecriture(erreur)),
                Ok(()) | Err(_) => {}
            }
        }
        for nom in noms {
            fs::rename(pret(nom), plan.donnees.join(nom)).map_err(paquet::ecriture)?;
        }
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
    // Jamais en même temps que l'installeur, qui écrirait dans la même installation.
    let _verrou = match verrou::ecrire_dans(&disposition.racine, Duration::from_secs(plan.delai.max(5))) {
        Ok(verrou) => verrou,
        Err(probleme) => return rouvrir(plan, &disposition, &probleme.texte()),
    };
    let sauvegarde = match sauvegarder_la_base(&plan.donnees, &plan.version) {
        Ok(sauvegarde) => sauvegarde,
        Err(probleme) => return rouvrir(plan, &disposition, &probleme.texte()),
    };
    if let Err(probleme) = disposition.basculer(&Actuelle {
        version: plan.version.clone(),
        precedente: Some(plan.precedente.clone()),
    }) {
        return rouvrir(plan, &disposition, &probleme.texte());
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

/// Rien n'a encore changé, mais la mise à jour ne peut pas se faire (le disque est plein, un installeur écrit) : Moodix,
/// déjà fermé, se rouvre dans sa version. Cette version-là reste proposée.
fn rouvrir(plan: &Plan, disposition: &Disposition, raison: &str) -> Statut {
    let (state, error, pid) = match lancer_et_confirmer(plan, disposition, &plan.precedente) {
        Ok(enfant) => ("rolled-back", raison.to_string(), Some(enfant.id())),
        Err(autre) => ("error", format!("{raison} Moodix ne redémarre pas ({autre})."), None),
    };
    ecrire_statut(&plan.donnees, state, &plan.version, &error, pid);
    Statut {
        state: state.into(),
        version: plan.version.clone(),
        error,
        pid,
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
    use std::io::{Read, Write};

    /// Sert `octets` à `fois` demandes, puis plus rien n'écoute.
    fn servir(octets: Vec<u8>, fois: usize) -> String {
        let porte = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let adresse = format!("http://{}/p.zip", porte.local_addr().unwrap());
        thread::spawn(move || {
            for flux in porte.incoming().take(fois) {
                let mut flux = flux.unwrap();
                let mut demande = [0u8; 2048];
                let _ = flux.read(&mut demande);
                let tete = format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    octets.len()
                );
                let _ = flux.write_all(tete.as_bytes()).and_then(|()| flux.write_all(&octets));
            }
        });
        adresse
    }

    /// La nouvelle version tuée juste après avoir changé le format : il n'est que dans le journal de la base.
    #[test]
    fn la_base_revient_meme_changee_dans_son_seul_journal() {
        let ici = tempfile::tempdir().unwrap();
        let (vive, donnees) = (ici.path().join("vive"), ici.path().join("donnees"));
        fs::create_dir_all(&vive).unwrap();
        fs::create_dir_all(&donnees).unwrap();
        drop(moodix_store::Base::ouvrir(&vive.join("moodix.sqlite")).unwrap());
        fs::copy(vive.join("moodix.sqlite"), donnees.join("moodix.sqlite")).unwrap();
        let sauvegarde = sauvegarder_la_base(&donnees, "0.9.9").unwrap().unwrap();
        let nouvelle = moodix_store::Base::ouvrir(&vive.join("moodix.sqlite")).unwrap();
        nouvelle.tenir().execute_batch("PRAGMA user_version = 99;").unwrap();
        for nom in ["moodix.sqlite", "moodix.sqlite-wal"] {
            fs::copy(vive.join(nom), donnees.join(nom)).unwrap();
        }
        let plan = Plan {
            racine: ici.path().to_path_buf(),
            version: "0.9.9".into(),
            precedente: "0.9.8".into(),
            port: 0,
            donnees: donnees.clone(),
            configuration: None,
            controle: false,
            delai: 5,
        };
        remettre_la_base(&plan, &sauvegarde).unwrap();
        // Rien d'autre que la base d'avant : ni son journal neuf, ni ce qui l'a préparée.
        let mut restes: Vec<_> = fs::read_dir(&donnees)
            .unwrap()
            .flatten()
            .map(|e| e.file_name())
            .collect();
        restes.sort();
        assert_eq!(restes, ["moodix.sqlite", "sauvegardes"]);
        moodix_store::Base::ouvrir(&donnees.join("moodix.sqlite")).unwrap();
    }

    #[tokio::test]
    async fn la_nouvelle_version_se_prepare_a_cote_en_disant_son_avancee_et_ne_se_telecharge_qu_une_fois() {
        let ici = tempfile::tempdir().unwrap();
        let paquet = crate::essais_communs::faux_paquet(ici.path(), "0.9.9");
        let (sha256, taille) = paquet::empreinte(&paquet).unwrap();
        let disposition = Disposition {
            racine: ici.path().join("racine"),
        };
        let decrit = Telechargeable {
            systeme: std::env::consts::OS.into(),
            processeur: std::env::consts::ARCH.into(),
            adresse: servir(fs::read(&paquet).unwrap(), 1),
            taille,
            sha256,
        };
        let version = Version::lire("0.9.9").unwrap();
        let annulation = Annulation::new();
        let mut dites = Vec::new();
        preparer(&disposition, &version, &decrit, &annulation, |pas, fait, total| {
            dites.push((pas, fait, total))
        })
        .await
        .unwrap();
        let place = disposition.version("0.9.9");
        assert!(place.join(disposition::nom_programme()).is_file());
        assert!(disposition.actuelle().is_none(), "rien n'est basculé");
        assert!(dites.contains(&(Pas::Telechargement, taille, taille)), "{dites:?}");
        assert!(matches!(dites.last(), Some((Pas::Installation, fait, total)) if fait == total && *total > 0));
        let installe = dites.iter().position(|(pas, ..)| *pas == Pas::Installation).unwrap();
        assert!(dites[installe..].iter().all(|(pas, ..)| *pas == Pas::Installation));

        // Annulée au dernier moment puis redemandée : plus rien n'écoute, et elle est prête quand même.
        preparer(&disposition, &version, &decrit, &annulation, |_, _, _| {})
            .await
            .unwrap();
        // Abîmée depuis : elle n'est pas prise telle quelle.
        fs::write(place.join(disposition::nom_programme()), "autre chose").unwrap();
        assert!(
            preparer(&disposition, &version, &decrit, &annulation, |_, _, _| {})
                .await
                .is_err()
        );
    }
}
