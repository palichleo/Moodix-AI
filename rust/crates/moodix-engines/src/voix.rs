//! La voix (lib/voice.mjs) : une réplique dite avec une voix donnée (un enregistrement de 5 à 60 s, ou une voix du
//! modèle), par un llama-server officiel lancé à la demande, comme la dictée. Le serveur range le son aux Archives
//! comme une prise de son.
//!
//! Mesuré le 05/12 sur sa carte : ZONOS3 Mini (Zyphra, Apache-2.0) est le plus rapide des quatre modèles essayés
//! (10,9 fois le temps réel), le plus léger (2,7 Go de carte), et la dictée de Moodix réentend ses phrases
//! françaises presque sans faute.
//!
//! - Ses fichiers sont dans `voice` du dossier des modèles, ou dans le dossier que dit son réglage `folder`.
//! - Sur la carte, avec le build du chat fait pour elle, quand elle a la place ; sinon au processeur (le build de la
//!   dictée ou un build « cpu » du chat). Jamais pendant une création : refusée tant qu'elle tourne, arrêtée quand
//!   une création commence. Arrêtée une minute après la dernière réplique.
//! - Un enregistrement n'est copié qu'avec l'accord dit par l'utilisateur, gardé avec lui.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use base64::Engine as _;
use moodix_core::file::{Genre as Travail, Lieu};
use moodix_core::{Annulation, Code, Probleme};
use serde_json::{Map, Value, json};

use crate::builds::{Build, Genres, build_dans};
use crate::etat::EtatModele;
use crate::llama::carte::LireCarte;
use crate::llama::{Lancement, Moteur};
use crate::son::{Genre, son};
use crate::telechargement::{Catalogue, Telechargements, present};

const GIO: f64 = 1024.0 * 1024.0 * 1024.0;
/// Les 27 voix de ZONOS3 Mini, telles que son projecteur les nomme.
const VOIX_ZONOS3: [&str; 27] = [
    "Gaspard_fr_M_1",
    "Savannah_en-American_F_1",
    "Wyatt_en-American_M_1",
    "Imogen_en-British_F_1",
    "Rupert_en-British_M_1",
    "Cillian_en-Irish_M_1",
    "Jett_en-energetic_M_1",
    "Morgana_en-witch_F_1",
    "Sakura_en-anime_F_1",
    "Thaddeus_en-announcervoice_M_1",
    "Willow_en-asrm_F_1",
    "Liesel_de_F_1",
    "Wolfgang_de_M_1",
    "Ximena_es_F_1",
    "Rodrigo_es_M_1",
    "Ginevra_it_F_1",
    "Lorenzo_it_M_1",
    "Leonor_pt_F_1",
    "Thiago_pt_M_1",
    "Ananya_hi_F_1",
    "Arjun_hi_M_1",
    "Sravya_te_F_1",
    "Chaitanya_te_M_1",
    "Meilin_zh-energetic_F_1",
    "Haoran_zh-energetic_M_1",
    "Seoyeon_ko_F_1",
    "Minjun_ko_M_1",
];
const LANGUES_ZONOS3: [&str; 43] = [
    "fr", "en", "es", "de", "it", "pt", "nl", "pl", "ru", "sv", "tr", "uk", "cs", "da", "fi", "el", "hu", "no", "ro",
    "sk", "bg", "zh", "ja", "ko", "ar", "he", "vi", "id", "th", "tl", "ms", "ka", "hi", "bn", "ta", "te", "mr", "gu",
    "kn", "ml", "pa", "or", "ur",
];

fn nom_de_langue(langue: &str) -> &str {
    match langue {
        "fr" => "français",
        "en" => "anglais",
        "de" => "allemand",
        "es" => "espagnol",
        "it" => "italien",
        "pt" => "portugais",
        "hi" => "hindi",
        "te" => "télougou",
        "zh" => "chinois",
        "ko" => "coréen",
        autre => autre,
    }
}

/// Une voix du modèle : « Gaspard_fr_M_1 » → `{ id, name: 'Gaspard', language: 'fr', said: 'Gaspard · français, homme' }`.
pub fn voix_integree(id: &str) -> Value {
    let mut morceaux = id.split('_');
    let nom = morceaux.next().unwrap_or_default();
    let langue_et_genre = morceaux.next().unwrap_or("undefined");
    let genre = morceaux.next().unwrap_or_default();
    let langue = langue_et_genre.split('-').next().unwrap_or_default();
    json!({
        "id": id,
        "name": nom,
        "language": langue,
        "said": format!("{nom} · {}, {}", nom_de_langue(langue), if genre == "F" { "femme" } else { "homme" }),
    })
}

/// Un modèle de la voix : un autre prend sa place par une entrée de plus, sans rien changer au service.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ModeleVoix {
    pub id: &'static str,
    pub nom: &'static str,
    pub auteur: &'static str,
    pub modele: &'static str,
    pub projecteur: &'static str,
    /// 2,7 Go mesurés sur la carte, avec de la marge pour ses propres besoins.
    pub octets_carte: f64,
    pub contexte: u32,
    pub langues: &'static [&'static str],
    pub voix: &'static [&'static str],
    pub voix_par_defaut: &'static str,
}

pub const ZONOS3_MINI: ModeleVoix = ModeleVoix {
    id: "zonos3-mini",
    nom: "ZONOS3 Mini",
    auteur: "Zyphra",
    modele: "ZONOS3-Mini-Q8_0.gguf",
    projecteur: "mmproj-ZONOS3-Mini-F32.gguf",
    octets_carte: 3.2 * GIO,
    contexte: 8192,
    langues: &LANGUES_ZONOS3,
    voix: &VOIX_ZONOS3,
    voix_par_defaut: "Gaspard_fr_M_1",
};
pub const MODELES: [ModeleVoix; 1] = [ZONOS3_MINI];

pub const TEXTE_MAX: usize = 600;
pub const ENREGISTREMENT: (f64, f64) = (5.0, 60.0);
pub const OCTETS_ENREGISTREMENT: usize = 20 * 1024 * 1024;
pub const OCTETS_IMPORT: usize = 50 * 1024 * 1024;
pub const ACCORD: &str = "C’est ma voix, ou j’ai l’accord de la personne";
pub const REPOS: Duration = Duration::from_secs(60);
const REPONSE: Duration = Duration::from_secs(120);

fn modele(id: &str) -> ModeleVoix {
    MODELES
        .iter()
        .copied()
        .find(|modele| modele.id == id)
        .unwrap_or(ZONOS3_MINI)
}

/// Un identifiant d'enregistrement (`randomUUID`).
pub fn identifiant_valide(id: &str) -> bool {
    let octets = id.as_bytes();
    octets.len() == 36
        && octets.iter().enumerate().all(|(rang, octet)| match rang {
            8 | 13 | 18 | 23 => *octet == b'-',
            _ => octet.is_ascii_digit() || (b'a'..=b'f').contains(octet),
        })
}

/// Les réglages (`voice.json`) : le modèle, et le dossier de ses fichiers ('' : celui des modèles).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reglages {
    pub modele: String,
    pub dossier: String,
}

impl Reglages {
    pub fn depuis(entree: &Value) -> Reglages {
        let modele = entree
            .get("model")
            .and_then(Value::as_str)
            .filter(|id| MODELES.iter().any(|modele| modele.id == *id))
            .unwrap_or(ZONOS3_MINI.id);
        let dossier = entree
            .get("folder")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("");
        let valable = !dossier.is_empty()
            && dossier.encode_utf16().count() <= 4096
            && !dossier.contains(['\0', '\r', '\n'])
            && Path::new(dossier).is_absolute();
        Reglages {
            modele: modele.into(),
            dossier: if valable { dossier.into() } else { String::new() },
        }
    }

    pub fn en_json(&self) -> Value {
        json!({ "model": self.modele, "folder": self.dossier })
    }
}

/// La voix demandée, vérifiée : une voix du modèle, ou un enregistrement gardé avec l'accord de l'utilisateur.
#[derive(Debug, Clone, PartialEq)]
pub enum Choisie {
    Integree(String),
    Enregistrement(String),
}

/// La voix prise pour une réplique : le nom d'une voix du modèle, ou le son d'un enregistrement ; et sa fiche.
type VoixPrise = (Option<String>, Option<Vec<u8>>, Value);

/// Ce qu'une réplique dite rend : le WAV, sa durée, la place du moteur, ses temps, et la fiche de la voix.
#[derive(Debug, Clone)]
pub struct Dite {
    pub octets: Vec<u8>,
    pub secondes: f64,
    pub place: Option<&'static str>,
    pub temps: Value,
    pub fiche: Value,
    pub langue: String,
    pub graine: u64,
    pub tiree: bool,
}

pub struct Options {
    pub donnees: PathBuf,
    pub modeles: Arc<dyn Fn() -> PathBuf + Send + Sync>,
    pub catalogue: Arc<Catalogue>,
    pub builds_du_chat: PathBuf,
    pub builds_de_la_dictee: PathBuf,
    /// Une création tient la carte : aucune voix pendant ce temps.
    pub carte_occupee: Arc<dyn Fn() -> bool + Send + Sync>,
    pub lire_carte: LireCarte,
    pub moteur: Arc<Moteur>,
    pub repos: Duration,
    /// Sa place dans la file de travail (rien : dans les essais du moteur seul).
    pub file: Option<crate::place::DansLaFile>,
}

struct Interne {
    reglages: Reglages,
    en_marche: Option<(&'static str, PathBuf)>,
    echec: String,
}

pub struct Voix {
    options: Options,
    telechargements: Telechargements,
    interne: Mutex<Interne>,
    file: tokio::sync::Mutex<()>,
    parlant: AtomicUsize,
    repos: AtomicU64,
    fermee: Annulation,
}

impl Voix {
    pub fn new(options: Options) -> Arc<Self> {
        let telechargements = Telechargements::new(options.catalogue.clone());
        Arc::new(Voix {
            options,
            telechargements,
            interne: Mutex::new(Interne {
                reglages: Reglages::depuis(&json!({})),
                en_marche: None,
                echec: String::new(),
            }),
            file: tokio::sync::Mutex::new(()),
            parlant: AtomicUsize::new(0),
            repos: AtomicU64::new(0),
            fermee: Annulation::new(),
        })
    }

    fn interne(&self) -> MutexGuard<'_, Interne> {
        self.interne.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn moteur(&self) -> &Arc<Moteur> {
        &self.options.moteur
    }

    pub fn charger(&self, garde: Option<&Value>) {
        self.interne().reglages = Reglages::depuis(garde.unwrap_or(&json!({})));
    }

    pub fn modele(&self) -> ModeleVoix {
        modele(&self.interne().reglages.modele)
    }

    /// Une réplique se dit : ce qu'une relance ou une mise à jour couperait.
    pub fn occupee(&self) -> bool {
        self.parlant.load(Ordering::SeqCst) > 0
    }

    pub fn dossier(&self) -> PathBuf {
        let choisi = self.interne().reglages.dossier.clone();
        if choisi.is_empty() {
            (self.options.modeles)().join("voice")
        } else {
            PathBuf::from(choisi)
        }
    }

    fn dossier_des_enregistrements(&self) -> PathBuf {
        self.options.donnees.join("voices")
    }

    fn fichiers(&self) -> Vec<(&'static str, u64, bool)> {
        let (modele, dossier) = (self.modele(), self.dossier());
        [modele.modele, modele.projecteur]
            .into_iter()
            .map(|fichier| {
                let taille = self.options.catalogue.taille(fichier);
                (fichier, taille, present(&dossier, fichier, taille))
            })
            .collect()
    }

    fn sur_la_carte(&self) -> Option<Build> {
        build_dans(&self.options.builds_du_chat, Genres::CarteOuMetal)
    }

    /// Le llama-server qui la fait tourner à l'instant.
    pub fn moteur_en_marche(&self) -> Option<PathBuf> {
        self.interne().en_marche.as_ref().map(|(_, moteur)| moteur.clone())
    }

    fn au_processeur(&self) -> Option<Build> {
        // La copie de la dictée tant qu'elle est là, celui du chat ensuite : elle s'en va quand il suffit à la dictée.
        build_dans(&self.options.builds_de_la_dictee, Genres::ProcesseurOuMetal).or_else(|| {
            crate::builds::au_processeur(&self.options.builds_du_chat, &self.options.builds_de_la_dictee)
                .into_iter()
                .next()
        })
    }

    /// Les enregistrements gardés, sans leur son : `{ id, name, kind, seconds, consent, createdAt }`.
    pub fn enregistrements(&self) -> Vec<Value> {
        let Ok(entrees) = std::fs::read_dir(self.dossier_des_enregistrements()) else {
            return Vec::new();
        };
        let mut trouves: Vec<Value> = entrees
            .flatten()
            .filter_map(|entree| {
                let nom = entree.file_name().to_string_lossy().into_owned();
                let id = nom.strip_suffix(".json")?;
                if id.len() != 36
                    || !id
                        .bytes()
                        .all(|o| o.is_ascii_digit() || (b'a'..=b'f').contains(&o) || o == b'-')
                {
                    return None;
                }
                // Un illisible laisse les autres ; écrite par l'ancien serveur, elle se lit comme il la lisait.
                moodix_core::json::lire(&std::fs::read(entree.path()).ok()?).ok()
            })
            .collect();
        trouves.sort_by(|a, b| {
            let date = |valeur: &Value| valeur.get("createdAt").map(texte_js).unwrap_or_default();
            date(a).cmp(&date(b))
        });
        trouves
    }

    /// Ce que `/api/voice` dit (sans les enregistrements, que la route ajoute).
    pub fn etat(&self) -> Value {
        let fichiers = self.fichiers();
        let (carte, processeur) = (self.sur_la_carte(), self.au_processeur());
        let modele = self.modele();
        // Lu avant de tenir l'état intérieur, que le dossier lit aussi.
        let dossier = self.dossier();
        let licence = self
            .options
            .catalogue
            .source(modele.modele)
            .and_then(|source| source.licence);
        let present = fichiers.iter().all(|(_, _, la)| *la);
        let moteur = carte.is_some() || processeur.is_some();
        let raison = if !present {
            Probleme::new(Code::VoixIndisponible).texte()
        } else if !moteur {
            Probleme::new(Code::VoixSansMoteur).texte()
        } else {
            String::new()
        };
        let interne = self.interne();
        json!({
            "installed": present && moteur,
            "reason": raison,
            "model": {
                "id": modele.id,
                "name": modele.nom,
                "author": modele.auteur,
                "bytes": fichiers.iter().map(|(_, taille, _)| taille).sum::<u64>(),
                "left": fichiers.iter().filter(|(_, _, la)| !la).map(|(_, taille, _)| taille).sum::<u64>(),
                "files": fichiers.iter().map(|(fichier, taille, la)| json!({ "file": fichier, "size": taille, "present": la })).collect::<Vec<_>>(),
                "license": licence.map_or(Value::Null, |(nom, adresse)| json!({ "name": nom, "url": adresse })),
            },
            "folder": dossier.to_string_lossy(),
            "languages": modele.langues,
            "voices": modele.voix.iter().map(|id| voix_integree(id)).collect::<Vec<_>>(),
            "defaultVoice": modele.voix_par_defaut,
            "consent": ACCORD,
            "sampleSeconds": { "min": ENREGISTREMENT.0 as u64, "max": ENREGISTREMENT.1 as u64 },
            "maxText": TEXTE_MAX,
            "busy": (self.options.carte_occupee)(),
            "job": self.vue_du_travail(),
            "engine": {
                "state": self.options.moteur.etat_seul(),
                "place": interne.en_marche.as_ref().map(|(place, _)| *place),
                "error": interne.echec,
            },
        })
    }

    fn vue_du_travail(&self) -> Value {
        let etat = self.telechargements.etat();
        let nom = etat["state"].as_str().unwrap_or("idle");
        if nom != "running" {
            return json!({ "state": nom, "error": etat["error"] });
        }
        json!({ "state": nom, "received": etat["received"], "total": etat["total"], "current": etat["current"] })
    }

    /// Télécharge les fichiers du modèle (repris, vérifiés par leur empreinte).
    pub fn telecharger(self: &Arc<Self>) -> Value {
        let modele = self.modele();
        let manquants = self
            .telechargements
            .manquants(&self.dossier(), &[modele.modele, modele.projecteur]);
        if manquants.is_empty() {
            return self.etat();
        }
        // Un autre déjà en cours : il continue seul.
        let Some(annulation) = self.telechargements.commencer(&manquants) else {
            return self.etat();
        };
        let voix = self.clone();
        let dossier = self.dossier();
        tokio::spawn(async move {
            let _ = voix.telechargements.poursuivre(&dossier, &manquants, annulation).await;
        });
        self.etat()
    }

    pub fn annuler(&self) {
        self.telechargements.annuler();
    }

    /// Les réglages qui suivraient `entree` (ceux gardés, puis ceux donnés).
    pub fn suivants(&self, entree: &Value) -> Reglages {
        let mut tout = match self.interne().reglages.en_json() {
            Value::Object(objet) => objet,
            Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_) => Map::new(),
        };
        if let Value::Object(donne) = entree {
            tout.extend(donne.clone());
        }
        Reglages::depuis(&Value::Object(tout))
    }

    /// Un autre modèle ou un autre dossier : le moteur s'arrête, et repart sur eux.
    pub async fn appliquer(&self, suivants: Reglages) -> Value {
        {
            let _tour = self.file.lock().await;
            self.arreter_ici().await;
            self.interne().reglages = suivants;
        }
        self.etat()
    }

    /// Un enregistrement donné comme voix (WAV ou MP3 de 5 à 60 s), gardé avec ce que l'utilisateur en a dit : jamais
    /// sans son accord.
    pub fn ajouter(&self, octets: &[u8], nom: &str, accord: bool) -> Result<Value, Probleme> {
        if !accord {
            return Err(Probleme::new(Code::VoixAccord).avec("accord", ACCORD));
        }
        if octets.len() > OCTETS_ENREGISTREMENT {
            return Err(Probleme::new(Code::VoixEnregistrementLourd));
        }
        let (genre, secondes) = son(octets)?;
        if secondes < ENREGISTREMENT.0 || secondes > ENREGISTREMENT.1 + 0.5 {
            return Err(Probleme::new(Code::VoixDuree)
                .avec("min", ENREGISTREMENT.0)
                .avec("max", ENREGISTREMENT.1));
        }
        let id = uuid::Uuid::new_v4().to_string();
        let quand = maintenant();
        let nom: String = nom.split_whitespace().collect::<Vec<_>>().join(" ");
        let nom = crate::texte::debut(&nom, 80);
        let fiche = json!({
            "id": id,
            "name": if nom.is_empty() { "Enregistrement".to_string() } else { nom },
            "kind": genre.extension(),
            "seconds": (secondes * 10.0).round() / 10.0,
            "consent": { "said": ACCORD, "at": quand },
            "createdAt": quand,
        });
        let dossier = self.dossier_des_enregistrements();
        std::fs::create_dir_all(&dossier).map_err(Probleme::interne)?;
        let son = dossier.join(format!("{id}.{}", genre.extension()));
        nouveau_fichier(&son, octets).map_err(Probleme::interne)?;
        let texte = serde_json::to_string_pretty(&fiche).map_err(Probleme::interne)?;
        moodix_core::fichiers::ecrire_entier(&dossier.join(format!("{id}.json")), texte.as_bytes())
            .map_err(Probleme::interne)?;
        Ok(fiche)
    }

    fn enregistrement(&self, id: &str) -> Result<(Value, Vec<u8>), Probleme> {
        if !identifiant_valide(id) {
            return Err(Probleme::new(Code::VoixEnregistrementInconnu));
        }
        let dossier = self.dossier_des_enregistrements();
        let fiche: Value = std::fs::read(dossier.join(format!("{id}.json")))
            .ok()
            .and_then(|octets| moodix_core::json::lire(&octets).ok())
            .ok_or_else(|| Probleme::new(Code::VoixEnregistrementParti))?;
        // Gardé sans le mot de l'utilisateur (à la main, par une ancienne version) : jamais copié.
        if fiche.pointer("/consent/said").and_then(Value::as_str) != Some(ACCORD) {
            return Err(Probleme::new(Code::VoixAccord).avec("accord", ACCORD).statut(403));
        }
        let extension = if fiche["kind"] == "mp3" { "mp3" } else { "wav" };
        let octets = std::fs::read(dossier.join(format!("{id}.{extension}"))).map_err(Probleme::interne)?;
        Ok((fiche, octets))
    }

    /// Le son d'un enregistrement gardé, pour « Écouter » : ses octets et leur type.
    pub fn son_enregistre(&self, id: &str) -> Result<(Vec<u8>, &'static str), Probleme> {
        let (fiche, octets) = self.enregistrement(id)?;
        Ok((
            octets,
            if fiche["kind"] == "mp3" {
                "audio/mpeg"
            } else {
                "audio/wav"
            },
        ))
    }

    /// La voix demandée, vérifiée : son nom pour le moteur (ou son enregistrement), et ce que la fiche en dira.
    fn voix_de(&self, choisie: Option<&Choisie>) -> Result<VoixPrise, Probleme> {
        let modele = self.modele();
        match choisie {
            Some(Choisie::Integree(id)) => {
                let Some(trouvee) = modele.voix.iter().find(|voix| *voix == id) else {
                    return Err(Probleme::new(Code::VoixInconnue)
                        .avec("modele", modele.nom)
                        .avec("voix", id));
                };
                let vue = voix_integree(trouvee);
                Ok((
                    Some((*trouvee).into()),
                    None,
                    json!({ "builtin": trouvee, "name": vue["name"] }),
                ))
            }
            Some(Choisie::Enregistrement(id)) => {
                let (fiche, octets) = self.enregistrement(id)?;
                Ok((
                    None,
                    Some(octets),
                    json!({ "recording": fiche["name"], "consent": fiche["consent"]["said"] }),
                ))
            }
            None => {
                let vue = voix_integree(modele.voix_par_defaut);
                Ok((
                    Some(modele.voix_par_defaut.into()),
                    None,
                    json!({ "builtin": modele.voix_par_defaut, "name": vue["name"] }),
                ))
            }
        }
    }

    /// Dit `texte` avec `voix`, en `langue`, depuis `graine` (rien : tirée).
    pub async fn dire(
        self: &Arc<Self>,
        texte: &str,
        langue: &str,
        graine: Option<&Value>,
        voix: Option<&Choisie>,
    ) -> Result<Dite, Probleme> {
        if self.fermee.est_annulee() {
            return Err(Probleme::new(Code::VoixFermeture));
        }
        let dit = texte.split_whitespace().collect::<Vec<_>>().join(" ");
        if dit.is_empty() {
            return Err(Probleme::new(Code::VoixRepliqueVide));
        }
        if dit.encode_utf16().count() > TEXTE_MAX {
            return Err(Probleme::new(Code::VoixRepliqueLongue).avec("max", TEXTE_MAX));
        }
        let modele = self.modele();
        if !modele.langues.contains(&langue) {
            return Err(Probleme::new(Code::VoixLangue)
                .avec("modele", modele.nom)
                .avec("langue", langue));
        }
        let tiree = graine.is_none_or(Value::is_null);
        let graine = match graine.filter(|graine| !graine.is_null()) {
            None => u64::from(rand::random::<u32>() >> 1),
            Some(donnee) => donnee
                .as_f64()
                .filter(|nombre| nombre.fract() == 0.0 && *nombre >= 0.0 && *nombre <= 4_294_967_295.0)
                .map(|nombre| nombre as u64)
                .ok_or_else(|| Probleme::new(Code::VoixGraine))?,
        };
        if (self.options.carte_occupee)() {
            return Err(Probleme::new(Code::VoixCarteOccupee));
        }
        let (nom_de_voix, enregistrement, fiche) = self.voix_de(voix)?;
        let _parle = Compte::new(&self.parlant);
        let _place = match &self.options.file {
            Some(file) => Some(file.tour(Travail::Voix, Lieu::Voix, Code::VoixFermeture).await?),
            None => None,
        };
        let _tour = self.file.lock().await;
        // Une création commencée pendant qu'elle attendait son tour : elle a la carte.
        if (self.options.carte_occupee)() {
            return Err(Probleme::new(Code::VoixCarteOccupee));
        }
        let debut = Instant::now();
        self.assurer().await?;
        let charge = Instant::now();
        let Some(adresse) = self.options.moteur.adresse() else {
            return Err(Probleme::new(Code::VoixNeRepondPas));
        };
        let mut demande = json!({
            "model": "tts",
            "input": dit,
            "lang": langue,
            "seed": graine,
            "response_format": "wav",
        });
        match (&enregistrement, &nom_de_voix) {
            (Some(octets), _) => {
                demande["speaker_ref_b64"] = json!(base64::engine::general_purpose::STANDARD.encode(octets));
            }
            (None, voix) => demande["voice"] = json!(voix),
        }
        let envoi = self
            .options
            .moteur
            .client()?
            .post(format!("{}/v1/audio/speech", adresse.base))
            .bearer_auth(&adresse.cle)
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .timeout(REPONSE)
            .body(demande.to_string())
            .send()
            .await;
        if self.interne().en_marche.is_some() {
            self.toucher();
        }
        let reponse = match envoi {
            Ok(reponse) => reponse,
            Err(erreur) if erreur.is_timeout() => {
                self.arreter_ici().await;
                return Err(Probleme::new(Code::VoixDelai));
            }
            Err(erreur) => return Err(Probleme::new(Code::VoixNeRepondPas).cause(erreur)),
        };
        let statut = reponse.status();
        let octets = reponse
            .bytes()
            .await
            .map_err(|erreur| Probleme::new(Code::VoixNeRepondPas).cause(erreur))?
            .to_vec();
        if !statut.is_success() {
            return Err(Probleme::new(Code::VoixRepliqueNonDite).avec("statut", statut.as_u16()));
        }
        let secondes = match son(&octets) {
            Ok((Genre::Wav, secondes)) if secondes > 0.0 => secondes,
            Ok(_) | Err(_) => return Err(Probleme::new(Code::VoixSansSon)),
        };
        let fin = Instant::now();
        Ok(Dite {
            octets,
            secondes: (secondes * 100.0).round() / 100.0,
            place: self.interne().en_marche.as_ref().map(|(place, _)| *place),
            temps: json!({
                "total_ms": (fin - debut).as_millis() as u64,
                "engine_ms": (fin - charge).as_millis() as u64,
            }),
            fiche,
            langue: langue.into(),
            graine,
            tiree,
        })
    }

    /// Ce qu'il lui faut de libre sur sa carte pour y parler, quand elle est installée, qu'un build l'y fait tourner et qu'elle
    /// n'y est pas encore.
    pub(crate) fn a_loger(&self) -> Option<f64> {
        let installee = self.fichiers().iter().all(|(_, _, la)| *la) && self.sur_la_carte().is_some();
        let dessus = self
            .interne()
            .en_marche
            .as_ref()
            .is_some_and(|(place, _)| *place == "gpu");
        (installee && !dessus).then(|| self.modele().octets_carte)
    }

    /// Où elle tourne maintenant : la carte quand elle a son build et la place, le processeur sinon.
    async fn place_maintenant(&self) -> Result<(&'static str, Build), Probleme> {
        let carte = self.sur_la_carte();
        if let Some(carte) = carte.clone() {
            let lue = (self.options.lire_carte)(None).await;
            // Déjà là : elle y reste. Une carte qui ne dit pas ce qui est libre est essayée.
            let deja = self
                .interne()
                .en_marche
                .as_ref()
                .is_some_and(|(place, _)| *place == "gpu");
            if deja || lue.is_none_or(|lue| lue.libre >= self.modele().octets_carte) {
                return Ok(("gpu", carte));
            }
        }
        if let Some(processeur) = self.au_processeur() {
            return Ok(("cpu", processeur));
        }
        match carte {
            Some(carte) => Ok(("gpu", carte)),
            None => Err(Probleme::new(Code::VoixSansMoteur)),
        }
    }

    async fn assurer(self: &Arc<Self>) -> Result<(), Probleme> {
        if self.fermee.est_annulee() {
            return Err(Probleme::new(Code::VoixFermeture));
        }
        if self.fichiers().iter().any(|(_, _, la)| !la) {
            return Err(Probleme::new(Code::VoixIndisponible));
        }
        if self.options.moteur.etat_seul() == EtatModele::Ready && self.interne().en_marche.is_some() {
            self.toucher();
            return Ok(());
        }
        if self.options.moteur.etat_seul() != EtatModele::Stopped {
            self.options.moteur.arreter().await;
        }
        {
            let mut interne = self.interne();
            interne.en_marche = None;
            interne.echec.clear();
        }
        let (place, build) = self.place_maintenant().await?;
        // Se charger sur la carte la demande, sans attendre : prise par une création (tenue ou attendue), refusé.
        let _carte = match (&self.options.file, place) {
            (Some(file), "gpu") => Some(
                file.carte_pour_charger(Travail::Voix)
                    .await
                    .ok_or_else(|| Probleme::new(Code::VoixCarteOccupee))?,
            ),
            (Some(_) | None, _) => None,
        };
        if let Err(probleme) = self.demarrer(place, &build).await {
            if self.fermee.est_annulee() {
                return Err(Probleme::new(Code::VoixFermeture));
            }
            let processeur = if place == "gpu" && probleme.statut != 409 {
                self.au_processeur()
            } else {
                None
            };
            let Some(processeur) = processeur else {
                return Err(self.echouee(probleme));
            };
            // La carte l'a refusée : le processeur la prend.
            self.options.moteur.arreter().await;
            if let Err(seconde) = self.demarrer("cpu", &processeur).await {
                return Err(self.echouee(seconde));
            }
        }
        self.toucher();
        Ok(())
    }

    async fn demarrer(&self, place: &'static str, build: &Build) -> Result<(), Probleme> {
        let (modele, dossier) = (self.modele(), self.dossier());
        self.interne().en_marche = Some((place, build.chemin.clone()));
        let lancement = Lancement {
            moteur: build.chemin.to_string_lossy().into_owned(),
            modele: dossier.join(modele.modele).to_string_lossy().into_owned(),
            projecteur: dossier.join(modele.projecteur).to_string_lossy().into_owned(),
            contexte: modele.contexte,
            couches_gpu: if place == "gpu" { 999 } else { 0 },
            threads: None,
            threads_batch: None,
            cache_des_prompts: false,
            chat: false,
            options: moodix_models::reglages::Options::default(),
        };
        let moteur = &self.options.moteur;
        let resultat = async {
            moteur.demarrer(lancement).await?;
            while moteur.etat_seul() == EtatModele::Loading {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            if moteur.etat_seul() != EtatModele::Ready {
                let erreur = moteur.erreur();
                return Err(if erreur.is_empty() {
                    Probleme::new(Code::VoixMoteurArrete)
                } else {
                    Probleme::new(Code::MoteurRefus).avec("raison", erreur).statut(502)
                });
            }
            Ok(())
        }
        .await;
        if resultat.is_err() {
            let mut interne = self.interne();
            if interne.en_marche.as_ref().is_some_and(|(sienne, _)| *sienne == place) {
                interne.en_marche = None;
            }
        }
        resultat
    }

    fn echouee(&self, probleme: Probleme) -> Probleme {
        if probleme.statut == 409 {
            return probleme;
        }
        let dit = crate::dictee::dit_du_journal(&self.options.moteur.journal(), false);
        let echec = if dit.is_empty() {
            Probleme::new(Code::VoixPasDemarre).avec("raison", probleme.texte())
        } else {
            Probleme::new(Code::VoixPasDemarreDit).avec("dit", dit)
        };
        self.interne().echec = echec.texte();
        echec
    }

    fn toucher(self: &Arc<Self>) {
        let numero = self.repos.fetch_add(1, Ordering::SeqCst) + 1;
        let voix = Arc::downgrade(self);
        let delai = self.options.repos;
        tokio::spawn(async move {
            tokio::time::sleep(delai).await;
            let Some(voix) = voix.upgrade() else {
                return;
            };
            if voix.repos.load(Ordering::SeqCst) != numero {
                return;
            }
            let _tour = voix.file.lock().await;
            if voix.repos.load(Ordering::SeqCst) == numero {
                voix.arreter_ici().await;
            }
        });
    }

    async fn arreter_ici(&self) {
        self.repos.fetch_add(1, Ordering::SeqCst);
        self.interne().en_marche = None;
        self.options.moteur.arreter().await;
    }

    /// Une création veut la carte : le moteur de la voix s'arrête une fois la réplique dite.
    pub async fn ceder(&self) -> bool {
        let au_repos = || self.interne().en_marche.is_none() && self.options.moteur.etat_seul() == EtatModele::Stopped;
        if au_repos() {
            return false;
        }
        let _tour = self.file.lock().await;
        if au_repos() {
            return false;
        }
        self.arreter_ici().await;
        true
    }

    pub async fn decharger(&self) {
        let _tour = self.file.lock().await;
        self.arreter_ici().await;
    }

    pub async fn fermer(&self) {
        self.fermee.annuler();
        self.annuler();
        self.options.moteur.arreter().await;
        let _tour = self.file.lock().await;
        self.arreter_ici().await;
    }
}

/// La langue d'une voix du modèle (« Imogen_en-British_F_1 » : « en ») ; le français sinon.
pub fn langue_de(choisie: Option<&Choisie>) -> String {
    let langue = match choisie {
        Some(Choisie::Integree(id)) => voix_integree(id)["language"].as_str().unwrap_or("").to_string(),
        Some(Choisie::Enregistrement(_)) | None => String::new(),
    };
    if langue.len() == 2 && langue.bytes().all(|o| o.is_ascii_lowercase()) {
        langue
    } else {
        "fr".into()
    }
}

/// La voix telle que la page la demande : `{ builtin }` ou `{ sample }` ; rien pour une autre forme.
pub fn choisie(valeur: &Value) -> Option<Choisie> {
    if let Some(id) = valeur.get("builtin") {
        return Some(Choisie::Integree(texte_js(id)));
    }
    valeur.get("sample").map(|id| Choisie::Enregistrement(texte_js(id)))
}

/// Une valeur comme `String(valeur)` la dit.
fn texte_js(valeur: &Value) -> String {
    match valeur {
        Value::String(texte) => texte.clone(),
        Value::Null => "null".into(),
        Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_) => valeur.to_string(),
    }
}

/// Maintenant, comme `toISOString` le dit : en UTC, à la milliseconde.
fn maintenant() -> String {
    let date = time::OffsetDateTime::now_utc();
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        date.year(),
        u8::from(date.month()),
        date.day(),
        date.hour(),
        date.minute(),
        date.second(),
        date.millisecond()
    )
}

/// Un fichier écrit s'il n'existe pas encore (`flag: 'wx'`), lisible par l'utilisateur seul hors Windows.
fn nouveau_fichier(chemin: &Path, octets: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(chemin)?.write_all(octets)
}

struct Compte<'a>(&'a AtomicUsize);

impl<'a> Compte<'a> {
    fn new(compte: &'a AtomicUsize) -> Self {
        compte.fetch_add(1, Ordering::SeqCst);
        Compte(compte)
    }
}

impl Drop for Compte<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn une_voix_du_modele_se_dit() {
        assert_eq!(
            voix_integree("Gaspard_fr_M_1"),
            json!({ "id": "Gaspard_fr_M_1", "name": "Gaspard", "language": "fr", "said": "Gaspard · français, homme" })
        );
        assert_eq!(
            voix_integree("Imogen_en-British_F_1")["said"],
            "Imogen · anglais, femme"
        );
        assert_eq!(voix_integree("Leonor_pt_F_1")["said"], "Leonor · portugais, femme");
        assert_eq!(
            langue_de(Some(&Choisie::Integree("Imogen_en-British_F_1".into()))),
            "en"
        );
        assert_eq!(langue_de(Some(&Choisie::Enregistrement("x".into()))), "fr");
        assert_eq!(langue_de(None), "fr");
    }

    #[test]
    fn les_reglages_de_la_voix() {
        assert_eq!(
            Reglages::depuis(&json!({ "model": "autre", "folder": "relatif" })).en_json(),
            json!({ "model": "zonos3-mini", "folder": "" })
        );
        let absolu = if cfg!(windows) { "D:\\voix" } else { "/voix" };
        assert_eq!(
            Reglages::depuis(&json!({ "folder": format!(" {absolu} ") })).dossier,
            absolu
        );
    }

    fn voix_dans(donnees: &Path) -> Arc<Voix> {
        Voix::new(Options {
            donnees: donnees.to_path_buf(),
            modeles: Arc::new(PathBuf::new),
            catalogue: Arc::new(Catalogue::new(donnees.join("downloads.json"))),
            builds_du_chat: donnees.join("chat"),
            builds_de_la_dictee: donnees.join("dictee"),
            carte_occupee: Arc::new(|| false),
            lire_carte: crate::llama::carte::carte_systeme(),
            moteur: Moteur::new(crate::llama::Options::systeme()),
            repos: REPOS,
            file: None,
        })
    }

    /// L'ancien serveur coupait le nom à 80 unités UTF-16 (`slice`) : un émoji coupé s'écrit `\ud83c` dans la fiche.
    #[test]
    fn un_enregistrement_d_avant_au_nom_coupe_reste_la() {
        let donnees = tempfile::tempdir().unwrap();
        let dossier = donnees.path().join("voices");
        std::fs::create_dir_all(&dossier).unwrap();
        let id = "a1111111-1111-4111-8111-111111111111";
        let fiche = format!(
            "{{\n  \"id\": \"{id}\",\n  \"name\": \"Mamie \\ud83c\",\n  \"kind\": \"wav\",\n  \"seconds\": 6,\n  \
             \"consent\": {{ \"said\": \"{ACCORD}\", \"at\": \"2026-12-01T10:00:00.000Z\" }},\n  \
             \"createdAt\": \"2026-12-01T10:00:00.000Z\"\n}}"
        );
        std::fs::write(dossier.join(format!("{id}.json")), fiche).unwrap();
        std::fs::write(dossier.join(format!("{id}.wav")), b"RIFF").unwrap();
        let voix = voix_dans(donnees.path());
        let lus = voix.enregistrements();
        assert_eq!(lus.len(), 1);
        assert_eq!(lus[0]["name"], "Mamie \u{fffd}");
        assert_eq!(voix.son_enregistre(id).unwrap(), (b"RIFF".to_vec(), "audio/wav"));
    }

    /// Deux clics sur « Télécharger » (ou deux onglets) : un seul téléchargement, dit en cours dès la réponse.
    #[tokio::test]
    async fn un_seul_telechargement_a_la_fois() {
        let donnees = tempfile::tempdir().unwrap();
        let voix = voix_dans(donnees.path());
        assert_eq!(voix.telecharger()["job"]["state"], "running");
        assert_eq!(voix.telecharger()["job"]["state"], "running");
        assert!(voix.telechargements.commencer(&["autre.gguf".into()]).is_none());
    }

    #[test]
    fn les_identifiants() {
        assert!(identifiant_valide("a1111111-1111-4111-8111-111111111111"));
        assert!(!identifiant_valide("A1111111-1111-4111-8111-111111111111"));
        assert!(!identifiant_valide("../../secret"));
    }
}
