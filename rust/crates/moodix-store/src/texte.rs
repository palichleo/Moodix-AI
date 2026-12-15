//! Ce que les fiches lisent dans les textes, comme la page et l'ancien serveur le lisaient : les longueurs comptées
//! en unités UTF-16 (`String.length`, `slice`), les identifiants, les noms des pièces jointes, le nom d'une
//! conversation (public/transcript.mjs, public/chat-videos.mjs, public/layout-boxes.mjs), les dates.

use std::sync::OnceLock;

use regex::Regex;
use serde_json::{Map, Value};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;

/// La longueur d'un texte comme JavaScript la compte (`length`) : en unités UTF-16.
pub fn longueur(texte: &str) -> usize {
    texte.chars().map(char::len_utf16).sum()
}

/// Les `n` premières unités UTF-16 d'un texte (`slice(0, n)`). Une paire coupée en son milieu est laissée
/// entière hors du texte : Rust ne garde pas une demi-paire, que JavaScript aurait gardée seule.
pub fn debut(texte: &str, n: usize) -> &str {
    let mut compte = 0;
    for (octet, caractere) in texte.char_indices() {
        compte += caractere.len_utf16();
        if compte > n {
            return &texte[..octet];
        }
    }
    texte
}

// Des motifs écrits ici, jamais venus de l'extérieur : l'essai `chaque_motif_se_compile` les compile tous.
#[allow(clippy::expect_used, reason = "motifs constants, compilés par un essai")]
fn motif(cellule: &'static OnceLock<Regex>, source: &str) -> &'static Regex {
    cellule.get_or_init(|| Regex::new(source).expect("motif constant"))
}

macro_rules! motif {
    ($nom:ident, $source:literal) => {
        pub fn $nom() -> &'static Regex {
            static CELLULE: OnceLock<Regex> = OnceLock::new();
            motif(&CELLULE, $source)
        }
    };
}

pub mod motifs {
    //! Les motifs de l'ancien code. Chacun est vérifié par les essais : un motif qui ne se compile pas ne trouve rien.
    use super::*;

    motif!(uuid, r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$");
    // Les copies compressées des versions d'avant : la seule copie restée de ces pièces jointes.
    motif!(image_ancienne, r"^image-([0-9a-f]{64})\.(png|jpg)$");
    // Les pièces jointes telles que l'utilisateur les a données.
    motif!(original, r"^original-([0-9a-f]{64})\.(png|jpg|webp)$");
    motif!(appel_id, r"^[-A-Za-z0-9_]{1,128}$");
    motif!(workflow, r"^[A-Za-z0-9_-]{1,128}$");
    motif!(appel_galerie, r"^[\x21-\x7e]{1,256}$");
    motif!(
        ligne_video,
        r"^\[Vidéo jointe : (.*?) « (.*) » — resource_id ([0-9a-f-]{36})\]$"
    );
    motif!(ligne_studio, r"^(?:Studio|Bobine) · (?:Image|Vidéo|Son|Objet 3D) : ");
    motif!(titre_studio_ancien, r"^Studio · (?:Image|Vidéo|Son) :");
    motif!(dictee, r"^\[Dictée [0-9]+:[0-9][0-9]\]\s*");
    motif!(marque_prise, r"\[Prise ([0-9]+)\]");
    motif!(nombre_boites, " \\([0-9][0-9\u{202f}]* boîtes?\\)$");
    motif!(titre_dans, r#""title"\s*:\s*"((?:[^"\\]|\\.){1,240})""#);
    motif!(projet_dans, r#""projectId"\s*:\s*"([0-9a-z-]{1,80})""#);
    motif!(reference_label, r"^#ref[1-9][0-9]{0,5}$");
}

/// Un identifiant UUID en minuscules, comme l'ancien code les écrit.
pub fn est_uuid(texte: &str) -> bool {
    motifs::uuid().is_match(texte)
}

/// Le message d'un utilisateur et les vidéos qu'il joint (`splitVideos`) : ce qu'il a écrit, et le nom de la
/// première vidéo s'il y en a.
pub struct Dit {
    pub texte: String,
    pub videos: Vec<String>,
}

pub fn separer_videos(texte: &str) -> Dit {
    let mut videos = Vec::new();
    let mut gardees = Vec::new();
    for ligne in texte.split('\n') {
        // `trim()` de JavaScript : les blancs Unicode et l'espace insécable de largeur nulle.
        match motifs::ligne_video().captures(ligne.trim_matches(blanc_js)) {
            Some(trouve) => videos.push(trouve.get(2).map(|nom| nom.as_str().to_string()).unwrap_or_default()),
            None => gardees.push(ligne),
        }
    }
    Dit {
        texte: gardees.join("\n").trim_matches(blanc_js).to_string(),
        videos,
    }
}

/// Un blanc pour `trim()` de JavaScript.
pub fn blanc_js(caractere: char) -> bool {
    caractere.is_whitespace() || caractere == '\u{feff}'
}

/// La note ajoutée pour le modèle après la ligne du Studio et de la Bobine (public/transcript.mjs).
pub const NOTE_STUDIO: &str = "(Créée dans le Studio : l’utilisateur a réglé et lancé cette génération lui-même.)";
pub const NOTE_BOBINE: &str =
    "(Créée dans la Bobine, le montage : l’utilisateur a écrit et lancé cette prise lui-même.)";

fn note_commencee(reste: &str) -> bool {
    [NOTE_STUDIO, NOTE_BOBINE].iter().any(|note| note.starts_with(reste))
}

/// Un titre sans la note du Studio, même coupée (`withoutStudioNote`).
pub fn sans_note_studio(texte: &str) -> String {
    if !motifs::ligne_studio().is_match(texte) {
        return texte.to_string();
    }
    let coupe = match texte.rfind("\n\n(") {
        Some(ici) if note_commencee(&texte[ici + 2..]) => &texte[..ici],
        Some(_) | None => texte,
    };
    coupe.trim_end_matches(blanc_js).to_string()
}

/// La légende d'un prompt de boîtes (`layoutCaption`) : celle de son résumé, ou le texte tel quel.
pub fn legende(texte: &str) -> String {
    if !texte.contains("\"bbox_format\"") {
        return texte.to_string();
    }
    let corps = texte.trim_matches(blanc_js);
    if !corps.starts_with('{') {
        return texte.to_string();
    }
    let Ok(Value::Object(boites)) = serde_json::from_str::<Value>(corps) else {
        return texte.to_string();
    };
    let placees = boites.get("bbox_coord_space").and_then(Value::as_str) == Some("abs_centralized")
        && boites.get("bbox_format").and_then(Value::as_str) == Some("yxyx");
    if !placees || !boites.get("items").is_some_and(Value::is_array) {
        return texte.to_string();
    }
    boites
        .get("summary")
        .and_then(Value::as_object)
        .and_then(|resume| resume.get("caption"))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

/// Un prompt de boîtes comme nom de conversation (`layoutTitle`) : sa légende, sans le nombre de boîtes.
fn titre_de_boites(texte: &str) -> String {
    motifs::nombre_boites().replace(&legende(texte), "").into_owned()
}

/// Ce qui nomme une conversation d'après un message (`conversationTitle`).
pub fn titre_de_conversation(texte: &str) -> String {
    let valeur = motifs::dictee().replace(texte, "");
    let valeur = motifs::marque_prise().replace_all(&valeur, "Prise $1").into_owned();
    if !motifs::ligne_studio().is_match(&valeur) {
        return legende(&valeur);
    }
    let prompt = motifs::ligne_studio().replace(&valeur, "").into_owned();
    let coupe = match prompt.rfind("\n\n(") {
        Some(ici) if note_commencee(&prompt[ici + 2..]) => &prompt[..ici],
        Some(_) | None => prompt.as_str(),
    };
    titre_de_boites(coupe.trim_matches(blanc_js))
}

/// Le texte d'un message (son contenu en texte, ou sa première partie de texte).
pub fn texte_du_message(message: &Map<String, Value>) -> String {
    match message.get("content") {
        Some(Value::String(texte)) => texte.clone(),
        Some(Value::Array(parties)) => parties
            .iter()
            .find(|partie| partie.get("type").and_then(Value::as_str) == Some("text"))
            .and_then(|partie| partie.get("text"))
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
        Some(_) | None => String::new(),
    }
}

/// Le nom d'une conversation d'après ses messages (`titleFrom`).
pub fn titre_depuis(messages: &[Value]) -> String {
    for message in messages {
        let Some(message) = message.as_object() else {
            continue;
        };
        if message.get("role").and_then(Value::as_str) != Some("user") {
            continue;
        }
        let dit = separer_videos(&texte_du_message(message));
        let texte = titre_de_conversation(&dit.texte);
        let texte = debut(&texte, 120);
        if !texte.is_empty() {
            return texte.to_string();
        }
        if motifs::ligne_studio().is_match(&dit.texte) {
            continue;
        }
        return match dit.videos.first() {
            Some(nom) => debut(&format!("Vidéo · {nom}"), 120).to_string(),
            None => "Conversation avec images".to_string(),
        };
    }
    "Nouveau chat".to_string()
}

/// Le nom montré (`shownTitle`) : celui enregistré, sauf l'ancien nom fait d'une création du Studio.
pub fn titre_montre(titre: &str, donne: bool, messages: &[Value]) -> String {
    if donne || !motifs::titre_studio_ancien().is_match(titre) {
        return titre.to_string();
    }
    let premier = messages
        .iter()
        .filter_map(Value::as_object)
        .find(|message| message.get("role").and_then(Value::as_str) == Some("user"));
    let dit = premier
        .map(|message| separer_videos(&texte_du_message(message)).texte)
        .unwrap_or_default();
    let faits = [
        debut(&dit, 120).to_string(),
        debut(&sans_note_studio(&dit), 120).to_string(),
    ];
    if faits.iter().any(|fait| fait == titre) {
        titre_depuis(messages)
    } else {
        titre.to_string()
    }
}

/// Le nom d'une conversation dans un texte qui ne se lit plus (`nameIn`), 120 unités au plus.
pub fn nom_dans(octets: &[u8]) -> String {
    let texte = String::from_utf8_lossy(octets);
    let Some(trouve) = motifs::titre_dans().captures(&texte).and_then(|trouve| trouve.get(1)) else {
        return String::new();
    };
    match serde_json::from_str::<String>(&format!("\"{}\"", trouve.as_str())) {
        Ok(nom) => debut(&nom, 120).to_string(),
        Err(_) => String::new(),
    }
}

/// Maintenant, comme `new Date().toISOString()` : UTC, à la milliseconde.
pub fn maintenant() -> String {
    date_iso(OffsetDateTime::now_utc())
}

pub fn date_iso(date: OffsetDateTime) -> String {
    let date = date.to_offset(time::UtcOffset::UTC);
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        date.year(),
        u8::from(date.month()),
        date.day(),
        date.hour(),
        date.minute(),
        date.second(),
        date.millisecond()
    )
}

/// Une date que `Date.parse` lit ; l'ancien code n'écrivait que des dates ISO 8601.
pub fn lire_date(texte: &str) -> Option<OffsetDateTime> {
    OffsetDateTime::parse(texte, &Rfc3339).ok()
}

/// Les millisecondes depuis 1970 d'une date ISO 8601, ou rien.
pub fn millisecondes(texte: &str) -> Option<i128> {
    lire_date(texte).map(|date| date.unix_timestamp_nanos() / 1_000_000)
}

/// Maintenant, en millisecondes depuis 1970.
pub fn maintenant_ms() -> i128 {
    OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000
}

/// Le nom d'un instant pour un fichier : 2026-11-18T18-30-05-123Z.
pub fn instant_de_fichier() -> String {
    maintenant().replace([':', '.'], "-")
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    #[test]
    fn chaque_motif_se_compile() {
        for source in [
            motifs::uuid(),
            motifs::image_ancienne(),
            motifs::original(),
            motifs::appel_id(),
            motifs::workflow(),
            motifs::appel_galerie(),
            motifs::ligne_video(),
            motifs::ligne_studio(),
            motifs::titre_studio_ancien(),
            motifs::dictee(),
            motifs::marque_prise(),
            motifs::nombre_boites(),
            motifs::titre_dans(),
            motifs::projet_dans(),
            motifs::reference_label(),
        ] {
            assert!(!source.as_str().is_empty());
        }
    }

    #[test]
    fn les_longueurs_sont_celles_de_javascript() {
        assert_eq!(longueur("été"), 3);
        assert_eq!(longueur("🎬a"), 3);
        assert_eq!(debut("🎬abc", 1), "");
        assert_eq!(debut("🎬abc", 3), "🎬a");
        assert_eq!(debut("abc", 10), "abc");
    }

    #[test]
    fn une_video_jointe_est_une_ligne_qui_nomme_sa_ressource() {
        let dit = separer_videos(
            "Regarde\n[Vidéo jointe : Ref « plage.mp4 » — resource_id 0f8e4a2c-1b3d-4e5f-8a9b-0c1d2e3f4a5b]",
        );
        assert_eq!(dit.texte, "Regarde");
        assert_eq!(dit.videos, ["plage.mp4"]);
    }

    #[test]
    fn le_nom_d_une_conversation_vient_de_son_premier_message_qui_dit_quelque_chose() {
        let studio = format!("Studio · Image : un renard\n\n{NOTE_STUDIO}");
        assert_eq!(titre_depuis(&[json!({"role": "user", "content": studio})]), "un renard");
        assert_eq!(
            titre_depuis(&[
                json!({"role": "user", "content": format!("Studio · Vidéo : \n\n{NOTE_STUDIO}")}),
                json!({"role": "user", "content": "Bonjour"})
            ]),
            "Bonjour"
        );
        assert_eq!(
            titre_depuis(&[json!({"role": "user", "content": [{"type": "image_url"}]})]),
            "Conversation avec images"
        );
        assert_eq!(titre_depuis(&[]), "Nouveau chat");
        assert_eq!(
            titre_de_conversation("[Dictée 0:42] voir la [Prise 183]"),
            "voir la Prise 183"
        );
        let boites = r#"{"summary":{"caption":"Une affiche"},"items":[],"bbox_coord_space":"abs_centralized","bbox_format":"yxyx"}"#;
        assert_eq!(
            titre_de_conversation(&format!("Studio · Image : {boites}")),
            "Une affiche"
        );
    }

    #[test]
    fn l_ancien_nom_d_une_creation_du_studio_est_refait_sauf_s_il_a_ete_ecrit_autrement() {
        let messages = [json!({"role": "user", "content": "Studio · Image : un renard"})];
        assert_eq!(
            titre_montre("Studio · Image : un renard", false, &messages),
            "un renard"
        );
        assert_eq!(
            titre_montre("Studio · Image : autre", false, &messages),
            "Studio · Image : autre"
        );
        assert_eq!(
            titre_montre("Studio · Image : un renard", true, &messages),
            "Studio · Image : un renard"
        );
    }

    #[test]
    fn le_nom_d_un_fichier_illisible_se_lit_dans_son_texte() {
        assert_eq!(nom_dans(br#"{"id":"x","title":"Le \"renard\"", "#), "Le \"renard\"");
        assert_eq!(nom_dans(b"\0\0\0"), "");
    }

    #[test]
    fn les_dates_s_ecrivent_comme_to_iso_string() {
        let date = lire_date("2026-12-15T11:56:51.123Z").unwrap();
        assert_eq!(date_iso(date), "2026-12-15T11:56:51.123Z");
        assert_eq!(millisecondes("1970-01-01T00:00:01.000Z"), Some(1000));
        assert!(lire_date("hier").is_none());
    }
}
