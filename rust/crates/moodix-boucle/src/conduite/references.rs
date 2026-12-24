//! Les références que le modèle regarde (`resource`).

use serde_json::{Map, Value, json};

use super::Conduite;
use crate::evenement::EvenementTour;
use crate::tour::{Effet, EtatTour};
use moodix_core::Probleme;
use moodix_store::etapes::Genre;

impl Conduite {
    /// Des références regardées (`resource`) : ce que chacune est, puis ses images.
    pub(super) async fn lire_des_references(
        &mut self,
        appel: &str,
        ids: &[String],
        note: Option<&str>,
    ) -> Result<(), Probleme> {
        self.publier(EvenementTour::Note {
            note: "Consultation des références…".into(),
        });
        self.vivant.etape_de_l_appel(Genre::Lit, "", appel);
        self.ecrire(EtatTour::Effet, Some(&Effet::References { appel: appel.into() }), false)
            .await?;
        let mut choisies = Vec::new();
        for id in ids {
            match moodix_store::references::lire_active(&self.services.base, &self.services.donnees, id).await {
                Ok(fiche) => choisies.push(fiche),
                Err(probleme) => {
                    self.vivant.etape_finie(None);
                    self.resultat(appel, json!({"status": "error", "message": probleme.texte()}));
                    self.changer(|d| {
                        d.compteurs.lectures_coupees = true;
                        d.note = probleme.texte();
                    });
                    return Ok(());
                }
            }
        }
        let fiches: Vec<Value> = choisies
            .iter()
            .map(|r| {
                let mut objet = Map::new();
                for (cle, nom) in [
                    ("id", "id"),
                    ("label", "label"),
                    ("name", "name"),
                    ("description", "description"),
                    ("type", "mime"),
                    ("width", "width"),
                    ("height", "height"),
                    ("duration", "duration"),
                ] {
                    if let Some(valeur) = r.get(nom) {
                        objet.insert(cle.into(), valeur.clone());
                    }
                }
                let temps: Vec<Value> = r
                    .get("frames")
                    .and_then(Value::as_array)
                    .map(|f| {
                        f.iter()
                            .map(|f| f.get("time").cloned().unwrap_or(Value::Null))
                            .collect()
                    })
                    .unwrap_or_default();
                objet.insert("frameTimes".into(), Value::Array(temps));
                Value::Object(objet)
            })
            .collect();
        let mut resultat = Map::new();
        match note {
            Some(note) => {
                resultat.insert("status".into(), json!("nothing_generated"));
                resultat.insert("message".into(), json!(note));
            }
            None => {
                resultat.insert("status".into(), json!("loaded"));
            }
        }
        resultat.insert("resources".into(), json!(fiches));
        resultat.insert(
            "note".into(),
            json!("Pixels disponibles uniquement dans ce tour. Relire les ressources pour une comparaison visuelle ultérieure."),
        );
        self.resultat(appel, Value::Object(resultat));
        for (rang, reference) in choisies.iter().enumerate() {
            let id = reference.get("id").cloned().unwrap_or(Value::Null);
            if self.messages.iter().any(|m| m.get("resourceId") == Some(&id)) {
                continue;
            }
            let mut parties = vec![
                json!({"type": "text", "text": format!("Référence visuelle {}. Les images suivantes appartiennent uniquement à cette référence. Copies temporaires pour ce tour ; pour une vidéo, images représentatives sans audio.", moodix_core::json::ecrire(&fiches[rang]))}),
            ];
            parties.extend(
                reference
                    .get("frames")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .map(|f| json!({"type": "image_url", "image_url": {"url": f.get("url")}})),
            );
            self.messages
                .push(json!({"role": "user", "internal": true, "resourceId": id, "content": parties}));
        }
        let noms: Vec<String> = choisies
            .iter()
            .map(|r| {
                let etiquette = moodix_agent::valeur::dit(r.get("label"));
                if etiquette.is_empty() {
                    moodix_agent::valeur::dit(r.get("name"))
                } else {
                    etiquette
                }
            })
            .collect();
        let nommees = noms.join(", ");
        self.vivant.etape_finie(Some(&nommees));
        self.changer(|d| d.note = format!("Références consultées · {nommees}"));
        Ok(())
    }
}
