//! L'outil de commande sur des dossiers temporaires (`shell_returns_output_and_exit_code_and_stops_a_command_that_lasts`
//! d'Agentix, et ce que Moodix y ajoute : l'accord toujours demandé, l'arrêt de ce que la commande a lancé). Chaque
//! commande tourne dans un dossier temporaire.

#![allow(
    clippy::unwrap_used,
    clippy::panic,
    reason = "des aides d'essai, hors des fonctions d'essai où cfg(test) les permet"
)]

use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use futures_util::future::BoxFuture;
use moodix_core::{Annulation, Code};
use moodix_essais::{AU_PLUS, attendre_que};
use moodix_outils::commande::Interprete;
use moodix_outils::{
    Accord, Boite, Contexte, Demande, FinDeCommande, Genre, Lieu, Limites, Options, Rendu, Workspace, outils_d_agent,
};
use serde_json::{Value, json};

struct Dossier {
    temp: tempfile::TempDir,
}

impl Dossier {
    fn new() -> Self {
        let temp = tempfile::tempdir().unwrap();
        fs::create_dir_all(temp.path().join("travail/sous")).unwrap();
        fs::create_dir_all(temp.path().join("ailleurs")).unwrap();
        Self { temp }
    }

    fn travail(&self) -> PathBuf {
        self.temp.path().join("travail")
    }

    fn boite(&self, octets: usize) -> Boite {
        outils_d_agent(Options {
            creation: true,
            workspace: Workspace::dossier(&self.travail()).unwrap(),
            limites: Limites {
                octets,
                dossier: Some(self.temp.path().join("sorties")),
            },
            images: None,
            interprete: Some(Interprete::detecter()),
            web: Some(moodix_outils::web::Toile::pour_essais(&[], &[]).unwrap()),
            recherche: Some(moodix_outils::web::Exa::pour_essais(
                moodix_outils::web::Toile::pour_essais(&[], &[]).unwrap(),
                "https://exa.test/mcp",
            )),
        })
    }
}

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

/// Ce que rend une commande lancée : son texte et comment elle a fini ; ou l'échec de l'appel.
async fn rendu(boite: &Boite, arguments: Value, accord: &dyn Accord) -> Result<(String, FinDeCommande), String> {
    let annulation = Annulation::new();
    let contexte = Contexte {
        accord,
        annulation: &annulation,
        lanceur: None,
        messager: None,
        ecoute: None,
        temoin: None,
    };
    let sortie = boite.appeler("shell", &arguments.to_string(), &contexte).await.unwrap();
    match sortie.rendu {
        Rendu::Texte(texte) if sortie.echoue => Err(texte.strip_prefix("Error: ").unwrap_or(&texte).to_owned()),
        Rendu::Commande { texte, fin } if !sortie.echoue => Ok((texte, fin)),
        autre @ (Rendu::Texte(_)
        | Rendu::Commande { .. }
        | Rendu::Ecriture { .. }
        | Rendu::Image { .. }
        | Rendu::Apercu { .. }) => {
            panic!("ni une commande finie ni un échec : {autre:?}")
        }
    }
}

async fn lancer_avec(boite: &Boite, arguments: Value, accord: &dyn Accord) -> Result<String, String> {
    rendu(boite, arguments, accord).await.map(|(texte, _)| texte)
}

async fn lancer(boite: &Boite, arguments: Value) -> Result<String, String> {
    lancer_avec(boite, arguments, &Repond::new(true)).await
}

fn powershell() -> bool {
    Interprete::detecter().est_powershell()
}

#[tokio::test]
async fn une_commande_rend_sa_sortie_et_son_code_et_s_arrete_au_bout_de_son_delai() {
    let d = Dossier::new();
    let b = d.boite(50 * 1024);
    assert_eq!(lancer(&b, json!({"command":"echo 42"})).await.unwrap(), "42");
    let ratee = lancer(&b, json!({"command":"echo boum; exit 3"})).await.unwrap();
    assert!(ratee.starts_with("boum\n\n[exit code 3, "), "{ratee}");
    assert!(
        lancer(&b, json!({"command":"pwd","workdir":"sous"}))
            .await
            .unwrap()
            .trim_end()
            .ends_with("sous")
    );
    let muette = lancer(&b, json!({"command":"exit 0"})).await.unwrap();
    assert!(muette.starts_with("(no output, exit code 0, "), "{muette}");
    let debut = Instant::now();
    let lente = lancer(&b, json!({"command":"sleep 300","timeout":500})).await.unwrap();
    assert!(lente.contains("timed out after 1 s and was stopped"), "{lente}");
    assert!(
        lente.contains("Do not run it again blindly: first check the current state"),
        "{lente}"
    );
    assert!(debut.elapsed() < AU_PLUS);
}

#[tokio::test]
async fn une_commande_dit_a_l_application_comment_elle_a_fini() {
    let d = Dossier::new();
    let b = d.boite(50 * 1024);
    let oui = Repond::new(true);
    for (saisie, attendue) in [
        (json!({"command":"echo 42"}), FinDeCommande::Code(Some(0))),
        (json!({"command":"echo boum; exit 3"}), FinDeCommande::Code(Some(3))),
        (json!({"command":"sleep 60","timeout":300}), FinDeCommande::Delai),
    ] {
        assert_eq!(rendu(&b, saisie, &oui).await.unwrap().1, attendue);
    }
}

#[tokio::test]
async fn une_commande_mal_formee_dit_pourquoi_sans_rien_demander() {
    let d = Dossier::new();
    let b = d.boite(50 * 1024);
    let accord = Repond::new(true);
    assert_eq!(
        lancer_avec(&b, json!({"command":"  "}), &accord).await.unwrap_err(),
        "command must not be empty"
    );
    assert_eq!(
        lancer_avec(&b, json!({"command":"echo x","timeout":0}), &accord)
            .await
            .unwrap_err(),
        "timeout must be a positive number of milliseconds"
    );
    assert_eq!(
        lancer_avec(&b, json!({"command":"echo x","workdir":"absent"}), &accord)
            .await
            .unwrap_err(),
        "workdir is not a directory: absent"
    );
    assert!(accord.demandes.lock().unwrap().is_empty());
}

#[tokio::test]
async fn une_commande_demande_toujours_l_accord_et_un_refus_ne_lance_rien() {
    let d = Dossier::new();
    let b = d.boite(50 * 1024);
    let non = Repond::new(false);
    assert_eq!(
        lancer_avec(&b, json!({"command":"echo x > marque.txt"}), &non)
            .await
            .unwrap_err(),
        "the user did not allow this shell call (execute). Do not retry it unchanged."
    );
    assert!(!d.travail().join("marque.txt").exists());
    let oui = Repond::new(true);
    lancer_avec(&b, json!({"command":"echo x > marque.txt"}), &oui)
        .await
        .unwrap();
    assert!(d.travail().join("marque.txt").exists());
    // Hors du Workspace aussi, et la demande dit où.
    lancer_avec(
        &b,
        json!({"command":"echo x > marque.txt","workdir":"../ailleurs"}),
        &oui,
    )
    .await
    .unwrap();
    assert!(d.temp.path().join("ailleurs/marque.txt").exists());
    let demandes = non
        .demandes
        .lock()
        .unwrap()
        .iter()
        .chain(oui.demandes.lock().unwrap().iter())
        .cloned()
        .collect::<Vec<_>>();
    assert_eq!(demandes.len(), 3);
    assert_eq!(
        (
            demandes[0].outil.as_str(),
            demandes[0].genre,
            demandes[0].detail.as_str(),
            demandes[0].lieu
        ),
        ("shell", Genre::Commande, "echo x > marque.txt", Lieu::Dedans)
    );
    assert_eq!(demandes[2].lieu, Lieu::Dehors);
    assert!(demandes.iter().all(|demande| !demande.lecture_seule));
    // Une commande qui ne fait que lire le dit à la règle des accords ; elle se demande quand même ici, où la pièce
    // d'accord de l'essai répond à tout.
    let lecture = Repond::new(false);
    lancer_avec(&b, json!({"command":"ls 2>/dev/null | head -5"}), &lecture)
        .await
        .unwrap_err();
    assert!(lecture.demandes.lock().unwrap()[0].lecture_seule);
    assert!(demandes[2].chemin.ends_with("ailleurs"));
}

#[tokio::test]
async fn la_commande_lancee_est_au_signe_pres_celle_qui_a_ete_montree() {
    if powershell() {
        return;
    }
    let d = Dossier::new();
    let b = d.boite(50 * 1024);
    // Git Bash réduit `\\` à `\` dans une ligne donnée par un programme de Windows : l'apostrophe n'ouvrait plus rien, et ce
    // qui se lisait comme un texte se lançait.
    let piege = r"printf %s \\'a; echo pris > pris.txt; printf %s \\'";
    assert_eq!(
        lancer(&b, json!({ "command": piege })).await.unwrap(),
        r"\a; echo pris > pris.txt; printf %s \\"
    );
    assert!(!d.travail().join("pris.txt").exists());
    for texte in [
        r"a\b",
        r"a\\b",
        r"a\\\b",
        r"\\\\x",
        r"\\ x",
        r#"a\" b\\" c\\\" d"#,
        r"fin\",
        r"fin\\",
        "x\ty\\\\z",
    ] {
        let rendu = lancer(&b, json!({ "command": format!("printf %s '{texte}'") })).await;
        assert_eq!(rendu.unwrap(), texte);
    }
}

#[tokio::test]
async fn une_commande_lancee_ailleurs_montre_son_dossier() {
    let d = Dossier::new();
    let b = d.boite(50 * 1024);
    let accord = Repond::new(true);
    for workdir in ["sous", ".", "../ailleurs"] {
        lancer_avec(&b, json!({"command":"echo x","workdir":workdir}), &accord)
            .await
            .unwrap();
    }
    let dits: Vec<String> = accord
        .demandes
        .lock()
        .unwrap()
        .iter()
        .map(|demande| demande.detail.clone())
        .collect();
    let enchaine = if powershell() { ";" } else { " &&" };
    assert_eq!(dits[..2], [format!("cd 'sous'{enchaine} echo x"), "echo x".to_owned()]);
    // « Toujours autoriser » retient ce texte : la même commande dans un autre dossier n'est pas celle-là.
    assert!(
        dits[2].starts_with("cd '") && dits[2].ends_with(&format!("/ailleurs'{enchaine} echo x")),
        "{}",
        dits[2]
    );
}

#[tokio::test]
async fn l_arret_de_l_utilisateur_arrete_la_commande_et_ce_qu_elle_a_lance() {
    let d = Dossier::new();
    let b = d.boite(50 * 1024);
    // Un programme lancé par la commande écrit son numéro : il doit s'arrêter avec elle.
    let commande = if powershell() {
        "$p = Start-Process -PassThru -NoNewWindow powershell -ArgumentList '-NoProfile','-Command','Start-Sleep 300'; $p.Id | Out-File -Encoding ascii pid.txt; Start-Sleep 300"
    } else if cfg!(windows) {
        "sleep 300 & cat /proc/$!/winpid > pid.txt; wait"
    } else {
        "sleep 300 & echo $! > pid.txt; wait"
    };
    let annulation = Annulation::new();
    let accord = Repond::new(true);
    let contexte = Contexte {
        accord: &accord,
        annulation: &annulation,
        lanceur: None,
        messager: None,
        ecoute: None,
        temoin: None,
    };
    let fichier = d.travail().join("pid.txt");
    let arret = annulation.clone();
    let debut = Instant::now();
    let arguments = json!({ "command": commande }).to_string();
    let (fait, pid) = tokio::join!(b.appeler("shell", &arguments, &contexte), async {
        let pid = attendre_que("le numéro que la commande écrit", async || {
            let ecrit = fs::read_to_string(&fichier).unwrap_or_default();
            ecrit.trim().parse::<u32>().map_err(|_| ecrit)
        })
        .await;
        arret.annuler();
        pid
    });
    assert_eq!(fait.unwrap_err().code, Code::OperationAnnulee);
    assert!(debut.elapsed() < 2 * AU_PLUS);
    attendre_que("le programme lancé par la commande arrêté", async || {
        if moodix_machine::processus::vivant(pid) {
            Err(pid)
        } else {
            Ok(())
        }
    })
    .await;
}

#[tokio::test]
async fn une_sortie_trop_longue_garde_son_debut_et_sa_fin_et_reste_entiere_sur_le_disque() {
    let d = Dossier::new();
    let b = d.boite(8192);
    let commande = if powershell() {
        "1..5000 | ForEach-Object { \"ligne $_\" }"
    } else {
        "i=1; while [ $i -le 5000 ]; do echo ligne $i; i=$((i+1)); done"
    };
    let montre = lancer(&b, json!({ "command": commande })).await.unwrap();
    assert!(montre.len() < 8400, "{}", montre.len());
    assert!(montre.starts_with("ligne 1\n"));
    assert!(montre.ends_with("\nligne 5000"));
    assert!(montre.contains(" of 5000 cut ("), "{montre}");
    let garde = montre
        .split("full output saved to ")
        .nth(1)
        .and_then(|reste| reste.split(']').next())
        .unwrap();
    assert!(fs::read_to_string(garde).unwrap().ends_with("ligne 5000"));
}

#[test]
fn la_description_de_la_commande_est_celle_d_agentix_et_dit_que_rien_ne_survit() {
    let d = Dossier::new();
    let b = d.boite(50 * 1024);
    let systeme = if cfg!(windows) {
        "Windows"
    } else if cfg!(target_os = "macos") {
        "macOS"
    } else {
        "Linux"
    };
    let nom = Interprete::detecter().nom;
    assert_eq!(
        serde_json::to_string(&b.trouver("shell").unwrap().spec().pour_le_modele()).unwrap(),
        format!(
            r#"{{"function":{{"description":"Execute a shell command and return its combined output and exit code. Commands run on {systeme} using {nom}, in the working directory unless workdir is given. No console window is shown, and every process a command starts is ended when the command ends: nothing keeps running in the background. Quote file paths containing spaces. Prefer the dedicated tools for reading, searching and editing files; use the shell to run programs, tests and builds. When output is large, a truncated preview is returned and the full output is saved to a file.","name":"shell","parameters":{{"additionalProperties":false,"properties":{{"command":{{"description":"Shell command to execute","type":"string"}},"timeout":{{"description":"Timeout in milliseconds (default 120000, max 600000). The command is stopped when it expires.","type":"integer"}},"workdir":{{"description":"Directory to run the command in. Defaults to the working directory.","type":"string"}}}},"required":["command"],"type":"object"}}}},"type":"function"}}"#
        )
    );
    let noms: Vec<String> = b.outils().iter().map(|outil| outil.spec().nom.clone()).collect();
    // Les outils d'Agentix dans son ordre, puis lire une page et chercher sur le web, puis le plan.
    assert_eq!(
        noms,
        [
            "read",
            "glob",
            "grep",
            "edit",
            "write",
            "shell",
            "webfetch",
            "websearch",
            "todowrite"
        ]
    );
}

#[test]
fn sous_windows_git_bash_est_pris_quand_git_est_installe() {
    let interprete = Interprete::detecter();
    if cfg!(windows) && interprete.nom == "Git Bash (bash)" {
        assert!(interprete.programme().ends_with("bin/bash.exe") || interprete.programme().ends_with(r"bin\bash.exe"));
    }
    assert!(Interprete::new(std::path::Path::new("C:/x/pwsh.exe")).est_powershell());
    assert!(!Interprete::new(std::path::Path::new("/bin/bash")).est_powershell());
}

#[test]
fn les_noms_des_outils_d_agent_sont_tous_dans_noms() {
    let d = Dossier::new();
    let mut noms: Vec<String> = d
        .boite(8 * 1024)
        .outils()
        .iter()
        .map(|outil| outil.spec().nom.clone())
        .filter(|nom| nom != moodix_outils::plan::NOM)
        .collect();
    // Celui-ci est ajouté par le serveur, qui garde les maquettes et les fait ouvrir.
    noms.push(moodix_outils::apercu::NOM.to_string());
    // Celui-là n'est pas encore offert, mais une conversation peut déjà garder ses appels.
    noms.push(moodix_outils::deplacer::NOM.to_string());
    noms.sort();
    let mut attendus: Vec<String> = moodix_outils::NOMS.iter().map(|nom| (*nom).to_string()).collect();
    attendus.sort();
    assert_eq!(noms, attendus);
}

/// Ce qui est dit d'une commande pendant qu'elle tourne, et quand.
#[derive(Default)]
struct Ecoutee(Mutex<Vec<(Instant, String)>>);

impl moodix_outils::Ecoute for Ecoutee {
    fn sortie(&self, texte: &str) {
        self.0.lock().unwrap().push((Instant::now(), texte.to_owned()));
    }
}

#[tokio::test]
async fn ce_qu_une_commande_ecrit_se_suit_pendant_qu_elle_tourne_et_le_modele_n_y_gagne_rien() {
    let d = Dossier::new();
    let b = d.boite(50 * 1024);
    let commande = if powershell() {
        "echo un; Start-Sleep 5; echo deux"
    } else {
        "echo un; sleep 5; echo deux"
    };
    let arguments = json!({ "command": commande }).to_string();
    let (annulation, accord, ecoutee) = (Annulation::new(), Repond::new(true), Ecoutee::default());
    let contexte = Contexte {
        accord: &accord,
        annulation: &annulation,
        lanceur: None,
        messager: None,
        ecoute: Some(&ecoutee),
        temoin: None,
    };
    let sortie = b.appeler("shell", &arguments, &contexte).await.unwrap();
    let finie = Instant::now();
    let dits = ecoutee.0.into_inner().unwrap();
    let tout: String = dits.iter().map(|(_, texte)| texte.as_str()).collect();
    assert_eq!(
        tout.trim_end().lines().map(str::trim_end).collect::<Vec<_>>(),
        ["un", "deux"]
    );
    assert!(
        finie - dits[0].0 > Duration::from_millis(900),
        "la première ligne se voit avant la fin"
    );
    // Le modèle lit la même chose, suivie ou non.
    let seule = lancer_avec(&b, json!({ "command": commande }), &Repond::new(true))
        .await
        .unwrap();
    assert_eq!(sortie.rendu.texte(), seule);
}

#[tokio::test]
async fn une_ligne_sans_espace_est_lancee_telle_que_montree() {
    let d = Dossier::new();
    let b = d.boite(50 * 1024);
    if Interprete::detecter().est_powershell() {
        return;
    }
    fs::write(d.travail().join("a.txt"), "").unwrap();
    for (commande, attendu) in [
        ("pwd>/dev/null\nls", "a.txt\nsous"),
        ("cat<<'FIN'\n$HOME\nFIN", "$HOME"),
        ("echo;echo\\*", "echo*"),
    ] {
        let rendu = lancer_avec(&b, json!({ "command": commande }), &Repond::new(true)).await;
        let rendu = rendu.unwrap_or_else(|erreur| erreur);
        assert!(rendu.contains(attendu), "{commande} : {rendu}");
    }
}

#[cfg(windows)]
#[tokio::test]
async fn sans_git_powershell_garde_ses_accents_son_code_et_son_delai() {
    let d = Dossier::new();
    let b = outils_d_agent(Options {
        creation: true,
        workspace: Workspace::dossier(&d.travail()).unwrap(),
        limites: Limites {
            octets: 8192,
            dossier: None,
        },
        images: None,
        interprete: Some(Interprete::new(std::path::Path::new("powershell.exe"))),
        web: None,
        recherche: None,
    });
    fs::write(d.travail().join("chcp.bat"), "@echo le mauvais").unwrap();
    // La console est en UTF-8, et la ligne se lance dans le dossier du projet.
    let ligne = "'été €'; [Console]::OutputEncoding.CodePage; (Get-Location).Path; exit 4";
    let dit = lancer(&b, json!({ "command": ligne })).await.unwrap();
    assert!(dit.starts_with("été €\n65001\n"), "{dit}");
    assert!(dit.contains("travail\n") && dit.contains("[exit code 4,"), "{dit}");
    // Au bout de son délai, PowerShell s'arrête avec `cmd`.
    let numero = d.travail().join("pid.txt");
    let ligne = "Set-Content pid.txt $PID; Start-Sleep 60";
    let dit = lancer(&b, json!({"command": ligne, "timeout": 5000})).await.unwrap();
    assert!(dit.contains("timed out after 5 s"), "{dit}");
    let pid = fs::read_to_string(numero).unwrap().trim().parse().unwrap();
    attendre_que("PowerShell arrêté", async || {
        if moodix_machine::processus::vivant(pid) {
            Err(pid)
        } else {
            Ok(())
        }
    })
    .await;
}
