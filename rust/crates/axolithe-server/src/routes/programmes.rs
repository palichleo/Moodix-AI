//! Les programmes que l'agent laisse tourner (`axolithe_outils::programmes`), vus de la page. Leur ligne est dans la base,
//! leur sortie dans le dossier de leur conversation (`axolithe_store::programmes`) ; ceux qui tournent sont suivis en mémoire.
//!
//! - `GET /api/programmes` : tous ceux qui tournent, toutes conversations comprises (les Paramètres ; ce que fermer Axolithe
//!   arrêterait). `?conversation=` : ceux d'une conversation, finis compris.
//! - `GET /api/programmes/{conversation}/{numero}/sortie` : la fin de sa sortie, `{texte, position, coupee}` ;
//!   `?depuis=<position>` : ce qui suit. `coupee` : il manque quelque chose avant `texte`, qui remplace ce que la page montrait.
//! - `POST /api/programmes/{conversation}/{numero}/arreter` : l'arrête, avec tout ce qu'il a lancé, et rend sa fin.
//!
//! Le fil dit `programme` (la même vue) quand il part, quand sa dernière ligne ou son adresse change (une fois par seconde
//! au plus), et quand il finit. Un programme ne retient ni une fermeture ni une mise à jour : il s'arrête avec Axolithe.

use std::collections::HashMap;
use std::io::{Read as _, Seek as _, SeekFrom};
use std::path::{Path as Chemin, PathBuf};
use std::sync::{Arc, OnceLock, Weak};

use axum::Router;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::{get as route_get, post as route_post};
use futures_util::future::BoxFuture;
use serde_json::{Value, json};

use axolithe_core::evenements::{Fil, Genre};
use axolithe_core::{Code, Probleme};
use axolithe_outils::programmes::{self as suivis, Carnet, FIN_GARDEE, Neuf, Vue, avis_de_fin, dernieres_lignes};
use axolithe_store::Base;
use axolithe_store::programmes::{self, Cause, Etat as EtatGarde, Programme};

use crate::etat::{Etat, Interieur};
use crate::reponse::{Resultat, json};

pub fn routes() -> Router<Etat> {
    Router::new()
        .route("/api/programmes", route_get(liste))
        .route("/api/programmes/{conversation}/{numero}/sortie", route_get(sortie))
        .route("/api/programmes/{conversation}/{numero}/arreter", route_post(arreter))
}

/// Le carnet du serveur : la base, le fil, et la boucle quand un programme finit.
pub struct CarnetDuServeur {
    base: Base,
    fil: Arc<Fil>,
    historique: PathBuf,
    etat: OnceLock<Weak<Interieur>>,
}

impl CarnetDuServeur {
    pub fn new(base: Base, fil: Arc<Fil>, historique: PathBuf) -> Self {
        CarnetDuServeur {
            base,
            fil,
            historique,
            etat: OnceLock::new(),
        }
    }

    pub fn lier(&self, etat: &Etat) {
        // Lié une fois, à l'assemblage du serveur.
        let _ = self.etat.set(etat.faible());
    }
}

/// Un programme suivi, tel que la base le garde et que la page le lit.
fn garde(vue: &Vue) -> Programme {
    Programme {
        conversation: vue.conversation.clone(),
        numero: vue.numero,
        commande: vue.commande.clone(),
        dossier: vue.dossier.clone(),
        automatique: vue.automatique,
        etat: match vue.etat {
            suivis::Etat::EnCours => EtatGarde::EnCours,
            suivis::Etat::Fini(code) => EtatGarde::Fini(code),
            suivis::Etat::Arrete(cause) => EtatGarde::Arrete(match cause {
                suivis::Cause::Utilisateur => Cause::Utilisateur,
                suivis::Cause::Modele => Cause::Modele,
                suivis::Cause::Axolithe => Cause::Axolithe,
                suivis::Cause::Conversation => Cause::Conversation,
            }),
        },
        derniere: vue.derniere.clone(),
        adresse: vue.adresse.clone(),
        lance_le: vue.depuis.clone(),
        fini_le: vue.fini.clone(),
    }
}

impl Carnet for CarnetDuServeur {
    fn commencer<'a>(&'a self, neuf: &'a Neuf) -> BoxFuture<'a, Result<(u32, PathBuf), Probleme>> {
        Box::pin(async move {
            // Avant d'écrire sa ligne : sans dossier où aller, il ne part pas, et rien ne le dirait fini.
            let dossier = self
                .dossier(&neuf.conversation)
                .ok_or_else(|| Probleme::new(Code::ConversationIntrouvable))?;
            let ligne = Programme {
                conversation: neuf.conversation.clone(),
                numero: 0,
                commande: neuf.commande.clone(),
                dossier: neuf.dossier.clone(),
                automatique: neuf.automatique,
                etat: EtatGarde::EnCours,
                derniere: String::new(),
                adresse: None,
                lance_le: neuf.depuis.clone(),
                fini_le: None,
            };
            let numero = self
                .base
                .faire(move |connexion| programmes::commencer(connexion, &ligne))
                .await?;
            Ok((numero, programmes::fichier(&dossier, numero)))
        })
    }

    fn dossier(&self, conversation: &str) -> Option<PathBuf> {
        programmes::dossier(&self.historique, conversation)
    }

    fn changer(&self, vue: &Vue) {
        self.fil.publier(Genre::Programme, garde(vue).json());
    }

    fn finir<'a>(&'a self, vue: &'a Vue, avis: Option<&'a str>) -> BoxFuture<'a, ()> {
        Box::pin(async move {
            let (ligne, avis) = (garde(vue), avis.map(str::to_string));
            let dite = ligne.json();
            let dit = avis.is_some() && matches!(ligne.etat, EtatGarde::Fini(_));
            let ecrite = self
                .base
                .faire(move |connexion| {
                    let dite = programmes::finir(connexion, &ligne, avis.as_deref())?;
                    axolithe_store::effacement::finir(connexion);
                    Ok(dite)
                })
                .await;
            if let Err(probleme) = &ecrite {
                tracing::warn!("fin d'un programme non gardée : {probleme}");
            }
            self.fil.publier(Genre::Programme, dite);
            if let (true, Ok(true), Some(etat)) = (dit, ecrite, self.etat.get().and_then(Etat::depuis)) {
                let conversation = vue.conversation.clone();
                tokio::spawn(async move { etat.boucle().programme_fini(conversation).await });
            }
        })
    }
}

/// Au lancement, avant toute demande : un programme que la base dit en cours était à un Axolithe qui a planté. Il s'est
/// arrêté avec lui, et sa conversation l'apprend.
pub async fn au_lancement(etat: &Etat) {
    let historique = etat.dossiers.historique.clone();
    let fait = etat
        .base
        .faire(move |connexion| {
            programmes::elaguer(connexion, &historique)?;
            let laisses = programmes::en_cours(connexion)?;
            for laisse in &laisses {
                let fichier = programmes::sortie(&historique, &laisse.conversation, laisse.numero).unwrap_or_default();
                let fin = fin_du_fichier(&fichier, FIN_GARDEE as u64).map_or(String::new(), |(texte, _)| texte);
                let arrete = Programme {
                    etat: EtatGarde::Arrete(Cause::Axolithe),
                    derniere: fin
                        .lines()
                        .rev()
                        .find(|ligne| !ligne.trim().is_empty())
                        .map(suivis::ligne_dite)
                        .unwrap_or_default(),
                    ..laisse.clone()
                };
                let avis = avis_de_fin(&suivi(&arrete), None, &fichier, dernieres_lignes(&fin));
                programmes::finir(connexion, &arrete, Some(&avis))?;
            }
            Ok(laisses.len())
        })
        .await;
    match fait {
        Ok(0) => {}
        Ok(combien) => tracing::info!("au lancement : {combien} programme(s) arrêté(s) avec l'Axolithe d'avant"),
        Err(probleme) => tracing::warn!("programmes d'avant : {probleme}"),
    }
}

/// Un programme d'avant, tel que son avis le cite.
fn suivi(garde: &Programme) -> Vue {
    Vue {
        conversation: garde.conversation.clone(),
        numero: garde.numero,
        commande: garde.commande.clone(),
        dossier: garde.dossier.clone(),
        depuis: garde.lance_le.clone(),
        fini: garde.fini_le.clone(),
        etat: suivis::Etat::Arrete(suivis::Cause::Axolithe),
        automatique: garde.automatique,
        derniere: garde.derniere.clone(),
        adresse: None,
    }
}

/// Les `max` derniers octets d'une sortie, depuis un caractère entier, et la taille du fichier.
fn fin_du_fichier(fichier: &Chemin, max: u64) -> std::io::Result<(String, u64)> {
    let mut ouvert = std::fs::File::open(fichier)?;
    let taille = ouvert.metadata()?.len();
    ouvert.seek(SeekFrom::Start(taille.saturating_sub(max)))?;
    let mut octets = Vec::new();
    ouvert.take(max).read_to_end(&mut octets)?;
    let entame = octets
        .iter()
        .take(3)
        .take_while(|octet| **octet & 0b1100_0000 == 0b1000_0000)
        .count();
    Ok((String::from_utf8_lossy(&octets[entame..]).into_owned(), taille))
}

fn introuvable() -> Probleme {
    Probleme::new(Code::PageIntrouvable)
}

/// Ceux qui sont suivis, dans l'ordre où ils sont partis ; l'un d'eux vient peut-être de finir.
fn suivis_en_memoire(etat: &Etat, conversation: Option<&str>) -> Vec<Programme> {
    let tournent = etat.programmes.en_cours(conversation);
    tournent.iter().map(|un| garde(&un.vue())).collect()
}

/// Ceux de `conversation`, finis compris. Un programme qui tourne est vu tel qu'il est maintenant ; sa ligne, telle qu'il est
/// parti. Une ligne `en-cours` que personne ne suit (sa fin n'a pas pu s'écrire) n'est pas dite en cours.
async fn de_la_conversation(etat: &Etat, conversation: &str) -> Result<Vec<Programme>, Probleme> {
    let tournent = suivis_en_memoire(etat, Some(conversation));
    let conversation = conversation.to_string();
    let gardes = etat
        .base
        .faire(move |connexion| programmes::de(connexion, &conversation))
        .await?;
    let vu = |garde: Programme| match garde.etat {
        EtatGarde::EnCours => tournent.iter().find(|un| un.numero == garde.numero).cloned(),
        // Fini pendant cette lecture : sa ligne le dit déjà.
        EtatGarde::Fini(_) | EtatGarde::Arrete(_) => Some(garde),
    };
    Ok(gardes.into_iter().filter_map(vu).collect())
}

/// Le dernier parti de `conversation`, pour la mise au point.
#[cfg(debug_assertions)]
pub(super) async fn dernier(etat: &Etat, conversation: &str) -> Result<Option<Programme>, Probleme> {
    let siens = de_la_conversation(etat, conversation).await?;
    Ok(siens.into_iter().max_by_key(|un| un.numero))
}

async fn liste(State(etat): State<Etat>, Query(question): Query<HashMap<String, String>>) -> Resultat {
    let vus = match question.get("conversation") {
        Some(conversation) => de_la_conversation(&etat, conversation).await?,
        None => {
            let mut suivis = suivis_en_memoire(&etat, None);
            suivis.retain(|un| un.etat == EtatGarde::EnCours);
            suivis
        }
    };
    let vus: Vec<Value> = vus.iter().map(Programme::json).collect();
    Ok(json(StatusCode::OK, &json!({ "programmes": vus })))
}

async fn sortie(
    State(etat): State<Etat>,
    Path((conversation, numero)): Path<(String, u32)>,
    Query(question): Query<HashMap<String, String>>,
) -> Resultat {
    let depuis = question.get("depuis").and_then(|depuis| depuis.parse::<u64>().ok());
    let rendre = |texte: String, position: u64, coupee: bool| {
        let vue = json!({ "texte": texte, "position": position, "coupee": coupee });
        Ok(json(StatusCode::OK, &vue))
    };
    if let Some(programme) = etat.programmes.trouver(&conversation, numero) {
        let lue = programme.sortie(depuis);
        return rendre(lue.texte, lue.position, lue.coupee);
    }
    let historique = etat.dossiers.historique.clone();
    let lue = etat
        .base
        .faire(move |connexion| {
            // Connu de la base : jamais un chemin que la demande aurait fait.
            let garde = programmes::un(connexion, &conversation, numero)?.ok_or_else(introuvable)?;
            let fichier = programmes::sortie(&historique, &garde.conversation, numero).ok_or_else(introuvable)?;
            Ok(fin_du_fichier(&fichier, FIN_GARDEE as u64))
        })
        .await?;
    // Son fichier parti (le disque nettoyé à la main) : il n'a rien à montrer. Une position prise pendant qu'il tournait
    // ne vaut pas dans son fichier : sa fin est rendue entière, à la place de ce que la page montrait.
    let (texte, taille) = lue.unwrap_or_default();
    let coupee = depuis.is_some() || taille > texte.len() as u64;
    rendre(texte, taille, coupee)
}

async fn arreter(State(etat): State<Etat>, Path((conversation, numero)): Path<(String, u32)>) -> Resultat {
    let arrete = etat
        .programmes
        .arreter(&conversation, numero, suivis::Cause::Utilisateur)
        .await;
    let vue = match arrete {
        Some(vue) => garde(&vue),
        // Fini juste avant le clic : sa fin.
        None => etat
            .base
            .faire(move |connexion| programmes::un(connexion, &conversation, numero))
            .await?
            .ok_or_else(introuvable)?,
    };
    Ok(json(StatusCode::OK, &json!({ "programme": vue.json() })))
}
