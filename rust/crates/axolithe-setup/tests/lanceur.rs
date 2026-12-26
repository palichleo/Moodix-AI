//! Le vrai lanceur dans une installation d'essai, avec de faux Axolithe (`examples/faux-axolithe.rs`) : une mise à jour coupée
//! à n'importe quel instant (le courant : tout ce qui tourne est tué) laisse, au double clic suivant, un Axolithe qui
//! s'ouvre, dans une version entière, avec une base qu'elle sait lire et toutes ses conversations.

#![cfg(windows)]
#![allow(
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "un essai : ce qui manque le fait échouer"
)]

use std::fs;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::time::Duration;

use axolithe_setup::disposition::{self, Actuelle, Disposition, Installation, Integration, ecrire_json, lire_json};
use axolithe_setup::mise_a_jour::{self, Plan, STATUT, Statut};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const CONVERSATIONS: &str = "mes conversations";
const CHANGEES: &str = "format suivant : mes conversations";

struct Chez {
    disposition: Disposition,
    donnees: PathBuf,
    _ici: tempfile::TempDir,
}

/// 0.7.0 installée et fermée, 0.7.1 préparée à côté d'elle, son plan écrit. `casse` : elle ne démarre pas.
fn preparee(casse: bool) -> Chez {
    let ici = tempfile::tempdir().unwrap();
    let racine = ici.path().join("Axolithe été");
    let donnees = racine.join("Conversations");
    let disposition = Disposition { racine: racine.clone() };
    let lanceur = Path::new(env!("CARGO_BIN_EXE_axolithe-lanceur"));
    let faux = lanceur.with_file_name("examples").join("faux-axolithe.exe");
    for version in ["0.7.0", "0.7.1"] {
        let place = disposition.version(version);
        fs::create_dir_all(place.join("outils")).unwrap();
        fs::copy(&faux, place.join(disposition::nom_programme())).expect("cargo test -p axolithe-setup le compile");
        fs::copy(lanceur, place.join(disposition::outil_lanceur())).unwrap();
        fs::write(place.join(disposition::outil_installeur()), version).unwrap();
    }
    if casse {
        fs::write(disposition.version("0.7.1").join("casse"), b"").unwrap();
    }
    fs::copy(lanceur, disposition.lanceur()).unwrap();
    fs::write(disposition.installeur(), "0.7.0").unwrap();
    fs::create_dir_all(&donnees).unwrap();
    fs::write(donnees.join("axolithe.sqlite"), CONVERSATIONS).unwrap();
    disposition
        .ecrire_installation(&Installation {
            format: 1,
            canal: "stable".into(),
            programme: racine.clone(),
            donnees: donnees.clone(),
            modeles: racine.join("Modeles"),
            configuration: Some(ici.path().join("Configuration")),
            donnees_creees: true,
            modeles_crees: true,
            integration: Integration::default(),
            ancienne: None,
        })
        .unwrap();
    disposition
        .basculer(&Actuelle {
            version: "0.7.0".into(),
            precedente: None,
        })
        .unwrap();
    let plan = Plan {
        racine,
        version: "0.7.1".into(),
        precedente: "0.7.0".into(),
        port: axolithe_essais::port_libre(),
        donnees: donnees.clone(),
        configuration: None,
        controle: true,
        delai: 20,
    };
    ecrire_json(&mise_a_jour::dossier(&donnees).join("plan.json"), &plan).unwrap();
    mise_a_jour::ecrire_statut(&donnees, "installing", "0.7.1", "", None);
    Chez {
        disposition,
        donnees,
        _ici: ici,
    }
}

impl Chez {
    fn appliquer(&self) -> Child {
        let plan = mise_a_jour::dossier(&self.donnees).join("plan.json");
        let mut commande = Command::new(self.disposition.lanceur());
        commande.arg("--appliquer-maj").arg(plan).spawn().unwrap()
    }

    fn plan(&self) -> Plan {
        lire_json(&mise_a_jour::dossier(&self.donnees).join("plan.json")).unwrap()
    }

    /// Le serveur que le lanceur a laissé tourner, tué comme par le courant (aucun : rien).
    fn tuer_le_serveur(&self) {
        let instance: Option<serde_json::Value> = lire_json(&self.donnees.join("axolithe.instance"));
        let pid = instance.and_then(|dite| u32::try_from(dite["pid"].as_u64()?).ok());
        if let Some(pid) = pid {
            // Un faux Axolithe de cette installation seulement : un numéro redonné à un autre programme n'est pas visé.
            axolithe_machine::processus::arreter_de_force(pid, &self.disposition.versions());
        }
    }

    /// Le double clic : ce que la fenêtre ouverte dit d'elle, `version · base`.
    fn double_clic(&self) -> String {
        let dit = self.disposition.racine.join("fenetre.txt");
        let _ = fs::remove_file(&dit);
        assert!(Command::new(self.disposition.lanceur()).status().unwrap().success());
        axolithe_essais::attendre_ici("la fenêtre ouverte", || match fs::read_to_string(&dit) {
            Ok(texte) if !texte.is_empty() => Ok(texte),
            autre => Err(format!("{autre:?} ; {:?}", self.statut())),
        })
    }

    fn statut(&self) -> Option<Statut> {
        lire_json(&self.donnees.join(STATUT))
    }

    fn base(&self) -> String {
        fs::read_to_string(self.donnees.join("axolithe.sqlite")).unwrap_or_default()
    }

    fn finie(&self) {
        assert_eq!(self.disposition.actuelle().unwrap().version, "0.7.1");
        assert_eq!(self.statut().unwrap().state, "done");
        assert_eq!(self.base(), CHANGEES);
        assert_eq!(fs::read(self.disposition.installeur()).unwrap(), b"0.7.1");
        assert!(self.disposition.version("0.7.0").is_dir(), "celle où revenir");
    }

    fn revenue(&self) {
        assert_eq!(self.disposition.actuelle().unwrap().version, "0.7.0");
        assert_eq!(self.statut().unwrap().state, "rolled-back");
        assert_eq!(self.base(), CONVERSATIONS);
        assert!(!self.disposition.version("0.7.1").exists());
    }
}

impl Drop for Chez {
    fn drop(&mut self) {
        self.tuer_le_serveur();
    }
}

#[test]
fn sans_coupure_elle_se_finit_ou_revient() {
    let bonne = preparee(false);
    assert!(bonne.appliquer().wait().unwrap().success());
    bonne.finie();
    let cassee = preparee(true);
    assert!(!cassee.appliquer().wait().unwrap().success());
    cassee.revenue();
}

/// Le courant coupé de plus en plus tard, jusqu'à ce que la mise à jour ait le temps de finir.
#[test]
fn coupee_a_n_importe_quel_instant_axolithe_s_ouvre_avec_ses_conversations() {
    for casse in [false, true] {
        for ms in (0..).step_by(200).take(10) {
            let chez = preparee(casse);
            let mut lanceur = chez.appliquer();
            std::thread::sleep(Duration::from_millis(ms));
            let finie = lanceur.try_wait().unwrap().is_some();
            let _ = lanceur.kill();
            let _ = lanceur.wait();
            chez.tuer_le_serveur();
            let etat = chez.statut().map(|s| s.state).unwrap_or_default();
            let ouverte = chez.double_clic();
            let juste = match ouverte.split_once(" · ") {
                Some(("0.7.0", base)) => base == CONVERSATIONS,
                Some(("0.7.1", base)) => !casse && base == CHANGEES,
                Some(_) | None => false,
            };
            assert!(juste, "coupée à {ms} ms ({etat}) : {ouverte}");
            if finie {
                break;
            }
        }
    }
}

/// Coupée à chaque pas qui se note, sans compter sur l'instant : finie si elle démarre, défaite sinon.
#[test]
fn coupee_apres_la_bascule_elle_se_finit_ou_revient_au_double_clic() {
    for (etat, casse) in [
        ("installing", false),
        ("restarting", false),
        ("restarting", true),
        ("rolling-back", false),
        ("error", false),
    ] {
        let chez = preparee(casse);
        mise_a_jour::sauvegarder_la_base(&chez.donnees, "0.7.1").unwrap();
        fs::write(chez.donnees.join("axolithe.sqlite"), CHANGEES).unwrap();
        fs::write(chez.donnees.join("axolithe.sqlite-wal"), b"journal suivant").unwrap();
        chez.disposition
            .basculer(&Actuelle {
                version: "0.7.1".into(),
                precedente: Some("0.7.0".into()),
            })
            .unwrap();
        mise_a_jour::ecrire_statut(&chez.donnees, etat, "0.7.1", "", None);
        // Le port d'alors est pris par un autre programme : ce n'est pas la faute de la nouvelle version.
        let plan: Plan = lire_json(&mise_a_jour::dossier(&chez.donnees).join("plan.json")).unwrap();
        let _autre = std::net::TcpListener::bind(("127.0.0.1", plan.port)).unwrap();
        let ouverte = chez.double_clic();
        if casse || ["rolling-back", "error"].contains(&etat) {
            chez.revenue();
            assert!(
                !chez.donnees.join("axolithe.sqlite-wal").exists(),
                "le journal de l'autre base"
            );
            assert_eq!(ouverte, format!("0.7.0 · {CONVERSATIONS}"));
        } else {
            chez.finie();
            assert_eq!(ouverte, format!("0.7.1 · {CHANGEES}"));
        }
    }
}

/// Posée par l'installeur : le premier double clic l'essaie ; elle ne démarre pas, celle d'avant s'ouvre avec sa base.
#[test]
fn celle_de_l_installeur_est_essayee_avant_d_etre_gardee() {
    for casse in [false, true] {
        let chez = preparee(casse);
        let plan = mise_a_jour::dossier(&chez.donnees).join("plan.json");
        let port = lire_json::<Plan>(&plan).unwrap().port;
        fs::remove_file(&plan).unwrap();
        fs::remove_file(chez.donnees.join(STATUT)).unwrap();
        mise_a_jour::sauvegarder_la_base(&chez.donnees, "0.7.1").unwrap();
        chez.disposition
            .basculer(&Actuelle {
                version: "0.7.1".into(),
                precedente: Some("0.7.0".into()),
            })
            .unwrap();
        mise_a_jour::a_confirmer(&chez.disposition, &chez.disposition.installation().unwrap()).unwrap();
        // Hors des ports d'Axolithe : il tourne peut-être ici.
        ecrire_json(
            &plan,
            &Plan {
                port,
                ..lire_json(&plan).unwrap()
            },
        )
        .unwrap();
        let ouverte = chez.double_clic();
        if casse {
            chez.revenue();
            assert_eq!(ouverte, format!("0.7.0 · {CONVERSATIONS}"));
        } else {
            chez.finie();
            assert_eq!(ouverte, format!("0.7.1 · {CHANGEES}"));
        }
    }
}

/// Finie depuis longtemps (son plan et sa copie sont encore là), ou qu'un autre lanceur applique en ce moment : un double
/// clic ne touche à rien.
#[test]
fn une_mise_a_jour_finie_ou_en_cours_n_est_jamais_defaite() {
    for etat in ["done", "restarting"] {
        let chez = preparee(true);
        mise_a_jour::sauvegarder_la_base(&chez.donnees, "0.7.1").unwrap();
        fs::write(chez.donnees.join("axolithe.sqlite"), CHANGEES).unwrap();
        chez.disposition
            .basculer(&Actuelle {
                version: "0.7.1".into(),
                precedente: Some("0.7.0".into()),
            })
            .unwrap();
        mise_a_jour::ecrire_statut(&chez.donnees, etat, "0.7.1", "", None);
        let tenu = axolithe_setup::verrou::ecrire_dans(&chez.disposition.racine, Duration::ZERO).unwrap();
        if etat == "done" {
            drop(tenu);
        }
        assert_eq!(chez.double_clic(), format!("0.7.1 · {CHANGEES}"));
        assert_eq!(chez.statut().unwrap().state, etat);
    }
}

/// Un Axolithe resté pris en s'arrêtant, lancé depuis `place` : les données tenues, `axolithe.instance` écrit, le port fermé.
fn pris(chez: &Chez, place: &Path) -> Child {
    let programme = place.join(disposition::nom_programme());
    if !programme.is_file() {
        fs::create_dir_all(place).unwrap();
        let faux = chez.disposition.version("0.7.1").join(disposition::nom_programme());
        fs::copy(faux, &programme).unwrap();
    }
    fs::write(place.join("bloque"), b"").unwrap();
    let mut commande = Command::new(programme);
    commande
        .args(["serve", "--port", &chez.plan().port.to_string(), "--data-dir"])
        .arg(&chez.donnees)
        .creation_flags(CREATE_NO_WINDOW);
    let lance = commande.spawn().unwrap();
    axolithe_essais::attendre_ici("l'Axolithe bloqué", || {
        let dite: Option<serde_json::Value> = lire_json(&chez.donnees.join("axolithe.instance"));
        match dite.and_then(|dite| dite["pid"].as_u64()) {
            Some(pid) if pid == u64::from(lance.id()) => Ok(()),
            autre => Err(format!("{autre:?}")),
        }
    });
    lance
}

/// Bloqué et de cette installation : arrêté, et la mise à jour se fait.
#[test]
fn un_axolithe_bloque_est_arrete_et_la_mise_a_jour_se_fait() {
    let chez = preparee(false);
    let mut ancien = pris(&chez, &chez.disposition.version("0.7.0"));
    let statut = mise_a_jour::appliquer_apres(&chez.plan(), Duration::from_secs(2));
    let arrete = ancien.try_wait().unwrap().is_some();
    let _ = ancien.kill();
    assert!(arrete, "{statut:?}");
    chez.finie();
}

/// Son programme n'est pas de cette installation : il n'est jamais arrêté. La mise à jour l'attend, et se fait dès qu'il
/// est parti.
#[test]
fn un_programme_d_ailleurs_n_est_jamais_arrete_il_est_attendu() {
    let chez = preparee(false);
    let mut ancien = pris(&chez, &chez._ici.path().join("ailleurs"));
    let plan = chez.plan();
    let attente = std::thread::spawn(move || mise_a_jour::appliquer_apres(&plan, Duration::from_secs(1)));
    std::thread::sleep(Duration::from_secs(4));
    let laisse = ancien.try_wait().unwrap().is_none() && !attente.is_finished();
    let _ = ancien.kill();
    let _ = ancien.wait();
    let statut = attente.join().unwrap();
    assert!(laisse, "{statut:?}");
    chez.finie();
}

/// L'ancien est parti et un autre Axolithe tient déjà les données : rien n'est lancé à côté de lui.
#[test]
fn un_axolithe_deja_rouvert_n_en_recoit_pas_un_second() {
    let chez = preparee(false);
    let mut fini = Command::new("cmd")
        .args(["/C", "exit"])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .unwrap();
    fini.wait().unwrap();
    let dit = format!(r#"{{"pid":{},"port":{}}}"#, fini.id(), chez.plan().port);
    fs::write(chez.donnees.join("axolithe.instance"), dit).unwrap();
    let autre = fs::File::create(chez.donnees.join("axolithe.verrou")).unwrap();
    autre.try_lock().unwrap();
    let statut = mise_a_jour::appliquer_apres(&chez.plan(), Duration::from_secs(1));
    assert_eq!(statut.state, "rolled-back", "{statut:?}");
    assert_eq!(statut.pid, None, "rien de lancé");
    assert_eq!(chez.disposition.actuelle().unwrap().version, "0.7.0");
    assert_eq!(chez.base(), CONVERSATIONS);
}

/// Le numéro laissé par un Axolithe planté a été redonné à un autre programme : passé le délai, seules les données comptent.
/// Ce programme n'est pas touché.
#[test]
fn un_numero_redonne_ne_bloque_pas_la_mise_a_jour() {
    let chez = preparee(false);
    let mut etranger = Command::new("ping")
        .args(["-n", "60", "127.0.0.1"])
        .stdout(std::process::Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .unwrap();
    let dit = format!(r#"{{"pid":{},"port":{}}}"#, etranger.id(), chez.plan().port);
    fs::write(chez.donnees.join("axolithe.instance"), dit).unwrap();
    let statut = mise_a_jour::appliquer_apres(&chez.plan(), Duration::from_secs(1));
    let laisse = etranger.try_wait().unwrap().is_none();
    let _ = etranger.kill();
    let _ = etranger.wait();
    assert_eq!(statut.state, "done", "{statut:?}");
    assert!(laisse, "un programme étranger arrêté");
    chez.finie();
}
