//! La fiche d'une création, écrite dans son propre fichier : ce qui l'a faite (modèle, prompt, réglages, graine,
//! entrées, numéro de prise) voyage avec l'image, le clip ou le son, quel que soit son nom et où qu'on le copie.
//! Jamais ce qui est à cet ordinateur : les chemins des modèles, le temps passé, les comptes internes. Un fichier
//! peut être donné à quelqu'un ; sa fiche part avec lui.
//!
//! - PNG : un morceau `iTXt` nommé « axolithe », avant les pixels ; les notes du moteur (`atelier`, qui nomment les
//!   fichiers de cet ordinateur) en sont retirées.
//! - MP4 : une boîte `uuid` à Axolithe (« axolithe.recette »), après tout le reste.
//! - WAV : un morceau `AXLT`, après le son.
//! - GLB (un objet 3D) : `extras.axolithe` de son JSON.
//!
//! Chacun tient le même JSON (`{"axolithe": 1, …}`). La page le relit avec public/media-info.mjs. Les créations faites sous
//! l'ancien nom (`ancien_nom`) se relisent toujours ; réécrite, leur fiche prend celui d'aujourd'hui.

use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use axolithe_core::ancien_nom;
use serde_json::{Map, Value, json};

/// Le mot du morceau PNG.
pub const MOT: &str = "axolithe";
/// Le morceau WAV.
pub const MORCEAU: &[u8; 4] = b"AXLT";
/// Le type étendu de la boîte MP4 : « axolithe.recette » en ASCII, pour qu'on la reconnaisse aussi à l'œil.
pub const BOITE: &[u8; 16] = b"axolithe.recette";
/// Notre mot et celui d'avant : une fiche écrite sous l'un ou l'autre est à nous.
const MOTS: [&str; 2] = [MOT, ancien_nom::MOT];
/// Aucune fiche n'est plus longue : ce qui l'est n'est pas à Axolithe (en unités UTF-16, comme la page la compte).
pub const FICHE_MAX: usize = 256 * 1024;
/// Aucun GLB d'Axolithe n'a un JSON plus long (les nôtres : quelques centaines d'octets).
pub const JSON_GLB_MAX: u64 = 4 * 1024 * 1024;
const JSON_GLB: u32 = 0x4e4f_534a;
/// Au-delà, un fichier n'est pas lu jusqu'au bout : pas un fichier où écrire.
const MORCEAUX_MAX: usize = 8192;

/// Ce qu'une fiche ne dit jamais : ce qui est à cet ordinateur, ou ne sert à rien pour relire une création.
const PRIVES: &[&str] = &[
    "native_components",
    "workflow_digest",
    "generation_duration_ms",
    "runner_duration_ms",
    "generation_time",
    "reference_count",
    "reference_capacity",
    "reference_mode",
    "reference_default_count",
    "reference_defaults",
    "routing_notes",
    "replay_args",
];
/// D'une entrée, ce qui la nomme (jamais où est son fichier).
const ENTREE: &[&str] = &[
    "input",
    "role",
    "label",
    "output_id",
    "output_index",
    "output_conversation",
    "resource_id",
];

/// La fiche de la sortie `rang` d'une création (la fiche JSON de la galerie, telle quelle) : `{ axolithe: 1, app, id,
/// output, conversationId, mediaType, workflowId, workflowName, prompt, parameters, createdAt, take }`. Une clé absente
/// de la création l'est aussi de la fiche, comme `JSON.stringify` laissait un `undefined`.
pub fn decrire(creation: &Value, rang: usize, version: &str) -> Value {
    let mut parametres = Map::new();
    if let Some(Value::Object(donnes)) = creation.get("parameters") {
        for (cle, valeur) in donnes {
            if PRIVES.contains(&cle.as_str()) {
                continue;
            }
            let valeur = match (cle.as_str(), valeur) {
                ("references", Value::Array(entrees)) => Value::Array(
                    entrees
                        .iter()
                        .map(|entree| {
                            let mut nommee = Map::new();
                            for nom in ENTREE {
                                if let Some(valeur) = entree.get(*nom) {
                                    nommee.insert((*nom).to_owned(), valeur.clone());
                                }
                            }
                            Value::Object(nommee)
                        })
                        .collect(),
                ),
                _ => valeur.clone(),
            };
            parametres.insert(cle.clone(), valeur);
        }
    }
    let mut fiche = Map::new();
    fiche.insert(MOT.into(), json!(1));
    if !version.is_empty() {
        fiche.insert("app".into(), json!(version));
    }
    let copier = |fiche: &mut Map<String, Value>, cle: &str| {
        if let Some(valeur) = creation.get(cle) {
            fiche.insert(cle.to_owned(), valeur.clone());
        }
    };
    copier(&mut fiche, "id");
    fiche.insert("output".into(), json!(rang));
    copier(&mut fiche, "conversationId");
    let genre = creation
        .get("mediaType")
        .and_then(Value::as_str)
        .filter(|genre| !genre.is_empty())
        .unwrap_or("image");
    fiche.insert("mediaType".into(), json!(genre));
    copier(&mut fiche, "workflowId");
    copier(&mut fiche, "workflowName");
    let prompt = match creation.get("prompt") {
        Some(Value::String(texte)) => texte.clone(),
        None | Some(Value::Null) => String::new(),
        Some(autre) => autre.to_string(),
    };
    fiche.insert("prompt".into(), json!(prompt));
    fiche.insert("parameters".into(), Value::Object(parametres));
    copier(&mut fiche, "createdAt");
    if let Some(prise) = creation
        .get("outputs")
        .and_then(|sorties| sorties.get(rang))
        .and_then(|sortie| sortie.get("take"))
        .filter(|prise| prise.is_i64() || prise.is_u64())
    {
        fiche.insert("take".into(), prise.clone());
    }
    Value::Object(fiche)
}

/// Les quatre genres de fichiers qui portent une fiche.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Genre {
    Png,
    Mp4,
    Wav,
    Glb,
}

/// Lequel des quatre est un fichier, d'après ses douze premiers octets.
pub fn genre_de(tete: &[u8]) -> Option<Genre> {
    if tete.len() >= 8 && tete[..8] == [137, 80, 78, 71, 13, 10, 26, 10] {
        return Some(Genre::Png);
    }
    if tete.len() < 12 {
        return None;
    }
    if &tete[0..4] == b"glTF" && le32(tete, 4) == 2 {
        return Some(Genre::Glb);
    }
    if &tete[0..4] == b"RIFF" && &tete[8..12] == b"WAVE" {
        return Some(Genre::Wav);
    }
    if &tete[4..8] == b"ftyp" {
        return Some(Genre::Mp4);
    }
    None
}

fn le32(octets: &[u8], a: usize) -> u32 {
    u32::from_le_bytes([octets[a], octets[a + 1], octets[a + 2], octets[a + 3]])
}
fn be32(octets: &[u8], a: usize) -> u32 {
    u32::from_be_bytes([octets[a], octets[a + 1], octets[a + 2], octets[a + 3]])
}

/// La table du CRC-32 (celui des PNG et des ZIP).
const fn table_crc() -> [u32; 256] {
    let mut table = [0u32; 256];
    let mut rang = 0;
    while rang < 256 {
        let mut valeur = rang as u32;
        let mut bit = 0;
        while bit < 8 {
            valeur = if valeur & 1 == 1 {
                0xedb8_8320 ^ (valeur >> 1)
            } else {
                valeur >> 1
            };
            bit += 1;
        }
        table[rang] = valeur;
        rang += 1;
    }
    table
}
const TABLE_CRC: [u32; 256] = table_crc();

/// Le CRC-32 qui se poursuit : `crc32_suite(0, a)` puis `crc32_suite(c, b)` vaut `crc32(a ++ b)`.
pub fn crc32_suite(avant: u32, octets: &[u8]) -> u32 {
    let mut crc = !avant;
    for octet in octets {
        crc = TABLE_CRC[((crc ^ u32::from(*octet)) & 0xff) as usize] ^ (crc >> 8);
    }
    !crc
}
pub fn crc32(octets: &[u8]) -> u32 {
    crc32_suite(0, octets)
}

fn texte_fiche(fiche: &Value) -> Vec<u8> {
    // `to_string` d'une valeur JSON ne peut pas échouer.
    fiche.to_string().into_bytes()
}

/// Le morceau PNG qui tient la fiche (longueur, type, données, CRC).
pub fn morceau_png(fiche: &Value) -> Vec<u8> {
    let mut corps = b"iTXt".to_vec();
    corps.extend_from_slice(MOT.as_bytes());
    corps.extend_from_slice(&[0, 0, 0, 0, 0]);
    corps.extend_from_slice(&texte_fiche(fiche));
    let mut morceau = u32_vers(corps.len() - 4, false);
    let crc = crc32(&corps);
    morceau.extend_from_slice(&corps);
    morceau.extend_from_slice(&crc.to_be_bytes());
    morceau
}

/// La boîte MP4 qui tient la fiche.
pub fn boite_mp4(fiche: &Value) -> Vec<u8> {
    let corps = texte_fiche(fiche);
    let mut boite = u32_vers(8 + BOITE.len() + corps.len(), false);
    boite.extend_from_slice(b"uuid");
    boite.extend_from_slice(BOITE);
    boite.extend_from_slice(&corps);
    boite
}

/// Le morceau WAV qui tient la fiche (d'une longueur paire, comme RIFF le veut).
pub fn morceau_wav(fiche: &Value) -> Vec<u8> {
    let corps = texte_fiche(fiche);
    let mut morceau = MORCEAU.to_vec();
    morceau.extend_from_slice(&u32_vers(corps.len(), true));
    morceau.extend_from_slice(&corps);
    if corps.len() % 2 == 1 {
        morceau.push(0);
    }
    morceau
}

/// Le JSON d'un GLB avec la fiche dans `extras.axolithe` (les autres clés de `extras` gardées), complété d'espaces
/// jusqu'à un multiple de quatre octets comme glTF le demande ; précédé de son en-tête.
pub fn json_glb(gltf: &Map<String, Value>, fiche: &Value) -> Vec<u8> {
    let mut objet = gltf.clone();
    let mut extras = match gltf.get("extras") {
        Some(Value::Object(extras)) => extras.clone(),
        _ => Map::new(),
    };
    extras.remove(ancien_nom::MOT);
    extras.insert(MOT.into(), fiche.clone());
    objet.insert("extras".into(), Value::Object(extras));
    let mut texte = Value::Object(objet).to_string().into_bytes();
    while !texte.len().is_multiple_of(4) {
        texte.push(b' ');
    }
    let mut morceau = u32_vers(texte.len(), true);
    morceau.extend_from_slice(&JSON_GLB.to_le_bytes());
    morceau.extend_from_slice(&texte);
    morceau
}

/// Une longueur sur quatre octets ; au-delà de 4 Gio (jamais une fiche), la plus grande.
fn u32_vers(valeur: usize, petit_bout: bool) -> Vec<u8> {
    let valeur = u32::try_from(valeur).unwrap_or(u32::MAX);
    if petit_bout {
        valeur.to_le_bytes().to_vec()
    } else {
        valeur.to_be_bytes().to_vec()
    }
}

/// Une fiche lue : la nôtre (`axolithe: 1`), sinon rien.
fn lire_fiche(octets: &[u8]) -> Option<Value> {
    serde_json::from_slice(octets).ok().filter(est_a_nous)
}

fn est_a_nous(fiche: &Value) -> bool {
    MOTS.iter().any(|mot| fiche.get(mot) == Some(&json!(1)))
}

/// D'où lire les octets d'un fichier.
pub trait Source {
    fn taille(&self) -> u64;
    /// Au plus `longueur` octets depuis `a` (moins à la fin du fichier).
    fn lire(&mut self, a: u64, longueur: u64) -> io::Result<Vec<u8>>;
}

impl Source for &[u8] {
    fn taille(&self) -> u64 {
        self.len() as u64
    }
    fn lire(&mut self, a: u64, longueur: u64) -> io::Result<Vec<u8>> {
        let debut = usize::try_from(a).unwrap_or(usize::MAX).min(self.len());
        let fin = usize::try_from(a.saturating_add(longueur))
            .unwrap_or(usize::MAX)
            .min(self.len());
        Ok(self[debut..fin].to_vec())
    }
}

struct SourceFichier {
    fichier: File,
    taille: u64,
}

impl Source for SourceFichier {
    fn taille(&self) -> u64 {
        self.taille
    }
    fn lire(&mut self, a: u64, longueur: u64) -> io::Result<Vec<u8>> {
        self.fichier.seek(SeekFrom::Start(a))?;
        let mut octets = Vec::new();
        (&mut self.fichier).take(longueur).read_to_end(&mut octets)?;
        Ok(octets)
    }
}

/// Un morceau d'un fichier : son type, où il commence, sa taille entière (en-tête compris).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Morceau {
    pub type_: String,
    pub a: u64,
    pub taille: u64,
    /// Il tient la fiche d'Axolithe.
    pub a_axolithe: bool,
    /// Une note du moteur (PNG), retirée à l'écriture.
    pub du_moteur: bool,
    /// Une boîte MP4 qui court jusqu'au bout du fichier : rien ne peut s'écrire après.
    pub ouverte: bool,
}

/// Où sont les morceaux d'un fichier, et la fiche qu'il porte.
#[derive(Debug, Clone)]
pub struct Plan {
    pub genre: Genre,
    pub morceaux: Vec<Morceau>,
    pub fiche: Option<Value>,
    /// Le JSON d'un GLB, lu.
    pub gltf: Option<Map<String, Value>>,
}

fn morceau(type_: &[u8], a: u64, taille: u64) -> Morceau {
    Morceau {
        type_: String::from_utf8_lossy(type_).into_owned(),
        a,
        taille,
        a_axolithe: false,
        du_moteur: false,
        ouverte: false,
    }
}

/// Le plan d'un fichier ; `None` s'il n'est aucun des quatre ou n'est pas formé comme il le dit.
pub fn plan(source: &mut dyn Source) -> io::Result<Option<Plan>> {
    let taille = source.taille();
    let tete = source.lire(0, taille.min(12))?;
    let Some(genre) = genre_de(&tete) else {
        return Ok(None);
    };
    if genre == Genre::Glb {
        return plan_glb(source, &tete);
    }
    let mut morceaux = Vec::new();
    let mut fiche = None;
    let mut a: u64 = match genre {
        Genre::Png => 8,
        Genre::Wav => 12,
        Genre::Mp4 | Genre::Glb => 0,
    };
    let mut compte = 0;
    while a < taille && compte < MORCEAUX_MAX {
        compte += 1;
        match genre {
            Genre::Png => {
                if a + 12 > taille {
                    return Ok(None);
                }
                let entete = source.lire(a, 8)?;
                let longueur = u64::from(be32(&entete, 0));
                let type_ = &entete[4..8];
                let entiere = 12 + longueur;
                if a + entiere > taille {
                    return Ok(None);
                }
                let mut trouve = morceau(type_, a, entiere);
                if matches!(type_, b"iTXt" | b"tEXt" | b"zTXt") {
                    let debut = source.lire(a + 8, longueur.min(16))?;
                    let mot = MOTS.iter().find(|mot| {
                        type_ == b"iTXt" && debut.starts_with(mot.as_bytes()) && debut.get(mot.len()) == Some(&0)
                    });
                    trouve.a_axolithe = mot.is_some();
                    // Ce que le moteur écrivait de lui (les chemins de ses fichiers) : quel que soit le morceau
                    // (Pillow écrit `iTXt` dès que le prompt n'est pas en Latin-1).
                    trouve.du_moteur = debut.len() >= 8 && &debut[..7] == b"atelier" && debut[7] == 0;
                    if let Some(mot) = mot.filter(|_| longueur <= FICHE_MAX as u64) {
                        let donnees = source.lire(a + 8, longueur)?;
                        // mot, 0, drapeau de compression, méthode, langue, 0, mot traduit, 0, texte
                        let mut texte = mot.len() + 3;
                        let mut zeros = 0;
                        while zeros < 2 && texte < donnees.len() {
                            if donnees[texte] == 0 {
                                zeros += 1;
                            }
                            texte += 1;
                        }
                        if donnees.get(mot.len() + 1) == Some(&0)
                            && let Some(lue) = lire_fiche(&donnees[texte.min(donnees.len())..])
                        {
                            fiche = Some(lue);
                        }
                    }
                }
                let fin = type_ == b"IEND";
                morceaux.push(trouve);
                a += entiere;
                if fin {
                    break;
                }
            }
            Genre::Mp4 => {
                if a + 8 > taille {
                    return Ok(None);
                }
                let entete = source.lire(a, (taille - a).min(16))?;
                let mut entiere = u64::from(be32(&entete, 0));
                let mut propre = 8u64;
                let type_ = &entete[4..8];
                if entiere == 1 {
                    if entete.len() < 16 {
                        return Ok(None);
                    }
                    entiere = (u64::from(be32(&entete, 8)) << 32) | u64::from(be32(&entete, 12));
                    propre = 16;
                } else if entiere == 0 {
                    entiere = taille - a;
                }
                if entiere < propre || entiere > taille - a {
                    return Ok(None);
                }
                let mut trouve = morceau(type_, a, entiere);
                trouve.ouverte = be32(&entete, 0) == 0;
                if type_ == b"uuid" && entiere >= propre + BOITE.len() as u64 {
                    let boite = source.lire(a + propre, BOITE.len() as u64)?;
                    trouve.a_axolithe = boite == BOITE || boite == ancien_nom::BOITE;
                    let reste = entiere - propre - BOITE.len() as u64;
                    if trouve.a_axolithe
                        && reste <= FICHE_MAX as u64
                        && let Some(lue) = lire_fiche(&source.lire(a + propre + BOITE.len() as u64, reste)?)
                    {
                        fiche = Some(lue);
                    }
                }
                morceaux.push(trouve);
                a += entiere;
            }
            Genre::Wav | Genre::Glb => {
                if a + 8 > taille {
                    break;
                }
                let entete = source.lire(a, 8)?;
                let longueur = u64::from(le32(&entete, 4));
                let entiere = (8 + longueur + longueur % 2).min(taille - a);
                if a + 8 + longueur > taille {
                    return Ok(None);
                }
                let mut trouve = morceau(&entete[0..4], a, entiere);
                trouve.a_axolithe = &entete[0..4] == MORCEAU || &entete[0..4] == ancien_nom::MORCEAU;
                if trouve.a_axolithe
                    && longueur <= FICHE_MAX as u64
                    && let Some(lue) = lire_fiche(&source.lire(a + 8, longueur)?)
                {
                    fiche = Some(lue);
                }
                morceaux.push(trouve);
                a += entiere;
            }
        }
    }
    if compte >= MORCEAUX_MAX && a < taille {
        return Ok(None);
    }
    Ok(Some(Plan {
        genre,
        morceaux,
        fiche,
        gltf: None,
    }))
}

/// Les morceaux d'un GLB : son JSON d'abord (lu ; `a_axolithe` s'il tient une fiche), puis les autres.
fn plan_glb(source: &mut dyn Source, tete: &[u8]) -> io::Result<Option<Plan>> {
    let taille = source.taille();
    if u64::from(le32(tete, 8)) != taille || taille < 20 {
        return Ok(None);
    }
    let mut morceaux = Vec::new();
    let mut gltf = None;
    let mut fiche = None;
    let mut a = 12u64;
    let mut compte = 0;
    while a < taille {
        if a + 8 > taille || compte >= 64 {
            return Ok(None);
        }
        let entete = source.lire(a, 8)?;
        let longueur = u64::from(le32(&entete, 0));
        let type_ = le32(&entete, 4);
        let entiere = 8 + longueur;
        if a + entiere > taille || (compte == 0 && type_ != JSON_GLB) {
            return Ok(None);
        }
        let mut trouve = morceau(if compte == 0 { b"JSON" } else { &entete[4..8] }, a, entiere);
        if compte == 0 {
            if longueur > JSON_GLB_MAX {
                return Ok(None);
            }
            let Ok(Value::Object(objet)) = serde_json::from_slice::<Value>(&source.lire(a + 8, longueur)?) else {
                return Ok(None);
            };
            let gardee = MOTS.iter().find_map(|mot| objet.get("extras")?.get(mot));
            trouve.a_axolithe = gardee.is_some_and(Value::is_object);
            if let Some(gardee) = gardee
                && est_a_nous(gardee)
                && unites(&gardee.to_string()) <= FICHE_MAX
            {
                fiche = Some(gardee.clone());
            }
            gltf = Some(objet);
        }
        morceaux.push(trouve);
        a += entiere;
        compte += 1;
    }
    if morceaux.is_empty() {
        return Ok(None);
    }
    Ok(Some(Plan {
        genre: Genre::Glb,
        morceaux,
        fiche,
        gltf,
    }))
}

/// La longueur d'un texte comme JavaScript la compte.
fn unites(texte: &str) -> usize {
    texte.encode_utf16().count()
}

fn ouvrir(chemin: &Path) -> io::Result<SourceFichier> {
    let fichier = File::open(chemin)?;
    let taille = fichier.metadata()?.len();
    Ok(SourceFichier { fichier, taille })
}

/// La fiche que porte un fichier, ou rien (un fichier illisible n'en a pas).
pub fn lire(chemin: &Path) -> Option<Value> {
    let mut source = ouvrir(chemin).ok()?;
    plan(&mut source).ok().flatten().and_then(|plan| plan.fiche)
}

/// Écrit `fiche` dans le fichier `chemin` (PNG, MP4, WAV ou GLB) à la place de celle qu'il avait. Le fichier est
/// remplacé d'un seul coup, jamais à moitié écrit. Faux quand il n'est aucun des quatre ou n'est pas formé comme
/// attendu : il est alors laissé tel quel. Une erreur quand il ne se lit pas (absent) ou ne s'écrit pas.
pub fn ecrire(chemin: &Path, fiche: &Value) -> io::Result<bool> {
    if unites(&fiche.to_string()) > FICHE_MAX {
        return Ok(false);
    }
    let trouve = {
        let mut source = ouvrir(chemin)?;
        plan(&mut source)?
    };
    let Some(trouve) = trouve.filter(|plan| !plan.morceaux.is_empty()) else {
        return Ok(false);
    };
    let copie = copie_de(chemin);
    let fait = (|| -> io::Result<bool> {
        match trouve.genre {
            Genre::Png => {
                // Réécrit en entier : ses morceaux comme ils étaient, mais la fiche avant les pixels, et rien des
                // notes du moteur (elles nomment les fichiers de cet ordinateur).
                let octets = fs::read(chemin)?;
                let Some(premier) = trouve.morceaux.iter().position(|morceau| morceau.type_ == "IDAT") else {
                    return Ok(false);
                };
                if trouve.morceaux.last().map(|morceau| morceau.type_.as_str()) != Some("IEND") {
                    return Ok(false);
                }
                let mut sortie = octets[..8].to_vec();
                for (rang, morceau) in trouve.morceaux.iter().enumerate() {
                    if rang == premier {
                        sortie.extend_from_slice(&morceau_png(fiche));
                    }
                    if !morceau.a_axolithe && !morceau.du_moteur {
                        let (debut, fin) = bornes(morceau)?;
                        sortie.extend_from_slice(&octets[debut..fin]);
                    }
                }
                creer(&copie, &sortie)?;
            }
            Genre::Glb => {
                let octets = fs::read(chemin)?;
                let (Some(gltf), Some(premier)) = (&trouve.gltf, trouve.morceaux.first()) else {
                    return Ok(false);
                };
                let json = json_glb(gltf, fiche);
                let (_, fin) = bornes(premier)?;
                let reste = &octets[fin..];
                let mut sortie = octets[..12].to_vec();
                let total = u32::try_from(12 + json.len() + reste.len()).map_err(io::Error::other)?;
                sortie[8..12].copy_from_slice(&total.to_le_bytes());
                sortie.extend_from_slice(&json);
                sortie.extend_from_slice(reste);
                creer(&copie, &sortie)?;
            }
            Genre::Mp4 | Genre::Wav => {
                // Après tout le reste : une copie, coupée là où l'ancienne fiche commençait si elle était dernière.
                let Some(dernier) = trouve.morceaux.last() else {
                    return Ok(false);
                };
                if trouve.genre == Genre::Mp4 && trouve.morceaux.iter().any(|morceau| morceau.ouverte) {
                    return Ok(false);
                }
                if trouve
                    .morceaux
                    .iter()
                    .take(trouve.morceaux.len() - 1)
                    .any(|morceau| morceau.a_axolithe)
                {
                    return Ok(false);
                }
                let fin = if dernier.a_axolithe {
                    dernier.a
                } else {
                    dernier.a + dernier.taille
                };
                let mut ajout = Vec::new();
                // Un son dont le dernier morceau a une longueur impaire sans octet de remplissage (le module
                // « wave » de Python n'en écrit pas) : l'octet que RIFF demande d'abord, sinon la fiche, écrite à
                // cette place impaire, ne se relisait jamais.
                if trouve.genre == Genre::Wav && fin % 2 == 1 {
                    ajout.push(0);
                }
                ajout.extend_from_slice(&match trouve.genre {
                    Genre::Mp4 => boite_mp4(fiche),
                    Genre::Wav | Genre::Png | Genre::Glb => morceau_wav(fiche),
                });
                fs::copy(chemin, &copie)?;
                let mut fichier = OpenOptions::new().read(true).write(true).open(&copie)?;
                fichier.set_len(fin)?;
                fichier.seek(SeekFrom::Start(fin))?;
                fichier.write_all(&ajout)?;
                if trouve.genre == Genre::Wav {
                    // La longueur que RIFF annonce : tout sauf ses huit premiers octets.
                    let total = u32::try_from(fin + ajout.len() as u64 - 8).map_err(io::Error::other)?;
                    fichier.seek(SeekFrom::Start(4))?;
                    fichier.write_all(&total.to_le_bytes())?;
                }
                fichier.sync_all()?;
            }
        }
        // Sous Windows, un fichier lu un instant par la page résiste : réessayé.
        axolithe_core::fichiers::renommer_avec_reessai(&copie, chemin, axolithe_core::fichiers::ESSAIS_DONNEES)?;
        Ok(true)
    })();
    if copie.exists() {
        let _ = fs::remove_file(&copie);
    }
    fait
}

fn bornes(morceau: &Morceau) -> io::Result<(usize, usize)> {
    let debut = usize::try_from(morceau.a).map_err(io::Error::other)?;
    let fin = usize::try_from(morceau.a + morceau.taille).map_err(io::Error::other)?;
    Ok((debut, fin))
}

fn copie_de(chemin: &Path) -> PathBuf {
    let mut nom = chemin.as_os_str().to_owned();
    nom.push(format!(".{}.axolithe.tmp", uuid::Uuid::new_v4().simple()));
    PathBuf::from(nom)
}

fn creer(chemin: &Path, octets: &[u8]) -> io::Result<()> {
    let mut fichier = OpenOptions::new().write(true).create_new(true).open(chemin)?;
    fichier.write_all(octets)?;
    fichier.sync_all()
}

/// Chaque fichier d'une création reçoit sa fiche. `fichier(rang)` : le chemin de la sortie `rang`, s'il se trouve.
/// Rend les rangs écrits ; un fichier qui ne peut pas l'être (absent, d'un autre genre, tenu par un autre programme)
/// est laissé tel quel, et dit au journal : la création est faite quand même.
pub fn ecrire_creation(creation: &Value, version: &str, fichier: impl Fn(usize) -> Option<PathBuf>) -> Vec<usize> {
    let sorties = creation.get("outputs").and_then(Value::as_array).map_or(0, Vec::len);
    let mut ecrits = Vec::new();
    for rang in 0..sorties {
        let Some(chemin) = fichier(rang) else {
            tracing::warn!("fiche de la création non écrite : la sortie {rang} n'a pas de fichier");
            continue;
        };
        match ecrire(&chemin, &decrire(creation, rang, version)) {
            Ok(true) => ecrits.push(rang),
            Ok(false) => {}
            Err(erreur) => tracing::warn!("fiche de la création non écrite dans son fichier : {erreur}"),
        }
    }
    ecrits
}

#[cfg(test)]
mod essais;
