//! La création (étape 5, `moodix-create`) : propositions et créations, le Studio, la création en cours et son image.
//! Les créations cloud : `cloud.rs` ; une proposition cloud passe ici par `Distant` (proposer, générer, réviser).
//! `MondeServeur` donne à la création ce que le serveur tient : le catalogue, le moteur Python, le modèle de chat,
//! FFmpeg, les adresses des médias.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{OnceLock, PoisonError, Weak};

use axum::Router;
use axum::body::Body;
use axum::extract::{Path as Chemin, Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::IntoResponse;
use axum::routing::{get as route_get, post as route_post};
use futures_util::future::BoxFuture;
use moodix_agent::catalogue::{Catalogue, ContexteStudio};
use moodix_core::file::Genre;
use moodix_core::{Annulation, Code, Probleme};
use moodix_create::distant::creation::{Generer, SourceEntree, Sources};
use moodix_create::execution::Acceptation;
use moodix_create::monde::{Besoin, CarteChoisie, Futur, ModeleDeChat, Monde, Moteur};
use moodix_create::reglages::Niveau;
use moodix_create::{Createur, OptionsCreateur};
use moodix_engines::python::etat::EtatMoteur;
use moodix_media::image_fixe::{ImageFixe, Laquelle};
use moodix_models::familles::Familles;
use moodix_models::workflows::Workflow;
use moodix_models::workflows::travail::Options;
use moodix_store::reglages::{self, Cle};
use serde_json::{Map, Value, json};
use tokio::sync::mpsc;

use crate::corps;
use crate::etat::{Etat, Interieur};
use crate::reponse::{Resultat, json};
use crate::securite::{cle_media, cle_media_valide};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/media/job-preview/{travail}/{image}", route_get(image_en_cours))
        .route("/api/studio", route_get(studio))
        .route("/api/tools/actions", route_get(actions))
        .route("/api/tools/job", route_get(creation_en_cours))
        .route("/api/tools/action", route_post(action))
        .route("/api/tools/execute", route_post(executer))
        .route("/api/tools/cancel", route_post(arreter))
        .route("/api/tools/revise", route_post(reviser))
        .route("/api/tools/again", route_post(relancer))
        .route("/api/tools/series", route_post(serie))
        .route("/api/tools/remake", route_post(refaire))
        .route("/api/tools/recover", route_post(reprendre_la_carte))
        .route("/api/tools/leave", route_post(partir))
        .route("/api/auto-launch", route_post(regler_le_niveau))
}

/// Le monde de la création, vu du serveur. Il garde l'état sans le tenir en vie : la création est dedans.
#[derive(Default)]
pub struct MondeServeur {
    etat: OnceLock<Weak<Interieur>>,
    chat: ChatDuServeur,
    moteur: MoteurDuServeur,
    directeur: super::capacites::DirecteurDuServeur,
}

impl MondeServeur {
    /// Le serveur assemblé : la création peut le lire.
    pub fn lier(&self, etat: &Etat) {
        let _ = self.etat.set(etat.faible());
        let _ = self.chat.etat.set(etat.faible());
        let _ = self.moteur.etat.set(etat.faible());
        self.directeur.lier(etat);
    }

    fn etat(&self) -> Result<Etat, Probleme> {
        self.etat
            .get()
            .and_then(Etat::depuis)
            .ok_or_else(|| Probleme::new(Code::ApplicationFermeture))
    }
}

fn familles_vides() -> std::sync::Arc<Familles> {
    static VIDES: OnceLock<std::sync::Arc<Familles>> = OnceLock::new();
    VIDES.get_or_init(std::sync::Arc::default).clone()
}

impl Monde for MondeServeur {
    fn workflows(&self) -> Futur<'_, Result<Vec<Value>, Probleme>> {
        Box::pin(async move { super::catalogue::liste_actuelle(&self.etat()?).await })
    }

    fn lire_workflow(&self, id: String) -> Futur<'_, Result<Workflow, Probleme>> {
        Box::pin(async move {
            let etat = self.etat()?;
            let garde = reglages::lire(&etat.base, Cle::EtatWorkflows).await?;
            tokio::task::spawn_blocking(move || etat.catalogue.lire_workflow(&id, garde.as_ref()))
                .await
                .map_err(Probleme::interne)?
        })
    }

    fn preparer(&self, workflow: Workflow, arguments: Value, options: Options) -> Futur<'_, Result<Value, Probleme>> {
        Box::pin(async move {
            let etat = self.etat()?;
            tokio::task::spawn_blocking(move || etat.catalogue.preparer(workflow, &arguments, &options))
                .await
                .map_err(Probleme::interne)?
        })
    }

    fn familles(&self) -> std::sync::Arc<Familles> {
        self.etat()
            .map_or_else(|_| familles_vides(), |etat| etat.catalogue.familles.clone())
    }

    fn noms_des_loras(&self) -> HashMap<String, String> {
        let Ok(etat) = self.etat() else {
            return HashMap::new();
        };
        etat.catalogue
            .registre
            .liste()
            .map(|fichiers| {
                fichiers
                    .iter()
                    .map(|fichier| {
                        let vue = fichier.en_valeur();
                        let id = vue.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
                        let nom = vue
                            .get("name")
                            .and_then(Value::as_str)
                            .filter(|n| !n.is_empty())
                            .map(str::to_string)
                            .or_else(|| {
                                vue.get("path")
                                    .and_then(Value::as_str)
                                    .and_then(|p| std::path::Path::new(p).file_name())
                                    .map(|n| n.to_string_lossy().into_owned())
                            })
                            .unwrap_or_default();
                        (id, nom)
                    })
                    .collect()
            })
            .unwrap_or_default()
    }

    fn offre(&self, workflow: Value) -> Futur<'_, Option<Value>> {
        Box::pin(async move {
            let etat = self.etat().ok()?;
            let id = workflow.get("id").and_then(Value::as_str)?.to_string();
            let livre = workflow.get("builtin") == Some(&Value::Bool(true));
            let pret = workflow.get("ready") == Some(&Value::Bool(true));
            let lu: Workflow = serde_json::from_value(workflow).ok()?;
            tokio::task::spawn_blocking(move || {
                etat.modeles
                    .telechargements
                    .offres(&[(&lu, livre, pret)])
                    .ok()
                    .and_then(|offres| offres.get(&id).cloned())
            })
            .await
            .ok()
            .flatten()
        })
    }

    fn dossiers_lora(&self) -> Vec<PathBuf> {
        let Ok(etat) = self.etat() else {
            return Vec::new();
        };
        let dossiers = etat
            .catalogue
            .dossiers
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .clone();
        dossiers.dossiers_de(&etat.catalogue.familles, "", "lora")
    }

    fn moteur(&self) -> &dyn Moteur {
        &self.moteur
    }

    fn directeur(&self) -> Option<&dyn moodix_create::monde::Directeur> {
        Some(&self.directeur)
    }

    fn chat(&self) -> &dyn ModeleDeChat {
        &self.chat
    }

    fn image_de_video(&self, chemin: PathBuf, laquelle: Laquelle) -> Futur<'_, Result<ImageFixe, Probleme>> {
        Box::pin(async move {
            let etat = self.etat()?;
            let ffmpeg = etat.ffmpeg.obtenir().await?;
            let travail = etat.dossiers.donnees.join("tmp");
            tokio::fs::create_dir_all(&travail).await.map_err(Probleme::interne)?;
            moodix_media::image_fixe::image_de(&ffmpeg, &chemin, laquelle, &travail, &Annulation::new()).await
        })
    }

    fn lora_de_la_maquette(&self) -> Futur<'_, Result<PathBuf, Probleme>> {
        Box::pin(async move {
            let etat = self.etat()?;
            super::maquette::de(&etat)
                .lora_layout()
                .await?
                .ok_or_else(|| Probleme::new(Code::MaquetteIndisponible))
        })
    }

    fn etat_de_la_maquette(&self) -> Futur<'_, Option<Map<String, Value>>> {
        Box::pin(async move { super::maquette::manques_de(&self.etat().ok()?).await.ok() })
    }

    fn apercu(&self, reference: &Map<String, Value>, conversation: &str, media: &str) -> Option<String> {
        let etat = self.etat().ok()?;
        if let Some(piece) = reference.get("attachment").and_then(Value::as_str) {
            let id = format!("{conversation}/{piece}");
            return Some(format!(
                "/media/attachments/{conversation}/{piece}?key={}",
                cle_media(&etat.secret_medias, &id, "attachment")
            ));
        }
        if let Some(ressource) = reference.get("resource_id").and_then(Value::as_str) {
            return Some(super::references::adresse(
                &etat,
                ressource,
                moodix_store::references::Partie::Apercu,
            ));
        }
        let sortie = reference.get("output_id").and_then(Value::as_str)?;
        let sienne = reference
            .get("output_conversation")
            .and_then(Value::as_str)
            .unwrap_or(conversation);
        let rang = reference.get("output_index").and_then(Value::as_u64).unwrap_or(0);
        let lieu = format!("{sienne}/{sortie}/{rang}");
        let nom = moodix_store::vignettes::nom(sienne, sortie, rang as usize);
        let version = {
            let connexion = etat.base.tenir();
            moodix_store::vignettes::connues(&connexion)
                .ok()
                .and_then(|connues| connues.get(&nom).and_then(|c| c.version))
        };
        if let Some(version) = version {
            return Some(format!(
                "{}&v={}",
                super::donnees::adresse(&etat, "thumbs", &lieu, "thumb"),
                moodix_store::vignettes::version_dans_l_adresse(version)
            ));
        }
        (media == "image").then(|| super::donnees::adresse(&etat, "generated", &lieu, "generated"))
    }
}

/// Le moteur Python, vu de la création.
#[derive(Default)]
struct MoteurDuServeur {
    etat: OnceLock<Weak<Interieur>>,
}

impl MoteurDuServeur {
    fn etat(&self) -> Result<Etat, Probleme> {
        self.etat
            .get()
            .and_then(Etat::depuis)
            .ok_or_else(|| Probleme::new(Code::ApplicationFermeture))
    }
}

impl Moteur for MoteurDuServeur {
    fn choisir(&self, besoin: Besoin) -> Futur<'_, CarteChoisie> {
        Box::pin(async move {
            match self.etat() {
                Ok(etat) => etat.moteurs.cartes.choisir(besoin).await,
                Err(_) => CarteChoisie::default(),
            }
        })
    }

    fn prendre(&self, carte: CarteChoisie) {
        if let Ok(etat) = self.etat() {
            etat.moteurs.cartes.prendre(carte);
        }
    }

    fn plus_grande(&self) -> Option<CarteChoisie> {
        self.etat().ok()?.moteurs.cartes.plus_grande()
    }

    fn pret<'a>(&'a self, arret: &'a Annulation) -> Futur<'a, Result<bool, Probleme>> {
        Box::pin(async move {
            let etat = self.etat()?;
            let moteur = &etat.moteur_python;
            let demarrer = async {
                if moteur.etat().state != EtatMoteur::Ready {
                    moteur.demarrer().await?;
                }
                // Démarré avant que cette création ne choisisse sa carte : il y passe.
                if etat.moteurs.cartes.plusieurs() {
                    moteur.prendre_sa_carte().await?;
                }
                Ok(())
            };
            tokio::select! {
                demarre = demarrer => { demarre?; }
                () = arret.annulee() => return Err(Probleme::new(Code::GenerationArretee)),
            }
            Ok(!moteur.etat().busy)
        })
    }

    fn verifier(&self, travail: Value, arret: Annulation) -> Futur<'_, Result<Value, Probleme>> {
        Box::pin(async move { self.etat()?.moteur_python.verifier(travail, Some(arret)).await })
    }

    fn generer(
        &self,
        travail: Value,
        arret: Annulation,
        progression: mpsc::UnboundedSender<Value>,
    ) -> Futur<'_, Result<Value, Probleme>> {
        Box::pin(async move {
            self.etat()?
                .moteur_python
                .generer(travail, None, Some(arret), Some(progression))
                .await
        })
    }

    fn liberer(&self, reserve: Option<u64>) -> Futur<'_, Result<Value, Probleme>> {
        Box::pin(async move {
            let etat = self.etat()?;
            // Le modèle de chat revient, et une autre carte ferait la prochaine image à côté de lui : le moteur y passe,
            // tout ce qu'il tenait est rendu.
            if reserve.is_some() && etat.moteurs.cartes.laisser_la_place().await {
                match etat.moteur_python.prendre_sa_carte().await {
                    Ok(true) => return Ok(json!({ "released": true, "allocatedGiB": 0 })),
                    Ok(false) => {}
                    // Arrêté, il ne tient plus rien : la création suivante le démarrera.
                    Err(probleme) => tracing::warn!("moteur Python sur l'autre carte : {probleme}"),
                }
            }
            etat.moteur_python
                .liberer(reserve, Some(moodix_create::execution::DELAI_DE_LIBERATION))
                .await
        })
    }
}

/// Le modèle de chat local, vu de la création : il cède la carte avec la dictée et la voix, puis revient.
#[derive(Default)]
struct ChatDuServeur {
    etat: OnceLock<Weak<Interieur>>,
}

impl ChatDuServeur {
    fn etat(&self) -> Option<Etat> {
        self.etat.get().and_then(Etat::depuis)
    }
}

impl ModeleDeChat for ChatDuServeur {
    /// Aucun modèle distant choisi : une création fait partir le modèle de chat local et le fait revenir. Un modèle
    /// distant ne tient rien ici.
    fn local(&self) -> bool {
        self.etat().is_none_or(|etat| super::cartes::local(&etat))
    }

    fn arrete(&self) -> bool {
        self.etat()
            .is_none_or(|etat| etat.moteurs.chat.etat_seul() == moodix_engines::etat::EtatModele::Stopped)
    }

    fn a_part(&self) -> bool {
        self.etat().is_some_and(|etat| super::cartes::chat_a_part(&etat))
    }

    fn ceder_sans_lui(&self) -> Futur<'_, ()> {
        Box::pin(async move {
            if let Some(etat) = self.etat() {
                etat.moteurs.ceder_la_carte_sans_le_chat().await;
            }
        })
    }

    fn ceder(&self) -> Futur<'_, bool> {
        Box::pin(async move {
            match self.etat() {
                Some(etat) => {
                    // Sans historique, rien de la conversation ne va sur le disque.
                    let preferences = reglages::lire(&etat.base, Cle::Preferences).await.ok().flatten();
                    let historique =
                        preferences.as_ref().and_then(|p| p.get("saveHistory")) != Some(&Value::Bool(false));
                    etat.moteurs.ceder_la_carte(&etat.file, historique).await
                }
                None => false,
            }
        })
    }

    fn reprendre(&self, etait: bool) -> Futur<'_, Result<(), Probleme>> {
        Box::pin(async move {
            let Some(etat) = self.etat() else { return Ok(()) };
            let config = super::moteurs::config(&etat).await?;
            etat.moteurs.reprendre_la_carte(etait, &config).await
        })
    }

    fn octets(&self) -> u64 {
        let Some(etat) = self.etat() else { return 0 };
        let config = {
            let connexion = etat.base.tenir();
            reglages::lire_dans(&connexion, Cle::Config).ok().flatten()
        };
        let config = moodix_engines::reglages::relire(config.as_ref());
        [config.model_path, config.projector_path]
            .iter()
            .filter(|chemin| !chemin.is_empty())
            .filter_map(|chemin| std::fs::metadata(chemin).ok())
            .map(|m| m.len())
            .sum()
    }
}

/// Où les créations cloud lisent leurs entrées : les fichiers d'origine, comme une création sur cet ordinateur.
struct SourcesDuCreateur(Createur);

impl Sources for SourcesDuCreateur {
    fn lire<'a>(
        &'a self,
        source: &'a SourceEntree,
        conversation: &'a str,
    ) -> BoxFuture<'a, Result<moodix_create::distant::modele::Fichier, Probleme>> {
        Box::pin(async move {
            let mut reference = Map::new();
            match source {
                SourceEntree::PieceJointe(piece) => {
                    reference.insert("attachment".into(), json!(piece));
                }
                SourceEntree::Sortie {
                    id,
                    rang,
                    conversation: sienne,
                } => {
                    reference.insert("output_id".into(), json!(id));
                    reference.insert("output_index".into(), json!(rang));
                    if let Some(sienne) = sienne {
                        reference.insert("output_conversation".into(), json!(sienne));
                    }
                }
                SourceEntree::Reference(id) => {
                    reference.insert("resource_id".into(), json!(id));
                }
            }
            let fichier = self.0.fichier_de(&reference, conversation).await?;
            let octets = tokio::fs::read(&fichier.chemin).await.map_err(Probleme::interne)?;
            Ok(moodix_create::distant::modele::Fichier {
                octets,
                mime: fichier.mime,
            })
        })
    }
}

/// La création du serveur, avec son monde à lier une fois l'état assemblé.
pub fn construire(
    dossiers: &moodix_core::chemins::Dossiers,
    base: &moodix_store::Base,
    session: std::sync::Arc<moodix_store::prises::Session>,
    file: std::sync::Arc<moodix_core::file::File>,
    eveil: moodix_machine::eveil::Eveil,
) -> (Createur, std::sync::Arc<MondeServeur>) {
    let monde = std::sync::Arc::new(MondeServeur::default());
    let createur = Createur::new(
        OptionsCreateur {
            base: base.clone(),
            session,
            file,
            eveil,
            donnees: dossiers.donnees.clone(),
            sorties: dossiers.sorties.clone(),
            historique: dossiers.donnees.join("history"),
            version: moodix_core::VERSION.to_string(),
            garde: moodix_create::createur::GARDE,
            entre_deux_images: moodix_create::createur::ENTRE_DEUX_IMAGES,
        },
        monde.clone(),
    );
    (createur, monde)
}

/// La création en cours dite sur le fil (`etat`, son `toolJob`) à chaque changement de son étape, de son avancée ou
/// de la carte tenue : la page la suit sans demander l'état chaque seconde.
fn suivre_la_creation(etat: &Etat) {
    let faible = etat.faible();
    tokio::spawn(async move {
        let mut avant = Value::Null;
        loop {
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            let Some(etat) = Etat::depuis(&faible) else { return };
            let maintenant = crate::routes::systeme::statut(&etat)
                .get("toolJob")
                .map(|t| {
                    json!([
                        t.get("id"),
                        t.get("state"),
                        t.get("progress"),
                        t.get("fraction"),
                        t.get("blocked"),
                        t.get("preview")
                    ])
                })
                .unwrap_or(Value::Null);
            if maintenant != avant {
                avant = maintenant;
                crate::routes::systeme::dire_statut(&etat);
            }
        }
    });
}

/// Au lancement : les sources des créations cloud, puis les prises que le dernier lancement n'a pas rangées.
pub async fn au_lancement(etat: &Etat, monde: &MondeServeur) {
    suivre_la_creation(etat);
    monde.lier(etat);
    etat.distant
        .donner_les_sources(std::sync::Arc::new(SourcesDuCreateur(etat.createur.clone())));
    match etat.createur.reprendre_au_lancement().await {
        Ok(reprise) => {
            if !reprise.rangees.is_empty() || !reprise.oubliees.is_empty() {
                tracing::info!(
                    "créations reprises au lancement : {} rangées, {} sans fichier",
                    reprise.rangees.len(),
                    reprise.oubliees.len()
                );
            }
        }
        Err(probleme) => tracing::warn!("reprise des créations : {probleme}"),
    }
    // La file d'abord : une création coupée repart, sa trace d'avant n'a rien à dire.
    super::file::pompe::au_lancement(etat).await;
    super::traces::au_lancement(etat).await;
}

/// L'onglet de la page qui parle (`X-Moodix-Tab`) : celui qui a lancé la création est là (`seen`).
pub fn onglet(entetes: &HeaderMap) -> String {
    entetes
        .get("x-moodix-tab")
        .and_then(|v| v.to_str().ok())
        .map(|t| t.chars().take(64).collect())
        .unwrap_or_default()
}

fn ok(valeur: &Value) -> Resultat {
    Ok(json(StatusCode::OK, valeur))
}

fn est_uuid(valeur: &str) -> bool {
    moodix_store::js::est_uuid(valeur)
}

/// Une réponse du modèle de chat est en cours : une demande de création attend sa fin.
fn chat_occupe(etat: &Etat) -> bool {
    etat.file
        .en_cours()
        .iter()
        .any(|(genre, _)| matches!(genre, Genre::ReponseChat | Genre::DemandeChat))
}

/// Une fiche de prise comme la page la lit (`galleryView`).
pub(crate) async fn vue_de_prise(etat: &Etat, fiche: &Value) -> Value {
    let Some(objet) = fiche.as_object().cloned() else {
        return fiche.clone();
    };
    match super::donnees::connues(etat).await {
        Ok(connues) => super::donnees::vue_galerie(etat, objet, &connues),
        Err(_) => Value::Object(objet),
    }
}

/// `GET /media/job-preview/{travail}/{image}` : l'image de la création jusqu'ici, ou 204.
async fn image_en_cours(
    State(etat): State<Etat>,
    Chemin((travail, image)): Chemin<(String, String)>,
    Query(requete): Query<HashMap<String, String>>,
) -> Resultat {
    if !est_uuid(&travail) || image.is_empty() || image.len() > 6 || !image.bytes().all(|o| o.is_ascii_digit()) {
        return Err(Probleme::new(Code::PageIntrouvable).into());
    }
    let cle = requete.get("key").map(String::as_str).unwrap_or_default();
    cle_media_valide(&etat.secret_medias, cle, &travail, "job-preview")?;
    match etat.createur.apercu(&travail) {
        None => Ok(StatusCode::NO_CONTENT.into_response()),
        Some((octets, mime)) => Ok((
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, mime),
                (header::CACHE_CONTROL, "no-store".to_string()),
            ],
            octets,
        )
            .into_response()),
    }
}

/// `GET /api/tools/actions` : les médias sur lesquels chaque bouton d'une prise agit.
async fn actions(State(etat): State<Etat>) -> Resultat {
    let workflows = super::catalogue::liste_actuelle(&etat).await?;
    let catalogue = Catalogue {
        workflows: &workflows,
        familles: &etat.catalogue.familles,
    };
    ok(&catalogue.actions())
}

/// `GET /api/studio` : les outils du Studio, les LoRA des dossiers, les réglages gardés, les modèles de la Bobine, et
/// les modèles cloud d'un compte qui crée.
async fn studio(State(etat): State<Etat>) -> Resultat {
    // Lu avant les modèles : prêt entre les deux, la page croirait qu'aucun ne l'est et ne les relirait pas.
    let moteur = etat.moteur_python.etat();
    let generation = reglages::lire(&etat.base, Cle::Generation).await?;
    let active = generation
        .as_ref()
        .and_then(|g| moodix_create::reglages::verifier(g).ok())
        .is_none_or(|g| g.get("enabled") != Some(&Value::Bool(false)));
    let workflows = super::catalogue::liste_actuelle(&etat).await?;
    let (outils, cloud) = outils_du_studio(&etat, &workflows).await?;
    let styles = etat.createur.styles_des_dossiers().await;
    let retenus = etat.createur.styles_retenus(&styles).await;
    let presets = moodix_create::prereglages::tous(reglages::lire(&etat.base, Cle::PrereglagesStudio).await?.as_ref());
    let video = {
        let catalogue = Catalogue {
            workflows: &workflows,
            familles: &etat.catalogue.familles,
        };
        catalogue.modeles_video(false)
    };
    let mut vue = Map::new();
    vue.insert("enabled".into(), json!(active));
    vue.insert("tools".into(), Value::Object(outils));
    if cloud
        .as_ref()
        .is_some_and(|c| c.get("later") == Some(&Value::Bool(true)))
    {
        vue.insert("cloudLater".into(), json!(true));
        let attendus = cloud.as_ref().and_then(|c| c.get("awaited"));
        vue.insert("cloudAwaited".into(), attendus.cloned().unwrap_or_else(|| json!({})));
    }
    vue.insert("styles".into(), json!(styles));
    vue.insert("stylesHeld".into(), Value::Object(retenus));
    vue.insert("presets".into(), Value::Object(presets));
    vue.insert("video".into(), json!(video));
    if moteur.state != EtatMoteur::Ready && !moteur.recovering {
        let mut dit = Map::new();
        dit.insert(
            "state".into(),
            serde_json::to_value(moteur.state).unwrap_or(Value::Null),
        );
        if !moteur.error.is_empty() {
            dit.insert("error".into(), json!(moteur.error));
        }
        vue.insert("engine".into(), Value::Object(dit));
    }
    ok(&Value::Object(vue))
}

/// Les modèles que le Studio offre pour chaque verbe (`tools` de `/api/studio`), ceux du cloud compris, et ce que le
/// cloud en dit.
pub(crate) async fn outils_du_studio(
    etat: &Etat,
    workflows: &[Value],
) -> Result<(Map<String, Value>, Option<Value>), Probleme> {
    let a_telecharger: Vec<Value> = workflows
        .iter()
        .filter(|w| {
            w.get("ready") != Some(&Value::Bool(true))
                && w.get("builtin") == Some(&Value::Bool(true))
                && matches!(
                    w.get("unavailableKind").and_then(Value::as_str),
                    Some("files" | "engine")
                )
        })
        .cloned()
        .collect();
    let offres = {
        let suivi = etat.clone();
        tokio::task::spawn_blocking(move || {
            let lus: Vec<(Workflow, bool, bool)> = a_telecharger
                .iter()
                .filter_map(|w| {
                    serde_json::from_value::<Workflow>(w.clone())
                        .ok()
                        .map(|l| (l, true, false))
                })
                .collect();
            let refs: Vec<(&Workflow, bool, bool)> = lus.iter().map(|(w, l, p)| (w, *l, *p)).collect();
            moodix_models::registre::d_un_regard(|| suivi.modeles.telechargements.offres(&refs)).unwrap_or_default()
        })
        .await
        .unwrap_or_default()
    };
    let etat_workflows = reglages::lire(&etat.base, Cle::EtatWorkflows).await?;
    let changements = etat_workflows
        .as_ref()
        .and_then(|e| e.get("changes"))
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    let capacites = etat.moteur_python.etat().capabilities;
    let noms = etat.createur.noms_des_loras();
    let premiers = super::capacites::premiers(etat).await;
    let outils = {
        let catalogue = Catalogue {
            workflows,
            familles: &etat.catalogue.familles,
        };
        catalogue.studio(ContexteStudio {
            offres: Some(&offres),
            changements: Some(&changements),
            capacites: Some(&capacites),
            noms_des_loras: Some(&noms),
            premiers: Some(&premiers),
            ..ContexteStudio::default()
        })
    };
    let choix_gardes = reglages::lire(&etat.base, Cle::ChoixModeles).await.ok().flatten();
    let choix = moodix_agent::choix::Choix::lire(choix_gardes.as_ref());
    let cloud = etat
        .distant
        .studio(&moodix_create::distant::studio::Choix {
            ajoutes: choix.added.clone(),
            proposes: choix.offered.clone(),
            defauts: choix.defaults.clone(),
        })
        .await
        .ok()
        .flatten();
    let outils =
        moodix_create::distant::studio::avec_le_cloud(outils.as_object().cloned().unwrap_or_default(), cloud.as_ref());
    Ok((outils, cloud))
}

/// La taille de l'image d'un personnage pour une vidéo de taille `video`, comme le Studio la choisit (`imageSize`) :
/// le format de la vidéo, à peu près autant de points que le premier modèle d'images offert en fait seul ; rien quand
/// ce modèle fixe sa taille.
pub(crate) async fn taille_de_l_image_du_studio(etat: &Etat, video: &Value) -> Option<Value> {
    let workflows = super::catalogue::liste_actuelle(etat).await.ok()?;
    let (outils, _) = outils_du_studio(etat, &workflows).await.ok()?;
    let workflow = outils
        .get("create_image")
        .and_then(Value::as_array)?
        .iter()
        .find(|w| !moodix_store::js::vrai(w.get("unavailable")))?;
    let cote = |cle: &str| video.get(cle).and_then(Value::as_f64).filter(|n| *n > 0.0);
    let format = moodix_core::formats::format_de(cote("width")?, cote("height")?)?;
    let limites = workflow.get("limits").filter(|l| moodix_store::js::vrai(Some(l)))?;
    if !moodix_store::js::vrai(workflow.get("direct")) {
        return None;
    }
    let taille = workflow.get("size");
    let points = |cle: &str| {
        taille
            .and_then(|t| t.get(cle))
            .filter(|v| !v.is_null())
            .and_then(Value::as_f64)
            .unwrap_or(1024.0)
    };
    let liste = moodix_core::formats::tailles_pour(
        format,
        limites.get("width"),
        limites.get("height"),
        workflow.get("family").and_then(Value::as_str),
    );
    let proche = moodix_core::formats::taille_la_plus_proche(&liste, points("width") * points("height"))?;
    Some(json!({ "width": proche.largeur, "height": proche.hauteur }))
}

/// L'appel qu'une action de la page ferait (`/api/tools/action`) : un identifiant à elle, ses arguments.
pub(crate) fn appel_a_la_main(nom: &str, arguments: &Value) -> Value {
    json!({
        "id": format!("action{}", &uuid::Uuid::new_v4().simple().to_string()[..24]),
        "type": "function",
        "function": { "name": nom, "arguments": moodix_core::json::ecrire(arguments) },
    })
}

/// Ce que les vues des créations ont vu en dernier : l'identifiant de chacune, et laquelle est venue après l'autre.
#[derive(Debug, Default)]
pub struct DerniereCreation {
    locale: Option<String>,
    distante: Option<String>,
    cloud: bool,
}

/// La création en cours ou la dernière, de cet ordinateur ou cloud (l'ancien serveur n'en avait qu'une, `runtime.job`).
pub enum Derniere {
    Locale(Value),
    Distante(Value),
}

/// La dernière création : celle qui tourne ; sinon celle qui est apparue la dernière. Une création cloud finie ne
/// passe plus devant une création de cet ordinateur faite après elle : la page et le tour qui la suivaient la disaient
/// « remplacée par une autre tâche ».
pub(crate) fn derniere_creation(etat: &Etat, avec_la_vue: bool) -> Option<Derniere> {
    let locale = etat.createur.etat_dit(avec_la_vue);
    let distante = etat.distant.travail();
    let id = |vue: &Option<Value>| {
        vue.as_ref()
            .and_then(|vue| vue.get("id"))
            .and_then(Value::as_str)
            .map(str::to_string)
    };
    let (id_locale, id_distante) = (id(&locale), id(&distante));
    let distante_en_cours = distante.as_ref().is_some_and(|t| {
        !matches!(
            t.get("state").and_then(Value::as_str),
            Some("done" | "error" | "cancelled")
        )
    });
    let cloud = {
        let mut vue = etat.derniere_creation.lock().unwrap_or_else(PoisonError::into_inner);
        if etat.createur.active() {
            vue.cloud = false;
        } else if distante_en_cours {
            vue.cloud = true;
        } else if id_locale.is_some() && id_locale != vue.locale {
            vue.cloud = false;
        } else if id_distante.is_some() && id_distante != vue.distante {
            vue.cloud = true;
        }
        vue.locale = id_locale;
        vue.distante = id_distante;
        vue.cloud
    };
    match (cloud, locale, distante) {
        (true, _, Some(distante)) | (false, None, Some(distante)) => Some(Derniere::Distante(distante)),
        (_, Some(locale), _) => Some(Derniere::Locale(locale)),
        (_, None, None) => None,
    }
}

/// `GET /api/tools/job` : la création en cours ou la dernière, avec de quoi dessiner sa carte.
async fn creation_en_cours(State(etat): State<Etat>, entetes: HeaderMap) -> Resultat {
    etat.createur.vu(&onglet(&entetes));
    let mut vue = match derniere_creation(&etat, true) {
        None => return ok(&Value::Null),
        Some(Derniere::Distante(vue)) => return ok(&vue),
        Some(Derniere::Locale(vue)) => vue,
    };
    if let Some(fiche) = vue.get("record").cloned() {
        let lue = vue_de_prise(&etat, &fiche).await;
        vue["record"] = lue;
    }
    if let (Some(id), Some(numero)) = (
        vue.get("id").and_then(Value::as_str).map(str::to_string),
        vue.get("preview").and_then(Value::as_u64),
    ) {
        vue["previewUrl"] = json!(format!(
            "/media/job-preview/{id}/{numero}?key={}",
            cle_media(&etat.secret_medias, &id, "job-preview")
        ));
    }
    ok(&vue)
}

/// `POST /api/tools/action` : la proposition qu'un appel de modèle ferait, sans le modèle (le Studio, les boutons
/// d'une prise).
async fn action(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let demande = corps::objet(&entetes, corps, corps::LIMITE).await?;
    if chat_occupe(&etat) {
        return Err(Probleme::new(Code::ReponseEnCoursAttendre).into());
    }
    let conversation = demande
        .get("conversationId")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let studio = demande.get("studio") == Some(&Value::Bool(true)) || conversation == moodix_store::prises::STUDIO_ID;
    let estimation = studio && demande.get("estimate") == Some(&Value::Bool(true));
    if !estimation
        && !conversation.is_empty()
        && let Some(projet) = demande.get("project")
    {
        let projet = projet
            .as_str()
            .filter(|p| moodix_store::js::projet_valide(p))
            .unwrap_or(moodix_store::projets::INBOX);
        etat.session.nommer_projet(&conversation, projet);
    }
    let nom = demande
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let permis = if studio {
        moodix_agent::passages::studio::STUDIO_VERBES.contains(&nom.as_str())
    } else {
        nom == "upscale" || nom == "interpolate"
    };
    if !permis {
        return Err(Probleme::new(Code::ActionInconnue).into());
    }
    if demande.contains_key("styles") && !studio {
        return Err(Probleme::new(Code::ActionInvalide).into());
    }
    let Some(arguments) = demande.get("arguments").and_then(Value::as_object).cloned() else {
        return Err(Probleme::new(Code::ActionInvalide).into());
    };
    let appel = appel_a_la_main(&nom, &Value::Object(arguments));
    let proposee = etat
        .createur
        .proposer(
            &[appel],
            moodix_create::demande::Contexte {
                conversation,
                tour: uuid::Uuid::new_v4().to_string(),
                styles: demande.get("styles").cloned(),
                a_la_main: true,
                versions: demande
                    .get("versions")
                    .and_then(Value::as_str)
                    .filter(|_| studio)
                    .map(str::to_string),
                ..moodix_create::demande::Contexte::default()
            },
        )
        .await?;
    let taillee = match demande.get("size") {
        Some(taille) if studio => etat.createur.a_la_taille(proposee, taille).await,
        Some(_) | None => proposee,
    };
    if estimation {
        return ok(&etat.createur.prevue(&etat.distant, &taillee).await);
    }
    ok(&taillee)
}

/// `POST /api/tools/execute` : « Générer ». Avec `trace` (`studio`, `bobine`), le serveur écrit lui-même la création dans
/// sa conversation quand elle finit, réussie ou ratée.
async fn executer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let demande = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let id = demande
        .get("requestId")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let permission = demande.get("permission").and_then(Value::as_str).map(str::to_string);
    let jeton = demande.get("approvalToken").and_then(Value::as_str).map(str::to_string);
    let tab = onglet(&entetes);
    let trace = super::traces::preparer(&etat, demande.get("trace"), &id).await?;
    if etat.distant.proposition(&id).is_some() {
        let vue = etat
            .createur
            .generer_dans_le_cloud(
                &etat.distant,
                Generer {
                    requete: id,
                    permission,
                    jeton,
                    accord: demande.get("cloudAgreement").cloned(),
                    onglet: tab,
                    tour_plein: false,
                },
            )
            .await?;
        super::traces::commencer(&etat, trace, &vue).await;
        return Ok(json(StatusCode::ACCEPTED, &vue));
    }
    let mut vue = etat
        .createur
        .accepter(Acceptation {
            id,
            permission,
            jeton,
            studio: demande.get("studio") == Some(&Value::Bool(true)),
            onglet: tab,
            bobine: demande.get("bobine").cloned(),
        })
        .await?;
    super::traces::commencer(&etat, trace, &vue).await;
    if let Some(fiche) = vue.get("record").cloned() {
        vue["record"] = vue_de_prise(&etat, &fiche).await;
    }
    Ok(json(StatusCode::ACCEPTED, &vue))
}

/// `POST /api/tools/cancel` : une proposition refusée, ou la création arrêtée.
async fn arreter(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let demande = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let lu = |cle: &str| demande.get(cle);
    let invalide = |v: Option<&Value>| v.is_some_and(|v| !v.as_str().is_some_and(est_uuid));
    if (lu("requestId").is_none() && lu("jobId").is_none()) || invalide(lu("requestId")) || invalide(lu("jobId")) {
        return Err(Probleme::new(Code::IdentifiantGenerationRequis).into());
    }
    let requete = lu("requestId").and_then(Value::as_str);
    let travail = lu("jobId").and_then(Value::as_str);
    // Une création du Chat revenue, quittée encore : ce que l'utilisateur vient d'y changer reste.
    if let (Some(id), None) = (requete, travail)
        && let Some((conversation, proposee)) = super::a_reprendre::montree(&etat, id)
    {
        super::a_reprendre::garder(&etat, &conversation, &proposee).await;
    }
    // Une proposition cloud refusée part ; la création cloud ne s'arrête que visée elle-même (une vidéo partie est
    // payée : un « Annuler » d'une autre carte ne la perd pas).
    if let (Some(id), None) = (requete, travail)
        && etat.distant.refuser(id)
    {
        let cloud = etat.distant.travail();
        let en_cours = cloud
            .as_ref()
            .is_some_and(|t| !matches!(t["state"].as_str(), Some("done" | "error" | "cancelled")));
        return ok(&if en_cours {
            cloud
        } else {
            etat.createur.etat_dit(false).or(cloud)
        }
        .unwrap_or(Value::Null));
    }
    if etat.distant.arreter(requete, travail) {
        return ok(&etat.distant.travail().unwrap_or(Value::Null));
    }
    let vue = etat.createur.arreter(requete, travail)?;
    ok(&vue.unwrap_or(Value::Null))
}

/// `POST /api/tools/revise` : les changements de l'utilisateur sur une proposition.
async fn reviser(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let demande = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let id = demande.get("requestId").and_then(Value::as_str).unwrap_or_default();
    let changements = demande
        .get("edits")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    let revue = match etat.distant.reviser(id, &changements) {
        Some(revue) => revue?,
        None => etat.createur.reviser(&Value::Object(demande)).await?,
    };
    // Le tour qui l'attend garde celle-ci : relue, relancée ou partie seule, elle est telle que l'utilisateur la voit.
    etat.boucle().revue(&revue).await;
    ok(&revue)
}

/// Une création ratée relue dans sa conversation, que le créateur ne connaît plus (Moodix relancé depuis) : son appel
/// gardé, proposé de nouveau. L'appel est celui du modèle, sans ce que l'utilisateur avait changé sur la proposition :
/// elle attend donc toujours « Générer », ses réglages sous les yeux (`reproposed`).
async fn reproposer(etat: &Etat, conversation: &str, appel: &str) -> Result<Value, Probleme> {
    let id = conversation.to_string();
    let messages = etat
        .base
        .faire(move |connexion| moodix_store::conversations::messages_de(connexion, &id))
        .await?;
    let garde = messages.iter().enumerate().find_map(|(rang, message)| {
        message
            .get("tool_calls")
            .and_then(Value::as_array)?
            .iter()
            .find(|a| a.get("id").and_then(Value::as_str) == Some(appel))
            .map(|a| (rang, a.clone()))
    });
    let Some((rang, garde)) = garde else {
        return Err(Probleme::new(Code::NePeutPlusEtreRelancee));
    };
    let nom = garde
        .pointer("/function/name")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let mut arguments = garde
        .pointer("/function/arguments")
        .and_then(Value::as_str)
        .and_then(moodix_agent::json::lire)
        .unwrap_or(Value::Null);
    // Une image d'une série : refaite seule, comme « Relancer » le fait.
    if let Some(arguments) = arguments.as_object_mut() {
        arguments.shift_remove("series");
    }
    let mut proposee = etat
        .createur
        .proposer(
            &[appel_a_la_main(nom, &arguments)],
            moodix_create::demande::Contexte {
                conversation: conversation.to_string(),
                tour: uuid::Uuid::new_v4().to_string(),
                messages: moodix_agent::transcription::messages_de_la_page(&messages[..rang], None, false, ""),
                ..moodix_create::demande::Contexte::default()
            },
        )
        .await?;
    let demande = proposee
        .get("requestId")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    etat.createur.retenir(&demande);
    proposee["autoAllow"] = json!(false);
    proposee["reproposed"] = json!(true);
    Ok(proposee)
}

/// `POST /api/tools/again` : « Relancer » une création qui a échoué, par sa proposition (`requestId`), ou par son appel
/// dans sa conversation (`conversationId`, `callId`) quand la page la relit. `edit` : vrai, elle attend « Générer » ;
/// des changements (celui de `refaire`), ils y sont faits d'abord. `remplace` : la création du Chat telle qu'elle était,
/// avec ses réglages, qu'elle ait été refusée, arrêtée ou ratée ; son résultat prendra la place de l'ancien
/// (`a_reprendre.rs`).
async fn relancer(etat: State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let pour = etat.0.clone();
    match relancer_ici(etat, entetes, corps).await {
        Err(crate::reponse::Erreur(probleme)) => Err(match vraie_raison(&pour, &probleme.texte()).await {
            Some(raison) => Probleme::new(Code::BoucleDit).avec("message", raison).statut(400),
            None => probleme,
        }
        .into()),
        rendue => rendue,
    }
}

/// Aucun workflow pour une création, sur un ordinateur qui n'en fait aucune (sans carte NVIDIA, un Mac) : c'est cela qui
/// se dit.
async fn vraie_raison(etat: &Etat, dit: &str) -> Option<String> {
    if !sans_workflow(dit) {
        return None;
    }
    let workflows = super::catalogue::liste_actuelle(etat).await.unwrap_or_default();
    raison_d_ici(&workflows, &etat.catalogue.familles)
}

fn dit_de(rendue: &Value) -> &str {
    rendue.get("message").and_then(Value::as_str).unwrap_or_default()
}

fn sans_workflow(dit: &str) -> bool {
    let phrase = Probleme::new(Code::AucunWorkflowPourCesEntrees)
        .avec("nom", "\u{0}")
        .texte();
    phrase
        .split('\u{0}')
        .next()
        .is_some_and(|debut| !debut.is_empty() && dit.starts_with(debut))
}

fn raison_d_ici(workflows: &[Value], familles: &moodix_models::familles::Familles) -> Option<String> {
    Catalogue { workflows, familles }.impossible_ici().map(str::to_string)
}

async fn relancer_ici(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let demande = corps::objet(&entetes, corps, corps::LIMITE).await?;
    if chat_occupe(&etat) {
        return Err(Probleme::new(Code::ReponseEnCoursAttendre).into());
    }
    let dit = |cle: &str| demande.get(cle).and_then(Value::as_str).unwrap_or_default();
    let changements = demande.get("edit").filter(|edit| edit.is_object());
    let modifier = changements.is_some() || demande.get("edit") == Some(&Value::Bool(true));
    let (conversation, appel) = (dit("conversationId"), dit("callId"));
    let rendue = if demande.get("remplace") == Some(&Value::Bool(true)) {
        if !est_uuid(conversation) {
            return Err(Probleme::new(Code::NePeutPlusEtreRelancee).into());
        }
        super::a_reprendre::reproposer(&etat, conversation, appel).await?
    } else if appel.is_empty() {
        etat.createur.relancer(dit("requestId"), modifier).await?
    } else if !est_uuid(conversation) {
        return Err(Probleme::new(Code::NePeutPlusEtreRelancee).into());
    } else {
        match etat.createur.relancer_l_appel(conversation, appel, modifier).await {
            Err(probleme) if probleme.code == Code::NePeutPlusEtreRelancee => {
                reproposer(&etat, conversation, appel).await?
            }
            rendue => rendue?,
        }
    };
    let mut rendue = rendue;
    if let Some(raison) = vraie_raison(&etat, dit_de(&rendue)).await {
        rendue["message"] = json!(raison);
    }
    // Sans proposition (un modèle à télécharger d'abord) : rien à changer encore.
    let Some(changements) = changements.filter(|_| rendue.get("requestId").is_some_and(Value::is_string)) else {
        return ok(&rendue);
    };
    let revision = json!({
        "requestId": rendue.get("requestId"),
        "approvalToken": rendue.get("approvalToken"),
        "edits": changements,
    });
    let requete = rendue.get("requestId").and_then(Value::as_str).unwrap_or_default();
    let mut revue = match etat
        .distant
        .reviser(requete, changements.as_object().unwrap_or(&Map::new()))
    {
        Some(revue) => revue?,
        None => etat.createur.reviser(&revision).await?,
    };
    for cle in ["reproposed", "remplace"] {
        if let Some(valeur) = rendue.get(cle) {
            revue[cle] = valeur.clone();
        }
    }
    ok(&revue)
}

/// `POST /api/tools/series` : l'image suivante d'une série, ou sa fin (`end`).
async fn serie(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let demande = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let id = demande
        .get("series")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    if demande.get("end") == Some(&Value::Bool(true)) {
        return ok(&etat.createur.finir_serie(&id).await);
    }
    if etat.createur.active() {
        return Err(Probleme::new(Code::GenerationDejaEnCours).into());
    }
    ok(&etat.createur.suivante(&id).await?)
}

/// `POST /api/tools/remake` : « Refaire » d'une prise. Une création se fait déjà : la file la mettra à la suite.
async fn refaire(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let demande = corps::objet(&entetes, corps, corps::LIMITE).await?;
    if chat_occupe(&etat) {
        return Err(Probleme::new(Code::MoodixRepondAttendre).into());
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
    if !est_uuid(&conversation) || !est_uuid(&id) {
        return Err(Probleme::new(Code::PriseInvalide).into());
    }
    if let Some(projet) = demande.get("project") {
        let projet = projet
            .as_str()
            .filter(|p| moodix_store::js::projet_valide(p))
            .unwrap_or(moodix_store::projets::INBOX);
        etat.session.nommer_projet(&conversation, projet);
    }
    ok(&etat.createur.refaire(&conversation, &id, rang).await?)
}

/// `POST /api/tools/recover` : la carte rendue de nouveau après une libération ratée.
async fn reprendre_la_carte(State(etat): State<Etat>) -> Resultat {
    ok(&etat.createur.reprendre_la_carte().await?)
}

/// `POST /api/tools/leave` : l'onglet qui a lancé la création se ferme ou se recharge.
async fn partir(State(etat): State<Etat>, entetes: HeaderMap) -> Resultat {
    etat.createur.parti(&onglet(&entetes));
    ok(&json!({ "left": true }))
}

/// `POST /api/auto-launch` (`{fournisseur?, niveau}`) : ce que Moodix AI fait d'une création avant de la lancer (les
/// Autorisations, onglet Création ; « Lancer directement » du bloc Compris) : `demander` ou `tout-autoriser`. Seul cet
/// ordinateur (`local`) se règle : une création cloud est payante, elle demande toujours.
async fn regler_le_niveau(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let demande = corps::objet(&entetes, corps, corps::LIMITE).await?;
    let local = demande.get("fournisseur").is_none_or(|f| f == "local");
    let Some(niveau) = demande
        .get("niveau")
        .and_then(Value::as_str)
        .and_then(Niveau::depuis)
        .filter(|_| local)
    else {
        return Err(Probleme::new(Code::ReglageInvalide).into());
    };
    if etat
        .file
        .en_cours()
        .iter()
        .any(|(genre, _)| matches!(genre, Genre::ChoixFichier))
    {
        return Err(Probleme::new(Code::OperationEnCours).into());
    }
    let mut reglages_generation = etat.createur.reglages().await;
    reglages_generation.niveaux_creation.local = niveau;
    super::catalogue::garder_les_reglages(
        &etat,
        &serde_json::to_value(&reglages_generation).map_err(Probleme::interne)?,
    )
    .await?;
    let lus = reglages::lire(&etat.base, Cle::Generation).await?;
    ok(&json!({ "generation": super::catalogue::config(lus.as_ref()) }))
}

#[cfg(test)]
mod essais_d_ici {
    use super::*;

    #[test]
    fn sans_carte_relancer_dit_la_carte_qui_manque() {
        let refus = Probleme::new(Code::AucunWorkflowPourCesEntrees)
            .avec("nom", "create_image")
            .avec("raisons", "Aucun workflow actif.");
        assert!(sans_workflow(&refus.texte()));
        assert!(!sans_workflow(&Probleme::new(Code::NePeutPlusEtreRelancee).texte()));
        let familles = moodix_models::familles::lire(
            &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../runner/families"),
        )
        .unwrap();
        let raison = Probleme::new(Code::CreationLocaleSansNvidia).texte();
        let absent =
            json!({ "builtin": true, "ready": false, "unavailableKind": "hardware", "unavailableReason": raison });
        assert_eq!(raison_d_ici(std::slice::from_ref(&absent), &familles), Some(raison));
        assert_eq!(
            raison_d_ici(&[absent, json!({ "builtin": true, "ready": true })], &familles),
            None
        );
    }
}
