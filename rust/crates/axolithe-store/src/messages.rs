//! Les messages d'une conversation, vérifiés et remis dans leur forme (lib/history.mjs `messages`,
//! lib/native-messages.mjs) : rôle, contenu, appels d'outils, réflexion. Ce qui en sort est exactement ce que
//! l'ancien serveur enregistrait et relisait, clés dans leur ordre : le modèle les relit au caractère près.

use std::collections::HashMap;

use axolithe_core::{Code, Probleme};
use serde_json::{Map, Number, Value};

use crate::js::longueur;
use crate::texte::motifs;

/// Les outils qu'une conversation enregistrée peut nommer : les verbes de création d'aujourd'hui (lib/tasks.json),
/// les noms d'avant, les lectures, le film, les remarques, le choix et les avis. Un appel d'un autre est refusé.
pub const OUTILS: &[&str] = &[
    "create_image",
    "create_video",
    "extend_video",
    "replace_character",
    "create_audio",
    "upscale",
    "interpolate",
    "refilm_video",
    "create_object",
    "generate_image",
    "generate_video",
    "comfy_generate_image",
    "comfy_generate_video",
    "local_read_resource",
    "local_read_output",
    "make_film",
    "confirm_remarks",
    "ask_between",
    "mark_takes",
];

/// Ceux d'entre eux qui font une prise, sous leurs noms d'aujourd'hui et d'avant.
pub const CREATIONS: &[&str] = &[
    "create_image",
    "create_video",
    "extend_video",
    "replace_character",
    "create_audio",
    "upscale",
    "interpolate",
    "refilm_video",
    "create_object",
    "generate_image",
    "generate_video",
    "comfy_generate_image",
    "comfy_generate_video",
];

/// Le début de la note d'un appel renvoyé au modèle avant toute création : rien n'a échoué.
pub const APPEL_REFUSE: &str = "Appel refusé avant toute génération.";

/// Les outils d'agent (`axolithe-outils`) qu'une conversation enregistrée peut nommer aussi.
pub const OUTILS_D_AGENT: &[&str] = &[
    "read",
    "glob",
    "grep",
    "edit",
    "write",
    "move",
    "shell",
    "webfetch",
    "websearch",
    "preview",
    "task",
    "send_message",
    "stop_program",
    "ask_each_file",
    "recall",
];

/// Le plan de travail du modèle (`axolithe_outils::plan`), qu'une conversation enregistrée peut nommer quelle que soit
/// la capacité qui l'a offert.
pub const PLAN: &str = "todowrite";

/// Les appels d'une même réponse, au plus : une création reste seule, des outils d'agent se suivent. Au-delà, un appel
/// n'est ni fait ni gardé, et le modèle le lit (`axolithe-boucle`).
pub const APPELS_MAX: usize = 32;

/// La place des plus longs arguments d'un appel, en texte (lib/native-messages.mjs `MAX_CALL_ARGUMENTS`).
pub const ARGUMENTS_MAX: usize = 96_000;
/// Les messages d'une conversation, au plus : une réponse de l'agent en ajoute des centaines (chaque appel et son
/// résultat). Son poids a sa propre borne (`conversations::ENREGISTREMENT_MAX`).
pub const MESSAGES_MAX: usize = 10_000;
/// Un texte de l'historique, au plus (en unités UTF-16).
pub const TEXTE_MAX: usize = 200_000;

fn probleme(code: Code) -> Probleme {
    Probleme::new(code)
}

fn texte(valeur: Option<&Value>) -> Result<String, Probleme> {
    match valeur {
        Some(Value::String(texte)) if longueur(texte) <= TEXTE_MAX => Ok(texte.clone()),
        Some(_) | None => Err(probleme(Code::TexteHistoriqueInvalide)),
    }
}

/// `ref` et `resource` d'une image jointe, quand la page qui l'a enregistrée les connaissait (`imageReference`).
pub fn reference_d_image(partie: &Map<String, Value>) -> Map<String, Value> {
    let mut garde = Map::new();
    if let Some(Value::String(etiquette)) = partie.get("ref")
        && motifs::reference_label().is_match(etiquette)
    {
        garde.insert("ref".into(), Value::String(etiquette.clone()));
    }
    if let Some(Value::String(ressource)) = partie.get("resource")
        && motifs::uuid().is_match(ressource)
    {
        garde.insert("resource".into(), Value::String(ressource.clone()));
    }
    garde
}

/// Les champs d'un appel d'outil et de son résultat (`nativeFields`).
pub fn champs_natifs(message: &Map<String, Value>) -> Result<Map<String, Value>, Probleme> {
    let mut champs = Map::new();
    let role = message.get("role").and_then(Value::as_str);
    if role == Some("tool") {
        match message.get("tool_call_id") {
            Some(Value::String(id)) if motifs::appel_id().is_match(id) => {
                champs.insert("tool_call_id".into(), Value::String(id.clone()));
            }
            Some(_) | None => return Err(probleme(Code::AppelIdInvalide)),
        }
    }
    if let Some(appels) = message.get("tool_calls") {
        let Some(appels) = appels
            .as_array()
            .filter(|appels| role == Some("assistant") && (1..=APPELS_MAX).contains(&appels.len()))
        else {
            return Err(probleme(Code::AppelInvalide));
        };
        let mut gardes = Vec::with_capacity(appels.len());
        for appel in appels {
            let id = appel.get("id").and_then(Value::as_str);
            let fonction = appel.get("function");
            let nom = fonction
                .and_then(|fonction| fonction.get("name"))
                .and_then(Value::as_str);
            let arguments = fonction
                .and_then(|fonction| fonction.get("arguments"))
                .and_then(Value::as_str);
            let (Some(id), Some(nom), Some(arguments)) = (id, nom, arguments) else {
                return Err(probleme(Code::AppelInvalide));
            };
            if appel.get("type").and_then(Value::as_str) != Some("function")
                || !motifs::appel_id().is_match(id)
                || !(OUTILS.contains(&nom) || OUTILS_D_AGENT.contains(&nom) || nom == PLAN)
                || longueur(arguments) > ARGUMENTS_MAX
            {
                return Err(probleme(Code::AppelInvalide));
            }
            if axolithe_core::json::lire(arguments.as_bytes()).is_err() {
                return Err(probleme(Code::ParametresAppelInvalides));
            }
            let mut fonction = Map::new();
            fonction.insert("name".into(), Value::String(nom.to_string()));
            fonction.insert("arguments".into(), Value::String(arguments.to_string()));
            let mut garde = Map::new();
            garde.insert("id".into(), Value::String(id.to_string()));
            garde.insert("type".into(), Value::String("function".into()));
            garde.insert("function".into(), Value::Object(fonction));
            gardes.push(Value::Object(garde));
        }
        champs.insert("tool_calls".into(), Value::Array(gardes));
    }
    Ok(champs)
}

/// Ce qu'une image jointe devient : `Ok(None)` la laisse de côté (une copie du modèle dans un message interne).
pub type Image<'a> =
    dyn FnMut(&Map<String, Value>, &Map<String, Value>) -> Result<Option<Map<String, Value>>, Probleme> + 'a;

/// Les messages vérifiés et remis dans leur forme (`messages(input, image)`).
pub fn normaliser(entree: Option<&Value>, image: &mut Image<'_>) -> Result<Vec<Value>, Probleme> {
    let Some(entree) = entree
        .and_then(Value::as_array)
        .filter(|liste| !liste.is_empty() && liste.len() <= MESSAGES_MAX)
    else {
        return Err(probleme(Code::HistoriqueInvalide));
    };
    entree.iter().map(|message| un_message(message, image)).collect()
}

fn un_message(message: &Value, image: &mut Image<'_>) -> Result<Value, Probleme> {
    let colle = crate::colle::garde(message);
    let Some(message) = message.as_object() else {
        return Err(probleme(Code::RoleHistoriqueInvalide));
    };
    let role = match message.get("role").and_then(Value::as_str) {
        Some(role @ ("user" | "assistant" | "tool")) => role,
        Some(_) | None => return Err(probleme(Code::RoleHistoriqueInvalide)),
    };
    let contenu = match message.get("content") {
        Some(Value::String(_)) => Value::String(texte(message.get("content"))?),
        Some(Value::Array(parties)) if role == "user" && !parties.is_empty() && parties.len() <= 65 => {
            let mut images = 0;
            let mut gardees = Vec::with_capacity(parties.len());
            for partie in parties {
                let genre = partie.get("type").and_then(Value::as_str);
                if genre == Some("text") {
                    let mut garde = Map::new();
                    garde.insert("type".into(), Value::String("text".into()));
                    garde.insert("text".into(), Value::String(texte(partie.get("text"))?));
                    gardees.push(Value::Object(garde));
                    continue;
                }
                images += 1;
                let Some(partie) = partie
                    .as_object()
                    .filter(|_| genre == Some("image_url") && images <= 64)
                else {
                    return Err(probleme(Code::ImagesHistoriqueInvalides));
                };
                if let Some(mut gardee) = image(partie, message)? {
                    for (cle, valeur) in reference_d_image(partie) {
                        gardee.insert(cle, valeur);
                    }
                    gardees.push(Value::Object(gardee));
                }
            }
            Value::Array(gardees)
        }
        Some(_) | None => return Err(probleme(Code::ContenuHistoriqueInvalide)),
    };
    let mut forme = Map::new();
    forme.insert("role".into(), Value::String(role.into()));
    forme.insert("content".into(), contenu);
    for (cle, valeur) in champs_natifs(message)? {
        forme.insert(cle, valeur);
    }
    if message.get("internal") == Some(&Value::Bool(true)) {
        forme.insert("internal".into(), Value::Bool(true));
    }
    // Ce que l'utilisateur y a collé sans l'écrire.
    if let Some(colle) = colle {
        forme.insert(crate::colle::CHAMP.into(), colle);
    }
    if role == "assistant" {
        if message.get("planned") == Some(&Value::Bool(true)) {
            forme.insert("planned".into(), Value::Bool(true));
        }
        if let Some(secondes) = message.get("reasoning_seconds").and_then(Value::as_f64)
            && secondes.is_finite()
            && secondes > 0.0
        {
            forme.insert("reasoning_seconds".into(), arrondi(secondes));
        }
        if message.contains_key("reasoning_content") {
            forme.insert(
                "reasoning_content".into(),
                Value::String(texte(message.get("reasoning_content"))?),
            );
        }
        if let Some(etapes) = crate::etapes::gardees(message) {
            forme.insert(crate::etapes::CHAMP.into(), etapes);
        }
        if let Some(bilan) = crate::bilan::garde(message) {
            forme.insert(crate::bilan::CHAMP.into(), bilan);
        }
        if let Some(taches) = crate::taches::gardees(message) {
            forme.insert(crate::taches::CHAMP.into(), taches);
        }
    }
    // Ce que le modèle ne relit plus de ce message (l'allègement du contexte), quel que soit son rôle.
    if let Some(allege) = crate::allege::garde(message) {
        forme.insert(crate::allege::CHAMP.into(), allege);
    }
    // Une création ratée faute de mémoire : la taille plus petite proposée.
    if let Some(refaire) = crate::refaire::garde(message) {
        forme.insert(crate::refaire::CHAMP.into(), refaire);
    }
    // Une création qui n'est pas allée au bout : ses réglages, et où elle en était.
    if let Some(reprise) = crate::a_reprendre::garde(message) {
        forme.insert(crate::a_reprendre::CHAMP.into(), reprise);
    }
    if let Some(part) = crate::a_reprendre::part(message) {
        forme.insert(crate::a_reprendre::PART.into(), part);
    }
    // Il ouvre un tour que l'utilisateur n'a pas écrit.
    if let Some(suite) = crate::suite::garde(message) {
        forme.insert(crate::suite::CHAMP.into(), suite);
    }
    Ok(Value::Object(forme))
}

/// `Math.round` d'un nombre positif, écrit comme JavaScript l'écrit.
fn arrondi(valeur: f64) -> Value {
    let rond = (valeur + 0.5).floor();
    if rond < 9_007_199_254_740_992.0 {
        // Un entier exact sous 2^53 : la conversion ne perd rien.
        Value::Number(Number::from(rond as u64))
    } else {
        Number::from_f64(rond).map_or(Value::Null, Value::Number)
    }
}

/// Les messages d'une conversation où chaque appel a un identifiant à lui, son résultat avec lui (`uniqueCallIds`) :
/// un service qui numérote ses appels depuis zéro à chaque réponse donne le même à deux lectures de deux tours.
pub fn appels_uniques(messages: &[Value]) -> Vec<Value> {
    let mut pris: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut renommes: HashMap<String, String> = HashMap::new();
    // Le premier numéro à essayer pour chaque identifiant : tous ceux d'avant sont pris.
    let mut suivants: HashMap<String, usize> = HashMap::new();
    messages
        .iter()
        .map(|message| {
            let appels = message
                .get("tool_calls")
                .and_then(Value::as_array)
                .filter(|appels| !appels.is_empty());
            if let Some(appels) = appels {
                renommes = HashMap::new();
                let nouveaux: Vec<Value> = appels
                    .iter()
                    .map(|appel| {
                        let origine = appel.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
                        let mut id = origine.clone();
                        while pris.contains(&id) {
                            let n = suivants.entry(origine.clone()).or_insert(2);
                            let suffixe = format!("_{n}");
                            let garde = 128usize.saturating_sub(suffixe.len());
                            id = format!("{}{suffixe}", crate::texte::debut(&origine, garde));
                            *n += 1;
                        }
                        pris.insert(id.clone());
                        if id == origine {
                            return appel.clone();
                        }
                        renommes.insert(origine, id.clone());
                        let mut copie = appel.clone();
                        if let Some(objet) = copie.as_object_mut() {
                            objet.insert("id".into(), Value::String(id));
                        }
                        copie
                    })
                    .collect();
                if renommes.is_empty() {
                    return message.clone();
                }
                let mut copie = message.clone();
                if let Some(objet) = copie.as_object_mut() {
                    objet.insert("tool_calls".into(), Value::Array(nouveaux));
                }
                return copie;
            }
            let resultat = message.get("role").and_then(Value::as_str) == Some("tool");
            let nouvel_id = message
                .get("tool_call_id")
                .and_then(Value::as_str)
                .and_then(|id| renommes.get(id));
            match (resultat, nouvel_id) {
                (true, Some(id)) => {
                    let mut copie = message.clone();
                    if let Some(objet) = copie.as_object_mut() {
                        objet.insert("tool_call_id".into(), Value::String(id.clone()));
                    }
                    copie
                }
                (true, None) | (false, _) => message.clone(),
            }
        })
        .collect()
}

/// Un message écrit par l'utilisateur, et non ajouté par l'application en son nom : `internal: true`, la seule valeur que la
/// conversation garde.
pub fn ecrit_par_l_utilisateur(message: &Value) -> bool {
    message.get("role").and_then(Value::as_str) == Some("user") && message.get("internal") != Some(&Value::Bool(true))
}

/// Ce que dit un message : ses mots, et les fichiers de ses images. Le même, qu'il vienne d'une page ou de la base.
pub fn mots_et_images(message: &Value) -> (String, Vec<&str>) {
    let parties = match message.get("content") {
        Some(Value::String(texte)) => return (texte.clone(), Vec::new()),
        Some(Value::Array(parties)) => parties.as_slice(),
        _ => &[],
    };
    let mots: Vec<&str> = parties.iter().filter_map(|partie| partie["text"].as_str()).collect();
    let images = parties.iter().filter(|partie| partie["type"] == "image_url");
    (
        mots.join("\n"),
        images.map(|image| image["file"].as_str().unwrap_or_default()).collect(),
    )
}

/// Le dernier message est de l'utilisateur, encore sans réponse.
pub fn attend_sa_reponse(messages: &[Value]) -> bool {
    messages.last().is_some_and(ecrit_par_l_utilisateur)
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    fn sans_image() -> Box<Image<'static>> {
        Box::new(|_, _| Err(probleme(Code::OriginalJointIntrouvable)))
    }

    #[test]
    fn qui_a_ecrit_le_message() {
        for (message, lui) in [
            (json!({"role": "user"}), true),
            (json!({"role": "user", "internal": false}), true),
            (json!({"role": "user", "internal": true}), false),
            (json!({"role": "assistant"}), false),
            (Value::Null, false),
        ] {
            assert_eq!(ecrit_par_l_utilisateur(&message), lui, "{message}");
        }
    }

    #[test]
    fn le_dernier_message_attend_sa_reponse() {
        let dit = json!({"role": "user", "content": "Un phare."});
        let note = json!({"role": "user", "internal": true});
        let reponse = json!({"role": "assistant", "content": "Voilà."});
        assert!(attend_sa_reponse(&[reponse.clone(), dit.clone()]));
        assert!(!attend_sa_reponse(&[dit.clone(), reponse]));
        assert!(!attend_sa_reponse(&[dit, note]));
        assert!(!attend_sa_reponse(&[]));
    }

    #[test]
    fn un_message_garde_sa_forme_exacte() {
        // Ce que l'ancien serveur écrit pour ces messages (`messages()` de lib/history.mjs, relu par Node).
        let entree = json!([
            {"content": "Bonjour « été » 🎬", "role": "user", "extra": 1},
            {"role": "assistant", "content": "", "reasoning_content": "pensé", "reasoning_seconds": 2.5, "planned": true,
             "tool_calls": [{"function": {"arguments": "{\"prompt\":\"a\",\"n\":2}", "name": "create_image"}, "type": "function", "id": "call_1"}]},
            {"tool_call_id": "call_1", "role": "tool", "content": "{\"run_id\":\"x\"}", "internal": true}
        ]);
        let sortie = normaliser(Some(&entree), &mut *sans_image()).unwrap();
        assert_eq!(
            serde_json::to_string(&sortie).unwrap(),
            r#"[{"role":"user","content":"Bonjour « été » 🎬"},{"role":"assistant","content":"","tool_calls":[{"id":"call_1","type":"function","function":{"name":"create_image","arguments":"{\"prompt\":\"a\",\"n\":2}"}}],"planned":true,"reasoning_seconds":3,"reasoning_content":"pensé"},{"role":"tool","content":"{\"run_id\":\"x\"}","tool_call_id":"call_1","internal":true}]"#
        );
    }

    /// Les étapes d'un tour, son bilan et son plan restent sur le message d'Axolithe quand la page enregistre la conversation ;
    /// ailleurs, ou mal formés, ils ne sont pas gardés.
    #[test]
    fn les_etapes_et_le_bilan_d_un_message_d_axolithe_sont_gardes_apres_ses_autres_champs() {
        let etapes = json!([{"genre": "pense", "ms": 4000, "resume": "Un phare."}, {"genre": "genere", "ms": 48000, "resume": "Krea 2"}]);
        let entree = json!([
            {"role": "user", "content": "Un phare.", "etapes": etapes},
            {"role": "assistant", "content": "", "etapes": etapes, "reasoning_content": "pensé", "reasoning_seconds": 4,
             "tool_calls": [{"function": {"arguments": "{}", "name": "create_image"}, "type": "function", "id": "call_1"}]},
            {"tool_call_id": "call_1", "role": "tool", "content": "{}", "etapes": etapes},
            {"role": "assistant", "content": "Voilà.", "etapes": [{"genre": "danse", "ms": 1}], "bilan": {"ms": 72000, "lus": 1760, "ecrits": 58},
             "taches": [{"texte": "Un phare", "etat": "faite"}, {"texte": "Annulée", "etat": "cancelled"}]},
            {"role": "user", "content": "Merci.", "bilan": {"ms": 1}, "taches": [{"texte": "Un phare", "etat": "faite"}]}
        ]);
        let sortie = normaliser(Some(&entree), &mut *sans_image()).unwrap();
        assert_eq!(
            serde_json::to_string(&sortie).unwrap(),
            r#"[{"role":"user","content":"Un phare."},{"role":"assistant","content":"","tool_calls":[{"id":"call_1","type":"function","function":{"name":"create_image","arguments":"{}"}}],"reasoning_seconds":4,"reasoning_content":"pensé","etapes":[{"genre":"pense","ms":4000,"resume":"Un phare."},{"genre":"genere","ms":48000,"resume":"Krea 2"}]},{"role":"tool","content":"{}","tool_call_id":"call_1"},{"role":"assistant","content":"Voilà.","bilan":{"ms":72000,"lus":1760,"ecrits":58},"taches":[{"texte":"Un phare","etat":"faite"}]},{"role":"user","content":"Merci."}]"#
        );
    }

    /// Ce que le serveur a écrit avec un message d'Axolithe survit, au caractère près, à une page qui l'enregistre.
    #[test]
    fn rien_de_la_trace_d_un_tour_ne_se_perd_quand_la_page_enregistre() {
        let message = json!({"role": "assistant", "content": "Voilà.",
            "etapes": [
                {"genre": "pense", "ms": 4000, "resume": "Un phare."},
                {"genre": "ecrit", "ms": 12, "resume": "a.txt", "appel": "call_1", "plus": 12, "moins": 3},
                {"genre": "ecrit", "ms": 9, "resume": "b.txt", "appel": "call_2", "plus": 4, "moins": 0, "cree": true},
                {"genre": "ecrit", "ms": 9, "resume": "c.txt", "issue": "refuse", "appel": "call_3"},
                {"genre": "attend", "ms": 900, "resume": "npm test", "appel": "call_4"},
                {"genre": "commande", "ms": 900, "resume": "npm test", "issue": "echec", "code": 1, "appel": "call_4"},
                {"genre": "delegue", "ms": 9000, "resume": "2 sous-agents", "appels": ["call_5", "call_6"]},
            ],
            "bilan": {"ms": 72000, "lus": 1760.5, "ecrits": 3.4},
        });
        let sortie = normaliser(Some(&json!([message])), &mut *sans_image()).unwrap();
        assert_eq!(sortie[0].to_string(), message.to_string());
    }

    #[test]
    fn une_image_est_ce_que_la_fonction_en_fait_avec_sa_reference() {
        let entree = json!([{"role": "user", "content": [
            {"type": "text", "text": "voici"},
            {"type": "image_url", "file": "a", "ref": "#ref2", "resource": "pas-un-id"}
        ]}]);
        let mut image = |partie: &Map<String, Value>, _: &Map<String, Value>| {
            let mut garde = Map::new();
            garde.insert("type".into(), json!("image_url"));
            garde.insert("file".into(), partie.get("file").cloned().unwrap_or(Value::Null));
            Ok(Some(garde))
        };
        let sortie = normaliser(Some(&entree), &mut image).unwrap();
        assert_eq!(
            serde_json::to_string(&sortie).unwrap(),
            r##"[{"role":"user","content":[{"type":"text","text":"voici"},{"type":"image_url","file":"a","ref":"#ref2"}]}]"##
        );
    }

    #[test]
    fn ce_qui_ne_se_lit_pas_est_refuse_en_mots() {
        let cas = [
            (json!([]), Code::HistoriqueInvalide),
            (
                json!([{"role": "system", "content": "x"}]),
                Code::RoleHistoriqueInvalide,
            ),
            (
                json!([{"role": "assistant", "content": [{"type": "text", "text": "x"}]}]),
                Code::ContenuHistoriqueInvalide,
            ),
            (
                json!([{"role": "tool", "content": "x", "tool_call_id": "a b"}]),
                Code::AppelIdInvalide,
            ),
            (
                json!([{"role": "assistant", "content": "", "tool_calls": [{"id": "a", "type": "function", "function": {"name": "rm_rf", "arguments": "{}"}}]}]),
                Code::AppelInvalide,
            ),
            (
                json!([{"role": "assistant", "content": "", "tool_calls": [{"id": "a", "type": "function", "function": {"name": "upscale", "arguments": "{"}}]}]),
                Code::ParametresAppelInvalides,
            ),
            (
                json!([{"role": "user", "content": [{"type": "video"}]}]),
                Code::ImagesHistoriqueInvalides,
            ),
        ];
        for (entree, code) in cas {
            assert_eq!(
                normaliser(Some(&entree), &mut *sans_image()).unwrap_err().code,
                code,
                "{entree}"
            );
        }
        let long = "x".repeat(200_001);
        assert_eq!(
            normaliser(Some(&json!([{"role": "user", "content": long}])), &mut *sans_image())
                .unwrap_err()
                .code,
            Code::TexteHistoriqueInvalide
        );
    }

    #[test]
    fn des_parametres_avec_un_demi_caractere_se_lisent_comme_en_javascript() {
        // Un prompt coupé au milieu d'un émoji, écrit par `JSON.stringify` : `JSON.parse` le relisait.
        let arguments = r#"{"prompt":"un renard \ud83c"}"#;
        let entree = json!([{"role": "assistant", "content": "", "tool_calls": [{"id": "a", "type": "function", "function": {"name": "create_image", "arguments": arguments}}]}]);
        let sortie = normaliser(Some(&entree), &mut *sans_image()).unwrap();
        assert_eq!(sortie[0]["tool_calls"][0]["function"]["arguments"], arguments);
    }

    #[test]
    fn chaque_appel_part_sous_un_identifiant_a_lui() {
        let appel = |id: &str| json!({"role": "assistant", "content": "", "tool_calls": [{"id": id, "type": "function", "function": {"name": "local_read_output", "arguments": "{}"}}]});
        let resultat = |id: &str| json!({"role": "tool", "content": "lu", "tool_call_id": id});
        let messages = [appel("f:0"), resultat("f:0"), appel("f:0"), resultat("f:0")];
        let uniques = appels_uniques(&messages);
        assert_eq!(uniques[0], messages[0]);
        assert_eq!(uniques[2]["tool_calls"][0]["id"], "f:0_2");
        assert_eq!(uniques[3]["tool_call_id"], "f:0_2");
    }
}
