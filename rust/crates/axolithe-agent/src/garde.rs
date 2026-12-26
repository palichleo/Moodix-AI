//! Le garde-fou (lib/model-guard.mjs) : une demande qui donne une entrée que le modèle ne prend pas n'est jamais
//! proposée avec ce modèle ; elle passe par un modèle qui sait le faire, et la carte le dit ; sans aucun, rien n'est
//! proposé et Axolithe dit pourquoi. Les modèles sont les entrées de la table (`table.rs`), en JSON.

use serde_json::{Map, Value};

use crate::table::{ROLE_WORDS, mot_du_role};
use crate::valeur::{champ, liste, texte, vaut, vrai};

/// Ce qu'une demande donne, par rôle du verbe : chaque source avec son `media` (`givenOf`, résolu par l'appelant).
pub type Donnees = [(String, Vec<Map<String, Value>>)];

/// Les sources données pour un rôle.
pub fn donnees_du_role<'a>(donnees: &'a Donnees, role: &str) -> &'a [Map<String, Value>] {
    donnees
        .iter()
        .find(|(sien, _)| sien == role)
        .map_or(&[], |(_, sources)| sources.as_slice())
}

/// Ce qu'un modèle fait de ce qui est donné pour un verbe (`check`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Verdict {
    pub ok: bool,
    /// Chaque refus : le rôle (aucun : le modèle entier) et pourquoi.
    pub refuses: Vec<(Option<String>, String)>,
    pub manquants: Vec<String>,
    /// La phrase en français, '' quand tout va.
    pub dit: String,
}

fn mots(role: &str) -> String {
    mot_du_role(&ROLE_WORDS, role).unwrap_or(role).to_string()
}

/// `check(entry, verb, given)`.
pub fn verifier(entree: &Value, verbe: &str, donnees: &Donnees) -> Verdict {
    let usage = champ(champ(Some(entree), "uses"), verbe).filter(|u| vrai(Some(u)));
    let nom = texte(Some(entree), "name");
    let Some(usage) = usage else {
        let pourquoi = format!("{} ne fait pas cela", nom.unwrap_or("Ce modèle"));
        return Verdict {
            ok: false,
            refuses: vec![(None, pourquoi.clone())],
            manquants: Vec::new(),
            dit: pourquoi,
        };
    };
    let mut refuses: Vec<(Option<String>, String)> = Vec::new();
    for (role, sources) in donnees {
        if sources.is_empty() {
            continue;
        }
        let place = champ(champ(Some(usage), "roles"), role)
            .and_then(Value::as_f64)
            .unwrap_or(0.0);
        let dits = mots(role);
        if place == 0.0 {
            refuses.push((Some(role.clone()), format!("ne prend pas {dits}")));
            continue;
        }
        if sources.len() as f64 > place {
            let compte = if place > 1.0 {
                format!("{} {dits}", crate::json::nombre_js(place))
            } else {
                dits.clone()
            };
            refuses.push((
                Some(role.clone()),
                format!("prend {compte} au plus, pas {}", sources.len()),
            ));
        }
        let sortes = liste(champ(Some(usage), "media"), role);
        let etrange = if sortes.is_empty() {
            None
        } else {
            sources.iter().find(|source| {
                let media = source.get("media");
                !sortes.iter().any(|sorte| Some(sorte) == media)
            })
        };
        if let Some(etrange) = etrange {
            let quoi = if etrange.get("media").and_then(Value::as_str) == Some("video") {
                "vidéo"
            } else {
                "son"
            };
            refuses.push((Some(role.clone()), format!("ne prend pas de {quoi} à cette place")));
        }
        if vaut(Some(entree), "where", "cloud") {
            for sorte in ["video", "audio"] {
                let donne = sources
                    .iter()
                    .any(|source| source.get("media").and_then(Value::as_str) == Some(sorte));
                if donne && champ(champ(Some(usage), "fromComputer"), sorte) == Some(&Value::Bool(false)) {
                    let quoi = if sorte == "video" { "une vidéo" } else { "un son" };
                    refuses.push((
                        Some(role.clone()),
                        format!("ne peut pas recevoir {quoi} de cet ordinateur"),
                    ));
                }
            }
        }
    }
    let remplis: Vec<Vec<String>> = liste(Some(usage), "apart")
        .iter()
        .map(|groupe| {
            groupe
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect::<Vec<_>>()
        })
        .filter(|groupe| groupe.iter().any(|role| !donnees_du_role(donnees, role).is_empty()))
        .collect();
    if remplis.len() > 1 {
        let ensemble = remplis
            .iter()
            .map(|groupe| {
                groupe
                    .iter()
                    .filter(|role| !donnees_du_role(donnees, role).is_empty())
                    .map(|role| mot_du_role(&ROLE_WORDS, role).unwrap_or_default().to_string())
                    .collect::<Vec<_>>()
                    .join(" et ")
            })
            .collect::<Vec<_>>()
            .join(" avec ");
        refuses.push((None, format!("ne prend pas {ensemble}")));
    }
    let manquants: Vec<String> = liste(Some(usage), "needs")
        .iter()
        .filter_map(Value::as_str)
        .filter(|role| donnees_du_role(donnees, role).is_empty())
        .map(str::to_string)
        .collect();
    let mut parties: Vec<String> = refuses.iter().map(|(_, pourquoi)| pourquoi.clone()).collect();
    parties.extend(manquants.iter().map(|role| format!("il lui faut {}", mots(role))));
    let dit = if parties.is_empty() {
        String::new()
    } else {
        format!(
            "{} {}",
            crate::valeur::dit(champ(Some(entree), "name")),
            parties.join(", ")
        )
    };
    Verdict {
        ok: refuses.is_empty() && manquants.is_empty(),
        refuses,
        manquants,
        dit,
    }
}

/// Les modèles qui savent faire ce qui est demandé, du plus naturel au moins (`alternatives`).
pub fn autres<'a>(
    entrees: &'a [Value],
    verbe: &str,
    donnees: &Donnees,
    exclus: &[&str],
    premier: Option<&str>,
) -> Vec<&'a Value> {
    let mut trouves: Vec<&Value> = entrees
        .iter()
        .filter(|entree| {
            !texte(Some(entree), "id").is_some_and(|id| exclus.contains(&id))
                && vrai(champ(Some(entree), "ready"))
                && vrai(champ(Some(entree), "offered"))
                && verifier(entree, verbe, donnees).ok
        })
        .collect();
    let rang = |entree: &Value| {
        [
            f64::from(u8::from(vaut(Some(entree), "where", "local"))),
            f64::from(u8::from(premier.is_some() && texte(Some(entree), "id") == premier)),
            crate::valeur::defini(Some(entree), "preference")
                .and_then(Value::as_f64)
                .unwrap_or(0.0),
        ]
    };
    trouves.sort_by(|a, b| {
        let (x, y) = (rang(a), rang(b));
        x.iter()
            .zip(y.iter())
            .find(|(u, v)| u != v)
            .map_or(std::cmp::Ordering::Equal, |(u, v)| {
                v.partial_cmp(u).unwrap_or(std::cmp::Ordering::Equal)
            })
    });
    trouves
}

/// La note de la carte : pourquoi un modèle a été laissé, et par lequel la proposition passe (`rerouteNote`).
pub fn note_detour(refus: &Verdict, autre: &Value) -> String {
    let cloud = if vaut(Some(autre), "where", "cloud") {
        " (CLOUD)"
    } else {
        ""
    };
    format!(
        "{} : la proposition passe par {}{cloud}.",
        refus.dit,
        crate::valeur::dit(champ(Some(autre), "name"))
    )
}

/// Ce qu'Axolithe dit quand aucun modèle ne sait faire ce qui est demandé (`nobodyNote`).
pub fn note_personne(refus: &Verdict) -> String {
    format!(
        "{}, et aucun autre modèle prêt ne le fait avec ce qui est donné : rien n’est proposé. Retirez l’entrée en trop, ou choisissez un autre modèle.",
        refus.dit
    )
}
