//! tests/model-downloads.mjs, contre un petit serveur HTTP local (le Hub et les sources), un registre et un coffre en
//! mémoire, et un faux moteur à préparer. Ceux de la conversion attendent qu'elle soit portée.

use std::collections::{HashMap, VecDeque};
use std::sync::Mutex as Verrou;

use moodix_core::coffre::CoffreEnMemoire;
use moodix_essais::attendre_que;
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use super::*;
use crate::dossiers::{DossiersModeles, Racines};

fn modele() -> Vec<u8> {
    "model weights ".repeat(200).into_bytes()
}
const VOCAB: &[u8] = b"{\"a\":1}";

fn empreinte(octets: &[u8]) -> String {
    hex::encode(Sha256::digest(octets))
}

/// Ce que le serveur fait d'une demande d'un fichier : le servir, couper après la moitié, refuser.
#[derive(Debug, Clone, Copy)]
enum Geste {
    Moitie,
    Absent,
    Refus,
}

#[derive(Debug, Clone)]
struct Recue {
    chemin: String,
    plage: Option<String>,
    jeton: Option<String>,
}

#[derive(Default)]
struct Hub {
    corps: Verrou<HashMap<String, Vec<u8>>>,
    gestes: Verrou<VecDeque<Geste>>,
    recues: Verrou<Vec<Recue>>,
}

async fn hub() -> (String, Arc<Hub>) {
    let ecoute = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let adresse = format!("http://{}", ecoute.local_addr().unwrap());
    let hub = Arc::new(Hub::default());
    hub.corps
        .lock()
        .unwrap()
        .insert("krea2_turbo.safetensors".into(), modele());
    hub.corps.lock().unwrap().insert("vocab.json".into(), VOCAB.to_vec());
    let servi = hub.clone();
    tokio::spawn(async move {
        while let Ok((mut flux, _)) = ecoute.accept().await {
            let hub = servi.clone();
            tokio::spawn(async move {
                let mut lu = Vec::new();
                let mut morceau = [0u8; 4096];
                while !lu.windows(4).any(|fin| fin == b"\r\n\r\n") {
                    let n = flux.read(&mut morceau).await.unwrap_or(0);
                    if n == 0 {
                        return;
                    }
                    lu.extend_from_slice(&morceau[..n]);
                }
                let tete = String::from_utf8_lossy(&lu).into_owned();
                let chemin = tete.split(' ').nth(1).unwrap_or_default().to_string();
                let entete = |nom: &str| {
                    tete.lines().find_map(|ligne| {
                        let (cle, valeur) = ligne.split_once(':')?;
                        cle.eq_ignore_ascii_case(nom).then(|| valeur.trim().to_string())
                    })
                };
                let recue = Recue {
                    chemin: chemin.clone(),
                    plage: entete("range"),
                    jeton: entete("authorization"),
                };
                hub.recues.lock().unwrap().push(recue.clone());
                let nom = chemin.rsplit('/').next().unwrap_or_default().to_string();
                let geste = hub.gestes.lock().unwrap().pop_front();
                let corps = hub.corps.lock().unwrap().get(&nom).cloned();
                let reponse = match (geste, corps) {
                    (Some(Geste::Absent), _) => return,
                    (Some(Geste::Refus), _) => {
                        b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec()
                    }
                    (_, None) => b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec(),
                    (geste, Some(corps)) => {
                        let debut = recue
                            .plage
                            .as_deref()
                            .and_then(|plage| plage.strip_prefix("bytes="))
                            .and_then(|plage| plage.strip_suffix('-'))
                            .and_then(|debut| debut.parse::<usize>().ok());
                        let (statut, plage, reste) = match debut {
                            Some(debut) => (
                                "206 Partial Content",
                                format!("Content-Range: bytes {debut}-{}/{}\r\n", corps.len() - 1, corps.len()),
                                corps[debut..].to_vec(),
                            ),
                            None => ("200 OK", String::new(), corps.clone()),
                        };
                        let envoye = match geste {
                            Some(Geste::Moitie) => reste[..reste.len() / 2].to_vec(),
                            Some(Geste::Absent | Geste::Refus) | None => reste.clone(),
                        };
                        let mut reponse = format!(
                            "HTTP/1.1 {statut}\r\nContent-Length: {}\r\nETag: \"v1\"\r\n{plage}Connection: close\r\n\r\n",
                            reste.len()
                        )
                        .into_bytes();
                        reponse.extend_from_slice(&envoye);
                        reponse
                    }
                };
                let _ = flux.write_all(&reponse).await;
                let _ = flux.shutdown().await;
            });
        }
    });
    (adresse, hub)
}

#[derive(Default)]
struct Registre {
    enregistres: Verrou<HashMap<String, PathBuf>>,
}

impl RegistreFichiers for Registre {
    fn absent(&self, _workflow: &Workflow, _role: &str, asset: &str, _fichier: &str) -> bool {
        !self.enregistres.lock().unwrap().contains_key(asset)
    }

    fn enregistrer(&self, id: &str, chemin: &Path, _role: &str, _famille: &str) -> Result<(), Probleme> {
        self.enregistres.lock().unwrap().insert(id.into(), chemin.to_path_buf());
        Ok(())
    }
}

struct Banc {
    _dossier: tempfile::TempDir,
    modeles: PathBuf,
    hub: Arc<Hub>,
    registre: Arc<Registre>,
    telechargements: Telechargements,
}

fn catalogue_par_defaut() -> Value {
    json!({
        "krea2Turbo.safetensors": {
            "repo": "Org/Krea", "revision": "abc", "path": "diffusion_models/krea2_turbo.safetensors",
            "size": modele().len(), "sha256": empreinte(&modele()),
        },
        "tokenizer": {
            "repo": "Org/Tokenizer", "revision": "def", "folder": true, "size": VOCAB.len(),
            "files": [{ "path": "vocab.json", "size": VOCAB.len() }],
        },
    })
}

async fn banc(catalogue: Value, libre: u64) -> Banc {
    banc_avec(catalogue, libre, Arc::new(CoffreEnMemoire::default())).await
}

async fn banc_avec(catalogue: Value, libre: u64, coffre: Arc<dyn Coffre>) -> Banc {
    banc_complet(catalogue, libre, coffre, None).await
}

async fn banc_complet(
    catalogue: Value,
    libre: u64,
    coffre: Arc<dyn Coffre>,
    moteur: Option<Arc<dyn PreparationDuMoteur>>,
) -> Banc {
    let dossier = tempfile::tempdir().unwrap();
    let modeles = dossier.path().join("models");
    let (adresse, hub) = hub().await;
    let registre = Arc::new(Registre::default());
    let catalogue: Catalogue = serde_json::from_value(catalogue).unwrap();
    let racine = modeles.clone();
    let dossier_de: Arc<DossierDe> = Arc::new(move |_famille: &str, role: &str| {
        Some(racine.join(if role == "model" {
            "diffusion_models"
        } else {
            "text_encoders"
        }))
    });
    let mut telechargements = Telechargements::new(catalogue, registre.clone(), dossier_de, coffre)
        .avec_place(Arc::new(move |_: &Path| Ok(Place { libre, totale: libre })));
    if let Some(moteur) = moteur {
        telechargements = telechargements.avec_moteur(moteur);
    }
    telechargements.hub = adresse;
    telechargements.pauses = vec![Duration::from_millis(5); 5];
    Banc {
        _dossier: dossier,
        modeles,
        hub,
        registre,
        telechargements,
    }
}

fn workflow(composants: &[(&str, &str, &str)]) -> Workflow {
    let composants: serde_json::Map<String, Value> = composants
        .iter()
        .map(|(role, asset, fichier)| {
            (
                (*role).into(),
                json!({ "policy": "fixed", "asset": asset, "file": fichier }),
            )
        })
        .collect();
    serde_json::from_value(json!({
        "schemaVersion": 1, "id": "krea", "enabled": true, "pipeline": "krea2", "mediaType": "image",
        "name": "Krea 2", "description": "", "components": composants, "parameters": {}, "loras": [], "references": []
    }))
    .unwrap()
}

fn krea() -> Workflow {
    workflow(&[
        ("model", "model-asset", "krea2Turbo.safetensors"),
        ("tokenizer", "tokenizer-asset", "tokenizer"),
    ])
}

fn le_modele_seul() -> Workflow {
    workflow(&[("model", "model-asset", "krea2Turbo.safetensors")])
}

const TOUT: u64 = 1 << 50;

impl Banc {
    async fn fin(&self) -> Etat {
        self.telechargements.attendre().await;
        self.telechargements.etat()
    }

    fn recues(&self) -> Vec<Recue> {
        self.hub.recues.lock().unwrap().clone()
    }

    fn fichier_du_modele(&self) -> PathBuf {
        self.modeles.join("diffusion_models").join("krea2_turbo.safetensors")
    }
}

#[tokio::test]
async fn un_workflow_livre_offre_ce_qui_lui_manque_et_les_fichiers_arrivent_enregistres() {
    let banc = banc(catalogue_par_defaut(), TOUT).await;
    let mien = krea().avec_champ("id", json!("mien"));
    let offres = banc
        .telechargements
        .offres(&[(&krea(), true, false), (&mien, false, false)])
        .unwrap();
    assert_eq!(offres.keys().collect::<Vec<_>>(), ["krea"]);
    let offre = &offres["krea"];
    assert_eq!(offre["bytes"], (modele().len() + VOCAB.len()) as u64);
    assert_eq!(offre["complete"], true);
    assert_eq!(offre["needsToken"], false);
    assert_eq!(
        offre["files"][0],
        json!({ "role": "model", "file": "krea2Turbo.safetensors", "size": modele().len(), "license": null })
    );
    banc.telechargements.commencer(&krea(), true, false).await.unwrap();
    let fin = banc.fin().await;
    assert_eq!(fin.state, EtatTache::Done, "{}", fin.error);
    assert_eq!(fin.received, fin.total);
    assert_eq!(std::fs::read(banc.fichier_du_modele()).unwrap(), modele());
    let tokenizer = banc.modeles.join("text_encoders").join("tokenizer");
    assert_eq!(std::fs::read(tokenizer.join("vocab.json")).unwrap(), VOCAB);
    let enregistres = banc.registre.enregistres.lock().unwrap().clone();
    assert_eq!(enregistres["model-asset"], banc.fichier_du_modele());
    assert_eq!(enregistres["tokenizer-asset"], tokenizer);
    assert_eq!(
        banc.recues()[0].chemin,
        "/Org/Krea/resolve/abc/diffusion_models/krea2_turbo.safetensors"
    );
    assert!(
        banc.telechargements
            .offres(&[(&krea(), true, false)])
            .unwrap()
            .is_empty()
    );
    // L'état, tel que la page le lit.
    let vu = serde_json::to_value(banc.telechargements.etat()).unwrap();
    assert_eq!(
        vu.as_object().unwrap().keys().collect::<Vec<_>>(),
        ["state", "workflowId", "name", "received", "total", "current", "error"]
    );
}

#[tokio::test]
async fn au_repos_l_etat_est_celui_de_l_ancien_serveur() {
    let banc = banc(catalogue_par_defaut(), TOUT).await;
    assert_eq!(
        serde_json::to_string(&banc.telechargements.etat()).unwrap(),
        r#"{"state":"idle","received":0,"total":0,"current":"","error":""}"#
    );
}

#[tokio::test]
async fn un_partiel_d_avant_se_reprend_s_il_a_son_empreinte_sinon_il_est_laisse_et_dit() {
    let banc = banc(catalogue_par_defaut(), TOUT).await;
    let dossier = banc.modeles.join("diffusion_models");
    std::fs::create_dir_all(&dossier).unwrap();
    std::fs::write(dossier.join("krea2_turbo.safetensors.part"), &modele()[..1000]).unwrap();
    let offre = &banc
        .telechargements
        .offres(&[(&le_modele_seul(), true, false)])
        .unwrap()["krea"];
    assert_eq!(offre["left"], (modele().len() - 1000) as u64);
    let commence = banc
        .telechargements
        .commencer(&le_modele_seul(), true, false)
        .await
        .unwrap();
    assert_eq!(commence.received, 1000);
    let fin = banc.fin().await;
    assert_eq!(fin.state, EtatTache::Done, "{}", fin.error);
    assert_eq!(banc.recues()[0].plage.as_deref(), Some("bytes=1000-"));
    assert_eq!(std::fs::read(banc.fichier_du_modele()).unwrap(), modele());
    assert!(!dossier.join("krea2_turbo.safetensors.part").exists());

    // Sans empreinte : le partiel d'avant reste où il est, et l'état le dit ; le fichier vient de zéro.
    let sans = banc_sans_empreinte().await;
    let dossier = sans.modeles.join("diffusion_models");
    std::fs::create_dir_all(&dossier).unwrap();
    std::fs::write(dossier.join("krea2_turbo.safetensors.part"), b"autre chose").unwrap();
    sans.telechargements
        .commencer(&le_modele_seul(), true, false)
        .await
        .unwrap();
    let fin = sans.fin().await;
    assert_eq!(fin.state, EtatTache::Done, "{}", fin.error);
    assert_eq!(fin.kept, ["krea2_turbo.safetensors.part"]);
    assert_eq!(sans.recues()[0].plage, None);
    assert_eq!(
        std::fs::read(dossier.join("krea2_turbo.safetensors.part")).unwrap(),
        b"autre chose"
    );
    assert_eq!(std::fs::read(sans.fichier_du_modele()).unwrap(), modele());
}

/// Le partiel d'avant pris pour être repris, puis pas de réseau : la fois suivante le reprend encore (il a toujours
/// son empreinte pour le vérifier), au lieu de repartir de zéro.
#[tokio::test]
async fn un_partiel_d_avant_pris_puis_sans_reseau_se_reprend_la_fois_suivante() {
    let banc = banc(catalogue_par_defaut(), TOUT).await;
    let dossier = banc.modeles.join("diffusion_models");
    std::fs::create_dir_all(&dossier).unwrap();
    std::fs::write(dossier.join("krea2_turbo.safetensors.part"), &modele()[..1000]).unwrap();
    banc.hub.gestes.lock().unwrap().push_back(Geste::Absent);
    banc.telechargements
        .commencer(&le_modele_seul(), true, false)
        .await
        .unwrap();
    assert_eq!(banc.fin().await.state, EtatTache::Error);
    let offre = &banc
        .telechargements
        .offres(&[(&le_modele_seul(), true, false)])
        .unwrap()["krea"];
    assert_eq!(offre["left"], (modele().len() - 1000) as u64);
    banc.telechargements
        .commencer(&le_modele_seul(), true, false)
        .await
        .unwrap();
    let fin = banc.fin().await;
    assert_eq!(fin.state, EtatTache::Done, "{}", fin.error);
    assert_eq!(banc.recues()[1].plage.as_deref(), Some("bytes=1000-"));
    assert_eq!(std::fs::read(banc.fichier_du_modele()).unwrap(), modele());
}

async fn banc_sans_empreinte() -> Banc {
    let mut catalogue = catalogue_par_defaut();
    catalogue["krea2Turbo.safetensors"]
        .as_object_mut()
        .unwrap()
        .remove("sha256");
    banc(catalogue, TOUT).await
}

#[tokio::test]
async fn un_dossier_arrete_apres_un_fichier_ne_prend_que_les_autres() {
    let banc = banc(
        json!({ "tokenizer": {
            "repo": "Org/Tokenizer", "revision": "def", "folder": true, "size": modele().len() + VOCAB.len(),
            "files": [
                { "path": "krea2_turbo.safetensors", "size": modele().len(), "sha256": empreinte(&modele()) },
                { "path": "vocab.json", "size": VOCAB.len() },
            ],
        }}),
        TOUT,
    )
    .await;
    let attente = banc.modeles.join("text_encoders").join("tokenizer.download");
    std::fs::create_dir_all(&attente).unwrap();
    std::fs::write(attente.join("krea2_turbo.safetensors"), modele()).unwrap();
    let seul = workflow(&[("tokenizer", "tokenizer-asset", "tokenizer")]);
    let offre = &banc.telechargements.offres(&[(&seul, true, false)]).unwrap()["krea"];
    assert_eq!(
        offre["left"],
        VOCAB.len() as u64,
        "ce qu'un téléchargement arrêté tient n'est pas compté de nouveau"
    );
    let commence = banc.telechargements.commencer(&seul, true, false).await.unwrap();
    assert_eq!(commence.received, modele().len() as u64);
    assert_eq!(banc.fin().await.state, EtatTache::Done);
    let recues = banc.recues();
    assert_eq!(recues.len(), 1);
    assert!(recues[0].chemin.ends_with("/vocab.json"));
    let dossier = banc.modeles.join("text_encoders").join("tokenizer");
    assert_eq!(
        std::fs::read(dossier.join("krea2_turbo.safetensors")).unwrap(),
        modele()
    );
    assert_eq!(std::fs::read(dossier.join("vocab.json")).unwrap(), VOCAB);
}

#[tokio::test]
async fn un_fichier_qui_n_est_pas_l_original_est_efface_et_dit() {
    let banc = banc(catalogue_par_defaut(), TOUT).await;
    banc.hub
        .corps
        .lock()
        .unwrap()
        .insert("krea2_turbo.safetensors".into(), vec![b'x'; modele().len()]);
    banc.telechargements
        .commencer(&le_modele_seul(), true, false)
        .await
        .unwrap();
    let fin = banc.fin().await;
    assert_eq!(fin.state, EtatTache::Error);
    assert_eq!(
        fin.error,
        "krea2_turbo.safetensors ne correspond pas à l’original (empreinte différente) : il a été effacé."
    );
    assert!(!banc.fichier_du_modele().exists());
    assert!(!moodix_net::chemin_partiel(&banc.fichier_du_modele()).exists());
    assert!(banc.registre.enregistres.lock().unwrap().is_empty());
}

#[tokio::test]
async fn une_source_protegee_demande_le_jeton_envoye_au_hub_seulement() {
    let banc = banc(
        json!({ "krea2Turbo.safetensors": {
            "repo": "Org/Krea", "revision": "abc", "path": "diffusion_models/krea2_turbo.safetensors",
            "size": modele().len(), "sha256": empreinte(&modele()), "gated": true, "page": "https://huggingface.co/Org/Krea",
        }}),
        TOUT,
    )
    .await;
    let seul = le_modele_seul();
    assert_eq!(
        banc.telechargements.offres(&[(&seul, true, false)]).unwrap()["krea"]["needsToken"],
        true
    );
    let refus = banc.telechargements.commencer(&seul, true, false).await.unwrap_err();
    assert_eq!(refus.statut, 403);
    assert!(refus.texte().starts_with(
        "Ces fichiers demandent un compte Hugging Face : acceptez la licence sur https://huggingface.co/Org/Krea"
    ));
    assert_eq!(
        banc.telechargements.garder_jeton(&json!("a b")).unwrap_err().texte(),
        "Jeton Hugging Face invalide."
    );
    assert!(
        banc.telechargements
            .garder_jeton(&json!(" hf_abcdefghijklmnop "))
            .unwrap()
    );
    assert!(banc.telechargements.a_un_jeton().unwrap());
    assert_eq!(
        banc.telechargements.offres(&[(&seul, true, false)]).unwrap()["krea"]["needsToken"],
        false
    );
    banc.telechargements.commencer(&seul, true, false).await.unwrap();
    assert_eq!(banc.fin().await.state, EtatTache::Done);
    assert_eq!(banc.recues()[0].jeton.as_deref(), Some("Bearer hf_abcdefghijklmnop"));
    assert!(!banc.telechargements.garder_jeton(&json!("")).unwrap());
    assert!(!banc.telechargements.a_un_jeton().unwrap());
}

/// Un coffre du système qui ne répond pas (un trousseau verrouillé sous Linux, une invite refusée, le service
/// arrêté).
struct CoffreEnPanne;

impl Coffre for CoffreEnPanne {
    fn lire(&self, _cle: NomDeCle) -> Result<Option<String>, Probleme> {
        Err(Probleme::interne("trousseau verrouillé"))
    }

    fn ecrire(&self, _cle: NomDeCle, _valeur: &str) -> Result<(), Probleme> {
        Err(Probleme::interne("trousseau verrouillé"))
    }

    fn effacer(&self, _cle: NomDeCle) -> Result<(), Probleme> {
        Err(Probleme::interne("trousseau verrouillé"))
    }

    fn lieu(&self) -> moodix_core::coffre::Lieu {
        moodix_core::coffre::Lieu::Systeme
    }
}

/// Comme l'ancien serveur avec un fichier du jeton illisible : sans jeton lu, ce qui manque se dit et ce qui n'en
/// demande pas se télécharge ; seul garder un jeton dit l'erreur.
#[tokio::test]
async fn un_coffre_qui_ne_repond_pas_ne_compte_que_comme_un_jeton_absent() {
    let banc = banc_avec(catalogue_par_defaut(), TOUT, Arc::new(CoffreEnPanne)).await;
    assert!(!banc.telechargements.a_un_jeton().unwrap());
    let offres = banc.telechargements.offres(&[(&krea(), true, false)]).unwrap();
    assert_eq!(offres["krea"]["needsToken"], false);
    banc.telechargements.commencer(&krea(), true, false).await.unwrap();
    assert_eq!(banc.fin().await.state, EtatTache::Done);
    assert!(
        banc.telechargements
            .garder_jeton(&json!("hf_abcdefghijklmnop"))
            .is_err()
    );
}

#[tokio::test]
async fn une_licence_a_conditions_se_confirme_avant_que_rien_ne_parte() {
    let licence = json!({
        "name": "Krea 2 Community License Agreement v.1",
        "url": "https://huggingface.co/Comfy-Org/Krea-2/blob/main/LICENSE.pdf",
        "limits": "Usage commercial seulement sous 1 million de dollars de chiffre d’affaires annuel.",
        "restricted": true,
    });
    let mut catalogue = catalogue_par_defaut();
    catalogue["krea2Turbo.safetensors"]["license"] = licence.clone();
    catalogue["tokenizer"]["license"] = json!({ "name": "Apache-2.0", "url": "javascript:alert(1)" });
    let banc = banc(catalogue, TOUT).await;
    let manquants = banc.telechargements.manquants(&krea());
    assert_eq!(serde_json::to_value(&manquants[0].license).unwrap(), licence);
    assert_eq!(
        serde_json::to_value(&manquants[1].license).unwrap(),
        json!({ "name": "Apache-2.0", "url": "", "limits": "", "restricted": false })
    );
    assert_eq!(
        banc.telechargements.offres(&[(&krea(), true, false)]).unwrap()["krea"]["restricted"],
        true
    );
    let refus = banc.telechargements.commencer(&krea(), true, false).await.unwrap_err();
    assert_eq!(
        refus.texte(),
        "Licence à conditions (Krea 2 Community License Agreement v.1) : lisez-la et confirmez avant de télécharger."
    );
    assert_eq!(refus.statut, 409);
    assert!(banc.recues().is_empty());
    assert_eq!(banc.telechargements.etat().state, EtatTache::Idle);
    banc.telechargements.commencer(&krea(), true, true).await.unwrap();
    assert_eq!(banc.fin().await.state, EtatTache::Done);
}

#[tokio::test]
async fn rien_ne_part_sans_place_pour_un_workflow_de_l_utilisateur_ni_deux_fois() {
    let petit = banc(catalogue_par_defaut(), 2 * 1024 * 1024 * 1024 + modele().len() as u64).await;
    let refus = petit.telechargements.commencer(&krea(), true, false).await.unwrap_err();
    assert_eq!(refus.statut, 507);
    assert!(
        refus.texte().starts_with("Pas assez de place dans "),
        "{}",
        refus.texte()
    );
    assert!(petit.recues().is_empty());
    let banc = banc(catalogue_par_defaut(), TOUT).await;
    assert_eq!(
        banc.telechargements
            .commencer(&krea(), false, false)
            .await
            .unwrap_err()
            .texte(),
        "Seuls les modèles fournis avec Moodix se téléchargent."
    );
    let (premier, second) = (krea(), krea());
    let (un, deux) = tokio::join!(
        banc.telechargements.commencer(&premier, true, false),
        banc.telechargements.commencer(&second, true, false)
    );
    let refus = un.err().or(deux.err()).unwrap();
    assert_eq!(
        (refus.texte().as_str(), refus.statut),
        ("Un téléchargement est déjà en cours.", 409)
    );
    assert_eq!(banc.fin().await.state, EtatTache::Done);
    assert_eq!(banc.recues().len(), 2, "chaque fichier demandé une fois");
    assert_eq!(
        banc.telechargements
            .commencer(&krea(), true, false)
            .await
            .unwrap_err()
            .texte(),
        "Rien à télécharger : tous les fichiers de ce modèle sont là."
    );
    assert_eq!(octets_lisibles((43.7 * 1024.0 * 1024.0 * 1024.0) as u64), "43,7 Go");
    assert_eq!(octets_lisibles(67_061_725), "64 Mo");
    assert_eq!(octets_lisibles(2 * 1024 * 1024 * 1024), "2 Go");
}

#[tokio::test]
async fn un_dossier_ou_rien_ne_s_ecrit_est_dit() {
    let banc = banc(catalogue_par_defaut(), TOUT).await;
    // Un fichier à la place du dossier des modèles : comme un disque absent, rien ne peut y être créé.
    std::fs::write(&banc.modeles, "").unwrap();
    let refus = banc
        .telechargements
        .commencer(&le_modele_seul(), true, false)
        .await
        .unwrap_err();
    let dossier = banc.modeles.join("diffusion_models");
    assert_eq!(
        refus.texte(),
        format!(
            "Impossible d’écrire {} : vérifiez que son disque est branché et que vous pouvez y écrire.",
            dossier.display()
        )
    );
}

#[tokio::test]
async fn coupe_en_route_il_reprend_de_lui_meme_ou_il_en_etait() {
    let banc = banc(catalogue_par_defaut(), TOUT).await;
    banc.hub.gestes.lock().unwrap().push_back(Geste::Moitie);
    banc.telechargements
        .commencer(&le_modele_seul(), true, false)
        .await
        .unwrap();
    let fin = banc.fin().await;
    assert_eq!(fin.state, EtatTache::Done, "{}", fin.error);
    let plages: Vec<Option<String>> = banc.recues().into_iter().map(|recue| recue.plage).collect();
    assert_eq!(plages, [None, Some(format!("bytes={}-", modele().len() / 2))]);
    assert_eq!(fin.received, fin.total);
    assert_eq!(std::fs::read(banc.fichier_du_modele()).unwrap(), modele());
}

#[tokio::test]
async fn sans_reseau_au_depart_c_est_dit_tout_de_suite_puis_il_repart() {
    let banc = banc(catalogue_par_defaut(), TOUT).await;
    banc.hub.gestes.lock().unwrap().push_back(Geste::Absent);
    banc.telechargements
        .commencer(&le_modele_seul(), true, false)
        .await
        .unwrap();
    let fin = banc.fin().await;
    assert_eq!(fin.state, EtatTache::Error);
    assert!(
        fin.error
            .starts_with("La connexion a été coupée pendant le téléchargement de krea2_turbo.safetensors")
    );
    assert_eq!(banc.recues().len(), 1, "aucune pause, aucun nouvel essai");
    banc.telechargements
        .commencer(&le_modele_seul(), true, false)
        .await
        .unwrap();
    assert_eq!(banc.fin().await.state, EtatTache::Done);
}

#[tokio::test]
async fn coupe_sans_que_rien_n_arrive_il_abandonne_apres_quelques_essais() {
    let mut banc = banc(catalogue_par_defaut(), TOUT).await;
    banc.telechargements.pauses = vec![Duration::from_millis(5); 3];
    banc.hub
        .gestes
        .lock()
        .unwrap()
        .extend([Geste::Moitie, Geste::Absent, Geste::Absent, Geste::Absent]);
    banc.telechargements
        .commencer(&le_modele_seul(), true, false)
        .await
        .unwrap();
    let fin = banc.fin().await;
    assert_eq!(
        fin.error,
        "La connexion a été coupée pendant le téléchargement de krea2_turbo.safetensors : relancez-le, il reprendra où il en était."
    );
    assert_eq!(banc.recues().len(), 4, "un essai après chaque pause");
    let partie = moodix_net::chemin_partiel(&banc.fichier_du_modele());
    assert_eq!(taille(&partie), (modele().len() / 2) as u64, "ce qui est arrivé reste");
    let repris = banc
        .telechargements
        .commencer(&le_modele_seul(), true, false)
        .await
        .unwrap();
    assert_eq!(repris.received, (modele().len() / 2) as u64);
    let fin = banc.fin().await;
    assert_eq!(fin.state, EtatTache::Done, "{} {:?}", fin.error, banc.recues());
}

#[tokio::test]
async fn une_source_en_erreur_n_est_pas_une_coupure() {
    let banc = banc(catalogue_par_defaut(), TOUT).await;
    banc.hub.gestes.lock().unwrap().extend([Geste::Refus, Geste::Refus]);
    banc.telechargements
        .commencer(&le_modele_seul(), true, false)
        .await
        .unwrap();
    let fin = banc.fin().await;
    assert_eq!(fin.error, "La source de krea2_turbo.safetensors répond 503.");
    assert_eq!(banc.recues().len(), 1);
}

/// Le Hub trop sollicité (429, 503) après une coupure : il attend et reprend, comme pour la coupure elle-même.
#[tokio::test]
async fn une_source_surchargee_en_route_est_attendue_comme_une_coupure() {
    let banc = banc(catalogue_par_defaut(), TOUT).await;
    banc.hub
        .gestes
        .lock()
        .unwrap()
        .extend([Geste::Moitie, Geste::Refus, Geste::Refus]);
    banc.telechargements
        .commencer(&le_modele_seul(), true, false)
        .await
        .unwrap();
    let fin = banc.fin().await;
    assert_eq!(fin.state, EtatTache::Done, "{}", fin.error);
    assert_eq!(banc.recues().len(), 4);
    assert_eq!(std::fs::read(banc.fichier_du_modele()).unwrap(), modele());
}

#[tokio::test]
async fn arreter_garde_ce_qui_est_arrive() {
    let mut banc = banc(catalogue_par_defaut(), TOUT).await;
    banc.telechargements.pauses = vec![Duration::from_secs(60)];
    banc.hub.gestes.lock().unwrap().push_back(Geste::Moitie);
    banc.telechargements
        .commencer(&le_modele_seul(), true, false)
        .await
        .unwrap();
    let partie = moodix_net::chemin_partiel(&banc.fichier_du_modele());
    let dit = attendre_que("la coupure dite", async || {
        let dit = banc.telechargements.etat().current;
        if dit.contains("connexion coupée") {
            Ok(dit)
        } else {
            Err(dit)
        }
    })
    .await;
    assert_eq!(
        dit,
        "krea2_turbo.safetensors : connexion coupée, nouvel essai dans 60 s"
    );
    assert_eq!(
        banc.telechargements
            .commencer(&le_modele_seul(), true, false)
            .await
            .unwrap_err()
            .texte(),
        "Un téléchargement est déjà en cours."
    );
    banc.telechargements.arreter();
    assert_eq!(banc.fin().await.state, EtatTache::Cancelled);
    assert_eq!(taille(&partie), (modele().len() / 2) as u64);
    assert_eq!(banc.recues().len(), 1);
}

#[tokio::test]
async fn un_fichier_partage_par_deux_composants_ou_deux_modeles_n_est_pris_qu_une_fois() {
    let banc = banc(catalogue_par_defaut(), TOUT).await;
    let deux_roles = workflow(&[
        ("model", "model-asset", "krea2Turbo.safetensors"),
        ("model", "model-asset", "krea2Turbo.safetensors"),
        ("tokenizer", "tokenizer-asset", "tokenizer"),
        ("tokenizer2", "autre-tokenizer", "tokenizer"),
    ]);
    let commence = banc.telechargements.commencer(&deux_roles, true, false).await.unwrap();
    assert_eq!(commence.total, (modele().len() + VOCAB.len()) as u64);
    assert_eq!(banc.fin().await.state, EtatTache::Done);
    assert_eq!(banc.recues().len(), 2);
    // Un autre modèle qui nomme le même fichier : enregistré, il n'a rien à prendre.
    let autre = le_modele_seul().avec_champ("id", json!("autre"));
    assert!(
        banc.telechargements
            .offres(&[(&autre, true, false)])
            .unwrap()
            .is_empty()
    );
    assert!(banc.fichier_du_modele().exists());
}

#[test]
fn l_adresse_du_hub_encode_chaque_segment() {
    let telechargements = Telechargements::new(
        Catalogue::new(),
        Arc::new(Registre::default()),
        Arc::new(|_: &str, _: &str| None),
        Arc::new(CoffreEnMemoire::default()),
    );
    assert_eq!(
        telechargements.adresse_hub("Org/Krea", "abc", "dossier/un fichier+é.safetensors"),
        "https://huggingface.co/Org/Krea/resolve/abc/dossier/un%20fichier%2B%C3%A9.safetensors"
    );
}

/// Un moteur à préparer pour les essais : ce qu'il dit de lui, et s'il échoue.
struct FauxMoteur {
    a_preparer: Verrou<bool>,
    echoue: bool,
    preparations: Verrou<u32>,
}

impl FauxMoteur {
    fn new(echoue: bool) -> Arc<Self> {
        Arc::new(FauxMoteur {
            a_preparer: Verrou::new(true),
            echoue,
            preparations: Verrou::new(0),
        })
    }
}

impl PreparationDuMoteur for FauxMoteur {
    fn octets(&self) -> u64 {
        1000
    }

    fn place(&self) -> (PathBuf, u64) {
        (std::env::temp_dir().join("moodix-pas-la").join("runtime"), 5000)
    }

    fn a_preparer(&self) -> bool {
        *self.a_preparer.lock().unwrap()
    }

    fn preparer(&self, _annulation: Annulation) -> Futur<Result<(), Probleme>> {
        *self.preparations.lock().unwrap() += 1;
        let resultat = if self.echoue {
            Err(Probleme::new(Code::PythonDit).avec("message", "error: première ligne\n\n  détail\nfin de uv"))
        } else {
            *self.a_preparer.lock().unwrap() = false;
            Ok(())
        };
        Box::pin(async move { resultat })
    }

    fn ce_qu_il_fait(&self) -> String {
        "Préparation du moteur".into()
    }
}

#[tokio::test]
async fn le_premier_modele_prepare_aussi_le_moteur_compte_dans_la_barre_et_la_place() {
    let moteur = FauxMoteur::new(false);
    let banc = banc_complet(
        catalogue_par_defaut(),
        TOUT,
        Arc::new(CoffreEnMemoire::default()),
        Some(moteur.clone()),
    )
    .await;
    let offres = banc.telechargements.offres(&[(&krea(), true, false)]).unwrap();
    assert_eq!(offres["krea"]["engine"], json!({ "bytes": 1000 }));
    assert_eq!(offres["krea"]["bytes"], (modele().len() + VOCAB.len()) as u64);
    let parti = banc.telechargements.commencer(&krea(), true, false).await.unwrap();
    assert_eq!(parti.engine, Some(EtapeMoteur::Waiting));
    assert_eq!(parti.total, (modele().len() + VOCAB.len()) as u64 + 1000);
    let fin = banc.fin().await;
    assert_eq!(fin.state, EtatTache::Done, "{}", fin.error);
    assert_eq!((fin.engine, fin.received), (Some(EtapeMoteur::Ready), fin.total));
    assert_eq!(*moteur.preparations.lock().unwrap(), 1);
    // Préparé : plus rien à offrir, ni pour ce modèle ni pour un autre.
    assert!(
        banc.telechargements
            .offres(&[(&krea(), true, false)])
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn sans_place_pour_le_moteur_rien_ne_part_et_le_refus_le_dit() {
    let banc = banc_complet(
        catalogue_par_defaut(),
        MARGE + (modele().len() + VOCAB.len()) as u64 + 10,
        Arc::new(CoffreEnMemoire::default()),
        Some(FauxMoteur::new(false)),
    )
    .await;
    let refus = banc.telechargements.commencer(&krea(), true, false).await.unwrap_err();
    assert_eq!(refus.code, Code::TelechargementPlace);
    assert!(
        refus.texte().contains(" à télécharger et ")
            && refus.texte().contains("pour installer le moteur de génération"),
        "{}",
        refus.texte()
    );
    assert!(banc.recues().is_empty());
}

#[tokio::test]
async fn un_moteur_qui_ne_se_prepare_pas_laisse_les_fichiers_et_dit_sa_raison() {
    let moteur = FauxMoteur::new(true);
    let banc = banc_complet(
        catalogue_par_defaut(),
        TOUT,
        Arc::new(CoffreEnMemoire::default()),
        Some(moteur.clone()),
    )
    .await;
    banc.telechargements.commencer(&krea(), true, false).await.unwrap();
    let fin = banc.fin().await;
    assert_eq!(fin.state, EtatTache::Error);
    assert!(
        fin.error
            .starts_with("Les fichiers sont là, mais le moteur de génération n’a pas pu être préparé : "),
        "{}",
        fin.error
    );
    assert!(fin.error.contains(" … fin de uv"), "{}", fin.error);
    assert_eq!(std::fs::read(banc.fichier_du_modele()).unwrap(), modele());
    // Les fichiers tous là : « Télécharger » offre le moteur seul, et le prépare.
    let offres = banc.telechargements.offres(&[(&krea(), true, false)]).unwrap();
    assert_eq!(
        (offres["krea"]["bytes"].clone(), offres["krea"]["engine"].clone()),
        (json!(0), json!({ "bytes": 1000 }))
    );
    banc.telechargements.commencer(&krea(), true, false).await.unwrap();
    banc.fin().await;
    assert_eq!(*moteur.preparations.lock().unwrap(), 2);
}

#[tokio::test]
async fn rien_ne_se_telecharge_dans_un_dossier_choisi_qui_manque() {
    let mut banc = banc(catalogue_par_defaut(), TOUT).await;
    // Le dossier choisi, comme le serveur le dit (`DossiersModeles::absent_pour`) : une autre clé sur la même lettre.
    let dossiers = DossiersModeles {
        propre: banc.modeles.with_file_name("propre"),
        propre_choisi: false,
        racines: Racines {
            models_dir: banc.modeles.to_string_lossy().into_owned(),
            ..Racines::default()
        },
    };
    banc.telechargements = banc
        .telechargements
        .avec_dossiers_choisis(Arc::new(move |cible: &Path| dossiers.absent_pour(cible)));
    let refus = banc
        .telechargements
        .commencer(&le_modele_seul(), true, false)
        .await
        .unwrap_err();
    assert_eq!(refus.code, Code::DossierModelesIntrouvable);
    assert_eq!(
        refus.texte(),
        format!(
            "Dossier des modèles introuvable : {}. Son disque est-il branché ?",
            banc.modeles.display()
        )
    );
    assert!(!banc.modeles.exists(), "rien n'est créé");
    assert!(banc.recues().is_empty());
    assert_eq!(banc.telechargements.etat().state, EtatTache::Idle);
    // Le disque revenu : le dossier choisi est là, ses sous-dossiers se créent encore.
    std::fs::create_dir_all(&banc.modeles).unwrap();
    banc.telechargements
        .commencer(&le_modele_seul(), true, false)
        .await
        .unwrap();
    assert_eq!(banc.fin().await.state, EtatTache::Done);
    assert_eq!(std::fs::read(banc.fichier_du_modele()).unwrap(), modele());
}
