//! Un appel de création du modèle (la dernière branche de `/api/chat` de server.mjs) : ses arguments remis d'aplomb
//! (les images en trop, les prises et les références par leur numéro, un modèle que l'utilisateur n'a pas nommé), les
//! images qu'il passe sans les avoir vues montrées d'abord, un prompt trop mince renvoyé, une image citée et laissée
//! dite, puis la proposition du créateur avec ce que la page en fait (une vidéo jamais montrée, une question, un film
//! bien plus long qu'un clip).

use serde_json::{Map, Value, json};

use crate::creations::{Contexte, Creations};
use crate::passage::Demande;
use axolithe_agent::corps::plafond_des_lectures;
use axolithe_agent::formulation::Formulation;
use axolithe_agent::passages::video;
use axolithe_agent::textes::consignes;
use axolithe_agent::{film, images, prompt_mince, question, references};
use axolithe_core::file::Case;
use axolithe_core::{Code, Probleme};
use axolithe_store::references::Article;

/// Ce qu'il faut pour lire un appel de création.
pub struct Lecture<'a> {
    pub creations: &'a dyn Creations,
    pub demande: &'a Value,
    /// La conversation où l'application lit ce que l'utilisateur a demandé (`corps::conversation`).
    pub page: &'a [Value],
    pub formulation: Formulation,
    pub vision: bool,
    /// Les références du projet (`resources.catalog`).
    pub catalogue: &'a [Article],
    /// Les références jointes au dernier message, vues par un grand modèle (`resources.joined`).
    pub jointes: &'a [String],
    /// Les prises du projet par leur numéro (`projectTakes`) et les numéros effacés.
    pub prises: &'a [Value],
    pub effacees: &'a [i64],
    /// L'état du directeur des modèles, quand l'utilisateur a choisi un défaut (`director.state`).
    pub directeur: Option<&'a axolithe_agent::directeur::Etat>,
    /// Les lectures déjà comptées pour ce tour (`readsOf`).
    pub lectures: &'a mut i64,
    /// La case du modèle que la réponse tient.
    pub case: Case,
}

fn texte_de(demande: &Value, cle: &str) -> String {
    demande.get(cle).and_then(Value::as_str).unwrap_or_default().to_string()
}

fn arguments_de(appel: &Value) -> String {
    appel
        .pointer("/function/arguments")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

/// Un refus dit au modèle (`rejectCall`) : ses arguments étaient faux, il peut corriger ; une panne finit le tour.
fn refuser(appel: Value, probleme: Probleme) -> Result<Option<Demande>, Probleme> {
    match probleme.statut {
        409 | 503 | 500 => Err(probleme),
        _ => Ok(Some(Demande::Invalide {
            appel,
            message: probleme.texte(),
        })),
    }
}

/// Les arguments remis d'aplomb (`withTakes`, `refsToIds`, `withoutUnnamedWorkflow`, `withChosenDefault`) ; ce qui
/// est refusé en route l'est après les images montrées et le prompt renvoyé (`takeError`).
async fn arguments_d_aplomb(lu: &Lecture<'_>, nom: &str, arguments: &mut String) -> Result<(), Probleme> {
    let conversation = texte_de(lu.demande, "conversationId");
    *arguments = axolithe_agent::prises::prises_en_sorties(
        arguments,
        lu.prises,
        Some(&conversation).filter(|c| !c.is_empty()).map(String::as_str),
        lu.effacees,
    )?;
    let catalogue: Vec<Value> = lu.catalogue.iter().map(Article::entier).collect();
    *arguments = references::numeros_en_ids(arguments, &catalogue)?;
    let du_studio = lu.demande.get("inStudio") == Some(&Value::Bool(true));
    let messages = Value::Array(lu.page.to_vec());
    if !du_studio && arguments.contains("\"workflow\"") {
        let modeles = lu.creations.modeles_video().await;
        *arguments = axolithe_create::modele_nomme::sans_workflow_non_nomme(arguments, nom, &messages, &modeles);
    }
    if !du_studio
        && arguments.contains("\"workflow\"")
        && let Some(etat) = lu.directeur
        && !etat.choix.defaults.is_empty()
    {
        *arguments =
            axolithe_create::defaut_choisi::avec_defaut_choisi(arguments, nom, &messages, &etat.entrees, &etat.defauts);
    }
    Ok(())
}

/// Le message d'un remplacement qui ne dit ni la vidéo ni le personnage.
const SOURCE_ET_PERSONNAGE: &str =
    "Donne la vidéo à suivre (source) et le personnage : son image (reference), ou sa description (character).";
/// Ce que la description d'un personnage garde au plus.
const DESCRIPTION: usize = 600;

/// Un personnage à mettre dans une vidéo, sans son image : l'application la fait d'abord, l'utilisateur la garde ou
/// en fait refaire une, puis le remplacement part avec elle (`kind: character`). Son prompt est écrit dans le Studio
/// une fois l'image gardée, d'après la vidéo et elle : écrit ici d'après des mots, la personne de la vidéo prêtait
/// ses vêtements au personnage.
async fn personnage_sans_image(
    lu: &Lecture<'_>,
    natif: Value,
    mut donne: serde_json::Map<String, Value>,
    conversation: &str,
) -> Result<Option<Demande>, Probleme> {
    let ecrit = donne.get("character").filter(|c| axolithe_store::js::vrai(Some(c)));
    let mut decrit = ecrit
        .map(|c| axolithe_agent::passages::texte::trim(&axolithe_agent::valeur::dit(Some(c))).to_string())
        .unwrap_or_default();
    if decrit.is_empty() {
        decrit = axolithe_agent::passages::scene::personnage_de(donne.get("prompt").unwrap_or(&Value::Null));
    }
    let source = donne.get("source").cloned().unwrap_or(Value::Null);
    if axolithe_agent::passages::texte::longueur(&decrit) < 3 || !source.is_object() {
        return refuser(
            natif,
            Probleme::new(Code::BoucleDit)
                .avec("message", SOURCE_ET_PERSONNAGE)
                .statut(400),
        );
    }
    // Son workflow manque d'un fichier : dit d'abord, avant qu'une image ne soit faite pour lui.
    match lu.creations.fichier_manquant(&natif).await {
        Ok(Some(manque)) => {
            return Ok(Some(Demande::Creation {
                appel: natif,
                json: manque,
            }));
        }
        Ok(None) => {}
        Err(probleme) => return refuser(natif, probleme),
    }
    donne.shift_remove("character");
    let prompt = donne
        .get("prompt")
        .filter(|p| axolithe_store::js::vrai(Some(p)))
        .map(|p| axolithe_agent::valeur::dit(Some(p)))
        .unwrap_or_else(|| decrit.clone());
    donne.insert("prompt".into(), json!(axolithe_agent::passages::texte::trim(&prompt)));
    let taille = lu.creations.taille_de_la_source(&source, conversation).await;
    let json = json!({
        "kind": "character",
        "call": natif,
        "character": axolithe_agent::passages::texte::couper(&decrit, DESCRIPTION),
        "imagePrompt": axolithe_agent::passages::scene::prompt_du_personnage(&json!(decrit)),
        "sourceSize": taille,
        "replace": Value::Object(donne),
        // Ce que l'utilisateur a demandé, pour le prompt écrit une fois l'image gardée.
        "asked": axolithe_agent::passages::scene::demande_depuis(lu.page),
    });
    Ok(Some(Demande::Personnage { appel: natif, json }))
}

/// Ce que l'appel de création demande à la boucle.
pub async fn lire(lu: Lecture<'_>, appel: &crate::appels::Appel) -> Result<Option<Demande>, Probleme> {
    let nom = appel.nom.clone();
    let mut arguments = appel.arguments.clone();
    // Autant d'images que l'utilisateur en a demandé, jamais une de plus.
    if nom == "create_image" {
        arguments = images::sans_images_en_trop(&arguments, images::images_demandees(lu.page));
    }
    let erreur_des_prises = arguments_d_aplomb(&lu, &nom, &mut arguments).await.err();
    let mut lu_appel = appel.clone();
    lu_appel.arguments = arguments.clone();
    let natif = crate::passage::appel_natif(&lu_appel)?;
    let tour = texte_de(lu.demande, "turnId");
    let conversation = texte_de(lu.demande, "conversationId");
    let tour_valide = axolithe_store::js::est_uuid(&tour);
    let lectures_permises = lu.demande.get("resources") != Some(&Value::Bool(false));
    let capable = lu.formulation == Formulation::Capable;
    // Les images que l'appel passe au générateur et que le modèle n'a jamais regardées : montrées d'abord.
    let non_vues = if lu.vision && lectures_permises && tour_valide {
        axolithe_store::references::vues::non_vues(
            lu.page,
            lu.catalogue,
            &natif,
            if capable { lu.jointes } else { &[] },
        )
    } else {
        Vec::new()
    };
    let mut mince = prompt_mince::note_mince(lu.page, &natif, capable);
    if !mince.is_empty() && lu.creations.lit_une_consigne(&natif, &conversation).await {
        mince.clear();
    }
    let montrees = |articles: &[&Article]| {
        (
            articles.iter().map(|a| a.id().to_string()).collect::<Vec<_>>(),
            articles
                .iter()
                .map(|a| {
                    format!(
                        "{} · {}",
                        axolithe_agent::valeur::dit(a.montre.get("label")),
                        axolithe_agent::valeur::dit(a.montre.get("name"))
                    )
                })
                .collect::<Vec<_>>()
                .join(", "),
        )
    };
    let plafond = plafond_des_lectures(lu.demande);
    if !non_vues.is_empty() && *lu.lectures + non_vues.len() as i64 <= plafond {
        *lu.lectures += non_vues.len() as i64;
        let (ids, workflow) = montrees(&non_vues);
        return Ok(Some(Demande::Ressources {
            appel: natif,
            ids,
            workflow,
            note: Some(references::note_non_vues().to_string()),
        }));
    }
    if !mince.is_empty() {
        let passees: Vec<&Article> = if lu.vision && lectures_permises {
            lu.catalogue
                .iter()
                .filter(|a| a.est_image() && arguments_de(&natif).contains(a.id()))
                .collect()
        } else {
            Vec::new()
        };
        let place = tour_valide && *lu.lectures + passees.len() as i64 <= plafond;
        if !passees.is_empty() && place {
            *lu.lectures += passees.len() as i64;
            let (ids, workflow) = montrees(&passees);
            return Ok(Some(Demande::Ressources {
                appel: natif,
                ids,
                workflow,
                note: Some(mince),
            }));
        }
        return Ok(Some(Demande::Relance {
            appel: natif,
            message: mince,
        }));
    }
    if let Some(probleme) = erreur_des_prises {
        return refuser(natif, probleme);
    }
    if nom == "create_image"
        && !capable
        && let Some(probleme) = images::images_qui_manquent(&arguments, images::images_demandees(lu.page))
    {
        return refuser(natif, probleme);
    }
    let catalogue: Vec<Value> = lu.catalogue.iter().map(Article::entier).collect();
    let laissees = references::citees_laissees(lu.page, &catalogue, &nom, &arguments_de(&natif), lu.formulation);
    if !laissees.is_empty() {
        let message = references::message_des_citees(&laissees, None, &nom);
        return refuser(
            natif,
            Probleme::new(Code::BoucleDit).avec("message", message).statut(400),
        );
    }
    let mut natif = natif;
    if nom == "replace_character"
        && let Some(Value::Object(mut donne)) = axolithe_agent::json::lire(&arguments_de(&natif))
    {
        let sans_image = donne.get("reference").is_none_or(Value::is_null);
        // Un changement demandé pour un remplacement déjà fait (la même vidéo, sans personnage) : son personnage reste,
        // l'image que l'utilisateur a gardée.
        let nomme = donne
            .get("character")
            .filter(|c| !c.is_null())
            .is_some_and(|c| !axolithe_agent::passages::texte::trim(&axolithe_agent::valeur::dit(Some(c))).is_empty());
        if sans_image
            && !nomme
            && let Some(encore) = axolithe_agent::passages::scene::dernier_remplacement(
                lu.page,
                donne.get("source").unwrap_or(&Value::Null),
            )
        {
            donne.insert("source".into(), encore.get("source").cloned().unwrap_or(Value::Null));
            donne.insert(
                "reference".into(),
                encore.get("reference").cloned().unwrap_or(Value::Null),
            );
            natif["function"]["arguments"] = json!(axolithe_core::json::ecrire(&Value::Object(donne.clone())));
        } else if sans_image {
            return personnage_sans_image(&lu, natif, donne, &conversation).await;
        }
    }
    // Un personnage mis dans une vidéo avec son image : son prompt écrit d'après la vidéo et elle, que le modèle n'a
    // plus sous les yeux ; sinon gardé tel qu'il l'a écrit, et dit.
    let mut scene: Option<Result<(), String>> = None;
    if nom == "replace_character"
        && let Some(Value::Object(mut donne)) = axolithe_agent::json::lire(&arguments_de(&natif))
    {
        donne.shift_remove("character");
        let ecrite = lu
            .creations
            .ecrire_la_scene(
                Value::Object(donne.clone()),
                lu.page.to_vec(),
                conversation.clone(),
                lu.case,
            )
            .await;
        let (arguments, vue) = match ecrite {
            Ok(ecrits) => {
                let vue = ecrits != Value::Object(donne.clone());
                (
                    ecrits,
                    if vue {
                        Ok(())
                    } else {
                        Err("raison inconnue".to_string())
                    },
                )
            }
            Err(pourquoi) => (Value::Object(donne), Err(pourquoi)),
        };
        natif["function"]["arguments"] = json!(axolithe_core::json::ecrire(&arguments));
        scene = Some(vue);
    }
    let citees: Vec<Value> = references::images_citees(lu.page, &catalogue)
        .into_iter()
        .cloned()
        .collect();
    let proposee = lu
        .creations
        .proposer(
            natif.clone(),
            Contexte {
                conversation: conversation.clone(),
                tour,
                messages: lu.page.to_vec(),
                citees,
                gardes: lu.demande.get("inStudio") != Some(&Value::Bool(true)),
            },
        )
        .await;
    let mut demande = match proposee {
        Ok(demande) => demande,
        Err(probleme) => return refuser(natif, probleme),
    };
    let manque = demande.get("missing").is_some_and(|m| !m.is_null());
    let roles = demande
        .pointer("/cited/roles")
        .and_then(Value::as_array)
        .is_some_and(|r| !r.is_empty());
    if roles && references::citees_demandees(&nom, lu.formulation) && !references::citees_dites(lu.page) {
        if let Some(id) = demande.get("requestId").and_then(Value::as_str) {
            lu.creations.refuser(id);
        }
        let laissees: Vec<Value> = demande
            .pointer("/cited/left")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let roles: Vec<String> = demande
            .pointer("/cited/roles")
            .and_then(Value::as_array)
            .map(|r| r.iter().map(|v| axolithe_agent::valeur::dit(Some(v))).collect())
            .unwrap_or_default();
        let message = references::message_des_citees(&laissees.iter().collect::<Vec<_>>(), Some(&roles), &nom);
        return refuser(
            natif,
            Probleme::new(Code::BoucleDit).avec("message", message).statut(400),
        );
    }
    if demande.get("kind").and_then(Value::as_str) == Some("retry") {
        let message = texte_de(&demande, "message");
        let appel = demande.get("call").cloned().unwrap_or(natif);
        return Ok(Some(Demande::Relance { appel, message }));
    }
    if let (Some(vue), Some(objet)) = (scene, demande.as_object_mut()) {
        dire_la_scene(objet, &vue);
    }
    let appel_garde = demande.get("call").cloned().unwrap_or_else(|| natif.clone());
    let id = texte_de(&demande, "requestId");
    // « Tout autoriser » : ni les mots d'avant une vidéo ni une question ne la retiennent. Jamais pour une création cloud.
    let part_seule =
        demande.get("autoAllow") == Some(&Value::Bool(true)) && demande.get("cloud").is_none_or(Value::is_null);
    if let Some(objet) = demande.as_object_mut()
        && !manque
        && !part_seule
    {
        if video::annonce_manquante(lu.page, &appel_garde, !capable) {
            objet.insert("brief".into(), json!(true));
            objet.insert(
                "cardBrief".into(),
                json!(if capable {
                    &consignes().carte_capable
                } else {
                    &consignes().carte
                }),
            );
            objet.insert(
                "studioBrief".into(),
                json!(if capable {
                    &consignes().studio_capable
                } else {
                    &consignes().studio
                }),
            );
            lu.creations.retenir(&id);
            objet.insert("autoAllow".into(), json!(false));
        } else if !capable && !video::vue_avant(lu.page, &appel_garde) {
            lu.creations.retenir(&id);
            objet.insert("autoAllow".into(), json!(false));
        }
        let question = question::question_pour(lu.page, &natif);
        if !question.is_empty() {
            objet.insert("question".into(), json!(question));
            lu.creations.retenir(&id);
            objet.insert("autoAllow".into(), json!(false));
        }
    }
    // Une vidéo bien plus longue qu'un clip que le modèle n'a pas confiée à la Bobine : l'application le fait.
    let film_note = demande
        .get("notes")
        .and_then(Value::as_array)
        .is_some_and(|notes| notes.iter().any(|n| n.as_str() == Some(consignes().film.as_str())));
    if !manque && nom == "create_video" && film_note {
        lu.creations.refuser(&id);
        return match film::demande_de_film(&arguments_de(&natif), lu.page, true) {
            Ok(film) => Ok(Some(Demande::Film {
                json: film.json(&natif),
                appel: natif,
            })),
            Err(probleme) => refuser(natif, probleme),
        };
    }
    Ok(Some(Demande::Creation {
        appel: appel_garde,
        json: demande,
    }))
}

/// Le prompt d'un personnage mis dans une vidéo, dit sur sa proposition : écrit d'après la scène, ou gardé tel quel, et
/// pourquoi.
pub(crate) fn dire_la_scene(objet: &mut Map<String, Value>, vue: &Result<(), String>) {
    const GARDE: &str = "Prompt d’Axolithe : à relire.";
    let note = match vue {
        Ok(()) => "Prompt écrit par l’application d’après la vidéo et l’image du personnage.",
        Err(_) => GARDE,
    };
    if let Some(Value::Array(notes)) = objet.get_mut("notes") {
        notes.push(json!(note));
    } else {
        objet.insert("notes".into(), json!([note]));
    }
    if let Err(pourquoi) = vue {
        let mut bulles = objet
            .get("noteTips")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        bulles.insert(
            GARDE.into(),
            json!(format!(
                "Gardé tel qu’Axolithe l’a écrit ({pourquoi}) : il doit décrire ce que la vidéo montre."
            )),
        );
        objet.insert("noteTips".into(), Value::Object(bulles));
    }
}
