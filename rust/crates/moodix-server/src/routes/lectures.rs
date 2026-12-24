//! La même question posée à chaque fichier (`moodix_outils::chaque_fichier`), conduite par le serveur : autant de fichiers à la
//! fois que la file lui donne de places, en fond. Tout le reste passe devant : une réponse, une création ou un changement de
//! modèle prend la sienne, et le fichier qui y était lu se relira. Une lecture n'ouvre jamais le modèle d'elle-même : elle
//! attend qu'il soit là, sauf s'il vient de tomber sous elle d'une façon qu'il n'essaiera plus (`tombe_en_devinant`).
//!
//! - `GET /api/lectures?conversation=` : celles d'une conversation.
//! - `POST /api/lectures/{conversation}/{numero}/{geste}` : `pause`, `reprendre`, `arreter`, `ouvrir` (le tableau).
//!
//! Le fil dit `lecture` (la même vue) à chaque changement d'état et pendant qu'elle avance, trois fois par seconde au plus.

use std::collections::{BTreeMap, HashMap, VecDeque};
use std::path::{Path as Chemin, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::time::{Duration, Instant};

use axum::Router;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::{get as route_get, post as route_post};
use futures_util::StreamExt;
use futures_util::future::BoxFuture;
use futures_util::stream::FuturesUnordered;
use serde_json::{Value, json};

use moodix_agent::{chaque_fichier as lecteur, passages::demande::contenu};
use moodix_boucle::conduite::{Modeles as _, trop_de_demandes};
use moodix_boucle::contexte::VueDuModele;
use moodix_core::evenements::Genre as Evenement;
use moodix_core::file::{Demande as DemandeDePlace, Genre, Place, Politique, Rang};
use moodix_core::textes::Raison;
use moodix_core::{Annulation, Code, Probleme, fichiers::ecrire_entier};
use moodix_distants::{Demande, Reponse, flux::entiere};
use moodix_engines::etat::EtatModele;
use moodix_outils::chaque_fichier::{Lecteur, Neuve, texte_de};
use moodix_store::lectures::{self, DU_MODELE, Ecriture, Etat as Etape, EtatFichier, Fichier, Lecture};
use moodix_store::texte::debut;

use super::tours::{ModelesDuServeur, modele_actuel};
use crate::etat::{Etat, Interieur};
use crate::reponse::{Resultat, json};

/// Entre deux regards sur ce qui retient la lecture, et entre deux nouvelles à la page.
const REGARD: Duration = Duration::from_millis(250);
const NOUVELLE: Duration = Duration::from_millis(330);
/// Un fichier lu par le modèle, au plus ; un long fichier sur un processeur prend des minutes.
const DELAI: Duration = Duration::from_secs(15 * 60);
/// Au-delà, le début seul est lu : un fichier ne retient pas les autres.
const TEXTE_MAX: usize = 200_000;
/// Ce que la consigne et la réponse prennent dans la fenêtre du modèle, en jetons ; jamais plus de sa moitié.
const RESERVE: u64 = 4096;
/// Une panne du modèle se réessaie tant de fois, puis la lecture se met en pause ; de même après tant de fichiers refusés de
/// suite : ce n'est plus leur faute.
const ESSAIS: u32 = 3;
/// Trop de demandes : un service les compte souvent par minute, et plusieurs lecteurs y arrivent vite. Tant d'essais, de plus en
/// plus espacés, en font une.
const ESSAIS_TROP: u32 = 8;

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/lectures", route_get(liste))
        .route("/api/lectures/{conversation}/{numero}/{geste}", route_post(geste))
}

/// Une lecture : sa conversation et son numéro.
type Cle = (String, u32);

/// De chaque lecture qui avance : de quoi l'arrêter, et ce qui la retient (rien : elle lit).
#[derive(Default)]
pub struct Suivies(Mutex<HashMap<Cle, (Annulation, &'static str)>>);

impl Suivies {
    fn tenir(&self) -> MutexGuard<'_, HashMap<Cle, (Annulation, &'static str)>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn arreter(&self, voulue: impl Fn(&Cle) -> bool) {
        for (_, (arret, _)) in self.tenir().extract_if(|cle, _| voulue(cle)) {
            arret.annuler();
        }
    }
}

/// Celles de `conversation`, qui part à la corbeille, s'arrêtent où elles en sont. Sans elle, toutes : au lancement, rien ne
/// reprend seul.
pub async fn mettre_en_pause(etat: &Etat, conversation: Option<String>) {
    etat.lectures_en_fond
        .arreter(|(sienne, _)| conversation.as_ref().is_none_or(|voulue| voulue == sienne));
    let pause = move |connexion: &mut _| lectures::mettre_en_pause(connexion, conversation.as_deref());
    if let Err(probleme) = etat.base.faire(pause).await {
        tracing::warn!("lectures non mises en pause : {probleme}");
    }
}

/// `conversation` vient de s'enregistrer : une lecture qui s'est arrêtée là (son appel n'y est plus) lâche son fichier aussitôt.
pub async fn suivre_la_conversation(etat: &Etat, conversation: &str) -> Result<(), Probleme> {
    if !etat
        .lectures_en_fond
        .tenir()
        .keys()
        .any(|(sienne, _)| sienne == conversation)
    {
        return Ok(());
    }
    let ici = conversation.to_string();
    let siennes = etat
        .base
        .faire(move |connexion| lectures::liste(connexion, &ici))
        .await?;
    let arretee = |numero: u32| {
        siennes
            .iter()
            .any(|une| une.numero == numero && une.etat == Etape::Arretee)
    };
    etat.lectures_en_fond
        .arreter(|(sienne, numero)| sienne == conversation && arretee(*numero));
    Ok(())
}

fn vue(etat: &Etat, (lecture, fichiers): &(Lecture, Vec<Fichier>)) -> Value {
    let mut vue = lectures::vue(lecture, fichiers);
    let suivies = etat.lectures_en_fond.tenir();
    let suivie = suivies.get(&(lecture.conversation.clone(), lecture.numero));
    vue["attend"] = json!(suivie.map_or("", |(_, attend)| attend));
    vue
}

async fn liste(State(etat): State<Etat>, Query(question): Query<HashMap<String, String>>) -> Resultat {
    let conversation = question.get("conversation").cloned().unwrap_or_default();
    let siennes = etat.base.faire(move |connexion| {
        let toutes = lectures::liste(connexion, &conversation)?;
        let lues = toutes
            .iter()
            .map(|une| lectures::lire(connexion, &conversation, une.numero));
        lues.collect::<Result<Vec<_>, _>>()
    });
    let vues: Vec<Value> = siennes.await?.iter().flatten().map(|une| vue(&etat, une)).collect();
    Ok(json(StatusCode::OK, &json!({ "lectures": vues })))
}

async fn geste(State(etat): State<Etat>, Path((conversation, numero, geste)): Path<(String, u32, String)>) -> Resultat {
    let une = Une {
        etat,
        cle: (conversation, numero),
    };
    match geste.as_str() {
        "pause" => {
            une.lacher();
            une.passer(&[Etape::EnCours], Etape::Pause, "", None).await?;
        }
        "reprendre" => {
            if une.passer(&[Etape::Pause], Etape::EnCours, "", None).await? {
                une.partir(true);
            }
        }
        "arreter" => {
            une.lacher();
            une.clore(&[Etape::EnCours, Etape::Pause], Etape::Arretee).await?;
        }
        "ouvrir" => moodix_machine::systeme::ouvrir_un_tableau(&une.tableau(&une.lire().await?, true).await?)?,
        _ => return Err(Probleme::new(Code::PageIntrouvable).into()),
    }
    Ok(json(StatusCode::OK, &json!({ "lecture": une.dire().await? })))
}

#[derive(Clone)]
struct Une {
    etat: Etat,
    cle: Cle,
}

impl Une {
    async fn lire(&self) -> Result<(Lecture, Vec<Fichier>), Probleme> {
        let (conversation, numero) = self.cle.clone();
        let lire = move |connexion: &mut _| lectures::lire(connexion, &conversation, numero);
        let lue = self.etat.base.faire(lire).await?;
        lue.ok_or_else(|| Probleme::new(Code::PageIntrouvable))
    }

    /// Dit la lecture à la page, et rend ce qu'elle en lit.
    async fn dire(&self) -> Result<Value, Probleme> {
        let vue = vue(&self.etat, &self.lire().await?);
        self.etat.fil.publier(Evenement::Lecture, vue.clone());
        Ok(vue)
    }

    fn lacher(&self) {
        self.etat.lectures_en_fond.arreter(|cle| *cle == self.cle);
    }

    async fn passer(
        &self,
        de: &'static [Etape],
        vers: Etape,
        raison: &str,
        avis: Option<String>,
    ) -> Result<bool, Probleme> {
        let ((conversation, numero), raison) = (self.cle.clone(), raison.to_string());
        let passer = move |connexion: &mut _| {
            lectures::passer(connexion, (&conversation, numero), de, (vers, &raison), avis.as_deref())
        };
        self.etat.base.faire(passer).await
    }

    /// Son tableau, refait de ce qui est gardé : celui du modèle, ou celui que l'utilisateur ouvre (`a_ouvrir`), en français et
    /// écrit pour le tableur de cet ordinateur : ses séparateurs, et la marque de l'UTF-8, sans laquelle il lirait mal les accents.
    async fn tableau(
        &self,
        (lecture, fichiers): &(Lecture, Vec<Fichier>),
        a_ouvrir: bool,
    ) -> Result<PathBuf, Probleme> {
        let chemin = lectures::tableau(&self.etat.dossiers.historique, &self.cle.0, self.cle.1, a_ouvrir)
            .ok_or_else(|| Probleme::new(Code::ConversationIntrouvable))?;
        let texte = if a_ouvrir {
            let (separateur, decimale) = moodix_machine::tableur::signes();
            let ici = Ecriture {
                separateur,
                decimale,
                a_l_utilisateur: true,
            };
            format!("\u{feff}{}", lectures::csv(lecture, fichiers, ici))
        } else {
            lectures::csv(lecture, fichiers, DU_MODELE)
        };
        let ecrit = chemin.clone();
        let ecrire = move || {
            // Déjà ouvert dans le tableur, qui le tient : le même n'a pas à se récrire.
            if std::fs::read(&ecrit).is_ok_and(|deja| deja == texte.as_bytes()) {
                return Ok(());
            }
            std::fs::create_dir_all(ecrit.parent().unwrap_or(&ecrit))?;
            ecrire_entier(&ecrit, texte.as_bytes())
        };
        let fait = tokio::task::spawn_blocking(ecrire).await.map_err(Probleme::interne)?;
        fait.map_err(Probleme::interne)?;
        Ok(chemin)
    }

    /// Sa fin, tout lu ou arrêtée : son tableau, puis son avis, écrit avec son état. Finie, le modèle est rappelé.
    async fn clore(&self, de: &'static [Etape], vers: Etape) -> Result<(), Probleme> {
        let lue = self.lire().await?;
        if !de.contains(&lue.0.etat) {
            return Ok(());
        }
        let avis = lecteur::avis(
            &lue.0,
            &lue.1,
            &self.tableau(&lue, false).await?,
            vers == Etape::Arretee,
        );
        if self.passer(de, vers, "", Some(avis)).await? && vers == Etape::Finie {
            self.dire().await?;
            self.etat.boucle().programme_fini(self.cle.0.clone()).await;
        }
        Ok(())
    }

    /// Elle part, ou repart d'un clic (`a_la_main` : il ouvre le modèle s'il est fermé).
    fn partir(&self, a_la_main: bool) {
        let arret = Annulation::new();
        let modeles = ModelesDuServeur::new(&self.etat);
        // Il s'ouvre d'abord : aucun fichier n'est encore en train d'être lu.
        let attend = if modeles.pret() { "" } else { "modele" };
        let suivie = (arret.clone(), attend);
        self.etat.lectures_en_fond.tenir().insert(self.cle.clone(), suivie);
        let en_train = EnTrain {
            modeles,
            une: self.clone(),
            arret,
        };
        tokio::spawn(async move {
            if a_la_main {
                let _ = en_train.modeles.attendre_pret(&en_train.arret, &|| ()).await;
            }
            let raison = match en_train.conduire().await {
                Ok(()) | Err(Arret::Lachee) => return,
                Err(Arret::Pause(raison)) => raison,
            };
            tracing::warn!("lecture en pause : {raison}");
            let une = &en_train.une;
            if une.passer(&[Etape::EnCours], Etape::Pause, &raison, None).await.is_ok() {
                let _ = une.dire().await;
            }
        });
    }
}

/// Le lecteur que l'outil reçoit pour une conversation.
pub struct LecteurDuServeur {
    etat: Weak<Interieur>,
    conversation: String,
}

impl LecteurDuServeur {
    pub fn new(etat: &Etat, conversation: &str) -> Self {
        LecteurDuServeur {
            etat: etat.faible(),
            conversation: conversation.to_string(),
        }
    }

    fn etat(&self) -> Result<Etat, Probleme> {
        Etat::depuis(&self.etat).ok_or_else(|| Probleme::new(Code::ApplicationFermeture))
    }
}

impl Lecteur for LecteurDuServeur {
    fn service(&self) -> BoxFuture<'_, Result<Option<String>, Probleme>> {
        Box::pin(async move { Ok(service(&modele_actuel(&self.etat()?).await?.1)) })
    }

    fn commencer(&self, neuve: Neuve) -> BoxFuture<'_, Result<u32, Probleme>> {
        Box::pin(async move {
            let etat = self.etat()?;
            // L'historique éteint, rien ne s'écrit : ni les réponses, ni leur tableau.
            if !super::donnees::historique_garde(&etat).await? {
                return Err(Probleme::new(Code::HistoriqueDesactive));
            }
            let texte = |chemin: &Chemin| chemin.to_string_lossy().into_owned();
            let fichiers = (0..).zip(neuve.fichiers);
            let fichiers: Vec<Fichier> = fichiers
                .map(|(rang, (chemin, ecarte))| Fichier::nouveau(rang, texte(&chemin), ecarte))
                .collect();
            let lecture = Lecture {
                conversation: self.conversation.clone(),
                numero: 0,
                question: neuve.question,
                colonnes: neuve.colonnes,
                dossier: texte(&neuve.dossier),
                racine: neuve.racine.as_deref().map(texte),
                service: neuve.service,
                etat: Etape::EnCours,
                raison: String::new(),
                ms: 0,
            };
            let commencer = move |connexion: &mut _| lectures::commencer(connexion, &lecture, &fichiers);
            let numero = etat.base.faire(commencer).await?;
            let une = Une {
                etat,
                cle: (self.conversation.clone(), numero),
            };
            une.partir(false);
            une.dire().await?;
            Ok(numero)
        })
    }
}

/// Le service en ligne de ce modèle ; rien quand il est de la maison.
fn service(modele: &VueDuModele) -> Option<String> {
    (!modele.fournisseur.proche).then(|| modele.fournisseur.cle.clone())
}

/// Ce qui arrête une lecture.
enum Arret {
    /// Quelqu'un l'a arrêtée, ou Moodix se ferme : son état est déjà écrit, ou le sera au lancement.
    Lachee,
    Pause(String),
}

impl From<Probleme> for Arret {
    fn from(probleme: Probleme) -> Self {
        Arret::Pause(probleme.texte())
    }
}

/// Pourquoi un fichier n'est pas lu.
enum Echec {
    /// Un autre voulait la place : il se relira.
    Repris,
    /// Le modèle n'a pas répondu : redemandé plus tard.
    Panne(Probleme),
    /// Ce fichier-là, refusé par le modèle.
    Refus(Raison),
    /// Toute la lecture s'arrête.
    Tous(Arret),
}

impl<T: Into<Arret>> From<T> for Echec {
    fn from(arret: T) -> Self {
        Echec::Tous(arret.into())
    }
}

/// Un fichier à lire, et ce qui en est déjà fait : la place reprise en route, seule la demande au modèle se refait.
struct ALire {
    fichier: Fichier,
    texte: Option<(Arc<str>, Raison)>,
    /// La réponse du modèle qui ne se lisait pas.
    avant: Option<String>,
    /// Quand il était lu, sans les attentes.
    lu: Vec<(Instant, Instant)>,
    pannes: u32,
    /// La dernière, et à partir de quand le redemander.
    panne: Option<(Probleme, Instant)>,
}

/// Quand un fichier au moins était lu : à plusieurs, le même moment ne compte qu'une fois.
#[derive(Default)]
struct Temps(Vec<(Instant, Instant)>);

impl Temps {
    /// Ajoute ce moment ; rend ce qui n'y était pas encore.
    fn ajouter(&mut self, (debut, fin): (Instant, Instant)) -> Duration {
        let duree = |(debut, fin): &(Instant, Instant)| *fin - *debut;
        let touche = |un: &mut (Instant, Instant)| un.0 <= fin && debut <= un.1;
        let deja: Vec<_> = self.0.extract_if(.., touche).collect();
        let reunis = deja
            .iter()
            .fold((debut, fin), |reunis, un| (reunis.0.min(un.0), reunis.1.max(un.1)));
        self.0.push(reunis);
        duree(&reunis) - deja.iter().map(duree).sum::<Duration>()
    }
}

/// Ce que chaque fichier a donné, dans leur ordre : à plusieurs ils finissent en désordre, et un refus vient plus vite qu'une
/// réponse, mais « refusés de suite » veut toujours dire l'un après l'autre.
#[derive(Default)]
struct Suite(BTreeMap<u32, Rendu>);

enum Rendu {
    EnCours,
    Lu,
    /// Refusé ; rien : c'est écrit.
    Refuse(Option<Box<ALire>>),
}

impl Suite {
    /// Les refus qui sont sûrement la faute de leur fichier, à écrire ; et la raison du troisième de suite, qui ne l'est plus :
    /// la lecture se met en pause, lui et les suivants restent à lire. Après un fichier encore en cours, un refus attend de
    /// savoir combien il en suit.
    fn juger(&mut self) -> (Vec<ALire>, Option<Raison>) {
        let (mut surs, mut de_suite, mut pause, mut connu) = (Vec::new(), Vec::new(), None, true);
        for (rang, rendu) in &self.0 {
            match rendu {
                Rendu::EnCours | Rendu::Lu => {
                    de_suite.clear();
                    connu = matches!(rendu, Rendu::Lu);
                }
                Rendu::Refuse(refus) => {
                    if de_suite.len() + 1 == ESSAIS as usize {
                        surs.append(&mut de_suite);
                        pause = refus.as_ref().map(|un| un.fichier.raison.clone());
                        break;
                    }
                    de_suite.push(*rang);
                    if connu {
                        surs.push(*rang);
                    }
                }
            }
        }
        let pris = surs.iter().filter_map(|rang| match self.0.get_mut(rang) {
            Some(Rendu::Refuse(refus)) => refus.take(),
            Some(Rendu::EnCours | Rendu::Lu) | None => None,
        });
        (pris.map(|un| *un).collect(), pause)
    }
}

struct EnTrain {
    une: Une,
    modeles: ModelesDuServeur,
    arret: Annulation,
}

impl EnTrain {
    async fn conduire(&self) -> Result<(), Arret> {
        // Une conversation effacée n'a plus rien à lire.
        let (lecture, fichiers) = self.une.lire().await.map_err(|_| Arret::Lachee)?;
        let mut a_lire: VecDeque<ALire> = fichiers
            .into_iter()
            .filter(|un| un.etat == EtatFichier::Attend)
            .map(|fichier| ALire {
                fichier,
                texte: None,
                avant: None,
                lu: Vec::new(),
                pannes: 0,
                panne: None,
            })
            .collect();
        let mut lecteurs = FuturesUnordered::new();
        let (mut dite, mut temps, mut suite) = (Instant::now(), Temps::default(), Suite::default());
        while !(a_lire.is_empty() && lecteurs.is_empty()) {
            let seul = lecteurs.is_empty();
            let (mut un, lu) = tokio::select! {
                biased;
                Some(rendu) = lecteurs.next() => rendu,
                tour = self.tour(&lecture, &mut a_lire, seul) => {
                    let Some(un) = a_lire.pop_front() else { continue };
                    match tour {
                        Ok(place) => {
                            suite.0.insert(un.fichier.rang, Rendu::EnCours);
                            lecteurs.push(self.un(&lecture, un, place));
                            continue;
                        }
                        Err(echec) => (un, Err(echec)),
                    }
                }
            };
            let mut a_ecrire = Vec::new();
            let rang = un.fichier.rang;
            match lu {
                Ok(()) => {
                    suite.0.insert(rang, Rendu::Lu);
                    a_ecrire.push(un);
                }
                Err(Echec::Refus(raison)) => {
                    (un.fichier.etat, un.fichier.raison) = (EtatFichier::Illisible, raison);
                    suite.0.insert(rang, Rendu::Refuse(Some(Box::new(un))));
                }
                Err(Echec::Repris) => {
                    a_relire(&mut a_lire, un);
                    continue;
                }
                Err(Echec::Panne(echec)) => {
                    if trop_de_demandes(&echec) {
                        self.modeles.trop_de_demandes();
                    }
                    un.pannes += 1;
                    let attente = self.modeles.attente_apres_trop() * un.pannes;
                    un.panne = Some((echec, Instant::now() + attente));
                    a_relire(&mut a_lire, un);
                    continue;
                }
                Err(Echec::Tous(arret)) => return Err(arret),
            }
            let (refuses, pause) = suite.juger();
            a_ecrire.extend(refuses);
            for un in a_ecrire {
                let ms: Duration = un.lu.into_iter().map(|moment| temps.ajouter(moment)).sum();
                let ms = i64::try_from(ms.as_millis()).unwrap_or(i64::MAX);
                let sienne = lecture.clone();
                let garder = move |connexion: &mut _| lectures::repondre(connexion, &sienne, &un.fichier, ms);
                if !self.une.etat.base.faire(garder).await? {
                    return Err(Arret::Lachee);
                }
            }
            if let Some(raison) = pause {
                tracing::warn!("fichier refusé par le modèle : {}", raison.au_modele);
                return Err(Arret::Pause(raison.a_l_utilisateur));
            }
            if dite.elapsed() >= NOUVELLE {
                dite = Instant::now();
                self.une.dire().await?;
            }
        }
        Ok(self.une.clore(&[Etape::EnCours], Etape::Finie).await?)
    }

    /// La place de lire le premier de `a_lire`, une fois passée sa dernière panne ; sans lui, rien.
    async fn tour(&self, lecture: &Lecture, a_lire: &mut VecDeque<ALire>, seul: bool) -> Result<Place, Echec> {
        let Some(suivant) = a_lire.front() else {
            return std::future::pending().await;
        };
        if let Some((echec, pas_avant)) = &suivant.panne {
            self.attendre(pas_avant.saturating_duration_since(Instant::now()))
                .await?;
            // Le modèle est tombé en le lisant. Il devinait les mots suivants, ou il en lisait plusieurs : ce n'est la faute
            // d'aucun, et il se rouvre sans, comme pour une réponse. Sinon, c'est ce fichier. (Fermé par quelqu'un, il est
            // seulement attendu.)
            let chat = &self.une.etat.moteurs.chat;
            if !self.modeles.distant() && chat.etat_seul() == EtatModele::Error {
                if !chat.tombe_en_devinant().await {
                    return Err(refuse(echec));
                }
                self.retenue("modele").await;
                let _ = self.modeles.attendre_pret(&self.arret, &|| ()).await;
            }
            let essais = if trop_de_demandes(echec) { ESSAIS_TROP } else { ESSAIS };
            if suivant.pannes >= essais && self.modeles.pret() {
                return Err(echec.clone().into());
            }
            // Elle a pu en arrêter d'autres, et elle est passée pour tous : aucun ne répond de la prochaine.
            for un in a_lire {
                un.panne = None;
            }
        }
        Ok(self.place(lecture, seul).await?)
    }

    async fn un(&self, lecture: &Lecture, mut un: ALire, place: Place) -> (ALire, Result<(), Echec>) {
        let lu = self.lire(lecture, &mut un, place).await;
        (un, lu)
    }

    /// Lit un fichier à cette place : ses valeurs, ou pourquoi il n'en a pas.
    async fn lire(&self, lecture: &Lecture, un: &mut ALire, place: Place) -> Result<(), Echec> {
        let mut place = Some(place);
        if un.texte.is_none() {
            let depuis = Instant::now();
            let racine = lecture.racine.as_deref().map(Chemin::new);
            let secrets = self.une.etat.dossiers.secrets();
            let texte = texte_de(Chemin::new(&un.fichier.chemin), racine, &secrets, &self.arret);
            tokio::pin!(texte);
            // Un long document s'extrait jusqu'au bout, sans retenir la place.
            let texte = loop {
                let reprise = async {
                    match &place {
                        Some(place) => place.annulation().annulee().await,
                        None => std::future::pending().await,
                    }
                };
                tokio::select! {
                    texte = &mut texte => break texte,
                    () = self.arret.annulee() => return Err(Arret::Lachee.into()),
                    () = reprise => place = None,
                }
            };
            un.lu.push((depuis, Instant::now()));
            match texte {
                Ok(texte) => un.texte = Some(texte),
                // Un disque débranché n'est pas cent fichiers disparus.
                Err(_) if !lecture.dossier.is_empty() && !Chemin::new(&lecture.dossier).is_dir() => {
                    return Err(Probleme::new(Code::DossierAbsent)
                        .avec("chemin", &lecture.dossier)
                        .into());
                }
                Err(raison) => {
                    (un.fichier.etat, un.fichier.raison) = (EtatFichier::Illisible, raison);
                    return Ok(());
                }
            }
        }
        let Some(place) = place else { return Err(Echec::Repris) };
        tokio::select! {
            biased;
            () = self.arret.annulee() => Err(Arret::Lachee.into()),
            () = place.annulation().annulee() => Err(Echec::Repris),
            lu = self.demander(lecture, un, &place) => lu,
        }
    }

    /// Demande au modèle les valeurs d'un fichier dont le texte est lu ; une seconde fois quand sa réponse ne se lit pas.
    async fn demander(&self, lecture: &Lecture, un: &mut ALire, place: &Place) -> Result<(), Echec> {
        let mut depuis = Instant::now();
        let (fournisseur, modele) = modele_actuel(&self.une.etat).await?;
        // La place tenue, il ne change plus : celui d'avant elle a pu.
        if service(&modele).is_some_and(|chez| lecture.service.as_ref() != Some(&chez)) {
            return Err(Echec::Repris);
        }
        let Some((texte, en_partie)) = un.texte.clone() else {
            return Err(Echec::Repris);
        };
        let fenetre = modele.fenetre.unwrap_or(u64::from(moodix_models::contexte::MIN));
        let permis = fenetre - RESERVE.min(fenetre / 2);
        loop {
            let mut lus = debut(&texte, TEXTE_MAX).len();
            let corps = loop {
                let corps = lecteur::demander(lecture, &texte[..lus], un.avant.as_deref(), modele.local);
                // Un jeton fait un octet au moins : un petit fichier n'a pas à être compté.
                let compte = match lus as u64 > permis {
                    true => fournisseur.compter(&corps).await.map_or(0, |compte| compte.used),
                    false => 0,
                };
                if compte <= permis {
                    break corps;
                }
                let signes = texte[..lus].chars().count() as f64 * 0.9 * permis as f64 / compte as f64;
                lus = debut(&texte, signes as usize).len();
            };
            let demande = Demande {
                corps,
                breve: false,
                case: place.case(),
                annulation: place.annulation().clone(),
            };
            let reponse = async {
                match fournisseur.repondre(demande).await? {
                    Reponse::Entiere(corps) => Ok(corps),
                    Reponse::Flux(flux) => entiere(flux).await,
                }
            };
            let corps = match tokio::time::timeout(DELAI, reponse).await {
                Ok(Ok(corps)) => corps,
                Ok(Err(echec)) => {
                    let echec = echec.probleme();
                    let refus = matches!(echec.code, Code::MoteurRefuseRequete | Code::DistantRefuse);
                    return Err(if refus { refuse(&echec) } else { Echec::Panne(echec) });
                }
                Err(_) => {
                    let dit = "The model took too long to read it";
                    return Err(Echec::Refus(Raison::new(Code::LectureTropLente, &[], dit)));
                }
            };
            self.modeles.reponse_reussie();
            un.lu.push((depuis, Instant::now()));
            depuis = Instant::now();
            let dit = contenu(&corps).and_then(Value::as_str).unwrap_or_default();
            let fichier = &mut un.fichier;
            if let Some(valeurs) = lecteur::lire(dit, &lecture.colonnes) {
                fichier.etat = EtatFichier::Lu;
                fichier.absentes = lecteur::absentes(&texte[..lus], &lecture.colonnes, &valeurs);
                fichier.valeurs = valeurs;
                fichier.raison = if lus < texte.len() {
                    let part = lus * 100 / texte.len();
                    let dit = format!("Too long: only the first {part}% was read");
                    Raison::new(Code::LectureTropLong, &[("part", part.to_string())], dit)
                } else {
                    en_partie
                };
                return Ok(());
            }
            if un.avant.replace(dit.to_string()).is_some() {
                let dit = "The model gave no usable answer, twice";
                fichier.etat = EtatFichier::Illisible;
                fichier.raison = Raison::new(Code::LectureSansReponse, &[], dit);
                return Ok(());
            }
        }
    }

    /// Une place pour lire un fichier, quand rien d'autre n'en a besoin. Le modèle fermé (une création, le Studio, « Arrêter »)
    /// est attendu, comme le retour de celui que l'utilisateur a accepté. `seul` : aucun autre fichier n'est en train d'être lu.
    async fn place(&self, lecture: &Lecture, seul: bool) -> Result<Place, Arret> {
        let etat = &self.une.etat;
        loop {
            let modele = modele_actuel(etat).await?.1;
            let attend = if self.modeles.creation_tient_le_chat() {
                "creation"
            } else if service(&modele).is_some_and(|chez| lecture.service.as_ref() != Some(&chez)) {
                "service"
            } else if modele.local && etat.moteurs.chat.places() == 1 && etat.boucle().une_reponse_avance("").await {
                // Sa seule place garde la conversation lue : entre deux passages, la lecture la lui prendrait.
                "reponse"
            } else if !self.modeles.pret() {
                "modele"
            } else {
                let lieux = self.modeles.lieux_d_une_reponse();
                // Le début de ses demandes est le même : elle reprend ses cases plutôt que celle d'un autre.
                let (conversation, numero) = &self.une.cle;
                let demande = DemandeDePlace::new(Genre::LectureFichiers, &lieux, true)
                    .de_rang(Rang::Fond)
                    .de(&format!("{conversation}/{numero}"));
                match etat.file.prendre(demande, Politique::SiLibre).await {
                    Ok(place) => {
                        self.retenue("").await;
                        return Ok(place);
                    }
                    Err(_) => "reponse",
                }
            };
            if seul {
                self.retenue(attend).await;
            }
            self.attendre(REGARD).await?;
        }
    }

    /// Ce qui retient la lecture ; la page l'apprend quand cela change.
    async fn retenue(&self, attend: &'static str) {
        let change = match self.une.etat.lectures_en_fond.tenir().get_mut(&self.une.cle) {
            Some((_, avant)) => std::mem::replace(avant, attend) != attend,
            None => false,
        };
        if change {
            let _ = self.une.dire().await;
        }
    }

    async fn attendre(&self, temps: Duration) -> Result<(), Arret> {
        tokio::select! {
            () = tokio::time::sleep(temps) => Ok(()),
            () = self.arret.annulee() => Err(Arret::Lachee),
        }
    }
}

/// Un fichier retrouve son rang parmi ceux qui restent : ils se lisent toujours du premier au dernier.
fn a_relire(a_lire: &mut VecDeque<ALire>, un: ALire) {
    let ici = a_lire.partition_point(|autre| autre.fichier.rang < un.fichier.rang);
    a_lire.insert(ici, un);
}

fn refuse(echec: &Probleme) -> Echec {
    Echec::Refus(Raison::new(Code::LectureRefusee, &[], echec.texte()))
}

#[cfg(test)]
mod essais;
