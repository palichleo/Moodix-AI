//! Les fichiers d'une bobine, gardés par le serveur lui-même (lib/reel-export.mjs `exportReel`), dans un dossier à
//! elle sous `bobines` du dossier des sorties, nommé d'après elle :
//! - chaque prise de la bobine qui est une vidéo ou un son, seule, dès qu'elle est faite : une vidéo comme le film la
//!   montre (sa part, son cadre, à la taille de la bobine), un son sa part à son volume, « Prise 12.mp4 »,
//!   « Prise 14.wav » (son numéro dans le projet). Une image n'a pas de fichier à elle, une prise à créer pas encore,
//!   et un son apporté de l'ordinateur est déjà un fichier de l'utilisateur ;
//! - à partir de deux choses (ses prises, ses images, les sons entendus), la bobine entière en un fichier, son son
//!   compris, nommée d'après elle : « Le renard en hiver.mp4 ». Chaque changement écrit le nouveau à côté, puis le met
//!   à la place de l'ancien d'un seul renommage : jamais un instant sans, jamais une version de plus.
//!
//! À côté, `.bobine.json` (`MANIFESTE`) : de quoi chacun est fait (son empreinte), relu à chaque lancement.
//!
//! « Un fichier par prise » (lib/montage-export.mjs `exportTakes`) : chaque prise faite, dans son ordre, numérotée,
//! dans un dossier neuf à elle.

use std::collections::HashSet;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use moodix_core::{Annulation, Code, Probleme};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use super::{Bobine, Fichiers, Source, assemblage_de, nom_de_dossier, nom_de_plan};
use crate::assemblage::{Demande, Filigrane, GenrePlan};

/// Ce que le dossier d'une bobine dit de ses fichiers.
pub const MANIFESTE: &str = ".bobine.json";
/// Sous `bobines` : où un fichier est écrit avant de prendre sa place.
pub const EN_COURS: &str = ".en-cours";

/// Le dossier d'une bobine sous `bobines` : son nom comme « Un fichier par prise » l'écrit, sans point au début.
pub fn dossier_de_bobine(nom: &str) -> String {
    let nom = nom_de_dossier(nom);
    let propre = nom.trim_start_matches(['.', ' ']);
    if propre.is_empty() {
        "Bobine".to_owned()
    } else {
        propre.to_owned()
    }
}

/// Un nom qui pourrait être celui du fichier d'une prise : « Prise.mp4 », « Prise 12.mp4 », « Prise 12 (2).wav ».
fn nom_de_prise(nom: &str) -> bool {
    let bas = nom.to_lowercase();
    let Some(tige) = bas.strip_suffix(".mp4").or_else(|| bas.strip_suffix(".wav")) else {
        return false;
    };
    let Some(reste) = tige.strip_prefix("prise") else {
        return false;
    };
    let (numero, partie) = match reste.find(" (") {
        Some(a) => (&reste[..a], Some(&reste[a..])),
        None => (reste, None),
    };
    let numero_bon = numero.is_empty()
        || numero
            .strip_prefix(' ')
            .is_some_and(|chiffres| !chiffres.is_empty() && chiffres.chars().all(|c| c.is_ascii_digit()));
    let partie_bonne = partie.is_none_or(|partie| {
        partie
            .strip_prefix(" (")
            .and_then(|reste| reste.strip_suffix(')'))
            .is_some_and(|chiffres| !chiffres.is_empty() && chiffres.chars().all(|c| c.is_ascii_digit()))
    });
    numero_bon && partie_bonne
}

/// Le nom de son assemblage, sans `.mp4` : le sien ; « (film) » après un nom que le fichier d'une prise pourrait avoir.
pub fn film_de_bobine(nom: &str) -> String {
    let base = dossier_de_bobine(nom);
    if nom_de_prise(&format!("{base}.mp4")) {
        format!("{base} (film)")
    } else {
        base
    }
}

/// L'empreinte de ce dont un fichier est fait : le SHA-256 de son JSON, écrit comme JavaScript l'écrit.
pub fn empreinte(valeur: &Value) -> String {
    let mut empreinte = Sha256::new();
    empreinte.update(valeur.to_string().as_bytes());
    hex(&empreinte.finalize())
}

fn hex(octets: &[u8]) -> String {
    octets.iter().map(|octet| format!("{octet:02x}")).collect()
}

/// Un nombre calculé comme JavaScript l'écrirait (« 3 », pas « 3.0 »).
fn nombre(valeur: f64) -> Value {
    if valeur.fract() == 0.0 && valeur.abs() < 9.0e15 {
        json!(valeur as i64)
    } else {
        json!(valeur)
    }
}

fn champ(plan: &Value, cle: &str) -> Option<Value> {
    plan.get(cle).cloned()
}

fn volume(json: &Value) -> Value {
    json.get("volume").cloned().unwrap_or(json!(1))
}

/// Un objet JSON des seules clés présentes, dans l'ordre donné (`undefined` disparaît comme chez `JSON.stringify`).
fn objet(cles: Vec<(&str, Option<Value>)>) -> Value {
    let mut map = serde_json::Map::new();
    for (cle, valeur) in cles {
        if let Some(valeur) = valeur {
            map.insert(cle.to_owned(), valeur);
        }
    }
    Value::Object(map)
}

fn nom_du_filigrane(filigrane: Option<Filigrane>) -> &'static str {
    filigrane.map_or("aucun", Filigrane::nom)
}

/// Le genre d'un fichier seul.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GenreFichier {
    Video,
    Son,
}

impl GenreFichier {
    fn extension(self) -> &'static str {
        match self {
            GenreFichier::Video => ".mp4",
            GenreFichier::Son => ".wav",
        }
    }
}

/// Une prise que le dossier tient seule.
#[derive(Debug, Clone)]
pub struct PriseSeule {
    pub id: String,
    pub genre: GenreFichier,
    pub etiquette: String,
    /// « Prise 12 », ou « Prise » sans numéro.
    pub base: String,
    pub empreinte: String,
    /// Le rang du plan ou du son dans la bobine.
    pub rang: usize,
}

/// Ce qu'une prise est, ou un refus (son fichier laissé tel qu'il est).
#[derive(Debug)]
pub enum Trouvee {
    Prise(PriseSeule),
    Inconnue { id: String },
}

/// Ce qui décrit une prise : son numéro dans le projet, et si c'est un film exporté avec un filigrane.
pub trait Descriptions: Send + Sync {
    fn decrire(
        &self,
        source: &Source,
        etiquette: &str,
    ) -> impl std::future::Future<Output = Result<(Option<u64>, bool), Probleme>> + Send;
}

/// Les prises de `bobine` que son dossier tient seules, dans son ordre : ses vidéos faites, puis ses sons qui sont
/// des prises, chacune avec son empreinte. Les refus sont dits dans `erreurs`.
pub async fn prises_seules(
    bobine: &Bobine,
    descriptions: &impl Descriptions,
    filigrane: Option<Filigrane>,
    erreurs: &mut Vec<Probleme>,
) -> Vec<Trouvee> {
    let debuts = bobine.debuts();
    let mut trouvees = Vec::new();
    for (rang, plan) in bobine.plans.iter().enumerate() {
        if plan.a_faire || plan.genre != GenrePlan::Video {
            continue;
        }
        let Some(source) = &plan.source else { continue };
        let etiquette = nom_de_plan(debuts[rang], plan);
        match descriptions.decrire(source, &etiquette).await {
            Ok((numero, marque)) => {
                let filigrane = if marque { "aucun" } else { nom_du_filigrane(filigrane) };
                let valeur = objet(vec![
                    ("kind", Some(json!("video"))),
                    ("source", Some(source.empreinte())),
                    ("from", champ(&plan.json, "from")),
                    ("to", champ(&plan.json, "to")),
                    ("frame", champ(&plan.json, "frame")),
                    ("volume", Some(volume(&plan.json))),
                    ("width", Some(json!(bobine.largeur))),
                    ("height", Some(json!(bobine.hauteur))),
                    ("fps", Some(json!(bobine.cadence))),
                    ("watermark", Some(json!(filigrane))),
                ]);
                trouvees.push(Trouvee::Prise(PriseSeule {
                    id: plan.id.clone(),
                    genre: GenreFichier::Video,
                    etiquette,
                    base: numero.map_or_else(|| "Prise".to_owned(), |numero| format!("Prise {numero}")),
                    empreinte: empreinte(&valeur),
                    rang,
                }));
            }
            Err(probleme) => {
                erreurs.push(probleme);
                trouvees.push(Trouvee::Inconnue { id: plan.id.clone() });
            }
        }
    }
    for (rang, son) in bobine.sons.iter().enumerate() {
        // (Un son à créer n'a pas encore de fichier ; un son apporté de l'ordinateur n'est pas une prise.)
        let Some(source) = son.source.as_ref().filter(|source| source.est_une_prise()) else {
            continue;
        };
        let etiquette = format!("Son {}", rang + 1);
        match descriptions.decrire(source, &etiquette).await {
            Ok((numero, _)) => {
                let valeur = objet(vec![
                    ("kind", Some(json!("sound"))),
                    ("source", Some(source.empreinte())),
                    ("from", champ(&son.json, "from")),
                    ("to", champ(&son.json, "to")),
                    ("volume", Some(volume(&son.json))),
                ]);
                trouvees.push(Trouvee::Prise(PriseSeule {
                    id: son.id.clone(),
                    genre: GenreFichier::Son,
                    etiquette,
                    base: numero.map_or_else(|| "Prise".to_owned(), |numero| format!("Prise {numero}")),
                    empreinte: empreinte(&valeur),
                    rang,
                }));
            }
            Err(probleme) => {
                erreurs.push(probleme);
                trouvees.push(Trouvee::Inconnue { id: son.id.clone() });
            }
        }
    }
    trouvees
}

/// Ce que l'assemblage d'une bobine doit être (`reelFilmOf`).
#[derive(Debug, Clone, PartialEq)]
pub enum FilmVoulu {
    /// Moins de deux choses : pas d'assemblage.
    Aucun,
    /// Une prise encore à créer : celui fait avant reste.
    Garde,
    Voulu {
        empreinte: String,
        prises: Vec<String>,
    },
}

/// L'assemblage voulu de `bobine`, à partir de deux choses : ses plans, images comprises, et les sons entendus.
pub fn film_voulu(bobine: &Bobine, filigrane: Option<Filigrane>) -> FilmVoulu {
    if bobine.plans.iter().any(|plan| plan.a_faire) {
        return FilmVoulu::Garde;
    }
    let total = bobine.secondes();
    let debuts = bobine.debuts();
    let entendus: Vec<_> = bobine
        .sons
        .iter()
        .filter(|son| son.a < total && son.source.is_some())
        .collect();
    if bobine.plans.is_empty() || bobine.plans.len() + entendus.len() < 2 {
        return FilmVoulu::Aucun;
    }
    let plans: Vec<Value> = bobine
        .plans
        .iter()
        .zip(&debuts)
        .map(|(plan, debut)| {
            objet(vec![
                ("source", plan.source.as_ref().map(Source::empreinte)),
                ("at", Some(nombre(*debut))),
                ("kind", champ(&plan.json, "kind")),
                ("from", champ(&plan.json, "from")),
                ("to", champ(&plan.json, "to")),
                ("frame", champ(&plan.json, "frame")),
                ("volume", Some(volume(&plan.json))),
            ])
        })
        .collect();
    let sons: Vec<Value> = entendus
        .iter()
        .map(|son| {
            objet(vec![
                ("source", son.source.as_ref().map(Source::empreinte)),
                ("at", champ(&son.json, "at")),
                ("from", champ(&son.json, "from")),
                ("to", champ(&son.json, "to")),
                ("volume", Some(volume(&son.json))),
            ])
        })
        .collect();
    let valeur = json!({
        "width": bobine.largeur,
        "height": bobine.hauteur,
        "fps": bobine.cadence,
        "watermark": nom_du_filigrane(filigrane),
        "plans": plans,
        "sounds": sons,
    });
    FilmVoulu::Voulu {
        empreinte: empreinte(&valeur),
        prises: bobine.plans.iter().map(|plan| plan.id.clone()).collect(),
    }
}

/// Une entrée du manifeste.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Entree {
    pub file: String,
    pub print: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EntreePrise {
    pub plan: String,
    pub file: String,
    pub print: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EntreeFilm {
    pub file: String,
    pub print: String,
    pub takes: Vec<String>,
}

/// Le manifeste d'un dossier de bobine (`.bobine.json`), tel qu'il est écrit depuis toujours.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Manifeste {
    pub version: u32,
    pub project: String,
    pub id: String,
    pub name: String,
    pub takes: Vec<EntreePrise>,
    pub kept: Vec<Entree>,
    pub assembly: Option<EntreeFilm>,
    pub drop: Vec<String>,
}

/// Un nom du dossier tel qu'un manifeste peut le nommer : pas de dossier, rien de ce que Windows refuse, ni point
/// ni espace à ses bouts.
pub fn nom_de_fichier(valeur: &str) -> bool {
    let interdit = |lettre: char| {
        matches!(
            lettre,
            '\x00'..='\x1f' | '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'
        )
    };
    let premiere = valeur.chars().next();
    let derniere = valeur.chars().last();
    valeur.chars().count() <= 160
        && !valeur.is_empty()
        && !valeur.chars().any(interdit)
        && premiere.is_some_and(|lettre| lettre != '.' && lettre != ' ')
        && derniere.is_some_and(|lettre| lettre != '.' && lettre != ' ')
}

fn uuid_valide(texte: &str) -> bool {
    crate::sons::identifiant(texte)
}

fn empreinte_valide(texte: &str) -> bool {
    texte.len() == 64 && texte.chars().all(|lettre| matches!(lettre, '0'..='9' | 'a'..='f'))
}

/// Un manifeste tel qu'il est lu, chaque champ vérifié, rien d'autre gardé ; rien s'il n'est pas un des nôtres.
pub fn lire_manifeste(valeur: &Value) -> Option<Manifeste> {
    if valeur.get("version") != Some(&json!(1)) {
        return None;
    }
    let id = valeur.get("id")?.as_str().filter(|id| uuid_valide(id))?.to_owned();
    let liste = |cle| valeur.get(cle).and_then(Value::as_array).cloned().unwrap_or_default();
    let entree = |item: &Value| -> Option<Entree> {
        let file = item.get("file")?.as_str().filter(|nom| nom_de_fichier(nom))?;
        let print = item.get("print")?.as_str().filter(|print| empreinte_valide(print))?;
        Some(Entree {
            file: file.to_owned(),
            print: print.to_owned(),
        })
    };
    let assembly = valeur.get("assembly").and_then(|film| {
        let base = entree(film)?;
        Some(EntreeFilm {
            file: base.file,
            print: base.print,
            takes: film
                .get("takes")
                .and_then(Value::as_array)
                .map(|prises| {
                    prises
                        .iter()
                        .filter_map(Value::as_str)
                        .filter(|id| uuid_valide(id))
                        .map(str::to_owned)
                        .collect()
                })
                .unwrap_or_default(),
        })
    });
    Some(Manifeste {
        version: 1,
        project: valeur
            .get("project")
            .and_then(Value::as_str)
            .unwrap_or("inbox")
            .to_owned(),
        id,
        name: valeur
            .get("name")
            .and_then(Value::as_str)
            .map(|nom| nom.chars().take(200).collect())
            .unwrap_or_default(),
        takes: liste("takes")
            .iter()
            .filter_map(|item| {
                let base = entree(item)?;
                let plan = item.get("plan")?.as_str().filter(|id| uuid_valide(id))?;
                Some(EntreePrise {
                    plan: plan.to_owned(),
                    file: base.file,
                    print: base.print,
                })
            })
            .collect(),
        kept: liste("kept").iter().filter_map(entree).collect(),
        assembly,
        drop: liste("drop")
            .iter()
            .filter_map(Value::as_str)
            .filter(|nom| nom_de_fichier(nom))
            .map(str::to_owned)
            .collect(),
    })
}

fn meme(a: &str, b: &str) -> bool {
    a.to_lowercase() == b.to_lowercase()
}

/// Si `fichier` est un nom de la prise `prise` : « Prise 12.mp4 », ou « Prise 12 (2).mp4 » pour une autre part.
fn va_a(fichier: &str, prise: &PriseSeule) -> bool {
    let extension = prise.genre.extension();
    let bas = fichier.to_lowercase();
    let Some(tige) = bas.strip_suffix(extension) else {
        return false;
    };
    let base = prise.base.to_lowercase();
    if tige == base {
        return true;
    }
    tige.strip_prefix(&base)
        .and_then(|reste| reste.strip_prefix(" ("))
        .and_then(|reste| reste.strip_suffix(')'))
        .is_some_and(|chiffres| !chiffres.is_empty() && chiffres.chars().all(|c| c.is_ascii_digit()))
}

/// Le premier nom `tige` + `extension`, puis `tige (2)` + `extension`… que `pris(nom)` laisse libre.
fn nom_libre(tige: &str, extension: &str, pris: impl Fn(&str) -> bool) -> Result<String, Probleme> {
    for compte in 1..=999 {
        let nom = if compte == 1 {
            format!("{tige}{extension}")
        } else {
            format!("{tige} ({compte}){extension}")
        };
        if !pris(&nom) {
            return Ok(nom);
        }
    }
    Err(Probleme::new(Code::BobineTropDeNoms))
}

/// Ce qui écrit les fichiers : un film (l'assemblage) ou le son d'une prise seule.
pub trait Ecriture: Send + Sync {
    /// Prêt à écrire (FFmpeg là) : sans lui, aucun dossier n'est fait pour rien.
    fn pret(&self) -> impl std::future::Future<Output = Result<(), Probleme>> + Send;
    fn film(
        &self,
        demande: &Demande,
        sortie: &Path,
        annulation: &Annulation,
    ) -> impl std::future::Future<Output = Result<(), Probleme>> + Send;
    fn son(
        &self,
        chemin: &Path,
        de: f64,
        longueur: f64,
        volume: f64,
        sortie: &Path,
        annulation: &Annulation,
    ) -> impl std::future::Future<Output = Result<(), Probleme>> + Send;
}

/// Ce qu'un export a fait.
#[derive(Debug)]
pub struct Exporte {
    pub manifeste: Option<Manifeste>,
    /// Le dossier sous `bobines`.
    pub dossier: Option<String>,
    pub erreurs: Vec<Probleme>,
}

/// Où mettre les fichiers d'une bobine, et où garder leur manifeste.
pub trait Place: Send {
    /// Le dossier de la bobine sous `bobines` (fait, ou renommé avec elle).
    fn dossier(&mut self) -> impl std::future::Future<Output = Result<String, Probleme>> + Send;
    /// Garde le manifeste, après chaque fichier mis à sa place.
    fn garder(
        &mut self,
        dossier: &str,
        manifeste: &Manifeste,
    ) -> impl std::future::Future<Output = Result<(), Probleme>> + Send;
}

fn existe(chemin: &Path) -> bool {
    fs::symlink_metadata(chemin).is_ok()
}

/// Les essais de renommage quand Windows refuse (un lecteur tient le fichier d'avant) : environ cinq secondes.
const ESSAIS_RENOMMAGE: u32 = 50;

/// Rend les fichiers de `bobine` conformes à elle (`exportReel`) : chaque prise seule dont le fichier n'est pas ce
/// qu'elle est maintenant, puis son assemblage. `avant` : son manifeste (rien : jamais exportée). Arrêtée, ce qui
/// est en place reste, dit par le manifeste. Un fichier qui ne peut pas être fait est dit dans `erreurs`, les autres
/// sont faits quand même.
#[allow(
    clippy::too_many_arguments,
    reason = "les pièces que lib/reel-export.mjs recevait, une par une"
)]
pub async fn exporter_bobine(
    bobine: &Bobine,
    projet: &str,
    avant: Option<Manifeste>,
    sorties: &Path,
    place: &mut impl Place,
    descriptions: &impl Descriptions,
    fichiers: &impl Fichiers,
    ecriture: &impl Ecriture,
    filigrane: Option<Filigrane>,
    annulation: &Annulation,
) -> Result<Exporte, Probleme> {
    let mut erreurs = Vec::new();
    let trouvees = prises_seules(bobine, descriptions, filigrane, &mut erreurs).await;
    let film = film_voulu(bobine, filigrane);
    let voulues: Vec<&PriseSeule> = trouvees
        .iter()
        .filter_map(|trouvee| match trouvee {
            Trouvee::Prise(prise) => Some(prise),
            Trouvee::Inconnue { .. } => None,
        })
        .collect();
    let inconnues: HashSet<&str> = trouvees
        .iter()
        .filter_map(|trouvee| match trouvee {
            Trouvee::Inconnue { id } => Some(id.as_str()),
            Trouvee::Prise(_) => None,
        })
        .collect();
    // Rien à garder encore : pas de dossier.
    if avant.is_none() && voulues.is_empty() && !matches!(film, FilmVoulu::Voulu { .. }) {
        return Ok(Exporte {
            manifeste: None,
            dossier: None,
            erreurs,
        });
    }
    arrete(annulation)?;
    // (Sans FFmpeg rien ne s'écrirait : aucun dossier n'est fait pour rien.)
    if avant.is_none() {
        ecriture.pret().await?;
    }
    let avant = avant.unwrap_or(Manifeste {
        version: 1,
        project: projet.to_owned(),
        id: bobine.id.clone(),
        name: bobine.nom.clone(),
        takes: Vec::new(),
        kept: Vec::new(),
        assembly: None,
        drop: Vec::new(),
    });
    let dossier = place.dossier().await?;
    let ici = sorties.join("bobines").join(&dossier);
    let travail = sorties.join("bobines").join(EN_COURS);
    let la = |fichier: &str| existe(&ici.join(fichier));
    let mut manifeste = Manifeste {
        version: 1,
        project: projet.to_owned(),
        id: bobine.id.clone(),
        name: bobine.nom.clone(),
        takes: Vec::new(),
        kept: Vec::new(),
        assembly: avant.assembly.clone(),
        drop: avant.drop.clone(),
    };
    // (Un dossier refait, son manifeste avec : un dossier sans lui n'est à personne au prochain lancement.)
    let mut ecrit = if existe(&ici.join(MANIFESTE)) {
        serde_json::to_string(&avant).unwrap_or_default()
    } else {
        String::new()
    };
    // Les fichiers gardés encore là.
    for entree in &avant.kept {
        if la(&entree.file) {
            manifeste.kept.push(entree.clone());
        }
    }
    // Une prise qui n'est plus dans la bobine, ou dont le plan montre une autre prise : son fichier reste tel quel.
    for entree in &avant.takes {
        if inconnues.contains(entree.plan.as_str()) {
            continue;
        }
        let voulue = voulues.iter().find(|prise| prise.id == entree.plan);
        if voulue.is_some_and(|prise| va_a(&entree.file, prise)) {
            continue;
        }
        if la(&entree.file) && !manifeste.kept.iter().any(|garde| meme(&garde.file, &entree.file)) {
            manifeste.kept.push(Entree {
                file: entree.file.clone(),
                print: entree.print.clone(),
            });
        }
    }
    // (Dit des 500 derniers au plus : ceux d'avant restent sur le disque, jamais écrits par-dessus.)
    let surplus = manifeste.kept.len().saturating_sub(500);
    manifeste.kept.drain(..surplus);
    // Chaque prise maintenant : son propre fichier, un des siens gardé tel quel (« Annuler » le ramène), ou un nom
    // qu'aucun fichier n'a.
    struct Etape<'a> {
        prise: &'a PriseSeule,
        fichier: String,
        fait: bool,
        ancienne: Option<String>,
    }
    let mut utilises: HashSet<String> = avant
        .takes
        .iter()
        .filter(|entree| inconnues.contains(entree.plan.as_str()))
        .map(|entree| entree.file.to_lowercase())
        .collect();
    let mut etapes: Vec<Etape> = Vec::new();
    for prise in &voulues {
        let sienne = avant.takes.iter().find(|entree| entree.plan == prise.id);
        let mut etape = Etape {
            prise,
            fichier: String::new(),
            fait: false,
            ancienne: None,
        };
        match sienne {
            Some(sienne) if va_a(&sienne.file, prise) && !utilises.contains(&sienne.file.to_lowercase()) => {
                etape.fichier = sienne.file.clone();
                if la(&sienne.file) {
                    etape.fait = sienne.print == prise.empreinte;
                    etape.ancienne = Some(sienne.print.clone());
                }
            }
            _ => {
                let retour = manifeste.kept.iter().position(|garde| {
                    garde.print == prise.empreinte
                        && va_a(&garde.file, prise)
                        && !utilises.contains(&garde.file.to_lowercase())
                });
                match retour {
                    Some(rang) => {
                        etape.fichier = manifeste.kept.remove(rang).file;
                        etape.fait = true;
                    }
                    None => {
                        etape.fichier = nom_libre(&prise.base, prise.genre.extension(), |candidat| {
                            utilises.contains(&candidat.to_lowercase())
                                || manifeste.kept.iter().any(|garde| meme(&garde.file, candidat))
                                || la(candidat)
                        })?;
                    }
                }
            }
        }
        utilises.insert(etape.fichier.to_lowercase());
        etapes.push(etape);
    }
    // Les prises comme le manifeste les dit, dans l'ordre de la bobine : celles dont le fichier est là.
    let lister = |etapes: &[Etape]| -> Vec<EntreePrise> {
        trouvees
            .iter()
            .filter_map(|trouvee| match trouvee {
                Trouvee::Inconnue { id } => avant.takes.iter().find(|entree| entree.plan == *id).cloned(),
                Trouvee::Prise(prise) => {
                    let etape = etapes.iter().find(|etape| std::ptr::eq(etape.prise, prise))?;
                    let print = if etape.fait {
                        Some(prise.empreinte.clone())
                    } else {
                        etape.ancienne.clone()
                    };
                    print.map(|print| EntreePrise {
                        plan: prise.id.clone(),
                        file: etape.fichier.clone(),
                        print,
                    })
                }
            })
            .collect()
    };
    manifeste.takes = lister(&etapes);
    garder(place, &dossier, &manifeste, &mut ecrit).await?;

    for rang in 0..etapes.len() {
        if etapes[rang].fait {
            continue;
        }
        arrete(annulation)?;
        let prise = etapes[rang].prise;
        let fichier = etapes[rang].fichier.clone();
        let fait = mettre_en_place(
            &travail,
            &ici,
            &fichier,
            prise.genre.extension(),
            annulation,
            |provisoire| async move {
                match prise.genre {
                    GenreFichier::Son => {
                        let son = &bobine.sons[prise.rang];
                        let source = son.source.as_ref().ok_or_else(|| {
                            Probleme::new(Code::BobinePriseDisparue).avec("etiquette", &prise.etiquette)
                        })?;
                        let (chemin, _) = fichiers.fichier(source, &prise.etiquette).await?;
                        ecriture
                            .son(
                                &chemin,
                                super::milli(son.de),
                                super::milli(son.jusqua - son.de),
                                son.volume,
                                &provisoire,
                                annulation,
                            )
                            .await
                    }
                    GenreFichier::Video => {
                        // Comme « Un fichier par prise » : la prise seule, depuis 0, à la taille de la bobine, son son seul.
                        let mut seule = bobine.clone();
                        let mut plan = bobine.plans[prise.rang].clone();
                        plan.a = Some(0.0);
                        seule.plans = vec![plan];
                        seule.sons.clear();
                        let mut demande = assemblage_de(
                            &seule,
                            &Etiquetees {
                                fichiers,
                                etiquette: &prise.etiquette,
                            },
                            filigrane,
                        )
                        .await?;
                        // Un film exporté avec son filigrane : celui-ci n'en reçoit pas un autre.
                        if demande.plans.iter().any(|plan| plan.deja_marque) {
                            demande.filigrane = None;
                            for plan in &mut demande.plans {
                                plan.deja_marque = false;
                            }
                        }
                        ecriture.film(&demande, &provisoire, annulation).await
                    }
                }
            },
        )
        .await;
        match fait {
            Ok(()) => {
                etapes[rang].fait = true;
                manifeste.takes = lister(&etapes);
                garder(place, &dossier, &manifeste, &mut ecrit).await?;
            }
            Err(probleme) => {
                arrete(annulation)?;
                erreurs.push(probleme);
            }
        }
    }

    match &film {
        FilmVoulu::Voulu { empreinte, prises } => {
            let actuel = manifeste.assembly.clone().filter(|film| la(&film.file));
            let nous = |fichier: &str| {
                manifeste
                    .assembly
                    .as_ref()
                    .is_some_and(|film| meme(&film.file, fichier))
                    || manifeste.drop.iter().any(|item| meme(item, fichier))
            };
            let cible = nom_libre(&film_de_bobine(&bobine.nom), ".mp4", |candidat| {
                !nous(candidat) && la(candidat)
            })?;
            if let Some(actuel) = actuel.filter(|actuel| actuel.print == *empreinte) {
                // Déjà fait : renommé avec sa bobine (un renommage), ses prises dites de nouveau.
                let mut fichier = actuel.file.clone();
                if fichier != cible {
                    match moodix_core::fichiers::renommer_avec_reessai(
                        &ici.join(&fichier),
                        &ici.join(&cible),
                        ESSAIS_RENOMMAGE,
                    ) {
                        Ok(()) => fichier = cible,
                        Err(_) => arrete(annulation)?,
                    }
                }
                manifeste.assembly = Some(EntreeFilm {
                    file: fichier,
                    print: actuel.print,
                    takes: prises.clone(),
                });
                garder(place, &dossier, &manifeste, &mut ecrit).await?;
            } else {
                arrete(annulation)?;
                let fait = mettre_en_place(&travail, &ici, &cible, ".mp4", annulation, |provisoire| async move {
                    let demande = assemblage_de(bobine, fichiers, filigrane).await?;
                    ecriture.film(&demande, &provisoire, annulation).await
                })
                .await;
                match fait {
                    Ok(()) => {
                        let ancien = manifeste.assembly.as_ref().map(|film| film.file.clone());
                        manifeste.assembly = Some(EntreeFilm {
                            file: cible.clone(),
                            print: empreinte.clone(),
                            takes: prises.clone(),
                        });
                        // Celui d'avant sous un autre nom (sa bobine renommée entre-temps) part maintenant.
                        if let Some(ancien) = ancien.filter(|ancien| !meme(ancien, &cible)) {
                            retirer(&ici, &ancien, &mut manifeste);
                        }
                        garder(place, &dossier, &manifeste, &mut ecrit).await?;
                    }
                    Err(probleme) => {
                        arrete(annulation)?;
                        erreurs.push(probleme);
                    }
                }
            }
        }
        FilmVoulu::Aucun => {
            // Moins de deux choses, ou plus de prise sur la piste vidéo : pas d'assemblage.
            if let Some(ancien) = manifeste.assembly.take() {
                retirer(&ici, &ancien.file, &mut manifeste);
                garder(place, &dossier, &manifeste, &mut ecrit).await?;
            }
        }
        FilmVoulu::Garde => {}
    }
    // Ce qui devait partir : dès qu'aucun programme ne le tient (jamais l'assemblage, quand il a repris son nom).
    let a_retirer = manifeste.drop.clone();
    for fichier in a_retirer {
        let est_le_film = manifeste
            .assembly
            .as_ref()
            .is_some_and(|film| meme(&film.file, &fichier));
        if est_le_film
            || matches!(fs::remove_file(ici.join(&fichier)), Ok(()))
            || fs::symlink_metadata(ici.join(&fichier)).is_err_and(|erreur| erreur.kind() == io::ErrorKind::NotFound)
        {
            manifeste.drop.retain(|item| *item != fichier);
        }
    }
    garder(place, &dossier, &manifeste, &mut ecrit).await?;
    Ok(Exporte {
        manifeste: Some(manifeste),
        dossier: Some(dossier),
        erreurs,
    })
}

/// Les fichiers d'une prise seule, nommés par son étiquette (et non « Prise de 00.00 à … », son instant dans le film
/// seul).
struct Etiquetees<'a, F> {
    fichiers: &'a F,
    etiquette: &'a str,
}

impl<F: Fichiers> Fichiers for Etiquetees<'_, F> {
    async fn fichier(&self, source: &Source, _etiquette: &str) -> Result<(PathBuf, bool), Probleme> {
        self.fichiers.fichier(source, self.etiquette).await
    }
}

fn arrete(annulation: &Annulation) -> Result<(), Probleme> {
    if annulation.est_annulee() {
        Err(Probleme::new(Code::TravailArrete))
    } else {
        Ok(())
    }
}

/// Retiré maintenant, ou dès qu'aucun programme ne le tient plus.
fn retirer(ici: &Path, fichier: &str, manifeste: &mut Manifeste) {
    let parti = match fs::remove_file(ici.join(fichier)) {
        Ok(()) => true,
        Err(erreur) => erreur.kind() == io::ErrorKind::NotFound,
    };
    if !parti && !manifeste.drop.iter().any(|item| meme(item, fichier)) {
        manifeste.drop.push(fichier.to_owned());
    }
}

async fn garder(
    place: &mut impl Place,
    dossier: &str,
    manifeste: &Manifeste,
    ecrit: &mut String,
) -> Result<(), Probleme> {
    let texte = serde_json::to_string(manifeste).map_err(Probleme::interne)?;
    if texte == *ecrit {
        return Ok(());
    }
    place.garder(dossier, manifeste).await?;
    *ecrit = texte;
    Ok(())
}

/// `faire(provisoire)` écrit un fichier dans `travail` ; puis il prend la place de `fichier`, celui qui était là.
async fn mettre_en_place<F, Fut>(
    travail: &Path,
    ici: &Path,
    fichier: &str,
    extension: &str,
    annulation: &Annulation,
    faire: F,
) -> Result<(), Probleme>
where
    F: FnOnce(PathBuf) -> Fut,
    Fut: std::future::Future<Output = Result<(), Probleme>>,
{
    fs::create_dir_all(travail).map_err(Probleme::interne)?;
    let mut nom = None;
    for compte in 100..1000 {
        let candidat = format!("{compte}{extension}");
        if !existe(&travail.join(&candidat)) {
            nom = Some(candidat);
            break;
        }
    }
    let nom = nom.ok_or_else(|| Probleme::new(Code::BobineTravailPlein))?;
    let provisoire = travail.join(&nom);
    let fait = async {
        faire(provisoire.clone()).await?;
        arrete(annulation)?;
        moodix_core::fichiers::renommer_avec_reessai(&provisoire, &ici.join(fichier), ESSAIS_RENOMMAGE).map_err(
            |erreur| {
                if moodix_core::fichiers::refus_passager(&erreur) {
                    Probleme::new(Code::FichierTenu).avec("fichier", fichier)
                } else {
                    Probleme::interne(erreur)
                }
            },
        )
    }
    .await;
    let _ = fs::remove_file(&provisoire);
    let _ = fs::remove_dir(travail);
    fait
}

/// « Un fichier par prise » (`exportTakes`) : chaque prise faite de la bobine, dans son ordre et numérotée (01, 02…),
/// comme le film la montre, dans un dossier à elle sous `bobines` nommé d'après la bobine. Un dossier déjà là n'est
/// jamais écrit : le suivant libre (« Le renard en hiver 2 »). Rend (le dossier, les fichiers).
pub async fn exporter_prises(
    bobine: &Bobine,
    sorties: &Path,
    fichiers: &impl Fichiers,
    ecriture: &impl Ecriture,
    filigrane: Option<Filigrane>,
    annulation: &Annulation,
) -> Result<(String, Vec<String>), Probleme> {
    let faites: Vec<usize> = (0..bobine.plans.len())
        .filter(|rang| !bobine.plans[*rang].a_faire)
        .collect();
    if faites.is_empty() {
        return Err(Probleme::new(Code::BobineRienDeCree));
    }
    let base = nom_de_dossier(&bobine.nom);
    let racine = sorties.join("bobines");
    let libre = || {
        std::iter::once(base.clone())
            .chain((2..=99).map(|compte| format!("{base} {compte}")))
            .find(|dossier| !existe(&racine.join(dossier)))
            .ok_or_else(|| Probleme::new(Code::BobineAucunDossierPrises))
    };
    libre()?;
    let largeur = faites.len().to_string().len().max(2);
    let debuts = bobine.debuts();
    // Les fichiers de toutes les prises trouvés avant le premier encodé : une prise disparue arrêtait l'export une fois
    // celles d'avant encodées, dans un dossier à moitié rempli.
    let mut demandes = Vec::new();
    for rang in &faites {
        let etiquette = nom_de_plan(debuts[*rang], &bobine.plans[*rang]);
        let mut seule = bobine.clone();
        let mut plan = bobine.plans[*rang].clone();
        plan.a = Some(0.0);
        seule.plans = vec![plan];
        seule.sons.clear();
        let mut demande = assemblage_de(
            &seule,
            &Etiquetees {
                fichiers,
                etiquette: &etiquette,
            },
            filigrane,
        )
        .await?;
        if demande.plans.iter().any(|plan| plan.deja_marque) {
            demande.filigrane = None;
            for plan in &mut demande.plans {
                plan.deja_marque = false;
            }
        }
        demandes.push(demande);
    }
    // Rempli à côté, puis mis à sa place d'un seul renommage : un dossier à moitié rempli n'est jamais montré, et ce
    // qu'un arrêt brutal en laisse part au lancement suivant (`travaux`).
    let travail = racine.join(EN_COURS);
    let ici = travail.join(uuid::Uuid::new_v4().to_string());
    fs::create_dir_all(&ici).map_err(Probleme::interne)?;
    let fait = async {
        let mut ecrits = Vec::new();
        for (rang, demande) in demandes.iter().enumerate() {
            let fichier = format!("{:0largeur$}.mp4", rang + 1);
            ecriture.film(demande, &ici.join(&fichier), annulation).await?;
            ecrits.push(fichier);
        }
        let dossier = libre()?;
        moodix_core::fichiers::renommer_avec_reessai(&ici, &racine.join(&dossier), ESSAIS_RENOMMAGE)
            .map_err(Probleme::interne)?;
        Ok((format!("bobines/{dossier}"), ecrits))
    }
    .await;
    let _ = fs::remove_dir_all(&ici);
    let _ = fs::remove_dir(&travail);
    fait
}

/// L'écriture des fichiers des bobines par FFmpeg, en fond : à la plus basse priorité, trois heures au plus par
/// fichier, ses fichiers de travail dans `travail`.
#[derive(Clone)]
pub struct EcritureFfmpeg {
    pub outil: std::sync::Arc<crate::ffmpeg::Outil>,
    pub travail: PathBuf,
    /// La file de travail : une création qui tient la carte fait écrire le film par libx264 (`carte_prise`).
    pub file: Option<std::sync::Arc<moodix_core::file::File>>,
}

impl EcritureFfmpeg {
    fn travail<'a>(
        &'a self,
        ffmpeg: &'a crate::ffmpeg::Ffmpeg,
        annulation: &'a Annulation,
    ) -> crate::assemblage::Travail<'a> {
        crate::assemblage::Travail {
            ffmpeg,
            travail: &self.travail,
            annulation,
            priorite_basse: true,
            delai: Some(std::time::Duration::from_secs(3 * 60 * 60)),
            processeur_seul: self.file.as_deref().is_some_and(crate::ffmpeg::encodeur::carte_prise),
        }
    }
}

impl Ecriture for EcritureFfmpeg {
    async fn pret(&self) -> Result<(), Probleme> {
        self.outil.obtenir().await.map(|_| ())
    }

    async fn film(&self, demande: &Demande, sortie: &Path, annulation: &Annulation) -> Result<(), Probleme> {
        let ffmpeg = self.outil.obtenir().await?;
        crate::assemblage::assembler(
            demande,
            sortie,
            crate::assemblage::Ecriture::Neuf,
            &self.travail(&ffmpeg, annulation),
            |_, _| {},
        )
        .await
        .map(|_| ())
    }

    async fn son(
        &self,
        chemin: &Path,
        de: f64,
        longueur: f64,
        volume: f64,
        sortie: &Path,
        annulation: &Annulation,
    ) -> Result<(), Probleme> {
        let ffmpeg = self.outil.obtenir().await?;
        crate::assemblage::ecrire_son(chemin, de, longueur, volume, sortie, &self.travail(&ffmpeg, annulation)).await
    }
}
