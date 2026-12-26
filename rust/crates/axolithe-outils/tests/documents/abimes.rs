//! Des documents abîmés au hasard, toujours le même : `read` rend un texte ou dit une erreur, sans panique ni attente.
//! `AXOLITHE_VARIANTES` règle le nombre de variantes de chaque sorte, pour un passage plus long fait à la main.

use std::io::{Cursor, Read as _, Write as _};
use std::time::{Duration, Instant};

use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

use super::*;

/// Un hasard qui se répète (xorshift).
struct Hasard(u64);

impl Hasard {
    fn tirer(&mut self, sous: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % sous.max(1) as u64) as usize
    }
}

/// Les parties d'une archive, dans leur ordre.
type Parties = Vec<(String, Vec<u8>)>;

fn ouvrir(document: &[u8]) -> Parties {
    let mut zip = ZipArchive::new(Cursor::new(document)).unwrap();
    (0..zip.len())
        .map(|rang| {
            let mut partie = zip.by_index(rang).unwrap();
            let mut contenu = Vec::new();
            partie.read_to_end(&mut contenu).unwrap();
            (partie.name().unwrap().into_owned(), contenu)
        })
        .collect()
}

fn refermer(parties: &Parties) -> Vec<u8> {
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    for (nom, contenu) in parties {
        zip.start_file(nom, SimpleFileOptions::default()).unwrap();
        zip.write_all(contenu).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

/// Un à huit octets changés.
fn changer(octets: &mut [u8], hasard: &mut Hasard) {
    for _ in 0..=hasard.tirer(8) {
        let place = hasard.tirer(octets.len());
        if let Some(octet) = octets.get_mut(place) {
            *octet = hasard.tirer(256) as u8;
        }
    }
}

/// Un nombre du XML remplacé par un autre, à la limite de ce qu'un ordinateur compte.
fn forcer_un_nombre(xml: &mut Vec<u8>, hasard: &mut Hasard) {
    const LIMITES: [&str; 10] = [
        "0",
        "-1",
        "65536",
        "2147483648",
        "4294967295",
        "4294967296",
        "9223372036854775808",
        "18446744073709551615",
        "1e308",
        "NaN",
    ];
    let debuts: Vec<usize> = (0..xml.len())
        .filter(|place| xml[*place].is_ascii_digit() && !xml[..*place].last().is_some_and(u8::is_ascii_digit))
        .collect();
    if let Some(debut) = debuts.get(hasard.tirer(debuts.len())) {
        let longueur = xml[*debut..].iter().take_while(|octet| octet.is_ascii_digit()).count();
        let limite = LIMITES[hasard.tirer(LIMITES.len())];
        xml.splice(*debut..*debut + longueur, limite.bytes());
    }
}

/// Un morceau du XML retiré, ou répété ailleurs : des balises sans fin, sans début, à une place imprévue.
fn deplacer(xml: &mut Vec<u8>, hasard: &mut Hasard) {
    let balises: Vec<usize> = (0..xml.len()).filter(|place| xml[*place] == b'<').collect();
    let (un, deux) = (hasard.tirer(balises.len()), hasard.tirer(balises.len()));
    let (Some(debut), Some(fin)) = (balises.get(un.min(deux)), balises.get(un.max(deux))) else {
        return;
    };
    if hasard.tirer(2) == 0 {
        xml.drain(debut..fin);
    } else {
        let morceau = xml[*debut..*fin].to_vec();
        let place = balises[hasard.tirer(balises.len())];
        xml.splice(place..place, morceau);
    }
}

/// Un document abîmé de l'une des cinq sortes.
fn abimer(document: &[u8], parties: &Parties, sorte: usize, hasard: &mut Hasard) -> Vec<u8> {
    let mut octets = document.to_vec();
    if sorte == 0 {
        changer(&mut octets, hasard);
        return octets;
    }
    if sorte == 1 {
        octets.truncate(hasard.tirer(document.len()));
        return octets;
    }
    // L'archive reste bonne : c'est le contenu d'une partie qui est faux.
    let mut parties = parties.clone();
    let rang = hasard.tirer(parties.len());
    let contenu = &mut parties[rang].1;
    match sorte {
        2 => changer(contenu, hasard),
        3 => forcer_un_nombre(contenu, hasard),
        _ => deplacer(contenu, hasard),
    }
    refermer(&parties)
}

/// Un document de chaque famille, avec un peu de tout ce que `read` y lit.
fn modeles() -> Vec<(&'static str, Vec<u8>)> {
    let liens_word = relations(&[
        ("rId1", "styles", "styles.xml"),
        ("rId2", "numbering", "numbering.xml"),
        ("rId3", "footnotes", "footnotes.xml"),
        ("rId4", "comments", "comments.xml"),
        ("rId9", "hyperlink", "!https://exemple.test/loi"),
    ]);
    let corps = [
        paragraphe(r#"<w:pStyle w:val="Titre1"/>"#, "Objet"),
        paragraphe(r#"<w:pStyle w:val="Titre2"/><w:outlineLvl w:val="1"/>"#, "Durée"),
        paragraphe(&liste(0), "un"),
        paragraphe(&liste(1), "deux &amp; trois &#233;"),
        r#"<w:p><w:r><w:t>Voir </w:t></w:r><w:hyperlink r:id="rId9"><w:r><w:t>la loi</w:t></w:r></w:hyperlink><w:r><w:footnoteReference w:id="2"/><w:commentReference w:id="0"/><w:tab/><w:br/></w:r><w:del><w:r><w:delText>x</w:delText></w:r></w:del></w:p>"#.into(),
        r#"<w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>a</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>b</w:t></w:r></w:p></w:tc></w:tr></w:tbl>"#.into(),
    ]
    .concat();
    let mot = word(
        &corps,
        &[
            ("word/_rels/document.xml.rels", &liens_word),
            ("word/styles.xml", STYLES),
            ("word/numbering.xml", NUMEROS),
            (
                "word/footnotes.xml",
                r#"<w:footnotes><w:footnote w:id="2"><w:p><w:r><w:t>Une note</w:t></w:r></w:p></w:footnote></w:footnotes>"#,
            ),
            (
                "word/comments.xml",
                r#"<w:comments><w:comment w:id="0" w:author="Ana"><w:p><w:r><w:t>Sûr ?</w:t></w:r></w:p></w:comment></w:comments>"#,
            ),
        ],
    );
    let lignes = r#"<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>Prix</t></is></c></row><row r="2"><c r="A2" s="1"><v>46023</v></c><c r="B2" s="2"><v>12.5</v></c><c r="D2" s="3"><f>B2*2</f><v>25</v></c></row><row r="3"><c r="A3" s="4"><v>1.5</v></c><c r="B3" t="str"><f>IF(A3,"","")</f><v></v></c><c t="b"><v>1</v></c></row>"#;
    let classeur = excel(
        &[("Ventes", lignes), ("Deux", "<row><c><v>1</v></c></row>")],
        r##"<numFmts><numFmt numFmtId="164" formatCode="#,##0.00\ [$€-40C]"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="22"/><xf numFmtId="164"/><xf numFmtId="10"/><xf numFmtId="46"/></cellXfs>"##,
        &["<t>Date</t>", "<r><t>Prix</t></r>"],
        &[
            (
                "xl/worksheets/_rels/sheet1.xml.rels",
                &relations(&[("rId1", "comments", "../comments1.xml")]),
            ),
            (
                "xl/comments1.xml",
                r#"<comments><comment ref="B2"><text><t>remise ?</t></text></comment></comments>"#,
            ),
        ],
    );
    let diapositive = [
        forme("title", &["Notre idée"]),
        forme("body", &["Moins de trajets", "Plus de vélo"]),
        r#"<p:pic><p:cNvPr id="4" descr="Une carte"/></p:pic><p:graphicFrame><a:tbl><a:tr><a:tc><a:p><a:pPr lvl="1"/><a:r><a:t>Coût</a:t></a:r></a:p></a:tc></a:tr></a:tbl></p:graphicFrame>"#.into(),
    ]
    .concat();
    let presentation = powerpoint(
        &[&diapositive, &forme("", &["Fin"])],
        &[
            (
                "ppt/slides/_rels/slide2.xml.rels",
                &relations(&[("rId1", "notesSlide", "../notesSlides/notesSlide1.xml")]),
            ),
            ("ppt/notesSlides/notesSlide1.xml", &forme("body", &["Parler lentement"])),
        ],
    );
    let texte_libre = libre(
        "text",
        r#"<text:list-style style:name="L1"><text:list-level-style-number text:level="1"/></text:list-style>"#,
        r#"<office:text><text:h text:outline-level="2">Projet</text:h><text:p>Un<text:s text:c="2"/>texte<text:note><text:note-body><text:p>Note</text:p></text:note-body></text:note><office:annotation><dc:creator>Ana</dc:creator><text:p>Sûr ?</text:p></office:annotation></text:p><text:list text:style-name="L1"><text:list-item><text:p>un</text:p></text:list-item></text:list></office:text>"#,
    );
    let classeur_libre = libre(
        "spreadsheet",
        "",
        r#"<office:spreadsheet><table:table table:name="Budget"><table:table-row table:number-rows-repeated="2"><table:table-cell table:number-columns-repeated="2" office:value-type="float" office:value="4"/><table:table-cell table:formula="of:=SUM([.B1:.C1])" office:value-type="percentage" office:value="0.08"/><table:table-cell office:value-type="date" office:date-value="2026-02-01"><office:annotation><text:p>ici</text:p></office:annotation></table:table-cell></table:table-row></table:table></office:spreadsheet>"#,
    );
    let presentation_libre = libre(
        "presentation",
        "",
        r#"<office:presentation><draw:page><draw:frame presentation:class="title"><draw:text-box><text:p>Bonjour</text:p></draw:text-box></draw:frame><draw:frame><draw:image/><svg:desc>Plan</svg:desc></draw:frame><presentation:notes><text:p>Sourire</text:p></presentation:notes></draw:page></office:presentation>"#,
    );
    vec![
        ("mot.docx", mot),
        ("classeur.xlsx", classeur),
        ("presentation.pptx", presentation),
        ("texte.odt", texte_libre),
        ("classeur.ods", classeur_libre),
        ("presentation.odp", presentation_libre),
    ]
}

#[tokio::test]
async fn un_document_abime_au_hasard_donne_un_texte_ou_une_erreur_claire() {
    let variantes: u64 = std::env::var("AXOLITHE_VARIANTES")
        .ok()
        .and_then(|nombre| nombre.parse().ok())
        .unwrap_or(40);
    let e = Essai::new(&[]);
    let (mut lus, mut refuses, mut plus_long) = (0u64, 0u64, Duration::ZERO);
    for (nom, document) in modeles() {
        let chemin = e.temp.path().join(nom);
        fs::write(&chemin, &document).unwrap();
        e.lire(nom).await.unwrap();
        let parties = ouvrir(&document);
        for variante in 0..variantes * 5 {
            let sorte = (variante % 5) as usize;
            let mut hasard = Hasard(0x9E37_79B9_7F4A_7C15 ^ (variante + 1).wrapping_mul(0xD134_2543_DE82_EF95));
            fs::write(&chemin, abimer(&document, &parties, sorte, &mut hasard)).unwrap();
            let ici = || format!("{nom}, variante {variante} (sorte {sorte})");
            let debut = Instant::now();
            let lu = e.lire(nom).await;
            let duree = debut.elapsed();
            assert!(duree < Duration::from_secs(20), "{} : {duree:?}", ici());
            plus_long = plus_long.max(duree);
            match lu {
                Ok(texte) => {
                    lus += 1;
                    assert!(texte.len() < 60 * 1024, "{} : {} octets", ici(), texte.len());
                }
                // Une panique de la lecture arrive ici, rattrapée : aucune de ces phrases ne la dit.
                Err(erreur) => {
                    refuses += 1;
                    let connue = [
                        format!("Unable to read {nom}: the file is damaged ("),
                        format!("{nom} is too large to read: "),
                        format!("Cannot read {nom}: it is "),
                        format!("Cannot read binary file: {nom}"),
                    ];
                    assert!(
                        connue.iter().any(|phrase| erreur.starts_with(phrase)),
                        "{} : {erreur}",
                        ici()
                    );
                }
            }
        }
    }
    // Un hasard qui ne passerait jamais la porte de l'archive n'essaierait rien.
    assert!(lus > refuses / 4 && refuses > 0, "{lus} lus, {refuses} refusés");
    println!("{lus} lus, {refuses} refusés, le plus long en {plus_long:?}");
}
