//! Ce qu'une prise effacée pour de bon laisse sur le disque, parti avec elle (lib/erase-media.mjs) : son fichier
//! dans le dossier des sorties, l'image à côté d'un objet en 3D, la fiche que le moteur a écrite d'elle
//! (`output-manifests/<nom>.json`, son travail et son prompt), le guide d'un clip guidé (à côté d'elle), les lignes de ce travail dans le journal des
//! générations, et les caches faits des prompts (vidés en entier : rien n'y dit à qui).
//!
//! Jamais autre chose, jamais dans le doute. Un fichier part seulement :
//! - trouvé comme une prise le lit (`medias::fichier_genere`) : dans le dossier des sorties, aucun lien ;
//! - s'il n'a qu'un nom (jamais un fichier lié d'ailleurs) ;
//! - si aucune autre prise ne le nomme, vivante ou à la corbeille (`prises::sources_citees`).
//!
//! Ce que Windows tient un instant (un lecteur, l'indexation) est réessayé une seconde environ, puis gardé dans la
//! base (`reglages`, clé `effacements` : leur dossier et leur nom, rien d'autre) et réessayé à chaque lancement et
//! à chaque passage des corbeilles. La file est écrite dans la transaction qui retire les prises : un arrêt entre
//! les deux laisse le fichier au passage suivant, jamais sur le disque pour toujours.
//!
//! La même file sert à tout ce qui s'efface pour de bon : ce que `retenir`, `pour_de_bon` et `messages_partis` y marquent dans la
//! transaction, `finir` le fait une fois la base écrite : les dossiers des conversations (`restes`), les copies de la base
//! (`copies`), puis le journal de SQLite.

mod copies;
mod restes;

pub(crate) use copies::{AVANT, avant_le_format, effacer_les_vieilles};
pub use copies::{STATUT, a_l_essai, avant, sauvegardes};
pub use restes::{Quoi, Reste};

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;

use axolithe_core::Probleme;
use rusqlite::Connection;
use serde_json::{Value, json};

use crate::medias::{Source, fichier_genere};
use crate::prises::{Session, sources_citees};
use crate::reglages::{Cle, ecrire_dans, lire_dans};
use crate::texte::motifs;

/// Les caches faits des prompts (lib/maquette.mjs, runner/models/conditioning.py), sous le dossier des données.
pub const CACHES_DES_PROMPTS: [[&str; 2]; 3] = [
    ["generation-cache", "conditioning"],
    ["generation-cache", "scenes"],
    ["runner-input", "maquette"],
];
/// La fin du nom du guide gardé avec un clip guidé (`output-manifests/<nom>.guide.mp4`, `axolithe-create`).
pub const FIN_DU_GUIDE: &str = ".guide.mp4";
const ESSAIS: u32 = 12;

#[derive(Debug, Default, PartialEq)]
struct File {
    fichiers: Vec<Source>,
    travaux: Vec<String>,
    caches: bool,
    /// Les copies de la base sont à effacer.
    copies: bool,
    /// Le journal de SQLite garde les pages d'avant.
    journal: bool,
    restes: Vec<Reste>,
}

fn lire_file(connexion: &Connection) -> Result<File, Probleme> {
    let Some(gardee) = lire_dans(connexion, Cle::Effacements)? else {
        return Ok(File::default());
    };
    let fichiers = gardee
        .get("files")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Source::depuis)
        .collect();
    let travaux = gardee
        .get("jobs")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter(|travail| motifs::uuid().is_match(&travail.to_ascii_lowercase()))
        .map(str::to_string)
        .collect();
    let marque = |cle: &str| gardee.get(cle) == Some(&Value::Bool(true));
    let restes = gardee.get("rests").and_then(Value::as_array).into_iter().flatten();
    Ok(File {
        fichiers,
        travaux,
        caches: marque("caches"),
        copies: marque("copies"),
        journal: marque("journal"),
        restes: restes.filter_map(Reste::lire).collect(),
    })
}

fn ecrire_file(connexion: &Connection, file: &File) -> Result<(), Probleme> {
    if *file == File::default() {
        return ecrire_dans(connexion, Cle::Effacements, None);
    }
    let fichiers: Vec<Value> = file
        .fichiers
        .iter()
        .map(|source| json!({ "subfolder": source.dossier, "filename": source.nom }))
        .collect();
    let restes: Vec<Value> = file.restes.iter().map(Reste::json).collect();
    ecrire_dans(
        connexion,
        Cle::Effacements,
        Some(&json!({
            "version": 1, "files": fichiers, "jobs": file.travaux, "caches": file.caches, "copies": file.copies,
            "journal": file.journal, "rests": restes,
        })),
    )
}

/// Quelque chose s'efface pour de bon dans cette transaction : rien n'en restera ailleurs (`finir`).
pub fn pour_de_bon(connexion: &Connection) -> Result<(), Probleme> {
    let mut file = lire_file(connexion)?;
    (file.copies, file.journal) = (true, true);
    ecrire_file(connexion, &file)
}

/// Des messages quittent leur conversation dans cette transaction, et laissent `restes` ; `creation` : ils en avaient demandé une.
/// Les copies de la base, elles, ne partent pas à chaque message modifié.
pub(crate) fn messages_partis(connexion: &Connection, restes: Vec<Reste>, creation: bool) -> Result<(), Probleme> {
    let mut file = lire_file(connexion)?;
    file.journal = true;
    file.caches |= creation;
    ajouter(&mut file, restes);
    ecrire_file(connexion, &file)
}

/// Les dossiers des conversations `ids`, effacées pour de bon dans cette transaction.
pub(crate) fn dossiers(connexion: &Connection, ids: &[&str]) -> Result<(), Probleme> {
    let mut file = lire_file(connexion)?;
    let tout = |id: &&str| Reste {
        conversation: (*id).to_owned(),
        quoi: Quoi::Tout,
    };
    ajouter(&mut file, ids.iter().map(tout).collect());
    ecrire_file(connexion, &file)
}

/// Le dossier des données : celui de la base. (Une base en mémoire n'en a pas.)
fn donnees(connexion: &Connection) -> Option<PathBuf> {
    let base = connexion.path().filter(|chemin| !chemin.is_empty())?;
    Path::new(base).parent().map(Path::to_owned)
}

fn ajouter(file: &mut File, restes: Vec<Reste>) {
    for reste in restes {
        if !file.restes.contains(&reste) {
            file.restes.push(reste);
        }
    }
}

/// Finit ce qu'une transaction écrite a marqué ; rien à faire quand rien ne l'est. Ce qui ne peut pas partir maintenant (un
/// fichier tenu, la copie d'une version à l'essai) attend le passage suivant. Vrai : il en reste.
pub fn finir(connexion: &Connection) -> bool {
    let fait = || -> Result<bool, Probleme> {
        let mut file = lire_file(connexion)?;
        if !file.copies && !file.journal && file.restes.is_empty() {
            return Ok(false);
        }
        let historique = donnees(connexion).map(|donnees| donnees.join("history"));
        let mut attendent = Vec::new();
        for reste in std::mem::take(&mut file.restes) {
            if !historique
                .as_ref()
                .is_none_or(|la| reste.effacer(connexion, la).unwrap_or(false))
            {
                attendent.push(reste);
            }
        }
        file.restes = attendent;
        file.copies = file.copies && !copies::effacer_toutes(connexion);
        // En dernier : ce qui précède vient de la base, et y écrit.
        file.journal = file.journal && !crate::base::vider_le_journal(connexion);
        ecrire_file(connexion, &file)?;
        Ok(file.copies || file.journal || !file.restes.is_empty())
    };
    fait().unwrap_or_else(|erreur| {
        tracing::warn!("effacement pas fini : {erreur}");
        true
    })
}

/// Les fichiers de `sources` à effacer, gardés dans la file (dans la transaction qui retire leurs prises).
pub fn retenir(connexion: &Connection, sources: &[Source]) -> Result<(), Probleme> {
    let mut file = lire_file(connexion)?;
    for source in sources {
        if !file.fichiers.iter().any(|connu| connu.cle() == source.cle()) {
            file.fichiers.push(source.clone());
        }
    }
    (file.caches, file.copies, file.journal) = (true, true, true);
    ecrire_file(connexion, &file)
}

/// Ce que la file a effacé, et ce qui attend encore.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Bilan {
    pub effaces: Vec<Source>,
    pub en_attente: Vec<Source>,
}

/// Où vivent les fichiers que l'effacement touche.
pub struct Lieux<'a> {
    pub sorties: &'a Path,
    pub donnees: &'a Path,
}

/// Ce qui attend dans la file, effacé s'il peut l'être maintenant. `occupe` : une création en cours (le journal
/// des générations et les caches attendent sa fin).
pub fn vider(connexion: &Connection, session: &Session, lieux: &Lieux<'_>, occupe: bool) -> Result<Bilan, Probleme> {
    let mut file = lire_file(connexion)?;
    let mut bilan = Bilan::default();
    if !file.fichiers.is_empty() {
        let citees = sources_citees(connexion, session)?;
        for source in std::mem::take(&mut file.fichiers) {
            if citees.contains(&source.cle()) {
                tracing::info!(
                    "fichier gardé, une autre prise le nomme : {}/{}",
                    source.dossier,
                    source.nom
                );
                continue;
            }
            match effacer(&source, lieux, &mut file.travaux) {
                Effet::Tenu => bilan.en_attente.push(source),
                Effet::Efface => bilan.effaces.push(source),
                Effet::Garde => {}
            }
        }
        file.fichiers = bilan.en_attente.clone();
    }
    if (!file.travaux.is_empty() || file.caches) && !occupe {
        nettoyer_journal(lieux.donnees, &file.travaux, file.caches);
        file.travaux.clear();
        if file.caches {
            for parties in CACHES_DES_PROMPTS {
                let chemin = lieux.donnees.join(parties[0]).join(parties[1]);
                match fs::remove_dir_all(&chemin) {
                    Ok(()) => {}
                    Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => {}
                    Err(erreur) => tracing::warn!("cache non vidé : {erreur}"),
                }
            }
            file.caches = false;
        }
    }
    ecrire_file(connexion, &file)?;
    Ok(bilan)
}

enum Effet {
    Efface,
    /// Windows le refuse : réessayé plus tard.
    Tenu,
    /// Jamais : son chemin n'est pas sûr, ou il a plusieurs noms.
    Garde,
}

/// Si un fichier peut partir : ordinaire, un seul nom. Rien quand un autre programme le tient (réessayé plus tard).
fn effacable(chemin: &Path) -> Option<bool> {
    match fs::symlink_metadata(chemin) {
        Ok(info) if info.is_file() && !info.file_type().is_symlink() => {}
        Ok(_) | Err(_) => return Some(false),
    }
    match axolithe_core::fichiers::nombre_de_noms(chemin) {
        Ok(noms) => Some(noms == 1),
        Err(erreur) if axolithe_core::fichiers::refus_passager(&erreur) => None,
        Err(_) => Some(false),
    }
}

fn effacer(source: &Source, lieux: &Lieux<'_>, travaux: &mut Vec<String>) -> Effet {
    let chemin = match fichier_genere(lieux.sorties, source) {
        Ok((chemin, _)) => Some(chemin),
        Err(probleme) if probleme.statut == 404 => None,
        Err(_) => {
            tracing::info!(
                "fichier gardé, son chemin n'est pas sûr : {}/{}",
                source.dossier,
                source.nom
            );
            return Effet::Garde;
        }
    };
    if let Some(chemin) = &chemin {
        match effacable(chemin) {
            Some(true) => {}
            Some(false) => {
                tracing::info!("fichier gardé, il a plusieurs noms : {}/{}", source.dossier, source.nom);
                return Effet::Garde;
            }
            None => return Effet::Tenu,
        }
    }
    // L'image à côté d'un objet en 3D, vérifiée de même ; tenue, tout attend le passage suivant.
    let image = source
        .image_d_objet()
        .and_then(|image| fichier_genere(lieux.sorties, &image).ok())
        .map(|(chemin, _)| chemin);
    let image = match image.as_deref().map(effacable) {
        Some(None) => return Effet::Tenu,
        Some(Some(true)) => image,
        Some(Some(false)) | None => None,
    };
    // La fiche du moteur, nommée d'après la création, dans son dossier : son travail est lu avant qu'elle parte.
    let nom = match source.nom.rsplit_once('.') {
        Some((nom, _)) => nom,
        None => source.nom.as_str(),
    };
    let nom_sur = !nom.is_empty()
        && nom.len() <= 160
        && nom.chars().next().is_some_and(|c| c.is_ascii_alphanumeric())
        && nom.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    let a_cote = |fin: &str| nom_sur.then(|| lieux.donnees.join("output-manifests").join(format!("{nom}{fin}")));
    let fiche = a_cote(".json");
    let fiche = match fiche.as_deref().map(effacable) {
        Some(None) => return Effet::Tenu,
        Some(Some(true)) => fiche,
        Some(Some(false)) | None => None,
    };
    let guide = a_cote(FIN_DU_GUIDE);
    let guide = match guide.as_deref().map(effacable) {
        Some(None) => return Effet::Tenu,
        Some(Some(true)) => guide,
        Some(Some(false)) | None => None,
    };
    let travail = fiche
        .as_ref()
        .and_then(|fiche| fs::read(fiche).ok())
        .and_then(|octets| axolithe_core::json::lire(&octets).ok())
        .and_then(|lue| lue.get("jobId").and_then(Value::as_str).map(str::to_string))
        .filter(|travail| motifs::uuid().is_match(&travail.to_ascii_lowercase()));
    for cible in [chemin, image, fiche, guide].into_iter().flatten() {
        if !retirer(&cible) {
            return Effet::Tenu;
        }
    }
    if let Some(travail) = travail
        && !travaux.contains(&travail)
    {
        travaux.push(travail);
    }
    Effet::Efface
}

// Les attentes de `retirer` sur ce fil : un essai les compte, une montre dirait aussi que l'ordinateur est occupé.
#[cfg(test)]
thread_local! {
    pub(crate) static ATTENTES: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
}

/// Un fichier retiré, réessayé une seconde environ quand Windows le tient. Faux : toujours tenu.
fn retirer(chemin: &Path) -> bool {
    for essai in 0..=ESSAIS {
        match fs::remove_file(chemin) {
            Ok(()) => return true,
            Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => return true,
            Err(erreur)
                if axolithe_core::fichiers::refus_passager(&erreur)
                    || erreur.kind() == io::ErrorKind::PermissionDenied =>
            {
                if essai == ESSAIS {
                    return false;
                }
                #[cfg(test)]
                ATTENTES.set(ATTENTES.get() + 1);
                std::thread::sleep(Duration::from_millis(u64::from((25 * (essai + 1)).min(100))));
            }
            Err(erreur) => {
                tracing::warn!("fichier d'une prise effacée gardé : {erreur}");
                return false;
            }
        }
    }
    false
}

/// Ce qu'une création a de l'utilisateur, dans les réglages que le journal des générations en écrit.
const MOTS: [&str; 2] = ["prompt", "lyrics"];

/// Retire du journal des générations (`generation-journal.jsonl`) les lignes des travaux `travaux` : de celle qui
/// commence chacun (`event: start`) à la suivante, le moteur en faisant un à la fois. `mots` : ceux des autres aussi, leurs lignes
/// restent (rien n'y dit de quelle conversation vient une création ratée).
fn nettoyer_journal(donnees: &Path, travaux: &[String], mots: bool) {
    if travaux.is_empty() && !mots {
        return;
    }
    let chemin = donnees.join("generation-journal.jsonl");
    let Ok(texte) = fs::read_to_string(&chemin) else {
        return;
    };
    let lignes: Vec<&str> = texte.split('\n').collect();
    let mut gardees: Vec<String> = Vec::with_capacity(lignes.len());
    let mut a_retirer = false;
    for ligne in &lignes {
        let mut ligne = (*ligne).to_owned();
        let lue = (!ligne.is_empty())
            .then(|| axolithe_core::json::lire(ligne.as_bytes()).ok())
            .flatten();
        if let Some(mut lue) = lue
            && lue.get("event").and_then(Value::as_str) == Some("start")
        {
            a_retirer = lue
                .get("job")
                .and_then(Value::as_str)
                .is_some_and(|travail| travaux.iter().any(|voulu| voulu == travail));
            if let Some(reglages) = lue.get_mut("parameters").and_then(Value::as_object_mut)
                && mots
                && MOTS.iter().any(|nom| reglages.contains_key(*nom))
            {
                reglages.retain(|nom, _| !MOTS.contains(&nom.as_str()));
                ligne = lue.to_string();
            }
        }
        if !a_retirer {
            gardees.push(ligne);
        }
    }
    let neuf = gardees.join("\n");
    if neuf != texte
        && let Err(erreur) = axolithe_core::fichiers::ecrire_entier(&chemin, neuf.as_bytes())
    {
        tracing::warn!("journal des générations non nettoyé : {erreur}");
    }
}

#[cfg(test)]
mod mot_rare;

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn un_fichier_qui_a_un_autre_nom_ailleurs_n_est_jamais_efface() {
        // Partout, comme Node le lisait (`nlink`), Windows compris : un fichier lié d'ailleurs reste.
        let dossier = tempfile::tempdir().unwrap();
        let sorties = dossier.path().join("output");
        fs::create_dir_all(sorties.join("image")).unwrap();
        fs::write(sorties.join("image").join("a.png"), b"a").unwrap();
        fs::hard_link(sorties.join("image").join("a.png"), dossier.path().join("ailleurs.png")).unwrap();
        fs::write(sorties.join("image").join("b.png"), b"b").unwrap();
        let lieux = Lieux {
            sorties: &sorties,
            donnees: dossier.path(),
        };
        let source = |nom: &str| Source {
            dossier: "image".into(),
            nom: nom.into(),
        };
        assert!(matches!(
            effacer(&source("a.png"), &lieux, &mut Vec::new()),
            Effet::Garde
        ));
        assert!(sorties.join("image").join("a.png").exists());
        assert!(matches!(
            effacer(&source("b.png"), &lieux, &mut Vec::new()),
            Effet::Efface
        ));
        assert!(!sorties.join("image").join("b.png").exists());
    }

    #[test]
    fn le_guide_d_un_clip_part_avec_sa_prise() {
        let dossier = tempfile::tempdir().unwrap();
        let (sorties, fiches) = (dossier.path().join("output"), dossier.path().join("output-manifests"));
        fs::create_dir_all(sorties.join("video")).unwrap();
        fs::create_dir_all(&fiches).unwrap();
        fs::write(sorties.join("video").join("a.mp4"), b"a").unwrap();
        for nom in ["a.json", "a.guide.mp4", "b.guide.mp4"] {
            fs::write(fiches.join(nom), b"{}").unwrap();
        }
        let lieux = Lieux {
            sorties: &sorties,
            donnees: dossier.path(),
        };
        let source = Source {
            dossier: "video".into(),
            nom: "a.mp4".into(),
        };
        assert!(matches!(effacer(&source, &lieux, &mut Vec::new()), Effet::Efface));
        let restent: Vec<_> = fs::read_dir(&fiches)
            .unwrap()
            .flatten()
            .map(|e| e.file_name())
            .collect();
        assert_eq!(restent, ["b.guide.mp4"], "celui d'une autre prise reste");
    }

    #[test]
    fn seules_les_lignes_des_travaux_effaces_quittent_le_journal_des_generations() {
        let dossier = tempfile::tempdir().unwrap();
        let un = "11111111-1111-4111-8111-111111111111";
        let deux = "22222222-2222-4222-8222-222222222222";
        let texte = format!(
            "{{\"event\":\"start\",\"job\":\"{un}\"}}\n{{\"event\":\"step\"}}\n{{\"event\":\"start\",\"job\":\"{deux}\"}}\npas du json\n"
        );
        fs::write(dossier.path().join("generation-journal.jsonl"), &texte).unwrap();
        nettoyer_journal(dossier.path(), &[un.to_string()], false);
        assert_eq!(
            fs::read_to_string(dossier.path().join("generation-journal.jsonl")).unwrap(),
            format!("{{\"event\":\"start\",\"job\":\"{deux}\"}}\npas du json\n")
        );
    }

    #[test]
    fn une_creation_ratee_perd_ses_mots_dans_le_journal_des_generations_et_garde_ses_lignes() {
        let dossier = tempfile::tempdir().unwrap();
        let chemin = dossier.path().join("generation-journal.jsonl");
        let ecrire = |mots: &str| {
            let ligne =
                |mots: &str| format!("{{\"event\":\"start\",\"job\":\"a\",\"parameters\":{{{mots}\"steps\":8}}}}\n");
            ligne(mots) + "{\"event\":\"failed\",\"error\":\"plus de place\"}\n"
        };
        fs::write(&chemin, ecrire("\"prompt\":\"un phare\",\"lyrics\":\"la la\",")).unwrap();
        nettoyer_journal(dossier.path(), &[], true);
        assert_eq!(fs::read_to_string(&chemin).unwrap(), ecrire(""));
    }
}
