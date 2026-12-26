//! Les appels d'agent d'une réponse, faits dans l'ordre (`axolithe-outils`). Chacun est noté comme l'effet en cours,
//! la conversation écrite, avant de partir : après un arrêt du serveur, il n'est jamais refait (`reprendre` finit le
//! tour, et son appel sans résultat reçoit « resté sans suite »). Son résultat est rendu au modèle tel que l'outil le
//! donne, erreur exacte comprise. Une image lue lui est montrée dans un message à part, après tous les résultats :
//! un résultat d'outil n'est que du texte pour les gabarits de llama.cpp, et les résultats d'une même réponse doivent
//! se suivre.
//!
//! Les lectures qui se suivent (`read`, `glob`, `grep`, `webfetch`, `websearch`) partent ensemble (`Lecture`), et chacune
//! est attendue à son tour : étapes, accords et résultats restent dans l'ordre des appels. Une écriture ou une commande
//! attend ce qui la précède et se fait seule.
//!
//! L'accord de l'utilisateur (une lecture hors du Workspace, une écriture, une commande) : l'outil le demande
//! (`Contexte::obtenir`), la demande arrive ici, qui applique la règle (`crate::accords` : le niveau du fournisseur du
//! modèle qui répond, ce qui est retenu pour le projet), puis, s'il le faut, la pose à la page : le tour attend (`Attente::Accord`, l'étape « attend »), l'effet en
//! cours toujours noté, et lit sa réponse sur `reponses` (Autoriser, Refuser, Toujours autoriser). Un refus est rendu
//! au modèle par l'outil, qui garde ses outils. Arrêté pendant l'attente, rien n'est lancé ; le serveur arrêté
//! pendant l'attente, la question revient au lancement suivant (`reprise`) ; la page fermée, le tour attend sa réponse.

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use futures_util::future::BoxFuture;
use serde_json::{Value, json};
use tokio::sync::{mpsc, oneshot};
use tokio::task::JoinSet;

use super::sous_agents::Lance;
use super::{Arret, Conduite, Vivant};
use crate::accords::{self, Choix, Decision, Niveau, Question};
use crate::changements::{Auteur, TemoinDuTour};
use crate::etapes::Ouverte;
use crate::evenement::EvenementTour;
use crate::tour::{Attente, Effet, EnCours, EtatTour};
use axolithe_core::{Code, Probleme};
use axolithe_outils::changements::Temoin;
use axolithe_outils::sous_agent::Fin;
use axolithe_outils::{Accord, Boite, Contexte, Demande, Ecoute, Genre as Demandee, Rendu, Sortie, plan};
use axolithe_store::etapes::{Genre, Issue};
use axolithe_store::recherche::vues::Anciennes;
use axolithe_store::reglages::{self, Cle};

/// Les lectures d'une réponse qui se font ensemble, au plus.
const LECTURES_ENSEMBLE: usize = 8;

/// Une lecture partie avec ses voisines : ce qu'elle rend, et si son accord a été refusé. Laissée là, elle s'arrête.
type Lecture = JoinSet<(Result<Sortie, Probleme>, bool)>;

/// Ce qui est parti avant le tour de son appel, par identifiant d'appel.
#[derive(Default)]
struct Partis {
    sous_agents: HashMap<String, Lance>,
    lectures: HashMap<String, Lecture>,
    /// Ce que rendent les appels partis avant un arrêt d'Axolithe (`reprise`) : ils ne se refont pas.
    rendus: HashMap<String, String>,
    /// L'étape des sous-agents, de côté tant qu'un autre appel de la réponse se fait.
    delegue: Option<Ouverte>,
}

/// Le sous-agent qui demande un accord : son nom, et l'appel `task` qui l'a lancé.
pub(super) struct Demandeur {
    nom: String,
    appel: String,
}

/// Comment une question se pose à l'utilisateur, s'il le faut.
#[derive(Default)]
pub(super) struct Pose {
    /// Son identifiant : le même quand un sous-agent passé en fond la reprend à la réponse qui la posait pour lui.
    pub id: String,
    /// L'adresse de la page est déjà dans la conversation du sous-agent (`vues::vue`).
    vue: bool,
    /// Où dire qu'elle est posée à l'utilisateur : une demande que la règle décide ne l'est jamais.
    pub posee: Option<oneshot::Sender<()>>,
}

impl Pose {
    pub(super) fn neuve() -> Pose {
        Pose {
            id: uuid::Uuid::new_v4().to_string(),
            ..Pose::default()
        }
    }

    /// La même, confiée à la réponse principale : la question, et ce qui dit qu'elle est posée.
    pub(super) fn confiee(&self, vue: bool) -> (Pose, oneshot::Receiver<()>) {
        let (posee, est_posee) = oneshot::channel();
        let pose = Pose {
            id: self.id.clone(),
            vue,
            posee: Some(posee),
        };
        (pose, est_posee)
    }
}

/// À qui va la réponse d'une question. Lâché sans être donné : elle n'est pas décidée.
pub(super) struct Retour {
    envoi: oneshot::Sender<bool>,
    /// Le sous-agent qui la fait poser.
    sous_agent: Option<Arc<Vivant>>,
}

impl Retour {
    pub(super) fn neuf(sous_agent: Option<Arc<Vivant>>) -> (Retour, oneshot::Receiver<bool>) {
        let (envoi, recu) = oneshot::channel();
        (Retour { envoi, sous_agent }, recu)
    }

    /// Plus personne n'attend la réponse ici : son outil arrêté, ou le sous-agent passé en fond, qui la demande lui-même.
    fn est_parti(&self) -> bool {
        self.envoi.is_closed() || self.sous_agent.as_ref().is_some_and(|lui| lui.en_fond())
    }

    /// Rend la main quand plus personne ne l'attend.
    pub(super) async fn parti(&mut self) {
        match &self.sous_agent {
            None => self.envoi.closed().await,
            Some(lui) => tokio::select! {
                () = self.envoi.closed() => {}
                () = lui.passe_en_fond() => {}
            },
        }
    }

    fn donner(self, accorde: bool) {
        let _ = self.envoi.send(accorde);
    }
}

/// Ce qu'une commande écrit, dit à la page pendant qu'elle tourne.
struct EnDirect {
    vivant: Arc<Vivant>,
    fil: Arc<axolithe_core::evenements::Fil>,
    appel: String,
    /// Écrit pendant que son étape est de côté (la question d'un sous-agent) : elle le reprend en revenant.
    retenu: std::sync::Mutex<String>,
}

impl EnDirect {
    fn ranger(&self, texte: &str) {
        let mut retenu = self.retenu.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        retenu.push_str(texte);
        if self.vivant.etape_sortie(&self.appel, &retenu) {
            retenu.clear();
        }
    }
}

impl Ecoute for EnDirect {
    fn sortie(&self, texte: &str) {
        self.ranger(texte);
        crate::evenement::publier(
            &self.fil,
            &self.vivant.id,
            &self.vivant.conversation,
            &EvenementTour::Sortie {
                appel: self.appel.clone(),
                texte: texte.to_string(),
            },
        );
    }
}

/// L'étape des sous-agents lancés dans une réponse (`(appel, nom)`, dans son ordre) : le nom d'un seul, leur nombre
/// pour plusieurs. De côté jusqu'au premier de leurs appels ; rien quand il n'y en a pas.
fn etape_des_sous_agents(lances: &[(String, String)]) -> Option<Ouverte> {
    let resume = match lances {
        [] => return None,
        [(_, nom)] => nom.clone(),
        plusieurs => axolithe_core::textes::texte(Code::BoucleSousAgents, &[("nombre", plusieurs.len().to_string())]),
    };
    let mut ouverte = Ouverte::new(Genre::Delegue, &resume);
    ouverte.appels = lances.iter().map(|(appel, _)| appel.clone()).collect();
    Some(ouverte.de_cote())
}

/// Une demande d'accord en route vers la conduite qui la décide.
pub(super) struct DemandeDAccord {
    demande: Box<Demande>,
    /// Le sous-agent qui la fait ; rien : la conversation elle-même.
    qui: Option<Demandeur>,
    pose: Pose,
    /// L'appel de la lecture qui la fait, partie avec ses voisines : posée à son tour seulement.
    lecture: Option<String>,
    retour: Retour,
}

/// Ce qu'une conduite fait pour ses outils et ses sous-agents pendant qu'ils travaillent.
pub(super) enum DemandeALaConduite {
    Accord(DemandeDAccord),
    /// Un sous-agent passe le bloc de réponses : la question « Continuer ? » de toute la famille.
    Continuer(Pose, Retour),
}

/// L'accord qu'un outil demande, passé à la conduite qui le décide : la règle, puis la page.
struct ParLaConduite {
    envoi: mpsc::UnboundedSender<DemandeALaConduite>,
    /// `DemandeDAccord::lecture`.
    lecture: Option<String>,
    /// Un accord a été refusé à cet appel : son étape le dit.
    refuse: AtomicBool,
}

impl Accord for ParLaConduite {
    fn demander<'a>(&'a self, demande: &'a Demande) -> BoxFuture<'a, bool> {
        Box::pin(async move {
            let (retour, recu) = Retour::neuf(None);
            let envoyee = self.envoi.send(DemandeALaConduite::Accord(DemandeDAccord {
                demande: Box::new(demande.clone()),
                qui: None,
                pose: Pose::neuve(),
                lecture: self.lecture.clone(),
                retour,
            }));
            let accorde = envoyee.is_ok() && recu.await.unwrap_or(false);
            if !accorde {
                self.refuse.store(true, Ordering::Relaxed);
            }
            accorde
        })
    }
}

/// Le message, interne au tour, qui montre au modèle l'image rendue par l'appel `id`, avec la ligne qui la nomme.
fn image_lue(id: &str, legende: &str, adresse: &str) -> Value {
    json!({
        "role": "user",
        "internal": true,
        crate::agent::IMAGE_LUE: id,
        "content": [
            {"type": "text", "text": legende},
            {"type": "image_url", "image_url": {"url": adresse}},
        ],
    })
}

/// L'adresse de la page que `demande` veut lire, ou le serveur du réseau, est-elle déjà dans cette conversation ?
pub(super) fn adresse_dite(messages: &[Value], demande: &Demande) -> bool {
    match demande.genre {
        Demandee::Web => crate::vues::vue(messages, &demande.detail),
        Demandee::Lecture => crate::vues::serveur_nomme(messages, &demande.chemin),
        Demandee::Ecriture
        | Demandee::Commande
        | Demandee::Recherche
        | Demandee::Envoi { .. }
        | Demandee::Conversations { .. } => false,
    }
}

/// L'outil qu'un appel nomme.
fn nom_de_l_appel(appel: &Value) -> &str {
    appel
        .pointer("/function/name")
        .and_then(Value::as_str)
        .unwrap_or_default()
}

/// Les lectures en tête de `appels`, parties ensemble ; une seule n'a pas à partir d'avance. Un appel répété
/// (`refaits`) ne se fait pas.
fn lire_ensemble(
    boite: &Arc<Boite>,
    appels: &[Value],
    ecrits: &[String],
    refaits: &[Option<String>],
    envoi: &mpsc::UnboundedSender<DemandeALaConduite>,
    annulation: &axolithe_core::Annulation,
) -> HashMap<String, Lecture> {
    let nom_vise = |appel: &Value| crate::agent::outil_vise(boite, nom_de_l_appel(appel));
    let ensemble: Vec<(&Value, &String)> = appels
        .iter()
        .zip(ecrits)
        .zip(refaits)
        .take_while(|((appel, _), _)| nom_vise(appel).is_some_and(|nom| crate::agent::ne_fait_que_lire(&nom)))
        // Chacun à son tour : l'accord donné au premier vaut pour les suivants.
        .filter(|((appel, _), _)| nom_vise(appel).is_none_or(|nom| nom != axolithe_outils::anciennes::NOM))
        .filter(|(_, refait)| refait.is_none())
        .map(|(lecture, _)| lecture)
        .take(LECTURES_ENSEMBLE)
        .collect();
    if ensemble.len() < 2 {
        return HashMap::new();
    }
    ensemble
        .into_iter()
        .map(|(appel, ecrit)| {
            let id = appel["id"].as_str().unwrap_or_default().to_string();
            let accord = ParLaConduite {
                envoi: envoi.clone(),
                lecture: Some(id.clone()),
                refuse: AtomicBool::new(false),
            };
            let (boite, annulation) = (boite.clone(), annulation.clone());
            let (outil, ecrit) = (nom_de_l_appel(appel).to_string(), ecrit.clone());
            let mut lecture = Lecture::new();
            lecture.spawn(async move {
                let contexte = Contexte {
                    accord: &accord,
                    annulation: &annulation,
                    lanceur: None,
                    messager: None,
                    ecoute: None,
                    temoin: None,
                };
                let fait = boite.appeler(&outil, &ecrit, &contexte).await;
                (fait, accord.refuse.load(Ordering::Relaxed))
            });
            (id, lecture)
        })
        .collect()
}

impl Conduite {
    /// Les appels d'agent, dans l'ordre ; `ecrits` : les arguments que le modèle a écrits pour chacun. Coupés en route :
    /// chaque sous-agent lancé dit ce qu'il est devenu, pas seulement celui qui était attendu, et une lecture déjà
    /// finie garde son résultat. `laisses` : les appels de
    /// la réponse qui ne se font pas, dits au modèle après les résultats des autres.
    pub(super) async fn appels_d_agent(
        &mut self,
        appels: &[Value],
        ecrits: &[String],
        laisses: &[String],
    ) -> Result<(), Arret> {
        let mut partis = Partis {
            rendus: std::mem::take(&mut self.deja.rendus),
            ..Partis::default()
        };
        self.en_cours = Some(EnCours {
            appels: appels.to_vec(),
            ecrits: ecrits.to_vec(),
            laisses: laisses.to_vec(),
            repete: self.donnees().compteurs.repete,
            partis: partis.rendus.keys().cloned().collect(),
            ..EnCours::default()
        });
        let fait = self.faire_les_appels(appels, ecrits, &mut partis).await;
        self.en_cours = None;
        self.deja.reponse = None;
        if let Err(arret) = &fait {
            let fin = match arret {
                Arret::Arrete => Fin::Arrete,
                Arret::Probleme { .. } => Fin::Interrompu,
            };
            for appel in appels {
                let id = appel["id"].as_str().unwrap_or_default();
                let mut resultats = self.messages.iter().rev().take_while(|m| m["role"] == "tool");
                if resultats.any(|m| m["tool_call_id"] == id) {
                    continue;
                }
                if let Some(rendu) = partis.rendus.remove(id) {
                    self.resultat_texte(id, rendu);
                } else if let Some(rendu) = partis.sous_agents.get(id).and_then(|lance| lance.a_l_arret(&fin)) {
                    self.resultat_texte(id, rendu);
                } else if let Some(Ok((Ok(sortie), _))) = partis.lectures.get_mut(id).and_then(JoinSet::try_join_next) {
                    self.resultat_texte(id, sortie.rendu.en_texte());
                }
            }
            // Coupée pendant un autre appel : cette étape-là finit, puis celle des sous-agents finira avec le tour.
            if let Some(delegue) = partis.delegue.take() {
                let issue = match arret {
                    Arret::Arrete => Issue::Arrete,
                    Arret::Probleme { .. } => Issue::Echec,
                };
                self.vivant.etape_issue(issue, None);
                self.vivant.etape_finie(None);
                self.vivant.etape_reprise(Some(delegue));
            }
        }
        if !laisses.is_empty() {
            self.messages
                .push(json!({"role": "user", "internal": true, "content": crate::agent::pas_faits(laisses)}));
        }
        fait
    }

    async fn faire_les_appels(
        &mut self,
        appels: &[Value],
        ecrits: &[String],
        partis: &mut Partis,
    ) -> Result<(), Arret> {
        let Some(boite) = self.agent.clone() else {
            return Err(Probleme::new(Code::AgentOutilIndisponible).into());
        };
        let annulation = self.vivant.annulation.clone();
        let mut images: Vec<Value> = Vec::new();
        // Les demandes d'accord de cette réponse : celles de ses outils, et celles que ses sous-agents relaient.
        let (envoi, mut demandes) = mpsc::unbounded_channel::<DemandeALaConduite>();
        // Les sous-agents de cette réponse travaillent ensemble : tous lancés d'abord, chaque appel attend le sien.
        // Ceux qui restent quand la réponse s'arrête en route s'arrêtent avec elle.
        let fin_des_appels = axolithe_core::Annulation::new();
        let _garde = super::sous_agents::ArretALaFin(fin_des_appels.clone());
        let mut prelances = HashMap::new();
        let mut delegues: Vec<(String, String)> = Vec::new();
        // Le même appel une troisième fois de suite : pas fait, le modèle lit pourquoi. Compté avant de lancer quoi que
        // ce soit : un sous-agent répété ne part pas. Parti avant un arrêt d'Axolithe, un appel ne l'est pas non plus.
        let mut repete = self.donnees().compteurs.repete;
        let refaits: Vec<Option<String>> = appels
            .iter()
            .zip(ecrits)
            .map(|(appel, ecrit)| {
                let refait = repete.compter(nom_de_l_appel(appel), ecrit);
                let rendu = partis.rendus.get(appel["id"].as_str().unwrap_or_default());
                rendu.cloned().or(refait)
            })
            .collect();
        self.changer(|d| d.compteurs.repete = repete);
        if self.famille.is_none() {
            for ((appel, ecrit), refait) in appels.iter().zip(ecrits).zip(&refaits) {
                let id = appel["id"].as_str().unwrap_or_default().to_string();
                if refait.is_none()
                    && nom_de_l_appel(appel) == axolithe_outils::sous_agent::NOM
                    && let Ok(lus) = axolithe_outils::arguments::lire(ecrit)
                    && let Ok(demande) = axolithe_outils::sous_agent::lire(&Value::Object(lus))
                {
                    delegues.push((id.clone(), demande.description.clone()));
                    self.note_parti(&id);
                    let lance = Lance::default();
                    partis.sous_agents.insert(id.clone(), lance.clone());
                    let lanceur = std::sync::Arc::new(self.lanceur(&id, &envoi, &fin_des_appels, None, lance));
                    let tache = tokio::spawn(async move {
                        axolithe_outils::sous_agent::Lanceur::lancer(lanceur.as_ref(), &demande).await
                    });
                    prelances.insert(id, tache);
                }
            }
        }
        partis.delegue = etape_des_sous_agents(&delegues);
        // Les demandes d'accord des lectures parties d'avance, jusqu'au tour de leur appel.
        let mut reportees: HashMap<String, DemandeDAccord> = HashMap::new();
        for (rang, (appel, ecrit)) in appels.iter().zip(ecrits).enumerate() {
            let id = appel["id"].as_str().unwrap_or_default().to_string();
            let outil = nom_de_l_appel(appel);
            if let Some(message) = &refaits[rang] {
                self.resultat_texte(&id, message.clone());
                continue;
            }
            // Le plan n'est pas une étape : il se montre à part (son appel reste noté comme les autres).
            let nom = crate::agent::outil_vise(&boite, outil).unwrap_or_else(|| outil.to_string());
            let etape = crate::agent::genre_de_l_appel(&nom, ecrit);
            let delegue = delegues.iter().any(|(autre, _)| *autre == id);
            if delegue && partis.delegue.is_some() {
                self.vivant.etape_reprise(partis.delegue.take());
            }
            if let Some(genre) = etape {
                if self.vivant.etape_delegue() {
                    partis.delegue = self.vivant.etape_suspendue();
                }
                let vise = crate::agent::vise(&boite, outil, ecrit);
                self.vivant.etape_de_l_outil((&nom, genre), &vise, &id);
            }
            let effet = Effet::Agent {
                appel: id.clone(),
                outil: outil.to_string(),
            };
            self.ecrire(EtatTour::Effet, Some(&effet), true).await?;
            // Refusé après un arrêt d'Axolithe : l'outil n'est pas appelé, quoi que les réglages permettent depuis.
            let refusee = self
                .deja
                .reponse
                .take_if(|donnee| donnee.appel == id && donnee.choix == Choix::Refuser)
                .map(|donnee| boite.refusee(outil, ecrit, &donnee.refus));
            if refusee.is_none() && !partis.lectures.contains_key(&id) {
                let ensemble = lire_ensemble(
                    &boite,
                    &appels[rang..],
                    &ecrits[rang..],
                    &refaits[rang..],
                    &envoi,
                    &annulation,
                );
                partis.lectures.extend(ensemble);
            }
            let mut lecture = partis.lectures.remove(&id);
            let accord = ParLaConduite {
                envoi: envoi.clone(),
                lecture: None,
                refuse: AtomicBool::new(false),
            };
            // Un appel de la conversation principale peut lancer un sous-agent (une seule profondeur) : lancé plus haut
            // avec les autres de la réponse, il est attendu ici.
            let lanceur = self.famille.is_none().then(|| {
                let lance = partis.sous_agents.entry(id.clone()).or_default().clone();
                self.lanceur(&id, &envoi, &fin_des_appels, prelances.remove(&id), lance)
            });
            // Un sous-agent écrit à la conversation principale (`send_message`).
            let messager = self
                .famille
                .clone()
                .map(|famille| super::sous_agents::MessagerDuSousAgent {
                    services: self.services.clone(),
                    famille,
                    vivant: self.vivant.clone(),
                });
            let en_direct = EnDirect {
                vivant: self.vivant.clone(),
                fil: self.services.fil.clone(),
                appel: id.clone(),
                retenu: Default::default(),
            };
            let contexte = Contexte {
                accord: &accord,
                annulation: &annulation,
                lanceur: lanceur.as_ref().map(|l| l as &dyn axolithe_outils::sous_agent::Lanceur),
                messager: messager
                    .as_ref()
                    .map(|m| m as &dyn axolithe_outils::sous_agent::Messager),
                ecoute: Some(&en_direct),
                temoin: self.temoin(&id),
            };
            if let Some(demande) = reportees.remove(&id) {
                self.repondre_a_la_famille(&effet, DemandeALaConduite::Accord(demande))
                    .await?;
            }
            let (fait, refuse) = {
                let en_cours = async {
                    if let Some(sortie) = refusee {
                        return Ok((Ok(sortie), true));
                    }
                    match &mut lecture {
                        // Partie avec ses voisines : attendue ici, à son tour.
                        Some(lecture) => match lecture.join_next().await {
                            Some(Ok(fait)) => Ok(fait),
                            Some(Err(erreur)) => Err(Probleme::interne(erreur)),
                            None => Err(Probleme::new(Code::BoucleErreurInattendue)),
                        },
                        None => {
                            let fait = boite.appeler(outil, ecrit, &contexte).await;
                            Ok((fait, accord.refuse.load(Ordering::Relaxed)))
                        }
                    }
                };
                tokio::pin!(en_cours);
                loop {
                    tokio::select! {
                        fait = &mut en_cours => break fait?,
                        Some(demande) = demandes.recv() => match demande {
                            // Une lecture dont ce n'est pas le tour : ce que la règle décide l'est aussitôt ; ce qui
                            // vous est demandé l'est à son tour, une question à la fois. Sauf chercher dans vos
                            // conversations : un seul accord vaut pour toute la réponse, et l'appel dont c'est le tour attend
                            // peut-être celui-là même.
                            DemandeALaConduite::Accord(accord)
                                if !matches!(accord.demande.genre, Demandee::Conversations { .. })
                                    && accord.lecture.as_ref().is_some_and(|autre| *autre != id) =>
                            {
                                if let Some(accorde) = self.decidee_d_avance(&accord.demande).await {
                                    // Une page part vers son site : après un arrêt, elle n'est pas redemandée. Un fichier
                                    // se relit sans rien changer.
                                    if let (true, Demandee::Web | Demandee::Recherche, Some(autre)) =
                                        (accorde, accord.demande.genre, &accord.lecture)
                                    {
                                        self.note_parti(autre);
                                    }
                                    accord.retour.donner(accorde);
                                } else if let Some(autre) = accord.lecture.clone() {
                                    reportees.insert(autre, accord);
                                }
                            }
                            // La question attend votre réponse : l'outil en cours continue, et ce que sa commande écrit
                            // se voit toujours.
                            demande @ (DemandeALaConduite::Accord(_) | DemandeALaConduite::Continuer(..)) => {
                                let mut repond = std::pin::pin!(self.repondre_a_la_famille(&effet, demande));
                                tokio::select! {
                                    repondu = &mut repond => repondu?,
                                    fait = &mut en_cours => {
                                        repond.await?;
                                        break fait?;
                                    }
                                }
                            }
                        },
                    }
                }
            };
            en_direct.ranger("");
            let sortie = match fait {
                Ok(sortie) => sortie,
                // Arrêté par l'utilisateur : l'appel reste sans résultat, le tour s'arrête.
                Err(_) => return Err(Arret::Arrete),
            };
            if !refuse && !crate::agent::ne_fait_que_lire(&nom) {
                let conversation = self
                    .famille
                    .as_ref()
                    .map_or(&self.vivant.conversation, |famille| &famille.parent);
                crate::maquettes::suivre_et_dire(&self.services, conversation, Some(boite.workspace.clone())).await;
            }
            if let Some(genre) = etape {
                // Refusée : son étape s'est effacée devant l'attente de l'accord et n'a pas repris.
                if !self.vivant.etape_ouverte() {
                    self.vivant.etape_de_l_appel(genre, &sortie.detail, &id);
                }
                if let Rendu::Ecriture { lignes, .. } = &sortie.rendu {
                    self.vivant.etape_lignes(lignes.map(crate::agent::lignes));
                }
                if nom == axolithe_outils::apercu::NOM {
                    self.vivant
                        .etape_apercu(crate::agent::apercu(&sortie.detail, &sortie.rendu));
                }
                if nom == axolithe_outils::web::lire::NOM {
                    self.vivant
                        .etape_web(crate::agent::page_lue(&sortie.detail, &sortie.rendu, sortie.echoue));
                }
                if nom == axolithe_outils::web::chercher::NOM {
                    self.vivant.etape_recherche(crate::agent::recherche_faite(
                        &sortie.detail,
                        &sortie.rendu,
                        sortie.echoue,
                    ));
                }
                if let Rendu::Conversations { vue, .. } = &sortie.rendu {
                    self.vivant.etape_anciennes(Anciennes::lire(vue));
                }
                if let Some((issue, code)) = crate::agent::issue(&sortie.rendu, sortie.echoue, refuse) {
                    self.vivant.etape_issue(issue, code);
                }
                self.vivant.etape_finie(Some(crate::agent::resume(&sortie)));
            } else if delegues.last().is_some_and(|(derniere, _)| *derniere == id) {
                self.vivant.etape_finie(None);
            }
            // Un plan accepté devient celui du tour : la page le montre, la conversation le garde.
            if nom == plan::NOM
                && !sortie.echoue
                && let Some(taches) = plan::Plan::new().lire_l_appel(ecrit)
            {
                self.changer(|d| d.taches = crate::taches::du_plan(&taches));
            }
            match sortie.rendu {
                Rendu::Apercu {
                    texte,
                    image: Some(adresse),
                    montree,
                } => {
                    let legende = format!("Picture of {} (version {})", montree.nom, montree.gardee.version);
                    images.push(image_lue(&id, &legende, &adresse));
                    self.resultat_texte(&id, texte);
                }
                Rendu::Texte(texte)
                | Rendu::Commande { texte, .. }
                | Rendu::Ecriture { texte, .. }
                | Rendu::Conversations { texte, .. }
                | Rendu::Apercu { texte, image: None, .. } => self.resultat_texte(&id, texte),
                Rendu::Image { adresse, texte } => {
                    images.push(image_lue(&id, &texte, &adresse));
                    self.resultat_texte(&id, texte);
                }
            }
        }
        self.messages.extend(images);
        Ok(())
    }

    /// Ce que devient la demande d'accord d'un outil : la règle d'abord, puis l'utilisateur. Une erreur de lecture
    /// de la base vaut un refus.
    /// Un sous-agent `explore` ne fait que lire : une écriture, une commande qui ne fait pas que lire, est refusée sans
    /// rien demander ; une lecture suit la règle comme celle de la conversation principale.
    fn refuse_par_le_genre(&self, demande: &Demande) -> bool {
        self.famille
            .as_ref()
            .is_some_and(|f| f.genre == axolithe_outils::sous_agent::Genre::Explore)
            && !demande.lecture_seule
    }

    /// Ce qu'un outil de cette conduite, ou un de ses sous-agents, lui demande pendant l'appel `effet`.
    async fn repondre_a_la_famille(&mut self, effet: &Effet, demande: DemandeALaConduite) -> Result<(), Arret> {
        let (retour, accorde) = match demande {
            DemandeALaConduite::Continuer(pose, mut retour) => {
                let continuer = self.demander_de_continuer(pose, Some(effet), Some(&mut retour)).await?;
                (retour, continuer)
            }
            DemandeALaConduite::Accord(DemandeDAccord {
                demande,
                qui,
                mut pose,
                lecture: _,
                mut retour,
            }) => {
                // Un sous-agent que sa réponse attend : sa demande va à la conversation principale, qui la pose avec son nom
                // (`explore` refuse d'abord tout ce qui ne fait pas que lire). En fond, ou passé en fond avant la réponse, il la
                // pose lui-même.
                let mut accorde = None;
                if let Some((principale, demandeur)) = self.principale_qui_attend()
                    && !self.refuse_par_le_genre(&demande)
                {
                    accorde = self
                        .accord_de_la_principale(effet, &principale, &demande, demandeur, &pose)
                        .await?;
                }
                if accorde.is_none() {
                    pose.vue = pose.vue || self.vue_par_la_principale(&demande).await;
                    accorde = self.accord(effet, &demande, qui.as_ref(), pose, &mut retour).await?;
                }
                (retour, accorde)
            }
        };
        if let Some(accorde) = accorde {
            retour.donner(accorde);
        }
        Ok(())
    }

    /// La conversation principale, tant que l'une de ses réponses attend ce sous-agent, et le nom qu'elle lui donne.
    fn principale_qui_attend(&self) -> Option<(mpsc::UnboundedSender<DemandeALaConduite>, Demandeur)> {
        let famille = self.famille.as_ref().filter(|_| !self.vivant.en_fond())?;
        let demandeur = Demandeur {
            nom: famille.nom.clone(),
            appel: famille.appel.clone(),
        };
        Some((famille.accords.clone()?, demandeur))
    }

    /// Qui demande, que la zone dit devant la question : le sous-agent qui passe par ici, ou celui-ci, en fond.
    pub(super) fn nom_montre<'a>(&'a self, qui: Option<&'a Demandeur>) -> Option<&'a str> {
        let soi = self.famille.as_ref().map(|famille| famille.nom.as_str());
        qui.map(|qui| qui.nom.as_str()).or(soi)
    }

    /// L'appel `id` est parti avant son tour : après un arrêt d'Axolithe, il ne se refait pas.
    fn note_parti(&mut self, id: &str) {
        if let Some(en_cours) = &mut self.en_cours {
            en_cours.partis.push(id.to_string());
        }
    }

    /// Le lanceur d'un appel `task` de la conversation principale : ses accords passent par `envoi`, il s'arrête avec
    /// la réponse ou à la fin de ses appels ; `prelance` : déjà lancé avec les autres de la réponse.
    fn lanceur(
        &self,
        appel: &str,
        envoi: &mpsc::UnboundedSender<DemandeALaConduite>,
        fin: &axolithe_core::Annulation,
        prelance: Option<tokio::task::JoinHandle<Result<String, axolithe_outils::outil::Echec>>>,
        lance: super::sous_agents::Lance,
    ) -> super::sous_agents::LanceurDuTour {
        super::sous_agents::LanceurDuTour {
            services: self.services.clone(),
            vivants: self.vivants.clone(),
            suivis: self.suivis.clone(),
            conversation: self.vivant.conversation.clone(),
            tour: self.vivant.id.clone(),
            projet: self.projet.clone(),
            demande: self.donnees().demande,
            historique: self.historique,
            reponses: self.reponses_du_tour.clone(),
            annulation: self.vivant.annulation.clone(),
            fin: fin.clone(),
            accords: envoi.clone(),
            appel: appel.to_string(),
            prelance: std::sync::Mutex::new(prelance),
            lance,
        }
    }

    /// La demande d'un sous-agent, décidée par la conversation principale. Le temps qu'elle vous est posée, son étape
    /// attend votre accord ; décidée par la règle, rien n'en paraît. Rien : il est passé en fond avant qu'elle ne réponde.
    async fn accord_de_la_principale(
        &mut self,
        effet: &Effet,
        principale: &mpsc::UnboundedSender<DemandeALaConduite>,
        demande: &Demande,
        demandeur: Demandeur,
        pose: &Pose,
    ) -> Result<Option<bool>, Arret> {
        let (retour, recu) = Retour::neuf(Some(self.vivant.clone()));
        // Une page que le sous-agent a vue (rendue par ses outils) l'est pour lui.
        let (confiee, est_posee) = pose.confiee(pose.vue || self.adresse_vue(demande));
        let _ = principale.send(DemandeALaConduite::Accord(DemandeDAccord {
            demande: Box::new(demande.clone()),
            qui: Some(demandeur),
            pose: confiee,
            lecture: None,
            retour,
        }));
        let Some(attend) = self.vivant.question_posee(est_posee).await else {
            return Ok(None);
        };
        if attend {
            self.vivant.etape_attend_l_accord(&demande.detail, Some(effet.appel()));
            self.ecrire(EtatTour::Effet, Some(effet), false).await?;
        }
        let accorde = self.vivant.question_decidee(recu).await;
        if attend {
            self.vivant.etape_finie(None);
            if accorde == Some(true) {
                self.etape_de_l_outil(demande, effet.appel());
            }
            self.ecrire(EtatTour::Effet, Some(effet), false).await?;
        }
        Ok(accorde)
    }

    /// L'étape d'un outil qui a demandé un accord : il fait maintenant ce qu'il a demandé.
    fn etape_de_l_outil(&self, demande: &Demande, appel: &str) {
        let ouvre = demande.genre == Demandee::Conversations { ouvre: true };
        let genre = if ouvre {
            Some(Genre::Lit)
        } else {
            crate::agent::genre(&demande.outil)
        };
        let Some(genre) = genre else {
            return;
        };
        self.vivant.etape_de_l_appel(genre, &demande.detail, appel);
        if demande.outil == axolithe_outils::web::lire::NOM {
            self.vivant.etape_web(crate::agent::page_en_cours(&demande.detail));
        }
        if demande.outil == axolithe_outils::web::chercher::NOM {
            self.vivant
                .etape_recherche(crate::agent::recherche_en_cours(&demande.detail));
        }
    }

    /// L'adresse de la page que `demande` veut lire, ou le serveur du réseau, est-elle déjà dans cette conversation ?
    fn adresse_vue(&self, demande: &Demande) -> bool {
        adresse_dite(&self.messages, demande)
    }

    /// Rien : elle n'est pas décidée, plus personne ne l'attendant ici (`Retour::parti`), ou la réponse arrêtée.
    async fn accord(
        &mut self,
        effet: &Effet,
        demande: &Demande,
        qui: Option<&Demandeur>,
        pose: Pose,
        demandeur: &mut Retour,
    ) -> Result<Option<bool>, Arret> {
        if demandeur.est_parti() {
            return Ok(None);
        }
        if self.refuse_par_le_genre(demande) {
            return Ok(Some(false));
        }
        let decision = self.regle(demande, pose.vue).await;
        // La réponse donnée à cet appel après un arrêt d'Axolithe ne vaut que pour ce qui était montré : autre chose est
        // redemandé, même ce que les réglages permettent.
        let donnee = self
            .deja
            .reponse
            .take_if(|donnee| qui.is_none() && donnee.appel == effet.appel());
        let reprise = donnee.is_some();
        let la_meme = donnee.filter(|donnee| donnee.vaut_pour(self.exacte(demande).as_deref()));
        let decision = match decision {
            Some(Decision::Accorde) if reprise && la_meme.is_none() => Some(accords::decider_vu(
                Niveau::ToujoursDemander,
                &self.situee(demande),
                &[],
                false,
            )),
            decision => decision,
        };
        let question = match decision {
            None => return Ok(Some(false)),
            Some(Decision::Accorde) => return Ok(Some(true)),
            Some(Decision::Demander(question)) => question,
        };
        if let Some(donnee) = la_meme.filter(|donnee| donnee.repond_a(&question, &demande.outil)) {
            let (accorde, retenu) = accords::repondre(&question, donnee.choix);
            if let Some(retenu) = retenu {
                self.retenir(retenu).await;
            }
            return Ok(Some(accorde));
        }
        self.demander_l_accord(effet, demande, question, qui, pose, demandeur)
            .await
    }

    /// Ce que la règle dit d'une lecture dont ce n'est pas encore le tour ; rien : elle vous sera demandée, à son tour.
    /// Un sous-agent suit la même règle que la conversation principale (même projet, même modèle).
    async fn decidee_d_avance(&self, demande: &Demande) -> Option<bool> {
        if self.refuse_par_le_genre(demande) {
            return Some(false);
        }
        match self.regle(demande, false).await {
            None => Some(false),
            Some(Decision::Accorde) => Some(true),
            Some(Decision::Demander(_)) => None,
        }
    }

    /// La demande telle que le Workspace choisi pendant le tour la situe : les outils gardent celui d'avant jusqu'au
    /// message suivant. Le web n'est nulle part.
    pub(super) fn situee(&self, demande: &Demande) -> Demande {
        use axolithe_outils::Genre as Quoi;
        let mut situee = demande.clone();
        if let Some(revu) = &self.revu {
            situee.lieu = match demande.genre {
                Quoi::Lecture | Quoi::Commande | Quoi::Envoi { .. } => revu.lieu(&demande.chemin),
                Quoi::Ecriture => revu.lieu_d_ecriture(&demande.chemin),
                Quoi::Web | Quoi::Recherche | Quoi::Conversations { .. } => demande.lieu,
            };
            if let Some(liste) = &mut situee.deplacements {
                for (chemin, lieu) in &mut liste.endroits {
                    *lieu = revu.lieu_d_ecriture(chemin);
                }
                liste
                    .endroits
                    .sort_by_key(|(_, lieu)| std::cmp::Reverse(lieu.exigence()));
                if let Some((chemin, lieu)) = liste.endroits.first() {
                    situee.chemin.clone_from(chemin);
                    situee.lieu = *lieu;
                }
            }
        }
        situee
    }

    /// Le Workspace que le projet a maintenant juge les demandes du tour, tel qu'un nouveau tour le recevrait. Illisible,
    /// ou son dossier disparu : celui d'avant reste.
    async fn revoir_le_workspace(&mut self) {
        match self
            .services
            .modeles
            .agent(&self.projet, &self.vivant.conversation)
            .await
        {
            Ok(Some(boite)) => self.revu = Some(boite.workspace.clone()),
            Ok(None) => {}
            Err(probleme) => tracing::warn!("Workspace non relu : {probleme}"),
        }
    }

    /// La règle : le niveau du fournisseur qui répond, puis ce qui est retenu pour le projet. Rien : un réglage qui ne se
    /// lit pas, un refus.
    async fn regle(&self, demande: &Demande, vue: bool) -> Option<Decision> {
        let demande = &self.situee(demande);
        // Le fournisseur du modèle qui répond (celui d'un sous-agent est le même : sa demande est décidée ici).
        let fournisseur = match self.services.modeles.actuel().await {
            Ok((_, vue)) => vue.fournisseur,
            Err(probleme) => {
                tracing::warn!("Accord refusé, modèle illisible : {probleme}");
                return None;
            }
        };
        if accords::reste_ici(&fournisseur, demande) {
            return Some(Decision::Accorde);
        }
        let projet = self.projet.clone();
        let lu = self
            .services
            .base
            .faire(move |connexion| {
                Ok((
                    reglages::lire_dans(connexion, Cle::Agent)?,
                    axolithe_store::accords::liste(connexion, &projet)?,
                ))
            })
            .await;
        let (reglage, retenus) = match lu {
            Ok(lu) => lu,
            Err(probleme) => {
                tracing::warn!("Accord refusé, réglage illisible : {probleme}");
                return None;
            }
        };
        let vue = vue || self.adresse_vue(demande);
        let niveau = Niveau::lu(reglage.as_ref(), &fournisseur);
        Some(accords::decider_vu(niveau, demande, &retenus, vue))
    }

    /// La demande posée à l'utilisateur, le tour en attente jusqu'à sa réponse. Arrêté : refusé (l'appel est ensuite
    /// dit arrêté). Le sous-agent qui demandait arrêté : la demande s'efface. « Revoir » : jugée de nouveau, elle est
    /// accordée sans rien demander, ou reposée avec sa raison du moment.
    async fn demander_l_accord(
        &mut self,
        effet: &Effet,
        demande: &Demande,
        mut question: Question,
        qui: Option<&Demandeur>,
        pose: Pose,
        demandeur: &mut Retour,
    ) -> Result<Option<bool>, Arret> {
        let Pose { mut id, vue, mut posee } = pose;
        // La demande d'un sous-agent n'interrompt pas ce que la conversation principale fait elle-même : son étape
        // revient ensuite. Celle de son propre outil s'efface : il n'a encore rien fait.
        let suspendue = self.vivant.etape_suspendue().filter(|_| qui.is_some());
        let appel = qui.map_or(effet.appel(), |demandeur| demandeur.appel.as_str());
        self.vivant.etape_attend_l_accord(&question.detail, Some(appel));
        let choisi = loop {
            let reprise = self.a_reprendre(effet.appel(), qui.is_none().then_some(demande));
            let mut montree = question.json(&id, &demande.outil);
            if let (Some(nom), Some(objet)) = (self.nom_montre(qui), montree.as_object_mut()) {
                objet.insert("qui".into(), json!(nom));
            }
            self.changer(|d| {
                d.attente = Some(Attente::Accord {
                    appel: effet.appel().to_string(),
                    demande: montree,
                    reprise,
                });
            });
            self.ecrire(EtatTour::Attente, Some(effet), false).await?;
            if let Some(posee) = posee.take() {
                let _ = posee.send(());
            }
            match self.reponse_a(&id, Some(&mut *demandeur)).await {
                Some(Choix::Revoir) => {
                    self.revoir_le_workspace().await;
                    id = uuid::Uuid::new_v4().to_string();
                    match self.regle(demande, vue).await {
                        Some(Decision::Accorde) => break Some((true, None)),
                        Some(Decision::Demander(autre)) => question = autre,
                        None => break Some((false, None)),
                    }
                }
                Some(choix) => break Some(accords::repondre(&question, choix)),
                None => break None,
            }
        };
        self.vivant.etape_finie(None);
        self.vivant.etape_reprise(suspendue);
        self.changer(|d| d.attente = None);
        let Some((accorde, retenu)) = choisi else {
            if !self.vivant.annulation.est_annulee() {
                self.ecrire(EtatTour::Effet, Some(effet), false).await?;
            }
            return Ok(None);
        };
        if let Some(retenu) = retenu {
            self.retenir(retenu).await;
        }
        // Refusé, l'outil ne fait rien : son étape ne reprend pas. Celle de l'outil d'un sous-agent est dans son tour.
        if accorde && qui.is_none() {
            self.etape_de_l_outil(demande, effet.appel());
        }
        self.ecrire(EtatTour::Effet, Some(effet), false).await?;
        Ok(Some(accorde))
    }

    /// La fin du tour pour les dossiers de travail du projet par défaut : une fiche à ceux que le modèle a laissés sans
    /// la leur. Un sous-agent laisse ce soin à la conversation principale.
    pub(super) fn ranger_les_dossiers(&self) {
        if self.famille.is_none()
            && let Some(boite) = &self.agent
            && let Err(erreur) = boite.finir_le_tour(&crate::agent::demande(&self.messages), self.temoin("").as_deref())
        {
            tracing::warn!("Dossier de travail laissé sans fiche : {erreur}");
        }
    }

    /// Qui garde de quoi défaire ce que l'appel `appel` change ; pour un sous-agent, avec la réponse principale qui l'a lancé.
    fn temoin(&self, appel: &str) -> Option<Arc<dyn Temoin>> {
        let (conversation, auteur) = match &self.famille {
            None => (
                &self.vivant.conversation,
                Auteur {
                    reponse: self.vivant.id.clone(),
                    appel: appel.to_string(),
                    sous_agent: None,
                },
            ),
            Some(famille) => (
                &famille.parent,
                Auteur {
                    reponse: famille.tour_parent.clone(),
                    appel: famille.appel.clone(),
                    sous_agent: Some(famille.nom.clone()),
                },
            ),
        };
        TemoinDuTour::de(&self.services.historique_dossier, conversation, auteur)
    }

    /// Les outils d'agent du tour, lus une fois : rien quand la capacité est éteinte, ou son réglage illisible.
    pub(super) async fn lire_l_agent(&mut self) {
        if self.agent.is_some() {
            return;
        }
        match self
            .services
            .modeles
            .agent(&self.projet, &self.vivant.conversation)
            .await
        {
            // La conversation principale lance des sous-agents ; un sous-agent n'a que les outils de son genre.
            Ok(boite) => {
                let boite = boite.map(|boite| match &self.famille {
                    Some(famille) => super::sous_agents::boite_du_genre(boite, famille.genre),
                    None => axolithe_outils::avec_les_sous_agents(boite),
                });
                self.agent = self.avec_les_anciennes(boite).await.map(std::sync::Arc::new)
            }
            Err(probleme) => tracing::warn!("Outils d'agent non donnés : {probleme}"),
        }
    }
}
