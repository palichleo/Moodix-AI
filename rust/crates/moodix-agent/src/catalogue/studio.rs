//! Ce que le Studio, les boutons d'une prise, la Bobine et la carte d'une proposition lisent du catalogue des outils
//! (lib/tool-catalog.mjs : `studio`, `actions`, `animation`, `videoModels`, `choices`, `room`, `lengths`,
//! `lacking`, et leurs aides `finishOf`, `cameraSettings`, `studioSetting`, `stagesOf`, `settingInput`,
//! `workflowLoras`). Des fonctions pures sur la liste des workflows ; ce qui se lit ailleurs (les téléchargements, les
//! durées mesurées ici, les choix de l'utilisateur) est donné par l'appelant.

use std::collections::HashMap;

use moodix_models::workflows::regles::lora_fait;
use serde_json::{Map, Value, json};

use super::Catalogue;
use super::entrees::{Fournies, ou_liste};
use super::route::nom_de_lora;
use crate::camera::{genre_d_angle, prend_la_camera};
use crate::politiques::{effectif, politique_faite};
use crate::textes::taches;
use crate::valeur::{champ, contient, defini, dit, fini, liste, possede, texte, vaut, vrai};

/// Les verbes dont le Studio liste les modèles même absents de cet ordinateur (`CREATES`).
const CREE: [&str; 4] = ["create_image", "create_video", "create_audio", "create_object"];
/// Ce que le Studio règle avec ses propres commandes : pas de ligne de « Plus de réglages » (`STUDIO_OWN`).
const DU_STUDIO: [&str; 7] = ["prompt", "width", "height", "frames", "stage", "seed", "expandPrompt"];

/// Ce que le Studio reçoit d'ailleurs que du catalogue.
#[derive(Debug, Clone, Copy, Default)]
pub struct ContexteStudio<'a> {
    /// Ce que chaque workflow livré à qui manquent ses fichiers téléchargerait (`offers`), par identifiant.
    pub offres: Option<&'a Map<String, Value>>,
    /// Quand l'utilisateur a changé chaque partie de chaque workflow (`changes`), par identifiant.
    pub changements: Option<&'a Map<String, Value>>,
    /// Ce que chaque modèle qui refilme un clip a pris sur cet ordinateur (`timing.made`), par identifiant.
    pub faits: Option<&'a Map<String, Value>>,
    /// Ce que le moteur dit de chaque famille (`capabilities`), pour `maxPixels`.
    pub capacites: Option<&'a Map<String, Value>>,
    /// Le modèle choisi par défaut pour chaque verbe (`firsts`).
    pub premiers: Option<&'a Map<String, Value>>,
    pub noms_des_loras: Option<&'a HashMap<String, String>>,
}

fn ordre_par_preference<'c>(catalogue: &'c Catalogue<'_>) -> impl Fn(&&Value, &&Value) -> std::cmp::Ordering + 'c {
    move |a, b| catalogue.preference(b).total_cmp(&catalogue.preference(a))
}

impl<'a> Catalogue<'a> {
    fn prets(&self) -> Vec<&Value> {
        self.workflows
            .iter()
            .filter(|w| vrai(champ(Some(w), "ready")))
            .collect()
    }

    /// Ceux de `liste` qui font ce verbe (`#serving`).
    fn servants<'w>(&self, nom: &str, liste: &[&'w Value]) -> Vec<&'w Value> {
        liste.iter().copied().filter(|w| self.sert(w, nom)).collect()
    }

    fn a_une_place(&self, workflow: &Value, role: &str, nom: &str, media: &str) -> bool {
        self.places(workflow, role, nom)
            .iter()
            .any(|place| self.media_de_place(workflow, place) == Some(media))
    }

    /// Les médias sur lesquels chaque bouton d'une prise agit (`actions`).
    pub fn actions(&self) -> Value {
        let prets = self.prets();
        let mut resultat = Map::new();
        for nom in [
            "upscale",
            "interpolate",
            "extend_video",
            "refilm_video",
            "create_object",
        ] {
            let mut medias: Vec<String> = Vec::new();
            for workflow in self.servants(nom, &prets) {
                for place in self.places(workflow, "source", "") {
                    if let Some(media) = self.media_de_place(workflow, place)
                        && !medias.iter().any(|m| m == media)
                    {
                        medias.push(media.to_string());
                    }
                }
            }
            resultat.insert(nom.into(), json!(medias));
        }
        let anime = self
            .servants("create_video", &prets)
            .iter()
            .any(|w| self.a_une_place(w, "start_image", "create_video", "image"));
        resultat.insert("animate".into(), json!(if anime { vec!["image"] } else { vec![] }));
        let modifie = self
            .servants("create_image", &prets)
            .iter()
            .any(|w| self.a_une_place(w, "source", "create_image", "image"));
        resultat.insert("edit".into(), json!(if modifie { vec!["image"] } else { vec![] }));
        let tourne = self.servants("create_image", &prets).iter().any(|w| {
            genre_d_angle(Self::pipeline(w), "create_image") == "turn"
                && vaut(champ(champ(Some(w), "parameters"), "prompt"), "policy", "model")
                && self.a_une_place(w, "source", "create_image", "image")
        });
        resultat.insert("turn".into(), json!(if tourne { vec!["image"] } else { vec![] }));
        let attendent: Vec<&Value> = self
            .workflows
            .iter()
            .filter(|w| {
                !vrai(champ(Some(w), "ready"))
                    && vrai(champ(Some(w), "builtin"))
                    && vaut(Some(w), "unavailableKind", "engine")
            })
            .collect();
        let mut moteur = Map::new();
        for nom in ["upscale", "interpolate"] {
            let mut servants = self.servants(nom, &attendent);
            servants.sort_by(ordre_par_preference(self));
            for workflow in servants {
                for place in self.places(workflow, "source", "") {
                    let Some(media) = self.media_de_place(workflow, place) else {
                        continue;
                    };
                    if contient(resultat.get(nom), media) {
                        continue;
                    }
                    let du_verbe = moteur.entry(nom).or_insert_with(|| Value::Object(Map::new()));
                    if let Some(objet) = du_verbe.as_object_mut()
                        && !objet.contains_key(media)
                    {
                        objet.insert(
                            media.into(),
                            champ(Some(workflow), "name").cloned().unwrap_or(Value::Null),
                        );
                    }
                }
            }
        }
        resultat.insert("engine".into(), Value::Object(moteur));
        Value::Object(resultat)
    }

    /// La vidéo que « Animer » d'une prise fait (`animation`) : le modèle que le Studio prend pour animer, sa
    /// longueur et celles qu'il laisse choisir ; rien quand aucun ne part d'une image.
    pub fn animation(&self) -> Option<Value> {
        let prets = self.prets();
        let mut servants = self.servants("create_video", &prets);
        servants.sort_by(ordre_par_preference(self));
        let workflow = servants
            .into_iter()
            .find(|w| self.a_une_place(w, "start_image", "create_video", "image"))?;
        let spec_famille = champ(champ(self.famille(workflow), "parameters"), "frames");
        let sienne = champ(champ(Some(workflow), "parameters"), "frames");
        let fps = Self::images_par_seconde(workflow);
        let standard = defini(sienne, "value")
            .or_else(|| defini(sienne, "default"))
            .or_else(|| defini(spec_famille, "default"))
            .and_then(Value::as_f64)
            .filter(|s| s.is_finite());
        let secondes = standard.map_or(5.0, |s| (s / fps * 10.0).round() / 10.0);
        let mut longueurs = Value::Null;
        if Self::chronometre(workflow) {
            let spec = effectif(sienne, spec_famille);
            let bornes: Vec<f64> = match spec.get("choices").and_then(Value::as_array) {
                Some(choix) => choix
                    .iter()
                    .filter_map(Value::as_f64)
                    .filter(|x| x.is_finite())
                    .collect(),
                None => [spec.get("min"), spec.get("max")]
                    .into_iter()
                    .filter_map(|v| fini(v))
                    .collect(),
            };
            if !bornes.is_empty() {
                let min = bornes.iter().copied().fold(f64::INFINITY, f64::min);
                let max = bornes.iter().copied().fold(f64::NEG_INFINITY, f64::max);
                longueurs = json!({
                    "min": crate::json::nombre(min / fps),
                    "max": crate::json::nombre(max / fps),
                    "standard": crate::json::nombre(secondes),
                });
            }
        }
        Some(json!({
            "id": champ(Some(workflow), "id"),
            "name": champ(Some(workflow), "name"),
            "seconds": crate::json::nombre(secondes),
            "lengths": longueurs,
        }))
    }

    /// Les modèles dont une prise de la Bobine peut être faite, un par famille vidéo (`videoModels`). `chat` : pour la
    /// carte d'une proposition de Moodix AI.
    pub fn modeles_video(&self, chat: bool) -> Vec<Value> {
        let a_telecharger: Vec<&Value> = self
            .workflows
            .iter()
            .filter(|w| {
                !vrai(champ(Some(w), "ready"))
                    && vrai(champ(Some(w), "builtin"))
                    && matches!(texte(Some(w), "unavailableKind"), Some("files" | "engine"))
            })
            .collect();
        let tous: Vec<&Value> = self.workflows.iter().collect();
        let mut listes: Vec<Vec<&Value>> = Vec::new();
        if chat {
            listes.push(
                tous.iter()
                    .copied()
                    .filter(|w| vrai(champ(Some(w), "ready")) && champ(Some(w), "enabled") != Some(&Value::Bool(false)))
                    .collect(),
            );
        }
        listes.push(tous.iter().copied().filter(|w| vrai(champ(Some(w), "ready"))).collect());
        listes.push(
            tous.iter()
                .copied()
                .filter(|w| !vrai(champ(Some(w), "ready")) && vaut(Some(w), "unavailableKind", "hardware"))
                .collect(),
        );
        listes.push(a_telecharger.clone());
        listes.push(
            tous.iter()
                .copied()
                .filter(|w| !vrai(champ(Some(w), "ready")))
                .collect(),
        );
        let entree = |workflow: &Value, nom: &str| -> Value {
            let mut roles = Map::new();
            for (role, spec) in champ(taches().get(nom), "roles")
                .and_then(Value::as_object)
                .into_iter()
                .flatten()
            {
                let medias = liste(Some(spec), "media");
                if !medias.is_empty() && medias.iter().all(|m| m.as_str() == Some("audio")) {
                    continue;
                }
                let places = self.places(workflow, role, nom);
                let manifeste = self.famille(workflow);
                let lie = places.iter().any(|place| {
                    let r = texte(Some(place), "role").unwrap_or_default();
                    vrai(champ(champ(champ(manifeste, "roles"), r), "requiresLora"))
                });
                let mut decrit = Map::new();
                decrit.insert("count".into(), json!(places.len()));
                if vrai(champ(Some(spec), "required")) || places.iter().any(|p| vrai(champ(Some(p), "required"))) {
                    decrit.insert("required".into(), json!(true));
                }
                if lie && self.lora_lie(workflow).is_none() {
                    decrit.insert("lora".into(), json!(false));
                }
                roles.insert(role.clone(), Value::Object(decrit));
            }
            let longueurs = self.longueurs(workflow, nom);
            let plus_long = longueurs
                .as_ref()
                .map(|(secondes, _)| secondes.iter().copied().fold(0.0, f64::max))
                .filter(|x| *x != 0.0);
            let plus_court = longueurs
                .as_ref()
                .filter(|(secondes, _)| !secondes.is_empty())
                .and_then(|_| self.images_pour(workflow, 0.0, nom == "extend_video").ok())
                .map(|(_, secondes)| secondes);
            let mut decrit = Map::new();
            decrit.insert("id".into(), champ(Some(workflow), "id").cloned().unwrap_or(Value::Null));
            decrit.insert(
                "name".into(),
                champ(Some(workflow), "name").cloned().unwrap_or(Value::Null),
            );
            decrit.insert("roles".into(), Value::Object(roles));
            decrit.insert("longest".into(), plus_long.map_or(Value::Null, crate::json::nombre));
            decrit.insert("shortest".into(), plus_court.map_or(Value::Null, crate::json::nombre));
            if vrai(champ(Some(workflow), "ready")) {
                if chat && champ(Some(workflow), "enabled") == Some(&Value::Bool(false)) {
                    decrit.insert("offered".into(), json!(false));
                }
            } else if a_telecharger.iter().any(|w| std::ptr::eq(*w, workflow)) {
                decrit.insert("missing".into(), json!(true));
            } else {
                let raison = texte(Some(workflow), "unavailableReason")
                    .filter(|r| !r.is_empty())
                    .unwrap_or("il ne se fait pas sur cet ordinateur.");
                decrit.insert("unavailable".into(), json!(raison));
            }
            Value::Object(decrit)
        };
        let choisi = |famille: &str, nom: &str| -> Value {
            for liste_ in &listes {
                if let Some(workflow) = liste_
                    .iter()
                    .find(|w| Self::pipeline(w) == famille && self.sert(w, nom))
                {
                    return entree(workflow, nom);
                }
            }
            Value::Null
        };
        let mut familles: Vec<&str> = Vec::new();
        for workflow in &tous {
            let famille = Self::pipeline(workflow);
            if familles.contains(&famille) {
                continue;
            }
            let manifeste = self.familles.manifestes.get(famille);
            if vaut(manifeste, "mediaType", "video")
                && !vrai(champ(champ(manifeste, "parameters"), "camera"))
                && contient(champ(manifeste, "tasks"), "create_video")
            {
                familles.push(famille);
            }
        }
        let mut modeles: Vec<(f64, String, Value)> = familles
            .into_iter()
            .map(|famille| {
                let manifeste = self.familles.manifestes.get(famille);
                let nom = texte(champ(manifeste, "model"), "name")
                    .filter(|n| !n.is_empty())
                    .unwrap_or(famille);
                let preference = defini(manifeste, "preference").and_then(Value::as_f64).unwrap_or(0.0);
                let modele = json!({
                    "family": famille,
                    "name": nom,
                    "sound": vrai(champ(champ(manifeste, "parameters"), "audio")),
                    "create_video": choisi(famille, "create_video"),
                    "extend_video": choisi(famille, "extend_video"),
                });
                (preference, famille.to_string(), modele)
            })
            .filter(|(_, _, modele)| vrai(modele.get("create_video")))
            .collect();
        modeles.sort_by(|a, b| {
            b.0.total_cmp(&a.0)
                .then_with(|| moodix_models::bibliotheque::comparer_noms(&a.1, &b.1))
        });
        modeles.into_iter().map(|(_, _, modele)| modele).collect()
    }

    /// Les modèles de la carte d'une proposition vidéo de Moodix AI (`choices`) ; rien pour un autre verbe.
    /// `entrees` : celles de la carte par rôle du verbe, chacune avec son média, les grisées comprises.
    pub fn choix(&self, nom: &str, entrees: &Fournies) -> Option<Vec<Value>> {
        if nom != "create_video" && nom != "extend_video" {
            return None;
        }
        let listes = self.modeles_video(true);
        let suites: Vec<String> = listes
            .iter()
            .filter(|m| vrai(m.get("extend_video")) && !vrai(champ(m.get("extend_video"), "unavailable")))
            .map(|m| dit(champ(m.get("extend_video"), "name")))
            .collect();
        let suites = ou_liste(&suites);
        let roles_de_la_carte = |entree: Option<&Value>, verbe: &str| -> Value {
            let Some(entree) = entree.filter(|e| !e.is_null()) else {
                return Value::Null;
            };
            let mut copie = entree.as_object().cloned().unwrap_or_default();
            let roles: Map<String, Value> = champ(Some(entree), "roles")
                .and_then(Value::as_object)
                .into_iter()
                .flatten()
                .filter(|(role, _)| !vrai(champ(champ(champ(taches().get(verbe), "roles"), role), "hand")))
                .map(|(role, valeur)| (role.clone(), valeur.clone()))
                .collect();
            copie.insert("roles".into(), Value::Object(roles));
            Value::Object(copie)
        };
        Some(
            listes
                .iter()
                .map(|modele| {
                    let entree = modele.get(nom).filter(|e| !e.is_null());
                    let etiquette = entree
                        .and_then(|e| e.get("name"))
                        .or_else(|| champ(modele.get("create_video"), "name"))
                        .map(|n| dit(Some(n)))
                        .unwrap_or_default();
                    let workflow = entree.and_then(|e| {
                        self.workflows.iter().find(|w| champ(Some(w), "id") == e.get("id"))
                    });
                    let placement = workflow.map(|w| self.placer(w, entrees, nom));
                    let manque = placement.as_ref().and_then(|p| p.manque.clone());
                    let place_manquante = manque.as_ref().and_then(|manque| {
                        workflow.and_then(|w| {
                            liste(Some(w), "references")
                                .iter()
                                .find(|place| super::entrees::nom_de_place(place) == *manque)
                        })
                    });
                    let eteint = match entree {
                        None => {
                            let suite = if suites.is_empty() {
                                String::new()
                            } else {
                                format!(" Pour une suite : {suites}.")
                            };
                            format!("{etiquette} ne prolonge pas une vidéo.{suite}")
                        }
                        Some(e) if vrai(e.get("unavailable")) => {
                            format!("{etiquette} : {}", dit(e.get("unavailable")))
                        }
                        Some(e) if e.get("offered") == Some(&Value::Bool(false)) => format!(
                            "{etiquette} n’est pas proposé à Moodix AI : activez « Proposé à Moodix AI » sur sa page (Paramètres › Création)."
                        ),
                        Some(_) => match (place_manquante, workflow) {
                            (Some(place), Some(w)) => {
                                let role = texte(Some(place), "role").unwrap_or_default();
                                if vaut(champ(champ(self.famille(w), "roles"), role), "as", "start_image") {
                                    format!(
                                        "{etiquette} part d’une image de début : ajoutez-en une à la carte, puis choisissez-le."
                                    )
                                } else {
                                    format!(
                                        "{etiquette} ne se fait pas sans « {} » : ajoutez-la à la carte, puis choisissez-le.",
                                        manque.clone().unwrap_or_default()
                                    )
                                }
                            }
                            _ => String::new(),
                        },
                    };
                    let mut choix = Map::new();
                    choix.insert("family".into(), modele.get("family").cloned().unwrap_or(Value::Null));
                    choix.insert("name".into(), json!(etiquette));
                    choix.insert("sound".into(), modele.get("sound").cloned().unwrap_or(Value::Null));
                    choix.insert(
                        "create_video".into(),
                        roles_de_la_carte(modele.get("create_video"), "create_video"),
                    );
                    choix.insert(
                        "extend_video".into(),
                        roles_de_la_carte(modele.get("extend_video"), "extend_video"),
                    );
                    choix.insert(
                        "workflowId".into(),
                        entree.and_then(|e| e.get("id")).cloned().unwrap_or(Value::Null),
                    );
                    if entree.is_some_and(|e| vrai(e.get("missing"))) {
                        choix.insert("missing".into(), json!(true));
                    }
                    if !eteint.is_empty() {
                        choix.insert("off".into(), json!(eteint));
                    }
                    let tout = placement.is_some_and(|p| p.manque.is_none() && p.laissees.is_empty());
                    choix.insert("all".into(), json!(tout));
                    Value::Object(choix)
                })
                .collect(),
        )
    }

    /// Le workflow livré de ce verbe à qui ne manque qu'un fichier, quand aucun prêt ne le fait (`lacking`).
    pub fn manquant(&self, nom: &str) -> Option<&Value> {
        let proposes: Vec<&Value> = self.workflows.iter().filter(|w| Self::propose(w)).collect();
        if !self.servants(nom, &proposes).is_empty() {
            return None;
        }
        self.a_telecharger(nom).into_iter().next()
    }

    /// Ce qu'une image de plus trouverait dans une proposition (`room`) : `here`, les rôles où ce workflow en
    /// prendrait une ; `none`, il n'en prend aucune ; `other`, un autre workflow prêt qui la prendrait.
    /// `references` : les entrées de la proposition, chacune avec sa place (`input`).
    pub fn place_en_plus(&self, nom: &str, workflow: &Value, references: &[Map<String, Value>]) -> Value {
        let Some(tache) = taches().get(nom) else {
            return json!({ "here": [], "none": true, "other": null });
        };
        let roles = champ(self.famille(workflow), "roles");
        let mut fournies: Fournies = Vec::new();
        for reference in references {
            let place = liste(Some(workflow), "references")
                .iter()
                .find(|place| champ(Some(place), "id") == reference.get("input"));
            let role = place.and_then(|p| texte(Some(p), "role")).and_then(|r| champ(roles, r));
            if let Some(comme) = texte(role, "as") {
                let media = champ(role, "media").cloned().unwrap_or(Value::Null);
                let source: Map<String, Value> = [("media".to_string(), media)].into_iter().collect();
                match fournies.iter_mut().find(|(r, _)| r == comme) {
                    Some((_, liste)) => liste.push(source),
                    None => fournies.push((comme.to_string(), vec![source])),
                }
            }
        }
        let en_image: Vec<(&String, &Value)> = champ(Some(tache), "roles")
            .and_then(Value::as_object)
            .into_iter()
            .flatten()
            .filter(|(_, spec)| contient(champ(Some(spec), "media"), "image") && !vrai(champ(Some(spec), "hand")))
            .collect();
        let prend = |candidat: &Value| -> Vec<String> {
            en_image
                .iter()
                .filter(|(role, spec)| {
                    vrai(champ(Some(spec), "many"))
                        || fournies
                            .iter()
                            .find(|(r, _)| r == *role)
                            .is_none_or(|(_, l)| l.is_empty())
                })
                .filter(|(role, _)| {
                    let mut plus = fournies.clone();
                    let image: Map<String, Value> = [("media".to_string(), json!("image"))].into_iter().collect();
                    match plus.iter_mut().find(|(r, _)| r == *role) {
                        Some((_, liste)) => liste.push(image),
                        None => plus.push(((*role).clone(), vec![image])),
                    }
                    let a_part = liste(
                        champ(Some(candidat), "pipeline")
                            .and_then(|p| p.as_str().and_then(|p| self.familles.manifestes.get(p))),
                        "exclusive",
                    )
                    .iter()
                    .filter(|groupe| {
                        groupe.as_array().into_iter().flatten().any(|r| {
                            r.as_str()
                                .is_some_and(|r| plus.iter().any(|(s, l)| s == r && !l.is_empty()))
                        })
                    })
                    .count();
                    a_part < 2 && self.assignable(candidat, &plus, nom)
                })
                .map(|(role, _)| (*role).clone())
                .collect()
        };
        let ici = prend(workflow);
        let aucune = !en_image
            .iter()
            .any(|(role, _)| self.a_une_place(workflow, role, nom, "image"));
        let autre = if ici.is_empty() {
            let proposes: Vec<&Value> = self.workflows.iter().filter(|w| Self::propose(w)).collect();
            self.servants(nom, &proposes)
                .into_iter()
                .find(|w| champ(Some(w), "id") != champ(Some(workflow), "id") && !prend(w).is_empty())
                .and_then(|w| champ(Some(w), "name").cloned())
                .unwrap_or(Value::Null)
        } else {
            Value::Null
        };
        json!({ "here": ici, "none": aucune, "other": autre })
    }

    /// Les longueurs des clips des workflows de ce verbe dont le modèle choisit la durée (`lengths`).
    pub fn longueurs_du_verbe(&self, nom: &str) -> Vec<Value> {
        if !taches().contains_key(nom) {
            return Vec::new();
        }
        let suite = nom == "extend_video";
        let proposes: Vec<&Value> = self.workflows.iter().filter(|w| Self::propose(w)).collect();
        self.servants(nom, &proposes)
            .into_iter()
            .filter(|w| Self::chronometre(w))
            .filter_map(|workflow| {
                let spec_famille = champ(champ(self.famille(workflow), "parameters"), "frames");
                let politique = champ(champ(Some(workflow), "parameters"), "frames");
                let spec = effectif(politique, spec_famille);
                let fps = Self::images_par_seconde(workflow);
                let recouvrement = if suite { self.recouvrement(workflow) } else { 0.0 };
                let bornes: Vec<f64> = if suite {
                    self.nombres_d_images(workflow)
                        .into_iter()
                        .filter(|c| *c > recouvrement)
                        .collect()
                } else {
                    match spec.get("choices").and_then(Value::as_array) {
                        Some(choix) => choix
                            .iter()
                            .filter_map(Value::as_f64)
                            .filter(|x| x.is_finite())
                            .collect(),
                        None => [spec.get("min"), spec.get("max")]
                            .into_iter()
                            .filter_map(fini)
                            .collect(),
                    }
                };
                let standard = defini(politique, "default")
                    .or_else(|| defini(spec_famille, "default"))
                    .and_then(Value::as_f64)
                    .filter(|s| s.is_finite())?;
                if bornes.is_empty() {
                    return None;
                }
                let min = bornes.iter().copied().fold(f64::INFINITY, f64::min);
                let max = bornes.iter().copied().fold(f64::NEG_INFINITY, f64::max);
                let standard = if suite {
                    self.images_pour(workflow, standard / fps, true).ok()?.1
                } else {
                    standard / fps
                };
                Some(json!({
                    "name": champ(Some(workflow), "name"),
                    "min": crate::json::nombre((min - recouvrement) / fps),
                    "max": crate::json::nombre((max - recouvrement) / fps),
                    "standard": crate::json::nombre(standard),
                }))
            })
            .collect()
    }

    /// Ce que le Studio montre pour chaque verbe (`studio`).
    pub fn studio(&self, contexte: ContexteStudio<'_>) -> Value {
        let tous: Vec<&Value> = self.workflows.iter().collect();
        let prets: Vec<&Value> = tous.iter().copied().filter(|w| vrai(champ(Some(w), "ready"))).collect();
        let sans_materiel: Vec<&Value> = tous
            .iter()
            .copied()
            .filter(|w| !vrai(champ(Some(w), "ready")) && vaut(Some(w), "unavailableKind", "hardware"))
            .collect();
        let a_telecharger: Vec<&Value> = tous
            .iter()
            .copied()
            .filter(|w| {
                !vrai(champ(Some(w), "ready"))
                    && vrai(champ(Some(w), "builtin"))
                    && matches!(texte(Some(w), "unavailableKind"), Some("files" | "engine"))
            })
            .collect();
        let offres = contexte.offres;
        let offre_complete = |w: &Value| {
            texte(Some(w), "id")
                .and_then(|id| offres.and_then(|o| o.get(id)))
                .filter(|o| vrai(champ(Some(o), "complete")))
        };
        let telechargeables: Vec<&Value> = if offres.is_some() && !a_telecharger.is_empty() {
            a_telecharger
                .iter()
                .copied()
                .filter(|w| offre_complete(w).is_some())
                .collect()
        } else {
            Vec::new()
        };
        let en_attente: Vec<&Value> = telechargeables
            .iter()
            .copied()
            .filter(|w| vaut(Some(w), "unavailableKind", "engine"))
            .collect();
        let mut resultat = Map::new();
        for nom in [
            "create_image",
            "create_video",
            "extend_video",
            "replace_character",
            "create_audio",
            "refilm_video",
            "upscale",
            "interpolate",
            "create_object",
        ] {
            let Some(tache) = taches().get(nom) else { continue };
            let finition = nom == "upscale" || nom == "interpolate";
            let suit = nom != "extend_video"
                && nom != "create_object"
                && !finition
                && vrai(champ(champ(champ(Some(tache), "roles"), "source"), "required"));
            let refilm = nom == "refilm_video";
            let trie = |liste: Vec<&'a Value>, par_mene: bool| self.trier(liste, nom, par_mene);
            let mut servants: Vec<&Value> = Vec::new();
            servants.extend(trie(self.servants(nom, &prets), true));
            servants.extend(trie(self.servants(nom, &sans_materiel), true));
            if refilm {
                servants.extend(trie(self.servants(nom, &a_telecharger), false));
            }
            if CREE.contains(&nom) {
                servants.extend(trie(self.servants(nom, &telechargeables), true));
            }
            if finition {
                servants.extend(trie(self.servants(nom, &en_attente), false));
            }
            if let Some(premier) = contexte.premiers.and_then(|p| p.get(nom)) {
                let sien = servants
                    .iter()
                    .position(|w| vrai(champ(Some(w), "ready")) && champ(Some(w), "id") == Some(premier));
                if let Some(rang) = sien.filter(|r| *r > 0) {
                    let pris = servants.remove(rang);
                    servants.insert(0, pris);
                }
            }
            let liste_: Vec<Value> = servants
                .into_iter()
                .map(|workflow| self.entree_du_studio(workflow, nom, tache, suit, refilm, finition, &contexte))
                .collect();
            resultat.insert(nom.into(), Value::Array(liste_));
        }
        Value::Object(resultat)
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "les drapeaux du verbe, calculés une fois par verbe"
    )]
    fn entree_du_studio(
        &self,
        workflow: &Value,
        nom: &str,
        tache: &Value,
        suit: bool,
        refilm: bool,
        finition: bool,
        contexte: &ContexteStudio<'_>,
    ) -> Value {
        let manifeste = self.famille(workflow);
        let p = champ(Some(workflow), "parameters");
        let id = texte(Some(workflow), "id").unwrap_or_default();
        let pipeline = Self::pipeline(workflow);
        let camera_propre = camera_du_modele(manifeste, p, nom);
        let camera_phrase = if prend_la_camera(pipeline, nom) {
            json!(true)
        } else {
            let angle = genre_d_angle(pipeline, nom);
            if angle.is_empty() { Value::Null } else { json!(angle) }
        };
        let borne = |cle: &str| -> Value {
            let spec = champ(champ(manifeste, "parameters"), cle);
            if spec.is_none() || !vrai(champ(p, cle)) {
                return Value::Null;
            }
            let sienne = effectif(champ(p, cle), spec);
            json!({
                "min": sienne.get("min"),
                "max": sienne.get("max"),
                "multipleOf": champ(spec, "multipleOf"),
            })
        };
        let valeur = |cle: &str| {
            defini(champ(p, cle), "value")
                .or_else(|| defini(champ(p, cle), "default"))
                .cloned()
        };
        let profil = |etape: &str| champ(champ(champ(Some(workflow), "profiles"), etape), "parameters");
        let taille = |de: Option<&Value>| -> Value {
            let largeur = champ(de, "width").filter(|v| vrai(Some(v)));
            let hauteur = champ(de, "height").filter(|v| vrai(Some(v)));
            match (largeur, hauteur) {
                (Some(l), Some(h)) => json!({ "width": l, "height": h }),
                _ => Value::Null,
            }
        };
        let depart = if vaut(champ(p, "stage"), "policy", "fixed") {
            texte(champ(p, "stage"), "value").unwrap_or("draft").to_string()
        } else {
            "draft".to_string()
        };
        let longueurs = if refilm { None } else { self.longueurs(workflow, nom) };
        let mut entree = Map::new();
        entree.insert("id".into(), json!(id));
        entree.insert(
            "name".into(),
            champ(Some(workflow), "name").cloned().unwrap_or(Value::Null),
        );
        entree.insert(
            "description".into(),
            champ(Some(workflow), "description").cloned().unwrap_or(Value::Null),
        );
        entree.insert(
            "media".into(),
            champ(Some(workflow), "mediaType").cloned().unwrap_or(Value::Null),
        );
        entree.insert("verb".into(), json!(nom));
        if suit {
            entree.insert("follows".into(), json!(true));
        }
        if let Some(camera) = camera_propre {
            entree.insert("camera".into(), camera);
        } else if vaut(champ(p, "prompt"), "policy", "model") && vrai(Some(&camera_phrase)) {
            entree.insert("camera".into(), camera_phrase);
        }
        let pret = vrai(champ(Some(workflow), "ready"));
        if !pret {
            entree.insert(
                "unavailable".into(),
                champ(Some(workflow), "unavailableReason")
                    .cloned()
                    .unwrap_or(Value::Null),
            );
        }
        let offre = contexte
            .offres
            .and_then(|o| o.get(id))
            .filter(|o| vrai(champ(Some(o), "complete")));
        if (CREE.contains(&nom) || (finition && vaut(Some(workflow), "unavailableKind", "engine")))
            && let Some(offre) = offre
            && !pret
        {
            let mut manque = Map::new();
            manque.insert("workflowId".into(), json!(id));
            manque.insert(
                "files".into(),
                champ(Some(offre), "files").cloned().unwrap_or(Value::Null),
            );
            manque.insert(
                "bytes".into(),
                champ(Some(offre), "bytes").cloned().unwrap_or(Value::Null),
            );
            manque.insert(
                "left".into(),
                champ(Some(offre), "left").cloned().unwrap_or(Value::Null),
            );
            manque.insert(
                "needsToken".into(),
                json!(
                    vrai(champ(Some(offre), "needsToken"))
                        && champ(Some(offre), "needsToken") == Some(&Value::Bool(true))
                ),
            );
            manque.insert(
                "page".into(),
                json!(texte(Some(offre), "page").filter(|p| !p.is_empty()).unwrap_or("")),
            );
            if let Some(moteur) = champ(Some(offre), "engine").filter(|m| vrai(Some(m))) {
                manque.insert("engine".into(), moteur.clone());
            }
            entree.insert("missing".into(), Value::Object(manque));
        }
        entree.insert("family".into(), json!(pipeline));
        entree.insert(
            "does".into(),
            defini(champ(manifeste, "model"), "does").cloned().unwrap_or(json!("")),
        );
        entree.insert(
            "for".into(),
            defini(manifeste, "chooseFor").cloned().unwrap_or(json!("")),
        );
        entree.insert(
            "styled".into(),
            json!(champ(manifeste, "styles") == Some(&Value::Bool(true))),
        );
        entree.insert(
            "layout".into(),
            json!(
                champ(manifeste, "layout") == Some(&Value::Bool(true)) && vaut(champ(p, "prompt"), "policy", "model")
            ),
        );
        let direct = vaut(champ(p, "width"), "policy", "model") && vaut(champ(p, "height"), "policy", "model");
        entree.insert("direct".into(), json!(direct));
        entree.insert(
            "assistantSize".into(),
            json!(direct || vaut(Some(workflow), "mediaType", "video")),
        );
        entree.insert("stages".into(), json!(vaut(champ(p, "stage"), "policy", "model")));
        entree.insert("seeded".into(), json!(Self::tire_sa_graine(workflow)));
        if vaut(champ(p, "seed"), "policy", "fixed") {
            entree.insert(
                "seedFixed".into(),
                champ(champ(p, "seed"), "value").cloned().unwrap_or(Value::Null),
            );
        }
        if let Some(change) = contexte.changements.and_then(|c| c.get(id)).filter(|c| vrai(Some(c))) {
            entree.insert("changed".into(), change.clone());
        }
        let mut roles = Map::new();
        let mut entrees = Map::new();
        for (role, spec) in champ(Some(tache), "roles")
            .and_then(Value::as_object)
            .into_iter()
            .flatten()
        {
            let places = self.places(workflow, role, nom);
            let mut medias: Vec<String> = Vec::new();
            for place in &places {
                if let Some(m) = self.media_de_place(workflow, place)
                    && !medias.iter().any(|x| x == m)
                {
                    medias.push(m.to_string());
                }
            }
            let mut decrit = Map::new();
            decrit.insert("count".into(), json!(places.len()));
            decrit.insert("media".into(), json!(medias));
            decrit.insert("many".into(), json!(vrai(champ(Some(spec), "many"))));
            if vrai(champ(Some(spec), "required")) || places.iter().any(|p| vrai(champ(Some(p), "required"))) {
                decrit.insert("required".into(), json!(true));
            }
            roles.insert(role.clone(), Value::Object(decrit));
            for place in places {
                if let Some(r) = texte(Some(place), "role") {
                    entrees.insert(r.to_string(), json!(role));
                }
            }
        }
        entree.insert("roles".into(), Value::Object(roles));
        entree.insert("inputs".into(), Value::Object(entrees));
        if let Some(exclusif) = champ(manifeste, "exclusive").filter(|e| vrai(Some(e))) {
            entree.insert("exclusive".into(), exclusif.clone());
        }
        if !vaut(Some(workflow), "mediaType", "audio") && vrai(champ(p, "width")) && vrai(champ(p, "height")) && !suit {
            entree.insert(
                "limits".into(),
                json!({ "width": borne("width"), "height": borne("height") }),
            );
            let depuis_profil = taille(profil(&depart));
            let taille_ = if depuis_profil.is_null() {
                let valeurs = json!({ "width": valeur("width"), "height": valeur("height") });
                taille(Some(&valeurs))
            } else {
                depuis_profil
            };
            entree.insert("size".into(), taille_);
            let finale = if depart == "draft" && vaut(champ(p, "stage"), "policy", "fixed") {
                Value::Null
            } else {
                taille(profil("final"))
            };
            entree.insert("final".into(), finale);
        }
        if let Some((secondes, standard)) = longueurs {
            entree.insert(
                "lengths".into(),
                json!({
                    "seconds": secondes.into_iter().map(crate::json::nombre).collect::<Vec<_>>(),
                    "standard": standard.map_or(Value::Null, crate::json::nombre),
                }),
            );
        }
        if refilm && let Some(refilm_) = champ(manifeste, "refilm").filter(|r| vrai(Some(r))) {
            let mut copie = refilm_.as_object().cloned().unwrap_or_default();
            let faits = contexte
                .faits
                .and_then(|f| f.get(id))
                .cloned()
                .unwrap_or_else(|| json!([]));
            copie.insert("made".into(), faits);
            entree.insert("refilm".into(), Value::Object(copie));
        }
        if finition {
            let capacite = contexte.capacites.and_then(|c| c.get(pipeline));
            entree.insert("finish".into(), self.finition(workflow, capacite));
        }
        entree.insert(
            "loras".into(),
            Value::Array(self.loras_du_workflow(workflow, contexte.noms_des_loras)),
        );
        let reglages: Vec<Value> = if refilm || finition {
            Vec::new()
        } else {
            p.and_then(Value::as_object)
                .into_iter()
                .flatten()
                .filter(|(cle, _)| {
                    !(camera_propre_prend(manifeste, p, nom) && (*cle == "camera" || *cle == "camera_speed"))
                })
                .filter(|(cle, politique)| self.reglage_du_studio(workflow, cle, politique, nom))
                .map(|(cle, politique)| {
                    let spec_famille = champ(champ(manifeste, "parameters"), cle);
                    let spec = effectif(Some(politique), spec_famille);
                    let fixe = vaut(Some(politique), "policy", "fixed");
                    let fait = if fixe {
                        Some(json!({ "default": champ(Some(politique), "value").cloned().unwrap_or(Value::Null) }))
                    } else {
                        politique_faite(self.familles, workflow, cle)
                    };
                    let seulement = reglage_seulement_avec(workflow, cle, &Value::Object(spec.clone()));
                    let mut decrit = Map::new();
                    decrit.insert("key".into(), json!(cle));
                    decrit.insert("type".into(), spec.get("type").cloned().unwrap_or(Value::Null));
                    for (sienne, cle_spec) in [("min", "min"), ("max", "max")] {
                        if let Some(v) = spec.get(cle_spec) {
                            decrit.insert(sienne.into(), v.clone());
                        }
                    }
                    if let Some(choix) = spec.get("choices").filter(|c| vrai(Some(c))) {
                        decrit.insert("choices".into(), choix.clone());
                    }
                    for cle_spec in ["maxLength", "multipleOf"] {
                        if let Some(v) = spec.get(cle_spec).filter(|v| vrai(Some(v))) {
                            decrit.insert(cle_spec.into(), v.clone());
                        }
                    }
                    if let Some(defaut) = fait.as_ref().and_then(|f| f.get("default")) {
                        decrit.insert("default".into(), defaut.clone());
                    }
                    if fixe {
                        decrit.insert("fixed".into(), json!(true));
                    }
                    if let Some(seulement) = seulement {
                        decrit.insert("onlyWith".into(), seulement);
                    }
                    Value::Object(decrit)
                })
                .collect()
        };
        entree.insert("settings".into(), Value::Array(reglages));
        Value::Object(entree)
    }

    /// Si un réglage est une ligne du Studio pour ce verbe (`studioSetting`).
    fn reglage_du_studio(&self, workflow: &Value, cle: &str, politique: &Value, nom: &str) -> bool {
        if DU_STUDIO.contains(&cle) || !matches!(texte(Some(politique), "policy"), Some("model" | "fixed")) {
            return false;
        }
        let manifeste = self.famille(workflow);
        let Some(spec) = champ(champ(manifeste, "parameters"), cle) else {
            return false;
        };
        if vrai(champ(Some(spec), "unused")) {
            return false;
        }
        if let Some(seulement) = reglage_seulement_avec(workflow, cle, spec) {
            let pris: Vec<String> = champ(taches().get(nom), "roles")
                .and_then(Value::as_object)
                .into_iter()
                .flatten()
                .flat_map(|(role, _)| self.places(workflow, role, nom))
                .filter_map(|place| texte(Some(place), "role").map(str::to_string))
                .collect();
            let roles: Vec<String> = match champ(Some(&seulement), "roles") {
                Some(Value::Array(r)) => r.iter().map(|x| dit(Some(x))).collect(),
                Some(_) | None => vec![dit(champ(Some(&seulement), "role"))],
            };
            if !roles.iter().any(|r| pris.contains(r)) {
                return false;
            }
        }
        if vaut(Some(politique), "policy", "model") {
            return true;
        }
        if effectif(Some(politique), Some(spec))
            .get("choices")
            .and_then(Value::as_array)
            .is_some_and(|c| c.len() == 1)
        {
            return false;
        }
        let etapes = etapes_de(workflow, manifeste);
        !(!etapes.is_empty()
            && etapes.iter().all(|etape| {
                possede(
                    champ(champ(champ(Some(workflow), "profiles"), etape), "parameters"),
                    cle,
                )
            }))
    }

    /// Ce que la page Agrandir ou Interpoler offre d'un modèle (`finishOf`).
    fn finition(&self, workflow: &Value, capacite: Option<&Value>) -> Value {
        let manifeste = self.famille(workflow);
        let p = champ(Some(workflow), "parameters");
        let valeur = |cle: &str| defini(champ(p, cle), "value").or_else(|| defini(champ(p, cle), "default"));
        let plus_grand = valeur("max_side").and_then(Value::as_f64).unwrap_or(f64::NAN);
        let pipeline = Self::pipeline(workflow);
        let plafond = if pipeline == "seedvr2" {
            fini(champ(champ(champ(manifeste, "parameters"), "max_side"), "max")).unwrap_or(0.0)
        } else {
            0.0
        };
        let tenu = if plus_grand > 0.0 && plafond != 0.0 {
            plus_grand.min(plafond)
        } else if plus_grand > 0.0 {
            plus_grand
        } else {
            plafond
        };
        let mut cotes = Map::new();
        if tenu > 0.0 {
            cotes.insert("maxSide".into(), crate::json::nombre(tenu));
        }
        if pipeline.starts_with("realesrgan_") {
            cotes.insert("even".into(), json!(true));
        }
        if let Some(pixels) = fini(champ(capacite, "maxPixels")).filter(|x| *x >= 0.0) {
            cotes.insert("maxPixels".into(), crate::json::nombre(pixels));
        }
        for cle in ["scale", "multiplier"] {
            let politique = champ(p, cle);
            let spec_famille = champ(champ(manifeste, "parameters"), cle);
            if !vrai(politique) || !vrai(spec_famille) {
                continue;
            }
            let spec = effectif(politique, spec_famille);
            let choix: Vec<Value> = if vaut(politique, "policy", "model") {
                match spec.get("choices").and_then(Value::as_array) {
                    Some(c) => c.clone(),
                    None => {
                        let min = spec.get("min").and_then(Value::as_f64).unwrap_or(1.0);
                        let max = spec.get("max").and_then(Value::as_f64).unwrap_or(4.0);
                        [2.0, 4.0]
                            .into_iter()
                            .filter(|f| *f >= min && *f <= max)
                            .map(crate::json::nombre)
                            .collect()
                    }
                }
            } else {
                vec![valeur(cle).cloned().unwrap_or(Value::Null)]
            };
            let sienne = valeur(cle).cloned().unwrap_or(Value::Null);
            let standard = if choix.contains(&sienne) {
                sienne
            } else {
                choix.first().cloned().unwrap_or(Value::Null)
            };
            let mut fin = Map::new();
            fin.insert("key".into(), json!(cle));
            fin.insert(
                "choices".into(),
                Value::Array(choix.into_iter().filter(|c| fini(Some(c)).is_some()).collect()),
            );
            fin.insert("standard".into(), standard);
            fin.extend(cotes);
            return Value::Object(fin);
        }
        let facteur = facteur_dit(texte(Some(workflow), "name").unwrap_or_default())
            .or_else(|| facteur_dit(texte(champ(manifeste, "model"), "version").unwrap_or_default()));
        let mut fin = Map::new();
        fin.insert("factor".into(), facteur.map_or(Value::Null, |f| json!(f)));
        fin.extend(cotes);
        Value::Object(fin)
    }

    /// Les LoRA qu'un workflow apporte lui-même, comme le Studio les montre (`workflowLoras`).
    fn loras_du_workflow(&self, workflow: &Value, noms: Option<&HashMap<String, String>>) -> Vec<Value> {
        let manifeste = self.famille(workflow);
        let manifeste_objet = manifeste.and_then(Value::as_object).cloned().unwrap_or_default();
        let spec = champ(champ(manifeste, "loras"), "strength")
            .cloned()
            .unwrap_or_else(|| json!({ "type": "number" }));
        let lie = self.lora_lie(workflow);
        liste(Some(workflow), "loras")
            .iter()
            .enumerate()
            .filter(|(rang, _)| Some(*rang) != lie)
            .map(|(_, lora)| lora)
            .filter(|lora| {
                let active = champ(Some(lora), "enabled");
                vaut(active, "policy", "model")
                    || (vaut(active, "policy", "fixed") && vrai(champ(active, "value")))
            })
            .map(|lora| {
                let fait = lora_fait(lora.as_object().unwrap_or(&Map::new()), &manifeste_objet);
                let libre = vaut(champ(Some(lora), "strength"), "policy", "model");
                let assistant = vaut(champ(Some(lora), "enabled"), "policy", "model");
                let force = if libre {
                    let borne = effectif(champ(Some(lora), "strength"), Some(&spec));
                    let mut f = Map::new();
                    f.insert("min".into(), borne.get("min").cloned().unwrap_or(Value::Null));
                    f.insert("max".into(), borne.get("max").cloned().unwrap_or(Value::Null));
                    if let Some(defaut) = champ(fait.get("strength"), "default") {
                        f.insert("default".into(), defaut.clone());
                    }
                    Value::Object(f)
                } else {
                    json!({ "value": champ(champ(Some(lora), "strength"), "value") })
                };
                json!({
                    "id": champ(Some(lora), "id"),
                    "name": nom_de_lora(lora, noms),
                    "description": defini(Some(lora), "description").cloned().unwrap_or(json!("")),
                    "assistant": assistant,
                    "on": if assistant { champ(fait.get("enabled"), "default") == Some(&Value::Bool(true)) } else { true },
                    "strength": force,
                })
            })
            .collect()
    }
}

/// `×4` lu dans un nom : le facteur.
pub(super) fn facteur_dit(texte_: &str) -> Option<u64> {
    let (_, apres) = texte_.split_once('×')?;
    let chiffres: String = apres.trim_start().chars().take_while(char::is_ascii_digit).collect();
    chiffres.parse().ok()
}

/// Les versions auxquelles un workflow est fait (`stagesOf`).
fn etapes_de(workflow: &Value, manifeste: Option<&Value>) -> Vec<String> {
    let etape = champ(champ(Some(workflow), "parameters"), "stage");
    let profils = champ(Some(workflow), "profiles").and_then(Value::as_object);
    let (Some(_), Some(profils)) = (etape.filter(|e| vrai(Some(e))), profils) else {
        return Vec::new();
    };
    if vaut(etape, "policy", "fixed") {
        return vec![dit(champ(etape, "value"))];
    }
    defini(etape, "choices")
        .or_else(|| defini(champ(champ(manifeste, "parameters"), "stage"), "choices"))
        .and_then(Value::as_array)
        .map(|c| c.iter().map(|x| dit(Some(x))).collect())
        .unwrap_or_else(|| profils.keys().cloned().collect())
}

/// L'entrée avec laquelle seule un réglage est lu (`settingInput`) : celle de sa famille, ou une référence de sujet.
fn reglage_seulement_avec(workflow: &Value, cle: &str, spec: &Value) -> Option<Value> {
    if let Some(seulement) = champ(Some(spec), "onlyWith").filter(|s| vrai(Some(s))) {
        return Some(seulement.clone());
    }
    if cle.starts_with("msr_")
        && liste(Some(workflow), "references")
            .iter()
            .any(|place| vaut(Some(place), "role", "msr_image"))
    {
        return Some(json!({ "role": "msr_image" }));
    }
    None
}

/// La caméra qu'un modèle lit lui-même (`cameraSettings`) : ses mouvements et s'il a une vitesse.
fn camera_du_modele(manifeste: Option<&Value>, parametres: Option<&Value>, verbe: &str) -> Option<Value> {
    let spec = champ(champ(manifeste, "parameters"), "camera");
    let regle = |cle: &str| {
        vrai(champ(champ(manifeste, "parameters"), cle))
            && matches!(texte(champ(parametres, cle), "policy"), Some("fixed" | "model"))
    };
    let choix = champ(spec, "choices").and_then(Value::as_array)?;
    if verbe != "create_video" || !regle("camera") {
        return None;
    }
    let effectifs = effectif(champ(parametres, "camera"), spec);
    let mouvements: Vec<Value> = effectifs
        .get("choices")
        .and_then(Value::as_array)
        .unwrap_or(choix)
        .iter()
        .filter(|m| m.as_str() != Some("none"))
        .cloned()
        .collect();
    (!mouvements.is_empty()).then(|| json!({ "moves": mouvements, "speed": regle("camera_speed") }))
}

fn camera_propre_prend(manifeste: Option<&Value>, parametres: Option<&Value>, verbe: &str) -> bool {
    camera_du_modele(manifeste, parametres, verbe).is_some()
}

impl Catalogue<'_> {
    /// Les workflows d'un verbe dans l'ordre du Studio : celui qui mène le chat d'abord pour une vidéo, puis la famille
    /// préférée.
    fn trier<'w>(&self, mut liste: Vec<&'w Value>, nom: &str, par_mene: bool) -> Vec<&'w Value> {
        let mene = |w: &Value| i64::from(nom == "create_video" && contient(champ(self.famille(w), "chatFirst"), nom));
        if par_mene {
            liste.sort_by(|a, b| {
                mene(b)
                    .cmp(&mene(a))
                    .then_with(|| self.preference(b).total_cmp(&self.preference(a)))
            });
        } else {
            liste.sort_by(ordre_par_preference(self));
        }
        liste
    }

    /// Le LoRA dont dépendent les références de sujet d'un workflow (`referenceLora`), par son rang.
    pub(crate) fn lora_lie(&self, workflow: &Value) -> Option<usize> {
        let lu: moodix_models::workflows::Workflow = serde_json::from_value(workflow.clone()).ok()?;
        moodix_models::workflows::travail::lora_des_sujets(&lu, self.familles)
    }
}

impl Catalogue<'_> {
    /// `!assign(…).error` : toutes les sources trouvent une place, les obligatoires remplies.
    fn assignable(&self, workflow: &Value, fournies: &Fournies, nom: &str) -> bool {
        matches!(
            self.assigner(workflow, fournies, nom),
            super::route::Assignation::Faite { .. }
        )
    }
}
