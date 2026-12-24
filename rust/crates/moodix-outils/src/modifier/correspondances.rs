//! Où le passage à remplacer se trouve (Agentix, `tools/edit.rs`, d'après OpenCode) : le texte exact d'abord, puis
//! ses variantes typographiques, puis les espaces de fin de ligne. Rien de plus flou : une mauvaise correspondance
//! abîme un fichier sans bruit, alors qu'un passage manqué coûte un appel de plus, guidé par la piste. La piste, elle,
//! accepte une ressemblance : elle montre, elle n'applique rien.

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

/// Où sont ces passages : « lines 12, 48 and 90 » ; cinq lignes au plus, puis combien d'autres.
pub(super) fn rangs(contenu: &str, trouvees: &[Range<usize>]) -> String {
    const MONTREES: usize = 5;
    let mut lignes: Vec<usize> = trouvees
        .iter()
        .map(|trouvee| contenu[..trouvee.start].matches('\n').count() + 1)
        .collect();
    lignes.dedup();
    let mut dites: Vec<String> = lignes.iter().take(MONTREES).map(usize::to_string).collect();
    if lignes.len() > MONTREES {
        dites.push(format!("{} more", lignes.len() - MONTREES));
    }
    match dites.split_last() {
        Some((derniere, [])) => format!("line {derniere}"),
        Some((derniere, avant)) => format!("lines {} and {derniere}", avant.join(", ")),
        None => String::new(),
    }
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
    let lignes: Vec<&str> = vue.split('\n').collect();
    let cles: Vec<String> = lignes.iter().map(|ligne| cle(ligne)).collect();
    let cherche: Vec<String> = ancien.trim_matches('\n').split('\n').map(cle).collect();
    let debut = meme_place(&cles, &cherche).or_else(|| ressemblance(&cles, &cherche))?;
    let montrees = a_montrer(&cles, &cherche, debut);
    let de = montrees.start;
    Some(format!(
        "The closest lines in the file:\n{}",
        numerotees(&lignes[montrees], de)
    ))
}

/// Une ligne sans ce qu'un modèle retape de travers : sa typographie, ses espaces.
fn cle(ligne: &str) -> String {
    typographie(ligne).split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Les lignes montrées d'un passage, au plus.
const MONTREES: usize = 12;

/// Les lignes du fichier à la place du passage. Trop nombreuses, celles autour de la première qui diffère.
fn a_montrer(lignes: &[String], cherche: &[String], debut: isize) -> Range<usize> {
    let a = lignes
        .len()
        .min(debut.saturating_add_unsigned(cherche.len()).max(0) as usize);
    let de = a.min(debut.max(0) as usize);
    if a - de <= MONTREES {
        return de..a;
    }
    let differe = (de..a)
        .find(|rang| cherche.get(rang.wrapping_add_signed(-debut)) != Some(&lignes[*rang]))
        .unwrap_or(de);
    let de = differe.saturating_sub(3).clamp(de, a - MONTREES);
    de..de + MONTREES
}

/// Où commencerait le passage dont la moitié au moins des lignes se retrouvent telles quelles, à leur place.
fn meme_place(lignes: &[String], cherche: &[String]) -> Option<isize> {
    let distincte = |ligne: &str| ligne.chars().any(char::is_alphanumeric);
    let mut positions: HashMap<&str, Vec<usize>> = HashMap::new();
    for (rang, ligne) in lignes.iter().enumerate() {
        if distincte(ligne) {
            positions.entry(ligne).or_default().push(rang);
        }
    }
    // Chaque ligne de oldString vote pour la ligne où le passage commencerait.
    let mut votes: HashMap<isize, usize> = HashMap::new();
    let mut voulues = 0;
    for (decalage, ligne) in cherche.iter().enumerate() {
        if !distincte(ligne) {
            continue;
        }
        voulues += 1;
        for rang in positions.get(ligne.as_str()).into_iter().flatten() {
            *votes.entry(*rang as isize - decalage as isize).or_default() += 1;
        }
    }
    let (debut, voix) = votes.into_iter().max_by_key(|(debut, voix)| (*voix, -debut))?;
    if voix * 2 < voulues {
        return None;
    }
    Some(debut)
}

/// La part de morceaux communs à partir de laquelle un passage est dit proche.
const PROCHE: f64 = 0.6;
/// Un fichier plus gros, en octets, n'est pas comparé : l'indice ne vaut pas l'attente.
const COMPARE_MAX: usize = 2_000_000;

/// Où commence le passage de même longueur qui ressemble le plus, même quand aucune ligne n'est identique : la part de
/// morceaux de trois lettres qu'ils ont en commun, comptée en faisant glisser le passage sur le fichier.
fn ressemblance(lignes: &[String], cherche: &[String]) -> Option<isize> {
    if lignes.iter().map(String::len).sum::<usize>() > COMPARE_MAX {
        return None;
    }
    let morceaux = |ligne: &str| -> Vec<[char; 3]> {
        if ligne.is_empty() {
            return Vec::new();
        }
        let bordee: Vec<char> = format!("\n{ligne}\n").chars().collect();
        bordee.windows(3).map(|trois| [trois[0], trois[1], trois[2]]).collect()
    };
    // Ce que le passage a de chaque morceau, moins ce que les lignes regardées en ont.
    let mut restent: HashMap<[char; 3], isize> = HashMap::new();
    let mut voulus = 0;
    for morceau in cherche.iter().flat_map(|ligne| morceaux(ligne)) {
        *restent.entry(morceau).or_default() += 1;
        voulus += 1;
    }
    let (mut regardes, mut communs) = (0usize, 0usize);
    let mut proche: Option<(f64, usize)> = None;
    for fin in 0..lignes.len() {
        for morceau in morceaux(&lignes[fin]) {
            regardes += 1;
            if let Some(reste) = restent.get_mut(&morceau) {
                communs += usize::from(*reste > 0);
                *reste -= 1;
            }
        }
        let Some(debut) = (fin + 1).checked_sub(cherche.len()) else {
            continue;
        };
        let part = 2.0 * communs as f64 / (voulus + regardes).max(1) as f64;
        if part >= PROCHE && proche.is_none_or(|(avant, _)| part > avant) {
            proche = Some((part, debut));
        }
        for morceau in morceaux(&lignes[debut]) {
            regardes -= 1;
            if let Some(reste) = restent.get_mut(&morceau) {
                *reste += 1;
                communs -= usize::from(*reste > 0);
            }
        }
    }
    isize::try_from(proche?.1).ok()
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn plusieurs_endroits_sont_dits_par_leurs_lignes() {
        let fichier = "a = 1\nb\na = 1 ; a = 1\nc\na = 1\n";
        let ou = |cherche: &str| rangs(fichier, &occurrences(fichier, cherche));
        assert_eq!(ou("a = 1"), "lines 1, 3 and 5");
        assert_eq!(ou("; a"), "line 3");
        let tous = "x\n".repeat(8);
        assert_eq!(rangs(&tous, &occurrences(&tous, "x")), "lines 1, 2, 3, 4, 5 and 3 more");
    }

    #[test]
    fn la_ligne_la_plus_proche_se_montre_meme_avec_une_faute() {
        let fichier: String = (1..=400)
            .map(|n| match n {
                120 => "  const prix = « très élevé » ;\n".to_string(),
                240 => "  const prix = « assez élevé » ;\n".to_string(),
                360 => "  const poids = « très léger » ;\n".to_string(),
                n => format!("ligne {n}\n"),
            })
            .collect();
        // Une seule ligne, une lettre fausse : aucune n'est identique.
        assert_eq!(
            piste(&fichier, "  const prix = « assez élevè » ;", "x").unwrap(),
            "The closest lines in the file:\n240:   const prix = « assez élevé » ;"
        );
        // La dernière ligne d'un passage, fausse : elle se montre avec les autres.
        assert_eq!(
            piste(&fichier, "ligne 119\n  const prix = « tres élevé » ;\n", "x").unwrap(),
            "The closest lines in the file:\n119: ligne 119\n120:   const prix = « très élevé » ;"
        );
        // Un long passage, faux loin de son début : les lignes autour de la faute.
        let long: Vec<String> = (100..=130)
            .map(|n| {
                if n == 120 {
                    "  const prix = 3 ;".into()
                } else {
                    format!("ligne {n}")
                }
            })
            .collect();
        let montree = piste(&fichier, &long.join("\n"), "x").unwrap();
        assert!(
            montree.contains("\n117: ligne 117\n") && montree.contains("\n120:   const prix"),
            "{montree}"
        );
        assert_eq!(montree.lines().count(), 1 + MONTREES);
        // Rien qui ressemble à 60 % : rien n'est montré.
        assert_eq!(piste(&fichier, "import moteur from './moteur.js';", "x"), None);
        assert_eq!(piste("court\n", "un\ndeux\ntrois\nquatre", "x"), None);
        assert_eq!(piste(&fichier, "\n\n", "x"), None);
    }
}
