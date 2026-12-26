//! tests/resources.mjs, ce qui se joue dans les fiches (les routes sont essayées par le serveur).

use super::*;

const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6rLkAAAAASUVORK5CYII=";

fn octets_png() -> Vec<u8> {
    BASE64.decode(PNG.split_once(',').unwrap().1).unwrap()
}

/// Chaque image son fichier (un même fichier deux fois dans un projet est une seule référence).
fn fichier(nom: &str) -> Vec<u8> {
    let mut octets = octets_png();
    octets.extend(nom.as_bytes());
    octets
}

struct Lieu {
    donnees: PathBuf,
    base: Base,
    // Effacés après tout le reste : la base doit être fermée (Windows refuse sinon).
    _dossier: tempfile::TempDir,
}

fn lieu() -> Lieu {
    let dossier = tempfile::tempdir().unwrap();
    let donnees = dossier.path().to_path_buf();
    let base = Base::ouvrir(&donnees.join("axolithe.sqlite")).unwrap();
    Lieu {
        _dossier: dossier,
        donnees,
        base,
    }
}

fn annonce(nom: &str, mime: &str, projet: &str) -> Annonce {
    Annonce {
        nom: nom.into(),
        mime: mime.into(),
        longueur: None,
        projet: projet.into(),
        origine: None,
    }
}

async fn envoyer(lieu: &Lieu, nom: &str, octets: &[u8], projet: &str) -> Result<Value, Probleme> {
    let mut envoi = commencer(&lieu.donnees, annonce(nom, "image/png", projet)).await?;
    envoi.ajouter(octets).await?;
    envoi.finir(&lieu.base).await
}

async fn image(lieu: &Lieu, nom: &str, projet: &str) -> Value {
    let gardee = envoyer(lieu, nom, &fichier(nom), projet).await.unwrap();
    let patch = json!({
        "description": "Reference de lumière bleue",
        "prepared": { "width": 1, "height": 1, "frames": [{ "url": PNG, "time": null }] },
    });
    modifier(&lieu.base, &lieu.donnees, id_de(&gardee), &patch)
        .await
        .unwrap()
}

fn id_de(vue: &Value) -> &str {
    vue["id"].as_str().unwrap()
}

fn noms(vues: &[Value]) -> Vec<&str> {
    vues.iter().map(|vue| vue["name"].as_str().unwrap()).collect()
}

#[tokio::test]
async fn une_reference_reste_et_son_activation_survit_a_la_reouverture() {
    let lieu = lieu();
    let gardee = image(&lieu, "Reference.png", "inbox").await;
    let id = id_de(&gardee).to_string();
    assert_eq!(catalogue(&lieu.base, "inbox").await.unwrap().len(), 1);
    assert_eq!(
        lire_active(&lieu.base, &lieu.donnees, &id).await.unwrap()["frames"][0]["url"],
        PNG
    );
    modifier(
        &lieu.base,
        &lieu.donnees,
        &id,
        &json!({ "enabled": false, "description": "Un style précis" }),
    )
    .await
    .unwrap();
    drop(lieu.base);
    let base = Base::ouvrir(&lieu.donnees.join("axolithe.sqlite")).unwrap();
    assert_eq!(lister(&base, None).await.unwrap()[0]["description"], "Un style précis");
    assert!(catalogue(&base, "inbox").await.unwrap().is_empty());
    let inactive = active(&base, &id).await.unwrap_err();
    assert_eq!((inactive.code, inactive.statut), (Code::RessourceInactive, 403));
    modifier(&base, &lieu.donnees, &id, &json!({ "enabled": true }))
        .await
        .unwrap();
    assert_eq!(catalogue(&base, "inbox").await.unwrap().len(), 1);
    retirer(&base, &lieu.donnees, &id).await.unwrap();
    assert!(lister(&base, None).await.unwrap().is_empty());
    assert!(!dossier(&lieu.donnees).join(&id).exists());
    assert_eq!(active(&base, &id).await.unwrap_err().statut, 404);
}

#[tokio::test]
async fn un_media_invalide_trop_lourd_ou_un_dossier_lie_ne_devient_pas_une_reference() {
    let lieu = lieu();
    let script = envoyer(&lieu, "bad.png", b"<script>bad</script>", "inbox")
        .await
        .unwrap_err();
    assert_eq!(script.code, Code::ContenuFormatFichier);
    let nom = commencer(&lieu.donnees, annonce("../outside", "image/png", "inbox"))
        .await
        .unwrap_err();
    assert_eq!(nom.code, Code::NomRessourceInvalide);
    let mut lourde = annonce("large.png", "image/png", "inbox");
    lourde.longueur = Some(65 * 1024 * 1024);
    assert_eq!(commencer(&lieu.donnees, lourde).await.unwrap_err().statut, 413);
    let format = commencer(&lieu.donnees, annonce("x.gif", "image/gif", "inbox"))
        .await
        .unwrap_err();
    assert_eq!(format.code, Code::FormatRessource);
    let projet = commencer(&lieu.donnees, annonce("d.png", "image/png", "../other"))
        .await
        .unwrap_err();
    assert_eq!(projet.code, Code::ProjetInvalide);
    assert!(lister(&lieu.base, None).await.unwrap().is_empty());
    // Rien de l'envoi refusé ne reste dans le dossier des références.
    assert_eq!(fs::read_dir(dossier(&lieu.donnees)).unwrap().count(), 0);
    assert_eq!(
        retirer(&lieu.base, &lieu.donnees, "../outside").await.unwrap_err().code,
        Code::RessourceInvalide
    );
    #[cfg(unix)]
    {
        let ailleurs = lieu.donnees.join("ailleurs");
        fs::create_dir(&ailleurs).unwrap();
        let autre = lieu.donnees.join("autre");
        fs::create_dir(&autre).unwrap();
        std::os::unix::fs::symlink(&ailleurs, autre.join("resources")).unwrap();
        assert!(
            commencer(&autre, annonce("safe.png", "image/png", "inbox"))
                .await
                .is_err()
        );
    }
    #[cfg(windows)]
    {
        let ailleurs = lieu.donnees.join("ailleurs");
        fs::create_dir(&ailleurs).unwrap();
        let autre = lieu.donnees.join("autre");
        fs::create_dir(&autre).unwrap();
        let jonction = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(autre.join("resources"))
            .arg(&ailleurs)
            .output()
            .unwrap();
        assert!(jonction.status.success());
        assert!(
            commencer(&autre, annonce("safe.png", "image/png", "inbox"))
                .await
                .is_err()
        );
        assert_eq!(fs::read_dir(&ailleurs).unwrap().count(), 0);
    }
}

#[tokio::test]
async fn les_annotations_et_les_images_d_une_video_sont_verifiees_l_original_reste_exact() {
    let lieu = lieu();
    let mut video = vec![0, 0, 0, 24, 102, 116, 121, 112];
    video.extend(b"isom12345678");
    let mut envoi = commencer(&lieu.donnees, annonce("clip.mp4", "video/mp4", "inbox"))
        .await
        .unwrap();
    envoi.ajouter(&video).await.unwrap();
    let gardee = envoi.finir(&lieu.base).await.unwrap();
    let id = id_de(&gardee).to_string();
    let longue = modifier(
        &lieu.base,
        &lieu.donnees,
        &id,
        &json!({ "description": "x".repeat(301) }),
    )
    .await;
    assert_eq!(longue.unwrap_err().code, Code::DescriptionTropLongue);
    let hors =
        json!({ "prepared": { "width": 100, "height": 100, "duration": 10, "frames": [{ "url": PNG, "time": 11 }] } });
    assert_eq!(
        modifier(&lieu.base, &lieu.donnees, &id, &hors).await.unwrap_err().code,
        Code::ImageVideoInvalide
    );
    for mauvaise in [json!({ "prepared": null }), json!({ "autre": 1 }), json!([])] {
        assert!(
            modifier(&lieu.base, &lieu.donnees, &id, &mauvaise).await.is_err(),
            "{mauvaise}"
        );
    }
    let images: Vec<Value> = [1, 5, 9]
        .iter()
        .map(|temps| json!({ "time": temps, "url": PNG }))
        .collect();
    let preparee = json!({ "prepared": { "width": 100, "height": 100, "duration": 10, "frames": images } });
    modifier(&lieu.base, &lieu.donnees, &id, &preparee).await.unwrap();
    let relue = lire_active(&lieu.base, &lieu.donnees, &id).await.unwrap();
    let temps: Vec<String> = relue["frames"]
        .as_array()
        .unwrap()
        .iter()
        .map(|image| image["time"].to_string())
        .collect();
    assert_eq!(temps, ["1", "5", "9"]);
    // Prête : elle ne se prépare pas deux fois.
    assert_eq!(
        modifier(&lieu.base, &lieu.donnees, &id, &preparee)
            .await
            .unwrap_err()
            .code,
        Code::PreparationRessourceInvalide
    );
    let original = media(&lieu.base, &lieu.donnees, &id, Partie::Original).await.unwrap();
    assert_eq!(fs::read(&original.chemin).unwrap(), video);
    assert_eq!(original.mime, "video/mp4");
    let apercu = media(&lieu.base, &lieu.donnees, &id, Partie::Apercu).await.unwrap();
    assert_eq!(apercu.mime, "image/png");
    let article = &catalogue(&lieu.base, "inbox").await.unwrap()[0];
    assert_eq!(article.montre["type"], "video");
    assert_eq!(article.montre["frameTimes"], json!([1, 5, 9]));
}

#[tokio::test]
async fn un_envoi_coupe_ne_laisse_rien() {
    let lieu = lieu();
    let mut envoi = commencer(&lieu.donnees, annonce("partial.png", "image/png", "inbox"))
        .await
        .unwrap();
    envoi.ajouter(&octets_png()).await.unwrap();
    assert_eq!(fs::read_dir(dossier(&lieu.donnees)).unwrap().count(), 1);
    drop(envoi);
    assert_eq!(fs::read_dir(dossier(&lieu.donnees)).unwrap().count(), 0);
    assert!(lister(&lieu.base, None).await.unwrap().is_empty());
}

#[tokio::test]
async fn un_numero_n_est_jamais_redonne() {
    let lieu = lieu();
    let a = image(&lieu, "a.png", "inbox").await;
    let b = image(&lieu, "b.png", "inbox").await;
    assert_eq!(
        (a["label"].as_str(), b["label"].as_str()),
        (Some("#ref1"), Some("#ref2"))
    );
    modifier(&lieu.base, &lieu.donnees, id_de(&a), &json!({ "enabled": false }))
        .await
        .unwrap();
    assert_eq!(
        catalogue(&lieu.base, "inbox").await.unwrap()[0].montre["label"],
        "#ref2"
    );
    retirer(&lieu.base, &lieu.donnees, id_de(&a)).await.unwrap();
    let c = image(&lieu, "c.png", "inbox").await;
    assert_eq!(c["label"], "#ref3");
    let labels: Vec<Value> = lister(&lieu.base, None)
        .await
        .unwrap()
        .iter()
        .map(|vue| vue["label"].clone())
        .collect();
    assert_eq!(labels, [json!("#ref2"), json!("#ref3")]);
    // Supprimée deux fois : dite partie, pas une erreur inattendue.
    let deux = retirer(&lieu.base, &lieu.donnees, id_de(&a)).await.unwrap_err();
    assert_eq!((deux.code, deux.statut), (Code::RessourceIntrouvable, 404));
}

#[tokio::test]
async fn chaque_projet_numerote_ses_references() {
    let lieu = lieu();
    let projet = "22222222-2222-4222-8222-222222222222";
    let a = image(&lieu, "a.png", "inbox").await;
    let b = image(&lieu, "b.png", projet).await;
    let c = image(&lieu, "c.png", projet).await;
    assert_eq!(
        (a["project"].as_str(), a["label"].as_str()),
        (Some("inbox"), Some("#ref1"))
    );
    assert_eq!(
        (b["project"].as_str(), b["label"].as_str(), c["label"].as_str()),
        (Some(projet), Some("#ref1"), Some("#ref2"))
    );
    let labels: Vec<Value> = catalogue(&lieu.base, projet)
        .await
        .unwrap()
        .iter()
        .map(|article| article.montre["label"].clone())
        .collect();
    assert_eq!(labels, [json!("#ref1"), json!("#ref2")]);
    assert_eq!(lister(&lieu.base, None).await.unwrap().len(), 3);
    // Un projet supprimé : ses références vont dans Conversations, numérotées après celles qui y sont.
    deplacer_projet(&lieu.base, projet, "inbox").await.unwrap();
    let vues = lister(&lieu.base, Some("inbox".into())).await.unwrap();
    let paires: Vec<(&str, &str)> = vues
        .iter()
        .map(|vue| (vue["name"].as_str().unwrap(), vue["label"].as_str().unwrap()))
        .collect();
    assert_eq!(paires, [("a.png", "#ref1"), ("b.png", "#ref2"), ("c.png", "#ref3")]);
    assert_eq!(vues[1]["project"], "inbox");
    assert!(catalogue(&lieu.base, projet).await.unwrap().is_empty());
    // Le projet revenu (un autre du même identifiant) recommence à 1 : son compteur est parti avec lui.
    assert_eq!(image(&lieu, "d.png", projet).await["label"], "#ref1");
}

#[tokio::test]
async fn trop_de_references_pour_le_modele_les_moins_utilisees_partent() {
    let lieu = lieu();
    let ancienne = image(&lieu, "old.png", "inbox").await;
    let recente = image(&lieu, "newer.png", "inbox").await;
    let derniere = image(&lieu, "newest.png", "inbox").await;
    let ids = |vue: &Value| id_de(vue).to_string();
    utiliser(&lieu.base, &[ids(&ancienne), ids(&ancienne)]).await.unwrap();
    utiliser(&lieu.base, &[ids(&ancienne)]).await.unwrap();
    utiliser(&lieu.base, &[ids(&recente), "not-an-id".into()])
        .await
        .unwrap();
    let tout = catalogue(&lieu.base, "inbox").await.unwrap();
    let comptes: Vec<(&str, i64)> = tout
        .iter()
        .map(|a| (a.montre["name"].as_str().unwrap(), a.utilisations))
        .collect();
    assert_eq!(comptes, [("old.png", 2), ("newer.png", 1), ("newest.png", 0)]);
    let taille = |articles: &[Article]| {
        js::longueur_json(&Value::Array(
            articles.iter().map(|a| Value::Object(a.montre.clone())).collect(),
        ))
    };
    let noms_montres = |articles: Vec<Article>| -> Vec<String> {
        articles
            .iter()
            .map(|a| a.montre["name"].as_str().unwrap().to_string())
            .collect()
    };
    // De la place pour deux : la moins utilisée part, pas la plus ancienne.
    let deux = taille(&tout[..2]) + 5;
    assert_eq!(
        noms_montres(catalogue_montre(&tout, &[], deux)),
        ["old.png", "newer.png"]
    );
    assert_eq!(
        noms_montres(catalogue_montre(&tout, &[], taille(&tout[..1]) + 5)),
        ["old.png"]
    );
    // Nommée dans le dernier message : gardée, une autre part à sa place.
    let numero = derniere["reference"].as_i64().unwrap();
    assert_eq!(
        noms_montres(catalogue_montre(&tout, &[numero], deux)),
        ["old.png", "newest.png"]
    );
    // Aussi utilisées : celle dont le dernier usage est le plus ancien part.
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    utiliser(&lieu.base, &[ids(&derniere)]).await.unwrap();
    let egales = catalogue(&lieu.base, "inbox").await.unwrap();
    assert_eq!(
        noms_montres(catalogue_montre(&egales, &[], deux)),
        ["old.png", "newest.png"]
    );
    // Le modèle ne lit pas les comptes.
    assert!(
        !Value::Array(
            catalogue_montre(&egales, &[], BUDGET)
                .iter()
                .map(|a| Value::Object(a.montre.clone()))
                .collect()
        )
        .to_string()
        .contains("uses")
    );
    // Avant une réponse, celles qui partent sont retirées du disque (ce sont des copies).
    let parties = ranger(&lieu.base, &lieu.donnees, "inbox", &[], deux).await.unwrap();
    assert_eq!(
        parties,
        [json!({ "id": ids(&recente), "label": recente["label"], "name": "newer.png" })]
    );
    assert_eq!(
        noms(&lister(&lieu.base, None).await.unwrap()),
        ["old.png", "newest.png"]
    );
    assert_eq!(active(&lieu.base, id_de(&recente)).await.unwrap_err().statut, 404);
    assert!(
        ranger(&lieu.base, &lieu.donnees, "inbox", &[], BUDGET)
            .await
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn un_meme_fichier_deux_fois_dans_un_projet_est_une_seule_reference() {
    let lieu = lieu();
    let projet = "22222222-2222-4222-8222-222222222222";
    let premiere = image(&lieu, "pluie.png", "inbox").await;
    let encore = envoyer(&lieu, "pluie-copie.png", &fichier("pluie.png"), "inbox")
        .await
        .unwrap();
    assert_eq!(
        (
            encore["existing"].as_bool(),
            encore["id"].as_str(),
            encore["label"].as_str()
        ),
        (Some(true), premiere["id"].as_str(), Some("#ref1"))
    );
    assert_eq!(lister(&lieu.base, None).await.unwrap().len(), 1);
    assert_eq!(
        fs::read_dir(dossier(&lieu.donnees)).unwrap().count(),
        1,
        "le second envoi ne laisse rien"
    );
    let ailleurs = image(&lieu, "pluie.png", projet).await;
    assert_ne!(ailleurs["id"], premiere["id"]);
    assert_eq!(ailleurs["label"], "#ref1");
    assert_eq!(image(&lieu, "neige.png", "inbox").await["label"], "#ref2");
    // Pas encore prête : un envoi du même fichier en fait une autre (seule une prête est retrouvée).
    let brouillon = envoyer(&lieu, "brume.png", &fichier("brume.png"), "inbox")
        .await
        .unwrap();
    let autre = envoyer(&lieu, "brume.png", &fichier("brume.png"), "inbox")
        .await
        .unwrap();
    assert_ne!(brouillon["id"], autre["id"]);
}

#[tokio::test]
async fn les_images_jointes_sont_retrouvees_par_leur_empreinte() {
    let lieu = lieu();
    let projet = "22222222-2222-4222-8222-222222222222";
    let pluie = image(&lieu, "pluie.png", "inbox").await;
    let neige = image(&lieu, "neige.png", "inbox").await;
    let ailleurs = image(&lieu, "pluie.png", projet).await;
    let empreinte = |nom: &str| hex::encode(Sha256::digest(fichier(nom)));
    assert_eq!(
        jointes(&lieu.base, "inbox", &[empreinte("pluie.png")]).await.unwrap(),
        [id_de(&pluie)]
    );
    let mut deux = jointes(&lieu.base, "inbox", &[empreinte("neige.png"), empreinte("pluie.png")])
        .await
        .unwrap();
    deux.sort();
    let mut attendues = vec![id_de(&pluie).to_string(), id_de(&neige).to_string()];
    attendues.sort();
    assert_eq!(deux, attendues);
    assert_eq!(
        jointes(&lieu.base, projet, &[empreinte("pluie.png")]).await.unwrap(),
        [id_de(&ailleurs)]
    );
    modifier(&lieu.base, &lieu.donnees, id_de(&neige), &json!({ "enabled": false }))
        .await
        .unwrap();
    assert!(
        jointes(&lieu.base, "inbox", &[empreinte("neige.png")])
            .await
            .unwrap()
            .is_empty()
    );
    assert!(
        jointes(&lieu.base, "inbox", &["ab".repeat(32)])
            .await
            .unwrap()
            .is_empty()
    );
    assert!(jointes(&lieu.base, "inbox", &[]).await.unwrap().is_empty());
}

#[tokio::test]
async fn une_image_faite_par_l_application_est_gardee_prete_une_fois() {
    let lieu = lieu();
    let octets = fichier("premiere image");
    let faite = ImageFaite {
        projet: "inbox",
        nom: "Première image · PRISE 12",
        origine: "take/a/b/0/first",
        octets: &octets,
        apercu: PNG,
        largeur: 1344,
        hauteur: 768,
    };
    let gardee = garder_image(&lieu.base, &lieu.donnees, faite).await.unwrap();
    assert_eq!(
        (gardee["ready"].as_bool(), gardee["width"].as_i64()),
        (Some(true), Some(1344))
    );
    let encore = garder_image(&lieu.base, &lieu.donnees, faite).await.unwrap();
    assert_eq!(
        (encore["existing"].as_bool(), encore["id"].clone()),
        (Some(true), gardee["id"].clone())
    );
    assert_eq!(
        image_de(&lieu.base, "inbox", "take/a/b/0/first")
            .await
            .unwrap()
            .unwrap()["id"],
        gardee["id"]
    );
    assert_eq!(
        retirer_par_origines(&lieu.base, &lieu.donnees, &["take/a/b/".into()])
            .await
            .unwrap(),
        1
    );
    assert!(
        image_de(&lieu.base, "inbox", "take/a/b/0/first")
            .await
            .unwrap()
            .is_none()
    );
}
