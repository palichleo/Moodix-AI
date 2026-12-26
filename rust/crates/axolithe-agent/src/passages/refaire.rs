//! « Refaire » de la fenêtre d'une prise (lib/remake.mjs, public/take-remake.mjs) : la même création de nouveau, avec
//! une nouvelle graine, d'après ce que la fiche de la prise en garde. Ses arguments tels qu'ils ont été faits
//! (`replay_args`), ce que l'utilisateur y a changé (`user_overrides`), ses LoRA, sa caméra ; un clip filmé de
//! nouveau d'une autre caméra : sa caméra et son clip. Ce qui se lit ici ; le moteur des outils le propose.

use axolithe_core::{Code, Probleme};
use axolithe_store::js;
use serde_json::{Map, Value, json};

/// Pourquoi la fiche d'une prise ne la laisse pas refaire (`remakeHeld`), rien quand elle le laisse : une prise
/// d'avant le moteur d'Axolithe (ou dont les arguments n'ont pas été gardés), ou un clip guidé par la maquette du
/// Studio dont le guide n'a pas été gardé avec lui (il se dessine là).
pub fn retenue(fiche: &Value) -> Option<Probleme> {
    let parametres = fiche.get("parameters");
    let gardes = parametres.and_then(|p| p.get("replay_args"));
    if fiche.get("provider").and_then(Value::as_str) != Some("native")
        || !gardes.and_then(|g| g.get("workflow_id")).is_some_and(Value::is_string)
    {
        return Some(Probleme::new(Code::RefaireAncienne));
    }
    if guidee(parametres) && !parametres.and_then(|p| p.get("guide")).is_some_and(Value::is_string) {
        return Some(Probleme::new(Code::RefaireMaquette));
    }
    None
}

/// Un clip guidé par la maquette du Studio.
pub fn guidee(parametres: Option<&Value>) -> bool {
    js::vrai(parametres.and_then(|p| p.get("maquette")))
}

/// Le verbe avec lequel une prise a été demandée (`remakeVerb`), relu de son modèle et des rôles de ses pièces : la
/// seule tâche de sa famille, sinon (LTX 2.5, MiniMax H3) la suite d'un clip quand une de ses pièces est le clip
/// qu'elle continue. `null` quand sa famille n'en a aucune ; refusé pour une famille inconnue.
pub fn verbe(fiche: &Value, workflow: &Value, manifestes: &Map<String, Value>) -> Result<Value, Probleme> {
    let manifeste = workflow
        .get("pipeline")
        .and_then(Value::as_str)
        .and_then(|nom| manifestes.get(nom))
        .ok_or_else(|| Probleme::new(Code::PipelineNonPrisEnCharge))?;
    let taches = manifeste
        .get("tasks")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default();
    if taches.len() <= 1 {
        return Ok(taches.first().cloned().unwrap_or(Value::Null));
    }
    let roles = manifeste.get("roles");
    let suit = fiche
        .get("parameters")
        .and_then(|p| p.get("references"))
        .and_then(Value::as_array)
        .is_some_and(|references| {
            references.iter().any(|reference| {
                let role = reference.get("role").map_or_else(|| "undefined".to_string(), chaine);
                roles
                    .and_then(|r| r.get(&role))
                    .and_then(|r| r.get("as"))
                    .and_then(Value::as_str)
                    == Some("source")
            })
        });
    let verbe = json!(if suit { "extend_video" } else { "create_video" });
    Ok(if taches.contains(&verbe) {
        verbe
    } else {
        taches[0].clone()
    })
}

/// Une valeur comme clé d'objet (`String(valeur)`).
fn chaine(valeur: &Value) -> String {
    match valeur {
        Value::String(texte) => texte.clone(),
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_) => {
            super::studio::chaine_js(valeur)
        }
    }
}

/// `{ ...valeur }` : un objet copié ; une liste ou un texte, par rangs ; toute autre chose, rien.
fn etale(valeur: Option<&Value>) -> Map<String, Value> {
    match valeur {
        Some(Value::Object(objet)) => objet.clone(),
        Some(Value::Array(liste)) => liste
            .iter()
            .enumerate()
            .map(|(rang, v)| (rang.to_string(), v.clone()))
            .collect(),
        Some(Value::String(texte)) => texte
            .encode_utf16()
            .enumerate()
            .map(|(rang, unite)| (rang.to_string(), json!(String::from_utf16_lossy(&[unite]))))
            .collect(),
        Some(Value::Null | Value::Bool(_) | Value::Number(_)) | None => Map::new(),
    }
}

/// Les arguments de « Changer la caméra » d'un clip filmé de nouveau, comme le Studio les a demandés
/// (`refilmAgain`) : son clip, la caméra de sa fin (et de son début, et le point autour duquel elle tournait), la
/// taille à laquelle il a été filmé. `null` quand sa fiche ne les dit pas.
pub fn refilm_de_nouveau(fiche: &Value) -> Value {
    let parametres = fiche.get("parameters");
    let feuille = parametres.and_then(|p| p.get("refilm"));
    let champ = |cle: &str| feuille.and_then(|f| f.get(cle)).filter(|v| js::vrai(Some(v)));
    let clip = parametres
        .and_then(|p| p.get("references"))
        .and_then(Value::as_array)
        .and_then(|references| {
            references.iter().find(|reference| {
                reference.get("role").and_then(Value::as_str) == Some("refilm_source")
                    && js::vrai(reference.get("output_id"))
            })
        });
    let (Some(clip), Some(camera)) = (clip, champ("camera")) else {
        return Value::Null;
    };
    let mut source = Map::new();
    source.insert("output".into(), clip.get("output_id").cloned().unwrap_or(Value::Null));
    if js::entier(clip.get("output_index")).is_some_and(|rang| rang != 0) {
        source.insert("index".into(), clip["output_index"].clone());
    }
    if js::vrai(clip.get("output_conversation")) {
        source.insert("conversation".into(), clip["output_conversation"].clone());
    }
    let mut arguments = Map::new();
    arguments.insert("source".into(), Value::Object(source));
    arguments.insert("camera".into(), Value::Object(etale(Some(camera))));
    if let Some(debut) = champ("camera_start") {
        arguments.insert("camera_start".into(), Value::Object(etale(Some(debut))));
    }
    if let Some(pivot) = champ("pivot") {
        arguments.insert("pivot".into(), Value::Object(etale(Some(pivot))));
    }
    let cote = |cle: &str| {
        parametres
            .and_then(|p| p.get(cle))
            .filter(|v| js::entier(Some(v)).is_some())
    };
    if let (Some(largeur), Some(hauteur)) = (cote("width"), cote("height")) {
        arguments.insert("size".into(), json!({ "width": largeur, "height": hauteur }));
    }
    Value::Object(arguments)
}

/// Les arguments d'une prise refaite (`remakeArgs`) : ceux avec lesquels elle a été faite, sans sa graine (une
/// nouvelle est tirée), sans la série dont elle était une image et sans le brouillon qu'elle a promu.
pub fn arguments(fiche: &Value) -> Value {
    let gardes = fiche
        .get("parameters")
        .and_then(|p| p.get("replay_args"))
        .filter(|g| !g.is_null());
    let mut gardes = etale(gardes);
    for cle in ["seed", "series", "reuse_output"] {
        gardes.shift_remove(cle);
    }
    Value::Object(gardes)
}

/// Ce que l'utilisateur avait changé sur une prise, sa graine retirée (`remakeOverrides`) : redonné à la nouvelle.
pub fn changements(fiche: &Value) -> Value {
    let changes = fiche
        .get("parameters")
        .and_then(|p| p.get("user_overrides"))
        .filter(|g| !g.is_null());
    let mut changes = etale(changes);
    changes.shift_remove("seed");
    Value::Object(changes)
}

#[cfg(test)]
mod essais {
    use super::*;
    use crate::passages::essais_communs::manifestes;

    #[test]
    fn une_prise_se_refait_avec_ses_arguments_sans_sa_graine() {
        let fiche = json!({
            "provider": "native",
            "parameters": {
                "replay_args": { "workflow_id": "w", "prompt": "Un renard", "seed": 4, "series": 3, "reuse_output": "x" },
                "user_overrides": { "seed": 9, "steps": 8 },
            },
        });
        assert!(retenue(&fiche).is_none());
        assert_eq!(arguments(&fiche), json!({ "workflow_id": "w", "prompt": "Un renard" }));
        assert_eq!(changements(&fiche), json!({ "steps": 8 }));
        assert_eq!(arguments(&json!({})), json!({}));
        let ancienne = json!({ "provider": "comfy", "parameters": {} });
        assert_eq!(
            retenue(&ancienne).unwrap().texte(),
            "Cette prise est trop ancienne : ses réglages n’ont pas tous été gardés."
        );
        let guidee =
            json!({ "provider": "native", "parameters": { "replay_args": { "workflow_id": "w" }, "maquette": true } });
        assert_eq!(
            retenue(&guidee).unwrap().texte(),
            "Refaites-la dans le Studio : le relief qui l’a guidée se dessine là."
        );
        // Son guide gardé avec elle, elle se refait.
        let mut gardee = guidee;
        gardee["parameters"]["guide"] = json!("clip-1");
        assert!(retenue(&gardee).is_none());
        assert_eq!(
            Probleme::new(Code::RefaireModele).avec("nom", "LTX 2.5").texte(),
            "LTX 2.5 n’est plus là : cette prise ne peut pas être refaite."
        );
    }

    #[test]
    fn le_verbe_se_relit_de_la_famille_et_des_roles() {
        let m = manifestes();
        let ltx = json!({ "pipeline": "ltx25" });
        let suite = m["ltx25"]["roles"]
            .as_object()
            .unwrap()
            .iter()
            .find(|(_, role)| role["as"] == "source")
            .map(|(nom, _)| nom.clone())
            .unwrap();
        let fiche = json!({ "parameters": { "references": [{ "role": suite }] } });
        assert_eq!(verbe(&fiche, &ltx, m).unwrap(), "extend_video");
        assert_eq!(verbe(&json!({}), &ltx, m).unwrap(), "create_video");
        assert_eq!(
            verbe(&json!({}), &json!({ "pipeline": "krea2" }), m).unwrap(),
            "create_image"
        );
        assert_eq!(
            verbe(&json!({}), &json!({ "pipeline": "nope" }), m)
                .unwrap_err()
                .texte(),
            "Cet Axolithe ne connaît pas ce modèle : mettez Axolithe à jour, ou choisissez un autre modèle dans le Studio."
        );
    }

    #[test]
    fn un_clip_filme_de_nouveau_garde_sa_camera_et_son_clip() {
        let fiche = json!({
            "parameters": {
                "width": 768,
                "height": 448,
                "refilm": { "camera": { "azimuth": 30, "elevation": 10, "distance": 1 }, "pivot": { "x": 0.5, "y": 0.5 } },
                "references": [{ "role": "refilm_source", "output_id": "o", "output_index": 2, "output_conversation": "c" }],
            },
        });
        assert_eq!(
            refilm_de_nouveau(&fiche),
            json!({
                "source": { "output": "o", "index": 2, "conversation": "c" },
                "camera": { "azimuth": 30, "elevation": 10, "distance": 1 },
                "pivot": { "x": 0.5, "y": 0.5 },
                "size": { "width": 768, "height": 448 },
            })
        );
        assert_eq!(
            refilm_de_nouveau(&json!({ "parameters": { "refilm": {} } })),
            Value::Null
        );
    }
}
