//! L'index suit la base : ce qui change, ce qui part, ce qui revient, et les numéros qui ne bougent pas.

use rusqlite::params;
use serde_json::json;

use super::super::index::{echanges, inscrire_ce_qui_manque, remplir};
use super::super::{Ancienne, indices, passages, proches};
use super::{Lieu, axolithe, lui};
use crate::conversations::{self, Raison};

const UNE: &str = "11111111-2222-4333-8444-555555555555";
const DEUX: &str = "22222222-2222-4333-8444-555555555555";

/// Un mot qu'aucun autre `n` ne partage, même par sa racine.
fn mot(n: u8) -> String {
    format!("{}{}zorbe", char::from(b'a' + n / 26), char::from(b'a' + n % 26))
}

#[test]
fn un_echange_ne_garde_que_les_mots_visibles() {
    let messages = [
        json!({"role": "user", "content": [{"type": "text", "text": "Un phare."}, {"type": "image_url", "file": "original-secret.png"}]}),
        json!({"role": "assistant", "content": "Je regarde.", "reasoning_content": "pensee", "tool_calls": [
            {"id": "a", "type": "function", "function": {"name": "read", "arguments": "{\"path\":\"chemin\"}"}}]}),
        json!({"role": "tool", "tool_call_id": "a", "content": "resultat"}),
        json!({"role": "user", "content": "note interne", "internal": true}),
        axolithe("Voilà."),
        lui("Merci."),
    ];
    let echanges = echanges(&messages);
    assert_eq!(echanges.len(), 2);
    assert_eq!(
        (echanges[0].lui.as_str(), echanges[0].axolithe.as_str()),
        ("Un phare.", "Je regarde.\nVoilà.")
    );
    assert_eq!(
        (echanges[1].lui.as_str(), echanges[1].axolithe.as_str()),
        ("Merci.", "")
    );
}

/// « Modifier », « Régénérer », un échange de plus : l'index suit, et un numéro donné au modèle ouvre toujours le même endroit.
#[test]
fn les_numeros_ne_changent_pas_et_un_numero_retire_n_est_jamais_redonne() {
    let lieu = Lieu::new();
    lieu.ecrire(
        UNE,
        &[lui("phare"), axolithe("tempete"), lui("chalutier"), axolithe("mouette")],
    );
    let [(_, premier), (_, second)] = [lieu.trouver("phare")[0].clone(), lieu.trouver("chalutier")[0].clone()];
    // Régénérer la dernière réponse.
    lieu.ecrire(
        UNE,
        &[lui("phare"), axolithe("tempete"), lui("chalutier"), axolithe("goeland")],
    );
    assert_eq!(lieu.trouver("goeland"), [(UNE.to_string(), second)]);
    assert_eq!(lieu.trouver("mouette"), []);
    // Modifier le premier message retire la suite.
    lieu.ecrire(UNE, &[lui("balise")]);
    assert_eq!(lieu.trouver("balise"), [(UNE.to_string(), premier)]);
    for parti in ["phare", "tempete", "chalutier", "goeland"] {
        assert_eq!(lieu.trouver(parti), [], "{parti}");
    }
    lieu.ecrire(UNE, &[lui("balise"), axolithe("rocher"), lui("epave")]);
    assert!(lieu.trouver("epave")[0].1 > second);
}

#[test]
fn seul_l_echange_qui_change_se_reecrit() {
    let lieu = Lieu::new();
    let mut messages: Vec<_> = (0..20)
        .flat_map(|n| [lui(&format!("question{n}")), axolithe(&format!("reponse{n}"))])
        .collect();
    lieu.ecrire(UNE, &messages);
    let ecrits = |lieu: &Lieu| lieu.base.tenir().total_changes();
    let avant = ecrits(&lieu);
    lieu.ecrire(UNE, &messages);
    // La ligne de la conversation, seule.
    assert_eq!(ecrits(&lieu) - avant, 1);
    messages.push(lui("encore"));
    lieu.ecrire(UNE, &messages);
    let connexion = lieu.base.tenir();
    let compte = |sql: &str| connexion.query_row(sql, [], |ligne| ligne.get::<_, i64>(0)).unwrap();
    assert_eq!(compte("SELECT COUNT(*) FROM passages"), 21);
    assert_eq!(compte("SELECT COUNT(*) FROM passages_mots"), 21);
}

#[test]
fn la_corbeille_un_sous_agent_et_la_conversation_en_cours_ne_sortent_jamais() {
    let lieu = Lieu::new();
    lieu.ecrire(UNE, &[lui("phare"), axolithe("tempete")]);
    let numero = lieu.trouver("phare")[0].1;
    {
        let connexion = lieu.base.tenir();
        assert!(
            passages::chercher(&connexion, &["phare".into()], UNE, 5)
                .unwrap()
                .is_empty()
        );
        assert_eq!(passages::ouvrir(&connexion, numero, UNE).unwrap(), None);
        assert!(!passages::une_autre(&connexion, UNE).unwrap());
        assert!(conversations::mettre_a_la_corbeille(&connexion, UNE, Raison::Utilisateur, "").unwrap());
        assert_eq!(passages::ouvrir(&connexion, numero, "").unwrap(), None);
        assert!(!passages::une_autre(&connexion, DEUX).unwrap());
    }
    assert_eq!(lieu.trouver("phare"), []);
    // Rendue, elle revient, sous le même numéro.
    conversations::rendre(&lieu.base.tenir(), Some(&json!(UNE)), "").unwrap();
    assert_eq!(lieu.trouver("phare"), [(UNE.to_string(), numero)]);
    let ouverte = passages::ouvrir(&lieu.base.tenir(), numero, "").unwrap().unwrap();
    assert_eq!(
        ouverte.messages,
        [(true, "phare".to_string()), (false, "tempete".to_string())]
    );
    // Un sous-agent s'écrit, puis reçoit son parent ; ses réponses suivantes ne s'inscrivent pas non plus.
    lieu.ecrire(DEUX, &[lui("consigne")]);
    crate::sous_agents::poser(&lieu.base.tenir(), DEUX, UNE, "a").unwrap();
    assert_eq!(lieu.trouver("consigne"), []);
    lieu.ecrire(DEUX, &[lui("consigne"), axolithe("rapport")]);
    assert_eq!(lieu.trouver("rapport"), []);
    assert!(!passages::une_autre(&lieu.base.tenir(), UNE).unwrap());
}

/// Ni passage, ni mot, ni indice ; et le fichier de la base ne porte plus le mot nulle part dans l'index.
#[test]
fn effacee_une_conversation_ne_laisse_aucune_trace_dans_l_index() {
    let lieu = Lieu::new();
    lieu.ecrire(DEUX, &[lui("un autre sujet"), axolithe("d'accord")]);
    // Écrite plusieurs fois, comme une réponse qui s'allonge : ses versions d'avant doivent partir aussi.
    for fin in ["zyxomatique", "zyxomatique quaternion", "quaternion"] {
        lieu.ecrire(UNE, &[lui("chrysanthemum"), axolithe(fin)]);
    }
    let numero = lieu.trouver("quaternion")[0].1;
    let connexion = lieu.base.tenir();
    let visee = Ancienne {
        conversation: UNE.into(),
        numero,
        titre: "chrysanthemum".into(),
        le: "2026-10-12".into(),
    };
    indices::poser(&connexion, DEUX, 0, "un autre sujet", &[visee]).unwrap();
    let porte = |mot: &str| -> bool {
        let table = |sql: &str| {
            connexion
                .query_row(sql, [mot], |ligne| ligne.get::<_, bool>(0))
                .unwrap()
        };
        table("SELECT EXISTS (SELECT 1 FROM passages_mots_data WHERE instr(block, CAST(?1 AS BLOB)) > 0)")
            || table("SELECT EXISTS (SELECT 1 FROM passages_mots_content WHERE instr(c0 || c1, ?1) > 0)")
    };
    // Une version d'avant part dès la suivante.
    assert!(porte("hrysanthemu") && porte("uaternio") && !porte("yxomatiqu"));
    assert_eq!(indices::lire(&connexion, DEUX).unwrap().len(), 1);
    conversations::mettre_a_la_corbeille(&connexion, UNE, Raison::Utilisateur, "").unwrap();
    conversations::effacer(&connexion, UNE, "user", "effacée", "").unwrap();
    for mot in ["hrysanthemu", "uaternio", "yxomatiqu"] {
        assert!(!porte(mot), "{mot}");
    }
    assert!(indices::lire(&connexion, DEUX).unwrap().is_empty());
    let restent: i64 = connexion
        .query_row(
            "SELECT COUNT(*) FROM passages WHERE conversation = ?1",
            params![UNE],
            |ligne| ligne.get(0),
        )
        .unwrap();
    assert_eq!(restent, 0);
}

/// Les conversations d'avant se remplissent par morceaux, les plus récentes d'abord ; un arrêt entre deux n'en perd aucune, et
/// une réponse écrite pendant ce temps n'y manque pas.
#[test]
fn le_remplissage_reprend_ou_il_en_etait() {
    let lieu = Lieu::new();
    let id = |n: usize| format!("{n:08}-2222-4333-8444-555555555555");
    for n in 0..5 {
        lieu.ecrire(&id(n.into()), &[lui(&mot(n))]);
    }
    {
        let connexion = lieu.base.tenir();
        connexion.execute_batch("DELETE FROM passages").unwrap();
        inscrire_ce_qui_manque(&connexion).unwrap();
        connexion
            .execute(
                "UPDATE conversations SET modifie_le = '2027' WHERE id = ?1",
                params![id(3)],
            )
            .unwrap();
    }
    assert!(remplir(&mut lieu.base.tenir(), 1).unwrap());
    assert_eq!(lieu.trouver(&mot(3)).len(), 1);
    assert_eq!(lieu.trouver(&mot(1)), []);
    // Celle-ci s'écrit avant son tour.
    lieu.ecrire(&id(1), &[lui(&mot(1)), axolithe("suite1")]);
    while remplir(&mut lieu.base.tenir(), 1).unwrap() {}
    for n in 0..5 {
        assert_eq!(lieu.trouver(&mot(n)).len(), 1, "{n}");
    }
    assert_eq!(lieu.trouver("suite1").len(), 1);
    assert!(!remplir(&mut lieu.base.tenir(), 1).unwrap());
}

#[test]
fn l_indice_reste_avec_son_message_et_part_quand_il_change() {
    let lieu = Lieu::new();
    let nom = |n: u8| format!("{n:08}-2222-4333-8444-555555555555");
    for n in 0..30 {
        lieu.ecrire(
            &nom(n),
            &[
                lui(&format!(
                    "Range le dossier {} avec le mot {} dedans",
                    mot(n),
                    mot(n + 40)
                )),
                axolithe("Fait."),
            ],
        );
    }
    let demande = format!("Reprends {} et {}", mot(7), mot(47));
    let messages = [lui("Bonjour"), axolithe("Oui ?"), lui(&demande)];
    lieu.ecrire(UNE, &messages);
    let trouvees = proches(&lieu.base.tenir(), &demande, UNE).unwrap();
    assert_eq!(trouvees.len(), 1);
    assert_eq!(trouvees[0].conversation, nom(7));
    assert_eq!(trouvees[0].titre, format!("Range le dossier {} avec le mot", mot(7)));
    indices::poser(&lieu.base.tenir(), UNE, 1, &demande, &trouvees).unwrap();
    let attendu = format!(
        "\n\n[Added by Axolithe. Earlier conversations with some of these words, maybe unrelated: {} « Range le dossier {} avec \
         le mot » (2026-10-12). If the user refers to one of them, open it with recall before answering. Otherwise ignore them and \
         do not mention them.]",
        trouvees[0].numero,
        mot(7)
    );
    let lus = |lieu: &Lieu| indices::lire(&lieu.base.tenir(), UNE).unwrap();
    assert_eq!(lus(&lieu).into_iter().collect::<Vec<_>>(), [(1, attendu)]);
    // La réponse, un message de plus, celle-là renommée ou à la corbeille : le même, au même endroit.
    let mut suite = messages.to_vec();
    suite.extend([axolithe("Voici."), lui("Merci")]);
    lieu.ecrire(UNE, &suite);
    let avant = lus(&lieu);
    lieu.base
        .tenir()
        .execute("UPDATE conversations SET titre_montre = 'x', titre_donne = 'auto'", [])
        .unwrap();
    conversations::mettre_a_la_corbeille(&lieu.base.tenir(), &nom(7), Raison::Utilisateur, "").unwrap();
    assert_eq!(lus(&lieu), avant);
    assert_eq!(avant.len(), 1);
    // Régénérer le garde ; modifier le message le retire.
    lieu.ecrire(UNE, &messages);
    assert_eq!(lus(&lieu), avant);
    lieu.ecrire(UNE, &[lui("Bonjour"), axolithe("Oui ?"), lui("Autre chose")]);
    assert!(lus(&lieu).is_empty());
}
