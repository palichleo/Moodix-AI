//! Les outils du modèle de chat, en liste fermée, et un appel du modèle lu dans ce type. Ce que chaque appel devient
//! (lecture, avis, remarques, film, création) est vérifié par son module : `sorties`, `avis`, `remarques`, `film`,
//! `references` ; une création passe au routeur (étape 5).

use serde_json::Value;

use crate::valeur::{champ, texte};
use moodix_core::{Code, Probleme};

/// Un verbe de création (textes/tasks.json, dans son ordre).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Verbe {
    CreateImage,
    CreateVideo,
    ExtendVideo,
    ReplaceCharacter,
    CreateAudio,
    Upscale,
    Interpolate,
    RefilmVideo,
    CreateObject,
}

impl Verbe {
    pub const TOUS: [Verbe; 9] = [
        Verbe::CreateImage,
        Verbe::CreateVideo,
        Verbe::ExtendVideo,
        Verbe::ReplaceCharacter,
        Verbe::CreateAudio,
        Verbe::Upscale,
        Verbe::Interpolate,
        Verbe::RefilmVideo,
        Verbe::CreateObject,
    ];

    pub fn nom(self) -> &'static str {
        match self {
            Verbe::CreateImage => "create_image",
            Verbe::CreateVideo => "create_video",
            Verbe::ExtendVideo => "extend_video",
            Verbe::ReplaceCharacter => "replace_character",
            Verbe::CreateAudio => "create_audio",
            Verbe::Upscale => "upscale",
            Verbe::Interpolate => "interpolate",
            Verbe::RefilmVideo => "refilm_video",
            Verbe::CreateObject => "create_object",
        }
    }
}

/// Un outil que le modèle de chat peut recevoir.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Outil {
    Creation(Verbe),
    Film,
    Remarques,
    Choix,
    Avis,
    LectureSortie,
    LectureReference,
}

impl Outil {
    pub fn nom(self) -> &'static str {
        match self {
            Outil::Creation(verbe) => verbe.nom(),
            Outil::Film => crate::film::OUTIL_FILM,
            Outil::Remarques => crate::remarques::OUTIL_REMARQUES,
            Outil::Choix => crate::remarques::OUTIL_CHOIX,
            Outil::Avis => crate::avis::OUTIL_AVIS,
            Outil::LectureSortie => crate::sorties::OUTIL_SORTIE,
            Outil::LectureReference => "local_read_resource",
        }
    }

    pub fn depuis(nom: &str) -> Option<Outil> {
        if let Some(verbe) = Verbe::TOUS.into_iter().find(|verbe| verbe.nom() == nom) {
            return Some(Outil::Creation(verbe));
        }
        [
            Outil::Film,
            Outil::Remarques,
            Outil::Choix,
            Outil::Avis,
            Outil::LectureSortie,
            Outil::LectureReference,
        ]
        .into_iter()
        .find(|outil| outil.nom() == nom)
    }
}

/// Un appel du modèle, lu : son identifiant, l'outil, ses arguments tels qu'écrits.
#[derive(Debug, Clone, PartialEq)]
pub struct AppelLu {
    pub id: String,
    pub outil: Outil,
    pub arguments: String,
}

/// Un appel du modèle, pris seulement s'il nomme un outil offert dans cette demande (`definitions`) ; sinon
/// « Le moteur a demandé un outil indisponible. » comme avant.
pub fn lire(appel: &Value, definitions: &[Value]) -> Result<AppelLu, Probleme> {
    let fonction = champ(Some(appel), "function");
    let nom = texte(fonction, "name").unwrap_or_default();
    let offert = definitions
        .iter()
        .any(|definition| texte(champ(Some(definition), "function"), "name") == Some(nom));
    let outil = Outil::depuis(nom)
        .filter(|_| offert)
        .ok_or_else(|| Probleme::new(Code::AgentOutilIndisponible))?;
    Ok(AppelLu {
        id: texte(Some(appel), "id").unwrap_or_default().to_string(),
        outil,
        arguments: texte(fonction, "arguments").unwrap_or_default().to_string(),
    })
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_verbes_sont_ceux_de_tasks_json_dans_leur_ordre() {
        let noms: Vec<&str> = crate::textes::taches().keys().map(String::as_str).collect();
        let siens: Vec<&str> = Verbe::TOUS.iter().map(|verbe| verbe.nom()).collect();
        assert_eq!(noms, siens);
        for outil in [
            "make_film",
            "confirm_remarks",
            "ask_between",
            "mark_takes",
            "local_read_output",
            "local_read_resource",
        ] {
            assert_eq!(Outil::depuis(outil).map(Outil::nom), Some(outil));
        }
        // Les outils que l'historique garde (moodix-store) sont tous connus ici, sauf ceux des anciennes versions,
        // que des conversations gardent et qu'aucun modèle ne reçoit plus.
        let anciens = [
            "generate_image",
            "generate_video",
            "comfy_generate_image",
            "comfy_generate_video",
        ];
        for nom in moodix_store::messages::OUTILS
            .iter()
            .filter(|nom| !anciens.contains(nom))
        {
            assert!(Outil::depuis(nom).is_some(), "{nom}");
        }
    }
}
