//! Ce que le modèle lit après une remise : sans cela, il croit son rangement toujours fait. Un message interne ajouté à la fin
//! de la conversation, comme les autres mots qu'Axolithe lui dit de lui-même ; la page ne le montre pas.

use axolithe_core::ancien_nom::commence_par;
use serde_json::{Value, json};

use super::{Fichier, Remise, Sens};

/// Le début de la note : ce qui la reconnaît.
const DEBUT: &str = "Note from Axolithe, not written by the user:";
/// Les fichiers nommés, au plus ; les autres sont comptés.
const NOMMES: usize = 20;

/// Ce message est-il l'une de ces notes ?
pub fn est_une_note(message: &Value) -> bool {
    message["role"] == "user"
        && message["internal"] == true
        && message["content"].as_str().is_some_and(|dit| commence_par(dit, DEBUT))
}

fn enumerer(noms: &[String]) -> String {
    let suite = match noms.len().saturating_sub(NOMMES) {
        0 => String::new(),
        reste => format!("; and {reste} more"),
    };
    // Un nom de fichier ne fait pas une ligne de plus.
    let dits = noms[..noms.len().min(NOMMES)].join("; ").replace(char::is_control, " ");
    format!("{dits}{suite}")
}

/// La note d'une maquette remise à l'une de ses versions. Le modèle l'a écrite : il n'a pas à relire le fichier.
pub fn maquette(nom: &str, version: u32) -> Value {
    let nom = nom.replace(char::is_control, " ");
    let dit = format!("{DEBUT} the user put {nom} back to its version {version}, as you had shown it then.");
    json!({ "role": "user", "internal": true, "content": dit })
}

/// La note d'une remise ; rien quand rien n'est revenu.
pub fn note(remise: &Remise, sens: Sens) -> Option<Value> {
    if remise.revenus.is_empty() {
        return None;
    }
    let revenu = |fichier: &Fichier| match (sens, &fichier.origine) {
        (Sens::Remettre, None) => format!("{} (removed, it was new)", fichier.dit_actuel),
        (Sens::Remettre, Some(_)) if fichier.deplace() => {
            format!("{} -> {}", fichier.dit_actuel, fichier.dit_origine)
        }
        (Sens::Retablir, Some(_)) if fichier.deplace() => {
            format!("{} -> {}", fichier.dit_origine, fichier.dit_actuel)
        }
        (Sens::Remettre | Sens::Retablir, _) => fichier.dit_actuel.clone(),
    };
    let revenus: Vec<String> = remise.revenus.iter().map(revenu).collect();
    let mut dit = match sens {
        Sens::Remettre => format!(
            "{DEBUT} the user undid the file changes of an earlier answer of yours. Back as before it: {}.",
            enumerer(&revenus)
        ),
        Sens::Retablir => format!(
            "{DEBUT} the user restored the file changes undone before. In place again: {}.",
            enumerer(&revenus)
        ),
    };
    if !remise.laisses.is_empty() {
        let laisses: Vec<String> = remise
            .laisses
            .iter()
            .map(|(fichier, _, _)| fichier.dit_actuel.clone())
            .collect();
        dit.push_str(&format!(" Left as they are now: {}.", enumerer(&laisses)));
    }
    if remise.commande && sens == Sens::Remettre {
        dit.push_str(" What your shell commands changed in other files was not undone.");
    }
    dit.push_str(" Read a file again before relying on its content.");
    Some(json!({ "role": "user", "internal": true, "content": dit }))
}
