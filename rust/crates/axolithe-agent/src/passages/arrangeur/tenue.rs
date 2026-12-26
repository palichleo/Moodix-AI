//! Ce que la demande fixe d'un film, dit par le modèle en tête de son plan (`asked`), et tenu par Axolithe : la durée,
//! le nombre de prises, les prises déjà faites qu'elle demande. Le modèle sait lire les mots de l'utilisateur, dans
//! toute langue ; Axolithe fait les comptes. Sans `asked`, ou illisible, rien n'est tenu.

use serde_json::{Value, json};

use super::bobine::A_CREER_HABITUELLE as HABITUELLE;

/// La part d'écart acceptée sur une durée demandée.
const ECART: f64 = 0.1;
/// Un plan à créer dure entre ces secondes.
const COURT: f64 = 1.0;
const LONG: f64 = 60.0;

/// `asked` d'un plan lu.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Dit {
    /// Ce que doit durer tout ce qui est ajouté.
    pub secondes: Option<f64>,
    /// Le nombre de prises demandé.
    pub prises: Option<usize>,
    /// Les numéros des prises déjà faites qu'elle demande ; rien quand le modèle ne l'a pas dit.
    pub reprises: Option<Vec<i64>>,
}

/// Ce qui ne va pas dans les ajouts d'un plan, en une phrase par défaut ; rien quand ils tiennent `asked`.
/// `video(numero)` : si cette prise est une vidéo déjà faite. `sur_la_bobine(numero)` : si elle y est déjà.
pub fn faute(
    dit: &Dit,
    ajouts: &[Value],
    video: impl Fn(i64) -> bool,
    sur_la_bobine: impl Fn(i64) -> bool,
) -> Option<String> {
    if ajouts.is_empty() {
        return None;
    }
    let posees: Vec<i64> = ajouts.iter().filter_map(|a| a.get("take")?.as_i64()).collect();
    let mut fautes = Vec::new();
    if let Some(prises) = dit.prises {
        // Le nombre demandé compte les prises reprises, ou seulement les neuves (« garde-la et ajoutes-en deux »).
        let reprises = dit.reprises.as_deref().unwrap_or_default();
        let neuves = ajouts.len() - posees.iter().filter(|n| reprises.contains(n)).count();
        if ajouts.len() != prises && neuves != prises {
            fautes.push(format!(
                "asked.shots is {prises} and your add has {} takes.",
                ajouts.len()
            ));
        }
    }
    if let Some(reprises) = &dit.reprises {
        for numero in posees.iter().filter(|n| !reprises.contains(n) && video(**n)) {
            fautes.push(format!(
                "add lays prise {numero}, a video already made, which asked.reuse does not hold: the request does not ask for it, so write that shot as a new take to create."
            ));
        }
        // Annoncée et pas posée : une image peut l'être au début ou à la fin d'un plan, une vidéo seulement entière.
        for numero in reprises.iter().filter(|n| !posees.contains(n) && !sur_la_bobine(**n)) {
            let montree = |cote: &str| ajouts.iter().any(|a| a[cote].as_i64() == Some(*numero));
            if video(*numero) || !(montree("start") || montree("end")) {
                fautes.push(format!(
                    "asked.reuse holds prise {numero} but no item of add lays it: write {{\"take\": {numero}}} as an item of add, in place of the new take for that shot."
                ));
            }
        }
    }
    (!fautes.is_empty()).then(|| fautes.join(" "))
}

/// Ce que le modèle lit pour refaire un plan qui ne tient pas sa demande.
pub fn refus(faute: &str, simple: bool) -> Value {
    let liste = if simple { "" } else { r#""fill": [...], "# };
    json!({
        "role": "user",
        "content": format!("{faute}\nAnswer again with the whole JSON plan only, {{\"asked\": {{...}}, \"say\": \"...\", {liste}\"add\": [...]}}."),
    })
}

/// Les longueurs à donner aux plans à créer (`longueurs`) pour que les ajouts durent ce qui est demandé, `posees`
/// étant les secondes que ce qui n'est pas à créer prend déjà. Rien quand ils le font à peu près, ou que rien n'est
/// demandé.
pub fn longueurs_voulues(dit: &Dit, longueurs: &[f64], posees: f64) -> Option<Vec<f64>> {
    let arrondi = |n: f64| ((n * 10.0).round() / 10.0).clamp(COURT, LONG);
    let voulu = dit.secondes?;
    let fait: f64 = longueurs.iter().sum();
    let reste = voulu - posees;
    if (fait + posees - voulu).abs() <= voulu * ECART + 1e-9 || fait <= 0.0 || reste < COURT * longueurs.len() as f64 {
        return None;
    }
    let mut neuves: Vec<f64> = longueurs.iter().map(|l| arrondi(l * reste / fait)).collect();
    // Ce que l'arrondi laisse va au dernier.
    let ecart = reste - neuves.iter().sum::<f64>();
    if let Some(dernier) = neuves.last_mut() {
        *dernier = arrondi(*dernier + ecart);
    }
    Some(neuves)
}

/// Les durées d'un plan lu mises à ce qui est demandé : les prises à créer se partagent ce que les prises posées
/// (`longueur` de chacune, par son numéro) laissent.
pub fn tenir(plan: &mut Value, dit: &Dit, longueur: impl Fn(i64) -> f64) {
    let Some(ajouts) = plan.get_mut("add").and_then(Value::as_array_mut) else {
        return;
    };
    let posees: f64 = ajouts
        .iter()
        .filter_map(|a| a.get("take").and_then(Value::as_i64))
        .map(&longueur)
        .sum();
    let neuves: Vec<usize> = (0..ajouts.len()).filter(|i| ajouts[*i].get("take").is_none()).collect();
    let dites: Vec<f64> = neuves
        .iter()
        .map(|i| ajouts[*i]["seconds"].as_f64().unwrap_or(HABITUELLE))
        .collect();
    if let Some(longueurs) = longueurs_voulues(dit, &dites, posees) {
        for (i, secondes) in neuves.into_iter().zip(longueurs) {
            ajouts[i]["seconds"] = axolithe_store::js::nombre(secondes);
        }
    }
}

#[cfg(test)]
mod essais;
