//! Ce que dit le bloc « Compact » d'un allègement : sa ligne (« 118 k → 31 k »), ce qui a été gardé et ce qui a été
//! retiré, une ligne chacun, avec des comptes et des noms réels (les phrases sont dans `fr.toml`). Rien d'inventé :
//! sans taille d'après, la ligne ne dit que celle d'avant.

use serde_json::Value;

use axolithe_agent::compaction::alleger::Allegement;
use axolithe_agent::compaction::groupes::{appels, chemin, de_l_utilisateur};
use axolithe_agent::compaction::niveau_quatre::dernier_resume;
use axolithe_agent::compaction::niveau_un::ECRIRE;
use axolithe_core::{Code, textes};
use axolithe_store::allege::Allege;

/// Les fichiers modifiés nommés, au plus.
const FICHIERS_MAX: usize = 4;

/// « 118 k » : des jetons en milliers.
pub fn milliers(jetons: u64) -> String {
    format!("{} k", jetons.div_ceil(1_000))
}

/// La ligne de l'étape : « 118 k → 31 k » ; la taille d'après inconnue (un résumé qui s'écrit), « 118 k ».
pub fn ligne(avant: u64, apres: Option<u64>) -> String {
    match apres {
        Some(apres) => textes::texte(
            Code::CompactionEtape,
            &[("avant", milliers(avant)), ("apres", milliers(apres))],
        ),
        None => milliers(avant),
    }
}

fn compte(code: Code, n: usize) -> Option<String> {
    (n > 0).then(|| {
        textes::texte(
            code,
            &[("n", n.to_string()), ("s", if n > 1 { "s" } else { "" }.to_string())],
        )
    })
}

/// Ce qui a été retiré, par niveau.
pub fn retires(fait: &Allegement) -> Vec<String> {
    [
        compte(Code::CompactionResultats, fait.resultats),
        compte(Code::CompactionLectures, fait.lectures),
        compte(Code::CompactionImages, fait.images),
        compte(Code::CompactionReflexions, fait.reflexions),
        fait.resume.then(|| textes::texte(Code::CompactionResume, &[])),
    ]
    .into_iter()
    .flatten()
    .collect()
}

/// Une rubrique du résumé du modèle, dite en français ; rien pour une rubrique inconnue.
fn rubrique(titre: &str, premiere: &str) -> Option<String> {
    let avec = |code: Code| {
        if premiere.is_empty() {
            None
        } else {
            Some(textes::texte(code, &[("texte", premiere.to_string())]))
        }
    };
    match titre.to_lowercase().as_str() {
        "goal" => avec(Code::CompactRubriqueObjectif),
        "findings" => Some(textes::texte(Code::CompactRubriqueAppris, &[])),
        "decisions" => Some(textes::texte(Code::CompactRubriqueDecisions, &[])),
        "attempts and errors" => Some(textes::texte(Code::CompactRubriqueEssais, &[])),
        "state" => Some(textes::texte(Code::CompactRubriqueEtat, &[])),
        "next step" => avec(Code::CompactRubriqueSuite),
        _ => None,
    }
}

/// Les fichiers modifiés avec succès dans `messages`, nommés : « a.rs, b.rs et c.rs ».
fn fichiers_modifies(messages: &[Value]) -> Option<String> {
    let mut noms: Vec<String> = Vec::new();
    for appel in appels(messages) {
        if ECRIRE.contains(&appel.nom.as_str())
            && appel.reussi(messages)
            && let Some(nom) = appel.texte("path").map(chemin).filter(|n| !n.is_empty())
            && !noms.contains(&nom)
        {
            noms.push(nom);
        }
    }
    let reste = noms.len().saturating_sub(FICHIERS_MAX);
    noms.truncate(FICHIERS_MAX);
    if reste > 0 {
        noms.push("…".into());
    }
    match noms.split_last()? {
        (dernier, []) => Some(dernier.clone()),
        (dernier, avant) => Some(format!("{} et {dernier}", avant.join(", "))),
    }
}

/// Ce qui a été gardé : vos messages, le plan ou l'étape en cours, les résultats d'outils restés entiers ; pour un
/// résumé, les fichiers modifiés et les rubriques que le modèle a écrites (l'objectif en premier).
pub fn gardes(messages: &[Value], plan: bool, rubriques: &[(String, String)]) -> Vec<String> {
    let ecrits = messages.iter().filter(|m| de_l_utilisateur(m)).count();
    let suite = dernier_resume(messages).unwrap_or(0);
    let resultats = messages[suite..]
        .iter()
        .filter(|m| m.get("role").and_then(Value::as_str) == Some("tool") && Allege::de(m).texte.is_none())
        .count();
    let mut gardes: Vec<String> = rubriques
        .iter()
        .filter(|(titre, _)| titre.eq_ignore_ascii_case("goal"))
        .filter_map(|(titre, premiere)| rubrique(titre, premiere))
        .collect();
    match ecrits {
        0 => {}
        1 => gardes.push(textes::texte(Code::CompactGardeMessage, &[])),
        n => gardes.push(textes::texte(
            Code::CompactGardeMessages,
            &[("n", n.to_string()), ("s", "s".into())],
        )),
    }
    gardes.push(textes::texte(
        if plan {
            Code::CompactGardePlan
        } else {
            Code::CompactGardeEtape
        },
        &[],
    ));
    if suite > 0
        && let Some(noms) = fichiers_modifies(&messages[..suite])
    {
        gardes.push(textes::texte(Code::CompactGardeFichiers, &[("noms", noms)]));
    }
    match resultats {
        0 => {}
        1 => gardes.push(textes::texte(Code::CompactGardeResultat, &[])),
        n => gardes.push(textes::texte(Code::CompactGardeResultats, &[("n", n.to_string())])),
    }
    gardes.extend(
        rubriques
            .iter()
            .filter(|(titre, _)| !titre.eq_ignore_ascii_case("goal"))
            .filter_map(|(titre, premiere)| rubrique(titre, premiere)),
    );
    gardes
}

#[cfg(test)]
mod essais;
