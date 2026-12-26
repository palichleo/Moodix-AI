//! Les cartes d'un lancement : leur ordre, la marge que llama.cpp doit laisser sur chacune, ce qu'il mettra sur le
//! processeur, et si le modèle tient entier sur la sienne.

use std::path::Path;

use moodix_core::{Code, Probleme};
use moodix_machine::affectation::{Peripheriques, est_un_uuid};
use moodix_models::besoin::Mesure;
use moodix_models::moe::{TypeContexte, octets_projecteur};
use moodix_models::placement::{MIO, Memoire, Placement, marge_de_carte};

use super::carte::{self, EtatCarte};
use super::environnement::{self, Variables};
use super::{Contexte, Moteur, lire_variable};

/// La marge que llama.cpp garde de lui-même sur chaque carte (`--fit-target`).
const MARGE_DE_LLAMA: f64 = 1024.0 * MIO;

/// Ce que le programme reçoit pour ses cartes, et ce qu'il mettra sur le processeur.
pub(super) struct Ajustement {
    pub(super) variables: Variables,
    /// Ce qu'il y mettra a été demandé à son moteur avant de le lancer : la ligne de son journal ne le redira pas.
    pub(super) prevu: bool,
    pub(super) en_partie: Option<String>,
}

impl Moteur {
    /// La mémoire de chaque carte du modèle, la plus libre d'abord, et l'ordre où llama.cpp doit les voir
    /// (`CUDA_VISIBLE_DEVICES`) ; rien quand une carte ne se lit pas ou ne se nomme pas par son UUID : llama.cpp les
    /// remplit alors lui-même.
    pub(super) async fn cartes_mesurees(&self, peripheriques: Option<&Peripheriques>) -> (Vec<String>, Vec<Memoire>) {
        let Some(peripheriques) = peripheriques.filter(|p| p.cards.len() > 1) else {
            return (Vec::new(), Vec::new());
        };
        let siennes: Vec<Option<String>> = peripheriques.cards.iter().cloned().map(Some).collect();
        let lues = if peripheriques.cards.iter().all(|id| est_un_uuid(id)) {
            carte::au_calme(&self.options.lire_carte, &siennes).await
        } else {
            None
        };
        let mut lues: Vec<_> = peripheriques
            .cards
            .iter()
            .cloned()
            .zip(lues.unwrap_or_default())
            .collect();
        lues.sort_by(|a, b| b.1.libre.total_cmp(&a.1.libre));
        lues.into_iter().map(|(id, carte)| (id, carte.memoire())).unzip()
    }

    /// L'ajustement de llama.cpp, l'ordre des cartes, la marge à laisser sur chacune (`totales`, dans cet ordre), et ce
    /// qui ira au processeur. `tete` : ce que prend sur la carte ce qui devine les mots, quand il devine.
    #[allow(
        clippy::too_many_arguments,
        reason = "ce que le lancement a déjà calculé, passé tel quel"
    )]
    pub(super) async fn ajuster(
        &self,
        contexte: &Contexte,
        placement: &Placement,
        ordre: &[String],
        totales: Vec<f64>,
        essai: u32,
        crans: f64,
        tete: Option<f64>,
    ) -> Result<Ajustement, Probleme> {
        let lancement = &contexte.lancement;
        let ajustable = contexte.dense.is_some_and(|dense| dense.ajuste);
        let (devine, prise) = (tete.is_some(), tete.unwrap_or(0.0));
        let mut variables = contexte.variables.clone();
        if placement.ajuste {
            environnement::poser(&mut variables, "LLAMA_ARG_FIT", "on");
        }
        // Les cartes dans l'ordre que le placement a compté : la plus libre d'abord.
        if !ordre.is_empty() {
            environnement::poser(&mut variables, "CUDA_VISIBLE_DEVICES", &ordre.join(","));
        }
        // La marge que llama.cpp laisse sur chaque carte, dans cet ordre : celle de Moodix, pas son Gio. Une carte que
        // personne n'a mesurée garde le sien ; celle que l'utilisateur a donnée reste.
        let mut marges: Vec<f64> = Vec::new();
        if ajustable && environnement::valeur(&variables, "LLAMA_ARG_FIT_TARGET", &lire_variable).is_none() {
            marges = totales.into_iter().map(marge_de_carte).collect();
            // Après un manque de mémoire : une marge double, puis triple.
            if marges.is_empty() && essai > 0 {
                marges.push(MARGE_DE_LLAMA);
            }
            for marge in &mut marges {
                *marge *= f64::from(1 + essai) + crans;
            }
            if !marges.is_empty() {
                environnement::poser(&mut variables, "LLAMA_ARG_FIT_TARGET", &en_mio(&marges));
            }
        }
        // Ce que llama.cpp mettra sur le processeur, pour le dire : il ne l'écrit pas dans son journal ordinaire.
        let prevues = match contexte
            .dense
            .and_then(|dense| dense.blocs)
            .filter(|_| ajustable && !placement.entier)
        {
            Some(blocs) => {
                let mut prevues = variables.clone();
                // Ce qui devine les mots, qu'il ne compte pas non plus, va sur la dernière.
                if let Some(derniere) = marges.last_mut().filter(|_| devine) {
                    *derniere += prise;
                    environnement::poser(&mut prevues, "LLAMA_ARG_FIT_TARGET", &en_mio(&marges));
                }
                // Le projecteur, que seul llama-server compte, va sur la première carte.
                let projecteur_sur_la_carte = !placement.args.iter().any(|a| a == "--no-mmproj-offload");
                if let Some(premiere) = marges.first_mut().filter(|_| projecteur_sur_la_carte) {
                    *premiere += octets_projecteur(contexte.projecteur);
                    environnement::poser(&mut prevues, "LLAMA_ARG_FIT_TARGET", &en_mio(&marges));
                }
                let demande = self.options.sondes.couches_sur_la_carte(
                    Path::new(&lancement.moteur),
                    &contexte.modele,
                    lancement.contexte,
                    &contexte.remplacement,
                    &prevues,
                );
                let mises = tokio::select! {
                    mises = demande => mises,
                    () = contexte.arret.annulee() => return Err(Probleme::new(Code::MoteurDemarrageInterrompu)),
                };
                // Ses couches et celle de sortie ; -1 : toutes.
                let toutes = u64::from(blocs) + 1;
                mises.map(|mises| (u64::try_from(mises).unwrap_or(toutes), toutes))
            }
            None => None,
        };
        // Relancé plus bas sans l'ajustement : ce que Moodix a mis sur le processeur est dit aussi.
        let en_partie = match (prevues, placement.couches_gpu) {
            (Some((mises, toutes)), _) => dire_en_partie(mises, toutes),
            (None, Some(0)) if essai > 0 && contexte.compte.is_none() => {
                Some(Probleme::new(Code::MoteurTropGrosProcesseur).texte())
            }
            (None, Some(mises)) if essai > 0 => contexte
                .dense
                .and_then(|dense| dense.blocs)
                .zip(u64::try_from(mises).ok())
                .and_then(|(blocs, mises)| dire_en_partie(mises, u64::from(blocs) + 1)),
            (None, _) => None,
        };
        Ok(Ajustement {
            variables,
            prevu: prevues.is_some(),
            en_partie,
        })
    }
}

/// Ce que son moteur a compté du modèle sur une seule carte, avec le genre de conversation réglé.
pub(super) fn compte_sur_une_carte(contexte: &Contexte) -> Option<Mesure> {
    let genre = contexte.lancement.options.kv_cache.genre();
    contexte.comptes.a(1).de(genre.unwrap_or(TypeContexte::Q8_0))
}

/// Le modèle tient-il entier sur sa carte ? D'après ce que son moteur a compté ; sinon, la ligne de son journal le dira
/// (le second).
pub(super) fn entier_sur_sa_carte(
    contexte: &Contexte,
    couches: i64,
    carte: Option<EtatCarte>,
    prise: f64,
    a_verifier: bool,
    ajustable: bool,
) -> (bool, bool) {
    let mesure = compte_sur_une_carte(contexte);
    let entier_a_la_main = a_verifier
        && !ajustable
        && contexte.blocs.is_some_and(|blocs| couches > i64::from(blocs))
        && mesure.zip(carte).is_some_and(|(mesure, carte)| {
            mesure.total() + octets_projecteur(contexte.projecteur) + prise + marge_de_carte(carte.totale)
                <= carte.libre
        });
    // Son moteur ne compte pas : la ligne de son journal le dit, quand il l'écrit encore.
    let entier_si_dit = a_verifier
        && mesure.is_none()
        && couches > 0
        && carte.is_some_and(|carte| contexte.fichiers > 0.0 && contexte.fichiers + prise <= carte.libre);
    (entier_a_la_main, entier_si_dit)
}

/// Des marges en Mio, une par carte, telles que `LLAMA_ARG_FIT_TARGET` les prend.
fn en_mio(marges: &[f64]) -> String {
    let mio: Vec<String> = marges.iter().map(|marge| format!("{:.0}", marge / MIO)).collect();
    mio.join(",")
}

/// Ce que l'utilisateur apprend quand des couches sont sur le processeur ; rien quand toutes sont sur la carte.
pub(super) fn dire_en_partie(mises: u64, toutes: u64) -> Option<String> {
    (mises < toutes).then(|| {
        Probleme::new(Code::MoteurEnPartieSurLeProcesseur)
            .avec("processeur", toutes - mises)
            .avec("toutes", toutes)
            .texte()
    })
}
