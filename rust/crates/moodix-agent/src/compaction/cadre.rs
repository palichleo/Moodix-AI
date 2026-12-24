//! Le cadre d'un résumé : ce que Moodix recopie lui-même du début de la conversation, sans le demander au modèle,
//! donc sans erreur possible. Les messages de l'utilisateur mot pour mot (s'ils dépassent leur part, le premier et
//! les plus récents restent entiers, ceux du milieu sont raccourcis avec une marque), le plan en cours, les fichiers
//! lus et changés, les prises créées, les derniers appels. Le texte du modèle (`resume`) s'y ajoute quand il en a
//! écrit un ; sans lui, le cadre seul est le secours.

use serde_json::Value;

use moodix_store::allege::Allege;
use moodix_store::taches::{Etat, Tache};

use super::groupes::de_l_utilisateur;
use super::groupes::{appels, chemin};
use super::niveau_un::{ECRIRE, LIRE};

/// Ce qu'un message du milieu garde quand les messages de l'utilisateur dépassent leur part (en octets).
const MILIEU: usize = 300;
/// Les derniers appels recopiés.
const APPELS: usize = 20;
/// Ce qu'un appel recopié garde de ses arguments (en octets).
const ARGUMENTS: usize = 160;

/// Le début d'un texte, coupé entre deux caractères.
fn debut(texte: &str, octets: usize) -> &str {
    let mut fin = octets.min(texte.len());
    while !texte.is_char_boundary(fin) {
        fin -= 1;
    }
    &texte[..fin]
}

/// Le texte d'un message de l'utilisateur (ses parties texte).
fn mots(message: &Value) -> String {
    match message.get("content") {
        Some(Value::String(texte)) => texte.clone(),
        Some(Value::Array(parties)) => parties
            .iter()
            .filter_map(|p| p.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

/// Les messages de l'utilisateur, numérotés ; `part` : leur taille au plus (en octets).
fn messages_de_l_utilisateur(messages: &[Value], part: usize) -> String {
    let ecrits: Vec<String> = messages.iter().filter(|m| de_l_utilisateur(m)).map(mots).collect();
    let total: usize = ecrits.iter().map(String::len).sum();
    let dernier = ecrits.len().saturating_sub(1);
    // Trop long : le premier et les plus récents entiers, tant qu'ils tiennent ; ceux du milieu raccourcis.
    let mut entiers = vec![total <= part; ecrits.len()];
    if total > part {
        let mut reste = part;
        for rang in std::iter::once(0).chain((1..ecrits.len()).rev()) {
            let taille = ecrits[rang].len();
            if rang == 0 || rang == dernier || taille <= reste {
                entiers[rang] = true;
                reste = reste.saturating_sub(taille);
            } else {
                break;
            }
        }
    }
    ecrits
        .iter()
        .zip(entiers)
        .enumerate()
        .map(|(rang, (texte, entier))| {
            if entier || texte.len() <= MILIEU {
                format!("{}. {texte}", rang + 1)
            } else {
                format!("{}. {} […]", rang + 1, debut(texte, MILIEU).trim_end())
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Les fichiers lus et changés, chacun une fois, dans l'ordre.
fn fichiers(messages: &[Value]) -> String {
    let mut lus: Vec<String> = Vec::new();
    let mut changes: Vec<String> = Vec::new();
    for appel in appels(messages) {
        let Some(nom) = appel.texte("path").map(chemin).filter(|c| !c.is_empty()) else {
            continue;
        };
        let liste = if appel.nom == LIRE {
            &mut lus
        } else if ECRIRE.contains(&appel.nom.as_str()) && appel.reussi(messages) {
            &mut changes
        } else {
            continue;
        };
        if !liste.contains(&nom) {
            liste.push(nom);
        }
    }
    let mut lignes = Vec::new();
    if !lus.is_empty() {
        lignes.push(format!("- Read: {}", lus.join(", ")));
    }
    if !changes.is_empty() {
        lignes.push(format!("- Changed: {}", changes.join(", ")));
    }
    lignes.join("\n")
}

/// Les prises créées : l'outil, les numéros de prise de son résultat.
fn prises(messages: &[Value]) -> String {
    appels(messages)
        .iter()
        .filter(|appel| appel.nom.starts_with("create_"))
        .filter_map(|appel| {
            let resultat = messages.get(appel.resultat?)?.get("content")?.as_str()?;
            let lu = crate::json::lire(resultat)?;
            let numeros: Vec<String> = lu.get("takes")?.as_array()?.iter().map(Value::to_string).collect();
            (!numeros.is_empty()).then(|| format!("- {}: takes {}", appel.nom, numeros.join(", ")))
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Les derniers appels, sur une ligne chacun.
fn derniers_appels(messages: &[Value]) -> String {
    let tous = appels(messages);
    tous[tous.len().saturating_sub(APPELS)..]
        .iter()
        .map(|appel| {
            let arguments = appel.arguments.to_string();
            let coupe = debut(&arguments, ARGUMENTS);
            let suite = if coupe.len() < arguments.len() { "…" } else { "" };
            format!("- {} {coupe}{suite}", appel.nom)
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn plan(taches: &[Tache]) -> String {
    taches
        .iter()
        .map(|tache| {
            let case = match tache.etat {
                Etat::Faite => "[x]",
                Etat::EnCours => "[>]",
                Etat::AFaire => "[ ]",
            };
            format!("- {case} {}", tache.texte)
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Ce que le modèle avait écrit dans le dernier résumé posé parmi `tete` (la fin de son bloc) : un résumé de plus qui rate le
/// garde, sinon l'objectif et les décisions qu'il disait partaient avec lui.
pub fn resume_d_avant(tete: &[Value]) -> Option<String> {
    let bloc = tete.iter().rev().find_map(|message| Allege::de(message).resume)?;
    let (_, texte) = bloc.rsplit_once("\n\n## Summary\n")?;
    Some(
        texte
            .trim_end()
            .trim_end_matches("</conversation-summary>")
            .trim()
            .to_owned(),
    )
}

/// Le bloc qui remplace, pour le modèle, les messages `tete` : le cadre, et le texte du modèle s'il en a écrit un.
/// `part` : la taille au plus des messages de l'utilisateur (en octets).
pub fn bloc(tete: &[Value], taches: &[Tache], resume: Option<&str>, part: usize) -> String {
    let sections = [
        ("User messages, word for word", messages_de_l_utilisateur(tete, part)),
        ("Current plan", plan(taches)),
        ("Files", fichiers(tete)),
        ("Takes created", prises(tete)),
        ("Last tool calls", derniers_appels(tete)),
        ("Summary", resume.map(str::trim).unwrap_or_default().to_string()),
    ];
    let corps: Vec<String> = sections
        .iter()
        .filter(|(_, texte)| !texte.is_empty())
        .map(|(titre, texte)| format!("## {titre}\n{texte}"))
        .collect();
    format!(
        "<conversation-summary>\nThe earlier part of this conversation was replaced by this summary to save context. It is not a new request.\n\n{}\n</conversation-summary>",
        corps.join("\n\n")
    )
}

#[cfg(test)]
mod essais;
