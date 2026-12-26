//! Les mises à jour d'un Axolithe installé.
//!
//! 1. Chercher (le serveur, au lancement et sur le bouton) : le manifeste signé du canal ; une version strictement
//!    plus récente que celle en place, jamais plus ancienne qu'un manifeste déjà vu (`canal`).
//! 2. Préparer (le serveur, sur « Installer », jamais pendant une création) : le paquet téléchargé, vérifié,
//!    extrait dans `versions/<nouvelle>`, à côté de la version en place, qui ne bouge pas.
//! 3. Appliquer (le lanceur de la racine, `--appliquer-maj <plan>`, détaché, une fois le serveur arrêté, ou arrêté de
//!    force s'il reste bloqué) : la base sauvegardée, la bascule (`actuelle.json`), la nouvelle version lancée sur le même
//!    port ; si elle ne répond pas avec sa version et le jeton donné dans la minute, elle est arrêtée, la base remise, la
//!    version d'avant rebasculée et relancée. Ce que la page lit : `update-status.json` des données, comme avant.
//! 4. Coupée entre la bascule et la réponse de la nouvelle version (le courant) : le double clic suivant la finit
//!    (`finir_la_coupee`), par le même chemin. Une version posée par l'installeur (`a_confirmer`) s'essaie de même.

use std::fs;
use std::net::{Ipv4Addr, TcpListener};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use axolithe_core::ancien_nom::{dans, des_deux, en_place};
use axolithe_core::{Annulation, Code, Probleme};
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

pub use axolithe_store::effacement::STATUT;
/// La dernière version qui n'a pas démarré : elle n'est plus proposée (une plus récente, si).
const REFUSEE: &str = "version-refusee.json";
const DOSSIER: &str = "mises-a-jour";
const PLAN: &str = "plan.json";
/// La version d'avant est en train de revenir : coupé là, ce retour se finit, la nouvelle version n'est plus essayée.
const REVIENT: &str = "rolling-back";
/// Un serveur finit ce qu'il a commencé avant de s'arrêter, en deux minutes au plus : attendu plus que cela, il est bloqué.
const ARRET: Duration = Duration::from_secs(5 * 60);
/// La base, et le journal que laisse un serveur qui a planté. (Une copie garde le nom que la base portait.)
const BASE: [&str; 2] = ["axolithe.sqlite", "axolithe.sqlite-wal"];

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
    // Dit d'avance : le disque rempli, Axolithe ouvert ne pourrait plus rien enregistrer.
    installation::place_du_paquet(&disposition.racine, paquet)?;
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
            axolithe_core::fichiers::renommer_avec_reessai(
                &partie,
                &dossier_version,
                axolithe_core::fichiers::ESSAIS_LONGS,
            )
            .map_err(paquet::ecriture)?;
        }
        Ok(())
    })();
    // Annulée : tout est gardé, et déjà vérifié ; « Mettre à jour » de nouveau ne le télécharge pas une seconde fois.
    if !annulation.est_annulee() {
        let _ = fs::remove_file(&telechargement);
        let _ = sur::effacer_dossier(&partie);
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
    /// Le serveur d'avant était tenu par une fenêtre : le nouveau l'est aussi (`axolithe serve --controle`).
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
    let chemin = dossier(&plan.donnees).join(PLAN);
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

/// Attend que le serveur d'avant soit parti : personne ne tient les données, plus rien sur le port, et `axolithe.instance`
/// ne nomme plus un processus vivant. Passé `arret`, il est bloqué : arrêté de force, lui seul (le numéro qu'il avait écrit,
/// et un programme de cette installation), et seules les données comptent ensuite. L'arrêt refusé, il est attendu.
/// Faux : il est parti et un autre Axolithe tient déjà les données, jamais un second à côté de lui.
fn attendre_l_arret(plan: &Plan, disposition: &Disposition, arret: Duration) -> bool {
    let fin = Instant::now() + arret;
    // Celui d'une version d'avant écrit sous l'ancien nom.
    let instances = des_deux(&plan.donnees, "axolithe.instance");
    let numero = |dite: &serde_json::Value| dite["pid"].as_u64().and_then(|pid| u32::try_from(pid).ok());
    // Celui qui s'arrête, lu tout de suite : un Axolithe ouvert ensuite n'est jamais visé.
    let mut ancien = instances
        .iter()
        .find_map(|instance| disposition::lire_json(instance).as_ref().and_then(numero));
    // Un serveur qui plante en s'arrêtant laisse son fichier : son processus fini suffit alors.
    let parti = |instance: &PathBuf| match disposition::lire_json::<serde_json::Value>(instance) {
        Some(dite) => numero(&dite).is_some_and(|pid| !axolithe_machine::processus::vivant(pid)),
        None => !instance.exists(),
    };
    loop {
        let tard = Instant::now() >= fin;
        // Le serveur tient ce verrou tant qu'il vit.
        let tenues = axolithe_core::verrous::tenu(&plan.donnees);
        if !tenues && (tard || (!repond(plan.port) && instances.iter().all(parti))) {
            return true;
        }
        if tard
            && tenues
            && let Some(pid) = ancien
        {
            if !axolithe_machine::processus::vivant(pid) {
                return false;
            }
            if axolithe_machine::processus::arreter_de_force(pid, &disposition.versions()) {
                tracing::warn!("Axolithe d’avant bloqué : arrêté (processus {pid})");
                ancien = None;
                continue;
            }
        }
        thread::sleep(Duration::from_millis(200));
    }
}

/// Le port `prefere` s'il est libre, sinon un de ceux d'Axolithe, sinon n'importe lequel : pris par un autre programme, ce
/// n'est pas la faute de la nouvelle version.
fn port_libre(prefere: u16) -> u16 {
    [prefere]
        .into_iter()
        .chain(axolithe_core::PORTS)
        .chain([0])
        .filter(|port| *port == 0 || !repond(*port))
        .find_map(|port| TcpListener::bind((Ipv4Addr::LOCALHOST, port)).ok()?.local_addr().ok())
        .map_or(prefere, |libre| libre.port())
}

/// La base copiée avant la bascule : la nouvelle version peut changer son format (axolithe-store garde aussi sa copie
/// avant une migration), et la version d'avant ne lirait plus une base plus récente.
pub fn sauvegarder_la_base(donnees: &Path, version: &str) -> Result<Option<PathBuf>, Probleme> {
    if !dans(donnees, BASE[0]).is_file() {
        return Ok(None);
    }
    let sauvegardes = axolithe_store::effacement::sauvegardes(donnees);
    let dossier = axolithe_store::effacement::avant(donnees, version);
    // Refaite de rien : le journal d'une tentative d'avant se rejouerait sur la base de maintenant.
    sur::effacer_dossier(&dossier).map_err(paquet::ecriture)?;
    fs::create_dir_all(&dossier).map_err(paquet::ecriture)?;
    for nom in BASE {
        let source = dans(donnees, nom);
        if let Some(nom) = source.file_name().filter(|_| source.is_file()) {
            let copie = dossier.join(nom);
            fs::copy(&source, &copie).map_err(paquet::ecriture)?;
            // Sur le disque avant la bascule : le courant coupé, c'est elle qui revient.
            let ecrite = fs::OpenOptions::new().write(true).open(&copie);
            ecrite.and_then(|copie| copie.sync_all()).map_err(paquet::ecriture)?;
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

/// La base remise telle qu'avant la bascule : sa copie reprend sa place, d'un renommage. Rien à recopier (un disque plein
/// n'empêche pas de revenir), et coupée n'importe où, elle se finit en étant refaite.
fn remettre_la_base(donnees: &Path, sauvegarde: &Path) -> Result<(), Probleme> {
    let [base, journal] = BASE.map(|nom| en_place(sauvegarde, nom));
    let remettre = |copie: &Path| {
        let place = donnees.join(copie.file_name().unwrap_or_default());
        axolithe_core::fichiers::renommer_avec_reessai(copie, &place, axolithe_core::fichiers::ESSAIS_LONGS)
            .map_err(paquet::ecriture)
    };
    if base.is_file() {
        // Le journal de la nouvelle version d'abord : laissé, il se rejouerait sur la base remise.
        for nom in [BASE[1], "axolithe.sqlite-shm"] {
            sur::retirer_fichier(&dans(donnees, nom)).map_err(paquet::ecriture)?;
        }
        remettre(&base)?;
    }
    if journal.is_file() {
        remettre(&journal)?;
    }
    let _ = sur::effacer_dossier(sauvegarde);
    Ok(())
}

/// Lance `version` sur le port du plan ; elle doit répondre avec sa version et le jeton donné.
fn lancer_et_confirmer(plan: &Plan, disposition: &Disposition, version: &str) -> Result<Child, String> {
    let programme = disposition.programme_de(version);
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
        .stdin(Stdio::null())
        .stdout(journal.try_clone().map_err(|e| e.to_string())?)
        .stderr(journal);
    disposition::donner(&mut commande, &programme, "AXOLITHE_MAJ_JETON", &jeton);
    if plan.controle {
        commande.arg("--controle");
    }
    if let Some(configuration) = &plan.configuration {
        disposition::donner(&mut commande, &programme, "AXOLITHE_CONFIGURATION", configuration);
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

/// L'état final, écrit pour la page et rendu.
fn finir(plan: &Plan, state: &str, error: String, pid: Option<u32>) -> Statut {
    ecrire_statut(&plan.donnees, state, &plan.version, &error, pid);
    Statut {
        state: state.into(),
        version: plan.version.clone(),
        error,
        pid,
    }
}

/// Applique un plan (le lanceur, détaché). Rend l'état final écrit dans `update-status.json`.
pub fn appliquer(plan: &Plan) -> Statut {
    appliquer_apres(plan, ARRET)
}

/// Le même, le serveur d'avant tenu pour bloqué après `arret` (les essais n'attendent pas cinq minutes).
#[doc(hidden)]
pub fn appliquer_apres(plan: &Plan, arret: Duration) -> Statut {
    let disposition = Disposition {
        racine: plan.racine.clone(),
    };
    ecrire_statut(&plan.donnees, "installing", &plan.version, "", None);
    if !attendre_l_arret(plan, &disposition, arret) {
        let raison = "Axolithe était déjà rouvert : la mise à jour n’a pas été faite.";
        return finir(plan, "rolled-back", raison.into(), None);
    }
    let mut plan = plan.clone();
    // Le même port, sauf pris entre-temps par un autre programme.
    plan.port = port_libre(plan.port);
    let plan = &plan;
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
    confirmer(plan, &disposition, sauvegarde.as_deref())
}

/// La version que l'installeur vient de poser par-dessus une autre : gardée une fois vue marcher, comme celle qu'Axolithe
/// installe lui-même. Le lancement suivant l'essaie (`finir_la_coupee`).
pub fn a_confirmer(disposition: &Disposition, installation: &disposition::Installation) -> Result<(), Probleme> {
    let Some(Actuelle {
        version,
        precedente: Some(precedente),
    }) = disposition.actuelle()
    else {
        return Ok(());
    };
    let plan = Plan {
        racine: disposition.racine.clone(),
        version,
        precedente,
        port: axolithe_core::PORTS[0],
        donnees: installation.donnees.clone(),
        configuration: installation.configuration.clone(),
        controle: true,
        delai: 60,
    };
    disposition::ecrire_json(&dossier(&plan.donnees).join(PLAN), &plan)?;
    ecrire_statut(&plan.donnees, "restarting", &plan.version, "", None);
    Ok(())
}

/// Une mise à jour coupée une fois la version basculée, avant qu'elle n'ait répondu (le courant, un arrêt brutal) : elle
/// n'a jamais été vue marcher. Elle est essayée comme elle allait l'être, et la version d'avant revient si elle ne
/// démarre pas. Rien si aucune n'a été coupée, ou si un autre lanceur l'applique en ce moment. Un Axolithe qui s'est ouvert
/// sur cette version l'a déjà dite finie (`dire_la_fin`) : son travail n'est jamais défait.
pub fn finir_la_coupee(disposition: &Disposition) -> Option<Statut> {
    let donnees = disposition.installation()?.donnees;
    let mut plan: Plan = disposition::lire_json(&dossier(&donnees).join(PLAN))?;
    let coupee = || {
        let statut: Statut = disposition::lire_json(&donnees.join(STATUT))?;
        let basculee = disposition.actuelle()?.version == plan.version && statut.version == plan.version;
        (basculee && statut.state != "done").then_some(statut)
    };
    coupee()?;
    let _verrou = verrou::ecrire_dans(&disposition.racine, Duration::ZERO).ok()?;
    // Relu une fois seul : elle a pu se finir entre-temps.
    let Statut { state, error, .. } = coupee()?;
    plan.donnees.clone_from(&donnees);
    // La fenêtre que ce double clic ouvrira conduit le serveur.
    plan.controle = true;
    // Le port d'alors a pu être pris depuis.
    plan.port = port_libre(plan.port);
    let sauvegarde = donnees.join("sauvegardes").join(format!("avant-{}", plan.version));
    let sauvegarde = sauvegarde.is_dir().then_some(sauvegarde);
    let sauvegarde = sauvegarde.as_deref();
    Some(match state.as_str() {
        REVIENT => revenir(&plan, disposition, sauvegarde, &error),
        "error" => revenir(&plan, disposition, sauvegarde, ""),
        _ => confirmer(&plan, disposition, sauvegarde),
    })
}

/// Un Axolithe s'ouvre de lui-même (`version`), sans qu'une mise à jour l'ait lancé : celle que le courant avait coupée est
/// finie si c'est elle qui tourne, et n'a pas abouti sinon.
pub fn dire_la_fin(donnees: &Path, version: &str) {
    let Some(statut) = disposition::lire_json::<Statut>(&donnees.join(STATUT)) else {
        return;
    };
    let ici = Some(std::process::id());
    match statut.state.as_str() {
        "done" | "rolled-back" => {}
        _ if statut.version == version => ecrire_statut(donnees, "done", version, "", ici),
        "error" => {}
        _ => ecrire_statut(donnees, "rolled-back", &statut.version, &statut.error, ici),
    }
}

/// La version basculée est lancée : elle répond, la mise à jour est finie ; sinon, celle d'avant revient.
fn confirmer(plan: &Plan, disposition: &Disposition, sauvegarde: Option<&Path>) -> Statut {
    ecrire_statut(&plan.donnees, "restarting", &plan.version, "", None);
    match lancer_et_confirmer(plan, disposition, &plan.version) {
        Ok(enfant) => {
            // Dite finie d'abord : ce qui suit peut attendre un antivirus, et l'utilisateur travaille déjà.
            let fini = finir(plan, "done", String::new(), Some(enfant.id()));
            installation::poser_les_outils(disposition, &plan.version);
            installation::effacer_anciennes_versions(disposition);
            fini
        }
        Err(raison) => revenir(plan, disposition, sauvegarde, &raison),
    }
}

/// Rien n'a encore changé, mais la mise à jour ne peut pas se faire (le disque est plein, un installeur écrit) : Axolithe,
/// déjà fermé, se rouvre dans sa version. Cette version-là reste proposée.
fn rouvrir(plan: &Plan, disposition: &Disposition, raison: &str) -> Statut {
    match lancer_et_confirmer(plan, disposition, &plan.precedente) {
        Ok(enfant) => finir(plan, "rolled-back", raison.to_string(), Some(enfant.id())),
        Err(autre) => finir(
            plan,
            "error",
            format!("{raison} Axolithe ne redémarre pas ({autre})."),
            None,
        ),
    }
}

/// La version d'avant revient : sa base, la bascule, puis elle est relancée. Coupé, ce retour se finit au double clic
/// suivant (`finir_la_coupee`).
fn revenir(plan: &Plan, disposition: &Disposition, sauvegarde: Option<&Path>, raison: &str) -> Statut {
    ecrire_statut(&plan.donnees, REVIENT, &plan.version, raison, None);
    // Cette version ne sera plus proposée : seule une plus récente le sera.
    if let Err(probleme) = disposition::ecrire_json(&dossier(&plan.donnees).join(REFUSEE), &plan.version) {
        tracing::warn!("{probleme}");
    }
    if let Some(sauvegarde) = sauvegarde
        && let Err(probleme) = remettre_la_base(&plan.donnees, sauvegarde)
    {
        return finir(
            plan,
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
            plan,
            "error",
            format!("La mise à jour a échoué ({raison}). {}", probleme.texte()),
            None,
        );
    }
    let _ = sur::effacer_dossier(&disposition.version(&plan.version));
    match lancer_et_confirmer(plan, disposition, &plan.precedente) {
        Ok(enfant) => finir(
            plan,
            "rolled-back",
            format!("La mise à jour a échoué ; la version précédente a été restaurée. {raison}"),
            Some(enfant.id()),
        ),
        Err(autre) => finir(
            plan,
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
        drop(axolithe_store::Base::ouvrir(&vive.join("axolithe.sqlite")).unwrap());
        fs::copy(vive.join("axolithe.sqlite"), donnees.join("axolithe.sqlite")).unwrap();
        let sauvegarde = sauvegarder_la_base(&donnees, "0.9.9").unwrap().unwrap();
        let nouvelle = axolithe_store::Base::ouvrir(&vive.join("axolithe.sqlite")).unwrap();
        nouvelle.tenir().execute_batch("PRAGMA user_version = 99;").unwrap();
        for nom in ["axolithe.sqlite", "axolithe.sqlite-wal"] {
            fs::copy(vive.join(nom), donnees.join(nom)).unwrap();
        }
        remettre_la_base(&donnees, &sauvegarde).unwrap();
        // Rien d'autre que la base d'avant : ni son journal neuf, ni ce qui l'a préparée.
        let mut restes: Vec<_> = fs::read_dir(&donnees)
            .unwrap()
            .flatten()
            .map(|e| e.file_name())
            .collect();
        restes.sort();
        assert_eq!(restes, ["axolithe.sqlite", "sauvegardes"]);
        axolithe_store::Base::ouvrir(&donnees.join("axolithe.sqlite")).unwrap();
    }

    /// Une première copie avec le journal d'un serveur planté, puis une seconde sans : ce vieux journal, rejoué sur la base
    /// remise, y mêlerait d'anciennes pages.
    #[test]
    fn la_copie_de_la_base_ne_garde_rien_d_une_tentative_d_avant() {
        let ici = tempfile::tempdir().unwrap();
        fs::write(ici.path().join("axolithe.sqlite"), b"hier").unwrap();
        fs::write(ici.path().join("axolithe.sqlite-wal"), b"journal d'hier").unwrap();
        sauvegarder_la_base(ici.path(), "0.9.9").unwrap();
        fs::write(ici.path().join("axolithe.sqlite"), b"aujourd'hui").unwrap();
        fs::remove_file(ici.path().join("axolithe.sqlite-wal")).unwrap();
        let copie = sauvegarder_la_base(ici.path(), "0.9.9").unwrap().unwrap();
        assert_eq!(fs::read(copie.join("axolithe.sqlite")).unwrap(), b"aujourd'hui");
        assert!(!copie.join("axolithe.sqlite-wal").exists());
    }

    /// Ce que le double clic suivant lit : une version qui s'est ouverte et a servi n'est plus jamais défaite.
    #[test]
    fn un_axolithe_qui_s_ouvre_dit_la_fin_de_la_mise_a_jour_coupee() {
        let ici = tempfile::tempdir().unwrap();
        dire_la_fin(ici.path(), "0.7.1");
        assert!(!ici.path().join(STATUT).exists(), "aucune mise à jour : rien à dire");
        for (etat, ouverte, fin) in [
            ("installing", "0.7.0", "rolled-back"),
            ("restarting", "0.7.1", "done"),
            (REVIENT, "0.7.0", "rolled-back"),
            ("error", "0.7.0", "error"),
            ("rolled-back", "0.7.0", "rolled-back"),
            ("done", "0.7.2", "done"),
        ] {
            ecrire_statut(ici.path(), etat, "0.7.1", "", None);
            dire_la_fin(ici.path(), ouverte);
            let dit: Statut = disposition::lire_json(&ici.path().join(STATUT)).unwrap();
            assert_eq!((dit.state.as_str(), dit.version.as_str()), (fin, "0.7.1"), "{etat}");
        }
    }

    /// Un Axolithe qui finit une réponse met plus que le délai laissé à une version pour répondre : il est attendu.
    #[test]
    fn un_axolithe_lent_a_s_arreter_est_attendu() {
        let ici = tempfile::tempdir().unwrap();
        let instance = ici.path().join("axolithe.instance");
        fs::write(&instance, format!(r#"{{"pid":{}}}"#, std::process::id())).unwrap();
        let plan = Plan {
            racine: ici.path().into(),
            version: "0.9.9".into(),
            precedente: "0.9.8".into(),
            port: axolithe_essais::port_libre(),
            donnees: ici.path().into(),
            configuration: None,
            controle: false,
            delai: 1,
        };
        thread::spawn(move || {
            thread::sleep(Duration::from_secs(6));
            fs::remove_file(instance).unwrap();
        });
        let disposition = Disposition {
            racine: plan.racine.clone(),
        };
        let debut = Instant::now();
        assert!(attendre_l_arret(&plan, &disposition, ARRET));
        assert!(debut.elapsed() >= Duration::from_secs(6));
    }

    /// Le port d'alors pris entre-temps par un autre programme : un autre ; libre, le même.
    #[test]
    fn un_port_pris_par_un_autre_en_donne_un_autre() {
        let autre = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let pris = autre.local_addr().unwrap().port();
        let libre = port_libre(pris);
        assert!(libre != pris && libre != 0, "{libre}");
        drop(autre);
        assert_eq!(port_libre(pris), pris);
    }

    /// Une préparation ratée ne garde pas des centaines de Mo sur le disque.
    #[tokio::test]
    async fn une_preparation_ratee_ne_laisse_rien() {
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
        let partie = paquet::avec_suffixe(&disposition.version("0.9.9"), ".partie");
        fs::create_dir_all(&partie).unwrap();
        fs::write(partie.join("public"), b"un fichier, pas un dossier").unwrap();
        let version = Version::lire("0.9.9").unwrap();
        preparer(&disposition, &version, &decrit, &Annulation::new(), |_, _, _| {})
            .await
            .unwrap_err();
        assert!(!partie.exists());
        assert!(!disposition.version("0.9.9").exists());
    }

    /// Le disque plein : rien ne se copie plus. La version d'avant revient quand même, avec sa base.
    #[test]
    fn sans_place_pour_une_copie_la_version_d_avant_revient_avec_sa_base() {
        let ici = tempfile::tempdir().unwrap();
        let disposition = Disposition {
            racine: ici.path().join("racine"),
        };
        let donnees = ici.path().join("donnees");
        fs::create_dir_all(&donnees).unwrap();
        fs::write(donnees.join("axolithe.sqlite"), b"mes conversations").unwrap();
        let sauvegarde = sauvegarder_la_base(&donnees, "0.9.9").unwrap().unwrap();
        fs::write(donnees.join("axolithe.sqlite"), b"format suivant").unwrap();
        // Là où la base se recopiait.
        fs::create_dir_all(donnees.join("axolithe.sqlite.remis")).unwrap();
        disposition
            .basculer(&Actuelle {
                version: "0.9.9".into(),
                precedente: Some("0.9.8".into()),
            })
            .unwrap();
        let plan = Plan {
            racine: disposition.racine.clone(),
            version: "0.9.9".into(),
            precedente: "0.9.8".into(),
            port: 0,
            donnees: donnees.clone(),
            configuration: None,
            controle: false,
            delai: 5,
        };
        revenir(&plan, &disposition, Some(&sauvegarde), "essai");
        assert_eq!(disposition.actuelle().unwrap().version, "0.9.8");
        assert_eq!(fs::read(donnees.join("axolithe.sqlite")).unwrap(), b"mes conversations");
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

        // Pas la place : dit avant de remplir le disque où Axolithe écrit les conversations.
        let immense = Telechargeable {
            taille: 1 << 58,
            ..decrit.clone()
        };
        let ailleurs = Version::lire("0.9.10").unwrap();
        let sans_place = preparer(&disposition, &ailleurs, &immense, &annulation, |_, _, _| {}).await;
        assert_eq!(sans_place.unwrap_err().code, Code::InstallationPlaceManquante);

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
