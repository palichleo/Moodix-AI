//! Paramètres › Application › Cartes graphiques, dans les moteurs (le `GpuPlanner` de server.mjs et ce qui l'appelle) :
//! le compte de la page (`axolithe_machine::cartes::placement`) avec ce qui le décide ici (les cartes lues une fois, le
//! LLM en usage, les modèles de la génération par défaut, les choix gardés), et ce qui en sort
//! pour chaque moteur : ses variables (`axolithe_machine::affectation`), la carte qu'une création tient dans la file, ce
//! qu'une création laisse où il est.
//!
//! Un ordinateur d'une carte (ou sans) : aucun moteur ne reçoit rien, tout se lance comme avant, à l'octet ; la file
//! prend `Carte(0)`.

use std::collections::HashMap;
use std::sync::{Arc, OnceLock, PoisonError, RwLock, Weak};
use std::time::Duration;

use axolithe_core::file::Genre;
use axolithe_engines::dictee::allure::Voisin;
use axolithe_engines::etat::EtatModele;
use axolithe_engines::llama::occupee::Tenue;
use axolithe_engines::reglages::ConfigLlm;
use axolithe_machine::affectation::creation::Choisie;
use axolithe_machine::affectation::{Entrees, Peripheriques, Plan, Planificateur, a_part};
use axolithe_machine::cartes::{self, AUTO, CarteLue, Ligne, Llm};
use axolithe_models::placement::Memoire;
use axolithe_models::profils::AUTRES;
use axolithe_store::reglages::{self, Cle};
use serde_json::Value;

use crate::etat::{Etat, Interieur};

mod creation;
mod dictee;

/// Le temps laissé à la table des usages : passé trois secondes, la génération est prise ici, comme la page le fait
/// avant de l'avoir lue.
const TABLE: Duration = Duration::from_secs(3);

/// Le côté serveur du bloc des cartes, partagé par les moteurs.
#[derive(Default)]
pub struct Affectation {
    etat: OnceLock<Weak<Interieur>>,
    /// Les cartes lues une fois par session (une carte ne vient ni ne part pendant que l'ordinateur tourne) ; un
    /// relevé raté n'est pas gardé.
    planificateur: RwLock<Option<Arc<Planificateur>>>,
    /// Lues une seule fois même demandées ensemble.
    lecture: tokio::sync::Mutex<()>,
    /// La carte que la création en cours a prise (creation.rs) ; elle ne vaut que pendant une création.
    choisie: RwLock<Option<Choisie>>,
    /// Ce que chaque carte avait de libre quand le modèle de chat s'est ouvert pour la dernière fois.
    libres: RwLock<HashMap<String, f64>>,
    /// La carte où la dictée en Automatique a sa place, relue à chaque dictée (dictee.rs).
    a_la_dictee: RwLock<Option<dictee::Invitee>>,
    /// Pour les essais seulement : la carte du moteur des créations, et la mémoire que les moteurs lisent sur leur
    /// carte, posées (aucun moteur des créations ni nvidia-smi dans les essais).
    #[cfg(debug_assertions)]
    posees: RwLock<(Option<String>, Option<axolithe_engines::llama::carte::EtatCarte>)>,
    /// Pour les essais seulement : la place du disque où le modèle de chat garde ce qu'il a lu.
    #[cfg(debug_assertions)]
    disque: RwLock<Option<axolithe_core::disque::Place>>,
    /// Pour les essais seulement : la mémoire d'une carte à elle.
    #[cfg(debug_assertions)]
    memoires: RwLock<HashMap<String, axolithe_engines::llama::carte::EtatCarte>>,
}

impl Affectation {
    pub fn new() -> Arc<Self> {
        Arc::new(Affectation::default())
    }

    /// Lié à l'état une fois assemblé : les moteurs, faits avant lui, le demandent par ici.
    pub fn lier(&self, etat: &Etat) {
        let _ = self.etat.set(etat.faible());
    }

    fn etat(&self) -> Option<Etat> {
        self.etat.get().and_then(Etat::depuis)
    }

    fn deja_lu(&self) -> Option<Arc<Planificateur>> {
        self.planificateur
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    async fn planificateur(&self, etat: &Etat) -> Arc<Planificateur> {
        if let Some(lu) = self.deja_lu() {
            return lu;
        }
        let _une_lecture = self.lecture.lock().await;
        if let Some(lu) = self.deja_lu() {
            return lu;
        }
        let releve = etat.machine.direct.releve().await;
        // Un relevé raté (nvidia-smi qui n'a pas répondu à temps) n'est pas gardé : le suivant le refera.
        if !releve.definitif {
            return planificateur(&releve.cartes);
        }
        let mut garde = self.planificateur.write().unwrap_or_else(PoisonError::into_inner);
        garde.get_or_insert_with(|| planificateur(&releve.cartes)).clone()
    }

    /// Pour les essais seulement : ces cartes au lieu de celles que nvidia-smi dit.
    #[cfg(debug_assertions)]
    pub fn poser_un_releve(&self, lues: Vec<CarteLue>) {
        *self.planificateur.write().unwrap_or_else(PoisonError::into_inner) = Some(planificateur(&lues));
    }

    /// Pour les essais seulement : la carte du moteur des créations démarré, et ce que les moteurs lisent de la
    /// mémoire de leur carte.
    #[cfg(debug_assertions)]
    pub fn poser_les_moteurs(
        &self,
        generation: Option<String>,
        memoire: Option<axolithe_engines::llama::carte::EtatCarte>,
    ) {
        *self.posees.write().unwrap_or_else(PoisonError::into_inner) = (generation, memoire);
    }

    /// Pour les essais seulement : ce disque au lieu de celui de l'ordinateur qui essaie.
    #[cfg(debug_assertions)]
    pub fn poser_un_disque(&self, place: axolithe_core::disque::Place) {
        *self.disque.write().unwrap_or_else(PoisonError::into_inner) = Some(place);
    }

    /// Pour les essais seulement : la mémoire de cette carte-là.
    #[cfg(debug_assertions)]
    pub fn poser_une_memoire(&self, carte: &str, memoire: axolithe_engines::llama::carte::EtatCarte) {
        let mut memoires = self.memoires.write().unwrap_or_else(PoisonError::into_inner);
        memoires.insert(carte.to_string(), memoire);
    }

    #[cfg(debug_assertions)]
    fn posee(&self, carte: Option<&str>) -> Option<axolithe_engines::llama::carte::EtatCarte> {
        let memoires = self.memoires.read().unwrap_or_else(PoisonError::into_inner);
        let sienne = carte.and_then(|carte| memoires.get(carte).copied());
        sienne.or_else(|| self.posees.read().unwrap_or_else(PoisonError::into_inner).1)
    }

    /// Ce qu'un moteur lit de la mémoire de sa carte (nvidia-smi ; posé dans les essais).
    pub fn lecture_de_carte(self: &Arc<Self>) -> axolithe_engines::llama::carte::LireCarte {
        let systeme = axolithe_engines::llama::carte::carte_systeme();
        #[cfg(debug_assertions)]
        {
            let lui = Arc::downgrade(self);
            Arc::new(move |carte| {
                let posee = lui.upgrade().and_then(|lui| lui.posee(carte.as_deref()));
                match posee {
                    Some(memoire) => Box::pin(async move { Some(memoire) }),
                    None => systeme(carte),
                }
            })
        }
        #[cfg(not(debug_assertions))]
        {
            let _ = self;
            systeme
        }
    }

    /// Ce que le modèle de chat lit de la place du disque (le système ; posé dans les essais).
    pub fn lecture_du_disque(self: &Arc<Self>) -> axolithe_engines::llama::LireDisque {
        #[cfg(debug_assertions)]
        {
            let lui = Arc::downgrade(self);
            Arc::new(move |dossier| {
                let pose = lui.upgrade();
                let pose = pose.and_then(|lui| *lui.disque.read().unwrap_or_else(PoisonError::into_inner));
                pose.map_or_else(|| axolithe_core::disque::place(dossier), Ok)
            })
        }
        #[cfg(not(debug_assertions))]
        {
            let _ = self;
            Arc::new(axolithe_core::disque::place)
        }
    }

    /// Les groupes de cartes qui suffisent au modèle de chat réglé (`Moteur::cartes_qui_suffisent`), pour la page.
    pub async fn suffisants(&self, config: ConfigLlm) -> Option<Vec<Vec<String>>> {
        let etat = self.etat()?;
        let planificateur = self.planificateur(&etat).await;
        qui_suffisent(&etat, &planificateur, config).await
    }

    /// Le compte de maintenant ; rien avant que l'état soit assemblé.
    pub async fn plan(&self) -> Option<(Arc<Planificateur>, Plan)> {
        let etat = self.etat()?;
        let planificateur = self.planificateur(&etat).await;
        let choix = reglages::lire(&etat.base, Cle::Preferences)
            .await
            .ok()
            .flatten()
            .and_then(|preferences| preferences.get("gpus").cloned())
            .unwrap_or(Value::Null);
        let config = super::moteurs::config(&etat).await.ok().unwrap_or_default();
        let local = etat.distants.modele.statut(false).is_none();
        let suffisants = if local {
            qui_suffisent(&etat, &planificateur, config.clone()).await
        } else {
            None
        };
        let llm = Llm {
            place: if local { "local" } else { "cloud" }.into(),
            couches_gpu: f64::from(config.gpu_layers),
            suffisants,
        };
        // La table des usages n'est demandée que quand elle décide quelque chose : deux cartes ou plus, le LLM local
        // en Automatique.
        let table = if planificateur.cartes().len() > 1 && cartes::choix(&choix).llm == AUTO && local {
            tokio::time::timeout(TABLE, super::capacites::la_table_lue(&etat))
                .await
                .ok()
                .and_then(Result::ok)
        } else {
            None
        };
        let entrees = Entrees {
            choix: &choix,
            llm,
            table_generation: &|| table.clone(),
        };
        let plan = planificateur.plan(&entrees);
        Some((planificateur, plan))
    }

    /// Les cartes du modèle de chat qui s'ouvre, comptées sur ce qu'elles ont de libre maintenant : une carte qu'un autre
    /// programme remplit ne lui suffit pas. La réponse vaut jusqu'à la prochaine ouverture.
    pub async fn a_l_ouverture(&self) -> Option<Peripheriques> {
        let etat = self.etat()?;
        // La dictée lui laisse la place avant qu'elle soit comptée.
        etat.moteurs.dictee.s_effacer().await;
        let planificateur = self.planificateur(&etat).await;
        if !planificateur.rien_a_choisir() {
            let lues = planificateur.cartes().iter().map(|carte| async move {
                let lue = self.memoire_de(&carte.id).await?;
                Some((carte.id.clone(), lue.libre))
            });
            let lues = futures_util::future::join_all(lues).await;
            *self.libres.write().unwrap_or_else(PoisonError::into_inner) = lues.into_iter().flatten().collect();
        }
        self.peripheriques(Ligne::Llm).await
    }

    /// Ce avec quoi le moteur de la ligne est lancé (rien : comme avant).
    pub async fn peripheriques(&self, ligne: Ligne) -> Option<Peripheriques> {
        let (planificateur, plan) = self.plan().await?;
        planificateur.peripheriques(&plan, ligne)
    }

    /// Les variables du moteur des créations, et la carte qu'il voit : celle de la création en cours, sinon celle où il
    /// attend la prochaine.
    pub async fn generation(&self) -> (Vec<(String, String)>, Option<String>) {
        if let (Some(choisie), Some(planificateur), Some(plan)) = (self.en_cours(), self.deja_lu(), self.dernier()) {
            return planificateur.generation(&plan, Some(&choisie.carte));
        }
        match self.plan().await {
            Some((planificateur, plan)) => {
                let carte = self.carte_du_moteur(&planificateur, &plan).await;
                planificateur.generation(&plan, carte.as_deref())
            }
            None => (Vec::new(), None),
        }
    }

    /// Le nom de cette carte (rien : la seule), et ce qu'Axolithe y tient en dehors du modèle de chat. Ce qu'une création y
    /// a mis ne se compte pas d'ici : l'infini. La dictée et la voix : leurs fichiers, et autant que `AUTRES` de tampons.
    pub fn tenue(&self, carte: Option<&str>) -> Option<Tenue> {
        let etat = self.etat()?;
        let planificateur = self.deja_lu()?;
        let nom = match (carte, planificateur.cartes()) {
            (Some(id), cartes) => cartes.iter().find(|connue| connue.id == id)?.name.clone(),
            (None, [seule]) => seule.name.clone(),
            (None, _) => return None,
        };
        // Une carte que personne ne nomme est la seule.
        let dessus = |autre: Option<&str>| autre.is_none_or(|autre| carte.is_none_or(|carte| carte == autre));
        let creation = etat.file.vue().iter().any(|vue| vue.genre == Genre::Creation) || etat.createur.garde_la_carte();
        if creation && dessus(self.carte_de_la_generation().as_deref()) {
            return Some(Tenue {
                nom,
                a_axolithe: f64::INFINITY,
            });
        }
        let a_axolithe = [etat.moteurs.dictee.moteur(), etat.moteurs.voix.moteur()]
            .into_iter()
            .filter(|moteur| matches!(moteur.etat_seul(), EtatModele::Loading | EtatModele::Ready))
            .filter_map(|moteur| moteur.pose())
            .filter(|pose| {
                let cartes = pose.cartes.as_deref().unwrap_or_default();
                pose.couches_gpu != 0 && (cartes.is_empty() || cartes.iter().any(|sienne| dessus(Some(sienne))))
            })
            .map(|pose| pose.fichiers as f64 + AUTRES)
            .sum();
        Some(Tenue { nom, a_axolithe })
    }

    /// Ce que nvidia-smi dit de la mémoire de cette carte (posé dans les essais).
    async fn memoire_de(&self, carte: &str) -> Option<axolithe_engines::llama::carte::EtatCarte> {
        #[cfg(debug_assertions)]
        if let Some(posee) = self.posee(Some(carte)) {
            return Some(posee);
        }
        axolithe_engines::llama::carte::carte_systeme()(Some(carte.to_string())).await
    }

    /// La voix tourne sur la carte de la génération ; jamais au processeur par lui (sa propre place en décide).
    pub async fn voix(&self) -> Option<Peripheriques> {
        self.peripheriques(Ligne::Generation).await.filter(|p| !p.cpu)
    }

    /// Le rang d'une carte parmi celles lues (la file la connaît par lui) ; 0 sans elle.
    fn rang(&self, carte: Option<&str>) -> u32 {
        let (Some(carte), Some(planificateur)) = (carte, self.deja_lu()) else {
            return 0;
        };
        planificateur
            .cartes()
            .iter()
            .position(|connue| connue.id == carte)
            .and_then(|rang| u32::try_from(rang).ok())
            .unwrap_or(0)
    }

    /// La carte que le moteur des créations qui tourne a reçue (`cardInUse`) : rien sur un ordinateur d'une carte.
    pub fn carte_de_la_generation(&self) -> Option<String> {
        #[cfg(debug_assertions)]
        if let Some(posee) = self.posees.read().unwrap_or_else(PoisonError::into_inner).0.clone() {
            return Some(posee);
        }
        self.etat()?.moteur_python.moteur().instantane().carte
    }

    fn dernier(&self) -> Option<Plan> {
        self.deja_lu()?.dernier()
    }

    /// La carte habituelle des créations, pour la file : celle de la voix aussi. Une création peut en prendre une autre
    /// (creation.rs).
    pub fn carte_des_creations(&self) -> u32 {
        let plan = self.dernier();
        self.rang(
            plan.as_ref()
                .and_then(|plan| plan.placement.generation.first())
                .map(String::as_str),
        )
    }

    /// Les cartes de la dictée : celles de son moteur s'il tourne, sinon celle où elle a la place.
    fn cartes_de_la_dictee(&self) -> Vec<String> {
        let Some(etat) = self.etat() else {
            return Vec::new();
        };
        // Son moteur seul est lu : la dictée elle-même demande ceci en se tenant.
        let moteur = etat.moteurs.dictee.moteur();
        if matches!(moteur.etat_seul(), EtatModele::Loading | EtatModele::Ready) {
            return moteur.pose().and_then(|pose| pose.cartes).unwrap_or_default();
        }
        self.carte_de_l_invitee().into_iter().collect()
    }

    /// La carte où la dictée se charge, pour la file.
    pub fn carte_de_la_dictee(&self) -> u32 {
        // Pas celle de son moteur : prête au processeur, elle passe sur celle-ci.
        self.rang(self.carte_de_l_invitee().as_deref())
    }

    /// La dictée sur une carte que la génération n'utilise pas : une création l'y laisse, et elle s'y charge pendant
    /// ce temps.
    pub fn dictee_a_part(&self) -> bool {
        self.carte_de_la_generation()
            .is_some_and(|carte| a_part(&self.cartes_de_la_dictee(), &[carte]))
    }

    /// Ce qui travaille pendant qu'on dicte, vu de la dictée : une création, une réponse d'un modèle de cet ordinateur
    /// (celle d'un service ne lui prend rien).
    pub fn voisin_de_la_dictee(&self, file: &axolithe_core::file::File) -> Voisin {
        let Some(etat) = self.etat() else {
            return Voisin::Aucun;
        };
        let en_cours = |voulus: &[Genre]| file.en_cours().iter().any(|(genre, _)| voulus.contains(genre));
        let creation = en_cours(&[Genre::Creation]);
        let reponse = local(&etat) && en_cours(&[Genre::ReponseChat, Genre::DemandeChat]);
        if !creation && !reponse {
            return Voisin::Aucun;
        }
        // Des cartes connues et différentes : à côté. Sans le savoir (un ordinateur d'une carte), c'est la même.
        let siennes = self.cartes_de_la_dictee();
        let du_chat = || {
            etat.moteurs
                .chat
                .pose()
                .and_then(|pose| pose.cartes)
                .unwrap_or_default()
        };
        if (!creation || self.dictee_a_part()) && (!reponse || a_part(&siennes, &du_chat())) {
            Voisin::ACote
        } else {
            Voisin::MemeCarte
        }
    }

    /// La carte que les courbes mesurent, quand il y en a plusieurs : celle de la création en cours, sinon la carte
    /// habituelle des créations (rien : toutes, comme avant).
    pub fn carte_mesuree(&self) -> Option<String> {
        let plan = self.dernier()?;
        if plan.cartes.len() < 2 {
            return None;
        }
        let carte = self
            .en_cours()
            .map(|choisie| choisie.carte)
            .or_else(|| plan.placement.generation.first().cloned())?;
        plan.cartes.iter().any(|connue| connue.id == carte).then_some(carte)
    }

    /// Un autre choix gardé (`applyGpuChoices`) : chaque moteur le prend à son démarrage suivant ; celui des
    /// créations, démarré et sans rien à faire, redémarre aussitôt sur sa carte ; sous une création, une fois
    /// celle-ci finie ; pendant qu'il démarre (sa carte déjà lue), une fois démarré. Un démarrage raté : rien à
    /// faire, le suivant lira le choix.
    pub async fn appliquer(&self) {
        if self.plan().await.is_none() {
            return;
        }
        loop {
            let Some(etat) = self.etat() else { return };
            if etat.arret.est_annulee() {
                return;
            }
            let creation = etat.file.vue().iter().any(|vue| vue.genre == Genre::Creation);
            if !creation && !etat.moteur_python.demarre() {
                etat.moteur_python.changer_de_carte().await;
                return;
            }
            drop(etat);
            tokio::time::sleep(Duration::from_millis(500)).await;
        }
    }
}

fn planificateur(lues: &[CarteLue]) -> Arc<Planificateur> {
    // `CUDA_VISIBLE_DEVICES` mis par l'utilisateur : son choix reste, aucun moteur ne reçoit rien.
    let propre = std::env::var_os("CUDA_VISIBLE_DEVICES").is_some();
    Arc::new(Planificateur::new(cartes::cartes_nommees(lues), propre))
}

async fn qui_suffisent(etat: &Etat, planificateur: &Planificateur, config: ConfigLlm) -> Option<Vec<Vec<String>>> {
    let libres = etat
        .moteurs
        .cartes
        .libres
        .read()
        .unwrap_or_else(PoisonError::into_inner)
        .clone();
    let presentes: Vec<(String, Memoire)> = planificateur
        .cartes()
        .iter()
        .map(|carte| {
            let memoire = Memoire {
                totale: carte.memory,
                libre: libres.get(&carte.id).copied().unwrap_or(carte.memory),
            };
            (carte.id.clone(), memoire)
        })
        .collect();
    // Une seule carte n'a rien à choisir.
    if presentes.len() < 2 || config.model_path.is_empty() {
        return None;
    }
    let moteur = etat.moteurs.chat.clone();
    tokio::task::spawn_blocking(move || moteur.cartes_qui_suffisent(&config, &presentes))
        .await
        .unwrap_or(None)
}

/// Le modèle de chat local est sur d'autres cartes que celle du moteur des créations (`chatApart`) : tout entier, ou
/// avec une part en mémoire vive que la création en cours lui laisse (creation.rs). Faux sur un ordinateur d'une carte :
/// le moteur des créations n'en reçoit aucune.
pub fn chat_a_part(etat: &Etat) -> bool {
    let Some(carte) = etat.moteurs.cartes.carte_de_la_generation() else {
        return false;
    };
    let Some(pose) = etat.moteurs.chat.pose() else {
        return false;
    };
    let laisse = || etat.moteurs.cartes.en_cours().is_some_and(|choisie| choisie.chat_reste);
    local(etat)
        && etat.moteurs.chat.etat_seul() == EtatModele::Ready
        && (pose.entier || laisse())
        && a_part(&pose.cartes.unwrap_or_default(), &[carte])
}

/// Le modèle de chat démarré pendant une création (`startsApart`) : seulement sur d'autres cartes que celle de la
/// génération, et quand son dernier lancement là, réglé comme maintenant, l'y a mis tout entier.
pub async fn demarre_a_part(etat: &Etat, config: &axolithe_engines::reglages::ConfigLlm) -> bool {
    let Some(carte) = etat.moteurs.cartes.carte_de_la_generation() else {
        return false;
    };
    if !local(etat) {
        return false;
    }
    let Some(peripheriques) = etat.moteurs.cartes.peripheriques(Ligne::Llm).await else {
        return false;
    };
    let Some(pose) = etat.moteurs.chat.pose() else {
        return false;
    };
    a_part(&peripheriques.cards, &[carte])
        && pose.entier
        && pose.cle
            == axolithe_engines::llama::cle_placee(
                &config.model_path,
                &config.projector_path,
                config.context_size,
                i64::from(config.gpu_layers),
                Some(&peripheriques.cards),
            )
}

/// Le modèle de chat est celui de cet ordinateur (aucun modèle distant choisi).
/// Une création tient-elle la carte du modèle de chat ? Seulement un modèle local qui n'est pas tout entier sur une
/// autre carte (`chat_a_part`) : un modèle distant, ou à part, répond pendant la création. `payante` : elle se fait chez
/// son service, et ne tient aucune carte d'ici.
pub fn creation_tient_le_chat(creation: bool, payante: bool, local: bool, a_part: bool) -> bool {
    creation && !payante && local && !a_part
}

pub fn local(etat: &Etat) -> bool {
    etat.distants.modele.statut(false).is_none()
}

#[cfg(test)]
mod essais {
    use super::creation_tient_le_chat;

    #[test]
    fn une_creation_ne_tient_le_chat_que_sur_la_carte_d_un_modele_local() {
        // Le modèle local sur la carte de la création : ses réponses attendent la fin de la création.
        assert!(creation_tient_le_chat(true, false, true, false));
        // Tout entier sur une autre carte : il répond pendant la création.
        assert!(!creation_tient_le_chat(true, false, true, true));
        // Un modèle distant : il répond pendant la création.
        assert!(!creation_tient_le_chat(true, false, false, false));
        // Une création payante, chez son service : la carte est libre, il répond.
        assert!(!creation_tient_le_chat(true, true, true, false));
        // Sans création, rien n'attend.
        assert!(!creation_tient_le_chat(false, false, true, false));
    }
}
