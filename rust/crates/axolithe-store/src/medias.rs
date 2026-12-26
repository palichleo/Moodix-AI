//! Les fichiers des prises dans le dossier des sorties (lib/generated-media.mjs, lib/output-names.mjs,
//! lib/output-presence.mjs) : un chemin vérifié (rien hors du dossier, aucun lien), l'image d'un objet en 3D, et
//! les prises dont l'utilisateur a effacé le fichier à la main.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use axolithe_core::{Code, Probleme};
use serde_json::Value;

/// Le dossier de chaque genre de création, sous le dossier des sorties.
pub const DOSSIERS: [&str; 4] = ["image", "video", "son", "objet"];

/// Si une création peut dire que son fichier est là : le dossier des sorties lui-même (''), ou l'un des quatre.
pub fn dossier_de_sortie(valeur: &str) -> bool {
    valeur.is_empty() || DOSSIERS.contains(&valeur)
}

/// Le type d'un fichier de prise, d'après son extension.
pub fn mime(nom: &str) -> Option<&'static str> {
    let extension = nom
        .rsplit_once('.')
        .map(|(_, extension)| extension.to_ascii_lowercase())?;
    Some(match extension.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "wav" => "audio/wav",
        "mp3" => "audio/mpeg",
        "glb" => "model/gltf-binary",
        _ => return None,
    })
}

/// Le fichier d'une prise : son dossier et son nom.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Source {
    pub dossier: String,
    pub nom: String,
}

impl Source {
    pub fn depuis(valeur: &Value) -> Option<Source> {
        Some(Source {
            dossier: valeur.get("subfolder")?.as_str()?.to_string(),
            nom: valeur.get("filename")?.as_str()?.to_string(),
        })
    }

    /// Le nom tel que le disque le compare : sans la casse sous Windows et Mac (`sourceKey`).
    pub fn cle(&self) -> String {
        replie(&format!("{}/{}", self.dossier, self.nom))
    }

    /// L'image d'un objet en 3D : le PNG du même nom, à côté de son GLB (`objectPicture`).
    pub fn image_d_objet(&self) -> Option<Source> {
        let longueur = self.nom.len();
        (longueur > 4
            && self.nom.is_char_boundary(longueur - 4)
            && self.nom[longueur - 4..].eq_ignore_ascii_case(".glb"))
        .then(|| Source {
            dossier: self.dossier.clone(),
            nom: format!("{}.png", &self.nom[..longueur - 4]),
        })
    }
}

/// Un nom comparé comme le disque le compare.
pub fn replie(nom: &str) -> String {
    if cfg!(target_os = "linux") {
        nom.to_string()
    } else {
        nom.to_lowercase()
    }
}

fn mauvais() -> Probleme {
    Probleme::new(Code::SortieGenereeInvalide)
}

fn segment_sur(partie: &str) -> bool {
    let reserve = {
        let tete = partie.split('.').next().unwrap_or_default().to_ascii_lowercase();
        matches!(tete.as_str(), "con" | "prn" | "aux" | "nul")
            || ((tete.starts_with("com") || tete.starts_with("lpt"))
                && tete.len() == 4
                && tete.as_bytes()[3].is_ascii_digit())
    };
    !partie.is_empty()
        && partie != "."
        && partie != ".."
        && !partie
            .chars()
            .any(|c| matches!(c, '\\' | '/' | ':') || (c as u32) < 0x20 || c == '\u{7f}')
        && !partie.ends_with(['.', ' '])
        && !reserve
}

/// Le chemin d'une sortie du dossier des sorties, vérifié (`generatedFile`) : aucun lien, rien hors du dossier.
pub fn fichier_genere(racine: &Path, source: &Source) -> Result<(PathBuf, &'static str), Probleme> {
    if !dossier_de_sortie(&source.dossier) {
        return Err(mauvais());
    }
    let parties: Vec<&str> = source
        .dossier
        .split('/')
        .filter(|partie| !partie.is_empty())
        .chain(std::iter::once(source.nom.as_str()))
        .collect();
    if !parties.iter().all(|partie| segment_sur(partie)) {
        return Err(mauvais());
    }
    let mime = mime(&source.nom).ok_or_else(mauvais)?;
    let base = fs::canonicalize(racine).map_err(|erreur| {
        if erreur.kind() == io::ErrorKind::NotFound {
            Probleme::new(Code::FichierPriseAbsent)
        } else {
            Probleme::interne(erreur)
        }
    })?;
    let mut cible = base.clone();
    for partie in parties {
        cible.push(partie);
        match fs::symlink_metadata(&cible) {
            Ok(info) if info.file_type().is_symlink() => return Err(mauvais()),
            Ok(_) => {}
            Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => {
                return Err(Probleme::new(Code::FichierPriseAbsent));
            }
            Err(erreur) => return Err(Probleme::interne(erreur)),
        }
    }
    let canonique = fs::canonicalize(&cible).map_err(Probleme::interne)?;
    if !canonique.starts_with(&base) || canonique == base {
        return Err(mauvais());
    }
    Ok((canonique, mime))
}

/// Un fichier de prise à lire : ordinaire, non vide (`generatedMedia`).
pub fn media_genere(racine: &Path, source: &Source) -> Result<(PathBuf, &'static str, fs::Metadata), Probleme> {
    let (chemin, mime) = fichier_genere(racine, source)?;
    let info = fs::metadata(&chemin).map_err(Probleme::interne)?;
    if !info.is_file() || info.len() == 0 {
        return Err(mauvais());
    }
    // Jamais un fichier lié d'ailleurs (un second nom sur les mêmes octets).
    if axolithe_core::fichiers::nombre_de_noms(&chemin).map_err(Probleme::interne)? != 1 {
        return Err(mauvais());
    }
    Ok((chemin, mime, info))
}

/// Ce qu'une lecture du dossier des sorties dit des fichiers des prises (`outputPresence`). Une lecture de chaque
/// dossier par liste, pas une par fichier. Dans le doute, une prise est montrée.
pub struct Presence {
    /// Rien : le dossier des sorties ne se lit pas (absent, un disque débranché) ; tout est montré.
    dossiers: Option<HashMap<String, Option<HashSet<String>>>>,
}

#[derive(PartialEq)]
enum Lu {
    Noms(HashSet<String>),
    Absent,
    Illisible,
}

fn noms(dossier: &Path) -> Lu {
    match fs::read_dir(dossier) {
        Ok(entrees) => Lu::Noms(
            entrees
                .flatten()
                .map(|entree| replie(&entree.file_name().to_string_lossy()))
                .collect(),
        ),
        Err(erreur) if erreur.kind() == io::ErrorKind::NotFound || erreur.kind() == io::ErrorKind::NotADirectory => {
            Lu::Absent
        }
        Err(_) => Lu::Illisible,
    }
}

impl Presence {
    pub fn lire(racine: &Path) -> Presence {
        let Lu::Noms(haut) = noms(racine) else {
            return Presence { dossiers: None };
        };
        let mut dossiers = HashMap::new();
        dossiers.insert(String::new(), Some(haut));
        for dossier in DOSSIERS {
            let lu = match noms(&racine.join(dossier)) {
                Lu::Noms(noms) => Some(noms),
                Lu::Absent => Some(HashSet::new()),
                Lu::Illisible => None,
            };
            dossiers.insert(dossier.to_string(), lu);
        }
        Presence {
            dossiers: Some(dossiers),
        }
    }

    /// Si la sortie `rang` d'une création n'est plus là : retirée, ou son fichier effacé à la main.
    pub fn partie(&self, creation: &serde_json::Map<String, Value>, rang: usize) -> bool {
        let sortie = creation.get("outputs").and_then(|sorties| sorties.get(rang));
        if sortie.and_then(|sortie| sortie.get("removed")) == Some(&Value::Bool(true)) {
            return true;
        }
        let Some(dossiers) = &self.dossiers else {
            return false;
        };
        if creation.get("provider").and_then(Value::as_str) != Some("native") {
            return false;
        }
        let Some(source) = sortie.and_then(|sortie| sortie.get("source")).and_then(Source::depuis) else {
            return false;
        };
        match dossiers.get(&source.dossier) {
            Some(Some(noms)) => !noms.contains(&replie(&source.nom)),
            Some(None) | None => false,
        }
    }
}

/// Un modèle tel qu'un nom de fichier le tient (`modelSlug`) : « Krea 2 » → `krea-2` ; `axolithe` quand rien ne reste.
pub fn modele_en_nom(nom: &str) -> String {
    use unicode_normalization::UnicodeNormalization;
    use unicode_normalization::char::is_combining_mark;
    let bas = nom
        .to_lowercase()
        .nfkd()
        .filter(|c| !is_combining_mark(*c))
        .collect::<String>();
    let bas = bas.replace('œ', "oe").replace('æ', "ae").replace('ß', "ss");
    let mut tiret = String::new();
    for c in bas.chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            tiret.push(c);
        } else if !tiret.ends_with('-') {
            tiret.push('-');
        }
    }
    let coupe: String = tiret.trim_start_matches('-').chars().take(32).collect();
    let nom = coupe.trim_end_matches('-');
    if nom.is_empty() { "axolithe".into() } else { nom.into() }
}

/// Le nom d'une création commencée maintenant (heure locale) par `modele`, sans son extension (`creationName`) :
/// `2026-11-17_14-32-05_krea-2_a3f9`.
pub fn nom_de_creation(modele: &str) -> String {
    nom_a(&jiff::ZonedDateTime::now(), modele)
}

fn nom_a(a: &jiff::ZonedDateTime, modele: &str) -> String {
    let suffixe = hex::encode(&uuid::Uuid::new_v4().as_bytes()[..2]);
    format!(
        "{:04}-{:02}-{:02}_{:02}-{:02}-{:02}_{}_{suffixe}",
        a.year(),
        a.month(),
        a.day(),
        a.hour(),
        a.minute(),
        a.second(),
        modele_en_nom(modele)
    )
}

/// Une image de l'ordinateur gardée comme une création (`keepPicture`, la fiche d'un membre de la Distribution) :
/// PNG ou JPEG, 64 Mio au plus, mesurée, écrite dans `image/` du dossier des sorties sous un nom à elle.
pub fn garder_image_importee(sorties: &Path, octets: &[u8], mime: &str) -> Result<(Source, u32, u32), Probleme> {
    let extension = match mime {
        "image/png" => ".png",
        "image/jpeg" => ".jpg",
        _autre => return Err(Probleme::new(Code::ImagePngOuJpeg)),
    };
    if octets.len() > 64 * 1024 * 1024 {
        return Err(Probleme::new(Code::ImageImporteeTropLourde));
    }
    let bon = if mime == "image/png" {
        octets.starts_with(&[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    } else {
        octets.starts_with(&[0xff, 0xd8])
    };
    let mesuree = crate::image_taille::taille_image(octets).filter(|taille| taille.largeur > 0 && taille.hauteur > 0);
    let (true, Some(taille)) = (bon, mesuree) else {
        return Err(Probleme::new(Code::ImageImporteeIllisible));
    };
    let dossier = sorties.join("image");
    fs::create_dir_all(&dossier).map_err(Probleme::interne)?;
    let nom = format!("{}{extension}", nom_de_creation("image importee"));
    let mut fichier = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(dossier.join(&nom))
        .map_err(Probleme::interne)?;
    std::io::Write::write_all(&mut fichier, octets).map_err(Probleme::interne)?;
    fichier.sync_all().map_err(Probleme::interne)?;
    Ok((
        Source {
            dossier: "image".into(),
            nom,
        },
        taille.largeur,
        taille.hauteur,
    ))
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    fn source(dossier: &str, nom: &str) -> Source {
        Source {
            dossier: dossier.into(),
            nom: nom.into(),
        }
    }

    #[test]
    fn une_sortie_se_lit_dans_son_dossier_et_nulle_part_ailleurs() {
        let dossier = tempfile::tempdir().unwrap();
        let racine = dossier.path().join("output");
        fs::create_dir_all(racine.join("image")).unwrap();
        fs::write(racine.join("image").join("a.png"), b"png").unwrap();
        fs::write(racine.join("b.mp4"), b"mp4").unwrap();
        fs::write(dossier.path().join("secret.png"), b"x").unwrap();
        assert_eq!(
            fichier_genere(&racine, &source("image", "a.png")).unwrap().1,
            "image/png"
        );
        assert_eq!(fichier_genere(&racine, &source("", "b.mp4")).unwrap().1, "video/mp4");
        for mauvaise in [
            source("..", "secret.png"),
            source("image", "../a.png"),
            source("image", "a.exe"),
            source("autre", "a.png"),
            source("image", "con.png"),
            source("image", "a.png."),
        ] {
            assert_eq!(
                fichier_genere(&racine, &mauvaise).unwrap_err().code,
                Code::SortieGenereeInvalide
            );
        }
        assert_eq!(
            fichier_genere(&racine, &source("image", "absent.png"))
                .unwrap_err()
                .code,
            Code::FichierPriseAbsent
        );
        assert_eq!(source("objet", "x.GLB").image_d_objet(), Some(source("objet", "x.png")));
        assert_eq!(source("image", "x.png").image_d_objet(), None);
    }

    #[test]
    fn un_modele_se_nomme_comme_dans_les_noms_des_creations() {
        // Ce que `modelSlug` (lib/output-names.mjs) rend pour ces noms.
        let noms: Vec<String> = ["Krea 2", "LTX 2.5", "Éclair œuvre", "", "---", "image importee"]
            .into_iter()
            .map(modele_en_nom)
            .collect();
        assert_eq!(
            noms,
            [
                "krea-2",
                "ltx-2-5",
                "eclair-oeuvre",
                "axolithe",
                "axolithe",
                "image-importee"
            ]
        );
        let nom = nom_de_creation("Krea 2");
        assert_eq!(nom.len(), "2026-11-17_14-32-05_krea-2_a3f9".len());
        assert!(nom.contains("_krea-2_"));
        // L'heure du fuseau de cet ordinateur, celle d'été comprise.
        let paris = jiff::tz::TimeZone::get("Europe/Paris").unwrap();
        let ete: jiff::Timestamp = "2026-07-14T12:30:05Z".parse().unwrap();
        let nom = nom_a(&ete.to_zoned_datetime(paris.clone()), "Krea 2");
        assert!(nom.starts_with("2026-07-14_14-30-05_krea-2_"), "{nom}");
        let hiver: jiff::Timestamp = "2026-12-31T23:30:00Z".parse().unwrap();
        let nom = nom_a(&hiver.to_zoned_datetime(paris), "Krea 2");
        assert!(nom.starts_with("2027-01-01_00-30-00_krea-2_"), "{nom}");
    }

    #[test]
    fn une_prise_dont_le_fichier_a_ete_efface_a_la_main_est_partie_dans_le_doute_non() {
        let dossier = tempfile::tempdir().unwrap();
        let racine = dossier.path().join("output");
        fs::create_dir_all(racine.join("image")).unwrap();
        fs::write(racine.join("image").join("la.png"), b"png").unwrap();
        let creation = |dossier: &str, nom: &str| json!({"provider": "native", "outputs": [{"source": {"filename": nom, "subfolder": dossier, "type": "output"}}]});
        let presence = Presence::lire(&racine);
        assert!(!presence.partie(creation("image", "la.png").as_object().unwrap(), 0));
        assert!(presence.partie(creation("image", "partie.png").as_object().unwrap(), 0));
        // Le dossier `objet` effacé lui-même : ses fichiers sont partis.
        assert!(presence.partie(creation("objet", "x.glb").as_object().unwrap(), 0));
        assert!(presence.partie(json!({"outputs": [{"removed": true}]}).as_object().unwrap(), 0));
        // Un ComfyUI d'avant n'est pas vérifiable ici.
        assert!(
            !presence.partie(
                json!({"outputs": [{"source": {"filename": "x", "subfolder": "z"}}]})
                    .as_object()
                    .unwrap(),
                0
            )
        );
        // Le dossier des sorties qui ne se lit pas : tout est montré.
        let ailleurs = Presence::lire(&dossier.path().join("absent"));
        assert!(!ailleurs.partie(creation("image", "partie.png").as_object().unwrap(), 0));
    }
}
