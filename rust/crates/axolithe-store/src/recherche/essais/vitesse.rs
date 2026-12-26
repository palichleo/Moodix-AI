//! La vitesse, avec 20 000 conversations. À lancer en optimisé, à la main :
//! `cargo test --release -p axolithe-store recherche::essais::vitesse -- --ignored --nocapture`.

use std::time::{Duration, Instant};

use super::super::{index, mots::mots, passages, proches};
use super::{Lieu, axolithe, corpus, ecrire_dans, lui, messages};

fn dire(quoi: &str, mut temps: Vec<Duration>) -> Duration {
    temps.sort();
    let au = |part: usize| temps[(temps.len() - 1) * part / 100];
    println!(
        "{quoi} : médiane {:?}, 95 % {:?}, la plus lente {:?}",
        au(50),
        au(95),
        au(100)
    );
    au(100)
}

#[test]
#[ignore = "une mesure, en optimisé"]
fn vingt_mille_conversations() {
    mesurer_avec(1);
}

/// Les mêmes, quatre fois plus longues : 160 000 passages.
#[test]
#[ignore = "une mesure, en optimisé"]
fn vingt_mille_longues_conversations() {
    mesurer_avec(4);
}

fn mesurer_avec(longueur: usize) {
    let lieu = Lieu::new();
    let corpus = corpus();
    let conversations = corpus["conversations"].as_array().unwrap();
    // La conversation du corpus, puis les suivantes à sa suite.
    let longue = |rang: usize| -> Vec<_> {
        let suite = (0..longueur).map(|plus| &conversations[(rang + plus * 7) % conversations.len()]);
        suite.flat_map(messages).collect()
    };
    let depart = Instant::now();
    {
        let mut connexion = lieu.base.tenir();
        let transaction = connexion.transaction().unwrap();
        for tour in 0..20_000 / conversations.len() {
            for rang in 0..conversations.len() {
                let id = format!("{tour:08}-0000-4000-8000-{rang:012}");
                ecrire_dans(&transaction, &id, "2026-10-12T10:00:00.000Z", &longue(rang));
            }
        }
        transaction.commit().unwrap();
    }
    println!("20 000 conversations écrites et indexées en {:?}", depart.elapsed());
    let mut connexion = lieu.base.tenir();
    let demandes = corpus["demandes"].as_array().unwrap();
    let textes: Vec<&str> = demandes.iter().map(|q| q["texte"].as_str().unwrap()).collect();
    let mesurer = |faire: &dyn Fn(&str)| -> Vec<Duration> {
        let une = |texte: &&str| {
            let depart = Instant::now();
            faire(texte);
            depart.elapsed()
        };
        textes.iter().map(une).collect()
    };
    let indice = dire(
        "l'indice",
        mesurer(&|texte| drop(proches(&connexion, texte, "").unwrap())),
    );
    let outil = dire(
        "l'outil",
        mesurer(&|texte| drop(passages::chercher(&connexion, &mots(texte), "", 5).unwrap())),
    );
    let page = dire(
        "la page",
        mesurer(&|texte| drop(passages::conversations(&connexion, texte, 30).unwrap())),
    );
    // Une longue réponse qui s'allonge, écrite à chaque pas, avec et sans l'index.
    let texte = conversations[0]["messages"][1]["texte"].as_str().unwrap();
    for avec in [true, false] {
        let mut temps = Vec::new();
        for pas in 1..60 {
            let transaction = connexion.transaction().unwrap();
            if !avec {
                transaction
                    .execute(
                        "INSERT OR IGNORE INTO passages_a_faire VALUES ('00000001-0000-4000-8000-000000000000')",
                        [],
                    )
                    .unwrap();
            }
            let suite = [lui("Continue."), axolithe(&texte.repeat(pas % 30 + 1))];
            let tous: Vec<_> = messages(&conversations[0]).into_iter().chain(suite).collect();
            let depart = Instant::now();
            ecrire_dans(&transaction, "00000001-0000-4000-8000-000000000000", "", &tous);
            temps.push(depart.elapsed());
            transaction.commit().unwrap();
        }
        dire(
            if avec {
                "une écriture, index compris"
            } else {
                "la même, sans index"
            },
            temps,
        );
    }
    let effacer = (100..140).map(|tour| {
        let depart = Instant::now();
        connexion
            .execute(
                "DELETE FROM conversations WHERE id = ?1",
                [format!("{tour:08}-0000-4000-8000-000000000001")],
            )
            .unwrap();
        depart.elapsed()
    });
    dire("une conversation effacée", effacer.collect());
    let depart = Instant::now();
    connexion
        .execute_batch("INSERT INTO passages_mots (passages_mots, rank) VALUES ('secure-delete', 0); DELETE FROM passages; INSERT OR IGNORE INTO passages_a_faire SELECT id FROM conversations;")
        .unwrap();
    println!("tout l'index vidé en {:?}", depart.elapsed());
    let (depart, mut morceaux) = (Instant::now(), Vec::new());
    loop {
        let ici = Instant::now();
        let reste = index::remplir(&mut connexion, index::MORCEAU).unwrap();
        morceaux.push(ici.elapsed());
        if !reste {
            break;
        }
    }
    println!("rempli en fond en {:?}, {} morceaux", depart.elapsed(), morceaux.len());
    dire("un morceau", morceaux);
    for lente in [indice, outil, page] {
        assert!(lente < Duration::from_millis(20), "{lente:?}");
    }
}
