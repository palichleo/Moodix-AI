//! Un film demandé dans le Chat, écrit par le serveur : ses plans se posent un à un dans une bobine du projet pendant
//! que le modèle les écrit. Ici ce que la boucle et le serveur se disent ; l'écriture est au serveur (`Creations`).

use moodix_core::{Annulation, Code, Probleme, textes};
use serde_json::{Value, json};
use tokio::sync::mpsc;

/// Un film à écrire.
pub struct AEcrire {
    pub demande: String,
    pub conversation: String,
    pub projet: String,
    pub annulation: Annulation,
    /// Chaque plan, une fois gardé dans la bobine.
    pub plans: mpsc::UnboundedSender<PlanEcrit>,
}

/// Un plan écrit en entier, gardé dans sa bobine.
#[derive(Debug, Clone, PartialEq)]
pub struct PlanEcrit {
    /// `{projet, id, name}`.
    pub bobine: Value,
    /// Sa place dans le film, à partir de 1.
    pub rang: usize,
    /// `{id, prompt, secondes}` ; une prise déjà faite n'a ni l'un ni l'autre.
    pub plan: Value,
}

/// Comment l'écriture a fini.
#[derive(Debug, Clone, Default)]
pub struct Ecrit {
    /// Les plans écrits.
    pub total: usize,
    /// Ceux mis dans la file (« Tout autoriser »).
    pub en_file: usize,
    /// Le film est écrit, mais ses créations n'ont pas pu partir : pourquoi.
    pub retenu: Option<String>,
    /// L'écriture s'est arrêtée avant sa fin ; ce qui était écrit reste.
    pub coupe: Option<Probleme>,
}

/// Ce que la conversation garde d'un film confié à sa bobine (`filmSent`) ; `coupe` : son écriture n'est pas allée au
/// bout, la page le dit sous le film.
pub fn confie(demande: &str, bobine: &Value, coupe: bool) -> Value {
    let nom = bobine.get("name").and_then(Value::as_str).unwrap_or_default();
    let mut garde = json!({
        "status": "film_sent",
        "request": demande,
        "bobine": { "project": bobine["projet"], "id": bobine["id"], "name": nom },
        "message": format!(
            "L’utilisateur a confié ce film à la Bobine, dans la bobine « {nom} » : ses plans s’y posent en prises à \
             créer, qu’il lit et crée là-bas. Rien n’a été généré dans cette conversation."
        ),
    });
    if coupe {
        garde["erreur"] = json!(textes::texte(Code::FilmCoupe, &[]));
    }
    garde
}
