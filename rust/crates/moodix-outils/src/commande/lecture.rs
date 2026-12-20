//! Une ligne de commande qui ne fait que lire (décision de Léo, 21/12) : avec le réglage « demander », elle part sans
//! accord. La règle est prudente : chaque morceau (séparé par `|`, `;`, `&&`, `||`, un saut de ligne) est une commande
//! d'une liste fermée qui ne fait que lire, sans rien qui écrive ou exécute autre chose. Au moindre doute, la ligne
//! n'est pas « de lecture » et l'accord se demande comme avant.
//!
//! Refusé partout : `$(…)`, les accents graves, `<(…)`, une redirection vers un fichier (seuls `2>/dev/null`,
//! `>/dev/null`, `&>/dev/null` et `2>&1` sont permis), `&` seul, un sous-shell, une affectation de variable, un
//! programme nommé par son chemin. Une boucle `for … in …; do …; done` et un `if … then … fi` passent quand chacune de
//! leurs commandes passe.

/// Un morceau de la ligne, une fois les guillemets lus.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Jeton {
    /// Un mot, sans ses guillemets ; vrai s'il en avait (ou un caractère échappé).
    Mot(String, bool),
    /// Ce qui sépare deux commandes : `|`, `||`, `&&`, `;`, saut de ligne.
    Separateur,
    /// Une redirection permise (`2>/dev/null`, `2>&1`…).
    Redirection,
}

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

/// Les options de `find` qui écrivent, effacent ou lancent autre chose.
const FIND_INTERDITS: &[&str] = &[
    "-exec", "-execdir", "-ok", "-okdir", "-delete", "-fprint", "-fprint0", "-fprintf", "-fls",
];

/// Lit la ligne en jetons ; rien au moindre doute.
fn jetons(ligne: &str, powershell: bool) -> Option<Vec<Jeton>> {
    // Ce qui lance une autre commande au milieu d'un mot, même entre guillemets doubles.
    if ligne.contains('`') || ligne.contains("$(") || ligne.contains("<(") || ligne.contains(">(") {
        return None;
    }
    let caracteres: Vec<char> = ligne.chars().collect();
    let mut sortie = Vec::new();
    let mut mot = String::new();
    let mut cite = false;
    let mut en_cours = false;
    let fin_du_mot = |sortie: &mut Vec<Jeton>, mot: &mut String, cite: &mut bool, en_cours: &mut bool| {
        if *en_cours {
            sortie.push(Jeton::Mot(std::mem::take(mot), *cite));
        }
        *cite = false;
        *en_cours = false;
    };
    let mut i = 0;
    while i < caracteres.len() {
        let c = caracteres[i];
        match c {
            '\'' => {
                // Entre guillemets simples, rien n'est lu (PowerShell double le guillemet pour l'écrire).
                let fin = caracteres[i + 1..].iter().position(|x| *x == '\'')? + i + 1;
                mot.extend(&caracteres[i + 1..fin]);
                cite = true;
                en_cours = true;
                i = fin;
            }
            '"' => {
                let mut j = i + 1;
                loop {
                    let x = *caracteres.get(j)?;
                    if x == '"' {
                        break;
                    }
                    if x == '\\' && !powershell {
                        j += 1;
                        mot.push(*caracteres.get(j)?);
                    } else {
                        mot.push(x);
                    }
                    j += 1;
                }
                cite = true;
                en_cours = true;
                i = j;
            }
            '\\' if !powershell => {
                i += 1;
                let x = *caracteres.get(i)?;
                if x != '\n' {
                    mot.push(x);
                    cite = true;
                    en_cours = true;
                }
            }
            ' ' | '\t' => fin_du_mot(&mut sortie, &mut mot, &mut cite, &mut en_cours),
            '\n' | ';' => {
                fin_du_mot(&mut sortie, &mut mot, &mut cite, &mut en_cours);
                sortie.push(Jeton::Separateur);
            }
            '|' => {
                fin_du_mot(&mut sortie, &mut mot, &mut cite, &mut en_cours);
                // `|&` mêle les erreurs : sans danger, mais rare ; refusé.
                if caracteres.get(i + 1) == Some(&'&') {
                    return None;
                }
                if caracteres.get(i + 1) == Some(&'|') {
                    i += 1;
                }
                sortie.push(Jeton::Separateur);
            }
            '&' => {
                if caracteres.get(i + 1) == Some(&'&') {
                    fin_du_mot(&mut sortie, &mut mot, &mut cite, &mut en_cours);
                    sortie.push(Jeton::Separateur);
                    i += 1;
                } else if caracteres.get(i + 1) == Some(&'>') && !en_cours {
                    // `&>/dev/null`.
                    i = redirection(&caracteres, i + 2, powershell)?;
                    sortie.push(Jeton::Redirection);
                } else {
                    // Lancé en fond, ou l'opérateur d'appel de PowerShell.
                    return None;
                }
            }
            '>' => {
                // Un numéro collé devant est celui du flux redirigé (`2>`).
                let flux = en_cours && !cite && !mot.is_empty() && mot.chars().all(|x| x.is_ascii_digit());
                let flux_tout = powershell && en_cours && !cite && mot == "*";
                if en_cours && !flux && !flux_tout {
                    return None;
                }
                mot.clear();
                en_cours = false;
                if caracteres.get(i + 1) == Some(&'>') {
                    return None;
                }
                i = redirection(&caracteres, i + 1, powershell)?;
                sortie.push(Jeton::Redirection);
            }
            '<' | '(' | ')' | '{' | '}' => return None,
            '@' if powershell && caracteres.get(i + 1) == Some(&'(') => return None,
            autre => {
                mot.push(autre);
                en_cours = true;
            }
        }
        i += 1;
    }
    fin_du_mot(&mut sortie, &mut mot, &mut cite, &mut en_cours);
    Some(sortie)
}

/// Une redirection qui commence à `i` (après `>`) : vers rien, ou vers un autre flux. Rend la position de son
/// dernier caractère ; rien si elle écrit dans un fichier.
fn redirection(caracteres: &[char], mut i: usize, powershell: bool) -> Option<usize> {
    while caracteres.get(i) == Some(&' ') {
        i += 1;
    }
    let reste: String = caracteres[i.min(caracteres.len())..].iter().collect();
    let cible = reste.split([' ', '\t', ';', '|', '&', '\n']).next().unwrap_or_default();
    // `2>&1` : vers un autre flux.
    if let Some(numero) = reste.strip_prefix('&')
        && numero.starts_with(|c: char| c.is_ascii_digit())
    {
        let chiffres = numero.chars().take_while(char::is_ascii_digit).count();
        return Some(i + chiffres);
    }
    let vers_rien = if powershell {
        cible.eq_ignore_ascii_case("$null")
    } else {
        cible == "/dev/null"
    };
    vers_rien.then(|| i + cible.chars().count() - 1)
}

/// Une commande seule (sans ses séparateurs) ne fait-elle que lire ?
fn commande_de_lecture(mots: &[(String, bool)], powershell: bool) -> bool {
    let Some(((nom, cite), arguments)) = mots.split_first() else {
        return true;
    };
    if *cite || nom.contains('/') || nom.contains('\\') || nom.contains('=') || nom.starts_with('$') {
        return false;
    }
    let nom = if powershell { nom.to_lowercase() } else { nom.clone() };
    let liste = if powershell { LECTURE_POWERSHELL } else { LECTURE_POSIX };
    if !liste.contains(&nom.as_str()) {
        return false;
    }
    let args: Vec<&str> = arguments.iter().map(|(mot, _)| mot.as_str()).collect();
    match nom.as_str() {
        "find" => !args.iter().any(|a| FIND_INTERDITS.contains(a)),
        // Écrivent dans un fichier avec -o (pour sort, aussi groupé : -uo).
        "sort" => !args
            .iter()
            .any(|a| a.starts_with("--output") || (a.starts_with('-') && !a.starts_with("--") && a.contains('o'))),
        "tree" => !args.contains(&"-o"),
        // Un second nom de fichier est celui où uniq écrit.
        "uniq" => args.iter().filter(|a| !a.starts_with('-')).count() <= 1,
        // Lance un programme sur chaque fichier.
        "rg" => !args.iter().any(|a| a.starts_with("--pre")),
        "[" => args.last() == Some(&"]"),
        "git" => git_de_lecture(&args),
        _ => true,
    }
}

/// `git` sans rien changer : une sous-commande de lecture, sans `--output`.
fn git_de_lecture(args: &[&str]) -> bool {
    let mut reste = args;
    while let Some((premier, suite)) = reste.split_first() {
        if *premier == "--no-pager" {
            reste = suite;
        } else {
            break;
        }
    }
    let Some((sous_commande, options)) = reste.split_first() else {
        return false;
    };
    GIT_LECTURE.contains(sous_commande) && !options.iter().any(|a| a.starts_with("--output") || *a == "--ext-diff")
}

/// Les mots-clés d'une boucle ou d'un test du shell, devant une commande.
fn sans_mot_cle(mots: &[(String, bool)]) -> Option<&[(String, bool)]> {
    match mots.first() {
        Some((mot, false)) if ["do", "then", "else", "!"].contains(&mot.as_str()) => sans_mot_cle(&mots[1..]),
        Some((mot, false)) if ["if", "while", "until"].contains(&mot.as_str()) => sans_mot_cle(&mots[1..]),
        Some((mot, false)) if ["done", "fi"].contains(&mot.as_str()) => (mots.len() == 1).then_some(&[]),
        // `for nom in mots…` : la liste n'est que des mots.
        Some((mot, false)) if mot == "for" => {
            let nom_valide = mots
                .get(1)
                .is_some_and(|(nom, cite)| !cite && nom.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'));
            (nom_valide && mots.get(2).is_some_and(|(mot, cite)| mot == "in" && !cite)).then_some(&[])
        }
        Some(_) | None => Some(mots),
    }
}

/// `ligne` ne fait-elle que lire ? `powershell` : l'interprète qui la lancera.
pub fn ne_fait_que_lire(ligne: &str, powershell: bool) -> bool {
    let Some(jetons) = jetons(ligne, powershell) else {
        return false;
    };
    let mut commande: Vec<(String, bool)> = Vec::new();
    let mut une = false;
    for jeton in jetons.into_iter().chain([Jeton::Separateur]) {
        match jeton {
            Jeton::Mot(mot, cite) => commande.push((mot, cite)),
            Jeton::Redirection => {}
            Jeton::Separateur => {
                let mots = if powershell {
                    Some(commande.as_slice())
                } else {
                    sans_mot_cle(&commande)
                };
                match mots {
                    Some(mots) if commande_de_lecture(mots, powershell) => une |= !mots.is_empty(),
                    Some(_) | None => return false,
                }
                commande.clear();
            }
        }
    }
    une
}

#[cfg(test)]
mod essais;
