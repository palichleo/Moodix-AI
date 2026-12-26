//! Les versions de ce sur quoi Axolithe tourne, pour Paramètres › Application (lib/components.mjs) : chaque
//! programme est interrogé sur sa version ; rien n'est installé, téléchargé ni chargé sur la carte. Une ligne dit
//! `{ id, name, version, detail, state }`, `state` étant `ok`, `missing`, `error` ou `off`.

use std::future::Future;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Serialize;

use crate::commande::{self, Reponse};

/// L'état d'un composant.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Etat {
    Ok,
    Missing,
    Error,
    Off,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Ligne {
    pub id: String,
    pub name: String,
    pub version: String,
    pub detail: String,
    pub state: Etat,
}

impl Ligne {
    fn new(id: &str, nom: &str) -> Self {
        Ligne {
            id: id.into(),
            name: nom.into(),
            version: String::new(),
            detail: String::new(),
            state: Etat::Ok,
        }
    }
}

/// Une version trouvée : ce qui est dit, et le détail à côté.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Trouvee {
    pub version: String,
    pub detail: String,
}

/// `[0-9a-f]{6,40}` au début de `texte` ; `fermee` : suivi de « ) ».
fn commit(texte: &str, fermee: bool) -> Option<&str> {
    let fin = texte.bytes().take_while(u8::is_ascii_hexdigit).count();
    if fermee {
        return ((6..=40).contains(&fin) && texte.as_bytes().get(fin) == Some(&b')')).then(|| &texte[..fin]);
    }
    (fin >= 6).then(|| &texte[..fin.min(40)])
}

/// « version: 6912 (a1b2c3d) », ou depuis llama.cpp 0.9 « version: 0.9.0-dev (build 12110, commit cd959bae9) », et le
/// premier appareil que llama.cpp a trouvé. Un build hors des versions publiées (celui d'Ollama dit « version: 1 »)
/// est nommé par son commit.
pub fn version_llama(sortie: &str) -> Option<Trouvee> {
    let bas = sortie.to_ascii_lowercase();
    let mut trouvee: Option<(Option<String>, u64, Option<String>)> = None;
    // La forme nommée d'abord, partout dans le texte ; puis la forme simple.
    for nommee in [true, false] {
        for (debut, _) in bas.match_indices("version:") {
            if debut > 0 && bas.as_bytes()[debut - 1].is_ascii_alphanumeric() {
                continue;
            }
            let reste = sortie[debut + 8..].trim_start();
            let chiffres = reste.bytes().take_while(u8::is_ascii_digit).count();
            if chiffres == 0 {
                continue;
            }
            if nommee {
                // (\d+\.[\w.+-]*)\s*\(\s*build\s+(\d+)(?:\s*,\s*commit\s+([0-9a-f]{6,40}))?
                if reste.as_bytes().get(chiffres) != Some(&b'.') {
                    continue;
                }
                let fin = chiffres
                    + 1
                    + reste[chiffres + 1..]
                        .bytes()
                        .take_while(|o| o.is_ascii_alphanumeric() || matches!(o, b'_' | b'.' | b'+' | b'-'))
                        .count();
                let numero = &reste[..fin];
                let Some(apres) = reste[fin..].trim_start().strip_prefix('(') else {
                    continue;
                };
                let apres = apres.trim_start();
                if !apres.get(..5).is_some_and(|mot| mot.eq_ignore_ascii_case("build")) {
                    continue;
                }
                let apres_build = &apres[5..];
                let espaces = apres_build.len() - apres_build.trim_start().len();
                if espaces == 0 {
                    continue;
                }
                let apres_build = apres_build.trim_start();
                let chiffres_build = apres_build.bytes().take_while(u8::is_ascii_digit).count();
                let Ok(build) = apres_build[..chiffres_build].parse::<u64>() else {
                    continue;
                };
                let reste_commit = apres_build[chiffres_build..].trim_start();
                let hash = reste_commit.strip_prefix(',').and_then(|r| {
                    let r = r.trim_start();
                    let r = r
                        .get(..6)
                        .filter(|m| m.eq_ignore_ascii_case("commit"))
                        .map(|_| &r[6..])?;
                    let sans = r.trim_start();
                    (sans.len() < r.len()).then_some(sans)?;
                    commit(sans, false).map(str::to_string)
                });
                trouvee = Some((Some(numero.to_string()), build, hash));
            } else {
                let Ok(build) = reste[..chiffres].parse::<u64>() else {
                    continue;
                };
                let apres = reste[chiffres..].trim_start();
                let hash = apres
                    .strip_prefix('(')
                    .and_then(|r| commit(r, true))
                    .map(str::to_string);
                trouvee = Some((None, build, hash));
            }
            break;
        }
        if trouvee.is_some() {
            break;
        }
    }
    let (numero, build, hash) = trouvee?;
    let hash = hash.map(|h| h.chars().take(7).collect::<String>()).unwrap_or_default();
    let appareil = sortie
        .lines()
        .find_map(|ligne| {
            let bas = ligne.to_ascii_lowercase();
            let debut = bas.find("device")?;
            let reste = ligne[debut + 6..]
                .trim_start()
                .strip_prefix('0')?
                .trim_start()
                .strip_prefix(':')?;
            Some(reste.split(',').next().unwrap_or_default().trim().to_string())
        })
        .unwrap_or_default();
    let publiee = build > 1 || hash.is_empty();
    let detail: Vec<String> = [
        numero.unwrap_or_default(),
        if publiee {
            if hash.is_empty() {
                String::new()
            } else {
                format!("commit {hash}")
            }
        } else {
            "build hors versions publiées".into()
        },
        appareil,
    ]
    .into_iter()
    .filter(|morceau| !morceau.is_empty())
    .collect();
    Some(Trouvee {
        version: if publiee { format!("b{build}") } else { hash },
        detail: detail.join(" · "),
    })
}

/// « 2.9.1+cu130 » donne 2.9.1 et CUDA 13.0 ; une version sans CUDA ne peut pas générer.
pub fn version_torch(valeur: &str) -> (String, String, bool) {
    let (version, local) = valeur.split_once('+').unwrap_or((valeur, ""));
    let cuda = local
        .strip_prefix("cu")
        .filter(|chiffres| chiffres.len() >= 2 && chiffres.bytes().all(|o| o.is_ascii_digit()))
        .map(|chiffres| {
            format!(
                "{}.{}",
                &chiffres[..chiffres.len() - 1],
                &chiffres[chiffres.len() - 1..]
            )
        })
        .unwrap_or_default();
    (version.to_string(), cuda, local == "cpu")
}

/// « NVIDIA GeForce RTX 4070, 581.57, 12282 » (nom, pilote, mémoire en Mio).
pub fn version_nvidia(sortie: &str) -> Option<Trouvee> {
    let ligne = sortie
        .lines()
        .map(str::trim)
        .find(|ligne| ligne.split(',').count() >= 3)?;
    let mut morceaux = ligne.split(',').map(str::trim);
    let nom = morceaux.next().unwrap_or_default();
    let pilote = morceaux.next().unwrap_or_default();
    let memoire = morceaux.next().and_then(|m| m.parse::<f64>().ok()).unwrap_or(f64::NAN);
    let go = (memoire / 1024.0 + 0.5).floor();
    let detail: Vec<String> = [
        nom.to_string(),
        if go > 0.0 { format!("{go} Go") } else { String::new() },
    ]
    .into_iter()
    .filter(|m| !m.is_empty())
    .collect();
    Some(Trouvee {
        version: pilote.to_string(),
        detail: detail.join(" · "),
    })
}

/// Lance un programme (remplacé dans les essais).
pub trait Lanceur {
    fn lancer(
        &self,
        programme: &Path,
        arguments: &[&str],
        variables: &[(String, String)],
        delai: Duration,
    ) -> impl Future<Output = Option<Reponse>> + Send;
}

pub struct Reel;

impl Lanceur for Reel {
    async fn lancer(
        &self,
        programme: &Path,
        arguments: &[&str],
        variables: &[(String, String)],
        delai: Duration,
    ) -> Option<Reponse> {
        commande::executer(programme, arguments, variables, delai).await
    }
}

/// Ce que les lignes interrogent.
pub struct Entrees {
    /// Le llama-server choisi, et l'environnement où il se lance (étape 4 : `nativeEnvironment`).
    pub moteur: Option<(PathBuf, Vec<(String, String)>)>,
    /// Le Python donné par l'utilisateur ; rien : celui de l'environnement privé d'Axolithe.
    pub python: Option<PathBuf>,
    /// Le dossier de l'environnement privé, et ses variables (`environmentVariables`).
    pub dossier_python: PathBuf,
    pub variables_python: Vec<(String, String)>,
}

const SONDE_PYTHON: &str = "import json,sys\nfrom importlib import metadata\ndef v(n):\n  try: return metadata.version(n)\n  except Exception: return \"\"\nprint(json.dumps({\"python\":sys.version.split()[0],\"torch\":v(\"torch\"),\"diffusers\":v(\"diffusers\"),\"transformers\":v(\"transformers\")}))";

async fn ligne_llama(entrees: &Entrees, lanceur: &impl Lanceur) -> Ligne {
    let ligne = Ligne::new("llama", "llama.cpp (llama-server)");
    let Some((chemin, variables)) = entrees
        .moteur
        .as_ref()
        .filter(|(chemin, _)| !chemin.as_os_str().is_empty())
    else {
        return Ligne {
            state: Etat::Missing,
            detail: "Aucun moteur choisi.".into(),
            ..ligne
        };
    };
    if !chemin.exists() {
        return Ligne {
            state: Etat::Missing,
            detail: "Fichier introuvable.".into(),
            ..ligne
        };
    }
    let reponse = lanceur
        .lancer(chemin, &["--version"], variables, Duration::from_secs(15))
        .await;
    let Some(mut trouvee) = reponse.and_then(|r| version_llama(&r.sortie)) else {
        return Ligne {
            state: Etat::Error,
            detail: "Ce programme ne donne pas de version de llama-server.".into(),
            ..ligne
        };
    };
    // Un build CUDA officiel sans ses bibliothèques ne voit aucune carte : jamais dit prêt.
    if crate::affectation::build_cuda(&chemin.to_string_lossy(), None) == Some(true)
        && !crate::affectation::bibliotheques_cuda(chemin)
    {
        return Ligne {
            state: Etat::Error,
            version: trouvee.version,
            detail: "Ses bibliothèques CUDA manquent : Axolithe les télécharge au prochain lancement du modèle.".into(),
            ..ligne
        };
    }
    // La copie de llama-server d'Ollama se met à jour avec Ollama.
    let texte = chemin.to_string_lossy().to_ascii_lowercase();
    if texte.contains("/ollama/")
        || texte.contains("\\ollama\\")
        || texte.contains("/ollama\\")
        || texte.contains("\\ollama/")
    {
        trouvee.detail = format!("{} · fourni par Ollama", trouvee.detail);
    }
    Ligne {
        version: trouvee.version,
        detail: trouvee.detail,
        ..ligne
    }
}

async fn lignes_python(entrees: &Entrees, lanceur: &impl Lanceur) -> Vec<Ligne> {
    let prive = entrees.python.is_none();
    let python = entrees.python.clone().unwrap_or_else(|| {
        let dans = if cfg!(windows) {
            "Scripts/python.exe"
        } else {
            "bin/python"
        };
        entrees.dossier_python.join("venv").join(dans)
    });
    let ligne = Ligne::new("python", "Python de génération");
    if prive && !python.exists() {
        return vec![Ligne {
            state: Etat::Missing,
            detail: "Pas encore installé : il vient avec le premier « Télécharger » d’un modèle (Paramètres › Création), ou avec « Vérifier l’environnement ».".into(),
            ..ligne
        }];
    }
    let reponse = lanceur
        .lancer(
            &python,
            &["-I", "-c", SONDE_PYTHON],
            &entrees.variables_python,
            Duration::from_secs(20),
        )
        .await;
    let lu = reponse
        .filter(|r| r.code == Some(0))
        .and_then(|r| {
            r.sortie
                .trim()
                .lines()
                .last()
                .and_then(|l| serde_json::from_str::<serde_json::Value>(l).ok())
        })
        .filter(serde_json::Value::is_object);
    let Some(lu) = lu else {
        return vec![Ligne {
            state: Etat::Error,
            detail: "Ce Python ne répond pas.".into(),
            ..ligne
        }];
    };
    let texte = |cle: &str| {
        lu.get(cle)
            .and_then(serde_json::Value::as_str)
            .unwrap_or_default()
            .to_string()
    };
    let (torch, cuda, cpu) = version_torch(&texte("torch"));
    let absent = "Absent de l’environnement.";
    let mut lignes = vec![
        Ligne {
            version: texte("python"),
            detail: if prive {
                "Environnement privé d’Axolithe".into()
            } else {
                python.to_string_lossy().into_owned()
            },
            ..ligne
        },
        Ligne {
            detail: if !cuda.is_empty() {
                format!("CUDA {cuda}")
            } else if torch.is_empty() {
                absent.into()
            } else if cpu {
                "Sans CUDA".into()
            } else {
                String::new()
            },
            state: if torch.is_empty() {
                Etat::Missing
            } else if cpu {
                Etat::Error
            } else {
                Etat::Ok
            },
            version: torch,
            ..Ligne::new("torch", "PyTorch")
        },
    ];
    for (id, nom) in [("diffusers", "Diffusers"), ("transformers", "Transformers")] {
        let version = texte(id);
        lignes.push(Ligne {
            detail: if version.is_empty() {
                absent.into()
            } else {
                String::new()
            },
            state: if version.is_empty() { Etat::Missing } else { Etat::Ok },
            version,
            ..Ligne::new(id, nom)
        });
    }
    lignes
}

async fn ligne_nvidia(lanceur: &impl Lanceur) -> Ligne {
    let ligne = Ligne::new("nvidia", "Pilote NVIDIA");
    let reponse = lanceur
        .lancer(
            Path::new("nvidia-smi"),
            &[
                "--query-gpu=name,driver_version,memory.total",
                "--format=csv,noheader,nounits",
            ],
            &[],
            Duration::from_secs(8),
        )
        .await;
    match reponse
        .filter(|r| r.code == Some(0))
        .and_then(|r| version_nvidia(&r.sortie))
    {
        Some(trouvee) => Ligne {
            version: trouvee.version,
            detail: trouvee.detail,
            ..ligne
        },
        None => Ligne {
            state: Etat::Off,
            detail: "Aucune carte NVIDIA trouvée.".into(),
            ..ligne
        },
    }
}

/// Toutes les lignes, demandées en même temps : llama.cpp d'abord.
pub async fn versions(entrees: &Entrees, lanceur: &impl Lanceur) -> Vec<Ligne> {
    let (llama, python, nvidia) = tokio::join!(
        ligne_llama(entrees, lanceur),
        lignes_python(entrees, lanceur),
        ligne_nvidia(lanceur)
    );
    let mut lignes = vec![llama, nvidia];
    lignes.extend(python);
    lignes
}

#[cfg(test)]
mod essais;
