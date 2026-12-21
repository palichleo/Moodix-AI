use super::*;

fn url(texte: &str) -> Url {
    Url::parse(texte).expect("adresse")
}

#[test]
fn le_site_d_une_adresse_est_son_hote_sans_www() {
    assert_eq!(site("https://WWW.Docs.rs:443/reqwest/?q#x"), "docs.rs");
    assert_eq!(site("http://exemple.test./"), "exemple.test");
    assert_eq!(site("pas une adresse"), "pas une adresse");
}

#[test]
fn seul_un_nom_de_site_sert_de_nom_de_fichier() {
    let dossier = Path::new("icones");
    assert_eq!(fichier(dossier, "docs.rs"), Some(dossier.join("docs.rs")));
    assert_eq!(fichier(dossier, "8.8.8.8"), Some(dossier.join("8.8.8.8")));
    for mauvais in [
        "",
        "..",
        "../secret",
        "a/b",
        "a\\b",
        ".cache",
        "C:",
        "[2606:4700::1111]",
        "Docs.rs",
    ] {
        assert_eq!(fichier(dossier, mauvais), None, "{mauvais}");
    }
}

#[test]
fn seules_les_vraies_images_sont_des_icones() {
    assert_eq!(type_d_icone(b"\x89PNG\r\n\x1a\nxx"), Some("image/png"));
    assert_eq!(type_d_icone(&[0xFF, 0xD8, 0xFF, 0xE0]), Some("image/jpeg"));
    assert_eq!(type_d_icone(b"GIF89a.."), Some("image/gif"));
    assert_eq!(type_d_icone(b"RIFF\0\0\0\0WEBPVP8 "), Some("image/webp"));
    assert_eq!(type_d_icone(&[0, 0, 1, 0, 1, 0]), Some("image/x-icon"));
    assert_eq!(
        type_d_icone(b"<svg xmlns=\"http://www.w3.org/2000/svg\"><script/></svg>"),
        None
    );
    assert_eq!(type_d_icone(b"<html>"), None);
    assert_eq!(type_d_icone(b""), None);
}

#[test]
fn l_icone_annoncee_n_est_prise_que_sur_le_site_de_la_page() {
    let page = url("https://www.docs.rs/reqwest/");
    assert_eq!(
        adresse(&page, Some(&url("https://docs.rs/-/static/favicon.ico"))).map(|u| u.to_string()),
        Some("https://docs.rs/-/static/favicon.ico".into())
    );
    assert_eq!(
        adresse(&page, Some(&url("https://static.docs.rs/i.png"))).map(|u| u.to_string()),
        Some("https://static.docs.rs/i.png".into())
    );
    // Un autre site : celle du site de la page.
    assert_eq!(
        adresse(&page, Some(&url("https://traceur.test/pixel.png"))).map(|u| u.to_string()),
        Some("https://www.docs.rs/favicon.ico".into())
    );
    assert_eq!(
        adresse(&page, None).map(|u| u.to_string()),
        Some("https://www.docs.rs/favicon.ico".into())
    );
    // « rs » seul n'est pas le site de docs.rs : un nom qui finit pareil ne suffit pas.
    assert_eq!(
        adresse(&page, Some(&url("https://faux-docs.rs/i.png"))).map(|u| u.to_string()),
        Some("https://www.docs.rs/favicon.ico".into())
    );
}
