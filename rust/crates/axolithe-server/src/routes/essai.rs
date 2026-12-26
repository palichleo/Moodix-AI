//! Les routes de mise au point, pour le contrôle d'interface (scripts/check-ui.mjs, `AXOLITHE_CHECK_SERVEUR`). Compilées
//! seulement sans `--release` : le programme livré ne les a pas, et `axolithe-livrer` refuse un programme qui les aurait
//! (rust/ARCHITECTURE.md § 10). Derrière la même protection que toutes les routes (clé de la page, Host, Origin).
//!
//! `POST /api/essai/reprendre` `{dossier}` : les étapes du contrôle posent des prises, un registre des dépenses, des
//! clés, en écrivant les fichiers de l'ancien serveur dans un ancien dossier à part ; ce serveur les prend dans sa base
//! vivante, sans rien y remplacer (`axolithe_store::reprise::ajout`), comme sa reprise prend ceux d'un utilisateur.
//!
//! `POST /api/essai/fil` `{tour, conversationId, evenement}` : les étapes du chat imitent la réponse du modèle ; un
//! tour imité dit sur le fil ce qu'un vrai tour dirait, lu dans le type même que la boucle publie (`EvenementTour`) : un
//! événement que la boucle ne sait pas dire, ou un champ de trop, est refusé (400) et l'étape échoue. Le vrai tour est
//! vérifié par le juge (rust/juge/boucle.mjs).
//!
//! `POST /api/essai/apercu` `{conversationId, dossier, appel}` : une vraie maquette du dossier, montrée et vérifiée par la page
//! ouverte comme quand un modèle appelle `preview` avec ces arguments ; rend le texte qu'il lirait et ce que l'étape garde.
//!
//! `POST /api/essai/programme` `{conversationId, dossier, commande}` : un vrai programme lancé pour durer dans ce dossier, par
//! l'outil même que le modèle aurait (`shell`, `background`) : ce qui le suit, le montre et l'arrête est le vrai. Personne n'est
//! interrogé. Rend `{programme, lu}` : sa vue (null s'il n'est pas parti) et ce que le modèle lirait.
//!
//! `POST /api/essai/lecture` `{conversationId, dossier, appel}` : une vraie lecture des fichiers de ce dossier, comme quand un
//! modèle appelle `ask_each_file` avec ces arguments ; rend le texte qu'il lirait.
//!
//! `POST /api/essai/statut` : le serveur redit son état sur le fil (`etat`, ce que `/api/status` répond), quand une étape
//! cesse d'imiter un modèle prêt : la page servie par Rust ne relit pas `/api/status` d'elle-même, elle suit le fil.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use axolithe_agent::catalogue::{Catalogue, ContexteStudio};
use axolithe_boucle::evenement::{EvenementTour, publier};
use axolithe_core::{Annulation, Code, Probleme};
use axolithe_models::workflows;
use axolithe_outils::accord::{Accord, Contexte, Demande, Refus};
use axolithe_outils::apercu::{self, Montrer};
use axolithe_outils::chaque_fichier::{self, ChaqueFichier};
use axolithe_outils::commande::{self, Interprete};
use axolithe_outils::taille::MAX_OCTETS;
use axolithe_outils::{Boite, Limites, Options, Workspace, outils_d_agent};
use axolithe_store::programmes::Programme;
use axolithe_store::reprise::ajout::reprendre_en_ajout;
use axum::Router;
use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::routing::post as route_post;
use futures_util::future::BoxFuture;
use serde_json::{Value, json};

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};
use crate::routes::apercus::dessins::VitrineDuServeur;
use crate::routes::lectures::LecteurDuServeur;

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/essai/studio", route_post(studio))
        .route("/api/essai/reprendre", route_post(reprendre))
        .route("/api/essai/fil", route_post(dire))
        .route("/api/essai/apercu", route_post(montrer))
        .route("/api/essai/programme", route_post(laisser_tourner))
        .route("/api/essai/lecture", route_post(lire_chaque_fichier))
        .route("/api/essai/statut", route_post(redire_le_statut))
}

/// Le vrai catalogue du Studio sur une machine fictive où chaque modèle livré est disponible.
/// Le contrôle doit échouer dès qu'un de ces fichiers est illisible. Aucun moteur ne démarre.
async fn studio(State(etat): State<Etat>) -> Resultat {
    let vue = tokio::task::spawn_blocking(move || {
        let familles = &etat.catalogue.familles;
        let mut prets = Vec::new();
        for (id, chemin) in workflows::fichiers_du_dossier(&etat.catalogue.moteur.join("workflows"))? {
            let modele = workflows::lire(&chemin, &id, familles)?;
            prets.push(modele.avec_champ("ready", Value::Bool(true)).en_valeur());
        }
        let catalogue = Catalogue {
            workflows: &prets,
            familles,
        };
        // SeedVR2 sur une carte de 5 Go. Le × 4 d'une image de 1344 × 768 dépasse sa limite.
        let capacites = json!({"seedvr2": {"ready": true, "mediaType": "image", "reason": "", "maxPixels": 7_158_272}});
        let outils = catalogue.studio(ContexteStudio {
            capacites: capacites.as_object(),
            ..ContexteStudio::default()
        });
        Ok::<_, Probleme>(json!({"tools": outils, "video": catalogue.modeles_video(false)}))
    })
    .await
    .map_err(Probleme::interne)??;
    Ok(json(StatusCode::OK, &vue))
}

async fn reprendre(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let demande = corps::json(&entetes, corps, corps::LIMITE).await?;
    let dossier = demande
        .get("dossier")
        .and_then(Value::as_str)
        .map(PathBuf::from)
        .filter(|dossier| dossier.is_absolute())
        .ok_or_else(|| Probleme::new(Code::JsonInvalide))?;
    let rapport = tokio::task::spawn_blocking(move || {
        reprendre_en_ajout(&dossier, &etat.base, &etat.dossiers, etat.coffre.as_ref())
    })
    .await
    .map_err(Probleme::interne)??;
    Ok(json(StatusCode::OK, &json!({ "rapport": rapport.json() })))
}

/// Le tour, sa conversation et l'événement d'une demande de `/api/essai/fil`.
fn evenement_lu(demande: &Value) -> Result<(String, String, EvenementTour), Probleme> {
    let texte = |cle: &str| {
        demande
            .get(cle)
            .and_then(Value::as_str)
            .filter(|texte| !texte.is_empty())
            .map(str::to_string)
            .ok_or_else(|| Probleme::new(Code::JsonInvalide))
    };
    let evenement = serde_json::from_value(demande.get("evenement").cloned().unwrap_or(Value::Null))
        .map_err(|erreur| Probleme::new(Code::JsonInvalide).cause(erreur))?;
    Ok((texte("tour")?, texte("conversationId")?, evenement))
}

async fn dire(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let demande = corps::json(&entetes, corps, corps::LIMITE).await?;
    let (tour, conversation, evenement) = evenement_lu(&demande)?;
    publier(&etat.fil, &tour, &conversation, &evenement);
    Ok(json(StatusCode::OK, &json!({})))
}

async fn montrer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let demande = corps::json(&entetes, corps, corps::LIMITE).await?;
    let texte = |cle: &str| demande.get(cle).and_then(Value::as_str).unwrap_or_default();
    let workspace = Arc::new(Workspace::dossier(Path::new(texte("dossier")))?);
    let vitrine = VitrineDuServeur::new(&etat, texte("conversationId"));
    let boite = Boite::new(
        workspace.clone(),
        vec![Box::new(Montrer::new(workspace, None, vitrine))],
    );
    let contexte = Contexte {
        accord: &Refus,
        annulation: &Annulation::new(),
        lanceur: None,
        messager: None,
        ecoute: None,
        temoin: None,
    };
    let sortie = boite
        .appeler(apercu::NOM, &demande["appel"].to_string(), &contexte)
        .await?;
    let vue = axolithe_boucle::agent::apercu(&sortie.detail, &sortie.rendu);
    Ok(json(
        StatusCode::OK,
        &json!({ "texte": sortie.rendu.texte(), "apercu": vue.json() }),
    ))
}

/// L'accord que la page a déjà donné en demandant ce programme.
struct Donne;

impl Accord for Donne {
    fn demander<'a>(&'a self, _: &'a Demande) -> BoxFuture<'a, bool> {
        Box::pin(async { true })
    }
}

async fn laisser_tourner(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let demande = corps::json(&entetes, corps, corps::LIMITE).await?;
    let conversation = axolithe_store::conversations::verifier_id(demande.get("conversationId"))?;
    let texte = |cle: &str| demande.get(cle).and_then(Value::as_str).unwrap_or_default();
    let boite = outils_d_agent(Options {
        workspace: Workspace::dossier(Path::new(texte("dossier")))?,
        creation: false,
        limites: Limites {
            octets: MAX_OCTETS,
            dossier: None,
        },
        images: None,
        interprete: Some(Interprete::detecter()),
        web: None,
        recherche: None,
    })
    .avec_programmes(&etat.programmes.pour(&conversation));
    let contexte = Contexte {
        accord: &Donne,
        annulation: &Annulation::new(),
        lanceur: None,
        messager: None,
        ecoute: None,
        temoin: None,
    };
    let avant = super::programmes::dernier(&etat, &conversation).await?;
    let appel = json!({"command": texte("commande"), "background": true});
    let sortie = boite.appeler(commande::NOM, &appel.to_string(), &contexte).await?;
    // Refusé (une commande vide, huit qui tournent déjà), rien n'est parti : le dernier est celui d'avant.
    let apres = super::programmes::dernier(&etat, &conversation).await?;
    let numero = |un: &Option<Programme>| un.as_ref().map(|un| un.numero);
    let parti = apres.filter(|un| Some(un.numero) != numero(&avant));
    Ok(json(
        StatusCode::OK,
        &json!({ "programme": parti.map(|un| un.json()), "lu": sortie.rendu.texte() }),
    ))
}

async fn lire_chaque_fichier(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let demande = corps::json(&entetes, corps, corps::LIMITE).await?;
    let conversation = axolithe_store::conversations::verifier_id(demande.get("conversationId"))?;
    let dossier = demande.get("dossier").and_then(Value::as_str).unwrap_or_default();
    let workspace = Arc::new(Workspace::dossier(Path::new(dossier))?);
    let outil = ChaqueFichier::new(workspace.clone(), Arc::new(LecteurDuServeur::new(&etat, &conversation)));
    let contexte = Contexte {
        accord: &Donne,
        annulation: &Annulation::new(),
        lanceur: None,
        messager: None,
        ecoute: None,
        temoin: None,
    };
    let boite = Boite::new(workspace, vec![Box::new(outil)]);
    let sortie = boite
        .appeler(chaque_fichier::NOM, &demande["appel"].to_string(), &contexte)
        .await?;
    Ok(json(StatusCode::OK, &json!({ "lu": sortie.rendu.texte() })))
}

async fn redire_le_statut(State(etat): State<Etat>) -> Resultat {
    super::systeme::dire_statut(&etat);
    Ok(json(StatusCode::OK, &json!({})))
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn un_evenement_de_la_boucle_est_lu_un_autre_refuse() {
        let lu = evenement_lu(&json!({
            "tour": "t1", "conversationId": "c1",
            "evenement": { "quoi": "fin-de-reponse", "note": "", "fin": "stop" },
        }))
        .unwrap();
        assert_eq!(
            lu,
            (
                "t1".to_string(),
                "c1".to_string(),
                EvenementTour::FinDeReponse {
                    note: String::new(),
                    fin: "stop".into()
                }
            )
        );
        for refuse in [
            json!({ "tour": "t1", "conversationId": "c1", "evenement": { "quoi": "inconnu" } }),
            json!({ "tour": "t1", "conversationId": "c1", "evenement": { "quoi": "note", "note": "n", "plus": 1 } }),
            json!({ "tour": "t1", "conversationId": "c1", "evenement": { "quoi": "note" } }),
            json!({ "tour": "", "conversationId": "c1", "evenement": { "quoi": "silence" } }),
            json!({ "conversationId": "c1", "evenement": { "quoi": "silence" } }),
        ] {
            assert_eq!(evenement_lu(&refuse).unwrap_err().code, Code::JsonInvalide, "{refuse}");
        }
    }
}
