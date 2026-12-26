//! De petits documents fabriqués pour les essais : le strict nécessaire de chaque format.

use std::io::{Cursor, Write as _};

use zip::ZipWriter;
use zip::write::SimpleFileOptions;

/// Une archive et ses parties.
pub fn archive(parties: &[(&str, &str)]) -> Vec<u8> {
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    for (nom, contenu) in parties {
        zip.start_file(*nom, SimpleFileOptions::default()).unwrap();
        zip.write_all(contenu.as_bytes()).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

/// Une table de relations : l'identifiant, la nature et la cible de chacune (`!` devant : vers le dehors).
pub fn relations(liens: &[(&str, &str, &str)]) -> String {
    let liens: String = liens
        .iter()
        .map(|(id, nature, cible)| {
            let (cible, mode) = match cible.strip_prefix('!') {
                Some(dehors) => (dehors, r#" TargetMode="External""#),
                None => (*cible, ""),
            };
            format!(r#"<Relationship Id="{id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/{nature}" Target="{cible}"{mode}/>"#)
        })
        .collect();
    format!(
        r#"<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{liens}</Relationships>"#
    )
}

fn assembler(principale: &str, parties: &[(&str, &str)]) -> Vec<u8> {
    let racine = relations(&[("rId1", "officeDocument", principale)]);
    let mut toutes = vec![("[Content_Types].xml", "<Types/>"), ("_rels/.rels", racine.as_str())];
    toutes.extend_from_slice(parties);
    archive(&toutes)
}

/// Un document Word : le contenu de son corps, et ses autres parties.
pub fn word(corps: &str, autres: &[(&str, &str)]) -> Vec<u8> {
    let texte = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="w" xmlns:r="r"><w:body>{corps}</w:body></w:document>"#
    );
    let mut parties = vec![("word/document.xml", texte.as_str())];
    parties.extend_from_slice(autres);
    assembler("word/document.xml", &parties)
}

/// Un paragraphe Word, avec ses propriétés.
pub fn paragraphe(proprietes: &str, texte: &str) -> String {
    format!(r#"<w:p><w:pPr>{proprietes}</w:pPr><w:r><w:t xml:space="preserve">{texte}</w:t></w:r></w:p>"#)
}

/// Un classeur Excel : le nom et les lignes (`<row>…`) de chaque feuille, ses styles, ses textes communs.
pub fn excel(feuilles: &[(&str, &str)], styles: &str, communs: &[&str], autres: &[(&str, &str)]) -> Vec<u8> {
    let onglets: String = (1..)
        .zip(feuilles)
        .map(|(rang, (nom, _))| format!(r#"<sheet name="{nom}" sheetId="{rang}" r:id="rId{rang}"/>"#))
        .collect();
    let classeur = format!(r#"<workbook xmlns="x" xmlns:r="r"><sheets>{onglets}</sheets></workbook>"#);
    let ids: Vec<(String, String)> = (1..=feuilles.len())
        .map(|rang| (format!("rId{rang}"), format!("worksheets/sheet{rang}.xml")))
        .collect();
    let mut liens: Vec<(&str, &str, &str)> = ids
        .iter()
        .map(|(id, cible)| (id.as_str(), "worksheet", cible.as_str()))
        .collect();
    liens.push(("rIdS", "styles", "styles.xml"));
    liens.push(("rIdT", "sharedStrings", "sharedStrings.xml"));
    let liens = relations(&liens);
    let communs: String = communs.iter().map(|texte| format!("<si>{texte}</si>")).collect();
    let communs = format!("<sst>{communs}</sst>");
    let styles = format!("<styleSheet>{styles}</styleSheet>");
    let contenus: Vec<(String, String)> = (1..)
        .zip(feuilles)
        .map(|(rang, (_, lignes))| {
            (
                format!("xl/worksheets/sheet{rang}.xml"),
                format!(r#"<worksheet xmlns="x"><sheetData>{lignes}</sheetData></worksheet>"#),
            )
        })
        .collect();
    let mut parties = vec![
        ("xl/workbook.xml", classeur.as_str()),
        ("xl/_rels/workbook.xml.rels", liens.as_str()),
        ("xl/sharedStrings.xml", communs.as_str()),
        ("xl/styles.xml", styles.as_str()),
    ];
    parties.extend(contenus.iter().map(|(nom, xml)| (nom.as_str(), xml.as_str())));
    parties.extend_from_slice(autres);
    assembler("xl/workbook.xml", &parties)
}

/// Une présentation : le contenu de chaque diapositive (`<p:sp>…`), dans l'ordre où elles passent.
pub fn powerpoint(diapositives: &[&str], autres: &[(&str, &str)]) -> Vec<u8> {
    let nombre = diapositives.len();
    // Les fichiers sont numérotés à l'envers : seul l'ordre de la présentation compte.
    let ordre: String = (1..=nombre)
        .map(|rang| format!(r#"<p:sldId id="{}" r:id="rId{rang}"/>"#, 255 + rang))
        .collect();
    let presentation =
        format!(r#"<p:presentation xmlns:p="p" xmlns:r="r"><p:sldIdLst>{ordre}</p:sldIdLst></p:presentation>"#);
    let ids: Vec<(String, String)> = (1..=nombre)
        .map(|rang| (format!("rId{rang}"), format!("slides/slide{}.xml", nombre + 1 - rang)))
        .collect();
    let liens: Vec<(&str, &str, &str)> = ids
        .iter()
        .map(|(id, cible)| (id.as_str(), "slide", cible.as_str()))
        .collect();
    let liens = relations(&liens);
    let contenus: Vec<(String, String)> = ids
        .iter()
        .zip(diapositives)
        .map(|((_, cible), formes)| {
            (
                format!("ppt/{cible}"),
                format!(r#"<p:sld xmlns:p="p" xmlns:a="a"><p:cSld><p:spTree>{formes}</p:spTree></p:cSld></p:sld>"#),
            )
        })
        .collect();
    let mut parties = vec![
        ("ppt/presentation.xml", presentation.as_str()),
        ("ppt/_rels/presentation.xml.rels", liens.as_str()),
    ];
    parties.extend(contenus.iter().map(|(nom, xml)| (nom.as_str(), xml.as_str())));
    parties.extend_from_slice(autres);
    assembler("ppt/presentation.xml", &parties)
}

/// Une forme d'une diapositive : l'emplacement qu'elle remplit (vide : aucun) et ses paragraphes.
pub fn forme(emplacement: &str, paragraphes: &[&str]) -> String {
    let place = if emplacement.is_empty() {
        String::new()
    } else {
        format!(r#"<p:nvSpPr><p:nvPr><p:ph type="{emplacement}"/></p:nvPr></p:nvSpPr>"#)
    };
    let textes: String = paragraphes
        .iter()
        .map(|texte| format!("<a:p><a:r><a:t>{texte}</a:t></a:r></a:p>"))
        .collect();
    format!("<p:sp>{place}<p:txBody>{textes}</p:txBody></p:sp>")
}

/// Un document de LibreOffice : son genre et le contenu de `office:body`, précédé de ses styles.
pub fn libre(genre: &str, styles: &str, corps: &str) -> Vec<u8> {
    libre_en_pages(genre, styles, corps, "", "")
}

/// Le même, avec ses styles communs et ses styles de page (`styles.xml`).
pub fn libre_en_pages(genre: &str, styles: &str, corps: &str, communs: &str, pages: &str) -> Vec<u8> {
    archive(&[
        ("mimetype", &format!("application/vnd.oasis.opendocument.{genre}")),
        (
            "styles.xml",
            &format!(
                "<office:document-styles><office:styles>{communs}</office:styles><office:master-styles>{pages}</office:master-styles></office:document-styles>"
            ),
        ),
        (
            "content.xml",
            &format!(
                "<office:document-content><office:automatic-styles>{styles}</office:automatic-styles><office:body>{corps}</office:body></office:document-content>"
            ),
        ),
    ])
}

/// Le début d'un fichier d'avant 2007, avec l'entrée qui dit ce qu'il est.
pub fn ancien(entree: &str) -> Vec<u8> {
    let mut octets = vec![0; 1024];
    octets[..8].copy_from_slice(&[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]);
    for (place, octet) in entree.encode_utf16().flat_map(u16::to_le_bytes).enumerate() {
        octets[640 + place] = octet;
    }
    octets
}
