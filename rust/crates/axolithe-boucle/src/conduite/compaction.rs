//! L'allègement du contexte pendant un tour : la demande du prochain passage dépassait le seuil (`passage::Controle`),
//! la conversation est allégée (`axolithe_agent::compaction::alleger`), ses marques sont posées et gardées avec elle,
//! une étape le dit dans la réflexion, puis le passage recommence. La conversation gardée et l'écran ne perdent rien.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use axolithe_agent::compaction::alleger::{self, Allegement};
use axolithe_agent::compaction::budget::{self, Budget};
use axolithe_agent::compaction::estimation::{self, OCTETS_PAR_JETON};
use axolithe_agent::compaction::groupes::de_l_utilisateur;
use axolithe_agent::compaction::suivi::Suivi;
use axolithe_agent::compaction::{cadre, niveau_quatre, resume, vue};
use axolithe_agent::reflexion::Reflexion;
use axolithe_store::allege::Allege;
use axolithe_store::compact::Compact;
use axolithe_store::etapes::Genre;
use axolithe_store::taches::{self, Tache};
use serde_json::{Value, json};

use super::muet::Retenue;
use super::{Arret, Conduite};
use crate::compaction::bloc;
use crate::contexte::{CatalogueDuChat, VueDuModele};
use crate::evenement::EvenementTour;
use crate::passage;
use crate::tour::EtatTour;
use axolithe_core::file::{Case, Politique};
use axolithe_distants::{Demande as DemandeAuModele, Fournisseur, Morceau, Reponse};
use futures_util::StreamExt;

/// Les conversations suivies, sous-agents compris ; au-delà, tout est oublié : la réponse suivante le réapprend.
const CONVERSATIONS: usize = 256;

/// Ce que l'allègement a appris de chaque conversation (le facteur qui corrige l'estimation, le rythme), gardé d'un
/// message à l'autre tant que l'application tourne.
#[derive(Clone, Default)]
pub struct Suivis(Arc<Mutex<HashMap<String, Suivi>>>);

impl Suivis {
    /// Le suivi de `conversation` ; neuf s'il n'y en a pas.
    pub fn lire(&self, conversation: &str) -> Suivi {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .get(conversation)
            .cloned()
            .unwrap_or_default()
    }

    fn garder(&self, conversation: &str, suivi: &Suivi) {
        let mut suivis = self.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if suivis.len() >= CONVERSATIONS && !suivis.contains_key(conversation) {
            suivis.clear();
        }
        suivis.insert(conversation.to_string(), suivi.clone());
    }
}

impl Conduite {
    /// Le suivi de la conversation, gardé pour le message suivant.
    pub(super) fn garder_le_suivi(&self) {
        self.suivis.garder(&self.vivant.conversation, &self.suivi);
    }

    /// Le rythme continu (le moteur relit tout de toute façon) : le niveau 1, ce qui ne perd rien, appliqué avant
    /// chaque passage. Pas d'étape à chaque fois : compté dans le journal et dans l'étape « Allège » suivante.
    pub(super) fn nettoyer(&mut self) {
        let fait = alleger::sans_perte(&self.messages);
        if fait.marques.is_empty() {
            return;
        }
        for (rang, marque) in &fait.marques {
            if let Some(message) = self.messages.get_mut(*rang).and_then(|m| m.as_object_mut()) {
                message.insert(axolithe_store::allege::CHAMP.into(), marque.json());
            }
        }
        self.nettoyes.0 += fait.lectures;
        self.nettoyes.1 += fait.images;
        tracing::info!(
            "Contexte de la conversation {} : le moteur relit tout, {} lecture(s) et {} image(s) retirées en passant.",
            self.vivant.conversation,
            fait.lectures,
            fait.images
        );
    }

    /// Le budget du contexte pour ce modèle ; rien quand sa fenêtre n'est pas connue.
    pub(super) fn budget(&self, vue: &VueDuModele) -> Option<Budget> {
        let fenetre = vue.fenetre?;
        let sortie = vue.sortie.gardee(vue.fenetre);
        // La place d'un résumé : sa consigne, et sa plus grande taille (comptée par le budget).
        let consigne = resume::CONSIGNE.len() as u64 / OCTETS_PAR_JETON;
        budget::calculer(&self.suivi.connu(Some(fenetre), sortie, consigne))
    }

    /// Les outils dont un vieux résultat peut partir : ceux de l'agent, jamais le plan.
    fn effacables(&self) -> Vec<String> {
        match self.agent.as_ref().filter(|_| self.agent_allume()) {
            Some(boite) => boite
                .outils()
                .iter()
                .map(|outil| outil.spec().nom.clone())
                // Ni le plan, ni le rapport d'un sous-agent : le relire voudrait relancer tout son travail.
                .filter(|nom| nom != axolithe_outils::plan::NOM && nom != axolithe_outils::sous_agent::NOM)
                .collect(),
            // La capacité Agent éteinte pour ce tour, la conversation garde peut-être leurs appels.
            None => axolithe_outils::NOMS
                .iter()
                .chain([&axolithe_outils::anciennes::NOM])
                .map(|nom| (*nom).to_string())
                .collect(),
        }
    }

    /// Le modèle a refusé la demande (« contexte dépassé ») : un allègement forcé. Fenêtre connue, la demande la
    /// dépassait au moins ; inconnue, la cible est la moitié de la demande. Rend s'il a pu alléger.
    pub(super) async fn alleger_de_force(
        &mut self,
        budget: Option<Budget>,
        modele: &Modele<'_>,
    ) -> Result<bool, Arret> {
        let suivi = self.suivi.connu(None, 0, 0);
        let estimee = self.suivi.corrige(estimation::messages(&vue::vue(&self.messages))) + suivi.fixe;
        let taille = budget.map_or(estimee, |budget| estimee.max(budget.place + 1));
        let budget = budget.unwrap_or_else(|| Budget::force(taille, suivi.fixe));
        // La demande vient d'être refusée : un résumé demandé au modèle le serait aussi, le cadre seul sert.
        let sans_resume = Modele {
            resumer: false,
            ..*modele
        };
        self.alleger(taille, budget, &sans_resume).await
    }

    /// Allège la conversation : la demande faisait `taille` jetons, au-delà du seuil de `budget`. Rend s'il y avait
    /// quelque chose à alléger. Tant qu'un allègement retire quelque chose, le tour avance (chaque boucle contient un
    /// vrai passage du modèle, et la limite des réponses borne le tout) ; deux allègements à un passage d'écart sont
    /// seulement notés au journal (une petite fenêtre, de gros passages).
    pub(super) async fn alleger(&mut self, taille: u64, budget: Budget, modele: &Modele<'_>) -> Result<bool, Arret> {
        if matches!(self.envoyes_depuis, Some(envoyes) if envoyes <= 1) {
            tracing::warn!(
                "Contexte de la conversation {} : plein de nouveau en un passage (fenêtre petite pour ces passages).",
                self.vivant.conversation
            );
        }
        self.vivant.etape_commence(Genre::Allege, "");
        let effacables = self.effacables();
        let suivi = self.suivi.clone();
        let corrige = |jetons: u64| suivi.corrige(jetons);
        let messages = self.messages.clone();
        // Les marques des niveaux 1 à 3, posées sur une copie : le résumé (niveau 4) se décide sur ce qu'elle devient.
        let marquer = |travail: bool| {
            let fait = alleger::alleger(&alleger::Entree {
                messages: &messages,
                taille,
                cible: budget.cible,
                effacables: &effacables,
                corrige: &corrige,
                reflexions: modele.vue.local,
                travail,
            });
            let mut marquees = messages.clone();
            for (rang, marque) in &fait.marques {
                if let Some(message) = marquees.get_mut(*rang).and_then(|m| m.as_object_mut()) {
                    message.insert(axolithe_store::allege::CHAMP.into(), marque.json());
                }
            }
            (fait, marquees)
        };
        let (mut fait, mut marquees) = marquer(!modele.resumer);
        let mut texte = None;
        if modele.resumer && fait.apres > budget.cible {
            texte = self
                .ecrire_un_resume(&marquees, &budget, taille, &fait, modele, &suivi)
                .await;
            // Pas de résumé : le travail en cours s'allège comme le reste.
            if texte.is_none() && !self.vivant.annulation.est_annulee() {
                (fait, marquees) = marquer(true);
            }
        }
        if fait.apres > budget.cible
            && let Some(apres) = self.resumer_le_debut(&mut marquees, &budget, texte.as_deref(), modele, &suivi)
        {
            fait.apres = apres;
            fait.resume = true;
        }
        if fait.vide() && !fait.resume {
            // Rien à retirer : la demande part telle quelle.
            self.vivant.etape_oubliee();
            self.sans_controle = true;
            tracing::info!(
                "Contexte de la conversation {} : {taille} jetons, au-delà du seuil {}, et rien à alléger.",
                self.vivant.conversation,
                budget.seuil
            );
            return Ok(false);
        }
        self.messages = marquees;
        self.envoyes_depuis = Some(0);
        // Ce que le rythme continu a retiré depuis la dernière étape est dit avec celle-ci.
        fait.lectures += self.nettoyes.0;
        fait.images += self.nettoyes.1;
        self.nettoyes = (0, 0);
        self.garder_le_suivi();
        // Le bloc « Compact » : ce qui a été gardé et retiré, la taille d'après (estimée, puis corrigée par le compte du
        // passage suivant), la fenêtre quand elle est connue.
        let ligne = bloc::ligne(taille, Some(fait.apres));
        let rubriques = texte.as_deref().map(resume::rubriques).unwrap_or_default();
        let compact = Compact {
            avant: taille,
            apres: Some(fait.apres),
            sur: None,
            fenetre: modele.vue.fenetre,
            gardes: bloc::gardes(&self.messages, !self.plan_en_cours().is_empty(), &rubriques),
            retires: bloc::retires(&fait),
            resume: texte,
        };
        self.vivant.etape_detail(&ligne, compact);
        self.vivant.etape_finie(None);
        self.compact_a_corriger = true;
        tracing::info!(
            "Contexte de la conversation {} allégé (seuil {}, cible {}) : {ligne}",
            self.vivant.conversation,
            budget.seuil,
            budget.cible
        );
        self.ecrire(EtatTour::Modele, None, true).await?;
        if fait.resume {
            self.redire(modele.vue.fenetre).await;
        }
        Ok(true)
    }

    /// Le plan en cours : celui de ce tour, sinon le dernier gardé dans la conversation.
    fn plan_en_cours(&self) -> Vec<Tache> {
        let du_tour = taches::lire(&Value::Array(self.donnees().taches));
        if !du_tour.is_empty() {
            return du_tour;
        }
        crate::taches::dernier(&self.messages)
    }

    /// Où un résumé couperait `marquees` ; avec la part des messages de l'utilisateur et la place de la suite, en jetons.
    /// Rien quand il n'y a rien de nouveau à résumer.
    fn ou_couper(marquees: &[Value], budget: &Budget, suivi: &Suivi) -> Option<(usize, u64, u64)> {
        // Les messages de l'utilisateur ont un quart de la place ; le résumé, sa plus grande taille ; la suite, le reste.
        let part = budget.cible.saturating_sub(suivi.fixe()) / 4;
        let place = budget.cible.saturating_sub(suivi.fixe() + budget.resume_max + part);
        let debut = niveau_quatre::coupe(marquees, place, &|jetons| suivi.corrige(jetons))?;
        Some((debut, part, place))
    }

    /// Le texte d'un résumé du début de `marquees`, écrit par le modèle ; rien quand il n'y a rien de nouveau à résumer, ou
    /// pas la place de le lui demander. Pendant qu'il écrit, le bloc « Compact » est en cours : la taille d'avant seule, ce
    /// qui est gardé à coup sûr, puis ses rubriques.
    async fn ecrire_un_resume(
        &mut self,
        marquees: &[Value],
        budget: &Budget,
        taille: u64,
        fait: &Allegement,
        modele: &Modele<'_>,
        suivi: &Suivi,
    ) -> Option<String> {
        let corrige = |jetons: u64| suivi.corrige(jetons);
        let fixe = suivi.fixe();
        let (debut, ..) = Self::ou_couper(marquees, budget, suivi)?;
        // Demandé sur la demande du passage d'avant (tout ce qui précède le passage en cours :
        // le moteur l'a déjà lue), sa consigne à la fin ; seulement si elle, la consigne et la réponse tiennent dans sa
        // fenêtre.
        let avant = axolithe_agent::compaction::groupes::passage_en_cours(&self.messages);
        let lue = fixe + corrige(estimation::messages(&vue::vue(&self.messages[..avant])));
        let consigne = corrige(resume::CONSIGNE.len() as u64 / OCTETS_PAR_JETON);
        if avant == 0 || lue + consigne + budget.resume_max > budget.place {
            return None;
        }
        let plan = !self.plan_en_cours().is_empty();
        let en_cours = Compact {
            avant: taille,
            apres: None,
            sur: Some(fixe + corrige(estimation::messages(&vue::vue(&marquees[debut..])))),
            fenetre: modele.vue.fenetre,
            gardes: bloc::gardes(marquees, plan, &[]),
            retires: bloc::retires(&Allegement {
                resume: true,
                ..fait.clone()
            }),
            resume: None,
        };
        let apercu = Apercu {
            messages: marquees.to_vec(),
            plan,
            compact: en_cours,
        };
        self.montrer_le_compact(&apercu.compact);
        self.demander_un_resume(modele, avant, budget.resume_max, &apercu).await
    }

    /// Le niveau 4 : le début de `marquees` remplacé par un résumé, posé sur le premier message gardé : le cadre
    /// qu'Axolithe recopie, et le `texte` que le modèle a écrit, s'il y en a un. Rend la taille attendue après ; rien quand il
    /// n'y a rien de nouveau à résumer, ou arrêté en route.
    fn resumer_le_debut(
        &self,
        marquees: &mut [Value],
        budget: &Budget,
        texte: Option<&str>,
        modele: &Modele<'_>,
        suivi: &Suivi,
    ) -> Option<u64> {
        let corrige = |jetons: u64| suivi.corrige(jetons);
        let (debut, part, place) = Self::ou_couper(marquees, budget, suivi)?;
        let octets = usize::try_from(part.saturating_mul(OCTETS_PAR_JETON)).unwrap_or(usize::MAX);
        let octets = octets.min(cadre::PART_MAX);
        // Arrêté par l'utilisateur, il n'y a plus de réponse à qui faire de la place : le début reste entier, et le message
        // suivant demandera ce résumé.
        if self.vivant.annulation.est_annulee() {
            return None;
        }
        // Raté ou vide : le résumé d'avant reste.
        let garde = texte
            .map(str::to_string)
            .or_else(|| cadre::resume_d_avant(&marquees[..debut]));
        let (tete, suite) = marquees.split_at(debut);
        let attend = !suite.iter().any(de_l_utilisateur);
        let bloc = cadre::bloc(tete, &self.plan_en_cours(), garde.as_deref(), octets, attend);
        // Ses vieilles images prenaient toute la place d'une petite fenêtre, et chaque passage demandait un résumé de plus. Un
        // modèle qui ne les voit pas ne les reçoit pas : rien n'est retiré pour lui.
        let image = corrige(estimation::JETONS_PAR_IMAGE);
        let images = modele
            .vue
            .vision
            .then(|| niveau_quatre::images_gardees(tete, place / 2, image, attend));
        let message = marquees.get_mut(debut)?;
        let marque = Allege {
            resume: Some(bloc),
            images: images.flatten(),
            ..Allege::de(message)
        };
        message
            .as_object_mut()?
            .insert(axolithe_store::allege::CHAMP.into(), marque.json());
        Some(suivi.fixe() + corrige(estimation::messages(&vue::vue(marquees))))
    }

    /// Le texte du résumé, demandé au modèle sur la conversation telle qu'il vient de la lire, la consigne à la fin,
    /// sans réflexion. Rien quand il ne répond pas, répond vide, est coupé ou appelle un outil : le cadre seul sert
    /// alors, et la tâche continue. Rien non plus quand l'utilisateur arrête.
    async fn demander_un_resume(
        &mut self,
        modele: &Modele<'_>,
        avant: usize,
        sortie_max: u64,
        apercu: &Apercu,
    ) -> Option<String> {
        let retenue = !self.suivi.reflechit_quand_meme;
        let lu = self.lire_un_resume(modele, avant, sortie_max, apercu).await;
        // Il s'est mis à réfléchir malgré un budget nul : redemandé une fois, la réflexion coupée par le gabarit.
        if retenue && self.suivi.reflechit_quand_meme && !self.vivant.annulation.est_annulee() {
            return self.lire_un_resume(modele, avant, sortie_max, apercu).await;
        }
        lu
    }

    async fn lire_un_resume(
        &mut self,
        modele: &Modele<'_>,
        avant: usize,
        sortie_max: u64,
        apercu: &Apercu,
    ) -> Option<String> {
        let annulation = self.vivant.annulation.clone();
        let compteurs = self.donnees().compteurs;
        let distant = self.services.modeles.distant();
        let coupee = self.reflexion_muette(distant);
        let mut retenue = (coupee == Reflexion::Retenue).then(Retenue::default);
        let demande = self.demande_sur(&self.messages[..avant], &compteurs, Some(coupee), distant);
        let mut lectures = compteurs.lectures_comptees;
        let mut repete = compteurs.repete.clone();
        let charge = passage::charge_du_resume(
            passage::Entree {
                base: &self.services.base,
                donnees: &self.services.donnees,
                session: &self.services.session,
                historique: self.historique,
                demande,
                vue: modele.vue,
                catalogue: modele.catalogue,
                fournisseur: modele.fournisseur,
                creations: self.services.creations.as_ref(),
                tours: self.services.creations.tours(&self.vivant.id),
                lectures: &mut lectures,
                case: Case::default(),
                annulation: annulation.clone(),
                agent: self.agent.as_deref(),
                repete: &mut repete,
                controle: None,
            },
            resume::CONSIGNE,
            sortie_max,
        )
        .await
        .ok()?;
        // Sa place, comme pour un passage.
        let place = tokio::select! {
            prise = self.services.file.prendre(self.demande_de_place(), Politique::Attendre) => prise.ok()?,
            () = annulation.annulee() => return None,
        };
        let reponse = modele
            .fournisseur
            .repondre(DemandeAuModele {
                corps: charge,
                breve: false,
                case: place.case(),
                annulation: annulation.clone(),
            })
            .await
            .ok()?;
        let Reponse::Flux(mut flux) = reponse else {
            return None;
        };
        let (mut texte, mut appel, mut fin) = (String::new(), false, String::new());
        let mut vues = 0;
        while let Some(morceau) = flux.next().await {
            let Ok(Morceau::Json(valeur)) = morceau else {
                return None;
            };
            let choix = valeur.pointer("/choices/0");
            let delta = choix.and_then(|c| c.get("delta"));
            let raison = delta
                .and_then(|d| d.get("reasoning_content"))
                .and_then(Value::as_str)
                .unwrap_or_default();
            if retenue.as_mut().is_some_and(|retenue| retenue.deborde(raison)) {
                self.suivi.reflechit_quand_meme = true;
                return None;
            }
            let mots = delta
                .and_then(|d| d.get("content"))
                .and_then(Value::as_str)
                .unwrap_or_default();
            texte.push_str(mots);
            // Une rubrique de plus : le bloc en cours la montre.
            if mots.contains('\n') {
                let rubriques = resume::rubriques(&texte);
                if rubriques.len() != vues {
                    vues = rubriques.len();
                    self.montrer_le_compact(&Compact {
                        gardes: bloc::gardes(&apercu.messages, apercu.plan, &rubriques),
                        ..apercu.compact.clone()
                    });
                }
            }
            appel |= delta
                .and_then(|d| d.get("tool_calls"))
                .and_then(Value::as_array)
                .is_some_and(|appels| !appels.is_empty());
            if let Some(raison) = choix.and_then(|c| c.get("finish_reason")).and_then(Value::as_str) {
                fin = raison.to_string();
            }
        }
        drop(place);
        let lu = resume::lire(&texte, appel, &fin);
        if lu.is_none() {
            tracing::warn!(
                "Contexte de la conversation {} : pas de résumé du modèle (fin « {fin} », appel : {appel}), le cadre seul.",
                self.vivant.conversation
            );
        }
        lu
    }
}

/// Ce que le bloc « Compact » montre pendant qu'un résumé s'écrit : la conversation allégée (pour ce qui est gardé),
/// s'il y a un plan, et le bloc tel qu'il est avant le texte du modèle.
pub(super) struct Apercu {
    messages: Vec<Value>,
    plan: bool,
    compact: Compact,
}

impl Conduite {
    /// Le bloc « Compact » de l'étape en cours, dit à la page tout de suite.
    fn montrer_le_compact(&self, compact: &Compact) {
        self.vivant
            .etape_detail(&bloc::ligne(compact.avant, compact.apres), compact.clone());
        let etat = self.vivant.etat();
        self.publier(EvenementTour::Etat {
            etat,
            tour: self.vivant.vue_de(etat, &self.donnees()),
        });
    }

    /// Le passage d'après un allègement a été compté par le modèle : la taille d'après de son bloc (une estimation)
    /// devient ce compte, dans les étapes du tour comme dans celles déjà gardées avec un message.
    pub(super) fn corriger_le_compact(&mut self, entree: Option<u64>) {
        if !std::mem::take(&mut self.compact_a_corriger) {
            return;
        }
        let Some(entree) = entree else { return };
        let corriger = |etape: &mut Value| -> bool {
            let Some(mut compact) = etape
                .get("compact")
                .and_then(Compact::lire)
                .filter(|_| etape.get("genre").and_then(Value::as_str) == Some(Genre::Allege.nom()))
            else {
                return false;
            };
            compact.apres = Some(entree);
            if let Some(objet) = etape.as_object_mut() {
                objet.insert("resume".into(), json!(bloc::ligne(compact.avant, Some(entree))));
                objet.insert("compact".into(), compact.json());
            }
            true
        };
        self.changer(|d| {
            if let Some(etape) = d.etapes.iter_mut().rev().find(|e| e.get("compact").is_some()) {
                corriger(etape);
            }
        });
        for message in self.messages.iter_mut().rev() {
            let Some(etapes) = message
                .get_mut(axolithe_store::etapes::CHAMP)
                .and_then(Value::as_array_mut)
            else {
                continue;
            };
            if let Some(etape) = etapes.iter_mut().rev().find(|e| e.get("compact").is_some()) {
                corriger(etape);
                break;
            }
        }
    }
}

/// Le modèle qui répond, pour l'allègement : la réflexion qu'il relit (`vue.local`) et, quand `resumer`, le texte d'un
/// résumé qu'on peut lui demander.
#[derive(Clone, Copy)]
pub(super) struct Modele<'a> {
    pub fournisseur: &'a dyn Fournisseur,
    pub vue: &'a VueDuModele,
    pub catalogue: &'a CatalogueDuChat,
    pub resumer: bool,
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_conversations_suivies_ne_s_entassent_pas() {
        let suivis = Suivis::default();
        for rang in 0..3 * CONVERSATIONS {
            suivis.garder(&rang.to_string(), &Suivi::default());
            assert!(suivis.0.lock().unwrap().len() <= CONVERSATIONS);
        }
    }
}
