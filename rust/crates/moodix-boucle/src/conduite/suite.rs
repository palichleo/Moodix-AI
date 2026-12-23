//! La suite d'une création (23/12) : « une image, puis sa vidéo », et un message écrit entre les deux. La réponse à ce
//! message passe d'abord ; l'image finie, le passage qui aurait enchaîné se fait quand même, dans un tour à lui, qui voit
//! toute la conversation. Le modèle y juge ce que l'utilisateur a dit depuis : renoncé, rien ne part ; un détail changé,
//! il est suivi ; un autre sujet, la suite part comme demandée.
//!
//! Ce tour n'a pas de message de l'utilisateur, et ne se montre qu'à son premier appel d'outil : sans appel, ni la
//! conversation ni la page n'en gardent rien (`Donnees.cachee`). La suite due est notée sur le tour qui n'a pas pu
//! enchaîner (`suite_due`), et prise une fois, par la première ligne du tour qui la fait (`suites`).
//!
//! Rien ne suit une création ratée, refusée ou arrêtée, ni une réponse arrêtée par l'utilisateur. Un message écrit pendant
//! le passage caché passe devant, sans l'attendre ; la suite reste due.

mod note;

use std::sync::Arc;
use std::time::Duration;

use serde_json::{Value, json};
use tokio::sync::Mutex as MutexAsync;

use super::arrivees::DeLaBoite;
use super::{Arret, Boucle, Conduite, Nouveau, Services, Suivis, Vivant};
use crate::tour::{Donnees, EtatTour, Fin};
use moodix_agent::creation::est_en_file;
use moodix_agent::serie;
use moodix_agent::valeur::ecrit_par_l_utilisateur;
use moodix_core::{Code, Probleme};
use moodix_store::suite::est_la_note;
use moodix_store::{Base, arrivees, conversations, tours};
use rusqlite::Connection;

const PAS: Duration = Duration::from_millis(250);
/// Les fois où une suite se prépare ou se juge, la conversation changeant chaque fois sous elle ; au-delà, elle reste due.
const ESSAIS_MAX: u32 = 5;
/// Le temps qu'un passage écarté a pour lâcher le modèle.
const ECARTER_MAX: u32 = 40;

/// Ce qu'un tour de suite reprend.
#[derive(Debug, Clone)]
pub(super) struct Depart {
    /// Les créations finies, par leur appel.
    pub appels: Vec<String>,
    /// Les créations déjà faites par le tour qui n'a pas pu enchaîner : la même limite court toujours.
    pub iterations: i64,
    /// L'historique éteint : le résultat venu de la file, qui n'est écrit nulle part.
    pub venu: Option<(String, String)>,
    /// Les essais d'avant celui-ci (`ESSAIS_MAX`).
    pub essais: u32,
}

/// Une suite due, et le tour qui l'a notée.
struct Due {
    appel: String,
    ligne: tours::Ligne,
    donnees: Donnees,
}

fn dues(connexion: &Connection, conversation: &str) -> Result<Vec<Due>, Probleme> {
    let mut dues: Vec<Due> = Vec::new();
    for ligne in tours::suites_de(connexion, conversation)? {
        // Arrêté par l'utilisateur : ce qui devait suivre aussi.
        if ligne.etat == EtatTour::Interrompu.nom() {
            dues.clear();
            continue;
        }
        let donnees: Donnees = serde_json::from_value(ligne.json.clone()).map_err(Probleme::interne)?;
        // Un passage caché ne la prend qu'en finissant : celui qui a cédé sa place peut s'arrêter après la réponse.
        if donnees.cachee && ligne.etat != EtatTour::Fini.nom() {
            continue;
        }
        dues.retain(|due| !donnees.suites.contains(&due.appel));
        if let Some(appel) = donnees.suite_due.clone() {
            dues.push(Due { appel, ligne, donnees });
        }
    }
    Ok(dues)
}

/// Où en est une création, d'après ce que la conversation garde d'elle.
#[derive(Debug, PartialEq)]
enum Issue {
    Attend,
    Faite,
    Ratee,
}

fn issue(contenu: &str) -> Issue {
    if est_en_file(contenu) || serie::est_en_cours(contenu) {
        return Issue::Attend;
    }
    let statut = moodix_agent::json::lire(contenu).and_then(|resultat| Some(resultat["status"].as_str()?.to_string()));
    if statut.is_some_and(|statut| serie::fait(&statut)) {
        Issue::Faite
    } else {
        Issue::Ratee
    }
}

fn resultat<'a>(messages: &'a mut [Value], appel: &str) -> Option<&'a mut Value> {
    messages
        .iter_mut()
        .rev()
        .find(|message| message["role"] == "tool" && message["tool_call_id"] == appel)
}

/// Le résultat venu de la file, à la place de celui qui disait qu'elle attend.
pub(super) fn poser_le_venu(messages: &mut [Value], venu: Option<&(String, String)>) {
    if let Some((appel, contenu)) = venu
        && let Some(sien) = resultat(messages, appel)
    {
        sien["content"] = json!(contenu);
    }
}

/// Le premier message du tour de suite : ce qui se pose sur « le dernier message de Moodix du tour » ne remonte pas à la
/// réponse d'avant.
pub(super) fn debut(donnees: &Donnees, messages: &[Value]) -> usize {
    if donnees.suites.is_empty() {
        return 0;
    }
    messages.iter().rposition(est_la_note).unwrap_or(0)
}

/// Les messages d'un tour encore caché, sans sa note.
pub(super) fn sans_la_note(messages: &[Value]) -> &[Value] {
    let dernier = messages.last().is_some_and(est_la_note);
    &messages[..messages.len() - usize::from(dernier)]
}

/// Toutes ces suites sont encore dues (aucun autre tour ne les a prises), et aucun message n'attend.
pub(super) async fn encore_dues(base: &Base, conversation: &str, depart: &Depart) -> Result<bool, Probleme> {
    let (conversation, appels) = (conversation.to_string(), depart.appels.clone());
    base.faire(move |connexion| {
        let dues = dues(connexion, &conversation)?;
        let la = appels.iter().all(|appel| dues.iter().any(|due| due.appel == *appel));
        Ok(la && arrivees::en_attente(connexion, &conversation)?.is_empty())
    })
    .await
}

/// Un passage caché cède la place au message qui arrive, sans le faire attendre : il quitte les tours vivants, s'arrête quand
/// il peut (un modèle qui se charge ne s'arrête pas) et ne se montrera plus ; la suite reste due. Rend les messages qu'il
/// tenait, l'historique éteint.
pub(super) fn ceder(vivants: &mut Vec<Arc<Vivant>>, conversation: &str) -> Option<Vec<Value>> {
    let rang = vivants
        .iter()
        .position(|vivant| vivant.conversation == conversation && !vivant.etat().fini() && vivant.ceder())?;
    vivants.remove(rang).gardee()?.get("messages")?.as_array().cloned()
}

/// « Interrompre », arrivé quand la réponse venait de finir : ce qui devait la suivre ne part pas, ou s'arrête.
pub(super) async fn renoncer(services: &Services, vivants: &[Arc<Vivant>], conversation: &str) -> Result<(), Probleme> {
    for vivant in vivants.iter().filter(|vivant| vivant.conversation == conversation) {
        if !vivant.donnees().suites.is_empty() {
            vivant.annulation.annuler();
        }
    }
    let conversation = conversation.to_string();
    services
        .base
        .faire(move |connexion| {
            let dues = dues(connexion, &conversation)?;
            oublier(connexion, dues)
        })
        .await
}

/// Une réponse vient de finir, ou une création : ce qui devait suivre part, s'il est temps. `venu`, `essais` : voir
/// `Depart`.
pub(super) async fn enchainer(
    services: Arc<Services>,
    vivants: Arc<MutexAsync<Vec<Arc<Vivant>>>>,
    suivis: Suivis,
    conversation: String,
    venu: Option<(String, String)>,
    essais: u32,
) {
    loop {
        let gardes = vivants.lock().await;
        if !gardes
            .iter()
            .any(|vivant| vivant.conversation == conversation && !vivant.etat().fini())
        {
            break;
        }
        drop(gardes);
        // Écrite dans la conversation, la fin de la réponse en cours la verra ; sans historique, elle n'est qu'ici.
        if venu.is_none() {
            return;
        }
        tokio::time::sleep(PAS).await;
    }
    for essai in essais..ESSAIS_MAX {
        if essai > 0 {
            tokio::time::sleep(PAS).await;
        }
        let (nouveau, depart) = match preparer(&services, &vivants, &conversation, venu.clone()).await {
            Ok(Some(pret)) => pret,
            Ok(None) => return,
            Err(probleme) => return tracing::warn!("Suite d'une création non lue : {probleme}"),
        };
        let boite = DeLaBoite {
            avant: Vec::new(),
            ids: Vec::new(),
            suite: Some(Depart {
                essais: essai,
                ..depart
            }),
        };
        let (services, vivants, suivis) = (services.clone(), vivants.clone(), suivis.clone());
        match super::commencer_avec(services, nouveau, vivants, suivis, Some(boite), None).await {
            Ok(_) => return,
            // Un message, ou une autre création, écrit pendant qu'elle se préparait : la note ne le citait pas.
            Err(probleme) if probleme.code == Code::BoucleConversationChangee => {}
            Err(probleme) => return tracing::info!("Suite d'une création pas lancée : {probleme}"),
        }
    }
    tracing::warn!(
        "Suite d'une création remise à la réponse suivante : la conversation {conversation} change sans cesse"
    );
}

/// Le tour de suite de cette conversation ; rien quand rien n'est dû, ou pas encore.
async fn preparer(
    services: &Arc<Services>,
    vivants: &MutexAsync<Vec<Arc<Vivant>>>,
    conversation: &str,
    venu: Option<(String, String)>,
) -> Result<Option<(Nouveau, Depart)>, Probleme> {
    let ici = conversation.to_string();
    let (dues, attend) = services
        .base
        .faire(move |connexion| {
            let attend = !arrivees::en_attente(connexion, &ici)?.is_empty();
            Ok((dues(connexion, &ici)?, attend))
        })
        .await?;
    if dues.is_empty() || attend {
        return Ok(None);
    }
    let gardee = {
        let vivants = vivants.lock().await;
        vivants
            .iter()
            .find(|vivant| vivant.conversation == conversation)
            .and_then(|vivant| vivant.gardee())
    };
    let historique = gardee.is_none();
    let mut lue = match gardee {
        Some(gardee) => gardee,
        None => {
            let (dossier, ici) = (services.historique_dossier.clone(), conversation.to_string());
            services
                .base
                .faire(move |connexion| {
                    Ok(match conversations::resume_de(connexion, &ici)? {
                        Some(_) => conversations::lire(connexion, &dossier, &ici)?,
                        None => Value::Null,
                    })
                })
                .await?
        }
    };
    let Value::Array(mut messages) = lue["messages"].take() else {
        return Ok(None);
    };
    poser_le_venu(&mut messages, venu.as_ref());
    let (mut pretes, mut ratees) = (Vec::new(), Vec::new());
    for due in dues {
        let dit = resultat(&mut messages, &due.appel).and_then(|sien| Some(issue(sien["content"].as_str()?)));
        match dit {
            Some(Issue::Faite) => pretes.push(due),
            Some(Issue::Ratee) => ratees.push(due),
            Some(Issue::Attend) | None => {}
        }
    }
    if !ratees.is_empty() {
        services.base.faire(move |connexion| oublier(connexion, ratees)).await?;
    }
    // Un message sans réponse : c'est à lui de repartir d'abord.
    if lue["incomplete"] == true || messages.last().is_none_or(ecrit_par_l_utilisateur) {
        return Ok(None);
    }
    // Une à la fois : la suivante part à la fin de ce tour.
    let Some(prete) = pretes.into_iter().next() else {
        return Ok(None);
    };
    let nouveau = Nouveau {
        conversation: conversation.to_string(),
        // Celui où elle est maintenant : elle a pu changer de projet depuis la demande.
        projet: lue["projectId"].as_str().unwrap_or(&prete.donnees.projet).to_string(),
        message: note::a_faire(&messages, &prete.appel),
        copies: services.creations.copies_jointes(conversation, &messages).await,
        demande: prete.donnees.demande.clone(),
        consignes: lue["instructions"].as_str().map(str::to_string),
        revision: lue["revision"].as_i64(),
        historique,
        messages: None,
        consignes_globales: String::new(),
        regenerer: false,
    };
    let depart = Depart {
        iterations: prete.donnees.compteurs.iterations,
        appels: vec![prete.appel],
        venu,
        essais: 0,
    };
    Ok(Some((nouveau, depart)))
}

/// Ces créations n'ont rien donné : rien ne les suit, même refaites plus tard.
fn oublier(connexion: &Connection, ratees: Vec<Due>) -> Result<(), Probleme> {
    for mut due in ratees {
        due.donnees.suite_due = None;
        due.ligne.json = serde_json::to_value(&due.donnees).map_err(Probleme::interne)?;
        tours::ecrire(connexion, &due.ligne)?;
    }
    Ok(())
}

impl Vivant {
    /// Un tour de suite qui n'a encore rien fait : la page n'en sait rien.
    pub(super) fn cachee(&self) -> bool {
        self.etat
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .1
            .cachee
    }

    /// Caché, il s'arrête, et ne se montrera plus.
    fn ceder(&self) -> bool {
        let etat = self.etat.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if etat.1.cachee {
            self.annulation.annuler();
        }
        etat.1.cachee
    }

    /// Il se montre ; faux : il vient de céder sa place.
    fn montrer(&self) -> bool {
        let mut etat = self.etat.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if self.annulation.est_annulee() {
            return false;
        }
        etat.1.cachee = false;
        true
    }
}

impl Boucle {
    /// La file vient d'écrire le résultat d'une création du Chat dans sa conversation ; `venu` : ce résultat, quand
    /// l'historique est éteint.
    pub async fn enchainer(&self, conversation: String, venu: Option<(String, String)>) {
        enchainer(
            self.services.clone(),
            self.vivants.clone(),
            self.suivis.clone(),
            conversation,
            venu,
            0,
        )
        .await;
    }

    /// Les passages cachés lâchent le modèle : personne ne les voit, l'utilisateur qui choisit un modèle n'a pas à les
    /// attendre. Rend leurs conversations, dont la suite reste due : à redonner à `enchainer`.
    pub async fn ecarter_les_suites(&self) -> Vec<String> {
        let ecartes: Vec<Arc<Vivant>> = {
            let vivants = self.vivants.lock().await;
            let caches = vivants.iter().filter(|vivant| !vivant.etat().fini() && vivant.ceder());
            caches.cloned().collect()
        };
        for _ in 0..ECARTER_MAX {
            if ecartes.iter().all(|vivant| vivant.etat().fini()) {
                break;
            }
            tokio::time::sleep(PAS / 5).await;
        }
        ecartes.iter().map(|vivant| vivant.conversation.clone()).collect()
    }

    /// Voir `renoncer` ; le tour `id` est fini.
    pub(super) async fn renoncer_a_la_suite(&self, id: &str) -> Result<(), Probleme> {
        let vivants = self.vivants.lock().await;
        let id = id.to_string();
        let ligne = self
            .services
            .base
            .faire(move |connexion| tours::lire(connexion, &id))
            .await?;
        match ligne {
            Some(ligne) => renoncer(&self.services, &vivants, &ligne.conversation).await,
            None => Ok(()),
        }
    }
}

impl Conduite {
    /// Un tour de suite n'a rien à dire à l'utilisateur tant qu'il n'a rien créé : ses mots seuls ne se montrent pas.
    pub(super) fn suite_a_taire(&self) -> bool {
        !self.apres_creation && !self.livres && {
            let donnees = self.donnees();
            !donnees.suites.is_empty() && donnees.plan.is_none()
        }
    }

    /// Le premier appel d'un tour de suite : il rejoint la conversation et la page. Écrite ailleurs, déplacée ou effacée
    /// entre-temps, la conversation n'est plus celle qu'il a lue : il s'efface.
    pub(super) async fn montrer_la_suite(&mut self) -> Result<(), Arret> {
        if !self.vivant.cachee() {
            return Ok(());
        }
        if self.historique {
            let conversation = self.vivant.conversation.clone();
            let la = self
                .services
                .base
                .faire(move |connexion| conversations::resume_de(connexion, &conversation))
                .await?;
            let la_meme = la.is_some_and(|resume| {
                resume["revision"].as_i64() == self.revision && resume["projectId"] == self.projet.as_str()
            });
            if !la_meme {
                return Err(Arret::Arrete);
            }
        }
        if !self.vivant.montrer() {
            return Err(Arret::Arrete);
        }
        if let Some(sienne) = self.messages.iter_mut().rev().find(|message| est_la_note(message)) {
            *sienne = note::faite();
        }
        Ok(())
    }

    /// La fin d'un tour de suite qui n'a rien fait : rien n'en reste, sauf que la suite est prise. Coupé avant sa réponse
    /// (un message, une erreur du modèle), elle reste due.
    pub(super) async fn finir_cachee(&mut self, etat: EtatTour, fin: &Fin) {
        // Personne ne voit ce passage : pourquoi il a raté ne se lit qu'au journal (le code de l'erreur, jamais ses mots).
        if let Some(raison) = fin.code.as_deref() {
            tracing::warn!("Suite d'une création non jugée, elle reste due : {raison}");
        }
        self.vivant.etape_oubliee();
        self.changer(|d| {
            if etat != EtatTour::Fini {
                d.suites.clear();
            }
            d.texte.clear();
            d.raisonnement.clear();
            d.etapes.clear();
            d.fin = Some(Fin {
                complet: true,
                ..Fin::default()
            });
        });
        if let Err(probleme) = self.ecrire(EtatTour::Fini, None, true).await {
            self.finir_sans_la_conversation(probleme).await;
        }
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn une_suite_attend_la_fin_de_toute_sa_creation() {
        let en_cours = serie::contenu_en_cours(&[r#"{"status":"success","takes":[1]}"#.into()], 3, false);
        for (contenu, attendue) in [
            (moodix_agent::creation::en_file().as_str(), Issue::Attend),
            (moodix_agent::creation::en_cours().as_str(), Issue::Attend),
            (en_cours.as_str(), Issue::Attend),
            (r#"{"status":"success","takes":[1]}"#, Issue::Faite),
            (
                r#"{"status":"partial","message":"Série arrêtée par l’utilisateur : 1 image sur 3 a été faite."}"#,
                Issue::Ratee,
            ),
            (moodix_agent::creation::arretee().as_str(), Issue::Ratee),
            ("pas du JSON", Issue::Ratee),
        ] {
            assert_eq!(issue(contenu), attendue, "{contenu}");
        }
    }
}
