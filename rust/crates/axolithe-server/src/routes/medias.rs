//! Les médias (étape 7, `axolithe-media`) : films et ondes des prises, sons importés, exports des bobines, archives ZIP.
//!
//! Portées : les sons apportés de l'ordinateur pour les bobines (leur liste, leur fichier, leur onde, l'import), le
//! film d'une prise (son onde et sa bande d'images), l'onde d'un son des Archives et le ZIP des prises choisies. Les fichiers
//! des bobines : `exports.rs`.

use std::collections::BTreeSet;
use std::io::Write as _;
use std::time::SystemTime;

use axolithe_core::file::{Demande, Genre, Politique};
use axolithe_core::{Code, Probleme};
use axolithe_media::sons::{self, Apporte, LIMITE};
use axolithe_store::bobines::d_avant::{SonRenomme, nommer_les_sons};
use axum::Router;
use axum::body::Body;
use axum::extract::{Path, RawQuery, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::routing::{get as route_get, post as route_post};
use futures_util::StreamExt;
use serde_json::{Value, json};

use crate::etat::Etat;
use crate::fichier_servi;
use crate::reponse::{Resultat, json as repondre};
use crate::securite::{cle_media, cle_media_valide};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/montage-sounds", route_get(liste))
        .route("/api/montages/import-sound", route_post(importer))
        .route("/media/montage-sounds/{fichier}", route_get(fichier_son))
        .route("/media/montage-waves/{fichier}", route_get(onde_son))
        .route(
            "/media/films/{conversation}/{creation}/{sortie}",
            route_get(film_de_prise),
        )
        .route(
            "/media/strips/{conversation}/{creation}/{sortie}",
            route_get(bande_de_prise),
        )
        .route(
            "/media/waves/{conversation}/{creation}/{sortie}",
            route_get(onde_de_prise),
        )
        .route("/api/takes/zip", route_post(archive_demandee))
        .route("/media/zips/{archive}", route_get(archive_servie))
}

/// Une sortie d'une prise telle qu'une adresse la dit, vérifiée comme l'ancien serveur : sinon « Page introuvable. ».
/// Sa clé (`?key=` sur `conversation/création/sortie` et `partie`) contrôlée ; rend la clé de sa vignette.
fn sortie_d_adresse(
    etat: &Etat,
    (conversation, creation, sortie): &(String, String, String),
    requete: Option<&str>,
    partie: &str,
) -> Result<String, Probleme> {
    let cle = axolithe_store::vignettes::cle(conversation, creation, sortie)
        .map_err(|_| Probleme::new(Code::PageIntrouvable))?;
    cle_media_valide(
        &etat.secret_medias,
        fichier_servi::cle_donnee(requete),
        &format!("{conversation}/{creation}/{sortie}"),
        partie,
    )?;
    Ok(cle)
}

/// Le genre d'une prise et la source de sa sortie, encore là, si c'est une prise du moteur de ces genres.
fn source_de_sortie(
    fiche: &serde_json::Map<String, Value>,
    sortie: &str,
    genres: &[&str],
) -> Result<(String, axolithe_store::medias::Source), Probleme> {
    let genre = fiche
        .get("mediaType")
        .and_then(Value::as_str)
        .unwrap_or("image")
        .to_owned();
    let source = sortie
        .parse::<usize>()
        .ok()
        .and_then(|rang| fiche.get("outputs")?.get(rang)?.get("source"))
        .and_then(axolithe_store::medias::Source::depuis);
    let du_moteur = fiche.get("provider").and_then(Value::as_str) == Some("native");
    source
        .filter(|_| du_moteur && genres.contains(&genre.as_str()))
        .map(|source| (genre, source))
        .ok_or_else(|| Probleme::new(Code::PriseSansFilm))
}

/// Le genre d'une prise et le fichier de sa sortie, si c'est une prise du moteur de ces genres.
async fn fichier_de_prise(
    etat: &Etat,
    (conversation, creation, sortie): &(String, String, String),
    genres: &[&str],
) -> Result<(String, std::path::PathBuf), Probleme> {
    let session = etat.session.clone();
    let (conversation, creation) = (conversation.clone(), creation.clone());
    let fiche = etat
        .base
        .faire(move |connexion| axolithe_store::prises::obtenir(connexion, &session, &conversation, &creation, false))
        .await?;
    let (genre, source) = source_de_sortie(&fiche, sortie, genres)?;
    let (chemin, _) = axolithe_store::medias::fichier_genere(&etat.dossiers.sorties, &source)?;
    Ok((genre, chemin))
}

fn immuable(mut reponse: axum::response::Response) -> axum::response::Response {
    reponse.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=31536000, immutable"),
    );
    reponse
}

/// GET /media/films/{conversation}/{creation}/{sortie}?key= : le film d'une prise, lu la première fois que la piste
/// de la Bobine le montre, puis gardé : `{ rate, sound, levels, frames, stripUrl? }`.
async fn film_de_prise(
    State(etat): State<Etat>,
    Path(adresse): Path<(String, String, String)>,
    RawQuery(requete): RawQuery,
) -> Resultat {
    let cle = sortie_d_adresse(&etat, &adresse, requete.as_deref(), "film")?;
    let garde = etat
        .films
        .film(&cle, |annulation| {
            let etat = etat.clone();
            let (adresse, cle) = (adresse.clone(), cle.clone());
            async move {
                const GENRES: [&str; 2] = ["video", "audio"];
                let (genre, chemin) = fichier_de_prise(&etat, &adresse, &GENRES).await?;
                let ffmpeg = etat.ffmpeg.obtenir().await?;
                let travail = etat.dossiers.donnees.join("tmp").join("films");
                let film =
                    axolithe_media::film::lire_film(&ffmpeg, &chemin, genre == "video", &travail, &annulation).await?;
                // Cherchée de nouveau et rangée d'un seul tenant de la base, que l'effacement prend aussi : effacée pendant
                // qu'on la lisait, rien n'est gardé.
                let (session, films) = (etat.session.clone(), etat.films.clone());
                let (conversation, creation, sortie) = adresse;
                etat.base
                    .faire(move |connexion| {
                        let fiche =
                            axolithe_store::prises::obtenir(connexion, &session, &conversation, &creation, false)?;
                        source_de_sortie(&fiche, &sortie, &GENRES)?;
                        films.garder(&cle, &film)
                    })
                    .await
            }
        })
        .await?;
    let (conversation, creation, sortie) = &adresse;
    let mut vu = json!({ "rate": garde.onde.rate, "sound": garde.onde.sound, "levels": garde.onde.levels, "frames": garde.images });
    if garde.images > 0 {
        let id = format!("{conversation}/{creation}/{sortie}");
        vu["stripUrl"] = json!(format!(
            "/media/strips/{id}?key={}",
            cle_media(&etat.secret_medias, &id, "strip")
        ));
    }
    Ok(immuable(repondre(StatusCode::OK, &vu)))
}

/// GET /media/strips/{conversation}/{creation}/{sortie}?key= : la bande d'images gardée d'une prise.
async fn bande_de_prise(
    State(etat): State<Etat>,
    Path(adresse): Path<(String, String, String)>,
    RawQuery(requete): RawQuery,
) -> Resultat {
    let cle = sortie_d_adresse(&etat, &adresse, requete.as_deref(), "strip")?;
    let octets = etat.films.bande(&cle)?;
    let mut reponse = axum::response::Response::new(Body::from(octets));
    reponse
        .headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static("image/jpeg"));
    Ok(immuable(reponse))
}

/// Le plus gros WAV dont l'onde est lue pour une vignette.
const ONDE_OCTETS: u64 = 96 * 1024 * 1024;

/// GET /media/waves/{conversation}/{creation}/{sortie}?key= : l'onde d'un son pour sa tuile des Archives,
/// `{ levels }` de 0 à 1, ou `{ levels: null }` quand son fichier ne se lit pas (dit sans erreur : la tuile garde
/// une onde plate). Lue à chaque demande (quelques millisecondes) ; le navigateur garde ce qui a été lu.
async fn onde_de_prise(
    State(etat): State<Etat>,
    Path(adresse): Path<(String, String, String)>,
    RawQuery(requete): RawQuery,
) -> Resultat {
    sortie_d_adresse(&etat, &adresse, requete.as_deref(), "wave")?;
    let niveaux = match fichier_de_prise(&etat, &adresse, &["audio"]).await {
        Ok((_, chemin)) => tokio::task::spawn_blocking(move || {
            let taille = std::fs::metadata(&chemin).ok()?.len();
            (taille <= ONDE_OCTETS)
                .then(|| std::fs::read(&chemin).ok())
                .flatten()
                .and_then(|octets| axolithe_media::ondes::niveaux(&octets, axolithe_media::ondes::NIVEAUX))
        })
        .await
        .map_err(Probleme::interne)?,
        Err(_) => None,
    };
    let lu = niveaux.is_some();
    let reponse = repondre(StatusCode::OK, &json!({ "levels": niveaux }));
    Ok(if lu { immuable(reponse) } else { reponse })
}

/// POST /api/takes/zip : « Télécharger » plusieurs prises choisies dans les Archives, une archive de leurs fichiers tels
/// qu'ils sont, à une adresse à elle (`/media/zips/…`), gardée quelques minutes. Une prise sans fichier ici (partie, de
/// ComfyUI) est laissée de côté ; aucune : refusé.
async fn archive_demandee(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    let corps = crate::corps::objet(&entetes, corps, crate::corps::LIMITE).await?;
    let demandees: Vec<Value> = corps
        .get("takes")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    // Au-delà, refusé : une archive coupée sans un mot ferait croire que tout y est.
    if demandees.len() > axolithe_media::zip::FICHIERS {
        return Err(Probleme::new(Code::TropDePrisesATelecharger).into());
    }
    let session = etat.session.clone();
    let sorties = etat.dossiers.sorties.clone();
    let mut fichiers: Vec<axolithe_media::zip::FichierZip> = etat
        .base
        .faire(move |connexion| {
            let mut trouves = Vec::new();
            for prise in &demandees {
                let rang = prise.get("index").and_then(Value::as_u64).unwrap_or(0) as usize;
                let (Some(conversation), Some(id)) = (
                    prise.get("conversationId").and_then(Value::as_str),
                    prise.get("id").and_then(Value::as_str),
                ) else {
                    continue;
                };
                // Partie, ou pas une prise : laissée de côté.
                let Ok(fiche) = axolithe_store::prises::obtenir(connexion, &session, conversation, id, false) else {
                    continue;
                };
                let sortie = fiche.get("outputs").and_then(|sorties| sorties.get(rang));
                let retiree = sortie
                    .and_then(|sortie| sortie.get("removed"))
                    .is_some_and(|retiree| retiree != &Value::Bool(false) && !retiree.is_null());
                let Some(source) = sortie
                    .and_then(|sortie| sortie.get("source"))
                    .and_then(axolithe_store::medias::Source::depuis)
                else {
                    continue;
                };
                if fiche.get("provider").and_then(Value::as_str) != Some("native") || retiree {
                    continue;
                }
                let Ok((chemin, _)) = axolithe_store::medias::fichier_genere(&sorties, &source) else {
                    continue;
                };
                let Ok(infos) = std::fs::metadata(&chemin) else {
                    continue;
                };
                if !infos.is_file() {
                    continue;
                }
                let date = fiche
                    .get("createdAt")
                    .and_then(Value::as_str)
                    .and_then(axolithe_store::instants::ms)
                    .and_then(|ms| u64::try_from(ms).ok())
                    .map(|ms| SystemTime::UNIX_EPOCH + std::time::Duration::from_millis(ms));
                trouves.push(axolithe_media::zip::FichierZip {
                    nom: source.nom.clone(),
                    chemin,
                    taille: infos.len(),
                    date,
                });
            }
            Ok(trouves)
        })
        .await?;
    if fichiers.is_empty() {
        return Err(Probleme::new(Code::AucunFichierATelecharger).into());
    }
    let noms = axolithe_media::zip::noms(&fichiers.iter().map(|fichier| fichier.nom.clone()).collect::<Vec<_>>());
    for (fichier, nom) in fichiers.iter_mut().zip(noms) {
        fichier.nom = nom;
    }
    if axolithe_media::zip::longueur(&fichiers) > axolithe_media::zip::LIMITE {
        return Err(Probleme::new(Code::ArchiveTropLourde).into());
    }
    let nombre = fichiers.len();
    let id = etat.zips.garder(fichiers);
    Ok(repondre(
        StatusCode::OK,
        &json!({
            "url": format!("/media/zips/{id}?key={}", cle_media(&etat.secret_medias, &id, "zip")),
            "name": axolithe_media::zip::nom_d_archive(nombre),
        }),
    ))
}

/// GET /media/zips/{archive}?key= : l'archive écrite au fil de l'envoi, sa longueur dite d'abord. Coupée en chemin (un
/// fichier changé entre-temps) : le navigateur dit que le téléchargement a échoué.
async fn archive_servie(State(etat): State<Etat>, Path(id): Path<String>, RawQuery(requete): RawQuery) -> Resultat {
    if !axolithe_media::sons::identifiant(&id) {
        return Err(Probleme::new(Code::PageIntrouvable).into());
    }
    cle_media_valide(
        &etat.secret_medias,
        fichier_servi::cle_donnee(requete.as_deref()),
        &id,
        "zip",
    )?;
    let fichiers = etat.zips.lire(&id).ok_or_else(|| Probleme::new(Code::ArchivePartie))?;
    let nom = axolithe_media::zip::nom_d_archive(fichiers.len());
    let longueur = axolithe_media::zip::longueur(&fichiers);
    let (mut ecrit, lu) = tokio::io::duplex(256 * 1024);
    tokio::spawn(async move {
        if let Err(erreur) = axolithe_media::zip::ecrire(&fichiers, &mut ecrit).await {
            // (À moitié envoyée : coupée.)
            tracing::info!("archive des prises coupée : {erreur}");
        }
    });
    let mut reponse = axum::response::Response::new(Body::from_stream(tokio_util::io::ReaderStream::new(lu)));
    let entetes = reponse.headers_mut();
    entetes.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/zip"));
    entetes.insert(header::CONTENT_LENGTH, HeaderValue::from(longueur));
    // Son nom en lettres simples pour un vieux navigateur, entier en UTF-8 pour les autres.
    let simple = nom.replace('·', "-");
    let encode: String = nom
        .bytes()
        .map(|octet| match octet {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')' => {
                char::from(octet).to_string()
            }
            autre => format!("%{autre:02X}"),
        })
        .collect();
    let disposition = format!("attachment; filename=\"{simple}\"; filename*=UTF-8''{encode}");
    entetes.insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_bytes(disposition.as_bytes()).map_err(Probleme::interne)?,
    );
    entetes.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(reponse)
}

/// Un son apporté comme la Bobine le joue (`originalUrl`) et dessine son onde (`filmUrl`).
fn vu(etat: &Etat, son: &Apporte) -> Value {
    let a = &son.file;
    json!({
        "file": son.file,
        "name": son.name,
        "seconds": son.seconds,
        "originalUrl": format!("/media/montage-sounds/{a}?key={}", cle_media(&etat.secret_medias, a, "montage-sound")),
        "filmUrl": format!("/media/montage-waves/{a}?key={}", cle_media(&etat.secret_medias, a, "montage-wave")),
    })
}

fn sons(etat: &Etat) -> sons::Sons {
    sons::Sons::new(&etat.dossiers.donnees)
}

/// GET /api/montage-sounds : les sons apportés pour les bobines, le dernier d'abord.
async fn liste(State(etat): State<Etat>) -> Resultat {
    let trouves = tokio::task::spawn_blocking({
        let sons = sons(&etat);
        move || sons.liste()
    })
    .await
    .map_err(Probleme::interne)??;
    let vus: Vec<Value> = trouves.iter().map(|son| vu(&etat, son)).collect();
    Ok(repondre(StatusCode::OK, &json!({ "sounds": vus })))
}

/// Une adresse de son apporté, vérifiée comme l'ancien serveur : sinon « Page introuvable. ».
fn adresse_de_son(fichier: &str) -> Result<&str, Probleme> {
    if !sons::fichier_son(fichier) {
        return Err(Probleme::new(Code::PageIntrouvable));
    }
    Ok(fichier)
}

/// GET /media/montage-sounds/{fichier}?key= : son fichier (avec `Range`).
async fn fichier_son(
    State(etat): State<Etat>,
    Path(fichier): Path<String>,
    RawQuery(requete): RawQuery,
    entetes: HeaderMap,
) -> Resultat {
    let fichier = adresse_de_son(&fichier)?;
    cle_media_valide(
        &etat.secret_medias,
        fichier_servi::cle_donnee(requete.as_deref()),
        fichier,
        "montage-sound",
    )?;
    let chemin = sons(&etat).chemin(fichier)?;
    Ok(fichier_servi::servir(&chemin, "audio/wav", &entetes).await?)
}

/// GET /media/montage-waves/{fichier}?key= : son onde, `frames: 0` (ce que le film d'une prise donne).
async fn onde_son(State(etat): State<Etat>, Path(fichier): Path<String>, RawQuery(requete): RawQuery) -> Resultat {
    let fichier = adresse_de_son(&fichier)?;
    cle_media_valide(
        &etat.secret_medias,
        fichier_servi::cle_donnee(requete.as_deref()),
        fichier,
        "montage-wave",
    )?;
    let carte = sons(&etat).carte(fichier)?;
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
/// copié à côté des bobines (aucune prise). La page le pose sur sa bobine.
async fn importer(State(etat): State<Etat>, entetes: HeaderMap, corps: Body) -> Resultat {
    // L'arrêt ou une mise à jour en cours : « L’application est occupée. ».
    let place = etat
        .file
        .prendre(Demande::new(Genre::ImportSon, &[], false), Politique::SiLibre)
        .await
        .map_err(|_| Probleme::new(Code::ApplicationOccupee))?;
    let nom = decode(entete(&entetes, "x-sound-name")).ok_or_else(|| Probleme::new(Code::NomFichierInvalide))?;
    let nom = sons::nom_du_son(&nom)?;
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
        .ajouter(&ffmpeg, &nom, &envoye, &travail, place.annulation())
        .await?;
    drop(place);
    let son = Apporte {
        file: carte.file,
        name: carte.name,
        seconds: carte.seconds,
        created_at: carte.created_at,
    };
    Ok(repondre(StatusCode::CREATED, &vu(&etat, &son)))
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

/// Au lancement : les sons que chaque projet avait à lui viennent ensemble, une fois, chaque bobine disant les siens par leur
/// nom d'ici. Pendant l'essai d'une mise à jour (`AXOLITHE_MAJ_JETON`), les fichiers restent où ils sont, et s'y lisent : la
/// version d'avant, si elle revient, les retrouve.
pub async fn ranger_les_sons(etat: &Etat) {
    let essai = axolithe_core::ancien_nom::variable("AXOLITHE_MAJ_JETON").is_some();
    if let Err(erreur) = ranger(etat, essai).await {
        tracing::warn!("sons des bobines pas encore rangés : {erreur}");
    }
}

async fn ranger(etat: &Etat, essai: bool) -> Result<(), Probleme> {
    let lus = sons(etat);
    let d_avant = tokio::task::spawn_blocking(move || lus.d_avant())
        .await
        .map_err(Probleme::interne)?
        .map_err(Probleme::interne)?;
    let renommes = d_avant
        .iter()
        .filter_map(|son| {
            let vers = son.vers.clone().filter(|vers| *vers != son.nom())?;
            Some(SonRenomme {
                projet: son.projet.clone(),
                de: son.nom(),
                vers,
            })
        })
        .collect();
    nommer_les_sons(&etat.base, renommes).await?;
    if !essai && !d_avant.is_empty() {
        let lus = sons(etat);
        let ranges = tokio::task::spawn_blocking(move || lus.ranger())
            .await
            .map_err(Probleme::interne)?
            .map_err(Probleme::interne)?;
        tracing::info!("{ranges} son(s) des bobines rangé(s) ensemble");
    }
    Ok(())
}

/// Au lancement, sans être attendu : les sons qu'aucune bobine n'a nommés depuis une semaine partent. Aucun quand une bobine ne
/// se lit pas : on ne sait pas ce qu'elle nomme.
pub fn au_lancement(etat: &Etat) {
    let etat = etat.clone();
    tokio::spawn(async move {
        let Ok(Some(nommes)) = axolithe_store::bobines::sons_importes(&etat.base).await else {
            return;
        };
        let partis = sons(&etat).balayer(&nommes, SystemTime::now());
        if !partis.is_empty() {
            tracing::info!(
                "{} sons apportés qu'aucune bobine ne nomme plus sont partis",
                partis.len()
            );
        }
    });
}

/// Une bobine est effacée pour de bon : les sons apportés qu'elle seule nommait partent aussi ; un que Windows tient, au
/// lancement suivant.
pub async fn sans_leur_bobine(etat: &Etat, fichiers: BTreeSet<String>) {
    if fichiers.is_empty() {
        return;
    }
    let nommes = axolithe_store::bobines::sons_importes(&etat.base).await.ok().flatten();
    let sons = sons(etat);
    let partir = move || {
        sons.perimer(fichiers.iter().map(String::as_str));
        if let Some(nommes) = nommes {
            sons.balayer(&nommes, SystemTime::now());
        }
    };
    if let Err(erreur) = tokio::task::spawn_blocking(partir).await {
        tracing::warn!("sons d'une bobine effacée : {erreur}");
    }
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
