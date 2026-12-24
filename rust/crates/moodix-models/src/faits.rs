//! Ce que la liste « Vos LLM » dit d'un LLM local sous son nom : sa taille (« 35 B (3 B actifs) »), sa
//! quantification (« Q4_K_M ») et les octets de ses fichiers, lus dans les 2 premiers Mio de son GGUF et gardés
//! tant que le fichier ne change pas. Rien n'est chargé.

use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::{LazyLock, Mutex, PoisonError};
use std::time::UNIX_EPOCH;

use regex::Regex;
use serde::Serialize;
use serde_json::{Map, Value};

use crate::contexte;
use crate::gguf::{self, Entete, LIMITE_DISPOSITION, morceaux};
use crate::profils;

/// `general.file_type` de llama.cpp (`enum llama_ftype`), pour un fichier dont le nom n'en dit rien.
fn type_de_fichier(numero: u64) -> Option<&'static str> {
    Some(match numero {
        0 => "F32",
        1 => "F16",
        2 => "Q4_0",
        3 => "Q4_1",
        7 => "Q8_0",
        8 => "Q5_0",
        9 => "Q5_1",
        10 => "Q2_K",
        11 => "Q3_K_S",
        12 => "Q3_K_M",
        13 => "Q3_K_L",
        14 => "Q4_K_S",
        15 => "Q4_K_M",
        16 => "Q5_K_S",
        17 => "Q5_K_M",
        18 => "Q6_K",
        19 => "IQ2_XXS",
        20 => "IQ2_XS",
        21 => "Q2_K_S",
        22 => "IQ3_XS",
        23 => "IQ3_XXS",
        24 => "IQ1_S",
        25 => "IQ4_NL",
        26 => "IQ3_S",
        27 => "IQ3_M",
        28 => "IQ2_S",
        29 => "IQ2_M",
        30 => "IQ4_XS",
        31 => "IQ1_M",
        32 => "BF16",
        36 => "TQ1_0",
        37 => "TQ2_0",
        _ => return None,
    })
}

fn separateur(caractere: char) -> bool {
    matches!(caractere, '-' | '_' | '.')
}

/// Les fins possibles d'une quantification qui commence au début de `texte`, dans l'ordre où l'ancienne
/// expression les essayait (la plus longue d'abord) :
/// `(?:UD-)?(?:I?Q\d(?:_[A-Z0-9]+)*|BF16|F16|F32|TQ\d_\d)`, sans tenir compte de la casse.
fn fins(texte: &str) -> Vec<usize> {
    let octets = texte.as_bytes();
    let mut fins = Vec::new();
    let mut depuis = Vec::new();
    if octets.len() >= 3 && octets[..3].eq_ignore_ascii_case(b"ud-") {
        depuis.push(3);
    }
    depuis.push(0);
    for debut in depuis {
        let reste = &octets[debut..];
        // I?Q\d(?:_[A-Z0-9]+)*
        let mut q = 0;
        if reste.first().is_some_and(|o| o.eq_ignore_ascii_case(&b'i')) {
            q = 1;
        }
        let mut avec_i = vec![q];
        if q == 1 {
            avec_i.push(0);
        }
        for q in avec_i {
            if reste.get(q).is_some_and(|o| o.eq_ignore_ascii_case(&b'q'))
                && reste.get(q + 1).is_some_and(u8::is_ascii_digit)
            {
                let mut bouts = vec![q + 2];
                let mut position = q + 2;
                while reste.get(position) == Some(&b'_') {
                    let mot = reste[position + 1..]
                        .iter()
                        .take_while(|o| o.is_ascii_alphanumeric())
                        .count();
                    if mot == 0 {
                        break;
                    }
                    position += 1 + mot;
                    bouts.push(position);
                }
                fins.extend(bouts.into_iter().rev().map(|fin| debut + fin));
            }
        }
        for mot in [b"bf16".as_slice(), b"f16", b"f32"] {
            if reste.len() >= mot.len() && reste[..mot.len()].eq_ignore_ascii_case(mot) {
                fins.push(debut + mot.len());
            }
        }
        if reste.len() >= 5
            && reste[..2].eq_ignore_ascii_case(b"tq")
            && reste[2].is_ascii_digit()
            && reste[3] == b'_'
            && reste[4].is_ascii_digit()
        {
            fins.push(debut + 5);
        }
    }
    fins
}

/// La quantification que dit son nom (« …-UD-Q4_K_XL.gguf »), sinon son en-tête, sinon rien.
pub fn quantification(chemin: &Path, metadonnees: &Map<String, Value>) -> String {
    let nom = chemin
        .file_name()
        .map(|nom| nom.to_string_lossy().into_owned())
        .unwrap_or_default();
    let nom = sans_extension(&nom);
    // (?:^|[-_.]) : au début, puis après chaque séparateur, de gauche à droite ; (?=[-_.]|$) après.
    let mut debuts = vec![0];
    debuts.extend(
        nom.char_indices()
            .filter(|(_, c)| separateur(*c))
            .map(|(i, c)| i + c.len_utf8()),
    );
    for debut in debuts {
        for fin in fins(&nom[debut..]) {
            let apres = nom[debut + fin..].chars().next();
            if apres.is_none_or(separateur) {
                return nom[debut..debut + fin].to_uppercase();
            }
        }
    }
    metadonnees
        .get("general.file_type")
        .and_then(Value::as_u64)
        .and_then(type_de_fichier)
        .unwrap_or_default()
        .to_string()
}

/// Le nom sans `(-NNNNN-of-NNNNN)?.gguf` (sans tenir compte de la casse).
pub(crate) fn sans_extension(nom: &str) -> &str {
    let Some(base) = nom
        .len()
        .checked_sub(5)
        .filter(|coupe| nom.is_char_boundary(*coupe) && nom[*coupe..].eq_ignore_ascii_case(".gguf"))
        .map(|coupe| &nom[..coupe])
    else {
        return nom;
    };
    let octets = base.as_bytes();
    if octets.len() >= 15 {
        let fin = &octets[octets.len() - 15..];
        let chiffres = |morceau: &[u8]| morceau.iter().all(u8::is_ascii_digit);
        if fin[0] == b'-' && chiffres(&fin[1..6]) && fin[6..10].eq_ignore_ascii_case(b"-of-") && chiffres(&fin[10..]) {
            return &base[..base.len() - 15];
        }
    }
    base
}

/// Sa taille comme l'utilisateur la lit : « 35B-A3B » devient « 35 B (3 B actifs) », « 9B » « 9 B » ; rien inconnue.
pub fn taille_lisible(etiquette: &str) -> String {
    static MOE: LazyLock<Option<Regex>> =
        LazyLock::new(|| Regex::new(r"(?i)^(\d+(?:\.\d+)?)\s*B\s*-\s*A(\d+(?:\.\d+)?)\s*B$").ok());
    static SIMPLE: LazyLock<Option<Regex>> = LazyLock::new(|| Regex::new(r"(?i)^(\d+(?:\.\d+)?)\s*([BMT])$").ok());
    let texte = etiquette.trim();
    let virgule = |valeur: &str| valeur.replacen('.', ",", 1);
    if let Some(trouve) = MOE.as_ref().and_then(|motif| motif.captures(texte)) {
        return format!("{} B ({} B actifs)", virgule(&trouve[1]), virgule(&trouve[2]));
    }
    if let Some(trouve) = SIMPLE.as_ref().and_then(|motif| motif.captures(texte)) {
        return format!("{} {}", virgule(&trouve[1]), trouve[2].to_uppercase());
    }
    if texte.encode_utf16().count() <= 24 {
        texte.to_string()
    } else {
        String::new()
    }
}

/// Ce que « Vos LLM » montre d'un LLM.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FaitsLlm {
    pub bytes: u64,
    pub quant: String,
    pub size: String,
    pub architecture: String,
    pub family: String,
    pub min_build: Option<u32>,
    /// Moodix place ses poids lui-même : « tout sur la carte » n'est pas vrai pour lui.
    pub automatic: bool,
    /// Le plus grand contexte qu'on peut lui donner : celui que son en-tête dit, dans les bornes de tous les LLM.
    pub context_max: u32,
    /// Il a une tête MTP, poids compris, ou un fichier DFLASH à côté de lui : il sait deviner les mots suivants.
    pub mtp: bool,
    /// La température de ses réponses tant que l'utilisateur ne l'a pas réglée.
    pub temperature: f64,
}

static GARDES: LazyLock<Mutex<HashMap<String, FaitsLlm>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

/// Les faits du LLM dont le fichier principal est `chemin` ; rien quand il ne se lit pas.
pub fn faits(chemin: &Path) -> Option<FaitsLlm> {
    let faits = faits_avec(chemin, profils::entete)?;
    // Cherché à chaque fois : ce fichier arrive ou part sans que celui du modèle change.
    let mtp = faits.mtp || gguf::dflash::trouver(chemin).is_some();
    Some(FaitsLlm { mtp, ..faits })
}

pub fn faits_avec(chemin: &Path, lire: impl Fn(&Path) -> Option<Entete>) -> Option<FaitsLlm> {
    let infos = fs::metadata(chemin).ok()?;
    let date = infos
        .modified()
        .ok()
        .and_then(|date| date.duration_since(UNIX_EPOCH).ok())
        .map(|duree| duree.as_nanos())
        .unwrap_or(0);
    let cle = format!("{}|{}|{date}", chemin.display(), infos.len());
    if let Some(gardes) = GARDES.lock().unwrap_or_else(PoisonError::into_inner).get(&cle) {
        return Some(gardes.clone());
    }
    let octets: u64 = morceaux(chemin)
        .iter()
        .map(|morceau| fs::metadata(morceau).map(|infos| infos.len()).unwrap_or(0))
        .sum();
    let lu = lire(chemin);
    let vide = Map::new();
    let metadonnees = lu.as_ref().map_or(&vide, |entete| &entete.metadonnees);
    let architecture = lu
        .as_ref()
        .map(|entete| entete.architecture.clone())
        .unwrap_or_default();
    let connue = profils::faits_architecture(&architecture);
    let faits = FaitsLlm {
        bytes: if octets > 0 { octets } else { infos.len() },
        quant: quantification(chemin, metadonnees),
        size: taille_lisible(
            metadonnees
                .get("general.size_label")
                .and_then(Value::as_str)
                .unwrap_or_default(),
        ),
        // L'en-tête entier n'est lu que pour un modèle qui l'annonce : certains le font sans ses poids.
        mtp: metadonnees
            .get(&format!("{architecture}.nextn_predict_layers"))
            .and_then(Value::as_u64)
            .is_some_and(|couches| couches > 0)
            && gguf::disposition(chemin, LIMITE_DISPOSITION).is_some_and(|lue| gguf::mtp::present(&lue)),
        temperature: profils::temperature_automatique(profils::Architecture::depuis(&architecture)),
        architecture,
        family: connue.as_ref().map(|faits| faits.nom.to_string()).unwrap_or_default(),
        min_build: connue.as_ref().and_then(|faits| faits.version_minimale),
        automatic: connue.is_some_and(|faits| faits.automatique),
        context_max: contexte::plafond(lu.as_ref().and_then(contexte::du_modele)),
    };
    let mut gardes = GARDES.lock().unwrap_or_else(PoisonError::into_inner);
    if gardes.len() > 200 {
        gardes.clear();
    }
    gardes.insert(cle, faits.clone());
    Some(faits)
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    #[test]
    fn la_quantification_par_le_nom_puis_par_l_entete() {
        let sans = Map::new();
        let q = |nom: &str| quantification(Path::new(nom), &sans);
        assert_eq!(q("Qwen4-35B-A3B-essai-UD-Q4_K_XL.gguf"), "UD-Q4_K_XL");
        assert_eq!(q("Qwen4-35B-A3B-essai-UD-IQ4_XS-00001-of-00002.gguf"), "UD-IQ4_XS");
        assert_eq!(q("DeepSeek-essai.Q6_K.gguf"), "Q6_K");
        assert_eq!(q("mmproj-F16.gguf"), "F16");
        assert_eq!(q("modele-bf16.gguf"), "BF16");
        assert_eq!(q("modele-tq1_0.gguf"), "TQ1_0");
        assert_eq!(q("Q4_K_M+x.gguf"), "Q4_K");
        assert_eq!(q("modele.gguf"), "");
        let entete: Map<String, Value> = [("general.file_type".to_string(), json!(15))].into_iter().collect();
        assert_eq!(quantification(Path::new("modele.gguf"), &entete), "Q4_K_M");
    }

    #[test]
    fn la_taille_lisible() {
        assert_eq!(taille_lisible("35B-A3B"), "35 B (3 B actifs)");
        assert_eq!(taille_lisible("1.5B"), "1,5 B");
        assert_eq!(taille_lisible("9b"), "9 B");
        assert_eq!(taille_lisible("  autre  "), "autre");
        assert_eq!(taille_lisible(&"x".repeat(25)), "");
    }

    #[test]
    fn un_fichier_dflash_pose_apres_coup_se_voit() {
        use crate::gguf::nature::essais::{dflash, modele};
        let dossier = tempfile::tempdir().unwrap();
        let chemin = dossier.path().join("m.gguf");
        fs::write(&chemin, modele("muse", 4096)).unwrap();
        assert!(!faits(&chemin).unwrap().mtp);
        fs::write(dossier.path().join("dflash-m.gguf"), dflash(4096, &[2, 14])).unwrap();
        assert!(faits(&chemin).unwrap().mtp);
    }

    #[test]
    fn les_faits_d_un_modele_coupe_comptent_tous_ses_morceaux() {
        let dossier = tempfile::tempdir().unwrap();
        let premier = dossier.path().join("m-Q8_0-00001-of-00002.gguf");
        fs::write(&premier, vec![0u8; 100]).unwrap();
        fs::write(dossier.path().join("m-Q8_0-00002-of-00002.gguf"), vec![0u8; 50]).unwrap();
        let lus = faits_avec(&premier, |_| {
            Some(Entete {
                architecture: "qwen4exp".into(),
                metadonnees: [
                    ("general.size_label".to_string(), json!("35B-A3B")),
                    ("qwen4exp.context_length".to_string(), json!(262_144)),
                ]
                .into_iter()
                .collect(),
                taille: 100,
            })
        })
        .unwrap();
        assert_eq!(
            serde_json::to_value(&lus).unwrap(),
            json!({
                "bytes": 150, "quant": "Q8_0", "size": "35 B (3 B actifs)", "architecture": "qwen4exp",
                "family": "Qwen4", "minBuild": 12977, "automatic": true, "contextMax": 262_144, "mtp": false,
                "temperature": 1.0
            })
        );
        assert!(faits(&dossier.path().join("absent.gguf")).is_none());
    }
}
