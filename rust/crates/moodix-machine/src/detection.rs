//! Cet ordinateur tel que le choix d'un build de llama.cpp en a besoin (`detectDevice` de lib/llama-builds.mjs) :
//! son système, son processeur, ses cartes graphiques (le fabricant ; pour NVIDIA, la génération de chaque carte
//! et le CUDA que son pilote prend). Chaque programme interrogé a quelques secondes ; un qui ne répond pas compte
//! comme aucune carte de ce fabricant, sauf nvidia-smi (voir plus bas).

use std::future::Future;
use std::time::Duration;

use serde::Serialize;

use crate::commande::Reponse;

/// Le fabricant d'une carte.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Fabricant {
    Nvidia,
    Amd,
    Intel,
    Apple,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CarteVue {
    pub vendor: Fabricant,
    pub name: String,
    /// NVIDIA : sa génération (compute capability), rien si inconnue.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub compute_cap: Option<Option<f64>>,
    /// NVIDIA : le CUDA le plus récent que le pilote prend, `[majeur, mineur]`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cuda: Option<Option<[u32; 2]>>,
}

/// Le système et le processeur, nommés comme Node les nommait (`win32`, `linux`, `darwin` ; `x64`, `arm64`).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Appareil {
    pub platform: String,
    pub arch: String,
    pub gpus: Vec<CarteVue>,
}

pub fn systeme() -> &'static str {
    match std::env::consts::OS {
        "windows" => "win32",
        "macos" => "darwin",
        autre => autre,
    }
}

pub fn processeur() -> &'static str {
    match std::env::consts::ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        "x86" => "ia32",
        autre => autre,
    }
}

/// « CUDA Version: 13.0 » (pilotes anciens) ou « CUDA UMD Version: 13.3 » : le CUDA le plus récent que le pilote prend.
pub fn cuda_de(sortie: &str) -> Option<[u32; 2]> {
    let bas = sortie.to_ascii_lowercase();
    for (debut, _) in bas.match_indices("cuda") {
        let mut reste = &bas[debut + 4..];
        if let Some(apres) = reste.strip_prefix(" umd") {
            reste = apres;
        }
        let Some(reste) = reste.strip_prefix(" version:") else {
            continue;
        };
        let reste = reste.trim_start();
        let (majeur, mineur) = reste.split_once('.').unwrap_or((reste, ""));
        let chiffres = |texte: &str| -> Option<u32> {
            let fin = texte.bytes().take_while(u8::is_ascii_digit).count();
            texte[..fin].parse().ok()
        };
        if let (Some(majeur), Some(mineur)) = (
            chiffres(majeur).filter(|_| majeur.bytes().all(|o| o.is_ascii_digit())),
            chiffres(mineur),
        ) {
            return Some([majeur, mineur]);
        }
    }
    None
}

fn fabricant_de(texte: &str) -> Option<Fabricant> {
    let bas = texte.to_ascii_lowercase();
    let mot = |mot: &str| {
        bas.match_indices(mot).any(|(debut, _)| {
            let avant = bas[..debut].chars().next_back();
            let apres = bas[debut + mot.len()..].chars().next();
            let limite = |c: Option<char>| c.is_none_or(|c| !c.is_alphanumeric() && c != '_');
            limite(avant) && limite(apres)
        })
    };
    if bas.contains("nvidia") {
        Some(Fabricant::Nvidia)
    } else if mot("amd") || bas.contains("advanced micro") || bas.contains("radeon") || mot("ati") {
        Some(Fabricant::Amd)
    } else if bas.contains("intel") {
        Some(Fabricant::Intel)
    } else {
        None
    }
}

/// Ce que la détection demande au système (remplacé dans les essais).
pub trait Systeme {
    fn executer(
        &self,
        programme: &str,
        arguments: &[&str],
        delai: Duration,
    ) -> impl Future<Output = Option<Reponse>> + Send;
    fn lire_texte(&self, chemin: &str) -> impl Future<Output = Option<String>> + Send;
    fn lister(&self, dossier: &str) -> impl Future<Output = Vec<String>> + Send;
}

/// Le vrai système.
pub struct Reel;

impl Systeme for Reel {
    async fn executer(&self, programme: &str, arguments: &[&str], delai: Duration) -> Option<Reponse> {
        crate::commande::executer(programme, arguments, &[], delai).await
    }

    async fn lire_texte(&self, chemin: &str) -> Option<String> {
        tokio::fs::read_to_string(chemin).await.ok()
    }

    async fn lister(&self, dossier: &str) -> Vec<String> {
        let Ok(mut lecture) = tokio::fs::read_dir(dossier).await else {
            return Vec::new();
        };
        let mut noms = Vec::new();
        while let Ok(Some(entree)) = lecture.next_entry().await {
            noms.push(entree.file_name().to_string_lossy().into_owned());
        }
        noms
    }
}

/// Les cartes que nvidia-smi donne, avec leur génération et le CUDA que leur pilote prend ; rien quand il n'a pas répondu.
/// Un pilote trop ancien pour connaître la génération refuse la question : elle est reposée sans elle.
pub async fn cartes_nvidia(systeme: &impl Systeme) -> Option<Vec<CarteVue>> {
    let huit = Duration::from_secs(8);
    let mut listees = None;
    for champs in ["--query-gpu=name,compute_cap", "--query-gpu=name"] {
        let reponse = systeme
            .executer("nvidia-smi", &[champs, "--format=csv,noheader"], huit)
            .await?;
        if reponse.code == Some(0) {
            listees = Some(reponse.sortie);
            break;
        }
    }
    let Some(listees) = listees else {
        return Some(Vec::new());
    };
    let cuda = systeme
        .executer("nvidia-smi", &[], huit)
        .await
        .and_then(|r| cuda_de(&r.sortie));
    let cartes = listees.lines().filter_map(|ligne| {
        let mut morceaux = ligne.split(',').map(str::trim);
        let nom = morceaux.next().filter(|nom| !nom.is_empty())?;
        let capacite = morceaux
            .next()
            .and_then(|c| c.parse::<f64>().ok())
            .filter(|c| *c != 0.0);
        Some(CarteVue {
            vendor: Fabricant::Nvidia,
            name: nom.into(),
            compute_cap: Some(capacite),
            cuda: Some(cuda),
        })
    });
    Some(cartes.collect())
}

/// Cet ordinateur. Une carte NVIDIA que nvidia-smi ne donne pas (pas de réponse en 8 s, un pilote abîmé, Debian
/// qui le livre à part) compte quand même, sans sa génération ni son CUDA : chaque build CUDA est alors essayé,
/// le plus récent d'abord. Une fois que nvidia-smi a donné des cartes, ce sont elles les NVIDIA.
pub async fn detecter(systeme: &impl Systeme, plateforme: &str, arch: &str) -> Appareil {
    if plateforme == "darwin" {
        let mut cartes = Vec::new();
        if arch == "arm64" {
            cartes.push(CarteVue {
                vendor: Fabricant::Apple,
                name: "Apple Silicon".into(),
                compute_cap: None,
                cuda: None,
            });
        }
        return Appareil {
            platform: plateforme.into(),
            arch: arch.into(),
            gpus: cartes,
        };
    }
    let mut cartes = cartes_nvidia(systeme).await.unwrap_or_default();
    let donnees = cartes.len();
    let mut ajouter = |fabricant: Option<Fabricant>, nom: String| match fabricant {
        Some(Fabricant::Nvidia) if donnees == 0 => cartes.push(CarteVue {
            vendor: Fabricant::Nvidia,
            name: nom,
            compute_cap: Some(None),
            cuda: Some(None),
        }),
        Some(Fabricant::Nvidia) | None => {}
        Some(autre @ (Fabricant::Amd | Fabricant::Intel | Fabricant::Apple)) => cartes.push(CarteVue {
            vendor: autre,
            name: nom,
            compute_cap: None,
            cuda: None,
        }),
    };
    if plateforme == "win32" {
        let reponse = systeme
            .executer(
                "powershell.exe",
                &[
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    "Get-CimInstance Win32_VideoController | ForEach-Object { $_.AdapterCompatibility + \"|\" + $_.Name }",
                ],
                Duration::from_secs(15),
            )
            .await;
        for ligne in reponse.map(|r| r.sortie).unwrap_or_default().lines() {
            let mut morceaux = ligne.split('|').map(str::trim);
            let fabricant = morceaux.next().unwrap_or_default();
            let nom = morceaux.next().unwrap_or_default();
            ajouter(
                fabricant_de(&format!("{fabricant} {nom}")),
                if nom.is_empty() { fabricant } else { nom }.to_string(),
            );
        }
    } else if plateforme == "linux" {
        for carte in systeme.lister("/sys/class/drm").await {
            let numero = carte
                .strip_prefix("card")
                .filter(|n| !n.is_empty() && n.bytes().all(|o| o.is_ascii_digit()));
            if numero.is_none() {
                continue;
            }
            let id = systeme
                .lire_texte(&format!("/sys/class/drm/{carte}/device/vendor"))
                .await
                .unwrap_or_default()
                .trim()
                .to_ascii_lowercase();
            let fabricant = match id.as_str() {
                "0x1002" => Some(Fabricant::Amd),
                "0x8086" => Some(Fabricant::Intel),
                "0x10de" => Some(Fabricant::Nvidia),
                _ => None,
            };
            ajouter(fabricant, carte);
        }
    }
    Appareil {
        platform: plateforme.into(),
        arch: arch.into(),
        gpus: cartes,
    }
}

#[cfg(test)]
mod essais;
