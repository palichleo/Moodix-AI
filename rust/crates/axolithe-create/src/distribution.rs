//! La phrase de la Distribution d'une prise de la bobine (lib/distribution.mjs `castArgument`, public/distribution-model.mjs
//! `castSentence` et `withCast`) : les « Toujours » de ceux qu'elle nomme, donnés de la main de l'utilisateur, ajoutés
//! après son prompt sur une ligne à part. Le prompt gardé reste celui qu'il a écrit ; la phrase est à côté
//! (`cast_prompt`).

use axolithe_core::json::espace;
use axolithe_core::{Code, Probleme};
use serde_json::Value;

/// Les membres qu'une prise peut nommer, la longueur d'un nom et d'un « Toujours » (`CAST_LIMITS`).
const PAR_PRISE: usize = 9;
const NOM: usize = 40;
const TOUJOURS: usize = 400;

/// Un texte sur une ligne, ses espaces réunis (`line`) ; `vide` : il peut rester vide.
fn ligne(valeur: Option<&Value>, etiquette: &'static str, plus_long: usize, vide: bool) -> Result<String, Probleme> {
    let texte = match valeur {
        None | Some(Value::Null) => "",
        Some(Value::String(texte)) => texte.as_str(),
        Some(_) => return Err(Probleme::new(Code::DistributionInvalide).avec("etiquette", etiquette)),
    };
    let texte = texte
        .split(espace)
        .filter(|mot| !mot.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    if texte.is_empty() && !vide {
        return Err(Probleme::new(Code::DistributionAEcrire).avec("etiquette", etiquette));
    }
    if axolithe_core::json::longueur(&texte) > plus_long {
        return Err(Probleme::new(Code::DistributionTropLong)
            .avec("etiquette", etiquette)
            .avec("max", plus_long));
    }
    Ok(texte)
}

/// La phrase donnée par la page pour une prise (`castArgument`) : '' pour `null`, refusée en mots sinon.
pub fn phrase_donnee(donnee: &Value) -> Result<String, Probleme> {
    if donnee.is_null() {
        return Ok(String::new());
    }
    let invalide = || Probleme::new(Code::DistributionValeurInvalide);
    let membres = donnee
        .as_array()
        .filter(|m| m.len() <= PAR_PRISE)
        .ok_or_else(invalide)?;
    let mut lus = Vec::new();
    for membre in membres {
        let objet = membre.as_object().ok_or_else(invalide)?;
        let nom = ligne(objet.get("name"), "Distribution, nom", NOM, false)?;
        let toujours = ligne(objet.get("always"), "Distribution, toujours", TOUJOURS, true)?;
        lus.push((nom, toujours));
    }
    Ok(phrase(&lus))
}

/// « Nom: toujours. » pour chacun qui en a un, à la suite (`castSentence`).
pub fn phrase(membres: &[(String, String)]) -> String {
    membres
        .iter()
        .filter(|(_, toujours)| !toujours.trim_matches(espace).is_empty())
        .map(|(nom, toujours)| {
            let ligne = toujours
                .split(espace)
                .filter(|m| !m.is_empty())
                .collect::<Vec<_>>()
                .join(" ");
            let fini = ligne.ends_with(['.', '!', '?', '…']);
            format!("{}: {ligne}{}", nom.trim_matches(espace), if fini { "" } else { "." })
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Le prompt suivi de la phrase de sa distribution, sur une ligne à part ; tel quel quand il n'y a rien, ou quand
/// elle y est déjà (une prise refaite qui l'avait) (`withCast`).
pub fn avec_distribution(prompt: &str, phrase: &str) -> String {
    let dite = phrase.trim_matches(espace);
    if dite.is_empty() {
        return prompt.to_string();
    }
    let texte = prompt.trim_end_matches(espace);
    if texte.ends_with(dite) {
        return texte.to_string();
    }
    if texte.is_empty() {
        dite.to_string()
    } else {
        format!("{texte}\n\n{dite}")
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    #[test]
    fn la_phrase_suit_le_prompt_une_fois() {
        let dite = phrase_donnee(&json!([
            { "name": " Léa ", "always": "cheveux  roux" },
            { "name": "Rex", "always": "" },
            { "name": "Le port", "always": "brume !" },
        ]))
        .unwrap();
        assert_eq!(dite, "Léa: cheveux roux. Le port: brume !");
        assert_eq!(avec_distribution("Un quai ", &dite), format!("Un quai\n\n{dite}"));
        assert_eq!(
            avec_distribution(&format!("Un quai\n\n{dite}"), &dite),
            format!("Un quai\n\n{dite}")
        );
        assert_eq!(avec_distribution("Un quai", ""), "Un quai");
        assert_eq!(phrase_donnee(&Value::Null).unwrap(), "");
    }

    #[test]
    fn une_distribution_mal_faite_est_refusee_en_mots() {
        assert_eq!(
            phrase_donnee(&json!({})).unwrap_err().texte(),
            "Distribution : valeur invalide."
        );
        assert_eq!(
            phrase_donnee(&json!([{ "name": "" }])).unwrap_err().texte(),
            "Distribution, nom : à écrire."
        );
        assert_eq!(
            phrase_donnee(&json!([{ "name": 3 }])).unwrap_err().texte(),
            "Distribution, nom invalide."
        );
        assert_eq!(
            phrase_donnee(&json!([{ "name": "a".repeat(41) }])).unwrap_err().texte(),
            "Distribution, nom : 40 caractères au plus."
        );
    }
}
