//! Ce qui mène un tour : un passage au modèle après l'autre, jusqu'à une réponse sans appel. Une réponse ratée, coupée ou qui
//! tourne en rond se redemande ou s'arrête ici.

use std::time::Duration;

use serde_json::json;

use super::manque::Coupure;
use super::relais::{RelaisDuFil, garder_en_route};
use super::{Arret, Conduite, appel_ecrit, compaction, coupee, creation, en_rond, muet};
use crate::evenement::EvenementTour;
use crate::notes;
use crate::passage::{self, Manque, Raison};
use crate::tour::EtatTour;
use axolithe_agent::corps::PLAFOND_DES_LECTURES;
use axolithe_agent::reflexion::Reflexion;
use axolithe_core::file::{Place, Politique, Rang};
use axolithe_core::{Annulation, Code, Probleme};
use axolithe_store::etapes::Genre;

/// Les refus de suite pour trop de demandes après lesquels le tour s'arrête.
const TROP_MAX: u32 = 3;
/// Un sous-agent que le modèle n'accueille pas dans ce temps attend son tour, et le dit.
const ACCUEIL: Duration = Duration::from_millis(500);

/// Un refus d'un service distant pour trop de demandes à la fois (429). La limite d'un abonnement ChatGPT n'en est pas
/// un : elle dure des heures, et se dit tout de suite.
pub fn trop_de_demandes(probleme: &Probleme) -> bool {
    matches!(
        probleme.code,
        Code::ClaudeLimiteAtteinte | Code::ChatgptTropDeDemandes | Code::DistantLimiteAtteinte
    )
}

impl Conduite {
    /// La boucle de `sendMessage`, un passage au modèle à la fois.
    pub(super) async fn boucle(&mut self) -> Result<(), Arret> {
        let annulation = self.vivant.annulation.clone();
        self.ecrire(EtatTour::Contexte, None, false).await?;
        // Une création tient la carte du modèle : la réponse attend sa fin avant de le faire revenir.
        self.attendre_la_creation().await?;
        self.attendre_le_modele().await?;
        self.lire_l_agent().await;
        if let Some(depuis) = self.donnees().vu_depuis {
            let jusqu_a = self.donnees().message_le.unwrap_or_else(|| self.cree_le.clone());
            self.regard = self.regarder(&depuis, &jusqu_a).await;
        }
        loop {
            if annulation.est_annulee() {
                return Err(Arret::Arrete);
            }
            // Ce que l'utilisateur a écrit pendant la réponse part avant la prochaine réponse du modèle.
            self.livrer().await?;
            self.chercher_l_indice().await;
            if self.suite_a_taire() {
                self.silencieux = true;
            }
            // Le garde-fou d'un message qui ne finirait pas : passé chaque bloc de réponses, l'utilisateur dit s'il
            // faut continuer.
            if self.reponses_du_tour.compter() {
                self.continuer_ou_arreter().await?;
            }
            // Après une création, le modèle de chat revient de la carte (5 minutes au plus) ; pas revenu, le tour
            // finit là sans un mot, ses prises gardées.
            if self.apres_creation && !self.modele_revenu().await? {
                self.fin_discrete(false);
                return Ok(());
            }
            let compteurs = self.donnees().compteurs;
            let (fournisseur, vue) = self.services.modeles.actuel().await?;
            // Ce que l'allègement sait de cette conversation vaut pour ce modèle. Le moteur relit tout de toute façon
            // (rythme continu) : ce qui ne fait rien perdre est retiré avant chaque passage.
            self.suivi.pour(&vue.nom);
            self.rappeler(vue.fenetre).await;
            if self.suivi.continu() {
                self.nettoyer();
            }
            let distant = self.services.modeles.distant();
            let sans_reflexion = compteurs.sans_reflexion;
            let briefing = self.donnees().plan.is_some();
            let muet = self.silencieux || briefing || sans_reflexion;
            let reflechit = !muet && !distant && self.donnees().demande.thinking.reflechit();
            self.changer(|d| {
                d.dehors = vue.fournisseur.dehors().to_string();
                d.compteurs.sans_reflexion = false;
                d.texte.clear();
                d.raisonnement.clear();
            });
            // L'annonce d'une vidéo n'appelle rien : à un modèle local, ses outils restent écrits, sans qu'il puisse les
            // appeler. Retirés, la demande commence autrement : le moteur oublie la conversation, puis la relit en entier.
            let mut compteurs = compteurs;
            let annonce = self.donnees().plan.filter(|_| !distant);
            if let Some(plan) = &annonce {
                compteurs.outils = plan.outils;
                compteurs.lectures_coupees = plan.lectures_coupees;
            }
            // Une réflexion trop longue, redemandée : coupée pour de bon.
            let coupee = muet.then(|| {
                if sans_reflexion {
                    Reflexion::Aucune
                } else {
                    self.reflexion_muette(distant)
                }
            });
            let retenue = coupee == Some(Reflexion::Retenue);
            let mut demande = self.demande_au_modele(&compteurs, coupee, distant);
            if let Some(regard) = &self.regard {
                regard.poser(&mut demande, vue.vision && vue.copies);
            }
            // Les images que le modèle peut encore aller chercher dans ce message : autant que la place sous le seuil
            // de l'allègement en laisse.
            if let Some(objet) = demande.as_object_mut() {
                let plafond = self.plafond_des_lectures(&compteurs, self.budget(&vue));
                objet.insert(PLAFOND_DES_LECTURES.into(), json!(plafond));
            }
            if annonce.is_some() {
                demande[crate::passage::SANS_APPEL] = json!(true);
            }
            let catalogue = self.services.modeles.catalogue().await?;
            // Une création a pris la carte du modèle depuis le passage d'avant : la réponse attend qu'elle la rende.
            self.attendre_la_creation().await?;
            self.ecrire(EtatTour::Modele, None, false).await?;
            let place = self.prendre_sa_place().await?;
            // Sa place venue juste après une création qui a pris la carte : le modèle revient d'abord.
            self.modele_rendu().await?;
            // Ce qui est arrivé pendant ces attentes se lit aussi.
            self.dire_les_resultats(&mut demande);
            let mut lectures = compteurs.lectures_comptees;
            let mut repete = compteurs.repete.clone();
            let passage_seul = muet::ArretDuPassage::du_tour(&annulation);
            let mut relais = RelaisDuFil {
                fil: self.services.fil.clone(),
                id: self.vivant.id.clone(),
                conversation: self.vivant.conversation.clone(),
                vivant: self.vivant.clone(),
                vitesses: self.vitesses.clone(),
                reflexion: None,
                reflexion_finie: None,
                ecriture: appel_ecrit::Ecriture::new(self.agent.clone()),
                retenue: retenue.then(|| (muet::Retenue::default(), passage_seul.arret.clone())),
                en_rond: reflechit.then(|| (en_rond::EnRond::default(), passage_seul.arret.clone())),
                sans_fin: (en_rond::EnRond::default(), passage_seul.arret.clone()),
                parametres: Default::default(),
            };
            self.vitesses
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .nouveau_passage();
            let arret = annulation.clone();
            let place_arret = place.annulation().clone();
            let suivi = tokio::spawn(async move {
                place_arret.annulee().await;
                arret.annuler();
            });
            // Ce que le modèle a écrit jusque-là est gardé toutes les deux secondes (la page le gardait ainsi) : le
            // serveur coupé net, la reprise le retrouve dans la ligne du tour.
            let assez = Annulation::new();
            let garde = tokio::spawn(garder_en_route(
                self.services.clone(),
                self.vivant.clone(),
                self.cree_le.clone(),
                assez.clone(),
            ));
            // La taille de la demande est contrôlée avant qu'elle parte, quand la fenêtre du modèle est connue.
            let budget = self.budget(&vue);
            let controle = budget.filter(|_| !self.sans_controle).map(|budget| passage::Controle {
                suivi: &self.suivi,
                seuil: budget.seuil,
            });
            self.sans_controle = false;
            let resultat = passage::passer(
                passage::Entree {
                    base: &self.services.base,
                    donnees: &self.services.donnees,
                    session: &self.services.session,
                    historique: self.historique,
                    demande,
                    vue: &vue,
                    catalogue: &catalogue,
                    fournisseur: fournisseur.as_ref(),
                    creations: self.services.creations.as_ref(),
                    tours: self.services.creations.tours(&self.vivant.id),
                    lectures: &mut lectures,
                    case: place.case(),
                    annulation: passage_seul.arret.clone(),
                    agent: self.agent.as_deref(),
                    repete: &mut repete,
                    controle,
                },
                &mut relais,
            )
            .await;
            suivi.abort();
            assez.annuler();
            let _ = garde.await;
            drop(place);
            // Une réflexion que ses mots n'ont pas finie (un appel aussitôt, la fin) finit avec le passage. Elle reste
            // une étape quoi que devienne ce passage : gardé, redemandé ou sans un mot, il a pris ce temps.
            self.vivant.etape_finie(None);
            self.reflexion = relais.reflexion.map(|depuis| {
                let secondes = relais.reflexion_finie.unwrap_or_else(|| depuis.elapsed().as_secs_f64());
                // Comme la page la comptait (reflection.mjs) : en secondes entières, une au moins.
                secondes.round().max(1.0)
            });
            // La cadence du modèle distant : une case de moins à chaque refus pour trop de demandes, une de plus après
            // assez de réponses (axolithe_distants::cadence).
            match &resultat {
                Ok(_) => {
                    self.trop = 0;
                    self.services.modeles.reponse_reussie();
                }
                Err(probleme) if trop_de_demandes(probleme) => self.services.modeles.trop_de_demandes(),
                Err(_) => {}
            }
            if relais.a_deborde() && !annulation.est_annulee() {
                self.ne_plus_retenir();
                continue;
            }
            // Finie d'elle-même au même instant, sa réponse vaut.
            if relais.tourne_en_rond() && resultat.is_err() && !annulation.est_annulee() {
                tracing::warn!(
                    "Réflexion qui tourne en rond dans la conversation {} : la réponse est redemandée sans réflexion.",
                    self.vivant.conversation
                );
                self.redemander_sans_reflexion(notes::REFLEXION_EN_ROND);
                continue;
            }
            if relais.sans_fin() && resultat.is_err() && !annulation.est_annulee() {
                tracing::warn!(
                    "Réponse arrêtée dans la conversation {} : le modèle n'écrivait plus qu'un même motif, sans fin.",
                    self.vivant.conversation
                );
                if self.silencieux {
                    self.se_taire();
                    return Ok(());
                }
                return Err(Probleme::new(Code::BoucleErreurInattendue).into());
            }
            let coupee_en_route = resultat.as_ref().is_err_and(|probleme| {
                matches!(
                    probleme.code,
                    Code::BoucleConnexionCoupee | Code::BoucleConnexionInterrompue
                )
            });
            if coupee_en_route
                && !distant
                && !annulation.est_annulee()
                && self.services.modeles.tombe_en_devinant().await
            {
                self.refaire_sans_deviner(sans_reflexion).await?;
                continue;
            }
            let mut sortie = match resultat {
                Ok(sortie) => sortie,
                Err(_) if annulation.est_annulee() => return Err(Arret::Arrete),
                // Trop de demandes à la fois pour le service : la même réponse est redemandée un peu plus tard, avec
                // une case de moins ; refusée encore après trois essais, le tour s'arrête et le dit.
                Err(probleme) if trop_de_demandes(&probleme) && self.trop < TROP_MAX => {
                    tracing::warn!("Trop de demandes au modèle : {}", probleme.texte());
                    self.trop += 1;
                    self.reponses_du_tour.rendre();
                    // Refusée après ses premiers mots (ChatGPT le dit dans son flux) : ils ne se répètent pas.
                    let donnees = self.donnees();
                    if !(donnees.texte.is_empty() && donnees.raisonnement.is_empty()) {
                        self.changer(|d| {
                            d.texte.clear();
                            d.raisonnement.clear();
                        });
                        self.publier(EvenementTour::Redemande { note: String::new() });
                    }
                    tokio::select! {
                        () = tokio::time::sleep(self.services.modeles.attente_apres_trop() * self.trop) => {}
                        () = annulation.annulee() => return Err(Arret::Arrete),
                    }
                    continue;
                }
                // Le modèle dit que la demande ne tient pas dans sa fenêtre : un allègement forcé, une fois, puis
                // un nouvel essai ; refusée de nouveau, ou rien à alléger, le tour s'arrête et le dit.
                Err(probleme) if crate::compaction::depassement::depasse(&probleme) => {
                    tracing::warn!("Contexte dépassé : {}", probleme.texte());
                    self.reponses_du_tour.rendre();
                    // La même demande repart : sans réflexion si elle lui avait été retirée.
                    self.changer(|d| d.compteurs.sans_reflexion = sans_reflexion);
                    // Les copies jointes d'office partent les premières : la conversation n'y perd rien.
                    if self.regard.take().is_some() {
                        continue;
                    }
                    if self.force
                        || !self
                            .alleger_de_force(
                                budget,
                                &compaction::Modele {
                                    fournisseur: fournisseur.as_ref(),
                                    vue: &vue,
                                    catalogue: &catalogue,
                                    resumer: false,
                                },
                            )
                            .await?
                    {
                        self.trop_petit = Some((vue.fenetre, self.services.modeles.contexte_max().await));
                        return Err(Probleme::new(Code::CompactionImpossible).into());
                    }
                    self.force = true;
                    continue;
                }
                Err(probleme) => {
                    // Le texte reçu jusque-là reste (la page le gardait), la ligne dit l'erreur.
                    return Err(Arret::Probleme {
                        probleme,
                        modele_absent: false,
                    });
                }
            };
            // La demande dépassait le seuil, elle n'est pas partie : la conversation est allégée, puis le passage
            // recommence (il ne compte pas dans la limite des réponses).
            if let Some(taille) = sortie.trop_plein {
                self.reponses_du_tour.rendre();
                self.changer(|d| d.compteurs.sans_reflexion = sans_reflexion);
                self.suivi.fixe_vu(sortie.fixe_estime);
                if let Some(budget) = self.budget(&vue) {
                    self.alleger(
                        taille,
                        budget,
                        &compaction::Modele {
                            fournisseur: fournisseur.as_ref(),
                            vue: &vue,
                            catalogue: &catalogue,
                            resumer: true,
                        },
                    )
                    .await?;
                }
                continue;
            }
            self.force = false;
            self.manques.repondu();
            self.envoyes_depuis = self.envoyes_depuis.map(|n| n + 1);
            self.suivi
                .passage(sortie.estime, sortie.fixe_estime, sortie.mesure.entree);
            self.corriger_le_compact(sortie.mesure.entree);
            self.suivi.cache(
                std::mem::take(&mut sortie.empreintes),
                sortie.mesure.entree,
                sortie.mesure.repris,
            );
            self.garder_le_suivi();
            tracing::info!(
                "Contexte, passage {} de la conversation {} : {}",
                self.reponses_du_tour.faites(),
                self.vivant.conversation,
                sortie.mesure.ligne()
            );
            self.changer(|d| {
                d.compteurs.lectures_comptees = lectures;
                d.compteurs.repete = repete;
                d.texte = sortie.texte.clone();
                d.raisonnement = sortie.raisonnement.clone();
            });
            if !sortie.retirees.is_empty() {
                self.publier(EvenementTour::ReferencesRetirees {
                    references: sortie.retirees.clone(),
                });
            }
            // Un appel manqué se redemande au modèle de cet ordinateur : une réponse d'un service en ligne se paie, et son
            // erreur se dit tout de suite.
            let reprend = !distant && !self.silencieux && !briefing;
            // Un appel coupé par la longueur maximale : rien n'en est lancé ni gardé.
            if let Some(Manque {
                outil,
                raison: Raison::Coupe,
            }) = &sortie.manque
            {
                let explique = reprend
                    && self
                        .manques
                        .coupure(&Coupure::Appel(outil.as_deref()), sortie.mesure.sortie);
                if reflechit && !compteurs.redemande {
                    self.redemander_sans_reflexion(notes::REFLEXION_TROP_LONGUE);
                    continue;
                }
                // Le contexte était plein : une fois, la conversation est allégée, et la même réponse redemandée avec la place
                // rendue.
                if coupee::contexte_plein(&vue, sortie.mesure.sortie)
                    && !std::mem::replace(&mut self.allegee_pour_finir, true)
                    && self
                        .alleger_de_force(
                            budget,
                            &compaction::Modele {
                                fournisseur: fournisseur.as_ref(),
                                vue: &vue,
                                catalogue: &catalogue,
                                resumer: false,
                            },
                        )
                        .await?
                {
                    self.reponses_du_tour.rendre();
                    let note = axolithe_core::textes::texte(Code::BoucleContextePlein, &[]);
                    self.redemander(&note, self.donnees().compteurs.redemande);
                    continue;
                }
                if explique {
                    self.redemander("", self.donnees().compteurs.redemande);
                    continue;
                }
                return Err(coupee::appel(&vue, sortie.mesure.sortie).into());
            }
            // Un appel que rien n'a pu lire : le modèle apprend pourquoi et recommence.
            let mut perdu = false;
            if let Some(manque) = sortie.manque.take() {
                if reprend && self.manques.illisible(manque.outil.as_deref()) {
                    self.redemander("", sans_reflexion);
                    continue;
                }
                if let Raison::Illisible(code) = manque.raison {
                    return Err(Probleme::new(code).into());
                }
                perdu = true;
            } else {
                self.manques.lisible();
            }
            if sortie.coupe && !briefing {
                if sortie.demande.is_none() && (perdu || sortie.texte.is_empty()) {
                    let dit = if compteurs.outils && compteurs.creations {
                        notes::OUTIL_PAS_LANCE
                    } else {
                        notes::PLUS_DE_GENERATION
                    };
                    sortie.texte = format!("{}\n\n{dit}", sortie.texte).trim_start().into();
                }
                self.changer(|d| d.texte = sortie.texte.clone());
                self.publier(EvenementTour::Texte {
                    texte: sortie.texte.clone(),
                });
            }
            if self.silencieux && sortie.demande.is_none() {
                self.se_taire();
                return Ok(());
            }
            // Une annonce vide sous un budget nul : ce modèle s'arrête là au lieu de répondre.
            if retenue && !self.silencieux && sortie.demande.is_none() && sortie.texte.trim().is_empty() {
                self.ne_plus_retenir();
                continue;
            }
            self.silencieux = false;
            self.garder_les_analyses(&sortie).await;
            // Axolithe vient de dire ce que sera la vidéo qu'il propose : ses mots rejoignent l'appel, la carte vient.
            if sortie.demande.is_none()
                && let Some(plan) = self.donnees().plan
            {
                self.changer(|d| d.plan = None);
                let demande = self.apres_le_plan(plan, &sortie.texte).await?;
                match self.creer(demande).await? {
                    creation::Apres::Suite => continue,
                    creation::Apres::Fin => return Ok(()),
                }
            }
            let seulement_reflechi =
                sortie.fin == "length" && sortie.texte.trim().is_empty() && !sortie.raisonnement.trim().is_empty();
            if sortie.demande.is_none() && reflechit && !compteurs.redemande && !sortie.coupe && seulement_reflechi {
                self.manques.coupure(&Coupure::Reflexion, sortie.mesure.sortie);
                self.redemander_sans_reflexion(notes::REFLEXION_TROP_LONGUE);
                continue;
            }
            let Some(demande) = sortie.demande.take() else {
                let redemande = self.donnees().compteurs.redemande;
                let note = if sortie.fin == "length" {
                    coupee::reponse(&vue, sortie.mesure.sortie).texte()
                } else if redemande {
                    notes::SANS_REFLEXION.to_string()
                } else {
                    String::new()
                };
                self.changer(|d| d.note = note.clone());
                // Un message écrit à un sous-agent pendant ses derniers mots : son rapport est gardé, et il répond
                // encore.
                if let Some(famille) = self.famille.clone()
                    && !self.clore().await
                {
                    famille
                        .rapports
                        .lock()
                        .unwrap_or_else(std::sync::PoisonError::into_inner)
                        .push(sortie.texte.trim().to_string());
                    self.garder_la_reponse(&sortie, Vec::new());
                    self.vue_suivante(EtatTour::Contexte).await?;
                    continue;
                }
                self.publier(EvenementTour::FinDeReponse {
                    note,
                    fin: sortie.fin.clone(),
                });
                return Ok(());
            };
            self.allegee_pour_finir = false;
            if self.redemandee() {
                self.changer(|d| d.note.clear());
            }
            // L'appel écrit dans la conversation, avant tout effet ; la réflexion est finie.
            // Un outil non offert n'est pas gardé comme un appel : sa réponse reste, sans appel.
            self.montrer_la_suite().await?;
            self.garder_la_reponse(&sortie, demande.appels());
            self.ecrire(EtatTour::Outil, None, true).await?;
            self.publier(EvenementTour::Appel {
                demande: demande.json(),
            });
            if let creation::Apres::Fin = self.faire_la_demande(demande).await? {
                return Ok(());
            }
        }
    }

    /// Sa place attendue derrière la réponse d'une autre conversation : « Arrêter » la quitte aussitôt. Pas libre tout de suite, l'étape
    /// le dit (« Attend · son tour ») : la page le montre sur le bloc d'un sous-agent.
    async fn prendre_sa_place(&mut self) -> Result<Place, Arret> {
        let annulation = self.vivant.annulation.clone();
        let demande_de_place = self.demande_de_place();
        let (modeles, conversation) = (self.services.modeles.clone(), self.vivant.conversation.clone());
        // Un sous-agent n'attend pas la mémoire en tenant une case : d'autres en ont besoin pour finir.
        let enfant = self.vivant.parent().is_some();
        let accueilli = async || {
            let accueil = modeles.accueillir(&conversation, &annulation);
            !enfant || tokio::time::timeout(ACCUEIL, accueil).await.is_ok()
        };
        let libre = if accueilli().await {
            let demande = demande_de_place.clone();
            self.services.file.prendre(demande, Politique::SiLibre).await.ok()
        } else {
            None
        };
        match libre {
            Some(place) => Ok(place),
            None => {
                self.vivant.etape_commence(
                    Genre::Attend,
                    &axolithe_core::textes::texte(Code::BoucleAttendSonTour, &[]),
                );
                self.ecrire(EtatTour::Modele, None, false).await?;
                let file = self.services.file.clone();
                let attendre = async {
                    loop {
                        if enfant {
                            modeles.accueillir(&conversation, &annulation).await;
                        }
                        let prise = file.prendre(demande_de_place.clone(), Politique::Attendre).await;
                        // La mémoire a pu se remplir pendant qu'il attendait la case : il la rend.
                        if prise.is_err() || accueilli().await {
                            return prise;
                        }
                    }
                };
                let prise = tokio::select! {
                    prise = attendre => prise.map_err(|_| Arret::Arrete),
                    () = annulation.annulee() => Err(Arret::Arrete),
                };
                self.vivant.etape_finie(None);
                let prise = prise?;
                // La page garde ce qu'on lui a dit en dernier : elle apprend que l'attente est finie dès que la place
                // est prise, sans attendre les premiers mots du modèle.
                self.ecrire(EtatTour::Modele, None, false).await?;
                Ok(prise)
            }
        }
    }

    /// Sa place pour demander quelque chose au modèle. Un sous-agent passe après ce que l'utilisateur attend, que la réponse
    /// qui l'a lancé dure encore ou non ; chacun retrouve la case où sa conversation est déjà lue.
    pub(super) fn demande_de_place(&self) -> axolithe_core::file::Demande {
        let lieux = self.services.modeles.lieux_d_une_reponse();
        let rang = match self.vivant.parent() {
            Some(_) => Rang::Agent,
            None => Rang::Utilisateur,
        };
        axolithe_core::file::Demande::new(axolithe_core::file::Genre::ReponseChat, &lieux, true)
            .de_rang(rang)
            .de(&self.vivant.conversation)
    }

    /// La note dit que la réponse d'avant est redemandée.
    fn redemandee(&self) -> bool {
        let note = self.donnees().note;
        [notes::REFLEXION_TROP_LONGUE, notes::REFLEXION_EN_ROND].contains(&note.as_str())
            || note == axolithe_core::textes::texte(Code::BoucleContextePlein, &[])
    }

    /// La réponse refaite sans réflexion, une fois par tour.
    fn redemander_sans_reflexion(&self, note: &str) {
        self.changer(|d| d.compteurs.redemande = true);
        self.redemander(note, true);
    }

    /// Un passage qui ne pouvait qu'enchaîner un outil n'en a appelé aucun : rien de ce qu'il a écrit ne reste.
    fn se_taire(&self) {
        self.changer(|d| {
            d.texte.clear();
            d.raisonnement.clear();
        });
        self.publier(EvenementTour::Silence {});
    }
}
