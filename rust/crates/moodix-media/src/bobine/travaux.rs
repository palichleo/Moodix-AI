//! Les fichiers de chaque bobine, faits d'eux-mêmes (lib/reel-export.mjs `ReelExports`) : demandés après chaque
//! changement (`demander`), faits une fois les changements arrêtés (`attente` après le dernier), une bobine à la fois,
//! jamais pendant une création (`Monde::occupe`), et refaits depuis le début quand la bobine change entre-temps ou
//! qu'une création commence. Leur état pour la page : `etat`.
//!
//! `demarrer()` une fois le serveur à l'écoute : ce qu'un arrêt a laissé part, puis chaque bobine dont le dossier dit
//! de quoi ses fichiers sont faits est vérifiée, avec celles qu'un arrêt a laissées en attente (`reel-exports.json`
//! des données). `fermer()` arrête ce qui tourne.
//!
//! Chaque bobine faite tient sa place dans la file de travail (`ExportBobine` : `Encodage` seul, annulable) : la
//! page la voit, l'arrêt de l'application l'annule.

use std::collections::{HashMap, VecDeque};
use std::fs;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use moodix_core::file::{Acces, Demande, File, Genre, Lieu, Politique};
use moodix_core::{Annulation, Code, Probleme};
use serde_json::{Value, json};
use tokio::sync::Notify;

use super::export::{
    Descriptions, EN_COURS, Ecriture, Exporte, MANIFESTE, Manifeste, Place, dossier_de_bobine, exporter_bobine,
    lire_manifeste,
};
use super::{Bobine, Fichiers};
use crate::assemblage::Filigrane;

/// Ce que les fichiers des bobines lisent du reste de Moodix : le store, la galerie, la file, les réglages.
pub trait Monde: Send + Sync + 'static {
    type Descriptions: Descriptions;
    type Fichiers: Fichiers;
    type Ecriture: Ecriture;
    /// La bobine `id` de `projet` ; rien quand elle n'y est plus (dans la corbeille).
    fn bobine(&self, projet: &str, id: &str) -> impl Future<Output = Result<Option<Bobine>, Probleme>> + Send;
    fn descriptions(&self, projet: &str) -> Self::Descriptions;
    fn fichiers(&self, projet: &str) -> Self::Fichiers;
    fn ecriture(&self) -> &Self::Ecriture;
    /// Le filigrane de Paramètres › Interface (rien : « aucun »).
    fn filigrane(&self) -> Option<Filigrane>;
    /// Une création tourne ou attend : les fichiers attendent, et s'arrêtent si l'une commence.
    fn occupe(&self) -> bool;
}

/// Les délais : après le dernier changement, entre deux regards sur une création, avant la vérification du lancement.
#[derive(Debug, Clone, Copy)]
pub struct Delais {
    pub attente: Duration,
    pub regard: Duration,
    pub lancement: Duration,
}

impl Default for Delais {
    fn default() -> Self {
        Delais {
            attente: Duration::from_millis(1500),
            regard: Duration::from_secs(1),
            lancement: Duration::from_secs(10),
        }
    }
}

/// L'état d'une bobine pour la page.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EtatBobine {
    Repos,
    Attente,
    EnCours,
    Echec,
}

impl EtatBobine {
    pub fn nom(self) -> &'static str {
        match self {
            EtatBobine::Repos => "idle",
            EtatBobine::Attente => "waiting",
            EtatBobine::EnCours => "running",
            EtatBobine::Echec => "failed",
        }
    }
}

#[derive(Debug)]
struct Suivie {
    projet: String,
    etat: EtatBobine,
    erreur: String,
    /// Le numéro de la dernière demande : un délai plus ancien ne fait rien.
    demande: u64,
    attend_son_delai: bool,
}

#[derive(Debug, Default)]
struct Etat {
    bobines: HashMap<String, Suivie>,
    file: VecDeque<String>,
    courante: Option<(String, Annulation)>,
    /// La courante s'est arrêtée pour une création : elle repasse en tête.
    cedee: bool,
    dossiers: HashMap<String, String>,
    manifestes: HashMap<String, Manifeste>,
    lu: bool,
    en_attente: HashMap<String, String>,
    fermee: bool,
    demandes: u64,
    tourne: bool,
}

/// Les fichiers de toutes les bobines.
pub struct Bobines<M: Monde> {
    monde: M,
    sorties: PathBuf,
    /// `reel-exports.json` : les bobines dont les fichiers restent à faire, refaites au lancement suivant.
    attente: Option<PathBuf>,
    file: Arc<File>,
    delais: Delais,
    etat: Mutex<Etat>,
    fin: Notify,
}

impl<M: Monde> Bobines<M> {
    pub fn new(monde: M, sorties: PathBuf, attente: Option<PathBuf>, file: Arc<File>, delais: Delais) -> Arc<Self> {
        let mut etat = Etat::default();
        if let Some(chemin) = &attente
            && let Ok(texte) = fs::read(chemin)
            && let Ok(valeur) = serde_json::from_slice::<Value>(&texte)
            && let Some(Value::Object(gardees)) = valeur.get("pending")
        {
            for (id, projet) in gardees {
                if crate::sons::identifiant(id)
                    && let Some(projet) = projet.as_str()
                {
                    etat.en_attente.insert(id.clone(), projet.to_owned());
                }
            }
        }
        Arc::new(Bobines {
            monde,
            sorties,
            attente,
            file,
            delais,
            etat: Mutex::new(etat),
            fin: Notify::new(),
        })
    }

    fn verrou(&self) -> MutexGuard<'_, Etat> {
        self.etat.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn monde(&self) -> &M {
        &self.monde
    }

    /// Un changement de la bobine `id` de `projet` a été gardé : ses fichiers suivent, une fois les changements
    /// arrêtés. Rend son état.
    pub fn demander(self: &Arc<Self>, projet: &str, id: &str) -> EtatBobine {
        let numero = {
            let mut etat = self.verrou();
            if etat.fermee {
                return EtatBobine::Repos;
            }
            etat.demandes += 1;
            let numero = etat.demandes;
            let suivie = etat.bobines.entry(id.to_owned()).or_insert_with(|| Suivie {
                projet: projet.to_owned(),
                etat: EtatBobine::Repos,
                erreur: String::new(),
                demande: 0,
                attend_son_delai: false,
            });
            suivie.projet = projet.to_owned();
            suivie.demande = numero;
            suivie.attend_son_delai = true;
            suivie.etat = EtatBobine::Attente;
            suivie.erreur.clear();
            // Ses fichiers faits de ce qu'elle était : arrêtés, refaits de ce qu'elle est une fois les changements finis.
            if let Some((courante, annulation)) = &etat.courante
                && courante == id
            {
                annulation.annuler();
            }
            Self::marquer(&mut etat, id, projet);
            numero
        };
        self.garder_attente();
        let moi = self.clone();
        let id = id.to_owned();
        tokio::spawn(async move {
            tokio::time::sleep(moi.delais.attente).await;
            {
                let mut etat = moi.verrou();
                let Some(suivie) = etat.bobines.get_mut(&id) else {
                    return;
                };
                if suivie.demande != numero {
                    return;
                }
                suivie.attend_son_delai = false;
                if !etat.file.contains(&id) && !etat.fermee {
                    etat.file.push_back(id);
                }
            }
            moi.pomper();
        });
        EtatBobine::Attente
    }

    fn marquer(etat: &mut Etat, id: &str, projet: &str) {
        etat.en_attente.insert(id.to_owned(), projet.to_owned());
    }

    fn garder_attente(&self) {
        let Some(chemin) = &self.attente else { return };
        let gardees: serde_json::Map<String, Value> = self
            .verrou()
            .en_attente
            .iter()
            .map(|(id, projet)| (id.clone(), json!(projet)))
            .collect();
        let texte = json!({ "version": 1, "pending": gardees }).to_string();
        if let Err(erreur) = moodix_core::fichiers::ecrire_entier(chemin, texte.as_bytes()) {
            tracing::warn!("bobines en attente non gardées : {erreur}");
        }
    }

    /// Ce que la page montre : `{ state, takes: [{ plan, file }], assembly: { file, takes } | null, error }`.
    pub fn etat(&self, id: &str) -> Value {
        self.lire_dossiers();
        let etat = self.verrou();
        let suivie = etat.bobines.get(id);
        let dossier = etat.dossiers.get(id);
        let manifeste = etat.manifestes.get(id);
        let chemin = |fichier: &str| format!("bobines/{}/{fichier}", dossier.map_or("", String::as_str));
        let (prises, film) = match (manifeste, dossier) {
            (Some(manifeste), Some(_)) => (
                manifeste
                    .takes
                    .iter()
                    .map(|entree| json!({ "plan": entree.plan, "file": chemin(&entree.file) }))
                    .collect::<Vec<_>>(),
                manifeste.assembly.as_ref().map_or(
                    Value::Null,
                    |film| json!({ "file": chemin(&film.file), "takes": film.takes }),
                ),
            ),
            _ => (Vec::new(), Value::Null),
        };
        json!({
            "state": suivie.map_or(EtatBobine::Repos, |suivie| suivie.etat).nom(),
            "takes": prises,
            "assembly": film,
            "error": suivie.map_or("", |suivie| suivie.erreur.as_str()),
        })
    }

    /// Les dossiers de `bobines` qui disent ce qu'ils tiennent, par bobine : lus une fois, puis tenus à jour.
    fn lire_dossiers(&self) {
        if self.verrou().lu {
            return;
        }
        let racine = self.sorties.join("bobines");
        let mut trouves = Vec::new();
        if let Ok(entrees) = fs::read_dir(&racine) {
            for entree in entrees.flatten() {
                let nom = entree.file_name().to_string_lossy().into_owned();
                if nom == EN_COURS || !entree.path().is_dir() {
                    continue;
                }
                // (Un dossier qui ne dit rien, ou ce que rien ne lit, n'est pas à nous : jamais touché.)
                let Some(manifeste) = fs::read(entree.path().join(MANIFESTE))
                    .ok()
                    .and_then(|texte| serde_json::from_slice::<Value>(&texte).ok())
                    .and_then(|valeur| lire_manifeste(&valeur))
                else {
                    continue;
                };
                trouves.push((nom, manifeste));
            }
        }
        let mut etat = self.verrou();
        if etat.lu {
            return;
        }
        for (nom, manifeste) in trouves {
            if etat.dossiers.contains_key(&manifeste.id) {
                continue;
            }
            etat.dossiers.insert(manifeste.id.clone(), nom);
            etat.manifestes.insert(manifeste.id.clone(), manifeste);
        }
        etat.lu = true;
    }

    /// Au lancement, une fois le serveur à l'écoute, sans être attendu : ce qu'un arrêt a laissé part, et un moment
    /// après la vérification.
    pub fn demarrer(self: &Arc<Self>) {
        self.balayer();
        let moi = self.clone();
        tokio::spawn(async move {
            tokio::time::sleep(moi.delais.lancement).await;
            moi.verifier();
        });
    }

    /// Ce qu'un arrêt a laissé : les fichiers en cours d'écriture.
    fn balayer(&self) {
        let travail = self.sorties.join("bobines").join(EN_COURS);
        if let Ok(entrees) = fs::read_dir(&travail) {
            for entree in entrees.flatten() {
                let nom = entree.file_name().to_string_lossy().into_owned();
                let ecrit = nom.len() == 7
                    && nom[..3].chars().all(|chiffre| chiffre.is_ascii_digit())
                    && (nom.ends_with(".mp4") || nom.ends_with(".wav"));
                let provisoire = nom.starts_with('.') && (nom.ends_with(".tmp.mp4") || nom.ends_with(".tmp.wav"));
                if ecrit || provisoire {
                    let _ = fs::remove_file(entree.path());
                }
            }
        }
        let _ = fs::remove_dir(&travail);
    }

    /// Chaque bobine dont le dossier dit de quoi ses fichiers sont faits, et celles qu'un arrêt a laissées en
    /// attente : chacune refaite là où elle ne correspond plus (l'export ne fait que cela), en fond, l'une après l'autre.
    pub fn verifier(self: &Arc<Self>) {
        self.lire_dossiers();
        {
            let mut etat = self.verrou();
            if etat.fermee {
                return;
            }
            let mut a_voir: Vec<(String, String)> = etat
                .manifestes
                .iter()
                .map(|(id, manifeste)| (id.clone(), manifeste.project.clone()))
                .collect();
            a_voir.extend(etat.en_attente.iter().map(|(id, projet)| (id.clone(), projet.clone())));
            for (id, projet) in a_voir {
                let courante = etat.courante.as_ref().is_some_and(|(courante, _)| *courante == id);
                let suivie = etat.bobines.entry(id.clone()).or_insert_with(|| Suivie {
                    projet: projet.clone(),
                    etat: EtatBobine::Repos,
                    erreur: String::new(),
                    demande: 0,
                    attend_son_delai: false,
                });
                if suivie.attend_son_delai || courante {
                    continue;
                }
                suivie.etat = EtatBobine::Attente;
                if !etat.file.contains(&id) {
                    etat.file.push_back(id);
                }
            }
        }
        self.pomper();
    }

    /// Arrête ce qui s'écrit (ses fichiers provisoires partent avec) ; ce qui attendait est fait au prochain lancement.
    pub async fn fermer(&self) {
        let courante = {
            let mut etat = self.verrou();
            etat.fermee = true;
            etat.file.clear();
            etat.courante.as_ref().map(|(_, annulation)| annulation.clone())
        };
        if let Some(annulation) = courante {
            annulation.annuler();
        }
        self.calme().await;
    }

    /// Une fois que rien ne s'écrit.
    pub async fn calme(&self) {
        loop {
            let attendu = self.fin.notified();
            tokio::pin!(attendu);
            attendu.as_mut().enable();
            if !self.verrou().tourne {
                return;
            }
            attendu.await;
        }
    }

    fn pomper(self: &Arc<Self>) {
        let id = {
            let mut etat = self.verrou();
            if etat.fermee || etat.tourne {
                return;
            }
            let Some(id) = etat.file.pop_front() else { return };
            etat.tourne = true;
            id
        };
        let moi = self.clone();
        tokio::spawn(async move {
            moi.tourner(id).await;
            moi.verrou().tourne = false;
            moi.fin.notify_waiters();
            moi.pomper();
        });
    }

    async fn tourner(self: &Arc<Self>, id: String) {
        // Une création d'abord : redemandé dans un moment.
        while self.monde.occupe() {
            if self.verrou().fermee {
                return;
            }
            tokio::time::sleep(self.delais.regard).await;
        }
        let place = match self
            .file
            .prendre(
                Demande::new(Genre::ExportBobine, &[(Lieu::Encodage, Acces::Seul)], true),
                Politique::Attendre,
            )
            .await
        {
            Ok(place) => place,
            Err(_) => return,
        };
        let annulation = place.annulation().clone();
        {
            let mut etat = self.verrou();
            if etat.fermee {
                return;
            }
            etat.courante = Some((id.clone(), annulation.clone()));
            etat.cedee = false;
            if let Some(suivie) = etat.bobines.get_mut(&id) {
                suivie.etat = EtatBobine::EnCours;
            }
        }
        // Une création qui commence entre-temps : ceci s'arrête, et reprend une fois qu'elle est finie.
        let regard = {
            let moi = self.clone();
            let annulation = annulation.clone();
            tokio::spawn(async move {
                loop {
                    tokio::time::sleep(moi.delais.regard).await;
                    if annulation.est_annulee() {
                        return;
                    }
                    if moi.monde.occupe() {
                        moi.verrou().cedee = true;
                        annulation.annuler();
                        return;
                    }
                }
            })
        };
        let fait = self.exporter_une(&id, &annulation).await;
        regard.abort();
        drop(place);
        let retiree = {
            let mut etat = self.verrou();
            etat.courante = None;
            let fermee = etat.fermee;
            let cedee = etat.cedee;
            let reprise =
                etat.bobines.get(&id).is_some_and(|suivie| suivie.attend_son_delai) || etat.file.contains(&id);
            match fait {
                Ok(()) => {
                    if let Some(suivie) = etat.bobines.get_mut(&id) {
                        suivie.etat = if reprise {
                            EtatBobine::Attente
                        } else {
                            EtatBobine::Repos
                        };
                        suivie.erreur.clear();
                    }
                    !reprise && etat.en_attente.remove(&id).is_some()
                }
                Err(_) if annulation.est_annulee() => {
                    if !fermee {
                        if cedee && !reprise {
                            etat.file.push_front(id.clone());
                        }
                        if let Some(suivie) = etat.bobines.get_mut(&id) {
                            suivie.etat = EtatBobine::Attente;
                        }
                    }
                    false
                }
                Err(probleme) => {
                    tracing::warn!("fichiers de la bobine : {probleme}");
                    if let Some(suivie) = etat.bobines.get_mut(&id) {
                        suivie.etat = EtatBobine::Echec;
                        suivie.erreur = if probleme.code == Code::ErreurInattendue {
                            Probleme::new(Code::BobineFichiersNonEcrits).texte()
                        } else {
                            probleme.texte()
                        };
                    }
                    false
                }
            }
        };
        if retiree {
            self.garder_attente();
        }
    }

    async fn exporter_une(&self, id: &str, annulation: &Annulation) -> Result<(), Probleme> {
        let mut projet = self
            .verrou()
            .bobines
            .get(id)
            .map_or_else(|| "inbox".to_owned(), |suivie| suivie.projet.clone());
        let bobine = match self.monde.bobine(&projet, id).await? {
            Some(bobine) => bobine,
            // Plus là (dans la corbeille) : ses fichiers restent tels quels. Un projet qui part donne ses bobines à
            // « Sans projet ».
            None if projet == "inbox" => return Ok(()),
            None => match self.monde.bobine("inbox", id).await? {
                Some(bobine) => {
                    projet = "inbox".to_owned();
                    if let Some(suivie) = self.verrou().bobines.get_mut(id) {
                        suivie.projet = projet.clone();
                    }
                    bobine
                }
                None => return Ok(()),
            },
        };
        self.lire_dossiers();
        if annulation.est_annulee() {
            return Err(Probleme::new(Code::TravailArrete));
        }
        let avant = self.verrou().manifestes.get(id).cloned();
        let mut place = PlaceDeBobine {
            bobines: self,
            id: id.to_owned(),
            nom: bobine.nom.clone(),
        };
        let Exporte { erreurs, .. } = exporter_bobine(
            &bobine,
            &projet,
            avant,
            &self.sorties,
            &mut place,
            &self.monde.descriptions(&projet),
            &self.monde.fichiers(&projet),
            self.monde.ecriture(),
            self.monde.filigrane(),
            annulation,
        )
        .await?;
        match erreurs.into_iter().next() {
            Some(premiere) => Err(premiere),
            None => Ok(()),
        }
    }
}

/// Le dossier d'une bobine et son manifeste, tenus par `Bobines`.
struct PlaceDeBobine<'a, M: Monde> {
    bobines: &'a Bobines<M>,
    id: String,
    nom: String,
}

fn existe(chemin: &Path) -> bool {
    fs::symlink_metadata(chemin).is_ok()
}

fn meme(a: &str, b: &str) -> bool {
    a.to_lowercase() == b.to_lowercase()
}

impl<M: Monde> Place for PlaceDeBobine<'_, M> {
    /// Le dossier de la bobine maintenant : le sien tant que son nom dit la bobine (« Le renard », « Le renard 2 ») ;
    /// renommé avec elle quand elle a été renommée, au premier nom qu'aucun dossier n'a ; fait la première fois. Un
    /// dossier tenu par un autre programme reste où il est (renommé à un changement suivant).
    async fn dossier(&mut self) -> Result<String, Probleme> {
        let racine = self.bobines.sorties.join("bobines");
        let base = dossier_de_bobine(&self.nom);
        let actuel = self.bobines.verrou().dossiers.get(&self.id).cloned();
        let nomme = |dossier: &str| {
            meme(dossier, &base)
                || dossier
                    .to_lowercase()
                    .strip_prefix(&format!("{} ", base.to_lowercase()))
                    .is_some_and(|reste| (1..=2).contains(&reste.len()) && reste.chars().all(|c| c.is_ascii_digit()))
        };
        let garde = actuel.as_ref().filter(|actuel| existe(&racine.join(actuel)));
        if let Some(actuel) = garde
            && nomme(actuel)
        {
            return Ok(actuel.clone());
        }
        fs::create_dir_all(&racine).map_err(Probleme::interne)?;
        for compte in 1..100 {
            let dossier = if compte == 1 {
                base.clone()
            } else {
                format!("{base} {compte}")
            };
            if existe(&racine.join(&dossier)) {
                continue;
            }
            match garde {
                Some(actuel) => {
                    if moodix_core::fichiers::renommer_avec_reessai(
                        &racine.join(actuel),
                        &racine.join(&dossier),
                        moodix_core::fichiers::ESSAIS_DONNEES,
                    )
                    .is_err()
                    {
                        return Ok(actuel.clone());
                    }
                }
                None => fs::create_dir(racine.join(&dossier)).map_err(Probleme::interne)?,
            }
            self.bobines.verrou().dossiers.insert(self.id.clone(), dossier.clone());
            return Ok(dossier);
        }
        match garde {
            Some(actuel) => Ok(actuel.clone()),
            None => Err(Probleme::new(Code::BobineAucunDossier)),
        }
    }

    async fn garder(&mut self, dossier: &str, manifeste: &Manifeste) -> Result<(), Probleme> {
        let chemin = self.bobines.sorties.join("bobines").join(dossier).join(MANIFESTE);
        let texte = serde_json::to_vec_pretty(manifeste).map_err(Probleme::interne)?;
        moodix_core::fichiers::ecrire_entier_async(chemin, texte)
            .await
            .map_err(Probleme::interne)?;
        let mut etat = self.bobines.verrou();
        etat.dossiers.insert(self.id.clone(), dossier.to_owned());
        etat.manifestes.insert(self.id.clone(), manifeste.clone());
        Ok(())
    }
}

#[cfg(test)]
mod essais;
