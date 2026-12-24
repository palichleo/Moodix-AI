//! La file de travail unique : ce qui tourne sur chaque carte et ailleurs, ce qui attend, ce qui peut s'arrêter.
//! Elle remplace les verrous posés à la main de server.mjs (`runtime.active`, `chat.busy`, `exporting`,
//! `pickingFile`, `closing`…). Chaque travail dit les lieux qu'il tient, en partage ou seul ; deux travaux dont
//! les lieux se gênent ne tournent pas ensemble. L'ordre d'arrivée est tenu : un travail qui attend n'est jamais
//! doublé par un plus récent qui le gênerait. Tout travail tient l'application en partage : l'arrêt et la mise à
//! jour la prennent seuls, ils attendent donc la fin de ce qui tourne et passent avant ce qui arrive après eux.

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Instant;

use serde::Serialize;
use serde_json::json;
use tokio::sync::oneshot;

use crate::annulation::Annulation;
use crate::evenements::{Fil, Genre as GenreEvenement};

/// Ce qu'un travail tient.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Lieu {
    /// Une carte graphique, par le numéro que le moteur lui donne.
    Carte(u32),
    /// La lecture du film d'une prise par FFmpeg (son onde, sa bande d'images) : une à la fois, quelques secondes.
    Processeur,
    /// L'écriture des fichiers d'une bobine par FFmpeg, à la plus basse priorité : une à la fois, parfois des minutes.
    /// À part du processeur : une lecture de film n'attend jamais derrière un export (ARCHITECTURE.md § 5).
    Encodage,
    /// Le modèle de chat : une réponse, ou une demande à part (la baguette, un plan), à la fois.
    ModeleChat,
    /// Le moteur Python des créations : une demande longue (création, montage) à la fois.
    MoteurCreation,
    /// La dictée : une à la fois.
    Dictee,
    /// La voix : une réplique à la fois.
    Voix,
    /// La fenêtre de choix de fichier du système : une à la fois.
    ChoixFichier,
    /// L'application : tout travail la tient en partage, l'arrêt et la mise à jour seuls.
    Application,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Acces {
    Partage,
    Seul,
    /// Une case parmi `n` : jusqu'à `n` travaux tiennent le lieu ensemble (les réponses d'un modèle distant qui en
    /// accepte plusieurs à la fois) ; un travail qui le veut seul attend qu'ils aient tous fini.
    Parmi(u16),
}

/// Ce qu'est un travail : ce que la page en montre, et ce que les refus disent de qui tient la place.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Genre {
    Creation,
    ReponseChat,
    /// Une demande au modèle de chat hors d'une conversation : la baguette, le texte d'un plan, une bobine.
    DemandeChat,
    /// Un fichier lu pour la conversation, en fond (`Demande::de_fond`) : il laisse sa place à tout le reste.
    LectureFichiers,
    ChargementModeleChat,
    ExportBobine,
    LectureFilm,
    /// Un son apporté de l'ordinateur, converti pour une bobine : l'arrêt l'attend.
    ImportSon,
    Dictee,
    Voix,
    Telechargement,
    InstallationLlama,
    /// Une référence envoyée par la page : l'arrêt attend qu'elle soit gardée en entier.
    ImportReference,
    ChoixFichier,
    Arret,
    MiseAJour,
    Relance,
}

/// Prendre sa place en attendant son tour, ou seulement si elle est libre maintenant (les refus « en cours,
/// attendez » d'aujourd'hui).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Politique {
    Attendre,
    SiLibre,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Demande {
    pub genre: Genre,
    pub lieux: Vec<(Lieu, Acces)>,
    /// Le travail peut être arrêté par l'utilisateur (une création, une réponse) ; sinon il va à sa fin.
    pub annulable: bool,
    /// Un travail de fond, qui sait se refaire : dès qu'un autre veut sa place, il reçoit son signal d'arrêt, et l'autre
    /// attend seulement qu'il la rende, même en `SiLibre`.
    pub de_fond: bool,
}

impl Demande {
    pub fn de_fond(self) -> Self {
        Demande { de_fond: true, ..self }
    }

    pub fn new(genre: Genre, lieux: &[(Lieu, Acces)], annulable: bool) -> Self {
        Demande {
            genre,
            lieux: lieux.to_vec(),
            annulable,
            de_fond: false,
        }
    }
}

/// Pourquoi la place n'est pas donnée.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refus {
    /// Tenue (ou attendue avant) par un travail de ce genre.
    Occupe { par: Genre },
    /// Arrêté pendant qu'il attendait son tour.
    Annule,
    /// L'application se ferme : plus rien ne commence.
    Fermee,
}

/// Ce que la page voit d'un travail.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Vue {
    pub id: u64,
    pub genre: Genre,
    pub etat: EtatTravail,
    pub lieux: Vec<Lieu>,
    pub annulable: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum EtatTravail {
    EnCours,
    Attente,
}

struct Entree {
    id: u64,
    genre: Genre,
    lieux: Vec<(Lieu, Acces)>,
    annulable: bool,
    de_fond: bool,
    annulation: Annulation,
    /// Présent tant que le travail attend : le réveil qui lui donne sa place, ou son refus.
    reveil: Option<oneshot::Sender<Result<(), Refus>>>,
    depuis: Instant,
}

impl Entree {
    fn en_cours(&self) -> bool {
        self.reveil.is_none()
    }
}

struct Etat {
    suivant: u64,
    entrees: Vec<Entree>,
    fermee: bool,
}

pub struct File {
    etat: Mutex<Etat>,
    fil: Option<Arc<Fil>>,
}

/// Deux travaux se gênent s'ils tiennent un même lieu et que l'un des deux le veut seul (une case parmi `n` se partage
/// avec les autres cases : `cases_prises` compte).
fn genent(un: &[(Lieu, Acces)], autre: &[(Lieu, Acces)]) -> bool {
    un.iter().any(|(lieu, acces)| {
        autre
            .iter()
            .any(|(sien, son_acces)| sien == lieu && (*acces == Acces::Seul || *son_acces == Acces::Seul))
    })
}

/// Les cases d'un lieu que `lieux` veut parmi `n` sont toutes tenues par `devant`.
fn cases_prises<'a>(devant: impl Iterator<Item = &'a [(Lieu, Acces)]> + Clone, lieux: &[(Lieu, Acces)]) -> bool {
    lieux.iter().any(|(lieu, acces)| match acces {
        Acces::Parmi(n) => {
            devant
                .clone()
                .filter(|siens| siens.iter().any(|(sien, _)| sien == lieu))
                .count()
                >= usize::from(*n).max(1)
        }
        Acces::Partage | Acces::Seul => false,
    })
}

/// Qui empêche de tenir `lieux` maintenant, parmi `entrees`.
fn gene<'a>(entrees: impl Iterator<Item = &'a Entree> + Clone, lieux: &[(Lieu, Acces)]) -> Option<Genre> {
    entrees
        .clone()
        .filter(|entree| genent(&entree.lieux, lieux))
        // Ce qui tourne est nommé avant ce qui attend.
        .min_by_key(|entree| (!entree.en_cours(), entree.id))
        .or_else(|| {
            // Toutes les cases tenues : le premier qui en tient une est nommé.
            cases_prises(entrees.clone().map(|e| e.lieux.as_slice()), lieux)
                .then(|| entrees.clone().find(|e| partagent(&e.lieux, lieux)))
                .flatten()
        })
        .map(|entree| entree.genre)
}

/// Deux travaux veulent un même lieu, ensemble ou non ; l'application, que tous tiennent, ne compte pas.
fn partagent(un: &[(Lieu, Acces)], autre: &[(Lieu, Acces)]) -> bool {
    un.iter()
        .any(|(lieu, _)| *lieu != Lieu::Application && autre.iter().any(|(sien, _)| sien == lieu))
}

impl File {
    /// `fil` : où dire chaque changement (événement `file`), ou nulle part.
    pub fn new(fil: Option<Arc<Fil>>) -> Arc<File> {
        Arc::new(File {
            etat: Mutex::new(Etat {
                suivant: 1,
                entrees: Vec::new(),
                fermee: false,
            }),
            fil,
        })
    }

    fn verrou(&self) -> MutexGuard<'_, Etat> {
        // Chaque changement est fait en entier sous ce verrou : repris tel quel après une panique ailleurs.
        self.etat.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Prend une place pour `demande` ; la place est rendue quand elle est lâchée.
    pub async fn prendre(self: &Arc<Self>, demande: Demande, politique: Politique) -> Result<Place, Refus> {
        let mut lieux = demande.lieux;
        if !lieux.iter().any(|(lieu, _)| *lieu == Lieu::Application) {
            lieux.push((Lieu::Application, Acces::Partage));
        }
        let annulation = Annulation::new();
        let (id, reception) = {
            let mut etat = self.verrou();
            if etat.fermee {
                return Err(Refus::Fermee);
            }
            // Un travail de fond ne gêne qu'un autre travail de fond.
            let gene_ferme = gene(etat.entrees.iter().filter(|e| demande.de_fond || !e.de_fond), &lieux);
            // Même derrière un autre qui le gêne aussi ; pas pour une demande refusée, qui n'attendra pas.
            let prendra = gene_ferme.is_none() || politique == Politique::Attendre;
            let cedent = !demande.de_fond && prendra && gene(etat.entrees.iter(), &lieux).is_some();
            if cedent {
                let siens = |e: &&Entree| e.de_fond && (genent(&e.lieux, &lieux) || partagent(&e.lieux, &lieux));
                etat.entrees.iter().filter(siens).for_each(|e| e.annulation.annuler());
            }
            let id = etat.suivant;
            etat.suivant += 1;
            let mut entree = Entree {
                id,
                genre: demande.genre,
                lieux,
                annulable: demande.annulable,
                de_fond: demande.de_fond,
                annulation: annulation.clone(),
                reveil: None,
                depuis: Instant::now(),
            };
            let reception = match (gene_ferme, politique) {
                (None, _) if !cedent => None,
                (Some(par), Politique::SiLibre) => return Err(Refus::Occupe { par }),
                (None, _) | (Some(_), Politique::Attendre) => {
                    let (envoi, reception) = oneshot::channel();
                    entree.reveil = Some(envoi);
                    Some(reception)
                }
            };
            etat.entrees.push(entree);
            self.dire(&etat);
            (id, reception)
        };
        let mut garde = Garde {
            file: self.clone(),
            id,
            active: true,
        };
        if let Some(reception) = reception {
            // Un réveil perdu (la file lâchée) vaut une fermeture.
            reception.await.unwrap_or(Err(Refus::Fermee))?;
        }
        garde.active = false;
        Ok(Place {
            file: self.clone(),
            id,
            annulation,
        })
    }

    /// Arrête le travail `id` : celui qui attend quitte la file (sa demande répond `Annule`) ; celui qui tourne
    /// reçoit son signal d'arrêt s'il est annulable. Vrai si quelque chose a été fait.
    pub fn annuler(&self, id: u64) -> bool {
        let mut etat = self.verrou();
        let Some(position) = etat.entrees.iter().position(|entree| entree.id == id) else {
            return false;
        };
        let entree = &etat.entrees[position];
        if entree.en_cours() {
            if !entree.annulable {
                return false;
            }
            entree.annulation.annuler();
            return true;
        }
        let mut retiree = etat.entrees.remove(position);
        if let Some(reveil) = retiree.reveil.take() {
            // Celui qui attendait est peut-être parti : personne à prévenir.
            let _ = reveil.send(Err(Refus::Annule));
        }
        self.reevaluer(&mut etat);
        self.dire(&etat);
        true
    }

    /// Plus rien ne commence : ce qui attend reçoit `Fermee`, ce qui tourne va à sa fin (ou s'arrête si on l'annule).
    pub fn fermer(&self) {
        let mut etat = self.verrou();
        etat.fermee = true;
        etat.entrees.retain_mut(|entree| match entree.reveil.take() {
            Some(reveil) => {
                let _ = reveil.send(Err(Refus::Fermee));
                false
            }
            None => true,
        });
        self.dire(&etat);
    }

    /// Le signal d'arrêt donné à tout ce qui tourne et peut s'arrêter (une fermeture qui n'attend pas une création).
    pub fn annuler_tout(&self) {
        for entree in self
            .verrou()
            .entrees
            .iter()
            .filter(|entree| entree.en_cours() && entree.annulable)
        {
            entree.annulation.annuler();
        }
    }

    /// Ce qui tourne et ce qui attend, dans l'ordre d'arrivée.
    pub fn vue(&self) -> Vec<Vue> {
        vue(&self.verrou())
    }

    /// Ce qui tourne, avec depuis combien de millisecondes, pour le journal et l'arrêt.
    pub fn en_cours(&self) -> Vec<(Genre, u128)> {
        self.verrou()
            .entrees
            .iter()
            .filter(|entree| entree.en_cours())
            .map(|entree| (entree.genre, entree.depuis.elapsed().as_millis()))
            .collect()
    }

    fn liberer(&self, id: u64) {
        let mut etat = self.verrou();
        let avant = etat.entrees.len();
        etat.entrees.retain(|entree| entree.id != id);
        if etat.entrees.len() != avant {
            self.reevaluer(&mut etat);
            self.dire(&etat);
        }
    }

    /// Donne leur place à ceux qui attendent et ne gênent plus personne avant eux.
    fn reevaluer(&self, etat: &mut Etat) {
        for position in 0..etat.entrees.len() {
            if etat.entrees[position].en_cours() {
                continue;
            }
            let (avant, apres) = etat.entrees.split_at_mut(position);
            let Some(entree) = apres.first_mut() else { continue };
            if avant.iter().any(|autre| genent(&autre.lieux, &entree.lieux))
                || cases_prises(avant.iter().map(|autre| autre.lieux.as_slice()), &entree.lieux)
            {
                continue;
            }
            if let Some(reveil) = entree.reveil.take() {
                entree.depuis = Instant::now();
                // Parti entre-temps : sa garde rend la place.
                let _ = reveil.send(Ok(()));
            }
        }
    }

    fn dire(&self, etat: &Etat) {
        if let Some(fil) = &self.fil {
            fil.publier(GenreEvenement::File, json!({ "travaux": vue(etat) }));
        }
    }
}

fn vue(etat: &Etat) -> Vec<Vue> {
    etat.entrees
        .iter()
        .map(|entree| Vue {
            id: entree.id,
            genre: entree.genre,
            etat: if entree.en_cours() {
                EtatTravail::EnCours
            } else {
                EtatTravail::Attente
            },
            lieux: entree
                .lieux
                .iter()
                .map(|(lieu, _)| *lieu)
                .filter(|lieu| *lieu != Lieu::Application)
                .collect(),
            annulable: entree.annulable,
        })
        .collect()
}

/// Rend la place d'une demande abandonnée pendant qu'elle attendait (la page partie, un délai passé).
struct Garde {
    file: Arc<File>,
    id: u64,
    active: bool,
}

impl Drop for Garde {
    fn drop(&mut self) {
        if self.active {
            self.file.liberer(self.id);
        }
    }
}

/// Une place tenue : rendue quand elle est lâchée.
pub struct Place {
    file: Arc<File>,
    id: u64,
    annulation: Annulation,
}

impl Place {
    pub fn id(&self) -> u64 {
        self.id
    }

    /// Le signal d'arrêt de ce travail, que le travail lit ou attend.
    pub fn annulation(&self) -> &Annulation {
        &self.annulation
    }
}

impl Drop for Place {
    fn drop(&mut self) {
        self.file.liberer(self.id);
    }
}

impl std::fmt::Debug for Place {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Place").field("id", &self.id).finish()
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use crate::evenements::Recu;
    use std::time::Duration;

    fn carte(genre: Genre, numero: u32) -> Demande {
        Demande::new(genre, &[(Lieu::Carte(numero), Acces::Seul)], true)
    }

    async fn libre(file: &Arc<File>, demande: Demande) -> Result<Place, Refus> {
        file.prendre(demande, Politique::SiLibre).await
    }

    fn attendre(file: &Arc<File>, demande: Demande) -> tokio::task::JoinHandle<Result<Place, Refus>> {
        let file = file.clone();
        tokio::spawn(async move { file.prendre(demande, Politique::Attendre).await })
    }

    async fn bientot<T>(tache: tokio::task::JoinHandle<T>) -> T {
        tokio::time::timeout(moodix_essais::AU_PLUS, tache)
            .await
            .expect("la tâche finit")
            .expect("sans panique")
    }

    async fn laisser_tourner() {
        tokio::time::sleep(Duration::from_millis(30)).await;
    }

    /// Un travail de fond s'arrête dès qu'un autre veut sa place : l'autre l'attend, même en `SiLibre`, et passe aussitôt.
    #[tokio::test]
    async fn un_travail_de_fond_laisse_sa_place() {
        for acces in [Acces::Seul, Acces::Parmi(1)] {
            let file = File::new(None);
            let chat = |genre| Demande::new(genre, &[(Lieu::ModeleChat, acces)], true);
            let fond = || chat(Genre::LectureFichiers).de_fond();
            let tenu = libre(&file, fond()).await.unwrap();
            // Un autre travail de fond ne le chasse pas ; ce qui ne le gêne pas non plus.
            let refus = libre(&file, fond()).await.unwrap_err();
            assert_eq!(
                refus,
                Refus::Occupe {
                    par: Genre::LectureFichiers
                }
            );
            let ailleurs = libre(&file, carte(Genre::Creation, 0)).await.unwrap();
            assert!(!tenu.annulation().est_annulee());
            let voulue = chat(Genre::ReponseChat);
            let reponse = tokio::spawn({
                let file = file.clone();
                async move { libre(&file, voulue).await }
            });
            bientot(tokio::spawn({
                let arret = tenu.annulation().clone();
                async move { arret.annulee().await }
            }))
            .await;
            assert!(!reponse.is_finished());
            // Rendue, elle est à l'autre : le fond, qui la redemande, la voit prise, et n'arrête personne.
            drop(tenu);
            let reponse = bientot(reponse).await.unwrap();
            let refus = libre(&file, fond()).await.unwrap_err();
            assert_eq!(
                refus,
                Refus::Occupe {
                    par: Genre::ReponseChat
                }
            );
            assert!(!reponse.annulation().est_annulee());
            drop((reponse, ailleurs));
            // L'arrêt de l'application aussi le fait céder.
            let tenu = libre(&file, fond()).await.unwrap();
            let arret = attendre(
                &file,
                Demande::new(Genre::Arret, &[(Lieu::Application, Acces::Seul)], false),
            );
            tenu.annulation().annulee().await;
            drop(tenu);
            bientot(arret).await.unwrap();
        }
    }

    /// Il laisse aussi sa place à qui attend d'abord un autre travail : sinon, celui-là attendrait ensuite toute sa fin.
    #[tokio::test]
    async fn un_travail_de_fond_laisse_sa_place_a_qui_attend_aussi_un_autre() {
        let file = File::new(None);
        let reponse = libre(&file, case(2)).await.unwrap();
        let fond = libre(&file, case(2).de_fond()).await.unwrap();
        let changer = || Demande::new(Genre::ChargementModeleChat, &[(Lieu::ModeleChat, Acces::Seul)], false);
        // Refusé, il ne prendra pas la place : le travail de fond continue.
        libre(&file, changer()).await.unwrap_err();
        assert!(!fond.annulation().est_annulee());
        let changer = attendre(&file, changer());
        laisser_tourner().await;
        assert!(fond.annulation().est_annulee());
        drop((reponse, fond));
        bientot(changer).await.unwrap();
    }

    #[tokio::test]
    async fn une_carte_tenue_seule_refuse_un_second_travail() {
        let file = File::new(None);
        let creation = libre(&file, carte(Genre::Creation, 0)).await.unwrap();
        assert_eq!(
            libre(&file, carte(Genre::Dictee, 0)).await.unwrap_err(),
            Refus::Occupe { par: Genre::Creation }
        );
        // Une autre carte est libre.
        assert!(libre(&file, carte(Genre::Dictee, 1)).await.is_ok());
        drop(creation);
        assert!(libre(&file, carte(Genre::Dictee, 0)).await.is_ok());
    }

    /// Une réponse d'un modèle qui accepte `n` réponses à la fois.
    fn case(n: u16) -> Demande {
        Demande::new(Genre::ReponseChat, &[(Lieu::ModeleChat, Acces::Parmi(n))], true)
    }

    #[tokio::test]
    async fn deux_reponses_sur_deux_cases_tournent_ensemble_et_la_troisieme_attend() {
        let file = File::new(None);
        let une = libre(&file, case(2)).await.unwrap();
        let deux = libre(&file, case(2)).await.unwrap();
        assert_eq!(
            libre(&file, case(2)).await.unwrap_err(),
            Refus::Occupe {
                par: Genre::ReponseChat
            }
        );
        let troisieme = attendre(&file, case(2));
        laisser_tourner().await;
        assert!(!troisieme.is_finished());
        drop(une);
        let troisieme = bientot(troisieme).await.unwrap();
        assert_eq!(file.vue().len(), 2);
        drop((deux, troisieme));
        assert!(file.vue().is_empty());
    }

    #[tokio::test]
    async fn une_seule_case_garde_l_ordre_d_aujourd_hui() {
        let file = File::new(None);
        let une = libre(&file, case(1)).await.unwrap();
        let seconde = attendre(&file, case(1));
        let troisieme = attendre(&file, case(1));
        laisser_tourner().await;
        assert!(!seconde.is_finished() && !troisieme.is_finished());
        drop(une);
        let seconde = bientot(seconde).await.unwrap();
        laisser_tourner().await;
        assert!(!troisieme.is_finished());
        drop(seconde);
        drop(bientot(troisieme).await.unwrap());
    }

    #[tokio::test]
    async fn changer_de_modele_attend_toutes_les_cases_et_passe_avant_les_suivantes() {
        let file = File::new(None);
        let une = libre(&file, case(4)).await.unwrap();
        let deux = libre(&file, case(4)).await.unwrap();
        let changer = attendre(
            &file,
            Demande::new(Genre::ChargementModeleChat, &[(Lieu::ModeleChat, Acces::Seul)], false),
        );
        laisser_tourner().await;
        // Arrivée après le changement : elle attend derrière lui, même avec des cases libres.
        let apres = attendre(&file, case(4));
        laisser_tourner().await;
        assert!(!changer.is_finished() && !apres.is_finished());
        drop(une);
        laisser_tourner().await;
        assert!(!changer.is_finished());
        drop(deux);
        let changer = bientot(changer).await.unwrap();
        laisser_tourner().await;
        assert!(!apres.is_finished());
        drop(changer);
        drop(bientot(apres).await.unwrap());
    }

    #[tokio::test]
    async fn le_partage_laisse_tourner_ensemble() {
        let file = File::new(None);
        let partage = |genre| Demande::new(genre, &[(Lieu::Processeur, Acces::Partage)], false);
        let un = libre(&file, partage(Genre::LectureFilm)).await.unwrap();
        let deux = libre(&file, partage(Genre::ExportBobine)).await.unwrap();
        assert_eq!(file.vue().len(), 2);
        drop((un, deux));
        assert!(file.vue().is_empty());
    }

    #[tokio::test]
    async fn chacun_son_tour_dans_l_ordre_d_arrivee() {
        let file = File::new(None);
        let premier = libre(&file, carte(Genre::Creation, 0)).await.unwrap();
        let second = attendre(&file, carte(Genre::Creation, 0));
        laisser_tourner().await;
        let troisieme = attendre(&file, carte(Genre::Voix, 0));
        laisser_tourner().await;
        assert_eq!(
            file.vue().iter().filter(|vue| vue.etat == EtatTravail::Attente).count(),
            2
        );
        drop(premier);
        let second = bientot(second).await.unwrap();
        laisser_tourner().await;
        assert!(!troisieme.is_finished());
        drop(second);
        assert!(bientot(troisieme).await.is_ok());
    }

    #[tokio::test]
    async fn un_travail_qui_attend_n_est_pas_double() {
        let file = File::new(None);
        let lecture = Demande::new(Genre::LectureFilm, &[(Lieu::Processeur, Acces::Partage)], false);
        let tenu = libre(&file, lecture.clone()).await.unwrap();
        let seul = attendre(
            &file,
            Demande::new(Genre::ExportBobine, &[(Lieu::Processeur, Acces::Seul)], true),
        );
        laisser_tourner().await;
        // Un partage arrivé après l’export qui attend ne passe pas devant lui : c’est l’export qui le gêne.
        assert_eq!(
            libre(&file, lecture.clone()).await.unwrap_err(),
            Refus::Occupe {
                par: Genre::ExportBobine
            }
        );
        let apres = attendre(&file, lecture);
        laisser_tourner().await;
        drop(tenu);
        let export = bientot(seul).await.unwrap();
        laisser_tourner().await;
        assert!(!apres.is_finished());
        drop(export);
        assert!(bientot(apres).await.is_ok());
    }

    #[tokio::test]
    async fn arreter_un_travail_qui_attend_le_retire_de_la_file() {
        let file = File::new(None);
        let premier = libre(&file, carte(Genre::Creation, 0)).await.unwrap();
        let second = attendre(&file, carte(Genre::Creation, 0));
        laisser_tourner().await;
        let id = file
            .vue()
            .iter()
            .find(|vue| vue.etat == EtatTravail::Attente)
            .map(|vue| vue.id)
            .unwrap();
        assert!(file.annuler(id));
        assert_eq!(bientot(second).await.unwrap_err(), Refus::Annule);
        assert_eq!(file.vue().len(), 1);
        drop(premier);
    }

    #[tokio::test]
    async fn arreter_un_travail_qui_tourne_lui_donne_son_signal() {
        let file = File::new(None);
        let creation = libre(&file, carte(Genre::Creation, 0)).await.unwrap();
        let telechargement = libre(
            &file,
            Demande::new(Genre::InstallationLlama, &[(Lieu::Processeur, Acces::Seul)], false),
        )
        .await
        .unwrap();
        assert!(file.annuler(creation.id()));
        assert!(creation.annulation().est_annulee());
        assert!(!file.annuler(telechargement.id()));
        assert!(!telechargement.annulation().est_annulee());
        assert!(!file.annuler(999));
    }

    #[tokio::test]
    async fn une_demande_abandonnee_rend_sa_place() {
        let file = File::new(None);
        let premier = libre(&file, carte(Genre::Creation, 0)).await.unwrap();
        let abandon = tokio::time::timeout(
            Duration::from_millis(30),
            file.prendre(carte(Genre::Voix, 0), Politique::Attendre),
        )
        .await;
        assert!(abandon.is_err());
        assert_eq!(file.vue().len(), 1);
        drop(premier);
        assert!(file.vue().is_empty());
    }

    #[tokio::test]
    async fn l_arret_attend_ce_qui_tourne_et_passe_avant_ce_qui_arrive() {
        let file = File::new(None);
        let creation = libre(&file, carte(Genre::Creation, 0)).await.unwrap();
        let arret = attendre(
            &file,
            Demande::new(Genre::Arret, &[(Lieu::Application, Acces::Seul)], false),
        );
        laisser_tourner().await;
        assert_eq!(
            libre(
                &file,
                Demande::new(Genre::ReponseChat, &[(Lieu::ModeleChat, Acces::Seul)], true)
            )
            .await
            .unwrap_err(),
            Refus::Occupe { par: Genre::Arret }
        );
        file.annuler_tout();
        assert!(creation.annulation().est_annulee());
        drop(creation);
        let _arret = bientot(arret).await.unwrap();
        file.fermer();
        assert_eq!(
            libre(&file, carte(Genre::Creation, 0)).await.unwrap_err(),
            Refus::Fermee
        );
    }

    #[tokio::test]
    async fn fermer_refuse_ce_qui_attend() {
        let file = File::new(None);
        let premier = libre(&file, carte(Genre::Creation, 0)).await.unwrap();
        let second = attendre(&file, carte(Genre::Creation, 0));
        laisser_tourner().await;
        file.fermer();
        assert_eq!(bientot(second).await.unwrap_err(), Refus::Fermee);
        drop(premier);
        assert!(file.vue().is_empty());
    }

    #[tokio::test]
    async fn chaque_changement_est_dit_sur_le_fil() {
        let fil = Fil::new(16);
        let mut suite = fil.suivre(None);
        let file = File::new(Some(fil.clone()));
        let place = libre(&file, carte(Genre::Creation, 2)).await.unwrap();
        drop(place);
        let mut vus = Vec::new();
        for _ in 0..2 {
            match tokio::time::timeout(moodix_essais::AU_PLUS, suite.prochain())
                .await
                .unwrap()
            {
                Recu::Evenement(evenement) => vus.push(evenement.donnees.clone()),
                Recu::Trou => panic!("trou"),
            }
        }
        assert_eq!(
            vus[0],
            json!({ "travaux": [{ "id": 1, "genre": "creation", "etat": "en-cours", "lieux": [{ "carte": 2 }], "annulable": true }] })
        );
        assert_eq!(vus[1], json!({ "travaux": [] }));
    }
}
