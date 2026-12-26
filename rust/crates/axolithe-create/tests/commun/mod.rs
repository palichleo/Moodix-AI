//! Le monde factice des essais de la création et de l'outil de comparaison : les workflows livrés (runner/), un
//! registre où chaque fichier est là (sous un chemin factice), un moteur qui garde chaque travail reçu et écrit une
//! vraie petite image PNG avec sa fiche (comme runner/media.py), et pas de modèle de chat local.

#![allow(
    dead_code,
    reason = "partagé par plusieurs essais et par l'outil de comparaison, chacun en prend une part"
)]

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use axolithe_core::file::File;
use axolithe_core::{Annulation, Code, Probleme};
use axolithe_create::distant::creation::Proposer;
use axolithe_create::monde::{
    Besoin, CarteChoisie, Directeur, Dirige, Dirigee, Futur, ModeleDeChat, Monde, Moteur, PasDeModeleLocal,
};
use axolithe_create::{Createur, OptionsCreateur};
use axolithe_machine::eveil::{Eveil, Veille};
use axolithe_media::image_fixe::{ImageFixe, Laquelle};
use axolithe_models::familles::{self, Familles};
use axolithe_models::workflows::Workflow;
use axolithe_models::workflows::catalogue::{Catalogue, Etat};
use axolithe_models::workflows::travail::{DemandeFichier, EchecFichier, Fichiers, Options, Trouve};
use axolithe_store::Base;
use serde_json::{Map, Value, json};
use tokio::sync::{Notify, mpsc};

/// Un PNG de 1 × 1 pixel.
pub const PNG: [u8; 67] = [
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00,
    0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4, 0x89, 0x00, 0x00, 0x00, 0x0A, 0x49,
    0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00, 0x00,
    0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
];

/// Le dépôt (pour runner/).
pub fn depot() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..")
}

/// Le registre factice : chaque fichier est là, sous `<racine>/<sorte>/<id>` ; un composant non fixé, celui du dossier.
pub struct FauxFichiers {
    pub racine: PathBuf,
}

impl Fichiers for FauxFichiers {
    fn resoudre(&self, id: &str, demande: DemandeFichier<'_>) -> Result<Trouve, EchecFichier> {
        Ok(Trouve {
            chemin: self.racine.join(demande.sorte).join(id),
            automatique: false,
            vocabulaire: None,
        })
    }

    fn choisir(&self, sorte: &str, _famille: &str, _encodeur: Option<&Path>) -> Option<Trouve> {
        Some(Trouve {
            chemin: self.racine.join("auto").join(sorte),
            automatique: true,
            vocabulaire: None,
        })
    }

    fn vocabulaire_encodeur(&self, _chemin: &Path) -> Option<i64> {
        None
    }
}

/// Ce que le moteur factice fait d'une création.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Conduite {
    /// Il écrit l'image et répond.
    Reussit,
    /// Il attend d'être arrêté (ou relâché), en laissant un fichier à moitié écrit.
    Attend,
    /// Il écrit l'image et sa fiche, puis ne répond jamais (le serveur tué juste après).
    EcritPuisSeTait,
    /// Il échoue, dans les mots du moteur.
    Echoue,
    /// La mémoire de la carte ne suffit pas.
    SansMemoire,
    /// La mémoire de la carte ne suffit pas, celle de la plus grande si.
    TropPetite,
    /// Il écrit l'image et sa fiche, puis échoue (un plantage en rendant la carte).
    EcritPuisEchoue,
    /// Il écrit la fiche, mais pas l'image entière (restée `.png.tmp`), puis échoue.
    FicheSansFichier,
}

pub struct MoteurFaux {
    pub sorties: PathBuf,
    pub fiches: PathBuf,
    pub recus: Mutex<Vec<Value>>,
    pub conduite: Mutex<Conduite>,
    pub relache: Notify,
    pub liberations: Mutex<u32>,
    /// Le temps que le moteur met à se dire prêt (un moteur froid : une quinzaine de secondes) ; arrêté, il répond
    /// aussitôt.
    pub demarrage: Mutex<std::time::Duration>,
    /// Le temps que le moteur met à rendre la carte, et s'il échoue à la rendre.
    pub liberation: Mutex<(std::time::Duration, bool)>,
    /// La carte que la création prend, par son rang.
    pub carte: std::sync::atomic::AtomicU32,
    /// La plus grande carte, quand celle prise n'est pas elle ; et celles que les créations ont prises, dans l'ordre.
    pub grande: Mutex<Option<CarteChoisie>>,
    pub prises: Mutex<Vec<u32>>,
}

impl MoteurFaux {
    pub fn recus(&self) -> Vec<Value> {
        self.recus.lock().unwrap().clone()
    }

    /// Une vidéo en MP4 dans son dossier (de quoi en faire la suite), le reste en PNG.
    fn ecrire(&self, travail: &Value) -> Value {
        let nom = travail.get("outputName").and_then(Value::as_str).unwrap_or("sans-nom");
        let (sous_dossier, fin) = if travail.get("mediaType").and_then(Value::as_str) == Some("video") {
            ("video", "mp4")
        } else {
            ("image", "png")
        };
        let dossier = self.sorties.join(sous_dossier);
        std::fs::create_dir_all(&dossier).unwrap();
        std::fs::write(dossier.join(format!("{nom}.{fin}")), PNG).unwrap();
        // La taille demandée (1 × 1 quand le travail n'en dit pas) : une vidéo faite ici se prolonge.
        let cote = |cle: &str| {
            travail
                .get("parameters")
                .and_then(|p| p.get(cle))
                .and_then(Value::as_u64)
                .unwrap_or(1)
        };
        let resultat = json!({
            "jobId": travail.get("id"),
            "outputs": [{ "filename": format!("{nom}.{fin}"), "subfolder": sous_dossier, "type": "output", "width": cote("width"), "height": cote("height") }],
            "metadata": { "parameters": travail.get("parameters") },
        });
        std::fs::create_dir_all(&self.fiches).unwrap();
        std::fs::write(self.fiches.join(format!("{nom}.json")), resultat.to_string()).unwrap();
        resultat
    }
}

impl Moteur for MoteurFaux {
    fn choisir(&self, _besoin: Besoin) -> Futur<'_, CarteChoisie> {
        Box::pin(async {
            CarteChoisie {
                rang: self.carte.load(std::sync::atomic::Ordering::SeqCst),
                ..CarteChoisie::default()
            }
        })
    }

    fn prendre(&self, carte: CarteChoisie) {
        self.prises.lock().unwrap().push(carte.rang);
    }

    fn plus_grande(&self) -> Option<CarteChoisie> {
        let grande = self.grande.lock().unwrap().clone()?;
        (self.prises.lock().unwrap().last() != Some(&grande.rang)).then_some(grande)
    }

    fn pret<'a>(&'a self, arret: &'a Annulation) -> Futur<'a, Result<bool, Probleme>> {
        Box::pin(async {
            let demarrage = *self.demarrage.lock().unwrap();
            tokio::select! {
                () = tokio::time::sleep(demarrage) => {}
                () = arret.annulee() => {}
            }
            Ok(true)
        })
    }

    fn verifier(&self, _travail: Value, _arret: Annulation) -> Futur<'_, Result<Value, Probleme>> {
        Box::pin(async { Ok(json!({ "ok": true })) })
    }

    fn generer(
        &self,
        travail: Value,
        arret: Annulation,
        progression: mpsc::UnboundedSender<Value>,
    ) -> Futur<'_, Result<Value, Probleme>> {
        Box::pin(async move {
            self.recus.lock().unwrap().push(travail.clone());
            let _ = progression.send(json!({ "step": 1, "total": 2 }));
            let conduite = *self.conduite.lock().unwrap();
            match conduite {
                Conduite::Reussit => Ok(self.ecrire(&travail)),
                // Seule la plus grande carte la tient.
                Conduite::TropPetite if self.plus_grande().is_none() => Ok(self.ecrire(&travail)),
                Conduite::Echoue => Err(Probleme::new(Code::PythonDit).avec("message", "le moteur a échoué")),
                Conduite::SansMemoire | Conduite::TropPetite => Err(Probleme::new(Code::PythonDit).avec(
                    "message",
                    "CUDA out of memory. Tried to allocate 2.00 GiB. GPU 0 has a total capacity of 16.00 GiB",
                )),
                Conduite::EcritPuisEchoue => {
                    self.ecrire(&travail);
                    Err(Probleme::new(Code::PythonDit).avec("message", "le moteur s'est arrêté net"))
                }
                Conduite::FicheSansFichier => {
                    self.ecrire(&travail);
                    let nom = travail.get("outputName").and_then(Value::as_str).unwrap_or("sans-nom");
                    let image = self.sorties.join("image");
                    std::fs::rename(image.join(format!("{nom}.png")), image.join(format!("{nom}.png.tmp"))).unwrap();
                    Err(Probleme::new(Code::PythonDit).avec("message", "le moteur s'est arrêté net"))
                }
                Conduite::EcritPuisSeTait => {
                    self.ecrire(&travail);
                    arret.annulee().await;
                    Err(Probleme::new(Code::GenerationArretee))
                }
                Conduite::Attend => {
                    let nom = travail.get("outputName").and_then(Value::as_str).unwrap_or("sans-nom");
                    std::fs::create_dir_all(&self.sorties).unwrap();
                    std::fs::write(self.sorties.join(format!("{nom}.png.tmp")), b"moitie").unwrap();
                    tokio::select! {
                        () = arret.annulee() => Err(Probleme::new(Code::GenerationArretee)),
                        () = self.relache.notified() => Ok(self.ecrire(&travail)),
                    }
                }
            }
        })
    }

    fn liberer(&self, _reserve: Option<u64>) -> Futur<'_, Result<Value, Probleme>> {
        Box::pin(async {
            *self.liberations.lock().unwrap() += 1;
            let (duree, echoue) = *self.liberation.lock().unwrap();
            tokio::time::sleep(duree).await;
            if echoue {
                return Err(Probleme::new(Code::PythonDit).avec("message", "la carte n'est pas rendue"));
            }
            Ok(json!({ "released": true }))
        })
    }
}

/// Le monde factice.
pub struct MondeFaux {
    pub familles: Arc<Familles>,
    pub catalogue: Catalogue,
    pub fichiers: FauxFichiers,
    pub capacites: Map<String, Value>,
    pub moteur: Arc<MoteurFaux>,
    pub chat: Arc<dyn ModeleDeChat>,
    /// Le temps que met la lecture d'un workflow (un disque lent).
    pub lecture: Mutex<std::time::Duration>,
    /// Ce que « Télécharger » ferait venir d'un workflow livré qui n'est pas prêt (`offerOf`) ; rien sinon.
    pub offre: Option<Value>,
    /// Le dossier des LoRA de l'utilisateur (vide tant qu'un essai n'y met rien).
    pub loras: PathBuf,
    /// Le modèle choisi par défaut (Paramètres › Modèles), que le directeur donne à un appel qui n'en nomme pas.
    pub par_defaut: Mutex<Option<String>>,
}

impl Directeur for MondeFaux {
    fn diriger<'a>(&'a self, demande: Dirigee<'a>) -> Futur<'a, Result<Option<Dirige>, Probleme>> {
        Box::pin(async move {
            let choisi = self.par_defaut.lock().unwrap().clone();
            let choisi = choisi.filter(|_| !demande.arguments.contains_key("workflow"));
            Ok(choisi.map(|id| {
                let mut arguments = demande.arguments.clone();
                arguments.insert("workflow".into(), json!(id));
                Dirige::Local {
                    arguments,
                    notes: Vec::new(),
                }
            }))
        })
    }

    fn proposer_cloud(&self, _entree: Value, _demande: Proposer) -> Futur<'_, Result<Value, Probleme>> {
        Box::pin(async { Err(Probleme::new(Code::AppelExpire)) })
    }
}

impl Monde for MondeFaux {
    fn directeur(&self) -> Option<&dyn Directeur> {
        Some(self)
    }

    fn workflows(&self) -> Futur<'_, Result<Vec<Value>, Probleme>> {
        Box::pin(async move {
            Ok(self
                .catalogue
                .liste(&self.familles, &Etat::default(), None, &self.fichiers, &self.capacites)?
                .0)
        })
    }

    fn lire_workflow(&self, id: String) -> Futur<'_, Result<Workflow, Probleme>> {
        Box::pin(async move {
            let lecture = *self.lecture.lock().unwrap();
            tokio::time::sleep(lecture).await;
            self.catalogue.lire(&id, &self.familles, &Etat::default(), None)
        })
    }

    fn preparer(&self, workflow: Workflow, arguments: Value, options: Options) -> Futur<'_, Result<Value, Probleme>> {
        Box::pin(async move {
            Catalogue::preparer(workflow, &arguments, &self.fichiers, &options, &self.familles).map(|(_, t)| t)
        })
    }

    fn familles(&self) -> Arc<Familles> {
        self.familles.clone()
    }

    fn noms_des_loras(&self) -> HashMap<String, String> {
        HashMap::new()
    }

    fn offre(&self, _workflow: Value) -> Futur<'_, Option<Value>> {
        Box::pin(async { self.offre.clone() })
    }

    fn lora_de_la_maquette(&self) -> Futur<'_, Result<PathBuf, Probleme>> {
        Box::pin(async { Ok(self.loras.join("layout")) })
    }

    fn etat_de_la_maquette(&self) -> Futur<'_, Option<Map<String, Value>>> {
        Box::pin(async { Some(Map::new()) })
    }

    fn dossiers_lora(&self) -> Vec<PathBuf> {
        vec![self.loras.clone()]
    }

    fn moteur(&self) -> &dyn Moteur {
        self.moteur.as_ref()
    }

    fn chat(&self) -> &dyn ModeleDeChat {
        self.chat.as_ref()
    }

    /// Le moteur factice écrit une image sous le nom d'une vidéo : elle ne se lit pas.
    fn image_de_video(&self, _chemin: PathBuf, _laquelle: Laquelle) -> Futur<'_, Result<ImageFixe, Probleme>> {
        Box::pin(async {
            Err(Probleme::new(Code::RaisonDite).avec("raison", "le fichier de cette vidéo est illisible"))
        })
    }

    fn apercu(&self, reference: &Map<String, Value>, _conversation: &str, media: &str) -> Option<String> {
        let prise = reference.get("output_id")?.as_str()?;
        Some(format!("/apercu/{media}/{prise}"))
    }
}

/// Un banc : un dossier de données, une base, un créateur sur le monde factice.
pub struct Banc {
    pub monde: Arc<MondeFaux>,
    pub dossier: PathBuf,
    pub base: Base,
    pub createur: Createur,
    pub moteur: Arc<MoteurFaux>,
    pub file: Arc<File>,
    pub veille: VeilleFausse,
}

/// La veille de l'ordinateur, notée au lieu d'être demandée au système.
#[derive(Clone, Default)]
pub struct VeilleFausse(Arc<Mutex<Vec<&'static str>>>);

impl VeilleFausse {
    pub fn journal(&self) -> Vec<&'static str> {
        self.0.lock().unwrap().clone()
    }

    pub async fn attendre_le_journal(&self, attendu: &[&str]) {
        axolithe_essais::attendre_que("la veille", async || {
            let vu = self.journal();
            if vu == attendu { Ok(()) } else { Err(format!("{vu:?}")) }
        })
        .await;
    }
}

impl Veille for VeilleFausse {
    fn retenir(&self) {
        self.0.lock().unwrap().push("retenue");
    }

    fn rendre(&self) {
        self.0.lock().unwrap().push("rendue");
    }
}

impl Banc {
    /// La fin de la création en cours.
    pub async fn fini(&self) -> Value {
        axolithe_essais::attendre_que("la fin de la création", async || {
            let etat = self.createur.etat_dit(false).unwrap_or_default();
            if matches!(etat["state"].as_str(), Some("done" | "error" | "cancelled")) {
                Ok(etat)
            } else {
                Err(etat)
            }
        })
        .await
    }
}

/// Un créateur sur ce dossier (un second lancement prend le même).
pub fn banc_dans(dossier: &Path) -> Banc {
    banc_avec_chat(dossier, Arc::new(PasDeModeleLocal))
}

/// Le temps laissé à la page entre deux images d'une série, et à la création suivante avant de rendre la carte.
const COURT: std::time::Duration = std::time::Duration::from_millis(50);
/// La veille rendue dès la dernière garde : ce que les essais lisent est à jour.
const SANS_REPIT: std::time::Duration = std::time::Duration::ZERO;

/// Un créateur sur ce dossier, avec ce modèle de chat.
pub fn banc_avec_chat(dossier: &Path, chat: Arc<dyn ModeleDeChat>) -> Banc {
    banc_complet(dossier, chat, None, None, COURT, SANS_REPIT)
}

/// La même chose, avec ce temps laissé à la page entre deux images d'une série.
pub fn banc_qui_attend_la_suivante(
    dossier: &Path,
    chat: Arc<dyn ModeleDeChat>,
    entre_deux_images: std::time::Duration,
) -> Banc {
    banc_complet(dossier, chat, None, None, entre_deux_images, SANS_REPIT)
}

/// Un créateur sur ce dossier, où les familles de `capacites` sont dites comme elles (les autres prêtes), et où un
/// workflow qui n'est pas prêt offre `offre` à télécharger.
pub fn banc_dans_le_monde(dossier: &Path, capacites: Option<Map<String, Value>>, offre: Option<Value>) -> Banc {
    banc_complet(dossier, Arc::new(PasDeModeleLocal), capacites, offre, COURT, SANS_REPIT)
}

/// Un créateur dont la veille attend ce répit après la dernière garde (les autres la rendent aussitôt).
pub fn banc_au_repit(dossier: &Path, repit: std::time::Duration) -> Banc {
    banc_complet(dossier, Arc::new(PasDeModeleLocal), None, None, COURT, repit)
}

fn banc_complet(
    dossier: &Path,
    chat: Arc<dyn ModeleDeChat>,
    dites: Option<Map<String, Value>>,
    offre: Option<Value>,
    entre_deux_images: std::time::Duration,
    repit: std::time::Duration,
) -> Banc {
    let donnees = dossier.join("donnees");
    let sorties = dossier.join("sorties");
    std::fs::create_dir_all(&donnees).unwrap();
    let base = Base::ouvrir(&donnees.join("axolithe.sqlite")).unwrap();
    let familles = Arc::new(familles::lire(&depot().join("runner/families")).unwrap());
    let mut capacites: Map<String, Value> = familles
        .manifestes
        .keys()
        .map(|nom| (nom.clone(), json!({ "ready": true })))
        .collect();
    capacites.extend(dites.unwrap_or_default());
    let utilisateur = dossier.join("workflows");
    std::fs::create_dir_all(&utilisateur).unwrap();
    let catalogue = Catalogue::new(&utilisateur, Some(&depot().join("runner/workflows")));
    let moteur = Arc::new(MoteurFaux {
        sorties: sorties.clone(),
        fiches: donnees.join("output-manifests"),
        recus: Mutex::new(Vec::new()),
        conduite: Mutex::new(Conduite::Reussit),
        relache: Notify::new(),
        liberations: Mutex::new(0),
        demarrage: Mutex::new(std::time::Duration::ZERO),
        liberation: Mutex::new((std::time::Duration::ZERO, false)),
        carte: std::sync::atomic::AtomicU32::new(0),
        grande: Mutex::new(None),
        prises: Mutex::new(Vec::new()),
    });
    let racine = if cfg!(windows) {
        PathBuf::from("C:\\faux")
    } else {
        PathBuf::from("/faux")
    };
    let monde = Arc::new(MondeFaux {
        familles,
        catalogue,
        fichiers: FauxFichiers { racine },
        capacites,
        moteur: moteur.clone(),
        chat,
        lecture: Mutex::new(std::time::Duration::ZERO),
        offre,
        loras: dossier.join("loras"),
        par_defaut: Mutex::new(None),
    });
    let file = File::new();
    let veille = VeilleFausse::default();
    let createur = Createur::new(
        OptionsCreateur {
            base: base.clone(),
            session: Arc::default(),
            file: file.clone(),
            eveil: Eveil::avec(veille.clone(), repit),
            donnees: donnees.clone(),
            sorties,
            historique: donnees.join("history"),
            version: "essai".into(),
            garde: COURT,
            entre_deux_images,
        },
        monde.clone(),
    );
    let monde_garde = monde;
    Banc {
        monde: monde_garde,
        dossier: dossier.to_path_buf(),
        base,
        createur,
        moteur,
        file,
        veille,
    }
}

/// L'identifiant du workflow livré d'une famille.
pub fn workflow_de(famille: &str) -> String {
    for entree in std::fs::read_dir(depot().join("runner/workflows")).unwrap().flatten() {
        let lu: Value = serde_json::from_slice(&std::fs::read(entree.path()).unwrap()).unwrap();
        if lu.get("pipeline").and_then(Value::as_str) == Some(famille) {
            return lu["id"].as_str().unwrap().to_string();
        }
    }
    panic!("pas de workflow livré pour {famille}");
}

/// Le monde factice d'un banc.
pub fn monde_de(banc: &Banc) -> Arc<MondeFaux> {
    banc.monde.clone()
}

/// Un modèle de chat de cet ordinateur : il laisse la carte, puis y revient ; ce qu'il fait est noté.
pub struct ChatFaux {
    pub arrete: std::sync::atomic::AtomicBool,
    /// Il se charge jusqu'à ce que l'essai le dise revenu ; rien : aussitôt.
    pub charge: Option<Notify>,
    pub journal: Mutex<Vec<&'static str>>,
    /// Tout entier sur d'autres cartes que celle des créations.
    pub a_part: std::sync::atomic::AtomicBool,
}

impl ChatFaux {
    pub fn new() -> Self {
        ChatFaux {
            arrete: std::sync::atomic::AtomicBool::new(false),
            charge: None,
            journal: Mutex::new(Vec::new()),
            a_part: std::sync::atomic::AtomicBool::new(false),
        }
    }

    /// Le même, long à revenir : `charge` dit quand il l'est.
    pub fn long_a_revenir() -> Self {
        ChatFaux {
            charge: Some(Notify::new()),
            ..ChatFaux::new()
        }
    }

    /// Ce qu'il a fait, une fois qu'il l'a fait en entier.
    pub async fn attendre_le_journal(&self, attendu: &[&'static str]) {
        axolithe_essais::attendre_que(&format!("le modèle de chat : {attendu:?}"), async || {
            let journal = self.journal();
            if journal == attendu {
                Ok(())
            } else {
                Err(format!("{journal:?}"))
            }
        })
        .await;
    }

    pub fn noter(&self, quoi: &'static str) {
        self.journal.lock().unwrap().push(quoi);
    }

    pub fn journal(&self) -> Vec<&'static str> {
        self.journal.lock().unwrap().clone()
    }
}

impl ModeleDeChat for ChatFaux {
    fn local(&self) -> bool {
        true
    }

    fn arrete(&self) -> bool {
        self.arrete.load(std::sync::atomic::Ordering::SeqCst)
    }

    fn a_part(&self) -> bool {
        self.a_part.load(std::sync::atomic::Ordering::SeqCst)
    }

    fn ceder(&self) -> Futur<'_, bool> {
        Box::pin(async {
            self.noter("cédé");
            !self.arrete.swap(true, std::sync::atomic::Ordering::SeqCst)
        })
    }

    fn reprendre(&self, etait: bool) -> Futur<'_, Result<(), Probleme>> {
        Box::pin(async move {
            // Comme `Moteurs::reprendre_la_carte` : rien s'il n'était pas là.
            if !etait {
                return Ok(());
            }
            self.noter("revient");
            if let Some(charge) = &self.charge {
                charge.notified().await;
            }
            self.arrete.store(false, std::sync::atomic::Ordering::SeqCst);
            self.noter("revenu");
            Ok(())
        })
    }

    fn octets(&self) -> u64 {
        1
    }
}

/// La Création de cet ordinateur en « Tout autoriser ».
pub async fn tout_autoriser(banc: &Banc) {
    let mut reglages = banc.createur.reglages().await;
    reglages.niveaux_creation.local = axolithe_create::reglages::Niveau::ToutAutoriser;
    let garde = axolithe_create::reglages::verifier(&serde_json::to_value(&reglages).unwrap()).unwrap();
    axolithe_store::reglages::ecrire(
        &banc.base,
        axolithe_store::reglages::Cle::Generation,
        &Value::Object(garde),
    )
    .await
    .unwrap();
}
