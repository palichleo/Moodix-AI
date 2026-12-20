//! Le niveau 1 de l'allègement : ce qui ne fait rien perdre au modèle, appliqué en entier à chaque allègement.
//! - Une lecture de fichier qu'une lecture plus récente du même chemin couvre (la même plage de lignes ou plus large,
//!   et au moins aussi longue) : la plus ancienne part.
//! - La lecture d'un fichier que le modèle a ensuite écrit ou modifié avec succès : elle est périmée.
//! - Une image lue par le modèle dans un passage d'avant : il l'a déjà vue, son nom reste.
//!
//! Jamais touchés : les arguments des appels (une écriture garde son contenu), les messages de l'utilisateur, le
//! passage en cours, ce qui est déjà allégé.

use serde_json::Value;

use moodix_store::allege::Allege;

use super::groupes::{Appel, appels, chemin};
use crate::valeur::role_est;

/// La lecture d'un fichier, au sens de l'outil `read` : ses lignes de `offset` (1 par défaut) à `offset + limit`.
pub const LIRE: &str = "read";
/// Les outils qui changent un fichier.
pub const ECRIRE: [&str; 2] = ["write", "edit"];
/// Le plus de lignes qu'une lecture rend (l'outil `read`).
const LIGNES_MAX: u64 = 2_000;

/// Ce que le niveau 1 retire.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Niveau1 {
    pub marques: Vec<(usize, Allege)>,
    /// Les lectures retirées (couvertes ou périmées).
    pub lectures: usize,
    /// Les images lues retirées.
    pub images: usize,
}

fn plage(appel: &Appel) -> (u64, u64) {
    let nombre = |cle: &str| appel.arguments.get(cle).and_then(Value::as_u64);
    let debut = nombre("offset").unwrap_or(1).max(1);
    let lignes = nombre("limit").unwrap_or(LIGNES_MAX).clamp(1, LIGNES_MAX);
    (debut, debut + lignes)
}

fn longueur(messages: &[Value], rang: Option<usize>) -> usize {
    rang.and_then(|r| messages.get(r))
        .and_then(|m| m.get("content"))
        .and_then(Value::as_str)
        .map_or(0, str::len)
}

fn libre(messages: &[Value], rang: usize, protege: usize) -> bool {
    rang < protege && Allege::de(&messages[rang]).texte.is_none()
}

/// Le texte qui remplace une lecture couverte par une plus récente.
pub fn couverte(chemin: &str) -> String {
    format!("[Older read of {chemin} removed to save context: a later read of the same lines is below.]")
}

/// Le texte qui remplace la lecture d'un fichier changé depuis.
pub fn perimee(chemin: &str) -> String {
    format!(
        "[Older read of {chemin} removed to save context: the file was changed afterwards. Read it again if you need its current content.]"
    )
}

/// Le texte qui remplace une image déjà vue.
pub fn image_vue(nom: &str) -> String {
    if nom.is_empty() {
        "[Image already seen.]".to_string()
    } else {
        format!("[Image already seen: {nom}]")
    }
}

/// Le niveau 1 sur `messages` ; `protege` : le premier message qui ne s'allège jamais (le passage en cours).
pub fn niveau_un(messages: &[Value], protege: usize) -> Niveau1 {
    let appels = appels(messages);
    let mut fait = Niveau1::default();
    for (rang, lecture) in appels.iter().enumerate() {
        let Some(resultat) = lecture.resultat else { continue };
        if lecture.nom != LIRE || !lecture.reussi(messages) || !libre(messages, resultat, protege) {
            continue;
        }
        let Some(lu) = lecture.texte("path").map(chemin).filter(|c| !c.is_empty()) else {
            continue;
        };
        let (debut, fin) = plage(lecture);
        let ensuite = &appels[rang + 1..];
        let meme = |autre: &&Appel| autre.texte("path").map(chemin).as_deref() == Some(lu.as_str());
        let changee = ensuite
            .iter()
            .filter(meme)
            .any(|autre| ECRIRE.contains(&autre.nom.as_str()) && autre.reussi(messages));
        let relue = ensuite.iter().filter(meme).any(|autre| {
            let (d, f) = plage(autre);
            autre.nom == LIRE
                && autre.reussi(messages)
                && d <= debut
                && f >= fin
                && longueur(messages, autre.resultat) >= longueur(messages, Some(resultat))
        });
        let texte = if changee {
            perimee(&lu)
        } else if relue {
            couverte(&lu)
        } else {
            continue;
        };
        fait.marques.push((
            resultat,
            Allege {
                texte: Some(texte),
                ..Allege::de(&messages[resultat])
            },
        ));
        fait.lectures += 1;
    }
    for (rang, message) in messages.iter().enumerate() {
        let lue = role_est(message, "user")
            && message.get("internal") == Some(&Value::Bool(true))
            && message.get("content").and_then(Value::as_array).is_some_and(|parties| {
                parties
                    .iter()
                    .any(|p| p.get("type").and_then(Value::as_str) == Some("image_url"))
            });
        if !lue || !libre(messages, rang, protege) {
            continue;
        }
        let nom = message
            .get("content")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .find_map(|p| p.get("text").and_then(Value::as_str))
            .map(|t| moodix_store::texte::debut(t.trim(), 300).to_string())
            .unwrap_or_default();
        fait.marques.push((
            rang,
            Allege {
                texte: Some(image_vue(&nom)),
                ..Allege::de(message)
            },
        ));
        fait.images += 1;
    }
    fait.marques.sort_by_key(|(rang, _)| *rang);
    fait
}

#[cfg(test)]
mod essais;
