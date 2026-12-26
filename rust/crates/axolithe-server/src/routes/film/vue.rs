//! Le film vu du Chat (`axolithe_create::film`) : `GET /api/film?projet=&id=` dit tout ce que la page en montre,
//! `POST /api/film` y change un réglage ou la longueur d'un plan et rend la même vue. `projet` : celui où l'on est, pour ses
//! prises et sa Distribution. L'événement `bobine` dit quand la
//! relire.

use std::collections::HashMap;

use axolithe_agent::catalogue::Catalogue;
use axolithe_agent::film::plans::Projet;
use axolithe_core::formats::Taille;
use axolithe_core::{Code, Probleme};
use axolithe_create::film::{EnFile, Film};
use axolithe_store::file_creations::{self, EtatDeLigne};
use axolithe_store::{bobines, vignettes};
use axum::Router;
use axum::body::Body;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::get;
use serde_json::{Map, Value, json};

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json as reponse};
use crate::routes::bobines::prises;
use crate::routes::file::pompe::SANS_MEMOIRE;
use crate::routes::{catalogue, donnees, exports, tours};

pub fn routes() -> Router<Etat> {
    Router::new().route("/api/film", get(lire).post(changer))
}

/// Ce qu'il faut du projet pour lire un film.
struct Lu {
    projet: String,
    bobine: Value,
    workflows: Vec<Value>,
    modeles: Vec<Value>,
    prises: Vec<Value>,
    membres: Vec<Value>,
    file: Vec<EnFile>,
    vignettes: HashMap<String, vignettes::Etat>,
}

impl Lu {
    async fn de(etat: &Etat, projet: &str, id: &str) -> Result<Lu, Probleme> {
        let bobine = bobines::lire(&etat.base, id).await?;
        // Sans historique, les prises d'un film sont celles de la conversation qui l'a fait.
        let conversation = bobine["plans"]
            .as_array()
            .into_iter()
            .flatten()
            .find_map(|plan| plan.pointer("/source/conversationId")?.as_str())
            .map(str::to_string);
        let mut prises = tours::creations_du_projet(etat, projet, conversation).await?;
        let d_ailleurs = prises::d_ailleurs(etat, &bobine, &prises).await?;
        prises.extend(d_ailleurs.into_iter().map(|citee| citee.vue_de(projet)));
        let workflows = catalogue::liste_actuelle(etat).await?;
        Ok(Lu {
            modeles: Catalogue {
                workflows: &workflows,
                familles: &etat.catalogue.familles,
            }
            .modeles_video(false),
            prises,
            membres: tours::membres_du_projet(etat, projet).await,
            file: en_file(etat, id).await?,
            vignettes: donnees::connues(etat).await?,
            projet: projet.to_string(),
            workflows,
            bobine,
        })
    }

    fn film<'a>(&'a self, etat: &'a Etat) -> Film<'a> {
        Film {
            bobine: &self.bobine,
            projet: Projet {
                prises: &self.prises,
                modeles: &self.modeles,
                membres: &self.membres,
            },
            catalogue: Catalogue {
                workflows: &self.workflows,
                familles: &etat.catalogue.familles,
            },
            file: &self.file,
        }
    }

    fn vue(&self, etat: &Etat) -> Value {
        let mut vue = Map::new();
        vue.insert("projet".into(), json!(self.projet));
        vue.extend(self.film(etat).vue(&|fiche, rang| self.adresses(etat, fiche, rang)));
        Value::Object(vue)
    }

    /// L'aperçu d'une prise et son fichier, tels que la galerie les donne ; rien quand il est effacé.
    fn adresses(&self, etat: &Etat, fiche: &Value, rang: usize) -> (Value, Value) {
        let vue = donnees::vue_galerie(etat, fiche.as_object().cloned().unwrap_or_default(), &self.vignettes);
        let lue = |cle: &str| vue["outputs"][rang].get(cle).cloned();
        let image = || (vue["mediaType"] == "image").then(|| lue("originalUrl")).flatten();
        (
            lue("thumbUrl").or_else(image).unwrap_or(Value::Null),
            lue("originalUrl").unwrap_or(Value::Null),
        )
    }
}

/// Les plans de ce film dans la file.
async fn en_file(etat: &Etat, bobine: &str) -> Result<Vec<EnFile>, Probleme> {
    let travail = etat
        .createur
        .active()
        .then(|| etat.createur.etat_dit(false))
        .flatten()
        .and_then(|vue| vue["id"].as_str().map(str::to_string));
    let lignes = etat.base.faire(|connexion| file_creations::toutes(connexion)).await?;
    Ok(lignes
        .into_iter()
        .filter_map(|ligne| {
            let (_, plan) = ligne.plan.filter(|(la, _)| la == bobine)?;
            let cote = |cle: &str| ligne.demande.get(SANS_MEMOIRE)?.get(cle)?.as_i64();
            Some(EnFile {
                plan,
                travail: travail.clone().filter(|_| ligne.etat == EtatDeLigne::EnCours),
                sans_memoire: cote("width")
                    .zip(cote("height"))
                    .map(|(largeur, hauteur)| Taille { largeur, hauteur }),
                ligne: ligne.id,
                etat: ligne.etat,
                erreur: ligne.erreur,
            })
        })
        .collect())
}

fn ou_l_on_est(projet: &str) -> &str {
    if projet.is_empty() {
        axolithe_store::projets::INBOX
    } else {
        projet
    }
}

async fn lire(State(etat): State<Etat>, Query(question): Query<HashMap<String, String>>) -> Resultat {
    let dit = |cle: &str| question.get(cle).map(String::as_str).unwrap_or_default();
    let lu = Lu::de(&etat, ou_l_on_est(dit("projet")), dit("id")).await?;
    Ok(reponse(StatusCode::OK, &lu.vue(&etat)))
}

/// `POST /api/film` `{projet, id, revision, change}`. Changée depuis `revision` : 409, rien n'est écrit.
async fn changer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let recue = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let dit = |cle: &str| recue.get(cle).and_then(Value::as_str).unwrap_or_default();
    let (projet, revision) = (ou_l_on_est(dit("projet")), dit("revision"));
    let Some(change) = recue.get("change").and_then(Value::as_object) else {
        return Err(Probleme::new(Code::ModificationsInvalides).into());
    };
    let mut lu = Lu::de(&etat, projet, dit("id")).await?;
    if lu.bobine["updatedAt"] != revision {
        return Err(Probleme::new(Code::BobineChangeeDepuis).into());
    }
    let changee = lu.film(&etat).changer(change)?;
    if changee != lu.bobine {
        let pleine = changee["plans"].as_array().is_some_and(|plans| !plans.is_empty());
        lu.bobine = bobines::enregistrer_depuis(&etat.base, &changee, pleine, Some(revision)).await?;
        exports::apres_un_changement(&etat, &lu.bobine, &[]);
        crate::routes::bobines::dire(&etat, &lu.bobine);
    }
    Ok(reponse(StatusCode::OK, &lu.vue(&etat)))
}
