//! Les modèles de chat distants et les comptes de l'utilisateur (Paramètres › Moodix AI, la barre du chat) :
//! `/api/remote/*` (étape 6, `moodix-distants`). Les clés et les jetons restent au serveur : la page apprend
//! seulement qu'il y en a un.

use std::collections::HashMap;
use std::sync::Arc;

use axum::Router;
use axum::extract::{Query, Request, State};
use axum::http::StatusCode;
use axum::routing::{get as route_get, post as route_post};
use moodix_core::coffre::Coffre;
use moodix_core::file::{Acces, Demande, Genre, Lieu, Place, Politique, Refus};
use moodix_core::{Annulation, Code, Probleme};
use moodix_distants::adresses::Adresses;
use moodix_distants::chatgpt::{self, CompteChatGpt};
use moodix_distants::claude::{self, AccesClaude};
use moodix_distants::compatible::{self, Allegement};
use moodix_distants::connexions::{self, Connexions, FOURNISSEURS, presets_json};
use moodix_distants::modele::{ModeleDistant, brouillon};
use moodix_distants::openrouter::ConnexionOpenRouter;
use moodix_distants::reseau::TRENTE_SECONDES;
use moodix_distants::{Echec, Reponse};
use moodix_store::Base;
use serde_json::{Map, Value, json};
use uuid::Uuid;

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};

/// Les modèles distants du serveur : les connexions, le modèle du chat, les comptes.
pub struct Distants {
    pub connexions: Arc<Connexions>,
    pub modele: Arc<ModeleDistant>,
    pub openrouter: Arc<ConnexionOpenRouter>,
}

impl Distants {
    /// Les fournisseurs à leurs vraies adresses, sauf le faux d'une compilation de mise au point
    /// (`MOODIX_FOURNISSEURS`) : alors aucun navigateur ne s'ouvre, l'adresse va au journal.
    pub async fn new(base: Base, coffre: Arc<dyn Coffre>) -> Self {
        let adresses = Adresses::du_lancement();
        let faux = adresses != Adresses::officielles();
        let ouvrir: chatgpt::Ouvrir = Arc::new(move |adresse: &str| {
            if faux {
                tracing::info!("Page de connexion (non ouverte : faux fournisseur) : {adresse}");
            } else {
                moodix_machine::systeme::ouvrir_lien(adresse);
            }
        });
        let connexions = Arc::new(Connexions::new(base, coffre.clone()));
        let compte = CompteChatGpt::new(
            coffre,
            adresses.chatgpt_connexion.clone(),
            adresses.chatgpt_api.clone(),
            ouvrir.clone(),
            chatgpt::horloge_du_systeme(),
        );
        let acces = AccesClaude {
            adresse: adresses.claude.clone(),
            reessais: claude::REESSAIS,
        };
        let modele = Arc::new(ModeleDistant::new(
            connexions.clone(),
            compte,
            acces,
            chatgpt::horloge_du_systeme(),
        ));
        modele.charger().await;
        let suivi = modele.clone();
        let openrouter = ConnexionOpenRouter::new(
            connexions.clone(),
            adresses.openrouter_site,
            adresses.openrouter_api,
            ouvrir,
            // Le chat qui répond avec OpenRouter prend sa nouvelle clé tout de suite.
            Arc::new(move |id| {
                let suivi = suivi.clone();
                Box::pin(async move {
                    if let Err(probleme) = suivi.changee(id).await {
                        tracing::warn!("Connexion OpenRouter relue : {probleme}");
                    }
                })
            }),
        );
        Distants {
            connexions,
            modele,
            openrouter,
        }
    }

    /// Les pages de connexion fermées à l'arrêt.
    pub fn fermer(&self) {
        self.modele.chatgpt.fermer();
        self.openrouter.fermer();
    }
}

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/remote", route_get(vue))
        .route("/api/remote/options", route_get(options))
        .route("/api/remote/provider", route_post(fournisseur))
        .route("/api/remote/forget", route_post(oublier))
        .route("/api/remote/choice", route_post(choix))
        .route("/api/remote/claude/install", route_post(installer_claude))
        .route("/api/remote/save", route_post(garder))
        .route("/api/remote/remove", route_post(retirer))
        .route("/api/remote/select", route_post(choisir))
        .route("/api/remote/test", route_post(essayer))
        .route("/api/remote/models", route_post(lister))
        .route("/api/remote/chatgpt/start", route_post(chatgpt_commencer))
        .route("/api/remote/chatgpt/cancel", route_post(chatgpt_annuler))
        .route("/api/remote/openrouter/start", route_post(openrouter_commencer))
        .route("/api/remote/openrouter/cancel", route_post(openrouter_annuler))
}

/// Ce que les réglages montrent des modèles distants : les connexions (s'il y a une clé), les comptes.
async fn la_vue(etat: &Etat) -> Result<Map<String, Value>, Probleme> {
    let distants = &etat.distants;
    let mut vue = match distants.connexions.liste().await? {
        Value::Object(liste) => liste,
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) => Map::new(),
    };
    vue.insert("presets".into(), presets_json());
    vue.insert("chatgpt".into(), distants.modele.chatgpt.statut().await?);
    vue.insert("openrouter".into(), distants.openrouter.statut());
    // La bibliothèque de Claude n'existe plus : ses appels sont ceux de Moodix, toujours prêts.
    vue.insert("claude".into(), json!({ "library": "ready", "error": "" }));
    Ok(vue)
}

/// La vue et l'état du serveur, comme la plupart de ces routes répondent.
async fn vue_et_statut(etat: &Etat, mut avant: Map<String, Value>) -> Resultat {
    avant.extend(la_vue(etat).await?);
    avant.insert("status".into(), crate::routes::systeme::statut(etat));
    Ok(json(StatusCode::OK, &Value::Object(avant)))
}

async fn corps_objet(requete: Request) -> Result<Map<String, Value>, Probleme> {
    let (parties, corps) = requete.into_parts();
    corps::objet(&parties.headers, corps, corps::LIMITE).await
}

/// Le modèle du chat change de main : jamais pendant une réponse ni une création. `refus` : la phrase de ce qui
/// tient la place (une réponse : « Une réponse est en cours » ; une création ou autre chose : `autre`).
async fn tenir_le_chat(etat: &Etat, autre: Code) -> Result<Place, Probleme> {
    let demande = Demande::new(
        Genre::ChargementModeleChat,
        &[(Lieu::ModeleChat, Acces::Seul), (Lieu::MoteurCreation, Acces::Partage)],
        false,
    );
    etat.file
        .prendre(demande, Politique::SiLibre)
        .await
        .map_err(|refus| match refus {
            Refus::Occupe {
                par: Genre::ReponseChat | Genre::DemandeChat,
            } => Probleme::new(Code::DistantReponseEnCours),
            Refus::Fermee => Probleme::new(Code::ApplicationFermeture),
            Refus::Occupe { .. } | Refus::Annule => Probleme::new(autre),
        })
}

async fn vue(State(etat): State<Etat>) -> Resultat {
    Ok(json(StatusCode::OK, &Value::Object(la_vue(&etat).await?)))
}

/// Ce que la barre du chat propose pour le modèle distant ; `null` pour le modèle local.
async fn options(State(etat): State<Etat>, Query(question): Query<HashMap<String, String>>) -> Resultat {
    let encore = question.get("again").map(String::as_str) == Some("1");
    let options = etat.distants.modele.options(encore, &Annulation::new()).await;
    Ok(json(StatusCode::OK, &json!({ "options": options })))
}

fn texte_de(entree: &Map<String, Value>, cle: &str) -> Option<String> {
    entree.get(cle).and_then(Value::as_str).map(str::to_string)
}

fn probleme_de(echec: Echec) -> Probleme {
    echec.probleme()
}

/// ChatGPT, Claude ou OpenRouter choisi pour le chat (son compte associé : une clé pour Claude). Sa connexion est
/// faite la première fois, avec un modèle qu'il propose.
async fn fournisseur(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = corps_objet(requete).await?;
    let _place = tenir_le_chat(&etat, Code::OperationEnCours).await?;
    let distants = &etat.distants;
    let nom = texte_de(&entree, "provider").unwrap_or_default();
    if !FOURNISSEURS.contains(&nom.as_str()) {
        return Err(Probleme::new(Code::DistantFournisseurInconnu).into());
    }
    let existante = distants.connexions.du_fournisseur(&nom).await?;
    let mut modele = existante
        .as_ref()
        .map(|existante| existante.connexion.champs.modele.clone());
    let mut cle_gardee = None;
    let annulation = Annulation::new();
    match nom.as_str() {
        "chatgpt" => {
            let compte = distants.modele.chatgpt.statut().await?;
            if compte["expired"] == json!(true) {
                return Err(Probleme::new(Code::ChatgptConnexionExpiree).into());
            }
            if compte["connected"] != json!(true) {
                return Err(Probleme::new(Code::ChatgptConnectezVous).into());
            }
            // Ses modèles demandés à chaque choix, avant que rien ne change : un compte qui ne peut plus servir dit
            // pourquoi là où il a été choisi.
            let listes = distants
                .modele
                .chatgpt
                .modeles(&annulation)
                .await
                .map_err(probleme_de)?;
            let Some(premier) = listes.first() else {
                return Err(Probleme::new(Code::ChatgptAucunModele).into());
            };
            if !modele
                .as_ref()
                .is_some_and(|modele| listes.iter().any(|offert| &offert.id == modele))
            {
                modele = Some(premier.id.clone());
            }
        }
        "claude" => {
            let donnee = entree
                .get("key")
                .and_then(Value::as_str)
                .filter(|cle| !moodix_distants::js::sans_blancs(cle).is_empty());
            let cle = match donnee {
                Some(cle) => connexions::cle_d_api(Some(&json!(cle)))?,
                None => existante
                    .as_ref()
                    .map(|existante| existante.cle.clone())
                    .unwrap_or_default(),
            };
            if cle.is_empty() {
                return Err(Probleme::new(Code::ClaudeCollezLaCle).into());
            }
            // La clé vérifiée par la liste de ses modèles, avant d'être gardée.
            let listes = distants
                .modele
                .claude
                .modeles(&cle, &annulation)
                .await
                .map_err(probleme_de)?;
            if !modele
                .as_ref()
                .is_some_and(|modele| listes.iter().any(|offert| &offert.id == modele))
            {
                modele = listes
                    .iter()
                    .find(|offert| offert.id == claude::PAR_DEFAUT)
                    .or(listes.first())
                    .map(|offert| offert.id.clone());
            }
            cle_gardee = Some(cle);
        }
        _ => {
            if !existante.as_ref().is_some_and(|existante| !existante.cle.is_empty()) {
                return Err(Probleme::new(Code::OpenrouterConnectezVous).into());
            }
        }
    }
    let mut saisie = existante
        .as_ref()
        .map(|existante| existante.connexion.json())
        .unwrap_or_default();
    saisie.insert("preset".into(), json!(nom));
    saisie.insert("model".into(), modele.map(Value::String).unwrap_or(Value::Null));
    let vision = existante
        .as_ref()
        .map(|existante| existante.connexion.champs.vision)
        .unwrap_or(nom != "openrouter");
    saisie.insert("vision".into(), json!(vision));
    if let Some(cle) = cle_gardee {
        saisie.insert("key".into(), json!(cle));
    }
    let gardee = distants.connexions.garder(&Value::Object(saisie)).await?;
    let id = connexions::id_donne(gardee.get("id"))?;
    distants.modele.changee(id).await?;
    if distants.modele.utiliser(Some(id)).await? {
        // Le modèle local quitte la carte ; il repart quand un message en a besoin.
        etat.moteurs.chat.arreter().await;
    }
    // Ce que le modèle prend (images, contexte, forces), d'après sa liste ; une liste qui ne répond pas laisse ce
    // qui était gardé.
    if let Err(probleme) = distants.modele.choisir(gardee.get("model"), None).await {
        tracing::warn!("Modèles de {nom} : {probleme}");
    }
    vue_et_statut(&etat, Map::new()).await
}

/// Le compte d'un fournisseur retiré de cet ordinateur : sa connexion (et sa clé) partent ; le chat revient au
/// modèle local si c'était lui. La connexion d'abord : si elle ne peut pas partir, le compte reste connecté.
async fn oublier(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = corps_objet(requete).await?;
    let distants = &etat.distants;
    let nom = texte_de(&entree, "provider").unwrap_or_default();
    if !FOURNISSEURS.contains(&nom.as_str()) {
        return Err(Probleme::new(Code::DistantFournisseurInconnu).into());
    }
    let gardee = distants.connexions.du_fournisseur(&nom).await?;
    let utilisee = gardee.as_ref().is_some_and(|gardee| {
        distants
            .modele
            .connexion()
            .is_some_and(|connexion| connexion.connexion.id == gardee.connexion.id)
    });
    let _place = if utilisee {
        Some(
            tenir_le_chat(&etat, Code::DistantAttendreRetirerCompte)
                .await
                .map_err(|_| Probleme::new(Code::DistantAttendreRetirerCompte))?,
        )
    } else {
        None
    };
    if let Some(gardee) = &gardee {
        distants.connexions.retirer(gardee.connexion.id).await?;
        distants.modele.oubliee(gardee.connexion.id);
    }
    let mut avant = Map::new();
    if nom == "chatgpt"
        && let Value::Object(revoque) = distants.modele.chatgpt.se_deconnecter().await?
    {
        avant = revoque;
    }
    vue_et_statut(&etat, avant).await
}

/// Le modèle et la force choisis dans la barre du chat, gardés comme le dernier choix.
async fn choix(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = corps_objet(requete).await?;
    let _place = tenir_le_chat(&etat, Code::AttendreFinGeneration).await?;
    let options = etat
        .distants
        .modele
        .choisir(entree.get("model"), entree.get("effort"))
        .await?;
    Ok(json(
        StatusCode::OK,
        &json!({ "options": options, "status": crate::routes::systeme::statut(&etat) }),
    ))
}

/// La bibliothèque de Claude n'est plus à installer : la vue, comme avant.
async fn installer_claude(State(etat): State<Etat>) -> Resultat {
    Ok(json(StatusCode::ACCEPTED, &Value::Object(la_vue(&etat).await?)))
}

async fn garder(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = corps_objet(requete).await?;
    let gardee = etat.distants.connexions.garder(&Value::Object(entree)).await?;
    etat.distants
        .modele
        .changee(connexions::id_donne(gardee.get("id"))?)
        .await?;
    let mut avant = Map::new();
    avant.insert("saved".into(), gardee);
    vue_et_statut(&etat, avant).await
}

async fn retirer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = corps_objet(requete).await?;
    let id = connexions::id_donne(entree.get("id"))?;
    let utilisee = etat
        .distants
        .modele
        .connexion()
        .is_some_and(|connexion| connexion.connexion.id == id);
    let _place = if utilisee {
        Some(
            tenir_le_chat(&etat, Code::DistantAttendreRetirerModele)
                .await
                .map_err(|_| Probleme::new(Code::DistantAttendreRetirerModele))?,
        )
    } else {
        None
    };
    etat.distants.connexions.retirer(id).await?;
    etat.distants.modele.oubliee(id);
    vue_et_statut(&etat, Map::new()).await
}

/// La connexion qui répond au chat, ou le modèle local (`id` : null).
async fn choisir(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = corps_objet(requete).await?;
    let _place = tenir_le_chat(&etat, Code::OperationEnCours).await?;
    let id: Option<Uuid> = match entree.get("id") {
        None | Some(Value::Null) => None,
        Some(id) => Some(connexions::id_donne(Some(id))?),
    };
    // Un modèle distant choisi : le modèle local quitte la carte ; il repart quand un message en a besoin.
    if etat.distants.modele.utiliser(id).await? {
        etat.moteurs.chat.arreter().await;
    }
    vue_et_statut(&etat, Map::new()).await
}

/// « Tester la connexion » : ce que l'éditeur tient, enregistré ou non, sa clé gardée quand aucune n'est écrite.
async fn essayer(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = Value::Object(corps_objet(requete).await?);
    let brouillon = brouillon(&etat.distants.connexions, &entree, false).await?;
    let annulation = Annulation::new();
    let corps = compatible::corps_d_essai();
    let reponse = if brouillon.connexion.champs.preset == "chatgpt" {
        let reglage = chatgpt::Reglage {
            modele: brouillon.connexion.champs.modele.clone(),
            ..chatgpt::Reglage::default()
        };
        let compte = etat.distants.modele.chatgpt.clone();
        let travail = async move { compte.repondre(&corps, &reglage, false, &annulation).await };
        tokio::time::timeout(TRENTE_SECONDES, travail)
            .await
            .unwrap_or_else(|_| Err(Echec::dit(moodix_distants::reseau::lent("api.openai.com"))))
    } else {
        let allegement = Allegement {
            niveau: 0,
            retenir: Box::new(|_| {}),
        };
        compatible::demander(
            &brouillon,
            &corps,
            false,
            allegement,
            &annulation,
            Some(TRENTE_SECONDES),
        )
        .await
    }
    .map_err(probleme_de)?;
    let reponse = match reponse {
        Reponse::Entiere(entiere) => entiere,
        Reponse::Flux(_) => Value::Null,
    };
    let dit = compatible::reponse_d_essai(&reponse, &brouillon.connexion.champs.adresse)?;
    Ok(json(StatusCode::OK, &dit))
}

/// Les modèles qu'un service liste, pour le champ de l'éditeur.
async fn lister(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = Value::Object(corps_objet(requete).await?);
    let brouillon = brouillon(&etat.distants.connexions, &entree, true).await?;
    let annulation = Annulation::new();
    let modeles = if brouillon.connexion.champs.preset == "chatgpt" {
        serde_json::to_value(
            etat.distants
                .modele
                .chatgpt
                .modeles(&annulation)
                .await
                .map_err(probleme_de)?,
        )
        .map_err(Probleme::interne)?
    } else {
        let ids = compatible::lister(&brouillon, &annulation).await.map_err(probleme_de)?;
        Value::Array(ids.into_iter().map(|id| json!({ "id": id, "name": id })).collect())
    };
    Ok(json(StatusCode::OK, &json!({ "models": modeles })))
}

async fn chatgpt_commencer(State(etat): State<Etat>) -> Resultat {
    Ok(json(
        StatusCode::OK,
        &etat.distants.modele.chatgpt.se_connecter().await?,
    ))
}

async fn chatgpt_annuler(State(etat): State<Etat>) -> Resultat {
    etat.distants.modele.chatgpt.annuler_la_connexion();
    Ok(json(StatusCode::OK, &Value::Object(la_vue(&etat).await?)))
}

/// Une clé du compte OpenRouter de l'utilisateur, faite sans la copier : la connexion est enregistrée au retour.
async fn openrouter_commencer(State(etat): State<Etat>) -> Resultat {
    Ok(json(StatusCode::OK, &etat.distants.openrouter.commencer().await?))
}

async fn openrouter_annuler(State(etat): State<Etat>) -> Resultat {
    etat.distants.openrouter.annuler();
    Ok(json(StatusCode::OK, &Value::Object(la_vue(&etat).await?)))
}

/// Quand la clé de la connexion OpenRouter du chat est retirée ou remplacée, les créations cloud de ce compte sont
/// coupées (elles se payaient avec elle) : l'utilisateur les rallume lui-même.
pub fn suivre_les_cles(etat: &Etat) {
    let mut changees = etat.distants.connexions.cles_changees();
    let distant = etat.distant.clone();
    tokio::spawn(async move {
        loop {
            match changees.recv().await {
                Ok(preset) if preset == "openrouter" => {
                    if let Err(probleme) = distant
                        .cle_changee(moodix_create::distant::modele::Compte::OpenRouter)
                        .await
                    {
                        tracing::warn!("Créations OpenRouter non coupées : {probleme}");
                    }
                }
                Ok(_) => {}
                // Des changements manqués : par prudence, coupées aussi.
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                    if let Err(probleme) = distant
                        .cle_changee(moodix_create::distant::modele::Compte::OpenRouter)
                        .await
                    {
                        tracing::warn!("Créations OpenRouter non coupées : {probleme}");
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Closed) => return,
            }
        }
    });
}
