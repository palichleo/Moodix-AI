//! L'outil `webfetch` contre de faux sites sur cet ordinateur (le faux Internet : 127.0.0.1, permis pour ces essais
//! seulement, et un faux annuaire) : ce qu'il rend au modèle, ce qu'il refuse avant même de demander, l'accord qu'il
//! demande, les types qu'il lit et ceux qu'il refuse, avec leurs textes exacts. Rien ne sort sur le réseau.

#![allow(
    clippy::unwrap_used,
    clippy::panic,
    reason = "des aides d'essai, hors des fonctions d'essai où cfg(test) les permet"
)]

use std::net::IpAddr;
use std::path::Path;
use std::sync::{Arc, Mutex};

use axolithe_core::{Annulation, Probleme};
use axolithe_outils::image::Images;
use axolithe_outils::web::Toile;
use axolithe_outils::{Accord, Boite, Contexte, Demande, Genre, Limites, Options, Rendu, Workspace, outils_d_agent};
use futures_util::future::BoxFuture;
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

/// Un faux site : chaque chemin a son type et son corps.
async fn site(pages: Vec<(&'static str, u16, &'static str, Vec<u8>)>) -> (u16, Arc<Mutex<usize>>) {
    site_qui(pages, |_| {}).await
}

/// Un faux site qui dit chaque chemin demandé à `vu` avant d'y répondre.
async fn site_qui(
    pages: Vec<(&'static str, u16, &'static str, Vec<u8>)>,
    vu: impl Fn(&str) + Send + Sync + 'static,
) -> (u16, Arc<Mutex<usize>>) {
    let vu = Arc::new(vu);
    let ecoute = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = ecoute.local_addr().unwrap().port();
    let vues = Arc::new(Mutex::new(0));
    let notees = vues.clone();
    let pages = Arc::new(pages);
    tokio::spawn(async move {
        while let Ok((mut flux, _)) = ecoute.accept().await {
            let (pages, notees, vu) = (pages.clone(), notees.clone(), vu.clone());
            tokio::spawn(async move {
                let mut lu = Vec::new();
                let mut tampon = [0u8; 4096];
                while !lu.windows(4).any(|w| w == b"\r\n\r\n") {
                    match flux.read(&mut tampon).await {
                        Ok(0) | Err(_) => return,
                        Ok(n) => lu.extend_from_slice(&tampon[..n]),
                    }
                }
                *notees.lock().unwrap() += 1;
                let demande = String::from_utf8_lossy(&lu).to_string();
                let chemin = demande.split(' ').nth(1).unwrap_or("/").to_string();
                vu(&chemin);
                let (statut, genre, corps) = pages
                    .iter()
                    .find(|(c, ..)| *c == chemin)
                    .map_or((404, "text/plain", b"absente".to_vec()), |(_, s, g, c)| {
                        (*s, *g, c.clone())
                    });
                let tete = format!(
                    "HTTP/1.1 {statut} X\r\nConnection: close\r\nContent-Type: {genre}\r\nContent-Length: {}\r\n\r\n",
                    corps.len()
                );
                let _ = flux.write_all(tete.as_bytes()).await;
                let _ = flux.write_all(&corps).await;
                let _ = flux.shutdown().await;
            });
        }
    });
    (port, vues)
}

fn ip(texte: &str) -> IpAddr {
    texte.parse().unwrap()
}

struct Essai {
    temp: tempfile::TempDir,
}

impl Essai {
    fn new() -> Self {
        Self {
            temp: tempfile::tempdir().unwrap(),
        }
    }

    fn boite(&self, octets: usize, images: Option<Arc<dyn Images>>) -> Boite {
        self.boite_avec(octets, images, &[])
    }

    /// Une boîte dont le faux annuaire connaît aussi `noms`.
    fn boite_sur(&self, octets: usize, noms: &[(&str, IpAddr)]) -> Boite {
        self.boite_avec(octets, None, noms)
    }

    fn boite_avec(&self, octets: usize, images: Option<Arc<dyn Images>>, noms: &[(&str, IpAddr)]) -> Boite {
        let mut annuaire = vec![("site.test", ip("127.0.0.1")), ("maison.test", ip("192.168.1.9"))];
        annuaire.extend_from_slice(noms);
        let travail = self.temp.path().join("travail");
        std::fs::create_dir_all(&travail).unwrap();
        outils_d_agent(Options {
            creation: true,
            workspace: Workspace::dossier(&travail).unwrap(),
            limites: Limites {
                octets,
                dossier: Some(self.temp.path().join("sorties")),
            },
            images,
            interprete: None,
            web: Some(axolithe_outils::web::Lecture {
                toile: Toile::pour_essais(&annuaire, &[ip("127.0.0.1")]).unwrap(),
                icones: Some(self.temp.path().join("icones")),
            }),
            recherche: None,
        })
    }
}

/// Retient chaque demande et répond `oui`.
struct Repond {
    oui: bool,
    demandes: Mutex<Vec<Demande>>,
}

impl Repond {
    fn new(oui: bool) -> Self {
        Self {
            oui,
            demandes: Mutex::new(Vec::new()),
        }
    }
}

impl Accord for Repond {
    fn demander<'a>(&'a self, demande: &'a Demande) -> BoxFuture<'a, bool> {
        self.demandes.lock().unwrap().push(demande.clone());
        Box::pin(async move { self.oui })
    }
}

async fn lire(boite: &Boite, arguments: Value, accord: &dyn Accord) -> (Rendu, bool) {
    let annulation = Annulation::new();
    let contexte = Contexte {
        accord,
        annulation: &annulation,
        lanceur: None,
        messager: None,
        ecoute: None,
        temoin: None,
    };
    let sortie = boite
        .appeler("webfetch", &arguments.to_string(), &contexte)
        .await
        .unwrap();
    (sortie.rendu, sortie.echoue)
}

async fn texte(boite: &Boite, arguments: Value, accord: &dyn Accord) -> String {
    match lire(boite, arguments, accord).await.0 {
        Rendu::Texte(texte) => texte,
        Rendu::Image { .. }
        | Rendu::Commande { .. }
        | Rendu::Ecriture { .. }
        | Rendu::Conversations { .. }
        | Rendu::Apercu { .. } => {
            panic!("pas un texte")
        }
    }
}

const PAGE: &str = r#"<html><head><title>Bonjour</title><link rel="icon" href="/i.png"></head>
<body><nav>Menu</nav><main><h1>Titre</h1><p>Un <a href="/b">lien</a>.</p></main></body></html>"#;

#[tokio::test]
async fn une_page_est_rendue_en_markdown_avec_son_adresse_et_son_titre_apres_l_accord() {
    let (port, _) = site(vec![("/a", 200, "text/html; charset=utf-8", PAGE.as_bytes().to_vec())]).await;
    let essai = Essai::new();
    let boite = essai.boite(50 * 1024, None);
    let accord = Repond::new(true);
    let adresse = format!("http://site.test:{port}/a");
    let rendu = texte(&boite, json!({"url": adresse}), &accord).await;
    assert_eq!(
        rendu,
        format!("URL: {adresse}\nTitle: Bonjour\n\n# Titre\n\nUn [lien](http://site.test:{port}/b).")
    );
    let demandes = accord.demandes.lock().unwrap().clone();
    assert_eq!(demandes.len(), 1);
    assert_eq!(
        (
            demandes[0].outil.as_str(),
            demandes[0].genre,
            demandes[0].detail.as_str()
        ),
        ("webfetch", Genre::Web, adresse.as_str())
    );
    assert!(demandes[0].lecture_seule);
    // En texte, et telle quelle.
    let brut = texte(&boite, json!({"url": adresse, "format": "html"}), &accord).await;
    assert!(brut.ends_with(PAGE), "{brut}");
    let simple = texte(&boite, json!({"url": adresse, "format": "text"}), &accord).await;
    assert!(
        simple.contains("Titre") && !simple.contains("# Titre") && !simple.contains("Menu"),
        "{simple}"
    );
}

#[tokio::test]
async fn une_adresse_de_la_maison_est_refusee_sans_rien_demander() {
    let essai = Essai::new();
    let boite = essai.boite(50 * 1024, None);
    let accord = Repond::new(true);
    for (adresse, attendu) in [
        (
            "http://192.168.1.1/admin",
            "Error: Refused: this address is on this computer or its local network (192.168.1.1). Only public web addresses can be fetched.",
        ),
        (
            "http://localhost:8797/",
            "Error: Refused: localhost is a name of this computer or its local network. Only public web addresses can be fetched.",
        ),
        ("file:///C:/Windows/win.ini", "Error: URL must use http:// or https://"),
        (
            "https://moi:secret@site.test/",
            "Error: URL must not include credentials",
        ),
    ] {
        let (rendu, echoue) = lire(&boite, json!({"url": adresse}), &accord).await;
        assert!(echoue);
        assert_eq!(rendu, Rendu::Texte(attendu.into()), "{adresse}");
    }
    assert!(
        accord.demandes.lock().unwrap().is_empty(),
        "rien n'est demandé pour une adresse refusée d'office"
    );
    // Un nom qui mène à la maison : demandé (son nom est public), puis refusé avant toute connexion.
    let (rendu, _) = lire(&boite, json!({"url": "http://maison.test/"}), &accord).await;
    assert_eq!(
        rendu,
        Rendu::Texte(
            "Error: Refused: this address is on this computer or its local network (192.168.1.9). Only public web addresses can be fetched."
                .into()
        )
    );
}

#[tokio::test]
async fn refusee_par_vous_la_page_n_est_pas_demandee_au_site() {
    let (port, vues) = site(vec![("/a", 200, "text/html", PAGE.as_bytes().to_vec())]).await;
    let essai = Essai::new();
    let boite = essai.boite(50 * 1024, None);
    let (rendu, echoue) = lire(
        &boite,
        json!({"url": format!("http://site.test:{port}/a")}),
        &Repond::new(false),
    )
    .await;
    assert!(echoue);
    assert_eq!(
        rendu,
        Rendu::Texte("Error: the user did not allow this webfetch call (fetch). Do not retry it unchanged.".into())
    );
    assert_eq!(*vues.lock().unwrap(), 0);
}

#[tokio::test]
async fn chaque_type_est_lu_ou_refuse_avec_son_texte_exact() {
    let latin =
        b"<html><head><meta charset=\"iso-8859-1\"><title>Caf\xe9</title></head><body><p>d\xe9j\xe0</p></body></html>";
    let (port, _) = site(vec![
        ("/donnees", 200, "application/json", br#"{"nom":"axolithe"}"#.to_vec()),
        ("/notes.txt", 200, "text/plain; charset=utf-8", "ligne une\nligne deux".as_bytes().to_vec()),
        ("/doc.pdf", 200, "application/pdf", b"%PDF-1.7".to_vec()),
        ("/image.png", 200, "image/png", b"\x89PNG\r\n\x1a\n".to_vec()),
        ("/latin", 200, "text/html", latin.to_vec()),
        (
            "/app",
            200,
            "text/html",
            br#"<html><head><title>App</title><script src="/a.js"></script></head><body><div id="app"></div></body></html>"#
                .to_vec(),
        ),
    ])
    .await;
    let essai = Essai::new();
    let boite = essai.boite(50 * 1024, None);
    let accord = Repond::new(true);
    let base = format!("http://site.test:{port}");
    let lu = |chemin: &str| json!({"url": format!("{base}{chemin}")});
    assert_eq!(
        texte(&boite, lu("/donnees"), &accord).await,
        format!("URL: {base}/donnees\n\n{{\"nom\":\"axolithe\"}}")
    );
    assert_eq!(
        texte(&boite, lu("/notes.txt"), &accord).await,
        format!("URL: {base}/notes.txt\n\nligne une\nligne deux")
    );
    assert_eq!(
        texte(&boite, lu("/doc.pdf"), &accord).await,
        "Error: Unsupported fetched file content type: application/pdf"
    );
    assert_eq!(
        texte(&boite, lu("/image.png"), &accord).await,
        "Error: Unsupported fetched image content type: image/png"
    );
    assert_eq!(
        texte(&boite, lu("/latin"), &accord).await,
        format!("URL: {base}/latin\nTitle: Café\n\ndéjà")
    );
    assert_eq!(
        texte(&boite, lu("/app"), &accord).await,
        format!("URL: {base}/app\nTitle: App\n\nThis page seems to need JavaScript; its text could not be read.")
    );
    assert_eq!(
        texte(&boite, lu("/absente"), &accord).await,
        "Error: Request failed with status code: 404 (Not Found)"
    );
}

/// Une copie réduite d'essai : l'adresse `data:` dit la taille du fichier gardé.
struct Copie;

impl Images for Copie {
    fn copie<'a>(&'a self, chemin: &'a Path, _: &'a Annulation) -> BoxFuture<'a, Result<String, Probleme>> {
        let octets = std::fs::metadata(chemin).map(|m| m.len()).unwrap_or(0);
        Box::pin(async move { Ok(format!("data:image/png;base64,{octets}")) })
    }
}

#[tokio::test]
async fn une_image_est_montree_au_modele_qui_les_voit() {
    let (port, _) = site(vec![(
        "/image.png",
        200,
        "image/png",
        b"\x89PNG\r\n\x1a\n1234".to_vec(),
    )])
    .await;
    let essai = Essai::new();
    let boite = essai.boite(50 * 1024, Some(Arc::new(Copie)));
    let adresse = format!("http://site.test:{port}/image.png");
    let (rendu, echoue) = lire(&boite, json!({"url": adresse}), &Repond::new(true)).await;
    assert!(!echoue);
    assert_eq!(
        rendu,
        Rendu::Image {
            adresse: "data:image/png;base64,12".into(),
            texte: format!("Image fetched from {adresse}"),
        }
    );
    // Le fichier de passage n'est pas gardé.
    let restes: Vec<_> = std::fs::read_dir(essai.temp.path().join("sorties")).unwrap().collect();
    assert!(restes.is_empty());
}

#[tokio::test]
async fn une_longue_page_est_bornee_a_la_fenetre_et_gardee_entiere() {
    let longue: String = (0..3000).map(|i| format!("<p>Ligne {i}</p>")).collect();
    let corps = format!("<html><body><main>{longue}</main></body></html>");
    let (port, _) = site(vec![("/longue", 200, "text/html", corps.into_bytes())]).await;
    let essai = Essai::new();
    let boite = essai.boite(8 * 1024, None);
    let rendu = texte(
        &boite,
        json!({"url": format!("http://site.test:{port}/longue")}),
        &Repond::new(true),
    )
    .await;
    assert!(rendu.len() < 9 * 1024, "{}", rendu.len());
    assert!(rendu.contains("Ligne 0") && rendu.contains("Ligne 2999"));
    assert!(rendu.contains("full output saved to "), "{rendu}");
}

#[tokio::test]
async fn l_outil_dit_au_modele_le_texte_et_les_arguments_d_opencode() {
    let essai = Essai::new();
    let boite = essai.boite(8 * 1024, None);
    let outil = boite.trouver("webfetch").unwrap();
    assert_eq!(
        outil.spec().description,
        "Fetch content from an HTTP or HTTPS URL and return it as text, markdown, or HTML. Markdown is the default.\n\nThis tool is read-only. Large text results may be replaced with a preview while the complete output is retained in managed storage."
    );
    assert_eq!(outil.spec().parametres["required"], json!(["url"]));
    assert_eq!(
        outil.spec().parametres["properties"]["format"]["enum"],
        json!(["text", "markdown", "html"])
    );
    // Sans client du web, pas d'outil.
    let sans = outils_d_agent(Options {
        creation: true,
        workspace: Workspace::dossier(essai.temp.path()).unwrap(),
        limites: Limites {
            octets: 8 * 1024,
            dossier: None,
        },
        images: None,
        interprete: None,
        web: None,
        recherche: None,
    });
    assert!(sans.trouver("webfetch").is_none());
}

#[tokio::test]
async fn l_icone_du_site_est_gardee_une_fois_et_jamais_un_svg() {
    let png = b"\x89PNG\r\n\x1a\nicone".to_vec();
    let (port, vues) = site(vec![
        ("/a", 200, "text/html", PAGE.as_bytes().to_vec()),
        ("/b", 200, "text/html", PAGE.as_bytes().to_vec()),
        ("/i.png", 200, "image/png", png.clone()),
    ])
    .await;
    let essai = Essai::new();
    let boite = essai.boite(50 * 1024, None);
    let accord = Repond::new(true);
    texte(&boite, json!({"url": format!("http://site.test:{port}/a")}), &accord).await;
    let icones = essai.temp.path().join("icones");
    assert_eq!(std::fs::read(icones.join("site.test")).unwrap(), png);
    // Une autre page du même site : l'icône n'est pas redemandée (une demande pour la page seulement).
    let avant = *vues.lock().unwrap();
    texte(&boite, json!({"url": format!("http://site.test:{port}/b")}), &accord).await;
    assert_eq!(*vues.lock().unwrap(), avant + 1);

    // Une icône en SVG : rien n'est gardé, et le site est noté sans icône pour ne pas la redemander.
    let svg = r#"<html><head><link rel="icon" href="/i.svg"></head><body><p>x</p></body></html>"#;
    let (autre, _) = site(vec![
        ("/a", 200, "text/html", svg.as_bytes().to_vec()),
        (
            "/i.svg",
            200,
            "image/svg+xml",
            b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>".to_vec(),
        ),
    ])
    .await;
    let essai = Essai::new();
    let boite = Essai::boite_sur(&essai, 50 * 1024, &[("svg.test", ip("127.0.0.1"))]);
    texte(&boite, json!({"url": format!("http://svg.test:{autre}/a")}), &accord).await;
    let icones = essai.temp.path().join("icones");
    assert!(!icones.join("svg.test").exists());
    assert!(icones.join("svg.test.absente").exists());
}

/// Arrêtée pendant qu'elle cherche l'icône, la lecture ne note pas le site sans icône.
#[tokio::test]
async fn l_arret_ne_prive_pas_un_site_de_son_icone() {
    let essai = Essai::new();
    let boite = essai.boite(50 * 1024, None);
    let annulation = Annulation::new();
    let (port, _) = {
        let arret = annulation.clone();
        site_qui(
            vec![("/a", 200, "text/html", PAGE.as_bytes().to_vec())],
            move |chemin| {
                if chemin == "/i.png" {
                    arret.annuler();
                }
            },
        )
        .await
    };
    let contexte = Contexte {
        accord: &Repond::new(true),
        annulation: &annulation,
        lanceur: None,
        messager: None,
        ecoute: None,
        temoin: None,
    };
    let demande = json!({"url": format!("http://site.test:{port}/a")}).to_string();
    let _ = boite.appeler("webfetch", &demande, &contexte).await;
    assert!(!essai.temp.path().join("icones").join("site.test.absente").exists());
}

/// Un million de blocs l'un dans l'autre : la page se lirait pendant des minutes. L'arrêt et le délai valent pour elle aussi, et
/// le reste d'Axolithe répond pendant ce temps.
#[tokio::test]
async fn une_page_sans_fin_a_lire_s_arrete_au_delai() {
    let (port, _) = site(vec![("/a", 200, "text/html", "<div>".repeat(1_000_000).into_bytes())]).await;
    let essai = Essai::new();
    let boite = essai.boite(50 * 1024, None);
    let url = format!("http://site.test:{port}/a");
    let debut = std::time::Instant::now();
    let dit = texte(&boite, json!({"url": url, "timeout": 2}), &Repond::new(true)).await;
    assert_eq!(dit, "Error: Request timed out after 2 s");
    assert!(debut.elapsed() < std::time::Duration::from_secs(20));
}

#[tokio::test]
async fn un_delai_demesure_est_ramene_au_plus_long() {
    let (port, _) = site(vec![("/a", 200, "text/plain", b"Bonjour.".to_vec())]).await;
    let essai = Essai::new();
    let boite = essai.boite(50 * 1024, None);
    let url = format!("http://site.test:{port}/a");
    let dit = texte(&boite, json!({"url": url, "timeout": 1e30}), &Repond::new(true)).await;
    assert!(dit.ends_with("Bonjour."), "{dit}");
}

/// Un faux Exa sur le faux Internet : la même réponse à toute recherche.
async fn faux_exa(statut: u16, genre: &'static str, corps: String) -> axolithe_outils::web::Exa {
    let (port, _) = site(vec![("/mcp", statut, genre, corps.into_bytes())]).await;
    let toile = Toile::pour_essais(&[("exa.test", ip("127.0.0.1"))], &[ip("127.0.0.1")]).unwrap();
    axolithe_outils::web::Exa::pour_essais(toile, &format!("http://exa.test:{port}/mcp"))
}

fn boite_de_recherche(essai: &Essai, exa: axolithe_outils::web::Exa) -> Boite {
    outils_d_agent(Options {
        creation: true,
        workspace: Workspace::dossier(essai.temp.path()).unwrap(),
        limites: Limites {
            octets: 50 * 1024,
            dossier: Some(essai.temp.path().join("sorties")),
        },
        images: None,
        interprete: None,
        web: None,
        recherche: Some(exa),
    })
}

async fn chercher(boite: &Boite, requete: &str, accord: &dyn Accord) -> (String, bool) {
    let annulation = Annulation::new();
    let contexte = Contexte {
        accord,
        annulation: &annulation,
        lanceur: None,
        messager: None,
        ecoute: None,
        temoin: None,
    };
    let sortie = boite
        .appeler("websearch", &json!({"query": requete}).to_string(), &contexte)
        .await
        .unwrap();
    match sortie.rendu {
        Rendu::Texte(texte) => (texte, sortie.echoue),
        Rendu::Image { .. }
        | Rendu::Commande { .. }
        | Rendu::Ecriture { .. }
        | Rendu::Conversations { .. }
        | Rendu::Apercu { .. } => {
            panic!("pas un texte")
        }
    }
}

#[tokio::test]
async fn une_recherche_rend_les_resultats_comme_opencode_apres_l_accord() {
    let texte = "Title: AVIF image format\nURL: https://caniuse.com/avif\nPublished: N/A\nAuthor: N/A\nHighlights:\nLe décodage AVIF.";
    let flux = format!(
        "event: message\ndata: {}\n\n",
        json!({"jsonrpc": "2.0", "id": 1, "result": {"content": [{"type": "text", "text": texte}]}})
    );
    let essai = Essai::new();
    let boite = boite_de_recherche(&essai, faux_exa(200, "text/event-stream", flux).await);
    let accord = Repond::new(true);
    let (rendu, echoue) = chercher(&boite, " webview2 avif ", &accord).await;
    assert!(!echoue);
    assert_eq!(
        rendu,
        "## [AVIF image format](https://caniuse.com/avif)\n\nLe décodage AVIF."
    );
    let demandes = accord.demandes.lock().unwrap().clone();
    assert_eq!(
        (
            demandes[0].outil.as_str(),
            demandes[0].genre,
            demandes[0].detail.as_str()
        ),
        ("websearch", Genre::Recherche, "webview2 avif")
    );
    // Le texte d'OpenCode, sans le choix d'un service qui n'existe pas ici, avec l'année.
    let outil = boite.trouver("websearch").unwrap();
    assert!(outil.spec().description.starts_with(
        "Search the web. Use this for current information beyond knowledge cutoff.\n\nThe current year is "
    ));
    assert_eq!(outil.spec().parametres["required"], json!(["query"]));
}

#[tokio::test]
async fn une_recherche_refusee_ou_vide_le_dit_jamais_en_silence() {
    let essai = Essai::new();
    let oui = Repond::new(true);
    let limite = boite_de_recherche(&essai, faux_exa(429, "text/plain", "Too many".into()).await);
    assert_eq!(
        chercher(&limite, "x", &oui).await,
        ("Error: Web search rate limited (HTTP 429)".into(), true)
    );
    let refuse = boite_de_recherche(&essai, faux_exa(403, "text/plain", "Forbidden".into()).await);
    assert_eq!(
        chercher(&refuse, "x", &oui).await,
        ("Error: Web search request failed (HTTP 403)".into(), true)
    );
    let vide = json!({"jsonrpc": "2.0", "id": 1, "result": {"content": [{"type": "text", "text": ""}]}}).to_string();
    let rien = boite_de_recherche(&essai, faux_exa(200, "application/json", vide).await);
    assert_eq!(
        chercher(&rien, "x", &oui).await,
        ("No search results found. Please try a different query.".into(), false)
    );
    // Refusée par vous : Exa n'est pas joint.
    let (port, vues) = site(vec![("/mcp", 200, "application/json", b"{}".to_vec())]).await;
    let toile = Toile::pour_essais(&[("exa.test", ip("127.0.0.1"))], &[ip("127.0.0.1")]).unwrap();
    let exa = axolithe_outils::web::Exa::pour_essais(toile, &format!("http://exa.test:{port}/mcp"));
    let boite = boite_de_recherche(&essai, exa);
    assert_eq!(
        chercher(&boite, "x", &Repond::new(false)).await,
        (
            "Error: the user did not allow this websearch call (search). Do not retry it unchanged.".into(),
            true
        )
    );
    assert_eq!(*vues.lock().unwrap(), 0);
    assert_eq!(
        chercher(&boite, "  ", &oui).await,
        ("Error: Websearch query is empty".into(), true)
    );
}
