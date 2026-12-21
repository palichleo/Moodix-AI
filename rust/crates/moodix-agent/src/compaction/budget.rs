//! Le budget du contexte et le moment d'alléger : des formules sur ce que Moodix connaît ou mesure du modèle en
//! usage, jamais une valeur tirée d'une machine. Toutes les tailles sont en jetons.
//!
//! - B = F − S : la fenêtre du modèle (F, réglée ou déclarée) moins la place gardée pour sa réponse (S).
//! - H = B − max(g, Rs) : le seuil haut. On allège quand le prochain passage risque de ne plus tenir (g, le plus grand
//!   ajout d'un passage), ou le résumé de ne plus avoir sa place (Rs, sa consigne et sa plus grande taille).
//! - C = Fixe + (B − Fixe) ÷ 2 : la cible. Un allègement rend la moitié de la place que la conversation peut occuper
//!   (Fixe : le message système, les définitions d'outils, le catalogue, jamais allégés).
//! - Smax = (B − Fixe) ÷ 8, entre 1 000 et 8 000 : la plus grande taille d'un résumé.

/// La plus petite et la plus grande taille d'un résumé, en jetons.
pub const RESUME_MIN: u64 = 1_000;
pub const RESUME_MAX: u64 = 8_000;

/// Ce que Moodix sait au moment de décider.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Connu {
    /// La fenêtre du modèle (F) ; rien quand elle n'est pas connue.
    pub fenetre: Option<u64>,
    /// La place gardée pour sa réponse (S, `maxOutputTokens`).
    pub sortie: u64,
    /// Ce qui n'est jamais allégé : message système, outils, catalogue.
    pub fixe: u64,
    /// Le plus grand ajout d'un passage observé dans cette conversation ; rien avant le premier.
    pub croissance: Option<u64>,
    /// La plus grande taille d'un résultat d'outil : l'ajout supposé tant qu'aucun n'est observé.
    pub resultat_max: u64,
    /// La consigne du résumé.
    pub consigne_du_resume: u64,
}

/// Le budget calculé.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Budget {
    /// B : la place pour la demande entière.
    pub place: u64,
    /// H : au-delà, on allège.
    pub seuil: u64,
    /// C : où un allègement ramène la demande.
    pub cible: u64,
    /// Smax : la plus grande taille d'un résumé.
    pub resume_max: u64,
}

/// Le budget ; rien quand la fenêtre n'est pas connue (seule l'erreur « contexte dépassé » fera alléger).
pub fn calculer(connu: &Connu) -> Option<Budget> {
    let place = connu.fenetre?.saturating_sub(connu.sortie);
    let libre = place.saturating_sub(connu.fixe);
    let resume_max = (libre / 8).clamp(RESUME_MIN, RESUME_MAX);
    let croissance = connu.croissance.unwrap_or(connu.resultat_max);
    let seuil = place.saturating_sub(croissance.max(connu.consigne_du_resume + resume_max));
    let cible = connu.fixe.min(place) + libre / 2;
    Some(Budget {
        place,
        seuil,
        cible,
        resume_max,
    })
}

impl Budget {
    /// Le budget d'un allègement forcé quand la fenêtre n'est pas connue : le modèle a refusé une demande de `taille`
    /// jetons, dont `fixe` ne s'allège jamais (consignes, outils) ; la cible garde le fixe et la moitié du reste, comme
    /// C (21/12 : la moitié de toute la demande obligeait à tout résumer dès que les outils grossissaient).
    pub fn force(taille: u64, fixe: u64) -> Budget {
        let fixe = fixe.min(taille);
        let cible = fixe + (taille - fixe) / 2;
        Budget {
            place: taille,
            seuil: cible,
            cible,
            resume_max: ((taille - fixe) / 16).clamp(RESUME_MIN, RESUME_MAX),
        }
    }

    /// La prochaine demande, de `taille` jetons, demande-t-elle un allègement ?
    pub fn a_alleger(&self, taille: u64) -> bool {
        taille > self.seuil
    }

    /// Les images de `image` jetons qui tiennent encore sous le seuil dans une demande de `taille` jetons : ce que le
    /// modèle peut aller chercher avant que l'allègement ne soit nécessaire.
    pub fn images_en_place(&self, taille: u64, image: u64) -> u64 {
        self.seuil.saturating_sub(taille) / image.max(1)
    }

    /// Un allègement peut-il ramener la demande à la cible ? Non quand ce qui n'est jamais allégé la dépasse déjà.
    pub fn atteignable(&self, intouchable: u64) -> bool {
        intouchable <= self.cible
    }
}

#[cfg(test)]
mod essais;
