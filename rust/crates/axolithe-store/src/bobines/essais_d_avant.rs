//! Le format 18 sur une base d'avant : des bobines de plusieurs projets, le même identifiant, les mêmes noms de sons, des
//! plans qui attendent dans la file, une bobine à la corbeille, une illisible.

use std::path::Path;

use rusqlite::Connection;

use super::d_avant::{SonRenomme, nommer_les_sons};
use super::*;
use crate::base::MIGRATIONS;
use crate::file_creations;

const P: &str = "22222222-2222-4222-8222-222222222222";
const Q: &str = "33333333-3333-4333-8333-333333333333";
const PASSE: &str = "2026-11-20T00:00:00.000Z";
const DEPUIS: &str = "2026-12-20T00:00:00.000Z";

fn id(n: u32) -> String {
    format!("{n:08}-0000-4000-8000-000000000000")
}

fn texte(n: u32, nom: &str, le: &str, sons: &[&str]) -> String {
    let mut bobine = modele::nouvelle(nom, "16:9", &id(n), PASSE).unwrap();
    bobine.insert("updatedAt".into(), json!(le));
    bobine.insert("inconnu".into(), json!({ "gardé": 1.50 }));
    let sons: Vec<Value> = sons
        .iter()
        .map(|son| json!({ "id": id(5), "source": { "file": son }, "track": "effects", "at": 0, "from": 0, "to": 3 }))
        .collect();
    bobine.insert("sounds".into(), json!(sons));
    serde_json::to_string_pretty(&bobine).unwrap()
}

/// Une base du format 17, remplie par `remplir`.
fn d_avant(chemin: &Path, remplir: impl FnOnce(&Connection)) {
    let connexion = Connection::open(chemin).unwrap();
    for migration in MIGRATIONS.iter().filter(|migration| migration.version < 18) {
        connexion.execute_batch(migration.sql).unwrap();
        connexion
            .pragma_update(None, "user_version", migration.version)
            .unwrap();
    }
    for projet in [P, Q] {
        connexion
            .execute(
                "INSERT INTO conversations (id, projet, titre, titre_montre, cree_le, modifie_le) VALUES (?1, ?1, 'Une', 'Une', ?2, ?2)",
                params![projet, PASSE],
            )
            .unwrap();
    }
    remplir(&connexion);
}

fn poser(connexion: &Connection, projet: &str, n: u32, le: &str, corbeille: Option<&str>, texte: &str) {
    connexion
        .execute(
            "INSERT INTO bobines (id, projet, modifie_le, corbeille_le, texte) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![id(n), projet, le, corbeille, texte],
        )
        .unwrap();
}

async fn textes(base: &Base) -> Vec<(String, bool, String)> {
    base.avec(|connexion| {
        let mut requete = connexion.prepare("SELECT id, corbeille_le IS NOT NULL, texte FROM bobines ORDER BY rang")?;
        requete
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect()
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn les_bobines_de_tous_les_projets_se_retrouvent_ensemble_dans_leur_texte_exact() {
    let dossier = tempfile::tempdir().unwrap();
    let chemin = dossier.path().join("axolithe.sqlite");
    let siennes = [
        texte(1, "Du phare", PASSE, &[]),
        texte(2, "Du renard", DEPUIS, &[]),
        "{ not json".to_string(),
        texte(4, "Jetée", PASSE, &[]),
    ];
    d_avant(&chemin, |c| {
        poser(c, P, 1, PASSE, None, &siennes[0]);
        poser(c, Q, 2, DEPUIS, None, &siennes[1]);
        poser(c, "inbox", 3, PASSE, None, &siennes[2]);
        poser(c, Q, 4, PASSE, Some(DEPUIS), &siennes[3]);
    });
    let base = Base::ouvrir(&chemin).unwrap();
    let voulus: Vec<_> = siennes
        .iter()
        .enumerate()
        .map(|(rang, texte)| (id(rang as u32 + 1), rang == 3, texte.clone()))
        .collect();
    assert_eq!(textes(&base).await, voulus, "pas un octet de changé");
    let liste = lister(&base).await.unwrap();
    assert_eq!(liste[0]["name"], "Du renard", "la dernière changée d'abord");
    assert_eq!(liste.len(), 3);
    assert_eq!(a_la_corbeille(&base).await.unwrap()[0]["name"], "Jetée");
    restaurer(&base, &id(4)).await.unwrap();
    assert_eq!(lire(&base, &id(4)).await.unwrap()["name"], "Jetée");
}

#[tokio::test]
async fn deux_bobines_du_meme_identifiant_la_plus_ancienne_en_recoit_un_autre_partout() {
    let dossier = tempfile::tempdir().unwrap();
    let chemin = dossier.path().join("axolithe.sqlite");
    let film = |projet: &str, n: u32| {
        let dit = json!({ "status": "film_sent", "bobine": { "project": projet, "id": id(n), "name": "Le film" } });
        json!({ "role": "tool", "content": dit.to_string() }).to_string()
    };
    d_avant(&chemin, |c| {
        // L'ancienne, sa copie à la corbeille, et une illisible du même identifiant qu'une autre.
        poser(c, P, 900, PASSE, None, &texte(900, "L’ancienne", PASSE, &[]));
        poser(
            c,
            P,
            900,
            PASSE,
            Some(PASSE),
            &texte(900, "L’ancienne, jetée", PASSE, &[]),
        );
        poser(c, Q, 900, DEPUIS, None, &texte(900, "La dernière", DEPUIS, &[]));
        poser(c, P, 901, PASSE, None, "{ not json either");
        poser(c, Q, 901, DEPUIS, None, &texte(901, "Lisible", DEPUIS, &[]));
        for (rang, projet) in [P, Q].into_iter().enumerate() {
            c.execute(
                "INSERT INTO file_creations (id, conversation, projet, lieu, etat, media, modele, prompt, demande, bobine, plan, \
                 cree_le) VALUES (?1, ?2, ?2, 'bobine', 'attend', 'video', 'LTX', 'Un phare', 'null', ?3, ?4, ?5)",
                params![format!("ligne-{rang}"), projet, id(900), id(1), PASSE],
            )
            .unwrap();
            // La conversation de l'autre projet cite aussi le film de celui-ci : c'est le projet écrit qui dit lequel.
            c.execute(
                "INSERT INTO messages (conversation, rang, json) VALUES (?1, 0, ?2), (?1, 1, ?3)",
                params![projet, film(P, 900), film(Q, 900)],
            )
            .unwrap();
            c.execute(
                "INSERT INTO creations (id, conversation, media, fournisseur, workflow_id, workflow_nom, prompt, parametres, \
                 cree_le, bobine) VALUES (?1, ?2, 'video', 'native', 'w', 'W', 'p', ?3, ?4, ?5)",
                params![
                    format!("creation-{rang}"),
                    projet,
                    json!({ "montage": { "id": id(900) } }).to_string(),
                    PASSE,
                    json!({ "id": id(900), "plan": id(1) }).to_string()
                ],
            )
            .unwrap();
        }
    });
    let base = Base::ouvrir(&chemin).unwrap();
    let liste = lister(&base).await.unwrap();
    let trouver = |nom: &str| liste.iter().find(|b| b["name"] == nom).unwrap()["id"].as_str().unwrap();
    assert_eq!(trouver("La dernière"), id(900));
    assert_eq!(trouver("Lisible"), id(901));
    let neuf = trouver("L’ancienne").to_string();
    assert_ne!(neuf, id(900));
    assert!(js::est_uuid(&neuf), "{neuf}");
    let lue = lire(&base, &neuf).await.unwrap();
    assert_eq!(
        (lue["id"].as_str(), &lue["name"]),
        (Some(neuf.as_str()), &json!("L’ancienne"))
    );
    // Sa copie de la corbeille la suit ; l'illisible a une autre place, et son texte tel quel.
    let textes = textes(&base).await;
    assert_eq!((&textes[1].0, textes[1].1), (&neuf, true));
    assert!(textes[0].2.contains("\"gardé\"") && !textes[0].2.contains(&id(900)));
    assert_ne!(textes[3].0, id(901));
    assert_eq!(textes[3].2, "{ not json either");
    // La file, les messages et les créations nomment chacun la leur.
    let lignes = base.faire(|c| file_creations::toutes(c)).await.unwrap();
    let plans: Vec<_> = lignes
        .iter()
        .map(|l| (l.projet.as_str(), l.plan.clone().unwrap().0))
        .collect();
    assert_eq!(plans, [(P, neuf.clone()), (Q, id(900))]);
    let dits: Vec<String> = base
        .avec(|c| {
            c.prepare("SELECT json FROM messages ORDER BY conversation, rang")?
                .query_map([], |r| r.get(0))?
                .collect()
        })
        .await
        .unwrap();
    assert_eq!(dits[0], film(P, 900).replace(&id(900), &neuf));
    assert_eq!(dits[1], film(Q, 900));
    assert_eq!((&dits[2], &dits[3]), (&dits[0], &dits[1]));
    let creations: Vec<String> = base
        .avec(|c| {
            c.prepare("SELECT parametres || bobine FROM creations ORDER BY id")?
                .query_map([], |r| r.get(0))?
                .collect()
        })
        .await
        .unwrap();
    assert!(creations[0].contains(&neuf) && !creations[0].contains(&id(900)));
    assert!(creations[1].contains(&id(900)));
}

#[tokio::test]
async fn chaque_bobine_d_avant_garde_son_son_quand_deux_portent_le_meme_nom() {
    let dossier = tempfile::tempdir().unwrap();
    let chemin = dossier.path().join("axolithe.sqlite");
    let (pris, autre) = (format!("{}.wav", id(70)), format!("{}.wav", id(71)));
    d_avant(&chemin, |c| {
        poser(c, P, 1, PASSE, None, &texte(1, "Du phare", PASSE, &[&pris]));
        poser(c, Q, 2, PASSE, None, &texte(2, "Du renard", PASSE, &[&pris]));
        poser(c, Q, 3, PASSE, Some(PASSE), &texte(3, "Jetée", PASSE, &[&pris]));
        poser(c, Q, 4, PASSE, None, &format!("{{ \"file\": \"{pris}\""));
    });
    let base = Base::ouvrir(&chemin).unwrap();
    let renommes = vec![SonRenomme {
        projet: Q.into(),
        de: pris.clone(),
        vers: autre.clone(),
    }];
    nommer_les_sons(&base, renommes.clone()).await.unwrap();
    let attendus = [
        texte(1, "Du phare", PASSE, &[&pris]),
        texte(2, "Du renard", PASSE, &[&autre]),
        texte(3, "Jetée", PASSE, &[&autre]),
        format!("{{ \"file\": \"{pris}\""),
    ];
    let lus: Vec<String> = textes(&base).await.into_iter().map(|(_, _, texte)| texte).collect();
    assert_eq!(lus, attendus);
    // Une seule fois : le son de l'autre, posé depuis dans une bobine d'avant, y reste.
    enregistrer(
        &base,
        &serde_json::from_str(&texte(2, "Du renard", PASSE, &[&pris])).unwrap(),
        false,
    )
    .await
    .unwrap();
    nommer_les_sons(&base, renommes).await.unwrap();
    assert_eq!(
        lire(&base, &id(2)).await.unwrap()["sounds"][0]["source"]["file"],
        pris.as_str()
    );
}
