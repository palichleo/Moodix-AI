//! Les entrées d'une création, résolues une fois (lib/tool-runtime.mjs : `#resolveReferences`, `#mediaOf`,
//! `#recordOf`, `#originOf`, `#continuationOrigin`, `#videoFormat`, `#sourceSize`, `#frameSize`, `#stills`,
//! `#heldOf`, `sourceMedia` de server.mjs) : une image jointe, une référence du projet, une prise ; chacune avec sa
//! place, son rôle, son nom, et son fichier d'origine quand il existe (jamais une copie réduite).

use std::path::PathBuf;

use axolithe_agent::catalogue::{EntreeLaissee, Origine, reference_de};
use axolithe_core::{Code, Probleme};
use axolithe_media::image_fixe::Laquelle;
use axolithe_models::workflows::Workflow;
use axolithe_models::workflows::travail::{Aspect, entrees_demandees, places_decrites};
use axolithe_store::js::est_uuid;
use axolithe_store::medias::{Source, media_genere};
use axolithe_store::references::{self, Partie};
use axolithe_store::{conversations, prises};
use serde_json::{Map, Value, json};

use crate::createur::Createur;
use crate::proposition::role_de_famille;

/// Le fichier d'une source : son chemin, son type, son nom.
#[derive(Debug, Clone)]
pub struct Fichier {
    pub chemin: PathBuf,
    pub mime: String,
    pub nom: String,
}

/// Les rôles qui donnent son format à une création, dans leur ordre (`FRAME_ROLES`).
fn roles_du_format(media: &str) -> &'static [&'static str] {
    match media {
        "video" => &["start_image", "end_image"],
        "image" => &["img2img", "source_image"],
        _ => &[],
    }
}

/// Une pièce jointe d'origine (`original-<empreinte>.<ext>`).
pub(crate) fn piece_d_origine(nom: &str) -> bool {
    let Some(reste) = nom.strip_prefix("original-") else {
        return false;
    };
    let Some((empreinte, extension)) = reste.split_once('.') else {
        return false;
    };
    empreinte.len() == 64
        && empreinte
            .bytes()
            .all(|o| o.is_ascii_digit() || (b'a'..=b'f').contains(&o))
        && matches!(extension, "png" | "jpg" | "webp")
}

/// La conversation d'un résultat d'ailleurs dans le projet (`placeOf`) : la sienne si elle la nomme, sinon celle de
/// l'appel.
pub(crate) fn place_de(source: &Map<String, Value>, conversation: &str) -> String {
    match source.get("conversation").and_then(Value::as_str) {
        Some(sienne) if est_uuid(sienne) => sienne.to_string(),
        Some(_) | None => conversation.to_string(),
    }
}

/// Une référence gardée avec un résultat, comme source d'un appel (`asSource`).
pub(crate) fn comme_source(reference: &Map<String, Value>, place: &str, conversation: &str) -> Map<String, Value> {
    let sienne = reference
        .get("output_conversation")
        .and_then(Value::as_str)
        .unwrap_or(place)
        .to_string();
    let mut source = Map::new();
    source.insert(
        "output".into(),
        reference.get("output_id").cloned().unwrap_or(Value::Null),
    );
    if let Some(rang) = reference
        .get("output_index")
        .filter(|r| axolithe_store::js::vrai(Some(r)))
    {
        source.insert("index".into(), rang.clone());
    }
    if !sienne.is_empty() && sienne != conversation {
        source.insert("conversation".into(), json!(sienne));
    }
    source
}

/// Les images jointes par l'utilisateur dans la conversation visible, dans l'ordre où `{"image": n}` les nomme
/// (`chatImageParts`).
pub fn images_jointes(messages: &[Value]) -> Vec<&Value> {
    messages
        .iter()
        .filter(|m| axolithe_store::messages::ecrit_par_l_utilisateur(m))
        .flat_map(|m| m.get("content").and_then(Value::as_array).into_iter().flatten())
        .filter(|part| part.get("type").and_then(Value::as_str) == Some("image_url"))
        .collect()
}

/// Un modèle qui rend sa source dans un autre format (agrandie, plus fluide) plutôt qu'une nouvelle vidéo
/// (`transforms`).
pub(crate) fn transforme(familles: &axolithe_models::familles::Familles, pipeline: Option<&str>) -> bool {
    pipeline
        .and_then(|p| familles.manifestes.get(p))
        .and_then(|m| m.get("tasks"))
        .and_then(Value::as_array)
        .is_some_and(|taches| {
            taches
                .iter()
                .all(|t| matches!(t.as_str(), Some("upscale" | "interpolate")))
        })
}

fn entier(valeur: Option<&Value>) -> Option<i64> {
    axolithe_agent::valeur::entier(valeur)
}

impl Createur {
    /// Une création d'une conversation (`gallery.get`).
    pub(crate) async fn fiche(
        &self,
        conversation: &str,
        id: &str,
        corbeille: bool,
    ) -> Result<Map<String, Value>, Probleme> {
        let session = self.options().session.clone();
        let (conversation, id) = (conversation.to_string(), id.to_string());
        self.options()
            .base
            .faire(move |connexion| prises::obtenir(connexion, &session, &conversation, &id, corbeille))
            .await
    }

    /// Les créations d'une conversation (`gallery.list`).
    pub(crate) async fn fiches(&self, conversation: &str) -> Result<Vec<Map<String, Value>>, Probleme> {
        let session = self.options().session.clone();
        let conversation = conversation.to_string();
        self.options()
            .base
            .faire(move |connexion| prises::liste(connexion, &session, &conversation, false, false))
            .await
    }

    /// La création native d'où vient une source (`#recordOf`), rien sinon.
    pub(crate) async fn fiche_native(
        &self,
        source: &Map<String, Value>,
        conversation: &str,
    ) -> Option<Map<String, Value>> {
        let sortie = source.get("output").and_then(Value::as_str).filter(|s| est_uuid(s))?;
        let fiche = self.fiche(&place_de(source, conversation), sortie, false).await.ok()?;
        (fiche.get("provider").and_then(Value::as_str) == Some("native")).then_some(fiche)
    }

    /// Une prise de cette conversation a été faite pour cet appel (`#takenBy`).
    pub(crate) async fn prise_de_l_appel(&self, conversation: &str, appel: &str) -> bool {
        self.fiches(conversation)
            .await
            .map(|fiches| {
                fiches
                    .iter()
                    .any(|f| f.get("callId").and_then(Value::as_str) == Some(appel))
            })
            .unwrap_or(false)
    }

    /// Le média d'une source (`#mediaOf`) : une image jointe, une référence (ou une de ses images), une prise. Une
    /// image nommée sur une référence qui n'est pas une vidéo est retirée de la source.
    pub(crate) async fn media_de(
        &self,
        source: &mut Map<String, Value>,
        conversation: &str,
    ) -> Result<String, Probleme> {
        if source.contains_key("image") {
            return Ok("image".into());
        }
        if let Some(ressource) = source.get("resource") {
            let id = axolithe_agent::valeur::dit(Some(ressource));
            let fiche = references::active(&self.options().base, &id).await?;
            let video = fiche
                .get("mime")
                .and_then(Value::as_str)
                .is_some_and(|m| m.starts_with("video/"));
            if !video {
                source.shift_remove("frame");
            }
            return Ok(if video && !source.contains_key("frame") {
                "video"
            } else {
                "image"
            }
            .into());
        }
        let sortie = source.get("output").and_then(Value::as_str).filter(|s| est_uuid(s));
        let Some(sortie) = sortie else {
            return Err(Probleme::new(Code::IdentifiantSortieInvalide));
        };
        let fiche = self.fiche(&place_de(source, conversation), sortie, true).await?;
        let rang = entier(source.get("index")).unwrap_or(0).max(0) as usize;
        let sortie = fiche.get("outputs").and_then(Value::as_array).and_then(|s| s.get(rang));
        if sortie.is_none_or(|s| axolithe_store::js::vrai(s.get("removed"))) {
            return Err(Probleme::new(Code::PriseEffacee).statut(400));
        }
        Ok(fiche
            .get("mediaType")
            .and_then(Value::as_str)
            .filter(|m| !m.is_empty())
            .unwrap_or("image")
            .to_string())
    }

    /// Le workflow et la famille qui ont fait un résultat (`#originOf`) ; `generateur` : à travers un agrandissement,
    /// celui qui a fait ses images.
    pub(crate) async fn origine_de(
        &self,
        source: &Map<String, Value>,
        conversation: &str,
        generateur: bool,
    ) -> Option<Origine> {
        let familles = self.monde().familles();
        let mut fiche = self.fiche_native(source, conversation).await;
        let mut place = place_de(source, conversation);
        let mut profondeur = 0;
        while generateur && profondeur < 8 {
            let Some(actuelle) = &fiche else { break };
            let pipeline = actuelle
                .get("parameters")
                .and_then(|p| p.get("pipeline"))
                .and_then(Value::as_str);
            if !transforme(&familles, pipeline) {
                break;
            }
            let depuis = actuelle
                .get("parameters")
                .and_then(|p| p.get("references"))
                .and_then(Value::as_array)
                .and_then(|refs| {
                    refs.iter().find(|r| {
                        r.get("role")
                            .and_then(Value::as_str)
                            .is_some_and(|role| role.starts_with("source"))
                    })
                })
                .and_then(Value::as_object)
                .cloned();
            let Some(depuis) = depuis.filter(|d| d.contains_key("output_id")) else {
                break;
            };
            let avant = comme_source(&depuis, &place, conversation);
            let Some(precedente) = self.fiche_native(&avant, conversation).await else {
                break;
            };
            fiche = Some(precedente);
            place = place_de(&avant, conversation);
            profondeur += 1;
        }
        let fiche = fiche?;
        Some(Origine {
            workflow: axolithe_agent::valeur::dit(fiche.get("workflowId")),
            famille: fiche
                .get("parameters")
                .and_then(|p| p.get("pipeline"))
                .and_then(Value::as_str)
                .map(str::to_string),
        })
    }

    /// Le fichier d'une source (`sourceMedia` de server.mjs) : une pièce jointe, une référence, une prise (de la
    /// corbeille aussi).
    pub(crate) async fn fichier(
        &self,
        reference: &Map<String, Value>,
        conversation: &str,
    ) -> Result<Fichier, Probleme> {
        let options = self.options();
        if let Some(piece) = reference.get("attachment").and_then(Value::as_str) {
            let (chemin, mime) = conversations::piece_jointe(&options.historique, conversation, piece)?;
            return Ok(Fichier {
                chemin,
                mime: mime.to_string(),
                nom: "Image jointe".into(),
            });
        }
        if let Some(ressource) = reference.get("resource_id").and_then(Value::as_str) {
            references::active(&options.base, ressource).await?;
            let media = references::media(&options.base, &options.donnees, ressource, Partie::Original).await?;
            return Ok(Fichier {
                chemin: media.chemin,
                mime: media.mime,
                nom: media.nom,
            });
        }
        let sienne = reference
            .get("output_conversation")
            .and_then(Value::as_str)
            .unwrap_or(conversation)
            .to_string();
        let id = reference.get("output_id").and_then(Value::as_str).unwrap_or_default();
        let fiche = self.fiche(&sienne, id, true).await?;
        let rang = entier(reference.get("output_index")).unwrap_or(0).max(0) as usize;
        let sortie = fiche
            .get("outputs")
            .and_then(Value::as_array)
            .and_then(|s| s.get(rang))
            .cloned();
        if sortie
            .as_ref()
            .is_some_and(|s| axolithe_store::js::vrai(s.get("removed")))
        {
            return Err(Probleme::new(Code::PriseEffacee));
        }
        let source = sortie
            .as_ref()
            .and_then(|s| s.get("source"))
            .and_then(Source::depuis)
            .filter(|_| fiche.get("provider").and_then(Value::as_str) == Some("native"));
        let Some(source) = source else {
            return Err(Probleme::new(Code::OriginalIndisponible));
        };
        let sorties = options.sorties.clone();
        let (chemin, mime, _) = tokio::task::spawn_blocking(move || media_genere(&sorties, &source))
            .await
            .map_err(Probleme::interne)??;
        let nom = match sortie.as_ref().and_then(|s| entier(s.get("take"))) {
            Some(prise) => format!("Prise {prise}"),
            None => axolithe_agent::valeur::dit(fiche.get("workflowName")),
        };
        Ok(Fichier {
            chemin,
            mime: mime.to_string(),
            nom,
        })
    }

    /// Chaque place demandée et ses pixels (`#resolveReferences`) : une image jointe et une référence par leur fichier
    /// d'origine, une image d'une vidéo par sa copie.
    pub(crate) async fn resoudre(
        &self,
        workflow: &Workflow,
        arguments: &Value,
        conversation: &str,
        messages: &[Value],
    ) -> Result<Vec<Map<String, Value>>, Probleme> {
        let familles = self.monde().familles();
        let places = places_decrites(workflow);
        let jointes = images_jointes(messages);
        let mut resolues = Vec::new();
        for source in entrees_demandees(workflow, arguments, &familles)? {
            let Some(source) = source.as_object().cloned() else {
                continue;
            };
            let place = places.iter().find(|p| p.get("id") == source.get("input"));
            let role = place
                .and_then(|p| p.get("role"))
                .and_then(Value::as_str)
                .unwrap_or_default();
            let nom_de_place = axolithe_agent::valeur::dit(place.and_then(|p| p.get("name")));
            let media = role_de_famille(&familles, workflow.pipeline(), role)
                .and_then(|r| r.get("media"))
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let attend = || {
                Probleme::new(Code::EntreeAttendUnMedia)
                    .avec("nom", nom_de_place.clone())
                    .avec("media", if media == "video" { "une vidéo" } else { "une image" })
            };
            let image = entier(source.get("image"));
            let piece = image
                .and_then(|i| jointes.get(i.max(0) as usize))
                .and_then(|p| p.get("file"))
                .and_then(Value::as_str)
                .filter(|f| piece_d_origine(f));
            if let (Some(piece), Some(image)) = (piece, image) {
                let mut avec = Map::new();
                avec.insert("attachment".into(), json!(piece));
                let fichier = self.fichier(&avec, conversation).await?;
                if !fichier.mime.starts_with(&format!("{media}/")) {
                    return Err(attend());
                }
                let mut resolue = source.clone();
                resolue.insert("attachment".into(), json!(piece));
                resolue.insert("original".into(), json!(true));
                resolue.insert("label".into(), json!(format!("Image {}", image + 1)));
                resolue.insert("role".into(), json!(role));
                resolues.push(resolue);
                continue;
            }
            let ressource = source.get("resource_id").and_then(Value::as_str);
            let image_d_une_image = match ressource {
                Some(id) if source.contains_key("frame") => references::active(&self.options().base, id)
                    .await
                    .ok()
                    .and_then(|f| f.get("mime").and_then(Value::as_str).map(|m| m.starts_with("image/")))
                    .unwrap_or(false),
                Some(_) | None => false,
            };
            let d_origine = source.contains_key("output_id")
                || (ressource.is_some() && (!source.contains_key("frame") || image_d_une_image));
            if d_origine {
                let fichier = self.fichier(&source, conversation).await?;
                if !fichier.mime.starts_with(&format!("{media}/")) {
                    return Err(attend());
                }
                let mut resolue = source.clone();
                resolue.shift_remove("frame");
                let nomme = match ressource {
                    Some(id) if extension_de_fichier(&fichier.nom) => references::active(&self.options().base, id)
                        .await
                        .ok()
                        .and_then(|f| f.get("label").and_then(Value::as_str).map(str::to_string))
                        .filter(|l| !l.is_empty()),
                    Some(_) | None => None,
                };
                let etiquette = nomme
                    .or_else(|| (!fichier.nom.is_empty()).then(|| fichier.nom.clone()))
                    .unwrap_or_else(|| "Résultat précédent".into());
                resolue.insert("original".into(), json!(true));
                resolue.insert("label".into(), json!(etiquette));
                resolue.insert("role".into(), json!(role));
                resolues.push(resolue);
                continue;
            }
            let (url, etiquette, temps) = match ressource {
                Some(id) => {
                    let lue = references::lire_active(&self.options().base, &self.options().donnees, id).await?;
                    let rang = entier(source.get("frame")).unwrap_or(0).max(0) as usize;
                    let image = lue.get("frames").and_then(Value::as_array).and_then(|f| f.get(rang));
                    let etiquette = lue
                        .get("label")
                        .and_then(Value::as_str)
                        .filter(|l| !l.is_empty())
                        .or_else(|| lue.get("name").and_then(Value::as_str))
                        .unwrap_or_default()
                        .to_string();
                    (
                        image
                            .and_then(|i| i.get("url"))
                            .and_then(Value::as_str)
                            .map(str::to_string),
                        etiquette,
                        Some(image.and_then(|i| i.get("time")).cloned().unwrap_or(Value::Null)),
                    )
                }
                None => (
                    image
                        .and_then(|i| jointes.get(i.max(0) as usize))
                        .and_then(|p| p.get("image_url"))
                        .and_then(|u| u.get("url"))
                        .and_then(Value::as_str)
                        .map(str::to_string),
                    format!("Image {}", image.unwrap_or(0) + 1),
                    None,
                ),
            };
            let Some(url) = url else {
                return Err(Probleme::new(Code::ReferenceDuModeleIntrouvable));
            };
            if media != "image" {
                return Err(Probleme::new(Code::EntreeAttendUneVideoOriginale).avec("nom", nom_de_place.clone()));
            }
            let mut resolue = source.clone();
            resolue.insert("url".into(), json!(url));
            resolue.insert("label".into(), json!(etiquette));
            resolue.insert("role".into(), json!(role));
            if let Some(temps) = temps {
                resolue.insert("time".into(), temps);
            }
            resolues.push(resolue);
        }
        Ok(resolues)
    }

    /// La taille de la vidéo qu'une suite prolonge (`#sourceSize`).
    pub(crate) async fn taille_source(
        &self,
        workflow: &Workflow,
        arguments: &Value,
        conversation: &str,
    ) -> Option<(f64, f64)> {
        let familles = self.monde().familles();
        let places = workflow.places().to_vec();
        let source = entrees_demandees(workflow, arguments, &familles)
            .ok()?
            .into_iter()
            .filter_map(|e| e.as_object().cloned())
            .find(|e| {
                places
                    .iter()
                    .find(|p| p.get("id") == e.get("input"))
                    .and_then(|p| p.get("role"))
                    .and_then(Value::as_str)
                    == Some("source_video")
            })?;
        self.taille_d_une_entree(&source, conversation, true)
            .await
            .ok()
            .flatten()
    }

    /// La taille d'une entrée qui est une prise ou une référence.
    pub(crate) async fn taille_d_une_entree(
        &self,
        source: &Map<String, Value>,
        conversation: &str,
        refuser: bool,
    ) -> Result<Option<(f64, f64)>, Probleme> {
        let (largeur, hauteur) = if let Some(sortie) = source.get("output_id").and_then(Value::as_str) {
            let place = place_de(&comme_source(source, conversation, conversation), conversation);
            let fiche = match self.fiche(&place, sortie, true).await {
                Ok(fiche) => fiche,
                Err(probleme) if refuser => return Err(probleme),
                Err(_) => return Ok(None),
            };
            let rang = entier(source.get("output_index")).unwrap_or(0).max(0) as usize;
            let sortie = fiche
                .get("outputs")
                .and_then(Value::as_array)
                .and_then(|s| s.get(rang))
                .cloned();
            let parametres = fiche.get("parameters");
            (
                sortie
                    .as_ref()
                    .and_then(|s| s.get("width"))
                    .filter(|v| !v.is_null())
                    .or_else(|| parametres.and_then(|p| p.get("width")))
                    .cloned(),
                sortie
                    .as_ref()
                    .and_then(|s| s.get("height"))
                    .filter(|v| !v.is_null())
                    .or_else(|| parametres.and_then(|p| p.get("height")))
                    .cloned(),
            )
        } else if let Some(ressource) = source.get("resource_id").and_then(Value::as_str) {
            let fiche = references::active(&self.options().base, ressource).await?;
            (fiche.get("width").cloned(), fiche.get("height").cloned())
        } else {
            return Ok(None);
        };
        Ok(match (entier(largeur.as_ref()), entier(hauteur.as_ref())) {
            (Some(l), Some(h)) => Some((l as f64, h as f64)),
            _ => None,
        })
    }

    /// La taille de l'image d'où part une vidéo (sinon celle où elle finit), ou de l'image qu'une image modifie :
    /// le format de la création (`#frameSize`). `resolues` : les entrées résolues, quand il y en a.
    pub(crate) async fn taille_de_l_image(
        &self,
        workflow: &Workflow,
        arguments: &Value,
        conversation: &str,
        messages: &[Value],
        resolues: &[Map<String, Value>],
    ) -> Option<Aspect> {
        let roles = roles_du_format(workflow.media());
        if roles.is_empty() {
            return None;
        }
        let familles = self.monde().familles();
        let places = workflow.places().to_vec();
        let donnees: Vec<Map<String, Value>> = entrees_demandees(workflow, arguments, &familles)
            .ok()?
            .into_iter()
            .filter_map(|e| e.as_object().cloned())
            .collect();
        let role_de = |e: &Map<String, Value>| {
            places
                .iter()
                .find(|p| p.get("id") == e.get("input"))
                .and_then(|p| p.get("role"))
                .and_then(Value::as_str)
                .map(str::to_string)
        };
        let source = roles
            .iter()
            .find_map(|role| donnees.iter().find(|e| role_de(e).as_deref() == Some(*role)))?
            .clone();
        let taille = if source.contains_key("output_id") || source.contains_key("resource_id") {
            self.taille_d_une_entree(&source, conversation, false)
                .await
                .ok()
                .flatten()
        } else if let Some(image) = entier(source.get("image")) {
            let jointes = images_jointes(messages);
            let partie = jointes.get(image.max(0) as usize);
            let gardee = resolues.iter().find(|r| entier(r.get("image")) == Some(image));
            let piece = partie
                .and_then(|p| p.get("file"))
                .or_else(|| gardee.and_then(|g| g.get("attachment")))
                .and_then(Value::as_str);
            let url = partie
                .and_then(|p| p.get("image_url"))
                .and_then(|u| u.get("url"))
                .or_else(|| gardee.and_then(|g| g.get("url")))
                .and_then(Value::as_str);
            self.taille_d_une_image_jointe(piece, url, conversation).await
        } else {
            None
        };
        taille.map(|(largeur, hauteur)| Aspect {
            format: None,
            largeur: Some(largeur),
            hauteur: Some(hauteur),
        })
    }

    /// La taille d'une image jointe au message : son fichier d'origine, sinon la copie que le message porte.
    pub(crate) async fn taille_d_une_image_jointe(
        &self,
        piece: Option<&str>,
        url: Option<&str>,
        conversation: &str,
    ) -> Option<(f64, f64)> {
        let taille = if let Some(piece) = piece.filter(|p| piece_d_origine(p)) {
            let mut avec = Map::new();
            avec.insert("attachment".into(), json!(piece));
            let fichier = self.fichier(&avec, conversation).await.ok()?;
            tokio::task::spawn_blocking(move || {
                let mut octets = vec![0u8; 262_144];
                use std::io::Read;
                let lus = std::fs::File::open(&fichier.chemin)
                    .and_then(|mut f| f.read(&mut octets))
                    .ok()?;
                octets.truncate(lus);
                axolithe_store::image_taille::taille_image(&octets)
            })
            .await
            .ok()
            .flatten()
        } else {
            use base64::Engine as _;
            let url = url.filter(|u| u.starts_with("data:image/"))?;
            let debut = url.find(',').map_or(0, |v| v + 1);
            let fin = (debut + 350_000).min(url.len());
            let morceau = &url[debut..fin];
            let morceau = &morceau[..morceau.len() - morceau.len() % 4];
            base64::engine::general_purpose::STANDARD
                .decode(morceau)
                .ok()
                .and_then(|octets| axolithe_store::image_taille::taille_image(&octets))
        }?;
        Some((f64::from(taille.largeur), f64::from(taille.hauteur)))
    }

    /// La taille et la cadence d'une vidéo source, autant que ses fiches le disent (`#videoFormat`).
    pub(crate) async fn format_video(
        &self,
        source: &Map<String, Value>,
        conversation: &str,
    ) -> Option<(Option<Value>, Option<Value>, Option<f64>)> {
        let familles = self.monde().familles();
        let mut source = source.clone();
        let mut multiplicateur = 1.0;
        let mut dimensions: Option<(Option<Value>, Option<Value>)> = None;
        for _ in 0..9 {
            if let Some(ressource) = source.get("resource") {
                let id = axolithe_agent::valeur::dit(Some(ressource));
                let fiche = references::active(&self.options().base, &id).await.ok()?;
                let lue = (fiche.get("width").cloned(), fiche.get("height").cloned());
                let (l, h) = dimensions.unwrap_or(lue);
                return Some((l, h, None));
            }
            let fiche = self.fiche_native(&source, conversation).await?;
            if fiche.get("mediaType").and_then(Value::as_str) != Some("video") {
                return dimensions.map(|(l, h)| (l, h, None));
            }
            let rang = entier(source.get("index")).unwrap_or(0).max(0) as usize;
            let sortie = fiche
                .get("outputs")
                .and_then(Value::as_array)
                .and_then(|s| s.get(rang))
                .cloned();
            let parametres = fiche
                .get("parameters")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            if dimensions.is_none() {
                let lu = |cle: &str| {
                    sortie
                        .as_ref()
                        .and_then(|s| s.get(cle))
                        .filter(|v| !v.is_null())
                        .or_else(|| parametres.get(cle))
                        .cloned()
                };
                dimensions = Some((lu("width"), lu("height")));
            }
            if let Some(fps) = axolithe_agent::valeur::fini(parametres.get("fps")) {
                let (l, h) = dimensions.clone().unwrap_or((None, None));
                return Some((l, h, Some(fps * multiplicateur)));
            }
            let pipeline = parametres.get("pipeline").and_then(Value::as_str);
            let depuis = parametres
                .get("references")
                .and_then(Value::as_array)
                .and_then(|r| {
                    r.iter()
                        .find(|x| x.get("role").and_then(Value::as_str) == Some("source_video"))
                })
                .and_then(Value::as_object)
                .filter(|d| d.contains_key("output_id"))
                .cloned();
            let (Some(depuis), true) = (depuis, transforme(&familles, pipeline)) else {
                let (l, h) = dimensions.clone().unwrap_or((None, None));
                return Some((l, h, None));
            };
            if parametres.get("mode").and_then(Value::as_str) != Some("slow_motion")
                && let Some(m) = axolithe_agent::valeur::fini(parametres.get("multiplier")).filter(|m| *m != 0.0)
            {
                multiplicateur *= m;
            }
            let mut avant = comme_source(&depuis, &place_de(&source, conversation), conversation);
            avant.insert("index".into(), depuis.get("output_index").cloned().unwrap_or(json!(0)));
            source = avant;
        }
        dimensions.map(|(l, h)| (l, h, None))
    }

    /// Une vidéo agrandie ou adoucie montre les images d'une autre dans un format qu'un modèle vidéo ne fait pas : sa
    /// suite repart de la vidéo d'origine (`#continuationOrigin`), et la note le dit.
    pub(crate) async fn origine_de_la_suite(
        &self,
        source: &Map<String, Value>,
        conversation: &str,
    ) -> Option<(Map<String, Value>, String)> {
        let familles = self.monde().familles();
        let mut courante = source.clone();
        let mut defaits: Vec<String> = Vec::new();
        for _ in 0..8 {
            let Some(fiche) = self.fiche_native(&courante, conversation).await else {
                break;
            };
            let parametres = fiche
                .get("parameters")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            if fiche.get("mediaType").and_then(Value::as_str) != Some("video")
                || !transforme(&familles, parametres.get("pipeline").and_then(Value::as_str))
                || parametres.get("mode").and_then(Value::as_str) == Some("slow_motion")
            {
                break;
            }
            let depuis = parametres
                .get("references")
                .and_then(Value::as_array)
                .and_then(|r| {
                    r.iter()
                        .find(|x| x.get("role").and_then(Value::as_str) == Some("source_video"))
                })
                .and_then(Value::as_object)
                .cloned();
            let precedente = match &depuis {
                Some(d) if d.contains_key("output_id") => {
                    Some(comme_source(d, &place_de(&courante, conversation), conversation))
                }
                Some(d) if d.contains_key("resource_id") => {
                    let mut s = Map::new();
                    s.insert("resource".into(), d.get("resource_id").cloned().unwrap_or(Value::Null));
                    Some(s)
                }
                Some(_) | None => None,
            };
            let Some(mut precedente) = precedente else { break };
            if self
                .media_de(&mut precedente.clone(), conversation)
                .await
                .ok()
                .as_deref()
                != Some("video")
            {
                break;
            }
            defaits.insert(0, axolithe_agent::valeur::dit(fiche.get("workflowName")));
            precedente.retain(|_, v| !v.is_null());
            courante = precedente;
        }
        if defaits.is_empty() {
            return None;
        }
        Some((
            courante,
            format!(
                "La suite repart de la vidéo d’origine, avant « {} » : un modèle vidéo prolonge au format de ses propres générations. Relancez Upscale ou Interpoler sur le résultat.",
                defaits.join(" » puis « ")
            ),
        ))
    }

    /// Les entrées qu'une proposition tient sans les envoyer (`#heldOf`), résolues comme celles qu'elle envoie dans une
    /// place de leur média prêtée pour elles : leur nom et leur image pour la carte, et pourquoi.
    pub(crate) async fn tenues(
        &self,
        workflow: &Workflow,
        laissees: &[EntreeLaissee],
        conversation: &str,
        messages: &[Value],
    ) -> Vec<Map<String, Value>> {
        let familles = self.monde().familles();
        let roles = familles
            .manifestes
            .get(workflow.pipeline())
            .and_then(|m| m.get("roles"))
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        let mut tenues = Vec::new();
        for laissee in laissees {
            let media = laissee
                .source
                .get("media")
                .and_then(Value::as_str)
                .unwrap_or("image")
                .to_string();
            let pretee = roles
                .iter()
                .find(|(_, r)| {
                    r.get("media").and_then(Value::as_str) == Some(&media)
                        && r.get("as").and_then(Value::as_str) == Some(&laissee.role)
                })
                .or_else(|| {
                    roles
                        .iter()
                        .find(|(_, r)| r.get("media").and_then(Value::as_str) == Some(&media))
                })
                .map(|(cle, _)| cle.clone());
            let mut place = Map::new();
            place.insert("input".into(), json!("held"));
            place.extend(champs_de_source(&reference_de(
                &json!({ "id": "held" }),
                &laissee.source,
            )));
            let mut resolue = place.clone();
            resolue.insert(
                "label".into(),
                json!(match entier(laissee.source.get("image")) {
                    Some(i) => format!("Image {}", i + 1),
                    None => "Image".to_string(),
                }),
            );
            if let Some(pretee) = pretee {
                let mut prete = workflow.clone().en_valeur();
                if let Some(objet) = prete.as_object_mut() {
                    objet.insert(
                        "references".into(),
                        json!([{ "id": "held", "role": pretee, "required": false }]),
                    );
                }
                if let Ok(lu) = serde_json::from_value::<Workflow>(prete) {
                    let arguments = json!({ "references": [Value::Object(place.clone())] });
                    if let Ok(mut lues) = self.resoudre(&lu, &arguments, conversation, messages).await
                        && let Some(lue) = lues.pop()
                    {
                        resolue = lue;
                    }
                }
            }
            let mut tenue = lache(&resolue);
            tenue.insert("as".into(), json!(laissee.role));
            tenue.insert("media".into(), json!(media));
            tenue.insert("kind".into(), json!(laissee.pourquoi.genre()));
            tenue.insert("why".into(), json!(laissee.dit));
            tenues.push(tenue);
        }
        tenues
    }

    /// L'image exacte, première ou dernière, d'une vidéo nommée là où un verbe prend une image (`#stills`) : lue une
    /// fois de son fichier et gardée comme référence du projet. Rend les arguments, ce que la proposition en dit et
    /// les références prises.
    pub(crate) async fn images_fixes(
        &self,
        nom: &str,
        arguments: &Map<String, Value>,
        conversation: &str,
    ) -> Result<(Map<String, Value>, Vec<String>, Vec<Value>), Probleme> {
        let mut notes = Vec::new();
        let mut gardees = Vec::new();
        let mut faites: Vec<(String, String)> = Vec::new();
        let mut sortie = arguments.clone();
        let nommee = |source: &Value| {
            source
                .as_object()
                .is_some_and(|s| s.get("frame").is_some_and(Value::is_string))
        };
        for role in axolithe_agent::catalogue::roles_d_image(nom) {
            let Some(valeur) = arguments.get(&role) else { continue };
            if let Some(liste) = valeur.as_array() {
                if !liste.iter().any(nommee) {
                    continue;
                }
                let mut nouvelle = Vec::new();
                for source in liste {
                    nouvelle.push(if nommee(source) {
                        Value::Object(
                            self.image_fixe(
                                source.as_object().cloned().unwrap_or_default(),
                                conversation,
                                &mut notes,
                                &mut gardees,
                                &mut faites,
                            )
                            .await?,
                        )
                    } else {
                        source.clone()
                    });
                }
                sortie.insert(role.clone(), Value::Array(nouvelle));
            } else if nommee(valeur) {
                let faite = self
                    .image_fixe(
                        valeur.as_object().cloned().unwrap_or_default(),
                        conversation,
                        &mut notes,
                        &mut gardees,
                        &mut faites,
                    )
                    .await?;
                sortie.insert(role.clone(), Value::Object(faite));
            }
        }
        Ok((sortie, notes, gardees))
    }

    /// Une source de `images_fixes` : la référence qu'est son image, ou la source elle-même pour une image (`#still`).
    async fn image_fixe(
        &self,
        source: Map<String, Value>,
        conversation: &str,
        notes: &mut Vec<String>,
        gardees: &mut Vec<Value>,
        faites: &mut Vec<(String, String)>,
    ) -> Result<Map<String, Value>, Probleme> {
        let a = source
            .get("frame")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let Some(laquelle) = Laquelle::depuis_nom(&a) else {
            return Err(Probleme::new(Code::ImageDeVideoInvalide));
        };
        let mut entiere = source.clone();
        entiere.shift_remove("frame");
        if !source.contains_key("resource") && !source.contains_key("output") {
            return Ok(entiere);
        }
        let (origine, titre, de_qui, reference) = if let Some(ressource) = source.get("resource") {
            let id = axolithe_agent::valeur::dit(Some(ressource));
            let fiche = references::active(&self.options().base, &id).await?;
            if !fiche
                .get("mime")
                .and_then(Value::as_str)
                .is_some_and(|m| m.starts_with("video/"))
            {
                return Ok(entiere);
            }
            let etiquette = fiche.get("label").and_then(Value::as_str).filter(|l| !l.is_empty());
            let titre = etiquette
                .or_else(|| fiche.get("name").and_then(Value::as_str))
                .unwrap_or_default()
                .to_string();
            let de_qui = etiquette.map_or_else(|| "de cette vidéo".to_string(), |l| format!("de {l}"));
            let mut reference = Map::new();
            reference.insert("resource_id".into(), json!(id));
            (format!("resource/{id}/{a}"), titre, de_qui, reference)
        } else {
            let sortie = source.get("output").and_then(Value::as_str).filter(|s| est_uuid(s));
            let Some(sortie) = sortie else {
                return Err(Probleme::new(Code::IdentifiantSortieInvalide));
            };
            let place = place_de(&source, conversation);
            let rang = entier(source.get("index")).unwrap_or(0).max(0);
            let fiche = self.fiche(&place, sortie, true).await?;
            let sortie_fiche = fiche
                .get("outputs")
                .and_then(Value::as_array)
                .and_then(|s| s.get(rang as usize))
                .cloned();
            if sortie_fiche
                .as_ref()
                .is_none_or(|s| axolithe_store::js::vrai(s.get("removed")))
            {
                return Err(Probleme::new(Code::PriseEffacee).statut(400));
            }
            if fiche.get("mediaType").and_then(Value::as_str) != Some("video") {
                return Ok(entiere);
            }
            let prise = sortie_fiche.as_ref().and_then(|s| entier(s.get("take")));
            let titre = prise.map_or_else(
                || {
                    fiche
                        .get("workflowName")
                        .and_then(Value::as_str)
                        .filter(|n| !n.is_empty())
                        .unwrap_or("Vidéo")
                        .to_string()
                },
                |p| format!("PRISE {p}"),
            );
            let de_qui = prise.map_or_else(|| "de cette vidéo".to_string(), |p| format!("de la prise {p}"));
            let mut reference = Map::new();
            reference.insert("output_id".into(), json!(sortie));
            if rang != 0 {
                reference.insert("output_index".into(), json!(rang));
            }
            if place != conversation {
                reference.insert("output_conversation".into(), json!(place));
            }
            (format!("take/{place}/{sortie}/{rang}/{a}"), titre, de_qui, reference)
        };
        let quoi = format!("{} {de_qui}", laquelle.mots().to_lowercase());
        let refus = |pourquoi: &str| {
            Probleme::new(Code::ImageDeVideoIllisible)
                .avec("quoi", quoi.clone())
                .avec("raison", texte_de_raison(pourquoi))
        };
        if let Some((_, id)) = faites.iter().find(|(o, _)| *o == origine) {
            let mut faite = Map::new();
            faite.insert("resource".into(), json!(id));
            return Ok(faite);
        }
        let projet = self.projet_de(conversation).await;
        let mut image = references::image_de(&self.options().base, &projet, &origine).await?;
        let trouvee = image.is_some();
        if image.is_none() {
            let fichier = match self.fichier(&reference, conversation).await {
                Ok(f) => f,
                Err(p) if p.code == Code::PriseEffacee || p.statut == 404 => {
                    return Err(refus("le fichier de cette vidéo est introuvable"));
                }
                Err(p) => return Err(refus(&p.texte())),
            };
            if !fichier.mime.starts_with("video/") {
                return Err(refus("le fichier de cette vidéo est illisible"));
            }
            let lue = self
                .monde()
                .image_de_video(fichier.chemin.clone(), laquelle)
                .await
                .map_err(|p| refus(&p.texte()))?;
            let nom = format!("{} · {titre}", laquelle.mots())
                .chars()
                .map(|c| {
                    if c == '\\' || c == '/' || c < ' ' || c == '\u{7f}' {
                        ' '
                    } else {
                        c
                    }
                })
                .take(255)
                .collect::<String>();
            let gardee = references::garder_image(
                &self.options().base,
                &self.options().donnees,
                references::ImageFaite {
                    projet: &projet,
                    nom: &nom,
                    origine: &origine,
                    octets: &lue.octets,
                    apercu: &lue.apercu,
                    largeur: lue.largeur,
                    hauteur: lue.hauteur,
                },
            )
            .await
            .map_err(|p| refus(&p.texte()))?;
            if gardee.get("enabled") == Some(&Value::Bool(false)) {
                return Err(refus(&format!(
                    "cette image est déjà la référence {}, désactivée",
                    axolithe_agent::valeur::dit(gardee.get("label"))
                )));
            }
            image = Some(gardee);
        }
        let image = image.unwrap_or_default();
        let id = axolithe_agent::valeur::dit(image.get("id"));
        let etiquette = axolithe_agent::valeur::dit(image.get("label"));
        faites.push((origine, id.clone()));
        let existante = trouvee || image.get("existing") == Some(&Value::Bool(true));
        gardees.push(json!({
            "id": id,
            "label": etiquette,
            "name": image.get("name"),
            "existing": existante,
        }));
        let phrase = {
            let mut lettres = quoi.chars();
            lettres
                .next()
                .map(|c| c.to_uppercase().chain(lettres).collect::<String>())
                .unwrap_or_default()
        };
        notes.push(if existante {
            format!("{phrase} : {etiquette}, déjà dans les références du projet.")
        } else {
            format!("{phrase} gardée comme {etiquette}.")
        });
        let mut faite = Map::new();
        faite.insert("resource".into(), json!(id));
        Ok(faite)
    }

    /// Le projet d'une conversation, où ses références sont gardées.
    pub(crate) async fn projet_de(&self, conversation: &str) -> String {
        let session = self.options().session.clone();
        let conversation = conversation.to_string();
        self.options()
            .base
            .faire(move |connexion| prises::projet_pour(connexion, &session, &conversation))
            .await
            .unwrap_or_else(|_| axolithe_store::projets::INBOX.to_string())
    }
}

/// Un nom de fichier qui porte une extension (`/\.[a-z0-9]{2,5}$/i`).
fn extension_de_fichier(nom: &str) -> bool {
    nom.rsplit_once('.')
        .is_some_and(|(_, ext)| (2..=5).contains(&ext.len()) && ext.bytes().all(|o| o.is_ascii_alphanumeric()))
}

/// Une raison mise après « … : » (`reasonText`) : sans majuscule à un mot simple, sans point final.
pub(crate) fn texte_de_raison(valeur: &str) -> String {
    let texte = valeur
        .trim_matches(axolithe_core::json::espace)
        .trim_end_matches(|c: char| c == '.' || axolithe_core::json::espace(c))
        .to_string();
    if texte.is_empty() {
        return "raison inconnue".into();
    }
    let mut lettres = texte.chars();
    let premiere = lettres.next().unwrap_or_default();
    let mot: String = std::iter::once(premiere)
        .chain(lettres.clone().take_while(|c| c.is_lowercase()))
        .collect();
    let apres = texte[mot.len()..].chars().next();
    if premiere.is_uppercase() && matches!(apres, Some('’' | '\'' | ' ')) {
        let mut sortie: String = premiere.to_lowercase().collect();
        sortie.push_str(&texte[premiere.len_utf8()..]);
        sortie
    } else {
        texte
    }
}

/// Les clés d'une entrée qui disent ce qu'elle est (`SOURCE_FIELDS`, `sourceFields`).
pub(crate) const CHAMPS_DE_SOURCE: [&str; 6] = [
    "image",
    "resource_id",
    "frame",
    "output_id",
    "output_index",
    "output_conversation",
];

pub(crate) fn champs_de_source(reference: &Map<String, Value>) -> Map<String, Value> {
    CHAMPS_DE_SOURCE
        .iter()
        .filter_map(|cle| reference.get(*cle).map(|v| ((*cle).to_string(), v.clone())))
        .collect()
}

/// Une entrée sans ce que sa place lui donne (`loose`).
pub(crate) fn lache(reference: &Map<String, Value>) -> Map<String, Value> {
    let mut gardee = reference.clone();
    for cle in ["input", "role", "as", "media", "kind", "why"] {
        gardee.shift_remove(cle);
    }
    gardee
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn une_raison_apres_deux_points() {
        assert_eq!(texte_de_raison("Le fichier manque."), "le fichier manque");
        assert_eq!(texte_de_raison("FFmpeg a échoué."), "FFmpeg a échoué");
        assert_eq!(texte_de_raison("  "), "raison inconnue");
        assert_eq!(texte_de_raison("L’image..."), "l’image");
    }

    #[test]
    fn une_piece_d_origine() {
        assert!(piece_d_origine(&format!("original-{}.png", "a".repeat(64))));
        assert!(!piece_d_origine(&format!("original-{}.gif", "a".repeat(64))));
        assert!(!piece_d_origine("image.png"));
    }
}
