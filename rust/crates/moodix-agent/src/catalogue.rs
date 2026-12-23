//! Les outils de création offerts au modèle de chat (lib/tool-catalog.mjs : `definitions`, `#definition` et ce
//! qu'elles lisent). Le modèle voit quelques verbes (textes/tasks.json) au lieu d'un outil par workflow ; il passe un
//! prompt et range ses images dans des rôles, l'application choisit le workflow.
//!
//! Les workflows sont donnés tels que le catalogue les liste (JSON, avec `ready`, `builtin`, `unavailableKind`), les
//! familles telles qu'écrites. Le texte rendu est celui de l'ancien code au caractère près, y compris l'ordre des
//! clés de chaque schéma.

mod entrees;
mod offerts;
mod route;
mod studio;

pub use entrees::{
    Fournies, Laissee, NonPlacee, Placee, Placement, et_liste, nom_de_place, note_des_tenues, ou_liste, reference_de,
    sujets_pris,
};
pub use offerts::ModeleOffert;
pub use route::{EntreeLaissee, OptionsRoute, Origine, Route};
pub use studio::ContexteStudio;

use std::collections::HashSet;

use serde_json::{Map, Value, json};

use crate::formulation::Formulation;
use crate::politiques::{
    famille, loras_du_schema, mene_le_chat, politique_faite, prompt_de_famille, roles_seulement, schema_du_reglage,
};
use crate::textes::{taches, taches_capables};
use crate::valeur::{champ, contient, defini, entier, fini, liste, possede, texte, vaut, vrai};
use moodix_models::familles::Familles;

/// Les formats d'image qu'une vidéo prend (public/formats.mjs, `FORMATS`).
pub const FORMATS: [&str; 8] = ["16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3", "21:9"];

/// Les mots des réglages qu'une famille laisse au modèle sans dire ce qu'ils sont, pour un grand modèle.
pub(crate) const REGLAGES_CAPABLES: [(&str, &str); 3] = [
    (
        "stage",
        "draft: a quick preview, smaller, to check the motion; final: full size and quality, several times slower. Leave it out for a draft; final only when the user asks for the final version.",
    ),
    (
        "width",
        "Width in pixels, only when the user asks for a size or a shape. Omit it otherwise.",
    ),
    (
        "height",
        "Height in pixels, only when the user asks for a size or a shape. Omit it otherwise.",
    ),
];

/// Ce que le serveur lit d'un appel et que les workflows ne lisent jamais.
pub(crate) const RESERVES: [&str; 10] = [
    "workflow",
    "prompt",
    "intention",
    "question",
    "reuse_output",
    "loras",
    "components",
    "duration",
    "seed",
    "format",
];

/// Les verbes dont une proposition peut poser une question (lib/proposal-question.mjs, `QUESTIONED`).
pub const QUESTIONNES: [&str; 5] = [
    "create_image",
    "create_video",
    "extend_video",
    "replace_character",
    "create_audio",
];
/// Une question plus longue n'est pas une question d'une phrase (`QUESTION_MAX`).
pub const QUESTION_MAX: usize = 240;

/// `capableTask` : un verbe dit à un grand modèle (les mots de tasks-capable.json, les rôles et leurs médias de
/// tasks.json).
pub fn tache_capable(nom: &str) -> Option<Value> {
    let tache = taches().get(nom)?;
    let mots = taches_capables().get(nom);
    let mut resultat = tache.as_object()?.clone();
    for cle in ["summary", "guidance", "prompt"] {
        if let Some(texte) = defini(mots, cle).filter(|valeur| vrai(Some(valeur))) {
            resultat.insert(cle.into(), texte.clone());
        }
    }
    let decrits = |specs: Option<&Value>, propres: Option<&Value>| -> Value {
        let mut sortie = Map::new();
        for (cle, spec) in specs.and_then(Value::as_object).into_iter().flatten() {
            let mut spec = spec.clone();
            if let Some(description) = champ(champ(propres, cle), "description").filter(|d| vrai(Some(d)))
                && let Some(objet) = spec.as_object_mut()
            {
                objet.insert("description".into(), description.clone());
            }
            sortie.insert(cle.clone(), spec);
        }
        Value::Object(sortie)
    };
    resultat.insert(
        "roles".into(),
        decrits(champ(Some(tache), "roles"), champ(mots, "roles")),
    );
    if champ(Some(tache), "arguments").is_some() {
        resultat.insert(
            "arguments".into(),
            decrits(champ(Some(tache), "arguments"), champ(mots, "arguments")),
        );
    }
    Some(Value::Object(resultat))
}

/// « Tout autoriser » : une vidéo part sans rien demander, l'outil ne dit donc plus au petit modèle local de l'accorder
/// d'abord en mots (`direct` à la place de `guidance`). Une création payante demande toujours, sur sa carte.
pub fn sans_accord(outils: &mut [Value]) {
    for fonction in outils.iter_mut().filter_map(|outil| outil.get_mut("function")) {
        let tache = fonction
            .get("name")
            .and_then(Value::as_str)
            .and_then(|nom| taches().get(nom));
        if let (Some(accord), Some(direct)) = (texte(tache, "guidance"), texte(tache, "direct"))
            && let Some(description) = fonction.get("description").and_then(Value::as_str)
        {
            fonction["description"] = json!(description.replacen(accord, direct, 1));
        }
    }
}

/// Les rôles d'un verbe qui prennent une image (`imageRoles`).
pub fn roles_d_image(nom: &str) -> Vec<String> {
    champ(taches().get(nom), "roles")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .filter(|(_, spec)| contient(champ(Some(spec), "media"), "image"))
        .map(|(role, _)| role.clone())
        .collect()
}

const PRISE: &str = "Number of a take of this project, as the user sees it (« PRISE 12 », « la prise 12 »).";

fn schema_source() -> Value {
    json!({
        "type": "object",
        "properties": {
            "image": {"type": "integer", "minimum": 0, "description": "Position of an image the user attached (0 = first)."},
            "resource": {"type": "string", "description": "ID of an active resource."},
            "frame": {"type": "integer", "minimum": 0, "maximum": 2, "description": "Frame of a video resource used as an image."},
            "output": {"type": "string", "description": "run_id of an earlier result in this conversation."},
            "index": {"type": "integer", "minimum": 0, "description": "Output position within that run (default 0)."},
            "take": {"type": "integer", "minimum": 1, "description": PRISE},
        },
        "additionalProperties": false,
    })
}

fn schema_source_capable() -> Value {
    json!({
        "type": "object",
        "properties": {
            "take": {"type": "integer", "minimum": 1},
            "ref": {"type": "integer", "minimum": 1},
            "frame": {"anyOf": [{"type": "string", "enum": ["first", "last"]}, {"type": "integer", "minimum": 0, "maximum": 2}]},
            "image": {"type": "integer", "minimum": 0},
            "output": {"type": "string"},
            "index": {"type": "integer", "minimum": 0},
        },
        "additionalProperties": false,
    })
}

/// Le même schéma sans `frame` : pour un rôle qui prend une vidéo entière.
fn sans_image(mut schema: Value) -> Value {
    if let Some(proprietes) = schema.get_mut("properties").and_then(Value::as_object_mut) {
        proprietes.shift_remove("frame");
    }
    schema
}

/// Ce qu'une conversation peut nommer (`available`, normalisé par `availability`).
#[derive(Debug, Clone, Default)]
pub struct Disponibles {
    pub images: i64,
    pub resources: Vec<Value>,
    pub outputs: Vec<Value>,
    pub takes: Vec<Value>,
}

impl Disponibles {
    /// `availability(available)` : rien quand `available` n'est pas donné.
    pub fn depuis(disponibles: Option<&Value>) -> Option<Disponibles> {
        let donne = disponibles?;
        let images = entier(champ(Some(donne), "images")).filter(|n| *n > 0).unwrap_or(0);
        Some(Disponibles {
            images,
            resources: liste(Some(donne), "resources")
                .iter()
                .filter(|item| texte(Some(item), "id").is_some())
                .cloned()
                .collect(),
            outputs: liste(Some(donne), "outputs")
                .iter()
                .filter(|item| {
                    texte(Some(item), "id").is_some() && entier(champ(Some(item), "count")).is_some_and(|n| n > 0)
                })
                .cloned()
                .collect(),
            takes: liste(Some(donne), "takes")
                .iter()
                .filter(|item| entier(champ(Some(item), "take")).is_some() && texte(Some(item), "mediaType").is_some())
                .cloned()
                .collect(),
        })
    }
}

fn maximum(nombres: impl Iterator<Item = f64>) -> Value {
    crate::json::nombre(nombres.fold(f64::NEG_INFINITY, f64::max))
}

/// La source d'un rôle limitée à ce que la conversation peut nommer (`availableSourceSchema`), ou rien.
fn schema_disponible(media: &Value, disponibles: &Disponibles) -> Option<Value> {
    let prend = |genre: Option<&str>| genre.is_some_and(|genre| contient(Some(media), genre));
    let numerote = |cle: &str, nombres: Vec<f64>, plus: Map<String, Value>| {
        let mut proprietes = Map::new();
        proprietes.insert(
            cle.into(),
            json!({"type": "integer", "minimum": 1, "maximum": maximum(nombres.into_iter())}),
        );
        proprietes.extend(plus);
        json!({"type": "object", "properties": proprietes, "required": [cle], "additionalProperties": false})
    };
    let mut variantes = Vec::new();
    let prises: Vec<f64> = disponibles
        .takes
        .iter()
        .filter(|item| prend(texte(Some(item), "mediaType")))
        .filter_map(|item| fini(champ(Some(item), "take")))
        .collect();
    if !prises.is_empty() {
        variantes.push(numerote("take", prises, Map::new()));
    }
    let image = contient(Some(media), "image");
    if image && disponibles.images > 0 {
        variantes.push(json!({
            "type": "object",
            "properties": {"image": {"type": "integer", "minimum": 0, "description": "Position of an image the user attached (0 = first).", "maximum": disponibles.images - 1}},
            "required": ["image"],
            "additionalProperties": false,
        }));
    }
    let donnees: Vec<&Value> = disponibles
        .resources
        .iter()
        .filter(|item| {
            let genre = texte(Some(item), "type");
            prend(genre) || (genre == Some("video") && image)
        })
        .collect();
    let referencees = !donnees.is_empty()
        && donnees
            .iter()
            .all(|item| entier(champ(Some(item), "reference")).is_some());
    let video = donnees.iter().any(|item| vaut(Some(item), "type", "video"));
    if referencees {
        let mut plus = Map::new();
        if image && video {
            plus.insert("frame".into(), json!({"type": "integer", "minimum": 0, "maximum": 2}));
        }
        let nombres = donnees
            .iter()
            .filter_map(|item| fini(champ(Some(item), "reference")))
            .collect();
        variantes.push(numerote("ref", nombres, plus));
    } else if !donnees.is_empty() {
        let mut proprietes = Map::new();
        let ids: Vec<Value> = donnees
            .iter()
            .filter_map(|item| champ(Some(item), "id").cloned())
            .collect();
        proprietes.insert(
            "resource".into(),
            json!({"type": "string", "enum": ids, "description": "ID of an active resource."}),
        );
        if image && video {
            proprietes.insert("frame".into(), schema_source()["properties"]["frame"].clone());
        }
        variantes.push(json!({"type": "object", "properties": proprietes, "required": ["resource"], "additionalProperties": false}));
    }
    let sorties: Vec<&Value> = disponibles
        .outputs
        .iter()
        .filter(|item| prend(texte(Some(item), "mediaType")) && !vrai(champ(Some(item), "numbered")))
        .collect();
    if !sorties.is_empty() {
        let ids: Vec<Value> = sorties
            .iter()
            .filter_map(|item| champ(Some(item), "id").cloned())
            .collect();
        let plus_grand = sorties
            .iter()
            .filter_map(|item| fini(champ(Some(item), "count")))
            .fold(f64::NEG_INFINITY, f64::max);
        variantes.push(json!({
            "type": "object",
            "properties": {
                "output": {"type": "string", "enum": ids, "description": "run_id of an earlier result in this conversation."},
                "index": {"type": "integer", "minimum": 0, "description": "Output position within that run (default 0).", "maximum": crate::json::nombre(plus_grand - 1.0)},
            },
            "required": ["output"],
            "additionalProperties": false,
        }));
    }
    match variantes.len() {
        0 => None,
        1 => variantes.pop(),
        _ => Some(json!({"anyOf": variantes})),
    }
}

/// Le schéma d'une source pour un rôle (`roleSchema`), tel que `#definition` le fait.
pub fn schema_de_role(media: &Value, disponibles: Option<&Value>, capable: bool) -> Option<Value> {
    let image = contient(Some(media), "image");
    if capable {
        return Some(if image {
            schema_source_capable()
        } else {
            sans_image(schema_source_capable())
        });
    }
    match Disponibles::depuis(disponibles) {
        Some(disponibles) => schema_disponible(media, &disponibles),
        None => Some(if image {
            schema_source()
        } else {
            sans_image(schema_source())
        }),
    }
}

/// Combien de secondes un clip neuf peut durer ici (`clips` des définitions, lu par lib/film-tool.mjs) : le modèle
/// pris quand l'utilisateur n'en nomme aucun, son plus long clip, puis les autres.
#[derive(Debug, Clone, PartialEq)]
pub struct Clips {
    pub name: String,
    pub longest: f64,
    pub others: Vec<(String, f64)>,
}

/// La liste des workflows et les familles, comme le catalogue les donne.
pub struct Catalogue<'a> {
    pub workflows: &'a [Value],
    pub familles: &'a Familles,
}

/// Les outils de création et la longueur d'un clip ici.
#[derive(Debug, Clone, Default)]
pub struct Definitions {
    pub outils: Vec<Value>,
    pub clips: Option<Clips>,
}

impl Catalogue<'_> {
    pub(crate) fn famille(&self, workflow: &Value) -> Option<&Value> {
        famille(self.familles, workflow)
    }

    pub(crate) fn pipeline(workflow: &Value) -> &str {
        texte(Some(workflow), "pipeline").unwrap_or_default()
    }

    /// Les places d'un workflow qui prennent un rôle du verbe (`slotsFor`).
    pub fn places<'w>(&self, workflow: &'w Value, role: &str, nom: &str) -> Vec<&'w Value> {
        let manifeste = self.famille(workflow);
        let groupes = liste(manifeste, "exclusive");
        let sien = groupes.iter().position(|groupe| contient(Some(groupe), role));
        if let Some(sien) = sien {
            let requis = champ(taches().get(nom), "roles")
                .and_then(Value::as_object)
                .into_iter()
                .flatten()
                .filter(|(autre, spec)| vrai(champ(Some(spec), "required")) && autre.as_str() != role);
            let ecarte = requis.into_iter().any(|(autre, _)| {
                groupes
                    .iter()
                    .enumerate()
                    .any(|(rang, groupe)| rang != sien && contient(Some(groupe), autre))
            });
            if ecarte {
                return Vec::new();
            }
        }
        let roles = champ(manifeste, "roles");
        liste(Some(workflow), "references")
            .iter()
            .filter(|place| {
                let son_role = texte(Some(place), "role").unwrap_or_default();
                vaut(champ(roles, son_role), "as", role)
            })
            .collect()
    }

    fn media_de_place<'w>(&'w self, workflow: &Value, place: &Value) -> Option<&'w str> {
        let role = texte(Some(place), "role").unwrap_or_default();
        texte(champ(champ(self.famille(workflow), "roles"), role), "media")
    }

    /// Si un workflow sait faire ce verbe (`serves`).
    pub fn sert(&self, workflow: &Value, nom: &str) -> bool {
        let Some(tache) = taches().get(nom) else { return false };
        let Some(manifeste) = self.famille(workflow) else {
            return false;
        };
        if !contient(champ(Some(manifeste), "tasks"), nom) {
            return false;
        }
        let sortie = texte(Some(tache), "output");
        if sortie != Some("source") && sortie != texte(Some(manifeste), "mediaType") {
            return false;
        }
        let roles = champ(Some(tache), "roles").and_then(Value::as_object);
        for (role, spec) in roles.into_iter().flatten() {
            if vrai(champ(Some(spec), "required"))
                && !self.places(workflow, role, nom).iter().any(|place| {
                    self.media_de_place(workflow, place)
                        .is_some_and(|m| contient(champ(Some(spec), "media"), m))
                })
            {
                return false;
            }
        }
        liste(Some(workflow), "references").iter().all(|place| {
            if !vrai(champ(Some(place), "required")) {
                return true;
            }
            let role = texte(Some(place), "role").unwrap_or_default();
            texte(champ(champ(Some(manifeste), "roles"), role), "as")
                .is_some_and(|comme| roles.is_some_and(|roles| roles.contains_key(comme)))
        })
    }

    pub(crate) fn requiert(workflow: &Value) -> bool {
        liste(Some(workflow), "references")
            .iter()
            .any(|place| vrai(champ(Some(place), "required")))
    }

    /// Pourquoi cet ordinateur ne crée rien, quels que soient les fichiers (pas de carte NVIDIA) ; rien quand un workflow
    /// s'y fait, ou s'y ferait une fois téléchargé.
    pub(crate) fn impossible_ici(&self) -> Option<&str> {
        let sans_materiel = |w: &&Value| vaut(Some(w), "unavailableKind", "hardware");
        let premier = self.workflows.iter().find(sans_materiel)?;
        self.workflows
            .iter()
            .all(|w| !vrai(champ(Some(w), "ready")) && (sans_materiel(&w) || !vrai(champ(Some(w), "builtin"))))
            .then(|| texte(Some(premier), "unavailableReason"))?
    }

    /// `workflow.ready && workflow.enabled !== false`.
    pub(crate) fn propose(workflow: &Value) -> bool {
        vrai(champ(Some(workflow), "ready")) && champ(Some(workflow), "enabled") != Some(&Value::Bool(false))
    }

    pub(crate) fn a_telecharger(&self, nom: &str) -> Vec<&Value> {
        self.workflows
            .iter()
            .filter(|workflow| {
                !vrai(champ(Some(workflow), "ready"))
                    && vrai(champ(Some(workflow), "builtin"))
                    && matches!(texte(Some(workflow), "unavailableKind"), Some("files" | "engine"))
                    && self.sert(workflow, nom)
            })
            .collect()
    }

    pub(crate) fn choisi_pour(&self, workflow: &Value) -> bool {
        vrai(champ(self.famille(workflow), "chooseFor"))
    }

    /// `#offeredFor`.
    fn offerts<'w>(&'w self, nom: &str, servants: Vec<&'w Value>) -> Vec<&'w Value> {
        if servants.is_empty() {
            return servants;
        }
        if nom == "create_video" || nom == "extend_video" {
            let ajoutes: Vec<&Value> = self
                .a_telecharger(nom)
                .into_iter()
                .filter(|workflow| {
                    champ(Some(workflow), "enabled") != Some(&Value::Bool(false))
                        && mene_le_chat(self.familles, Self::pipeline(workflow), nom)
                        && !Self::requiert(workflow)
                        && !servants
                            .iter()
                            .any(|autre| Self::pipeline(autre) == Self::pipeline(workflow))
                })
                .collect();
            return servants.into_iter().chain(ajoutes).collect();
        }
        if !servants.iter().all(|workflow| self.choisi_pour(workflow)) {
            return servants;
        }
        let faits: HashSet<&str> = servants.iter().map(|workflow| Self::pipeline(workflow)).collect();
        let voulus: Vec<&Value> = self
            .a_telecharger(nom)
            .into_iter()
            .filter(|workflow| self.choisi_pour(workflow) && !faits.contains(Self::pipeline(workflow)))
            .collect();
        servants.into_iter().chain(voulus).collect()
    }

    pub(crate) fn chronometre(workflow: &Value) -> bool {
        vaut(Some(workflow), "mediaType", "video")
            && vaut(champ(champ(Some(workflow), "parameters"), "frames"), "policy", "model")
    }

    pub(crate) fn tire_sa_graine(workflow: &Value) -> bool {
        vaut(champ(champ(Some(workflow), "parameters"), "seed"), "policy", "random")
    }

    /// Une vidéo dont la largeur et la hauteur sont les siennes (`sized`).
    pub fn dimensionne(workflow: &Value) -> bool {
        let parametres = champ(Some(workflow), "parameters");
        vaut(Some(workflow), "mediaType", "video")
            && ["width", "height"].iter().all(|cle| {
                let reglage = champ(parametres, cle);
                vrai(reglage) && !vaut(reglage, "policy", "model")
            })
    }

    pub(crate) fn images_par_seconde(workflow: &Value) -> f64 {
        let parametres = champ(Some(workflow), "parameters");
        defini(
            champ(champ(champ(Some(workflow), "profiles"), "draft"), "parameters"),
            "fps",
        )
        .or_else(|| defini(champ(parametres, "fps"), "value"))
        .or_else(|| defini(champ(parametres, "fps"), "default"))
        .and_then(Value::as_f64)
        .unwrap_or(24.0)
    }

    /// `frameCounts` : les nombres d'images qu'un workflow permet.
    pub(crate) fn nombres_d_images(&self, workflow: &Value) -> Vec<f64> {
        let politique = champ(champ(Some(workflow), "parameters"), "frames");
        let spec = champ(champ(self.famille(workflow), "parameters"), "frames")
            .cloned()
            .unwrap_or_else(|| json!({}));
        let spec = Value::Object(crate::politiques::effectif(politique, Some(&spec)));
        if let Some(choix) = champ(Some(&spec), "choices").filter(|choix| vrai(Some(choix))) {
            return choix
                .as_array()
                .map(|liste| liste.iter().filter_map(Value::as_f64).collect())
                .unwrap_or_default();
        }
        let pas = fini(champ(Some(&spec), "multipleOf"))
            .filter(|pas| *pas != 0.0)
            .unwrap_or(1.0);
        let bas = (defini(Some(&spec), "min").and_then(Value::as_f64).unwrap_or(1.0) / pas).ceil() * pas;
        let haut = defini(Some(&spec), "max")
            .and_then(Value::as_f64)
            .unwrap_or(bas + 600.0 * pas);
        let mut nombres = Vec::new();
        let mut valeur = bas;
        while valeur <= haut && nombres.len() < 4096 {
            nombres.push(valeur);
            valeur += pas;
        }
        nombres
    }

    /// Le plus long clip qu'un workflow fait d'un coup, au centième de seconde (`longestOf`).
    pub(crate) fn le_plus_long(&self, workflow: &Value) -> Option<f64> {
        let nombres = self.nombres_d_images(workflow);
        if nombres.is_empty() {
            return None;
        }
        let plus = nombres.iter().copied().fold(f64::NEG_INFINITY, f64::max);
        Some(moodix_store::js::au_centieme(plus / Self::images_par_seconde(workflow)))
    }

    /// `leadsChat`.
    pub(crate) fn mene(&self, workflow: &Value, nom: &str) -> bool {
        mene_le_chat(self.familles, Self::pipeline(workflow), nom)
            && (champ(Some(workflow), "ready") != Some(&Value::Bool(false))
                || vaut(Some(workflow), "unavailableKind", "engine")
                || !Self::requiert(workflow))
    }

    pub(crate) fn preference(&self, workflow: &Value) -> f64 {
        defini(self.famille(workflow), "preference")
            .and_then(Value::as_f64)
            .unwrap_or(0.0)
    }

    /// `clipsOf`.
    pub(crate) fn clips_de(&self, servants: &[&Value]) -> Option<Clips> {
        let faiseurs: Vec<(&Value, f64)> = servants
            .iter()
            .filter(|workflow| Self::chronometre(workflow))
            .filter_map(|workflow| {
                self.le_plus_long(workflow)
                    .filter(|n| *n != 0.0)
                    .map(|n| (*workflow, n))
            })
            .collect();
        let libres: Vec<(&Value, f64)> = faiseurs
            .iter()
            .filter(|(workflow, _)| !Self::requiert(workflow))
            .copied()
            .collect();
        let rang = |workflow: &Value| {
            [
                f64::from(u8::from(self.mene(workflow, "create_video"))),
                if champ(Some(workflow), "ready") == Some(&Value::Bool(false)) {
                    0.0
                } else {
                    1.0
                },
                self.preference(workflow),
                -(liste(Some(workflow), "references").len() as f64),
            ]
        };
        let mut tries = if libres.is_empty() { faiseurs.clone() } else { libres };
        tries.sort_by(|a, b| {
            let (x, y) = (rang(a.0), rang(b.0));
            match x.iter().zip(y.iter()).find(|(u, v)| u != v) {
                Some((u, v)) => v.partial_cmp(u).unwrap_or(std::cmp::Ordering::Equal),
                None => std::cmp::Ordering::Equal,
            }
        });
        let (habituel, plus_long) = *tries.first()?;
        Some(Clips {
            name: texte(Some(habituel), "name").unwrap_or_default().to_string(),
            longest: plus_long,
            others: faiseurs
                .iter()
                .filter(|(workflow, _)| !std::ptr::eq(*workflow, habituel))
                .map(|(workflow, n)| (texte(Some(workflow), "name").unwrap_or_default().to_string(), *n))
                .collect(),
        })
    }

    /// Un outil par verbe qu'au moins un workflow prêt sait faire (`definitions`). `disponibles` : ce que la
    /// conversation peut nommer (rien : les sources dites en général).
    pub fn definitions(&self, disponibles: Option<&Value>, formulation: Formulation) -> Definitions {
        let contexte = Disponibles::depuis(disponibles);
        let mut clips = None;
        let mut outils = Vec::new();
        let prets: Vec<&Value> = self
            .workflows
            .iter()
            .filter(|workflow| Self::propose(workflow))
            .collect();
        for (nom, tache) in taches() {
            if vrai(champ(Some(tache), "hand")) {
                continue;
            }
            let servants: Vec<&Value> = prets
                .iter()
                .copied()
                .filter(|workflow| self.sert(workflow, nom))
                .collect();
            let servants = if servants.is_empty() {
                self.a_telecharger(nom)
            } else {
                self.offerts(nom, servants)
            };
            if nom == "create_video" {
                clips = self.clips_de(&servants);
            }
            if !servants.is_empty()
                && let Some(outil) = self.definition(
                    nom,
                    &servants,
                    contexte.as_ref(),
                    formulation == Formulation::Capable,
                    clips.as_ref(),
                )
            {
                outils.push(outil);
            }
        }
        Definitions { outils, clips }
    }

    /// `#definition`.
    fn definition(
        &self,
        nom: &str,
        servants: &[&Value],
        disponibles: Option<&Disponibles>,
        capable: bool,
        clips: Option<&Clips>,
    ) -> Option<Value> {
        let tache = if capable {
            tache_capable(nom)?
        } else {
            taches().get(nom)?.clone()
        };
        let tache = Some(&tache);
        let mut proprietes = Map::new();
        let mut requis: Vec<String> = Vec::new();
        let mut offerts: HashSet<&'static str> = HashSet::new();
        // Le nom par lequel le modèle passe un workflow : son nom quand il est le seul à le porter, sinon son id.
        let nomme = |workflow: &Value| -> String {
            let son_nom = texte(Some(workflow), "name");
            let memes = servants
                .iter()
                .filter(|autre| texte(Some(autre), "name") == son_nom)
                .count();
            if memes == 1 {
                crate::valeur::dit(champ(Some(workflow), "name"))
            } else {
                crate::valeur::dit(champ(Some(workflow), "id"))
            }
        };
        fn politique_prompt(workflow: &Value) -> Option<&Value> {
            champ(champ(Some(workflow), "parameters"), "prompt")
        }
        let video = servants
            .iter()
            .any(|workflow| vaut(Some(workflow), "mediaType", "video"));
        let prompt_de_tache = defini(tache, "prompt").filter(|p| vrai(Some(p)));
        if let Some(prompt) = prompt_de_tache
            && servants
                .iter()
                .any(|workflow| vaut(politique_prompt(workflow), "policy", "model"))
        {
            let mut description = prompt.clone();
            let preneurs: Vec<&&Value> = servants
                .iter()
                .filter(|workflow| vaut(politique_prompt(workflow), "policy", "model"))
                .collect();
            let mut guides: Vec<(String, Vec<String>)> = Vec::new();
            for workflow in &preneurs {
                let guide = prompt_de_famille(self.familles, Self::pipeline(workflow), nom);
                if !guide.is_empty() {
                    match guides.iter_mut().find(|(sien, _)| sien == guide) {
                        Some((_, noms)) => noms.push(nomme(workflow)),
                        None => guides.push((guide.to_string(), vec![nomme(workflow)])),
                    }
                }
            }
            if guides.len() == 1 && guides[0].1.len() == preneurs.len() {
                description = json!(guides[0].0);
            } else if !guides.is_empty() {
                let mut morceaux = vec![crate::valeur::dit(Some(prompt))];
                morceaux.extend(
                    guides
                        .iter()
                        .map(|(guide, noms)| format!("For {}: {guide}", noms.join(", "))),
                );
                description = json!(morceaux.join(" "));
            }
            proprietes.insert(
                "prompt".into(),
                json!({"type": "string", "minLength": 1, "maxLength": 8000, "description": description}),
            );
            if servants.iter().all(|workflow| {
                vaut(politique_prompt(workflow), "policy", "model") && !possede(politique_prompt(workflow), "default")
            }) {
                requis.push("prompt".into());
            }
        }
        let roles = champ(tache, "roles")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        for (role, spec) in &roles {
            let spec = Some(spec);
            if vrai(champ(spec, "hand")) {
                continue;
            }
            let capacite = servants
                .iter()
                .map(|workflow| self.places(workflow, role, nom).len())
                .max()
                .unwrap_or(0);
            if capacite == 0 {
                continue;
            }
            let media = champ(spec, "media").cloned().unwrap_or(Value::Null);
            let schema = if capable {
                schema_de_role(&media, None, true)
            } else {
                match disponibles {
                    Some(disponibles) => schema_disponible(&media, disponibles),
                    None => schema_de_role(&media, None, false),
                }
            };
            let Some(schema) = schema else {
                if vrai(champ(spec, "required")) {
                    return None;
                }
                continue;
            };
            let variantes: Vec<&Value> = match champ(Some(&schema), "anyOf").and_then(Value::as_array) {
                Some(variantes) => variantes.iter().collect(),
                None => vec![&schema],
            };
            for variante in variantes {
                for cle in ["image", "resource", "output", "take", "ref"] {
                    if vrai(champ(champ(Some(variante), "properties"), cle)) {
                        offerts.insert(cle);
                    }
                }
            }
            let description = champ(spec, "description").cloned().unwrap_or(Value::Null);
            let propriete = if vrai(champ(spec, "many")) {
                json!({"type": "array", "items": schema, "maxItems": capacite, "description": description})
            } else {
                let mut objet = schema.as_object().cloned().unwrap_or_default();
                objet.insert("description".into(), description);
                Value::Object(objet)
            };
            proprietes.insert(role.clone(), propriete);
            if vrai(champ(spec, "required")) {
                requis.push(role.clone());
            }
        }
        if servants.len() > 1 {
            let special: String = servants
                .iter()
                .filter(|workflow| self.choisi_pour(workflow))
                .map(|workflow| {
                    format!(
                        " Pass {} for {}.",
                        nomme(workflow),
                        crate::valeur::dit(champ(self.famille(workflow), "chooseFor"))
                    )
                })
                .collect();
            let pipelines: HashSet<&str> = servants.iter().map(|workflow| Self::pipeline(workflow)).collect();
            let choisir = servants.iter().all(|workflow| self.choisi_pour(workflow)) && pipelines.len() > 1;
            let debut = if choisir {
                "The workflow that makes what the user asked for."
            } else if capable {
                "Only when the user names one of the workflows listed above. Omit it otherwise: the application picks the one that takes what you pass."
            } else {
                "Optional: force one of the workflows listed above, when the user names it. Omit it to let the application pick the best match."
            };
            let noms: Vec<String> = servants.iter().map(|workflow| nomme(workflow)).collect();
            proprietes.insert(
                "workflow".into(),
                json!({"type": "string", "enum": noms, "description": format!("{debut}{special}")}),
            );
            if choisir {
                requis.push("workflow".into());
            }
        }
        let sortie = texte(tache, "output");
        let durees: Vec<&&Value> = servants.iter().filter(|workflow| Self::chronometre(workflow)).collect();
        if sortie == Some("video") && !durees.is_empty() {
            let toujours = durees.len() == servants.len();
            let seulement = durees
                .iter()
                .map(|workflow| nomme(workflow))
                .collect::<Vec<_>>()
                .join(", ");
            let description = if capable {
                let mut texte = String::from(if nom == "extend_video" {
                    "Seconds of new footage to add after the source video, when the user gave a length"
                } else {
                    "Clip length in seconds, when the user gave one"
                });
                if toujours {
                    texte.push_str(
                        "; null when they gave none, and the application uses the usual length of the workflow.",
                    );
                } else {
                    texte.push_str(&format!(" (only for: {seulement})."));
                }
                texte.push_str(" Rounded to the closest length the workflow allows.");
                if nom == "create_video"
                    && let Some(clips) = clips
                {
                    texte.push(' ');
                    texte.push_str(&crate::film::mots_du_clip(clips));
                }
                texte
            } else {
                let mut texte = String::from(if nom == "extend_video" {
                    "Seconds of new footage to add after the source video: the length the user asked for"
                } else {
                    "Clip length in seconds: the length the user asked for"
                });
                texte.push_str(if toujours {
                    ", or null when they gave none."
                } else {
                    ", if they gave one."
                });
                texte.push_str(
                    " Never write the length in the prompt. Rounded to the closest length the workflow allows",
                );
                if !toujours {
                    texte.push_str(&format!(" (only for: {seulement})"));
                }
                texte.push('.');
                texte
            };
            let genre = if toujours {
                json!(["number", "null"])
            } else {
                json!("number")
            };
            proprietes.insert(
                "duration".into(),
                json!({"type": genre, "minimum": 0.5, "maximum": 120, "description": description}),
            );
            if toujours {
                requis.push("duration".into());
            }
        }
        let source_requise = vrai(champ(champ(champ(tache, "roles"), "source"), "required"));
        if sortie == Some("video") && !source_requise && servants.iter().any(|workflow| Self::dimensionne(workflow)) {
            proprietes.insert(
                "format".into(),
                json!({
                    "type": "string",
                    "enum": FORMATS,
                    "description": "Picture format, only when the user asks for one (\"vertical\" or \"portrait\" is 9:16, \"paysage\" 16:9, \"carré\" 1:1). Omit it otherwise: a video that starts from an image takes the format of that image.",
                }),
            );
        }
        if servants.iter().any(|workflow| Self::tire_sa_graine(workflow)) {
            proprietes.insert(
                "seed".into(),
                json!({
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 9_007_199_254_740_991_i64,
                    "description": "Only when the user gives a seed number: exactly that number. Omit it otherwise; the application draws one.",
                }),
            );
        }
        let mut proprietaires: Vec<(String, Vec<String>)> = Vec::new();
        for workflow in servants {
            let manifeste = self.famille(workflow);
            let parametres = champ(Some(workflow), "parameters")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            for (cle, politique) in &parametres {
                if cle == "prompt"
                    || !vaut(Some(politique), "policy", "model")
                    || RESERVES.contains(&cle.as_str())
                    || roles.contains_key(cle)
                {
                    continue;
                }
                if cle == "frames" && proprietes.contains_key("duration") {
                    continue;
                }
                let spec = champ(champ(manifeste, "parameters"), cle);
                let seulement: Vec<Option<String>> = roles_seulement(spec)
                    .iter()
                    .map(|role| texte(champ(champ(manifeste, "roles"), role), "as").map(str::to_string))
                    .collect();
                if !seulement.is_empty()
                    && !seulement.iter().any(|role| {
                        role.as_deref().is_some_and(|role| {
                            vrai(proprietes.get(role)) && !self.places(workflow, role, nom).is_empty()
                        })
                    })
                {
                    continue;
                }
                match proprietaires.iter_mut().find(|(sienne, _)| sienne == cle) {
                    Some((_, noms)) => noms.push(nomme(workflow)),
                    None => proprietaires.push((cle.clone(), vec![nomme(workflow)])),
                }
                let faite = politique_faite(self.familles, workflow, cle);
                let mut schema = schema_du_reglage(faite.as_ref(), spec);
                if capable
                    && !vrai(schema.get("description"))
                    && let Some((_, mots)) = REGLAGES_CAPABLES.iter().find(|(sien, _)| sien == cle)
                {
                    schema.insert("description".into(), json!(mots));
                }
                let nouvelle = match proprietes.get(cle).and_then(Value::as_object) {
                    Some(actuelle) => elargir(actuelle, &schema, &nomme(workflow)),
                    None => schema,
                };
                proprietes.insert(cle.clone(), Value::Object(nouvelle));
            }
            if let Some(loras) = loras_du_schema(self.familles, workflow) {
                let mut fusion = loras.as_object().cloned().unwrap_or_default();
                let mut dedans = proprietes
                    .get("loras")
                    .and_then(|actuel| actuel.get("properties"))
                    .and_then(Value::as_object)
                    .cloned()
                    .unwrap_or_default();
                for (id, entree) in loras["properties"].as_object().into_iter().flatten() {
                    dedans.insert(id.clone(), entree.clone());
                }
                fusion.insert("properties".into(), Value::Object(dedans));
                proprietes.insert("loras".into(), Value::Object(fusion));
            }
        }
        for (cle, noms) in &proprietaires {
            if noms.len() < servants.len()
                && let Some(propriete) = proprietes.get_mut(cle).and_then(Value::as_object_mut)
            {
                let mut morceaux = Vec::new();
                if let Some(avant) = propriete.get("description").filter(|d| vrai(Some(d))) {
                    morceaux.push(crate::valeur::dit(Some(avant)));
                }
                morceaux.push(format!("Only for: {}.", noms.join(", ")));
                propriete.insert("description".into(), json!(morceaux.join(" ")));
            }
        }
        for (cle, spec) in champ(tache, "arguments")
            .and_then(Value::as_object)
            .into_iter()
            .flatten()
        {
            proprietes.insert(cle.clone(), spec.clone());
        }
        if sortie == Some("video") || (sortie == Some("source") && video) {
            let description = if capable {
                "One or two sentences in the user’s language, shown on the card of the proposal: what it will be."
            } else {
                "One or two sentences explaining the proposal to the user, who must confirm every video."
            };
            proprietes.insert(
                "intention".into(),
                json!({"type": "string", "minLength": 1, "maxLength": 2000, "description": description}),
            );
            if sortie == Some("video") {
                requis.push("intention".into());
            }
        }
        if capable && QUESTIONNES.contains(&nom) {
            proprietes.insert(
                "question".into(),
                json!({
                    "type": "string",
                    "maxLength": QUESTION_MAX,
                    "description": "Only when one choice really changes the result and the user did not say it: one short question in the user’s language, shown over « Créer ». Nothing starts until they answer. Omit it otherwise.",
                }),
            );
        }
        let finals: Vec<&Value> = servants
            .iter()
            .filter(|workflow| vrai(champ(champ(Some(workflow), "profiles"), "final")))
            .filter_map(|workflow| champ(Some(workflow), "id"))
            .collect();
        let brouillons: Vec<&Value> = disponibles
            .map(|disponibles| {
                disponibles
                    .outputs
                    .iter()
                    .filter(|item| {
                        vrai(champ(Some(item), "draft"))
                            && champ(Some(item), "workflowId")
                                .is_some_and(|id| finals.iter().any(|f| crate::valeur::identiques(f, id)))
                    })
                    .collect()
            })
            .unwrap_or_default();
        let par_prise = !capable
            && !brouillons.is_empty()
            && brouillons
                .iter()
                .all(|item| entier(champ(Some(item), "take")).is_some());
        if !finals.is_empty() && (disponibles.is_none() || capable || !brouillons.is_empty()) {
            let mut propriete = Map::new();
            propriete.insert("type".into(), json!(if par_prise { "integer" } else { "string" }));
            if disponibles.is_some() && !capable {
                let valeurs: Vec<Value> = brouillons
                    .iter()
                    .map(|item| {
                        champ(Some(item), if par_prise { "take" } else { "id" })
                            .cloned()
                            .unwrap_or(Value::Null)
                    })
                    .collect();
                propriete.insert("enum".into(), Value::Array(valeurs));
            }
            let description = if capable {
                "When the user asks for the final version of a draft: the run_id of that draft, with stage final and intention. The draft keeps its prompt, its length and its inputs: prompt and duration are then not used, and no other argument is accepted.".to_string()
            } else {
                format!(
                    "{} of an approved draft to render again with the final profile: pass it with stage=final and intention. The draft keeps its prompt, its length and its inputs: what prompt and duration say is then not used, and no other argument is accepted.",
                    if par_prise { "Take number" } else { "run_id" }
                )
            };
            propriete.insert("description".into(), json!(description));
            proprietes.insert("reuse_output".into(), Value::Object(propriete));
        }
        let lignes: Vec<String> = servants
            .iter()
            .map(|workflow| {
                let son_nom = crate::valeur::dit(champ(Some(workflow), "name"));
                let tete = if nomme(workflow) == son_nom {
                    son_nom
                } else {
                    format!("{}: {son_nom}", crate::valeur::dit(champ(Some(workflow), "id")))
                };
                format!(
                    "- {tete}. {} ({}: {})",
                    crate::valeur::dit(champ(Some(workflow), "description")),
                    if capable { "inputs" } else { "accepts" },
                    self.acceptes(workflow, nom)
                )
            })
            .collect();
        let sortes: &[(&str, &str)] = if capable {
            &[
                ("take", "{\"take\": n} the take « PRISE n » of the project"),
                (
                    "ref",
                    "{\"ref\": n} the reference #refN of the project; \"frame\": \"last\" for the last image of a video take or reference (to start a new clip where it ends), \"first\" for its first; 0, 1 or 2 for a sample of a video reference",
                ),
                (
                    "image",
                    "{\"image\": n} the n-th image the user attached in this conversation (0 = first)",
                ),
                (
                    "output",
                    "{\"output\": \"run_id\"} an earlier result of this conversation that has no take number, with \"index\" for its position in the run",
                ),
            ]
        } else {
            &[
                ("take", "{\"take\": n} the take « PRISE n » of the project"),
                (
                    "ref",
                    "{\"ref\": n} the reference #refN of the project, with \"frame\": 0, 1 or 2 for a picture of a video reference",
                ),
                (
                    "image",
                    "{\"image\": n} is the n-th image the user attached in this conversation (0 = first)",
                ),
                ("resource", "{\"resource\": \"id\"} an active resource"),
                (
                    "output",
                    "{\"output\": \"run_id\"} an earlier result of this conversation",
                ),
            ]
        };
        let dites: Vec<&str> = sortes
            .iter()
            .filter(|(cle, _)| offerts.contains(cle))
            .map(|(_, texte)| *texte)
            .collect();
        let sources = if dites.is_empty() {
            String::new()
        } else {
            format!("\nSources: {}.", dites.join("; "))
        };
        Some(json!({
            "type": "function",
            "function": {
                "name": nom,
                "description": format!(
                    "{} {}\nWorkflows:\n{}{sources}",
                    crate::valeur::dit(champ(tache, "summary")),
                    crate::valeur::dit(champ(tache, "guidance")),
                    lignes.join("\n")
                ),
                "parameters": {"type": "object", "properties": proprietes, "required": requis, "additionalProperties": false},
            },
        }))
    }

    /// Les rôles qu'un workflow prend pour ce verbe, ou « prompt only » (`accepted`).
    pub(crate) fn acceptes(&self, workflow: &Value, nom: &str) -> String {
        let roles: Vec<&String> = champ(taches().get(nom), "roles")
            .and_then(Value::as_object)
            .into_iter()
            .flatten()
            .filter(|(role, spec)| !vrai(champ(Some(spec), "hand")) && !self.places(workflow, role, nom).is_empty())
            .map(|(role, _)| role)
            .collect();
        if roles.is_empty() {
            "prompt only".to_string()
        } else {
            roles.iter().map(|role| role.as_str()).collect::<Vec<_>>().join(", ")
        }
    }
}

/// Un réglage que plusieurs workflows tiennent avec des bornes différentes (`widen`) : les plus larges, et la
/// description de chacun quand elle diffère.
fn elargir(actuel: &Map<String, Value>, schema: &Map<String, Value>, id: &str) -> Map<String, Value> {
    let mut fusion = actuel.clone();
    for (cle, plus) in [("minimum", false), ("maximum", true)] {
        match (
            schema.get(cle).and_then(Value::as_f64),
            fusion.get(cle).and_then(Value::as_f64),
        ) {
            (Some(a), Some(b)) if schema.contains_key(cle) && fusion.contains_key(cle) => {
                fusion.insert(cle.into(), crate::json::nombre(if plus { a.max(b) } else { a.min(b) }));
            }
            _ if schema.contains_key(cle) && fusion.contains_key(cle) => {}
            _ => {
                fusion.shift_remove(cle);
            }
        }
    }
    if let Some(description) = schema.get("description").filter(|d| vrai(Some(d))) {
        let dite = crate::valeur::dit(Some(description));
        let deja = fusion
            .get("description")
            .and_then(Value::as_str)
            .is_some_and(|avant| avant.contains(&dite));
        if !deja {
            let mut morceaux = Vec::new();
            if let Some(avant) = fusion.get("description").filter(|d| vrai(Some(d))) {
                morceaux.push(crate::valeur::dit(Some(avant)));
            }
            morceaux.push(format!("For {id}: {dite}"));
            fusion.insert("description".into(), json!(morceaux.join(" ")));
        }
    }
    fusion
}
