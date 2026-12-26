//! La mise en page d'une page de PDF, en texte. Un PDF ne dit ni lignes ni colonnes : seulement des mots et leur place.
//!
//! Les mots de même hauteur font une ligne. Deux colonnes d'un article se lisent l'une après l'autre (`colonnes`) ; tout le
//! reste garde ses colonnes, alignées par des espaces (`grille`) : le montant d'une facture reste devant son nom.

mod colonnes;
mod grille;

use pdf_inspector::TextItem;
use pdf_inspector::types::ItemType;

/// Un vide plus large (en hauteurs de caractère) sépare deux cellules ; plus étroit, deux mots.
const VIDE_ENTRE_CELLULES: f32 = 0.7;
const VIDE_ENTRE_MOTS: f32 = 0.12;

/// Des mots qui se suivent sur une ligne, sans grand vide entre eux.
#[derive(Debug, Clone)]
struct Morceau {
    debut: f32,
    fin: f32,
    texte: String,
}

#[derive(Debug, Clone)]
struct Ligne {
    /// Sa place sur la page, du bas vers le haut.
    y: f32,
    hauteur: f32,
    /// De gauche à droite.
    morceaux: Vec<Morceau>,
}

/// Un mot, avec les seuls nombres que la mise en page regarde.
struct Mot<'a> {
    x: f32,
    fin: f32,
    y: f32,
    hauteur: f32,
    texte: &'a str,
}

/// Un mot écrit de travers (dans une marge, en filigrane) n'est pas d'une ligne.
fn de_travers(mot: &TextItem) -> bool {
    (15.0..=345.0).contains(&mot.rotation)
}

/// Le texte d'une page, ligne par ligne ; vide quand elle n'en a pas.
pub(super) fn rendre(elements: &[TextItem]) -> Vec<String> {
    let ecrits = || {
        elements
            .iter()
            .filter(|un| matches!(un.item_type, ItemType::Text | ItemType::FormField) && !un.text.trim().is_empty())
    };
    let mots = ecrits()
        .filter(|un| !de_travers(un) && [un.x, un.y, un.width, un.height].iter().all(|n| n.is_finite()))
        .map(|un| Mot {
            x: un.x,
            fin: un.x + un.width.max(0.0),
            y: un.line_y(),
            hauteur: un.height.max(1.0),
            texte: un.text.trim(),
        })
        .collect();
    let mut sortie: Vec<String> = Vec::new();
    for bloc in colonnes::dans_l_ordre(en_lignes(mots)) {
        if !sortie.is_empty() {
            sortie.push(String::new());
        }
        sortie.extend(grille::aligner(&bloc));
    }
    for un in ecrits().filter(|un| de_travers(un)) {
        sortie.push(format!("[Rotated text: {}]", un.text.trim()));
    }
    sortie
}

/// Les mots réunis en lignes, de haut en bas.
fn en_lignes(mut mots: Vec<Mot>) -> Vec<Ligne> {
    mots.sort_by(|a, b| b.y.total_cmp(&a.y).then(a.x.total_cmp(&b.x)));
    let mut lignes: Vec<(f32, f32, Vec<Mot>)> = Vec::new();
    for mot in mots {
        if let Some((y, hauteur, dedans)) = lignes.last_mut() {
            // Un exposant est plus petit et décalé : il reste sur la ligne du mot qu'il suit.
            let (petite, grande) = (hauteur.min(mot.hauteur), hauteur.max(mot.hauteur));
            let ecart = if petite < grande * 0.8 {
                grande * 0.45
            } else {
                petite * 0.35
            };
            if (*y - mot.y).abs() <= ecart {
                if mot.hauteur > *hauteur {
                    (*y, *hauteur) = (mot.y, mot.hauteur);
                }
                dedans.push(mot);
                continue;
            }
        }
        lignes.push((mot.y, mot.hauteur, vec![mot]));
    }
    lignes
        .into_iter()
        .map(|(y, hauteur, mots)| Ligne {
            y,
            hauteur,
            morceaux: en_morceaux(mots),
        })
        .collect()
}

/// `Titre . . . . . . 12` : plus de trois points de suite n'en valent que trois.
fn sans_conduite(texte: &str) -> String {
    let mut sortie = String::with_capacity(texte.len());
    let mut reste = texte;
    while let Some(place) = reste.find('.') {
        let suite = reste[place..]
            .find(|c| !matches!(c, '.' | ' '))
            .map_or(reste.len(), |fin| place + fin);
        if reste[place..suite].matches('.').count() > 3 {
            sortie.push_str(reste[..place].trim_end());
            if suite < reste.len() {
                sortie.push_str(" ... ");
            }
        } else {
            sortie.push_str(&reste[..suite]);
        }
        reste = &reste[suite..];
    }
    sortie.push_str(reste);
    sortie
}

fn en_morceaux(mut mots: Vec<Mot>) -> Vec<Morceau> {
    // Les points qui mènent d'un titre à son numéro de page, dans un sommaire : la grille les remplace.
    let points = |mot: &Mot| {
        let seuls = mot.texte.chars().all(|c| matches!(c, '.' | ' '));
        if seuls { mot.texte.matches('.').count() } else { 0 }
    };
    if mots.iter().map(points).sum::<usize>() > 3 {
        mots.retain(|mot| points(mot) == 0);
    }
    mots.sort_by(|a, b| a.x.total_cmp(&b.x));
    let mut morceaux: Vec<Morceau> = Vec::new();
    // Le début du dernier mot : un gras dessiné deux fois, à peine décalé, ne se lit qu'une fois.
    let mut dernier = (f32::NEG_INFINITY, "");
    for mot in mots {
        if mot.texte == dernier.1 && (mot.x - dernier.0).abs() < mot.hauteur * 0.15 {
            continue;
        }
        dernier = (mot.x, mot.texte);
        match morceaux.last_mut() {
            Some(avant) if mot.x - avant.fin < mot.hauteur * VIDE_ENTRE_CELLULES => {
                if mot.x - avant.fin > mot.hauteur * VIDE_ENTRE_MOTS || mot.x < avant.fin - mot.hauteur {
                    avant.texte.push(' ');
                }
                avant.texte.push_str(&sans_conduite(mot.texte));
                avant.fin = avant.fin.max(mot.fin);
            }
            Some(_) | None => morceaux.push(Morceau {
                debut: mot.x,
                fin: mot.fin,
                texte: sans_conduite(mot.texte),
            }),
        }
    }
    morceaux
}

#[cfg(test)]
mod essais;
