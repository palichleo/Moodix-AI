//! Les essais de la reprise en ajout : un ancien dossier repris dans une base qui a déjà ses fiches.

use std::fs;
use std::path::{Path, PathBuf};

use axolithe_core::chemins::Dossiers;
use axolithe_core::coffre::{CoffreEnMemoire, NomDeCle};
use serde_json::{Value, json};

use super::*;
use crate::reprise::reprendre;

const DEJA: &str = "11111111-0000-4000-8000-0000000000a1";
const NEUVE: &str = "11111111-0000-4000-8000-0000000000a2";
const PRISE_DEJA: &str = "33333333-0000-4000-8000-0000000000a1";
const PRISE_NEUVE: &str = "33333333-0000-4000-8000-0000000000a2";

fn ecrire(chemin: &Path, contenu: &[u8]) {
    fs::create_dir_all(chemin.parent().unwrap()).unwrap();
    fs::write(chemin, contenu).unwrap();
}

fn conversation(dossier: &Path, id: &str, mot: &str) {
    let fiche = json!({
        "version": 1, "id": id, "title": mot, "projectId": "inbox", "createdAt": "2026-11-01T10:00:00.000Z",
        "updatedAt": "2026-11-02T10:00:00.000Z", "incomplete": false, "revision": 1,
        "messages": [{ "role": "user", "content": mot }],
    });
    ecrire(
        &dossier.join("history").join(id).join("conversation.json"),
        fiche.to_string().as_bytes(),
    );
}

fn prise(dossier: &Path, conversation: &str, id: &str, prompt: &str, numero: u64, fichier: &str) {
    let fiche = json!({
        "version": 1, "mediaType": "image", "id": id, "conversationId": conversation, "workflowId": "krea-2",
        "workflowName": "Krea 2", "prompt": prompt, "parameters": { "seed": 1 }, "provider": "native",
        "createdAt": "2026-11-01T10:05:00.000Z",
        "outputs": [{ "source": { "filename": fichier, "subfolder": "image", "type": "output" }, "take": numero }],
    });
    let chemin = dossier
        .join("history")
        .join(conversation)
        .join("generated")
        .join(id)
        .join("manifest.json");
    ecrire(&chemin, fiche.to_string().as_bytes());
    ecrire(&dossier.join("output").join("image").join(fichier), prompt.as_bytes());
}

fn registre(dossier: &Path, ids: &[&str]) {
    let lignes: Vec<Value> = ids
        .iter()
        .map(|id| {
            json!({ "id": id, "at": "2026-12-01T10:00:00.000Z", "account": "runware", "model": "cloud:essai",
                "modelName": "Essai", "estimate": 0.1, "cost": 0.1, "state": "done" })
        })
        .collect();
    ecrire(
        &dossier.join("cloud-spending.json"),
        json!({ "version": 1, "entries": lignes }).to_string().as_bytes(),
    );
}

/// Une base déjà vivante (reprise d'un premier dossier), puis un second dossier qui redit une partie de ses fiches
/// autrement.
fn deux_dossiers(racine: &Path) -> (Dossiers, Base, PathBuf, CoffreEnMemoire) {
    let premier = racine.join("premier");
    ecrire(&premier.join("config.json"), br#"{"contextSize":8192}"#);
    conversation(&premier, DEJA, "première");
    prise(&premier, DEJA, PRISE_DEJA, "un renard", 40, "renard.png");
    registre(&premier, &["a"]);
    ecrire(&premier.join("cloud-keys.json"), br#"{"runware":"cle-premiere"}"#);
    let cible = Dossiers::depuis(racine.join("donnees"), None, PathBuf::new());
    let coffre = CoffreEnMemoire::default();
    reprendre(&premier, &cible, &coffre).unwrap();
    let base = Base::ouvrir(&cible.base()).unwrap();
    let second = racine.join("second");
    ecrire(&second.join("config.json"), br#"{"contextSize":4096}"#);
    conversation(&second, DEJA, "remplacée ?");
    conversation(&second, NEUVE, "neuve");
    prise(&second, DEJA, PRISE_DEJA, "un loup", 41, "renard.png");
    prise(&second, NEUVE, PRISE_NEUVE, "un ours", 12, "ours.png");
    registre(&second, &["a", "b"]);
    ecrire(&second.join("cloud-keys.json"), br#"{"runware":"cle-seconde"}"#);
    (cible, base, second, coffre)
}

fn texte(base: &Base, sql: &str) -> String {
    base.tenir()
        .query_row(sql, [], |ligne| ligne.get::<_, String>(0))
        .unwrap()
}

fn nombre(base: &Base, sql: &str) -> i64 {
    base.tenir().query_row(sql, [], |ligne| ligne.get::<_, i64>(0)).unwrap()
}

#[test]
fn chaque_table_de_la_base_a_son_passage() {
    let racine = tempfile::tempdir().unwrap();
    let base = Base::ouvrir(&racine.path().join("b.sqlite")).unwrap();
    let mut requete = base
        .tenir()
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .unwrap()
        .query_map([], |ligne| ligne.get::<_, String>(0))
        .unwrap()
        .collect::<rusqlite::Result<Vec<_>>>()
        .unwrap();
    requete.sort();
    let mut connues: Vec<String> = TABLES.iter().map(|(table, _)| (*table).to_string()).collect();
    connues.sort();
    assert_eq!(requete, connues);
}

#[test]
fn rien_de_ce_qui_est_deja_la_n_est_remplace() {
    let racine = tempfile::tempdir().unwrap();
    let (cible, base, second, coffre) = deux_dossiers(racine.path());
    let rapport = reprendre_en_ajout(&second, &base, &cible, &coffre).unwrap();
    // Le réglage, la conversation et ses messages, la création et son fichier, la ligne du registre, la clé.
    assert!(texte(&base, "SELECT json FROM reglages WHERE cle = 'config'").contains("8192"));
    assert_eq!(
        texte(&base, &format!("SELECT titre FROM conversations WHERE id = '{DEJA}'")),
        "première"
    );
    assert_eq!(
        nombre(
            &base,
            &format!("SELECT COUNT(*) FROM messages WHERE conversation = '{DEJA}'")
        ),
        1
    );
    assert!(
        texte(
            &base,
            &format!("SELECT json FROM messages WHERE conversation = '{DEJA}'")
        )
        .contains("première")
    );
    assert_eq!(
        texte(
            &base,
            &format!("SELECT prompt FROM creations WHERE id = '{PRISE_DEJA}'")
        ),
        "un renard"
    );
    assert_eq!(
        nombre(
            &base,
            &format!("SELECT prise FROM sorties WHERE creation = '{PRISE_DEJA}'")
        ),
        40
    );
    assert_eq!(
        fs::read(cible.sorties.join("image").join("renard.png")).unwrap(),
        b"un renard"
    );
    assert_eq!(coffre.lire(NomDeCle::Runware).unwrap().as_deref(), Some("cle-premiere"));
    // Ce qui est neuf est ajouté, avec ses lignes.
    assert_eq!(
        texte(&base, &format!("SELECT titre FROM conversations WHERE id = '{NEUVE}'")),
        "neuve"
    );
    assert_eq!(
        nombre(
            &base,
            &format!("SELECT COUNT(*) FROM messages WHERE conversation = '{NEUVE}'")
        ),
        1
    );
    assert_eq!(
        nombre(
            &base,
            &format!("SELECT prise FROM sorties WHERE creation = '{PRISE_NEUVE}'")
        ),
        12
    );
    assert_eq!(
        fs::read(cible.sorties.join("image").join("ours.png")).unwrap(),
        b"un ours"
    );
    assert_eq!(nombre(&base, "SELECT COUNT(*) FROM depenses_cloud"), 2);
    assert_eq!(nombre(&base, "SELECT COUNT(*) FROM reprises"), 2);
    assert!(rapport.json().to_string().contains("deja-la"));
    // Le compteur de « inbox » : remonté au plus grand numéro du dossier (41, même d'une prise non ajoutée), jamais
    // redescendu à 12.
    assert_eq!(
        nombre(&base, "SELECT dernier FROM compteurs_prises WHERE projet = 'inbox'"),
        41
    );
    // Aucune table de passage ni base reprise laissée derrière.
    assert_eq!(nombre(&base, "SELECT COUNT(*) FROM temp.sqlite_master"), 0);
    assert_eq!(fs::read_dir(cible.donnees.join("tmp")).unwrap().count(), 0);
}

#[test]
fn un_compteur_plus_haut_est_remonte_et_la_meme_reprise_ne_double_rien() {
    let racine = tempfile::tempdir().unwrap();
    let (cible, base, second, coffre) = deux_dossiers(racine.path());
    prise(
        &second,
        NEUVE,
        "33333333-0000-4000-8000-0000000000a3",
        "un lynx",
        57,
        "lynx.png",
    );
    reprendre_en_ajout(&second, &base, &cible, &coffre).unwrap();
    assert_eq!(
        nombre(&base, "SELECT dernier FROM compteurs_prises WHERE projet = 'inbox'"),
        57
    );
    reprendre_en_ajout(&second, &base, &cible, &coffre).unwrap();
    assert_eq!(nombre(&base, "SELECT COUNT(*) FROM creations"), 3);
    assert_eq!(nombre(&base, "SELECT COUNT(*) FROM sorties"), 3);
    assert_eq!(nombre(&base, "SELECT COUNT(*) FROM conversations"), 2);
    assert_eq!(
        nombre(
            &base,
            &format!("SELECT COUNT(*) FROM messages WHERE conversation = '{NEUVE}'")
        ),
        1
    );
}

#[test]
fn un_dossier_qui_n_est_pas_d_axolithe_est_refuse() {
    let racine = tempfile::tempdir().unwrap();
    let (cible, base, _, coffre) = deux_dossiers(racine.path());
    let vide = racine.path().join("vide");
    fs::create_dir_all(&vide).unwrap();
    let refus = reprendre_en_ajout(&vide, &base, &cible, &coffre).unwrap_err();
    assert_eq!(refus.code, Code::RepriseSourceIntrouvable);
}
