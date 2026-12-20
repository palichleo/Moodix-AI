//! Où le passage à remplacer se trouve (Agentix, `tools/edit.rs`, d'après OpenCode) : le texte exact d'abord, puis
//! ses variantes typographiques, puis les espaces de fin de ligne. Rien de plus flou : une mauvaise correspondance
//! abîme un fichier sans bruit, alors qu'un passage manqué coûte un appel de plus, guidé par la piste.

use std::collections::HashMap;
use std::ops::Range;

/// Un caractère comme un modèle le retape : guillemets, tirets et espaces simples.
fn simple(c: char) -> char {
    match c {
        '‘' | '’' | '‚' | '‛' => '\'',
        '“' | '”' | '„' | '‟' => '"',
        '‐' | '‑' | '‒' | '–' | '—' | '―' | '−' => '-',
        '\u{A0}' | '\u{2002}'..='\u{200A}' | '\u{202F}' | '\u{205F}' | '\u{3000}' => ' ',
        autre => autre,
    }
}

fn typographie(texte: &str) -> String {
    texte.chars().map(simple).collect()
}

pub(super) fn occurrences(contenu: &str, cherche: &str) -> Vec<Range<usize>> {
    contenu
        .match_indices(cherche)
        .map(|(a, trouve)| a..a + trouve.len())
        .collect()
}

/// Les guillemets, tirets et espaces tels qu'un modèle les retape. La forme simple d'un caractère peut être plus
/// courte que l'originale : les positions sont ramenées au texte du fichier.
pub(super) fn occurrences_typographiques(contenu: &str, cherche: &str) -> Vec<Range<usize>> {
    let mut simplifie = String::with_capacity(contenu.len());
    let mut origine = Vec::with_capacity(contenu.len() + 1);
    for (a, c) in contenu.char_indices() {
        let s = simple(c);
        origine.extend(std::iter::repeat_n(a, s.len_utf8()));
        simplifie.push(s);
    }
    origine.push(contenu.len());
    occurrences(&simplifie, &typographie(cherche))
        .into_iter()
        .map(|trouve| origine[trouve.start]..origine[trouve.end])
        .collect()
}

/// Des lignes entières qui ne diffèrent que par leurs espaces de fin ou leur typographie.
pub(super) fn occurrences_par_lignes(contenu: &str, cherche: &str) -> Vec<Range<usize>> {
    let mut voulues: Vec<&str> = cherche.split('\n').collect();
    let saut_final = voulues.last() == Some(&"");
    if saut_final {
        voulues.pop();
    }
    let cle = |ligne: &str| typographie(ligne.trim_end());
    let attendues: Vec<String> = voulues.iter().map(|ligne| cle(ligne)).collect();
    let lignes: Vec<&str> = contenu.split('\n').collect();
    let mut debuts = Vec::with_capacity(lignes.len());
    let mut position = 0;
    for ligne in &lignes {
        debuts.push(position);
        position += ligne.len() + 1;
    }
    let mut trouvees = Vec::new();
    let mut i = 0;
    while i + attendues.len() <= lignes.len() {
        let derniere = i + attendues.len() - 1;
        let pareil = attendues
            .iter()
            .enumerate()
            .all(|(decalage, ligne)| cle(lignes[i + decalage]) == *ligne);
        if pareil && !(saut_final && derniere == lignes.len() - 1) {
            let fin = debuts[derniere] + lignes[derniere].len();
            trouvees.push(debuts[i]..if saut_final { fin + 1 } else { fin });
            i = derniere;
        }
        i += 1;
    }
    trouvees
}

/// Des lignes numérotées comme la lecture les montre, chacune coupée à 200 caractères.
pub(super) fn numerotees(lignes: &[&str], depuis: usize) -> String {
    lignes
        .iter()
        .enumerate()
        .map(|(rang, ligne)| {
            let montree: String = ligne.chars().take(200).collect();
            format!(
                "{}: {montree}{}",
                depuis + rang + 1,
                if montree.len() < ligne.len() { "…" } else { "" }
            )
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Après un passage manqué : de quoi réussir l'essai suivant sans relire tout le fichier.
pub(super) fn piste(vue: &str, ancien: &str, nouveau: &str) -> Option<String> {
    if nouveau.trim().len() >= 20 && typographie(vue).contains(&typographie(nouveau)) {
        return Some("newString is already in the file, so this edit may already be applied.".into());
    }
    let cle = |ligne: &str| typographie(ligne).split_whitespace().collect::<Vec<_>>().join(" ");
    let distincte = |ligne: &str| ligne.chars().any(char::is_alphanumeric);
    let lignes: Vec<&str> = vue.split('\n').collect();
    let mut positions: HashMap<String, Vec<usize>> = HashMap::new();
    for (rang, ligne) in lignes.iter().enumerate() {
        let valeur = cle(ligne);
        if distincte(&valeur) {
            positions.entry(valeur).or_default().push(rang);
        }
    }
    // Chaque ligne de oldString vote pour la ligne où le passage commencerait.
    let cherche: Vec<&str> = ancien.split('\n').collect();
    let mut votes: HashMap<isize, usize> = HashMap::new();
    let mut voulues = 0;
    for (decalage, ligne) in cherche.iter().enumerate() {
        let valeur = cle(ligne);
        if !distincte(&valeur) {
            continue;
        }
        voulues += 1;
        for rang in positions.get(&valeur).into_iter().flatten() {
            *votes.entry(*rang as isize - decalage as isize).or_default() += 1;
        }
    }
    let (debut, voix) = votes.into_iter().max_by_key(|(debut, voix)| (*voix, -debut))?;
    if voix * 2 < voulues {
        return None;
    }
    let retrouvees: Vec<usize> = cherche
        .iter()
        .enumerate()
        .filter_map(|(decalage, ligne)| {
            let rang = usize::try_from(debut + decalage as isize).ok()?;
            (!cle(ligne).is_empty() && lignes.get(rang).is_some_and(|l| cle(l) == cle(ligne))).then_some(rang)
        })
        .collect();
    let de = *retrouvees.first()?;
    let a = (retrouvees.last()? + 1).min(de + 12);
    Some(format!(
        "The closest lines in the file:\n{}",
        numerotees(&lignes[de..a], de)
    ))
}
