//! L'ordinateur en direct, pour Paramètres › Application › Ordinateur et moteurs (lib/system-live.mjs) : quatre
//! cases (la carte, la mémoire, le processeur, le disque des modèles), trois courbes sur les cinq dernières minutes
//! (la mémoire de la carte, sa charge, la mémoire vive) et qui tenait la carte.
//!
//! Mesuré seulement pendant que la page est ouverte : sa première question lance un `nvidia-smi` qui écrit une
//! ligne par seconde (`-lms 1000`), la mémoire vive est lue avec ; les mesures s'arrêtent quinze secondes après la
//! dernière question, et ce qui a été mesuré part avec elles. Sans carte NVIDIA, la mémoire de l'ordinateur seule.
//! Ce qui ne se lit pas n'est pas dit (pas d'AMD, pas de carte de Mac).

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use serde_json::{Map, Value, json};
use sysinfo::System;
use tokio::sync::{OnceCell, mpsc};
use tokio::task::JoinHandle;

use crate::affectation::id_smi;
use crate::cartes::CarteLue;
use crate::commande::{Lire, nombre_js};
use crate::nombre_json;
use crate::processus::{self, Commande, Lignes};

const QUESTION: &str = "memory.used,memory.total,utilization.gpu,power.draw,temperature.gpu";
const MIO: f64 = 1024.0 * 1024.0;

/// Une ligne de `nvidia-smi --query-gpu=…` (Mio, %, W, °C), ou rien.
pub fn ligne_carte(ligne: &str) -> Option<Map<String, Value>> {
    let morceaux: Vec<Option<f64>> = ligne.split(',').map(nombre_js).collect();
    if morceaux.len() < 5 {
        return None;
    }
    let (utilisee, totale) = (morceaux[0]?, morceaux[1]?);
    let valeur = |n: Option<f64>| n.map_or(Value::Null, nombre_json);
    let mut carte = Map::new();
    carte.insert("vramUsed".into(), nombre_json(utilisee * MIO));
    carte.insert("vramTotal".into(), nombre_json(totale * MIO));
    carte.insert("load".into(), valeur(morceaux[2]));
    carte.insert("watts".into(), valeur(morceaux[3]));
    carte.insert("temperature".into(), valeur(morceaux[4]));
    Some(carte)
}

/// Le genre de mémoire qu'un numéro SMBIOS dit (`Win32_PhysicalMemory.SMBIOSMemoryType`), ou rien.
pub fn genre_memoire(code: f64) -> &'static str {
    match code as i64 {
        20 => "DDR",
        21 => "DDR2",
        24 => "DDR3",
        26 => "DDR4",
        34 => "DDR5",
        35 => "LPDDR5",
        _ => "",
    }
}

/// Les lignes de mesure d'un `nvidia-smi` lancé avec ces arguments ; le canal se ferme quand il s'arrête.
/// Lâcher le récepteur l'arrête.
pub type Mesures = Arc<dyn Fn(Vec<String>) -> mpsc::UnboundedReceiver<String> + Send + Sync>;

/// Les vraies mesures : nvidia-smi lancé, lié à Moodix.
pub fn mesures_systeme() -> Mesures {
    Arc::new(|arguments| {
        let (envoi, reception) = mpsc::unbounded_channel();
        tokio::spawn(async move {
            let Ok(mut enfant) = processus::lancer(Commande::new("nvidia-smi").arguments(&arguments)).await else {
                return;
            };
            let Some(sortie) = enfant.sortie() else {
                return;
            };
            // Il mesure tant que la page regarde : ce qu'il dit de ses erreurs ne doit jamais remplir son tuyau.
            tokio::spawn(crate::commande::jeter(enfant.erreurs()));
            let mut lignes = Lignes::new(sortie);
            while let Ok(Some(ligne)) = lignes.suivante().await {
                if envoi.send(ligne).is_err() {
                    break;
                }
            }
            // `enfant` lâché : nvidia-smi est arrêté.
        });
        reception
    })
}

/// Ce que `Direct` demande au reste du serveur.
pub struct Sources {
    /// Qui tient la carte maintenant : `ai`, `creation`, `dictation` ou rien.
    pub qui: Box<dyn Fn() -> String + Send + Sync>,
    /// La carte mesurée quand il y en a plusieurs (celle de la génération) ; rien : celle que nvidia-smi écrit.
    pub carte: Box<dyn Fn() -> Option<String> + Send + Sync>,
    pub lire: Lire,
    pub mesures: Mesures,
    /// `win32`, `linux`, `darwin`.
    pub plateforme: String,
    /// Les mesures s'arrêtent ce temps après la dernière question.
    pub inactif: Duration,
    /// Ce qui est gardé (cinq minutes), en millisecondes.
    pub garde: u64,
    /// L'heure en millisecondes.
    pub horloge: Arc<dyn Fn() -> u64 + Send + Sync>,
}

impl Sources {
    /// Les vraies sources, à compléter par ce que le serveur sait.
    pub fn systeme(
        qui: Box<dyn Fn() -> String + Send + Sync>,
        carte: Box<dyn Fn() -> Option<String> + Send + Sync>,
    ) -> Self {
        Sources {
            qui,
            carte,
            lire: crate::commande::lire_systeme(),
            mesures: mesures_systeme(),
            plateforme: crate::detection::systeme().into(),
            inactif: Duration::from_secs(15),
            garde: 5 * 60_000,
            horloge: Arc::new(|| {
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0)
            }),
        }
    }
}

struct Etat {
    echantillons: VecDeque<Value>,
    mesuree: Option<String>,
    tache: Option<JoinHandle<()>>,
    derniere: Instant,
}

pub struct Direct {
    sources: Sources,
    etat: Mutex<Etat>,
    systeme: Mutex<System>,
    cartes: OnceCell<(Vec<CarteLue>, Vec<String>)>,
    fixe: OnceCell<Value>,
    disque: tokio::sync::Mutex<Option<(u64, Value)>>,
}

impl Direct {
    pub fn new(sources: Sources) -> Arc<Self> {
        Arc::new(Direct {
            sources,
            etat: Mutex::new(Etat {
                echantillons: VecDeque::new(),
                mesuree: None,
                tache: None,
                derniere: Instant::now(),
            }),
            systeme: Mutex::new(System::new()),
            cartes: OnceCell::new(),
            fixe: OnceCell::new(),
            disque: tokio::sync::Mutex::new(None),
        })
    }

    fn verrou(&self) -> std::sync::MutexGuard<'_, Etat> {
        self.etat.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn en_cours(&self) -> bool {
        self.verrou().tache.as_ref().is_some_and(|tache| !tache.is_finished())
    }

    /// La mémoire vive : toute, et ce qui est libre.
    fn ram(&self) -> (u64, u64) {
        let mut systeme = self.systeme.lock().unwrap_or_else(PoisonError::into_inner);
        systeme.refresh_memory();
        (systeme.total_memory(), systeme.available_memory())
    }

    fn ajouter(&self, carte: Option<Map<String, Value>>) {
        let a = (self.sources.horloge)();
        let (totale, libre) = self.ram();
        let mut echantillon = Map::new();
        echantillon.insert("at".into(), json!(a));
        echantillon.insert("ramUsed".into(), json!(totale.saturating_sub(libre)));
        echantillon.insert("ramTotal".into(), json!(totale));
        echantillon.insert("who".into(), json!((self.sources.qui)()));
        echantillon.extend(carte.unwrap_or_default());
        let mut etat = self.verrou();
        etat.echantillons.push_back(Value::Object(echantillon));
        while etat
            .echantillons
            .front()
            .and_then(|premier| premier["at"].as_u64())
            .is_some_and(|premier| premier < a.saturating_sub(self.sources.garde))
        {
            etat.echantillons.pop_front();
        }
    }

    /// Une question de la page : les mesures continuent (lancées si elles ne l'étaient pas), quinze secondes de plus.
    pub fn toucher(self: &Arc<Self>) {
        let mut etat = self.verrou();
        etat.derniere = Instant::now();
        if etat.tache.as_ref().is_some_and(|tache| !tache.is_finished()) {
            return;
        }
        etat.echantillons.clear();
        // Plusieurs cartes : celle de la génération seule, jamais une mesure de l'une après une de l'autre.
        let voulue = (self.sources.carte)();
        etat.mesuree = voulue.clone();
        let mut arguments = vec![
            format!("--query-gpu={QUESTION}"),
            "--format=csv,noheader,nounits".into(),
            "-lms".into(),
            "1000".into(),
        ];
        if let Some(carte) = &voulue {
            arguments.push(format!("--id={}", id_smi(carte)));
        }
        let lui = self.clone();
        etat.tache = Some(tokio::spawn(async move { lui.mesurer(arguments).await }));
    }

    async fn mesurer(self: Arc<Self>, arguments: Vec<String>) {
        let mut lignes = Some((self.sources.mesures)(arguments));
        let mut seconde = tokio::time::interval(Duration::from_secs(1));
        seconde.reset();
        loop {
            let echeance = self.verrou().derniere + self.sources.inactif;
            tokio::select! {
                ligne = async { lignes.as_mut()?.recv().await }, if lignes.is_some() => match ligne {
                    Some(ligne) => {
                        if let Some(carte) = ligne_carte(&ligne) {
                            self.ajouter(Some(carte));
                        }
                    }
                    // Pas de carte que nvidia-smi lit (ou il s'est arrêté) : la mémoire de l'ordinateur seule.
                    None => {
                        lignes = None;
                        seconde.reset();
                    }
                },
                _ = seconde.tick(), if lignes.is_none() => self.ajouter(None),
                () = tokio::time::sleep_until(echeance.into()) => {
                    if self.verrou().derniere + self.sources.inactif <= Instant::now() {
                        self.verrou().echantillons.clear();
                        return;
                    }
                }
            }
        }
    }

    /// Arrête les mesures ; ce qui a été mesuré part avec elles.
    pub fn arreter(&self) {
        let mut etat = self.verrou();
        if let Some(tache) = etat.tache.take() {
            tache.abort();
        }
        etat.echantillons.clear();
    }

    /// Les mesures après `depuis` (ms), la page gardant ce qu'elle avait.
    pub fn direct(self: &Arc<Self>, depuis: u64) -> Value {
        // La génération est passée sur une autre carte : ses mesures reprennent là.
        if self.en_cours() && (self.sources.carte)() != self.verrou().mesuree {
            self.arreter();
        }
        self.toucher();
        let echantillons: Vec<Value> = self
            .verrou()
            .echantillons
            .iter()
            .filter(|e| e["at"].as_u64().is_some_and(|a| a > depuis))
            .cloned()
            .collect();
        json!({ "now": (self.sources.horloge)(), "samples": echantillons })
    }

    /// Toutes les cartes NVIDIA, dans l'ordre de nvidia-smi (celui de leurs emplacements), lues une fois.
    pub async fn cartes(&self) -> Vec<CarteLue> {
        self.cartes_et_pilotes().await.0.clone()
    }

    async fn cartes_et_pilotes(&self) -> &(Vec<CarteLue>, Vec<String>) {
        self.cartes.get_or_init(|| lire_cartes(&self.sources.lire)).await
    }

    /// Ce qu'est l'ordinateur : lu une fois, puis gardé ; le disque des modèles (`dossier`, rien : pas de disque
    /// dit) relu après une minute.
    pub async fn infos(&self, dossier: Option<PathBuf>) -> Value {
        let fixe = self.fixe.get_or_init(|| self.lire_infos()).await.clone();
        let mut infos = fixe.as_object().cloned().unwrap_or_default();
        let place = match dossier {
            Some(dossier) => self.disque(dossier).await,
            None => Value::Null,
        };
        infos.insert("disk".into(), place);
        Value::Object(infos)
    }

    async fn disque(&self, dossier: PathBuf) -> Value {
        let mut garde = self.disque.lock().await;
        let maintenant = (self.sources.horloge)();
        if let Some((quand, valeur)) = garde.as_ref()
            && maintenant.saturating_sub(*quand) <= 60_000
        {
            return valeur.clone();
        }
        let valeur = tokio::task::spawn_blocking(move || disque_des_modeles(&dossier))
            .await
            .unwrap_or(Value::Null);
        *garde = Some((maintenant, valeur.clone()));
        valeur
    }

    async fn lire_infos(&self) -> Value {
        let (cartes, pilotes) = self.cartes_et_pilotes().await;
        let windows = if self.sources.plateforme == "win32" {
            (self.sources.lire)(
                "powershell.exe".into(),
                [
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    "$m = Get-CimInstance Win32_PhysicalMemory | Select-Object -First 1 SMBIOSMemoryType,ConfiguredClockSpeed,Speed; $p = Get-CimInstance Win32_Processor | Select-Object -First 1 NumberOfCores,MaxClockSpeed; ConvertTo-Json -Compress @{ kind = $m.SMBIOSMemoryType; speed = $m.ConfiguredClockSpeed; rated = $m.Speed; cores = $p.NumberOfCores; clock = $p.MaxClockSpeed }",
                ]
                .map(String::from)
                .to_vec(),
                Duration::from_secs(15),
            )
            .await
        } else {
            String::new()
        };
        let trouve: Value = serde_json::from_str(windows.trim()).unwrap_or(Value::Null);
        let nombre = |cle: &str| {
            trouve.get(cle).and_then(|v| match v {
                Value::Number(n) => n.as_f64(),
                Value::String(s) => nombre_js(s),
                Value::Null | Value::Bool(_) | Value::Array(_) | Value::Object(_) => None,
            })
        };
        let (totale, processeurs) = {
            let mut systeme = self.systeme.lock().unwrap_or_else(PoisonError::into_inner);
            systeme.refresh_memory();
            systeme.refresh_cpu_all();
            let processeurs: Vec<(String, u64)> = systeme
                .cpus()
                .iter()
                .map(|cpu| (cpu.brand().to_string(), cpu.frequency()))
                .collect();
            (systeme.total_memory(), processeurs)
        };
        let nom = processeurs
            .first()
            .map(|(marque, _)| marque.replace("(R)", "").replace("(TM)", ""))
            .unwrap_or_default()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        let horloge = nombre("clock")
            .filter(|n| *n != 0.0)
            .or_else(|| processeurs.first().map(|(_, mhz)| *mhz as f64))
            .unwrap_or(0.0);
        let premiere = cartes.first();
        json!({
            // La première carte, pour la ligne des moteurs et la case « Carte graphique ».
            "gpu": premiere.map(|c| json!({ "name": c.name, "memory": nombre_json(c.memory), "driver": pilotes.first().cloned().unwrap_or_default() })),
            "gpus": cartes.iter().map(|c| json!({ "id": c.id, "name": c.name, "memory": nombre_json(c.memory), "computeCap": c.compute_cap })).collect::<Vec<_>>(),
            "ram": {
                "total": totale,
                "kind": nombre("kind").map_or("", genre_memoire),
                "speed": nombre("speed").filter(|n| *n != 0.0).or_else(|| nombre("rated").filter(|n| *n != 0.0)).map(nombre_json),
            },
            "cpu": {
                "name": nom,
                "cores": nombre("cores").map(nombre_json),
                "threads": processeurs.len(),
                "ghz": if horloge > 0.0 { nombre_json(horloge / 1000.0) } else { Value::Null },
            },
        })
    }
}

/// Les cartes, lues par nvidia-smi : leur nom, leur mémoire, leur pilote, ce qui les distingue même quand elles sont
/// du même modèle (leur UUID, sinon leur place sur le bus) et leur génération. Un pilote trop ancien pour connaître
/// un champ ne répond rien : redemandé avec les champs d'avant.
pub async fn lire_cartes(lire: &Lire) -> (Vec<CarteLue>, Vec<String>) {
    let format = "--format=csv,noheader,nounits".to_string();
    let champs = [
        "name",
        "memory.total",
        "driver_version",
        "uuid",
        "pci.bus_id",
        "compute_cap",
    ];
    let mut sortie = lire(
        "nvidia-smi".into(),
        vec![format!("--query-gpu={}", champs.join(",")), format.clone()],
        Duration::from_secs(8),
    )
    .await;
    if sortie.trim().is_empty() {
        sortie = lire(
            "nvidia-smi".into(),
            vec![format!("--query-gpu={}", champs[..3].join(",")), format],
            Duration::from_secs(8),
        )
        .await;
    }
    let mut pilotes = Vec::new();
    let cartes: Vec<CarteLue> = sortie
        .lines()
        .map(|ligne| ligne.split(',').map(str::trim).collect::<Vec<_>>())
        .filter(|morceaux| {
            !morceaux.first().is_none_or(|nom| nom.is_empty())
                && morceaux.get(1).and_then(|m| nombre_js(m)).is_some_and(|m| m != 0.0)
        })
        .enumerate()
        .map(|(rang, morceaux)| {
            let champ = |i: usize| morceaux.get(i).copied().unwrap_or_default();
            let (uuid, bus) = (champ(3), champ(4));
            let uuid_valide = uuid.len() > 4
                && uuid[..4].eq_ignore_ascii_case("gpu-")
                && uuid[4..].bytes().all(|o| o.is_ascii_hexdigit() || o == b'-');
            let bus_valide = !bus.is_empty() && bus.bytes().all(|o| o.is_ascii_hexdigit() || matches!(o, b':' | b'.'));
            let id = if uuid_valide {
                uuid.to_string()
            } else if bus_valide {
                format!("pci:{}", bus.to_ascii_lowercase())
            } else {
                format!("index:{rang}")
            };
            let nom = sans_marque(champ(0));
            pilotes.push(champ(2).to_string());
            CarteLue {
                id,
                name: nom,
                memory: nombre_js(champ(1)).unwrap_or(0.0) * MIO,
                compute_cap: nombre_js(champ(5)),
            }
        })
        .collect();
    (cartes, pilotes)
}

/// `^NVIDIA\s+(GeForce\s+)?` retiré du nom.
fn sans_marque(nom: &str) -> String {
    let mut reste = nom;
    if reste.len() > 6 && reste[..6].eq_ignore_ascii_case("nvidia") && reste[6..].starts_with(char::is_whitespace) {
        reste = reste[6..].trim_start();
        if reste.len() > 7 && reste[..7].eq_ignore_ascii_case("geforce") && reste[7..].starts_with(char::is_whitespace)
        {
            reste = reste[7..].trim_start();
        }
    }
    reste.to_string()
}

/// Le disque des modèles : sa place libre, et ce que les modèles prennent, compté deux secondes au plus. Un dossier
/// pas encore fait (rien de téléchargé) : la place du disque où il sera.
fn disque_des_modeles(dossier: &Path) -> Value {
    let Ok(place) = moodix_core::disque::place(dossier) else {
        return Value::Null;
    };
    json!({
        "folder": dossier.to_string_lossy(),
        "free": place.libre,
        "models": peser(dossier, Instant::now() + Duration::from_secs(2)),
    })
}

fn peser(dossier: &Path, jusqu_a: Instant) -> Option<u64> {
    let mut total = 0u64;
    let mut a_voir = vec![dossier.to_path_buf()];
    while let Some(ici) = a_voir.pop() {
        if Instant::now() > jusqu_a {
            return None;
        }
        let Ok(entrees) = std::fs::read_dir(&ici) else {
            continue;
        };
        for entree in entrees.flatten() {
            let Ok(genre) = entree.file_type() else {
                continue;
            };
            if genre.is_dir() {
                a_voir.push(entree.path());
            } else if genre.is_file() {
                total += entree.metadata().map(|m| m.len()).unwrap_or(0);
            }
        }
    }
    Some(total)
}

#[cfg(test)]
mod essais;

/// La mémoire vive de cet ordinateur, en octets : toute, et ce qui est libre (les fichiers que le système garde
/// comptent comme libres).
pub fn memoire_vive() -> (u64, u64) {
    let mut systeme = System::new();
    systeme.refresh_memory();
    (systeme.total_memory(), systeme.available_memory())
}
