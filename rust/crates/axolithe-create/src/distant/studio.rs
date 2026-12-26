//! Les modèles cloud dans le Studio (lib/studio-cloud.mjs). Le Studio liste pour chaque verbe les modèles de cet
//! ordinateur ; ici, ceux d'un compte qui crée et que l'utilisateur a ajoutés (Paramètres › Modèles), sous la même
//! forme, avec `cloud` : leur compte, leur prix par durée et par format, ce qu'ils ne prennent pas et pourquoi. Sans
//! compte qui crée : rien, et le Studio est celui d'avant, mot pour mot.
//!
//! Rien n'attend le réseau : ce que les catalogues gardent sert ; un catalogue en cours de lecture est dit (`later`),
//! et la page relit les outils un peu plus tard. Aucune vidéo ni aucun son de cet ordinateur ne part vers un service.

use std::sync::Arc;

use axolithe_core::Probleme;
use axolithe_store::js::{nombre, vrai};
use serde_json::{Map, Value, json};

use super::creation::demande_de;
use super::modele::{Durees, Media, ModeleDistant, Verbe};
use super::nombres::{au_millionieme, texte_js};
use super::table::{self, Entree, UsagePage};
use super::{Distant, estimer, tenir};

/// Les verbes du Studio qu'un modèle cloud peut faire.
pub const VERBES: [Verbe; 3] = [Verbe::CreerImage, Verbe::CreerVideo, Verbe::CreerSon];
/// Pourquoi une place qui prend une vidéo ou un son de l'ordinateur est grisée pour un modèle cloud.
pub const DE_L_ORDINATEUR: &str = "Aucune vidéo ni aucun son de cet ordinateur ne part vers un service en ligne.";
/// Les formats que le Studio connaît (public/formats.mjs).
const FORMATS: [&str; 8] = ["16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3", "21:9"];

/// Ce que l'utilisateur a choisi dans Paramètres › Modèles (lib/model-choices.mjs) : les modèles ajoutés, ceux
/// proposés à Axolithe, le modèle par défaut de chaque usage.
#[derive(Debug, Clone, Default)]
pub struct Choix {
    pub ajoutes: Vec<String>,
    pub proposes: Map<String, Value>,
    pub defauts: Map<String, Value>,
}

/// Les durées qu'un modèle fait, en secondes : sa liste, sinon chaque seconde entre ses bornes (comme l'envoi).
fn secondes_de(durees: Option<&Durees>) -> Option<Vec<f64>> {
    let durees = durees?;
    if let Some(liste) = durees.liste.as_ref().filter(|liste| !liste.is_empty()) {
        let mut liste = liste.clone();
        liste.sort_by(f64::total_cmp);
        return Some(liste);
    }
    let mut liste = Vec::new();
    let mut valeur = durees.min.ceil();
    while valeur <= durees.max.floor() && liste.len() < 120 {
        liste.push(valeur);
        valeur += 1.0;
    }
    (!liste.is_empty()).then_some(liste)
}

/// Le prix d'un modèle par réglage, compté comme la proposition le compte : `{ by: { 'durée|format': dollars },
/// each: { rôle: dollars de plus par entrée }, max, unit, standard, resolution }`. Rien quand son prix n'est pas publié.
fn prix_de(modele: &ModeleDistant, verbe: Verbe, secondes: Option<&[f64]>, formats: &[String]) -> Option<Value> {
    let devis = |arguments: Map<String, Value>| {
        let mut arguments = arguments;
        arguments.insert("prompt".into(), json!("Axolithe"));
        let (demande, _, _) = demande_de(verbe, &arguments, modele);
        estimer(modele, &demande).map(|estimation| (au_millionieme(estimation.usd), estimation.max, demande))
    };
    let mut par = Map::new();
    let mut max = false;
    let longueurs: Vec<Option<f64>> =
        secondes.map_or_else(|| vec![None], |liste| liste.iter().copied().map(Some).collect());
    let formats_ou_rien: Vec<Option<&String>> = if formats.is_empty() {
        vec![None]
    } else {
        formats.iter().map(Some).collect()
    };
    for longueur in &longueurs {
        for format in &formats_ou_rien {
            let mut arguments = Map::new();
            if let Some(longueur) = longueur {
                arguments.insert("duration".into(), nombre(*longueur));
            }
            if let Some(format) = format {
                arguments.insert("format".into(), json!(format));
            }
            let Some((usd, plafond, _)) = devis(arguments) else {
                continue;
            };
            par.insert(
                format!(
                    "{}|{}",
                    longueur.map(texte_js).unwrap_or_default(),
                    format.map(String::as_str).unwrap_or_default()
                ),
                nombre(usd),
            );
            max |= plafond;
        }
    }
    if par.is_empty() {
        return None;
    }
    // La durée d'une demande sans durée : celle que l'envoi prendrait.
    let simple = devis(Map::new());
    let mut chacune = Map::new();
    for (role, nombre_d_entrees) in modele
        .usage(verbe)
        .map(|usage| usage.roles.as_slice())
        .unwrap_or_default()
    {
        if *nombre_d_entrees == 0 {
            continue;
        }
        let plus = devis(Map::from_iter([(role.nom().to_owned(), json!([{}]))]));
        if let (Some((simple, _, _)), Some((plus, _, _))) = (&simple, plus)
            && plus > *simple
        {
            chacune.insert(role.nom().to_owned(), nombre(au_millionieme(plus - simple)));
        }
    }
    let unite = match modele.media {
        Media::Video => "video",
        Media::Image => "image",
        Media::Audio => "other",
    };
    Some(json!({
        "by": par,
        "each": chacune,
        "max": max,
        "unit": unite,
        "standard": simple.as_ref().and_then(|(_, _, demande)| demande.secondes).map_or(Value::Null, nombre),
        "resolution": simple.as_ref().and_then(|(_, _, demande)| demande.resolution.clone()),
    }))
}

/// Une entrée cloud de la table, pour un verbe, sous la forme d'un modèle du Studio.
fn entree_du_studio(
    entree: &Entree,
    verbe: Verbe,
    route: Option<&table::Route>,
    modele: Option<&ModeleDistant>,
) -> Value {
    let usage = entree.usage(verbe);
    let mut roles = Map::new();
    let mut hors = Map::new();
    for role in verbe.roles() {
        if role.a_la_main() {
            continue;
        }
        let images = role.images();
        let compte = if images {
            usage.map_or(0, |usage| usage.prend(*role))
        } else {
            0
        };
        let mut place = Map::new();
        place.insert("count".into(), json!(compte));
        place.insert("media".into(), json!(["image"]));
        place.insert("many".into(), json!(role.plusieurs()));
        if compte > 0 && usage.is_some_and(|usage| usage.besoins.contains(role)) {
            place.insert("required".into(), json!(true));
        }
        roles.insert(role.nom().into(), Value::Object(place));
        // (Ce qu'il ne prend pas d'autre, le Studio le dit d'après `count`.)
        if !images {
            hors.insert(role.nom().into(), json!(DE_L_ORDINATEUR));
        }
    }
    let secondes = if modele.is_some_and(|modele| modele.media == Media::Image) {
        None
    } else {
        secondes_de(usage.and_then(|usage| usage.durees.as_ref()))
    };
    let formats: Vec<String> = usage
        .and_then(|usage| usage.formats.as_ref())
        .map(|formats| {
            formats
                .iter()
                .filter(|format| FORMATS.contains(&format.as_str()))
                .cloned()
                .collect()
        })
        .unwrap_or_default();
    let prix = match (route, modele) {
        (Some(_), Some(modele)) => prix_de(modele, verbe, secondes.as_deref(), &formats),
        (Some(_) | None, _) => None,
    };
    let standard = prix
        .as_ref()
        .and_then(|prix| prix.get("standard"))
        .filter(|standard| !standard.is_null())
        .cloned()
        .or_else(|| {
            secondes.as_ref().map(|secondes| {
                if secondes.contains(&5.0) {
                    json!(5)
                } else {
                    secondes.first().map_or(Value::Null, |premiere| nombre(*premiere))
                }
            })
        })
        .unwrap_or(Value::Null);
    // Pas proposable : sans compte qui le donne, sans prix publié avant (grisé, sa raison).
    let indisponible = if !entree.pret {
        if !entree.raison.is_empty() {
            entree.raison.clone()
        } else {
            entree
                .libelle_prix
                .clone()
                .filter(|libelle| !libelle.is_empty())
                .unwrap_or_else(|| "Indisponible.".into())
        }
    } else if route.is_none() {
        format!("Aucun compte qui crée ne donne {}.", entree.nom)
    } else if prix.is_none() {
        format!(
            "Le prix de {} n’est pas publié avant la création : Axolithe ne le propose pas.",
            entree.nom
        )
    } else {
        String::new()
    };
    let apart: Vec<Value> = usage
        .map(|usage| {
            usage
                .apart
                .iter()
                .map(|groupe| json!(groupe.iter().map(|role| role.nom()).collect::<Vec<_>>()))
                .collect()
        })
        .unwrap_or_default();
    let mut sienne = Map::new();
    sienne.insert("id".into(), json!(entree.id));
    sienne.insert("name".into(), json!(entree.nom));
    sienne.insert("description".into(), json!(entree.description));
    sienne.insert("media".into(), json!(entree.media.nom()));
    sienne.insert("verb".into(), json!(verbe.nom()));
    if !indisponible.is_empty() {
        sienne.insert("unavailable".into(), json!(indisponible));
    }
    // Un LoRA n'est jamais d'un modèle cloud : une famille à lui seul.
    sienne.insert("family".into(), json!(entree.id));
    for (cle, valeur) in [
        ("does", json!("")),
        ("for", json!("")),
        ("styled", json!(false)),
        ("layout", json!(false)),
        ("direct", json!(false)),
        ("assistantSize", json!(false)),
        ("stages", json!(false)),
        ("seeded", json!(false)),
    ] {
        sienne.insert(cle.into(), valeur);
    }
    sienne.insert("roles".into(), Value::Object(roles));
    sienne.insert("inputs".into(), json!({}));
    if apart.len() > 1 {
        sienne.insert("exclusive".into(), Value::Array(apart.clone()));
    }
    if let Some(secondes) = &secondes {
        sienne.insert(
            "lengths".into(),
            json!({ "seconds": secondes.iter().map(|seconde| nombre(*seconde)).collect::<Vec<_>>(), "standard": standard }),
        );
    }
    sienne.insert("loras".into(), json!([]));
    sienne.insert("settings".into(), json!([]));
    let mut cloud = Map::new();
    cloud.insert("where".into(), json!("CLOUD"));
    cloud.insert(
        "account".into(),
        route.map_or(Value::Null, |route| json!(route.compte.id())),
    );
    cloud.insert(
        "accountName".into(),
        json!(route.map_or("", |route| route.compte.nom())),
    );
    cloud.insert("maker".into(), json!(entree.fabricant));
    cloud.insert("formats".into(), json!(formats));
    // La résolution qui part (720p quand il la fait), celle de son prix : montrée grisée dans le Studio.
    cloud.insert(
        "resolution".into(),
        prix.as_ref()
            .and_then(|prix| prix.get("resolution"))
            .cloned()
            .unwrap_or(Value::Null),
    );
    cloud.insert("off".into(), Value::Object(hors));
    cloud.insert("apart".into(), Value::Array(apart));
    cloud.insert("limits".into(), json!(entree.limites));
    cloud.insert("realPeople".into(), json!(entree.vraies_personnes));
    if let Some(prix) = prix {
        cloud.insert("prices".into(), prix);
    }
    sienne.insert("cloud".into(), Value::Object(cloud));
    Value::Object(sienne)
}

impl Distant {
    /// Les modèles cloud du Studio, par verbe, et le modèle par défaut de chaque verbe quand l'utilisateur a choisi un
    /// modèle cloud : `{ tools: { verbe: [..] }, first: { verbe: id }, later, awaited: { verbe: id } }` (`awaited` : ceux dont le
    /// catalogue se lit encore, `later`). Rien sans compte qui crée.
    pub async fn studio(self: &Arc<Self>, choix: &Choix) -> Result<Option<Value>, Probleme> {
        if !self.cree().await? {
            return Ok(None);
        }
        let modeles = self.modeles(&choix.ajoutes, false).await?;
        let plus_tard = !tenir(&self.etat).lectures.is_empty();
        let mut entrees = table::entrees(&modeles, Some(&choix.ajoutes), &choix.proposes);
        Distant::prix_de_tout(&mut entrees);
        let mut outils: Vec<(Verbe, Vec<Value>)> = Vec::new();
        for entree in &entrees {
            let route = self.route_de(entree).await?;
            let modele = route.as_ref().and_then(|route| {
                modeles
                    .iter()
                    .find(|modele| modele.compte == route.compte && modele.modele == route.modele)
            });
            for (verbe, _) in &entree.usages {
                if !VERBES.contains(verbe) {
                    continue;
                }
                let sienne = entree_du_studio(entree, *verbe, route.as_ref(), modele);
                match outils.iter_mut().find(|(sien, _)| sien == verbe) {
                    Some((_, liste)) => liste.push(sienne),
                    None => outils.push((*verbe, vec![sienne])),
                }
            }
        }
        // Le défaut d'un verbe : l'usage sans entrée exigée, comme pour un modèle local.
        let mut premiers = Map::new();
        for (verbe, liste) in &outils {
            let usage = [
                UsagePage::Image,
                UsagePage::Video,
                UsagePage::Musique,
                UsagePage::Bruitages,
            ]
            .into_iter()
            .find(|usage| usage.verbe() == *verbe && vrai(choix.defauts.get(usage.id())));
            let Some(id) = usage.and_then(|usage| choix.defauts.get(usage.id())) else {
                continue;
            };
            if liste
                .iter()
                .any(|sienne| sienne.get("id") == Some(id) && sienne.get("unavailable").is_none())
            {
                premiers.insert(verbe.nom().into(), id.clone());
            }
        }
        // Un catalogue se lit encore : ce qui en manque, pour que la page n'en prenne pas un autre à sa place.
        let mut attendus = Map::new();
        let mut vus = Vec::new();
        for usage in [
            UsagePage::Image,
            UsagePage::Video,
            UsagePage::Musique,
            UsagePage::Bruitages,
        ] {
            let verbe = usage.verbe();
            let id = choix.defauts.get(usage.id()).filter(|id| vrai(Some(id)));
            let Some(id) = id.filter(|_| plus_tard && !vus.contains(&verbe)) else {
                continue;
            };
            vus.push(verbe);
            let mut siens = outils
                .iter()
                .filter(|(sien, _)| *sien == verbe)
                .flat_map(|(_, liste)| liste);
            if !siens.any(|sienne| sienne.get("id") == Some(id)) {
                attendus.insert(verbe.nom().into(), id.clone());
            }
        }
        Ok(Some(json!({
            "tools": outils.into_iter().map(|(verbe, liste)| (verbe.nom().to_owned(), Value::Array(liste))).collect::<Map<_, _>>(),
            "first": premiers,
            "later": plus_tard,
            "awaited": attendus,
        })))
    }
}

/// Les outils du Studio avec ses modèles cloud : après ceux de cet ordinateur, sauf le défaut cloud d'un verbe, en
/// tête. Sans rien de cloud : les outils tels quels.
pub fn avec_le_cloud(outils: Map<String, Value>, cloud: Option<&Value>) -> Map<String, Value> {
    let Some(cloud) = cloud else {
        return outils;
    };
    let mut reunis = outils;
    for (verbe, liste) in cloud.get("tools").and_then(Value::as_object).into_iter().flatten() {
        let premier = cloud.pointer(&format!("/first/{verbe}"));
        let liste = liste.as_array().cloned().unwrap_or_default();
        let (tete, reste): (Vec<Value>, Vec<Value>) = liste
            .into_iter()
            .partition(|sienne| premier.is_some() && sienne.get("id") == premier);
        let siens = reunis.get(verbe).and_then(Value::as_array).cloned().unwrap_or_default();
        reunis.insert(
            verbe.clone(),
            Value::Array(tete.into_iter().chain(siens).chain(reste).collect()),
        );
    }
    reunis
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_secondes_d_un_modele() {
        let durees = |min, max, liste: Option<Vec<f64>>| Durees { min, max, liste };
        assert_eq!(secondes_de(Some(&durees(4.0, 15.0, None))).unwrap().len(), 12);
        assert_eq!(secondes_de(Some(&durees(4.5, 5.5, None))), Some(vec![5.0]));
        assert_eq!(secondes_de(Some(&durees(5.2, 5.8, None))), None);
        assert_eq!(
            secondes_de(Some(&durees(0.0, 0.0, Some(vec![8.0, 4.0])))),
            Some(vec![4.0, 8.0])
        );
        assert_eq!(secondes_de(None), None);
    }

    #[test]
    fn le_defaut_cloud_en_tete_puis_les_modeles_d_ici() {
        let outils = Map::from_iter([("create_video".to_owned(), json!([{ "id": "ltx" }]))]);
        let cloud = json!({
            "tools": { "create_video": [{ "id": "cloud:a" }, { "id": "cloud:b" }], "create_audio": [{ "id": "cloud:c" }] },
            "first": { "create_video": "cloud:b" },
        });
        let reunis = avec_le_cloud(outils.clone(), Some(&cloud));
        assert_eq!(
            reunis["create_video"],
            json!([{ "id": "cloud:b" }, { "id": "ltx" }, { "id": "cloud:a" }])
        );
        assert_eq!(reunis["create_audio"], json!([{ "id": "cloud:c" }]));
        assert_eq!(avec_le_cloud(outils.clone(), None), outils);
    }
}
