//! Les essais des conversations, repris de tests/history.mjs, tests/history-guards.mjs, tests/history-delete.mjs,
//! tests/history-clear.mjs et tests/global-context.mjs (ce qui est encore vrai avec la base).

use std::fs;

use serde_json::json;

use super::*;
use crate::Base;

const ID: &str = "11111111-2222-4333-8444-555555555555";
const AUTRE: &str = "22222222-2222-4333-8444-555555555555";

struct Lieu {
    historique: PathBuf,
    base: Base,
    // Effacés après tout le reste : la base doit être fermée (Windows refuse sinon).
    _dossier: tempfile::TempDir,
}

fn lieu() -> Lieu {
    let dossier = tempfile::tempdir().unwrap();
    let historique = dossier.path().join("history");
    let base = Base::ouvrir(&dossier.path().join("axolithe.sqlite")).unwrap();
    Lieu {
        _dossier: dossier,
        historique,
        base,
    }
}

fn enregistrer_simple(lieu: &Lieu, entree: Value) -> Result<Value, Probleme> {
    let mut connexion = lieu.base.tenir();
    crate::corbeille::enregistrer(
        &mut connexion,
        &crate::prises::Session::default(),
        &lieu.historique,
        entree.as_object().unwrap(),
        &Options {
            exiger_projet: true,
            ..Options::default()
        },
    )
}

fn message(texte: &str) -> Value {
    json!({ "role": "user", "content": texte })
}

#[test]
fn un_message_relu_par_le_modele_garde_sa_forme_json_exacte() {
    // La forme que l'ancien serveur écrit et relit pour ces messages (Node, lib/history.mjs `save` puis `read`).
    let lieu = lieu();
    let messages = json!([
        {"content": "Bonjour « été » 🎬", "role": "user", "extra": 1},
        {"role": "assistant", "content": "", "reasoning_content": "pensé", "reasoning_seconds": 2.5, "planned": true,
         "tool_calls": [{"function": {"arguments": "{\"prompt\":\"a\",\"n\":2}", "name": "create_image"}, "type": "function", "id": "call_1"}]},
        {"tool_call_id": "call_1", "role": "tool", "content": "{\"run_id\":\"x\"}", "internal": true}
    ]);
    let resume = enregistrer_simple(&lieu, json!({ "id": ID, "messages": messages })).unwrap();
    assert_eq!(resume["title"], "Bonjour « été » 🎬");
    assert_eq!(resume["revision"], 1);
    let lue = lire(&lieu.base.tenir(), &lieu.historique, ID).unwrap();
    assert_eq!(
        serde_json::to_string(&lue["messages"]).unwrap(),
        r#"[{"role":"user","content":"Bonjour « été » 🎬"},{"role":"assistant","content":"","tool_calls":[{"id":"call_1","type":"function","function":{"name":"create_image","arguments":"{\"prompt\":\"a\",\"n\":2}"}}],"planned":true,"reasoning_seconds":3,"reasoning_content":"pensé"},{"role":"tool","content":"{\"run_id\":\"x\"}","tool_call_id":"call_1","internal":true}]"#
    );
    // Relu puis enregistré de nouveau tel quel : rien ne bouge, au caractère près.
    let mut entree = lue.as_object().unwrap().clone();
    entree.insert("revision".into(), json!(1));
    enregistrer_simple(&lieu, Value::Object(entree)).unwrap();
    let relue = lire(&lieu.base.tenir(), &lieu.historique, ID).unwrap();
    assert_eq!(relue["messages"].to_string(), lue["messages"].to_string());
}

#[test]
fn seuls_les_messages_changes_s_ecrivent() {
    let lieu = lieu();
    let mut messages: Vec<Value> = (0..40).map(|rang| message(&format!("message {rang}"))).collect();
    let revision = std::cell::Cell::new(0);
    let lignes_ecrites = |messages: &[Value]| {
        let avant = lieu.base.tenir().total_changes();
        let entree = json!({ "id": ID, "revision": revision.get(), "messages": messages });
        enregistrer_simple(&lieu, entree).unwrap();
        revision.set(revision.get() + 1);
        let connexion = lieu.base.tenir();
        assert_eq!(messages_de(&connexion, ID).unwrap(), messages);
        connexion.total_changes() - avant
    };
    lignes_ecrites(&messages);
    // Son index compte à part (`recherche::essais::index`) : il attend son tour.
    let attend = "INSERT INTO passages_a_faire SELECT id FROM conversations";
    lieu.base.tenir().execute(attend, []).unwrap();
    // Un message de plus : lui, et la ligne de la conversation.
    messages.push(message("un de plus"));
    assert_eq!(lignes_ecrites(&messages), 2);
    // Une réponse changée au milieu, puis des messages retirés : le journal le dit, et tout ce qu'ils laissaient s'efface.
    messages[20] = message("changé");
    assert_eq!(lignes_ecrites(&messages), 5);
    messages.truncate(30);
    assert_eq!(lignes_ecrites(&messages), 15);
}

#[test]
fn l_ordre_est_celui_de_la_creation_meme_apres_un_nouvel_enregistrement() {
    let lieu = lieu();
    enregistrer_simple(&lieu, json!({ "id": ID, "messages": [message("premier")] })).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(5));
    enregistrer_simple(&lieu, json!({ "id": AUTRE, "messages": [message("second")] })).unwrap();
    enregistrer_simple(
        &lieu,
        json!({ "id": ID, "messages": [message("premier"), message("encore")] }),
    )
    .unwrap();
    let liste = liste(&lieu.base.tenir()).unwrap();
    let ids: Vec<&str> = liste.iter().map(|resume| resume["id"].as_str().unwrap()).collect();
    assert_eq!(ids, [AUTRE, ID]);
    assert_eq!(liste[1]["firstPrompt"], "premier");
}

#[test]
fn la_liste_dit_la_derniere_creation_ratee_jamais_une_arretee_ni_une_refaite() {
    let lieu = lieu();
    let appel = |id: &str, nom: &str| {
        json!({"role": "assistant", "content": "", "tool_calls": [
            {"id": id, "type": "function", "function": {"name": nom, "arguments": "{}"}}]})
    };
    let resultat =
        |id: &str, contenu: Value| json!({"role": "tool", "tool_call_id": id, "content": contenu.to_string()});
    let ratee = json!({"status": "error", "message": "La mémoire a manqué.", "note": "La génération a échoué."});
    let mut messages = vec![
        message("Un phare"),
        appel("a", "create_image"),
        resultat("a", ratee.clone()),
    ];
    let echec = |messages: &[Value]| {
        enregistrer_simple(&lieu, json!({ "id": ID, "messages": messages })).unwrap();
        liste(&lieu.base.tenir()).unwrap()[0]["echec"].clone()
    };
    assert_eq!(echec(&messages), "a");
    // Les mots d'Axolithe après, une commande ratée, un appel renvoyé au modèle : toujours la création ratée.
    messages.extend([
        json!({"role": "assistant", "content": "La création a échoué."}),
        appel("b", "shell"),
        resultat("b", json!({"status": "error"})),
        appel("c", "create_image"),
        resultat(
            "c",
            json!({"status": "error", "message": "…", "note": crate::messages::APPEL_REFUSE}),
        ),
    ]);
    assert_eq!(echec(&messages), "a");
    // Relancée et arrêtée par l'utilisateur, ou faite : plus d'échec.
    let mut arretee = messages.clone();
    arretee.extend([
        appel("d", "create_image"),
        resultat("d", json!({"status": "cancelled"})),
    ]);
    assert_eq!(echec(&arretee), Value::Null);
    let mut faite = messages.clone();
    faite.extend([
        appel("e", "create_video"),
        resultat("e", json!({"status": "completed", "run_id": AUTRE})),
    ]);
    assert_eq!(echec(&faite), Value::Null);
    for nom in crate::messages::CREATIONS {
        assert!(crate::messages::OUTILS.contains(nom), "{nom}");
    }
}

#[test]
fn une_page_qui_ecrit_sur_une_copie_perimee_est_refusee() {
    let lieu = lieu();
    enregistrer_simple(&lieu, json!({ "id": ID, "messages": [message("a")] })).unwrap();
    enregistrer_simple(
        &lieu,
        json!({ "id": ID, "revision": 1, "messages": [message("a"), message("b")] }),
    )
    .unwrap();
    let perimee =
        enregistrer_simple(&lieu, json!({ "id": ID, "revision": 1, "messages": [message("c")] })).unwrap_err();
    assert_eq!((perimee.code, perimee.statut), (Code::ConversationPerimee, 409));
    assert_eq!(perimee.corps()["stale"], true);
    // Rien n'a été écrit par-dessus.
    let lue = lire(&lieu.base.tenir(), &lieu.historique, ID).unwrap();
    assert_eq!(lue["messages"].as_array().unwrap().len(), 2);
    // Un enregistrement qui ne nomme aucune révision (une session d'avant) ajoute, et ne retire rien.
    let perimee = enregistrer_simple(&lieu, json!({ "id": ID, "messages": [message("a")] })).unwrap_err();
    assert_eq!((perimee.code, perimee.statut), (Code::ConversationPerimee, 409));
    let resume = enregistrer_simple(
        &lieu,
        json!({ "id": ID, "messages": [message("a"), message("b"), message("d")] }),
    )
    .unwrap();
    assert_eq!(resume["revision"], 3);
}

#[test]
fn un_enregistrement_qui_retire_des_messages_n_en_dit_que_le_nombre() {
    let lieu = lieu();
    let longue: Vec<Value> = (0..4).map(|n| message(&format!("m{n}"))).collect();
    enregistrer_simple(&lieu, json!({ "id": ID, "messages": longue })).unwrap();
    // Mise à la corbeille et rendue, le journal dit son nom, tiré de son premier message.
    {
        let mut connexion = lieu.base.tenir();
        assert!(mettre_a_la_corbeille(&connexion, ID, Raison::Utilisateur, "").unwrap());
        rendre(&connexion, Some(&json!(ID)), "").unwrap();
        renommer(&mut connexion, &json!(ID), Some(&json!("Les m")), true).unwrap();
    }
    for tour in 0..7 {
        let suivants: Vec<Value> = (0..3).map(|n| message(&format!("t{tour}-{n}"))).collect();
        let entree = json!({ "id": ID, "revision": tour + 1, "messages": suivants });
        let resume = enregistrer_simple(&lieu, entree).unwrap();
        assert_eq!(
            resume["title"],
            format!("t{tour}-0"),
            "le nom donné par le modèle est parti"
        );
        assert!(!nommee(&lieu.base.tenir(), ID).unwrap());
    }
    let connexion = lieu.base.tenir();
    let lignes = crate::journal::lignes(&connexion).unwrap();
    let dites = lignes
        .iter()
        .filter(|ligne| ligne["event"] == "messages retirés")
        .count();
    assert_eq!(dites, 7);
    let journal = json!(lignes).to_string();
    assert!(
        !journal.contains("m0") && !journal.contains("t1-") && !journal.contains("Les m"),
        "{journal}"
    );
}

#[test]
fn le_nom_donne_par_l_utilisateur_survit_a_son_premier_message() {
    let lieu = lieu();
    enregistrer_simple(&lieu, json!({ "id": ID, "messages": [message("m0")] })).unwrap();
    renommer(&mut lieu.base.tenir(), &json!(ID), Some(&json!("Le phare")), false).unwrap();
    let resume = enregistrer_simple(&lieu, json!({ "id": ID, "revision": 1, "messages": [message("m1")] })).unwrap();
    assert_eq!(
        (&resume["title"], nommee(&lieu.base.tenir(), ID).unwrap()),
        (&json!("Le phare"), true)
    );
}

/// Des images seules, puis des mots : le nom a pu venir des uns ou des autres.
#[test]
fn le_nom_donne_par_le_modele_part_avec_le_message_d_ou_il_vient() {
    let lieu = lieu();
    let image = [b"\x89PNG\r\n\x1a\n".as_slice(), b"a"].concat();
    let piece = ajouter_original(&lieu.historique, ID, &image).unwrap()["file"].clone();
    let image = json!({"role": "user", "content": [{"type": "image_url", "file": piece}]});
    let garder = |revision: i64, messages: Value| {
        enregistrer_simple(&lieu, json!({ "id": ID, "revision": revision, "messages": messages })).unwrap();
        nommee(&lieu.base.tenir(), ID).unwrap()
    };
    garder(0, json!([image]));
    renommer(&mut lieu.base.tenir(), &json!(ID), Some(&json!("Le phare")), true).unwrap();
    assert!(garder(1, json!([image, message("a")])), "rien n'est parti");
    assert!(garder(2, json!([image, message("a"), message("b")])));
    assert!(garder(3, json!([image, message("a"), message("c")])));
    assert!(!garder(4, json!([image, message("d")])));
}

#[test]
fn pendant_une_reponse_elle_seule_ecrit_la_conversation() {
    let lieu = lieu();
    enregistrer_simple(&lieu, json!({ "id": ID, "messages": [message("a")] })).unwrap();
    let etat = |etat: &str| {
        let ligne = format!("INSERT OR REPLACE INTO tours VALUES ('t', '{ID}', '{etat}', 'x', 'x', NULL, '{{}}')");
        lieu.base.tenir().execute_batch(&ligne).unwrap();
    };
    let deux = || json!({ "id": ID, "revision": 1, "messages": [message("a"), message("b")] });
    etat("modele");
    let refus = enregistrer_simple(&lieu, deux()).unwrap_err();
    assert_eq!(refus.code, Code::ConversationPerimee);
    etat("fini");
    enregistrer_simple(&lieu, deux()).unwrap();
}

#[test]
fn une_conversation_renommee_garde_son_nom_et_le_modele_ne_le_remplace_jamais() {
    let lieu = lieu();
    enregistrer_simple(&lieu, json!({ "id": ID, "messages": [message("un renard")] })).unwrap();
    let mut connexion = lieu.base.tenir();
    let auto = renommer(&mut connexion, &json!(ID), Some(&json!("Le renard")), true).unwrap();
    assert_eq!(auto["title"], "Le renard");
    let crayon = renommer(&mut connexion, &json!(ID), Some(&json!("  Mon   renard ")), false).unwrap();
    assert_eq!(crayon["title"], "Mon renard");
    let encore = renommer(&mut connexion, &json!(ID), Some(&json!("Autre")), true).unwrap();
    assert_eq!(encore["title"], "Mon renard");
    assert!(nommee(&connexion, ID).unwrap());
    drop(connexion);
    let suite = enregistrer_simple(
        &lieu,
        json!({ "id": ID, "revision": 1, "messages": [message("un renard"), message("et un loup")] }),
    )
    .unwrap();
    assert_eq!(suite["title"], "Mon renard");
    let mut connexion = lieu.base.tenir();
    assert_eq!(
        renommer(&mut connexion, &json!(ID), Some(&json!("x".repeat(121))), false)
            .unwrap_err()
            .code,
        Code::NomConversationInvalide
    );
    assert_eq!(
        renommer(&mut connexion, &json!(AUTRE), Some(&json!("x")), false)
            .unwrap_err()
            .code,
        Code::ConversationIntrouvable
    );
}

#[test]
fn l_original_joint_est_garde_les_copies_du_modele_jamais() {
    let lieu = lieu();
    let png = [&[137u8, 80, 78, 71, 13, 10, 26, 10][..], b"pixels"].concat();
    let gardee = ajouter_original(&lieu.historique, ID, &png).unwrap();
    let fichier = gardee["file"].as_str().unwrap().to_string();
    assert!(fichier.starts_with("original-") && fichier.ends_with(".png"));
    assert_eq!(
        ajouter_original(&lieu.historique, ID, b"texte").unwrap_err().code,
        Code::ImageJointeType
    );
    let messages = json!([
        {"role": "user", "content": [{"type": "text", "text": "voici"}, {"type": "image_url", "file": fichier, "ref": "#ref1",
         "image_url": {"url": "data:image/png;base64,AAAA"}}]},
        {"role": "user", "internal": true, "content": [{"type": "text", "text": "copie"}, {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}}]}
    ]);
    enregistrer_simple(&lieu, json!({ "id": ID, "messages": messages })).unwrap();
    let lue = lire(&lieu.base.tenir(), &lieu.historique, ID).unwrap();
    assert_eq!(
        lue["messages"][0]["content"][1],
        json!({"type": "image_url", "file": fichier, "ref": "#ref1"})
    );
    assert_eq!(lue["messages"][1]["content"].as_array().unwrap().len(), 1);
    assert_eq!(lue["preview"], json!({"kind": "attachment", "name": fichier}));
    let (chemin, mime) = piece_jointe(&lieu.historique, ID, &fichier).unwrap();
    assert_eq!((fs::read(chemin).unwrap(), mime), (png, "image/png"));
    // Une image qui n'a pas son original sur le disque est refusée, en mots.
    let absente = json!([{"role": "user", "content": [{"type": "image_url", "file": format!("original-{}.png", "0".repeat(64))}]}]);
    assert_eq!(
        enregistrer_simple(&lieu, json!({ "id": AUTRE, "messages": absente }))
            .unwrap_err()
            .code,
        Code::OriginalJointManquant
    );
    let sans_nom = json!([{"role": "user", "content": [{"type": "image_url", "image_url": {"url": "data:x"}}]}]);
    assert_eq!(
        enregistrer_simple(&lieu, json!({ "id": AUTRE, "messages": sans_nom }))
            .unwrap_err()
            .code,
        Code::OriginalJointIntrouvable
    );
    assert_eq!(
        piece_jointe(&lieu.historique, ID, "../axolithe.sqlite")
            .unwrap_err()
            .code,
        Code::ImageJointeInvalide
    );
}

#[test]
fn la_corbeille_garde_rend_puis_efface_et_le_journal_ne_garde_que_l_effacement() {
    let lieu = lieu();
    enregistrer_simple(&lieu, json!({ "id": ID, "messages": [message("secret")] })).unwrap();
    let connexion = lieu.base.tenir();
    assert!(mettre_a_la_corbeille(&connexion, ID, Raison::Utilisateur, "onglet").unwrap());
    assert!(!mettre_a_la_corbeille(&connexion, ID, Raison::Utilisateur, "onglet").unwrap());
    assert!(liste(&connexion).unwrap().is_empty());
    let dedans = corbeille(&connexion).unwrap();
    assert_eq!(dedans.len(), 1);
    assert_eq!(dedans[0]["reason"], "user");
    assert_eq!(dedans[0]["messages"], 1);
    assert_eq!(
        lire(&connexion, &lieu.historique, ID).unwrap_err().code,
        Code::ConversationOuImageIntrouvable
    );
    let rendue = rendre(&connexion, Some(&json!(ID)), "").unwrap();
    assert_eq!(rendue["id"], ID);
    assert_eq!(
        rendre(&connexion, Some(&json!(ID)), "").unwrap_err().code,
        Code::PlusDansLaCorbeille
    );
    mettre_a_la_corbeille(&connexion, ID, Raison::Utilisateur, "").unwrap();
    assert!(effacer(&connexion, ID, "user", "effacée", "").unwrap().is_some());
    assert!(effacer(&connexion, ID, "user", "effacée", "").unwrap().is_none());
    let lignes = crate::journal::lignes(&connexion).unwrap();
    assert_eq!(lignes.len(), 1);
    assert_eq!(lignes[0]["event"], "effacée");
    assert!(lignes[0].get("title").is_none());
}

#[test]
fn ce_qui_attend_plus_de_trente_jours_expire() {
    let lieu = lieu();
    enregistrer_simple(&lieu, json!({ "id": ID, "messages": [message("a")] })).unwrap();
    let connexion = lieu.base.tenir();
    mettre_a_la_corbeille(&connexion, ID, Raison::Utilisateur, "").unwrap();
    let maintenant = instants::maintenant_ms();
    assert!(expirees(&connexion, maintenant).unwrap().is_empty());
    assert_eq!(expirees(&connexion, maintenant + CORBEILLE_MS + 1000).unwrap(), [ID]);
}

#[test]
fn une_suppression_que_la_page_demande_seule_voit_ce_que_la_conversation_a_d_elle() {
    let lieu = lieu();
    let studio = format!("Studio · Image : un renard\n\n{}", texte::NOTE_STUDIO);
    enregistrer_simple(
        &lieu,
        json!({ "id": ID, "messages": [{"role": "user", "internal": true, "content": studio}, {"role": "assistant", "content": "  "}] }),
    )
    .unwrap();
    enregistrer_simple(&lieu, json!({ "id": AUTRE, "messages": [message("à moi")] })).unwrap();
    let connexion = lieu.base.tenir();
    assert!(!contenu(&connexion, &lieu.historique, ID).unwrap().a_elle);
    assert!(contenu(&connexion, &lieu.historique, AUTRE).unwrap().a_elle);
}

#[test]
fn ce_qui_ne_se_lit_pas_est_refuse_avant_d_ecrire() {
    let lieu = lieu();
    let cas = [
        (
            json!({ "id": "x", "messages": [message("a")] }),
            Code::ConversationIdInvalide,
        ),
        (
            json!({ "id": ID, "messages": [message("a")], "instructions": "x".repeat(16_001) }),
            Code::ConsignesTropLongues,
        ),
        (
            json!({ "id": ID, "messages": [message("a")], "projectId": "../x" }),
            Code::ProjetInvalide,
        ),
        (
            json!({ "id": ID, "messages": [message("a")], "projectId": AUTRE }),
            Code::ProjetIntrouvable,
        ),
        (
            json!({ "id": ID, "messages": [message("a")], "incomplete": "oui" }),
            Code::EtatConversationInvalide,
        ),
        (json!({ "id": ID, "messages": [] }), Code::HistoriqueInvalide),
    ];
    for (entree, code) in cas {
        assert_eq!(enregistrer_simple(&lieu, entree).unwrap_err().code, code);
    }
    assert!(liste(&lieu.base.tenir()).unwrap().is_empty());
}

#[test]
fn les_consignes_d_une_conversation_se_relisent() {
    let lieu = lieu();
    enregistrer_simple(
        &lieu,
        json!({ "id": ID, "messages": [message("a")], "instructions": "Toujours en noir et blanc." }),
    )
    .unwrap();
    enregistrer_simple(&lieu, json!({ "id": AUTRE, "messages": [message("b")] })).unwrap();
    let connexion = lieu.base.tenir();
    assert_eq!(
        lire(&connexion, &lieu.historique, ID).unwrap()["instructions"],
        "Toujours en noir et blanc."
    );
    assert!(
        lire(&connexion, &lieu.historique, AUTRE)
            .unwrap()
            .get("instructions")
            .is_none()
    );
}

#[test]
fn les_pieces_jointes_d_une_conversation_jamais_enregistree_partent_apres_trente_jours() {
    let lieu = lieu();
    ajouter_original(&lieu.historique, AUTRE, &[255, 216, 255, 1]).unwrap();
    // Ce que l'agent y a changé sur le disque aussi, son journal compris.
    let carnet = crate::changements::Carnet::de(&lieu.historique, AUTRE).unwrap();
    carnet
        .annoncer("un", |_| Map::new(), Some(b"ancien"), &Default::default())
        .1
        .unwrap();
    // Et un résultat trop long pour le modèle.
    fs::create_dir_all(resultats(&lieu.historique, AUTRE).unwrap()).unwrap();
    let connexion = lieu.base.tenir();
    let maintenant = instants::maintenant_ms();
    assert_eq!(
        elaguer_jamais_enregistrees(&connexion, &lieu.historique, &[], maintenant).unwrap(),
        0
    );
    assert!(lieu.historique.join(AUTRE).exists());
    let plus_tard = maintenant + CORBEILLE_MS + 60_000;
    assert_eq!(
        elaguer_jamais_enregistrees(&connexion, &lieu.historique, &[AUTRE.to_string()], plus_tard).unwrap(),
        0
    );
    assert_eq!(
        elaguer_jamais_enregistrees(&connexion, &lieu.historique, &[], plus_tard).unwrap(),
        1
    );
    assert!(!lieu.historique.join(AUTRE).exists());
}

#[test]
fn les_anciens_resultats_partent_trente_jours_apres_leur_ecriture_et_leur_dossier_une_fois_vide() {
    let donnees = tempfile::tempdir().unwrap();
    let dossier = donnees.path().join("tmp").join("agent");
    fs::create_dir_all(&dossier).unwrap();
    let ecrire = |nom: &str, jours: u64| {
        let fichier = fs::File::create(dossier.join(nom)).unwrap();
        let age = std::time::Duration::from_secs(jours * 24 * 3600);
        fichier.set_modified(std::time::SystemTime::now() - age).unwrap();
    };
    ecrire("tool_vieux.txt", 31);
    ecrire("tool_hier.txt", 1);
    let maintenant = instants::maintenant_ms();
    assert_eq!(elaguer_anciens_resultats(donnees.path(), maintenant), 1);
    assert!(!dossier.join("tool_vieux.txt").exists() && dossier.join("tool_hier.txt").exists());
    assert_eq!(elaguer_anciens_resultats(donnees.path(), maintenant + CORBEILLE_MS), 1);
    assert!(!dossier.exists());
    assert_eq!(elaguer_anciens_resultats(donnees.path(), maintenant), 0);
}

#[test]
fn un_onglet_reste_ouvert_qui_reenregistre_une_conversation_a_la_corbeille_n_efface_pas_ses_derniers_messages() {
    // Mise à la corbeille dans un onglet, enregistrée de nouveau par un autre qui ne l'avait pas relue : elle sort de
    // la corbeille entière, et cet onglet, périmé, la relit. Avec ou sans la révision qu'il en connaît.
    for revision in [json!(0), Value::Null] {
        let lieu = lieu();
        let complets: Vec<Value> = (0..3).map(|n| message(&format!("m{n}"))).collect();
        enregistrer_simple(&lieu, json!({ "id": ID, "messages": complets })).unwrap();
        assert!(mettre_a_la_corbeille(&lieu.base.tenir(), ID, Raison::Utilisateur, "a").unwrap());
        let refus = enregistrer_simple(
            &lieu,
            json!({ "id": ID, "revision": revision, "messages": [message("m0")] }),
        );
        assert_eq!(refus.unwrap_err().code, Code::ConversationPerimee);
        let connexion = lieu.base.tenir();
        assert!(corbeille(&connexion).unwrap().is_empty());
        let lue = lire(&connexion, &lieu.historique, ID).unwrap();
        assert_eq!(
            lue["messages"].as_array().unwrap().len(),
            3,
            "les derniers messages sont gardés"
        );
    }
}

#[test]
fn reenregistree_depuis_un_autre_onglet_une_conversation_a_la_corbeille_garde_son_nom_et_sa_date() {
    let lieu = lieu();
    let avant = enregistrer_simple(&lieu, json!({ "id": ID, "messages": [message("m0")] })).unwrap();
    {
        let mut connexion = lieu.base.tenir();
        renommer(&mut connexion, &json!(ID), Some(&json!("Le phare")), false).unwrap();
        assert!(mettre_a_la_corbeille(&connexion, ID, Raison::Utilisateur, "a").unwrap());
    }
    std::thread::sleep(std::time::Duration::from_millis(5));
    let apres = enregistrer_simple(&lieu, json!({ "id": ID, "messages": [message("m0"), message("m1")] })).unwrap();
    assert_eq!(apres["title"], "Le phare");
    assert_eq!(apres["createdAt"], avant["createdAt"]);
}

#[test]
fn rendue_apres_la_suppression_de_son_projet_une_conversation_va_dans_sans_projet_et_s_enregistre() {
    let lieu = lieu();
    let session = crate::prises::Session::default();
    let projet = {
        let connexion = lieu.base.tenir();
        projets::enregistrer(&connexion, json!({ "name": "Film" }).as_object().unwrap()).unwrap()["id"].clone()
    };
    enregistrer_simple(
        &lieu,
        json!({ "id": ID, "projectId": projet, "messages": [message("m0")] }),
    )
    .unwrap();
    {
        let mut connexion = lieu.base.tenir();
        assert!(mettre_a_la_corbeille(&connexion, ID, Raison::Utilisateur, "a").unwrap());
        crate::corbeille::supprimer_projet(&mut connexion, &session, projet.as_str().unwrap(), "a").unwrap();
        let rendue = crate::corbeille::rendre_conversation(&mut connexion, &session, Some(&json!(ID)), "a").unwrap();
        assert_eq!(rendue["projectId"], projets::INBOX);
    }
    let suite = json!({ "id": ID, "projectId": projet, "revision": 1, "messages": [message("m0"), message("m1")] });
    assert_eq!(enregistrer_simple(&lieu, suite).unwrap()["revision"], 2);
}

#[test]
fn un_nom_garde_les_caracteres_que_javascript_ne_prend_pas_pour_des_blancs() {
    // `trim()` et `\s` de JavaScript ne retirent pas U+0085 (à la ligne suivante), que Rust tient pour un blanc ;
    // ils retirent U+FEFF, que Rust ne tient pas pour un blanc. Comme l'ancien serveur : ` \u0085Forêt﻿ `.
    let lieu = lieu();
    enregistrer_simple(&lieu, json!({ "id": ID, "messages": [message("Bonjour")] })).unwrap();
    let mut connexion = lieu.base.tenir();
    let renommee = renommer(
        &mut connexion,
        &json!(ID),
        Some(&json!(" \u{85}Forêt\u{feff} de\t nuit ")),
        false,
    )
    .unwrap();
    assert_eq!(renommee["title"], "\u{85}Forêt de nuit");
}
