//! Proposer : un appel de verbe (du modèle de chat, ou de la main de l'utilisateur) devient une proposition
//! (`request` de lib/tool-runtime.mjs). Tout ce qui peut être refusé l'est ici, avant que l'utilisateur ne confirme
//! et que le modèle de chat ne quitte la carte.

use std::collections::VecDeque;
use std::time::Instant;

use moodix_agent::camera::{self, Camera};
use moodix_agent::catalogue::{Catalogue, Fournies, OptionsRoute, Origine};
use moodix_core::{Code, Probleme};
use moodix_models::workflows::travail::{Aspect, Options, places_decrites};
use moodix_store::js::est_uuid;
use serde_json::{Map, Value, json};

use crate::Media;
use crate::createur::{Createur, Serie};
use crate::monde::{Dirige, Dirigee};
use crate::proposition::{self, Depart, Maquette, PlaceEnSerie, Proposition, Vie, verbe_de_regle};

/// Au plus 19 images après la première dans une série (`SERIES_MAX`), 16 séries gardées, 6 h chacune.
const SERIE_MAX: usize = 19;
const SERIES_MAX: usize = 16;
const DUREE_D_UNE_SERIE: std::time::Duration = std::time::Duration::from_secs(6 * 60 * 60);
/// Les verbes faits d'un prompt et d'images : une image que l'utilisateur nomme et qu'une proposition laisse est dite.
const CITANTS: [&str; 4] = ["create_image", "create_video", "extend_video", "replace_character"];
/// Ce qu'une proposition garde elle-même quand son modèle est choisi sur sa carte (`CHOSEN_KEPT`).
pub(crate) const GARDES_AU_CHOIX: [&str; 11] = [
    "workflow",
    "prompt",
    "intention",
    "reuse_output",
    "loras",
    "components",
    "duration",
    "seed",
    "format",
    "stage",
    "series",
];

/// Ce qu'on sait d'une demande en plus de son appel.
#[derive(Debug, Clone, Default)]
pub struct Contexte {
    pub conversation: String,
    pub tour: String,
    pub messages: Vec<Value>,
    /// Les LoRA choisis à la main dans le Studio (`[{ name, strength }]`).
    pub styles: Option<Value>,
    /// Les images que l'utilisateur nomme dans sa demande (`[{ id, label, reference? }]`).
    pub citees: Vec<Value>,
    /// Demandée dans le Chat : les LoRA gardés pour son modèle sont pris.
    pub gardes: bool,
    /// L'image suivante d'une série : le même appel.
    pub suite_de_serie: bool,
    /// Un appel du Chat proposé de nouveau : il garde son identifiant, même quand une partie de sa série est déjà faite.
    pub meme_appel: bool,
    /// De la main de l'utilisateur (le Studio, les boutons d'une prise).
    pub a_la_main: bool,
    /// Demandée à la main, avec un prompt déjà écrit en entier (une création du Chat reproposée) : il n'est pas enrichi.
    pub tel_quel: bool,
    /// « Refaire » d'une prise : sa fiche et le rang de sa sortie.
    pub refaite: Option<(Map<String, Value>, usize)>,
    /// La demande du Studio dont cette prise est une version (« − 1 + »).
    pub versions: Option<String>,
}

/// Ce qu'une suite que personne n'a demandée devient : la nouvelle vidéo qu'elle représente (`#asNewVideo`).
struct Refaite {
    appel: Value,
    taille: Option<(f64, f64)>,
    longueur_gardee: bool,
    note: String,
}

/// Un identifiant d'appel neuf (`call_` et 24 chiffres hexadécimaux).
pub(crate) fn appel_neuf() -> String {
    format!("call_{}", &uuid::Uuid::new_v4().simple().to_string()[..24])
}

/// Les autres prompts d'une série demandée en un appel (`seriesOf`) ; rien pour une seule image.
fn serie_de(nom: &str, arguments: &Map<String, Value>) -> Result<Option<Vec<String>>, Probleme> {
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
                if !texte.trim_matches(moodix_core::json::espace).is_empty()
                    && moodix_core::json::longueur(texte) <= 3000 =>
            {
                prompts.push(texte.trim_matches(moodix_core::json::espace).to_string());
            }
            Some(_) | None => return Err(Probleme::new(Code::SeriePrompt)),
        }
    }
    let premier = arguments
        .get("prompt")
        .and_then(Value::as_str)
        .map(|p| p.trim_matches(moodix_core::json::espace).to_string())
        .unwrap_or_default();
    if prompts.len() > 1 && prompts[0] == premier && prompts[1..].iter().any(|p| *p != premier) {
        prompts.remove(0);
    }
    Ok(Some(prompts))
}

/// Un prompt avec la phrase de sa caméra (ou de sa distribution) reste un prompt que le moteur lit (`cameraFits`).
pub(crate) fn tient_avec_la_camera(
    workflow: &moodix_models::workflows::Workflow,
    familles: &moodix_models::familles::Familles,
    prompt: &str,
    camera: Option<&Camera>,
) -> Result<(), Probleme> {
    let plus_long = workflow
        .parametres()
        .get("prompt")
        .and_then(|p| p.get("maxLength"))
        .and_then(Value::as_f64)
        .or_else(|| {
            familles
                .manifestes
                .get(workflow.pipeline())
                .and_then(|m| m.get("parameters"))
                .and_then(|p| p.get("prompt"))
                .and_then(|p| p.get("maxLength"))
                .and_then(Value::as_f64)
        })
        .unwrap_or(8000.0);
    let avec = match camera {
        Some(camera) => camera::avec_camera(prompt, camera),
        None => prompt.to_string(),
    };
    let depasse = moodix_core::json::longueur(&avec) as f64 - plus_long;
    if depasse > 0.0 {
        let n = depasse as u64;
        let s = if n > 1 { "s" } else { "" };
        return Err(Probleme::new(if camera.is_some() {
            Code::PromptTropLongCamera
        } else {
            Code::PromptTropLongDistribution
        })
        .avec("n", n)
        .avec("s", s));
    }
    Ok(())
}

/// « 24 » ou « 23,98 » (`fpsText`).
pub(crate) fn cadence_dite(valeur: f64) -> String {
    moodix_agent::json::nombre_js((valeur * 100.0).round() / 100.0).replacen('.', ",", 1)
}

impl Createur {
    /// Une proposition pour cet appel (`request`). `appels` : un seul appel de verbe.
    pub async fn proposer(&self, appels: &[Value], contexte: Contexte) -> Result<Value, Probleme> {
        self.proposer_avec(appels, contexte, None).await
    }

    fn proposer_avec<'a>(
        &'a self,
        appels: &'a [Value],
        contexte: Contexte,
        refaite: Option<Refaite>,
    ) -> crate::monde::Futur<'a, Result<Value, Probleme>> {
        Box::pin(async move { self.proposer_dedans(appels, contexte, refaite).await })
    }

    async fn proposer_dedans(
        &self,
        appels: &[Value],
        contexte: Contexte,
        refaite: Option<Refaite>,
    ) -> Result<Value, Probleme> {
        self.ouvert()?;
        let mut styles = match &contexte.styles {
            Some(styles) => crate::prereglages::styles(styles)?,
            None => Vec::new(),
        };
        let reglages = self.reglages().await;
        if !reglages.enabled {
            return Err(Probleme::new(Code::GenerationLocaleDesactivee));
        }
        if !est_uuid(&contexte.conversation) || !est_uuid(&contexte.tour) {
            return Err(Probleme::new(Code::IdentifiantConversationInvalide));
        }
        let nom = appels
            .first()
            .and_then(|a| a.get("function"))
            .and_then(|f| f.get("name"))
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let a_un_id = appels
            .first()
            .and_then(|a| a.get("id"))
            .is_some_and(|id| moodix_store::js::vrai(Some(id)));
        if appels.len() != 1 || !a_un_id || !moodix_agent::textes::taches().contains_key(&nom) {
            return Err(Probleme::new(Code::UneGenerationALaFois));
        }
        if self.etat().tours_de(&contexte.tour) >= reglages.max_iterations {
            return Err(Probleme::new(Code::LimiteGenerationsMessage));
        }
        let message = json!({ "role": "assistant", "tool_calls": appels });
        let natifs = moodix_store::messages::champs_natifs(message.as_object().unwrap_or(&Map::new()))?;
        let mut appel = natifs
            .get("tool_calls")
            .and_then(Value::as_array)
            .and_then(|l| l.first())
            .cloned()
            .unwrap_or(Value::Null);
        let id_d_appel = appel.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
        let dans_les_messages = contexte.messages.iter().any(|m| {
            m.get("role").and_then(Value::as_str) == Some("assistant")
                && m.get("tool_calls").and_then(Value::as_array).is_some_and(|l| {
                    l.iter()
                        .any(|a| a.get("id").and_then(Value::as_str) == Some(&id_d_appel))
                })
        });
        if dans_les_messages
            || (!contexte.suite_de_serie
                && !contexte.meme_appel
                && self.prise_de_l_appel(&contexte.conversation, &id_d_appel).await)
        {
            appel["id"] = json!(appel_neuf());
        }
        if !contexte.a_la_main && moodix_agent::suite::suite_non_demandee(&contexte.messages, &appel) {
            if let Some(nouvelle) = self.comme_nouvelle_video(&appel, &contexte).await {
                let essai = self
                    .proposer_avec(
                        std::slice::from_ref(&nouvelle.appel.clone()),
                        contexte.clone(),
                        Some(nouvelle),
                    )
                    .await;
                match essai {
                    Ok(proposition) => return Ok(proposition),
                    Err(probleme) if (400..500).contains(&probleme.statut) => {}
                    Err(probleme) => return Err(probleme),
                }
            }
            return Ok(json!({
                "kind": "retry",
                "call": appel,
                "message": moodix_agent::textes::consignes().suite_non_demandee,
            }));
        }
        let mut arguments = Self::arguments_de(&appel)?;
        let refaire = contexte.refaite.clone().filter(|_| arguments.contains_key("remake"));
        if arguments.contains_key("remake") && refaire.is_none() {
            return Err(Probleme::new(Code::RefaireALaMain));
        }
        let serie = serie_de(&nom, &arguments)?;
        if let Some(prompts) = &serie
            && prompts.len() != arguments.get("series").and_then(Value::as_array).map_or(0, Vec::len)
        {
            arguments.insert("series".into(), json!(prompts));
            appel["function"]["arguments"] = json!(moodix_core::json::ecrire(&Value::Object(arguments.clone())));
        }
        if arguments.get("duration").is_some_and(Value::is_number)
            && !refaite.as_ref().is_some_and(|r| r.longueur_gardee)
            && moodix_agent::longueur::longueur_inventee(&contexte.messages)
        {
            arguments.insert("duration".into(), Value::Null);
        }
        // « Changer d'angle » d'un clip : la caméra placée à la main dans le Studio, gardée à côté des arguments, ses
        // poses données au travail par `travail_du_moteur`. Jamais pour Moodix AI, et sur une prise seulement : sa fiche
        // dit ce qu'est le clip.
        let mut refilm_demande: Option<(Value, Option<Value>)> = None;
        if nom == moodix_agent::passages::refilm::REFILM {
            if !contexte.a_la_main {
                return Err(Probleme::new(Code::RefilmALaMain));
            }
            let mut demandee = Map::new();
            for cle in ["camera", "camera_start", "pivot"] {
                if let Some(valeur) = arguments.shift_remove(cle) {
                    demandee.insert(cle.into(), valeur);
                }
            }
            let taille = arguments.shift_remove("size");
            let source = arguments.get("source");
            if !source
                .and_then(|s| s.get("output"))
                .and_then(Value::as_str)
                .is_some_and(est_uuid)
                || source.is_some_and(|s| s.get("frame").is_some())
            {
                return Err(Probleme::new(Code::RefilmPrise));
            }
            refilm_demande = Some((Value::Object(demandee), taille));
        }
        let mut camera_choisie: Option<Camera> = None;
        if contexte.a_la_main && (arguments.contains_key("camera") || arguments.contains_key("camera_speed")) {
            let mouvement = arguments.shift_remove("camera");
            let vitesse = arguments.shift_remove("camera_speed");
            if let Some(mouvement) = mouvement.filter(|m| !m.is_null()) {
                let id = moodix_agent::valeur::dit(Some(&mouvement));
                let eteint = camera::eteint(&id);
                if !eteint.is_empty() {
                    return Err(Probleme::new(Code::CameraNonProposee)
                        .avec("nom", camera::nom_du_mouvement(&id))
                        .avec("raison", eteint));
                }
                let demande = json!({ "move": mouvement, "speed": vitesse.clone().unwrap_or(Value::Null) });
                let Some(choisie) = camera::choix(Some(&demande)) else {
                    return Err(Probleme::new(Code::CameraMouvementInconnu));
                };
                if let Some(vitesse) = vitesse.filter(|v| !v.is_null())
                    && !vitesse.as_str().is_some_and(camera::vitesse_connue)
                {
                    return Err(Probleme::new(Code::CameraVitesseInconnue));
                }
                camera_choisie = Some(choisie);
            }
        }
        let mut distribution = String::new();
        if contexte.a_la_main
            && let Some(donnee) = arguments.shift_remove("cast")
        {
            distribution = crate::distribution::phrase_donnee(&donnee)?;
        }
        let mut maquette: Option<Maquette> = None;
        if contexte.a_la_main
            && let Some(voulue) = arguments.shift_remove("maquette")
        {
            match voulue {
                Value::Bool(true) => maquette = Some(Maquette::Demandee),
                Value::Bool(false) | Value::Null => {}
                Value::Number(_) | Value::String(_) | Value::Array(_) | Value::Object(_) => {
                    return Err(Probleme::new(Code::MaquetteValeurInvalide));
                }
            }
        }
        // Un clip guidé se refait avec son guide : la même scène, le même mouvement de caméra.
        if let Some((fiche, _)) = &refaire
            && moodix_agent::passages::refaire::guidee(fiche.get("parameters"))
        {
            let guide = proposition::guide_de_la_prise(&self.options().donnees, fiche)
                .ok_or_else(|| Probleme::new(Code::RefaireMaquette))?;
            maquette = Some(Maquette::Guidee(guide));
        }
        let mut notes: Vec<String> = refaite.as_ref().map(|r| vec![r.note.clone()]).unwrap_or_default();
        let mut gardees: Vec<Value> = Vec::new();
        let mut graine_demandee: Option<Value> = None;
        let mut format: Option<String> = None;
        let mut avant: Vec<String> = Vec::new();
        let mut laissees = Vec::new();
        if !arguments.contains_key("reuse_output") && refaire.is_none() {
            let (fixees, dites, prises) = self.images_fixes(&nom, &arguments, &contexte.conversation).await?;
            arguments = fixees;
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
        let familles = self.monde().familles();
        let mut args: Map<String, Value>;
        if let Some(brouillon) = arguments.get("reuse_output").cloned() {
            let id = brouillon
                .as_str()
                .filter(|b| est_uuid(b))
                .ok_or_else(|| Probleme::new(Code::BrouillonInvalide))?;
            let fiche = self.fiche(&contexte.conversation, id, false).await?;
            args = Map::new();
            args.insert(
                "workflow_id".into(),
                fiche.get("workflowId").cloned().unwrap_or(Value::Null),
            );
            args.insert("reuse_output".into(), brouillon.clone());
            for cle in ["stage", "intention"] {
                if let Some(v) = arguments.get(cle) {
                    args.insert(cle.into(), v.clone());
                }
            }
            if arguments
                .keys()
                .any(|cle| !["reuse_output", "stage", "intention", "prompt", "duration"].contains(&cle.as_str()))
            {
                return Err(Probleme::new(Code::BrouillonEntrees));
            }
            let siens: Vec<String> = [
                fiche.get("prompt"),
                fiche
                    .get("parameters")
                    .and_then(|p| p.get("replay_args"))
                    .and_then(|r| r.get("prompt")),
            ]
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(|t| t.trim_matches(moodix_core::json::espace).to_string())
            .collect();
            if let Some(prompt) = arguments.get("prompt").and_then(Value::as_str)
                && !siens
                    .iter()
                    .any(|s| s == prompt.trim_matches(moodix_core::json::espace))
            {
                notes.push("Version finale du brouillon : son prompt est repris tel quel.".into());
            }
        } else if let Some((fiche, _)) = &refaire {
            args = moodix_agent::passages::refaire::arguments(&Value::Object(fiche.clone()))
                .as_object()
                .cloned()
                .unwrap_or_default();
        } else {
            let route = self
                .router(&nom, &appel, &mut arguments, &contexte, &mut notes, &mut avant)
                .await?;
            match route {
                Routee::Cloud(proposee) => return Ok(proposee),
                Routee::Manque(workflow) => return self.manquant(&workflow, &appel).await,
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
        let workflow_id = moodix_agent::valeur::dit(args.get("workflow_id"));
        let workflow = self.monde().lire_workflow(workflow_id.clone()).await?;
        let workflow_valeur = workflow.clone().en_valeur();
        let refilm = match refilm_demande {
            Some((demandee, taille)) => Some(
                self.refilm(
                    &workflow,
                    &mut args,
                    &arguments,
                    &demandee,
                    taille.as_ref(),
                    &contexte.conversation,
                )
                .await?,
            ),
            None => None,
        };
        if prolonge
            && !args.contains_key("stage")
            && workflow
                .parametres()
                .get("stage")
                .and_then(|s| s.get("policy"))
                .and_then(Value::as_str)
                == Some("model")
            && let Some(source) = arguments.get("source").and_then(Value::as_object)
            && let Some(faite) = self.fiche_native(source, &contexte.conversation).await
            && faite.get("workflowId").and_then(Value::as_str) == Some(workflow.id())
            && let Some(etape) = faite.get("parameters").and_then(|p| p.get("stage")).cloned()
            && workflow
                .profils()
                .is_some_and(|p| p.contains_key(&moodix_agent::valeur::dit(Some(&etape))))
        {
            args.insert("stage".into(), etape);
        }
        let media = Media::depuis(Some(workflow.media()));
        let reprise = if args.contains_key("reuse_output") {
            Some(
                self.brouillon_a_promouvoir(&workflow, &args, &contexte.conversation)
                    .await?,
            )
        } else {
            None
        };
        if let Some(brouillon) = &reprise {
            let mut rejoue = brouillon
                .get("parameters")
                .and_then(|p| p.get("replay_args"))
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            rejoue.insert("stage".into(), json!("final"));
            match args.get("intention") {
                Some(intention) => rejoue.insert("intention".into(), intention.clone()),
                None => rejoue.shift_remove("intention"),
            };
            rejoue.insert(
                "reuse_output".into(),
                args.get("reuse_output").cloned().unwrap_or(Value::Null),
            );
            args = rejoue;
        }
        if let Some(brouillon) = &reprise {
            camera_choisie = camera::faite(brouillon.get("parameters").and_then(|p| p.get("camera")));
        } else if let Some((fiche, _)) = &refaire {
            camera_choisie = camera::faite(fiche.get("parameters").and_then(|p| p.get("camera")));
        }
        if let Some((fiche, _)) = &refaire
            && distribution.is_empty()
            && let Some(phrase) = fiche
                .get("parameters")
                .and_then(|p| p.get("cast_prompt"))
                .and_then(Value::as_str)
        {
            distribution = phrase.to_string();
        }
        let prompt_libre = workflow
            .parametres()
            .get("prompt")
            .and_then(|p| p.get("policy"))
            .and_then(Value::as_str)
            == Some("model");
        if let Some(choisie) = &camera_choisie
            && !(camera::prend(workflow.pipeline(), &nom, &choisie.mouvement) && prompt_libre)
        {
            notes.push(format!(
                "Caméra : valeur ignorée, {} ne prend pas ce réglage.",
                workflow.nom()
            ));
            camera_choisie = None;
        }
        if maquette.is_some() {
            if workflow.pipeline() != "ltx25" {
                return Err(Probleme::new(Code::MaquetteLtxSeulement).avec("nom", workflow.nom()));
            }
            if reprise.is_some() || refilm.is_some() || prolonge {
                return Err(Probleme::new(Code::MaquetteNouvelleVideo));
            }
            let Some(manque) = self.monde().etat_de_la_maquette().await else {
                return Err(Probleme::new(Code::MaquetteIndisponible));
            };
            // Le guide déjà fait n'a plus besoin du modèle de profondeur.
            let demandes: &[&str] = match maquette {
                Some(Maquette::Guidee(_)) => &["lora"],
                Some(Maquette::Demandee) | None => &["lora", "depth"],
            };
            for &cle in demandes {
                if let Some(raison) = manque.get(cle).and_then(Value::as_str).filter(|r| !r.is_empty()) {
                    return Err(Probleme::new(Code::MaquetteManque).avec("raison", raison));
                }
            }
        }
        let args_accord = args.clone();
        let args_valeur = Value::Object(args.clone());
        let entrees = self
            .resoudre(&workflow, &args_valeur, &contexte.conversation, &contexte.messages)
            .await?;
        if maquette.is_some()
            && !entrees
                .iter()
                .any(|e| e.get("role").and_then(Value::as_str) == Some("start_image"))
        {
            return Err(Probleme::new(Code::MaquetteImageDeDebut));
        }
        let tenues = self
            .tenues(&workflow, &laissees, &contexte.conversation, &contexte.messages)
            .await;
        let verbe = verbe_de_regle(&nom, &entrees);
        let modeles = if !contexte.a_la_main && reprise.is_none() && (nom == "create_video" || nom == "extend_video") {
            let workflows = self.monde().workflows().await?;
            let catalogue = Catalogue {
                workflows: &workflows,
                familles: &familles,
            };
            catalogue.choix(
                &verbe,
                &crate::revision::entrees_par_role(&familles, &workflow, &verbe, &entrees, &tenues),
            )
        } else {
            None
        };
        let taille_source = self
            .taille_source(&workflow, &args_valeur, &contexte.conversation)
            .await;
        let taille_de = |fiche: &Map<String, Value>| {
            let p = fiche.get("parameters");
            match (
                moodix_agent::valeur::entier(p.and_then(|p| p.get("width"))),
                moodix_agent::valeur::entier(p.and_then(|p| p.get("height"))),
            ) {
                (Some(l), Some(h)) => Some(Aspect {
                    format: None,
                    largeur: Some(l as f64),
                    hauteur: Some(h as f64),
                }),
                _ => None,
            }
        };
        let est_transformation = nom == "upscale" || nom == "interpolate";
        let posee: Option<Aspect> = if let Some(format) = &format {
            Some(Aspect {
                format: Some(format.clone()),
                largeur: None,
                hauteur: None,
            })
        } else if let Some(taille) = reprise.as_ref().and_then(taille_de) {
            Some(taille)
        } else if let Some(taille) = refaire
            .as_ref()
            .filter(|_| !est_transformation)
            .and_then(|(f, _)| taille_de(f))
        {
            Some(taille)
        } else {
            refaite.as_ref().and_then(|r| r.taille).map(|(l, h)| Aspect {
                format: None,
                largeur: Some(l),
                hauteur: Some(h),
            })
        };
        let aspect = match &posee {
            Some(aspect) => Some(aspect.clone()),
            None => {
                self.taille_de_l_image(
                    &workflow,
                    &args_valeur,
                    &contexte.conversation,
                    &contexte.messages,
                    &entrees,
                )
                .await
            }
        };
        let mut changes_du_brouillon = reprise
            .as_ref()
            .and_then(|b| b.get("parameters"))
            .and_then(|p| p.get("user_overrides"))
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        changes_du_brouillon.shift_remove("width");
        changes_du_brouillon.shift_remove("height");
        let refaites = refaire.as_ref().map(|(f, _)| {
            moodix_agent::passages::refaire::changements(&Value::Object(f.clone()))
                .as_object()
                .cloned()
                .unwrap_or_default()
        });
        // Moodix AI a déjà détaillé ce qu'elle demande ; une prise refaite garde ce qu'elle était.
        let tel_quel = match &refaire {
            Some((fiche, _)) => !fiche
                .get("parameters")
                .and_then(|p| p.get("expandPrompt"))
                .is_some_and(|enrichi| moodix_store::js::vrai(Some(enrichi))),
            None => contexte.tel_quel || !contexte.a_la_main,
        };
        let mut options = Options {
            entrees_a_venir: true,
            taille_source: taille_source.map(|(l, h)| moodix_core::formats::Taille {
                largeur: l as i64,
                hauteur: h as i64,
            }),
            format: aspect.clone(),
            a_la_main: contexte.a_la_main,
            tel_quel,
            ..Options::default()
        };
        if let Some(brouillon) = &reprise {
            options.graine = brouillon.get("parameters").and_then(|p| p.get("seed")).cloned();
            options.changes = changes_du_brouillon.clone();
        } else if let Some(graine) = &graine_demandee {
            options.graine = Some(graine.clone());
        } else if let Some(changes) = &refaites {
            options.changes = changes.clone();
        }
        let travail = self
            .monde()
            .preparer(workflow.clone(), args_valeur.clone(), options)
            .await?;
        let parametres = travail
            .get("parameters")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        let prompt_du_travail = parametres.get("prompt").and_then(Value::as_str).unwrap_or_default();
        tient_avec_la_camera(
            &workflow,
            &familles,
            &crate::distribution::avec_distribution(prompt_du_travail, &distribution),
            camera_choisie.as_ref(),
        )?;
        if prolonge
            && let Some(source) = arguments.get("source").and_then(Value::as_object)
            && let Some((_, _, Some(cadence))) = self.format_video(source, &contexte.conversation).await
            && let Some(fps) = moodix_agent::valeur::fini(parametres.get("fps"))
            && (cadence - fps).abs() > 0.01
        {
            return Err(Probleme::new(Code::CadenceDeLaSuite)
                .avec("cadence", cadence_dite(cadence))
                .avec("nom", workflow.nom())
                .avec("fps", cadence_dite(fps)));
        }
        if let Some(brouillon) = &reprise
            && moodix_core::json::ecrire(travail.get("components").unwrap_or(&Value::Null))
                != moodix_core::json::ecrire(
                    brouillon
                        .get("parameters")
                        .and_then(|p| p.get("native_components"))
                        .unwrap_or(&Value::Null),
                )
        {
            return Err(Probleme::new(Code::ComposantsDuBrouillonChanges));
        }
        let prend_les_styles = crate::styles::prend_les_styles(&familles, workflow.pipeline());
        let mut styles_gardes = false;
        let mut styles_manquants: Vec<Value> = Vec::new();
        let styles_de = |fiche: &Map<String, Value>| -> Result<Vec<Value>, Probleme> {
            if prend_les_styles {
                crate::prereglages::styles(
                    fiche
                        .get("parameters")
                        .and_then(|p| p.get("styles"))
                        .unwrap_or(&json!([])),
                )
            } else {
                Ok(Vec::new())
            }
        };
        if let Some(brouillon) = &reprise {
            styles = styles_de(brouillon)?;
        } else if let Some((fiche, _)) = &refaire {
            styles = styles_de(fiche)?;
        } else if contexte.gardes && styles.is_empty() && !prolonge && prend_les_styles {
            let (gardes, partis) = self.styles_gardes(workflow.id()).await;
            if !gardes.is_empty() {
                styles = crate::prereglages::styles(&Value::Array(gardes.into_iter().take(3).collect()))?;
                styles_gardes = true;
            }
            styles_manquants = partis
                .into_iter()
                .filter_map(|s| {
                    s.get("name")
                        .and_then(Value::as_str)
                        .filter(|n| !n.is_empty())
                        .map(str::to_string)
                })
                .take(3)
                .map(|n| json!({ "name": n.chars().take(300).collect::<String>() }))
                .collect();
        }
        let mut cite = self.cite(&workflow_valeur, &nom, &entrees, &contexte.citees).await;
        if let Some(dite) = cite.as_ref().filter(|_| reprise.is_some()) {
            let etiquettes: Vec<String> = dite
                .get("left")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .map(|i| moodix_agent::valeur::dit(i.get("label")))
                .collect();
            notes.push(format!(
                "{} {} : la version finale reprend les entrées du brouillon.",
                moodix_agent::catalogue::et_liste(&etiquettes),
                if etiquettes.len() > 1 {
                    "ne sont pas transmises"
                } else {
                    "n’est pas transmise"
                }
            ));
            cite = None;
        }
        let citees: Vec<Value> = if reprise.is_some() {
            Vec::new()
        } else {
            contexte
                .citees
                .iter()
                .map(|c| {
                    let mut gardee = Map::new();
                    gardee.insert("id".into(), c.get("id").cloned().unwrap_or(Value::Null));
                    gardee.insert("label".into(), c.get("label").cloned().unwrap_or(Value::Null));
                    if let Some(numero) = c
                        .get("reference")
                        .filter(|r| moodix_agent::valeur::entier(Some(r)).is_some())
                    {
                        gardee.insert("reference".into(), numero.clone());
                    }
                    Value::Object(gardee)
                })
                .collect()
        };
        let refaite_de = contexte.refaite.as_ref().map(|(fiche, rang)| {
            let mut de = Map::new();
            de.insert("output_id".into(), fiche.get("id").cloned().unwrap_or(Value::Null));
            if *rang != 0 {
                de.insert("output_index".into(), json!(rang));
            }
            if fiche.get("conversationId").and_then(Value::as_str) != Some(contexte.conversation.as_str()) {
                de.insert(
                    "output_conversation".into(),
                    fiche.get("conversationId").cloned().unwrap_or(Value::Null),
                );
            }
            de
        });
        let graine_donnee = graine_demandee.is_some()
            || reprise
                .as_ref()
                .and_then(|b| b.get("parameters"))
                .and_then(|p| p.get("seed_given"))
                == Some(&Value::Bool(true));
        let changes = if reprise.is_some() {
            changes_du_brouillon
        } else {
            refaites.unwrap_or_default()
        };
        let versions = contexte
            .versions
            .clone()
            .filter(|v| !v.is_empty() && v.len() <= 64 && v.bytes().all(|o| o.is_ascii_alphanumeric() || o == b'-'));
        let secondes_demandees = arguments.get("duration").and_then(Value::as_f64);
        let mut proposition = Proposition {
            id: uuid::Uuid::new_v4().to_string(),
            jeton: uuid::Uuid::new_v4().to_string(),
            creee: Instant::now(),
            vie: Vie::Proposee,
            depart: Depart::ParClic,
            appel,
            conversation: contexte.conversation.clone(),
            tour: contexte.tour.clone(),
            empreinte: workflow.empreinte().to_string(),
            workflow,
            arguments: args,
            arguments_accord: args_accord,
            travail,
            entrees,
            tenues,
            media,
            notes,
            taille_source,
            aspect,
            aspect_suit: posee.is_none(),
            changes,
            versions,
            refaite_de,
            styles: if prend_les_styles { styles.clone() } else { Vec::new() },
            styles_gardes,
            styles_manquants,
            graine_donnee,
            graine_de_base: parametres.get("seed").cloned(),
            citees,
            cite,
            a_la_main: contexte.a_la_main,
            tel_quel,
            camera: camera_choisie,
            distribution,
            refilm,
            maquette,
            secondes_demandees: modeles.as_ref().and(secondes_demandees),
            avant: if modeles.is_some() { avant } else { Vec::new() },
            gardes: contexte.gardes,
            modeles,
            etape_choisie: None,
            serie: None,
            studio: false,
            bobine: None,
            avertissement: String::new(),
            note_tenues: String::new(),
            carte: crate::choix::Carte::default(),
            modifs: Vec::new(),
        };
        if matches!(proposition.maquette, Some(Maquette::Guidee(_)))
            && let Some((fiche, _)) = &refaire
            && !proposition::meme_taille(fiche.get("parameters"), &proposition.parametres())
        {
            return Err(Probleme::new(Code::RefaireMaquette));
        }
        let auto = crate::execution::part_seule(&reglages);
        proposition.depart = if auto { Depart::Seule } else { Depart::ParClic };
        self.lire_la_carte(&mut proposition).await;
        let mut vue = proposition::vue(&mut proposition, self.monde(), &familles, auto);
        let id = proposition.id.clone();
        let appel_garde = proposition.appel.clone();
        self.etat().garder(proposition);
        if !gardees.is_empty()
            && let Some(objet) = vue.as_object_mut()
        {
            objet.insert("stills".into(), Value::Array(gardees));
        }
        let Some(prompts) = serie else {
            return Ok(vue);
        };
        Ok(self.commencer_serie(
            vue,
            &id,
            prompts,
            Serie {
                id: String::new(),
                appel: appel_garde,
                conversation: contexte.conversation,
                tour: contexte.tour,
                messages: contexte.messages,
                styles: if styles_gardes { Vec::new() } else { styles },
                citees: contexte.citees,
                gardes: contexte.gardes,
                a_la_main: contexte.a_la_main,
                prompts: VecDeque::new(),
                rang: 1,
                total: 0,
                creee: Instant::now(),
                convenue: false,
                meme: false,
            },
        ))
    }

    /// Plusieurs images en un appel : la proposition de la première dit sa série ; les prompts des autres attendent.
    fn commencer_serie(&self, mut vue: Value, proposition: &str, prompts: Vec<String>, mut serie: Serie) -> Value {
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

    /// Range une série parmi celles qui attendent, à la place de la plus ancienne quand il y en a trop.
    pub(crate) fn garder_la_serie(&self, serie: Serie) {
        let mut etat = self.etat();
        let maintenant = Instant::now();
        etat.series
            .retain(|s| maintenant.duration_since(s.creee) <= DUREE_D_UNE_SERIE);
        if etat.series.len() >= SERIES_MAX {
            etat.series.remove(0);
        }
        etat.series.push(serie);
    }

    /// Route l'appel (`tools.route`), après le directeur des modèles.
    pub(crate) async fn router(
        &self,
        nom: &str,
        appel: &Value,
        arguments: &mut Map<String, Value>,
        contexte: &Contexte,
        notes: &mut Vec<String>,
        _avant: &mut Vec<String>,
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
                                moodix_agent::valeur::dit(c.get("id")),
                                moodix_agent::valeur::dit(c.get("label")),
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
    pub(crate) async fn medias_des_sources(&self, fournies: &mut Fournies, conversation: &str) -> Result<(), Probleme> {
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
        let nom_du_workflow = moodix_agent::valeur::dit(workflow.get("name"));
        let Some(offre) = offre.filter(|o| moodix_store::js::vrai(o.get("complete"))) else {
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
        for cle in ["files", "bytes", "left"] {
            manque.insert(cle.into(), offre.get(cle).cloned().unwrap_or(Value::Null));
        }
        manque.insert(
            "needsToken".into(),
            json!(offre.get("needsToken") == Some(&Value::Bool(true))),
        );
        manque.insert(
            "page".into(),
            json!(
                offre
                    .get("page")
                    .and_then(Value::as_str)
                    .filter(|p| !p.is_empty())
                    .unwrap_or("")
            ),
        );
        if let Some(moteur) = offre.get("engine").filter(|m| moodix_store::js::vrai(Some(m))) {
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

    /// Le brouillon qu'une version finale promeut, vérifié (`#draftToPromote`).
    async fn brouillon_a_promouvoir(
        &self,
        workflow: &moodix_models::workflows::Workflow,
        args: &Map<String, Value>,
        conversation: &str,
    ) -> Result<Map<String, Value>, Probleme> {
        if !workflow.profils().is_some_and(|p| p.contains_key("final")) {
            return Err(Probleme::new(Code::WorkflowSansProfilFinal));
        }
        let id = args
            .get("reuse_output")
            .and_then(Value::as_str)
            .filter(|b| est_uuid(b))
            .ok_or_else(|| Probleme::new(Code::BrouillonInvalide))?;
        let brouillon = self.fiche(conversation, id, false).await?;
        let parametres = brouillon.get("parameters");
        if brouillon.get("provider").and_then(Value::as_str) != Some("native")
            || brouillon.get("mediaType").and_then(Value::as_str) != Some("video")
            || brouillon.get("workflowId").and_then(Value::as_str) != Some(workflow.id())
            || parametres
                .and_then(|p| p.get("workflow_digest"))
                .and_then(Value::as_str)
                != Some(workflow.empreinte())
            || parametres.and_then(|p| p.get("stage")).and_then(Value::as_str) != Some("draft")
            || !moodix_store::js::vrai(parametres.and_then(|p| p.get("replay_args")))
        {
            return Err(Probleme::new(Code::BrouillonPasRepris));
        }
        if args.get("stage").and_then(Value::as_str) != Some("final")
            || args
                .keys()
                .any(|cle| !["workflow_id", "reuse_output", "stage", "intention"].contains(&cle.as_str()))
        {
            return Err(Probleme::new(Code::BrouillonEntrees));
        }
        Ok(brouillon)
    }

    /// Une suite que personne n'a demandée, comme la nouvelle vidéo qu'elle représente (`#asNewVideo`).
    async fn comme_nouvelle_video(&self, appel: &Value, contexte: &Contexte) -> Option<Refaite> {
        let demande = Self::arguments_de(appel).ok()?;
        let source = demande.get("source").and_then(Value::as_object)?.clone();
        let fiche = self.fiche_native(&source, &contexte.conversation).await?;
        let workflow_id = moodix_agent::valeur::dit(fiche.get("workflowId"));
        let workflow = self.monde().lire_workflow(workflow_id).await.ok()?;
        let familles = self.monde().familles();
        let dernier = contexte.messages.iter().rev().find(|m| {
            m.get("role").and_then(Value::as_str) == Some("user") && !moodix_store::js::vrai(m.get("internal"))
        });
        let dit = dernier.map(moodix_agent::suite::texte_du_message).unwrap_or_default();
        let roles = familles
            .manifestes
            .get(workflow.pipeline())
            .and_then(|m| m.get("roles"))
            .cloned()
            .unwrap_or(json!({}));
        let pris = moodix_agent::textes::taches()
            .get("create_video")
            .and_then(|t| t.get("roles"))
            .cloned()
            .unwrap_or(json!({}));
        let nouvelle = moodix_agent::suite::nouvelle_video(
            &Value::Object(demande.clone()),
            &Value::Object(fiche.clone()),
            &workflow.clone().en_valeur(),
            &roles,
            &pris,
            moodix_agent::longueur::parle_de_longueur(&dit),
        )?;
        let rang = moodix_agent::valeur::entier(source.get("index")).unwrap_or(0).max(0) as usize;
        let sortie = fiche
            .get("outputs")
            .and_then(Value::as_array)
            .and_then(|s| s.get(rang))
            .cloned();
        let lu = |cle: &str| {
            sortie
                .as_ref()
                .and_then(|s| moodix_agent::valeur::entier(s.get(cle)))
                .or_else(|| moodix_agent::valeur::entier(fiche.get("parameters").and_then(|p| p.get(cle))))
        };
        let taille = match (lu("width"), lu("height")) {
            (Some(l), Some(h)) => Some((l as f64, h as f64)),
            _ => None,
        };
        let mut nouvel_appel = appel.clone();
        nouvel_appel["function"]["name"] = json!("create_video");
        nouvel_appel["function"]["arguments"] = json!(moodix_core::json::ecrire(&nouvelle.arguments));
        Some(Refaite {
            appel: nouvel_appel,
            taille,
            longueur_gardee: nouvelle.longueur_gardee,
            note: moodix_agent::suite::note_refaite(
                sortie.as_ref().and_then(|s| s.get("take")),
                nouvelle.images,
                nouvelle.longueur_gardee,
                taille.is_some(),
            ),
        })
    }

    /// Les images que l'utilisateur nomme et qu'une proposition laisse (`#cite`), avec ce que son workflow ferait d'une
    /// de plus ; rien quand rien n'est laissé, ou quand on ne peut pas le dire.
    pub(crate) async fn cite(
        &self,
        workflow: &Value,
        nom: &str,
        entrees: &[Map<String, Value>],
        citees: &[Value],
    ) -> Option<Map<String, Value>> {
        if citees.is_empty() || !CITANTS.contains(&nom) || entrees.iter().any(|e| e.contains_key("image")) {
            return None;
        }
        let passees: Vec<&str> = entrees
            .iter()
            .filter_map(|e| e.get("resource_id").and_then(Value::as_str))
            .collect();
        let laissees: Vec<Value> = citees
            .iter()
            .filter(|c| {
                !c.get("id")
                    .and_then(Value::as_str)
                    .is_some_and(|id| passees.contains(&id))
            })
            .map(|c| {
                let mut gardee = Map::new();
                gardee.insert("id".into(), c.get("id").cloned().unwrap_or(Value::Null));
                gardee.insert("label".into(), c.get("label").cloned().unwrap_or(Value::Null));
                if let Some(numero) = c
                    .get("reference")
                    .filter(|r| moodix_agent::valeur::entier(Some(r)).is_some())
                {
                    gardee.insert("reference".into(), numero.clone());
                }
                Value::Object(gardee)
            })
            .collect();
        if laissees.is_empty() {
            return None;
        }
        let workflows = self.monde().workflows().await.ok()?;
        let familles = self.monde().familles();
        let catalogue = Catalogue {
            workflows: &workflows,
            familles: &familles,
        };
        let place = catalogue.place_en_plus(nom, workflow, entrees);
        let mut cite = Map::new();
        cite.insert("left".into(), Value::Array(laissees));
        if let Some(objet) = place.as_object() {
            for (cle, valeur) in objet {
                cite.insert(cle.clone(), valeur.clone());
            }
        }
        Some(cite)
    }

    /// Les LoRA gardés pour un modèle avec « Enregistrer » : ceux dont le fichier est encore là, et les autres.
    async fn styles_gardes(&self, workflow: &str) -> (Vec<Value>, Vec<Value>) {
        let gardes = moodix_store::reglages::lire(&self.options().base, moodix_store::reglages::Cle::PrereglagesStudio)
            .await
            .ok()
            .flatten();
        let tous = crate::prereglages::tous(gardes.as_ref());
        let siens = tous
            .get(workflow)
            .and_then(|p| p.get("styles"))
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        if siens.is_empty() {
            return (Vec::new(), Vec::new());
        }
        let dossiers = self.monde().dossiers_lora();
        let listes = tokio::task::spawn_blocking(move || crate::styles::lister(&dossiers))
            .await
            .unwrap_or_default();
        let (gardes, partis): (Vec<Value>, Vec<Value>) = siens.into_iter().partition(|s| {
            s.get("name")
                .and_then(Value::as_str)
                .is_some_and(|n| listes.iter().any(|l| l == n))
        });
        (gardes, partis)
    }

    /// Le clip filmé de nouveau (« Changer d'angle ») : sa caméra dans ce que son modèle a appris, sa longueur la
    /// sienne (ramenée à ce que le modèle prend), sa taille la sienne ou une plus petite choisie dans le Studio,
    /// refusés en mots avant toute proposition. Son prompt est le mot de l'auteur du LoRA ; la prise garde le prompt
    /// du clip, qui dit ce qu'il montre.
    async fn refilm(
        &self,
        workflow: &moodix_models::workflows::Workflow,
        args: &mut Map<String, Value>,
        arguments: &Map<String, Value>,
        demandee: &Value,
        taille: Option<&Value>,
        conversation: &str,
    ) -> Result<proposition::Refilm, Probleme> {
        use moodix_agent::passages::refilm;
        let familles = self.monde().familles();
        let manifeste = familles.manifestes.get(workflow.pipeline());
        let Some(bornes) = refilm::bornes(manifeste) else {
            return Err(Probleme::new(Code::RefilmPasCeModele).avec("nom", workflow.nom()));
        };
        let camera = refilm::camera(demandee, &bornes)?;
        let source = arguments
            .get("source")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        let fiche = self.fiche_native(&source, conversation).await;
        let Some(fiche) = fiche.filter(|f| f.get("mediaType").and_then(Value::as_str) == Some("video")) else {
            return Err(Probleme::new(Code::RefilmIntrouvable));
        };
        let format = self.format_video(&source, conversation).await.map(|(l, h, fps)| {
            json!({
                "width": l.unwrap_or(Value::Null),
                "height": h.unwrap_or(Value::Null),
                "fps": fps.map_or(Value::Null, moodix_store::js::nombre),
            })
        });
        let rang = moodix_agent::valeur::entier(source.get("index")).unwrap_or(0).max(0) as usize;
        let fiche = Value::Object(fiche);
        let clip = refilm::clip(&fiche, rang, format.as_ref());
        let fait = refilm::format(&clip, &bornes)?;
        let choisie = refilm::taille(taille, fait.taille, &clip, &bornes)?;
        args.insert("width".into(), json!(fait.taille.largeur));
        args.insert("height".into(), json!(fait.taille.hauteur));
        args.insert("frames".into(), json!(fait.images));
        args.insert("width".into(), json!(choisie.largeur));
        args.insert("height".into(), json!(choisie.hauteur));
        if workflow
            .parametres()
            .get("prompt")
            .and_then(|p| p.get("policy"))
            .and_then(Value::as_str)
            == Some("model")
        {
            args.insert("prompt".into(), refilm::prompt(manifeste));
        }
        Ok(proposition::Refilm {
            camera,
            prompt: fiche
                .get("prompt")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string(),
            clip,
        })
    }

    /// L'aperçu des places d'un workflow (pour les essais et les routes).
    pub fn places(workflow: &moodix_models::workflows::Workflow) -> Vec<Value> {
        places_decrites(workflow)
    }
}

/// Ce que le routage d'une demande donne.
pub(crate) enum Routee {
    Faite(Box<moodix_agent::catalogue::Route>),
    /// Son workflow manque d'un fichier : ce qu'il faut télécharger est dit à la page.
    Manque(Value),
    /// Une création cloud : sa proposition, faite par le directeur.
    Cloud(Value),
}
