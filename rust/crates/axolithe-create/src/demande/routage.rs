//! Le workflow d'un appel et les arguments qu'il recevra : ceux d'un brouillon, d'une prise refaite, ou ceux du
//! routeur (après le directeur des modèles) ; et ce qu'il faut télécharger quand il en manque.

use axolithe_agent::catalogue::{Catalogue, EntreeLaissee, Fournies, OptionsRoute, Origine};
use axolithe_core::{Code, Probleme};
use serde_json::{Map, Value, json};

use super::{Contexte, Refaite, dire_le_telechargement};
use crate::createur::Createur;
use crate::monde::{Dirige, Dirigee};

/// Le workflow choisi, avec ce qu'on a appris en le choisissant.
pub(super) struct Choisi {
    pub(super) args: Map<String, Value>,
    pub(super) notes: Vec<String>,
    /// Les images lues d'une vidéo et gardées comme références (`stills`).
    pub(super) gardees: Vec<Value>,
    pub(super) graine: Option<Value>,
    pub(super) format: Option<String>,
    /// Les notes d'avant le routage.
    pub(super) avant: Vec<String>,
    pub(super) laissees: Vec<EntreeLaissee>,
    pub(super) prolonge: bool,
}

pub(super) enum Choix {
    /// La page a déjà sa réponse : une création cloud, ou un téléchargement à faire.
    Dit(Value),
    Fait(Box<Choisi>),
}

/// Ce que le routage d'une demande donne.
pub(crate) enum Routee {
    Faite(Box<axolithe_agent::catalogue::Route>),
    /// Son workflow manque d'un fichier : ce qu'il faut télécharger est dit à la page.
    Manque(Value),
    /// Une création cloud : sa proposition, faite par le directeur.
    Cloud(Value),
}

impl Createur {
    pub(super) async fn choisir_le_workflow(
        &self,
        nom: &str,
        appel: &Value,
        arguments: &mut Map<String, Value>,
        contexte: &Contexte,
        refaire: Option<&(Map<String, Value>, usize)>,
        refaite: Option<&Refaite>,
    ) -> Result<Choix, Probleme> {
        let mut notes: Vec<String> = refaite.as_ref().map(|r| vec![r.note.clone()]).unwrap_or_default();
        let mut gardees: Vec<Value> = Vec::new();
        let mut graine_demandee: Option<Value> = None;
        let mut format: Option<String> = None;
        let mut avant: Vec<String> = Vec::new();
        let mut laissees = Vec::new();
        if !arguments.contains_key("reuse_output") && refaire.is_none() {
            let (fixees, dites, prises) = self.images_fixes(nom, arguments, &contexte.conversation).await?;
            *arguments = fixees;
            notes.extend(dites);
            gardees = prises;
        }
        let prolonge = nom == "extend_video" && !arguments.contains_key("reuse_output") && refaire.is_none();
        if prolonge
            && let Some(source) = arguments.get("source").and_then(Value::as_object).cloned()
            && let Some((origine, note)) = self.origine_de_la_suite(&source, &contexte.conversation).await
        {
            arguments.insert("source".into(), Value::Object(origine));
            notes.push(note);
        }
        let args: Map<String, Value>;
        if let Some(brouillon) = arguments.get("reuse_output").cloned() {
            args = self
                .arguments_du_brouillon(brouillon, arguments, &contexte.conversation, &mut notes)
                .await?;
        } else if let Some((fiche, _)) = &refaire {
            args = axolithe_agent::passages::refaire::arguments(&Value::Object(fiche.clone()))
                .as_object()
                .cloned()
                .unwrap_or_default();
        } else {
            let route = self.router(nom, appel, arguments, contexte, &mut notes).await?;
            match route {
                Routee::Cloud(proposee) => return Ok(Choix::Dit(proposee)),
                Routee::Manque(workflow) => return Ok(Choix::Dit(self.manquant(&workflow, appel).await?)),
                Routee::Faite(route) => {
                    args = route.arguments;
                    graine_demandee = route.graine;
                    format = route.format;
                    laissees = route.laissees;
                    avant = notes.clone();
                    notes.extend(route.notes);
                }
            }
        }
        Ok(Choix::Fait(Box::new(Choisi {
            args,
            notes,
            gardees,
            graine: graine_demandee,
            format,
            avant,
            laissees,
            prolonge,
        })))
    }

    /// Route l'appel (`tools.route`), après le directeur des modèles.
    pub(crate) async fn router(
        &self,
        nom: &str,
        appel: &Value,
        arguments: &mut Map<String, Value>,
        contexte: &Contexte,
        notes: &mut Vec<String>,
    ) -> Result<Routee, Probleme> {
        let workflows = self.monde().workflows().await?;
        let familles = self.monde().familles();
        let catalogue = Catalogue {
            workflows: &workflows,
            familles: &familles,
        };
        let (mut filtres, mut fournies) = catalogue.sources(nom, arguments, contexte.a_la_main)?;
        self.medias_des_sources(&mut fournies, &contexte.conversation).await?;
        if let Some(directeur) = self.monde().directeur() {
            let dirige = directeur
                .diriger(Dirigee {
                    verbe: nom,
                    arguments: &filtres,
                    a_la_main: contexte.a_la_main,
                    donnees: &fournies,
                })
                .await?;
            match dirige {
                Some(Dirige::Cloud {
                    entree, notes: dites, ..
                }) => {
                    // La demande telle que l'appel la passe, sans son modèle : le service lit ses propres entrées.
                    let mut sans = arguments.clone();
                    sans.shift_remove("workflow");
                    let citees = contexte
                        .citees
                        .iter()
                        .map(|c| {
                            (
                                axolithe_agent::valeur::dit(c.get("id")),
                                axolithe_agent::valeur::dit(c.get("label")),
                            )
                        })
                        .collect();
                    let proposee = directeur
                        .proposer_cloud(
                            entree,
                            crate::distant::creation::Proposer {
                                appel: appel.clone(),
                                arguments: sans,
                                notes: notes.iter().cloned().chain(dites).collect(),
                                conversation: contexte.conversation.clone(),
                                tour: Some(contexte.tour.clone()),
                                messages: Value::Array(contexte.messages.clone()),
                                citees,
                            },
                        )
                        .await?;
                    return Ok(Routee::Cloud(proposee));
                }
                Some(Dirige::Local {
                    arguments: diriges,
                    notes: dites,
                }) => {
                    *arguments = diriges;
                    notes.extend(dites);
                    let (f, s) = catalogue.sources(nom, arguments, contexte.a_la_main)?;
                    filtres = f;
                    fournies = s;
                    self.medias_des_sources(&mut fournies, &contexte.conversation).await?;
                }
                None => {}
            }
        }
        let generateur = nom != "upscale" && nom != "interpolate";
        let mut origines: Vec<Origine> = Vec::new();
        for (_, sources) in &fournies {
            for source in sources {
                if source.contains_key("output")
                    && let Some(origine) = self.origine_de(source, &contexte.conversation, generateur).await
                {
                    origines.push(origine);
                }
            }
        }
        let noms = self.monde().noms_des_loras();
        let route = catalogue.router(
            nom,
            &filtres,
            &fournies,
            OptionsRoute {
                a_la_main: contexte.a_la_main,
                choisi: false,
                origines: &origines,
                noms_des_loras: Some(&noms),
            },
        )?;
        if route.workflow.get("ready") == Some(&Value::Bool(false)) {
            return Ok(Routee::Manque(route.workflow));
        }
        Ok(Routee::Faite(Box::new(route)))
    }

    /// Le média de chaque source (`mediaOf`), gardé dans la source comme le routeur le lit.
    pub(super) async fn medias_des_sources(&self, fournies: &mut Fournies, conversation: &str) -> Result<(), Probleme> {
        for (_, sources) in fournies.iter_mut() {
            for source in sources.iter_mut() {
                let media = self.media_de(source, conversation).await?;
                source.insert("media".into(), json!(media));
            }
        }
        Ok(())
    }

    /// Une demande dont le workflow manque d'un fichier (`#missing`) : ce qu'il faut télécharger.
    pub(crate) async fn manquant(&self, workflow: &Value, appel: &Value) -> Result<Value, Probleme> {
        let offre = self.monde().offre(workflow.clone()).await;
        let nom_du_workflow = axolithe_agent::valeur::dit(workflow.get("name"));
        let Some(offre) = offre.filter(|o| axolithe_store::js::vrai(o.get("complete"))) else {
            let raison = workflow
                .get("unavailableReason")
                .and_then(Value::as_str)
                .filter(|r| !r.is_empty())
                .unwrap_or("un fichier manque.");
            return Err(Probleme::new(Code::WorkflowPasPret)
                .avec("nom", nom_du_workflow)
                .avec("raison", raison));
        };
        let mut manque = Map::new();
        manque.insert("workflowId".into(), workflow.get("id").cloned().unwrap_or(Value::Null));
        dire_le_telechargement(&mut manque, &offre);
        if let Some(moteur) = offre.get("engine").filter(|m| axolithe_store::js::vrai(Some(m))) {
            manque.insert("engine".into(), moteur.clone());
        }
        let mut vue = Map::new();
        vue.insert("requestId".into(), json!(uuid::Uuid::new_v4().to_string()));
        vue.insert("call".into(), appel.clone());
        vue.insert(
            "tool".into(),
            appel
                .get("function")
                .and_then(|f| f.get("name"))
                .cloned()
                .unwrap_or(Value::Null),
        );
        vue.insert("workflowName".into(), json!(nom_du_workflow));
        if let Some(media) = workflow
            .get("mediaType")
            .and_then(Value::as_str)
            .filter(|m| *m != "image")
        {
            vue.insert("mediaType".into(), json!(media));
        }
        vue.insert("missing".into(), Value::Object(manque));
        Ok(Value::Object(vue))
    }
}
