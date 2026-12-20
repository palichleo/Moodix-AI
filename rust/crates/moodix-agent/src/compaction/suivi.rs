//! Ce que Moodix apprend d'une conversation, passage après passage : combien l'estimation sans le modèle se trompe
//! (le facteur qui la corrige), ce qui est fixe, et le plus grand ajout d'un passage (g). Tout vient du compte que le
//! modèle donne de chaque demande ; rien ne dépend de la machine.

use super::budget::Connu;

/// Le suivi d'une conversation.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Suivi {
    /// Jetons comptés par le modèle pour un jeton estimé ; rien tant qu'il n'a rien compté.
    facteur: Option<f64>,
    /// Le fixe de la dernière demande (message système et outils), estimé puis corrigé.
    fixe: Option<u64>,
    /// L'entrée comptée au dernier passage, et si la vue a été allégée depuis.
    derniere: Option<u64>,
    /// Le plus grand ajout d'un passage au suivant.
    croissance: Option<u64>,
}

impl Suivi {
    /// Un passage fait : `estime` et `fixe_estime`, ses tailles estimées ; `entree`, ce que le modèle a compté.
    pub fn passage(&mut self, estime: u64, fixe_estime: u64, entree: Option<u64>) {
        if let Some(entree) = entree.filter(|e| *e > 0)
            && estime > 0
        {
            self.facteur = Some(entree as f64 / estime as f64);
            if let Some(avant) = self.derniere
                && entree > avant
            {
                self.croissance = Some(self.croissance.unwrap_or(0).max(entree - avant));
            }
            self.derniere = Some(entree);
        }
        self.fixe = Some(self.corrige(fixe_estime));
    }

    /// La vue vient d'être allégée : le prochain passage ne compte pas comme un ajout.
    pub fn allegee(&mut self) {
        self.derniere = None;
    }

    /// Une taille estimée, corrigée par ce que le modèle a compté jusque-là.
    pub fn corrige(&self, estime: u64) -> u64 {
        match self.facteur {
            Some(facteur) => (estime as f64 * facteur).ceil() as u64,
            None => estime,
        }
    }

    /// Ce qu'il faut au budget : la fenêtre, la sortie et les autres valeurs viennent du modèle en usage.
    pub fn connu(&self, fenetre: Option<u64>, sortie: u64, resultat_max: u64, consigne_du_resume: u64) -> Connu {
        Connu {
            fenetre,
            sortie,
            fixe: self.fixe.unwrap_or(0),
            croissance: self.croissance,
            resultat_max,
            consigne_du_resume: self.corrige(consigne_du_resume),
        }
    }
}

#[cfg(test)]
mod essais;
