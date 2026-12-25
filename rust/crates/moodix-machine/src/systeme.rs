//! Ce que le système fait pour Moodix : choisir un fichier (lib/file-picker.mjs), ouvrir un dossier des modèles
//! (lib/open-folder.mjs) ou un lien dans le navigateur (`openBrowser` de server.mjs), le raccourci du Bureau
//! (lib/desktop-shortcut.mjs).
//!
//! L'explorateur et le navigateur ouverts ne sont pas liés à Moodix : ils restent ouverts après lui. Le sélecteur
//! et PowerShell, eux, le sont (`processus`).

use std::path::{Path, PathBuf};
use std::time::Duration;

use base64::Engine as _;
use moodix_core::{Code, Probleme};
use tokio::io::AsyncReadExt;

use crate::processus::{self, Commande};

/// Ce que la page peut demander de choisir.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Genre {
    Moteur,
    Modele,
    Projecteur,
    Generation,
    Tokenizer,
    Dossier,
}

impl Genre {
    pub fn depuis(nom: &str) -> Option<Self> {
        Some(match nom {
            "engine" => Genre::Moteur,
            "model" => Genre::Modele,
            "projector" => Genre::Projecteur,
            "generation" => Genre::Generation,
            "tokenizer" => Genre::Tokenizer,
            "directory" => Genre::Dossier,
            _ => return None,
        })
    }

    fn titre(self) -> &'static str {
        match self {
            Genre::Moteur => "Choisir le moteur llama-server",
            Genre::Modele => "Choisir le modèle GGUF",
            Genre::Projecteur => "Choisir le projecteur de vision",
            Genre::Generation => "Choisir un modèle de génération",
            Genre::Tokenizer => "Choisir tokenizer.json",
            Genre::Dossier => "Choisir le dossier des modèles",
        }
    }
}

/// Les octets lus d'un sélecteur, au plus.
const REPONSE_MAX: usize = 8192;

/// Lance un sélecteur et rend ce qu'il a écrit ; `annule` : le code de sortie d'un choix abandonné.
async fn selecteur(
    programme: &str,
    arguments: &[String],
    variables: &[(String, String)],
    annule: Option<i32>,
) -> Result<Result<String, std::io::Error>, Probleme> {
    let mut commande = Commande::new(programme).arguments(arguments);
    for (nom, valeur) in variables {
        commande = commande.variable(nom, valeur);
    }
    let mut enfant = match processus::lancer(commande).await {
        Ok(enfant) => enfant,
        Err(erreur) => return Ok(Err(erreur)),
    };
    let mut sortie = enfant.sortie();
    let mut erreurs = enfant.erreurs();
    let lecture = async {
        let mut octets = Vec::new();
        let mut dites = Vec::new();
        let lire_sortie = async {
            if let Some(sortie) = sortie.as_mut() {
                let _ = sortie.take(REPONSE_MAX as u64 + 1).read_to_end(&mut octets).await;
            }
        };
        let lire_erreurs = async {
            if let Some(erreurs) = erreurs.as_mut() {
                let _ = erreurs.read_to_end(&mut dites).await;
            }
        };
        tokio::join!(lire_sortie, lire_erreurs);
        (octets, dites)
    };
    // La demande abandonnée (la page fermée) lâche cette attente : le sélecteur est tué avec `enfant`.
    let (octets, dites) = lecture.await;
    if octets.len() > REPONSE_MAX {
        let _ = enfant.tuer().await;
        return Err(Probleme::new(Code::ReponseSelecteurTropLongue));
    }
    let fin = enfant.attendre().await.map_err(Probleme::interne)?;
    let texte = String::from_utf8_lossy(&octets).into_owned();
    match fin.code() {
        Some(0) => Ok(Ok(texte.trim_end_matches(['\r', '\n']).to_string())),
        code if code.is_some() && code == annule => Ok(Ok(String::new())),
        Some(_) | None => {
            let dites = String::from_utf8_lossy(&dites);
            let dernier: String = dites
                .chars()
                .rev()
                .take(2000)
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .collect();
            Err(Probleme::new(Code::SelecteurEchoue).avec("erreurs", dernier))
        }
    }
}

fn script_windows(genre: Genre) -> String {
    let filtre = match genre {
        Genre::Generation => "Modèles Safetensors (*.safetensors)|*.safetensors",
        Genre::Tokenizer => "Fichiers JSON (*.json)|*.json",
        Genre::Moteur => "llama-server.exe|llama-server.exe|Exécutables (*.exe)|*.exe",
        Genre::Modele | Genre::Projecteur | Genre::Dossier => "Modèles GGUF (*.gguf)|*.gguf",
    };
    let corps = if genre == Genre::Dossier {
        format!(
            "  $dialog.Description = '{}'\n  $dialog.ShowNewFolderButton = $true\n  if ($env:ATELIER_DIALOG_INITIAL -and (Test-Path -LiteralPath $env:ATELIER_DIALOG_INITIAL -PathType Container)) {{ $dialog.SelectedPath = $env:ATELIER_DIALOG_INITIAL }}\n  if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {{ [Console]::WriteLine($dialog.SelectedPath) }}",
            genre.titre()
        )
    } else {
        format!(
            "\n  $dialog.Title = '{}'\n  $dialog.Filter = '{filtre}'\n  $dialog.CheckFileExists = $true\n  $dialog.Multiselect = $false\n  if ($env:ATELIER_DIALOG_INITIAL) {{\n    try {{\n      $initial = Get-Item -LiteralPath $env:ATELIER_DIALOG_INITIAL -ErrorAction SilentlyContinue\n      if ($initial -and $initial.PSIsContainer) {{ $dialog.InitialDirectory = $initial.FullName }}\n      else {{\n        $parent = [System.IO.Path]::GetDirectoryName($env:ATELIER_DIALOG_INITIAL)\n        if ($parent -and (Test-Path -LiteralPath $parent -PathType Container)) {{ $dialog.InitialDirectory = $parent }}\n        if ($initial) {{ $dialog.FileName = $initial.Name }}\n      }}\n    }} catch {{ }} # An invalid typed path must not prevent browsing for a replacement.\n  }}\n  if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {{ [Console]::WriteLine($dialog.FileName) }}",
            genre.titre()
        )
    };
    format!(
        "$ErrorActionPreference = 'Stop'\nAdd-Type -AssemblyName System.Windows.Forms\n[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)\n$dialog = New-Object System.Windows.Forms.{}\ntry {{\n{corps}\n}} finally {{ $dialog.Dispose() }}",
        if genre == Genre::Dossier {
            "FolderBrowserDialog"
        } else {
            "OpenFileDialog"
        }
    )
}

/// Le script en `-EncodedCommand` : UTF-16 en base 64. Le chemin de départ passe par l'environnement, jamais
/// écrit dans le script.
pub fn commande_windows(genre: Genre) -> Vec<String> {
    let utf16: Vec<u8> = script_windows(genre)
        .encode_utf16()
        .flat_map(u16::to_le_bytes)
        .collect();
    vec![
        "-NoProfile".into(),
        "-STA".into(),
        "-EncodedCommand".into(),
        base64::engine::general_purpose::STANDARD.encode(utf16),
    ]
}

/// Fait choisir un fichier ou un dossier à l'utilisateur ; rien s'il renonce. `plateforme` : `win32`, `linux`, autre.
pub async fn choisir_fichier(genre: Genre, initial: &str, plateforme: &str) -> Result<Option<String>, Probleme> {
    if initial.chars().count() > 4096 || initial.contains(['\0', '\r', '\n']) {
        return Err(Probleme::new(Code::CheminInitialInvalide));
    }
    let initial = initial.trim();
    let initial = initial
        .strip_prefix('"')
        .and_then(|reste| reste.strip_suffix('"'))
        .unwrap_or(initial)
        .to_string();
    let choisi = match plateforme {
        "win32" => selecteur(
            "powershell.exe",
            &commande_windows(genre),
            &[("ATELIER_DIALOG_INITIAL".into(), initial.clone())],
            None,
        )
        .await?
        .map_err(Probleme::interne)?,
        "linux" => {
            let dossier = if !initial.is_empty() && tokio::fs::metadata(&initial).await.is_ok_and(|m| m.is_dir()) {
                initial.clone()
            } else {
                dossier_posix(&initial)
            };
            let depart = if initial.is_empty() {
                String::new()
            } else {
                format!("{}/", dossier.trim_end_matches('/'))
            };
            let filtre = match genre {
                Genre::Generation => "*.safetensors",
                Genre::Tokenizer => "*.json",
                Genre::Moteur => "*",
                Genre::Modele | Genre::Projecteur | Genre::Dossier => "*.gguf *.GGUF",
            };
            let mut zenity = vec!["--file-selection".to_string(), format!("--title={}", genre.titre())];
            if genre == Genre::Dossier {
                zenity.push("--directory".into());
            } else {
                zenity.push(format!("--file-filter={filtre}"));
            }
            if !depart.is_empty() {
                zenity.push(format!("--filename={depart}"));
            }
            match selecteur("zenity", &zenity, &[], Some(1)).await? {
                Ok(choisi) => choisi,
                Err(erreur) if erreur.kind() == std::io::ErrorKind::NotFound => {
                    let kdialog: Vec<String> = if genre == Genre::Dossier {
                        vec![
                            "--getexistingdirectory".into(),
                            depart,
                            "--title".into(),
                            genre.titre().into(),
                        ]
                    } else {
                        vec![
                            "--getopenfilename".into(),
                            depart,
                            filtre.into(),
                            "--title".into(),
                            genre.titre().into(),
                        ]
                    };
                    match selecteur("kdialog", &kdialog, &[], Some(1)).await? {
                        Ok(choisi) => choisi,
                        Err(erreur) if erreur.kind() == std::io::ErrorKind::NotFound => {
                            return Err(Probleme::new(Code::AucunSelecteur));
                        }
                        Err(erreur) => return Err(Probleme::interne(erreur)),
                    }
                }
                Err(erreur) => return Err(Probleme::interne(erreur)),
            }
        }
        _ => return Err(Probleme::new(Code::SelecteurIndisponible)),
    };
    verifier_choix(genre, &choisi, plateforme)
}

/// `posix.dirname` : le dossier d'un chemin POSIX.
fn dossier_posix(chemin: &str) -> String {
    let sans_fin = chemin.trim_end_matches('/');
    if sans_fin.is_empty() {
        return if chemin.starts_with('/') {
            "/".into()
        } else {
            ".".into()
        };
    }
    match sans_fin.rfind('/') {
        Some(0) => "/".into(),
        Some(position) => sans_fin[..position].trim_end_matches('/').to_string(),
        None => ".".into(),
    }
}

fn absolu_windows(chemin: &str) -> bool {
    let octets = chemin.as_bytes();
    (octets.len() >= 3 && octets[0].is_ascii_alphabetic() && octets[1] == b':' && matches!(octets[2], b'\\' | b'/'))
        || chemin.starts_with('\\')
        || chemin.starts_with('/')
}

/// Ce qui a été choisi, vérifié : un chemin absolu, du bon genre.
pub fn verifier_choix(genre: Genre, choisi: &str, plateforme: &str) -> Result<Option<String>, Probleme> {
    if choisi.is_empty() {
        return Ok(None);
    }
    let absolu = if plateforme == "linux" {
        choisi.starts_with('/')
    } else {
        absolu_windows(choisi)
    };
    if !absolu || choisi.contains(['\0', '\r', '\n']) || choisi.chars().count() > 4096 {
        return Err(Probleme::new(Code::FichierSelectionneInvalide));
    }
    let finit = |extension: &str| {
        choisi.len() >= extension.len() && choisi[choisi.len() - extension.len()..].eq_ignore_ascii_case(extension)
    };
    match genre {
        Genre::Modele | Genre::Projecteur if !finit(".gguf") => Err(Probleme::new(Code::SelectionnezGguf)),
        Genre::Generation if !finit(".safetensors") => Err(Probleme::new(Code::SelectionnezSafetensors)),
        Genre::Tokenizer if !finit(".json") => Err(Probleme::new(Code::SelectionnezJson)),
        Genre::Moteur if plateforme == "win32" && !finit(".exe") => Err(Probleme::new(Code::SelectionnezExe)),
        Genre::Moteur | Genre::Modele | Genre::Projecteur | Genre::Generation | Genre::Tokenizer | Genre::Dossier => {
            Ok(Some(choisi.to_string()))
        }
    }
}

/// Lance un programme du système qui doit survivre à Moodix (l'explorateur, le navigateur), sans l'attendre.
fn ouvrir_avec(programme: &str, arguments: &[&str]) -> std::io::Result<()> {
    let mut commande = std::process::Command::new(programme);
    commande.args(arguments);
    lancer_seul(commande)
}

/// Lancé sans entrée ni sortie, relevé à sa fin.
fn lancer_seul(mut commande: std::process::Command) -> std::io::Result<()> {
    commande
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    let mut enfant = commande.spawn()?;
    // Relevé à sa fin, pour qu'il ne reste pas en zombie.
    std::thread::spawn(move || enfant.wait());
    Ok(())
}

/// Ouvre un dossier des modèles dans l'explorateur du système : seulement un de ceux que les réglages nomment
/// (`permis`), et seulement s'il existe. Rien n'y est lu ni écrit.
pub fn ouvrir_dossier(chemin: &str, permis: &[PathBuf]) -> Result<PathBuf, Probleme> {
    if chemin.trim().is_empty() {
        return Err(Probleme::new(Code::AucunDossierAOuvrir));
    }
    let demande = std::path::absolute(chemin.trim()).map_err(|_| Probleme::new(Code::DossierNonOuvrable))?;
    let meme = |autre: &Path| {
        std::path::absolute(autre).is_ok_and(|autre| {
            if cfg!(windows) {
                autre.to_string_lossy().to_lowercase() == demande.to_string_lossy().to_lowercase()
            } else {
                autre == demande
            }
        })
    };
    if !permis.iter().filter(|p| !p.as_os_str().is_empty()).any(|p| meme(p)) {
        return Err(Probleme::new(Code::DossierNonOuvrable));
    }
    if !demande.is_dir() {
        return Err(Probleme::new(Code::DossierAbsent));
    }
    montrer_le_dossier(&demande)?;
    Ok(demande)
}

/// Montre un dossier qui existe dans l'explorateur du système : jamais un fichier, jamais une commande.
pub fn montrer_le_dossier(dossier: &Path) -> Result<(), Probleme> {
    if !dossier.is_dir() {
        return Err(Probleme::new(Code::DossierAbsent));
    }
    ouvrir_par_le_systeme(dossier);
    Ok(())
}

/// Un échec de l'explorateur n'est pas dit (l'ancien code ne le disait pas non plus).
fn ouvrir_par_le_systeme(chemin: &Path) {
    #[cfg(windows)]
    let ouvert = {
        use std::os::windows::process::CommandExt as _;
        let mut commande = std::process::Command::new("explorer.exe");
        commande.raw_arg(entre_guillemets(chemin));
        lancer_seul(commande)
    };
    #[cfg(not(windows))]
    let ouvert = ouvrir_avec(
        if cfg!(target_os = "macos") { "open" } else { "xdg-open" },
        &[&chemin.to_string_lossy()],
    );
    if let Err(erreur) = ouvert {
        tracing::warn!("explorateur : {erreur}");
    }
}

/// Ouvre un tableau que Moodix a écrit (`.csv`) dans le programme que l'utilisateur a choisi pour eux ; rien d'autre.
pub fn ouvrir_un_tableau(fichier: &Path) -> Result<(), Probleme> {
    if !fichier.is_file() || fichier.extension().is_none_or(|extension| extension != "csv") {
        return Err(Probleme::new(Code::DossierNonOuvrable));
    }
    ouvrir_par_le_systeme(fichier);
    Ok(())
}

/// L'argument de l'Explorateur, toujours entre guillemets : sans eux, il coupe un chemin sans espace à la virgule.
/// Un chemin Windows ne contient pas de guillemet. La racine d'un disque (« F:\ ») reste nue : sa barre finale
/// échapperait le guillemet qui la suit.
#[cfg_attr(not(windows), allow(dead_code))]
fn entre_guillemets(dossier: &Path) -> String {
    let texte = dossier.to_string_lossy().replace('"', "");
    if texte.ends_with('\\') {
        texte
    } else {
        format!("\"{texte}\"")
    }
}

/// Le lien d'une page du web à ouvrir dans le navigateur : http ou https, sans identifiants ; jamais un fichier ni
/// une commande. Rend l'adresse telle qu'ouverte.
pub fn lien_ouvrable(adresse: &str) -> Result<String, Probleme> {
    let refus = || Probleme::new(Code::LienNonOuvrable);
    if adresse.is_empty() || adresse.chars().count() > 2000 {
        return Err(refus());
    }
    let lien = url::Url::parse(adresse).map_err(|_| refus())?;
    if !matches!(lien.scheme(), "http" | "https") || !lien.username().is_empty() || lien.password().is_some() {
        return Err(refus());
    }
    Ok(lien.to_string())
}

/// Ouvre une adresse dans le navigateur du système.
pub fn ouvrir_lien(adresse: &str) {
    let resultat = if cfg!(windows) {
        ouvrir_avec("rundll32.exe", &["url.dll,FileProtocolHandler", adresse])
    } else if cfg!(target_os = "macos") {
        ouvrir_avec("open", &[adresse])
    } else {
        ouvrir_avec("xdg-open", &[adresse])
    };
    if resultat.is_err() {
        tracing::info!("Ouvrez cette adresse dans votre navigateur : {adresse}");
    }
}

/// Le raccourci « Moodix » du Bureau, vers le programme de Moodix. Windows seulement, et seulement là où ce
/// programme est. Fait par le shell de Windows lui-même (WScript.Shell), qui sait où est le Bureau (déplacé dans
/// OneDrive, renommé). Les chemins passent par l'environnement de la commande, jamais écrits dedans.
pub struct Raccourci {
    pub programme: PathBuf,
}

const NOM_RACCOURCI: &str = "Moodix.lnk";
const ETAT_RACCOURCI: &str = "$place = Join-Path ([Environment]::GetFolderPath('Desktop')) $env:MOODIX_SHORTCUT; Write-Output $place; if (Test-Path -LiteralPath $place) { Write-Output 'oui' } else { Write-Output 'non' }";
const FAIRE_RACCOURCI: &str = "$place = Join-Path ([Environment]::GetFolderPath('Desktop')) $env:MOODIX_SHORTCUT; $link = (New-Object -ComObject WScript.Shell).CreateShortcut($place); $link.TargetPath = $env:MOODIX_PROGRAM; $link.WorkingDirectory = $env:MOODIX_FOLDER; $link.IconLocation = $env:MOODIX_PROGRAM + ',0'; $link.Description = 'Moodix'; $link.Save(); Write-Output $place; if (Test-Path -LiteralPath $place) { Write-Output 'oui' } else { Write-Output 'non' }";

/// `script` pour un PowerShell dont la réponse est lue ici : en UTF-8. Sans cela, il écrit dans la page de code de sa
/// console, et « C:\Users\Léo » revient abîmé sur presque tous les Windows.
pub fn script_lu(script: &str) -> String {
    format!("[Console]::OutputEncoding = [Text.Encoding]::UTF8; {script}")
}

impl Raccourci {
    async fn executer(&self, script: &str) -> Result<(String, bool), String> {
        let dossier = self.programme.parent().map(Path::to_path_buf).unwrap_or_default();
        let variables = [
            ("MOODIX_SHORTCUT".to_string(), NOM_RACCOURCI.to_string()),
            (
                "MOODIX_PROGRAM".to_string(),
                self.programme.to_string_lossy().into_owned(),
            ),
            ("MOODIX_FOLDER".to_string(), dossier.to_string_lossy().into_owned()),
        ];
        let reponse = crate::commande::executer(
            "powershell.exe",
            &[
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                &script_lu(script),
            ],
            &variables,
            Duration::from_secs(15),
        )
        .await
        .ok_or_else(|| "la commande a échoué".to_string())?;
        let lignes: Vec<&str> = reponse
            .sortie
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .collect();
        let place = lignes.first().copied().unwrap_or_default();
        if reponse.code != Some(0) || place.is_empty() {
            return Err(lignes.first().copied().unwrap_or("la commande a échoué").to_string());
        }
        Ok((place.to_string(), lignes.get(1) == Some(&"oui")))
    }

    fn offert(&self) -> bool {
        cfg!(windows) && self.programme.is_file()
    }

    /// `{ available, exists }`.
    pub async fn etat(&self) -> serde_json::Value {
        if !self.offert() {
            return serde_json::json!({ "available": false, "exists": false });
        }
        // Le Bureau illisible : offert quand même, sa création dira ce qui échoue.
        let existe = self.executer(ETAT_RACCOURCI).await.is_ok_and(|(_, la)| la);
        serde_json::json!({ "available": true, "exists": existe })
    }

    /// Le fait (de nouveau : il pointe alors vers ce dossier) ; où il est.
    pub async fn faire(&self) -> Result<serde_json::Value, Probleme> {
        if !self.offert() {
            return Err(Probleme::new(Code::RaccourciSansProgramme));
        }
        let (place, la) = self
            .executer(FAIRE_RACCOURCI)
            .await
            .map_err(|raison| Probleme::new(Code::RaccourciEchoue).avec("raison", raison))?;
        if !la {
            return Err(Probleme::new(Code::RaccourciAbsent));
        }
        Ok(serde_json::json!({ "available": true, "exists": true, "place": place }))
    }
}

#[cfg(test)]
mod essais;
