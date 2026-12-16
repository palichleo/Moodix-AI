//! Installer Moodix : la fenêtre (`moodix_setup::fenetre`), ou le terminal (`--sans-fenetre`, et toujours quand
//! l'installeur est compilé sans fenêtre).

#![cfg_attr(all(windows, feature = "fenetre"), windows_subsystem = "windows")]

use std::process::ExitCode;

use clap::Parser;
use moodix_core::Probleme;
use moodix_setup::assistant::{self, Options};
use moodix_setup::disposition::Disposition;
use moodix_setup::installation;
use moodix_setup::parcours::{Etat, ModeleVoulu, Parcours};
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
            if let Some((paquet, _)) = assistant::plus_recent(&options, &version) {
                return match entretien::mettre_a_jour(&disposition, paquet).await {
                    Ok(neuve) => {
                        eprintln!("✓ mis à jour : {version} → {neuve}");
                        ExitCode::SUCCESS
                    }
                    Err(probleme) => echec(&probleme),
                };
            }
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
        let bilan = machine::reconnaitre().await;
        let mut choix = match installation::interrompue(&emplacements.programme) {
            Some(journal) => {
                eprintln!("Reprise de l’installation interrompue.");
                journal.choix
            }
            None => {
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
        choix.dictee = !options.sans_dictee && !options.sans_moteurs;
        let provenance = match assistant::provenance(&options).await {
            Ok(p) => p,
            Err(probleme) => return echec(&probleme),
        };
        let parcours = Parcours::new(choix, provenance, Box::new(|| {}));
        parcours.lancer();
        let modele = match (&options.modele_local, &options.modele_conseille, &options.en_ligne) {
            (Some(modele), _, _) => ModeleVoulu::Fichier {
                modele: assistant::absolu(modele),
                projecteur: options.projecteur.as_deref().map(assistant::absolu),
            },
            (None, Some(id), _) => ModeleVoulu::Conseille { id: id.clone() },
            (None, None, Some(_)) => ModeleVoulu::EnLigne,
            (None, None, None) => ModeleVoulu::PlusTard,
        };
        let conseil = options.modele_conseille.as_ref().and_then(|id| {
            let carte = bilan
                .cartes
                .iter()
                .filter_map(|c| c.detail.split(" · ").next()?.strip_suffix(" Go")?.parse::<f64>().ok())
                .map(|go| go * f64::from(1u32 << 30))
                .reduce(f64::max);
            let machine = moodix_models::conseil::Machine {
                carte,
                ram: bilan.memoire as f64,
            };
            moodix_models::conseil::table().into_iter().find_map(|m| {
                let version = (m["id"].as_str() == Some(id.as_str()))
                    .then(|| moodix_models::conseil::choisir_version(&m, machine).cloned())
                    .flatten()?;
                Some((m, version))
            })
        });
        if options.modele_conseille.is_some() && conseil.is_none() {
            eprintln!("✗ Ce modèle du catalogue n’a pas de version pour cet ordinateur.");
        }
        if let Some(service) = &options.en_ligne
            && let Err(probleme) = en_ligne(&parcours, &options, service).await
        {
            eprintln!("✗ {}", probleme.texte());
        }
        parcours.choisir_modele(modele, conseil);
        let mut lues = 0;
        loop {
            tokio::time::sleep(std::time::Duration::from_millis(300)).await;
            let vue = parcours.vue();
            for ligne in vue.journal.iter().skip(lues) {
                eprintln!("  {ligne}");
            }
            lues = vue.journal.len();
            if vue.fini {
                let echecs: Vec<String> = vue
                    .elements
                    .iter()
                    .filter_map(|l| match &l.etat {
                        Etat::Echec { raison } => Some(format!("{:?} : {raison}", l.element)),
                        Etat::Attente | Etat::EnCours { .. } | Etat::Pret => None,
                    })
                    .collect();
                for echec in &echecs {
                    eprintln!("✗ {echec}");
                }
                if !vue.programme {
                    return ExitCode::FAILURE;
                }
                eprintln!(
                    "Moodix est installé dans {}.",
                    parcours.choix.emplacements.programme.display()
                );
                if options.ouvrir {
                    let lanceur = Disposition::depuis_dossier(&parcours.choix.emplacements.programme).lanceur();
                    let _ = std::process::Command::new(lanceur).spawn();
                }
                return if echecs.is_empty() {
                    ExitCode::SUCCESS
                } else {
                    ExitCode::FAILURE
                };
            }
        }
    })
}

/// Le modèle en ligne donné par les options : Claude et un autre service par leur clé (lue dans la variable nommée),
/// ChatGPT et OpenRouter par la page de connexion, dont l'adresse est écrite ici.
async fn en_ligne(parcours: &Parcours, options: &Options, service: &str) -> Result<(), Probleme> {
    let moodix = parcours.moodix().await?;
    let distants = moodix.distants().await;
    let cle = options
        .cle_dans
        .as_ref()
        .and_then(|variable| std::env::var(variable).ok())
        .unwrap_or_default();
    match service {
        "claude" => {
            distants.associer("claude", Some(&cle)).await?;
        }
        "chatgpt" | "openrouter" => {
            let page = if service == "chatgpt" {
                distants.modele.chatgpt.se_connecter().await?
            } else {
                distants.openrouter.commencer().await?
            };
            eprintln!("Connexion : {}", page["url"].as_str().unwrap_or_default());
            loop {
                tokio::time::sleep(std::time::Duration::from_millis(800)).await;
                let attend = if service == "chatgpt" {
                    distants.modele.chatgpt.statut().await?["pending"] == true
                } else {
                    distants.openrouter.statut()["pending"] == true
                };
                if !attend {
                    break;
                }
            }
            distants.associer(service, None).await?;
        }
        _ => {
            let preset = options.service.clone().unwrap_or_else(|| "custom".into());
            let adresse = options.adresse.clone().unwrap_or_else(|| {
                moodix_distants::connexions::preset_de(&preset)
                    .map(|p| p.adresse.to_string())
                    .unwrap_or_default()
            });
            let nom = moodix_distants::connexions::preset_de(&preset)
                .filter(|p| p.id != "custom")
                .map_or_else(|| moodix_distants::connexions::hote_de(&adresse), |p| p.nom.to_string());
            let mut saisie = serde_json::json!({
                "preset": preset, "name": nom, "baseUrl": adresse,
                "model": options.nom_modele.clone().unwrap_or_default(), "vision": options.voit_images,
            });
            if !cle.is_empty() {
                saisie["key"] = serde_json::json!(cle);
            }
            let gardee = distants.connexions.garder(&saisie).await?;
            let id = moodix_distants::connexions::id_donne(gardee.get("id"))?;
            distants.modele.changee(id).await?;
            distants.modele.utiliser(Some(id)).await?;
        }
    }
    eprintln!("✓ Modèle en ligne : {service}");
    Ok(())
}

/// L'installeur posé dans l'installation, une fois la copie de passage lancée : effacé avec le reste.
fn effacer_l_original(options: &Options) {
    if let Some(original) = &options.depuis_copie {
        moodix_setup::entretien::effacer_l_installeur(original);
    }
}
