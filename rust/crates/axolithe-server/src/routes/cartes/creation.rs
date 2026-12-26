//! La carte du moteur des créations sur un ordinateur qui en a plusieurs. Chaque création choisit la sienne
//! (`axolithe_machine::affectation::creation`) : une image se fait à côté du modèle de chat ouvert, qui continue de
//! répondre. Entre deux créations, le moteur attend là où la prochaine image se ferait ; il change de carte en
//! redémarrant (1,3 s mesuré), jamais sous une création qui n'est pas la sienne.

use std::collections::HashMap;
use std::sync::PoisonError;

use axolithe_core::file::Genre;
use axolithe_create::Media;
use axolithe_create::monde::{Besoin, CarteChoisie};
use axolithe_engines::etat::EtatModele;
use axolithe_machine::affectation::creation::{self, Ailleurs, ChatOuvert, Choisie, Moment};
use axolithe_machine::affectation::{Plan, Planificateur};
use axolithe_machine::cartes::Carte;

use super::{Affectation, local};
use crate::etat::Etat;

/// La prochaine création n'est pas connue : une image, qui tient partout.
const UNE_IMAGE: creation::Besoin = creation::Besoin {
    legere: true,
    octets: 0.0,
};

fn besoin_de(besoin: Besoin) -> creation::Besoin {
    creation::Besoin {
        legere: matches!(besoin.media, Media::Image | Media::Audio),
        octets: besoin.octets as f64,
    }
}

/// Le modèle de chat ouvert sur cet ordinateur (ou qui s'ouvre, `en_route`) ; rien quand il est fermé, distant, ou au
/// processeur seul.
fn chat_ouvert(etat: &Etat, en_route: bool) -> Option<ChatOuvert> {
    let ouvert = match etat.moteurs.chat.etat_seul() {
        EtatModele::Ready => true,
        EtatModele::Loading => en_route,
        EtatModele::Stopped | EtatModele::Stopping | EtatModele::Error => false,
    };
    let pose = etat.moteurs.chat.pose().filter(|_| ouvert && local(etat))?;
    let ailleurs = match (pose.entier, pose.reserve) {
        (true, _) => Ailleurs::Rien,
        (false, true) => Ailleurs::Reserve,
        (false, false) => Ailleurs::Partage,
    };
    Some(ChatOuvert {
        cartes: pose.cartes.filter(|cartes| !cartes.is_empty())?,
        ailleurs,
    })
}

impl Affectation {
    /// L'ordinateur a plusieurs cartes, et Axolithe les distribue.
    pub fn plusieurs(&self) -> bool {
        self.deja_lu()
            .is_some_and(|planificateur| !planificateur.rien_a_choisir())
    }

    /// La carte que cette création prendrait maintenant.
    pub async fn choisir(&self, besoin: Besoin) -> CarteChoisie {
        let compte = match self.plan().await {
            Some((planificateur, plan)) if !planificateur.rien_a_choisir() => Some(plan),
            Some(_) | None => None,
        };
        let choisie = match (&compte, self.etat()) {
            (Some(plan), Some(etat)) => {
                let chat = chat_ouvert(&etat, false);
                self.compter(plan, besoin_de(besoin), chat.as_ref()).await
            }
            (Some(_) | None, _) => None,
        };
        match choisie {
            Some(choisie) => self.nommer(choisie),
            None => CarteChoisie {
                rang: self.carte_des_creations(),
                ..CarteChoisie::default()
            },
        }
    }

    fn nommer(&self, choisie: Choisie) -> CarteChoisie {
        CarteChoisie {
            rang: self.rang(Some(&choisie.carte)),
            id: Some(choisie.carte),
            chat_reste: choisie.chat_reste,
        }
    }

    async fn compter(&self, plan: &Plan, besoin: creation::Besoin, chat: Option<&ChatOuvert>) -> Option<Choisie> {
        // La mémoire libre ne compte qu'à côté du chat : sans lui, la plus grande carte sert, sans question.
        let mut libres: HashMap<String, f64> = HashMap::new();
        if let Some(chat) = chat {
            let sienne = self.carte_de_la_generation();
            for carte in plan.cartes.iter().filter(|carte| !chat.cartes.contains(&carte.id)) {
                let lue = self.memoire_de(&carte.id).await;
                // Ce que le moteur des créations y tient déjà est à la création.
                let libre = match lue {
                    Some(_) if sienne.as_ref() == Some(&carte.id) => carte.memory,
                    Some(lue) => lue.libre + self.rendu_par_la_dictee(&carte.id),
                    None => carte.memory,
                };
                libres.insert(carte.id.clone(), libre);
            }
        }
        let (totale, libre) = axolithe_machine::direct::memoire_vive();
        creation::choisir(
            plan,
            besoin,
            &Moment {
                chat,
                libre: &|carte: &Carte| libres.get(&carte.id).copied().unwrap_or(0.0),
                vive: (totale as f64, libre as f64),
            },
        )
    }

    /// La création a sa place : cette carte est la sienne jusqu'à sa fin.
    pub fn prendre(&self, choisie: CarteChoisie) {
        *self.choisie.write().unwrap_or_else(PoisonError::into_inner) = choisie.id.map(|carte| Choisie {
            carte,
            chat_reste: choisie.chat_reste,
        });
    }

    /// La carte de la création en cours ; rien sans création, ou sur un ordinateur d'une carte.
    pub(super) fn en_cours(&self) -> Option<Choisie> {
        let choisie = self.choisie.read().unwrap_or_else(PoisonError::into_inner).clone()?;
        let etat = self.etat()?;
        super::super::moteurs::occupe(&etat, &[Genre::Creation]).then_some(choisie)
    }

    /// La carte habituelle des créations, quand celle en cours en a pris une autre.
    pub fn plus_grande(&self) -> Option<CarteChoisie> {
        let prise = self.en_cours()?.carte;
        let habituelle = self.dernier()?.placement.generation.first().cloned()?;
        (habituelle != prise).then(|| {
            self.nommer(Choisie {
                carte: habituelle,
                chat_reste: false,
            })
        })
    }

    /// Là où le moteur attend, `chat` ouvert ou sur le point de l'être : où une image se ferait à côté de lui.
    pub(super) async fn au_repos(&self, plan: &Plan, chat: Option<ChatOuvert>) -> Option<Choisie> {
        // Ce que la mémoire vive permet se verra à la création.
        let chat = chat.map(|chat| ChatOuvert {
            ailleurs: match chat.ailleurs {
                Ailleurs::Reserve | Ailleurs::Rien => Ailleurs::Rien,
                Ailleurs::Partage => Ailleurs::Partage,
            },
            ..chat
        });
        self.compter(plan, UNE_IMAGE, chat.as_ref()).await
    }

    /// La carte où démarrer le moteur : celle de la création en cours, sinon celle où il attend.
    pub(super) async fn carte_du_moteur(&self, planificateur: &Planificateur, plan: &Plan) -> Option<String> {
        if planificateur.rien_a_choisir() {
            return None;
        }
        let chat = self.etat().and_then(|etat| chat_ouvert(&etat, true));
        self.au_repos(plan, chat).await.map(|choisie| choisie.carte)
    }

    /// Le modèle de chat, sorti pour une création, va revenir : le moteur ira où une image se fera à côté de lui. Faux
    /// quand il n'y a pas à en changer.
    pub async fn laisser_la_place(&self) -> bool {
        if !self.plusieurs() {
            return false;
        }
        let Some(plan) = self.dernier() else { return false };
        let chat = ChatOuvert {
            cartes: plan.placement.llm.clone(),
            ailleurs: Ailleurs::Rien,
        };
        match self.au_repos(&plan, Some(chat)).await {
            Some(choisie) => {
                self.prendre(self.nommer(choisie));
                true
            }
            None => false,
        }
    }

    /// Le modèle de chat vient de s'ouvrir ou de se fermer : le moteur qui ne fait rien va l'attendre sur la bonne carte.
    pub async fn suivre_le_chat(&self) {
        let Some(etat) = self.etat() else { return };
        if self.plan().await.is_some() && self.plusieurs() {
            etat.moteur_python.changer_de_carte().await;
        }
    }

    /// Une création de ce média laisserait-elle le modèle de chat ouvert ? (Son poids n'est pas connu ici.)
    pub async fn laisse_le_chat(&self, media: &str) -> bool {
        if !self.plusieurs() {
            return self.etat().is_some_and(|etat| super::chat_a_part(&etat));
        }
        let media = Media::depuis(Some(media));
        self.choisir(Besoin { media, octets: 0 }).await.chat_reste
    }
}
