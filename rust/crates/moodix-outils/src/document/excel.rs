//! Un classeur Excel (`.xlsx`, `.xlsm`) : ses feuilles dans leur ordre, les valeurs telles qu'Excel les a gardées. Rien
//! n'est recalculé, et les macros ne sont pas ouvertes.

mod nombres;

use super::Refus;
use super::archive::Archive;
use super::feuille::{Feuille, Formules, MAX_COLONNES, adresse, classeur};
use super::redaction::MAX_TEXTE;
use super::xml::{Evenement, Lecteur, mesurer, vrai};
use nombres::Format;
pub(super) use nombres::arrondi;

/// Les textes que les cellules se partagent, bout à bout, et la fin de chacun.
#[derive(Default)]
struct Communs {
    texte: String,
    fins: Vec<usize>,
}

impl Communs {
    fn lire(archive: &mut Archive, partie: &str) -> Result<Self, Refus> {
        let mut communs = Self::default();
        let Some(mut lecteur) = archive.xml(partie)? else {
            return Ok(communs);
        };
        loop {
            match lecteur.suivant()? {
                Evenement::Debut(balise) if balise.nom() == "si" => {
                    let texte = texte_riche(&mut lecteur)?;
                    lecteur.garder(8 + texte.len())?;
                    communs.texte.push_str(&texte);
                    communs.fins.push(communs.texte.len());
                }
                Evenement::Bout => return Ok(communs),
                Evenement::Debut(_) | Evenement::Fin(_) | Evenement::Texte(_) | Evenement::Autre => {}
            }
        }
    }

    fn texte(&self, rang: usize) -> Option<&str> {
        let debut = match rang.checked_sub(1) {
            Some(avant) => *self.fins.get(avant)?,
            None => 0,
        };
        self.texte.get(debut..*self.fins.get(rang)?)
    }
}

/// Le texte d'une balise faite de morceaux mis en forme (`<t>`), sans la prononciation que le japonais y ajoute.
fn texte_riche(lecteur: &mut Lecteur<'_>) -> Result<String, Refus> {
    let fond = lecteur.profondeur();
    let mut texte = String::new();
    loop {
        match lecteur.suivant()? {
            Evenement::Debut(balise) => match balise.nom() {
                "t" => {
                    texte.push_str(&lecteur.texte()?);
                    mesurer(&texte)?;
                }
                "rPh" => lecteur.passer()?,
                _ => {}
            },
            Evenement::Fin(fin) if fin.reste < fond => return Ok(texte),
            Evenement::Bout => return Ok(texte),
            Evenement::Fin(_) | Evenement::Texte(_) | Evenement::Autre => {}
        }
    }
}

/// Le format de nombre de chaque style de cellule.
fn formats(archive: &mut Archive, partie: &str) -> Result<Vec<Format>, Refus> {
    let mut codes: std::collections::HashMap<u32, String> = std::collections::HashMap::new();
    let mut formats = Vec::new();
    let Some(mut lecteur) = archive.xml(partie)? else {
        return Ok(formats);
    };
    let mut dans_les_cellules = false;
    loop {
        match lecteur.suivant()? {
            Evenement::Debut(balise) => match balise.nom() {
                "numFmt" => {
                    if let (Some(id), Some(code)) = (balise.nombre("numFmtId"), balise.attribut("formatCode")) {
                        lecteur.garder(64 + code.len())?;
                        codes.insert(id, code);
                    }
                }
                "cellXfs" => dans_les_cellules = true,
                "xf" if dans_les_cellules => {
                    let id: u32 = balise.nombre("numFmtId").unwrap_or_default();
                    formats.push(match codes.get(&id) {
                        Some(code) => Format::du_code(code),
                        None => Format::connu(id),
                    });
                    lecteur.garder(32)?;
                }
                _ => {}
            },
            Evenement::Fin(fin) if fin.nom() == "cellXfs" => dans_les_cellules = false,
            Evenement::Bout => return Ok(formats),
            Evenement::Fin(_) | Evenement::Texte(_) | Evenement::Autre => {}
        }
    }
}

/// Ce qu'il faut pour lire les cellules de toutes les feuilles.
struct Classeur {
    communs: Communs,
    formats: Vec<Format>,
    depuis_1904: bool,
    formules: Formules,
}

impl Classeur {
    /// Une valeur telle qu'elle est écrite dans le fichier, devenue celle qu'Excel montre.
    fn montrer(&self, genre: &str, style: usize, brute: String) -> String {
        match genre {
            "s" => brute
                .trim()
                .parse()
                .ok()
                .and_then(|rang| self.communs.texte(rang))
                .unwrap_or_default()
                .to_owned(),
            "b" => if vrai(brute.trim()) { "TRUE" } else { "FALSE" }.to_owned(),
            "str" | "inlineStr" | "e" | "d" => brute,
            _ => {
                let general = Format::General;
                let format = self.formats.get(style).unwrap_or(&general);
                format.montrer(brute.trim(), self.depuis_1904)
            }
        }
    }

    fn lire_feuille(&self, lecteur: &mut Lecteur<'_>, feuille: &mut Feuille) -> Result<(), Refus> {
        let (mut ligne, mut colonne) = (0u32, 0u32);
        let (mut genre, mut style) = (String::new(), 0usize);
        let mut valeur: Option<String> = None;
        let mut formule: Option<String> = None;
        loop {
            match lecteur.suivant()? {
                Evenement::Debut(balise) => match balise.nom() {
                    "row" => {
                        ligne = balise.nombre("r").unwrap_or(ligne.saturating_add(1));
                        colonne = 0;
                    }
                    "c" => {
                        let ici = balise.attribut("r").and_then(|r| adresse(&r));
                        (ligne, colonne) = ici.unwrap_or((ligne, colonne.saturating_add(1)));
                        genre = balise.attribut("t").unwrap_or_default();
                        style = balise.nombre("s").unwrap_or_default();
                        valeur = None;
                        formule = None;
                    }
                    // Une place vide n'est un résultat que si la cellule dit qu'il est un texte.
                    "v" => valeur = Some(lecteur.texte()?).filter(|brute| !brute.is_empty() || genre == "str"),
                    "is" => valeur = Some(texte_riche(lecteur)?),
                    "f" => formule = Some(lecteur.texte()?),
                    _ => {}
                },
                Evenement::Fin(fin) if fin.nom() == "c" => {
                    if colonne <= MAX_COLONNES {
                        let montree = valeur.take().map(|brute| self.montrer(&genre, style, brute));
                        feuille.poser(&self.formules, ligne, colonne, montree.as_deref(), formule.as_deref());
                    }
                }
                Evenement::Fin(fin) if fin.nom() == "sheetData" => return Ok(()),
                Evenement::Bout => return Ok(()),
                Evenement::Fin(_) | Evenement::Texte(_) | Evenement::Autre => {}
            }
        }
    }
}

/// Les commentaires d'une feuille, chacun avec sa cellule.
fn commentaires(archive: &mut Archive, partie: &str, feuille: &mut Feuille) -> Result<(), Refus> {
    let Some(mut lecteur) = archive.xml(partie)? else {
        return Ok(());
    };
    loop {
        match lecteur.suivant()? {
            Evenement::Debut(balise) if balise.nom() == "comment" => {
                let ou = balise.attribut("ref").unwrap_or_default();
                feuille.commenter(ou, texte_riche(&mut lecteur)?.trim().to_owned());
            }
            Evenement::Bout => return Ok(()),
            Evenement::Debut(_) | Evenement::Fin(_) | Evenement::Texte(_) | Evenement::Autre => {}
        }
    }
}

/// Un onglet du classeur : son nom, s'il est caché, et la relation qui mène à son contenu.
struct Onglet {
    nom: String,
    cache: bool,
    relation: String,
}

/// Les onglets dans leur ordre, et si le classeur compte ses jours depuis 1904.
fn onglets(archive: &mut Archive, principale: &str) -> Result<(Vec<Onglet>, bool), Refus> {
    let (mut onglets, mut depuis_1904) = (Vec::new(), false);
    let mut lecteur = archive.xml_exige(principale)?;
    loop {
        match lecteur.suivant()? {
            Evenement::Debut(balise) => match balise.nom() {
                "workbookPr" => depuis_1904 = balise.attribut("date1904").is_some_and(|valeur| vrai(&valeur)),
                "sheet" => {
                    let onglet = Onglet {
                        nom: balise.attribut("name").unwrap_or_default(),
                        cache: balise.attribut("state").is_some_and(|etat| etat != "visible"),
                        relation: balise.relation().unwrap_or_default(),
                    };
                    lecteur.garder(size_of::<Feuille>() + 2 * onglet.nom.len() + onglet.relation.len())?;
                    onglets.push(onglet);
                }
                _ => {}
            },
            Evenement::Bout => return Ok((onglets, depuis_1904)),
            Evenement::Fin(_) | Evenement::Texte(_) | Evenement::Autre => {}
        }
    }
}

pub(super) fn lire(archive: &mut Archive) -> Result<String, Refus> {
    let principale = archive
        .principale()?
        .ok_or_else(|| Refus::Abime("its workbook is missing".into()))?;
    let relations = archive.parties(&principale)?;
    let nommee = |nature: &str| {
        relations
            .values()
            .find(|relation| relation.nature == nature && !relation.dehors)
            .map(|relation| relation.cible.clone())
            .unwrap_or_default()
    };
    let (onglets, depuis_1904) = onglets(archive, &principale)?;
    let outils = Classeur {
        communs: Communs::lire(archive, &nommee("sharedStrings"))?,
        formats: formats(archive, &nommee("styles"))?,
        depuis_1904,
        formules: Formules::new(),
    };
    let mut feuilles: Vec<Feuille> = Vec::new();
    let mut autres = Vec::new();
    let mut reste = MAX_TEXTE;
    for Onglet { nom, cache, relation } in onglets {
        let Some(relation) = relations.get(&relation).filter(|relation| !relation.dehors) else {
            return Err(Refus::Abime(format!("the content of sheet \"{nom}\" is missing")));
        };
        if relation.nature != "worksheet" {
            autres.push(nom);
            continue;
        }
        let mut feuille = Feuille::new(nom, cache, reste);
        outils.lire_feuille(&mut archive.xml_exige(&relation.cible)?, &mut feuille)?;
        for liee in archive.relations(&relation.cible)? {
            if liee.nature == "comments" && !liee.dehors && !feuille.est_pleine() {
                commentaires(archive, &liee.cible, &mut feuille)?;
            }
        }
        reste -= feuille.prise();
        feuilles.push(feuille);
    }
    Ok(classeur(&feuilles, &autres))
}
