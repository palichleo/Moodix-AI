//! Le modèle d'une proposition vidéo choisi sur sa carte : la proposition faite de nouveau pour lui, avec ce que
//! l'utilisateur avait choisi quand ce modèle le fait aussi.

use axolithe_agent::catalogue::{Catalogue, OptionsRoute, reference_de};
use axolithe_core::{Code, Probleme};
use axolithe_models::workflows::Workflow;
use axolithe_models::workflows::travail::{Aspect, Options};
use serde_json::{Map, Value, json};

use super::modifs::prompt_ecrit;
use super::roles::{entrees_par_role, source_du_routeur};
use crate::createur::Createur;
use crate::demande::{GARDES_AU_CHOIX, libre_au_modele, taille_du_travail};
use crate::entrees::{CHAMPS_DE_SOURCE, champs_de_source, lache};
use crate::proposition::{self, Proposition, Vie, verbe_de_regle};

/// Ce que l'utilisateur a choisi sur la carte et qui suit un changement de modèle.
const CHOIX_GARDES: [&str; 5] = ["width", "height", "audio", "detail", "seconds"];

impl Createur {
    /// Le modèle d'une proposition vidéo d'Axolithe choisi sur sa carte (`#rechoose`) : la proposition faite de
    /// nouveau pour lui, avec toutes les entrées de la carte ; ce qu'il ne prend pas reste grisé.
    #[allow(clippy::too_many_arguments, reason = "ce que la révision a déjà lu, passé tel quel")]
    pub(super) async fn rechoisir(
        &self,
        id: &str,
        proposition: &Proposition,
        workflow: &Workflow,
        cible: &Workflow,
        envoyees: Vec<Map<String, Value>>,
        grisees: Vec<Map<String, Value>>,
        prompt: Option<Value>,
        etape: Option<Value>,
        modifies: &Map<String, Value>,
    ) -> Result<Value, Probleme> {
        let familles = self.monde().familles();
        let verbe = verbe_de_regle(proposition.verbe(), &envoyees);
        let montre = proposition.parametres();
        let mut changes = proposition.changes.clone();
        for (cle, valeur) in modifies {
            changes.insert(cle.clone(), valeur.clone());
        }
        let entrees = entrees_par_role(&familles, workflow, &verbe, &envoyees, &grisees);
        let mut medias: Vec<(String, String)> = Vec::new();
        let roles_du_verbe = axolithe_agent::textes::taches()
            .get(&verbe)
            .and_then(|t| t.get("roles"))
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        let mut donnes: Map<String, Value> = Self::arguments_de(&proposition.appel)?
            .into_iter()
            .filter(|(cle, _)| !roles_du_verbe.contains_key(cle) && !GARDES_AU_CHOIX.contains(&cle.as_str()))
            .collect();
        for (role, liste) in &entrees {
            let sources: Vec<Value> = liste
                .iter()
                .map(|item| {
                    let source = source_du_routeur(item);
                    medias.push((
                        axolithe_core::json::ecrire(&Value::Object(source.clone())),
                        axolithe_agent::valeur::dit(item.get("media")),
                    ));
                    Value::Object(source)
                })
                .collect();
            let plusieurs = roles_du_verbe
                .get(role)
                .and_then(|r| r.get("many"))
                .is_some_and(|m| axolithe_store::js::vrai(Some(m)));
            donnes.insert(
                role.clone(),
                if plusieurs {
                    Value::Array(sources)
                } else {
                    sources.into_iter().next().unwrap_or(Value::Null)
                },
            );
        }
        if let Some(prompt) = &prompt
            && prompt_ecrit(prompt).is_none()
        {
            return Err(Probleme::new(Code::PromptVide));
        }
        let texte = prompt.or_else(|| proposition.arguments.get("prompt").cloned());
        let recouvrement = if verbe == "extend_video" {
            axolithe_agent::valeur::fini(montre.get("overlap_frames")).unwrap_or(0.0)
        } else {
            0.0
        };
        let fps = axolithe_agent::valeur::fini(montre.get("fps")).unwrap_or(0.0);
        let secondes = match axolithe_agent::valeur::fini(changes.get("frames")) {
            Some(images) if fps > 0.0 => Some(((images - recouvrement) / fps * 100.0).round() / 100.0),
            Some(_) | None => proposition.secondes_demandees,
        };
        donnes.insert("workflow".into(), json!(cible.id()));
        if let Some(texte) = &texte {
            donnes.insert("prompt".into(), texte.clone());
        }
        if let Some(intention) = proposition.arguments.get("intention") {
            donnes.insert("intention".into(), intention.clone());
        }
        if let Some(secondes) = secondes.filter(|s| s.is_finite()) {
            donnes.insert(
                "duration".into(),
                axolithe_core::json::nombre(secondes.clamp(0.1, 120.0)),
            );
        }
        let workflows = self.monde().workflows().await?;
        let catalogue = Catalogue {
            workflows: &workflows,
            familles: &familles,
        };
        let (filtres, mut fournies) = catalogue.sources(&verbe, &donnes, proposition.a_la_main)?;
        for (_, sources) in fournies.iter_mut() {
            for source in sources.iter_mut() {
                let cle = axolithe_core::json::ecrire(&Value::Object(source.clone()));
                let media = medias
                    .iter()
                    .find(|(k, _)| *k == cle)
                    .map_or("image".to_string(), |(_, m)| m.clone());
                source.insert("media".into(), json!(media));
            }
        }
        let noms = self.monde().noms_des_loras();
        let route = catalogue.router(
            &verbe,
            &filtres,
            &fournies,
            OptionsRoute {
                a_la_main: proposition.a_la_main,
                choisi: true,
                noms_des_loras: Some(&noms),
                ..OptionsRoute::default()
            },
        )?;
        let choisi = self
            .monde()
            .lire_workflow(axolithe_agent::valeur::dit(route.workflow.get("id")))
            .await?;
        let mut args = route.arguments;
        let mut pool: Vec<(Map<String, Value>, bool)> = entrees
            .iter()
            .flat_map(|(_, l)| l.iter().cloned())
            .map(|e| (e, false))
            .collect();
        let mut prendre = |cles: &Map<String, Value>| -> Map<String, Value> {
            let trouvee = pool
                .iter_mut()
                .find(|(item, pris)| !*pris && CHAMPS_DE_SOURCE.iter().all(|cle| item.get(*cle) == cles.get(*cle)));
            match trouvee {
                Some((item, pris)) => {
                    *pris = true;
                    item.clone()
                }
                None => cles.clone(),
            }
        };
        let references: Vec<Map<String, Value>> = args
            .get("references")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_object)
            .map(|r| {
                let mut e = lache(&prendre(&champs_de_source(r)));
                e.insert("input".into(), r.get("input").cloned().unwrap_or(Value::Null));
                let role = choisi
                    .places()
                    .iter()
                    .find(|p| p.get("id") == r.get("input"))
                    .and_then(|p| p.get("role"))
                    .cloned()
                    .unwrap_or(Value::Null);
                e.insert("role".into(), role);
                e
            })
            .collect();
        let tenues: Vec<Map<String, Value>> = route
            .laissees
            .iter()
            .map(|l| {
                let trouvee = prendre(&champs_de_source(&reference_de(&json!({ "id": "" }), &l.source)));
                let mut t = lache(&trouvee);
                t.insert("as".into(), json!(l.role));
                t.insert("media".into(), trouvee.get("media").cloned().unwrap_or(json!("image")));
                t.insert("kind".into(), json!(l.pourquoi.genre()));
                t.insert("why".into(), json!(l.dit));
                t
            })
            .collect();
        let version = etape
            .or_else(|| proposition.arguments.get("stage").cloned())
            .or_else(|| proposition.etape_choisie.clone());
        if let Some(version) = &version
            && libre_au_modele(&choisi, "stage")
            && choisi
                .profils()
                .is_some_and(|p| p.contains_key(&axolithe_agent::valeur::dit(Some(version))))
        {
            args.insert("stage".into(), version.clone());
        }
        let tapee = axolithe_agent::valeur::entier_sur(changes.get("seed")).filter(|g| *g >= 0);
        let taillee = changes.contains_key("width") || changes.contains_key("height");
        let largeur = changes
            .get("width")
            .or_else(|| montre.get("width"))
            .and_then(|v| axolithe_agent::valeur::entier(Some(v)));
        let hauteur = changes
            .get("height")
            .or_else(|| montre.get("height"))
            .and_then(|v| axolithe_agent::valeur::entier(Some(v)));
        let suit = proposition.aspect_suit && !taillee;
        let args_valeur = Value::Object(args.clone());
        let mut aspect = if suit {
            self.taille_de_l_image(&choisi, &args_valeur, &proposition.conversation, &[], &references)
                .await
        } else {
            None
        };
        if aspect.is_none() && !taillee {
            aspect = proposition.aspect.clone();
        }
        if aspect.is_none()
            && let (Some(l), Some(h)) = (largeur, hauteur)
        {
            aspect = Some(Aspect {
                format: None,
                largeur: Some(l as f64),
                hauteur: Some(h as f64),
            });
        }
        let taille_source = self
            .taille_source(&choisi, &args_valeur, &proposition.conversation)
            .await;
        let args_accord = args.clone();
        let options = Options {
            graine: tapee
                .map(|g| json!(g))
                .or_else(|| proposition.graine_de_base.clone())
                .or_else(|| montre.get("seed").cloned()),
            entrees_a_venir: true,
            taille_source: taille_du_travail(taille_source),
            format: aspect.clone(),
            a_la_main: proposition.a_la_main,
            tel_quel: proposition.tel_quel,
            ..Options::default()
        };
        let travail = self
            .monde()
            .preparer(choisi.clone(), args_valeur.clone(), options.clone())
            .await?;
        let (travail, changes) = self
            .avec_les_choix_gardes(&choisi, args_valeur, options, travail, &changes)
            .await;
        if let Some(clip) = references
            .iter()
            .find(|r| r.get("role").and_then(Value::as_str) == Some("source_video"))
        {
            let fps = travail.get("parameters").and_then(|p| p.get("fps"));
            self.verifier_la_cadence(&source_du_routeur(clip), &proposition.conversation, fps, choisi.nom())
                .await?;
        }
        let mut styles = Vec::new();
        let mut styles_manquants = Vec::new();
        if proposition.gardes
            && verbe != "extend_video"
            && crate::styles::prend_les_styles(&familles, choisi.pipeline())
        {
            (styles, styles_manquants) = self.styles_gardes(choisi.id()).await?;
        }
        let styles_gardes = !styles.is_empty();
        let choisi_valeur = choisi.clone().en_valeur();
        let cite = self
            .cite(&choisi_valeur, proposition.verbe(), &references, &proposition.citees)
            .await;
        let modeles = catalogue.choix(
            &verbe,
            &entrees_par_role(&familles, &choisi, &verbe, &references, &tenues),
        );
        let mut notes = proposition.avant.clone();
        notes.extend(route.notes);
        let graine_de_base = travail.get("parameters").and_then(|p| p.get("seed")).cloned();
        let mut nouvelle = Proposition {
            id: uuid::Uuid::new_v4().to_string(),
            jeton: uuid::Uuid::new_v4().to_string(),
            vie: Vie::Proposee,
            empreinte: choisi.empreinte().to_string(),
            workflow: choisi,
            arguments: args,
            arguments_accord: args_accord,
            travail,
            entrees: references,
            tenues,
            notes,
            taille_source,
            aspect,
            aspect_suit: suit,
            changes,
            styles,
            styles_gardes,
            styles_manquants,
            graine_de_base,
            graine_donnee: proposition.graine_donnee || tapee.is_some(),
            etape_choisie: version,
            secondes_demandees: secondes.or(proposition.secondes_demandees),
            cite,
            modeles,
            ..proposition.clone()
        };
        self.lire_la_carte(&mut nouvelle).await;
        let auto = self.depart_de(&nouvelle).await;
        let vue = proposition::vue(&mut nouvelle, self.monde(), &familles, auto);
        let mut etat = self.etat();
        etat.retirer(id);
        etat.garder(nouvelle);
        Ok(vue)
    }

    /// Le travail d'un autre modèle avec ce que l'utilisateur avait choisi sur la carte, quand ce modèle le fait aussi :
    /// sa taille, son son, sa finesse, sa durée. Sans sa taille seulement, quand elle seule ne va pas.
    async fn avec_les_choix_gardes(
        &self,
        workflow: &Workflow,
        arguments: Value,
        options: Options,
        travail: Value,
        changes: &Map<String, Value>,
    ) -> (Value, Map<String, Value>) {
        let siens = travail.get("parameters").and_then(Value::as_object);
        let gardes: Map<String, Value> = changes
            .iter()
            .filter(|(cle, valeur)| {
                CHOIX_GARDES.contains(&cle.as_str())
                    && siens.is_some_and(|siens| siens.get(*cle).is_some_and(|sien| sien != *valeur))
            })
            .map(|(cle, valeur)| (cle.clone(), valeur.clone()))
            .collect();
        let mut sans_taille = gardes.clone();
        sans_taille.shift_remove("width");
        sans_taille.shift_remove("height");
        for essai in [gardes, sans_taille] {
            if essai.is_empty() {
                break;
            }
            let options = Options {
                changes: essai.clone(),
                ..options.clone()
            };
            if let Ok(fait) = self
                .monde()
                .preparer(workflow.clone(), arguments.clone(), options)
                .await
            {
                return (fait, essai);
            }
        }
        (travail, Map::new())
    }
}
