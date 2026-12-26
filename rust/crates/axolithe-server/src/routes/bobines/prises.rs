//! Les prises qu'une bobine montre et qui sont d'un autre projet que celui où l'on est, lues par leur conversation : pour la
//! page (`POST /api/montages/prises`), et pour ce que le serveur fait d'une bobine.

use axolithe_core::Probleme;
use axolithe_store::bobines::modele;
use axolithe_store::{prises, projets};
use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use serde_json::{Map, Value, json};

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json as reponse};
use crate::routes::donnees;

/// Le nom montré du projet toujours là (`projectLabel` de la page).
const SANS_PROJET: &str = "Default project";

/// Une prise, et son projet : son identifiant et son nom montré.
pub struct Citee {
    pub fiche: Map<String, Value>,
    pub projet: String,
    pub nom: String,
}

impl Citee {
    /// La fiche, qui dit (`autreProjet`) quand la prise n'est pas de `projet` : la Distribution d'ici n'est pas la sienne.
    pub fn vue_de(mut self, projet: &str) -> Value {
        if self.projet != projet {
            self.fiche.insert("autreProjet".into(), json!(self.nom));
        }
        Value::Object(self.fiche)
    }
}

/// Les prises que ces sources nomment, chacune une fois, sans celles de `deja` ; une qui n'est plus là manque.
async fn lues<'a>(
    etat: &Etat,
    sources: impl IntoIterator<Item = &'a Value>,
    deja: &[Value],
) -> Result<Vec<Citee>, Probleme> {
    let mut voulues: Vec<(String, String)> = Vec::new();
    for source in sources {
        let (Some(conversation), Some(creation)) = (source["conversationId"].as_str(), source["runId"].as_str()) else {
            continue;
        };
        let voulue = (conversation.to_owned(), creation.to_owned());
        if !voulues.contains(&voulue)
            && !deja
                .iter()
                .any(|prise| prise["id"] == creation && prise["conversationId"] == conversation)
        {
            voulues.push(voulue);
        }
    }
    if voulues.is_empty() {
        return Ok(Vec::new());
    }
    let session = etat.session.clone();
    etat.base
        .faire(move |connexion| {
            let mut citees = Vec::new();
            for (conversation, creation) in voulues {
                let Ok(fiche) = prises::obtenir(connexion, &session, &conversation, &creation, false) else {
                    continue;
                };
                let projet = prises::projet_pour(connexion, &session, &conversation)?;
                let nom = match projet.as_str() {
                    projets::INBOX => SANS_PROJET.to_owned(),
                    autre => projets::nom_de(connexion, autre)?,
                };
                citees.push(Citee { fiche, projet, nom });
            }
            Ok(citees)
        })
        .await
}

/// Celles qu'une bobine montre et que `deja`, les prises du projet où l'on est, n'a pas.
pub async fn d_ailleurs(etat: &Etat, bobine: &Value, deja: &[Value]) -> Result<Vec<Citee>, Probleme> {
    let sources = bobine.as_object().map(modele::sources).unwrap_or_default();
    lues(etat, sources, deja).await
}

/// `POST /api/montages/prises` `{sources}` : ces prises comme `project-gallery` les rend, `projectId` en plus.
pub(super) async fn lire(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let demande = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let sources = demande.get("sources").and_then(Value::as_array).into_iter().flatten();
    let citees = lues(&etat, sources, &[]).await?;
    let creations = citees
        .into_iter()
        .map(|Citee { mut fiche, projet, .. }| {
            fiche.insert("projectId".into(), json!(projet));
            fiche
        })
        .collect();
    let vues = donnees::vues_des_prises(&etat, creations, false).await?;
    Ok(reponse(StatusCode::OK, &json!({ "runs": vues })))
}
