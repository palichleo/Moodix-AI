//! Les programmes d'un démarrage suivis jusqu'au dernier : relancés, arrêtés quand on le demande, ou dits tombés avec
//! ce qui s'est passé.

use std::path::Path;
use std::process::ExitStatus;
use std::sync::Arc;
use std::time::Duration;

use axolithe_core::{Code, Probleme};
use axolithe_machine::processus::Enfant;
use axolithe_models::profils;
use axolithe_models::reglages::Mtp;

use super::lecture::Facon;
use super::{Contexte, Lance, Moteur, Raison, arret, joindre, places};
use crate::etat::EtatModele;

/// Un arrêt demandé : le programme a ce temps pour finir de lui-même (Linux et Mac), puis il est tué.
const ARRET_DOUX: Duration = Duration::from_secs(3);
/// Les relances quand la mémoire manque (avec plus de modèle sur le processeur), et quand le port est pris.
const RELANCES_MEMOIRE: u32 = 2;
const RELANCES_PORT: u32 = 2;
/// Les ouvertures arrêtées avant leur fin parce que la place est partie (veille.rs) ; la suivante va au bout.
const ARRETS_AVANT_LA_FIN: u32 = 2;
const DIT_MEMOIRE: &str = "Mémoire insuffisante : nouvel essai avec une plus grande part du modèle sur le processeur.";
const DIT_SEIZE: &str = "Ce moteur n’ouvre pas ce modèle avec un contexte en 8 bits : il s’ouvre en 16 bits.";
const DIT_CARTE: &str = "Erreur de la carte graphique : un seul nouvel essai, avec une plus grande marge.";
const DIT_PLACE: &str = "Un autre programme a pris la place pendant l’ouverture : nouvel essai avec celle qui reste, \
                         sans attendre l’échec.";
const DIT_PORT: &str = "Port déjà pris : nouvel essai sur un autre port.";

impl Moteur {
    /// Suit les programmes d'un démarrage jusqu'au dernier : relancé quand la mémoire manque, que le port est pris, ou
    /// que le moteur refuse un modèle dont des valeurs peuvent être remplacées.
    pub(super) async fn suivre(self: Arc<Self>, mut contexte: Contexte, premier: Option<Lance>) {
        let compte = contexte.compte.is_some();
        // Peut descendre d'un cran : ce qu'Axolithe compte, et un modèle de chat laissé à « toutes les couches ».
        let baissable = compte || contexte.dense.is_some();
        let a_la_main = contexte.a_la_main();
        let (mut essai, mut ports, mut arretes) = (0, 0, 0);
        let mut carte_reessayee = false;
        let mut courant = premier;
        while let Some(mut lance) = courant.take() {
            let fin = tokio::select! {
                fin = lance.enfant.attendre() => fin.ok(),
                () = contexte.arret.annulee() => arreter(&mut lance.enfant).await,
                () = lance.tuer.annulee() => lance.enfant.tuer().await.ok(),
            };
            // Ses derniers mots arrivent parfois un instant après sa fin : lus avant de dire ce qui s'est passé.
            for lecteur in lance.lecteurs.drain(..) {
                let _ = tokio::time::timeout(Duration::from_secs(1), lecteur).await;
            }
            let (manque, port_pris, chargeait, sur_la_carte, refuse, sans_8_bits, a_l_etroit, erreur_de_carte, lecture) = {
                let mut interieur = self.verrou();
                if !interieur.est_le_sien(lance.id) {
                    break;
                }
                interieur.enfant = None;
                let a_l_etroit = interieur.a_l_etroit.take() == Some(lance.id);
                let dites = usize::try_from(interieur.ecrites.saturating_sub(lance.depuis)).unwrap_or(usize::MAX);
                let recentes: Vec<String> = interieur
                    .journal
                    .iter()
                    .skip(interieur.journal.len().saturating_sub(dites))
                    .cloned()
                    .collect();
                (
                    dites > 0 && profils::manque_de_memoire(&recentes),
                    dites > 0 && port_deja_pris(&recentes),
                    interieur.etat == EtatModele::Loading && !contexte.arret.est_annulee(),
                    interieur.pose.as_ref().is_some_and(|pose| pose.couches_gpu > 0),
                    dites > 0 && profils::cause_dite(&recentes).is_some(),
                    !contexte.seize && dites > 0 && profils::refuse_les_8_bits(&recentes),
                    a_l_etroit,
                    profils::erreur_de_la_carte(&recentes).filter(|_| dites > 0),
                    interieur.lecture.take(),
                )
            };
            // Son moteur refuse un contexte en 8 bits pour ce modèle : c'est retenu, et il s'ouvre en 16.
            if sans_8_bits && chargeait {
                self.ecrire(DIT_SEIZE);
                self.options
                    .sondes
                    .retenir_le_refus(Path::new(&contexte.lancement.moteur), Path::new(&contexte.modele));
                contexte.seize = true;
                // Arrêté pendant ce compte, il ne se relance pas : `lancer` le voit.
                contexte.comptes = self.faire_compter(&contexte).await.unwrap_or_default();
            }
            // Il s'est arrêté en lisant son fichier directement du disque : refait aussitôt par le cache, au même endroit. Ce qui
            // l'arrête encore suit son chemin de toujours.
            let directe =
                lecture.filter(|(_, facon)| *facon != Facon::Cache && !a_l_etroit && !sans_8_bits && !port_pris);
            // Rouvert au même endroit : la place n'y est pour rien, ou c'est Axolithe qui l'a arrêté.
            if (a_l_etroit || sans_8_bits || directe.is_some()) && chargeait {
                if a_l_etroit {
                    arretes += 1;
                    self.ecrire(DIT_PLACE);
                }
                if let Some((cle, _)) = directe {
                    contexte.directe = false;
                    // Une mémoire ou une carte qui manque ne dit rien de cette lecture.
                    if !manque && erreur_de_carte.is_none() {
                        self.options.constats.lecture_ratee(&cle);
                    }
                }
                match self.lancer(&contexte, essai, arretes < ARRETS_AVANT_LA_FIN).await {
                    Ok(suivant) => {
                        courant = suivant;
                        continue;
                    }
                    Err(probleme) => {
                        self.echouer(&contexte, &probleme);
                        break;
                    }
                }
            }
            // Arrêté tout seul en s'ouvrant : ce qui était su de ce modèle avec ce moteur est à redemander.
            if chargeait && !manque && !port_pris && erreur_de_carte.is_none() {
                self.options
                    .sondes
                    .oublier(Path::new(&contexte.lancement.moteur), Path::new(&contexte.modele));
            }
            // Rien à descendre quand rien n'était plus sur la carte.
            let relance_memoire = baissable && manque && sur_la_carte && essai < RELANCES_MEMOIRE;
            // Une erreur de la carte ne dit pas sa cause : un seul nouvel essai, un cran plus bas.
            let relance_carte = baissable
                && !manque
                && erreur_de_carte.is_some()
                && sur_la_carte
                && !carte_reessayee
                && essai < RELANCES_MEMOIRE;
            let correction = if refuse && !manque && !port_pris {
                contexte.correction.take()
            } else {
                None
            };
            // Avec plusieurs places, elles cèdent les premières : ni ce qui devine les mots, ni les couches n'y perdent.
            let sans_places = lance.places > 1 && !port_pris && correction.is_none() && !contexte.arret.est_annulee();
            if sans_places {
                contexte.comptes.une_seule();
                let cle = places::cle(&self.verrou().constat.cle);
                self.options.constats.refuser(&cle, manque && chargeait);
            }
            let devinait = lance.devine && !sans_places;
            // Un essai arrêté tout seul : ce moteur et ces réglages s'en souviennent. Un fichier DFLASH, même choisi :
            // ce moteur s'en souvient à tous les réglages. La mémoire qui manque à l'ouverture a droit à un autre essai ; en
            // pleine réponse, non : la réponse se refait, et retomberait.
            let automatique = contexte.lancement.options.mtp == Mtp::Auto;
            let dflash = contexte.devineur.as_ref().and_then(|devineur| devineur.dflash.clone());
            let essai_mtp = devinait && !port_pris && correction.is_none() && (automatique || dflash.is_some());
            let sans_mtp = devinait
                && chargeait
                && (essai_mtp || manque || (refuse && correction.is_none()))
                && contexte.devineur.take().is_some();
            if essai_mtp && !contexte.arret.est_annulee() {
                let cle = self.verrou().constat.cle.clone();
                let manque = manque && chargeait;
                self.options.constats.refuser(&cle, manque);
                if let Some(dflash) = dflash.filter(|_| !manque) {
                    self.options.constats.refuser(&dflash, false);
                }
            }
            if chargeait
                && (sans_places
                    || relance_memoire
                    || relance_carte
                    || sans_mtp
                    || correction.is_some()
                    || (port_pris && ports < RELANCES_PORT))
            {
                if sans_mtp {
                    let avis = Probleme::new(Code::MoteurMtpRefuse).texte();
                    self.ecrire(&avis);
                    let dit = (!automatique).then_some(avis);
                    contexte.avis_moteur = joindre([contexte.avis_moteur.take(), dit]);
                } else if let Some(correction) = correction {
                    contexte.remplacement = correction;
                } else if sans_places {
                    tracing::info!(
                        "Le modèle ne s'ouvre pas avec {} places : rouvert avec une.",
                        lance.places
                    );
                } else if relance_memoire {
                    essai += 1;
                    self.ecrire(DIT_MEMOIRE);
                } else if relance_carte {
                    essai += 1;
                    carte_reessayee = true;
                    self.ecrire(DIT_CARTE);
                } else {
                    ports += 1;
                    self.ecrire(DIT_PORT);
                }
                match self.lancer(&contexte, essai, arretes < ARRETS_AVANT_LA_FIN).await {
                    Ok(suivant) => {
                        courant = suivant;
                        continue;
                    }
                    Err(probleme) => {
                        self.echouer(&contexte, &probleme);
                        break;
                    }
                }
            }
            if chargeait {
                self.rater_l_essai(&contexte.reglage);
            }
            let mut interieur = self.verrou();
            contexte.arret.annuler();
            interieur.vision = false;
            interieur.progression = None;
            if interieur.etat != EtatModele::Stopping {
                interieur.tombe = (essai_mtp || sans_places) && interieur.etat == EtatModele::Ready;
                interieur.etat = EtatModele::Error;
                // Un build qui ne connaît pas l'architecture du modèle (la copie d'Ollama, un ancien llama.cpp) :
                // quoi faire, plutôt qu'un code.
                if interieur.erreur.is_empty() {
                    let journal: Vec<String> = interieur.journal.iter().cloned().collect();
                    interieur.erreur = profils::modele_illisible(&journal);
                }
                if manque && interieur.erreur.is_empty() && (compte || sur_la_carte || essai > 0) {
                    // Un modèle qu'Axolithe compte, ou relancé : une partie était déjà sur le processeur. Un autre : la
                    // carte manque de place (un autre programme la tient, ou le modèle est trop gros pour elle).
                    let plusieurs_cartes = contexte
                        .peripheriques
                        .as_ref()
                        .is_some_and(|p| p.several || p.card.is_some());
                    let probleme = match a_la_main {
                        _ if compte || essai > 0 => Probleme::new(Code::MoteurMemoireManque),
                        Some(couches) => Probleme::new(Code::MoteurMemoireCouches).avec("couches", couches),
                        None if plusieurs_cartes => Probleme::new(Code::MoteurMemoireCarteAutre),
                        None => Probleme::new(Code::MoteurMemoireCarte),
                    };
                    interieur.erreur = probleme.texte();
                }
                let fin = fin.map_or_else(|| "code null".to_string(), dire_la_fin);
                if let Some(dit) = erreur_de_carte.filter(|_| interieur.erreur.is_empty() && chargeait && !manque) {
                    interieur.erreur = Probleme::new(Code::MoteurErreurDeCarte)
                        .avec("dit", dit)
                        .avec("fin", &fin)
                        .texte();
                }
                if interieur.erreur.is_empty() && chargeait && !manque {
                    let journal: Vec<String> = interieur.journal.iter().cloned().collect();
                    if let Some(cause) = profils::cause_dite(&journal) {
                        interieur.erreur = profils::modele_illisible_par(&cause);
                    }
                }
                if interieur.erreur.is_empty() {
                    interieur.erreur = Probleme::new(Code::MoteurArrete).avec("fin", fin).texte();
                }
            }
            break;
        }
        drop(contexte);
        self.avertir();
    }

    /// Un nouvel essai qui n'a pas pu être lancé : pourquoi, sauf quand l'utilisateur a tout arrêté.
    fn echouer(&self, contexte: &Contexte, probleme: &Probleme) {
        let mut interieur = self.verrou();
        if !contexte.arret.est_annulee() && interieur.etat == EtatModele::Loading {
            interieur.etat = EtatModele::Error;
            interieur.erreur = probleme.texte();
        }
    }

    /// Arrête le modèle (`stop`) : la réponse en cours est coupée, le démarrage en cours aussi ; rend la main quand
    /// plus rien de lui ne tourne.
    pub async fn arreter(&self) {
        self.arreter_pour(Raison::Demande).await;
    }

    /// Le même, pour cette raison : elle s'écrit dans son journal.
    pub async fn arreter_pour(&self, raison: Raison) {
        let (fini, dit) = {
            let mut interieur = self.verrou();
            interieur.vision = false;
            let depuis = interieur.demarrage.as_ref().map(|demarrage| demarrage.depuis.elapsed());
            let dit = match interieur.etat {
                EtatModele::Loading => Some(arret::dire(raison, Some(depuis.unwrap_or_default()))),
                EtatModele::Ready => Some(arret::dire(raison, None)),
                EtatModele::Stopped | EtatModele::Stopping | EtatModele::Error => None,
            };
            let en_cours = interieur
                .demarrage
                .as_ref()
                .filter(|demarrage| !*demarrage.fini.borrow())
                .map(|demarrage| {
                    demarrage.arret.annuler();
                    (demarrage.numero, demarrage.fini.clone())
                });
            let fini = match en_cours {
                None => {
                    interieur.etat = EtatModele::Stopped;
                    interieur.erreur.clear();
                    None
                }
                Some(fini) => {
                    interieur.etat = EtatModele::Stopping;
                    Some(fini)
                }
            };
            (fini, dit)
        };
        if let Some(dit) = dit {
            self.ecrire(&dit);
        }
        self.avertir();
        if let Some((numero, mut fini)) = fini {
            let _ = fini.wait_for(|fini| *fini).await;
            let mut interieur = self.verrou();
            // Un autre arrêt attendait le même programme, et le modèle suivant s'ouvre déjà : celui-là reste.
            if interieur.demarrage.as_ref().is_some_and(|d| d.numero != numero) {
                return;
            }
            interieur.etat = EtatModele::Stopped;
            interieur.erreur.clear();
            interieur.progression = None;
            drop(interieur);
            self.avertir();
        }
    }
}

/// Un arrêt demandé : `SIGTERM` puis la force après trois secondes (Linux et Mac) ; Windows n'a pas de signal
/// doux pour un programme sans fenêtre, il est tué aussitôt comme avant.
async fn arreter(enfant: &mut Enfant) -> Option<ExitStatus> {
    if cfg!(windows) {
        enfant.tuer().await.ok()
    } else {
        enfant.arreter(ARRET_DOUX).await.ok()
    }
}

/// Ce que Node disait d'une fin : le signal (Linux et Mac), sinon « code N ».
fn dire_la_fin(fin: ExitStatus) -> String {
    #[cfg(unix)]
    {
        use std::os::unix::process::ExitStatusExt;
        if let Some(signal) = fin.signal() {
            return match signal {
                libc_signal::SIGKILL => "SIGKILL".into(),
                libc_signal::SIGTERM => "SIGTERM".into(),
                libc_signal::SIGSEGV => "SIGSEGV".into(),
                libc_signal::SIGABRT => "SIGABRT".into(),
                libc_signal::SIGBUS => "SIGBUS".into(),
                libc_signal::SIGILL => "SIGILL".into(),
                autre => format!("signal {autre}"),
            };
        }
    }
    match fin.code() {
        Some(code) => format!("code {}", code_comme_node(code)),
        None => "code null".into(),
    }
}

/// Les numéros des signaux que la fin dit par leur nom (les mêmes sous Linux et Mac).
#[cfg(unix)]
mod libc_signal {
    pub const SIGILL: i32 = 4;
    pub const SIGABRT: i32 = 6;
    pub const SIGKILL: i32 = 9;
    pub const SIGSEGV: i32 = 11;
    pub const SIGTERM: i32 = 15;
    #[cfg(target_os = "linux")]
    pub const SIGBUS: i32 = 7;
    #[cfg(not(target_os = "linux"))]
    pub const SIGBUS: i32 = 10;
}

/// Sous Windows, Node dit le code de sortie sans signe (3221225477 pour un accès mémoire refusé).
fn code_comme_node(code: i32) -> String {
    if cfg!(windows) {
        (code as u32).to_string()
    } else {
        code.to_string()
    }
}

/// llama-server dit-il que son port est déjà pris ?
fn port_deja_pris(lignes: &[String]) -> bool {
    lignes.iter().any(|ligne| {
        let ligne = ligne.to_ascii_lowercase();
        ligne.contains("couldn't bind")
            || ligne.contains("address already in use")
            || ligne.contains("only one usage of each socket address")
    })
}
