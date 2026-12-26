//! Les processus liés à Axolithe, essayés pour de vrai : ce programme d'essais se relance lui-même dans un rôle
//! (`role_…`, nommé en premier argument, actif seulement avec `AXOLITHE_ESSAI_ROLE`) pour jouer le serveur, le
//! gardien, l'enfant qu'il lance et le petit-enfant que l'enfant lance à son tour.

#![cfg(test)]

use std::env;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpStream;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use axolithe_essais::AU_PLUS;
use axolithe_machine::processus::{self, Commande, Lignes};

const ROLE: &str = "AXOLITHE_ESSAI_ROLE";
/// Un rôle qui attend ne vit jamais plus longtemps : un essai raté ne laisse rien tourner après lui. C'est plus que
/// `AU_PLUS` : la mort qu'un essai attend n'est jamais sa fin naturelle.
const VIE_MAX: Duration = Duration::from_secs(300);
/// Ce qui suit le nom d'un rôle : le programme d'essais ne lance que l'essai de ce nom, sans rien écrire d'autre.
const OPTIONS: [&str; 3] = ["--exact", "--nocapture", "-q"];

/// Ce programme joue-t-il un rôle (et non la suite des essais) ?
fn est_un_role() -> bool {
    env::var_os(ROLE).is_some()
}

/// Ce programme joue-t-il le rôle `nom` ? Le gardien lance l'enfant avec des arguments que le programme d'essais
/// prend pour des noms d'essais : seul le premier argument dit le rôle.
fn role(nom: &str) -> bool {
    est_un_role() && env::args().nth(1).as_deref() == Some(nom)
}

fn dire(ligne: &str) {
    let mut sortie = std::io::stdout().lock();
    writeln!(sortie, "AXOLITHE {ligne}").unwrap();
    sortie.flush().unwrap();
}

fn arguments_role(role: &str) -> Vec<String> {
    std::iter::once(role).chain(OPTIONS).map(String::from).collect()
}

/// Sous Linux et Mac, ce programme d'essais joue aussi le gardien (`axolithe garde` dans Axolithe) ; sous Windows, le messager
/// (`axolithe prier`).
fn gardien() {
    let role = if cfg!(windows) { "role_prier" } else { "role_gardien" };
    let avant = arguments_role(role).into_iter().map(Into::into).collect();
    processus::definir_gardien(env::current_exe().unwrap(), avant);
}

fn commande_role(role: &str) -> Commande {
    gardien();
    Commande::new(env::current_exe().unwrap())
        .arguments(arguments_role(role))
        .variable(ROLE, "1")
}

fn std_role(role: &str) -> Command {
    let mut commande = Command::new(env::current_exe().unwrap());
    commande.args(arguments_role(role)).env(ROLE, "1");
    commande
}

/// Ce qu'un rôle dit (après `AXOLITHE `) : le programme d'essais du gardien écrit dans la même sortie, parfois
/// sans aller à la ligne (un point par essai fini).
fn message(ligne: &str) -> Option<&str> {
    ligne.split_once("AXOLITHE ").map(|(_, dit)| dit)
}

/// Lit `AXOLITHE nom valeur` dans les lignes d'un rôle (les autres viennent du programme d'essais).
fn lire_pid(lignes: &mut impl Iterator<Item = String>, nom: &str) -> u32 {
    for ligne in lignes.by_ref() {
        if let Some(reste) = message(&ligne).and_then(|dit| dit.strip_prefix(&format!("{nom} "))) {
            return reste.trim().parse().unwrap();
        }
    }
    panic!("{nom} jamais dit");
}

/// La même chose dans la sortie d'un enfant lancé par `processus`.
async fn lire_pids<R: tokio::io::AsyncRead + Unpin>(lignes: &mut Lignes<R>) -> (u32, u32) {
    let (mut enfant, mut petit) = (None, None);
    while let Some(ligne) = lignes.suivante().await.unwrap() {
        if let Some(pid) = message(&ligne).and_then(|dit| dit.strip_prefix("enfant ")) {
            enfant = Some(pid.trim().parse().unwrap());
        }
        if let Some(pid) = message(&ligne).and_then(|dit| dit.strip_prefix("petit-enfant ")) {
            petit = Some(pid.trim().parse().unwrap());
            break;
        }
    }
    (enfant.unwrap(), petit.unwrap())
}

fn attendre_mort(pid: u32, delai: Duration) -> bool {
    let debut = Instant::now();
    while debut.elapsed() < delai {
        if !processus::vivant(pid) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    false
}

fn tuer_si_vivant(pid: u32) {
    if !processus::vivant(pid) {
        return;
    }
    #[cfg(windows)]
    let _ = Command::new("taskkill")
        .args(["/F", "/PID", &pid.to_string()])
        .stdout(Stdio::null())
        .status();
    #[cfg(unix)]
    let _ = Command::new("kill").args(["-9", &pid.to_string()]).status();
}

/// Attend la mort de chacun ; tue ceux qui restent (pour ne rien laisser), puis dit lesquels sont morts.
fn morts(pids: &[u32]) -> Vec<bool> {
    let morts = pids.iter().map(|&pid| attendre_mort(pid, AU_PLUS)).collect();
    for &pid in pids {
        tuer_si_vivant(pid);
    }
    morts
}

// ---- Les rôles ----

#[test]
fn role_echo() {
    if !role("role_echo") {
        return;
    }
    for argument in env::args().skip(1) {
        dire(&format!("argument [{argument}]"));
    }
    dire(&format!(
        "variable [{}]",
        env::var("AXOLITHE_ESSAI_VARIABLE").unwrap_or_default()
    ));
    dire(&format!(
        "absente [{}]",
        env::var_os("AXOLITHE_ESSAI_RETIREE").is_none()
    ));
}

#[test]
fn role_dort() {
    if role("role_dort") {
        std::thread::sleep(VIE_MAX);
    }
}

#[test]
fn role_petit_enfant() {
    if role("role_petit_enfant") {
        std::thread::sleep(VIE_MAX);
    }
}

/// Lance un petit-enfant à la manière d'un programme ordinaire (sans rien d'Axolithe), dit les deux numéros, attend.
#[test]
fn role_enfant() {
    if !role("role_enfant") {
        return;
    }
    let mut petit = std_role("role_petit_enfant")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    dire(&format!("enfant {}", std::process::id()));
    dire(&format!("petit-enfant {}", petit.id()));
    std::thread::sleep(VIE_MAX);
    let _ = petit.kill();
    let _ = petit.wait();
}

/// Le port que `role_client` appelle.
const PORT: &str = "AXOLITHE_ESSAI_PORT";

/// Ouvre une connexion et la garde ; dit d'où elle part.
#[test]
fn role_client() {
    if !role("role_client") {
        return;
    }
    let port: u16 = env::var(PORT).unwrap().parse().unwrap();
    let connexion = TcpStream::connect(("127.0.0.1", port)).unwrap();
    dire(&format!("client {}", std::process::id()));
    dire(&format!("port {}", connexion.local_addr().unwrap().port()));
    std::thread::sleep(VIE_MAX);
}

/// Lance `role_client` détaché, et finit aussitôt : il n'a plus de parent.
#[test]
fn role_passeur() {
    if !role("role_passeur") {
        return;
    }
    let mut client = std_role("role_client");
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut client, 0);
    #[cfg(windows)]
    {
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        std::os::windows::process::CommandExt::creation_flags(&mut client, DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP);
    }
    drop(client.spawn().unwrap());
}

/// Une commande qui tourne encore une fois son client détaché.
#[test]
fn role_commande() {
    if role("role_commande") {
        std_role("role_passeur").status().unwrap();
        std::thread::sleep(VIE_MAX);
    }
}

/// Une connexion donnée à un autre programme, comme son entrée.
#[cfg_attr(
    windows,
    allow(unsafe_code, reason = "une connexion n'est une entrée que par sa poignée")
)]
fn en_entree(connexion: TcpStream) -> Stdio {
    #[cfg(windows)]
    {
        use std::os::windows::io::{FromRawHandle, IntoRawSocket, OwnedHandle, RawHandle};
        // SAFETY: la poignée vient d'être rendue par sa connexion ; elle n'est plus qu'ici.
        Stdio::from(unsafe { OwnedHandle::from_raw_handle(connexion.into_raw_socket() as RawHandle) })
    }
    #[cfg(unix)]
    Stdio::from(std::os::fd::OwnedFd::from(connexion))
}

/// Ouvre une connexion, la lègue à un programme qui la garde, et finit aussitôt : le système la dit encore à lui.
#[test]
fn role_testateur() {
    if !role("role_testateur") {
        return;
    }
    let port: u16 = env::var(PORT).unwrap().parse().unwrap();
    let connexion = TcpStream::connect(("127.0.0.1", port)).unwrap();
    let sien = connexion.local_addr().unwrap().port();
    let mut heritier = std_role("role_petit_enfant");
    drop(heritier.stdin(en_entree(connexion)).spawn().unwrap());
    dire(&format!("client {}", std::process::id()));
    dire(&format!("port {sien}"));
}

/// Une commande qui tourne encore une fois sa connexion léguée ; elle dit quand celui qui l'a ouverte est fini.
#[test]
fn role_commande_qui_legue() {
    if role("role_commande_qui_legue") {
        std_role("role_testateur").status().unwrap();
        dire("legue 1");
        std::thread::sleep(VIE_MAX);
    }
}

/// Joue le serveur : lance l'enfant par `processus`, redit les numéros, attend d'être tué.
#[test]
fn role_serveur() {
    if !role("role_serveur") {
        return;
    }
    let execution = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .unwrap();
    execution.block_on(async {
        let mut enfant = processus::lancer(commande_role("role_enfant")).await.unwrap();
        dire(&format!("lance {}", enfant.pid()));
        let mut lignes = Lignes::new(enfant.sortie().unwrap());
        let (pid, petit) = lire_pids(&mut lignes).await;
        dire(&format!("enfant {pid}"));
        dire(&format!("petit-enfant {petit}"));
        tokio::time::sleep(VIE_MAX).await;
        drop(enfant);
    });
}

/// Joue le serveur d'une commande de l'agent, dont un programme détaché n'a plus de parent.
#[test]
fn role_serveur_d_une_commande() {
    if !role("role_serveur_d_une_commande") {
        return;
    }
    let execution = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .unwrap();
    execution.block_on(async {
        let ecoute = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = ecoute.local_addr().unwrap().port().to_string();
        let commande = commande_role("role_commande").variable(PORT, port).de_l_agent();
        let mut commande = processus::lancer(commande).await.unwrap();
        dire(&format!("lance {}", commande.pid()));
        let mut lignes = Lignes::new(commande.sortie().unwrap());
        while let Some(ligne) = lignes.suivante().await.unwrap() {
            if let Some(pid) = message(&ligne).and_then(|dit| dit.strip_prefix("client ")) {
                dire(&format!("detache {pid}"));
                break;
            }
        }
        tokio::time::sleep(VIE_MAX).await;
        drop(commande);
    });
}

/// Le gardien, tel qu'`axolithe garde <pid> -- programme …` le joue : `role_gardien <options> <pid> -- …`.
#[cfg(unix)]
#[test]
fn role_gardien() {
    if !role("role_gardien") {
        return;
    }
    let arguments: Vec<std::ffi::OsString> = env::args_os().collect();
    let separation = arguments.iter().position(|argument| argument == "--").unwrap();
    let serveur: u32 = arguments[separation - 1].to_str().unwrap().parse().unwrap();
    let code = processus::garde::garder(serveur, &arguments[separation + 1], &arguments[separation + 2..]);
    std::process::exit(code);
}

/// Le messager, tel qu'`axolithe prier <pid>` le joue : `role_prier <options> <pid>`.
#[cfg(windows)]
#[test]
fn role_prier() {
    if env::args().nth(1).as_deref() == Some("role_prier")
        && let Some(pid) = env::args().next_back().and_then(|dernier| dernier.parse().ok())
    {
        std::process::exit(processus::messager::prier(pid));
    }
}

/// Le fichier où un programme prié de s'arrêter écrit qu'il a fini son travail.
#[cfg(windows)]
const TRAVAIL: &str = "AXOLITHE_ESSAI_TRAVAIL";

/// Attend qu'on lui demande de s'arrêter.
#[cfg(windows)]
fn jusqu_a_la_priere(ensuite: impl FnOnce()) {
    let execution = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    execution.block_on(async {
        let mut arret = tokio::signal::windows::ctrl_break().unwrap();
        dire(&format!("pret {}", std::process::id()));
        tokio::time::timeout(VIE_MAX, arret.recv()).await.unwrap();
        ensuite();
    });
}

/// Prié de s'arrêter, il finit ce qu'il écrit, en une demi-seconde.
#[cfg(windows)]
#[test]
fn role_poli() {
    if role("role_poli") {
        jusqu_a_la_priere(|| {
            std::thread::sleep(Duration::from_millis(500));
            std::fs::write(env::var_os(TRAVAIL).unwrap(), "fini").unwrap();
        });
    }
}

/// Prié de s'arrêter, il n'en fait rien.
#[cfg(windows)]
#[test]
fn role_sourd() {
    if role("role_sourd") {
        jusqu_a_la_priere(|| std::thread::sleep(VIE_MAX));
    }
}

/// Lance `role_poli` et l'attend, comme un shell : prié de s'arrêter, il part aussitôt.
#[cfg(windows)]
#[test]
fn role_shell() {
    if role("role_shell") {
        std_role("role_poli").status().unwrap();
    }
}

/// Un programme de l'utilisateur, entré dans la console de celui dont `PORT` dit le numéro.
#[cfg(windows)]
#[test]
#[allow(unsafe_code, reason = "changer de console est un appel du système")]
fn role_intrus() {
    if role("role_intrus") {
        use windows_sys::Win32::System::Console::{AttachConsole, FreeConsole};
        let pid = env::var(PORT).unwrap().parse().unwrap();
        // SAFETY: ne change que la console de ce processus.
        assert!(unsafe { FreeConsole() != 0 && AttachConsole(pid) != 0 });
        dire(&format!("enfant {}", std::process::id()));
        std::thread::sleep(VIE_MAX);
    }
}

/// Il a quitté la console qu'Axolithe lui a donnée : personne ne peut le prier.
#[cfg(windows)]
#[test]
#[allow(unsafe_code, reason = "quitter sa console est un appel du système")]
fn role_sans_console() {
    if role("role_sans_console") {
        // SAFETY: ne change que la console de ce processus.
        unsafe { windows_sys::Win32::System::Console::FreeConsole() };
        dire(&format!("pret {}", std::process::id()));
        std::thread::sleep(VIE_MAX);
    }
}

// ---- Les essais ----

/// Lance `role`, qui écrira dans `travail`, et attend qu'il soit prêt ; le numéro de celui qui l'est.
#[cfg(windows)]
async fn lancer_a_prier(role: &str, travail: &std::path::Path) -> (processus::Enfant, u32) {
    let mut lance = processus::lancer(commande_role(role).variable(TRAVAIL, travail))
        .await
        .unwrap();
    let mut lignes = Lignes::new(lance.sortie().unwrap());
    loop {
        let ligne = lignes.suivante().await.unwrap().unwrap();
        if let Some(pid) = message(&ligne).and_then(|dit| dit.strip_prefix("pret ")) {
            // La suite de sa sortie n'est plus lue : il n'écrit plus rien.
            return (lance, pid.trim().parse().unwrap());
        }
    }
}

/// Un arrêt doux laisse finir ce qui s'écrit, même quand le shell qui l'a lancé est déjà parti. Ni ce programme-ci, qui joue
/// Axolithe, ni un autre qu'il a lancé ne reçoivent la demande.
#[cfg(windows)]
#[tokio::test]
async fn un_arret_doux_laisse_finir_le_programme_et_ses_petits_enfants_sans_toucher_aux_autres() {
    if est_un_role() {
        return;
    }
    let dossier = tempfile::tempdir().unwrap();
    let la = |nom: &str| dossier.path().join(nom);
    let (mut autre, voisin) = lancer_a_prier("role_poli", &la("voisin")).await;
    for role in ["role_poli", "role_shell"] {
        let (mut lance, pid) = lancer_a_prier(role, &la(role)).await;
        let debut = Instant::now();
        lance.arreter_doucement(AU_PLUS).await.unwrap();
        assert!(debut.elapsed() < AU_PLUS, "il s'arrête de lui-même");
        assert_eq!(std::fs::read_to_string(la(role)).unwrap_or_default(), "fini", "{role}");
        assert!(!processus::vivant(pid) && lance.attendre_arbre(Duration::ZERO).await);
    }
    assert!(processus::vivant(voisin) && !la("voisin").exists());
    autre.tuer().await.unwrap();
    assert!(!la("voisin").exists());
}

/// Quelqu'un d'autre est dans la console du programme : personne n'y est prié, le programme est coupé net, et l'autre continue.
#[cfg(windows)]
#[tokio::test]
async fn un_programme_de_l_utilisateur_n_est_jamais_prie_de_s_arreter() {
    if est_un_role() {
        return;
    }
    let dossier = tempfile::tempdir().unwrap();
    let travail = dossier.path().join("travail");
    let (mut lance, pid) = lancer_a_prier("role_poli", &travail).await;
    let mut intrus = std_role("role_intrus")
        .env(PORT, pid.to_string())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut lignes = BufReader::new(intrus.stdout.take().unwrap())
        .lines()
        .map_while(Result::ok);
    lire_pid(&mut lignes, "enfant");
    lance.arreter_doucement(AU_PLUS).await.unwrap();
    let (vit, prie) = (intrus.try_wait().unwrap().is_none(), travail.exists());
    intrus.kill().unwrap();
    intrus.wait().unwrap();
    assert!(vit && !prie, "l'autre vit : {vit}, le programme a été prié : {prie}");
    assert!(!processus::vivant(pid));
}

/// Celui qui n'écoute pas est coupé au bout du délai ; celui que personne ne peut prier, aussitôt.
#[cfg(windows)]
#[tokio::test]
async fn un_arret_doux_qui_n_est_pas_entendu_est_net() {
    if est_un_role() {
        return;
    }
    let dossier = tempfile::tempdir().unwrap();
    let delai = Duration::from_secs(2);
    let (mut sourd, pid) = lancer_a_prier("role_sourd", &dossier.path().join("a")).await;
    let debut = Instant::now();
    sourd.arreter_doucement(delai).await.unwrap();
    assert!(debut.elapsed() >= delai && debut.elapsed() < delai + AU_PLUS);
    assert!(!processus::vivant(pid));

    let (mut sans, pid) = lancer_a_prier("role_sans_console", &dossier.path().join("b")).await;
    let debut = Instant::now();
    sans.arreter_doucement(AU_PLUS).await.unwrap();
    assert!(debut.elapsed() < AU_PLUS, "personne à attendre");
    assert!(!processus::vivant(pid));
}

/// Le serveur tué de force (sans rien pouvoir faire) : l'enfant, son petit-enfant et, sous Linux et Mac, le
/// gardien meurent avec lui.
#[test]
fn le_serveur_tue_de_force_n_en_laisse_aucun() {
    if est_un_role() {
        return;
    }
    let mut serveur = std_role("role_serveur").stdout(Stdio::piped()).spawn().unwrap();
    let mut lignes = BufReader::new(serveur.stdout.take().unwrap())
        .lines()
        .map_while(Result::ok);
    let lance = lire_pid(&mut lignes, "lance");
    let enfant = lire_pid(&mut lignes, "enfant");
    let petit = lire_pid(&mut lignes, "petit-enfant");
    assert!(processus::vivant(lance) && processus::vivant(enfant) && processus::vivant(petit));
    serveur.kill().unwrap();
    serveur.wait().unwrap();
    assert_eq!(
        morts(&[lance, enfant, petit]),
        [true; 3],
        "lancé (gardien sous Unix), enfant, petit-enfant"
    );
}

/// Le même, d'une commande de l'agent : ce qu'elle a détaché, qui n'est plus de son groupe ni l'enfant de personne, ne
/// survit pas non plus à Axolithe. (Mac : rien ne le retrouve.)
#[cfg(any(windows, target_os = "linux"))]
#[test]
fn le_serveur_tue_de_force_ne_laisse_pas_ce_qu_une_commande_a_detache() {
    if est_un_role() {
        return;
    }
    let mut serveur = std_role("role_serveur_d_une_commande")
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut lignes = BufReader::new(serveur.stdout.take().unwrap())
        .lines()
        .map_while(Result::ok);
    let lance = lire_pid(&mut lignes, "lance");
    let detache = lire_pid(&mut lignes, "detache");
    assert!(processus::vivant(lance) && processus::vivant(detache));
    serveur.kill().unwrap();
    serveur.wait().unwrap();
    assert_eq!(
        morts(&[lance, detache]),
        [true; 2],
        "la commande, son programme détaché"
    );
}

/// Le gardien tué de force, le serveur vivant : le serveur le voit finir et tue le reste du groupe.
#[cfg(unix)]
#[tokio::test]
async fn le_gardien_tue_ne_laisse_rien() {
    if est_un_role() {
        return;
    }
    let mut lance = processus::lancer(commande_role("role_enfant")).await.unwrap();
    let mut lignes = Lignes::new(lance.sortie().unwrap());
    let (enfant, petit) = lire_pids(&mut lignes).await;
    let gardien = lance.pid();
    assert_ne!(gardien, enfant);
    assert!(processus::vivant(gardien) && processus::vivant(enfant) && processus::vivant(petit));
    assert!(
        Command::new("kill")
            .args(["-9", &gardien.to_string()])
            .status()
            .unwrap()
            .success()
    );
    let fin = tokio::time::timeout(AU_PLUS, lance.attendre()).await;
    assert_eq!(
        morts(&[gardien, enfant, petit]),
        [true; 3],
        "gardien, enfant, petit-enfant"
    );
    assert!(!fin.unwrap().unwrap().success());
}

#[tokio::test]
async fn arreter_arrete_l_arbre_entier() {
    if est_un_role() {
        return;
    }
    let mut lance = processus::lancer(commande_role("role_enfant")).await.unwrap();
    let mut lignes = Lignes::new(lance.sortie().unwrap());
    let (enfant, petit) = lire_pids(&mut lignes).await;
    let pid = lance.pid();
    assert!(processus::vivant(enfant) && processus::vivant(petit));
    let debut = Instant::now();
    lance.arreter(Duration::from_millis(500)).await.unwrap();
    assert!(debut.elapsed() < AU_PLUS);
    assert_eq!(morts(&[pid, enfant, petit]), [true; 3], "lancé, enfant, petit-enfant");
}

/// Un programme fini de lui-même : ce qu'il avait lancé et qui tourne encore est tué.
#[tokio::test]
async fn ce_qu_un_programme_fini_a_lance_ne_lui_survit_pas() {
    if est_un_role() {
        return;
    }
    let mut lance = processus::lancer(commande_role("role_enfant")).await.unwrap();
    let mut lignes = Lignes::new(lance.sortie().unwrap());
    let (enfant, petit) = lire_pids(&mut lignes).await;
    // L'enfant seul est tué, comme s'il finissait de lui-même : son petit-enfant tourne encore.
    tuer_si_vivant(enfant);
    tokio::time::timeout(AU_PLUS, lance.attendre()).await.unwrap().unwrap();
    assert_eq!(morts(&[petit]), [true], "petit-enfant");
}

/// Les commandes de l'agent qui tournent se comptent pour tout le programme : un essai qui en lance une à la fois.
#[cfg(any(windows, target_os = "linux"))]
static UNE_COMMANDE_A_LA_FOIS: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Au bout d'une connexion, une commande de l'agent se reconnaît même par un programme qu'elle a détaché et dont le parent
/// est fini ; un autre programme d'Axolithe, ou celui-ci, non.
#[cfg(any(windows, target_os = "linux"))]
#[tokio::test]
async fn une_commande_de_l_agent_se_reconnait_au_bout_d_une_connexion() {
    use axolithe_machine::processus::agent::{self, Programme};
    use std::net::{SocketAddr, TcpListener};
    if est_un_role() {
        return;
    }
    let _seule = UNE_COMMANDE_A_LA_FOIS.lock().await;
    let ecoute = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let serveur = ecoute.local_addr().unwrap();
    let client = async |commande: Commande| {
        let mut lance = processus::lancer(commande.variable(PORT, serveur.port().to_string()))
            .await
            .unwrap();
        let mut lignes = Lignes::new(lance.sortie().unwrap());
        let (mut pid, mut port) = (0, None);
        while port.is_none() {
            let ligne = lignes.suivante().await.unwrap().unwrap();
            let dit = |nom: &str| message(&ligne)?.strip_prefix(nom)?.trim().parse::<u32>().ok();
            pid = dit("client ").unwrap_or(pid);
            port = dit("port ");
        }
        let port = u16::try_from(port.unwrap()).unwrap();
        (lance, lignes, pid, SocketAddr::from(([127, 0, 0, 1], port)))
    };
    let ici = TcpStream::connect(serveur).unwrap();
    let (_ordinaire, _ses_lignes, _, autre) = client(commande_role("role_client")).await;
    assert!(!agent::commandes_en_cours());

    let (mut commande, _lignes, detache, sien) = client(commande_role("role_commande").de_l_agent()).await;
    assert!(agent::commandes_en_cours());
    assert_eq!(agent::au_bout_de(sien, serveur), Programme::DeLAgent);
    assert_eq!(agent::au_bout_de(autre, serveur), Programme::Autre);
    assert_eq!(agent::au_bout_de(ici.local_addr().unwrap(), serveur), Programme::Autre);
    // Une connexion que personne ne tient.
    let personne = SocketAddr::from(([127, 0, 0, 1], 1));
    assert_eq!(agent::au_bout_de(personne, serveur), Programme::Inconnu);

    commande.tuer().await.unwrap();
    drop(commande);
    assert_eq!(morts(&[detache]), [true], "le client détaché");
    assert!(!agent::commandes_en_cours());
}

/// Une connexion ouverte par un programme de la commande, puis léguée à un autre avant de finir : le système nomme encore
/// le premier, qui n'est plus dans l'arbre. Elle reste celle de la commande.
#[cfg(any(windows, target_os = "linux"))]
#[tokio::test]
async fn une_connexion_leguee_par_un_programme_fini_reste_celle_de_la_commande() {
    use axolithe_machine::processus::agent::{self, Programme};
    use std::net::{SocketAddr, TcpListener};
    if est_un_role() {
        return;
    }
    let ecoute = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let serveur = ecoute.local_addr().unwrap();
    let _seule = UNE_COMMANDE_A_LA_FOIS.lock().await;
    let commande = commande_role("role_commande_qui_legue")
        .variable(PORT, serveur.port().to_string())
        .de_l_agent();
    let mut commande = processus::lancer(commande).await.unwrap();
    let mut lignes = Lignes::new(commande.sortie().unwrap());
    let (mut testateur, mut port) = (0, 0);
    loop {
        let ligne = lignes.suivante().await.unwrap().unwrap();
        let dit = |nom: &str| message(&ligne)?.strip_prefix(nom)?.trim().parse::<u32>().ok();
        testateur = dit("client ").unwrap_or(testateur);
        port = dit("port ").unwrap_or(port);
        if dit("legue ").is_some() {
            break;
        }
    }
    assert!(attendre_mort(testateur, AU_PLUS), "celui qui l'a ouverte est fini");
    let sien = SocketAddr::from(([127, 0, 0, 1], u16::try_from(port).unwrap()));
    assert_eq!(agent::au_bout_de(sien, serveur), Programme::DeLAgent);
    commande.tuer().await.unwrap();
}

/// Une connexion qu'Axolithe a reçue (celle de la page, avec sa clé) n'est pas donnée aux programmes qu'il lance : fermée
/// ici, elle l'est pour tout le monde.
#[tokio::test]
async fn une_connexion_recue_ne_passe_pas_a_ce_qu_axolithe_lance() {
    use std::io::Read;
    if est_un_role() {
        return;
    }
    let ecoute = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let mut page = TcpStream::connect(ecoute.local_addr().unwrap()).unwrap();
    let (recue, _) = ecoute.accept().await.unwrap();
    let mut lance = processus::lancer(commande_role("role_dort")).await.unwrap();
    drop(recue);
    page.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    let lu = tokio::task::spawn_blocking(move || page.read(&mut [0; 16]))
        .await
        .unwrap();
    assert_eq!(lu.unwrap(), 0, "un programme lancé tient encore la connexion");
    lance.tuer().await.unwrap();
}

#[tokio::test]
async fn les_arguments_et_les_variables_passent_tels_quels() {
    if est_un_role() {
        return;
    }
    let arguments = [
        "avec des espaces",
        "é ü ß 日本",
        "\"guillemets\"",
        "fin\\",
        "a\\\\\"b",
        "",
        "--",
    ];
    // Retirée après avoir été donnée : la dernière demande gagne.
    let commande = commande_role("role_echo")
        .arguments(arguments)
        .variable("AXOLITHE_ESSAI_VARIABLE", "valeur é")
        .variable("AXOLITHE_ESSAI_RETIREE", "x")
        .sans_variable("AXOLITHE_ESSAI_RETIREE");
    let mut enfant = processus::lancer(commande).await.unwrap();
    let mut lignes = Lignes::new(enfant.sortie().unwrap());
    let mut vus = Vec::new();
    let mut variable = None;
    let mut absente = None;
    while let Some(ligne) = lignes.suivante().await.unwrap() {
        if let Some(reste) = message(&ligne).and_then(|dit| dit.strip_prefix("argument [")) {
            vus.push(reste.trim_end_matches(']').to_string());
        } else if let Some(reste) = message(&ligne).and_then(|dit| dit.strip_prefix("variable [")) {
            variable = Some(reste.trim_end_matches(']').to_string());
        } else if let Some(reste) = message(&ligne).and_then(|dit| dit.strip_prefix("absente [")) {
            absente = Some(reste.trim_end_matches(']').to_string());
        }
    }
    assert!(enfant.attendre().await.unwrap().success());
    // Les quatre premiers arguments sont ceux du programme d'essais (le rôle et ses options).
    assert_eq!(&vus[4..], &arguments);
    assert_eq!(variable.as_deref(), Some("valeur é"));
    assert_eq!(absente.as_deref(), Some("true"));
}

/// Vingt lancements en même temps : la sortie de chaque programme court se ferme à sa fin, même si les
/// programmes longs lancés au même instant vivent encore (aucune poignée de tuyau n'a fui de l'un à l'autre).
#[tokio::test(flavor = "multi_thread", worker_threads = 8)]
async fn les_tuyaux_d_un_enfant_ne_fuient_pas_dans_un_autre() {
    if est_un_role() {
        return;
    }
    let (mut longs, mut courts) = (Vec::new(), Vec::new());
    for numero in 0..20 {
        if numero % 2 == 0 {
            longs.push(tokio::spawn(processus::lancer(commande_role("role_dort"))));
        } else {
            courts.push(tokio::spawn(async {
                let mut court = processus::lancer(commande_role("role_echo")).await.unwrap();
                let mut lignes = Lignes::new(court.sortie().unwrap());
                while lignes.suivante().await.unwrap().is_some() {}
                court.attendre().await.unwrap();
            }));
        }
    }
    // Les longs vivent jusqu'à ce que les courts soient tous finis.
    for court in courts {
        tokio::time::timeout(AU_PLUS, court)
            .await
            .expect("la sortie d'un programme fini reste ouverte")
            .unwrap();
    }
    for long in longs {
        let mut long = long.await.unwrap().unwrap();
        assert!(processus::vivant(long.pid()));
        long.tuer().await.unwrap();
    }
}

#[tokio::test]
async fn un_programme_introuvable_est_une_erreur() {
    if est_un_role() {
        return;
    }
    gardien();
    let introuvable = processus::lancer(Commande::new("axolithe-programme-qui-n-existe-pas")).await;
    assert_eq!(
        introuvable.err().map(|erreur| erreur.kind()),
        Some(std::io::ErrorKind::NotFound)
    );
}

#[tokio::test]
async fn un_processus_fini_ne_vit_plus() {
    if est_un_role() {
        return;
    }
    assert!(processus::vivant(std::process::id()));
    let mut court = processus::lancer(commande_role("role_echo")).await.unwrap();
    let pid = court.pid();
    assert!(court.attendre().await.unwrap().success());
    assert!(!processus::vivant(pid));
    // L'enfant fini, `tuer` rend sa fin sans erreur.
    assert!(court.tuer().await.unwrap().success());
}

/// Le fil qui a demandé le lancement peut finir (ici un fil des tâches bloquantes, arrêté après 50 ms sans
/// travail) : l'enfant vit toujours (le piège de `PR_SET_PDEATHSIG`, qui suit la mort d'un fil).
#[test]
fn un_enfant_survit_a_la_fin_du_fil_qui_l_a_demande() {
    if est_un_role() {
        return;
    }
    let execution = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(1)
        .thread_keep_alive(Duration::from_millis(50))
        .enable_all()
        .build()
        .unwrap();
    let poignee = execution.handle().clone();
    let mut enfant = execution
        .block_on(execution.spawn_blocking(move || poignee.block_on(processus::lancer(commande_role("role_dort")))))
        .unwrap()
        .unwrap();
    std::thread::sleep(Duration::from_millis(800));
    let vivant = processus::vivant(enfant.pid());
    execution.block_on(enfant.tuer()).unwrap();
    assert!(vivant, "l'enfant est mort avec le fil qui l'a demandé");
}

/// Un programme lancé à la plus basse priorité y est vraiment (Windows : la classe « Idle » ; Linux et Mac : `nice`
/// à 19). Seule la ligne qu'il dit compte (le gardien, ce programme d'essais joué dans son rôle, écrit aussi dans la
/// même sortie).
#[tokio::test]
async fn la_plus_basse_priorite_est_donnee() {
    if est_un_role() {
        return;
    }
    gardien();
    // `ROLE` : le gardien, ce programme d'essais, ne joue son rôle qu'avec lui (sous Linux et Mac).
    #[cfg(windows)]
    let commande = Commande::new("powershell")
        .arguments([
            "-NoProfile",
            "-Command",
            "'AXOLITHE ' + (Get-Process -Id $PID).PriorityClass",
        ])
        .variable(ROLE, "1")
        .priorite_basse();
    // La 19e valeur de /proc/<pid>/stat : sa gentillesse (`ps` n'est pas sur tout Linux).
    #[cfg(target_os = "linux")]
    let commande = Commande::new("sh")
        .arguments(["-c", "echo AXOLITHE $(cut -d' ' -f19 /proc/$$/stat)"])
        .variable(ROLE, "1")
        .priorite_basse();
    #[cfg(target_os = "macos")]
    let commande = Commande::new("sh")
        .arguments(["-c", "echo AXOLITHE $(ps -o ni= -p $$)"])
        .variable(ROLE, "1")
        .priorite_basse();
    let mut enfant = processus::lancer(commande).await.unwrap();
    let mut lignes = Lignes::new(enfant.sortie().unwrap());
    let mut dit = String::new();
    while let Some(ligne) = lignes.suivante().await.unwrap() {
        if let Some(valeur) = ligne.trim().strip_prefix("AXOLITHE ") {
            dit = valeur.trim().to_owned();
        }
    }
    assert!(enfant.attendre().await.unwrap().success());
    #[cfg(windows)]
    assert_eq!(dit, "Idle");
    #[cfg(unix)]
    assert_eq!(dit, "19");
}
