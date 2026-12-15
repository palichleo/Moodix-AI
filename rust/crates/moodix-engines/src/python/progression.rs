//! La progression réelle d'une création, d'après ses propres étapes (lib/generation-progress.mjs), et les aperçus
//! que le moteur envoie en chemin (lib/generation-service.mjs `nativeProgress`).
//!
//! Une création passe des étapes nommées : le modèle de chat déchargé, chaque étape du moteur (l'encodeur chargé,
//! l'encodage, chaque pas d'échantillonnage, le décodage…), puis le modèle de chat rechargé. La dernière création
//! réussie du même modèle à la même taille a gardé quand chaque étape est arrivée ; une nouvelle lit sa part sur
//! cette chronologie, avance dans l'étape en cours au pas de la dernière fois, jamais au-delà de la suivante. Sans
//! création d'avant, les pas d'échantillonnage (exacts) portent l'essentiel de la barre.

use std::io;
use std::path::PathBuf;
use std::time::Instant;

use base64::Engine;
use moodix_core::fichiers::ecrire_entier;
use serde_json::{Map, Value, json};
use tokio::sync::Mutex;

/// La part d'une étape que la barre parcourt au plus en attendant la suivante.
const PLAFOND_ETAPE: f64 = 0.95;
/// Les chronologies gardées au plus.
const GARDEES: usize = 200;
/// Le plus gros aperçu accepté, une fois décodé.
pub const APERCU_MAX: usize = 2 * 1024 * 1024;

/// Ce que le moteur dit en chemin.
#[derive(Debug, Clone, PartialEq)]
pub enum Progression {
    /// Une étape, un pas, telle que le moteur la dit.
    Etape(Value),
    /// L'image en cours : un JPEG.
    Apercu { octets: Vec<u8>, mime: &'static str },
}

/// Ce que le moteur dit en chemin, lu : un aperçu doit être un vrai JPEG d'une taille raisonnable, sinon il est
/// laissé (`None`) ; le reste passe tel quel.
pub fn lire_progression(donnees: Value) -> Option<Progression> {
    let Some(apercu) = donnees.as_object().and_then(|objet| objet.get("preview")) else {
        return Some(Progression::Etape(donnees));
    };
    let texte = apercu.get("data").and_then(Value::as_str)?;
    if apercu.get("mime").and_then(Value::as_str) != Some("image/jpeg") || texte.len() > APERCU_MAX / 3 * 4 {
        return None;
    }
    let octets = base64::engine::general_purpose::STANDARD.decode(texte).ok()?;
    if octets.len() < 4 || octets[..3] != [0xff, 0xd8, 0xff] {
        return None;
    }
    Some(Progression::Apercu {
        octets,
        mime: "image/jpeg",
    })
}

/// Un nombre comme JavaScript l'écrit (`String(5)` = « 5 »).
fn nombre(valeur: f64) -> String {
    if valeur.fract() == 0.0 && valeur.abs() < 1e15 {
        format!("{}", valeur as i64)
    } else {
        valeur.to_string()
    }
}

/// Le nom d'une étape : « étape#pas » pour un pas, l'étape seule sinon ; rien pour ce qui n'en est pas une.
pub fn jalon(valeur: &Value) -> Option<String> {
    match valeur {
        Value::String(texte) => Some(texte.clone()),
        Value::Object(objet) => {
            let etape = objet.get("stage")?.as_str()?;
            let pas = match objet.get("step") {
                Some(Value::Number(pas)) => pas.as_f64().filter(|pas| *pas != 0.0).map(nombre),
                Some(Value::String(pas)) if !pas.is_empty() => Some(pas.clone()),
                Some(Value::Bool(true)) => Some("true".to_owned()),
                Some(Value::Array(_) | Value::Object(_)) => Some(objet.get("step")?.to_string()),
                Some(Value::Null | Value::Bool(false) | Value::String(_)) | None => None,
            };
            Some(match pas {
                Some(pas) => format!("{etape}#{pas}"),
                None => etape.to_owned(),
            })
        }
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::Array(_) => None,
    }
}

/// Ce qui situe une création pour comparer son temps : sa taille, sa longueur, la version de son modèle.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Mesure {
    pub largeur: Option<f64>,
    pub hauteur: Option<f64>,
    pub images: Option<f64>,
    /// La version du modèle (`stage` : « draft », « final »).
    pub etape: String,
}

/// La clé d'une chronologie : `modèle|version|LxHxN|refsR`.
pub fn cle(modele: &str, mesure: &Mesure, references: u32) -> String {
    let taille = [mesure.largeur, mesure.hauteur, mesure.images]
        .into_iter()
        .flatten()
        .filter(|valeur| valeur.is_finite())
        .map(nombre)
        .collect::<Vec<_>>()
        .join("x");
    format!("{modele}|{}|{taille}|refs{references}", mesure.etape)
}

/// Où en est la création, pour la barre.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Phase {
    Verification,
    Dechargement,
    Generation,
    Liberation,
    Relance,
    Fini,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Jalon {
    pub nom: String,
    /// Secondes depuis le départ.
    pub a: f64,
}

/// L'horloge d'une création : ses étapes et leur temps, et la part de la barre.
pub struct Horloge {
    maintenant: Box<dyn Fn() -> f64 + Send + Sync>,
    debut: f64,
    jalons: Vec<Jalon>,
    plus_haut: f64,
    pas: Option<(f64, f64)>,
    reference: Option<Vec<Jalon>>,
}

impl Horloge {
    /// `reference` : la chronologie de la dernière création semblable, si elle est utilisable.
    pub fn new(reference: Option<Vec<Jalon>>) -> Self {
        let depart = Instant::now();
        Horloge::avec_temps(reference, move || depart.elapsed().as_secs_f64() * 1000.0)
    }

    /// Avec une horloge donnée (en millisecondes), pour les essais.
    pub fn avec_temps(reference: Option<Vec<Jalon>>, maintenant: impl Fn() -> f64 + Send + Sync + 'static) -> Self {
        // Une référence utilisable finit sur « done », en temps croissants.
        let utilisable = reference.filter(|reference| {
            reference.len() > 1
                && reference.last().is_some_and(|fin| fin.nom == "done" && fin.a > 0.0)
                && reference.windows(2).all(|deux| deux[1].a >= deux[0].a)
        });
        let debut = maintenant();
        Horloge {
            maintenant: Box::new(maintenant),
            debut,
            jalons: Vec::new(),
            plus_haut: 0.0,
            pas: None,
            reference: utilisable,
        }
    }

    fn ecoule(&self) -> f64 {
        ((self.maintenant)() - self.debut) / 1000.0
    }

    /// Une étape atteinte ; `donnees` : ce que le moteur en dit (`step`, `total` d'un pas).
    pub fn marquer(&mut self, nom: &str, donnees: &Value) {
        if nom.is_empty() || self.jalons.last().is_some_and(|dernier| dernier.nom == nom) {
            return;
        }
        let total = donnees.get("total").and_then(Value::as_f64);
        if let Some(total) = total.filter(|total| total.fract() == 0.0 && *total > 0.0) {
            let pas = donnees.get("step").and_then(Value::as_f64).unwrap_or(0.0);
            self.pas = Some((pas, total));
        }
        let a = self.ecoule();
        self.jalons.push(Jalon { nom: nom.to_owned(), a });
    }

    /// Le temps de chaque étape, fermé par « done », pour la création suivante.
    pub fn chronologie(&self) -> Vec<Jalon> {
        let mut chronologie = self.jalons.clone();
        chronologie.push(Jalon {
            nom: "done".into(),
            a: self.ecoule(),
        });
        chronologie
    }

    /// La part faite, de 0 à 0,99 (1 une fois finie) : jamais en arrière, jamais finie avant la fin.
    pub fn part(&mut self, phase: Phase) -> f64 {
        if phase == Phase::Fini {
            return 1.0;
        }
        let valeur = match self.reference {
            Some(_) => self.suivre_reference(),
            None => Some(self.estimer(phase)),
        }
        .unwrap_or_else(|| self.estimer(phase));
        self.plus_haut = self.plus_haut.max(valeur).min(0.99);
        self.plus_haut
    }

    fn suivre_reference(&self) -> Option<f64> {
        let reference = self.reference.as_ref()?;
        let courant = self.jalons.last()?;
        // Les étapes sont prises dans l'ordre : les noms répétés (un par pas) s'alignent.
        let mut curseur: Option<usize> = None;
        for jalon in &self.jalons {
            let depuis = curseur.map_or(0, |curseur| curseur + 1);
            let trouve = reference[depuis.min(reference.len())..]
                .iter()
                .position(|entree| entree.nom == jalon.nom)?;
            curseur = Some(depuis + trouve);
        }
        let curseur = curseur?;
        let total = reference.last()?.a;
        let debut = reference[curseur].a;
        let fin = reference.get(curseur + 1).map_or(total, |suivant| suivant.a);
        let ecoule = self.ecoule() - courant.a;
        Some((debut + ecoule.max(0.0).min((fin - debut) * PLAFOND_ETAPE)) / total)
    }

    fn estimer(&self, phase: Phase) -> f64 {
        match phase {
            Phase::Verification | Phase::Dechargement => return 0.03,
            Phase::Liberation => return 0.95,
            Phase::Relance => return 0.97,
            Phase::Generation | Phase::Fini => {}
        }
        if self.jalons.is_empty() {
            return 0.03;
        }
        let moteur: Vec<&Jalon> = self
            .jalons
            .iter()
            .filter(|jalon| jalon.nom != "unloading" && jalon.nom != "generating")
            .collect();
        let est_un_pas = |jalon: &&Jalon| {
            jalon
                .nom
                .rsplit_once('#')
                .is_some_and(|(_, pas)| !pas.is_empty() && pas.bytes().all(|octet| octet.is_ascii_digit()))
        };
        if !moteur.iter().any(est_un_pas) {
            return 0.05 + 0.2 * (1.0 - 0.5f64.powi(moteur.len() as i32));
        }
        let dernier_pas = moteur.iter().rposition(est_un_pas).unwrap_or_default();
        let (pas, total) = self.pas.unwrap_or((0.0, 1.0));
        if pas < total || dernier_pas == moteur.len() - 1 {
            return 0.25 + 0.6 * (pas / total).min(1.0);
        }
        0.85 + 0.1 * (1.0 - 0.5f64.powi((moteur.len() - 1 - dernier_pas) as i32))
    }
}

/// Le temps total d'une chronologie (son « done »), ou rien si elle n'a pas fini.
fn duree(chronologie: &[Jalon]) -> Option<f64> {
    chronologie
        .last()
        .filter(|fin| fin.nom == "done" && fin.a > 0.0)
        .map(|fin| fin.a)
}

/// Combien de temps une création a pris ici : `exacte` pour la même, sinon estimée d'après la plus proche.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Attendu {
    pub secondes: f64,
    pub exacte: bool,
}

/// Ce qu'un modèle a fait ici, une ligne par taille et longueur (la dernière fois de chacune).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Fait {
    pub pixels: f64,
    pub images: f64,
    pub secondes: f64,
}

/// La dernière chronologie réussie de chaque modèle et taille, gardée dans un petit fichier JSON
/// (`generation-timing.json` des données) : une mesure de cet ordinateur, pas une fiche.
pub struct Historique {
    fichier: PathBuf,
    ecriture: Mutex<()>,
}

impl Historique {
    pub fn new(fichier: PathBuf) -> Self {
        Historique {
            fichier,
            ecriture: Mutex::new(()),
        }
    }

    async fn lire(&self) -> Map<String, Value> {
        let Ok(texte) = tokio::fs::read_to_string(&self.fichier).await else {
            return Map::new();
        };
        match serde_json::from_str::<Value>(&texte) {
            Ok(Value::Object(mut objet)) => match objet.remove("timelines") {
                Some(Value::Object(chronologies)) => chronologies,
                Some(_) | None => Map::new(),
            },
            Ok(_) | Err(_) => Map::new(),
        }
    }

    fn jalons(valeur: &Value) -> Option<Vec<Jalon>> {
        valeur
            .as_array()?
            .iter()
            .map(|entree| {
                Some(Jalon {
                    nom: entree.get("mark")?.as_str()?.to_owned(),
                    a: entree.get("at")?.as_f64()?,
                })
            })
            .collect()
    }

    /// La chronologie gardée sous `cle`.
    pub async fn reference(&self, cle: &str) -> Option<Vec<Jalon>> {
        Self::jalons(self.lire().await.get(cle)?)
    }

    /// Combien de temps ce qui est demandé a pris ici : la même création (modèle, version, taille, longueur,
    /// entrées), sinon la plus proche faite par ce modèle dans cette version (la même taille d'abord, autant
    /// d'entrées ensuite, puis la plus proche en images à faire), son temps ramené à ce qui est demandé.
    pub async fn attendu(&self, modele: &str, mesure: &Mesure, references: u32) -> Option<Attendu> {
        let chronologies = self.lire().await;
        if let Some(secondes) = chronologies
            .get(&cle(modele, mesure, references))
            .and_then(Self::jalons)
            .as_deref()
            .and_then(duree)
        {
            return Some(Attendu { secondes, exacte: true });
        }
        let (Some(largeur), Some(hauteur), Some(images)) = (mesure.largeur, mesure.hauteur, mesure.images) else {
            return None;
        };
        if ![largeur, hauteur, images].iter().all(|valeur| valeur.is_finite()) {
            return None;
        }
        let debut = format!("{modele}|{}|", mesure.etape);
        let demande = largeur * hauteur * images;
        let entrees = format!("refs{references}");
        let mut meilleur: Option<([f64; 3], f64, f64)> = None;
        for (cle, chronologie) in &chronologies {
            let Some(reste) = cle.strip_prefix(&debut) else {
                continue;
            };
            let mut morceaux = reste.split('|');
            let taille = morceaux.next().unwrap_or_default();
            let ses_entrees = morceaux.next();
            let dimensions: Vec<f64> = taille
                .split('x')
                .map(|nombre| nombre.parse().unwrap_or(f64::NAN))
                .collect();
            let fait = dimensions.iter().take(3).product::<f64>() * if dimensions.len() >= 3 { 1.0 } else { f64::NAN };
            let Some(secondes) = Self::jalons(chronologie).as_deref().and_then(duree) else {
                continue;
            };
            if fait.is_nan() || fait <= 0.0 {
                continue;
            }
            let meme_taille = dimensions.first() == Some(&largeur) && dimensions.get(1) == Some(&hauteur);
            let rang = [
                if meme_taille { 0.0 } else { 1.0 },
                if ses_entrees == Some(entrees.as_str()) {
                    0.0
                } else {
                    1.0
                },
                (fait - demande).abs(),
            ];
            let plus_proche = match &meilleur {
                None => true,
                Some((son_rang, _, _)) => rang
                    .iter()
                    .zip(son_rang)
                    .find(|(un, autre)| un != autre)
                    .is_some_and(|(un, autre)| un < autre),
            };
            if plus_proche {
                meilleur = Some((rang, fait, secondes));
            }
        }
        let (_, fait, secondes) = meilleur?;
        Some(Attendu {
            secondes: (secondes * demande / fait * 10.0).round() / 10.0,
            exacte: false,
        })
    }

    /// Ce que `modele` a fait ici, la plus petite taille d'abord ; rien s'il n'a rien fait ici.
    pub async fn faits(&self, modele: &str) -> Vec<Fait> {
        let debut = format!("{modele}|");
        let mut lignes: Vec<(String, Fait)> = Vec::new();
        for (cle, chronologie) in &self.lire().await {
            let Some(reste) = cle.strip_prefix(&debut) else {
                continue;
            };
            let taille = reste.split('|').nth(1).unwrap_or_default();
            let dimensions: Vec<Option<u64>> = taille.split('x').map(|nombre| nombre.parse().ok()).collect();
            let [Some(largeur), Some(hauteur), Some(images)] = dimensions[..] else {
                continue;
            };
            let Some(secondes) = Self::jalons(chronologie).as_deref().and_then(duree) else {
                continue;
            };
            if largeur == 0 || hauteur == 0 || images == 0 {
                continue;
            }
            let fait = Fait {
                pixels: (largeur * hauteur) as f64,
                images: images as f64,
                secondes,
            };
            // Le fichier les garde dans l'ordre où ils ont été faits : la dernière d'une taille est sa dernière fois.
            match lignes.iter_mut().find(|(sienne, _)| sienne == taille) {
                Some((_, ligne)) => *ligne = fait,
                None => lignes.push((taille.to_owned(), fait)),
            }
        }
        let mut faits: Vec<Fait> = lignes.into_iter().map(|(_, fait)| fait).collect();
        faits.sort_by(|a, b| {
            a.pixels
                .total_cmp(&b.pixels)
                .then(a.images.total_cmp(&b.images))
                .then(a.secondes.total_cmp(&b.secondes))
        });
        faits
    }

    /// Garde la chronologie d'une création réussie sous `cle` (remise à la fin), les 200 dernières.
    pub async fn garder(&self, cle: &str, chronologie: &[Jalon]) -> io::Result<()> {
        let _tour = self.ecriture.lock().await;
        let mut chronologies = self.lire().await;
        chronologies.shift_remove(cle);
        let jalons: Vec<Value> = chronologie
            .iter()
            .map(|jalon| json!({ "mark": jalon.nom, "at": (jalon.a * 100.0).round() / 100.0 }))
            .collect();
        chronologies.insert(cle.to_owned(), Value::Array(jalons));
        let trop = chronologies.len().saturating_sub(GARDEES);
        let anciennes: Vec<String> = chronologies.keys().take(trop).cloned().collect();
        for ancienne in anciennes {
            chronologies.shift_remove(&ancienne);
        }
        let texte = serde_json::to_string_pretty(&json!({ "schemaVersion": 1, "timelines": chronologies }))
            .map_err(io::Error::other)?;
        let fichier = self.fichier.clone();
        tokio::task::spawn_blocking(move || {
            if let Some(dossier) = fichier.parent() {
                std::fs::create_dir_all(dossier)?;
            }
            ecrire_entier(&fichier, texte.as_bytes())
        })
        .await
        .map_err(io::Error::other)?
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicU64, Ordering};

    fn horloge(reference: Option<Vec<Jalon>>) -> (Horloge, impl Fn(f64)) {
        let maintenant = Arc::new(AtomicU64::new(0));
        let lu = maintenant.clone();
        let horloge = Horloge::avec_temps(reference, move || lu.load(Ordering::SeqCst) as f64);
        (horloge, move |secondes: f64| {
            maintenant.store((secondes * 1000.0) as u64, Ordering::SeqCst)
        })
    }

    fn chronologie(jalons: &[(&str, f64)]) -> Vec<Jalon> {
        jalons
            .iter()
            .map(|(nom, a)| Jalon {
                nom: (*nom).into(),
                a: *a,
            })
            .collect()
    }

    const RIEN: Value = Value::Null;

    #[test]
    fn les_evenements_du_moteur_deviennent_des_etapes() {
        assert_eq!(
            jalon(&json!({ "stage": "generating video", "step": 3, "total": 8 })).as_deref(),
            Some("generating video#3")
        );
        assert_eq!(
            jalon(&json!({ "stage": "decoding video" })).as_deref(),
            Some("decoding video")
        );
        assert_eq!(jalon(&json!("Préparation")).as_deref(), Some("Préparation"));
        assert_eq!(jalon(&json!({})), None);
        let mesure = Mesure {
            largeur: Some(384.0),
            hauteur: Some(256.0),
            images: Some(25.0),
            etape: "draft".into(),
        };
        assert_eq!(cle("w", &mesure, 1), "w|draft|384x256x25|refs1");
    }

    #[test]
    fn une_creation_d_avant_donne_le_pas_de_la_barre() {
        let reference = chronologie(&[
            ("unloading", 0.0),
            ("encoding", 10.0),
            ("generating video#1", 30.0),
            ("generating video#2", 40.0),
            ("decoding", 50.0),
            ("done", 100.0),
        ]);
        let (mut horloge, a) = horloge(Some(reference));
        horloge.marquer("unloading", &RIEN);
        a(5.0);
        assert_eq!(horloge.part(Phase::Dechargement), 0.05);
        // Plus lente que la dernière fois : la barre attend juste avant l'étape suivante.
        a(60.0);
        assert_eq!(horloge.part(Phase::Dechargement), 0.095);
        horloge.marquer("encoding", &RIEN);
        assert_eq!(horloge.part(Phase::Generation), 0.1);
        a(70.0);
        horloge.marquer("generating video#1", &RIEN);
        horloge.marquer("generating video#2", &RIEN);
        horloge.marquer("decoding", &RIEN);
        a(95.0);
        assert_eq!(horloge.part(Phase::Generation), 0.75);
        assert_eq!(horloge.part(Phase::Fini), 1.0);
    }

    #[test]
    fn jamais_en_arriere_jamais_finie_trop_tot() {
        let (mut horloge, a) = horloge(Some(chronologie(&[("a", 0.0), ("done", 10.0)])));
        horloge.marquer("a", &RIEN);
        a(1000.0);
        assert!(horloge.part(Phase::Generation) <= 0.99);
        horloge.marquer("unexpected", &RIEN);
        assert!(horloge.part(Phase::Generation) >= 0.9);
    }

    #[test]
    fn sans_historique_les_pas_portent_la_barre() {
        let (mut horloge, _) = horloge(None);
        assert_eq!(horloge.part(Phase::Verification), 0.03);
        horloge.marquer("unloading", &RIEN);
        horloge.marquer("generating", &RIEN);
        horloge.marquer("loading encoder", &RIEN);
        let chargement = horloge.part(Phase::Generation);
        assert!(chargement > 0.05 && chargement < 0.25);
        horloge.marquer("generating video#4", &json!({ "step": 4, "total": 8 }));
        assert_eq!(horloge.part(Phase::Generation), 0.55);
        horloge.marquer("generating video#8", &json!({ "step": 8, "total": 8 }));
        assert_eq!(horloge.part(Phase::Generation), 0.85);
        horloge.marquer("decoding video", &RIEN);
        assert!(horloge.part(Phase::Generation) > 0.85);
        assert_eq!(horloge.part(Phase::Relance), 0.97);
    }

    #[tokio::test]
    async fn l_historique_garde_la_derniere_chronologie_par_cle() {
        let dossier = tempfile::tempdir().unwrap();
        let historique = Historique::new(dossier.path().join("timing.json"));
        assert_eq!(historique.reference("k").await, None);
        historique
            .garder("k", &chronologie(&[("a", 1.234), ("done", 5.0)]))
            .await
            .unwrap();
        assert_eq!(
            historique.reference("k").await,
            Some(chronologie(&[("a", 1.23), ("done", 5.0)]))
        );
    }

    #[tokio::test]
    async fn le_temps_d_avant_dit_le_temps_a_venir() {
        let dossier = tempfile::tempdir().unwrap();
        let historique = Historique::new(dossier.path().join("timing.json"));
        let clip = |images: f64| Mesure {
            largeur: Some(1600.0),
            hauteur: Some(896.0),
            images: Some(images),
            etape: "final".into(),
        };
        let fait = |mesure: Mesure, references: u32, secondes: f64| {
            let historique = &historique;
            async move {
                historique
                    .garder(
                        &cle("ltx", &mesure, references),
                        &chronologie(&[("loading", 4.0), ("done", secondes)]),
                    )
                    .await
                    .unwrap()
            }
        };
        let attendu = |secondes: f64, exacte: bool| Some(Attendu { secondes, exacte });
        assert_eq!(historique.attendu("ltx", &clip(121.0), 2).await, None);
        fait(clip(121.0), 2, 108.4).await;
        assert_eq!(historique.attendu("ltx", &clip(121.0), 2).await, attendu(108.4, true));
        assert_eq!(historique.attendu("ltx", &clip(49.0), 2).await, attendu(43.9, false));
        fait(clip(57.0), 2, 50.0).await;
        assert_eq!(historique.attendu("ltx", &clip(49.0), 2).await, attendu(43.0, false));
        assert_eq!(historique.attendu("ltx", &clip(241.0), 2).await, attendu(215.9, false));
        fait(clip(49.0), 0, 30.0).await;
        assert_eq!(historique.attendu("ltx", &clip(49.0), 2).await, attendu(43.0, false));
        assert_eq!(historique.attendu("ltx", &clip(49.0), 1).await, attendu(30.0, false));
        let petit = Mesure {
            largeur: Some(768.0),
            hauteur: Some(448.0),
            ..clip(121.0)
        };
        assert_eq!(historique.attendu("ltx", &petit, 2).await, attendu(25.5, false));
        let brouillon = Mesure {
            etape: "draft".into(),
            ..clip(121.0)
        };
        assert_eq!(historique.attendu("ltx", &brouillon, 2).await, None);
        assert_eq!(historique.attendu("wan", &clip(121.0), 2).await, None);
        let image = |hauteur: f64| Mesure {
            largeur: Some(1024.0),
            hauteur: Some(hauteur),
            ..Mesure::default()
        };
        fait(image(1024.0), 0, 9.5).await;
        assert_eq!(historique.attendu("ltx", &image(1024.0), 0).await, attendu(9.5, true));
        assert_eq!(historique.attendu("ltx", &image(768.0), 0).await, None);
        historique
            .garder(&cle("ltx", &clip(33.0), 2), &chronologie(&[("loading", 4.0)]))
            .await
            .unwrap();
        assert_eq!(historique.attendu("ltx", &clip(33.0), 2).await, attendu(28.9, false));
        let grand = Mesure {
            largeur: Some(1920.0),
            hauteur: Some(1088.0),
            ..clip(161.0)
        };
        fait(grand, 2, 400.0).await;
        assert_eq!(historique.attendu("ltx", &clip(241.0), 2).await, attendu(215.9, false));
        let faits = historique.faits("ltx").await;
        assert_eq!(faits.first().map(|fait| fait.pixels), Some(1600.0 * 896.0));
        assert!(faits.iter().all(|fait| fait.images > 0.0));
    }

    #[test]
    fn un_apercu_doit_etre_un_vrai_jpeg() {
        let jpeg = base64::engine::general_purpose::STANDARD.encode([0xff, 0xd8, 0xff, 0xe0, 1, 2]);
        assert_eq!(
            lire_progression(json!({ "preview": { "mime": "image/jpeg", "data": jpeg } })),
            Some(Progression::Apercu {
                octets: vec![0xff, 0xd8, 0xff, 0xe0, 1, 2],
                mime: "image/jpeg"
            })
        );
        let png = base64::engine::general_purpose::STANDARD.encode([0x89, b'P', b'N', b'G']);
        assert_eq!(
            lire_progression(json!({ "preview": { "mime": "image/jpeg", "data": png } })),
            None
        );
        assert_eq!(
            lire_progression(json!({ "preview": { "mime": "image/png", "data": jpeg } })),
            None
        );
        assert_eq!(lire_progression(json!({ "preview": null })), None);
        let etape = json!({ "stage": "decoding", "step": 1 });
        assert_eq!(lire_progression(etape.clone()), Some(Progression::Etape(etape)));
    }
}
