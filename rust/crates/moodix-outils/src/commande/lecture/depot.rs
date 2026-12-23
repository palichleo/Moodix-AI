//! Un dépôt git dont la configuration lance un programme : `git status` et `git diff` y font plus que lire. Le modèle écrit
//! librement dans le Workspace, `.git/config` compris, et un dossier reçu d'ailleurs apporte la sienne. Dans le doute, le
//! dépôt en lance un : l'accord se demande.

use std::fs;
use std::path::Path;
use std::sync::LazyLock;

use regex::Regex;

use crate::workspace::{defait, plus_proche_reel, serveur};

/// Les sous-dépôts l'un dans l'autre, au plus.
const PROFONDEUR: usize = 8;

/// Les réglages d'un dépôt qui comptent quand git lit. Une clé suit le début d'une ligne, un blanc, ou sa section sur la même
/// ligne ; sa valeur va jusqu'au bout de la ligne.
struct Reglages {
    /// Lance un programme, ajoute d'autres réglages, ou fait chercher ailleurs ce qui manque.
    lance: Regex,
    /// Une valeur qui commence par le nom d'un serveur (`//serveur/…`).
    serveur: Regex,
    /// `true` est le programme de git lui-même.
    fsmonitor: Regex,
    hookspath: Regex,
    worktree: Regex,
    /// Le programme qui fusionne : `git show --remerge-diff` refait une fusion.
    driver: Regex,
    /// `diff` fait entrer `git log -p` dans un dépôt que l'index ne nomme plus.
    submodule: Regex,
}

static REGLAGES: LazyLock<Option<Reglages>> = LazyLock::new(|| {
    let motif = |texte: &str| Regex::new(&format!("(?im){texte}")).ok();
    let cle = |nom: &str| motif(&format!(r"(?:^|[\s\]]){nom}[ \t]*=([^\r\n]*)"));
    Some(Reglages {
        lance: motif(concat!(
            r"(?:^|[\s\]])(?:(?:external|command|textconv|clean|smudge|process|program|path|partialclone|objectformat)",
            r"[ \t]*=|promisor\b)",
        ))?,
        serveur: motif(r#"=[ \t"]*(?::\([a-z]*\))?[ \t"]*[/\\]"*[/\\]"#)?,
        fsmonitor: cle("fsmonitor")?,
        hookspath: cle("hookspath")?,
        worktree: cle("worktree")?,
        driver: cle("driver")?,
        submodule: cle("submodule")?,
    })
});

/// Git peut-il lancer un programme en lisant depuis `dossier` ? Chaque dépôt qu'il trouverait en remontant compte.
pub(super) fn lance_un_programme(dossier: &Path) -> bool {
    // Un lien a aussi les parents de sa cible.
    let reel = plus_proche_reel(dossier);
    let mut parents = dossier.ancestors().chain(reel.ancestors());
    parents.any(|racine| en_lance_un_depuis(racine, PROFONDEUR))
}

/// Un des dépôts que git chercherait dans `racine` (`.git`, celui que nomme un fichier `.git`, le dossier lui-même) en
/// lance-t-il un ?
fn en_lance_un_depuis(racine: &Path, profondeur: usize) -> bool {
    let git = racine.join(".git");
    let nomme = lu(&git).map(|texte| defait(&racine.join(texte.trim_start_matches("gitdir:").trim())));
    let ici = racine.join("HEAD").exists().then(|| racine.to_owned());
    let mut depots = [nomme.or_else(|| git.is_dir().then_some(git)), ici]
        .into_iter()
        .flatten();
    depots.any(|git| en_lance_un(&git, racine, profondeur))
}

fn lu(chemin: &Path) -> Option<String> {
    let octets = fs::read(chemin).ok()?;
    Some(String::from_utf8_lossy(&octets).into_owned())
}

/// Le dépôt `git`, dont les fichiers sont dans `racine`.
fn en_lance_un(git: &Path, racine: &Path, profondeur: usize) -> bool {
    // Le lire là-bas serait déjà joindre ce serveur.
    let ailleurs = |chemin: &Path| serveur(chemin).is_some() && serveur(chemin) != serveur(racine);
    if ailleurs(git) {
        return true;
    }
    // Une copie de travail liée (`git worktree`) partage la configuration de son dépôt.
    let commun = lu(&git.join("commondir")).map_or_else(|| git.to_owned(), |vers| defait(&git.join(vers.trim())));
    // Des objets rangés dans un autre dossier, qui peut lui-même en nommer un autre.
    if ailleurs(&commun) || commun.join("objects/info/alternates").exists() {
        return true;
    }
    let configurations = [git.join("config.worktree"), git.join("config"), commun.join("config")];
    let mut configurations = configurations.iter().filter_map(|fichier| lu(fichier));
    if configurations.any(|texte| regle_un_programme(&texte, git, racine)) || crochet(&commun.join("hooks")) {
        return true;
    }
    // Un index partagé range une part de ses entrées ailleurs.
    let mut fichiers = fs::read_dir(git).into_iter().flatten().flatten();
    if fichiers.any(|fichier| fichier.file_name().to_string_lossy().starts_with("sharedindex.")) {
        return true;
    }
    // Git entre aussi dans chaque sous-dépôt que son index suit, avec les réglages de celui-ci.
    let Ok(index) = fs::read(git.join("index")) else {
        return false;
    };
    sous_depots(&index).is_none_or(|noms| {
        noms.iter()
            .any(|nom| profondeur == 0 || en_lance_un_depuis(&racine.join(nom), profondeur - 1))
    })
}

/// Le crochet que git lance quand `git status` rafraîchit l'index.
fn crochet(dossier: &Path) -> bool {
    ["post-index-change", "post-index-change.exe"]
        .iter()
        .any(|nom| dossier.join(nom).exists())
}

fn regle_un_programme(configuration: &str, git: &Path, racine: &Path) -> bool {
    let Some(reglages) = REGLAGES.as_ref() else {
        return true;
    };
    // Une valeur peut se couper d'une ligne à l'autre.
    let entiere = configuration.replace("\\\r\n", "").replace("\\\n", "");
    [configuration, &entiere].iter().any(|texte| {
        let une = |cle: &Regex, juge: &dyn Fn(&str) -> bool| {
            cle.captures_iter(texte)
                .any(|valeur| juge(valeur[1].trim().trim_matches('"')))
        };
        // Un chemin écrit simplement ; autrement, on ne sait pas où il mène.
        let simple = |valeur: &str| !valeur.contains(['\\', '"', '%', '~', '#', ';']);
        reglages.lance.is_match(texte)
            || (cfg!(windows) && reglages.serveur.is_match(texte))
            || une(&reglages.fsmonitor, &|valeur| {
                let valeur = valeur.to_lowercase();
                !["", "true", "false", "yes", "no", "on", "off", "1", "0"].contains(&valeur.as_str())
            })
            || une(&reglages.driver, &|valeur| valeur != "true")
            || une(&reglages.submodule, &|valeur| !["log", "short"].contains(&valeur))
            || une(&reglages.hookspath, &|valeur| {
                !simple(valeur) || crochet(&racine.join(valeur)) || crochet(&git.join(valeur))
            })
            || une(&reglages.worktree, &|valeur| {
                !simple(valeur) || defait(&git.join(valeur)) != defait(racine)
            })
    })
}

/// Les sous-dépôts qu'un index suit : les noms de ses entrées de mode 160000 ; rien quand il ne se lit pas. `DIRC`, sa
/// version, le nombre de ses entrées ; puis pour chacune 62 octets, 2 de plus quand elle est étendue, son nom, et des zéros
/// jusqu'à un multiple de 8.
fn sous_depots(index: &[u8]) -> Option<Vec<String>> {
    let nombre = |debut: usize| -> Option<u32> {
        let octets = index.get(debut..debut + 4)?;
        Some(u32::from_be_bytes([octets[0], octets[1], octets[2], octets[3]]))
    };
    // Version 4 : un nom ne garde que ce qui change du précédent, et rien ne le suit.
    let compacte = nombre(4)? == 4;
    let mut trouves = Vec::new();
    let mut precedent: Vec<u8> = Vec::new();
    let mut entree = 12;
    for _ in 0..nombre(8)? {
        let etendue = if index.get(entree + 60)? & 0x40 == 0 { 0 } else { 2 };
        let mut debut = entree + 62 + etendue;
        let mut nom = Vec::new();
        if compacte {
            let mut retires = usize::from(index.get(debut)? & 0x7F);
            while index[debut] & 0x80 != 0 {
                debut += 1;
                retires = ((retires + 1) << 7) | usize::from(index.get(debut)? & 0x7F);
            }
            debut += 1;
            nom.extend(precedent.get(..precedent.len().checked_sub(retires)?)?);
        }
        let fin = debut + index.get(debut..)?.iter().position(|octet| *octet == 0)?;
        nom.extend(&index[debut..fin]);
        if nombre(entree + 24)? == 0o160_000 {
            trouves.push(String::from_utf8(nom.clone()).ok()?);
        }
        precedent = nom;
        entree = if compacte {
            fin + 1
        } else {
            entree + (fin - entree) / 8 * 8 + 8
        };
    }
    Some(trouves)
}

#[cfg(test)]
mod essais;
