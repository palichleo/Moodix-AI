//! Le catalogue des workflows (`NativeWorkflowCatalog`) : ceux que Moodix livre (`runner/workflows`, remplacés par une
//! mise à jour) et ceux de l'utilisateur (`workflow/` des données : les siens, et ses versions de ceux livrés, sous le
//! même identifiant), qu'une mise à jour ne touche jamais.
//!
//! - Un workflow livré que l'utilisateur a modifié reste le sien, seul listé : une mise à jour qui change la version
//!   livrée ne liste rien à côté. « Rétablir les réglages de Moodix » reprend celle de Moodix. Une copie qui ne se
//!   lit plus ne cache rien : celle livrée est listée à sa place.
//! - Un workflow livré nommé comme un des siens est listé « … V2 » (puis V3…).
//! - Un workflow livré que l'utilisateur a supprimé (la page le pouvait) reste caché jusqu'à ce qu'une mise à jour le
//!   change.
//!
//! Ce sur quoi chaque modification se fondait, ce qui est caché et quand chaque partie a changé (`Etat`) est gardé par
//! l'appelant (une ligne `workflow-natives` de la base) : le catalogue le lit et rend celui à écrire.
//!
//! Un fichier de l'utilisateur abîmé ne fait rien planter (il est laissé de côté et dit) et n'est jamais écrasé :
//! enregistrer par-dessus le met d'abord à part (`<id>.illisible-<instant>.json`, que le catalogue ne lit pas).

use std::fs;
use std::path::{Path, PathBuf};

use moodix_core::fichiers::ecrire_entier;
use moodix_core::json::{self, vrai};
use moodix_core::{Code, Probleme};
use serde_json::{Map, Value, json};

use super::regles::{self, empreinte, famille, parties_changees, stabiliser};
use super::travail::{self, DemandeFichier, EchecFichier, Fichiers, Options, composant_non_fixe, dans_l_ordre};
use super::{Illisible, Origine, Workflow, fichiers_du_dossier, identifiant, lire_json, liste_de, objet_de, refus};
use crate::familles::Familles;
use crate::registre::ecart_tokenizer;

/// Ce que les versions d'un modèle font d'un workflow (lib/model-versions.mjs) : un workflow livré est listé tel
/// qu'il est fait avec la version de son modèle que l'utilisateur garde.
pub trait Versions {
    /// `fitted(workflow, { own })` : quand le fichier de son modèle n'est plus là et qu'un autre le remplace, avec
    /// les réglages de celui-là.
    fn ajuste(&self, workflow: Workflow, sien: bool) -> Result<Workflow, Probleme>;
    /// `applied(workflow)` : le workflow livré, fait avec la version gardée.
    fn applique(&self, workflow: Workflow) -> Result<Workflow, Probleme>;
}

/// L'état des workflows (`workflow-natives.json`) : sur quoi chaque modification se fondait, ce qui est caché, et
/// quand l'utilisateur a changé chaque partie de chaque workflow (en millisecondes).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Etat {
    pub base: Map<String, Value>,
    pub caches: Map<String, Value>,
    pub changes: Map<String, Value>,
}

impl Etat {
    /// L'état tel qu'il est gardé. `strict` : un état qui ne se lit pas est une erreur (on ne l'écrase pas), au lieu
    /// d'un état vide.
    pub fn lire(garde: Option<&Value>, strict: bool) -> Result<Etat, Probleme> {
        let Some(garde) = garde else {
            return Ok(Etat::default());
        };
        let champs = ["basedOn", "hidden", "changed"];
        let illisible = !garde.is_object()
            || champs
                .iter()
                .any(|cle| garde.get(*cle).is_some_and(|champ| !champ.is_object()));
        if strict && illisible {
            return Err(Probleme::new(Code::EtatWorkflowsIllisible));
        }
        let objet = |cle: &str| garde.get(cle).and_then(Value::as_object).cloned().unwrap_or_default();
        Ok(Etat {
            base: objet("basedOn"),
            caches: objet("hidden"),
            changes: objet("changed"),
        })
    }

    /// Ce qui se garde (`#saveState`).
    pub fn en_valeur(&self) -> Value {
        let mut garde = Map::new();
        garde.insert("schemaVersion".into(), json!(1));
        garde.insert("basedOn".into(), Value::Object(self.base.clone()));
        garde.insert("hidden".into(), Value::Object(self.caches.clone()));
        if !self.changes.is_empty() {
            garde.insert("changed".into(), Value::Object(self.changes.clone()));
        }
        Value::Object(garde)
    }

    /// Les parties d'un workflow que l'utilisateur vient de changer, à cet instant (`#touch`).
    fn toucher(&mut self, id: &str, avant: &Value, apres: &Value, maintenant: i64) -> bool {
        let parties = parties_changees(Some(avant), Some(apres));
        if parties.is_empty() {
            return false;
        }
        let mut quand = self
            .changes
            .get(id)
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        for partie in parties {
            quand.insert(partie, json!(maintenant));
        }
        self.changes.insert(id.to_string(), Value::Object(quand));
        true
    }
}

/// Un workflow listé, et d'où il vient.
#[derive(Debug, Clone)]
pub struct Entree {
    pub id: String,
    pub origine: Origine,
    pub chemin: PathBuf,
    pub workflow: Workflow,
}

/// Ce que `entrees` lit.
#[derive(Debug, Clone, Default)]
pub struct Lus {
    pub entrees: Vec<Entree>,
    pub ecartes: Vec<String>,
    pub livres: Vec<(String, PathBuf)>,
}

/// Ce que le registre des fichiers dit d'un workflow : les composants pris dans les dossiers des réglages.
pub type Automatiques = Map<String, Value>;

/// Pourquoi les fichiers d'un workflow ne vont pas : la raison, et si c'est seulement un fichier absent (qu'un
/// workflow livré propose alors de télécharger).
#[derive(Debug)]
pub struct FichiersRefuses {
    pub probleme: Probleme,
    pub manquant: bool,
}

/// Ce qu'un enregistrement demande à côté du workflow : ses fichiers, le nom du fichier qu'un identifiant désigne dans
/// le registre, les versions des modèles et l'instant (en millisecondes).
pub struct Enregistrement<'a> {
    pub fichiers: &'a dyn Fichiers,
    pub nom_du_fichier: &'a dyn Fn(&str) -> Option<String>,
    pub versions: Option<&'a dyn Versions>,
    pub maintenant: i64,
}

/// Ce que `adopter_livres` a fait : les copies retirées, celles gardées, et l'état à écrire s'il a changé.
#[derive(Debug, Default)]
pub struct Adoption {
    pub retirees: Vec<String>,
    pub gardees: Vec<String>,
    pub etat: Option<Etat>,
}

/// Le catalogue : le dossier de l'utilisateur et celui des workflows livrés.
#[derive(Debug, Clone)]
pub struct Catalogue {
    dossier: PathBuf,
    livres: Option<PathBuf>,
}

/// `sameName` : un nom sans espaces autour, en minuscules.
fn meme_nom(nom: &str) -> String {
    json::sans_espaces_autour(nom).to_lowercase()
}

/// Ce que l'exécuteur dit qu'il manque ici pour une famille (« Krea2 demande une carte graphique NVIDIA… », par
/// l'étiquette de sa famille), dit sous le nom du modèle listé (« Krea 2 ») ; seulement l'étiquette entière, au
/// début de la raison (`namedReason`).
pub fn raison_nommee(raison: &str, etiquette: &str, nom: &str) -> String {
    if etiquette.is_empty() || nom.is_empty() || etiquette == nom {
        return raison.to_string();
    }
    match raison.strip_prefix(etiquette).filter(|reste| reste.starts_with(' ')) {
        Some(reste) => format!("{nom}{reste}"),
        None => raison.to_string(),
    }
}

/// Les LoRA d'un workflow nommés comme le workflow livré les nomme (`nameLoras`) : un LoRA écrit sans le nom de son
/// fichier prend celui que le workflow livré donne au même LoRA.
fn nommer_loras(workflow: Workflow, livre: Option<&Workflow>) -> Workflow {
    let Some(livre) = livre else {
        return workflow;
    };
    let mut objet = workflow.objet().clone();
    if let Some(Value::Array(loras)) = objet.get_mut("loras") {
        for lora in loras.iter_mut().filter_map(Value::as_object_mut) {
            if vrai(lora.get("file")) {
                continue;
            }
            let pareil = livre
                .loras()
                .iter()
                .find(|autre| autre.get("id") == lora.get("id") && autre.get("asset") == lora.get("asset"));
            if let Some(fichier) = pareil.and_then(|autre| autre.get("file")).filter(|f| vrai(Some(f))) {
                lora.insert("file".into(), fichier.clone());
            }
        }
    }
    Workflow::verifie(objet)
}

fn nom_de(chemin: &Path) -> String {
    chemin
        .file_name()
        .map(|nom| nom.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn identifiants(politique: &Map<String, Value>) -> Vec<&str> {
    if politique.get("policy").and_then(Value::as_str) == Some("fixed") {
        politique.get("asset").and_then(Value::as_str).into_iter().collect()
    } else {
        liste_de(politique.get("choices"))
            .iter()
            .filter_map(Value::as_str)
            .collect()
    }
}

/// Vérifie que chaque fichier d'un workflow est là et est le bon (`checkAssets`). Rend les composants dont le
/// fichier a été pris dans les dossiers des réglages, par rôle : `{ textEncoder: "nom" }`.
pub fn verifier_fichiers(
    workflow: &Workflow,
    fichiers: &dyn Fichiers,
    familles: &Familles,
) -> Result<Automatiques, FichiersRefuses> {
    let autre = |probleme| FichiersRefuses {
        probleme,
        manquant: false,
    };
    let manifeste = famille(familles, workflow.pipeline()).map_err(autre)?;
    let specs = objet_de(manifeste.get("components"));
    let pipeline = workflow.pipeline();
    let mut automatiques = Map::new();
    let mut chemins: Vec<(String, PathBuf)> = Vec::new();
    let chemin_de = |chemins: &[(String, PathBuf)], role: Option<&str>| -> Option<PathBuf> {
        role.and_then(|role| chemins.iter().find(|(sien, _)| sien == role).map(|(_, c)| c.clone()))
    };
    let vocabulaire_de = |role: &str| {
        specs
            .get(role)
            .and_then(|spec| spec.get("vocabularyOf"))
            .and_then(Value::as_str)
    };
    // Dit dans les mots de l'utilisateur : quel fichier, pour quoi, et s'il manque ou si ce n'est pas le bon.
    let utilisable = |id: &str,
                      role: &str,
                      fichier: Option<&str>,
                      etiquette: &str,
                      chemins: &mut Vec<(String, PathBuf)>,
                      automatiques: &mut Map<String, Value>|
     -> Result<(), FichiersRefuses> {
        let encodeur = chemin_de(chemins, vocabulaire_de(role));
        let demande = DemandeFichier {
            sorte: role,
            famille: pipeline,
            fichier,
            encodeur: encodeur.as_deref(),
        };
        match fichiers.resoudre(id, demande) {
            Ok(trouve) => {
                if !chemins.iter().any(|(sien, _)| sien == role) {
                    chemins.push((role.to_string(), trouve.chemin.clone()));
                }
                if trouve.automatique {
                    automatiques.insert(role.to_string(), Value::String(nom_de(&trouve.chemin)));
                }
                Ok(())
            }
            Err(echec) => {
                let nom = fichier.map(|f| format!(" ({f})")).unwrap_or_default();
                Err(match echec {
                    EchecFichier::Absent(_) => FichiersRefuses {
                        probleme: Probleme::new(Code::FichierIntrouvablePour)
                            .avec("quoi", etiquette)
                            .avec("nom", nom),
                        manquant: true,
                    },
                    EchecFichier::Refuse(probleme) => FichiersRefuses {
                        probleme: Probleme::new(Code::FichierIncompatiblePour)
                            .avec("quoi", etiquette)
                            .avec("nom", nom)
                            .avec("raison", probleme.texte()),
                        manquant: false,
                    },
                })
            }
        }
    };
    for (role, politique) in dans_l_ordre(workflow.composants().iter(), specs) {
        let spec = objet_de(specs.get(role));
        let politique = objet_de(Some(politique));
        let fichier = politique.get("file").and_then(Value::as_str);
        let etiquette = spec
            .get("label")
            .and_then(Value::as_str)
            .filter(|label| !label.is_empty())
            .unwrap_or(role);
        for id in identifiants(politique) {
            // Un composant facultatif dont le fichier n'est pas là n'est simplement pas pris.
            if spec.get("required") != Some(&Value::Bool(true)) {
                let encodeur = chemin_de(&chemins, vocabulaire_de(role));
                let demande = DemandeFichier {
                    sorte: role,
                    famille: pipeline,
                    fichier,
                    encodeur: encodeur.as_deref(),
                };
                if travail::absent(fichiers, id, demande) {
                    continue;
                }
            }
            utilisable(id, role, fichier, etiquette, &mut chemins, &mut automatiques)?;
        }
    }
    // Un composant requis que le workflow ne fixe pas : les dossiers des réglages en répondent.
    for (role, spec) in dans_l_ordre(specs.iter(), specs) {
        let spec = objet_de(Some(spec));
        if spec.get("required") != Some(&Value::Bool(true)) || workflow.composants().contains_key(role) {
            continue;
        }
        let encodeur = chemin_de(&chemins, vocabulaire_de(role));
        let trouve = composant_non_fixe(fichiers, spec, role, pipeline, encodeur.as_deref()).map_err(autre)?;
        automatiques.insert(role.clone(), Value::String(nom_de(&trouve.chemin)));
        chemins.retain(|(sien, _)| sien != role);
        chemins.push((role.clone(), trouve.chemin));
    }
    for lora in workflow.loras() {
        let asset = lora.get("asset").and_then(Value::as_str).unwrap_or_default();
        let id = lora.get("id").and_then(Value::as_str).unwrap_or_default();
        utilisable(
            asset,
            "lora",
            lora.get("file").and_then(Value::as_str),
            &format!("LoRA {id}"),
            &mut chemins,
            &mut automatiques,
        )?;
    }
    // Un tokenizer d'une autre famille de modèles n'échoue pas : il donne en silence les mauvais jetons.
    for (role, spec) in specs {
        let Some(sorte_encodeur) = spec.get("vocabularyOf").and_then(Value::as_str) else {
            continue;
        };
        let (Some(encodeur), Some(tokenizer)) = (workflow.composant(sorte_encodeur), workflow.composant(role)) else {
            continue;
        };
        for id_tokenizer in identifiants(tokenizer) {
            let chemin_encodeur = chemin_de(&chemins, Some(sorte_encodeur));
            let demande = DemandeFichier {
                sorte: role,
                famille: pipeline,
                fichier: tokenizer.get("file").and_then(Value::as_str),
                encodeur: chemin_encodeur.as_deref(),
            };
            let trouve = fichiers
                .resoudre(id_tokenizer, demande)
                .map_err(|echec| autre(echec.en_probleme()))?;
            let Some(vocabulaire) = trouve.vocabulaire else {
                continue;
            };
            for id_encodeur in identifiants(encodeur) {
                let demande = DemandeFichier {
                    sorte: sorte_encodeur,
                    famille: pipeline,
                    fichier: encodeur.get("file").and_then(Value::as_str),
                    encodeur: None,
                };
                let chemin = fichiers
                    .resoudre(id_encodeur, demande)
                    .map_err(|echec| autre(echec.en_probleme()))?
                    .chemin;
                // Un encodeur illisible est dit par ses propres vérifications ; ici, les vocabulaires seulement.
                let lignes = fichiers.vocabulaire_encodeur(&chemin);
                if let Some(ecart) = ecart_tokenizer(vocabulaire, lignes) {
                    return Err(autre(ecart));
                }
            }
        }
    }
    Ok(automatiques)
}

/// Ce que la machine dit d'une famille (`capabilities[family]`) : `true`, ou `{ ready, reason, hardware, engine }`.
pub type Capacites = Map<String, Value>;

impl Catalogue {
    pub fn new(dossier: &Path, livres: Option<&Path>) -> Self {
        Catalogue {
            dossier: dossier.to_path_buf(),
            livres: livres.map(Path::to_path_buf),
        }
    }

    pub fn dossier(&self) -> &Path {
        &self.dossier
    }

    fn fichiers_livres(&self) -> Result<Vec<(String, PathBuf)>, Probleme> {
        match &self.livres {
            Some(livres) => fichiers_du_dossier(livres),
            None => Ok(Vec::new()),
        }
    }

    /// Chaque workflow listé, et d'où il vient (`#entries`).
    pub fn entrees(&self, familles: &Familles, etat: &Etat, versions: Option<&dyn Versions>) -> Result<Lus, Probleme> {
        let siens = fichiers_du_dossier(&self.dossier)?;
        let livres = self.fichiers_livres()?;
        let mut ecartes = Vec::new();
        // Ceux livrés d'abord : une copie de l'utilisateur nomme ses LoRA comme eux.
        let mut originaux: Vec<(String, Result<Workflow, Probleme>)> = Vec::new();
        for (id, chemin) in &livres {
            originaux.push((id.clone(), super::lire(chemin, id, familles)));
        }
        let original = |id: &str| {
            originaux
                .iter()
                .find(|(sien, _)| sien == id)
                .and_then(|(_, lu)| lu.as_ref().ok())
        };
        let mut entrees = Vec::new();
        for (id, chemin) in &siens {
            let lu = super::lire(chemin, id, familles).and_then(|ecrit| {
                let ecrit = nommer_loras(ecrit, original(id));
                match versions {
                    Some(versions) => versions.ajuste(ecrit, true),
                    None => Ok(ecrit),
                }
            });
            match lu {
                Ok(workflow) => entrees.push(Entree {
                    id: id.clone(),
                    origine: if livres.iter().any(|(livre, _)| livre == id) {
                        Origine::Modifie
                    } else {
                        Origine::Utilisateur
                    },
                    chemin: chemin.clone(),
                    workflow,
                }),
                Err(erreur) => ecartes.push(format!("Skipped workflow {id}.json: {}", erreur.texte())),
            }
        }
        let gardes: Vec<String> = entrees.iter().map(|entree| entree.id.clone()).collect();
        let mut pris: Vec<String> = entrees.iter().map(|entree| meme_nom(entree.workflow.nom())).collect();
        for (id, chemin) in &livres {
            let workflow = match originaux.iter().find(|(sien, _)| sien == id).map(|(_, lu)| lu) {
                Some(Ok(workflow)) => workflow.clone(),
                Some(Err(erreur)) => {
                    ecartes.push(format!("Skipped shipped workflow {id}.json: {}", erreur.texte()));
                    continue;
                }
                None => continue,
            };
            let trace = empreinte(&workflow.clone().en_valeur());
            // Modifié par l'utilisateur : le sien est celui du modèle, quoi qu'une mise à jour livre depuis.
            if gardes.contains(id) || etat.caches.get(id).and_then(Value::as_str) == Some(trace.as_str()) {
                continue;
            }
            let mut nom = workflow.nom().to_string();
            let mut version = 2;
            while pris.contains(&meme_nom(&nom)) {
                nom = format!("{} V{version}", workflow.nom());
                version += 1;
            }
            pris.push(meme_nom(&nom));
            let liste = if nom == workflow.nom() {
                workflow
            } else {
                let mut objet = workflow.objet().clone();
                objet.insert("id".into(), Value::String(id.clone()));
                objet.insert("name".into(), Value::String(nom));
                regles::verifier(&Value::Object(objet), familles)?
            };
            let fait = match versions {
                Some(versions) => versions.applique(liste)?,
                None => liste,
            };
            entrees.push(Entree {
                id: id.clone(),
                origine: Origine::Livre,
                chemin: chemin.clone(),
                workflow: fait,
            });
        }
        Ok(Lus {
            entrees,
            ecartes,
            livres,
        })
    }

    /// Les workflows tels qu'ils sont écrits, leurs fichiers pas cherchés (`definitions`).
    pub fn definitions(
        &self,
        familles: &Familles,
        etat: &Etat,
        versions: Option<&dyn Versions>,
    ) -> Result<Vec<Workflow>, Probleme> {
        Ok(self
            .entrees(familles, etat, versions)?
            .entrees
            .into_iter()
            .map(|entree| entree.workflow)
            .collect())
    }

    /// Le workflow `id` (`read`) ; une création faite avec un « V2 » d'avant nomme `<id>-<12 chiffres>` : c'est
    /// celui de cet identifiant.
    pub fn lire(
        &self,
        id: &str,
        familles: &Familles,
        etat: &Etat,
        versions: Option<&dyn Versions>,
    ) -> Result<Workflow, Probleme> {
        identifiant(Some(&Value::String(id.to_string())), "workflow id")?;
        let entrees = self.entrees(familles, etat, versions)?.entrees;
        let ancien = id
            .len()
            .checked_sub(13)
            .filter(|coupe| *coupe > 0 && id.is_char_boundary(*coupe))
            .and_then(|coupe| {
                let (avant, fin) = id.split_at(coupe);
                let chiffres = fin.strip_prefix('-')?;
                (chiffres.len() == 12
                    && chiffres
                        .bytes()
                        .all(|o| o.is_ascii_digit() || (b'a'..=b'f').contains(&o)))
                .then_some(avant)
            });
        entrees
            .iter()
            .find(|entree| entree.id == id)
            .or_else(|| {
                entrees
                    .iter()
                    .find(|entree| Some(entree.id.as_str()) == ancien && entree.origine != Origine::Utilisateur)
            })
            .map(|entree| entree.workflow.clone())
            .ok_or_else(|| refus(format!("Workflow {id} not found")))
    }

    /// Le workflow `id` tel que Moodix le livre (`shippedOf`), quoi que l'utilisateur ait gardé ; rien s'il n'en
    /// livre pas.
    pub fn livre(&self, id: &str, familles: &Familles) -> Result<Option<Workflow>, Probleme> {
        identifiant(Some(&Value::String(id.to_string())), "workflow id")?;
        match self.fichiers_livres()?.into_iter().find(|(sien, _)| sien == id) {
            Some((_, chemin)) => super::lire(&chemin, id, familles).map(Some),
            None => Ok(None),
        }
    }

    /// Les workflows listés (`list`) : chacun avec d'où il vient, ce que Moodix livre d'un workflow modifié (les
    /// valeurs « de base » de sa page), et s'il peut être fait ici, sa raison sinon. Rend aussi ceux laissés de côté.
    pub fn liste(
        &self,
        familles: &Familles,
        etat: &Etat,
        versions: Option<&dyn Versions>,
        fichiers: &dyn Fichiers,
        capacites: &Capacites,
    ) -> Result<(Vec<Value>, Vec<String>), Probleme> {
        let Lus { entrees, ecartes, .. } = self.entrees(familles, etat, versions)?;
        let mut liste = Vec::new();
        for Entree {
            id, origine, workflow, ..
        } in entrees
        {
            let livre = match origine {
                Origine::Modifie => self.livre(&id, familles).ok().flatten(),
                Origine::Livre | Origine::Utilisateur => None,
            };
            let mut sortie = workflow.objet().clone();
            if origine != Origine::Utilisateur {
                sortie.insert("builtin".into(), json!(true));
            }
            if origine == Origine::Modifie {
                sortie.insert("customized".into(), json!(true));
            }
            if let Some(livre) = &livre {
                let mut base = Map::new();
                base.insert(
                    "description".into(),
                    livre.objet().get("description").cloned().unwrap_or(Value::Null),
                );
                base.insert(
                    "parameters".into(),
                    livre.objet().get("parameters").cloned().unwrap_or(Value::Null),
                );
                if let Some(profils) = livre.objet().get("profiles").filter(|p| vrai(Some(p))) {
                    base.insert("profiles".into(), profils.clone());
                }
                sortie.insert("base".into(), Value::Object(base));
            }
            if let Some(brouillon) = workflow.import_draft() {
                let mut resume = objet_de(Some(brouillon)).clone();
                resume.shift_remove("source");
                resume.shift_remove("extras");
                sortie.insert("importDraft".into(), Value::Object(resume));
                sortie.insert("importSummary".into(), json!(true));
                sortie.insert("ready".into(), json!(false));
                sortie.insert(
                    "unavailableReason".into(),
                    json!(Probleme::new(Code::BrouillonImporteAVerifier).texte()),
                );
                liste.push(Value::Object(sortie));
                continue;
            }
            let capacite = capacites.get(workflow.pipeline());
            let vraie = |cle: &str| capacite.and_then(|c| c.get(cle)) == Some(&Value::Bool(true));
            // Pourquoi le moteur ne fait pas cette famille ici, sous le nom de ce workflow.
            let dite = || {
                let etiquette = famille(familles, workflow.pipeline())
                    .ok()
                    .and_then(|m| m.get("label"))
                    .and_then(Value::as_str)
                    .unwrap_or_default();
                capacite
                    .and_then(|c| c.get("reason"))
                    .and_then(Value::as_str)
                    .map(|dite| raison_nommee(dite, etiquette, workflow.nom()))
                    .filter(|dite| !dite.is_empty())
            };
            let mut pret = false;
            let mut raison = Probleme::new(Code::MoteurIndisponibleFamille).texte();
            // Ce qui manque ici quels que soient les fichiers (une carte d'une marque) : grisé avec sa raison, et dit avant
            // les fichiers absents, que l'on téléchargerait pour rien.
            let mut materiel = vraie("hardware");
            // Seulement un fichier qui manque : un workflow livré propose alors de le télécharger.
            let mut fichier_manquant = false;
            // Seulement le moteur d'une installation neuve, que « Télécharger » apporte comme un fichier.
            let mut moteur_manquant = false;
            let mut automatiques = Map::new();
            match verifier_fichiers(&workflow, fichiers, familles) {
                Ok(trouves) => {
                    automatiques = trouves;
                    // Qu'il puisse être fait ici, proposé à Moodix AI ou non : « Proposé à Moodix AI » le retire
                    // seulement des outils de l'assistant, jamais du Studio.
                    pret = capacite == Some(&Value::Bool(true)) || vraie("ready");
                    if pret {
                        materiel = false;
                    } else {
                        raison = dite().unwrap_or(raison);
                        moteur_manquant = vraie("engine") && workflow.active();
                    }
                }
                Err(_) if materiel => raison = dite().unwrap_or(raison),
                Err(refuses) => {
                    raison = refuses.probleme.texte();
                    fichier_manquant = refuses.manquant && workflow.active();
                }
            }
            sortie.insert("ready".into(), json!(pret));
            if !pret {
                sortie.insert("unavailableReason".into(), json!(raison));
            }
            if materiel {
                sortie.insert("unavailableKind".into(), json!("hardware"));
            } else if fichier_manquant {
                sortie.insert("unavailableKind".into(), json!("files"));
            } else if moteur_manquant {
                sortie.insert("unavailableKind".into(), json!("engine"));
            }
            // Les fichiers pris dans les dossiers des réglages, que l'éditeur nomme.
            if !automatiques.is_empty() {
                sortie.insert("automatic".into(), Value::Object(automatiques));
            }
            liste.push(Value::Object(sortie));
        }
        Ok((liste, ecartes))
    }

    /// Les workflows livrés que l'utilisateur a supprimés (la page le pouvait), toujours cachés (`hiddenCount`).
    pub fn nombre_caches(&self, etat: &Etat) -> Result<usize, Probleme> {
        let livres = self.fichiers_livres()?;
        let livre = |id: &str| livres.iter().any(|(sien, _)| sien == id);
        Ok(etat
            .caches
            .keys()
            .filter(|id| {
                let court = id
                    .len()
                    .checked_sub(13)
                    .filter(|coupe| id.is_char_boundary(*coupe))
                    .map(|coupe| &id[..coupe]);
                livre(id) || court.is_some_and(livre)
            })
            .count())
    }

    /// Enregistre un workflow (`save`) : vérifié, ses réglages à lui, ses fichiers vérifiés et nommés. Un workflow
    /// livré enregistré sans changement reste livré (il suit les mises à jour). `nom_du_fichier(id)` : le nom du
    /// fichier qu'un identifiant désigne dans le registre. Rend le workflow gardé, et l'état à écrire s'il a changé.
    pub fn enregistrer(
        &self,
        entree: &Value,
        familles: &Familles,
        garde: Option<&Value>,
        avec: &Enregistrement<'_>,
    ) -> Result<(Workflow, Option<Etat>), Probleme> {
        let Enregistrement {
            fichiers,
            nom_du_fichier,
            versions,
            maintenant,
        } = *avec;
        let workflow = stabiliser(entree, familles)?;
        if workflow.import_draft().is_none() {
            verifier_fichiers(&workflow, fichiers, familles).map_err(|refuses| refuses.probleme)?;
        }
        // Les workflows gardés nomment leurs fichiers : ils marchent encore partagés ou déplacés.
        let mut objet = workflow.objet().clone();
        if let Some(Value::Object(composants)) = objet.get_mut("components") {
            for politique in composants.values_mut().filter_map(Value::as_object_mut) {
                if politique.get("policy").and_then(Value::as_str) != Some("fixed") {
                    continue;
                }
                let nom = politique.get("asset").and_then(Value::as_str).and_then(nom_du_fichier);
                if let Some(nom) = nom {
                    politique.insert("file".into(), Value::String(nom));
                }
            }
        }
        // Ses LoRA aussi : par le fichier enregistré pour chacun, sinon comme le workflow livré le nomme.
        if let Some(Value::Array(loras)) = objet.get_mut("loras") {
            for lora in loras.iter_mut().filter_map(Value::as_object_mut) {
                if let Some(nom) = lora.get("asset").and_then(Value::as_str).and_then(nom_du_fichier) {
                    lora.insert("file".into(), Value::String(nom));
                }
            }
        }
        let mut etat = Etat::lire(garde, true)?;
        let Lus { entrees, livres, .. } = self.entrees(familles, &etat, versions)?;
        let id = workflow.id().to_string();
        let chemin_livre = livres
            .iter()
            .find(|(sien, _)| *sien == id)
            .map(|(_, chemin)| chemin.clone());
        let mut workflow = Workflow::verifie(objet);
        if let Some(chemin) = &chemin_livre {
            workflow = nommer_loras(workflow, super::lire(chemin, &id, familles).ok().as_ref());
        }
        let avant = entrees.iter().find(|entree| entree.id == id);
        // Ce que l'utilisateur change, et quand : gardé avec l'état des enregistrements.
        let mut sale = avant.is_some_and(|avant| {
            etat.toucher(
                &id,
                &avant.workflow.clone().en_valeur(),
                &workflow.clone().en_valeur(),
                maintenant,
            )
        });
        let chemin = self.dossier.join(format!("{id}.json"));
        if let Some(chemin_livre) = &chemin_livre {
            let original = super::lire(chemin_livre, &id, familles)?;
            let trace = empreinte(&original.clone().en_valeur());
            if empreinte(&workflow.clone().en_valeur()) == trace {
                self.mettre_a_part_si_illisible(&chemin, &id, familles)?;
                retirer(&chemin)?;
                etat.base.shift_remove(&id);
                return Ok((original, Some(etat)));
            }
            if !etat.base.contains_key(&id) || avant.is_some_and(|avant| avant.origine == Origine::Livre) {
                etat.base.insert(id.clone(), Value::String(trace));
                sale = true;
            }
        }
        self.mettre_a_part_si_illisible(&chemin, &id, familles)?;
        fs::create_dir_all(&self.dossier).map_err(Probleme::interne)?;
        let mut garde_ecrit = workflow.objet().clone();
        garde_ecrit.shift_remove("digest");
        ecrire_entier(&chemin, json::ecrire_joli(&Value::Object(garde_ecrit)).as_bytes()).map_err(Probleme::interne)?;
        Ok((workflow, sale.then_some(etat)))
    }

    /// Un fichier de l'utilisateur là, mais qui ne se lit pas, n'est jamais écrasé ni effacé : il est mis à part
    /// (`<id>.illisible-<instant>.json`), hors de ce que le catalogue lit.
    fn mettre_a_part_si_illisible(&self, chemin: &Path, id: &str, familles: &Familles) -> Result<(), Probleme> {
        match super::lire(chemin, id, familles) {
            Ok(_) => Ok(()),
            Err(_) if !chemin.exists() => Ok(()),
            Err(_) => {
                let instant = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map_or(0, |duree| duree.as_millis());
                let a_part = self.dossier.join(format!("{id}.illisible-{instant}.json"));
                fs::rename(chemin, &a_part).map_err(Probleme::interne)
            }
        }
    }

    /// Un workflow livré que l'utilisateur a modifié revient à la version livrée (`reset`). Rend l'état à écrire.
    pub fn retablir(
        &self,
        id: &str,
        familles: &Familles,
        garde: Option<&Value>,
        versions: Option<&dyn Versions>,
        maintenant: i64,
    ) -> Result<Etat, Probleme> {
        identifiant(Some(&Value::String(id.to_string())), "workflow id")?;
        let mut etat = Etat::lire(garde, true)?;
        let entrees = self.entrees(familles, &etat, versions)?.entrees;
        let Some(entree) = entrees
            .iter()
            .find(|entree| entree.id == id)
            .filter(|entree| entree.origine == Origine::Modifie)
        else {
            return Err(Probleme::new(Code::SeulModeleFourniRetabli));
        };
        // Ce que « Rétablir » remet est un changement de l'utilisateur aussi.
        if let Ok(Some(original)) = self.livre(id, familles) {
            etat.toucher(
                id,
                &entree.workflow.clone().en_valeur(),
                &original.en_valeur(),
                maintenant,
            );
        }
        retirer(&self.dossier.join(format!("{id}.json")))?;
        etat.base.shift_remove(id);
        Ok(etat)
    }

    /// Montre de nouveau les workflows livrés que l'utilisateur a supprimés (`unhide`). Rend l'état à écrire.
    pub fn montrer_caches(garde: Option<&Value>) -> Result<Etat, Probleme> {
        let mut etat = Etat::lire(garde, true)?;
        etat.caches = Map::new();
        Ok(etat)
    }

    /// Les copies de workflows livrés laissées dans le dossier de l'utilisateur par d'anciennes versions
    /// (`adoptShipped`) : une copie jamais enregistrée par l'utilisateur et identique à une version livrée (`historique` :
    /// `runner/workflow-history.json`) est retirée, ce workflow suit de nouveau les mises à jour ; une autre reste,
    /// fondée sur la version d'aujourd'hui. Une copie qu'il a enregistrée n'est jamais retirée. Rend les retirées,
    /// les gardées, et l'état à écrire s'il a changé.
    pub fn adopter_livres(
        &self,
        familles: &Familles,
        garde: Option<&Value>,
        historique: Option<&Path>,
    ) -> Result<Adoption, Probleme> {
        if self.livres.is_none() {
            return Ok(Adoption::default());
        }
        let anciennes = match historique {
            Some(chemin) => match fs::read_to_string(chemin) {
                Ok(texte) => {
                    let lu: Value = serde_json::from_str(&texte).map_err(Probleme::interne)?;
                    json::normaliser(lu).get("workflows").cloned().unwrap_or_default()
                }
                Err(erreur) if erreur.kind() == std::io::ErrorKind::NotFound => Value::Null,
                Err(erreur) => return Err(Probleme::interne(erreur)),
            },
            None => Value::Null,
        };
        let siens = fichiers_du_dossier(&self.dossier)?;
        let livres = self.fichiers_livres()?;
        let Ok(mut etat) = Etat::lire(garde, true) else {
            return Ok(Adoption::default());
        };
        let (mut retires, mut gardes) = (Vec::new(), Vec::new());
        let mut change = false;
        for (id, chemin) in &siens {
            let Some((_, chemin_livre)) = livres.iter().find(|(sien, _)| sien == id) else {
                continue;
            };
            // Enregistrée par l'utilisateur (ou gardée comme sienne une fois déjà) : la sienne, jamais comparée.
            if etat.base.contains_key(id) {
                gardes.push(id.clone());
                continue;
            }
            let (Ok(sienne), Ok(original)) = (
                lire_json(chemin).map_err(|illisible: Illisible| illisible.en_probleme(id)),
                super::lire(chemin_livre, id, familles),
            ) else {
                continue;
            };
            let trace = empreinte(&original.en_valeur());
            let connue = trace == empreinte(&sienne)
                || liste_de(anciennes.get(id.as_str()))
                    .iter()
                    .any(|ancienne| ancienne.as_str() == Some(empreinte(&sienne).as_str()));
            change = true;
            if connue {
                retirer(chemin)?;
                retires.push(id.clone());
            } else {
                etat.base.insert(id.clone(), Value::String(trace));
                gardes.push(id.clone());
            }
        }
        Ok(Adoption {
            retirees: retires,
            gardees: gardes,
            etat: change.then_some(etat),
        })
    }

    /// Le workflow et son travail (`prepare`) ; `lu` : le workflow lu par `lire`.
    pub fn preparer(
        lu: Workflow,
        arguments: &Value,
        fichiers: &dyn Fichiers,
        options: &Options,
        familles: &Familles,
    ) -> Result<(Workflow, Value), Probleme> {
        let workflow = lu;
        let travail = travail::travail(&workflow.clone().en_valeur(), arguments, fichiers, options, familles)?;
        Ok((workflow, travail))
    }
}

/// `rm(chemin, { force: true })`.
fn retirer(chemin: &Path) -> Result<(), Probleme> {
    match fs::remove_file(chemin) {
        Ok(()) => Ok(()),
        Err(erreur) if erreur.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(erreur) => Err(Probleme::interne(erreur)),
    }
}
