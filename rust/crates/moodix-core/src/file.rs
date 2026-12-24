//! La file de travail unique : ce qui tourne sur chaque carte et ailleurs, ce qui attend, ce qui peut s'arrêter.
//! Elle remplace les verrous posés à la main de server.mjs (`runtime.active`, `chat.busy`, `exporting`,
//! `pickingFile`, `closing`…). Chaque travail dit les lieux qu'il tient, en partage ou seul ; deux travaux dont
//! les lieux se gênent ne tournent pas ensemble. Ceux qui attendent sont servis par rang (`Rang`), puis dans leur ordre
//! d'arrivée : un travail qui attend n'est jamais doublé par un plus récent de son rang qui le gênerait. Tout travail
//! tient l'application en partage : l'arrêt et la mise à jour la prennent seuls, ils attendent donc la fin de ce qui tourne
//! et passent avant ce qui arrive après eux.
//!
//! Un lieu peut avoir plusieurs cases, numérotées depuis 0 (les réponses qu'un modèle écrit ensemble). Une seule règle : le
//! rang d'un travail lui donne droit à certaines ; parmi celles qui sont libres, il prend celle qu'il avait si personne n'y est
//! passé, sinon une qui n'a servi à personne, sinon celle qui a servi il y a le plus longtemps (ARCHITECTURE.md § 5).

use std::ops::Range;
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
    /// Le modèle de chat : autant de réponses et de demandes à part (la baguette, un plan) à la fois qu'il a de cases.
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
    /// Une des `n` cases du lieu : jusqu'à `n` travaux le tiennent ensemble (les réponses d'un modèle) ; un travail qui le
    /// veut seul attend qu'ils aient tous fini. Une reste à ce que l'utilisateur attend : s'il n'en tient aucune, celle où il est
    /// passé en dernier (la 0 avant cela). S'il n'y en a qu'une, elle est à tous.
    Parmi(u16),
    /// L'une d'elles, qui n'a encore servi à personne : ce qui s'y prépare vaut pour tous. Qui irait à cette case sans ce travail
    /// la prend, avec ce qui y est déjà.
    Neuve(u16),
}

impl Acces {
    /// Les cases du lieu ; aucune : il se prend autrement.
    fn cases(self) -> Range<u16> {
        match self {
            Acces::Partage | Acces::Seul => 0..0,
            Acces::Parmi(n) | Acces::Neuve(n) => 0..n.max(1),
        }
    }
}

/// Pour qui un travail se fait, du plus pressé au moins pressé.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Default)]
pub enum Rang {
    /// Ce que l'utilisateur attend : sa conversation, une création, un bouton. Le rang de qui n'en dit pas.
    #[default]
    Utilisateur,
    /// Le travail d'un sous-agent, que sa conversation l'attende ou qu'elle ait fini.
    Agent,
    /// Un travail qui sait se refaire (un fichier lu, un titre) : dès qu'un autre rang veut sa place, il reçoit son signal
    /// d'arrêt, et l'autre attend seulement qu'il la rende, même en `SiLibre`.
    Fond,
}

/// Ce qu'est un travail : ce que la page en montre, et ce que les refus disent de qui tient la place.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Genre {
    Creation,
    ReponseChat,
    /// Une demande au modèle de chat hors d'une conversation : la baguette, le texte d'un plan, une bobine.
    DemandeChat,
    /// Un fichier lu pour la conversation, en fond.
    LectureFichiers,
    /// Le nom d'une conversation, demandé au modèle en fond.
    Titre,
    /// Ce que toutes les conversations lisent d'abord, lu d'avance par le modèle, en fond.
    Debut,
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
    pub rang: Rang,
    /// Qui demande (une conversation, une lecture) : il retrouve la case qu'il avait, si personne n'y est passé depuis. Rien :
    /// personne à reconnaître.
    pub qui: Option<String>,
}

impl Demande {
    pub fn de_rang(self, rang: Rang) -> Self {
        Demande { rang, ..self }
    }

    pub fn de(self, qui: &str) -> Self {
        Demande {
            qui: Some(qui.to_string()),
            ..self
        }
    }

    pub fn new(genre: Genre, lieux: &[(Lieu, Acces)], annulable: bool) -> Self {
        Demande {
            genre,
            lieux: lieux.to_vec(),
            annulable,
            rang: Rang::default(),
            qui: None,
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
    demande: Demande,
    annulation: Annulation,
    /// Présent tant que le travail attend : le réveil qui lui donne sa case, ou son refus.
    reveil: Option<oneshot::Sender<Result<u16, Refus>>>,
    /// La case qu'il tient ; pendant qu'il attend, celle qu'un travail de fond lui rend.
    case: Option<u16>,
    depuis: Instant,
}

impl Entree {
    fn en_cours(&self) -> bool {
        self.reveil.is_none()
    }

    /// L'ordre dans lequel ceux qui attendent sont servis.
    fn ordre(&self) -> (Rang, u64) {
        (self.demande.rang, self.id)
    }

    /// Le lieu à cases qu'il veut (un au plus), et ses cases.
    fn cases(&self) -> Option<(Lieu, Range<u16>)> {
        let mut siennes = self.demande.lieux.iter().map(|(lieu, acces)| (*lieu, acces.cases()));
        siennes.find(|(_, cases)| !cases.is_empty())
    }

    /// Il ne prend qu'une case qui n'a servi à personne, et n'y passe pas.
    fn neuve(&self) -> bool {
        let neuve = |(_, acces): &(Lieu, Acces)| matches!(acces, Acces::Neuve(_));
        self.demande.lieux.iter().any(neuve)
    }

    fn veut(&self, lieu: Lieu) -> bool {
        self.demande.lieux.iter().any(|(sien, _)| *sien == lieu)
    }

    /// Un travail de fond laisse sa place à cet autre s'il tient un lieu que l'autre veut.
    fn cede_a(&self, autre: &Entree) -> bool {
        self.demande.rang == Rang::Fond
            && autre.demande.rang != Rang::Fond
            && (genent(&self.demande.lieux, &autre.demande.lieux)
                || autre.cases().is_some_and(|(lieu, _)| self.veut(lieu)))
    }
}

struct Etat {
    suivant: u64,
    entrees: Vec<Entree>,
    /// Qui est passé le dernier dans chaque case ; celle qui a servi il y a le plus longtemps d'abord.
    passages: Vec<Passage>,
    fermee: bool,
}

struct Passage {
    lieu: Lieu,
    case: u16,
    rang: Rang,
    qui: Option<String>,
}

pub struct File {
    etat: Mutex<Etat>,
    fil: Option<Arc<Fil>>,
}

/// Deux travaux se gênent s'ils tiennent un même lieu et que l'un des deux le veut seul (les cases d'un lieu se comptent à
/// part : `Etat::case_de`).
fn genent(un: &[(Lieu, Acces)], autre: &[(Lieu, Acces)]) -> bool {
    un.iter().any(|(lieu, acces)| {
        autre
            .iter()
            .any(|(sien, son_acces)| sien == lieu && (*acces == Acces::Seul || *son_acces == Acces::Seul))
    })
}

impl Etat {
    /// La case où `entree` irait sans ceux que `partis` désigne (0 quand son lieu n'a pas de cases) ; sinon le genre de qui
    /// l'en empêche, qui travaille ou attend avant lui.
    fn case_de(&self, entree: &Entree, partis: impl Fn(&Entree) -> bool) -> Result<u16, Genre> {
        let devant = || {
            self.entrees.iter().filter(|autre| {
                autre.id != entree.id && (autre.en_cours() || autre.ordre() < entree.ordre()) && !partis(autre)
            })
        };
        let genants = devant().filter(|autre| genent(&autre.demande.lieux, &entree.demande.lieux));
        // Ce qui tourne est nommé avant ce qui attend.
        if let Some(genant) = genants.min_by_key(|autre| (!autre.en_cours(), autre.id)) {
            return Err(genant.demande.genre);
        }
        let Some((lieu, cases)) = entree.cases() else {
            return Ok(0);
        };
        let siens: Vec<&Entree> = devant().filter(|autre| autre.veut(lieu)).collect();
        let tenue = |case: u16| siens.iter().find(|autre| autre.case == Some(case));
        // Un service peut en vouloir moins qu'il n'en écrit déjà : jamais plus de travaux que de cases.
        let reste = siens.len() < usize::from(cases.end);
        // L'utilisateur en garde une : il la tient, ou personne d'autre ne prend celle où il est passé en dernier.
        let en_tient = siens
            .iter()
            .any(|autre| autre.en_cours() && autre.demande.rang == Rang::Utilisateur);
        let gardee = entree.demande.rang != Rang::Utilisateur && !entree.neuve() && cases.len() > 1 && !en_tient;
        let gardee = gardee.then(|| self.case_de_l_utilisateur(lieu));
        let permise = |case: &u16| gardee != Some(*case);
        let passage = |case: u16| self.passages.iter().position(|un| un.lieu == lieu && un.case == case);
        let permise = |case: &u16| permise(case) && !(entree.neuve() && passage(*case).is_some());
        let libres = cases
            .clone()
            .filter(|case| reste && permise(case) && tenue(*case).is_none());
        let qui = &entree.demande.qui;
        let sienne = |ici: Option<usize>| qui.is_some() && ici.is_some_and(|ici| self.passages[ici].qui == *qui);
        libres
            .min_by_key(|case| {
                let ici = passage(*case);
                (!sienne(ici), ici.map_or(0, |ici| ici + 1), *case)
            })
            .ok_or_else(|| {
                let tenant = cases.clone().filter(permise).find_map(tenue).or(siens.first());
                tenant.map_or(entree.demande.genre, |autre| autre.demande.genre)
            })
    }

    /// La case où `entree` irait si rien ne s'y préparait, et l'arrêt de ce qui s'y prépare.
    fn case_preparee(&self, entree: &Entree) -> Option<(u16, Annulation)> {
        let prepare = |autre: &Entree| autre.neuve() && autre.cede_a(entree);
        let case = self.case_de(entree, prepare).ok()?;
        let mut autres = self.entrees.iter().filter(|autre| autre.en_cours() && prepare(autre));
        let tenant = autres.find(|autre| autre.case == Some(case))?;
        Some((case, tenant.annulation.clone()))
    }

    /// Où l'utilisateur est passé en dernier ; la 0 avant cela.
    fn case_de_l_utilisateur(&self, lieu: Lieu) -> u16 {
        let sienne = |un: &&Passage| un.lieu == lieu && un.rang == Rang::Utilisateur;
        self.passages.iter().rev().find(sienne).map_or(0, |un| un.case)
    }

    /// Donne leur place à ceux qui attendent, dans leur ordre. À qui n'est retenu que par des travaux de fond, ils la
    /// rendent : les derniers partis d'abord, pas un de plus qu'il n'en faut.
    fn servir(&mut self) {
        let mut attendent: Vec<usize> = (0..self.entrees.len())
            .filter(|position| !self.entrees[*position].en_cours())
            .collect();
        attendent.sort_by_key(|position| self.entrees[*position].ordre());
        for position in &attendent {
            self.entrees[*position].case = None;
        }
        for position in attendent {
            let entree = &self.entrees[position];
            if let Some((case, prepare)) = self.case_preparee(entree) {
                prepare.annuler();
                self.entrees[position].case = Some(case);
                continue;
            }
            if let Ok(case) = self.case_de(entree, |_| false) {
                self.donner(position, case);
                continue;
            }
            // Celle qu'on va lui rendre : qui attend après lui n'y compte pas.
            let rendue = loop {
                let part = |autre: &Entree| autre.cede_a(entree) && autre.annulation.est_annulee();
                if let Ok(case) = self.case_de(entree, part) {
                    break Some(case);
                }
                let cede = |autre: &&Entree| autre.en_cours() && autre.cede_a(entree) && !part(autre);
                match self.entrees.iter().rev().find(cede) {
                    Some(autre) => autre.annulation.annuler(),
                    None => break None,
                }
            };
            self.entrees[position].case = rendue;
        }
    }

    fn donner(&mut self, position: usize, case: u16) {
        let entree = &mut self.entrees[position];
        let Some(reveil) = entree.reveil.take() else { return };
        entree.case = Some(case);
        entree.depuis = Instant::now();
        // Parti entre-temps : sa garde rend la place.
        let _ = reveil.send(Ok(case));
        self.passer(position);
    }

    /// Ce travail passe dans sa case, ou en sort : c'est la dernière qui a servi.
    fn passer(&mut self, position: usize) {
        let entree = &self.entrees[position];
        let (Some(case), Some((lieu, _))) = (entree.case.filter(|_| entree.en_cours()), entree.cases()) else {
            return;
        };
        if entree.neuve() {
            return;
        }
        self.passages.retain(|un| (un.lieu, un.case) != (lieu, case));
        self.passages.push(Passage {
            lieu,
            case,
            rang: entree.demande.rang,
            qui: entree.demande.qui.clone(),
        });
    }
}

impl File {
    /// `fil` : où dire chaque changement (événement `file`), ou nulle part.
    pub fn new(fil: Option<Arc<Fil>>) -> Arc<File> {
        Arc::new(File {
            etat: Mutex::new(Etat {
                suivant: 1,
                entrees: Vec::new(),
                passages: Vec::new(),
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
    pub async fn prendre(self: &Arc<Self>, mut demande: Demande, politique: Politique) -> Result<Place, Refus> {
        if !demande.lieux.iter().any(|(lieu, _)| *lieu == Lieu::Application) {
            demande.lieux.push((Lieu::Application, Acces::Partage));
        }
        let annulation = Annulation::new();
        let (envoi, reception) = oneshot::channel();
        let id = {
            let mut etat = self.verrou();
            if etat.fermee {
                return Err(Refus::Fermee);
            }
            let id = etat.suivant;
            let entree = Entree {
                id,
                demande,
                annulation: annulation.clone(),
                reveil: Some(envoi),
                case: None,
                depuis: Instant::now(),
            };
            if politique == Politique::SiLibre {
                // Un travail de fond lui laisserait sa place : il ne fait refuser que ses pareils.
                etat.case_de(&entree, |autre| autre.cede_a(&entree))
                    .map_err(|par| Refus::Occupe { par })?;
            }
            etat.suivant += 1;
            etat.entrees.push(entree);
            etat.servir();
            self.dire(&etat);
            id
        };
        let mut garde = Garde {
            file: self.clone(),
            id,
            active: true,
        };
        // Un réveil perdu (la file lâchée) vaut une fermeture.
        let case = reception.await.unwrap_or(Err(Refus::Fermee))?;
        garde.active = false;
        Ok(Place {
            file: self.clone(),
            id,
            case,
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
            if !entree.demande.annulable {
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
        etat.servir();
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
            .filter(|entree| entree.en_cours() && entree.demande.annulable)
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
            .map(|entree| (entree.demande.genre, entree.depuis.elapsed().as_millis()))
            .collect()
    }

    /// Combien le tiennent ou l'attendent.
    pub fn combien(&self, lieu: Lieu) -> usize {
        self.verrou().entrees.iter().filter(|entree| entree.veut(lieu)).count()
    }

    /// La case où l'utilisateur a parlé en dernier, tant que personne d'autre n'y est passé.
    pub fn derniere_conversation(&self, lieu: Lieu) -> Option<u16> {
        let etat = self.verrou();
        let siennes = |un: &&Passage| un.lieu == lieu && un.rang == Rang::Utilisateur && un.qui.is_some();
        etat.passages.iter().rev().find(siennes).map(|un| un.case)
    }

    /// Ce que les cases de `lieu` avaient servi n'y est plus (un modèle rouvert), sauf dans celle-ci.
    pub fn vider(&self, lieu: Lieu, sauf: Option<u16>) {
        let garde = |un: &Passage| un.lieu != lieu || Some(un.case) == sauf;
        self.verrou().passages.retain(garde);
    }

    fn liberer(&self, id: u64) {
        let mut etat = self.verrou();
        let Some(position) = etat.entrees.iter().position(|entree| entree.id == id) else {
            return;
        };
        etat.passer(position);
        etat.entrees.remove(position);
        etat.servir();
        self.dire(&etat);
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
            genre: entree.demande.genre,
            etat: if entree.en_cours() {
                EtatTravail::EnCours
            } else {
                EtatTravail::Attente
            },
            lieux: entree
                .demande
                .lieux
                .iter()
                .map(|(lieu, _)| *lieu)
                .filter(|lieu| *lieu != Lieu::Application)
                .collect(),
            annulable: entree.demande.annulable,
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
    case: u16,
    annulation: Annulation,
}

impl Place {
    pub fn id(&self) -> u64 {
        self.id
    }

    /// La case tenue ; 0 pour qui tient son lieu autrement.
    pub fn case(&self) -> u16 {
        self.case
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
            let fond = || chat(Genre::LectureFichiers).de_rang(Rang::Fond);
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
        let fond = libre(&file, au_rang(2, Rang::Fond)).await.unwrap();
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

    fn au_rang(n: u16, rang: Rang) -> Demande {
        case(n).de_rang(rang)
    }

    /// Toutes les places prises : l'utilisateur sur la 0, `rang` sur les autres.
    async fn plein(file: &Arc<File>, n: u16, rang: Rang) -> Vec<Place> {
        let mut tenues = vec![libre(file, au_rang(n, Rang::Utilisateur)).await.unwrap()];
        for _ in 1..n {
            tenues.push(libre(file, au_rang(n, rang)).await.unwrap());
        }
        tenues
    }

    /// La case 0 est à ce que l'utilisateur attend. Un agent ou un travail de fond n'a droit qu'aux autres : prises, il
    /// attend même quand elle est libre, et n'y retient personne. D'une seule case, rien n'est gardé.
    #[tokio::test]
    async fn la_premiere_case_est_gardee_a_l_utilisateur() {
        for (n, rang) in (2..=4).flat_map(|n| [(n, Rang::Agent), (n, Rang::Fond)]) {
            let file = File::new(None);
            let mut tenues = Vec::new();
            for case in 1..n {
                tenues.push(libre(&file, au_rang(n, rang)).await.unwrap());
                assert_eq!(tenues.last().map(Place::case), Some(case));
            }
            libre(&file, au_rang(n, rang)).await.unwrap_err();
            let un_de_plus = attendre(&file, au_rang(n, rang));
            laisser_tourner().await;
            let conversation = libre(&file, au_rang(n, Rang::Utilisateur)).await.unwrap();
            assert_eq!(conversation.case(), 0);
            assert!(!un_de_plus.is_finished());
            assert!(tenues.iter().all(|tenue| !tenue.annulation().est_annulee()));
            tenues.pop();
            assert_eq!(bientot(un_de_plus).await.unwrap().case(), n - 1);
        }
        for rang in [Rang::Agent, Rang::Fond] {
            assert_eq!(libre(&File::new(None), au_rang(1, rang)).await.unwrap().case(), 0);
        }
    }

    /// Rien ne coupe une réponse commencée ; la place qu'elle rend va d'abord à ce que l'utilisateur attend, arrivé le dernier,
    /// puis aux agents, puis au fond, chacun dans l'ordre d'arrivée. À une place comme à plusieurs.
    #[tokio::test]
    async fn ce_que_l_utilisateur_attend_passe_devant_ce_qui_attend() {
        for n in 1..=4 {
            let file = File::new(None);
            let mut tenues = plein(&file, n, Rang::Agent).await;
            let mut attendent = Vec::new();
            for rang in [
                Rang::Fond,
                Rang::Agent,
                Rang::Agent,
                Rang::Utilisateur,
                Rang::Utilisateur,
            ] {
                attendent.push(Some(attendre(&file, au_rang(n, rang))));
                laisser_tourner().await;
            }
            assert!(tenues.iter().all(|tenue| !tenue.annulation().est_annulee()));
            for suivant in [3, 4, 1, 2, 0] {
                tenues.pop();
                laisser_tourner().await;
                let servis = (0..5).filter(|rang| {
                    let attend: &Option<tokio::task::JoinHandle<_>> = &attendent[*rang];
                    attend.as_ref().is_some_and(tokio::task::JoinHandle::is_finished)
                });
                assert_eq!(servis.collect::<Vec<_>>(), [suivant], "{n} places");
                tenues.push(bientot(attendent[suivant].take().unwrap()).await.unwrap());
            }
        }
    }

    /// La case où passe une réponse de `qui`, seule du début à la fin.
    async fn passe(file: &Arc<File>, n: u16, rang: Rang, qui: &str) -> u16 {
        libre(file, au_rang(n, rang).de(qui)).await.unwrap().case()
    }

    /// Ce qu'un modèle a lu pour quelqu'un est dans sa case. Il la retrouve après d'autres conversations, tant que les neuves ont
    /// des cases qui n'ont servi à personne ; ensuite, elles prennent celle qui a servi il y a le plus longtemps. À une place,
    /// c'est toujours la même.
    #[tokio::test]
    async fn chacun_retrouve_sa_case_et_un_nouveau_prend_la_plus_ancienne() {
        let file = File::new(None);
        let passages = [
            ("une", 0),
            ("deux", 1),
            ("trois", 2),
            ("quatre", 3),
            ("une", 0),
            ("cinq", 1),
            ("quatre", 3),
            ("deux", 2),
            ("une", 0),
            ("six", 1),
        ];
        for (qui, case) in passages {
            assert_eq!(passe(&file, 4, Rang::Utilisateur, qui).await, case, "{qui}");
        }
        for (qui, _) in passages {
            assert_eq!(passe(&File::new(None), 1, Rang::Utilisateur, qui).await, 0);
        }
        // Celle qui a servi il y a le plus longtemps est celle qu'on a quittée la première, pas prise la première.
        let longue = libre(&file, au_rang(4, Rang::Utilisateur).de("quatre")).await.unwrap();
        assert_eq!(passe(&file, 4, Rang::Utilisateur, "deux").await, 2);
        assert_eq!(passe(&file, 4, Rang::Utilisateur, "une").await, 0);
        assert_eq!(passe(&file, 4, Rang::Utilisateur, "six").await, 1);
        drop(longue);
        assert_eq!(passe(&file, 4, Rang::Utilisateur, "sept").await, 2);
        // Un agent, un titre : pareil, jamais dans la dernière de l'utilisateur.
        assert_eq!(passe(&file, 4, Rang::Agent, "agent").await, 0);
        assert_eq!(libre(&file, au_rang(4, Rang::Fond)).await.unwrap().case(), 1);
        assert_eq!(passe(&file, 4, Rang::Agent, "agent").await, 0);
    }

    /// Le modèle se rouvre : ses cases sont vides, sauf celle de la conversation qui lui est rendue, où l'utilisateur a parlé
    /// en dernier.
    #[tokio::test]
    async fn un_modele_rouvert_oublie_ses_cases_sauf_la_derniere_conversation() {
        for (sauf, trois, une) in [(true, 2, 0), (false, 0, 1)] {
            let file = File::new(None);
            assert_eq!(file.derniere_conversation(Lieu::ModeleChat), None);
            for (qui, case) in [("une", 0), ("deux", 1), ("trois", 2)] {
                assert_eq!(passe(&file, 4, Rang::Utilisateur, qui).await, case);
            }
            passe(&file, 4, Rang::Agent, "agent").await;
            let derniere = file.derniere_conversation(Lieu::ModeleChat);
            assert_eq!(derniere, Some(2));
            file.vider(Lieu::ModeleChat, derniere.filter(|_| sauf));
            assert_eq!(passe(&file, 4, Rang::Utilisateur, "trois").await, trois);
            assert_eq!(passe(&file, 4, Rang::Utilisateur, "une").await, une);
        }
        // À deux places aussi, un agent lui laisse la sienne, même si ce n'est pas la 0.
        let file = File::new(None);
        let premiere = libre(&file, au_rang(2, Rang::Utilisateur).de("une")).await.unwrap();
        assert_eq!(passe(&file, 2, Rang::Utilisateur, "deux").await, 1);
        drop(premiere);
        passe(&file, 2, Rang::Utilisateur, "deux").await;
        passe(&file, 2, Rang::Agent, "agent").await;
        assert_eq!(file.derniere_conversation(Lieu::ModeleChat), Some(1));
        assert_eq!(passe(&file, 2, Rang::Utilisateur, "deux").await, 1);
    }

    /// Ce qui se prépare pour tous ne prend qu'une case qui n'a servi à personne et n'y laisse pas de trace. Qui y serait allé la
    /// prend aussitôt ; qui a déjà la sienne y retourne sans rien arrêter.
    #[tokio::test]
    async fn une_case_se_prepare_pour_qui_y_viendra() {
        for n in 1..=4 {
            let file = File::new(None);
            let neuve = || Demande::new(Genre::Debut, &[(Lieu::ModeleChat, Acces::Neuve(n))], true).de_rang(Rang::Fond);
            for rang in 0..n {
                assert_eq!(libre(&file, neuve()).await.unwrap().case(), rang, "rendue");
                let prete = libre(&file, neuve()).await.unwrap();
                assert_eq!(prete.case(), rang);
                for avant in 0..rang {
                    assert_eq!(
                        passe(&file, n, Rang::Utilisateur, &avant.to_string()).await,
                        avant,
                        "la sienne"
                    );
                }
                assert!(!prete.annulation().est_annulee());
                let demande = au_rang(n, Rang::Utilisateur).de(&rang.to_string());
                let reponse = tokio::spawn({
                    let file = file.clone();
                    async move { libre(&file, demande).await }
                });
                prete.annulation().annulee().await;
                assert!(!reponse.is_finished());
                drop(prete);
                assert_eq!(bientot(reponse).await.unwrap().case(), rang);
            }
            libre(&file, neuve()).await.unwrap_err();
        }
    }

    /// Autant de travaux de fond laissent leur place que d'autres en attendent une, pas un de plus.
    #[tokio::test]
    async fn le_fond_ne_rend_que_les_places_attendues() {
        for (n, rang) in (2..=4).flat_map(|n| [(n, Rang::Agent), (n, Rang::Utilisateur)]) {
            let file = File::new(None);
            let mut tenues = plein(&file, n, Rang::Fond).await;
            let cedent = |tenues: &[Place]| {
                let cedent = tenues.iter().filter(|tenue| tenue.annulation().est_annulee());
                cedent.map(Place::case).collect::<Vec<_>>()
            };
            let mut attendent = Vec::new();
            for attendus in 1..=n {
                attendent.push(attendre(&file, au_rang(n, rang)));
                laisser_tourner().await;
                assert_eq!(
                    cedent(&tenues),
                    ((n - attendus).max(1)..n).collect::<Vec<_>>(),
                    "{n} places"
                );
            }
            // Les places rendues sont à eux ; le dernier attend la fin d'une vraie réponse.
            tenues.truncate(1);
            laisser_tourner().await;
            let servis = attendent.iter().filter(|attend| attend.is_finished()).count();
            assert_eq!(servis, usize::from(n - 1));
        }
    }

    /// Un titre attend le fichier en cours et passe avant le suivant. Il ne retient rien d'autre : le changement de modèle,
    /// demandé après lui, passe devant.
    #[tokio::test]
    async fn un_travail_de_fond_qui_attend_ne_retient_que_le_fond() {
        let file = File::new(None);
        let lecture = libre(&file, au_rang(1, Rang::Fond)).await.unwrap();
        let titre = attendre(&file, au_rang(1, Rang::Fond));
        laisser_tourner().await;
        assert!(!lecture.annulation().est_annulee());
        let changer = Demande::new(Genre::ChargementModeleChat, &[(Lieu::ModeleChat, Acces::Seul)], false);
        let changer = tokio::spawn({
            let file = file.clone();
            async move { libre(&file, changer).await }
        });
        lecture.annulation().annulee().await;
        drop(lecture);
        let changer = bientot(changer).await.unwrap();
        assert!(!titre.is_finished());
        drop(changer);
        let titre = bientot(titre).await.unwrap();
        libre(&file, au_rang(1, Rang::Fond)).await.unwrap_err();
        drop(titre);
    }

    /// Un service qui en accepte soudain moins (429) finit ce qu'il écrit avant d'en commencer une autre ; et qui attendait
    /// alors n'est pas doublé quand il en accepte de nouveau plus.
    #[tokio::test]
    async fn un_service_qui_en_accepte_moins_finit_d_abord_ce_qu_il_ecrit() {
        let file = File::new(None);
        let mut tenues = Vec::new();
        for _ in 0..4 {
            tenues.push(libre(&file, case(4)).await.unwrap());
        }
        let premier = attendre(&file, case(1));
        laisser_tourner().await;
        let second = attendre(&file, case(2));
        while tenues.len() > 1 {
            tenues.remove(0);
            laisser_tourner().await;
            assert!(
                !premier.is_finished() && !second.is_finished(),
                "{} écrites",
                tenues.len()
            );
        }
        drop(tenues);
        let _premier = bientot(premier).await.unwrap();
        bientot(second).await.unwrap();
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
