//! Un messager (`axolithe prier`) qui ne répond pas ne retient pas un arrêt, et ne reste pas derrière lui. À part : un programme
//! n'a qu'un messager, et `processus.rs` a le sien.

#![cfg(all(test, windows))]

use std::time::{Duration, Instant};

use axolithe_essais::{AU_PLUS, attendre_que};
use axolithe_machine::processus::{self, Commande, vivant};

/// Le dossier où chacun écrit son numéro ; donné, il dit aussi que ce programme joue un rôle.
const VERS: &str = "AXOLITHE_ESSAI_VERS";
/// Le même, pour celui qui joue Axolithe.
const AXOLITHE: &str = "AXOLITHE_ESSAI_AXOLITHE";
const DORT: [&str; 4] = ["role_dort", "--exact", "--nocapture", "-q"];

/// Dit son numéro, et ne fait plus rien : le programme à arrêter, puis le messager.
#[test]
fn role_dort() {
    let Some(vers) = std::env::var_os(VERS) else { return };
    let messager = std::env::args()
        .next_back()
        .is_some_and(|dernier| dernier.parse::<u32>().is_ok());
    let nom = if messager { "messager" } else { "programme" };
    let fichier = std::path::PathBuf::from(vers).join(nom);
    std::fs::write(fichier, std::process::id().to_string()).unwrap();
    std::thread::sleep(2 * AU_PLUS);
}

#[test]
fn un_messager_bloque_ne_retient_rien_et_ne_reste_pas() {
    if std::env::var_os(VERS).is_some() {
        return;
    }
    let dossier = tempfile::tempdir().unwrap();
    // Le messager hérite de l'environnement d'Axolithe : un programme à part le joue.
    let axolithe = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["joue_axolithe", "--exact", "--nocapture"])
        .env(AXOLITHE, dossier.path())
        .env(VERS, dossier.path())
        .status()
        .unwrap();
    assert!(axolithe.success());
}

/// Axolithe, dont le messager est `role_dort`.
#[tokio::test]
async fn joue_axolithe() {
    let Some(dossier) = std::env::var_os(AXOLITHE).map(std::path::PathBuf::from) else {
        return;
    };
    let ici = std::env::current_exe().unwrap();
    processus::definir_gardien(ici.clone(), DORT.map(Into::into).to_vec());
    let mut lance = processus::lancer(Commande::new(ici).arguments(DORT)).await.unwrap();
    let numero = async |nom: &str| {
        attendre_que(nom, async || {
            let ecrit = std::fs::read_to_string(dossier.join(nom)).unwrap_or_default();
            ecrit.parse::<u32>().map_err(|_| ecrit)
        })
        .await
    };
    let programme = numero("programme").await;
    let delai = Duration::from_secs(4);
    let debut = Instant::now();
    lance.arreter_doucement(delai).await.unwrap();
    assert!(debut.elapsed() >= delai && debut.elapsed() < delai + AU_PLUS);
    let messager = numero("messager").await;
    assert_ne!(messager, programme);
    for pid in [programme, messager] {
        attendre_que("plus rien de lui", async || if vivant(pid) { Err(pid) } else { Ok(()) }).await;
    }
}
