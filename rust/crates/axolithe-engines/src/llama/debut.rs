//! Le début commun : ce que toutes les conversations lisent avant leur premier mot (les outils, et les consignes quand le
//! gabarit du modèle les écrit devant), lu une seule fois. llama.cpp ne le partage qu'avec une place qui travaille, et
//! l'oublie en se fermant : une conversation neuve à une place vide le relisait en entier. Il est donc gardé sur le disque,
//! à côté de la conversation d'une création (reprise.rs), et rendu à une place avant qu'elle serve pour la première fois.
//!
//! Pas encore gardé, le modèle le lit seul quand personne ne l'attend (`Moteur::lire_le_debut`). Un fichier par modèle et
//! par début ; son nom porte sa somme, vérifiée pendant que le modèle s'ouvre : llama.cpp accepte sans un mot un fichier
//! abîmé, et n'écrit ensuite plus que des « G ». Au moindre refus, tout est relu, comme avant.
//!
//! Coupé là où le moteur coupe de toute façon ses calculs (`PAS`), il donne la même réponse, mot pour mot, que tout relu
//! (Qwen 4 et Qwen 3.5, à graine égale). Un modèle à fenêtre glissante (Glimmer) recalcule un jeton de plus : ses mots
//! peuvent différer, comme ils différaient déjà quand deux conversations se suivaient à une même place.
//!
//! Mesuré le 24/12 dans Axolithe (llama.cpp b13689, Qwen 4 sur une RTX 3090 et une 4070 SUPER, 12 040 jetons, trois
//! ouvertures) : 775 jetons relus ; le premier mot de la première conversation vient en 1,3 s au lieu de 5,4, celui de la
//! suivante en 1,6 s au lieu de 4,1. Rendre 352 Mo prend 0,3 à 0,7 s.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

use axolithe_core::Annulation;
use axolithe_core::fichiers::renommer_avec_reessai;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::sync::Notify;

use super::options::LireDisque;
use super::porte::Porte;
use super::reprise::{SENSIBLE, a_la_place, verrou};

/// Ce que llama.cpp calcule d'un coup (`--ubatch-size`, qu'Axolithe ne donne jamais).
const PAS: usize = 512;
/// Il pose un point de reprise à tant de jetons de la fin d'une lecture, et un modèle hybride ne repart que de là : le début
/// est lu suivi d'autant de jetons qui ne sont à personne.
const SUITE: usize = 4;
/// Les débuts gardés, tous modèles compris : le plus anciennement servi part.
const GARDES: usize = 3;
/// Un caractère fait un quart de jeton, ou moins : une demande plus courte n'a rien à garder.
const CARACTERES: usize = 4 * (2 * PAS + SUITE);
/// Ce qu'on laisse au moteur pour rendre un début, tant que sa vitesse de lecture n'est pas connue.
const PATIENCE: Duration = Duration::from_secs(5);

/// Le fichier en cours d'écriture ; il n'a son nom qu'une fois entier.
const PROVISOIRE: &str = "debut.en-cours";
/// Un antivirus le retient parfois un instant.
const RENOMMAGE: u32 = 5;
/// La dernière demande dont le début n'a que des outils, sans ses messages, et combien de jetons en sont gardés : ce que le
/// modèle lira d'avance, rouvert.
const DEMANDE: &str = "debut.json";
/// Le premier mot du nom d'un fichier : les outils seuls, ou les consignes de l'utilisateur avec.
const OUTILS: &str = "debut";
const CONSIGNES: &str = "consignes";

/// Pour qui se fait une demande.
#[derive(Debug, Clone, Copy)]
pub struct Pour {
    /// Une conversation de l'utilisateur, pas un sous-agent ni un titre : la prochaine commencera pareil.
    pub conversation: bool,
    /// Il garde ses conversations : ce qu'il écrit peut rester sur le disque.
    pub historique: bool,
}

/// Le début d'une demande : ses jetons, et le nom de son fichier, sans sa somme (`debut-<modèle>-<jetons>`).
#[derive(Debug, Clone, PartialEq)]
struct Debut {
    nom: String,
    jetons: Vec<i64>,
    /// Un jeton qui n'est pas le suivant d'une vraie demande.
    autre: i64,
}

/// Ce qu'une place a lu depuis que le modèle est ouvert ; absente : rien.
#[derive(Debug, Clone, PartialEq)]
enum Contenu {
    /// Ce début, et rien d'autre.
    Debut(String),
    /// La demande de quelqu'un, et l'empreinte de ce qu'elle dit d'abord : llama.cpp le reprend lui-même.
    Demande(String),
}

/// Ce que le journal du moteur dit quand une place reprend d'elle-même le début d'une autre, tant que celle-ci répond.
const PARTAGE: &str = "prompt sharing between slots is enabled";

#[derive(Default)]
struct Etat {
    /// Ce qui distingue le modèle ouvert ; rien : son moteur ne sait pas garder une place.
    modele: Option<String>,
    places: BTreeMap<u16, Contenu>,
    /// Il a dit `PARTAGE`.
    partage: bool,
    /// Le dernier trouvé, et l'empreinte de sa demande.
    connu: Option<(String, Debut)>,
    /// Les débuts sûrs de ce modèle : leur nom, et leur fichier.
    gardes: BTreeMap<String, String>,
    /// Celui qui manquait, à lire quand personne n'attend.
    manque: Option<Debut>,
    /// Celui dont la demande est écrite.
    retenu: String,
    /// Ce que ce disque a fait du dernier rendu, en octets par seconde ; un modèle rouvert réessaie.
    debit: Option<f64>,
}

pub(super) struct Debuts {
    dossier: PathBuf,
    etat: Mutex<Etat>,
    voulu: Notify,
    place: LireDisque,
}

/// Combien de jetons deux demandes ont en commun au début.
fn commun(une: &[i64], autre: &[i64]) -> usize {
    une.iter().zip(autre).take_while(|(un, autre)| un == autre).count()
}

/// Le nom d'un fichier : son début sans la somme, et la somme.
fn lire_le_nom(fichier: &str) -> Option<(&str, &str)> {
    let (nom, somme) = fichier.strip_suffix(".bin")?.rsplit_once('-')?;
    let sorte = nom.split('-').next()?;
    [OUTILS, CONSIGNES].contains(&sorte).then_some((nom, somme))
}

fn effacer(fichier: &Path) {
    match std::fs::remove_file(fichier) {
        Err(erreur) if erreur.kind() != std::io::ErrorKind::NotFound => {
            tracing::warn!("Début gardé non effacé : {erreur}");
        }
        Ok(()) | Err(_) => {}
    }
}

impl Debuts {
    pub(super) fn new(dossier: PathBuf, place: LireDisque) -> Self {
        Debuts {
            dossier,
            etat: Mutex::default(),
            voulu: Notify::new(),
            place,
        }
    }

    /// Les débuts gardés, le plus récemment servi d'abord.
    fn fichiers(&self) -> Vec<String> {
        let entrees = std::fs::read_dir(&self.dossier).into_iter().flatten().flatten();
        let mut fichiers: Vec<(SystemTime, String)> = entrees
            .filter_map(|entree| {
                let nom = entree.file_name().into_string().ok()?;
                lire_le_nom(&nom)?;
                Some((entree.metadata().ok()?.modified().ok()?, nom))
            })
            .collect();
        fichiers.sort_by(|a, b| b.cmp(a));
        fichiers.into_iter().map(|(_, nom)| nom).collect()
    }

    /// Un modèle s'ouvre, ses places vides : ses débuts sont vérifiés pendant ce temps. Un disque presque plein reprend
    /// tout : ils se refont.
    pub(super) fn ouvrir(self: &Arc<Self>, modele: Option<String>) {
        {
            let mut etat = verrou(&self.etat);
            let retenu = std::mem::take(&mut etat.retenu);
            *etat = Etat {
                modele: modele.clone(),
                retenu,
                ..Etat::default()
            };
        }
        effacer(&self.dossier.join(PROVISOIRE));
        let plein = !(self.place)(&self.dossier).is_ok_and(|place| a_la_place(0.0, place));
        let mut siens = Vec::new();
        for (rang, fichier) in self.fichiers().into_iter().enumerate() {
            if plein || rang >= GARDES {
                effacer(&self.dossier.join(fichier));
            } else if modele.as_ref().is_some_and(|modele| fichier.contains(modele.as_str())) {
                siens.push(fichier);
            }
        }
        let debuts = self.clone();
        tokio::spawn(async move {
            for fichier in siens {
                let chemin = debuts.dossier.join(&fichier);
                let Some((nom, somme)) = lire_le_nom(&fichier) else {
                    continue;
                };
                match axolithe_net::empreinte_du_fichier(&chemin).await {
                    Ok(lue) if lue == somme => debuts.sur(modele.as_deref(), nom, &fichier),
                    Ok(_) => effacer(&chemin),
                    Err(erreur) => tracing::debug!("Début gardé illisible : {erreur}"),
                }
            }
        });
    }

    /// Ce fichier est entier, et du modèle ouvert.
    fn sur(&self, modele: Option<&str>, nom: &str, fichier: &str) {
        let mut etat = verrou(&self.etat);
        if etat.modele.as_deref() == modele {
            etat.gardes.insert(nom.to_string(), fichier.to_string());
        }
    }

    /// Une ligne du journal du moteur.
    pub(super) fn entendre(&self, ligne: &str) {
        if ligne.contains(PARTAGE) {
            verrou(&self.etat).partage = true;
        }
    }

    /// Le début de cette demande. `historique` : ses consignes peuvent rester sur le disque ; `retenus` : ce qui en était
    /// gardé la dernière fois. Rien : trop court, ou ses consignes y viennent d'abord et ne peuvent pas rester.
    async fn trouver(&self, porte: &Porte, corps: &Value, historique: bool, retenus: Option<usize>) -> Option<Debut> {
        let modele = verrou(&self.etat).modele.clone()?;
        let systeme = corps
            .pointer("/messages/0")
            .filter(|message| message["role"] == "system");
        let consignes = systeme
            .and_then(|systeme| systeme["content"].as_str())
            .unwrap_or_default();
        let outils = corps.get("tools").map_or(0, |outils| outils.to_string().len());
        if outils + consignes.len() < CARACTERES {
            return None;
        }
        let autres = systeme.map(|_| json!({ "role": "system", "content": "1" }));
        let (entiere, sans_elles) = tokio::join!(
            jetons_avec(porte, corps, systeme, "a"),
            jetons_avec(porte, corps, autres.as_ref(), "1")
        );
        let entiere = entiere?;
        let (mut sorte, mut communs) = (OUTILS, commun(&entiere, &sans_elles?));
        if communs * 2 < entiere.len() {
            if !historique {
                return None;
            }
            (sorte, communs) = (
                CONSIGNES,
                commun(&entiere, &jetons_avec(porte, corps, systeme, "1").await?),
            );
        }
        // Une lecture est aussi coupée à tant de jetons de sa fin : ce qui précède ne l'est jamais autrement.
        let intacts = retenus.or(entiere.len().checked_sub(PAS + SUITE))?;
        let garde = communs.min(intacts) / PAS * PAS;
        let jetons = entiere.get(..garde).filter(|jetons| !jetons.is_empty())?.to_vec();
        let mut hacheur = Sha256::new();
        for jeton in &jetons {
            hacheur.update(jeton.to_le_bytes());
        }
        let cle = hex::encode(hacheur.finalize());
        Some(Debut {
            nom: format!("{sorte}-{modele}-{}", &cle[..16]),
            autre: entiere.iter().copied().find(|jeton| *jeton != entiere[garde])?,
            jetons,
        })
    }

    /// Rend ce début à cette place. `lecture` : les jetons que le modèle lit par seconde.
    async fn rendre(&self, porte: &Porte, place: u16, debut: &Debut, lecture: Option<f64>, arret: &Annulation) -> bool {
        let (fichier, debit) = {
            let etat = verrou(&self.etat);
            (etat.gardes.get(&debut.nom).cloned(), etat.debit)
        };
        let Some(fichier) = fichier else { return false };
        let chemin = self.dossier.join(&fichier);
        let Ok(octets) = std::fs::metadata(&chemin).map(|infos| infos.len() as f64) else {
            return false;
        };
        let relire = lecture.map(|lecture| debut.jetons.len() as f64 / lecture);
        // La dernière fois, le relire aurait été aussi rapide.
        if relire
            .zip(debit)
            .is_some_and(|(relire, debit)| relire <= octets / debit)
        {
            return false;
        }
        let depart = Instant::now();
        let demande = porte.action("restore", place, &fichier);
        let rendu = tokio::select! {
            rendu = demande.timeout(relire.map_or(PATIENCE, Duration::from_secs_f64)).send() => rendu,
            () = arret.annulee() => return false,
        };
        verrou(&self.etat).debit = Some(octets / depart.elapsed().as_secs_f64().max(0.001));
        match rendu {
            Ok(reponse) if reponse.status().is_success() => {
                tracing::info!(
                    "Début commun rendu à la place {place} : {} jetons, {:.0} Mo en {:.2} s",
                    debut.jetons.len(),
                    octets / 1e6,
                    depart.elapsed().as_secs_f64()
                );
                let fichier = std::fs::File::options().append(true).open(&chemin);
                if let Err(erreur) = fichier.and_then(|fichier| fichier.set_modified(SystemTime::now())) {
                    tracing::debug!("Début gardé non daté : {erreur}");
                }
                true
            }
            Ok(_) => {
                verrou(&self.etat).gardes.remove(&debut.nom);
                effacer(&chemin);
                false
            }
            Err(_) => false,
        }
    }

    /// Le lire prend-il un temps qui se sent ?
    fn se_sent(debut: &Debut, lecture: Option<f64>) -> bool {
        lecture.is_none_or(|lecture| debut.jetons.len() as f64 / lecture > SENSIBLE)
    }

    /// Le modèle est ouvert, pas encore prêt. `prise` : la place où une conversation vient d'être rendue ; sinon le début de
    /// la dernière fois est rendu à la première, ou sera lu.
    pub(super) async fn au_depart(&self, porte: &Porte, prise: Option<u16>, lecture: Option<f64>, arret: &Annulation) {
        if let Some(prise) = prise {
            let conversation = Contenu::Demande(String::new());
            verrou(&self.etat).places.insert(prise, conversation);
            return;
        }
        let Ok(octets) = std::fs::read(self.dossier.join(DEMANDE)) else {
            return;
        };
        let Ok((retenus, mut corps)) = serde_json::from_slice::<(usize, Value)>(&octets) else {
            return;
        };
        corps["messages"] = json!([{ "role": "system", "content": "a" }]);
        let Some(debut) = self.trouver(porte, &corps, false, Some(retenus)).await else {
            return;
        };
        if !Self::se_sent(&debut, lecture) {
            return;
        }
        let rendu = self.rendre(porte, 0, &debut, lecture, arret).await;
        let mut etat = verrou(&self.etat);
        if rendu {
            etat.places.insert(0, Contenu::Debut(debut.nom));
        } else {
            etat.manque = Some(debut);
        }
    }

    /// Avant une demande : à une place vide, son début est rendu ; absent, il sera à lire. À une place qui a servi, le moteur
    /// se débrouille ; un début qui y change (des outils de plus, dès la première création d'un projet) sera à lire aussi.
    pub(super) async fn preparer(
        &self,
        porte: &Porte,
        place: u16,
        corps: &Value,
        pour: Pour,
        lecture: Option<f64>,
        arret: &Annulation,
    ) {
        let empreinte = empreinte(corps);
        let demande = Contenu::Demande(empreinte.clone());
        // Une autre place qui répond en ce moment à la même donne son début sans rien écrire ni relire.
        let (avant, voisines, connu) = {
            let mut etat = verrou(&self.etat);
            if etat.modele.is_none() {
                return;
            }
            let avant = etat.places.insert(place, demande.clone());
            let semblables = etat
                .places
                .iter()
                .filter(|(autre, contenu)| **autre != place && **contenu == demande);
            let voisines: Vec<u16> = semblables.map(|(autre, _)| *autre).filter(|_| etat.partage).collect();
            let connu = etat.connu.clone().filter(|(sienne, _)| *sienne == empreinte);
            (avant, voisines, connu)
        };
        let a_servi = matches!(avant, Some(Contenu::Demande(_)));
        if avant == Some(demande)
            || (!a_servi && !voisines.is_empty() && porte.repond(|place| voisines.contains(&place)).await)
        {
            return;
        }
        let debut = match connu {
            Some((_, debut)) => debut,
            None => match self.trouver(porte, corps, pour.historique, None).await {
                Some(debut) => debut,
                None => return,
            },
        };
        verrou(&self.etat).connu = Some((empreinte, debut.clone()));
        if pour.conversation && debut.nom.starts_with(OUTILS) {
            self.retenir(&debut, corps).await;
        }
        let deja_la = avant.is_some_and(|avant| avant == Contenu::Debut(debut.nom.clone()));
        if deja_la
            || !Self::se_sent(&debut, lecture)
            || (!a_servi && self.rendre(porte, place, &debut, lecture, arret).await)
        {
            return;
        }
        let mut etat = verrou(&self.etat);
        if !etat.gardes.contains_key(&debut.nom) {
            etat.manque = Some(debut);
        }
    }

    /// La conversation de cette demande revient de la mémoire vive à cette place : un début y prendrait la sienne.
    pub(super) fn revient(&self, place: u16, corps: &Value) {
        verrou(&self.etat)
            .places
            .insert(place, Contenu::Demande(empreinte(corps)));
    }

    /// Cette place vient d'être vidée : qui y commence reçoit son début.
    pub(super) fn vider(&self, place: u16) {
        verrou(&self.etat).places.remove(&place);
    }

    /// Cette demande, sans ses messages, dira à la prochaine ouverture ce qu'il faut lire d'avance.
    async fn retenir(&self, debut: &Debut, corps: &Value) {
        if std::mem::replace(&mut verrou(&self.etat).retenu, debut.nom.clone()) == debut.nom {
            return;
        }
        let chemin = self.dossier.join(DEMANDE);
        let octets = json!([debut.jetons.len(), sans_messages(corps)])
            .to_string()
            .into_bytes();
        let _ = std::fs::create_dir_all(&self.dossier);
        if let Err(erreur) = axolithe_core::fichiers::ecrire_entier_async(chemin, octets).await {
            tracing::debug!("Demande du début non gardée : {erreur}");
        }
    }

    /// Dit qu'un début manque, s'il en manque un : le modèle répond déjà à qui l'attendait.
    pub(super) fn dire_ce_qui_manque(&self) {
        if verrou(&self.etat).manque.is_some() {
            self.voulu.notify_one();
        }
    }

    /// Attend qu'un début manque.
    pub(super) async fn voulu(&self) {
        self.voulu.notified().await;
    }

    /// Lit celui qui manque à cette place vide, et le garde. Lâché en route, il manque encore, et le moteur reprendra à cette
    /// place où il en était.
    pub(super) async fn lire(self: &Arc<Self>, porte: &Porte, place: u16, lecture: Option<f64>, par_jeton: f64) {
        let (debut, deja_lu) = {
            let etat = verrou(&self.etat);
            let Some(debut) = etat.manque.clone() else { return };
            let deja_lu = etat.places.get(&place) == Some(&Contenu::Debut(debut.nom.clone()));
            (debut, deja_lu)
        };
        let depart = Instant::now();
        if !deja_lu {
            let mut jetons = debut.jetons.clone();
            jetons.resize(jetons.len() + SUITE, debut.autre);
            let demande = json!({ "prompt": jetons, "n_predict": 0, "cache_prompt": true, "id_slot": place });
            if porte.demander("/completion", &demande).await.is_none() {
                verrou(&self.etat).manque = None;
                return;
            }
            let lu = Contenu::Debut(debut.nom.clone());
            verrou(&self.etat).places.insert(place, lu);
        }
        let jetons = debut.jetons.len() as f64;
        let relire = lecture.map_or(depart.elapsed().as_secs_f64(), |lecture| jetons / lecture);
        let octets = jetons * par_jeton;
        if relire <= SENSIBLE
            || !(self.place)(&self.dossier).is_ok_and(|place| a_la_place(octets, place))
            || std::fs::create_dir_all(&self.dossier).is_err()
        {
            verrou(&self.etat).manque = None;
            return;
        }
        let garde = porte.action("save", place, PROVISOIRE);
        let garde = garde.timeout(Duration::from_secs_f64(relire)).send().await;
        verrou(&self.etat).manque = None;
        if garde.is_ok_and(|reponse| reponse.status().is_success()) {
            // La réserve commune à toutes les places ne le tient pas pour personne.
            let vide = porte.action("erase", place, PROVISOIRE).send().await;
            if vide.is_ok_and(|reponse| reponse.status().is_success()) {
                verrou(&self.etat).places.remove(&place);
            }
            let debuts = self.clone();
            // La place est rendue sans attendre sa somme.
            tokio::spawn(async move { debuts.ranger(debut.nom).await });
        }
    }

    /// Donne son nom au fichier que le moteur vient d'écrire, une fois sur le disque ; les plus anciens s'en vont.
    async fn ranger(&self, nom: String) {
        let provisoire = self.dossier.join(PROVISOIRE);
        let modele = verrou(&self.etat).modele.clone();
        let sur_le_disque = {
            let provisoire = provisoire.clone();
            tokio::task::spawn_blocking(move || std::fs::File::options().append(true).open(provisoire)?.sync_all())
        };
        let somme = match sur_le_disque.await {
            Ok(Ok(())) => axolithe_net::empreinte_du_fichier(&provisoire).await.ok(),
            Ok(Err(_)) | Err(_) => None,
        };
        let Some(somme) = somme else {
            return effacer(&provisoire);
        };
        let fichier = format!("{nom}-{somme}.bin");
        let (de, vers) = (provisoire.clone(), self.dossier.join(&fichier));
        let nomme = tokio::task::spawn_blocking(move || renommer_avec_reessai(&de, &vers, RENOMMAGE));
        if !nomme.await.is_ok_and(|nomme| nomme.is_ok()) {
            return effacer(&provisoire);
        }
        self.sur(modele.as_deref(), &nom, &fichier);
        for ancien in self.fichiers().into_iter().skip(GARDES) {
            verrou(&self.etat).gardes.retain(|_, garde| *garde != ancien);
            effacer(&self.dossier.join(ancien));
        }
    }

    /// Les débuts où sont les consignes de l'utilisateur s'en vont.
    pub(super) fn oublier_les_consignes(&self) {
        let siennes = |nom: &str| nom.starts_with(CONSIGNES);
        let mut etat = verrou(&self.etat);
        etat.gardes.retain(|nom, _| !siennes(nom));
        etat.manque.take_if(|debut| siennes(&debut.nom));
        etat.connu = None;
        drop(etat);
        effacer(&self.dossier.join(PROVISOIRE));
        for fichier in self.fichiers().iter().filter(|fichier| siennes(fichier)) {
            effacer(&self.dossier.join(fichier));
        }
    }
}

/// Les jetons de cette demande si l'utilisateur n'y disait que `mot`, après ces consignes.
async fn jetons_avec(porte: &Porte, corps: &Value, systeme: Option<&Value>, mot: &str) -> Option<Vec<i64>> {
    let mut demande = sans_messages(corps);
    let message = json!({ "role": "user", "content": mot });
    demande["messages"] = systeme.into_iter().chain([&message]).cloned().collect();
    porte.decouper(&demande).await
}

/// Ce qui distingue le début de cette demande, sans demander au moteur comment il s'écrit.
fn empreinte(corps: &Value) -> String {
    let morceaux = ["/tools", "/chat_template_kwargs", "/messages/0"].map(|chemin| corps.pointer(chemin));
    hex::encode(Sha256::digest(json!(morceaux).to_string()))
}

/// Une demande sans ses messages : ce qui dit comment son début s'écrit.
fn sans_messages(corps: &Value) -> Value {
    let champs = corps.as_object().into_iter().flatten();
    let gardes = champs.filter(|(nom, _)| nom.as_str() != "messages");
    Value::Object(gardes.map(|(nom, valeur)| (nom.clone(), valeur.clone())).collect())
}

#[cfg(test)]
mod essais;
