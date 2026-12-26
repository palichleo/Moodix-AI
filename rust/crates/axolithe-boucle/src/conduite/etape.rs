//! L'étape en cours d'un tour vivant (il pense, lit, attend, écrit) : elle commence, dit où elle en est, finit et rejoint
//! celles du tour.

use super::{Vivant, appel_ecrit};
use crate::etapes::{Ouverte, debut_de_pensee, premiere_ligne};
use axolithe_store::etapes::{Genre, Issue, Lignes};
use axolithe_store::recherche::vues::Anciennes;
use serde_json::Value;

impl Vivant {
    /// L'étape en cours, comme la page la lit ; rien entre deux étapes.
    pub(super) fn etape_en_cours(&self) -> Option<Value> {
        self.etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .as_ref()
            .map(Ouverte::json)
    }

    /// Une étape est en cours.
    pub(super) fn etape_ouverte(&self) -> bool {
        self.etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .is_some()
    }

    /// Une étape commence maintenant.
    pub(super) fn etape_commence(&self, genre: Genre, resume: &str) {
        *self.etape.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = Some(Ouverte::new(genre, resume));
    }

    /// L'étape de l'appel d'outil `appel` commence maintenant.
    pub(super) fn etape_de_l_appel(&self, genre: Genre, resume: &str, appel: &str) {
        self.etape_reprise(Some(Ouverte::new(genre, resume).de_l_appel(appel)));
    }

    /// La même, avec la page du web qu'elle lit ou ce qu'elle y cherche : son bloc le montre dès maintenant.
    pub(super) fn etape_de_l_outil(&self, (nom, genre): (&str, Genre), vise: &str, appel: &str) {
        self.etape_de_l_appel(genre, vise, appel);
        if nom == axolithe_outils::web::lire::NOM {
            self.etape_web(crate::agent::page_en_cours(vise));
        }
        if nom == axolithe_outils::web::chercher::NOM {
            self.etape_recherche(crate::agent::recherche_en_cours(vise));
        }
        if nom == axolithe_outils::anciennes::NOM && genre == Genre::Cherche {
            self.etape_anciennes(Some(Anciennes::Trouvees(Vec::new())));
        }
    }

    /// Le modèle écrit cet appel : son étape se montre déjà ; `suite` : le même appel, dont on sait maintenant plus.
    pub(super) fn etape_qui_s_ecrit(&self, ecrit: &appel_ecrit::Ecrit, suite: bool) {
        let depuis = self.etape_suspendue().filter(|_| suite).map(|avant| avant.depuis);
        let Some((nom, genre)) = &ecrit.outil else { return };
        self.etape_de_l_outil((nom, *genre), &ecrit.vise, &ecrit.appel);
        if let Some(ouverte) = self
            .etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .as_mut()
        {
            ouverte.s_ecrit = true;
            ouverte.appel = Some(ecrit.appel.clone()).filter(|appel| !appel.is_empty());
            ouverte.depuis = depuis.unwrap_or(ouverte.depuis);
        }
    }

    /// L'attente de l'accord de l'utilisateur commence ; `demande` : ce qui est demandé ; `appel` : l'appel qui
    /// l'attend.
    pub(super) fn etape_attend_l_accord(&self, demande: &str, appel: Option<&str>) {
        let mut ouverte = Ouverte::new(Genre::Attend, &premiere_ligne(demande));
        ouverte.accord = true;
        ouverte.appel = appel.map(str::to_string);
        *self.etape.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = Some(ouverte);
    }

    /// L'étape en cours, mise de côté le temps d'une autre (`etape_reprise`).
    pub(super) fn etape_suspendue(&self) -> Option<Ouverte> {
        self.etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take()
            .map(Ouverte::de_cote)
    }

    /// L'étape mise de côté redevient celle en cours.
    pub(super) fn etape_reprise(&self, suspendue: Option<Ouverte>) {
        *self.etape.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = suspendue.map(Ouverte::reprise);
    }

    /// Les sous-agents de la réponse sont l'étape en cours.
    pub(super) fn etape_delegue(&self) -> bool {
        self.etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .as_ref()
            .is_some_and(|ouverte| ouverte.genre == Genre::Delegue)
    }

    /// Ce que l'écriture en cours a changé.
    pub(super) fn etape_lignes(&self, lignes: Option<Lignes>) {
        if let Some(ouverte) = self
            .etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .as_mut()
        {
            ouverte.lignes = lignes;
        }
    }

    /// Ce que la commande de l'appel `appel` vient d'écrire.
    pub(super) fn etape_sortie(&self, appel: &str, texte: &str) -> bool {
        let mut etape = self.etape.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let sienne = etape
            .as_mut()
            .filter(|ouverte| ouverte.genre == Genre::Commande && ouverte.appel.as_deref() == Some(appel));
        sienne.map(|ouverte| ouverte.ecrit(texte)).is_some()
    }

    /// L'étape en cours finit : elle rejoint celles du tour. `resume` : ce qu'elle était, quand on ne le sait qu'à
    /// sa fin ; une réflexion se résume par sa première ligne. Un appel qui s'écrivait n'est pas une étape : rien n'en reste.
    pub(super) fn etape_finie(&self, resume: Option<&str>) {
        // Sous le verrou de l'état : qui lit le tour la voit en cours ou finie, jamais ni l'une ni l'autre.
        let mut etat = self.etat.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let ouverte = self
            .etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take();
        let Some(ouverte) = ouverte.filter(|ouverte| !ouverte.s_ecrit) else {
            return;
        };
        let finie = if ouverte.genre == Genre::Pense && resume.is_none() {
            ouverte.finie(Some(debut_de_pensee(&etat.1.raisonnement)))
        } else {
            ouverte.finie(resume)
        };
        etat.1.etapes.push(finie.json());
    }

    /// Ce que l'étape en cours (un allègement) montre maintenant dans son bloc, et sa ligne.
    pub(super) fn etape_detail(&self, resume: &str, compact: axolithe_store::compact::Compact) {
        if let Some(ouverte) = self
            .etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .as_mut()
        {
            ouverte.resume = resume.to_string();
            ouverte.compact = Some(compact);
        }
    }

    /// Ce que l'étape en cours (une page du web qui se lit) montre maintenant dans son bloc.
    pub(super) fn etape_web(&self, page: axolithe_store::web::PageLue) {
        if let Some(ouverte) = self
            .etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .as_mut()
        {
            ouverte.web = Some(page.tenue());
        }
    }

    /// Ce que l'étape en cours (une recherche sur le web) montre maintenant dans son bloc.
    pub(super) fn etape_recherche(&self, recherche: axolithe_store::web::Recherche) {
        if let Some(ouverte) = self
            .etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .as_mut()
        {
            ouverte.recherche = Some(recherche.tenue());
        }
    }

    /// Les anciennes conversations que l'étape en cours a trouvées, ou celle qu'elle a lue.
    pub(super) fn etape_anciennes(&self, anciennes: Option<Anciennes>) {
        if let Some(ouverte) = self
            .etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .as_mut()
        {
            ouverte.anciennes = anciennes;
        }
    }

    /// Ce que l'étape en cours (une maquette) a montré.
    pub(super) fn etape_apercu(&self, apercu: axolithe_store::apercus::vue::Vue) {
        if let Some(ouverte) = self
            .etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .as_mut()
        {
            ouverte.apercu = Some(apercu);
        }
    }

    /// L'étape en cours finit sans avoir fait ce qu'elle devait ; `code` : celui d'une commande.
    pub(super) fn etape_issue(&self, issue: Issue, code: Option<i32>) {
        if let Some(ouverte) = self
            .etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .as_mut()
        {
            ouverte.issue = Some((issue, code));
        }
    }

    /// L'étape en cours n'a pas eu lieu (une création que le créateur n'a pas lancée) : rien n'en reste.
    pub(super) fn etape_oubliee(&self) {
        self.etape
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take();
    }
}
