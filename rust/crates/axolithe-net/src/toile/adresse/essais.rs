#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "des essais : un échec fait tomber l'essai"
)]

use super::*;

fn ip(texte: &str) -> IpAddr {
    texte.parse().expect("ip")
}

fn refus(adresse: &str) -> Option<Refus> {
    verifier(&Url::parse(adresse).expect(adresse), &[]).err()
}

#[test]
fn les_adresses_de_cet_ordinateur_et_de_la_maison_sont_interdites() {
    for texte in [
        "127.0.0.1",
        "127.255.255.254",
        "10.0.0.1",
        "10.255.255.255",
        "172.16.0.0",
        "172.31.255.255",
        "192.168.0.1",
        "192.168.255.255",
        "169.254.169.254",
        "100.64.0.1",
        "100.127.255.255",
        "0.0.0.0",
        "0.1.2.3",
        "255.255.255.255",
        "224.0.0.1",
        "198.18.0.1",
        "240.0.0.1",
        "192.0.0.8",
        "::1",
        "::",
        "fc00::1",
        "fd12:3456::1",
        "fe80::1",
        "fec0::1",
        "ff02::1",
        "::ffff:127.0.0.1",
        "::ffff:192.168.1.1",
        "::127.0.0.1",
        "64:ff9b::7f00:1",
        "64:ff9b::a00:1",
        "2002:7f00:1::",
        "2002:c0a8:101::1",
        "2001:db8::1",
    ] {
        assert!(ip_interdite(ip(texte)), "{texte} devrait être interdite");
    }
}

#[test]
fn les_adresses_d_internet_sont_permises_jusqu_aux_bords_des_plages() {
    for texte in [
        "8.8.8.8",
        "1.1.1.1",
        "172.15.255.255",
        "172.32.0.1",
        "100.63.255.255",
        "100.128.0.1",
        "169.253.255.255",
        "192.0.1.1",
        "198.17.255.255",
        "198.20.0.1",
        "11.0.0.1",
        "2606:4700::1111",
        "2a00:1450:4007::200e",
        "::ffff:8.8.8.8",
        "64:ff9b::808:808",
        "2002:808:808::1",
    ] {
        assert!(!ip_interdite(ip(texte)), "{texte} devrait être permise");
    }
}

#[test]
fn seuls_http_et_https_sans_identifiants_vers_un_nom_public_passent() {
    for adresse in [
        "https://example.com/",
        "http://example.com/page?q=1#haut",
        "https://docs.rs/reqwest/latest/reqwest/",
        "http://8.8.8.8/",
        "https://[2606:4700::1111]/",
        "https://site.test:8443/a",
    ] {
        assert_eq!(refus(adresse), None, "{adresse}");
    }
    for (adresse, attendu) in [
        ("file:///C:/Windows/win.ini", Refus::Protocole("file".into())),
        ("ftp://example.com/", Refus::Protocole("ftp".into())),
        ("data:text/plain,bonjour", Refus::Protocole("data".into())),
        ("javascript:alert(1)", Refus::Protocole("javascript".into())),
        ("ws://example.com/", Refus::Protocole("ws".into())),
        ("https://moi:secret@example.com/", Refus::Identifiants),
        ("https://moi@example.com/", Refus::Identifiants),
        ("http://localhost:8797/api", Refus::NomLocal("localhost".into())),
        ("http://localhost./", Refus::NomLocal("localhost".into())),
        ("http://LOCALHOST/", Refus::NomLocal("localhost".into())),
        (
            "http://axolithe.localhost/",
            Refus::NomLocal("axolithe.localhost".into()),
        ),
        ("http://intranet/", Refus::NomLocal("intranet".into())),
        ("http://imprimante.local/", Refus::NomLocal("imprimante.local".into())),
        ("http://nas.home.arpa/", Refus::NomLocal("nas.home.arpa".into())),
        ("http://box.lan/", Refus::NomLocal("box.lan".into())),
        ("http://service.internal/", Refus::NomLocal("service.internal".into())),
        ("http://127.0.0.1:8797/", Refus::AdresseLocale(ip("127.0.0.1"))),
        // Les écritures détournées d'une adresse IP sont lues comme le ferait un navigateur.
        ("http://127.1/", Refus::AdresseLocale(ip("127.0.0.1"))),
        ("http://0x7f000001/", Refus::AdresseLocale(ip("127.0.0.1"))),
        ("http://2130706433/", Refus::AdresseLocale(ip("127.0.0.1"))),
        ("http://0/", Refus::AdresseLocale(ip("0.0.0.0"))),
        ("http://192.168.1.1/admin", Refus::AdresseLocale(ip("192.168.1.1"))),
        ("http://10.1.2.3/", Refus::AdresseLocale(ip("10.1.2.3"))),
        ("http://172.16.0.1/", Refus::AdresseLocale(ip("172.16.0.1"))),
        ("http://100.64.0.1/", Refus::AdresseLocale(ip("100.64.0.1"))),
        (
            "http://169.254.169.254/latest/meta-data/",
            Refus::AdresseLocale(ip("169.254.169.254")),
        ),
        ("http://[::1]:8797/", Refus::AdresseLocale(ip("::1"))),
        (
            "http://[::ffff:127.0.0.1]/",
            Refus::AdresseLocale(ip("::ffff:127.0.0.1")),
        ),
        ("http://[fd00::1]/", Refus::AdresseLocale(ip("fd00::1"))),
        ("http://[fe80::1]/", Refus::AdresseLocale(ip("fe80::1"))),
        ("http://[64:ff9b::7f00:1]/", Refus::AdresseLocale(ip("64:ff9b::7f00:1"))),
        ("http://[2002:7f00:1::]/", Refus::AdresseLocale(ip("2002:7f00:1::"))),
    ] {
        assert_eq!(refus(adresse), Some(attendu), "{adresse}");
    }
}

#[test]
fn le_faux_internet_des_essais_ne_permet_que_ses_adresses() {
    let local = Url::parse("http://127.0.0.1:9/").unwrap();
    assert_eq!(verifier(&local, &[ip("127.0.0.1")]), Ok(()));
    let autre = Url::parse("http://127.0.0.2:9/").unwrap();
    assert_eq!(
        verifier(&autre, &[ip("127.0.0.1")]),
        Err(Refus::AdresseLocale(ip("127.0.0.2")))
    );
    // Un nom local reste refusé, même avec le faux Internet.
    let nom = Url::parse("http://localhost:9/").unwrap();
    assert_eq!(
        verifier(&nom, &[ip("127.0.0.1")]),
        Err(Refus::NomLocal("localhost".into()))
    );
}

#[test]
fn le_modele_lit_pourquoi_l_adresse_est_refusee() {
    assert_eq!(
        refus("file:///etc/passwd").unwrap().pour_le_modele(),
        "URL must use http:// or https://"
    );
    assert_eq!(
        refus("https://a:b@example.com").unwrap().pour_le_modele(),
        "URL must not include credentials"
    );
    assert_eq!(
        refus("http://192.168.1.1/").unwrap().pour_le_modele(),
        "Refused: this address is on this computer or its local network (192.168.1.1). Only public web addresses can be fetched."
    );
    assert_eq!(
        refus("http://nas.local/").unwrap().pour_le_modele(),
        "Refused: nas.local is a name of this computer or its local network. Only public web addresses can be fetched."
    );
}
