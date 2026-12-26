//! Les prises que le modèle local peut nommer dans ses outils, dites juste avant les mots de l'utilisateur : les dernières
//! de chaque sorte et celles dont il parle. Ses outils ne les listent pas (`catalogue`) : ils sont écrits au tout début
//! de la demande, et un début qui change fait relire toute la conversation au moteur.

use serde_json::Value;

use crate::citees::{Genre, cites_dans};
use crate::film::mots_du_contenu;
use crate::formulation::{Ecran, faites_depuis};
use crate::valeur::{champ, ecrit_par_l_utilisateur, entier, liste, texte, vaut, vrai};

/// Combien de prises de chaque sorte (`LISTED`).
pub const LISTEES: usize = 8;

const SORTES: [(&str, &str); 4] = [
    ("image", "images"),
    ("video", "vidéos"),
    ("audio", "sons"),
    ("object", "objets 3D"),
];

fn nombres(numeros: &[i64]) -> String {
    numeros.iter().map(i64::to_string).collect::<Vec<_>>().join(", ")
}

/// Une ligne par sorte de source, dans la langue du bloc de l'interface. `creations` : celles de la conversation ;
/// `prises` : celles du projet, par numéro croissant ; `vues` : la prise à l'écran, celle d'avant ; `marquees` : celles
/// que le message dit par leur avis.
pub fn a_nommer(
    creations: &[Value],
    prises: &[Value],
    messages: &[Value],
    vues: [Option<Ecran>; 2],
    marquees: &[i64],
) -> Vec<String> {
    let dernier = messages.iter().rev().find(|m| ecrit_par_l_utilisateur(m));
    let mut nommees: Vec<i64> = cites_dans(&mots_du_contenu(champ(dernier, "content")))
        .into_iter()
        .filter(|cite| cite.genre == Genre::Prise)
        .map(|cite| cite.numero)
        .chain(vues.into_iter().flatten().map(|vue| vue.take))
        .collect();
    nommees.extend(marquees);
    let depuis = faites_depuis(messages);
    let avant = |item: &Value| texte(Some(item), "id").is_none_or(|id| !depuis.contains(id));
    let garder = |numeros: &[i64]| -> Vec<i64> {
        let debut = numeros.len().saturating_sub(LISTEES);
        let gardes = numeros.iter().enumerate();
        gardes
            .filter(|(rang, numero)| *rang >= debut || nommees.contains(numero))
            .map(|(_, numero)| *numero)
            .collect()
    };
    let mut dites = Vec::new();
    for (sorte, mot) in SORTES {
        let siennes: Vec<i64> = prises
            .iter()
            .filter(|prise| vaut(Some(prise), "mediaType", sorte) && avant(prise))
            .filter_map(|prise| {
                entier(champ(Some(prise), "take"))
                    .filter(|numero| !vrai(champ(Some(prise), "trashed")) || nommees.contains(numero))
            })
            .collect();
        let gardees = garder(&siennes);
        if !gardees.is_empty() {
            let plus = siennes.len() - gardees.len();
            let reste = if plus > 0 {
                format!(" et {plus} plus anciennes")
            } else {
                String::new()
            };
            dites.push(format!("{mot} {}{reste}", nombres(&gardees)));
        }
    }
    let mut brouillons: Vec<i64> = creations
        .iter()
        .filter(|creation| {
            let parametres = champ(Some(creation), "parameters");
            vaut(Some(creation), "mediaType", "video")
                && vaut(parametres, "stage", "draft")
                && vrai(champ(parametres, "replay_args"))
                && avant(creation)
        })
        .filter_map(|creation| entier(champ(liste(Some(creation), "outputs").first(), "take")))
        .collect();
    brouillons.sort_unstable();
    let brouillons = garder(&brouillons);
    let mut lignes = Vec::new();
    if !dites.is_empty() {
        lignes.push(format!(
            "Prises du projet, {{\"take\": n}} dans les outils : {}.",
            dites.join(" ; ")
        ));
    }
    if !brouillons.is_empty() {
        lignes.push(format!(
            "Brouillons de vidéo : {}. La version finale d’un brouillon : create_video avec \"reuse_output\": n et \"stage\": \"final\", jamais upscale.",
            nombres(&brouillons)
        ));
    }
    lignes
}
