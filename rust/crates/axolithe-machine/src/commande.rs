//! Demander quelque chose à un programme du système (nvidia-smi, PowerShell, `--version` d'un moteur) et lire sa
//! réponse, lié à Axolithe et borné dans le temps.

use std::ffi::OsStr;
use std::sync::Arc;
use std::time::Duration;

use futures_util::future::BoxFuture;
use tokio::io::AsyncReadExt;
use tokio::sync::Mutex;

use crate::processus::{self, Commande};

/// Ce qu'un programme a répondu : son code de sortie (rien : tué par un signal) et ce qu'il a écrit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reponse {
    pub code: Option<i32>,
    pub sortie: String,
}

/// Le code d'un programme que Windows n'a pas pu ouvrir, une de ses bibliothèques introuvable (`STATUS_DLL_NOT_FOUND`).
pub const SANS_BIBLIOTHEQUE: i32 = 0xC000_0135_u32 as i32;

/// Ce qui est gardé de ce qu'un programme écrit (`runVersion`).
pub const GARDE: usize = 8000;

/// Lance `programme` et rend ce qu'il a écrit (sa sortie et ses erreurs, dans l'ordre d'arrivée) ; rien quand il
/// ne démarre pas ou ne finit pas à temps (`runVersion`).
pub async fn executer<S: AsRef<OsStr>>(
    programme: impl AsRef<OsStr>,
    arguments: &[S],
    variables: &[(String, String)],
    delai: Duration,
) -> Option<Reponse> {
    executer_en_gardant(programme, arguments, variables, delai, GARDE).await
}

/// `executer` pour une réponse plus longue (l'aide de llama-server, 50 Ko) : `garde` octets gardés.
pub async fn executer_en_gardant<S: AsRef<OsStr>>(
    programme: impl AsRef<OsStr>,
    arguments: &[S],
    variables: &[(String, String)],
    delai: Duration,
    garde: usize,
) -> Option<Reponse> {
    let mut commande = Commande::new(programme).arguments(arguments);
    for (nom, valeur) in variables {
        commande = commande.variable(nom, valeur);
    }
    repondre(commande, delai, garde).await
}

/// `executer_en_gardant` pour une commande déjà faite (son dossier, sa priorité).
pub async fn repondre(commande: Commande, delai: Duration, garde: usize) -> Option<Reponse> {
    let mut enfant = processus::lancer(commande).await.ok()?;
    let ecrit = Arc::new(Mutex::new(Vec::<u8>::new()));
    let lire = |flux: Option<Box<dyn tokio::io::AsyncRead + Unpin + Send>>| {
        let ecrit = ecrit.clone();
        async move {
            let Some(mut flux) = flux else {
                return;
            };
            let mut tampon = [0u8; 4096];
            while let Ok(n) = flux.read(&mut tampon).await {
                if n == 0 {
                    break;
                }
                let mut ecrit = ecrit.lock().await;
                if ecrit.len() < garde {
                    ecrit.extend_from_slice(&tampon[..n]);
                }
            }
        }
    };
    let sortie = enfant
        .sortie()
        .map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Unpin + Send>);
    let erreurs = enfant
        .erreurs()
        .map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Unpin + Send>);
    let travail = async {
        tokio::join!(lire(sortie), lire(erreurs));
        enfant.attendre().await
    };
    let fin = match tokio::time::timeout(delai, travail).await {
        Ok(Ok(fin)) => fin,
        Ok(Err(_)) | Err(_) => {
            let _ = enfant.tuer().await;
            return None;
        }
    };
    let octets = ecrit.lock().await;
    Some(Reponse {
        code: fin.code(),
        sortie: String::from_utf8_lossy(&octets).into_owned(),
    })
}

/// Lit la sortie entière d'un programme, ou rien (absent, en échec, trop long) : `execFile` de l'ancien code.
pub type Lire = Arc<dyn Fn(String, Vec<String>, Duration) -> BoxFuture<'static, String> + Send + Sync>;

/// La lecture réelle : la sortie seule, vide si le programme échoue.
pub fn lire_systeme() -> Lire {
    Arc::new(|programme, arguments, delai| {
        Box::pin(async move {
            let commande = Commande::new(&programme).arguments(&arguments);
            let Ok(mut enfant) = processus::lancer(commande).await else {
                return String::new();
            };
            let mut sortie = enfant.sortie();
            let erreurs = enfant.erreurs();
            let travail = async {
                let mut octets = Vec::new();
                let lire_sortie = async {
                    if let Some(sortie) = sortie.as_mut() {
                        // Un mégaoctet au plus, comme execFile.
                        let _ = sortie.take(1 << 20).read_to_end(&mut octets).await;
                    }
                };
                tokio::join!(lire_sortie, jeter(erreurs));
                (octets, enfant.attendre().await)
            };
            match tokio::time::timeout(delai, travail).await {
                Ok((octets, Ok(fin))) if fin.success() => String::from_utf8_lossy(&octets).into_owned(),
                Ok(_) | Err(_) => String::new(),
            }
        })
    })
}

/// Lit et jette ce qu'un programme écrit, jusqu'à sa fin : un tuyau que personne ne lit se remplit, et le programme
/// s'arrête au milieu d'une écriture.
pub async fn jeter(flux: Option<impl tokio::io::AsyncRead + Unpin>) {
    if let Some(mut flux) = flux {
        let _ = tokio::io::copy(&mut flux, &mut tokio::io::sink()).await;
    }
}

/// `parseFloat` de JavaScript : le nombre au début du texte, ou rien.
pub fn nombre_js(texte: &str) -> Option<f64> {
    let texte = texte.trim_start();
    let octets = texte.as_bytes();
    let mut fin = 0;
    if matches!(octets.first(), Some(b'+' | b'-')) {
        fin = 1;
    }
    if texte[fin..].starts_with("Infinity") {
        return texte[..fin + 8].parse::<f64>().ok().or(Some(f64::INFINITY));
    }
    let debut_chiffres = fin;
    while octets.get(fin).is_some_and(u8::is_ascii_digit) {
        fin += 1;
    }
    let mut chiffres = fin > debut_chiffres;
    if octets.get(fin) == Some(&b'.') {
        let point = fin;
        fin += 1;
        while octets.get(fin).is_some_and(u8::is_ascii_digit) {
            fin += 1;
        }
        chiffres |= fin > point + 1;
        if !chiffres {
            return None;
        }
    }
    if !chiffres {
        return None;
    }
    if matches!(octets.get(fin), Some(b'e' | b'E')) {
        let mut exposant = fin + 1;
        if matches!(octets.get(exposant), Some(b'+' | b'-')) {
            exposant += 1;
        }
        let debut = exposant;
        while octets.get(exposant).is_some_and(u8::is_ascii_digit) {
            exposant += 1;
        }
        if exposant > debut {
            fin = exposant;
        }
    }
    texte[..fin].parse::<f64>().ok().filter(|n| n.is_finite())
}

#[cfg(test)]
mod essais {
    use super::*;

    /// Un programme qui écrit beaucoup sur ses erreurs (PowerShell quand WMI répond mal, un pilote qui se plaint)
    /// avant de répondre : ses erreurs sont lues et jetées, sinon le tuyau plein l'arrête jusqu'au délai.
    #[tokio::test]
    async fn des_erreurs_abondantes_ne_bloquent_pas_la_reponse() {
        let (programme, arguments) = if cfg!(windows) {
            (
                "powershell.exe",
                vec![
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    "[Console]::Error.Write('x' * 4000000); [Console]::Out.Write('ok')",
                ],
            )
        } else {
            ("sh", vec!["-c", "head -c 4000000 /dev/zero >&2; printf ok"])
        };
        let lu = lire_systeme()(
            programme.into(),
            arguments.into_iter().map(String::from).collect(),
            Duration::from_secs(30),
        )
        .await;
        assert_eq!(lu, "ok");
    }

    /// Un Windows neuf n'a pas les bibliothèques de Visual C++ : ce programme, à qui il en manque une, le dit aussitôt.
    #[cfg(windows)]
    #[tokio::test]
    async fn un_programme_sans_sa_bibliotheque_rend_son_code_sans_attendre() {
        let ici = tempfile::tempdir().unwrap();
        let mut octets = std::fs::read(std::env::current_exe().unwrap()).unwrap();
        let (vraie, absente) = (b"KERNEL32.dll", b"KERNEL3X.dll");
        let places: Vec<usize> = octets
            .windows(vraie.len())
            .enumerate()
            .filter(|(_, mot)| mot.eq_ignore_ascii_case(vraie))
            .map(|(place, _)| place)
            .collect();
        for place in places {
            octets[place..place + vraie.len()].copy_from_slice(absente);
        }
        let programme = ici.path().join("sans-bibliotheque.exe");
        std::fs::write(&programme, octets).unwrap();
        let reponse = executer(&programme, &["--list"], &[], Duration::from_secs(30)).await;
        assert_eq!(reponse.unwrap().code, Some(SANS_BIBLIOTHEQUE));
    }

    #[test]
    fn parse_float_comme_javascript() {
        assert_eq!(nombre_js(" 38.12 W"), Some(38.12));
        assert_eq!(nombre_js("12282"), Some(12282.0));
        assert_eq!(nombre_js("[N/A]"), None);
        assert_eq!(nombre_js(".5"), Some(0.5));
        assert_eq!(nombre_js("8."), Some(8.0));
        assert_eq!(nombre_js("-3e2x"), Some(-300.0));
        assert_eq!(nombre_js(""), None);
    }
}
