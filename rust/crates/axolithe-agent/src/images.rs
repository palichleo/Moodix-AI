//! Combien d'images l'utilisateur demande en un message (lib/images-asked.mjs) : le modèle local ne compte pas,
//! l'application lit le nombre dans ses mots et l'outil d'image en exige autant.

use axolithe_core::{Code, Probleme};
use serde_json::Value;

use crate::film::dernier_demande;
use crate::motif;
use crate::motifs::{remplacer_tout, trouve};

const NOMBRES: [(&str, i64); 12] = [
    ("deux", 2),
    ("trois", 3),
    ("quatre", 4),
    ("cinq", 5),
    ("six", 6),
    ("sept", 7),
    ("huit", 8),
    ("neuf", 9),
    ("dix", 10),
    ("douze", 12),
    ("quinze", 15),
    ("vingt", 20),
];
const DIZAINES: [(&str, i64); 4] = [("dizaine", 10), ("douzaine", 12), ("quinzaine", 15), ("vingtaine", 20)];
/// Ce qu'un appel fait au plus (la première image et dix-neuf autres).
const PLUS: i64 = 20;
const QUOI: &str = "images?|photos?|variantes?|variations?|versions?|déclinaisons?|portraits?|logos?|affiches?|dessins?|illustrations?|visuels?|propositions?|essais?|peintures?|fonds? d’écran";

motif!(
    compte,
    format!(
        r"(?<before>[\p{{L}}’]+[\s’]+)?(?<![\p{{L}}\p{{N}}#])(?:(?<digits>\d{{1,3}})|(?<word>deux|trois|quatre|cinq|six|sept|huit|neuf|dix|douze|quinze|vingt)|une (?<tens>dizaine|douzaine|quinzaine|vingtaine) d[e’](?=\s|\p{{L}}))(?:\s+|(?<=d’))(?:[\p{{L}}-]+\s+){{0,2}}?(?:{QUOI})(?!\p{{L}})"
    ),
    "iu"
);
motif!(
    deja_la,
    r"^(?:mes|ces|les|des|nos|vos|ses|leurs|aux|avec|entre|de|du|prises?|sur|dans|ref)[\s’]+$",
    "iu"
);
motif!(
    autre_chose,
    r"(?<!\p{L})(?:vidéos?|clips?|films?|bobine|timeline|anime\p{L}*|assembl\p{L}*|combin\p{L}*|fusionn\p{L}*)(?!\p{L})",
    "iu"
);
motif!(apostrophe_droite, r"['ʼ]", "");

/// Le nombre d'images que le dernier message demande, de 2 à 20 ; rien pour une image ou sans nombre (`imagesAsked`).
pub fn images_demandees(messages: &[Value]) -> Option<i64> {
    let dit = remplacer_tout(apostrophe_droite(), &dernier_demande(messages), "’");
    if trouve(autre_chose(), &dit) {
        return None;
    }
    for trouvees in compte().captures_iter(&dit).flatten() {
        let avant = trouvees.name("before").map_or("", |m| m.as_str());
        if trouve(deja_la(), avant) {
            continue;
        }
        let nombre = if let Some(chiffres) = trouvees.name("digits") {
            chiffres.as_str().parse::<i64>().ok()
        } else if let Some(mot) = trouvees.name("word") {
            let mot = mot.as_str().to_lowercase();
            NOMBRES.iter().find(|(nom, _)| *nom == mot).map(|(_, n)| *n)
        } else {
            let dizaine = trouvees
                .name("tens")
                .map(|m| m.as_str().to_lowercase())
                .unwrap_or_default();
            DIZAINES.iter().find(|(nom, _)| *nom == dizaine).map(|(_, n)| *n)
        };
        if let Some(nombre) = nombre.filter(|n| *n >= 2) {
            return Some(nombre.min(PLUS));
        }
    }
    None
}

/// Ce que le modèle local lit avec un message qui demande plusieurs images : combien, et où les mettre.
pub fn images_demandees_dites(messages: &[Value]) -> Option<String> {
    let nombre = images_demandees(messages)?;
    let (autres, s) = (nombre - 1, if nombre > 2 { "s" } else { "" });
    Some(format!(
        "Images demandées : {nombre}. Un seul appel de create_image les fait toutes : \"prompt\" pour la première, et \"series\", la liste de {autres} autre{s} prompt{s}, en entier et différent{s}."
    ))
}

/// Le refus d'un appel qui fait moins d'images que l'utilisateur n'en a demandé.
pub fn images_qui_manquent(texte: &str, nombre: Option<i64>) -> Option<Probleme> {
    let nombre = nombre?;
    let Some(Value::Object(arguments)) = crate::json::lire(texte) else {
        return None;
    };
    let faites = 1 + arguments.get("series").and_then(Value::as_array).map_or(0, Vec::len) as i64;
    (faites < nombre).then(|| {
        Probleme::new(Code::AgentImagesQuiManquent)
            .avec("n", nombre)
            .avec("faites", faites)
            .avec("autres", nombre - 1)
            .avec("exemple", vec!["\"…\""; (nombre - 1) as usize].join(", "))
    })
}

/// Les arguments d'un appel sans les images au-delà du nombre demandé (`withoutExtraImages`).
pub fn sans_images_en_trop(texte: &str, nombre: Option<i64>) -> String {
    let Some(nombre) = nombre.filter(|n| *n != 0) else {
        return texte.to_string();
    };
    let Some(Value::Object(mut arguments)) = crate::json::lire(texte) else {
        return texte.to_string();
    };
    let Some(serie) = arguments.get("series").and_then(Value::as_array).cloned() else {
        return texte.to_string();
    };
    if (serie.len() as i64) < nombre {
        return texte.to_string();
    }
    let premier = usize::from(
        serie
            .first()
            .zip(arguments.get("prompt"))
            .is_some_and(|(a, b)| crate::valeur::identiques(a, b)),
    );
    let fin = (premier + nombre as usize - 1).min(serie.len());
    arguments.insert("series".into(), Value::Array(serie[premier.min(fin)..fin].to_vec()));
    crate::json::ecrire(&Value::Object(arguments))
}
