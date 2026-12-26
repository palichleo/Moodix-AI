//! Axolithe, le réseau : un client HTTP partagé (`client`) et les téléchargements (`telecharger`) de tout Axolithe :
//! les modèles, les builds de llama.cpp, FFmpeg, l'installateur de l'environnement Python.
//!
//! - TLS par rustls avec ring (rien à compiler en C ni avec cmake), les racines de confiance du système.
//! - Seulement en https ; http n'est permis que vers cette machine (127.0.0.1, localhost), pour les essais.
//! - Un téléchargement écrit `<nom>.partie`, et ne prend son nom qu'entier et vérifié. Coupé, il reprend où il en
//!   était (`Range`), si le serveur le permet et que le fichier n'a pas changé entre-temps (`If-Range`) ; sinon il
//!   repart de zéro. Ce qu'il faut pour reprendre est gardé à côté (`<nom>.partie.reprise`).
//!
//! Les demandes aux services distants (les créations cloud) : `service`. Le web lu pour l'agent, gardé de cet
//! ordinateur et du réseau de la maison : `toile`. Chercher sur le web par Exa, sans clé : `exa`.
//!
//! Dépend d'`axolithe-core` seulement.

use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Duration;

use axolithe_core::fichiers::renommer_avec_reessai;
use axolithe_core::{Annulation, Code, Probleme};
use futures_util::StreamExt;
use reqwest::header::{self, HeaderMap, HeaderName, HeaderValue};
use reqwest::{StatusCode, Url};
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;

/// Le temps laissé pour joindre un serveur.
const CONNEXION: Duration = Duration::from_secs(30);
/// Le temps sans un octet au bout duquel la connexion est tenue pour coupée.
const INACTIVITE: Duration = Duration::from_secs(300);
/// Une connexion qui n'a pas servi depuis ce temps ne ressert pas : la demande en ouvre une neuve. Des serveurs ferment la
/// leur au bout de cinq secondes (Node, par défaut) ; une demande partie au même instant se perd, et ne peut pas se renvoyer
/// d'elle-même : elle a pu être faite, et comptée.
pub(crate) const CONNEXION_GARDEE: Duration = Duration::from_secs(4);
/// Les redirections suivies au plus (GitHub et Hugging Face en font une ou deux).
const REDIRECTIONS: usize = 10;
/// Les réessais du renommage final : un antivirus lit parfois un fichier qui vient d'arriver (une minute).
const RENOMMAGE: u32 = 600;

pub mod exa;
pub mod service;
pub mod toile;

/// Le calcul de rustls : ring. Déjà donné (par un autre appel du programme) : il reste.
pub(crate) fn installer_ring() {
    #[allow(
        deprecated,
        reason = "ring est choisi (ARCHITECTURE.md § 1) : aws-lc demande la licence OpenSSL et une \
                  compilation en C ; ring n'a pas l'échange de clés post-quantique, sans enjeu pour des \
                  fichiers publics vérifiés par leur empreinte"
    )]
    let fournisseur = rustls::crypto::ring::default_provider();
    let _ = fournisseur.install_default();
}

/// Le client partagé : ses connexions servent à tous les téléchargements.
pub fn client() -> Result<reqwest::Client, Probleme> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            installer_ring();
            reqwest::Client::builder()
                .user_agent(concat!("Axolithe/", env!("CARGO_PKG_VERSION")))
                .connect_timeout(CONNEXION)
                .read_timeout(INACTIVITE)
                .pool_idle_timeout(CONNEXION_GARDEE)
                .redirect(reqwest::redirect::Policy::custom(|essai| {
                    if essai.previous().len() >= REDIRECTIONS {
                        essai.error("trop de redirections")
                    } else if adresse_permise(essai.url()) {
                        // Un jeton (`Authorization`) n'est jamais suivi vers un autre hôte : reqwest le retire
                        // quand l'hôte, le port ou le protocole change (vérifié par les essais).
                        essai.follow()
                    } else {
                        essai.error("redirection vers une adresse refusée")
                    }
                }))
                .build()
                .map_err(|erreur| erreur.to_string())
        })
        .clone()
        .map_err(Probleme::interne)
}

/// Le client des moteurs qu'Axolithe lance sur cette machine (llama-server) : sans proxy, sans redirection, sans
/// limite d'inactivité (une réponse longue d'un modèle peut se taire longtemps : son appelant décide).
pub fn client_local() -> Result<reqwest::Client, Probleme> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            // Le fournisseur de rustls, installé par le client partagé, même si aucun https n'est demandé ici.
            client().map_err(|probleme| probleme.texte())?;
            reqwest::Client::builder()
                .user_agent(concat!("Axolithe/", env!("CARGO_PKG_VERSION")))
                .no_proxy()
                .connect_timeout(Duration::from_secs(5))
                .pool_idle_timeout(CONNEXION_GARDEE)
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .map_err(|erreur| erreur.to_string())
        })
        .clone()
        .map_err(Probleme::interne)
}

/// https partout ; http seulement vers cette machine.
pub fn adresse_permise(adresse: &Url) -> bool {
    match adresse.scheme() {
        "https" => true,
        "http" => matches!(adresse.host_str(), Some("127.0.0.1" | "localhost" | "[::1]")),
        _ => false,
    }
}

/// Ce qu'il faut télécharger, et où.
#[derive(Debug, Clone, Default)]
pub struct Demande {
    pub adresse: String,
    /// Le fichier final : rien n'y est écrit avant qu'il soit entier et vérifié.
    pub vers: PathBuf,
    /// La taille connue d'avance : le fichier n'en a ni plus ni moins.
    pub taille: Option<u64>,
    /// Sans taille connue, la plus grande permise (rien : celle que le serveur annonce).
    pub taille_max: Option<u64>,
    /// L'empreinte SHA-256 attendue, en hexadécimal.
    pub sha256: Option<String>,
    /// Des en-têtes en plus (un jeton d'accès : jamais suivi vers un autre hôte).
    pub entetes: Vec<(String, String)>,
    /// Reprendre un `.partie` sans de quoi savoir si la source a changé (sans `.partie.reprise` : un fichier partiel
    /// d'une version d'avant, ou un départ coupé avant que la source ne réponde) : seulement avec une empreinte
    /// attendue, qui le vérifie entier à la fin.
    pub reprendre_sans_marque: bool,
}

/// Où en est un téléchargement : ce qui est sur le disque, et ce qu'il doit faire en tout s'il est connu.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Avancee {
    pub recus: u64,
    pub total: Option<u64>,
    /// La source a répondu à cette demande (ses en-têtes sont arrivés) : une coupure ensuite n'est pas un réseau absent.
    pub source_repondue: bool,
}

/// Un fichier arrivé : sa taille et son empreinte.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Telecharge {
    pub octets: u64,
    pub sha256: String,
}

/// `<vers>.partie` : le fichier tant qu'il n'est pas entier.
pub fn chemin_partiel(vers: &Path) -> PathBuf {
    avec_suffixe(vers, ".partie")
}

fn avec_suffixe(chemin: &Path, suffixe: &str) -> PathBuf {
    let mut nom = chemin.as_os_str().to_owned();
    nom.push(suffixe);
    PathBuf::from(nom)
}

/// Télécharge `demande.adresse` dans `demande.vers` (voir l'en-tête du module). Coupé ou arrêté, ce qui est arrivé
/// reste dans `<vers>.partie` pour la fois suivante ; une empreinte fausse ou un fichier trop gros l'effacent.
pub async fn telecharger(
    demande: &Demande,
    mut progression: impl FnMut(Avancee),
    annulation: &Annulation,
) -> Result<Telecharge, Probleme> {
    let nom = demande
        .vers
        .file_name()
        .map(|nom| nom.to_string_lossy().into_owned())
        .unwrap_or_default();
    let adresse = Url::parse(&demande.adresse)
        .ok()
        .filter(adresse_permise)
        .ok_or_else(|| Probleme::new(Code::TelechargementAdresseRefusee).avec("adresse", &demande.adresse))?;
    let entetes = entetes(&demande.entetes)?;
    let partie = chemin_partiel(&demande.vers);
    let reprise = avec_suffixe(&partie, ".reprise");
    if let Some(dossier) = demande.vers.parent() {
        tokio::fs::create_dir_all(dossier)
            .await
            .map_err(|erreur| disque(erreur, &nom))?;
    }
    let max = demande.taille.or(demande.taille_max);
    // Une seule fois de zéro, si le serveur refuse la reprise demandée (416).
    for _ in 0..2 {
        let mut deja = taille_de(&partie).await;
        let marque = tokio::fs::read_to_string(&reprise)
            .await
            .ok()
            .filter(|marque| !marque.is_empty());
        // Sans de quoi vérifier que le fichier n'a pas changé, ou plus grand que permis : de zéro.
        let sans_marque = marque.is_none() && !(demande.reprendre_sans_marque && demande.sha256.is_some());
        if deja > 0 && (sans_marque || max.is_some_and(|max| deja > max)) {
            effacer(&[&partie, &reprise]).await;
            deja = 0;
        }
        progression(Avancee {
            recus: deja,
            total: demande.taille,
            source_repondue: false,
        });
        let fini = demande.taille.is_some_and(|taille| taille > 0 && deja == taille);
        let empreinte = if fini {
            empreinte_du_fichier(&partie)
                .await
                .map_err(|erreur| disque(erreur, &nom))?
        } else {
            match recevoir(
                demande,
                &adresse,
                &entetes,
                &nom,
                (&partie, &reprise),
                (deja, marque.as_deref(), max),
                &mut progression,
                annulation,
            )
            .await?
            {
                Recu::Fichier(empreinte) => empreinte,
                Recu::DeZero => {
                    effacer(&[&partie, &reprise]).await;
                    continue;
                }
            }
        };
        let octets = taille_de(&partie).await;
        if let Some(attendue) = &demande.sha256
            && !attendue.eq_ignore_ascii_case(&empreinte)
        {
            effacer(&[&partie, &reprise]).await;
            return Err(Probleme::new(Code::TelechargementEmpreinte).avec("nom", &nom));
        }
        nommer(&partie, &demande.vers)
            .await
            .map_err(|erreur| disque(erreur, &nom))?;
        effacer(&[&reprise]).await;
        return Ok(Telecharge {
            octets,
            sha256: empreinte,
        });
    }
    Err(Probleme::new(Code::TelechargementSourceChangee).avec("nom", &nom))
}

enum Recu {
    /// Le fichier partiel est entier : son empreinte.
    Fichier(String),
    /// Le serveur refuse la reprise demandée : tout est à refaire.
    DeZero,
}

#[allow(
    clippy::too_many_arguments,
    reason = "une étape de `telecharger`, qui lui passe ce qu'elle a lu"
)]
async fn recevoir(
    demande: &Demande,
    adresse: &Url,
    entetes: &HeaderMap,
    nom: &str,
    (partie, reprise): (&Path, &Path),
    (mut deja, marque, max): (u64, Option<&str>, Option<u64>),
    progression: &mut impl FnMut(Avancee),
    annulation: &Annulation,
) -> Result<Recu, Probleme> {
    let coupe = || Probleme::new(Code::TelechargementCoupe).avec("nom", nom);
    let mut requete = client()?.get(adresse.clone()).headers(entetes.clone());
    if deja > 0 {
        requete = requete.header(header::RANGE, format!("bytes={deja}-"));
        // Sans marque, ce `.partie` n'a été gardé que pour une source à l'empreinte connue (voir `telecharger`).
        if let Some(marque) = marque {
            requete = requete.header(header::IF_RANGE, marque);
        }
    }
    let reponse = tokio::select! {
        biased;
        () = annulation.annulee() => return Err(Probleme::new(Code::TelechargementArrete)),
        reponse = requete.send() => reponse.map_err(|erreur| {
            if erreur.is_redirect() {
                let adresse = erreur.url().map(Url::to_string).unwrap_or_default();
                Probleme::new(Code::TelechargementAdresseRefusee).avec("adresse", adresse)
            } else {
                coupe().cause(erreur)
            }
        })?,
    };
    let statut = reponse.status();
    if matches!(statut, StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN) {
        return Err(Probleme::new(Code::TelechargementAccesRefuse).avec("nom", nom));
    }
    if statut == StatusCode::RANGE_NOT_SATISFIABLE && deja > 0 {
        return Ok(Recu::DeZero);
    }
    if !statut.is_success() {
        return Err(Probleme::new(Code::TelechargementSourceRepond)
            .avec("nom", nom)
            .avec("statut", statut.as_u16()));
    }
    let reste = reponse.content_length();
    let mut total = demande.taille;
    if deja > 0 && statut == StatusCode::PARTIAL_CONTENT {
        // Le reste doit commencer où le fichier s'est arrêté, et être celui d'un fichier de la taille attendue.
        let (debut, entier) = plage(reponse.headers()).unwrap_or((u64::MAX, None));
        let autre_taille = matches!((entier, demande.taille), (Some(entier), Some(taille)) if entier != taille);
        if debut != deja || autre_taille {
            effacer(&[partie, reprise]).await;
            return Err(Probleme::new(Code::TelechargementSourceChangee).avec("nom", nom));
        }
        total = total.or(entier).or(reste.map(|reste| reste + deja));
    } else {
        // Une reprise ignorée (`Range` sans effet) ou un fichier changé (`If-Range`) : tout arrive, de zéro.
        deja = 0;
        total = total.or(reste);
    }
    if let (Some(total), Some(max)) = (total, max)
        && total > max
    {
        effacer(&[partie, reprise]).await;
        return Err(trop_gros(nom, max));
    }
    match validateur(reponse.headers()) {
        Some(marque) => tokio::fs::write(reprise, marque)
            .await
            .map_err(|erreur| disque(erreur, nom))?,
        None => effacer(&[reprise]).await,
    }
    let mut empreinte = Sha256::new();
    let mut fichier = if deja > 0 {
        empreinte = empreinte_partielle(partie)
            .await
            .map_err(|erreur| disque(erreur, nom))?;
        tokio::fs::OpenOptions::new().append(true).open(partie).await
    } else {
        tokio::fs::File::create(partie).await
    }
    .map_err(|erreur| disque(erreur, nom))?;
    let mut flux = reponse.bytes_stream();
    let mut recus = deja;
    progression(Avancee {
        recus,
        total,
        source_repondue: true,
    });
    loop {
        let morceau = tokio::select! {
            biased;
            () = annulation.annulee() => {
                // Ce qui est arrivé reste, pour la fois suivante.
                let _ = fichier.flush().await;
                return Err(Probleme::new(Code::TelechargementArrete));
            }
            morceau = flux.next() => morceau,
        };
        let Some(morceau) = morceau else { break };
        let morceau = match morceau {
            Ok(morceau) => morceau,
            Err(erreur) => {
                let _ = fichier.flush().await;
                return Err(coupe().cause(erreur));
            }
        };
        recus += morceau.len() as u64;
        if max.is_some_and(|max| recus > max) {
            drop(fichier);
            effacer(&[partie, reprise]).await;
            return Err(trop_gros(nom, max.unwrap_or_default()));
        }
        fichier
            .write_all(&morceau)
            .await
            .map_err(|erreur| disque(erreur, nom))?;
        empreinte.update(&morceau);
        progression(Avancee {
            recus,
            total,
            source_repondue: true,
        });
    }
    fichier.flush().await.map_err(|erreur| disque(erreur, nom))?;
    fichier.sync_all().await.map_err(|erreur| disque(erreur, nom))?;
    drop(fichier);
    // Arrivé court : la connexion s'est fermée avant la fin.
    if let Some(total) = total {
        if recus < total {
            return Err(coupe());
        }
        if recus > total {
            return Err(Probleme::new(Code::TelechargementIncomplet)
                .avec("nom", nom)
                .avec("recus", recus)
                .avec("attendus", total));
        }
    }
    Ok(Recu::Fichier(hex::encode(empreinte.finalize())))
}

fn trop_gros(nom: &str, max: u64) -> Probleme {
    Probleme::new(Code::TelechargementTropGros)
        .avec("nom", nom)
        .avec("octets", max)
}

fn entetes(donnes: &[(String, String)]) -> Result<HeaderMap, Probleme> {
    let mut entetes = HeaderMap::new();
    for (nom, valeur) in donnes {
        let nom = HeaderName::from_bytes(nom.as_bytes()).map_err(Probleme::interne)?;
        let mut valeur = HeaderValue::from_str(valeur).map_err(Probleme::interne)?;
        // Un jeton ne va pas au journal de reqwest.
        valeur.set_sensitive(true);
        entetes.insert(nom, valeur);
    }
    Ok(entetes)
}

/// `Content-Range: bytes <début>-<fin>/<entier|*>` : le début, et la taille entière si elle est dite.
fn plage(entetes: &HeaderMap) -> Option<(u64, Option<u64>)> {
    let texte = entetes.get(header::CONTENT_RANGE)?.to_str().ok()?;
    let (debut_fin, entier) = texte.strip_prefix("bytes ")?.split_once('/')?;
    let (debut, _) = debut_fin.split_once('-')?;
    let entier = match entier {
        "*" => None,
        entier => Some(entier.parse().ok()?),
    };
    Some((debut.parse().ok()?, entier))
}

/// Ce qui dit que le fichier du serveur n'a pas changé : son `ETag` fort, sinon sa date. Rien si le serveur dit
/// qu'il ne reprend pas (`Accept-Ranges: none`).
fn validateur(entetes: &HeaderMap) -> Option<String> {
    if entetes
        .get(header::ACCEPT_RANGES)
        .and_then(|valeur| valeur.to_str().ok())
        .is_some_and(|valeur| valeur.trim().eq_ignore_ascii_case("none"))
    {
        return None;
    }
    let lu = |nom| entetes.get(nom).and_then(|valeur: &HeaderValue| valeur.to_str().ok());
    lu(header::ETAG)
        .filter(|etiquette| !etiquette.starts_with("W/"))
        .or_else(|| lu(header::LAST_MODIFIED))
        .map(str::to_owned)
}

async fn taille_de(chemin: &Path) -> u64 {
    tokio::fs::metadata(chemin).await.map(|info| info.len()).unwrap_or(0)
}

async fn effacer(chemins: &[&Path]) {
    for chemin in chemins {
        if let Err(erreur) = tokio::fs::remove_file(chemin).await
            && erreur.kind() != io::ErrorKind::NotFound
        {
            tracing::warn!("{} pas effacé : {erreur}", chemin.display());
        }
    }
}

async fn empreinte_partielle(chemin: &Path) -> io::Result<Sha256> {
    let chemin = chemin.to_owned();
    tokio::task::spawn_blocking(move || {
        let mut fichier = std::fs::File::open(chemin)?;
        let mut empreinte = Sha256::new();
        let mut tampon = vec![0; 1 << 20];
        loop {
            let lus = fichier.read(&mut tampon)?;
            if lus == 0 {
                return Ok(empreinte);
            }
            empreinte.update(&tampon[..lus]);
        }
    })
    .await
    .map_err(io::Error::other)?
}

/// L'empreinte SHA-256 d'un fichier, en hexadécimal.
pub async fn empreinte_du_fichier(chemin: &Path) -> io::Result<String> {
    Ok(hex::encode(empreinte_partielle(chemin).await?.finalize()))
}

async fn nommer(de: &Path, vers: &Path) -> io::Result<()> {
    let (de, vers) = (de.to_owned(), vers.to_owned());
    tokio::task::spawn_blocking(move || renommer_avec_reessai(&de, &vers, RENOMMAGE))
        .await
        .map_err(io::Error::other)?
}

/// Une erreur du disque : plein, dit en clair ; autre, imprévue.
pub fn disque(erreur: io::Error, nom: &str) -> Probleme {
    if erreur.kind() == io::ErrorKind::StorageFull {
        Probleme::new(Code::DisquePlein).avec("nom", nom).cause(erreur)
    } else {
        // Un disque débranché, un dossier sans droit d'écriture : dit, pas « erreur inattendue ».
        Probleme::new(Code::DisqueEcriture).avec("nom", nom).cause(erreur)
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn https_partout_http_seulement_ici() {
        let permise = |adresse: &str| adresse_permise(&Url::parse(adresse).unwrap());
        assert!(permise("https://github.com/astral-sh/uv"));
        assert!(permise("http://127.0.0.1:8080/f"));
        assert!(permise("http://localhost/f"));
        assert!(permise("http://[::1]:9/f"));
        assert!(!permise("http://example.com/f"));
        assert!(!permise("http://127.0.0.2/f"));
        assert!(!permise("ftp://127.0.0.1/f"));
        assert!(!permise("file:///etc/passwd"));
    }

    #[test]
    fn la_plage_se_lit() {
        let mut entetes = HeaderMap::new();
        entetes.insert(header::CONTENT_RANGE, HeaderValue::from_static("bytes 10-19/20"));
        assert_eq!(plage(&entetes), Some((10, Some(20))));
        entetes.insert(header::CONTENT_RANGE, HeaderValue::from_static("bytes 10-19/*"));
        assert_eq!(plage(&entetes), Some((10, None)));
        entetes.insert(header::CONTENT_RANGE, HeaderValue::from_static("octets 1"));
        assert_eq!(plage(&entetes), None);
    }

    #[test]
    fn un_etag_faible_ne_sert_pas_a_reprendre() {
        let mut entetes = HeaderMap::new();
        entetes.insert(header::ETAG, HeaderValue::from_static("W/\"a\""));
        assert_eq!(validateur(&entetes), None);
        entetes.insert(
            header::LAST_MODIFIED,
            HeaderValue::from_static("Tue, 15 Dec 2026 10:00:00 GMT"),
        );
        assert_eq!(validateur(&entetes).as_deref(), Some("Tue, 15 Dec 2026 10:00:00 GMT"));
        entetes.insert(header::ETAG, HeaderValue::from_static("\"fort\""));
        assert_eq!(validateur(&entetes).as_deref(), Some("\"fort\""));
        entetes.insert(header::ACCEPT_RANGES, HeaderValue::from_static("none"));
        assert_eq!(validateur(&entetes), None);
    }
}
