//! Ce que l'agent change sur le disque se garde réponse par réponse, se remet et se rétablit, et le modèle l'apprend.

use axolithe_boucle::changements::Sens;
use axolithe_core::Code;

use super::*;

fn a(monde: &Monde, nom: &str) -> std::path::PathBuf {
    monde.workspace.path().join(nom)
}

fn lire(monde: &Monde, nom: &str) -> Option<String> {
    std::fs::read_to_string(a(monde, nom)).ok()
}

async fn reponses(monde: &Monde) -> Vec<Value> {
    let vue = monde.boucle.changements(CONVERSATION).await.unwrap();
    assert_eq!(vue["enCours"], false);
    vue["reponses"].as_array().unwrap().clone()
}

async fn remettre(monde: &Monde, reponse: &str, sens: Sens) -> Value {
    monde.boucle.remettre(CONVERSATION, reponse, sens, true).await.unwrap()
}

/// Les messages internes de la conversation gardée.
async fn notes(monde: &Monde) -> Vec<String> {
    messages(monde)
        .await
        .iter()
        .filter(|message| message["internal"] == true)
        .map(|message| message["content"].as_str().unwrap().to_string())
        .collect()
}

const UNDONE: &str = "Note from Axolithe, not written by the user: the user undid the file changes of an earlier answer of yours. \
                      Back as before it: a.txt; neuf.txt (removed, it was new). Read a file again before relying on its content.";

fn ecrit_et_modifie() -> Vec<Vec<Value>> {
    vec![
        vec![
            appels(&[
                ("read", json!({"path": "a.txt"})),
                (
                    "edit",
                    json!({"path": "a.txt", "oldString": "avant", "newString": "après"}),
                ),
                ("write", json!({"path": "neuf.txt", "content": "neuf"})),
            ]),
            fin("tool_calls"),
        ],
        vec![texte("C'est fait."), fin("stop")],
    ]
}

#[tokio::test(flavor = "multi_thread")]
async fn remettre_une_reponse_rend_les_fichiers_et_le_message_suivant_le_dit_au_modele() {
    let mut reponses_du_modele = ecrit_et_modifie();
    reponses_du_modele.push(vec![texte("Je le vois."), fin("stop")]);
    let monde = monde(reponses_du_modele);
    std::fs::write(a(&monde, "a.txt"), "avant").unwrap();
    let tour = un_tour(&monde, "Change tout.").await["id"]
        .as_str()
        .unwrap()
        .to_string();
    // La page retrouve la réponse par ses appels : ceux de ses messages.
    let vue = &reponses(&monde).await[0];
    assert_eq!(
        (vue["id"].as_str(), &vue["commande"]),
        (Some(tour.as_str()), &json!(false))
    );
    assert_eq!(vue["appels"], json!(["call_1", "call_2"]));
    assert_eq!(vue["aRemettre"], 2);

    let revision = axolithe_store::conversations::resume_de(&monde.services.base.tenir(), CONVERSATION)
        .unwrap()
        .unwrap()["revision"]
        .as_i64()
        .unwrap();
    let remise = remettre(&monde, &tour, Sens::Remettre).await;
    assert_eq!((&remise["revenus"], &remise["laisses"]), (&json!(2), &json!([])));
    assert_eq!(remise["message"]["content"], UNDONE);
    assert_eq!(remise["revision"], revision + 1);
    assert_eq!(remise["reponses"][0]["aRetablir"], 2);
    assert_eq!(
        (lire(&monde, "a.txt").as_deref(), lire(&monde, "neuf.txt")),
        (Some("avant"), None)
    );
    // Gardée avec la conversation, dite aux pages ouvertes, et elle n'a pas l'air de reprendre.
    assert_eq!(messages(&monde).await.last(), Some(&remise["message"]));
    let dite = dit_sur_le_fil(&monde).await.pop().unwrap();
    assert_eq!(
        (&dite["id"], &dite["revision"], &dite["ajoutes"][0]),
        (&json!(CONVERSATION), &remise["revision"], &remise["message"])
    );
    assert!(!incomplete(&monde).await);

    // Le modèle la lit avant le message suivant.
    un_tour(&monde, "Et maintenant ?").await;
    let recus = monde.modele.recus.lock().unwrap().clone();
    let lus: Vec<&str> = recus[2]["messages"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|message| message["role"] == "user")
        .map(|message| message["content"].as_str().unwrap())
        .collect();
    assert_eq!(lus, ["Change tout.", UNDONE, "Et maintenant ?"]);

    // Rétablir, plus tard : la même réponse revient, et le modèle le lira aussi.
    let retablie = remettre(&monde, &tour, Sens::Retablir).await;
    assert_eq!(retablie["revenus"], 2);
    assert_eq!(lire(&monde, "a.txt").as_deref(), Some("après"));
    assert_eq!(lire(&monde, "neuf.txt").as_deref(), Some("neuf"));
    assert_eq!(notes(&monde).await.len(), 2);
    // Rien de plus à faire : rien n'est ajouté à la conversation.
    let rien = remettre(&monde, &tour, Sens::Retablir).await;
    assert_eq!((&rien["revenus"], &rien["message"]), (&json!(0), &Value::Null));
    assert_eq!(notes(&monde).await.len(), 2);
    let inconnue = monde
        .boucle
        .remettre(CONVERSATION, "ailleurs", Sens::Remettre, true)
        .await;
    assert_eq!(inconnue.unwrap_err().code, Code::BoucleTourIntrouvable);
}

#[tokio::test(flavor = "multi_thread")]
async fn une_maquette_deja_montree_suit_ce_que_l_agent_ecrit_et_ce_qui_est_remis() {
    use axolithe_core::evenements::Genre;
    use axolithe_store::apercus::{self, Ecran, Origine};

    let monde = monde(vec![
        vec![
            appels(&[
                ("read", json!({"path": "a.html"})),
                (
                    "edit",
                    json!({"path": "a.html", "oldString": "un", "newString": "deux"}),
                ),
                (
                    "write",
                    json!({"path": "autre.html", "content": "<p>jamais montrée</p>"}),
                ),
            ]),
            fin("tool_calls"),
        ],
        vec![texte("C'est fait."), fin("stop")],
    ]);
    let (page, historique) = (a(&monde, "a.html"), monde.services.historique_dossier.clone());
    std::fs::write(&page, "<p>un</p>").unwrap();
    let ecran = Ecran {
        largeur: 1280,
        hauteur: 800,
    };
    apercus::garder(
        &historique,
        CONVERSATION,
        &page,
        b"<p>un</p>",
        &[],
        ecran,
        Origine::Montree,
    )
    .unwrap();
    let mut fil = monde.services.fil.suivre(None);
    let tour = un_tour(&monde, "Change le mot.").await["id"]
        .as_str()
        .unwrap()
        .to_string();
    let vues = || -> (Vec<(String, &'static str)>, Vec<u32>) {
        let versions = apercus::liste(&historique, CONVERSATION).unwrap();
        let dites = versions
            .iter()
            .map(|une| (une.nom.clone(), une.origine.nom()))
            .collect();
        (dites, apercus::actuelles(&versions))
    };
    let deux = || vec![("a.html".to_string(), "montree"), ("a.html".to_string(), "ecrite")];
    assert_eq!(vues(), (deux(), vec![2]));
    let dite = tokio::time::timeout(std::time::Duration::from_secs(5), async {
        loop {
            if let axolithe_core::evenements::Recu::Evenement(evenement) = fil.prochain().await
                && evenement.genre == Genre::Maquettes
            {
                return evenement.donnees.clone();
            }
        }
    });
    assert_eq!(dite.await.unwrap(), json!({"conversationId": CONVERSATION}));
    // « Remettre » la réponse : le fichier est de nouveau la première, rien de plus à garder.
    remettre(&monde, &tour, Sens::Remettre).await;
    assert_eq!(vues(), (deux(), vec![1]));
}

#[tokio::test(flavor = "multi_thread")]
async fn pendant_une_reponse_qui_travaille_ou_qui_attend_rien_n_est_remis() {
    let mut reponses_du_modele = ecrit_et_modifie();
    reponses_du_modele.extend([
        vec![attendre(), texte("Je réfléchis."), fin("stop")],
        vec![appels(&[("shell", json!({"command": COMPTEE}))]), fin("tool_calls")],
        vec![texte("Non."), fin("stop")],
    ]);
    let monde = monde(reponses_du_modele);
    std::fs::write(a(&monde, "a.txt"), "avant").unwrap();
    let tour = un_tour(&monde, "Change tout.").await["id"]
        .as_str()
        .unwrap()
        .to_string();
    let refusee = async || {
        let refus = monde.boucle.remettre(CONVERSATION, &tour, Sens::Remettre, true).await;
        assert_eq!(refus.unwrap_err().code, Code::BoucleTourEnCours);
        assert_eq!(monde.boucle.changements(CONVERSATION).await.unwrap()["enCours"], true);
        assert_eq!(lire(&monde, "a.txt").as_deref(), Some("après"));
    };
    let seconde = commencer(&monde, "Réfléchis.").await;
    attendre_la_demande(&monde, 2).await;
    refusee().await;
    monde.modele.porte.notify_one();
    attendre_l_etat(&monde.boucle, &seconde, "fini").await;
    // Une question posée compte aussi : la réponse n'a pas fini.
    let troisieme = commencer(&monde, "Lance.").await;
    let (_, id) = attendre_l_accord(&monde, &troisieme).await;
    refusee().await;
    repondre(&monde, &troisieme, &id, Choix::Refuser).await.unwrap();
    attendre_l_etat(&monde.boucle, &troisieme, "fini").await;
    assert_eq!(remettre(&monde, &tour, Sens::Remettre).await["revenus"], 2);
    // Refusée, la commande n'a pas tourné : elle n'est pas notée.
    assert_eq!(reponses(&monde).await.len(), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn un_message_envoye_pendant_une_remise_part_apres_elle_et_le_modele_la_lit() {
    let monde = Arc::new(monde(vec![
        vec![
            appels(
                &(0..32)
                    .map(|rang| ("write", json!({"path": format!("{rang}.txt"), "content": "neuf"})))
                    .collect::<Vec<_>>(),
            ),
            fin("tool_calls"),
        ],
        vec![texte("C'est fait."), fin("stop")],
        vec![texte("D'accord."), fin("stop")],
    ]));
    let tour = un_tour(&monde, "Écris.").await["id"].as_str().unwrap().to_string();
    let remise = {
        let (monde, tour) = (monde.clone(), tour.clone());
        tokio::spawn(async move { remettre(&monde, &tour, Sens::Remettre).await })
    };
    attendre_que("un premier fichier retiré", async || {
        if a(&monde, "31.txt").exists() {
            Err("encore là")
        } else {
            Ok(())
        }
    })
    .await;
    un_tour(&monde, "Et maintenant ?").await;
    assert_eq!(remise.await.unwrap()["revenus"], 32);
    let recus = monde.modele.recus.lock().unwrap().clone();
    let lus = recus[2]["messages"].to_string();
    assert!(lus.contains("the user undid the file changes"), "{lus}");
    assert!((0..32).all(|rang| lire(&monde, &format!("{rang}.txt")).is_none()));
}

#[tokio::test(flavor = "multi_thread")]
async fn ce_qu_un_sous_agent_ecrit_revient_avec_la_reponse_qui_l_a_lance() {
    let monde = monde(vec![
        vec![
            appels(&[
                ("write", json!({"path": "elle.txt", "content": "elle"})),
                (
                    "task",
                    json!({"description": "Écrire", "prompt": "Écris a.txt.", "subagent_type": "general"}),
                ),
            ]),
            fin("tool_calls"),
        ],
        vec![
            appels(&[("write", json!({"path": "a.txt", "content": "lui"}))]),
            fin("tool_calls"),
        ],
        vec![texte("Écrit."), fin("stop")],
        vec![texte("C'est fait."), fin("stop")],
    ]);
    std::fs::write(a(&monde, "a.txt"), "avant").unwrap();
    let tour = un_tour(&monde, "Délègue.").await["id"].as_str().unwrap().to_string();
    assert_eq!(lire(&monde, "a.txt").as_deref(), Some("lui"));
    let siennes = reponses(&monde).await;
    assert_eq!((siennes.len(), siennes[0]["id"].as_str()), (1, Some(tour.as_str())));
    let fichiers: Vec<(&str, &Value)> = siennes[0]["fichiers"]
        .as_array()
        .unwrap()
        .iter()
        .map(|fichier| (fichier["nom"].as_str().unwrap(), &fichier["appels"]))
        .collect();
    // L'appel qui l'a lancé : celui que la page a dans la conversation.
    assert!(fichiers.contains(&("elle.txt", &json!(["call_0"]))), "{fichiers:?}");
    assert!(fichiers.contains(&("a.txt", &json!(["call_1"]))), "{fichiers:?}");
    assert_eq!(remettre(&monde, &tour, Sens::Remettre).await["revenus"], 2);
    assert_eq!(
        (lire(&monde, "a.txt").as_deref(), lire(&monde, "elle.txt")),
        (Some("avant"), None)
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn une_commande_n_est_pas_suivie_mais_la_reponse_le_dit() {
    let monde = monde(puis_des_mots(&[
        ("write", json!({"path": "a.txt", "content": "a"})),
        ("shell", json!({"command": COMPTEE})),
    ]));
    regler(&monde, "tout-autoriser").await;
    let tour = un_tour(&monde, "Lance.").await["id"].as_str().unwrap().to_string();
    let vue = &reponses(&monde).await[0];
    assert_eq!(
        (&vue["commande"], vue["fichiers"].as_array().unwrap().len()),
        (&json!(true), 1)
    );
    let remise = remettre(&monde, &tour, Sens::Remettre).await;
    let dite = remise["message"]["content"].as_str().unwrap();
    assert!(
        dite.contains(" What your shell commands changed in other files was not undone. "),
        "{dite}"
    );
    assert_eq!((lire(&monde, "a.txt"), lancements(&monde)), (None, 1));
}

#[tokio::test(flavor = "multi_thread")]
async fn la_fiche_qu_axolithe_ecrit_dans_un_dossier_de_travail_part_avec_lui() {
    let monde = monde(puis_des_mots(&[(
        "write",
        json!({"path": "compteur.py", "content": "print(1)"}),
    )]));
    *monde.modele.travaux.lock().unwrap() = Some(Arc::default());
    regler(&monde, "tout-autoriser").await;
    let tour = un_tour(&monde, "Compte les mots").await["id"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(lire(&monde, "compteur/AGENTS.md").is_some());
    assert_eq!(remettre(&monde, &tour, Sens::Remettre).await["revenus"], 2);
    assert!(!a(&monde, "compteur").exists());
    assert_eq!(remettre(&monde, &tour, Sens::Retablir).await["revenus"], 2);
    assert!(lire(&monde, "compteur/AGENTS.md").is_some());
}

#[tokio::test(flavor = "multi_thread")]
async fn sans_historique_la_note_revient_a_la_page_et_rien_n_est_ecrit_dans_la_base() {
    let monde = monde(ecrit_et_modifie());
    std::fs::write(a(&monde, "a.txt"), "avant").unwrap();
    let sans = Nouveau {
        historique: false,
        ..nouveau("Change tout.")
    };
    let vue = monde.boucle.commencer(sans).await.unwrap();
    let tour = vue["id"].as_str().unwrap();
    attendre_l_etat(&monde.boucle, tour, "fini").await;
    let remise = monde
        .boucle
        .remettre(CONVERSATION, tour, Sens::Remettre, false)
        .await
        .unwrap();
    assert_eq!((&remise["revenus"], &remise["revision"]), (&json!(2), &Value::Null));
    assert_eq!(remise["message"]["content"], UNDONE);
    // La page rechargée la relit du dernier tour, seul à la tenir.
    let gardee = monde.boucle.gardee(CONVERSATION).await.unwrap();
    assert_eq!(gardee["messages"].as_array().unwrap().last(), Some(&remise["message"]));
    let resume = axolithe_store::conversations::resume_de(&monde.services.base.tenir(), CONVERSATION).unwrap();
    assert_eq!(resume, None);
}

/// Un message resté sans réponse (le modèle l'a refusé), puis une réponse d'avant remise : la conversation dit toujours pourquoi il
/// est resté là, et il en est encore le dernier.
#[tokio::test(flavor = "multi_thread")]
async fn remettre_garde_le_message_sans_reponse_et_sa_raison() {
    let mut reponses_du_modele = ecrit_et_modifie();
    reponses_du_modele.push(vec![json!({"refus": "trop long"})]);
    let monde = monde(reponses_du_modele);
    std::fs::write(a(&monde, "a.txt"), "avant").unwrap();
    let vue = un_tour(&monde, "Change tout.").await;
    let rate = monde.boucle.commencer(nouveau("Et la suite ?")).await.unwrap();
    let fini = attendre_l_etat(&monde.boucle, rate["id"].as_str().unwrap(), "echec").await;
    assert_eq!(fini["fin"]["sansReponse"], true, "{fini}");
    assert!(monde.boucle.bloque(CONVERSATION).await.unwrap().is_some());
    remettre(&monde, vue["id"].as_str().unwrap(), Sens::Remettre).await;
    assert!(monde.boucle.bloque(CONVERSATION).await.unwrap().is_some());
    assert_eq!(messages(&monde).await.last().unwrap()["content"], "Et la suite ?");
}

#[tokio::test(flavor = "multi_thread")]
async fn regenerer_garde_la_note_d_une_reponse_d_avant() {
    let mut reponses_du_modele = ecrit_et_modifie();
    reponses_du_modele.extend([
        vec![texte("Deux."), fin("stop")],
        vec![texte("Deux, encore."), fin("stop")],
    ]);
    let monde = monde(reponses_du_modele);
    std::fs::write(a(&monde, "a.txt"), "avant").unwrap();
    let tour = un_tour(&monde, "Change tout.").await["id"]
        .as_str()
        .unwrap()
        .to_string();
    un_tour(&monde, "Un et un ?").await;
    remettre(&monde, &tour, Sens::Remettre).await;
    let vue = monde
        .boucle
        .commencer(Nouveau {
            regenerer: true,
            ..nouveau("")
        })
        .await
        .unwrap();
    attendre_l_etat(&monde.boucle, vue["id"].as_str().unwrap(), "fini").await;
    assert_eq!(notes(&monde).await, [UNDONE]);
    assert_eq!(
        echanges(&monde).await,
        [
            "user : Change tout.",
            "assistant : C'est fait.",
            "user : Un et un ?",
            "assistant : Deux, encore."
        ]
    );
}

/// Axolithe coupé pendant un appel : ce qu'il avait annoncé se lit sur le disque au lancement, avant que rien n'y touche.
#[tokio::test(flavor = "multi_thread")]
async fn au_lancement_ce_qu_un_arret_a_coupe_est_lu_sur_le_disque() {
    let mut monde = monde(vec![
        vec![
            appels(&[
                ("write", json!({"path": "a.txt", "content": "après"})),
                ("shell", json!({"command": COMPTEE})),
            ]),
            fin("tool_calls"),
        ],
        vec![texte("C'est fait."), fin("stop")],
    ]);
    std::fs::write(a(&monde, "a.txt"), "avant").unwrap();
    let tour = commencer(&monde, "Écris.").await;
    attendre_l_accord(&monde, &tour).await;
    // L'issue n'a pas eu le temps de s'écrire.
    let journal = monde
        .services
        .historique_dossier
        .join(CONVERSATION)
        .join("changements")
        .join("journal.jsonl");
    let texte = std::fs::read_to_string(&journal).unwrap();
    std::fs::write(&journal, format!("{}\n", texte.lines().next().unwrap())).unwrap();
    let _ancienne = relancer(&mut monde).await;
    let texte = std::fs::read_to_string(&journal).unwrap();
    assert_eq!(texte.lines().count(), 2);
    assert!(texte.contains(r#""issue":[{"fait":null}]"#), "{texte}");
    // La réponse attend toujours votre accord : elle ne se remet qu'une fois finie.
    let refus = monde.boucle.remettre(CONVERSATION, &tour, Sens::Remettre, true).await;
    assert_eq!(refus.unwrap_err().code, Code::BoucleTourEnCours);
    monde.boucle.arreter(&tour).await.unwrap();
    attendre_l_etat(&monde.boucle, &tour, "interrompu").await;
    assert_eq!(remettre(&monde, &tour, Sens::Remettre).await["revenus"], 1);
    assert_eq!(lire(&monde, "a.txt").as_deref(), Some("avant"));
}

/// Écrit, mis en forme par une commande, un script créé puis effacé : « comme avant cette réponse », vraiment.
#[tokio::test(flavor = "multi_thread")]
async fn une_commande_apres_une_ecriture_n_empeche_pas_le_retour() {
    let monde = monde(puis_des_mots(&[
        ("write", json!({"path": "a.txt", "content": "Axolithe"})),
        ("write", json!({"path": "b.txt", "content": "Axolithe"})),
        ("write", json!({"path": "script.txt", "content": "un script"})),
        (
            "shell",
            json!({"command": "echo mis en forme > a.txt; echo mis en forme > b.txt; rm script.txt"}),
        ),
    ]));
    regler(&monde, "tout-autoriser").await;
    for nom in ["a.txt", "b.txt"] {
        std::fs::write(a(&monde, nom), "avant").unwrap();
    }
    let tour = un_tour(&monde, "Mets en forme.").await["id"]
        .as_str()
        .unwrap()
        .to_string();
    let mis_en_forme = lire(&monde, "a.txt");
    assert_ne!(mis_en_forme.as_deref(), Some("Axolithe"));
    assert_eq!(reponses(&monde).await[0]["aRemettre"], 2);
    // Entre la commande et le clic, vous changez l'un des deux : celui-là ne bouge pas.
    std::fs::write(a(&monde, "b.txt"), "à vous").unwrap();
    let prevue = monde
        .boucle
        .prevoir_la_remise(CONVERSATION, &tour, Sens::Remettre)
        .await
        .unwrap();
    assert_eq!((&prevue["reviennent"], &prevue["retires"]), (&json!(1), &json!([])));
    assert_eq!(prevue["laisses"][0]["raison"], "change");
    assert_eq!(lire(&monde, "a.txt"), mis_en_forme);
    let remise = remettre(&monde, &tour, Sens::Remettre).await;
    assert_eq!(
        (&remise["revenus"], &remise["laisses"]),
        (&json!(1), &prevue["laisses"])
    );
    assert_eq!(lire(&monde, "a.txt").as_deref(), Some("avant"));
    assert_eq!(lire(&monde, "b.txt").as_deref(), Some("à vous"));
    assert_eq!(remettre(&monde, &tour, Sens::Retablir).await["revenus"], 1);
    assert_eq!(lire(&monde, "a.txt"), mis_en_forme);
}

/// Arrêtée au milieu, une commande a pu écrire quand même.
#[tokio::test(flavor = "multi_thread")]
async fn ce_qu_une_commande_arretee_avait_deja_change_revient_aussi() {
    let monde = monde(puis_des_mots(&[
        ("write", json!({"path": "a.txt", "content": "Axolithe"})),
        (
            "shell",
            json!({"command": "echo commence > a.txt; echo x > vu.txt; sleep 60"}),
        ),
    ]));
    regler(&monde, "tout-autoriser").await;
    std::fs::write(a(&monde, "a.txt"), "avant").unwrap();
    let tour = commencer(&monde, "Lance.").await;
    attendre_que("la commande commencée", async || {
        if a(&monde, "vu.txt").exists() {
            Ok(())
        } else {
            Err("pas encore")
        }
    })
    .await;
    // Pendant qu'elle tourne, rien ne se prévoit ni ne se remet.
    let refus = monde
        .boucle
        .prevoir_la_remise(CONVERSATION, &tour, Sens::Remettre)
        .await;
    assert_eq!(refus.unwrap_err().code, Code::BoucleTourEnCours);
    monde.boucle.arreter(&tour).await.unwrap();
    attendre_l_etat(&monde.boucle, &tour, "interrompu").await;
    assert_eq!(remettre(&monde, &tour, Sens::Remettre).await["revenus"], 1);
    assert_eq!(lire(&monde, "a.txt").as_deref(), Some("avant"));
}
