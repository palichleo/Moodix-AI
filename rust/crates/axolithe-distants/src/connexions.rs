//! Les connexions du chat à un modèle distant (Paramètres › Axolithe, `lib/remote-models.mjs`) : les trois
//! fournisseurs de la liste (ChatGPT, Claude, OpenRouter, une connexion chacun) et, sous « Autre service », tout
//! serveur « compatible OpenAI ». Les connexions sont dans la base (`remote-llms`), sans leurs clés ; une clé est
//! dans le coffre du système, et la page apprend seulement qu'il y en a une (`hasKey`).

use std::sync::{Arc, LazyLock};

use axolithe_core::coffre::{Coffre, NomDeCle};
use axolithe_core::{Code, Probleme};
use axolithe_store::Base;
use axolithe_store::reglages::{self, Cle};
use regex::Regex;
use serde_json::{Map, Value, json};
use tokio::sync::{Mutex, broadcast};
use uuid::Uuid;

use super::js::{longueur, sans_blancs};

/// Un service connu : son nom, son adresse, s'il demande une clé.
pub struct Preset {
    pub id: &'static str,
    pub nom: &'static str,
    pub adresse: &'static str,
    pub cle: bool,
}

/// Les services connus, dans l'ordre où la page les propose.
pub const PRESETS: [Preset; 9] = [
    preset("openrouter", "OpenRouter", "https://openrouter.ai/api/v1", true),
    preset("openai", "OpenAI", "https://api.openai.com/v1", true),
    preset("mistral", "Mistral", "https://api.mistral.ai/v1", true),
    preset("groq", "Groq", "https://api.groq.com/openai/v1", true),
    preset("ollama", "Ollama", "http://127.0.0.1:11434/v1", false),
    preset("lmstudio", "LM Studio", "http://127.0.0.1:1234/v1", false),
    preset("custom", "Autre", "", false),
    preset("chatgpt", "ChatGPT", "https://api.openai.com/v1", false),
    preset("claude", "Claude", "https://api.anthropic.com", true),
];

const fn preset(id: &'static str, nom: &'static str, adresse: &'static str, cle: bool) -> Preset {
    Preset { id, nom, adresse, cle }
}

/// Les fournisseurs de la liste : une connexion chacun, leur nom et leur adresse fixés.
pub const FOURNISSEURS: [&str; 3] = ["chatgpt", "claude", "openrouter"];
/// La forme d'une force de réflexion : un mot court en minuscules. Lesquelles un modèle prend, c'est la liste de son
/// fournisseur qui le dit ; un mot neuf (« ultra ») est gardé comme les autres.
pub fn mot_d_effort(mot: &str) -> bool {
    (1..=16).contains(&mot.len()) && mot.bytes().all(|octet| octet.is_ascii_lowercase())
}
/// Les forces connues, de la plus faible à la plus forte : pour prendre la plus faible d'un modèle.
pub const EFFORTS: [&str; 7] = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
/// Ce qu'un modèle distant garde en tête, quand rien ne le dit : la taille la plus courante.
pub const CONTEXTE_DISTANT: u64 = 131_072;
/// Les connexions au plus.
const CENT: usize = 100;

pub fn preset_de(id: &str) -> Option<&'static Preset> {
    PRESETS.iter().find(|preset| preset.id == id)
}

/// Les services connus, comme la page les lit (`presets`).
pub fn presets_json() -> Value {
    let mut tous = Map::new();
    for preset in &PRESETS {
        tous.insert(
            preset.id.into(),
            json!({ "name": preset.nom, "baseUrl": preset.adresse, "key": preset.cle }),
        );
    }
    Value::Object(tous)
}

/// Ce qu'une connexion dit d'elle, sans sa clé.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Champs {
    pub nom: String,
    pub preset: String,
    /// `https://…`, sans ce qui suit `/v1` ni barre finale.
    pub adresse: String,
    pub modele: String,
    pub vision: bool,
    pub contexte: u64,
    /// La force de réflexion choisie ; vide : aucune.
    pub effort: String,
}

/// Une connexion enregistrée.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Connexion {
    pub id: Uuid,
    pub champs: Champs,
}

impl Connexion {
    /// Sa forme gardée et montrée : `{ id, name, preset, baseUrl, model, vision, contextSize, effort? }`.
    pub fn json(&self) -> Map<String, Value> {
        let mut objet = Map::new();
        objet.insert("id".into(), json!(self.id.to_string()));
        objet.extend(self.champs.json());
        objet
    }

    /// Le fournisseur de la liste qu'elle est, ou rien (un autre service).
    pub fn fournisseur(&self) -> Option<&'static str> {
        FOURNISSEURS.into_iter().find(|nom| *nom == self.champs.preset)
    }

    /// Le fournisseur qu'elle est pour les Autorisations (ce qu'Axolithe fait sans demander) : sa clé, et s'il est
    /// sur cette machine ou le réseau de la maison. Un fournisseur de la liste par son nom (`openrouter` même quand il
    /// sert un modèle de Claude) ; un autre service par son hôte (`service:192.168.1.20:8080`), si bien que deux
    /// modèles d'un même service n'en font qu'un, et qu'une connexion refaite retrouve son niveau.
    pub fn autorisation(&self) -> (String, bool) {
        if let Some(nom) = self.fournisseur() {
            return (nom.to_string(), false);
        }
        let proche = url::Url::parse(&self.champs.adresse)
            .ok()
            .and_then(|lue| lue.host_str().map(hote_proche))
            .unwrap_or(false);
        (format!("service:{}", hote_de(&self.champs.adresse)), proche)
    }

    /// Où sa clé est gardée (ChatGPT : nulle part, son compte est à part).
    pub fn nom_de_cle(&self) -> Option<NomDeCle> {
        NomDeCle::de_connexion(&self.champs.preset, self.id)
    }
}

impl Champs {
    fn json(&self) -> Map<String, Value> {
        let mut objet = Map::new();
        objet.insert("name".into(), json!(self.nom));
        objet.insert("preset".into(), json!(self.preset));
        objet.insert("baseUrl".into(), json!(self.adresse));
        objet.insert("model".into(), json!(self.modele));
        objet.insert("vision".into(), json!(self.vision));
        objet.insert("contextSize".into(), json!(self.contexte));
        if !self.effort.is_empty() {
            objet.insert("effort".into(), json!(self.effort));
        }
        objet
    }
}

/// Une connexion et sa clé (vide : aucune), pour le serveur seulement.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AvecCle {
    pub connexion: Connexion,
    pub cle: String,
}

fn invalide(champ: &str) -> Probleme {
    Probleme::new(Code::DistantChampInvalide).avec("champ", champ)
}

/// Un texte écrit dans l'éditeur : un texte, `max` unités au plus, sans caractère de contrôle ; sans ses blancs.
fn texte(valeur: Option<&Value>, champ: &str, max: usize) -> Result<String, Probleme> {
    match valeur {
        Some(Value::String(texte))
            if longueur(texte) <= max && !texte.chars().any(|c| c <= '\u{1f}' || c == '\u{7f}') =>
        {
            Ok(sans_blancs(texte).to_string())
        }
        Some(_) | None => Err(invalide(champ)),
    }
}

/// Si `hote` est cette machine ou le réseau de la maison : rien de ce qui y est envoyé ne part sur Internet. Une
/// adresse d'une plage privée (écrite comme une adresse), 100.64.0.0/10 compris (un réseau privé comme
/// Tailscale), ou un nom du réseau de la maison : un seul mot (« nas »), ou fini par .local, .lan, .home.arpa,
/// .internal, .localhost.
pub fn hote_proche(hote: &str) -> bool {
    static ADRESSE: LazyLock<Option<Regex>> = LazyLock::new(|| Regex::new(r"^\d{1,3}(\.\d{1,3}){3}$").ok());
    static PRIVEE: LazyLock<Option<Regex>> = LazyLock::new(|| {
        Regex::new(
            r"^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)",
        )
        .ok()
    });
    static V6: LazyLock<Option<Regex>> = LazyLock::new(|| Regex::new(r"^(fe80:|f[cd][0-9a-f]{2}:)").ok());
    static MAISON: LazyLock<Option<Regex>> =
        LazyLock::new(|| Regex::new(r"\.(local|lan|home\.arpa|internal|localhost)$").ok());
    let trouve =
        |motif: &LazyLock<Option<Regex>>, texte: &str| motif.as_ref().is_some_and(|motif| motif.is_match(texte));
    let nom = hote.strip_prefix('[').unwrap_or(hote);
    let nom = nom.strip_suffix(']').unwrap_or(nom).to_lowercase();
    if nom == "localhost" || nom == "::1" {
        return true;
    }
    if trouve(&ADRESSE, &nom) {
        return trouve(&PRIVEE, &nom);
    }
    if nom.contains(':') {
        return trouve(&V6, &nom);
    }
    !nom.contains('.') || trouve(&MAISON, &nom)
}

/// L'hôte d'une adresse (son nom et son port s'il n'est pas celui d'usage), en minuscules ; vide sans adresse.
pub fn hote_de(adresse: &str) -> String {
    let Ok(lue) = url::Url::parse(adresse) else {
        return String::new();
    };
    let nom = lue.host_str().unwrap_or_default().to_lowercase();
    match lue.port() {
        Some(port) => format!("{nom}:{port}"),
        None => nom,
    }
}

/// Si ce qui est envoyé à `adresse` reste sur cette machine (un serveur comme Ollama).
pub fn sur_cette_machine(adresse: &str) -> bool {
    let Ok(lue) = url::Url::parse(adresse) else {
        return false;
    };
    let nom = lue.host_str().unwrap_or_default();
    let nom = nom.strip_prefix('[').unwrap_or(nom);
    let nom = nom.strip_suffix(']').unwrap_or(nom).to_lowercase();
    if nom == "localhost" || nom == "::1" {
        return true;
    }
    // Une adresse de cette machine, écrite comme telle (127.example.com est un nom sur Internet).
    let parties: Vec<&str> = nom.split('.').collect();
    parties.len() == 4
        && parties[0] == "127"
        && parties
            .iter()
            .all(|partie| (1..=3).contains(&partie.len()) && partie.bytes().all(|octet| octet.is_ascii_digit()))
}

/// L'adresse d'un service telle que gardée : http(s), sans ce qui suit `/v1` ni barre finale.
pub fn adresse_du_service(valeur: Option<&Value>) -> Result<String, Probleme> {
    let ecrite = texte(valeur, "Adresse du serveur", 2048)?;
    let mut lue = url::Url::parse(&ecrite).map_err(|_| Probleme::new(Code::DistantAdresseIncomplete))?;
    if !matches!(lue.scheme(), "http" | "https") {
        return Err(Probleme::new(Code::DistantAdresseProtocole));
    }
    if !lue.username().is_empty() || lue.password().is_some() {
        return Err(Probleme::new(Code::DistantCleDansAdresse));
    }
    // Envoyé en clair sur Internet, ce qui est écrit (et la clé) pourrait être lu en chemin.
    if lue.scheme() == "http" && !hote_proche(lue.host_str().unwrap_or_default()) {
        return Err(Probleme::new(Code::DistantHttpEnClair));
    }
    lue.set_query(None);
    lue.set_fragment(None);
    let mut adresse = lue.as_str().to_string();
    for fin in ["/chat/completions/", "/chat/completions", "/models/", "/models"] {
        if let Some(debut) = adresse.strip_suffix(fin) {
            adresse = debut.to_string();
            break;
        }
    }
    Ok(adresse.trim_end_matches('/').to_string())
}

/// Une clé telle que l'utilisateur l'a collée, sans blancs ni « Bearer » (`axolithe_core::coffre::cle_d_api`) ; autre chose
/// qu'un texte : invalide.
pub fn cle_d_api(valeur: Option<&Value>) -> Result<String, Probleme> {
    match valeur {
        Some(Value::String(cle)) => axolithe_core::coffre::cle_d_api(cle),
        Some(_) | None => Err(Probleme::new(Code::CleInvalide)),
    }
}

/// Un identifiant de connexion : un UUID écrit en minuscules.
fn identifiant(texte: &str) -> Option<Uuid> {
    let bien_ecrit = texte.len() == 36
        && texte.bytes().enumerate().all(|(position, octet)| match position {
            8 | 13 | 18 | 23 => octet == b'-',
            _ => octet.is_ascii_digit() || (b'a'..=b'f').contains(&octet),
        });
    bien_ecrit.then(|| Uuid::parse_str(texte).ok()).flatten()
}

/// Une connexion écrite dans l'éditeur, vérifiée ; son `id` quand elle en modifie une.
pub fn connexion_de(saisie: &Value) -> Result<(Option<Uuid>, Champs), Probleme> {
    let Value::Object(objet) = saisie else {
        return Err(Probleme::new(Code::DistantConnexionInvalide));
    };
    let preset = objet
        .get("preset")
        .and_then(Value::as_str)
        .and_then(preset_de)
        .unwrap_or(&PRESETS[6]);
    let present = |cle: &str| objet.get(cle).filter(|valeur| !valeur.is_null());
    // Un fournisseur de la liste garde son nom ; un autre service, celui de son preset ou celui écrit.
    let nom = if FOURNISSEURS.contains(&preset.id) {
        preset.nom.to_string()
    } else {
        let ecrit = texte(Some(present("name").unwrap_or(&json!(preset.nom))), "Nom", 120)?;
        if ecrit.is_empty() {
            preset.nom.to_string()
        } else {
            ecrit
        }
    };
    let modele = texte(objet.get("model"), "Nom du modèle", 200)?;
    if modele.is_empty() {
        return Err(Probleme::new(Code::DistantNomDuModeleManquant));
    }
    let contexte = match present("contextSize") {
        None => CONTEXTE_DISTANT as i64,
        Some(valeur) => {
            super::js::entier_sur(Some(valeur)).ok_or_else(|| Probleme::new(Code::DistantContexteInvalide))?
        }
    };
    if !(2048..=4_194_304).contains(&contexte) {
        return Err(Probleme::new(Code::DistantContexteInvalide));
    }
    let id = match objet.get("id") {
        None => None,
        Some(Value::String(texte)) => Some(identifiant(texte).ok_or_else(|| Probleme::new(Code::DistantIdInvalide))?),
        Some(_) => return Err(Probleme::new(Code::DistantIdInvalide)),
    };
    let effort = match present("effort") {
        None => String::new(),
        Some(Value::String(effort)) if effort.is_empty() || mot_d_effort(effort) => effort.clone(),
        Some(_) => return Err(Probleme::new(Code::DistantEffortInvalide)),
    };
    // ChatGPT et Claude sont où leur fournisseur est ; les autres, où on les dit.
    let adresse = if matches!(preset.id, "chatgpt" | "claude") {
        preset.adresse.to_string()
    } else {
        adresse_du_service(Some(present("baseUrl").unwrap_or(&json!(preset.adresse))))?
    };
    Ok((
        id,
        Champs {
            nom,
            preset: preset.id.into(),
            adresse,
            modele,
            vision: objet.get("vision") == Some(&Value::Bool(true)),
            contexte: contexte as u64,
            effort,
        },
    ))
}

/// Ce que la base garde : les connexions lisibles, et toutes telles qu'écrites (une illisible reste à sa place).
struct Lues {
    connexions: Vec<Connexion>,
    active: Option<Uuid>,
    brutes: Vec<Value>,
    active_gardee: Value,
}

/// Les connexions et leurs clés. Une écriture à la fois : deux enregistrements ne s'écrasent jamais.
pub struct Connexions {
    base: Base,
    coffre: Arc<dyn Coffre>,
    ecriture: Mutex<()>,
    /// Dit quand la clé d'un fournisseur de la liste est retirée ou remplacée par une autre (ses créations cloud
    /// sont coupées). Les deux clés sont comparées ici, en mémoire, jamais gardées.
    cle_changee: broadcast::Sender<String>,
}

impl Connexions {
    pub fn new(base: Base, coffre: Arc<dyn Coffre>) -> Self {
        Connexions {
            base,
            coffre,
            ecriture: Mutex::new(()),
            cle_changee: broadcast::channel(16).0,
        }
    }

    /// Le fournisseur (son preset) dont la clé a été retirée ou remplacée.
    pub fn cles_changees(&self) -> broadcast::Receiver<String> {
        self.cle_changee.subscribe()
    }

    async fn lire(&self, strict: bool) -> Result<Lues, Probleme> {
        let vide = || Lues {
            connexions: Vec::new(),
            active: None,
            brutes: Vec::new(),
            active_gardee: Value::Null,
        };
        let gardees = match reglages::lire(&self.base, Cle::Distants).await {
            Ok(Some(gardees)) => gardees,
            Ok(None) => return Ok(vide()),
            Err(probleme) if strict => return Err(probleme),
            Err(_) => return Ok(vide()),
        };
        let Some(brutes) = gardees.get("connections").and_then(Value::as_array).cloned() else {
            return if strict {
                Err(Probleme::new(Code::DistantConnexionsIllisibles))
            } else {
                Ok(vide())
            };
        };
        // Une qui ne se lit plus laisse les autres.
        let connexions: Vec<Connexion> = brutes
            .iter()
            .filter_map(|brute| {
                let id = identifiant(brute.get("id")?.as_str()?)?;
                let (_, champs) = connexion_de(brute).ok()?;
                Some(Connexion { id, champs })
            })
            .collect();
        let active_gardee = gardees.get("active").cloned().unwrap_or(Value::Null);
        let active = active_gardee
            .as_str()
            .and_then(identifiant)
            .filter(|id| connexions.iter().any(|connexion| connexion.id == *id));
        Ok(Lues {
            connexions,
            active,
            brutes,
            active_gardee,
        })
    }

    async fn ecrire(&self, active: &Value, brutes: Vec<Value>) -> Result<(), Probleme> {
        let gardees = json!({ "version": 1, "active": active, "connections": brutes });
        reglages::ecrire(&self.base, Cle::Distants, &gardees).await
    }

    async fn cle(&self, nom: Option<NomDeCle>) -> Result<String, Probleme> {
        let Some(nom) = nom else { return Ok(String::new()) };
        let coffre = self.coffre.clone();
        tokio::task::spawn_blocking(move || coffre.lire(nom))
            .await
            .map_err(Probleme::interne)?
            .map(Option::unwrap_or_default)
    }

    async fn changer_cle(&self, nom: NomDeCle, valeur: String) -> Result<(), Probleme> {
        let coffre = self.coffre.clone();
        tokio::task::spawn_blocking(move || {
            if valeur.is_empty() {
                coffre.effacer(nom)
            } else {
                coffre.ecrire(nom, &valeur)
            }
        })
        .await
        .map_err(Probleme::interne)?
    }

    /// Les connexions comme la page les voit : s'il y a une clé, jamais la clé ; et le fournisseur que chacune est pour
    /// les Autorisations (`fournisseur`, `proche` : `Connexion::autorisation`), que la page ne recalcule pas.
    pub async fn liste(&self) -> Result<Value, Probleme> {
        let _tenu = self.ecriture.lock().await;
        let lues = self.lire(false).await?;
        let mut connexions = Vec::new();
        for connexion in &lues.connexions {
            let mut vue = connexion.json();
            vue.insert(
                "hasKey".into(),
                json!(!self.cle(connexion.nom_de_cle()).await?.is_empty()),
            );
            let (fournisseur, proche) = connexion.autorisation();
            vue.insert("fournisseur".into(), json!(fournisseur));
            vue.insert("proche".into(), json!(proche));
            connexions.push(Value::Object(vue));
        }
        Ok(json!({ "connections": connexions, "active": lues.active.map(|id| id.to_string()) }))
    }

    async fn avec_sa_cle(&self, connexion: Connexion) -> Result<AvecCle, Probleme> {
        let cle = self.cle(connexion.nom_de_cle()).await?;
        Ok(AvecCle { connexion, cle })
    }

    /// Une connexion avec sa clé, pour le serveur seulement.
    pub async fn une(&self, id: Uuid) -> Result<AvecCle, Probleme> {
        let _tenu = self.ecriture.lock().await;
        let connexion = self
            .lire(false)
            .await?
            .connexions
            .into_iter()
            .find(|connexion| connexion.id == id)
            .ok_or_else(|| Probleme::new(Code::DistantConnexionIntrouvable))?;
        self.avec_sa_cle(connexion).await
    }

    /// La connexion d'un fournisseur de la liste, avec sa clé ; rien sans elle.
    pub async fn du_fournisseur(&self, preset: &str) -> Result<Option<AvecCle>, Probleme> {
        let _tenu = self.ecriture.lock().await;
        let trouvee = self
            .lire(false)
            .await?
            .connexions
            .into_iter()
            .find(|connexion| connexion.champs.preset == preset);
        match trouvee {
            Some(connexion) => Ok(Some(self.avec_sa_cle(connexion).await?)),
            None => Ok(None),
        }
    }

    /// La connexion du chat, avec sa clé ; rien : le modèle local.
    pub async fn active(&self) -> Result<Option<AvecCle>, Probleme> {
        let _tenu = self.ecriture.lock().await;
        let lues = self.lire(false).await?;
        let Some(id) = lues.active else { return Ok(None) };
        match lues.connexions.into_iter().find(|connexion| connexion.id == id) {
            Some(connexion) => Ok(Some(self.avec_sa_cle(connexion).await?)),
            None => Ok(None),
        }
    }

    /// Enregistre une connexion (une nouvelle sans `id`). `key` : absente, celle gardée reste ; vide, elle est
    /// retirée ; sinon elle la remplace. Rend la connexion enregistrée, sans sa clé, avec `hasKey`.
    pub async fn garder(&self, saisie: &Value) -> Result<Value, Probleme> {
        let (id_donne, champs) = connexion_de(saisie)?;
        let cle_donnee = match saisie.get("key") {
            None => None,
            Some(Value::String(vide)) if vide.is_empty() => Some(String::new()),
            Some(cle) => Some(cle_d_api(Some(cle))?),
        };
        let _tenu = self.ecriture.lock().await;
        let lues = self.lire(true).await?;
        // Un fournisseur de la liste n'a qu'une connexion : une nouvelle prend la place de la sienne.
        let id_donne = id_donne.or_else(|| {
            FOURNISSEURS
                .contains(&champs.preset.as_str())
                .then(|| {
                    lues.connexions
                        .iter()
                        .find(|connexion| connexion.champs.preset == champs.preset)
                })
                .flatten()
                .map(|connexion| connexion.id)
        });
        let ancienne = match id_donne {
            Some(id) => Some(
                lues.connexions
                    .iter()
                    .find(|connexion| connexion.id == id)
                    .cloned()
                    .ok_or_else(|| Probleme::new(Code::DistantConnexionIntrouvable))?,
            ),
            None if lues.connexions.len() >= CENT => return Err(Probleme::new(Code::DistantCentConnexions)),
            None => None,
        };
        let gardee = Connexion {
            id: id_donne.unwrap_or_else(Uuid::new_v4),
            champs,
        };
        let mut ecrite = gardee.json();
        if id_donne.is_none() {
            // Une nouvelle : son identifiant après le reste, comme l'ancien serveur l'écrivait.
            if let Some(id) = ecrite.shift_remove("id") {
                ecrite.insert("id".into(), id);
            }
        }
        let brutes: Vec<Value> = if id_donne.is_some() {
            lues.brutes
                .iter()
                .map(|brute| {
                    if brute.get("id").and_then(Value::as_str) == Some(gardee.id.to_string().as_str()) {
                        Value::Object(ecrite.clone())
                    } else {
                        brute.clone()
                    }
                })
                .collect()
        } else {
            lues.brutes
                .iter()
                .cloned()
                .chain([Value::Object(ecrite.clone())])
                .collect()
        };
        // Une clé est celle du serveur pour lequel elle a été donnée : une autre adresse, et elle part (elle irait
        // à cet autre serveur) ; une nouvelle est demandée.
        let deplacee = ancienne
            .as_ref()
            .is_some_and(|ancienne| hote_de(&ancienne.champs.adresse) != hote_de(&gardee.champs.adresse));
        let ancien_nom = ancienne.as_ref().and_then(Connexion::nom_de_cle);
        let nom = gardee.nom_de_cle();
        let avant = self.cle(ancien_nom).await?;
        let suivante = match (cle_donnee, deplacee) {
            (Some(cle), _) => Some(cle),
            (None, true) => Some(String::new()),
            // Rangée ailleurs (le preset a changé) : la clé suit sa connexion.
            (None, false) if ancienne.is_some() && ancien_nom != nom => Some(avant.clone()),
            (None, false) => None,
        };
        let mut changee = false;
        if let Some(suivante) = suivante {
            changee = !avant.is_empty() && avant != suivante;
            if ancien_nom != nom
                && let Some(ancien_nom) = ancien_nom
            {
                self.changer_cle(ancien_nom, String::new()).await?;
            }
            if let Some(nom) = nom {
                self.changer_cle(nom, suivante).await?;
            }
        }
        self.ecrire(&lues.active_gardee, brutes).await?;
        if changee {
            let _ = self.cle_changee.send(gardee.champs.preset.clone());
        }
        let a_une_cle = !self.cle(nom).await?.is_empty();
        ecrite.insert("hasKey".into(), json!(a_une_cle));
        Ok(Value::Object(ecrite))
    }

    /// Retire une connexion et sa clé.
    pub async fn retirer(&self, id: Uuid) -> Result<(), Probleme> {
        let _tenu = self.ecriture.lock().await;
        let lues = self.lire(true).await?;
        let connexion = lues
            .connexions
            .iter()
            .find(|connexion| connexion.id == id)
            .cloned()
            .ok_or_else(|| Probleme::new(Code::DistantConnexionIntrouvable))?;
        let nom = connexion.nom_de_cle();
        let avait = !self.cle(nom).await?.is_empty();
        if avait && let Some(nom) = nom {
            self.changer_cle(nom, String::new()).await?;
        }
        let active = if lues.active_gardee.as_str() == Some(id.to_string().as_str()) {
            Value::Null
        } else {
            lues.active_gardee
        };
        let brutes = lues
            .brutes
            .into_iter()
            .filter(|brute| brute.get("id").and_then(Value::as_str) != Some(id.to_string().as_str()))
            .collect();
        self.ecrire(&active, brutes).await?;
        if avait {
            let _ = self.cle_changee.send(connexion.champs.preset);
        }
        Ok(())
    }

    /// La connexion du chat désormais, ou aucune (le modèle local).
    pub async fn choisir_active(&self, id: Option<Uuid>) -> Result<(), Probleme> {
        let _tenu = self.ecriture.lock().await;
        let lues = self.lire(true).await?;
        if let Some(id) = id
            && !lues.connexions.iter().any(|connexion| connexion.id == id)
        {
            return Err(Probleme::new(Code::DistantConnexionIntrouvable));
        }
        self.ecrire(&json!(id.map(|id| id.to_string())), lues.brutes).await
    }
}

/// L'identifiant d'une connexion donné par la page : un UUID en minuscules, ou une erreur.
pub fn id_donne(valeur: Option<&Value>) -> Result<Uuid, Probleme> {
    valeur
        .and_then(Value::as_str)
        .and_then(identifiant)
        .ok_or_else(|| Probleme::new(Code::DistantConnexionIntrouvable))
}
