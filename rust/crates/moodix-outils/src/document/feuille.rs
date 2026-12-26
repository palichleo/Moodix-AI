//! Une feuille de calcul en Markdown : une ligne par ligne du classeur, avec son numéro et les lettres des colonnes. Les
//! colonnes entièrement vides ne sont pas montrées. Une formule suit sa valeur, sauf quand elle répète celle d'à côté.

use std::collections::{BTreeSet, HashMap};

use regex::Regex;

use super::redaction::{MAX_TEXTE, en_cellule, morceaux};

/// La longueur visée d'une ligne : au-delà, elle continue sur la suivante, qui redit sa ligne et sa colonne.
const LIGNE: usize = 1600;
pub(super) const MAX_COLONNES: u32 = 16_384;

struct Cellule {
    ligne: u32,
    colonne: u32,
    /// La fin de son texte dans `Feuille::texte`.
    fin: usize,
}

pub(super) struct Feuille {
    nom: String,
    cachee: bool,
    texte: String,
    cellules: Vec<Cellule>,
    colonnes: BTreeSet<u32>,
    premiere: u32,
    derniere: u32,
    /// Ce que la feuille pouvait garder en s'ouvrant.
    accordee: usize,
    /// Ce qui peut encore être gardé ; épuisé, le reste de la feuille est compté sans être montré.
    place: usize,
    /// La dernière ligne montrée, quand la place a manqué.
    coupee: Option<u32>,
    /// La dernière formule de chaque colonne : sa ligne, et la formule dite depuis sa cellule.
    formules: HashMap<u32, (u32, String)>,
    formule_montree: bool,
    sans_valeur: bool,
    commentaires: Vec<(String, String)>,
    /// Les lignes écrites avant elle et après elle : ses en-têtes et ses pieds de page.
    pub(super) avant: Vec<String>,
    pub(super) apres: Vec<String>,
}

/// Les lettres d'une colonne (1 : A, 27 : AA).
pub(super) fn lettres(mut colonne: u32) -> String {
    let mut nom = String::new();
    while colonne > 0 {
        let rang = (colonne - 1) % 26;
        nom.insert(0, char::from(b'A' + rang as u8));
        colonne = (colonne - 1) / 26;
    }
    nom
}

/// La ligne et la colonne d'une adresse (`AB12`).
pub(super) fn adresse(texte: &str) -> Option<(u32, u32)> {
    let chiffres = texte.find(|c: char| c.is_ascii_digit())?;
    let ligne = texte[chiffres..].parse().ok()?;
    Some((ligne, numero(&texte[..chiffres])?))
}

fn numero(lettres: &str) -> Option<u32> {
    if lettres.is_empty() || lettres.len() > 3 || !lettres.bytes().all(|b| b.is_ascii_uppercase()) {
        return None;
    }
    let numero = lettres.bytes().fold(0, |n, b| n * 26 + u32::from(b - b'A') + 1);
    (numero <= MAX_COLONNES).then_some(numero)
}

/// Lit les formules : elle se fait une fois par classeur.
pub(super) struct Formules(Option<Regex>);

impl Formules {
    pub(super) fn new() -> Self {
        // Un nom entre guillemets n'est pas une adresse ; une fonction (`LOG10(`) non plus.
        Self(Regex::new(r#""[^"]*"|'[^']*'|(\$?)\b([A-Z]{1,3})(\$?)([0-9]{1,7})\b(\(?)"#).ok())
    }

    /// La formule dite depuis sa cellule : recopiée plus bas ou plus loin, elle se dit pareil.
    fn depuis(&self, formule: &str, ligne: u32, colonne: u32) -> String {
        let Some(adresses) = &self.0 else {
            return formule.to_owned();
        };
        adresses
            .replace_all(formule, |trouve: &regex::Captures<'_>| {
                let entier = trouve[0].to_owned();
                let (Some(lettres), Some(chiffres)) = (trouve.get(2), trouve.get(4)) else {
                    return entier;
                };
                let (Some(c), Ok(l)) = (numero(lettres.as_str()), chiffres.as_str().parse::<u32>()) else {
                    return entier;
                };
                if !trouve[5].is_empty() {
                    return entier;
                }
                let dite = |fixe: &str, la: u32, ici: u32| {
                    if fixe.is_empty() {
                        format!("[{}]", i64::from(la) - i64::from(ici))
                    } else {
                        la.to_string()
                    }
                };
                format!("R{}C{}", dite(&trouve[3], l, ligne), dite(&trouve[1], c, colonne))
            })
            .into_owned()
    }
}

impl Feuille {
    /// Une feuille vide, qui peut garder la moitié de `reste` : les suivantes ont toujours de quoi montrer leur début.
    pub(super) fn new(nom: String, cachee: bool, reste: usize) -> Self {
        Self {
            nom,
            cachee,
            texte: String::new(),
            cellules: Vec::new(),
            colonnes: BTreeSet::new(),
            premiere: 0,
            derniere: 0,
            accordee: reste / 2,
            place: reste / 2,
            coupee: None,
            formules: HashMap::new(),
            formule_montree: false,
            sans_valeur: false,
            commentaires: Vec::new(),
            avant: Vec::new(),
            apres: Vec::new(),
        }
    }

    /// La feuille n'a plus de place : ses cellules suivantes seront seulement comptées.
    pub(super) fn est_pleine(&self) -> bool {
        self.coupee.is_some()
    }

    /// La cellule `colonne` de la ligne `ligne`, dans l'ordre du fichier. `formule` : son texte, vide quand le
    /// classeur dit seulement qu'elle répète une autre formule. `valeur` : rien quand le classeur n'a pas gardé le
    /// résultat de la formule ; un résultat qui est un texte vide est une valeur.
    pub(super) fn poser(
        &mut self,
        formules: &Formules,
        ligne: u32,
        colonne: u32,
        valeur: Option<&str>,
        formule: Option<&str>,
    ) {
        let montree = formule.filter(|f| !f.is_empty()).filter(|formule| {
            let dite = formules.depuis(formule, ligne, colonne);
            let pareille = |colonne: u32, voulue: u32| {
                self.formules
                    .get(&colonne)
                    .is_some_and(|(l, connue)| *l == voulue && *connue == dite)
            };
            let repetee = pareille(colonne, ligne.wrapping_sub(1)) || pareille(colonne.wrapping_sub(1), ligne);
            self.formules.insert(colonne, (ligne, dite));
            !repetee || valeur.is_none()
        });
        if valeur.is_none_or(str::is_empty) && montree.is_none() {
            return;
        }
        if self.derniere == 0 {
            self.premiere = ligne;
        }
        self.derniere = self.derniere.max(ligne);
        self.colonnes.insert(colonne);
        if self.coupee.is_some() {
            return;
        }
        let avant = self.texte.len();
        self.texte.push_str(&en_cellule(valeur.unwrap_or_default()));
        if let Some(formule) = montree {
            self.formule_montree = true;
            self.sans_valeur |= valeur.is_none();
            self.texte.push_str(match valeur {
                None => "",
                Some("") => "\"\" ",
                Some(_) => " ",
            });
            self.texte.push_str(&format!("[={}]", en_cellule(formule)));
        }
        // Une cellule coûte aussi son bord, et plus encore dans la mémoire.
        match self.place.checked_sub(self.texte.len() - avant + 8) {
            Some(place) => {
                self.place = place;
                self.cellules.push(Cellule {
                    ligne,
                    colonne,
                    fin: self.texte.len(),
                });
            }
            None => {
                self.texte.truncate(avant);
                self.coupee = Some(self.cellules.last().map_or(0, |cellule| cellule.ligne));
            }
        }
    }

    /// Un commentaire de la cellule `ou`. Quand la place manque, il n'est pas gardé, et la feuille se dit coupée.
    pub(super) fn commenter(&mut self, ou: String, texte: String) {
        if self.coupee.is_some() {
            return;
        }
        match self.place.checked_sub(ou.len() + texte.len() + 32) {
            Some(place) => {
                self.place = place;
                self.commentaires.push((ou, texte));
            }
            None => self.coupee = Some(self.derniere),
        }
    }

    /// Sa ligne dans le sommaire du classeur.
    fn sommaire(&self, debut: usize) -> String {
        let cachee = if self.cachee { " (hidden)" } else { "" };
        let nom = en_cellule(&self.nom);
        let (Some(de), Some(a)) = (self.colonnes.first(), self.colonnes.last()) else {
            return format!("- \"{nom}\"{cachee}: empty");
        };
        format!(
            "- \"{nom}\"{cachee}: rows {}-{}, columns {}-{}, shown from line {debut}",
            self.premiere,
            self.derniere,
            lettres(*de),
            lettres(*a)
        )
    }

    /// Son tableau, écrit à la suite de `sortie`.
    fn ecrire(&self, sortie: &mut String) {
        let mut coupee = self.coupee;
        ecrire_les_lignes(sortie, &self.avant);
        sortie.push_str(&format!("## Sheet \"{}\"\n", en_cellule(&self.nom)));
        if self.colonnes.is_empty() {
            sortie.push_str("(empty)\n");
        } else {
            let colonnes: Vec<u32> = self.colonnes.iter().copied().collect();
            self.ligne(sortie, "", &colonnes, |colonne| lettres(colonne).into());
            sortie.push_str(&format!("|{}\n", "---|".repeat((colonnes.len() + 1).min(200))));
            let mut debut = 0;
            let mut rang = 0;
            while let Some(premiere) = self.cellules.get(rang) {
                let mut valeurs: HashMap<u32, &str> = HashMap::new();
                while let Some(cellule) = self.cellules.get(rang).filter(|c| c.ligne == premiere.ligne) {
                    valeurs.insert(cellule.colonne, &self.texte[debut..cellule.fin]);
                    debut = cellule.fin;
                    rang += 1;
                }
                self.ligne(sortie, &premiere.ligne.to_string(), &colonnes, |colonne| {
                    valeurs.get(&colonne).copied().unwrap_or_default().into()
                });
                // Des cellules éparses font surtout des bords : le texte rendu est borné aussi.
                if sortie.len() > 2 * MAX_TEXTE {
                    coupee = coupee.or(Some(premiere.ligne));
                    break;
                }
            }
        }
        if let Some(ligne) = coupee {
            sortie.push_str(&format!(
                "[This sheet is too large to show in full: it stops at row {ligne} of {}.]\n",
                self.derniere
            ));
        }
        for (ou, texte) in &self.commentaires {
            for (rang, morceau) in morceaux(&en_cellule(texte), LIGNE).into_iter().enumerate() {
                let suite = if rang == 0 { "" } else { ", continued" };
                sortie.push_str(&format!("[comment on {ou}{suite}] {}\n", morceau.trim_end()));
            }
        }
        ecrire_les_lignes(sortie, &self.apres);
    }

    /// Une ligne du tableau, sur plusieurs lignes quand elle est trop longue pour `read`.
    fn ligne<'a>(
        &self,
        sortie: &mut String,
        numero: &str,
        colonnes: &[u32],
        valeur: impl Fn(u32) -> std::borrow::Cow<'a, str>,
    ) {
        let mut ligne = format!("| {numero} |");
        for colonne in colonnes {
            let valeur = valeur(*colonne);
            for (rang, morceau) in morceaux(&valeur, LIGNE).into_iter().enumerate() {
                if rang > 0 || ligne.len() + morceau.len() > LIGNE {
                    sortie.push_str(&ligne);
                    sortie.push('\n');
                    let suite = if rang > 0 { ", continued" } else { "" };
                    ligne = format!("| {numero} (from column {}{suite}) |", lettres(*colonne));
                }
                ligne.push_str(&format!(" {} |", morceau.trim_end()));
            }
        }
        sortie.push_str(&ligne);
        sortie.push('\n');
    }

    /// Ce que cette feuille a pris de la place commune.
    pub(super) fn prise(&self) -> usize {
        self.accordee - self.place
    }
}

/// Des lignes de texte, les trop longues coupées comme ailleurs.
fn ecrire_les_lignes(sortie: &mut String, lignes: &[String]) {
    for morceau in lignes.iter().flat_map(|ligne| morceaux(ligne, LIGNE)) {
        sortie.push_str(morceau.trim_end());
        sortie.push('\n');
    }
}

/// Le classeur : ses feuilles et leur taille d'abord, puis chacune à la suite.
pub(super) fn classeur(feuilles: &[Feuille], autres: &[String]) -> String {
    let mut avis = Vec::new();
    if feuilles.iter().any(|feuille| feuille.formule_montree) {
        avis.push(
            "[A formula is shown as [=...] after its value. A cell that repeats the formula above it or to its left shows only its value.]",
        );
    }
    if feuilles.iter().any(|feuille| feuille.sans_valeur) {
        avis.push("[Some formulas have no saved result: only the formula is shown.]");
    }
    let s = if feuilles.len() == 1 { "" } else { "s" };
    let entete = 1 + feuilles.len() + autres.len() + avis.len() + 1;
    let mut corps = String::new();
    let mut lignes = 0;
    let mut compte = 0;
    let mut sortie = format!("Workbook with {} sheet{s}:\n", feuilles.len());
    for feuille in feuilles {
        lignes += corps[compte..].matches('\n').count();
        compte = corps.len();
        sortie.push_str(&feuille.sommaire(entete + lignes + 1));
        sortie.push('\n');
        feuille.ecrire(&mut corps);
        corps.push('\n');
    }
    for autre in autres {
        sortie.push_str(&format!("- \"{}\": a chart, not shown\n", en_cellule(autre)));
    }
    for avis in avis {
        sortie.push_str(avis);
        sortie.push('\n');
    }
    format!("{sortie}\n{}", corps.trim_end())
}
