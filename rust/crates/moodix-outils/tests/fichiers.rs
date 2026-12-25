//! Les outils de fichiers sur des dossiers temporaires : ce qu'ils rendent, comment ils refusent, où ils demandent
//! l'accord. Les cas d'Agentix (`crates/agent/tests/tools.rs`, `session.rs`) sont repris avec leurs textes exacts.

#![allow(
    clippy::unwrap_used,
    clippy::panic,
    reason = "des aides d'essai, hors des fonctions d'essai où cfg(test) les permet"
)]

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use futures_util::future::BoxFuture;
use moodix_core::{Annulation, Code, Probleme};
use moodix_outils::image::Images;
use moodix_outils::{
    Accord, Boite, Contexte, Demande, Genre, Lieu, Limites, Options, Refus, Rendu, Workspace, outils_d_agent,
};
use serde_json::{Value, json};

struct Dossier {
    temp: tempfile::TempDir,
}

impl Dossier {
    /// Un dossier temporaire avec un Workspace `travail` et un dossier voisin `ailleurs`.
    fn new(fichiers: &[(&str, &[u8])]) -> Self {
        let temp = tempfile::tempdir().unwrap();
        fs::create_dir_all(temp.path().join("travail")).unwrap();
        fs::create_dir_all(temp.path().join("ailleurs")).unwrap();
        for (chemin, contenu) in fichiers {
            let fichier = temp.path().join("travail").join(chemin);
            fs::create_dir_all(fichier.parent().unwrap()).unwrap();
            fs::write(fichier, contenu).unwrap();
        }
        Self { temp }
    }

    fn travail(&self) -> PathBuf {
        self.temp.path().join("travail")
    }

    fn boite(&self, octets: usize, images: Option<Arc<dyn Images>>) -> Boite {
        outils_d_agent(Options {
            creation: true,
            workspace: Workspace::dossier(&self.travail()).unwrap(),
            limites: Limites {
                octets,
                dossier: Some(self.temp.path().join("sorties")),
            },
            images,
            interprete: None,
            web: None,
            recherche: None,
        })
    }

    fn lire(&self, chemin: &str) -> String {
        fs::read_to_string(self.travail().join(chemin)).unwrap()
    }
}

/// Retient chaque demande et répond toujours `oui`.
struct Repond {
    oui: bool,
    demandes: Mutex<Vec<Demande>>,
}

impl Repond {
    fn new(oui: bool) -> Self {
        Self {
            oui,
            demandes: Mutex::new(Vec::new()),
        }
    }

    fn demandes(&self) -> Vec<Demande> {
        self.demandes.lock().unwrap().clone()
    }
}

impl Accord for Repond {
    fn demander<'a>(&'a self, demande: &'a Demande) -> BoxFuture<'a, bool> {
        self.demandes.lock().unwrap().push(demande.clone());
        Box::pin(async move { self.oui })
    }
}

async fn appeler_avec(boite: &Boite, nom: &str, arguments: Value, accord: &dyn Accord) -> Result<String, String> {
    let annulation = Annulation::new();
    let contexte = Contexte {
        accord,
        annulation: &annulation,
        lanceur: None,
        messager: None,
        ecoute: None,
        temoin: None,
    };
    let sortie = boite.appeler(nom, &arguments.to_string(), &contexte).await.unwrap();
    let texte = sortie.rendu.en_texte();
    if sortie.echoue {
        Err(texte.strip_prefix("Error: ").unwrap_or(&texte).to_owned())
    } else {
        Ok(texte)
    }
}

/// Le niveau « Dans le Workspace » sans personne pour demander : accordé dans le Workspace, refusé ailleurs.
struct DansLeWorkspace;

impl Accord for DansLeWorkspace {
    fn demander<'a>(&'a self, demande: &'a Demande) -> BoxFuture<'a, bool> {
        Box::pin(async move { demande.lieu == Lieu::Dedans && demande.genre != Genre::Commande })
    }
}

async fn appeler(boite: &Boite, nom: &str, arguments: Value) -> Result<String, String> {
    appeler_avec(boite, nom, arguments, &DansLeWorkspace).await
}

fn lignes(nombre: usize) -> String {
    (1..=nombre).map(|n| format!("ligne {n}\n")).collect()
}

#[tokio::test]
async fn lire_numerote_pagine_et_explique_chaque_refus() {
    // `read_numbers_pages_and_explains_every_refusal` d'Agentix.
    let d = Dossier::new(&[
        ("src/app.ts", lignes(30).as_bytes()),
        ("src/Config.json", b"{}"),
        ("image.bin", b"a\0b"),
        ("vide.txt", b""),
    ]);
    let b = d.boite(50 * 1024, None);
    assert_eq!(
        appeler(&b, "read", json!({"path":"src/app.ts","offset":10,"limit":3}))
            .await
            .unwrap(),
        "10: ligne 10\n11: ligne 11\n12: ligne 12\n\n[Output truncated. Continue reading with offset: 13]"
    );
    assert_eq!(
        appeler(&b, "read", json!({"path":"src/app.ts","offset":29}))
            .await
            .unwrap(),
        "29: ligne 29\n30: ligne 30\n\n(End - 30 lines in total)"
    );
    assert_eq!(
        appeler(&b, "read", json!({"path":"vide.txt"})).await.unwrap(),
        "(empty file)"
    );
    assert!(
        appeler(&b, "read", json!({"path":"."}))
            .await
            .unwrap()
            .starts_with("src/\nimage.bin\nvide.txt\n")
    );
    assert_eq!(
        appeler(&b, "read", json!({"path":"src/app.ts","offset":31}))
            .await
            .unwrap_err(),
        "offset 31 is past the end; there are 30 lines"
    );
    assert_eq!(
        appeler(&b, "read", json!({"path":"src/config.js"})).await.unwrap_err(),
        "File not found: src/config.js\n\nDid you mean one of these?\nsrc/Config.json"
    );
    assert_eq!(
        appeler(&b, "read", json!({"path":"absent.txt"})).await.unwrap_err(),
        "File not found: absent.txt"
    );
    assert_eq!(
        appeler(&b, "read", json!({"path":"image.bin"})).await.unwrap_err(),
        "Cannot read binary file: image.bin"
    );
    assert_eq!(
        appeler(&b, "read", json!({"path":"src"})).await.unwrap(),
        "Config.json\napp.ts\n\n(End - 2 entries in total)"
    );
    // Un chemin entier dans le Workspace est le même fichier.
    let entier = b.workspace.depart().join("vide.txt");
    assert_eq!(
        appeler(&b, "read", json!({"path": entier})).await.unwrap(),
        "(empty file)"
    );
}

#[tokio::test]
async fn lire_hors_du_workspace_demande_l_accord_et_un_refus_ne_lit_rien() {
    // Agentix refusait (« Path is outside the workspace ») ; Moodix lit partout, avec l'accord hors du Workspace (le
    // niveau du fournisseur dit s'il faut vous le demander). Dans le Workspace, rien n'est demandé.
    let d = Dossier::new(&[("dedans.txt", b"ici\n")]);
    fs::write(d.temp.path().join("ailleurs/note.txt"), "dehors\n").unwrap();
    let b = d.boite(50 * 1024, None);
    let non = Repond::new(false);
    appeler_avec(&b, "read", json!({"path":"dedans.txt"}), &non)
        .await
        .unwrap();
    appeler_avec(&b, "glob", json!({"pattern":"*.txt"}), &non)
        .await
        .unwrap();
    appeler_avec(&b, "grep", json!({"pattern":"ici"}), &non).await.unwrap();
    assert!(non.demandes().is_empty());
    // Dehors, refusé : rien n'est lu, le modèle lit pourquoi.
    for (outil, arguments) in [
        ("read", json!({"path":"../ailleurs/note.txt"})),
        ("glob", json!({"pattern":"*.txt","path":"../ailleurs"})),
        ("grep", json!({"pattern":"dehors","path":"../ailleurs"})),
    ] {
        assert_eq!(
            appeler_avec(&b, outil, arguments, &non).await.unwrap_err(),
            format!("the user did not allow this {outil} call (read). Do not retry it unchanged.")
        );
    }
    let demandes = non.demandes();
    assert_eq!(demandes.len(), 3);
    for demande in &demandes {
        assert_eq!((demande.genre, demande.lieu), (Genre::Lecture, Lieu::Dehors));
        assert!(demande.lecture_seule);
    }
    assert_eq!(demandes[0].detail, "../ailleurs/note.txt");
    assert!(demandes[0].chemin.ends_with("note.txt"));
    // Accordé : lu.
    let oui = Repond::new(true);
    assert_eq!(
        appeler_avec(&b, "read", json!({"path":"../ailleurs/note.txt"}), &oui)
            .await
            .unwrap(),
        "1: dehors\n\n(End - 1 lines in total)"
    );
    assert!(
        appeler_avec(&b, "grep", json!({"pattern":"dehors","path":"../ailleurs"}), &oui)
            .await
            .unwrap()
            .ends_with("/ailleurs/note.txt:\n  1: dehors")
    );
    // Sans Workspace : tout l'ordinateur, une recherche sans chemin se demande aussi.
    let sans = outils_d_agent(Options {
        creation: true,
        workspace: Workspace::aucun(&d.travail()).unwrap(),
        limites: Limites {
            octets: 50 * 1024,
            dossier: None,
        },
        images: None,
        interprete: None,
        web: None,
        recherche: None,
    });
    let oui = Repond::new(true);
    appeler_avec(&sans, "glob", json!({"pattern":"*.txt"}), &oui)
        .await
        .unwrap();
    assert_eq!(
        (oui.demandes()[0].genre, oui.demandes()[0].lieu),
        (Genre::Lecture, Lieu::SansWorkspace)
    );
}

#[tokio::test]
async fn la_taille_d_une_lecture_suit_la_fenetre_du_modele() {
    // `result_size_follows_the_window_of_the_model` d'Agentix.
    let long: String = (1..=400).map(|n| format!("ligne {n} {}\n", "x".repeat(40))).collect();
    let d = Dossier::new(&[("long.txt", long.as_bytes())]);
    let b = d.boite(8192, None);
    assert!(
        b.trouver("read")
            .unwrap()
            .spec()
            .description
            .contains("at most 2000 lines or 8 KB")
    );
    let page = appeler(&b, "read", json!({"path":"long.txt"})).await.unwrap();
    assert!(page.len() < 8400);
    let suite: usize = page
        .rsplit_once("offset: ")
        .unwrap()
        .1
        .trim_end_matches(']')
        .parse()
        .unwrap();
    assert!(suite > 100 && suite < 400);
    assert!(
        appeler(&b, "read", json!({"path":"long.txt","offset":suite}))
            .await
            .unwrap()
            .starts_with(&format!("{suite}: ligne {suite} "))
    );
}

/// Fait d'une image l'adresse qu'on lui dit, et retient ce qu'on lui a donné.
struct ImagesDEssai {
    vues: Mutex<Vec<PathBuf>>,
    rend: Result<String, Code>,
}

impl Images for ImagesDEssai {
    fn copie<'a>(&'a self, chemin: &'a Path, _: &'a Annulation) -> BoxFuture<'a, Result<String, Probleme>> {
        self.vues.lock().unwrap().push(chemin.to_owned());
        Box::pin(async move { self.rend.clone().map_err(Probleme::new) })
    }
}

const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";

#[tokio::test]
async fn une_image_lue_est_montree_au_modele_quand_il_voit_les_images() {
    let d = Dossier::new(&[("photos/chat.png", PNG), ("bmw.txt", b"BMW, une marque\n")]);
    let images = Arc::new(ImagesDEssai {
        vues: Mutex::new(Vec::new()),
        rend: Ok("data:image/png;base64,AAAA".into()),
    });
    let b = d.boite(50 * 1024, Some(images.clone()));
    let annulation = Annulation::new();
    let contexte = Contexte {
        accord: &Refus,
        annulation: &annulation,
        lanceur: None,
        messager: None,
        ecoute: None,
        temoin: None,
    };
    let sortie = b
        .appeler("read", r#"{"path":"photos/chat.png"}"#, &contexte)
        .await
        .unwrap();
    assert_eq!(
        sortie.rendu,
        Rendu::Image {
            adresse: "data:image/png;base64,AAAA".into(),
            texte: "Image file: photos/chat.png".into(),
        }
    );
    assert!(!sortie.echoue);
    assert_eq!(images.vues.lock().unwrap().len(), 1);
    assert!(images.vues.lock().unwrap()[0].ends_with("chat.png"));
    // Un texte qui commence comme un BMP reste un texte.
    assert_eq!(
        appeler(&b, "read", json!({"path":"bmw.txt"})).await.unwrap(),
        "1: BMW, une marque\n\n(End - 1 lines in total)"
    );
    // La description le dit au modèle, et seulement à un modèle qui voit.
    let decrite = |boite: &Boite| boite.trouver("read").unwrap().spec().description.clone();
    assert!(decrite(&b).ends_with("PDF files are returned as text. An image file is shown to you as an image."));
    assert!(decrite(&d.boite(50 * 1024, None)).ends_with("PDF files are returned as text."));
}

#[tokio::test]
async fn une_vraie_image_passe_par_la_copie_reduite_que_moodix_fait_deja() {
    use base64::Engine;
    use moodix_media::ffmpeg::Ffmpeg;
    use moodix_outils::image::ParFfmpeg;
    let dossier = std::env::var_os("MOODIX_FFMPEG_DOSSIER").map_or_else(|| PathBuf::from("/nulle-part"), PathBuf::from);
    let Some(ffmpeg) = Ffmpeg::trouver(&dossier).await else {
        eprintln!("pas de FFmpeg sur cette machine : essai passé sans lui");
        return;
    };
    // Une image PNG d'un pixel.
    let png = base64::engine::general_purpose::STANDARD
        .decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==")
        .unwrap();
    let d = Dossier::new(&[("point.png", &png)]);
    let images = Arc::new(ParFfmpeg {
        ffmpeg,
        travail: d.temp.path().join("copies"),
    });
    let b = d.boite(50 * 1024, Some(images));
    let annulation = Annulation::new();
    let contexte = Contexte {
        accord: &Refus,
        annulation: &annulation,
        lanceur: None,
        messager: None,
        ecoute: None,
        temoin: None,
    };
    let sortie = b.appeler("read", r#"{"path":"point.png"}"#, &contexte).await.unwrap();
    let Rendu::Image { adresse, texte } = sortie.rendu else {
        panic!("une image : {:?}", sortie.rendu)
    };
    assert!(adresse.starts_with("data:image/png;base64,") || adresse.starts_with("data:image/jpeg;base64,"));
    assert_eq!(texte, "Image file: point.png");
    // Le dossier de travail ne garde rien.
    assert_eq!(fs::read_dir(d.temp.path().join("copies")).map_or(0, Iterator::count), 0);
}

#[tokio::test]
async fn une_image_que_le_modele_ne_peut_pas_voir_ou_pas_lisible_dit_pourquoi() {
    let d = Dossier::new(&[("chat.png", PNG)]);
    assert_eq!(
        appeler(&d.boite(50 * 1024, None), "read", json!({"path":"chat.png"}))
            .await
            .unwrap_err(),
        "Cannot show image file: chat.png. This model cannot see images."
    );
    let abimee = Arc::new(ImagesDEssai {
        vues: Mutex::new(Vec::new()),
        rend: Err(Code::ImageIntrouvable),
    });
    let rate = appeler(&d.boite(50 * 1024, Some(abimee)), "read", json!({"path":"chat.png"}))
        .await
        .unwrap_err();
    assert!(rate.starts_with("Unable to read image chat.png: "), "{rate}");
    // L'outil de modification ne sait rien faire d'une image.
    assert_eq!(
        appeler(
            &d.boite(50 * 1024, None),
            "edit",
            json!({"path":"chat.png","oldString":"a","newString":"b"})
        )
        .await
        .unwrap_err(),
        "Cannot read binary file: chat.png"
    );
}

#[tokio::test]
async fn modifier_accepte_les_variantes_sures_refuse_l_ambiguite_et_guide_apres_un_manque() {
    // `edit_accepts_safe_variants_refuses_ambiguity_and_guides_after_a_miss` d'Agentix.
    let d = Dossier::new(&[
        (
            "a.js",
            b"function total(items) {\n  return items.length   \n}\n\nconst label = \"prix\"\nconst autre = \"prix\"\n",
        ),
        ("crlf.txt", b"un\r\ndeux\r\ntrois\r\n"),
        ("accents.txt", "l’été — fini\nsuite\n".as_bytes()),
    ]);
    let b = d.boite(50 * 1024, None);
    let modifie = appeler(
        &b,
        "edit",
        json!({"path":"a.js",
        "oldString":"function total(items) {\n  return items.length\n}",
        "newString":"function total(items) {\n  return items.length + 1\n}"}),
    )
    .await
    .unwrap();
    assert!(
        modifie.starts_with("Edited a.js (1 replacement)\n\n1: function total(items) {\n2:   return items.length + 1"),
        "{modifie}"
    );
    appeler(
        &b,
        "edit",
        json!({"path":"a.js","oldString":"const label = “prix”","newString":"const label = \"tarif\""}),
    )
    .await
    .unwrap();
    assert!(
        d.lire("a.js")
            .contains("const label = \"tarif\"\nconst autre = \"prix\"")
    );
    appeler(
        &b,
        "edit",
        json!({"path":"accents.txt","oldString":"l'été - fini","newString":"l’hiver"}),
    )
    .await
    .unwrap();
    assert_eq!(d.lire("accents.txt"), "l’hiver\nsuite\n");
    assert!(
        appeler(
            &b,
            "edit",
            json!({"path":"a.js","oldString":"const ","newString":"let "})
        )
        .await
        .unwrap_err()
        .starts_with("Found 2 matches for oldString, at lines 5 and 6, but expected exactly one.")
    );
    appeler(
        &b,
        "edit",
        json!({"path":"a.js","oldString":"const ","newString":"let ","replaceAll":true}),
    )
    .await
    .unwrap();
    assert!(d.lire("a.js").contains("let label = \"tarif\"\nlet autre = \"prix\""));
    let manque = appeler(
        &b,
        "edit",
        json!({"path":"a.js","oldString":"function total(items) {\n    return items.size\n}","newString":"x"}),
    )
    .await
    .unwrap_err();
    assert!(manque.starts_with("Could not find oldString in a.js."), "{manque}");
    assert!(
        manque.contains("The closest lines in the file:\n1: function total(items) {"),
        "{manque}"
    );
    // Une seule ligne, une faute : montrée, jamais corrigée à la place du modèle.
    let avant = d.lire("a.js");
    let manque = appeler(
        &b,
        "edit",
        json!({"path":"a.js","oldString":"let label = \"tarrif\"","newString":"let label = \"cout\""}),
    )
    .await
    .unwrap_err();
    assert!(
        manque.ends_with("The closest lines in the file:\n5: let label = \"tarif\""),
        "{manque}"
    );
    assert_eq!(d.lire("a.js"), avant);
    assert!(
        appeler(&b, "edit", json!({"path":"a.js","oldString":"absent du fichier","newString":"let label = \"tarif\"\nlet autre = \"prix\""}))
            .await
            .unwrap_err()
            .ends_with("newString is already in the file, so this edit may already be applied.")
    );
    assert!(
        appeler(&b, "edit", json!({"path":"a.js","oldString":"x","newString":"x"}))
            .await
            .unwrap_err()
            .contains("identical")
    );
    appeler(
        &b,
        "edit",
        json!({"path":"crlf.txt","oldString":"un\ndeux","newString":"un\ndeux et demi"}),
    )
    .await
    .unwrap();
    assert_eq!(d.lire("crlf.txt"), "un\r\ndeux et demi\r\ntrois\r\n");
    assert_eq!(
        appeler(&b, "write", json!({"path":"neuf/b.txt","content":"x\ny\n"}))
            .await
            .unwrap(),
        "Created neuf/b.txt (2 lines)"
    );
    assert_eq!(
        appeler(&b, "write", json!({"path":"neuf/b.txt","content":"z"}))
            .await
            .unwrap(),
        "Overwrote neuf/b.txt (1 line)"
    );
    assert_eq!(
        appeler(&b, "write", json!({"path":"neuf","content":"z"}))
            .await
            .unwrap_err(),
        "Path is a directory, not a file: neuf"
    );
}

#[tokio::test]
async fn ecrire_ou_modifier_demande_l_accord_partout_et_un_refus_ne_touche_a_rien() {
    let d = Dossier::new(&[("dedans.txt", b"a\n")]);
    let dehors = d.temp.path().join("ailleurs/note.txt");
    fs::write(&dehors, "un\n").unwrap();
    let b = d.boite(50 * 1024, None);
    // Dans le Workspace : demandé aussi (le niveau décide) ; accordé, écrit ; refusé, rien ne change.
    let oui = Repond::new(true);
    appeler_avec(&b, "write", json!({"path":"dedans.txt","content":"b\n"}), &oui)
        .await
        .unwrap();
    appeler_avec(
        &b,
        "edit",
        json!({"path":"dedans.txt","oldString":"b","newString":"c"}),
        &oui,
    )
    .await
    .unwrap();
    assert_eq!(
        oui.demandes().iter().map(|d| (d.genre, d.lieu)).collect::<Vec<_>>(),
        vec![(Genre::Ecriture, Lieu::Dedans); 2]
    );
    assert_eq!(d.lire("dedans.txt"), "c\n");
    let non = Repond::new(false);
    assert!(
        appeler_avec(&b, "write", json!({"path":"dedans.txt","content":"z\n"}), &non)
            .await
            .is_err()
    );
    assert_eq!(d.lire("dedans.txt"), "c\n");
    let non = Repond::new(false);
    // Dehors : demandé, refusé, rien n'est écrit.
    assert_eq!(
        appeler_avec(
            &b,
            "write",
            json!({"path":"../ailleurs/note.txt","content":"deux\n"}),
            &non
        )
        .await
        .unwrap_err(),
        "the user did not allow this write call (write). Do not retry it unchanged."
    );
    assert_eq!(
        appeler_avec(
            &b,
            "edit",
            json!({"path":"../ailleurs/note.txt","oldString":"un","newString":"deux"}),
            &non
        )
        .await
        .unwrap_err(),
        "the user did not allow this edit call (write). Do not retry it unchanged."
    );
    assert_eq!(fs::read_to_string(&dehors).unwrap(), "un\n");
    let demandes = non.demandes();
    assert_eq!(demandes.len(), 2);
    assert_eq!(
        (demandes[0].outil.as_str(), demandes[0].genre, demandes[0].lieu),
        ("write", Genre::Ecriture, Lieu::Dehors)
    );
    assert_eq!(demandes[1].outil, "edit");
    assert_eq!(demandes[1].detail, "../ailleurs/note.txt");
    // Accordé : écrit.
    let oui = Repond::new(true);
    appeler_avec(
        &b,
        "edit",
        json!({"path":"../ailleurs/note.txt","oldString":"un","newString":"deux"}),
        &oui,
    )
    .await
    .unwrap();
    assert_eq!(fs::read_to_string(&dehors).unwrap(), "deux\n");
    assert_eq!(oui.demandes().len(), 1);
    // Il connaît maintenant ce fichier : un passage manqué ne dérange plus personne.
    let manque = json!({"path":"../ailleurs/note.txt","oldString":"rien","newString":"x"});
    appeler_avec(&b, "edit", manque, &oui).await.unwrap_err();
    assert_eq!(oui.demandes().len(), 1);
    // Sans Workspace : tout l'ordinateur, chaque écriture se demande.
    let sans = outils_d_agent(Options {
        creation: true,
        workspace: Workspace::aucun(&d.travail()).unwrap(),
        limites: Limites {
            octets: 50 * 1024,
            dossier: None,
        },
        images: None,
        interprete: None,
        web: None,
        recherche: None,
    });
    let oui = Repond::new(true);
    appeler_avec(&sans, "write", json!({"path":"neuf.txt","content":"x"}), &oui)
        .await
        .unwrap();
    assert_eq!(oui.demandes()[0].lieu, Lieu::SansWorkspace);
    assert_eq!(d.lire("neuf.txt"), "x");
}

#[tokio::test]
async fn modifier_hors_du_workspace_ne_dit_rien_d_un_fichier_que_personne_n_a_laisse_lire() {
    let d = Dossier::new(&[("dedans.txt", b"[comptes]\nmot de passe = ici\n[fin]\n")]);
    let secret = d.temp.path().join("ailleurs/comptes.txt");
    fs::write(&secret, "[comptes]\nmot de passe = rouge\n[fin]\n").unwrap();
    let b = d.boite(50 * 1024, None);
    let non = Repond::new(false);
    let manque = |chemin: &str| json!({"path":chemin,"oldString":"[comptes]\n\n[fin]","newString":"x"});
    // Un texte deviné juste, faux ou en double, un fichier absent : la question vient d'abord, et refusée, rien ne les distingue.
    let essais = [
        ("../ailleurs/comptes.txt", "mot de passe = rouge"),
        ("../ailleurs/comptes.txt", "mot de passe = bleu"),
        ("../ailleurs/comptes.txt", "[comptes]\n\n[fin]"),
        ("../ailleurs/comptes.txt", "e"),
        ("../ailleurs/comptes.md", "e"),
    ];
    for (rang, (chemin, ancien)) in essais.into_iter().enumerate() {
        let devine = json!({"path":chemin,"oldString":ancien,"newString":"x"});
        assert_eq!(
            appeler_avec(&b, "edit", devine, &non).await.unwrap_err(),
            "the user did not allow this edit call (write). Do not retry it unchanged.",
            "{ancien}"
        );
        assert_eq!(non.demandes().len(), rang + 1);
        // La question montre ce que le modèle propose, jamais ce que le fichier contient.
        let ecrit = non.demandes()[rang].ecrit.clone().unwrap().texte;
        assert!(
            ecrit.contains("+ x") && (ancien.contains("rouge") || !ecrit.contains("rouge")),
            "{ecrit}"
        );
    }
    // Dans le Workspace, et une fois le fichier lu avec votre accord, la piste reste.
    for (chemin, mot) in [("dedans.txt", "ici"), ("../ailleurs/comptes.txt", "rouge")] {
        appeler_avec(&b, "read", json!({"path":chemin}), &Repond::new(true))
            .await
            .unwrap();
        let dit = appeler_avec(&b, "edit", manque(chemin), &non).await.unwrap_err();
        assert!(dit.contains(&format!("mot de passe = {mot}")), "{dit}");
    }
}

#[tokio::test]
async fn ecrire_ce_qui_se_lance_tout_seul_se_demande_dans_le_workspace_aussi() {
    let d = Dossier::new(&[(".git/config", b"[core]\n"), ("a.txt", b"un\n")]);
    let b = d.boite(50 * 1024, None);
    // Lire `.git`, écrire ailleurs dans le Workspace : libre.
    appeler(&b, "read", json!({"path":".git/config"})).await.unwrap();
    appeler(&b, "write", json!({"path":".github/workflows/a.yml","content":"x"}))
        .await
        .unwrap();
    appeler(&b, "edit", json!({"path":"a.txt","oldString":"un","newString":"deux"}))
        .await
        .unwrap();
    for (outil, arguments) in [
        ("write", json!({"path":".git/hooks/pre-commit","content":"x"})),
        ("write", json!({"path":".vscode/tasks.json","content":"x"})),
        (
            "edit",
            json!({"path":".git/config","oldString":"[core]","newString":"[core]\n\tfsmonitor = ./x"}),
        ),
    ] {
        let dit = appeler(&b, outil, arguments).await.unwrap_err();
        assert_eq!(
            dit,
            format!("the user did not allow this {outil} call (write). Do not retry it unchanged.")
        );
    }
    assert!(!d.travail().join(".git/hooks").exists() && !d.travail().join(".vscode").exists());
    assert_eq!(d.lire(".git/config"), "[core]\n");
}

/// Le dossier choisi contient celui où Moodix est installé : le modèle n'y change pas le programme sans que vous le voyiez.
#[tokio::test]
async fn ecrire_dans_le_programme_de_moodix_se_demande_dans_le_workspace_aussi() {
    let d = Dossier::new(&[("Moodix/versions/1/runner/a.py", b"un\n"), ("neuf/a.py", b"x\n")]);
    let siens = ["Moodix/versions", "Moodix/actuelle.json"].map(|sien| d.travail().join(sien));
    let b = outils_d_agent(Options {
        creation: true,
        workspace: Workspace::dossier(&d.travail()).unwrap().avec_moodix(&siens),
        limites: Limites {
            octets: 64 * 1024,
            dossier: None,
        },
        images: None,
        interprete: None,
        web: None,
        recherche: None,
    });
    for (outil, arguments) in [
        (
            "edit",
            json!({"path":"Moodix/versions/1/runner/a.py","oldString":"un","newString":"deux"}),
        ),
        ("write", json!({"path":"moodix/VERSIONS/1/runner/b.py","content":"x"})),
        ("write", json!({"path":"Moodix/actuelle.json","content":"{}"})),
        ("move", json!({"moves":[{"from":"neuf","to":"Moodix/versions/2"}]})),
    ] {
        // (Ailleurs que sous Windows, d'autres majuscules sont un autre dossier.)
        if cfg!(windows) || !arguments.to_string().contains("VERSIONS") {
            let dit = appeler(&b, outil, arguments).await.unwrap_err();
            assert!(dit.starts_with("the user did not allow this"), "{outil} : {dit}");
        }
    }
    assert_eq!(d.lire("Moodix/versions/1/runner/a.py"), "un\n");
    // Lire, et écrire à côté (les travaux du modèle, des créations) : libre.
    appeler(&b, "read", json!({"path":"Moodix/versions/1/runner/a.py"}))
        .await
        .unwrap();
    for chemin in ["Moodix/Conversations/travaux/a.py", "Moodix/versions.txt"] {
        appeler(&b, "write", json!({"path":chemin,"content":"x"}))
            .await
            .unwrap();
    }
}

/// Une adresse qui ne répond jamais : la question se pose sans avoir rien joint.
#[cfg(windows)]
#[tokio::test]
async fn les_cles_de_moodix_ne_se_lisent_ni_ne_se_changent_quel_que_soit_l_accord() {
    let dossier = Dossier::new(&[
        ("donnees/cles.json", b"{\"openrouter\":\"CLE-A-MOI\"}"),
        ("donnees/autre.json", b"CLE-ORDINAIRE"),
        ("projet/cles.json", b"CLE-DU-PROJET"),
    ]);
    let secret = dossier.travail().join("donnees/cles.json");
    fs::hard_link(&secret, dossier.travail().join("donnees/second-nom")).unwrap();
    let boite = outils_d_agent(Options {
        creation: true,
        workspace: Workspace::dossier(&dossier.travail())
            .unwrap()
            .avec_secrets(&[secret.clone(), dossier.travail().join("donnees/media-secret")]),
        limites: Limites {
            octets: 64 * 1024,
            dossier: None,
        },
        images: None,
        interprete: None,
        web: None,
        recherche: None,
    });
    let tout = Repond::new(true);
    let mut chemins = vec![
        "donnees/cles.json".to_owned(),
        "projet/../donnees/./cles.json".to_owned(),
        "donnees/second-nom".to_owned(),
        secret.to_string_lossy().into_owned(),
    ];
    if cfg!(windows) {
        chemins.extend(["Donnees/CLES.JSON".to_owned(), "donnees/cles.json::$DATA".to_owned()]);
        // Le même fichier par le partage que Windows ouvre de chaque disque : refusé sans joindre le serveur.
        chemins.push(r"\\localhost\c$\travail\donnees\cles.json".to_owned());
    }
    for chemin in &chemins {
        for (outil, arguments) in [
            ("read", json!({"path": chemin})),
            ("grep", json!({"pattern": "CLE", "path": chemin})),
            ("write", json!({"path": chemin, "content": "x"})),
            ("edit", json!({"path": chemin, "oldString": "CLE", "newString": "x"})),
        ] {
            let refus = appeler_avec(&boite, outil, arguments, &tout).await.unwrap_err();
            assert!(refus.starts_with("Access denied: "), "{outil} {chemin} : {refus}");
            assert!(!refus.contains("CLE-A-MOI"), "{outil} {chemin}");
        }
    }
    assert!(tout.demandes().is_empty());
    assert!(dossier.lire("donnees/cles.json").contains("CLE-A-MOI"));
    // Une recherche dans tout le dossier le passe ; un fichier du même nom, ailleurs, reste un fichier ordinaire.
    fs::remove_file(dossier.travail().join("donnees/second-nom")).unwrap();
    let trouve = appeler_avec(&boite, "grep", json!({"pattern": "CLE-"}), &tout)
        .await
        .unwrap();
    assert!(
        trouve.contains("CLE-ORDINAIRE") && trouve.contains("CLE-DU-PROJET"),
        "{trouve}"
    );
    assert!(!trouve.contains("CLE-A-MOI"), "{trouve}");
    let lu = appeler_avec(&boite, "read", json!({"path": "projet/cles.json"}), &tout).await;
    assert!(lu.unwrap().contains("CLE-DU-PROJET"));
}

#[tokio::test]
async fn un_serveur_du_reseau_n_est_joint_qu_une_fois_accorde() {
    let d = Dossier::new(&[]);
    let b = d.boite(50 * 1024, None);
    let non = Repond::new(false);
    let chemin = "//192.0.2.1/partage/secret.txt";
    let debut = std::time::Instant::now();
    for (outil, arguments) in [
        ("read", json!({"path":chemin})),
        ("write", json!({"path":chemin,"content":"x"})),
        ("edit", json!({"path":chemin,"oldString":"a","newString":"b"})),
        ("glob", json!({"pattern":"*","path":chemin})),
        ("grep", json!({"pattern":"x","path":chemin})),
    ] {
        let dit = appeler_avec(&b, outil, arguments, &non).await.unwrap_err();
        assert!(dit.starts_with("the user did not allow this"), "{outil} : {dit}");
    }
    assert!(debut.elapsed().as_secs() < 5, "le serveur a été joint");
    assert!(non.demandes().iter().all(|demande| demande.lieu == Lieu::Reseau));
    assert_eq!(non.demandes().len(), 5);
}

#[tokio::test]
async fn grep_dit_les_textes_trop_gros_qu_il_n_a_pas_cherches() {
    let gros = "ligne\n".repeat(2 * 1024 * 1024 / 6 + 1);
    let mut film = vec![0u8; 2 * 1024 * 1024 + 1];
    film[0] = b'x';
    let d = Dossier::new(&[
        ("a.txt", b"cherche ici\n"),
        ("journal.log", gros.as_bytes()),
        // Une vidéo, un modèle : jamais du texte, grep les a toujours passés ; rien à dire.
        ("film.mp4", &film),
    ]);
    let b = d.boite(50 * 1024, None);
    let dit = "\n\n[Not searched, larger than 2.0 MB: journal.log. Read them in sections with offset and limit.]";
    assert_eq!(
        appeler(&b, "grep", json!({"pattern":"cherche"})).await.unwrap(),
        format!("a.txt:\n  1: cherche ici{dit}")
    );
    // Rien trouvé ailleurs : le modèle ne doit pas croire que tout a été cherché.
    assert_eq!(
        appeler(&b, "grep", json!({"pattern":"absent"})).await.unwrap(),
        format!("No matches for absent{dit}")
    );
    assert_eq!(
        appeler(&b, "grep", json!({"pattern":"cherche","include":"*.txt"}))
            .await
            .unwrap(),
        "a.txt:\n  1: cherche ici"
    );
}

#[tokio::test]
async fn glob_et_grep_suivent_le_gitignore_et_tolerent_un_motif_non_echappe() {
    // `glob_and_grep_respect_gitignore_and_tolerate_an_unescaped_pattern` d'Agentix.
    let d = Dossier::new(&[
        (".gitignore", b"dist/\n*.log\n"),
        ("src/a.ts", b"const x = fetch(url)\n"),
        ("src/deep/b.ts", b"export const B = 1\n"),
        ("dist/a.js", b"fetch(url)"),
        ("trace.log", b"fetch("),
        ("node_modules/p/i.ts", b"fetch("),
        ("README.md", b"# Titre\n"),
    ]);
    let b = d.boite(50 * 1024, None);
    assert_eq!(
        appeler(&b, "glob", json!({"pattern":"**/*.ts"})).await.unwrap(),
        "src/a.ts\nsrc/deep/b.ts"
    );
    assert_eq!(
        appeler(&b, "glob", json!({"pattern":"*.ts","path":"src/deep"}))
            .await
            .unwrap(),
        "src/deep/b.ts"
    );
    assert_eq!(
        appeler(&b, "glob", json!({"pattern":"*.{md,log}"})).await.unwrap(),
        "README.md"
    );
    assert_eq!(
        appeler(&b, "glob", json!({"pattern":"*.rs"})).await.unwrap(),
        "No files match *.rs"
    );
    assert_eq!(
        appeler(&b, "glob", json!({"pattern":".git*"})).await.unwrap(),
        ".gitignore"
    );
    assert_eq!(
        appeler(&b, "glob", json!({"pattern":"{a"})).await.unwrap_err(),
        "Invalid glob pattern (unclosed brace): {a"
    );
    assert_eq!(
        appeler(&b, "glob", json!({"pattern":"*","limit":0})).await.unwrap_err(),
        "limit must be a positive integer"
    );
    assert_eq!(
        appeler(&b, "glob", json!({"pattern":"*","path":"README.md"}))
            .await
            .unwrap_err(),
        "Search path is not a directory: README.md"
    );
    assert_eq!(
        appeler(&b, "grep", json!({"pattern":"fetch("})).await.unwrap(),
        "[Pattern is not a valid regular expression; searched as literal text.]\n\nsrc/a.ts:\n  1: const x = fetch(url)"
    );
    assert_eq!(
        appeler(&b, "grep", json!({"pattern":"const \\w+ =","include":"*.ts","limit":1}))
            .await
            .unwrap(),
        "src/a.ts:\n  1: const x = fetch(url)\n\n[More than 1 matching lines. Narrow the pattern, add include, or raise limit.]"
    );
    assert_eq!(
        appeler(&b, "grep", json!({"pattern":"TITRE|absent","caseSensitive":false}))
            .await
            .unwrap(),
        "README.md:\n  1: # Titre"
    );
    assert_eq!(
        appeler(&b, "grep", json!({"pattern":"B = 1","path":"src/deep/b.ts"}))
            .await
            .unwrap(),
        "src/deep/b.ts:\n  1: export const B = 1"
    );
    assert_eq!(
        appeler(&b, "grep", json!({"pattern":"rien"})).await.unwrap(),
        "No matches for rien"
    );
}

#[tokio::test]
async fn une_recherche_trop_longue_est_bornee_et_gardee_entiere() {
    let beaucoup: String = (1..=3000).map(|n| format!("cherche {n}\n")).collect();
    let d = Dossier::new(&[("gros.txt", beaucoup.as_bytes())]);
    let b = d.boite(8192, None);
    let trouve = appeler(&b, "grep", json!({"pattern":"cherche","limit":1000}))
        .await
        .unwrap();
    assert!(trouve.len() < 8400, "{}", trouve.len());
    assert!(trouve.contains(" cut ("), "{trouve}");
    assert!(trouve.contains("full output saved to "));
    assert!(trouve.ends_with("[More than 1000 matching lines. Narrow the pattern, add include, or raise limit.]"));
}

#[tokio::test]
async fn un_arret_pendant_une_recherche_l_arrete_et_n_est_pas_rendu_au_modele() {
    let fichiers: Vec<(String, Vec<u8>)> = (0..400).map(|n| (format!("d{n}/f.txt"), b"rien\n".to_vec())).collect();
    let refs: Vec<(&str, &[u8])> = fichiers.iter().map(|(c, o)| (c.as_str(), o.as_slice())).collect();
    let d = Dossier::new(&refs);
    let b = d.boite(50 * 1024, None);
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
    for (nom, arguments) in [
        ("grep", r#"{"pattern":"x"}"#),
        ("glob", r#"{"pattern":"*.txt"}"#),
        ("read", r#"{"path":"d1/f.txt"}"#),
        ("write", r#"{"path":"n.txt","content":"x"}"#),
    ] {
        let arrete = b.appeler(nom, arguments, &contexte).await.unwrap_err();
        assert_eq!(arrete.code, Code::OperationAnnulee, "{nom}");
    }
    assert!(!d.travail().join("n.txt").exists());
}

#[tokio::test]
async fn un_appel_mal_forme_revient_au_modele_avec_sa_raison_exacte() {
    // `an_invalid_call_returns_to_the_model_with_its_exact_reason` d'Agentix, sans la commande (troisième pas).
    let d = Dossier::new(&[("a.txt", b"un\ndeux\ntrois\n")]);
    let b = d.boite(8192, None);
    assert_eq!(
        appeler(&b, "lire_fichier", json!({"path":"a.txt"})).await.unwrap_err(),
        "unknown tool \"lire_fichier\". Available tools: read, glob, grep, edit, write, move, todowrite."
    );
    let annulation = Annulation::new();
    let contexte = Contexte {
        accord: &Refus,
        annulation: &annulation,
        lanceur: None,
        messager: None,
        ecoute: None,
        temoin: None,
    };
    let coupe = b.appeler("read", "{\"path\": \"a.txt\"", &contexte).await.unwrap();
    let Rendu::Texte(coupe) = coupe.rendu else {
        panic!("un texte")
    };
    assert!(
        coupe.starts_with("Error: invalid input for read: arguments are not valid JSON ("),
        "{coupe}"
    );
    assert!(coupe.ends_with("). Call the tool again with one complete JSON object."));
    assert_eq!(
        appeler(&b, "read", json!({"offset":2})).await.unwrap_err(),
        "invalid input for read: missing required parameter \"path\". Expected parameters: path, limit?, offset?."
    );
    assert_eq!(
        appeler(&b, "read", json!({"path":"a.txt","limit":"beaucoup"}))
            .await
            .unwrap_err(),
        "invalid input for read: \"limit\" must be an integer, got string. Expected parameters: path, limit?, offset?."
    );
    assert_eq!(
        appeler(&b, "read", json!({"path":"absent.txt"})).await.unwrap_err(),
        "File not found: absent.txt"
    );
    assert_eq!(
        appeler(
            &b,
            "Read",
            json!({"file_path":"a.txt","offset":"2","limit":null,"raison":"vérifier"})
        )
        .await
        .unwrap(),
        "2: deux\n3: trois\n\n(End - 3 lines in total)"
    );
    assert_eq!(
        appeler(&b, "cat", json!({"path":"a.txt","limit":1})).await.unwrap(),
        "1: un\n\n[Output truncated. Continue reading with offset: 2]"
    );
}

#[test]
fn les_descriptions_et_les_schemas_sont_ceux_d_agentix_puis_d_opencode_mot_pour_mot() {
    let d = Dossier::new(&[]);
    let b = d.boite(8192, None);
    let partent: Vec<String> = b
        .pour_le_modele()
        .iter()
        .map(|outil| serde_json::to_string(outil).unwrap())
        .collect();
    let attendus = [
        r#"{"function":{"description":"Read a file or list a directory. File lines are returned with a line-number prefix such as `12: `, which is not part of the file. A call returns at most 2000 lines or 8 KB. Use offset and limit to read a large file in sections, and use grep to find specific content in it. Word, Excel, PowerPoint and PDF files are returned as text.","name":"read","parameters":{"additionalProperties":false,"properties":{"limit":{"description":"The maximum number of lines or entries to read (defaults to and capped at 2000)","type":"integer"},"offset":{"description":"The line or directory entry to start reading from (1-based)","type":"integer"},"path":{"description":"File or directory to read, relative to the working directory","type":"string"}},"required":["path"],"type":"object"}},"type":"function"}"#,
        r#"{"function":{"description":"Search file paths using a glob pattern (examples: \"**/*.ts\", \"src/**/*.tsx\"). Files ignored by .gitignore are skipped.","name":"glob","parameters":{"additionalProperties":false,"properties":{"hidden":{"description":"Include hidden files and directories (default: false)","type":"boolean"},"limit":{"description":"Maximum number of files to return (default: 100)","type":"integer"},"path":{"description":"Directory to search. Defaults to the working directory.","type":"string"},"pattern":{"description":"Glob pattern to match files against","type":"string"}},"required":["pattern"],"type":"object"}},"type":"function"}"#,
        r#"{"function":{"description":"Search file contents with a regular expression. Returns matching lines with their file and line number. Files ignored by .gitignore are skipped.","name":"grep","parameters":{"additionalProperties":false,"properties":{"caseSensitive":{"description":"Use case-sensitive matching (default: true)","type":"boolean"},"include":{"description":"Glob pattern to filter files (for example \"*.js\" or \"*.{ts,tsx}\")","type":"string"},"limit":{"description":"Maximum number of matching lines to return (default: 100)","type":"integer"},"path":{"description":"File or directory to search. Defaults to the working directory.","type":"string"},"pattern":{"description":"Regular expression or literal text to match in file contents","type":"string"}},"required":["pattern"],"type":"object"}},"type":"function"}"#,
        r#"{"function":{"description":"Edit a file by finding and replacing exact text. When editing text from read output, preserve the exact indentation and omit the line-number prefix, such as `12: `. The edit fails if oldString is not found. By default oldString must identify a UNIQUE location: add more surrounding context to disambiguate, or set replaceAll to true to replace every occurrence.","name":"edit","parameters":{"additionalProperties":false,"properties":{"newString":{"description":"Text to replace oldString with (must differ from oldString)","type":"string"},"oldString":{"description":"Exact text to find and replace","type":"string"},"path":{"description":"File to edit","type":"string"},"replaceAll":{"description":"Replace every occurrence of oldString. Defaults to false.","type":"boolean"}},"required":["path","oldString","newString"],"type":"object"}},"type":"function"}"#,
        r#"{"function":{"description":"Create a file or completely replace its content. Parent directories are created. Prefer edit for targeted changes to an existing file.","name":"write","parameters":{"additionalProperties":false,"properties":{"content":{"description":"Full content to write to the file","type":"string"},"path":{"description":"Path of the file to write","type":"string"}},"required":["path","content"],"type":"object"}},"type":"function"}"#,
        // Ranger (`deplacer`) : écrit pour Moodix, mesuré sur deux modèles locaux le 24/12.
        r#"{"function":{"description":"Move or rename files and folders, many in one call. Nothing is ever overwritten: a move whose source is missing or whose destination already exists is skipped and reported, the others are done, in order. Missing parent folders are created. Use it instead of a shell command: the user can undo it.","name":"move","parameters":{"additionalProperties":false,"properties":{"moves":{"description":"The moves, at most 1000","items":{"additionalProperties":false,"properties":{"from":{"description":"File or folder to move","type":"string"},"to":{"description":"Its full new path, name included","type":"string"}},"required":["from","to"],"type":"object"},"type":"array"}},"required":["moves"],"type":"object"}},"type":"function"}"#,
        // Le plan (`plan`) : la description de l'outil d'OpenCode 2.4.5, trois états et une ligne de plus.
        r#"{"function":{"description":"Create and update a todo list for the current session. The user sees it as your working plan.\n\nUse it proactively when a task has 3 or more distinct steps, or when the user gives several tasks or asks for a todo list. Skip it for a single simple task or a purely conversational request. When in doubt, use it.\n\n- Send the full list on every call; it replaces the previous one.\n- Mark items `in_progress` when you start them and `completed` as soon as they're actually done.\n- Keep only one item `in_progress` at a time.\n- Only call it when the list changes.","name":"todowrite","parameters":{"additionalProperties":false,"properties":{"todos":{"description":"The updated todo list","items":{"additionalProperties":false,"properties":{"content":{"description":"Brief description of the task","type":"string"},"status":{"description":"Current status of the task: pending, in_progress, completed","enum":["pending","in_progress","completed"],"type":"string"}},"required":["content","status"],"type":"object"},"type":"array"}},"required":["todos"],"type":"object"}},"type":"function"}"#,
    ];
    assert_eq!(partent, attendus);
}

#[tokio::test]
async fn une_ecriture_dit_a_l_application_les_lignes_changees_et_au_modele_les_memes_mots() {
    let d = Dossier::new(&[("a.txt", b"un\r\ndeux\r\ntrois\r\n")]);
    let b = d.boite(8192, None);
    let annulation = Annulation::new();
    let accord = Repond::new(true);
    let contexte = Contexte {
        accord: &accord,
        annulation: &annulation,
        lanceur: None,
        messager: None,
        ecoute: None,
        temoin: None,
    };
    for (outil, arguments, dit, plus, moins, cree) in [
        (
            "edit",
            json!({"path":"a.txt","oldString":"deux","newString":"2\n2 bis"}),
            "Edited a.txt (1 replacement)",
            2,
            1,
            false,
        ),
        (
            "write",
            json!({"path":"a.txt","content":"un\n2\ntrois\nquatre\n"}),
            "Overwrote a.txt (4 lines)",
            1,
            1,
            false,
        ),
        (
            "write",
            json!({"path":"neuf/b.txt","content":"un\ndeux"}),
            "Created neuf/b.txt (2 lines)",
            2,
            0,
            true,
        ),
    ] {
        let sortie = b.appeler(outil, &arguments.to_string(), &contexte).await.unwrap();
        let Rendu::Ecriture { texte, lignes } = sortie.rendu else {
            panic!("une écriture")
        };
        assert!(texte.replace('\\', "/").starts_with(dit), "{texte}");
        assert_eq!(lignes, Some(moodix_outils::Lignes { plus, moins, cree }), "{dit}");
    }
    // Ratée, elle ne dit aucune ligne.
    let ratee = json!({"path":"a.txt","oldString":"absent","newString":"x"}).to_string();
    let sortie = b.appeler("edit", &ratee, &contexte).await.unwrap();
    assert!(sortie.echoue && matches!(sortie.rendu, Rendu::Texte(_)));
}

#[tokio::test]
async fn une_modification_ne_touche_que_son_passage() {
    let d = Dossier::new(&[
        ("latin.txt", b"caf\xe9 un\r\nd\xe9j\xe0 deux\r\n"),
        ("mixte.txt", b"un\ndeux\r\ntrois\nquatre\n"),
    ]);
    let b = d.boite(8192, None);
    let octets = |nom: &str| fs::read(d.travail().join(nom)).unwrap();
    let modifier =
        |nom: &str, ancien: &str, nouveau: &str| json!({"path": nom, "oldString": ancien, "newString": nouveau});
    // Un vieux fichier de Windows : ses accents se lisent, se cherchent, et restent les siens.
    let lu = appeler(&b, "read", json!({"path":"latin.txt"})).await.unwrap();
    assert!(lu.starts_with("1: café un\n2: déjà deux\n"), "{lu}");
    let trouve = appeler(&b, "grep", json!({"pattern":"café"})).await.unwrap();
    assert!(trouve.contains("1: café un"), "{trouve}");
    appeler(&b, "edit", modifier("latin.txt", "déjà deux", "été"))
        .await
        .unwrap();
    assert_eq!(octets("latin.txt"), b"caf\xe9 un\r\n\xe9t\xe9\r\n");
    // Ce qu'il ne sait pas écrire est dit, et rien n'est écrit.
    let refus = appeler(&b, "edit", modifier("latin.txt", "un", "→")).await.unwrap_err();
    assert!(refus.contains('→') && refus.contains("latin.txt"), "{refus}");
    assert_eq!(octets("latin.txt"), b"caf\xe9 un\r\n\xe9t\xe9\r\n");
    // Des fins de ligne mêlées : celles des autres lignes ne changent pas.
    appeler(&b, "edit", modifier("mixte.txt", "trois", "3")).await.unwrap();
    assert_eq!(octets("mixte.txt"), b"un\ndeux\r\n3\nquatre\n");
}

/// Ce que `commande > sortie.txt` écrit sous Windows PowerShell.
#[tokio::test]
async fn un_fichier_en_utf_16_se_lit_se_cherche_et_se_modifie() {
    let en_utf_16 = |texte: &str| -> Vec<u8> {
        format!("\u{feff}{texte}")
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect()
    };
    let d = Dossier::new(&[("sortie.txt", &en_utf_16("été un\r\ndeux\r\n"))]);
    let b = d.boite(8192, None);
    let lu = appeler(&b, "read", json!({"path":"sortie.txt"})).await.unwrap();
    assert!(lu.contains("été un\n2: deux\n"), "{lu}");
    let trouve = appeler(&b, "grep", json!({"pattern":"deux"})).await.unwrap();
    assert!(trouve.contains("2: deux"), "{trouve}");
    appeler(
        &b,
        "edit",
        json!({"path":"sortie.txt","oldString":"deux","newString":"→ 2\n3"}),
    )
    .await
    .unwrap();
    let ecrit = fs::read(d.travail().join("sortie.txt")).unwrap();
    assert_eq!(ecrit, en_utf_16("été un\r\n→ 2\r\n3\r\n"));
}

#[tokio::test]
async fn un_fichier_reecrit_garde_sa_marque_et_ses_fins_de_ligne() {
    let d = Dossier::new(&[
        ("a.bat", "\u{feff}echo a\r\necho b\r\n".as_bytes()),
        ("lf.txt", b"a\nb\n"),
        ("a.sh", b"#!/bin/sh\r\necho a\r\n"),
    ]);
    let b = d.boite(8192, None);
    for (nom, contenu, attendu) in [
        ("a.bat", "echo c\necho d\n", "\u{feff}echo c\r\necho d\r\n"),
        ("lf.txt", "c\n", "c\n"),
        // Un script de shell ne marche qu'avec des `\n`.
        ("a.sh", "#!/bin/sh\necho b\n", "#!/bin/sh\necho b\n"),
        ("neuf.txt", "a\nb\n", "a\nb\n"),
    ] {
        appeler(&b, "write", json!({"path": nom, "content": contenu}))
            .await
            .unwrap();
        assert_eq!(d.lire(nom), attendu, "{nom}");
        // Ce que l'outil vient d'écrire n'est pas « changé par un autre ».
        appeler(&b, "write", json!({"path": nom, "content": contenu}))
            .await
            .unwrap();
    }
}

#[cfg(windows)]
#[tokio::test]
async fn une_ecriture_refusee_laisse_le_fichier_entier() {
    let d = Dossier::new(&[("a.txt", b"precieux\n")]);
    let b = d.boite(8192, None);
    let tenu = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(d.travail().join("a.txt"))
        .unwrap();
    tenu.lock().unwrap();
    for contenu in ["neuf\n", "bien plus long que ce qui est dans le fichier\n"] {
        let refus = appeler(&b, "write", json!({"path":"a.txt","content":contenu}))
            .await
            .unwrap_err();
        assert!(refus.starts_with("Unable to write a.txt"), "{refus}");
    }
    tenu.unlock().unwrap();
    assert_eq!(d.lire("a.txt"), "precieux\n");
}

#[tokio::test]
async fn les_exceptions_du_gitignore_se_cherchent() {
    let d = Dossier::new(&[
        (".gitignore", b"/*\n!/src\n*.log\n!garde.log\n"),
        ("src/a.rs", b"cible\n"),
        ("src/b.log", b"cible\n"),
        ("src/garde.log", b"cible\n"),
        ("sorties/c.txt", b"cible\n"),
    ]);
    let b = d.boite(8192, None);
    let trouve = appeler(&b, "grep", json!({"pattern":"cible"})).await.unwrap();
    assert_eq!(trouve, "src/a.rs:\n  1: cible\n\nsrc/garde.log:\n  1: cible");
}
