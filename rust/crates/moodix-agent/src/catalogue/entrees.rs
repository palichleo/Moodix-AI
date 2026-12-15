//! Les entrées d'une création dans les places d'un workflow (lib/tool-catalog.mjs : `verbSlots`, `fitInputs`,
//! `apartInputs`, `openRoles`, `referenceOf`, `leftWhy`, `heldWarning`, `heldNote`) et la longueur d'un clip
//! (`framesFor`, `lengthsOf`, `overlapOf`). Ce que le modèle passe, ce que la carte d'une proposition montre et ce
//! que l'utilisateur y change suivent les mêmes places.

use std::collections::HashSet;

use moodix_core::{Code, Probleme};
use serde_json::{Map, Value};

use super::Catalogue;
use crate::textes::taches;
use crate::valeur::{champ, contient, defini, fini, liste, texte, vrai};

/// L'entrée d'une place donnée par une source telle que le routeur la lit (`referenceOf`) : une image jointe, une
/// référence (et l'image d'une vidéo), une prise.
pub fn reference_de(place: &Value, source: &Map<String, Value>) -> Map<String, Value> {
    let mut reference = Map::new();
    reference.insert("input".into(), place.get("id").cloned().unwrap_or(Value::Null));
    if let Some(image) = source.get("image") {
        reference.insert("image".into(), image.clone());
    }
    if let Some(ressource) = source.get("resource") {
        reference.insert("resource_id".into(), ressource.clone());
        if let Some(image) = source.get("frame") {
            reference.insert("frame".into(), image.clone());
        }
    }
    if let Some(sortie) = source.get("output") {
        reference.insert("output_id".into(), sortie.clone());
        if let Some(rang) = source.get("index") {
            reference.insert("output_index".into(), rang.clone());
        }
        if let Some(conversation) = source.get("conversation") {
            reference.insert("output_conversation".into(), conversation.clone());
        }
    }
    reference
}

/// Pourquoi une entrée donnée n'est pas envoyée (`fitInputs`, `left`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Laissee {
    /// Aucune place de son rôle.
    Aucune,
    /// Ses `n` places sont prises.
    Pleine(usize),
    /// Pas avec ce qui est placé (deux groupes exclusifs de la famille).
    APart,
}

impl Laissee {
    /// Ce que la carte en garde (`kind`).
    pub fn genre(self) -> &'static str {
        match self {
            Laissee::Aucune => "none",
            Laissee::Pleine(_) => "full",
            Laissee::APart => "apart",
        }
    }

    pub fn depuis(genre: &str, nombre: Option<usize>) -> Laissee {
        match genre {
            "full" => Laissee::Pleine(nombre.unwrap_or(0)),
            "apart" => Laissee::APart,
            _ => Laissee::Aucune,
        }
    }
}

/// Une entrée placée : son rôle du verbe, son rang parmi celles de ce rôle, sa place.
#[derive(Debug, Clone)]
pub struct Placee<'w> {
    pub role: String,
    pub rang: usize,
    pub place: &'w Value,
}

/// Une entrée qui n'est pas envoyée.
#[derive(Debug, Clone)]
pub struct NonPlacee {
    pub role: String,
    pub rang: usize,
    pub pourquoi: Laissee,
}

/// Où vont les entrées d'un workflow (`fitInputs`).
#[derive(Debug, Clone)]
pub struct Placement<'w> {
    pub placees: Vec<Placee<'w>>,
    pub laissees: Vec<NonPlacee>,
    /// Le nom d'une place obligatoire restée vide.
    pub manque: Option<String>,
}

/// Les entrées par rôle du verbe, chacune avec son média (`media`), dans leur ordre.
pub type Fournies = Vec<(String, Vec<Map<String, Value>>)>;

/// « a, b ou c » (`orList` de public/montage-model.mjs).
pub fn ou_liste(noms: &[String]) -> String {
    match noms {
        [] => String::new(),
        [seul] => seul.clone(),
        [avant @ .., dernier] => format!("{} ou {dernier}", avant.join(", ")),
    }
}

/// « a, b et c ».
pub fn et_liste(noms: &[String]) -> String {
    match noms {
        [] => String::new(),
        [seul] => seul.clone(),
        [avant @ .., dernier] => format!("{} et {dernier}", avant.join(", ")),
    }
}

/// Combien de sujets un modèle prend pour ce verbe, d'après ses rôles (`subjectsTaken`) ; sans rôles, tous.
pub fn sujets_pris(roles: Option<&Value>) -> f64 {
    let Some(roles) = roles else {
        return f64::INFINITY;
    };
    match champ(Some(roles), "reference") {
        Some(reference) if champ(Some(reference), "lora") != Some(&Value::Bool(false)) => {
            fini(champ(Some(reference), "count")).unwrap_or(0.0)
        }
        Some(_) | None => 0.0,
    }
}

const MOTS_DES_GROUPES: [(&str, &str); 4] = [
    ("reference", "des sujets"),
    ("start_image", "un début et une fin"),
    ("end_image", "un début et une fin"),
    ("source", "une vidéo"),
];
const MOTS_DES_IMAGES: [(&str, &str); 3] = [
    ("start_image", "d’image de début"),
    ("end_image", "d’image de fin"),
    ("source", "d’image à modifier"),
];

impl Catalogue<'_> {
    /// Les places d'un workflow qu'un verbe remplit (`verbSlots`) : celles de ses rôles, moins celles d'un rôle de
    /// la main de l'utilisateur seule et celles que la famille ne prend pas avec un rôle requis.
    pub fn places_du_verbe<'w>(&self, workflow: &'w Value, nom: &str) -> Vec<&'w Value> {
        let references = liste(Some(workflow), "references");
        let Some(tache) = taches().get(nom) else {
            return references.iter().collect();
        };
        let mut ouvertes: HashSet<&str> = HashSet::new();
        for (role, spec) in champ(Some(tache), "roles")
            .and_then(Value::as_object)
            .into_iter()
            .flatten()
        {
            if vrai(champ(Some(spec), "hand")) {
                continue;
            }
            for place in self.places(workflow, role, nom) {
                if let Some(id) = texte(Some(place), "id") {
                    ouvertes.insert(id);
                }
            }
        }
        references
            .iter()
            .filter(|place| texte(Some(place), "id").is_some_and(|id| ouvertes.contains(id)))
            .collect()
    }

    /// Le rôle de la famille (`as`) d'une place d'un workflow.
    pub fn role_de_place(&self, workflow: &Value, place: &Value) -> Option<String> {
        let role = texte(Some(place), "role")?;
        texte(champ(champ(self.famille(workflow), "roles"), role), "as").map(str::to_string)
    }

    /// Le média d'une place (`slotMedia`).
    pub fn media_de(&self, workflow: &Value, place: &Value) -> Option<String> {
        self.media_de_place(workflow, place).map(str::to_string)
    }

    /// Les entrées qu'une famille ne prend pas ensemble parmi les places remplies (`apartInputs`) : celles de
    /// chaque groupe exclusif, quand plusieurs groupes en tiennent une ; rien quand elles vont ensemble.
    pub fn entrees_a_part<'w>(&self, workflow: &'w Value, tenues: &[&str]) -> Vec<Vec<&'w Value>> {
        let manifeste = self.famille(workflow);
        let roles = champ(manifeste, "roles");
        let remplies: Vec<&Value> = liste(Some(workflow), "references")
            .iter()
            .filter(|place| texte(Some(place), "id").is_some_and(|id| tenues.contains(&id)))
            .collect();
        let groupes: Vec<Vec<&Value>> = liste(manifeste, "exclusive")
            .iter()
            .map(|groupe| {
                remplies
                    .iter()
                    .copied()
                    .filter(|place| {
                        let role = texte(Some(place), "role").unwrap_or_default();
                        texte(champ(roles, role), "as").is_some_and(|comme| contient(Some(groupe), comme))
                    })
                    .collect::<Vec<_>>()
            })
            .filter(|places| !places.is_empty())
            .collect();
        if groupes.len() > 1 { groupes } else { Vec::new() }
    }

    /// Les entrées que la carte d'une proposition montre, par le rôle de chaque place dans sa famille
    /// (`openRoles`) : les places remplies, et celles où une entrée de plus irait à côté.
    pub fn roles_ouverts(&self, workflow: &Value, nom: &str, tenues: &[&str]) -> Vec<String> {
        let ouvertes: HashSet<&str> = self
            .places_du_verbe(workflow, nom)
            .iter()
            .filter_map(|place| texte(Some(place), "id"))
            .collect();
        liste(Some(workflow), "references")
            .iter()
            .filter(|place| {
                let Some(id) = texte(Some(place), "id") else {
                    return false;
                };
                if tenues.contains(&id) {
                    return true;
                }
                let mut avec: Vec<&str> = tenues.to_vec();
                avec.push(id);
                ouvertes.contains(id) && self.entrees_a_part(workflow, &avec).is_empty()
            })
            .filter_map(|place| texte(Some(place), "role").map(str::to_string))
            .collect()
    }

    /// Où vont les entrées données dans un workflow, et ce qu'il ne prend pas (`fitInputs`) : chacune dans la
    /// première place libre de son rôle et de son média, dans leur ordre, sauf si sa famille ne la prend pas avec
    /// une entrée placée avant.
    pub fn placer<'w>(&self, workflow: &'w Value, fournies: &Fournies, nom: &str) -> Placement<'w> {
        let groupes = liste(self.famille(workflow), "exclusive");
        let mut utilisees: HashSet<&str> = HashSet::new();
        let mut prises: HashSet<&str> = HashSet::new();
        let mut placees = Vec::new();
        let mut laissees = Vec::new();
        for (role, sources) in fournies {
            for (rang, source) in sources.iter().enumerate() {
                let media = texte(Some(&Value::Object(source.clone())), "media").map(str::to_string);
                let places: Vec<&Value> = self
                    .places(workflow, role, nom)
                    .into_iter()
                    .filter(|place| self.media_de_place(workflow, place).map(str::to_string) == media)
                    .collect();
                let libre = places
                    .iter()
                    .find(|place| texte(Some(place), "id").is_some_and(|id| !utilisees.contains(id)));
                let sien = groupes.iter().position(|groupe| contient(Some(groupe), role));
                let a_part = sien.is_some_and(|sien| {
                    groupes.iter().enumerate().any(|(rang_groupe, groupe)| {
                        rang_groupe != sien && prises.iter().any(|pris| contient(Some(groupe), pris))
                    })
                });
                if places.is_empty() {
                    laissees.push(NonPlacee {
                        role: role.clone(),
                        rang,
                        pourquoi: Laissee::Aucune,
                    });
                } else if let Some(place) = libre {
                    if a_part {
                        laissees.push(NonPlacee {
                            role: role.clone(),
                            rang,
                            pourquoi: Laissee::APart,
                        });
                    } else {
                        if let Some(id) = texte(Some(place), "id") {
                            utilisees.insert(id);
                        }
                        prises.insert(role.as_str());
                        placees.push(Placee {
                            role: role.clone(),
                            rang,
                            place,
                        });
                    }
                } else {
                    laissees.push(NonPlacee {
                        role: role.clone(),
                        rang,
                        pourquoi: Laissee::Pleine(places.len()),
                    });
                }
            }
        }
        let manque = liste(Some(workflow), "references")
            .iter()
            .find(|place| {
                vrai(champ(Some(place), "required"))
                    && texte(Some(place), "id").is_none_or(|id| !utilisees.contains(id))
            })
            .map(nom_de_place);
        Placement {
            placees,
            laissees,
            manque,
        }
    }

    /// Pourquoi une entrée donnée n'est pas envoyée (`leftWhy`), dans les mots que la Bobine dit d'une pièce que son
    /// modèle ne prend pas. `etiquette` : le nom du modèle ; `autres` : ceux qui prennent des sujets.
    pub fn pourquoi_laissee(
        &self,
        workflow: &Value,
        nom: &str,
        role: &str,
        pourquoi: Laissee,
        etiquette: &str,
        autres: &str,
    ) -> String {
        let video = texte(taches().get(nom), "output") == Some("video") || nom == "extend_video";
        let groupes = liste(self.famille(workflow), "exclusive");
        let les_deux = || {
            let mut dits: Vec<String> = Vec::new();
            for groupe in groupes {
                let premier = groupe.as_array().and_then(|g| g.first()).and_then(Value::as_str);
                let mots = MOTS_DES_GROUPES
                    .iter()
                    .find(|(cle, _)| Some(*cle) == premier)
                    .map(|(_, mots)| (*mots).to_string())
                    .unwrap_or_else(|| {
                        groupe
                            .as_array()
                            .map(|g| {
                                g.iter()
                                    .map(|v| crate::valeur::dit(Some(v)))
                                    .collect::<Vec<_>>()
                                    .join(" et ")
                            })
                            .unwrap_or_default()
                    });
                if !dits.contains(&mots) {
                    dits.push(mots);
                }
            }
            dits.join(" ou ")
        };
        let (nombre, pluriel) = match pourquoi {
            Laissee::Pleine(n) => (n, if n > 1 { "s" } else { "" }),
            Laissee::Aucune | Laissee::APart => (0, ""),
        };
        if role == "reference" && video {
            return match pourquoi {
                Laissee::Pleine(_) => {
                    format!(
                        "{etiquette} prend {nombre} sujet{pluriel} au plus : celui-ci reste là, mais n’est pas envoyé."
                    )
                }
                Laissee::APart => format!(
                    "{etiquette} prend {}, pas les deux : celui-ci reste là, mais n’est pas envoyé.",
                    les_deux()
                ),
                Laissee::Aucune => {
                    let suite = nom == "extend_video" && !self.places(workflow, "reference", "create_video").is_empty();
                    let debut = if suite {
                        let mut dit = format!("{etiquette} ne prend pas de sujet dans une suite.");
                        if !autres.is_empty() {
                            dit.push_str(&format!(" Pour une suite avec des sujets : {autres}."));
                        }
                        dit
                    } else if autres.is_empty() {
                        format!("{etiquette} ne prend pas de sujet.")
                    } else {
                        format!("{etiquette} ne prend pas de sujet : choisissez {autres}.")
                    };
                    format!("{debut} Il reste là, mais n’est pas envoyé.")
                }
            };
        }
        if role == "reference" {
            return match pourquoi {
                Laissee::Pleine(_) => format!(
                    "{etiquette} prend {nombre} autre{pluriel} image{pluriel} au plus : celle-ci reste là, mais n’est pas envoyée."
                ),
                Laissee::Aucune | Laissee::APart => {
                    format!("{etiquette} ne prend pas d’autre image : elle reste là, mais n’est pas envoyée.")
                }
            };
        }
        if pourquoi == Laissee::APart {
            return format!(
                "{etiquette} prend {}, pas les deux : elle reste là, mais n’est pas envoyée.",
                les_deux()
            );
        }
        let image = MOTS_DES_IMAGES
            .iter()
            .find(|(cle, _)| *cle == role)
            .map_or("cette image", |(_, mots)| mots);
        format!("{etiquette} ne prend pas {image} : elle reste là, mais n’est pas envoyée.")
    }

    /// La ligne de la carte d'une proposition dont le modèle n'envoie pas toutes les entrées (`heldWarning`).
    /// `envoyees` : les rôles de la famille de ce qu'elle envoie ; `tenues` : le rôle du verbe (`as`) et le genre
    /// (`kind`) de chaque entrée grisée ; `autres` : les modèles qui prennent tout.
    pub fn avertissement_des_tenues(
        &self,
        workflow: &Value,
        envoyees: &[String],
        tenues: &[(String, String)],
        autres: &[String],
    ) -> String {
        if tenues.is_empty() {
            return String::new();
        }
        let manifeste = self.famille(workflow);
        let roles = champ(manifeste, "roles");
        let envoyes: Vec<String> = envoyees
            .iter()
            .map(|role| texte(champ(roles, role), "as").unwrap_or_default().to_string())
            .collect();
        let tous: Vec<&str> = envoyes
            .iter()
            .map(String::as_str)
            .chain(tenues.iter().map(|(comme, _)| comme.as_str()))
            .collect();
        let images_de_bout = liste(manifeste, "exclusive")
            .iter()
            .any(|groupe| contient(Some(groupe), "start_image") || contient(Some(groupe), "end_image"));
        let nom_du_workflow = texte(Some(workflow), "name").unwrap_or_default();
        if images_de_bout && tenues.iter().any(|(_, genre)| genre == "apart") {
            let debut = tous.contains(&"start_image");
            let fin = tous.contains(&"end_image");
            let elles = if debut && fin {
                "les images de début et de fin"
            } else if debut {
                "l’image de début"
            } else {
                "l’image de fin"
            };
            let sujets = if tous.iter().filter(|role| **role == "reference").count() > 1 {
                "les sujets"
            } else {
                "le sujet"
            };
            return format!(
                "{nom_du_workflow} prend des sujets ou un début et une fin, pas les deux : retirez {elles} ou {sujets}."
            );
        }
        let mut sujet = envoyes.iter().filter(|role| *role == "reference").count();
        let nommees: Vec<(String, bool)> = tenues
            .iter()
            .map(|(comme, _)| match comme.as_str() {
                "start_image" => ("l’image de début".to_string(), true),
                "end_image" => ("l’image de fin".to_string(), true),
                "source" => ("l’image à modifier".to_string(), true),
                _ => {
                    sujet += 1;
                    (format!("le sujet {sujet}"), false)
                }
            })
            .collect();
        let une = nommees.len() == 1;
        let images = nommees.iter().all(|(_, image)| *image);
        let quoi = et_liste(&nommees.into_iter().map(|(texte, _)| texte).collect::<Vec<_>>());
        let mut lettres = quoi.chars();
        let majuscule: String = lettres
            .next()
            .map(|c| c.to_uppercase().chain(lettres).collect())
            .unwrap_or_default();
        let e = if images { "e" } else { "" };
        let envoye = if une {
            format!(" n’est pas envoyé{e}")
        } else {
            format!(" ne sont pas envoyé{e}s")
        };
        let pronom = if une { if images { "la" } else { "le" } } else { "les" };
        let choisir = if autres.is_empty() {
            String::new()
        } else {
            format!(", ou choisissez {}", ou_liste(autres))
        };
        format!("{majuscule}{envoye} à {nom_du_workflow} : retirez-{pronom}{choisir}.")
    }

    /// Les images qu'une famille rend de ce qu'une suite reprend de sa vidéo (`overlapOf`).
    pub fn recouvrement(&self, workflow: &Value) -> f64 {
        let parametres = champ(Some(workflow), "parameters");
        defini(champ(parametres, "overlap_frames"), "value")
            .or_else(|| defini(champ(parametres, "overlap_frames"), "default"))
            .or_else(|| {
                champ(
                    champ(
                        champ(champ(self.famille(workflow), "parameters"), "overlap_frames"),
                        "choices",
                    ),
                    "0",
                )
                .or_else(|| {
                    liste(
                        champ(champ(self.famille(workflow), "parameters"), "overlap_frames"),
                        "choices",
                    )
                    .first()
                })
                .filter(|v| !v.is_null())
            })
            .and_then(Value::as_f64)
            .unwrap_or(0.0)
    }

    /// Le nombre d'images le plus proche de `secondes` parmi ceux du workflow, et la longueur qu'il donne
    /// (`framesFor`) ; pour une suite, des secondes nouvelles, ce qu'elle reprend de sa vidéo à part.
    pub fn images_pour(&self, workflow: &Value, secondes: f64, suite: bool) -> Result<(f64, f64), Probleme> {
        let fps = Self::images_par_seconde(workflow);
        let recouvrement = if suite { self.recouvrement(workflow) } else { 0.0 };
        let longueur = |images: f64| (images - recouvrement) / fps;
        let plus_longs: Vec<f64> = self
            .nombres_d_images(workflow)
            .into_iter()
            .filter(|images| *images > recouvrement)
            .collect();
        let Some(premier) = plus_longs.first().copied() else {
            return Err(Probleme::new(Code::WorkflowNeProlongePas).avec("images", crate::json::nombre_js(recouvrement)));
        };
        let images = plus_longs.iter().skip(1).fold(premier, |meilleur, valeur| {
            let ecart = (longueur(*valeur) - secondes).abs();
            let ecart_meilleur = (longueur(meilleur) - secondes).abs();
            if ecart < ecart_meilleur - 1e-9 || ((ecart - ecart_meilleur).abs() <= 1e-9 && *valeur > meilleur) {
                *valeur
            } else {
                meilleur
            }
        });
        Ok((images, longueur(images)))
    }

    /// Les longueurs, en secondes, d'un workflow vidéo dont le modèle choisit les images, pour ce verbe
    /// (`lengthsOf`) : `(secondes, standard)` ; pour une suite, ce qu'elle ajoute. Rien pour un autre.
    pub fn longueurs(&self, workflow: &Value, nom: &str) -> Option<(Vec<f64>, Option<f64>)> {
        if !Self::chronometre(workflow) {
            return None;
        }
        let politique = champ(champ(Some(workflow), "parameters"), "frames");
        let spec_famille = champ(champ(self.famille(workflow), "parameters"), "frames");
        let spec = crate::politiques::effectif(politique, spec_famille);
        let fps = Self::images_par_seconde(workflow);
        let suite = nom == "extend_video";
        let recouvrement = if suite { self.recouvrement(workflow) } else { 0.0 };
        let images: Vec<f64> = match spec.get("choices").filter(|c| vrai(Some(c))) {
            Some(choix) => choix
                .as_array()
                .map(|liste| liste.iter().filter_map(Value::as_f64).collect())
                .unwrap_or_default(),
            None => (1..=30)
                .filter_map(|seconde| self.images_pour(workflow, f64::from(seconde), suite).ok())
                .map(|(images, _)| images)
                .collect(),
        };
        let mut secondes: Vec<f64> = Vec::new();
        for compte in images.into_iter().filter(|compte| *compte > recouvrement) {
            let longueur = (compte - recouvrement) / fps;
            if longueur >= 0.5 && !secondes.contains(&longueur) {
                secondes.push(longueur);
            }
        }
        secondes.sort_by(f64::total_cmp);
        let standard = defini(politique, "default")
            .or_else(|| defini(spec_famille, "default"))
            .and_then(Value::as_f64)
            .filter(|s| s.is_finite())
            .map(|s| (s - recouvrement) / fps);
        Some((secondes, standard))
    }
}

/// Le nom d'une place : son nom, sinon son identifiant.
pub fn nom_de_place(place: &Value) -> String {
    texte(Some(place), "name")
        .filter(|nom| !nom.is_empty())
        .or_else(|| texte(Some(place), "id"))
        .unwrap_or_default()
        .to_string()
}

/// Ce qu'une proposition dit des entrées que son modèle n'envoie pas, là où aucune carte ne les grise (`heldNote`) :
/// « #ref3 et Prise 7 ne sont pas envoyées à Krea 2. » ; '' quand elle envoie tout.
pub fn note_des_tenues(nom_du_workflow: &str, etiquettes: &[String]) -> String {
    if etiquettes.is_empty() {
        return String::new();
    }
    let noms: Vec<String> = etiquettes
        .iter()
        .enumerate()
        .map(|(rang, etiquette)| {
            if etiquette.is_empty() {
                format!("Image {}", rang + 1)
            } else {
                etiquette.clone()
            }
        })
        .collect();
    let envoyee = if noms.len() > 1 {
        "ne sont pas envoyées"
    } else {
        "n’est pas envoyée"
    };
    format!("{} {envoyee} à {nom_du_workflow}.", et_liste(&noms))
}
