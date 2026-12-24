//! Une page reçue devenue texte pour le modèle : ses octets lus dans leur jeu de caractères, son titre, l'adresse de
//! son icône, et son contenu en markdown, en texte ou tel quel. Le HTML est lu par `dom_query` (déjà dans les
//! dépendances de la fenêtre, licence MIT), qui sait aussi l'écrire en markdown.
//!
//! Ce qui est gardé d'une page : `<main>`, sinon `<article>`, sinon `<body>` ; sans les scripts, les styles, les
//! images, les formulaires, ni les menus et pieds de page (`nav`, `footer`, `aside`, et l'en-tête du site quand on lit
//! tout le corps). Les liens deviennent absolus, pour que le modèle puisse les suivre.

use std::sync::LazyLock;

use dom_query::Document;
use regex::Regex;
use url::Url;

/// Ce que le modèle demande : `markdown` (par défaut), `text` ou `html` (l'argument `format` d'OpenCode).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Markdown,
    Texte,
    Html,
}

impl Format {
    pub fn depuis(mot: Option<&str>) -> Format {
        match mot.map(str::to_ascii_lowercase).as_deref() {
            Some("text") => Format::Texte,
            Some("html") => Format::Html,
            _ => Format::Markdown,
        }
    }

    /// L'en-tête `Accept` envoyé, comme OpenCode (`webfetch.ts`).
    pub fn accept(self) -> &'static str {
        match self {
            Format::Markdown => {
                "text/markdown;q=1.0, text/x-markdown;q=0.9, text/plain;q=0.8, text/html;q=0.7, */*;q=0.1"
            }
            Format::Texte => "text/plain;q=1.0, text/markdown;q=0.9, text/html;q=0.8, */*;q=0.1",
            Format::Html => {
                "text/html;q=1.0, application/xhtml+xml;q=0.9, text/plain;q=0.8, text/markdown;q=0.7, */*;q=0.1"
            }
        }
    }
}

/// Une page lue.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Page {
    pub titre: Option<String>,
    /// L'adresse absolue de son icône : celle que la page donne, sinon `/favicon.ico`.
    pub icone: Option<Url>,
    pub texte: String,
    /// Presque rien à lire, et des scripts : la page s'écrit sans doute en JavaScript.
    pub javascript_seul: bool,
}

/// Ce qui n'est jamais gardé d'une page.
const RETIRES: &str = "script, style, noscript, template, iframe, frame, object, embed, svg, canvas, img, picture, \
                       video, audio, source, map, form, button, input, select, textarea, dialog, nav, footer, aside, \
                       link, meta";
/// En dessous de ce nombre de caractères, une page avec des scripts est dite écrite en JavaScript.
const PRESQUE_RIEN: usize = 50;

/// Une suite d'espaces réduite à un seul, aux bords retirés.
fn reduit(texte: &str) -> String {
    texte.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Le titre : `<title>`, sinon `og:title`, sinon le premier `<h1>`.
fn titre(document: &Document) -> Option<String> {
    [
        reduit(&document.select("head title").text()),
        document
            .select("meta[property='og:title']")
            .attr("content")
            .map(|t| reduit(&t))
            .unwrap_or_default(),
        reduit(&document.select("h1").first().text()),
    ]
    .into_iter()
    .find(|t| !t.is_empty())
}

/// L'icône : `<link rel="icon">` (ou `shortcut icon`), sinon `/favicon.ico` du site.
fn icone(document: &Document, base: &Url) -> Option<Url> {
    document
        .select("link[rel~='icon'][href]")
        .attr("href")
        .and_then(|href| base.join(href.trim()).ok())
        .filter(|adresse| matches!(adresse.scheme(), "http" | "https"))
        .or_else(|| base.join("/favicon.ico").ok())
}

/// Lit `html`, venu de `adresse`.
pub fn lire_html(html: &str, adresse: &Url, format: Format) -> Page {
    let document = Document::from(html);
    let titre = titre(&document);
    // D'où partent ses adresses : ce que dit sa balise `<base>`, sinon la sienne.
    let donnee = document.select("base[href]").attr("href");
    let base = donnee.and_then(|href| adresse.join(href.trim()).ok());
    let base = base.as_ref().unwrap_or(adresse);
    let icone = icone(&document, base);
    if format == Format::Html {
        return Page {
            titre,
            icone,
            texte: html.to_string(),
            javascript_seul: false,
        };
    }
    let avait_des_scripts = document.select("script").exists();
    document.select(RETIRES).remove();
    for lien in document.select("a[href]").nodes() {
        if let Some(absolue) = lien.attr("href").and_then(|href| base.join(href.trim()).ok()) {
            lien.set_attr("href", absolue.as_str());
        }
    }
    let racine = ["main", "article"]
        .into_iter()
        .map(|nom| document.select(nom).first())
        .find(|choix| choix.exists());
    let racine = racine.unwrap_or_else(|| {
        // Tout le corps : l'en-tête du site n'est fait que de son nom et de ses menus.
        document.select("body > header").remove();
        document.select("body").first()
    });
    let texte = match racine.nodes().first() {
        Some(noeud) if format == Format::Markdown => adresses_des_liens(&noeud.md(Some(&[]))),
        Some(noeud) => noeud.formatted_text().to_string(),
        None => String::new(),
    };
    let texte = texte.trim().to_string();
    Page {
        titre,
        icone,
        javascript_seul: avait_des_scripts && texte.chars().count() < PRESQUE_RIEN,
        texte,
    }
}

/// L'adresse d'un lien markdown (`](…)`).
static ADRESSE_DE_LIEN: LazyLock<Option<Regex>> = LazyLock::new(|| Regex::new(r"\]\(([^)\s]*)\)").ok());

/// `dom_query` remet `&amp;` dans l'adresse d'un lien qu'il écrit en markdown (l'attribut lu vaut bien `&`) : les
/// adresses retrouvent leur `&`, le texte de la page n'est pas touché.
fn adresses_des_liens(markdown: &str) -> String {
    match ADRESSE_DE_LIEN.as_ref() {
        Some(motif) => motif
            .replace_all(markdown, |lien: &regex::Captures<'_>| {
                format!("]({})", lien[1].replace("&amp;", "&"))
            })
            .into_owned(),
        None => markdown.to_string(),
    }
}

/// Les caractères de 0x80 à 0x9F de windows-1252 (ceux d'ISO-8859-1 au-delà).
const WINDOWS_1252: [char; 32] = [
    '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž', '\u{8f}', '\u{90}', '‘', '’',
    '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9d}', 'ž', 'Ÿ',
];

/// Le jeu de caractères qu'une page HTML annonce dans son début (`<meta charset>`).
fn jeu_annonce(octets: &[u8]) -> Option<String> {
    let debut = String::from_utf8_lossy(&octets[..octets.len().min(2048)]).to_ascii_lowercase();
    let apres = &debut[debut.find("charset=")? + "charset=".len()..];
    let jeu: String = apres
        .trim_start_matches(['"', '\''])
        .chars()
        .take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
        .collect();
    (!jeu.is_empty()).then_some(jeu)
}

fn windows_1252(octets: &[u8]) -> String {
    let lire = |&o: &u8| match o {
        0x80..=0x9f => WINDOWS_1252[usize::from(o - 0x80)],
        _ => char::from(o),
    };
    octets.iter().map(lire).collect()
}

/// ISO-8859-15 : ISO-8859-1, huit signes changés (l'euro, « œ »).
fn iso_8859_15(octets: &[u8]) -> String {
    let lire = |&o: &u8| match o {
        0xa4 => '€',
        0xa6 => 'Š',
        0xa8 => 'š',
        0xb4 => 'Ž',
        0xb8 => 'ž',
        0xbc => 'Œ',
        0xbd => 'œ',
        0xbe => 'Ÿ',
        _ => char::from(o),
    };
    octets.iter().map(lire).collect()
}

fn utf_16(octets: &[u8], lire: fn([u8; 2]) -> u16) -> String {
    let unites = octets.as_chunks().0.iter().map(|deux| lire(*deux));
    char::decode_utf16(unites)
        .map(|lu| lu.unwrap_or(char::REPLACEMENT_CHARACTER))
        .collect()
}

/// Les octets d'une page en texte : le jeu dit par ses premiers octets, sinon par l'en-tête, sinon par la page, sinon UTF-8.
/// Rend aussi le jeu inconnu qui a été lu comme de l'UTF-8 (rien quand il a été compris).
pub fn decoder(octets: &[u8], jeu_entete: Option<&str>, html: bool) -> (String, Option<String>) {
    match octets {
        [0xff, 0xfe, reste @ ..] => return (utf_16(reste, u16::from_le_bytes), None),
        [0xfe, 0xff, reste @ ..] => return (utf_16(reste, u16::from_be_bytes), None),
        _ => {}
    }
    let jeu = jeu_entete
        .map(str::to_ascii_lowercase)
        .or_else(|| if html { jeu_annonce(octets) } else { None });
    match jeu.as_deref() {
        None if html => {
            let texte = String::from_utf8_lossy(octets);
            let perdus = texte.matches(char::REPLACEMENT_CHARACTER).count();
            // Une vieille page qui n'annonce rien : comme un navigateur.
            let vieille = perdus > 0 && texte.chars().filter(|c| !c.is_ascii()).count() == perdus;
            (
                if vieille {
                    windows_1252(octets)
                } else {
                    texte.into_owned()
                },
                None,
            )
        }
        None | Some("utf-8" | "utf8" | "unicode-1-1-utf-8") => (String::from_utf8_lossy(octets).into_owned(), None),
        Some("iso-8859-1" | "latin1" | "l1" | "windows-1252" | "cp1252" | "us-ascii" | "ascii") => {
            (windows_1252(octets), None)
        }
        Some("iso-8859-15" | "latin9" | "l9") => (iso_8859_15(octets), None),
        Some("utf-16" | "utf-16le") => (utf_16(octets, u16::from_le_bytes), None),
        Some("utf-16be") => (utf_16(octets, u16::from_be_bytes), None),
        Some(autre) => (String::from_utf8_lossy(octets).into_owned(), Some(autre.to_string())),
    }
}

#[cfg(test)]
mod essais;
