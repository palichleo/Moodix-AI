use serde_json::json;

use super::*;

const UNE: &str = "11111111-1111-4111-8111-111111111111";
const AUTRE: &str = "22222222-2222-4222-8222-222222222222";

fn base() -> (tempfile::TempDir, Connection) {
    let dossier = tempfile::tempdir().unwrap();
    let chemin = dossier.path().join("axolithe.sqlite");
    drop(crate::Base::ouvrir(&chemin).unwrap());
    (dossier, Connection::open(chemin).unwrap())
}

fn message(texte: &str) -> Value {
    json!({"conversationId": UNE, "message": {"role": "user", "content": texte}, "thinking": "low"})
}

fn textes(arrivees: &[Arrivee]) -> Vec<String> {
    arrivees
        .iter()
        .map(|a| a.nouveau["message"]["content"].as_str().unwrap_or_default().to_string())
        .collect()
}

#[test]
fn les_messages_attendent_dans_l_ordre_et_dans_leur_conversation() {
    let (_dossier, connexion) = base();
    deposer(&connexion, UNE, &message("Ajoute aussi l'AVIF.")).unwrap();
    deposer(&connexion, AUTRE, &message("Ailleurs.")).unwrap();
    deposer(&connexion, UNE, &message("Et le PNG.")).unwrap();
    let attendent = en_attente(&connexion, UNE).unwrap();
    assert_eq!(textes(&attendent), ["Ajoute aussi l'AVIF.", "Et le PNG."]);
    // Le message entier est gardé, avec les réglages du tour.
    assert_eq!(attendent[0].nouveau["thinking"], "low");
    assert_eq!(attendent[0].json()["message"]["content"], "Ajoute aussi l'AVIF.");
    assert_eq!(textes(&en_attente(&connexion, AUTRE).unwrap()), ["Ailleurs."]);
}

#[test]
fn un_message_vide_ou_qui_n_est_pas_de_l_utilisateur_est_refuse() {
    let (_dossier, connexion) = base();
    for refuse in [
        message("   "),
        json!({"message": {"role": "assistant", "content": "Non."}}),
        json!({"message": {"role": "user", "content": []}}),
        json!({}),
    ] {
        assert_eq!(
            deposer(&connexion, UNE, &refuse).unwrap_err().code,
            Code::ArriveeInvalide,
            "{refuse}"
        );
    }
    assert!(en_attente(&connexion, UNE).unwrap().is_empty());
}

#[test]
fn un_message_en_attente_se_modifie_et_se_retire_jusqu_a_ce_qu_il_parte() {
    let (_dossier, connexion) = base();
    let premier = deposer(&connexion, UNE, &message("Ajoute l'AVIF.")).unwrap();
    let second = deposer(&connexion, UNE, &message("Et le PNG.")).unwrap();
    let modifie = modifier(
        &connexion,
        UNE,
        premier.id,
        &json!({"role": "user", "content": "Ajoute aussi l'AVIF si c'est simple."}),
    )
    .unwrap();
    assert_eq!(modifie.nouveau["thinking"], "low", "les réglages du tour restent");
    // Vide : refusé, rien ne change.
    assert_eq!(
        modifier(&connexion, UNE, premier.id, &json!({"role": "user", "content": " "}))
            .unwrap_err()
            .code,
        Code::ArriveeInvalide
    );
    // Dans une autre conversation : introuvable.
    assert_eq!(
        retirer(&connexion, AUTRE, second.id).unwrap_err().code,
        Code::ArriveeDejaPartie
    );
    retirer(&connexion, UNE, second.id).unwrap();
    assert_eq!(
        textes(&en_attente(&connexion, UNE).unwrap()),
        ["Ajoute aussi l'AVIF si c'est simple."]
    );
    // Pris par la boucle : il ne se modifie ni ne se retire plus.
    let pris = prendre(&connexion, UNE, usize::MAX).unwrap();
    assert_eq!(textes(&pris), ["Ajoute aussi l'AVIF si c'est simple."]);
    assert_eq!(
        modifier(
            &connexion,
            UNE,
            premier.id,
            &json!({"role": "user", "content": "Trop tard."})
        )
        .unwrap_err()
        .code,
        Code::ArriveeDejaPartie
    );
    assert_eq!(
        retirer(&connexion, UNE, premier.id).unwrap_err().code,
        Code::ArriveeDejaPartie
    );
}

/// L'avis de la fin d'un programme attend avec les messages, part avec eux dans l'ordre, et n'en est pas un : la page ne le
/// voit pas, ne le modifie ni ne le retire.
#[test]
fn l_avis_d_un_programme_part_avec_les_messages_sans_en_etre_un() {
    let (_dossier, connexion) = base();
    deposer_un_avis(&connexion, UNE, 3, "Program 3 ended", false).unwrap();
    let id = connexion.last_insert_rowid();
    assert!(en_attente(&connexion, UNE).unwrap().is_empty());
    assert!(retirer(&connexion, UNE, id).is_err());
    assert!(modifier(&connexion, UNE, id, &json!({"role": "user", "content": "Autre."})).is_err());
    deposer(&connexion, UNE, &message("Et le PNG.")).unwrap();
    assert_eq!(textes(&en_attente(&connexion, UNE).unwrap()), ["Et le PNG."]);
    let pris = prendre(&connexion, UNE, usize::MAX).unwrap();
    assert_eq!(textes(&pris), ["Program 3 ended", "Et le PNG."]);
    assert_eq!(
        [pris[0].origine, pris[1].origine],
        [Origine::Programme, Origine::Utilisateur]
    );
    assert_eq!(pris[0].nouveau["message"]["internal"], true);
    // Le serveur coupé avant l'écriture : il attend de nouveau.
    assert_eq!(remettre(&connexion).unwrap(), 2);
    oublier_les_avis(&connexion, UNE).unwrap();
    assert_eq!(textes(&prendre(&connexion, UNE, usize::MAX).unwrap()), ["Et le PNG."]);
}

/// Le rapport d'un sous-agent resté en fond rappelle le modèle, mais pas seul : ceux qui travaillent encore sont attendus. Arrêté,
/// il est lu sans rappeler personne.
#[test]
fn le_rapport_d_un_sous_agent_attend_les_autres_pour_rappeler_le_modele() {
    let (_dossier, connexion) = base();
    deposer_un_rapport(
        &connexion,
        UNE,
        "agent-1",
        "<task id=\"agent-1\" state=\"error\">",
        false,
    )
    .unwrap();
    assert!(!un_rappel_attend(&connexion, UNE, false).unwrap());
    deposer_un_rapport(
        &connexion,
        UNE,
        "agent-2",
        "<task id=\"agent-2\" state=\"completed\">",
        true,
    )
    .unwrap();
    assert!(!un_rappel_attend(&connexion, UNE, true).unwrap());
    assert!(un_rappel_attend(&connexion, UNE, false).unwrap());
    // Une lecture finie, elle, n'attend personne.
    deposer_un_avis(&connexion, UNE, 1, "Tout est lu.", true).unwrap();
    assert!(un_rappel_attend(&connexion, UNE, true).unwrap());
    let id = connexion.last_insert_rowid();
    assert!(en_attente(&connexion, UNE).unwrap().is_empty() && retirer(&connexion, UNE, id).is_err());
    let pris = prendre(&connexion, UNE, usize::MAX).unwrap();
    assert_eq!(
        pris.iter().map(|un| un.origine).collect::<Vec<_>>(),
        [Origine::SousAgent, Origine::SousAgent, Origine::Programme]
    );
    assert_eq!(pris[0].nouveau["message"]["internal"], true);
}

/// Plus long que ce qu'une conversation garde d'un message, un rapport l'empêcherait de s'écrire pour toujours.
#[test]
fn un_rapport_trop_long_est_garde_jusqu_ou_un_message_le_peut() {
    let (_dossier, connexion) = base();
    deposer_un_rapport(&connexion, UNE, "a", &"é".repeat(crate::messages::TEXTE_MAX + 5), true).unwrap();
    let pris = prendre(&connexion, UNE, 1).unwrap();
    assert_eq!(crate::js::longueur(&textes(&pris)[0]), crate::messages::TEXTE_MAX);
}

#[test]
fn les_trois_avis_se_reconnaissent_a_leur_debut() {
    let dit = |interne: bool, contenu: &str| json!({"role": "user", "internal": interne, "content": contenu});
    for avis in [
        "<axolithe_program>\nx",
        "<axolithe_reading number=\"1\">\nx",
        "<task id=\"a\" state=\"completed\">\nx",
    ] {
        assert!(est_un_avis(&dit(true, avis)), "{avis}");
        // Le même texte, écrit par l'utilisateur, reste le sien ; rendu à un appel, c'est son résultat.
        assert!(!est_un_avis(&dit(false, avis)));
        assert!(!est_un_avis(
            &json!({"role": "tool", "tool_call_id": "a", "content": avis})
        ));
    }
    assert!(!est_un_avis(&dit(true, "Studio · Image : <task id=\"a\">")));
}

#[test]
fn chaque_message_part_une_seule_fois_et_rien_n_est_perdu_apres_un_arret() {
    let (_dossier, connexion) = base();
    for texte in ["Un.", "Deux.", "Trois."] {
        deposer(&connexion, UNE, &message(texte)).unwrap();
    }
    // Le premier seul (une réponse qui en lance une autre), puis le reste.
    let premier = prendre(&connexion, UNE, 1).unwrap();
    assert_eq!(textes(&premier), ["Un."]);
    let reste = prendre(&connexion, UNE, usize::MAX).unwrap();
    assert_eq!(textes(&reste), ["Deux.", "Trois."]);
    assert!(prendre(&connexion, UNE, usize::MAX).unwrap().is_empty());
    // Le premier écrit dans la conversation, puis le serveur coupé : les deux autres attendent de nouveau.
    effacer(&connexion, &[premier[0].id]).unwrap();
    assert_eq!(remettre(&connexion).unwrap(), 2);
    assert_eq!(textes(&en_attente(&connexion, UNE).unwrap()), ["Deux.", "Trois."]);
    vider(&connexion, UNE).unwrap();
    assert!(en_attente(&connexion, UNE).unwrap().is_empty());
}
