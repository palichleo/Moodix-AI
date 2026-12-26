//! Un seul veilleur pour tout le serveur : il lit, du plus ancien au plus récent, les messages inscrits à la fin des réponses,
//! et demande au modèle s'il y a quelque chose à retenir. Un travail de fond : ce que l'utilisateur attend lui reprend la
//! place aussitôt, et le message se relit ensuite. Rien n'est gardé ici : un arrêt d'Axolithe ne perd rien.

use std::ops::ControlFlow;
use std::time::Duration;

use serde_json::Value;
use tokio::sync::Notify;

use axolithe_agent::passages::demande::{Demander, Echec, EtatModele as EtatDuPassage, Reponse};
use axolithe_agent::passages::memoire::retenir;
use axolithe_core::Probleme;
use axolithe_core::file::{Demande, Genre, Lieu, Politique, Rang};
use axolithe_engines::etat::EtatModele;
use axolithe_store::souvenirs::a_retenir::{self, ALire, Trouve};
use axolithe_store::souvenirs::{self, etapes};

use super::dire;
use crate::etat::Etat;
use crate::routes::tours::{PourUnPassage, cases_du_chat, compte, modele_actuel};

/// Ce que le veilleur attend au plus avant de regarder de nouveau : une question ratée se repose après.
const REGARD: Duration = Duration::from_secs(30);

/// Ce qui réveille le veilleur : une réponse finie, un modèle prêt.
#[derive(Default)]
pub struct Reveil(Notify);

impl Reveil {
    pub fn sonner(&self) {
        self.0.notify_one();
    }
}

pub fn au_lancement(etat: &Etat) {
    let etat = etat.clone();
    tokio::spawn(async move {
        let veiller = async {
            loop {
                if let Err(probleme) = tout_lire(&etat).await {
                    tracing::warn!("Mémoire : {probleme}");
                }
                let _ = tokio::time::timeout(REGARD, etat.a_retenir.0.notified()).await;
            }
        };
        tokio::select! {
            () = veiller => {}
            () = etat.arret.annulee() => {}
        }
    });
}

/// Lit chaque message qui attend, tant qu'un modèle peut répondre.
async fn tout_lire(etat: &Etat) -> Result<(), Probleme> {
    while pret(etat) && prochain(etat, dehors(etat)).await?.is_some() {
        if lire_le_prochain(etat).await?.is_break() {
            break;
        }
    }
    Ok(())
}

/// Le message que peut lire un modèle qui répond `dehors` ; aucun, et rien n'attend plus, quand la mémoire est éteinte.
async fn prochain(etat: &Etat, dehors: String) -> Result<Option<ALire>, Probleme> {
    let prochain = move |connexion: &mut _| match souvenirs::allumee(connexion)? {
        true => a_retenir::prochain(connexion, &dehors),
        false => a_retenir::vider(connexion).map(|()| None),
    };
    etat.base.faire(prochain).await
}

/// Le service en ligne qui reçoit ce qu'on demande au modèle du moment ; vide : rien ne quitte la maison.
fn dehors(etat: &Etat) -> String {
    let connexion = etat.distants.modele.connexion();
    connexion.map_or_else(String::new, |une| compte(&une).dehors().to_string())
}

/// Le modèle du moment, tant que ce qu'on lui demande part au même endroit : l'utilisateur peut en choisir un autre entre deux
/// questions.
struct AuMemeEndroit<'a> {
    modele: PourUnPassage,
    etat: &'a Etat,
    dehors: &'a str,
}

impl Demander for AuMemeEndroit<'_> {
    fn etat(&self) -> EtatDuPassage {
        self.modele.etat()
    }

    /// Rien ne presse : une question attend sa place derrière tous les autres, et ce n'est pas un essai raté.
    async fn attendre(&self, corps: &Value) {
        self.modele.attendre_sa_place(corps).await;
    }

    async fn demander(&self, corps: Value, bref: bool) -> Result<Reponse, Echec> {
        if dehors(self.etat) != self.dehors {
            return Err(Echec::Autre("un autre modèle a été choisi".into()));
        }
        self.modele.demander(corps, bref).await
    }
}

fn pret(etat: &Etat) -> bool {
    etat.distants.modele.connexion().is_some() || etat.moteurs.chat.etat_seul() == EtatModele::Ready
}

/// Pose la question pour le prochain message, et écrit ce qui y est trouvé. `Break` : plus rien à demander pour l'instant.
async fn lire_le_prochain(etat: &Etat) -> Result<ControlFlow<()>, Probleme> {
    let demande = Demande::new(Genre::Memoire, &cases_du_chat(etat), true)
        .de_rang(Rang::Fond)
        .de("memoire");
    let Ok(place) = etat.file.prendre(demande, Politique::Attendre).await else {
        return Ok(ControlFlow::Break(()));
    };
    // Le modèle a pu partir pendant l'attente.
    if !pret(etat) {
        return Ok(ControlFlow::Break(()));
    }
    // Lu une fois la place obtenue : il a pu être modifié, ou d'autres souvenirs écrits, depuis.
    let ici = dehors(etat);
    let Some(message) = prochain(etat, ici.clone()).await? else {
        return Ok(ControlFlow::Break(()));
    };
    let (fournisseur, vue) = modele_actuel(etat).await?;
    let modele = AuMemeEndroit {
        modele: PourUnPassage {
            fournisseur,
            etat: EtatDuPassage {
                pret: true,
                vision: vue.vision,
                local: vue.local,
            },
            case: place.case(),
        },
        etat,
        dehors: &ici,
    };
    let (trouves, panne) = tokio::select! {
        lu = retenir(&modele, &message, None) => lu,
        // Un autre veut la place : ce n'était pas un essai.
        () = place.annulation().annulee() => return Ok(ControlFlow::Continue(())),
    };
    drop(place);
    let Some(panne) = panne else {
        ecrire(etat, message, trouves, false).await?;
        return Ok(ControlFlow::Continue(()));
    };
    // Le modèle parti en route, ou un autre choisi, ce message n'y est pour rien.
    if pret(etat) && dehors(etat) == ici {
        // Ni quand il répond trop tard parce qu'il travaille pour d'autres.
        let occupe = panne == Echec::Delai && etat.file.combien(Lieu::ModeleChat) > 0;
        tracing::info!("Message non lu par la mémoire : {panne:?}, modèle occupé : {occupe}");
        if !occupe {
            ecrire(etat, message, trouves, true).await?;
        }
    }
    Ok(ControlFlow::Break(()))
}

/// Écrit ce que `message` a donné ; `coupe` : les questions n'ont pas toutes eu leur réponse.
async fn ecrire(etat: &Etat, message: ALire, trouves: Vec<Trouve>, coupe: bool) -> Result<(), Probleme> {
    let reponses = etat
        .base
        .faire(move |connexion| {
            let ecrits = match coupe {
                true => a_retenir::rater(connexion, &message, &trouves)?,
                false => a_retenir::noter(connexion, &message, &trouves)?,
            };
            if !ecrits || trouves.is_empty() {
                return Ok(None);
            }
            // La réponse à ce message, et celles d'où venait ce qui vient de changer.
            let mut touchees = vec![(message.conversation, message.rang)];
            for ancien in trouves.iter().filter_map(|trouve| trouve.remplace.as_deref()) {
                touchees.extend(etapes::touchees(connexion, ancien)?);
            }
            touchees.sort();
            touchees.dedup();
            etapes::dites(connexion, touchees).map(Some)
        })
        .await?;
    if let Some(reponses) = reponses {
        dire(etat, reponses);
    }
    Ok(())
}
