//! L'ordre où une page se lit. Une page d'article a deux ou trois colonnes de phrases : elles se lisent l'une après l'autre.
//! Un tableau ou une facture se lit ligne par ligne : ses colonnes restent ensemble.

use super::{Ligne, Morceau};

/// Moins de lignes d'un côté, ce n'est pas une colonne de texte : deux adresses côte à côte.
const LIGNES_MIN: usize = 5;
/// Des phrases : autant de caractères en moyenne d'un bord à l'autre.
const CARACTERES_MIN: usize = 20;
const MEME_BORD: f32 = 2.0;
const PROFONDEUR_MAX: usize = 6;

/// Les blocs de la page, dans l'ordre où ils se lisent.
pub(super) fn dans_l_ordre(lignes: Vec<Ligne>) -> Vec<Vec<Ligne>> {
    let mut blocs = Vec::new();
    ranger(lignes, 0, &mut blocs);
    blocs
}

fn ranger(lignes: Vec<Ligne>, profondeur: usize, blocs: &mut Vec<Vec<Ligne>>) {
    if lignes.is_empty() {
        return;
    }
    let trouvee = (profondeur < PROFONDEUR_MAX).then(|| la_plus_longue(&lignes)).flatten();
    let Some((debut, fin, x)) = trouvee else {
        blocs.push(lignes);
        return;
    };
    let mut lignes = lignes;
    let dessous = lignes.split_off(fin);
    let milieu = lignes.split_off(debut);
    ranger(lignes, profondeur + 1, blocs);
    let (mut gauche, mut droite) = (Vec::new(), Vec::new());
    for ligne in milieu {
        let (a, b): (Vec<Morceau>, Vec<Morceau>) = ligne.morceaux.into_iter().partition(|un| un.debut < x);
        for (cote, morceaux) in [(&mut gauche, a), (&mut droite, b)] {
            if !morceaux.is_empty() {
                cote.push(Ligne {
                    y: ligne.y,
                    hauteur: ligne.hauteur,
                    morceaux,
                });
            }
        }
    }
    ranger(gauche, profondeur + 1, blocs);
    ranger(droite, profondeur + 1, blocs);
    ranger(dessous, profondeur + 1, blocs);
}

/// La plus longue suite de lignes que le bord gauche d'une colonne sépare en deux textes : ses lignes, et ce bord.
fn la_plus_longue(lignes: &[Ligne]) -> Option<(usize, usize, f32)> {
    let mut meilleure: Option<(usize, usize, f32)> = None;
    for x in bords_possibles(lignes) {
        // Une ligne qui passe par-dessus le bord (un titre sur toute la largeur) finit la suite.
        let passe = |ligne: &Ligne| ligne.morceaux.iter().any(|un| un.debut < x && un.fin > x);
        let mut debut = 0;
        while debut < lignes.len() {
            let longueur = lignes[debut..].iter().take_while(|ligne| !passe(ligne)).count();
            if longueur >= LIGNES_MIN && meilleure.is_none_or(|(a, b, _)| longueur > b - a) {
                let (a, b) = sans_les_bouts(&lignes[debut..debut + longueur], x);
                let suite = &lignes[debut + a..debut + b];
                if meilleure.is_none_or(|(a, b, _)| suite.len() > b - a) && deux_textes(suite, x) {
                    meilleure = Some((debut + a, debut + b, x));
                }
            }
            debut += longueur + 1;
        }
    }
    meilleure
}

/// Les bords gauches que plusieurs lignes partagent, sans celui de la page.
fn bords_possibles(lignes: &[Ligne]) -> Vec<f32> {
    let mut debuts: Vec<f32> = lignes
        .iter()
        .flat_map(|ligne| ligne.morceaux.iter().map(|un| un.debut))
        .collect();
    debuts.sort_by(f32::total_cmp);
    let mut groupes: Vec<(f32, usize)> = Vec::new();
    for debut in debuts {
        match groupes.last_mut() {
            Some((premier, nombre)) if debut - *premier <= MEME_BORD => *nombre += 1,
            Some(_) | None => groupes.push((debut, 1)),
        }
    }
    let mut possibles: Vec<(f32, usize)> = groupes
        .into_iter()
        .skip(1)
        .filter(|(_, nombre)| *nombre >= LIGNES_MIN)
        .collect();
    possibles.sort_by_key(|(_, nombre)| std::cmp::Reverse(*nombre));
    possibles.truncate(12);
    possibles.into_iter().map(|(debut, _)| debut).collect()
}

/// Un titre centré ou un numéro de page, avant ou après les colonnes, ne commence au bord d'aucune.
fn sans_les_bouts(suite: &[Ligne], x: f32) -> (usize, usize) {
    let gauche = suite
        .iter()
        .flat_map(|ligne| &ligne.morceaux)
        .map(|un| un.debut)
        .fold(f32::INFINITY, f32::min);
    let d_une_colonne = |ligne: &Ligne| {
        ligne
            .morceaux
            .iter()
            .any(|un| (un.debut - gauche).abs() <= MEME_BORD || (un.debut - x).abs() <= MEME_BORD)
    };
    let debut = suite.iter().position(d_une_colonne).unwrap_or(0);
    let fin = suite
        .iter()
        .rposition(d_une_colonne)
        .map_or(suite.len(), |rang| rang + 1);
    (debut, fin)
}

/// De chaque côté de `x`, des phrases qui remplissent leur colonne, sans se répondre rangée par rangée.
fn deux_textes(suite: &[Ligne], x: f32) -> bool {
    let cote = |a_gauche: bool| -> Vec<(f32, Vec<&Morceau>)> {
        suite
            .iter()
            .map(|ligne| {
                let morceaux = ligne.morceaux.iter().filter(|un| (un.debut < x) == a_gauche);
                (ligne.y, morceaux.collect())
            })
            .filter(|(_, morceaux): &(f32, Vec<&Morceau>)| !morceaux.is_empty())
            .collect()
    };
    let (gauche, droite) = (cote(true), cote(false));
    remplie(&gauche) && remplie(&droite) && !en_rangees(&gauche, &droite)
}

/// Un tableau aux cellules de plusieurs lignes : une rangée commence à la même hauteur des deux côtés, après un vide. Les
/// paragraphes d'un article, eux, commencent où ils veulent.
fn en_rangees(gauche: &[(f32, Vec<&Morceau>)], droite: &[(f32, Vec<&Morceau>)]) -> bool {
    let commencent = |lignes: &[(f32, Vec<&Morceau>)]| -> Vec<f32> {
        let mut sauts: Vec<f32> = lignes.windows(2).map(|deux| deux[0].0 - deux[1].0).collect();
        sauts.sort_by(f32::total_cmp);
        let serre = sauts.get(sauts.len() / 4).copied().unwrap_or(0.0);
        lignes
            .windows(2)
            .filter(|deux| deux[0].0 - deux[1].0 > serre * 1.15)
            .map(|deux| deux[1].0)
            .collect()
    };
    let (a, b) = (commencent(gauche), commencent(droite));
    let ensemble = a
        .iter()
        .filter(|y| b.iter().any(|autre| (*autre - **y).abs() <= MEME_BORD))
        .count();
    ensemble >= 2 && ensemble * 5 >= a.len().min(b.len()) * 3
}

/// Ce côté est-il fait de phrases, dont la plupart remplissent la colonne ?
fn remplie(lignes: &[(f32, Vec<&Morceau>)]) -> bool {
    if lignes.len() < LIGNES_MIN {
        return false;
    }
    let morceaux = || lignes.iter().flat_map(|(_, morceaux)| morceaux);
    let nombre = morceaux().count();
    let caracteres: usize = morceaux().map(|un| un.texte.chars().count()).sum();
    let chiffres: usize = morceaux()
        .map(|un| un.texte.chars().filter(char::is_ascii_digit).count())
        .sum();
    if caracteres < nombre * CARACTERES_MIN || chiffres * 4 > caracteres {
        return false;
    }
    let debut = morceaux().map(|un| un.debut).fold(f32::INFINITY, f32::min);
    let fin = morceaux().map(|un| un.fin).fold(f32::NEG_INFINITY, f32::max);
    let pleines = lignes
        .iter()
        .filter(|(_, morceaux)| morceaux.iter().map(|un| un.fin - un.debut).sum::<f32>() >= (fin - debut) * 0.7)
        .count();
    pleines * 5 >= lignes.len() * 3
}
