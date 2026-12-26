//! La reprise des références, des bobines, de la Distribution et des vignettes, sur un ancien dossier fabriqué par
//! l'ancien code (`essais/fabriquer.mjs`) : ce que le nouveau lit est ce que l'ancien lisait (`attendu.json`).

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use axolithe_core::chemins::Dossiers;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use super::{Rapport, bobines, distribution, references, vignettes};
use crate::Base;

const P: &str = "22222222-2222-4222-8222-222222222222";
const Q: &str = "33333333-3333-4333-8333-333333333333";
const C: &str = "11111111-1111-4111-8111-111111111111";

fn ancien() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("essais").join("ancien")
}

fn attendu() -> Value {
    serde_json::from_str(&fs::read_to_string(ancien().join("attendu.json")).unwrap()).unwrap()
}

/// L'empreinte de chaque fichier d'un dossier : l'ancien dossier ne doit jamais changer.
fn empreintes(dossier: &Path) -> BTreeMap<PathBuf, String> {
    let mut vus = BTreeMap::new();
    let mut a_voir = vec![dossier.to_path_buf()];
    while let Some(ici) = a_voir.pop() {
        for entree in fs::read_dir(&ici).unwrap() {
            let chemin = entree.unwrap().path();
            if chemin.is_dir() {
                a_voir.push(chemin);
            } else {
                vus.insert(chemin.clone(), hex::encode(Sha256::digest(fs::read(&chemin).unwrap())));
            }
        }
    }
    vus
}

/// Le cadre de la reprise, en petit : les médias copiés d'abord, puis les fiches dans une transaction.
fn reprendre(source: &Path) -> (tempfile::TempDir, Dossiers, Base, Rapport) {
    let dossier = tempfile::tempdir().unwrap();
    let cible = Dossiers::depuis(dossier.path().to_path_buf(), None, dossier.path().join("page"));
    let mut rapport = Rapport::default();
    let mut copies = Vec::new();
    copies.extend(references::medias(source, &cible, &mut rapport).unwrap());
    copies.extend(bobines::medias(source, &cible, &mut rapport).unwrap());
    copies.extend(distribution::medias(source, &cible, &mut rapport).unwrap());
    copies.extend(vignettes::medias(source, &cible, &mut rapport).unwrap());
    for copie in &copies {
        fs::create_dir_all(copie.vers.parent().unwrap()).unwrap();
        fs::copy(&copie.de, &copie.vers).unwrap();
    }
    let mut connexion = rusqlite::Connection::open(cible.base()).unwrap();
    drop(Base::ouvrir(&cible.base()).unwrap());
    let transaction = connexion.transaction().unwrap();
    references::reprendre(&transaction, source, &cible, &mut rapport).unwrap();
    bobines::reprendre(&transaction, source, &cible, &mut rapport).unwrap();
    distribution::reprendre(&transaction, source, &cible, &mut rapport).unwrap();
    vignettes::reprendre(&transaction, source, &cible, &mut rapport).unwrap();
    transaction.commit().unwrap();
    drop(connexion);
    let base = Base::ouvrir(&cible.base()).unwrap();
    (dossier, cible, base, rapport)
}

fn sans(mut valeur: Value, cles: &[&str]) -> Value {
    if let Value::Object(objet) = &mut valeur {
        for cle in cles {
            objet.remove(*cle);
        }
    }
    valeur
}

#[tokio::test]
async fn les_references_reprises_sont_celles_que_l_ancien_serveur_lisait() {
    let avant = empreintes(&ancien());
    let attendu = attendu();
    let (_dossier, cible, base, rapport) = reprendre(&ancien());
    assert_eq!(empreintes(&ancien()), avant, "l'ancien dossier n'est pas touché");

    // Celle dont l'original manque est écartée et dite ; l'abîmée aussi.
    let perdue: Vec<&Value> = attendu["references"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|r| r["name"] == "perdue.png")
        .collect();
    let gardees: Vec<Value> = attendu["references"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|r| r["name"] != "perdue.png")
        .cloned()
        .collect();
    assert_eq!(perdue.len(), 1);
    assert_eq!(rapport.compte("references", "reprises"), gardees.len() as u64);
    assert_eq!(rapport.compte("references", "ecartees"), 2);
    assert_eq!(rapport.compte("references", "renumerotees"), 0);
    assert!(
        rapport
            .ecarts
            .iter()
            .any(|(partie, raison)| *partie == "references" && raison.contains("original absent"))
    );
    let listees = crate::references::lister(&base, None).await.unwrap();
    let mut lues: Vec<Value> = listees
        .iter()
        .map(|r| {
            json!({ "id": r["id"], "project": r["project"], "reference": r["reference"], "label": r["label"],
                "name": r["name"], "enabled": r["enabled"], "ready": r["ready"], "uses": r.get("uses").cloned().unwrap_or(Value::Null) })
        })
        .collect();
    let mut voulues: Vec<Value> = gardees.iter().map(|r| sans(r.clone(), &["sha256"])).collect();
    let cle = |v: &Value| format!("{}{:04}", v["project"], v["reference"]);
    lues.sort_by_key(cle);
    voulues.sort_by_key(cle);
    assert_eq!(lues, voulues);
    // Une empreinte pour chacune, celle d'avant gardée, celle qui manquait calculée.
    assert!(listees.iter().all(|lue| lue["sha256"].as_str().unwrap().len() == 64));
    for r in &gardees {
        if let Some(sha) = r["sha256"].as_str() {
            assert!(listees.iter().any(|l| l["id"] == r["id"] && l["sha256"] == sha));
        }
    }
    // Ce que le modèle de chaque projet connaît est ce qu'il connaissait.
    for projet in ["inbox", P, Q] {
        let catalogue: Vec<Value> = crate::references::catalogue(&base, projet)
            .await
            .unwrap()
            .into_iter()
            .map(|article| Value::Object(article.montre))
            .collect();
        let voulu: Vec<Value> = attendu["catalogues"][projet]
            .as_array()
            .unwrap()
            .iter()
            .filter(|article| article["name"] != "perdue.png")
            .cloned()
            .collect();
        assert_eq!(catalogue, voulu, "{projet}");
    }
    // Leurs fichiers sont là, servis comme avant.
    let video = listees.iter().find(|r| r["name"] == "clip.mp4").unwrap();
    let id = video["id"].as_str().unwrap();
    let original = crate::references::media(&base, &cible.donnees, id, crate::references::Partie::Original)
        .await
        .unwrap();
    assert_eq!(
        fs::read(original.chemin).unwrap(),
        fs::read(ancien().join("resources").join(id).join("source.mp4")).unwrap()
    );
    // Un numéro donné un jour ne revient pas : Conversations repart après le dernier (une référence supprimée, une
    // écartée comptent).
    let mut envoi = crate::references::commencer(
        &cible.donnees,
        crate::references::Annonce {
            nom: "neuve.png".into(),
            mime: "image/png".into(),
            longueur: None,
            projet: "inbox".into(),
            origine: None,
        },
    )
    .await
    .unwrap();
    envoi
        .ajouter(&[137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3])
        .await
        .unwrap();
    assert_eq!(envoi.finir(&base).await.unwrap()["label"], "#ref6");
    // Le même fichier qu'une reprise (son empreinte, même calculée à la reprise) est reconnu.
    let port = listees.iter().find(|r| r["name"] == "port.png").unwrap();
    let octets = fs::read(
        ancien()
            .join("resources")
            .join(port["id"].as_str().unwrap())
            .join("source.png"),
    )
    .unwrap();
    let mut encore = crate::references::commencer(
        &cible.donnees,
        crate::references::Annonce {
            nom: "x.png".into(),
            mime: "image/png".into(),
            longueur: None,
            projet: P.into(),
            origine: None,
        },
    )
    .await
    .unwrap();
    encore.ajouter(&octets).await.unwrap();
    assert_eq!(encore.finir(&base).await.unwrap()["id"], port["id"]);
}

#[tokio::test]
async fn les_bobines_reprises_se_lisent_comme_avant_dans_leur_texte_exact() {
    let attendu = attendu();
    let (_dossier, _cible, base, rapport) = reprendre(&ancien());
    // Celles de tous les projets, ensemble.
    let mut lues: Vec<Value> = crate::bobines::lister(&base)
        .await
        .unwrap()
        .into_iter()
        .map(|bobine| sans(bobine, &["updatedAt"]))
        .collect();
    let mut voulues: Vec<Value> = ["inbox", P, Q]
        .iter()
        .flat_map(|projet| attendu["bobines"][projet].as_array().unwrap().clone())
        .collect();
    let cle = |v: &Value| v["id"].as_str().unwrap().to_string();
    voulues.sort_by_key(cle);
    lues.sort_by_key(cle);
    assert_eq!(lues, voulues);
    assert_eq!(
        crate::bobines::lire(&base, "00000905-0000-4000-8000-000000000000")
            .await
            .unwrap(),
        attendu["bobine_ancienne"]
    );
    // Le texte exact, champs inconnus compris, octet pour octet.
    let texte: String = base
        .avec(|connexion| {
            connexion.query_row(
                "SELECT texte FROM bobines WHERE id = '00000904-0000-4000-8000-000000000000'",
                [],
                |rangee| rangee.get(0),
            )
        })
        .await
        .unwrap();
    let ancien_texte = fs::read_to_string(
        ancien()
            .join("montages")
            .join(P)
            .join("00000904-0000-4000-8000-000000000000.json"),
    )
    .unwrap();
    assert_eq!(texte, ancien_texte);
    assert!(texte.contains("\"inconnu\""));
    // Les deux copies mises de côté : la dernière revient d'abord.
    assert_eq!(rapport.compte("bobines", "reprises dans la corbeille"), 2);
    crate::bobines::restaurer(&base, "00000902-0000-4000-8000-000000000000")
        .await
        .unwrap();
    assert_eq!(
        crate::bobines::lire(&base, "00000902-0000-4000-8000-000000000000")
            .await
            .unwrap()["name"],
        "Mise de côté encore"
    );
    assert_eq!(rapport.compte("bobines", "illisibles"), 2);
    assert!(
        rapport
            .ecarts
            .iter()
            .any(|(partie, raison)| *partie == "bobines" && raison.ends_with("notes.json : pas une bobine"))
    );
    // Le son apporté est copié, et nommé par sa bobine.
    let sons = crate::bobines::sons_importes(&base).await.unwrap();
    assert_eq!(sons, None, "une bobine illisible : on ne sait pas ce qu'elle nomme");
    let utilisations = crate::bobines::utilisations(&base, true).await.unwrap();
    assert!(utilisations.contains(&(
        format!("{C}/00000012-0000-4000-8000-000000000000/0"),
        vec!["Le pêcheur, changé".to_string()]
    )));
}

/// Un dossier de projet recopié à la main : la même bobine, et sa copie de la corbeille, dans deux projets.
#[tokio::test]
async fn la_meme_bobine_dans_deux_projets_donne_deux_bobines() {
    let source = tempfile::tempdir().unwrap();
    let id = "00000900-0000-4000-8000-000000000000";
    let poser = |projet: &str, nom: &str, le: &str| {
        let ici = source.path().join("montages").join(projet);
        fs::create_dir_all(ici.join("corbeille")).unwrap();
        let mut bobine = crate::bobines::modele::nouvelle(nom, "16:9", id, "2026-11-20T03:00:00.000Z").unwrap();
        bobine.insert("updatedAt".into(), json!(le));
        bobine.insert("inconnu".into(), json!(nom));
        let texte = serde_json::to_string_pretty(&bobine).unwrap();
        fs::write(ici.join(format!("{id}.json")), &texte).unwrap();
        fs::write(ici.join("corbeille").join(format!("{id}-20261201100000.json")), &texte).unwrap();
        texte
    };
    poser(P, "D’avant", "2026-11-21T00:00:00.000Z");
    let dernier = poser(Q, "Changée depuis", "2026-11-22T00:00:00.000Z");
    let (_dossier, _cible, base, _) = reprendre(source.path());
    let listees = crate::bobines::lister(&base).await.unwrap();
    let noms: Vec<&str> = listees.iter().map(|b| b["name"].as_str().unwrap()).collect();
    assert_eq!(noms, ["Changée depuis", "D’avant"]);
    assert_eq!(listees[0]["id"], id);
    let neuf = listees[1]["id"].as_str().unwrap();
    assert_ne!(neuf, id);
    assert_eq!(crate::bobines::lire(&base, neuf).await.unwrap()["id"], neuf);
    // Chacune garde sa copie de la corbeille.
    let corbeille = crate::bobines::a_la_corbeille(&base).await.unwrap();
    assert!([id, neuf].iter().all(|id| corbeille.iter().any(|b| b["id"] == *id)));
    let texte: String = base
        .avec(move |c| {
            c.query_row(
                "SELECT texte FROM bobines WHERE id = ?1 AND corbeille_le IS NULL",
                [id],
                |r| r.get(0),
            )
        })
        .await
        .unwrap();
    assert_eq!(texte, dernier, "celle qui garde son identifiant garde son texte exact");
}

#[tokio::test]
async fn la_distribution_et_les_vignettes_reprises() {
    let attendu = attendu();
    let (_dossier, cible, base, rapport) = reprendre(&ancien());
    for projet in ["inbox", P] {
        let lus: Vec<Value> = crate::distribution::lire(&base, projet).await.unwrap()["members"]
            .as_array()
            .unwrap()
            .iter()
            .map(|membre| sans(membre.clone(), &["updatedAt"]))
            .collect();
        assert_eq!(Value::Array(lus), attendu["distribution"][projet], "{projet}");
    }
    assert_eq!(rapport.compte("distribution", "membres illisibles gardes"), 1);
    assert_eq!(rapport.compte("distribution", "fichiers ecartes"), 1);
    // Les vignettes : celles qui sont là, leurs couleurs, leur fichier servi ; le film d'une prise copié.
    let cle = |n: u32| crate::vignettes::cle(C, "00000020-0000-4000-8000-000000000000", &n.to_string()).unwrap();
    for (n, voulue) in attendu["vignettes"].as_array().unwrap().iter().enumerate() {
        let presente = crate::vignettes::version(&base, &cle(n as u32)).await.unwrap() > 0;
        assert_eq!(Value::Bool(presente), *voulue);
    }
    let couleurs = crate::vignettes::etat(
        &base,
        &crate::vignettes::cle(C, "00000021-0000-4000-8000-000000000000", "0").unwrap(),
    )
    .await
    .unwrap()
    .couleurs;
    assert_eq!(json!(couleurs), attendu["couleurs"]);
    assert_eq!(
        crate::vignettes::etat(&base, &cle(0)).await.unwrap().couleurs,
        Some(vec!["#010203".into(), "#040506".into()])
    );
    assert!(crate::vignettes::lire(&base, &cible.donnees, &cle(2)).await.is_ok());
    assert!(
        crate::vignettes::dossier(&cible.donnees)
            .join(format!("{}.wave.json", cle(1)))
            .is_file()
    );
    assert!(!crate::vignettes::dossier(&cible.donnees).join("notes.jpg").exists());
    assert!(
        rapport
            .ecarts
            .iter()
            .any(|(_, raison)| raison == "thumbnails/notes.jpg : pas une vignette")
    );
}

#[tokio::test]
async fn reprendre_deux_fois_le_meme_dossier_donne_la_meme_base() {
    let (_un, _, premiere, _) = reprendre(&ancien());
    let (_deux, _, seconde, _) = reprendre(&ancien());
    assert_eq!(
        crate::references::lister(&premiere, None).await.unwrap(),
        crate::references::lister(&seconde, None).await.unwrap()
    );
    assert_eq!(
        crate::bobines::lister(&premiere).await.unwrap(),
        crate::bobines::lister(&seconde).await.unwrap()
    );
    for projet in ["inbox", P, Q] {
        assert_eq!(
            crate::distribution::lire(&premiere, projet).await.unwrap()["members"]
                .as_array()
                .map(Vec::len),
            crate::distribution::lire(&seconde, projet).await.unwrap()["members"]
                .as_array()
                .map(Vec::len)
        );
    }
}

#[tokio::test]
async fn la_bibliotheque_d_avant_les_projets_devient_celle_de_conversations() {
    let dossier = tempfile::tempdir().unwrap();
    let source = dossier.path().join("ancien");
    let resources = source.join("resources");
    fs::create_dir_all(&resources).unwrap();
    let index: Value =
        serde_json::from_str(&fs::read_to_string(ancien().join("resources").join("references.json")).unwrap()).unwrap();
    let inbox = &index["projects"]["inbox"];
    // Comme 0.5.105 l'a laissée : une seule numérotation pour tout, « Ref 34 » la dernière donnée.
    let mut ids = serde_json::Map::new();
    for (id, numero) in inbox["ids"].as_object().unwrap() {
        ids.insert(id.clone(), json!(numero.as_i64().unwrap() + 30));
    }
    fs::write(
        resources.join("references.json"),
        json!({ "version": 1, "next": 40, "ids": ids }).to_string(),
    )
    .unwrap();
    let pluie = "2e23a230-2596-471f-a9b1-ecf9c53b39cc";
    let depart = ancien().join("resources").join(pluie);
    fs::create_dir(resources.join(pluie)).unwrap();
    for nom in ["manifest.json", "source.png", "frame-0.png"] {
        fs::copy(depart.join(nom), resources.join(pluie).join(nom)).unwrap();
    }
    let (_cible_dossier, cible, base, rapport) = reprendre(&source);
    assert!(rapport.ecarts.is_empty(), "{:?}", rapport.ecarts);
    let lue = crate::references::fiche(&base, pluie).await.unwrap();
    assert_eq!(
        (lue["label"].as_str(), lue["project"].as_str()),
        (Some("#ref31"), Some("inbox"))
    );
    let mut envoi = crate::references::commencer(
        &cible.donnees,
        crate::references::Annonce {
            nom: "n.png".into(),
            mime: "image/png".into(),
            longueur: None,
            projet: "inbox".into(),
            origine: None,
        },
    )
    .await
    .unwrap();
    envoi.ajouter(&[137, 80, 78, 71, 13, 10, 26, 10, 9]).await.unwrap();
    assert_eq!(envoi.finir(&base).await.unwrap()["label"], "#ref40");
}

/// La fiche d'une référence qu'un autre programme tient n'est pas abîmée : la reprise s'arrête au lieu de l'écarter
/// (avant : « resources/…/manifest.json : … », la référence et son original laissés de côté).
#[cfg(windows)]
#[test]
fn une_fiche_tenue_par_un_autre_programme_arrete_la_reprise() {
    use std::os::windows::fs::OpenOptionsExt;
    let dossier = tempfile::tempdir().unwrap();
    let source = dossier.path().join("ancien");
    let pluie = "2e23a230-2596-471f-a9b1-ecf9c53b39cc";
    let depart = ancien().join("resources").join(pluie);
    fs::create_dir_all(source.join("resources").join(pluie)).unwrap();
    for nom in ["manifest.json", "source.png", "frame-0.png"] {
        fs::copy(depart.join(nom), source.join("resources").join(pluie).join(nom)).unwrap();
    }
    let fiche = source.join("resources").join(pluie).join("manifest.json");
    let tenue = fs::OpenOptions::new().read(true).share_mode(0).open(&fiche).unwrap();
    let cible = Dossiers::depuis(dossier.path().join("nouveau"), None, PathBuf::new());
    let erreur = references::medias(&source, &cible, &mut Rapport::default()).unwrap_err();
    assert!(format!("{erreur:?}").contains("manifest.json"), "{erreur:?}");
    drop(tenue);
    assert_eq!(
        references::medias(&source, &cible, &mut Rapport::default())
            .unwrap()
            .len(),
        2
    );
}
