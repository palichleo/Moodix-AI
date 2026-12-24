//! La même question posée à chaque fichier (`moodix_outils::chaque_fichier`), conduite par le serveur : un fichier à la fois, en
//! fond. Tout le reste passe devant : une réponse, une création ou un changement de modèle prend la place, et le fichier en
//! cours se relira. Une lecture n'ouvre jamais le modèle d'elle-même : elle attend qu'il soit là.
//!
//! - `GET /api/lectures?conversation=` : celles d'une conversation.
//! - `POST /api/lectures/{conversation}/{numero}/{geste}` : `pause`, `reprendre`, `arreter`, `ouvrir` (le tableau).
//!
//! Le fil dit `lecture` (la même vue) à chaque changement d'état et pendant qu'elle avance, trois fois par seconde au plus.

use std::collections::HashMap;
use std::path::{Path as Chemin, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError, Weak};
use std::time::{Duration, Instant};

use axum::Router;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::{get as route_get, post as route_post};
use futures_util::future::BoxFuture;
use serde_json::{Value, json};

use moodix_agent::{chaque_fichier as lecteur, passages::demande::contenu};
use moodix_boucle::conduite::{Modeles as _, trop_de_demandes};
use moodix_boucle::contexte::VueDuModele;
use moodix_core::evenements::Genre as Evenement;
use moodix_core::file::{Demande as DemandeDePlace, Genre, Place, Politique};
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
        let mut en_train = EnTrain {
            modeles,
            une: self.clone(),
            arret,
            refuses: 0,
        };
        tokio::spawn(async move {
            if a_la_main {
                let _ = en_train.modeles.attendre_pret(&en_train.arret, &|| ()).await;
            }
            let raison = match en_train.conduire().await {
                Ok(()) | Err(Arret::Lachee) => return,
                Err(Arret::Pause(raison)) => raison,
                Err(Arret::Refus(raison)) => {
                    tracing::warn!("fichier refusé par le modèle : {}", raison.au_modele);
                    raison.a_l_utilisateur
                }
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

/// Ce qui arrête une lecture, ou un de ses fichiers.
enum Arret {
    /// Quelqu'un l'a arrêtée, ou Moodix se ferme : son état est déjà écrit, ou le sera au lancement.
    Lachee,
    Pause(String),
    /// Ce fichier-là, refusé par le modèle.
    Refus(Raison),
}

impl From<Probleme> for Arret {
    fn from(probleme: Probleme) -> Self {
        Arret::Pause(probleme.texte())
    }
}

struct EnTrain {
    une: Une,
    modeles: ModelesDuServeur,
    arret: Annulation,
    /// Les fichiers refusés de suite.
    refuses: u32,
}

impl EnTrain {
    async fn conduire(&mut self) -> Result<(), Arret> {
        let mut dite = Instant::now();
        loop {
            // Une conversation effacée n'a plus rien à lire.
            let (lecture, fichiers) = self.une.lire().await.map_err(|_| Arret::Lachee)?;
            let Some(mut fichier) = fichiers.into_iter().find(|un| un.etat == EtatFichier::Attend) else {
                return Ok(self.une.clore(&[Etape::EnCours], Etape::Finie).await?);
            };
            let mut ms = Duration::ZERO;
            match self.un(&lecture, &mut fichier, &mut ms).await {
                Ok(()) => self.refuses = 0,
                Err(Arret::Refus(raison)) if self.refuses + 1 < ESSAIS => {
                    self.refuses += 1;
                    (fichier.etat, fichier.raison) = (EtatFichier::Illisible, raison);
                }
                Err(arret) => return Err(arret),
            }
            let ms = i64::try_from(ms.as_millis()).unwrap_or(i64::MAX);
            let garder = move |connexion: &mut _| lectures::repondre(connexion, &lecture, &fichier, ms);
            self.une.etat.base.faire(garder).await?;
            if dite.elapsed() >= NOUVELLE {
                dite = Instant::now();
                self.une.dire().await?;
            }
        }
    }

    /// Lit un fichier : ses valeurs, ou pourquoi il n'en a pas ; `ms` : le temps de lecture, sans les attentes.
    async fn un(&self, lecture: &Lecture, fichier: &mut Fichier, ms: &mut Duration) -> Result<(), Arret> {
        let depuis = Instant::now();
        let (racine, secrets) = (
            lecture.racine.as_deref().map(Chemin::new),
            self.une.etat.dossiers.secrets(),
        );
        let lu = tokio::select! {
            lu = texte_de(Chemin::new(&fichier.chemin), racine, &secrets, &self.arret) => lu,
            () = self.arret.annulee() => return Err(Arret::Lachee),
        };
        *ms = depuis.elapsed();
        fichier.etat = EtatFichier::Illisible;
        let (texte, en_partie) = match lu {
            Ok(lu) => lu,
            // Un disque débranché n'est pas cent fichiers disparus.
            Err(_) if !lecture.dossier.is_empty() && !Chemin::new(&lecture.dossier).is_dir() => {
                return Err(Probleme::new(Code::DossierAbsent)
                    .avec("chemin", &lecture.dossier)
                    .into());
            }
            Err(raison) => {
                fichier.raison = raison;
                return Ok(());
            }
        };
        let mut avant: Option<String> = None;
        for _ in 0..2 {
            let (dit, lus) = self.demander(lecture, &texte, avant.as_deref(), ms).await?;
            if let Some(valeurs) = lecteur::lire(&dit, &lecture.colonnes) {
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
            avant = Some(dit);
        }
        let dit = "The model gave no usable answer, twice";
        fichier.raison = Raison::new(Code::LectureSansReponse, &[], dit);
        Ok(())
    }

    /// Demande au modèle : ce qu'il dit, et combien d'octets de `texte` il a lus. `avant` : sa réponse illisible.
    async fn demander(
        &self,
        lecture: &Lecture,
        texte: &str,
        avant: Option<&str>,
        ms: &mut Duration,
    ) -> Result<(String, usize), Arret> {
        let mut pannes = 0;
        loop {
            let place = self.place(lecture).await?;
            let depuis = Instant::now();
            let (fournisseur, modele) = modele_actuel(&self.une.etat).await?;
            // La place tenue, il ne change plus : celui d'avant elle a pu.
            if service(&modele).is_some_and(|chez| lecture.service.as_ref() != Some(&chez)) {
                continue;
            }
            let fenetre = modele.fenetre.unwrap_or(u64::from(moodix_models::contexte::MIN));
            let permis = fenetre - RESERVE.min(fenetre / 2);
            let mut lus = debut(texte, TEXTE_MAX).len();
            let corps = loop {
                let corps = lecteur::demander(lecture, &texte[..lus], avant, modele.local);
                // Un jeton fait un octet au moins : un petit fichier n'a pas à être compté.
                let compte = match lus as u64 > permis {
                    true => fournisseur.compter(&corps).await.map_or(0, |compte| compte.used),
                    false => 0,
                };
                if compte <= permis {
                    break corps;
                }
                let signes = texte[..lus].chars().count() as f64 * 0.9 * permis as f64 / compte as f64;
                lus = debut(texte, signes as usize).len();
            };
            let annulation = place.annulation().clone();
            let demande = Demande {
                corps,
                breve: false,
                annulation: annulation.clone(),
            };
            let reponse = async {
                match fournisseur.repondre(demande).await? {
                    Reponse::Entiere(corps) => Ok(corps),
                    Reponse::Flux(flux) => entiere(flux).await,
                }
            };
            let recue = tokio::select! {
                biased;
                () = self.arret.annulee() => return Err(Arret::Lachee),
                // Un autre veut la place : ce fichier se relira.
                () = annulation.annulee() => continue,
                recue = tokio::time::timeout(DELAI, reponse) => recue,
            };
            drop(place);
            let echec = match recue {
                Ok(Ok(corps)) => {
                    self.modeles.reponse_reussie();
                    *ms += depuis.elapsed();
                    let dit = contenu(&corps).and_then(Value::as_str).unwrap_or_default();
                    return Ok((dit.to_string(), lus));
                }
                Ok(Err(echec)) => echec.probleme(),
                Err(_) => {
                    let dit = "The model took too long to read it";
                    return Err(Arret::Refus(Raison::new(Code::LectureTropLente, &[], dit)));
                }
            };
            pannes += 1;
            if trop_de_demandes(&echec) {
                self.modeles.trop_de_demandes();
            }
            self.attendre(self.modeles.attente_apres_trop() * pannes).await?;
            // Refusé, ou le modèle est tombé en le lisant : c'est ce fichier. Fermé par quelqu'un, ou tombé en devinant les
            // mots suivants : il est attendu.
            let chat = &self.une.etat.moteurs.chat;
            let tombe = modele.local && chat.etat_seul() == EtatModele::Error && !chat.tombe_en_devinant().await;
            if tombe || matches!(echec.code, Code::MoteurRefuseRequete | Code::DistantRefuse) {
                return Err(Arret::Refus(Raison::new(Code::LectureRefusee, &[], echec.texte())));
            }
            if pannes >= ESSAIS && self.modeles.pret() {
                return Err(echec.into());
            }
        }
    }

    /// La place de lire un fichier, quand plus rien n'en a besoin : ni une création, ni une réponse, d'aucune conversation. Le
    /// modèle fermé (une création, le Studio, « Arrêter ») est attendu, comme le retour de celui que l'utilisateur a accepté.
    async fn place(&self, lecture: &Lecture) -> Result<Place, Arret> {
        let etat = &self.une.etat;
        loop {
            let modele = modele_actuel(etat).await?.1;
            let attend = if self.modeles.creation_tient_le_chat() {
                "creation"
            } else if service(&modele).is_some_and(|chez| lecture.service.as_ref() != Some(&chez)) {
                "service"
            } else if modele.local && etat.boucle().une_reponse_avance("").await {
                "reponse"
            } else if !self.modeles.pret() {
                "modele"
            } else {
                let lieux = self.modeles.lieux_d_une_reponse();
                let demande = DemandeDePlace::new(Genre::LectureFichiers, &lieux, true).de_fond();
                match etat.file.prendre(demande, Politique::SiLibre).await {
                    Ok(place) => {
                        self.retenue("").await;
                        return Ok(place);
                    }
                    Err(_) => "reponse",
                }
            };
            self.retenue(attend).await;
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

#[cfg(test)]
mod essais;
