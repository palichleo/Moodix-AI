use super::*;

/// Ce qu'un gabarit écrit de chaque mot : `rendre` rend rien quand il le refuse.
fn appris(rendre: impl Fn(Option<&str>) -> Option<String>) -> Option<Effort> {
    let rendus: Vec<Option<String>> = MOTS.iter().map(|mot| rendre(Some(mot))).collect();
    Effort::d_apres(&rendre(None)?, rendre(Some(INVENTE)).as_deref(), &rendus, Map::new())
}

/// Les mots des niveaux Instant, Low, Medium et High.
fn mots(effort: &Effort) -> [&'static str; 4] {
    [Voulue::Aucune, Voulue::Low, Voulue::Medium, Voulue::High].map(|voulue| effort.mot(voulue).unwrap())
}

/// Un gabarit qui refuse tout autre mot que les siens.
fn stricte(siens: &'static [&'static str], defaut: &'static str) -> impl Fn(Option<&str>) -> Option<String> {
    move |mot| {
        let mot = mot.unwrap_or(defaut);
        siens.contains(&mot).then(|| format!("Force : {mot}."))
    }
}

#[test]
fn chaque_niveau_prend_le_mot_accepte_le_plus_proche() {
    let glimmer = appris(stricte(&["low", "medium", "high", "xhigh"], "xhigh")).unwrap();
    assert_eq!(mots(&glimmer), ["low", "low", "medium", "high"]);
    assert_eq!(glimmer.muet(), None);
    let nemochonk = appris(stricte(&["low", "high", "max"], "high")).unwrap();
    assert_eq!(mots(&nemochonk), ["low", "low", "low", "high"]);
    // Un mot qui coupe la réflexion : pour Instant seulement.
    let coupe = appris(stricte(&["none", "high", "max"], "high")).unwrap();
    assert_eq!(mots(&coupe), ["none", "high", "high", "high"]);
    assert_eq!(coupe.muet(), Some("none"));
}

#[test]
fn un_gabarit_qui_ne_verifie_pas_ses_mots_ne_recoit_que_ceux_que_tous_connaissent() {
    let recopie = appris(|mot| Some(format!("Reasoning: {}", mot.unwrap_or("medium")))).unwrap();
    assert_eq!(mots(&recopie), ["low", "low", "medium", "high"]);
    // Il en traite un à part : il le connaît.
    let coupe = appris(|mot| match mot {
        Some("none") => Some(String::new()),
        mot => Some(format!("Reasoning: {}", mot.unwrap_or("medium"))),
    });
    assert_eq!(mots(&coupe.unwrap()), ["none", "low", "medium", "high"]);
    // Il prend un mot inconnu pour son défaut.
    let ignore = appris(|mot| Some(if mot == Some("low") { "peu" } else { "beaucoup" }.into())).unwrap();
    assert_eq!(mots(&ignore), ["low", "low", "low", "high"]);
}

#[test]
fn un_gabarit_que_la_force_ne_change_pas_n_en_recoit_aucune() {
    assert_eq!(appris(|_| Some("Bonjour".into())), None);
    assert_eq!(appris(stricte(&["high"], "high")), None);
}

#[test]
fn le_tirage_du_fichier_prend_les_noms_de_la_requete() {
    let metadonnees = json!({
        "general.sampling.temp": 1.0, "general.sampling.top_p": f64::from(0.95f32), "general.sampling.top_k": 64,
        "general.name": "Un modèle"
    });
    assert_eq!(
        Value::Object(tirage_du_fichier(metadonnees.as_object().unwrap())),
        json!({ "temperature": 1.0, "top_p": 0.95, "top_k": 64 })
    );
    assert!(tirage_du_fichier(&Map::new()).is_empty());
}
