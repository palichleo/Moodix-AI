//! Un appel d'outil que le modèle écrit en texte au lieu de le faire (`callAt`, `CALL_WRITTEN`,
//! `ANY_CALL_WRITTEN` de public/transcript.mjs) : coupé de sa réponse, jamais montré. Un appel cité en exemple dans
//! du code (un bloc ``` ou ~~~, ou entre accents graves) n'en est pas un : coupé là, l'exemple partait, et toute la
//! fin de la réponse avec lui.
//!
//! Les positions sont des octets du texte (l'ancien code comptait en unités UTF-16 : même coupe, autre compte).

use std::sync::OnceLock;

use regex::Regex;

/// Ce qui est sans erreur possible un appel écrit en texte (outils offerts : une réponse peut citer les balises).
/// `\s` de JavaScript, écrit par sa liste (`moodix_agent::motifs::ESPACES`).
fn appel_en_texte() -> &'static Regex {
    static MOTIF: OnceLock<Regex> = OnceLock::new();
    motif(
        &MOTIF,
        &format!(
            r"<tool_call>[{}]*(?:<function=|\{{)|(?:^|\n)<function=[A-Za-z0-9_]+>",
            moodix_agent::motifs::ESPACES
        ),
    )
}

/// Sans outil offert : l'une ou l'autre balise (`ANY_CALL_WRITTEN`).
fn toute_balise() -> &'static Regex {
    static MOTIF: OnceLock<Regex> = OnceLock::new();
    motif(&MOTIF, "<tool_call>|<function=")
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

/// Ce qu'on cherche : un appel sûr (outils offerts), ou toute balise (aucun outil offert).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Recherche {
    AppelSur,
    TouteBalise,
}

/// Où commence un appel écrit en texte (`None` : aucun), hors du code de la réponse. `ouvert` : la réponse arrive
/// encore, des accents graves pas encore refermés sont du code (leur fin est à venir) ; une fois écrite, ils sont
/// lus comme Markdown les lit, comme du texte.
pub fn appel_ecrit_a(texte: &str, recherche: Recherche, ouvert: bool) -> Option<usize> {
    let code = zones_de_code(texte, ouvert);
    let motif = match recherche {
        Recherche::AppelSur => appel_en_texte(),
        Recherche::TouteBalise => toute_balise(),
    };
    for trouve in motif.find_iter(texte) {
        // (`(?:^|\n)` prend la fin de ligne d'avant : l'appel commence après elle.)
        let a = trouve.start() + usize::from(trouve.as_str().starts_with('\n'));
        if !code.iter().any(|(de, a_)| a >= *de && a < *a_) {
            return Some(trouve.start());
        }
    }
    None
}

/// Une réponse gardée sans l'appel que le modèle a écrit en texte (`spokenText`).
pub fn texte_dit(contenu: &str) -> &str {
    match appel_ecrit_a(contenu, Recherche::AppelSur, false) {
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
        assert_eq!(appel_ecrit_a(texte, Recherche::AppelSur, false), Some(7));
        assert_eq!(texte_dit(texte), "Voici.");
        // Une balise citée seule, outils offerts : ce n'est pas un appel sûr.
        assert_eq!(
            appel_ecrit_a("La balise <tool_call> sert à…", Recherche::AppelSur, false),
            None
        );
        assert_eq!(
            appel_ecrit_a("La balise <tool_call> sert à…", Recherche::TouteBalise, false),
            Some(10)
        );
        // `(?:^|\n)<function=…>` : la coupe est à la fin de ligne, comme `match.index` de l'ancien code.
        assert_eq!(
            appel_ecrit_a("Bon.\n<function=create_image>", Recherche::AppelSur, false),
            Some(4)
        );
    }

    #[test]
    fn un_exemple_dans_du_code_n_est_pas_coupe() {
        let bloc = "Exemple :\n```\n<tool_call>\n{\"a\": 1}\n```\nFin.";
        assert_eq!(appel_ecrit_a(bloc, Recherche::AppelSur, false), None);
        let ligne = "Écris `<tool_call>{` pour appeler.";
        assert_eq!(appel_ecrit_a(ligne, Recherche::AppelSur, false), None);
        // Des accents graves pas encore refermés : du code pendant que la réponse arrive, du texte une fois écrite.
        let ouvert = "Écris `<tool_call>{";
        assert_eq!(appel_ecrit_a(ouvert, Recherche::AppelSur, true), None);
        // (En octets : « É » en compte deux ; l'ancien code disait 7, en unités UTF-16.)
        assert_eq!(appel_ecrit_a(ouvert, Recherche::AppelSur, false), Some(8));
        // Un bloc jamais fermé va jusqu'à la fin.
        assert_eq!(appel_ecrit_a("```\n<tool_call>{", Recherche::AppelSur, false), None);
        // Une clôture d'accents graves qui en contient d'autres sur sa ligne n'ouvre pas de bloc.
        assert_eq!(
            appel_ecrit_a("```a`\n<tool_call>{", Recherche::AppelSur, false),
            Some(6)
        );
    }
}
