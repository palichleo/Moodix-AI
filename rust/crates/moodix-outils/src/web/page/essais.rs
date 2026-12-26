#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "des essais : un échec fait tomber l'essai"
)]

use super::*;

fn base() -> Url {
    Url::parse("https://site.test/docs/page.html").unwrap()
}

fn markdown(html: &str) -> Page {
    lire_html(html, &base(), Format::Markdown)
}

const ARTICLE: &str = r#"<!doctype html><html><head>
<meta charset="utf-8"><title>  AVIF   image format </title>
<link rel="stylesheet" href="/s.css"><link rel="shortcut icon" href="/img/icone.png">
<script>window.piste = 1;</script><style>p { color: red }</style>
</head><body>
<header><a href="/">Accueil</a> <a href="/connexion">Connexion</a></header>
<nav><a href="/menu">Menu</a></nav>
<main>
<h1>Encoder en AVIF</h1>
<p>Le décodage est pris en charge. Voir <a href="../autre.html#haut">la suite</a>.</p>
<pre><code>canvas.toBlob(f, "image/avif")</code></pre>
<img src="/grande.png" alt="une image">
<form><input name="q"><button>Chercher</button></form>
</main>
<aside>Publicité</aside><footer>© Site</footer>
</body></html>"#;

#[test]
fn une_page_garde_son_titre_son_icone_et_son_contenu_principal() {
    let page = markdown(ARTICLE);
    assert_eq!(page.titre.as_deref(), Some("AVIF image format"));
    assert_eq!(
        page.icone.as_ref().map(Url::as_str),
        Some("https://site.test/img/icone.png")
    );
    assert!(!page.javascript_seul);
    let texte = &page.texte;
    assert!(texte.starts_with("# Encoder en AVIF"), "{texte}");
    assert!(texte.contains("Le décodage est pris en charge."), "{texte}");
    // Les liens deviennent absolus, pour être suivis.
    assert!(
        texte.contains("[la suite](https://site.test/autre.html#haut)"),
        "{texte}"
    );
    // Le code reste un bloc de code.
    assert!(texte.contains("```"), "{texte}");
    assert!(texte.contains(r#"canvas.toBlob(f, "image/avif")"#), "{texte}");
    for absent in [
        "window.piste",
        "color: red",
        "Menu",
        "Connexion",
        "Publicité",
        "© Site",
        "Chercher",
        "grande.png",
    ] {
        assert!(!texte.contains(absent), "{absent} dans {texte}");
    }
}

#[test]
fn l_adresse_d_un_lien_garde_son_esperluette_et_le_texte_la_sienne() {
    // Un résultat de DuckDuckGo réduit : l'adresse a un `&` (écrit `&amp;` dans le HTML), le texte aussi.
    let page = markdown(
        r#"<body><a href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fgithub.com%2Fa&amp;rut=01f">GitHub - a &amp; b</a><p>Tom &amp; Jerry</p></body>"#,
    );
    assert_eq!(
        page.texte,
        "[GitHub - a & b](https://duckduckgo.com/l/?uddg=https%3A%2F%2Fgithub.com%2Fa&rut=01f)\n\nTom & Jerry"
    );
    assert_eq!(
        adresses_des_liens("a &amp; b [x](/y?a=1&amp;b=2)"),
        "a &amp; b [x](/y?a=1&b=2)"
    );
}

#[test]
fn sans_main_l_article_puis_le_corps_sans_les_menus_du_site() {
    let article = markdown("<body><header>Le site</header><article><p>Le texte.</p></article><p>Autour</p></body>");
    assert_eq!(article.texte, "Le texte.");
    let corps = markdown("<body><header>Le site <a href='/a'>A</a></header><p>Bonjour.</p><footer>Fin</footer></body>");
    assert_eq!(corps.texte, "Bonjour.");
    // Le titre vient alors du premier h1, ou d'og:title.
    let h1 = markdown("<body><h1> Grand titre </h1><p>x</p></body>");
    assert_eq!(h1.titre.as_deref(), Some("Grand titre"));
    let og = markdown(r#"<head><meta property="og:title" content="Titre partagé"></head><body>x</body>"#);
    assert_eq!(og.titre.as_deref(), Some("Titre partagé"));
    let rien = markdown("<p>x</p>");
    assert_eq!(rien.titre, None);
}

#[test]
fn sans_icone_dite_c_est_celle_du_site() {
    assert_eq!(
        markdown("<p>x</p>").icone.as_ref().map(Url::as_str),
        Some("https://site.test/favicon.ico")
    );
    let ailleurs = markdown(r#"<head><link rel="icon" href="https://cdn.test/i.ico"></head>"#);
    assert_eq!(ailleurs.icone.as_ref().map(Url::as_str), Some("https://cdn.test/i.ico"));
    // Une icône donnée en `data:` ou en `javascript:` n'est pas une adresse : celle du site la remplace.
    let donnee = markdown(r#"<head><link rel="icon" href="data:image/png;base64,AAAA"></head>"#);
    assert_eq!(
        donnee.icone.as_ref().map(Url::as_str),
        Some("https://site.test/favicon.ico")
    );
    // L'icône pour l'écran d'accueil d'un téléphone n'est pas l'icône du site.
    let pomme = markdown(r#"<head><link rel="apple-touch-icon" href="/pomme.png"></head>"#);
    assert_eq!(
        pomme.icone.as_ref().map(Url::as_str),
        Some("https://site.test/favicon.ico")
    );
}

#[test]
fn les_adresses_partent_de_la_base_que_la_page_donne() {
    let page = markdown(
        r#"<head><base href="/manuel/"><link rel="icon" href="i.png"></head><body><a href="a.html">A</a></body>"#,
    );
    assert_eq!(page.texte, "[A](https://site.test/manuel/a.html)");
    assert_eq!(
        page.icone.as_ref().map(Url::as_str),
        Some("https://site.test/manuel/i.png")
    );
}

#[test]
fn une_page_faite_en_javascript_est_reconnue() {
    let page = markdown(
        r#"<html><head><title>App</title><script src="/app.js"></script></head><body><div id="app"></div><noscript>Activez JavaScript</noscript></body></html>"#,
    );
    assert!(page.javascript_seul);
    assert_eq!(page.texte, "");
    // Une page courte sans script n'est pas une application.
    assert!(!markdown("<p>Court.</p>").javascript_seul);
}

#[test]
fn le_texte_et_le_html_sont_rendus_comme_demandes() {
    let texte = lire_html(ARTICLE, &base(), Format::Texte);
    assert!(texte.texte.contains("Encoder en AVIF"));
    assert!(!texte.texte.contains("# "), "{}", texte.texte);
    assert!(!texte.texte.contains("window.piste"));
    let html = lire_html(ARTICLE, &base(), Format::Html);
    assert_eq!(html.texte, ARTICLE);
    assert_eq!(html.titre.as_deref(), Some("AVIF image format"));
    assert_eq!(Format::depuis(Some("TEXT")), Format::Texte);
    assert_eq!(Format::depuis(Some("html")), Format::Html);
    assert_eq!(Format::depuis(None), Format::Markdown);
    assert_eq!(Format::depuis(Some("pdf")), Format::Markdown);
}

#[test]
fn les_octets_sont_lus_dans_leur_jeu_de_caracteres() {
    // « café – 10 € » en windows-1252.
    let octets = b"caf\xe9 \x96 10 \x80";
    assert_eq!(
        decoder(octets, Some("windows-1252"), false),
        ("café – 10 €".into(), None)
    );
    assert_eq!(decoder(b"caf\xe9", Some("ISO-8859-1"), false), ("café".into(), None));
    // Annoncé par la page elle-même.
    let page = b"<html><head><meta charset=\"iso-8859-1\"></head><body>\xe9t\xe9</body></html>";
    assert!(decoder(page, None, true).0.contains("été"));
    let ancienne = b"<meta http-equiv=\"Content-Type\" content=\"text/html; charset=windows-1252\">\x93ok\x94";
    assert!(decoder(ancienne, None, true).0.contains("“ok”"));
    // UTF-8 par défaut ; un octet faux remplacé, jamais une erreur.
    assert_eq!(decoder("été".as_bytes(), None, true), ("été".into(), None));
    assert_eq!(decoder(b"a\xffb", None, false).0, "a\u{fffd}b");
    // Une vieille page qui n'annonce rien : comme un navigateur, windows-1252. Pas une page en UTF-8 à l'octet abîmé.
    let muette = b"<body>L'\xe9t\xe9 \xe0 No\xebl</body>";
    assert!(decoder(muette, None, true).0.contains("L'été à Noël"));
    let abimee = ["<body>L'été à Noël ".as_bytes(), b"\xff</body>"].concat();
    assert!(decoder(&abimee, None, true).0.contains("L'été à Noël \u{fffd}"));
    // L'euro et « œ » d'ISO-8859-15.
    assert_eq!(
        decoder(b"\xa4 \xbduvre \xe9", Some("iso-8859-15"), true),
        ("€ œuvre é".into(), None)
    );
    // UTF-16, dit par l'en-tête ou par ses premiers octets, qui passent avant ce qui est annoncé.
    let petit: Vec<u8> = "\u{feff}Été 🎬".encode_utf16().flat_map(u16::to_le_bytes).collect();
    let grand: Vec<u8> = "Été 🎬".encode_utf16().flat_map(u16::to_be_bytes).collect();
    assert_eq!(decoder(&petit, None, true), ("Été 🎬".into(), None));
    assert_eq!(decoder(&petit, Some("iso-8859-1"), true), ("Été 🎬".into(), None));
    assert_eq!(decoder(&grand, Some("utf-16be"), true), ("Été 🎬".into(), None));
    // Un jeu inconnu est lu comme de l'UTF-8, et dit.
    assert_eq!(
        decoder(b"abc", Some("klingon"), false),
        ("abc".into(), Some("klingon".into()))
    );
}

#[test]
fn les_vieilles_pages_sont_lues_dans_toutes_les_ecritures_des_navigateurs() {
    // (nom annoncé, octets, texte) : japonais, chinois, coréen, cyrillique, grec, hébreu, thaï, turc.
    let pages: [(&str, &[u8], &str); 11] = [
        ("Shift_JIS", b"\x93\xfa\x96\x7b\x8c\xea", "日本語"),
        ("euc-jp", b"\xc6\xfc\xcb\xdc\xb8\xec", "日本語"),
        ("iso-2022-jp", b"\x1b$BF|K\\8l\x1b(B", "日本語"),
        ("gb2312", b"\xd6\xd0\xce\xc4", "中文"),
        ("big5", b"\xa4\xa4\xa4\xe5", "中文"),
        ("euc-kr", b"\xc7\xd1\xb1\xdb", "한글"),
        ("windows-1251", b"\xcf\xf0\xe8\xe2\xe5\xf2", "Привет"),
        ("koi8-r", b"\xf0\xd2\xc9\xd7\xc5\xd4", "Привет"),
        ("iso-8859-7", b"\xe1\xe2\xe3", "αβγ"),
        ("windows-874", b"\xe4\xb7\xc2", "ไทย"),
        ("iso-8859-9", b"\xfe\xfd", "şı"),
    ];
    for (nom, octets, texte) in pages {
        // Dit par l'en-tête, puis par la page elle-même.
        assert_eq!(decoder(octets, Some(nom), false), (texte.into(), None), "{nom}");
        let page = [format!("<meta charset={nom}><p>").as_bytes(), octets].concat();
        let (lu, inconnu) = decoder(&page, None, true);
        assert!(lu.ends_with(texte) && inconnu.is_none(), "{nom} : {lu}");
    }
    // Un en-tête qui ne veut rien dire laisse parler la page, comme dans un navigateur.
    let page = b"<meta charset=windows-1251>\xcf\xf0";
    assert!(decoder(page, Some("klingon"), true).0.ends_with("Пр"));
    // Une page lisible octet par octet qui se dit en UTF-16 ne l'est pas.
    let fausse = "<meta charset=utf-16><p>été</p>".as_bytes();
    assert!(decoder(fausse, None, true).0.contains("été"));
    // La marque UTF-8 du début ne reste pas dans le texte.
    assert_eq!(decoder(b"\xef\xbb\xbfa", Some("koi8-r"), false), ("a".into(), None));
}
