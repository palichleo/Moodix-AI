//! OpenRouter, pour créer : vidéos (`POST /videos`, puis suivi), images (`POST /images`, réponse directe), sons
//! (`POST /audio/speech`, octets). Formes d'appel lues le 05/12/2026 dans la documentation officielle (API vidéo,
//! guide des images, guide TTS) ; catalogue public lu sans clé (`/videos/models`, `/images/models` et leurs
//! `/endpoints`, `/models?output_modalities=all`).
//!
//! JAMAIS ESSAYÉ AVEC UNE VRAIE CLÉ : seulement contre de faux serveurs qui imitent les réponses documentées. La clé
//! est celle de la connexion de chat d'OpenRouter.

use std::path::Path;
use std::time::Duration;

use moodix_core::{Annulation, Code, Probleme};
use moodix_net::service::{Appel, ErreurService, Lecture, Reponse, appeler};
use moodix_store::js::{arrondi, nombre};
use serde_json::{Map, Value, json};

use super::modele::{
    Compte, Demande, Durees, Estimation, Fichiers, Media, ModeleDistant, Prix, Resolutions, Role, Usage, Verbe,
    fichiers_de,
};
use super::nombres::{nombre_lu, texte_js};
use super::service::{
    Echec, Envoye, Fait, FichierRendu, Panne, Rendu, Suivi, adresse_data, base64_lu, chaine, encoder_composant, tranche,
};

pub const BASE: &str = "https://openrouter.ai/api/v1";
/// Ce qu'OpenRouter dit de la durée la plus longue d'un son facturé à la seconde (guide TTS : solde vérifié pour
/// 360 s) : le prix « au plus » d'un son.
const SON_SECONDES_MAX: f64 = 360.0;
/// Le temps laissé à la réponse d'une vidéo déjà demandée, une fois arrêtée.
const APRES_L_ARRET: Duration = Duration::from_secs(15);
const LIMITE_SEEDANCE: &str = "Refuse les images qui peuvent montrer une vraie personne (documentation d’OpenRouter).";
const LIMITE_EN_COURS: &str = "Une vidéo lancée ne peut plus être arrêtée : elle sera payée.";
const LIMITE_VIDEO_DONNEE: &str = "Une vidéo de cet ordinateur ne peut pas lui être donnée (adresse publique exigée).";

pub const DOCS: [&str; 3] = [
    "https://openrouter.ai/docs/api_reference/videos.md",
    "https://openrouter.ai/docs/guides/overview/multimodal/image-generation.md",
    "https://openrouter.ai/docs/guides/overview/multimodal/tts.md",
];
pub const REGION: &str = "États-Unis";
/// Ce qu'un compte de ce service permet de lire en plus (`GET /key`). Le solde du compte, non (clé de gestion).
pub const LIT: &str =
    "Plafond restant de la clé, dépenses du jour, de la semaine et du mois (GET /key) ; pas le solde.";

/// Le fabricant écrit avant « : » dans le nom (« ByteDance: Seedance 2.0 Mini »).
fn fabricant(nom: &str) -> String {
    match nom.split_once(':') {
        Some((avant, _)) if !avant.is_empty() && avant.chars().count() <= 40 => avant.trim().to_owned(),
        Some(_) | None => String::new(),
    }
}

fn texte(valeur: Option<&Value>) -> String {
    valeur.and_then(Value::as_str).unwrap_or_default().to_owned()
}

fn liste(valeur: Option<&Value>) -> Vec<Value> {
    valeur.and_then(Value::as_array).cloned().unwrap_or_default()
}

fn modalites(modele: &Value) -> Vec<Value> {
    liste(modele.get("input_modalities"))
}

fn modalite<'a>(modalites: &'a [Value], genre: &str) -> Option<&'a Value> {
    modalites
        .iter()
        .find(|item| item.get("type").and_then(Value::as_str) == Some(genre))
}

fn textes(valeur: Option<&Value>) -> Option<Vec<String>> {
    valeur.and_then(Value::as_array).map(|liste| {
        liste
            .iter()
            .filter_map(|element| element.as_str().map(str::to_owned))
            .collect()
    })
}

/// Un modèle vidéo du catalogue ; ceux sans durée à choisir (avatars, retouches) ne sont pas un verbe de Moodix.
pub fn video(modele: &Value) -> Option<ModeleDistant> {
    let mut durees: Vec<f64> = liste(modele.get("supported_durations"))
        .iter()
        .filter_map(Value::as_f64)
        .filter(|duree| duree.is_finite() && *duree > 0.0)
        .collect();
    let modalites = modalites(modele);
    if modalite(&modalites, "text").is_none() || durees.is_empty() {
        return None;
    }
    let images_de_cadre = liste(modele.get("supported_frame_images"));
    let image = modalite(&modalites, "image");
    // Des images de référence seulement quand le catalogue n'en fait pas des images de début ou de fin.
    let references = match image {
        Some(image) if image.pointer("/supported_inputs/role").is_none() => image
            .pointer("/supported_inputs/references/max")
            .and_then(Value::as_u64)
            .unwrap_or(1),
        Some(_) | None => 0,
    };
    let a = |nom: &str| images_de_cadre.iter().any(|cadre| cadre.as_str() == Some(nom));
    let mut roles = Vec::new();
    if a("first_frame") {
        roles.push((Role::StartImage, 1));
    }
    if a("last_frame") {
        roles.push((Role::EndImage, 1));
    }
    if references > 0 {
        roles.push((Role::Reference, u32::try_from(references).unwrap_or(u32::MAX)));
    }
    let cadres = a("first_frame") || a("last_frame");
    // OpenRouter : ne jamais envoyer ensemble images de début ou de fin et références (guide vidéo).
    let apart = if cadres && references > 0 {
        vec![vec![Role::StartImage, Role::EndImage], vec![Role::Reference]]
    } else {
        Vec::new()
    };
    let identifiant = texte(modele.get("id"));
    let seedance = identifiant.to_lowercase().contains("seedance");
    let (roles, medias) = Usage::images(roles);
    let min = durees.iter().copied().fold(f64::INFINITY, f64::min);
    let max = durees.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    durees.sort_by(f64::total_cmp);
    let nom = texte(modele.get("name"));
    let mut limites = vec![LIMITE_EN_COURS.to_owned(), LIMITE_VIDEO_DONNEE.to_owned()];
    if seedance {
        limites.push(LIMITE_SEEDANCE.to_owned());
    }
    Some(ModeleDistant {
        compte: Compte::OpenRouter,
        modele: identifiant,
        doc: None,
        fabricant: fabricant(&nom),
        nom,
        media: Media::Video,
        description: texte(modele.get("description")),
        son: Some(modele.get("generate_audio") == Some(&Value::Bool(true))),
        vraies_personnes: if seedance { Some(false) } else { None },
        limites,
        usages: vec![(
            Verbe::CreerVideo,
            Usage {
                roles,
                medias,
                apart,
                besoins: Vec::new(),
                video_de_l_ordinateur: false,
                son_de_l_ordinateur: false,
                durees: Some(Durees {
                    min,
                    max,
                    liste: Some(durees),
                }),
                formats: textes(modele.get("supported_aspect_ratios")),
                resolutions: match textes(modele.get("supported_resolutions")) {
                    Some(liste) => Resolutions::Liste(liste),
                    None => Resolutions::Aucune,
                },
            },
        )],
        prix: Some(Prix::Video {
            skus: modele
                .get("pricing_skus")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default(),
            tailles: liste(modele.get("supported_sizes")),
            resolutions: liste(modele.get("supported_resolutions")),
        }),
        forme: None,
        non_lu: false,
    })
}

/// Un modèle d'image du catalogue ; `fournisseurs` : ses fournisseurs et leurs prix, quand ils ont été lus.
pub fn image(modele: &Value, fournisseurs: Option<&[Value]>) -> ModeleDistant {
    let modalites = modalites(modele);
    let image = modalite(&modalites, "image");
    let (max, min) = match image.and_then(|image| image.pointer("/supported_inputs/references")) {
        Some(etendue) => (
            nombre_lu(etendue.get("max")).unwrap_or(0.0),
            nombre_lu(etendue.get("min")).unwrap_or(0.0),
        ),
        None if image.is_some() => (1.0, 0.0),
        None => (0.0, 0.0),
    };
    let mut roles = Vec::new();
    if max >= 1.0 {
        roles.push((Role::Source, 1));
    }
    if max >= 2.0 {
        roles.push((Role::Reference, (max - 1.0) as u32));
    }
    let formats = textes(modele.pointer("/supported_parameters/aspect_ratio/values"))
        .map(|formats| formats.into_iter().filter(|format| format != "auto").collect());
    let (roles, medias) = Usage::images(roles);
    let nom = texte(modele.get("name"));
    ModeleDistant {
        compte: Compte::OpenRouter,
        modele: texte(modele.get("id")),
        doc: None,
        fabricant: fabricant(&nom),
        nom,
        media: Media::Image,
        description: texte(modele.get("description")),
        son: None,
        vraies_personnes: None,
        limites: Vec::new(),
        usages: vec![(
            Verbe::CreerImage,
            Usage {
                roles,
                medias,
                apart: Vec::new(),
                // Un modèle qui ne fait que retoucher : il lui faut l'image à modifier.
                besoins: if min >= 1.0 { vec![Role::Source] } else { Vec::new() },
                video_de_l_ordinateur: false,
                son_de_l_ordinateur: false,
                durees: None,
                formats,
                resolutions: Resolutions::Absentes,
            },
        )],
        // Les prix de chaque fournisseur du modèle : le routage peut en prendre un autre que le premier.
        prix: Some(Prix::Image {
            tarifs: fournisseurs.map(|fournisseurs| {
                fournisseurs
                    .iter()
                    .map(|fournisseur| liste(fournisseur.get("pricing")))
                    .collect()
            }),
        }),
        forme: None,
        non_lu: false,
    }
}

/// Un modèle de son facturé à la seconde (Seed Audio) ; les voix, facturées au caractère, ne sont pas un usage.
pub fn son(modele: &Value) -> Option<ModeleDistant> {
    let par_seconde = nombre_lu(modele.pointer("/pricing/completion"));
    let par_caractere = nombre_lu(modele.pointer("/pricing/prompt"));
    let par_seconde = par_seconde.filter(|prix| *prix != 0.0)?;
    if par_caractere.is_some_and(|prix| prix != 0.0) {
        return None;
    }
    let nom = texte(modele.get("name"));
    Some(ModeleDistant {
        compte: Compte::OpenRouter,
        modele: texte(modele.get("id")),
        doc: None,
        fabricant: fabricant(&nom),
        nom,
        media: Media::Audio,
        description: texte(modele.get("description")),
        son: Some(true),
        vraies_personnes: None,
        limites: vec![LIMITE_VIDEO_DONNEE.to_owned()],
        usages: vec![(
            Verbe::CreerSon,
            Usage {
                roles: Vec::new(),
                medias: Vec::new(),
                apart: Vec::new(),
                besoins: Vec::new(),
                video_de_l_ordinateur: false,
                son_de_l_ordinateur: false,
                durees: None,
                formats: None,
                resolutions: Resolutions::Absentes,
            },
        )],
        prix: Some(Prix::Seconde {
            usd: par_seconde,
            max_secondes: SON_SECONDES_MAX,
        }),
        forme: None,
        non_lu: false,
    })
}

async fn lire_json(adresse: String) -> Option<Value> {
    appeler(Appel::lire(adresse), None).await.ok().and_then(Reponse::json)
}

/// Le catalogue public, relu en direct, sans clé ; `detailles` : les modèles dont lire aussi le prix.
pub async fn catalogue(base: &str, detailles: &[String]) -> Vec<ModeleDistant> {
    let (videos, images, tous) = tokio::join!(
        lire_json(format!("{base}/videos/models")),
        lire_json(format!("{base}/images/models")),
        lire_json(format!("{base}/models?output_modalities=all")),
    );
    let donnees = |reponse: Option<Value>| liste(reponse.as_ref().and_then(|reponse| reponse.get("data")));
    let mut modeles: Vec<ModeleDistant> = donnees(videos).iter().filter_map(video).collect();
    for modele in donnees(images) {
        let identifiant = texte(modele.get("id"));
        let fournisseurs = if detailles.contains(&identifiant) {
            lire_json(format!("{base}/images/models/{identifiant}/endpoints"))
                .await
                .and_then(|reponse| reponse.get("endpoints").and_then(Value::as_array).cloned())
        } else {
            None
        };
        modeles.push(image(&modele, fournisseurs.as_deref()));
    }
    for modele in donnees(tous) {
        let parle = modele
            .pointer("/architecture/output_modalities")
            .and_then(Value::as_array)
            .is_some_and(|sorties| sorties.iter().any(|sortie| sortie.as_str() == Some("speech")));
        if parle && let Some(son) = son(&modele) {
            modeles.push(son);
        }
    }
    modeles
}

/// La résolution qui part : celle demandée quand le modèle la fait, sinon 720p, sinon la première qu'il dit.
fn resolution_choisie(voulue: Option<&str>, liste: &[Value]) -> Option<Value> {
    if liste.is_empty() {
        return voulue.map(|voulue| json!(voulue));
    }
    let contient = |nom: &str| liste.iter().any(|element| element.as_str() == Some(nom));
    match voulue {
        Some(voulue) if contient(voulue) => Some(json!(voulue)),
        Some(_) | None if contient("720p") => Some(json!("720p")),
        Some(_) | None => liste.first().cloned(),
    }
}

/// La hauteur d'une résolution (« 720p », « 2K », « 4K »).
fn hauteur(resolution: Option<&Value>) -> f64 {
    let texte = resolution
        .map(|valeur| chaine(Some(valeur)))
        .unwrap_or_else(|| "undefined".into());
    if let Some(chiffres) = texte.strip_suffix(['p', 'P'])
        && !chiffres.is_empty()
        && chiffres.bytes().all(|octet| octet.is_ascii_digit())
    {
        return chiffres.parse().unwrap_or(720.0);
    }
    match texte.as_str() {
        "2K" => 1440.0,
        "4K" => 2160.0,
        _ => 720.0,
    }
}

/// Le rapport d'un format « 16:9 » ; un format illisible vaut 16:9.
pub fn rapport(format: Option<&str>) -> f64 {
    let format = format.filter(|format| !format.is_empty()).unwrap_or("16:9");
    let mut parties = format
        .split(':')
        .map(|partie| partie.trim().parse::<f64>().unwrap_or(f64::NAN));
    let (a, b) = (parties.next().unwrap_or(f64::NAN), parties.next().unwrap_or(f64::NAN));
    // `a && b` de JavaScript : ni 0 ni NaN.
    if a != 0.0 && !a.is_nan() && b != 0.0 && !b.is_nan() {
        a / b
    } else {
        16.0 / 9.0
    }
}

/// La taille en pixels d'une vidéo, d'après sa résolution et son format (un prix au jeton vidéo).
fn pixels(tailles: &[Value], resolution: Option<&Value>, format: Option<&str>) -> (f64, f64) {
    let rapport = rapport(format);
    let court = hauteur(resolution);
    let largeur = if rapport >= 1.0 {
        arrondi(court * rapport)
    } else {
        court
    };
    let haut = if rapport >= 1.0 {
        court
    } else {
        arrondi(court / rapport)
    };
    let listee = tailles.iter().find_map(|taille| {
        let texte = chaine(Some(taille));
        let mut cotes = texte.split('x').map(|cote| cote.parse::<f64>().unwrap_or(f64::NAN));
        let (l, h) = (cotes.next()?, cotes.next().unwrap_or(f64::NAN));
        (l.min(h) == court && (l / h - rapport).abs() < 0.05).then_some((l, h))
    });
    listee.unwrap_or((largeur, haut))
}

/// Ce que coûtera une création, d'après le catalogue ; rien quand le catalogue ne permet pas de le savoir avant (une
/// image facturée au jeton) : une création dont le prix est inconnu n'est jamais proposée.
pub fn estimer(modele: &ModeleDistant, demande: &Demande) -> Option<Estimation> {
    let compte = |role| demande.compte(role) as f64;
    match modele.prix.as_ref()? {
        Prix::Image { tarifs } => {
            let tarifs = tarifs.as_ref().filter(|tarifs| !tarifs.is_empty())?;
            let images = compte(Role::Source) + compte(Role::Reference);
            // Les variantes comprises (« high_resolution ») : la plus chère de chaque ligne, pour que le prix accordé ne
            // soit pas dépassé. Une ligne d'une unité inconnue (mégapixel, jeton) : prix inconnu.
            let plus_haut = |lignes: &[Value], facture: &str| {
                lignes
                    .iter()
                    .filter(|ligne| ligne.get("billable").and_then(Value::as_str) == Some(facture))
                    .map(|ligne| nombre_lu(ligne.get("cost_usd")).unwrap_or(0.0))
                    .fold(0.0_f64, f64::max)
            };
            let mut usd: Option<f64> = None;
            for lignes in tarifs {
                if lignes
                    .iter()
                    .any(|ligne| ligne.get("unit").and_then(Value::as_str) != Some("image"))
                {
                    return None;
                }
                if !lignes
                    .iter()
                    .any(|ligne| ligne.get("billable").and_then(Value::as_str) == Some("output_image"))
                {
                    return None;
                }
                let entree = plus_haut(lignes, "input_image") + plus_haut(lignes, "input_reference");
                let chacune = plus_haut(lignes, "output_image") + entree * images;
                usd = Some(usd.unwrap_or(0.0).max(chacune));
            }
            let usd = usd?;
            let donnees = if images > 0.0 {
                format!(" ({} image(s) données comprises)", texte_js(images))
            } else {
                String::new()
            };
            Some(Estimation {
                usd,
                max: false,
                detail: format!("{} $ l’image{donnees}", texte_js(usd)),
                resolution: None,
            })
        }
        Prix::Seconde { usd, max_secondes } => Some(Estimation {
            usd: usd * max_secondes,
            max: true,
            detail: format!(
                "{} $ par seconde produite, {} s au plus",
                texte_js(*usd),
                texte_js(*max_secondes)
            ),
            resolution: None,
        }),
        Prix::Tarifs { .. } => None,
        Prix::Video {
            skus,
            tailles,
            resolutions,
        } => {
            let secondes = demande.secondes.unwrap_or(f64::NAN);
            if !secondes.is_finite() || secondes <= 0.0 {
                return None;
            }
            let resolution = resolution_choisie(demande.resolution.as_deref(), resolutions);
            let nom_resolution = resolution
                .as_ref()
                .map(|valeur| chaine(Some(valeur)))
                .unwrap_or_else(|| "null".into());
            let avec_son = demande.son && modele.son != Some(false);
            let lire = |cles: &[String]| cles.iter().find_map(|cle| nombre_lu(skus.get(cle)));
            let voix = if avec_son { "with" } else { "without" };
            let r = &nom_resolution;
            let par_seconde = lire(&[
                format!("duration_seconds_{voix}_audio_{r}"),
                format!("duration_seconds_{r}"),
                format!("duration_seconds_{voix}_audio"),
                "duration_seconds".into(),
            ]);
            let centimes = lire(&[
                format!("cents_per_video_output_second_{r}"),
                format!("cents_per_second_output_{r}"),
                "cents_per_second_output".into(),
            ]);
            let mut cles_jeton = Vec::new();
            if !avec_son {
                cles_jeton.push(format!("video_tokens_{r}_without_audio"));
                cles_jeton.push("video_tokens_without_audio".into());
            }
            cles_jeton.push(format!("video_tokens_{r}"));
            cles_jeton.push("video_tokens".into());
            let jeton = lire(&cles_jeton);
            let (mut usd, detail) = if let Some(par_seconde) = par_seconde {
                (
                    par_seconde * secondes,
                    format!("{} $ par seconde en {r}", texte_js(par_seconde)),
                )
            } else if let Some(centimes) = centimes {
                (
                    (centimes / 100.0) * secondes,
                    format!("{} $ par seconde en {r}", texte_js(centimes / 100.0)),
                )
            } else {
                // La formule de la fiche du modèle : jetons = hauteur × largeur × durée × 24 / 1024.
                let jeton = jeton?;
                let (largeur, haut) = pixels(tailles, resolution.as_ref(), demande.format.as_deref());
                let jetons = (largeur * haut * secondes * 24.0) / 1024.0;
                (
                    jeton * jetons,
                    format!(
                        "{} jetons vidéo ({} × {}, {} s)",
                        texte_js(arrondi(jetons)),
                        texte_js(largeur),
                        texte_js(haut),
                        texte_js(secondes)
                    ),
                )
            };
            let images = compte(Role::StartImage) + compte(Role::EndImage) + compte(Role::Reference);
            if let Some(par_image) = lire(&["cents_per_image_input".into()]) {
                usd += (par_image / 100.0) * images;
            }
            if let Some(par_reference) = lire(&["reference_images".into(), "reference_input_images".into()]) {
                usd += par_reference * compte(Role::Reference);
            }
            if let Some(minimum) = lire(&["minimum_cents_per_generation".into()]) {
                usd = usd.max(minimum / 100.0);
            }
            Some(Estimation {
                usd,
                max: false,
                detail,
                resolution: resolution.map(|valeur| chaine(Some(&valeur))),
            })
        }
    }
}

/// Le corps envoyé pour une création. `collecte` : « allow » ou « deny » (« Vos données »).
pub fn corps(modele: &ModeleDistant, demande: &Demande, fichiers: &Fichiers, collecte: &str) -> Value {
    let image = |fichier| json!({ "type": "image_url", "image_url": { "url": adresse_data(fichier) } });
    let collecte = if collecte == "allow" { "allow" } else { "deny" };
    let mut corps = Map::new();
    match modele.media {
        Media::Video => {
            let resolutions = match &modele.prix {
                Some(Prix::Video { resolutions, .. }) => resolutions.as_slice(),
                Some(Prix::Image { .. } | Prix::Seconde { .. } | Prix::Tarifs { .. }) | None => &[],
            };
            corps.insert("model".into(), json!(modele.modele));
            corps.insert("prompt".into(), json!(demande.prompt));
            corps.insert("duration".into(), demande.secondes.map_or(Value::Null, nombre));
            if let Some(resolution) = resolution_choisie(demande.resolution.as_deref(), resolutions) {
                corps.insert("resolution".into(), resolution);
            }
            if let Some(format) = &demande.format {
                corps.insert("aspect_ratio".into(), json!(format));
            }
            if modele.son == Some(true) {
                corps.insert("generate_audio".into(), json!(demande.son));
            }
            if let Some(graine) = demande.graine {
                corps.insert("seed".into(), json!(graine));
            }
            let debut = fichiers_de(fichiers, Role::StartImage);
            let fin = fichiers_de(fichiers, Role::EndImage);
            if !debut.is_empty() || !fin.is_empty() {
                let mut cadres = Vec::new();
                for (liste, genre) in [(debut, "first_frame"), (fin, "last_frame")] {
                    for fichier in liste {
                        let mut cadre = image(fichier);
                        if let Some(cadre) = cadre.as_object_mut() {
                            cadre.insert("frame_type".into(), json!(genre));
                        }
                        cadres.push(cadre);
                    }
                }
                corps.insert("frame_images".into(), Value::Array(cadres));
            }
            let references = fichiers_de(fichiers, Role::Reference);
            if !references.is_empty() {
                corps.insert(
                    "input_references".into(),
                    Value::Array(references.iter().map(image).collect()),
                );
            }
            // Refuser que les fabricants apprennent des images envoyées (réglage « Vos données »).
            corps.insert("provider".into(), json!({ "data_collection": collecte }));
        }
        Media::Image => {
            corps.insert("model".into(), json!(modele.modele));
            corps.insert("prompt".into(), json!(demande.prompt));
            corps.insert("n".into(), json!(1));
            if let Some(format) = &demande.format {
                corps.insert("aspect_ratio".into(), json!(format));
            }
            if let Some(graine) = demande.graine {
                corps.insert("seed".into(), json!(graine));
            }
            corps.insert("response_format".into(), json!("b64_json"));
            let donnees: Vec<Value> = fichiers_de(fichiers, Role::Source)
                .iter()
                .chain(fichiers_de(fichiers, Role::Reference))
                .map(image)
                .collect();
            if !donnees.is_empty() {
                corps.insert("input_references".into(), Value::Array(donnees));
            }
            corps.insert("provider".into(), json!({ "data_collection": collecte }));
        }
        // `wav` n'est accepté que par Gemini TTS : les exemples de Seed Audio demandent `mp3`.
        Media::Audio => {
            corps.insert("model".into(), json!(modele.modele));
            corps.insert("input".into(), json!(demande.prompt));
            corps.insert("response_format".into(), json!("mp3"));
        }
    }
    Value::Object(corps)
}

/// Le travail d'une vidéo envoyée. Arrêtée pendant que la demande est en route, la vidéo est peut-être déjà prise, et payée :
/// sa réponse, le seul endroit où son travail se lit, est encore attendue un moment. Sans elle, rien ne la retrouverait.
async fn travail_donne(appel: Appel, annulation: &Annulation) -> Result<Reponse, ErreurService> {
    let mut demande = std::pin::pin!(appeler(appel, None));
    tokio::select! {
        biased;
        reponse = &mut demande => reponse,
        () = annulation.annulee() => tokio::time::timeout(APRES_L_ARRET, demande)
            .await
            .unwrap_or(Err(ErreurService::Arrete)),
    }
}

/// Envoie la création. Une image et un son reviennent tout de suite ; une vidéo donne son travail, suivi par `suivre`.
pub async fn envoyer(
    cle: &str,
    base: &str,
    modele: &ModeleDistant,
    corps: Value,
    visible: bool,
    annulation: &Annulation,
) -> Result<Envoye, Panne> {
    let cache = |appel: Appel| {
        if visible {
            appel
        } else {
            appel.entete("X-OpenRouter-App-Visibility", "hidden")
        }
    };
    match modele.media {
        Media::Video => {
            let appel = cache(Appel::envoyer(format!("{base}/videos"), corps).cle(cle));
            let travail = travail_donne(appel, annulation).await?.json().unwrap_or(Value::Null);
            let id = travail
                .get("id")
                .filter(|id| !id.is_null() && *id != &json!("") && *id != &json!(0));
            let Some(id) = id else {
                return Err(Panne::Autre(Probleme::new(Code::CloudPasDeTravail)));
            };
            Ok(Envoye::Travail {
                id: chaine(Some(id)),
                suivi: chaine(travail.get("polling_url")),
            })
        }
        Media::Image => {
            let appel = cache(Appel::envoyer(format!("{base}/images"), corps).cle(cle)).delai(Duration::from_secs(300));
            let reponse = appeler(appel, Some(annulation)).await?.json().unwrap_or(Value::Null);
            let element = reponse.pointer("/data/0");
            let donnees = element
                .and_then(|element| element.get("b64_json"))
                .and_then(Value::as_str)
                .filter(|donnees| !donnees.is_empty());
            let Some(donnees) = donnees else {
                return Err(Panne::Autre(
                    Probleme::new(Code::CloudAucuneImage).avec("compte", "OpenRouter"),
                ));
            };
            let mime = element
                .and_then(|element| element.get("media_type"))
                .and_then(Value::as_str)
                .filter(|mime| !mime.is_empty())
                .unwrap_or("image/png");
            Ok(Envoye::Fait(Fait {
                fichiers: vec![FichierRendu {
                    rendu: Rendu::Octets(base64_lu(donnees)),
                    mime: mime.to_owned(),
                }],
                cout: nombre_lu(reponse.pointer("/usage/cost")),
            }))
        }
        Media::Audio => {
            let appel = cache(Appel::envoyer(format!("{base}/audio/speech"), corps).cle(cle))
                .lecture(Lecture::Octets)
                .delai(Duration::from_secs(600));
            match appeler(appel, Some(annulation)).await? {
                Reponse::Octets { octets, mime, .. } => Ok(Envoye::Fait(Fait {
                    fichiers: vec![FichierRendu {
                        rendu: Rendu::Octets(octets),
                        mime: if mime.is_empty() { "audio/wav".into() } else { mime },
                    }],
                    cout: None,
                })),
                Reponse::Json(_) | Reponse::Texte(_) | Reponse::Fichier { .. } => Ok(Envoye::Fait(Fait::default())),
            }
        }
    }
}

/// Où la clé peut aller : l'adresse d'OpenRouter que Moodix connaît, ou un hôte régional d'OpenRouter en https (la
/// documentation dit d'utiliser l'adresse de suivi « as returned »).
pub fn adresse_openrouter(adresse: &str, base: &str) -> bool {
    let (Ok(lue), base) = (url::Url::parse(adresse), url::Url::parse(base)) else {
        return false;
    };
    if base.is_ok_and(|base| base.origin() == lue.origin()) {
        return true;
    }
    lue.scheme() == "https"
        && lue
            .host_str()
            .is_some_and(|hote| hote == "openrouter.ai" || hote.ends_with(".openrouter.ai"))
        && lue.username().is_empty()
        && lue.password().is_none()
}

/// Où en est une vidéo. Ses fichiers sont écrits à mesure dans `dossier`, sous des noms à eux.
pub async fn suivre(
    cle: &str,
    base: &str,
    id: &str,
    suivi: &str,
    dossier: &Path,
    annulation: &Annulation,
) -> Result<Suivi, Panne> {
    // La clé ne part que vers l'adresse d'OpenRouter : une adresse de suivi ailleurs est remplacée par la sienne.
    let sienne = format!("{base}/videos/{}", encoder_composant(id));
    let adresse = if !suivi.is_empty() && adresse_openrouter(suivi, base) {
        suivi.to_owned()
    } else {
        sienne
    };
    let reponse = appeler(Appel::lire(adresse).cle(cle), Some(annulation))
        .await?
        .json()
        .unwrap_or(Value::Null);
    let etat = reponse.get("status").and_then(Value::as_str).unwrap_or_default();
    let cout = nombre_lu(reponse.pointer("/usage/cost"));
    match etat {
        "completed" => {
            let adresses: Vec<String> = liste(reponse.get("unsigned_urls"))
                .iter()
                .filter_map(Value::as_str)
                .filter(|adresse| adresse_openrouter(adresse, base))
                .map(str::to_owned)
                .collect();
            let adresses = if adresses.is_empty() {
                vec![format!("{base}/videos/{}/content?index=0", encoder_composant(id))]
            } else {
                adresses
            };
            let mut fichiers = Vec::new();
            for adresse in adresses {
                // Faite chez OpenRouter : un fichier qui ne se récupère plus ne la rend pas gratuite.
                let chemin = dossier.join(format!(".cloud-{}.partie", uuid::Uuid::new_v4()));
                let appel = Appel::lire(adresse)
                    .cle(cle)
                    .lecture(Lecture::Fichier(chemin))
                    .delai(Duration::from_secs(600));
                match appeler(appel, Some(annulation)).await {
                    Ok(Reponse::Fichier { chemin, mime, .. }) => fichiers.push(FichierRendu {
                        rendu: Rendu::Chemin(chemin),
                        mime,
                    }),
                    Ok(Reponse::Json(_) | Reponse::Texte(_) | Reponse::Octets { .. }) => {}
                    Err(erreur) => {
                        super::rangement::retirer_rendus(&fichiers);
                        return Err(Panne::Service(erreur).faite(cout));
                    }
                }
            }
            Ok(Suivi::Fait(Fait { fichiers, cout }))
        }
        "failed" | "cancelled" | "expired" => {
            let erreur = chaine(reponse.get("error"));
            Ok(Suivi::Rate(if etat == "expired" {
                Probleme::new(Code::CloudVideoTempsMaximal)
            } else if erreur.to_lowercase().contains("real person") {
                Probleme::new(Code::CloudFournisseurVraiePersonne)
            } else {
                let dit = if reponse.get("error").is_some_and(|erreur| !erreur.is_null()) {
                    erreur
                } else {
                    etat.to_owned()
                };
                Probleme::new(Code::CloudFournisseurARate).avec("dit", tranche(&dit, 300))
            }))
        }
        _ => Ok(Suivi::EnCours {
            progression: nombre_lu(reponse.get("progress")),
        }),
    }
}

/// Le message d'une réponse d'erreur d'OpenRouter (`{ error: { message } }`).
fn message_de(corps: Option<&Value>) -> String {
    let message = corps
        .and_then(|corps| corps.pointer("/error/message"))
        .filter(|message| !message.is_null());
    let texte = match (message, corps) {
        (Some(message), _) => chaine(Some(message)),
        (None, Some(Value::String(texte))) => texte.clone(),
        (None, _) => String::new(),
    };
    tranche(&texte, 400)
}

/// Une panne d'OpenRouter, dite en français ; `parti` : la création a pu partir (ne pas la renvoyer).
pub fn echec(panne: &Panne, nom: &str) -> Echec {
    let service = "OpenRouter";
    let Some(statut) = panne.statut() else {
        // Pas de réponse après l'envoi (délai, coupure) : la création a pu partir, comptée et dite.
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
    let dit = message_de(panne.corps());
    let refus = |probleme: Probleme| Echec { probleme, parti: false };
    if dit.to_lowercase().contains("real person") {
        return refus(Probleme::new(Code::CloudServiceVraiePersonne).avec("modele", nom));
    }
    match statut {
        400 => refus(
            Probleme::new(Code::CloudServiceRefuseReglage)
                .avec("modele", nom)
                .avec("dit", dit),
        ),
        401 => refus(Probleme::new(Code::CloudServiceCleRefusee)),
        402 => refus(Probleme::new(Code::CloudServiceCredit)),
        403 => refus(Probleme::new(Code::CloudServiceRefuseModeration).avec("dit", dit)),
        404 => refus(Probleme::new(Code::CloudServiceTravailIntrouvable).avec("dit", dit)),
        409 => refus(Probleme::new(Code::CloudServiceRefuse).avec("dit", dit)),
        410 => refus(Probleme::new(Code::CloudServiceFichierEfface)),
        413 => refus(Probleme::new(Code::CloudServiceImageTropLourde)),
        429 => refus(Probleme::new(Code::CloudServiceTropDeDemandes).avec("service", service)),
        // Après une erreur 5xx à l'envoi, la création a pu partir : ne jamais la renvoyer sans regarder (doc).
        _ => Echec {
            probleme: Probleme::new(Code::CloudServiceIndisponible)
                .avec("service", service)
                .avec("statut", statut),
            parti: statut >= 500,
        },
    }
}

/// Ce que la clé dit de ses dépenses (`GET /key`).
pub async fn depenses(cle: &str, base: &str) -> Result<Value, Panne> {
    let reponse = appeler(Appel::lire(format!("{base}/key")).cle(cle), None)
        .await?
        .json()
        .unwrap_or(Value::Null);
    let lu = |cle: &str| nombre_lu(reponse.pointer(&format!("/data/{cle}"))).map_or(Value::Null, nombre);
    Ok(json!({
        "limitRemaining": lu("limit_remaining"),
        "limit": lu("limit"),
        "today": lu("usage_daily"),
        "week": lu("usage_weekly"),
        "month": lu("usage_monthly"),
    }))
}
