//! Des PDF écrits à la main, les plus petits qui portent ce que chaque essai regarde. Les polices : `F1` Helvetica, `F2`
//! Helvetica grasse, `F3` une police composée sans table de caractères, `F4` une police dont une lettre vaut « fi ».

/// Une page : ce qu'elle dessine, et ses attributs en plus (`/Rotate 90`).
#[derive(Clone, Default)]
pub struct Page {
    pub dessin: Vec<u8>,
    pub attributs: &'static str,
}

pub fn page(dessins: &[Vec<u8>]) -> Page {
    Page {
        dessin: dessins.concat(),
        attributs: "",
    }
}

/// Le code d'un caractère dans l'alphabet de Windows, celui des polices `F1` et `F2`.
fn code(caractere: char) -> u8 {
    match caractere {
        '€' => 0x80,
        '’' => 0x92,
        '–' => 0x96,
        'œ' => 0x9C,
        autre => u8::try_from(u32::from(autre)).unwrap(),
    }
}

/// `texte` écrit à la hauteur `y`, à partir de `x`.
pub fn mot(police: &str, taille: f32, x: f32, y: f32, texte: &str) -> Vec<u8> {
    let mut sortie = format!("BT /{police} {taille} Tf {x} {y} Td (").into_bytes();
    for caractere in texte.chars() {
        let code = code(caractere);
        if matches!(code, b'(' | b')' | b'\\') {
            sortie.push(b'\\');
        }
        sortie.push(code);
    }
    sortie.extend(b") Tj ET\n");
    sortie
}

pub fn ecrit(x: f32, y: f32, texte: &str) -> Vec<u8> {
    mot("F1", 10.0, x, y, texte)
}

/// Un nombre fini à droite à `x` : chiffres de 0,556 cadratin, espaces, virgules et points de 0,278.
pub fn a_droite(x: f32, y: f32, texte: &str) -> Vec<u8> {
    let large: f32 = texte
        .chars()
        .map(|c| if matches!(c, ' ' | ',' | '.') { 2.78 } else { 5.56 })
        .sum();
    ecrit(x - large, y, texte)
}

/// Une image qui couvre toute la page, comme un document numérisé.
pub fn numerisee() -> Vec<u8> {
    b"q 595 0 0 842 0 0 cm /Im1 Do Q\n".to_vec()
}

/// Un objet avec son flux.
pub fn flux(attributs: &str, octets: &[u8]) -> Vec<u8> {
    [
        format!("<< {attributs} /Length {} >>\nstream\n", octets.len()).as_bytes(),
        octets,
        b"\nendstream",
    ]
    .concat()
}

/// Les objets numérotés à partir de 1 (le premier est le catalogue), avec leur table et leur fin.
pub fn fichier(objets: &[Vec<u8>], fin: &str) -> Vec<u8> {
    let mut sortie = b"%PDF-1.7\n%\xE2\xE3\xCF\xD3\n".to_vec();
    let mut places = Vec::new();
    for (rang, objet) in objets.iter().enumerate() {
        places.push(sortie.len());
        sortie.extend(format!("{} 0 obj\n", rang + 1).as_bytes());
        sortie.extend(objet);
        sortie.extend(b"\nendobj\n");
    }
    let table = sortie.len();
    sortie.extend(format!("xref\n0 {}\n0000000000 65535 f \n", objets.len() + 1).as_bytes());
    for place in places {
        sortie.extend(format!("{place:010} 00000 n \n").as_bytes());
    }
    sortie.extend(
        format!(
            "trailer\n<< /Size {} /Root 1 0 R {fin} >>\nstartxref\n{table}\n%%EOF\n",
            objets.len() + 1
        )
        .as_bytes(),
    );
    sortie
}

/// Ce que toutes les pages partagent, après le catalogue (1) et la liste des pages (2).
const PARTAGES: [&str; 9] = [
    "<< /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R /F4 8 0 R >> /XObject << /Im1 10 0 R >> >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type0 /BaseFont /Inconnue /Encoding /Identity-H /DescendantFonts [7 0 R] >>",
    "<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Inconnue /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 600 /FontDescriptor 11 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding /ToUnicode 9 0 R >>",
    "",
    "",
    "<< /Type /FontDescriptor /FontName /Inconnue /Flags 4 /FontBBox [0 0 1000 1000] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 >>",
];

/// Un PDF de ces pages ; `infos` : ce que le document dit de lui (`/Title (…)`).
pub fn pdf(pages: &[Page], infos: &str) -> Vec<u8> {
    let table = "/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /F4 def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange 3 beginbfchar <41> <00660069> <42> <0066006C> <20> <0020> endbfchar 1 beginbfrange <61> <7A> <0061> endbfrange endcmap end end";
    let premiere = 3 + PARTAGES.len();
    let enfants: Vec<String> = (0..pages.len())
        .map(|rang| format!("{} 0 R", premiere + rang * 2))
        .collect();
    let mut objets = vec![
        b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
        format!(
            "<< /Type /Pages /Count {} /Kids [{}] >>",
            pages.len(),
            enfants.join(" ")
        )
        .into_bytes(),
    ];
    for (rang, partage) in PARTAGES.iter().enumerate() {
        objets.push(match rang {
            6 => flux("", table.as_bytes()),
            7 => flux(
                "/Type /XObject /Subtype /Image /Width 8 /Height 8 /BitsPerComponent 8 /ColorSpace /DeviceGray",
                &[200; 64],
            ),
            _ => partage.as_bytes().to_vec(),
        });
    }
    for (rang, page) in pages.iter().enumerate() {
        objets.push(
            format!(
                "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources 3 0 R /Contents {} 0 R {} >>",
                premiere + rang * 2 + 1,
                page.attributs
            )
            .into_bytes(),
        );
        objets.push(flux("", &page.dessin));
    }
    objets.push(format!("<< {infos} >>").into_bytes());
    let fin = format!("/Info {} 0 R", objets.len());
    fichier(&objets, &fin)
}

/// Une facture : deux adresses côte à côte, un tableau sans traits aux nombres finis à droite, des totaux à droite.
pub fn facture() -> Page {
    let mut dessins = vec![
        mot("F2", 18.0, 50.0, 780.0, "FACTURE n° 2026-118"),
        ecrit(50.0, 740.0, "Menuiserie Hélène Œuvré".replace('Œ', "O").as_str()),
        ecrit(350.0, 740.0, "Client : Garage des Tilleuls"),
        ecrit(50.0, 726.0, "12 rue de l’Église"),
        ecrit(350.0, 726.0, "4 avenue du Château"),
        ecrit(50.0, 712.0, "69001 Lyon"),
        ecrit(350.0, 712.0, "38000 Grenoble"),
        mot("F2", 10.0, 50.0, 660.0, "Désignation"),
        mot("F2", 10.0, 300.0, 660.0, "Qté"),
        mot("F2", 10.0, 370.0, 660.0, "Prix unitaire"),
        mot("F2", 10.0, 490.0, 660.0, "Montant"),
    ];
    let lignes = [
        ("Porte en chêne massif", "2", "1 240,00", "2 480,00"),
        ("Pose et réglage", "1", "350,00", "350,00"),
        ("Poignée laiton", "12", "8,50", "102,00"),
    ];
    for (rang, (nom, nombre, prix, montant)) in lignes.iter().enumerate() {
        let y = 640.0 - rang as f32 * 16.0;
        dessins.extend([
            ecrit(50.0, y, nom),
            a_droite(320.0, y, nombre),
            a_droite(430.0, y, prix),
            a_droite(530.0, y, montant),
        ]);
    }
    for (rang, (nom, montant)) in [
        ("Total HT", "2 932,00"),
        ("TVA 20 %", "586,40"),
        ("Total TTC", "3 518,40"),
    ]
    .iter()
    .enumerate()
    {
        let y = 570.0 - rang as f32 * 16.0;
        dessins.extend([ecrit(370.0, y, nom), a_droite(530.0, y, montant), ecrit(535.0, y, "€")]);
    }
    dessins.push(ecrit(50.0, 480.0, "Paiement à 30 jours par virement. Aucun escompte."));
    page(&dessins)
}

/// Douze mois et leur total, en petits caractères, et des cases vides.
pub fn tableau_large() -> Page {
    const MOIS: [&str; 12] = [
        "Janv.", "Févr.", "Mars", "Avril", "Mai", "Juin", "Juil.", "Août", "Sept.", "Oct.", "Nov.", "Déc.",
    ];
    let mut dessins = vec![mot("F2", 7.0, 30.0, 700.0, "Poste")];
    for (rang, mois) in MOIS.iter().enumerate() {
        dessins.push(mot("F2", 7.0, 110.0 + rang as f32 * 38.0, 700.0, mois));
    }
    for (ligne, poste) in ["Loyer", "Énergie", "Assurance auto", "Salaires"].iter().enumerate() {
        let y = 688.0 - ligne as f32 * 12.0;
        dessins.push(mot("F1", 7.0, 30.0, y, poste));
        for rang in 0..12 {
            // L'assurance ne se paie que tous les trois mois : ses autres cases sont vides.
            if ligne == 2 && rang % 3 != 0 {
                continue;
            }
            let montant = format!("{}", 1000 * (ligne + 1) + rang);
            dessins.push(mot("F1", 7.0, 110.0 + rang as f32 * 38.0, y, &montant));
        }
    }
    page(&dessins)
}

/// Un article : un titre sur toute la largeur, deux colonnes de texte, une ligne de bas de page.
pub fn deux_colonnes() -> Page {
    let gauche = [
        "Le premier chapitre commence ici, dans la",
        "colonne de gauche, et parle de la forêt.",
        "Les arbres y sont grands et le sol reste",
        "humide toute l’année, même en plein été.",
        "La fin de la colonne de gauche est là.",
    ];
    let droite = [
        "La colonne de droite prend la suite avec",
        "la rivière, qui descend vers la vallée.",
        "On y trouve des truites et des loutres,",
        "surtout le matin quand tout est calme.",
        "La fin de la colonne de droite est là.",
    ];
    let mut dessins = vec![mot("F2", 16.0, 170.0, 780.0, "La forêt et la rivière")];
    for rang in 0..30 {
        let y = 740.0 - rang as f32 * 14.0;
        dessins.push(ecrit(50.0, y, gauche[if rang == 29 { 4 } else { rang % 4 }]));
        dessins.push(ecrit(310.0, y, droite[if rang == 29 { 4 } else { rang % 4 }]));
    }
    dessins.push(mot("F1", 8.0, 290.0, 40.0, "7"));
    page(&dessins)
}
