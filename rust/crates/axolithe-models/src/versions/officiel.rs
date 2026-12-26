//! Un GGUF de Q5 ou moins d'un modèle qu'Axolithe livre déjà en INT8 : une fois converti, il prend la même place que
//! l'INT8 officiel et donne une moins bonne image. La version le dit (`official`, le fichier officiel), et la page le
//! propose avant la conversion.
//!
//! « Le même modèle » se prouve deux fois, et le doute ne propose rien : par ce que le fichier tient (sa famille et sa
//! recette, lues dans ses tenseurs), puis par son nom, qui doit dire ce modèle-là et rien de plus. Une version
//! retravaillée a les mêmes tenseurs : seul un mot de plus dans son nom la trahit. Ce que chaque famille livre en
//! INT8, et le nom que porte son GGUF, sont écrits dans son manifeste (`official`, à côté de `reads`).

use regex::Regex;
use serde_json::Value;

use super::{liste_de, tige};

/// Au-delà, le GGUF converti vaut l'INT8 officiel : rien à proposer.
const PLUS_GROS: u32 = 5;

/// Le nom d'un fichier sans la marque d'un GGUF, à la fin ou avant une autre marque (« .Q8_0 », « -Q4_K_M »,
/// « -IQ4_XS », « -F16 »).
pub(super) fn sans_marque_gguf(fichier: &str) -> String {
    let tige = tige(fichier);
    Regex::new(r"(?i)[._-](?:i?q\d+(?:_(?:\d|k|x*[sml]|nl))*|b?f16|f32)([._-]|$)")
        .map_or_else(|_| tige.clone(), |marque| marque.replace(&tige, "$1").into_owned())
}

/// Les poids d'un GGUF sont-ils en Q5 ou moins ? Lu dans le fichier (`GGUF Q4`, `GGUF Q5_1`), jamais dans son nom.
fn petit(format: &str) -> bool {
    format
        .strip_prefix("GGUF Q")
        .and_then(|reste| reste.split('_').next())
        .and_then(|bits| bits.parse::<u32>().ok())
        .is_some_and(|bits| bits <= PLUS_GROS)
}

/// Le nom entier, sans sa marque GGUF, est-il celui que le motif décrit ?
fn nomme(motif: Option<&Value>, fichier: &str) -> bool {
    motif
        .and_then(Value::as_str)
        .and_then(|motif| Regex::new(&format!("(?i)^(?:{motif})$")).ok())
        .is_some_and(|motif| motif.is_match(&sans_marque_gguf(fichier)))
}

/// Un fichier GGUF d'une version : son nom et son format.
pub(super) struct Gguf<'a> {
    pub fichier: &'a str,
    pub format: &'a str,
}

/// L'INT8 officiel du modèle dont `premier` (et le second fichier de sa recette) est un GGUF trop petit pour valoir
/// d'être converti ; rien sinon, ou dans le doute.
pub(super) fn officiel(spec: &Value, recette: Option<&str>, premier: &Gguf, second: Option<&Gguf>) -> Option<String> {
    liste_de(spec.get("official"))
        .iter()
        .find(|officiel| {
            officiel.get("recipe").and_then(Value::as_str) == recette
                && petit(premier.format)
                && nomme(officiel.get("gguf"), premier.fichier)
                && second.is_none_or(|second| petit(second.format) && nomme(officiel.get("companion"), second.fichier))
        })
        .and_then(|officiel| officiel.get("file"))
        .and_then(Value::as_str)
        .map(str::to_string)
}
