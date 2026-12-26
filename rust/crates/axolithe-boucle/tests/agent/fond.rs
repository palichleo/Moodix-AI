//! Parler pendant que des sous-agents travaillent : un message les laisse en fond, chacun rend son rapport une fois, et Axolithe
//! reprend la parole une seule fois, quand le dernier a fini. Leurs questions, leur arrêt, et ce qui en reste quand Axolithe
//! s'arrête.

use super::*;
use axolithe_boucle::conduite::Modifier;
use axolithe_outils::sous_agent::en_fond;
use std::sync::atomic::Ordering;

const PRINCIPALE: &str = "Compare mes devis.";
const AUTRE_CHOSE: &str = "C'est quoi, le HT ?";
const HT: &str = "Le HT est sans la taxe.";
const TABLEAU: &str = "Voici le tableau.";

fn dit(mots: &str) -> Vec<Value> {
    vec![texte(mots), fin("stop")]
}

/// Une réponse qui attend la porte `nom`.
fn quand(nom: &str, reponse: Vec<Value>) -> Vec<Value> {
    [vec![json!({"attendre": nom})], reponse].concat()
}

/// Un modèle en ligne, qui en sert plusieurs à la fois : la conversation principale confie un travail à chacun de `agents`, puis dit
/// `suite`. Chaque agent rend « Rapport <nom>. » une fois sa porte ouverte.
fn monde_en_fond(agents: &[&str], suite: Vec<Vec<Value>>) -> Monde {
    let monde = monde([vec![plusieurs_task(agents)], suite].concat());
    *monde.modele.chez.lock().unwrap() = Some(axolithe_boucle::accords::Fournisseur::local());
    for nom in agents {
        fera(&monde, nom, vec![quand(nom, dit(&format!("Rapport {nom}.")))]);
    }
    monde
}

/// Ce que l'agent `nom` répondra, demande après demande.
fn fera(monde: &Monde, nom: &str, reponses: Vec<Vec<Value>>) {
    let mut a_chacun = monde.modele.a_chacun.lock().unwrap();
    a_chacun.insert(format!("Fais {nom}."), reponses);
}

fn ouvrir(monde: &Monde, nom: &str) {
    monde.modele.porte_de(nom).annuler();
}

/// Les demandes que la conversation principale a faites au modèle : ce que chacune donnait à lire, sans les consignes.
fn demandes(monde: &Monde) -> Vec<Vec<Value>> {
    let recus = monde.modele.recus.lock().unwrap();
    let messages = recus.iter().map(|recu| recu["messages"].as_array().unwrap());
    messages
        .map(|messages| messages.iter().filter(|m| m["role"] != "system").cloned().collect())
        .filter(|lus: &Vec<Value>| {
            let premier = lus[0]["content"].as_str().unwrap_or_default();
            !premier.starts_with(axolithe_outils::sous_agent::DEBUT)
        })
        .collect()
}

async fn attendre_les_demandes(monde: &Monde, combien: usize) -> Vec<Vec<Value>> {
    attendre_que(&format!("{combien} demandes de la principale"), async || {
        let vues = demandes(monde);
        if vues.len() >= combien {
            Ok(vues)
        } else {
            Err(vues.len())
        }
    })
    .await
}

/// Les agents au travail : chacun a fait sa première demande au modèle.
async fn au_travail(monde: &Monde, combien: usize) {
    attendre_la_demande(monde, combien).await;
    attendre_les_sous_agents(monde, combien).await;
}

/// La conversation de l'agent `nom`.
async fn agent(monde: &Monde, nom: &str) -> String {
    let consigne = format!("Fais {nom}.");
    for enfant in sous_agents(monde).await {
        let id = enfant.clone();
        let lus = move |c: &mut _| axolithe_store::conversations::messages_de(c, &id);
        let lus = monde.services.base.faire(lus).await.unwrap();
        if lus[0]["content"].as_str().unwrap().ends_with(&consigne) {
            return enfant;
        }
    }
    panic!("pas d'agent « {nom} »");
}

/// Sa vue pendant qu'il est en fond, une fois que `est` la reconnaît.
async fn en_fond_qui(monde: &Monde, nom: &str, attendu: &str, est: impl Fn(&Value) -> bool) -> Value {
    let enfant = agent(monde, nom).await;
    attendre_l_enfant(monde, &enfant, attendu, |vue| vue["fond"].is_object() && est(vue)).await
}

/// La conversation principale confie son travail, et l'utilisateur parle d'autre chose : ses agents sont en fond, sa réponse finie.
async fn parler(monde: &Monde, combien: usize) -> String {
    let tour = commencer(monde, PRINCIPALE).await;
    au_travail(monde, combien).await;
    let depose = monde.boucle.commencer(nouveau(AUTRE_CHOSE)).await.unwrap();
    assert!(depose["enAttente"].is_object(), "{depose}");
    attendre_l_etat(&monde.boucle, &tour, "fini").await;
    tour
}

/// Les rapports de la conversation : combien de fois chacun y est.
fn rapports(gardes: &[Value], nom: &str) -> usize {
    let dits = gardes.iter().filter_map(|m| m["content"].as_str());
    dits.map(|dit| dit.matches(&format!("Rapport {nom}.")).count()).sum()
}

async fn attendre_la_fin(monde: &Monde, dernier: &str) -> Vec<Value> {
    attendre_que(&format!("« {dernier} » au bout de la conversation"), async || {
        let gardes = messages(monde).await;
        let la = gardes.last().is_some_and(|m| m["content"] == dernier) && !incomplete(monde).await;
        if la { Ok(gardes) } else { Err(json!(gardes)) }
    })
    .await
}

/// Ce qui attend dans la boîte de la conversation principale, avis compris, sans y toucher.
async fn dans_la_boite(monde: &Monde) -> Vec<String> {
    let lire = |c: &mut _| {
        let pris = axolithe_store::arrivees::prendre(c, CONVERSATION, usize::MAX)?;
        let ids: Vec<i64> = pris.iter().map(|a| a.id).collect();
        axolithe_store::arrivees::rendre(c, &ids)?;
        Ok(pris)
    };
    let pris = monde.services.base.faire(lire).await.unwrap();
    pris.iter()
        .map(|a| a.nouveau["message"]["content"].as_str().unwrap().to_string())
        .collect()
}

async fn rien_ne_part(monde: &Monde) {
    let avant = demandes(monde).len();
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(demandes(monde).len(), avant, "une réponse est partie seule");
}

#[tokio::test(flavor = "multi_thread")]
async fn un_message_part_tout_de_suite_et_les_agents_continuent_en_fond() {
    let monde = monde_en_fond(&["un", "deux"], vec![dit(HT), dit(TABLEAU)]);
    parler(&monde, 2).await;
    // Le modèle a lu, à la place des deux rapports, qu'ils travaillent ; puis le message, en dernier.
    let vues = demandes(&monde);
    assert_eq!(vues.len(), 2);
    let (un, deux) = (agent(&monde, "un").await, agent(&monde, "deux").await);
    let resultats: Vec<&str> = vues[1]
        .iter()
        .filter(|m| m["role"] == "tool")
        .map(|m| m["content"].as_str().unwrap())
        .collect();
    assert_eq!(resultats, [en_fond(&un), en_fond(&deux)]);
    assert_eq!(vues[1].last().unwrap()["content"], AUTRE_CHOSE);
    assert_eq!(
        echanges(&monde).await,
        [
            format!("user : {PRINCIPALE}"),
            format!("user : {AUTRE_CHOSE}"),
            format!("assistant : {HT}")
        ]
    );
    // Ils travaillent encore, la page sait pour qui, et comment les nommer.
    let liste = monde.boucle.sous_agents(CONVERSATION).await.unwrap();
    for sien in liste["sousAgents"].as_array().unwrap() {
        let fond = &sien["tour"]["fond"];
        assert_eq!(fond["principale"], CONVERSATION, "{liste}");
        assert_eq!(fond["appel"], sien["appel"]);
        assert_eq!(fond["genre"], "general");
    }
    let au_depart = monde.boucle.en_cours().await;
    let noms: Vec<&str> = au_depart["tours"]
        .as_array()
        .unwrap()
        .iter()
        .map(|tour| tour["fond"]["nom"].as_str().unwrap())
        .collect();
    assert!(
        noms.len() == 2 && noms.contains(&"un") && noms.contains(&"deux"),
        "{au_depart}"
    );
    // Le fil l'a dit au moment où ils y sont passés, avant la réponse.
    let dits = dit_sur_le_fil(&monde).await;
    let passe = dits.iter().position(|dit| dit["tour"]["fond"].is_object()).unwrap();
    let livre = dits.iter().position(|dit| dit["quoi"] == "livres").unwrap();
    assert!(passe < livre);

    // Le premier fini attend le second ; puis une seule réponse lit les deux, dans un seul message.
    ouvrir(&monde, "un");
    attendre_son_arret(&monde, &un).await;
    rien_ne_part(&monde).await;
    ouvrir(&monde, "deux");
    let gardes = attendre_la_fin(&monde, TABLEAU).await;
    rien_ne_part(&monde).await;
    assert_eq!(demandes(&monde).len(), 3);
    let avis = &gardes[gardes.len() - 2];
    let rapport = |id: &str, nom: &str| {
        format!("<task id=\"{id}\" state=\"completed\">\n<task_result>\nRapport {nom}.\n</task_result>\n</task>")
    };
    assert_eq!(
        avis["content"],
        format!("{}\n{}", rapport(&un, "un"), rapport(&deux, "deux"))
    );
    // Cette réponse est à part dans le fil : la page l'apprend de son message, et de son tour qui commence.
    assert_eq!((&avis["internal"], &avis["suite"]), (&json!(true), &json!(true)));
    let dits = dit_sur_le_fil(&monde).await;
    let suites = dits
        .iter()
        .filter(|dit| dit["quoi"] == "etat" && dit["tour"]["suite"] == true);
    assert!(suites.count() > 0);
    assert!(dans_la_boite(&monde).await.is_empty());
    // Une page rechargée relit comment chacun a fini, que son appel ne dit pas.
    let liste = monde.boucle.sous_agents(CONVERSATION).await.unwrap();
    for sien in liste["sousAgents"].as_array().unwrap() {
        assert_eq!(sien["tour"]["etat"], "fini", "{liste}");
    }
}

/// L'utilisateur parle avant que tous aient fini : sa réponse lit les rapports arrivés, la reprise n'a que les autres.
#[tokio::test(flavor = "multi_thread")]
async fn un_message_lit_les_rapports_deja_arrives_et_la_reprise_les_autres() {
    let monde = monde_en_fond(&["un", "deux"], vec![dit(HT), dit("Un seul est lu."), dit(TABLEAU)]);
    parler(&monde, 2).await;
    let un = agent(&monde, "un").await;
    ouvrir(&monde, "un");
    attendre_son_arret(&monde, &un).await;
    un_tour(&monde, "Où en es-tu ?").await;
    let vues = demandes(&monde);
    let fin: Vec<&Value> = vues[2].iter().rev().take(2).collect();
    assert_eq!(fin[0]["content"], "Où en es-tu ?");
    assert!(fin[1]["content"].as_str().unwrap().contains("Rapport un."));
    ouvrir(&monde, "deux");
    let gardes = attendre_la_fin(&monde, TABLEAU).await;
    assert_eq!([rapports(&gardes, "un"), rapports(&gardes, "deux")], [1, 1]);
    assert_eq!(demandes(&monde).len(), 4);
}

/// Écrit pendant que le modèle confiait le travail : les agents partent déjà en fond, et le message ne les attend pas.
#[tokio::test(flavor = "multi_thread")]
async fn un_message_ecrit_avant_leur_depart_ne_les_attend_pas() {
    let monde = monde_en_fond(&["un"], vec![dit(HT), dit(TABLEAU)]);
    monde.modele.reponses.lock().unwrap()[0].insert(0, json!({"attendre": "lancer"}));
    let tour = commencer(&monde, PRINCIPALE).await;
    attendre_la_demande(&monde, 0).await;
    monde.boucle.commencer(nouveau(AUTRE_CHOSE)).await.unwrap();
    ouvrir(&monde, "lancer");
    attendre_l_etat(&monde.boucle, &tour, "fini").await;
    en_fond_qui(&monde, "un", "il travaille en fond", |_| true).await;
    ouvrir(&monde, "un");
    let gardes = attendre_la_fin(&monde, TABLEAU).await;
    assert_eq!(rapports(&gardes, "un"), 1);
}

/// Il finit au moment même où l'utilisateur écrit : son rapport va à l'appel ou à la boîte, jamais aux deux, jamais à aucun.
#[tokio::test(flavor = "multi_thread")]
async fn un_agent_qui_finit_quand_l_utilisateur_ecrit_rend_son_rapport_une_fois() {
    for attente in 0..12 {
        let monde = monde_en_fond(&["un", "deux"], vec![dit(HT), dit(TABLEAU), dit(TABLEAU)]);
        let tour = commencer(&monde, PRINCIPALE).await;
        au_travail(&monde, 2).await;
        ouvrir(&monde, "un");
        ouvrir(&monde, "deux");
        tokio::time::sleep(Duration::from_millis(attente)).await;
        let _ = monde.boucle.commencer(nouveau(AUTRE_CHOSE)).await.unwrap();
        attendre_l_etat(&monde.boucle, &tour, "fini").await;
        attendre_que("deux rapports, une fois chacun", async || {
            let gardes = messages(&monde).await;
            let vus = [rapports(&gardes, "un"), rapports(&gardes, "deux")];
            let calme = monde.boucle.en_cours().await["tours"] == json!([]);
            if vus == [1, 1] && calme {
                Ok(())
            } else {
                Err(json!([vus, gardes]))
            }
        })
        .await;
        assert!(dans_la_boite(&monde).await.is_empty());
    }
}

/// Le dernier finit, et l'utilisateur écrit au même instant : une réponse a les rapports, une fois, et son message n'est pas perdu.
#[tokio::test(flavor = "multi_thread")]
async fn un_message_envoye_quand_le_dernier_finit_ne_double_ni_ne_perd_rien() {
    for attente in 0..12 {
        let monde = monde_en_fond(
            &["un", "deux"],
            vec![dit(HT), dit("Ensuite."), dit("Ensuite."), dit("Ensuite.")],
        );
        parler(&monde, 2).await;
        ouvrir(&monde, "un");
        ouvrir(&monde, "deux");
        tokio::time::sleep(Duration::from_millis(attente * 3)).await;
        let _ = monde.boucle.commencer(nouveau("Alors ?")).await.unwrap();
        attendre_que("tout est lu, une fois", async || {
            let gardes = messages(&monde).await;
            let vus = [rapports(&gardes, "un"), rapports(&gardes, "deux")];
            let ecrit = gardes.iter().filter(|m| m["content"] == "Alors ?").count();
            let calme = monde.boucle.en_cours().await["tours"] == json!([]);
            let repondu = gardes.last().unwrap()["role"] == "assistant";
            if vus == [1, 1] && ecrit == 1 && calme && repondu {
                Ok(())
            } else {
                Err(json!([vus, ecrit, gardes]))
            }
        })
        .await;
        assert!(dans_la_boite(&monde).await.is_empty());
    }
}

/// Deux agents finissent au même instant : une seule reprise, avec les deux.
#[tokio::test(flavor = "multi_thread")]
async fn deux_agents_qui_finissent_ensemble_ne_rappellent_axolithe_qu_une_fois() {
    for _ in 0..12 {
        let monde = monde_en_fond(&["un", "deux", "trois"], vec![dit(HT), dit(TABLEAU), dit("Encore ?")]);
        parler(&monde, 3).await;
        for nom in ["un", "deux", "trois"] {
            ouvrir(&monde, nom);
        }
        let gardes = attendre_la_fin(&monde, TABLEAU).await;
        assert_eq!(["un", "deux", "trois"].map(|nom| rapports(&gardes, nom)), [1, 1, 1]);
        tokio::time::sleep(Duration::from_millis(60)).await;
        assert_eq!(demandes(&monde).len(), 3);
    }
}

/// « Interrompre » arrête la réponse qui suit le message, pas les agents en fond ; ceux qu'une autre réponse attend, si.
#[tokio::test(flavor = "multi_thread")]
async fn interrompre_n_arrete_que_les_agents_que_la_reponse_attend() {
    let monde = monde_en_fond(
        &["un"],
        vec![quand("ht", dit(HT)), plusieurs_task(&["deux"]), dit(TABLEAU)],
    );
    fera(&monde, "deux", vec![quand("deux", dit("Rapport deux."))]);
    let tour = commencer(&monde, PRINCIPALE).await;
    au_travail(&monde, 1).await;
    monde.boucle.commencer(nouveau(AUTRE_CHOSE)).await.unwrap();
    attendre_les_demandes(&monde, 2).await;
    monde.boucle.arreter(&tour).await.unwrap();
    attendre_l_etat(&monde.boucle, &tour, "interrompu").await;
    en_fond_qui(&monde, "un", "il travaille encore", |vue| vue["etat"] == "modele").await;

    let suivante = commencer(&monde, "Confie autre chose.").await;
    attendre_les_sous_agents(&monde, 2).await;
    let deux = agent(&monde, "deux").await;
    attendre_l_enfant(&monde, &deux, "le second au travail", |vue| vue["etat"] == "modele").await;
    monde.boucle.arreter(&suivante).await.unwrap();
    attendre_l_etat(&monde.boucle, &suivante, "interrompu").await;
    attendre_son_arret(&monde, &deux).await;
    en_fond_qui(&monde, "un", "le premier travaille toujours", |vue| {
        vue["etat"] == "modele"
    })
    .await;
    ouvrir(&monde, "un");
    let gardes = attendre_la_fin(&monde, TABLEAU).await;
    assert_eq!(rapports(&gardes, "un"), 1);
    let resultats = resultats_gardes(&monde).await;
    assert!(
        resultats[1].contains("The user stopped this subagent."),
        "{resultats:?}"
    );
}

/// Le message part, « Interrompre » aussitôt après : l'agent, lui, est déjà en fond, et continue.
#[tokio::test(flavor = "multi_thread")]
async fn interrompre_juste_apres_un_message_n_arrete_pas_les_agents() {
    for _ in 0..10 {
        let monde = monde_en_fond(&["un"], vec![quand("ht", dit(HT)), dit(TABLEAU)]);
        let tour = commencer(&monde, PRINCIPALE).await;
        au_travail(&monde, 1).await;
        monde.boucle.commencer(nouveau(AUTRE_CHOSE)).await.unwrap();
        monde.boucle.arreter(&tour).await.unwrap();
        attendre_l_etat(&monde.boucle, &tour, "interrompu").await;
        en_fond_qui(&monde, "un", "il travaille encore", |vue| vue["etat"] == "modele").await;
        ouvrir(&monde, "un");
        let gardes = attendre_que("un message après l'arrêt", async || {
            let gardes = messages(&monde).await;
            if rapports(&gardes, "un") + dans_la_boite(&monde).await.len() > 0 {
                Ok(gardes)
            } else {
                Err(json!(gardes))
            }
        })
        .await;
        assert!(rapports(&gardes, "un") <= 1, "{gardes:?}");
        // L'appel n'a pas rendu « arrêté ».
        assert!(!resultats_gardes(&monde).await[0].contains("stopped"));
    }
}

/// Le dernier a fini pendant une réponse que l'utilisateur interrompt : elle n'est pas la leur, Axolithe reprend avec les rapports.
#[tokio::test(flavor = "multi_thread")]
async fn une_autre_reponse_interrompue_ne_retient_pas_la_reprise() {
    let monde = monde_en_fond(&["un"], vec![quand("ht", dit(HT)), dit(TABLEAU)]);
    let tour = commencer(&monde, PRINCIPALE).await;
    au_travail(&monde, 1).await;
    monde.boucle.commencer(nouveau(AUTRE_CHOSE)).await.unwrap();
    attendre_les_demandes(&monde, 2).await;
    let un = agent(&monde, "un").await;
    ouvrir(&monde, "un");
    attendre_son_arret(&monde, &un).await;
    rien_ne_part(&monde).await;
    monde.boucle.arreter(&tour).await.unwrap();
    let gardes = attendre_la_fin(&monde, TABLEAU).await;
    assert_eq!(rapports(&gardes, "un"), 1);
}

/// L'utilisateur arrête un agent : son rapport le dit, et Axolithe reprend avec les autres. Tous arrêtés : il ne reprend pas, et le
/// message suivant l'apprend.
#[tokio::test(flavor = "multi_thread")]
async fn un_agent_arrete_le_dit_et_ne_rappelle_personne_a_lui_seul() {
    const ARRETE: &str = "The user stopped this subagent.";
    for tous in [false, true] {
        let monde = monde_en_fond(&["un", "deux"], vec![dit(HT), dit(TABLEAU)]);
        parler(&monde, 2).await;
        if !tous {
            let un = agent(&monde, "un").await;
            ouvrir(&monde, "un");
            attendre_son_arret(&monde, &un).await;
        }
        for enfant in sous_agents(&monde).await {
            if monde.boucle.de_la_conversation(&enfant).await.is_some() {
                monde.boucle.arreter(&tour_de(&monde, &enfant).await).await.unwrap();
                attendre_son_arret(&monde, &enfant).await;
            }
        }
        if tous {
            rien_ne_part(&monde).await;
            assert_eq!(dans_la_boite(&monde).await.len(), 2);
            un_tour(&monde, "Laisse tomber.").await;
        }
        let gardes = attendre_la_fin(&monde, TABLEAU).await;
        let dits: String = gardes.iter().filter_map(|m| m["content"].as_str()).collect();
        assert_eq!(dits.matches(ARRETE).count(), if tous { 2 } else { 1 });
        assert_eq!(rapports(&gardes, "un"), usize::from(!tous));
        assert_eq!(demandes(&monde).len(), 3);
    }
}

/// Un agent qui échoue le dit aussi : Axolithe reprend pour en parler.
#[tokio::test(flavor = "multi_thread")]
async fn un_agent_qui_echoue_en_fond_rappelle_axolithe_avec_son_erreur() {
    let monde = monde_en_fond(&["un"], vec![dit(HT), dit("Il a échoué.")]);
    let appel = || vec![appels(&[("glob", json!({"pattern": "*"}))]), fin("tool_calls")];
    fera(
        &monde,
        "un",
        vec![quand("un", appel()), vec![json!({"refus": "moteur en panne"})]],
    );
    parler(&monde, 1).await;
    ouvrir(&monde, "un");
    let gardes = attendre_la_fin(&monde, "Il a échoué.").await;
    let rapport = gardes[gardes.len() - 2]["content"].as_str().unwrap();
    assert!(rapport.contains("state=\"error\">\n<task_error>"), "{rapport}");
}

/// Une commande demandée en fond : la question porte le nom de l'agent, l'autre continue, et rien d'autre ne l'attend.
#[tokio::test(flavor = "multi_thread")]
async fn en_fond_un_agent_pose_sa_question_a_son_nom_et_les_autres_continuent() {
    let monde = monde_en_fond(&["un", "deux"], vec![dit(HT), dit(TABLEAU)]);
    let commande = vec![appels(&[("shell", json!({"command": COMPTEE}))]), fin("tool_calls")];
    fera(&monde, "un", vec![quand("un", commande), dit("Rapport un.")]);
    parler(&monde, 2).await;
    ouvrir(&monde, "un");
    let vue = en_fond_qui(&monde, "un", "sa question posée", |vue| vue["etat"] == "attente").await;
    assert_eq!(vue["attente"]["kind"], "accord");
    assert_eq!(vue["attente"]["qui"], "un");
    assert_eq!(vue["attente"]["detail"], COMPTEE);
    let deux = agent(&monde, "deux").await;
    ouvrir(&monde, "deux");
    attendre_son_arret(&monde, &deux).await;
    rien_ne_part(&monde).await;
    assert_eq!(lancements(&monde), 0);
    let (tour, id) = (vue["id"].as_str().unwrap(), vue["attente"]["id"].as_str().unwrap());
    repondre(&monde, tour, id, Choix::Autoriser).await.unwrap();
    let gardes = attendre_la_fin(&monde, TABLEAU).await;
    assert_eq!([rapports(&gardes, "un"), rapports(&gardes, "deux")], [1, 1]);
    assert_eq!(lancements(&monde), 1);
}

/// La question que la réponse posait pour lui change de main quand l'utilisateur écrit : la même, une seule fois, et une page qui
/// la montre encore sous la réponse y répond.
#[tokio::test(flavor = "multi_thread")]
async fn une_question_deja_posee_suit_l_agent_en_fond_sans_se_redemander() {
    for choix in [Choix::Autoriser, Choix::Refuser] {
        let monde = monde_en_fond(&["un", "deux"], vec![dit(HT), dit(TABLEAU)]);
        let commande = || vec![appels(&[("shell", json!({"command": COMPTEE}))]), fin("tool_calls")];
        for nom in ["un", "deux"] {
            fera(&monde, nom, vec![commande(), dit(&format!("Rapport {nom}."))]);
        }
        let tour = commencer(&monde, PRINCIPALE).await;
        let (avant, id) = attendre_l_accord(&monde, &tour).await;
        let nom = avant["attente"]["qui"].as_str().unwrap().to_string();
        let autre = if nom == "un" { "deux" } else { "un" };
        let derriere = agent(&monde, autre).await;
        attendre_l_enfant(&monde, &derriere, "sa question confiée", |vue| vue["etat"] == "effet").await;
        tokio::time::sleep(Duration::from_millis(100)).await;
        monde.boucle.commencer(nouveau(AUTRE_CHOSE)).await.unwrap();
        attendre_l_etat(&monde.boucle, &tour, "fini").await;
        let vue = en_fond_qui(&monde, &nom, "la question reprise", |vue| vue["etat"] == "attente").await;
        assert_eq!(vue["attente"], avant["attente"]);
        // Celle de l'autre, qui attendait derrière, est posée aussi.
        let sienne = en_fond_qui(&monde, autre, "l'autre question", |vue| vue["etat"] == "attente").await;
        assert_eq!(sienne["attente"]["qui"], autre);
        repondre(&monde, &tour, &id, choix).await.unwrap();
        let (a_lui, son_id) = (
            sienne["id"].as_str().unwrap(),
            sienne["attente"]["id"].as_str().unwrap(),
        );
        repondre(&monde, a_lui, son_id, choix).await.unwrap();
        let gardes = attendre_la_fin(&monde, TABLEAU).await;
        assert_eq!([rapports(&gardes, "un"), rapports(&gardes, "deux")], [1, 1]);
        assert_eq!(lancements(&monde), if choix == Choix::Autoriser { 2 } else { 0 });
    }
}

/// La question d'un agent en fond se retrouve à la réouverture d'Axolithe ; sa réponse fait la commande une fois, il finit, et
/// Axolithe reprend la parole. Rien ne repart avant.
#[tokio::test(flavor = "multi_thread")]
async fn apres_une_relance_la_question_d_un_agent_en_fond_se_remontre() {
    for choix in [Choix::Autoriser, Choix::Refuser] {
        let mut monde = monde_en_fond(&["un"], vec![dit(HT), dit(TABLEAU)]);
        let commande = vec![appels(&[("shell", json!({"command": COMPTEE}))]), fin("tool_calls")];
        fera(&monde, "un", vec![quand("un", commande), dit("Rapport un.")]);
        parler(&monde, 1).await;
        ouvrir(&monde, "un");
        let avant = en_fond_qui(&monde, "un", "sa question", |vue| vue["etat"] == "attente").await;
        let _ancienne = relancer(&mut monde).await;
        let vue = en_fond_qui(&monde, "un", "sa question remontrée", |vue| vue["etat"] == "attente").await;
        assert_eq!((&vue["attente"], &vue["fond"]), (&avant["attente"], &avant["fond"]));
        rien_ne_part(&monde).await;
        assert_eq!(lancements(&monde), 0);
        let id = vue["attente"]["id"].as_str().unwrap();
        repondre(&monde, vue["id"].as_str().unwrap(), id, choix).await.unwrap();
        let gardes = attendre_la_fin(&monde, TABLEAU).await;
        assert_eq!(rapports(&gardes, "un"), 1);
        assert_eq!(lancements(&monde), usize::from(choix == Choix::Autoriser));
        // Il a gardé les outils de son genre : jamais celui qui lance un sous-agent.
        let recus = monde.modele.recus.lock().unwrap().clone();
        let sien = |r: &&Value| r["messages"].to_string().contains("Fais un.") && !r.to_string().contains(PRINCIPALE);
        assert!(
            !recus.iter().rfind(sien).unwrap()["tools"]
                .to_string()
                .contains("\"task\"")
        );
    }
}

/// « Continuer ? » d'un agent en fond : à son nom, dans son tour ; « Arrêter » l'arrête, lui.
#[tokio::test(flavor = "multi_thread")]
async fn en_fond_continuer_se_demande_au_nom_de_l_agent() {
    for (choix, relance) in [
        (Choix::Autoriser, false),
        (Choix::Refuser, false),
        (Choix::Autoriser, true),
        (Choix::Refuser, true),
    ] {
        let mut monde = monde_en_fond(&["un"], vec![dit(HT), dit(TABLEAU)]);
        // Deux réponses pour la principale (son appel, puis « Le HT… »), le reste du bloc pour lui.
        let cherche = |rang: u32| {
            vec![
                appels(&[("glob", json!({"pattern": format!("*{rang}")}))]),
                fin("tool_calls"),
            ]
        };
        let mut siennes = vec![quand("un", cherche(0))];
        siennes.extend((1..LIMITE - 2).map(cherche));
        siennes.push(dit("Rapport un."));
        fera(&monde, "un", siennes);
        parler(&monde, 1).await;
        ouvrir(&monde, "un");
        let demande = |vue: &Value| vue["attente"]["kind"] == "continuer";
        let mut vue = en_fond_qui(&monde, "un", "« Continuer ? »", demande).await;
        assert_eq!(
            (&vue["attente"]["qui"], &vue["attente"]["reponses"]),
            (&json!("un"), &json!(LIMITE))
        );
        let _ancienne;
        if relance {
            _ancienne = super::relancer(&mut monde).await;
            vue = en_fond_qui(&monde, "un", "« Continuer ? » remontré", demande).await;
        }
        let id = vue["attente"]["id"].as_str().unwrap();
        repondre(&monde, vue["id"].as_str().unwrap(), id, choix).await.unwrap();
        if choix == Choix::Autoriser {
            let gardes = attendre_la_fin(&monde, TABLEAU).await;
            assert_eq!(rapports(&gardes, "un"), 1);
        } else {
            attendre_son_arret(&monde, &agent(&monde, "un").await).await;
            rien_ne_part(&monde).await;
            let boite = dans_la_boite(&monde).await;
            assert!(boite[0].contains("The user stopped this subagent."), "{boite:?}");
        }
    }
}

/// Axolithe coupé net pendant qu'un agent en fond écrit un fichier, un autre ayant fini : rien ne repart seul, et le message suivant
/// lit ce que chacun est devenu, une fois.
#[test]
fn apres_un_plantage_chaque_agent_en_fond_dit_ce_qu_il_est_devenu() {
    let executeur = || {
        tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .unwrap()
    };
    let premier = executeur();
    let monde = premier.block_on(async {
        let monde = monde_en_fond(&["un", "deux"], vec![dit(HT), dit(TABLEAU)]);
        let ecrire = appels(&[("write", json!({"path": "devis.txt", "content": "8 940 €"}))]);
        fera(
            &monde,
            "deux",
            vec![
                quand("deux", vec![ecrire, fin("tool_calls")]),
                quand("jamais", dit("Rapport deux.")),
            ],
        );
        parler(&monde, 2).await;
        let un = agent(&monde, "un").await;
        ouvrir(&monde, "un");
        attendre_son_arret(&monde, &un).await;
        ouvrir(&monde, "deux");
        // Son fichier écrit, il pense à la suite : c'est là que tout s'arrête.
        attendre_que("le fichier écrit", async || {
            let la = monde.workspace.path().join("devis.txt").exists();
            if la { Ok(()) } else { Err("pas de devis.txt") }
        })
        .await;
        monde
    });
    premier.shutdown_timeout(AU_PLUS);
    executeur().block_on(async {
        let Monde { services, .. } = &monde;
        let neuve = Boucle::new(services.clone());
        assert_eq!(neuve.au_lancement().await.unwrap(), 1);
        rien_ne_part(&monde).await;
        let boite = dans_la_boite(&monde).await;
        assert_eq!(boite.len(), 2, "{boite:?}");
        assert!(boite[0].contains("Rapport un."), "{boite:?}");
        assert!(
            boite[1].contains("Interrupted before it finished. To continue its work"),
            "{boite:?}"
        );
        // Relancé encore, il ne le redit pas.
        assert_eq!(Boucle::new(services.clone()).au_lancement().await.unwrap(), 0);
        assert_eq!(dans_la_boite(&monde).await.len(), 2);
        let vue = neuve.commencer(nouveau("Alors ?")).await.unwrap();
        attendre_l_etat(&neuve, vue["id"].as_str().unwrap(), "fini").await;
        let gardes = messages(&monde).await;
        assert_eq!(rapports(&gardes, "un"), 1);
        assert_eq!(gardes.last().unwrap()["content"], TABLEAU);
        assert!(dans_la_boite(&monde).await.is_empty());
        // Ce qu'il avait changé se remet toujours avec la réponse qui l'a lancé.
        let changes = neuve.changements(CONVERSATION).await.unwrap();
        assert!(changes.to_string().contains("devis.txt"), "{changes}");
    });
}

/// La fermeture ordinaire d'Axolithe : l'agent coupé dit qu'il se reprend, pas que l'utilisateur l'a arrêté.
#[tokio::test(flavor = "multi_thread")]
async fn axolithe_ferme_un_agent_en_fond_se_dit_coupe_et_rien_ne_repart() {
    let monde = monde_en_fond(&["un", "deux"], vec![dit(HT), dit(TABLEAU)]);
    parler(&monde, 2).await;
    let un = agent(&monde, "un").await;
    ouvrir(&monde, "un");
    attendre_son_arret(&monde, &un).await;
    monde.boucle.fermer().await;
    rien_ne_part(&monde).await;
    let boite = dans_la_boite(&monde).await;
    assert!(boite[1].contains("Interrupted before it finished."), "{boite:?}");
    assert_eq!(Boucle::new(monde.services.clone()).au_lancement().await.unwrap(), 0);
}

/// « Régénérer » ou « Modifier » le message qui a suivi : les agents, lancés avant lui, continuent, et un rapport déjà lu reste. Le
/// message qui les a fait lancer repris à son tour : ils s'arrêtent, personne n'en apprend rien, et il ne reste rien d'eux.
#[tokio::test(flavor = "multi_thread")]
async fn un_agent_suit_l_appel_qui_l_a_lance() {
    let monde = monde_en_fond(
        &["un", "deux"],
        vec![dit(HT), dit("Lu."), dit("Autrement dit."), dit("Tout seul.")],
    );
    parler(&monde, 2).await;
    let un = agent(&monde, "un").await;
    ouvrir(&monde, "un");
    attendre_son_arret(&monde, &un).await;
    un_tour(&monde, "Et le premier ?").await;
    let regenerer = Nouveau {
        regenerer: true,
        ..nouveau("")
    };
    let vue = monde.boucle.commencer(regenerer).await.unwrap();
    attendre_l_etat(&monde.boucle, vue["id"].as_str().unwrap(), "fini").await;
    let gardes = messages(&monde).await;
    assert_eq!(rapports(&gardes, "un"), 1);
    assert_eq!(gardes.last().unwrap()["content"], "Autrement dit.");
    en_fond_qui(&monde, "deux", "l'autre travaille toujours", |vue| {
        vue["etat"] == "modele"
    })
    .await;

    // La page reprend le premier message : la conversation s'enregistre sans l'appel.
    let deux = agent(&monde, "deux").await;
    let resume = axolithe_store::conversations::resume_de(&monde.services.base.tenir(), CONVERSATION).unwrap();
    let sans = json!({"id": CONVERSATION, "projectId": "inbox", "incomplete": true, "revision": resume.unwrap()["revision"],
        "messages": [{"role": "user", "content": PRINCIPALE}]});
    let dossier = monde.services.historique_dossier.clone();
    let options = axolithe_store::conversations::Options::default();
    let ecrire =
        move |c: &mut _| axolithe_store::conversations::enregistrer(c, &dossier, sans.as_object().unwrap(), &options);
    monde.services.base.faire(ecrire).await.unwrap();
    monde.boucle.suivre_la_conversation(CONVERSATION).await.unwrap();
    attendre_son_arret(&monde, &deux).await;
    rien_ne_part(&monde).await;
    assert!(dans_la_boite(&monde).await.is_empty());
    il_n_en_reste_rien(&monde, &[&un, &deux]).await;
}

/// Lancés par une réponse partie, leurs conversations le sont aussi, et celui qui travaillait encore n'a pas ramené la sienne.
async fn il_n_en_reste_rien(monde: &Monde, agents: &[&str]) {
    assert!(sous_agents(monde).await.is_empty());
    let connexion = monde.services.base.tenir();
    for id in agents {
        assert!(
            axolithe_store::conversations::resume_de(&connexion, id)
                .unwrap()
                .is_none()
        );
        assert!(!monde.services.historique_dossier.join(id).exists());
    }
}

/// « Modifier » le message qui les a fait lancer : ils s'arrêtent, sans rappeler personne, et la conversation n'a plus que lui.
#[tokio::test(flavor = "multi_thread")]
async fn modifier_le_message_qui_les_a_lances_arrete_les_agents() {
    let monde = monde_en_fond(&["un"], vec![dit(HT), dit("Jamais.")]);
    parler(&monde, 1).await;
    // Ils lui répondent encore : le dernier message, écrit pendant leur travail, se reprend sans les arrêter.
    let reprise = |mots: &str| Modifier {
        conversation: CONVERSATION.into(),
        message: json!({"role": "user", "content": mots}),
        revision: None,
        historique: true,
        messages: None,
    };
    monde.boucle.modifier(reprise(AUTRE_CHOSE)).await.unwrap();
    en_fond_qui(&monde, "un", "il travaille toujours", |vue| vue["etat"] == "modele").await;
    let un = agent(&monde, "un").await;
    monde.boucle.modifier(reprise(PRINCIPALE)).await.unwrap();
    attendre_son_arret(&monde, &un).await;
    rien_ne_part(&monde).await;
    assert!(dans_la_boite(&monde).await.is_empty());
    il_n_en_reste_rien(&monde, &[&un]).await;
    assert_eq!(echanges(&monde).await, [format!("user : {PRINCIPALE}")]);
    assert!(incomplete(&monde).await);
}

/// La conversation part à la corbeille, ou son projet : les agents s'arrêtent, sans rappeler Axolithe, même quand un autre avait fini.
#[tokio::test(flavor = "multi_thread")]
async fn une_conversation_qui_part_arrete_ses_agents_sans_rappeler_axolithe() {
    for corbeille in [true, false] {
        let monde = monde_en_fond(&["un", "deux"], vec![dit(HT), dit(TABLEAU)]);
        parler(&monde, 2).await;
        let un = agent(&monde, "un").await;
        ouvrir(&monde, "un");
        attendre_son_arret(&monde, &un).await;
        assert!(monde.boucle.travaille(Some(CONVERSATION)).await);
        assert!(
            !monde.boucle.repond(Some(CONVERSATION)).await,
            "ils ne la retiennent pas"
        );
        if corbeille {
            monde.boucle.arreter_avant_la_corbeille(Some(CONVERSATION)).await;
        } else {
            monde
                .boucle
                .arreter_ceux_en_fond(|_, projet| projet == "ailleurs")
                .await;
            assert!(monde.boucle.travaille(None).await);
            monde.boucle.arreter_ceux_en_fond(|_, projet| projet == "inbox").await;
        }
        assert!(!monde.boucle.travaille(None).await);
        rien_ne_part(&monde).await;
        // Rendue à l'historique, elle le lirait avec le message suivant.
        assert_eq!(dans_la_boite(&monde).await.len(), 2);
    }
}

/// Une création n'attend pas la fin des agents en fond ; eux la laissent passer avant leur réponse suivante.
#[tokio::test(flavor = "multi_thread")]
async fn un_agent_en_fond_laisse_la_carte_a_une_creation() {
    let monde = monde_en_fond(&["un"], vec![dit(HT), dit(TABLEAU)]);
    let cherche = vec![appels(&[("glob", json!({"pattern": "*"}))]), fin("tool_calls")];
    fera(&monde, "un", vec![quand("un", cherche), dit("Rapport un.")]);
    let tour = commencer(&monde, PRINCIPALE).await;
    au_travail(&monde, 1).await;
    assert!(
        monde.boucle.une_reponse_avance("").await,
        "attendu, il la retient comme sa réponse"
    );
    monde.boucle.commencer(nouveau(AUTRE_CHOSE)).await.unwrap();
    attendre_l_etat(&monde.boucle, &tour, "fini").await;
    assert!(!monde.boucle.une_reponse_avance("").await);
    monde.modele.creation.store(true, Ordering::SeqCst);
    ouvrir(&monde, "un");
    en_fond_qui(&monde, "un", "il attend la fin de la création", |vue| {
        vue["etape"]["resume"] == "la fin de la création"
    })
    .await;
    monde.modele.creation.store(false, Ordering::SeqCst);
    let gardes = attendre_la_fin(&monde, TABLEAU).await;
    assert_eq!(rapports(&gardes, "un"), 1);
}

/// L'historique éteint, la conversation n'est que dans la page et dans sa dernière réponse : Axolithe y reprend la parole aussi.
#[tokio::test(flavor = "multi_thread")]
async fn sans_historique_les_agents_en_fond_rendent_leurs_rapports_aussi() {
    let monde = monde_en_fond(&["un"], vec![dit(HT), dit(TABLEAU)]);
    let sans = |mots: &str| Nouveau {
        historique: false,
        ..nouveau(mots)
    };
    let tour = monde.boucle.commencer(sans(PRINCIPALE)).await.unwrap();
    let tour = tour["id"].as_str().unwrap();
    attendre_la_demande(&monde, 1).await;
    monde.boucle.commencer(sans(AUTRE_CHOSE)).await.unwrap();
    attendre_l_etat(&monde.boucle, tour, "fini").await;
    let liste = monde.boucle.sous_agents(CONVERSATION).await.unwrap();
    assert_eq!(liste["sousAgents"][0]["tour"]["fond"]["nom"], "un", "{liste}");
    ouvrir(&monde, "un");
    let gardee = attendre_que("la reprise", async || {
        let gardee = monde.boucle.gardee(CONVERSATION).await.unwrap_or_default();
        let dernier = gardee["messages"]
            .as_array()
            .and_then(|m| m.last())
            .cloned()
            .unwrap_or_default();
        if dernier["content"] == TABLEAU {
            Ok(gardee)
        } else {
            Err(gardee)
        }
    })
    .await;
    let messages = gardee["messages"].as_array().unwrap();
    assert_eq!(rapports(messages, "un"), 1);
    assert_eq!(messages[0]["content"], PRINCIPALE);
}

/// L'adresse que l'utilisateur a donnée à la conversation principale : en fond aussi, l'agent la lit sans redemander ; une adresse
/// que le modèle a écrite, non.
#[tokio::test(flavor = "multi_thread")]
async fn en_fond_une_page_donnee_par_l_utilisateur_se_lit_sans_demande() {
    let (port, vues) = faux_site().await;
    let monde = monde_du_web(vec![plusieurs_task(&["un"]), dit(HT), dit(TABLEAU)]);
    *monde.modele.chez.lock().unwrap() = Some(axolithe_boucle::accords::Fournisseur::local());
    regler(&monde, "workspace").await;
    let page = |chemin: &str| {
        let adresse = json!({"url": format!("http://site.test:{port}/{chemin}")});
        vec![appels(&[("webfetch", adresse)]), fin("tool_calls")]
    };
    let siennes = vec![quand("un", page("devis")), page("inventee"), dit("Rapport un.")];
    fera(&monde, "un", siennes);
    let demande = nouveau(&format!("Compare avec http://site.test:{port}/devis."));
    let tour = monde.boucle.commencer(demande).await.unwrap();
    au_travail(&monde, 1).await;
    monde.boucle.commencer(nouveau(AUTRE_CHOSE)).await.unwrap();
    attendre_l_etat(&monde.boucle, tour["id"].as_str().unwrap(), "fini").await;
    ouvrir(&monde, "un");
    let vue = en_fond_qui(&monde, "un", "la seconde demandée", |vue| vue["etat"] == "attente").await;
    assert!(
        vue["attente"]["adresse"].as_str().unwrap().ends_with("/inventee"),
        "{vue}"
    );
    assert_eq!(*vues.lock().unwrap(), 1);
    let id = vue["attente"]["id"].as_str().unwrap();
    repondre(&monde, vue["id"].as_str().unwrap(), id, Choix::Refuser)
        .await
        .unwrap();
    attendre_la_fin(&monde, TABLEAU).await;
}

/// Repris par `task_id` pendant qu'il travaille en fond : refusé, comme aujourd'hui, et rien ne se double.
#[tokio::test(flavor = "multi_thread")]
async fn un_agent_en_fond_ne_se_relance_pas() {
    let monde = monde_en_fond(&["un"], vec![dit(HT)]);
    parler(&monde, 1).await;
    let un = agent(&monde, "un").await;
    let encore = json!({"description": "un", "prompt": "Encore.", "subagent_type": "general", "task_id": un});
    *monde.modele.reponses.lock().unwrap() = vec![
        vec![appels(&[("task", encore)]), fin("tool_calls")],
        dit("Il travaille encore."),
        dit(TABLEAU),
    ];
    un_tour(&monde, "Relance-le.").await;
    let resultats = resultats_gardes(&monde).await;
    assert!(resultats[1].contains("This subagent is still working"), "{resultats:?}");
    ouvrir(&monde, "un");
    let gardes = attendre_la_fin(&monde, TABLEAU).await;
    assert_eq!(rapports(&gardes, "un"), 1);
}
