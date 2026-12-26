//! Les modèles de chat distants et les comptes de l'utilisateur (Paramètres › Axolithe, la barre du chat) :
//! `/api/remote/*` (étape 6, `axolithe-distants`). Les clés et les jetons restent au serveur : la page apprend
//! seulement qu'il y en a un.

use std::collections::HashMap;

use axolithe_core::file::{Acces, Demande, Genre, Lieu, Place, Politique, Refus};
use axolithe_core::{Annulation, Code, Probleme};
use axolithe_distants::chatgpt;
use axolithe_distants::compatible::{self, Allegement};
use axolithe_distants::connexions::{self, FOURNISSEURS, presets_json};
use axolithe_distants::modele::brouillon;
use axolithe_distants::openrouter;
use axolithe_distants::reseau::TRENTE_SECONDES;
use axolithe_distants::{Echec, Reponse};
use axolithe_engines::llama::Raison;
use axum::Router;
use axum::extract::{Query, Request, State};
use axum::http::StatusCode;
use axum::routing::{get as route_get, post as route_post};
use serde_json::{Map, Value, json};

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};

/// Les modèles distants du serveur : les connexions, le modèle du chat, les comptes.
pub use axolithe_distants::ensemble::Ensemble as Distants;

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/remote", route_get(vue))
        .route("/api/remote/options", route_get(options))
        .route("/api/remote/provider", route_post(fournisseur))
        .route("/api/remote/forget", route_post(oublier))
        .route("/api/remote/choice", route_post(choix))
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
    Ok(vue)
}

/// La vue et l'état du serveur, comme la plupart de ces routes répondent.
async fn vue_et_statut(etat: &Etat, mut avant: Map<String, Value>) -> Resultat {
    // Le modèle qui répond a pu changer.
    etat.a_retenir.sonner();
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
pub(super) async fn tenir_le_chat(etat: &Etat, autre: Code) -> Result<ChatTenu, Probleme> {
    let mut tenu = ChatTenu {
        place: None,
        boucle: etat.boucle(),
        ecartees: etat.boucle().ecarter_les_suites().await,
    };
    let demande = Demande::new(
        Genre::ChargementModeleChat,
        &[(Lieu::ModeleChat, Acces::Seul), (Lieu::MoteurCreation, Acces::Partage)],
        false,
    );
    let place = etat
        .file
        .prendre(demande, Politique::SiLibre)
        .await
        .map_err(|refus| match refus {
            Refus::Occupe {
                par: Genre::ReponseChat | Genre::DemandeChat,
            } => Probleme::new(Code::DistantReponseEnCours),
            Refus::Fermee => Probleme::new(Code::ApplicationFermeture),
            Refus::Occupe { .. } => Probleme::new(autre),
        })?;
    tenu.place = Some(place);
    Ok(tenu)
}

/// Le modèle de chat tenu le temps d'en changer ; lâché, les suites écartées pour lui reprennent, avec le modèle choisi.
pub(super) struct ChatTenu {
    place: Option<Place>,
    boucle: axolithe_boucle::conduite::Boucle,
    ecartees: Vec<String>,
}

impl Drop for ChatTenu {
    fn drop(&mut self) {
        self.place.take();
        for conversation in std::mem::take(&mut self.ecartees) {
            let boucle = self.boucle.clone();
            tokio::spawn(async move { boucle.enchainer(conversation, None).await });
        }
    }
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

/// Le refus d'un serveur à une adresse, dit dans son éditeur : le champ de la clé est sous les yeux.
fn dans_l_editeur(echec: Echec) -> Probleme {
    let mut probleme = echec.probleme();
    if probleme.code == Code::DistantCleRefusee {
        probleme.code = Code::DistantCleDuChampRefusee;
    }
    probleme
}

/// ChatGPT, Claude ou OpenRouter choisi pour le chat (son compte associé : une clé pour Claude). Sa connexion est
/// faite la première fois, avec un modèle qu'il propose.
async fn fournisseur(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = corps_objet(requete).await?;
    let _place = tenir_le_chat(&etat, Code::OperationEnCours).await?;
    let nom = texte_de(&entree, "provider").unwrap_or_default();
    let (_, liberer) = etat
        .distants
        .associer(&nom, entree.get("key").and_then(Value::as_str))
        .await?;
    if liberer {
        // Le modèle local quitte la carte ; il repart quand un message en a besoin.
        etat.moteurs.chat.arreter_pour(Raison::ModeleEnLigne).await;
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

/// Le modèle et la force choisis dans la barre du chat, gardés comme le dernier choix. `id` : le modèle d'un autre
/// service, pris avec lui ; refusé, le chat garde le sien.
async fn choix(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = corps_objet(requete).await?;
    let _place = tenir_le_chat(&etat, Code::AttendreFinGeneration).await?;
    let modele = &etat.distants.modele;
    let options = match entree.get("id") {
        None => modele.choisir(entree.get("model"), entree.get("effort")).await?,
        Some(id) => {
            let id = connexions::id_donne(Some(id))?;
            let (options, liberer) = modele.choisir_ailleurs(id, entree.get("model")).await?;
            if liberer {
                etat.moteurs.chat.arreter_pour(Raison::ModeleEnLigne).await;
            }
            options
        }
    };
    Ok(json(
        StatusCode::OK,
        &json!({ "options": options, "status": crate::routes::systeme::statut(&etat) }),
    ))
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
    let modele = &etat.distants.modele;
    let quitte_le_local = match entree.get("id") {
        None | Some(Value::Null) => modele.utiliser(None).await?,
        Some(id) => modele.utiliser_si_sa_cle_vaut(connexions::id_donne(Some(id))?).await?,
    };
    // Un modèle distant choisi : le modèle local quitte la carte ; il repart quand un message en a besoin.
    if quitte_le_local {
        etat.moteurs.chat.arreter_pour(Raison::ModeleEnLigne).await;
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
            .unwrap_or_else(|_| Err(Echec::dit(axolithe_distants::reseau::lent("api.openai.com"))))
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
    .map_err(dans_l_editeur)?;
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
    // (20/12) OpenRouter et Claude par les noms de leur liste, comme pour le service en usage (le menu du modèle les
    // lit ainsi) : jamais l'identifiant seul, « ~recursive/flint-latest:free » pour « Recursive: Flint Latest (free) ».
    let modeles = match brouillon.connexion.champs.preset.as_str() {
        "chatgpt" => serde_json::to_value(
            etat.distants
                .modele
                .chatgpt
                .modeles(&annulation)
                .await
                .map_err(probleme_de)?,
        )
        .map_err(Probleme::interne)?,
        "openrouter" => serde_json::to_value(
            openrouter::modeles(&brouillon, &annulation)
                .await
                .map_err(probleme_de)?,
        )
        .map_err(Probleme::interne)?,
        "claude" => serde_json::to_value(
            etat.distants
                .modele
                .claude
                .modeles(&brouillon.cle, &annulation)
                .await
                .map_err(probleme_de)?,
        )
        .map_err(Probleme::interne)?,
        _ => {
            let ids = compatible::lister(&brouillon, &annulation)
                .await
                .map_err(dans_l_editeur)?;
            Value::Array(ids.into_iter().map(|id| json!({ "id": id, "name": id })).collect())
        }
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
                        .cle_changee(axolithe_create::distant::modele::Compte::OpenRouter)
                        .await
                    {
                        tracing::warn!("Créations OpenRouter non coupées : {probleme}");
                    }
                }
                Ok(_) => {}
                // Des changements manqués : par prudence, coupées aussi.
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                    if let Err(probleme) = distant
                        .cle_changee(axolithe_create::distant::modele::Compte::OpenRouter)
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
