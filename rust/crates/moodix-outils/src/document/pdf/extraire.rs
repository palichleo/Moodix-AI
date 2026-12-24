//! Le texte d'un PDF, tiré par `pdf-inspector` : dans le programme à part (`super`), jamais dans le serveur.

use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;
use std::mem::discriminant;
use std::path::Path;

use pdf_inspector::types::ItemType;
use pdf_inspector::{PdfError, PdfOptions, PdfProcessResult, PositionOptions, TextItem};

use super::super::Refus;
use super::super::redaction::MAX_TEXTE;
use super::disposition;

/// Au-delà, une page seule qui ne se lit pas fait refuser le document : chercher laquelle le relit à chaque fois.
const PAGES_A_CHERCHER: u32 = 400;
/// Un document plus long dit où commencent ses pages.
const PAGES_SANS_SOMMAIRE: usize = 20;
const REPERES: usize = 25;
/// Le mode de dessin d'un texte posé sans se voir (« 3 Tr »).
const SANS_SE_VOIR: u8 = 3;

/// Le texte entier du document, ou pourquoi il ne se lit pas.
pub(super) fn texte(chemin: &Path) -> Result<String, Refus> {
    let octets = std::fs::read(chemin).map_err(|erreur| Refus::Abime(erreur.to_string()))?;
    let dit = pdf_inspector::process_pdf_mem_with_options(&octets, PdfOptions::detect_only()).map_err(refus)?;
    if dit.page_count == 0 {
        return Err(Refus::Abime("it has no page".into()));
    }
    let mut pages: HashMap<u32, Vec<TextItem>> = HashMap::new();
    let mut illisibles = HashSet::new();
    for un in mots(&octets, 1, dit.page_count, &mut illisibles)? {
        pages.entry(un.page).or_default().push(un);
    }
    let lues: Vec<Page> = (1..=dit.page_count)
        .map(|numero| {
            if illisibles.contains(&numero) {
                return Page::Illisible;
            }
            let elements = pages.remove(&numero).unwrap_or_default();
            let lignes = disposition::rendre(&elements);
            let image = elements.iter().any(|un| matches!(un.item_type, ItemType::Image));
            if !lignes.is_empty() {
                let mut ecrits = elements.iter().filter(|un| matches!(un.item_type, ItemType::Text));
                Page::Ecrite {
                    lignes,
                    cachee: image && ecrits.all(|un| un.render_mode == Some(SANS_SE_VOIR)),
                }
            } else if image {
                Page::Image
            } else {
                Page::Vide
            }
        })
        .collect();
    Ok(rediger(&dit, lues))
}

enum Page {
    Ecrite {
        lignes: Vec<String>,
        /// Le texte qu'un autre programme a reconnu, posé sans se voir sur l'image de la page.
        cachee: bool,
    },
    Image,
    Vide,
    Illisible,
}

fn refus(erreur: PdfError) -> Refus {
    match erreur {
        PdfError::Encrypted => Refus::Illisible(
            "it is protected by a password. Ask the user for a copy without a password: open it, then print or export it to a new PDF.".into(),
        ),
        PdfError::Io(erreur) => Refus::Abime(erreur.to_string()),
        PdfError::Parse(_) | PdfError::InvalidStructure | PdfError::NotAPdf(_) => Refus::Abime(
            "its structure cannot be read; it may be incomplete. Ask the user for another copy".into(),
        ),
    }
}

/// Les mots des pages `debut` à `fin`. Une page abîmée ne fait pas perdre les autres : elle est cherchée, moitié par moitié.
fn mots(octets: &[u8], debut: u32, fin: u32, illisibles: &mut HashSet<u32>) -> Result<Vec<TextItem>, Refus> {
    let voulues: HashSet<u32> = (debut..=fin).collect();
    match pdf_inspector::extract_text_with_positions_mem_with_options(octets, Some(&voulues), PositionOptions::new()) {
        Ok(mots) => Ok(mots),
        Err(PdfError::Parse(_)) if debut == fin => {
            illisibles.insert(debut);
            Ok(Vec::new())
        }
        Err(PdfError::Parse(_)) if fin - debut < PAGES_A_CHERCHER => {
            let milieu = debut + (fin - debut) / 2;
            let mut mots_trouves = mots(octets, debut, milieu, illisibles)?;
            mots_trouves.extend(mots(octets, milieu + 1, fin, illisibles)?);
            Ok(mots_trouves)
        }
        Err(erreur) => Err(refus(erreur)),
    }
}

/// Un texte dont la police ne dit pas ses caractères sort en signes au hasard : la page le dit au lieu de le faire croire.
fn semble_brouille(lignes: &[String]) -> bool {
    let (mut signes, mut perdus, mut lettres, mut latines, mut voyelles) = (0usize, 0usize, 0usize, 0usize, 0usize);
    for c in lignes
        .iter()
        .flat_map(|ligne| ligne.chars())
        .filter(|c| !matches!(c, '.' | '_' | '-' | '|') && !c.is_whitespace())
    {
        signes += 1;
        perdus += usize::from(matches!(c, '\u{FFFD}' | '\u{80}'..='\u{9F}' | '\u{E000}'..='\u{F8FF}'));
        lettres += usize::from(c.is_alphanumeric());
        latines += usize::from(c.is_ascii_alphabetic());
        voyelles += usize::from(matches!(c.to_ascii_lowercase(), 'a' | 'e' | 'i' | 'o' | 'u' | 'y'));
    }
    perdus * 20 > signes || (signes >= 40 && lettres * 2 < signes) || (latines >= 100 && voyelles * 5 < latines)
}

/// Le document rédigé : ce qu'il dit de lui, puis ses pages.
fn rediger(dit: &PdfProcessResult, pages: Vec<Page>) -> String {
    let total = pages.len();
    let ecrites = pages.iter().filter(|page| matches!(page, Page::Ecrite { .. })).count();
    let mut tete = vec![format!("PDF, {total} {}", if total == 1 { "page" } else { "pages" })];
    for (nom, valeur) in [
        ("Title", &dit.title),
        ("Author", &dit.author),
        ("Subject", &dit.subject),
        ("Keywords", &dit.keywords),
        ("Created", &dit.creation_date.as_deref().and_then(jour)),
    ] {
        if let Some(valeur) = valeur.as_deref().map(sur_une_ligne).filter(|valeur| !valeur.is_empty()) {
            tete.push(format!("{nom}: {valeur}"));
        }
    }
    if ecrites == 0 {
        tete.push(if pages.iter().any(|page| matches!(page, Page::Image)) {
            "This PDF is only pictures of pages (a scan): there is no text in it to read. Do not guess what it says. Tell the user, and ask for a version with text, or for the passages that matter.".into()
        } else {
            "This PDF has no text.".into()
        });
    }
    let mut corps: Vec<String> = Vec::new();
    let mut debuts: Vec<(usize, usize)> = Vec::new();
    let mut octets = 0;
    let mut rang = 0;
    let mut pages = pages.into_iter().peekable();
    while let Some(page) = pages.next() {
        rang += 1;
        corps.push(String::new());
        debuts.push((rang, corps.len()));
        // Des pages sans texte qui se suivent se disent en une fois.
        let premiere = rang;
        if !matches!(page, Page::Ecrite { .. }) {
            while pages
                .next_if(|suivante| discriminant(suivante) == discriminant(&page))
                .is_some()
            {
                rang += 1;
            }
        }
        let nommees = if premiere == rang {
            format!("Page {rang}")
        } else {
            format!("Pages {premiere} to {rang}")
        };
        match page {
            Page::Image => corps.push(format!("[{nommees}: image only, no text]")),
            Page::Vide => corps.push(format!("[{nommees}: no text]")),
            Page::Illisible => corps.push(format!("[{nommees}: damaged, not readable]")),
            Page::Ecrite { lignes, cachee } => {
                corps.push(format!("--- Page {rang} of {total} ---"));
                if cachee {
                    corps.push(
                        "[Scanned page: this text was recognized by another program and may contain errors]".into(),
                    );
                }
                if semble_brouille(&lignes) {
                    corps.push(
                        "[The text of this page looks garbled: its font does not say which characters it draws. Do not trust it.]".into(),
                    );
                }
                octets += lignes.iter().map(|ligne| ligne.len() + 1).sum::<usize>();
                if octets > MAX_TEXTE {
                    corps.push(format!(
                        "[Stopped here: the text of this PDF is too long. Pages {rang} to {total} are not shown. Ask the user for a PDF of the pages that matter.]"
                    ));
                    break;
                }
                corps.extend(lignes);
            }
        }
    }
    if total > PAGES_SANS_SOMMAIRE && ecrites > 0 {
        sommaire(&mut tete, &debuts, total);
    }
    tete.append(&mut corps);
    let mut texte = tete.join("\n");
    texte.push('\n');
    texte
}

/// Où commencent les pages d'un long document, pour y aller avec `offset`.
fn sommaire(tete: &mut Vec<String>, debuts: &[(usize, usize)], total: usize) {
    let pas = total.div_ceil(REPERES).next_multiple_of(5);
    // La ligne qui le porte compte aussi.
    let avant = tete.len() + 1;
    let mut ligne = String::from("Pages start at line:");
    for (page, debut) in debuts.iter().filter(|(page, _)| (page - 1) % pas == 0) {
        let _ = write!(ligne, " p.{page}={}", avant + debut + 1);
    }
    tete.push(ligne);
}

/// Une date de PDF (`D:20240115103000+01'00'`), en jour ; rien quand elle n'en est pas une.
fn jour(date: &str) -> Option<String> {
    let chiffres = date.trim_start_matches("D:").get(..8)?;
    let nombre = |place: std::ops::Range<usize>| chiffres.get(place)?.parse::<i16>().ok();
    let (mois, jour) = (nombre(4..6)?, nombre(6..8)?);
    jiff::civil::Date::new(nombre(0..4)?, i8::try_from(mois).ok()?, i8::try_from(jour).ok()?)
        .ok()
        .map(|date| date.to_string())
}

fn sur_une_ligne(texte: &str) -> String {
    let texte: String = texte.split_whitespace().collect::<Vec<_>>().join(" ");
    texte.chars().filter(|c| !c.is_control()).take(300).collect()
}
