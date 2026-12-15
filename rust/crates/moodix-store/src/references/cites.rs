//! Les références que le dernier message de l'utilisateur nomme (« #ref3 », « ref 3 », « la référence 3 »,
//! « les refs 5 et 6 ») : elles restent dans la liste du modèle quand on la range (`catalogue_montre`, `ranger`).
//! La partie « rangement » de lib/cited-resources.mjs ; ce que le modèle lit d'elles vient avec l'agent (étape 6).
//!
//! L'ancien code cherchait par une expression régulière (`LABEL`, avec `listed(4)` et `UNIT`) que la bibliothèque
//! `regex` ne sait pas écrire (elle n'a pas de regard en avant) : elle est refaite ici à la main, pas à pas, avec
//! les mêmes règles (lettres sans casse, `\b` et `\d` de JavaScript, ASCII).

use serde_json::Value;

use crate::js::espace;

fn mot(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// Une limite de mot de JavaScript (`\b`) entre `t[rang - 1]` et `t[rang]`.
fn limite(t: &[char], rang: usize) -> bool {
    let avant = rang > 0 && mot(t[rang - 1]);
    let apres = rang < t.len() && mot(t[rang]);
    avant != apres
}

fn espaces(t: &[char], mut rang: usize) -> usize {
    while rang < t.len() && espace(t[rang]) {
        rang += 1;
    }
    rang
}

/// `texte` (en minuscules ASCII) commence à `rang`, sans casse.
fn lit(t: &[char], rang: usize, texte: &str) -> Option<usize> {
    let mut fin = rang;
    for attendu in texte.chars() {
        let c = *t.get(fin)?;
        if c.to_ascii_lowercase() != attendu {
            return None;
        }
        fin += 1;
    }
    Some(fin)
}

/// `[ée]` sans casse.
fn e_accent(t: &[char], rang: usize) -> Option<usize> {
    matches!(t.get(rang), Some('e' | 'E' | 'é' | 'É')).then_some(rang + 1)
}

/// `(?:n°|#)?` : rendu sans rien lire s'il n'y est pas.
fn marque(t: &[char], rang: usize) -> usize {
    if t.get(rang) == Some(&'#') {
        return rang + 1;
    }
    if matches!(t.get(rang), Some('n' | 'N')) && t.get(rang + 1) == Some(&'°') {
        return rang + 2;
    }
    rang
}

/// `\d{1,4}\b` : le nombre et sa fin. Cinq chiffres ou plus ne sont pas un nombre (aucun retour en arrière ne
/// trouve de limite de mot).
fn nombre(t: &[char], rang: usize) -> Option<(u32, usize)> {
    let mut fin = rang;
    while fin < t.len() && t[fin].is_ascii_digit() {
        fin += 1;
    }
    if fin == rang || fin - rang > 4 || !limite(t, fin) {
        return None;
    }
    let texte: String = t[rang..fin].iter().collect();
    texte.parse().ok().map(|valeur| (valeur, fin))
}

/// `UNIT` : une durée suit (`\s*(?:s|sec|secs|secondes?|seconds?|min|mn|minutes?)\b`).
fn unite(t: &[char], rang: usize) -> bool {
    let debut = espaces(t, rang);
    [
        "s", "sec", "secs", "seconde", "secondes", "second", "seconds", "min", "mn", "minute", "minutes",
    ]
    .iter()
    .any(|unite| lit(t, debut, unite).is_some_and(|fin| limite(t, fin)))
}

/// Ce qui ne peut pas suivre un nombre d'une liste : une durée, un format ou une taille (« 16:9 », « 2 x 3 »), une
/// décimale.
fn suite_refusee(t: &[char], rang: usize) -> bool {
    if unite(t, rang) {
        return true;
    }
    let apres = espaces(t, rang);
    if matches!(t.get(apres), Some(':' | '/' | '×' | '*'))
        && t.get(espaces(t, apres + 1)).is_some_and(char::is_ascii_digit)
    {
        return true;
    }
    if t.get(apres) == Some(&'x') && t.get(espaces(t, apres + 1)).is_some_and(char::is_ascii_digit) {
        return true;
    }
    t.get(rang) == Some(&'.') && t.get(rang + 1).is_some_and(char::is_ascii_digit)
}

/// Un nombre d'une liste (`(?:n°|#)?\s*\d{1,4}\b(?!…)`).
fn nombre_liste(t: &[char], rang: usize) -> Option<(u32, usize)> {
    let debut = espaces(t, marque(t, rang));
    let (valeur, fin) = nombre(t, debut)?;
    (!suite_refusee(t, fin)).then_some((valeur, fin))
}

/// Une suite de la liste : `(?:\s*,\s*N)*\s*(?:,\s*)?(?:et|and|&)\s*N`, la plus longue qui finisse par « et N ».
fn morceau(t: &[char], rang: usize) -> Option<(Vec<u32>, usize)> {
    // Les « , N » d'abord, autant qu'il y en a ; puis on recule tant que « et N » ne suit pas.
    let mut virgules: Vec<(u32, usize)> = Vec::new();
    let mut fin = rang;
    loop {
        let apres = espaces(t, fin);
        if t.get(apres) != Some(&',') {
            break;
        }
        match nombre_liste(t, espaces(t, apres + 1)) {
            Some(trouve) => {
                fin = trouve.1;
                virgules.push(trouve);
            }
            None => break,
        }
    }
    for gardees in (0..=virgules.len()).rev() {
        let depart = if gardees == 0 { rang } else { virgules[gardees - 1].1 };
        let mut a = espaces(t, depart);
        if t.get(a) == Some(&',') {
            a = espaces(t, a + 1);
        }
        let liaison = lit(t, a, "et")
            .or_else(|| lit(t, a, "and"))
            .or_else(|| (t.get(a) == Some(&'&')).then_some(a + 1));
        let Some(liaison) = liaison else {
            continue;
        };
        if let Some((dernier, fin)) = nombre_liste(t, espaces(t, liaison)) {
            let mut nombres: Vec<u32> = virgules[..gardees].iter().map(|(valeur, _)| *valeur).collect();
            nombres.push(dernier);
            return Some((nombres, fin));
        }
    }
    None
}

/// `LABEL` à `rang` : les nombres nommés et la fin de ce qui est lu.
fn etiquette(t: &[char], rang: usize) -> Option<(Vec<u32>, usize)> {
    if !limite(t, rang) {
        return None;
    }
    let mut a = lit(t, rang, "r")?;
    a = e_accent(t, a)?;
    a = lit(t, a, "f")?;
    if let Some(apres) = e_accent(t, a).and_then(|b| lit(t, b, "rence")) {
        a = apres;
    }
    if let Some(apres) = lit(t, a, "s") {
        a = apres;
    }
    let debut = espaces(t, marque(t, espaces(t, a)));
    let (premier, mut fin) = nombre(t, debut)?;
    let mut nombres = vec![premier];
    while let Some((suivants, apres)) = morceau(t, fin) {
        nombres.extend(suivants);
        fin = apres;
    }
    Some((nombres, fin))
}

fn texte_de(message: &Value) -> String {
    match message.get("content") {
        Some(Value::String(texte)) => texte.clone(),
        Some(Value::Array(parties)) => parties
            .iter()
            .map(|partie| partie.get("text").and_then(Value::as_str).unwrap_or_default())
            .collect::<Vec<_>>()
            .join(" "),
        _ => String::new(),
    }
}

/// Ce que l'utilisateur a écrit, et non ce que la page ajoute en son nom pour le modèle (`internal`).
pub(crate) fn ecrit(message: &Value) -> bool {
    message.get("role").and_then(Value::as_str) == Some("user") && !crate::js::vrai(message.get("internal"))
}

/// Les numéros des références que le dernier message écrit par l'utilisateur nomme, chacun une fois, dans
/// l'ordre où ils viennent (`citedNumbers`).
pub fn numeros_cites(messages: &[Value]) -> Vec<i64> {
    let Some(dernier) = messages.iter().rev().find(|message| ecrit(message)) else {
        return Vec::new();
    };
    let t: Vec<char> = texte_de(dernier).chars().collect();
    let mut trouves: Vec<i64> = Vec::new();
    let mut rang = 0;
    while rang < t.len() {
        match etiquette(&t, rang) {
            Some((nombres, fin)) => {
                for nombre in nombres {
                    if !trouves.contains(&i64::from(nombre)) {
                        trouves.push(i64::from(nombre));
                    }
                }
                rang = fin;
            }
            None => rang += 1,
        }
    }
    trouves
}

#[cfg(test)]
mod essais {
    //! tests/cited-resources.mjs (ce qui trouve les numéros) et tests/resources.mjs (`citedNumbers`).
    use super::*;
    use serde_json::json;

    fn cites(texte: &str) -> Vec<i64> {
        numeros_cites(&[json!({ "role": "user", "content": texte })])
    }

    #[test]
    fn une_etiquette_est_trouvee_quelle_que_soit_sa_facon() {
        assert_eq!(
            numeros_cites(&[
                json!({ "role": "user", "content": "anime #ref3 et la ref 12" }),
                json!({ "role": "assistant", "content": "#ref9" }),
            ]),
            vec![3, 12]
        );
        for texte in [
            "anime ref6",
            "anime Ref 6",
            "anime la référence 6",
            "REF#6 stp",
            "la réf n°6",
            "les Références 6",
        ] {
            assert_eq!(cites(texte), vec![6], "{texte}");
        }
        assert_eq!(cites("preference 6"), Vec::<i64>::new());
        assert_eq!(cites("ref 12345"), Vec::<i64>::new());
    }

    #[test]
    fn plusieurs_references_apres_un_mot_sont_toutes_citees() {
        assert_eq!(cites("anime les refs 1 et 2"), vec![1, 2]);
        assert_eq!(cites("références 1, 2 et 3"), vec![1, 2, 3]);
        assert_eq!(cites("refs 1, 2, et 3 puis ref 7"), vec![1, 2, 3, 7]);
        assert_eq!(cites("refs 4 and #5 & n°6"), vec![4, 5, 6]);
        // Un nombre après une virgule seule n'est pas des leurs, ni une durée, un format ou une taille.
        assert_eq!(cites("anime #ref1, 8"), vec![1]);
        assert_eq!(cites("la ref 1 et 8 s"), vec![1]);
        assert_eq!(cites("ref 2 et 16:9"), vec![2]);
        assert_eq!(cites("ref 2 et 3 x 4"), vec![2]);
        assert_eq!(cites("ref 2 et 3.5"), vec![2]);
        assert_eq!(cites("ref 2 et 10 secondes"), vec![2]);
        assert_eq!(cites("ref 1 et 2 et 3, 4 et 5"), vec![1, 2, 3, 4, 5]);
        assert_eq!(cites("ref 1 , et 2"), vec![1, 2]);
        assert_eq!(cites("refs 1,2,3"), vec![1]);
        assert_eq!(cites("ref1et2"), Vec::<i64>::new());
        assert_eq!(cites("laréf 3"), Vec::<i64>::new());
    }

    #[test]
    fn seul_le_dernier_message_ecrit_compte() {
        let messages = [
            json!({ "role": "user", "content": [{ "type": "text", "text": "ref 4" }] }),
            json!({ "role": "user", "internal": true, "content": "#ref9" }),
        ];
        assert_eq!(numeros_cites(&messages), vec![4]);
        assert_eq!(numeros_cites(&[]), Vec::<i64>::new());
    }
}
