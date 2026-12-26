//! La reprise de l'ancien dossier d'Axolithe (étape 2). Les règles, fixées ici avant le code :
//!
//! 1. L'ancien dossier n'est jamais modifié : il est lu, rien n'y est écrit, déplacé ni effacé. On peut reprendre
//!    deux fois le même dossier (dans une base neuve) et obtenir la même base.
//! 2. La reprise se fait dans une base neuve, en une transaction : réussie, la base est là ; ratée, il n'y a pas de
//!    base (le fichier en cours est retiré) et l'ancien dossier reste la seule source.
//! 3. Les fiches passent dans la base (conversations, prises, références, bobines, distribution, réglages,
//!    compteurs, corbeilles, journal) ; les médias (sorties, pièces jointes, références, vignettes, sons importés)
//!    sont copiés dans le nouveau dossier des données, jamais déplacés ni liés (une réécriture sur place toucherait
//!    l'ancien dossier). Un média déjà là, de même taille et même empreinte, n'est pas recopié.
//! 4. Les messages sont repris dans leur forme JSON exacte : ce que l'ancien serveur relisait, le nouveau le
//!    relit à l'identique (clés dans leur ordre, textes au caractère près).
//! 5. Ce qui ne se lit pas (un fichier abîmé, une prise sans fichier) est écarté et compté, jamais deviné : le
//!    rapport de la reprise (table `reprises`) dit combien de chaque chose a été lu, repris, écarté, et pourquoi.
//!    La version précédente d'une conversation illisible (`conversation.json.prev`) est reprise comme
//!    l'ancien serveur l'aurait fait.
//!    Un fichier qu'un autre programme tient (le système refuse de le lire) n'est pas abîmé : relu un instant, puis la
//!    reprise s'arrête en le nommant, sans base, et se relance une fois l'ancienne application fermée.
//! 6. Les clés d'API et les comptes (`remote-llm-keys.json`, `cloud-keys.json`, `huggingface-token`,
//!    `chatgpt-account.json`) vont dans le coffre du système (`cles`), jamais dans la base ; sans coffre, dans
//!    le repli décrit par rust/ARCHITECTURE.md (« Clés d'API »). Le rapport dit combien, jamais une valeur.
//! 7. Les numéros des prises et les compteurs des projets sont gardés tels quels : « PRISE 32 » reste la prise 32.
//!
//! Le déroulé : chaque partie dit les médias qu'elle copie (`medias`), le cadre additionne leur taille, vérifie la
//! place du disque cible, puis les copie, AVANT d'ouvrir la base : la transaction ne reste jamais ouverte pendant
//! des dizaines de Gio. Une copie passe par un nom temporaire puis un renommage : une reprise interrompue se relance
//! sans doublon ni fichier à moitié copié. Puis chaque partie écrit ses fiches (`reprendre`) dans une seule
//! transaction, dans l'ordre : réglages, projets, conversations, prises, puis références, bobines, distribution,
//! vignettes, puis les créations cloud (comptes et registre des dépenses).

// La reprise dans une base vivante, pour le contrôle d'interface : la route de mise au point qui l'appelle n'existe
// pas dans le programme livré (rust/ARCHITECTURE.md § 10), ce module non plus.
#[cfg(debug_assertions)]
pub mod ajout;
mod cloud;
mod conversations;
mod prises;
mod reglages;
// Les fiches des références, des bobines, de la Distribution et des vignettes : elles lisent `data/` de l'ancien
// dossier (le dossier des données de l'application d'avant).
mod bobines;
mod cles;
mod distribution;
mod references;
mod vignettes;

use std::collections::BTreeMap;
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

use axolithe_core::chemins::Dossiers;
use axolithe_core::coffre::Coffre;
use axolithe_core::{Code, Probleme};
use rusqlite::params;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::{Base, Sql, instants};

/// Un média à copier de l'ancien dossier vers le nouveau.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Copie {
    pub de: PathBuf,
    pub vers: PathBuf,
}

/// Ce que la reprise a lu, repris et écarté, partie par partie. Des nombres et des raisons, jamais de contenus.
#[derive(Debug, Default)]
pub struct Rapport {
    comptes: BTreeMap<&'static str, BTreeMap<&'static str, u64>>,
    /// Chaque chose écartée, dans l'ordre : sa partie et pourquoi.
    pub ecarts: Vec<(&'static str, String)>,
}

impl Rapport {
    /// Ajoute `n` à ce qui est compté sous `quoi` dans `partie`.
    pub fn compter(&mut self, partie: &'static str, quoi: &'static str, n: u64) {
        *self.comptes.entry(partie).or_default().entry(quoi).or_default() += n;
    }

    /// Une chose écartée de `partie`, et pourquoi (une raison, jamais un contenu).
    pub fn ecarter(&mut self, partie: &'static str, raison: impl Into<String>) {
        self.ecarts.push((partie, raison.into()));
    }

    pub fn compte(&self, partie: &str, quoi: &str) -> u64 {
        self.comptes
            .get(partie)
            .and_then(|comptes| comptes.get(quoi))
            .copied()
            .unwrap_or(0)
    }

    /// Les choses écartées de `partie`.
    pub fn ecartes(&self, partie: &str) -> u64 {
        self.ecarts.iter().filter(|(sienne, _)| *sienne == partie).count() as u64
    }

    /// Le rapport tel qu'il est gardé (table `reprises`) et dit : les comptes, et les écarts comptés par raison.
    pub fn json(&self) -> Value {
        let mut ecartes: BTreeMap<&str, BTreeMap<&str, u64>> = BTreeMap::new();
        for (partie, raison) in &self.ecarts {
            *ecartes.entry(partie).or_default().entry(raison.as_str()).or_default() += 1;
        }
        json!({ "comptes": self.comptes, "ecartes": ecartes })
    }
}

/// Les noms des entrées d'un dossier de l'ancien dossier (vide s'il n'existe pas), triés, avec leur type (un lien
/// n'est jamais suivi).
pub(crate) fn entrees(dossier: &Path) -> io::Result<Vec<(String, fs::FileType)>> {
    let lues = match fs::read_dir(dossier) {
        Ok(lues) => lues,
        Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(erreur) => return Err(erreur),
    };
    let mut trouvees = Vec::new();
    for entree in lues {
        let entree = entree?;
        trouvees.push((entree.file_name().to_string_lossy().into_owned(), entree.file_type()?));
    }
    trouvees.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(trouvees)
}

/// Ce que la reprise a fait.
#[derive(Debug)]
pub struct Faite {
    pub rapport: Rapport,
    pub base: PathBuf,
}

/// Les fichiers de données qu'un ancien dossier peut tenir à sa racine (quand l'application d'avant recevait un
/// `dataDir` : `history/` et `output/` dedans, ses fichiers à côté).
const FICHIERS_DE_DONNEES: [&str; 6] = [
    "projects.json",
    "takes.json",
    "preferences.json",
    "config.json",
    "generation.json",
    "history-journal.jsonl",
];

/// Si `ancien` est un dossier d'Axolithe : il a `history/`, `output/` ou `data/`, ou ses fichiers de données.
fn est_un_ancien_dossier(ancien: &Path) -> bool {
    let dossier = |nom: &str| fs::symlink_metadata(ancien.join(nom)).is_ok_and(|info| info.is_dir());
    let fichier = |nom: &str| fs::symlink_metadata(ancien.join(nom)).is_ok_and(|info| info.is_file());
    ["history", "output", "data"].into_iter().any(dossier) || FICHIERS_DE_DONNEES.into_iter().any(fichier)
}

/// Le dossier des données de l'application d'avant : `data/` du dossier de l'application (l'installation
/// ordinaire), ou l'ancien dossier lui-même quand elle recevait un `dataDir` (`history/` et `output/` y sont aussi).
pub(crate) fn dossier_data(ancien: &Path) -> PathBuf {
    let data = ancien.join("data");
    if fs::symlink_metadata(&data).is_ok_and(|info| info.is_dir()) {
        data
    } else {
        ancien.to_path_buf()
    }
}

/// Reprend l'ancien dossier `ancien` (celui de l'application d'avant, avec `history/`, `output/`, `data/`) dans
/// le dossier de données `cible`, qui n'a pas encore de base ; ses clés et ses comptes dans `coffre`.
pub fn reprendre(ancien: &Path, cible: &Dossiers, coffre: &dyn Coffre) -> Result<Faite, Probleme> {
    if !est_un_ancien_dossier(ancien) {
        return Err(Probleme::new(Code::RepriseSourceIntrouvable).avec("chemin", ancien.display()));
    }
    let base = cible.base();
    if base.exists() {
        return Err(Probleme::new(Code::RepriseBaseExistante).avec("chemin", base.display()));
    }
    fs::create_dir_all(&cible.donnees).map_err(Probleme::interne)?;
    let mut rapport = Rapport::default();
    let copies = medias(ancien, cible, &mut rapport)?;
    copier(&copies, &cible.donnees, &mut rapport)?;
    cles::vers_le_coffre(&dossier_data(ancien), coffre, &mut rapport)?;
    let en_cours = PathBuf::from(format!("{}.reprise", base.display()));
    retirer_base(&en_cours);
    let resultat = ecrire_la_base(ancien, cible, &en_cours, &mut rapport);
    match resultat {
        Ok(()) => {
            fs::rename(&en_cours, &base).map_err(|erreur| {
                retirer_base(&en_cours);
                Probleme::interne(erreur)
            })?;
            Ok(Faite { rapport, base })
        }
        Err(probleme) => {
            retirer_base(&en_cours);
            Err(probleme)
        }
    }
}

/// Les médias de l'ancien dossier à copier, de chaque partie.
fn medias(ancien: &Path, cible: &Dossiers, rapport: &mut Rapport) -> Result<Vec<Copie>, Probleme> {
    let mut copies = Vec::new();
    copies.extend(conversations::medias(ancien, cible, rapport)?);
    copies.extend(prises::medias(ancien, cible, rapport)?);
    let data = dossier_data(ancien);
    copies.extend(references::medias(&data, cible, rapport)?);
    copies.extend(bobines::medias(&data, cible, rapport)?);
    copies.extend(distribution::medias(&data, cible, rapport)?);
    copies.extend(vignettes::medias(&data, cible, rapport)?);
    copies.extend(reglages::workflows(ancien, cible, rapport)?);
    copies.extend(reglages::medias(&data, cible, rapport)?);
    Ok(copies)
}

fn retirer_base(chemin: &Path) {
    for fin in ["", "-wal", "-shm", "-journal"] {
        let _ = fs::remove_file(format!("{}{fin}", chemin.display()));
    }
}

fn ecrire_la_base(ancien: &Path, cible: &Dossiers, chemin: &Path, rapport: &mut Rapport) -> Result<(), Probleme> {
    let base = Base::ouvrir(chemin)?;
    remplir(&base, ancien, cible, rapport)?;
    // Le journal de SQLite remis dans la base avant de la fermer : le fichier se renomme seul.
    base.tenir()
        .execute_batch("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE;")
        .sql()?;
    drop(base);
    Ok(())
}

/// Ce qu'une reprise ferait, lu sans rien écrire nulle part : le rapport, la place que ses médias prendraient, et
/// si l'ancien dossier connaît déjà un modèle de chat (local ou en ligne).
#[derive(Debug)]
pub struct Apercu {
    pub rapport: Rapport,
    pub octets: u64,
    pub modele_connu: bool,
}

/// La reprise de `ancien` vers `cible` faite à blanc : les mêmes parties, dans une base et un coffre en mémoire, sans
/// copier un média (leur taille est comptée). Ni l'ancien dossier ni la cible ne sont touchés.
pub fn apercu(ancien: &Path, cible: &Dossiers) -> Result<Apercu, Probleme> {
    if !est_un_ancien_dossier(ancien) {
        return Err(Probleme::new(Code::RepriseSourceIntrouvable).avec("chemin", ancien.display()));
    }
    let mut rapport = Rapport::default();
    let copies = medias(ancien, cible, &mut rapport)?;
    let octets = copies
        .iter()
        .filter_map(|copie| fs::symlink_metadata(&copie.de).ok())
        .filter(fs::Metadata::is_file)
        .map(|info| info.len())
        .sum();
    let coffre = axolithe_core::coffre::CoffreEnMemoire::default();
    cles::vers_le_coffre(&dossier_data(ancien), &coffre, &mut rapport)?;
    let base = Base::ouvrir(Path::new(":memory:"))?;
    remplir(&base, ancien, cible, &mut rapport)?;
    let connexion = base.tenir();
    let config = crate::reglages::lire_dans(&connexion, crate::reglages::Cle::Config)?;
    let distants = crate::reglages::lire_dans(&connexion, crate::reglages::Cle::Distants)?;
    let rempli = |valeur: Option<&Value>| valeur.and_then(Value::as_str).is_some_and(|texte| !texte.is_empty());
    let modele_connu = rempli(config.as_ref().and_then(|c| c.get("modelPath")))
        || rempli(distants.as_ref().and_then(|d| d.get("active")));
    Ok(Apercu {
        rapport,
        octets,
        modele_connu,
    })
}

/// Les fiches de l'ancien dossier écrites dans `base`, en une transaction.
fn remplir(base: &Base, ancien: &Path, cible: &Dossiers, rapport: &mut Rapport) -> Result<(), Probleme> {
    {
        let mut connexion = base.tenir();
        let transaction = connexion.transaction().sql()?;
        reglages::reprendre(&transaction, ancien, cible, rapport)?;
        cles::connexions_dans_la_base(&transaction, &dossier_data(ancien), rapport)?;
        conversations::reprendre(&transaction, ancien, cible, rapport)?;
        prises::reprendre(&transaction, ancien, cible, rapport)?;
        let data = dossier_data(ancien);
        references::reprendre(&transaction, &data, cible, rapport)?;
        bobines::reprendre(&transaction, &data, cible, rapport)?;
        distribution::reprendre(&transaction, &data, cible, rapport)?;
        vignettes::reprendre(&transaction, &data, cible, rapport)?;
        cloud::reprendre(&transaction, ancien, cible, rapport)?;
        transaction
            .execute(
                "INSERT INTO reprises (ancien_dossier, faite_le, rapport) VALUES (?1, ?2, ?3)",
                params![
                    ancien.display().to_string(),
                    instants::maintenant(),
                    rapport.json().to_string()
                ],
            )
            .sql()?;
        transaction.commit().sql()?;
    }
    Ok(())
}

/// Les octets d'un fichier, lus en morceaux, et leur empreinte.
fn empreinte(chemin: &Path) -> io::Result<String> {
    let mut fichier = fs::File::open(chemin)?;
    let mut somme = Sha256::new();
    let mut morceau = vec![0u8; 1 << 20];
    loop {
        let lu = fichier.read(&mut morceau)?;
        if lu == 0 {
            break;
        }
        somme.update(&morceau[..lu]);
    }
    Ok(hex::encode(somme.finalize()))
}

/// Si `vers` est déjà la copie de `de` : même taille, même empreinte.
fn deja_la(de: &Path, vers: &Path, taille: u64) -> io::Result<bool> {
    match fs::symlink_metadata(vers) {
        Ok(info) if info.is_file() && info.len() == taille => Ok(empreinte(de)? == empreinte(vers)?),
        Ok(_) => Ok(false),
        Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(erreur) => Err(erreur),
    }
}

/// La place que la reprise laisse libre en plus de ses copies.
const MARGE: u64 = 256 * 1024 * 1024;

/// Copie les médias, après avoir vérifié la place libre : un nom temporaire, puis le renommage.
fn copier(copies: &[Copie], donnees: &Path, rapport: &mut Rapport) -> Result<(), Probleme> {
    let mut a_copier = Vec::new();
    let mut besoin = 0u64;
    for copie in copies {
        let info = match fs::symlink_metadata(&copie.de) {
            Ok(info) if info.is_file() && !info.file_type().is_symlink() => info,
            Ok(_) => {
                rapport.ecarter("medias", "pas un fichier ordinaire");
                continue;
            }
            Err(_) => {
                rapport.ecarter("medias", "illisible");
                continue;
            }
        };
        if deja_la(&copie.de, &copie.vers, info.len()).map_err(Probleme::interne)? {
            rapport.compter("medias", "deja-la", 1);
            continue;
        }
        besoin += info.len();
        a_copier.push((copie, info.len()));
    }
    let libre = axolithe_core::disque::place(donnees).map_err(Probleme::interne)?.libre;
    if besoin + MARGE > libre {
        let mo = |octets: u64| octets.div_ceil(1024 * 1024);
        return Err(Probleme::new(Code::PlaceInsuffisante)
            .avec("besoin", mo(besoin + MARGE))
            .avec("libre", mo(libre)));
    }
    for (copie, taille) in a_copier {
        if let Some(dossier) = copie.vers.parent() {
            fs::create_dir_all(dossier).map_err(Probleme::interne)?;
        }
        let temporaire = PathBuf::from(format!("{}.reprise-tmp", copie.vers.display()));
        let copie_faite = (|| -> io::Result<()> {
            let mut source = fs::File::open(&copie.de)?;
            let mut destination = fs::File::create(&temporaire)?;
            io::copy(&mut source, &mut destination)?;
            destination.flush()?;
            destination.sync_all()?;
            drop(destination);
            axolithe_core::fichiers::renommer_avec_reessai(&temporaire, &copie.vers, 12)
        })();
        if let Err(erreur) = copie_faite {
            let _ = fs::remove_file(&temporaire);
            return Err(Probleme::interne(format!("copie de {} : {erreur}", copie.de.display())));
        }
        rapport.compter("medias", "copies", 1);
        rapport.compter("medias", "octets", taille);
    }
    Ok(())
}

/// Les fichiers ordinaires d'un dossier et de ses sous-dossiers, jamais à travers un lien.
pub(crate) fn fichiers_sous(dossier: &Path) -> Vec<PathBuf> {
    let mut trouves = Vec::new();
    let mut a_lire = vec![dossier.to_path_buf()];
    while let Some(ici) = a_lire.pop() {
        let Ok(entrees) = fs::read_dir(&ici) else {
            continue;
        };
        for entree in entrees.flatten() {
            let Ok(genre) = entree.file_type() else {
                continue;
            };
            if genre.is_dir() {
                a_lire.push(entree.path());
            } else if genre.is_file() {
                trouves.push(entree.path());
            }
        }
    }
    trouves.sort();
    trouves
}

/// Un fichier JSON de l'ancien dossier, lu s'il est là et se lit ; sinon, pourquoi.
pub(crate) enum Lu {
    Absent,
    Illisible,
    Json(Value),
}

/// Un fichier de l'ancien dossier qui ne se lit pas, sans être abîmé (tenu par un programme, refusé) : la reprise
/// s'arrête et se relance, plutôt que d'écarter ce qu'il tient.
fn lecture_impossible(chemin: &Path, erreur: io::Error) -> Probleme {
    Probleme::interne(format!("lecture de {} : {erreur}", chemin.display()))
}

/// Ce qu'un fichier de l'ancien dossier dit : absent, illisible (pas un fichier ordinaire, trop gros, pas du JSON),
/// ou son JSON. Un fichier qu'un autre programme tient un instant est relu ; tenu plus longtemps : une erreur.
pub(crate) fn lire_json(chemin: &Path, max: u64) -> Result<Lu, Probleme> {
    match fs::symlink_metadata(chemin) {
        Ok(info) if info.is_file() && !info.file_type().is_symlink() && info.len() <= max => {}
        Ok(_) => return Ok(Lu::Illisible),
        Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => return Ok(Lu::Absent),
        Err(erreur) => return Err(lecture_impossible(chemin, erreur)),
    }
    let Some(octets) = lire_octets(chemin)? else {
        return Ok(Lu::Absent);
    };
    Ok(match axolithe_core::json::lire(&octets) {
        Ok(valeur) => Lu::Json(valeur),
        Err(_) => Lu::Illisible,
    })
}

/// Les octets d'un fichier de l'ancien dossier, rien s'il est absent ; tenu un instant par un autre programme, relu ;
/// plus longtemps, une erreur qui arrête la reprise.
pub(crate) fn lire_octets(chemin: &Path) -> Result<Option<Vec<u8>>, Probleme> {
    let mut essai = 0u64;
    loop {
        match fs::read(chemin) {
            Ok(octets) => return Ok(Some(octets)),
            Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(erreur) if essai < 12 && axolithe_core::fichiers::refus_passager(&erreur) => {
                essai += 1;
                std::thread::sleep(std::time::Duration::from_millis(25 * essai.min(4)));
            }
            Err(erreur) => return Err(lecture_impossible(chemin, erreur)),
        }
    }
}

#[cfg(test)]
mod essais;
#[cfg(test)]
mod essais_des_parties;
