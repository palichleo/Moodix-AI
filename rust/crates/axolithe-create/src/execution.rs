//! Accepter, lancer, suivre et arrêter une création, puis rendre la carte (`execute`, `run`, `#prepareJob`,
//! `#stageReferences`, `#handBackGpu`, `cancel`, `recover`, `status`, `preview`, `yieldGpu`, `#keep` de
//! lib/tool-runtime.mjs, `client()` et `ownJob` de lib/generation-service.mjs).

use std::path::{Path, PathBuf};
use std::time::Instant;

use axolithe_core::file::{Acces, Demande, Genre, Lieu, Place, Politique, Refus};
use axolithe_core::{Annulation, Code, Probleme};
use axolithe_store::en_cours;
use axolithe_store::prises;
use serde_json::{Map, Value, json};
use tokio::sync::mpsc;

use crate::Media;
use crate::createur::Createur;
use crate::durees::{Durees, Horloge};
use crate::proposition::{self, Depart, Maquette, Proposition, Vie};
use crate::reglages::{Niveau, ReglagesGeneration};
use crate::travail::{Apercu, EtatTravail, Travail};

/// Le délai donné au moteur pour rendre la carte, compté dès qu'il en a le tour (`RELEASE_TIMEOUT_MS`).
pub const DELAI_DE_LIBERATION: std::time::Duration = std::time::Duration::from_secs(90);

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

    pub(crate) async fn durees(&self) -> Durees {
        Durees::lire(
            axolithe_store::reglages::lire(&self.options().base, axolithe_store::reglages::Cle::DureesGeneration)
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

    /// `accepter`, pour qui la suit ensuite jusqu'à sa fin : arrêtée (ou Axolithe fermé) pendant que le moteur démarrait ou la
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
        let proposition = self
            .etat()
            .proposition(&acceptation.id)
            .cloned()
            .ok_or_else(|| Probleme::new(Code::AppelExpire))?;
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
                Probleme::new(Code::ReglageChangeAttendGenerer).drapeaux(axolithe_core::erreur::Drapeaux {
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
                axolithe_core::file::Genre::Dictee | axolithe_core::file::Genre::Voix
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
                Refus::Occupe { .. } => Probleme::new(Code::OperationGpuEnCours),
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
            // Partie, elle n'attend plus rien : « Relancer » et la suivante d'une série repartent de celle-ci.
            proposition.vie = Vie::Proposee;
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
                        let _ = axolithe_store::references::utiliser(&base, &ids).await;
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
                axolithe_store::references::active(&self.options().base, id).await?;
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
            let place = axolithe_agent::valeur::dit(entree.get("input"));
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
                    .map(|p| axolithe_agent::valeur::dit(Some(p)))
                    .unwrap_or_default();
                parametres.insert(
                    "prompt".into(),
                    json!(axolithe_agent::camera::avec_camera(&prompt, camera)),
                );
            }
            // La caméra d'un clip filmé de nouveau : ses poses et le point autour duquel elle tourne, lus par le moteur.
            if let Some(refilm) = &proposition.refilm
                && let Value::Object(poses) =
                    axolithe_agent::passages::refilm::parametres(&refilm.camera, Some(&refilm.clip))
            {
                parametres.extend(poses);
            }
        }
        let nom_de_sortie = axolithe_store::medias::nom_de_creation(proposition.workflow.nom());
        travail.insert("outputName".into(), json!(nom_de_sortie));
        let places = axolithe_models::workflows::travail::places_decrites(&proposition.workflow);
        let references: Vec<Value> = proposition
            .entrees
            .iter()
            .map(|e| {
                let place = axolithe_agent::valeur::dit(e.get("input"));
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
            axolithe_agent::passages::maquette::fiche_ic_de_taille(taille, &tailles)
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
        if !axolithe_engines::python::echec::carte_trop_petite(&probleme.texte()) {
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
                            let fini = |cle: &str| axolithe_agent::valeur::fini(parametres.get(cle));
                            let explique = axolithe_engines::python::echec::expliquer(
                                &probleme.texte(),
                                &axolithe_engines::python::echec::Travail {
                                    media: match proposition.media {
                                        Media::Video => axolithe_engines::python::echec::Media::Video,
                                        Media::Audio => axolithe_engines::python::echec::Media::Son,
                                        Media::Image | Media::Objet => axolithe_engines::python::echec::Media::Image,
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
            !proposition.studio && proposition.conversation != axolithe_store::prises::STUDIO_ID && local && !reste;
        let entre = {
            let etat = self.etat();
            let erreur = etat.travail.as_ref().is_some_and(|t| t.erreur.is_some());
            let reste_a_faire = proposition
                .serie
                .as_ref()
                .and_then(|s| etat.series.iter().find(|x| x.id == s.serie))
                .is_some_and(crate::createur::Serie::reste);
            recharger && !erreur && !self.ferme() && reste_a_faire
        };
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
            if let Some(progression) = axolithe_engines::python::progression::lire_progression(valeur.clone())
                && let axolithe_engines::python::progression::Progression::Apercu { octets, mime } = progression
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
            let _ = axolithe_store::reglages::ecrire(
                &self.options().base,
                axolithe_store::reglages::Cle::DureesGeneration,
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
}
