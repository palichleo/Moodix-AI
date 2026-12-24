use std::path::PathBuf;

use super::*;

const ROLE: &str = "document::pdf::essais::role_lecteur";

/// Un lecteur qui se conduit mal, d'après le nom du fichier : il dort, il tombe, ou il se tait.
#[test]
fn role_lecteur() {
    let arguments: Vec<_> = std::env::args().skip(1).collect();
    let Some(fichier) = arguments.get(4).filter(|_| arguments[0] == ROLE) else {
        return;
    };
    if fichier.ends_with("dort.pdf") {
        std::thread::sleep(Duration::from_secs(120));
    } else if fichier.ends_with("tombe.pdf") {
        std::process::abort();
    } else if fichier.ends_with("gonfle.pdf") {
        processus::borner_ma_memoire(200 * MIO).unwrap();
        let tout = vec![1u8; 400 * MIO as usize];
        println!("\n{REPONSE}{{\"Ok\":\"{}\"}}", tout[1]);
    }
}

fn preparer(nom: &str) -> (tempfile::TempDir, PathBuf) {
    let arguments = [ROLE, "--exact", "--nocapture", "-q"].map(Into::into).to_vec();
    definir_lecteur(std::env::current_exe().unwrap(), arguments);
    let temp = tempfile::tempdir().unwrap();
    let chemin = temp.path().join(nom);
    fs::write(&chemin, "%PDF-1.7").unwrap();
    (temp, chemin)
}

#[tokio::test]
async fn un_lecteur_trop_lent_est_arrete_et_le_dit() {
    let (_temp, chemin) = preparer("dort.pdf");
    let debut = std::time::Instant::now();
    let refus = lire_en(&chemin, &Annulation::new(), Duration::from_millis(300))
        .await
        .unwrap_err();
    assert!(refus.dit("a.pdf").contains("takes more than"), "{refus:?}");
    assert!(debut.elapsed() < Duration::from_secs(30));
    // Il ne tient plus rien.
    fs::remove_file(&chemin).unwrap();
}

#[tokio::test]
async fn un_lecteur_qui_tombe_ou_depasse_sa_memoire_donne_une_reponse() {
    for nom in ["tombe.pdf", "gonfle.pdf", "muet.pdf"] {
        let (_temp, chemin) = preparer(nom);
        let refus = lire(&chemin, &Annulation::new()).await.unwrap_err();
        assert!(refus.dit("a.pdf").contains("too much memory"), "{nom} : {refus:?}");
    }
}

#[test]
fn les_textes_gardes_suivent_leur_fichier_et_leur_place_est_bornee() {
    let gros: Arc<str> = "a".repeat(10 * MIO as usize).into();
    let nom = |rang: usize| PathBuf::from(format!("essai-garde-{rang}.pdf"));
    for rang in 0..4 {
        garder(&nom(rang), (rang as u64, None), gros.clone());
    }
    // Deux tiennent : les derniers.
    assert!(garde(&nom(0), (0, None)).is_none() && garde(&nom(1), (1, None)).is_none());
    assert!(garde(&nom(2), (2, None)).is_some() && garde(&nom(3), (3, None)).is_some());
    // Une autre taille, une autre date : un autre fichier.
    assert!(garde(&nom(3), (4, None)).is_none());
    assert!(garde(&nom(3), (3, Some(SystemTime::UNIX_EPOCH))).is_none());
}

#[test]
fn un_pdf_se_reconnait_a_son_debut() {
    assert!(en_est_un(b"%PDF-1.4\n"));
    assert!(en_est_un(b"\xEF\xBB\xBF\r\n%PDF-2.0"));
    assert!(!en_est_un(b"Le format %PDF-1.4"));
    assert!(!en_est_un(b""));
}
