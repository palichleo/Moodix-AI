//! Un fichier changé depuis que la conversation l'a lu ou écrit ne s'écrase pas : le refus dit quoi faire, et le coup
//! suivant réussit.

#![allow(
    clippy::unwrap_used,
    clippy::panic,
    reason = "des aides d'essai, hors des fonctions d'essai où cfg(test) les permet"
)]

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use axolithe_core::Annulation;
use axolithe_outils::empreintes::Registre;
use axolithe_outils::{Accord, Boite, Contexte, Demande, Limites, Options, Workspace, outils_d_agent};
use futures_util::future::BoxFuture;
use serde_json::{Value, json};

/// Ce que devient le disque pendant que l'accord est demandé ; il est toujours donné.
#[derive(Default)]
struct Pendant(Mutex<Option<(PathBuf, &'static str)>>);

impl Accord for Pendant {
    fn demander<'a>(&'a self, _: &'a Demande) -> BoxFuture<'a, bool> {
        Box::pin(async move {
            if let Some((chemin, contenu)) = self.0.lock().unwrap().take() {
                fs::write(chemin, contenu).unwrap();
            }
            true
        })
    }
}

/// Les outils d'une conversation, un tour après l'autre : chaque tour a sa boîte.
struct Conversation<'a> {
    registre: &'a Registre,
    dossier: &'a Path,
    id: &'static str,
}

impl Conversation<'_> {
    fn boite(&self) -> Boite {
        let workspace = Workspace::dossier(self.dossier).unwrap();
        outils_d_agent(Options {
            creation: false,
            workspace: workspace.avec_empreintes(self.registre.de(self.id)),
            limites: Limites {
                octets: 50 * 1024,
                dossier: None,
            },
            images: None,
            interprete: None,
            web: None,
            recherche: None,
        })
    }

    async fn pendant(&self, outil: &str, arguments: Value, accord: &Pendant) -> Result<String, String> {
        let annulation = Annulation::new();
        let contexte = Contexte {
            accord,
            annulation: &annulation,
            lanceur: None,
            messager: None,
            ecoute: None,
            temoin: None,
        };
        let sortie = self
            .boite()
            .appeler(outil, &arguments.to_string(), &contexte)
            .await
            .unwrap();
        let texte = sortie.rendu.en_texte();
        if sortie.echoue { Err(texte) } else { Ok(texte) }
    }

    async fn faire(&self, outil: &str, arguments: Value) -> Result<String, String> {
        self.pendant(outil, arguments, &Pendant::default()).await
    }

    async fn lire(&self, chemin: &str) -> Result<String, String> {
        self.faire("read", json!({"path": chemin})).await
    }

    async fn ecrire(&self, contenu: &str) -> Result<String, String> {
        self.faire("write", json!({"path": "notes.txt", "content": contenu}))
            .await
    }

    async fn modifier(&self, ancien: &str, nouveau: &str) -> Result<String, String> {
        let arguments = json!({"path": "notes.txt", "oldString": ancien, "newString": nouveau});
        self.faire("edit", arguments).await
    }
}

const REFUS: &str = "Error: notes.txt has changed on disk since you last read it: another agent, the user or a command changed it. Nothing was written. Call read on notes.txt now, then redo your change on what it contains today, keeping the changes made by others.";

/// Un dossier avec `notes.txt`, et son chemin.
fn notes(contenu: &str) -> (tempfile::TempDir, PathBuf) {
    let temp = tempfile::tempdir().unwrap();
    let fichier = temp.path().join("notes.txt");
    fs::write(&fichier, contenu).unwrap();
    (temp, fichier)
}

#[tokio::test]
async fn deux_agents_sur_un_fichier_le_second_relit_et_rien_n_est_perdu() {
    let (temp, fichier) = notes("un\ndeux\n");
    let registre = Registre::default();
    let agent = |id| Conversation {
        registre: &registre,
        dossier: temp.path(),
        id,
    };
    let (principale, sous_agent) = (agent("principale"), agent("sous-agent"));
    principale.lire("notes.txt").await.unwrap();
    sous_agent.lire("notes.txt").await.unwrap();
    sous_agent.modifier("deux", "deux, par l'autre").await.unwrap();

    assert_eq!(principale.modifier("un", "UN").await.unwrap_err(), REFUS);
    // Redemandée sans relire, elle reste refusée ; un fichier entier aussi.
    assert_eq!(principale.modifier("un", "UN").await.unwrap_err(), REFUS);
    assert_eq!(principale.ecrire("UN\ndeux\n").await.unwrap_err(), REFUS);
    assert_eq!(fs::read_to_string(&fichier).unwrap(), "un\ndeux, par l'autre\n");

    // Le refus nomme le fichier comme `read` le prend ; relu, la même demande passe.
    principale.lire("notes.txt").await.unwrap();
    principale.modifier("un", "UN").await.unwrap();
    assert_eq!(fs::read_to_string(&fichier).unwrap(), "UN\ndeux, par l'autre\n");
}

#[tokio::test]
async fn ce_que_la_conversation_ecrit_compte_comme_lu_d_un_tour_a_l_autre() {
    let (temp, fichier) = notes("un\n");
    let registre = Registre::default();
    let seule = Conversation {
        registre: &registre,
        dossier: temp.path(),
        id: "seule",
    };
    // Jamais lu, il s'écrase comme avant.
    seule.ecrire("deux\n").await.unwrap();
    seule.modifier("deux", "trois").await.unwrap();
    seule.ecrire("quatre\n").await.unwrap();
    // Une commande, ou l'utilisateur, le réécrit : à relire.
    fs::write(&fichier, "cinq\n").unwrap();
    assert_eq!(seule.ecrire("six\n").await.unwrap_err(), REFUS);
    seule.lire("notes.txt").await.unwrap();
    seule.ecrire("six\n").await.unwrap();
    // Effacé entre-temps, il n'y a rien à protéger.
    fs::remove_file(&fichier).unwrap();
    seule.ecrire("sept\n").await.unwrap();
    assert_eq!(fs::read_to_string(&fichier).unwrap(), "sept\n");
}

#[tokio::test]
async fn un_enregistrement_a_l_identique_ou_un_autre_chemin_ne_bloquent_rien() {
    let (temp, fichier) = notes("un\r\ndeux\r\n");
    let registre = Registre::default();
    let seule = Conversation {
        registre: &registre,
        dossier: temp.path(),
        id: "seule",
    };
    seule.lire("notes.txt").await.unwrap();
    fs::write(&fichier, "un\r\ndeux\r\n").unwrap();
    seule.modifier("un", "UN").await.unwrap();
    // Les seules fins de ligne changées (git, un éditeur).
    fs::write(&fichier, "UN\ndeux\n").unwrap();
    seule.modifier("deux", "DEUX").await.unwrap();
    // Lu par son chemin entier, changé, puis nommé court : le même fichier.
    let entier = fichier.to_string_lossy().into_owned();
    seule
        .lire(&if cfg!(windows) { entier.to_uppercase() } else { entier })
        .await
        .unwrap();
    fs::write(&fichier, "autre\n").unwrap();
    assert_eq!(seule.modifier("autre", "x").await.unwrap_err(), REFUS);
}

#[tokio::test]
async fn axolithe_relance_ne_refuse_rien_a_tort() {
    let (temp, fichier) = notes("un\n");
    let avant = Registre::default();
    let tour = |registre| Conversation {
        registre,
        dossier: temp.path(),
        id: "seule",
    };
    tour(&avant).lire("notes.txt").await.unwrap();
    fs::write(&fichier, "deux\n").unwrap();
    let relance = Registre::default();
    tour(&relance).modifier("deux", "trois").await.unwrap();
    assert_eq!(fs::read_to_string(&fichier).unwrap(), "trois\n");
}

#[tokio::test]
async fn change_pendant_que_l_accord_est_demande_rien_n_est_ecrase() {
    for (outil, arguments) in [
        (
            "edit",
            json!({"path": "notes.txt", "oldString": "un", "newString": "UN"}),
        ),
        ("write", json!({"path": "notes.txt", "content": "UN\n"})),
    ] {
        let (temp, fichier) = notes("un\n");
        let registre = Registre::default();
        let seule = Conversation {
            registre: &registre,
            dossier: temp.path(),
            id: "seule",
        };
        seule.lire("notes.txt").await.unwrap();
        let pendant = Pendant(Mutex::new(Some((fichier.clone(), "un\najouté\n"))));
        let refus = seule.pendant(outil, arguments, &pendant).await.unwrap_err();
        assert_eq!(refus, REFUS, "{outil}");
        assert_eq!(fs::read_to_string(&fichier).unwrap(), "un\najouté\n", "{outil}");
    }
}
