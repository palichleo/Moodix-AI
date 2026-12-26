//! Le lanceur : trouver le serveur d'Axolithe de ce dossier de données, le reprendre s'il tourne, le remplacer s'il est
//! d'une autre version ou si sa page a changé (quand il ne fait plus rien), sinon le lancer (`axolithe serve`, un
//! processus à part) et l'attendre ; dire en clair ce qui l'empêche. Ce que faisait `scripts/launch.mjs`, pour la
//! fenêtre, `axolithe --navigateur` et `axolithe relancer`. Rien d'ici n'a besoin des bibliothèques graphiques.

pub mod controle;
pub mod http;
pub mod navigateur;
pub mod port;
pub mod relance;
pub mod une_fenetre;

use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Child;
use std::time::{Duration, Instant};

use axolithe_core::ancien_nom::{commence_par, des_deux};
use axolithe_core::{Code, Probleme};
use serde_json::Value;

use self::http::{Silence, ecoute};

/// Le temps qu'un serveur lancé a pour écouter : une minute, comme une mise à jour le lui donne (un premier lancement
/// ralenti par un antivirus qui lit cinq cents fichiers neufs, un disque lent).
pub const DEMARRAGE: Duration = Duration::from_secs(60);
/// Le temps qu'une instance a pour dire qui elle est : une instance très occupée met des secondes à répondre.
pub const REPONSE: Duration = Duration::from_secs(10);
/// Le temps laissé au serveur suivant après une relance ou une mise à jour (puis au retour de l'ancien).
pub const RELANCE: Duration = Duration::from_secs(180);
/// Le fichier où le serveur lancé écrit tout ce qu'il dit, plantage compris.
pub const SORTIE_DU_SERVEUR: &str = "serveur.log";
/// Celui du lancement d'avant, gardé une fois : relancer après un plantage n'efface plus ce qu'il avait dit.
pub const SORTIE_PRECEDENTE: &str = "serveur.precedent.log";

/// Ce qui empêche le lanceur : une phrase d'Axolithe, ou celle que le serveur a dite.
#[derive(Debug, Clone)]
pub enum Echec {
    Probleme(Probleme),
    Serveur(String),
}

impl Echec {
    pub fn texte(&self) -> String {
        match self {
            Echec::Probleme(probleme) => probleme.texte(),
            Echec::Serveur(texte) => texte.clone(),
        }
    }
}

impl From<Probleme> for Echec {
    fn from(probleme: Probleme) -> Self {
        Echec::Probleme(probleme)
    }
}

impl From<Code> for Echec {
    fn from(code: Code) -> Self {
        Echec::Probleme(Probleme::new(code))
    }
}

/// Ce qu'un serveur d'Axolithe dit de lui en bref (`/api/bootstrap?brief=1`).
#[derive(Debug, Clone, PartialEq)]
pub struct Bref {
    /// Le port où il répond.
    pub port: u16,
    pub jeton: String,
    pub installation: Option<String>,
    pub revision: Option<String>,
    pub version: String,
    pub controle: bool,
    pub pid: Option<u32>,
    pub mise_a_jour: bool,
    pub statut: Value,
}

impl Bref {
    /// Il fait quelque chose qu'un remplacement couperait.
    pub fn occupe(&self) -> bool {
        self.mise_a_jour
            || self.statut["busy"].as_bool() == Some(true)
            || !self.statut["toolJob"].is_null()
            || matches!(self.statut["state"].as_str(), Some("loading" | "stopping"))
    }
}

/// Qui répond sur un port.
#[derive(Debug, Clone, PartialEq)]
pub enum Present {
    Personne,
    /// Le port est tenu, mais rien n'a répondu à temps : jamais la même chose que personne.
    Muet,
    Axolithe(Box<Bref>),
}

/// Qui répond sur ce port ; un autre service, ou une réponse qui n'est pas celle d'Axolithe, est refusé.
pub fn present(port: u16, attente: Duration) -> Result<Present, Echec> {
    let reponse = match http::get(port, "/api/bootstrap?brief=1", None, attente) {
        Ok(reponse) => reponse,
        Err(Silence::Personne) => return Ok(Present::Personne),
        Err(Silence::Muet) => return Ok(Present::Muet),
    };
    let autre = || Echec::from(Probleme::new(Code::PortAutreService).avec("port", port));
    let valeur: Value = serde_json::from_str(&reponse.corps).map_err(|_| autre())?;
    let jeton = valeur["token"].as_str();
    if reponse.statut != 200 || valeur["application"].as_str() != Some("atelier-local") || jeton.is_none() {
        return Err(autre());
    }
    let texte = |cle: &str| {
        valeur[cle]
            .as_str()
            .filter(|texte| !texte.is_empty())
            .map(str::to_string)
    };
    Ok(Present::Axolithe(Box::new(Bref {
        port,
        jeton: jeton.unwrap_or_default().to_string(),
        installation: texte("installationId"),
        revision: texte("sourceRevision"),
        version: texte("version").unwrap_or_default(),
        controle: valeur["controlled"].as_bool() == Some(true),
        pid: valeur["pid"].as_u64().and_then(|pid| u32::try_from(pid).ok()),
        mise_a_jour: valeur["updating"].as_bool() == Some(true),
        statut: valeur["status"].clone(),
    })))
}

/// Ce que serait un serveur de ce dossier lancé maintenant : son dossier, sa page et sa version.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Identite {
    pub installation: String,
    pub revision: String,
    pub version: String,
}

/// Où et comment lancer le serveur : le programme (ce programme-ci), le port, les dossiers donnés.
#[derive(Debug, Clone)]
pub struct Cible {
    pub programme: PathBuf,
    pub port: u16,
    /// Ceux où le lancer, dans l'ordre, si un autre programme tient `port` ; aucun quand il est donné (`port::decider`).
    pub ports: Vec<u16>,
    pub donnees: PathBuf,
    pub modeles: Option<PathBuf>,
    pub page: Option<PathBuf>,
}

impl Cible {
    pub fn adresse(&self) -> String {
        format!("http://127.0.0.1:{}/", self.port)
    }

    /// Les arguments d'`axolithe serve` ; `controle` : lancé pour une fenêtre (ou un terminal) qui le conduit.
    pub fn arguments(&self, controle: bool) -> Vec<OsString> {
        let mut arguments: Vec<OsString> = vec![
            "serve".into(),
            "--port".into(),
            self.port.to_string().into(),
            "--data-dir".into(),
            self.donnees.clone().into(),
        ];
        if let Some(modeles) = &self.modeles {
            arguments.extend(["--models-dir".into(), modeles.clone().into()]);
        }
        if let Some(page) = &self.page {
            arguments.extend(["--public-dir".into(), page.clone().into()]);
        }
        if controle {
            arguments.push("--controle".into());
        }
        arguments
    }

    pub fn sortie(&self) -> PathBuf {
        self.donnees.join("journaux").join(SORTIE_DU_SERVEUR)
    }

    /// Lance `axolithe serve` à part : il survit à la fenêtre. Ce qu'il dit va dans `journaux/serveur.log` ; celui du
    /// lancement d'avant devient `serveur.precedent.log`.
    pub fn lancer(&self, controle: bool) -> Result<Child, Probleme> {
        let donnees = |erreur: std::io::Error| {
            Probleme::new(Code::DossierDonneesInaccessible)
                .avec("dossier", self.donnees.display())
                .avec("raison", &erreur)
                .cause(erreur)
        };
        let sortie = self.sortie();
        if let Some(dossier) = sortie.parent() {
            fs::create_dir_all(dossier).map_err(donnees)?;
            if sortie.is_file() {
                // Refusé (un ancien serveur le tient encore, sans partage) : il est réécrit, comme avant.
                let _ = fs::rename(&sortie, dossier.join(SORTIE_PRECEDENTE));
            }
        }
        fs::File::create(&sortie).map_err(donnees)?;
        axolithe_machine::processus::lancer_detache(&self.programme, &self.arguments(controle), Some(&sortie))
            .map_err(|erreur| Probleme::new(Code::AxolitheNaPasPuDemarrer).avec("erreur", erreur))
    }
}

const INSTANCE: &str = "axolithe.instance";

/// Ce qu'`axolithe.instance` dit du serveur de ce dossier : `{pid, port, version, controle}`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Instance {
    pub pid: u32,
    pub port: u16,
    pub version: String,
    /// Lancé pour une fenêtre : elle le reprend en se rouvrant et l'arrête en se fermant.
    pub controle: bool,
}

/// Le serveur qu'`axolithe.instance` nomme, s'il tourne encore (un serveur planté laisse le fichier). Cherché sous l'ancien nom
/// aussi : un serveur d'avant peut tenir ce dossier.
pub fn instance(donnees: &Path) -> Option<Instance> {
    des_deux(donnees, INSTANCE)
        .iter()
        .find_map(|fichier| lire_instance(fichier))
}

fn lire_instance(fichier: &Path) -> Option<Instance> {
    let texte = fs::read_to_string(fichier).ok()?;
    let valeur: Value = serde_json::from_str(&texte).ok()?;
    let instance = Instance {
        pid: u32::try_from(valeur["pid"].as_u64()?).ok()?,
        port: u16::try_from(valeur["port"].as_u64()?).ok()?,
        version: valeur["version"].as_str().unwrap_or_default().to_string(),
        controle: valeur["controle"].as_bool() == Some(true),
    };
    axolithe_machine::processus::vivant(instance.pid).then_some(instance)
}

/// Le serveur de ce dossier revenu de lui-même (une mise à jour qui le rouvre) : celui qu'`axolithe.instance` nomme, quand il
/// répond sur son port.
pub fn revenu(donnees: &Path) -> Option<Bref> {
    let instance = instance(donnees)?;
    match present(instance.port, REPONSE) {
        Ok(Present::Axolithe(bref)) if bref.pid == Some(instance.pid) => Some(*bref),
        Ok(_) | Err(_) => None,
    }
}

/// `axolithe.instance` est encore là : le serveur n'a pas fini proprement (il le retire en s'arrêtant).
pub fn instance_laissee(donnees: &Path) -> bool {
    des_deux(donnees, INSTANCE).iter().any(|fichier| fichier.is_file())
}

/// Le journal du jour s'appelle `axolithe.<date>.log` (`axolithe/src/main.rs`, `journal`).
fn journal_du_jour(nom: &str) -> bool {
    commence_par(nom, "axolithe.") && nom.ends_with(".log")
}

/// Les dernières lignes de ce que le serveur a dit : le journal du jour le plus récent (`axolithe.<date>.log`, où vont
/// aussi ses plantages) ; sans lui, `journaux/serveur.log`, sa sortie.
pub fn fin_du_journal(donnees: &Path, lignes: usize) -> String {
    let journaux = donnees.join("journaux");
    let Ok(entrees) = fs::read_dir(&journaux) else {
        return String::new();
    };
    let dates: Vec<(std::time::SystemTime, bool, PathBuf)> = entrees
        .flatten()
        .filter_map(|entree| {
            let nom = entree.file_name().to_string_lossy().into_owned();
            let du_jour = journal_du_jour(&nom);
            if !du_jour && nom != SORTIE_DU_SERVEUR {
                return None;
            }
            Some((entree.metadata().ok()?.modified().ok()?, du_jour, entree.path()))
        })
        .collect();
    // Le journal du jour d'abord, quelle que soit la date de la sortie du serveur.
    let recent = dates
        .iter()
        .filter(|(_, du_jour, _)| *du_jour)
        .max_by_key(|(quand, _, _)| *quand)
        .or_else(|| dates.iter().max_by_key(|(quand, _, _)| *quand));
    let Some((_, _, chemin)) = recent else {
        return String::new();
    };
    let Ok(octets) = fs::read(chemin) else {
        return String::new();
    };
    // La fin seulement : un journal d'une journée peut peser lourd.
    let debut = octets.len().saturating_sub(64 * 1024);
    let texte = String::from_utf8_lossy(&octets[debut..]);
    let toutes: Vec<&str> = texte.lines().filter(|ligne| !ligne.trim().is_empty()).collect();
    toutes[toutes.len().saturating_sub(lignes)..].join("\n")
}

/// La dernière ligne que le serveur a dite (son échec au lancement), sans les couleurs du terminal.
fn derniere_ligne(cible: &Cible) -> Option<String> {
    let texte = fs::read_to_string(cible.sortie()).ok()?;
    texte
        .lines()
        .rev()
        .map(str::trim)
        .find(|ligne| !ligne.is_empty())
        .map(str::to_string)
}

/// Attend qu'un serveur d'Axolithe réponde sur `port`, avec un autre jeton que `precedent` (le serveur qui
/// s'arrête). `enfant` : le serveur lancé, dont l'arrêt au lancement est dit avec sa dernière ligne ; c'est lui qui est
/// attendu, pas ce qui a pris son port avant lui. `abandon` : l'attente n'a plus de sens (la fenêtre se ferme).
pub fn attendre(
    cible: &Cible,
    precedent: Option<&str>,
    delai: Duration,
    mut enfant: Option<&mut Child>,
    abandon: &dyn Fn() -> bool,
) -> Result<Bref, Echec> {
    let fin = Instant::now() + delai;
    while Instant::now() < fin {
        if abandon() {
            return Err(Code::DemarrageNonConfirme.into());
        }
        // Demandé seulement quand il écoute : sans lui, Windows refait sa demande de connexion pendant une seconde.
        if ecoute(cible.port) {
            let lance = enfant.as_deref().map(Child::id);
            match present(cible.port, REPONSE) {
                Ok(Present::Axolithe(bref))
                    if Some(bref.jeton.as_str()) != precedent
                        && (lance.is_none() || bref.pid.is_none() || bref.pid == lance) =>
                {
                    return Ok(*bref);
                }
                Err(echec) if lance.is_none() => return Err(echec),
                Ok(_) | Err(_) => {}
            }
        }
        if precedent.is_none()
            && let Some(enfant) = enfant.as_deref_mut()
            && let Ok(Some(_)) = enfant.try_wait()
        {
            return Err(derniere_ligne(cible)
                .map(Echec::Serveur)
                .unwrap_or_else(|| Code::ServeurArreteAuLancement.into()));
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    Err(Code::DemarrageNonConfirme.into())
}

/// Lance le serveur (ou reprend `lance`, qui vient de l'être) et l'attend. Son port pris par un autre programme entre le
/// choix et l'écoute : il est lancé sur un autre des siens, que `Bref::port` dit.
pub fn lancer_et_attendre(
    cible: &Cible,
    mut lance: Option<Child>,
    controle: bool,
    delai: Duration,
    abandon: &dyn Fn() -> bool,
) -> Result<(Bref, Child), Echec> {
    let mut cible = cible.clone();
    loop {
        let mut enfant = match lance.take() {
            Some(enfant) => enfant,
            None => cible.lancer(controle)?,
        };
        let echec = match attendre(&cible, None, delai, Some(&mut enfant), abandon) {
            Ok(bref) => return Ok((bref, enfant)),
            Err(echec) => echec,
        };
        let pris = matches!(enfant.try_wait(), Ok(Some(fin)) if fin.code() == Some(i32::from(port::PORT_PRIS)));
        cible = match pris.then(|| port::suivante(&cible)).flatten() {
            Some(suivante) => suivante,
            None => return Err(echec),
        };
    }
}

/// Ce que le lanceur a trouvé.
#[derive(Debug)]
pub enum Trouve {
    /// Un serveur de ce dossier, à jour, tournait déjà : repris tel quel.
    Ouvert(Bref),
    /// Lancé par ce lanceur (ou après le remplacement d'un ancien).
    Lance(Bref, Child),
}

/// Le serveur de ce dossier : repris s'il tourne et qu'il est à jour, remplacé quand il ne fait plus rien s'il
/// est d'une autre version ou que sa page a changé, lancé sinon (`controle` : pour qui le conduira). Jamais un
/// processus arrêté qui ne soit pas Axolithe de ce dossier.
pub fn trouver_ou_lancer(
    cible: &Cible,
    identite: &dyn Fn() -> Result<Identite, Probleme>,
    controle: bool,
    abandon: &dyn Fn() -> bool,
) -> Result<Trouve, Echec> {
    match present(cible.port, REPONSE)? {
        Present::Muet => return Err(Probleme::new(Code::PortSansReponse).avec("port", cible.port).into()),
        Present::Axolithe(bref) => {
            let (Some(installation), Some(revision)) = (&bref.installation, &bref.revision) else {
                let version = if bref.version.is_empty() {
                    String::new()
                } else {
                    format!(" v{}", bref.version)
                };
                return Err(Probleme::new(Code::AncienneInstanceOuverte)
                    .avec("version", version)
                    .avec("locale", axolithe_core::VERSION)
                    .into());
            };
            let identite = identite()?;
            if *installation != identite.installation {
                return Err(Code::AxolitheAutreDossier.into());
            }
            if *revision == identite.revision && bref.version == identite.version {
                return Ok(Trouve::Ouvert(*bref));
            }
            remplacer(cible.port, *bref, Duration::ZERO)?;
        }
        Present::Personne => {}
    }
    let (bref, enfant) = lancer_et_attendre(cible, None, controle, DEMARRAGE, abandon)?;
    Ok(Trouve::Lance(bref, enfant))
}

/// Arrête le serveur `bref` quand il ne fait plus rien (au plus `attente_libre`), puis attend que son port soit
/// libre et son processus fini : le suivant ne le croise jamais sur la carte graphique.
pub fn remplacer(port: u16, mut bref: Bref, attente_libre: Duration) -> Result<(), Echec> {
    let jusqu_a = Instant::now() + attente_libre;
    let reponse = loop {
        if !bref.occupe() {
            let demande = serde_json::json!({
                "onlyIfIdle": true,
                "installationId": bref.installation,
                "sourceRevision": bref.revision,
            });
            let reponse = http::post(
                port,
                "/api/shutdown",
                &bref.jeton,
                &demande.to_string(),
                Duration::from_secs(30),
            )
            .map_err(|_| Echec::from(Code::InstanceChangeePendantRelance))?;
            // De nouveau occupé entre-temps : attendu comme le reste.
            if reponse.statut == 202 || reponse.statut != 409 || Instant::now() >= jusqu_a {
                break reponse;
            }
        } else if Instant::now() >= jusqu_a {
            return Err(Code::TerminerAvantRelance.into());
        }
        std::thread::sleep(Duration::from_millis(500));
        match present(port, Duration::from_millis(1500))? {
            // Lente à répondre : toujours la même, demandée de nouveau au tour suivant.
            Present::Muet => {}
            Present::Axolithe(encore) if encore.jeton == bref.jeton => bref = *encore,
            Present::Axolithe(_) | Present::Personne => return Err(Code::InstanceChangeePendantRelance.into()),
        }
    };
    if reponse.statut != 202 {
        let dit = serde_json::from_str::<Value>(&reponse.corps)
            .ok()
            .and_then(|valeur| valeur["error"].as_str().map(str::to_string));
        return Err(dit.map(Echec::Serveur).unwrap_or_else(|| Code::RelanceRefusee.into()));
    }
    // Partie seulement quand plus rien n'écoute : une instance lente à répondre est encore en train de se fermer.
    let fin = Instant::now() + Duration::from_secs(15);
    loop {
        match present(port, Duration::from_secs(1))? {
            Present::Personne => break,
            Present::Axolithe(vu) if vu.jeton != bref.jeton => return Err(Code::AutreInstancePendantRelance.into()),
            Present::Axolithe(_) | Present::Muet => {}
        }
        if Instant::now() >= fin {
            return Err(Code::AncienneInstanceSeFerme.into());
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    // Son port se ferme d'abord, puis elle ferme ses moteurs : son processus est attendu (15 s au plus).
    if let Some(pid) = bref.pid.filter(|pid| *pid != std::process::id()) {
        let fin = Instant::now() + Duration::from_secs(15);
        while axolithe_machine::processus::vivant(pid) && Instant::now() < fin {
            std::thread::sleep(Duration::from_millis(100));
        }
    }
    Ok(())
}

/// L'arrêt propre du serveur : la carte et la mémoire sont rendues. Faux s'il ne répond pas.
pub fn arreter(port: u16, jeton: &str) -> bool {
    http::post(port, "/api/shutdown", jeton, "{}", Duration::from_secs(5)).is_ok_and(|reponse| reponse.statut == 202)
}

/// La fenêtre se ferme sur un serveur qu'elle ne conduit pas (lancé à la main, il reste ouvert) : le modèle de chat
/// local est rendu tout de même, comme par son bouton d'arrêt. Rien pendant une création ou une réponse, ni pour un
/// modèle en ligne.
pub fn liberer(port: u16, jeton: &str) {
    let Ok(reponse) = http::get(port, "/api/status", Some(jeton), Duration::from_secs(5)) else {
        return;
    };
    let Ok(statut) = serde_json::from_str::<Value>(&reponse.corps) else {
        return;
    };
    if !statut["remote"].is_null() || !matches!(statut["state"].as_str(), Some("ready" | "loading")) {
        return;
    }
    if !statut["toolJob"].is_null() || statut["busy"].as_bool() == Some(true) {
        return;
    }
    let _ = http::post(port, "/api/stop", jeton, "{}", Duration::from_secs(10));
}

#[cfg(test)]
mod essais;
