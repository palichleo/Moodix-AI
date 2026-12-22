//! tests/montages.mjs, ce qui se joue dans les fiches : gardées, listées, relues, renommées, mises de côté,
//! revenues, parties après 30 jours, suivant leur projet ; illisibles jamais écrasées.

use super::*;

const C: &str = "11111111-1111-4111-8111-111111111111";
const P: &str = "22222222-2222-4222-8222-222222222222";

fn id(n: u32) -> String {
    format!("{n:08}-0000-4000-8000-000000000000")
}

fn prise(n: u32) -> Value {
    json!({ "conversationId": C, "runId": id(n), "output": 0 })
}

#[test]
fn toutes_les_prises_de_la_bobine_sont_visibles_dans_les_deux_listes() {
    let mut bobine = film();
    bobine["plans"] = json!([
        {"source": prise(12)}, {"source": prise(14)}, {"prompt": "à créer"},
        {"source": prise(9)}, {"source": prise(14)}, {"source": prise(16)}
    ]);
    bobine["archived"] = json!({"at": "2026-11-20T03:00:00.000Z"});
    let carte = super::resume(bobine.as_object().unwrap());
    let attendues = json!([prise(12), prise(14), prise(9), prise(14), prise(16)]);
    assert_eq!(carte["pictures"], attendues);
    assert_eq!(carte["archived"]["pictures"], attendues);
}

fn film() -> Value {
    let mut bobine = modele::nouvelle("Le pêcheur à l’aube", "16:9", &id(900), "2026-11-20T03:00:00.000Z").unwrap();
    bobine.insert(
        "plans".into(),
        json!([
            { "id": id(1), "source": prise(12), "kind": "video", "from": 0, "to": 5 },
            { "id": id(2), "source": prise(14), "kind": "video", "from": 1, "to": 4, "frame": "fill", "volume": 0.5 },
            { "id": id(3), "source": prise(9), "kind": "image", "to": 2 },
        ]),
    );
    bobine.insert(
        "sounds".into(),
        json!([{ "id": id(4), "source": prise(16), "track": "music", "at": 0, "from": 0, "to": 30, "volume": 0.4 }]),
    );
    Value::Object(bobine)
}

fn change(bobine: &Value, cle: &str, valeur: Value) -> Value {
    let mut copie = bobine.clone();
    copie[cle] = valeur;
    copie
}

fn neuve(n: u32, nom: &str) -> Value {
    Value::Object(modele::nouvelle(nom, "16:9", &id(n), &instants::maintenant()).unwrap())
}

fn ouvrir() -> (tempfile::TempDir, Base) {
    let dossier = tempfile::tempdir().unwrap();
    let base = Base::ouvrir(&dossier.path().join("moodix.sqlite")).unwrap();
    (dossier, base)
}

/// Une bobine écrite telle quelle (une main, un disque, une règle plus dure), comme la reprise peut en apporter.
async fn poser_texte(base: &Base, projet: &str, id: &str, texte: &str) {
    let (projet, id, texte) = (projet.to_string(), id.to_string(), texte.to_string());
    base.avec(move |connexion| {
        connexion.execute(
            "INSERT INTO bobines (id, projet, modifie_le, texte) VALUES (?1, ?2, '2026-11-01T00:00:00.000Z', ?3)",
            params![id, projet, texte],
        )
    })
    .await
    .unwrap();
}

async fn texte_de(base: &Base, projet: &str, id: &str) -> String {
    let (projet, id) = (projet.to_string(), id.to_string());
    base.avec(move |connexion| {
        connexion.query_row(
            "SELECT texte FROM bobines WHERE projet = ?1 AND id = ?2 AND corbeille_le IS NULL",
            params![projet, id],
            |rangee| rangee.get::<_, String>(0),
        )
    })
    .await
    .unwrap()
}

fn noms(liste: &[Value]) -> Vec<String> {
    let mut noms: Vec<String> = liste
        .iter()
        .map(|bobine| bobine["name"].as_str().unwrap().to_string())
        .collect();
    noms.sort();
    noms
}

#[tokio::test]
async fn les_bobines_d_un_projet_sont_gardees_listees_relues_et_mises_de_cote() {
    let (_dossier, base) = ouvrir();
    assert!(lister(&base, P).await.unwrap().is_empty());
    let premiere = enregistrer(&base, P, &film(), false).await.unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&texte_de(&base, P, &id(900)).await).unwrap(),
        premiere
    );
    tokio::time::sleep(std::time::Duration::from_millis(15)).await;
    let mut autre = change(&film(), "name", json!("Autre nom"));
    autre["createdAt"] = json!("2001-01-01T00:00:00.000Z");
    autre["updatedAt"] = json!("2001-01-01T00:00:00.000Z");
    let encore = enregistrer(&base, P, &autre, false).await.unwrap();
    assert_eq!(encore["createdAt"], premiere["createdAt"]);
    assert!(encore["updatedAt"].as_str() > premiere["updatedAt"].as_str());
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    enregistrer(&base, P, &neuve(901, "Sans titre"), false).await.unwrap();
    let liste = lister(&base, P).await.unwrap();
    let ids: Vec<&str> = liste.iter().map(|bobine| bobine["id"].as_str().unwrap()).collect();
    assert_eq!(ids, [id(901), id(900)], "la dernière changée d'abord");
    let mut resume = liste[1].clone();
    resume["updatedAt"] = json!("");
    assert_eq!(
        resume,
        json!({ "id": id(900), "name": "Autre nom", "format": "16:9", "plans": 3, "sounds": 1, "seconds": 10, "updatedAt": "", "pictures": [prise(12), prise(14), prise(9)] })
    );
    assert_eq!(lire(&base, P, &id(900)).await.unwrap(), encore);
    // Renommée depuis son menu : son nom seul, sa date de changement telle quelle.
    renommer(&base, P, &id(900), &json!("Le phare")).await.unwrap();
    assert_eq!(
        lire(&base, P, &id(900)).await.unwrap(),
        change(&encore, "name", json!("Le phare"))
    );
    renommer(&base, P, &id(900), &json!("Autre nom")).await.unwrap();
    // Une bobine qui ne se lit pas est dite telle.
    poser_texte(&base, P, &id(902), "{ not json").await;
    assert_eq!(
        noms(&lister(&base, P).await.unwrap()),
        ["Autre nom", "Bobine illisible", "Sans titre"]
    );
    assert!(lister(&base, "inbox").await.unwrap().is_empty());
    assert_eq!(lire(&base, "inbox", &id(900)).await.unwrap_err().statut, 404);
    assert_eq!(lister(&base, "../autre").await.unwrap_err().code, Code::ProjetInvalide);
    assert_eq!(
        lire(&base, P, &format!("../{}", id(900))).await.unwrap_err().texte(),
        "Bobine : identifiant invalide."
    );
    // Retirée : hors de la liste, mise de côté, jamais effacée.
    assert_eq!(
        retirer(&base, P, &id(900)).await.unwrap(),
        json!({ "removed": id(900) })
    );
    let restantes: Vec<Value> = lister(&base, P)
        .await
        .unwrap()
        .into_iter()
        .filter(|b| b.get("unreadable").is_none())
        .collect();
    assert_eq!(restantes.len(), 1);
    assert_eq!(lire(&base, P, &id(900)).await.unwrap_err().statut, 404);
    assert_eq!(retirer(&base, P, &id(900)).await.unwrap_err().statut, 404);
    assert_eq!(
        utilisations(&base, P, false).await.unwrap()[0],
        (format!("{C}/{}", id(12)), vec!["Autre nom".to_string()])
    );
}

#[tokio::test]
async fn enregistrer_met_la_bobine_dans_les_archives_telle_qu_elle_est() {
    let (_dossier, base) = ouvrir();
    enregistrer(&base, P, &film(), false).await.unwrap();
    assert!(lire(&base, P, &id(900)).await.unwrap().get("archived").is_none());
    let mise = enregistrer(&base, P, &film(), true).await.unwrap();
    let mut attendue = Map::new();
    attendue.insert("at".into(), mise["updatedAt"].clone());
    attendue.extend(modele::contenu(mise.as_object().unwrap()));
    assert_eq!(mise["archived"], Value::Object(attendue));
    // Changée après : ce qui est dans les Archives reste tel quel, quoi que la page en envoie.
    let mut changee = change(&film(), "name", json!("Autre nom"));
    changee["plans"] = json!([]);
    changee["archived"] = json!({ "at": "2001-01-01T00:00:00.000Z", "name": "Faux", "plans": [] });
    let apres = enregistrer(&base, P, &changee, false).await.unwrap();
    assert_eq!(
        (apres["name"].clone(), apres["archived"].clone()),
        (json!("Autre nom"), mise["archived"].clone())
    );
    // Ni pour une bobine jamais mise : ce que la page envoie d'une version n'est jamais pris.
    let fausse = change(
        &neuve(901, "Sans titre"),
        "archived",
        json!({ "at": "2001-01-01T00:00:00.000Z", "name": "Faux" }),
    );
    enregistrer(&base, P, &fausse, false).await.unwrap();
    assert!(lire(&base, P, &id(901)).await.unwrap().get("archived").is_none());
    // Listée avec ce que les Archives en montrent : la bobine qu'ouvre son clic, telle qu'elle est maintenant.
    let liste = lister(&base, P).await.unwrap();
    let carte = liste.iter().find(|bobine| bobine["id"] == json!(id(900))).unwrap();
    assert_eq!(
        carte["archived"],
        json!({ "at": mise["archived"]["at"], "seconds": 0, "plans": 0, "pictures": [] })
    );
}

#[tokio::test]
async fn une_bobine_illisible_n_est_jamais_ecrasee_et_va_a_la_corbeille_telle_quelle() {
    let (_dossier, base) = ouvrir();
    let abimee = format!("{{\"schemaVersion\": 1, \"id\": \"{}\", \"name\": ", id(900));
    let refusee = change(&change(&film(), "id", json!(id(901))), "format", json!("2.39:1")).to_string();
    poser_texte(&base, P, &id(900), &abimee).await;
    poser_texte(&base, P, &id(901), &refusee).await;
    for (n, dit) in [(900, "abîmé"), (901, "Format de bobine inconnu")] {
        let ecrasee = enregistrer(&base, P, &change(&film(), "id", json!(id(n))), false)
            .await
            .unwrap_err();
        assert_eq!((ecrasee.statut, ecrasee.code), (409, Code::BobineIllisibleGardee));
        assert_eq!(
            enregistrer(&base, P, &change(&film(), "id", json!(id(n))), true)
                .await
                .unwrap_err()
                .statut,
            409
        );
        let lue = lire(&base, P, &id(n)).await.unwrap_err();
        assert_eq!(lue.statut, 400);
        assert!(lue.texte().contains(dit), "{}", lue.texte());
    }
    assert_eq!(texte_de(&base, P, &id(900)).await, abimee);
    assert_eq!(texte_de(&base, P, &id(901)).await, refusee);
    for n in [900, 901] {
        assert_eq!(retirer(&base, P, &id(n)).await.unwrap(), json!({ "removed": id(n) }));
    }
    let gardees: Vec<String> = base
        .avec(|connexion| {
            let mut requete =
                connexion.prepare("SELECT texte FROM bobines WHERE corbeille_le IS NOT NULL ORDER BY id")?;
            requete.query_map([], |rangee| rangee.get(0))?.collect()
        })
        .await
        .unwrap();
    assert_eq!(gardees, [abimee, refusee]);
    // Sa place libre, la bobine que la page tient y est gardée à nouveau.
    assert_eq!(
        enregistrer(&base, P, &film(), false).await.unwrap()["name"],
        "Le pêcheur à l’aube"
    );
}

#[tokio::test]
async fn une_bobine_illisible_est_listee_par_son_nom() {
    let (_dossier, base) = ouvrir();
    enregistrer(&base, P, &film(), true).await.unwrap();
    poser_texte(
        &base,
        P,
        &id(901),
        &format!(
            "{{\"schemaVersion\": 1, \"id\": \"{}\", \"name\": \"L\\u2019aube\", \"plans\": [",
            id(901)
        ),
    )
    .await;
    poser_texte(
        &base,
        P,
        &id(902),
        &change(&change(&film(), "id", json!(id(902))), "name", json!("Ancienne règle"))
            .to_string()
            .replace("16:9", "2.39:1"),
    )
    .await;
    poser_texte(&base, P, &id(903), "{ not json").await;
    let liste = lister(&base, P).await.unwrap();
    let mut dits: Vec<(String, String, bool)> = liste
        .iter()
        .map(|b| {
            (
                b["id"].as_str().unwrap().into(),
                b["name"].as_str().unwrap().into(),
                b.get("unreadable").is_some(),
            )
        })
        .collect();
    dits.sort();
    assert_eq!(
        dits,
        [
            (id(900), "Le pêcheur à l’aube".into(), false),
            (id(901), "L’aube (illisible)".into(), true),
            (id(902), "Ancienne règle (illisible)".into(), true),
            (id(903), "Bobine illisible".into(), true),
        ]
    );
    assert_eq!(
        liste.iter().find(|b| b["id"] == json!(id(903))).unwrap()["updatedAt"],
        "2026-11-01T00:00:00.000Z"
    );
    assert_eq!(liste.iter().filter(|b| b.get("archived").is_some()).count(), 1);
}

#[tokio::test]
async fn la_corbeille_dit_ses_bobines_et_en_efface_une_sans_toucher_l_ouverte() {
    let (_dossier, base) = ouvrir();
    assert!(a_la_corbeille(&base).await.unwrap().is_empty());
    // Supprimée deux fois : une seule ligne, sa dernière copie, celle que « Restaurer » rend.
    for nom in ["Première", "Seconde"] {
        enregistrer(&base, P, &change(&film(), "name", json!(nom)), false)
            .await
            .unwrap();
        retirer(&base, P, &id(900)).await.unwrap();
    }
    // Illisible, dans un autre projet : dite aussi.
    poser_texte(&base, "inbox", &id(901), "{ not json").await;
    retirer(&base, "inbox", &id(901)).await.unwrap();
    let dites = a_la_corbeille(&base).await.unwrap();
    assert!(dites.iter().all(|b| b["deletedAt"].is_string()));
    let mut noms: Vec<(&str, &str)> = dites
        .iter()
        .map(|b| (b["project"].as_str().unwrap(), b["name"].as_str().unwrap()))
        .collect();
    noms.sort();
    let mut attendus = [("inbox", "Bobine illisible"), (P, "Seconde")];
    attendus.sort();
    assert_eq!(noms, attendus);
    // Une bobine ouverte depuis sous le même identifiant : l'effacer de la corbeille n'y touche pas.
    enregistrer(&base, P, &change(&film(), "name", json!("Gardée depuis")), false)
        .await
        .unwrap();
    assert_eq!(effacer(&base, P, &id(900)).await.unwrap(), json!({ "erased": id(900) }));
    assert_eq!(lire(&base, P, &id(900)).await.unwrap()["name"], "Gardée depuis");
    assert_eq!(a_la_corbeille(&base).await.unwrap().len(), 1);
    assert_eq!(
        effacer(&base, P, &id(900)).await.unwrap_err().code,
        Code::BobineHorsCorbeille
    );
}

#[tokio::test]
async fn une_bobine_mise_de_cote_revient_et_part_apres_30_jours() {
    let (_dossier, base) = ouvrir();
    let gardee = enregistrer(&base, P, &film(), true).await.unwrap();
    retirer(&base, P, &id(900)).await.unwrap();
    assert_eq!(
        restaurer(&base, P, &id(900)).await.unwrap(),
        json!({ "restored": id(900) })
    );
    assert_eq!(lire(&base, P, &id(900)).await.unwrap(), gardee);
    let partie = restaurer(&base, P, &id(900)).await.unwrap_err();
    assert_eq!(
        (partie.statut, partie.texte()),
        (404, "Cette bobine n’est plus dans la corbeille.".to_string())
    );
    // Mise de côté deux fois : la dernière copie revient. Jamais par-dessus une bobine ouverte du même identifiant.
    retirer(&base, P, &id(900)).await.unwrap();
    enregistrer(&base, P, &change(&film(), "name", json!("Seconde")), false)
        .await
        .unwrap();
    retirer(&base, P, &id(900)).await.unwrap();
    enregistrer(
        &base,
        P,
        &change(&neuve(900, "Gardée depuis"), "id", json!(id(900))),
        false,
    )
    .await
    .unwrap();
    assert_eq!(
        restaurer(&base, P, &id(900)).await.unwrap_err().code,
        Code::BobineMemeIdentifiant
    );
    retirer(&base, P, &id(900)).await.unwrap();
    restaurer(&base, P, &id(900)).await.unwrap();
    assert_eq!(lire(&base, P, &id(900)).await.unwrap()["name"], "Gardée depuis");
    assert_eq!(
        restaurer(&base, P, &format!("../{}", id(900)))
            .await
            .unwrap_err()
            .texte(),
        "Bobine : identifiant invalide."
    );
    // 30 jours après leur mise de côté, elles partent ; avant, elles restent.
    let maintenant = instants::maintenant_ms();
    let parties = vider_corbeille(&base, maintenant).await.unwrap();
    assert!(parties.is_empty());
    let parties = vider_corbeille(&base, maintenant + 31 * 24 * 3600 * 1000)
        .await
        .unwrap();
    assert_eq!(
        parties,
        [(P.to_string(), id(900)), (P.to_string(), id(900))],
        "les deux copies, pas la bobine ouverte"
    );
    assert_eq!(lire(&base, P, &id(900)).await.unwrap()["name"], "Gardée depuis");
    assert_eq!(
        restaurer(&base, P, &id(900)).await.unwrap_err().code,
        Code::BobineHorsCorbeille
    );
}

#[tokio::test]
async fn deux_mises_de_cote_dans_la_meme_seconde_gardent_les_deux() {
    let (_dossier, base) = ouvrir();
    let premier = enregistrer(&base, "inbox", &change(&film(), "name", json!("Premier")), false)
        .await
        .unwrap();
    retirer(&base, "inbox", &id(900)).await.unwrap();
    enregistrer(&base, "inbox", &change(&premier, "name", json!("Second")), false)
        .await
        .unwrap();
    retirer(&base, "inbox", &id(900)).await.unwrap();
    restaurer(&base, "inbox", &id(900)).await.unwrap();
    assert_eq!(lire(&base, "inbox", &id(900)).await.unwrap()["name"], "Second");
}

#[tokio::test]
async fn les_bobines_d_un_projet_qui_part_le_suivent_sans_rien_ecraser() {
    let (_dossier, base) = ouvrir();
    enregistrer(&base, P, &film(), true).await.unwrap();
    enregistrer(
        &base,
        P,
        &change(&film(), "name", json!("Le pêcheur, changé depuis")),
        false,
    )
    .await
    .unwrap();
    enregistrer(&base, P, &neuve(901, "La seconde"), false).await.unwrap();
    enregistrer(&base, P, &neuve(903, "Mise de côté"), false).await.unwrap();
    retirer(&base, P, &id(903)).await.unwrap();
    poser_texte(&base, P, &id(902), "{ not json").await;
    enregistrer(&base, "inbox", &neuve(901, "Déjà là"), false)
        .await
        .unwrap();
    enregistrer(&base, "inbox", &neuve(903, "Autre, mise de côté"), false)
        .await
        .unwrap();
    retirer(&base, "inbox", &id(903)).await.unwrap();
    let archivee = texte_de(&base, P, &id(900)).await;
    let carte = lister(&base, P)
        .await
        .unwrap()
        .into_iter()
        .find(|b| b["id"] == json!(id(900)))
        .unwrap()["archived"]
        .clone();
    assert_eq!(
        (carte["plans"].clone(), carte["seconds"].clone()),
        (json!(3), json!(10))
    );
    assert!(utilisations(&base, "inbox", false).await.unwrap().is_empty());

    assert_eq!(deplacer_projet(&base, P, "inbox").await.unwrap(), json!({ "moved": 3 }));
    // La bobine des Archives : le même texte, octet pour octet, sa carte avec elle.
    assert_eq!(texte_de(&base, "inbox", &id(900)).await, archivee);
    let liste = lister(&base, "inbox").await.unwrap();
    assert_eq!(
        liste.iter().find(|b| b["id"] == json!(id(900))).unwrap()["archived"],
        carte
    );
    assert_eq!(
        noms(&liste),
        ["Bobine illisible", "Déjà là", "La seconde", "Le pêcheur, changé depuis"]
    );
    assert_eq!(lire(&base, "inbox", &id(901)).await.unwrap()["name"], "Déjà là");
    let venue = liste.iter().find(|b| b["name"] == "La seconde").unwrap();
    assert_ne!(venue["id"], json!(id(901)));
    assert_eq!(
        lire(&base, "inbox", venue["id"].as_str().unwrap()).await.unwrap()["id"],
        venue["id"],
        "son texte dit son nouvel identifiant"
    );
    assert_eq!(texte_de(&base, "inbox", &id(902)).await, "{ not json");
    assert_eq!(
        utilisations(&base, "inbox", false).await.unwrap()[0],
        (format!("{C}/{}", id(12)), vec!["Le pêcheur, changé depuis".to_string()])
    );
    assert!(lister(&base, P).await.unwrap().is_empty());
    // Les deux mises de côté sont là, aucune par-dessus l'autre.
    restaurer(&base, "inbox", &id(903)).await.unwrap();
    retirer(&base, "inbox", &id(903)).await.unwrap();
    let corbeille: i64 = base
        .avec(|connexion| {
            connexion.query_row("SELECT count(*) FROM bobines WHERE corbeille_le IS NOT NULL", [], |r| {
                r.get(0)
            })
        })
        .await
        .unwrap();
    assert_eq!(corbeille, 2);
    // Redemandé, ou pour la même place, ou pour un projet qui n'en a pas : rien.
    assert_eq!(deplacer_projet(&base, P, "inbox").await.unwrap(), json!({ "moved": 0 }));
    assert_eq!(
        deplacer_projet(&base, "inbox", "inbox").await.unwrap(),
        json!({ "moved": 0 })
    );
    assert_eq!(lister(&base, "inbox").await.unwrap().len(), 4);
    assert_eq!(
        deplacer_projet(&base, "../autre", "inbox").await.unwrap_err().code,
        Code::ProjetInvalide
    );
    // Un texte illisible dont l'identifiant est pris arrive sous un autre, tel quel.
    let troisieme = "55555555-5555-4555-8555-555555555555";
    enregistrer(&base, "inbox", &neuve(905, "Dernière"), false)
        .await
        .unwrap();
    poser_texte(&base, troisieme, &id(905), "{ not json either").await;
    assert_eq!(
        deplacer_projet(&base, troisieme, "inbox").await.unwrap(),
        json!({ "moved": 1 })
    );
    assert_eq!(lire(&base, "inbox", &id(905)).await.unwrap()["name"], "Dernière");
    let textes: Vec<String> = base
        .avec(|connexion| {
            let mut requete =
                connexion.prepare("SELECT texte FROM bobines WHERE projet = 'inbox' AND corbeille_le IS NULL")?;
            requete.query_map([], |rangee| rangee.get(0))?.collect()
        })
        .await
        .unwrap();
    assert_eq!(textes.iter().filter(|texte| *texte == "{ not json either").count(), 1);
}

#[tokio::test]
async fn les_bobines_des_archives_et_de_la_corbeille_sont_dites_avant_d_effacer_leurs_prises() {
    let (_dossier, base) = ouvrir();
    let originale = enregistrer(&base, "inbox", &film(), true).await.unwrap();
    enregistrer(
        &base,
        "inbox",
        &change(&change(&originale, "plans", json!([])), "sounds", json!([])),
        false,
    )
    .await
    .unwrap();
    let cle = format!("{C}/{}/0", id(12));
    let nom = originale["name"].as_str().unwrap().to_string();
    let trouve = |liste: Vec<(String, Vec<String>)>| liste.into_iter().find(|(c, _)| *c == cle).map(|(_, noms)| noms);
    assert_eq!(
        trouve(utilisations(&base, "inbox", true).await.unwrap()),
        Some(vec![nom.clone()])
    );
    retirer(&base, "inbox", &id(900)).await.unwrap();
    assert_eq!(
        trouve(utilisations(&base, "inbox", true).await.unwrap()),
        Some(vec![nom])
    );
}

#[tokio::test]
async fn les_sons_importes_que_nomment_les_bobines() {
    let (_dossier, base) = ouvrir();
    let fichier = format!("{}.wav", id(7));
    let son = json!({ "id": id(5), "source": { "file": fichier }, "track": "effects", "at": 0, "from": 0, "to": 3 });
    enregistrer(&base, P, &change(&film(), "sounds", json!([son])), true)
        .await
        .unwrap();
    enregistrer(&base, P, &change(&film(), "sounds", json!([])), false)
        .await
        .unwrap();
    let nommes = sons_importes(&base, P).await.unwrap().unwrap();
    assert_eq!(
        nommes.into_iter().collect::<Vec<_>>(),
        [fichier],
        "la version des Archives compte"
    );
    poser_texte(&base, P, &id(902), "{ not json").await;
    assert_eq!(
        sons_importes(&base, P).await.unwrap(),
        None,
        "illisible : on ne sait pas ce qu'elle nomme"
    );
}

#[tokio::test]
async fn le_serveur_change_une_bobine_sans_perdre_ce_que_la_page_y_ecrit() {
    let (_dossier, base) = ouvrir();
    let lue = enregistrer(&base, P, &film(), false).await.unwrap();
    let revision = lue["updatedAt"].as_str().unwrap().to_string();
    let bobine = lue["id"].as_str().unwrap().to_string();
    // Le serveur y écrit (une prise faite), pendant que la page tient celle d'avant.
    let ecrite = changer(&base, P, &bobine, |b| Some(change(b, "sounds", json!([]))))
        .await
        .unwrap()
        .unwrap();
    assert!(
        ecrite["updatedAt"].as_str().unwrap() > revision.as_str(),
        "sa révision avance toujours"
    );
    // Ce qu'il y écrit la met dans les Archives, comme un changement fait dans la page ; vide, elle n'y entre pas.
    let mut attendue = Map::new();
    attendue.insert("at".into(), ecrite["updatedAt"].clone());
    attendue.extend(modele::contenu(ecrite.as_object().unwrap()));
    assert_eq!(ecrite["archived"], Value::Object(attendue));
    enregistrer(&base, "inbox", &neuve(903, "Vide"), false).await.unwrap();
    let vide = changer(&base, "inbox", &id(903), |b| {
        Some(change(b, "name", json!("Encore vide")))
    })
    .await
    .unwrap()
    .unwrap();
    assert!(vide.get("archived").is_none());
    // La page enregistre la sienne : refusée, elle relit d'abord ; relue, elle passe.
    let refus = enregistrer_depuis(&base, P, &change(&lue, "name", json!("Aube")), false, Some(&revision))
        .await
        .unwrap_err();
    assert_eq!((refus.code, refus.statut), (Code::BobineChangeeDepuis, 409));
    let relue = ecrite["updatedAt"].as_str().unwrap().to_string();
    let gardee = enregistrer_depuis(&base, P, &change(&ecrite, "name", json!("Aube")), false, Some(&relue))
        .await
        .unwrap();
    assert_eq!(gardee["name"], "Aube");
    // Rien à y faire : rien n'est écrit. Partie à la corbeille : dit.
    assert_eq!(changer(&base, P, &bobine, |_| None).await.unwrap(), None);
    assert_eq!(lire(&base, P, &bobine).await.unwrap()["updatedAt"], gardee["updatedAt"]);
    retirer(&base, P, &bobine).await.unwrap();
    let partie = changer(&base, P, &bobine, |b| Some(b.clone())).await.unwrap_err();
    assert_eq!(partie.code, Code::BobineNExistePlus);
    // Une page qui la tenait encore ne la refait pas ; sans révision, c'est une bobine neuve.
    let relue = gardee["updatedAt"].as_str().unwrap();
    let refus = enregistrer_depuis(&base, P, &gardee, false, Some(relue))
        .await
        .unwrap_err();
    assert_eq!(refus.code, Code::BobineNExistePlus);
    assert!(lister(&base, P).await.unwrap().is_empty());
    enregistrer(&base, P, &gardee, false).await.unwrap();
}

/// Un projet supprimé pendant que son film attend dans la file : ses plans attendent là où va sa bobine.
#[tokio::test]
async fn les_plans_qui_attendent_dans_la_file_suivent_leur_bobine() {
    use crate::file_creations::{self, EtatDeLigne, Ligne};
    let (_dossier, base) = ouvrir();
    let bobine = id(900);
    enregistrer(&base, P, &film(), false).await.unwrap();
    // Le même identifiant est pris là où elle arrive : elle en reçoit un autre, ses plans avec elle.
    enregistrer(&base, "inbox", &neuve(900, "Une autre"), false)
        .await
        .unwrap();
    let ligne = |nom: &str, plan: Option<u32>| Ligne {
        id: nom.into(),
        conversation: C.into(),
        projet: P.into(),
        lieu: crate::traces::Lieu::Bobine,
        etat: EtatDeLigne::Attend,
        media: "video".into(),
        modele: "LTX 2.5".into(),
        prompt: "Un phare".into(),
        demande: Value::Null,
        plan: plan.map(|n| (id(900), id(n))),
        appel: None,
        essais: 0,
        erreur: None,
        cree_le: "2026-12-22T10:00:00.000Z".into(),
    };
    let lignes = vec![ligne("plan", Some(1)), ligne("seule", None)];
    base.faire(move |c| file_creations::ajouter(c, lignes)).await.unwrap();
    deplacer_projet(&base, P, "inbox").await.unwrap();
    let arrivee = lister(&base, "inbox").await.unwrap();
    let arrivee = arrivee.iter().find(|b| b["name"] == film()["name"]).unwrap()["id"].clone();
    assert_ne!(arrivee, bobine.as_str());
    let toutes = base.faire(|c| file_creations::toutes(c)).await.unwrap();
    let suivies: Vec<_> = toutes.iter().map(|l| (l.projet.as_str(), l.plan.as_ref())).collect();
    let plan = (arrivee.as_str().unwrap().to_string(), id(1));
    assert_eq!(suivies, [("inbox", Some(&plan)), ("inbox", None)]);
}

#[test]
fn le_nom_d_une_bobine_illisible_aussi_loin_que_son_texte_le_dit() {
    assert_eq!(
        nom_illisible("{\"name\": \"L\\u2019aube\", \"plans\": ["),
        "L’aube (illisible)"
    );
    assert_eq!(nom_illisible("{\"name\":\"  \""), "Bobine illisible");
    assert_eq!(nom_illisible("{ not json"), "Bobine illisible");
    assert_eq!(nom_illisible("{\"name\": \"\\x\"}"), "Bobine illisible");
    assert_eq!(
        nom_illisible(&format!("{{\"name\": \"{}\"}}", "é".repeat(100))),
        format!("{} (illisible)", "é".repeat(80))
    );
    assert_eq!(
        nom_illisible(&format!("{{\"name\": \"{}\"}}", "a".repeat(241))),
        "Bobine illisible"
    );
}
