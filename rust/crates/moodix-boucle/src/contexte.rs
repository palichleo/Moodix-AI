//! Le texte envoyé au modèle pour un passage : la demande vérifiée (`chatPayload`), les outils et ce que le serveur
//! ajoute (`includeTools`), avec ce que l'ancien serveur lisait pour eux, lu ici dans la base : les références du
//! projet (élaguées quand le modèle répond), les créations de la conversation, les prises du projet par leur numéro
//! (`projectTakes`), les autres projets qui ont des prises d'un avis (`markedElsewhere`).

use std::path::Path;
use std::sync::Arc;

use serde_json::{Map, Value, json};

use moodix_agent::avis::{Avis, a_l_avis, avis_demandes};
use moodix_agent::catalogue::Catalogue;
use moodix_agent::corps::{self, Ailleurs, Contexte};
use moodix_agent::directeur::Etat as EtatDirecteur;
use moodix_agent::formulation::Formulation;
use moodix_core::Probleme;
use moodix_models::familles::Familles;
use moodix_models::sortie::Sortie;
use moodix_store::prises::{self, Session};
use moodix_store::{Base, conversations, projets, references};

/// Ce que le catalogue des créations donne aux outils du chat (la crate de la création et le serveur le lisent).
pub struct CatalogueDuChat {
    pub workflows: Vec<Value>,
    pub familles: Arc<Familles>,
    /// Les créations offertes au modèle (`generation.config.enabled`).
    pub offertes: bool,
    /// Elles partent sans rien demander (« Tout autoriser »).
    pub sans_accord: bool,
    /// Les outils permis dans un tour (`maxIterations`).
    pub tours_max: i64,
    /// La table des modèles quand l'utilisateur a choisi quelque chose (`director.adapt`) ; rien : outils tels quels.
    pub table: Option<EtatDirecteur>,
}

/// Le modèle qui répondra, tel que le texte se construit pour lui.
#[derive(Debug, Clone)]
pub struct VueDuModele {
    pub formulation: Formulation,
    /// Local : la forme de llama.cpp ; distant : la forme de son service, faite par son fournisseur.
    pub local: bool,
    /// Il voit les images maintenant (`chat.vision`).
    pub vision: bool,
    /// Les copies de ce qui vient d'être créé peuvent lui être jointes : il est sur cet ordinateur, ou la page a dit à
    /// l'utilisateur qu'elles partent chez ce service.
    pub copies: bool,
    /// La plus longue réponse que l'utilisateur lui laisse (`config.maxOutputTokens`) ; automatique pour un service en
    /// ligne : ce réglage est celui des modèles de cet ordinateur.
    pub sortie: Sortie,
    /// Sa fenêtre en jetons : local, celle du moteur chargé ; distant, celle de sa connexion. Rien quand elle n'est
    /// pas connue : son contexte n'est alors jamais allégé à l'avance.
    pub fenetre: Option<u64>,
    /// Ce qui le distingue d'un autre modèle (son fichier, ou son service et son nom) : ce que l'allègement a appris
    /// d'une conversation vaut pour lui seul.
    pub nom: String,
    /// Le compte par lequel la demande part : son niveau d'Autorisations décide de ce que l'agent fait sans demander.
    pub fournisseur: crate::accords::Fournisseur,
}

impl VueDuModele {
    /// La place d'une réponse automatique d'un modèle de cet ordinateur, quand la demande prend `prise` jetons de sa
    /// fenêtre ; rien pour une longueur choisie, un service en ligne ou une fenêtre inconnue.
    pub fn place_d_une_reponse(&self, prise: u64) -> Option<u64> {
        let fenetre = self
            .fenetre
            .filter(|_| self.local && self.sortie == Sortie::Automatique)?;
        let reste = fenetre.saturating_sub(prise).max(self.sortie.gardee(self.fenetre));
        Some(reste.min(self.sortie.demandee(self.fenetre)))
    }
}

/// Ce que `includeTools` a fait du passage.
pub struct Construit {
    pub charge: Value,
    pub definitions: Vec<Value>,
    /// Les références retirées du disque pour la liste du modèle (`X-References-Removed`) : `{label, name}`.
    pub retirees: Vec<Value>,
}

/// `projectOf` : le projet nommé par la demande, s'il est valide ; sinon « Sans projet ».
pub fn projet_de(demande: &Value) -> String {
    demande
        .get("project")
        .and_then(Value::as_str)
        .filter(|projet| moodix_store::js::projet_valide(projet))
        .unwrap_or(projets::INBOX)
        .to_string()
}

/// Les prises du projet par leur numéro, celles de cette conversation et des autres, la corbeille des prises comprise
/// (`projectTakes`).
pub fn prises_du_projet(
    connexion: &rusqlite::Connection,
    session: &Session,
    conversation: Option<&str>,
    projet: &str,
    historique: bool,
) -> Result<Vec<Value>, Probleme> {
    let mut ids: Vec<String> = conversation.map(str::to_string).into_iter().collect();
    if historique {
        for resume in conversations::liste(connexion)? {
            let id = resume.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
            if projet_du_resume(&resume) == projet && !ids.contains(&id) {
                ids.push(id);
            }
        }
    }
    let listes = prises::listes(connexion, session, &ids, false, false)?;
    let mut trouvees: Vec<Value> = Vec::new();
    for id in &ids {
        for creation in listes.listes.get(id).into_iter().flatten() {
            if creation.get("provider").and_then(Value::as_str) != Some("native") {
                continue;
            }
            let media = media_de(creation);
            let sorties = creation
                .get("outputs")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            for (rang, sortie) in sorties.iter().enumerate() {
                let Some(numero) = sortie.get("take").and_then(Value::as_i64) else {
                    continue;
                };
                let mut prise = Map::new();
                prise.insert("take".into(), json!(numero));
                prise.insert("id".into(), creation.get("id").cloned().unwrap_or(Value::Null));
                prise.insert("index".into(), json!(rang));
                prise.insert("conversationId".into(), json!(id));
                prise.insert("mediaType".into(), json!(media));
                prise.insert("prompt".into(), creation.get("prompt").cloned().unwrap_or(Value::Null));
                prise.extend(avis_de(sortie));
                trouvees.push(Value::Object(prise));
            }
        }
    }
    // Et celles de leur corbeille : nommées par le modèle, on en fait encore (leur fichier est là).
    for entree in prises::corbeille(connexion, Some(&ids))? {
        let fiche = &entree["record"];
        if fiche.get("provider").and_then(Value::as_str) != Some("native") {
            continue;
        }
        for rang in entree["indices"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_u64)
        {
            let Some(numero) = fiche["outputs"]
                .get(rang as usize)
                .and_then(|s| s.get("take"))
                .and_then(Value::as_i64)
            else {
                continue;
            };
            if trouvees.iter().any(|p| p["take"].as_i64() == Some(numero)) {
                continue;
            }
            trouvees.push(json!({
                "take": numero,
                "id": entree["runId"],
                "index": rang,
                "conversationId": entree["conversationId"],
                "mediaType": fiche.get("mediaType").and_then(Value::as_str).filter(|m| !m.is_empty()).unwrap_or("image"),
                "trashed": true,
            }));
        }
    }
    trouvees.sort_by_key(|p| p["take"].as_i64().unwrap_or(0));
    Ok(trouvees)
}

fn media_de(creation: &Map<String, Value>) -> String {
    creation
        .get("mediaType")
        .and_then(Value::as_str)
        .filter(|m| !m.is_empty())
        .unwrap_or("image")
        .to_string()
}

/// Le projet d'un résumé de conversation (`item.projectId || 'inbox'`).
fn projet_du_resume(resume: &Value) -> String {
    resume
        .get("projectId")
        .and_then(Value::as_str)
        .filter(|p| !p.is_empty())
        .unwrap_or(projets::INBOX)
        .to_string()
}

/// L'étoile et l'avis d'une sortie (`marksOf`).
fn avis_de(sortie: &Value) -> Map<String, Value> {
    let mut avis = Map::new();
    if sortie.get("favorite") == Some(&Value::Bool(true)) {
        avis.insert("favorite".into(), Value::Bool(true));
    }
    if let Some(opinion) = sortie
        .get("opinion")
        .and_then(Value::as_str)
        .filter(|o| ["like", "dislike"].contains(o))
    {
        avis.insert("opinion".into(), json!(opinion));
    }
    avis
}

/// Les autres projets qui ont des prises de ces avis (`markedElsewhere`) : pour chaque avis, `(nom, nombre)`.
pub fn ailleurs(
    connexion: &rusqlite::Connection,
    session: &Session,
    demandes: &[Avis],
    projet: &str,
    historique: bool,
) -> Result<Ailleurs, Probleme> {
    if demandes.is_empty() || !historique {
        return Ok(Vec::new());
    }
    let mut lieux: Vec<(String, String)> = Vec::new();
    for resume in conversations::liste(connexion)? {
        let id = resume.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
        let son_projet = projet_du_resume(&resume);
        if son_projet != projet {
            lieux.push((id, son_projet));
        }
    }
    let ids: Vec<String> = lieux.iter().map(|(id, _)| id.clone()).collect();
    let listes = prises::listes(connexion, session, &ids, false, false)?;
    let mut trouves: Ailleurs = Vec::new();
    for avis in demandes {
        let mut comptes: Vec<(String, usize)> = Vec::new();
        for (id, _) in &lieux {
            let Some(creations) = listes.listes.get(id) else {
                continue;
            };
            let nombre = creations
                .iter()
                .flat_map(|c| c.get("outputs").and_then(Value::as_array).into_iter().flatten())
                .filter(|sortie| a_l_avis(sortie, *avis))
                .count();
            if nombre == 0 {
                continue;
            }
            let Some((_, lieu)) = lieux.iter().find(|(autre, _)| autre == id) else {
                continue;
            };
            match comptes.iter_mut().find(|(l, _)| l == lieu) {
                Some((_, compte)) => *compte += nombre,
                None => comptes.push((lieu.clone(), nombre)),
            }
        }
        let mut nommes = Vec::new();
        for (lieu, nombre) in comptes {
            let nom = projets::nom_de(connexion, &lieu)?;
            nommes.push((if nom.is_empty() { "Sans projet".to_string() } else { nom }, nombre));
        }
        if !nommes.is_empty() {
            trouves.push((*avis, nommes));
        }
    }
    Ok(trouves)
}

/// Ce que l'ancien serveur lisait pour un passage, lu dans la base.
struct Lu {
    references: Vec<references::Article>,
    creations: Vec<Value>,
    prises: Vec<Value>,
    nom_du_projet: String,
    ailleurs: Ailleurs,
}

/// Les messages de la demande : ceux de la page (`chatRequest`).
fn messages(demande: &Value) -> Vec<Value> {
    demande
        .get("messages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
}

/// Le texte d'un passage (`chatPayload` puis `includeTools`). `elaguer` : le modèle va répondre (pas un compte du
/// contexte) ; trop de références pour sa liste, les moins utilisées sont retirées du disque.
#[allow(
    clippy::too_many_arguments,
    reason = "ce que l'ancien serveur lisait à chaque passage, un par un"
)]
pub async fn construire(
    base: &Base,
    donnees: &Path,
    session: &Arc<Session>,
    historique: bool,
    demande: &Value,
    modele: &VueDuModele,
    catalogue: &CatalogueDuChat,
    tours: i64,
    lectures: i64,
    elaguer: bool,
    pour_compter: bool,
) -> Result<Construit, Probleme> {
    let entree = if !modele.local && !modele.vision {
        corps::sans_images(demande)
    } else {
        demande.clone()
    };
    let mut charge = corps::charge(
        &entree,
        modele.vision,
        &json!(modele.sortie.demandee(modele.fenetre)),
        pour_compter,
    )?;
    let projet = projet_de(demande);
    let page = messages(demande);
    let citees = moodix_store::references::cites::numeros_cites(&page);
    let retirees = if elaguer {
        match references::ranger(base, donnees, &projet, &citees, references::BUDGET).await {
            Ok(partis) => partis,
            Err(erreur) => {
                tracing::warn!("Références : {erreur}");
                Vec::new()
            }
        }
    } else {
        Vec::new()
    };
    let conversation = demande
        .get("conversationId")
        .and_then(Value::as_str)
        .filter(|id| moodix_store::js::est_uuid(id))
        .map(str::to_string);
    let references = references::catalogue(base, &projet).await?;
    let session = session.clone();
    let avis = avis_demandes(&page);
    let lu = {
        let projet = projet.clone();
        base.faire(move |connexion| {
            if let Some(id) = &conversation {
                session.nommer_projet(id, &projet);
            }
            let creations = match &conversation {
                Some(id) => prises::liste(connexion, &session, id, false, true)?
                    .into_iter()
                    .map(Value::Object)
                    .collect(),
                None => Vec::new(),
            };
            let prises = prises_du_projet(connexion, &session, conversation.as_deref(), &projet, historique)?;
            let nom_du_projet = projets::nom_de(connexion, &projet).unwrap_or_default();
            let ailleurs = ailleurs(connexion, &session, &avis, &projet, historique)?;
            Ok(Lu {
                references,
                creations,
                prises,
                nom_du_projet,
                ailleurs,
            })
        })
        .await?
    };
    let ailleurs = |manquants: &[Avis]| -> Ailleurs {
        lu.ailleurs
            .iter()
            .filter(|(avis, _)| manquants.contains(avis))
            .cloned()
            .collect()
    };
    let contexte = Contexte {
        formulation: modele.formulation,
        vision: modele.vision,
        demande,
        references: &lu.references,
        creations: &lu.creations,
        prises: &lu.prises,
        nom_du_projet: &lu.nom_du_projet,
        ailleurs: &ailleurs,
        catalogue: Catalogue {
            workflows: &catalogue.workflows,
            familles: &catalogue.familles,
        },
        creations_offertes: catalogue.offertes,
        sans_accord: catalogue.sans_accord,
        tours,
        tours_max: catalogue.tours_max,
        lectures,
        table: catalogue.table.as_ref(),
    };
    let outils = corps::avec_outils(&mut charge, &contexte);
    Ok(Construit {
        charge,
        definitions: outils.definitions,
        retirees: retirees
            .into_iter()
            .map(|r| json!({"label": r["label"], "name": r["name"]}))
            .collect(),
    })
}
