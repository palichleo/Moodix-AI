//! Le vrai lanceur dans une installation d'essai, avec de faux Moodix (`examples/faux-moodix.rs`) : une mise à jour coupée
//! à n'importe quel instant (le courant : tout ce qui tourne est tué) laisse, au double clic suivant, un Moodix qui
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

use moodix_setup::disposition::{self, Actuelle, Disposition, Installation, Integration, ecrire_json, lire_json};
use moodix_setup::mise_a_jour::{self, Plan, STATUT, Statut};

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
    let racine = ici.path().join("Moodix été");
    let donnees = racine.join("Conversations");
    let disposition = Disposition { racine: racine.clone() };
    let lanceur = Path::new(env!("CARGO_BIN_EXE_moodix-lanceur"));
    let faux = lanceur.with_file_name("examples").join("faux-moodix.exe");
    for version in ["0.7.0", "0.7.1"] {
        let place = disposition.version(version);
        fs::create_dir_all(place.join("outils")).unwrap();
        fs::copy(&faux, place.join(disposition::nom_programme())).expect("cargo test -p moodix-setup le compile");
        fs::copy(lanceur, place.join(disposition::outil_lanceur())).unwrap();
        fs::write(place.join(disposition::outil_installeur()), version).unwrap();
    }
    if casse {
        fs::write(disposition.version("0.7.1").join("casse"), b"").unwrap();
    }
    fs::copy(lanceur, disposition.lanceur()).unwrap();
    fs::write(disposition.installeur(), "0.7.0").unwrap();
    fs::create_dir_all(&donnees).unwrap();
    fs::write(donnees.join("moodix.sqlite"), CONVERSATIONS).unwrap();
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
        port: moodix_essais::port_libre(),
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

    /// Le serveur que le lanceur a laissé tourner, tué comme par le courant (aucun : rien).
    fn tuer_le_serveur(&self) {
        let instance: Option<serde_json::Value> = lire_json(&self.donnees.join("moodix.instance"));
        if let Some(pid) = instance.and_then(|dite| dite["pid"].as_u64()) {
            let _ = Command::new("taskkill")
                .args(["/F", "/PID", &pid.to_string()])
                .creation_flags(CREATE_NO_WINDOW)
                .output();
        }
    }

    /// Le double clic : ce que la fenêtre ouverte dit d'elle, `version · base`.
    fn double_clic(&self) -> String {
        let dit = self.disposition.racine.join("fenetre.txt");
        let _ = fs::remove_file(&dit);
        assert!(Command::new(self.disposition.lanceur()).status().unwrap().success());
        moodix_essais::attendre_ici("la fenêtre ouverte", || match fs::read_to_string(&dit) {
            Ok(texte) if !texte.is_empty() => Ok(texte),
            autre => Err(format!("{autre:?} ; {:?}", self.statut())),
        })
    }

    fn statut(&self) -> Option<Statut> {
        lire_json(&self.donnees.join(STATUT))
    }

    fn base(&self) -> String {
        fs::read_to_string(self.donnees.join("moodix.sqlite")).unwrap_or_default()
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
fn coupee_a_n_importe_quel_instant_moodix_s_ouvre_avec_ses_conversations() {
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
        fs::write(chez.donnees.join("moodix.sqlite"), CHANGEES).unwrap();
        fs::write(chez.donnees.join("moodix.sqlite-wal"), b"journal suivant").unwrap();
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
                !chez.donnees.join("moodix.sqlite-wal").exists(),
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
        // Hors des ports de Moodix : il tourne peut-être ici.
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
        fs::write(chez.donnees.join("moodix.sqlite"), CHANGEES).unwrap();
        chez.disposition
            .basculer(&Actuelle {
                version: "0.7.1".into(),
                precedente: Some("0.7.0".into()),
            })
            .unwrap();
        mise_a_jour::ecrire_statut(&chez.donnees, etat, "0.7.1", "", None);
        let tenu = moodix_setup::verrou::ecrire_dans(&chez.disposition.racine, Duration::ZERO).unwrap();
        if etat == "done" {
            drop(tenu);
        }
        assert_eq!(chez.double_clic(), format!("0.7.1 · {CHANGEES}"));
        assert_eq!(chez.statut().unwrap().state, etat);
    }
}
