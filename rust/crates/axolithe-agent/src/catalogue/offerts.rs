//! Les modèles qu'une création peut prendre à la place du sien : tous ceux de son verbe, pour n'importe quel média.
//! Celui qui ne le peut pas ici reste dans la liste, avec sa raison.

use axolithe_core::Code;
use axolithe_core::textes::texte as phrase;
use serde_json::Value;

use super::Catalogue;
use super::entrees::Fournies;
use crate::textes::taches;
use crate::valeur::{champ, liste, texte, vaut, vrai};

/// Une liste de modèles ne va pas plus loin.
const MODELES_MAX: usize = 12;

/// Un modèle qu'une création peut prendre ; `eteint` : pourquoi il ne le peut pas maintenant.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModeleOffert {
    pub workflow: String,
    pub nom: String,
    pub eteint: Option<String>,
}

impl Catalogue<'_> {
    /// Les modèles de ce verbe pour ces entrées, `actuel` compris : ceux qui la font d'abord, le préféré en tête, puis
    /// ceux qui ne la font pas. `a_la_main` : ceux qu'Axolithe ne choisit pas y sont aussi.
    pub fn modeles_du_verbe(&self, nom: &str, entrees: &Fournies, actuel: &str, a_la_main: bool) -> Vec<ModeleOffert> {
        let media_source = taches()
            .get(nom)
            .filter(|tache| texte(Some(tache), "output") == Some("source"))
            .and_then(|_| entrees.iter().find(|(role, _)| role == "source"))
            .and_then(|(_, sources)| sources.first())
            .and_then(|source| source.get("media"));
        let mut lus: Vec<(bool, f64, ModeleOffert)> = Vec::new();
        for workflow in self.workflows {
            let id = texte(Some(workflow), "id").unwrap_or_default();
            let sien = id == actuel;
            if !sien
                && (!self.sert(workflow, nom)
                    || media_source.is_some_and(|media| champ(Some(workflow), "mediaType") != Some(media))
                    || (!a_la_main && champ(Some(workflow), "enabled") == Some(&Value::Bool(false))))
            {
                continue;
            }
            let etiquette = texte(Some(workflow), "name").unwrap_or_default();
            let eteint = if sien {
                None
            } else {
                match self.absent_ici(workflow, etiquette) {
                    Some(None) => continue,
                    Some(Some(raison)) => Some(raison),
                    None => self.entree_refusee(workflow, nom, entrees, etiquette),
                }
            };
            lus.push((
                eteint.is_some(),
                self.preference(workflow),
                ModeleOffert {
                    workflow: id.to_string(),
                    nom: etiquette.to_string(),
                    eteint,
                },
            ));
        }
        lus.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| b.1.total_cmp(&a.1)));
        let mut modeles: Vec<ModeleOffert> = lus.into_iter().map(|(_, _, modele)| modele).collect();
        if let Some(rang) = modeles
            .iter()
            .position(|m| m.workflow == actuel)
            .filter(|r| *r >= MODELES_MAX)
        {
            modeles.swap(rang, MODELES_MAX - 1);
        }
        modeles.truncate(MODELES_MAX);
        modeles
    }

    /// Pourquoi ce modèle n'est pas prêt : sa raison quand elle se montre, `Some(None)` quand il n'a rien à faire là (un
    /// workflow de l'utilisateur à réparer) ; rien quand il est prêt.
    fn absent_ici(&self, workflow: &Value, etiquette: &str) -> Option<Option<String>> {
        if vrai(champ(Some(workflow), "ready")) {
            return None;
        }
        let genre = texte(Some(workflow), "unavailableKind");
        if genre != Some("hardware") && !vrai(champ(Some(workflow), "builtin")) {
            return Some(None);
        }
        let absent = matches!(genre, Some("files" | "engine"));
        let raison = texte(Some(workflow), "unavailableReason").filter(|raison| !absent && !raison.is_empty());
        Some(Some(match raison {
            Some(raison) if raison.contains(etiquette) => raison.to_string(),
            Some(raison) => format!("{etiquette} : {raison}"),
            None => phrase(Code::ModeleAbsentIci, &[("nom", etiquette.to_string())]),
        }))
    }

    /// Ce que ce modèle ne prend pas des entrées de la création, ou l'entrée qui lui manque.
    fn entree_refusee(&self, workflow: &Value, nom: &str, entrees: &Fournies, etiquette: &str) -> Option<String> {
        let placement = self.placer(workflow, entrees, nom);
        if let Some(manque) = placement.manque {
            return Some(phrase(
                Code::WorkflowNeSeFaitPasSans,
                &[("nom", etiquette.to_string()), ("entree", manque)],
            ));
        }
        placement.laissees.first()?;
        Some(phrase(Code::ModeleSansCesEntrees, &[("nom", etiquette.to_string())]))
    }

    /// Les bornes de la taille d'un modèle (`min`, `max`, `multipleOf` de chaque côté) ; rien quand elle ne se règle pas.
    pub fn bornes_de_taille(&self, workflow: &Value) -> Option<(Value, Value)> {
        let borne = |cle: &str| {
            let spec = champ(champ(self.famille(workflow), "parameters"), cle)?;
            let politique = champ(champ(Some(workflow), "parameters"), cle)?;
            let mut sienne = crate::politiques::effectif(Some(politique), Some(spec));
            if let Some(pas) = spec.get("multipleOf") {
                sienne.insert("multipleOf".into(), pas.clone());
            }
            Some(Value::Object(sienne))
        };
        borne("width").zip(borne("height"))
    }

    /// De combien un modèle agrandit une image ou une vidéo quand il ne le laisse pas choisir (« ×4 » de son nom).
    pub fn agrandissement(&self, workflow: &Value) -> Option<u64> {
        super::studio::facteur_dit(texte(Some(workflow), "name").unwrap_or_default()).or_else(|| {
            super::studio::facteur_dit(texte(champ(self.famille(workflow), "model"), "version").unwrap_or_default())
        })
    }

    /// Ce que ce modèle fait (`tasks` de sa famille).
    pub fn fait_la_tache(&self, workflow: &Value, tache: &str) -> bool {
        liste(self.famille(workflow), "tasks")
            .iter()
            .any(|t| t.as_str() == Some(tache))
    }

    /// Les longueurs qu'un modèle vidéo sait faire, en images, de la plus courte à la plus longue, avec les secondes que
    /// chacune donne ; pour une suite, celles qu'elle ajoute.
    pub fn longueurs_en_images(&self, workflow: &Value, suite: bool) -> Vec<(f64, f64)> {
        if !vaut(Some(workflow), "mediaType", "video") {
            return Vec::new();
        }
        let fps = Self::images_par_seconde(workflow);
        let repris = if suite { self.recouvrement(workflow) } else { 0.0 };
        let mut longueurs: Vec<(f64, f64)> = self
            .nombres_d_images(workflow)
            .into_iter()
            .map(|images| (images, (images - repris) / fps))
            .filter(|(_, secondes)| *secondes > 0.0)
            .collect();
        longueurs.sort_by(|a, b| a.0.total_cmp(&b.0));
        longueurs
    }
}
