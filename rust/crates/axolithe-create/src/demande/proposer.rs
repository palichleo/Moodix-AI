//! La proposition d'un appel, étape par étape : les refus, le workflow et ses arguments, ce qu'il recevra, sa taille
//! et ses LoRA, puis la carte à confirmer.

use std::collections::VecDeque;

use axolithe_agent::camera;
use axolithe_agent::catalogue::Catalogue;
use axolithe_core::{Code, Probleme};
use axolithe_models::workflows::travail::Options;
use axolithe_store::js::est_uuid;
use serde_json::{Map, Value, json};

use super::a_la_main::ALaMain;
use super::routage::{Choisi, Choix};
use super::serie::serie_de;
use super::taille::taille_posee;
use super::{
    Contexte, Refaite, appel_neuf, libre_au_modele, taille_du_travail, tient_avec_la_camera, verifier_l_image_de_debut,
    verifier_les_composants,
};
use crate::Media;
use crate::createur::{Createur, Serie};
use crate::proposition::{self, Depart, Maquette, Proposition, Vie, verbe_de_regle};

impl Createur {
    pub(super) async fn proposer_dedans(
        &self,
        appels: &[Value],
        contexte: Contexte,
        refaite: Option<Refaite>,
    ) -> Result<Value, Probleme> {
        self.ouvert()?;
        let styles = match &contexte.styles {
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
            .is_some_and(|id| axolithe_store::js::vrai(Some(id)));
        if appels.len() != 1 || !a_un_id || !axolithe_agent::textes::taches().contains_key(&nom) {
            return Err(Probleme::new(Code::UneGenerationALaFois));
        }
        if self.etat().tours_de(&contexte.tour) >= reglages.max_iterations {
            return Err(Probleme::new(Code::LimiteGenerationsMessage));
        }
        let message = json!({ "role": "assistant", "tool_calls": appels });
        let natifs = axolithe_store::messages::champs_natifs(message.as_object().unwrap_or(&Map::new()))?;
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
        if !contexte.a_la_main && axolithe_agent::suite::suite_non_demandee(&contexte.messages, &appel) {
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
                "message": axolithe_agent::textes::consignes().suite_non_demandee,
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
            appel["function"]["arguments"] = json!(axolithe_core::json::ecrire(&Value::Object(arguments.clone())));
        }
        if arguments.get("duration").is_some_and(Value::is_number)
            && !refaite.as_ref().is_some_and(|r| r.longueur_gardee)
            && axolithe_agent::longueur::longueur_inventee(&contexte.messages)
        {
            arguments.insert("duration".into(), Value::Null);
        }
        let ALaMain {
            refilm: refilm_demande,
            camera: mut camera_choisie,
            mut distribution,
            maquette,
        } = self.donne_a_la_main(&nom, &mut arguments, &contexte, refaire.as_ref())?;
        let Choisi {
            mut args,
            mut notes,
            gardees,
            graine: graine_demandee,
            format,
            avant,
            laissees,
            prolonge,
        } = match self
            .choisir_le_workflow(
                &nom,
                &appel,
                &mut arguments,
                &contexte,
                refaire.as_ref(),
                refaite.as_ref(),
            )
            .await?
        {
            Choix::Dit(vue) => return Ok(vue),
            Choix::Fait(choisi) => *choisi,
        };
        let familles = self.monde().familles();
        let workflow_id = axolithe_agent::valeur::dit(args.get("workflow_id"));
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
            && libre_au_modele(&workflow, "stage")
            && let Some(source) = arguments.get("source").and_then(Value::as_object)
            && let Some(faite) = self.fiche_native(source, &contexte.conversation).await
            && faite.get("workflowId").and_then(Value::as_str) == Some(workflow.id())
            && let Some(etape) = faite.get("parameters").and_then(|p| p.get("stage")).cloned()
            && workflow
                .profils()
                .is_some_and(|p| p.contains_key(&axolithe_agent::valeur::dit(Some(&etape))))
        {
            args.insert("stage".into(), etape);
        }
        let media = Media::depuis(Some(workflow.media()));
        let reprise = self
            .reprendre_le_brouillon(&workflow, &mut args, &contexte.conversation)
            .await?;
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
        let prompt_libre = libre_au_modele(&workflow, "prompt");
        if let Some(choisie) = &camera_choisie
            && !(camera::prend(workflow.pipeline(), &nom, &choisie.mouvement) && prompt_libre)
        {
            notes.push(format!(
                "Caméra : valeur ignorée, {} ne prend pas ce réglage.",
                workflow.nom()
            ));
            camera_choisie = None;
        }
        self.verifier_la_maquette(
            maquette.as_ref(),
            &workflow,
            reprise.is_some() || refilm.is_some() || prolonge,
        )
        .await?;
        let args_accord = args.clone();
        let args_valeur = Value::Object(args.clone());
        let entrees = self
            .resoudre(&workflow, &args_valeur, &contexte.conversation, &contexte.messages)
            .await?;
        if maquette.is_some() {
            verifier_l_image_de_debut(&entrees)?;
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
        let posee = taille_posee(&nom, &format, &reprise, &refaire, &refaite);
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
            axolithe_agent::passages::refaire::changements(&Value::Object(f.clone()))
                .as_object()
                .cloned()
                .unwrap_or_default()
        });
        // Axolithe a déjà détaillé ce qu'elle demande ; une prise refaite garde ce qu'elle était.
        let tel_quel = match &refaire {
            Some((fiche, _)) => !fiche
                .get("parameters")
                .and_then(|p| p.get("expandPrompt"))
                .is_some_and(|enrichi| axolithe_store::js::vrai(Some(enrichi))),
            None => contexte.tel_quel || !contexte.a_la_main,
        };
        let mut options = Options {
            entrees_a_venir: true,
            taille_source: taille_du_travail(taille_source),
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
        if prolonge && let Some(source) = arguments.get("source").and_then(Value::as_object) {
            self.verifier_la_cadence(source, &contexte.conversation, parametres.get("fps"), workflow.nom())
                .await?;
        }
        if let Some(brouillon) = &reprise {
            verifier_les_composants(
                &travail,
                brouillon.get("parameters").and_then(|p| p.get("native_components")),
            )?;
        }
        let prend_les_styles = crate::styles::prend_les_styles(&familles, workflow.pipeline());
        let (styles, styles_gardes, styles_manquants) = self
            .styles_de_la_demande(
                workflow.id(),
                prend_les_styles,
                reprise.as_ref().or(refaire.as_ref().map(|(fiche, _)| fiche)),
                styles,
                contexte.gardes && !prolonge,
            )
            .await?;
        let (cite, citees) = self
            .ce_qui_est_cite(
                &workflow_valeur,
                &nom,
                &entrees,
                &contexte,
                reprise.is_some(),
                &mut notes,
            )
            .await;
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
                convenue: false,
                meme: false,
            },
        ))
    }
}
