//! Les téléchargements essayés contre un petit serveur HTTP local, qui coupe, ignore `Range`, change son fichier
//! ou fait attendre quand on le lui dit.

#![cfg(test)]

use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axolithe_core::{Annulation, Code};
use axolithe_net::{Demande, chemin_partiel, telecharger};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

/// Une demande reçue : son chemin et ses en-têtes (noms en minuscules).
#[derive(Debug, Clone)]
struct Recue {
    chemin: String,
    entetes: HashMap<String, String>,
}

impl Recue {
    fn entete(&self, nom: &str) -> Option<&str> {
        self.entetes.get(nom).map(String::as_str)
    }
}

/// Ce que le serveur répond.
#[derive(Default)]
struct Reponse {
    statut: u16,
    entetes: Vec<(String, String)>,
    corps: Vec<u8>,
    /// La longueur annoncée, si elle diffère de celle du corps (une coupure).
    longueur: Option<usize>,
    /// Coupe la connexion après tant d'octets du corps.
    couper_apres: Option<usize>,
    /// Attend après tant d'octets du corps (pour une annulation).
    attendre_apres: Option<usize>,
}

type Repondre = dyn Fn(&Recue) -> Reponse + Send + Sync;

struct Serveur {
    adresse: String,
    recues: Arc<Mutex<Vec<Recue>>>,
}

async fn serveur(repondre: impl Fn(&Recue) -> Reponse + Send + Sync + 'static) -> Serveur {
    let ecoute = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let adresse = format!("http://{}", ecoute.local_addr().unwrap());
    let recues = Arc::new(Mutex::new(Vec::new()));
    let repondre: Arc<Repondre> = Arc::new(repondre);
    let gardees = recues.clone();
    tokio::spawn(async move {
        while let Ok((mut flux, _)) = ecoute.accept().await {
            let repondre = repondre.clone();
            let gardees = gardees.clone();
            tokio::spawn(async move {
                let mut lu = Vec::new();
                let mut tampon = [0u8; 4096];
                while !lu.windows(4).any(|fin| fin == b"\r\n\r\n") {
                    let n = flux.read(&mut tampon).await.unwrap_or(0);
                    if n == 0 {
                        return;
                    }
                    lu.extend_from_slice(&tampon[..n]);
                }
                let texte = String::from_utf8_lossy(&lu).into_owned();
                let mut lignes = texte.split("\r\n");
                let chemin = lignes
                    .next()
                    .and_then(|ligne| ligne.split(' ').nth(1))
                    .unwrap_or("/")
                    .to_owned();
                let entetes = lignes
                    .filter_map(|ligne| ligne.split_once(':'))
                    .map(|(nom, valeur)| (nom.trim().to_ascii_lowercase(), valeur.trim().to_owned()))
                    .collect();
                let recue = Recue { chemin, entetes };
                gardees.lock().unwrap().push(recue.clone());
                let reponse = repondre(&recue);
                let mut tete = format!(
                    "HTTP/1.1 {} X\r\nContent-Length: {}\r\nConnection: close\r\n",
                    reponse.statut,
                    reponse.longueur.unwrap_or(reponse.corps.len())
                );
                for (nom, valeur) in &reponse.entetes {
                    tete.push_str(&format!("{nom}: {valeur}\r\n"));
                }
                tete.push_str("\r\n");
                if flux.write_all(tete.as_bytes()).await.is_err() {
                    return;
                }
                let fin = reponse
                    .couper_apres
                    .unwrap_or(reponse.corps.len())
                    .min(reponse.corps.len());
                if let Some(pause) = reponse.attendre_apres {
                    let _ = flux.write_all(&reponse.corps[..pause]).await;
                    let _ = flux.flush().await;
                    tokio::time::sleep(Duration::from_secs(600)).await;
                    return;
                }
                let _ = flux.write_all(&reponse.corps[..fin]).await;
                let _ = flux.flush().await;
                let _ = flux.shutdown().await;
            });
        }
    });
    Serveur { adresse, recues }
}

fn contenu(graine: u8, taille: usize) -> Vec<u8> {
    (0..taille)
        .map(|i| (i as u8).wrapping_mul(31).wrapping_add(graine))
        .collect()
}

fn empreinte(octets: &[u8]) -> String {
    hex::encode(Sha256::digest(octets))
}

/// Le fichier `corps` servi avec reprise : `ETag` donné, `Range` et `If-Range` respectés.
fn avec_reprise(
    corps: Vec<u8>,
    etiquette: &'static str,
    couper_la_premiere: Option<usize>,
) -> impl Fn(&Recue) -> Reponse {
    let deja = Mutex::new(false);
    move |recue| {
        let mut entetes = vec![
            ("ETag".to_owned(), etiquette.to_owned()),
            ("Accept-Ranges".to_owned(), "bytes".to_owned()),
        ];
        let plage = recue
            .entete("range")
            .and_then(|plage| plage.strip_prefix("bytes="))
            .and_then(|plage| plage.strip_suffix('-'))
            .and_then(|debut| debut.parse::<usize>().ok());
        if let (Some(debut), Some(etiquette_vue)) = (plage, recue.entete("if-range"))
            && etiquette_vue == etiquette
        {
            entetes.push((
                "Content-Range".to_owned(),
                format!("bytes {debut}-{}/{}", corps.len() - 1, corps.len()),
            ));
            return Reponse {
                statut: 206,
                entetes,
                corps: corps[debut..].to_vec(),
                ..Reponse::default()
            };
        }
        let premiere = !std::mem::replace(&mut *deja.lock().unwrap(), true);
        Reponse {
            statut: 200,
            entetes,
            corps: corps.clone(),
            couper_apres: couper_la_premiere.filter(|_| premiere),
            ..Reponse::default()
        }
    }
}

fn demande(serveur: &Serveur, vers: &Path, corps: &[u8]) -> Demande {
    Demande {
        adresse: format!("{}/fichier.bin", serveur.adresse),
        vers: vers.to_owned(),
        taille: Some(corps.len() as u64),
        sha256: Some(empreinte(corps)),
        ..Demande::default()
    }
}

async fn essayer(demande: &Demande) -> Result<axolithe_net::Telecharge, axolithe_core::Probleme> {
    telecharger(demande, |_| {}, &Annulation::new()).await
}

#[tokio::test]
async fn coupe_puis_reprise_la_ou_il_en_etait() {
    let corps = contenu(1, 300_000);
    let serveur = serveur(avec_reprise(corps.clone(), "\"v1\"", Some(120_000))).await;
    let dossier = tempfile::tempdir().unwrap();
    let vers = dossier.path().join("modele.bin");
    let demande = demande(&serveur, &vers, &corps);
    let coupe = essayer(&demande).await.unwrap_err();
    assert_eq!(coupe.code, Code::TelechargementCoupe);
    assert!(!vers.exists(), "rien sous son nom tant qu'il n'est pas entier");
    assert_eq!(std::fs::metadata(chemin_partiel(&vers)).unwrap().len(), 120_000);
    let arrive = essayer(&demande).await.unwrap();
    assert_eq!(arrive.octets, 300_000);
    assert_eq!(std::fs::read(&vers).unwrap(), corps);
    assert!(!chemin_partiel(&vers).exists());
    let recues = serveur.recues.lock().unwrap().clone();
    assert_eq!(recues.len(), 2);
    assert_eq!(recues[1].entete("range"), Some("bytes=120000-"));
    assert_eq!(recues[1].entete("if-range"), Some("\"v1\""));
    assert!(
        recues[0]
            .entete("user-agent")
            .is_some_and(|agent| agent.starts_with("Axolithe/"))
    );
}

#[tokio::test]
async fn un_range_ignore_repart_de_zero() {
    let corps = contenu(2, 200_000);
    let serveur = serveur({
        let corps = corps.clone();
        let premiere = Mutex::new(true);
        move |_| Reponse {
            statut: 200,
            entetes: vec![("ETag".into(), "\"v1\"".into())],
            corps: corps.clone(),
            couper_apres: std::mem::replace(&mut *premiere.lock().unwrap(), false).then_some(50_000),
            ..Reponse::default()
        }
    })
    .await;
    let dossier = tempfile::tempdir().unwrap();
    let vers = dossier.path().join("f.bin");
    let demande = demande(&serveur, &vers, &corps);
    assert_eq!(essayer(&demande).await.unwrap_err().code, Code::TelechargementCoupe);
    essayer(&demande).await.unwrap();
    assert_eq!(std::fs::read(&vers).unwrap(), corps);
    assert_eq!(serveur.recues.lock().unwrap()[1].entete("range"), Some("bytes=50000-"));
}

#[tokio::test]
async fn un_fichier_change_entre_temps_repart_de_zero() {
    let ancien = contenu(3, 100_000);
    let nouveau = contenu(4, 100_000);
    let premier = serveur(avec_reprise(ancien.clone(), "\"ancien\"", Some(40_000))).await;
    let dossier = tempfile::tempdir().unwrap();
    let vers = dossier.path().join("f.bin");
    let mut vieille = demande(&premier, &vers, &ancien);
    assert_eq!(essayer(&vieille).await.unwrap_err().code, Code::TelechargementCoupe);
    // Le serveur a maintenant un autre fichier, d'une autre étiquette : `If-Range` ne correspond plus.
    let second = serveur(avec_reprise(nouveau.clone(), "\"nouveau\"", None)).await;
    vieille.adresse = format!("{}/fichier.bin", second.adresse);
    vieille.sha256 = Some(empreinte(&nouveau));
    essayer(&vieille).await.unwrap();
    assert_eq!(std::fs::read(&vers).unwrap(), nouveau);
    assert_eq!(second.recues.lock().unwrap()[0].entete("if-range"), Some("\"ancien\""));
}

#[tokio::test]
async fn sans_etiquette_une_coupure_repart_de_zero() {
    let corps = contenu(5, 80_000);
    let serveur = serveur({
        let corps = corps.clone();
        let premiere = Mutex::new(true);
        move |_| Reponse {
            statut: 200,
            corps: corps.clone(),
            couper_apres: std::mem::replace(&mut *premiere.lock().unwrap(), false).then_some(10_000),
            ..Reponse::default()
        }
    })
    .await;
    let dossier = tempfile::tempdir().unwrap();
    let vers = dossier.path().join("f.bin");
    let demande = demande(&serveur, &vers, &corps);
    assert!(essayer(&demande).await.is_err());
    essayer(&demande).await.unwrap();
    assert_eq!(serveur.recues.lock().unwrap()[1].entete("range"), None);
    assert_eq!(std::fs::read(&vers).unwrap(), corps);
}

#[tokio::test]
async fn une_empreinte_fausse_efface_le_fichier() {
    let corps = contenu(6, 10_000);
    let serveur = serveur(avec_reprise(corps.clone(), "\"v\"", None)).await;
    let dossier = tempfile::tempdir().unwrap();
    let vers = dossier.path().join("f.bin");
    let mut demande = demande(&serveur, &vers, &corps);
    demande.sha256 = Some("0".repeat(64));
    let refus = essayer(&demande).await.unwrap_err();
    assert_eq!(refus.code, Code::TelechargementEmpreinte);
    assert!(refus.texte().starts_with("f.bin ne correspond pas à l’original"));
    assert!(!vers.exists());
    assert!(!chemin_partiel(&vers).exists());
}

#[tokio::test]
async fn trop_gros_refuse_et_efface() {
    let corps = contenu(7, 10_000);
    let serveur = serveur(avec_reprise(corps.clone(), "\"v\"", None)).await;
    let dossier = tempfile::tempdir().unwrap();
    let vers = dossier.path().join("f.bin");
    let demande = Demande {
        adresse: format!("{}/f", serveur.adresse),
        vers: vers.clone(),
        taille_max: Some(1000),
        ..Demande::default()
    };
    assert_eq!(essayer(&demande).await.unwrap_err().code, Code::TelechargementTropGros);
    assert!(!chemin_partiel(&vers).exists());
}

#[tokio::test]
async fn l_annulation_garde_ce_qui_est_arrive() {
    let corps = contenu(8, 100_000);
    let serveur = serveur({
        let corps = corps.clone();
        move |_| Reponse {
            statut: 200,
            entetes: vec![("ETag".into(), "\"v\"".into())],
            corps: corps.clone(),
            attendre_apres: Some(30_000),
            ..Reponse::default()
        }
    })
    .await;
    let dossier = tempfile::tempdir().unwrap();
    let vers = dossier.path().join("f.bin");
    let demande = demande(&serveur, &vers, &corps);
    let annulation = Annulation::new();
    let arret = annulation.clone();
    let resultat = telecharger(
        &demande,
        move |avancee| {
            if avancee.recus >= 30_000 {
                arret.annuler();
            }
        },
        &annulation,
    );
    let refus = tokio::time::timeout(axolithe_essais::AU_PLUS, resultat)
        .await
        .unwrap()
        .unwrap_err();
    assert_eq!(refus.code, Code::TelechargementArrete);
    assert_eq!(std::fs::metadata(chemin_partiel(&vers)).unwrap().len(), 30_000);
}

#[tokio::test]
async fn un_refus_dit_le_jeton_et_la_licence() {
    let serveur = serveur(|_| Reponse {
        statut: 403,
        ..Reponse::default()
    })
    .await;
    let dossier = tempfile::tempdir().unwrap();
    let demande = Demande {
        adresse: format!("{}/f", serveur.adresse),
        vers: dossier.path().join("gemma.safetensors"),
        ..Demande::default()
    };
    let refus = essayer(&demande).await.unwrap_err();
    assert_eq!(refus.code, Code::TelechargementAccesRefuse);
    assert_eq!(
        refus.texte(),
        "Accès refusé par la source de gemma.safetensors : vérifiez le jeton et la licence acceptée."
    );
}

#[tokio::test]
async fn le_jeton_ne_suit_pas_une_redirection_vers_un_autre_hote() {
    let corps = contenu(9, 1000);
    let ailleurs = serveur(avec_reprise(corps.clone(), "\"v\"", None)).await;
    let cible = format!("{}/vrai", ailleurs.adresse);
    let premier = serveur(move |_| Reponse {
        statut: 302,
        entetes: vec![("Location".into(), cible.clone())],
        ..Reponse::default()
    })
    .await;
    let dossier = tempfile::tempdir().unwrap();
    let mut demande = demande(&premier, &dossier.path().join("f.bin"), &corps);
    demande.entetes = vec![("Authorization".into(), "Bearer secret".into())];
    essayer(&demande).await.unwrap();
    assert_eq!(
        premier.recues.lock().unwrap()[0].entete("authorization"),
        Some("Bearer secret")
    );
    let vue = ailleurs.recues.lock().unwrap()[0].clone();
    assert_eq!(vue.chemin, "/vrai");
    assert_eq!(vue.entete("authorization"), None);
}

#[tokio::test]
async fn http_hors_de_cette_machine_est_refuse() {
    let dossier = tempfile::tempdir().unwrap();
    let refus = essayer(&Demande {
        adresse: "http://example.com/f".into(),
        vers: dossier.path().join("f"),
        ..Demande::default()
    })
    .await
    .unwrap_err();
    assert_eq!(refus.code, Code::TelechargementAdresseRefusee);
    // Ni par une redirection.
    let renvoi = serveur(|_| Reponse {
        statut: 302,
        entetes: vec![("Location".into(), "http://example.com/f".into())],
        ..Reponse::default()
    })
    .await;
    let refus = essayer(&Demande {
        adresse: format!("{}/f", renvoi.adresse),
        vers: dossier.path().join("f"),
        ..Demande::default()
    })
    .await
    .unwrap_err();
    assert_eq!(refus.code, Code::TelechargementAdresseRefusee);
}

/// Un `.partie` sans marque (un fichier partiel d'avant) : repris par `Range` seul quand l'empreinte attendue est
/// connue et que la demande le permet ; jamais sinon.
#[tokio::test]
async fn un_partiel_sans_marque_se_reprend_seulement_avec_son_empreinte() {
    let corps = contenu(9, 50_000);
    let serveur = serveur({
        let corps = corps.clone();
        move |recue| {
            let debut = recue
                .entete("range")
                .and_then(|plage| plage.strip_prefix("bytes="))
                .and_then(|plage| plage.strip_suffix('-'))
                .and_then(|debut| debut.parse::<usize>().ok());
            match debut {
                Some(debut) => Reponse {
                    statut: 206,
                    entetes: vec![(
                        "Content-Range".into(),
                        format!("bytes {debut}-{}/{}", corps.len() - 1, corps.len()),
                    )],
                    corps: corps[debut..].to_vec(),
                    ..Reponse::default()
                },
                None => Reponse {
                    statut: 200,
                    corps: corps.clone(),
                    ..Reponse::default()
                },
            }
        }
    })
    .await;
    let dossier = tempfile::tempdir().unwrap();
    let vers = dossier.path().join("ancien.bin");
    std::fs::write(chemin_partiel(&vers), &corps[..20_000]).unwrap();
    let mut demande = demande(&serveur, &vers, &corps);
    demande.reprendre_sans_marque = true;
    essayer(&demande).await.unwrap();
    assert_eq!(std::fs::read(&vers).unwrap(), corps);
    let recues = serveur.recues.lock().unwrap().clone();
    assert_eq!(recues[0].entete("range"), Some("bytes=20000-"));
    assert_eq!(recues[0].entete("if-range"), None);
    // Sans empreinte attendue, le même fichier partiel repart de zéro.
    let autre = dossier.path().join("sans-empreinte.bin");
    std::fs::write(chemin_partiel(&autre), &corps[..20_000]).unwrap();
    let mut sans = demande.clone();
    sans.vers = autre.clone();
    sans.sha256 = None;
    essayer(&sans).await.unwrap();
    assert_eq!(serveur.recues.lock().unwrap()[1].entete("range"), None);
    assert_eq!(std::fs::read(&autre).unwrap(), corps);
}
