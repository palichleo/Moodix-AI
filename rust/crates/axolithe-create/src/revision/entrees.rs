//! Les entrées de la carte changées par l'utilisateur : un autre rôle, une de plus, une de moins.

use axolithe_agent::catalogue::{Catalogue, Fournies, et_liste, ou_liste, sujets_pris};
use axolithe_core::{Code, Probleme};
use axolithe_models::familles::Familles;
use axolithe_models::workflows::Workflow;
use serde_json::{Map, Value, json};

use super::roles::entrees_par_role;
use crate::createur::Createur;
use crate::entrees::{champs_de_source, lache};
use crate::proposition::{etiquette_de_role, role_de_famille, roles_movibles};

/// Des entrées d'une proposition, résolues.
type Entrees = Vec<Map<String, Value>>;

/// Le nom d'une entrée après « ne prend pas » (`none`).
fn aucun(etiquette: &str) -> String {
    let bas = etiquette.to_lowercase();
    if bas.starts_with(['a', 'e', 'i', 'o', 'u', 'y', 'à', 'â', 'é', 'è', 'ê', 'î', 'ô', 'û']) {
        format!("d’{bas}")
    } else {
        format!("de {bas}")
    }
}

/// Les entrées qu'une famille ne prend pas ensemble, dans les mots de l'utilisateur (`apartText`).
fn a_part_dit(familles: &Familles, pipeline: &str, groupes: &[Vec<&Value>]) -> String {
    let mut noms: Vec<String> = Vec::new();
    for place in groupes.iter().flatten() {
        let role = place.get("role").and_then(Value::as_str).unwrap_or_default();
        let nom = etiquette_de_role(familles, pipeline, role).to_lowercase();
        if !noms.contains(&nom) {
            noms.push(nom);
        }
    }
    et_liste(&noms)
}

impl Createur {
    /// L'utilisateur donne à une entrée un autre rôle (`#moveReferences`).
    pub(super) fn deplacer(
        &self,
        familles: &Familles,
        workflow: &Workflow,
        args: &mut Map<String, Value>,
        actuelles: &[Map<String, Value>],
        changements: &Value,
        verbe: &str,
    ) -> Result<Vec<Map<String, Value>>, Probleme> {
        let invalide = || Probleme::new(Code::RolesDesEntreesInvalides);
        let liste = changements
            .as_array()
            .filter(|l| l.len() <= actuelles.len())
            .ok_or_else(invalide)?;
        let valeur = workflow.clone().en_valeur();
        let catalogue = Catalogue {
            workflows: &[],
            familles,
        };
        let pipeline = workflow.pipeline();
        let mut voulus: Vec<String> = actuelles
            .iter()
            .map(|e| e.get("role").and_then(Value::as_str).unwrap_or_default().to_string())
            .collect();
        for changement in liste {
            let rang = axolithe_agent::valeur::entier(changement.get("index"))
                .filter(|r| *r >= 0)
                .map(|r| r as usize);
            let (Some(rang), Some(role)) = (
                rang.filter(|r| *r < actuelles.len()),
                changement.get("role").and_then(Value::as_str),
            ) else {
                return Err(invalide());
            };
            let options = roles_movibles(&catalogue, &valeur, verbe, &voulus_initial(actuelles, rang));
            let cible = options.iter().find(|r| *r == role).or_else(|| {
                options.iter().find(|r| {
                    role_de_famille(familles, pipeline, r)
                        .and_then(|d| d.get("as"))
                        .and_then(Value::as_str)
                        == Some(role)
                })
            });
            let Some(cible) = cible else {
                return Err(Probleme::new(Code::EntreeNePeutPasPrendreCeRole)
                    .avec("etiquette", axolithe_agent::valeur::dit(actuelles[rang].get("label")))
                    .avec("nom", workflow.nom()));
            };
            voulus[rang] = cible.clone();
        }
        let mut utilisees: Vec<String> = Vec::new();
        let mut places = Vec::new();
        for (rang, role) in voulus.iter().enumerate() {
            let place = workflow.places().iter().find(|p| {
                p.get("role").and_then(Value::as_str) == Some(role)
                    && !utilisees
                        .iter()
                        .any(|u| Some(u.as_str()) == p.get("id").and_then(Value::as_str))
            });
            let Some(id) = place.and_then(|p| p.get("id")).and_then(Value::as_str) else {
                return Err(Probleme::new(Code::PlusDePlacePour)
                    .avec("etiquette", axolithe_agent::valeur::dit(actuelles[rang].get("label")))
                    .avec("role", etiquette_de_role(familles, pipeline, role).to_lowercase())
                    .avec("nom", workflow.nom()));
            };
            utilisees.push(id.to_string());
            places.push(id.to_string());
        }
        let refs: Vec<&str> = places.iter().map(String::as_str).collect();
        let a_part = catalogue.entrees_a_part(&valeur, &refs);
        if !a_part.is_empty() {
            return Err(Probleme::new(Code::EntreesPasEnsemble)
                .avec("nom", workflow.nom())
                .avec("quoi", a_part_dit(familles, pipeline, &a_part)));
        }
        let donnees = args
            .get("references")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        if donnees.len() != actuelles.len() {
            return Err(invalide());
        }
        args.insert(
            "references".into(),
            Value::Array(
                donnees
                    .into_iter()
                    .enumerate()
                    .map(|(rang, mut r)| {
                        if let Some(o) = r.as_object_mut() {
                            o.insert("input".into(), json!(places[rang]));
                        }
                        r
                    })
                    .collect(),
            ),
        );
        Ok(actuelles
            .iter()
            .enumerate()
            .map(|(rang, e)| {
                let mut e = e.clone();
                e.insert("input".into(), json!(places[rang]));
                e.insert("role".into(), json!(voulus[rang]));
                e
            })
            .collect())
    }

    /// Une entrée ajoutée sur la carte (`#addReference`) : une prise ou une référence du projet, dans la première place
    /// libre de son rôle ; toutes prises, elle remplace la première entrée de ce rôle.
    #[allow(clippy::too_many_arguments, reason = "ce que la révision a déjà lu, passé tel quel")]
    pub(super) async fn ajouter(
        &self,
        familles: &Familles,
        workflow: &Workflow,
        args: &mut Map<String, Value>,
        actuelles: &[Map<String, Value>],
        ajout: &Value,
        conversation: &str,
        verbe: &str,
    ) -> Result<Vec<Map<String, Value>>, Probleme> {
        let invalide = || Probleme::new(Code::EntreeInvalide);
        let role = ajout.get("role").and_then(Value::as_str).ok_or_else(invalide)?;
        let source = ajout.get("source").and_then(Value::as_object).ok_or_else(invalide)?;
        let valeur = workflow.clone().en_valeur();
        let catalogue = Catalogue {
            workflows: &[],
            familles,
        };
        let pipeline = workflow.pipeline();
        let nomme = |place: &Value| {
            let r = place.get("role").and_then(Value::as_str).unwrap_or_default();
            r == role
                || role_de_famille(familles, pipeline, r)
                    .and_then(|d| d.get("as"))
                    .and_then(Value::as_str)
                    == Some(role)
        };
        let places: Vec<&Value> = catalogue
            .places_du_verbe(&valeur, verbe)
            .into_iter()
            .filter(|p| nomme(p))
            .collect();
        if places.is_empty() {
            let etiquette = workflow
                .places()
                .iter()
                .filter(|p| nomme(p))
                .filter_map(|p| p.get("role").and_then(Value::as_str))
                .map(|r| etiquette_de_role(familles, pipeline, r))
                .next();
            return Err(match etiquette {
                Some(etiquette) if verbe == "extend_video" => Probleme::new(Code::NePrendPasPourLaSuite)
                    .avec("nom", workflow.nom())
                    .avec("quoi", aucun(&etiquette)),
                Some(_) | None => Probleme::new(Code::NePrendPasDImageIci).avec("nom", workflow.nom()),
            });
        }
        let mut liste = actuelles.to_vec();
        let mut donnees = args
            .get("references")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let id_de = |p: &Value| p.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
        let libre = places
            .iter()
            .find(|p| !liste.iter().any(|e| e.get("input") == p.get("id")));
        let place = match libre {
            Some(p) => id_de(p),
            None => {
                let remplacee = liste
                    .iter()
                    .position(|e| places.iter().any(|p| p.get("id") == e.get("input")))
                    .unwrap_or(0);
                let id = liste[remplacee]
                    .get("input")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                liste.remove(remplacee);
                if remplacee < donnees.len() {
                    donnees.remove(remplacee);
                }
                id
            }
        };
        let mut tenues: Vec<&str> = liste
            .iter()
            .filter_map(|e| e.get("input").and_then(Value::as_str))
            .collect();
        tenues.push(&place);
        let a_part = catalogue.entrees_a_part(&valeur, &tenues);
        if !a_part.is_empty() {
            return Err(Probleme::new(Code::EntreesPasEnsemble)
                .avec("nom", workflow.nom())
                .avec("quoi", a_part_dit(familles, pipeline, &a_part)));
        }
        let mut reference = Map::new();
        reference.insert("input".into(), json!(place));
        if let Some(sortie) = source.get("output").and_then(Value::as_str) {
            reference.insert("output_id".into(), json!(sortie));
            if let Some(rang) = axolithe_agent::valeur::entier(source.get("index")).filter(|r| *r > 0) {
                reference.insert("output_index".into(), json!(rang));
            }
            if let Some(c) = source
                .get("conversation")
                .and_then(Value::as_str)
                .filter(|c| *c != conversation)
            {
                reference.insert("output_conversation".into(), json!(c));
            }
        } else if let Some(ressource) = source.get("resource").and_then(Value::as_str) {
            reference.insert("resource_id".into(), json!(ressource));
        } else {
            return Err(invalide());
        }
        let arguments = json!({ "references": [Value::Object(reference.clone())] });
        let mut resolues = self.resoudre(workflow, &arguments, conversation, &[]).await?;
        let resolue = resolues.pop().ok_or_else(invalide)?;
        donnees.push(Value::Object(reference));
        args.insert("references".into(), Value::Array(donnees));
        liste.push(resolue);
        Ok(liste)
    }

    /// Une entrée retirée de la carte (`#removeInput`) : les autres replacées, ce qui était grisé à côté part quand
    /// son modèle le prend maintenant. Jamais une entrée dont le workflow a besoin, ni le clip qu'une suite continue.
    #[allow(clippy::too_many_arguments, reason = "ce que la révision a déjà lu, passé tel quel")]
    pub(super) fn retirer_une_entree(
        &self,
        familles: &Familles,
        workflow: &Workflow,
        verbe: &str,
        args: &mut Map<String, Value>,
        entrees: &[Map<String, Value>],
        tenues: &[Map<String, Value>],
        retrait: &Value,
        modeles: Option<&[Value]>,
    ) -> Result<(Entrees, Entrees), Probleme> {
        let invalide = || Probleme::new(Code::EntreeInvalide);
        let envoyee = retrait.get("input");
        let tenue = retrait.get("held");
        if !retrait.is_object() || envoyee.is_some() == tenue.is_some() {
            return Err(invalide());
        }
        let rang = axolithe_agent::valeur::entier(envoyee.or(tenue))
            .filter(|r| *r >= 0)
            .map(|r| r as usize);
        let liste = if envoyee.is_some() { entrees } else { tenues };
        let Some(rang) = rang.filter(|r| *r < liste.len()) else {
            return Err(invalide());
        };
        let pipeline = workflow.pipeline();
        if envoyee.is_some() {
            let reference = &entrees[rang];
            let place = workflow.places().iter().find(|p| p.get("id") == reference.get("input"));
            let role = reference.get("role").and_then(Value::as_str).unwrap_or_default();
            let comme = role_de_famille(familles, pipeline, role)
                .and_then(|r| r.get("as"))
                .and_then(Value::as_str)
                .unwrap_or_default();
            let requis = axolithe_agent::textes::taches()
                .get(verbe)
                .and_then(|t| t.get("roles"))
                .and_then(|r| r.get(comme))
                .and_then(|r| r.get("required"));
            if place.is_some_and(|p| axolithe_store::js::vrai(p.get("required"))) || axolithe_store::js::vrai(requis) {
                let nom = place
                    .and_then(|p| p.get("name"))
                    .filter(|n| axolithe_store::js::vrai(Some(n)))
                    .or_else(|| reference.get("label"));
                return Err(Probleme::new(Code::WorkflowNeSeFaitPasSans)
                    .avec("nom", workflow.nom())
                    .avec("entree", axolithe_agent::valeur::dit(nom)));
            }
        }
        let gardees: Vec<Map<String, Value>> = entrees
            .iter()
            .enumerate()
            .filter(|(r, _)| envoyee.is_none() || *r != rang)
            .map(|(_, e)| e.clone())
            .collect();
        let tenues_gardees: Vec<Map<String, Value>> = tenues
            .iter()
            .enumerate()
            .filter(|(r, _)| tenue.is_none() || *r != rang)
            .map(|(_, e)| e.clone())
            .collect();
        let par_role = entrees_par_role(familles, workflow, verbe, &gardees, &tenues_gardees);
        self.replacer(familles, workflow, verbe, args, &par_role, modeles)
    }

    /// Les entrées de la carte replacées dans le workflow (`#placeInputs`).
    fn replacer(
        &self,
        familles: &Familles,
        workflow: &Workflow,
        verbe: &str,
        args: &mut Map<String, Value>,
        entrees: &Fournies,
        modeles: Option<&[Value]>,
    ) -> Result<(Entrees, Entrees), Probleme> {
        let valeur = workflow.clone().en_valeur();
        let catalogue = Catalogue {
            workflows: &[],
            familles,
        };
        let placement = catalogue.placer(&valeur, entrees, verbe);
        if let Some(manque) = &placement.manque {
            return Err(Probleme::new(Code::WorkflowNeSeFaitPasSans)
                .avec("nom", workflow.nom())
                .avec("entree", manque.clone()));
        }
        let autres: Vec<String> = modeles
            .unwrap_or_default()
            .iter()
            .filter(|m| {
                m.get("family").and_then(Value::as_str) != Some(workflow.pipeline())
                    && !axolithe_store::js::vrai(m.get("off"))
            })
            .filter(|m| sujets_pris(m.get(verbe).and_then(|e| e.get("roles"))) > 0.0)
            .map(|m| axolithe_agent::valeur::dit(m.get("name")))
            .collect();
        let autres = ou_liste(&autres);
        let element = |role: &str, rang: usize| {
            entrees
                .iter()
                .find(|(r, _)| r == role)
                .and_then(|(_, l)| l.get(rang))
                .cloned()
                .unwrap_or_default()
        };
        let references: Vec<Map<String, Value>> = placement
            .placees
            .iter()
            .map(|p| {
                let mut e = lache(&element(&p.role, p.rang));
                e.insert("input".into(), p.place.get("id").cloned().unwrap_or(Value::Null));
                e.insert("role".into(), p.place.get("role").cloned().unwrap_or(Value::Null));
                e
            })
            .collect();
        let donnees: Vec<Value> = placement
            .placees
            .iter()
            .map(|p| {
                let mut d = Map::new();
                d.insert("input".into(), p.place.get("id").cloned().unwrap_or(Value::Null));
                d.extend(champs_de_source(&element(&p.role, p.rang)));
                Value::Object(d)
            })
            .collect();
        let tenues: Vec<Map<String, Value>> = placement
            .laissees
            .iter()
            .map(|l| {
                let item = element(&l.role, l.rang);
                let mut t = lache(&item);
                t.insert("as".into(), json!(l.role));
                t.insert("media".into(), item.get("media").cloned().unwrap_or(Value::Null));
                t.insert("kind".into(), json!(l.pourquoi.genre()));
                t.insert(
                    "why".into(),
                    json!(catalogue.pourquoi_laissee(&valeur, verbe, &l.role, l.pourquoi, workflow.nom(), &autres)),
                );
                t
            })
            .collect();
        args.insert("references".into(), Value::Array(donnees));
        Ok((references, tenues))
    }
}

/// Le rôle qu'a l'entrée `rang` avant tout changement.
fn voulus_initial(actuelles: &[Map<String, Value>], rang: usize) -> String {
    actuelles[rang]
        .get("role")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}
