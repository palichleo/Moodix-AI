//! Ce que la fenêtre calcule (tests/desktop-window.mjs) : la couleur de chaque salle, celle enregistrée, la place des
//! vues, les droits de la page sur la fenêtre, les lancements notés, l'échec dit à l'écran de démarrage.

use std::path::Path;

use serde_json::json;
use tauri::window::Color;

use super::lancements::{LANCEMENTS, noter_lancement};
use super::*;

/// Le `--room-bg` que la page prend pour chaque salle : la dernière règle de la feuille (les plus récentes passent
/// après les anciennes), sans le thème clair.
fn salles_de_la_feuille() -> Vec<(String, String)> {
    let feuille = std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../public/axolithe.css"))
        .unwrap()
        .replace("\r\n", "\n");
    let mut salles: Vec<(String, String)> = Vec::new();
    for (debut, _) in feuille.match_indices(":not([data-theme='light']) {") {
        let avant = &feuille[..debut];
        let selecteur = &avant[avant.rfind('\n').map_or(0, |ligne| ligne + 1)..];
        let nom = if selecteur == ":root" {
            "salle".to_string()
        } else if let Some(nom) = selecteur
            .strip_prefix(":root[data-room='")
            .and_then(|reste| reste.strip_suffix("']"))
        {
            nom.to_string()
        } else {
            continue;
        };
        let regle = &feuille[debut..debut + feuille[debut..].find('}').unwrap()];
        let Some(valeur) = regle.split("--room-bg: ").nth(1).map(|reste| reste[..7].to_string()) else {
            continue;
        };
        salles.retain(|(deja, _)| *deja != nom);
        salles.push((nom, valeur));
    }
    salles.sort();
    salles
}

#[test]
fn chaque_salle_a_le_fond_de_la_page() {
    let mut table: Vec<(String, String)> = SALLES
        .iter()
        .map(|(nom, couleur)| (nom.to_string(), en_css(*couleur)))
        .collect();
    table.sort();
    assert_eq!(table, salles_de_la_feuille());
    assert_eq!(
        SALLES.iter().map(|(nom, _)| *nom).collect::<Vec<_>>(),
        ["salle", "ecran", "nuit", "velours", "tirage", "lavande"]
    );
}

#[test]
fn une_couleur_dite_par_la_page_est_lue_seulement_en_six_chiffres() {
    assert_eq!(lire_css("#110f18"), Some(Color(0x11, 0x0f, 0x18, 255)));
    assert_eq!(en_css(Color(0x11, 0x0f, 0x18, 255)), "#110f18");
    for refusee in ["110f18", "#110f1", "#110f188", "#11zf18", "#ééé"] {
        assert_eq!(lire_css(refusee), None, "{refusee}");
    }
}

#[test]
fn la_salle_enregistree_vient_de_la_base_et_sans_elle_c_est_la_salle() {
    let donnees = tempfile::tempdir().unwrap();
    assert_eq!(salle_enregistree(donnees.path()).0, "salle");
    let base = rusqlite::Connection::open(donnees.path().join("axolithe.sqlite")).unwrap();
    base.execute_batch(
        "PRAGMA journal_mode=WAL; CREATE TABLE reglages (cle TEXT PRIMARY KEY, json TEXT NOT NULL) STRICT;",
    )
    .unwrap();
    base.execute(
        "INSERT INTO reglages VALUES ('preferences', ?1)",
        [json!({ "room": { "room": "lavande" } }).to_string()],
    )
    .unwrap();
    // La base tenue ouverte par le serveur : lue quand même.
    assert_eq!(salle_enregistree(donnees.path()), ("lavande", SALLES[5].1));
    base.execute(
        "UPDATE reglages SET json = ?1 WHERE cle = 'preferences'",
        [json!({ "room": { "room": "inconnue" } }).to_string()],
    )
    .unwrap();
    assert_eq!(salle_enregistree(donnees.path()).0, "salle");
}

#[test]
fn les_vues_sont_dans_le_cadre_de_5_px_ou_jusqu_aux_bords_agrandie() {
    // La page part du haut de la fenêtre : elle dessine la barre de 40 px.
    let fenetre = PhysicalSize::new(1498, 880);
    let page = sur_la_page(fenetre, 1.0, false);
    assert_eq!((page.position.x, page.position.y), (5, 0));
    assert_eq!((page.taille.width, page.taille.height), (1488, 875));
    let page = sur_la_page(fenetre, 1.0, true);
    assert_eq!((page.position.x, page.position.y), (0, 0));
    assert_eq!(page.taille, fenetre);
    let page = sur_la_page(PhysicalSize::new(1872, 1100), 1.25, false);
    assert_eq!((page.position.x, page.position.y), (6, 0));
    assert_eq!((page.taille.width, page.taille.height), (1860, 1094));
    let minuscule = sur_la_page(PhysicalSize::new(4, 3), 1.0, false);
    assert_eq!((minuscule.taille.width, minuscule.taille.height), (0, 0));
    // L'écran de démarrage et la panne, sous la barre, où la scène de la page les rejoint (dist/scene.js, haut).
    let fenetre = PhysicalSize::new(1498, 880);
    let place = dessous(fenetre, 1.0, false);
    assert_eq!((place.position.x, place.position.y), (5, 40));
    assert_eq!((place.taille.width, place.taille.height), (1488, 835));
    let place = dessous(fenetre, 1.0, true);
    assert_eq!((place.position.x, place.position.y), (0, 40));
    assert_eq!((place.taille.width, place.taille.height), (1498, 840));
    // A 125 % : le cadre et la barre en pixels de l'écran.
    let place = dessous(PhysicalSize::new(1872, 1100), 1.25, false);
    assert_eq!((place.position.x, place.position.y), (6, 50));
    assert_eq!((place.taille.width, place.taille.height), (1860, 1044));
    let minuscule = dessous(PhysicalSize::new(4, 20), 1.0, false);
    assert_eq!((minuscule.taille.width, minuscule.taille.height), (0, 0));
    assert_eq!(Place::toute(fenetre).taille, fenetre);
}

/// (21/12, décision 11) La page dessine la barre : elle peut réduire, agrandir, fermer et déplacer la fenêtre, et
/// savoir si elle est agrandie. Ces cinq droits, sa vue seule, servie par le serveur de ce port seul, et rien d'autre.
#[test]
fn la_page_a_cinq_droits_sur_la_fenetre_sa_vue_et_son_adresse_et_rien_d_autre() {
    use tauri::ipc::RuntimeCapability;
    use tauri::utils::acl::capability::CapabilityFile;
    let CapabilityFile::Capability(regle) = droits_de_la_page(43217).build() else {
        panic!("une seule règle");
    };
    let regle = serde_json::to_value(regle).unwrap();
    assert_eq!(
        regle,
        json!({
            "identifier": "page",
            "description": "",
            "remote": { "urls": ["http://127.0.0.1:43217/*"] },
            "local": false,
            "webviews": ["page"],
            "permissions": [
                "core:window:allow-minimize",
                "core:window:allow-toggle-maximize",
                "core:window:allow-close",
                "core:window:allow-start-dragging",
                "core:window:allow-is-maximized",
            ],
        })
    );
    // La règle des fichiers du programme reste celle de la barre seule.
    let defaut: serde_json::Value = serde_json::from_str(include_str!("../../capabilities/default.json")).unwrap();
    assert_eq!(defaut["webviews"], json!(["bar"]));
    assert!(defaut.get("remote").is_none());
}

#[test]
fn l_echec_est_dit_en_javascript_sur() {
    assert_eq!(
        echec_dit("Le port 8787 est « occupé » :\n\"x\""),
        r#"window.axolitheEchec?.("Le port 8787 est « occupé » :\n\"x\"")"#
    );
}

#[test]
fn chaque_lancement_est_note_les_quarante_derniers() {
    let donnees = tempfile::tempdir().unwrap();
    assert!(lancements(donnees.path()).is_empty());
    std::fs::write(donnees.path().join(LANCEMENTS), "illisible").unwrap();
    assert!(lancements(donnees.path()).is_empty());
    for n in 0..45 {
        noter_lancement(donnees.path(), json!({ "depart": n, "sorte": "froid" }));
    }
    let notes = lancements(donnees.path());
    assert_eq!(notes.len(), 40);
    assert_eq!(
        (notes[0]["depart"].as_u64(), notes[39]["depart"].as_u64()),
        (Some(5), Some(44))
    );
    // Écrit à côté puis renommé : rien ne reste.
    assert_eq!(std::fs::read_dir(donnees.path()).unwrap().count(), 1);
}

#[test]
fn la_page_dit_ses_mots_par_son_titre_ceux_que_la_scene_dit() {
    let scene = SCENE;
    assert!(scene.contains("dire('scene', 'scène');"));
    assert!(scene.contains("dire('utilisable', 'utilisable');"));
    // (21/12, décision 12) L'Éclipse s'efface sur place : la barre n'a plus de logo à rejoindre.
    assert!(scene.contains("const SORTIE = 'place';"));
    assert_eq!(
        (MONTREE, UTILISABLE, PRET, FERME),
        ("scène", "utilisable", "prêt", "Axolithe · fermé")
    );
    assert!(VEILLE.contains("document.title = 'Axolithe · fermé';"));
    assert!(VEILLE.contains("words.pret = 'prêt'"));
    // La barre de la fenêtre, derrière la page : 40 px, sans l'Éclipse ni accueil, ses boutons à 5 px du bord comme
    // ceux de la page (public/fenetre/fenetre.mjs) tant que la fenêtre a son cadre.
    let barre = include_str!("../../dist/bar.html");
    assert!(barre.contains(".barre { display: flex; align-items: center; height: 40px;"));
    assert!(barre.contains(".barre[data-etat='normale'] .barre-boutons { margin-right: 5px; }"));
    assert!(!barre.contains("accueil") && !barre.contains("axolitheVol"));
    assert_eq!((BARRE, BORD), (40.0, 5.0));
}

/// (20/12, « un petit raté durant le chargement […] la fenêtre à l'intérieur, en plus petit ») L'écran de démarrage ne
/// laisse la place qu'à une page dont la surface est sur sa vue ; vue ailleurs deux fois de suite, elle est remise
/// derrière lui ; jamais plus de 1,5 s d'attente.
#[cfg(windows)]
#[test]
fn l_ecran_de_demarrage_reste_devant_une_page_pas_encore_a_sa_place() {
    use super::affichage::{Relais, relais_apres};
    let ms = Duration::from_millis;
    // À sa place : le relais se fait aussitôt, comme avant.
    assert_eq!(relais_apres(0, ms(0)), Relais::Fermer);
    // Ailleurs une fois : il attend (elle suit peut-être un changement de taille).
    assert_eq!(relais_apres(1, ms(0)), Relais::Attendre);
    // Deux fois de suite : remise derrière l'écran de démarrage, puis tous les six regards.
    assert_eq!(relais_apres(2, ms(60)), Relais::Remettre);
    for de_suite in 3..8 {
        assert_eq!(relais_apres(de_suite, ms(90)), Relais::Attendre);
    }
    assert_eq!(relais_apres(8, ms(240)), Relais::Remettre);
    // Remise et à sa place : le relais se fait.
    assert_eq!(relais_apres(0, ms(300)), Relais::Fermer);
    // Jamais plus de 1,5 s devant elle : la veille des surfaces continue sans lui.
    assert_eq!(relais_apres(5, ms(1499)), Relais::Attendre);
    assert_eq!(relais_apres(5, ms(1500)), Relais::Fermer);
}

/// Un portable à 175 ou 200 % : plus grande que l'écran et mise au milieu, sa barre (Réduire, Agrandir, Fermer) en sortait.
#[test]
fn la_fenetre_s_ouvre_toujours_entiere_dans_l_ecran() {
    let ouverte = |pixels: (f64, f64), echelle: f64| {
        // La barre des tâches prend 48 pixels à 100 %.
        let ecran = LogicalSize::new(pixels.0 / echelle, pixels.1 / echelle);
        let libre = LogicalSize::new(ecran.width, ecran.height - 48.0);
        let (taille, minimum) = a_l_ouverture(ecran, libre);
        assert!(
            taille.width <= libre.width && taille.height <= libre.height,
            "{pixels:?} à {echelle} : {taille:?}"
        );
        assert!(minimum.width <= taille.width && minimum.height <= taille.height);
        (taille.width, taille.height)
    };
    // Là où elle tenait, rien ne change.
    assert_eq!(ouverte((1920.0, 1080.0), 1.0), (1498.0, 880.0));
    assert_eq!(ouverte((3840.0, 2160.0), 1.5), (1997.0, 1174.0));
    assert_eq!(ouverte((1920.0, 1080.0), 1.25), (1280.0, 720.0));
    for echelle in [1.5, 1.75, 2.0] {
        ouverte((1920.0, 1080.0), echelle);
        ouverte((1366.0, 768.0), echelle);
    }
}
