//! Qui conduit le serveur (`/api/lifecycle`) et la relance (`/api/relaunch`), sur un vrai serveur et un dossier vide
//! (tests/lifecycle.mjs, tests/relaunch.mjs).

// Les aides ci-dessous sont des essais elles aussi : leurs `unwrap` font échouer l’essai qui les appelle.
#![cfg(test)]

use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use moodix_core::chemins::Dossiers;
use moodix_core::file::{Acces, Demande, Genre, Lieu, Politique};
use moodix_essais::{AU_PLUS, attendre_que};
use moodix_server::{ChoixCoffre, DemandeDeRelance, Lance, Options, ReglesControle, Relanceur, lancer};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

fn page(dossier: &Path) {
    std::fs::write(dossier.join("index.html"), "<!doctype html><title>Moodix</title>").unwrap();
    std::fs::write(dossier.join("app.js"), "console.log('été');").unwrap();
}

/// Des temps courts, et les relances demandées notées au lieu d'être lancées.
fn regles(relances: &Arc<Mutex<Vec<DemandeDeRelance>>>) -> ReglesControle {
    let notees = relances.clone();
    ReglesControle {
        battement: Duration::from_millis(50),
        reconnexion: Duration::from_millis(250),
        premiere_attente: Duration::from_millis(300),
        apres_perte: Duration::from_millis(300),
        relanceur: Relanceur::new(move |demande| {
            notees.lock().unwrap().push(demande.clone());
            Ok(())
        }),
        ..ReglesControle::default()
    }
}

async fn lancer_avec(donnees: &Path, public: &Path, controle: ReglesControle) -> Lance {
    lancer(Options {
        port: 0,
        dossiers: Dossiers::depuis(donnees.to_path_buf(), None, public.to_path_buf()),
        coffre: ChoixCoffre::Memoire,
        controle,
    })
    .await
    .unwrap()
}

/// Une demande écrite à la main ; son statut et son corps.
async fn demander(lance: &Lance, ligne: &str, cle: Option<&str>, corps: &str) -> (u16, Value) {
    let mut flux = TcpStream::connect(lance.adresse).await.unwrap();
    let cle = cle
        .map(|cle| format!("Authorization: Bearer {cle}\r\n"))
        .unwrap_or_default();
    let texte = format!(
        "{ligne} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\n{cle}Content-Type: application/json\r\nContent-Length: {}\r\n\
         Connection: close\r\n\r\n{corps}",
        lance.adresse.port(),
        corps.len()
    );
    flux.write_all(texte.as_bytes()).await.unwrap();
    let mut octets = Vec::new();
    tokio::time::timeout(AU_PLUS, flux.read_to_end(&mut octets))
        .await
        .unwrap()
        .unwrap();
    let texte = String::from_utf8(octets).unwrap();
    let (tete, corps) = texte.split_once("\r\n\r\n").unwrap();
    let statut = tete.split(' ').nth(1).unwrap().parse().unwrap();
    (statut, serde_json::from_str(corps).unwrap_or(Value::Null))
}

/// Le flux du contrôle ouvert ; ce qu'il a dit jusque-là.
struct FluxDeControle {
    flux: TcpStream,
    lu: String,
}

impl FluxDeControle {
    async fn ouvrir(lance: &Lance, cle: &str) -> (u16, FluxDeControle) {
        let mut flux = TcpStream::connect(lance.adresse).await.unwrap();
        let texte = format!(
            "GET /api/lifecycle HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nAuthorization: Bearer {cle}\r\n\r\n",
            lance.adresse.port()
        );
        flux.write_all(texte.as_bytes()).await.unwrap();
        let mut ouvert = FluxDeControle {
            flux,
            lu: String::new(),
        };
        ouvert.lire_jusqu_a("\r\n\r\n").await;
        let statut = ouvert.lu.split(' ').nth(1).unwrap().parse().unwrap();
        (statut, ouvert)
    }

    /// Lit jusqu'à voir `attendu`.
    async fn lire_jusqu_a(&mut self, attendu: &str) {
        self.lire_tant_que(|lu| !lu.contains(attendu)).await;
    }

    async fn lire_tant_que(&mut self, encore: impl Fn(&str) -> bool) {
        let mut morceau = [0u8; 1024];
        while encore(&self.lu) {
            let n = tokio::time::timeout(AU_PLUS, self.flux.read(&mut morceau)).await;
            let n = n
                .unwrap_or_else(|_| panic!("le flux ne dit plus rien : {}", self.lu))
                .unwrap();
            assert!(n > 0, "le flux a fini : {}", self.lu);
            self.lu.push_str(&String::from_utf8_lossy(&morceau[..n]));
        }
    }
}

async fn s_arrete(lance: Lance) -> bool {
    tokio::time::timeout(AU_PLUS, lance.fini).await.is_ok()
}

/// Le serveur a vu partir le flux qui le conduisait.
async fn attendre_qu_il_ne_soit_plus_conduit(lance: &Lance) {
    attendre_que("plus personne ne conduit le serveur", async || {
        let (_, bref) = demander(lance, "GET /api/bootstrap?brief=1", None, "").await;
        if bref["controlled"] == false { Ok(()) } else { Err(bref) }
    })
    .await;
}

#[tokio::test]
async fn un_seul_flux_le_conduit_et_le_perdre_l_arrete() {
    let (donnees, public) = (moodix_essais::dossier().unwrap(), moodix_essais::dossier().unwrap());
    page(public.path());
    let lance = lancer_avec(donnees.path(), public.path(), regles(&Arc::default())).await;
    let cle = lance.etat.jeton.clone();
    let (_, bref) = demander(&lance, "GET /api/bootstrap?brief=1", None, "").await;
    assert_eq!(bref["controlled"], false);
    let (refuse, _) = FluxDeControle::ouvrir(&lance, "mauvaise").await;
    assert_eq!(refuse, 401);
    let (statut, mut flux) = FluxDeControle::ouvrir(&lance, &cle).await;
    assert_eq!(statut, 200);
    assert!(
        flux.lu
            .to_ascii_lowercase()
            .contains("content-type: application/x-ndjson")
    );
    flux.lire_jusqu_a("{\"state\":\"running\"}").await;
    let (_, bref) = demander(&lance, "GET /api/bootstrap?brief=1", None, "").await;
    assert_eq!(bref["controlled"], true);
    let (_, complet) = demander(&lance, "GET /api/bootstrap", None, "").await;
    assert_eq!(complet["controlled"], true);
    let (deuxieme, _) = FluxDeControle::ouvrir(&lance, &cle).await;
    assert_eq!(deuxieme, 409);
    let (_, dit) = demander(&lance, "GET /api/lifecycle", Some(&cle), "").await;
    assert_eq!(dit["error"], "Une fenêtre contrôle déjà cette application.");
    // Le flux perdu (la fenêtre a planté) : rien ne tourne, personne ne revient, le serveur s'arrête.
    drop(flux);
    assert!(s_arrete(lance).await, "le serveur sans fenêtre est resté ouvert");
}

#[tokio::test]
async fn les_battements_tiennent_le_flux_et_une_courte_coupure_laisse_se_reconnecter() {
    let (donnees, public) = (moodix_essais::dossier().unwrap(), moodix_essais::dossier().unwrap());
    page(public.path());
    // Le temps de revenir, même quand la machine fait autre chose.
    let controle = ReglesControle {
        reconnexion: Duration::from_secs(5),
        ..regles(&Arc::default())
    };
    let laisse_seul = controle.reconnexion + controle.apres_perte;
    let lance = lancer_avec(donnees.path(), public.path(), controle).await;
    let cle = lance.etat.jeton.clone();
    let (_, mut flux) = FluxDeControle::ouvrir(&lance, &cle).await;
    flux.lire_tant_que(|lu| lu.matches("running").count() < 3).await;
    drop(flux);
    attendre_qu_il_ne_soit_plus_conduit(&lance).await;
    let (statut, flux) = FluxDeControle::ouvrir(&lance, &cle).await;
    assert_eq!(statut, 200);
    // Repris à temps : rien ne s'arrête.
    tokio::time::sleep(laisse_seul + Duration::from_millis(500)).await;
    assert_eq!(demander(&lance, "GET /api/status", Some(&cle), "").await.0, 200);
    drop(flux);
    assert!(s_arrete(lance).await);
}

#[tokio::test]
async fn la_fenetre_qui_plante_n_arrete_pas_une_creation_et_rouverte_retrouve_le_serveur() {
    let (donnees, public) = (moodix_essais::dossier().unwrap(), moodix_essais::dossier().unwrap());
    page(public.path());
    let lance = lancer_avec(donnees.path(), public.path(), regles(&Arc::default())).await;
    let cle = lance.etat.jeton.clone();
    let creation = lance
        .etat
        .file
        .prendre(
            Demande::new(Genre::Creation, &[(Lieu::Carte(0), Acces::Seul)], true),
            Politique::SiLibre,
        )
        .await
        .unwrap();
    let (_, flux) = FluxDeControle::ouvrir(&lance, &cle).await;
    drop(flux);
    // Bien plus longtemps que la reconnexion et l'attente sans fenêtre : la création continue, le serveur aussi.
    tokio::time::sleep(Duration::from_millis(1500)).await;
    assert_eq!(demander(&lance, "GET /api/status", Some(&cle), "").await.0, 200);
    attendre_qu_il_ne_soit_plus_conduit(&lance).await;
    // La fenêtre rouverte le reprend.
    let (statut, flux) = FluxDeControle::ouvrir(&lance, &cle).await;
    assert_eq!(statut, 200);
    drop(flux);
    // La création finie, toujours personne : il s'arrête.
    drop(creation);
    assert!(s_arrete(lance).await);
}

#[tokio::test]
async fn lance_pour_une_fenetre_qui_ne_vient_pas_il_s_arrete() {
    let (donnees, public) = (moodix_essais::dossier().unwrap(), moodix_essais::dossier().unwrap());
    page(public.path());
    // Assez pour lire ce qu'il dit de lui avant qu'il s'arrête.
    let controle = ReglesControle {
        pour_une_fenetre: true,
        premiere_attente: Duration::from_secs(5),
        ..regles(&Arc::default())
    };
    let lance = lancer_avec(donnees.path(), public.path(), controle).await;
    let instance: Value =
        serde_json::from_str(&std::fs::read_to_string(donnees.path().join("moodix.instance")).unwrap()).unwrap();
    assert_eq!(instance["controle"], true);
    assert_eq!(instance["pid"], std::process::id());
    assert!(s_arrete(lance).await);
    assert!(!donnees.path().join("moodix.instance").exists());
}

#[tokio::test]
async fn l_arret_dit_stopped_et_la_relance_dit_restarting() {
    for relance in [false, true] {
        let (donnees, public) = (moodix_essais::dossier().unwrap(), moodix_essais::dossier().unwrap());
        page(public.path());
        let lance = lancer_avec(donnees.path(), public.path(), regles(&Arc::default())).await;
        let cle = lance.etat.jeton.clone();
        let (_, mut flux) = FluxDeControle::ouvrir(&lance, &cle).await;
        let demande = if relance {
            let autre =
                json!({ "onlyIfIdle": true, "installationId": lance.etat.installation, "sourceRevision": "autre" });
            let (statut, dit) = demander(&lance, "POST /api/shutdown", Some(&cle), &autre.to_string()).await;
            assert_eq!((statut, dit["code"].as_str()), (409, Some("instance-changee")));
            json!({ "onlyIfIdle": true, "installationId": lance.etat.installation, "sourceRevision": lance.etat.revision })
        } else {
            json!({})
        };
        let (statut, _) = demander(&lance, "POST /api/shutdown", Some(&cle), &demande.to_string()).await;
        assert_eq!(statut, 202);
        let attendu = if relance { "restarting" } else { "stopped" };
        flux.lire_jusqu_a(attendu).await;
        assert!(s_arrete(lance).await);
    }
}

#[tokio::test]
async fn la_relance_seulement_si_les_fichiers_ont_change_ou_redemarrer() {
    let (donnees, public) = (moodix_essais::dossier().unwrap(), moodix_essais::dossier().unwrap());
    page(public.path());
    let relances = Arc::new(Mutex::new(Vec::new()));
    let lance = lancer_avec(donnees.path(), public.path(), regles(&relances)).await;
    let cle = lance.etat.jeton.clone();
    assert_eq!(demander(&lance, "POST /api/relaunch", None, "{}").await.0, 401);
    let (statut, dit) = demander(&lance, "POST /api/relaunch", Some(&cle), "{}").await;
    assert_eq!(statut, 409);
    assert_eq!(
        dit["error"],
        "Les fichiers de ce dossier n’ont pas changé depuis le lancement : rien à recharger."
    );
    assert!(relances.lock().unwrap().is_empty());
    // Occupé : refusé, rien de lancé.
    let creation = lance
        .etat
        .file
        .prendre(
            Demande::new(Genre::Creation, &[(Lieu::Carte(0), Acces::Seul)], true),
            Politique::SiLibre,
        )
        .await
        .unwrap();
    let (statut, dit) = demander(&lance, "POST /api/relaunch", Some(&cle), r#"{"always":true}"#).await;
    assert_eq!((statut, dit["code"].as_str()), (409, Some("relance-occupee")));
    drop(creation);
    std::fs::write(public.path().join("app.js"), "console.log('changé');").unwrap();
    let (statut, dit) = demander(&lance, "POST /api/relaunch", Some(&cle), "{}").await;
    assert_eq!((statut, dit), (202, json!({ "relaunching": true })));
    let (statut, _) = demander(&lance, "POST /api/relaunch", Some(&cle), r#"{"always":true}"#).await;
    assert_eq!(statut, 202);
    {
        let relances = relances.lock().unwrap();
        assert_eq!(relances.len(), 2);
        assert_eq!(relances[0].port, lance.adresse.port());
        assert!(!relances[0].redemarrer);
        assert!(relances[1].redemarrer);
        let arguments: Vec<String> = relances[1]
            .arguments()
            .iter()
            .map(|argument| argument.to_string_lossy().into_owned())
            .collect();
        assert_eq!(
            arguments[..3],
            ["relancer", "--port", &lance.adresse.port().to_string()]
        );
        assert!(arguments.contains(&"--redemarrer".to_string()));
        assert!(!arguments.contains(&"--controle".to_string()));
    }
    // Le serveur continue : c'est le relanceur qui l'arrête, quand il ne fait plus rien.
    assert_eq!(demander(&lance, "GET /api/status", Some(&cle), "").await.0, 200);
    lance.etat.arret.annuler();
    assert!(s_arrete(lance).await);
}
