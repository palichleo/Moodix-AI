//! Ce que la fenêtre fait d'un Axolithe déjà installé : le mettre à jour, le réparer, le désinstaller, l'ouvrir. Axolithe
//! ouvert est fermé proprement quand il ne fait rien ; une création ou une réponse en cours est attendue, jamais coupée.

use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use axolithe_core::{Code, Probleme};
use serde_json::json;

use super::{Etat, Message, garde};
use crate::disposition::Disposition;
use crate::ouvert::{self, Etat as Axolithe};
use crate::{assistant, entretien, suite};

/// Le temps laissé à Axolithe pour ranger ses moteurs et se fermer.
const FERMETURE: Duration = Duration::from_secs(45);

/// Attend qu'Axolithe ne tourne plus sur ces données, et le ferme lui-même dès qu'il ne fait rien. Faux : l'utilisateur a
/// renoncé. Chaque état est dit une fois à la page.
fn place_nette(etat: &Arc<Etat>) -> bool {
    let donnees = garde(&etat.emplacements).donnees.clone();
    etat.attend.store(true, Ordering::SeqCst);
    let mut dit = "";
    let mut dire = |quoi: &'static str| {
        if dit != quoi {
            dit = quoi;
            etat.envoyer(json!({ "type": "axolithe", "etat": quoi }));
        }
    };
    let mut refus = 0;
    loop {
        if !etat.attend.load(Ordering::SeqCst) {
            return false;
        }
        match ouvert::etat(&donnees) {
            Axolithe::Ferme => {
                etat.attend.store(false, Ordering::SeqCst);
                return true;
            }
            Axolithe::Libre { port, jeton, pid } if refus < 3 => {
                dire("se-ferme");
                if !ouvert::fermer(port, &jeton, pid, FERMETURE) {
                    refus += 1;
                }
                continue;
            }
            Axolithe::Occupe => dire("occupe"),
            Axolithe::Libre { .. } | Axolithe::Muet => dire("muet"),
        }
        std::thread::sleep(Duration::from_millis(700));
    }
}

/// « Mettre à jour », « Réparer », « Désinstaller » : un seul à la fois, et la fenêtre ne se ferme pas au milieu.
fn seul(etat: &Arc<Etat>, travail: impl FnOnce(&Arc<Etat>) + Send + 'static) {
    if etat.soin.swap(true, Ordering::SeqCst) {
        return;
    }
    let pour = etat.clone();
    etat.execution.spawn_blocking(move || {
        if place_nette(&pour) {
            pour.ecrit.store(true, Ordering::SeqCst);
            travail(&pour);
            pour.ecrit.store(false, Ordering::SeqCst);
        } else {
            pour.envoyer(json!({ "type": "renonce" }));
        }
        pour.soin.store(false, Ordering::SeqCst);
    });
}

/// L'avancée dite à la page, dix fois par seconde au plus.
fn suivre(etat: &Arc<Etat>) -> impl Fn(u64, u64) + Send + Sync + use<> {
    let pour = etat.clone();
    let dernier = std::sync::Mutex::new(None::<Instant>);
    move |fait, total| {
        let mut dernier = garde(&dernier);
        if fait < total && dernier.is_some_and(|quand| quand.elapsed() < Duration::from_millis(100)) {
            return;
        }
        *dernier = Some(Instant::now());
        pour.envoyer(json!({ "type": "avancee", "fraction": fait as f64 / total.max(1) as f64 }));
    }
}

/// Le paquet que porte l'installeur, s'il est plus récent ou s'il finit une mise à jour coupée, est posé ; sinon la
/// version en place est vérifiée fichier par fichier, et ce qui manque remis.
pub(super) fn reparer(etat: &Arc<Etat>) {
    seul(etat, |etat| {
        let (programme, temporaire) = {
            let e = garde(&etat.emplacements);
            (e.programme.clone(), e.temporaire.clone())
        };
        let disposition = Disposition::depuis_dossier(&programme);
        let version = || disposition.actuelle().map(|a| a.version).unwrap_or_default();
        let a_finir = entretien::mise_a_jour_a_finir(&disposition);
        let a_poser = assistant::plus_recent(&etat.options, &version())
            .map(|(paquet, _)| paquet)
            .or_else(|| {
                let journal = a_finir.as_ref()?;
                let locale = crate::source::locale(&etat.options.installeur(), etat.options.paquet.as_deref());
                entretien::paquet_pour_finir(journal, locale)
            });
        let avancee = suivre(etat);
        if let Some(paquet) = a_poser {
            match etat
                .execution
                .block_on(entretien::mettre_a_jour(&disposition, paquet, avancee))
            {
                Ok(version) => etat.envoyer(json!({ "type": "mis-a-jour", "version": version,
                    "suite": suite::lire(&disposition).is_some() })),
                Err(probleme) => etat.erreur("mettre-a-jour", &probleme),
            }
            return;
        }
        // Une mise à jour coupée dont le paquet n'est pas là : défaite avant de réparer.
        if a_finir.is_some() {
            let restes = crate::installation::annuler_interrompue(&programme);
            if !restes.is_empty() {
                tracing::warn!("mise à jour coupée défaite, des restes : {restes:?}");
            }
        }
        // Rien à remettre : le paquet n'est cherché (et téléchargé) que s'il sert.
        let version = version();
        let abime = !entretien::verifier(&disposition, &avancee).is_ok_and(|(_, _, abimes)| abimes.is_empty());
        let locale = abime
            .then(|| {
                etat.execution
                    .block_on(assistant::source_pour_reparer(&etat.options, &version, &temporaire))
            })
            .flatten();
        let fait = entretien::reparer(&disposition, locale.as_ref(), &avancee);
        assistant::oublier_le_telechargement(locale.as_ref(), &temporaire);
        match fait {
            Ok(fait) => etat.envoyer(json!({ "type": "repare", "remis": fait.remis.len(),
                "suite": suite::lire(&disposition).is_some() })),
            Err(probleme) => etat.erreur("reparer", &probleme),
        }
    });
}

pub(super) fn desinstaller(etat: &Arc<Etat>, donnees: bool, modeles: bool) {
    seul(etat, move |etat| {
        let e = garde(&etat.emplacements).clone();
        let disposition = Disposition::depuis_dossier(&e.programme);
        match entretien::desinstaller_en_disant(&disposition, donnees, modeles, suivre(etat)) {
            Ok(fait) => {
                if let Some(original) = &etat.options.depuis_copie {
                    entretien::effacer_l_installeur(original);
                }
                let gardees = [&e.donnees, &e.modeles]
                    .into_iter()
                    .find(|dossier| std::fs::read_dir(dossier).is_ok_and(|mut d| d.next().is_some()));
                etat.envoyer(json!({ "type": "desinstalle", "restes": fait.restes, "gardees": gardees }));
            }
            Err(probleme) => etat.erreur("desinstaller", &probleme),
        }
    });
}

/// Ouvre Axolithe, et ne ferme l'installeur qu'une fois sûr qu'il est parti : un programme retiré par un antivirus ne
/// laisse pas l'utilisateur devant rien.
pub(super) fn ouvrir(etat: &Arc<Etat>) {
    let pour = etat.clone();
    etat.execution.spawn_blocking(move || {
        let disposition = Disposition::depuis_dossier(&garde(&pour.emplacements).programme);
        // La base relâchée avant qu'Axolithe ne l'ouvre.
        let parcours = garde(&pour.parcours).take();
        if let Some(parcours) = parcours {
            pour.execution.block_on(parcours.suspendre(Duration::from_secs(10)));
        }
        match partir(&disposition) {
            Ok(()) => {
                let _ = pour.proxy.send_event(Message::Quitter);
            }
            Err(probleme) => pour.erreur("ouvrir", &probleme),
        }
    });
}

fn partir(disposition: &Disposition) -> Result<(), Probleme> {
    let disparu = || Probleme::new(Code::InstallationProgrammeDisparu);
    if !disposition.programme_actuel().is_some_and(|p| p.is_file()) {
        return Err(disparu());
    }
    let mut lanceur = std::process::Command::new(disposition.lanceur())
        .spawn()
        .map_err(|erreur| disparu().cause(erreur))?;
    // Sous Windows, le lanceur s'arrête dès qu'Axolithe est lancé ; ailleurs, il devient Axolithe.
    let fin = Instant::now() + Duration::from_secs(4);
    while Instant::now() < fin {
        match lanceur.try_wait() {
            Ok(Some(fini)) if fini.success() => return Ok(()),
            Ok(Some(_)) => return Err(disparu()),
            Ok(None) => std::thread::sleep(Duration::from_millis(60)),
            Err(_) => return Ok(()),
        }
    }
    Ok(())
}
