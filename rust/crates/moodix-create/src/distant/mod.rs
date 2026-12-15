//! Les créations cloud de bout en bout (lib/cloud/) :
//! - un interrupteur par compte, « Créer des images, des vidéos et des sons », ÉTEINT par défaut : sans lui, aucun
//!   modèle cloud n'apparaît nulle part ; la première fois, l'accord du compte (payant, une vidéo lancée ne s'arrête
//!   plus, ce qui part et où, 18 ans, plafond) est exigé ;
//! - le prix estimé depuis le catalogue, avant la proposition ; un modèle dont le prix n'est pas publié avant n'est
//!   jamais proposé ;
//! - l'accord à CHAQUE création, images comprises : une création cloud n'est envoyée qu'avec le jeton de sa
//!   proposition et un accord lié à cette demande et à ce prix, au clic « once » de l'utilisateur. Aucun réglage ne
//!   le lève ;
//! - le plafond local du compte (10, 25, 50 $ ou aucun), tenu par le registre et vérifié avant l'envoi ;
//! - la demande notée au registre AVANT de partir, son issue après ; une coupure entre les deux la laisse « à
//!   vérifier » (dite dans Paramètres › Cloud, « Retrouver » la relit chez le service), jamais renvoyée d'elle-même ;
//! - l'envoi, le suivi, la récupération du fichier, la prise rangée dans les Archives comme une prise locale, sa fiche
//!   disant le modèle, le compte et le prix ; les erreurs du service dites en français ;
//! - une création à la fois, cloud compris : la même place de la file de travail que les créations locales.
//!
//! Rien n'est essayé avec une vraie clé : les essais le font contre de faux services sur 127.0.0.1.

pub mod creation;
pub mod modele;
pub mod nombres;
pub mod openrouter;
pub mod perdues;
pub mod registre;
pub mod runware;
pub mod service;
pub mod studio;
pub mod table;

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use moodix_core::coffre::Coffre;
use moodix_core::file::File;
use moodix_core::{Code, Probleme};
use moodix_store::Base;
use moodix_store::prises::Session;
use moodix_store::reglages::{self, Cle};
use serde_json::{Map, Value, json};
use tokio::sync::watch;

use self::creation::{Proposition, Sources, Travail};
use self::modele::{Compte, Demande, Estimation, Media, ModeleDistant, SourceDeCle};
use self::nombres::dollars;
use self::table::{Entree, Route};

/// Le dossier des fichiers téléchargés à mesure, dans celui des créations (le même disque : un renommage les range).
pub const DOSSIER_DES_TELECHARGEMENTS: &str = ".cloud";
/// Les plafonds qu'on peut choisir (`null` : aucun).
pub const PLAFONDS: [Option<f64>; 4] = [Some(10.0), Some(25.0), Some(50.0), None];
/// Un catalogue vide (service injoignable) est gardé une minute : on ne retente pas le réseau à chaque requête.
const VIDE_GARDE: Duration = Duration::from_secs(60);
/// Le prix d'un modèle que son catalogue ne donne qu'une fois ajouté (Runware lit alors son schéma).
pub const PRIX_NON_LU: &str = "Prix lu à l’ajout";
pub const PRIX_APRES: &str = "Prix connu seulement après la création";
pub const PRIX_INCONNU: &str = "Prix inconnu avant la création : jamais proposé";

/// Ce que l'accord du compte dit avant d'activer les créations.
pub const ACCORD: [&str; 5] = [
    "Chaque création est payée par ce compte : son prix est montré, puis votre accord est demandé, à chaque fois.",
    "Une vidéo lancée ne peut plus être arrêtée : elle sera payée, même si Moodix cesse de la suivre.",
    "Le prompt et les images données partent chez ce service, puis chez le fabricant du modèle.",
    "Il faut avoir 18 ans.",
    "Un plafond de dépenses par mois, tenu par Moodix pour les créations.",
];

/// Les adresses des services ; réglées vers un faux service local seulement en mise au point (`moodix-net`).
#[derive(Debug, Clone, Default)]
pub struct Adresses {
    pub openrouter: Option<String>,
    pub runware: Option<String>,
    pub runware_catalogue: Option<String>,
}

impl Adresses {
    /// Celles du lancement : les vraies, ou le faux fournisseur de la mise au point (`MOODIX_FOURNISSEURS`), chaque
    /// service sous son chemin : OpenRouter comme pour le chat (`/openrouter/api/v1`), Runware sous `/runware`.
    pub fn du_lancement() -> Adresses {
        moodix_net::service::faux_fournisseur()
            .map(|base| Adresses::du_faux(&base))
            .unwrap_or_default()
    }

    /// Le faux fournisseur à `base` (`http://127.0.0.1:<port>`).
    pub fn du_faux(base: &str) -> Adresses {
        Adresses {
            openrouter: Some(format!("{base}/openrouter/api/v1")),
            runware: Some(format!("{base}/runware/v1")),
            runware_catalogue: Some(format!("{base}/runware/docs/models")),
        }
    }

    pub fn base(&self, compte: Compte) -> String {
        match compte {
            Compte::OpenRouter => self.openrouter.clone().unwrap_or_else(|| openrouter::BASE.into()),
            Compte::Runware => self.runware.clone().unwrap_or_else(|| runware::BASE.into()),
        }
    }

    pub fn catalogue(&self, compte: Compte) -> String {
        match compte {
            Compte::OpenRouter => self.base(compte),
            Compte::Runware => self
                .runware_catalogue
                .clone()
                .unwrap_or_else(|| runware::CATALOGUE.into()),
        }
    }
}

/// Une étape d'une création envoyée, pour les essais qui coupent le programme entre deux.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Etape {
    /// La ligne du registre écrite, rien d'envoyé.
    LigneEcrite,
    /// Le service a répondu à l'envoi.
    Envoyee,
    /// Son travail noté au registre.
    TravailNote,
    /// Le résultat reçu, pas encore rangé.
    Recue,
    /// La prise rangée, son issue pas encore au registre.
    PriseRangee,
}

pub type Coupure = Arc<dyn Fn(Etape) + Send + Sync>;

pub struct Options {
    pub adresses: Adresses,
    /// Le temps entre deux relectures d'un travail (10 s).
    pub suivi: Duration,
    /// Le temps au bout duquel un travail suivi est dit perdu (45 min).
    pub limite_suivi: Duration,
    /// Le temps qu'un catalogue lu est gardé (une heure).
    pub catalogue_garde: Duration,
    /// La version du programme, écrite dans la fiche des prises.
    pub version: String,
    /// Les essais : appelée à chaque étape d'une création envoyée.
    pub coupure: Option<Coupure>,
    /// L'heure (ms depuis 1970) : les essais la donnent.
    pub horloge: Option<Arc<dyn Fn() -> i64 + Send + Sync>>,
}

impl Default for Options {
    fn default() -> Options {
        Options {
            adresses: Adresses::default(),
            suivi: Duration::from_secs(10),
            limite_suivi: Duration::from_secs(45 * 60),
            catalogue_garde: Duration::from_secs(60 * 60),
            version: moodix_core::VERSION.into(),
            coupure: None,
            horloge: None,
        }
    }
}

type Modeles = Arc<Vec<ModeleDistant>>;

struct Garde {
    le: Instant,
    modeles: Modeles,
}

#[derive(Default)]
struct Etat {
    catalogues: HashMap<String, Garde>,
    lectures: HashMap<String, watch::Receiver<Option<Modeles>>>,
    /// Un catalogue pas encore gardé quand la table a été rendue sans attendre.
    incomplet: bool,
    propositions: HashMap<String, Proposition>,
    travail: Option<Travail>,
    /// Les lignes du registre écrites par ce lancement-ci : une création suivie maintenant n'est pas perdue de vue.
    miennes: HashSet<String>,
    /// Celles qu'un « Retrouver » lit en ce moment.
    cherchees: HashSet<String>,
}

/// Les créations cloud : une par serveur.
pub struct Distant {
    base: Base,
    session: Arc<Session>,
    coffre: Arc<dyn Coffre>,
    file: Arc<File>,
    /// Le dossier des créations.
    sorties: PathBuf,
    options: Options,
    sources: Mutex<Option<Arc<dyn Sources>>>,
    etat: Mutex<Etat>,
}

/// Les réglages des comptes (`cloud-settings.json`).
#[derive(Debug, Clone, Default)]
pub struct Reglages {
    pub comptes: Map<String, Value>,
    pub via: Map<String, Value>,
}

impl Reglages {
    pub fn compte(&self, compte: Compte) -> Map<String, Value> {
        self.comptes
            .get(compte.id())
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default()
    }

    pub fn cree(&self, compte: Compte) -> bool {
        vrai(self.compte(compte).get("creations"))
    }

    /// Le plafond du compte, s'il en a un.
    pub fn plafond(&self, compte: Compte) -> Option<f64> {
        self.compte(compte).get("cap").and_then(Value::as_f64)
    }
}

/// Une valeur JSON vraie au sens de JavaScript.
pub fn vrai(valeur: Option<&Value>) -> bool {
    match valeur {
        None | Some(Value::Null) => false,
        Some(Value::Bool(vrai)) => *vrai,
        Some(Value::Number(nombre)) => nombre.as_f64().is_some_and(|nombre| nombre != 0.0 && !nombre.is_nan()),
        Some(Value::String(texte)) => !texte.is_empty(),
        Some(Value::Array(_) | Value::Object(_)) => true,
    }
}

/// Un plafond demandé, lu comme l'ancien serveur (`capOf`) : `null`, absent ou « none » : aucun ; sinon un nombre.
fn plafond_de(valeur: &Value) -> Result<Option<f64>, Probleme> {
    let lu = match valeur {
        Value::Null => return Ok(None),
        Value::String(texte) if texte == "none" => return Ok(None),
        Value::String(texte) => {
            let net = texte.trim();
            if net.is_empty() {
                Some(0.0)
            } else {
                net.parse::<f64>().ok()
            }
        }
        Value::Number(nombre) => nombre.as_f64(),
        Value::Bool(vrai) => Some(if *vrai { 1.0 } else { 0.0 }),
        Value::Array(_) | Value::Object(_) => None,
    };
    match lu {
        Some(plafond) if PLAFONDS.contains(&Some(plafond)) => Ok(Some(plafond)),
        Some(_) | None => Err(Probleme::new(Code::CloudPlafondInvalide)),
    }
}

fn tenir<T>(verrou: &Mutex<T>) -> MutexGuard<'_, T> {
    verrou.lock().unwrap_or_else(PoisonError::into_inner)
}

fn cle_du_catalogue(compte: Compte, detailles: &[String]) -> String {
    let mut tries = detailles.to_vec();
    tries.sort();
    format!("{}|{}", compte.id(), tries.join(","))
}

/// Le compte d'un identifiant, ou « Compte inconnu. ».
pub fn compte_de(id: Option<&Value>) -> Result<Compte, Probleme> {
    id.and_then(Value::as_str)
        .and_then(Compte::depuis)
        .ok_or_else(|| Probleme::new(Code::CloudCompteInconnu))
}

/// La clé d'API telle que collée (`apiKey`) : un texte sans caractère de contrôle, sans « Bearer », sans espace.
fn cle_d_api(valeur: &str) -> Result<String, Probleme> {
    if valeur.encode_utf16().count() > 4096 || valeur.chars().any(|c| c <= '\u{1f}' || c == '\u{7f}') {
        return Err(Probleme::new(Code::CloudCleInvalide));
    }
    let net = moodix_store::js::sans_espaces_autour(valeur);
    let net = match net.get(..6) {
        Some(debut) if debut.eq_ignore_ascii_case("bearer") && net[6..].starts_with(char::is_whitespace) => {
            net[6..].trim_start()
        }
        Some(_) | None => net,
    };
    if net.chars().any(char::is_whitespace) {
        return Err(Probleme::new(Code::CloudCleAvecEspace));
    }
    Ok(net.to_owned())
}

impl Distant {
    pub fn new(
        base: Base,
        session: Arc<Session>,
        coffre: Arc<dyn Coffre>,
        file: Arc<File>,
        sorties: PathBuf,
        options: Options,
    ) -> Arc<Distant> {
        // Ce qu'un lancement d'avant téléchargeait encore quand il s'est arrêté : « Retrouver » le relira.
        let _ = std::fs::remove_dir_all(sorties.join(DOSSIER_DES_TELECHARGEMENTS));
        Arc::new(Distant {
            base,
            session,
            coffre,
            file,
            sorties,
            options,
            sources: Mutex::new(None),
            etat: Mutex::new(Etat::default()),
        })
    }

    /// Où lire les entrées d'une demande (pièces jointes, prises, références) : donné par la conduite des créations.
    pub fn donner_les_sources(&self, sources: Arc<dyn Sources>) {
        *tenir(&self.sources) = Some(sources);
    }

    fn maintenant(&self) -> i64 {
        self.options
            .horloge
            .as_ref()
            .map_or_else(moodix_store::instants::maintenant_ms, |horloge| horloge())
    }

    fn etape(&self, etape: Etape) {
        if let Some(coupure) = &self.options.coupure {
            coupure(etape);
        }
    }

    // ------------------------------------------------------------------ réglages et comptes

    pub async fn reglages(&self) -> Result<Reglages, Probleme> {
        let lus = reglages::lire(&self.base, Cle::Cloud).await?;
        let objet = |cle: &str| {
            lus.as_ref()
                .and_then(|lus| lus.get(cle))
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default()
        };
        Ok(Reglages {
            comptes: objet("accounts"),
            via: objet("via"),
        })
    }

    async fn changer(
        &self,
        change: impl FnOnce(&mut Map<String, Value>, &mut Map<String, Value>) + Send + 'static,
    ) -> Result<(), Probleme> {
        self.base
            .faire(move |connexion| {
                let transaction = connexion.transaction().map_err(Probleme::interne)?;
                let lus = reglages::lire_dans(&transaction, Cle::Cloud)?;
                let mut tout = match lus {
                    Some(Value::Object(tout)) => tout,
                    Some(_) | None => Map::new(),
                };
                let mut comptes = tout
                    .get("accounts")
                    .and_then(Value::as_object)
                    .cloned()
                    .unwrap_or_default();
                let mut via = tout.get("via").and_then(Value::as_object).cloned().unwrap_or_default();
                change(&mut comptes, &mut via);
                tout.insert("version".into(), json!(1));
                tout.insert("accounts".into(), Value::Object(comptes));
                tout.insert("via".into(), Value::Object(via));
                reglages::ecrire_dans(&transaction, Cle::Cloud, Some(&Value::Object(tout)))?;
                transaction.commit().map_err(Probleme::interne)
            })
            .await
    }

    /// La clé d'un compte, pour le serveur seulement ; vide sans clé. Jamais renvoyée à la page.
    pub async fn cle(&self, compte: Compte) -> Result<String, Probleme> {
        let coffre = self.coffre.clone();
        tokio::task::spawn_blocking(move || coffre.lire(compte.cle()))
            .await
            .map_err(Probleme::interne)?
            .map(Option::unwrap_or_default)
    }

    /// Les comptes, comme la page Cloud les montre : jamais une clé, jamais une adresse e-mail.
    pub async fn comptes(&self) -> Result<Vec<Value>, Probleme> {
        let reglages = self.reglages().await?;
        let totaux = registre::totaux(&self.base, self.maintenant()).await?;
        let mut liste = Vec::new();
        for compte in Compte::TOUS {
            let sien = reglages.compte(compte);
            let connecte = !self.cle(compte).await?.is_empty();
            let depense = totaux.compte(compte.id());
            let plafond = sien.get("cap").cloned().unwrap_or(Value::Null);
            let cree = vrai(sien.get("creations")) && connecte;
            let mut sert = Vec::new();
            if compte.source_de_cle() == SourceDeCle::Connexion && connecte {
                sert.push("MOODIX AI");
            }
            if cree {
                sert.push("CRÉATIONS");
            }
            let reste = match plafond.as_f64() {
                Some(plafond) => moodix_store::js::nombre((plafond - depense.mois).max(0.0)),
                None if plafond.is_null() => Value::Null,
                None => Value::Null,
            };
            let (prive, lit, region, docs): (&[&str], &str, &str, &[&str]) = match compte {
                Compte::OpenRouter => (
                    &["training", "visible"],
                    openrouter::LIT,
                    openrouter::REGION,
                    &openrouter::DOCS,
                ),
                Compte::Runware => (&[], runware::LIT, runware::REGION, &runware::DOCS),
            };
            liste.push(json!({
                "id": compte.id(),
                "name": compte.nom(),
                // Où sa clé est : celle de la connexion de chat (OpenRouter), ou une clé collée pour créer.
                "keyFrom": compte.source_de_cle().nom(),
                "connected": connecte,
                "serves": sert,
                "creations": cree,
                "accord": sien.get("accord").cloned().unwrap_or(Value::Null),
                "cap": plafond,
                "spent": depense.json(),
                "spentLabel": {
                    "today": dollars(depense.aujourd_hui),
                    "week": dollars(depense.semaine),
                    "month": dollars(depense.mois),
                },
                "remaining": reste,
                "data": {
                    "training": if sien.get("training") == Some(&json!("allow")) { "allow" } else { "deny" },
                    "visible": sien.get("visible") == Some(&Value::Bool(true)),
                },
                // Les réglages de « Vos données » que ce service connaît.
                "privacy": prive,
                "reads": lit,
                "region": region,
                "tried": false,
                "docs": docs,
            }));
        }
        Ok(liste)
    }

    /// Au moins un compte qui crée : sans lui, rien de cloud nulle part.
    pub async fn cree(&self) -> Result<bool, Probleme> {
        let reglages = self.reglages().await?;
        for compte in Compte::TOUS {
            if reglages.cree(compte) && !self.cle(compte).await?.is_empty() {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// L'interrupteur « Créer des images, des vidéos et des sons ». La première fois, l'accord du compte est exigé :
    /// `{ adult: true, understood: true, cap: 10 | 25 | 50 | null }`.
    pub async fn activer(&self, compte: Compte, allume: bool, accord: Option<&Value>) -> Result<Vec<Value>, Probleme> {
        if allume && self.cle(compte).await?.is_empty() {
            return Err(Probleme::new(Code::CloudConnecterDAbord).avec("compte", compte.nom()));
        }
        let avant = self.reglages().await?.compte(compte);
        let mut donne = None;
        if allume && !vrai(avant.get("accord")) {
            let accord = accord.filter(|accord| {
                accord.get("adult") == Some(&Value::Bool(true)) && accord.get("understood") == Some(&Value::Bool(true))
            });
            let Some(accord) = accord else {
                return Err(Probleme::new(Code::CloudAccordNecessaire));
            };
            // Un plafond choisi : « aucun » se dit (null), il n'est jamais pris d'un plafond oublié.
            let Some(plafond) = accord.get("cap") else {
                return Err(Probleme::new(Code::CloudChoisirPlafond));
            };
            let plafond = plafond_de(plafond)?;
            donne = Some(json!({
                "at": moodix_store::instants::iso(self.maintenant()),
                "cap": plafond.map_or(Value::Null, moodix_store::js::nombre),
            }));
        }
        self.changer(move |comptes, _| {
            let sien = comptes.entry(compte.id()).or_insert_with(|| json!({}));
            if !sien.is_object() {
                *sien = json!({});
            }
            if let Some(sien) = sien.as_object_mut() {
                sien.insert("creations".into(), json!(allume));
                if let Some(donne) = donne {
                    sien.insert("cap".into(), donne["cap"].clone());
                    sien.insert("accord".into(), donne);
                }
            }
        })
        .await?;
        self.comptes().await
    }

    async fn changer_compte(
        &self,
        compte: Compte,
        change: impl FnOnce(&mut Map<String, Value>) + Send + 'static,
    ) -> Result<(), Probleme> {
        self.changer(move |comptes, _| {
            let sien = comptes.entry(compte.id()).or_insert_with(|| json!({}));
            if !sien.is_object() {
                *sien = json!({});
            }
            if let Some(sien) = sien.as_object_mut() {
                change(sien);
            }
        })
        .await
    }

    /// Le plafond ; absent de la demande, il n'est jamais retiré : « aucun » se dit (null).
    pub async fn plafonner(&self, compte: Compte, valeur: Option<&Value>) -> Result<Vec<Value>, Probleme> {
        let Some(valeur) = valeur else {
            return Err(Probleme::new(Code::CloudChoisirPlafond));
        };
        let plafond = plafond_de(valeur)?;
        self.changer_compte(compte, move |sien| {
            sien.insert("cap".into(), plafond.map_or(Value::Null, moodix_store::js::nombre));
        })
        .await?;
        self.comptes().await
    }

    /// « Vos données » : apprendre des images envoyées (refusé par défaut), apparaître dans les classements.
    pub async fn donnees(&self, compte: Compte, demande: &Map<String, Value>) -> Result<Vec<Value>, Probleme> {
        let apprendre = demande.get("training").map(|valeur| valeur == &json!("allow"));
        let visible = demande.get("visible").map(|valeur| valeur == &Value::Bool(true));
        self.changer_compte(compte, move |sien| {
            if let Some(apprendre) = apprendre {
                sien.insert("training".into(), json!(if apprendre { "allow" } else { "deny" }));
            }
            if let Some(visible) = visible {
                sien.insert("visible".into(), json!(visible));
            }
        })
        .await?;
        self.comptes().await
    }

    /// La clé d'un compte qui ne sert qu'à créer ; celle d'OpenRouter se donne par sa connexion de chat. Vide (ou
    /// absente) : retirée, et les créations du compte coupées.
    pub async fn garder_la_cle(&self, compte: Compte, valeur: &Value) -> Result<Vec<Value>, Probleme> {
        if compte.source_de_cle() != SourceDeCle::Propre {
            return Err(Probleme::new(Code::CloudCleDeLaConnexion).avec("compte", compte.nom()));
        }
        let texte = valeur.as_str().unwrap_or_default();
        let cle = if texte.is_empty() {
            String::new()
        } else {
            cle_d_api(texte)?
        };
        let coffre = self.coffre.clone();
        tokio::task::spawn_blocking(move || {
            if cle.is_empty() {
                coffre.effacer(compte.cle())
            } else {
                coffre.ecrire(compte.cle(), &cle)
            }
        })
        .await
        .map_err(Probleme::interne)??;
        if !vrai(Some(valeur)) {
            self.changer_compte(compte, |sien| {
                sien.insert("creations".into(), json!(false));
            })
            .await?;
        }
        self.oublier(compte);
        self.comptes().await
    }

    /// La clé de la connexion de chat d'un compte qui crée (OpenRouter) retirée ou remplacée : ses créations sont
    /// coupées ; l'utilisateur les rallume lui-même. Appelée par les modèles de chat distants quand ils changent sa clé.
    pub async fn cle_changee(&self, compte: Compte) -> Result<(), Probleme> {
        if compte.source_de_cle() != SourceDeCle::Connexion {
            return Ok(());
        }
        self.oublier(compte);
        if !self.reglages().await?.cree(compte) {
            return Ok(());
        }
        self.changer_compte(compte, |sien| {
            sien.insert("creations".into(), json!(false));
        })
        .await
    }

    /// Les catalogues d'un seul compte oubliés, quand sa clé part ou change : les autres restent.
    fn oublier(&self, compte: Compte) {
        let prefixe = format!("{}|", compte.id());
        tenir(&self.etat).catalogues.retain(|cle, _| !cle.starts_with(&prefixe));
    }

    /// Un catalogue en cours de lecture : la table le dit, la page la redemande quand il est lu.
    pub fn lit_des_catalogues(&self) -> bool {
        let etat = tenir(&self.etat);
        !etat.lectures.is_empty() || etat.incomplet
    }

    /// Par quel compte passe un modèle que deux comptes ont.
    pub async fn passer_par(&self, modele: &str, compte: Compte) -> Result<(), Probleme> {
        let modele = modele.to_owned();
        self.changer(move |_, via| {
            via.insert(modele, json!(compte.id()));
        })
        .await
    }

    // ------------------------------------------------------------------ catalogue

    /// Le catalogue d'un compte, relu en direct (gardé une heure) ; `detailles` : à lire en entier. Ce qui est gardé
    /// sert tout de suite ; périmé, il est relu à part (une seule relecture à la fois), sans faire attendre.
    pub async fn catalogue(self: &Arc<Self>, compte: Compte, detailles: &[String], attendre: bool) -> Modeles {
        let cle = cle_du_catalogue(compte, detailles);
        let (garde, lecture) = {
            let mut etat = tenir(&self.etat);
            let garde = etat.catalogues.get(&cle).map(|garde| (garde.le, garde.modeles.clone()));
            let frais = garde.as_ref().is_some_and(|(le, modeles)| {
                le.elapsed()
                    < if modeles.is_empty() {
                        VIDE_GARDE
                    } else {
                        self.options.catalogue_garde
                    }
            });
            if frais && let Some((_, modeles)) = garde {
                return modeles;
            }
            let lecture = match etat.lectures.get(&cle) {
                Some(lecture) => lecture.clone(),
                None => {
                    let (envoi, reception) = watch::channel(None);
                    etat.lectures.insert(cle.clone(), reception.clone());
                    let distant = self.clone();
                    let detailles = detailles.to_vec();
                    let cle = cle.clone();
                    tokio::spawn(async move {
                        let lus = distant.lire_le_catalogue(compte, &detailles).await;
                        let modeles = {
                            let mut etat = tenir(&distant.etat);
                            let avant = etat.catalogues.get(&cle).map(|garde| garde.modeles.clone());
                            // Un catalogue lu, même vide, remplace un plus vieux ; un vide ne chasse pas un plein.
                            let modeles = if !lus.is_empty() || avant.as_ref().is_none_or(|avant| avant.is_empty()) {
                                let modeles = Arc::new(lus);
                                etat.catalogues.insert(
                                    cle.clone(),
                                    Garde {
                                        le: Instant::now(),
                                        modeles: modeles.clone(),
                                    },
                                );
                                modeles
                            } else {
                                let garde_le = Instant::now()
                                    .checked_sub(distant.options.catalogue_garde)
                                    .and_then(|le| le.checked_add(VIDE_GARDE))
                                    .unwrap_or_else(Instant::now);
                                if let Some(garde) = etat.catalogues.get_mut(&cle) {
                                    garde.le = garde_le;
                                }
                                avant.unwrap_or_default()
                            };
                            etat.lectures.remove(&cle);
                            modeles
                        };
                        let _ = envoi.send(Some(modeles));
                    });
                    reception
                }
            };
            (garde.map(|(_, modeles)| modeles), lecture)
        };
        if !attendre {
            return garde.unwrap_or_default();
        }
        let mut lecture = lecture;
        match lecture.wait_for(Option::is_some).await {
            Ok(lu) => lu.clone().unwrap_or_default(),
            Err(_) => garde.unwrap_or_default(),
        }
    }

    async fn lire_le_catalogue(&self, compte: Compte, detailles: &[String]) -> Vec<ModeleDistant> {
        let adresses = &self.options.adresses;
        match compte {
            Compte::OpenRouter => openrouter::catalogue(&adresses.catalogue(compte), detailles).await,
            Compte::Runware => runware::catalogue(&adresses.catalogue(compte), detailles).await,
        }
    }

    /// Les modèles des comptes qui créent, lus en entier pour ceux que l'utilisateur a ajoutés ; un même modèle par
    /// deux comptes : le compte choisi d'abord.
    pub async fn modeles(self: &Arc<Self>, ajoutes: &[String], attendre: bool) -> Result<Vec<ModeleDistant>, Probleme> {
        if !self.cree().await? {
            if !attendre {
                tenir(&self.etat).incomplet = false;
            }
            return Ok(Vec::new());
        }
        let reglages = self.reglages().await?;
        let mut liste = Vec::new();
        let mut manque = false;
        for compte in Compte::TOUS {
            if !reglages.cree(compte) || self.cle(compte).await?.is_empty() {
                continue;
            }
            let garde = |detailles: &[String]| {
                tenir(&self.etat)
                    .catalogues
                    .contains_key(&cle_du_catalogue(compte, detailles))
            };
            manque |= !garde(&[]);
            let bref = self.catalogue(compte, &[], attendre).await;
            let voulus: Vec<String> = bref
                .iter()
                .filter(|modele| ajoutes.contains(&table::cloud_id(&modele.nom)))
                .map(|modele| modele.modele.clone())
                .collect();
            manque |= !voulus.is_empty() && !garde(&voulus);
            let entier = if voulus.is_empty() {
                Arc::default()
            } else {
                self.catalogue(compte, &voulus, attendre).await
            };
            liste.extend(
                if entier.is_empty() {
                    bref.iter().cloned()
                } else {
                    entier.iter().cloned()
                }
                .collect::<Vec<_>>(),
            );
        }
        if !attendre {
            tenir(&self.etat).incomplet = manque;
        }
        let choisi = |modele: &ModeleDistant| {
            let via = reglages.via.get(&table::cloud_id(&modele.nom)).and_then(Value::as_str);
            usize::from(via != Some(modele.compte.id()))
        };
        liste.sort_by_key(choisi);
        Ok(liste)
    }

    /// La demande type d'un modèle, pour son prix publié : 5 s de vidéo quand il les fait, une image, un son.
    fn demande_type(entree: &Entree) -> Demande {
        let (verbe, usage) = entree
            .usages
            .first()
            .map_or((modele::Verbe::CreerImage, None), |(verbe, usage)| {
                (*verbe, Some(usage))
            });
        let secondes = usage
            .and_then(|usage| usage.durees.as_ref())
            .map(|durees| match &durees.liste {
                Some(liste) if !liste.is_empty() => {
                    if liste.contains(&5.0) {
                        5.0
                    } else {
                        liste[0]
                    }
                }
                Some(_) | None => durees.min.max(5.0),
            });
        Demande {
            verbe,
            prompt: String::new(),
            secondes,
            resolution: None,
            format: None,
            graine: None,
            son: true,
            entrees: Vec::new(),
        }
    }

    /// Le prix publié de chaque modèle cloud de la table, compte par compte. Sans prix publié avant : jamais proposé
    /// (grisé, sa raison).
    pub fn prix_de_tout(entrees: &mut [Entree]) {
        for entree in entrees {
            let demande = Distant::demande_type(entree);
            let media = entree.media;
            for route in &mut entree.routes {
                let modele = ModeleDistant {
                    compte: route.compte,
                    modele: route.modele.clone(),
                    doc: None,
                    nom: entree.nom.clone(),
                    fabricant: entree.fabricant.clone(),
                    media,
                    description: String::new(),
                    son: entree.son,
                    vraies_personnes: entree.vraies_personnes,
                    limites: Vec::new(),
                    usages: entree.usages.clone(),
                    prix: route.prix.clone(),
                    forme: None,
                    non_lu: route.non_lu,
                };
                let estimation = modele::prix_reel(estimer(&modele, &demande));
                route.libelle = Some(match &estimation {
                    Some(estimation) => libelle_du_prix(estimation, media, &demande),
                    None if route.non_lu => PRIX_NON_LU.into(),
                    None => PRIX_APRES.into(),
                });
                route.estimation = Some(estimation);
            }
            let mieux = entree
                .routes
                .iter()
                .filter_map(|route| route.estimation.clone().flatten().map(|estimation| (estimation, route)))
                .min_by(|(a, _), (b, _)| a.usd.total_cmp(&b.usd));
            entree.prix_de = Some(mieux.as_ref().map(|(estimation, _)| estimation.usd));
            // Pas encore lu (Runware, avant l'ajout) : dit tel quel, pas « inconnu ».
            let non_lu = mieux.is_none() && entree.routes.iter().all(|route| route.non_lu);
            entree.non_lu = Some(non_lu);
            let libelle = match &mieux {
                Some((_, route)) => route.libelle.clone().unwrap_or_default(),
                None if non_lu => PRIX_NON_LU.into(),
                None => PRIX_INCONNU.into(),
            };
            if mieux.is_none() {
                entree.pret = false;
                entree.raison = libelle.clone();
            }
            entree.libelle_prix = Some(libelle);
        }
    }

    /// Le compte par lequel passe un modèle : celui choisi, sinon le premier de ses comptes qui crée.
    pub async fn route_de(&self, entree: &Entree) -> Result<Option<Route>, Probleme> {
        let reglages = self.reglages().await?;
        let mut ouvertes = Vec::new();
        for route in &entree.routes {
            if reglages.cree(route.compte) && !self.cle(route.compte).await?.is_empty() {
                ouvertes.push(route.clone());
            }
        }
        let via = reglages.via.get(&entree.id).and_then(Value::as_str);
        Ok(ouvertes
            .iter()
            .find(|route| Some(route.compte.id()) == via)
            .or_else(|| ouvertes.first())
            .cloned())
    }

    /// Le modèle du catalogue d'une route, lu en entier.
    pub async fn modele_de(self: &Arc<Self>, compte: Compte, modele: &str) -> Result<ModeleDistant, Probleme> {
        let modeles = self.catalogue(compte, &[modele.to_owned()], true).await;
        modeles
            .iter()
            .find(|sien| sien.modele == modele)
            .cloned()
            .ok_or_else(|| Probleme::new(Code::CloudPlusAuCatalogue))
    }

    /// La table des modèles cloud d'un compte (`/api/cloud/catalog`) : ses modèles, leurs prix.
    pub async fn catalogue_du_compte(self: &Arc<Self>, compte: Option<Compte>) -> Result<Value, Probleme> {
        if !self.cree().await? {
            return Err(Probleme::new(Code::CloudActiverDAbord));
        }
        let compte = compte.ok_or_else(|| Probleme::new(Code::CloudCompteInconnu))?;
        let modeles = self.catalogue(compte, &[], true).await;
        let mut entrees = table::entrees(&modeles, None, &Map::new());
        Distant::prix_de_tout(&mut entrees);
        Ok(json!({
            "account": compte.id(),
            "models": entrees.iter().map(Entree::json).collect::<Vec<_>>(),
        }))
    }

    /// Ce que le service dit de ses dépenses (OpenRouter : `GET /key`) ; rien n'est déduit du registre.
    pub async fn depenses_du_service(&self, compte: Compte) -> Result<Value, Probleme> {
        match compte {
            Compte::Runware => Ok(json!({ "account": compte.id(), "reads": null })),
            Compte::OpenRouter => {
                let cle = self.cle(compte).await?;
                if cle.is_empty() {
                    return Err(Probleme::new(Code::CloudPasConnecte).avec("compte", compte.nom()));
                }
                match openrouter::depenses(&cle, &self.options.adresses.base(compte)).await {
                    Ok(lu) => Ok(json!({ "account": compte.id(), "reads": lu })),
                    Err(panne) => Err(openrouter::echec(&panne, compte.nom()).probleme.statut(502)),
                }
            }
        }
    }

    // ------------------------------------------------------------------ ce que la page Cloud lit

    pub async fn resume(&self) -> Result<Value, Probleme> {
        let comptes = self.comptes().await?;
        let totaux = registre::totaux(&self.base, self.maintenant()).await?;
        let perdues = self.perdues(false).await?;
        let toutes = self.perdues(true).await?;
        let mut resume = Map::new();
        resume.insert("accounts".into(), Value::Array(comptes));
        // La dépense du mois, « 0,00 $ » tant que rien n'est dépensé, même sans aucun compte.
        resume.insert(
            "month".into(),
            json!({ "usd": moodix_store::js::nombre(totaux.tous.mois), "label": dollars(totaux.tous.mois) }),
        );
        resume.insert(
            "totals".into(),
            json!({
                "today": moodix_store::js::nombre(totaux.tous.aujourd_hui),
                "week": moodix_store::js::nombre(totaux.tous.semaine),
                "month": moodix_store::js::nombre(totaux.tous.mois),
            }),
        );
        resume.insert("creating".into(), json!(self.cree().await?));
        resume.insert("accord".into(), json!(ACCORD));
        resume.insert(
            "caps".into(),
            Value::Array(
                PLAFONDS
                    .iter()
                    .map(|plafond| plafond.map_or(Value::Null, moodix_store::js::nombre))
                    .collect(),
            ),
        );
        if let Some(de_cote) = &totaux.de_cote {
            let mut dit = de_cote.as_object().cloned().unwrap_or_default();
            dit.insert("said".into(), json!(registre_de_cote(de_cote).texte()));
            resume.insert("setAside".into(), Value::Object(dit));
        }
        if !perdues.is_empty() {
            resume.insert("lost".into(), Value::Array(perdues));
        }
        let appels: Map<String, Value> = toutes
            .iter()
            .filter_map(|perdue| Some((perdue.get("callId")?.as_str()?.to_owned(), perdue.get("said")?.clone())))
            .collect();
        if !appels.is_empty() {
            resume.insert("lostCalls".into(), Value::Object(appels));
        }
        Ok(Value::Object(resume))
    }

    /// Les dernières lignes du registre (200, les plus récentes d'abord) et les totaux.
    pub async fn registre(&self) -> Result<Value, Probleme> {
        let lignes = registre::lignes(&self.base).await?;
        let debut = lignes.len().saturating_sub(200);
        let lignes: Vec<Value> = lignes[debut..].iter().rev().cloned().map(Value::Object).collect();
        let totaux = registre::totaux(&self.base, self.maintenant()).await?;
        Ok(json!({ "entries": lignes, "totals": totaux.json() }))
    }

    /// L'utilisateur a vu que le registre d'avant a été mis de côté.
    pub async fn registre_vu(&self) -> Result<(), Probleme> {
        registre::vu(&self.base).await
    }
}

/// Ce qui est dit quand le registre des dépenses illisible a été mis de côté.
pub fn registre_de_cote(de_cote: &Value) -> Probleme {
    Probleme::new(Code::CloudRegistreDeCote).avec("fichier", service::chaine(de_cote.get("file")))
}

/// Le prix d'un modèle, compte par compte.
pub fn estimer(modele: &ModeleDistant, demande: &Demande) -> Option<Estimation> {
    match modele.compte {
        Compte::OpenRouter => openrouter::estimer(modele, demande),
        Compte::Runware => runware::estimer(modele, demande),
    }
}

/// Le prix comme la carte le dit : « ≈ 0,38 $ les 5 s », « ≈ 0,02 $ l’image », « au plus 0,90 $ ».
pub fn libelle_du_prix(estimation: &Estimation, media: Media, demande: &Demande) -> String {
    if estimation.max {
        return format!("au plus {}", dollars(estimation.usd));
    }
    match (
        media,
        demande
            .secondes
            .filter(|secondes| *secondes != 0.0 && !secondes.is_nan()),
    ) {
        (Media::Video, Some(secondes)) => {
            format!("≈ {} les {} s", dollars(estimation.usd), nombres::texte_js(secondes))
        }
        (Media::Image, _) => format!("≈ {} l’image", dollars(estimation.usd)),
        (Media::Video | Media::Audio, _) => format!("≈ {}", dollars(estimation.usd)),
    }
}

/// Ce qui est dit quand le service a facturé plus que le prix accordé (d'un demi-centime au moins, ce que la page
/// montre). Aucun des deux services ne reçoit de borne de prix : le prix accordé est le plus haut que son catalogue
/// publie.
pub fn depassement(accorde: f64, cout: Option<f64>, nom: &str) -> Option<String> {
    let cout = cout.filter(|cout| cout.is_finite())?;
    (accorde.is_finite() && cout - accorde >= 0.005).then(|| {
        format!(
            "Accordé {}, facturé {} par {nom} : la dépense réelle est comptée dans vos dépenses et votre plafond du \
             mois.",
            dollars(accorde),
            dollars(cout)
        )
    })
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_plafonds_permis() {
        assert_eq!(plafond_de(&json!(10)).unwrap(), Some(10.0));
        assert_eq!(plafond_de(&json!("25")).unwrap(), Some(25.0));
        assert_eq!(plafond_de(&Value::Null).unwrap(), None);
        assert_eq!(plafond_de(&json!("none")).unwrap(), None);
        assert!(plafond_de(&json!(7)).is_err());
        assert!(plafond_de(&json!(true)).is_err());
        assert!(plafond_de(&json!({})).is_err());
    }

    #[test]
    fn la_cle_collee() {
        assert_eq!(cle_d_api("  rw-test ").unwrap(), "rw-test");
        assert_eq!(cle_d_api("Bearer rw-test").unwrap(), "rw-test");
        assert_eq!(cle_d_api("bearer   rw-test").unwrap(), "rw-test");
        assert_eq!(cle_d_api("rw test").unwrap_err().code, Code::CloudCleAvecEspace);
        assert_eq!(cle_d_api("rw\ttest").unwrap_err().code, Code::CloudCleInvalide);
        assert_eq!(cle_d_api("Bearertest").unwrap(), "Bearertest");
    }

    #[test]
    fn un_depassement_se_dit_d_un_demi_centime() {
        assert_eq!(
            depassement(0.3, Some(0.37), "OpenRouter").as_deref(),
            Some(
                "Accordé 0,30 $, facturé 0,37 $ par OpenRouter : la dépense réelle est comptée dans vos dépenses et \
                 votre plafond du mois."
            )
        );
        assert_eq!(depassement(0.378, Some(0.37), "OpenRouter"), None);
        assert_eq!(depassement(0.3, None, "OpenRouter"), None);
        assert_eq!(depassement(0.3, Some(0.3049), "OpenRouter"), None);
    }
}
