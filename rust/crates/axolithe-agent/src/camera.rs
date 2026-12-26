//! La caméra d'une création, choisie à la main dans le Studio (public/camera.mjs, ce que le serveur en lit) : un
//! mouvement d'une liste fermée et sa vitesse pour une vidéo, ou l'angle d'une image ; une phrase fixe ajoutée à la
//! fin du prompt, là seulement où le prompt est celui de l'utilisateur. Le prompt gardé reste celui qu'il a écrit ; la
//! phrase est à côté (`camera_prompt`).

use axolithe_core::json::espace;
use serde_json::{Map, Value, json};

/// Les familles dont le prompt dit la caméra d'une vidéo, et les verbes où elle se dit.
pub const FAMILLES_CAMERA: [&str; 4] = ["ltx25", "wan22", "minimax_h3", "pi_h3"];
pub const VERBES_CAMERA: [&str; 1] = ["create_video"];

/// Un modèle qui prend la caméra du Studio comme une phrase de son prompt (`takesCamera`).
pub fn prend_la_camera(famille: &str, verbe: &str) -> bool {
    FAMILLES_CAMERA.contains(&famille) && VERBES_CAMERA.contains(&verbe)
}

const ORBITE_RATE: &str = "Pas fiable par les mots seuls : à l’essai, la caméra est restée fixe.";
const GRUE_RATEE: &str = "Pas fiable par les mots seuls : à l’essai, la caméra a fini en plongée.";

/// Un mouvement de la liste : son nom, ses mots (avec une vitesse) ou sa phrase entière, s'il est féminin, pourquoi il
/// n'est pas proposé.
struct Mouvement {
    id: &'static str,
    nom: &'static str,
    mots: Option<&'static str>,
    entiere: Option<&'static str>,
    elle: bool,
    eteint: Option<&'static str>,
}

const fn mouvement(id: &'static str, nom: &'static str, mots: &'static str) -> Mouvement {
    Mouvement {
        id,
        nom,
        mots: Some(mots),
        entiere: None,
        elle: false,
        eteint: None,
    }
}

const fn entier(id: &'static str, nom: &'static str, phrase: &'static str) -> Mouvement {
    Mouvement {
        id,
        nom,
        mots: None,
        entiere: Some(phrase),
        elle: false,
        eteint: None,
    }
}

const fn feminin(id: &'static str, nom: &'static str, mots: &'static str, eteint: &'static str) -> Mouvement {
    Mouvement {
        id,
        nom,
        mots: Some(mots),
        entiere: None,
        elle: true,
        eteint: Some(eteint),
    }
}

const MOUVEMENTS: [Mouvement; 17] = [
    entier(
        "static",
        "Fixe",
        "The camera stays perfectly still, a locked-off static shot.",
    ),
    mouvement("dolly_in", "Travelling avant", "dollies in"),
    mouvement("dolly_out", "Travelling arrière", "dollies out"),
    mouvement("truck_left", "Travelling latéral gauche", "trucks to the left"),
    mouvement("truck_right", "Travelling latéral droit", "trucks to the right"),
    mouvement("pan_left", "Panoramique gauche", "pans to the left"),
    mouvement("pan_right", "Panoramique droit", "pans to the right"),
    mouvement("tilt_up", "Panoramique vers le haut", "tilts up"),
    mouvement("tilt_down", "Panoramique vers le bas", "tilts down"),
    feminin("crane_up", "Grue montante", "cranes up", GRUE_RATEE),
    feminin("crane_down", "Grue descendante", "cranes down", GRUE_RATEE),
    mouvement("zoom_in", "Zoom avant", "zooms in"),
    mouvement("zoom_out", "Zoom arrière", "zooms out"),
    feminin(
        "orbit_left",
        "Orbite gauche",
        "orbits around the subject to the left",
        ORBITE_RATE,
    ),
    feminin(
        "orbit_right",
        "Orbite droite",
        "orbits around the subject to the right",
        ORBITE_RATE,
    ),
    entier(
        "handheld",
        "À l’épaule",
        "Handheld camera, with a slight natural shake.",
    ),
    entier(
        "follow",
        "Suivi du sujet",
        "The camera follows the subject, keeping it in frame.",
    ),
];

/// Les vitesses d'un mouvement : leur identifiant, l'adverbe de la phrase, ce que la page dit (masculin, féminin).
pub const VITESSES: [(&str, &str, [&str; 2]); 3] = [
    ("slow", "slowly", ["lent", "lente"]),
    ("normal", "", ["", ""]),
    ("fast", "quickly", ["rapide", "rapide"]),
];

/// Les familles qui prennent l'angle d'une image : en faire une (`angle`) ou en montrer une autrement (`turn`).
const FAMILLES_ANGLE: [(&str, &str); 3] = [("krea2", "angle"), ("moss", "angle"), ("qwen_image_edit", "turn")];

/// Ce qu'une famille fait de l'angle d'une image pour ce verbe : `angle`, `turn`, ou rien (`angleKind`).
pub fn genre_d_angle(famille: &str, verbe: &str) -> &'static str {
    if verbe != "create_image" {
        return "";
    }
    FAMILLES_ANGLE
        .iter()
        .find(|(nom, _)| *nom == famille)
        .map_or("", |(_, genre)| genre)
}

const VUES: [(&str, &str, &str); 8] = [
    ("front", "Face", "front view"),
    ("front_right", "3/4 droit", "front-right quarter view"),
    ("right", "Profil droit", "right side view"),
    ("back_right", "3/4 dos droit", "back-right quarter view"),
    ("back", "Dos", "back view"),
    ("back_left", "3/4 dos gauche", "back-left quarter view"),
    ("left", "Profil gauche", "left side view"),
    ("front_left", "3/4 gauche", "front-left quarter view"),
];
const HAUTEURS: [(&str, &str, &str); 4] = [
    ("low", "contre-plongée", "low-angle shot"),
    ("level", "", "eye-level shot"),
    ("elevated", "plongée", "elevated shot"),
    ("high", "plongée forte", "high-angle shot"),
];
const PLANS: [(&str, &str, &str); 3] = [
    ("close", "gros plan", "close-up"),
    ("medium", "", "medium shot"),
    ("wide", "plan large", "wide shot"),
];

/// Ce que reçoit Qwen-Image-Edit pour remontrer une image de là (`turned` de public/camera.mjs). Essayé le 22/12 :
/// « right side view » montre le côté gauche et « close-up » ne change rien ; à droite, dite en degrés dans les mots
/// qu'il connaît, c'est la caméra qui tourne, décor compris. À gauche, ces mots-là couchent l'image : les mots de
/// l'angle restent, comme de face.
fn tournee(vue: &str, hauteur: &str, plan: &str, mots: &str) -> String {
    let degres = match vue {
        "front_right" => 45,
        "right" => 90,
        _ => 0,
    };
    if degres == 0 && !(vue == "front" && plan == "close") {
        return format!("Show the same scene from another camera angle: {mots}. Keep everything else unchanged.");
    }
    let mut phrases = Vec::new();
    if degres > 0 {
        phrases.push(format!(
            "将镜头向右旋转{degres}度 Rotate the camera {degres} degrees to the right."
        ));
    }
    match hauteur {
        "low" => phrases.push("Low-angle shot.".to_owned()),
        "elevated" => phrases.push("Elevated shot.".to_owned()),
        "high" => phrases.push("High-angle shot.".to_owned()),
        _ => {}
    }
    match plan {
        "close" => phrases.push("将镜头转为特写镜头 Turn the camera to a close-up of the subject.".to_owned()),
        "wide" => phrases.push("Wide shot.".to_owned()),
        _ => {}
    }
    phrases.join(" ")
}

/// L'angle d'une image, lu de son identifiant (`angle:front:level:medium`) : son genre, son nom, sa phrase.
struct Angle {
    genre: &'static str,
    nom: String,
    phrase: String,
}

fn angle(id: &str) -> Option<Angle> {
    let morceaux: Vec<&str> = id.split(':').collect();
    let [genre, vue, hauteur, plan] = morceaux.as_slice() else {
        return None;
    };
    let genre = ["angle", "turn"].into_iter().find(|g| g == genre)?;
    let (_, cote, mots_cote) = VUES.iter().find(|(cle, _, _)| cle == vue)?;
    let (_, monte, mots_monte) = HAUTEURS.iter().find(|(cle, _, _)| cle == hauteur)?;
    let (_, pres, mots_pres) = PLANS.iter().find(|(cle, _, _)| cle == plan)?;
    let mots = format!("{mots_cote}, {mots_monte}, {mots_pres}");
    let nom = [*cote, *monte, *pres]
        .into_iter()
        .filter(|morceau| !morceau.is_empty())
        .collect::<Vec<_>>()
        .join(", ");
    let phrase = if genre == "angle" {
        format!("Camera angle: {mots}.")
    } else {
        tournee(vue, hauteur, plan, &mots)
    };
    Some(Angle { genre, nom, phrase })
}

/// Si ce modèle prend cette caméra pour ce verbe (`cameraTakes`) : l'angle d'une image à une famille qui le prend,
/// un mouvement à une vidéo.
pub fn prend(famille: &str, verbe: &str, mouvement: &str) -> bool {
    if let Some(angle) = angle(mouvement) {
        return genre_d_angle(famille, verbe) == angle.genre;
    }
    prend_la_camera(famille, verbe) && MOUVEMENTS.iter().any(|m| m.id == mouvement)
}

fn mouvement_de(id: &str) -> Option<&'static Mouvement> {
    MOUVEMENTS.iter().find(|m| m.id == id)
}

/// Pourquoi ce mouvement n'est pas proposé (`cameraOff`), '' sinon.
pub fn eteint(id: &str) -> &'static str {
    mouvement_de(id).and_then(|m| m.eteint).unwrap_or("")
}

/// Une caméra choisie : son mouvement (ou son angle) et sa vitesse.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Camera {
    pub mouvement: String,
    pub vitesse: String,
}

impl Camera {
    /// `{ move, speed }`, comme la fiche d'une prise la garde.
    pub fn json(&self) -> Value {
        json!({ "move": self.mouvement, "speed": self.vitesse })
    }
}

/// Ce qu'une caméra donnée est, telle qu'elle a été faite (`cameraMade`) : un mouvement ou un angle connus, une
/// vitesse connue sinon « normal » ; rien pour ce qui n'en est pas une.
pub fn faite(valeur: Option<&Value>) -> Option<Camera> {
    let objet = valeur.and_then(Value::as_object)?;
    let id = objet.get("move").and_then(Value::as_str)?;
    let mots = match mouvement_de(id) {
        Some(m) => m.mots.is_some(),
        None => {
            angle(id)?;
            false
        }
    };
    let vitesse = objet
        .get("speed")
        .and_then(Value::as_str)
        .filter(|v| mots && VITESSES.iter().any(|(id, _, _)| id == v))
        .unwrap_or("normal");
    Some(Camera {
        mouvement: id.to_string(),
        vitesse: vitesse.to_string(),
    })
}

/// Une caméra qui peut être choisie (`cameraChoice`) : faite, et proposée.
pub fn choix(valeur: Option<&Value>) -> Option<Camera> {
    faite(valeur).filter(|camera| eteint(&camera.mouvement).is_empty())
}

/// Une vitesse de la liste (`CAMERA_SPEEDS`).
pub fn vitesse_connue(id: &str) -> bool {
    VITESSES.iter().any(|(sien, _, _)| *sien == id)
}

/// La phrase ajoutée au prompt pour cette caméra (`cameraSentence`), '' pour ce qui n'en est pas une.
pub fn phrase(camera: &Camera) -> String {
    let Some(camera) = faite(Some(&camera.json())) else {
        return String::new();
    };
    if let Some(m) = mouvement_de(&camera.mouvement) {
        if let Some(entiere) = m.entiere {
            return entiere.to_string();
        }
        let adverbe = VITESSES
            .iter()
            .find(|(id, _, _)| *id == camera.vitesse)
            .map_or("", |(_, adverbe, _)| adverbe);
        let mots = m.mots.unwrap_or_default();
        return if adverbe.is_empty() {
            format!("The camera {mots}.")
        } else {
            format!("The camera {adverbe} {mots}.")
        };
    }
    angle(&camera.mouvement).map(|a| a.phrase).unwrap_or_default()
}

/// Le nom de la caméra dans les mots de la page (`cameraLabel`) : « Travelling avant, lent ».
pub fn nom(camera: &Camera) -> String {
    let Some(camera) = faite(Some(&camera.json())) else {
        return String::new();
    };
    if let Some(m) = mouvement_de(&camera.mouvement) {
        let dit = VITESSES
            .iter()
            .find(|(id, _, _)| *id == camera.vitesse)
            .map_or("", |(_, _, dit)| dit[usize::from(m.elle)]);
        return if dit.is_empty() {
            m.nom.to_string()
        } else {
            format!("{}, {dit}", m.nom)
        };
    }
    angle(&camera.mouvement).map(|a| a.nom).unwrap_or_default()
}

/// Le nom d'un mouvement seul, quelle que soit sa vitesse (`cameraLabel({ move })`).
pub fn nom_du_mouvement(id: &str) -> String {
    nom(&Camera {
        mouvement: id.to_string(),
        vitesse: "normal".to_string(),
    })
}

fn sans_espaces(texte: &str) -> &str {
    texte.trim_matches(espace)
}

/// Le prompt suivi de la phrase de sa caméra (`withCamera`) : un point avant elle quand le prompt n'en finit pas.
pub fn avec_camera(prompt: &str, camera: &Camera) -> String {
    let phrase = phrase(camera);
    if phrase.is_empty() {
        return prompt.to_string();
    }
    let texte = sans_espaces(prompt).trim_end_matches(|c: char| espace(c) || matches!(c, ',' | ';' | ':'));
    // (Une image remontrée d'un autre angle, sans un mot écrit : son prompt est le nom de l'angle, pas pour le modèle.)
    if texte.is_empty() || (camera.mouvement.starts_with("turn:") && texte == nom(camera)) {
        return phrase;
    }
    let fini = {
        let sans_fermants = texte.trim_end_matches(['»', '”', '"', '\'', ')', ']']);
        sans_fermants.ends_with(['.', '!', '?', '…'])
    };
    format!("{texte}{}{phrase}", if fini { " " } else { ". " })
}

/// La fiche d'une caméra telle que la page la relit, avec sa phrase (`{ ...camera, sentence }`).
pub fn avec_phrase(camera: &Camera) -> Map<String, Value> {
    let mut fiche = Map::new();
    fiche.insert("move".into(), json!(camera.mouvement));
    fiche.insert("speed".into(), json!(camera.vitesse));
    fiche.insert("sentence".into(), json!(phrase(camera)));
    fiche
}

#[cfg(test)]
mod essais {
    use super::*;

    fn camera(mouvement: &str, vitesse: &str) -> Camera {
        Camera {
            mouvement: mouvement.into(),
            vitesse: vitesse.into(),
        }
    }

    #[test]
    fn la_phrase_suit_le_prompt() {
        assert_eq!(
            avec_camera("Un chat dort", &camera("dolly_in", "slow")),
            "Un chat dort. The camera slowly dollies in."
        );
        assert_eq!(
            avec_camera("Un chat dort.  ", &camera("static", "fast")),
            "Un chat dort. The camera stays perfectly still, a locked-off static shot."
        );
        assert_eq!(
            avec_camera("« Il dort.»", &camera("pan_left", "normal")),
            "« Il dort.» The camera pans to the left."
        );
        assert_eq!(
            avec_camera(" ,; ", &camera("zoom_in", "normal")),
            "The camera zooms in."
        );
        assert_eq!(avec_camera("Un chat", &camera("inconnu", "normal")), "Un chat");
    }

    #[test]
    fn un_mouvement_gris_n_est_pas_choisi_mais_reste_fait() {
        let orbite = json!({ "move": "orbit_left", "speed": "fast" });
        assert!(choix(Some(&orbite)).is_none());
        assert_eq!(faite(Some(&orbite)), Some(camera("orbit_left", "fast")));
        assert_eq!(nom(&camera("crane_up", "slow")), "Grue montante, lente");
        assert_eq!(nom(&camera("dolly_in", "slow")), "Travelling avant, lent");
        // Un mouvement sans vitesse la perd.
        assert_eq!(
            faite(Some(&json!({ "move": "handheld", "speed": "fast" }))),
            Some(camera("handheld", "normal"))
        );
    }

    #[test]
    fn l_angle_d_une_image() {
        let tourne = camera("turn:back:high:wide", "normal");
        assert_eq!(nom(&tourne), "Dos, plongée forte, plan large");
        assert_eq!(
            phrase(&tourne),
            "Show the same scene from another camera angle: back view, high-angle shot, wide shot. Keep everything else unchanged."
        );
        assert_eq!(
            phrase(&camera("turn:right:high:medium", "normal")),
            "将镜头向右旋转90度 Rotate the camera 90 degrees to the right. High-angle shot."
        );
        assert_eq!(
            phrase(&camera("turn:front:level:close", "normal")),
            "将镜头转为特写镜头 Turn the camera to a close-up of the subject."
        );
        // À gauche, « Rotate the camera… » couche l'image.
        assert_eq!(
            phrase(&camera("turn:left:level:medium", "normal")),
            "Show the same scene from another camera angle: left side view, eye-level shot, medium shot. Keep everything else unchanged."
        );
        // Rien d'écrit : la page donne le nom de l'angle, le modèle n'en reçoit que la phrase.
        let profil = camera("turn:right:elevated:medium", "normal");
        assert_eq!(avec_camera("Profil droit, plongée", &profil), phrase(&profil));
        assert_eq!(
            avec_camera("Un robot", &profil),
            format!("Un robot. {}", phrase(&profil))
        );
        // De face, plus haut ou plus loin : les mots de l'angle suffisent.
        assert_eq!(
            phrase(&camera("turn:front:high:medium", "normal")),
            "Show the same scene from another camera angle: front view, high-angle shot, medium shot. Keep everything else unchanged."
        );
        assert!(prend("qwen_image_edit", "create_image", "turn:back:high:wide"));
        assert!(!prend("krea2", "create_image", "turn:back:high:wide"));
        assert!(prend("krea2", "create_image", "angle:front:level:medium"));
        assert!(prend("ltx25", "create_video", "dolly_in"));
        assert!(!prend("ltx25", "extend_video", "dolly_in"));
        assert_eq!(faite(Some(&json!({ "move": "angle:front:level" }))), None);
    }
}
