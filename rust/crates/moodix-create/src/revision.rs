//! Réviser : ce que l'utilisateur change sur la carte d'une proposition avant de confirmer (`revise`, `#rechoose`,
//! `#addReference`, `#moveReferences`, `#removeInput`, `#placeInputs`, `#inputsOf` de lib/tool-runtime.mjs). La
//! proposition est faite de nouveau (même graine sauf changée) et remplacée par une nouvelle, avec un nouveau jeton.

use std::time::Instant;

use moodix_agent::catalogue::{Catalogue, Fournies, OptionsRoute, et_liste, ou_liste, reference_de, sujets_pris};
use moodix_core::{Code, Probleme};
use moodix_models::familles::Familles;
use moodix_models::workflows::Workflow;
use moodix_models::workflows::travail::{Aspect, Options, reglages_non_lus};
use serde_json::{Map, Value, json};

use crate::createur::Createur;
use crate::demande::{GARDES_AU_CHOIX, cadence_dite, tient_avec_la_camera};
use crate::entrees::{CHAMPS_DE_SOURCE, champs_de_source, lache};
use crate::proposition::{
    self, Depart, Proposition, Vie, etiquette_de_role, role_de_famille, roles_movibles, verbe_de_regle,
};

/// Les changements gardés d'une proposition, les derniers.
pub(crate) const MODIFS_MAX: usize = 60;
/// Ce que l'utilisateur a choisi sur la carte et qui suit un changement de modèle.
const CHOIX_GARDES: [&str; 5] = ["width", "height", "audio", "detail", "seconds"];

/// Des entrées d'une proposition, résolues.
type Entrees = Vec<Map<String, Value>>;

/// Les entrées d'une proposition, celles qu'elle envoie et celles qu'elle tient, par rôle du verbe, avec leur média
/// (`#inputsOf`).
pub(crate) fn entrees_par_role(
    familles: &Familles,
    workflow: &Workflow,
    verbe: &str,
    entrees: &[Map<String, Value>],
    tenues: &[Map<String, Value>],
) -> Fournies {
    let pipeline = workflow.pipeline();
    let toutes: Vec<Map<String, Value>> = entrees
        .iter()
        .map(|e| {
            let mut e = e.clone();
            let role = e.get("role").and_then(Value::as_str).unwrap_or_default().to_string();
            let dit = role_de_famille(familles, pipeline, &role);
            e.insert(
                "as".into(),
                dit.and_then(|r| r.get("as")).cloned().unwrap_or(Value::Null),
            );
            e.insert(
                "media".into(),
                dit.and_then(|r| r.get("media")).cloned().unwrap_or(Value::Null),
            );
            e
        })
        .chain(tenues.iter().cloned())
        .collect();
    let mut fournies = Vec::new();
    for role in moodix_agent::textes::taches()
        .get(verbe)
        .and_then(|t| t.get("roles"))
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .map(|(r, _)| r)
    {
        let liste: Vec<Map<String, Value>> = toutes
            .iter()
            .filter(|e| e.get("as").and_then(Value::as_str) == Some(role))
            .cloned()
            .collect();
        if !liste.is_empty() {
            fournies.push((role.clone(), liste));
        }
    }
    fournies
}

/// Une entrée de la carte comme le routeur lit une source (`routerSource`).
fn source_du_routeur(entree: &Map<String, Value>) -> Map<String, Value> {
    let mut source = Map::new();
    if let Some(sortie) = entree.get("output_id") {
        source.insert("output".into(), sortie.clone());
        if let Some(rang) = entree.get("output_index") {
            source.insert("index".into(), rang.clone());
        }
        if let Some(conversation) = entree.get("output_conversation") {
            source.insert("conversation".into(), conversation.clone());
        }
    } else if let Some(ressource) = entree.get("resource_id") {
        source.insert("resource".into(), ressource.clone());
        if let Some(image) = entree.get("frame") {
            source.insert("frame".into(), image.clone());
        }
    } else {
        source.insert("image".into(), entree.get("image").cloned().unwrap_or(Value::Null));
    }
    source
}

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

/// L'image qui donne son format à une vidéo parmi les entrées (`frameOf`), '' sans elle.
fn image_du_format(entrees: &[Map<String, Value>]) -> String {
    let trouvee = ["start_image", "end_image", "img2img", "source_image"]
        .iter()
        .find_map(|role| {
            entrees
                .iter()
                .find(|e| e.get("role").and_then(Value::as_str) == Some(role))
        });
    match trouvee {
        Some(entree) => moodix_core::json::ecrire(&json!(
            [
                "output_id",
                "output_index",
                "output_conversation",
                "resource_id",
                "frame",
                "image"
            ]
            .iter()
            .map(|cle| entree.get(*cle).cloned().unwrap_or(Value::Null))
            .collect::<Vec<_>>()
        )),
        None => String::new(),
    }
}

impl Createur {
    /// Une proposition refaite de son appel (expirée, ou Moodix relancé) reprend ce que l'utilisateur avait changé sur
    /// sa carte (`modifs` de celle d'avant). La suivante d'une série ne la recommence pas. Faux : l'un d'eux ne se fait
    /// plus, elle est rendue telle qu'avant lui.
    pub async fn reprendre_les_modifs(&self, refaite: Value, avant: &Value) -> (Value, bool) {
        let suivante = avant.pointer("/series/index").and_then(Value::as_u64).unwrap_or(1) > 1;
        let mut refaite = refaite;
        for modif in avant.get("modifs").and_then(Value::as_array).into_iter().flatten() {
            let mut modif = modif.as_object().cloned().unwrap_or_default();
            if suivante {
                modif.shift_remove("nombre");
            }
            if modif.is_empty() {
                continue;
            }
            let demande = json!({
                "requestId": refaite.get("requestId"),
                "approvalToken": refaite.get("approvalToken"),
                "edits": modif,
            });
            match self.reviser(&demande).await {
                Ok(revue) => refaite = revue,
                Err(probleme) => {
                    tracing::warn!("Un réglage de la carte n'est pas repris : {probleme}");
                    return (refaite, false);
                }
            }
        }
        (refaite, true)
    }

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
            match etat.proposition(&id) {
                Some(p) if p.vivante(Instant::now()) => p.clone(),
                Some(_) | None => return Err(Probleme::new(Code::AppelExpire)),
            }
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
            for cle in ["files", "bytes", "left"] {
                dite.insert(cle.into(), trouvee.get(cle).cloned().unwrap_or(Value::Null));
            }
            dite.insert(
                "needsToken".into(),
                json!(trouvee.get("needsToken") == Some(&Value::Bool(true))),
            );
            dite.insert(
                "page".into(),
                json!(
                    trouvee
                        .get("page")
                        .and_then(Value::as_str)
                        .filter(|p| !p.is_empty())
                        .unwrap_or("")
                ),
            );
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
        let politique = |cle: &str| {
            workflow
                .parametres()
                .get(cle)
                .and_then(|p| p.get("policy"))
                .and_then(Value::as_str)
                == Some("model")
        };
        if let Some(prompt) = &prompt {
            if !politique("prompt") {
                return Err(Probleme::new(Code::PromptFixeParLeWorkflow));
            }
            let Some(texte) = prompt
                .as_str()
                .filter(|t| !t.trim_matches(moodix_core::json::espace).is_empty())
            else {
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
            if !politique("stage") || !workflow.profils().is_some_and(|p| p.contains_key(&nom)) {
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
            taille_source: proposition.taille_source.map(|(l, h)| moodix_core::formats::Taille {
                largeur: l as i64,
                hauteur: h as i64,
            }),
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
        if proposition.arguments.contains_key("reuse_output")
            && moodix_core::json::ecrire(travail.get("components").unwrap_or(&Value::Null))
                != moodix_core::json::ecrire(proposition.travail.get("components").unwrap_or(&Value::Null))
        {
            return Err(Probleme::new(Code::ComposantsDuBrouillonChanges));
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
        if proposition.maquette.is_some()
            && !entrees
                .iter()
                .any(|e| e.get("role").and_then(Value::as_str) == Some("start_image"))
        {
            return Err(Probleme::new(Code::MaquetteImageDeDebut));
        }
        let mut nouvelle = Proposition {
            id: uuid::Uuid::new_v4().to_string(),
            jeton: uuid::Uuid::new_v4().to_string(),
            creee: Instant::now(),
            vie: match &offre {
                Some(o) => Vie::AttendUnTelechargement(moodix_agent::valeur::dit(o.get("workflowId"))),
                None => Vie::Proposee,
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

    /// Le départ d'une proposition refaite : celui qu'elle avait, sauf une proposition seule dont le réglage a changé.
    pub(crate) async fn depart_de(&self, proposition: &Proposition) -> bool {
        match proposition.depart {
            Depart::Retenue | Depart::ParClic => false,
            Depart::Suit => true,
            Depart::Seule => crate::execution::part_seule(&self.reglages().await),
        }
    }

    /// Le modèle d'une proposition vidéo de Moodix AI choisi sur sa carte (`#rechoose`) : la proposition faite de
    /// nouveau pour lui, avec toutes les entrées de la carte ; ce qu'il ne prend pas reste grisé.
    #[allow(clippy::too_many_arguments, reason = "ce que la révision a déjà lu, passé tel quel")]
    async fn rechoisir(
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
        let roles_du_verbe = moodix_agent::textes::taches()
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
                        moodix_core::json::ecrire(&Value::Object(source.clone())),
                        moodix_agent::valeur::dit(item.get("media")),
                    ));
                    Value::Object(source)
                })
                .collect();
            let plusieurs = roles_du_verbe
                .get(role)
                .and_then(|r| r.get("many"))
                .is_some_and(|m| moodix_store::js::vrai(Some(m)));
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
            && !prompt
                .as_str()
                .is_some_and(|t| !t.trim_matches(moodix_core::json::espace).is_empty())
        {
            return Err(Probleme::new(Code::PromptVide));
        }
        let texte = prompt.or_else(|| proposition.arguments.get("prompt").cloned());
        let recouvrement = if verbe == "extend_video" {
            moodix_agent::valeur::fini(montre.get("overlap_frames")).unwrap_or(0.0)
        } else {
            0.0
        };
        let fps = moodix_agent::valeur::fini(montre.get("fps")).unwrap_or(0.0);
        let secondes = match moodix_agent::valeur::fini(changes.get("frames")) {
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
            donnes.insert("duration".into(), moodix_core::json::nombre(secondes.clamp(0.1, 120.0)));
        }
        let workflows = self.monde().workflows().await?;
        let catalogue = Catalogue {
            workflows: &workflows,
            familles: &familles,
        };
        let (filtres, mut fournies) = catalogue.sources(&verbe, &donnes, proposition.a_la_main)?;
        for (_, sources) in fournies.iter_mut() {
            for source in sources.iter_mut() {
                let cle = moodix_core::json::ecrire(&Value::Object(source.clone()));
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
            .lire_workflow(moodix_agent::valeur::dit(route.workflow.get("id")))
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
            && choisi
                .parametres()
                .get("stage")
                .and_then(|p| p.get("policy"))
                .and_then(Value::as_str)
                == Some("model")
            && choisi
                .profils()
                .is_some_and(|p| p.contains_key(&moodix_agent::valeur::dit(Some(version))))
        {
            args.insert("stage".into(), version.clone());
        }
        let tapee = moodix_agent::valeur::entier_sur(changes.get("seed")).filter(|g| *g >= 0);
        let taillee = changes.contains_key("width") || changes.contains_key("height");
        let largeur = changes
            .get("width")
            .or_else(|| montre.get("width"))
            .and_then(|v| moodix_agent::valeur::entier(Some(v)));
        let hauteur = changes
            .get("height")
            .or_else(|| montre.get("height"))
            .and_then(|v| moodix_agent::valeur::entier(Some(v)));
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
            taille_source: taille_source.map(|(l, h)| moodix_core::formats::Taille {
                largeur: l as i64,
                hauteur: h as i64,
            }),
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
            && let Some((_, _, Some(cadence))) = self
                .format_video(&source_du_routeur(clip), &proposition.conversation)
                .await
            && let Some(fps) = moodix_agent::valeur::fini(travail.get("parameters").and_then(|p| p.get("fps")))
            && (cadence - fps).abs() > 0.01
        {
            return Err(Probleme::new(Code::CadenceDeLaSuite)
                .avec("cadence", cadence_dite(cadence))
                .avec("nom", choisi.nom())
                .avec("fps", cadence_dite(fps)));
        }
        let mut styles = Vec::new();
        let mut styles_gardes = false;
        let mut styles_manquants = Vec::new();
        if proposition.gardes
            && verbe != "extend_video"
            && crate::styles::prend_les_styles(&familles, choisi.pipeline())
        {
            let (gardes, partis) = self.styles_gardes_pour(choisi.id()).await;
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
            creee: Instant::now(),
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

    pub(crate) async fn styles_gardes_pour(&self, workflow: &str) -> (Vec<Value>, Vec<Value>) {
        let gardes = moodix_store::reglages::lire(&self.options().base, moodix_store::reglages::Cle::PrereglagesStudio)
            .await
            .ok()
            .flatten();
        let siens = crate::prereglages::tous(gardes.as_ref())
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
        siens.into_iter().partition(|s| {
            s.get("name")
                .and_then(Value::as_str)
                .is_some_and(|n| listes.iter().any(|l| l == n))
        })
    }

    /// L'utilisateur donne à une entrée un autre rôle (`#moveReferences`).
    fn deplacer(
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
            let rang = moodix_agent::valeur::entier(changement.get("index"))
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
                    .avec("etiquette", moodix_agent::valeur::dit(actuelles[rang].get("label")))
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
                    .avec("etiquette", moodix_agent::valeur::dit(actuelles[rang].get("label")))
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
    async fn ajouter(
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
            if let Some(rang) = moodix_agent::valeur::entier(source.get("index")).filter(|r| *r > 0) {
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
        let mut seul = workflow.clone().en_valeur();
        let _ = &mut seul;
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
    fn retirer_une_entree(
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
        let rang = moodix_agent::valeur::entier(envoyee.or(tenue))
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
            let requis = moodix_agent::textes::taches()
                .get(verbe)
                .and_then(|t| t.get("roles"))
                .and_then(|r| r.get(comme))
                .and_then(|r| r.get("required"));
            if place.is_some_and(|p| moodix_store::js::vrai(p.get("required"))) || moodix_store::js::vrai(requis) {
                let nom = place
                    .and_then(|p| p.get("name"))
                    .filter(|n| moodix_store::js::vrai(Some(n)))
                    .or_else(|| reference.get("label"));
                return Err(Probleme::new(Code::WorkflowNeSeFaitPasSans)
                    .avec("nom", workflow.nom())
                    .avec("entree", moodix_agent::valeur::dit(nom)));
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
                    && !moodix_store::js::vrai(m.get("off"))
            })
            .filter(|m| sujets_pris(m.get(verbe).and_then(|e| e.get("roles"))) > 0.0)
            .map(|m| moodix_agent::valeur::dit(m.get("name")))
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
