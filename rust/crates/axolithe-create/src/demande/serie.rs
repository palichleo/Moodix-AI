//! Plusieurs images en un appel : leurs prompts, la place de chaque proposition dans la série, les séries qui
//! attendent.

use axolithe_core::{Code, Probleme};
use serde_json::{Map, Value};

use crate::createur::{Createur, Serie};
use crate::proposition::PlaceEnSerie;

/// Au plus 19 images après la première dans une série (`SERIES_MAX`), 16 séries gardées.
const SERIE_MAX: usize = 19;
const SERIES_MAX: usize = 16;

/// Les autres prompts d'une série demandée en un appel (`seriesOf`) ; rien pour une seule image.
pub(super) fn serie_de(nom: &str, arguments: &Map<String, Value>) -> Result<Option<Vec<String>>, Probleme> {
    let Some(liste) = arguments.get("series") else {
        return Ok(None);
    };
    if nom != "create_image" {
        return Err(Probleme::new(Code::SerieImagesSeulement));
    }
    let Some(liste) = liste.as_array().filter(|l| !l.is_empty() && l.len() <= SERIE_MAX) else {
        return Err(Probleme::new(Code::SerieListe).avec("max", SERIE_MAX));
    };
    let mut prompts = Vec::new();
    for element in liste {
        match element.as_str() {
            Some(texte)
                if !texte.trim_matches(axolithe_core::json::espace).is_empty()
                    && axolithe_core::json::longueur(texte) <= 3000 =>
            {
                prompts.push(texte.trim_matches(axolithe_core::json::espace).to_string());
            }
            Some(_) | None => return Err(Probleme::new(Code::SeriePrompt)),
        }
    }
    let premier = arguments
        .get("prompt")
        .and_then(Value::as_str)
        .map(|p| p.trim_matches(axolithe_core::json::espace).to_string())
        .unwrap_or_default();
    if prompts.len() > 1 && prompts[0] == premier && prompts[1..].iter().any(|p| *p != premier) {
        prompts.remove(0);
    }
    Ok(Some(prompts))
}

impl Createur {
    /// Plusieurs images en un appel : la proposition de la première dit sa série ; les prompts des autres attendent.
    pub(super) fn commencer_serie(
        &self,
        mut vue: Value,
        proposition: &str,
        prompts: Vec<String>,
        mut serie: Serie,
    ) -> Value {
        let id = uuid::Uuid::new_v4().to_string();
        let total = prompts.len() + 1;
        serie.id = id.clone();
        serie.total = total;
        serie.prompts = prompts.into();
        let place = PlaceEnSerie {
            serie: id,
            rang: 1,
            total,
            meme: false,
        };
        self.garder_la_serie(serie);
        let choix = self.etat().proposition(proposition).map(|gardee| {
            gardee.serie = Some(place.clone());
            crate::choix::choix(gardee, &self.monde().familles())
        });
        if let Some(objet) = vue.as_object_mut() {
            objet.insert("series".into(), place.vue());
            // Un prompt par image : le nombre de fois ne s'y règle plus.
            if let Some(choix) = choix {
                objet.insert("choix".into(), choix);
            }
        }
        vue
    }

    /// Range une série parmi celles qui attendent ; quand il y en a trop, la plus ancienne que personne n'a commencée part.
    pub(crate) fn garder_la_serie(&self, serie: Serie) {
        let mut etat = self.etat();
        if etat.series.len() >= SERIES_MAX {
            let rang = etat.series.iter().position(|s| !s.convenue).unwrap_or(0);
            etat.series.remove(rang);
        }
        etat.series.push(serie);
    }
}
