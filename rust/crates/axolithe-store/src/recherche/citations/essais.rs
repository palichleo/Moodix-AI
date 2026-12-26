use std::collections::HashSet;

use super::*;

/// Une recherche où `7` part ou a changé ; `8` existe, `9` n'existe plus.
fn soin(souvenirs: Option<&[&str]>) -> Soin {
    Soin {
        visee: Some("a".into()),
        effacee: true,
        siens: HashSet::from([6, 7]),
        partis: HashSet::from([7]),
        titre: String::new(),
        connus: HashSet::from([6, 7, 8]),
        existent: HashSet::new(),
        souvenirs: souvenirs.map(|gardes| gardes.iter().map(ToString::to_string).collect()),
    }
}

#[test]
fn d_une_recherche_ne_reste_que_ce_qui_est_prouve_d_une_autre_conversation() {
    let sept = "[7] 2026-12-26\nUser: a\n\nsuite de a\nYou: b";
    let huit = "[8] 2026-12-25\nUser: c\n\nsuite de c";
    let neuf = "[9] 2026-12-25\nUser: d";
    for (dit, reste) in [
        (format!("{sept}\n\n{huit}"), format!("{EFFACEE_ICI}\n\n{huit}")),
        (format!("{huit}\n\n{sept}"), format!("{huit}\n\n{EFFACEE_ICI}")),
        // Un numéro inconnu, ou deux fois le même (l'un des deux est peut-être écrit dans un message).
        (
            format!("{sept}\n\n{neuf}\n\n{huit}"),
            format!("{EFFACEE_ICI}\n\n{huit}"),
        ),
        (format!("{sept}\n\n{huit}\n\n{huit}"), EFFACEE_ICI.into()),
        // Coupé en son milieu, plus rien ne dit où finit chacun.
        (
            format!("{huit}\n\n... full output not saved ...\n\n{sept}"),
            EFFACEE_ICI.into(),
        ),
    ] {
        assert_eq!(
            soin(None).resultat(&dit, false).as_deref(),
            Some(reste.as_str()),
            "{dit}"
        );
    }
    // Rien d'elle : pas un octet ne change, le moteur n'a rien à relire.
    for dit in [huit, neuf, RIEN, "[7] pas une date"] {
        assert_eq!(soin(None).resultat(dit, false), None, "{dit}");
    }
    // Montrée par l'étape, son numéro déjà perdu.
    assert_eq!(soin(None).resultat(neuf, true).as_deref(), Some(EFFACEE_ICI));
}

#[test]
fn un_souvenir_parti_quitte_la_recherche_les_autres_y_restent() {
    let dit = format!("Kept:\n- Aime le vert (everywhere)\n- Court (le soir) (this project)\n\n{RIEN}");
    let restent = |gardes: &[&str]| soin(Some(gardes)).resultat(&dit, false);
    assert_eq!(restent(&["Aime le vert", "Court (le soir)"]), None);
    let un = format!("Kept:\n- Court (le soir) (this project)\n\n{RIEN}");
    assert_eq!(restent(&["Court (le soir)"]), Some(un));
    assert_eq!(restent(&[]).as_deref(), Some(RIEN));
}

/// Une page, ou un tour, en retard n'y remet pas ce que la base a retiré ; le résultat d'une recherche encore sans réponse y entre.
#[test]
fn ce_qui_a_ete_retire_ne_revient_pas_et_une_recherche_finie_prend_la_place_de_celle_qui_se_faisait() {
    let dossier = tempfile::tempdir().unwrap();
    let base = crate::Base::ouvrir(&dossier.path().join("axolithe.sqlite")).unwrap();
    let messages = |dit: &str, vue: Value| {
        let appel =
            json!({"id": "r", "type": "function", "function": {"name": "recall", "arguments": "{\"words\":[\"a\"]}"}});
        let etape = json!({"genre": "cherche", "ms": 1, "resume": "a", "appel": "r", "conversations": vue});
        vec![
            json!({"role": "assistant", "content": "", "tool_calls": [appel], "etapes": [etape]}),
            json!({"role": "tool", "tool_call_id": "r", "content": dit}),
        ]
    };
    let ecrits = |gardes: &[Value], neufs: &[Value]| {
        let mut neufs = neufs.to_vec();
        a_l_ecriture(&base.tenir(), gardes, &mut neufs).unwrap();
        neufs
    };
    let retire = messages(EFFACEE_ICI, json!([Vue::effacee().json()]));
    let vieux = messages("Kept:\n- un mot (everywhere)", json!([]));
    assert_eq!(ecrits(&retire, &vieux), retire);
    let en_cours = messages(r#"{"status":"cancelled","unanswered":true}"#, json!([]));
    assert_eq!(ecrits(&en_cours, &vieux), vieux);
}
