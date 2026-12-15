//! Les médias (étape 7, `moodix-media`) : films et ondes des prises, sons importés, exports des bobines, archives ZIP.
//!
//! Porter une route : l'ajouter dans `routes()` et la retirer de `NON_PORTEES`, dans le même commit.
//!
//! Portées : les sons apportés de l'ordinateur pour les bobines (leur liste, leur fichier, leur onde, l'import). Les
//! autres attendent la galerie des prises (le store) : leurs pièces sont prêtes dans `moodix-media` (voir
//! `NON_PORTEES`).

use std::io::Write as _;
use std::time::SystemTime;

use axum::Router;
use axum::body::Body;
use axum::extract::{Path, RawQuery, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::routing::{get as route_get, post as route_post};
use futures_util::StreamExt;
use moodix_core::file::{Demande, Genre, Politique};
use moodix_core::{Code, Probleme};
use moodix_media::sons::{self, Apporte, LIMITE};
use serde_json::{Value, json};

use crate::etat::Etat;
use crate::fichier_servi;
use crate::inventaire::{Domaine::Medias, RouteConnue, get, post};
use crate::reponse::{Resultat, json as repondre};
use crate::securite::{cle_media, cle_media_valide};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/montage-sounds/{projet}", route_get(liste))
        .route("/api/montages/import-sound", route_post(importer))
        .route("/media/montage-sounds/{projet}/{fichier}", route_get(fichier_son))
        .route("/media/montage-waves/{projet}/{fichier}", route_get(onde_son))
}

/// Les routes de l'ancien serveur que ce domaine n'a pas encore portées : elles répondent 501. Toutes attendent la
/// galerie des prises (une prise, son fichier, son numéro), portée par le store ; les pièces sont prêtes :
/// - films, bandes, ondes d'une prise : `moodix_media::film::lire_film`, `ondes::niveaux` (gardés à côté de la
///   vignette, `moodix_store::vignettes`), une lecture à la fois (`Genre::LectureFilm`, `Lieu::Processeur`) ;
/// - les fichiers des bobines (`autoexport`) : `moodix_media::bobine::travaux::Bobines`, son `Monde` à écrire avec la
///   galerie ; `export-takes` : `bobine::export::exporter_prises` ; `export` (un film gardé comme prise) :
///   `bobine::assemblage_de`, `assemblage::assembler`, puis la fiche dans le fichier (`fiche::ecrire_creation`) ;
/// - le ZIP des prises : `moodix_media::zip`.
#[rustfmt::skip]
pub const NON_PORTEES: &[RouteConnue] = &[
    get("/media/films/{conversation}/{creation}/{sortie}", Medias, 7),
    get("/media/strips/{conversation}/{creation}/{sortie}", Medias, 7),
    get("/media/waves/{conversation}/{creation}/{sortie}", Medias, 7),
    get("/media/zips/{archive}", Medias, 7),
    get("/api/montages/autoexport", Medias, 7),
    post("/api/montages/autoexport", Medias, 7),
    post("/api/montages/export", Medias, 7),
    post("/api/montages/export-takes", Medias, 7),
    post("/api/takes/zip", Medias, 7),
];

/// Un son apporté comme la Bobine le joue (`originalUrl`) et dessine son onde (`filmUrl`).
fn vu(etat: &Etat, projet: &str, son: &Apporte) -> Value {
    let a = format!("{projet}/{}", son.file);
    json!({
        "file": son.file,
        "name": son.name,
        "seconds": son.seconds,
        "originalUrl": format!("/media/montage-sounds/{a}?key={}", cle_media(&etat.secret_medias, &a, "montage-sound")),
        "filmUrl": format!("/media/montage-waves/{a}?key={}", cle_media(&etat.secret_medias, &a, "montage-wave")),
    })
}

fn sons(etat: &Etat) -> sons::Sons {
    sons::Sons::new(&etat.dossiers.donnees)
}

/// GET /api/montage-sounds/{projet} : les sons apportés pour les bobines du projet, le dernier d'abord.
async fn liste(State(etat): State<Etat>, Path(projet): Path<String>) -> Resultat {
    let projet = sons::projet(&projet)?.to_owned();
    let trouves = tokio::task::spawn_blocking({
        let sons = sons(&etat);
        let projet = projet.clone();
        move || sons.liste(&projet)
    })
    .await
    .map_err(Probleme::interne)??;
    let vus: Vec<Value> = trouves.iter().map(|son| vu(&etat, &projet, son)).collect();
    Ok(repondre(StatusCode::OK, &json!({ "sounds": vus })))
}

/// Une adresse de son apporté, vérifiée comme l'ancien serveur : sinon « Page introuvable. ».
fn adresse_de_son<'a>(projet: &'a str, fichier: &'a str) -> Result<(&'a str, &'a str), Probleme> {
    if sons::projet(projet).is_err() || !sons::fichier_son(fichier) {
        return Err(Probleme::new(Code::PageIntrouvable));
    }
    Ok((projet, fichier))
}

/// GET /media/montage-sounds/{projet}/{fichier}?key= : son fichier (avec `Range`).
async fn fichier_son(
    State(etat): State<Etat>,
    Path((projet, fichier)): Path<(String, String)>,
    RawQuery(requete): RawQuery,
    entetes: HeaderMap,
) -> Resultat {
    let (projet, fichier) = adresse_de_son(&projet, &fichier)?;
    let id = format!("{projet}/{fichier}");
    cle_media_valide(
        &etat.secret_medias,
        fichier_servi::cle_donnee(requete.as_deref()),
        &id,
        "montage-sound",
    )?;
    let chemin = sons(&etat).chemin(projet, fichier)?;
    Ok(fichier_servi::servir(&chemin, "audio/wav", &entetes).await?)
}

/// GET /media/montage-waves/{projet}/{fichier}?key= : son onde, `frames: 0` (ce que le film d'une prise donne).
async fn onde_son(
    State(etat): State<Etat>,
    Path((projet, fichier)): Path<(String, String)>,
    RawQuery(requete): RawQuery,
) -> Resultat {
    let (projet, fichier) = adresse_de_son(&projet, &fichier)?;
    let id = format!("{projet}/{fichier}");
    cle_media_valide(
        &etat.secret_medias,
        fichier_servi::cle_donnee(requete.as_deref()),
        &id,
        "montage-wave",
    )?;
    let carte = sons(&etat).carte(projet, fichier)?;
    let mut onde = carte.wave;
    if let Value::Object(champs) = &mut onde {
        champs.insert("frames".into(), json!(0));
    }
    let mut reponse = repondre(StatusCode::OK, &onde);
    // Écrite une fois et jamais changée : le navigateur la garde.
    reponse.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=31536000, immutable"),
    );
    Ok(reponse)
}

/// Un en-tête écrit par `encodeURIComponent`, relu ; un texte qui ne se décode pas : rien.
fn decode(texte: &str) -> Option<String> {
    let octets = texte.as_bytes();
    let mut sortie = Vec::with_capacity(octets.len());
    let mut a = 0;
    while a < octets.len() {
        if octets[a] == b'%' {
            let chiffres = std::str::from_utf8(octets.get(a + 1..a + 3)?).ok()?;
            sortie.push(u8::from_str_radix(chiffres, 16).ok()?);
            a += 3;
        } else {
            sortie.push(octets[a]);
            a += 1;
        }
    }
    String::from_utf8(sortie).ok()
}

fn entete<'a>(entetes: &'a HeaderMap, nom: &str) -> &'a str {
    entetes
        .get(nom)
        .and_then(|valeur| valeur.to_str().ok())
        .unwrap_or_default()
}

fn trop_gros() -> Probleme {
    Probleme::new(Code::FichierTropVolumineux).avec("mo", LIMITE / (1024 * 1024))
}

/// POST /api/montages/import-sound : un fichier de l'ordinateur déposé sur la piste « Audio » de la Bobine, son son
/// copié à côté des bobines du projet (aucune prise). La page le pose sur sa bobine.
async fn importer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    // L'arrêt ou une mise à jour en cours : « L’application est occupée. ».
    let place = etat
        .file
        .prendre(Demande::new(Genre::ImportSon, &[], false), Politique::SiLibre)
        .await
        .map_err(|_| Probleme::new(Code::ApplicationOccupee))?;
    let nom = decode(entete(&entetes, "x-sound-name")).ok_or_else(|| Probleme::new(Code::NomFichierInvalide))?;
    let projet = match entete(&entetes, "x-sound-project") {
        "" => "inbox".to_owned(),
        texte => decode(texte).ok_or_else(|| Probleme::new(Code::NomFichierInvalide))?,
    };
    let projet = sons::projet(&projet)?.to_owned();
    let nom = sons::nom_du_son(&nom)?;
    moodix_store::bobines::projet_requis(&etat.base, &projet).await?;
    let longueur: Option<u64> = entete(&entetes, header::CONTENT_LENGTH.as_str()).parse().ok();
    if longueur.is_some_and(|longueur| longueur > LIMITE) {
        return Err(trop_gros().into());
    }
    let travail = etat.dossiers.donnees.join("tmp").join("sons");
    std::fs::create_dir_all(&travail).map_err(Probleme::interne)?;
    let extension = std::path::Path::new(&nom)
        .extension()
        .map(|extension| extension.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let envoye = travail.join(format!("envoi-{}.{extension}", uuid_court()));
    let recu = recevoir(corps, &envoye).await;
    let taille = match recu {
        Ok(taille) => taille,
        Err(probleme) => {
            let _ = std::fs::remove_file(&envoye);
            return Err(probleme.into());
        }
    };
    if taille == 0 {
        let _ = std::fs::remove_file(&envoye);
        return Err(Probleme::new(Code::FichierVide).into());
    }
    let ffmpeg = match etat.ffmpeg.obtenir().await {
        Ok(ffmpeg) => ffmpeg,
        Err(probleme) => {
            let _ = std::fs::remove_file(&envoye);
            return Err(probleme.into());
        }
    };
    let carte = sons(&etat)
        .ajouter(&ffmpeg, &projet, &nom, &envoye, &travail, place.annulation())
        .await?;
    drop(place);
    let son = Apporte {
        file: carte.file,
        name: carte.name,
        seconds: carte.seconds,
        created_at: carte.created_at,
    };
    Ok(repondre(StatusCode::CREATED, &vu(&etat, &projet, &son)))
}

fn uuid_court() -> String {
    let octets: [u8; 16] = rand::random();
    hex::encode(octets)
}

/// Le corps de la demande écrit dans `vers`, `LIMITE` octets au plus : sa taille.
async fn recevoir(corps: Body, vers: &std::path::Path) -> Result<u64, Probleme> {
    let mut fichier = std::fs::File::options()
        .write(true)
        .create_new(true)
        .open(vers)
        .map_err(Probleme::interne)?;
    let mut flux = corps.into_data_stream();
    let mut taille = 0u64;
    while let Some(morceau) = flux.next().await {
        let morceau = morceau.map_err(Probleme::interne)?;
        taille += morceau.len() as u64;
        if taille > LIMITE {
            return Err(trop_gros());
        }
        fichier.write_all(&morceau).map_err(Probleme::interne)?;
    }
    fichier.sync_all().map_err(Probleme::interne)?;
    Ok(taille)
}

/// Au lancement, sans être attendu : les sons qu'aucune bobine n'a nommés depuis une semaine partent.
pub fn au_lancement(etat: &Etat) {
    let etat = etat.clone();
    tokio::spawn(async move {
        let partis = sons(&etat)
            .balayer(
                |projet| {
                    let base = etat.base.clone();
                    async move {
                        moodix_store::bobines::sons_importes(&base, &projet)
                            .await
                            .ok()
                            .flatten()
                    }
                },
                SystemTime::now(),
            )
            .await;
        if !partis.is_empty() {
            tracing::info!(
                "{} sons apportés qu'aucune bobine ne nomme plus sont partis",
                partis.len()
            );
        }
    });
}

#[cfg(test)]
mod essais {
    use super::decode;

    #[test]
    fn un_en_tete_ecrit_par_encode_uri_component() {
        assert_eq!(
            decode("pluie%20d%E2%80%99%C3%A9t%C3%A9.mp3").as_deref(),
            Some("pluie d’été.mp3")
        );
        assert_eq!(decode("inbox").as_deref(), Some("inbox"));
        assert_eq!(decode("%E2%80"), None);
        assert_eq!(decode("%zz"), None);
    }
}
