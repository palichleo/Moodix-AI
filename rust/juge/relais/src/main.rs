//! Le relais du juge. Copié sous le nom d'un vrai moteur (`python.exe`, `llama-server.exe`), il est lancé par
//! l'ancien et le nouveau serveur exactement comme le vrai : mêmes arguments, même environnement, mêmes tuyaux.
//! Il lit à côté de lui `<son nom>.relais.json` (`{"node": …, "script": …, "journal": …}`), lance
//! `node <script> <ses arguments>` en lui passant ses entrées et sorties, et rend son code de sortie.
//! Le faux moteur s'arrête de lui-même quand ce relais disparaît (il surveille son parent).

use std::path::PathBuf;
use std::process::{Command, ExitCode};

use serde::Deserialize;

#[derive(Deserialize)]
struct Relais {
    node: PathBuf,
    script: PathBuf,
    /// Où le faux moteur garde ce qu'il reçoit (`AXOLITHE_FAUX_JOURNAL`).
    journal: Option<PathBuf>,
}

fn configuration() -> Result<Relais, String> {
    let programme = std::env::current_exe().map_err(|erreur| erreur.to_string())?;
    let fichier = programme.with_extension("relais.json");
    let texte = std::fs::read_to_string(&fichier).map_err(|erreur| format!("{} : {erreur}", fichier.display()))?;
    serde_json::from_str(&texte).map_err(|erreur| format!("{} : {erreur}", fichier.display()))
}

fn main() -> ExitCode {
    let relais = match configuration() {
        Ok(relais) => relais,
        Err(erreur) => {
            eprintln!("relais du juge : {erreur}");
            return ExitCode::from(97);
        }
    };
    let mut commande = Command::new(&relais.node);
    commande.arg(&relais.script).args(std::env::args_os().skip(1));
    if let Some(journal) = &relais.journal {
        commande.env("AXOLITHE_FAUX_JOURNAL", journal);
    }
    match commande.status() {
        Ok(fin) => ExitCode::from(fin.code().and_then(|code| u8::try_from(code).ok()).unwrap_or(1)),
        Err(erreur) => {
            eprintln!("relais du juge : {} : {erreur}", relais.node.display());
            ExitCode::from(98)
        }
    }
}
