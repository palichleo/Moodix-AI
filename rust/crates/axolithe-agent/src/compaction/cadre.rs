//! Le cadre d'un résumé : ce qu'Axolithe recopie lui-même du début de la conversation, sans le demander au modèle,
//! donc sans erreur possible. Les messages de l'utilisateur mot pour mot (s'ils dépassent leur part, le premier et
//! les plus récents restent entiers, ceux du milieu sont raccourcis puis comptés, avec une marque ; celui qui attend sa
//! réponse est toujours entier), le plan en cours, les fichiers lus et changés, les prises créées, les derniers appels. Chaque liste
//! a sa place : une conversation dix fois plus longue ne fait pas un cadre plus long. Le texte du modèle (`resume`) s'y
//! ajoute quand il en a écrit un ; sans lui, le cadre seul est le secours.

use std::collections::HashSet;

use serde_json::Value;

use axolithe_store::allege::Allege;
use axolithe_store::taches::{Etat, Tache};

use super::groupes::de_l_utilisateur;
use super::groupes::{appels, chemin};
use super::niveau_un::{ECRIRE, LIRE};

/// La plus grande part des messages de l'utilisateur (en octets) : le cadre entier tient alors dans `allege::RESUME_MAX`.
pub const PART_MAX: usize = axolithe_store::messages::TEXTE_MAX / 2;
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

/// Un message numéroté, à `octets` au plus ; coupé, il porte sa marque.
fn numerote(rang: usize, texte: &str, octets: usize) -> String {
    if texte.len() <= octets {
        format!("{}. {texte}", rang + 1)
    } else {
        format!("{}. {} […]", rang + 1, debut(texte, octets).trim_end())
    }
}

/// Les messages de l'utilisateur, numérotés ; `part` : la taille au plus de ceux qui restent entiers (en octets) ;
/// `attend` : le dernier attend sa réponse, il est entier quelle que soit sa taille.
fn messages_de_l_utilisateur(messages: &[Value], part: usize, attend: bool) -> String {
    let mut ecrits: Vec<String> = messages.iter().filter(|m| de_l_utilisateur(m)).map(mots).collect();
    let demande = if attend { ecrits.pop() } else { None };
    let mut lignes: Vec<String> = demande
        .iter()
        .map(|mots| numerote(ecrits.len(), mots, usize::MAX))
        .collect();
    let mut reste = part.saturating_sub(demande.map_or(0, |mots| mots.len()));
    // Le premier dit l'objectif : entier s'il tient, sinon son début.
    let premier = (!ecrits.is_empty()).then(|| {
        let octets = if ecrits[0].len() <= reste {
            reste
        } else {
            (reste / 2).max(MILIEU)
        };
        reste = reste.saturating_sub(octets.min(ecrits[0].len()));
        numerote(0, &ecrits[0], octets)
    });
    // Les autres, du plus récent au plus ancien : entiers tant qu'ils tiennent, puis leur début, dans une part et demie de
    // plus, puis comptés.
    let mut courts = part + part / 2;
    let mut entiers = true;
    for rang in (1..ecrits.len()).rev() {
        let texte = &ecrits[rang];
        entiers &= texte.len() <= reste;
        if entiers {
            reste -= texte.len();
            lignes.push(numerote(rang, texte, usize::MAX));
            continue;
        }
        let ligne = numerote(rang, texte, MILIEU);
        if ligne.len() > courts {
            lignes.push(if rang > 1 {
                format!("2-{}. […]", rang + 1)
            } else {
                "2. […]".into()
            });
            break;
        }
        courts -= ligne.len();
        lignes.push(ligne);
    }
    lignes.extend(premier);
    lignes.reverse();
    lignes.join("\n")
}

/// Les derniers éléments d'une liste qui tiennent dans `octets` ; ceux d'avant laissés, une marque le dit.
fn les_derniers(liste: &[String], entre: &str, octets: usize) -> String {
    let mut place = octets;
    let gardes = liste.iter().rev().take_while(|element| {
        let tient = element.len() + entre.len() <= place;
        place = place.saturating_sub(element.len() + entre.len());
        tient
    });
    let debut = liste.len() - gardes.count();
    let suite = liste[debut..].join(entre);
    if debut == 0 {
        suite
    } else {
        format!("…{entre}{suite}")
    }
}

/// Les fichiers lus et changés, chacun une fois, dans l'ordre ; `octets` : la taille au plus de chaque liste.
fn fichiers(messages: &[Value], octets: usize) -> String {
    let mut lus: Vec<String> = Vec::new();
    let mut changes: Vec<String> = Vec::new();
    let mut vus: HashSet<(bool, String)> = HashSet::new();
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
        if vus.insert((appel.nom == LIRE, nom.clone())) {
            liste.push(nom);
        }
    }
    let mut lignes = Vec::new();
    if !lus.is_empty() {
        lignes.push(format!("- Read: {}", les_derniers(&lus, ", ", octets)));
    }
    if !changes.is_empty() {
        lignes.push(format!("- Changed: {}", les_derniers(&changes, ", ", octets)));
    }
    lignes.join("\n")
}

/// Les prises créées : l'outil, les numéros de prise de son résultat ; `octets` : leur taille au plus.
fn prises(messages: &[Value], octets: usize) -> String {
    let faites: Vec<String> = appels(messages)
        .iter()
        .filter(|appel| appel.nom.starts_with("create_"))
        .filter_map(|appel| {
            let resultat = messages.get(appel.resultat?)?.get("content")?.as_str()?;
            let lu = crate::json::lire(resultat)?;
            let numeros: Vec<String> = lu.get("takes")?.as_array()?.iter().map(Value::to_string).collect();
            (!numeros.is_empty()).then(|| format!("- {}: takes {}", appel.nom, numeros.join(", ")))
        })
        .collect();
    les_derniers(&faites, "\n", octets)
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
/// `part` : la taille au plus des messages de l'utilisateur (en octets), et la mesure des autres listes ; `attend` : aucun
/// message de l'utilisateur ne suit `tete`, dont le dernier attend sa réponse.
pub fn bloc(tete: &[Value], taches: &[Tache], resume: Option<&str>, part: usize, attend: bool) -> String {
    let sections = [
        (
            "User messages, word for word",
            messages_de_l_utilisateur(tete, part, attend),
        ),
        ("Current plan", plan(taches)),
        ("Files", fichiers(tete, part / 4)),
        ("Takes created", prises(tete, part / 4)),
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
