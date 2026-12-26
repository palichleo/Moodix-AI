//! Le fil d'événements vers la page : chaque événement a un numéro, dans l'ordre, et le fil garde les derniers.
//! Une page qui revient après une coupure redonne le dernier numéro vu et reçoit ce qu'elle a manqué ; si c'est
//! trop ancien (ou d'un autre lancement), on lui dit `Trou` et elle relit tout.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use serde::Serialize;
use serde_json::Value;
use tokio::sync::broadcast;

/// Ce dont parle un événement. La liste grandit avec les étapes du portage.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Genre {
    /// Ce que `/api/status` répond, quand cela change.
    Etat,
    /// Un tour de l'agent : son état, les mots du modèle à mesure, ce qu'il attend de l'utilisateur.
    Tour,
    /// Une conversation écrite par le serveur : sa révision, pour les pages qui la montrent.
    Conversation,
    /// Les projets, tels que `GET /api/projects` les répond, quand une fenêtre en change un.
    Projets,
    /// Une prise changée par le serveur (un avis posé par l'agent).
    Prise,
    /// La file des créations : ce que `GET /api/file` répond, à chaque changement.
    Creations,
    /// Une bobine écrite, par la page ou par le serveur : son projet, son identifiant, sa révision.
    Bobine,
    /// La conversion d'un modèle : où elle en est.
    Conversion,
    /// Une maquette à dessiner pour l'outil `preview` : une page ouverte la prend.
    Apercu,
    /// Les versions des maquettes d'une conversation, ou ce que leurs fichiers contiennent, ont changé.
    Maquettes,
    /// Un programme laissé en marche par l'agent : il part, sa dernière ligne change, il finit.
    Programme,
    /// La même question posée à chaque fichier : la lecture avance, attend, se met en pause ou finit.
    Lecture,
    /// Ce qu'une réponse a retenu (`conversation`, `rang` de son message, `etapes`), ou la liste des souvenirs à relire
    /// (`liste`).
    Memoire,
}

impl Genre {
    /// Le nom de l'événement dans le flux (`event:`).
    pub fn nom(self) -> &'static str {
        match self {
            Genre::Etat => "etat",
            Genre::Tour => "tour",
            Genre::Conversation => "conversation",
            Genre::Projets => "projets",
            Genre::Prise => "prise",
            Genre::Creations => "creations",
            Genre::Bobine => "bobine",
            Genre::Conversion => "conversion",
            Genre::Apercu => "apercu",
            Genre::Maquettes => "maquettes",
            Genre::Programme => "programme",
            Genre::Lecture => "lecture",
            Genre::Memoire => "memoire",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Evenement {
    pub numero: u64,
    pub genre: Genre,
    pub donnees: Value,
}

/// Ce que reçoit une page qui suit le fil.
#[derive(Debug, Clone, PartialEq)]
pub enum Recu {
    Evenement(Arc<Evenement>),
    /// Des événements ont été perdus pour elle : elle relit tout l'état, puis suit de nouveau.
    Trou,
}

pub struct Fil {
    interieur: Mutex<Interieur>,
    envoi: broadcast::Sender<Arc<Evenement>>,
    lancement: String,
}

struct Interieur {
    suivant: u64,
    gardes: VecDeque<Arc<Evenement>>,
    capacite: usize,
}

/// Les événements gardés par défaut pour les pages qui reviennent.
pub const GARDES: usize = 1024;

impl Fil {
    pub fn new(capacite: usize) -> Arc<Fil> {
        let capacite = capacite.max(1);
        let (envoi, _) = broadcast::channel(capacite);
        Arc::new(Fil {
            interieur: Mutex::new(Interieur {
                suivant: 1,
                gardes: VecDeque::with_capacity(capacite),
                capacite,
            }),
            envoi,
            lancement: uuid::Uuid::new_v4().to_string(),
        })
    }

    /// L'identifiant de ce lancement : une page qui le voit changer sait que les numéros recommencent.
    pub fn lancement(&self) -> &str {
        &self.lancement
    }

    fn verrou(&self) -> MutexGuard<'_, Interieur> {
        // Rien n'est laissé à moitié sous ce verrou : repris tel quel après une panique ailleurs.
        self.interieur.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Le numéro du dernier événement publié (0 : aucun).
    pub fn dernier(&self) -> u64 {
        self.verrou().suivant - 1
    }

    /// Une page suit le fil en ce moment.
    pub fn est_suivi(&self) -> bool {
        self.envoi.receiver_count() > 0
    }

    /// Publie un événement ; son numéro.
    pub fn publier(&self, genre: Genre, donnees: Value) -> u64 {
        let mut interieur = self.verrou();
        let numero = interieur.suivant;
        interieur.suivant += 1;
        let evenement = Arc::new(Evenement { numero, genre, donnees });
        interieur.gardes.push_back(evenement.clone());
        if interieur.gardes.len() > interieur.capacite {
            interieur.gardes.pop_front();
        }
        // Envoyé sous le verrou : une page qui s'abonne voit soit l'événement gardé, soit l'envoi, jamais rien.
        // Personne n'écoute : rien à faire.
        let _ = self.envoi.send(evenement);
        numero
    }

    /// Suit le fil à partir du numéro `depuis` (le dernier vu), ou de maintenant.
    pub fn suivre(self: &Arc<Self>, depuis: Option<u64>) -> Suite {
        let interieur = self.verrou();
        let dernier = interieur.suivant - 1;
        let reception = self.envoi.subscribe();
        let mut suite = Suite {
            fil: self.clone(),
            en_attente: VecDeque::new(),
            reception,
            vu: dernier,
            trou: false,
        };
        if let Some(depuis) = depuis {
            match manques(&interieur, depuis, dernier) {
                Some(manques) => {
                    suite.en_attente = manques;
                    suite.vu = depuis;
                }
                None => suite.trou = true,
            }
        }
        suite
    }
}

/// Les événements après `depuis`, s'ils sont tous gardés ; `None` s'il en manque ou si `depuis` est d'ailleurs.
fn manques(interieur: &Interieur, depuis: u64, dernier: u64) -> Option<VecDeque<Arc<Evenement>>> {
    if depuis > dernier {
        return None;
    }
    if depuis == dernier {
        return Some(VecDeque::new());
    }
    let premier = interieur.gardes.front().map(|evenement| evenement.numero)?;
    if premier > depuis + 1 {
        return None;
    }
    Some(
        interieur
            .gardes
            .iter()
            .filter(|evenement| evenement.numero > depuis)
            .cloned()
            .collect(),
    )
}

/// Une page qui suit le fil.
pub struct Suite {
    fil: Arc<Fil>,
    en_attente: VecDeque<Arc<Evenement>>,
    reception: broadcast::Receiver<Arc<Evenement>>,
    vu: u64,
    trou: bool,
}

impl Suite {
    /// Le prochain événement, ou `Trou` quand des événements ont été perdus pour cette page.
    pub async fn prochain(&mut self) -> Recu {
        if self.trou {
            self.trou = false;
            return Recu::Trou;
        }
        loop {
            if let Some(evenement) = self.en_attente.pop_front() {
                if evenement.numero > self.vu {
                    self.vu = evenement.numero;
                    return Recu::Evenement(evenement);
                }
                continue;
            }
            match self.reception.recv().await {
                Ok(evenement) if evenement.numero > self.vu => {
                    self.vu = evenement.numero;
                    return Recu::Evenement(evenement);
                }
                // Déjà donné avec ce qui était gardé.
                Ok(_) => {}
                Err(broadcast::error::RecvError::Lagged(_)) => {
                    let interieur = self.fil.verrou();
                    let dernier = interieur.suivant - 1;
                    match manques(&interieur, self.vu, dernier) {
                        Some(manques) => self.en_attente = manques,
                        None => {
                            self.vu = dernier;
                            return Recu::Trou;
                        }
                    }
                }
                // Le fil vit autant que cette suite, qui le tient : la fermeture n'arrive pas. Dit comme un trou.
                Err(broadcast::error::RecvError::Closed) => return Recu::Trou,
            }
        }
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    async fn recu(suite: &mut Suite) -> Recu {
        tokio::time::timeout(moodix_essais::AU_PLUS, suite.prochain())
            .await
            .expect("un événement arrive")
    }

    fn numero(recu: Recu) -> u64 {
        match recu {
            Recu::Evenement(evenement) => evenement.numero,
            Recu::Trou => panic!("trou inattendu"),
        }
    }

    #[tokio::test]
    async fn les_numeros_se_suivent() {
        let fil = Fil::new(8);
        assert_eq!(fil.dernier(), 0);
        assert_eq!(fil.publier(Genre::Etat, json!(1)), 1);
        assert_eq!(fil.publier(Genre::Tour, json!(2)), 2);
        assert_eq!(fil.dernier(), 2);
    }

    #[tokio::test]
    async fn suivre_de_maintenant_ne_redonne_rien() {
        let fil = Fil::new(8);
        fil.publier(Genre::Etat, json!("avant"));
        let mut suite = fil.suivre(None);
        fil.publier(Genre::Etat, json!("apres"));
        let Recu::Evenement(evenement) = recu(&mut suite).await else {
            panic!("trou")
        };
        assert_eq!((evenement.numero, evenement.donnees.clone()), (2, json!("apres")));
    }

    #[tokio::test]
    async fn une_page_qui_revient_recoit_ce_qu_elle_a_manque() {
        let fil = Fil::new(8);
        for n in 1..=5 {
            fil.publier(Genre::Etat, json!(n));
        }
        let mut suite = fil.suivre(Some(2));
        fil.publier(Genre::Etat, json!(6));
        let mut vus = Vec::new();
        for _ in 0..4 {
            vus.push(numero(recu(&mut suite).await));
        }
        assert_eq!(vus, vec![3, 4, 5, 6]);
    }

    #[tokio::test]
    async fn trop_ancien_ou_d_un_autre_lancement_c_est_un_trou() {
        let fil = Fil::new(3);
        for n in 1..=10 {
            fil.publier(Genre::Etat, json!(n));
        }
        let mut ancienne = fil.suivre(Some(2));
        assert_eq!(recu(&mut ancienne).await, Recu::Trou);
        let mut autre = fil.suivre(Some(99));
        assert_eq!(recu(&mut autre).await, Recu::Trou);
        fil.publier(Genre::Etat, json!(11));
        assert_eq!(numero(recu(&mut autre).await), 11);
        // Le premier gardé suit juste le dernier vu : rien n'est perdu.
        let mut juste = fil.suivre(Some(8));
        assert_eq!(numero(recu(&mut juste).await), 9);
    }

    #[tokio::test]
    async fn une_page_en_retard_recoit_un_trou_puis_la_suite() {
        let fil = Fil::new(4);
        let mut suite = fil.suivre(None);
        for n in 1..=10 {
            fil.publier(Genre::Etat, json!(n));
        }
        assert_eq!(recu(&mut suite).await, Recu::Trou);
        fil.publier(Genre::Etat, json!(11));
        assert_eq!(numero(recu(&mut suite).await), 11);
    }

    #[tokio::test]
    async fn rien_ne_manque_ni_ne_se_repete_quand_tout_arrive_a_la_fois() {
        let fil = Fil::new(GARDES);
        let mut suite = fil.suivre(Some(0));
        let mut ecrivains = Vec::new();
        for _ in 0..8 {
            let fil = fil.clone();
            ecrivains.push(tokio::spawn(async move {
                for n in 0..100 {
                    fil.publier(Genre::Tour, json!(n));
                    tokio::task::yield_now().await;
                }
            }));
        }
        let mut vus = Vec::new();
        for _ in 0..800 {
            vus.push(numero(recu(&mut suite).await));
        }
        for ecrivain in ecrivains {
            ecrivain.await.unwrap();
        }
        assert_eq!(vus, (1..=800).collect::<Vec<_>>());
    }
}
