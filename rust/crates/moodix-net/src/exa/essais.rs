#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "des essais : un échec fait tomber l'essai"
)]

use super::*;

/// Un texte de résultats comme Exa l'écrit (inventé, à sa forme).
const TEXTE: &str = "Title: Le format AVIF\nURL: https://exemple.test/avif\nPublished: 2026-03-01T00:00:00.000Z\nAuthor: N/A\nHighlights:\nAVIF est un format d'image.\n\n## Encodage\n\nLe navigateur décode.\n\n---\n\nTitle: N/A\nURL: https://autre.test/page\nPublished: N/A\nAuthor: Quelqu'un\nText: Une page sans titre.\n\n---\n\nTitle: Sans adresse\nPublished: N/A";

#[test]
fn les_resultats_d_exa_sont_lus_comme_opencode_les_lit() {
    let lus = resultats(TEXTE);
    assert_eq!(
        lus,
        [
            Resultat {
                adresse: "https://exemple.test/avif".into(),
                titre: Some("Le format AVIF".into()),
                publie: Some("2026-03-01T00:00:00.000Z".into()),
                contenu: Some("AVIF est un format d'image.\n\n## Encodage\n\nLe navigateur décode.".into()),
            },
            Resultat {
                adresse: "https://autre.test/page".into(),
                titre: None,
                publie: None,
                contenu: Some("Une page sans titre.".into()),
            },
        ]
    );
    assert!(resultats("").is_empty());
}

#[test]
fn la_reponse_json_rpc_se_lit_en_json_ou_dans_le_flux_d_evenements() {
    assert_eq!(
        reponse(r#"{"jsonrpc":"2.0","id":1,"result":{"a":1}}"#),
        Some(Ok(json!({"a": 1})))
    );
    // Un flux : une notification d'abord, puis la réponse.
    let flux = "event: message\ndata: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/progress\",\"params\":{}}\n\nevent: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"b\":2}}\n\n";
    assert_eq!(reponse(flux), Some(Ok(json!({"b": 2}))));
    assert_eq!(
        reponse(r#"{"jsonrpc":"2.0","id":1,"error":{"code":-32602,"message":"Invalid params"}}"#),
        Some(Err((-32602, "Invalid params".into())))
    );
    assert_eq!(reponse("<html>Bad gateway</html>"), None);
}

#[test]
fn chaque_refus_d_exa_se_dit_au_modele_avec_le_texte_d_opencode() {
    assert_eq!(
        ErreurRecherche::Limite.pour_le_modele(),
        "Web search rate limited (HTTP 429)"
    );
    assert_eq!(
        ErreurRecherche::Refus(401).pour_le_modele(),
        "Web search authentication failed (HTTP 401)"
    );
    assert_eq!(
        ErreurRecherche::Refus(403).pour_le_modele(),
        "Web search request failed (HTTP 403)"
    );
    assert_eq!(
        ErreurRecherche::Statut(502).pour_le_modele(),
        "Web search request failed (HTTP 502)"
    );
    assert_eq!(
        ErreurRecherche::Service("Free tier limit reached".into()).pour_le_modele(),
        "Web search failed: Free tier limit reached"
    );
    assert_eq!(
        ErreurRecherche::Delai.pour_le_modele(),
        "web_search_exa request timed out"
    );
    assert_eq!(depuis_le_web(ErreurWeb::Statut(429)), ErreurRecherche::Limite);
    assert_eq!(depuis_le_web(ErreurWeb::Statut(403)), ErreurRecherche::Refus(403));
    assert_eq!(depuis_le_web(ErreurWeb::Defi(403)), ErreurRecherche::Refus(403));
}

#[test]
fn une_cle_pourra_s_ajouter_a_l_adresse_sans_rien_refaire() {
    let toile = Toile::pour_essais(&[], &[]).unwrap();
    let exa = Exa::pour_essais(toile, ADRESSE);
    assert_eq!(exa.adresse(), ADRESSE);
    assert_eq!(exa.clone().avec_cle("  ".into()).adresse(), ADRESSE);
    assert_eq!(
        exa.avec_cle("ma-cle".into()).adresse(),
        "https://mcp.exa.ai/mcp?exaApiKey=ma-cle"
    );
}
