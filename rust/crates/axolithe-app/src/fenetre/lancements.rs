//! Les temps des derniers lancements (`demarrage.json` des données) : la scène du démarrage prévoit sur eux.

use serde_json::{Value, json};
use tauri::AppHandle;

use super::etat;

/// Les temps des derniers lancements, gardés pour les prévoir : la scène en prend les médianes.
pub(super) const LANCEMENTS: &str = "demarrage.json";
const GARDES: usize = 40;

/// Les lancements notés sur cet ordinateur (demarrage.json des données), les plus récents à la fin ; aucun sans
/// fichier, ou s'il est illisible.
pub fn lancements(donnees: &std::path::Path) -> Vec<Value> {
    std::fs::read_to_string(donnees.join(LANCEMENTS))
        .ok()
        .and_then(|texte| serde_json::from_str::<Value>(&texte).ok())
        .and_then(|garde| garde["lancements"].as_array().cloned())
        .unwrap_or_default()
        .into_iter()
        .filter(Value::is_object)
        .collect()
}

/// Ajoute `fiche` aux lancements notés ; les `GARDES` derniers sont gardés, le fichier écrit à côté puis renommé.
pub fn noter_lancement(donnees: &std::path::Path, fiche: Value) {
    let mut gardes = lancements(donnees);
    gardes.push(fiche);
    let gardes = gardes.split_off(gardes.len().saturating_sub(GARDES));
    let Ok(texte) = serde_json::to_string_pretty(&json!({ "lancements": gardes })) else {
        return;
    };
    let ecrit = donnees.join(format!("{LANCEMENTS}.{}", std::process::id()));
    if std::fs::write(&ecrit, texte).is_ok() && std::fs::rename(&ecrit, donnees.join(LANCEMENTS)).is_err() {
        let _ = std::fs::remove_file(&ecrit);
    }
}

/// Ce lancement noté, une fois, quand la page se dit prête : ses temps, sa sorte et la version.
pub(super) fn noter(handle: &AppHandle) {
    let etat = etat(handle);
    let fiche = {
        let mut demarrage = etat.demarrage();
        if demarrage.note {
            return;
        }
        demarrage.note = true;
        let mut fiche = json!({
            "depart": etat.depart.round() as u64,
            "version": axolithe_core::VERSION,
            "sorte": etat.sorte,
        });
        let moments = [
            ("serveur", demarrage.serveur),
            ("page", demarrage.page),
            ("utilisable", demarrage.utilisable),
            ("pret", demarrage.pret),
        ];
        for (nom, moment) in moments {
            if let Some(ms) = moment {
                fiche[nom] = json!(ms);
            }
        }
        fiche
    };
    let donnees = etat.cible.donnees.clone();
    std::thread::spawn(move || noter_lancement(&donnees, fiche));
}
