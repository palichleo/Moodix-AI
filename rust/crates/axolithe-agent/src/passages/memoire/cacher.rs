//! Ce que l'utilisateur n'a pas écrit lui-même, dans un message : ce qu'il a collé, un bloc de code, une citation. Rien n'en est
//! montré à la question, donc rien n'en est retenu.

use axolithe_store::colle;
use axolithe_store::messages::mots_et_images;
use axolithe_store::texte::{motifs, separer_videos};
use serde_json::Value;

use crate::passages::texte::{couper, motif, mots_js};

/// Ce que le modèle lit à la place.
pub const CACHE: &str = "[quoted text]";
/// Un message d'avant, au plus (en unités UTF-16) : il n'est là que pour comprendre le dernier.
const D_AVANT_MAX: usize = 400;
/// Le dernier, au plus : un quart d'heure de dictée. Ce qui est plus long a été collé, et c'est déjà caché.
const DERNIER_MAX: usize = 12_000;

motif!(
    /// Un bloc de code, une ligne citée d'un mail, ce qui est entre guillemets : français, anglais, allemands, japonais et chinois.
    cite,
    r#"(?mR)```[\s\S]*?```|«[^»]*»|“[^”]*”|„[^“”]*[“”]|「[^」]*」|『[^』]*』|"[^"]*"|^>[^\n\r\u{2028}\u{2029}]*"#
);
motif!(
    /// Les écritures sans blancs entre les mots.
    serree,
    r"[\p{Han}\p{Hiragana}\p{Katakana}\p{Thai}\p{Lao}\p{Khmer}\p{Myanmar}]"
);

/// Jusqu'à trois mots, un nom ou une valeur que l'utilisateur met dans sa phrase : ils restent. Sans blancs entre les mots, trois
/// lettres en font un.
fn long(passage: &str) -> bool {
    mots_js(passage).len() > 3 || serree().find_iter(passage).count() > 9
}

/// Les mots visibles d'un message, collages et citations cachés.
fn visible(message: &Value) -> String {
    let texte = sans_les_colles(&mots_et_images(message).0, &colle::passages(message));
    let texte = separer_videos(&texte).texte;
    let texte = motifs::dictee().replace(&texte, "");
    let cache = cite().replace_all(&texte, |trouve: &regex::Captures<'_>| {
        if long(&trouve[0]) {
            CACHE.to_string()
        } else {
            trouve[0].to_string()
        }
    });
    cache.into_owned()
}

/// `texte`, chaque passage collé (en unités UTF-16) caché.
fn sans_les_colles(texte: &str, passages: &[(usize, usize)]) -> String {
    let octet_de = |voulu: usize| {
        let mut rang = 0;
        for (octet, caractere) in texte.char_indices() {
            if rang >= voulu {
                return octet;
            }
            rang += caractere.len_utf16();
        }
        texte.len()
    };
    let mut passages = passages.to_vec();
    passages.sort_unstable();
    // Deux passages qui se touchent n'en font qu'un : un texte collé en deux fois ne se lit pas par morceaux.
    let mut joints: Vec<(usize, usize)> = Vec::new();
    for (debut, fin) in passages {
        match joints.last_mut() {
            Some(dernier) if debut <= dernier.1 => dernier.1 = dernier.1.max(fin),
            _ => joints.push((debut, fin)),
        }
    }
    let mut sortie = String::with_capacity(texte.len());
    let mut ecrit = 0;
    for (debut, fin) in joints {
        let (debut, fin) = (octet_de(debut), octet_de(fin));
        sortie.push_str(&texte[ecrit..debut]);
        let passage = &texte[debut..fin];
        sortie.push_str(if long(passage) { CACHE } else { passage });
        ecrit = fin;
    }
    sortie.push_str(&texte[ecrit..]);
    sortie
}

/// Le message à lire.
pub fn dernier_message(message: &Value) -> String {
    couper(&visible(message), DERNIER_MAX)
}

/// Un message d'avant.
pub fn d_avant(message: &Value) -> String {
    couper(&visible(message), D_AVANT_MAX)
}

/// Le texte sans la marque de ce qui y est caché.
pub fn sans_les_caches(texte: &str) -> String {
    texte.replace(CACHE, "")
}
