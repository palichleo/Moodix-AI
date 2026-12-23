//! Le relevé d'une maquette : ce qui n'y va pas, mesuré par le script qui l'accompagne dans son cadre, puis dit au modèle en
//! peu de lignes, le plus grave d'abord, avec la ligne de son fichier.
//!
//! Il vient d'une page où tourne le script de la maquette : rien n'y est cru. Un genre inconnu est laissé de côté, un texte
//! est tenu sur une ligne et coupé, un nombre est borné.

use serde_json::Value;

use super::Ecran;

/// Les défauts lus d'un relevé, et ceux dits au modèle, au plus.
const DEFAUTS_MAX: usize = 60;
const DITS: usize = 8;
/// Un texte pris dans la maquette, au plus (en caractères).
const TEXTE_MAX: usize = 160;

/// Ce qui ne va pas, du plus grave au moins grave.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Genre {
    /// Une erreur de son script : `valeur`.
    Script,
    /// Un chargement bloqué, ou qui n'a rien donné : `valeur`, son adresse.
    Bloque,
    /// Plus haute que l'écran de `px`, sans pouvoir défiler.
    Fixe,
    /// Plus large que l'écran de `px`.
    Deborde,
    /// Un texte plus grand que sa boîte de `px`.
    Sort,
    /// Un texte coupé de `px`.
    Coupe,
    /// Un texte trop peu contrasté : `valeur`, son contraste et ses couleurs.
    Contraste,
    /// Un texte de `px`, trop petit.
    Petit,
}

impl Genre {
    fn depuis(nom: &str) -> Option<Genre> {
        Some(match nom {
            "script" => Genre::Script,
            "bloque" => Genre::Bloque,
            "fixe" => Genre::Fixe,
            "deborde" => Genre::Deborde,
            "sort" => Genre::Sort,
            "coupe" => Genre::Coupe,
            "contraste" => Genre::Contraste,
            "petit" => Genre::Petit,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Defaut {
    pub genre: Genre,
    /// Sa ligne dans le fichier ; rien quand un script a fait l'élément, ou qu'elle n'est pas connue.
    pub ligne: Option<u32>,
    /// L'élément (`button.cta`), et le début de son texte.
    pub quoi: String,
    pub texte: String,
    pub valeur: String,
    pub px: u32,
    /// Combien d'éléments pareils l'ont.
    pub fois: u32,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Releve {
    /// La hauteur de la page entière.
    pub hauteur: u32,
    pub defauts: Vec<Defaut>,
}

/// Un texte de la maquette tenu sur une ligne, sans caractère de contrôle ni guillemet, coupé à sa place.
fn propre(valeur: Option<&Value>) -> String {
    let texte = valeur.and_then(Value::as_str).unwrap_or_default();
    let visible: String = texte
        .chars()
        .take(TEXTE_MAX * 4)
        .map(|c| match c {
            '"' => '\'',
            c if c.is_control() => ' ',
            c => c,
        })
        .collect();
    let mot = visible.split_whitespace().collect::<Vec<_>>().join(" ");
    if mot.chars().count() > TEXTE_MAX {
        let coupe: String = mot.chars().take(TEXTE_MAX).collect();
        format!("{coupe}…")
    } else {
        mot
    }
}

fn nombre(valeur: Option<&Value>, max: u32) -> u32 {
    valeur
        .and_then(Value::as_u64)
        .map_or(0, |n| u32::try_from(n).unwrap_or(max).min(max))
}

impl Defaut {
    fn lire(valeur: &Value) -> Option<Defaut> {
        Some(Defaut {
            genre: Genre::depuis(valeur.get("genre")?.as_str()?)?,
            ligne: Some(nombre(valeur.get("ligne"), 1_000_000)).filter(|ligne| *ligne > 0),
            quoi: propre(valeur.get("quoi")),
            texte: propre(valeur.get("texte")),
            valeur: propre(valeur.get("valeur")),
            px: nombre(valeur.get("px"), 1_000_000),
            fois: nombre(valeur.get("fois"), 10_000).max(1),
        })
    }

    /// Une ligne : où, sur quoi, ce qui ne va pas.
    fn dit(&self) -> String {
        let mut dit = String::from("- ");
        if let Some(ligne) = self.ligne {
            dit.push_str(&format!("line {ligne}: "));
        }
        if !self.quoi.is_empty() {
            dit.push_str(&format!("<{}> ", self.quoi));
        }
        if !self.texte.is_empty() {
            dit.push_str(&format!("\"{}\" ", self.texte));
        }
        let (px, valeur) = (self.px, &self.valeur);
        dit.push_str(&match self.genre {
            Genre::Script => format!("script error: {valeur}"),
            Genre::Bloque => format!("not loaded: {valeur} (no network and no other file here: put it inline)"),
            Genre::Fixe => format!("the page is {px} px taller than the screen and cannot scroll"),
            Genre::Deborde => format!("goes {px} px past the right edge of the screen"),
            Genre::Sort => format!("text goes {px} px out of its box"),
            Genre::Coupe => format!("text cut off by {px} px"),
            Genre::Contraste => format!("low contrast: {valeur}"),
            Genre::Petit => format!("text too small: {px} px"),
        });
        if self.fois > 1 {
            dit.push_str(&format!(" (+{} alike)", self.fois - 1));
        }
        dit
    }
}

impl Releve {
    /// Le relevé que la page a envoyé, trié ; ce qui n'a pas sa forme est laissé de côté.
    pub fn lire(valeur: &Value) -> Releve {
        let mut defauts: Vec<Defaut> = valeur
            .get("defauts")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .take(DEFAUTS_MAX)
            .filter_map(Defaut::lire)
            .collect();
        // Le plus grave d'abord, puis ce qui se répète, puis l'ordre du fichier.
        defauts.sort_by_key(|defaut| (defaut.genre, std::cmp::Reverse(defaut.fois), defaut.ligne));
        Releve {
            hauteur: nombre(valeur.get("hauteur"), 1_000_000),
            defauts,
        }
    }

    /// Ce que le modèle en lit.
    pub fn dit(&self, ecran: Ecran) -> String {
        let hauteur = if self.hauteur > ecran.hauteur {
            format!(" The whole page is {} px high.", self.hauteur)
        } else {
            String::new()
        };
        if self.defauts.is_empty() {
            return format!("No layout problem found.{hauteur}");
        }
        let nombre = self.defauts.len();
        let mut lignes = vec![format!(
            "{nombre} problem{} found:{hauteur}",
            if nombre > 1 { "s" } else { "" }
        )];
        lignes.extend(self.defauts.iter().take(DITS).map(Defaut::dit));
        if nombre > DITS {
            lignes.push(format!("- and {} smaller ones", nombre - DITS));
        }
        lignes.join("\n")
    }
}
