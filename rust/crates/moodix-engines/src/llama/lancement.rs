//! Un lancement de llama-server : les cartes lues, le modèle placé, ses arguments faits, le programme lancé. Refait
//! à chaque relance (suivi.rs).

use std::sync::Arc;
use std::sync::atomic::Ordering;

use moodix_core::{Annulation, Code, Probleme};
use moodix_machine::processus::{self, Commande};
use moodix_models::leger::{self, Ordinaire, Ou};
use moodix_models::placement::{Memoire, Placement, marge_de_carte, milliers};
use moodix_models::profils::{self, Lancement as LancementProfil};
use moodix_models::reglages::{self as reglages_llm, Mtp};
use serde_json::json;

use super::ajustement::{Ajustement, compte_sur_une_carte, entier_sur_sa_carte};
use super::carte::{self, EtatCarte};
use super::constats::{self, Suivi};
use super::devineur::Devineur;
use super::lecture::Facon;
use super::places::{self, EnCours};
use super::reprise::Reprise;
use super::reserve::Vive;
use super::veille::Veille;
use super::{Contexte, Entrees, Lance, Moteur, Pose, arguments, cle_placee, devine, joindre, occupee};
use crate::etat::EtatModele;

// Ce que le journal du moteur dit de lui (lu par l'utilisateur dans les journaux de la page).
const DIT_CHARGEMENT: &str = "Chargement des fichiers locaux…";
const DIT_PLUS_DE_PLACE: &str = "La carte avait débordé la dernière fois : une plus grande part en reste libre.";
const DIT_CORRIGE: &str =
    "Ce modèle annonce une couche MTP sans ses poids : elle est retirée au lancement. Son fichier reste inchangé.";

impl Moteur {
    /// Un lancement de llama-server (`#launch`) ; `essai` : 1 et 2 après un manque de mémoire ; `veiller` : l'arrêter dès que
    /// ce qu'il doit encore prendre ne tient plus.
    pub(super) async fn lancer(
        self: &Arc<Self>,
        contexte: &Contexte,
        essai: u32,
        veiller: bool,
    ) -> Result<Option<Lance>, Probleme> {
        let lancement = &contexte.lancement;
        let plusieurs = contexte.peripheriques.as_ref().is_some_and(|p| p.several);
        let carte_donnee = contexte.peripheriques.as_ref().and_then(|p| p.card.clone());
        // Un modèle sans profil, seul sur une carte de plusieurs : il sera dit entier si ses fichiers tiennent dans la
        // mémoire libre de sa carte, et que llama.cpp y met toutes ses couches. Sa carte n'est lue que dans ce cas ;
        // un ordinateur d'une carte ne reçoit pas de carte donnée.
        let compte = contexte.profil.is_some() || contexte.compte.is_some();
        let a_verifier = !compte
            && lancement.couches_gpu > 0
            && contexte
                .peripheriques
                .as_ref()
                .is_some_and(|p| !p.cpu && !p.several && p.card.is_some());
        // Un modèle dense laissé à llama.cpp : sa marge dépend de chaque carte.
        let ajustable = contexte.dense.is_some_and(|dense| dense.ajuste);
        let demandees = contexte.peripheriques.as_ref().map(|p| p.cards.clone());
        let placee = cle_placee(
            &lancement.modele,
            &lancement.projecteur,
            lancement.contexte,
            lancement.couches_gpu,
            demandees.as_deref(),
        );
        // Avec et sans les mots devinés, ce sont deux constats.
        let constat = |mtp| {
            json!([
                placee,
                contexte.fichiers,
                lancement.moteur,
                reglages_llm::Options {
                    mtp,
                    ..lancement.options
                },
            ])
            .to_string()
        };
        let (sans, mut avec) = (constat(Mtp::Auto), constat(Mtp::Always));
        let automatique = lancement.options.mtp == Mtp::Auto;
        // Un fichier DFLASH a les siens ; il a fait tomber ce moteur une fois : plus jamais avec lui, à aucun réglage.
        let dflash = contexte
            .devineur
            .as_ref()
            .and_then(|devineur| devineur.dflash.as_deref());
        if let Some(dflash) = dflash {
            avec = json!([avec, dflash]).to_string();
        }
        let refuse = dflash.is_some_and(|dflash| self.options.constats.lire(dflash).refus >= constats::REFUSE);
        let mut sans_lui = (refuse && !automatique).then(|| Probleme::new(Code::MoteurMtpRefuse).texte());
        let (su_sans, su_avec) = (self.options.constats.lire(&sans), self.options.constats.lire(&avec));
        let mut devineur = contexte
            .devineur
            .as_ref()
            .filter(|_| !refuse && (!automatique || devine::voulu(&su_sans, &su_avec, dflash.is_some())));
        // Une carte qui a débordé la dernière fois garde plus de place libre, avec ce qui devine ou non.
        let en_plus = devineur.map_or(0, |_| su_avec.crans);
        let crans = f64::from(su_sans.crans.max(en_plus));
        let retrait = |totale: f64| crans * marge_de_carte(totale);
        // La carte telle qu'elle est maintenant : ce que le lancement d'avant en prenait est rendu.
        let carte: Option<EtatCarte> =
            if ((compte || ajustable) && lancement.couches_gpu > 0 && !plusieurs) || a_verifier {
                let lue = carte::au_calme(&self.options.lire_carte, std::slice::from_ref(&carte_donnee)).await;
                lue.and_then(|lue| lue.first().copied())
            } else {
                None
            };
        let (mut ordre, mut cartes) =
            if plusieurs && (contexte.compte.is_some() || ajustable) && lancement.couches_gpu > 0 {
                self.cartes_mesurees(contexte.peripheriques.as_ref()).await
            } else {
                (Vec::new(), Vec::new())
            };
        let ram = (self.options.lire_memoire)();
        // `prise` : ce que prend ce qui devine les mots, compté sur la carte de la dernière couche, où llama.cpp met la
        // tête MTP. Un fichier DFLASH, llama.cpp le répartit d'après la place qui reste : jamais plus que cela sur une carte.
        // `liberee` : le rang d'une carte, et ce qu'elle aurait de libre sans les autres programmes.
        let mesurees = cartes.clone();
        // Ses cartes, dans l'ordre où il les voit, et leur nom ; rien : la seule.
        let vues: Vec<(Option<String>, Memoire)> = match carte {
            Some(carte) => vec![(carte_donnee.clone(), carte.memoire())],
            None => ordre.iter().cloned().map(Some).zip(cartes.iter().copied()).collect(),
        };
        let demander = |places: u16, devineur: Option<&Devineur>, liberee: Option<(usize, f64)>| {
            let prise = devineur.map_or(0.0, |devineur| devineur.prise(places));
            let (mut cartes, mut carte) = (mesurees.clone(), carte);
            if let Some((rang, libre)) = liberee {
                if let Some(la_sienne) = cartes.get_mut(rang) {
                    la_sienne.libre = libre;
                } else {
                    carte = carte.map(|seule| EtatCarte { libre, ..seule });
                }
                cartes.sort_by(|a, b| b.libre.total_cmp(&a.libre));
            }
            for carte in &mut cartes {
                carte.libre = (carte.libre - retrait(carte.totale)).max(0.0);
            }
            let demande = LancementProfil {
                carte: carte.map(|c| c.totale),
                carte_libre: carte.map(|c| (c.libre - retrait(c.totale) - prise).max(0.0)),
                ram,
                contexte: places::total(lancement.contexte, places),
                projecteur: contexte.projecteur,
                couches_gpu: lancement.couches_gpu,
                essai,
                plusieurs,
                tete: prise,
                dense: contexte.dense,
                savoir: contexte.savoir,
                mesures: contexte.comptes.a(places),
                conversation: lancement.options.kv_cache.genre(),
            };
            (cartes, demande)
        };
        let placer_sur = |places: u16, devineur: Option<&Devineur>, liberee: Option<(usize, f64)>| {
            let (cartes, demande) = demander(places, devineur, liberee);
            let mut placement = profils::placer(contexte.compte.as_ref(), &cartes, &demande);
            if let Some(derniere) = placement.prises.last_mut() {
                *derniere += demande.tete;
            }
            placement
        };
        let placer = |devineur: Option<&Devineur>| placer_sur(1, devineur, None);
        let mut placement = placer(devineur);
        // Essayés d'eux-mêmes, les mots devinés ne doivent pas se sentir : jamais avec une part du modèle au processeur, où
        // chaque mot mal deviné coûte cher (mesuré le 22/12 sur un mélange d'experts : trois fois plus lent).
        if automatique && devineur.is_some() && !placement.entier {
            (devineur, placement) = (None, placer(None));
        }
        // La conversation et le modèle passent avant eux sur la carte ; avant un fichier DFLASH, le modèle entier.
        let chasse = |placement: &Placement| {
            (
                placement.conversation_en_vive,
                placement.couches_gpu == Some(0),
                dflash.is_some() && !placement.entier,
            )
        };
        if devineur.is_some() && chasse(&placement) != (false, false, false) {
            let sans = placer(None);
            if chasse(&sans) != chasse(&placement) {
                (devineur, placement) = (None, sans);
                sans_lui = Some(Probleme::new(Code::MoteurMtpSansPlace).texte());
            }
        }
        let devine = devineur.is_some();
        let prise = devineur.map_or(0.0, |devineur| devineur.prise(1));
        // Ralenti par un autre programme : le dire, plutôt qu'accuser l'ordinateur ou le modèle.
        let occupee = self
            .options
            .lire_tenue
            .as_ref()
            .filter(|_| lancement.chat)
            .and_then(|tenue| {
                occupee::dire(&vues, tenue, &placement, |rang, libre| {
                    placer_sur(1, devineur, Some((rang, libre)))
                })
            });
        // Ralenti faute de place : le contexte plus petit qui l'éviterait est dit, et seul l'utilisateur l'accepte.
        let propose = {
            let (cartes, demande) = demander(1, devineur, None);
            moodix_models::propose::contexte(contexte.compte.as_ref(), &cartes, &demande).filter(|_| lancement.chat)
        };
        let constat = if devine { avec } else { sans };
        // Ce qui reste encore sur ses cartes devient des places ; une carte qui a débordé garde d'abord la sienne.
        let refusees = self.options.constats.lire(&places::cle(&constat)).refus >= constats::REFUSE;
        let (places, mut placement) = if contexte.comptes.a_plusieurs() && crans == 0.0 && !refusees {
            let logis = self.logis(vues).await;
            places::choisir(placement, &logis, |places| placer_sur(places, devineur, None))
        } else {
            (1, placement)
        };
        // Les cartes qu'il laisse ne reçoivent rien, pas même la place qu'un programme y prend en les ouvrant.
        if let Some(gardees) = placement.cartes {
            ordre.truncate(gardees);
            cartes.truncate(gardees);
        }
        // Les mots devinés d'essai changent la vitesse : elle ne dit alors plus rien des cartes.
        let mesuree = demandees
            .as_ref()
            .filter(|_| essai == 0 && !(devine && automatique))
            .and_then(|cartes| self.mesuree(&contexte.reglage, cartes.len(), &placement));
        let siennes = demandees.clone().map(|mut cartes| {
            cartes.retain(|id| ordre.is_empty() || ordre.contains(id));
            cartes
        });
        let propose_dit = propose.map(|jetons| {
            Probleme::new(Code::MoteurContextePropose)
                .avec("contexte", milliers(f64::from(jetons)))
                .texte()
        });
        let port = port_libre().map_err(Probleme::interne)?;
        // Arrêté pendant que la carte était lue : rien n'est lancé derrière l'arrêt.
        if contexte.arret.est_annulee() {
            return Err(Probleme::new(Code::MoteurDemarrageInterrompu));
        }
        let cle = self.cle_du_programme();
        let couches = placement.couches_gpu.unwrap_or(lancement.couches_gpu);
        // Un modèle que Moodix compte l'a déjà dans son placement.
        if contexte.compte.is_none() && couches > 0 {
            let vues = if plusieurs {
                cartes.clone()
            } else {
                carte.map(EtatCarte::memoire).into_iter().collect()
            };
            let ordinaire = Ordinaire {
                fichiers: contexte.fichiers,
                mesure: compte_sur_une_carte(contexte),
                ou: if placement.ajuste {
                    Ou::Ajuste {
                        cartes: &vues,
                        marges: f64::from(1 + essai) + crans,
                    }
                } else {
                    Ou::Donne {
                        couches,
                        blocs: contexte.blocs,
                    }
                },
            };
            placement.args.extend(ordinaire.alleger(contexte.savoir, ram, essai));
        }
        // Allégé, son fichier se lit de deux façons : la plus rapide ici (lecture.rs). Relancé avec moins de place, ou privé d'une
        // carte par un autre programme, son temps ne se compare pas : comme avant.
        let comparable = contexte.directe && essai == 0 && placement.cartes.is_none() && occupee.is_none();
        let lecture = leger::mode(&mut placement.args).filter(|_| comparable).map(|mode| {
            let fichiers = contexte.fichiers - contexte.projecteur;
            let cle = json!(["lecture", contexte.modele, fichiers, lancement.moteur]).to_string();
            let facon = self.options.constats.facon_de_lire(&cle);
            if facon != Facon::Cache {
                *mode = leger::DIRECT.into();
            }
            (cle, facon)
        });
        let ouvert = self.ouvert(contexte, &placement, devine);
        if let Some(debuts) = &self.debuts {
            debuts.ouvrir(ouvert.as_ref().map(|ouvert| ouvert.modele.clone()));
        }
        let (entier_a_la_main, entier_si_dit) =
            entier_sur_sa_carte(contexte, couches, carte, prise, a_verifier, ajustable);
        let poids = self.poids(contexte, &placement);
        let vive = Vive::new(ram, poids.de(u64::from(lancement.contexte)));
        let reserve = (places > 1).then(|| places::total(lancement.contexte, places));
        self.reserve.ouvrir(reserve, poids, vive);
        let mut args = arguments(&Entrees {
            modele: &contexte.modele,
            port,
            cle: &cle,
            contexte: lancement.contexte,
            places,
            une_carte: cartes.len() < 2,
            couches_gpu: couches,
            threads: lancement.threads,
            threads_batch: lancement.threads_batch,
            projecteur: &lancement.projecteur,
            remplacement: &contexte.remplacement,
            placement: &placement,
            vive: vive.en_mio(),
        });
        args.extend(devineur.iter().flat_map(|devineur| devineur.args.iter().cloned()));
        if let Some(dossier) = self
            .reprise
            .as_ref()
            .filter(|_| ouvert.is_some())
            .and_then(Reprise::dossier)
        {
            args.extend(["--slot-save-path".to_string(), dossier.to_string_lossy().into_owned()]);
        }
        if crans > 0.0 && couches > 0 {
            self.ecrire(DIT_PLUS_DE_PLACE);
        }
        if !contexte.remplacement.is_empty() {
            self.ecrire(DIT_CORRIGE);
        }
        let nom = contexte
            .profil
            .as_ref()
            .map(|profil| profil.architecture.nom().to_string())
            .or_else(|| contexte.compte.as_ref().map(|compte| compte.architecture.clone()))
            .or_else(|| (!placement.dit.is_empty()).then(|| "Modèle".to_string()));
        if let Some(nom) = nom
            && !placement.dit.is_empty()
        {
            self.ecrire(&format!("{nom} : {}.", placement.dit));
        }
        let totales = if plusieurs {
            cartes.iter().map(|carte| carte.totale).collect()
        } else {
            carte.iter().map(|carte| carte.totale).collect()
        };
        let Ajustement {
            variables,
            prevu,
            en_partie,
        } = self
            .ajuster(
                contexte,
                &placement,
                &ordre,
                totales,
                essai,
                crans,
                devine.then_some(prise),
            )
            .await?;
        let lent = if occupee.is_some() {
            occupee.clone()
        } else {
            joindre([placement.avis.clone(), en_partie])
        };
        let avis = joindre([
            contexte.avis_moteur.clone(),
            sans_lui.clone(),
            lent.clone(),
            propose_dit.clone(),
        ])
        .unwrap_or_default();
        {
            let mut interieur = self.verrou();
            interieur.adresse = Some((port, cle));
            interieur.contexte = Some(lancement.contexte);
            interieur.ouvert = ouvert;
            interieur.pose = Some(Pose {
                cle: placee,
                cartes: siennes.clone(),
                entier: couches > 0 && (placement.entier || entier_a_la_main),
                reserve: couches > 0 && placement.hors.is_some(),
                couches_gpu: couches,
                fichiers: contexte.fichiers as u64,
            });
            interieur.avis.clone_from(&avis);
            interieur.carte_occupee.clone_from(&occupee);
            interieur.contexte_propose = propose;
            interieur.places = places;
            interieur.a_l_essai =
                places > 1 || devineur.is_some_and(|devineur| automatique || devineur.dflash.is_some());
            interieur.constat = Suivi::new(constat);
            interieur.constat.en_cours = EnCours::new(places);
            interieur.constat.sans_une_carte = placement.cartes.is_some();
            interieur.mesuree = mesuree;
            interieur.lecture = lecture;
            interieur.progression = None;
            interieur.entier_si_dit = None;
            interieur.partie_si_dit = None;
            interieur.a_l_etroit = None;
        }
        for avis in [&sans_lui, &lent, &propose_dit].into_iter().flatten() {
            if !avis.is_empty() {
                self.ecrire(avis);
            }
        }
        let depuis = self.verrou().ecrites;
        let mut commande = Commande::new(&lancement.moteur).arguments(&args);
        for (nom, valeur) in &variables {
            commande = commande.variable(nom, valeur);
        }
        let mut enfant = match processus::lancer(commande).await {
            Ok(enfant) => enfant,
            Err(erreur) => {
                let mut interieur = self.verrou();
                interieur.erreur = Probleme::new(Code::MoteurLancementImpossible)
                    .avec("cause", erreur)
                    .texte();
                if interieur.etat != EtatModele::Stopping {
                    interieur.etat = EtatModele::Error;
                }
                interieur.vision = false;
                drop(interieur);
                self.avertir();
                return Ok(None);
            }
        };
        let id = self.numeros.fetch_add(1, Ordering::Relaxed);
        let tuer = Annulation::new();
        {
            let mut interieur = self.verrou();
            interieur.enfant = Some((id, tuer.clone()));
            interieur.entier_si_dit = entier_si_dit.then_some(id);
            interieur.partie_si_dit = (ajustable && !prevu && !placement.entier && occupee.is_none()).then_some(id);
        }
        self.ecrire(DIT_CHARGEMENT);
        let mut lecteurs = Vec::new();
        if let Some(sortie) = enfant.sortie() {
            lecteurs.push(self.lire(sortie, id));
        }
        if let Some(erreurs) = enfant.erreurs() {
            lecteurs.push(self.lire(erreurs, id));
        }
        let moteur = self.clone();
        let (arret, vision) = (contexte.arret.clone(), !lancement.projecteur.is_empty());
        let pret = tuer.clone();
        let (fichier, programme) = (contexte.modele.clone(), lancement.moteur.clone());
        let (chat, a_la_main) = (lancement.chat && couches > 0, contexte.a_la_main().is_some());
        tokio::spawn(async move {
            if moteur.clone().attendre_pret(id, port, arret, pret, vision).await {
                let constat = moteur.verrou().constat.cle.clone();
                moteur.options.constats.ouvert(&constat, &fichier, &programme);
                if chat {
                    moteur.regarder_la_carte(id, siennes, a_la_main).await;
                }
            }
        });
        self.reserve.suivre(enfant.pid());
        // Sans le chargement allégé, le fichier est lu à travers la mémoire vive et cette lecture ne se compte pas : rien
        // ne dirait que le modèle a déjà pris la suite. Lu directement du disque, il se compte comme par le cache.
        let lecture_vue = args.iter().any(|arg| arg == "--load-mode");
        if let Some(suite) = placement
            .suite
            .clone()
            .filter(|_| veiller && couches > 0 && lecture_vue)
        {
            let lues = if ordre.is_empty() {
                vec![carte_donnee.clone()]
            } else {
                ordre.into_iter().map(Some).collect()
            };
            let (moteur, pid) = (self.clone(), enfant.pid());
            let tuer = tuer.clone();
            tokio::spawn(async move { moteur.veiller(id, pid, tuer, lues, Veille::new(suite)).await });
        }
        if let (Some(attendu), Some(carte)) = (placement.attendu.filter(|a| *a > 0.0), carte) {
            let moteur = self.clone();
            tokio::spawn(async move { moteur.suivre_chargement(id, carte.prise, attendu, carte_donnee).await });
        }
        self.avertir();
        Ok(Some(Lance {
            enfant,
            id,
            tuer,
            depuis,
            lecteurs,
            devine,
            places,
        }))
    }
}

/// Un port libre de cette machine, à donner à llama-server.
fn port_libre() -> std::io::Result<u16> {
    let ecoute = std::net::TcpListener::bind(("127.0.0.1", 0))?;
    Ok(ecoute.local_addr()?.port())
}
