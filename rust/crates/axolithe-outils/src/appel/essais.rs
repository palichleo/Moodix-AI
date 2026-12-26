use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};

use axolithe_core::Annulation;
use futures_util::future::BoxFuture;
use serde_json::json;

use super::*;
use crate::accord::{Accord, Demande, Genre, Refus};
use crate::outil::{Echec, Spec, spec, texte};
use crate::workspace::Lieu;

/// Un outil d'essai qui « écrit » `path` : il demande l'accord comme les vrais, et rend ce qu'on lui dit.
struct Ecrit {
    spec: Spec,
    workspace: Arc<Workspace>,
    rend: Result<String, String>,
}

impl Outil for Ecrit {
    fn spec(&self) -> &Spec {
        &self.spec
    }
    fn decrire(&self, arguments: &Value) -> String {
        texte(arguments, "path")
    }
    fn executer<'a>(&'a self, arguments: &'a Value, contexte: &'a Contexte<'a>) -> BoxFuture<'a, Result<Rendu, Echec>> {
        Box::pin(async move {
            let chemin = self.workspace.resoudre(&texte(arguments, "path"))?;
            contexte
                .obtenir(Demande {
                    outil: self.spec.nom.clone(),
                    genre: Genre::Ecriture,
                    detail: texte(arguments, "path"),
                    chemin: chemin.absolu,
                    lieu: chemin.lieu,
                    lecture_seule: false,
                    supprime: false,
                    continue_: false,
                    ecrit: None,
                    deplacements: None,
                })
                .await?;
            self.rend.clone().map(Rendu::Texte).map_err(Echec)
        })
    }
}

/// Répond toujours la même chose et retient ce qu'on lui a demandé.
struct Repond {
    oui: bool,
    demandes: Mutex<Vec<Demande>>,
}

impl Accord for Repond {
    fn demander<'a>(&'a self, demande: &'a Demande) -> BoxFuture<'a, bool> {
        self.demandes.lock().unwrap().push(demande.clone());
        Box::pin(async move { self.oui })
    }
}

/// N'a jamais de réponse : l'utilisateur ne répond pas.
struct Muet(AtomicUsize);

impl Accord for Muet {
    fn demander<'a>(&'a self, _: &'a Demande) -> BoxFuture<'a, bool> {
        self.0.fetch_add(1, Ordering::SeqCst);
        Box::pin(std::future::pending())
    }
}

fn boite(rend: Result<&str, &str>) -> (tempfile::TempDir, Boite) {
    let temp = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(temp.path().join("travail")).unwrap();
    let workspace = Arc::new(Workspace::dossier(&temp.path().join("travail")).unwrap());
    let ecrit = |nom: &str| Ecrit {
        spec: spec(
            nom,
            "Écrit.".into(),
            &[
                ("path", "string", "Path of the file to write", true),
                ("content", "string", "Content", false),
            ],
        ),
        workspace: workspace.clone(),
        rend: rend.map(str::to_owned).map_err(str::to_owned),
    };
    let outils: Vec<Box<dyn Outil>> = vec![Box::new(ecrit("write")), Box::new(ecrit("shell"))];
    (temp, Boite::new(workspace, outils))
}

async fn appeler(boite: &Boite, nom: &str, arguments: Value, accord: &dyn Accord) -> Sortie {
    let annulation = Annulation::new();
    let contexte = Contexte {
        accord,
        annulation: &annulation,
        lanceur: None,
        messager: None,
        ecoute: None,
        temoin: None,
    };
    boite.appeler(nom, &arguments.to_string(), &contexte).await.unwrap()
}

fn texte_de(sortie: &Sortie) -> &str {
    sortie.rendu.texte()
}

#[tokio::test]
async fn un_outil_inconnu_ou_mal_appele_dit_au_modele_quoi_faire() {
    let (_temp, boite) = boite(Ok("fait"));
    let inconnu = appeler(&boite, "lire_fichier", json!({"path": "a.txt"}), &Refus).await;
    assert!(inconnu.echoue);
    assert_eq!(
        texte_de(&inconnu),
        "Error: unknown tool \"lire_fichier\". Available tools: write, shell."
    );
    assert_eq!(inconnu.detail, r#"{"path":"a.txt"}"#);
    let sans_chemin = appeler(&boite, "write", json!({"content": "x"}), &Refus).await;
    assert_eq!(
        texte_de(&sans_chemin),
        "Error: invalid input for write: missing required parameter \"path\". Expected parameters: path, content?."
    );
    // La casse et le nom d'un autre outil retrouvent l'outil.
    assert_eq!(
        appeler(&boite, "WRITE", json!({"path": "a"}), &Refus).await.outil,
        "write"
    );
    assert_eq!(
        appeler(&boite, "bash", json!({"path": "a"}), &Refus).await.outil,
        "shell"
    );
}

#[tokio::test]
async fn un_resultat_vide_ou_un_echec_est_dit_tel_quel() {
    let (_temp, vide) = boite(Ok(""));
    let oui = Repond {
        oui: true,
        demandes: Mutex::new(Vec::new()),
    };
    let sortie = appeler(&vide, "write", json!({"path": "a.txt"}), &oui).await;
    assert_eq!((texte_de(&sortie), sortie.echoue), ("(empty result)", false));
    assert_eq!(sortie.detail, "a.txt");
    let (_temp, rate) = boite(Err("File not found: a.txt"));
    let sortie = appeler(&rate, "write", json!({"path": "a.txt"}), &oui).await;
    assert_eq!(
        (texte_de(&sortie), sortie.echoue),
        ("Error: File not found: a.txt", true)
    );
}

#[tokio::test]
async fn une_ecriture_demande_toujours_l_accord_avec_son_lieu_et_le_refus_est_dit() {
    let (_temp, boite) = boite(Ok("écrit"));
    let oui = Repond {
        oui: true,
        demandes: Mutex::new(Vec::new()),
    };
    assert_eq!(
        texte_de(&appeler(&boite, "write", json!({"path": "a.txt"}), &oui).await),
        "écrit"
    );
    assert_eq!(
        texte_de(&appeler(&boite, "write", json!({"path": "../b.txt"}), &oui).await),
        "écrit"
    );
    // Dans le Workspace comme dehors, la demande part avec son lieu : le niveau du fournisseur décide.
    let demandes = oui.demandes.lock().unwrap().clone();
    assert_eq!(demandes.len(), 2);
    assert_eq!((demandes[0].genre, demandes[0].lieu), (Genre::Ecriture, Lieu::Dedans));
    assert_eq!((demandes[1].genre, demandes[1].lieu), (Genre::Ecriture, Lieu::Dehors));
    assert_eq!(demandes[1].detail, "../b.txt");
    assert!(demandes[1].chemin.ends_with("b.txt"));
    assert!(!demandes[1].lecture_seule);
    let non = Repond {
        oui: false,
        demandes: Mutex::new(Vec::new()),
    };
    let refuse = appeler(&boite, "write", json!({"path": "../b.txt"}), &non).await;
    assert!(refuse.echoue);
    assert_eq!(
        texte_de(&refuse),
        "Error: the user did not allow this write call (write). Do not retry it unchanged."
    );
    // Sans rien pour demander, c'est refusé.
    let sans = appeler(&boite, "write", json!({"path": "../b.txt"}), &Refus).await;
    assert!(texte_de(&sans).starts_with("Error: the user did not allow this write call (write)."));
}

#[tokio::test]
async fn un_arret_avant_l_appel_ou_pendant_l_attente_de_l_accord_n_est_pas_rendu_au_modele() {
    let (_temp, boite) = boite(Ok("écrit"));
    let annulation = Annulation::new();
    annulation.annuler();
    let contexte = Contexte {
        accord: &Refus,
        annulation: &annulation,
        lanceur: None,
        messager: None,
        ecoute: None,
        temoin: None,
    };
    let arrete = boite
        .appeler("write", r#"{"path":"a.txt"}"#, &contexte)
        .await
        .unwrap_err();
    assert_eq!(arrete.code, Code::OperationAnnulee);
    // L'utilisateur arrête pendant que la demande d'accord attend sa réponse.
    let muet = Muet(AtomicUsize::new(0));
    let annulation = Annulation::new();
    let contexte = Contexte {
        accord: &muet,
        annulation: &annulation,
        lanceur: None,
        messager: None,
        ecoute: None,
        temoin: None,
    };
    let arret = annulation.clone();
    let (fait, ()) = tokio::join!(
        boite.appeler("write", r#"{"path":"../b.txt"}"#, &contexte),
        async move {
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            arret.annuler();
        }
    );
    assert_eq!(fait.unwrap_err().code, Code::OperationAnnulee);
    assert_eq!(muet.0.load(Ordering::SeqCst), 1);
}

#[test]
fn un_outil_part_vers_le_modele_avec_les_cles_triees_comme_chez_agentix() {
    let (_temp, boite) = boite(Ok(""));
    assert_eq!(
        serde_json::to_string(&boite.pour_le_modele()[0]).unwrap(),
        r#"{"function":{"description":"Écrit.","name":"write","parameters":{"additionalProperties":false,"properties":{"content":{"description":"Content","type":"string"},"path":{"description":"Path of the file to write","type":"string"}},"required":["path"],"type":"object"}},"type":"function"}"#
    );
}
