//! Chercher dans les conversations : `GET /api/history/search?q=…` rend celles où sont les mots tapés, la meilleure d'abord,
//! et le passage où ils sont (`axolithe_store::recherche`). Les conversations d'avant l'index s'y ajoutent en fond.

use std::collections::HashMap;
use std::time::Duration;

use axolithe_core::{Code, Probleme};
use axolithe_store::recherche::{index, passages};
use axum::extract::{Query, State};
use axum::http::StatusCode;
use serde_json::{Value, json};

use super::donnees::historique_garde;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};

/// Les conversations rendues, au plus.
const TROUVEES_MAX: usize = 30;

pub async fn chercher(State(etat): State<Etat>, Query(demande): Query<HashMap<String, String>>) -> Resultat {
    if !historique_garde(&etat).await? {
        return Err(Probleme::new(Code::HistoriqueDesactive).into());
    }
    let saisie = demande.get("q").cloned().unwrap_or_default();
    let trouvees = etat
        .base
        .faire(move |connexion| passages::conversations(connexion, &saisie, TROUVEES_MAX))
        .await?;
    let vues: Vec<Value> = trouvees
        .into_iter()
        .map(|trouvee| json!({ "conversation": trouvee.conversation, "extrait": trouvee.extrait }))
        .collect();
    Ok(json(StatusCode::OK, &json!({ "trouvees": vues })))
}

/// Écrit l'index des conversations qui n'y sont pas encore, un morceau après l'autre, en laissant la base aux autres entre deux.
/// Arrêté en route, il reprend au lancement suivant.
pub async fn remplir_en_fond(etat: Etat) {
    /// Le temps que la fenêtre s'ouvre.
    const D_ABORD: Duration = Duration::from_secs(3);
    const ENTRE_DEUX: Duration = Duration::from_millis(30);
    let mut attente = D_ABORD;
    loop {
        tokio::select! {
            () = tokio::time::sleep(attente) => {}
            () = etat.arret.annulee() => return,
        }
        match etat
            .base
            .faire(|connexion| index::remplir(connexion, index::MORCEAU))
            .await
        {
            Ok(true) => attente = ENTRE_DEUX,
            Ok(false) => return,
            Err(probleme) => {
                tracing::warn!("Index des conversations non rempli : {probleme}");
                return;
            }
        }
    }
}
