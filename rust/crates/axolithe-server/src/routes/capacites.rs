//! La table des modèles et les choix de l'utilisateur (lib/model-routes.mjs, lib/model-director.mjs) :
//! `GET /api/capabilities`, le modèle par défaut d'un usage, « Quand il le choisit », un modèle CLOUD ajouté à la
//! liste (`/api/cloud/models`). L'état se lit ici (les workflows du catalogue, les choix gardés dans les réglages, les
//! modèles des comptes cloud qui créent et leurs prix) ; la table, les défauts et les refus sont ceux
//! d'`axolithe_agent` (table, choix, directeur). La création le lit aussi, par `DirecteurDuServeur`.

use axolithe_agent::catalogue::Catalogue;
use axolithe_agent::choix::{self, Choix};
use axolithe_agent::directeur::{self, Etat as EtatDirecteur};
use axolithe_agent::table;
use axolithe_core::{Code, Probleme};
use axolithe_create::distant::Distant;
use axolithe_create::distant::table::Entree;
use axolithe_create::monde::{Directeur, Dirige, Dirigee, Futur};
use axolithe_store::reglages::{self, Cle};
use axum::Router;
use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::routing::{get as route_get, post as route_post};
use serde_json::{Map, Value, json};

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/capabilities", route_get(la_table))
        .route("/api/capabilities/default", route_post(poser_le_defaut))
        .route("/api/capabilities/words", route_post(poser_les_mots))
        .route("/api/cloud/models", route_post(poser_un_modele_cloud))
}

/// Les choix gardés (la ligne `model-choices` des réglages), tels qu'écrits.
pub(crate) async fn choix_gardes(etat: &Etat) -> Result<Option<Value>, Probleme> {
    reglages::lire(&etat.base, Cle::ChoixModeles).await
}

/// Comment l'état se lit (`state({ wait, local })`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Lecture {
    /// Les catalogues des comptes relus s'il le faut, attendus (une demande de création, un modèle ajouté).
    Attendre,
    /// Ce que les catalogues gardent, sans attendre le réseau (la page, un message).
    Garde,
    /// Les modèles de cet ordinateur seuls, sans les mots de l'utilisateur (le Studio).
    Locale,
}

/// L'état du directeur (`state()`) : les entrées de la table (locales puis cloud), mots de l'utilisateur appliqués,
/// les prix publiés du cloud, et les défauts ; avec les entrées cloud typées, pour une proposition.
pub async fn etat_du_directeur(etat: &Etat, lecture: Lecture) -> Result<(EtatDirecteur, Vec<Entree>), Probleme> {
    let workflows = crate::routes::catalogue::liste_actuelle(etat).await?;
    let choix = Choix::lire(choix_gardes(etat).await?.as_ref());
    let mut nuages = match lecture {
        Lecture::Locale => Vec::new(),
        Lecture::Attendre | Lecture::Garde => {
            let modeles = etat
                .distant
                .modeles(&choix.added, lecture == Lecture::Attendre)
                .await
                .unwrap_or_default();
            axolithe_create::distant::table::entrees(&modeles, Some(&choix.added), &choix.offered)
        }
    };
    Distant::prix_de_tout(&mut nuages);
    let familles = etat.modeles.familles.clone();
    let nuages_lus: Vec<Value> = nuages.iter().map(Entree::json).collect();
    let lu = tokio::task::spawn_blocking(move || {
        let catalogue = Catalogue {
            workflows: &workflows,
            familles: &familles,
        };
        let mut entrees = table::entrees_de_la_table(&catalogue, &[], Some(&choix.added), &choix.offered)?;
        entrees.extend(nuages_lus);
        if lecture != Lecture::Locale {
            directeur::appliquer_mots(&mut entrees, &choix);
        }
        Ok::<_, Probleme>(EtatDirecteur::nouveau(entrees, choix))
    })
    .await
    .map_err(Probleme::interne)??;
    Ok((lu, nuages))
}

/// Rien de choisi et aucun compte qui crée (`#idle`) : la table n'a rien à changer, et les workflows ne sont pas lus.
pub async fn au_repos(etat: &Etat) -> bool {
    let choix = Choix::lire(choix_gardes(etat).await.ok().flatten().as_ref());
    choix.vides() && !etat.distant.cree().await.unwrap_or(false)
}

/// Le modèle LOCAL choisi par défaut, par verbe du Studio (`firsts`) : vide au repos.
pub async fn premiers(etat: &Etat) -> Map<String, Value> {
    if au_repos(etat).await {
        return Map::new();
    }
    match etat_du_directeur(etat, Lecture::Locale).await {
        Ok((lu, _)) => directeur::premiers(&lu.entrees, &lu.defauts),
        Err(_) => Map::new(),
    }
}

/// La page Modèles (`table()`), avec ce que le cloud fait : un compte qui crée, un catalogue qui se lit encore.
async fn la_page(etat: &Etat, lu: &EtatDirecteur) -> Value {
    let cree = etat.distant.cree().await.unwrap_or(false);
    let lit = etat.distant.lit_des_catalogues();
    directeur::table_de_la_page(&lu.entrees, &lu.choix, &lu.defauts, cree, lit)
}

pub async fn la_table_lue(etat: &Etat) -> Result<Value, Probleme> {
    let (lu, _) = etat_du_directeur(etat, Lecture::Garde).await?;
    Ok(la_page(etat, &lu).await)
}

async fn la_table(State(etat): State<Etat>) -> Resultat {
    Ok(json(StatusCode::OK, &la_table_lue(&etat).await?))
}

async fn corps_objet(requete: Request) -> Result<Map<String, Value>, Probleme> {
    let (parties, corps) = requete.into_parts();
    corps::objet(&parties.headers, corps, corps::LIMITE).await
}

/// `{ usage, model }` ; `model` nul : l'usage est rendu à Axolithe. Le modèle qu'Axolithe prendrait de lui-même, remis
/// par défaut, retire le choix.
async fn poser_le_defaut(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = corps_objet(requete).await?;
    let usage = entree.get("usage").cloned().unwrap_or(Value::Null);
    let mut id = entree.get("model").filter(|m| !m.is_null()).cloned();
    if let Some(demande) = id.clone() {
        let (lu, _) = etat_du_directeur(&etat, Lecture::Attendre).await?;
        let Some(modele) = lu.entrees.iter().find(|e| e.get("id") == Some(&demande)) else {
            return Err(Probleme::new(Code::AgentModeleInconnu).into());
        };
        let nom = axolithe_agent::valeur::dit(modele.get("name"));
        let sert = usage
            .as_str()
            .is_some_and(|u| axolithe_agent::valeur::contient(modele.get("usages"), u));
        if !sert {
            return Err(Probleme::new(Code::AgentNeFaitPasCela).avec("nom", nom).into());
        }
        if modele.get("where").and_then(Value::as_str) == Some("cloud")
            && modele.get("ready") != Some(&Value::Bool(true))
        {
            let raison = axolithe_agent::valeur::dit(modele.get("reason"));
            return Err(Probleme::new(Code::AgentModeleSansPrix)
                .avec("nom", nom)
                .avec("raison", raison)
                .into());
        }
        let implicite = usage.as_str().and_then(|u| table::defaut_implicite(u, &lu.entrees));
        if demande.as_str().is_some() && demande.as_str() == implicite.as_deref() {
            id = None;
        }
    }
    reglages::changer(&etat.base, Cle::ChoixModeles, move |avant| {
        choix::poser_le_defaut(avant, &usage, id.as_ref())
    })
    .await?;
    Ok(json(StatusCode::OK, &la_table_lue(&etat).await?))
}

/// `{ model, text }` ; `text` nul : « Rétablir » le texte d'origine.
async fn poser_les_mots(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = corps_objet(requete).await?;
    let modele = entree.get("model").cloned().unwrap_or(Value::Null);
    let texte = entree.get("text");
    let (le_sien, dits) = (modele.clone(), texte.cloned());
    reglages::changer(&etat.base, Cle::ChoixModeles, move |avant| {
        choix::poser_les_mots(avant, &le_sien, dits.as_ref())
    })
    .await?;
    let (lu, _) = etat_du_directeur(&etat, Lecture::Attendre).await?;
    let trouve = lu.entrees.iter().find(|e| e.get("id") == Some(&modele));
    let dit = |cle: &str| {
        trouve
            .and_then(|e| e.get(cle))
            .filter(|v| !v.is_null())
            .cloned()
            .unwrap_or(json!(""))
    };
    let change = texte
        .and_then(Value::as_str)
        .is_some_and(|t| !axolithe_store::js::sans_espaces_autour(t).is_empty());
    Ok(json(
        StatusCode::OK,
        &json!({"model": modele, "words": dit("description"), "original": dit("original"), "changed": change}),
    ))
}

/// `POST /api/cloud/models` : `{ model, added?, offered? }`, un modèle CLOUD ajouté à la liste (ou retiré), proposé à
/// Axolithe ou non. Un modèle ajouté est lu en entier avant la réponse : la table rendue a déjà son prix.
async fn poser_un_modele_cloud(State(etat): State<Etat>, requete: Request) -> Resultat {
    let entree = corps_objet(requete).await?;
    let modele = entree.get("model").cloned().unwrap_or(Value::Null);
    if let Some(ajoute) = entree.get("added").and_then(Value::as_bool) {
        let le_sien = modele.clone();
        reglages::changer(&etat.base, Cle::ChoixModeles, move |avant| {
            choix::poser_l_ajout(avant, &le_sien, ajoute)
        })
        .await?;
    }
    if let Some(offert) = entree.get("offered").filter(|o| o.is_boolean()).cloned() {
        reglages::changer(&etat.base, Cle::ChoixModeles, move |avant| {
            choix::poser_l_offre(avant, &modele, &offert)
        })
        .await?;
    }
    if entree.get("added") == Some(&Value::Bool(true)) {
        let _ = etat_du_directeur(&etat, Lecture::Attendre).await;
    }
    Ok(json(StatusCode::OK, &la_table_lue(&etat).await?))
}

/// Le directeur des modèles, vu de la création (`steer`, puis `cloud.propose`).
#[derive(Default)]
pub struct DirecteurDuServeur(std::sync::OnceLock<std::sync::Weak<crate::etat::Interieur>>);

impl DirecteurDuServeur {
    pub fn lier(&self, etat: &Etat) {
        let _ = self.0.set(etat.faible());
    }

    fn etat(&self) -> Result<Etat, Probleme> {
        self.0
            .get()
            .and_then(Etat::depuis)
            .ok_or_else(|| Probleme::new(Code::ApplicationFermeture))
    }
}

impl Directeur for DirecteurDuServeur {
    fn diriger<'a>(&'a self, demande: Dirigee<'a>) -> Futur<'a, Result<Option<Dirige>, Probleme>> {
        Box::pin(async move {
            let etat = self.etat()?;
            if au_repos(&etat).await {
                return Ok(None);
            }
            let (lu, _) = etat_du_directeur(&etat, Lecture::Attendre).await?;
            let dirige = directeur::diriger(
                &lu.entrees,
                &lu.defauts,
                demande.verbe,
                demande.arguments,
                demande.a_la_main,
                demande.donnees,
            )?;
            Ok(dirige.map(|dirige| match dirige {
                directeur::Dirige::Local { arguments, notes } => Dirige::Local { arguments, notes },
                directeur::Dirige::Cloud {
                    entree,
                    arguments,
                    notes,
                } => Dirige::Cloud {
                    entree,
                    arguments,
                    notes,
                },
            }))
        })
    }

    fn proposer_cloud(
        &self,
        entree: Value,
        demande: axolithe_create::distant::creation::Proposer,
    ) -> Futur<'_, Result<Value, Probleme>> {
        Box::pin(async move {
            let etat = self.etat()?;
            let (_, nuages) = etat_du_directeur(&etat, Lecture::Attendre).await?;
            let id = entree.get("id").and_then(Value::as_str).unwrap_or_default();
            let Some(trouvee) = nuages.iter().find(|nuage| nuage.id == id) else {
                return Err(Probleme::new(Code::AgentModeleCloudInconnu));
            };
            etat.distant.proposer(trouvee, demande).await
        })
    }
}
