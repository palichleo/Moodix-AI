//! Les vignettes des créations (lib/thumbnails.mjs) : de petites images montrées là où l'original serait réduit de
//! toute façon (la couverture d'un projet, une carte du Studio, une tuile pendant que l'original charge). La page
//! les fait (elle a l'original décodé, d'une image comme d'une vidéo) et les envoie une fois ; le serveur garde le
//! fichier (`thumbnails/<conversation>.<création>.<sortie>.jpg`), sa version et ses couleurs.
//!
//! Le film d'une prise sur la piste de la Bobine (`<clé>.wave.json`, `<clé>.strip.jpg`) est lu par l'étape 7 ; ses
//! fichiers partent ici avec la prise.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use moodix_core::fichiers::ecrire_entier;
use moodix_core::{Code, Probleme};
use rusqlite::{OptionalExtension, params};
use serde_json::Value;

use crate::Base;
use crate::aides::{dans, sql};
use crate::js;

/// Une vignette pèse au plus 400 Ko.
pub const OCTETS_MAX: usize = 400 * 1024;
/// Les fichiers du film d'une prise, à côté de sa vignette.
pub const ONDE: &str = ".wave.json";
pub const BANDE: &str = ".strip.jpg";

/// Le dossier des vignettes, dans le dossier des données.
pub fn dossier(donnees: &Path) -> PathBuf {
    donnees.join("thumbnails")
}

/// Une clé de vignette bien formée : `<uuid>.<uuid>.<1 à 3 chiffres>`.
pub fn cle_valide(cle: &str) -> bool {
    let mut parties = cle.splitn(3, '.');
    let (Some(conversation), Some(creation), Some(sortie)) = (parties.next(), parties.next(), parties.next()) else {
        return false;
    };
    js::est_uuid(conversation)
        && js::est_uuid(creation)
        && (1..=3).contains(&sortie.len())
        && sortie.bytes().all(|octet| octet.is_ascii_digit())
}

/// Le nom sous lequel la vignette d'une sortie est gardée (`Thumbnails.key`).
pub fn cle(conversation: &str, creation: &str, sortie: &str) -> Result<String, Probleme> {
    let sortie: u64 = if !sortie.is_empty() && sortie.bytes().all(|octet| octet.is_ascii_digit()) {
        sortie.parse().map_err(|_| Probleme::new(Code::VignetteInvalide))?
    } else {
        return Err(Probleme::new(Code::VignetteInvalide));
    };
    let cle = format!("{conversation}.{creation}.{sortie}");
    if cle_valide(&cle) {
        Ok(cle)
    } else {
        Err(Probleme::new(Code::VignetteInvalide))
    }
}

/// Les couleurs d'une vignette telles que la page les donne, pour le dégradé montré pendant qu'une prise charge :
/// 2 à 4 `#rrggbb` en minuscules, une liste ou les mots de `X-Colors` (séparés par des virgules). Sinon rien.
pub fn couleurs_valides(valeur: &Value) -> Option<Vec<String>> {
    let liste: Vec<Value> = match valeur {
        Value::String(texte) => texte.split(',').map(|mot| Value::String(mot.to_string())).collect(),
        Value::Array(liste) => liste.clone(),
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::Object(_) => return None,
    };
    if !(2..=4).contains(&liste.len()) {
        return None;
    }
    liste
        .iter()
        .map(|couleur| {
            let texte = couleur.as_str()?;
            let bonne = texte.len() == 7
                && texte.starts_with('#')
                && texte[1..]
                    .bytes()
                    .all(|o| o.is_ascii_digit() || (b'a'..=b'f').contains(&o));
            bonne.then(|| texte.to_string())
        })
        .collect()
}

/// Ce que la base sait d'une vignette : sa version (l'instant de son écriture, en millisecondes ; rien sans
/// fichier) et ses couleurs.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Etat {
    pub version: Option<i64>,
    pub couleurs: Option<Vec<String>>,
}

fn etat_de(connexion: &rusqlite::Connection, cle: &str) -> Result<Etat, Probleme> {
    let ligne: Option<(Option<i64>, Option<String>)> = connexion
        .query_row(
            "SELECT version, couleurs FROM vignettes WHERE cle = ?1",
            params![cle],
            |rangee| Ok((rangee.get(0)?, rangee.get(1)?)),
        )
        .optional()
        .map_err(sql)?;
    let Some((version, couleurs)) = ligne else {
        return Ok(Etat::default());
    };
    let couleurs = couleurs
        .and_then(|texte| moodix_core::json::lire(texte.as_bytes()).ok())
        .and_then(|valeur| couleurs_valides(&valeur));
    Ok(Etat { version, couleurs })
}

/// L'état d'une vignette.
pub async fn etat(base: &Base, cle: &str) -> Result<Etat, Probleme> {
    let cle = cle.to_string();
    dans(base, move |connexion| etat_de(connexion, &cle)).await
}

/// Le nombre qui change quand la vignette est réécrite (dans son adresse : refaite, elle est redemandée) ; 0 sans
/// vignette.
pub async fn version(base: &Base, cle: &str) -> Result<i64, Probleme> {
    Ok(etat(base, cle).await?.version.unwrap_or(0))
}

/// La version d'une vignette telle que son adresse la dit (`&v=`) : en base 36, comme `toString(36)`.
pub fn version_dans_l_adresse(version: i64) -> String {
    const CHIFFRES: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let mut reste = version.unsigned_abs();
    let mut sortie = Vec::new();
    loop {
        sortie.push(char::from(CHIFFRES[(reste % 36) as usize]));
        reste /= 36;
        if reste == 0 {
            break;
        }
    }
    if version < 0 {
        sortie.push('-');
    }
    sortie.into_iter().rev().collect()
}

/// L'instant de la dernière écriture d'un fichier, en millisecondes.
pub fn instant_du_fichier(chemin: &Path) -> io::Result<i64> {
    let modifie = fs::metadata(chemin)?.modified()?;
    Ok(modifie
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |duree| i64::try_from(duree.as_millis()).unwrap_or(i64::MAX)))
}

/// Garde un JPEG que la page a fait. Écrit une fois : une création ne change pas. `remplacer` : refaite, celle
/// gardée étant noire (une image que le navigateur n'avait pas décodée). Rend si elle a été écrite.
pub async fn ecrire(
    base: &Base,
    donnees: &Path,
    cle: &str,
    octets: Vec<u8>,
    remplacer: bool,
) -> Result<bool, Probleme> {
    if !cle_valide(cle) {
        return Err(Probleme::new(Code::VignetteInvalide));
    }
    if octets.len() < 4 || !octets.starts_with(&[0xff, 0xd8, 0xff]) {
        return Err(Probleme::new(Code::VignetteJpeg));
    }
    if octets.len() > OCTETS_MAX {
        return Err(Probleme::new(Code::VignetteTropLourde));
    }
    let avant = etat(base, cle).await?;
    if avant.version.is_some() && !remplacer {
        return Ok(false);
    }
    let dossier = dossier(donnees);
    let chemin = dossier.join(format!("{cle}.jpg"));
    let version = tokio::task::spawn_blocking(move || -> io::Result<i64> {
        fs::create_dir_all(&dossier)?;
        ecrire_entier(&chemin, &octets)?;
        instant_du_fichier(&chemin)
    })
    .await
    .map_err(Probleme::interne)?
    .map_err(Probleme::interne)?;
    let cle = cle.to_string();
    // Refaite : les couleurs de celle qu'elle remplace ne sont plus les siennes.
    let garde_couleurs = avant.version.is_none();
    dans(base, move |connexion| {
        connexion
            .execute(
                "INSERT INTO vignettes (cle, version, couleurs) VALUES (?1, ?2, NULL) ON CONFLICT (cle) DO UPDATE \
                 SET version = excluded.version, couleurs = CASE WHEN ?3 THEN couleurs ELSE NULL END",
                params![cle, version, garde_couleurs],
            )
            .map_err(sql)?;
        Ok(true)
    })
    .await
}

/// Garde les couleurs de la vignette `cle` (2 à 4 `#rrggbb`).
pub async fn peindre(base: &Base, cle: &str, couleurs: &Value) -> Result<(), Probleme> {
    if !cle_valide(cle) {
        return Err(Probleme::new(Code::VignetteInvalide));
    }
    let couleurs = couleurs_valides(couleurs).ok_or_else(|| Probleme::new(Code::CouleursVignetteInvalides))?;
    let texte = serde_json::to_string(&couleurs).map_err(Probleme::interne)?;
    let cle = cle.to_string();
    dans(base, move |connexion| {
        connexion
            .execute(
                "INSERT INTO vignettes (cle, version, couleurs) VALUES (?1, NULL, ?2) \
                 ON CONFLICT (cle) DO UPDATE SET couleurs = excluded.couleurs",
                params![cle, texte],
            )
            .map_err(sql)?;
        Ok(())
    })
    .await
}

/// Les octets d'une vignette gardée. Son fichier parti : elle est oubliée, la page la refera.
pub async fn lire(base: &Base, donnees: &Path, cle: &str) -> Result<Vec<u8>, Probleme> {
    if etat(base, cle).await?.version.is_none() {
        return Err(Probleme::new(Code::VignetteIntrouvable));
    }
    let chemin = dossier(donnees).join(format!("{cle}.jpg"));
    match tokio::fs::read(&chemin).await {
        Ok(octets) => Ok(octets),
        Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => {
            let cle = cle.to_string();
            dans(base, move |connexion| {
                connexion
                    .execute("UPDATE vignettes SET version = NULL WHERE cle = ?1", params![cle])
                    .map_err(sql)
            })
            .await?;
            Err(Probleme::new(Code::VignetteIntrouvable))
        }
        Err(erreur) => Err(Probleme::interne(erreur)),
    }
}

/// Ce qu'on oublie : toutes les vignettes, celles d'une conversation, d'une de ses créations, ou d'une sortie.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Oubli {
    Toutes,
    Conversation(String),
    Creation(String, String),
    Sortie(String, String, u32),
}

impl Oubli {
    fn prend(&self, cle: &str) -> bool {
        match self {
            Oubli::Toutes => true,
            Oubli::Conversation(conversation) => cle.starts_with(&format!("{conversation}.")),
            Oubli::Creation(conversation, creation) => cle.starts_with(&format!("{conversation}.{creation}.")),
            Oubli::Sortie(conversation, creation, sortie) => cle == format!("{conversation}.{creation}.{sortie}"),
        }
    }
}

/// Oublie des vignettes, leurs fichiers, leurs couleurs et les films de leurs prises.
pub async fn oublier(base: &Base, donnees: &Path, oubli: Oubli) -> Result<(), Probleme> {
    let dossier = dossier(donnees);
    let pour_fichiers = oubli.clone();
    tokio::task::spawn_blocking(move || -> io::Result<()> {
        let entrees = match fs::read_dir(&dossier) {
            Ok(entrees) => entrees,
            Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(erreur) => return Err(erreur),
        };
        for entree in entrees {
            let entree = entree?;
            let nom = entree.file_name().to_string_lossy().into_owned();
            let cle = [".jpg", ONDE, BANDE]
                .iter()
                .filter_map(|fin| nom.strip_suffix(fin))
                .find(|cle| cle_valide(cle));
            if cle.is_some_and(|cle| pour_fichiers.prend(cle)) {
                match fs::remove_file(entree.path()) {
                    Ok(()) => {}
                    Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => {}
                    Err(erreur) => return Err(erreur),
                }
            }
        }
        Ok(())
    })
    .await
    .map_err(Probleme::interne)?
    .map_err(Probleme::interne)?;
    dans(base, move |connexion| {
        let transaction = connexion.transaction().map_err(sql)?;
        let cles: Vec<String> = {
            let mut requete = transaction.prepare("SELECT cle FROM vignettes").map_err(sql)?;
            requete
                .query_map([], |rangee| rangee.get(0))
                .map_err(sql)?
                .collect::<rusqlite::Result<Vec<_>>>()
                .map_err(sql)?
        };
        for cle in cles.iter().filter(|cle| oubli.prend(cle)) {
            transaction
                .execute("DELETE FROM vignettes WHERE cle = ?1", params![cle])
                .map_err(sql)?;
        }
        transaction.commit().map_err(sql)
    })
    .await
}

/// Le nom de la vignette d'une sortie, pour une sortie déjà vérifiée par sa fiche (sans erreur à dire).
pub fn nom(conversation: &str, creation: &str, rang: usize) -> String {
    format!("{conversation}.{creation}.{rang}")
}

/// Le fichier d'une vignette.
pub fn chemin(donnees: &Path, cle: &str) -> PathBuf {
    dossier(donnees).join(format!("{cle}.jpg"))
}

/// Toutes les vignettes connues, par leur nom : ce qu'une liste de prises dit de chacune (`thumbUrl`, `colors`).
pub fn connues(connexion: &rusqlite::Connection) -> Result<std::collections::HashMap<String, Etat>, Probleme> {
    let mut requete = connexion
        .prepare_cached("SELECT cle, version, couleurs FROM vignettes")
        .map_err(sql)?;
    let lignes = requete
        .query_map([], |rangee| {
            Ok((
                rangee.get::<_, String>(0)?,
                rangee.get::<_, Option<i64>>(1)?,
                rangee.get::<_, Option<String>>(2)?,
            ))
        })
        .map_err(sql)?;
    let mut connues = std::collections::HashMap::new();
    for ligne in lignes {
        let (cle, version, couleurs) = ligne.map_err(sql)?;
        let couleurs = couleurs
            .and_then(|texte| moodix_core::json::lire(texte.as_bytes()).ok())
            .and_then(|valeur| couleurs_valides(&valeur));
        connues.insert(cle, Etat { version, couleurs });
    }
    Ok(connues)
}

/// Comme `oublier`, dans une transaction déjà ouverte (une prise ou une conversation effacée pour de bon) : les
/// lignes partent avec la transaction, les fichiers aussitôt (une vignette sans sa prise ne se montre jamais).
pub fn oublier_dans(connexion: &rusqlite::Connection, donnees: &Path, oubli: &Oubli) -> Result<(), Probleme> {
    let cles: Vec<String> = {
        let mut requete = connexion.prepare_cached("SELECT cle FROM vignettes").map_err(sql)?;
        requete
            .query_map([], |rangee| rangee.get(0))
            .map_err(sql)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(sql)?
    };
    for cle in cles.iter().filter(|cle| oubli.prend(cle)) {
        connexion
            .execute("DELETE FROM vignettes WHERE cle = ?1", params![cle])
            .map_err(sql)?;
    }
    let Ok(entrees) = fs::read_dir(dossier(donnees)) else {
        return Ok(());
    };
    for entree in entrees.flatten() {
        let nom = entree.file_name().to_string_lossy().into_owned();
        let cle = [".jpg", ONDE, BANDE]
            .iter()
            .filter_map(|fin| nom.strip_suffix(fin))
            .find(|cle| cle_valide(cle));
        if cle.is_some_and(|cle| oubli.prend(cle)) {
            match fs::remove_file(entree.path()) {
                Ok(()) => {}
                Err(erreur) if erreur.kind() == io::ErrorKind::NotFound => {}
                Err(erreur) => tracing::warn!("vignette gardée : {erreur}"),
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod essais {
    //! tests/thumbnails.mjs, ce qui ne demande ni la page ni les prises.
    use super::*;
    use serde_json::json;

    const CONVERSATION: &str = "a1111111-1111-4111-8111-111111111111";
    const AUTRE: &str = "b2222222-2222-4222-8222-222222222222";
    const CREATION: &str = "c3333333-3333-4333-8333-333333333333";

    fn jpeg() -> Vec<u8> {
        let mut octets = vec![0xff, 0xd8, 0xff, 0xe0];
        octets.extend([1u8; 64]);
        octets
    }

    fn ouvrir() -> (tempfile::TempDir, Base) {
        let dossier = tempfile::tempdir().unwrap();
        let base = Base::ouvrir(&dossier.path().join("moodix.sqlite")).unwrap();
        (dossier, base)
    }

    #[tokio::test]
    async fn une_vignette_est_gardee_une_fois_relue_puis_oubliee_avec_sa_conversation() {
        let (dossier, base) = ouvrir();
        let donnees = dossier.path();
        let cle_une = cle(CONVERSATION, CREATION, "0").unwrap();
        let cle_deux = cle(AUTRE, CREATION, "2").unwrap();
        assert_eq!(version(&base, &cle_une).await.unwrap(), 0);
        assert!(ecrire(&base, donnees, &cle_une, jpeg(), false).await.unwrap());
        let mut autre = jpeg();
        autre.extend([0u8; 8]);
        assert!(
            !ecrire(&base, donnees, &cle_une, autre, false).await.unwrap(),
            "une création ne change pas"
        );
        assert_eq!(lire(&base, donnees, &cle_une).await.unwrap(), jpeg());
        ecrire(&base, donnees, &cle_deux, jpeg(), false).await.unwrap();
        oublier(&base, donnees, Oubli::Conversation(CONVERSATION.into()))
            .await
            .unwrap();
        assert_eq!(version(&base, &cle_une).await.unwrap(), 0);
        assert!(version(&base, &cle_deux).await.unwrap() > 0);
        assert_eq!(
            lire(&base, donnees, &cle_une).await.unwrap_err().code,
            Code::VignetteIntrouvable
        );
        oublier(&base, donnees, Oubli::Toutes).await.unwrap();
        assert_eq!(fs::read_dir(super::dossier(donnees)).unwrap().count(), 0);
    }

    #[tokio::test]
    async fn seul_un_petit_jpeg_sous_un_nom_bien_forme_est_garde() {
        let (dossier, base) = ouvrir();
        let cle_une = cle(CONVERSATION, CREATION, "0").unwrap();
        let svg = ecrire(
            &base,
            dossier.path(),
            &cle_une,
            b"<svg onload=alert(1)>".to_vec(),
            false,
        )
        .await;
        assert_eq!(svg.unwrap_err().code, Code::VignetteJpeg);
        let mut lourd = jpeg();
        lourd.extend(vec![0u8; 500 * 1024]);
        let trop = ecrire(&base, dossier.path(), &cle_une, lourd, false).await.unwrap_err();
        assert_eq!((trop.code, trop.statut), (Code::VignetteTropLourde, 413));
        assert_eq!(cle("../..", CREATION, "0").unwrap_err().code, Code::VignetteInvalide);
        assert_eq!(
            cle(CONVERSATION, CREATION, "0/../x").unwrap_err().code,
            Code::VignetteInvalide
        );
        assert_eq!(
            cle(CONVERSATION, CREATION, "007").unwrap(),
            format!("{CONVERSATION}.{CREATION}.7")
        );
        assert!(!cle_valide("notes"));
    }

    #[tokio::test]
    async fn une_vignette_noire_n_est_reecrite_que_sur_demande_sous_une_nouvelle_adresse() {
        let (dossier, base) = ouvrir();
        let cle_une = cle(CONVERSATION, CREATION, "0").unwrap();
        ecrire(&base, dossier.path(), &cle_une, jpeg(), false).await.unwrap();
        peindre(&base, &cle_une, &json!(["#010203", "#040506"])).await.unwrap();
        let premiere = version(&base, &cle_une).await.unwrap();
        assert!(premiere > 0);
        tokio::time::sleep(std::time::Duration::from_millis(30)).await;
        let mut encore = jpeg();
        encore.extend([2u8; 8]);
        assert!(
            !ecrire(&base, dossier.path(), &cle_une, encore.clone(), false)
                .await
                .unwrap()
        );
        assert_eq!(version(&base, &cle_une).await.unwrap(), premiere);
        assert!(
            ecrire(&base, dossier.path(), &cle_une, encore.clone(), true)
                .await
                .unwrap()
        );
        assert_eq!(lire(&base, dossier.path(), &cle_une).await.unwrap(), encore);
        assert_ne!(version(&base, &cle_une).await.unwrap(), premiere);
        // Refaite : ses couleurs étaient celles de l'ancienne.
        assert_eq!(etat(&base, &cle_une).await.unwrap().couleurs, None);
    }

    #[tokio::test]
    async fn les_vignettes_d_une_creation_partent_avec_elle_et_ses_films_aussi() {
        let (dossier, base) = ouvrir();
        let gardee = "d4444444-4444-4444-8444-444444444444";
        let cles = [
            cle(CONVERSATION, CREATION, "0").unwrap(),
            cle(CONVERSATION, CREATION, "1").unwrap(),
            cle(CONVERSATION, gardee, "0").unwrap(),
            cle(AUTRE, CREATION, "0").unwrap(),
        ];
        for cle in &cles {
            ecrire(&base, dossier.path(), cle, jpeg(), false).await.unwrap();
        }
        fs::write(super::dossier(dossier.path()).join(format!("{}{ONDE}", cles[0])), "{}").unwrap();
        fs::write(
            super::dossier(dossier.path()).join(format!("{}{BANDE}", cles[1])),
            jpeg(),
        )
        .unwrap();
        oublier(
            &base,
            dossier.path(),
            Oubli::Creation(CONVERSATION.into(), CREATION.into()),
        )
        .await
        .unwrap();
        let mut restes: Vec<String> = fs::read_dir(super::dossier(dossier.path()))
            .unwrap()
            .map(|entree| entree.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        restes.sort();
        let mut attendus = vec![format!("{}.jpg", cles[2]), format!("{}.jpg", cles[3])];
        attendus.sort();
        assert_eq!(restes, attendus);
        oublier(&base, dossier.path(), Oubli::Sortie(AUTRE.into(), CREATION.into(), 0))
            .await
            .unwrap();
        assert_eq!(version(&base, &cles[3]).await.unwrap(), 0);
        assert!(version(&base, &cles[2]).await.unwrap() > 0);
    }

    #[test]
    fn la_version_s_ecrit_comme_tostring_36() {
        assert_eq!(version_dans_l_adresse(0), "0");
        assert_eq!(version_dans_l_adresse(35), "z");
        assert_eq!(version_dans_l_adresse(1_797_335_811_123), "mxonc3lf");
    }

    #[test]
    fn les_couleurs_sont_deux_a_quatre_rrggbb() {
        assert_eq!(
            couleurs_valides(&json!("#010203,#040506")),
            Some(vec!["#010203".into(), "#040506".into()])
        );
        for mauvaise in [
            json!(null),
            json!([]),
            json!(["#111111"]),
            json!(["red", "blue"]),
            json!("x"),
            json!(["#AABBCC", "#111111"]),
        ] {
            assert_eq!(couleurs_valides(&mauvaise), None, "{mauvaise}");
        }
        assert_eq!(
            couleurs_valides(&json!(["#111111", "#222222", "#333333", "#444444", "#555555"])),
            None
        );
    }
}
