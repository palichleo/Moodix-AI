//! Les prises qu'une bobine montre et qui sont d'un autre projet que celui où l'on est. Le modèle nomme une prise par son
//! numéro, et deux projets ont chacun leur prise 12 : celle d'ailleurs reçoit, le temps de l'échange, un numéro qu'aucune
//! autre n'a. Il ne sort pas d'ici : le plan rendu nomme la prise par sa source (`rendre`), ses phrases par son vrai numéro
//! et le nom de son projet.

use std::collections::BTreeSet;

use serde_json::{Value, json};

use crate::passages::texte::motif;

/// Après tout ce qu'un plan compte (ses blocs, ses prises, ses secondes) : lu dans une phrase, ce ne peut être qu'elle.
const PREMIER: i64 = 1001;

motif!(chiffres, r"[0-9]+");
motif!(
    /// Un numéro, et la parenthèse qui le suit.
    numero_dit,
    r"\b([0-9]+)(?:\s*\(([^()]*)\))?"
);

/// Une prise d'ailleurs, et le nom de son projet.
#[derive(Debug, Clone, PartialEq)]
pub struct Ailleurs {
    pub fiche: Value,
    pub projet: String,
}

fn sorties(fiche: &Value) -> &[Value] {
    fiche["outputs"].as_array().map_or(&[], Vec::as_slice)
}

/// Les prises d'ailleurs sous leur numéro d'emprunt, chacune disant encore le sien et son projet (`ailleurs`). Jamais un
/// numéro du projet (`prises`), ni un que la demande écrit.
pub fn emprunter(prises: &[Value], ailleurs: Vec<Ailleurs>, demande: &str) -> Vec<Value> {
    let ecrits = chiffres().find_iter(demande).filter_map(|n| n.as_str().parse().ok());
    let pris: BTreeSet<i64> = prises
        .iter()
        .flat_map(sorties)
        .filter_map(|sortie| sortie["take"].as_i64())
        .chain(ecrits)
        .collect();
    let mut libres = (PREMIER..).filter(|numero| !pris.contains(numero));
    ailleurs
        .into_iter()
        .map(|Ailleurs { mut fiche, projet }| {
            for sortie in fiche["outputs"].as_array_mut().into_iter().flatten() {
                sortie["ailleurs"] = json!({ "take": sortie["take"], "projet": projet });
                sortie["take"] = json!(libres.next());
            }
            fiche
        })
        .collect()
}

/// D'où vient une prise d'ailleurs, à la suite de son numéro ; rien pour une prise du projet.
pub(super) fn d_ou(fiche: &Value, sortie: Option<&Value>) -> String {
    let rang = sortie.and_then(Value::as_u64).unwrap_or(0) as usize;
    let Some(vraie) = sorties(fiche).get(rang).and_then(|sortie| sortie.get("ailleurs")) else {
        return String::new();
    };
    let projet = vraie["projet"].as_str().unwrap_or_default().replace('"', "'");
    match vraie["take"].as_i64() {
        Some(numero) => format!(" (prise {numero} of the project \"{projet}\")"),
        None => format!(" (of the project \"{projet}\")"),
    }
}

/// La prise d'ailleurs que ce numéro d'emprunt nomme.
struct Nommee<'a> {
    source: Value,
    /// Son vrai numéro.
    numero: Option<i64>,
    projet: &'a str,
}

impl Nommee<'_> {
    /// Comme l'utilisateur la connaît : « 12 (Renard) ».
    fn dite(&self) -> String {
        match self.numero {
            Some(numero) => format!("{numero} ({})", self.projet),
            None => format!("({})", self.projet),
        }
    }
}

fn nommee(empruntees: &[Value], numero: i64) -> Option<Nommee<'_>> {
    empruntees.iter().find_map(|fiche| {
        let rang = sorties(fiche).iter().position(|sortie| sortie["take"] == numero)?;
        let vraie = &sorties(fiche)[rang]["ailleurs"];
        Some(Nommee {
            source: json!({ "conversationId": fiche["conversationId"], "runId": fiche["id"], "output": rang }),
            numero: vraie["take"].as_i64(),
            projet: vraie["projet"].as_str().unwrap_or_default(),
        })
    })
}

/// Une phrase du modèle, ses numéros d'emprunt dits comme l'utilisateur connaît ces prises.
pub fn phrase(empruntees: &[Value], dite: &str) -> String {
    let remplacee = numero_dit().replace_all(dite, |lu: &regex::Captures<'_>| {
        let Some(vraie) = lu[1].parse().ok().and_then(|numero| nommee(empruntees, numero)) else {
            return lu[0].to_string();
        };
        match lu.get(2) {
            // (Le modèle redit parfois d'où elle vient : une fois suffit.)
            Some(suite) if !suite.as_str().contains(vraie.projet) => format!("{} ({})", vraie.dite(), suite.as_str()),
            _ => vraie.dite(),
        }
    });
    remplacee.into_owned()
}

/// Le plan lu, sans numéro d'emprunt : une prise d'ailleurs y est nommée par sa source, et tout texte par `phrase`.
pub fn rendre(empruntees: &[Value], plan: &mut Value, problemes: &mut [String]) {
    if empruntees.is_empty() {
        return;
    }
    let textes = |valeur: &mut Value, cles: &[&str]| {
        for cle in cles {
            if let Some(dite) = valeur.get(*cle).and_then(Value::as_str) {
                valeur[*cle] = json!(phrase(empruntees, dite));
            }
        }
    };
    textes(plan, &["say"]);
    for liste in ["fill", "add"] {
        for item in plan[liste].as_array_mut().into_iter().flatten() {
            textes(item, &["text"]);
            for cle in ["take", "start", "end"] {
                let source = item
                    .get(cle)
                    .and_then(Value::as_i64)
                    .and_then(|n| nommee(empruntees, n));
                if let Some(vraie) = source {
                    item[cle] = vraie.source;
                }
            }
        }
    }
    for probleme in problemes {
        *probleme = phrase(empruntees, probleme);
    }
}

#[cfg(test)]
mod essais;
