//! Ce qui ne se donne que de la main de l'utilisateur : « Changer d'angle », la caméra placée, la Distribution, la
//! maquette.

use axolithe_agent::camera::{self, Camera};
use axolithe_core::{Code, Probleme};
use axolithe_models::workflows::Workflow;
use axolithe_store::js::est_uuid;
use serde_json::{Map, Value, json};

use super::{Contexte, libre_au_modele};
use crate::createur::Createur;
use crate::proposition::{self, Maquette};

/// Ce qui est sorti des arguments, gardé à côté d'eux.
pub(super) struct ALaMain {
    /// La caméra demandée pour le clip filmé de nouveau, et la taille choisie.
    pub(super) refilm: Option<(Value, Option<Value>)>,
    pub(super) camera: Option<Camera>,
    pub(super) distribution: String,
    pub(super) maquette: Option<Maquette>,
}

impl Createur {
    pub(super) fn donne_a_la_main(
        &self,
        nom: &str,
        arguments: &mut Map<String, Value>,
        contexte: &Contexte,
        refaire: Option<&(Map<String, Value>, usize)>,
    ) -> Result<ALaMain, Probleme> {
        // « Changer d'angle » d'un clip : la caméra placée à la main dans le Studio, gardée à côté des arguments, ses
        // poses données au travail par `travail_du_moteur`. Jamais pour Axolithe, et sur une prise seulement : sa fiche
        // dit ce qu'est le clip.
        let mut refilm_demande: Option<(Value, Option<Value>)> = None;
        if nom == axolithe_agent::passages::refilm::REFILM {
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
                let id = axolithe_agent::valeur::dit(Some(&mouvement));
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
            && axolithe_agent::passages::refaire::guidee(fiche.get("parameters"))
        {
            let guide = proposition::guide_de_la_prise(&self.options().donnees, fiche)
                .ok_or_else(|| Probleme::new(Code::RefaireMaquette))?;
            maquette = Some(Maquette::Guidee(guide));
        }
        Ok(ALaMain {
            refilm: refilm_demande,
            camera: camera_choisie,
            distribution,
            maquette,
        })
    }

    /// Une maquette demandée : le modèle la fait, pour une vidéo nouvelle, et ce qu'il lui faut est là.
    pub(super) async fn verifier_la_maquette(
        &self,
        maquette: Option<&Maquette>,
        workflow: &Workflow,
        pas_nouvelle: bool,
    ) -> Result<(), Probleme> {
        if maquette.is_some() {
            if workflow.pipeline() != "ltx25" {
                return Err(Probleme::new(Code::MaquetteLtxSeulement).avec("nom", workflow.nom()));
            }
            if pas_nouvelle {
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
        Ok(())
    }

    /// Le clip filmé de nouveau (« Changer d'angle ») : sa caméra dans ce que son modèle a appris, sa longueur la
    /// sienne (ramenée à ce que le modèle prend), sa taille la sienne ou une plus petite choisie dans le Studio,
    /// refusés en mots avant toute proposition. Son prompt est le mot de l'auteur du LoRA ; la prise garde le prompt
    /// du clip, qui dit ce qu'il montre.
    pub(super) async fn refilm(
        &self,
        workflow: &axolithe_models::workflows::Workflow,
        args: &mut Map<String, Value>,
        arguments: &Map<String, Value>,
        demandee: &Value,
        taille: Option<&Value>,
        conversation: &str,
    ) -> Result<proposition::Refilm, Probleme> {
        use axolithe_agent::passages::refilm;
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
                "fps": fps.map_or(Value::Null, axolithe_store::js::nombre),
            })
        });
        let rang = axolithe_agent::valeur::entier(source.get("index")).unwrap_or(0).max(0) as usize;
        let fiche = Value::Object(fiche);
        let clip = refilm::clip(&fiche, rang, format.as_ref());
        let fait = refilm::format(&clip, &bornes)?;
        let choisie = refilm::taille(taille, fait.taille, &clip, &bornes)?;
        args.insert("width".into(), json!(choisie.largeur));
        args.insert("height".into(), json!(choisie.hauteur));
        args.insert("frames".into(), json!(fait.images));
        if libre_au_modele(workflow, "prompt") {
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
}
