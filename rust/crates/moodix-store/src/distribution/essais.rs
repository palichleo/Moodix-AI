//! tests/distribution.mjs et tests/relecture-bobine.mjs, ce qui se joue dans les fiches de la Distribution.

use super::*;

const C: &str = "11111111-1111-4111-8111-111111111111";
const P: &str = "22222222-2222-4222-8222-222222222222";

fn id(n: u32) -> String {
    format!("{n:08}-0000-4000-8000-000000000000")
}

fn prise(n: u32) -> Value {
    json!({ "conversationId": C, "runId": id(n), "output": 0 })
}

fn ouvrir() -> (tempfile::TempDir, Base) {
    let dossier = tempfile::tempdir().unwrap();
    let base = Base::ouvrir(&dossier.path().join("moodix.sqlite")).unwrap();
    (dossier, base)
}

fn noms(lue: &Value) -> Vec<String> {
    lue["members"]
        .as_array()
        .unwrap()
        .iter()
        .map(|membre| membre["name"].as_str().unwrap().to_string())
        .collect()
}

/// Des membres posés tels quels (une version d'avant, une main) : ce que la reprise peut apporter.
async fn poser(base: &Base, projet: &str, membres: Vec<Value>) {
    let projet = projet.to_string();
    dans(base, move |connexion| {
        let transaction = connexion.transaction().map_err(sql)?;
        ecrire_tous(&transaction, &projet, &membres)?;
        transaction.commit().map_err(sql)
    })
    .await
    .unwrap();
}

async fn bruts(base: &Base, projet: &str) -> Vec<Value> {
    let projet = projet.to_string();
    base.avec(move |connexion| {
        let mut requete = connexion.prepare("SELECT json FROM distribution WHERE projet = ?1 ORDER BY rang")?;
        requete
            .query_map(params![projet], |rangee| rangee.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()
    })
    .await
    .unwrap()
    .iter()
    .map(|texte| serde_json::from_str(texte).unwrap())
    .collect()
}

#[test]
fn un_mot_est_compare_sans_accents_casse_ni_espaces_doubles() {
    assert_eq!(replie("  Éloïse   d’Arc "), "eloise d'arc");
    assert_eq!(replie("Léon"), replie("Le\u{301}on"));
    assert_eq!(replie("THE  keeper"), "the keeper");
}

#[test]
fn un_membre_est_verifie() {
    let maintenant = "2026-12-05T22:00:00.000Z";
    let membre = verifier_membre(
        &json!({ "name": "  Mia ", "aliases": ["mia", "the keeper", "The  Keeper", ""], "pictures": [prise(7), prise(7)] }),
        maintenant,
        Some(&id(5)),
    )
    .unwrap();
    assert_eq!(
        Value::Object(membre),
        json!({ "id": id(5), "kind": "character", "name": "Mia", "aliases": ["the keeper"], "always": "", "pictures": [prise(7)], "voice": null, "createdAt": maintenant, "updatedAt": maintenant })
    );
    let refus = |entree: Value| verifier_membre(&entree, maintenant, Some(&id(5))).unwrap_err().texte();
    assert_eq!(refus(json!({ "name": "" })), "Nom : à écrire.");
    assert_eq!(refus(json!({ "name": 3 })), "Nom invalide.");
    assert_eq!(refus(json!({ "name": "X", "kind": "prop" })), "Ni personnage ni lieu.");
    assert_eq!(
        refus(json!({ "name": "x".repeat(NOM_MAX + 1) })),
        "Nom : 40 caractères au plus."
    );
    assert_eq!(
        refus(json!({ "name": "X", "pictures": [{ "conversationId": C, "runId": "nope" }] })),
        "Image : prise invalide."
    );
    let sept: Vec<Value> = (1..=7).map(prise).collect();
    assert_eq!(refus(json!({ "name": "X", "pictures": sept })), "6 images au plus.");
    let neuf: Vec<Value> = (0..9).map(|n| json!(format!("Alias {n}"))).collect();
    assert_eq!(refus(json!({ "name": "X", "aliases": neuf })), "8 autres mots au plus.");
    assert_eq!(refus(json!({ "name": "X", "voice": "grave" })), "Voix invalide.");
    assert_eq!(refus(json!([])), "Membre de la distribution invalide.");
    let voix = verifier_membre(
        &json!({ "name": "X", "voice": { "sample": prise(3) } }),
        maintenant,
        Some(&id(5)),
    )
    .unwrap();
    assert_eq!(voix["voice"], json!({ "sample": prise(3) }));
    assert_eq!(
        verifier_membre(&json!({ "name": "X" }), maintenant, None)
            .unwrap_err()
            .texte(),
        "Identifiant invalide."
    );
}

#[tokio::test]
async fn un_projet_garde_ses_membres_un_nom_ne_nomme_qu_un_membre() {
    let (_dossier, base) = ouvrir();
    assert_eq!(lire(&base, P).await.unwrap(), json!({ "members": [] }));
    let mia = enregistrer(
        &base,
        P,
        &json!({ "name": "Mia", "aliases": ["the keeper"], "always": "red raincoat", "pictures": [prise(7)] }),
    )
    .await
    .unwrap();
    enregistrer(
        &base,
        P,
        &json!({ "kind": "place", "name": "Phare", "aliases": ["lighthouse"] }),
    )
    .await
    .unwrap();
    let lue = lire(&base, P).await.unwrap();
    let genres: Vec<(Value, Value)> = lue["members"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| (m["kind"].clone(), m["name"].clone()))
        .collect();
    assert_eq!(
        genres,
        [(json!("character"), json!("Mia")), (json!("place"), json!("Phare"))]
    );
    assert_eq!(
        enregistrer(&base, P, &json!({ "name": "MIA" }))
            .await
            .unwrap_err()
            .texte(),
        "« MIA » nomme déjà « Mia » de la distribution."
    );
    assert_eq!(
        enregistrer(&base, P, &json!({ "name": "Mia" }))
            .await
            .unwrap_err()
            .texte(),
        "« Mia » nomme déjà un autre membre de la distribution."
    );
    assert!(
        enregistrer(&base, P, &json!({ "name": "Lea", "aliases": ["Lighthouse"] }))
            .await
            .unwrap_err()
            .texte()
            .contains("« Phare »")
    );
    // Changé : même identifiant, même date de création.
    let mut change = mia.clone();
    change["always"] = json!("yellow raincoat");
    let changee = enregistrer(&base, P, &change).await.unwrap();
    assert_eq!(
        (
            changee["id"].clone(),
            changee["createdAt"].clone(),
            changee["always"].clone()
        ),
        (mia["id"].clone(), mia["createdAt"].clone(), json!("yellow raincoat"))
    );
    let mut parti = mia.clone();
    parti["id"] = json!(id(77));
    assert_eq!(
        enregistrer(&base, P, &parti).await.unwrap_err().code,
        Code::DistributionMembreParti
    );
    assert_eq!(bruts(&base, P).await.len(), 2);
    retirer(&base, P, &mia["id"]).await.unwrap();
    assert_eq!(noms(&lire(&base, P).await.unwrap()), ["Phare"]);
    assert_eq!(retirer(&base, P, &mia["id"]).await.unwrap_err().statut, 404);
    assert_eq!(
        retirer(&base, P, &json!("x")).await.unwrap_err().code,
        Code::DistributionIdentifiantInvalide
    );
    assert_eq!(lire(&base, "../x").await.unwrap_err().code, Code::ProjetInvalide);
}

#[tokio::test]
async fn des_ajouts_faits_ensemble_sont_tous_gardes() {
    let (_dossier, base) = ouvrir();
    let ajouts = ["A", "B", "C", "D"].map(|nom| {
        let base = base.clone();
        tokio::spawn(async move { enregistrer(&base, P, &json!({ "name": nom })).await })
    });
    for ajout in ajouts {
        ajout.await.unwrap().unwrap();
    }
    let mut tous = noms(&lire(&base, P).await.unwrap());
    tous.sort();
    assert_eq!(tous, ["A", "B", "C", "D"]);
}

#[tokio::test]
async fn un_membre_qui_ne_se_lit_plus_laisse_les_autres_et_reste_garde() {
    let (_dossier, base) = ouvrir();
    let illisible = json!({ "id": "x", "name": "" });
    poser(&base, P, vec![json!({ "id": id(1), "name": "Mia" }), illisible.clone()]).await;
    assert_eq!(noms(&lire(&base, P).await.unwrap()), ["Mia"]);
    // Changer, retirer et déplacer la Distribution le gardent tel quel.
    let leon = enregistrer(&base, P, &json!({ "name": "Léon" })).await.unwrap();
    retirer(&base, P, &leon["id"]).await.unwrap();
    retirer(&base, P, &json!(id(1))).await.unwrap();
    assert_eq!(bruts(&base, P).await, std::slice::from_ref(&illisible));
    deplacer_projet(&base, P, "inbox").await.unwrap();
    assert_eq!(bruts(&base, "inbox").await, [illisible]);
    assert!(bruts(&base, P).await.is_empty());
}

#[tokio::test]
async fn un_projet_supprime_donne_sa_distribution_a_sans_projet_les_noms_a_part() {
    let (_dossier, base) = ouvrir();
    enregistrer(&base, "inbox", &json!({ "name": "Mia", "aliases": ["keeper"] }))
        .await
        .unwrap();
    enregistrer(&base, P, &json!({ "name": "Mia", "aliases": ["keeper", "girl"] }))
        .await
        .unwrap();
    enregistrer(&base, P, &json!({ "kind": "place", "name": "Phare" }))
        .await
        .unwrap();
    deplacer_projet(&base, P, "inbox").await.unwrap();
    let lue = lire(&base, "inbox").await.unwrap();
    let paires: Vec<(Value, Value)> = lue["members"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| (m["name"].clone(), m["aliases"].clone()))
        .collect();
    assert_eq!(
        paires,
        [
            (json!("Mia"), json!(["keeper"])),
            (json!("Mia (2)"), json!(["girl"])),
            (json!("Phare"), json!([]))
        ]
    );
    assert_eq!(lire(&base, P).await.unwrap(), json!({ "members": [] }));
}

#[tokio::test]
async fn tous_les_membres_d_un_projet_supprime_arrivent_meme_au_dela_de_la_limite() {
    let (_dossier, base) = ouvrir();
    let projet = "33333333-3333-4333-8333-333333333333";
    for n in 0..50 {
        enregistrer(&base, "inbox", &json!({ "name": format!("Gardé {n}") }))
            .await
            .unwrap();
    }
    for n in 0..20 {
        enregistrer(
            &base,
            projet,
            &json!({ "name": format!("Venu {n}"), "always": format!("line {n}") }),
        )
        .await
        .unwrap();
    }
    deplacer_projet(&base, projet, "inbox").await.unwrap();
    let tous = noms(&lire(&base, "inbox").await.unwrap());
    assert_eq!(tous.len(), 70);
    assert!(tous.contains(&"Venu 19".to_string()));
    let refus = enregistrer(&base, "inbox", &json!({ "name": "Encore un" }))
        .await
        .unwrap_err();
    assert_eq!(
        (refus.statut, refus.texte()),
        (400, "60 personnages et lieux au plus.".to_string())
    );
    let lue = lire(&base, "inbox").await.unwrap();
    let mut un = lue["members"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["name"] == "Venu 3")
        .unwrap()
        .clone();
    un["always"] = json!("changed");
    assert_eq!(enregistrer(&base, "inbox", &un).await.unwrap()["always"], "changed");
}
