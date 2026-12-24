//! Des lignes écrites en gardant leurs colonnes : chaque bord de cellule reçoit une colonne de texte, la même sur toutes les
//! lignes, la plus à gauche qui laisse la place à tout ce qui la précède.

use super::{Ligne, Morceau};

/// Deux bords plus proches (en points) sont le même.
const MEME_BORD: f32 = 2.0;
const ENTRE_CELLULES: usize = 2;
/// Une phrase finit souvent au même bord que les autres (un texte justifié) : elle reste rangée à gauche.
const CELLULE_COURTE: usize = 30;
/// Une grille plus large n'aide plus personne : un plan, une carte, des étiquettes partout.
const LARGEUR_MAX: usize = 400;

/// Les bords d'une page, de gauche à droite, réunis quand ils se touchent.
struct Bords(Vec<f32>);

impl Bords {
    fn new(mut tous: Vec<f32>) -> Self {
        tous.sort_by(f32::total_cmp);
        let mut gardes: Vec<f32> = Vec::new();
        for bord in tous {
            if gardes.last().is_none_or(|dernier| bord - dernier > MEME_BORD) {
                gardes.push(bord);
            }
        }
        Self(gardes)
    }

    fn rang(&self, x: f32) -> usize {
        self.0.partition_point(|bord| *bord <= x).saturating_sub(1)
    }
}

fn longueur(morceau: &Morceau) -> usize {
    morceau.texte.chars().count()
}

fn est_un_nombre(texte: &str) -> bool {
    let chiffres = texte.chars().filter(char::is_ascii_digit).count();
    chiffres > 0 && texte.chars().filter(|c| c.is_alphabetic()).count() <= chiffres
}

/// Les lignes du bloc, une ligne vide à chaque grand saut vers le bas.
pub(super) fn aligner(bloc: &[Ligne]) -> Vec<String> {
    let morceaux = || bloc.iter().flat_map(|ligne| &ligne.morceaux);
    let bords = Bords::new(morceaux().flat_map(|un| [un.debut, un.fin]).collect());
    let places = placer(bloc, &bords);
    // Combien de cellules partagent chaque bord : à droite, une colonne de nombres ; à gauche, les autres.
    let mut a_gauche = vec![0usize; bords.0.len()];
    let mut a_droite = vec![0usize; bords.0.len()];
    for un in morceaux() {
        a_gauche[bords.rang(un.debut)] += 1;
        a_droite[bords.rang(un.fin)] += 1;
    }
    let trop_large = places.last().is_some_and(|derniere| *derniere > LARGEUR_MAX);
    let saut = saut_ordinaire(bloc);
    let mut sortie = Vec::new();
    let mut avant: Option<f32> = None;
    for ligne in bloc {
        if avant.is_some_and(|y| y - ligne.y > saut * 1.5) {
            sortie.push(String::new());
        }
        avant = Some(ligne.y);
        let mut texte = String::new();
        let mut large = 0;
        for un in &ligne.morceaux {
            let (gauche, droite) = (bords.rang(un.debut), bords.rang(un.fin));
            let (ici, la) = (a_gauche[gauche], a_droite[droite]);
            let nombre = est_un_nombre(&un.texte);
            let voulue =
                if (la > ici && (nombre || (large > 0 && longueur(un) <= CELLULE_COURTE))) || (la == ici && nombre) {
                    places[droite].saturating_sub(longueur(un))
                } else {
                    places[gauche]
                };
            let mini = if large == 0 { 0 } else { large + ENTRE_CELLULES };
            let place = if trop_large { mini } else { voulue.max(mini) };
            texte.extend(std::iter::repeat_n(' ', place - large));
            texte.push_str(&un.texte);
            large = place + longueur(un);
        }
        sortie.push(texte);
    }
    sortie
}

/// La colonne de texte de chaque bord.
fn placer(bloc: &[Ligne], bords: &Bords) -> Vec<usize> {
    // Pour chaque bord, les bords qu'il doit suivre, et de combien.
    let mut suites: Vec<Vec<(usize, usize)>> = vec![Vec::new(); bords.0.len()];
    // Une phrase seule sur sa ligne n'écarte pas les colonnes d'un tableau.
    for ligne in bloc.iter().filter(|ligne| ligne.morceaux.len() > 1) {
        let mut avant: Option<usize> = None;
        for un in &ligne.morceaux {
            let (gauche, droite) = (bords.rang(un.debut), bords.rang(un.fin));
            if let Some(avant) = avant.filter(|avant| *avant < gauche) {
                suites[gauche].push((avant, ENTRE_CELLULES));
            }
            if gauche < droite {
                suites[droite].push((gauche, longueur(un)));
            }
            avant = Some(droite);
        }
    }
    let mut places: Vec<usize> = Vec::with_capacity(bords.0.len());
    for suite in &suites {
        let mini = places.last().copied().unwrap_or(0);
        let place = suite.iter().map(|(bord, ecart)| places[*bord] + ecart).max();
        places.push(place.unwrap_or(0).max(mini));
    }
    places
}

/// L'écart le plus courant entre deux lignes qui se suivent.
fn saut_ordinaire(bloc: &[Ligne]) -> f32 {
    let mut sauts: Vec<f32> = bloc
        .windows(2)
        .map(|deux| (deux[0].y - deux[1].y).max(deux[1].hauteur))
        .collect();
    sauts.sort_by(f32::total_cmp);
    sauts.get(sauts.len() / 2).copied().unwrap_or(f32::INFINITY)
}
