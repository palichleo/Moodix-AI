//! Un démarrage, du premier contrôle au premier programme lancé : les fichiers vérifiés, le llama.cpp choisi, ce que
//! le modèle et son moteur savent faire. Tout ce qui empêche d'ouvrir est dit ici.

use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Instant;

use axolithe_core::{Annulation, Code, Probleme};
use axolithe_machine::affectation::{Peripheriques, build_cuda};
use axolithe_models::effort;
use axolithe_models::gguf::Disposition;
use axolithe_models::leger;
use axolithe_models::placement::Savoir;
use axolithe_models::profils::{self, Dense};
use axolithe_models::reglages::Mtp;
use axolithe_models::visual_cpp::Pas;
use tokio::sync::watch;

use super::choix;
use super::comptes::Comptes;
use super::devineur::{avec_dflash, sait_dflash, tete_mtp};
use super::environnement::Variables;
use super::{
    Contexte, Demarrage, Fin, Lancement, Moteur, TOUTES_LES_COUCHES, environnement, joindre, lire_variable, places,
    suffisance, verifier,
};
use crate::etat::EtatModele;

const DIT_PAS_CUDA: &str =
    "Ce llama.cpp n’est pas fait pour CUDA : le choix des cartes graphiques ne s’applique pas à lui.";

impl Moteur {
    /// Démarre le modèle (`start`) : rend la main une fois le programme lancé, ou ce qui l'en empêche.
    pub async fn demarrer(self: &Arc<Self>, lancement: Lancement) -> Result<(), Probleme> {
        let numero = self.numeros.fetch_add(1, Ordering::Relaxed);
        let arret = Annulation::new();
        let (envoi, fini) = watch::channel(false);
        {
            let mut interieur = self.verrou();
            if interieur.enfant.is_some() || matches!(interieur.etat, EtatModele::Loading | EtatModele::Stopping) {
                return Err(Probleme::new(Code::MoteurDejaDemarre));
            }
            interieur.etat = EtatModele::Loading;
            interieur.erreur.clear();
            interieur.journal.clear();
            interieur.vision = false;
            interieur.architecture = None;
            interieur.du_chat = None;
            interieur.effort = None;
            interieur.contexte = None;
            interieur.contexte_propose = None;
            interieur.ouvert = None;
            interieur.places = 1;
            interieur.a_l_essai = false;
            interieur.avis.clear();
            interieur.carte_occupee = None;
            interieur.progression = None;
            interieur.ecrites = 0;
            interieur.pose = None;
            interieur.demarrage = Some(Demarrage {
                numero,
                depuis: Instant::now(),
                arret: arret.clone(),
                fini,
            });
        }
        self.avertir();
        let fin = Fin(envoi);
        let resultat = self.preparer(lancement, arret.clone(), fin).await;
        if let Err(probleme) = &resultat {
            let mut interieur = self.verrou();
            let le_meme = interieur.demarrage.as_ref().is_some_and(|d| d.numero == numero);
            if le_meme && !arret.est_annulee() && !matches!(interieur.etat, EtatModele::Stopping | EtatModele::Stopped)
            {
                interieur.etat = EtatModele::Error;
                interieur.erreur = probleme.texte();
            }
            drop(interieur);
            self.avertir();
        }
        resultat
    }

    /// Les cartes que le bloc des cartes lui donne, choisies sur ce qu'elles ont de libre et ce qui est su de lui maintenant.
    async fn ses_cartes(&self) -> Option<Peripheriques> {
        self.recompter_les_cartes();
        match &self.options.cartes {
            Some(cartes) => cartes().await,
            None => None,
        }
    }

    /// Ouvrir un modèle ferait demander Visual C++ à Windows : aucun départ sans geste de l'utilisateur ne le fait.
    pub fn demanderait_windows(&self) -> bool {
        self.options.visual_cpp.manque()
    }

    /// Posé s'il manque, en le disant sous le modèle et dans son journal.
    async fn assurer_visual_cpp(&self, arret: &Annulation) -> Result<(), Probleme> {
        let dit = Mutex::new(String::new());
        let dire = |pas: Pas| {
            let texte = pas.texte();
            let mut dernier = dit.lock().unwrap_or_else(PoisonError::into_inner);
            if *dernier != texte {
                self.ecrire(&texte);
                self.verrou().avis.clone_from(&texte);
                self.avertir();
                *dernier = texte;
            }
        };
        self.options
            .visual_cpp
            .assurer(arret, &dire)
            .await
            .map_err(|probleme| {
                if arret.est_annulee() {
                    Probleme::new(Code::MoteurDemarrageInterrompu)
                } else {
                    probleme
                }
            })?;
        self.verrou().avis.clear();
        Ok(())
    }

    async fn preparer(self: &Arc<Self>, mut lancement: Lancement, arret: Annulation, fin: Fin) -> Result<(), Probleme> {
        let peripheriques = self.ses_cartes().await;
        let reglage = suffisance::reglage(&lancement);
        // « Processeur » choisi dans le bloc des cartes : aucune couche sur une carte.
        if peripheriques.as_ref().is_some_and(|p| p.cpu) && lancement.couches_gpu != 0 {
            lancement.couches_gpu = 0;
        }
        verifier::fichier(&lancement.moteur, "Moteur llama-server", false)?;
        if cfg!(windows) && !lancement.moteur.to_ascii_lowercase().ends_with(".exe") {
            return Err(Probleme::new(Code::MoteurExeWindows));
        }
        if !lancement.projecteur.is_empty() {
            verifier::fichier(&lancement.projecteur, "Projecteur de vision", true)?;
            let absolu = |chemin: &str| std::path::absolute(chemin).unwrap_or_else(|_| PathBuf::from(chemin));
            if absolu(&lancement.projecteur) == absolu(&lancement.modele) {
                return Err(Probleme::new(Code::MoteurProjecteurIdentique));
            }
        }
        // Un modèle coupé en plusieurs fichiers : chaque morceau doit être là, et llama.cpp reçoit le premier.
        let morceaux = axolithe_models::gguf::morceaux(Path::new(&lancement.modele));
        for (rang, morceau) in morceaux.iter().enumerate() {
            let etiquette = if morceaux.len() > 1 {
                format!("Modèle (partie {} sur {})", rang + 1, morceaux.len())
            } else {
                "Modèle".to_string()
            };
            verifier::fichier(&morceau.to_string_lossy(), &etiquette, true)?;
        }
        // Avant d'interroger le moteur : sans Visual C++, Windows ne l'ouvre pas.
        self.assurer_visual_cpp(&arret).await?;
        let fichiers: f64 = morceaux
            .iter()
            .map(PathBuf::as_path)
            .chain((!lancement.projecteur.is_empty()).then(|| Path::new(&lancement.projecteur)))
            .filter_map(|chemin| std::fs::metadata(chemin).ok())
            .map(|infos| infos.len() as f64)
            .sum();
        let premier = morceaux
            .first()
            .cloned()
            .unwrap_or_else(|| PathBuf::from(&lancement.modele));
        // L'en-tête entier : ce qu'est le modèle, et ce qui peut s'y remplacer.
        let lu = premier.clone();
        let (disposition, discute) = tokio::task::spawn_blocking(move || {
            (
                axolithe_models::gguf::disposition(&lu, axolithe_models::gguf::LIMITE_DISPOSITION),
                axolithe_models::bibliotheque::discute(&lu),
            )
        })
        .await
        .map_err(Probleme::interne)?;
        if lancement.chat {
            discute?;
        }
        let mut correction = disposition.as_ref().and_then(axolithe_models::gguf::mtp::remplacement);
        let mut remplacement = String::new();
        // Le llama.cpp qui ouvre ce modèle et voit la carte quand il est prévu pour elle (choix.rs).
        let mut avis_moteur = (lancement.chat && disposition.as_ref().is_some_and(sans_gabarit))
            .then(|| Probleme::new(Code::MoteurSansGabarit).texte());
        let mut choisies = None;
        if let Some(racine) = &self.options.builds {
            let couches = lancement.couches_gpu;
            let variables = move |moteur: &Path| environnement::natif(moteur, couches, &lire_variable);
            // Pendant un téléchargement des bibliothèques d'un build : dit dans le journal et sous le modèle.
            let annoncer = |texte: &str| {
                self.ecrire(texte);
                self.verrou().avis = texte.to_string();
                self.avertir();
            };
            let carte = couches > 0 && peripheriques.as_ref().is_some_and(|p| !p.cpu && !p.cards.is_empty());
            let choisi = choix::choisir(
                &*self.options.sondes,
                &choix::Demande {
                    moteur: Path::new(&lancement.moteur),
                    modele: &premier,
                    architecture: disposition.as_ref().map(|lue| lue.architecture.as_str()),
                    racine,
                    carte,
                    corrigeable: correction.is_some(),
                    variables: &variables,
                    completer: self.options.completer.as_ref(),
                    annoncer: &annoncer,
                },
            )
            .await?;
            for dit in &choisi.dits {
                self.ecrire(dit);
            }
            lancement.moteur = choisi.moteur.to_string_lossy().into_owned();
            avis_moteur = joindre([choisi.avis, avis_moteur]);
            if choisi.corriger {
                remplacement = correction.take().unwrap_or_default();
            }
            choisies = Some(choisi.variables);
        }
        if arret.est_annulee() {
            return Err(Probleme::new(Code::MoteurDemarrageInterrompu));
        }
        let demande = lancement.contexte;
        let modele = premier.to_string_lossy().into_owned();
        let choix = lancement.options.mtp;
        // Des couches choisies à la main ne laissent pas sa place à un essai.
        let devinable = lancement.chat
            && (choix == Mtp::Always || (choix == Mtp::Auto && lancement.couches_gpu == TOUTES_LES_COUCHES));
        let moteur = lancement.moteur.clone();
        let (profil, compte, blocs, tirage, dflash) = tokio::task::spawn_blocking(move || {
            // Un contexte au-delà de ce que le modèle dit accepter est refusé.
            let entete = profils::entete(&premier);
            let accepte = entete.as_ref().and_then(axolithe_models::contexte::du_modele);
            axolithe_models::contexte::verifier(demande, accepte)?;
            // Ce que son fichier ne dit pas de son tirage, ses auteurs le disent ailleurs.
            let tirage = entete
                .as_ref()
                .map(|entete| {
                    let mut tirage = profils::tirage_conseille(&entete.architecture);
                    tirage.extend(effort::tirage_du_fichier(&entete.metadonnees));
                    tirage
                })
                .unwrap_or_default();
            let blocs = entete.and_then(|entete| {
                let cle = format!("{}.block_count", entete.architecture);
                entete
                    .metadonnees
                    .get(&cle)?
                    .as_u64()
                    .and_then(|n| u32::try_from(n).ok())
            });
            let profil = profils::profil(&premier);
            let compte = profils::disposition_comptee(&premier);
            let dflash = devinable.then(|| avec_dflash(&premier, &moteur, demande)).flatten();
            Ok::<_, Probleme>((profil, compte, blocs, tirage, dflash))
        })
        .await
        .map_err(Probleme::interne)??;
        // Le projecteur compte dans le placement de tout modèle du chat, et de ceux qu'Axolithe place lui-même.
        let projecteur = if (lancement.chat || profil.is_some() || compte.is_some()) && !lancement.projecteur.is_empty()
        {
            std::fs::metadata(&lancement.projecteur)
                .map(|infos| infos.len() as f64)
                .unwrap_or(0.0)
        } else {
            0.0
        };
        let mut variables = choisies.unwrap_or_else(|| {
            environnement::natif(Path::new(&lancement.moteur), lancement.couches_gpu, &lire_variable)
        });
        // Les couches et le contexte sont toujours donnés ici : l'ajustement de llama.cpp (« --fit », qui ne change
        // que ce qui n'est pas donné) n'a rien à faire, et mesurait la carte à chaque démarrage. Dit par sa
        // variable, qu'un build sans elle ignore ; celle de l'utilisateur reste.
        environnement::par_defaut(&mut variables, "LLAMA_ARG_FIT", "off", &lire_variable);
        // La dictée ne garde que le prompt de son emplacement : le cache des autres (8 Gio au plus) gardait chaque
        // dictée, quelque 20 Mo chacune.
        if !lancement.cache_des_prompts {
            environnement::par_defaut(&mut variables, "LLAMA_ARG_CACHE_RAM", "0", &lire_variable);
        }
        let backend = environnement::valeur(&variables, "GGML_BACKEND_PATH", &lire_variable)
            .map(|valeur| valeur.to_string_lossy().into_owned());
        let cuda = build_cuda(&lancement.moteur, backend.as_deref()) != Some(false);
        let de_cuda = |nom: &str| nom.starts_with("CUDA_");
        // `LLAMA_ARG_DEVICE` vaut pour tous les builds ; les variables de CUDA, pour les siens.
        let donner = |variables: &mut Variables, cartes: &Peripheriques| {
            for (nom, valeur) in cartes.env.iter().filter(|(nom, _)| cuda || !de_cuda(nom)) {
                environnement::poser(variables, nom, valeur);
            }
        };
        let sans_ses_cartes = variables.clone();
        if let Some(peripheriques) = &peripheriques {
            donner(&mut variables, peripheriques);
            if !cuda && lancement.couches_gpu > 0 && peripheriques.env.iter().any(|(nom, _)| de_cuda(nom)) {
                self.ecrire(DIT_PAS_CUDA);
            }
        }
        // La dictée et la voix au processeur, avec le build que le chat fait tourner sur la carte.
        if !lancement.chat && lancement.couches_gpu == 0 {
            environnement::sans_carte(&mut variables);
        }
        if arret.est_annulee() {
            return Err(Probleme::new(Code::MoteurDemarrageInterrompu));
        }
        let version = verifier::moteur(&lancement.moteur, &variables, &arret).await?;
        // Arrêté pendant que le programme disait ce qu'il est : rien n'est lancé derrière l'arrêt.
        if arret.est_annulee() {
            return Err(Probleme::new(Code::MoteurDemarrageInterrompu));
        }
        let trop_ancien = profils::moteur_trop_ancien(profil.as_ref().map(|p| p.architecture), &version);
        if !trop_ancien.is_empty() {
            return Err(Probleme::new(Code::MoteurRefus).avec("raison", trop_ancien));
        }
        let a_ajuster = lancement.chat && lancement.couches_gpu == TOUTES_LES_COUCHES && compte.is_none();
        // Ce que ce moteur sait faire, demandé à lui-même.
        let mtp_voulu = devinable
            && (choix == Mtp::Always
                || (self.options.mtp_essaye && disposition.as_ref().is_some_and(axolithe_models::gguf::mtp::present)));
        let sur_carte = lancement.couches_gpu > 0;
        let aide = if mtp_voulu || (sur_carte && (lancement.chat || compte.is_some())) {
            tokio::select! {
                aide = self.options.sondes.aide(Path::new(&lancement.moteur), &variables) => aide,
                () = arret.annulee() => return Err(Probleme::new(Code::MoteurDemarrageInterrompu)),
            }
        } else {
            None
        };
        // Un `LLAMA_ARG_FIT=off` de l'utilisateur reste.
        let coupe = lire_variable("LLAMA_ARG_FIT").is_some_and(|valeur| valeur == "off");
        let dense = a_ajuster.then(|| Dense {
            ajuste: !coupe && aide.as_ref().is_some_and(|aide| aide.connait("--fit")),
            blocs,
        });
        // Le fichier DFLASH d'abord : il ne sert qu'à cela, et ne se mesure que sur une carte.
        let a_un_dflash = dflash.is_some();
        let dflash = dflash.filter(|_| sur_carte && aide.as_deref().is_some_and(sait_dflash));
        let (devineur, sans) = match dflash {
            Some(dflash) => (Some(dflash), None),
            None if mtp_voulu => tete_mtp(disposition.as_ref(), aide.as_deref(), lancement.contexte),
            None => (None, None),
        };
        // Automatique : ce qu'Axolithe essaie de lui-même ne se dit pas.
        let sans = sans.filter(|_| choix == Mtp::Always).map(|code| {
            if code != Code::MoteurMtpAbsent || !a_un_dflash {
                code
            } else if sur_carte {
                Code::MoteurMtpInconnu
            } else {
                Code::MoteurMtpSansPlace
            }
        });
        let avis_moteur = joindre([avis_moteur, sans.map(|code| Probleme::new(code).texte())]);
        let garde = lancement.chat && aide.as_ref().is_some_and(|aide| aide.connait("--slot-save-path"));
        let plusieurs_places = lancement.chat && aide.as_deref().is_some_and(places::sait);
        let directe = lancement.chat
            && aide
                .as_ref()
                .is_some_and(|aide| aide.connait_valeur("--load-mode", leger::DIRECT));
        let savoir = aide.map_or_else(Savoir::default, |aide| {
            // La façon de charger que l'utilisateur a donnée reste. Un Mac n'a qu'une mémoire : sa carte y lit le fichier.
            let allege = cfg!(not(target_os = "macos"))
                && lire_variable("LLAMA_ARG_LOAD_MODE").is_none()
                && aide.connait_valeur("--load-mode", "none");
            Savoir {
                cache: aide.connait("--moe-cache-mib"),
                reserve: cuda && allege,
                allege,
            }
        });
        let seize = lancement.seize
            || self
                .options
                .sondes
                .refuse_les_8_bits(Path::new(&lancement.moteur), Path::new(&modele));
        let mut contexte = Contexte {
            lancement,
            reglage,
            modele,
            remplacement,
            garde,
            directe,
            correction,
            profil,
            compte,
            dense,
            savoir,
            blocs,
            seize,
            plusieurs_places,
            comptes: Comptes::default(),
            devineur,
            avis_moteur,
            projecteur,
            fichiers,
            variables,
            arret,
            peripheriques,
            _fin: fin,
        };
        // Ce que le modèle demande à ses cartes, compté par son moteur ; sinon, nos formules.
        let deja = self.options.sondes.mesure_connue(&contexte.a_mesurer()).is_some();
        contexte.comptes = self.faire_compter(&contexte).await?;
        // Ses cartes ont été choisies d'après une estimation, trop large ou trop juste : elles le sont de nouveau, d'après
        // ce compte.
        if !deja && contexte.comptes.a(1).is_some() {
            let revues = self.ses_cartes().await.filter(|p| !p.cpu && !p.cards.is_empty());
            if let Some(revues) = revues.filter(|p| Some(p) != contexte.peripheriques.as_ref()) {
                contexte.variables = sans_ses_cartes;
                donner(&mut contexte.variables, &revues);
                contexte.peripheriques = Some(revues);
                contexte.comptes = self.faire_compter(&contexte).await?;
            }
        }
        if let Some(peripheriques) = contexte.peripheriques.as_ref().filter(|p| !p.cpu) {
            self.ouvrir_l_essai(&contexte.reglage, peripheriques.cards.len());
        }
        let cle = hex::encode(rand::random::<[u8; 24]>());
        {
            let mut interieur = self.verrou();
            interieur.architecture = contexte.profil.as_ref().map(|p| p.architecture);
            interieur.du_chat = contexte
                .lancement
                .chat
                .then(|| (contexte.lancement.modele.clone(), tirage));
            interieur.adresse = Some((0, cle));
        }
        let lance = self.lancer(&contexte, 0, true).await?;
        let moteur = self.clone();
        tokio::spawn(async move { moteur.suivre(contexte, lance).await });
        Ok(())
    }
}

/// Le modèle a un vocabulaire, mais ne dit pas comment une conversation s'y écrit.
fn sans_gabarit(disposition: &Disposition) -> bool {
    let dit = |cle: &str| disposition.metadonnees.contains_key(cle);
    dit("tokenizer.ggml.model") && !dit("tokenizer.chat_template")
}
