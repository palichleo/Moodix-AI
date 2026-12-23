use std::fs;

use super::*;

fn mene(chemin: &str, base: Option<&Path>) -> Result<PathBuf, Code> {
    dossier_de(chemin, base).map_err(|p| p.code)
}

#[test]
fn un_fichier_un_dossier_un_relatif_et_la_ligne_visee() {
    let dossier = tempfile::tempdir().unwrap();
    let racine = dossier.path();
    let css = racine.join("mon site, v2").join("css");
    fs::create_dir_all(&css).unwrap();
    fs::write(css.join("style.css"), "a").unwrap();
    let dit = |p: &Path| p.to_string_lossy().replace('\\', "/");
    let fichier = dit(&css.join("style.css"));
    for ecrit in [
        fichier.clone(),
        fichier.replace('/', std::path::MAIN_SEPARATOR_STR),
        format!("\"{fichier}\""),
        format!("{fichier}:12"),
        format!("{fichier}:12:5"),
        format!("{fichier}#L12"),
        dit(&css),
        format!("{}/", dit(&css)),
        // Pas encore écrit : son dossier.
        dit(&css.join("absent.css")),
    ] {
        assert_eq!(mene(&ecrit, None), Ok(css.clone()), "{ecrit}");
    }
    #[cfg(windows)]
    assert_eq!(
        mene(&format!("/{}{}", &fichier[..1], &fichier[2..]), None),
        Ok(css.clone())
    );
    assert_eq!(mene("mon site, v2/css/style.css", Some(racine)), Ok(css.clone()));
    assert_eq!(mene("./mon site, v2/css/../css/", Some(racine)), Ok(css.clone()));
    assert_eq!(mene("mon site, v2/css/style.css", None), Err(Code::CheminIntrouvable));
    assert_eq!(mene("autre/absent/x.css", Some(racine)), Err(Code::CheminIntrouvable));
}

#[test]
fn un_nom_abrege_n_est_suivi_que_s_il_mene_a_un_seul() {
    let dossier = tempfile::tempdir().unwrap();
    let resources = dossier.path().join("resources");
    let un = resources.join("8915231d-19c9-4a");
    fs::create_dir_all(&un).unwrap();
    fs::write(un.join("source.png"), "a").unwrap();
    fs::create_dir_all(resources.join("8915aaaa-0000")).unwrap();
    for abrege in [
        "resources/8915231d-.../source.png",
        "resources/8915231d-…/source.png",
        "resources/…/source.png",
        "resources/8915...4a/source.png",
        "resources/8915231d.../absent.png",
    ] {
        assert_eq!(mene(abrege, Some(dossier.path())), Ok(un.clone()), "{abrege}");
    }
    // Deux dossiers commencent ainsi, et le fichier manque aux deux : on ne devine pas.
    assert_eq!(
        mene("resources/8915.../absent.png", Some(dossier.path())),
        Err(Code::CheminAmbigu)
    );
    assert_eq!(
        mene("resources/ffff.../source.png", Some(dossier.path())),
        Err(Code::CheminIntrouvable)
    );
}

#[test]
fn ce_qui_ne_s_ouvre_jamais() {
    let dossier = tempfile::tempdir().unwrap();
    for refuse in [
        "",
        "\\\\serveur\\partage\\x",
        "//serveur/partage",
        "\\\\?\\C:\\Windows",
        "\\\\.\\C:",
        "NUL",
        "a/CON.txt",
        "a/com1",
        "F:dossier",
        "a/fichier.txt:flux",
        "a/b\u{7}",
        "a|b/c.txt",
    ] {
        assert_eq!(
            mene(refuse, Some(dossier.path())),
            Err(Code::CheminNonOuvrable),
            "{refuse:?}"
        );
    }
    let long = format!("a/{}", "b".repeat(1000));
    assert_eq!(mene(&long, Some(dossier.path())), Err(Code::CheminNonOuvrable));
}
