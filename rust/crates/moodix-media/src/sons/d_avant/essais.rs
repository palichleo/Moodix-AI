use std::time::Duration;

use super::*;

const P: &str = "22222222-2222-4222-8222-222222222222";
const Q: &str = "33333333-3333-4333-8333-333333333333";

fn fichier(n: u32) -> String {
    format!("{n:08}-0000-4000-8000-000000000000.wav")
}

fn poser(donnees: &Path, projet: &str, n: u32, nom: &str, contenu: &str) {
    let ici = donnees.join("montages").join(projet).join("sons");
    fs::create_dir_all(&ici).unwrap();
    fs::write(ici.join(fichier(n)), contenu).unwrap();
    let carte = serde_json::json!({ "version": 1, "file": fichier(n), "name": nom, "seconds": 2.0, "rate": 48000, "channels": 2,
        "wave": { "rate": 12, "sound": true, "levels": [10, 20] }, "createdAt": "2026-12-01T00:00:00.000Z" });
    let chemin = ici.join(carte_de(&fichier(n)));
    fs::write(&chemin, carte.to_string()).unwrap();
    let quand = SystemTime::now() - Duration::from_secs(5 * 24 * 60 * 60);
    fs::File::options()
        .write(true)
        .open(&chemin)
        .unwrap()
        .set_modified(quand)
        .unwrap();
}

/// Trois projets : un son chacun, un même son recopié, deux sons différents du même nom.
fn d_avant() -> (tempfile::TempDir, Sons) {
    let dossier = tempfile::tempdir().unwrap();
    poser(dossier.path(), "inbox", 1, "pluie.mp3", "la pluie");
    poser(dossier.path(), P, 2, "vent.mp3", "le vent");
    poser(dossier.path(), Q, 2, "vent.mp3", "le vent");
    poser(dossier.path(), P, 3, "mer.mp3", "la mer");
    poser(dossier.path(), Q, 3, "forêt.mp3", "la forêt");
    let sons = Sons::new(dossier.path());
    (dossier, sons)
}

/// Ce que lit chaque bobine : le contenu et le nom d'un son.
fn lu(sons: &Sons, fichier: &str) -> (String, String) {
    let carte = sons.carte(fichier).unwrap();
    assert_eq!(carte.file, fichier);
    (fs::read_to_string(sons.chemin(fichier).unwrap()).unwrap(), carte.name)
}

fn tous(sons: &Sons) {
    let foret = autre_nom(Q, &fichier(3));
    for (nom, contenu, dit) in [
        (fichier(1), "la pluie", "pluie.mp3"),
        (fichier(2), "le vent", "vent.mp3"),
        (fichier(3), "la mer", "mer.mp3"),
        (foret, "la forêt", "forêt.mp3"),
    ] {
        assert_eq!(lu(sons, &nom), (contenu.to_string(), dit.to_string()));
    }
    assert_eq!(sons.liste().unwrap().len(), 4);
}

#[test]
fn les_sons_de_chaque_projet_viennent_ensemble_et_les_deux_du_meme_nom_restent() {
    let (dossier, sons) = d_avant();
    // Avant d'être rangés, ils se lisent déjà, chacun sous le nom qu'il aura.
    tous(&sons);
    let changent: Vec<_> = sons
        .d_avant()
        .unwrap()
        .into_iter()
        .filter(|son| son.vers.as_ref().is_some_and(|vers| *vers != son.nom()))
        .map(|son| (son.projet.clone(), son.nom(), son.vers.unwrap()))
        .collect();
    assert_eq!(changent, [(Q.to_string(), fichier(3), autre_nom(Q, &fichier(3)))]);
    assert_eq!(sons.ranger().unwrap(), 5);
    tous(&sons);
    let montages = dossier.path().join("montages");
    let restes: Vec<_> = fs::read_dir(&montages)
        .unwrap()
        .flatten()
        .map(|e| e.file_name())
        .collect();
    assert_eq!(restes, ["sons"], "plus de dossier de projet");
    assert_eq!(fs::read_dir(montages.join("sons")).unwrap().count(), 8);
    // Leur âge les suit ; une seconde fois, rien à faire.
    let carte = montages.join("sons").join(carte_de(&autre_nom(Q, &fichier(3))));
    let age = fs::metadata(carte).unwrap().modified().unwrap().elapsed().unwrap();
    assert!(age > Duration::from_secs(4 * 24 * 60 * 60));
    assert_eq!(sons.ranger().unwrap(), 0);
}

#[test]
fn range_coupe_n_importe_ou_puis_fini_donne_les_memes_sons() {
    // Coupé après chaque son, puis entre la carte et le son du dernier.
    for coupe in 0..6 {
        let (_dossier, sons) = d_avant();
        for (rang, son) in sons.d_avant().unwrap().iter().enumerate() {
            if rang < coupe {
                ranger_un(&sons.ici(), son).unwrap();
            } else if rang == coupe && son.vers == Some(son.nom()) {
                fs::create_dir_all(sons.ici()).unwrap();
                fs::rename(son.chemin.with_extension("json"), sons.ici().join(carte_de(&son.nom()))).unwrap();
            }
        }
        tous(&sons);
        sons.ranger().unwrap();
        tous(&sons);
        assert_eq!(fs::read_dir(sons.ici()).unwrap().count(), 8, "coupé après {coupe}");
    }
}

/// Un disque qui refuse de renommer : rien n'est copié, chaque son se lit là où il est.
#[test]
fn un_disque_qui_refuse_laisse_chaque_son_a_sa_place() {
    let (dossier, sons) = d_avant();
    // Un dossier à la place de chaque carte : le renommage échoue.
    for nom in [fichier(1), fichier(2), fichier(3), autre_nom(Q, &fichier(3))] {
        fs::create_dir_all(sons.ici().join(carte_de(&nom))).unwrap();
    }
    assert_eq!(sons.ranger().unwrap(), 1, "le son recopié part, les autres restent");
    tous(&sons);
    assert!(noms(&sons.ici()).unwrap().is_empty(), "rien de copié");
    let montages = dossier.path().join("montages");
    for (projet, n) in [("inbox", 1), (P, 2), (P, 3), (Q, 3)] {
        assert!(montages.join(projet).join("sons").join(fichier(n)).is_file());
    }
}
