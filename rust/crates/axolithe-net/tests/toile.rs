//! Le web lu pour l'agent, contre de faux sites sur cet ordinateur : le faux Internet (127.0.0.1, permis pour ces
//! essais seulement) et un faux annuaire. Rien ne sort sur le réseau. Les refus d'office sont le cœur de la sûreté :
//! une adresse de la maison n'est jamais jointe, qu'elle soit écrite, obtenue par un nom ou par une redirection.

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "des essais : un échec fait tomber l'essai"
)]

use std::net::IpAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axolithe_core::Annulation;
use axolithe_net::toile::{Demande, ErreurWeb, Refus, Toile};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

/// Une réponse d'un faux site : statut, en-têtes, corps ; `attente` avant de répondre.
#[derive(Clone, Default)]
struct Repondu {
    statut: u16,
    entetes: Vec<(String, String)>,
    corps: Vec<u8>,
    sans_longueur: bool,
    attente: Option<Duration>,
}

fn page(statut: u16, corps: &str) -> Repondu {
    Repondu {
        statut,
        entetes: vec![("Content-Type".into(), "text/html; charset=utf-8".into())],
        corps: corps.as_bytes().to_vec(),
        ..Repondu::default()
    }
}

fn redirection(vers: &str) -> Repondu {
    Repondu {
        statut: 302,
        entetes: vec![("Location".into(), vers.into())],
        ..Repondu::default()
    }
}

/// Un faux site sur 127.0.0.1 ; il note chaque demande (première ligne et en-têtes).
async fn site(repondre: impl Fn(&str) -> Repondu + Send + Sync + 'static) -> (u16, Arc<Mutex<Vec<String>>>) {
    let ecoute = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = ecoute.local_addr().unwrap().port();
    let vues = Arc::new(Mutex::new(Vec::new()));
    let repondre = Arc::new(repondre);
    let notees = vues.clone();
    tokio::spawn(async move {
        while let Ok((mut flux, _)) = ecoute.accept().await {
            let (repondre, notees) = (repondre.clone(), notees.clone());
            tokio::spawn(async move {
                let mut lu = Vec::new();
                let mut tampon = [0u8; 4096];
                while !lu.windows(4).any(|w| w == b"\r\n\r\n") {
                    match flux.read(&mut tampon).await {
                        Ok(0) | Err(_) => return,
                        Ok(n) => lu.extend_from_slice(&tampon[..n]),
                    }
                }
                let demande = String::from_utf8_lossy(&lu).to_string();
                let chemin = demande.split(' ').nth(1).unwrap_or("/").to_string();
                notees.lock().unwrap().push(demande);
                let r = repondre(&chemin);
                if let Some(attente) = r.attente {
                    tokio::time::sleep(attente).await;
                }
                let mut tete = format!("HTTP/1.1 {} X\r\nConnection: close\r\n", r.statut);
                for (nom, valeur) in &r.entetes {
                    tete.push_str(&format!("{nom}: {valeur}\r\n"));
                }
                if !r.sans_longueur {
                    tete.push_str(&format!("Content-Length: {}\r\n", r.corps.len()));
                }
                tete.push_str("\r\n");
                let _ = flux.write_all(tete.as_bytes()).await;
                let _ = flux.write_all(&r.corps).await;
                let _ = flux.shutdown().await;
            });
        }
    });
    (port, vues)
}

fn ip(texte: &str) -> IpAddr {
    texte.parse().unwrap()
}

/// Le faux Internet : `site.test` et `autre.test` sur 127.0.0.1 (permis) ; `maison.test` sur le réseau de la
/// maison ; `piege.test` mène à cet ordinateur sans être permis ; `double.test` a une adresse publique et une locale.
fn toile() -> Toile {
    Toile::pour_essais(
        &[
            ("site.test", ip("127.0.0.1")),
            ("autre.test", ip("127.0.0.1")),
            ("maison.test", ip("192.168.1.20")),
            ("double.test", ip("93.184.215.14")),
            ("double.test", ip("10.0.0.7")),
        ],
        &[ip("127.0.0.1")],
    )
    .unwrap()
}

fn demande(adresse: &str) -> Demande<'_> {
    Demande {
        adresse,
        accept: "text/html",
        delai: axolithe_essais::AU_PLUS,
        max_octets: 1024 * 1024,
    }
}

async fn charger(toile: &Toile, adresse: &str) -> Result<axolithe_net::toile::Reponse, ErreurWeb> {
    toile.charger(&demande(adresse), &Annulation::new()).await
}

#[tokio::test]
async fn une_page_publique_est_lue_avec_son_type() {
    let (port, vues) = site(|_| page(200, "<title>Bonjour</title>")).await;
    let reponse = charger(&toile(), &format!("http://site.test:{port}/a")).await.unwrap();
    assert_eq!(reponse.statut, 200);
    assert_eq!(reponse.type_contenu, "text/html");
    assert_eq!(reponse.jeu.as_deref(), Some("utf-8"));
    assert_eq!(reponse.corps, b"<title>Bonjour</title>");
    assert_eq!(reponse.adresse.as_str(), format!("http://site.test:{port}/a"));
    let vue = vues.lock().unwrap()[0].to_lowercase();
    assert!(
        vue.contains("user-agent: mozilla/5.0 (compatible; axolithe-user/"),
        "{vue}"
    );
    assert!(vue.contains("accept: text/html"), "{vue}");
}

#[tokio::test]
async fn une_adresse_de_la_maison_ecrite_n_est_jamais_jointe() {
    let toile = toile();
    for (adresse, attendu) in [
        ("http://192.168.1.1/", Refus::AdresseLocale(ip("192.168.1.1"))),
        ("http://10.0.0.1:8080/", Refus::AdresseLocale(ip("10.0.0.1"))),
        (
            "http://169.254.169.254/latest/",
            Refus::AdresseLocale(ip("169.254.169.254")),
        ),
        ("http://[::1]/", Refus::AdresseLocale(ip("::1"))),
        (
            "http://[::ffff:192.168.0.1]/",
            Refus::AdresseLocale(ip("::ffff:192.168.0.1")),
        ),
        ("http://localhost:8797/", Refus::NomLocal("localhost".into())),
        ("http://nas.local/", Refus::NomLocal("nas.local".into())),
        ("file:///C:/Windows/win.ini", Refus::Protocole("file".into())),
        ("https://moi:secret@site.test/", Refus::Identifiants),
    ] {
        assert_eq!(
            charger(&toile, adresse).await,
            Err(ErreurWeb::Refus(attendu)),
            "{adresse}"
        );
    }
}

#[tokio::test]
async fn un_nom_qui_mene_a_la_maison_est_refuse_avant_toute_connexion() {
    let toile = toile();
    assert_eq!(
        charger(&toile, "http://maison.test/").await,
        Err(ErreurWeb::Refus(Refus::AdresseLocale(ip("192.168.1.20"))))
    );
    // Une seule adresse locale parmi les adresses du nom suffit.
    assert_eq!(
        charger(&toile, "http://double.test/").await,
        Err(ErreurWeb::Refus(Refus::AdresseLocale(ip("10.0.0.7"))))
    );
    // Sans faux Internet, un nom qui mène à cet ordinateur est refusé aussi : un site ne peut pas viser Axolithe.
    let (port, vues) = site(|_| page(200, "secret")).await;
    let sans = Toile::pour_essais(&[("piege.test", ip("127.0.0.1"))], &[]).unwrap();
    assert_eq!(
        charger(&sans, &format!("http://piege.test:{port}/")).await,
        Err(ErreurWeb::Refus(Refus::AdresseLocale(ip("127.0.0.1"))))
    );
    assert!(vues.lock().unwrap().is_empty(), "le faux site n'a jamais été joint");
}

#[tokio::test]
async fn une_redirection_vers_la_maison_est_refusee() {
    let (port, _) = site(|chemin| match chemin {
        "/ip" => redirection("http://192.168.1.1/admin"),
        "/nom" => redirection("http://maison.test/"),
        "/fichier" => redirection("file:///etc/passwd"),
        "/localhost" => redirection("http://localhost/"),
        _ => page(200, "ok"),
    })
    .await;
    let toile = toile();
    let base = format!("http://site.test:{port}");
    assert_eq!(
        charger(&toile, &format!("{base}/ip")).await,
        Err(ErreurWeb::Refus(Refus::AdresseLocale(ip("192.168.1.1"))))
    );
    assert_eq!(
        charger(&toile, &format!("{base}/nom")).await,
        Err(ErreurWeb::Refus(Refus::AdresseLocale(ip("192.168.1.20"))))
    );
    assert_eq!(
        charger(&toile, &format!("{base}/fichier")).await,
        Err(ErreurWeb::Refus(Refus::Protocole("file".into())))
    );
    assert_eq!(
        charger(&toile, &format!("{base}/localhost")).await,
        Err(ErreurWeb::Refus(Refus::NomLocal("localhost".into())))
    );
}

#[tokio::test]
async fn les_redirections_sont_suivies_dix_fois_au_plus() {
    let (autre, _) = site(|chemin| {
        if chemin == "/fin" {
            page(200, "arrivé ailleurs")
        } else {
            redirection("/fin")
        }
    })
    .await;
    let (port, _) = site(move |chemin| {
        let n: usize = chemin.trim_start_matches("/r").parse().unwrap_or(0);
        if chemin == "/vers-autre" {
            redirection(&format!("http://autre.test:{autre}/relative"))
        } else if n < 50 {
            redirection(&format!("/r{}", n + 1))
        } else {
            page(200, "trop loin")
        }
    })
    .await;
    let toile = toile();
    assert_eq!(
        charger(&toile, &format!("http://site.test:{port}/r0")).await,
        Err(ErreurWeb::TropDeRedirections)
    );
    // Dix redirections passent : l'adresse finale est rendue.
    let reponse = charger(&toile, &format!("http://site.test:{port}/r40")).await.unwrap();
    assert_eq!(reponse.corps, "trop loin".as_bytes());
    assert_eq!(reponse.adresse.path(), "/r50");
    // Un autre nom du faux Internet est suivi, puis une adresse relative, lue depuis la page qui redirige.
    let reponse = charger(&toile, &format!("http://site.test:{port}/vers-autre"))
        .await
        .unwrap();
    assert_eq!(reponse.corps, "arrivé ailleurs".as_bytes());
    assert_eq!(reponse.adresse.as_str(), format!("http://autre.test:{autre}/fin"));
}

/// Une adresse de redirection écrite avec ses accents, comme beaucoup de sites français le font.
#[tokio::test]
async fn une_redirection_ecrite_avec_ses_accents_est_suivie() {
    let (port, _) = site(|chemin| match chemin {
        "/" => redirection("/été"),
        _ => page(200, chemin),
    })
    .await;
    let reponse = charger(&toile(), &format!("http://site.test:{port}/")).await.unwrap();
    assert_eq!(reponse.corps, b"/%C3%A9t%C3%A9");
}

/// Compressée sans qu'on l'ait demandé, une page se lit quand même ; dépliée, elle a la même taille permise ; dans un format
/// inconnu, elle est refusée au lieu d'être lue comme du bruit.
#[tokio::test]
async fn une_page_compressee_est_depliee_dans_la_taille_permise() {
    use std::io::Write;
    let plier = |corps: &[u8]| {
        let mut plie = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::best());
        plie.write_all(corps).unwrap();
        plie.finish().unwrap()
    };
    let (petite, bombe) = (plier("L'été.".as_bytes()), plier(&vec![b'a'; 20 * 1024 * 1024]));
    let (port, _) = site(move |chemin| {
        let mut rendue = page(200, "");
        let codage = if chemin == "/br" { "br" } else { "gzip" };
        rendue.entetes.push(("Content-Encoding".into(), codage.into()));
        rendue.corps = match chemin {
            "/bombe" => bombe.clone(),
            "/coupee" => petite[..petite.len() - 6].to_vec(),
            _ => petite.clone(),
        };
        rendue
    })
    .await;
    let toile = toile();
    let lire = async |chemin: &str| charger(&toile, &format!("http://site.test:{port}{chemin}")).await;
    assert_eq!(lire("/").await.unwrap().corps, "L'été.".as_bytes());
    assert_eq!(lire("/bombe").await, Err(ErreurWeb::TropGros(1024 * 1024)));
    for chemin in ["/br", "/coupee"] {
        assert!(matches!(lire(chemin).await, Err(ErreurWeb::Reseau(_))), "{chemin}");
    }
}

#[tokio::test]
async fn une_page_trop_grosse_s_arrete_net() {
    let (port, _) = site(|chemin| Repondu {
        statut: 200,
        entetes: vec![("Content-Type".into(), "text/plain".into())],
        corps: vec![b'a'; 3000],
        sans_longueur: chemin == "/sans",
        attente: None,
    })
    .await;
    let toile = toile();
    for chemin in ["/annoncee", "/sans"] {
        let adresse = format!("http://site.test:{port}{chemin}");
        let mut petite = demande(&adresse);
        petite.max_octets = 1000;
        assert_eq!(
            toile.charger(&petite, &Annulation::new()).await,
            Err(ErreurWeb::TropGros(1000)),
            "{chemin}"
        );
    }
    assert_eq!(
        ErreurWeb::TropGros(5 * 1024 * 1024).pour_le_modele(),
        "Response too large (exceeds 5242880 byte limit)"
    );
}

#[tokio::test]
async fn un_site_lent_s_arrete_au_delai_et_a_l_arret_de_l_utilisateur() {
    let (port, _) = site(|_| Repondu {
        attente: Some(Duration::from_secs(600)),
        ..page(200, "tard")
    })
    .await;
    let toile = toile();
    let adresse = format!("http://site.test:{port}/");
    let mut courte = demande(&adresse);
    courte.delai = Duration::from_millis(300);
    assert_eq!(
        toile.charger(&courte, &Annulation::new()).await,
        Err(ErreurWeb::Delai(Duration::from_millis(300)))
    );
    let annulation = Annulation::new();
    let arret = annulation.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(200)).await;
        arret.annuler();
    });
    let debut = std::time::Instant::now();
    assert_eq!(
        toile.charger(&demande(&adresse), &annulation).await,
        Err(ErreurWeb::Arrete)
    );
    assert!(debut.elapsed() < axolithe_essais::AU_PLUS);
}

#[tokio::test]
async fn un_statut_d_erreur_et_un_defi_anti_robot_sont_dits_tels_quels() {
    let (port, vues) = site(|chemin| match chemin {
        "/absente" => page(404, "introuvable"),
        "/cloudflare" => Repondu {
            entetes: vec![("cf-mitigated".into(), "challenge".into())],
            ..page(403, "Just a moment...")
        },
        "/captcha" => page(429, "<form id=\"captcha\">Prove you are human</form>"),
        "/interdite" => page(403, "Forbidden"),
        _ => page(200, "ok"),
    })
    .await;
    let toile = toile();
    let base = format!("http://site.test:{port}");
    assert_eq!(
        charger(&toile, &format!("{base}/absente")).await,
        Err(ErreurWeb::Statut(404))
    );
    assert_eq!(
        charger(&toile, &format!("{base}/cloudflare")).await,
        Err(ErreurWeb::Defi(403))
    );
    assert_eq!(
        charger(&toile, &format!("{base}/captcha")).await,
        Err(ErreurWeb::Defi(429))
    );
    assert_eq!(
        charger(&toile, &format!("{base}/interdite")).await,
        Err(ErreurWeb::Statut(403))
    );
    // Jamais de nouvel essai déguisé : une demande par appel.
    assert_eq!(vues.lock().unwrap().len(), 4);
    assert_eq!(
        ErreurWeb::Statut(404).pour_le_modele(),
        "Request failed with status code: 404 (Not Found)"
    );
    assert!(ErreurWeb::Defi(403).pour_le_modele().contains("bot check (HTTP 403)"));
}

#[tokio::test]
async fn un_site_qui_n_existe_pas_dit_sa_cause() {
    let toile = toile();
    let Err(ErreurWeb::Reseau(cause)) = charger(&toile, "https://inconnu.test/").await else {
        panic!("une erreur de réseau");
    };
    assert!(cause.contains("no such host"), "{cause}");
    assert_eq!(
        charger(&toile, "pas une adresse").await,
        Err(ErreurWeb::AdresseInvalide("relative URL without a base".into()))
    );
}
