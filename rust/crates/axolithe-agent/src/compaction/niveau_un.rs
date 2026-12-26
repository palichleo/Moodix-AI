//! Le niveau 1 de l'allègement : ce qui ne fait rien perdre au modèle, appliqué en entier à chaque allègement.
//! - Une lecture de fichier qu'une lecture plus récente du même chemin couvre (la même plage de lignes ou plus large,
//!   et au moins aussi longue) : la plus ancienne part.
//! - La lecture d'un fichier que le modèle a ensuite écrit ou modifié avec succès : elle est périmée.
//! - Une image lue par le modèle dans un passage d'avant : il l'a déjà vue, son nom reste.
//!
//! Jamais touchés : les arguments des appels (une écriture garde son contenu), les messages de l'utilisateur, le
//! passage en cours, ce qui est déjà allégé.

use std::collections::HashMap;

use serde_json::Value;

use axolithe_store::allege::Allege;

use super::groupes::{self, Appel, appels, chemin};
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

/// Ce qu'une lecture réussie a rendu : ses lignes, de `debut` à `fin`, et la longueur de son texte.
struct Lecture {
    debut: u64,
    fin: u64,
    longueur: usize,
}

impl Lecture {
    fn de(appel: &Appel, messages: &[Value]) -> Lecture {
        let nombre = |cle: &str| appel.arguments.get(cle).and_then(Value::as_u64);
        let debut = nombre("offset").unwrap_or(1).max(1);
        let lignes = nombre("limit").unwrap_or(LIGNES_MAX).clamp(1, LIGNES_MAX);
        let rendu = appel
            .resultat
            .and_then(|rang| messages.get(rang)?.get("content")?.as_str());
        Lecture {
            debut,
            fin: debut + lignes,
            longueur: rendu.map_or(0, str::len),
        }
    }

    /// La même plage que `autre` ou plus large, et au moins aussi longue.
    fn couvre(&self, autre: &Lecture) -> bool {
        self.debut <= autre.debut && self.fin >= autre.fin && self.longueur >= autre.longueur
    }
}

/// Ce qu'un fichier est devenu après un appel : changé, et les lectures qui l'ont relu.
#[derive(Default)]
struct Depuis {
    change: bool,
    relu: Vec<Lecture>,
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
    let mut fait = Niveau1::default();
    // Du dernier appel au premier : ce que chaque fichier est devenu depuis.
    let mut fichiers: HashMap<String, Depuis> = HashMap::new();
    for appel in appels(messages).iter().rev() {
        let Some(resultat) = appel.resultat.filter(|_| appel.reussi(messages)) else {
            continue;
        };
        let Some(lu) = appel.texte("path").map(chemin).filter(|c| !c.is_empty()) else {
            continue;
        };
        let depuis = fichiers.entry(lu.clone()).or_default();
        if ECRIRE.contains(&appel.nom.as_str()) {
            depuis.change = true;
        }
        if appel.nom != LIRE {
            continue;
        }
        let lecture = Lecture::de(appel, messages);
        let relue = depuis.relu.iter().any(|autre| autre.couvre(&lecture));
        if !relue {
            // Celles que celle-ci couvre ne diront rien de plus des lectures d'avant.
            depuis.relu.retain(|autre| !lecture.couvre(autre));
            depuis.relu.push(lecture);
        }
        let texte = if depuis.change {
            perimee(&lu)
        } else if relue {
            couverte(&lu)
        } else {
            continue;
        };
        if !libre(messages, resultat, protege) {
            continue;
        }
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
            && !groupes::de_l_utilisateur(message)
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
            .map(|t| axolithe_store::texte::debut(t.trim(), 300).to_string())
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
