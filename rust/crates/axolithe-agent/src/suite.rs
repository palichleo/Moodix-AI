//! Une suite que personne n'a demandée (lib/unasked-suite.mjs) : « Modifie cette prise » appelait `extend_video`.
//! Le modèle est renvoyé une fois avec ce qu'il faut appeler (`SUITE_NOTE`), ou la suite devient la nouvelle vidéo
//! voulue (`nouvelle_video`).

use serde_json::{Map, Value, json};

use crate::motif;
use crate::motifs::trouve;
use crate::valeur::{champ, ecrit_par_l_utilisateur, entier, fini, liste, possede, role_est, texte, vaut, vrai};

const MARQUE: &str = "did not ask for a longer clip";
motif!(
    plus_long,
    r"(?<![\p{L}\p{N}])(?:suite|continu\p{L}*|prolong\p{L}*|rallong\p{L}*|allong\p{L}*|[ée]tend\p{L}*|poursui\p{L}*|encha[iî]n\p{L}*|plus\s+long\p{L}*|de\s+plus|extend\p{L}*|longer|go\s+on|keep\s+going)(?![\p{L}\p{N}])",
    "iu"
);
/// Un message d'autant de mots ou moins répond à ce que l'assistant vient d'écrire.
const BREF: usize = 4;

/// Le texte d'un message, ses parties jointes par une espace (`textOf`).
pub fn texte_du_message(message: &Value) -> String {
    match champ(Some(message), "content") {
        Some(Value::String(texte)) => texte.clone(),
        Some(Value::Array(parties)) => parties
            .iter()
            .filter(|partie| texte(Some(partie), "type") == Some("text"))
            .filter_map(|partie| texte(Some(partie), "text"))
            .collect::<Vec<_>>()
            .join(" "),
        _ => String::new(),
    }
}

/// Un résultat qui dit qu'une création est faite (`made`).
fn faite(message: &Value) -> bool {
    role_est(message, "tool")
        && texte(Some(message), "content")
            .and_then(crate::json::lire)
            .is_some_and(|lu| texte(Some(&lu), "status").is_some_and(crate::serie::fait))
}

/// Le mot `\s+` de JavaScript : combien de mots (`text.trim().split(/\s+/).length`).
pub fn nombre_de_mots(texte: &str) -> usize {
    let net = axolithe_store::js::sans_espaces_autour(texte);
    if net.is_empty() {
        return 1;
    }
    net.split(axolithe_store::js::espace)
        .filter(|mot| !mot.is_empty())
        .count()
}

/// Si cet appel est une suite dont l'utilisateur n'a dit aucun mot (`unaskedSuite`).
pub fn suite_non_demandee(messages: &[Value], appel: &Value) -> bool {
    let fonction = champ(Some(appel), "function");
    if texte(fonction, "name") != Some("extend_video") {
        return false;
    }
    let promue = texte(fonction, "arguments")
        .and_then(crate::json::lire)
        .is_some_and(|lus| possede(Some(&lus), "reuse_output"));
    if promue {
        return false;
    }
    let Some(dernier) = messages.iter().rposition(ecrit_par_l_utilisateur) else {
        return false;
    };
    let dit = texte_du_message(&messages[dernier]);
    if axolithe_store::js::sans_espaces_autour(&dit).is_empty() {
        return false;
    }
    let depuis = messages[..dernier].iter().rposition(faite).map_or(0, |rang| rang + 1);
    let mut mots: Vec<String> = messages[depuis..=dernier]
        .iter()
        .filter(|m| ecrit_par_l_utilisateur(m))
        .map(texte_du_message)
        .collect();
    if nombre_de_mots(&dit) <= BREF {
        let avant = messages[..dernier]
            .iter()
            .rev()
            .find(|m| !(role_est(m, "user") && vrai(champ(Some(m), "internal"))));
        if let Some(avant) = avant.filter(|m| role_est(m, "assistant")) {
            mots.push(texte_du_message(avant));
        }
    }
    if mots.iter().any(|texte| trouve(plus_long(), texte)) {
        return false;
    }
    !messages[dernier + 1..]
        .iter()
        .any(|m| role_est(m, "tool") && texte_du_message(m).contains(MARQUE))
}

/// La nouvelle vidéo qu'une telle suite représente (`newVideoOf`) : `(arguments, images, longueur gardée)`.
/// `images` : 'take' (celles de la prise), 'call' (celles que le modèle nomme), ''.
pub struct NouvelleVideo {
    pub arguments: Value,
    pub images: &'static str,
    pub longueur_gardee: bool,
}

/// `asked` : les arguments de l'appel ; `fiche` : la prise source ; `workflow` : celui qui l'a faite ; `roles` : ceux
/// de sa famille ; `pris` : les rôles de `create_video` ; `longueur_dite` : le message parle d'une longueur.
pub fn nouvelle_video(
    demande: &Value,
    fiche: &Value,
    workflow: &Value,
    roles: &Value,
    pris: &Value,
    longueur_dite: bool,
) -> Option<NouvelleVideo> {
    let prompt = texte(Some(demande), "prompt").filter(|p| !axolithe_store::js::sans_espaces_autour(p).is_empty())?;
    if !vaut(Some(fiche), "mediaType", "video") || !champ(Some(workflow), "references").is_some_and(Value::is_array) {
        return None;
    }
    let mut images = Map::new();
    let nommes: Vec<&String> = pris
        .as_object()
        .into_iter()
        .flatten()
        .map(|(role, _)| role)
        .filter(|role| match champ(Some(demande), role) {
            Some(Value::Array(liste)) => !liste.is_empty(),
            Some(_) => true,
            None => false,
        })
        .collect();
    for role in &nommes {
        if let Some(valeur) = champ(Some(demande), role) {
            images.insert((*role).clone(), valeur.clone());
        }
    }
    if nommes.is_empty() {
        for reference in liste(champ(Some(fiche), "parameters"), "references") {
            let place = liste(Some(workflow), "references")
                .iter()
                .find(|slot| champ(Some(slot), "id") == champ(Some(reference), "input"));
            let role = texte(champ(Some(roles), texte(place, "role").unwrap_or("\u{0}")), "as");
            let spec = role.and_then(|role| champ(Some(pris), role));
            let source = if let Some(sortie) = champ(Some(reference), "output_id") {
                let mut s = Map::new();
                s.insert("output".into(), sortie.clone());
                if let Some(rang) = champ(Some(reference), "output_index") {
                    s.insert("index".into(), rang.clone());
                }
                if let Some(conversation) = champ(Some(reference), "output_conversation") {
                    s.insert("conversation".into(), conversation.clone());
                }
                Some(Value::Object(s))
            } else if let Some(ressource) = champ(Some(reference), "resource_id") {
                let mut s = Map::new();
                s.insert("resource".into(), ressource.clone());
                if let Some(image) = champ(Some(reference), "frame") {
                    s.insert("frame".into(), image.clone());
                }
                Some(Value::Object(s))
            } else {
                None
            };
            let (Some(role), Some(spec), Some(source)) = (role, spec.filter(|s| vrai(Some(s))), source) else {
                return None;
            };
            if vrai(champ(Some(spec), "many")) {
                let liste = images.entry(role.to_string()).or_insert_with(|| json!([]));
                if let Some(liste) = liste.as_array_mut() {
                    liste.push(source);
                }
            } else if images.contains_key(role) {
                return None;
            } else {
                images.insert(role.to_string(), source);
            }
        }
    }
    let parametres = champ(Some(fiche), "parameters");
    let images_par = fini(champ(parametres, "frames"));
    let cadence = fini(champ(parametres, "fps"));
    let chronometre = vaut(champ(champ(Some(workflow), "parameters"), "frames"), "policy", "model");
    let garde = chronometre && !longueur_dite && images_par.zip(cadence).is_some_and(|(n, f)| n > 0.0 && f > 0.0);
    // Ce que l'appel disait d'autre que ses images (sa graine, ses LoRA) vaut pour la nouvelle vidéo.
    let mut arguments: Map<String, Value> = demande
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(cle, _)| cle.as_str() != "source" && champ(Some(pris), cle).is_none())
        .map(|(cle, valeur)| (cle.clone(), valeur.clone()))
        .collect();
    arguments.insert("prompt".into(), json!(prompt));
    let duree = match (garde, images_par.zip(cadence)) {
        (true, Some((n, f))) => crate::json::nombre(axolithe_store::js::au_centieme(n / f)),
        _ => match champ(Some(demande), "duration") {
            Some(Value::Number(n)) => Value::Number(n.clone()),
            _ => Value::Null,
        },
    };
    arguments.insert("duration".into(), duree);
    arguments.insert(
        "workflow".into(),
        champ(Some(workflow), "id").cloned().unwrap_or(Value::Null),
    );
    let etape = champ(parametres, "stage");
    if vaut(champ(champ(Some(workflow), "parameters"), "stage"), "policy", "model")
        && etape
            .map(|e| crate::valeur::dit(Some(e)))
            .is_some_and(|e| vrai(champ(champ(Some(workflow), "profiles"), &e)))
    {
        arguments.insert("stage".into(), etape.cloned().unwrap_or(Value::Null));
    }
    let a_images = !images.is_empty();
    arguments.extend(images);
    Some(NouvelleVideo {
        arguments: Value::Object(arguments),
        images: if a_images {
            if nommes.is_empty() { "take" } else { "call" }
        } else {
            ""
        },
        longueur_gardee: garde,
    })
}

/// Ce que l'utilisateur lit sur la proposition (`remadeNote`).
pub fn note_refaite(prise: Option<&Value>, images: &str, longueur: bool, format: bool) -> String {
    let parts: Vec<&str> = [
        ("ses images", images == "take"),
        ("sa longueur", longueur),
        ("son format", format),
    ]
    .into_iter()
    .filter(|(_, garde)| *garde)
    .map(|(nom, _)| nom)
    .collect();
    let liste = if parts.len() > 1 {
        format!("{} et {}", parts[..parts.len() - 1].join(", "), parts[parts.len() - 1])
    } else {
        parts.first().copied().unwrap_or_default().to_string()
    };
    let quoi = match entier(prise) {
        Some(n) => format!("la prise {n}"),
        None => "ce clip".to_string(),
    };
    let avec = if liste.is_empty() {
        String::new()
    } else {
        format!(", avec {liste}")
    };
    format!(
        "Votre message ne demande pas de suite : au lieu de prolonger {quoi}, une nouvelle vidéo est proposée{avec}. Pour une suite, utilisez « Prolonger »."
    )
}
