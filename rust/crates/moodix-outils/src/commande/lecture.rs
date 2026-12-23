//! Une ligne de commande qui ne fait que lire (décision de Léo, 21/12) : avec le réglage « Dans le Workspace », elle part
//! sans accord. La règle est prudente : chaque morceau (séparé par `|`, `;`, `&&`, `||`, un saut de ligne) est une
//! commande d'une liste fermée qui ne fait que lire, sans rien qui écrive, exécute autre chose ou joigne le réseau. Au
//! moindre doute, la ligne n'est pas « de lecture » et l'accord se demande comme avant.
//!
//! - `jetons` : la ligne lue comme l'interprète la lira. Refusés partout : `$(…)`, les accents graves, `<(…)`, une
//!   redirection vers un fichier (seuls `2>/dev/null`, `>/dev/null`, `&>/dev/null` et `2>&1` sont permis), `&` seul, un
//!   sous-shell. Une affectation de variable et un programme nommé par son chemin le sont aussi, plus bas.
//! - `mots` et `boucles` : ce que chaque mot peut devenir, ses variables remplacées par leurs valeurs. Une option qui
//!   efface, écrite en deux morceaux, est encore cette option.
//! - `options` : ce qui écrit, efface ou lance autre chose dans une commande qui lit, et les chemins du réseau.
//! - `git_bash` : ce que Git Bash montre comme des fichiers et qui n'en est pas (le presse-papiers, `/proc`).
//! - `dossiers` et `depot` : où la ligne passe, et ce qui y changerait son sens : un fichier dont le nom est une option, un
//!   dépôt git dont la configuration lance un programme.
//!
//! Une boucle `for … in …; do …; done` et un `if … then … fi` passent quand chacune de leurs commandes passe.

mod boucles;
mod depot;
mod dossiers;
mod git_bash;
mod jetons;
mod mots;
mod options;

use std::path::Path;

use jetons::{Jeton, jetons};
use mots::{Mot, Valeurs};
use options::Argument;

/// Les commandes du shell POSIX qui ne font que lire.
const LECTURE_POSIX: &[&str] = &[
    "find", "ls", "cat", "head", "tail", "grep", "egrep", "fgrep", "rg", "wc", "sort", "uniq", "echo", "pwd", "which",
    "stat", "file", "du", "test", "[", "cd", "tree", "basename", "dirname", "realpath", "readlink", "true", "false",
    "git",
];

/// Les commandes de PowerShell qui ne font que lire (noms et alias usuels, sans tenir compte de la casse).
const LECTURE_POWERSHELL: &[&str] = &[
    "get-childitem",
    "gci",
    "ls",
    "dir",
    "get-content",
    "gc",
    "cat",
    "type",
    "select-string",
    "sls",
    "get-location",
    "pwd",
    "gl",
    "test-path",
    "get-item",
    "gi",
    "get-itemproperty",
    "measure-object",
    "measure",
    "select-object",
    "select",
    "sort-object",
    "sort",
    "format-list",
    "fl",
    "format-table",
    "ft",
    "get-command",
    "gcm",
    "where.exe",
    "write-output",
    "echo",
    "write",
    "resolve-path",
    "split-path",
    "join-path",
    "set-location",
    "cd",
    "sl",
    "git",
];

/// Celles de PowerShell qui prennent leurs chemins dans ce qu'un `|` leur donne…
const RECOIVENT_DES_CHEMINS: &[&str] = &[
    "get-childitem",
    "gci",
    "ls",
    "dir",
    "get-item",
    "gi",
    "get-itemproperty",
    "test-path",
    "resolve-path",
    "split-path",
    "join-path",
    "set-location",
    "cd",
    "sl",
];

/// … et celles qui ne leur donnent que des fichiers trouvés, jamais un texte.
const DONNENT_DES_FICHIERS: &[&str] = &[
    "get-childitem",
    "gci",
    "ls",
    "dir",
    "get-item",
    "gi",
    "select-object",
    "select",
    "sort-object",
    "sort",
];

/// Ce que `git` peut faire sans rien changer.
const GIT_LECTURE: &[&str] = &[
    "status",
    "log",
    "diff",
    "show",
    "ls-files",
    "rev-parse",
    "blame",
    "grep",
    "describe",
    "shortlog",
    "ls-tree",
    "cat-file",
];

/// Une commande de la ligne, et si elle donne ce qu'elle écrit à la suivante (`|`).
struct Commande<'a> {
    mots: Vec<&'a Mot>,
    tuyau: bool,
}

/// Une ligne qui ne fait que lire, et ce qui en dépend du dossier où elle se lance.
#[derive(Debug, Default)]
struct Lecture {
    /// Où chacun de ses `cd` peut mener, dans l'ordre ; rien : un dossier qui ne se devine pas.
    cd: Vec<Option<Vec<String>>>,
    /// Ce que ses `cd` reçoivent, tel quel.
    vers: Vec<Option<Vec<String>>>,
    /// Où ses `grep` cherchent : ils peuvent lire tout un dossier.
    fouilles: Vec<Option<Vec<String>>>,
    /// `git` y lit un dépôt.
    git: bool,
    /// Une commande y prend des noms de fichiers du dossier là où une option la changerait.
    noms: bool,
    /// Une autre y prend des noms coupés à leurs espaces : les motifs qui les trouvent.
    coupes: Vec<String>,
}

/// `ligne` ne fait-elle que lire ? `powershell` : l'interprète qui la lancera ; `dossier` : où elle se lance, dont ce qu'il
/// contient peut en changer le sens.
pub fn ne_fait_que_lire(ligne: &str, powershell: bool, dossier: &Path) -> bool {
    let Some(lue) = lire(ligne, powershell, dossier) else {
        return false;
    };
    if !lue.git && !lue.noms && lue.coupes.is_empty() {
        return true;
    }
    let change = |dossier: &Path| {
        let se_coupe = |motif: &String| dossiers::a_un_nom_qui_se_coupe_en_option(dossier, motif);
        // Coupé, un nom peut être lui-même un motif (`a *`).
        ((lue.noms || !lue.coupes.is_empty()) && dossiers::a_un_nom_d_option(dossier))
            || lue.coupes.iter().any(se_coupe)
            || (lue.git && depot::lance_un_programme(dossier))
    };
    dossiers::visites(dossier, &lue.cd).is_some_and(|dossiers| !dossiers.iter().any(|dossier| change(dossier)))
}

fn lire(ligne: &str, powershell: bool, dossier: &Path) -> Option<Lecture> {
    let jetons = jetons(ligne, powershell)?;
    let morceaux = jetons.split_inclusive(|jeton| !matches!(jeton, Jeton::Mot(_)));
    let commandes: Vec<Commande> = morceaux
        .map(|morceau| {
            let mots = morceau.iter().filter_map(|jeton| match jeton {
                Jeton::Mot(mot) => Some(mot),
                Jeton::Tuyau | Jeton::Fin => None,
            });
            Commande {
                mots: mots.collect(),
                tuyau: morceau.last() == Some(&Jeton::Tuyau),
            }
        })
        .collect();
    let mut valeurs = boucles::valeurs(&commandes, powershell, dossier)?;
    let mut lecture = Lecture::default();
    let mut une = false;
    let mut coupe = false;
    // Les commandes du même `|`, avant celle qu'on lit.
    let mut avant: Vec<String> = Vec::new();
    for commande in &commandes {
        let mots = if powershell {
            &commande.mots
        } else {
            boucles::sans_mot_cle(&commande.mots)?
        };
        une |= !mots.is_empty();
        let nom = commande_de_lecture(mots, &valeurs, &mut lecture)?;
        coupe |= options::en_craint(&nom) && mots.iter().any(|mot| mot.coupe_des_noms(&valeurs));
        let recoit = powershell && RECOIVENT_DES_CHEMINS.contains(&nom.as_str());
        if recoit && !avant.iter().all(|nom| DONNENT_DES_FICHIERS.contains(&nom.as_str())) {
            return None;
        }
        avant.push(nom);
        if !commande.tuyau {
            avant.clear();
        }
        if !powershell {
            valeurs.ouvertes.passer(&commande.mots);
        }
    }
    let boucle = commandes.iter().flat_map(|commande| &commande.mots);
    let boucle = boucle
        .filter_map(|mot| mot.nu())
        .any(|mot| ["for", "while", "until"].contains(&mot));
    if cfg!(windows) && !powershell {
        let y_mene = |fouille: &Option<Vec<String>>| {
            let suivants = [lecture.vers.as_slice(), std::slice::from_ref(fouille)].concat();
            git_bash::y_mene(dossier, &suivants, boucle)
        };
        if git_bash::y_mene(dossier, &lecture.vers, boucle) || lecture.fouilles.iter().any(y_mene) {
            return None;
        }
    }
    if coupe {
        lecture.coupes = boucles::motifs(&commandes, &valeurs)?;
    }
    une.then_some(lecture)
}

/// Le nom d'une commande seule (sans ses séparateurs) qui ne fait que lire ; vide sans commande. Rien quand elle fait
/// autre chose, ou qu'un de ses mots ne se devine pas.
fn commande_de_lecture(mots: &[&Mot], valeurs: &Valeurs, lecture: &mut Lecture) -> Option<String> {
    let Some((premier, suite)) = mots.split_first() else {
        return Some(String::new());
    };
    let mut nom = premier.nu()?.to_owned();
    let liste = if valeurs.powershell {
        nom = nom.to_lowercase();
        LECTURE_POWERSHELL
    } else {
        LECTURE_POSIX
    };
    if !liste.contains(&nom.as_str()) || (nom == "[" && suite.last().and_then(|mot| mot.nu()) != Some("]")) {
        return None;
    }
    let mut suite = suite;
    if ["cd", "sl", "set-location"].contains(&nom.as_str()) {
        lecture.cd.push(dossiers::vises_par_cd(suite, valeurs));
        lecture.vers.push(dossiers::ecrits_apres_cd(suite, valeurs));
    } else if nom == "git" {
        let options = suite.iter().take_while(|mot| mot.nu() == Some("--no-pager")).count();
        let sous_commande = suite.get(options)?.nu().filter(|nom| GIT_LECTURE.contains(nom))?;
        lecture.git = true;
        suite = &suite[options + 1..];
        if sous_commande == "grep" {
            nom = "git grep".into();
        }
    }
    let arguments = suite
        .iter()
        .map(|mot| Argument::new(mot, valeurs))
        .collect::<Option<Vec<_>>>()?;
    if ["grep", "egrep", "fgrep"].contains(&nom.as_str()) {
        for mot in options::fouilles(&nom, suite, &arguments) {
            lecture
                .fouilles
                .push(mot.chemins(valeurs).or_else(|| mot.devient(valeurs)));
        }
    }
    let admises = if valeurs.powershell {
        options::admises_par_powershell(&nom, &arguments)
    } else {
        lecture.noms |= options::suit_des_noms(&nom, &arguments);
        options::admises(&nom, &arguments)
    };
    admises.then_some(nom)
}

#[cfg(test)]
mod essais;
