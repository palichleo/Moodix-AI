//! Repris de tests/file-picker.mjs, tests/desktop-shortcut.mjs et des refus de `/api/files/open` et
//! `/api/links/open`. Aucun essai n'ouvre de fenêtre, d'explorateur ni de navigateur, ni n'écrit sur le Bureau.

use super::*;

fn script(genre: Genre) -> String {
    let arguments = commande_windows(genre);
    assert_eq!(arguments[..3], ["-NoProfile", "-STA", "-EncodedCommand"]);
    let octets = base64::engine::general_purpose::STANDARD.decode(&arguments[3]).unwrap();
    let unites: Vec<u16> = octets
        .chunks(2)
        .map(|paire| u16::from_le_bytes([paire[0], paire[1]]))
        .collect();
    String::from_utf16(&unites).unwrap()
}

#[test]
fn le_selecteur_de_windows_ne_met_jamais_le_chemin_dans_le_script() {
    let modele = script(Genre::Modele);
    assert!(modele.contains("OpenFileDialog") && modele.contains("Modèles GGUF (*.gguf)|*.gguf"));
    assert!(modele.contains("$env:ATELIER_DIALOG_INITIAL") && modele.contains("UTF8Encoding"));
    let dossier = script(Genre::Dossier);
    assert!(dossier.contains("FolderBrowserDialog") && dossier.contains("Choisir le dossier des modèles"));
    assert!(script(Genre::Tokenizer).contains("Fichiers JSON (*.json)|*.json"));
    assert!(script(Genre::Moteur).contains("llama-server.exe|llama-server.exe"));
    assert_eq!(Genre::depuis("workflow"), None);
    assert_eq!(Genre::depuis("directory"), Some(Genre::Dossier));
}

#[test]
fn un_choix_abandonne_ne_rend_rien_un_mauvais_fichier_est_refuse() {
    let code = |r: Result<Option<String>, Probleme>| r.map_err(|p| p.code);
    assert_eq!(code(verifier_choix(Genre::Modele, "", "win32")), Ok(None));
    assert_eq!(
        code(verifier_choix(Genre::Modele, "C:\\Mes modèles\\é.gguf", "win32")),
        Ok(Some("C:\\Mes modèles\\é.gguf".into()))
    );
    assert_eq!(
        code(verifier_choix(Genre::Modele, "modele.gguf", "win32")),
        Err(Code::FichierSelectionneInvalide)
    );
    assert_eq!(
        code(verifier_choix(Genre::Modele, "C:\\a.bin", "win32")),
        Err(Code::SelectionnezGguf)
    );
    assert_eq!(
        code(verifier_choix(Genre::Generation, "C:\\a.gguf", "win32")),
        Err(Code::SelectionnezSafetensors)
    );
    assert_eq!(
        code(verifier_choix(Genre::Tokenizer, "C:\\a.txt", "win32")),
        Err(Code::SelectionnezJson)
    );
    assert_eq!(
        code(verifier_choix(Genre::Moteur, "C:\\llama-server", "win32")),
        Err(Code::SelectionnezExe)
    );
    assert_eq!(
        code(verifier_choix(Genre::Moteur, "/opt/llama/llama-server", "linux")),
        Ok(Some("/opt/llama/llama-server".into()))
    );
    assert_eq!(
        code(verifier_choix(Genre::Dossier, "/home/moi/Mes modèles", "linux")),
        Ok(Some("/home/moi/Mes modèles".into()))
    );
    assert_eq!(
        code(verifier_choix(Genre::Dossier, "C:\\x", "linux")),
        Err(Code::FichierSelectionneInvalide)
    );
    assert_eq!(
        code(verifier_choix(Genre::Modele, "C:\\a\nb.gguf", "win32")),
        Err(Code::FichierSelectionneInvalide)
    );
}

#[tokio::test]
async fn un_chemin_de_depart_invalide_ou_un_systeme_sans_selecteur() {
    let code = |r: Result<Option<String>, Probleme>| r.map_err(|p| p.code);
    assert_eq!(
        code(choisir_fichier(Genre::Modele, "a\nb", "win32").await),
        Err(Code::CheminInitialInvalide)
    );
    assert_eq!(
        code(choisir_fichier(Genre::Modele, &"x".repeat(4097), "win32").await),
        Err(Code::CheminInitialInvalide)
    );
    assert_eq!(
        code(choisir_fichier(Genre::Modele, "", "darwin").await),
        Err(Code::SelecteurIndisponible)
    );
    assert_eq!(dossier_posix("/home/moi/modele.gguf"), "/home/moi");
    assert_eq!(dossier_posix("/modele.gguf"), "/");
    assert_eq!(dossier_posix("modele.gguf"), ".");
}

#[test]
fn seuls_les_dossiers_des_modeles_s_ouvrent() {
    let dossier = tempfile::tempdir().unwrap();
    let modeles = dossier.path().join("modeles");
    let code = |r: Result<PathBuf, Probleme>| r.map(|_| ()).map_err(|p| p.code);
    assert_eq!(
        code(ouvrir_dossier("  ", std::slice::from_ref(&modeles))),
        Err(Code::AucunDossierAOuvrir)
    );
    assert_eq!(
        code(ouvrir_dossier(
            &dossier.path().to_string_lossy(),
            std::slice::from_ref(&modeles)
        )),
        Err(Code::DossierNonOuvrable)
    );
    assert_eq!(
        code(ouvrir_dossier(
            &modeles.to_string_lossy(),
            std::slice::from_ref(&modeles)
        )),
        Err(Code::DossierAbsent)
    );
}

#[test]
fn le_dossier_est_toujours_entre_guillemets() {
    assert_eq!(entre_guillemets(Path::new(r"F:\a,b\c")), r#""F:\a,b\c""#);
    // La racine d'un disque : sa barre finale échapperait le guillemet.
    assert_eq!(entre_guillemets(Path::new(r"F:\")), r"F:\");
}

#[test]
fn un_lien_du_web_seulement() {
    assert_eq!(
        lien_ouvrable("https://huggingface.co/Lightricks/LTX-2").unwrap(),
        "https://huggingface.co/Lightricks/LTX-2"
    );
    assert_eq!(lien_ouvrable("http://exemple.test").unwrap(), "http://exemple.test/");
    for refuse in [
        "",
        "file:///C:/Windows",
        "javascript:alert(1)",
        "https://moi:secret@exemple.test/",
        "pas un lien",
    ] {
        assert_eq!(
            lien_ouvrable(refuse).map_err(|p| p.code),
            Err(Code::LienNonOuvrable),
            "{refuse}"
        );
    }
    assert!(lien_ouvrable(&format!("https://a.test/{}", "x".repeat(2000))).is_err());
}

/// Un Windows français, sa console en page 850 : le Bureau de « Léo » revient entier.
#[cfg(windows)]
#[test]
fn powershell_rend_un_nom_accentue_quelle_que_soit_la_page_de_sa_console() {
    use std::os::windows::process::CommandExt as _;
    const NOM: &str = r"C:\Users\Léo d'Été\Área de Trabalho";
    const SANS_FENETRE: u32 = 0x0800_0000;
    let lire = |script: &str| {
        let dit = std::process::Command::new("cmd.exe")
            .raw_arg(format!(
                "/d /s /c \"chcp 850 >nul & powershell.exe -NoProfile -NonInteractive -Command \"{script}\"\""
            ))
            .env("MOODIX_ESSAI", NOM)
            .creation_flags(SANS_FENETRE)
            .output()
            .unwrap();
        String::from_utf8_lossy(&dit.stdout).trim().to_string()
    };
    let script = "Write-Output $env:MOODIX_ESSAI";
    assert_ne!(lire(script), NOM);
    assert_eq!(lire(&script_lu(script)), NOM);
}

#[tokio::test]
async fn le_raccourci_n_est_offert_que_la_ou_est_le_programme() {
    let dossier = tempfile::tempdir().unwrap();
    let absent = Raccourci {
        programme: dossier.path().join("Moodix.exe"),
    };
    assert_eq!(
        absent.etat().await,
        serde_json::json!({ "available": false, "exists": false })
    );
    assert_eq!(
        absent.faire().await.map_err(|p| p.code),
        Err(Code::RaccourciSansProgramme)
    );
}
