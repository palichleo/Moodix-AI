//! Ce que le modèle de chat apprend d'une création qu'il a demandée, et les mots que la page écrivait autour
//! (`takeContent`, `replacedAgain` de public/generation-runtime.mjs ; `studioResult`, `withQuestion`, `planWords` de
//! public/app.js ; le refus et l'arrêt d'une génération de `requestTool` et de `sendMessage`).

use serde_json::{Map, Value, json};

use crate::motif;
use crate::textes::consignes;
use crate::valeur::{champ, entier, texte};

/// Ce qui se tenait au-dessus de la carte quand le modèle n'avait rien écrit (`PLAN_FALLBACK`).
pub const PLAN_PAR_DEFAUT: &str = "Voici ce que je propose : la carte ci-dessous montre la durée, le format et le prompt. Modifiez ce que vous voulez, puis appuyez sur « Créer » si cela vous convient ; rien ne part sans votre accord.";
/// Le même quand la proposition est posée dans le Studio (`PLAN_FALLBACK_STUDIO`).
pub const PLAN_PAR_DEFAUT_STUDIO: &str = "Voici ce que je propose : le Studio montre la durée, le format et le prompt. Modifiez ce que vous voulez, puis appuyez sur « Créer » si cela vous convient ; rien ne part sans votre accord.";
/// Le résultat d'une proposition jamais montrée, la réponse arrêtée pendant les mots du modèle.
pub const JAMAIS_MONTREE: &str = "La réponse a été interrompue avant que cette proposition soit montrée à l’utilisateur : rien n’a été produit. S’il la redemande, refais le même appel d’outil.";
/// Le résultat d'une génération arrêtée par l'utilisateur.
pub const ARRETEE: &str = "L’utilisateur a arrêté cette génération avant la fin : rien n’a été produit. S’il demande de recommencer, refais le même appel d’outil.";
/// La ligne d'Axolithe quand le modèle revient après une création trop tard (`quietEnd`).
pub const REPONDRA: &str = "Axolithe répondra à votre prochain message.";
/// La création faite et la sortie gardée, mais quelque chose a suivi qui n'a pas marché (`takeContent`, `error`).
pub const INTERROMPUE_APRES: &str = "La génération a été interrompue après production de la sortie.";

/// Les paramètres d'une prise que le modèle lit (`takeContent`).
const PARAMETRES_DITS: [&str; 15] = [
    "workflow_id",
    "seed",
    "width",
    "height",
    "frames",
    "fps",
    "seconds",
    "language",
    "negative_prompt",
    "references",
    "reference_image",
    "reference_resource",
    "reference_frame",
    "routing_notes",
    "user_overrides",
];

/// `{ status: 'denied', cancelled?, message }` : refusée dans sa fenêtre, au Studio ou par « Annuler » d'une carte.
pub fn refusee(par_la_carte: bool) -> String {
    let mut resultat = Map::new();
    resultat.insert("status".into(), json!("denied"));
    if par_la_carte {
        resultat.insert("cancelled".into(), json!("card"));
    }
    resultat.insert(
        "message".into(),
        json!("L’utilisateur a refusé cette génération. Ne réessaie pas sans nouvelle demande."),
    );
    axolithe_core::json::ecrire(&Value::Object(resultat))
}

/// Arrêtée avant la fin par l'utilisateur.
pub fn arretee() -> String {
    axolithe_core::json::ecrire(&json!({"status": "cancelled", "message": ARRETEE}))
}

/// Acceptée, elle attend dans la file pendant que la conversation continue ; son résultat prendra cette place.
pub fn en_file() -> String {
    axolithe_core::json::ecrire(&json!({
        "status": "queued",
        // Mesuré sur deux modèles locaux (`rust/juge/banc/regard.mjs`) : dit d'abord, « pas encore faite » leur évite
        // le plus souvent de la croire prête.
        "message": "Pas encore faite : elle attend son tour dans la file, se fera seule, et son résultat viendra ici. Ne la \
                    redemande pas ; réponds au message suivant de l’utilisateur."
    }))
}

/// Sa réponse l'a laissée à la file pendant qu'elle se faisait : la conversation continue, son résultat prendra cette place.
pub fn en_cours() -> String {
    axolithe_core::json::ecrire(&json!({
        "status": "queued",
        "message": "Pas encore finie, et rien n’est encore à voir : elle se crée en ce moment, et son résultat viendra ici une fois prêt. Ne la \
                    redemande pas ; réponds au message suivant de l’utilisateur."
    }))
}

/// Ce résultat est encore celui d'`en_file` ou d'`en_cours` : le sien n'est pas venu.
pub fn est_en_file(contenu: &str) -> bool {
    contenu.starts_with(r#"{"status":"queued""#)
}

/// Une génération qui n'a rien produit (`follow`, sans prise). `agent` : la capacité Agent allumée, dont les outils
/// restent offerts après l'échec ; la note le dit au modèle au lieu de lui dire qu'il n'a plus aucun outil.
pub fn echouee(erreur: &str, agent: bool) -> String {
    let note = if agent {
        &consignes().echec_agent
    } else {
        &consignes().echec
    };
    axolithe_core::json::ecrire(&json!({"status": "error", "message": erreur, "note": note}))
}

/// Une erreur dite telle quelle (`{ status: 'error', message }`).
pub fn erreur(message: &str) -> String {
    axolithe_core::json::ecrire(&json!({"status": "error", "message": message}))
}

/// Une demande refaite avec ce qu'il faut améliorer (`retry`) : `{ status: 'nothing_generated', message }`.
pub fn rien_de_cree(message: &str) -> String {
    axolithe_core::json::ecrire(&json!({"status": "nothing_generated", "message": message}))
}

/// Le fichier d'un workflow manque (`missing`).
pub fn fichier_manquant(workflow: &Value) -> String {
    axolithe_core::json::ecrire(&json!({
        "status": "missing_file",
        "workflow": workflow,
        "message": "Il manque un fichier à ce workflow : l’application propose de le télécharger, puis renvoie la demande. N’écris rien de plus.",
    }))
}

/// Une vidéo dont le modèle écrit d'abord les mots (`waiting_for_user`).
pub fn attend_l_utilisateur(note: &str) -> String {
    axolithe_core::json::ecrire(&json!({"status": "waiting_for_user", "message": note}))
}

/// Un personnage remplacé dans une vidéo : ce qui se rappelle pour le changer (`replacedAgain`).
pub fn remplace_encore(verbe: Option<&str>, fiche: &Value) -> Option<Value> {
    if verbe != Some("replace_character") {
        return None;
    }
    let mut trouve: Map<String, Value> = Map::new();
    let references = champ(champ(Some(fiche), "parameters"), "references")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    for reference in &references {
        let role = match texte(Some(reference), "as") {
            Some(role) => Some(role),
            None => match texte(Some(reference), "role") {
                Some("driving_video") => Some("source"),
                Some("reference_image") => Some("reference"),
                Some(_) | None => None,
            },
        };
        let Some(role) = role.filter(|r| !r.is_empty()) else {
            continue;
        };
        if trouve.contains_key(role) {
            continue;
        }
        if let Some(sortie) = champ(Some(reference), "output_id").filter(|v| crate::valeur::vrai(Some(v))) {
            let mut place = Map::new();
            place.insert("output".into(), sortie.clone());
            if let Some(conversation) =
                champ(Some(reference), "output_conversation").filter(|v| crate::valeur::vrai(Some(v)))
            {
                place.insert("conversation".into(), conversation.clone());
            }
            if let Some(rang) =
                champ(Some(reference), "output_index").filter(|v| entier(Some(v)).is_some_and(|r| r > 0))
                && champ(Some(reference), "output_index").is_some_and(Value::is_i64)
            {
                place.insert("index".into(), rang.clone());
            }
            trouve.insert(role.into(), Value::Object(place));
        } else if let Some(id) = champ(Some(reference), "resource_id").filter(|v| crate::valeur::vrai(Some(v))) {
            trouve.insert(role.into(), json!({"resource": id}));
        } else if let Some(image) = champ(Some(reference), "image").filter(|v| v.is_i64() || v.is_u64()) {
            trouve.insert(role.into(), json!({"image": image}));
        }
    }
    (trouve.contains_key("source") && trouve.contains_key("reference")).then(|| {
        let mut rangee = Map::new();
        rangee.insert("source".into(), trouve["source"].clone());
        rangee.insert("reference".into(), trouve["reference"].clone());
        Value::Object(rangee)
    })
}

/// Combien de boîtes un prompt de boîtes a (`layoutCount`) : 0 pour tout autre texte.
pub fn nombre_de_boites(texte_: &str) -> usize {
    if !texte_.contains("\"bbox_format\"") {
        return 0;
    }
    let corps = texte_.trim_matches(axolithe_core::json::espace);
    if !corps.starts_with('{') {
        return 0;
    }
    let Ok(Value::Object(boites)) = axolithe_core::json::lire(corps.as_bytes()) else {
        return 0;
    };
    let placees = boites.get("bbox_coord_space").and_then(Value::as_str) == Some("abs_centralized")
        && boites.get("bbox_format").and_then(Value::as_str) == Some("yxyx");
    match boites.get("items") {
        Some(Value::Array(items)) if placees => items.iter().filter(|item| item.is_object()).count(),
        Some(_) | None => 0,
    }
}

/// « 1 boîte », « 3 boîtes », « 1 200 boîtes » (`layoutWords`, l'espace fine insécable par milliers).
pub fn mots_des_boites(nombre: usize) -> String {
    let chiffres = nombre.to_string();
    let mut ecrit = String::new();
    for (rang, chiffre) in chiffres.chars().enumerate() {
        if rang > 0 && (chiffres.len() - rang).is_multiple_of(3) {
            ecrit.push('\u{202f}');
        }
        ecrit.push(chiffre);
    }
    format!("{ecrit} {}", if nombre > 1 { "boîtes" } else { "boîte" })
}

/// Un prompt tel qu'il se dit dans la conversation (`layoutSaid`) : celui de boîtes par sa légende et leur nombre.
pub fn prompt_dit(prompt: &str) -> String {
    match nombre_de_boites(prompt) {
        0 => prompt.to_string(),
        nombre => format!(
            "{} ({})",
            axolithe_store::texte::legende(prompt),
            mots_des_boites(nombre)
        ),
    }
}

/// L'appel d'une création à la main tel que la conversation le garde (`layoutCall`) : son prompt de boîtes dit.
pub fn appel_dit(appel: &Value) -> Value {
    let mut dit = appel.clone();
    let Some(Value::Object(mut arguments)) = appel
        .pointer("/function/arguments")
        .and_then(Value::as_str)
        .and_then(crate::json::lire)
    else {
        return dit;
    };
    let prompt = arguments.get("prompt").and_then(Value::as_str).unwrap_or_default();
    if nombre_de_boites(prompt) > 0 {
        let prompt = prompt_dit(prompt);
        arguments.insert("prompt".into(), json!(prompt));
        dit["function"]["arguments"] = json!(axolithe_core::json::ecrire(&Value::Object(arguments)));
    }
    dit
}

/// Le résultat d'une création à la main ratée, tel qu'un message suivant le relit : ses outils sont là.
pub fn echouee_avant(erreur: &str) -> String {
    axolithe_core::json::ecrire(&json!({"status": "error", "message": erreur, "note": consignes().echec_passe}))
}

/// La légende d'un prompt de boîtes (`layoutCaption`), sinon le texte tel quel ; et combien de boîtes il a.
fn boites(prompt: Option<&Value>) -> (Option<Value>, usize) {
    match prompt {
        Some(Value::String(texte_)) => (
            Some(json!(axolithe_store::texte::legende(texte_))),
            nombre_de_boites(texte_),
        ),
        Some(_) | None => (prompt.cloned(), 0),
    }
}

/// Le résultat d'une création pour le modèle, depuis sa fiche (`takeContent`). `verbe` : celui de l'appel (un
/// personnage remplacé dit comment le changer) ; `studio` : faite dans le Studio ; `erreur` : ce qui a manqué après.
pub fn contenu_de_prise(fiche: &Value, verbe: Option<&str>, studio: bool, erreur: &str) -> String {
    let encore = remplace_encore(verbe, fiche);
    let parametres = champ(Some(fiche), "parameters");
    let (prompt, nombre) = boites(champ(Some(fiche), "prompt"));
    let sorties = champ(Some(fiche), "outputs")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let media = texte(Some(fiche), "mediaType").filter(|m| !m.is_empty());
    let mut resultat = Map::new();
    resultat.insert(
        "status".into(),
        json!(if erreur.is_empty() { "success" } else { "generated" }),
    );
    resultat.insert(
        "run_id".into(),
        champ(Some(fiche), "id").cloned().unwrap_or(Value::Null),
    );
    if sorties
        .iter()
        .any(|s| champ(Some(s), "take").is_some_and(|t| t.is_u64() || t.is_i64()))
    {
        resultat.insert(
            "takes".into(),
            Value::Array(
                sorties
                    .iter()
                    .map(|s| champ(Some(s), "take").cloned().unwrap_or(Value::Null))
                    .collect(),
            ),
        );
        resultat.insert(
            "takes_note".into(),
            json!("Pour l’utilisateur, ces prises s’appellent « PRISE n » (takes, une par sortie) : nomme-les par ce numéro, jamais par run_id. Pour en reprendre une, {\"take\": n} suffit."),
        );
    }
    if studio {
        resultat.insert("studio".into(), json!(true));
    }
    resultat.insert("use_as_source".into(), json!({"output": champ(Some(fiche), "id")}));
    inserer(&mut resultat, "workflow", champ(Some(fiche), "workflowName"));
    inserer(&mut resultat, "prompt", prompt.as_ref());
    if nombre > 0 {
        resultat.insert("boxes".into(), json!(mots_des_boites(nombre)));
    }
    inserer(&mut resultat, "workflow_id", champ(Some(fiche), "workflowId"));
    inserer(&mut resultat, "workflow_digest", champ(parametres, "workflow_digest"));
    resultat.insert("media_type".into(), json!(media.unwrap_or("image")));
    let mut dits = Map::new();
    if let Some(Value::Object(tous)) = parametres {
        for (cle, valeur) in tous {
            if !PARAMETRES_DITS.contains(&cle.as_str()) {
                continue;
            }
            // Le prompt de boîtes changé à la main : sa légende (`layoutRecord`).
            if cle == "user_overrides"
                && let Value::Object(changes) = valeur
                && let Some(Value::String(propre)) = changes.get("prompt")
                && axolithe_store::texte::legende(propre) != *propre
            {
                let mut changes = changes.clone();
                changes.insert("prompt".into(), json!(axolithe_store::texte::legende(propre)));
                dits.insert(cle.clone(), Value::Object(changes));
                continue;
            }
            dits.insert(cle.clone(), valeur.clone());
        }
    }
    resultat.insert("parameters".into(), Value::Object(dits));
    resultat.insert(
        "reference_default_count".into(),
        champ(parametres, "reference_default_count")
            .filter(|v| !v.is_null())
            .cloned()
            .unwrap_or(json!(0)),
    );
    resultat.insert(
        "reference_defaults".into(),
        champ(parametres, "reference_defaults")
            .filter(|v| crate::valeur::vrai(Some(v)))
            .cloned()
            .unwrap_or(json!([])),
    );
    if media == Some("video") {
        inserer(&mut resultat, "stage", champ(parametres, "stage"));
    }
    if let Some(encore) = &encore {
        resultat.insert("replace_again".into(), encore.clone());
    }
    for (cle, nom) in [
        ("reference_count", "reference_count"),
        ("reference_capacity", "reference_capacity"),
    ] {
        resultat.insert(
            cle.into(),
            champ(parametres, nom)
                .filter(|v| !v.is_null())
                .cloned()
                .unwrap_or(Value::Null),
        );
    }
    resultat.insert(
        "reference_mode".into(),
        champ(parametres, "reference_mode")
            .filter(|v| crate::valeur::vrai(Some(v)))
            .cloned()
            .unwrap_or(json!("unknown")),
    );
    resultat.insert(
        "outputs".into(),
        Value::Array(
            sorties
                .iter()
                .map(|s| champ(Some(s), "source").cloned().unwrap_or(Value::Null))
                .collect(),
        ),
    );
    if !erreur.is_empty() {
        resultat.insert("warning".into(), json!(erreur));
    }
    let note = if encore.is_some() {
        "Personnage remplacé dans la vidéo, affichée à l’utilisateur. Tu ne l’as pas vue : n’écris ni commentaire ni description. Pour la changer ensuite (ce qui se voit, un détail, le personnage), rappelle replace_character avec replace_again et le changement dans prompt ; pour un autre personnage sans image, character à la place de reference. extend_video ne fait que la prolonger dans le temps. La taille et la place du personnage sont celles de ce qu’il remplace : un prompt ne les change pas, dis-le si on te le demande."
    } else {
        match media {
            Some("object") => {
                "Objet 3D généré et affiché à l’utilisateur. Tu ne peux pas le voir : n’écris ni commentaire ni description. Ce n’est pas une image : il ne s’agrandit pas, ne s’anime pas et ne sert pas d’image de départ. Sinon termine sans texte."
            }
            Some("audio") => {
                "Son généré et proposé à l’écoute de l’utilisateur. Tu ne peux pas l’entendre : n’écris ni commentaire ni description, ton texte ne serait pas affiché. Si la demande exige encore une génération, appelle l’outil ; chaque son demande la confirmation de l’utilisateur. Sinon termine sans texte."
            }
            Some("video") => {
                "Vidéo générée et affichée à l’utilisateur. Tu ne l’as pas vue : n’écris ni commentaire ni description, ton texte ne serait pas affiché. Si la demande exige encore une génération, appelle l’outil ; chaque vidéo demande la confirmation de l’utilisateur. Si l’utilisateur demande une vérification, consulte sa planche d’images avec local_read_output, par son numéro. Sinon termine sans texte."
            }
            Some(_) | None => {
                "Image générée et affichée à l’utilisateur. Tu ne l’as pas vue : n’écris ni commentaire ni description, ton texte ne serait pas affiché. Si la demande exige encore une génération, appelle l’outil. Si l’utilisateur a demandé une vérification, consulte la copie compressée avec local_read_output, par son numéro. Sinon termine sans texte."
            }
        }
    };
    resultat.insert("note".into(), json!(note));
    axolithe_core::json::ecrire(&Value::Object(resultat))
}

/// Une valeur que `JSON.stringify` écrit : rien pour `undefined` (absente).
fn inserer(objet: &mut Map<String, Value>, cle: &str, valeur: Option<&Value>) {
    if let Some(valeur) = valeur {
        objet.insert(cle.into(), valeur.clone());
    }
}

/// Une création posée dans le Studio depuis le Chat le dit (`studioResult`) : relue, la conversation montre son reçu.
pub fn resultat_studio(contenu: &str) -> String {
    match crate::json::lire(contenu) {
        Some(Value::Object(mut donnees))
            if !crate::valeur::vrai(donnees.get("studio"))
                && (crate::valeur::vrai(donnees.get("run_id"))
                    || donnees.get("images").is_some_and(Value::is_array)) =>
        {
            donnees.insert("studio".into(), json!(true));
            axolithe_core::json::ecrire(&Value::Object(donnees))
        }
        Some(_) | None => contenu.to_string(),
    }
}

/// Une proposition refusée par la réponse à sa question garde la question (`withQuestion`).
pub fn avec_question(contenu: &str, question: &str) -> String {
    if question.is_empty() {
        return contenu.to_string();
    }
    match crate::json::lire(contenu) {
        Some(Value::Object(mut donnees)) if donnees.get("status").and_then(Value::as_str) == Some("denied") => {
            donnees.insert("question".into(), json!(question));
            axolithe_core::json::ecrire(&Value::Object(donnees))
        }
        Some(_) | None => contenu.to_string(),
    }
}

motif!(
    video_faite,
    r"\bvid[ée]o\b[^.!?\n]{0,40}\b(?:est|a été)\s+(?:prête|faite|générée|créée|terminée|envoyée)\b",
    "i"
);
motif!(
    voici_la_video,
    r"\b(?:voici|voil[àa])\s+(?:la|ta|votre|une)\s+vid[ée]o\b|\bhere(?:'s|’s| is)\s+(?:the|your|a)\s+video\b",
    "i"
);

/// Les mots d'Axolithe au-dessus de la carte d'une vidéo qu'il propose (`planWords`) : jamais « voici la vidéo »,
/// jamais rien. `studio` : la proposition est posée dans le Studio.
pub fn mots_du_plan(texte_: &str, studio: bool) -> String {
    let dit = texte_.trim_matches(axolithe_core::json::espace);
    let court = dit.encode_utf16().count() < 160;
    if !dit.is_empty()
        && !crate::motifs::trouve(video_faite(), dit)
        && !(court && crate::motifs::trouve(voici_la_video(), dit))
    {
        return dit.to_string();
    }
    if studio {
        PLAN_PAR_DEFAUT_STUDIO.into()
    } else {
        PLAN_PAR_DEFAUT.into()
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn le_resultat_d_une_image_est_celui_de_la_page() {
        let fiche = json!({
            "id": "r1", "workflowId": "krea", "workflowName": "Krea 2", "prompt": "Un renard",
            "parameters": {"seed": 3, "width": 2, "height": 2, "workflow_digest": "abc", "autre": 1},
            "outputs": [{"source": {"filename": "a.png", "subfolder": "image", "type": "output"}, "take": 4}],
        });
        let dit = contenu_de_prise(&fiche, Some("create_image"), false, "");
        assert!(dit.starts_with(r#"{"status":"success","run_id":"r1","takes":[4],"takes_note":"#));
        assert!(dit.contains(r#""use_as_source":{"output":"r1"},"workflow":"Krea 2","prompt":"Un renard","workflow_id":"krea","workflow_digest":"abc","media_type":"image","parameters":{"seed":3,"width":2,"height":2},"reference_default_count":0,"reference_defaults":[],"reference_count":null,"reference_capacity":null,"reference_mode":"unknown","outputs":[{"filename":"a.png""#));
        assert!(dit.ends_with(r#"par son numéro. Sinon termine sans texte."}"#));
        let refaite = resultat_studio(&dit);
        assert!(refaite.contains(r#""note":"#) && refaite.ends_with(r#","studio":true}"#));
        assert_eq!(
            avec_question(&refusee(true), "Plus sombre ?"),
            r#"{"status":"denied","cancelled":"card","message":"L’utilisateur a refusé cette génération. Ne réessaie pas sans nouvelle demande.","question":"Plus sombre ?"}"#
        );
        assert_eq!(mots_du_plan("  Voici la vidéo !  ", false), PLAN_PAR_DEFAUT);
        assert_eq!(mots_du_plan("Un plan large, puis…", true), "Un plan large, puis…");
    }
}
