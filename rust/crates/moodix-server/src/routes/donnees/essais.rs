use moodix_core::chemins::Dossiers;

use super::*;
use crate::serveur::{ChoixCoffre, Options, lancer};

/// Moodix ouvert des semaines : ses bobines mises de côté partent au même passage que le reste des corbeilles, sans attendre
/// un lancement.
#[tokio::test]
async fn les_bobines_de_la_corbeille_partent_avec_le_reste() {
    let (donnees, public) = (moodix_essais::dossier().unwrap(), moodix_essais::dossier().unwrap());
    std::fs::write(public.path().join("index.html"), "<!doctype html>").unwrap();
    let lance = lancer(Options {
        port: 0,
        dossiers: Dossiers::depuis(donnees.path().to_path_buf(), None, public.path().to_path_buf()),
        coffre: ChoixCoffre::Memoire,
        controle: Default::default(),
    })
    .await
    .unwrap();
    let etat = &lance.etat;
    let maintenant = moodix_store::instants::maintenant();
    let mut ids = Vec::new();
    for nom in ["Ancienne", "Récente"] {
        let id = uuid::Uuid::new_v4().to_string();
        let vide = bobines::modele::nouvelle(nom, "16:9", &id, &maintenant).unwrap();
        bobines::enregistrer(&etat.base, "inbox", &Value::Object(vide), false)
            .await
            .unwrap();
        bobines::retirer(&etat.base, "inbox", &id).await.unwrap();
        ids.push(id);
    }
    let ancienne = ids[0].clone();
    etat.base
        .faire(move |connexion| {
            let requete = "UPDATE bobines SET corbeille_le = '2020-01-01T00:00:00.000Z' WHERE id = ?1";
            connexion.execute(requete, [ancienne]).sql()
        })
        .await
        .unwrap();
    passer_les_corbeilles(etat).await;
    let restent = bobines::a_la_corbeille(&etat.base).await.unwrap();
    let restent: Vec<&str> = restent.iter().filter_map(|une| une["id"].as_str()).collect();
    assert_eq!(restent, [ids[1].as_str()]);
    lance.etat.arret.annuler();
    lance.fini.await.unwrap();
}
