//! Les fichiers des bobines (étape 7, `axolithe-media::bobine`) : ceux qu'une bobine garde d'elle-même (« Exporter tout
//! seul », lib/reel-export.mjs `ReelExports`, `galleryTakes`), le film exporté à la main et gardé comme prise
//! (lib/montage-export.mjs `exportMontage`), un fichier par prise (`exportTakes`). Les fichiers des prises viennent de
//! la galerie (`takeFiles`), les sons apportés de leur dossier ; FFmpeg écrit. Sans FFmpeg, un export à la main le dit
//! et le fait télécharger en fond : la page n'attend pas.

use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, OnceLock, Weak};
use std::time::Instant;

use axolithe_core::file::{Acces, Demande, Genre, Lieu, Politique};
use axolithe_core::{Annulation, Code, Probleme};
use axolithe_media::assemblage::Filigrane;
use axolithe_media::bobine::export::{Descriptions, EcritureFfmpeg};
use axolithe_media::bobine::travaux::{Bobines, Delais, Monde};
use axolithe_media::bobine::{Bobine, Fichiers, Source};
use axolithe_store::reglages::{self, Cle};
use axolithe_store::{bobines, prises};
use axum::Router;
use axum::body::Body;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get as route_get, post as route_post};
use serde_json::{Map, Value, json};

use super::bobines::lire_bobine;
use crate::corps;
use crate::etat::{Etat, Interieur};
use crate::reponse::{Resultat, json};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/montages/autoexport", route_get(etat_des_fichiers))
        .route("/api/montages/autoexport", route_post(demander))
        .route("/api/montages/export", route_post(exporter_le_film).get(lire_bobine))
        .route(
            "/api/montages/export-takes",
            route_post(exporter_les_prises).get(lire_bobine),
        )
}

/// Les fichiers des bobines du serveur.
pub type FichiersDesBobines = Bobines<MondeDesBobines>;

/// Ce que les fichiers des bobines lisent du serveur. Il garde l'état sans le tenir en vie.
#[derive(Default)]
pub struct MondeDesBobines {
    etat: OnceLock<Weak<Interieur>>,
    ecriture: OnceLock<EcritureFfmpeg>,
    /// Les exports à la main qui attendent ou tournent : les fichiers faits d'eux-mêmes leur laissent la place.
    a_la_main: AtomicUsize,
    /// Un téléchargement de FFmpeg en cours (un seul à la fois).
    telechargement: tokio::sync::Mutex<()>,
}

impl MondeDesBobines {
    /// Le serveur assemblé : les fichiers des bobines peuvent le lire.
    pub fn lier(&self, etat: &Etat) {
        let _ = self.etat.set(etat.faible());
        let _ = self.ecriture.set(EcritureFfmpeg {
            outil: etat.ffmpeg.clone(),
            travail: etat.dossiers.donnees.join("tmp").join("bobines"),
            file: Some(etat.file.clone()),
        });
    }

    fn etat(&self) -> Option<Etat> {
        self.etat.get().and_then(Etat::depuis)
    }
}

/// Le fichier d'une source d'une bobine (`takeFiles`) : une prise de n'importe quel projet (et si c'est un film exporté
/// avec un filigrane), ou un son apporté de l'ordinateur ; refusé avec l'étiquette du plan.
pub struct FichiersDuServeur {
    etat: Option<Etat>,
}

/// La fiche d'une prise de la bobine ; partie : le refus qui le dit.
async fn prise_de(
    etat: &Etat,
    conversation: &str,
    creation: &str,
    etiquette: &str,
) -> Result<Map<String, Value>, Probleme> {
    let session = etat.session.clone();
    let (conversation, creation) = (conversation.to_string(), creation.to_string());
    etat.base
        .faire(move |connexion| prises::obtenir(connexion, &session, &conversation, &creation, false))
        .await
        .map_err(|_| Probleme::new(Code::BobinePriseDisparue).avec("etiquette", etiquette))
}

impl Fichiers for FichiersDuServeur {
    async fn fichier(&self, source: &Source, etiquette: &str) -> Result<(PathBuf, bool), Probleme> {
        let disparue = || Probleme::new(Code::BobinePriseDisparue).avec("etiquette", etiquette);
        let Some(etat) = &self.etat else {
            return Err(Probleme::new(Code::ApplicationFermeture));
        };
        match source {
            Source::Importe { fichier } => axolithe_media::sons::Sons::new(&etat.dossiers.donnees)
                .chemin(fichier)
                .ok()
                .filter(|chemin| chemin.is_file())
                .map(|chemin| (chemin, false))
                .ok_or_else(|| Probleme::new(Code::BobineSonImporteAbsent).avec("etiquette", etiquette)),
            Source::Prise {
                conversation,
                creation,
                sortie,
            } => {
                let fiche = prise_de(etat, conversation, creation, etiquette).await?;
                if fiche.get("mediaType").and_then(Value::as_str) == Some("object") {
                    return Err(Probleme::new(Code::BobineObjet3d).avec("etiquette", etiquette));
                }
                let usize_sortie = usize::try_from(*sortie).unwrap_or(usize::MAX);
                let Some(sortie) = fiche
                    .get("outputs")
                    .and_then(Value::as_array)
                    .and_then(|sorties| sorties.get(usize_sortie))
                    .filter(|sortie| !axolithe_store::js::vrai(sortie.get("removed")))
                else {
                    return Err(disparue());
                };
                let source = sortie
                    .get("source")
                    .and_then(axolithe_store::medias::Source::depuis)
                    .ok_or_else(disparue)?;
                let (chemin, _) =
                    axolithe_store::medias::fichier_genere(&etat.dossiers.sorties, &source).map_err(|_| disparue())?;
                if !chemin.is_file() {
                    return Err(disparue());
                }
                let marque = axolithe_store::js::vrai(fiche.get("parameters").and_then(|p| p.get("watermark")));
                Ok((chemin, marque))
            }
        }
    }
}

impl Descriptions for FichiersDuServeur {
    /// Le numéro de la prise dans son projet, et si c'est un film exporté avec un filigrane (`describe`).
    async fn decrire(&self, source: &Source, etiquette: &str) -> Result<(Option<u64>, bool), Probleme> {
        let Some(etat) = &self.etat else {
            return Err(Probleme::new(Code::ApplicationFermeture));
        };
        let Source::Prise {
            conversation,
            creation,
            sortie,
        } = source
        else {
            return Ok((None, false));
        };
        let fiche = prise_de(etat, conversation, creation, etiquette).await?;
        let sortie = fiche
            .get("outputs")
            .and_then(Value::as_array)
            .and_then(|sorties| sorties.get(usize::try_from(*sortie).unwrap_or(usize::MAX)))
            .filter(|sortie| !axolithe_store::js::vrai(sortie.get("removed")))
            .ok_or_else(|| Probleme::new(Code::BobinePriseDisparue).avec("etiquette", etiquette))?;
        let numero = axolithe_store::js::entier(sortie.get("take")).and_then(|n| u64::try_from(n).ok());
        let marque = axolithe_store::js::vrai(fiche.get("parameters").and_then(|p| p.get("watermark")));
        Ok((numero, marque))
    }
}

impl Monde for MondeDesBobines {
    type Descriptions = FichiersDuServeur;
    type Fichiers = FichiersDuServeur;
    type Ecriture = EcritureFfmpeg;

    async fn bobine(&self, id: &str) -> Result<Option<Bobine>, Probleme> {
        let Some(etat) = self.etat() else {
            return Err(Probleme::new(Code::ApplicationFermeture));
        };
        match bobines::lire(&etat.base, id).await {
            Ok(valeur) => Ok(Bobine::depuis(&valeur)),
            Err(probleme) if probleme.code == Code::BobineNExistePlus => Ok(None),
            Err(probleme) => Err(probleme),
        }
    }

    fn descriptions(&self) -> FichiersDuServeur {
        self.fichiers()
    }

    fn fichiers(&self) -> FichiersDuServeur {
        FichiersDuServeur { etat: self.etat() }
    }

    fn ecriture(&self) -> &EcritureFfmpeg {
        self.ecriture.get_or_init(|| EcritureFfmpeg {
            outil: Arc::new(axolithe_media::ffmpeg::Outil::new(PathBuf::new())),
            travail: PathBuf::new(),
            file: None,
        })
    }

    fn filigrane(&self) -> Option<Filigrane> {
        let etat = self.etat()?;
        let preferences = {
            let connexion = etat.base.tenir();
            reglages::lire_dans(&connexion, Cle::Preferences).ok().flatten()
        };
        filigrane_de(preferences.as_ref())
    }

    /// Une création tourne ou attend, un export à la main attend ou tourne, l'environnement du moteur se prépare.
    fn occupe(&self) -> bool {
        let Some(etat) = self.etat() else { return true };
        self.a_la_main.load(Ordering::SeqCst) > 0
            || etat.file.vue().iter().any(|vue| vue.genre == Genre::Creation)
            || etat.moteur_python.environnement().statut().state
                == axolithe_engines::python::environnement::EtatPreparation::Installing
    }
}

/// Le filigrane de Paramètres › Interface (`watermarkSetting`) : L'Éclipse quand rien n'est choisi, rien pour « aucun ».
fn filigrane_de(preferences: Option<&Value>) -> Option<Filigrane> {
    let nom = preferences
        .and_then(|p| p.get("watermark"))
        .and_then(Value::as_str)
        .unwrap_or("eclipse");
    Filigrane::depuis_nom(nom)
}

/// Les fichiers des bobines du serveur, à lier une fois l'état assemblé.
pub fn construire(
    dossiers: &axolithe_core::chemins::Dossiers,
    file: Arc<axolithe_core::file::File>,
) -> Arc<FichiersDesBobines> {
    Bobines::new(
        MondeDesBobines::default(),
        dossiers.sorties.clone(),
        Some(dossiers.donnees.join("reel-exports.json")),
        file,
        Delais::default(),
    )
}

/// Au lancement, le serveur à l'écoute : ce qu'un arrêt a laissé part, puis les bobines sont vérifiées.
pub fn au_lancement(etat: &Etat) {
    // Le travail d'un export coupé (ses images, son son : des gigaoctets pour un long film), des prises lues, des sons.
    for dossier in ["bobines", "films", "sons"] {
        let _ = std::fs::remove_dir_all(etat.dossiers.donnees.join("tmp").join(dossier));
    }
    etat.bobines.monde().lier(etat);
    etat.bobines.demarrer();
}

/// Une bobine gardée ou renommée : ses fichiers suivent, d'eux-mêmes ; les sons apportés qu'elle nomme (et ceux que
/// « Annuler » peut ramener) gagnent une semaine.
pub fn apres_un_changement(etat: &Etat, gardee: &Value, tenus: &[String]) {
    let sons = axolithe_media::sons::Sons::new(&etat.dossiers.donnees);
    let nommes: Vec<&str> = gardee
        .get("sounds")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|son| son.get("source").and_then(|s| s.get("file")).and_then(Value::as_str))
        .chain(tenus.iter().map(String::as_str))
        .collect();
    sons.toucher(nommes);
    if let Some(id) = gardee.get("id").and_then(Value::as_str) {
        etat.bobines.demander(id);
    }
}

fn bobine_valide(valeur: Option<&Value>) -> Result<String, Probleme> {
    valeur
        .and_then(Value::as_str)
        .filter(|id| axolithe_store::js::est_uuid(id))
        .map(str::to_string)
        .ok_or_else(|| Probleme::new(Code::BobineInvalide))
}

/// `GET /api/montages/autoexport?id` : les fichiers qu'une bobine garde d'elle-même, et ce qui s'en fait.
async fn etat_des_fichiers(State(etat): State<Etat>, Query(question): Query<Map<String, Value>>) -> Resultat {
    let id = bobine_valide(question.get("id"))?;
    Ok(json(StatusCode::OK, &etat.bobines.etat(&id)))
}

/// `POST /api/montages/autoexport` : demandé par la page après chaque changement gardé ; les fichiers sont faits une
/// fois les changements arrêtés (202).
async fn demander(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let demande = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let id = bobine_valide(demande.get("id"))?;
    let etat_bobine = etat.bobines.demander(&id);
    Ok(json(StatusCode::ACCEPTED, &json!({ "state": etat_bobine.nom() })))
}

/// Compte un export à la main le temps qu'il attend ou tourne.
struct ALaMain<'a>(&'a AtomicUsize);

impl<'a> ALaMain<'a> {
    fn new(compteur: &'a AtomicUsize) -> Self {
        compteur.fetch_add(1, Ordering::SeqCst);
        ALaMain(compteur)
    }
}

impl Drop for ALaMain<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

/// FFmpeg là, ou le refus qui le dit, son téléchargement lancé en fond (la page n'attend pas).
async fn ffmpeg_ou_telechargement(etat: &Etat) -> Result<(), Probleme> {
    match etat.ffmpeg.obtenir().await {
        Ok(_) => return Ok(()),
        Err(probleme) if probleme.code != Code::FfmpegIntrouvable => return Err(probleme),
        Err(_) => {}
    }
    let Some(source) = axolithe_media::ffmpeg::installation::source() else {
        return Err(Probleme::new(Code::FfmpegSansSource));
    };
    let octets: u64 = source.archives.iter().map(|archive| archive.taille).sum();
    let etat_fond = etat.clone();
    tokio::spawn(async move {
        let monde = etat_fond.bobines.monde();
        let Ok(_un_seul) = monde.telechargement.try_lock() else {
            return;
        };
        let Ok(_place) = etat_fond
            .file
            .prendre(Demande::new(Genre::Telechargement, &[], true), Politique::Attendre)
            .await
        else {
            return;
        };
        let dossier = etat_fond.ffmpeg.dossier.clone();
        match axolithe_media::ffmpeg::installation::installer(&dossier, &etat_fond.arret, |_, _| {}).await {
            Ok(_) => tracing::info!("FFmpeg téléchargé et installé"),
            Err(probleme) => tracing::warn!("FFmpeg non installé : {probleme}"),
        }
    });
    Err(Probleme::new(Code::FfmpegTelechargement).avec("mo", octets.div_ceil(1024 * 1024)))
}

/// La place d'un export à la main dans la file (l'écriture des films : une à la fois), après les fichiers faits
/// d'eux-mêmes, qui la lui laissent.
async fn place_d_export(etat: &Etat) -> Result<axolithe_core::file::Place, Probleme> {
    etat.file
        .prendre(
            Demande::new(Genre::ExportBobine, &[(Lieu::Encodage, Acces::Seul)], true),
            Politique::Attendre,
        )
        .await
        .map_err(|_| Probleme::new(Code::ApplicationFermeture))
}

/// `POST /api/montages/export` : le film de la bobine, gardé comme prise de la conversation où l'on travaille ; `project` :
/// son projet, quand elle n'est pas encore gardée.
async fn exporter_le_film(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    if etat.arret.est_annulee() {
        return Err(Probleme::new(Code::ApplicationFermeture).into());
    }
    let demande = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let projet = demande
        .get("project")
        .and_then(Value::as_str)
        .filter(|projet| axolithe_store::js::projet_valide(projet))
        .ok_or_else(|| Probleme::new(Code::ProjetInvalide))?;
    let id = demande.get("id").and_then(Value::as_str).unwrap_or_default();
    let lue = bobines::lire(&etat.base, id).await?;
    let conversation = demande
        .get("conversation")
        .and_then(Value::as_str)
        .filter(|c| axolithe_store::js::est_uuid(c))
        .ok_or_else(|| Probleme::new(Code::BobineConversationInvalide))?
        .to_string();
    let connue = {
        let conversation = conversation.clone();
        etat.base
            .faire(move |connexion| axolithe_store::conversations::projet_de(connexion, &conversation))
            .await
            .ok()
            .flatten()
    };
    if connue.is_none() && conversation != prises::STUDIO_ID {
        etat.session.nommer_projet(&conversation, projet);
    }
    let bobine = Bobine::depuis(&lue).ok_or_else(|| Probleme::new(Code::BobineInvalide))?;
    let monde = etat.bobines.monde();
    let _a_la_main = ALaMain::new(&monde.a_la_main);
    ffmpeg_ou_telechargement(&etat).await?;
    let filigrane = monde.filigrane();
    let fichiers = monde.fichiers();
    let assemblage = axolithe_media::bobine::assemblage_de(&bobine, &fichiers, filigrane).await?;
    let place = place_d_export(&etat).await?;
    let ffmpeg = etat.ffmpeg.obtenir().await?;
    let debut = Instant::now();
    let nom = format!("{}.mp4", axolithe_store::medias::nom_de_creation(&bobine.nom));
    let dossier = etat.dossiers.sorties.join("video");
    let travail = etat.dossiers.donnees.join("tmp").join("bobines");
    for chemin in [&dossier, &travail] {
        std::fs::create_dir_all(chemin).map_err(Probleme::interne)?;
    }
    let annulation: Annulation = place.annulation().clone();
    axolithe_media::assemblage::assembler(
        &assemblage,
        &dossier.join(&nom),
        &axolithe_media::assemblage::Travail {
            ffmpeg: &ffmpeg,
            travail: &travail,
            annulation: &annulation,
            priorite_basse: false,
            delai: None,
            processeur_seul: axolithe_media::ffmpeg::encodeur::carte_prise(&etat.file),
        },
        |_, _| {},
    )
    .await?;
    drop(place);
    let secondes = bobine.secondes();
    let mut parametres = Map::new();
    parametres.insert("montage".into(), json!(bobine.id));
    parametres.insert("plans".into(), json!(bobine.plans.len()));
    parametres.insert("sounds".into(), json!(bobine.sons.len()));
    parametres.insert("seconds".into(), axolithe_store::js::nombre(secondes));
    parametres.insert("width".into(), json!(bobine.largeur));
    parametres.insert("height".into(), json!(bobine.hauteur));
    parametres.insert("fps".into(), json!(bobine.cadence));
    parametres.insert(
        "frames".into(),
        json!((secondes * f64::from(bobine.cadence)).round() as i64),
    );
    if let Some(filigrane) = filigrane {
        parametres.insert("watermark".into(), json!(filigrane.nom()));
    }
    parametres.insert(
        "generation_duration_ms".into(),
        json!(u64::try_from(debut.elapsed().as_millis()).unwrap_or(u64::MAX)),
    );
    let fiche = json!({
        "mediaType": "video",
        "provider": "native",
        "id": uuid::Uuid::new_v4().to_string(),
        "conversationId": conversation,
        "workflowId": "montage",
        "workflowName": "Bobine",
        "prompt": bobine.nom,
        "parameters": parametres,
        "createdAt": axolithe_store::instants::maintenant(),
        "outputs": [{
            "source": { "filename": nom, "subfolder": "video", "type": "output" },
            "width": bobine.largeur,
            "height": bobine.hauteur,
        }],
    });
    let rangee = super::moteurs::garder(&etat, fiche).await?;
    super::moteurs::estampiller(&etat, &rangee).await;
    let vue = super::creation::vue_de_prise(&etat, &Value::Object(rangee)).await;
    Ok(json(StatusCode::OK, &vue))
}

/// `POST /api/montages/export-takes` : « Un fichier par prise », dans un dossier à elle sous `bobines` ; aucune prise
/// n'est faite.
async fn exporter_les_prises(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    if etat.arret.est_annulee() {
        return Err(Probleme::new(Code::ApplicationFermeture).into());
    }
    let demande = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let id = demande.get("id").and_then(Value::as_str).unwrap_or_default();
    let lue = bobines::lire(&etat.base, id).await?;
    let bobine = Bobine::depuis(&lue).ok_or_else(|| Probleme::new(Code::BobineInvalide))?;
    let monde = etat.bobines.monde();
    let _a_la_main = ALaMain::new(&monde.a_la_main);
    ffmpeg_ou_telechargement(&etat).await?;
    let place = place_d_export(&etat).await?;
    let ecriture = EcritureFfmpeg {
        outil: etat.ffmpeg.clone(),
        travail: etat.dossiers.donnees.join("tmp").join("bobines"),
        file: Some(etat.file.clone()),
    };
    std::fs::create_dir_all(&ecriture.travail).map_err(Probleme::interne)?;
    let (dossier, fichiers) = axolithe_media::bobine::export::exporter_prises(
        &bobine,
        &etat.dossiers.sorties,
        &monde.fichiers(),
        &ecriture,
        monde.filigrane(),
        place.annulation(),
    )
    .await?;
    Ok(json(StatusCode::OK, &json!({ "folder": dossier, "files": fichiers })))
}
