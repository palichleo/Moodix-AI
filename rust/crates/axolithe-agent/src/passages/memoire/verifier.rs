//! Ce qui est gardé de ce que le modèle propose. Aucune règle ici ne dépend du modèle : un petit se trompe plus, il est tenu
//! pareil.

use axolithe_store::souvenirs::a_retenir::{ALire, Trouve};
use axolithe_store::souvenirs::{DIT_MAX, Ou, Souvenir, TEXTE_MAX};
use axolithe_store::texte::debut;

use super::cacher::{CACHE, sans_les_caches};
use super::demande::Question;
use super::lire::Propose;
use super::mots::{commence_par, meme_phrase, mots, part_dite};
use super::secrets::porte_un_secret;
use crate::passages::texte::{blancs_en_un, trim};

/// Un texte en dit un autre quand il porte cette part de ses mots : un petit modèle recopie à un accord ou une faute près.
const PART_DITE: f64 = 0.8;

/// Ce qui reste de `proposes`, dans leur ordre.
pub fn verifier(question: &Question<'_>, lu: &ALire, proposes: &[Propose]) -> Vec<Trouve> {
    let dans_un_projet = !lu.projet.is_empty();
    let ecrit = sans_les_caches(question.message);
    let mut trouves: Vec<Trouve> = Vec::new();
    for propose in proposes {
        // Ce que le modèle avance, il l'a lu dans le message.
        if part_dite(&propose.said, &ecrit) < PART_DITE || porte_un_secret(&propose.said) {
            continue;
        }
        let Some(mut texte) = note(&propose.note) else {
            continue;
        };
        let ou = match propose.ou.as_str() {
            "everywhere" => Ou::Partout,
            "project" if dans_un_projet => Ou::Projet,
            _ => Ou::Conversation,
        };
        // La même phrase, déjà gardée : elle ne se garde de nouveau que pour servir plus loin, avec les mêmes mots.
        let pareille = |autre: &str| meme_phrase(autre, &texte);
        let pareils = lu.gardes.iter().filter(|garde| pareille(&garde.texte));
        let deja = pareils.max_by_key(|garde| etendue(garde.ou));
        if deja.is_some_and(|garde| etendue(garde.ou) >= etendue(ou)) || trouves.iter().any(|un| pareille(&un.texte)) {
            continue;
        }
        if let Some(garde) = deja {
            texte.clone_from(&garde.texte);
        }
        trouves.push(Trouve {
            remplace: deja.map(|garde| garde.id.clone()),
            texte,
            dit: phrase_de(question.message, &propose.said),
            ou,
        });
    }
    trouves
}

/// `ancien` ne tient plus : ce qu'il `devient` prend sa place ; vide, il est oublié. Il reste quand la réponse se contredit, et quand
/// le changement vaut moins loin que lui (« pour cette fois, réponds longuement ») : il sert encore ailleurs.
pub fn remplacer(message: &str, trouves: &mut Vec<Trouve>, ancien: &Souvenir, devient: &str) {
    // La chose neuve qui dit ce changement ne fait qu'un avec lui : la même phrase, ou la moitié au moins de ses mots nouveaux (de ceux
    // de l'ancien quand il ne devient rien). À égalité, la première dite.
    let mut siens = mots(&ancien.texte);
    if !devient.is_empty() {
        siens = &mots(devient) - &siens;
    }
    let portes = |un: &Trouve| mots(&un.texte).intersection(&siens).count();
    let en_dit_assez = |un: &Trouve| portes(un) > 0 && 2 * portes(un) >= siens.len();
    let le_dit = |un: &Trouve| un.remplace.is_none() && (meme_phrase(&un.texte, devient) || en_dit_assez(un));
    let neuves = trouves.iter_mut().rev().filter(|un| le_dit(un));
    let neuve = neuves.max_by_key(|un| portes(un));
    // Seul à le dire, il se tient s'il garde un mot de l'ancien sans le redire tout entier.
    let redit = commence_par(devient, &ancien.texte);
    let se_tient = devient.is_empty() || (!redit && part_dite(&ancien.texte, devient) > 0.0);
    if meme_phrase(devient, &ancien.texte) || (neuve.is_none() && !se_tient) {
        return;
    }
    let texte = note(devient).unwrap_or_default();
    let mut change = Trouve {
        dit: phrase_de(message, &texte),
        texte,
        ou: ancien.ou,
        remplace: Some(ancien.id.clone()),
    };
    match neuve {
        None => trouves.push(change),
        Some(neuve) if etendue(neuve.ou) < etendue(ancien.ou) => {}
        // Il ne devient rien qui s'écrive : la chose neuve suffit.
        Some(neuve) if change.texte.is_empty() => neuve.remplace = change.remplace,
        Some(neuve) => {
            change.ou = neuve.ou;
            change.dit.clone_from(&neuve.dit);
            *neuve = change;
        }
    }
}

/// Ce que le modèle a écrit, en une ligne ; rien quand ça ne se garde pas.
fn note(ecrite: &str) -> Option<String> {
    let texte = debut(trim(&blancs_en_un(ecrite)), TEXTE_MAX).to_string();
    let gardable = !texte.is_empty() && !ecrite.contains(CACHE) && !porte_un_secret(ecrite);
    gardable.then_some(texte)
}

/// Jusqu'où un souvenir sert : plus c'est grand, plus c'est loin.
fn etendue(ou: Ou) -> u8 {
    match ou {
        Ou::Conversation => 0,
        Ou::Projet => 1,
        Ou::Partout => 2,
    }
}

/// Les phrases d'un texte, chacune avec son point : une ligne, ou ce qui finit par un signe suivi d'un blanc.
fn phrases(texte: &str) -> Vec<&str> {
    let mut phrases = Vec::new();
    let mut debut = 0;
    let mut fini = false;
    for (octet, c) in texte.char_indices() {
        if c == '\n' || (fini && c.is_whitespace()) {
            phrases.push(&texte[debut..octet]);
            debut = octet;
        }
        fini = matches!(c, '.' | '!' | '?' | '…');
    }
    phrases.push(&texte[debut..]);
    phrases
}

/// La phrase de `message` qui porte le plus de mots de `said`, que l'utilisateur relira ; vide si elle porte un secret.
fn phrase_de(message: &str, said: &str) -> String {
    let mut meilleure = ("", 0.0);
    for une in phrases(message) {
        let part = part_dite(said, une);
        if part > meilleure.1 {
            meilleure = (une, part);
        }
    }
    let dite = blancs_en_un(&meilleure.0.replace(CACHE, "…"));
    let dite = trim(&dite);
    if porte_un_secret(dite) {
        return String::new();
    }
    match debut(dite, DIT_MAX) {
        entiere if entiere.len() == dite.len() => dite.to_string(),
        _ => format!("{}…", debut(dite, DIT_MAX - 1).trim_end()),
    }
}
