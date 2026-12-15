//! Installer Moodix : la fenêtre (`moodix_setup::fenetre`), ou le terminal (`--sans-fenetre`, et toujours quand
//! l'installeur est compilé sans fenêtre).

#![cfg_attr(all(windows, feature = "fenetre"), windows_subsystem = "windows")]

use std::process::ExitCode;
use std::sync::atomic::{AtomicBool, Ordering};

use clap::Parser;
use moodix_core::Probleme;
use moodix_setup::assistant::{self, Options};
use moodix_setup::disposition::Disposition;
use moodix_setup::installation::{self, EtatTravail, Suivi, Travail};
use moodix_setup::{entretien, machine, taille_en_mots};

fn main() -> ExitCode {
    let options = Options::parse();
    let temporaire = options
        .emplacements()
        .map(|e| e.temporaire)
        .unwrap_or_else(|_| std::env::temp_dir());
    // Désinstaller efface l'installeur posé dans l'installation : sous Windows, un programme qui tourne ne
    // s'efface pas, la copie de passage le fait. La fenêtre peut y mener depuis « Réparer ou désinstaller ».
    let fenetre = cfg!(feature = "fenetre") && !options.sans_fenetre;
    if (options.desinstaller || (fenetre && options.entretien))
        && assistant::relancer_depuis_une_copie(&options, &temporaire)
    {
        return ExitCode::SUCCESS;
    }
    #[cfg(feature = "fenetre")]
    if !options.sans_fenetre {
        return moodix_setup::fenetre::lancer(options);
    }
    terminal(options)
}

/// Le terminal : une ligne par changement d'un travail.
struct Terminal {
    arret: AtomicBool,
    dernier: std::sync::Mutex<Option<(Travail, Option<u64>, String)>>,
}

impl Suivi for Terminal {
    fn dire(&self, travail: Travail, etat: EtatTravail) {
        let nom = match travail {
            Travail::Programme => "Moodix",
            Travail::Reprise => "Reprise",
            Travail::MoteurChat => "Moteur du chat",
            Travail::Ffmpeg => "FFmpeg",
            Travail::Python => "Python",
        };
        match etat {
            EtatTravail::EnCours { fait, total, detail } => {
                // Une ligne tous les dix pour cent, ou à chaque étape sans total.
                let part = (fait * 100).checked_div(total);
                let mut dernier = self.dernier.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
                let cle = (travail, part.map(|p| p / 10), detail.clone());
                if dernier.as_ref() == Some(&cle) {
                    return;
                }
                *dernier = Some(cle);
                let texte = part.map(|p| format!(" {p} %")).unwrap_or_default();
                eprintln!("  {nom} · {detail}{texte}");
            }
            EtatTravail::Pret { detail } => eprintln!("✓ {nom} {detail}"),
            EtatTravail::PlusTard { detail } => eprintln!("· {nom} : plus tard. {detail}"),
            EtatTravail::Impossible { detail } => eprintln!("· {nom} : pas sur cet ordinateur. {detail}"),
            EtatTravail::Echec { detail } => eprintln!("✗ {nom} : {detail}"),
            EtatTravail::Attente => {}
        }
    }

    fn arrete(&self) -> bool {
        self.arret.load(Ordering::Relaxed)
    }
}

fn echec(probleme: &Probleme) -> ExitCode {
    eprintln!("✗ {}", probleme.texte());
    ExitCode::FAILURE
}

fn terminal(options: Options) -> ExitCode {
    let Ok(execution) = tokio::runtime::Builder::new_multi_thread().enable_all().build() else {
        return ExitCode::FAILURE;
    };
    execution.block_on(async move {
        let emplacements = match options.emplacements() {
            Ok(e) => e,
            Err(probleme) => return echec(&probleme),
        };
        let disposition = Disposition::depuis_dossier(&emplacements.programme);
        let suivi = Terminal {
            arret: AtomicBool::new(false),
            dernier: std::sync::Mutex::new(None),
        };
        if options.machine {
            let bilan = machine::reconnaitre().await;
            match serde_json::to_string_pretty(&bilan) {
                Ok(texte) => println!("{texte}"),
                Err(_) => return ExitCode::FAILURE,
            }
            return ExitCode::SUCCESS;
        }
        if options.annuler_interrompue {
            let restes = installation::annuler_interrompue(&emplacements.programme);
            for reste in &restes {
                eprintln!("reste : {reste}");
            }
            return if restes.is_empty() {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            };
        }
        if options.desinstaller {
            return match entretien::desinstaller(&disposition, options.avec_donnees, options.avec_modeles) {
                Ok(fait) => {
                    for retire in &fait.retires {
                        eprintln!("retiré : {}", retire.display());
                    }
                    for reste in &fait.restes {
                        eprintln!("reste : {reste}");
                    }
                    effacer_l_original(&options);
                    if fait.restes.is_empty() {
                        ExitCode::SUCCESS
                    } else {
                        ExitCode::FAILURE
                    }
                }
                Err(probleme) => echec(&probleme),
            };
        }
        if options.reparer {
            let version = disposition.actuelle().map(|a| a.version).unwrap_or_default();
            let locale = assistant::source_pour_reparer(&options, &version, &emplacements.temporaire).await;
            let fait = entretien::reparer(&disposition, locale.as_ref(), |_, _| {});
            assistant::oublier_le_telechargement(locale.as_ref(), &emplacements.temporaire);
            return match fait {
                Ok(fait) => {
                    eprintln!("✓ {} fichiers vérifiés, {} remis", fait.verifies, fait.remis.len());
                    for remis in &fait.remis {
                        eprintln!("  remis : {remis}");
                    }
                    ExitCode::SUCCESS
                }
                Err(probleme) => echec(&probleme),
            };
        }
        // Une installation interrompue reprend avec ses propres choix.
        let choix = match installation::interrompue(&emplacements.programme) {
            Some(journal) => {
                eprintln!("Reprise de l’installation interrompue.");
                journal.choix
            }
            None => {
                let bilan = machine::reconnaitre().await;
                eprintln!("{} · mémoire {}", bilan.systeme, taille_en_mots(bilan.memoire));
                for carte in &bilan.cartes {
                    eprintln!("{} {}", carte.nom, carte.detail);
                }
                if !bilan.fenetre.presente {
                    eprintln!(
                        "! {} manquant : {}",
                        bilan.fenetre.nom,
                        bilan.fenetre.commande.as_deref().unwrap_or_default()
                    );
                }
                options.choix(emplacements, bilan.creation.oui)
            }
        };
        let provenance = match assistant::provenance(&options).await {
            Ok(p) => p,
            Err(probleme) => return echec(&probleme),
        };
        match assistant::installer(&choix, &provenance, &suivi).await {
            Ok(faite) => {
                for ligne in faite.reprise.iter().flatten() {
                    eprintln!(
                        "{} {} : {}",
                        if ligne.ecart { "!" } else { "✓" },
                        ligne.nom,
                        ligne.detail
                    );
                }
                eprintln!(
                    "Moodix {} est installé dans {}.",
                    faite.version,
                    faite.programme.display()
                );
                if options.ouvrir {
                    let _ = std::process::Command::new(Disposition::depuis_dossier(&faite.programme).lanceur()).spawn();
                }
                ExitCode::SUCCESS
            }
            Err(probleme) => echec(&probleme),
        }
    })
}

/// L'installeur posé dans l'installation, une fois la copie de passage lancée : effacé avec le reste.
fn effacer_l_original(options: &Options) {
    if let Some(original) = &options.depuis_copie {
        moodix_setup::entretien::effacer_l_installeur(original);
    }
}
