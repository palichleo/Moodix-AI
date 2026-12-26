//! Un appel d'outil écrit en texte se fait quand il se lit ; illisible ou coupé, le modèle apprend pourquoi et recommence,
//! et la conversation n'en garde rien.

use super::*;

const LU: &str = "Je regarde. [TOOL_CALLS]read[ARGS]{\"path\": \"notes.txt\"}";
const ABIME: &str = "Je regarde. [TOOL_CALLS]read[ARGS]{path: notes.txt}";
const POURQUOI: &str = "Your previous response was discarded because it contained a `read` tool call written as text, which could not be read, so no tool ran. If you meant to call a tool, call it with its arguments as one valid JSON object that matches its input schema. If you meant to show tool-call syntax, put it in a code block.";
const PAS_LANCE: &str = axolithe_boucle::notes::OUTIL_PAS_LANCE;

fn dite(mots: &str) -> Vec<Value> {
    // Par morceaux, comme elle arrive : l'appel est coupé au milieu.
    let milieu = mots.char_indices().nth(mots.chars().count() / 2).map_or(0, |(a, _)| a);
    vec![texte(&mots[..milieu]), texte(&mots[milieu..]), fin("stop")]
}

fn demandes(monde: &Monde) -> usize {
    monde.modele.recus.lock().unwrap().len()
}

/// Ce que le modèle lit à sa demande `rang`, après les consignes.
fn relus(monde: &Monde, rang: usize) -> Vec<String> {
    let recus = monde.modele.recus.lock().unwrap();
    let messages = recus[rang]["messages"].as_array().unwrap();
    messages[1..]
        .iter()
        .map(|m| m["content"].as_str().unwrap_or_default().to_string())
        .collect()
}

fn avec_notes(reponses: Vec<Vec<Value>>) -> Monde {
    let monde = monde(reponses);
    std::fs::write(monde.workspace.path().join("notes.txt"), "bonjour\n").unwrap();
    monde
}

#[tokio::test(flavor = "multi_thread")]
async fn un_appel_ecrit_en_texte_et_lisible_se_fait_comme_les_autres() {
    let deux = "[TOOL_CALLS]read[ARGS]{\"path\": \"notes.txt\"}[TOOL_CALLS]glob[ARGS]{\"pattern\": \"*.txt\"}";
    let refuse = vec![
        texte("Je regarde."),
        json!({"illisible": "[TOOL_CALLS]read[ARGS]{\"path\": \"notes.txt\"}"}),
    ];
    for (reponse, mots, outils) in [
        (dite(LU), "Je regarde.", vec!["read"]),
        (dite(deux), "", vec!["read", "glob"]),
        (refuse, "Je regarde.", vec!["read"]),
    ] {
        let monde = avec_notes(vec![reponse, dite("Il dit bonjour.")]);
        let fini = un_tour(&monde, "Que dit notes.txt ?").await;
        assert_eq!(fini["texte"], "Il dit bonjour.");
        assert_eq!(demandes(&monde), 2);
        assert_eq!(resultats_relus(&monde, 1)[0], "1: bonjour\n\n(End - 1 lines in total)");
        let gardes = messages(&monde).await;
        assert_eq!(gardes[1]["content"], mots);
        let faits: Vec<&str> = gardes[1]["tool_calls"]
            .as_array()
            .unwrap()
            .iter()
            .map(|a| a["function"]["name"].as_str().unwrap())
            .collect();
        assert_eq!(faits, outils);
        assert!(!json!(gardes).to_string().contains("TOOL_CALLS"), "{gardes:?}");
        // La page apprend les mots sans l'appel, avant qu'il se fasse.
        let dits = dit_sur_le_fil(&monde).await;
        let rang = |quoi: &str| dits.iter().position(|d| d["quoi"] == quoi).unwrap();
        if mots.is_empty() || dits.iter().any(|d| d["quoi"] == "texte") {
            assert_eq!(dits[rang("texte")]["texte"], mots);
            assert!(rang("texte") < rang("appel"));
        }
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn un_appel_illisible_est_explique_au_modele_qui_recommence_et_rien_n_en_reste() {
    let coupe = vec![
        delta(
            json!({"tool_calls": [{"index": 0, "id": "c", "function": {"name": "read", "arguments": "{\"path\": \"no"}}]}),
        ),
        fin("stop"),
    ];
    let refuse = vec![
        texte("Je regarde."),
        json!({"illisible": "[TOOL_CALLS]read[ARGS]{path"}),
    ];
    for ratee in [dite(ABIME), refuse, coupe] {
        let monde = avec_notes(vec![
            ratee,
            vec![appels(&[("read", json!({"path": "notes.txt"}))]), fin("tool_calls")],
            dite("Il dit bonjour."),
        ]);
        let fini = un_tour(&monde, "Que dit notes.txt ?").await;
        assert_eq!(fini["texte"], "Il dit bonjour.");
        assert_eq!(relus(&monde, 1), ["Que dit notes.txt ?", POURQUOI]);
        // Lue une fois : la demande suivante ne la redit pas.
        assert_eq!(relus(&monde, 2)[0], "Que dit notes.txt ?");
        assert!(!relus(&monde, 2).contains(&POURQUOI.to_string()));
        let gardes = messages(&monde).await;
        let roles: Vec<&str> = gardes.iter().map(|m| m["role"].as_str().unwrap()).collect();
        assert_eq!(roles, ["user", "assistant", "tool", "assistant"], "{gardes:?}");
        assert_eq!(gardes[1]["content"], "");
        assert!(dit_sur_le_fil(&monde).await.iter().any(|d| d["quoi"] == "redemande"));
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn illisible_quatre_fois_de_suite_la_reponse_finit_et_le_dit() {
    // Écrit en texte : ses mots restent, avec la phrase d'un outil pas lancé.
    let monde = avec_notes(vec![dite(ABIME); 5]);
    let fini = un_tour_qui_finit(&monde, "Que dit notes.txt ?").await;
    assert_eq!((&fini["etat"], demandes(&monde)), (&json!("fini"), 4));
    assert_eq!(fini["texte"], format!("Je regarde.\n\n{PAS_LANCE}"));
    // Que le moteur n'a pas su relire : son erreur, comme avant.
    let monde = avec_notes(vec![vec![json!({"illisible": "[TOOL_CALLS]read[ARGS]{path"})]; 5]);
    let fini = un_tour_qui_finit(&monde, "Que dit notes.txt ?").await;
    assert_eq!((&fini["etat"], demandes(&monde)), (&json!("echec"), 4));
    assert_eq!(fini["fin"]["code"], "boucle-moteur-illisible");
    // Une réponse lue entre-temps remet le compte à zéro.
    let mut reponses = vec![dite(ABIME); 3];
    reponses.push(vec![
        appels(&[("read", json!({"path": "notes.txt"}))]),
        fin("tool_calls"),
    ]);
    reponses.extend(vec![dite(ABIME); 3]);
    reponses.push(dite("Il dit bonjour."));
    let monde = avec_notes(reponses);
    assert_eq!(un_tour(&monde, "Que dit notes.txt ?").await["texte"], "Il dit bonjour.");
    assert_eq!(demandes(&monde), 8);
}

#[tokio::test(flavor = "multi_thread")]
async fn un_exemple_dans_du_code_et_un_texte_coupe_ne_sont_pas_redemandes() {
    let exemple = format!("Voici la forme :\n\n```\n{LU}\n```\n\nEt en ligne : `{ABIME}`.");
    let monde = avec_notes(vec![dite(&exemple)]);
    assert_eq!(un_tour(&monde, "Montre un appel d'outil.").await["texte"], exemple);
    assert_eq!(demandes(&monde), 1);
    // Coupée à sa longueur maximale, même dans un appel écrit en texte : ce qui le précède reste, sans rien relancer.
    let monde = avec_notes(vec![vec![texte(ABIME), fin("length")]]);
    let fini = un_tour(&monde, "Que dit notes.txt ?").await;
    assert_eq!((&fini["texte"], demandes(&monde)), (&json!("Je regarde."), 1));
}

#[tokio::test(flavor = "multi_thread")]
async fn un_message_ecrit_entre_temps_se_lit_apres_l_explication() {
    let mut ratee = dite(ABIME);
    ratee.insert(0, attendre());
    let monde = avec_notes(vec![ratee, dite("Bonjour, en bref.")]);
    let tour = commencer(&monde, "Que dit notes.txt ?").await;
    attendre_la_demande(&monde, 0).await;
    monde.boucle.commencer(nouveau("En bref.")).await.unwrap();
    monde.modele.porte.notify_one();
    attendre_l_etat(&monde.boucle, &tour, "fini").await;
    assert_eq!(relus(&monde, 1), ["Que dit notes.txt ?", POURQUOI, "En bref."]);
    assert_eq!(
        echanges(&monde).await,
        [
            "user : Que dit notes.txt ?",
            "user : En bref.",
            "assistant : Bonjour, en bref."
        ]
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn arretee_pendant_qu_elle_se_refait_la_reponse_rend_le_message() {
    let monde = avec_notes(vec![dite(ABIME), vec![attendre()]]);
    let tour = commencer(&monde, "Que dit notes.txt ?").await;
    attendre_la_demande(&monde, 1).await;
    monde.boucle.arreter(&tour).await.unwrap();
    let fini = attendre_l_etat(&monde.boucle, &tour, "interrompu").await;
    assert_eq!(fini["fin"]["rendu"], true, "{fini}");
    assert_eq!(echanges(&monde).await, ["user : Que dit notes.txt ?"]);
    assert_eq!(messages(&monde).await.len(), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn un_sous_agent_recommence_aussi() {
    let monde = avec_notes(vec![
        task("explore", "Lis notes.txt."),
        dite(ABIME),
        dite(LU),
        dite("Il dit bonjour."),
        dite("Fini."),
    ]);
    assert_eq!(un_tour(&monde, "Que dit notes.txt ?").await["texte"], "Fini.");
    assert_eq!(relus(&monde, 2)[1], POURQUOI);
    assert_eq!(resultats_relus(&monde, 3), ["1: bonjour\n\n(End - 1 lines in total)"]);
    let rapport = resultats_relus(&monde, 4).pop().unwrap();
    assert!(
        rapport.contains("<task_result>\nIl dit bonjour.\n</task_result>"),
        "{rapport}"
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn une_ecriture_trop_longue_est_expliquee_deux_fois_puis_l_erreur_se_dit() {
    let mut coupee = ecriture_coupee();
    coupee.push(json!({"choices": [], "usage": {"prompt_tokens": 100, "completion_tokens": 4096}}));
    let demande = || {
        let mut message = nouveau("Fais une page.");
        message.demande.thinking = serde_json::from_value(json!(false)).unwrap();
        message
    };
    let finir = async |monde: &Monde| {
        let vue = monde.boucle.commencer(demande()).await.unwrap();
        let id = vue["id"].as_str().unwrap().to_string();
        attendre_la_vue(&monde.boucle, &id, "le tour fini", |vue| {
            ["fini", "echec"].contains(&vue["etat"].as_str().unwrap())
        })
        .await
    };
    let monde = avec_notes(vec![
        coupee.clone(),
        coupee.clone(),
        vec![texte("En deux fois."), fin("stop")],
    ]);
    assert_eq!(finir(&monde).await["texte"], "En deux fois.");
    let pourquoi = "Your previous response was discarded because it reached the output token limit after 4096 tokens. It stopped inside the arguments of a `write` call, so no tool ran. Split long content or edits into several smaller tool calls.";
    for rang in [1, 2] {
        assert_eq!(relus(&monde, rang), ["Fais une page.", pourquoi]);
    }
    assert_eq!(messages(&monde).await.len(), 2);
    let monde = avec_notes(vec![coupee; 4]);
    let fini = finir(&monde).await;
    assert_eq!((&fini["etat"], demandes(&monde)), (&json!("echec"), 3));
    assert_eq!(fini["fin"]["code"], "boucle-appel-coupe");
    assert!(!monde.workspace.path().join("entier.txt").exists());
}

#[tokio::test(flavor = "multi_thread")]
async fn une_reflexion_coupee_est_redemandee_en_disant_quoi_faire() {
    let monde = avec_notes(vec![
        vec![delta(json!({"reasoning_content": "Voyons."})), fin("length")],
        dite("Voilà."),
    ]);
    assert_eq!(un_tour(&monde, "Raconte.").await["texte"], "Voilà.");
    assert_eq!(
        relus(&monde, 1)[1],
        "Your previous response was discarded because it reached the output token limit. Use what you already have. Choose one concrete next step, a tool call or your answer, and do not restart the analysis."
    );
}
