//! « Se connecter à OpenRouter » (`lib/openrouter.mjs`) : une clé du compte OpenRouter de l'utilisateur faite pour
//! Axolithe sans la copier, par la voie OAuth PKCE d'OpenRouter. Sa page s'ouvre avec un défi ; le navigateur revient
//! à une page d'Axolithe sur `http://localhost:<port>` (n'importe quel port, sans enregistrer l'application) ; le code
//! et son vérificateur sont échangés contre une clé (`POST /api/v1/auth/keys`), gardée comme une clé collée. Cette
//! clé dépense les crédits du compte jusqu'à ce qu'elle y soit supprimée ; les modèles gratuits n'en demandent pas.

use std::sync::{Arc, Mutex, PoisonError, Weak};
use std::time::{Duration, Instant};

use axolithe_core::{Annulation, Code, Probleme};
use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use futures_util::FutureExt;
use futures_util::future::{BoxFuture, Shared};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::task::AbortHandle;

use super::connexions::{AvecCle, Connexions, cle_d_api, hote_de};
use super::js::{chaine, court, entier_sur, lire_json, longueur, vrai};
use super::reseau::{self, TRENTE_SECONDES};
use super::retour::{self, Retour};
use super::{Echec, ModeleOffert};

/// Le routeur des modèles gratuits d'OpenRouter : un de ses modèles gratuits, qui sait appeler des outils.
pub const ROUTEUR_GRATUIT: &str = "openrouter/free";
const RETOUR: &str = "/openrouter/callback";
/// Un code expire dix minutes après avoir été donné.
const DIX_MINUTES: Duration = Duration::from_secs(10 * 60);

/// Un refus de l'échange du code, dit à l'utilisateur (un 502 pour la page).
pub fn refus_de_l_echange(statut: u16, dit: &Value) -> Probleme {
    let message = match dit {
        Value::String(texte) => match lire_json(texte) {
            Some(corps) => message_de(&corps),
            None => court(texte),
        },
        corps @ (Value::Null | Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_)) => {
            message_de(corps)
        }
    };
    let entre = if message.is_empty() {
        String::new()
    } else {
        format!(" ({})", court(&message))
    };
    let probleme = |code: Code| Probleme::new(code).avec("statut", statut).avec("detail", &entre);
    if statut == 403 && message.to_lowercase().contains("expir") {
        return probleme(Code::OpenrouterCodeExpire);
    }
    match statut {
        403 => probleme(Code::OpenrouterCodeRefuse),
        500.. => probleme(Code::OpenrouterPanne),
        _ => probleme(Code::OpenrouterRefuse),
    }
}

fn message_de(corps: &Value) -> String {
    let present = |valeur: Option<&Value>| valeur.filter(|valeur| !valeur.is_null()).cloned();
    present(corps.pointer("/error/message"))
        .or_else(|| present(corps.get("message")))
        .or_else(|| corps.get("error").filter(|erreur| erreur.is_string()).cloned())
        .map(|message| chaine(&message))
        .unwrap_or_default()
}

/// Les modèles d'OpenRouter qu'Axolithe peut utiliser, pour la barre du chat : ceux qui appellent des outils (Axolithe
/// crée par eux), les gratuits d'abord. Chacun avec les forces qu'il prend (quand il réfléchit) et s'il voit les
/// images.
pub async fn modeles(connexion: &AvecCle, annulation: &Annulation) -> Result<Vec<ModeleOffert>, Echec> {
    let adresse = &connexion.connexion.champs.adresse;
    let hote = hote_de(adresse);
    let mut requete = axolithe_net::client()?.get(format!("{adresse}/models"));
    if !connexion.cle.is_empty() {
        requete = requete.bearer_auth(&connexion.cle);
    }
    let lu = async {
        let reponse = reseau::envoyer(requete, &hote).await?;
        let statut = reponse.status();
        if !statut.is_success() {
            return Err(Echec::dit(
                Probleme::new(Code::OpenrouterSansListe).avec("statut", statut.as_u16()),
            ));
        }
        Ok(reseau::texte(reponse).await)
    };
    let texte = reseau::borne(lu, annulation, Some(TRENTE_SECONDES), &hote).await?;
    let liste = lire_json(&texte)
        .and_then(|liste| liste.get("data").and_then(Value::as_array).cloned())
        .unwrap_or_default();
    let mut tous: Vec<ModeleOffert> = liste
        .iter()
        .filter_map(|element| {
            let id = element.get("id")?.as_str()?;
            if longueur(id) > 200 {
                return None;
            }
            let parametres = element.get("supported_parameters").and_then(Value::as_array);
            if parametres.is_some_and(|parametres| !parametres.contains(&json!("tools"))) {
                return None;
            }
            let nom = match element.get("name") {
                Some(Value::String(nom)) if !nom.is_empty() => super::js::debut(nom, 120).to_string(),
                Some(_) | None => id.to_string(),
            };
            let reflechit = parametres.is_some_and(|parametres| parametres.contains(&json!("reasoning")));
            Some(ModeleOffert {
                id: id.to_string(),
                nom,
                efforts: if reflechit {
                    ["low", "medium", "high"].map(String::from).to_vec()
                } else {
                    Vec::new()
                },
                vision: Some(
                    element
                        .pointer("/architecture/input_modalities")
                        .and_then(Value::as_array)
                        .is_some_and(|modalites| modalites.contains(&json!("image"))),
                ),
                // Ce qu'il garde en tête, quand la liste le dit (la jauge du contexte suit).
                contexte: entier_sur(element.get("context_length")).and_then(|n| u64::try_from(n).ok()),
            })
        })
        .collect();
    let gratuit = |modele: &ModeleOffert| modele.id == ROUTEUR_GRATUIT || modele.id.ends_with(":free");
    // Son routeur gratuit d'abord, quoi que la liste dise.
    if !tous.iter().any(|modele| modele.id == ROUTEUR_GRATUIT) {
        tous.insert(
            0,
            ModeleOffert {
                id: ROUTEUR_GRATUIT.into(),
                nom: "Gratuit (choisi par OpenRouter)".into(),
                efforts: Vec::new(),
                vision: Some(false),
                contexte: None,
            },
        );
    }
    let (mut gratuits, payants): (Vec<_>, Vec<_>) = tous.into_iter().partition(gratuit);
    gratuits.extend(payants);
    gratuits.truncate(600);
    Ok(gratuits)
}

/// Une connexion qui attend le retour du navigateur.
struct Attente {
    numero: u64,
    etat: String,
    verifieur: String,
    retour: Retour,
    minuterie: AbortHandle,
    /// L'échange en cours : un code ne sert qu'une fois, et une connexion annulée l'arrête.
    echange: Option<Annulation>,
    /// La page ouverte dans le navigateur, et quand.
    page: String,
    ouverte: Instant,
}

#[derive(Default)]
struct Etat {
    attente: Option<Attente>,
    erreur: String,
    /// La connexion que la dernière connexion a faite : les réglages ouvrent son éditeur pour choisir le modèle.
    faite: Option<String>,
    suivante: u64,
}

type Demarrage = Shared<BoxFuture<'static, Result<Value, Probleme>>>;

/// Dit quand une connexion est enregistrée avec sa nouvelle clé (le chat la prend aussitôt s'il l'utilise).
pub type Enregistree = Arc<dyn Fn(uuid::Uuid) -> BoxFuture<'static, ()> + Send + Sync>;

/// La connexion à OpenRouter.
pub struct ConnexionOpenRouter {
    connexions: Arc<Connexions>,
    site: String,
    api: String,
    /// Le nom que la clé prend dans le compte de l'utilisateur (openrouter.ai, Keys).
    nom: String,
    ouvrir: super::chatgpt::Ouvrir,
    enregistree: Enregistree,
    moi: Weak<ConnexionOpenRouter>,
    etat: Mutex<Etat>,
    demarrage: Mutex<Option<Demarrage>>,
}

impl ConnexionOpenRouter {
    pub fn new(
        connexions: Arc<Connexions>,
        site: String,
        api: String,
        ouvrir: super::chatgpt::Ouvrir,
        enregistree: Enregistree,
    ) -> Arc<Self> {
        Arc::new_cyclic(|moi| ConnexionOpenRouter {
            connexions,
            site,
            api,
            nom: "Axolithe".into(),
            ouvrir,
            enregistree,
            moi: moi.clone(),
            etat: Mutex::new(Etat::default()),
            demarrage: Mutex::new(None),
        })
    }

    fn etat(&self) -> std::sync::MutexGuard<'_, Etat> {
        self.etat.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Ce que les réglages montrent : une connexion qui attend, ce qui a arrêté la dernière, celle qu'elle a faite.
    pub fn statut(&self) -> Value {
        let etat = self.etat();
        json!({ "pending": etat.attente.is_some(), "error": etat.erreur, "created": etat.faite })
    }

    /// Pour les essais : la page de la connexion qui attend s'est ouverte à cet instant.
    #[cfg(test)]
    pub(crate) fn ouverte_a(&self, quand: Instant) {
        if let Some(attente) = self.etat().attente.as_mut() {
            attente.ouverte = quand;
        }
    }

    /// Commence la connexion : une page d'Axolithe écoute sur localhost le retour du navigateur, la page d'OpenRouter
    /// s'ouvre. `{ url }` pour les réglages. Demandée deux fois (un double clic) : la même connexion, que la première
    /// s'ouvre encore ou vienne de s'ouvrir.
    pub async fn commencer(&self) -> Result<Value, Probleme> {
        let demarrage = {
            let mut tenu = self.demarrage.lock().unwrap_or_else(PoisonError::into_inner);
            match &*tenu {
                Some(demarrage) => demarrage.clone(),
                None => {
                    let a_l_instant = self.etat().attente.as_ref().and_then(|attente| {
                        (attente.ouverte.elapsed() < super::chatgpt::DOUBLE_CLIC)
                            .then(|| json!({ "url": attente.page }))
                    });
                    if let Some(page) = a_l_instant {
                        return Ok(page);
                    }
                    let moi = self.moi.clone();
                    let demarrage = async move {
                        match moi.upgrade() {
                            Some(moi) => {
                                let fait = moi.ouvrir_la_page().await;
                                *moi.demarrage.lock().unwrap_or_else(PoisonError::into_inner) = None;
                                fait
                            }
                            None => Err(Probleme::new(Code::ApplicationFermeture)),
                        }
                    }
                    .boxed()
                    .shared();
                    *tenu = Some(demarrage.clone());
                    demarrage
                }
            }
        };
        demarrage.await
    }

    async fn ouvrir_la_page(&self) -> Result<Value, Probleme> {
        self.finir(false);
        let etat = URL_SAFE_NO_PAD.encode(rand::random::<[u8; 24]>());
        let verifieur = URL_SAFE_NO_PAD.encode(rand::random::<[u8; 32]>());
        let defi = URL_SAFE_NO_PAD.encode(Sha256::digest(verifieur.as_bytes()));
        let numero = {
            let mut etat = self.etat();
            etat.suivante += 1;
            etat.suivante
        };
        let moi = self.moi.clone();
        let gestionnaire: retour::Gestionnaire = Arc::new(move |demande| {
            let moi = moi.clone();
            async move {
                match moi.upgrade() {
                    Some(moi) => moi.retour(demande, numero).await,
                    None => retour::Page::vide(404),
                }
            }
            .boxed()
        });
        let retour = Retour::ecouter(true, gestionnaire).await?;
        let parametres = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("callback_url", &format!("http://localhost:{}{RETOUR}", retour.port))
            .append_pair("code_challenge", &defi)
            .append_pair("code_challenge_method", "S256")
            .append_pair("key_label", &self.nom)
            .append_pair("state", &etat)
            .finish();
        let adresse = format!("{}/auth?{parametres}", self.site);
        let moi = self.moi.clone();
        let minuterie = tokio::spawn(async move {
            tokio::time::sleep(DIX_MINUTES).await;
            if let Some(moi) = moi.upgrade() {
                let attend = moi
                    .etat()
                    .attente
                    .as_ref()
                    .is_some_and(|attente| attente.numero == numero);
                if attend {
                    moi.etat().erreur = Probleme::new(Code::OpenrouterPasTerminee).texte();
                    moi.finir(false);
                }
            }
        })
        .abort_handle();
        {
            let mut tenu = self.etat();
            tenu.attente = Some(Attente {
                numero,
                etat,
                verifieur,
                retour,
                minuterie,
                echange: None,
                page: adresse.clone(),
                ouverte: Instant::now(),
            });
            tenu.erreur = String::new();
            tenu.faite = None;
        }
        (self.ouvrir)(&adresse);
        Ok(json!({ "url": adresse }))
    }

    /// La connexion s'arrête : sa page ne l'écoute plus, un échange en cours est laissé. `doucement` : une fois la
    /// page qui répond au navigateur partie.
    fn finir(&self, doucement: bool) {
        let attente = self.etat().attente.take();
        if let Some(attente) = attente {
            attente.minuterie.abort();
            if !doucement && let Some(echange) = &attente.echange {
                echange.annuler();
            }
            attente.retour.fermer(doucement);
        }
    }

    pub fn annuler(&self) {
        self.finir(false);
    }

    async fn retour(&self, demande: retour::Demande, numero: u64) -> retour::Page {
        if demande.chemin != RETOUR || !demande.get {
            return retour::Page::vide(404);
        }
        // Un navigateur qui lit la page d'avance n'est pas l'utilisateur qui revient : il ne finit pas la connexion
        // et ne dépense pas son code.
        let but = ["sec-purpose", "purpose"]
            .iter()
            .filter_map(|nom| demande.entetes.get(*nom).and_then(|valeur| valeur.to_str().ok()))
            .collect::<Vec<_>>()
            .join(" ")
            .to_lowercase();
        if but.contains("prefetch") || but.contains("prerender") {
            return retour::Page::vide(503);
        }
        let perimee = || retour::Page::message(400, &Probleme::new(Code::ConnexionPagePerimee).texte());
        let (attendu, verifieur, echange) = {
            let mut etat = self.etat();
            let Some(attente) = etat.attente.as_mut().filter(|attente| attente.numero == numero) else {
                return perimee();
            };
            let code = demande.parametre("code").filter(|code| !code.is_empty());
            let etat_donne = demande.parametre("state").filter(|etat| !etat.is_empty());
            if code.is_some() && etat_donne != Some(attente.etat.as_str()) {
                return perimee();
            }
            if code.is_some() && attente.echange.is_some() {
                // Un code ne sert qu'une fois : la même page rouverte pendant l'échange n'attend rien.
                return retour::Page::message(409, &Probleme::new(Code::OpenrouterDejaEnCours).texte());
            }
            let echange = code.map(|_| {
                let annulation = Annulation::new();
                attente.echange = Some(annulation.clone());
                annulation
            });
            (attente.etat.clone(), attente.verifieur.clone(), echange)
        };
        let Some(code) = demande.parametre("code").filter(|code| !code.is_empty()) else {
            // Refusée dans la page d'OpenRouter, qui ne rend alors pas d'état : aucune clé n'a été faite.
            if demande
                .parametre("state")
                .is_some_and(|etat| !etat.is_empty() && etat != attendu)
            {
                return perimee();
            }
            let erreur = Probleme::new(Code::OpenrouterRefuseeDansLaPage).texte();
            self.etat().erreur = erreur.clone();
            self.finir(true);
            return retour::Page::message(400, &erreur);
        };
        let echange = echange.unwrap_or_default();
        let page = match self.echanger_et_garder(code, &verifieur, &echange).await {
            Ok(id) => {
                {
                    let mut etat = self.etat();
                    etat.faite = Some(id.to_string());
                    etat.erreur = String::new();
                }
                // Le chat qui répond avec OpenRouter prend la nouvelle clé maintenant, pas au prochain lancement.
                (self.enregistree)(id).await;
                retour::Page::message(200, &Probleme::new(Code::OpenrouterConnecte).texte())
            }
            Err(probleme) => {
                let erreur = probleme.texte();
                self.etat().erreur = erreur.clone();
                retour::Page::message(400, &erreur)
            }
        };
        let encore = self
            .etat()
            .attente
            .as_ref()
            .is_some_and(|attente| attente.numero == numero);
        if encore {
            self.finir(true);
        }
        page
    }

    /// Le code et son vérificateur échangés contre une clé du compte, gardée comme une clé collée : dans la
    /// connexion d'OpenRouter s'il y en a une (son modèle gardé), sinon avec le routeur gratuit, jusqu'à ce que
    /// l'utilisateur choisisse un modèle dans la barre du chat.
    async fn echanger_et_garder(
        &self,
        code: &str,
        verifieur: &str,
        annulation: &Annulation,
    ) -> Result<uuid::Uuid, Probleme> {
        let cle = self.echanger(code, verifieur, annulation).await?;
        let existante = self.connexions.du_fournisseur("openrouter").await?;
        let mut saisie = match &existante {
            Some(existante) => existante.connexion.json(),
            None => serde_json::Map::new(),
        };
        saisie.insert("preset".into(), json!("openrouter"));
        saisie.insert("name".into(), json!("OpenRouter"));
        saisie.insert("baseUrl".into(), json!(self.api));
        let modele = existante
            .map(|existante| existante.connexion.champs.modele)
            .unwrap_or_else(|| ROUTEUR_GRATUIT.into());
        saisie.insert("model".into(), json!(modele));
        saisie.insert("key".into(), json!(cle));
        let gardee = self.connexions.garder(&Value::Object(saisie)).await?;
        super::connexions::id_donne(gardee.get("id"))
    }

    async fn echanger(&self, code: &str, verifieur: &str, annulation: &Annulation) -> Result<String, Probleme> {
        let hote = hote_de(&self.api);
        let corps = json!({ "code": code, "code_verifier": verifieur, "code_challenge_method": "S256" });
        let requete = axolithe_net::client()?
            .post(format!("{}/auth/keys", self.api))
            .header("Content-Type", "application/json")
            .body(axolithe_agent::json::ecrire(&corps));
        let lu = async {
            let reponse = reseau::envoyer(requete, &hote).await?;
            let statut = reponse.status();
            Ok((statut, reseau::texte(reponse).await))
        };
        let (statut, dit) = match reseau::borne(lu, annulation, Some(TRENTE_SECONDES), &hote).await {
            Ok(lu) => lu,
            Err(Echec::Arrete) => return Err(Probleme::new(Code::OpenrouterAnnulee)),
            Err(echec) => return Err(echec.probleme()),
        };
        if !statut.is_success() {
            return Err(refus_de_l_echange(statut.as_u16(), &json!(dit)));
        }
        let cle = lire_json(&dit).and_then(|corps| corps.get("key").cloned());
        match cle {
            Some(cle) if vrai(&cle) && cle.is_string() => cle_d_api(Some(&cle)),
            Some(_) | None => Err(Probleme::new(Code::OpenrouterSansCle)),
        }
    }

    pub fn fermer(&self) {
        self.finir(false);
    }
}
