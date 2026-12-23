//! Une proposition : ce qu'un appel demande, résolu une fois, en attente de l'accord de l'utilisateur (ARCHITECTURE.md
//! § 11). Ce qu'elle dit à la page (`#propose`, `#followView` de lib/tool-runtime.mjs) se construit ici, clé par clé
//! dans l'ordre de l'ancien serveur.

use std::time::{Duration, Instant};

use moodix_agent::camera::{self, Camera};
use moodix_agent::catalogue::{Catalogue, note_des_tenues};
use moodix_models::familles::Familles;
use moodix_models::workflows::Workflow;
use moodix_models::workflows::travail::{Aspect, places_decrites, reglages_modifiables};
use serde_json::{Map, Value, json};

use crate::Media;
use crate::choix::Carte;
use crate::monde::{Besoin, Monde};

/// Le temps qu'une proposition attend l'accord.
pub const DUREE_ACCORD: Duration = Duration::from_secs(15 * 60);
/// Le temps qu'attend une proposition dont la carte propose le téléchargement de son modèle (40,7 Go : des heures
/// sur une ligne lente).
pub const DUREE_OFFRE: Duration = Duration::from_secs(24 * 60 * 60);
/// Les propositions gardées, au plus.
pub const PROPOSITIONS_MAX: usize = 32;

/// Comment une proposition part (`auto`, `waits`, `follows`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Depart {
    /// Au clic de l'utilisateur.
    ParClic,
    /// Seule, comme les réglages le disent (relus au départ : un réglage changé a le dernier mot).
    Seule,
    /// Une image d'une série dont la première est partie : elle suit, quoi que disent les réglages.
    Suit,
    /// Gardée pour « Générer » quoi que disent les réglages (une vidéo pas convenue en mots, « Modifier »).
    Retenue,
}

impl Depart {
    /// Ce que la page lit (`autoAllow`).
    pub fn seule(self) -> bool {
        matches!(self, Depart::Seule | Depart::Suit)
    }
}

/// Où en est une proposition gardée.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Vie {
    Proposee,
    /// Acceptée, elle attend son tour dans la file : elle n'expire pas.
    DansLaFile,
    /// Sa carte propose de télécharger le modèle choisi (`offering`) : elle attend 24 h.
    AttendUnTelechargement(String),
}

/// La maquette d'une vidéo de LTX 2.5 : demandée, puis son guide donné par la page.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Maquette {
    Demandee,
    Guidee(Guide),
}

/// La petite vidéo grise qui guide un clip, et le mouvement de caméra qu'elle joue (tel que la page l'a réglé).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Guide {
    pub chemin: String,
    pub camera: Option<Value>,
}

/// Un guide sert à un clip de sa taille et de sa longueur, à l'image près.
pub fn meme_taille(avant: Option<&Value>, apres: &Map<String, Value>) -> bool {
    ["width", "height", "frames"].iter().all(|cle| {
        moodix_agent::valeur::entier(avant.and_then(|a| a.get(*cle))) == moodix_agent::valeur::entier(apres.get(*cle))
    })
}

/// Où le guide d'une prise est gardé, à côté de la fiche du moteur : il part avec elle (`moodix_store::effacement`).
pub fn guide_garde(donnees: &std::path::Path, nom_de_sortie: &str) -> std::path::PathBuf {
    donnees
        .join("output-manifests")
        .join(format!("{nom_de_sortie}{}", moodix_store::effacement::FIN_DU_GUIDE))
}

/// Le guide avec lequel une prise a été faite, quand il est encore là : « Refaire » s'en sert de nouveau.
pub fn guide_de_la_prise(donnees: &std::path::Path, fiche: &Map<String, Value>) -> Option<Guide> {
    let parametres = fiche.get("parameters")?;
    let nom = parametres.get("guide")?.as_str()?;
    let sur = |c: char| c.is_ascii_alphanumeric() || c == '_' || c == '-';
    if nom.is_empty() || !nom.chars().all(sur) {
        return None;
    }
    let chemin = guide_garde(donnees, nom);
    chemin.is_file().then(|| Guide {
        chemin: chemin.to_string_lossy().into_owned(),
        camera: parametres.get("guide_camera").filter(|c| c.is_object()).cloned(),
    })
}

/// Un clip filmé de nouveau sous un autre angle (« Changer d'angle ») : la caméra choisie, le prompt de son clip (ce
/// qu'il montre, que la prise garde) et ce qu'est le clip (sa taille, que le moteur compare à son fichier).
#[derive(Debug, Clone, PartialEq)]
pub struct Refilm {
    pub camera: moodix_agent::passages::refilm::CameraDemandee,
    pub prompt: String,
    pub clip: Value,
}

/// Sa place dans une série : l'identifiant de la série, l'image qu'elle est (depuis 1), combien.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlaceEnSerie {
    pub serie: String,
    pub rang: usize,
    pub total: usize,
    /// La même création refaite (« × 3 »), une graine par prise ; sinon un prompt par image.
    pub meme: bool,
}

impl PlaceEnSerie {
    /// Ce que la page en lit (`series`).
    pub fn vue(&self) -> Value {
        json!({ "id": self.serie, "index": self.rang, "total": self.total })
    }
}

/// Une proposition gardée (`pending`).
#[derive(Debug, Clone)]
pub struct Proposition {
    pub id: String,
    pub jeton: String,
    pub creee: Instant,
    pub vie: Vie,
    pub depart: Depart,
    /// L'appel (`call`) : son identifiant, son verbe, ses arguments en texte.
    pub appel: Value,
    pub conversation: String,
    pub tour: String,
    pub workflow: Workflow,
    pub empreinte: String,
    pub arguments: Map<String, Value>,
    pub arguments_accord: Map<String, Value>,
    /// Le travail préparé pour le moteur (`prepared.job`).
    pub travail: Value,
    pub entrees: Vec<Map<String, Value>>,
    pub tenues: Vec<Map<String, Value>>,
    pub media: Media,
    pub notes: Vec<String>,
    pub taille_source: Option<(f64, f64)>,
    pub aspect: Option<Aspect>,
    pub aspect_suit: bool,
    pub changes: Map<String, Value>,
    pub versions: Option<String>,
    pub refaite_de: Option<Map<String, Value>>,
    pub styles: Vec<Value>,
    pub styles_gardes: bool,
    pub styles_manquants: Vec<Value>,
    pub graine_donnee: bool,
    pub graine_de_base: Option<Value>,
    pub citees: Vec<Value>,
    pub cite: Option<Map<String, Value>>,
    pub a_la_main: bool,
    /// Son prompt part tel quel (`Options::tel_quel`).
    pub tel_quel: bool,
    pub camera: Option<Camera>,
    pub distribution: String,
    pub refilm: Option<Refilm>,
    pub maquette: Option<Maquette>,
    pub modeles: Option<Vec<Value>>,
    pub avant: Vec<String>,
    pub secondes_demandees: Option<f64>,
    pub gardes: bool,
    pub etape_choisie: Option<Value>,
    pub serie: Option<PlaceEnSerie>,
    /// Faite dans le Studio, et sa place dans la bobine où elle va (`bobinePlace`) : dits à l'accord.
    pub studio: bool,
    pub bobine: Option<Value>,
    /// La ligne de la carte (`warning`) et la note de ce qu'elle n'envoie pas (`heldNote`), dites à la création.
    pub avertissement: String,
    pub note_tenues: String,
    /// Ce que son cadre et ses réglages lisent (`Createur::lire_la_carte`).
    pub carte: Carte,
    /// Ce que l'utilisateur a changé sur sa carte, dans l'ordre (`edits`) : refaite de son appel, elle le reprend.
    pub modifs: Vec<Value>,
}

impl Proposition {
    /// Encore valable (`alive`).
    pub fn vivante(&self, maintenant: Instant) -> bool {
        let duree = match self.vie {
            Vie::Proposee => DUREE_ACCORD,
            Vie::AttendUnTelechargement(_) => DUREE_OFFRE,
            Vie::DansLaFile => return true,
        };
        maintenant.duration_since(self.creee) <= duree
    }

    pub fn verbe(&self) -> &str {
        self.appel
            .get("function")
            .and_then(|f| f.get("name"))
            .and_then(Value::as_str)
            .unwrap_or_default()
    }

    pub fn id_d_appel(&self) -> Option<&str> {
        self.appel.get("id").and_then(Value::as_str).filter(|id| !id.is_empty())
    }

    /// Ce qu'elle demande à une carte : son modèle (à défaut, le plus gros de ses fichiers), pesé sur le disque.
    pub fn besoin(&self) -> Besoin {
        let poids = |chemin: &Value| {
            let infos = std::fs::metadata(chemin.as_str()?).ok()?;
            infos.is_file().then_some(infos.len())
        };
        let composants = self.travail.get("components").and_then(Value::as_object);
        let modele = composants.and_then(|composants| poids(composants.get("model")?));
        let octets = modele.or_else(|| composants?.values().filter_map(poids).max());
        Besoin {
            media: self.media,
            octets: octets.unwrap_or(0),
        }
    }

    pub fn parametres(&self) -> Map<String, Value> {
        self.travail
            .get("parameters")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default()
    }

    pub fn video(&self) -> bool {
        self.media == Media::Video
    }

    pub fn suite(&self) -> bool {
        self.entrees
            .iter()
            .any(|e| e.get("role").and_then(Value::as_str) == Some("source_video"))
    }
}

/// Le verbe dont la règle des entrées s'applique (`ruleVerb`) : une vidéo qui tient un clip le prolonge.
pub fn verbe_de_regle(nom: &str, entrees: &[Map<String, Value>]) -> String {
    if nom == "create_video" || nom == "extend_video" {
        if entrees
            .iter()
            .any(|e| e.get("role").and_then(Value::as_str) == Some("source_video"))
        {
            "extend_video".into()
        } else {
            "create_video".into()
        }
    } else {
        nom.into()
    }
}

/// Le rôle de la famille (`roles[role]`).
pub(crate) fn role_de_famille<'a>(
    familles: &'a Familles,
    pipeline: &str,
    role: &str,
) -> Option<&'a Map<String, Value>> {
    familles
        .manifestes
        .get(pipeline)
        .and_then(|m| m.get("roles"))
        .and_then(|r| r.get(role))
        .and_then(Value::as_object)
}

/// Le nom d'un rôle (`roles[role].label || role`).
pub(crate) fn etiquette_de_role(familles: &Familles, pipeline: &str, role: &str) -> String {
    role_de_famille(familles, pipeline, role)
        .and_then(|r| r.get("label"))
        .and_then(Value::as_str)
        .filter(|l| !l.is_empty())
        .unwrap_or(role)
        .to_string()
}

/// Les rôles qu'une entrée peut prendre à la place du sien (`movableRoles`) : les places du même média que le verbe
/// remplit, une vidéo à prolonger exceptée.
pub(crate) fn roles_movibles(catalogue: &Catalogue<'_>, workflow: &Value, verbe: &str, role: &str) -> Vec<String> {
    let pipeline = workflow.get("pipeline").and_then(Value::as_str).unwrap_or_default();
    let media = role_de_famille(catalogue.familles, pipeline, role)
        .and_then(|r| r.get("media"))
        .cloned();
    if media.is_none() || role == "source_video" {
        return Vec::new();
    }
    let mut roles: Vec<String> = Vec::new();
    for place in catalogue.places_du_verbe(workflow, verbe) {
        let autre = place.get("role").and_then(Value::as_str).unwrap_or_default();
        if autre != "source_video"
            && role_de_famille(catalogue.familles, pipeline, autre).and_then(|r| r.get("media")) == media.as_ref()
            && !roles.iter().any(|r| r == autre)
        {
            roles.push(autre.to_string());
        }
    }
    roles
}

/// Les rôles que l'entrée `rang` peut prendre (`referenceRoles`), le sien compris, avec leur nom.
fn roles_de_l_entree(
    catalogue: &Catalogue<'_>,
    workflow: &Value,
    verbe: &str,
    entrees: &[Map<String, Value>],
    rang: usize,
) -> Vec<Value> {
    let pipeline = workflow.get("pipeline").and_then(Value::as_str).unwrap_or_default();
    let sien = entrees[rang].get("role").and_then(Value::as_str).unwrap_or_default();
    let autres: Vec<&str> = entrees
        .iter()
        .enumerate()
        .filter(|(r, _)| *r != rang)
        .filter_map(|(_, e)| e.get("input").and_then(Value::as_str))
        .collect();
    roles_movibles(catalogue, workflow, verbe, sien)
        .into_iter()
        .filter(|role| {
            if role == sien {
                return true;
            }
            let place = workflow.get("references").and_then(Value::as_array).and_then(|places| {
                places
                    .iter()
                    .find(|p| p.get("role").and_then(Value::as_str) == Some(role))
            });
            let Some(id) = place.and_then(|p| p.get("id")).and_then(Value::as_str) else {
                return false;
            };
            let mut avec = autres.clone();
            avec.push(id);
            catalogue.entrees_a_part(workflow, &avec).is_empty()
        })
        .map(|role| json!({ "role": role, "label": etiquette_de_role(catalogue.familles, pipeline, &role) }))
        .collect()
}

/// Insère `cle` quand la valeur est définie (`undefined` de JavaScript : la clé est omise).
fn mettre(objet: &mut Map<String, Value>, cle: &str, valeur: Option<Value>) {
    if let Some(valeur) = valeur {
        objet.insert(cle.into(), valeur);
    }
}

/// Ce que la page reçoit d'une proposition (`#propose`). Calcule et garde aussi la ligne de la carte et la note de
/// ce qu'elle n'envoie pas.
pub fn vue(proposition: &mut Proposition, monde: &dyn Monde, familles: &Familles, auto: bool) -> Value {
    let workflow = proposition.workflow.clone().en_valeur();
    let catalogue = Catalogue {
        workflows: &[],
        familles,
    };
    let parametres = proposition.parametres();
    if proposition.video() {
        match parametres.get("stage").filter(|e| !e.is_null()) {
            Some(etape) => {
                proposition.arguments_accord.insert("stage".into(), etape.clone());
            }
            None => {
                proposition.arguments_accord.shift_remove("stage");
            }
        }
    }
    let verbe = verbe_de_regle(proposition.verbe(), &proposition.entrees);
    let pipeline = proposition.workflow.pipeline().to_string();
    let nom_du_workflow = proposition.workflow.nom().to_string();
    let carte = proposition.modeles.is_some();
    let etiquettes: Vec<String> = proposition
        .tenues
        .iter()
        .map(|t| t.get("label").and_then(Value::as_str).unwrap_or_default().to_string())
        .collect();
    let dit = note_des_tenues(&nom_du_workflow, &etiquettes);
    let avertissement = if carte {
        let envoyees: Vec<String> = proposition
            .entrees
            .iter()
            .map(|e| e.get("role").and_then(Value::as_str).unwrap_or_default().to_string())
            .collect();
        let tenues: Vec<(String, String)> = proposition
            .tenues
            .iter()
            .map(|t| {
                (
                    t.get("as").and_then(Value::as_str).unwrap_or_default().to_string(),
                    t.get("kind").and_then(Value::as_str).unwrap_or_default().to_string(),
                )
            })
            .collect();
        let autres: Vec<String> = proposition
            .modeles
            .iter()
            .flatten()
            .filter(|m| {
                moodix_store::js::vrai(m.get("all"))
                    && !moodix_store::js::vrai(m.get("off"))
                    && !moodix_store::js::vrai(m.get("missing"))
                    && m.get("workflowId").and_then(Value::as_str) != Some(proposition.workflow.id())
            })
            .map(|m| moodix_agent::valeur::dit(m.get("name")))
            .collect();
        catalogue.avertissement_des_tenues(&workflow, &envoyees, &tenues, &autres)
    } else {
        String::new()
    };
    proposition.avertissement = avertissement.clone();
    proposition.note_tenues = dit.clone();
    let suite = proposition.suite();
    let fixes: Vec<usize> = proposition
        .entrees
        .iter()
        .enumerate()
        .filter(|(_, e)| {
            let place = workflow
                .get("references")
                .and_then(Value::as_array)
                .and_then(|places| places.iter().find(|p| p.get("id") == e.get("input")));
            let requise = place.is_some_and(|p| moodix_store::js::vrai(p.get("required")));
            let role = e.get("role").and_then(Value::as_str).unwrap_or_default();
            let comme = role_de_famille(familles, &pipeline, role)
                .and_then(|r| r.get("as"))
                .and_then(Value::as_str)
                .unwrap_or_default();
            let du_verbe = moodix_agent::textes::taches()
                .get(&verbe)
                .and_then(|t| t.get("roles"))
                .and_then(|r| r.get(comme))
                .and_then(|r| r.get("required"));
            requise || moodix_store::js::vrai(du_verbe)
        })
        .map(|(rang, _)| rang)
        .collect();
    let mut notes = proposition.notes.clone();
    if proposition.styles_gardes && !proposition.styles.is_empty() {
        notes.push(crate::styles::note_des_styles_gardes(
            &nom_du_workflow,
            &proposition.styles,
        ));
    }
    if !proposition.styles_manquants.is_empty() {
        notes.push(crate::styles::note_des_styles_manquants(&proposition.styles_manquants));
    }
    if let Some(cite) = &proposition.cite {
        let laissees: Vec<&Value> = cite
            .get("left")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .collect();
        let ici: Vec<String> = cite
            .get("here")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .map(|r| moodix_agent::valeur::dit(Some(r)))
            .collect();
        notes.push(moodix_agent::references::note_des_citees(
            &laissees,
            &nom_du_workflow,
            &ici,
            moodix_store::js::vrai(cite.get("none")),
            cite.get("other").and_then(Value::as_str),
            suite,
        ));
    }
    if !dit.is_empty() {
        notes.push(dit.clone());
    }
    let roles_dits = |role: &str| role_de_famille(familles, &pipeline, role);
    let mut vue = Map::new();
    vue.insert("requestId".into(), json!(proposition.id));
    vue.insert("call".into(), proposition.appel.clone());
    vue.insert("tool".into(), json!(proposition.verbe()));
    vue.insert("workflowName".into(), json!(nom_du_workflow));
    vue.insert("args".into(), Value::Object(proposition.arguments_accord.clone()));
    if !notes.is_empty() {
        vue.insert("notes".into(), json!(notes));
    }
    if let Some(cite) = &proposition.cite {
        let laissees: Vec<Value> = cite
            .get("left")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .map(|item| {
                let mut item = item.as_object().cloned().unwrap_or_default();
                let reference: Map<String, Value> = [(
                    "resource_id".to_string(),
                    item.get("id").cloned().unwrap_or(Value::Null),
                )]
                .into_iter()
                .collect();
                if let Some(apercu) = monde.apercu(&reference, &proposition.conversation, "image") {
                    item.insert("preview".into(), json!(apercu));
                }
                Value::Object(item)
            })
            .collect();
        vue.insert(
            "cited".into(),
            json!({ "left": laissees, "roles": cite.get("here").cloned().unwrap_or(json!([])) }),
        );
    }
    vue.insert("resolution".into(), resolution(&parametres));
    vue.insert(
        "referenceCapacity".into(),
        json!(places_decrites(&proposition.workflow).len()),
    );
    let tenues_ids: Vec<&str> = proposition
        .entrees
        .iter()
        .filter_map(|e| e.get("input").and_then(Value::as_str))
        .collect();
    vue.insert(
        "inputRoles".into(),
        json!(catalogue.roles_ouverts(&workflow, &verbe, &tenues_ids)),
    );
    vue.insert("referenceCount".into(), json!(proposition.entrees.len()));
    if !proposition.tenues.is_empty() {
        let tenues: Vec<Value> = proposition
            .tenues
            .iter()
            .map(|t| {
                let media = t.get("media").and_then(Value::as_str).unwrap_or("image");
                let mut vue = Map::new();
                vue.insert("as".into(), t.get("as").cloned().unwrap_or(Value::Null));
                vue.insert("label".into(), t.get("label").cloned().unwrap_or(Value::Null));
                vue.insert("why".into(), t.get("why").cloned().unwrap_or(Value::Null));
                if let Some(apercu) = monde.apercu(t, &proposition.conversation, media) {
                    vue.insert("preview".into(), json!(apercu));
                }
                Value::Object(vue)
            })
            .collect();
        vue.insert("held".into(), Value::Array(tenues));
    }
    if !avertissement.is_empty() {
        vue.insert("warning".into(), json!(avertissement));
    }
    if !dit.is_empty() && carte {
        vue.insert("heldNote".into(), json!(dit));
    }
    if let Some(modeles) = &proposition.modeles {
        vue.insert("models".into(), json!(modeles));
        vue.insert("family".into(), json!(pipeline));
        vue.insert("verb".into(), json!(verbe));
    }
    if !fixes.is_empty() {
        vue.insert("fixedInputs".into(), json!(fixes));
    }
    vue.insert("autoAllow".into(), json!(auto));
    if proposition.media != Media::Image {
        vue.insert("mediaType".into(), json!(proposition.media.nom()));
    }
    if !proposition.styles.is_empty() {
        vue.insert("styles".into(), json!(proposition.styles));
    }
    if let Some(camera) = &proposition.camera {
        vue.insert("camera".into(), Value::Object(camera::avec_phrase(camera)));
    }
    if !proposition.distribution.is_empty() {
        vue.insert("cast".into(), json!(proposition.distribution));
    }
    if proposition.maquette.is_some() {
        vue.insert("maquette".into(), json!(true));
        if let Some(Maquette::Guidee(guide)) = &proposition.maquette {
            vue.insert("guide".into(), json!(true));
            // Le mouvement que ce guide joue, tel que la page l'a réglé : sous le nom que la fiche de la prise lui donne.
            if let Some(camera) = &guide.camera {
                vue.insert("guide_camera".into(), camera.clone());
            }
        }
    }
    vue.insert("approvalToken".into(), json!(proposition.jeton));
    let duree = match proposition.vie {
        Vie::Proposee => DUREE_ACCORD,
        Vie::AttendUnTelechargement(_) | Vie::DansLaFile => DUREE_OFFRE,
    };
    vue.insert("expiresIn".into(), json!(duree.as_millis() as u64));
    let mut plan = Map::new();
    plan.insert("defaultReferences".into(), json!([]));
    mettre(&mut plan, "stage", parametres.get("stage").cloned());
    mettre(&mut plan, "intention", proposition.arguments.get("intention").cloned());
    mettre(&mut plan, "prompt", parametres.get("prompt").cloned());
    plan.insert("parameters".into(), Value::Object(parametres.clone()));
    let loras: Vec<Value> = proposition
        .travail
        .get("loras")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|l| json!({ "id": l.get("id"), "strength": l.get("strength") }))
        .collect();
    plan.insert("loras".into(), Value::Array(loras));
    let references: Vec<Value> = proposition
        .entrees
        .iter()
        .map(|reference| {
            let mut sans = reference.clone();
            sans.shift_remove("url");
            let role = reference.get("role").and_then(Value::as_str).unwrap_or_default();
            let dit_role = roles_dits(role);
            let media = dit_role
                .and_then(|r| r.get("media"))
                .and_then(Value::as_str)
                .unwrap_or_default();
            sans.insert("roleLabel".into(), json!(etiquette_de_role(familles, &pipeline, role)));
            if let Some(comme) = dit_role
                .and_then(|r| r.get("as"))
                .filter(|a| moodix_store::js::vrai(Some(a)))
            {
                sans.insert("as".into(), comme.clone());
            }
            if let Some(apercu) = monde.apercu(&sans, &proposition.conversation, media) {
                sans.insert("preview".into(), json!(apercu));
            }
            Value::Object(sans)
        })
        .collect();
    plan.insert("references".into(), Value::Array(references));
    let mut modifiable = Map::new();
    modifiable.insert(
        "references".into(),
        Value::Array(
            (0..proposition.entrees.len())
                .map(|rang| {
                    Value::Array(roles_de_l_entree(
                        &catalogue,
                        &workflow,
                        &verbe,
                        &proposition.entrees,
                        rang,
                    ))
                })
                .collect(),
        ),
    );
    let prompt_libre = proposition
        .workflow
        .parametres()
        .get("prompt")
        .and_then(|p| p.get("policy"))
        .and_then(Value::as_str)
        == Some("model");
    modifiable.insert("prompt".into(), json!(prompt_libre));
    let etapes: Vec<Value> = if proposition
        .workflow
        .parametres()
        .get("stage")
        .and_then(|p| p.get("policy"))
        .and_then(Value::as_str)
        == Some("model")
        && !proposition.arguments.contains_key("reuse_output")
    {
        proposition
            .workflow
            .profils()
            .map(|p| p.keys().map(|k| json!(k)).collect())
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    modifiable.insert("stages".into(), Value::Array(etapes));
    let entrees_valeurs: Vec<Value> = proposition.entrees.iter().cloned().map(Value::Object).collect();
    let reglages = reglages_modifiables(
        &proposition.workflow,
        &parametres,
        suite,
        Some(&entrees_valeurs),
        familles,
    )
    .unwrap_or_default();
    modifiable.insert(
        "parameters".into(),
        Value::Array(reglages.into_iter().map(Value::Object).collect()),
    );
    plan.insert("editable".into(), Value::Object(modifiable));
    if !proposition.changes.is_empty() {
        plan.insert("edited".into(), json!(proposition.changes.keys().collect::<Vec<_>>()));
    }
    vue.insert("plan".into(), Value::Object(plan));
    if let Some(serie) = &proposition.serie {
        vue.insert("series".into(), serie.vue());
    }
    if !proposition.modifs.is_empty() {
        vue.insert("modifs".into(), json!(proposition.modifs));
    }
    vue.insert("cadre".into(), crate::cadre::cadre(proposition, monde, familles));
    vue.insert("choix".into(), crate::choix::choix(proposition, familles));
    Value::Object(vue)
}

/// Ce qu'une page dessine de la carte d'une création qu'elle n'a pas lancée (`#followView`).
pub fn vue_suivie(proposition: &Proposition, monde: &dyn Monde, familles: &Familles) -> Value {
    let parametres = proposition.parametres();
    let pipeline = proposition.workflow.pipeline().to_string();
    let mut vue = Map::new();
    vue.insert("requestId".into(), json!(proposition.id));
    vue.insert("call".into(), proposition.appel.clone());
    vue.insert("tool".into(), json!(proposition.verbe()));
    vue.insert("workflowName".into(), json!(proposition.workflow.nom()));
    if proposition.media != Media::Image {
        vue.insert("mediaType".into(), json!(proposition.media.nom()));
    }
    vue.insert("args".into(), Value::Object(proposition.arguments_accord.clone()));
    vue.insert("resolution".into(), resolution(&parametres));
    let mut plan = Map::new();
    mettre(&mut plan, "stage", parametres.get("stage").cloned());
    mettre(&mut plan, "prompt", parametres.get("prompt").cloned());
    let gardes: Map<String, Value> = [
        "width",
        "height",
        "frames",
        "fps",
        "seconds",
        "overlap_frames",
        "stage",
        "seed",
    ]
    .iter()
    .filter_map(|cle| parametres.get(*cle).map(|v| ((*cle).to_string(), v.clone())))
    .collect();
    plan.insert("parameters".into(), Value::Object(gardes));
    let references: Vec<Value> = proposition
        .entrees
        .iter()
        .map(|reference| {
            let role = reference.get("role").and_then(Value::as_str).unwrap_or_default();
            let media = role_de_famille(familles, &pipeline, role)
                .and_then(|r| r.get("media"))
                .and_then(Value::as_str)
                .unwrap_or_default();
            let mut vue = Map::new();
            vue.insert("role".into(), json!(role));
            vue.insert("roleLabel".into(), json!(etiquette_de_role(familles, &pipeline, role)));
            if let Some(apercu) = monde.apercu(reference, &proposition.conversation, media) {
                vue.insert("preview".into(), json!(apercu));
            }
            Value::Object(vue)
        })
        .collect();
    plan.insert("references".into(), Value::Array(references));
    vue.insert("plan".into(), Value::Object(plan));
    if proposition.studio {
        vue.insert("studio".into(), json!(true));
    }
    if let Some(bobine) = &proposition.bobine {
        vue.insert("bobine".into(), bobine.clone());
    }
    if let Some(serie) = &proposition.serie {
        vue.insert("series".into(), serie.vue());
    }
    vue.insert("cadre".into(), crate::cadre::cadre(proposition, monde, familles));
    Value::Object(vue)
}

/// `{ width, height }` d'un travail, sans ce qu'il ne dit pas (`undefined` est omis).
fn resolution(parametres: &Map<String, Value>) -> Value {
    let mut taille = Map::new();
    mettre(&mut taille, "width", parametres.get("width").cloned());
    mettre(&mut taille, "height", parametres.get("height").cloned());
    Value::Object(taille)
}
