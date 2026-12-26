//! Le llama.cpp qui lance le modèle de chat, choisi avant chaque lancement d'après ce que chaque moteur installé dit
//! de lui-même sur cette machine (sonde.rs), jamais d'après le nom d'un modèle ou d'une carte :
//!
//! 1. le moteur réglé ouvre-t-il ce modèle ? Voit-il une carte, quand le modèle est prévu pour elle ? Un build CUDA de
//!    Moodix à qui manquent ses bibliothèques (cudart, cuBLAS) est d'abord complété par Moodix (`Completer` : celles
//!    que la page officielle de sa version publie, téléchargées et vérifiées), en le disant pendant le chargement ;
//! 2. sinon, un autre build installé par Moodix qui le peut, du plus récent au plus ancien :
//!    - le moteur réglé est un build de Moodix (« llama.cpp de Moodix AI ») : le modèle est lancé avec l'autre, et
//!      c'est dit (le réglage ne change pas) ;
//!    - c'est le llama-server de l'utilisateur (« Localiser le mien ») : son choix reste ; le lancement est refusé, en
//!      nommant le build qui le peut ;
//! 3. aucun : le moteur réglé, avec des valeurs du modèle remplacées au lancement, quand cela peut suffire ; sinon
//!    refusé, avec la raison. Un fichier abîmé est nommé pour ce qu'il est : un autre moteur n'y changerait rien. Un
//!    modèle prévu pour la carte n'est jamais lancé en silence sur le processeur.
//!
//! Ce qu'un moteur ne peut pas dire (pas de `llama-tokenize`, pas de `--list-devices`) ne l'écarte pas : il est lancé
//! comme avant.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use futures_util::future::BoxFuture;
use moodix_core::{Code, Probleme};
use moodix_models::besoin::Mesure;
use moodix_models::gguf::Defaut;

use super::environnement::Variables;
use super::sonde::{Aide, Ouverture};
use crate::builds::{Build, Genres, builds_dans};

/// La mémoire d'un modèle, à faire compter par un moteur.
#[derive(Debug, Clone, Copy)]
pub struct AMesurer<'a> {
    pub moteur: &'a Path,
    pub modele: &'a str,
    /// Celui que toutes ses places se partagent.
    pub contexte: u32,
    pub places: u16,
    /// Son contexte en 16 bits : ce moteur refuse les 8 bits pour ce modèle (`Sondes::refuse_les_8_bits`).
    pub seize: bool,
    pub remplacement: &'a str,
    /// Il a une table lue sur le disque à la demande.
    pub table: bool,
    pub cartes: usize,
}

/// Ce que les moteurs disent d'eux-mêmes (sonde.rs ; remplacé dans les essais).
pub trait Sondes: Send + Sync {
    /// `architecture` : celle que l'en-tête du modèle déclare.
    fn ouvre<'a>(
        &'a self,
        moteur: &'a Path,
        modele: &'a Path,
        architecture: Option<&'a str>,
        variables: &'a Variables,
    ) -> BoxFuture<'a, Ouverture>;
    fn appareils<'a>(&'a self, moteur: &'a Path, variables: &'a Variables) -> BoxFuture<'a, Option<Vec<String>>>;
    /// Les options qu'il connaît.
    fn aide<'a>(&'a self, moteur: &'a Path, variables: &'a Variables) -> BoxFuture<'a, Option<Arc<Aide>>>;
    /// Les couches qu'il mettra sur la carte (-1 : toutes).
    fn couches_sur_la_carte<'a>(
        &'a self,
        demande: &'a AMesurer<'a>,
        variables: &'a Variables,
    ) -> BoxFuture<'a, Option<i64>>;
    /// La mémoire que ce modèle demande à ses cartes, tout entier.
    fn mesure<'a>(&'a self, _demande: &'a AMesurer<'a>, _variables: &'a Variables) -> BoxFuture<'a, Option<Mesure>> {
        Box::pin(async { None })
    }
    /// La même, si elle est déjà sue : rien n'est lancé.
    fn mesure_connue(&self, _demande: &AMesurer<'_>) -> Option<Mesure> {
        None
    }
    /// Ce moteur a déjà refusé d'ouvrir ce modèle avec un contexte en 8 bits.
    fn refuse_les_8_bits(&self, _moteur: &Path, _modele: &Path) -> bool {
        false
    }
    /// Il vient de le refuser.
    fn retenir_le_refus(&self, _moteur: &Path, _modele: &Path) {}
    /// Un vrai lancement a démenti ce qui était su de ce modèle.
    fn oublier(&self, _moteur: &Path, _modele: &Path) {}
}

/// Les vrais moteurs.
pub struct Systeme;

impl Sondes for Systeme {
    fn ouvre<'a>(
        &'a self,
        moteur: &'a Path,
        modele: &'a Path,
        architecture: Option<&'a str>,
        variables: &'a Variables,
    ) -> BoxFuture<'a, Ouverture> {
        Box::pin(super::sonde::ouvre(moteur, modele, architecture, variables))
    }

    fn appareils<'a>(&'a self, moteur: &'a Path, variables: &'a Variables) -> BoxFuture<'a, Option<Vec<String>>> {
        Box::pin(super::sonde::appareils(moteur, variables))
    }

    fn aide<'a>(&'a self, moteur: &'a Path, variables: &'a Variables) -> BoxFuture<'a, Option<Arc<Aide>>> {
        Box::pin(super::sonde::aide(moteur, variables))
    }

    fn couches_sur_la_carte<'a>(
        &'a self,
        demande: &'a AMesurer<'a>,
        variables: &'a Variables,
    ) -> BoxFuture<'a, Option<i64>> {
        Box::pin(super::sonde::couches_sur_la_carte(demande, variables))
    }

    fn mesure<'a>(&'a self, demande: &'a AMesurer<'a>, variables: &'a Variables) -> BoxFuture<'a, Option<Mesure>> {
        Box::pin(super::sonde::mesure(demande, variables))
    }
}

/// Ce que le choix demande.
pub struct Demande<'a> {
    /// Le moteur réglé.
    pub moteur: &'a Path,
    /// Le fichier que llama.cpp lit (le premier morceau d'un modèle coupé).
    pub modele: &'a Path,
    /// L'architecture que son en-tête déclare.
    pub architecture: Option<&'a str>,
    /// Où Moodix installe ses builds.
    pub racine: &'a Path,
    /// Le modèle est prévu pour la carte : des couches y vont, et l'ordinateur en a une.
    pub carte: bool,
    /// Des valeurs du modèle peuvent être remplacées au lancement (`gguf::mtp::remplacement`).
    pub corrigeable: bool,
    /// L'environnement d'un moteur (environnement.rs).
    pub variables: &'a (dyn Fn(&Path) -> Variables + Send + Sync),
    /// Complète un build de Moodix à qui manquent ses bibliothèques de carte ; rien : personne ne le peut ici.
    pub completer: Option<&'a super::Completer>,
    /// Dit à l'utilisateur ce qui se fait pendant une attente (un téléchargement).
    pub annoncer: &'a (dyn Fn(&str) + Send + Sync),
}

/// Le moteur choisi, et ce qui en est dit.
#[derive(Debug, Clone, PartialEq)]
pub struct Choisi {
    pub moteur: PathBuf,
    pub variables: Variables,
    /// Les lignes du journal du moteur.
    pub dits: Vec<String>,
    /// Ce que l'utilisateur voit pendant le chargement (un autre build que celui réglé).
    pub avis: Option<String>,
    /// À lancer avec les valeurs remplacées : aucun moteur ne lit le modèle tel quel.
    pub corriger: bool,
}

/// Pourquoi un moteur ne convient pas, en mots, à placer après son nom.
#[derive(Debug, Clone, PartialEq)]
enum Ecart {
    /// Il ne lit pas le modèle : ce qui lui manque (« architecture « nemochonk » »).
    Lit(String),
    /// Il s'arrête en le lisant : ce qu'il en dit.
    Echoue(String),
    /// Le fichier est abîmé.
    Abime,
    /// Il ne voit aucune carte : pourquoi.
    Carte(String),
}

impl Ecart {
    fn pourquoi(&self) -> String {
        match self {
            Ecart::Lit(raison) | Ecart::Echoue(raison) => {
                Probleme::new(Code::MoteurNeLitPas).avec("raison", raison).texte()
            }
            Ecart::Abime => Probleme::new(Code::GgufAbime).texte(),
            Ecart::Carte(pourquoi) => pourquoi.clone(),
        }
    }
}

/// Le build de Moodix où est `moteur` (son dossier `b<numéro>-<genre>` juste sous `racine`) : son numéro, son genre,
/// son dossier.
fn build_de(moteur: &Path, racine: &Path) -> Option<(String, String, PathBuf)> {
    let reste = moteur.strip_prefix(racine).ok()?;
    let dossier = reste.components().next()?.as_os_str().to_string_lossy().into_owned();
    let (numero, genre) = dossier.strip_prefix(['b', 'B'])?.split_once('-')?;
    (!numero.is_empty() && numero.bytes().all(|o| o.is_ascii_digit()) && !genre.is_empty())
        .then(|| (format!("b{numero}"), genre.to_string(), racine.join(&dossier)))
}

/// Le nom d'un moteur dans une phrase : son build (`b13465`), sinon son chemin.
fn nom(moteur: &Path, racine: &Path) -> String {
    build_de(moteur, racine).map_or_else(|| moteur.display().to_string(), |(tag, _, _)| tag)
}

/// La version de CUDA d'un genre (`cuda-13.5` : « CUDA 13.5 »).
fn cuda(genre: &str) -> String {
    genre.to_ascii_uppercase().replacen('-', " ", 1)
}

/// Le moteur convient-il ? Ses variables et ce qui en est dit.
async fn essayer(sondes: &dyn Sondes, demande: &Demande<'_>, moteur: &Path) -> Result<(Variables, Vec<String>), Ecart> {
    let variables = (demande.variables)(moteur);
    match sondes
        .ouvre(moteur, demande.modele, demande.architecture, &variables)
        .await
    {
        Ouverture::Oui | Ouverture::Inconnue => {}
        Ouverture::Non(raison) => return Err(Ecart::Lit(raison)),
        Ouverture::Echoue(raison) => return Err(Ecart::Echoue(raison)),
        Ouverture::Abime => return Err(Ecart::Abime),
    }
    if !demande.carte {
        return Ok((variables, Vec::new()));
    }
    // Personne ne peut le dire (Some(vide) seulement : il a répondu, sans carte).
    if !sondes
        .appareils(moteur, &variables)
        .await
        .is_some_and(|vus| vus.is_empty())
    {
        return Ok((variables, Vec::new()));
    }
    // Un build CUDA de Moodix sans ses bibliothèques : complété, puis demandé de nouveau.
    let incomplet = build_de(moteur, demande.racine)
        .filter(|(_, genre, _)| genre.to_ascii_lowercase().starts_with("cuda-"))
        .filter(|_| !moodix_machine::affectation::bibliotheques_cuda(moteur));
    let Some((tag, genre, _)) = incomplet else {
        return Err(Ecart::Carte(Probleme::new(Code::MoteurSansCarte).texte()));
    };
    let manquent = || {
        Probleme::new(Code::MoteurSansCarteBibliotheques)
            .avec("genre", cuda(&genre))
            .texte()
    };
    let Some(completer) = demande.completer else {
        return Err(Ecart::Carte(manquent()));
    };
    (demande.annoncer)(
        &Probleme::new(Code::MoteurBibliothequesEnTelechargement)
            .avec("choisi", &tag)
            .avec("genre", cuda(&genre))
            .texte(),
    );
    if let Err(probleme) = completer(moteur.to_path_buf(), demande.moteur.to_string_lossy().into_owned()).await {
        return Err(Ecart::Carte(format!(
            "{} ({})",
            manquent(),
            probleme.texte().trim_end_matches('.')
        )));
    }
    if sondes
        .appareils(moteur, &variables)
        .await
        .is_some_and(|vus| vus.is_empty())
    {
        return Err(Ecart::Carte(Probleme::new(Code::MoteurSansCarte).texte()));
    }
    let dit = Probleme::new(Code::MoteurBibliothequesTelechargees)
        .avec("choisi", &tag)
        .avec("genre", cuda(&genre))
        .texte();
    Ok((variables, vec![dit]))
}

/// Le moteur qui lance le modèle, ou pourquoi aucun ne le peut.
pub async fn choisir(sondes: &dyn Sondes, demande: &Demande<'_>) -> Result<Choisi, Probleme> {
    let ecart = match essayer(sondes, demande, demande.moteur).await {
        Ok((variables, dits)) => {
            return Ok(Choisi {
                moteur: demande.moteur.to_path_buf(),
                variables,
                dits,
                avis: None,
                corriger: false,
            });
        }
        Err(ecart) => ecart,
    };
    if ecart == Ecart::Abime {
        return Err(Probleme::new(Code::GgufAbime));
    }
    let choisi = nom(demande.moteur, demande.racine);
    let a_nous = build_de(demande.moteur, demande.racine).is_some();
    let autres: Vec<Build> = builds_dans(demande.racine, Genres::Tous)
        .into_iter()
        .filter(|build| build.chemin != demande.moteur)
        .collect();
    for autre in autres {
        let Ok((variables, mut dits)) = essayer(sondes, demande, &autre.chemin).await else {
            continue;
        };
        if !a_nous {
            return Err(Probleme::new(Code::MoteurLeVotre)
                .avec("pourquoi", ecart.pourquoi())
                .avec("autre", &autre.tag)
                .avec("chemin", autre.chemin.display()));
        }
        let avis = Probleme::new(Code::MoteurAutreBuild)
            .avec("choisi", &choisi)
            .avec("pourquoi", ecart.pourquoi())
            .avec("autre", &autre.tag)
            .texte();
        dits.insert(0, avis.clone());
        return Ok(Choisi {
            moteur: autre.chemin,
            variables,
            dits,
            avis: Some(avis),
            corriger: false,
        });
    }
    if matches!(ecart, Ecart::Echoue(_)) {
        if let Some(defaut) = moodix_models::gguf::defaut(demande.modele) {
            return Err(Probleme::new(match defaut {
                Defaut::Ancien => Code::GgufAncien,
                Defaut::Abime => Code::GgufAbime,
            }));
        }
        if demande.corrigeable {
            return Ok(Choisi {
                moteur: demande.moteur.to_path_buf(),
                variables: (demande.variables)(demande.moteur),
                dits: Vec::new(),
                avis: None,
                corriger: true,
            });
        }
    }
    Err(match ecart {
        // Le moteur ne lit pas le modèle, et aucun build installé non plus : en installer un plus récent.
        Ecart::Lit(raison) | Ecart::Echoue(raison) => {
            Probleme::new(Code::MoteurRefus).avec("raison", moodix_models::profils::modele_illisible_par(&raison))
        }
        Ecart::Abime => Probleme::new(Code::GgufAbime),
        Ecart::Carte(pourquoi) => Probleme::new(Code::MoteurPasSurLeProcesseur)
            .avec("choisi", choisi)
            .avec("pourquoi", pourquoi),
    })
}

#[cfg(test)]
mod essais;
