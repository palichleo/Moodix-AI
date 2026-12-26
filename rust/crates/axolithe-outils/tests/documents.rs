//! `read` sur des documents Word, Excel, PowerPoint et LibreOffice : ce que le modèle en lit, comment un fichier abîmé
//! ou piégé est refusé, et pourquoi `edit` et `write` n'y touchent pas.

#![allow(
    clippy::unwrap_used,
    clippy::panic,
    reason = "des aides d'essai, hors des fonctions d'essai où cfg(test) les permet"
)]

#[path = "documents/abimes.rs"]
mod abimes;
#[path = "documents/fabrique.rs"]
mod fabrique;

use std::fs;

use axolithe_core::Annulation;
use axolithe_outils::{Accord, Boite, Contexte, Demande, Limites, Options, Workspace, outils_d_agent};
use fabrique::{ancien, archive, excel, forme, libre, libre_en_pages, paragraphe, powerpoint, relations, word};
use futures_util::future::BoxFuture;
use serde_json::{Value, json};

struct Oui;

impl Accord for Oui {
    fn demander<'a>(&'a self, _: &'a Demande) -> BoxFuture<'a, bool> {
        Box::pin(async { true })
    }
}

struct Essai {
    temp: tempfile::TempDir,
    boite: Boite,
}

impl Essai {
    fn new(fichiers: &[(&str, Vec<u8>)]) -> Self {
        let temp = tempfile::tempdir().unwrap();
        for (nom, contenu) in fichiers {
            fs::write(temp.path().join(nom), contenu).unwrap();
        }
        let boite = outils_d_agent(Options {
            creation: false,
            workspace: Workspace::dossier(temp.path()).unwrap(),
            limites: Limites {
                octets: 50 * 1024,
                dossier: None,
            },
            images: None,
            interprete: None,
            web: None,
            recherche: None,
        });
        Self { temp, boite }
    }

    async fn appeler(&self, nom: &str, arguments: Value) -> Result<String, String> {
        self.appeler_sous(nom, arguments, &Annulation::new()).await
    }

    async fn appeler_sous(&self, nom: &str, arguments: Value, annulation: &Annulation) -> Result<String, String> {
        let contexte = Contexte {
            accord: &Oui,
            annulation,
            lanceur: None,
            messager: None,
            ecoute: None,
            temoin: None,
        };
        let sortie = match self.boite.appeler(nom, &arguments.to_string(), &contexte).await {
            Ok(sortie) => sortie,
            Err(probleme) => return Err(probleme.texte()),
        };
        let texte = sortie.rendu.en_texte();
        if sortie.echoue {
            Err(texte.strip_prefix("Error: ").unwrap_or(&texte).to_owned())
        } else {
            Ok(texte)
        }
    }

    async fn lire(&self, nom: &str) -> Result<String, String> {
        self.appeler("read", json!({"path": nom})).await
    }
}

/// Le texte d'un document, sans les numéros de ligne ni la fin que `read` ajoute.
async fn texte(contenu: Vec<u8>) -> String {
    let lu = Essai::new(&[("essai", contenu)]).lire("essai").await.unwrap();
    let (corps, _) = lu
        .rsplit_once("\n\n(End - ")
        .unwrap_or_else(|| panic!("pas la fin : {lu}"));
    corps
        .lines()
        .map(|ligne| ligne.split_once(": ").map_or("", |(_, texte)| texte))
        .collect::<Vec<_>>()
        .join("\n")
}

const STYLES: &str = r#"<w:styles xmlns:w="w">
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Titre1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr><w:outlineLvl w:val="0"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Titre2"><w:name w:val="heading 2"/><w:basedOn w:val="Titre1"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Titre"><w:name w:val="Title"/></w:style>
</w:styles>"#;
const NUMEROS: &str = r#"<w:numbering xmlns:w="w">
<w:abstractNum w:abstractNumId="0">
<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:pStyle w:val="Titre1"/><w:lvlText w:val="Article %1."/></w:lvl>
<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:pStyle w:val="Titre2"/><w:lvlText w:val="%1.%2"/></w:lvl>
</w:abstractNum>
<w:abstractNum w:abstractNumId="1">
<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="o"/></w:lvl>
<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%2)"/></w:lvl>
</w:abstractNum>
<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
</w:numbering>"#;

fn liste(niveau: usize) -> String {
    format!(r#"<w:numPr><w:ilvl w:val="{niveau}"/><w:numId w:val="2"/></w:numPr>"#)
}

#[tokio::test]
async fn un_word_garde_ses_titres_ses_numeros_ses_listes_et_ses_tableaux() {
    let style = |nom: &str| format!(r#"<w:pStyle w:val="{nom}"/>"#);
    let cellule =
        |texte: &str, proprietes: &str| format!("<w:tc><w:tcPr>{proprietes}</w:tcPr>{}</w:tc>", paragraphe("", texte));
    let corps = [
        paragraphe(&style("Titre"), "Contrat de bail"),
        paragraphe(&style("Titre1"), "Objet"),
        paragraphe("", "Le bailleur &amp; le preneur conviennent&#160;:"),
        paragraphe(&style("Titre1"), "Loyer"),
        paragraphe(&style("Titre2"), "Montant"),
        paragraphe(&liste(0), "payable d’avance"),
        paragraphe(&liste(1), "par virement"),
        paragraphe(&liste(1), "ou par chèque"),
        paragraphe(&style("Titre2"), "Révision"),
        format!(
            "<w:tbl><w:tr>{}{}</w:tr><w:tr>{}{}</w:tr><w:tr>{}</w:tr></w:tbl>",
            cellule("Année", ""),
            cellule("Loyer", ""),
            cellule("2026", ""),
            cellule("800 | charges", ""),
            cellule("Total", r#"<w:gridSpan w:val="2"/>"#),
        ),
        r#"<w:p><w:r><w:t>Voir </w:t></w:r><w:hyperlink r:id="rId9"><w:r><w:t>la loi</w:t></w:r></w:hyperlink><w:r><w:t>.</w:t><w:br/><w:t>Fin</w:t></w:r></w:p>"#.into(),
        r#"<w:p><w:r><w:drawing><wp:docPr id="1" name="Image 1" descr="Plan du logement"/><a:blip/></w:drawing></w:r></w:p>"#.into(),
    ]
    .concat();
    let liens = relations(&[
        ("rId1", "styles", "styles.xml"),
        ("rId2", "numbering", "numbering.xml"),
        ("rId9", "hyperlink", "!https://exemple.test/loi"),
    ]);
    let document = word(
        &corps,
        &[
            ("word/_rels/document.xml.rels", &liens),
            ("word/styles.xml", STYLES),
            ("word/numbering.xml", NUMEROS),
        ],
    );
    assert_eq!(
        texte(document).await,
        "# Contrat de bail

# Article 1. Objet
Le bailleur & le preneur conviennent\u{a0}:

# Article 2. Loyer

## 2.1 Montant
- payable d’avance
  a) par virement
  b) ou par chèque

## 2.2 Révision

| Année | Loyer |
|---|---|
| 2026 | 800 \\| charges |
| Total |  |

Voir [la loi](https://exemple.test/loi).
Fin
[Image: Plan du logement]"
    );
}

#[tokio::test]
async fn un_word_dit_ses_notes_ses_commentaires_et_ce_qu_il_ne_montre_pas() {
    let corps = r#"<w:p><w:r><w:t>Durée : </w:t></w:r><w:del w:author="A"><w:r><w:delText>six</w:delText></w:r></w:del><w:ins w:author="A"><w:r><w:t>neuf</w:t></w:r></w:ins><w:r><w:t> ans</w:t></w:r><w:r><w:footnoteReference w:id="2"/></w:r><w:r><w:commentReference w:id="0"/></w:r><w:r><w:rPr><w:vanish/></w:rPr><w:t>secret</w:t></w:r></w:p><w:p><mc:AlternateContent><mc:Choice><w:txbxContent><w:p><w:r><w:t>Encadré</w:t></w:r></w:p></w:txbxContent></mc:Choice><mc:Fallback><w:txbxContent><w:p><w:r><w:t>Encadré</w:t></w:r></w:p></w:txbxContent></mc:Fallback></mc:AlternateContent></w:p>"#;
    let note = r#"<w:footnotes><w:footnote w:id="-1" w:type="separator"><w:p/></w:footnote><w:footnote w:id="2"><w:p><w:r><w:t>À compter de la signature.</w:t></w:r></w:p></w:footnote></w:footnotes>"#;
    let commentaire = r#"<w:comments><w:comment w:id="0" w:author="Mme Roux"><w:p><w:r><w:t>À vérifier</w:t></w:r></w:p></w:comment></w:comments>"#;
    let liens = relations(&[
        ("rId1", "footnotes", "footnotes.xml"),
        ("rId2", "comments", "comments.xml"),
    ]);
    let document = word(
        corps,
        &[
            ("word/_rels/document.xml.rels", &liens),
            ("word/footnotes.xml", note),
            ("word/comments.xml", commentaire),
        ],
    );
    assert_eq!(
        texte(document).await,
        "[Tracked changes are shown as accepted: deletions left out (1), insertions included (1).]
[Hidden text is left out.]

Durée : neuf ans[note 1][comment 1]
Encadré

## Notes
[note 1] À compter de la signature.

## Comments
[comment 1] Mme Roux: À vérifier"
    );
}

/// Ceux que Word montre, une fois chacun, autour du texte de leur section.
#[tokio::test]
async fn un_word_montre_ses_en_tetes_et_ses_pieds_de_page() {
    let section = |contenu: &str| format!("<w:sectPr>{contenu}</w:sectPr>");
    let place = |nature: &str, genre: &str, id: &str| format!(r#"<w:{nature}Reference w:type="{genre}" r:id="{id}"/>"#);
    let corps = [
        paragraphe("", "Première partie"),
        // La section finit avec ce paragraphe ; sa première page a son en-tête à elle.
        paragraphe(
            &section(&format!(
                "{}{}{}{}<w:titlePg/>",
                place("header", "default", "h1"),
                place("header", "first", "h2"),
                place("header", "even", "h3"),
                place("footer", "default", "f1"),
            )),
            "Fin de la première",
        ),
        paragraphe("", "Seconde partie"),
        // Le même en-tête ne se redit pas ; celui d'une première page que Word ne montre pas non plus ; un numéro de page seul.
        section(&format!(
            "{}{}{}",
            place("header", "default", "h4"),
            place("header", "first", "h5"),
            place("footer", "default", "f2"),
        )),
    ]
    .concat();
    let partie = |nature: &str, contenu: &str| format!(r#"<w:{nature} xmlns:w="w" xmlns:r="r">{contenu}</w:{nature}>"#);
    let tableau = format!(
        "<w:tbl><w:tr><w:tc>{}</w:tc><w:tc>{}</w:tc></w:tr></w:tbl>",
        paragraphe("", "ACME"),
        paragraphe("", "Confidentiel")
    );
    let liens = relations(&[
        ("h1", "header", "header1.xml"),
        ("h2", "header", "header2.xml"),
        ("h3", "header", "header3.xml"),
        ("h4", "header", "header4.xml"),
        ("h5", "header", "header5.xml"),
        ("f1", "footer", "footer1.xml"),
        ("f2", "footer", "footer2.xml"),
    ]);
    let site = relations(&[("rId1", "hyperlink", "!https://acme.example/")]);
    let document = word(
        &corps,
        &[
            ("word/_rels/document.xml.rels", &liens),
            ("word/_rels/footer1.xml.rels", &site),
            ("word/header1.xml", &partie("hdr", &tableau)),
            ("word/header2.xml", &partie("hdr", &paragraphe("", "Page de garde"))),
            (
                "word/header3.xml",
                &partie("hdr", &paragraphe("", "Pages paires, jamais montré")),
            ),
            ("word/header4.xml", &partie("hdr", &tableau)),
            (
                "word/header5.xml",
                &partie("hdr", &paragraphe("", "Première page, jamais montré")),
            ),
            (
                "word/footer1.xml",
                &partie(
                    "ftr",
                    &format!(
                        r#"{}<w:p><w:hyperlink r:id="rId1"><w:r><w:t>Notre site</w:t></w:r></w:hyperlink></w:p>"#,
                        paragraphe("", "SIRET 123")
                    ),
                ),
            ),
            ("word/footer2.xml", &partie("ftr", &paragraphe("", "2 / 12"))),
        ],
    );
    assert_eq!(
        texte(document).await,
        "[Header] ACME ; Confidentiel
[Header] Page de garde
Première partie
Fin de la première
[Footer] SIRET 123 ; [Notre site](https://acme.example/)
Seconde partie"
    );
    // Les pages paires ont le leur quand le document le demande.
    let document = word(
        &format!("{}{}", paragraphe("", "Texte"), section(&place("header", "even", "h3"))),
        &[
            (
                "word/_rels/document.xml.rels",
                &relations(&[("h3", "header", "header3.xml"), ("s", "settings", "settings.xml")]),
            ),
            ("word/header3.xml", &partie("hdr", &paragraphe("", "Pages paires"))),
            (
                "word/settings.xml",
                r#"<w:settings xmlns:w="w"><w:evenAndOddHeaders/></w:settings>"#,
            ),
        ],
    );
    assert_eq!(texte(document).await, "[Header] Pages paires\nTexte");
}

#[tokio::test]
async fn un_excel_montre_ses_feuilles_ses_dates_et_ses_formules() {
    let styles = r##"<numFmts><numFmt numFmtId="164" formatCode="#,##0.00\ &quot;€&quot;"/></numFmts><cellStyleXfs><xf numFmtId="9"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="10"/></cellXfs>"##;
    let ventes = r#"<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="inlineStr"><is><t>Total</t></is></c></row>
<row r="2"><c r="A2" s="1"><v>46023</v></c><c r="B2" s="2"><v>12.5</v></c><c r="D2" s="2"><f>B2*2</f><v>25</v></c></row>
<row r="3"><c r="A3" s="1"><v>46024</v></c><c r="B3" s="2"><v>0.30000000000000004</v></c><c r="D3" s="2"><f>B3*2</f><v>0.6</v></c></row>
<row r="9"><c r="A9" t="b"><v>1</v></c><c r="B9" s="3"><v>0.055</v></c><c r="D9"><f>SUM(D2:D3)</f></c></row>"#;
    let classeur = excel(
        &[("Ventes", ventes), ("Vide", "")],
        styles,
        &["<t>Date</t>", "<r><t>Prix</t></r><r><t> HT</t></r><rPh><t>x</t></rPh>"],
        &[
            (
                "xl/worksheets/_rels/sheet1.xml.rels",
                &relations(&[("rId1", "comments", "../comments1.xml")]),
            ),
            (
                "xl/comments1.xml",
                r#"<comments><commentList><comment ref="B2"><text><t>remise ?</t></text></comment></commentList></comments>"#,
            ),
        ],
    );
    assert_eq!(
        texte(classeur).await,
        "Workbook with 2 sheets:
- \"Ventes\": rows 1-9, columns A-D, shown from line 7
- \"Vide\": empty
[A formula is shown as [=...] after its value. A cell that repeats the formula above it or to its left shows only its value.]
[Some formulas have no saved result: only the formula is shown.]

## Sheet \"Ventes\"
|  | A | B | D |
|---|---|---|---|
| 1 | Date | Prix HT | Total |
| 2 | 2026-01-01 | 12.5 € | 25 € [=B2*2] |
| 3 | 2026-01-02 | 0.3 € | 0.6 € |
| 9 | TRUE | 5.5% | [=SUM(D2:D3)] |
[comment on B2] remise ?

## Sheet \"Vide\"
(empty)"
    );
}

#[tokio::test]
async fn une_formule_au_resultat_vide_n_est_pas_une_formule_sans_resultat() {
    // Excel garde le texte vide d'un `SI` ; un programme qui ne calcule pas laisse la place du résultat vide, sans genre.
    let vide = |n: u32| {
        format!(
            r#"<row r="{n}"><c r="A{n}"><v>{n}</v></c><c r="B{n}" t="str"><f>IF(A{n}&gt;9,A{n},"")</f><v></v></c></row>"#
        )
    };
    let lignes = [vide(1), vide(2), vide(3)].concat();
    assert_eq!(
        texte(excel(&[("Un", &lignes)], "", &[], &[])).await,
        "Workbook with 1 sheet:
- \"Un\": rows 1-3, columns A-B, shown from line 5
[A formula is shown as [=...] after its value. A cell that repeats the formula above it or to its left shows only its value.]

## Sheet \"Un\"
|  | A | B |
|---|---|---|
| 1 | 1 | \"\" [=IF(A1>9,A1,\"\")] |
| 2 | 2 |  |
| 3 | 3 |  |"
    );
    let sans = r#"<row r="1"><c r="A1"><f>1+1</f><v/></c><c r="B1"><f>2+2</f></c></row>"#;
    let lu = texte(excel(&[("Un", sans)], "", &[], &[])).await;
    assert!(
        lu.contains("[Some formulas have no saved result: only the formula is shown.]"),
        "{lu}"
    );
    assert!(lu.ends_with("| 1 | [=1+1] | [=2+2] |"), "{lu}");

    // Quatre milliards de lignes répétées, dont rien ne se voit : la première seule est montrée.
    let libre_vide = r#"<office:spreadsheet><table:table table:name="Un"><table:table-row table:number-rows-repeated="4000000000"><table:table-cell table:formula="of:=&quot;&quot;" office:value-type="string" table:number-columns-repeated="16384"/></table:table-row></table:table></office:spreadsheet>"#;
    let lu = texte(libre("spreadsheet", "", libre_vide)).await;
    assert!(!lu.contains("no saved result"), "{lu}");
    assert!(lu.ends_with("| 1 | \"\" [=\"\"] |"), "{lu}");
}

#[tokio::test]
async fn un_grand_classeur_se_lit_par_pages_et_dit_ou_est_chaque_feuille() {
    let lignes = |nombre: usize| -> String {
        (1..=nombre)
            .map(|n| format!(r#"<row r="{n}"><c r="A{n}"><v>{n}</v></c></row>"#))
            .collect()
    };
    let large: String = (1..=600).map(|_| "<c><v>123456</v></c>").collect();
    let e = Essai::new(&[(
        "grand.xlsx",
        excel(
            &[
                ("Un", &lignes(5000)),
                ("Deux", &lignes(3)),
                ("Large", &format!("<row>{large}</row>")),
            ],
            "",
            &[],
            &[],
        ),
    )]);
    let debut = e.lire("grand.xlsx").await.unwrap();
    assert!(debut.starts_with("1: Workbook with 3 sheets:\n2: - \"Un\": rows 1-5000, columns A-A, shown from line 6\n3: - \"Deux\": rows 1-3, columns A-A, shown from line 5010\n"), "{}", &debut[..300]);
    assert!(debut.ends_with("[Output truncated. Continue reading with offset: 2001]"));
    // Le sommaire dit vrai : la lecture à cette ligne tombe sur la feuille.
    assert_eq!(
        e.appeler("read", json!({"path": "grand.xlsx", "offset": 5010, "limit": 4}))
            .await
            .unwrap(),
        "5010: ## Sheet \"Deux\"\n5011: |  | A |\n5012: |---|---|\n5013: | 1 | 1 |\n\n[Output truncated. Continue reading with offset: 5014]"
    );
    let suite = e
        .appeler("read", json!({"path": "grand.xlsx", "offset": 5017}))
        .await
        .unwrap();
    assert!(!suite.contains("line truncated"));
    assert!(suite.contains("| 1 (from column FV) | 123456 |"));
    assert_eq!(suite.matches("123456").count(), 600);
}

#[tokio::test]
async fn un_powerpoint_se_lit_dans_l_ordre_avec_ses_notes() {
    let premiere = [
        forme("body", &["Moins de trajets", "Plus de vélo"]),
        forme("title", &["Notre idée"]),
        forme("sldNum", &["1"]),
        "<p:pic><p:nvPicPr><p:cNvPr id=\"4\" descr=\"Une carte\"/></p:nvPicPr></p:pic>".into(),
    ]
    .concat();
    let seconde = [
        forme("", &["Un texte libre"]),
        "<p:graphicFrame><a:tbl><a:tr><a:tc><a:txBody><a:p><a:r><a:t>Coût</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>3 M€</a:t></a:r></a:p></a:txBody></a:tc></a:tr></a:tbl></p:graphicFrame>".into(),
    ]
    .concat();
    let notes = format!(
        "<p:notes>{}{}</p:notes>",
        forme("sldNum", &["1"]),
        forme("body", &["Parler lentement"])
    );
    let document = powerpoint(
        &[&premiere, &seconde],
        &[
            (
                "ppt/slides/_rels/slide2.xml.rels",
                &relations(&[("rId1", "notesSlide", "../notesSlides/notesSlide1.xml")]),
            ),
            ("ppt/notesSlides/notesSlide1.xml", &notes),
        ],
    );
    assert_eq!(
        texte(document).await,
        "Presentation with 2 slides.

## Slide 1: Notre idée
- Moins de trajets
- Plus de vélo
[Image: Une carte]
Speaker notes:
Parler lentement

## Slide 2
Un texte libre

| Coût | 3 M€ |
|---|---|"
    );
}

#[tokio::test]
async fn les_trois_formats_de_libreoffice_se_lisent_aussi() {
    let texte_libre = libre(
        "text",
        r#"<text:list-style style:name="L1"><text:list-level-style-number text:level="1"/></text:list-style>"#,
        r#"<office:text><text:tracked-changes><text:changed-region><text:deletion><text:p>vieux</text:p></text:deletion></text:changed-region></text:tracked-changes>
<text:h text:outline-level="2">Le   projet</text:h><text:p>Un<text:s text:c="2"/>texte<text:note><text:note-citation>1</text:note-citation><text:note-body><text:p>Une note</text:p></text:note-body></text:note> long</text:p>
<text:list text:style-name="L1"><text:list-item><text:p>premier</text:p><text:list><text:list-item><text:p>dedans</text:p></text:list-item></text:list></text:list-item><text:list-item><text:p>second</text:p></text:list-item></text:list>
<text:p>Le <text:date>3 mai</text:date><office:annotation><dc:creator>Ana</dc:creator><dc:date>2026-01-01</dc:date><text:p>Sûr ?</text:p></office:annotation></text:p></office:text>"#,
    );
    assert_eq!(
        texte(texte_libre).await,
        "[Tracked changes are shown as accepted: deletions left out (1), insertions included (0).]

## Le projet
Un  texte[note 1] long
1. premier
  1. dedans
2. second
Le 3 mai[comment 1]

## Notes
[note 1] Une note

## Comments
[comment 1] Ana:
Sûr ?"
    );

    let classeur = libre(
        "spreadsheet",
        "",
        r#"<office:spreadsheet><table:table table:name="Budget"><table:table-row><table:table-cell office:value-type="string"><text:p>Jour</text:p></table:table-cell><table:table-cell table:number-columns-repeated="2" office:value-type="float" office:value="4"><text:p>4,00</text:p></table:table-cell></table:table-row>
<table:table-row table:number-rows-repeated="2"><table:table-cell office:value-type="date" office:date-value="2026-02-01"><text:p>01/02/26</text:p></table:table-cell><table:table-cell table:formula="of:=SUM([.B1:.C1])" office:value-type="currency" office:currency="EUR" office:value="8"><text:p>8 €</text:p></table:table-cell></table:table-row>
<table:table-row table:number-rows-repeated="1048573"><table:table-cell table:number-columns-repeated="16384"/></table:table-row></table:table></office:spreadsheet>"#,
    );
    assert_eq!(
        texte(classeur).await,
        "Workbook with 1 sheet:
- \"Budget\": rows 1-3, columns A-C, shown from line 5
[A formula is shown as [=...] after its value. A cell that repeats the formula above it or to its left shows only its value.]

## Sheet \"Budget\"
|  | A | B | C |
|---|---|---|---|
| 1 | Jour | 4 | 4 |
| 2 | 2026-02-01 | 8 EUR [=SUM(B1:C1)] |  |
| 3 | 2026-02-01 | 8 EUR [=SUM(B1:C1)] |  |"
    );

    let presentation = libre(
        "presentation",
        "",
        r#"<office:presentation><draw:page draw:name="p1"><draw:frame presentation:class="title"><draw:text-box><text:p>Bonjour</text:p></draw:text-box></draw:frame><draw:frame><draw:text-box><text:p>Le plan</text:p></draw:text-box></draw:frame><presentation:notes><draw:frame><draw:text-box><text:p>Sourire</text:p></draw:text-box></draw:frame></presentation:notes></draw:page></office:presentation>"#,
    );
    assert_eq!(
        texte(presentation).await,
        "[Presentation, slides: 1]\n\n## Slide 1: Bonjour\nLe plan\nSpeaker notes:\nSourire"
    );
}

/// Un style de page de LibreOffice : son nom, ce qu'il dit de la suite, et ses en-têtes et pieds de page.
fn page_de(nom: &str, contenu: &str) -> String {
    format!(r#"<style:master-page style:name="{nom}">{contenu}</style:master-page>"#)
}

/// Un en-tête ou un pied de page (`header`, `footer-first`…) fait de ces paragraphes.
fn bord(genre: &str, paragraphes: &[&str]) -> String {
    let paragraphes: String = paragraphes.iter().map(|p| format!("<text:p>{p}</text:p>")).collect();
    format!("<style:{genre}>{paragraphes}</style:{genre}>")
}

/// Un style (`paragraph`, `table`) qui commence une page de ce style, ou qui hérite d'un autre.
fn style(famille: &str, nom: &str, suite: &str) -> String {
    format!(r#"<style:style style:family="{famille}" style:name="{nom}" {suite}/>"#)
}

/// Comme Word : ceux des styles de page qui servent, une fois chacun, autour du texte de leur partie.
#[tokio::test]
async fn un_texte_libreoffice_montre_ses_en_tetes_et_ses_pieds_de_page() {
    let numero = "<text:page-number>1</text:page-number>";
    let pages = [
        // La première : la suite est en « Standard ».
        format!(
            r#"<style:master-page style:name="Garde" style:next-style-name="Standard">{}{}</style:master-page>"#,
            bord("header", &["Page de garde"]),
            bord("footer", &["Brouillon"])
        ),
        page_de(
            "Standard",
            &format!(
                "{}{}{}<style:footer><text:p>{numero}</text:p></style:footer>{}",
                bord("header", &["ACME", "Confidentiel"]),
                // Éteint : les pages paires ont le même.
                r#"<style:header-left style:display="false"><text:p>Pages paires, jamais montré</text:p></style:header-left>"#,
                bord("header-first", &["Couverture"]),
                "",
            ),
        ),
        page_de(
            "Annexe",
            &format!("{}{}", bord("header", &["ACME", "Confidentiel"]), bord("footer", &["Annexe, page", numero])),
        ),
        // L'en-tête éteint l'est aussi pour la première page.
        page_de(
            "Muette",
            &format!(
                r#"<style:header style:display="false"><text:p>Éteint</text:p></style:header>{}{}"#,
                bord("header-first", &["Éteint aussi"]),
                bord("footer", &["12 / 40"])
            ),
        ),
        page_de("Inutile", &bord("header", &["Jamais utilisé"])),
    ]
    .concat();
    let communs = [
        style("paragraph", "Chapitre", r#"style:master-page-name="Annexe""#),
        style("paragraph", "Corps", ""),
    ]
    .concat();
    let auto = [
        style("paragraph", "P1", r#"style:master-page-name="Garde""#),
        // Il hérite de « Chapitre », qui commence une page « Annexe ».
        style("paragraph", "P2", r#"style:parent-style-name="Chapitre""#),
        style(
            "paragraph",
            "P3",
            r#"style:parent-style-name="Corps" style:master-page-name="""#,
        ),
        style("table", "T1", r#"style:master-page-name="Muette""#),
    ]
    .concat();
    let corps = r#"<office:text><text:p text:style-name="P1">Titre du document</text:p><text:p text:style-name="P3">Le texte</text:p>
<text:h text:outline-level="1" text:style-name="P2">Annexes</text:h>
<table:table table:style-name="T1"><table:table-row><table:table-cell><text:p text:style-name="P1">Cellule</text:p></table:table-cell></table:table-row></table:table></office:text>"#;
    assert_eq!(
        texte(libre_en_pages("text", &auto, corps, &communs, &pages)).await,
        "[Header] Page de garde
[Header] ACME ; Confidentiel
[Header] Couverture
Titre du document
Le texte
[Footer] Brouillon

# Annexes
[Footer] Annexe, page ; 1

| Cellule |
|---|"
    );
    // Sans rien qui en demande un autre, « Standard » ; un document sans texte montre tout de même les siens.
    let vide = libre_en_pages("text", "", "<office:text><text:p/></office:text>", "", &pages);
    assert_eq!(texte(vide).await, "[Header] ACME ; Confidentiel\n[Header] Couverture");
}

#[tokio::test]
async fn un_classeur_et_une_presentation_libreoffice_aussi() {
    let cellule = r#"<table:table-row><table:table-cell office:value-type="string"><text:p>a</text:p></table:table-cell></table:table-row>"#;
    let feuille = |nom: &str, style: &str| {
        format!(r#"<table:table table:name="{nom}" table:style-name="{style}">{cellule}</table:table>"#)
    };
    let pages = [
        // Ceux que Calc met à chaque classeur neuf : le nom de la feuille n'est pas écrit dans le fichier.
        page_de(
            "Default",
            "<style:header><text:p><text:sheet-name>???</text:sheet-name></text:p></style:header><style:footer><style:region-left><text:p>Bilan 2026</text:p></style:region-left><style:region-right><text:p>Interne</text:p></style:region-right></style:footer>",
        ),
        page_de("Autre", &bord("header", &["Prévisions"])),
    ]
    .concat();
    let styles = [
        style("table", "ta1", r#"style:master-page-name="Default""#),
        style("table", "ta2", r#"style:master-page-name="Autre""#),
    ]
    .concat();
    let corps = format!(
        "<office:spreadsheet>{}{}{}</office:spreadsheet>",
        feuille("Un", "ta1"),
        feuille("Deux", "ta1"),
        feuille("Trois", "ta2")
    );
    assert_eq!(
        texte(libre_en_pages("spreadsheet", &styles, &corps, "", &pages)).await,
        "Workbook with 3 sheets:
- \"Un\": rows 1-1, columns A-A, shown from line 6
- \"Deux\": rows 1-1, columns A-A, shown from line 12
- \"Trois\": rows 1-1, columns A-A, shown from line 17

## Sheet \"Un\"
|  | A |
|---|---|
| 1 | a |
[Footer] Bilan 2026 ; Interne

## Sheet \"Deux\"
|  | A |
|---|---|
| 1 | a |

[Header] Prévisions
## Sheet \"Trois\"
|  | A |
|---|---|
| 1 | a |"
    );

    let declare = |genre: &str, nom: &str, texte: &str| {
        format!(r#"<presentation:{genre}-decl presentation:name="{nom}">{texte}</presentation:{genre}-decl>"#)
    };
    let diapositive = |style: &str, pied: &str, titre: &str| {
        format!(
            r#"<draw:page draw:style-name="{style}" presentation:use-footer-name="{pied}"><draw:frame presentation:class="title"><draw:text-box><text:p>{titre}</text:p></draw:text-box></draw:frame></draw:page>"#
        )
    };
    let drawing = |nom: &str, affiche: bool| {
        format!(
            r#"<style:style style:name="{nom}" style:family="drawing-page"><style:drawing-page-properties presentation:display-footer="{affiche}"/></style:style>"#
        )
    };
    let corps = [
        declare("footer", "f1", "Congrès 2026"),
        declare("footer", "f2", "Caché"),
        declare("footer", "f3", "3"),
        diapositive("dp1", "f1", "Bonjour"),
        diapositive("dp1", "f1", "Plan"),
        diapositive("dp2", "f2", "Suite"),
        diapositive("dp1", "f3", "Fin"),
    ]
    .concat();
    let styles = drawing("dp1", true) + &drawing("dp2", false);
    let corps = format!("<office:presentation>{corps}</office:presentation>");
    assert_eq!(
        texte(libre("presentation", &styles, &corps)).await,
        "[Presentation, slides: 4]

## Slide 1: Bonjour
[Footer] Congrès 2026

## Slide 2: Plan

## Slide 3: Suite

## Slide 4: Fin"
    );
}

#[tokio::test]
async fn un_document_vide_ou_un_long_paragraphe_se_lit_quand_meme() {
    let long = "mot ".repeat(1500);
    let e = Essai::new(&[
        ("vide.docx", word("<w:p/>", &[])),
        ("long.docx", word(&paragraphe("", &long), &[])),
    ]);
    assert_eq!(e.lire("vide.docx").await.unwrap(), "(this Word document has no text)");
    // Aucun mot perdu : une ligne trop longue serait coupée par `read`.
    let lu = e.lire("long.docx").await.unwrap();
    assert_eq!(lu.matches("mot").count(), 1500);
    assert!(lu.ends_with("(End - 4 lines in total)"), "{}", &lu[lu.len() - 60..]);
}

#[tokio::test]
async fn un_classeur_de_1904_un_onglet_graphique_et_les_annexes_d_une_diapositive() {
    let racine = relations(&[("rId1", "officeDocument", "xl/workbook.xml")]);
    let liens = relations(&[
        ("rId1", "worksheet", "worksheets/sheet1.xml"),
        ("rId2", "chartsheet", "chartsheets/sheet1.xml"),
        ("rId3", "styles", "styles.xml"),
    ]);
    let classeur = archive(&[
        ("_rels/.rels", &racine),
        ("xl/_rels/workbook.xml.rels", &liens),
        (
            "xl/workbook.xml",
            r#"<workbook><workbookPr date1904="1"/><sheets><sheet name="Jours" r:id="rId1"/><sheet name="Courbe" r:id="rId2"/></sheets></workbook>"#,
        ),
        (
            "xl/styles.xml",
            r#"<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>"#,
        ),
        (
            "xl/worksheets/sheet1.xml",
            r#"<worksheet><sheetData><row r="1"><c r="A1" s="1"><v>44561</v></c></row></sheetData></worksheet>"#,
        ),
        ("xl/chartsheets/sheet1.xml", "<chartsheet/>"),
    ]);
    // Le même jour vaut 46023 dans un classeur ordinaire : 1 462 jours d'écart.
    assert_eq!(
        texte(classeur).await,
        "Workbook with 1 sheet:
- \"Jours\": rows 1-1, columns A-A, shown from line 5
- \"Courbe\": a chart, not shown

## Sheet \"Jours\"
|  | A |
|---|---|
| 1 | 2026-01-01 |"
    );

    let schema = "<dgm:dataModel><dgm:pt><dgm:t><a:p><a:r><a:t>Récolter</a:t></a:r></a:p></dgm:t></dgm:pt><dgm:pt><dgm:t><a:p><a:r><a:t>Trier</a:t></a:r></a:p></dgm:t></dgm:pt></dgm:dataModel>";
    let presentation = powerpoint(
        &[&forme("title", &["Étapes"])],
        &[
            (
                "ppt/slides/_rels/slide1.xml.rels",
                &relations(&[
                    ("rId1", "diagramData", "../diagrams/data1.xml"),
                    ("rId2", "comments", "../comments/comment1.xml"),
                ]),
            ),
            ("ppt/diagrams/data1.xml", schema),
            (
                "ppt/comments/comment1.xml",
                "<p:cmLst><p:cm><p:text>Trop long ?</p:text></p:cm></p:cmLst>",
            ),
        ],
    );
    assert_eq!(
        texte(presentation).await,
        "Presentation with 1 slide.\n\n## Slide 1: Étapes\n- Récolter\n- Trier\n[comment] Trop long ?"
    );
}

#[tokio::test]
async fn un_document_libreoffice_protege_le_dit() {
    let manifeste = r#"<manifest:manifest><manifest:file-entry manifest:full-path="content.xml"><manifest:encryption-data manifest:checksum="x"/></manifest:file-entry></manifest:manifest>"#;
    let protege = archive(&[
        ("mimetype", "application/vnd.oasis.opendocument.text"),
        ("content.xml", "\u{1}\u{2}pas du XML"),
        ("META-INF/manifest.xml", manifeste),
    ]);
    let e = Essai::new(&[("secret.odt", protege.clone())]);
    let raison = "Cannot read secret.odt: it is protected by a password. Ask the user to save a copy without the password, then read that copy.";
    assert_eq!(e.lire("secret.odt").await.unwrap_err(), raison);
    let ecrit = json!({"path": "secret.odt", "content": "x"});
    assert!(e.appeler("write", ecrit).await.is_err());
    assert_eq!(fs::read(e.temp.path().join("secret.odt")).unwrap(), protege);
}

#[tokio::test]
async fn plus_de_dix_megaoctets_de_texte_se_dit() {
    let mille = "mot ".repeat(250);
    let cellules: String = (1..=11_000)
        .map(|n| format!(r#"<row r="{n}"><c r="A{n}" t="inlineStr"><is><t>{mille}</t></is></c></row>"#))
        .collect();
    let e = Essai::new(&[
        ("long.docx", word(&paragraphe("", &mille).repeat(11_000), &[])),
        (
            "long.xlsx",
            excel(
                &[("Un", &cellules), ("Deux", "<row><c><v>7</v></c></row>")],
                "",
                &[],
                &[],
            ),
        ),
    ]);
    assert_eq!(
        e.lire("long.docx").await.unwrap_err(),
        "long.docx is too large to read: its text exceeds 10 MB."
    );
    // Un classeur est montré jusqu'où il tient, et ses autres feuilles gardent leur place.
    let sommaire = e
        .appeler("read", json!({"path": "long.xlsx", "limit": 4}))
        .await
        .unwrap();
    let ligne = sommaire.lines().nth(2).unwrap();
    assert!(sommaire.contains("\"Un\": rows 1-11000, columns A-A"), "{sommaire}");
    let place: usize = ligne.rsplit(' ').next().unwrap().parse().unwrap();
    let suite = e
        .appeler("read", json!({"path": "long.xlsx", "offset": place - 2}))
        .await
        .unwrap();
    assert!(
        suite.contains("[This sheet is too large to show in full: it stops at row "),
        "{suite}"
    );
    assert!(
        suite.contains("## Sheet \"Deux\"") && suite.contains("| 1 | 7 |"),
        "{suite}"
    );
}

#[tokio::test]
async fn un_petit_fichier_ne_peut_pas_remplir_la_memoire() {
    // Quelques kilo-octets sur le disque : des cellules vides par millions, et un commentaire appelé mille fois.
    let ligne = r#"<w:tr><w:tc><w:tcPr><w:gridSpan w:val="65"/></w:tcPr></w:tc></w:tr>"#;
    let cellules = word(&format!("<w:tbl>{}</w:tbl>", ligne.repeat(20_000)), &[]);
    let liens = relations(&[("rId1", "comments", "comments.xml")]);
    let commentaire = format!(
        r#"<w:comments><w:comment w:id="0">{}</w:comment></w:comments>"#,
        paragraphe("", &"mot ".repeat(25_000))
    );
    let appels = word(
        &format!("<w:p>{}</w:p>", r#"<w:commentReference w:id="0"/>"#.repeat(1000)),
        &[
            ("word/_rels/document.xml.rels", &liens),
            ("word/comments.xml", &commentaire),
        ],
    );
    assert!(cellules.len() + appels.len() < 50_000);
    let e = Essai::new(&[("cellules.docx", cellules), ("appels.docx", appels)]);
    for nom in ["cellules.docx", "appels.docx"] {
        assert_eq!(
            e.lire(nom).await.unwrap_err(),
            format!("{nom} is too large to read: its text exceeds 10 MB.")
        );
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn un_arret_pendant_la_lecture_la_finit_aussitot() {
    let lignes: String = (1..=400_000)
        .map(|n| format!(r#"<row r="{n}"><c r="A{n}"><v>{n}</v></c><c r="B{n}"><v>{n}</v></c></row>"#))
        .collect();
    let e = Essai::new(&[("grand.xlsx", excel(&[("Un", &lignes)], "", &[], &[]))]);
    let annulation = Annulation::new();
    let arret = annulation.clone();
    let debut = std::time::Instant::now();
    let arrete = tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        arret.annuler();
        std::time::Instant::now()
    });
    let lu = e.appeler_sous("read", json!({"path": "grand.xlsx"}), &annulation).await;
    let depuis = arrete.await.unwrap().elapsed();
    let arret = lu.expect_err("arrêtée");
    assert_eq!(arret, "Opération annulée.", "en {:?}", debut.elapsed());
    assert!(depuis < std::time::Duration::from_secs(2), "{depuis:?}");
}

#[tokio::test]
async fn un_texte_qui_ressemble_a_un_document_reste_un_texte() {
    let utf_16 = |texte: &str| -> Vec<u8> {
        [0xFF, 0xFE]
            .into_iter()
            .chain(texte.encode_utf16().flat_map(u16::to_le_bytes))
            .collect()
    };
    let e = Essai::new(&[
        ("powershell.docx", utf_16("PK et la suite")),
        ("debut.txt", b"PK\x03\x04 et la suite".to_vec()),
        ("compte.xlsx", b"nom;prix\nvis;3\n".to_vec()),
    ]);
    assert_eq!(
        e.lire("powershell.docx").await.unwrap(),
        "1: \u{feff}PK et la suite\n\n(End - 1 lines in total)"
    );
    assert!(e.lire("debut.txt").await.unwrap().contains("et la suite"));
    assert!(
        e.lire("compte.xlsx")
            .await
            .unwrap()
            .starts_with("1: nom;prix\n2: vis;3")
    );
    for nom in ["powershell.docx", "debut.txt", "compte.xlsx"] {
        let ecrit = json!({"path": nom, "content": "autre"});
        assert!(e.appeler("write", ecrit).await.is_ok(), "{nom}");
    }
}

/// Du texte nommé « .docx » ne s'ouvrirait pas dans Word : le même refus que sur un document existant.
#[tokio::test]
async fn un_document_neuf_ne_s_ecrit_pas_comme_du_texte() {
    let e = Essai::new(&[("vrai.docx", word(&paragraphe("", "Bonjour"), &[]))]);
    let ecrire = async |nom: &str| e.appeler("write", json!({"path": nom, "content": "Bonjour"})).await;
    let refus = ecrire("vrai.docx").await.unwrap_err();
    assert_eq!(
        ecrire("lettres/neuf.DOCX").await.unwrap_err(),
        refus.replace("vrai.docx", "lettres/neuf.DOCX")
    );
    for (nom, genre) in [
        ("a.xlsx", "an Excel workbook"),
        ("a.odt", "a LibreOffice"),
        ("a.pdf", "a PDF"),
    ] {
        let genre = genre.trim_start_matches("an ").trim_start_matches("a ");
        assert!(ecrire(nom).await.unwrap_err().contains(genre), "{nom}");
    }
    assert_eq!(fs::read_dir(e.temp.path()).unwrap().count(), 1);
    for nom in ["neuf.txt", "tableau.csv", "page.html"] {
        assert!(ecrire(nom).await.is_ok(), "{nom}");
    }
}

#[tokio::test]
async fn un_fichier_abime_piege_ou_ancien_dit_exactement_pourquoi() {
    let entier = word(&paragraphe("", "Bonjour"), &[]);
    let mut coupe = entier.clone();
    coupe.truncate(entier.len() / 2);
    let mut retourne = entier.clone();
    let place = entier
        .windows(17)
        .position(|octets| octets == b"word/document.xml")
        .unwrap()
        + 30;
    for octet in &mut retourne[place..place + 40] {
        *octet ^= 0x5A;
    }
    let bombe = format!("<w:p><w:r><w:t>{}</w:t></w:r></w:p>", "a".repeat(17 * 1024 * 1024));
    // Une entité déclarée n'est jamais remplacée : ni « billion laughs », ni fichier de l'ordinateur.
    let entites = r#"<!DOCTYPE w:document [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;"><!ENTITY f SYSTEM "file:///C:/Windows/win.ini">]><w:document><w:body><w:p><w:r><w:t>x&b;&f;</w:t></w:r></w:p></w:body></w:document>"#;
    let racine = relations(&[("rId1", "officeDocument", "word/document.xml")]);
    let e = Essai::new(&[
        ("coupe.docx", coupe),
        ("retourne.docx", retourne),
        ("mal-ferme.docx", word("<w:p><w:r></w:p>", &[])),
        ("bombe.docx", word(&bombe, &[])),
        (
            "entites.docx",
            archive(&[("_rels/.rels", &racine), ("word/document.xml", entites)]),
        ),
        (
            "dehors.xlsx",
            archive(&[(
                "_rels/.rels",
                &relations(&[("rId1", "officeDocument", "!http://exemple.test/x.xml")]),
            )]),
        ),
        ("simple.zip", archive(&[("a.txt", "bonjour")])),
        ("vieux.doc", ancien("WordDocument")),
        ("vieux.xls", ancien("Workbook")),
        ("vieux.ppt", ancien("PowerPoint Document")),
        ("protege.docx", ancien("EncryptedPackage")),
        ("message.msg", ancien("__nameid_version1.0")),
    ]);
    // Une archive dont la table manque n'est plus reconnaissable.
    assert_eq!(
        e.lire("coupe.docx").await.unwrap_err(),
        "Cannot read binary file: coupe.docx"
    );
    assert!(e.lire("retourne.docx").await.is_err());
    let mal_ferme = e.lire("mal-ferme.docx").await.unwrap_err();
    assert!(
        mal_ferme.starts_with("Unable to read mal-ferme.docx: the file is damaged (word/document.xml near byte "),
        "{mal_ferme}"
    );
    assert_eq!(
        e.lire("bombe.docx").await.unwrap_err(),
        "bombe.docx is too large to read: one of its elements exceeds 16 MB."
    );
    assert_eq!(
        e.lire("entites.docx").await.unwrap(),
        "1: x&b;&f;\n\n(End - 1 lines in total)"
    );
    for nom in ["dehors.xlsx", "simple.zip", "message.msg"] {
        assert_eq!(
            e.lire(nom).await.unwrap_err(),
            format!("Cannot read binary file: {nom}")
        );
    }
    for (nom, attendu) in [
        (
            "vieux.doc",
            "it is in the old .doc format of Word. Ask the user to save it as .docx, then read that file.",
        ),
        (
            "vieux.xls",
            "it is in the old .xls format of Excel. Ask the user to save it as .xlsx, then read that file.",
        ),
        (
            "vieux.ppt",
            "it is in the old .ppt format of PowerPoint. Ask the user to save it as .pptx, then read that file.",
        ),
        (
            "protege.docx",
            "it is protected by a password. Ask the user to save a copy without the password, then read that copy.",
        ),
    ] {
        assert_eq!(e.lire(nom).await.unwrap_err(), format!("Cannot read {nom}: {attendu}"));
    }
}

#[tokio::test]
async fn edit_et_write_ne_touchent_pas_a_un_document() {
    let document = word(&paragraphe("", "Bonjour"), &[]);
    // Reconnu à son contenu, quelle que soit son extension.
    let e = Essai::new(&[
        ("a.docx", document.clone()),
        ("b.txt", document.clone()),
        ("c.xls", ancien("Workbook")),
    ]);
    e.lire("a.docx").await.unwrap();
    for nom in ["a.docx", "b.txt"] {
        let refus = format!(
            "{nom} is a Word document, not a text file: read can show its text, but edit and write would break it. Nothing was written. To change it, use a program or a script made for this format."
        );
        let modifie = json!({"path": nom, "oldString": "Bonjour", "newString": "Salut"});
        assert_eq!(e.appeler("edit", modifie).await.unwrap_err(), refus);
        let ecrit = json!({"path": nom, "content": "Salut"});
        assert_eq!(e.appeler("write", ecrit).await.unwrap_err(), refus);
        assert_eq!(fs::read(e.temp.path().join(nom)).unwrap(), document);
    }
    let refus = e
        .appeler("write", json!({"path": "c.xls", "content": "x"}))
        .await
        .unwrap_err();
    assert!(
        refus.starts_with("Nothing was written. Cannot read c.xls: it is in the old"),
        "{refus}"
    );
    assert_eq!(fs::read(e.temp.path().join("c.xls")).unwrap(), ancien("Workbook"));
}
