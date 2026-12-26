//! La machine, reconnue par les mêmes pièces qu'Axolithe (pas de seconde version) : `axolithe_machine::detection` pour
//! les cartes, `axolithe_engines::python::materiel` pour savoir si les images et les vidéos se créent ici, la place
//! des disques par `axolithe_core::disque`. Ce qui ne marchera pas est dit avec sa raison, jamais caché.

use std::path::Path;
use std::time::Duration;

use axolithe_core::ancien_nom::variable_texte;
use axolithe_core::{Code, textes};
use axolithe_engines::python::environnement::{self, Systeme};
use axolithe_engines::python::materiel::{self, Materiel};
use axolithe_machine::detection::{self, Appareil, Fabricant};
use serde::Serialize;

use crate::integration::{self, Fenetre};

/// Une carte, telle que l'écran la montre.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Carte {
    pub nom: String,
    pub fabricant: Fabricant,
    /// « 12 Go · pilote 610.88 · CUDA 13.3 », ce qui en est connu.
    pub detail: String,
}

/// Une chose possible ou non sur cette machine, et pourquoi.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Possible {
    pub oui: bool,
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Bilan {
    /// « Windows 11 · x64 ».
    pub systeme: String,
    /// Celle posée dans l'ordinateur : c'est elle que le conseil d'un modèle demande.
    pub memoire: u64,
    pub cartes: Vec<Carte>,
    /// Le chat sur l'ordinateur : toujours possible, avec le moteur qui conviendra.
    pub chat: Possible,
    /// Les images, vidéos et sons sur l'ordinateur.
    pub creation: Possible,
    pub fenetre: Fenetre,
    /// Python et ses bibliothèques : ce qu'ils téléchargent, ce qu'ils prennent sur le disque (0 : pas ici).
    pub python_telecharge: u64,
    pub python_place: u64,
    #[serde(skip)]
    pub appareil: Appareil,
}

/// Le nom du système pour l'écran : la version longue que donne le système, puis le processeur.
fn nom_du_systeme() -> String {
    let systeme = sysinfo::System::long_os_version()
        .or_else(sysinfo::System::name)
        .unwrap_or_else(|| std::env::consts::OS.to_string());
    format!("{systeme} · {}", detection::processeur())
}

/// Les cartes NVIDIA, avec leur mémoire et leur pilote (`nvidia-smi`), les autres par leur nom.
async fn cartes(appareil: &Appareil) -> Vec<Carte> {
    let nvidia = axolithe_machine::commande::executer(
        "nvidia-smi",
        &[
            "--query-gpu=name,driver_version,memory.total",
            "--format=csv,noheader,nounits",
        ],
        &[],
        Duration::from_secs(8),
    )
    .await
    .filter(|r| r.code == Some(0))
    .map(|r| r.sortie)
    .unwrap_or_default();
    let mut lignes = nvidia.lines();
    appareil
        .gpus
        .iter()
        .map(|carte| {
            let mut detail = Vec::new();
            if carte.vendor == Fabricant::Nvidia
                && let Some(ligne) = lignes.next()
            {
                let morceaux: Vec<&str> = ligne.split(',').map(str::trim).collect();
                if let Some(mo) = morceaux.get(2).and_then(|m| m.parse::<f64>().ok()) {
                    detail.push(format!("{} Go", (mo / 1024.0).round()));
                }
                if let Some(pilote) = morceaux.get(1).filter(|p| !p.is_empty()) {
                    detail.push(format!("pilote {pilote}"));
                }
            }
            if let Some(Some([majeur, mineur])) = carte.cuda {
                detail.push(format!("CUDA {majeur}.{mineur}"));
            }
            if carte.vendor == Fabricant::Apple {
                detail.push("Mémoire partagée".into());
            }
            Carte {
                nom: carte.name.clone(),
                fabricant: carte.vendor,
                detail: detail.join(" · "),
            }
        })
        .collect()
}

/// Le moteur du chat qui conviendra : CUDA pour une carte NVIDIA, Metal pour Apple, Vulkan pour AMD et Intel, sinon
/// le processeur. Le build exact est choisi et essayé à l'installation (axolithe_models::llama).
pub fn moteur_du_chat(appareil: &Appareil) -> String {
    let premiere = |fabricant| appareil.gpus.iter().find(|c| c.vendor == fabricant);
    if let Some(carte) = premiere(Fabricant::Nvidia) {
        return match carte.cuda {
            Some(Some([majeur, _])) => format!("llama.cpp · CUDA {majeur}"),
            Some(None) | None => "llama.cpp · CUDA".into(),
        };
    }
    if premiere(Fabricant::Apple).is_some() {
        return "llama.cpp · Metal".into();
    }
    if premiere(Fabricant::Amd)
        .or_else(|| premiere(Fabricant::Intel))
        .is_some()
    {
        return "llama.cpp · Vulkan".into();
    }
    "llama.cpp · processeur".into()
}

/// La phrase d'une création locale impossible, plus courte pour l'écran que celle de la page.
fn raison_courte(code: Code) -> String {
    let cle = [
        (Code::CreationLocaleMac, Code::InstallationCreationMac),
        (Code::CreationLocaleSansNvidia, Code::InstallationCreationSansNvidia),
        (Code::CreationLocaleProcesseur, Code::InstallationCreationProcesseur),
        (
            Code::CreationLocaleCarteAncienne,
            Code::InstallationCreationCarteAncienne,
        ),
        (Code::CreationLocalePiloteAncien, Code::InstallationCreationPiloteAncien),
    ]
    .into_iter()
    .find_map(|(longue, courte)| (longue == code).then_some(courte))
    .unwrap_or(code);
    textes::texte(cle, &[])
}

pub async fn reconnaitre() -> Bilan {
    let appareil = detection::detecter(&detection::Reel, detection::systeme(), detection::processeur()).await;
    let systeme = Systeme::courant();
    // Une compilation de mise au point peut se croire sans carte NVIDIA (`AXOLITHE_INSTALLEUR_SANS_NVIDIA=1`).
    let sans_nvidia =
        cfg!(debug_assertions) && variable_texte("AXOLITHE_INSTALLEUR_SANS_NVIDIA").as_deref() == Some("1");
    let materiel = if sans_nvidia {
        Materiel::Impossible(Code::CreationLocaleSansNvidia)
    } else {
        materiel::materiel(systeme, &materiel::nvidia_smi())
            .await
            .unwrap_or(Materiel::Impossible(Code::CreationLocaleSansNvidia))
    };
    let creation = match materiel {
        Materiel::Possible => {
            let memoire = cartes(&appareil)
                .await
                .into_iter()
                .find(|c| c.fabricant == Fabricant::Nvidia);
            Possible {
                oui: true,
                detail: memoire
                    .and_then(|c| {
                        c.detail
                            .split(" · ")
                            .next()
                            .filter(|m| m.ends_with(" Go"))
                            .map(str::to_string)
                    })
                    .map_or_else(|| "Carte NVIDIA".into(), |go| format!("Carte NVIDIA de {go}")),
            }
        }
        Materiel::Impossible(code) => Possible {
            oui: false,
            detail: raison_courte(code),
        },
    };
    let (python_telecharge, python_place) = if creation.oui {
        (
            environnement::octets_a_telecharger(systeme.os),
            environnement::place_prise(systeme.os),
        )
    } else {
        (0, 0)
    };
    Bilan {
        systeme: nom_du_systeme(),
        memoire: axolithe_machine::direct::memoire_installee(),
        cartes: cartes(&appareil).await,
        chat: Possible {
            oui: true,
            detail: moteur_du_chat(&appareil),
        },
        creation,
        fenetre: integration::fenetre(),
        python_telecharge,
        python_place,
        appareil,
    }
}

/// La place libre du disque qui tient `chemin` (le dossier le plus proche qui existe), et sa taille.
pub fn place_libre(chemin: &Path) -> Option<(u64, u64)> {
    // Une compilation de mise au point peut dire moins de place qu'il n'y en a (`AXOLITHE_INSTALLEUR_LIBRE`, en
    // octets) : le disque plein s'essaie sans remplir un disque.
    #[cfg(debug_assertions)]
    if let Some(libre) = variable_texte("AXOLITHE_INSTALLEUR_LIBRE").and_then(|l| l.parse::<u64>().ok()) {
        return Some((libre, 495 << 30));
    }
    let mut ici = chemin.to_path_buf();
    loop {
        if let Ok(place) = axolithe_core::disque::place(&ici) {
            return Some((place.libre, place.totale));
        }
        if !ici.pop() {
            return None;
        }
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use axolithe_machine::detection::CarteVue;

    fn appareil(cartes: Vec<(Fabricant, Option<Option<[u32; 2]>>)>) -> Appareil {
        Appareil {
            platform: "win32".into(),
            arch: "x64".into(),
            gpus: cartes
                .into_iter()
                .map(|(vendor, cuda)| CarteVue {
                    vendor,
                    name: "x".into(),
                    compute_cap: None,
                    cuda,
                })
                .collect(),
        }
    }

    #[test]
    fn le_moteur_du_chat_suit_la_carte() {
        assert_eq!(
            moteur_du_chat(&appareil(vec![(Fabricant::Nvidia, Some(Some([13, 3])))])),
            "llama.cpp · CUDA 13"
        );
        assert_eq!(
            moteur_du_chat(&appareil(vec![(Fabricant::Amd, None)])),
            "llama.cpp · Vulkan"
        );
        assert_eq!(
            moteur_du_chat(&appareil(vec![(Fabricant::Apple, None)])),
            "llama.cpp · Metal"
        );
        assert_eq!(moteur_du_chat(&appareil(vec![])), "llama.cpp · processeur");
        // Une NVIDIA passe avant une carte Intel intégrée.
        assert_eq!(
            moteur_du_chat(&appareil(vec![
                (Fabricant::Intel, None),
                (Fabricant::Nvidia, Some(None))
            ])),
            "llama.cpp · CUDA"
        );
    }

    #[test]
    fn chaque_raison_a_sa_phrase_courte() {
        for code in [
            Code::CreationLocaleMac,
            Code::CreationLocaleSansNvidia,
            Code::CreationLocaleProcesseur,
            Code::CreationLocaleCarteAncienne,
            Code::CreationLocalePiloteAncien,
        ] {
            assert!(raison_courte(code).len() < 40, "{}", raison_courte(code));
        }
    }

    #[test]
    fn la_place_se_lit_au_dossier_le_plus_proche() {
        let ici = tempfile::tempdir().unwrap();
        assert!(place_libre(&ici.path().join("pas/encore/la")).is_some());
    }
}
