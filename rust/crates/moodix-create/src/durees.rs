//! L'avancée réelle d'une création, par ses propres étapes (lib/generation-progress.mjs).
//!
//! Un travail passe des étapes nommées : le modèle de chat qui se décharge, chaque étape du moteur (l'encodeur,
//! chaque pas de l'échantillonnage, le décodage…), puis le modèle de chat qui revient. La dernière création réussie
//! du même workflow à la même taille a noté quand chaque étape est arrivée ; une nouvelle lit sa part sur ce fil,
//! avance dans l'étape en cours au pas qu'elle avait la dernière fois, et jamais au-delà de la suivante. Sans création
//! d'avant, les pas de l'échantillonnage (exacts) portent l'essentiel de la barre.
//!
//! Les fils gardés (`Durees`) le sont par l'appelant (une ligne `generation-timing` de la base).

use moodix_core::json::{fini, nombre, nombre_js};
use serde_json::{Map, Value, json};

/// Une étape ne prend jamais plus que cette part de ce qu'elle a pris la dernière fois.
const PLAFOND: f64 = 0.95;
/// Les fils gardés, au plus.
pub const PLUS: usize = 200;

/// Le nom d'une étape d'un événement du moteur (`milestone`) : un texte, ou `{ stage, step }` → « stage#step ».
pub fn etape(valeur: &Value) -> Option<String> {
    if let Some(texte) = valeur.as_str() {
        return Some(texte.to_string());
    }
    let nom = valeur.get("stage")?.as_str()?;
    let pas = valeur.get("step").filter(|pas| moodix_core::json::vrai(Some(pas)));
    Some(match pas {
        Some(pas) => format!("{nom}#{}", ecrit(pas)),
        None => nom.to_string(),
    })
}

/// Une valeur comme `String(valeur)` l'écrit dans un gabarit.
fn ecrit(valeur: &Value) -> String {
    match valeur {
        Value::String(texte) => texte.clone(),
        Value::Number(n) => n.as_f64().map_or_else(|| n.to_string(), nombre_js),
        Value::Null | Value::Bool(_) | Value::Array(_) | Value::Object(_) => valeur.to_string(),
    }
}

/// La clé d'un fil (`timingKey`) : le workflow, son étape, sa taille et le nombre de ses entrées.
pub fn cle(workflow: &str, parametres: &Map<String, Value>, entrees: usize) -> String {
    let taille: Vec<String> = ["width", "height", "frames"]
        .iter()
        .filter_map(|cle| fini(parametres.get(*cle)).map(nombre_js))
        .collect();
    let etape = parametres
        .get("stage")
        .filter(|e| moodix_core::json::vrai(Some(e)))
        .map(ecrit)
        .unwrap_or_default();
    format!("{workflow}|{etape}|{}|refs{entrees}", taille.join("x"))
}

/// Une étape atteinte, à tant de secondes du départ.
#[derive(Debug, Clone, PartialEq)]
pub struct Marque {
    pub nom: String,
    pub a: f64,
}

/// L'état du travail tel que le serveur le dit, pour l'estimation sans fil d'avant.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Moment {
    Verification,
    Dechargement,
    Creation,
    Liberation,
    Relance,
    Fini,
}

/// L'horloge d'une création (`ProgressClock`). `maintenant` : en millisecondes.
pub struct Horloge {
    maintenant: Box<dyn Fn() -> f64 + Send>,
    depart: f64,
    marques: Vec<Marque>,
    plus_haut: f64,
    pas: Option<(f64, f64)>,
    reference: Option<Vec<Marque>>,
}

impl Horloge {
    /// `reference` : le fil de la dernière création réussie, utilisable s'il finit par « done », croissant, et non nul.
    pub fn new(reference: Option<Vec<Marque>>, maintenant: Box<dyn Fn() -> f64 + Send>) -> Self {
        let utilisable = reference.filter(|fil| {
            fil.len() > 1
                && fil.last().is_some_and(|fin| fin.nom == "done" && fin.a > 0.0)
                && fil.windows(2).all(|paire| paire[1].a >= paire[0].a)
        });
        let depart = maintenant();
        Horloge {
            maintenant,
            depart,
            marques: Vec::new(),
            plus_haut: 0.0,
            pas: None,
            reference: utilisable,
        }
    }

    fn ecoule(&self) -> f64 {
        ((self.maintenant)() - self.depart) / 1000.0
    }

    /// Une étape atteinte (`mark`) ; `pas` et `total` : ceux de l'échantillonnage quand l'événement les dit.
    pub fn marquer(&mut self, nom: &str, pas: Option<f64>, total: Option<f64>) {
        if nom.is_empty() || self.marques.last().is_some_and(|derniere| derniere.nom == nom) {
            return;
        }
        if let Some(total) = total.filter(|t| t.fract() == 0.0 && *t > 0.0) {
            self.pas = Some((pas.unwrap_or(0.0), total));
        }
        let a = self.ecoule();
        self.marques.push(Marque {
            nom: nom.to_string(),
            a,
        });
    }

    /// Le fil de cette création, fermé par « done », pour la suivante (`timeline`).
    pub fn fil(&self) -> Vec<Marque> {
        let mut fil = self.marques.clone();
        fil.push(Marque {
            nom: "done".into(),
            a: self.ecoule(),
        });
        fil
    }

    /// La part faite (`fraction`) : jamais en arrière, jamais finie avant de l'être.
    pub fn part(&mut self, moment: Moment) -> f64 {
        if moment == Moment::Fini {
            return 1.0;
        }
        let valeur = match &self.reference {
            Some(_) => self.suivre().unwrap_or_else(|| self.estimer(moment)),
            None => self.estimer(moment),
        };
        self.plus_haut = valeur.max(self.plus_haut).min(0.99);
        self.plus_haut
    }

    fn suivre(&self) -> Option<f64> {
        let reference = self.reference.as_ref()?;
        let Some(courante) = self.marques.last() else {
            return Some(0.0);
        };
        // Les étapes se suivent dans l'ordre : les noms répétés (un par pas) s'alignent.
        let mut curseur: Option<usize> = None;
        for marque in &self.marques {
            let depuis = curseur.map_or(0, |c| c + 1);
            let trouve = reference.iter().skip(depuis).position(|r| r.nom == marque.nom)? + depuis;
            curseur = Some(trouve);
        }
        let curseur = curseur?;
        let total = reference.last()?.a;
        let debut = reference[curseur].a;
        let fin = reference.get(curseur + 1).map_or(total, |r| r.a);
        let ecoule = self.ecoule() - courante.a;
        Some((debut + ecoule.max(0.0).min((fin - debut) * PLAFOND)) / total)
    }

    fn estimer(&self, moment: Moment) -> f64 {
        if matches!(moment, Moment::Verification | Moment::Dechargement) || self.marques.is_empty() {
            return 0.03;
        }
        if moment == Moment::Liberation {
            return 0.95;
        }
        if moment == Moment::Relance {
            return 0.97;
        }
        let moteur: Vec<&Marque> = self
            .marques
            .iter()
            .filter(|m| m.nom != "unloading" && m.nom != "generating")
            .collect();
        let est_un_pas = |m: &&Marque| {
            m.nom
                .rsplit_once('#')
                .is_some_and(|(_, n)| !n.is_empty() && n.bytes().all(|o| o.is_ascii_digit()))
        };
        let Some(dernier) = moteur.iter().rposition(est_un_pas) else {
            return 0.05 + 0.2 * (1.0 - 0.5_f64.powi(moteur.len() as i32));
        };
        let (pas, total) = self.pas.unwrap_or((0.0, 1.0));
        if pas < total || dernier == moteur.len() - 1 {
            return 0.25 + 0.6 * (pas / total).min(1.0);
        }
        0.85 + 0.1 * (1.0 - 0.5_f64.powi((moteur.len() - 1 - dernier) as i32))
    }
}

/// Le temps d'un fil, du départ à sa fin (« done »), ou rien s'il n'a pas fini.
fn fini_a(fil: Option<&Value>) -> Option<f64> {
    let fin = fil?.as_array()?.last()?;
    let a = fin.get("at").and_then(Value::as_f64)?;
    (fin.get("mark").and_then(Value::as_str) == Some("done") && a > 0.0).then_some(a)
}

/// Les derniers fils réussis, par workflow et par taille (`ProgressHistory`).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Durees {
    fils: Map<String, Value>,
}

/// Ce qu'une création prendra ici, d'après celles d'avant.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Attendue {
    pub secondes: f64,
    /// La même création (même taille, même longueur) ; sinon la plus proche, ramenée à ce qui est demandé.
    pub exacte: bool,
}

/// Ce qu'un workflow a pris ici, une ligne par taille et longueur.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Faite {
    pub points: i64,
    pub images: i64,
    pub secondes: f64,
}

impl Durees {
    /// Les fils de la valeur gardée (`{ schemaVersion, timelines }`), aucun si elle ne se lit pas.
    pub fn lire(garde: Option<&Value>) -> Self {
        Durees {
            fils: garde
                .and_then(|garde| garde.get("timelines"))
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default(),
        }
    }

    /// Ce qui se garde.
    pub fn en_valeur(&self) -> Value {
        json!({ "schemaVersion": 1, "timelines": self.fils })
    }

    /// Le fil de la dernière création de cette clé (`reference`).
    pub fn reference(&self, cle: &str) -> Option<Vec<Marque>> {
        let fil = self.fils.get(cle)?.as_array()?;
        Some(
            fil.iter()
                .map(|marque| Marque {
                    nom: marque
                        .get("mark")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string(),
                    a: marque.get("at").and_then(Value::as_f64).unwrap_or(f64::NAN),
                })
                .collect(),
        )
    }

    /// Combien de temps une création prendra (`expected`) : la même ici, exactement ; sinon la plus proche faite par
    /// ce workflow dans cette étape (à cette taille d'abord, avec autant d'entrées d'abord), ramenée à ce qui est
    /// demandé en proportion des images à faire ; sinon rien : jamais fait ici.
    pub fn attendue(&self, workflow: &str, parametres: &Map<String, Value>, entrees: usize) -> Option<Attendue> {
        if let Some(secondes) = fini_a(self.fils.get(&cle(workflow, parametres, entrees))) {
            return Some(Attendue { secondes, exacte: true });
        }
        let (largeur, hauteur, images) = (
            fini(parametres.get("width"))?,
            fini(parametres.get("height"))?,
            fini(parametres.get("frames"))?,
        );
        let etape = parametres
            .get("stage")
            .filter(|e| moodix_core::json::vrai(Some(e)))
            .map(ecrit)
            .unwrap_or_default();
        let debut = format!("{workflow}|{etape}|");
        let demande = largeur * hauteur * images;
        let mut meilleure: Option<([f64; 3], f64, f64)> = None;
        for (cle_fil, fil) in &self.fils {
            let Some(reste) = cle_fil.strip_prefix(&debut) else {
                continue;
            };
            let (taille, sorte) = reste.split_once('|').unwrap_or((reste, ""));
            let cotes: Vec<f64> = taille
                .split('x')
                .map(|n| n.parse::<f64>().unwrap_or(f64::NAN))
                .collect();
            let (l, h, f) = (
                cotes.first().copied().unwrap_or(f64::NAN),
                cotes.get(1).copied().unwrap_or(f64::NAN),
                cotes.get(2).copied().unwrap_or(f64::NAN),
            );
            let faite = l * h * f;
            let Some(secondes) = fini_a(Some(fil)) else {
                continue;
            };
            // NaN (une taille illisible) n'est pas plus grand que 0 : écarté aussi.
            if faite.partial_cmp(&0.0) != Some(std::cmp::Ordering::Greater) {
                continue;
            }
            let rang = [
                if l == largeur && h == hauteur { 0.0 } else { 1.0 },
                if sorte == format!("refs{entrees}") { 0.0 } else { 1.0 },
                (faite - demande).abs(),
            ];
            let plus_proche = match &meilleure {
                None => true,
                Some((sien, _, _)) => rang.iter().zip(sien).find(|(a, b)| a != b).is_some_and(|(a, b)| a < b),
            };
            if plus_proche {
                meilleure = Some((rang, faite, secondes));
            }
        }
        let (_, faite, secondes) = meilleure?;
        Some(Attendue {
            secondes: (secondes * demande / faite * 10.0).round() / 10.0,
            exacte: false,
        })
    }

    /// Ce qu'un workflow a pris ici (`made`) : une ligne par taille et longueur (la dernière fois chacune), du plus
    /// petit au plus grand ; rien quand il n'a rien fait ici.
    pub fn faites(&self, workflow: &str) -> Vec<Faite> {
        let debut = format!("{workflow}|");
        let mut lignes: Vec<(String, Faite)> = Vec::new();
        for (cle_fil, fil) in &self.fils {
            let Some(reste) = cle_fil.strip_prefix(&debut) else {
                continue;
            };
            let taille = reste.split('|').nth(1).unwrap_or_default();
            let cotes: Vec<Option<i64>> = taille
                .split('x')
                .map(|n| {
                    n.parse::<f64>()
                        .ok()
                        .filter(|v| v.fract() == 0.0 && *v > 0.0)
                        .map(|v| v as i64)
                })
                .collect();
            let (Some(Some(l)), Some(Some(h)), Some(Some(f)), Some(secondes)) =
                (cotes.first(), cotes.get(1), cotes.get(2), fini_a(Some(fil)))
            else {
                continue;
            };
            let faite = Faite {
                points: l * h,
                images: *f,
                secondes,
            };
            match lignes.iter_mut().find(|(sienne, _)| sienne == taille) {
                Some(ligne) => ligne.1 = faite,
                None => lignes.push((taille.to_string(), faite)),
            }
        }
        let mut faites: Vec<Faite> = lignes.into_iter().map(|(_, faite)| faite).collect();
        faites.sort_by(|a, b| {
            a.points
                .cmp(&b.points)
                .then(a.images.cmp(&b.images))
                .then(a.secondes.total_cmp(&b.secondes))
        });
        faites
    }

    /// Garde le fil d'une création réussie (`save`), à la fin ; les plus anciens partent au-delà de `PLUS`.
    pub fn garder(&mut self, cle: &str, fil: &[Marque]) {
        self.fils.shift_remove(cle);
        let fil: Vec<Value> = fil
            .iter()
            .map(|marque| json!({ "mark": marque.nom, "at": nombre((marque.a * 100.0).round() / 100.0) }))
            .collect();
        self.fils.insert(cle.to_string(), Value::Array(fil));
        while self.fils.len() > PLUS {
            let Some(vieille) = self.fils.keys().next().cloned() else {
                break;
            };
            self.fils.shift_remove(&vieille);
        }
    }
}

#[cfg(test)]
mod essais {
    use std::sync::{Arc, Mutex};

    use super::*;

    fn horloge(reference: Option<Vec<Marque>>) -> (Horloge, Arc<Mutex<f64>>) {
        let temps = Arc::new(Mutex::new(0.0));
        let lu = temps.clone();
        (Horloge::new(reference, Box::new(move || *lu.lock().unwrap())), temps)
    }

    fn m(nom: &str, a: f64) -> Marque {
        Marque { nom: nom.into(), a }
    }

    #[test]
    fn les_evenements_du_moteur_deviennent_des_etapes() {
        assert_eq!(etape(&json!("loading")).as_deref(), Some("loading"));
        assert_eq!(
            etape(&json!({ "stage": "sampling", "step": 3 })).as_deref(),
            Some("sampling#3")
        );
        assert_eq!(etape(&json!({ "stage": "decoding" })).as_deref(), Some("decoding"));
        assert_eq!(etape(&json!({ "step": 3 })), None);
        let parametres = json!({ "width": 1344, "height": 768, "frames": 121, "stage": "draft" });
        assert_eq!(
            cle("ltx", parametres.as_object().unwrap(), 1),
            "ltx|draft|1344x768x121|refs1"
        );
        assert_eq!(
            cle("krea", json!({ "width": 512 }).as_object().unwrap(), 0),
            "krea||512|refs0"
        );
    }

    #[test]
    fn une_creation_d_avant_donne_le_pas_par_ses_vraies_etapes() {
        let reference = vec![
            m("loading", 0.0),
            m("sampling#1", 10.0),
            m("sampling#2", 20.0),
            m("done", 40.0),
        ];
        let (mut horloge, temps) = horloge(Some(reference));
        horloge.marquer("loading", None, None);
        *temps.lock().unwrap() = 5_000.0;
        assert!((horloge.part(Moment::Creation) - 0.125).abs() < 1e-9);
        horloge.marquer("sampling#1", Some(1.0), Some(2.0));
        *temps.lock().unwrap() = 30_000.0;
        // Jamais au-delà de 95 % de l'étape en cours.
        assert!((horloge.part(Moment::Creation) - (10.0 + 9.5) / 40.0).abs() < 1e-9);
        // Jamais en arrière, jamais fini avant de l'être.
        *temps.lock().unwrap() = 0.0;
        assert!((horloge.part(Moment::Creation) - (10.0 + 9.5) / 40.0).abs() < 1e-9);
        assert_eq!(horloge.part(Moment::Fini), 1.0);
    }

    #[test]
    fn sans_creation_d_avant_les_pas_portent_la_barre() {
        let (mut horloge, _) = horloge(None);
        assert_eq!(horloge.part(Moment::Dechargement), 0.03);
        horloge.marquer("loading", None, None);
        assert!((horloge.part(Moment::Creation) - 0.15).abs() < 1e-9);
        horloge.marquer("sampling#1", Some(1.0), Some(4.0));
        assert!((horloge.part(Moment::Creation) - 0.4).abs() < 1e-9);
        assert_eq!(horloge.part(Moment::Liberation), 0.95);
        assert_eq!(horloge.part(Moment::Relance), 0.97);
        let fil = horloge.fil();
        assert_eq!(fil.last().map(|f| f.nom.as_str()), Some("done"));
    }

    #[test]
    fn les_durees_gardent_le_dernier_fil_et_disent_ce_que_prendra_une_creation() {
        let mut durees = Durees::default();
        let parametres = json!({ "width": 1344, "height": 768, "frames": 121 });
        let parametres = parametres.as_object().unwrap();
        durees.garder(&cle("ltx", parametres, 0), &[m("loading", 0.123), m("done", 40.004)]);
        assert_eq!(
            durees.attendue("ltx", parametres, 0),
            Some(Attendue {
                secondes: 40.0,
                exacte: true
            })
        );
        // La plus proche, ramenée aux images à faire.
        let moitie = json!({ "width": 1344, "height": 768, "frames": 61 });
        let attendue = durees.attendue("ltx", moitie.as_object().unwrap(), 0).unwrap();
        assert!(!attendue.exacte);
        assert_eq!(attendue.secondes, (40.0 * 61.0 / 121.0 * 10.0_f64).round() / 10.0);
        assert_eq!(durees.attendue("krea", moitie.as_object().unwrap(), 0), None);
        assert_eq!(
            durees.faites("ltx"),
            vec![Faite {
                points: 1344 * 768,
                images: 121,
                secondes: 40.0
            }]
        );
        assert_eq!(
            durees.en_valeur()["timelines"]["ltx||1344x768x121|refs0"][0]["at"],
            0.12
        );
        for rang in 0..PLUS {
            durees.garder(&format!("w{rang}"), &[m("done", 1.0)]);
        }
        assert_eq!(durees.en_valeur()["timelines"].as_object().unwrap().len(), PLUS);
        assert!(
            Durees::lire(Some(&durees.en_valeur()))
                .reference("ltx||1344x768x121|refs0")
                .is_none()
        );
    }
}
