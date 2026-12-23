//! Les cartes que reçoit chaque processus de Moodix (lib/gpu-devices.mjs). Où chaque moteur tourne est décidé
//! par `cartes::placement` ; ici, cela devient ce avec quoi un processus est lancé. Un processus voit ses cartes
//! par `CUDA_VISIBLE_DEVICES`, qui prend les UUID de nvidia-smi sur tous les systèmes ; une carte sans UUID (un
//! pilote trop ancien) est donnée par sa place dans l'ordre de nvidia-smi, avec `CUDA_DEVICE_ORDER=PCI_BUS_ID`.
//!
//! Un ordinateur d'une carte (ou sans) ne reçoit rien : les mêmes arguments et le même environnement qu'avant, à
//! l'octet. De même un processus qui verrait toutes les cartes, et un ordinateur dont l'utilisateur a mis
//! `CUDA_VISIBLE_DEVICES` lui-même (son choix reste).

use std::sync::{Mutex, PoisonError};

use serde::Serialize;
use serde_json::Value;

use crate::cartes::{self, AUTO, Carte, Choix, Contexte, Dictee, Ligne, Llm, PROCESSEUR, Placement};

pub mod creation;
pub mod dictee;

/// Dit au moteur des créations la plus grande carte qu'une création peut prendre, quand il est sur une autre
/// (runner/hardware.py, `reach_gib`).
pub const CARTE_HABITUELLE: &str = "MOODIX_LARGEST_CARD";

/// L'identifiant d'une carte comme nvidia-smi le prend après `--id` : son UUID, sa place sur le bus, ou son rang.
pub fn id_smi(id: &str) -> &str {
    id.strip_prefix("pci:")
        .or_else(|| id.strip_prefix("index:"))
        .unwrap_or(id)
}

/// Une carte nommée par son UUID (`GPU-…`), que `CUDA_VISIBLE_DEVICES` prend sur tous les systèmes.
pub fn est_un_uuid(id: &str) -> bool {
    uuid(id)
}

fn uuid(id: &str) -> bool {
    id.len() > 4 && id[..4].eq_ignore_ascii_case("gpu-") && id[4..].bytes().all(|o| o.is_ascii_hexdigit() || o == b'-')
}

/// Les variables qui donnent à un processus CUDA les cartes `choisies` ; vide quand il verrait sans elles ce qu'il
/// voit. `propre` : l'utilisateur a mis `CUDA_VISIBLE_DEVICES` lui-même.
pub fn environnement_cuda(choisies: &[String], cartes: &[Carte], propre: bool) -> Vec<(String, String)> {
    let liste: Vec<&String> = choisies.iter().filter(|id| *id != PROCESSEUR).collect();
    if cartes.len() < 2 || liste.is_empty() || propre {
        return Vec::new();
    }
    let prises: Vec<(usize, &Carte)> = cartes
        .iter()
        .enumerate()
        .filter(|(_, carte)| liste.contains(&&carte.id))
        .collect();
    if prises.is_empty() || prises.len() == cartes.len() {
        return Vec::new();
    }
    if prises.iter().all(|(_, carte)| uuid(&carte.id)) {
        let ids: Vec<&str> = prises.iter().map(|(_, carte)| carte.id.as_str()).collect();
        return vec![("CUDA_VISIBLE_DEVICES".into(), ids.join(","))];
    }
    let rangs: Vec<String> = prises.iter().map(|(rang, _)| rang.to_string()).collect();
    vec![
        ("CUDA_DEVICE_ORDER".into(), "PCI_BUS_ID".into()),
        ("CUDA_VISIBLE_DEVICES".into(), rangs.join(",")),
    ]
}

/// Un llama-server lit-il `CUDA_VISIBLE_DEVICES` ? Un build officiel CUDA (son dossier `b13010-cuda-13.4`), ou la
/// copie d'Ollama avec sa bibliothèque CUDA ; non pour un autre build officiel (Vulkan, processeur, ROCm) ; rien
/// quand on ne peut pas le dire (un build de l'utilisateur), qui les reçoit.
pub fn build_cuda(chemin: &str, ggml_backend_path: Option<&str>) -> Option<bool> {
    let morceaux: Vec<&str> = chemin.split(['\\', '/']).collect();
    // `b<chiffres>-<genre>` suivi d'un séparateur : un dossier, pas le nom du programme.
    for dossier in &morceaux[..morceaux.len().saturating_sub(1)] {
        let Some(reste) = dossier.strip_prefix('b').or_else(|| dossier.strip_prefix('B')) else {
            continue;
        };
        let Some((chiffres, genre)) = reste.split_once('-') else {
            continue;
        };
        if !chiffres.is_empty() && chiffres.bytes().all(|o| o.is_ascii_digit()) && !genre.is_empty() {
            return Some(genre.len() >= 4 && genre[..4].eq_ignore_ascii_case("cuda"));
        }
    }
    if ggml_backend_path.is_some_and(|chemin| chemin.to_ascii_lowercase().contains("ggml-cuda")) {
        return Some(true);
    }
    None
}

/// Les bibliothèques CUDA (cudart) sont-elles à côté du programme `serveur` ? Un build CUDA officiel les reçoit d'une
/// archive à part (`cudart-llama-…`) ; sans elles, il ne voit aucune carte.
pub fn bibliotheques_cuda(serveur: &std::path::Path) -> bool {
    let Some(dossier) = serveur.parent() else {
        return false;
    };
    std::fs::read_dir(dossier)
        .into_iter()
        .flatten()
        .flatten()
        .any(|entree| {
            let nom = entree.file_name().to_string_lossy().to_ascii_lowercase();
            nom.starts_with("cudart") || nom.starts_with("libcudart")
        })
}

/// Ce avec quoi un processus de llama.cpp est lancé pour les ressources `prises` (une ligne de `placement`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Peripheriques {
    /// Aucune couche sur une carte.
    pub cpu: bool,
    /// Les cartes qu'il voit (leurs identifiants).
    pub cards: Vec<String>,
    /// Les variables qui les disent.
    #[serde(serialize_with = "en_objet")]
    pub env: Vec<(String, String)>,
    /// La carte dont la mémoire compte pour son placement (rien : comme avant, la plus grande).
    pub card: Option<String>,
    /// Il voit plusieurs cartes : llama.cpp le répartit.
    pub several: bool,
}

fn en_objet<S: serde::Serializer>(variables: &[(String, String)], serialiseur: S) -> Result<S::Ok, S::Error> {
    use serde::ser::SerializeMap;
    let mut objet = serialiseur.serialize_map(Some(variables.len()))?;
    for (nom, valeur) in variables {
        objet.serialize_entry(nom, valeur)?;
    }
    objet.end()
}

pub fn peripheriques(prises: &[String], cartes: &[Carte], propre: bool) -> Option<Peripheriques> {
    let premiere = prises.first()?;
    if premiere == PROCESSEUR {
        return Some(Peripheriques {
            cpu: true,
            cards: Vec::new(),
            env: Vec::new(),
            card: None,
            several: false,
        });
    }
    let connues: Vec<String> = prises
        .iter()
        .filter(|id| cartes.iter().any(|carte| &carte.id == *id))
        .cloned()
        .collect();
    Some(Peripheriques {
        cpu: false,
        env: environnement_cuda(&connues, cartes, propre),
        card: (cartes.len() > 1 && connues.len() == 1 && !propre).then(|| connues[0].clone()),
        several: connues.len() > 1 && !propre,
        cards: connues,
    })
}

/// Deux listes de cartes n'en ont-elles aucune en commun (toutes deux connues, ni vides ni le processeur) ?
pub fn a_part(une: &[String], autre: &[String]) -> bool {
    let cartes = |liste: &[String]| -> Vec<String> {
        liste
            .iter()
            .filter(|id| !id.is_empty() && *id != PROCESSEUR)
            .cloned()
            .collect()
    };
    let (a, b) = (cartes(une), cartes(autre));
    !a.is_empty() && !b.is_empty() && !a.iter().any(|id| b.contains(id))
}

/// Le compte de maintenant : les cartes, les choix, où chaque moteur tourne.
#[derive(Debug, Clone, PartialEq)]
pub struct Plan {
    pub cartes: Vec<Carte>,
    pub choix: Choix,
    pub placement: Placement,
}

/// Ce qui décide d'Automatique, comme la page le lit.
pub struct Entrees<'a> {
    pub choix: &'a Value,
    pub llm: Llm,
    /// `cpu`, `gpu` ou `auto`.
    pub dictee: String,
    /// La carte qui a la place pour elle maintenant, en `auto` (`dictee::la_plus_libre`).
    pub dictee_libre: Option<String>,
    /// La table des usages, demandée seulement quand elle décide quelque chose (deux cartes ou plus).
    pub table_generation: &'a dyn Fn() -> Option<Value>,
}

/// Le côté serveur du bloc (`GpuPlanner`) : les cartes lues une fois, le dernier compte gardé.
pub struct Planificateur {
    cartes: Vec<Carte>,
    /// `CUDA_VISIBLE_DEVICES` mis par l'utilisateur.
    propre: bool,
    dernier: Mutex<Option<Plan>>,
}

impl Planificateur {
    /// `cartes` : lues une fois par session (une carte ne vient ni ne part pendant que l'ordinateur tourne).
    pub fn new(cartes: Vec<Carte>, propre: bool) -> Self {
        Planificateur {
            cartes,
            propre,
            dernier: Mutex::new(None),
        }
    }

    pub fn cartes(&self) -> &[Carte] {
        &self.cartes
    }

    /// Le dernier compte, pour ce qui demande sans attendre.
    pub fn dernier(&self) -> Option<Plan> {
        self.dernier.lock().unwrap_or_else(PoisonError::into_inner).clone()
    }

    pub fn plan(&self, entrees: &Entrees<'_>) -> Plan {
        let choix = cartes::choix(entrees.choix);
        // La place de la génération par défaut ne change que ce que le LLM prend en Automatique, sur deux cartes ou plus.
        let generation_ailleurs = self.cartes.len() > 1
            && choix.llm == AUTO
            && entrees.llm.place == "local"
            && cartes::place_generation((entrees.table_generation)().as_ref()) == "cloud";
        // La dictée est dite capable de prendre une carte : sans llama.cpp fait pour, elle tourne d'elle-même sur le processeur.
        let contexte = Contexte {
            cartes: self.cartes.clone(),
            llm: entrees.llm.clone(),
            dictee: Dictee {
                place: entrees.dictee.clone(),
                carte_disponible: Some(true),
                libre: entrees.dictee_libre.clone(),
            },
            generation_ailleurs,
        };
        let placement = cartes::placement(&contexte, &choix);
        let plan = Plan {
            cartes: self.cartes.clone(),
            choix,
            placement,
        };
        *self.dernier.lock().unwrap_or_else(PoisonError::into_inner) = Some(plan.clone());
        plan
    }

    /// Ce avec quoi le moteur de la ligne est lancé. Le processeur en Automatique (aucune carte NVIDIA lue) : les
    /// réglages du moteur décident, comme avant ; « Processeur » choisi à la main passe d'abord.
    pub fn peripheriques(&self, plan: &Plan, ligne: Ligne) -> Option<Peripheriques> {
        let trouves = peripheriques(plan.placement.de(ligne), &plan.cartes, self.propre)?;
        if trouves.cpu && plan.choix.de(ligne) != PROCESSEUR {
            return None;
        }
        Some(trouves)
    }

    /// Les variables du moteur de génération sur `carte` (celle que la création a prise, `creation::choisir` ; rien :
    /// celle du compte), et la carte qu'il voit (rien quand il n'en reçoit pas). Une carte toujours : le moteur ne
    /// répartit pas encore un modèle sur plusieurs.
    pub fn generation(&self, plan: &Plan, carte: Option<&str>) -> (Vec<(String, String)>, Option<String>) {
        let habituelle = plan.placement.generation.first();
        let prise = carte.map(str::to_string).or_else(|| habituelle.cloned());
        let mut env = environnement_cuda(prise.as_slice(), &plan.cartes, self.propre);
        if env.is_empty() {
            return (env, None);
        }
        // Sur une autre carte, il dit encore ce que l'habituelle permet : une création qui la demande y passera.
        if let Some(habituelle) = habituelle.filter(|habituelle| prise.as_ref() != Some(habituelle)) {
            env.push((CARTE_HABITUELLE.into(), id_smi(habituelle).into()));
        }
        (env, prise)
    }

    /// L'utilisateur a mis `CUDA_VISIBLE_DEVICES` lui-même, ou il n'y a pas deux cartes : rien à choisir ici.
    pub fn rien_a_choisir(&self) -> bool {
        self.propre || self.cartes.len() < 2
    }

    /// Où la dictée tourne d'après le bloc : `cpu` ou `gpu` quand elle y est mise à la main et peut l'être ; rien en
    /// Automatique (son propre « Où » décide), ni pour une carte choisie qui est partie.
    pub fn place_dictee(&self, plan: &Plan) -> Option<&'static str> {
        let choisie = plan.choix.de(Ligne::Dictation);
        let prise = plan.placement.dictation.first().map(String::as_str);
        match choisie {
            AUTO => None,
            PROCESSEUR => (prise == Some(PROCESSEUR)).then_some("cpu"),
            carte => (prise == Some(carte)).then_some("gpu"),
        }
    }
}

#[cfg(test)]
mod essais;
