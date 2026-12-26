//! Les programmes que l'agent laisse tourner, pour de vrai : ce programme d'essais joue aussi ceux que la commande lance
//! (`role_…`, choisis par `ESSAI_ROLE`). Le modèle ne les a pas : ici, la boîte les reçoit exprès.

#![cfg(any(windows, target_os = "linux"))]
#![allow(
    clippy::unwrap_used,
    clippy::panic,
    reason = "des aides d'essai, hors des fonctions d'essai où cfg(test) les permet"
)]

use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axolithe_core::{Annulation, Code, Probleme};
use axolithe_essais::{AU_PLUS, attendre_que};
use axolithe_machine::processus::vivant;
use axolithe_outils::changements::{Acte, Annonce, Temoin};
use axolithe_outils::commande::Interprete;
use axolithe_outils::programmes::{Carnet, Cause, Etat, Neuf, Programmes, Vue};
use axolithe_outils::{
    Accord, Boite, Contexte, Demande, FinDeCommande, Limites, Options, Rendu, Workspace, outils_d_agent,
};
use futures_util::future::BoxFuture;
use serde_json::{Value, json};

const ROLE: &str = "ESSAI_ROLE";
const DOSSIER: &str = "ESSAI_DOSSIER";
/// Un rôle ne vit jamais plus longtemps : un essai raté ne laisse rien tourner.
const VIE_MAX: Duration = Duration::from_secs(300);
const UNE: &str = "11111111-1111-4111-8111-111111111111";
const AUTRE: &str = "22222222-2222-4222-8222-222222222222";

// ---- Les rôles ----

fn role(nom: &str) -> Option<PathBuf> {
    (std::env::var(ROLE).as_deref() == Ok(nom)).then(|| std::env::var_os(DOSSIER).unwrap_or_default().into())
}

fn dire(octets: &[u8]) {
    let mut sortie = std::io::stdout().lock();
    sortie.write_all(octets).unwrap();
    sortie.flush().unwrap();
}

/// Sous Linux, ce programme joue aussi le gardien (`axolithe garde <pid> -- …`).
#[cfg(unix)]
#[test]
fn role_gardien() {
    let arguments: Vec<std::ffi::OsString> = std::env::args_os().collect();
    let Some(separation) = arguments.iter().position(|argument| argument == "--") else {
        return;
    };
    let serveur: u32 = arguments[separation - 1].to_str().unwrap().parse().unwrap();
    std::process::exit(axolithe_machine::processus::garde::garder(
        serveur,
        &arguments[separation + 1],
        &arguments[separation + 2..],
    ));
}

/// Sous Windows, il joue aussi le messager (`axolithe prier <pid>`).
#[cfg(windows)]
#[test]
fn role_prier() {
    if std::env::args().nth(1).as_deref() == Some("role_prier")
        && let Some(pid) = std::env::args().next_back().and_then(|dernier| dernier.parse().ok())
    {
        std::process::exit(axolithe_machine::processus::messager::prier(pid));
    }
}

/// Attend qu'on lui demande de s'arrêter.
fn jusqu_a_la_demande() {
    let execution = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    execution.block_on(async {
        #[cfg(windows)]
        let mut arret = tokio::signal::windows::ctrl_break().unwrap();
        #[cfg(unix)]
        let mut arret = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).unwrap();
        dire(b"pret\n");
        tokio::time::timeout(VIE_MAX, arret.recv()).await.unwrap();
    });
}

/// Un film qui s'écrit : prié de s'arrêter, il le finit.
#[test]
fn role_film() {
    let Some(dossier) = role("film") else { return };
    jusqu_a_la_demande();
    std::thread::sleep(Duration::from_millis(500));
    fs::write(dossier.join("film"), "entier").unwrap();
    dire(b"film fini\n");
}

/// Prié de s'arrêter, il n'en fait rien.
#[test]
fn role_sourd() {
    if role("sourd").is_some() {
        jusqu_a_la_demande();
        std::thread::sleep(VIE_MAX);
    }
}

/// Un site : il annonce son adresse comme Vite, en couleurs, et répond.
#[test]
fn role_site() {
    let Some(dossier) = role("site") else { return };
    let ecoute = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = ecoute.local_addr().unwrap().port();
    dire(
        format!("\n  \x1b[32m➜\x1b[39m  Local: \x1b[36mhttp://localhost:\x1b[1m{port}\x1b[22m/\x1b[39m\r\n").as_bytes(),
    );
    fs::write(dossier.join("pid"), std::process::id().to_string()).unwrap();
    for client in ecoute.incoming() {
        let mut client = client.unwrap();
        let _ = client.read(&mut [0; 4096]);
        dire(b"GET /\n");
        let _ = client.write_all(b"HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 7\r\n\r\nbonjour");
    }
}

/// Lance un petit-fils qui dure, dit son numéro, et finit aussitôt.
#[test]
fn role_passeur() {
    let Some(dossier) = role("passeur") else { return };
    let petit = Command::new(std::env::current_exe().unwrap())
        .args(["role_dort", "--exact", "-q"])
        .env(ROLE, "dort")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    fs::write(dossier.join("pid"), petit.id().to_string()).unwrap();
    dire(b"lance\n");
    // Laissé là, exprès.
    drop(petit);
}

#[test]
fn role_dort() {
    if role("dort").is_some() {
        std::thread::sleep(VIE_MAX);
    }
}

/// Écrit 50 Mo aussi vite que possible, puis un mot.
#[test]
fn role_bavard() {
    if role("bavard").is_none() {
        return;
    }
    dire(b"premiere ligne\n");
    let bloc: String = (0..1000)
        .map(|n| format!("ligne {n:04} {}\n", "x".repeat(88)))
        .collect();
    assert_eq!(bloc.len(), 100_000);
    for _ in 0..525 {
        dire(bloc.as_bytes());
    }
    dire(b"derniere ligne\n");
}

/// Écrit sans fin, jamais un saut de ligne.
#[test]
fn role_sans_fin() {
    let Some(dossier) = role("sans_fin") else { return };
    fs::write(dossier.join("pid"), std::process::id().to_string()).unwrap();
    let debut = Instant::now();
    while debut.elapsed() < VIE_MAX {
        dire(&[b'z'; 8192]);
    }
}

/// Une sortie d'un vieux programme : des couleurs, une barre qui se réécrit, des accents en Windows-1252, aucun saut de ligne.
#[test]
fn role_ancien() {
    if role("ancien").is_none() {
        return;
    }
    dire(b"\x1b[33mConversion d'\xe9t\xe9\x1b[0m : 10 %\r\x1b[2KConversion d'\xe9t\xe9 : 55 %");
    std::thread::sleep(Duration::from_millis(1500));
    dire(b"\r\x1b[2KTermin\xe9 : \xe0 bient\xf4t");
}

// ---- Les aides ----

/// Le carnet de l'essai : des fichiers, et ce qui a été dit.
#[derive(Default)]
struct Cahier {
    dossier: PathBuf,
    numeros: Mutex<HashMap<String, u32>>,
    changes: Mutex<Vec<(Instant, Vue)>>,
    finis: Mutex<Vec<(Vue, Option<String>)>>,
}

impl Carnet for Cahier {
    fn commencer<'a>(&'a self, neuf: &'a Neuf) -> BoxFuture<'a, Result<(u32, PathBuf), Probleme>> {
        Box::pin(async move {
            let mut numeros = self.numeros.lock().unwrap();
            let numero = numeros.entry(neuf.conversation.clone()).or_default();
            *numero += 1;
            Ok((
                *numero,
                self.dossier.join(&neuf.conversation).join(format!("{numero}.log")),
            ))
        })
    }
    fn dossier(&self, conversation: &str) -> Option<PathBuf> {
        Some(self.dossier.join(conversation))
    }
    fn changer(&self, vue: &Vue) {
        self.changes.lock().unwrap().push((Instant::now(), vue.clone()));
    }
    fn finir<'a>(&'a self, vue: &'a Vue, avis: Option<&'a str>) -> BoxFuture<'a, ()> {
        self.finis.lock().unwrap().push((vue.clone(), avis.map(str::to_owned)));
        Box::pin(async {})
    }
}

struct Banc {
    temp: tempfile::TempDir,
    cahier: Arc<Cahier>,
    programmes: Programmes,
}

impl Banc {
    fn new() -> Self {
        let role = if cfg!(windows) { "role_prier" } else { "role_gardien" };
        axolithe_machine::processus::definir_gardien(
            std::env::current_exe().unwrap(),
            [role, "--exact", "--nocapture", "-q"].map(Into::into).to_vec(),
        );
        let temp = tempfile::tempdir().unwrap();
        fs::create_dir_all(temp.path().join("travail")).unwrap();
        let cahier = Arc::new(Cahier {
            dossier: temp.path().join("sorties"),
            ..Cahier::default()
        });
        let programmes = Programmes::new(cahier.clone());
        Self {
            temp,
            cahier,
            programmes,
        }
    }

    fn travail(&self) -> PathBuf {
        self.temp.path().join("travail")
    }

    fn sans(&self) -> Boite {
        outils_d_agent(Options {
            creation: true,
            workspace: Workspace::dossier(&self.travail()).unwrap(),
            limites: Limites {
                octets: 16 * 1024,
                dossier: Some(self.temp.path().join("tmp")),
            },
            images: None,
            interprete: Some(Interprete::detecter()),
            web: None,
            recherche: None,
        })
    }

    fn boite(&self, conversation: &str) -> Boite {
        self.sans().avec_programmes(&self.programmes.pour(conversation))
    }

    /// La commande qui relance ce programme dans `role`.
    fn commande(&self, role: &str) -> String {
        let programme = std::env::current_exe().unwrap().to_string_lossy().replace('\\', "/");
        let dossier = self.travail().to_string_lossy().replace('\\', "/");
        let suite = format!("'{programme}' role_{role} --exact --nocapture -q");
        if Interprete::detecter().est_powershell() {
            format!("$env:{ROLE}='{role}'; $env:{DOSSIER}='{dossier}'; & {suite}")
        } else {
            format!("{ROLE}='{role}' {DOSSIER}='{dossier}' {suite}")
        }
    }

    async fn pid(&self) -> u32 {
        attendre_que("le numéro qu'un programme écrit", async || {
            let ecrit = fs::read_to_string(self.travail().join("pid")).unwrap_or_default();
            ecrit.parse::<u32>().map_err(|_| ecrit)
        })
        .await
    }

    fn finis(&self) -> Vec<(Vue, Option<String>)> {
        self.cahier.finis.lock().unwrap().clone()
    }

    /// Attend que `combien` programmes soient finis et rend ce qui s'en est dit.
    async fn fins(&self, combien: usize) -> Vec<(Vue, Option<String>)> {
        attendre_que("la fin des programmes", async || {
            let finis = self.finis();
            if finis.len() >= combien && self.programmes.en_cours(None).is_empty() {
                Ok(finis)
            } else {
                Err(finis.len())
            }
        })
        .await
    }
}

#[derive(Default)]
struct Oui(Mutex<Vec<Demande>>);

impl Accord for Oui {
    fn demander<'a>(&'a self, demande: &'a Demande) -> BoxFuture<'a, bool> {
        self.0.lock().unwrap().push(demande.clone());
        Box::pin(async { true })
    }
}

async fn appeler(boite: &Boite, outil: &str, arguments: Value) -> Result<Rendu, String> {
    appeler_avec(boite, outil, arguments, &Oui::default(), &Annulation::new()).await
}

async fn appeler_avec(
    boite: &Boite,
    outil: &str,
    arguments: Value,
    accord: &dyn Accord,
    annulation: &Annulation,
) -> Result<Rendu, String> {
    let contexte = Contexte {
        accord,
        annulation,
        lanceur: None,
        messager: None,
        ecoute: None,
        temoin: None,
    };
    let sortie = boite.appeler(outil, &arguments.to_string(), &contexte).await;
    let sortie = sortie.map_err(|probleme| format!("{:?}", probleme.code))?;
    if sortie.echoue {
        Err(sortie.rendu.en_texte())
    } else {
        Ok(sortie.rendu)
    }
}

/// Le numéro d'une commande qui continue, et ce que le modèle en lit.
fn continue_(rendu: Rendu) -> (u32, String) {
    match rendu {
        Rendu::Commande {
            texte,
            fin: FinDeCommande::Continue(numero),
        } => (numero, texte),
        autre @ (Rendu::Texte(_)
        | Rendu::Commande { .. }
        | Rendu::Ecriture { .. }
        | Rendu::Image { .. }
        | Rendu::Conversations { .. }
        | Rendu::Apercu { .. }) => panic!("elle ne continue pas : {autre:?}"),
    }
}

fn demander(adresse: &str) -> std::io::Result<String> {
    let port = adresse
        .trim_end_matches('/')
        .rsplit(':')
        .next()
        .unwrap()
        .parse::<u16>()
        .unwrap();
    let mut flux = TcpStream::connect(("127.0.0.1", port))?;
    flux.write_all(b"GET / HTTP/1.1\r\n\r\n")?;
    let mut texte = String::new();
    flux.read_to_string(&mut texte)?;
    Ok(texte)
}

async fn arrete(pid: u32) {
    attendre_que("le programme vraiment arrêté", async || {
        if vivant(pid) { Err(pid) } else { Ok(()) }
    })
    .await;
}

// ---- Les essais ----

#[tokio::test]
async fn un_serveur_reste_ouvert_apres_la_reponse_et_s_arrete_par_son_numero() {
    let banc = Banc::new();
    let boite = banc.boite(UNE);
    let accord = Oui::default();
    let commande = banc.commande("site");
    let arguments = json!({"command": commande, "background": true, "timeout": 1});
    let rendu = appeler_avec(&boite, "shell", arguments, &accord, &Annulation::new()).await;
    let (numero, texte) = continue_(rendu.unwrap());
    let pid = banc.pid().await;
    // L'accord est celui de cette commande, qui dit en plus qu'elle continuera.
    let demandes = accord.0.lock().unwrap().clone();
    assert_eq!(demandes.len(), 1);
    assert!(demandes[0].continue_ && demandes[0].detail == commande);

    let programme = banc.programmes.trouver(UNE, numero).unwrap();
    let adresse = programme.vue().adresse.unwrap();
    assert!(texte.starts_with("Program 1 is running in the background"), "{texte}");
    assert!(
        texte.contains(&format!("It announces {adresse} on this computer.")),
        "{texte}"
    );
    assert!(texte.contains(&programme.fichier.display().to_string()), "{texte}");
    assert!(
        texte.contains(&format!("➜  Local: {adresse}")) && !texte.contains('\u{1b}'),
        "{texte}"
    );
    assert!(demander(&adresse).unwrap().ends_with("bonjour"));
    drop(boite);
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert!(demander(&adresse).unwrap().ends_with("bonjour"));

    // Sa dernière ligne se suit, et `read` lit sa sortie sans rien demander : la commande était accordée. Pas à côté.
    attendre_que("sa dernière ligne", async || {
        let derniere = programme.vue().derniere;
        if derniere == "GET /" { Ok(()) } else { Err(derniere) }
    })
    .await;
    let boite = banc.boite(UNE);
    let voisin = programme.fichier.with_file_name("../a-cote.txt");
    fs::write(&voisin, "à côté").unwrap();
    for (sienne, chemin, demandee) in [
        (&boite, &programme.fichier, 0),
        (&boite, &voisin, 1),
        (&banc.boite(AUTRE), &programme.fichier, 1),
    ] {
        let accord = Oui::default();
        let lu = appeler_avec(sienne, "read", json!({"path": chemin}), &accord, &Annulation::new()).await;
        let attendu = if chemin == &voisin { "à côté" } else { "GET /" };
        assert!(lu.unwrap().texte().contains(attendu));
        assert_eq!(accord.0.lock().unwrap().len(), demandee, "{chemin:?}");
    }

    let dit = appeler(&boite, "stop_program", json!({"id": "1"}))
        .await
        .unwrap()
        .en_texte();
    assert!(
        dit.starts_with("Program 1 is stopped, with everything it had started."),
        "{dit}"
    );
    arrete(pid).await;
    assert!(demander(&adresse).is_err());
    // Le modèle le sait : rien ne lui est redit.
    let fins = banc.fins(1).await;
    assert_eq!((fins[0].0.etat, &fins[0].1), (Etat::Arrete(Cause::Modele), &None));
    let encore = appeler(&boite, "stop_program", json!({"program": 1}))
        .await
        .unwrap_err();
    assert_eq!(
        encore,
        "Error: No program 1 is running in this conversation. Running now: none."
    );
}

#[tokio::test]
async fn une_commande_au_bout_de_son_delai_continue_et_sa_fin_se_dit() {
    let banc = Banc::new();
    let boite = banc.boite(UNE);
    let commande = if Interprete::detecter().est_powershell() {
        "echo un; Start-Sleep 6; echo deux; exit 4"
    } else {
        "echo un; sleep 6; echo deux; exit 4"
    };
    let accord = Oui::default();
    let arguments = json!({"command": commande, "timeout": 1500});
    let rendu = appeler_avec(&boite, "shell", arguments, &accord, &Annulation::new()).await;
    let (numero, texte) = continue_(rendu.unwrap());
    assert!(
        !accord.0.lock().unwrap()[0].continue_,
        "rien ne disait qu'elle durerait"
    );
    assert!(
        texte.starts_with("un\n\n[Still running after 2 s: it goes on in the background as program 1."),
        "{texte}"
    );
    let programme = banc.programmes.trouver(UNE, numero).unwrap();
    assert!(programme.vue().automatique);

    let fins = banc.fins(1).await;
    let (vue, avis) = &fins[0];
    assert_eq!((vue.etat, vue.derniere.as_str()), (Etat::Fini(Some(4)), "deux"));
    let avis = avis.as_deref().unwrap();
    assert!(
        avis.contains("Program 1 (`echo un; ") && avis.contains(" s, exit code 4."),
        "{avis}"
    );
    assert!(
        avis.contains("not written by the user") && avis.ends_with("un\ndeux\n</axolithe_program>"),
        "{avis}"
    );
    assert_eq!(fs::read_to_string(&programme.fichier).unwrap(), "un\ndeux\n");
}

/// Lancé comme une commande ordinaire, un site qui a dit son adresse et se tait rend la main bien avant son délai. Une commande
/// qui parle encore, ou qui se tait sans avoir ouvert de site, est attendue jusqu'à sa fin.
#[tokio::test]
async fn un_site_ouvert_n_attend_pas_son_delai() {
    let banc = Banc::new();
    let boite = banc.boite(UNE);
    let (bavarde, muette) = if Interprete::detecter().est_powershell() {
        (
            "echo http://localhost:5999/; 1..6 | % { Start-Sleep 2; echo $_ }",
            "echo un; Start-Sleep 12; echo deux",
        )
    } else {
        (
            "echo http://localhost:5999/; for i in 1 2 3 4 5 6; do sleep 2; echo $i; done",
            "echo un; sleep 12; echo deux",
        )
    };
    let lancer = |commande: &str| {
        let arguments = json!({"command": commande, "timeout": 90_000});
        appeler(&boite, "shell", arguments)
    };
    let site = banc.commande("site");
    let debut = Instant::now();
    let (site, bavarde, muette) = tokio::join!(
        async { (lancer(&site).await.unwrap(), debut.elapsed()) },
        lancer(bavarde),
        lancer(muette)
    );
    let ((numero, texte), temps) = (continue_(site.0), site.1);
    assert!(texte.contains("Local: "), "{texte}");
    assert!(
        texte.contains(" s: it goes on in the background as program 1."),
        "{texte}"
    );
    assert!(
        temps >= Duration::from_secs(10) && temps < Duration::from_secs(60),
        "{temps:?}"
    );
    let vue = banc.programmes.trouver(UNE, numero).unwrap().vue();
    assert!(vue.automatique);
    assert!(demander(vue.adresse.as_deref().unwrap()).unwrap().ends_with("bonjour"));
    for (rendu, fin) in [(bavarde, "\n6"), (muette, "un\ndeux")] {
        let Rendu::Commande { texte, fin: code } = rendu.unwrap() else {
            panic!("une commande")
        };
        assert_eq!(code, FinDeCommande::Code(Some(0)), "{texte}");
        assert!(texte.ends_with(fin), "{texte}");
    }
}

/// Sans place pour lui, un site garde tout son délai, puis s'arrête comme une autre commande.
#[tokio::test]
async fn un_site_sans_place_garde_son_delai() {
    let banc = Banc::new();
    let boite = banc.boite(UNE);
    for _ in 0..8 {
        let arguments = json!({"command": banc.commande("dort"), "timeout": 200});
        continue_(appeler(&boite, "shell", arguments).await.unwrap());
    }
    let arguments = json!({"command": banc.commande("site"), "timeout": 13_000});
    let rendu = appeler(&boite, "shell", arguments).await.unwrap();
    let Rendu::Commande { texte, fin } = rendu else {
        panic!("{rendu:?}")
    };
    assert_eq!(fin, FinDeCommande::Delai);
    assert!(
        texte.contains("timed out after 13 s and was stopped. It could not go on"),
        "{texte}"
    );
}

#[tokio::test]
async fn un_programme_qui_finit_tout_de_suite_en_erreur_se_voit_dans_la_reponse() {
    let banc = Banc::new();
    let boite = banc.boite(UNE);
    let arguments = json!({"command": "echo 'port 3000 already in use'; exit 1", "background": true});
    let rendu = appeler(&boite, "shell", arguments).await.unwrap();
    let Rendu::Commande { texte, fin } = rendu else {
        panic!("{rendu:?}")
    };
    assert_eq!(fin, FinDeCommande::Code(Some(1)));
    assert!(
        texte.starts_with("port 3000 already in use\n\n[It did not keep running: it ended after "),
        "{texte}"
    );
    assert!(texte.contains("exit code 1"), "{texte}");
    // Dit une fois : la conversation n'en reçoit pas un avis de plus.
    assert_eq!(banc.fins(1).await[0].1, None);
}

#[tokio::test]
async fn ce_qu_un_programme_a_lance_s_arrete_quand_il_finit() {
    let banc = Banc::new();
    let boite = banc.boite(UNE);
    let arguments = json!({"command": banc.commande("passeur"), "background": true});
    let rendu = appeler(&boite, "shell", arguments).await.unwrap();
    let petit = banc.pid().await;
    assert!(
        rendu.texte().contains("everything it had started ended with it"),
        "{rendu:?}"
    );
    arrete(petit).await;
    assert!(banc.programmes.en_cours(None).is_empty());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn cinquante_mo_de_sortie_tiennent_en_huit_et_axolithe_repond() {
    let banc = Banc::new();
    let boite = banc.boite(UNE);
    let arguments = json!({"command": banc.commande("bavard"), "background": true});
    let mut pire = Duration::ZERO;
    let mut plus_gros = 0;
    let travail = tokio::spawn(async move { appeler(&boite, "shell", arguments).await });
    // Pendant ce temps, une tâche ordinaire se réveille à l'heure.
    let debut = Instant::now();
    while banc.finis().is_empty() {
        assert!(debut.elapsed() < AU_PLUS, "le programme bavard ne finit pas");
        let ici = Instant::now();
        tokio::time::sleep(Duration::from_millis(10)).await;
        pire = pire.max(ici.elapsed());
        let fichier = banc.temp.path().join("sorties").join(UNE).join("1.log");
        plus_gros = plus_gros.max(fs::metadata(fichier).map_or(0, |infos| infos.len()));
    }
    println!(
        "50 Mo lus en {:?}, réveil le plus tardif {pire:?}, fichier {plus_gros}",
        debut.elapsed()
    );
    let texte = travail.await.unwrap().unwrap().en_texte();
    assert!(texte.contains("premiere ligne\n"), "{}", &texte[..500]);
    assert!(plus_gros <= 8 * 1024 * 1024, "{plus_gros}");
    assert!(pire < Duration::from_secs(3), "{pire:?}");
    let garde = fs::read_to_string(banc.temp.path().join("sorties").join(UNE).join("1.log")).unwrap();
    assert!(garde.contains("premiere ligne\n") && garde.contains("derniere ligne\n"));
    assert!(garde.contains(" of output cut here: "));
    let (vue, _) = &banc.fins(1).await[0];
    assert!(matches!(vue.etat, Etat::Fini(Some(0))));
}

#[tokio::test]
async fn une_sortie_en_couleurs_sans_saut_de_ligne_et_d_un_vieux_programme_se_lit() {
    let banc = Banc::new();
    let boite = banc.boite(UNE);
    let arguments = json!({"command": banc.commande("ancien"), "background": true});
    let rendu = appeler(&boite, "shell", arguments).await.unwrap();
    let texte = rendu.texte();
    assert!(
        !texte.contains('\u{1b}') && !texte.contains('\u{fffd}') || !cfg!(windows),
        "{texte:?}"
    );
    if cfg!(windows) {
        for ligne in [
            "Conversion d'été : 10 %\n",
            "Conversion d'été : 55 %\n",
            "Terminé : à bientôt",
        ] {
            assert!(texte.contains(ligne), "{texte}");
        }
    }
    // Pendant qu'elle s'écrivait, sans jamais aller à la ligne, sa dernière ligne se disait.
    let changes = banc.cahier.changes.lock().unwrap().clone();
    assert!(
        changes.iter().any(|(_, vue)| vue.derniere.ends_with(": 55 %")),
        "{changes:?}"
    );
    // `read` ne la prend pas pour un fichier binaire.
    let fichier = banc.temp.path().join("sorties").join(UNE).join("1.log");
    let lu = appeler(&boite, "read", json!({"path": fichier})).await.unwrap();
    assert!(lu.texte().contains(": 55 %"), "{lu:?}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn un_programme_s_arrete_pendant_qu_il_ecrit_et_l_utilisateur_l_apprend_au_modele() {
    let banc = Banc::new();
    let boite = banc.boite(UNE);
    let arguments = json!({"command": banc.commande("sans_fin"), "background": true});
    let (numero, _) = continue_(appeler(&boite, "shell", arguments).await.unwrap());
    let pid = banc.pid().await;
    let programme = banc.programmes.trouver(UNE, numero).unwrap();
    let premiere = programme.sortie(None);
    assert!(premiere.coupee && premiere.texte.len() <= 64 * 1024 && premiere.texte.ends_with('z'));
    let suite = programme.sortie(Some(premiere.position));
    assert!(suite.position >= premiere.position);
    assert_eq!(programme.sortie(Some(u64::MAX)).texte, "");

    let vue = banc.programmes.arreter(UNE, numero, Cause::Utilisateur).await.unwrap();
    assert_eq!(vue.etat, Etat::Arrete(Cause::Utilisateur));
    assert!(vue.derniere.ends_with('…') && vue.derniere.chars().count() == 301);
    arrete(pid).await;
    let avis = banc.fins(1).await[0].1.clone().unwrap();
    assert!(avis.contains("The user stopped program 1 ("), "{avis}");
    assert!(avis.len() < 4000, "{}", avis.len());
    let fichier = programme.fichier.clone();
    assert!(fs::metadata(&fichier).unwrap().len() <= 8 * 1024 * 1024);
    // Au plus une nouvelle par seconde, quoi qu'il écrive.
    let changes = banc.cahier.changes.lock().unwrap();
    let ecarts: Vec<Duration> = changes.windows(2).map(|deux| deux[1].0 - deux[0].0).collect();
    assert!(
        ecarts.iter().all(|ecart| *ecart >= Duration::from_millis(950)),
        "{ecarts:?}"
    );
}

#[tokio::test]
async fn huit_programmes_a_la_fois_et_chaque_conversation_a_les_siens() {
    let banc = Banc::new();
    let (une, autre) = (banc.boite(UNE), banc.boite(AUTRE));
    let commande = banc.commande("dort");
    let lancer = async |boite: &Boite| {
        let arguments = json!({"command": commande, "timeout": 200});
        continue_(appeler(boite, "shell", arguments).await.unwrap()).0
    };
    let mut numeros = Vec::new();
    for _ in 0..7 {
        numeros.push(lancer(&une).await);
    }
    numeros.push(lancer(&autre).await);
    assert_eq!(numeros, [1, 2, 3, 4, 5, 6, 7, 1]);

    // Lancé pour durer : refusé avant de rien demander, avec ce qui se libère.
    let accord = Oui::default();
    let trop = json!({"command": "echo trop", "background": true});
    let refus = appeler_avec(&une, "shell", trop.clone(), &accord, &Annulation::new())
        .await
        .unwrap_err();
    assert_eq!(
        refus,
        "Error: 8 programs already run in the background, the most Axolithe allows at once. Running in this conversation: 1, 2, 3, 4, 5, 6, 7. Stop one you no longer need with stop_program."
    );
    assert!(accord.0.lock().unwrap().is_empty());
    // Au bout de son délai : arrêtée, comme avant, et la raison dite.
    let arguments = json!({"command": commande, "timeout": 200});
    let rendu = appeler(&autre, "shell", arguments).await.unwrap();
    let Rendu::Commande { texte, fin } = rendu else {
        panic!("{rendu:?}")
    };
    assert_eq!(fin, FinDeCommande::Delai);
    assert!(
        texte.contains("timed out after 1 s and was stopped. It could not go on in the background: 8 programs"),
        "{texte}"
    );

    // Le numéro 1 de l'une n'est pas celui de l'autre.
    appeler(&autre, "stop_program", json!({"program": 1})).await.unwrap();
    let siens: Vec<u32> = banc.programmes.en_cours(Some(UNE)).iter().map(|un| un.numero).collect();
    assert_eq!(siens, [1, 2, 3, 4, 5, 6, 7]);
    let absent = appeler(&autre, "stop_program", json!({"program": 2}))
        .await
        .unwrap_err();
    assert!(
        absent.contains("No program 2 is running in this conversation"),
        "{absent}"
    );
    // Sa place est rendue, son numéro jamais.
    assert_eq!(lancer(&autre).await, 2);

    // La conversation supprimée : les siens s'arrêtent, pas ceux de l'autre.
    banc.programmes.arreter_ceux_de(Some(UNE), Cause::Conversation).await;
    assert!(banc.programmes.en_cours(Some(UNE)).is_empty());
    assert_eq!(banc.programmes.en_cours(Some(AUTRE)).len(), 1);

    // Axolithe se ferme : tout s'arrête, plus rien ne commence.
    banc.programmes.fermer().await;
    assert!(banc.programmes.en_cours(None).is_empty());
    let refus = appeler(&autre, "shell", trop).await.unwrap_err();
    assert_eq!(refus, "Error: Axolithe is closing: no program can be started now.");
    let causes: Vec<Etat> = banc.finis().iter().map(|(vue, _)| vue.etat).collect();
    assert_eq!(
        causes
            .iter()
            .filter(|etat| **etat == Etat::Arrete(Cause::Conversation))
            .count(),
        7
    );
    assert_eq!(causes.last(), Some(&Etat::Arrete(Cause::Axolithe)));
}

/// Arrêté, un programme a le temps de finir ce qu'il écrit, et ses derniers mots se lisent.
#[cfg(windows)]
#[tokio::test]
async fn un_programme_arrete_finit_ce_qu_il_ecrit() {
    let banc = Banc::new();
    let boite = banc.boite(UNE);
    let arguments = json!({"command": banc.commande("film"), "background": true});
    let (numero, texte) = continue_(appeler(&boite, "shell", arguments).await.unwrap());
    assert!(texte.contains("pret"), "{texte}");
    let vue = banc.programmes.arreter(UNE, numero, Cause::Utilisateur).await.unwrap();
    assert_eq!(
        fs::read_to_string(banc.travail().join("film")).unwrap_or_default(),
        "entier"
    );
    assert_eq!(vue.etat, Etat::Arrete(Cause::Utilisateur));
    let avis = banc.fins(1).await[0].1.clone().unwrap();
    assert!(
        avis.contains("The user stopped program 1 (") && avis.contains("film fini"),
        "{avis}"
    );
}

/// Axolithe se ferme sur huit programmes qui n'écoutent pas : prévenus et coupés ensemble, en trois secondes au plus.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn fermer_axolithe_n_attend_huit_programmes_sourds_qu_une_fois() {
    let banc = Banc::new();
    let boite = banc.boite(UNE);
    for _ in 0..8 {
        let arguments = json!({"command": banc.commande("sourd"), "timeout": 100});
        continue_(appeler(&boite, "shell", arguments).await.unwrap());
    }
    attendre_que("les huit prêts", async || {
        let prets = banc.programmes.en_cours(None);
        let prets = prets.iter().filter(|un| un.vue().derniere == "pret").count();
        if prets == 8 { Ok(()) } else { Err(prets) }
    })
    .await;
    let debut = Instant::now();
    banc.programmes.fermer().await;
    let duree = debut.elapsed();
    println!("huit programmes sourds, fermés en {duree:?}");
    // Trois secondes, et ce qu'un ordinateur chargé met à réveiller cet essai.
    assert!(duree < Duration::from_secs(5), "{duree:?}");
    let fins = banc.fins(8).await;
    assert!(fins.iter().all(|(vue, _)| vue.etat == Etat::Arrete(Cause::Axolithe)));
}

#[tokio::test]
async fn arreter_la_reponse_pendant_l_observation_arrete_le_programme() {
    let banc = Banc::new();
    let boite = banc.boite(UNE);
    let annulation = Annulation::new();
    let arret = annulation.clone();
    let accord = Oui::default();
    let arguments = json!({"command": banc.commande("dort"), "background": true});
    let (rendu, ()) = tokio::join!(appeler_avec(&boite, "shell", arguments, &accord, &annulation), async {
        attendre_que("le programme parti", async || {
            if banc.programmes.en_cours(None).is_empty() {
                Err("aucun")
            } else {
                Ok(())
            }
        })
        .await;
        arret.annuler();
    });
    assert_eq!(rendu.unwrap_err(), format!("{:?}", Code::OperationAnnulee));
    let fins = banc.fins(1).await;
    assert_eq!((fins[0].0.etat, &fins[0].1), (Etat::Arrete(Cause::Utilisateur), &None));
}

/// Offerts à la conversation, jamais à un sous-agent : sa commande garde la description que `tests/commande.rs` tient au caractère
/// près, et rien de ce qu'il lance ne lui survit.
#[test]
fn un_sous_agent_garde_la_commande_qui_ne_laisse_rien_tourner() {
    let banc = Banc::new();
    let noms = |boite: &Boite| -> Vec<String> { boite.outils().iter().map(|outil| outil.spec().nom.clone()).collect() };
    let (sans, avec) = (banc.sans(), banc.boite(UNE));
    assert_eq!(
        noms(&sans),
        ["read", "glob", "grep", "edit", "write", "move", "shell", "todowrite"]
    );
    assert_eq!(
        noms(&avec),
        [
            "read",
            "glob",
            "grep",
            "edit",
            "write",
            "move",
            "shell",
            "stop_program",
            "todowrite"
        ]
    );
    let shell = |boite: &Boite| boite.trouver("shell").unwrap().spec().pour_le_modele();
    let ancienne = shell(&sans);
    assert!(ancienne.to_string().contains("nothing keeps running in the background"));
    let nouvelle = shell(&avec);
    let proprietes = nouvelle["function"]["parameters"]["properties"].as_object().unwrap();
    assert_eq!(
        proprietes.keys().collect::<Vec<_>>(),
        ["background", "command", "timeout", "workdir"]
    );
    assert_eq!(nouvelle["function"]["parameters"]["required"], json!(["command"]));
    assert!(!nouvelle.to_string().contains("nothing keeps running"));
    let sous_agent = avec.sans_programmes();
    assert_eq!(noms(&sous_agent), noms(&sans));
    assert_eq!(shell(&sous_agent), ancienne);
}

/// Sans programmes, un modèle qui écrit `background` lance une commande ordinaire, comme aujourd'hui : rien ne dure.
#[tokio::test]
async fn sans_programmes_background_ne_fait_rien_durer() {
    let banc = Banc::new();
    let arguments = json!({"command": banc.commande("passeur"), "background": true, "timeout": 20_000});
    let rendu = appeler(&banc.sans(), "shell", arguments).await.unwrap();
    assert!(
        matches!(
            rendu,
            Rendu::Commande {
                fin: FinDeCommande::Code(Some(0)),
                ..
            }
        ),
        "{rendu:?}"
    );
    arrete(banc.pid().await).await;
    assert!(banc.finis().is_empty());
}

/// Combien de commandes sont parties, et combien de fois Axolithe a regardé ce que l'une d'elles laissait.
#[derive(Default)]
struct Regards(Arc<Mutex<(u32, u32)>>);

impl Temoin for Regards {
    fn annoncer(&self, _: Vec<Acte>, _: Option<&[u8]>) -> Annonce {
        Annonce::new(true, |_| {})
    }
    fn commande(&self) -> Box<dyn FnOnce() + Send> {
        self.0.lock().unwrap().0 += 1;
        let compte = self.0.clone();
        Box::new(move || compte.lock().unwrap().1 += 1)
    }
}

/// Ce qu'un programme a changé des fichiers de la réponse se regarde quand il rend la main, lancé pour durer ou passé au bout
/// de son délai : sans cela, ils passeraient pour changés par l'utilisateur, et « Remettre » les laisserait.
#[tokio::test]
async fn ce_qu_un_programme_a_change_en_partant_se_regarde_quand_il_rend_la_main() {
    let banc = Banc::new();
    let boite = banc.boite(UNE);
    let regards = Arc::new(Regards::default());
    for (combien, comment) in [(1, json!({"background": true})), (2, json!({"timeout": 300}))] {
        let mut arguments = json!({"command": banc.commande("dort")});
        arguments
            .as_object_mut()
            .unwrap()
            .extend(comment.as_object().unwrap().clone());
        let contexte = Contexte {
            accord: &Oui::default(),
            annulation: &Annulation::new(),
            lanceur: None,
            messager: None,
            ecoute: None,
            temoin: Some(regards.clone()),
        };
        let sortie = boite.appeler("shell", &arguments.to_string(), &contexte).await.unwrap();
        assert!(sortie.rendu.en_texte().contains("in the background"));
        assert_eq!(banc.programmes.en_cours(None).len(), 1, "il tourne encore");
        assert_eq!(*regards.0.lock().unwrap(), (combien, combien));
        banc.programmes.arreter_ceux_de(None, Cause::Utilisateur).await;
    }
}
