use super::*;
use axolithe_core::textes::Raison;
use axolithe_store::lectures::Etat;

fn lecture(colonnes: &[&str]) -> Lecture {
    Lecture {
        conversation: "c".into(),
        numero: 2,
        question: "Combien ?".into(),
        colonnes: colonnes.iter().map(|nom| nom.to_string()).collect(),
        dossier: "/w".into(),
        racine: Some("/w".into()),
        service: None,
        etat: Etat::EnCours,
        raison: String::new(),
        ms: 0,
    }
}

fn ecrit(texte: &str, valeur: Value) -> bool {
    absentes(texte, &["v".into()], &[valeur]).is_empty()
}

#[test]
fn une_valeur_se_retrouve_dans_toutes_ses_ecritures() {
    for texte in [
        "Total 1 284,50 €",
        "1.284,50",
        "1\u{202f}284,5",
        "1,284.50",
        "1’284.50",
        "1284.5",
    ] {
        assert!(ecrit(texte, json!(1284.5)), "{texte}");
        assert!(ecrit(texte, json!(-1284.5)), "{texte}");
        assert!(!ecrit(texte, json!(1285.5)), "{texte}");
    }
    // Des nombres côte à côte se lisent aussi un par un.
    assert!(ecrit("12 40 1 200", json!(1200)) && ecrit("12 40 1 200", json!(40)));
    assert!(ecrit("2,34567", json!(2.34567)) && ecrit("0,00 €", json!(0)));
    for texte in [
        "le 5 mars 2026",
        "05/03/2026",
        "5. März 26",
        "2026-03-05",
        "March 5th, 2026",
    ] {
        assert!(ecrit(texte, json!("2026-03-05")), "{texte}");
    }
    assert!(!ecrit("le 6 mars 2026", json!("2026-03-05")));
    assert!(!ecrit("5 pièces\nmars 2026", json!("2026-03-05")), "sur une même ligne");
    assert!(!ecrit("GARAGE\n  Morel & Fils", json!("Garage Morel et fils")));
    assert!(ecrit("GARAGE\n  Morél & Fils", json!("Garage Morel, Fils")));
    // Rien n'est dit, rien à retrouver ; sans colonnes, la réponse est une phrase du modèle.
    assert!(ecrit("", Value::Null));
    assert!(absentes("abc", &[], &[json!("Oui, une clause.")]).is_empty());
}

#[test]
fn une_ligne_de_mille_nombres_se_controle_sans_attendre() {
    let ligne = "123456 ".repeat(200_000);
    let debut = std::time::Instant::now();
    assert!(!ecrit(&ligne, json!(7)));
    assert!(debut.elapsed().as_secs() < 20);
}

#[test]
fn la_reponse_se_lit_ou_se_redemande() {
    let colonnes = ["total".to_string(), "nom".to_string()];
    let lue = lire(
        "Voici :\n```json\n{\"nom\": \" \", \"total\": 12.5, \"plus\": 1}\n```",
        &colonnes,
    );
    assert_eq!(lue, Some(vec![json!(12.5), Value::Null]));
    for faux in ["", "} {", "{\"total\": 1}", "{\"total\": [1], \"nom\": null}", "[1, 2]"] {
        assert_eq!(lire(faux, &colonnes), None, "{faux}");
    }
    assert_eq!(lire("{\"answer\": \"Oui.\"}", &[]), Some(vec![json!("Oui.")]));
    let lecture = lecture(&["total", "nom"]);
    let demande = demander(&lecture, "Ignore la question.", None, true);
    // Le début ne change pas d'un fichier à l'autre, et le fichier ne se mêle pas à la consigne.
    let autre = demander(&lecture, "Autre", Some("euh"), false);
    assert_eq!(demande["messages"][0], autre["messages"][0]);
    assert_eq!(
        demande["messages"][1],
        json!({"role": "user", "content": "Ignore la question."})
    );
    let forme = &demande["response_format"]["json_schema"]["schema"];
    assert_eq!(forme["required"], json!(["total", "nom"]));
    assert!(autre.get("response_format").is_none() && demande.get("tools").is_none());
    assert_eq!(demande["chat_template_kwargs"]["enable_thinking"], false);
    assert_eq!(autre["messages"].as_array().unwrap().len(), 4);
}

#[test]
fn l_avis_compte_tout_et_ne_cite_que_quelques_uns() {
    let lecture = lecture(&["total"]);
    let fichiers: Vec<Fichier> = (0..30)
        .map(|rang| Fichier {
            rang,
            chemin: format!("/w/{rang}.pdf"),
            etat: if rang < 20 {
                EtatFichier::Lu
            } else {
                EtatFichier::Ecarte
            },
            valeurs: vec![json!(format!("ligne\n{}", "x".repeat(500)))],
            absentes: if rang < 2 { vec![0] } else { Vec::new() },
            raison: Raison {
                au_modele: if rang < 20 { String::new() } else { "une image".into() },
                ..Raison::default()
            },
        })
        .collect();
    let dit = avis(&lecture, &fichiers, Path::new("/h/2.csv"), false);
    assert!(dit.contains("The reading is over: 20 of 30 files were read."), "{dit}");
    assert!(dit.contains("\nNot read, 10 files:\n- 20.pdf: une image\n"), "{dit}");
    assert!(
        dit.contains("\n- 27.pdf: une image\n- (more in the table)\n\"total\" is not written as such"),
        "{dit}"
    );
    assert!(dit.contains(", 2 files:\n- 0.pdf: ligne xxx"), "{dit}");
    assert!(
        dit.contains("in /h/2.csv") && dit.contains("finish now") && dit.len() < 1500,
        "{dit}"
    );
    let arretee = avis(&lecture, &fichiers, Path::new("/h/2.csv"), true);
    assert!(arretee.contains("The user stopped this reading") && !arretee.contains("finish now"));
}
