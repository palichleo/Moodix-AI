//! Un appel d'outil que le modèle écrit en texte au lieu de le faire (`callAt`, `CALL_WRITTEN`,
//! `ANY_CALL_WRITTEN` de public/transcript.mjs) : coupé de sa réponse, jamais montré ; lisible, il se fait comme les
//! autres (`lecture`), sinon le modèle le refait (axolithe-boucle, `conduite/manque.rs`). Un appel cité en exemple dans
//! du code (un bloc ``` ou ~~~, ou entre accents graves) n'en est pas un : coupé là, l'exemple partait, et toute la
//! fin de la réponse avec lui.
//!
//! Les positions sont des octets du texte (l'ancien code comptait en unités UTF-16 : même coupe, autre compte).

mod lecture;

use std::sync::OnceLock;

use regex::Regex;

pub use lecture::{appels_ecrits, noms_offerts, outil_nomme, suite_refusee};

/// Ce qui est sans erreur possible un appel écrit en texte (outils offerts : une réponse peut citer les balises).
/// `\s` de JavaScript, écrit par sa liste (`motifs::ESPACES`).
fn appel_en_texte() -> &'static Regex {
    static MOTIF: OnceLock<Regex> = OnceLock::new();
    motif(
        &MOTIF,
        &format!(
            r"<tool_call>[{0}]*(?:<function=|\{{)|(?:^|\n)<function=[A-Za-z0-9_]+>|\[TOOL_CALLS\](?:[A-Za-z0-9_]|[{0}]*\[?[{0}]*\{{)",
            crate::motifs::ESPACES
        ),
    )
}

/// Sans outil offert : l'une ou l'autre balise (`ANY_CALL_WRITTEN`).
fn toute_balise() -> &'static Regex {
    static MOTIF: OnceLock<Regex> = OnceLock::new();
    motif(&MOTIF, r"<tool_call>|<function=|\[TOOL_CALLS\]")
}

fn cloture() -> &'static Regex {
    static MOTIF: OnceLock<Regex> = OnceLock::new();
    motif(&MOTIF, r"^ {0,3}(`{3,}|~{3,})")
}

fn accents() -> &'static Regex {
    static MOTIF: OnceLock<Regex> = OnceLock::new();
    motif(&MOTIF, "`+")
}

// Des motifs écrits ici, jamais venus de l'extérieur : l'essai `chaque_motif_se_compile` les compile.
#[allow(clippy::expect_used, reason = "motifs constants, compilés par un essai")]
fn motif<'a>(cellule: &'a OnceLock<Regex>, source: &str) -> &'a Regex {
    cellule.get_or_init(|| Regex::new(source).expect("motif constant"))
}

/// Ce qu'on cherche : un appel sûr (les outils offerts, par leur nom), ou toute balise (aucun outil offert).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Recherche<'a> {
    AppelSur(&'a [String]),
    TouteBalise,
}

/// Où commence un appel écrit en texte (`None` : aucun), hors du code de la réponse. `ouvert` : la réponse arrive
/// encore, des accents graves pas encore refermés sont du code (leur fin est à venir) ; une fois écrite, ils sont
/// lus comme Markdown les lit, comme du texte.
pub fn appel_ecrit_a(texte: &str, recherche: Recherche, ouvert: bool) -> Option<usize> {
    let (motif, noms) = match recherche {
        Recherche::AppelSur(noms) => (appel_en_texte(), noms),
        Recherche::TouteBalise => (toute_balise(), &[][..]),
    };
    let mut trouves: Vec<usize> = motif.find_iter(texte).map(|trouve| trouve.start()).collect();
    trouves.extend(nommes(texte, noms));
    if trouves.is_empty() {
        return None;
    }
    trouves.sort_unstable();
    let code = zones_de_code(texte, ouvert);
    trouves.into_iter().find(|trouve| {
        // (`(?:^|\n)` prend la fin de ligne d'avant : l'appel commence après elle.)
        let a = trouve + usize::from(texte[*trouve..].starts_with('\n'));
        !code.iter().any(|(de, a_)| a >= *de && a < *a_)
    })
}

/// Le nom d'un outil offert suivi aussitôt de ses arguments, `read{"…` ou `read[ARGS]{"…` : ce qui reste d'un appel de
/// Mistral quand le moteur en a retiré les marques.
fn nommes<'a>(texte: &'a str, noms: &'a [String]) -> impl Iterator<Item = usize> + 'a {
    texte.match_indices("{\"").filter_map(move |(accolade, _)| {
        let avant = &texte[..accolade];
        let avant = avant.strip_suffix("[ARGS]").unwrap_or(avant);
        noms.iter().find_map(|nom| {
            let mots = avant.strip_suffix(nom.as_str())?;
            // Entier : ni la fin d'un autre mot, ni celle d'un chemin.
            let colle = |c: char| c.is_alphanumeric() || "_-./\\".contains(c);
            (!mots.ends_with(colle)).then_some(mots.len())
        })
    })
}

/// Une réponse gardée sans l'appel que le modèle a écrit en texte (`spokenText`).
pub fn texte_dit(contenu: &str) -> &str {
    match appel_ecrit_a(contenu, Recherche::AppelSur(&[]), false) {
        Some(coupe) => contenu[..coupe].trim_end(),
        None => contenu.trim_end(),
    }
}

/// Les zones de code du texte : ses blocs clôturés, puis ce qui est entre accents graves hors d'eux.
fn zones_de_code(texte: &str, ouvert: bool) -> Vec<(usize, usize)> {
    let mut zones = Vec::new();
    let mut simples = Vec::new();
    let mut decalage = 0;
    let mut cloture_ouverte: Option<String> = None;
    let mut debut = 0;
    let mut debut_simple = 0;
    for ligne in texte.split('\n') {
        let fin = decalage + ligne.len() + 1;
        let marque = cloture().captures(ligne);
        if let Some(ouverte) = &cloture_ouverte {
            // Fermée par une ligne de la même marque, aussi longue ou plus, et rien d'autre.
            if let Some(marque) = &marque {
                let signe = &marque[1];
                let tout = marque.get(0).map_or(0, |m| m.end());
                if signe.starts_with(&ouverte[..1]) && signe.len() >= ouverte.len() && ligne[tout..].trim().is_empty() {
                    zones.push((debut, fin));
                    cloture_ouverte = None;
                    debut_simple = fin;
                }
            }
        } else if let Some(marque) = &marque {
            let signe = &marque[1];
            let tout = marque.get(0).map_or(0, |m| m.end());
            if !(signe.starts_with('`') && ligne[tout..].contains('`')) {
                cloture_ouverte = Some(signe.to_string());
                debut = decalage;
                simples.push((debut_simple, decalage));
            }
        }
        decalage = fin;
    }
    // Un bloc jamais fermé va jusqu'à la fin, comme Markdown le montre.
    if cloture_ouverte.is_some() {
        zones.push((debut, texte.len() + 1));
    } else {
        simples.push((debut_simple, texte.len()));
    }
    for (de, a) in simples {
        let morceau = texte.get(de..a.min(texte.len())).unwrap_or("");
        let suites: Vec<(usize, usize)> = accents().find_iter(morceau).map(|m| (m.start(), m.len())).collect();
        let mut rang = 0;
        while rang < suites.len() {
            let (position, longueur) = suites[rang];
            let fermee = suites
                .iter()
                .enumerate()
                .skip(rang + 1)
                .find(|(_, (_, autre))| *autre == longueur);
            if let Some((autre_rang, (autre_position, _))) = fermee {
                zones.push((de + position, de + autre_position + longueur));
                rang = autre_rang + 1;
            } else if ouvert {
                zones.push((de + position, a + 1));
                break;
            } else {
                rang += 1;
            }
        }
    }
    zones
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn chaque_motif_se_compile() {
        let _ = (appel_en_texte(), toute_balise(), cloture(), accents());
    }

    #[test]
    fn un_appel_ecrit_est_trouve_hors_du_code() {
        let texte = "Voici.\n<tool_call>\n{\"name\": \"create_image\"}";
        assert_eq!(appel_ecrit_a(texte, Recherche::AppelSur(&[]), false), Some(7));
        assert_eq!(texte_dit(texte), "Voici.");
        // Une balise citée seule, outils offerts : ce n'est pas un appel sûr.
        assert_eq!(
            appel_ecrit_a("La balise <tool_call> sert à…", Recherche::AppelSur(&[]), false),
            None
        );
        assert_eq!(
            appel_ecrit_a("La balise <tool_call> sert à…", Recherche::TouteBalise, false),
            Some(10)
        );
        // `(?:^|\n)<function=…>` : la coupe est à la fin de ligne, comme `match.index` de l'ancien code.
        assert_eq!(
            appel_ecrit_a("Bon.\n<function=create_image>", Recherche::AppelSur(&[]), false),
            Some(4)
        );
    }

    #[test]
    fn la_forme_de_mistral_est_trouvee_hors_du_code() {
        let noms = ["read".to_string(), "edit".to_string()];
        let ou = |texte: &str| appel_ecrit_a(texte, Recherche::AppelSur(&noms), false);
        for appel in [
            r#"[TOOL_CALLS]read[ARGS]{"path": "a.txt"}"#,
            r#"[TOOL_CALLS] [{"name": "read"}]"#,
            r#"read[ARGS]{"path": "a.txt"}"#,
            r#"read{"path": "a.txt"}"#,
        ] {
            assert_eq!(ou(&format!("Voyons. {appel}")), Some(8), "{appel}");
            // En exemple, dans du code : la réponse reste entière.
            for exemple in [
                format!("Ainsi :\n```\n{appel}\n```\nVoilà."),
                format!("Écrivez `{appel}`."),
            ] {
                assert_eq!(ou(&exemple), None, "{exemple}");
            }
        }
        // La marque citée, un autre mot, un chemin, un outil qui n'est pas offert : du texte.
        for texte in [
            "La marque [TOOL_CALLS] annonce un appel.",
            r#"spread{"a": 1}"#,
            r#"/api/read{"a": 1}"#,
            r#"write{"a": 1}"#,
            "read {\"a\": 1}",
        ] {
            assert_eq!(ou(texte), None, "{texte}");
        }
        assert_eq!(texte_dit("Bon.\n[TOOL_CALLS]read[ARGS]{}"), "Bon.");
    }

    #[test]
    fn un_exemple_dans_du_code_n_est_pas_coupe() {
        let bloc = "Exemple :\n```\n<tool_call>\n{\"a\": 1}\n```\nFin.";
        assert_eq!(appel_ecrit_a(bloc, Recherche::AppelSur(&[]), false), None);
        let ligne = "Écris `<tool_call>{` pour appeler.";
        assert_eq!(appel_ecrit_a(ligne, Recherche::AppelSur(&[]), false), None);
        // Des accents graves pas encore refermés : du code pendant que la réponse arrive, du texte une fois écrite.
        let ouvert = "Écris `<tool_call>{";
        assert_eq!(appel_ecrit_a(ouvert, Recherche::AppelSur(&[]), true), None);
        // (En octets : « É » en compte deux ; l'ancien code disait 7, en unités UTF-16.)
        assert_eq!(appel_ecrit_a(ouvert, Recherche::AppelSur(&[]), false), Some(8));
        // Un bloc jamais fermé va jusqu'à la fin.
        assert_eq!(
            appel_ecrit_a("```\n<tool_call>{", Recherche::AppelSur(&[]), false),
            None
        );
        // Une clôture d'accents graves qui en contient d'autres sur sa ligne n'ouvre pas de bloc.
        assert_eq!(
            appel_ecrit_a("```a`\n<tool_call>{", Recherche::AppelSur(&[]), false),
            Some(6)
        );
    }
}
