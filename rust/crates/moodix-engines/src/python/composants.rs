//! Les versions de ce sur quoi la création tourne, pour l'onglet Mise à jour des Paramètres (lib/components.mjs,
//! sa partie Python, et le pilote NVIDIA) : chaque programme est interrogé, rien n'est installé, téléchargé ni
//! chargé sur la carte. Une ligne dit `{ id, name, version, detail, state }`.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use futures_util::future::BoxFuture;
use moodix_machine::processus::{self, Commande};
use serde::Serialize;
use serde_json::Value;
use tokio::io::AsyncReadExt;

use super::environnement::{Os, interprete, variables};

/// Les versions des bibliothèques, lues dans les métadonnées de l'environnement : torch n'est pas importé.
pub const SONDE_PYTHON: &str = "import json,sys\nfrom importlib import metadata\ndef v(n):\n  try: return metadata.version(n)\n  except Exception: return \"\"\nprint(json.dumps({\"python\":sys.version.split()[0],\"torch\":v(\"torch\"),\"diffusers\":v(\"diffusers\"),\"transformers\":v(\"transformers\")}))";

/// Ce que la sortie d'un programme interrogé garde au plus.
const SORTIE_MAX: usize = 8000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum EtatComposant {
    Ok,
    Missing,
    Error,
    Off,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Composant {
    pub id: &'static str,
    pub name: &'static str,
    pub version: String,
    pub detail: String,
    pub state: EtatComposant,
}

impl Composant {
    fn new(id: &'static str, name: &'static str) -> Self {
        Composant {
            id,
            name,
            version: String::new(),
            detail: String::new(),
            state: EtatComposant::Ok,
        }
    }
}

/// Un programme interrogé.
#[derive(Debug, Clone)]
pub struct Question {
    pub programme: PathBuf,
    pub arguments: Vec<OsString>,
    pub variables: Vec<(String, OsString)>,
    pub delai: Duration,
}

/// Ce qu'il a répondu : son code et ce qu'il a dit (ses deux sorties).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reponse {
    pub code: Option<i32>,
    pub sortie: String,
}

/// Comment interroger un programme : `None` s'il ne démarre pas ou ne finit pas à temps.
pub type Interroger = Arc<dyn Fn(Question) -> BoxFuture<'static, Option<Reponse>> + Send + Sync>;

/// Lance le programme et rend ce qu'il a dit ; arrêté s'il dépasse son délai.
pub async fn interroger(question: Question) -> Option<Reponse> {
    let mut commande = Commande::new(&question.programme).arguments(&question.arguments);
    for (nom, valeur) in &question.variables {
        commande = commande.variable(nom, valeur);
    }
    let mut enfant = processus::lancer(commande).await.ok()?;
    let mut flux: Vec<Box<dyn tokio::io::AsyncRead + Unpin + Send>> = Vec::new();
    if let Some(sortie) = enfant.sortie() {
        flux.push(Box::new(sortie));
    }
    if let Some(erreurs) = enfant.erreurs() {
        flux.push(Box::new(erreurs));
    }
    let lectures = flux.into_iter().map(|mut flux| {
        tokio::spawn(async move {
            let mut octets = Vec::new();
            let mut tampon = [0u8; 4096];
            while let Ok(lus) = flux.read(&mut tampon).await {
                if lus == 0 {
                    break;
                }
                if octets.len() < SORTIE_MAX {
                    octets.extend_from_slice(&tampon[..lus]);
                }
            }
            octets
        })
    });
    let lectures: Vec<_> = lectures.collect();
    let fin = tokio::time::timeout(question.delai, enfant.attendre()).await;
    let Ok(Ok(fin)) = fin else {
        let _ = enfant.tuer().await;
        return None;
    };
    let mut sortie = Vec::new();
    for lecture in lectures {
        if let Ok(Ok(octets)) = tokio::time::timeout(Duration::from_secs(2), lecture).await {
            sortie.extend(octets);
        }
    }
    Some(Reponse {
        code: fin.code(),
        sortie: String::from_utf8_lossy(&sortie).into_owned(),
    })
}

/// PyTorch : « 2.9.1+cu130 » → 2.9.1 et CUDA 13.0 ; une version sans CUDA ne peut pas créer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VersionTorch {
    pub version: String,
    pub cuda: String,
    pub processeur: bool,
}

pub fn version_torch(valeur: &str) -> VersionTorch {
    let (version, local) = valeur.split_once('+').unwrap_or((valeur, ""));
    let cuda = local
        .strip_prefix("cu")
        .filter(|chiffres| chiffres.len() >= 2 && chiffres.bytes().all(|octet| octet.is_ascii_digit()))
        .map(|chiffres| {
            format!(
                "{}.{}",
                &chiffres[..chiffres.len() - 1],
                &chiffres[chiffres.len() - 1..]
            )
        })
        .unwrap_or_default();
    VersionTorch {
        version: version.to_owned(),
        cuda,
        processeur: local == "cpu",
    }
}

/// « NVIDIA GeForce RTX 4070, 581.57, 12282 » (nom, pilote, mémoire en Mio) : la version du pilote, et le nom de la
/// carte avec sa mémoire.
pub fn version_nvidia(sortie: &str) -> Option<(String, String)> {
    let ligne = sortie
        .lines()
        .map(str::trim)
        .find(|ligne| ligne.split(',').count() >= 3)?;
    let mut parties = ligne.split(',').map(str::trim);
    let (nom, pilote, memoire) = (parties.next()?, parties.next()?, parties.next()?);
    let gio = (memoire.parse::<f64>().unwrap_or(f64::NAN) / 1024.0).round();
    let detail = [
        nom.to_owned(),
        if gio > 0.0 { format!("{gio} Go") } else { String::new() },
    ]
    .into_iter()
    .filter(|partie| !partie.is_empty())
    .collect::<Vec<_>>()
    .join(" · ");
    Some((pilote.to_owned(), detail))
}

/// Ce que `nvidia-smi` dit des cartes : le nom, le pilote, la mémoire de chacune.
pub fn question_nvidia() -> Question {
    Question {
        programme: PathBuf::from("nvidia-smi"),
        arguments: [
            "--query-gpu=name,driver_version,memory.total",
            "--format=csv,noheader,nounits",
        ]
        .map(OsString::from)
        .to_vec(),
        variables: Vec::new(),
        delai: Duration::from_secs(8),
    }
}

/// Le pilote NVIDIA : sa version et la carte, ou « Aucune carte NVIDIA trouvée. ».
pub async fn ligne_nvidia(interroger: &Interroger) -> Composant {
    let ligne = Composant::new("nvidia", "Pilote NVIDIA");
    match interroger(question_nvidia())
        .await
        .filter(|reponse| reponse.code == Some(0))
        .and_then(|reponse| version_nvidia(&reponse.sortie))
    {
        Some((version, detail)) => Composant {
            version,
            detail,
            ..ligne
        },
        None => Composant {
            state: EtatComposant::Off,
            detail: "Aucune carte NVIDIA trouvée.".into(),
            ..ligne
        },
    }
}

/// Python et ses bibliothèques : celui de l'utilisateur (Paramètres › Génération), sinon l'environnement privé.
/// Pas encore préparé : il vient avec le premier « Télécharger » d'un modèle ; rien n'est lancé.
pub async fn lignes_python(
    python_utilisateur: Option<&Path>,
    dossier: &Path,
    os: Os,
    interroger: &Interroger,
) -> Vec<Composant> {
    let prive = python_utilisateur.is_none();
    let python = python_utilisateur.map_or_else(|| interprete(dossier, os), Path::to_path_buf);
    let ligne = Composant::new("python", "Python de génération");
    if prive && !python.exists() {
        return vec![Composant {
            state: EtatComposant::Missing,
            detail:
                "Pas encore installé : il vient avec le premier « Télécharger » d’un modèle (Paramètres › Modèles), \
                     ou avec « Vérifier l’environnement »."
                    .into(),
            ..ligne
        }];
    }
    let reponse = interroger(Question {
        programme: python.clone(),
        arguments: ["-I", "-c", SONDE_PYTHON].map(OsString::from).to_vec(),
        variables: variables(dossier),
        delai: Duration::from_secs(20),
    })
    .await;
    let lu = reponse.filter(|reponse| reponse.code == Some(0)).and_then(|reponse| {
        let derniere = reponse.sortie.trim().lines().last()?.to_owned();
        serde_json::from_str::<Value>(&derniere).ok()
    });
    let Some(lu) = lu else {
        return vec![Composant {
            state: EtatComposant::Error,
            detail: "Ce Python ne répond pas.".into(),
            ..ligne
        }];
    };
    let texte = |nom: &str| lu.get(nom).and_then(Value::as_str).unwrap_or_default().to_owned();
    let torch = version_torch(&texte("torch"));
    let absent = "Absent de l’environnement.";
    let mut lignes = vec![
        Composant {
            version: texte("python"),
            detail: if prive {
                "Environnement privé de Moodix".into()
            } else {
                python.to_string_lossy().into_owned()
            },
            ..ligne
        },
        Composant {
            detail: if !torch.cuda.is_empty() {
                format!("CUDA {}", torch.cuda)
            } else if torch.version.is_empty() {
                absent.into()
            } else if torch.processeur {
                "Sans CUDA".into()
            } else {
                String::new()
            },
            state: if torch.version.is_empty() {
                EtatComposant::Missing
            } else if torch.processeur {
                EtatComposant::Error
            } else {
                EtatComposant::Ok
            },
            version: torch.version,
            ..Composant::new("torch", "PyTorch")
        },
    ];
    for (id, nom) in [("diffusers", "Diffusers"), ("transformers", "Transformers")] {
        let version = texte(id);
        lignes.push(Composant {
            detail: if version.is_empty() {
                absent.into()
            } else {
                String::new()
            },
            state: if version.is_empty() {
                EtatComposant::Missing
            } else {
                EtatComposant::Ok
            },
            version,
            ..Composant::new(id, nom)
        });
    }
    lignes
}

#[cfg(test)]
mod essais {
    use super::*;
    use futures_util::FutureExt;
    use std::sync::Mutex;

    #[test]
    fn pytorch_et_nvidia_se_lisent_sans_rien_charger() {
        let torch = |version: &str, cuda: &str, processeur| VersionTorch {
            version: version.into(),
            cuda: cuda.into(),
            processeur,
        };
        assert_eq!(version_torch("2.14.0+cu130"), torch("2.14.0", "13.0", false));
        assert_eq!(version_torch("2.9.1+cu128"), torch("2.9.1", "12.8", false));
        assert_eq!(version_torch("2.9.1+cpu"), torch("2.9.1", "", true));
        assert_eq!(
            version_nvidia("NVIDIA GeForce RTX 4070 SUPER, 610.88, 12282\n"),
            Some(("610.88".into(), "NVIDIA GeForce RTX 4070 SUPER · 12 Go".into()))
        );
        assert_eq!(version_nvidia(""), None);
    }

    #[tokio::test]
    async fn les_lignes_disent_ce_qui_manque_ce_qui_echoue_et_ce_qui_ne_sert_pas() {
        let dossier = tempfile::tempdir().unwrap();
        let runtime = dossier.path().join("runtime");
        let lances = Arc::new(Mutex::new(Vec::new()));
        let interroger: Interroger = {
            let lances = lances.clone();
            Arc::new(move |question: Question| {
                lances.lock().unwrap().push(question.programme.clone());
                let reponse = if question.programme == Path::new("nvidia-smi") {
                    None
                } else {
                    Some(Reponse {
                        code: Some(0),
                        sortie: r#"{"python":"3.13.14","torch":"2.9.1+cpu","diffusers":"0.41.0","transformers":""}"#
                            .into(),
                    })
                };
                async move { reponse }.boxed()
            })
        };
        let os = if cfg!(windows) { Os::Windows } else { Os::Linux };
        // Pas d'environnement privé : Python vient avec le premier « Télécharger », rien n'est lancé.
        let lignes = lignes_python(None, &runtime, os, &interroger).await;
        assert_eq!(lignes.len(), 1);
        assert_eq!(lignes[0].state, EtatComposant::Missing);
        assert!(lignes[0].detail.contains("le premier « Télécharger » d’un modèle"));
        assert!(lances.lock().unwrap().is_empty());
        let nvidia = ligne_nvidia(&interroger).await;
        assert_eq!(
            (nvidia.state, nvidia.detail.as_str()),
            (EtatComposant::Off, "Aucune carte NVIDIA trouvée.")
        );
        // Un environnement préparé : un PyTorch sans CUDA ne peut pas créer, une bibliothèque absente est nommée.
        let python = interprete(&runtime, os);
        std::fs::create_dir_all(python.parent().unwrap()).unwrap();
        std::fs::write(&python, "").unwrap();
        let lignes = lignes_python(None, &runtime, os, &interroger).await;
        let par_id = |id: &str| lignes.iter().find(|ligne| ligne.id == id).unwrap().clone();
        assert_eq!(par_id("python").version, "3.13.14");
        assert_eq!(par_id("python").detail, "Environnement privé de Moodix");
        assert_eq!(
            (par_id("torch").state, par_id("torch").detail),
            (EtatComposant::Error, "Sans CUDA".into())
        );
        assert_eq!(par_id("diffusers").version, "0.41.0");
        assert_eq!(par_id("transformers").state, EtatComposant::Missing);
        assert_eq!(
            serde_json::to_value(par_id("transformers")).unwrap(),
            serde_json::json!({ "id": "transformers", "name": "Transformers", "version": "", "detail": "Absent de l’environnement.", "state": "missing" })
        );
    }
}
