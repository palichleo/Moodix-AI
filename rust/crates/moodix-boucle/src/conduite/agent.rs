//! Les appels d'agent d'une réponse, faits dans l'ordre (`moodix-outils`). Chacun est noté comme l'effet en cours,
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
use moodix_core::{Code, Probleme};
use moodix_outils::changements::Temoin;
use moodix_outils::sous_agent::Fin;
use moodix_outils::{Accord, Boite, Contexte, Demande, Ecoute, Genre as Demandee, Rendu, Sortie, plan};
use moodix_store::etapes::{Genre, Issue};
use moodix_store::reglages::{self, Cle};

/// Les lectures d'une réponse qui se font ensemble, au plus.
const LECTURES_ENSEMBLE: usize = 8;

/// Une lecture partie avec ses voisines : ce qu'elle rend, et si son accord a été refusé. Laissée là, elle s'arrête.
type Lecture = JoinSet<(Result<Sortie, Probleme>, bool)>;

/// Ce qui est parti avant le tour de son appel, par identifiant d'appel.
#[derive(Default)]
struct Partis {
    sous_agents: HashMap<String, Lance>,
    lectures: HashMap<String, Lecture>,
    /// Ce que rendent les appels partis avant un arrêt de Moodix (`reprise`) : ils ne se refont pas.
    rendus: HashMap<String, String>,
    /// L'étape des sous-agents, de côté tant qu'un autre appel de la réponse se fait.
    delegue: Option<Ouverte>,
}

/// Le sous-agent qui demande un accord : son nom, et l'appel `task` qui l'a lancé.
pub(super) struct Demandeur {
    nom: String,
    appel: String,
}

/// Ce qu'une commande écrit, dit à la page pendant qu'elle tourne.
struct EnDirect {
    vivant: Arc<Vivant>,
    fil: Arc<moodix_core::evenements::Fil>,
    appel: String,
}

impl Ecoute for EnDirect {
    fn sortie(&self, texte: &str) {
        self.vivant.etape_sortie(&self.appel, texte);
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
        plusieurs => moodix_core::textes::texte(Code::BoucleSousAgents, &[("nombre", plusieurs.len().to_string())]),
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
    /// L'adresse de la page est déjà dans la conversation du sous-agent (`vues::vue`).
    vue: bool,
    /// L'appel de la lecture qui la fait, partie avec ses voisines : posée à son tour seulement.
    lecture: Option<String>,
    /// Où dire qu'elle est posée à l'utilisateur : une demande que la règle décide ne l'est jamais.
    posee: Option<oneshot::Sender<()>>,
    retour: oneshot::Sender<bool>,
}

/// Ce qu'une conduite fait pour ses outils et ses sous-agents pendant qu'ils travaillent.
pub(super) enum DemandeALaConduite {
    Accord(DemandeDAccord),
    /// Un sous-agent passe le bloc de réponses : la question « Continuer ? » de toute la famille.
    Continuer(oneshot::Sender<bool>),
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
            let (retour, recu) = oneshot::channel();
            let envoyee = self.envoi.send(DemandeALaConduite::Accord(DemandeDAccord {
                demande: Box::new(demande.clone()),
                qui: None,
                vue: false,
                lecture: self.lecture.clone(),
                posee: None,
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
    annulation: &moodix_core::Annulation,
) -> HashMap<String, Lecture> {
    let nom_vise = |appel: &Value| crate::agent::outil_vise(boite, nom_de_l_appel(appel));
    let ensemble: Vec<(&Value, &String)> = appels
        .iter()
        .zip(ecrits)
        .zip(refaits)
        .take_while(|((appel, _), _)| nom_vise(appel).is_some_and(|nom| crate::agent::ne_fait_que_lire(&nom)))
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
        let fin_des_appels = moodix_core::Annulation::new();
        let _garde = super::sous_agents::ArretALaFin(fin_des_appels.clone());
        let mut prelances = HashMap::new();
        let mut delegues: Vec<(String, String)> = Vec::new();
        // Le même appel une troisième fois de suite : pas fait, le modèle lit pourquoi. Compté avant de lancer quoi que
        // ce soit : un sous-agent répété ne part pas. Parti avant un arrêt de Moodix, un appel ne l'est pas non plus.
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
                    && nom_de_l_appel(appel) == moodix_outils::sous_agent::NOM
                    && let Ok(lus) = moodix_outils::arguments::lire(ecrit)
                    && let Ok(demande) = moodix_outils::sous_agent::lire(&Value::Object(lus))
                {
                    delegues.push((id.clone(), demande.description.clone()));
                    self.note_parti(&id);
                    let lance = Lance::default();
                    partis.sous_agents.insert(id.clone(), lance.clone());
                    let lanceur = std::sync::Arc::new(self.lanceur(&id, &envoi, &fin_des_appels, None, lance));
                    let tache = tokio::spawn(async move {
                        moodix_outils::sous_agent::Lanceur::lancer(lanceur.as_ref(), &demande).await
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
            let etape = crate::agent::genre(&nom);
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
            // Refusé après un arrêt de Moodix : l'outil n'est pas appelé, quoi que les réglages permettent depuis.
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
                    conversation: self.vivant.conversation.clone(),
                });
            let en_direct = EnDirect {
                vivant: self.vivant.clone(),
                fil: self.services.fil.clone(),
                appel: id.clone(),
            };
            let contexte = Contexte {
                accord: &accord,
                annulation: &annulation,
                lanceur: lanceur.as_ref().map(|l| l as &dyn moodix_outils::sous_agent::Lanceur),
                messager: messager.as_ref().map(|m| m as &dyn moodix_outils::sous_agent::Messager),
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
                            // vous est demandé l'est à son tour, une question à la fois.
                            DemandeALaConduite::Accord(accord)
                                if accord.lecture.as_ref().is_some_and(|autre| *autre != id) =>
                            {
                                if let Some(accorde) = self.decidee_d_avance(&accord.demande).await {
                                    // Une page part vers son site : après un arrêt, elle n'est pas redemandée. Un fichier
                                    // se relit sans rien changer.
                                    if let (true, Demandee::Web | Demandee::Recherche, Some(autre)) =
                                        (accorde, accord.demande.genre, &accord.lecture)
                                    {
                                        self.note_parti(autre);
                                    }
                                    let _ = accord.retour.send(accorde);
                                } else if let Some(autre) = accord.lecture.clone() {
                                    reportees.insert(autre, accord);
                                }
                            }
                            demande @ (DemandeALaConduite::Accord(_) | DemandeALaConduite::Continuer(_)) => {
                                self.repondre_a_la_famille(&effet, demande).await?;
                            }
                        },
                    }
                }
            };
            let sortie = match fait {
                Ok(sortie) => sortie,
                // Arrêté par l'utilisateur : l'appel reste sans résultat, le tour s'arrête.
                Err(_) => return Err(Arret::Arrete),
            };
            if let Some(genre) = etape {
                // Refusée : son étape s'est effacée devant l'attente de l'accord et n'a pas repris.
                if !self.vivant.etape_ouverte() {
                    self.vivant.etape_de_l_appel(genre, &sortie.detail, &id);
                }
                if let Rendu::Ecriture { lignes, .. } = &sortie.rendu {
                    self.vivant.etape_lignes(lignes.map(crate::agent::lignes));
                }
                if nom == moodix_outils::apercu::NOM {
                    self.vivant
                        .etape_apercu(crate::agent::apercu(&sortie.detail, &sortie.rendu));
                }
                if nom == moodix_outils::web::lire::NOM {
                    self.vivant
                        .etape_web(crate::agent::page_lue(&sortie.detail, &sortie.rendu, sortie.echoue));
                }
                if nom == moodix_outils::web::chercher::NOM {
                    self.vivant.etape_recherche(crate::agent::recherche_faite(
                        &sortie.detail,
                        &sortie.rendu,
                        sortie.echoue,
                    ));
                }
                if let Some((issue, code)) = crate::agent::issue(&sortie.rendu, sortie.echoue, refuse) {
                    self.vivant.etape_issue(issue, code);
                }
                self.vivant.etape_finie(Some(&sortie.detail));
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
            .is_some_and(|f| f.genre == moodix_outils::sous_agent::Genre::Explore)
            && !demande.lecture_seule
    }

    /// Ce qu'un outil de cette conduite, ou un de ses sous-agents, lui demande pendant l'appel `effet`.
    async fn repondre_a_la_famille(&mut self, effet: &Effet, demande: DemandeALaConduite) -> Result<(), Arret> {
        let (retour, accorde) = match demande {
            DemandeALaConduite::Continuer(mut retour) => {
                let continuer = self.demander_de_continuer(Some(effet), Some(&mut retour)).await?;
                (retour, continuer)
            }
            DemandeALaConduite::Accord(DemandeDAccord {
                demande,
                qui,
                vue,
                lecture: _,
                posee,
                mut retour,
            }) => {
                let principale = self.famille.as_ref().and_then(|famille| {
                    let demandeur = Demandeur {
                        nom: famille.nom.clone(),
                        appel: famille.appel.clone(),
                    };
                    Some((famille.accords.clone()?, demandeur))
                });
                let accorde = match principale {
                    // Un sous-agent : sa demande va à la conversation principale, qui la pose avec son nom (`explore`
                    // refuse d'abord tout ce qui ne fait pas que lire).
                    Some((principale, demandeur)) => {
                        !self.refuse_par_le_genre(&demande)
                            && self
                                .accord_de_la_principale(effet, &principale, &demande, demandeur, vue)
                                .await?
                    }
                    None => {
                        self.accord(effet, &demande, qui.as_ref(), vue, posee, &mut retour)
                            .await?
                    }
                };
                (retour, accorde)
            }
        };
        let _ = retour.send(accorde);
        Ok(())
    }

    /// L'appel `id` est parti avant son tour : après un arrêt de Moodix, il ne se refait pas.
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
        fin: &moodix_core::Annulation,
        prelance: Option<tokio::task::JoinHandle<Result<String, moodix_outils::outil::Echec>>>,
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
    /// attend votre accord ; décidée par la règle, rien n'en paraît.
    async fn accord_de_la_principale(
        &mut self,
        effet: &Effet,
        principale: &mpsc::UnboundedSender<DemandeALaConduite>,
        demande: &Demande,
        demandeur: Demandeur,
        vue: bool,
    ) -> Result<bool, Arret> {
        let (retour, mut recu) = oneshot::channel();
        let (posee, est_posee) = oneshot::channel();
        let envoyee = principale.send(DemandeALaConduite::Accord(DemandeDAccord {
            demande: Box::new(demande.clone()),
            qui: Some(demandeur),
            // Une page que le sous-agent a vue (rendue par ses outils) l'est pour lui.
            vue: vue || self.adresse_vue(demande),
            lecture: None,
            posee: Some(posee),
            retour,
        }));
        if envoyee.is_err() {
            return Ok(false);
        }
        let annulation = self.vivant.annulation.clone();
        // Posée, ou décidée sans l'être : la réponse arrive alors avec la fin de `posee`.
        let attend = tokio::select! {
            posee = est_posee => posee.is_ok(),
            () = annulation.annulee() => return Ok(false),
        };
        if attend {
            self.vivant.etape_attend_l_accord(&demande.detail, Some(effet.appel()));
            self.ecrire(EtatTour::Effet, Some(effet), false).await?;
        }
        let accorde = tokio::select! {
            accorde = &mut recu => accorde.unwrap_or(false),
            () = annulation.annulee() => return Ok(false),
        };
        if attend {
            self.vivant.etape_finie(None);
            if accorde {
                self.etape_de_l_outil(demande, effet.appel());
            }
            self.ecrire(EtatTour::Effet, Some(effet), false).await?;
        }
        Ok(accorde)
    }

    /// L'étape d'un outil qui a demandé un accord : il fait maintenant ce qu'il a demandé.
    fn etape_de_l_outil(&self, demande: &Demande, appel: &str) {
        let Some(genre) = crate::agent::genre(&demande.outil) else {
            return;
        };
        self.vivant.etape_de_l_appel(genre, &demande.detail, appel);
        if demande.outil == moodix_outils::web::lire::NOM {
            self.vivant.etape_web(crate::agent::page_en_cours(&demande.detail));
        }
        if demande.outil == moodix_outils::web::chercher::NOM {
            self.vivant
                .etape_recherche(crate::agent::recherche_en_cours(&demande.detail));
        }
    }

    /// L'adresse de la page que `demande` veut lire, ou le serveur du réseau, est-elle déjà dans cette conversation ?
    fn adresse_vue(&self, demande: &Demande) -> bool {
        use moodix_outils::Genre as Quoi;
        match demande.genre {
            Quoi::Web => crate::vues::vue(&self.messages, &demande.detail),
            Quoi::Lecture => crate::vues::serveur_nomme(&self.messages, &demande.chemin),
            Quoi::Ecriture | Quoi::Commande | Quoi::Recherche | Quoi::Envoi { .. } => false,
        }
    }

    /// `vue` : l'adresse de la page est déjà dans la conversation du sous-agent qui demande ; `posee` : à qui dire que
    /// la demande vous est posée ; `demandeur` : fermé, il n'attend plus la réponse (un sous-agent arrêté).
    async fn accord(
        &mut self,
        effet: &Effet,
        demande: &Demande,
        qui: Option<&Demandeur>,
        vue: bool,
        posee: Option<oneshot::Sender<()>>,
        demandeur: &mut oneshot::Sender<bool>,
    ) -> Result<bool, Arret> {
        if demandeur.is_closed() || self.refuse_par_le_genre(demande) {
            return Ok(false);
        }
        let decision = self.regle(demande, vue).await;
        // La réponse donnée à cet appel après un arrêt de Moodix ne vaut que pour ce qui était montré : autre chose est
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
            None => return Ok(false),
            Some(Decision::Accorde) => return Ok(true),
            Some(Decision::Demander(question)) => question,
        };
        if let Some(donnee) = la_meme.filter(|donnee| donnee.repond_a(&question, &demande.outil)) {
            let (accorde, retenu) = accords::repondre(&question, donnee.choix);
            if let Some(retenu) = retenu {
                self.retenir(retenu).await;
            }
            return Ok(accorde);
        }
        self.demander_l_accord(effet, demande, question, vue, qui, posee, demandeur)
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
        use moodix_outils::Genre as Quoi;
        let mut situee = demande.clone();
        if let Some(revu) = &self.revu {
            situee.lieu = match demande.genre {
                Quoi::Lecture | Quoi::Commande | Quoi::Envoi { .. } => revu.lieu(&demande.chemin),
                Quoi::Ecriture => revu.lieu_d_ecriture(&demande.chemin),
                Quoi::Web | Quoi::Recherche => demande.lieu,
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
        let projet = self.projet.clone();
        let lu = self
            .services
            .base
            .faire(move |connexion| {
                Ok((
                    reglages::lire_dans(connexion, Cle::Agent)?,
                    moodix_store::accords::liste(connexion, &projet)?,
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
    #[expect(clippy::too_many_arguments, reason = "la demande, sa question, et qui les attend")]
    async fn demander_l_accord(
        &mut self,
        effet: &Effet,
        demande: &Demande,
        mut question: Question,
        vue: bool,
        qui: Option<&Demandeur>,
        mut posee: Option<oneshot::Sender<()>>,
        demandeur: &mut oneshot::Sender<bool>,
    ) -> Result<bool, Arret> {
        // La demande d'un sous-agent n'interrompt pas ce que la conversation principale fait elle-même : son étape
        // revient ensuite. Celle de son propre outil s'efface : il n'a encore rien fait.
        let suspendue = self.vivant.etape_suspendue().filter(|_| qui.is_some());
        let appel = qui.map_or(effet.appel(), |demandeur| demandeur.appel.as_str());
        self.vivant.etape_attend_l_accord(&question.detail, Some(appel));
        let choisi = loop {
            let id = uuid::Uuid::new_v4().to_string();
            let reprise = self.a_reprendre(effet.appel(), qui.is_none().then_some(demande));
            self.changer(|d| {
                d.attente = Some(Attente::Accord {
                    appel: effet.appel().to_string(),
                    demande: {
                        // Demandé par un sous-agent : son nom, que la zone dit devant la question.
                        let mut json = question.json(&id, &demande.outil);
                        if let (Some(qui), Some(objet)) = (qui, json.as_object_mut()) {
                            objet.insert("qui".into(), json!(qui.nom));
                        }
                        json
                    },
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
            return Ok(false);
        };
        if let Some(retenu) = retenu {
            self.retenir(retenu).await;
        }
        // Refusé, l'outil ne fait rien : son étape ne reprend pas. Celle de l'outil d'un sous-agent est dans son tour.
        if accorde && qui.is_none() {
            self.etape_de_l_outil(demande, effet.appel());
        }
        self.ecrire(EtatTour::Effet, Some(effet), false).await?;
        Ok(accorde)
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
                self.agent = boite
                    .map(|boite| match &self.famille {
                        Some(famille) => super::sous_agents::boite_du_genre(boite, famille.genre),
                        None => moodix_outils::avec_les_sous_agents(boite),
                    })
                    .map(std::sync::Arc::new)
            }
            Err(probleme) => tracing::warn!("Outils d'agent non donnés : {probleme}"),
        }
    }
}
