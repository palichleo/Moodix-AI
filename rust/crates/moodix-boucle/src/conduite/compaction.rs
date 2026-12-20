//! L'allègement du contexte pendant un tour : la demande du prochain passage dépassait le seuil (`passage::Controle`),
//! la conversation est allégée (`moodix_agent::compaction::alleger`), ses marques sont posées et gardées avec elle,
//! une étape le dit dans la réflexion, puis le passage recommence. La conversation gardée et l'écran ne perdent rien.

use moodix_agent::compaction::alleger::{self, Allegement};
use moodix_agent::compaction::budget::{self, Budget};
use moodix_agent::compaction::estimation::OCTETS_PAR_JETON;
use moodix_core::{Code, textes};
use moodix_store::etapes::Genre;

use super::{Arret, Conduite};
use crate::contexte::VueDuModele;
use crate::tour::EtatTour;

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

impl Conduite {
    /// Le budget du contexte pour ce modèle ; rien quand sa fenêtre n'est pas connue.
    pub(super) fn budget(&self, vue: &VueDuModele) -> Option<Budget> {
        let fenetre = vue.fenetre?;
        let sortie = vue.max_sortie.as_u64().unwrap_or(0);
        let resultat_max = moodix_outils::taille::taille_pour(
            usize::try_from(fenetre).unwrap_or(usize::MAX),
            usize::try_from(sortie).unwrap_or(usize::MAX),
        ) as u64
            / OCTETS_PAR_JETON;
        budget::calculer(&self.suivi.connu(Some(fenetre), sortie, resultat_max, 0))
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

    /// Allège la conversation : la demande faisait `taille` jetons, au-delà du seuil de `budget`.
    pub(super) async fn alleger(&mut self, taille: u64, budget: Budget) -> Result<(), Arret> {
        self.vivant.etape_commence(Genre::Allege, "");
        let effacables = self.effacables();
        let suivi = self.suivi.clone();
        let corrige = |jetons: u64| suivi.corrige(jetons);
        let fait = alleger::alleger(&alleger::Entree {
            messages: &self.messages,
            taille,
            cible: budget.cible,
            effacables: &effacables,
            corrige: &corrige,
        });
        if fait.vide() {
            // Rien à retirer : la demande part telle quelle.
            self.vivant.etape_oubliee();
            self.sans_controle = true;
            tracing::info!(
                "Contexte de la conversation {} : {taille} jetons, au-delà du seuil {}, et rien à alléger.",
                self.vivant.conversation,
                budget.seuil
            );
            return Ok(());
        }
        for (rang, marque) in &fait.marques {
            if let Some(message) = self.messages.get_mut(*rang).and_then(|m| m.as_object_mut()) {
                message.insert(moodix_store::allege::CHAMP.into(), marque.json());
            }
        }
        self.suivi.allegee();
        let ligne = ligne(&fait);
        self.vivant.etape_finie(Some(&ligne));
        tracing::info!(
            "Contexte de la conversation {} allégé (seuil {}, cible {}) : {ligne}",
            self.vivant.conversation,
            budget.seuil,
            budget.cible
        );
        self.ecrire(EtatTour::Modele, None, true).await?;
        Ok(())
    }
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
    }
}
