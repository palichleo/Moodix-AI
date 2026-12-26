//! Les résultats de créations finies pendant qu'une réponse se fait dans leur conversation : ils n'y seront écrits qu'à sa
//! fin, et le modèle qui la fait les lit d'ici (`axolithe_boucle::creations::Creations::resultats_arrives`).

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use axolithe_store::traces::Trace;

struct Arrive {
    trace: i64,
    conversation: String,
    appel: String,
    contenu: String,
}

#[derive(Default)]
pub struct Arrives(Mutex<Vec<Arrive>>);

impl Arrives {
    /// Tient le résultat de `trace` tant que ce qu'il rend n'est pas lâché : écrit, ou abandonné.
    pub(super) fn tenir(self: &Arc<Self>, trace: &Trace, contenu: &str) -> Tenu {
        self.liste().push(Arrive {
            trace: trace.id,
            conversation: trace.conversation.clone(),
            appel: trace.id_d_appel().to_string(),
            contenu: contenu.to_string(),
        });
        Tenu {
            arrives: self.clone(),
            trace: trace.id,
        }
    }

    /// Ceux de cette conversation, `(appel, contenu)` : deux du même appel, le plus récent en dernier.
    pub fn de(&self, conversation: &str) -> Vec<(String, String)> {
        let liste = self.liste();
        let mut siens: Vec<&Arrive> = liste.iter().filter(|a| a.conversation == conversation).collect();
        siens.sort_by_key(|a| a.trace);
        siens
            .into_iter()
            .map(|a| (a.appel.clone(), a.contenu.clone()))
            .collect()
    }

    fn liste(&self) -> MutexGuard<'_, Vec<Arrive>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

pub(super) struct Tenu {
    arrives: Arc<Arrives>,
    trace: i64,
}

impl Drop for Tenu {
    fn drop(&mut self) {
        self.arrives.liste().retain(|a| a.trace != self.trace);
    }
}
