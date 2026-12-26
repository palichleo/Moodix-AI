//! La conversation du modèle : gardée quand une création prend sa carte et rendue à son retour, son début lu
//! d'avance ; et ce que son gabarit écoute de la réflexion.

use moodix_core::Annulation;
use moodix_core::file::{Case, empreinte};
use moodix_models::effort::Effort;
use moodix_models::moe::TypeContexte;
use moodix_models::placement::Placement;
use serde_json::Value;
use sha2::{Digest, Sha256};

use super::porte::Porte;
use super::reprise::{self, Ouvert};
use super::reserve::{Depart, Poids, REPONSE, Voulue};
use super::{Contexte, Lancement, Moteur, Pour, Raison};
use crate::etat::EtatModele;

/// Avec quoi ce lancement garde ses conversations.
fn genre(placement: &Placement) -> TypeContexte {
    let sien = |genre: &TypeContexte| placement.args.iter().any(|arg| arg == genre.nom());
    let genres = [TypeContexte::Q8_0, TypeContexte::Q4_0];
    genres.into_iter().find(sien).unwrap_or(TypeContexte::F16)
}

impl Moteur {
    /// Laisse la carte à une création. Ce que le modèle a lu à la place `garder` est gardé pour son retour quand il y gagne
    /// (reprise.rs) ; rien : l'utilisateur ne garde pas ses conversations.
    pub async fn ceder(&self, garder: Option<u16>) {
        let etait_pret = self.etat_seul() == EtatModele::Ready;
        let gardee = match garder.filter(|_| etait_pret) {
            Some(place) => self.garder_la_conversation(place).await,
            None => false,
        };
        self.arreter_pour(Raison::Creation).await;
        if etait_pret && !gardee {
            self.oublier_la_reprise();
        }
    }

    /// La conversation gardée pour le retour du modèle n'est plus sur le disque.
    pub fn oublier_la_reprise(&self) {
        if let Some(reprise) = &self.reprise {
            reprise.oublier();
        }
    }

    /// Elle, et tout ce que l'utilisateur a écrit : les débuts où sont ses consignes.
    pub fn oublier_la_conversation(&self) {
        self.oublier_la_reprise();
        if let Some(debuts) = &self.debuts {
            debuts.oublier_les_consignes();
        }
    }

    /// À appeler avant d'envoyer `corps` à cette place : elle y attend que la réserve commune ait de quoi la tenir (reserve),
    /// et, vide, reçoit le début que le modèle a déjà lu (debut.rs). Ce qui est rendu se garde jusqu'à la fin de la réponse.
    pub async fn preparer_la_place(&self, case: Case, corps: &Value, pour: Pour, arret: &Annulation) -> Option<Depart> {
        let porte = self.porte()?;
        let depart = self.partir(&porte, case, corps, arret).await;
        if let Some(debuts) = &self.debuts {
            if depart.as_ref().is_some_and(|depart| depart.revient) {
                debuts.revient(case.numero, corps);
            } else {
                let lecture = self.lecture();
                debuts.preparer(&porte, case.numero, corps, pour, lecture, arret).await;
            }
        }
        depart
    }

    /// Avant de prendre une case pour un sous-agent : il y attend que la mémoire tienne une conversation de plus, s'il n'a encore
    /// rien lu.
    pub async fn accueillir(&self, conversation: &str, arret: &Annulation) {
        if let Some(porte) = self.porte().filter(|_| self.reserve.compte()) {
            self.reserve.accueillir(&porte, empreinte(conversation), arret).await;
        }
    }

    /// Le sous-agent de cette conversation a rendu son travail : elle laisse sa place aux autres.
    pub fn congedier(&self, conversation: &str) {
        self.reserve.congedier(empreinte(conversation));
    }

    async fn partir(&self, porte: &Porte, case: Case, corps: &Value, arret: &Annulation) -> Option<Depart> {
        if !self.reserve.compte() {
            return None;
        }
        let (client, adresse) = (self.client().ok()?, self.adresse()?);
        // Pas compté, un jeton fait deux octets au moins, presque toujours.
        let lue = match crate::contexte::compter(client, &adresse, corps).await {
            Ok(compte) => compte.used,
            Err(_) => corps.to_string().len() as u64 / 2,
        };
        let ecrite = corps.get("max_tokens").and_then(Value::as_u64).unwrap_or(REPONSE);
        let voulue = Voulue {
            place: case.numero,
            qui: case.qui,
            rang: case.rang,
            jetons: lue + ecrite.min(REPONSE),
        };
        let vider = |place| {
            if let Some(debuts) = &self.debuts {
                debuts.vider(place);
            }
        };
        self.reserve.partir(porte, voulue, vider, arret).await
    }

    /// À appeler dès qu'il répond : un début manque peut-être.
    pub fn dire_le_debut_qui_manque(&self) {
        if let Some(debuts) = &self.debuts {
            debuts.dire_ce_qui_manque();
        }
    }

    /// Attend qu'un début soit à lire, pour `lire_le_debut`.
    pub async fn debut_voulu(&self) {
        match &self.debuts {
            Some(debuts) => debuts.voulu().await,
            None => std::future::pending().await,
        }
    }

    /// Lit d'avance, à cette place vide, le début qui manque, et le garde ; à lâcher dès que quelqu'un lui demande autre chose.
    pub async fn lire_le_debut(&self, place: u16) {
        let (par_jeton, ferme) = {
            let interieur = self.verrou();
            let par_jeton = interieur.ouvert.as_ref().map(|ouvert| ouvert.par_jeton);
            let ferme = interieur.demarrage.as_ref().map(|demarrage| demarrage.arret.clone());
            (par_jeton, ferme)
        };
        let (Some(debuts), Some(porte), Some(par_jeton), Some(ferme)) = (&self.debuts, self.porte(), par_jeton, ferme)
        else {
            return;
        };
        tokio::select! {
            () = debuts.lire(&porte, place, self.lecture(), par_jeton) => {}
            () = ferme.annulee() => {}
        }
    }

    /// De quoi parler au programme lancé.
    pub(super) fn porte(&self) -> Option<Porte> {
        let (port, cle) = self.verrou().adresse.clone()?;
        let client = self.client().ok()?.clone();
        Some(Porte { client, port, cle })
    }

    /// Les jetons qu'il lit par seconde, au mieux de ce qu'il a montré.
    pub(super) fn lecture(&self) -> Option<f64> {
        let (constat, vue) = {
            let interieur = self.verrou();
            (interieur.constat.cle.clone(), interieur.constat.lecture)
        };
        reprise::lecture(&self.options.constats.lire(&constat).reponses, vue)
    }

    /// Ce que ce lancement fera de sa conversation, d'après ce que son moteur sait garder et ce qu'elle pèse.
    pub(super) fn ouvert(&self, contexte: &Contexte, placement: &Placement, devine: bool) -> Option<Ouvert> {
        self.reprise.as_ref().filter(|_| contexte.garde)?;
        let lancement = &contexte.lancement;
        let jetons = f64::from(lancement.contexte);
        let genre = genre(placement);
        let mesure = contexte.comptes.a(1).de(genre);
        let mesure = mesure.or_else(|| moodix_models::moe::estimer(contexte.compte.as_ref()?, jetons, genre))?;
        // Le même fichier au même endroit : un modèle ou un moteur remplacé ne reprend rien.
        let fichier = |chemin: &str| {
            let infos = std::fs::metadata(chemin).ok();
            infos.map(|infos| (infos.len(), infos.modified().ok()))
        };
        let distinguer = |lancement: &Lancement| {
            format!(
                "{lancement:?} {} {} {:?} {:?}",
                contexte.remplacement,
                genre.nom(),
                fichier(&contexte.modele),
                fichier(&lancement.moteur)
            )
        };
        // Un début vaut à toutes les tailles de contexte ; pas quand ce qui devine les mots n'en a pas lu autant.
        let sans_contexte = Lancement {
            contexte: 0,
            ..lancement.clone()
        };
        let modele = Sha256::digest(format!("{} {devine}", distinguer(&sans_contexte)));
        Some(Ouvert {
            cle: distinguer(lancement),
            modele: hex::encode(&modele[..8]),
            par_jeton: mesure.contexte / jetons,
        })
    }

    /// Ce que pèse une conversation de ce lancement, rangée en mémoire vive.
    pub(super) fn poids(&self, contexte: &Contexte, placement: &Placement) -> Poids {
        let genre = genre(placement);
        let fixe = contexte.comptes.par_place(genre);
        let toute = contexte.comptes.a(1).de(genre).map_or(0.0, |mesure| mesure.contexte);
        Poids {
            par_jeton: (toute - fixe).max(0.0) / f64::from(contexte.lancement.contexte),
            fixe,
        }
    }

    async fn garder_la_conversation(&self, place: u16) -> bool {
        let ouvert = self.verrou().ouvert.clone();
        let (Some(reprise), Some(ouvert), Some(porte), Some(lecture)) =
            (&self.reprise, ouvert, self.porte(), self.lecture())
        else {
            return false;
        };
        reprise.garder(&porte, place, &ouvert, lecture).await
    }

    /// Avant d'être dit prêt, le modèle qui revient d'une création reprend sa conversation.
    pub(super) async fn rendre_la_conversation(&self, arret: &Annulation) -> bool {
        let (ouvert, places) = {
            let interieur = self.verrou();
            (interieur.ouvert.clone(), interieur.places)
        };
        let (Some(reprise), Some(porte)) = (&self.reprise, self.porte()) else {
            return false;
        };
        reprise.rendre(&porte, places, ouvert.as_ref(), arret).await
    }

    /// Ce que le gabarit du modèle de chat écoute de la réflexion (ecoute.rs), demandé avant sa première réponse.
    pub(super) async fn ecouter(&self, arret: &Annulation) -> Option<Effort> {
        let tirage = self.verrou().du_chat.clone()?.1;
        let porte = self.porte()?;
        tokio::select! {
            effort = porte.effort(tirage) => effort,
            () = arret.annulee() => None,
        }
    }
}
