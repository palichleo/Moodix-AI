//! La session gardée pour la page par une mise à jour ou « Redémarrer » (lib/update-session.mjs) : la conversation
//! ouverte, son brouillon, ses images et ses vidéos jointes, les conversations mises de côté sans l'historique, les
//! brouillons des autres conversations, et l'endroit où l'utilisateur en était (`page`, que la page seule lit). Ce que
//! la page envoie est normalisé (rien d'autre n'est gardé), écrit dans `update-session.json`, relu au lancement
//! suivant, puis effacé par la page. Une copie illisible est mise de côté (`update-session.rejected.json`), jamais
//! effacée : sans l'historique, c'est la seule copie de la conversation.

use std::fs;
use std::io;
use std::path::Path;

use axolithe_core::{Code, Probleme};
use serde_json::{Map, Value, json};

use crate::conversations;
use crate::js::{est_uuid, longueur};
use crate::messages::{MESSAGES_MAX, champs_natifs, reference_d_image};
use crate::texte::motifs;

pub const FICHIER: &str = "update-session.json";
pub const REFUSEE: &str = "update-session.rejected.json";
/// La taille d'une session gardée, au plus (40 Mo).
pub const TAILLE_MAX: usize = 40 * 1024 * 1024;
/// Les conversations mises de côté, ou les autres brouillons, au plus.
const AUTRES_MAX: usize = 100;

fn probleme(code: Code) -> Probleme {
    Probleme::new(code)
}

fn texte(valeur: Option<&Value>, max: usize) -> Result<String, Probleme> {
    match valeur {
        Some(Value::String(texte)) if longueur(texte) <= max => Ok(texte.clone()),
        Some(_) | None => Err(probleme(Code::SessionMajInvalide)),
    }
}

/// `data:image/(png|jpeg);base64,…`, 7 Mo au plus.
fn image(valeur: Option<&Value>) -> Result<String, Probleme> {
    let Some(Value::String(adresse)) = valeur else {
        return Err(probleme(Code::SessionMajImage));
    };
    let base = adresse
        .strip_prefix("data:image/png;base64,")
        .or_else(|| adresse.strip_prefix("data:image/jpeg;base64,"));
    let juste = base.is_some_and(|b| {
        let sans_fin = b.trim_end_matches('=');
        b.len() - sans_fin.len() <= 2
            && !sans_fin.is_empty()
            && sans_fin
                .bytes()
                .all(|o| o.is_ascii_alphanumeric() || o == b'+' || o == b'/')
    });
    if longueur(adresse) > 7 * 1024 * 1024 || !juste {
        return Err(probleme(Code::SessionMajImage));
    }
    Ok(adresse.clone())
}

/// Le fichier d'une image jointe gardée par l'historique (`original-<sha>.png|jpg|webp` ou `image-<sha>.png|jpg`).
fn garde(valeur: Option<&Value>) -> Option<String> {
    match valeur {
        Some(Value::String(nom)) if motifs::original().is_match(nom) || motifs::image_ancienne().is_match(nom) => {
            Some(nom.clone())
        }
        Some(_) | None => None,
    }
}

/// Une image : ses pixels (la copie du modèle) quand la page les a, son fichier quand elle en a un.
fn image_de(url: Option<&Value>, fichier: Option<&Value>) -> Result<Map<String, Value>, Probleme> {
    let nom = garde(fichier);
    let mut sortie = Map::new();
    if url.is_none()
        && let Some(nom) = nom
    {
        sortie.insert("file".into(), json!(nom));
        return Ok(sortie);
    }
    sortie.insert("url".into(), json!(image(url)?));
    if let Some(nom) = nom {
        sortie.insert("file".into(), json!(nom));
    }
    Ok(sortie)
}

fn projet(valeur: Option<&Value>) -> Option<String> {
    match valeur {
        Some(Value::String(id))
            if id == "inbox"
                || (!id.is_empty()
                    && id.len() <= 80
                    && id
                        .bytes()
                        .all(|o| o.is_ascii_digit() || o.is_ascii_lowercase() || o == b'-')) =>
        {
            Some(id.clone())
        }
        Some(_) | None => None,
    }
}

/// Les vidéos du brouillon : chacune telle que la page la fait, les autres laissées (un brouillon ne refuse jamais).
fn videos(valeur: Option<&Value>) -> Vec<Value> {
    let Some(Value::Array(liste)) = valeur else {
        return Vec::new();
    };
    liste
        .iter()
        .filter_map(Value::as_object)
        .filter(|v| {
            v.get("id").and_then(Value::as_str).is_some_and(est_uuid)
                && v.get("label")
                    .and_then(Value::as_str)
                    .is_some_and(|l| motifs::reference_label().is_match(l))
        })
        .take(64)
        .map(|v| {
            let nom = v
                .get("name")
                .and_then(Value::as_str)
                .filter(|n| longueur(n) <= 255)
                .unwrap_or_default();
            json!({ "id": v["id"], "label": v["label"], "name": nom })
        })
        .collect()
}

/// Les images d'une saisie : leurs pixels ou leur fichier, leur nom, leur « #ref ».
fn images_jointes(images: &[Value]) -> Result<Vec<Value>, Probleme> {
    images
        .iter()
        .map(|item| {
            let mut image = Map::new();
            image.insert("name".into(), json!(texte(item.get("name"), 255)?));
            image.extend(image_de(item.get("url"), item.get("file"))?);
            if let Some(o) = item.as_object() {
                image.extend(reference_d_image(o));
            }
            Ok(Value::Object(image))
        })
        .collect()
}

/// Le brouillon d'une autre conversation, ou de la nouvelle d'un projet (`conversationId` nul).
fn brouillon(entree: &Value) -> Result<Value, Probleme> {
    let conversation = entree.get("conversationId").unwrap_or(&Value::Null);
    let images = entree
        .get("images")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if !(conversation.is_null() || conversation.as_str().is_some_and(est_uuid)) || images.len() > 64 {
        return Err(probleme(Code::SessionMajInvalide));
    }
    Ok(json!({
        "conversationId": conversation,
        "projectId": projet(entree.get("projectId")).unwrap_or_else(|| "inbox".into()),
        "prompt": texte(entree.get("prompt"), 100_000)?,
        "images": images_jointes(&images)?,
        "videos": videos(entree.get("videos")),
    }))
}

fn message(entree: &Value) -> Result<Value, Probleme> {
    let Some(objet) = entree.as_object() else {
        return Err(probleme(Code::SessionMajMessage));
    };
    let role = objet.get("role").and_then(Value::as_str).unwrap_or_default();
    if !matches!(role, "user" | "assistant" | "tool") {
        return Err(probleme(Code::SessionMajMessage));
    }
    let contenu = match objet.get("content") {
        Some(Value::String(_)) => json!(texte(objet.get("content"), 200_000)?),
        Some(Value::Array(parties)) if role == "user" && parties.len() <= 65 => {
            let mut sorties = Vec::new();
            for partie in parties {
                let genre = partie.get("type").and_then(Value::as_str);
                if genre == Some("text") {
                    sorties.push(json!({ "type": "text", "text": texte(partie.get("text"), 200_000)? }));
                } else if genre == Some("image_url") {
                    let lue = image_de(partie.get("image_url").and_then(|i| i.get("url")), partie.get("file"))?;
                    let mut sortie = Map::new();
                    sortie.insert("type".into(), json!("image_url"));
                    if let Some(p) = partie.as_object() {
                        sortie.extend(reference_d_image(p));
                    }
                    if let Some(url) = lue.get("url") {
                        sortie.insert("image_url".into(), json!({ "url": url }));
                    }
                    if let Some(fichier) = lue.get("file") {
                        sortie.insert("file".into(), fichier.clone());
                    }
                    sorties.push(Value::Object(sortie));
                } else {
                    return Err(probleme(Code::SessionMajContenu));
                }
            }
            Value::Array(sorties)
        }
        Some(_) | None => return Err(probleme(Code::SessionMajContenu)),
    };
    let mut sortie = Map::new();
    sortie.insert("role".into(), json!(role));
    sortie.insert("content".into(), contenu);
    sortie.extend(champs_natifs(objet)?);
    if objet.get("internal") == Some(&Value::Bool(true)) {
        sortie.insert("internal".into(), json!(true));
    }
    if role == "assistant" && objet.get("planned") == Some(&Value::Bool(true)) {
        sortie.insert("planned".into(), json!(true));
    }
    if role == "assistant"
        && let Some(secondes) = objet.get("reasoning_seconds").and_then(Value::as_f64)
        && secondes.is_finite()
        && secondes > 0.0
    {
        sortie.insert(
            "reasoning_seconds".into(),
            crate::js::nombre(crate::js::arrondi(secondes)),
        );
    }
    if objet.contains_key("reasoning_content") {
        sortie.insert(
            "reasoning_content".into(),
            json!(texte(objet.get("reasoning_content"), 200_000)?),
        );
    }
    if role == "assistant"
        && let Some(etapes) = crate::etapes::gardees(objet)
    {
        sortie.insert(crate::etapes::CHAMP.into(), etapes);
    }
    if role == "assistant"
        && let Some(bilan) = crate::bilan::garde(objet)
    {
        sortie.insert(crate::bilan::CHAMP.into(), bilan);
    }
    if role == "assistant"
        && let Some(taches) = crate::taches::gardees(objet)
    {
        sortie.insert(crate::taches::CHAMP.into(), taches);
    }
    if let Some(allege) = crate::allege::garde(objet) {
        sortie.insert(crate::allege::CHAMP.into(), allege);
    }
    if let Some(refaire) = crate::refaire::garde(objet) {
        sortie.insert(crate::refaire::CHAMP.into(), refaire);
    }
    // Une création qui n'est pas allée au bout : ses réglages, et où elle en était.
    if let Some(reprise) = crate::a_reprendre::garde(objet) {
        sortie.insert(crate::a_reprendre::CHAMP.into(), reprise);
    }
    if let Some(part) = crate::a_reprendre::part(objet) {
        sortie.insert(crate::a_reprendre::PART.into(), part);
    }
    if let Some(suite) = crate::suite::garde(objet) {
        sortie.insert(crate::suite::CHAMP.into(), suite);
    }
    Ok(Value::Object(sortie))
}

/// `updateSession` : la session telle que la page l'envoie, normalisée.
pub fn normaliser(entree: &Value) -> Result<Value, Probleme> {
    let invalide = || probleme(Code::SessionMajInvalide);
    let objet = entree.as_object().ok_or_else(invalide)?;
    let messages = objet.get("messages").and_then(Value::as_array).ok_or_else(invalide)?;
    let images = objet.get("images").and_then(Value::as_array).ok_or_else(invalide)?;
    let conversation = objet.get("conversationId").ok_or_else(invalide)?;
    let conversation_valide = conversation.is_null() || conversation.as_str().is_some_and(est_uuid);
    if messages.len() > MESSAGES_MAX || images.len() > 64 || !conversation_valide {
        return Err(invalide());
    }
    let mut archive: Option<Map<String, Value>> = None;
    let mut queue = false;
    match objet.get("archiveSnapshot") {
        None | Some(Value::Null) => {}
        Some(instantane) => {
            let incomplet = instantane
                .get("incomplete")
                .and_then(Value::as_bool)
                .ok_or_else(|| probleme(Code::SessionMajEtat))?;
            queue = instantane.get("tail").is_some_and(Value::is_array);
            let ses_messages = if queue {
                &instantane["tail"]
            } else {
                &instantane["messages"]
            };
            let mut copie = objet.clone();
            copie.insert("messages".into(), ses_messages.clone());
            copie.insert("archiveSnapshot".into(), Value::Null);
            let lus = normaliser(&Value::Object(copie))?["messages"].clone();
            let mut a = Map::new();
            a.insert("messages".into(), lus);
            a.insert("incomplete".into(), json!(incomplet));
            archive = Some(a);
        }
    }
    let mut sortie = Map::new();
    sortie.insert(
        "archiveSnapshot".into(),
        archive.clone().map_or(Value::Null, Value::Object),
    );
    if let Some(consignes) = objet.get("conversationInstructions") {
        let valeur = if consignes.is_null() {
            Value::Null
        } else {
            json!(conversations::consignes(Some(consignes))?)
        };
        sortie.insert("conversationInstructions".into(), valeur);
    }
    sortie.insert("conversationId".into(), conversation.clone());
    sortie.insert("prompt".into(), json!(texte(objet.get("prompt"), 100_000)?));
    sortie.insert("title".into(), json!(texte(objet.get("title"), 200_000)?));
    sortie.insert(
        "thinking".into(),
        json!(objet.get("thinking") == Some(&Value::Bool(true))),
    );
    sortie.insert("images".into(), Value::Array(images_jointes(images)?));
    sortie.insert("videos".into(), Value::Array(videos(objet.get("videos"))));
    let normalises = messages.iter().map(message).collect::<Result<Vec<_>, _>>()?;
    if queue && let Some(a) = archive.as_mut() {
        let mut tous = normalises.clone();
        if let Some(Value::Array(fin)) = a.get("messages") {
            tous.extend(fin.iter().cloned());
        }
        a.insert("messages".into(), Value::Array(tous));
    }
    sortie.insert("messages".into(), Value::Array(normalises));
    if let Some(a) = archive {
        if a.get("messages")
            .and_then(Value::as_array)
            .is_some_and(|m| m.len() > MESSAGES_MAX)
        {
            return Err(probleme(Code::SessionMajTropDeMessages));
        }
        sortie.insert("archiveSnapshot".into(), Value::Object(a));
    }
    if let Some(revision) = objet.get("revision").and_then(Value::as_u64)
        && objet.get("revision").is_some_and(|r| r.is_u64())
    {
        sortie.insert("revision".into(), json!(revision));
    }
    if let Some(projet) = projet(objet.get("projectId")) {
        sortie.insert("projectId".into(), json!(projet));
    }
    // (`aside`, une seule : la session d'un Axolithe d'avant, relue par celui-ci.)
    if let Some(cote) = objet.get("aside").filter(|cote| !cote.is_null()) {
        sortie.insert("aside".into(), mise_de_cote(cote)?);
    }
    for (cle, lire) in [
        ("asides", mise_de_cote as fn(&Value) -> Result<Value, Probleme>),
        ("brouillons", brouillon),
    ] {
        match objet.get(cle) {
            None | Some(Value::Null) => {}
            Some(Value::Array(liste)) if liste.len() <= AUTRES_MAX => {
                sortie.insert(
                    cle.into(),
                    liste.iter().map(lire).collect::<Result<Vec<_>, _>>()?.into(),
                );
            }
            Some(_) => return Err(invalide()),
        }
    }
    if let Some(page @ Value::Object(_)) = objet.get("page") {
        sortie.insert("page".into(), page.clone());
    }
    Ok(Value::Object(sortie))
}

/// Une conversation mise de côté : une session comme l'autre, dans son projet, sans rien à côté d'elle.
fn mise_de_cote(cote: &Value) -> Result<Value, Probleme> {
    let mut garde = cote
        .as_object()
        .filter(|cote| cote.get("conversationId").is_some_and(|c| !c.is_null() && c != ""))
        .cloned()
        .ok_or_else(|| probleme(Code::SessionMajInvalide))?;
    for cle in ["revision", "aside", "asides", "brouillons", "page"] {
        garde.remove(cle);
    }
    let son_projet = projet(garde.get("projectId")).unwrap_or_else(|| "inbox".into());
    let mut lu = normaliser(&Value::Object(garde))?;
    lu["projectId"] = json!(son_projet);
    Ok(lu)
}

/// `compactSession` (public/fenetre/reprise.mjs) : la fin de l'archive seulement, quand son début est la conversation.
pub fn compacter(mut session: Value) -> Value {
    let messages = session["messages"].as_array().cloned().unwrap_or_default();
    let Some(instantane) = session.get("archiveSnapshot").and_then(Value::as_object) else {
        return session;
    };
    let Some(siens) = instantane.get("messages").and_then(Value::as_array) else {
        return session;
    };
    if siens.len() < messages.len() || siens.iter().zip(&messages).any(|(a, b)| a != b) {
        return session;
    }
    let incomplet = instantane.get("incomplete").cloned().unwrap_or(Value::Bool(false));
    let fin: Vec<Value> = siens[messages.len()..].to_vec();
    session["archiveSnapshot"] = json!({ "incomplete": incomplet, "tail": fin });
    session
}

/// Un fichier qui vient d'être écrit peut être tenu un instant par un autre programme (un antivirus) : redemandé, il n'est
/// jamais pris pour une copie illisible, mise de côté.
fn patiemment<T>(lire: impl Fn() -> io::Result<T>) -> io::Result<T> {
    for essai in 1..axolithe_core::fichiers::ESSAIS_DONNEES {
        match lire() {
            Err(erreur) if axolithe_core::fichiers::refus_passager(&erreur) => {
                std::thread::sleep(std::time::Duration::from_millis(u64::from(essai) * 20));
            }
            autre => return autre,
        }
    }
    lire()
}

/// La session gardée, relue (`readUpdateSession`) ; rien s'il n'y en a pas.
pub fn lire(donnees: &Path) -> Result<Option<Value>, Probleme> {
    let chemin = donnees.join(FICHIER);
    let info = match fs::symlink_metadata(&chemin) {
        Ok(info) => info,
        Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(erreur) => return Err(Probleme::interne(erreur)),
    };
    let unique = patiemment(|| axolithe_core::fichiers::nombre_de_noms(&chemin)).map_err(Probleme::interne)? == 1;
    if !info.is_file() || info.file_type().is_symlink() || !unique || info.len() > TAILLE_MAX as u64 {
        return Err(probleme(Code::SessionMajCopieInvalide));
    }
    let octets = patiemment(|| fs::read(&chemin)).map_err(Probleme::interne)?;
    let gardee: Value = serde_json::from_slice(&octets).map_err(|_| probleme(Code::SessionMajCopieInvalide))?;
    let mut lue = normaliser(&gardee)?;
    if let Some(o) = lue.as_object_mut() {
        let galerie = gardee
            .get("gallery")
            .filter(|g| g.is_array())
            .cloned()
            .unwrap_or(json!([]));
        o.insert("gallery".into(), galerie);
        if gardee.get("restarted") == Some(&Value::Bool(true)) {
            o.insert("restarted".into(), json!(true));
        }
    }
    Ok(Some(lue))
}

/// `keptUpdateSession` : relue autant qu'elle se lit ; une copie refusée est mise de côté sous un autre nom.
pub fn gardee(donnees: &Path) -> Option<Value> {
    match lire(donnees) {
        Ok(lue) => lue,
        Err(probleme) => {
            tracing::warn!("Copie de reprise illisible : {probleme}");
            if probleme.code != Code::ErreurInattendue {
                let _ = axolithe_core::fichiers::renommer_avec_reessai(
                    &donnees.join(FICHIER),
                    &donnees.join(REFUSEE),
                    axolithe_core::fichiers::ESSAIS_DONNEES,
                );
            }
            None
        }
    }
}

/// Écrit la session (déjà normalisée), 40 Mo au plus.
pub fn ecrire(donnees: &Path, session: &Value) -> Result<(), Probleme> {
    let octets = serde_json::to_vec(session).map_err(Probleme::interne)?;
    if octets.len() > TAILLE_MAX {
        return Err(probleme(Code::SessionMajTropLourde));
    }
    axolithe_core::fichiers::ecrire_entier(&donnees.join(FICHIER), &octets).map_err(Probleme::interne)
}

pub fn effacer(donnees: &Path) {
    let _ = fs::remove_file(donnees.join(FICHIER));
}

/// La conversation `id` s'efface pour de bon : une session gardée qui la tient encore part, la copie illisible aussi. Faux : à
/// reprendre plus tard.
pub fn oublier(donnees: &Path, id: &str) -> bool {
    [FICHIER, REFUSEE].iter().all(|nom| {
        let chemin = donnees.join(nom);
        let tient = |octets: Vec<u8>| octets.windows(id.len()).any(|bout| bout == id.as_bytes());
        !fs::read(&chemin).is_ok_and(tient) || fs::remove_file(&chemin).is_ok()
    })
}

#[cfg(test)]
mod essais {
    use super::*;

    const ID: &str = "123e4567-e89b-42d3-a456-426614174000";

    #[test]
    fn la_session_garde_ce_que_la_page_a_fait_et_rien_d_autre() {
        let entree = json!({
            "conversationId": ID, "prompt": "brouillon", "title": "Titre", "thinking": true, "intrus": 1,
            "images": [{ "name": "a.png", "file": format!("original-{}.png", "a".repeat(64)), "ref": "#ref2" }],
            "videos": [{ "id": ID, "label": "#ref3", "name": "v.mp4" }, { "id": "mauvais", "label": "#ref1" }],
            "messages": [
                { "role": "user", "content": [{ "type": "text", "text": "bonjour" }] },
                { "role": "assistant", "content": "salut", "planned": true, "reasoning_seconds": 2.6,
                  "etapes": [{ "genre": "pense", "ms": 2600, "resume": "Un salut." }, { "genre": "inconnu", "ms": 1 }],
                  "bilan": { "ms": 3100, "ecrits": 58, "intrus": 1 },
                  "taches": [{ "texte": "Saluer", "etat": "faite" }, { "texte": "", "etat": "a-faire" }] }
            ],
            "revision": 4, "projectId": "inbox",
        });
        let lue = normaliser(&entree).unwrap();
        assert_eq!(
            lue["images"][0],
            json!({ "name": "a.png", "file": format!("original-{}.png", "a".repeat(64)), "ref": "#ref2" })
        );
        assert_eq!(lue["videos"].as_array().unwrap().len(), 1);
        assert_eq!(lue["messages"][1]["reasoning_seconds"], json!(3));
        // Les étapes du tour restent avec le message d'Axolithe, celles qui ont leur forme.
        assert_eq!(
            lue["messages"][1]["etapes"],
            json!([{ "genre": "pense", "ms": 2600, "resume": "Un salut." }])
        );
        assert!(lue["messages"][0].get("etapes").is_none());
        // Le bilan de son tour aussi.
        assert_eq!(lue["messages"][1]["bilan"], json!({ "ms": 3100, "ecrits": 58 }));
        // Et son plan, les étapes qui ont leur forme.
        assert_eq!(
            lue["messages"][1]["taches"],
            json!([{ "texte": "Saluer", "etat": "faite" }])
        );
        assert_eq!(lue["revision"], json!(4));
        assert!(lue.get("intrus").is_none());
        assert_eq!(lue["archiveSnapshot"], Value::Null);
    }

    #[test]
    fn les_autres_brouillons_et_l_endroit_ou_on_en_etait_reviennent() {
        let entree = json!({
            "conversationId": ID, "prompt": "ici", "title": "", "images": [], "messages": [],
            "brouillons": [
                { "conversationId": "123e4567-e89b-42d3-a456-426614174001", "projectId": "phare", "prompt": "ailleurs",
                  "images": [{ "name": "a.png", "url": "data:image/png;base64,AAAA", "intrus": 1 }],
                  "videos": [{ "id": ID, "label": "#ref3", "name": "v.mp4" }] },
                { "conversationId": null, "projectId": "inbox", "prompt": "une nouvelle" }
            ],
            "asides": [{ "conversationId": "123e4567-e89b-42d3-a456-426614174002", "projectId": "phare", "prompt": "",
                         "title": "De côté", "images": [], "messages": [{ "role": "user", "content": "a" }], "revision": 3 }],
            "page": { "vue": "studio", "studio": { "mode": "video" } },
        });
        let lue = normaliser(&entree).unwrap();
        assert_eq!(
            lue["brouillons"][0],
            json!({ "conversationId": "123e4567-e89b-42d3-a456-426614174001", "projectId": "phare", "prompt": "ailleurs",
                    "images": [{ "name": "a.png", "url": "data:image/png;base64,AAAA" }],
                    "videos": [{ "id": ID, "label": "#ref3", "name": "v.mp4" }] })
        );
        assert_eq!(lue["brouillons"][1]["prompt"], "une nouvelle");
        assert_eq!(lue["asides"][0]["title"], "De côté");
        assert_eq!(lue["asides"][0]["projectId"], "phare");
        assert!(lue["asides"][0].get("revision").is_none());
        assert_eq!(lue["page"], entree["page"]);
        // Relue au retour, elle est la même.
        assert_eq!(normaliser(&lue).unwrap(), lue);
        let mut mauvaise = entree;
        mauvaise["brouillons"][0]["conversationId"] = json!("../ailleurs");
        assert_eq!(normaliser(&mauvaise).unwrap_err().code, Code::SessionMajInvalide);
    }

    #[test]
    fn une_session_douteuse_est_refusee_avec_sa_phrase() {
        let base = json!({ "conversationId": null, "prompt": "", "title": "", "images": [], "messages": [] });
        assert!(normaliser(&base).is_ok());
        let mut mauvaise = base.clone();
        mauvaise["messages"] = json!([{ "role": "system", "content": "x" }]);
        assert_eq!(normaliser(&mauvaise).unwrap_err().code, Code::SessionMajMessage);
        let mut image = base.clone();
        image["images"] = json!([{ "name": "x", "url": "data:image/gif;base64,AAAA" }]);
        assert_eq!(normaliser(&image).unwrap_err().code, Code::SessionMajImage);
        let mut etat = base;
        etat["archiveSnapshot"] = json!({ "messages": [] });
        assert_eq!(normaliser(&etat).unwrap_err().code, Code::SessionMajEtat);
    }

    #[test]
    fn l_archive_compactee_se_relit_entiere() {
        let messages = json!([{ "role": "user", "content": "a" }]);
        let session = json!({
            "conversationId": ID, "prompt": "", "title": "", "images": [], "messages": messages,
            "archiveSnapshot": { "incomplete": false, "messages": [{ "role": "user", "content": "a" }, { "role": "assistant", "content": "b" }] }
        });
        let compacte = compacter(normaliser(&session).unwrap());
        assert_eq!(compacte["archiveSnapshot"]["tail"].as_array().unwrap().len(), 1);
        let relue = normaliser(&compacte).unwrap();
        assert_eq!(relue["archiveSnapshot"]["messages"].as_array().unwrap().len(), 2);
        assert!(relue["archiveSnapshot"].get("tail").is_none());
    }

    #[cfg(windows)]
    #[test]
    fn une_copie_tenue_un_instant_par_un_autre_programme_est_attendue() {
        use std::os::windows::fs::OpenOptionsExt;
        let ici = tempfile::tempdir().unwrap();
        let session = json!({ "conversationId": ID, "prompt": "gardé", "title": "", "images": [], "messages": [] });
        ecrire(ici.path(), &normaliser(&session).unwrap()).unwrap();
        let tenu = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(ici.path().join(FICHIER))
            .unwrap();
        let lacher = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(150));
            drop(tenu);
        });
        assert_eq!(gardee(ici.path()).unwrap()["prompt"], "gardé");
        assert!(!ici.path().join(REFUSEE).exists());
        lacher.join().unwrap();
    }

    #[test]
    fn une_copie_illisible_est_mise_de_cote() {
        let ici = tempfile::tempdir().unwrap();
        fs::write(ici.path().join(FICHIER), b"{pas du json").unwrap();
        assert_eq!(gardee(ici.path()), None);
        assert!(ici.path().join(REFUSEE).is_file());
        assert!(!ici.path().join(FICHIER).exists());
        assert_eq!(gardee(ici.path()), None);
    }
}
