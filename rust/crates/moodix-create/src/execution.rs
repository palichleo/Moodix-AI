//! Accepter, lancer, suivre, arrêter et ranger une création (`execute`, `run`, `#prepareJob`, `#stageReferences`,
//! `#saveRecord`, `#handBackGpu`, `cancel`, `recover`, `status`, `preview`, `again`, `remake`, `hold`, `sized`,
//! `foreseen`, `attachGuide`, `yieldGpu`, `#keep` de lib/tool-runtime.mjs, `client()` et `ownJob` de
//! lib/generation-service.mjs).

use std::path::{Path, PathBuf};
use std::time::Instant;

use moodix_core::file::{Acces, Demande, Genre, Lieu, Place, Politique, Refus};
use moodix_core::{Annulation, Code, Probleme};
use moodix_store::en_cours::{self, EnCours};
use moodix_store::js::est_uuid;
use moodix_store::prises;
use serde_json::{Map, Value, json};
use tokio::sync::mpsc;

use crate::Media;
use crate::createur::Createur;
use crate::demande::{Contexte, appel_neuf};
use crate::durees::{Durees, Horloge};
use crate::proposition::{self, Depart, Maquette, Proposition, Vie};
use crate::reglages::{Niveau, ReglagesGeneration};
use crate::travail::{Apercu, EtatTravail, Travail};

/// Le délai donné au moteur pour rendre la carte, compté dès qu'il en a le tour (`RELEASE_TIMEOUT_MS`).
pub const DELAI_DE_LIBERATION: std::time::Duration = std::time::Duration::from_secs(90);
/// Les fichiers qu'une création écrit avant de les mettre à leur place (runner/media.py, runner/video/).
const FINS_TEMPORAIRES: [&str; 7] = [
    ".tmp.mp4",
    ".tmp.wav",
    ".tmp.mux.mp4",
    ".mux.mp4",
    ".png.tmp",
    ".wav.tmp",
    ".glb.tmp",
];
/// Les types d'un original copié pour le moteur, et leur extension (`STAGED_TYPES`).
const COPIES: [(&str, &str); 6] = [
    ("video/mp4", ".mp4"),
    ("video/webm", ".webm"),
    ("image/png", ".png"),
    ("image/jpeg", ".jpg"),
    ("image/webp", ".webp"),
    ("audio/wav", ".wav"),
];

/// Si une création de cet ordinateur part sans rien demander (`runsByItself`) : « Tout autoriser », quel que soit ce
/// qu'elle fait. Une création cloud ne passe pas par ici : elle demande toujours.
pub fn part_seule(reglages: &ReglagesGeneration) -> bool {
    reglages.niveaux_creation.local == Niveau::ToutAutoriser
}

/// Ce qui reste d'une création qui n'est pas allée au bout, sous son nom (`leftTemporaries`).
pub fn effacer_les_temporaires(sorties: &Path, nom: &str) {
    if nom.is_empty() || nom.contains(['/', '\\']) || nom.contains("..") {
        return;
    }
    for fin in FINS_TEMPORAIRES {
        let _ = std::fs::remove_file(sorties.join(format!("{nom}{fin}")));
    }
}

/// Les images jointes au Chat d'où une prise est partie, rendues à « Refaire » comme le message qui les portait : celles
/// gardées en original (`attachment` de sa fiche) à leur rang (`image`), lues dans le dossier de sa conversation. Sans
/// elles, ses arguments nommaient une image d'un message que « Refaire » n'a pas, et la prise ne se refaisait jamais
/// (« La référence demandée par le modèle est introuvable. »). Une image dont seule la copie du modèle a servi n'est
/// pas gardée : elle reste introuvable.
fn images_jointes_de(fiche: &Map<String, Value>) -> Vec<Value> {
    const AU_PLUS: usize = 64;
    let vide = || json!({ "type": "image_url", "image_url": { "url": "" } });
    let mut parties: Vec<Value> = Vec::new();
    let references = fiche
        .get("parameters")
        .and_then(|p| p.get("references"))
        .and_then(Value::as_array);
    for reference in references.into_iter().flatten() {
        let rang = moodix_agent::valeur::entier(reference.get("image"))
            .and_then(|r| usize::try_from(r).ok())
            .filter(|r| *r < AU_PLUS);
        let piece = reference
            .get("attachment")
            .and_then(Value::as_str)
            .filter(|p| crate::entrees::piece_d_origine(p));
        let (Some(rang), Some(piece)) = (rang, piece) else {
            continue;
        };
        if parties.len() <= rang {
            parties.resize_with(rang + 1, vide);
        }
        parties[rang] = json!({ "type": "image_url", "image_url": { "url": "" }, "file": piece });
    }
    if parties.is_empty() {
        return Vec::new();
    }
    vec![json!({ "role": "user", "content": parties })]
}

/// Une proposition déjà montrée, telle que la file la garde.
#[derive(Debug, Clone)]
pub struct PourLaFile {
    /// Son appel, ce que l'utilisateur y a changé, et la proposition elle-même tant qu'elle est là.
    pub demande: Value,
    pub media: String,
    pub modele: String,
    pub prompt: String,
}

/// Ce que la page demande en acceptant une proposition (`execute`).
#[derive(Debug, Clone, Default)]
pub struct Acceptation {
    pub id: String,
    /// `once` (« Générer »), `always` (une image, « Toujours »), `auto` (partie seule) ; rien : une image demandée
    /// sans un mot, comme avant.
    pub permission: Option<String>,
    pub jeton: Option<String>,
    pub studio: bool,
    pub onglet: String,
    pub bobine: Option<Value>,
}

impl Createur {
    /// Une horloge en millisecondes qui ne recule jamais.
    fn horloge(reference: Option<Vec<crate::durees::Marque>>) -> Horloge {
        let depart = Instant::now();
        Horloge::new(reference, Box::new(move || depart.elapsed().as_secs_f64() * 1000.0))
    }

    async fn durees(&self) -> Durees {
        Durees::lire(
            moodix_store::reglages::lire(&self.options().base, moodix_store::reglages::Cle::DureesGeneration)
                .await
                .ok()
                .flatten()
                .as_ref(),
        )
    }

    /// Accepte une proposition (`execute`) : sa place prise dans la file, ses entrées copiées pour le moteur et
    /// vérifiées sans la carte, puis la création part en tâche de fond. Rend l'état de la création.
    ///
    /// Le tout dans une tâche à part : une demande que la page lâche (rechargée, fermée) est abandonnée par le serveur
    /// HTTP, et sa future avec elle. Coupée pendant la vérification du moteur, la création restait « checking » en
    /// tenant la carte pour toujours ; elle va au bout, comme avant.
    pub async fn accepter(&self, acceptation: Acceptation) -> Result<Value, Probleme> {
        let createur = self.clone();
        tokio::spawn(async move { createur.accepter_jusqu_au_bout(acceptation).await })
            .await
            .map_err(Probleme::interne)?
    }

    /// `accepter`, pour qui la suit ensuite jusqu'à sa fin : arrêtée (ou Moodix fermé) pendant que le moteur démarrait ou la
    /// vérifiait, elle est partie puis arrêtée, comme une autre ; ce n'est pas un échec.
    pub async fn accepter_et_suivre(&self, acceptation: Acceptation) -> Result<Value, Probleme> {
        let id = acceptation.id.clone();
        self.accepter(acceptation).await.or_else(|probleme| {
            let arretee = probleme.code != Code::AppelExpire
                && self
                    .etat()
                    .travail
                    .as_ref()
                    .is_some_and(|t| t.proposition == id && t.etat == EtatTravail::Arretee);
            arretee.then(|| self.etat_dit(false)).flatten().ok_or(probleme)
        })
    }

    async fn accepter_jusqu_au_bout(&self, acceptation: Acceptation) -> Result<Value, Probleme> {
        self.ouvert()?;
        if self.active() {
            return Err(Probleme::new(Code::OperationGpuEnCours));
        }
        let proposition = {
            let mut etat = self.etat();
            match etat.proposition(&acceptation.id) {
                Some(p) if p.vivante(Instant::now()) => p.clone(),
                Some(_) | None => return Err(Probleme::new(Code::AppelExpire)),
            }
        };
        let reglages = self.reglages().await;
        if !reglages.enabled {
            return Err(Probleme::new(Code::GenerationLocaleDesactivee));
        }
        let permission = acceptation.permission.as_deref();
        let seule = permission == Some("auto") || (permission.is_none() && proposition.media == Media::Image);
        let cliquee = permission == Some("once") || (permission == Some("always") && proposition.media == Media::Image);
        let donnee = if seule {
            match proposition.depart {
                Depart::Suit => true,
                Depart::Seule => part_seule(&reglages),
                Depart::ParClic | Depart::Retenue => false,
            }
        } else {
            cliquee
        };
        let jeton_juste = acceptation.jeton.as_deref() == Some(proposition.jeton.as_str());
        let avec_jeton = proposition.media != Media::Image || permission == Some("auto");
        if seule && !donnee && proposition.depart == Depart::Seule && jeton_juste {
            self.retenir(&acceptation.id);
            return Err(
                Probleme::new(Code::ReglageChangeAttendGenerer).drapeaux(moodix_core::erreur::Drapeaux {
                    retenue: true,
                    ..Default::default()
                }),
            );
        }
        if proposition.media != Media::Image && (!donnee || !jeton_juste) {
            let quoi = match proposition.media {
                Media::Video => "vidéo",
                Media::Objet => "objet 3D",
                Media::Audio | Media::Image => "son",
            };
            return Err(Probleme::new(Code::ConfirmationExplicite).avec("quoi", quoi));
        }
        if !donnee || (avec_jeton && !jeton_juste) {
            return Err(Probleme::new(Code::AutorisationNecessaire));
        }
        if self.etat().tours_de(&proposition.tour) >= reglages.max_iterations {
            return Err(Probleme::new(Code::LimiteGenerations));
        }
        if proposition.maquette == Some(Maquette::Demandee) {
            return Err(Probleme::new(Code::MaquettePasPrete));
        }
        let choisie = self.monde().moteur().choisir(proposition.besoin()).await;
        let demande = Demande::new(
            Genre::Creation,
            &[
                (Lieu::Carte(choisie.rang), Acces::Seul),
                (Lieu::MoteurCreation, Acces::Seul),
            ],
            true,
        );
        // La dictée ou la voix qui se charge sur la carte : la création attend la fin de ce chargement (quelques
        // secondes), puis les fait partir comme avant (`ceder`). Tout autre travail sur la carte la refuse.
        let carte = Lieu::Carte(choisie.rang);
        let chargement = self.options().file.vue().iter().any(|vue| {
            matches!(
                vue.genre,
                moodix_core::file::Genre::Dictee | moodix_core::file::Genre::Voix
            ) && vue.lieux.contains(&carte)
        });
        let politique = if chargement {
            Politique::Attendre
        } else {
            Politique::SiLibre
        };
        let place = self
            .options()
            .file
            .prendre(demande, politique)
            .await
            .map_err(|refus| match refus {
                Refus::Fermee => Probleme::new(Code::ApplicationFermeture),
                Refus::Occupe { .. } | Refus::Annule => Probleme::new(Code::OperationGpuEnCours),
            })?;
        self.monde().moteur().prendre(choisie);
        // Lâchée à la fin de la création, carte rendue ou non : attendre « Reprendre » ne tient pas l'ordinateur éveillé.
        let eveil = self.options().eveil.garder();
        let familles = self.monde().familles();
        let mut proposition = {
            let mut etat = self.etat();
            let Some(mut proposition) = etat.retirer(&acceptation.id) else {
                return Err(Probleme::new(Code::AppelExpire));
            };
            if let Some(serie) = &proposition.serie
                && let Some(s) = etat.series.iter_mut().find(|s| s.id == serie.serie)
            {
                s.convenue = true;
            }
            if acceptation.studio {
                proposition.studio = true;
                proposition.bobine = prises::place_en_bobine(acceptation.bobine.as_ref());
            }
            etat.garder_faite(proposition.clone());
            etat.garde_numero += 1;
            etat.du_numero += 1;
            let vue = proposition::vue_suivie(&proposition, self.monde(), &familles);
            let annulation = place.annulation().clone();
            etat.travail = Some(Travail {
                id: uuid::Uuid::new_v4().to_string(),
                proposition: proposition.id.clone(),
                etat: EtatTravail::Verification,
                progression: "Vérification du moteur de génération…".into(),
                phase: crate::etapes::Phase::default(),
                erreur: None,
                refaire: None,
                erreur_de_creation: String::new(),
                fiche: None,
                avertissement: None,
                horloge: None,
                cle_des_durees: None,
                apercu: None,
                conversation: proposition.conversation.clone(),
                media: proposition.media,
                nom_du_workflow: proposition.workflow.nom().to_string(),
                id_d_appel: proposition.id_d_appel().map(str::to_string),
                studio: proposition.studio,
                serie: proposition.serie.as_ref().map(|s| s.serie.clone()),
                onglet: (!acceptation.onglet.is_empty()).then(|| acceptation.onglet.chars().take(64).collect()),
                onglet_vu: Some(Instant::now()),
                debut: Instant::now(),
                fin: None,
                vue: Some(vue),
                annulation,
                part_a_l_arret: None,
                place: Some(place),
                place_de_la_plus_grande: None,
                bloque: false,
                chat_reste: false,
            });
            proposition
        };
        match self
            .preparer_le_travail(&mut proposition, permission == Some("always"), &reglages)
            .await
        {
            Ok(travail) => {
                {
                    let mut etat = self.etat();
                    etat.compter_tour(&proposition.tour);
                    let du = etat.du.is_some();
                    if let Some(t) = etat.travail.as_mut() {
                        t.etat = EtatTravail::Liberation;
                        t.progression = if !self.monde().chat().local() || du || self.monde().chat().a_part() {
                            "Préparation de la génération…".into()
                        } else {
                            "Libération du modèle et du projecteur…".into()
                        };
                        t.marquer("unloading");
                    }
                }
                let ids: Vec<String> = proposition
                    .entrees
                    .iter()
                    .filter_map(|e| e.get("resource_id").and_then(Value::as_str).map(str::to_string))
                    .collect();
                if !ids.is_empty() {
                    let base = self.options().base.clone();
                    tokio::spawn(async move {
                        let _ = moodix_store::references::utiliser(&base, &ids).await;
                    });
                }
                let createur = self.clone();
                tokio::spawn(async move {
                    let _eveil = eveil;
                    createur.creer(proposition, travail).await;
                });
                Ok(self.etat_dit(false).unwrap_or(Value::Null))
            }
            Err(probleme) => {
                self.liberer_les_copies().await;
                let mut etat = self.etat();
                if let Some(t) = etat.travail.as_mut() {
                    t.fin.get_or_insert_with(Instant::now);
                    let arretee = t.annulation.est_annulee();
                    t.etat = if arretee {
                        EtatTravail::Arretee
                    } else {
                        EtatTravail::Echouee
                    };
                    t.erreur = Some(if arretee {
                        "Génération arrêtée.".into()
                    } else {
                        probleme.texte()
                    });
                    t.rendre_la_place();
                }
                if etat.gardee {
                    etat.garde_numero += 1;
                    drop(etat);
                    self.armer_la_garde();
                } else if let Some(du) = etat.du.clone() {
                    drop(etat);
                    self.devoir(&du);
                }
                Err(probleme)
            }
        }
    }

    /// Tout ce qui se vérifie avant la carte : l'empreinte du workflow, les références, le moteur prêt et libre, les
    /// entrées copiées pour lui, sa vérification (`preflight`). Rend le travail que le moteur recevra.
    async fn preparer_le_travail(
        &self,
        proposition: &mut Proposition,
        toujours: bool,
        reglages: &ReglagesGeneration,
    ) -> Result<Value, Probleme> {
        let arret = self
            .etat()
            .travail
            .as_ref()
            .map(|t| t.annulation.clone())
            .unwrap_or_default();
        let lu = self
            .monde()
            .lire_workflow(proposition.workflow.id().to_string())
            .await?;
        if lu.empreinte() != proposition.empreinte {
            return Err(Probleme::new(Code::WorkflowModifieAutorisation));
        }
        let parametres = proposition.parametres();
        let mut cle = crate::durees::cle(proposition.workflow.id(), &parametres, proposition.entrees.len());
        // Sur une autre carte que la plus grande, elle n'a pas les mêmes temps.
        if self.monde().moteur().plus_grande().is_some() {
            cle.push_str("|autre-carte");
        }
        let reference = self.durees().await.reference(&cle);
        {
            let mut etat = self.etat();
            if let Some(t) = etat.travail.as_mut() {
                t.cle_des_durees = Some(cle);
                t.horloge = Some(Self::horloge(reference));
            }
        }
        let depart = Instant::now();
        self.verifier_les_references(proposition).await?;
        let pret = self.monde().moteur().pret(&arret).await?;
        tracing::debug!("création : moteur prêt en {} ms", depart.elapsed().as_millis());
        if !pret {
            return Err(Probleme::new(Code::MoteurExecuteDeja));
        }
        if arret.est_annulee() {
            return Err(Probleme::new(Code::GenerationArretee));
        }
        let travail = self.travail_du_moteur(proposition, &arret).await?;
        tracing::debug!("création : entrées copiées à {} ms", depart.elapsed().as_millis());
        if let Err(probleme) = self.monde().moteur().verifier(travail.clone(), arret.clone()).await {
            if !self.passer_sur_la_plus_grande(&probleme, &arret).await? {
                return Err(probleme);
            }
            self.monde().moteur().pret(&arret).await?;
            self.monde().moteur().verifier(travail.clone(), arret.clone()).await?;
        }
        tracing::debug!(
            "création : vérifiée par le moteur à {} ms",
            depart.elapsed().as_millis()
        );
        if arret.est_annulee() {
            return Err(Probleme::new(Code::GenerationArretee));
        }
        if toujours {
            let mut nouveaux = reglages.clone();
            // « Toujours autoriser » : la Création locale passe à « Tout autoriser ».
            nouveaux.niveaux_creation.local = Niveau::ToutAutoriser;
            self.garder_reglages(&nouveaux).await?;
        }
        // Arrêtée pendant que « Toujours » se gardait : rien ne part, le modèle de chat reste.
        if arret.est_annulee() {
            return Err(Probleme::new(Code::GenerationArretee));
        }
        Ok(travail)
    }

    /// Les références d'une proposition sont toujours là et actives (`#checkResources`).
    async fn verifier_les_references(&self, proposition: &Proposition) -> Result<(), Probleme> {
        let mut vues: Vec<&str> = Vec::new();
        for id in proposition
            .entrees
            .iter()
            .filter_map(|e| e.get("resource_id").and_then(Value::as_str))
        {
            if !vues.contains(&id) {
                moodix_store::references::active(&self.options().base, id).await?;
                vues.push(id);
            }
        }
        Ok(())
    }

    /// Le dossier des copies données au moteur (`runner-input`).
    fn dossier_des_copies(&self) -> PathBuf {
        self.options().donnees.join("runner-input")
    }

    /// Le travail accepté, ses entrées copiées là où le moteur les lit (`#prepareJob`, `#stageReferences`) et
    /// tel que le moteur le lit (`ownJob`).
    async fn travail_du_moteur(&self, proposition: &mut Proposition, arret: &Annulation) -> Result<Value, Probleme> {
        let dossier = self.dossier_des_copies();
        let mut copies: Map<String, Value> = Map::new();
        let mut envoyees: Vec<(String, String)> = Vec::new();
        for entree in &proposition.entrees {
            if arret.est_annulee() {
                return Err(Probleme::new(Code::GenerationArretee));
            }
            let place = moodix_agent::valeur::dit(entree.get("input"));
            if entree.get("original") == Some(&Value::Bool(true)) {
                let fichier = self.fichier(entree, &proposition.conversation).await?;
                let extension = COPIES.iter().find(|(m, _)| *m == fichier.mime).map(|(_, e)| *e);
                let taille = std::fs::metadata(&fichier.chemin).map(|m| m.len()).unwrap_or(u64::MAX);
                let plafond = if fichier.mime.starts_with("video/") { 512 } else { 64 } * 1024 * 1024;
                let Some(extension) = extension.filter(|_| taille <= plafond) else {
                    return Err(Probleme::new(Code::FichierSourceInvalide));
                };
                let cible = dossier.join(format!("{}{extension}", uuid::Uuid::new_v4()));
                let (de, vers) = (fichier.chemin.clone(), cible.clone());
                tokio::task::spawn_blocking(move || -> std::io::Result<()> {
                    std::fs::create_dir_all(vers.parent().unwrap_or(Path::new(".")))?;
                    std::fs::copy(de, &vers)?;
                    Ok(())
                })
                .await
                .map_err(Probleme::interne)?
                .map_err(Probleme::interne)?;
                copies.insert(place, json!({ "path": cible.to_string_lossy() }));
                continue;
            }
            let url = entree
                .get("url")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            if let Some((_, chemin)) = envoyees.iter().find(|(u, _)| *u == url) {
                copies.insert(place, json!({ "path": chemin }));
                continue;
            }
            let png = url.starts_with("data:image/png");
            let contenu = url.split(',').nth(1).unwrap_or_default();
            use base64::Engine as _;
            let octets = base64::engine::general_purpose::STANDARD
                .decode(contenu)
                .map_err(|_| Probleme::new(Code::ReferencePrepareeInvalide))?;
            if octets.len() > 5 * 1024 * 1024 {
                return Err(Probleme::new(Code::ReferencePrepareeInvalide));
            }
            let cible = dossier.join(format!("{}{}", uuid::Uuid::new_v4(), if png { ".png" } else { ".jpg" }));
            let vers = cible.clone();
            tokio::task::spawn_blocking(move || -> std::io::Result<()> {
                std::fs::create_dir_all(vers.parent().unwrap_or(Path::new(".")))?;
                std::fs::write(&vers, octets)
            })
            .await
            .map_err(Probleme::interne)?
            .map_err(Probleme::interne)?;
            let chemin = cible.to_string_lossy().into_owned();
            envoyees.push((url, chemin.clone()));
            copies.insert(place, json!({ "path": chemin }));
        }
        let mut travail = proposition.travail.as_object().cloned().unwrap_or_default();
        if !proposition.styles.is_empty() {
            travail.insert("styles".into(), Value::Array(proposition.styles.clone()));
        }
        if let Some(parametres) = travail.get_mut("parameters").and_then(Value::as_object_mut) {
            if !proposition.distribution.is_empty()
                && let Some(prompt) = parametres.get("prompt").and_then(Value::as_str)
            {
                let avec = crate::distribution::avec_distribution(prompt, &proposition.distribution);
                parametres.insert("prompt".into(), json!(avec));
            }
            if let Some(camera) = &proposition.camera {
                let prompt = parametres
                    .get("prompt")
                    .map(|p| moodix_agent::valeur::dit(Some(p)))
                    .unwrap_or_default();
                parametres.insert(
                    "prompt".into(),
                    json!(moodix_agent::camera::avec_camera(&prompt, camera)),
                );
            }
            // La caméra d'un clip filmé de nouveau : ses poses et le point autour duquel elle tourne, lus par le moteur.
            if let Some(refilm) = &proposition.refilm
                && let Value::Object(poses) =
                    moodix_agent::passages::refilm::parametres(&refilm.camera, Some(&refilm.clip))
            {
                parametres.extend(poses);
            }
        }
        let nom_de_sortie = moodix_store::medias::nom_de_creation(proposition.workflow.nom());
        travail.insert("outputName".into(), json!(nom_de_sortie));
        let places = moodix_models::workflows::travail::places_decrites(&proposition.workflow);
        let references: Vec<Value> = proposition
            .entrees
            .iter()
            .map(|e| {
                let place = moodix_agent::valeur::dit(e.get("input"));
                let role = places
                    .iter()
                    .find(|p| p.get("id") == e.get("input"))
                    .and_then(|p| p.get("role"))
                    .and_then(Value::as_str)
                    .filter(|r| !r.is_empty())
                    .unwrap_or("img2img");
                json!({
                    "input": place,
                    "role": role,
                    "path": copies.get(&place).and_then(|c| c.get("path")).cloned().unwrap_or(Value::Null),
                })
            })
            .collect();
        let mut references = references;
        if let Some(Maquette::Guidee(guide)) = &proposition.maquette {
            references.push(json!({ "input": "guide-1", "role": "reference_video", "path": guide.chemin }));
            travail.insert("references".into(), Value::Array(references));
            travail.insert("maquette".into(), json!(true));
        } else {
            travail.insert("references".into(), Value::Array(references));
        }
        let familles = self.monde().familles();
        let dossiers = self.monde().dossiers_lora();
        let maquette = if travail.get("maquette") == Some(&Value::Bool(true)) {
            self.monde().lora_de_la_maquette().await.ok()
        } else {
            None
        };
        // Les IC-LoRA que LTX 2.5 connaît (`icLoras` de sa famille) : aucun n'est un style.
        let tailles: Vec<Value> = familles
            .manifestes
            .get("ltx25")
            .and_then(|m| m.get("icLoras"))
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let est_ic_lora = |taille: u64| {
            moodix_agent::passages::maquette::fiche_ic_de_taille(taille, &tailles)
                .and_then(|f| f.get("name").and_then(Value::as_str).map(str::to_string))
        };
        let pour_le_moteur = crate::styles::travail_du_moteur(travail, &familles, &dossiers, maquette, &est_ic_lora)?;
        Ok(Value::Object(pour_le_moteur))
    }

    /// La carte du modèle de chat va à la création : la réponse qui s'écrit finit d'abord (jamais coupée), les suivantes de
    /// toutes les conversations attendent la fin de la création, puis reprennent seules. Rend la place tenue, et si le
    /// modèle de chat était là.
    async fn prendre_la_carte_du_chat(&self, arret: &Annulation) -> Result<(Option<Place>, bool), Probleme> {
        let demande = Demande::new(Genre::Creation, &[(Lieu::ModeleChat, Acces::Seul)], false);
        let place = tokio::select! {
            prise = self.options().file.prendre(demande, Politique::Attendre) => prise.ok(),
            () = arret.annulee() => None,
        };
        if arret.est_annulee() {
            return Err(Probleme::new(Code::GenerationArretee));
        }
        let depart = Instant::now();
        let etait = self.monde().chat().ceder().await;
        tracing::debug!("création : la carte cédée en {} ms", depart.elapsed().as_millis());
        Ok((place, etait))
    }

    /// La création en cours a échoué faute de place sur la carte qu'elle avait prise pour laisser le modèle de chat
    /// ouvert : elle passe sur la plus grande, dont elle tient aussi la place dans la file. Faux quand l'échec n'a rien à
    /// voir, ou qu'elle y était déjà.
    async fn passer_sur_la_plus_grande(&self, probleme: &Probleme, arret: &Annulation) -> Result<bool, Probleme> {
        if !moodix_engines::python::echec::carte_trop_petite(&probleme.texte()) {
            return Ok(false);
        }
        let Some(grande) = self.monde().moteur().plus_grande() else {
            return Ok(false);
        };
        tracing::info!("création reprise sur la plus grande carte : {probleme}");
        let demande = Demande::new(Genre::Creation, &[(Lieu::Carte(grande.rang), Acces::Seul)], false);
        let place = tokio::select! {
            prise = self.options().file.prendre(demande, Politique::Attendre) => prise.ok(),
            () = arret.annulee() => return Err(Probleme::new(Code::GenerationArretee)),
        };
        if let Some(t) = self.etat().travail.as_mut() {
            t.place_de_la_plus_grande = place;
            // Ses temps comptent les deux essais : ils ne disent rien de la suivante.
            t.cle_des_durees = None;
        }
        self.monde().moteur().prendre(grande);
        Ok(true)
    }

    /// Les copies données au moteur, effacées (la carte rendue, ou la création qui n'a pas eu lieu).
    async fn liberer_les_copies(&self) {
        let dossier = self.dossier_des_copies();
        let _ = tokio::task::spawn_blocking(move || {
            if let Ok(entrees) = std::fs::read_dir(&dossier) {
                for entree in entrees.flatten() {
                    let _ = std::fs::remove_file(entree.path());
                }
            }
        })
        .await;
    }

    /// La création elle-même (`run`) : le modèle de chat laisse la carte, le moteur génère, la prise est rangée ;
    /// puis la carte est rendue, ou gardée pour la création suivante.
    async fn creer(&self, proposition: Proposition, travail: Value) {
        let arret = self
            .etat()
            .travail
            .as_ref()
            .map(|t| t.annulation.clone())
            .unwrap_or_default();
        let chat = self.monde().chat();
        let local = chat.local();
        let mut reste = local && chat.a_part();
        let mut etait = false;
        // La place du modèle de chat local dans la file, tenue pendant la création quand elle lui prend sa carte.
        let mut place_du_chat = None;
        let resultat: Result<Map<String, Value>, Probleme> = async {
            let lu = self
                .monde()
                .lire_workflow(proposition.workflow.id().to_string())
                .await?;
            if lu.empreinte() != proposition.empreinte {
                return Err(Probleme::new(Code::WorkflowModifieAutorisation));
            }
            if let Some(t) = self.etat().travail.as_mut() {
                t.chat_reste = reste;
            }
            // Arrêtée avant de prendre la carte : le modèle de chat n'est pas déchargé pour rien.
            if arret.est_annulee() {
                return Err(Probleme::new(Code::GenerationArretee));
            }
            if local && !reste {
                (place_du_chat, etait) = self.prendre_la_carte_du_chat(&arret).await?;
            } else if reste {
                chat.ceder_sans_lui().await;
            }
            if arret.est_annulee() {
                return Err(Probleme::new(Code::GenerationArretee));
            }
            self.verifier_les_references(&proposition).await?;
            {
                let mut etat = self.etat();
                if let Some(t) = etat.travail.as_mut() {
                    t.etat = EtatTravail::Generation;
                    t.progression = "Génération en cours…".into();
                    t.marquer("generating");
                }
            }
            let en_cours = self.garder_en_cours(&proposition, &travail).await?;
            let depart = Instant::now();
            let (envoi, mut recu) = mpsc::unbounded_channel::<Value>();
            let suivi = {
                let createur = self.clone();
                let media = proposition.media;
                tokio::spawn(async move {
                    while let Some(valeur) = recu.recv().await {
                        createur.avancer(&valeur, media);
                    }
                })
            };
            let mut reponse = self
                .monde()
                .moteur()
                .generer(travail.clone(), arret.clone(), envoi.clone())
                .await;
            // La carte prise à côté du modèle de chat n'a pas suffi : la même création, sur la plus grande.
            if let Err(probleme) = &reponse
                && !arret.est_annulee()
            {
                let refaite = async {
                    if !self.passer_sur_la_plus_grande(probleme, &arret).await? {
                        return Ok(None);
                    }
                    if local && reste {
                        reste = false;
                        if let Some(t) = self.etat().travail.as_mut() {
                            t.chat_reste = false;
                        }
                        (place_du_chat, etait) = self.prendre_la_carte_du_chat(&arret).await?;
                    }
                    let moteur = self.monde().moteur();
                    moteur.pret(&arret).await?;
                    moteur.generer(travail.clone(), arret.clone(), envoi).await.map(Some)
                }
                .await;
                match refaite {
                    Ok(Some(faite)) => reponse = Ok(faite),
                    Ok(None) => {}
                    Err(probleme) => reponse = Err(probleme),
                }
            }
            suivi.abort();
            // Une erreur (ou « Arrêter ») après le fichier entier et sa fiche écrits : la prise est là, rangée comme au
            // lancement suivant.
            let reponse = match reponse {
                Ok(reponse) => Ok(reponse),
                Err(probleme) => match self.reponse_ecrite(&en_cours).await {
                    Some(ecrite) => {
                        tracing::warn!("prise rangée malgré l'erreur du moteur : {probleme}");
                        Ok(ecrite)
                    }
                    None => Err(probleme),
                },
            };
            let reponse = match reponse {
                Ok(reponse) => reponse,
                Err(probleme) => {
                    let nom = travail
                        .get("outputName")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string();
                    self.effacer_les_restes(nom).await;
                    let _ = self
                        .options()
                        .base
                        .faire(move |connexion| en_cours::retirer(connexion, &en_cours.id))
                        .await;
                    return Err(probleme);
                }
            };
            let fin = Instant::now();
            let debut = self.etat().travail.as_ref().map_or(depart, |t| t.debut);
            if let Some(t) = self.etat().travail.as_mut() {
                t.fin = Some(fin);
            }
            let durees = json!({
                "total_ms": fin.duration_since(debut).as_millis() as u64,
                "prepare_ms": depart.duration_since(debut).as_millis() as u64,
                "engine_ms": fin.duration_since(depart).as_millis() as u64,
            });
            self.ranger(&en_cours, &reponse, Some(&durees)).await
        }
        .await;
        let parametres = proposition.parametres();
        {
            let mut etat = self.etat();
            if let Some(t) = etat.travail.as_mut() {
                t.fin.get_or_insert_with(Instant::now);
                match resultat {
                    Ok(fiche) => t.fiche = Some(fiche),
                    Err(probleme) => {
                        t.erreur = Some(if arret.est_annulee() {
                            "Génération arrêtée.".into()
                        } else {
                            let fini = |cle: &str| moodix_agent::valeur::fini(parametres.get(cle));
                            let explique = moodix_engines::python::echec::expliquer(
                                &probleme.texte(),
                                &moodix_engines::python::echec::Travail {
                                    media: match proposition.media {
                                        Media::Video => moodix_engines::python::echec::Media::Video,
                                        Media::Audio => moodix_engines::python::echec::Media::Son,
                                        Media::Image | Media::Objet => moodix_engines::python::echec::Media::Image,
                                    },
                                    largeur: fini("width"),
                                    hauteur: fini("height"),
                                    images: fini("frames"),
                                    ips: fini("fps"),
                                    recouvrement: fini("overlap_frames").unwrap_or(0.0),
                                    suite: proposition.suite(),
                                },
                            );
                            if explique.code == Code::CarteSansMemoire {
                                t.refaire = crate::choix::plus_petite(&proposition, &self.monde().familles());
                            }
                            explique.texte()
                        });
                    }
                }
            }
        }
        let recharger =
            !proposition.studio && proposition.conversation != moodix_store::prises::STUDIO_ID && local && !reste;
        let (entre, erreur) = {
            let etat = self.etat();
            let erreur = etat.travail.as_ref().is_some_and(|t| t.erreur.is_some());
            let reste_a_faire = proposition
                .serie
                .as_ref()
                .and_then(|s| etat.series.iter().find(|x| x.id == s.serie))
                .is_some_and(crate::createur::Serie::reste);
            (recharger && !erreur && !self.ferme() && reste_a_faire, erreur)
        };
        let _ = erreur;
        if entre {
            if let Some(serie) = &proposition.serie {
                self.devoir(&serie.serie);
            }
        } else if recharger {
            let mut etat = self.etat();
            etat.du = None;
            etat.du_numero += 1;
        }
        self.rendre_apres(proposition.media, recharger && !entre, etait, &arret)
            .await;
        // Le modèle de chat rendu (ou gardé à part) : les réponses qui attendaient reprennent.
        drop(place_du_chat);
        let du = self.etat().du.clone();
        if let Some(du) = du {
            self.devoir(&du);
        }
    }

    /// Une avancée du moteur : l'image jusqu'ici, ou l'étape dite en mots.
    fn avancer(&self, valeur: &Value, media: Media) {
        let mut etat = self.etat();
        let Some(t) = etat.travail.as_mut() else { return };
        if valeur.get("preview").is_some() {
            if let Some(progression) = moodix_engines::python::progression::lire_progression(valeur.clone())
                && let moodix_engines::python::progression::Progression::Apercu { octets, mime } = progression
            {
                let numero = t.apercu.as_ref().map_or(0, |a| a.numero) + 1;
                t.apercu = Some(Apercu {
                    octets,
                    mime: mime.to_string(),
                    numero,
                });
            }
            return;
        }
        t.phase = t.phase.apres(valeur);
        t.progression = crate::etapes::libelle(valeur, media);
        if let Some(nom) = crate::durees::etape(valeur) {
            let pas = valeur.get("step").and_then(Value::as_f64);
            let total = valeur.get("total").and_then(Value::as_f64);
            if let Some(horloge) = t.horloge.as_mut() {
                horloge.marquer(&nom, pas, total);
            }
        }
    }

    /// La création gardée en base avant que le moteur ne la fasse : sa prise se rangera même si le serveur s'arrête.
    async fn garder_en_cours(&self, proposition: &Proposition, travail: &Value) -> Result<EnCours, Probleme> {
        let id = self.etat().travail.as_ref().map(|t| t.id.clone()).unwrap_or_default();
        let mut fiche = self.fiche_sans_sorties(proposition, travail, &id);
        let ecrite = self.historique_garde().await;
        if ecrite && let Some(Maquette::Guidee(guide)) = &proposition.maquette {
            self.garder_le_guide(guide, travail, &mut fiche).await;
        }
        let en_cours = EnCours {
            id,
            conversation: proposition.conversation.clone(),
            appel: proposition.id_d_appel().map(str::to_string),
            nom_de_sortie: moodix_agent::valeur::dit(travail.get("outputName")),
            media: proposition.media.nom().to_string(),
            ecrite,
            commencee_le: moodix_store::instants::maintenant(),
            fiche,
        };
        let garde = en_cours.clone();
        self.options()
            .base
            .faire(move |connexion| en_cours::garder(connexion, &garde))
            .await?;
        Ok(en_cours)
    }

    /// Le guide d'un clip gardé avec sa prise, pour « Refaire », et sa caméra dans sa fiche.
    async fn garder_le_guide(&self, guide: &proposition::Guide, travail: &Value, fiche: &mut Map<String, Value>) {
        let nom = moodix_agent::valeur::dit(travail.get("outputName"));
        let (de, vers) = (
            PathBuf::from(&guide.chemin),
            proposition::guide_garde(&self.options().donnees, &nom),
        );
        let copie = tokio::task::spawn_blocking(move || {
            std::fs::create_dir_all(vers.parent().unwrap_or(Path::new(".")))?;
            std::fs::copy(de, &vers)
        })
        .await;
        let Some(parametres) = fiche.get_mut("parameters").and_then(Value::as_object_mut) else {
            return;
        };
        if let Some(camera) = &guide.camera {
            parametres.insert("guide_camera".into(), camera.clone());
        }
        match copie {
            Ok(Ok(_)) => {
                parametres.insert("guide".into(), json!(nom));
            }
            Ok(Err(erreur)) => tracing::warn!("guide de la prise non gardé : {erreur}"),
            Err(erreur) => tracing::warn!("guide de la prise non gardé : {erreur}"),
        }
    }

    /// Efface ce qu'une création sans prise a laissé sous son nom : ses fichiers temporaires, son guide.
    pub(crate) async fn effacer_les_restes(&self, nom: String) {
        let sorties = self.options().sorties.clone();
        let guide = proposition::guide_garde(&self.options().donnees, &nom);
        let _ = tokio::task::spawn_blocking(move || {
            effacer_les_temporaires(&sorties, &nom);
            if !nom.is_empty() && !nom.contains(['/', '\\']) {
                let _ = std::fs::remove_file(guide);
            }
        })
        .await;
    }

    /// L'historique est gardé (les préférences de la page) : la prise s'écrit dans la base.
    pub(crate) async fn historique_garde(&self) -> bool {
        moodix_store::reglages::lire(&self.options().base, moodix_store::reglages::Cle::Preferences)
            .await
            .ok()
            .flatten()
            .and_then(|p| p.get("saveHistory").cloned())
            != Some(Value::Bool(false))
    }

    /// La fiche de la prise à venir, sans ce que le moteur dira (`#saveRecord`, ce qui se sait avant).
    fn fiche_sans_sorties(&self, proposition: &Proposition, travail: &Value, id: &str) -> Map<String, Value> {
        let mut parametres = proposition.parametres();
        // Filmé de nouveau : les poses données au moteur restent ; la taille de son clip, qu'il comparait au fichier,
        // non (sa taille est celle à laquelle il a été filmé).
        if let Some(refilm) = &proposition.refilm
            && let Value::Object(poses) = moodix_agent::passages::refilm::parametres(&refilm.camera, None)
        {
            parametres.extend(poses);
        }
        let places = moodix_models::workflows::travail::places_decrites(&proposition.workflow).len();
        let n = proposition.entrees.len();
        parametres.insert("reference_count".into(), json!(n));
        parametres.insert("reference_capacity".into(), json!(places));
        parametres.insert(
            "reference_mode".into(),
            json!(if n > 0 { "pixels" } else { "not_provided" }),
        );
        parametres.insert("reference_default_count".into(), json!(0));
        parametres.insert("reference_defaults".into(), json!([]));
        parametres.insert("workflow_digest".into(), json!(proposition.empreinte));
        parametres.insert(
            "pipeline".into(),
            travail.get("pipeline").cloned().unwrap_or(Value::Null),
        );
        let loras: Vec<Value> = proposition
            .travail
            .get("loras")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .map(|l| json!({ "id": l.get("id"), "strength": l.get("strength") }))
            .collect();
        parametres.insert("loras".into(), Value::Array(loras));
        parametres.insert(
            "references".into(),
            Value::Array(
                proposition
                    .entrees
                    .iter()
                    .map(|e| {
                        let mut e = e.clone();
                        e.shift_remove("url");
                        Value::Object(e)
                    })
                    .collect(),
            ),
        );
        parametres.insert("replay_args".into(), Value::Object(proposition.arguments.clone()));
        parametres.insert(
            "native_components".into(),
            proposition.travail.get("components").cloned().unwrap_or(Value::Null),
        );
        if let Some(brouillon) = proposition
            .arguments
            .get("reuse_output")
            .filter(|b| moodix_store::js::vrai(Some(b)))
        {
            parametres.insert("reused_from".into(), brouillon.clone());
        }
        if let Some(de) = &proposition.refaite_de {
            parametres.insert("remade_from".into(), Value::Object(de.clone()));
        }
        if let Some(versions) = &proposition.versions {
            parametres.insert("versions".into(), json!(versions));
        }
        if !proposition.changes.is_empty() {
            parametres.insert("user_overrides".into(), Value::Object(proposition.changes.clone()));
        }
        if !proposition.notes.is_empty() || !proposition.note_tenues.is_empty() {
            let mut notes = proposition.notes.clone();
            if !proposition.note_tenues.is_empty() {
                notes.push(proposition.note_tenues.clone());
            }
            parametres.insert("routing_notes".into(), json!(notes));
        }
        if !proposition.styles.is_empty() {
            parametres.insert("styles".into(), Value::Array(proposition.styles.clone()));
        }
        if proposition.graine_donnee || proposition.changes.contains_key("seed") {
            parametres.insert("seed_given".into(), json!(true));
        }
        if let Some(camera) = &proposition.camera {
            parametres.insert("camera".into(), camera.json());
            parametres.insert("camera_prompt".into(), json!(moodix_agent::camera::phrase(camera)));
        }
        if !proposition.distribution.is_empty() {
            parametres.insert("cast_prompt".into(), json!(proposition.distribution));
        }
        if let Some(refilm) = &proposition.refilm {
            parametres.insert("refilm".into(), refilm.camera.fiche());
        }
        if matches!(proposition.maquette, Some(Maquette::Guidee(_))) {
            parametres.insert("maquette".into(), json!(true));
        }
        parametres.shift_remove("prompt");
        // Un clip filmé sous un autre angle est la même scène : son prompt est celui de son clip.
        let prompt = if let Some(refilm) = &proposition.refilm {
            Some(refilm.prompt.clone())
        } else if proposition.camera.is_some() || !proposition.distribution.is_empty() {
            proposition
                .parametres()
                .get("prompt")
                .and_then(Value::as_str)
                .map(str::to_string)
        } else {
            travail
                .get("parameters")
                .and_then(|p| p.get("prompt"))
                .and_then(Value::as_str)
                .map(str::to_string)
        }
        .filter(|p| !p.is_empty())
        .unwrap_or_else(|| {
            std::iter::once(moodix_agent::transcription::nom_fait(proposition.verbe()))
                .chain(
                    proposition
                        .entrees
                        .iter()
                        .map(|e| moodix_agent::valeur::dit(e.get("label"))),
                )
                .collect::<Vec<_>>()
                .join(" · ")
        });
        let mut fiche = Map::new();
        if proposition.media != Media::Image {
            fiche.insert("mediaType".into(), json!(proposition.media.nom()));
        }
        fiche.insert("provider".into(), json!("native"));
        fiche.insert("id".into(), json!(id));
        fiche.insert("conversationId".into(), json!(proposition.conversation));
        if let Some(appel) = proposition.id_d_appel() {
            fiche.insert("callId".into(), json!(appel));
        }
        if let Some(bobine) = &proposition.bobine {
            fiche.insert("bobine".into(), bobine.clone());
        }
        fiche.insert("workflowId".into(), json!(proposition.workflow.id()));
        fiche.insert("workflowName".into(), json!(proposition.workflow.nom()));
        fiche.insert("prompt".into(), json!(prompt));
        fiche.insert("parameters".into(), Value::Object(parametres));
        fiche
    }

    /// La prise rangée (`#saveRecord`) d'après ce que le moteur rend, sa fiche écrite dans son fichier ; la création
    /// en cours retirée dans la même transaction. `durees` : celles comptées ; d'une prise reprise au lancement, le
    /// temps du moteur seul quand il se lit.
    pub(crate) async fn ranger(
        &self,
        en_cours: &EnCours,
        reponse: &Value,
        durees: Option<&Value>,
    ) -> Result<Map<String, Value>, Probleme> {
        let mut fiche = en_cours.fiche.clone();
        let dites = reponse.get("metadata").cloned().unwrap_or(Value::Null);
        let dessinees = dites.get("parameters").cloned().unwrap_or(Value::Null);
        if let Some(parametres) = fiche.get_mut("parameters").and_then(Value::as_object_mut) {
            let mut faits = Map::new();
            for cle in ["frames", "fps", "width", "height"] {
                let dessine = dessinees
                    .get(cle)
                    .filter(|v| moodix_agent::valeur::fini(Some(v)).is_some());
                let valeur = if dessine.is_some() || !["frames", "fps"].contains(&cle) {
                    dessinees.get(cle)
                } else {
                    dites.get(cle)
                };
                if let Some(v) = valeur.filter(|v| moodix_agent::valeur::fini(Some(v)).is_some()) {
                    faits.insert(cle.into(), v.clone());
                }
            }
            let suite = dites
                .get("continuation")
                .filter(|s| moodix_store::js::vrai(Some(s)))
                .cloned();
            let utilise = dessinees
                .get("prompt")
                .and_then(Value::as_str)
                .filter(|p| !p.trim_matches(moodix_core::json::espace).is_empty())
                .filter(|_| moodix_store::js::vrai(parametres.get("expandPrompt")))
                .map(|p| p.chars().take(16000).collect::<String>());
            *parametres = ordonner(parametres, &faits, durees, suite, utilise);
        }
        fiche.insert("createdAt".into(), json!(moodix_store::instants::maintenant()));
        let sorties: Vec<Value> = reponse
            .get("outputs")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .map(|source| {
                let mut sortie = Map::new();
                sortie.insert("source".into(), source.clone());
                let taille = [source.get("width"), source.get("height")]
                    .iter()
                    .all(|v| moodix_agent::valeur::entier(*v).is_some_and(|n| n > 0 && n <= 131_072));
                if taille {
                    sortie.insert("width".into(), source.get("width").cloned().unwrap_or(Value::Null));
                    sortie.insert("height".into(), source.get("height").cloned().unwrap_or(Value::Null));
                }
                Value::Object(sortie)
            })
            .collect();
        fiche.insert("outputs".into(), Value::Array(sorties));
        let session = self.options().session.clone();
        let entree = Value::Object(fiche);
        let id = en_cours.id.clone();
        let ecrite = en_cours.ecrite;
        let rangee = {
            let (session, entree, id) = (session.clone(), entree.clone(), id.clone());
            self.options()
                .base
                .faire(move |connexion| prises::mettre_et_finir(connexion, &session, &entree, ecrite, Some(&id)))
                .await
        };
        let rangee = match rangee {
            Ok(rangee) => rangee,
            Err(probleme) if ecrite => {
                let fait = match en_cours.media.as_str() {
                    "video" => "de la vidéo",
                    "audio" => "du son",
                    "object" => "de l’objet 3D",
                    _ => "de l’image",
                };
                if let Some(t) = self.etat().travail.as_mut() {
                    t.avertissement = Some(format!(
                        "Historique {fait} non enregistré : {} Les liens restent disponibles dans cette session.",
                        probleme.texte()
                    ));
                }
                let (session, entree) = (session.clone(), entree.clone());
                self.options()
                    .base
                    .faire(move |connexion| prises::mettre_et_finir(connexion, &session, &entree, false, Some(&id)))
                    .await?
            }
            Err(probleme) => return Err(probleme),
        };
        let sorties = self.options().sorties.clone();
        let version = self.options().version.clone();
        let ecrite_fiche = Value::Object(rangee.clone());
        let _ = tokio::task::spawn_blocking(move || {
            moodix_media::fiche::ecrire_creation(&ecrite_fiche, &version, |rang| {
                let source = ecrite_fiche
                    .get("outputs")
                    .and_then(|s| s.get(rang))
                    .and_then(|s| s.get("source"))
                    .and_then(moodix_store::medias::Source::depuis)?;
                moodix_store::medias::fichier_genere(&sorties, &source)
                    .ok()
                    .map(|(chemin, _)| chemin)
            })
        })
        .await;
        Ok(rangee)
    }

    /// La carte rendue, ou gardée (`#handBackGpu`) ; le modèle de chat rechargé quand il le faut.
    async fn rendre_apres(&self, media: Media, recharger: bool, etait: bool, arret: &Annulation) {
        let erreur = self.etat().travail.as_ref().and_then(|t| t.erreur.clone());
        {
            let mut etat = self.etat();
            if let Some(t) = etat.travail.as_mut() {
                t.erreur_de_creation = erreur.clone().unwrap_or_default();
                t.apercu = None;
            }
        }
        let garder = !recharger && erreur.is_none() && !self.ferme();
        if garder {
            self.liberer_les_copies().await;
            self.etat().gardee = true;
            self.armer_la_garde();
        } else {
            {
                let mut etat = self.etat();
                if let Some(t) = etat.travail.as_mut() {
                    t.etat = EtatTravail::Rendu;
                    t.progression = "Libération du moteur de génération…".into();
                    t.marquer("releasing");
                }
            }
            let reserve = if recharger { self.monde().chat().octets() } else { 0 };
            let rendue = self.monde().moteur().liberer((reserve > 0).then_some(reserve)).await;
            self.liberer_les_copies().await;
            {
                let mut etat = self.etat();
                etat.gardee = false;
                etat.garde_numero += 1;
            }
            match rendue {
                Ok(_) => {
                    if let Some(t) = self.etat().travail.as_mut() {
                        t.bloque = false;
                    }
                    if recharger && !self.ferme() {
                        {
                            let mut etat = self.etat();
                            if let Some(t) = etat.travail.as_mut() {
                                t.etat = EtatTravail::Relance;
                                t.progression = "Rechargement du modèle et de la vision…".into();
                                t.marquer("restarting");
                            }
                        }
                        if let Err(probleme) = self.monde().chat().reprendre(etait).await {
                            let mut etat = self.etat();
                            if let Some(t) = etat.travail.as_mut() {
                                let avant = t.erreur.clone().unwrap_or_default();
                                t.erreur = Some(format!("{avant} {}", probleme.texte()).trim().to_string());
                            }
                        }
                    }
                }
                Err(probleme) => {
                    let mut etat = self.etat();
                    if let Some(t) = etat.travail.as_mut() {
                        t.bloque = true;
                        let avant = t.erreur.clone().unwrap_or_default();
                        t.erreur = Some(
                            format!(
                                "{avant} Libération du moteur de génération non confirmée : {}",
                                probleme.texte()
                            )
                            .trim()
                            .to_string(),
                        );
                    }
                }
            }
        }
        let mut sauver: Option<(String, Vec<crate::durees::Marque>)> = None;
        {
            let mut etat = self.etat();
            if let Some(t) = etat.travail.as_mut() {
                t.etat = match (&t.erreur, arret.est_annulee()) {
                    (Some(_), true) => EtatTravail::Arretee,
                    (Some(_), false) => EtatTravail::Echouee,
                    (None, _) => EtatTravail::Faite,
                };
                t.progression = t.erreur.clone().unwrap_or_else(|| {
                    match media {
                        Media::Video => "Vidéo prête pour vérification.",
                        Media::Audio => "Son prêt à écouter.",
                        Media::Objet => "Objet 3D prêt.",
                        Media::Image => "Image prête pour vérification.",
                    }
                    .to_string()
                });
                if t.etat == EtatTravail::Faite
                    && let (Some(horloge), Some(cle)) = (&t.horloge, &t.cle_des_durees)
                {
                    sauver = Some((cle.clone(), horloge.fil()));
                }
                if !t.bloque {
                    t.rendre_la_place();
                }
            }
        }
        if let Some((cle, fil)) = sauver {
            let mut durees = self.durees().await;
            durees.garder(&cle, &fil);
            let _ = moodix_store::reglages::ecrire(
                &self.options().base,
                moodix_store::reglages::Cle::DureesGeneration,
                &durees.en_valeur(),
            )
            .await;
        }
    }

    /// Les modèles laissés sur la carte pour la création suivante, rendus si aucune ne vient (`#keep`).
    fn armer_la_garde(&self) {
        let numero = {
            let mut etat = self.etat();
            etat.garde_numero += 1;
            etat.garde_numero
        };
        let createur = self.clone();
        let garde = self.options().garde;
        tokio::spawn(async move {
            tokio::time::sleep(garde).await;
            let encore = {
                let etat = createur.etat();
                etat.garde_numero == numero && etat.gardee && !etat.active()
            };
            if encore {
                createur.rendre_la_carte().await;
            }
        });
    }

    /// La carte rendue pour de bon (`yieldGpu`) : ce qu'une création du Studio a laissé sur la carte la quitte. Vrai
    /// quand quelque chose est parti.
    pub async fn rendre_la_carte(&self) -> bool {
        let gardee = {
            let mut etat = self.etat();
            let gardee = etat.gardee;
            etat.gardee = false;
            etat.garde_numero += 1;
            gardee
        };
        if !gardee {
            return false;
        }
        let reserve = self.monde().chat().octets();
        let _ = self.monde().moteur().liberer((reserve > 0).then_some(reserve)).await;
        true
    }

    /// Une création a-t-elle laissé ses modèles sur la carte pour la suivante ?
    pub fn garde_la_carte(&self) -> bool {
        self.etat().gardee
    }

    /// Attend la fin de la création en cours (la carte rendue).
    pub async fn attendre_la_fin(&self) {
        while self.etat().travail.as_ref().is_some_and(Travail::en_cours) {
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
    }

    /// La création, ce que la page en lit (`status`) ; rien sans création.
    pub fn etat_dit(&self, avec_la_vue: bool) -> Option<Value> {
        self.etat().travail.as_mut().map(|t| t.etat_dit(avec_la_vue))
    }

    /// L'image que le moteur a jusqu'ici pour cette création (`preview`).
    pub fn apercu(&self, travail: &str) -> Option<(Vec<u8>, String)> {
        let etat = self.etat();
        let t = etat.travail.as_ref().filter(|t| t.id == travail)?;
        t.apercu.as_ref().map(|a| (a.octets.clone(), a.mime.clone()))
    }

    /// Une proposition gardée pour « Générer » quoi que disent les réglages (`hold`) ; rend `false`, ce que sa page
    /// en lit (`autoAllow`).
    pub fn retenir(&self, id: &str) -> bool {
        if let Some(p) = self.etat().proposition(id) {
            p.depart = Depart::Retenue;
        }
        false
    }

    /// Acceptée, elle attend son tour dans la file : elle n'expire plus.
    pub fn garder_pour_la_file(&self, id: &str) {
        if let Some(p) = self.etat().proposition(id) {
            p.vie = Vie::DansLaFile;
        }
    }

    /// Une proposition encore là, telle que sa carte la montre, et sa conversation.
    pub fn montree(&self, id: &str) -> Option<(String, Value)> {
        let mut proposition = self.etat().proposition(id).cloned()?;
        let vue = proposition::vue(&mut proposition, self.monde(), &self.monde().familles(), false);
        Some((proposition.conversation, vue))
    }

    /// Une proposition du Chat revenue après un refus ou un arrêt, laissée à la file : elle n'expire plus. Rend sa vue.
    pub fn laisser_du_chat(&self, id: &str, jeton: &str, conversation: &str) -> Result<Value, Probleme> {
        let gardee = {
            let mut etat = self.etat();
            let maintenant = Instant::now();
            let Some(p) = etat.proposition(id).filter(|p| p.vivante(maintenant)) else {
                return Err(Probleme::new(Code::AppelExpire));
            };
            if p.jeton != jeton || p.conversation != conversation {
                return Err(Probleme::new(Code::ActionInvalide));
            }
            match p.vie {
                Vie::Proposee => p.vie = Vie::DansLaFile,
                Vie::DansLaFile => return Err(Probleme::new(Code::AppelExpire)),
                Vie::AttendUnTelechargement(_) => {
                    return Err(Probleme::new(Code::ModeleAbsentIci).avec("nom", p.workflow.nom()));
                }
            }
            p.clone()
        };
        let mut gardee = gardee;
        Ok(proposition::vue(
            &mut gardee,
            self.monde(),
            &self.monde().familles(),
            false,
        ))
    }

    /// Ce que la file garde d'une création demandée à la main : de quoi la proposer de nouveau telle quelle.
    fn demande_de(p: &Proposition) -> Result<Value, Probleme> {
        let mut demande = json!({
            "name": p.verbe(),
            "arguments": Self::arguments_de(&p.appel)?,
            "styles": p.styles,
            "modifs": p.modifs,
            "proposition": { "requestId": p.id, "approvalToken": p.jeton, "callId": p.id_d_appel() },
        });
        if let Some(versions) = &p.versions {
            demande["versions"] = json!(versions);
        }
        if let Some(refaite) = &p.refaite_de {
            demande["refaite"] = json!(refaite);
        }
        // Le guide que la page a dessiné : son seul nom, dans le dossier des guides, et le mouvement qu'il joue.
        if let Some(Maquette::Guidee(guide)) = &p.maquette
            && let Some(nom) = Path::new(&guide.chemin).file_name()
        {
            demande["guide"] = json!({ "nom": nom.to_string_lossy(), "camera": guide.camera });
        }
        Ok(demande)
    }

    /// Une vidéo guidée proposée de nouveau (la file après un redémarrage, « Modifier ») reprend le guide déjà dessiné, tant
    /// qu'il est encore dans `dossier` et que la vidéo a gardé sa taille et sa longueur. Rend sa vue ; rien sinon : la page
    /// en dessine un autre.
    pub fn rendre_le_guide(&self, id: &str, guide: &Value, dossier: &Path) -> Option<Value> {
        let nom = guide.get("nom")?.as_str()?;
        // Un nom, jamais un chemin : ce qui revient de la conversation ne désigne aucun autre fichier.
        let racine = nom.strip_suffix(".mp4")?;
        uuid::Uuid::parse_str(racine).ok()?;
        let chemin = dossier.join(nom);
        if !chemin.is_file() {
            return None;
        }
        {
            let mut etat = self.etat();
            let p = etat.proposition(id)?;
            if p.maquette != Some(Maquette::Demandee) {
                return None;
            }
            p.maquette = Some(Maquette::Guidee(proposition::Guide {
                chemin: chemin.to_string_lossy().into_owned(),
                camera: guide.get("camera").filter(|c| c.is_object()).cloned(),
            }));
        }
        self.montree(id).map(|(_, vue)| vue)
    }

    /// Celle d'une création à la main déjà partie, par son appel ; rien pour une autre, ou d'avant ce lancement.
    pub fn demande_faite(&self, appel: &str) -> Option<Value> {
        let etat = self.etat();
        let faite = etat.faites.iter().rev().find(|p| p.id_d_appel() == Some(appel))?;
        faite.a_la_main.then(|| Self::demande_de(faite).ok()).flatten()
    }

    /// Une proposition déjà montrée, laissée à la file (`POST /api/file`) : elle n'expire plus. Rend de quoi la refaire
    /// si Moodix s'arrête avant son tour.
    pub fn laisser_a_la_file(&self, id: &str, jeton: &str, conversation: &str) -> Result<PourLaFile, Probleme> {
        let mut etat = self.etat();
        let maintenant = Instant::now();
        let Some(p) = etat.proposition(id).filter(|p| p.vivante(maintenant)) else {
            return Err(Probleme::new(Code::AppelExpire));
        };
        if p.jeton != jeton || p.conversation != conversation || !p.a_la_main {
            return Err(Probleme::new(Code::ActionInvalide));
        }
        match p.vie {
            Vie::Proposee => {}
            Vie::DansLaFile => return Err(Probleme::new(Code::AppelExpire)),
            Vie::AttendUnTelechargement(_) => {
                return Err(Probleme::new(Code::ModeleAbsentIci).avec("nom", p.workflow.nom()));
            }
        }
        let demande = Self::demande_de(p)?;
        p.vie = Vie::DansLaFile;
        Ok(PourLaFile {
            demande,
            media: p.media.nom().into(),
            modele: p.workflow.nom().into(),
            prompt: moodix_agent::valeur::dit(p.parametres().get("prompt")),
        })
    }

    /// La file n'en a pas voulu : la proposition redevient ce qu'elle était.
    pub fn reprendre_a_la_file(&self, id: &str) {
        if let Some(p) = self.etat().proposition(id) {
            p.vie = Vie::Proposee;
        }
    }

    /// Encore là, à lancer telle quelle.
    pub fn connait(&self, id: &str) -> bool {
        let maintenant = Instant::now();
        self.etat().proposition(id).is_some_and(|p| p.vivante(maintenant))
    }

    /// Arrête une création ou refuse une proposition (`cancel`) : `requestId` seul refuse la proposition ; sinon la
    /// création en cours de cette demande ou de ce travail s'arrête pour de bon.
    pub fn arreter(&self, demande: Option<&str>, travail: Option<&str>) -> Result<Option<Value>, Probleme> {
        let refusee = {
            let mut etat = self.etat();
            match (demande, travail) {
                (Some(id), None) => etat.retirer(id),
                _ => None,
            }
        };
        if let Some(refusee) = refusee {
            if let Some(serie) = refusee.serie {
                let createur = self.clone();
                tokio::spawn(async move { createur.finir_serie(&serie.serie).await });
            }
            return Ok(self.etat_dit(false));
        }
        let mut etat = self.etat();
        let courante = etat.travail.as_ref();
        let autre = demande.is_some_and(|d| courante.is_none_or(|t| t.proposition != d))
            || travail.is_some_and(|j| courante.is_none_or(|t| t.id != j));
        if autre {
            return Err(Probleme::new(Code::PlusLaTacheCourante));
        }
        let en_cours = etat.travail.as_ref().is_some_and(Travail::en_cours);
        if let Some(serie) = etat.travail.as_ref().and_then(|t| t.serie.clone())
            && en_cours
        {
            etat.series.retain(|s| s.id != serie);
        }
        if let Some(t) = etat.travail.as_mut() {
            t.arreter();
        }
        drop(etat);
        Ok(self.etat_dit(false))
    }

    /// La carte rendue de nouveau après une libération ratée (`recover`). Dans une tâche à part, comme `accepter` : lâché
    /// par la page pendant que le moteur rend la carte, il laissait la création « releasing », la carte tenue pour
    /// toujours.
    pub async fn reprendre_la_carte(&self) -> Result<Value, Probleme> {
        let createur = self.clone();
        tokio::spawn(async move { createur.reprendre_la_carte_jusqu_au_bout().await })
            .await
            .map_err(Probleme::interne)?
    }

    async fn reprendre_la_carte_jusqu_au_bout(&self) -> Result<Value, Probleme> {
        let possible = {
            let etat = self.etat();
            !self.ferme()
                && etat
                    .travail
                    .as_ref()
                    .is_some_and(|t| t.bloque && matches!(t.etat, EtatTravail::Echouee | EtatTravail::Arretee))
        };
        if !possible {
            return Err(Probleme::new(Code::AucuneLiberationAReprendre));
        }
        if let Some(t) = self.etat().travail.as_mut() {
            t.etat = EtatTravail::Rendu;
        }
        match self.monde().moteur().liberer(None).await {
            Ok(_) => {
                let mut etat = self.etat();
                if let Some(t) = etat.travail.as_mut() {
                    t.bloque = false;
                    t.rendre_la_place();
                    t.erreur = (!t.erreur_de_creation.is_empty()).then(|| t.erreur_de_creation.clone());
                    t.etat = match (&t.erreur, t.annulation.est_annulee()) {
                        (Some(_), true) => EtatTravail::Arretee,
                        (Some(_), false) => EtatTravail::Echouee,
                        (None, _) => EtatTravail::Faite,
                    };
                    t.progression = t
                        .erreur
                        .clone()
                        .unwrap_or_else(|| "GPU libéré. Le modèle peut redémarrer.".into());
                }
                drop(etat);
                Ok(self.etat_dit(false).unwrap_or(Value::Null))
            }
            Err(probleme) => {
                if let Some(t) = self.etat().travail.as_mut() {
                    t.etat = EtatTravail::Echouee;
                    t.erreur = Some(probleme.texte());
                }
                Err(probleme)
            }
        }
    }

    /// Une création qui a échoué, proposée de nouveau avec les mêmes réglages (`again`, « Relancer ») ; `modifier` :
    /// « Modifier la proposition », qui attend « Générer ».
    pub async fn relancer(&self, id: &str, modifier: bool) -> Result<Value, Probleme> {
        self.ouvert()?;
        let faite = self.etat().faites.iter().find(|p| p.id == id).cloned();
        let Some(mut faite) = faite else {
            return Err(Probleme::new(Code::NePeutPlusEtreRelancee));
        };
        let workflow = self.monde().lire_workflow(faite.workflow.id().to_string()).await?;
        if workflow.empreinte() != faite.empreinte {
            return Err(Probleme::new(Code::WorkflowChangeDepuis));
        }
        if let Ok(mut arguments) = Self::arguments_de(&faite.appel)
            && arguments.shift_remove("series").is_some()
        {
            faite.appel["function"]["arguments"] = json!(moodix_core::json::ecrire(&Value::Object(arguments)));
        }
        faite.appel["id"] = json!(appel_neuf());
        faite.serie = None;
        if faite.depart == Depart::Suit {
            faite.depart = Depart::Seule;
        }
        faite.id = uuid::Uuid::new_v4().to_string();
        faite.jeton = uuid::Uuid::new_v4().to_string();
        faite.tour = uuid::Uuid::new_v4().to_string();
        faite.creee = Instant::now();
        faite.studio = false;
        faite.bobine = None;
        if modifier {
            faite.depart = Depart::Retenue;
        }
        let familles = self.monde().familles();
        let auto = self.depart_de(&faite).await;
        self.lire_la_carte(&mut faite).await;
        let vue = proposition::vue(&mut faite, self.monde(), &familles, auto);
        self.etat().garder(faite);
        Ok(vue)
    }

    /// « Relancer » une création ratée relue dans sa conversation (rouverte, la page rechargée) : retrouvée par son
    /// appel, avec les réglages qu'elle avait. Le créateur ne la connaît plus (Moodix relancé) : refusé, à celui qui
    /// demande de la proposer de nouveau.
    pub async fn relancer_l_appel(&self, conversation: &str, appel: &str, modifier: bool) -> Result<Value, Probleme> {
        let faite = self
            .etat()
            .faites
            .iter()
            .rev()
            .find(|p| p.conversation == conversation && p.appel.get("id").and_then(Value::as_str) == Some(appel))
            .map(|p| p.id.clone());
        match faite {
            Some(id) => self.relancer(&id, modifier).await,
            None => Err(Probleme::new(Code::NePeutPlusEtreRelancee)),
        }
    }

    /// « Refaire » d'une prise (`remake`) : la même création proposée de nouveau d'après sa fiche, avec une nouvelle
    /// graine.
    pub async fn refaire(&self, conversation: &str, id: &str, rang: usize) -> Result<Value, Probleme> {
        self.refaire_sous(conversation, id, rang, appel_neuf()).await
    }

    /// `refaire`, sous cet appel : une proposition de la file, reprise après un redémarrage, garde le sien.
    pub async fn refaire_sous(
        &self,
        conversation: &str,
        id: &str,
        rang: usize,
        appel: String,
    ) -> Result<Value, Probleme> {
        self.ouvert()?;
        if !est_uuid(conversation) || !est_uuid(id) {
            return Err(Probleme::new(Code::PriseInvalide));
        }
        let fiche = match self.fiche(conversation, id, true).await {
            Ok(fiche) => fiche,
            Err(probleme) if probleme.code == Code::PriseEffacee => return Err(probleme.statut(404)),
            Err(_) => return Err(Probleme::new(Code::RefaireDisparue).statut(404)),
        };
        let sortie = fiche.get("outputs").and_then(Value::as_array).and_then(|s| s.get(rang));
        if sortie.is_none_or(|s| moodix_store::js::vrai(s.get("removed"))) {
            return Err(Probleme::new(Code::RefaireDisparue).statut(404));
        }
        if moodix_store::js::vrai(fiche.get("parameters").and_then(|p| p.get("cloud"))) {
            return Err(Probleme::new(Code::PriseCloudPasRefaite));
        }
        let valeur = Value::Object(fiche.clone());
        if let Some(retenue) = moodix_agent::passages::refaire::retenue(&valeur) {
            return Err(retenue);
        }
        let workflow_id = moodix_agent::valeur::dit(
            fiche
                .get("parameters")
                .and_then(|p| p.get("replay_args"))
                .and_then(|r| r.get("workflow_id")),
        );
        let Ok(workflow) = self.monde().lire_workflow(workflow_id).await else {
            let nom = fiche
                .get("workflowName")
                .and_then(Value::as_str)
                .filter(|n| !n.is_empty())
                .unwrap_or("Son modèle");
            return Err(Probleme::new(Code::RefaireModele).avec("nom", nom));
        };
        let familles = self.monde().familles();
        let manifestes: Map<String, Value> = familles
            .manifestes
            .iter()
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        let verbe = moodix_agent::passages::refaire::verbe(&valeur, &workflow.en_valeur(), &manifestes)?;
        let Some(verbe) = verbe
            .as_str()
            .filter(|v| moodix_agent::textes::taches().contains_key(*v))
        else {
            return Err(Probleme::new(Code::RefaireAncienne));
        };
        // Un clip filmé de nouveau : demandé comme le Studio le demande, le même clip et la même caméra.
        let arguments = if verbe == moodix_agent::passages::refilm::REFILM {
            let filme = moodix_agent::passages::refaire::refilm_de_nouveau(&valeur);
            if filme.is_null() {
                return Err(Probleme::new(Code::RefaireAncienne));
            }
            filme
        } else {
            let mut arguments = Map::new();
            if let Some(prompt) = fiche.get("prompt").and_then(Value::as_str).filter(|p| !p.is_empty()) {
                arguments.insert("prompt".into(), json!(prompt.chars().take(4000).collect::<String>()));
            }
            let mut remake = Map::new();
            remake.insert("output".into(), json!(id));
            if rang != 0 {
                remake.insert("index".into(), json!(rang));
            }
            arguments.insert("remake".into(), Value::Object(remake));
            Value::Object(arguments)
        };
        let appel = json!({
            "id": appel,
            "type": "function",
            "function": { "name": verbe, "arguments": moodix_core::json::ecrire(&arguments) },
        });
        let messages = images_jointes_de(&fiche);
        self.proposer(
            &[appel],
            Contexte {
                conversation: conversation.to_string(),
                tour: uuid::Uuid::new_v4().to_string(),
                a_la_main: true,
                messages,
                refaite: Some((fiche, rang)),
                ..Contexte::default()
            },
        )
        .await
    }

    /// Une proposition amenée à la taille d'un film de la Bobine (`sized`) : une version finale quand c'est une grande
    /// image pour son modèle, puis cette taille même quand le modèle la laisse régler.
    pub async fn a_la_taille(&self, proposee: Value, taille: &Value) -> Value {
        let largeur = moodix_agent::valeur::entier(taille.get("width")).filter(|l| *l > 0);
        let hauteur = moodix_agent::valeur::entier(taille.get("height")).filter(|h| *h > 0);
        let id = proposee
            .get("requestId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let gardee = self.etat().proposition(&id).map(|p| p.taille_source.is_none());
        let (Some(largeur), Some(hauteur), Some(true)) = (largeur, hauteur, gardee) else {
            return proposee;
        };
        let mut maintenant = proposee;
        let reglable = |vue: &Value, cle: &str| {
            vue.get("plan")
                .and_then(|p| p.get("editable"))
                .and_then(|e| e.get("parameters"))
                .and_then(Value::as_array)
                .is_some_and(|l| {
                    l.iter()
                        .any(|item| item.get("key").and_then(Value::as_str) == Some(cle))
                })
        };
        let montre = |vue: &Value, cle: &str| {
            vue.get("plan")
                .and_then(|p| p.get("parameters"))
                .and_then(|p| p.get(cle))
                .and_then(Value::as_f64)
                .unwrap_or(0.0)
        };
        let finale_possible = maintenant
            .get("plan")
            .and_then(|p| p.get("editable"))
            .and_then(|e| e.get("stages"))
            .and_then(Value::as_array)
            .is_some_and(|s| s.iter().any(|x| x.as_str() == Some("final")));
        let etape = maintenant
            .get("plan")
            .and_then(|p| p.get("parameters"))
            .and_then(|p| p.get("stage"))
            .cloned();
        if finale_possible
            && etape.as_ref().and_then(Value::as_str) != Some("final")
            && (largeur * hauteur) as f64 > montre(&maintenant, "width") * montre(&maintenant, "height") * 1.5
        {
            match self.reviser_par(&maintenant, json!({ "stage": "final" })).await {
                Ok(v) => maintenant = v,
                Err(_) => return maintenant,
            }
        }
        if (montre(&maintenant, "width") != largeur as f64 || montre(&maintenant, "height") != hauteur as f64)
            && reglable(&maintenant, "width")
            && reglable(&maintenant, "height")
            && let Ok(v) = self
                .reviser_par(&maintenant, json!({ "width": largeur, "height": hauteur }))
                .await
        {
            maintenant = v;
        }
        maintenant
    }

    async fn reviser_par(&self, vue: &Value, changements: Value) -> Result<Value, Probleme> {
        self.reviser(&json!({
            "requestId": vue.get("requestId"),
            "approvalToken": vue.get("approvalToken"),
            "edits": changements,
        }))
        .await
    }

    /// Ce qu'une proposition juste faite serait, et en combien de temps (`foreseen`) ; la proposition est oubliée.
    pub async fn prevue(&self, proposee: &Value) -> Value {
        let id = proposee.get("requestId").and_then(Value::as_str).unwrap_or_default();
        let gardee = self.etat().retirer(id);
        let nom = proposee.get("workflowName").cloned().unwrap_or(json!(""));
        let Some(gardee) = gardee else {
            let mut vue = Map::new();
            vue.insert("workflowName".into(), nom);
            if let Some(manque) = proposee.get("missing").filter(|m| moodix_store::js::vrai(Some(m))) {
                vue.insert(
                    "missing".into(),
                    if manque.is_object() {
                        manque.clone()
                    } else {
                        json!(true)
                    },
                );
            }
            return Value::Object(vue);
        };
        let parametres = gardee.parametres();
        let images = moodix_agent::valeur::fini(parametres.get("frames")).unwrap_or(0.0);
        let fps = moodix_agent::valeur::fini(parametres.get("fps")).unwrap_or(0.0);
        let secondes = (!gardee.suite() && images > 0.0 && fps > 0.0).then(|| (images / fps * 1000.0).round() / 1000.0);
        let attendue = self
            .durees()
            .await
            .attendue(gardee.workflow.id(), &parametres, gardee.entrees.len());
        let mut vue = Map::new();
        vue.insert("workflowName".into(), json!(gardee.workflow.nom()));
        if let Some(s) = secondes {
            vue.insert("seconds".into(), moodix_core::json::nombre(s));
        }
        if let Some(a) = attendue {
            vue.insert(
                "expected".into(),
                json!({ "seconds": moodix_core::json::nombre(a.secondes), "exact": a.exacte }),
            );
        }
        Value::Object(vue)
    }

    /// La proposition pour laquelle un guide de maquette est dessiné (`guideWanted`).
    pub fn guide_voulu(&self, id: &str) -> Result<Map<String, Value>, Probleme> {
        let mut etat = self.etat();
        let proposition = match etat.proposition(id) {
            Some(p) if p.vivante(Instant::now()) => p,
            Some(_) | None => return Err(Probleme::new(Code::AppelExpire)),
        };
        if proposition.maquette.is_none() {
            return Err(Probleme::new(Code::PasDeMaquette));
        }
        Ok(proposition.parametres())
    }

    /// Le guide écrit, donné à sa proposition : de sa taille et de sa longueur (`attachGuide`).
    pub fn donner_le_guide(
        &self,
        id: &str,
        guide: &Path,
        largeur: u32,
        hauteur: u32,
        images: u32,
        camera: Option<Value>,
    ) -> Result<Value, Probleme> {
        let parametres = self.guide_voulu(id)?;
        let lu = |cle: &str| moodix_agent::valeur::entier(parametres.get(cle));
        if lu("width") != Some(i64::from(largeur))
            || lu("height") != Some(i64::from(hauteur))
            || lu("frames") != Some(i64::from(images))
        {
            return Err(Probleme::new(Code::MaquetteNeCorrespondPas));
        }
        if let Some(p) = self.etat().proposition(id) {
            p.maquette = Some(Maquette::Guidee(proposition::Guide {
                chemin: guide.to_string_lossy().into_owned(),
                camera,
            }));
        }
        Ok(json!({ "attached": true, "width": largeur, "height": hauteur, "frames": images }))
    }
}

/// Les paramètres d'une prise dans l'ordre de `#saveRecord` : ceux du travail (ce que le moteur a fait à leur place),
/// ce qu'il a fait de plus, ce que la création ajoute ; ses durées après l'empreinte du workflow, sa suite après ses
/// versions, le prompt réécrit à la fin.
fn ordonner(
    parametres: &Map<String, Value>,
    faits: &Map<String, Value>,
    durees: Option<&Value>,
    suite: Option<Value>,
    utilise: Option<String>,
) -> Map<String, Value> {
    const APRES_LA_SUITE: [&str; 9] = [
        "user_overrides",
        "routing_notes",
        "styles",
        "seed_given",
        "camera",
        "camera_prompt",
        "cast_prompt",
        "refilm",
        "maquette",
    ];
    let mut rangee = Map::new();
    let mut ajoutes = false;
    let mut suite = suite;
    for (cle, valeur) in parametres {
        if cle == "reference_count" && !ajoutes {
            for (fait, v) in faits {
                if !rangee.contains_key(fait) {
                    rangee.insert(fait.clone(), v.clone());
                }
            }
            ajoutes = true;
        }
        if ajoutes
            && APRES_LA_SUITE.contains(&cle.as_str())
            && let Some(s) = suite.take()
        {
            rangee.insert("continuation".into(), s);
        }
        let valeur = if ajoutes {
            valeur
        } else {
            faits.get(cle).unwrap_or(valeur)
        };
        rangee.insert(cle.clone(), valeur.clone());
        if cle == "workflow_digest"
            && let Some(durees) = durees
        {
            let moteur = durees.get("engine_ms").cloned().unwrap_or(Value::Null);
            rangee.insert("generation_duration_ms".into(), moteur.clone());
            rangee.insert("runner_duration_ms".into(), moteur);
            // Le temps entier, seulement quand il a été compté (une prise reprise au lancement n'a que celui du moteur).
            if durees.get("total_ms").is_some() {
                rangee.insert("generation_time".into(), durees.clone());
            }
        }
    }
    if let Some(s) = suite {
        rangee.insert("continuation".into(), s);
    }
    if let Some(utilise) = utilise {
        rangee.insert("expanded_prompt".into(), json!(utilise));
    }
    rangee
}
