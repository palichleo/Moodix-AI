//! Ce que le programme compte lui-même dans les réponses d'une lecture : un modèle additionne mal cinquante montants, et relit
//! tout pour vérifier. Une colonne de nombres donne leur somme ; une colonne de mots, combien de fichiers portent chacun, et la
//! somme des nombres de ceux-là. Rien ici ne sait ce que les colonnes veulent dire.

use std::collections::HashMap;

use axolithe_store::lectures::{Fichier, cles, ecrite};
use serde_json::Value;

use super::{NOMBRE, cite, court, nu};

/// Les mots qu'une colonne cite, les plus fréquents d'abord ; et ceux dont les nombres sont additionnés à part.
const MOTS: usize = 12;
const MOTS_ADDITIONNES: usize = 4;

/// Ce qui peut entourer un nombre sans que ce soit une phrase : « 2 642,75 € », « EUR 149.00 », « -30 % ».
const AUTOUR: usize = 4;

/// Le nombre que dit cette valeur : un nombre, ou un texte qui n'est rien d'autre, tel que le fichier l'écrit.
fn nombre(valeur: &Value) -> Option<f64> {
    let texte = match valeur {
        Value::String(texte) => texte,
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_) => return valeur.as_f64(),
    };
    let trouve = NOMBRE.as_ref()?.find(texte)?;
    let autour = [&texte[..trouve.start()], &texte[trouve.end()..]].concat();
    let reste: Vec<char> = autour.chars().filter(|signe| !signe.is_whitespace()).collect();
    if reste.len() > AUTOUR || reste.iter().any(char::is_ascii_digit) {
        return None;
    }
    let lu: f64 = court(trouve.as_str()).parse().ok()?;
    let negatif = texte[..trouve.start()].trim_end().ends_with(['-', '−']);
    Some(if negatif { -lu } else { lu })
}

/// Des nombres et leur somme, avec autant de décimales que le plus précis d'entre eux.
fn somme(nombres: &[f64]) -> String {
    let decimales = |nombre: &f64| nombre.to_string().split_once('.').map_or(0, |(_, fin)| fin.len());
    let precision = nombres.iter().map(decimales).max().unwrap_or(0).min(6);
    let total: f64 = nombres.iter().sum();
    format!("{} numbers, sum {total:.precision$}", nombres.len())
}

/// Chaque mot d'une colonne et les fichiers qui le portent, sans égard aux majuscules ni aux accents, le plus fréquent d'abord.
/// Rien quand presque chaque fichier a le sien (un nom, une date) : il n'y a rien à compter.
fn mots(valeurs: &[&Value]) -> Vec<(String, Vec<usize>)> {
    let mut rangs: HashMap<String, usize> = HashMap::new();
    let mut mots: Vec<(String, Vec<usize>)> = Vec::new();
    for (fichier, valeur) in valeurs.iter().enumerate() {
        if !matches!(valeur, Value::String(_) | Value::Bool(_)) {
            continue;
        }
        let dit = cite(&ecrite(valeur));
        let rang = *rangs.entry(nu(&dit)).or_insert(mots.len());
        match mots.get_mut(rang) {
            Some((_, siens)) => siens.push(fichier),
            None => mots.push((dit, vec![fichier])),
        }
    }
    let portes: usize = mots.iter().map(|(_, siens)| siens.len()).sum();
    if mots.len() * 2 > portes {
        return Vec::new();
    }
    mots.sort_by_key(|(_, siens)| std::cmp::Reverse(siens.len()));
    mots
}

/// Les comptes de `lus`, une ligne chacun ; vide quand rien ne se compte.
pub(super) fn dire(colonnes: &[String], lus: &[&Fichier]) -> String {
    if colonnes.is_empty() {
        return String::new();
    }
    let colonnes: Vec<(&str, Vec<&Value>)> = cles(colonnes)
        .into_iter()
        .enumerate()
        .map(|(rang, nom)| {
            (
                nom,
                lus.iter()
                    .map(|un| un.valeurs.get(rang).unwrap_or(&Value::Null))
                    .collect(),
            )
        })
        .collect();
    let nombres = |valeurs: &[&Value]| -> Vec<f64> { valeurs.iter().filter_map(|valeur| nombre(valeur)).collect() };
    let (mut lignes, mut de_nombres, mut de_mots) = (Vec::new(), Vec::new(), Vec::new());
    for (nom, valeurs) in &colonnes {
        let siens = nombres(valeurs);
        let dites = valeurs.iter().filter(|valeur| !valeur.is_null()).count();
        if siens.len() > 1 && siens.len() * 2 >= dites {
            lignes.push(format!("{nom}: {}", somme(&siens)));
            de_nombres.push((nom, valeurs));
            continue;
        }
        let mots = mots(valeurs);
        if mots.is_empty() {
            continue;
        }
        let cites: Vec<String> = mots
            .iter()
            .take(MOTS)
            .map(|(mot, siens)| format!("{mot} {}", siens.len()))
            .collect();
        let reste = match mots.len().saturating_sub(MOTS) {
            0 => String::new(),
            reste => format!(", {reste} other values"),
        };
        lignes.push(format!("{nom}: {}{reste}", cites.join(", ")));
        de_mots.push((nom, mots));
    }
    for (mot_de, mots) in &de_mots {
        for (nombre_de, valeurs) in &de_nombres {
            for (mot, siens) in mots.iter().take(MOTS_ADDITIONNES) {
                let siens: Vec<&Value> = siens
                    .iter()
                    .filter_map(|fichier| valeurs.get(*fichier).copied())
                    .collect();
                let siens = nombres(&siens);
                if !siens.is_empty() {
                    lignes.push(format!("{nombre_de} where {mot_de} is {mot}: {}", somme(&siens)));
                }
            }
        }
    }
    if lignes.is_empty() {
        return String::new();
    }
    format!(
        "\nCounted by the program, exact, no need to count or add again:\n- {}",
        lignes.join("\n- ")
    )
}

#[cfg(test)]
mod essais {
    use serde_json::json;

    use super::*;

    fn dits(colonnes: &[&str], valeurs: &[&[Value]]) -> String {
        let fichiers: Vec<Fichier> = valeurs
            .iter()
            .enumerate()
            .map(|(rang, valeurs)| Fichier {
                valeurs: valeurs.to_vec(),
                ..Fichier::nouveau(rang as u32, format!("{rang}.txt"), None)
            })
            .collect();
        let colonnes: Vec<String> = colonnes.iter().map(ToString::to_string).collect();
        dire(&colonnes, &fichiers.iter().collect::<Vec<_>>())
    }

    #[test]
    fn les_montants_s_additionnent_en_tout_et_pour_chaque_sorte() {
        let dit = dits(
            &["sorte", "total"],
            &[
                &[json!("Facture"), json!(2642.75)],
                &[json!("facture"), json!(0.1)],
                &[json!("FACTURÉ"), json!(0.2)],
                &[json!("devis"), json!(100)],
                &[json!("devis"), json!(null)],
                &[json!(null), json!(null)],
            ],
        );
        let lignes: Vec<&str> = dit.lines().skip(2).collect();
        assert_eq!(
            lignes,
            [
                "- sorte: Facture 3, devis 2",
                "- total: 4 numbers, sum 2743.05",
                "- total where sorte is Facture: 3 numbers, sum 2643.05",
                "- total where sorte is devis: 1 numbers, sum 100",
            ]
        );
    }

    #[test]
    fn un_montant_se_lit_comme_le_fichier_l_ecrit() {
        for (ecrit, lu) in [
            (json!("2 642,75 €"), Some(2642.75)),
            (json!("1.284,50"), Some(1284.5)),
            (json!("$1,637.97"), Some(1637.97)),
            (json!("EUR 149.00"), Some(149.0)),
            (json!("- 30,00 €"), Some(-30.0)),
            (json!(12.5), Some(12.5)),
            (json!("aucun"), None),
            (json!("12/03/2026"), None),
            (json!("2026-105"), None),
            (json!("30 % de 2 000 €"), None),
            (json!("Total TTC 100 €"), None),
            (json!(null), None),
        ] {
            assert_eq!(nombre(&ecrit), lu, "{ecrit}");
        }
        let dit = dits(
            &["ttc"],
            &[&[json!("2 642,75 €")], &[json!("39,99 €")], &[json!("aucun")]],
        );
        assert!(dit.ends_with("\n- ttc: 2 numbers, sum 2682.74"), "{dit}");
    }

    #[test]
    fn ce_qui_ne_se_compte_pas_ne_dit_rien() {
        // Un nom et une date par fichier, une seule valeur, ou une phrase libre.
        assert_eq!(dits(&["nom"], &[&[json!("a")], &[json!("b")], &[json!("c")]]), "");
        assert_eq!(dits(&["total"], &[&[json!(3)], &[json!(null)]]), "");
        assert_eq!(dits(&[], &[&[json!("oui")], &[json!("oui")]]), "");
    }

    #[test]
    fn les_mots_rares_sont_seulement_denombres() {
        let mut valeurs: Vec<Vec<Value>> = (0..30)
            .map(|rang| vec![json!(format!("sorte {}", rang % 14))])
            .collect();
        valeurs.push(vec![json!(true)]);
        let valeurs: Vec<&[Value]> = valeurs.iter().map(Vec::as_slice).collect();
        let dit = dits(&["sorte"], &valeurs);
        assert!(dit.contains("sorte 0 3, sorte 1 3, sorte 2 2"), "{dit}");
        assert!(dit.ends_with(", 3 other values"), "{dit}");
    }
}
