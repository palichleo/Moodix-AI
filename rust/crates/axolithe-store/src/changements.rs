//! Ce que l'agent a changé sur le disque dans une conversation, gardé pour le défaire : à côté des versions de ses maquettes
//! (`apercus`), dans son dossier, qui l'emporte avec elle (`conversations::effacer_dossier`). Rien n'y nomme la conversation.
//!
//! `history/<conversation>/changements/` :
//! - `journal.jsonl` : une ligne par annonce, écrite et mise sur le disque AVANT le changement, puis une par issue. Jamais
//!   réécrit, sauf pour oublier ses plus vieilles lignes (`JOURNAL_MAX`) ou celles d'une réponse qui n'est plus là
//!   (`oublier`). Une ligne coupée par un arrêt ne compte pas ;
//! - `objets/<sha256>` : les contenus remplacés ou retirés, chacun une seule fois.
//!
//! Au plus `TOTAL_MAX` par conversation : les contenus les plus anciens partent d'abord ; leur annonce reste, et dit qu'elle
//! ne se défait plus. Ce module ne sait pas ce qu'est un changement (`axolithe_outils::changements`) : une annonce est un objet
//! JSON, avec dans `contenus` les empreintes dont elle a besoin.

use std::collections::{HashMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::{self, Read as _, Seek as _, SeekFrom, Write as _};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::SystemTime;

use axolithe_core::Probleme;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

use crate::conversations::{self, dossier_prive, verifier_id};

/// Le dossier des changements, dans celui de la conversation.
pub const DOSSIER: &str = "changements";
const JOURNAL: &str = "journal.jsonl";
const OBJETS: &str = "objets";
/// Un contenu, au plus.
pub const CONTENU_MAX: u64 = 10 * 1024 * 1024;
/// Ce qu'une conversation garde, au plus.
pub const TOTAL_MAX: u64 = 256 * 1024 * 1024;
/// Au-delà, le journal oublie ses annonces les plus anciennes, jusqu'à la moitié.
const JOURNAL_MAX: u64 = 32 * 1024 * 1024;

/// Une annonce, et ce qu'elle est devenue ; sans `issue`, un arrêt l'a coupée, ou elle est en train de se faire.
#[derive(Debug, Clone, PartialEq)]
pub struct Fiche {
    pub id: String,
    pub annonce: Value,
    pub issue: Option<Value>,
}

/// Ce qu'un journal dit.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Journal {
    /// Dans l'ordre où elles se sont faites.
    pub fiches: Vec<Fiche>,
    /// Des annonces plus anciennes n'y sont plus.
    pub oublie: bool,
}

/// Les lignes qu'un disque plein n'a pas prises, par dossier : écrites avec la suivante, et lues comme si elles l'étaient.
static EN_RETARD: Mutex<Option<HashMap<PathBuf, Vec<String>>>> = Mutex::new(None);
/// Un seul à écrire dans les journaux et à faire de la place.
static ECRITURE: Mutex<()> = Mutex::new(());

fn prendre<T>(verrou: &Mutex<T>) -> MutexGuard<'_, T> {
    verrou.lock().unwrap_or_else(PoisonError::into_inner)
}

/// La dernière fois que quelque chose s'est écrit dans `dossier`, celui des changements d'une conversation.
pub(crate) fn modifie_le(dossier: &Path) -> Option<SystemTime> {
    let date = |chemin: &Path| fs::metadata(chemin).and_then(|infos| infos.modified()).ok();
    date(&dossier.join(JOURNAL)).max(date(dossier))
}

/// Une annonce et son issue, telles que le journal les écrit.
fn lignes_de(fiche: &Fiche) -> String {
    let mut lignes = axolithe_core::json::ecrire(&json!({ "id": fiche.id, "annonce": fiche.annonce }));
    lignes.push('\n');
    if let Some(issue) = &fiche.issue {
        lignes.push_str(&axolithe_core::json::ecrire(&json!({ "id": fiche.id, "issue": issue })));
        lignes.push('\n');
    }
    lignes
}

/// Les changements d'une conversation.
#[derive(Debug, Clone)]
pub struct Carnet {
    dossier: PathBuf,
    total_max: u64,
    journal_max: u64,
}

impl Carnet {
    /// Ceux de `conversation`, dont l'identifiant est vérifié : aucun chemin ne sort de l'historique. Rien n'est créé.
    pub fn de(historique: &Path, conversation: &str) -> Result<Carnet, Probleme> {
        let id = verifier_id(Some(&Value::String(conversation.to_string())))?;
        Ok(Carnet {
            dossier: conversations::dossier(historique, &id).join(DOSSIER),
            total_max: TOTAL_MAX,
            journal_max: JOURNAL_MAX,
        })
    }

    fn journal(&self) -> PathBuf {
        self.dossier.join(JOURNAL)
    }

    fn objet(&self, empreinte: &str) -> Option<PathBuf> {
        // Un nom de fichier, jamais un chemin.
        let juste = empreinte.len() == 64 && empreinte.bytes().all(|octet| octet.is_ascii_hexdigit());
        juste.then(|| self.dossier.join(OBJETS).join(empreinte))
    }

    fn preparer(&self) -> Result<(), Probleme> {
        if let Some(parent) = self.dossier.parent() {
            dossier_prive(parent)?;
        }
        dossier_prive(&self.dossier)
    }

    /// Où en est le journal : rien n'y a été ajouté tant que ce nombre n'a pas changé.
    pub fn longueur(&self) -> u64 {
        let en_retard = prendre(&EN_RETARD)
            .as_ref()
            .and_then(|tous| tous.get(&self.dossier).map(Vec::len))
            .unwrap_or_default();
        fs::metadata(self.journal()).map_or(0, |infos| infos.len()) + en_retard as u64
    }

    /// Ce que le journal dit, dans l'ordre.
    pub fn lire(&self) -> Result<Journal, Probleme> {
        self.lire_si(None)
    }

    /// Les seules annonces où se trouve `texte`, avec leur issue : un long journal n'est pas compris en entier pour cela.
    pub fn lire_ou(&self, texte: &str) -> Result<Journal, Probleme> {
        self.lire_si(Some(texte))
    }

    fn lire_si(&self, voulu: Option<&str>) -> Result<Journal, Probleme> {
        let texte = match fs::read(self.journal()) {
            Ok(octets) => String::from_utf8_lossy(&octets).into_owned(),
            Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => String::new(),
            Err(erreur) => return Err(Probleme::interne(erreur)),
        };
        let en_retard = prendre(&EN_RETARD)
            .as_ref()
            .and_then(|tous| tous.get(&self.dossier).cloned())
            .unwrap_or_default();
        let mut journal = Journal::default();
        let mut rangs: HashMap<String, usize> = HashMap::new();
        for ligne in texte.lines().chain(en_retard.iter().map(String::as_str)) {
            if let Some(voulu) = voulu
                && !ligne.contains(voulu)
                // Une issue ne nomme que l'annonce dont elle est la suite, en tête de sa ligne.
                && !ligne.split('"').nth(3).is_some_and(|id| rangs.contains_key(id))
            {
                continue;
            }
            let Ok(mut lue) = axolithe_core::json::lire(ligne.as_bytes()) else {
                continue;
            };
            if lue.get("oublie").is_some() {
                journal.oublie = true;
            }
            let Some(id) = lue.get("id").and_then(Value::as_str).map(str::to_owned) else {
                continue;
            };
            if let Some(issue) = lue.get_mut("issue").map(Value::take) {
                if let Some(rang) = rangs.get(&id) {
                    journal.fiches[*rang].issue = Some(issue);
                }
            } else if let Some(annonce) = lue.get_mut("annonce").map(Value::take) {
                rangs.insert(id.clone(), journal.fiches.len());
                journal.fiches.push(Fiche {
                    id,
                    annonce,
                    issue: None,
                });
            }
        }
        Ok(journal)
    }

    /// Ajoute une ligne, après celles qui attendaient. `sur` : pas rendu avant qu'elle soit sur le disque.
    fn ajouter(&self, ligne: &Value, sur: bool) -> io::Result<()> {
        let mut en_retard = prendre(&EN_RETARD);
        let tous = en_retard.get_or_insert_default();
        let siennes = tous.entry(self.dossier.clone()).or_default();
        siennes.push(axolithe_core::json::ecrire(ligne));
        let ecrit = (|| {
            let mut fichier = OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .open(self.journal())?;
            let avant = fichier.metadata()?.len();
            let mut texte = String::new();
            if avant > 0 {
                // Une ligne coupée par un arrêt ne se mêle pas à celle-ci.
                let mut dernier = [0];
                fichier.seek(SeekFrom::End(-1))?;
                fichier.read_exact(&mut dernier)?;
                if dernier != *b"\n" {
                    texte.push('\n');
                }
            }
            for ligne in siennes.iter() {
                texte.push_str(ligne);
                texte.push('\n');
            }
            fichier.seek(SeekFrom::End(0))?;
            let fait = fichier
                .write_all(texte.as_bytes())
                .and_then(|()| if sur { fichier.sync_data() } else { Ok(()) });
            if fait.is_err() {
                let _ = fichier.set_len(avant);
            }
            fait
        })();
        if ecrit.is_ok() {
            tous.remove(&self.dossier);
        }
        ecrit
    }

    /// Garde `annonce` avant que ses changements ne se fassent, et `contenu`, ce qu'ils font disparaître. `proteges` : des
    /// contenus qui restent, même pour lui faire de la place. Rend vrai quand le contenu est gardé ; l'erreur : l'annonce
    /// n'est qu'en mémoire, elle s'écrira avec la suivante.
    pub fn annoncer(
        &self,
        id: &str,
        annonce: impl FnOnce(bool) -> Map<String, Value>,
        contenu: Option<&[u8]>,
        proteges: &HashSet<String>,
    ) -> (bool, io::Result<()>) {
        let _seul = prendre(&ECRITURE);
        let prete = self.preparer().map_err(io::Error::other);
        let garde = match (&prete, contenu) {
            (Err(_), Some(_)) => false,
            (_, None) => true,
            (Ok(()), Some(octets)) => match self.garder(octets, proteges) {
                Ok(()) => true,
                Err(erreur) => {
                    tracing::warn!("Contenu remplacé non gardé, ce fichier ne pourra pas revenir : {erreur}");
                    false
                }
            },
        };
        let ligne = json!({ "id": id, "annonce": annonce(garde) });
        let ecrite = self.ajouter(&ligne, true);
        if let Err(erreur) = prete.and(ecrite) {
            tracing::warn!("Trace d'un changement gardée en mémoire seulement : {erreur}");
            return (garde, Err(erreur));
        }
        self.alleger();
        (garde, Ok(()))
    }

    /// Ce que l'annonce `id` est devenue.
    pub fn finir(&self, id: &str, issue: &Value) {
        let _seul = prendre(&ECRITURE);
        // Perdue par une coupure de courant, l'issue se relit sur le disque : elle n'a pas à y être aussitôt.
        if let Err(erreur) = self.ajouter(&json!({ "id": id, "issue": issue }), false) {
            tracing::warn!("Issue d'un changement gardée en mémoire seulement : {erreur}");
        }
    }

    /// Le contenu gardé sous `empreinte`, vérifié.
    pub fn contenu(&self, empreinte: &str) -> io::Result<Vec<u8>> {
        let chemin = self
            .objet(empreinte)
            .ok_or_else(|| io::Error::from(io::ErrorKind::InvalidInput))?;
        let octets = fs::read(chemin)?;
        if hex::encode(Sha256::digest(&octets)) != empreinte {
            return Err(io::Error::from(io::ErrorKind::InvalidData));
        }
        Ok(octets)
    }

    /// Les empreintes des contenus gardés, et leur taille.
    pub fn gardes(&self) -> HashMap<String, u64> {
        let Ok(entrees) = fs::read_dir(self.dossier.join(OBJETS)) else {
            return HashMap::new();
        };
        entrees
            .flatten()
            .filter_map(|entree| {
                let nom = entree.file_name().to_string_lossy().into_owned();
                let taille = entree.metadata().ok()?.len();
                self.objet(&nom).map(|_| (nom, taille))
            })
            .collect()
    }

    fn garder(&self, octets: &[u8], proteges: &HashSet<String>) -> io::Result<()> {
        let taille = octets.len() as u64;
        if taille > CONTENU_MAX {
            return Err(io::Error::from(io::ErrorKind::FileTooLarge));
        }
        let empreinte = hex::encode(Sha256::digest(octets));
        let chemin = self
            .objet(&empreinte)
            .ok_or_else(|| io::Error::from(io::ErrorKind::InvalidInput))?;
        if fs::symlink_metadata(&chemin).is_ok_and(|infos| infos.is_file() && infos.len() == taille) {
            return Ok(());
        }
        self.faire_de_la_place(taille, proteges);
        fs::create_dir_all(self.dossier.join(OBJETS))?;
        axolithe_core::fichiers::ecrire_entier(&chemin, octets)
    }

    /// Les contenus les plus anciens partent jusqu'à ce que `taille` tienne ; ceux qu'aucune annonce ne nomme d'abord.
    fn faire_de_la_place(&self, taille: u64, proteges: &HashSet<String>) {
        let mut gardes = self.gardes();
        let journal = fs::metadata(self.journal()).map_or(0, |infos| infos.len());
        let mut total = journal + taille + gardes.values().sum::<u64>();
        if total <= self.total_max {
            return;
        }
        // Un contenu que deux annonces nomment a l'âge de la dernière.
        let fiches = self.lire().map(|journal| journal.fiches).unwrap_or_default();
        let mut ages: HashMap<String, usize> = HashMap::new();
        for (rang, fiche) in fiches.iter().enumerate() {
            let siens = fiche.annonce.get("contenus").and_then(Value::as_array);
            for empreinte in siens.into_iter().flatten().filter_map(Value::as_str) {
                ages.insert(empreinte.to_owned(), rang + 1);
            }
        }
        let mut anciens: Vec<(usize, String)> = gardes
            .keys()
            .filter(|empreinte| !proteges.contains(*empreinte))
            .map(|empreinte| (ages.get(empreinte).copied().unwrap_or_default(), empreinte.clone()))
            .collect();
        anciens.sort();
        for (_, empreinte) in anciens {
            if total <= self.total_max {
                return;
            }
            let retire = self
                .objet(&empreinte)
                .is_some_and(|chemin| fs::remove_file(chemin).is_ok());
            if retire {
                total -= gardes.remove(&empreinte).unwrap_or_default();
            }
        }
    }

    /// Oublie les annonces dont l'instant répond à `entre`, et les contenus qu'elles seules nommaient. Une remise suit l'acte
    /// qu'elle défait : celle d'une réponse qui reste demeure. Faux : un contenu est tenu, à reprendre plus tard.
    pub fn oublier(&self, entre: &dyn Fn(&str) -> bool) -> Result<bool, Probleme> {
        let _seul = prendre(&ECRITURE);
        let journal = self.lire()?;
        let mut partis: HashSet<&str> = HashSet::new();
        for fiche in &journal.fiches {
            let part = match fiche.annonce["defait"].as_array() {
                Some(actes) => actes
                    .iter()
                    .any(|acte| acte[0].as_str().is_some_and(|id| partis.contains(id))),
                None => fiche.annonce["quand"].as_str().is_some_and(entre),
            };
            if part {
                partis.insert(&fiche.id);
            }
        }
        if partis.is_empty() {
            return Ok(true);
        }
        let contenus = |partent: bool| -> HashSet<&str> {
            let fiches = journal
                .fiches
                .iter()
                .filter(|fiche| partis.contains(fiche.id.as_str()) == partent);
            let siens = fiches.filter_map(|fiche| fiche.annonce["contenus"].as_array());
            siens.flatten().filter_map(Value::as_str).collect()
        };
        let (perdus, gardes) = (contenus(true), contenus(false));
        let fait = perdus
            .difference(&gardes)
            .filter_map(|empreinte| self.objet(empreinte))
            .all(|chemin| match fs::remove_file(chemin) {
                Ok(()) => true,
                Err(erreur) => erreur.kind() == io::ErrorKind::NotFound,
            });
        if !fait {
            return Ok(false);
        }
        let mut texte = String::from(if journal.oublie { "{\"oublie\":true}\n" } else { "" });
        let restent = journal
            .fiches
            .iter()
            .filter(|fiche| !partis.contains(fiche.id.as_str()));
        restent.for_each(|fiche| texte.push_str(&lignes_de(fiche)));
        axolithe_core::fichiers::ecrire_entier(&self.journal(), texte.as_bytes()).map_err(Probleme::interne)?;
        // Ce qui attendait de s'écrire vient de l'être.
        if let Some(tous) = prendre(&EN_RETARD).as_mut() {
            tous.remove(&self.dossier);
        }
        Ok(true)
    }

    /// Un journal trop long oublie sa moitié la plus ancienne, et le dit.
    fn alleger(&self) {
        if fs::metadata(self.journal()).map_or(0, |infos| infos.len()) <= self.journal_max {
            return;
        }
        let Ok(journal) = self.lire() else { return };
        let mut lignes: Vec<String> = Vec::new();
        let mut taille = 0u64;
        for fiche in journal.fiches.iter().rev() {
            let siennes = lignes_de(fiche);
            taille += siennes.len() as u64;
            if taille > self.journal_max / 2 && !lignes.is_empty() {
                break;
            }
            lignes.push(siennes);
        }
        lignes.push("{\"oublie\":true}\n".into());
        lignes.reverse();
        if let Err(erreur) = axolithe_core::fichiers::ecrire_entier(&self.journal(), lignes.concat().as_bytes()) {
            tracing::warn!("Journal des changements non allégé : {erreur}");
        }
    }
}

#[cfg(test)]
mod essais;
