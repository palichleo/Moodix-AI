//! Le modèle distant du chat (`lib/chat-model.mjs`, sa part distante) : la connexion utilisée, ce que la barre du
//! chat propose (ses modèles, leurs forces), le choix gardé, et la réponse demandée au bon fournisseur. Un modèle
//! distant n'a rien à charger : il est prêt dès qu'il est choisi, et la carte graphique reste entière pour les
//! créations.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use futures_util::FutureExt;
use futures_util::future::BoxFuture;
use moodix_core::{Annulation, Code, Probleme};
use serde_json::{Map, Value, json};
use uuid::Uuid;

use super::chatgpt::{self, CompteChatGpt, Horloge};
use super::claude::{self, AccesClaude};
use super::compatible::{self, Allegement};
use super::connexions::{AvecCle, CONTEXTE_DISTANT, Connexions, EFFORTS, FOURNISSEURS, hote_de, sur_cette_machine};
use super::{Compte, Demande, Echec, Fournisseur, ModeleOffert, Reponse, openrouter};

/// Combien de temps les modèles qu'un fournisseur liste sont gardés avant de lui redemander.
const LISTES_MS: i64 = 10 * 60_000;
/// Combien de temps la forme la plus légère qu'un service a prise est gardée, avant de réessayer la demande entière.
const ALLEGEMENT_MS: i64 = 15 * 60_000;
/// Un service qu'on choisit a ce temps pour refuser sa clé.
const VERIFIER_LA_CLE: Duration = Duration::from_secs(10);

/// La force proposée d'abord : moyenne quand le modèle la prend, sinon le milieu de sa liste ; aucune s'il n'en prend
/// aucune.
pub fn effort_par_defaut(efforts: &[String]) -> String {
    if efforts.iter().any(|effort| effort == "medium") {
        return "medium".into();
    }
    efforts
        .get(efforts.len().saturating_sub(1) / 2)
        .cloned()
        .unwrap_or_default()
}

#[derive(Default)]
struct Etat {
    connexion: Option<AvecCle>,
    /// Les modèles que chaque connexion a listés, et quand.
    listes: HashMap<Uuid, (i64, Vec<ModeleOffert>)>,
    /// La forme la plus légère qu'un service a prise, par connexion et modèle : son niveau, et quand.
    allegements: HashMap<String, (u8, i64)>,
    /// Le nom sous lequel chaque modèle utilisé a été listé : dit tant que sa liste échoue.
    noms: HashMap<String, String>,
}

/// Le modèle distant du chat et ses fournisseurs.
pub struct ModeleDistant {
    pub connexions: Arc<Connexions>,
    pub chatgpt: Arc<CompteChatGpt>,
    pub claude: AccesClaude,
    maintenant: Horloge,
    etat: Mutex<Etat>,
}

fn cle_de(connexion: &AvecCle) -> String {
    format!("{}|{}", connexion.connexion.id, connexion.connexion.champs.modele)
}

impl ModeleDistant {
    pub fn new(
        connexions: Arc<Connexions>,
        chatgpt: Arc<CompteChatGpt>,
        claude: AccesClaude,
        maintenant: Horloge,
    ) -> Self {
        ModeleDistant {
            connexions,
            chatgpt,
            claude,
            maintenant,
            etat: Mutex::new(Etat::default()),
        }
    }

    fn etat(&self) -> std::sync::MutexGuard<'_, Etat> {
        self.etat.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// La connexion gardée comme celle du chat, lue au lancement (illisible : le modèle local).
    pub async fn charger(&self) {
        let active = self.connexions.active().await.unwrap_or_default();
        self.etat().connexion = active;
    }

    /// La connexion du chat, avec sa clé ; rien : le modèle local.
    pub fn connexion(&self) -> Option<AvecCle> {
        self.etat().connexion.clone()
    }

    /// Le niveau d'allègement gardé pour cette connexion et ce modèle, tant qu'il l'est ; 0 : la demande entière.
    fn niveau(&self, cle: &str) -> u8 {
        let maintenant = (self.maintenant)();
        let mut etat = self.etat();
        match etat.allegements.get(cle) {
            Some((niveau, quand)) if maintenant - quand < ALLEGEMENT_MS => *niveau,
            Some(_) | None => {
                etat.allegements.remove(cle);
                0
            }
        }
    }

    /// La connexion du chat comme la page la montre (jamais sa clé).
    pub fn decrire(&self) -> Option<Value> {
        let connexion = self.connexion()?;
        let champs = &connexion.connexion.champs;
        let fournisseur = FOURNISSEURS.contains(&champs.preset.as_str());
        Some(json!({
            "id": connexion.connexion.id.to_string(),
            "name": champs.nom,
            "kind": if fournisseur { champs.preset.as_str() } else { "api" },
            "preset": champs.preset,
            "host": hote_de(&champs.adresse),
            "model": champs.modele,
            "effort": champs.effort,
            "vision": champs.vision,
            "contextSize": if champs.contexte == 0 { CONTEXTE_DISTANT } else { champs.contexte },
            // Ce qui est écrit quitte cette machine (pas un serveur comme Ollama sur elle).
            "leaves": !sur_cette_machine(&champs.adresse),
            // La force de la réflexion se choisit (la barre du chat).
            "thinking": fournisseur,
        }))
    }

    /// L'état du modèle de chat quand c'est un modèle distant (`occupe` : une réponse en cours) ; rien : le modèle
    /// local.
    pub fn statut(&self, occupe: bool) -> Option<Value> {
        let remote = self.decrire()?;
        let vision = remote.get("vision").cloned().unwrap_or(json!(false));
        Some(json!({ "state": "ready", "vision": vision, "busy": occupe, "logs": [], "error": "", "remote": remote }))
    }

    /// Ce qu'une conversation peut tenir : celui de la connexion.
    pub fn capacite(&self) -> Option<u64> {
        self.connexion()
            .map(|connexion| match connexion.connexion.champs.contexte {
                0 => CONTEXTE_DISTANT,
                contexte => contexte,
            })
    }

    /// Les modèles que la connexion liste, redemandés après un moment.
    async fn modeles_de(
        &self,
        connexion: &AvecCle,
        encore: bool,
        annulation: &Annulation,
    ) -> Result<Vec<ModeleOffert>, Echec> {
        let id = connexion.connexion.id;
        let maintenant = (self.maintenant)();
        if !encore
            && let Some((quand, modeles)) = self.etat().listes.get(&id)
            && maintenant - quand < LISTES_MS
        {
            return Ok(modeles.clone());
        }
        let champs = &connexion.connexion.champs;
        let lus = match champs.preset.as_str() {
            "chatgpt" => self.chatgpt.modeles(annulation).await,
            "claude" => self.claude.modeles(&connexion.cle, annulation).await,
            "openrouter" => openrouter::modeles(connexion, annulation).await,
            _ => compatible::lister(connexion, annulation).await.map(|ids| {
                ids.into_iter()
                    .map(|id| ModeleOffert {
                        nom: id.clone(),
                        id,
                        efforts: Vec::new(),
                        vision: Some(champs.vision),
                        contexte: None,
                    })
                    .collect()
            }),
        };
        match lus {
            Ok(modeles) => {
                self.etat().listes.insert(id, (maintenant, modeles.clone()));
                Ok(modeles)
            }
            Err(echec) => {
                // Son compte ne peut plus servir : les modèles listés avant ne sont plus les siens.
                if echec.compte_perdu() {
                    self.etat().listes.remove(&id);
                }
                Err(echec)
            }
        }
    }

    /// Ce que la barre du chat propose pour le modèle distant : ses modèles, les forces de celui choisi, le choix
    /// gardé. Une liste qui échoue laisse le modèle choisi, avec ce qui l'a arrêtée ; `unusable` : pourquoi le
    /// modèle ne peut plus servir, quand son compte refuse la liste elle-même.
    pub async fn options(&self, encore: bool, annulation: &Annulation) -> Option<Value> {
        let connexion = self.connexion()?;
        let champs = &connexion.connexion.champs;
        let (modeles, erreur, inutilisable) = match self.modeles_de(&connexion, encore, annulation).await {
            Ok(modeles) => (modeles, String::new(), String::new()),
            Err(echec) => {
                let perdu = echec.compte_perdu();
                let dit = match echec {
                    Echec::Arrete => Probleme::new(Code::DistantModelesIllisiblesPourLInstant).texte(),
                    Echec::Dit { probleme, .. } => probleme.texte(),
                };
                let inutilisable = if perdu { dit.clone() } else { String::new() };
                (Vec::new(), dit, inutilisable)
            }
        };
        let cle = cle_de(&connexion);
        let choisi = modeles.iter().find(|modele| modele.id == champs.modele);
        if let Some(choisi) = choisi
            && !choisi.nom.is_empty()
        {
            self.etat().noms.insert(cle.clone(), choisi.nom.clone());
        }
        let efforts = choisi.map(|choisi| choisi.efforts.clone()).unwrap_or_default();
        let ignore = !champs.effort.is_empty() && self.niveau(&cle) >= 2;
        let modeles = if !modeles.is_empty() || champs.modele.is_empty() {
            serde_json::to_value(&modeles).unwrap_or_default()
        } else {
            let nom = self
                .etat()
                .noms
                .get(&cle)
                .cloned()
                .unwrap_or_else(|| champs.modele.clone());
            json!([{ "id": champs.modele, "name": nom, "efforts": [] }])
        };
        Some(json!({
            "preset": champs.preset,
            "model": champs.modele,
            // La force qui part avec le prochain message (celle gardée), jamais une qu'il n'envoie pas.
            "effort": champs.effort,
            "efforts": efforts,
            // Le service a refusé la force avec ce modèle : elle n'est pas envoyée (sa forme la plus légère).
            "ignored": ignore,
            "models": modeles,
            "error": erreur,
            "unusable": inutilisable,
        }))
    }

    /// Le modèle et la force choisis dans la barre du chat, gardés comme le dernier choix de la connexion. La force
    /// suit ce que le nouveau modèle prend ; s'il voit les images et ce qu'il garde en tête aussi. Rien ne change
    /// tant que ses modèles ne se lisent pas.
    pub async fn choisir(&self, modele: Option<&Value>, effort: Option<&Value>) -> Result<Value, Probleme> {
        let connexion = self
            .connexion()
            .ok_or_else(|| Probleme::new(Code::DistantModeleLocalParSaReflexion))?;
        let relue = self.garder_le_choix(connexion, modele, effort).await?;
        self.etat().connexion = Some(relue);
        Ok(self.options(false, &Annulation::new()).await.unwrap_or(Value::Null))
    }

    /// Un modèle d'une autre connexion : pris avec elle, ou rien ne change. Rend ce que la barre du chat propose, et si
    /// le modèle local quitte la carte.
    pub async fn choisir_ailleurs(&self, id: Uuid, modele: Option<&Value>) -> Result<(Value, bool), Probleme> {
        let connexion = self.connexions.une(id).await?;
        let relue = self.garder_le_choix(connexion, modele, None).await?;
        let liberer = self.utiliser(Some(id)).await?;
        self.etat().connexion = Some(relue);
        let options = self.options(false, &Annulation::new()).await.unwrap_or(Value::Null);
        Ok((options, liberer))
    }

    /// Le dernier choix de cette connexion, qui n'est gardé que si ses modèles se lisent et le proposent.
    async fn garder_le_choix(
        &self,
        connexion: AvecCle,
        modele: Option<&Value>,
        effort: Option<&Value>,
    ) -> Result<AvecCle, Probleme> {
        let annulation = Annulation::new();
        let modeles = self.modeles_de(&connexion, false, &annulation).await.map_err(|echec| {
            Probleme::new(Code::DistantModelesIllisibles).avec("detail", format!(" ({})", echec.probleme().texte()))
        })?;
        let champs = &connexion.connexion.champs;
        let suivant = match modele {
            None => Some(champs.modele.clone()),
            Some(Value::String(modele)) => Some(modele.clone()),
            Some(_) => None,
        };
        let trouve = suivant
            .as_ref()
            .and_then(|suivant| modeles.iter().find(|modele| &modele.id == suivant));
        if modele.is_some() && trouve.is_none() {
            return Err(Probleme::new(Code::DistantModeleNonPropose));
        }
        let efforts = trouve.map(|trouve| trouve.efforts.clone()).unwrap_or_default();
        let voulu = match effort {
            None => champs.effort.clone(),
            Some(Value::String(effort)) => effort.clone(),
            Some(_) => return Err(Probleme::new(Code::DistantEffortNonPropose)),
        };
        if effort.is_some() && !voulu.is_empty() && !efforts.contains(&voulu) {
            return Err(Probleme::new(Code::DistantEffortNonPropose));
        }
        let suivant = suivant.unwrap_or_default();
        let mut saisie: Map<String, Value> = connexion.connexion.json();
        saisie.insert("model".into(), json!(suivant));
        let effort_garde = if efforts.contains(&voulu) {
            voulu
        } else {
            effort_par_defaut(&efforts)
        };
        saisie.insert("effort".into(), json!(effort_garde));
        // Un fournisseur de la liste sait si son modèle voit les images ; un autre service, sa case.
        let vision = match trouve {
            Some(trouve) if FOURNISSEURS.contains(&champs.preset.as_str()) => trouve.vision != Some(false),
            Some(_) | None => champs.vision,
        };
        saisie.insert("vision".into(), json!(vision));
        // Ce que le modèle garde en tête, quand son fournisseur le dit (la jauge du contexte).
        let contexte = trouve
            .and_then(|trouve| trouve.contexte)
            .filter(|contexte| (2048..=4_194_304).contains(contexte))
            .unwrap_or(champs.contexte);
        saisie.insert("contextSize".into(), json!(contexte));
        self.connexions.garder(&Value::Object(saisie)).await?;
        let relue = self.connexions.une(connexion.connexion.id).await?;
        // Une force choisie : envoyée avec la demande entière, quoi que ce service ait refusé avant.
        if effort.is_some() {
            self.etat().allegements.remove(&cle_de(&relue));
        }
        Ok(relue)
    }

    /// Le chat répondu désormais par la connexion `id`, ou par le modèle local (rien). Rend vrai quand un modèle
    /// distant est choisi alors que le local répondait : il quitte la carte.
    pub async fn utiliser(&self, id: Option<Uuid>) -> Result<bool, Probleme> {
        let avant = self.connexion();
        if id == avant.as_ref().map(|connexion| connexion.connexion.id) {
            return Ok(false);
        }
        let suivante = match id {
            Some(id) => Some(self.connexions.une(id).await?),
            None => None,
        };
        self.connexions.choisir_active(id).await?;
        let quitte_le_local = suivante.is_some() && avant.is_none();
        self.etat().connexion = suivante;
        Ok(quitte_le_local)
    }

    /// Comme `utiliser`, pour un service choisi dans les Paramètres : s'il refuse sa clé, il le dit là, et le chat garde son
    /// modèle. Éteint, lent, ou sans liste de modèles, il est choisi quand même : rien ne dit qu'il ne répondra pas.
    pub async fn utiliser_si_sa_cle_vaut(&self, id: Uuid) -> Result<bool, Probleme> {
        let connexion = self.connexions.une(id).await?;
        let annulation = Annulation::new();
        let listes = self.modeles_de(&connexion, true, &annulation);
        if let Ok(Err(echec)) = tokio::time::timeout(VERIFIER_LA_CLE, listes).await {
            let probleme = echec.probleme();
            if probleme.code == Code::DistantCleRefusee {
                return Err(probleme);
            }
        }
        self.utiliser(Some(id)).await
    }

    /// Une connexion enregistrée à nouveau : son nouveau modèle, sa nouvelle adresse ou sa nouvelle clé tout de
    /// suite, si c'est celle du chat.
    pub async fn changee(&self, id: Uuid) -> Result<(), Probleme> {
        self.etat().listes.remove(&id);
        let utilisee = self.connexion().is_some_and(|connexion| connexion.connexion.id == id);
        if utilisee {
            let relue = self.connexions.une(id).await?;
            self.etat().connexion = Some(relue);
        }
        Ok(())
    }

    /// Une connexion retirée : le chat revient au modèle local si c'était elle.
    pub fn oubliee(&self, id: Uuid) {
        let mut etat = self.etat();
        if etat
            .connexion
            .as_ref()
            .is_some_and(|connexion| connexion.connexion.id == id)
        {
            etat.connexion = None;
        }
    }

    /// La force la plus faible que le modèle choisi prend, d'après sa liste ; aucune quand elle n'est pas connue.
    fn rapide(&self, connexion: &AvecCle) -> String {
        let etat = self.etat();
        let efforts = etat
            .listes
            .get(&connexion.connexion.id)
            .and_then(|(_, modeles)| {
                modeles
                    .iter()
                    .find(|modele| modele.id == connexion.connexion.champs.modele)
            })
            .map(|modele| modele.efforts.clone())
            .unwrap_or_default();
        EFFORTS
            .iter()
            .find(|niveau| efforts.iter().any(|effort| effort == *niveau))
            .map(|niveau| niveau.to_string())
            .unwrap_or_default()
    }

    /// Demande au modèle distant du chat. Un refus du compte (abonnement fini depuis la liste) fait relire ses
    /// modèles à la prochaine lecture des options, qui dit pourquoi il ne peut plus servir.
    pub async fn demander(&self, demande: Demande) -> Result<Reponse, Echec> {
        let Some(connexion) = self.connexion() else {
            return Err(Echec::dit(Probleme::new(Code::DistantAucunModele)));
        };
        let champs = &connexion.connexion.champs;
        let rapide = self.rapide(&connexion);
        let reponse = match champs.preset.as_str() {
            "chatgpt" => {
                let reglage = chatgpt::Reglage {
                    modele: champs.modele.clone(),
                    effort: champs.effort.clone(),
                    rapide,
                };
                self.chatgpt
                    .repondre(&demande.corps, &reglage, demande.breve, &demande.annulation)
                    .await
            }
            "claude" => {
                let reglage = claude::Reglage {
                    modele: champs.modele.clone(),
                    effort: champs.effort.clone(),
                    rapide,
                };
                self.claude
                    .repondre(
                        &demande.corps,
                        &connexion.cle,
                        &reglage,
                        demande.breve,
                        &demande.annulation,
                    )
                    .await
            }
            _ => {
                // La forme la plus légère qu'un service a prise avec ce modèle est gardée : la refusée n'est pas
                // renvoyée. Pas d'une demande brève : un service qui refuse sa limite n'aurait plus la force de la
                // conversation.
                let cle = cle_de(&connexion);
                let niveau = self.niveau(&cle);
                let breve = demande.breve;
                let retenir = move |niveau: u8| {
                    if !breve {
                        let maintenant = (self.maintenant)();
                        self.etat().allegements.insert(cle, (niveau, maintenant));
                    }
                };
                compatible::demander(
                    &connexion,
                    &demande.corps,
                    demande.breve,
                    Allegement {
                        niveau,
                        retenir: Box::new(retenir),
                    },
                    &demande.annulation,
                    None,
                )
                .await
            }
        };
        if let Err(echec) = &reponse
            && echec.compte_perdu()
        {
            self.etat().listes.remove(&connexion.connexion.id);
        }
        reponse
    }
}

impl Fournisseur for ModeleDistant {
    fn modeles<'a>(&'a self, annulation: &'a Annulation) -> BoxFuture<'a, Result<Vec<ModeleOffert>, Echec>> {
        async move {
            match self.connexion() {
                Some(connexion) => self.modeles_de(&connexion, false, annulation).await,
                None => Ok(Vec::new()),
            }
        }
        .boxed()
    }

    fn repondre(&self, demande: Demande) -> BoxFuture<'_, Result<Reponse, Echec>> {
        self.demander(demande).boxed()
    }

    /// Un service n'a pas de route pour compter : la longueur de ce qui est envoyé, puis l'usage qu'il donne.
    fn compter<'a>(&'a self, corps: &'a Value) -> BoxFuture<'a, Result<Compte, Echec>> {
        async move { Ok(compatible::estimer(corps)) }.boxed()
    }

    fn voit_les_images(&self) -> bool {
        self.connexion()
            .is_some_and(|connexion| connexion.connexion.champs.vision)
    }
}

/// Ce que l'éditeur tient, enregistré ou non, avec sa clé gardée quand aucune n'est écrite (et seulement vers le
/// serveur pour lequel elle a été donnée) : pour « Tester la connexion » et la liste de ses modèles.
pub async fn brouillon(connexions: &Connexions, saisie: &Value, pour_lister: bool) -> Result<AvecCle, Probleme> {
    let mut sans_cle = match saisie {
        Value::Object(objet) => objet.clone(),
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) => Map::new(),
    };
    sans_cle.shift_remove("key");
    if pour_lister {
        let modele = sans_cle.get("model").filter(|modele| super::js::vrai(modele)).cloned();
        sans_cle.insert("model".into(), modele.unwrap_or(json!("-")));
    }
    let (_, champs) = super::connexions::connexion_de(&Value::Object(sans_cle))?;
    let gardee = match saisie.get("id").and_then(Value::as_str) {
        Some(id) => match super::connexions::id_donne(Some(&json!(id))) {
            Ok(id) => connexions.une(id).await.ok(),
            Err(_) => None,
        },
        None => None,
    };
    let meme_hote = gardee
        .as_ref()
        .is_some_and(|gardee| hote_de(&gardee.connexion.champs.adresse) == hote_de(&champs.adresse));
    let cle = match saisie.get("key") {
        Some(Value::String(cle)) if !cle.is_empty() => super::connexions::cle_d_api(Some(&json!(cle)))?,
        Some(_) | None => match (&gardee, meme_hote) {
            (Some(gardee), true) => gardee.cle.clone(),
            _ => String::new(),
        },
    };
    Ok(AvecCle {
        connexion: super::connexions::Connexion {
            id: gardee.map(|gardee| gardee.connexion.id).unwrap_or_else(Uuid::nil),
            champs,
        },
        cle,
    })
}
