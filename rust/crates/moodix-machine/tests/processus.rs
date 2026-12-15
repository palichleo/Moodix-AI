//! Les processus liés à Moodix, essayés pour de vrai : ce programme d'essais se relance lui-même dans un rôle
//! (`role_…`, choisi par le nom de l'essai, actif seulement avec `MOODIX_ESSAI_ROLE`) pour jouer le serveur,
//! l'enfant qu'il lance et le petit-enfant que l'enfant lance à son tour.

#![cfg(test)]

use std::env;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use moodix_machine::processus::{self, Commande, Lignes};

const ROLE: &str = "MOODIX_ESSAI_ROLE";
#[cfg(unix)]
const PID_SERVEUR: &str = "MOODIX_ESSAI_PID_SERVEUR";
/// Un rôle qui attend ne vit jamais plus longtemps : un essai raté ne laisse rien tourner après lui.
const VIE_MAX: Duration = Duration::from_secs(60);

fn dans_un_role() -> bool {
    env::var_os(ROLE).is_some()
}

fn dire(ligne: &str) {
    let mut sortie = std::io::stdout().lock();
    writeln!(sortie, "MOODIX {ligne}").unwrap();
    sortie.flush().unwrap();
}

/// Ce programme d'essais, dans le rôle `role`.
fn moi(role: &str) -> (std::path::PathBuf, Vec<String>) {
    (
        env::current_exe().unwrap(),
        vec![role.into(), "--exact".into(), "--nocapture".into(), "-q".into()],
    )
}

fn commande_role(role: &str) -> Commande {
    let (programme, arguments) = moi(role);
    Commande::new(programme).arguments(arguments).variable(ROLE, "1")
}

fn std_role(role: &str) -> Command {
    let (programme, arguments) = moi(role);
    let mut commande = Command::new(programme);
    commande.args(arguments).env(ROLE, "1");
    commande
}

/// Lit `MOODIX nom valeur` dans les lignes d'un rôle (les autres viennent du programme d'essais).
fn lire_pid(lignes: &mut impl Iterator<Item = String>, nom: &str) -> u32 {
    for ligne in lignes.by_ref() {
        if let Some(reste) = ligne.strip_prefix(&format!("MOODIX {nom} ")) {
            return reste.trim().parse().unwrap();
        }
    }
    panic!("{nom} jamais dit");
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
    let _ = Command::new("taskkill").args(["/F", "/PID", &pid.to_string()]).status();
    #[cfg(unix)]
    let _ = Command::new("kill").args(["-9", &pid.to_string()]).status();
}

// ---- Les rôles ----

#[test]
fn role_echo() {
    if !dans_un_role() {
        return;
    }
    for argument in env::args().skip(1) {
        dire(&format!("argument [{argument}]"));
    }
    dire(&format!(
        "variable [{}]",
        env::var("MOODIX_ESSAI_VARIABLE").unwrap_or_default()
    ));
    dire(&format!("absente [{}]", env::var_os("MOODIX_ESSAI_RETIREE").is_none()));
}

#[test]
fn role_dort() {
    if dans_un_role() {
        std::thread::sleep(VIE_MAX);
    }
}

#[test]
fn role_petit_enfant() {
    if dans_un_role() {
        std::thread::sleep(VIE_MAX);
    }
}

/// Lance un petit-enfant à la manière d'un programme ordinaire (sans rien de Moodix), dit les deux numéros, attend.
#[test]
fn role_enfant() {
    if !dans_un_role() {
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

/// Joue le serveur : lance l'enfant par `processus`, redit les numéros, attend d'être tué.
#[test]
fn role_serveur() {
    if !dans_un_role() {
        return;
    }
    let execution = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .unwrap();
    execution.block_on(async {
        let mut enfant = processus::lancer(commande_role("role_enfant")).await.unwrap();
        let mut lignes = Lignes::new(enfant.sortie().unwrap());
        while let Some(ligne) = lignes.suivante().await.unwrap() {
            if ligne.starts_with("MOODIX ") {
                println!("{ligne}");
            }
            if ligne.starts_with("MOODIX petit-enfant") {
                break;
            }
        }
        tokio::time::sleep(VIE_MAX).await;
        drop(enfant);
    });
}

/// Le gardien, tel que `moodix garde` le joue.
#[cfg(unix)]
#[test]
fn role_garde() {
    if !dans_un_role() {
        return;
    }
    let serveur: u32 = env::var(PID_SERVEUR).unwrap().parse().unwrap();
    let (programme, arguments) = moi("role_enfant");
    let arguments: Vec<std::ffi::OsString> = arguments.into_iter().map(Into::into).collect();
    std::process::exit(processus::garde::garder(serveur, programme.as_os_str(), &arguments));
}

/// Joue le serveur sous Mac : lance le gardien comme chef d'un groupe neuf, redit les numéros, attend.
#[cfg(unix)]
#[test]
fn role_serveur_garde() {
    use std::os::unix::process::CommandExt;
    if !dans_un_role() {
        return;
    }
    let mut garde = std_role("role_garde")
        .env(PID_SERVEUR, std::process::id().to_string())
        .process_group(0)
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    dire(&format!("garde {}", garde.id()));
    let lignes = BufReader::new(garde.stdout.take().unwrap()).lines();
    for ligne in lignes.map_while(Result::ok) {
        if ligne.starts_with("MOODIX ") {
            println!("{ligne}");
        }
        if ligne.starts_with("MOODIX petit-enfant") {
            break;
        }
    }
    std::thread::sleep(VIE_MAX);
    let _ = garde.kill();
    let _ = garde.wait();
}

// ---- Les essais ----

/// Lance le rôle `role` comme un vrai serveur et rend ses lignes.
fn lancer_serveur(role: &str) -> (Child, impl Iterator<Item = String>) {
    let mut serveur = std_role(role).stdout(Stdio::piped()).spawn().unwrap();
    let lignes = BufReader::new(serveur.stdout.take().unwrap())
        .lines()
        .map_while(Result::ok);
    (serveur, lignes)
}

#[test]
fn le_serveur_tue_de_force_n_en_laisse_aucun() {
    if dans_un_role() {
        return;
    }
    let (mut serveur, mut lignes) = lancer_serveur("role_serveur");
    let enfant = lire_pid(&mut lignes, "enfant");
    let petit = lire_pid(&mut lignes, "petit-enfant");
    assert!(processus::vivant(enfant) && processus::vivant(petit));
    serveur.kill().unwrap();
    serveur.wait().unwrap();
    let enfant_mort = attendre_mort(enfant, Duration::from_secs(10));
    #[cfg(target_os = "linux")]
    {
        // Sous Linux, seul l'enfant direct reçoit le signal de la mort du serveur (en-tête de `processus`).
        tuer_si_vivant(petit);
        assert!(enfant_mort, "l'enfant a survécu au serveur");
    }
    #[cfg(not(target_os = "linux"))]
    {
        let petit_mort = attendre_mort(petit, Duration::from_secs(10));
        tuer_si_vivant(enfant);
        tuer_si_vivant(petit);
        assert!(enfant_mort, "l'enfant a survécu au serveur");
        assert!(petit_mort, "le petit-enfant a survécu au serveur");
    }
}

#[cfg(unix)]
#[test]
fn le_gardien_tue_le_groupe_quand_le_serveur_disparait() {
    if dans_un_role() {
        return;
    }
    let (mut serveur, mut lignes) = lancer_serveur("role_serveur_garde");
    let garde = lire_pid(&mut lignes, "garde");
    let enfant = lire_pid(&mut lignes, "enfant");
    let petit = lire_pid(&mut lignes, "petit-enfant");
    assert!(processus::vivant(garde) && processus::vivant(enfant) && processus::vivant(petit));
    serveur.kill().unwrap();
    serveur.wait().unwrap();
    let morts = [garde, enfant, petit].map(|pid| attendre_mort(pid, Duration::from_secs(10)));
    for pid in [garde, enfant, petit] {
        tuer_si_vivant(pid);
    }
    assert_eq!(morts, [true; 3], "gardien, enfant, petit-enfant");
}

#[tokio::test]
async fn arreter_arrete_l_arbre_entier() {
    if dans_un_role() {
        return;
    }
    let mut enfant = processus::lancer(commande_role("role_enfant")).await.unwrap();
    let mut lignes = Lignes::new(enfant.sortie().unwrap());
    let mut petit = None;
    while let Some(ligne) = lignes.suivante().await.unwrap() {
        if let Some(pid) = ligne.strip_prefix("MOODIX petit-enfant ") {
            petit = Some(pid.trim().parse::<u32>().unwrap());
            break;
        }
    }
    let petit = petit.unwrap();
    let pid = enfant.pid();
    assert!(processus::vivant(pid) && processus::vivant(petit));
    let debut = Instant::now();
    enfant.arreter(Duration::from_millis(500)).await.unwrap();
    assert!(debut.elapsed() < Duration::from_secs(10));
    let morts = [pid, petit].map(|pid| attendre_mort(pid, Duration::from_secs(10)));
    tuer_si_vivant(petit);
    assert_eq!(morts, [true, true], "enfant, petit-enfant");
}

#[tokio::test]
async fn les_arguments_et_les_variables_passent_tels_quels() {
    if dans_un_role() {
        return;
    }
    let arguments = [
        "avec des espaces",
        "é ü ß 日本",
        "\"guillemets\"",
        "fin\\",
        "a\\\\\"b",
        "",
    ];
    // Retirée après avoir été donnée : la dernière demande gagne.
    let mut commande = commande_role("role_echo")
        .arguments(arguments)
        .variable("MOODIX_ESSAI_VARIABLE", "valeur é")
        .sans_variable("MOODIX_ESSAI_RETIREE");
    commande = commande
        .variable("MOODIX_ESSAI_RETIREE", "x")
        .sans_variable("MOODIX_ESSAI_RETIREE");
    let mut enfant = processus::lancer(commande).await.unwrap();
    let mut lignes = Lignes::new(enfant.sortie().unwrap());
    let mut vus = Vec::new();
    let mut variable = None;
    let mut absente = None;
    while let Some(ligne) = lignes.suivante().await.unwrap() {
        if let Some(reste) = ligne.strip_prefix("MOODIX argument [") {
            vus.push(reste.trim_end_matches(']').to_string());
        } else if let Some(reste) = ligne.strip_prefix("MOODIX variable [") {
            variable = Some(reste.trim_end_matches(']').to_string());
        } else if let Some(reste) = ligne.strip_prefix("MOODIX absente [") {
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
    if dans_un_role() {
        return;
    }
    let mut taches = Vec::new();
    for numero in 0..20 {
        taches.push(tokio::spawn(async move {
            if numero % 2 == 0 {
                let mut dort = processus::lancer(commande_role("role_dort")).await.unwrap();
                tokio::time::sleep(Duration::from_secs(4)).await;
                dort.tuer().await.unwrap();
                None
            } else {
                let mut court = processus::lancer(commande_role("role_echo")).await.unwrap();
                let mut lignes = Lignes::new(court.sortie().unwrap());
                let debut = Instant::now();
                while lignes.suivante().await.unwrap().is_some() {}
                court.attendre().await.unwrap();
                Some(debut.elapsed())
            }
        }));
    }
    for tache in taches {
        if let Some(duree) = tache.await.unwrap() {
            assert!(duree < Duration::from_secs(3), "sortie fermée après {duree:?}");
        }
    }
}

#[tokio::test]
async fn un_programme_introuvable_est_une_erreur() {
    if dans_un_role() {
        return;
    }
    assert!(
        processus::lancer(Commande::new("moodix-programme-qui-n-existe-pas"))
            .await
            .is_err()
    );
}

#[tokio::test]
async fn un_processus_fini_ne_vit_plus() {
    if dans_un_role() {
        return;
    }
    assert!(processus::vivant(std::process::id()));
    let mut court = processus::lancer(commande_role("role_echo").sans_sorties())
        .await
        .unwrap();
    let pid = court.pid();
    assert!(court.attendre().await.unwrap().success());
    assert!(!processus::vivant(pid));
    // L'enfant fini, `tuer` rend sa fin sans erreur.
    assert!(court.tuer().await.unwrap().success());
}

/// Le fil qui a demandé le lancement peut finir (ici un fil des tâches bloquantes, arrêté après 50 ms sans
/// travail) : l'enfant vit toujours. Sous Linux, c'est le piège de `PR_SET_PDEATHSIG`.
#[test]
fn un_enfant_survit_a_la_fin_du_fil_qui_l_a_demande() {
    if dans_un_role() {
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
