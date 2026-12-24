//! Les changements de l'utilisateur sur une proposition : chacun vérifié, le travail préparé de nouveau.

use moodix_agent::catalogue::Catalogue;
use moodix_core::{Code, Probleme};
use moodix_models::workflows::travail::{Aspect, Options, reglages_non_lus};
use serde_json::{Map, Value, json};

use super::MODIFS_MAX;
use super::modifs::prompt_ecrit;
use super::roles::{entrees_par_role, image_du_format};
use crate::createur::Createur;
use crate::demande::{
    dire_le_telechargement, libre_au_modele, taille_du_travail, tient_avec_la_camera, verifier_l_image_de_debut,
    verifier_les_composants,
};
use crate::proposition::{self, Proposition, Vie, verbe_de_regle};

impl Createur {
    /// Les changements de l'utilisateur sur une proposition (`revise`).
    pub async fn reviser(&self, demande: &Value) -> Result<Value, Probleme> {
        self.ouvert()?;
        let id = demande
            .get("requestId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let proposition = {
            let mut etat = self.etat();
            etat.proposition(&id)
                .cloned()
                .ok_or_else(|| Probleme::new(Code::AppelExpire))?
        };
        if demande.get("approvalToken").and_then(Value::as_str) != Some(proposition.jeton.as_str()) {
            return Err(Probleme::new(Code::PropositionNonModifiable));
        }
        let Some(changements) = demande.get("edits").and_then(Value::as_object).cloned() else {
            return Err(Probleme::new(Code::ModificationsInvalides));
        };
        let mut proposition = proposition;
        proposition.modifs.push(Value::Object(changements.clone()));
        if proposition.modifs.len() > MODIFS_MAX {
            proposition.modifs.remove(0);
        }
        let proposition = proposition;
        let familles = self.monde().familles();
        let workflow = self
            .monde()
            .lire_workflow(proposition.workflow.id().to_string())
            .await?;
        if workflow.empreinte() != proposition.empreinte {
            return Err(Probleme::new(Code::WorkflowModifieRelancer));
        }
        let mut autres = changements.clone();
        let prompt = autres.shift_remove("prompt");
        let etape = autres.shift_remove("stage");
        let roles_changes = autres.shift_remove("references");
        let ajout = autres.shift_remove("add");
        let loras = autres.shift_remove("loras");
        let styles = autres.shift_remove("styles");
        let modele = autres.shift_remove("workflow");
        let retrait = autres.shift_remove("remove");
        let nombre = autres
            .shift_remove("nombre")
            .map(|n| crate::choix::nombre_demande(&n))
            .transpose()?;
        // Un clip filmé de nouveau : sa caméra peut changer sur la proposition, vérifiée comme à la demande ; jamais son
        // clip, sa longueur ni sa taille. `camera_start: null` : la caméra est tenue.
        let mut refilm = proposition.refilm.clone();
        if let Some(avant) = &refilm {
            let camera = autres.shift_remove("camera");
            let debut = autres.shift_remove("camera_start");
            let pivot = autres.shift_remove("pivot");
            if roles_changes.is_some()
                || ajout.is_some()
                || modele.is_some()
                || retrait.is_some()
                || ["width", "height", "frames", "size"]
                    .iter()
                    .any(|cle| autres.contains_key(*cle))
            {
                return Err(Probleme::new(Code::RefilmModifiee));
            }
            if camera.is_some() || debut.is_some() || pivot.is_some() {
                let fiche = avant.camera.fiche();
                let mut demandee = Map::new();
                demandee.insert(
                    "camera".into(),
                    camera
                        .filter(|c| !c.is_null())
                        .or_else(|| fiche.get("camera").cloned())
                        .unwrap_or(Value::Null),
                );
                for (cle, donnee) in [("camera_start", debut), ("pivot", pivot)] {
                    match donnee {
                        Some(valeur) => demandee.insert(cle.into(), valeur),
                        None => demandee.insert(cle.into(), fiche.get(cle).cloned().unwrap_or(Value::Null)),
                    };
                }
                let bornes = moodix_agent::passages::refilm::bornes(familles.manifestes.get(workflow.pipeline()))
                    .ok_or_else(|| Probleme::new(Code::RefilmPasCeModele).avec("nom", workflow.nom()))?;
                refilm = Some(crate::proposition::Refilm {
                    camera: moodix_agent::passages::refilm::camera(&Value::Object(demandee), &bornes)?,
                    prompt: avant.prompt.clone(),
                    clip: avant.clip.clone(),
                });
            }
        }
        let choisis = match &styles {
            None => proposition.styles.clone(),
            Some(styles) if crate::styles::prend_les_styles(&familles, workflow.pipeline()) => {
                crate::prereglages::styles(styles)?
            }
            Some(_) => Vec::new(),
        };
        let mut args = proposition.arguments.clone();
        let mut args_accord = proposition.arguments_accord.clone();
        let mut entrees = proposition.entrees.clone();
        let mut tenues = proposition.tenues.clone();
        let workflow_valeur = workflow.clone().en_valeur();
        let verbe = verbe_de_regle(proposition.verbe(), &proposition.entrees);
        if let Some(roles) = &roles_changes {
            entrees = self.deplacer(&familles, &workflow, &mut args, &proposition.entrees, roles, &verbe)?;
            args_accord.insert(
                "references".into(),
                args.get("references").cloned().unwrap_or(Value::Null),
            );
        }
        let mut offre: Option<Value> = None;
        if let Some(modele) = modele.as_ref().filter(|m| m.as_str() != Some(workflow.id())) {
            let se_change = proposition.modeles.is_some() || crate::choix::change_de_modele(&proposition);
            let Some(modele) = modele.as_str().filter(|_| se_change) else {
                return Err(Probleme::new(Code::ModeleNeSeChangePasIci));
            };
            if ajout.is_some() || retrait.is_some() || loras.is_some() || styles.is_some() || nombre.is_some() {
                return Err(Probleme::new(Code::ModeleSeChangeSeul));
            }
            let workflows = self.monde().workflows().await?;
            let catalogue = Catalogue {
                workflows: &workflows,
                familles: &familles,
            };
            let entrees_du_verbe = entrees_par_role(&familles, &workflow, &verbe, &entrees, &tenues);
            let choix = catalogue
                .choix(&verbe, &entrees_du_verbe)
                .unwrap_or_default()
                .into_iter()
                .find(|c| c.get("workflowId").and_then(Value::as_str) == Some(modele));
            // La carte d'une vidéo dit un modèle par famille ; sinon, tous ceux de ce verbe.
            let choix = match choix {
                Some(choix) => choix,
                None => match catalogue
                    .modeles_du_verbe(&verbe, &entrees_du_verbe, workflow.id(), proposition.a_la_main)
                    .into_iter()
                    .find(|offert| offert.workflow == modele)
                {
                    Some(offert) => json!({ "off": offert.eteint }),
                    None => return Err(Probleme::new(Code::ModeleNeSeChoisitPas)),
                },
            };
            if let Some(eteint) = choix.get("off").and_then(Value::as_str) {
                return Err(Probleme::new(Code::RaisonDite).avec("raison", eteint));
            }
            let cible = self.monde().lire_workflow(modele.to_string()).await?;
            if !moodix_store::js::vrai(choix.get("missing")) {
                return self
                    .rechoisir(
                        &id,
                        &proposition,
                        &workflow,
                        &cible,
                        entrees,
                        tenues,
                        prompt,
                        etape,
                        &autres,
                    )
                    .await;
            }
            let listee = workflows
                .iter()
                .find(|w| w.get("id").and_then(Value::as_str) == Some(modele))
                .cloned();
            let trouvee = match listee {
                Some(l) => self.monde().offre(l).await,
                None => None,
            };
            let Some(trouvee) = trouvee.filter(|o| moodix_store::js::vrai(o.get("complete"))) else {
                return Err(Probleme::new(Code::WorkflowPasPret)
                    .avec("nom", cible.nom())
                    .avec("raison", "un fichier manque.")
                    .statut(409));
            };
            let mut dite = Map::new();
            dite.insert("workflowId".into(), json!(cible.id()));
            dite.insert("workflowName".into(), json!(cible.nom()));
            dite.insert("family".into(), json!(cible.pipeline()));
            dire_le_telechargement(&mut dite, &trouvee);
            if moodix_store::js::vrai(trouvee.get("convert")) {
                dite.insert("convert".into(), json!(true));
                dite.insert("room".into(), trouvee.get("room").cloned().unwrap_or(Value::Null));
            }
            if let Some(moteur) = trouvee.get("engine").filter(|m| moodix_store::js::vrai(Some(m))) {
                dite.insert("engine".into(), moteur.clone());
            }
            offre = Some(Value::Object(dite));
        }
        if let Some(retrait) = &retrait {
            (entrees, tenues) = self.retirer_une_entree(
                &familles,
                &workflow,
                &verbe,
                &mut args,
                &entrees,
                &tenues,
                retrait,
                proposition.modeles.as_deref(),
            )?;
            args_accord.insert(
                "references".into(),
                args.get("references").cloned().unwrap_or(Value::Null),
            );
        }
        if let Some(ajout) = &ajout {
            entrees = self
                .ajouter(
                    &familles,
                    &workflow,
                    &mut args,
                    &entrees,
                    ajout,
                    &proposition.conversation,
                    &verbe,
                )
                .await?;
            args_accord.insert(
                "references".into(),
                args.get("references").cloned().unwrap_or(Value::Null),
            );
        }
        if let Some(prompt) = &prompt {
            if !libre_au_modele(&workflow, "prompt") {
                return Err(Probleme::new(Code::PromptFixeParLeWorkflow));
            }
            let Some(texte) = prompt_ecrit(prompt) else {
                return Err(Probleme::new(Code::PromptVide));
            };
            args.insert("prompt".into(), json!(texte));
            args_accord.insert("prompt".into(), json!(texte));
        }
        if let Some(loras) = &loras {
            if !loras.is_object() {
                return Err(Probleme::new(Code::LorasInvalides));
            }
            args.insert("loras".into(), loras.clone());
            args_accord.insert("loras".into(), loras.clone());
        }
        if let Some(etape) = &etape {
            if args.contains_key("reuse_output") {
                return Err(Probleme::new(Code::VersionFinaleResteFinale));
            }
            let nom = moodix_agent::valeur::dit(Some(etape));
            if !libre_au_modele(&workflow, "stage") || !workflow.profils().is_some_and(|p| p.contains_key(&nom)) {
                return Err(Probleme::new(Code::VersionIndisponible));
            }
            args.insert("stage".into(), etape.clone());
            args_accord.insert("stage".into(), etape.clone());
        }
        let mut changes = proposition.changes.clone();
        for (cle, valeur) in &autres {
            changes.insert(cle.clone(), valeur.clone());
        }
        let mut aspect = proposition.aspect.clone();
        let mut aspect_suit = proposition.aspect_suit;
        let taillee = changes.contains_key("width") || changes.contains_key("height");
        let args_valeur = Value::Object(args.clone());
        let recadree = aspect_suit
            && !taillee
            && proposition.taille_source.is_none()
            && image_du_format(&entrees) != image_du_format(&proposition.entrees);
        if recadree {
            aspect = self
                .taille_de_l_image(&workflow, &args_valeur, &proposition.conversation, &[], &entrees)
                .await;
        }
        let montre = proposition.parametres();
        if let Some(etape) = &etape
            && Some(etape) != montre.get("stage")
            && proposition.taille_source.is_none()
        {
            let largeur = changes
                .get("width")
                .or_else(|| montre.get("width"))
                .and_then(|v| moodix_agent::valeur::entier(Some(v)));
            let hauteur = changes
                .get("height")
                .or_else(|| montre.get("height"))
                .and_then(|v| moodix_agent::valeur::entier(Some(v)));
            if !recadree && let (Some(l), Some(h)) = (largeur, hauteur) {
                aspect = Some(Aspect {
                    format: None,
                    largeur: Some(l as f64),
                    hauteur: Some(h as f64),
                });
            }
            if taillee {
                aspect_suit = false;
            }
            // « Animer » envoie la résolution avec le profil. Le profil seul conserve le format,
            // mais ne doit pas remplacer les dimensions que l'utilisateur vient de choisir.
            if !autres.contains_key("width") && !autres.contains_key("height") {
                changes.shift_remove("width");
                changes.shift_remove("height");
            }
        }
        let options = Options {
            graine: proposition
                .graine_de_base
                .clone()
                .or_else(|| montre.get("seed").cloned()),
            entrees_a_venir: true,
            taille_source: taille_du_travail(proposition.taille_source),
            format: aspect.clone(),
            a_la_main: proposition.a_la_main,
            tel_quel: proposition.tel_quel,
            ..Options::default()
        };
        let base = self
            .monde()
            .preparer(workflow.clone(), args_valeur.clone(), options.clone())
            .await?;
        let base_parametres = base
            .get("parameters")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        changes.retain(|cle, valeur| base_parametres.get(cle) != Some(valeur));
        let entrees_valeurs: Vec<Value> = entrees.iter().cloned().map(Value::Object).collect();
        for (cle, _) in reglages_non_lus(&workflow, &entrees_valeurs, &familles).unwrap_or_default() {
            changes.shift_remove(&cle);
        }
        let travail = self
            .monde()
            .preparer(
                workflow.clone(),
                args_valeur.clone(),
                Options {
                    changes: changes.clone(),
                    ..options
                },
            )
            .await?;
        let prompt_du_travail = travail
            .get("parameters")
            .and_then(|p| p.get("prompt"))
            .and_then(Value::as_str)
            .unwrap_or_default();
        tient_avec_la_camera(
            &workflow,
            &familles,
            &crate::distribution::avec_distribution(prompt_du_travail, &proposition.distribution),
            proposition.camera.as_ref(),
        )?;
        if proposition.arguments.contains_key("reuse_output") {
            verifier_les_composants(&travail, proposition.travail.get("components"))?;
        }
        let cite = self
            .cite(&workflow_valeur, proposition.verbe(), &entrees, &proposition.citees)
            .await;
        let maintenant = verbe_de_regle(proposition.verbe(), &entrees);
        let modeles =
            if proposition.modeles.is_some() && (roles_changes.is_some() || ajout.is_some() || retrait.is_some()) {
                let workflows = self.monde().workflows().await?;
                let catalogue = Catalogue {
                    workflows: &workflows,
                    familles: &familles,
                };
                catalogue.choix(
                    &maintenant,
                    &entrees_par_role(&familles, &workflow, &maintenant, &entrees, &tenues),
                )
            } else {
                proposition.modeles.clone()
            };
        if proposition.maquette.is_some() {
            verifier_l_image_de_debut(&entrees)?;
        }
        let mut nouvelle = Proposition {
            id: uuid::Uuid::new_v4().to_string(),
            jeton: uuid::Uuid::new_v4().to_string(),
            vie: if offre.is_some() {
                Vie::AttendUnTelechargement
            } else {
                Vie::Proposee
            },
            workflow,
            arguments: args,
            arguments_accord: args_accord,
            travail,
            changes,
            entrees,
            tenues,
            modeles,
            aspect,
            aspect_suit,
            styles_gardes: styles.is_none() && proposition.styles_gardes,
            styles_manquants: if styles.is_none() {
                proposition.styles_manquants.clone()
            } else {
                Vec::new()
            },
            styles: choisis,
            cite,
            refilm,
            ..proposition.clone()
        };
        // Son guide reste tant que le clip garde sa taille, sa longueur et ses images ; sinon la page en dessine un autre,
        // ce qu'elle ne peut pas pour une prise refaite.
        if matches!(proposition.maquette, Some(proposition::Maquette::Guidee(_)))
            && !(proposition::meme_taille(Some(&Value::Object(proposition.parametres())), &nouvelle.parametres())
                && nouvelle.entrees == proposition.entrees)
        {
            if proposition.refaite_de.is_some() {
                return Err(Probleme::new(Code::RefaireMaquette));
            }
            nouvelle.maquette = Some(proposition::Maquette::Demandee);
        }
        if let Some(nombre) = nombre {
            self.repeter(&mut nouvelle, nombre)?;
        }
        self.lire_la_carte(&mut nouvelle).await;
        let auto = self.depart_de(&nouvelle).await;
        let mut vue = proposition::vue(&mut nouvelle, self.monde(), &familles, auto);
        {
            let mut etat = self.etat();
            etat.retirer(&id);
            etat.garder(nouvelle);
        }
        if let (Some(offre), Some(objet)) = (offre, vue.as_object_mut()) {
            objet.insert("offer".into(), offre);
        }
        Ok(vue)
    }
}
