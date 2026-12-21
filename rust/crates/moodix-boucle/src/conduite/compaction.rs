//! L'allègement du contexte pendant un tour : la demande du prochain passage dépassait le seuil (`passage::Controle`),
//! la conversation est allégée (`moodix_agent::compaction::alleger`), ses marques sont posées et gardées avec elle,
//! une étape le dit dans la réflexion, puis le passage recommence. La conversation gardée et l'écran ne perdent rien.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use moodix_agent::compaction::alleger::{self, Allegement};
use moodix_agent::compaction::budget::{self, Budget};
use moodix_agent::compaction::estimation::{self, OCTETS_PAR_JETON};
use moodix_agent::compaction::suivi::Suivi;
use moodix_agent::compaction::{cadre, niveau_quatre, resume, vue};
use moodix_core::{Code, Probleme, textes};
use moodix_store::allege::Allege;
use moodix_store::etapes::Genre;
use moodix_store::taches::{self, Tache};
use serde_json::Value;

use super::{Arret, Conduite};
use crate::contexte::{CatalogueDuChat, VueDuModele};
use crate::passage;
use crate::tour::EtatTour;
use futures_util::StreamExt;
use moodix_core::file::Politique;
use moodix_distants::{Demande as DemandeAuModele, Fournisseur, Morceau, Reponse};

/// Les outils de l'agent dont un vieux résultat peut partir, quand la capacité Agent est éteinte pour ce tour mais
/// que la conversation garde leurs appels : leurs noms sont ceux de la conversation.
const OUTILS_D_AGENT: [&str; 6] = ["read", "glob", "grep", "edit", "write", "shell"];

/// « 41 k » : des jetons en milliers.
fn milliers(jetons: u64) -> String {
    format!("{} k", jetons.div_ceil(1_000))
}

fn compte(code: Code, n: usize) -> Option<String> {
    (n > 0).then(|| {
        textes::texte(
            code,
            &[("n", n.to_string()), ("s", if n > 1 { "s" } else { "" }.to_string())],
        )
    })
}

/// La ligne de l'étape : « 41 k → 19 k jetons · 2 lectures déjà relues, 12 anciens résultats ».
pub fn ligne(fait: &Allegement) -> String {
    let tailles = textes::texte(
        Code::CompactionEtape,
        &[("avant", milliers(fait.avant)), ("apres", milliers(fait.apres))],
    );
    let retires: Vec<String> = [
        compte(Code::CompactionLectures, fait.lectures),
        compte(Code::CompactionImages, fait.images),
        compte(Code::CompactionResultats, fait.resultats),
        compte(Code::CompactionReflexions, fait.reflexions),
        fait.resume.then(|| textes::texte(Code::CompactionResume, &[])),
    ]
    .into_iter()
    .flatten()
    .collect();
    if retires.is_empty() {
        tailles
    } else {
        format!("{tailles} · {}", retires.join(", "))
    }
}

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
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .insert(conversation.to_string(), suivi.clone());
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
        let protege = moodix_agent::compaction::groupes::passage_en_cours(&self.messages);
        let fait = moodix_agent::compaction::niveau_un::niveau_un(&self.messages, protege);
        if fait.marques.is_empty() {
            return;
        }
        for (rang, marque) in &fait.marques {
            if let Some(message) = self.messages.get_mut(*rang).and_then(|m| m.as_object_mut()) {
                message.insert(moodix_store::allege::CHAMP.into(), marque.json());
            }
        }
        self.nettoyes.0 += fait.lectures;
        self.nettoyes.1 += fait.images;
        self.suivi.allegee();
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
        let sortie = vue.max_sortie.as_u64().unwrap_or(0);
        let resultat_max = moodix_outils::taille::taille_pour(
            usize::try_from(fenetre).unwrap_or(usize::MAX),
            usize::try_from(sortie).unwrap_or(usize::MAX),
        ) as u64
            / OCTETS_PAR_JETON;
        // La place d'un résumé : sa consigne, et sa plus grande taille (comptée par le budget).
        let consigne = resume::CONSIGNE.len() as u64 / OCTETS_PAR_JETON;
        budget::calculer(&self.suivi.connu(Some(fenetre), sortie, resultat_max, consigne))
    }

    /// Les outils dont un vieux résultat peut partir : ceux de l'agent, jamais le plan.
    fn effacables(&self) -> Vec<String> {
        match &self.agent {
            Some(boite) => boite
                .outils()
                .iter()
                .map(|outil| outil.spec().nom.clone())
                .filter(|nom| nom != moodix_outils::plan::NOM)
                .collect(),
            None => OUTILS_D_AGENT.map(String::from).to_vec(),
        }
    }

    /// Le modèle a refusé la demande (« contexte dépassé ») : un allègement forcé. Fenêtre connue, la demande la
    /// dépassait au moins ; inconnue, la cible est la moitié de la demande. Rend s'il a pu alléger.
    pub(super) async fn alleger_de_force(
        &mut self,
        budget: Option<Budget>,
        modele: &Modele<'_>,
    ) -> Result<bool, Arret> {
        let suivi = self.suivi.connu(None, 0, 0, 0);
        let estimee = self.suivi.corrige(estimation::messages(&vue::vue(&self.messages))) + suivi.fixe;
        let taille = budget.map_or(estimee, |budget| estimee.max(budget.place + 1));
        let budget = budget.unwrap_or_else(|| Budget::force(taille));
        // La demande vient d'être refusée : un résumé demandé au modèle le serait aussi, le cadre seul sert.
        let sans_resume = Modele {
            resumer: false,
            ..*modele
        };
        self.alleger(taille, budget, &sans_resume).await
    }

    /// Allège la conversation : la demande faisait `taille` jetons, au-delà du seuil de `budget`. Rend s'il y avait
    /// quelque chose à alléger. La place remplie de nouveau en un passage, deux fois de suite : le tour s'arrête.
    pub(super) async fn alleger(&mut self, taille: u64, budget: Budget, modele: &Modele<'_>) -> Result<bool, Arret> {
        let vite = matches!(self.envoyes_depuis, Some(envoyes) if envoyes <= 1);
        self.vite_plein = if vite { self.vite_plein + 1 } else { 0 };
        if self.vite_plein >= 2 {
            tracing::warn!(
                "Contexte de la conversation {} : plein de nouveau en un passage, deux fois de suite.",
                self.vivant.conversation
            );
            return Err(Probleme::new(Code::CompactionImpossible).into());
        }
        self.vivant.etape_commence(Genre::Allege, "");
        let effacables = self.effacables();
        let suivi = self.suivi.clone();
        let corrige = |jetons: u64| suivi.corrige(jetons);
        let mut fait = alleger::alleger(&alleger::Entree {
            messages: &self.messages,
            taille,
            cible: budget.cible,
            effacables: &effacables,
            corrige: &corrige,
            reflexions: modele.vue.local,
        });
        // Les marques des niveaux 1 à 3, posées sur une copie : le résumé (niveau 4) se décide sur ce qu'elle devient.
        let mut marquees = self.messages.clone();
        for (rang, marque) in &fait.marques {
            if let Some(message) = marquees.get_mut(*rang).and_then(|m| m.as_object_mut()) {
                message.insert(moodix_store::allege::CHAMP.into(), marque.json());
            }
        }
        if fait.apres > budget.cible
            && let Some(apres) = self.resumer_le_debut(&mut marquees, &budget, modele, &suivi).await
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
        self.suivi.allegee();
        self.envoyes_depuis = Some(0);
        // Ce que le rythme continu a retiré depuis la dernière étape est dit avec celle-ci.
        fait.lectures += self.nettoyes.0;
        fait.images += self.nettoyes.1;
        self.nettoyes = (0, 0);
        self.garder_le_suivi();
        let ligne = ligne(&fait);
        self.vivant.etape_finie(Some(&ligne));
        tracing::info!(
            "Contexte de la conversation {} allégé (seuil {}, cible {}) : {ligne}",
            self.vivant.conversation,
            budget.seuil,
            budget.cible
        );
        self.ecrire(EtatTour::Modele, None, true).await?;
        Ok(true)
    }

    /// Le plan en cours : celui de ce tour, sinon le dernier gardé dans la conversation.
    fn plan_en_cours(&self) -> Vec<Tache> {
        let du_tour = taches::lire(&Value::Array(self.donnees().taches));
        if !du_tour.is_empty() {
            return du_tour;
        }
        self.messages
            .iter()
            .rev()
            .find_map(|m| m.get(taches::CHAMP))
            .map(taches::lire)
            .unwrap_or_default()
    }

    /// Le niveau 4 : le début de `marquees` remplacé par un résumé, posé sur le premier message gardé : le cadre que
    /// Moodix recopie, et le texte que le modèle écrit quand il y a la place de le lui demander. Rend la taille
    /// attendue après ; rien quand il n'y a rien de nouveau à résumer.
    async fn resumer_le_debut(
        &mut self,
        marquees: &mut [Value],
        budget: &Budget,
        modele: &Modele<'_>,
        suivi: &Suivi,
    ) -> Option<u64> {
        let corrige = |jetons: u64| suivi.corrige(jetons);
        let fixe = self.suivi.connu(None, 0, 0, 0).fixe;
        // Les messages de l'utilisateur ont un quart de la place ; le résumé, sa plus grande taille ; la suite, le reste.
        let part = budget.cible.saturating_sub(fixe) / 4;
        let place = budget.cible.saturating_sub(fixe + budget.resume_max + part);
        let debut = niveau_quatre::coupe(marquees, place, &corrige)?;
        let octets = usize::try_from(part.saturating_mul(OCTETS_PAR_JETON)).unwrap_or(usize::MAX);
        // Le texte du modèle, demandé sur la demande du passage d'avant (tout ce qui précède le passage en cours :
        // le moteur l'a déjà lue), sa consigne à la fin ; seulement si elle, la consigne et la réponse tiennent dans sa
        // fenêtre.
        let avant = moodix_agent::compaction::groupes::passage_en_cours(&self.messages);
        let lue = fixe + corrige(estimation::messages(&vue::vue(&self.messages[..avant])));
        let consigne = corrige(resume::CONSIGNE.len() as u64 / OCTETS_PAR_JETON);
        let texte = if modele.resumer && avant > 0 && lue + consigne + budget.resume_max <= budget.place {
            self.vivant
                .etape_commence(Genre::Allege, &textes::texte(Code::CompactionResumeEnCours, &[]));
            self.demander_un_resume(modele, avant, budget.resume_max).await
        } else {
            None
        };
        let bloc = cadre::bloc(&marquees[..debut], &self.plan_en_cours(), texte.as_deref(), octets);
        let message = marquees.get_mut(debut)?;
        let marque = Allege {
            resume: Some(bloc),
            ..Allege::de(message)
        };
        message
            .as_object_mut()?
            .insert(moodix_store::allege::CHAMP.into(), marque.json());
        Some(fixe + corrige(estimation::messages(&vue::vue(marquees))))
    }

    /// Le texte du résumé, demandé au modèle sur la conversation telle qu'il vient de la lire, la consigne à la fin,
    /// sans réflexion. Rien quand il ne répond pas, répond vide, est coupé, appelle un outil ou que l'utilisateur
    /// arrête : le cadre seul sert alors, et la tâche continue (ou s'arrête, si c'est ce qui a été demandé).
    async fn demander_un_resume(&mut self, modele: &Modele<'_>, avant: usize, sortie_max: u64) -> Option<String> {
        let annulation = self.vivant.annulation.clone();
        let compteurs = self.donnees().compteurs;
        let demande = self.demande_sur(
            &self.messages[..avant],
            &compteurs,
            true,
            self.services.modeles.distant(),
        );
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
        // Une réponse du modèle à la fois : sa place, comme pour un passage.
        let place = tokio::select! {
            prise = self.services.file.prendre(
                moodix_core::file::Demande::new(
                    moodix_core::file::Genre::ReponseChat,
                    &self.services.modeles.lieux_d_une_reponse(),
                    true,
                ),
                Politique::Attendre,
            ) => prise.ok()?,
            () = annulation.annulee() => return None,
        };
        let reponse = modele
            .fournisseur
            .repondre(DemandeAuModele {
                corps: charge,
                breve: false,
                annulation: annulation.clone(),
            })
            .await
            .ok()?;
        let Reponse::Flux(mut flux) = reponse else {
            return None;
        };
        let (mut texte, mut appel, mut fin) = (String::new(), false, String::new());
        while let Some(morceau) = flux.next().await {
            let Ok(Morceau::Json(valeur)) = morceau else {
                return None;
            };
            let choix = valeur.pointer("/choices/0");
            let delta = choix.and_then(|c| c.get("delta"));
            texte.push_str(
                delta
                    .and_then(|d| d.get("content"))
                    .and_then(Value::as_str)
                    .unwrap_or_default(),
            );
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
    fn la_ligne_de_l_etape_dit_les_tailles_et_ce_qui_est_retire() {
        let fait = Allegement {
            avant: 41_200,
            apres: 18_700,
            lectures: 2,
            images: 1,
            resultats: 12,
            ..Allegement::default()
        };
        assert_eq!(
            ligne(&fait),
            "42 k → 19 k jetons · 2 lectures déjà relues, 1 image déjà vue, 12 anciens résultats"
        );
        let seul = Allegement {
            avant: 9_000,
            apres: 8_000,
            ..Allegement::default()
        };
        assert_eq!(ligne(&seul), "9 k → 8 k jetons");
        let reflexions = Allegement {
            avant: 30_000,
            apres: 16_000,
            reflexions: 3,
            ..Allegement::default()
        };
        assert_eq!(ligne(&reflexions), "30 k → 16 k jetons · 3 anciennes réflexions");
        let resume = Allegement {
            avant: 30_000,
            apres: 12_000,
            resultats: 1,
            resume: true,
            ..Allegement::default()
        };
        assert_eq!(
            ligne(&resume),
            "30 k → 12 k jetons · 1 ancien résultat, le début résumé"
        );
    }
}
