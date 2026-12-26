//! Les essais de la reprise : un ancien dossier fabriqué (conversations saines, abîmées, jamais enregistrées, à la
//! corbeille ; prises, corbeille des prises, compteurs ; réglages et journal) repris dans une base neuve.

use std::collections::BTreeMap;
use std::fs;

use axolithe_core::coffre::{CoffreEnMemoire, NomDeCle};
use serde_json::json;

use super::*;
use crate::prises::Session;
use crate::{conversations, prises};

const SAINE: &str = "11111111-0000-4000-8000-000000000001";
const ABIMEE: &str = "11111111-0000-4000-8000-000000000002";
const PERDUE: &str = "11111111-0000-4000-8000-000000000003";
const JAMAIS: &str = "11111111-0000-4000-8000-000000000004";
const JETEE: &str = "11111111-0000-4000-8000-000000000005";
const PROJET: &str = "22222222-0000-4000-8000-000000000001";
const RUN: &str = "33333333-0000-4000-8000-000000000001";
const ENTIER: &str = "33333333-0000-4000-8000-000000000002";
const LOT: &str = "44444444-0000-4000-8000-000000000001";

fn ecrire(chemin: &Path, contenu: &[u8]) {
    fs::create_dir_all(chemin.parent().unwrap()).unwrap();
    fs::write(chemin, contenu).unwrap();
}

fn fiche(id: &str, titre: &str, projet: &str, messages: Value) -> Vec<u8> {
    serde_json::to_vec_pretty(&json!({
        "version": 1, "id": id, "title": titre, "projectId": projet, "createdAt": "2026-11-01T10:00:00.000Z",
        "updatedAt": "2026-11-02T10:00:00.000Z", "incomplete": false, "revision": 4, "messages": messages,
    }))
    .unwrap()
}

fn sortie(nom: &str, prise: Option<u64>) -> Value {
    let mut sortie = json!({ "source": { "filename": nom, "subfolder": "image", "type": "output" } });
    if let Some(prise) = prise {
        sortie["take"] = json!(prise);
    }
    sortie
}

fn manifeste(id: &str, conversation: &str, sorties: Value) -> Value {
    json!({
        "version": 1, "mediaType": "image", "id": id, "conversationId": conversation, "workflowId": "krea-2",
        "workflowName": "Krea 2", "prompt": "un renard", "parameters": { "seed": 1 }, "provider": "native",
        "createdAt": "2026-11-01T10:05:00.000Z", "outputs": sorties,
    })
}

/// Un ancien dossier comme l'application d'avant le laissait.
fn ancien(racine: &Path) -> PathBuf {
    let ancien = racine.join("ancien");
    let historique = ancien.join("history");
    let original = format!(
        "original-{}.png",
        hex::encode(Sha256::digest(b"\x89PNG\r\n\x1a\nimage"))
    );
    let messages = json!([
        { "role": "user", "content": [{ "type": "text", "text": "Bonjour « été »" }, { "type": "image_url", "image_url": { "url": original } }] },
        { "role": "assistant", "content": "Voici.", "reasoning_seconds": 3 }
    ]);
    ecrire(
        &historique.join(SAINE).join("conversation.json"),
        &fiche(SAINE, "Bonjour « été »", PROJET, messages),
    );
    ecrire(&historique.join(SAINE).join(&original), b"\x89PNG\r\n\x1a\nimage");
    ecrire(
        &historique
            .join(SAINE)
            .join("versions")
            .join("2026-11-01T10-30-05-123Z.json"),
        &fiche(SAINE, "avant", PROJET, json!([{ "role": "user", "content": "avant" }])),
    );
    let generees = historique.join(SAINE).join("generated");
    ecrire(
        &generees.join(RUN).join("manifest.json"),
        manifeste(RUN, SAINE, json!([sortie("a.png", Some(1)), { "removed": true }]))
            .to_string()
            .as_bytes(),
    );
    // Une prise de la corbeille des prises : la seconde sortie de RUN, et une création partie entière.
    let entree = |lot: &str, run: &str, rangs: Value, sorties: Value| {
        json!({
            "version": 1, "id": lot, "conversationId": SAINE, "runId": run, "indices": rangs, "project": PROJET,
            "deletedAt": "2026-12-10T10:00:00.000Z", "record": manifeste(run, SAINE, sorties),
        })
    };
    let corbeille_prises = historique.join(SAINE).join("corbeille-prises");
    ecrire(
        &corbeille_prises.join(format!("{LOT}.json")),
        entree(
            LOT,
            RUN,
            json!([1]),
            json!([{ "removed": true }, sortie("b.png", Some(2))]),
        )
        .to_string()
        .as_bytes(),
    );
    let lot_entier = "44444444-0000-4000-8000-000000000002";
    ecrire(
        &corbeille_prises.join(format!("{lot_entier}.json")),
        entree(lot_entier, ENTIER, json!([0]), json!([sortie("c.png", Some(3))]))
            .to_string()
            .as_bytes(),
    );
    // Abîmée, avec sa version d'avant ; abîmée sans rien ; jamais enregistrée ; à la corbeille.
    ecrire(&historique.join(ABIMEE).join("conversation.json"), b"\0\0\0\0");
    ecrire(
        &historique.join(ABIMEE).join("conversation.json.prev"),
        &fiche(
            ABIMEE,
            "Reprise",
            "inbox",
            json!([{ "role": "user", "content": "d'avant" }]),
        ),
    );
    ecrire(
        &historique.join(PERDUE).join("conversation.json"),
        b"{\"title\": \"Perdue\", ",
    );
    ecrire(&historique.join(JAMAIS).join(&original), b"\x89PNG\r\n\x1a\nimage");
    let jetee = historique.join(".corbeille").join(JETEE);
    ecrire(
        &jetee.join("conversation.json"),
        &fiche(JETEE, "Jetée", "inbox", json!([{ "role": "user", "content": "x" }])),
    );
    ecrire(
        &jetee.join("corbeille.json"),
        json!({ "id": JETEE, "deletedAt": "2026-12-01T00:00:00.000Z", "reason": "user-all", "saved": true })
            .to_string()
            .as_bytes(),
    );
    // Les fichiers des sorties.
    for nom in ["a.png", "b.png", "c.png"] {
        ecrire(&ancien.join("output").join("image").join(nom), nom.as_bytes());
    }
    // Les réglages, les projets, les compteurs et le journal.
    let data = ancien.join("data");
    ecrire(
        &data.join("projects.json"),
        json!([{ "id": "inbox", "name": "Conversations" }, { "id": PROJET, "name": "Film" }])
            .to_string()
            .as_bytes(),
    );
    ecrire(
        &data.join("takes.json"),
        json!({ "version": 1, "projects": { PROJET: 2 }, "erased": { PROJET: [7] } })
            .to_string()
            .as_bytes(),
    );
    ecrire(
        &data.join("preferences.json"),
        br#"{"saveHistory":false,"theme":"jour"}"#,
    );
    ecrire(
        &data.join("global-context.json"),
        br#"{"instructions":"En noir et blanc."}"#,
    );
    ecrire(
        &data.join("config.json"),
        br#"{"modelPath":"F:/modeles/x.gguf","ctx":4096}"#,
    );
    ecrire(
        &data.join("history-journal.jsonl"),
        b"{\"date\":\"2026-12-01T00:00:00.000Z\",\"event\":\"corbeille\",\"id\":\"x\"}\npas du json\n",
    );
    ecrire(
        &data.join("models.json"),
        br#"{"version":1,"models":[{"modelPath":"F:/modeles/x.gguf","projectorPath":"","name":"X"}],"excluded":[]}"#,
    );
    ancien
}

/// Chaque fichier d'un dossier et son empreinte.
fn instantane(dossier: &Path) -> BTreeMap<PathBuf, String> {
    fichiers_sous(dossier)
        .into_iter()
        .map(|chemin| {
            let empreinte = empreinte(&chemin).unwrap();
            (chemin, empreinte)
        })
        .collect()
}

#[test]
fn un_ancien_dossier_est_repris_entier_sans_etre_touche() {
    let racine = tempfile::tempdir().unwrap();
    let ancien = ancien(racine.path());
    let avant = instantane(&ancien);
    let cible = Dossiers::depuis(racine.path().join("nouveau"), None, PathBuf::new());
    let faite = reprendre(&ancien, &cible, &CoffreEnMemoire::default()).unwrap();
    assert_eq!(instantane(&ancien), avant, "l'ancien dossier a changé");
    let rapport = &faite.rapport;
    assert_eq!(rapport.compte("conversations", "reprises"), 2);
    assert_eq!(rapport.compte("conversations", "reprises-de-leur-version-d-avant"), 1);
    assert_eq!(rapport.compte("conversations", "a-la-corbeille"), 1);
    assert_eq!(rapport.compte("conversations", "jamais-enregistrees"), 1);
    assert_eq!(rapport.ecartes("conversations"), 1);
    assert_eq!(rapport.compte("prises", "creations"), 1);
    assert_eq!(rapport.compte("prises", "a-la-corbeille-des-prises"), 2);
    assert_eq!(rapport.compte("journal", "lignes"), 1);
    assert_eq!(rapport.ecartes("journal"), 1);
    // Rien du fichier des clés : ni lu, ni copié, ni compté.
    assert!(!rapport.json().to_string().contains("keys"));
    assert!(
        !fichiers_sous(&cible.donnees)
            .iter()
            .any(|chemin| chemin.to_string_lossy().contains("keys"))
    );

    let base = Base::ouvrir(&faite.base).unwrap();
    let connexion = base.tenir();
    let liste = conversations::liste(&connexion).unwrap();
    assert_eq!(liste.len(), 2);
    let saine = conversations::lire(&connexion, &cible.historique, SAINE).unwrap();
    assert_eq!(saine["revision"], 4);
    assert_eq!(saine["projectId"], PROJET);
    assert_eq!(saine["messages"][0]["content"][0]["text"], "Bonjour « été »");
    assert!(
        saine["messages"][0]["content"][1]["file"]
            .as_str()
            .unwrap()
            .starts_with("original-")
    );
    let abimee = conversations::lire(&connexion, &cible.historique, ABIMEE).unwrap();
    assert_eq!(abimee["title"], "Reprise");
    // Son fichier abîmé est gardé tel quel à côté, comme celui qui ne se lit plus du tout.
    assert!(
        cible
            .historique
            .join(ABIMEE)
            .join("conversation.illisible.json")
            .exists()
    );
    assert!(
        cible
            .historique
            .join(PERDUE)
            .join("conversation.illisible.json")
            .exists()
    );
    let corbeille = conversations::corbeille(&connexion).unwrap();
    assert_eq!(
        (corbeille.len(), corbeille[0]["reason"].as_str()),
        (1, Some("user-all"))
    );
    // Les prises : leurs numéros gardés, la corbeille des prises à sa place.
    let session = Session::default();
    let creation = prises::lire(&connexion, SAINE, RUN).unwrap().unwrap();
    assert_eq!(creation["outputs"][0]["take"], 1);
    assert_eq!(creation["outputs"][1], json!({ "removed": true }));
    let entrees = prises::corbeille(&connexion, None).unwrap();
    assert_eq!(entrees.len(), 2);
    let rendue = prises::obtenir(&connexion, &session, SAINE, ENTIER, true).unwrap();
    assert_eq!(rendue["outputs"][0]["trashed"], true);
    assert_eq!(
        prises::dernier_numero(&connexion, PROJET).unwrap(),
        3,
        "le compteur remonte au plus grand numéro"
    );
    assert_eq!(prises::numeros_effaces(&connexion, PROJET).unwrap(), [7]);
    // Les réglages.
    assert_eq!(
        crate::reglages::lire_dans(&connexion, crate::reglages::Cle::Preferences).unwrap(),
        Some(json!({ "saveHistory": false }))
    );
    assert_eq!(
        crate::reglages::lire_dans(&connexion, crate::reglages::Cle::Consignes).unwrap(),
        Some(json!("En noir et blanc."))
    );
    assert_eq!(
        crate::reglages::lire_dans(&connexion, crate::reglages::Cle::Modeles)
            .unwrap()
            .unwrap()["models"][0]["name"],
        "X"
    );
    assert_eq!(crate::projets::liste(&connexion).unwrap().len(), 2);
    // Les médias copiés, jamais déplacés.
    assert_eq!(fs::read(cible.sorties.join("image").join("a.png")).unwrap(), b"a.png");
    assert!(ancien.join("output").join("image").join("a.png").exists());
    let rapports: i64 = connexion
        .query_row("SELECT COUNT(*) FROM reprises", [], |ligne| ligne.get(0))
        .unwrap();
    assert_eq!(rapports, 1);
}

#[test]
fn une_base_deja_la_n_est_jamais_remplacee_et_une_reprise_relancee_ne_recopie_que_ce_qui_manque() {
    let racine = tempfile::tempdir().unwrap();
    let ancien = ancien(racine.path());
    let cible = Dossiers::depuis(racine.path().join("nouveau"), None, PathBuf::new());
    let premiere = reprendre(&ancien, &cible, &CoffreEnMemoire::default()).unwrap();
    let copies = premiere.rapport.compte("medias", "copies");
    assert!(copies > 0);
    assert_eq!(
        reprendre(&ancien, &cible, &CoffreEnMemoire::default())
            .unwrap_err()
            .code,
        Code::RepriseBaseExistante
    );
    // Une reprise interrompue après ses copies : la base retirée, les médias restés.
    fs::remove_file(&premiere.base).unwrap();
    fs::write(cible.sorties.join("image").join("b.png.reprise-tmp"), b"moit").unwrap();
    let seconde = reprendre(&ancien, &cible, &CoffreEnMemoire::default()).unwrap();
    assert_eq!(seconde.rapport.compte("medias", "copies"), 0);
    assert_eq!(seconde.rapport.compte("medias", "deja-la"), copies);
}

#[test]
fn un_dossier_qui_n_est_pas_un_ancien_axolithe_est_refuse() {
    let racine = tempfile::tempdir().unwrap();
    let cible = Dossiers::depuis(racine.path().join("nouveau"), None, PathBuf::new());
    assert_eq!(
        reprendre(&racine.path().join("rien"), &cible, &CoffreEnMemoire::default())
            .unwrap_err()
            .code,
        Code::RepriseSourceIntrouvable
    );
    assert!(!cible.base().exists());
}

#[test]
fn sans_compteurs_les_prises_d_avant_sont_numerotees_une_fois() {
    let racine = tempfile::tempdir().unwrap();
    let ancien = ancien(racine.path());
    fs::remove_file(ancien.join("data").join("takes.json")).unwrap();
    let sans_numero = manifeste(RUN, SAINE, json!([sortie("a.png", None), sortie("b.png", None)]));
    fs::write(
        ancien
            .join("history")
            .join(SAINE)
            .join("generated")
            .join(RUN)
            .join("manifest.json"),
        sans_numero.to_string(),
    )
    .unwrap();
    fs::remove_dir_all(ancien.join("history").join(SAINE).join("corbeille-prises")).unwrap();
    let cible = Dossiers::depuis(racine.path().join("nouveau"), None, PathBuf::new());
    let faite = reprendre(&ancien, &cible, &CoffreEnMemoire::default()).unwrap();
    assert_eq!(faite.rapport.compte("prises", "numerotees"), 2);
    let base = Base::ouvrir(&faite.base).unwrap();
    let connexion = base.tenir();
    let creation = prises::lire(&connexion, SAINE, RUN).unwrap().unwrap();
    assert_eq!(
        (
            creation["outputs"][0]["take"].clone(),
            creation["outputs"][1]["take"].clone()
        ),
        (json!(1), json!(2))
    );
    assert_eq!(prises::dernier_numero(&connexion, PROJET).unwrap(), 2);
}

#[test]
fn un_dossier_de_donnees_donne_a_l_application_d_avant_se_reprend_aussi() {
    // `createApplication({ dataDir })` : `history/` et `output/` dans le dossier des données, ses fichiers à côté.
    let racine = tempfile::tempdir().unwrap();
    let ancien = racine.path().join("donnees");
    ecrire(&ancien.join("config.json"), br#"{"contextSize":8192}"#);
    ecrire(
        &ancien.join("history").join(SAINE).join("conversation.json"),
        &fiche(
            SAINE,
            "Bonjour",
            "inbox",
            json!([{ "role": "user", "content": "Bonjour" }]),
        ),
    );
    let cible = Dossiers::depuis(racine.path().join("nouveau"), None, PathBuf::new());
    let faite = reprendre(&ancien, &cible, &CoffreEnMemoire::default()).unwrap();
    assert_eq!(faite.rapport.compte("reglages", "config"), 1);
    assert_eq!(faite.rapport.compte("conversations", "reprises"), 1);
    // Le dossier ne tient que des réglages : c'est un ancien dossier quand même.
    let seul = racine.path().join("seul");
    ecrire(&seul.join("generation.json"), br#"{"enabled":true}"#);
    let autre = Dossiers::depuis(racine.path().join("autre"), None, PathBuf::new());
    assert_eq!(
        reprendre(&seul, &autre, &CoffreEnMemoire::default())
            .unwrap()
            .rapport
            .compte("reglages", "generation"),
        1
    );
}

#[test]
fn les_cles_et_les_comptes_vont_au_coffre_jamais_dans_la_base() {
    let racine = tempfile::tempdir().unwrap();
    let ancien = ancien(racine.path());
    let data = ancien.join("data");
    let (routeur, autre, double, seule) = (
        "55555555-0000-4000-8000-000000000001",
        "55555555-0000-4000-8000-000000000002",
        "55555555-0000-4000-8000-000000000003",
        "55555555-0000-4000-8000-000000000004",
    );
    let connexions = json!({ "version": 1, "active": autre, "connections": [
        { "id": routeur, "name": "OpenRouter", "preset": "openrouter", "baseUrl": "https://openrouter.ai/api/v1", "model": "openrouter/free", "vision": false, "contextSize": 131072 },
        { "id": autre, "name": "Mistral", "preset": "mistral", "baseUrl": "https://api.mistral.ai/v1", "model": "m", "vision": true, "contextSize": 131072, "effort": "high" },
        { "id": double, "name": "OpenRouter", "preset": "openrouter", "baseUrl": "https://openrouter.ai/api/v1", "model": "n", "vision": false, "contextSize": 131072 },
    ] });
    ecrire(&data.join("remote-llms.json"), connexions.to_string().as_bytes());
    ecrire(
        &data.join("remote-llm-keys.json"),
        json!({ routeur: "sk-or-v1-faux-0001", autre: "sk-faux-mistral", double: "sk-or-v1-faux-0002", seule: "sk-orpheline" })
            .to_string()
            .as_bytes(),
    );
    ecrire(
        &data.join("cloud-keys.json"),
        br#"{"runware":"rw-faux-0001","autre":"x"}"#,
    );
    ecrire(
        &data.join("huggingface-token"),
        b"  hf_fauxjeton0001
",
    );
    ecrire(
        &data.join("chatgpt-account.json"),
        br#"{"access_token":"faux-acces","refresh_token":"faux-renouvellement"}"#,
    );
    let avant = instantane(&ancien);
    let cible = Dossiers::depuis(racine.path().join("nouveau"), None, PathBuf::new());
    let coffre = CoffreEnMemoire::default();
    // Une clé déjà dans le coffre y reste.
    coffre.ecrire(NomDeCle::Runware, "rw-deja-la").unwrap();
    let faite = reprendre(&ancien, &cible, &coffre).unwrap();
    assert_eq!(instantane(&ancien), avant, "l'ancien dossier a changé");
    let lu = |nom| coffre.lire(nom).unwrap();
    assert_eq!(lu(NomDeCle::OpenRouter).as_deref(), Some("sk-or-v1-faux-0001"));
    assert_eq!(
        lu(NomDeCle::Connexion(uuid::Uuid::parse_str(autre).unwrap())).as_deref(),
        Some("sk-faux-mistral")
    );
    assert_eq!(lu(NomDeCle::HuggingFace).as_deref(), Some("hf_fauxjeton0001"));
    assert_eq!(lu(NomDeCle::Runware).as_deref(), Some("rw-deja-la"));
    let compte: Value = serde_json::from_str(&lu(NomDeCle::ChatGpt).unwrap()).unwrap();
    assert_eq!(compte["refresh_token"], "faux-renouvellement");
    let rapport = &faite.rapport;
    assert_eq!(
        (rapport.compte("cles", "reprises"), rapport.compte("cles", "deja-la")),
        (4, 1)
    );
    // La seconde connexion OpenRouter, la clé sans connexion, le fournisseur inconnu : écartés et dits.
    assert_eq!(rapport.ecartes("cles"), 3);
    let dit = rapport.json().to_string();
    for valeur in ["sk-", "hf_", "rw-", "faux-acces"] {
        assert!(!dit.contains(valeur), "une valeur dans le rapport");
    }
    // Les connexions dans la base, sans aucune clé.
    let base = Base::ouvrir(&faite.base).unwrap();
    let gardees = crate::reglages::lire_dans(&base.tenir(), crate::reglages::Cle::Distants)
        .unwrap()
        .unwrap();
    assert_eq!(gardees, connexions);
    assert_eq!(rapport.compte("reglages", "connexions-distantes"), 3);
    let tout: String = base
        .tenir()
        .prepare("SELECT json FROM reglages")
        .unwrap()
        .query_map([], |ligne| ligne.get::<_, String>(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert!(!tout.contains("sk-") && !tout.contains("hf_") && !tout.contains("faux-acces"));
}

#[test]
fn les_reglages_de_la_dictee_et_de_la_voix_et_ses_enregistrements_se_reprennent() {
    let racine = tempfile::tempdir().unwrap();
    let ancien = racine.path().join("donnees");
    ecrire(&ancien.join("config.json"), br#"{"contextSize":8192}"#);
    ecrire(
        &ancien.join("dictation.json"),
        br#"{"language":"en","place":"gpu","words":"Axolithe"}"#,
    );
    ecrire(&ancien.join("voice.json"), br#"{"model":"zonos3-mini","folder":""}"#);
    let id = "a1111111-1111-4111-8111-111111111111";
    ecrire(&ancien.join("voices").join(format!("{id}.wav")), b"RIFF");
    ecrire(
        &ancien.join("voices").join(format!("{id}.json")),
        br#"{"id":"a1111111-1111-4111-8111-111111111111"}"#,
    );
    let cible = Dossiers::depuis(racine.path().join("nouveau"), None, PathBuf::new());
    let faite = reprendre(&ancien, &cible, &CoffreEnMemoire::default()).unwrap();
    assert_eq!(faite.rapport.compte("reglages", "dictee"), 1);
    assert_eq!(faite.rapport.compte("reglages", "voix"), 1);
    let base = Base::ouvrir(&faite.base).unwrap();
    let connexion = base.tenir();
    assert_eq!(
        crate::reglages::lire_dans(&connexion, crate::reglages::Cle::Dictee).unwrap(),
        Some(json!({ "language": "en", "place": "gpu", "words": "Axolithe" }))
    );
    assert_eq!(
        std::fs::read(cible.donnees.join("voices").join(format!("{id}.wav"))).unwrap(),
        b"RIFF"
    );
    assert!(cible.donnees.join("voices").join(format!("{id}.json")).exists());
}

#[test]
fn le_catalogue_des_workflows_est_repris_et_ses_fichiers_copies_tels_quels() {
    // Le registre des fichiers, l'état des workflows, les réglages du Studio et les durées deviennent des lignes ;
    // les workflows de l'utilisateur (`workflow/`, à côté de `data/`) sont copiés, celui qui ne se lit pas aussi.
    let racine = tempfile::tempdir().unwrap();
    let ancien = racine.path().join("ancien");
    let data = ancien.join("data");
    ecrire(&data.join("config.json"), br#"{"contextSize":8192}"#);
    ecrire(
        &data.join("generation-assets.json"),
        br#"{"schemaVersion":1,"assets":[]}"#,
    );
    ecrire(
        &data.join("workflow-natives.json"),
        br#"{"schemaVersion":1,"basedOn":{},"hidden":{"a":"b"}}"#,
    );
    ecrire(&data.join("studio-presets.json"), br#"{"schemaVersion":1,"models":{}}"#);
    ecrire(&data.join("generation-timing.json"), b"{abime");
    ecrire(&ancien.join("workflow").join("portrait.json"), br#"{"id":"portrait"}"#);
    ecrire(&ancien.join("workflow").join("abime.json"), b"{oops");
    let cible = Dossiers::depuis(racine.path().join("nouveau"), None, PathBuf::new());
    let faite = reprendre(&ancien, &cible, &CoffreEnMemoire::default()).unwrap();
    for cle in ["generation-assets", "workflow-natives", "studio-presets"] {
        assert_eq!(faite.rapport.compte("reglages", cle), 1, "{cle}");
    }
    assert_eq!(faite.rapport.compte("reglages", "generation-timing"), 0);
    assert_eq!(faite.rapport.compte("reglages", "workflows"), 2);
    assert_eq!(fs::read(cible.workflows.join("abime.json")).unwrap(), b"{oops");
    let base = Base::ouvrir(&cible.base()).unwrap();
    let etat = base
        .tenir()
        .query_row(
            "SELECT json FROM reglages WHERE cle = 'workflow-natives'",
            [],
            |ligne| ligne.get::<_, String>(0),
        )
        .unwrap();
    assert!(etat.contains(r#""hidden":{"a":"b"}"#));
}

#[test]
fn un_demi_caractere_ecrit_par_javascript_ne_fait_pas_ecarter_la_conversation() {
    // L'ancien nom d'une conversation était coupé à 120 unités (`slice(0, 120)`) : un émoji à cheval laissait sa
    // première moitié seule, que `JSON.stringify` écrit `\ud83c`. Le fichier se lisait, la conversation était listée.
    let racine = tempfile::tempdir().unwrap();
    let ancien = racine.path().join("donnees");
    let titre = format!("{}\\ud83c", "a".repeat(119));
    let texte = format!(
        r#"{{"version":1,"id":"{SAINE}","title":"{titre}","projectId":"inbox","createdAt":"2026-11-01T10:00:00.000Z","updatedAt":"2026-11-02T10:00:00.000Z","incomplete":false,"revision":2,"messages":[{{"role":"user","content":"{titre}🎬 fin"}},{{"role":"assistant","content":"seul \udc00 ici, paire 🎬"}}]}}"#
    );
    ecrire(
        &ancien.join("history").join(SAINE).join("conversation.json"),
        texte.as_bytes(),
    );
    let cible = Dossiers::depuis(racine.path().join("nouveau"), None, PathBuf::new());
    let faite = reprendre(&ancien, &cible, &CoffreEnMemoire::default()).unwrap();
    assert_eq!(faite.rapport.compte("conversations", "reprises"), 1);
    assert_eq!(faite.rapport.ecartes("conversations"), 0);
    let base = Base::ouvrir(&faite.base).unwrap();
    let connexion = base.tenir();
    let lue = conversations::lire(&connexion, &cible.historique, SAINE).unwrap();
    // Le demi-caractère, que Rust ne sait pas garder, devient « � » ; le reste est intact.
    assert_eq!(lue["title"], format!("{}\u{fffd}", "a".repeat(119)));
    assert_eq!(lue["messages"][1]["content"], "seul \u{fffd} ici, paire 🎬");
    assert_eq!(lue["revision"], 2);
}

/// Un fichier que l'ancienne application (ou un antivirus) tient sans partage : sa lecture échoue, il n'est pas abîmé.
/// Avant, la liste des projets ainsi tenue était écartée « illisible » : chaque conversation perdait son projet.
#[cfg(windows)]
#[test]
fn un_fichier_tenu_par_un_autre_programme_arrete_la_reprise_au_lieu_d_etre_ecarte() {
    use std::os::windows::fs::OpenOptionsExt;
    let racine = tempfile::tempdir().unwrap();
    let ancien = ancien(racine.path());
    let projets = ancien.join("data").join("projects.json");
    let tenu = fs::OpenOptions::new().read(true).share_mode(0).open(&projets).unwrap();
    let cible = Dossiers::depuis(racine.path().join("nouveau"), None, PathBuf::new());
    let erreur = reprendre(&ancien, &cible, &CoffreEnMemoire::default()).unwrap_err();
    assert!(!cible.base().exists(), "aucune base : la reprise se relance");
    assert!(format!("{erreur:?}").contains("projects.json"), "{erreur:?}");
    drop(tenu);
    let faite = reprendre(&ancien, &cible, &CoffreEnMemoire::default()).unwrap();
    assert_eq!(faite.rapport.compte("projets", "repris"), 2);
}

#[test]
fn l_apercu_dit_ce_que_la_reprise_ferait_sans_rien_ecrire() {
    let racine = tempfile::tempdir().unwrap();
    let ancien = ancien(racine.path());
    let avant = instantane(&ancien);
    let cible = Dossiers::depuis(racine.path().join("donnees"), None, racine.path().join("page"));
    let vu = apercu(&ancien, &cible).unwrap();
    assert_eq!(instantane(&ancien), avant);
    assert!(!cible.donnees.exists());
    assert!(vu.octets > 0);
    let coffre = CoffreEnMemoire::default();
    let faite = reprendre(&ancien, &cible, &coffre).unwrap();
    assert_eq!(faite.rapport.json()["ecartes"], vu.rapport.json()["ecartes"]);
    for partie in ["conversations", "prises", "bobines"] {
        assert_eq!(
            vu.rapport.json()["comptes"][partie],
            faite.rapport.json()["comptes"][partie]
        );
    }
    assert_eq!(faite.rapport.compte("medias", "octets"), vu.octets);
}
