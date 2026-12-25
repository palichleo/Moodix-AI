use super::*;
use serde_json::json;

use crate::compaction::estimation;
use crate::compaction::niveau_un::couverte;
use crate::compaction::vue::vue;

fn appelle(id: &str, nom: &str, arguments: Value) -> Value {
    json!({"role": "assistant", "content": "", "tool_calls": [
        {"id": id, "type": "function", "function": {"name": nom, "arguments": arguments.to_string()}}
    ]})
}

fn rend(id: &str, contenu: &str) -> Value {
    json!({"role": "tool", "tool_call_id": id, "content": contenu})
}

fn effacables() -> Vec<String> {
    ["read", "grep", "shell"].map(String::from).to_vec()
}

fn tel_quel(n: u64) -> u64 {
    n
}

/// Une longue tâche : le même fichier lu deux fois, des recherches, une commande en cours.
fn tache() -> Vec<Value> {
    let gros = "x".repeat(3_000);
    vec![
        json!({"role": "system", "content": "Consignes."}),
        json!({"role": "user", "content": "Corrige a.rs, puis lance les essais."}),
        appelle("a", "read", json!({"path": "a.rs"})),
        rend("a", &gros),
        appelle("b", "grep", json!({"pattern": "fn"})),
        rend("b", &gros),
        appelle("c", "read", json!({"path": "a.rs"})),
        rend("c", &gros),
        json!({"role": "assistant", "content": "Je lance les essais."}),
        json!({"role": "user", "content": "Vas-y."}),
        appelle("d", "shell", json!({"command": "cargo test"})),
        rend("d", &gros),
    ]
}

fn poser(messages: &[Value], fait: &Allegement) -> Vec<Value> {
    let mut marques = messages.to_vec();
    for (rang, marque) in &fait.marques {
        marques[*rang]["allege"] = marque.json();
    }
    marques
}

/// Ce qu'un résumé remplace n'est plus dans la demande : l'alléger se disait fait, et la demande restait aussi longue.
#[test]
fn rien_n_est_allege_dans_ce_qu_un_resume_remplace() {
    let mut messages = tache();
    messages[8]["allege"] = json!({"resume": "Résumé."});
    messages[8]["reasoning_content"] = json!("Voyons. ".repeat(100));
    let apres = |messages: &[Value]| estimation::messages(&vue(messages));
    let taille = apres(&messages);
    let fait = alleger(&Entree {
        messages: &messages,
        taille,
        cible: 0,
        effacables: &effacables(),
        corrige: &tel_quel,
        reflexions: true,
        travail: true,
    });
    let rangs: Vec<usize> = fait.marques.iter().map(|(rang, _)| *rang).collect();
    assert_eq!(rangs, [8]);
    // La taille annoncée est la vraie, et le résumé est toujours là.
    assert_eq!(fait.apres, apres(&poser(&messages, &fait)));
    assert!(fait.marques[0].1.resume.is_some());
    assert_eq!(sans_perte(&messages), Niveau1::default());
}

#[test]
fn le_niveau_1_suffit_alors_rien_d_autre_ne_part() {
    let messages = tache();
    let taille = estimation::messages(&messages);
    // La cible est atteinte par le seul niveau 1 : la lecture couverte part, rien d'autre.
    let fait = alleger(&Entree {
        messages: &messages,
        taille,
        cible: taille - 500,
        effacables: &effacables(),
        corrige: &tel_quel,
        reflexions: true,
        travail: true,
    });
    assert_eq!(fait.marques.len(), 1);
    assert_eq!(fait.marques[0].0, 3);
    assert_eq!(fait.marques[0].1.texte.as_deref(), Some(couverte("a.rs").as_str()));
    assert_eq!((fait.lectures, fait.resultats), (1, 0));
    assert!(fait.apres <= taille - 500);
}

#[test]
fn le_niveau_1_part_toujours_en_entier_puis_le_niveau_2_jusqu_a_la_cible() {
    let messages = tache();
    let taille = estimation::messages(&messages);
    let fait = alleger(&Entree {
        messages: &messages,
        taille,
        cible: taille - 1_500,
        effacables: &effacables(),
        corrige: &tel_quel,
        reflexions: true,
        travail: true,
    });
    let rangs: Vec<usize> = fait.marques.iter().map(|(rang, _)| *rang).collect();
    // La lecture couverte (niveau 1), puis le plus vieux résultat qui reste (la recherche) ; jamais la commande en
    // cours, jamais un message de l'utilisateur.
    assert_eq!(rangs, vec![3, 5]);
    assert_eq!((fait.lectures, fait.resultats), (1, 1));
    assert!(fait.apres <= taille - 1_500);
    let allegee = poser(&messages, &fait);
    assert!(fait.marques.iter().all(|(rang, _)| messages[*rang]["role"] == "tool"));
    // Le modèle relit autant de messages, chaque appel suivi de son résultat : la demande reste valable.
    let vu = vue(&allegee);
    assert_eq!(vu.len(), messages.len());
    let demande = json!({"messages": vu});
    let charge = crate::corps::charge(&demande, false, &json!(4096), false).expect("demande valable");
    assert_eq!(charge["messages"].as_array().map(Vec::len), Some(messages.len()));
    for rang in [1, 9] {
        assert_eq!(vu[rang], messages[rang], "message de l'utilisateur {rang}");
    }
}

/// Tant qu'un résumé peut recopier ce qu'il y a trouvé, le travail en cours reste entier, au-delà de la cible s'il le faut.
#[test]
fn le_travail_en_cours_ne_part_que_sans_resume() {
    let mut messages = tache();
    // Un premier travail fini, puis un second : une lecture, une recherche, une commande en cours.
    messages.extend(
        tache()
            .into_iter()
            .skip(1)
            .filter(|m| m["content"] != "Je lance les essais."),
    );
    for (rang, message) in messages.iter_mut().enumerate() {
        if message["tool_calls"].is_array() {
            message["reasoning_content"] = json!(format!("{rang} ").repeat(400));
        }
    }
    let partent = |travail: bool| -> Vec<usize> {
        let fait = alleger(&Entree {
            messages: &messages,
            taille: estimation::messages(&messages),
            cible: 0,
            effacables: &effacables(),
            corrige: &tel_quel,
            reflexions: true,
            travail,
        });
        fait.marques.iter().map(|(rang, _)| *rang).collect()
    };
    let fini = messages
        .iter()
        .position(|m| m["content"] == "Je lance les essais.")
        .unwrap();
    let couvertes = |rangs: &[usize]| rangs.iter().filter(|rang| **rang > fini).count();
    let sans = partent(false);
    assert!(sans.iter().any(|rang| *rang < fini));
    // Seule une lecture couverte par une plus récente (niveau 1) part du travail en cours : elle ne fait rien perdre.
    assert_eq!(couvertes(&sans), 1);
    assert!(couvertes(&partent(true)) > 4);
}

#[test]
fn rien_a_alleger_ne_pose_rien() {
    let messages = vec![
        json!({"role": "user", "content": "Bonjour."}),
        json!({"role": "assistant", "content": "Bonjour !"}),
        json!({"role": "user", "content": "Encore."}),
    ];
    let fait = alleger(&Entree {
        messages: &messages,
        taille: 50_000,
        cible: 10,
        effacables: &effacables(),
        corrige: &tel_quel,
        reflexions: true,
        travail: true,
    });
    assert!(fait.vide());
    assert_eq!(fait.apres, 50_000);
}

#[test]
fn les_reflexions_d_avant_partent_apres_les_resultats_et_seulement_pour_un_modele_local() {
    let longue = "Je réfléchis longuement. ".repeat(300);
    let mut messages = tache();
    messages[8]["reasoning_content"] = json!(longue);
    messages.push(json!({"role": "assistant", "content": "Les essais passent.", "reasoning_content": longue}));
    messages.push(json!({"role": "user", "content": "Merci."}));
    let taille = estimation::messages(&messages);
    let liste = effacables();
    let entree = |reflexions: bool| Entree {
        messages: &messages,
        taille,
        cible: taille - 8_000,
        effacables: &liste,
        corrige: &tel_quel,
        reflexions,
        travail: true,
    };
    // Local : la lecture couverte, les vieux résultats, puis les réflexions d'avant le dernier message, la plus
    // ancienne d'abord.
    let local = alleger(&entree(true));
    assert_eq!((local.lectures, local.resultats, local.reflexions), (1, 3, 2));
    let reflechies: Vec<usize> = local
        .marques
        .iter()
        .filter(|(_, marque)| marque.sans_reflexion)
        .map(|(rang, _)| *rang)
        .collect();
    assert_eq!(reflechies, vec![8, 12]);
    // Un modèle distant ne relit pas les réflexions : rien à gagner là.
    let distant = alleger(&entree(false));
    assert_eq!(distant.reflexions, 0);
    assert!(distant.marques.iter().all(|(_, marque)| !marque.sans_reflexion));
}
