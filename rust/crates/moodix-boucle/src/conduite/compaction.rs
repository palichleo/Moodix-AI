//! L'allègement du contexte pendant un tour : la demande du prochain passage dépassait le seuil (`passage::Controle`),
//! la conversation est allégée (`moodix_agent::compaction::alleger`), ses marques sont posées et gardées avec elle,
//! une étape le dit dans la réflexion, puis le passage recommence. La conversation gardée et l'écran ne perdent rien.

use moodix_agent::compaction::alleger::{self, Allegement};
use moodix_agent::compaction::budget::{self, Budget};
use moodix_agent::compaction::estimation::{self, OCTETS_PAR_JETON};
use moodix_agent::compaction::vue;
use moodix_core::{Code, Probleme, textes};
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
        compte(Code::CompactionReflexions, fait.reflexions),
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

    /// Le modèle a refusé la demande (« contexte dépassé ») : un allègement forcé. Fenêtre connue, la demande la
    /// dépassait au moins ; inconnue, la cible est la moitié de la demande. Rend s'il a pu alléger.
    pub(super) async fn alleger_de_force(&mut self, budget: Option<Budget>, local: bool) -> Result<bool, Arret> {
        let suivi = self.suivi.connu(None, 0, 0, 0);
        let estimee = self.suivi.corrige(estimation::messages(&vue::vue(&self.messages))) + suivi.fixe;
        let taille = budget.map_or(estimee, |budget| estimee.max(budget.place + 1));
        let budget = budget.unwrap_or_else(|| Budget::force(taille));
        self.alleger(taille, budget, local).await
    }

    /// Allège la conversation : la demande faisait `taille` jetons, au-delà du seuil de `budget`. Rend s'il y avait
    /// quelque chose à alléger. La place remplie de nouveau en un passage, deux fois de suite : le tour s'arrête.
    pub(super) async fn alleger(&mut self, taille: u64, budget: Budget, local: bool) -> Result<bool, Arret> {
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
        let fait = alleger::alleger(&alleger::Entree {
            messages: &self.messages,
            taille,
            cible: budget.cible,
            effacables: &effacables,
            corrige: &corrige,
            reflexions: local,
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
            return Ok(false);
        }
        for (rang, marque) in &fait.marques {
            if let Some(message) = self.messages.get_mut(*rang).and_then(|m| m.as_object_mut()) {
                message.insert(moodix_store::allege::CHAMP.into(), marque.json());
            }
        }
        self.suivi.allegee();
        self.envoyes_depuis = Some(0);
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
    }
}
