//! L'agent (étape 6, `axolithe-agent`) : les demandes au modèle hors d'une conversation (baguette, plans, bobine), les copies réduites des images qu'il regarde. Le chat, son contexte et le nom d'une conversation : `tours.rs` ; les modèles distants et leurs comptes : `distants.rs`.
//!
//! Les copies réduites d'une prise pour le modèle sont faites ici, par FFmpeg.

use axum::Router;
use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::routing::post as route_post;
use serde_json::{Map, Value, json};

use axolithe_core::file::Case;
use axolithe_core::{Annulation, Code, Probleme};
use axolithe_store::prises;
use axolithe_store::reglages::{self, Cle};

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/studio/enrich", route_post(enrichir))
        .route("/api/montages/describe", route_post(decrire))
        .route("/api/tools/animate", route_post(animer))
}

/// L'historique est gardé : une prise s'écrit dans la base (sinon pour la session seulement).
async fn historique(etat: &Etat) -> bool {
    reglages::lire(&etat.base, Cle::Preferences)
        .await
        .ok()
        .flatten()
        .and_then(|p| p.get("saveHistory").cloned())
        != Some(Value::Bool(false))
}

/// Les copies réduites des images jointes qui n'ont pas la leur, comme la page les fait (`fillCopies`).
pub(crate) async fn copies_jointes(etat: &Etat, conversation: &str, messages: &[Value]) -> Map<String, Value> {
    let mut copies = Map::new();
    for parties in messages.iter().filter_map(|message| message["content"].as_array()) {
        let images: Vec<&Value> = parties.iter().filter(|partie| partie["type"] == "image_url").collect();
        for partie in &images {
            let Some(fichier) = partie["file"].as_str().filter(|_| partie.get("image_url").is_none()) else {
                continue;
            };
            let (dossier, id, nom) = (
                etat.dossiers.historique.clone(),
                conversation.to_string(),
                fichier.to_string(),
            );
            let trouvee =
                tokio::task::spawn_blocking(move || axolithe_store::conversations::piece_jointe(&dossier, &id, &nom))
                    .await;
            let (Ok(Ok((chemin, _))), Ok(ffmpeg)) = (trouvee, etat.ffmpeg.obtenir().await) else {
                continue;
            };
            let travail = etat.dossiers.donnees.join("tmp");
            let faite =
                axolithe_media::copie::copie_reduite(&ffmpeg, &chemin, images.len(), &travail, &Annulation::new())
                    .await;
            if let Ok(copie) = faite {
                copies.insert(fichier.to_string(), json!(copie));
            }
        }
    }
    copies
}

/// Les copies réduites d'une prise, faites ici d'après ses fichiers, gardées pour la session comme celles de la page
/// (`analysisDataUrl`, et pour une vidéo `analysisFrames` : son premier instant, celui du milieu, le dernier). Rend
/// ce que le modèle regarde : la copie d'une image, la planche d'une vidéo (`prepareStoryboard`, que la page dessinait
/// et ne gardait pas). Un son, un objet : rien.
pub(crate) async fn faire_les_copies(etat: &Etat, conversation: &str, id: &str) -> Vec<String> {
    let session = etat.session.clone();
    let (lue_conversation, lu_id) = (conversation.to_string(), id.to_string());
    let Ok(fiche) = etat
        .base
        .faire(move |connexion| prises::obtenir(connexion, &session, &lue_conversation, &lu_id, false))
        .await
    else {
        return Vec::new();
    };
    let video = match fiche.get("mediaType").and_then(Value::as_str) {
        None | Some("image") => false,
        Some("video") => true,
        Some(_) => return Vec::new(),
    };
    let Ok(ffmpeg) = etat.ffmpeg.obtenir().await else {
        return Vec::new();
    };
    let travail = etat.dossiers.donnees.join("tmp");
    let _ = tokio::fs::create_dir_all(&travail).await;
    let sorties = fiche
        .get("outputs")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let nombre = sorties.len();
    let fps = fiche
        .get("parameters")
        .and_then(|p| p.get("fps"))
        .and_then(Value::as_f64)
        .filter(|fps| *fps > 0.0)
        .unwrap_or(24.0);
    let mut images = Vec::new();
    // Par sortie : sa copie, et les instants d'une vidéo.
    let mut copies: Vec<Option<(String, Option<Value>)>> = Vec::new();
    for (rang, sortie) in sorties.iter().enumerate() {
        if sortie.get("removed") == Some(&Value::Bool(true)) {
            copies.push(None);
            continue;
        }
        let mut reference = Map::new();
        reference.insert("output_id".into(), json!(id));
        reference.insert("output_index".into(), json!(rang));
        let Ok(fichier) = etat.createur.fichier_de(&reference, conversation).await else {
            copies.push(None);
            continue;
        };
        let annulation = Annulation::new();
        let faite = if video {
            axolithe_media::planche::planche_de_video(&ffmpeg, &fichier.chemin, fps, &travail, &annulation)
                .await
                .ok()
                .and_then(|planche| {
                    let instants: Vec<Value> = planche
                        .images
                        .iter()
                        .map(|(temps, url)| json!({"time": temps, "url": url}))
                        .collect();
                    let premiere = planche.images.first()?.1.clone();
                    images.push(planche.planche);
                    Some((premiere, Some(Value::Array(instants))))
                })
        } else {
            axolithe_media::copie::copie_reduite(&ffmpeg, &fichier.chemin, nombre, &travail, &annulation)
                .await
                .ok()
                .map(|copie| {
                    images.push(copie.clone());
                    (copie, None)
                })
        };
        copies.push(faite);
    }
    if images.is_empty() {
        return Vec::new();
    }
    let mut gardee = fiche;
    if let Some(Value::Array(sorties)) = gardee.get_mut("outputs") {
        for (sortie, copie) in sorties.iter_mut().zip(&copies) {
            if let (Some((copie, instants)), Some(objet)) = (copie, sortie.as_object_mut()) {
                objet.insert("analysisDataUrl".into(), json!(copie));
                if let Some(instants) = instants {
                    objet.insert("analysisFrames".into(), instants.clone());
                }
            }
        }
    }
    let ecrite = historique(etat).await;
    let session = etat.session.clone();
    let (conversation, id) = (conversation.to_string(), id.to_string());
    let _ = etat
        .base
        .faire(move |connexion| {
            // Effacée pendant que ses copies se faisaient : elle ne revient pas.
            prises::obtenir(connexion, &session, &conversation, &id, false)?;
            prises::mettre(connexion, &session, &Value::Object(gardee), ecrite)
        })
        .await;
    images
}

/// Le temps qu'un passage dédié a pour répondre (`enrichTimeoutMs`).
const DELAI_DES_PASSAGES: std::time::Duration = std::time::Duration::from_secs(90);
/// Les rôles des entrées montrées à « Enrichir » (`INPUT_ROLES`).
const ROLES_MONTRES: [&str; 4] = ["source", "start_image", "end_image", "reference"];

/// D'où les passages dédiés lisent les images : les références, les vignettes et les fichiers des prises.
pub(crate) struct SourcesDesImages {
    etat: Etat,
}

impl axolithe_agent::passages::scene::Sources for SourcesDesImages {
    async fn ressource(&self, id: &str) -> Result<Value, Probleme> {
        axolithe_store::references::lire_active(&self.etat.base, &self.etat.dossiers.donnees, id).await
    }

    async fn images_de_sortie(
        &self,
        conversation: &str,
        sortie: &str,
        rang: f64,
    ) -> Option<axolithe_agent::passages::scene::Lues> {
        let session = self.etat.session.clone();
        let (conversation, sortie) = (conversation.to_string(), sortie.to_string());
        let fiche = self
            .etat
            .base
            .faire(move |connexion| prises::obtenir(connexion, &session, &conversation, &sortie, false))
            .await
            .ok()?;
        let rang = if rang.is_finite() && rang >= 0.0 {
            rang as usize
        } else {
            0
        };
        let source = fiche.get("outputs")?.get(rang)?.get("source")?;
        if fiche.get("provider").and_then(Value::as_str) != Some("native") || source.is_null() {
            return None;
        }
        if fiche.get("mediaType").and_then(Value::as_str).unwrap_or("image") != "video" {
            return Some(axolithe_agent::passages::scene::Lues {
                adresses: Vec::new(),
                video: Some(false),
            });
        }
        let chemin = self
            .etat
            .dossiers
            .sorties
            .join(source.get("subfolder").and_then(Value::as_str).unwrap_or_default())
            .join(source.get("filename").and_then(Value::as_str).unwrap_or_default());
        let moteur = &self.etat.moteur_python;
        let etat_du_moteur = moteur.etat();
        // Quelques images de la vidéo, lues par le moteur quand il ne fait rien d'autre (`videoFrames`).
        let adresses =
            if etat_du_moteur.state == axolithe_engines::python::etat::EtatMoteur::Ready && !etat_du_moteur.busy {
                moteur
                    .moteur()
                    .demander(
                        axolithe_engines::python::protocole::Methode::Frames,
                        json!({"path": chemin.to_string_lossy(), "count": 3, "side": 512}),
                        axolithe_engines::python::moteur::OptionsDemande {
                            delai: Some(std::time::Duration::from_secs(30)),
                            ..Default::default()
                        },
                    )
                    .await
                    .ok()
                    .and_then(|r| r.get("frames").and_then(Value::as_array).cloned())
                    .unwrap_or_default()
                    .into_iter()
                    .filter_map(|f| f.get("url").filter(|u| u.is_string()).cloned())
                    .collect()
            } else {
                Vec::new()
            };
        Some(axolithe_agent::passages::scene::Lues {
            adresses,
            video: Some(true),
        })
    }

    async fn vignette(&self, cle: &str) -> Option<Vec<u8>> {
        axolithe_store::vignettes::lire(&self.etat.base, &self.etat.dossiers.donnees, cle)
            .await
            .ok()
    }

    async fn original(&self, conversation: Option<&str>, sortie: &str, rang: f64) -> Option<String> {
        let conversation = conversation?.to_string();
        let mut reference = Map::new();
        reference.insert("output_id".into(), json!(sortie));
        reference.insert(
            "output_index".into(),
            json!(if rang.is_finite() && rang >= 0.0 {
                rang as u64
            } else {
                0
            }),
        );
        let fichier = self.etat.createur.fichier_de(&reference, &conversation).await.ok()?;
        if !fichier.mime.starts_with("image/") {
            return None;
        }
        let octets = tokio::fs::read(&fichier.chemin).await.ok()?;
        let genre = if fichier.mime == "image/jpeg" {
            "jpeg"
        } else if fichier.mime == "image/webp" {
            "webp"
        } else {
            "png"
        };
        Some(format!(
            "data:image/{genre};base64,{}",
            axolithe_media::image_fixe::base64(&octets)
        ))
    }
}

/// Le modèle de chat pour un passage dédié, tenu comme une réponse (`holdChat`) : refusé quand il n'a pas de case libre.
async fn modele_du_passage(
    etat: &Etat,
) -> Result<(crate::routes::tours::PourUnPassage, axolithe_core::file::Place), Probleme> {
    use axolithe_core::file::{Demande, Genre, Politique};
    let place = etat
        .file
        .prendre(
            Demande::new(Genre::DemandeChat, &crate::routes::tours::cases_du_chat(etat), true),
            Politique::SiLibre,
        )
        .await
        .map_err(|_| Probleme::new(Code::BoucleReponseEnCours))?;
    let (fournisseur, vue) = crate::routes::tours::modele_actuel(etat).await?;
    let pret = etat.distants.modele.connexion().is_some()
        || etat.moteurs.chat.etat_seul() == axolithe_engines::etat::EtatModele::Ready;
    Ok((
        crate::routes::tours::PourUnPassage {
            fournisseur,
            etat: axolithe_agent::passages::demande::EtatModele {
                pret,
                vision: vue.vision,
                local: vue.local,
            },
            case: place.case(),
        },
        place,
    ))
}

async fn consignes(etat: &Etat) -> String {
    reglages::lire(&etat.base, Cle::Consignes)
        .await
        .ok()
        .flatten()
        .and_then(|c| c.as_str().map(str::to_string))
        .unwrap_or_default()
}

fn conversation_de(demande: &Map<String, Value>) -> Option<String> {
    demande
        .get("conversationId")
        .and_then(Value::as_str)
        .map(str::to_string)
}

/// Une demande dédiée trop lente : dite dans les mots de l'ancien serveur.
fn trop_lent(echec: axolithe_agent::passages::demande::Echec) -> Probleme {
    match echec {
        axolithe_agent::passages::demande::Echec::Delai => {
            Probleme::new(Code::ModeleChatDelai).avec("secondes", DELAI_DES_PASSAGES.as_secs())
        }
        autre @ (axolithe_agent::passages::demande::Echec::Arretee
        | axolithe_agent::passages::demande::Echec::Autre(_)) => Probleme::interne(format!("{autre:?}")),
    }
}

/// `/api/studio/enrich` : ce que l'utilisateur a tapé dans le Studio, réécrit par le modèle de chat en prompt entier.
async fn enrichir(State(etat): State<Etat>, entetes: HeaderMap, corps_: Body) -> Resultat {
    use axolithe_agent::passages::{scene, studio};
    let demande = corps::objet(&entetes, corps_, corps::LIMITE).await?;
    let vrai = |cle: &str| axolithe_store::js::vrai(demande.get(cle));
    let des_images =
        demande.get("verb").and_then(Value::as_str) == Some("replace_character") && vrai("source") && vrai("reference");
    let Some(prompt) = demande.get("prompt").and_then(Value::as_str) else {
        return Err(Probleme::new(Code::EnrichirSansMots).into());
    };
    if prompt.trim().is_empty() && !des_images {
        return Err(Probleme::new(Code::EnrichirSansMots).into());
    }
    let (modele, place) = modele_du_passage(&etat).await?;
    let sources = SourcesDesImages { etat: etat.clone() };
    let conversation = conversation_de(&demande);
    let lieux = scene::Lieux {
        sources: &sources,
        messages: &[],
        conversation: conversation.as_deref(),
    };
    if des_images {
        // Un personnage mis dans une vidéo : le prompt écrit d'après la vidéo et l'image, ce qui est tapé gardé
        // comme ce que l'utilisateur demande.
        let tape = json!(axolithe_store::texte::debut(prompt.trim(), 4000));
        let jet = demande
            .get("draft")
            .and_then(Value::as_str)
            .map(|d| json!(axolithe_store::texte::debut(d.trim(), 4000)))
            .unwrap_or(json!(""));
        let donnes = json!({"prompt": tape, "source": demande.get("source"), "reference": demande.get("reference")});
        let ecrit = scene::avec_prompt(
            &donnes,
            &modele,
            &lieux,
            &scene::Ecrire {
                demande: &tape,
                jet: Some(&jet),
                delai: DELAI_DES_PASSAGES,
            },
            Some(place.annulation()),
        )
        .await;
        drop(place);
        return match ecrit {
            Ok(scene::Ecrit::Prompt(arguments)) => Ok(json(
                StatusCode::OK,
                &json!({"prompt": arguments.get("prompt"), "seen": true}),
            )),
            Ok(scene::Ecrit::Garde(_)) | Err(_) => Err(Probleme::new(if modele.etat.vision {
                Code::EnrichirScenePasEcrit
            } else {
                Code::EnrichirSceneSansVision
            })
            .into()),
        };
    }
    let donnees: Vec<Value> = demande
        .get("inputs")
        .and_then(Value::as_array)
        .map(|liste| {
            liste
                .iter()
                .filter(|item| {
                    item.get("role")
                        .and_then(Value::as_str)
                        .is_some_and(|r| ROLES_MONTRES.contains(&r))
                        && item.get("source").is_some_and(Value::is_object)
                })
                .take(5)
                .cloned()
                .collect()
        })
        .unwrap_or_default();
    let voit = modele.etat.vision && modele.etat.pret;
    let mut images = Vec::new();
    if voit {
        for item in &donnees {
            let adresse = axolithe_agent::passages::plan::image_de(&item["source"], &lieux).await;
            if !adresse.is_empty() {
                images.push(json!({"role": item["role"], "url": adresse}));
            }
        }
    }
    let preferences = consignes(&etat).await;
    let messages = studio::messages(
        &studio::Enrichir {
            prompt: &json!(prompt),
            verbe: demande.get("verb").unwrap_or(&Value::Null),
            preferences: &preferences,
            famille: demande.get("family").unwrap_or(&Value::Null),
            images: &images,
        },
        axolithe_agent::textes::taches(),
        &etat.catalogue.familles.manifestes,
    );
    let ecrit = studio::enrichir(&modele, messages, DELAI_DES_PASSAGES, Some(place.annulation())).await;
    drop(place);
    let prompt = ecrit?;
    let mut reponse = Map::new();
    reponse.insert("prompt".into(), json!(prompt));
    if !images.is_empty() {
        reponse.insert("seen".into(), json!(images.len()));
    }
    if !donnees.is_empty() && images.is_empty() {
        reponse.insert(
            "unseen".into(),
            json!(if modele.etat.vision { "lost" } else { "blind" }),
        );
    }
    Ok(json(StatusCode::OK, &Value::Object(reponse)))
}

/// `/api/montages/describe` : ce qui se passe dans un plan à faire d'une bobine, écrit d'après ses images.
async fn decrire(State(etat): State<Etat>, entetes: HeaderMap, corps_: Body) -> Resultat {
    use axolithe_agent::passages::{plan, scene};
    let demande = corps::objet(&entetes, corps_, corps::LIMITE).await?;
    let secondes = demande.get("seconds").map_or(f64::NAN, scene_nombre);
    let verbe = demande.get("verb").and_then(Value::as_str).unwrap_or_default();
    if !(secondes > 0.0 && secondes <= 120.0) || !["create_video", "extend_video"].contains(&verbe) {
        return Err(Probleme::new(Code::PlanDemandeInvalide).into());
    }
    let source = |cle: &str| match demande.get(cle) {
        None => true,
        Some(valeur) => valeur.is_object(),
    };
    if !source("start") || !source("end") || (demande.get("start").is_none() && demande.get("end").is_none()) {
        return Err(Probleme::new(Code::PlanSansImage).into());
    }
    let (modele, place) = modele_du_passage(&etat).await?;
    let sources = SourcesDesImages { etat: etat.clone() };
    let conversation = conversation_de(&demande);
    let lieux = scene::Lieux {
        sources: &sources,
        messages: &[],
        conversation: conversation.as_deref(),
    };
    let preferences = consignes(&etat).await;
    let avant = demande
        .get("previous")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let rien = Value::Null;
    let ecrit = plan::ecrire(
        &plan::Demande {
            debut: demande.get("start").unwrap_or(&rien),
            fin: demande.get("end").unwrap_or(&rien),
            secondes,
            suite: verbe == "extend_video",
            avant: &avant,
            preferences: &preferences,
            durees: None,
        },
        &modele,
        &lieux,
        axolithe_agent::textes::taches(),
        DELAI_DES_PASSAGES,
        Some(place.annulation()),
    )
    .await;
    drop(place);
    match ecrit {
        Ok(ecrit) => Ok(json(StatusCode::OK, &json!({"prompt": ecrit.prompt}))),
        Err(plan::PasEcrit::Raison(probleme)) => Err(probleme.statut(502).into()),
        Err(plan::PasEcrit::Echec(echec)) => Err(trop_lent(echec).into()),
    }
}

/// `Number(valeur)` de JavaScript.
fn scene_nombre(valeur: &Value) -> f64 {
    match valeur {
        Value::Number(n) => n.as_f64().unwrap_or(f64::NAN),
        Value::String(t) if t.trim().is_empty() => 0.0,
        Value::String(t) => t.trim().parse().unwrap_or(f64::NAN),
        Value::Bool(b) => f64::from(u8::from(*b)),
        Value::Null => 0.0,
        Value::Array(_) | Value::Object(_) => f64::NAN,
    }
}

/// `/api/tools/animate` : « Animer » de la fenêtre d'une image. Axolithe regarde l'image, écrit ce qui se passe dans
/// la vidéo et choisit sa durée ; la vidéo est proposée avec l'image pour début, au format de l'image.
async fn animer(State(etat): State<Etat>, entetes: HeaderMap, corps_: Body) -> Resultat {
    use axolithe_agent::passages::{plan, scene};
    let demande = corps::objet(&entetes, corps_, corps::LIMITE).await?;
    if etat.createur.active() {
        return Err(Probleme::new(Code::AttendreFinGenerationEnCours).into());
    }
    let (modele, place) = modele_du_passage(&etat).await.map_err(|probleme| {
        if probleme.code == Code::BoucleReponseEnCours {
            Probleme::new(Code::AxolitheRepondAttendre)
        } else {
            probleme
        }
    })?;
    let conversation = demande
        .get("conversationId")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let id = demande
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let rang = demande
        .get("index")
        .and_then(Value::as_u64)
        .filter(|r| *r < 64)
        .unwrap_or(0) as usize;
    if !axolithe_store::js::est_uuid(&conversation) || !axolithe_store::js::est_uuid(&id) {
        return Err(Probleme::new(Code::PriseInvalide).into());
    }
    if let Some(projet) = demande.get("project") {
        let projet = projet
            .as_str()
            .filter(|p| axolithe_store::js::projet_valide(p))
            .unwrap_or(axolithe_store::projets::INBOX);
        etat.session.nommer_projet(&conversation, projet);
    }
    let workflows = crate::routes::catalogue::liste_actuelle(&etat).await?;
    let cible = axolithe_agent::catalogue::Catalogue {
        workflows: &workflows,
        familles: &etat.catalogue.familles,
    }
    .animation()
    .ok_or_else(|| Probleme::new(Code::AnimerSansModele))?;
    let session = etat.session.clone();
    let (lue_conversation, lu_id) = (conversation.clone(), id.clone());
    let fiche = etat
        .base
        .faire(move |connexion| prises::obtenir(connexion, &session, &lue_conversation, &lu_id, false))
        .await?;
    let sortie = fiche.get("outputs").and_then(|s| s.get(rang));
    if fiche.get("mediaType").is_some_and(|m| !m.is_null())
        || sortie.is_none_or(|s| s.get("removed") == Some(&Value::Bool(true)))
    {
        return Err(Probleme::new(Code::AnimerImageSeulement).into());
    }
    let mut source = Map::new();
    source.insert("output".into(), json!(id));
    if rang > 0 {
        source.insert("index".into(), json!(rang));
    }
    let source = Value::Object(source);
    let durees = cible.get("lengths").filter(|l| l.is_object()).map(|l| plan::Durees {
        min: l.get("min").and_then(Value::as_f64).unwrap_or(0.0),
        max: l.get("max").and_then(Value::as_f64).unwrap_or(0.0),
        habituelle: l.get("standard").and_then(Value::as_f64).unwrap_or(0.0),
    });
    let sources = SourcesDesImages { etat: etat.clone() };
    let lieux = scene::Lieux {
        sources: &sources,
        messages: &[],
        conversation: Some(&conversation),
    };
    let preferences = consignes(&etat).await;
    let rien = Value::Null;
    let ecrit = plan::ecrire(
        &plan::Demande {
            debut: &source,
            fin: &rien,
            secondes: cible.get("seconds").and_then(Value::as_f64).unwrap_or(5.0),
            suite: false,
            avant: "",
            preferences: &preferences,
            durees,
        },
        &modele,
        &lieux,
        axolithe_agent::textes::taches(),
        DELAI_DES_PASSAGES,
        Some(place.annulation()),
    )
    .await;
    drop(place);
    let ecrit = match ecrit {
        Ok(ecrit) => ecrit,
        Err(plan::PasEcrit::Raison(probleme)) => return Err(probleme.statut(502).into()),
        Err(plan::PasEcrit::Echec(echec)) => return Err(trop_lent(echec).into()),
    };
    let mut arguments = Map::new();
    arguments.insert("prompt".into(), json!(ecrit.prompt));
    arguments.insert("start_image".into(), source);
    arguments.insert("workflow".into(), cible.get("id").cloned().unwrap_or(Value::Null));
    if let Some(secondes) = ecrit.secondes.filter(|s| s.is_finite()) {
        arguments.insert("duration".into(), axolithe_core::json::nombre(secondes));
    }
    arguments.insert(
        "intention".into(),
        json!("Image animée par Axolithe, depuis sa fenêtre."),
    );
    let appel = json!({
        "id": format!("action{}", &uuid::Uuid::new_v4().simple().to_string()[..24]),
        "type": "function",
        "function": {"name": "create_video", "arguments": axolithe_core::json::ecrire(&Value::Object(arguments))},
    });
    let proposee = etat
        .createur
        .proposer(
            &[appel],
            axolithe_create::demande::Contexte {
                conversation,
                tour: uuid::Uuid::new_v4().to_string(),
                a_la_main: true,
                ..axolithe_create::demande::Contexte::default()
            },
        )
        .await?;
    Ok(json(StatusCode::OK, &proposee))
}

/// Le prompt d'un personnage mis dans une vidéo, écrit par le modèle de chat d'après la vidéo et l'image du personnage
/// (`withScenePrompt`) : les arguments écrits, ou pourquoi ils restent tels quels. Demandé pendant la réponse du tour,
/// qui tient déjà cette case du modèle.
pub(crate) async fn ecrire_la_scene(
    etat: &Etat,
    arguments: &Value,
    messages: &[Value],
    conversation: &str,
    case: Case,
) -> Result<Value, String> {
    use axolithe_agent::passages::scene;
    let (fournisseur, vue) = crate::routes::tours::modele_actuel(etat).await.map_err(|p| p.texte())?;
    let pret = etat.distants.modele.connexion().is_some()
        || etat.moteurs.chat.etat_seul() == axolithe_engines::etat::EtatModele::Ready;
    let modele = crate::routes::tours::PourUnPassage {
        fournisseur,
        etat: axolithe_agent::passages::demande::EtatModele {
            pret,
            vision: vue.vision,
            local: vue.local,
        },
        case,
    };
    let sources = SourcesDesImages { etat: etat.clone() };
    let lieux = scene::Lieux {
        sources: &sources,
        messages,
        conversation: Some(conversation),
    };
    let demande = json!(scene::demande_depuis(messages));
    let ecrit = scene::avec_prompt(
        arguments,
        &modele,
        &lieux,
        &scene::Ecrire {
            demande: &demande,
            jet: None,
            delai: std::time::Duration::from_secs(60),
        },
        None,
    )
    .await;
    match ecrit {
        Ok(scene::Ecrit::Prompt(ecrits)) => Ok(ecrits),
        Ok(scene::Ecrit::Garde(pourquoi)) => Err(pourquoi),
        Err(_) => Err("erreur de la demande".into()),
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use crate::{ChoixCoffre, Options, lancer};
    use axolithe_core::chemins::Dossiers;
    use axolithe_essais::attendre_que;

    const CONV: &str = "11111111-2222-4333-8444-555555555555";
    const VIDEO: &str = "aaaaaaaa-0000-4000-8000-000000000001";

    /// La prise effacée pour de bon pendant que ses copies se font : elle ne revient pas dans la base.
    #[tokio::test]
    async fn une_prise_effacee_pendant_ses_copies_ne_revient_pas() {
        let (donnees, public) = (axolithe_essais::dossier().unwrap(), axolithe_essais::dossier().unwrap());
        std::fs::write(public.path().join("index.html"), "<!doctype html>").unwrap();
        let lance = lancer(Options {
            port: 0,
            dossiers: Dossiers::depuis(donnees.path().to_path_buf(), None, public.path().to_path_buf()),
            coffre: ChoixCoffre::Memoire,
            controle: Default::default(),
        })
        .await
        .unwrap();
        let etat = &lance.etat;
        if let Some(ffmpeg) = axolithe_media::ffmpeg::Ffmpeg::trouver(&donnees.path().join("nulle-part")).await {
            let video = etat.dossiers.sorties.join("video");
            std::fs::create_dir_all(&video).unwrap();
            let mut arguments = axolithe_media::ffmpeg::debut();
            arguments.extend(axolithe_media::ffmpeg::args([
                "-f",
                "lavfi",
                "-i",
                "testsrc2=size=640x360:rate=24:duration=20",
                "-pix_fmt",
                "yuv420p",
            ]));
            arguments.push(axolithe_media::ffmpeg::fichier(&video.join("clip.mp4")));
            axolithe_media::ffmpeg::lancer(
                &ffmpeg.ffmpeg,
                &arguments,
                Default::default(),
                &Annulation::new(),
                |_| {},
            )
            .await
            .unwrap();
            let prise = json!({
                "mediaType": "video", "id": VIDEO, "conversationId": CONV, "workflowId": "ltx-2-5",
                "workflowName": "LTX 2.5", "prompt": "un renard", "parameters": {}, "provider": "native",
                "createdAt": "2026-12-01T10:00:00.000Z",
                "outputs": [{ "source": { "filename": "clip.mp4", "subfolder": "video", "type": "output" } }],
            });
            prises::mettre(&mut etat.base.tenir(), &etat.session, &prise, true).unwrap();
            let effacement = async {
                attendre_que("la planche commencée", async || {
                    let commencee = std::fs::read_dir(etat.dossiers.donnees.join("tmp"))
                        .into_iter()
                        .flatten()
                        .any(|entree| entree.unwrap().file_name().to_string_lossy().starts_with("planche-"));
                    if commencee { Ok(()) } else { Err("pas encore") }
                })
                .await;
                etat.base
                    .tenir()
                    .execute_batch("DELETE FROM sorties; DELETE FROM creations;")
                    .unwrap();
            };
            tokio::join!(faire_les_copies(etat, CONV, VIDEO), effacement);
            let revenues: i64 = etat
                .base
                .tenir()
                .query_row("SELECT COUNT(*) FROM creations", [], |ligne| ligne.get(0))
                .unwrap();
            assert_eq!(revenues, 0);
        } else {
            eprintln!("pas de FFmpeg sur cette machine : l'effacement pendant les copies n'est pas essayé");
        }
        lance.etat.arret.annuler();
        lance.fini.await.unwrap();
    }
}
