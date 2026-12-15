//! Une bobine telle que les médias la lisent : le JSON que la page écrit et que le store garde tel quel
//! (lib/montages.mjs, public/montage-model.mjs), lu ici sans dépendre du store. Ce qu'il faut pour en faire un film :
//! ses plans à leur instant, ses noms, et l'assemblage à demander (`assemblage::Demande`).
//!
//! - `export` : les fichiers qu'une bobine garde d'elle-même dans le dossier des sorties (lib/reel-export.mjs
//!   `exportReel`), et « Un fichier par prise » (lib/montage-export.mjs `exportTakes`).
//! - `travaux` : qui les fait, une bobine à la fois, en fond, jamais pendant une création (`ReelExports`).

pub mod export;
pub mod travaux;

use std::future::Future;
use std::path::PathBuf;

use moodix_core::{Code, Probleme};
use serde_json::{Value, json};

use crate::assemblage::{Cadre, Demande, Filigrane, GenrePlan, PlanDemande, SonDemande};

/// Ce qu'une prise de la bobine montre : une prise du projet, ou un son apporté de l'ordinateur.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Source {
    Prise {
        conversation: String,
        creation: String,
        sortie: u64,
    },
    /// `<id>.wav` des sons apportés du projet (`sons`).
    Importe { fichier: String },
}

impl Source {
    /// La source telle que le JSON d'une bobine la dit, s'il en a une.
    pub fn depuis(valeur: Option<&Value>) -> Option<Source> {
        let valeur = valeur?;
        if let Some(fichier) = valeur.get("file").and_then(Value::as_str) {
            return Some(Source::Importe {
                fichier: fichier.to_owned(),
            });
        }
        Some(Source::Prise {
            conversation: valeur.get("conversationId")?.as_str()?.to_owned(),
            creation: valeur.get("runId")?.as_str()?.to_owned(),
            sortie: valeur.get("output").and_then(Value::as_u64).unwrap_or(0),
        })
    }

    /// Ce que l'empreinte d'un fichier en garde (lib/reel-export.mjs `sourceOf`), clés dans leur ordre.
    pub fn empreinte(&self) -> Value {
        match self {
            Source::Prise {
                conversation,
                creation,
                sortie,
            } => json!({ "conversationId": conversation, "runId": creation, "output": sortie }),
            Source::Importe { fichier } => json!({ "file": fichier }),
        }
    }

    pub fn est_une_prise(&self) -> bool {
        matches!(self, Source::Prise { .. })
    }
}

/// Un plan de la bobine.
#[derive(Debug, Clone)]
pub struct Plan {
    pub id: String,
    /// Une prise encore à créer : pas de fichier.
    pub a_faire: bool,
    pub genre: GenrePlan,
    pub source: Option<Source>,
    /// Son instant gardé (une bobine d'avant n'en avait pas).
    pub a: Option<f64>,
    /// `from`, `to`, `frame` et `volume` tels que le JSON les dit (repris tels quels dans les empreintes).
    pub json: Value,
    pub de: f64,
    pub jusqua: f64,
    pub cadre: Cadre,
    pub volume: f64,
}

/// Un son posé sur la bobine.
#[derive(Debug, Clone)]
pub struct Son {
    pub id: String,
    pub source: Option<Source>,
    pub a: f64,
    pub de: f64,
    pub jusqua: f64,
    pub volume: f64,
    pub json: Value,
}

/// Une bobine.
#[derive(Debug, Clone)]
pub struct Bobine {
    pub id: String,
    pub nom: String,
    pub largeur: u32,
    pub hauteur: u32,
    pub cadence: u32,
    pub plans: Vec<Plan>,
    pub sons: Vec<Son>,
}

fn nombre(valeur: &Value, cle: &str) -> f64 {
    valeur.get(cle).and_then(Value::as_f64).unwrap_or(0.0)
}

impl Bobine {
    /// La bobine du JSON gardé (déjà vérifiée par le store) ; rien s'il n'en est pas une.
    pub fn depuis(valeur: &Value) -> Option<Bobine> {
        let entier = |cle| {
            valeur
                .get(cle)
                .and_then(Value::as_u64)
                .and_then(|n| u32::try_from(n).ok())
        };
        let liste = |cle| valeur.get(cle).and_then(Value::as_array).cloned().unwrap_or_default();
        Some(Bobine {
            id: valeur.get("id")?.as_str()?.to_owned(),
            nom: valeur
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned(),
            largeur: entier("width")?,
            hauteur: entier("height")?,
            cadence: entier("fps")?,
            plans: liste("plans")
                .iter()
                .map(|plan| Plan {
                    id: plan.get("id").and_then(Value::as_str).unwrap_or_default().to_owned(),
                    a_faire: plan
                        .get("todo")
                        .is_some_and(|todo| !todo.is_null() && todo != &Value::Bool(false)),
                    genre: if plan.get("kind").and_then(Value::as_str) == Some("image") {
                        GenrePlan::Image
                    } else {
                        GenrePlan::Video
                    },
                    source: Source::depuis(plan.get("source")),
                    a: plan.get("at").and_then(Value::as_f64).filter(|a| a.is_finite()),
                    de: nombre(plan, "from"),
                    jusqua: nombre(plan, "to"),
                    cadre: if plan.get("frame").and_then(Value::as_str) == Some("fill") {
                        Cadre::Remplit
                    } else {
                        Cadre::Ajuste
                    },
                    volume: plan.get("volume").and_then(Value::as_f64).unwrap_or(1.0),
                    json: plan.clone(),
                })
                .collect(),
            sons: liste("sounds")
                .iter()
                .map(|son| Son {
                    id: son.get("id").and_then(Value::as_str).unwrap_or_default().to_owned(),
                    source: Source::depuis(son.get("source")),
                    a: nombre(son, "at"),
                    de: nombre(son, "from"),
                    jusqua: nombre(son, "to"),
                    volume: son.get("volume").and_then(Value::as_f64).unwrap_or(1.0),
                    json: son.clone(),
                })
                .collect(),
        })
    }

    /// L'instant de chaque plan, dans l'ordre de la liste : aucun sur celui d'avant (ce qui chevauche est poussé
    /// plus tard), un plan sans instant à la suite (public/montage-model.mjs `placed`, `planStarts`).
    pub fn debuts(&self) -> Vec<f64> {
        let mut fin = 0.0;
        self.plans
            .iter()
            .map(|plan| {
                let a = milli(plan.a.unwrap_or(fin).max(fin));
                fin = milli(a + plan.jusqua - plan.de);
                a
            })
            .collect()
    }

    /// Combien de secondes dure le film : jusqu'à la fin de son dernier plan (un son ne l'allonge jamais).
    pub fn secondes(&self) -> f64 {
        match (self.debuts().last(), self.plans.last()) {
            (Some(debut), Some(plan)) => milli(debut + plan.jusqua - plan.de),
            _ => 0.0,
        }
    }
}

/// Arrondi à la milliseconde, comme la page (`Math.round(x * 1000) / 1000`).
pub fn milli(valeur: f64) -> f64 {
    (valeur * 1000.0 + 0.5).floor() / 1000.0
}

/// « 06.04 », « 1:02.50 » : les instants de la page (public/montage-model.mjs `mono`).
pub fn mono(secondes: f64) -> String {
    let valeur = ((secondes * 100.0 + 0.5).floor() / 100.0).max(0.0);
    if valeur < 60.0 {
        return format!("{valeur:05.2}");
    }
    let minutes = (valeur / 60.0).floor();
    format!("{}:{:05.2}", minutes as u64, valeur - minutes * 60.0)
}

/// Un plan nommé comme la page le nomme, par ses instants : « Prise de 00.05 à 00.10 ».
pub fn nom_de_plan(debut: f64, plan: &Plan) -> String {
    format!("Prise de {} à {}", mono(debut), mono(debut + plan.jusqua - plan.de))
}

/// Le nom d'un dossier fait du nom d'une bobine : rien de ce qu'un dossier de Windows refuse, « Bobine » quand rien
/// ne reste (public/montage-model.mjs `folderName`).
pub fn nom_de_dossier(nom: &str) -> String {
    let mut propre = String::new();
    let mut espace = false;
    for lettre in nom.chars() {
        let remplacee = matches!(
            lettre,
            '\x00'..='\x1f' | '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'
        ) || lettre.is_whitespace();
        if remplacee {
            espace = true;
        } else {
            if espace && !propre.is_empty() {
                propre.push(' ');
            }
            espace = false;
            propre.push(lettre);
        }
    }
    // JavaScript coupe à 60 unités UTF-16.
    let mut coupe = String::new();
    let mut unites = 0;
    for lettre in propre.chars() {
        unites += lettre.len_utf16();
        if unites > 60 {
            break;
        }
        coupe.push(lettre);
    }
    let mut propre = coupe.trim_end_matches(['.', ' ']).to_owned();
    let tete = propre.split('.').next().unwrap_or_default().to_lowercase();
    let reserve = matches!(tete.as_str(), "con" | "prn" | "aux" | "nul")
        || ((tete.starts_with("com") || tete.starts_with("lpt"))
            && tete.len() == 4
            && tete.chars().nth(3).is_some_and(|chiffre| chiffre.is_ascii_digit()));
    if reserve {
        propre = format!("Bobine {propre}");
    }
    if propre.is_empty() { "Bobine".to_owned() } else { propre }
}

/// Ce qui trouve le fichier d'une source : le fichier d'une prise du projet (et s'il porte un filigrane : un film
/// exporté avec un), ou celui d'un son apporté ; un refus dit avec l'étiquette du plan.
pub trait Fichiers: Send + Sync {
    fn fichier(
        &self,
        source: &Source,
        etiquette: &str,
    ) -> impl Future<Output = Result<(PathBuf, bool), Probleme>> + Send;
}

/// Ce que l'assemblage de `bobine` doit être (lib/montages.mjs `assemblyOf`) : chaque plan avec son fichier, à son
/// instant ; un son qui commence après la fin du film, ou encore à créer, laissé de côté. Un plan qui porte déjà un
/// filigrane le dit quand le film en a un.
pub async fn assemblage_de(
    bobine: &Bobine,
    fichiers: &impl Fichiers,
    filigrane: Option<Filigrane>,
) -> Result<Demande, Probleme> {
    if bobine.plans.is_empty() {
        return Err(Probleme::new(Code::BobineSansPrise));
    }
    let a_faire = bobine.plans.iter().filter(|plan| plan.a_faire).count();
    if a_faire > 0 {
        return Err(Probleme::new(if a_faire > 1 {
            Code::BobinePrisesACreer
        } else {
            Code::BobinePriseACreer
        })
        .avec("nombre", a_faire));
    }
    let debuts = bobine.debuts();
    let total = bobine.secondes();
    let mut plans = Vec::new();
    for (plan, debut) in bobine.plans.iter().zip(&debuts) {
        let etiquette = nom_de_plan(*debut, plan);
        let Some(source) = &plan.source else {
            return Err(Probleme::new(Code::BobinePriseDisparue).avec("etiquette", etiquette));
        };
        let (chemin, marque) = fichiers.fichier(source, &etiquette).await?;
        plans.push(PlanDemande {
            chemin,
            a: Some(*debut),
            genre: plan.genre,
            de: plan.de,
            jusqua: plan.jusqua,
            cadre: plan.cadre,
            volume: plan.volume,
            deja_marque: marque && filigrane.is_some(),
        });
    }
    let mut sons = Vec::new();
    for (rang, son) in bobine.sons.iter().enumerate() {
        let Some(source) = &son.source else { continue };
        if son.a >= total {
            continue;
        }
        let (chemin, _) = fichiers.fichier(source, &format!("Son {}", rang + 1)).await?;
        sons.push(SonDemande {
            chemin,
            a: son.a,
            de: son.de,
            jusqua: son.jusqua,
            volume: son.volume,
        });
    }
    Ok(Demande {
        largeur: bobine.largeur,
        hauteur: bobine.hauteur,
        cadence: bobine.cadence,
        plans,
        sons,
        filigrane,
    })
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_instants_et_les_noms_comme_la_page() {
        assert_eq!(mono(6.04), "06.04");
        assert_eq!(mono(0.0), "00.00");
        assert_eq!(mono(62.5), "1:02.50");
        assert_eq!(mono(119.999), "2:00.00");
        let bobine = Bobine::depuis(&json!({
            "id": "b", "name": "x", "width": 1280, "height": 720, "fps": 24,
            "plans": [
                { "id": "p1", "kind": "video", "from": 1, "to": 5, "at": 0.5 },
                { "id": "p2", "kind": "video", "from": 0, "to": 2, "at": 3 },
                { "id": "p3", "kind": "image", "from": 0, "to": 3 }
            ],
            "sounds": []
        }))
        .unwrap();
        // Le deuxième chevauchait le premier (qui finit à 4,5 s) : poussé ; le troisième suit.
        assert_eq!(bobine.debuts(), [0.5, 4.5, 6.5]);
        assert_eq!(bobine.secondes(), 9.5);
        assert_eq!(nom_de_plan(4.5, &bobine.plans[1]), "Prise de 04.50 à 06.50");
    }

    #[test]
    fn un_nom_de_dossier_que_windows_prend() {
        assert_eq!(nom_de_dossier("  Le renard   en hiver  "), "Le renard en hiver");
        assert_eq!(nom_de_dossier("a/b:c?"), "a b c");
        assert_eq!(nom_de_dossier("Fin..."), "Fin");
        assert_eq!(nom_de_dossier("con"), "Bobine con");
        assert_eq!(nom_de_dossier("COM1.txt"), "Bobine COM1.txt");
        assert_eq!(nom_de_dossier("console"), "console");
        assert_eq!(nom_de_dossier("???"), "Bobine");
        assert_eq!(nom_de_dossier(&"é".repeat(80)).chars().count(), 60);
    }
}
