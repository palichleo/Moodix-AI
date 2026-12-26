//! Les anciennes conversations données au modèle : l'outil `recall`, qui les cherche, et l'indice, une ligne à la fin d'un
//! message qui semble en reprendre une (`axolithe_store::recherche`).
//!
//! La mémoire éteinte, l'historique éteint, ou aucune autre conversation : ni l'un ni l'autre, et la demande est celle d'avant,
//! à l'octet près. L'indice porte des noms de conversations : il n'est dit que là où `recall` est libre.

use std::borrow::Cow;
use std::collections::BTreeMap;

use axolithe_core::Probleme;
use axolithe_outils::anciennes::{Anciennes, NOM, Rappeler, Trouve};
use axolithe_outils::taille::taille_pour;
use axolithe_outils::{Boite, Echec, Limites, Workspace};
use axolithe_store::accords::{self as retenus, Retenu};
use axolithe_store::preferences::se_souvient;
use axolithe_store::recherche::extrait::extrait;
use axolithe_store::recherche::mots::mots;
use axolithe_store::recherche::vues::Vue;
use axolithe_store::recherche::{indices, passages, souvenirs};
use axolithe_store::reglages::{self, Cle};
use axolithe_store::texte::debut;
use axolithe_store::{Base, messages};
use futures_util::future::BoxFuture;
use serde_json::{Value, json};

use crate::accords::{Fournisseur, Niveau};
use crate::conduite::Services;

/// Les passages d'une recherche, et ce que le modèle lit d'un message : trouvé, puis dans sa conversation ouverte.
const PASSAGES: usize = 5;
const TROUVE_MAX: usize = 260;
const OUVERT_MAX: usize = 2000;
const RIEN: &str = "Nothing found with these words.";

/// Ce qu'un tour sait des anciennes conversations, lu une fois à son début.
#[derive(Debug, Clone, Default)]
pub struct Memoire {
    /// L'indice peut se dire dans ce tour.
    pub libre: bool,
    /// Ceux déjà dits, par le rang du message parmi ceux de l'utilisateur.
    pub indices: BTreeMap<usize, String>,
}

/// La boîte `boite` avec `recall` en dernier, et ce que le tour sait. Sans la capacité Agent (`boite` : rien), une boîte qui n'a
/// que lui. Illisibles, le tour se fait sans elles.
pub async fn donner(services: &Services, ici: (&str, &str), boite: Option<Boite>) -> (Option<Boite>, Memoire) {
    match lire(services, ici).await {
        Ok(Some((outil, seul, memoire))) => (Some(boite.unwrap_or(seul).avec(Box::new(outil))), memoire),
        Ok(None) => (boite, Memoire::default()),
        Err(probleme) => {
            tracing::warn!("Anciennes conversations non données : {probleme}");
            (boite, Memoire::default())
        }
    }
}

/// L'outil, une boîte vide pour lui seul, et ce que le tour sait ; rien : nulle part où chercher.
async fn lire(
    services: &Services,
    (projet, conversation): (&str, &str),
) -> Result<Option<(Rappeler, Boite, Memoire)>, Probleme> {
    let (sien, ici) = (projet.to_string(), conversation.to_string());
    let lu = services
        .base
        .faire(move |connexion| {
            let preferences = reglages::lire_dans(connexion, Cle::Preferences)?.unwrap_or(Value::Null);
            if !se_souvient(&preferences) || !passages::une_autre(connexion, &ici)? {
                return Ok(None);
            }
            Ok(Some((
                reglages::lire_dans(connexion, Cle::Agent)?,
                retenus::liste(connexion, &sien)?,
                indices::lire(connexion, &ici)?,
            )))
        })
        .await?;
    let Some((reglage, retenus, indices)) = lu else {
        return Ok(None);
    };
    let (_, vue) = services.modeles.actuel().await?;
    let place = |jetons: u64| usize::try_from(jetons).unwrap_or(usize::MAX);
    let octets = vue.fenetre.map_or(axolithe_outils::taille::MAX_OCTETS, |fenetre| {
        taille_pour(place(fenetre), place(vue.sortie.gardee(vue.fenetre)))
    });
    let base = DansLaBase {
        base: services.base.clone(),
        projet: projet.to_string(),
        conversation: conversation.to_string(),
    };
    let outil = Rappeler::new(Box::new(base), Limites { octets, dossier: None });
    let seul = Boite::new(std::sync::Arc::new(Workspace::aucun(&services.donnees)?), Vec::new());
    let libre = libre(
        Niveau::lu(reglage.as_ref(), &vue.fournisseur),
        &vue.fournisseur,
        &retenus,
    );
    let indices = if libre { indices } else { BTreeMap::new() };
    Ok(Some((outil, seul, Memoire { libre, indices })))
}

/// `recall` se fait sans rien demander.
fn libre(niveau: Niveau, fournisseur: &Fournisseur, retenus: &[Retenu]) -> bool {
    fournisseur.proche || niveau != Niveau::ToujoursDemander || retenus.contains(&Retenu::Conversations)
}

/// La boîte n'a que `recall` : la capacité Agent est éteinte.
pub fn lui_seul(boite: &Boite) -> bool {
    boite.outils().iter().all(|outil| outil.spec().nom == NOM)
}

/// Les messages tels que le modèle les lit, chaque indice à la fin de son message ; les mêmes, sans indice.
pub fn avec_les_indices<'a>(messages: &'a [Value], indices: &BTreeMap<usize, String>) -> Cow<'a, [Value]> {
    if indices.is_empty() {
        return Cow::Borrowed(messages);
    }
    let mut dits = messages.to_vec();
    let ecrits = dits
        .iter_mut()
        .filter(|message| messages::ecrit_par_l_utilisateur(message));
    for (rang, message) in ecrits.enumerate() {
        let Some(indice) = indices.get(&rang) else { continue };
        let ajoute = |texte: &mut Value| {
            if let Value::String(texte) = texte {
                texte.push_str(indice);
            }
        };
        let contenu = &mut message["content"];
        if let Some(parties) = contenu.as_array_mut() {
            if let Some(partie) = parties.iter_mut().rfind(|partie| partie["type"] == "text") {
                ajoute(&mut partie["text"]);
            }
        } else {
            ajoute(contenu);
        }
    }
    Cow::Owned(dits)
}

/// La recherche dans la base, pour une conversation.
struct DansLaBase {
    base: Base,
    projet: String,
    conversation: String,
}

fn illisible(probleme: Probleme) -> Echec {
    tracing::warn!("Anciennes conversations non lues : {probleme}");
    Echec::new("the earlier conversations could not be read.")
}

/// Un message tel que le modèle le lit.
fn dit(lui: bool, texte: &str, max: usize) -> String {
    let coupe = debut(texte, max);
    let suite = if coupe.len() < texte.len() { "…" } else { "" };
    format!("{}: {coupe}{suite}", if lui { "User" } else { "You" })
}

fn passage_dit(passage: &passages::Passage) -> String {
    let mut lignes = vec![format!("[{}] {}", passage.numero, passages::jour(&passage.fiche.le))];
    for (lui, texte) in [(true, &passage.dit.lui), (false, &passage.dit.axolithe)] {
        if !texte.is_empty() {
            lignes.push(dit(lui, texte, TROUVE_MAX));
        }
    }
    lignes.join("\n")
}

/// Ce que l'étape montre des passages trouvés : une fois chaque conversation, et l'endroit où sont les mots.
fn vues(trouves: &[passages::Passage], cherches: &[String]) -> Value {
    let mut vues: Vec<Vue> = Vec::new();
    for passage in trouves {
        if vues.iter().any(|vue| vue.id == passage.fiche.id) {
            continue;
        }
        // (À égalité, le dernier : ses mots à lui.)
        let morceaux = [&passage.dit.axolithe, &passage.dit.lui].map(|texte| extrait(texte, cherches));
        let meilleur = morceaux.into_iter().flatten().max_by_key(|(combien, _)| *combien);
        let montre: String = match meilleur {
            Some((_, morceaux)) => morceaux.into_iter().map(|(texte, _)| texte).collect(),
            None => passage.dit.lui.clone(),
        };
        vues.push(Vue::new(&passage.fiche, &montre));
    }
    vues.iter().map(Vue::json).collect()
}

impl Anciennes for DansLaBase {
    fn chercher(&self, ecrits: String) -> BoxFuture<'_, Result<Trouve, Echec>> {
        let (projet, conversation) = (self.projet.clone(), self.conversation.clone());
        Box::pin(async move {
            let cherches = mots(&ecrits);
            let (trouves, gardes, cherches) = self
                .base
                .faire(move |connexion| {
                    let trouves = passages::chercher(connexion, &cherches, &conversation, PASSAGES)?;
                    let gardes = souvenirs::chercher(connexion, &cherches, &projet, &conversation)?;
                    Ok((trouves, gardes, cherches))
                })
                .await
                .map_err(illisible)?;
            let mut blocs: Vec<String> = Vec::new();
            if !gardes.is_empty() {
                blocs.push(format!("Kept:\n{}", gardes.join("\n")));
            }
            blocs.extend(trouves.iter().map(passage_dit));
            if trouves.is_empty() {
                blocs.push(RIEN.into());
            }
            Ok(Trouve {
                texte: blocs.join("\n\n"),
                vue: json!({ "conversations": vues(&trouves, &cherches) }),
                titre: String::new(),
            })
        })
    }

    fn ouvrir(&self, numero: i64) -> BoxFuture<'_, Result<Option<Trouve>, Echec>> {
        let conversation = self.conversation.clone();
        Box::pin(async move {
            let ouverte = self
                .base
                .faire(move |connexion| passages::ouvrir(connexion, numero, &conversation))
                .await
                .map_err(illisible)?;
            Ok(ouverte.map(|ouverte| {
                let mut lignes = vec![passages::jour(&ouverte.fiche.le)];
                lignes.extend(ouverte.messages.iter().map(|(lui, texte)| dit(*lui, texte, OUVERT_MAX)));
                let premier = ouverte
                    .messages
                    .first()
                    .map(|(_, texte)| texte.as_str())
                    .unwrap_or_default();
                Trouve {
                    texte: lignes.join("\n"),
                    vue: json!({ "conversation": Vue::new(&ouverte.fiche, premier).json() }),
                    titre: ouverte.fiche.titre.clone(),
                }
            }))
        })
    }
}
