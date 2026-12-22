//! Les arguments d'une commande qui lit : ceux qui la feraient écrire, effacer ou lancer autre chose, et ceux qui la
//! feraient sortir de l'ordinateur (un chemin du réseau).

use std::path::Path;

use super::mots::{MOTIF, Mot, Valeurs};

/// Les commandes qui ne touchent pas à leurs arguments : un texte à écrire, ou un chemin à couper.
const SANS_FICHIER: &[&str] = &["echo", "basename", "dirname", "true", "false"];

/// Celles dont le premier argument est un texte à chercher.
const CHERCHENT: &[&str] = &["grep", "egrep", "fgrep", "rg", "git grep"];

/// Un argument : tout ce qu'il peut devenir.
pub(super) struct Argument {
    devient: Vec<String>,
    /// Une variable y est : une option n'y a rien à faire.
    variable: bool,
    plusieurs: bool,
}

impl Argument {
    pub(super) fn new(mot: &Mot, valeurs: &Valeurs) -> Option<Self> {
        Some(Self {
            devient: mot.devient(valeurs)?,
            variable: mot.a_une_variable(),
            plusieurs: mot.plusieurs(),
        })
    }

    fn est(&self, juge: impl Fn(&str) -> bool) -> bool {
        self.devient.iter().any(|mot| juge(mot))
    }

    fn option(&self) -> bool {
        self.est(|mot| mot.len() > 1 && mot.starts_with('-'))
    }

    fn motif(&self) -> bool {
        self.est(|mot| mot.contains(MOTIF))
    }
}

/// Ce qu'une commande ne reçoit pas.
#[derive(Default)]
struct Interdites {
    /// Ces mots exacts.
    mots: &'static [&'static str],
    /// Des options longues, reconnues aussi abrégées (`--outp`).
    longues: &'static [&'static str],
    /// Des lettres, reconnues dans un groupe (`-uo`).
    lettres: &'static str,
}

impl Interdites {
    /// Celles de `nom` ; rien quand aucune option n'y change quoi que ce soit.
    fn de(nom: &str) -> Option<Self> {
        let rien = Self::default();
        // Des chemins lus dans un fichier (`--files0-from`) échappent à la règle des chemins du réseau.
        Some(match nom {
            "find" => Self {
                mots: &[
                    "-exec",
                    "-execdir",
                    "-ok",
                    "-okdir",
                    "-delete",
                    "-fprint",
                    "-fprint0",
                    "-fprintf",
                    "-fls",
                    "-files0-from",
                ],
                ..rien
            },
            // Ce qui suit est un calcul, qui peut changer une variable.
            "test" | "[" => Self {
                mots: &["-v", "-R"],
                ..rien
            },
            "sort" => Self {
                longues: &["--output", "--compress-program", "--files0-from"],
                lettres: "o",
                ..rien
            },
            "wc" | "du" => Self {
                longues: &["--files0-from"],
                ..rien
            },
            "tree" => Self {
                longues: &["--output"],
                lettres: "oR",
                ..rien
            },
            "file" => Self {
                longues: &["--compile", "--files-from"],
                lettres: "Cf",
                ..rien
            },
            "rg" => Self {
                longues: &["--pre", "--hostname-bin"],
                ..rien
            },
            "git" => Self {
                longues: &["--output", "--ext-diff"],
                ..rien
            },
            "git grep" => Self {
                longues: &["--open-files-in-pager"],
                lettres: "O",
                ..rien
            },
            _ => return None,
        })
    }

    fn contiennent(&self, mot: &str) -> bool {
        if self.mots.contains(&mot) {
            return true;
        }
        if mot.starts_with("--") {
            // Le nom de l'option, avant sa valeur ou un motif de noms.
            let ecrite = mot.split(['=', MOTIF]).next().unwrap_or_default();
            return ecrite.len() > 2
                && self
                    .longues
                    .iter()
                    .any(|l| l.starts_with(ecrite) || ecrite.starts_with(l));
        }
        mot.starts_with('-') && mot.contains(|c| self.lettres.contains(c))
    }
}

/// Ces arguments laissent-ils `nom` ne faire que lire, dans un shell POSIX ?
pub(super) fn admises(nom: &str, arguments: &[Argument]) -> bool {
    let dehors = arguments.iter().enumerate().any(|(rang, argument)| {
        let texte = SANS_FICHIER.contains(&nom) || est_le_texte(nom, arguments, rang);
        // Un motif de noms est suivi par l'interprète lui-même, quoi que la commande en fasse.
        (!texte || argument.motif()) && argument.est(hors_des_fichiers)
    });
    if dehors {
        return false;
    }
    // Le second nom de fichier est celui où uniq écrit ; `-` : l'entrée. Après `--`, tout est un nom.
    if nom == "uniq" {
        let mut que_des_noms = false;
        let fichiers = arguments.iter().filter(|a| {
            let nom = que_des_noms || a.est(|mot| mot == "-" || !mot.starts_with('-'));
            que_des_noms |= a.est(|mot| mot == "--");
            nom
        });
        return fichiers.count() <= 1 && !arguments.iter().any(|a| a.motif() || a.plusieurs);
    }
    Interdites::de(nom).is_none_or(|interdites| {
        let refusee = |a: &Argument| a.est(|mot| interdites.contiennent(mot)) || (a.variable && a.option());
        !arguments.iter().any(refusee)
    })
}

/// Une option peut-elle changer ce que fait `nom` ?
pub(super) fn en_craint(nom: &str) -> bool {
    Interdites::de(nom).is_some()
}

/// Un de ces arguments peut-il devenir le nom d'un fichier du dossier, que `nom` prendrait pour une option s'il commence
/// par un tiret (`sort *` avec un fichier nommé `-ob.txt`) ?
pub(super) fn suit_des_noms(nom: &str, arguments: &[Argument]) -> bool {
    en_craint(nom)
        && arguments
            .iter()
            .any(|a| a.est(|mot| mot.contains(MOTIF) && mot.starts_with([MOTIF, '-'])))
}

/// L'argument `rang` de `nom` est-il le texte cherché, et non un fichier ?
fn est_le_texte(nom: &str, arguments: &[Argument], rang: usize) -> bool {
    // Il est donné par une option (`-e`, `-f`, `--file=…`), ou l'argument est la valeur d'une option longue.
    let ailleurs = |mot: &str| match mot.strip_prefix("--") {
        Some(longue) => !longue.contains('=') || longue.starts_with("re") || longue.starts_with("fi"),
        None => mot.starts_with('-') && mot.contains(['e', 'f']),
    };
    CHERCHENT.contains(&nom)
        && arguments.iter().position(|a| !a.option()) == Some(rang)
        && !arguments.iter().any(|a| a.est(ailleurs))
}

/// Les réglages communs des commandes de PowerShell qui rangent leur sortie dans une variable.
const RANGENT: &[&str] = &[
    "outvariable",
    "pipelinevariable",
    "errorvariable",
    "warningvariable",
    "informationvariable",
];

/// La même question sous PowerShell.
pub(super) fn admises_par_powershell(nom: &str, arguments: &[Argument]) -> bool {
    let range = |mot: &str| {
        let Some(reglage) = mot.strip_prefix(['-', '–', '—', '―']) else {
            return false;
        };
        let reglage = reglage.split(':').next().unwrap_or_default().to_lowercase();
        ["ov", "pv", "ev", "wv", "iv"].contains(&reglage.as_str())
            || (reglage.len() > 1 && RANGENT.iter().any(|entier| entier.starts_with(&reglage)))
    };
    let programme = nom.starts_with("git") || nom == "where.exe";
    if arguments
        .iter()
        .any(|a| a.est(|mot| hors_des_fichiers(mot) || (!programme && range(mot))))
    {
        return false;
    }
    if !programme {
        return true;
    }
    // PowerShell refait mal les guillemets d'un argument qu'il donne à un programme : un seul en devient deux.
    let coupe = |mot: &str| mot.contains('"') || (mot.ends_with('\\') && mot.contains(char::is_whitespace));
    !arguments.iter().any(|a| a.variable || a.est(coupe)) && admises(nom, arguments)
}

/// `mot` mène-t-il hors des fichiers de cet ordinateur ? Sous Windows, `//serveur/partage` et `\\serveur\partage` joignent
/// un serveur, dont le nom peut porter un secret ; Git Bash montre aussi le presse-papiers et les noms du système
/// (`/proc/sys/…/UNC/serveur`) comme des fichiers.
pub(super) fn hors_des_fichiers(mot: &str) -> bool {
    if !cfg!(windows) {
        return false;
    }
    let reseau = |partie: &str| ["unc", "mup"].iter().any(|nom| partie.eq_ignore_ascii_case(nom));
    let montres = ["/proc", "/dev/clipboard"]
        .iter()
        .any(|debut| Path::new(mot).starts_with(debut));
    if montres || mot.starts_with("~+") || mot.split(['/', '\\']).any(reseau) {
        return true;
    }
    let signes: Vec<char> = mot.chars().collect();
    let barre = |c: Option<&char>| c.is_some_and(|c| matches!(c, '/' | '\\'));
    (0..signes.len()).any(|i| {
        let serveur = barre(signes.get(i))
            && barre(signes.get(i + 1))
            && !barre(signes.get(i + 2))
            && !signes.get(i + 2).is_some_and(|c| c.is_whitespace());
        // En tête, après `=`, collé à une option (`-f//…`, `-Path://…`), ou après un fournisseur de PowerShell (`::`).
        serveur
            && match signes[..i] {
                [] | [.., '='] | [.., ':', ':'] => true,
                [premier, ref suite @ ..] => {
                    ['-', '–', '—', '―'].contains(&premier)
                        && suite.iter().all(|c| c.is_ascii_alphanumeric() || *c == ':')
                }
            }
    })
}
