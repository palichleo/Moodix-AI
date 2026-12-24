//! Runware, pour créer avec la clé de l'utilisateur. Une seule adresse, `POST /v1`, des tâches en tableau :
//! `imageInference`, `videoInference` (envoyée en `async`, suivie par `getResponse`), `audioInference`. Catalogue public
//! lu sans clé : `/docs/models/index.json` (les modèles, leurs capacités) et, modèle par modèle,
//! `/docs/models/<id>/schema.json` (ses entrées, ses durées, son prix dans `info["x-pricing"]`). Documentation lue le
//! 05/12/2026 (Pricing, Task Polling, Authentication, schémas).
//!
//! JAMAIS ESSAYÉ AVEC UNE VRAIE CLÉ : seulement contre de faux serveurs qui imitent les réponses documentées.

use std::path::Path;
use std::time::Duration;

use moodix_core::{Annulation, Code, Probleme};
use moodix_net::service::{Appel, ErreurService, Lecture, Reponse, adresse_de_fichier, appeler};
use moodix_store::js::{arrondi, nombre, vrai};
use serde_json::{Map, Value, json};

use super::modele::{
    Compte, Demande, Durees, Estimation, Fichiers, FormeRunware, Media, ModeleDistant, Prix, Resolutions, Role, Usage,
    Verbe, fichiers_de,
};
use super::nombres::{nombre_lu, texte_js};
use super::openrouter::rapport;
use super::service::{
    Echec, Envoye, Fait, FichierRendu, Panne, Rendu, Suivi, adresse_data, base64_lu, chaine, reponse_payee, tranche,
};

pub const BASE: &str = "https://api.runware.ai/v1";
pub const CATALOGUE: &str = "https://runware.ai/docs/models";
const LIMITE_EN_COURS: &str =
    "Une vidéo lancée continue chez Runware et sera payée, même si Moodix cesse de la suivre.";
const LIMITE_VIDEO_DONNEE: &str = "Une vidéo ou un son de cet ordinateur ne peut pas lui être donné ici.";

pub const DOCS: [&str; 3] = [
    "https://runware.ai/docs/models-api/pricing.md",
    "https://runware.ai/docs/models-api/task-polling.md",
    "https://runware.ai/docs/models/index.json",
];
pub const REGION: &str = "États-Unis, Allemagne, Roumanie (sans choix)";
pub const LIT: &str = "Le coût de chaque création (includeCost) ; le solde du compte n’est pas lu par Moodix.";

fn texte(valeur: Option<&Value>) -> String {
    valeur.and_then(Value::as_str).unwrap_or_default().to_owned()
}

/// Les paires largeur × hauteur qu'un schéma autorise (`{ width: { const }, height: { const } }`).
fn paires(schema: Option<&Value>) -> Vec<(i64, i64)> {
    fn visiter(element: &Value, profondeur: usize, paires: &mut Vec<(i64, i64)>) {
        if profondeur > 12 {
            return;
        }
        let entier = |chemin: &str| element.pointer(chemin).and_then(Value::as_i64);
        if let (Some(largeur), Some(hauteur)) = (entier("/properties/width/const"), entier("/properties/height/const"))
        {
            paires.push((largeur, hauteur));
        }
        match element {
            Value::Object(objet) => objet
                .values()
                .for_each(|enfant| visiter(enfant, profondeur + 1, paires)),
            Value::Array(liste) => liste.iter().for_each(|enfant| visiter(enfant, profondeur + 1, paires)),
            Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => {}
        }
    }
    let mut trouvees = Vec::new();
    if let Some(schema) = schema.filter(|schema| schema.is_object()) {
        visiter(schema, 0, &mut trouvees);
    }
    trouvees
}

/// Les durées qu'un schéma autorise, en secondes.
fn durees(spec: Option<&Value>) -> Option<Durees> {
    let spec = spec?;
    if let Some(liste) = spec.get("enum").and_then(Value::as_array) {
        let mut liste: Vec<f64> = liste.iter().filter_map(Value::as_f64).collect();
        liste.sort_by(f64::total_cmp);
        return Some(Durees {
            min: *liste.first()?,
            max: *liste.last()?,
            liste: Some(liste),
        });
    }
    let variantes = [Some(spec)]
        .into_iter()
        .flatten()
        .chain(spec.get("oneOf").and_then(Value::as_array).into_iter().flatten())
        .chain(spec.get("anyOf").and_then(Value::as_array).into_iter().flatten());
    for variante in variantes {
        let borne = |cle: &str| variante.get(cle).and_then(Value::as_f64);
        if let (Some(min), Some(max)) = (borne("minimum"), borne("maximum")) {
            return Some(Durees { min, max, liste: None });
        }
    }
    None
}

fn usage_simple(roles: Vec<(Role, u32)>, besoins: Vec<Role>) -> Usage {
    Usage {
        roles,
        medias: Vec::new(),
        apart: Vec::new(),
        besoins,
        video_de_l_ordinateur: false,
        son_de_l_ordinateur: false,
        durees: None,
        formats: None,
        resolutions: Resolutions::Absentes,
    }
}

/// Un modèle de l'index (sans son schéma) : ce que disent ses capacités ; son prix reste à lire.
pub fn de_l_index(element: &Value) -> Option<ModeleDistant> {
    let capacites: Vec<&str> = element
        .get("capabilities")
        .and_then(Value::as_array)
        .map(|liste| liste.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    let a = |nom: &str| capacites.contains(&nom);
    let mut usages = Vec::new();
    if a("text-to-video") || a("image-to-video") {
        let roles = if a("image-to-video") {
            vec![(Role::StartImage, 1)]
        } else {
            Vec::new()
        };
        let besoins = if a("text-to-video") {
            Vec::new()
        } else {
            vec![Role::StartImage]
        };
        usages.push((Verbe::CreerVideo, usage_simple(roles, besoins)));
    }
    if a("text-to-image") || a("image-to-image") {
        let roles = if a("image-to-image") || a("edit") {
            vec![(Role::Source, 1)]
        } else {
            Vec::new()
        };
        let besoins = if a("text-to-image") {
            Vec::new()
        } else {
            vec![Role::Source]
        };
        usages.push((Verbe::CreerImage, usage_simple(roles, besoins)));
    }
    if a("text-to-audio") {
        usages.push((Verbe::CreerSon, usage_simple(Vec::new(), Vec::new())));
    }
    if usages.is_empty() || element.get("status").and_then(Value::as_str) != Some("live") {
        return None;
    }
    let media = if usages.iter().any(|(verbe, _)| *verbe == Verbe::CreerVideo) {
        Media::Video
    } else if usages.iter().any(|(verbe, _)| *verbe == Verbe::CreerImage) {
        Media::Image
    } else {
        Media::Audio
    };
    Some(ModeleDistant {
        compte: Compte::Runware,
        modele: texte(element.get("air")),
        doc: Some(texte(element.get("id"))),
        nom: texte(element.get("name")),
        fabricant: String::new(),
        media,
        description: String::new(),
        son: if a("audio") { Some(true) } else { None },
        vraies_personnes: None,
        limites: Vec::new(),
        usages,
        prix: None,
        forme: None,
        // Son prix est dans son schéma, lu quand il est ajouté : il n'est pas inconnu, seulement pas encore lu.
        non_lu: true,
    })
}

/// Un modèle d'après son schéma : ses modes (les entrées qui vont ensemble), ses durées, son prix.
pub fn du_schema(element: &Value, schema: &Value) -> Option<ModeleDistant> {
    let info = schema.get("info").cloned().unwrap_or(Value::Null);
    let tache = schema.pointer("/components/schemas/RequestBody/items");
    let proprietes = tache.and_then(|tache| tache.get("properties"));
    let propriete = |nom: &str| proprietes.and_then(|proprietes| proprietes.get(nom));
    let entrees = propriete("inputs").and_then(|entrees| entrees.get("properties"));
    let genre_de_tache = propriete("taskType")
        .and_then(|genre| genre.get("const"))
        .and_then(Value::as_str);
    let media = match genre_de_tache? {
        "videoInference" => Media::Video,
        "imageInference" => Media::Image,
        "audioInference" => Media::Audio,
        _ => return None,
    };
    let modes: Vec<Value> = info
        .get("x-modes")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let entrees_du_mode = |mode: &Value| -> Vec<String> {
        mode.get("inputs")
            .and_then(Value::as_array)
            .map(|liste| liste.iter().filter_map(Value::as_str).map(str::to_owned).collect())
            .unwrap_or_default()
    };
    let cadres: Vec<String> = modes
        .iter()
        .flat_map(|mode| {
            mode.get("frames")
                .and_then(Value::as_array)
                .map(|liste| {
                    liste
                        .iter()
                        .filter_map(Value::as_str)
                        .map(str::to_owned)
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default()
        })
        .collect();
    let avec_cadres = modes
        .iter()
        .any(|mode| entrees_du_mode(mode).iter().any(|entree| entree == "frameImages"));
    let avec_references = modes
        .iter()
        .any(|mode| entrees_du_mode(mode).iter().any(|entree| entree == "referenceImages"));
    let references = if avec_references {
        entrees
            .and_then(|entrees| entrees.pointer("/referenceImages/maxItems"))
            .and_then(Value::as_u64)
            .unwrap_or(1)
    } else {
        0
    };
    let references = u32::try_from(references).unwrap_or(u32::MAX);
    let capacites: Vec<String> = info
        .get("x-capabilities")
        .or_else(|| element.get("capabilities"))
        .and_then(Value::as_array)
        .map(|liste| liste.iter().filter_map(Value::as_str).map(str::to_owned).collect())
        .unwrap_or_default();
    let (verbe, roles) = match media {
        Media::Video => {
            let premier = cadres.iter().any(|cadre| cadre == "first") || cadres.is_empty();
            let mut roles = Vec::new();
            if avec_cadres && premier {
                roles.push((Role::StartImage, 1));
            }
            if avec_cadres && cadres.iter().any(|cadre| cadre == "last") {
                roles.push((Role::EndImage, 1));
            }
            if references > 0 {
                roles.push((Role::Reference, references));
            }
            (Verbe::CreerVideo, roles)
        }
        Media::Image => {
            let mut roles = Vec::new();
            if references > 0 {
                roles.push((Role::Source, 1));
            }
            if references > 1 {
                roles.push((Role::Reference, references - 1));
            }
            (Verbe::CreerImage, roles)
        }
        Media::Audio => (Verbe::CreerSon, Vec::new()),
    };
    // Images de début et références ensemble : seulement si un mode les réunit.
    let ensemble = modes.iter().any(|mode| {
        let entrees = entrees_du_mode(mode);
        entrees.iter().any(|entree| entree == "frameImages") && entrees.iter().any(|entree| entree == "referenceImages")
    });
    let apart: Vec<Vec<Role>> = if avec_cadres && references > 0 && !ensemble {
        vec![vec![Role::StartImage, Role::EndImage], vec![Role::Reference]]
    } else {
        Vec::new()
    };
    let apart = apart
        .into_iter()
        .filter(|groupe| {
            groupe
                .iter()
                .any(|role| roles.iter().any(|(sien, nombre)| sien == role && *nombre > 0))
        })
        .collect();
    let textuel = modes.iter().any(|mode| entrees_du_mode(mode).is_empty()) || modes.is_empty();
    let tarifs = info
        .pointer("/x-pricing/rates")
        .and_then(Value::as_array)
        .filter(|tarifs| !tarifs.is_empty())
        .cloned();
    let resolutions: Option<Vec<String>> = propriete("resolution")
        .and_then(|resolution| resolution.get("enum"))
        .and_then(Value::as_array)
        .map(|liste| liste.iter().filter_map(Value::as_str).map(str::to_owned).collect());
    let nom = element
        .get("name")
        .and_then(Value::as_str)
        .map(str::to_owned)
        .or_else(|| {
            info.get("title")
                .and_then(Value::as_str)
                .map(|titre| titre.strip_prefix("Runware API - ").unwrap_or(titre).to_owned())
        })
        .unwrap_or_default();
    let (roles, medias) = Usage::images(roles);
    let mut limites = Vec::new();
    if media == Media::Video {
        limites.push(LIMITE_EN_COURS.to_owned());
    }
    limites.push(LIMITE_VIDEO_DONNEE.to_owned());
    Some(ModeleDistant {
        compte: Compte::Runware,
        modele: info
            .get("x-air-id")
            .and_then(Value::as_str)
            .map(str::to_owned)
            .unwrap_or_else(|| texte(element.get("air"))),
        doc: Some(texte(element.get("id"))),
        nom,
        fabricant: texte(info.pointer("/x-creator/name")),
        media,
        description: info
            .get("summary")
            .and_then(Value::as_str)
            .or_else(|| info.get("description").and_then(Value::as_str))
            .unwrap_or_default()
            .to_owned(),
        son: match media {
            Media::Audio => Some(true),
            Media::Video | Media::Image if capacites.iter().any(|capacite| capacite == "audio") => Some(true),
            Media::Video => Some(false),
            Media::Image => None,
        },
        vraies_personnes: None,
        limites,
        usages: vec![(
            verbe,
            Usage {
                roles,
                medias,
                apart,
                besoins: if textuel {
                    Vec::new()
                } else if media == Media::Image {
                    vec![Role::Source]
                } else {
                    vec![Role::StartImage]
                },
                video_de_l_ordinateur: false,
                son_de_l_ordinateur: false,
                // Un son aussi : la durée envoyée est celle de son prix.
                durees: if media == Media::Image {
                    None
                } else {
                    durees(propriete("duration"))
                },
                formats: None,
                resolutions: match &resolutions {
                    Some(liste) => Resolutions::Liste(liste.clone()),
                    None => Resolutions::Aucune,
                },
            },
        )],
        prix: tarifs.map(|lignes| Prix::Tarifs { lignes }),
        forme: Some(FormeRunware {
            tache: genre_de_tache.unwrap_or_default().to_owned(),
            paires: paires(schema.pointer("/components/schemas/RequestBody")),
            resolutions: resolutions.unwrap_or_default(),
            reglage_son: propriete("settings")
                .and_then(|reglages| reglages.pointer("/properties/audio"))
                .is_some_and(|son| !son.is_null()),
        }),
        non_lu: false,
    })
}

/// La résolution qui part, la même pour le prix et pour l'envoi : celle de la demande quand le modèle la fait, sinon
/// 720p, sinon la première qu'il dit.
pub fn resolution(modele: &ModeleDistant, demande: &Demande) -> Option<String> {
    let liste = modele
        .forme
        .as_ref()
        .map(|forme| forme.resolutions.as_slice())
        .unwrap_or_default();
    let premiere = liste.first()?;
    let contient = |nom: &str| liste.iter().any(|element| element == nom);
    Some(match demande.resolution.as_deref() {
        Some(voulue) if contient(voulue) => voulue.to_owned(),
        Some(_) | None if contient("720p") => "720p".to_owned(),
        Some(_) | None => premiere.clone(),
    })
}

/// Le prix d'une création d'après les tarifs publiés : le plus prudent de ceux qui peuvent s'appliquer.
pub fn estimer(modele: &ModeleDistant, demande: &Demande) -> Option<Estimation> {
    let lignes = match modele.prix.as_ref()? {
        Prix::Tarifs { lignes } if !lignes.is_empty() => lignes,
        Prix::Tarifs { .. } | Prix::Video { .. } | Prix::Image { .. } | Prix::Seconde { .. } => return None,
    };
    let compte = |role| demande.compte(role) as f64;
    let resolution = resolution(modele, demande).unwrap_or_default().to_lowercase();
    let avec_son = demande.son;
    let libelle = |ligne: &Value| chaine(ligne.get("label")).to_lowercase();
    let convient = |ligne: &&Value| {
        let dit = libelle(ligne);
        if dit.is_empty() {
            return true;
        }
        if dit.contains("video to video") {
            return false;
        }
        if dit.contains("without audio") && avec_son && modele.son == Some(true) {
            return false;
        }
        if dit.contains("with audio") && !dit.contains("without") && !avec_son {
            return false;
        }
        let nomme = mentionne_une_resolution(&dit);
        !nomme || resolution.is_empty() || dit.contains(&resolution) || dit.contains("up to")
    };
    let plus_haut = |liste: Vec<&Value>| -> Option<f64> {
        (!liste.is_empty()).then(|| {
            liste
                .iter()
                .map(|ligne| nombre_lu(ligne.get("amount")).unwrap_or(0.0))
                .fold(f64::NEG_INFINITY, f64::max)
        })
    };
    let par_unite = |unite: &str| -> Vec<&Value> {
        lignes
            .iter()
            .filter(|ligne| ligne.get("unit").and_then(Value::as_str) == Some(unite))
            .collect()
    };
    let (mut usd, detail) = match modele.media {
        Media::Video | Media::Audio => {
            // À la seconde, le prix n'est connu que pour la durée envoyée : sans durée dans la demande, le service
            // choisit la sienne, et le prix d'avant n'en est pas un.
            let par_seconde = par_unite("durationSecond");
            let choisi = plus_haut(par_seconde.iter().copied().filter(convient).collect())
                .or_else(|| plus_haut(par_seconde.clone()))?;
            let secondes = demande.secondes.unwrap_or(f64::NAN);
            if secondes.is_nan() || secondes <= 0.0 {
                return None;
            }
            (
                choisi * secondes,
                format!("{} $ par seconde, {} s", texte_js(choisi), texte_js(secondes)),
            )
        }
        Media::Image => {
            let sorties = par_unite("output");
            let choisi =
                plus_haut(sorties.iter().copied().filter(convient).collect()).or_else(|| plus_haut(sorties.clone()))?;
            (choisi, format!("{} $ l’image", texte_js(choisi)))
        }
    };
    if let Some(par_image) = plus_haut(par_unite("inputImage")).filter(|prix| *prix != 0.0 && !prix.is_nan()) {
        usd += par_image
            * (compte(Role::Source) + compte(Role::Reference) + compte(Role::StartImage) + compte(Role::EndImage));
    }
    Some(Estimation {
        usd,
        max: false,
        detail,
        resolution: None,
    })
}

/// `/\d+p|\dk/` : le libellé nomme une résolution.
fn mentionne_une_resolution(dit: &str) -> bool {
    let octets = dit.as_bytes();
    octets.iter().enumerate().any(|(rang, octet)| {
        octet.is_ascii_digit()
            && match octets.get(rang + 1) {
                Some(b'k') => true,
                Some(_) | None => {
                    let fin = octets[rang..]
                        .iter()
                        .position(|octet| !octet.is_ascii_digit())
                        .map(|fin| rang + fin);
                    fin.and_then(|fin| octets.get(fin)) == Some(&b'p')
                }
            }
    })
}

/// La hauteur d'une résolution (« 720p ») ; 720 sinon.
fn hauteur(resolution: Option<&str>) -> f64 {
    resolution
        .and_then(|resolution| resolution.strip_suffix(['p', 'P']))
        .filter(|chiffres| !chiffres.is_empty() && chiffres.bytes().all(|octet| octet.is_ascii_digit()))
        .and_then(|chiffres| chiffres.parse().ok())
        .unwrap_or(720.0)
}

/// La tâche envoyée pour une création.
pub fn corps(modele: &ModeleDistant, demande: &Demande, fichiers: &Fichiers, tache_id: &str) -> Value {
    let forme = modele.forme.as_ref();
    let genre = forme.map(|forme| forme.tache.clone()).unwrap_or_else(|| {
        match modele.media {
            Media::Video => "videoInference",
            Media::Image => "imageInference",
            Media::Audio => "audioInference",
        }
        .to_owned()
    });
    let mut tache = Map::new();
    tache.insert("taskType".into(), json!(genre));
    tache.insert("taskUUID".into(), json!(tache_id));
    tache.insert("model".into(), json!(modele.modele));
    tache.insert("positivePrompt".into(), json!(demande.prompt));
    tache.insert("includeCost".into(), json!(true));
    tache.insert("numberResults".into(), json!(1));
    if let Some(graine) = demande.graine {
        tache.insert("seed".into(), json!(graine));
    }
    let mut cadres = Vec::new();
    for (role, nom) in [(Role::StartImage, "first"), (Role::EndImage, "last")] {
        for fichier in fichiers_de(fichiers, role) {
            cadres.push(json!({ "image": adresse_data(fichier), "frame": nom }));
        }
    }
    let references: Vec<Value> = fichiers_de(fichiers, Role::Source)
        .iter()
        .chain(fichiers_de(fichiers, Role::Reference))
        .map(|fichier| json!(adresse_data(fichier)))
        .collect();
    let avec_entrees = !cadres.is_empty() || !references.is_empty();
    if avec_entrees {
        let mut entrees = Map::new();
        if !cadres.is_empty() {
            entrees.insert("frameImages".into(), Value::Array(cadres));
        }
        if !references.is_empty() {
            entrees.insert("referenceImages".into(), Value::Array(references));
        }
        tache.insert("inputs".into(), Value::Object(entrees));
    }
    let secondes = demande
        .secondes
        .filter(|secondes| *secondes != 0.0 && !secondes.is_nan());
    match modele.media {
        Media::Video => {
            tache.insert("deliveryMethod".into(), json!("async"));
            tache.insert("outputType".into(), json!("URL"));
            tache.insert("outputFormat".into(), json!("MP4"));
            if let Some(secondes) = secondes {
                tache.insert("duration".into(), nombre(arrondi(secondes)));
            }
            let resolution = resolution(modele, demande);
            if avec_entrees {
                if let Some(resolution) = resolution {
                    tache.insert("resolution".into(), json!(resolution));
                }
            } else {
                // Sans image donnée, la largeur et la hauteur (une paire que le schéma autorise, du format demandé).
                let rapport = rapport(demande.format.as_deref());
                let court = hauteur(resolution.as_deref());
                let paire = forme.and_then(|forme| {
                    forme.paires.iter().find(|(largeur, haut)| {
                        let (l, h) = (*largeur as f64, *haut as f64);
                        l.min(h) == court && (l / h - rapport).abs() < 0.05
                    })
                });
                let (largeur, haut) = match paire {
                    Some((largeur, haut)) => (*largeur as f64, *haut as f64),
                    None => (
                        if rapport >= 1.0 {
                            arrondi((court * rapport) / 16.0) * 16.0
                        } else {
                            court
                        },
                        if rapport >= 1.0 {
                            court
                        } else {
                            arrondi(court / rapport / 16.0) * 16.0
                        },
                    ),
                };
                tache.insert("width".into(), nombre(largeur));
                tache.insert("height".into(), nombre(haut));
            }
            if forme.is_some_and(|forme| forme.reglage_son) {
                tache.insert("settings".into(), json!({ "audio": demande.son }));
            }
        }
        Media::Image => {
            tache.insert("outputType".into(), json!("base64Data"));
            tache.insert("outputFormat".into(), json!("PNG"));
            if forme.is_some_and(|forme| !forme.resolutions.is_empty()) {
                tache.insert(
                    "resolution".into(),
                    resolution(modele, demande).map_or(Value::Null, Value::String),
                );
            } else if !avec_entrees {
                tache.insert("width".into(), json!(1024));
                tache.insert("height".into(), json!(1024));
            }
        }
        Media::Audio => {
            tache.insert("outputType".into(), json!("base64Data"));
            tache.insert("outputFormat".into(), json!("WAV"));
            if let Some(secondes) = secondes {
                tache.insert("duration".into(), nombre(secondes));
            }
        }
    }
    Value::Object(tache)
}

fn tache_de<'a>(reponse: &'a Value, cle: &str, tache_id: &str) -> Option<&'a Value> {
    reponse
        .get(cle)
        .and_then(Value::as_array)?
        .iter()
        .find(|ligne| ligne.get("taskUUID").and_then(Value::as_str) == Some(tache_id))
}

/// Envoie la tâche : une vidéo part en `async` et se suit ; une image ou un son revient tout de suite.
pub async fn envoyer(
    cle: &str,
    base: &str,
    modele: &ModeleDistant,
    tache: Value,
    dossier: &Path,
    annulation: &Annulation,
) -> Result<Envoye, Panne> {
    let tache_id = chaine(tache.get("taskUUID"));
    let appel = Appel::envoyer(base, json!([tache]))
        .cle(cle)
        .delai(Duration::from_secs(180));
    // Une vidéo se retrouve par son identifiant ; le fichier d'une image ou d'un son n'est que dans cette réponse.
    let reponse = if modele.media == Media::Video {
        appeler(appel, Some(annulation)).await?
    } else {
        reponse_payee(appel, annulation).await?
    };
    let reponse = reponse.json().unwrap_or(Value::Null);
    // Une tâche refusée revient dans `errors`, même avec une réponse 200 : dite, jamais suivie.
    let refusee = reponse.get("errors").and_then(Value::as_array).and_then(|erreurs| {
        erreurs.iter().find(|ligne| {
            let sienne = ligne.get("taskUUID").and_then(Value::as_str).unwrap_or_default();
            sienne.is_empty() || sienne == tache_id
        })
    });
    if let Some(refusee) = refusee {
        return Err(Panne::Service(ErreurService::Http {
            statut: 400,
            corps: Some(json!({ "errors": [refusee] })),
            ou: base.to_owned(),
        }));
    }
    let element = tache_de(&reponse, "data", &tache_id).or_else(|| reponse.pointer("/data/0"));
    if modele.media == Media::Video || element.and_then(|element| element.get("status")) == Some(&json!("processing")) {
        return Ok(Envoye::Travail {
            id: tache_id,
            suivi: String::new(),
        });
    }
    Ok(Envoye::Fait(
        resultat(element, modele.media, base, dossier, annulation).await?,
    ))
}

/// Le fichier d'une tâche finie : en base64 dans la réponse, ou à son adresse (sans la clé).
pub async fn resultat(
    element: Option<&Value>,
    media: Media,
    base: &str,
    dossier: &Path,
    annulation: &Annulation,
) -> Result<Fait, Panne> {
    let lire = |cles: &[&str]| {
        cles.iter().find_map(|cle| {
            element
                .and_then(|element| element.get(*cle))
                .filter(|valeur| !valeur.is_null())
        })
    };
    let donnees = lire(&["imageBase64Data", "audioBase64Data", "videoBase64Data"]);
    let adresse = lire(&["videoURL", "imageURL", "audioURL"]);
    let mime = match media {
        Media::Video => "video/mp4",
        Media::Image => "image/png",
        Media::Audio => "audio/wav",
    };
    let cout = nombre_lu(element.and_then(|element| element.get("cost")));
    if let Some(donnees) = donnees.filter(|donnees| donnees.as_str().is_some_and(|texte| !texte.is_empty())) {
        return Ok(Fait {
            fichiers: vec![FichierRendu {
                rendu: Rendu::Octets(base64_lu(donnees.as_str().unwrap_or_default())),
                mime: mime.to_owned(),
            }],
            cout,
        });
    }
    if let Some(adresse) = adresse
        .map(|adresse| chaine(Some(adresse)))
        .filter(|adresse| !adresse.is_empty())
    {
        // L'adresse d'un fichier fini : téléchargée tout de suite, jamais avec la clé, et seulement une adresse publique
        // en https ; la création est faite chez Runware, un fichier qui ne se récupère pas reste dû.
        if !adresse_de_fichier(&adresse, Some(base)) {
            return Err(Panne::Autre(Probleme::new(Code::CloudFichierAdresseRefusee)).faite(cout));
        }
        let chemin = dossier.join(format!(".cloud-{}.partie", uuid::Uuid::new_v4()));
        let appel = Appel::lire(adresse)
            .lecture(Lecture::Fichier(chemin))
            .delai(Duration::from_secs(600));
        return match appeler(appel, Some(annulation)).await {
            Ok(Reponse::Fichier { chemin, mime: lu, .. }) => Ok(Fait {
                fichiers: vec![FichierRendu {
                    rendu: Rendu::Chemin(chemin),
                    mime: if lu.is_empty() { mime.to_owned() } else { lu },
                }],
                cout,
            }),
            Ok(Reponse::Json(_) | Reponse::Texte(_) | Reponse::Octets { .. }) => Ok(Fait {
                fichiers: Vec::new(),
                cout,
            }),
            Err(erreur) => Err(Panne::Service(erreur).faite(cout)),
        };
    }
    Err(Panne::Autre(
        Probleme::new(Code::CloudAucunFichier).avec("compte", "Runware"),
    ))
}

/// Où en est une tâche (`getResponse`).
pub async fn suivre(
    cle: &str,
    base: &str,
    tache_id: &str,
    media: Media,
    dossier: &Path,
    annulation: &Annulation,
) -> Result<Suivi, Panne> {
    let demande = json!([{ "taskType": "getResponse", "taskUUID": tache_id }]);
    let reponse = appeler(Appel::envoyer(base, demande).cle(cle), Some(annulation))
        .await?
        .json()
        .unwrap_or(Value::Null);
    // Une tâche ratée revient dans `errors` : ratée, pas « en cours ».
    if let Some(ratee) = tache_de(&reponse, "errors", tache_id) {
        // « Je ne la connais pas » ne dit pas qu'elle a raté : comptée, et à retrouver.
        if ratee.get("code").and_then(Value::as_str) == Some("taskNotFound") {
            return Err(Panne::Service(ErreurService::Http {
                statut: 404,
                corps: Some(json!({ "errors": [ratee] })),
                ou: base.to_owned(),
            }));
        }
        return Ok(Suivi::Rate(
            Probleme::new(Code::CloudRunwareARate).avec("dit", tranche(&chaine(ratee.get("message")), 300)),
        ));
    }
    let element = tache_de(&reponse, "data", tache_id).or_else(|| reponse.pointer("/data/0"));
    let Some(element) = element.filter(|element| element.get("status") != Some(&json!("processing"))) else {
        return Ok(Suivi::EnCours {
            progression: nombre_lu(element.and_then(|element| element.get("progress"))),
        });
    };
    let erreur = element.get("error").filter(|erreur| vrai(Some(erreur)));
    if element.get("status") == Some(&json!("error")) || erreur.is_some() {
        let dit = chaine(element.pointer("/error/message"));
        return Ok(Suivi::Rate(
            Probleme::new(Code::CloudRunwareARate).avec("dit", tranche(&dit, 300)),
        ));
    }
    Ok(Suivi::Fait(
        resultat(Some(element), media, base, dossier, annulation).await?,
    ))
}

/// Une panne de Runware (`{ errors: [{ code, message }] }`), en français.
pub fn echec(panne: &Panne, nom: &str) -> Echec {
    let service = "Runware";
    let Some(statut) = panne.statut() else {
        return if panne.a_pu_partir() {
            Echec {
                probleme: Probleme::new(Code::CloudServicePeutEtreParti).avec("service", service),
                parti: true,
            }
        } else {
            Echec {
                probleme: Probleme::new(Code::CloudServiceInjoignable)
                    .avec("service", service)
                    .avec("raison", panne.message()),
                parti: false,
            }
        };
    };
    let premier = panne.corps().and_then(|corps| {
        corps
            .pointer("/errors/0")
            .filter(|premier| !premier.is_null())
            .or_else(|| corps.pointer("/data/0/error").filter(|premier| !premier.is_null()))
    });
    let dit = tranche(&chaine(premier.and_then(|premier| premier.get("message"))), 300);
    let refus = |probleme: Probleme| Echec { probleme, parti: false };
    match statut {
        400 => refus(
            Probleme::new(Code::CloudServiceRefuseReglage)
                .avec("modele", nom)
                .avec("dit", dit),
        ),
        401 => refus(Probleme::new(Code::CloudRunwareCleRefusee)),
        402 => refus(Probleme::new(Code::CloudRunwareSolde)),
        403 => refus(Probleme::new(Code::CloudRunwareRefuse).avec("dit", dit)),
        429 => refus(Probleme::new(Code::CloudServiceTropDeDemandes).avec("service", service)),
        _ => Echec {
            probleme: Probleme::new(Code::CloudServiceIndisponible)
                .avec("service", service)
                .avec("statut", statut),
            parti: statut >= 500,
        },
    }
}

/// L'index public ; pour les modèles `detailles` (leurs identifiants AIR), leur schéma aussi.
pub async fn catalogue(base_catalogue: &str, detailles: &[String]) -> Vec<ModeleDistant> {
    let index = appeler(Appel::lire(format!("{base_catalogue}/index.json")), None)
        .await
        .ok()
        .and_then(Reponse::json);
    let mut modeles = Vec::new();
    for element in index.as_ref().and_then(Value::as_array).into_iter().flatten() {
        let air = texte(element.get("air"));
        if detailles.contains(&air) {
            let doc = super::service::encoder_composant(&chaine(element.get("id")));
            let schema = appeler(Appel::lire(format!("{base_catalogue}/{doc}/schema.json")), None)
                .await
                .ok()
                .and_then(Reponse::json);
            if let Some(modele) = schema.and_then(|schema| du_schema(element, &schema)) {
                modeles.push(modele);
                continue;
            }
        }
        if let Some(modele) = de_l_index(element) {
            modeles.push(modele);
        }
    }
    modeles
}
