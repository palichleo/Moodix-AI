//! Ce que Windows répond pour de vrai : ses bibliothèques dans System32, la signature d'un fichier par PowerShell
//! (`Get-AuthenticodeSignature`, la vérification de Windows), et le lancement du fichier de Microsoft.

use std::path::{Path, PathBuf};
use std::time::Duration;

use futures_util::future::BoxFuture;

use super::Poste;

/// Ce que les moteurs chargent : sans l'une d'elles, Windows ne les ouvre pas. Le même paquet de Microsoft les pose.
const BIBLIOTHEQUES: [&str; 3] = ["vcruntime140.dll", "vcruntime140_1.dll", "msvcp140.dll"];
/// Le temps donné à la vérification d'une signature.
const VERIFICATION: Duration = Duration::from_secs(120);
/// La signature du fichier nommé par `AXOLITHE_SIGNE` (un nom de fichier ne s'écrit jamais dans le script) : le nom du
/// signataire, seulement si Windows la tient pour valable. Le module pris à sa place : la liste héritée d'un autre
/// PowerShell ne le fait pas manquer.
const SIGNATURE: &str = "$ErrorActionPreference='Stop'; \
    Import-Module \"$PSHOME\\Modules\\Microsoft.PowerShell.Security\\Microsoft.PowerShell.Security.psd1\"; \
    $s = Get-AuthenticodeSignature -LiteralPath $env:AXOLITHE_SIGNE; \
    if ($s.Status -eq 'Valid') { $s.SignerCertificate.GetNameInfo('SimpleName', $false) }";

fn system32() -> PathBuf {
    let racine = std::env::var_os("SystemRoot").map_or_else(|| PathBuf::from("C:\\Windows"), PathBuf::from);
    racine.join("System32")
}

pub struct Systeme;

impl Poste for Systeme {
    fn manque(&self) -> bool {
        cfg!(windows) && BIBLIOTHEQUES.iter().any(|nom| !system32().join(nom).is_file())
    }

    fn signataire(&self, fichier: &Path) -> BoxFuture<'static, Option<String>> {
        let fichier = fichier.to_string_lossy().into_owned();
        Box::pin(async move {
            // Son chemin entier : un « powershell.exe » posé ailleurs ne répond pas à sa place.
            let programme = system32().join("WindowsPowerShell").join("v1.0").join("powershell.exe");
            let reponse = axolithe_machine::commande::executer(
                &programme,
                &["-NoProfile", "-NonInteractive", "-Command", SIGNATURE],
                &[("AXOLITHE_SIGNE".into(), fichier)],
                VERIFICATION,
            )
            .await
            .filter(|reponse| reponse.code == Some(0))?;
            let nom = reponse.sortie.trim();
            (!nom.is_empty()).then(|| nom.to_string())
        })
    }

    fn poser(&self, fichier: &Path) -> BoxFuture<'static, Option<i32>> {
        let fichier = fichier.to_path_buf();
        Box::pin(async move {
            // Pas lié à Axolithe (`processus`) : le fermer ne coupe pas une installation de Windows.
            tokio::task::spawn_blocking(move || {
                let mut commande = std::process::Command::new(fichier);
                commande.args(["/install", "/quiet", "/norestart"]);
                #[cfg(windows)]
                {
                    use std::os::windows::process::CommandExt;
                    /// `CREATE_NO_WINDOW` : jamais une console à l'écran.
                    const SANS_CONSOLE: u32 = 0x0800_0000;
                    commande.creation_flags(SANS_CONSOLE);
                }
                commande.status()
            })
            .await
            .ok()?
            .map_err(|erreur| tracing::warn!("Visual C++ non lancé : {erreur}"))
            .ok()?
            .code()
        })
    }
}
