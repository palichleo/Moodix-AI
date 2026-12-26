//! `read` sur des PDF : ses colonnes, son ordre de lecture, ce qu'il dit d'une page sans texte, et un fichier abîmé ou
//! piégé qui ne touche jamais Axolithe. Ce programme d'essais joue aussi le lecteur à part (`role_lecteur`).

#![allow(
    clippy::unwrap_used,
    clippy::panic,
    reason = "des aides d'essai, hors des fonctions d'essai où cfg(test) les permet"
)]

#[path = "pdf/fabrique.rs"]
mod fabrique;

use std::fs;
use std::io::Write as _;
use std::path::Path;
use std::time::{Duration, Instant};

use axolithe_core::Annulation;
use axolithe_outils::{Accord, Boite, Contexte, Demande, Limites, Options, Workspace, outils_d_agent};
use fabrique::{Page, deux_colonnes, ecrit, facture, fichier, flux, mot, numerisee, page, pdf, tableau_large};
use futures_util::future::{BoxFuture, join_all};
use serde_json::json;

const ROLE: [&str; 4] = ["role_lecteur", "--exact", "--nocapture", "-q"];

/// Le lecteur à part, comme `axolithe lire-pdf <fichier>` : le fichier suit les arguments du rôle.
#[test]
fn role_lecteur() {
    let arguments: Vec<_> = std::env::args_os().skip(1).collect();
    if arguments.len() == ROLE.len() + 1 && arguments[..ROLE.len()] == ROLE.map(std::ffi::OsString::from) {
        axolithe_outils::pdf::lire_a_part(Path::new(&arguments[ROLE.len()]));
    }
}

struct Oui;

impl Accord for Oui {
    fn demander<'a>(&'a self, _: &'a Demande) -> BoxFuture<'a, bool> {
        Box::pin(async { true })
    }
}

fn boite(dossier: &Path) -> Boite {
    axolithe_outils::pdf::definir_lecteur(std::env::current_exe().unwrap(), ROLE.map(Into::into).to_vec());
    outils_d_agent(Options {
        creation: false,
        workspace: Workspace::dossier(dossier).unwrap(),
        limites: Limites {
            octets: 50 * 1024,
            dossier: None,
        },
        images: None,
        interprete: None,
        web: None,
        recherche: None,
    })
}

async fn appeler(
    boite: &Boite,
    nom: &str,
    arguments: serde_json::Value,
    annulation: &Annulation,
) -> Result<String, String> {
    let contexte = Contexte {
        accord: &Oui,
        annulation,
        lanceur: None,
        messager: None,
        ecoute: None,
        temoin: None,
    };
    let sortie = match boite.appeler(nom, &arguments.to_string(), &contexte).await {
        Ok(sortie) => sortie,
        // Arrêté pendant l'appel.
        Err(probleme) => return Err(probleme.texte()),
    };
    let texte = sortie.rendu.en_texte();
    if sortie.echoue {
        Err(texte.strip_prefix("Error: ").unwrap_or(&texte).to_owned())
    } else {
        Ok(texte)
    }
}

/// Ce que `read` rend de ce PDF.
async fn lire(contenu: &[u8]) -> Result<String, String> {
    let temp = tempfile::tempdir().unwrap();
    // Le nom ne dit pas que c'est un PDF : ses premiers octets, oui.
    fs::write(temp.path().join("document"), contenu).unwrap();
    appeler(
        &boite(temp.path()),
        "read",
        json!({"path": "document"}),
        &Annulation::new(),
    )
    .await
}

/// Le texte rendu, sans les numéros de ligne ni la fin que `read` ajoute.
async fn texte(contenu: &[u8]) -> String {
    let lu = lire(contenu).await.unwrap();
    let (corps, _) = lu.rsplit_once("\n\n").unwrap();
    corps
        .lines()
        .map(|ligne| ligne.split_once(": ").map_or("", |(_, texte)| texte))
        .collect::<Vec<_>>()
        .join("\n")
}

#[tokio::test]
async fn une_facture_garde_chaque_montant_devant_son_nom() {
    let infos = "/Title (Facture 118) /Author (Menuiserie) /CreationDate (D:20260115103000+01'00')";
    let lu = texte(&pdf(&[facture()], infos)).await;
    assert_eq!(
        lu,
        "\
PDF, 1 page
Title: Facture 118
Author: Menuiserie
Created: 2026-01-15

--- Page 1 of 1 ---
FACTURE n° 2026-118

Menuiserie Hélène Ouvré   Client : Garage des Tilleuls
12 rue de l’Église        4 avenue du Château
69001 Lyon                38000 Grenoble

Désignation            Qté  Prix unitaire             Montant
Porte en chêne massif    2       1 240,00             2 480,00
Pose et réglage          1         350,00               350,00
Poignée laiton          12           8,50               102,00

                            Total HT                  2 932,00 €
                            TVA 20 %                    586,40 €
                            Total TTC                 3 518,40 €

Paiement à 30 jours par virement. Aucun escompte."
    );
}

#[tokio::test]
async fn un_tableau_large_garde_ses_cases_vides() {
    let lu = texte(&pdf(&[tableau_large()], "")).await;
    let (_, tableau) = lu.split_once("--- Page 1 of 1 ---\n").unwrap();
    assert_eq!(
        tableau,
        "\
Poste           Janv.  Févr.  Mars  Avril  Mai   Juin  Juil.  Août  Sept.  Oct.  Nov.  Déc.
Loyer           1000    1001  1002   1003  1004  1005   1006  1007   1008  1009  1010  1011
Énergie         2000    2001  2002   2003  2004  2005   2006  2007   2008  2009  2010  2011
Assurance auto  3000                 3003               3006               3009
Salaires        4000    4001  4002   4003  4004  4005   4006  4007   4008  4009  4010  4011"
    );
}

#[tokio::test]
async fn deux_colonnes_de_texte_se_lisent_l_une_apres_l_autre() {
    let lu = texte(&pdf(&[deux_colonnes()], "")).await;
    let place = |mots: &str| lu.find(mots).unwrap_or_else(|| panic!("{mots} : {lu}"));
    assert!(place("La forêt et la rivière") < place("Le premier chapitre"));
    assert!(place("La fin de la colonne de gauche") < place("La colonne de droite prend la suite"));
    assert!(lu.trim_end().ends_with('7'), "le numéro de la page en dernier : {lu}");
    // Jamais les deux colonnes sur la même ligne.
    assert!(
        !lu.lines()
            .any(|ligne| ligne.contains("forêt.") && ligne.contains("vallée"))
    );
}

/// Les cellules de deux lignes d'un tableau sont des phrases, elles aussi : elles restent devant leur nom.
#[tokio::test]
async fn un_tableau_de_phrases_n_est_pas_un_article() {
    let mut dessins = Vec::new();
    for rang in 0..6 {
        let y = 700.0 - rang as f32 * 40.0;
        dessins.push(ecrit(50.0, y, &format!("Obligation numéro {rang} du bailleur envers")));
        dessins.push(ecrit(50.0, y - 12.0, "le preneur, selon les termes du contrat"));
        dessins.push(ecrit(310.0, y, &format!("Réponse numéro {rang} du preneur, qui")));
        dessins.push(ecrit(310.0, y - 12.0, "accepte cette clause sans aucune réserve"));
    }
    let lu = texte(&pdf(&[page(&dessins)], "")).await;
    for rang in 0..6 {
        let ligne = lu
            .lines()
            .find(|ligne| ligne.contains(&format!("Obligation numéro {rang}")))
            .unwrap();
        assert!(ligne.contains(&format!("Réponse numéro {rang}")), "{lu}");
    }
}

#[tokio::test]
async fn les_accents_les_ligatures_et_un_sommaire_se_lisent() {
    let dessins = [
        ecrit(50.0, 700.0, "Où est l’œuvre ? Ça coûte 12 € – déjà payé."),
        mot("F4", 12.0, 50.0, 650.0, "la Bamme et l Aer"),
        ecrit(50.0, 600.0, "Introduction . . . . . . . . . . . . . . . ."),
        ecrit(500.0, 600.0, "12"),
        ecrit(50.0, 586.0, "Annexes ............................"),
        ecrit(500.0, 586.0, "140"),
    ];
    let lu = texte(&pdf(&[page(&dessins)], "")).await;
    assert!(lu.contains("Où est l’œuvre ? Ça coûte 12 € – déjà payé."), "{lu}");
    assert!(lu.contains("la flamme et l fier"), "{lu}");
    assert!(lu.contains("Introduction  12\nAnnexes       140"), "{lu}");
}

#[tokio::test]
async fn une_page_tournee_se_lit_comme_les_autres() {
    let droite = texte(&pdf(&[facture()], "")).await;
    let mut tournee = facture();
    tournee.attributs = "/Rotate 90";
    assert_eq!(texte(&pdf(&[tournee], "")).await, droite);
    // Une page en paysage : la feuille est couchée, et le dessin tourné avec elle.
    let paysage = Page {
        dessin: [&b"0 1 -1 0 842 0 cm\n"[..], &facture().dessin].concat(),
        attributs: "/MediaBox [0 0 842 595] /Rotate 90",
    };
    assert!(
        texte(&pdf(&[paysage], ""))
            .await
            .contains("Total TTC                 3 518,40 €")
    );
}

#[tokio::test]
async fn une_police_sans_table_de_caracteres_ne_se_fait_pas_passer_pour_du_texte() {
    // Les numéros des lettres dans leur police, écrits tels quels : « Le contrat est conclu… » décalé de 29.
    let brouille =
        "Le contrat est conclu entre les parties pour une duree de trois ans renouvelable une fois avec accord ecrit";
    let mut dessins = Vec::new();
    for rang in 0..4 {
        let codes: String = brouille
            .bytes()
            .map(|octet| format!("{:04X}", u32::from(octet) - 29))
            .collect();
        dessins.push(format!("BT /F3 8 Tf 30 {} Td <{codes}> Tj ET\n", 700 - rang * 14).into_bytes());
    }
    let lu = texte(&pdf(&[page(&dessins)], "")).await;
    assert!(
        lu.contains("looks garbled") || lu.contains("Le contrat est conclu"),
        "{lu}"
    );
}

#[tokio::test]
async fn une_page_numerisee_se_dit_au_milieu_des_autres() {
    let pages = [
        facture(),
        page(&[numerisee()]),
        page(&[numerisee()]),
        page(&[]),
        deux_colonnes(),
    ];
    let lu = texte(&pdf(&pages, "")).await;
    assert!(lu.contains("Total TTC"), "{lu}");
    assert!(
        lu.contains("\n\n[Pages 2 to 3: image only, no text]\n\n[Page 4: no text]\n\n--- Page 5 of 5 ---\n"),
        "{lu}"
    );
    // Une facture sur un papier à en-tête en image n'est pas un document numérisé.
    let fond = texte(&pdf(&[page(&[numerisee(), facture().dessin])], "")).await;
    assert!(fond.contains("Total TTC") && !fond.contains("image only"), "{fond}");
}

/// Lu pour une question posée à chaque fichier : un scan n'a pas de texte, et des pages en image ne passent pas sans un mot.
#[tokio::test]
async fn un_pdf_numerise_n_est_pas_pris_pour_un_texte_lu() {
    let temp = axolithe_essais::dossier().unwrap();
    let _ = boite(temp.path());
    let lire = async |pages: &[Page]| {
        let chemin = temp.path().join(format!("{}.pdf", pages.len()));
        fs::write(&chemin, pdf(pages, "")).unwrap();
        axolithe_outils::chaque_fichier::texte_de(&chemin, None, &[], &Annulation::new()).await
    };
    assert!(
        lire(&[page(&[numerisee()])])
            .await
            .unwrap_err()
            .au_modele
            .contains("It is a scan")
    );
    let (texte, manque) = lire(&[facture(), page(&[numerisee()])]).await.unwrap();
    assert!(texte.contains("Total TTC") && manque.au_modele.contains("pages are pictures"));
    assert_eq!(manque.a_l_utilisateur, "Des pages en image n’ont pas été lues");
    assert_eq!(
        lire(&[facture(), facture(), facture()]).await.unwrap().1,
        Default::default()
    );
}

#[tokio::test]
async fn un_pdf_numerise_le_dit_d_emblee_et_son_texte_reconnu_est_pris() {
    let lu = texte(&pdf(&[page(&[numerisee()]), page(&[numerisee()])], "")).await;
    assert_eq!(
        lu,
        "PDF, 2 pages\nThis PDF is only pictures of pages (a scan): there is no text in it to read. Do not guess what it says. Tell the user, and ask for a version with text, or for the passages that matter.\n\n[Pages 1 to 2: image only, no text]"
    );
    // Le texte qu'un logiciel de numérisation pose sans se voir.
    let cache = [&b"3 Tr\n"[..], &ecrit(50.0, 700.0, "Acte de vente du 3 mars 1998")].concat();
    let lu = texte(&pdf(&[page(&[numerisee(), cache])], "")).await;
    assert!(lu.contains("recognized by another program"), "{lu}");
    assert!(lu.contains("Acte de vente du 3 mars 1998"), "{lu}");
}

#[tokio::test]
async fn cinq_cents_pages_se_parcourent_et_la_deuxieme_lecture_est_immediate() {
    let pages: Vec<Page> = (0..500)
        .map(|rang| {
            page(&[
                ecrit(50.0, 700.0, &format!("Texte de la page {}", rang + 1)),
                facture().dessin,
            ])
        })
        .collect();
    let temp = tempfile::tempdir().unwrap();
    fs::write(temp.path().join("long.pdf"), pdf(&pages, "")).unwrap();
    let boite = boite(temp.path());
    let debut = appeler(&boite, "read", json!({"path": "long.pdf"}), &Annulation::new())
        .await
        .unwrap();
    assert!(debut.contains("1: PDF, 500 pages\n"), "{debut}");
    assert!(debut.contains("[Output truncated. Continue reading with offset: "));
    let (_, reste) = debut.split_once(" p.401=").unwrap();
    let ligne: usize = reste.split_whitespace().next().unwrap().parse().unwrap();
    let avant = Instant::now();
    let suite = appeler(
        &boite,
        "read",
        json!({"path": "long.pdf", "offset": ligne, "limit": 12}),
        &Annulation::new(),
    )
    .await
    .unwrap();
    assert!(avant.elapsed() < Duration::from_secs(2), "{:?}", avant.elapsed());
    assert!(
        suite.starts_with(&format!("{ligne}: --- Page 401 of 500 ---\n")),
        "{suite}"
    );
    assert!(suite.contains("Texte de la page 401"), "{suite}");
    // Le fichier change : son nouveau texte est lu.
    fs::write(
        temp.path().join("long.pdf"),
        pdf(&[page(&[ecrit(50.0, 700.0, "Autre")])], ""),
    )
    .unwrap();
    let neuf = appeler(&boite, "read", json!({"path": "long.pdf"}), &Annulation::new())
        .await
        .unwrap();
    assert!(neuf.contains("PDF, 1 page") && neuf.contains("Autre"), "{neuf}");
}

#[tokio::test]
async fn un_pdf_abime_ou_protege_dit_quoi_faire() {
    let entier = pdf(&[facture()], "");
    for (cas, contenu) in [("vide", b"%PDF-1.7\n".to_vec()), ("coupé", entier[..200].to_vec())] {
        let dit = lire(&contenu).await.unwrap_err();
        assert!(
            dit.starts_with("Unable to read document: the file is damaged ("),
            "{cas} : {dit}"
        );
        assert!(dit.contains("Ask the user for another copy"), "{cas} : {dit}");
    }
    // Coupé plus loin, sa table manque : ce qui reste se lit, ou l'erreur le dit.
    for part in 1..8 {
        match lire(&entier[..entier.len() * part / 8]).await {
            Ok(lu) => assert!(lu.contains("PDF, ") || lu.contains("no text"), "{lu}"),
            Err(dit) => assert!(dit.contains("Ask the user"), "{dit}"),
        }
    }
    let cle = "00".repeat(32);
    let protege = fichier(
        &[
            b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
            b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>".to_vec(),
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R >>".to_vec(),
            flux("", &ecrit(50.0, 700.0, "secret")),
            format!("<< /Filter /Standard /V 1 /R 2 /O <{cle}> /U <{cle}> /P -4 >>").into_bytes(),
        ],
        "/Encrypt 5 0 R /ID [<00112233445566778899AABBCCDDEEFF> <00112233445566778899AABBCCDDEEFF>]",
    );
    let dit = lire(&protege).await.unwrap_err();
    assert!(
        dit.starts_with("Cannot read document: it is protected by a password. Ask the user"),
        "{dit}"
    );
}

/// Un dessin de 256 Mio, tout en blancs, qui tient dans 256 Kio.
fn bombe() -> Vec<u8> {
    let mut encodeur = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::best());
    let blancs = vec![b' '; 1 << 20];
    for _ in 0..256 {
        encodeur.write_all(&blancs).unwrap();
    }
    fichier(
        &[
            b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
            b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>".to_vec(),
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R >>".to_vec(),
            flux("/Filter /FlateDecode", &encodeur.finish().unwrap()),
        ],
        "",
    )
}

/// Des milliers de petits dessins qui se connaissent tous : la bibliothèque y prend toute la mémoire qu'on lui laisse. Un
/// tableur en écrit de tels (firecrawl/pdf-inspector n° 676).
fn dessins_sans_fin() -> Vec<u8> {
    const NOMBRE: usize = 8000;
    let appels: String = (0..NOMBRE).map(|rang| format!("/X{rang} Do\n")).collect();
    let noms: String = (0..NOMBRE).map(|rang| format!("/X{rang} {} 0 R ", rang + 6)).collect();
    let mut objets = vec![
        b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
        b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>".to_vec(),
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources 5 0 R /Contents 4 0 R >>".to_vec(),
        flux("", appels.as_bytes()),
        format!("<< /XObject << {noms} >> >>").into_bytes(),
    ];
    let dessin = flux(
        "/Type /XObject /Subtype /Form /BBox [0 0 5 5] /Resources 5 0 R",
        b"0 0 5 5 re f",
    );
    objets.extend(std::iter::repeat_n(dessin, NOMBRE));
    fichier(&objets, "")
}

#[tokio::test]
async fn un_pdf_piege_ne_coute_que_sa_reponse() {
    for piege in [bombe(), dessins_sans_fin()] {
        match lire(&piege).await {
            Ok(lu) => assert!(lu.contains("no text"), "{lu}"),
            Err(dit) => assert!(
                dit.contains("too large to read") && dit.contains("Ask the user"),
                "{dit}"
            ),
        }
    }
    // Des pages qui se contiennent elles-mêmes, une table qui renvoie à elle-même, un dessin qui s'appelle lui-même.
    let page_en_boucle = fichier(
        &[
            b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
            b"<< /Type /Pages /Count 2 /Kids [2 0 R 3 0 R] /Parent 2 0 R >>".to_vec(),
            b"<< /Type /Page /Parent 2 0 R /Contents 3 0 R /Resources 3 0 R /MediaBox 3 0 R >>".to_vec(),
        ],
        "/Prev 9",
    );
    let dessin_en_boucle = fichier(
        &[
            b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
            b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>".to_vec(),
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources 5 0 R /Contents 4 0 R >>".to_vec(),
            flux("", b"/X Do /X Do\n"),
            b"<< /XObject << /X 6 0 R >> >>".to_vec(),
            flux(
                "/Type /XObject /Subtype /Form /BBox [0 0 595 842] /Resources 5 0 R",
                b"/X Do /X Do /X Do\n",
            ),
        ],
        "",
    );
    let imbrique = fichier(&["[".repeat(200_000).into_bytes()], "");
    for piege in [page_en_boucle, dessin_en_boucle, imbrique] {
        let debut = Instant::now();
        // Une réponse, quelle qu'elle soit, et vite.
        if let Err(dit) = lire(&piege).await {
            assert!(dit.contains("Ask the user"), "{dit}");
        }
        assert!(debut.elapsed() < Duration::from_secs(30), "{:?}", debut.elapsed());
    }
    // Axolithe lit toujours.
    assert!(texte(&pdf(&[facture()], "")).await.contains("Total TTC"));
}

#[tokio::test(flavor = "multi_thread")]
async fn huit_lectures_a_la_fois_rendent_chacune_son_texte() {
    let temp = tempfile::tempdir().unwrap();
    for rang in 0..8 {
        let contenu = pdf(
            &[page(&[
                ecrit(50.0, 700.0, &format!("Document {rang}")),
                facture().dessin,
            ])],
            "",
        );
        fs::write(temp.path().join(format!("{rang}.pdf")), contenu).unwrap();
    }
    let (boite, annulation) = (boite(temp.path()), Annulation::new());
    let lectures = (0..16).map(|rang| {
        appeler(
            &boite,
            "read",
            json!({"path": format!("{}.pdf", rang % 8)}),
            &annulation,
        )
    });
    for (rang, lu) in join_all(lectures).await.into_iter().enumerate() {
        let lu = lu.unwrap();
        assert!(
            lu.contains(&format!("Document {}\n", rang % 8)) && lu.contains("Total TTC"),
            "{lu}"
        );
    }
}

#[tokio::test]
async fn l_arret_demande_pendant_une_extraction_la_finit() {
    let temp = tempfile::tempdir().unwrap();
    let pages: Vec<Page> = (0..3000).map(|_| facture()).collect();
    fs::write(temp.path().join("long.pdf"), pdf(&pages, "")).unwrap();
    let (boite, annulation) = (boite(temp.path()), Annulation::new());
    let debut = Instant::now();
    let (lu, ()) = tokio::join!(
        appeler(&boite, "read", json!({"path": "long.pdf"}), &annulation),
        async {
            tokio::time::sleep(Duration::from_millis(100)).await;
            annulation.annuler();
        }
    );
    assert!(lu.is_err(), "{lu:?}");
    assert!(debut.elapsed() < Duration::from_secs(10), "{:?}", debut.elapsed());
    // Plus personne ne tient le fichier : il s'efface.
    fs::remove_file(temp.path().join("long.pdf")).unwrap();
}

#[tokio::test]
async fn un_chemin_accentue_et_long_se_lit() {
    let temp = tempfile::tempdir().unwrap();
    let mut dossier = temp.path().to_owned();
    for _ in 0..6 {
        dossier.push("Été à la mer – dossiers de l’année écoulée & suivante");
    }
    fs::create_dir_all(&dossier).unwrap();
    let nom = "Facture n° 118 (été).pdf";
    fs::write(dossier.join(nom), pdf(&[facture()], "")).unwrap();
    assert!(dossier.join(nom).as_os_str().len() > 300);
    let chemin = dossier.join(nom);
    let lu = appeler(&boite(temp.path()), "read", json!({"path": chemin}), &Annulation::new())
        .await
        .unwrap();
    assert!(lu.contains("Total TTC"), "{lu}");
}

#[tokio::test]
async fn edit_et_write_n_abiment_pas_un_pdf() {
    let temp = tempfile::tempdir().unwrap();
    let contenu = pdf(&[facture()], "");
    fs::write(temp.path().join("f.pdf"), &contenu).unwrap();
    let boite = boite(temp.path());
    for (outil, arguments) in [
        ("write", json!({"path": "f.pdf", "content": "x"})),
        ("edit", json!({"path": "f.pdf", "old_string": "a", "new_string": "b"})),
    ] {
        let dit = appeler(&boite, outil, arguments, &Annulation::new()).await.unwrap_err();
        assert!(dit.starts_with("f.pdf is a PDF, not a text file"), "{dit}");
    }
    assert_eq!(fs::read(temp.path().join("f.pdf")).unwrap(), contenu);
    // Un fichier qui parle d'un PDF n'en est pas un.
    fs::write(temp.path().join("notes.txt"), "Un PDF commence par %PDF-1.7.").unwrap();
    let lu = appeler(&boite, "read", json!({"path": "notes.txt"}), &Annulation::new())
        .await
        .unwrap();
    assert!(lu.starts_with("1: Un PDF commence par"), "{lu}");
}

/// Des PDF abîmés au hasard, toujours le même : une réponse à chaque fois, et vite. `AXOLITHE_VARIANTES` en règle le nombre.
#[tokio::test(flavor = "multi_thread")]
async fn un_pdf_abime_au_hasard_donne_toujours_une_reponse() {
    let entier = pdf(&[facture(), page(&[numerisee()]), tableau_large()], "/Title (Essai)");
    let variantes: u64 = std::env::var("AXOLITHE_VARIANTES")
        .ok()
        .and_then(|n| n.parse().ok())
        .unwrap_or(40);
    for graine in 1..=variantes {
        let mut hasard = graine.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
        let mut tirer = |sous: usize| {
            hasard ^= hasard << 13;
            hasard ^= hasard >> 7;
            hasard ^= hasard << 17;
            (hasard % sous as u64) as usize
        };
        let mut octets = entier.clone();
        for _ in 0..=tirer(12) {
            let place = tirer(octets.len());
            octets[place] = if tirer(2) == 0 {
                b'0' + tirer(10) as u8
            } else {
                tirer(256) as u8
            };
        }
        if tirer(4) == 0 {
            let (a, b) = (tirer(octets.len()), tirer(octets.len()));
            octets.drain(a.min(b)..a.max(b));
        }
        let debut = Instant::now();
        match lire(&octets).await {
            Ok(lu) => assert!(!lu.is_empty()),
            // L'en-tête touché, ce n'est plus un PDF.
            Err(dit) => assert!(
                dit.contains("Ask the user") || dit.contains("binary"),
                "{graine} : {dit}"
            ),
        }
        assert!(
            debut.elapsed() < Duration::from_secs(30),
            "{graine} : {:?}",
            debut.elapsed()
        );
    }
}
