//! L'agent (étape 6, `moodix-agent`) : les demandes au modèle hors d'une conversation (baguette, plans, bobine), ce qu'il lit des prises et des références. Le chat, son contexte et le nom d'une conversation : `tours.rs` ; les modèles distants et leurs comptes : `distants.rs`.
//!
//! Les copies réduites d'une prise pour le modèle : faites par la page (`/api/gallery/analysis`), ou ici, par FFmpeg,
//! quand aucune page ne les a faites (la page fermée pendant la création).

use axum::Router;
use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode, Uri};
use axum::routing::post as route_post;
use serde_json::{Map, Value, json};

use moodix_core::{Annulation, Code, Probleme};
use moodix_store::prises;
use moodix_store::reglages::{self, Cle};

use crate::corps;
use crate::etat::Etat;
use crate::reponse::{Resultat, json};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/gallery/analysis", route_post(analyse))
        .route("/api/gallery/review", route_post(analyse))
        .route("/api/gallery/read", route_post(lire_une_prise))
        .route("/api/resources/read", route_post(lire_des_references))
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

/// Une dimension donnée par la page : un entier de 1 à 131 072.
fn cote(valeur: Option<&Value>) -> bool {
    valeur
        .and_then(Value::as_u64)
        .is_some_and(|v| (1..=131_072).contains(&v))
}

/// `/api/gallery/analysis` (les copies réduites faites par la page, gardées pour la session) et
/// `/api/gallery/review` (l'analyse d'une prise regardée par le modèle, gardée avec elle).
async fn analyse(State(etat): State<Etat>, uri: Uri, entetes: HeaderMap, corps_: Body) -> Resultat {
    let demande = corps::objet(&entetes, corps_, corps::LIMITE).await?;
    if etat.createur.active() && !etat.createur.etat_dit(false).is_some_and(|t| t["blocked"] == true) {
        return Err(Probleme::new(Code::OperationEnCours).into());
    }
    let revue = uri.path() == "/api/gallery/review";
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
    let session = etat.session.clone();
    let (lue_conversation, lu_id) = (conversation.clone(), id.clone());
    let mut fiche = etat
        .base
        .faire(move |connexion| prises::obtenir(connexion, &session, &lue_conversation, &lu_id, !revue))
        .await?;
    if revue {
        let texte = demande.get("text").and_then(Value::as_str);
        let statut = demande.get("status").and_then(Value::as_str);
        let valide = texte.is_some_and(|t| t.encode_utf16().count() <= 200_000)
            && statut.is_some_and(|s| ["reviewed", "correction_requested"].contains(&s));
        if !valide {
            return Err(Probleme::new(Code::GalerieAnalyseInvalide).into());
        }
        fiche.insert(
            "analysis".into(),
            json!({"text": texte, "status": statut, "checkedAt": moodix_store::instants::maintenant()}),
        );
    } else {
        let sorties = fiche
            .get("outputs")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let images = demande
            .get("images")
            .and_then(Value::as_array)
            .filter(|i| i.len() == sorties.len())
            .ok_or_else(|| Probleme::new(Code::CopiesAnalyseInvalides))?;
        let dimensions = match demande.get("dimensions") {
            None => None,
            Some(Value::Array(liste))
                if liste.len() == sorties.len()
                    && liste
                        .iter()
                        .all(|d| d.is_null() || (cote(d.get("width")) && cote(d.get("height")))) =>
            {
                Some(liste.clone())
            }
            Some(_) => return Err(Probleme::new(Code::ResolutionsSortieInvalides).into()),
        };
        let images_video = match demande.get("frames") {
            None => None,
            Some(Value::Array(liste)) if liste.len() == sorties.len() => Some(liste.clone()),
            Some(_) => return Err(Probleme::new(Code::ImagesVideoInvalides).into()),
        };
        let nouvelles: Vec<Value> = sorties
            .into_iter()
            .enumerate()
            .map(|(rang, sortie)| {
                // Une prise de la corbeille : rien n'est écrit d'elle.
                if images[rang].is_null() || sortie.get("trashed") == Some(&Value::Bool(true)) {
                    return sortie;
                }
                let mut sortie = sortie.as_object().cloned().unwrap_or_default();
                sortie.insert("analysisDataUrl".into(), images[rang].clone());
                if let Some(taille) = dimensions.as_ref().and_then(|d| d.get(rang)).filter(|d| !d.is_null()) {
                    sortie.insert("width".into(), taille["width"].clone());
                    sortie.insert("height".into(), taille["height"].clone());
                }
                if let Some(liste) = images_video
                    .as_ref()
                    .and_then(|f| f.get(rang))
                    .filter(|f| moodix_store::js::vrai(Some(f)))
                {
                    sortie.insert("analysisFrames".into(), liste.clone());
                }
                Value::Object(sortie)
            })
            .collect();
        fiche.insert("outputs".into(), Value::Array(nouvelles));
    }
    let ecrite = historique(&etat).await;
    let session = etat.session.clone();
    let rangee = etat
        .base
        .faire(move |connexion| {
            let mut sans_corbeille = fiche.clone();
            if let Some(Value::Array(sorties)) = sans_corbeille.get_mut("outputs") {
                for sortie in sorties.iter_mut() {
                    if sortie.get("trashed") == Some(&Value::Bool(true)) {
                        *sortie = json!({"removed": true});
                    }
                }
            }
            prises::mettre(connexion, &session, &Value::Object(sans_corbeille), ecrite)
        })
        .await?;
    Ok(json(StatusCode::OK, &Value::Object(rangee)))
}

/// `/api/gallery/read` : une prise telle que le modèle la lit, et ses copies réduites.
async fn lire_une_prise(State(etat): State<Etat>, entetes: HeaderMap, corps_: Body) -> Resultat {
    let demande = corps::objet(&entetes, corps_, corps::LIMITE).await?;
    let conversation = demande
        .get("conversationId")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let mut arguments = Map::new();
    arguments.insert("run_id".into(), demande.get("runId").cloned().unwrap_or(Value::Null));
    if let Some(rang) = demande.get("outputIndex") {
        arguments.insert("output_index".into(), rang.clone());
    }
    let session = etat.session.clone();
    let lue = etat
        .base
        .faire(move |connexion| {
            moodix_boucle::lectures::lire_sortie(connexion, &session, &conversation, &Value::Object(arguments), true)
        })
        .await?;
    Ok(json(
        StatusCode::OK,
        &json!({"metadata": lue.metadonnees, "images": lue.images}),
    ))
}

/// `/api/resources/read` : des références telles que le modèle les regarde (une lecture comptée comme un usage).
async fn lire_des_references(State(etat): State<Etat>, entetes: HeaderMap, corps_: Body) -> Resultat {
    let demande = corps::objet(&entetes, corps_, corps::LIMITE).await?;
    if let Some(ids) = demande.get("ids") {
        let ids = moodix_agent::references::ids_a_lire(&json!({"resource_ids": ids}))?;
        let mut lues = Vec::new();
        for id in &ids {
            lues.push(moodix_store::references::lire_active(&etat.base, &etat.dossiers.donnees, id).await?);
        }
        let base = etat.base.clone();
        tokio::spawn(async move {
            let _ = moodix_store::references::utiliser(&base, &ids).await;
        });
        return Ok(json(StatusCode::OK, &json!({"resources": lues})));
    }
    let id = demande
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let lue = moodix_store::references::lire_active(&etat.base, &etat.dossiers.donnees, &id).await?;
    let base = etat.base.clone();
    tokio::spawn(async move {
        let _ = moodix_store::references::utiliser(&base, &[id]).await;
    });
    Ok(json(StatusCode::OK, &lue))
}

/// Les copies réduites d'une prise que la session garde (`analysisDataUrl`), une par sortie qui en a une.
pub(crate) async fn copies_gardees(etat: &Etat, conversation: &str, id: &str) -> Vec<String> {
    let session = etat.session.clone();
    let (conversation, id) = (conversation.to_string(), id.to_string());
    etat.base
        .faire(move |connexion| {
            let fiche = prises::obtenir(connexion, &session, &conversation, &id, true)?;
            let avec = session.avec_copies(&fiche, true, None);
            Ok(avec
                .get("outputs")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|s| s.get("analysisDataUrl").and_then(Value::as_str).map(str::to_string))
                .collect())
        })
        .await
        .unwrap_or_default()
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
                tokio::task::spawn_blocking(move || moodix_store::conversations::piece_jointe(&dossier, &id, &nom))
                    .await;
            let (Ok(Ok((chemin, _))), Ok(ffmpeg)) = (trouvee, etat.ffmpeg.obtenir().await) else {
                continue;
            };
            let travail = etat.dossiers.donnees.join("tmp");
            let faite =
                moodix_media::copie::copie_reduite(&ffmpeg, &chemin, images.len(), &travail, &Annulation::new()).await;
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
            moodix_media::planche::planche_de_video(&ffmpeg, &fichier.chemin, fps, &travail, &annulation)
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
            moodix_media::copie::copie_reduite(&ffmpeg, &fichier.chemin, nombre, &travail, &annulation)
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
    let _ = etat
        .base
        .faire(move |connexion| prises::mettre(connexion, &session, &Value::Object(gardee), ecrite))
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

impl moodix_agent::passages::scene::Sources for SourcesDesImages {
    async fn ressource(&self, id: &str) -> Result<Value, Probleme> {
        moodix_store::references::lire_active(&self.etat.base, &self.etat.dossiers.donnees, id).await
    }

    async fn images_de_sortie(
        &self,
        conversation: &str,
        sortie: &str,
        rang: f64,
    ) -> Option<moodix_agent::passages::scene::Lues> {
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
            return Some(moodix_agent::passages::scene::Lues {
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
            if etat_du_moteur.state == moodix_engines::python::etat::EtatMoteur::Ready && !etat_du_moteur.busy {
                moteur
                    .moteur()
                    .demander(
                        moodix_engines::python::protocole::Methode::Frames,
                        json!({"path": chemin.to_string_lossy(), "count": 3, "side": 512}),
                        moodix_engines::python::moteur::OptionsDemande {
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
        Some(moodix_agent::passages::scene::Lues {
            adresses,
            video: Some(true),
        })
    }

    async fn vignette(&self, cle: &str) -> Option<Vec<u8>> {
        moodix_store::vignettes::lire(&self.etat.base, &self.etat.dossiers.donnees, cle)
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
            moodix_media::image_fixe::base64(&octets)
        ))
    }
}

/// Le modèle de chat pour un passage dédié, tenu comme une réponse (`holdChat`) : une seule demande à la fois.
async fn modele_du_passage(
    etat: &Etat,
) -> Result<(crate::routes::tours::PourUnPassage, moodix_core::file::Place), Probleme> {
    use moodix_core::file::{Acces, Demande, Genre, Lieu, Politique};
    let place = etat
        .file
        .prendre(
            Demande::new(Genre::DemandeChat, &[(Lieu::ModeleChat, Acces::Seul)], true),
            Politique::SiLibre,
        )
        .await
        .map_err(|_| Probleme::new(Code::BoucleReponseEnCours))?;
    let (fournisseur, vue) = crate::routes::tours::modele_actuel(etat).await?;
    let pret = etat.distants.modele.connexion().is_some()
        || etat.moteurs.chat.etat_seul() == moodix_engines::etat::EtatModele::Ready;
    Ok((
        crate::routes::tours::PourUnPassage {
            fournisseur,
            etat: moodix_agent::passages::demande::EtatModele {
                pret,
                vision: vue.vision,
                local: vue.local,
            },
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
fn trop_lent(echec: moodix_agent::passages::demande::Echec) -> Probleme {
    match echec {
        moodix_agent::passages::demande::Echec::Delai => {
            Probleme::new(Code::ModeleChatDelai).avec("secondes", DELAI_DES_PASSAGES.as_secs())
        }
        autre
        @ (moodix_agent::passages::demande::Echec::Arretee | moodix_agent::passages::demande::Echec::Autre(_)) => {
            Probleme::interne(format!("{autre:?}"))
        }
    }
}

/// `/api/studio/enrich` : ce que l'utilisateur a tapé dans le Studio, réécrit par le modèle de chat en prompt entier.
async fn enrichir(State(etat): State<Etat>, entetes: HeaderMap, corps_: Body) -> Resultat {
    use moodix_agent::passages::{scene, studio};
    let demande = corps::objet(&entetes, corps_, corps::LIMITE).await?;
    let vrai = |cle: &str| moodix_store::js::vrai(demande.get(cle));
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
        let tape = json!(moodix_store::texte::debut(prompt.trim(), 4000));
        let jet = demande
            .get("draft")
            .and_then(Value::as_str)
            .map(|d| json!(moodix_store::texte::debut(d.trim(), 4000)))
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
            let adresse = moodix_agent::passages::plan::image_de(&item["source"], &lieux).await;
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
        moodix_agent::textes::taches(),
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
    use moodix_agent::passages::{plan, scene};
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
        moodix_agent::textes::taches(),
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

/// `/api/tools/animate` : « Animer » de la fenêtre d'une image. Moodix AI regarde l'image, écrit ce qui se passe dans
/// la vidéo et choisit sa durée ; la vidéo est proposée avec l'image pour début, au format de l'image.
async fn animer(State(etat): State<Etat>, entetes: HeaderMap, corps_: Body) -> Resultat {
    use moodix_agent::passages::{plan, scene};
    let demande = corps::objet(&entetes, corps_, corps::LIMITE).await?;
    if etat.file.en_cours().iter().any(|(genre, _)| {
        matches!(
            genre,
            moodix_core::file::Genre::ReponseChat | moodix_core::file::Genre::DemandeChat
        )
    }) {
        return Err(Probleme::new(Code::MoodixRepondAttendre).into());
    }
    if etat.createur.active() {
        return Err(Probleme::new(Code::AttendreFinGenerationEnCours).into());
    }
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
    if !moodix_store::js::est_uuid(&conversation) || !moodix_store::js::est_uuid(&id) {
        return Err(Probleme::new(Code::PriseInvalide).into());
    }
    if let Some(projet) = demande.get("project") {
        let projet = projet
            .as_str()
            .filter(|p| moodix_store::js::projet_valide(p))
            .unwrap_or(moodix_store::projets::INBOX);
        etat.session.nommer_projet(&conversation, projet);
    }
    let workflows = crate::routes::catalogue::liste_actuelle(&etat).await?;
    let cible = moodix_agent::catalogue::Catalogue {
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
    let (modele, place) = modele_du_passage(&etat).await?;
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
        moodix_agent::textes::taches(),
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
        arguments.insert("duration".into(), moodix_core::json::nombre(secondes));
    }
    arguments.insert(
        "intention".into(),
        json!("Image animée par Moodix AI, depuis sa fenêtre."),
    );
    let appel = json!({
        "id": format!("action{}", &uuid::Uuid::new_v4().simple().to_string()[..24]),
        "type": "function",
        "function": {"name": "create_video", "arguments": moodix_core::json::ecrire(&Value::Object(arguments))},
    });
    let proposee = etat
        .createur
        .proposer(
            &[appel],
            moodix_create::demande::Contexte {
                conversation,
                tour: uuid::Uuid::new_v4().to_string(),
                a_la_main: true,
                ..moodix_create::demande::Contexte::default()
            },
        )
        .await?;
    Ok(json(StatusCode::OK, &proposee))
}

/// Le prompt d'un personnage mis dans une vidéo, écrit par le modèle de chat d'après la vidéo et l'image du personnage
/// (`withScenePrompt`) : les arguments écrits, ou pourquoi ils restent tels quels. Demandé pendant la réponse du tour,
/// qui tient déjà le modèle.
pub(crate) async fn ecrire_la_scene(
    etat: &Etat,
    arguments: &Value,
    messages: &[Value],
    conversation: &str,
) -> Result<Value, String> {
    use moodix_agent::passages::scene;
    let (fournisseur, vue) = crate::routes::tours::modele_actuel(etat).await.map_err(|p| p.texte())?;
    let pret = etat.distants.modele.connexion().is_some()
        || etat.moteurs.chat.etat_seul() == moodix_engines::etat::EtatModele::Ready;
    let modele = crate::routes::tours::PourUnPassage {
        fournisseur,
        etat: moodix_agent::passages::demande::EtatModele {
            pret,
            vision: vue.vision,
            local: vue.local,
        },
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
