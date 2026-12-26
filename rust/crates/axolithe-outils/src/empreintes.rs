//! Ce que chaque conversation, sous-agents compris, sait du contenu des fichiers : une empreinte prise quand elle les
//! lit ou les écrit. Une écriture sur un fichier changé depuis est refusée, et le modèle lit quoi faire : ce qu'un
//! autre agent, l'utilisateur ou une commande y a mis n'est jamais écrasé sans avoir été lu.
//!
//! OpenCode et Claude Code comparent des dates : sous Windows, un enregistrement à l'identique, une autre écriture du
//! même chemin ou des fins de ligne changées y bloquent à tort. Ici, le contenu, sans ses fins de ligne, au chemin réel.
//! Rien n'est gardé sur le disque : Axolithe relancé, un fichier est comme jamais lu, et rien n'est refusé. Sauf pendant
//! qu'un accord est attendu : la boucle les garde avec lui (`connues`), et les rend à la réponse reprise (`connaitre`).

use std::collections::HashMap;
use std::collections::hash_map::DefaultHasher;
use std::fs;
use std::hash::Hasher;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use crate::couche::cle;
use crate::octets;
use crate::outil::Echec;
use crate::workspace::plus_proche_reel;

/// Les conversations gardées avant d'oublier celles dont aucun tour n'est ouvert.
const CONVERSATIONS: usize = 256;

/// Une écriture à la fois dans Axolithe : entre la vérification et l'écriture, aucun autre agent ne passe.
static ECRITURE: Mutex<()> = Mutex::new(());

fn prendre<T>(verrou: &Mutex<T>) -> MutexGuard<'_, T> {
    verrou.lock().unwrap_or_else(PoisonError::into_inner)
}

/// À garder de la dernière vérification à la fin de l'écriture.
pub fn seul_a_ecrire() -> MutexGuard<'static, ()> {
    prendre(&ECRITURE)
}

/// L'empreinte d'un texte : la même avec des fins de ligne `\n` ou `\r\n`.
fn empreinte(contenu: &str) -> u64 {
    let mut hacheur = DefaultHasher::new();
    for morceau in contenu.split("\r\n") {
        hacheur.write(morceau.as_bytes());
        hacheur.write_u8(b'\n');
    }
    hacheur.finish()
}

/// Le refus que le modèle lit, pour le fichier qu'il nomme `chemin`.
pub(crate) fn a_relire(chemin: &str) -> Echec {
    Echec(format!(
        "{chemin} has changed on disk since you last read it: another agent, the user or a command changed it. Nothing was written. Call read on {chemin} now, then redo your change on what it contains today, keeping the changes made by others."
    ))
}

/// Ce qu'une conversation a lu ou écrit, par chemin réel.
#[derive(Debug, Default)]
pub struct Empreintes(Mutex<HashMap<PathBuf, u64>>);

impl Empreintes {
    /// La conversation connaît maintenant `contenu`, le texte du fichier `chemin`.
    pub(crate) fn noter(&self, chemin: &Path, contenu: &str) {
        prendre(&self.0).insert(plus_proche_reel(chemin), empreinte(contenu));
    }

    /// L'utilisateur a remis `chemin` à un état que la conversation a déjà vu, `contenu` : elle le connaît. Un fichier qu'elle n'a
    /// jamais lu ne l'est pas pour autant.
    pub fn redevenu(&self, chemin: &Path, contenu: &[u8]) {
        if self.connait(chemin) {
            self.noter(chemin, &octets::texte(contenu));
        }
    }

    /// Ce qu'elle connaît de `de`, un fichier ou un dossier, vaut aussi à `vers`, où il vient d'être déplacé. L'ancienne place
    /// garde ce qu'on en savait : « Remettre » l'y ramène.
    pub(crate) fn deplacer(&self, de: &Path, vers: &Path) {
        // C'est le nom qui a changé de place, pas ce qu'il désigne.
        let place = |chemin: &Path| match (chemin.parent(), chemin.file_name()) {
            (Some(dossier), Some(nom)) => plus_proche_reel(dossier).join(nom),
            (_, _) => chemin.to_owned(),
        };
        let (de, vers) = (place(de), place(vers));
        let mut connues = prendre(&self.0);
        let venues: Vec<(PathBuf, u64)> = connues
            .iter()
            .filter(|(chemin, _)| cle(chemin).starts_with(cle(&de)))
            .map(|(chemin, empreinte)| {
                let relatif = chemin.components().skip(de.components().count());
                (vers.components().chain(relatif).collect(), *empreinte)
            })
            .collect();
        connues.extend(venues);
    }

    /// Tout ce qu'elle connaît, à garder pour plus tard ; un chemin qui ne s'écrit pas est laissé.
    pub(crate) fn connues(&self) -> Vec<(String, u64)> {
        let connues = prendre(&self.0);
        let mut connues: Vec<(String, u64)> = connues
            .iter()
            .filter_map(|(chemin, empreinte)| Some((chemin.to_str()?.to_owned(), *empreinte)))
            .collect();
        connues.sort();
        connues
    }

    /// Ce qu'elle connaissait avant un arrêt ; ce qu'elle a lu depuis reste.
    pub(crate) fn connaitre(&self, connues: &[(String, u64)]) {
        let mut siennes = prendre(&self.0);
        for (chemin, empreinte) in connues {
            siennes.entry(PathBuf::from(chemin)).or_insert(*empreinte);
        }
    }

    /// La conversation a déjà lu ou écrit ce fichier.
    pub(crate) fn connait(&self, chemin: &Path) -> bool {
        prendre(&self.0).contains_key(&plus_proche_reel(chemin))
    }

    /// `contenu`, le texte de `chemin` aujourd'hui, n'est pas celui que la conversation connaît. Un fichier qu'elle n'a
    /// jamais lu n'a pas changé pour elle.
    pub(crate) fn a_change(&self, chemin: &Path, contenu: &str) -> bool {
        prendre(&self.0)
            .get(&plus_proche_reel(chemin))
            .is_some_and(|connue| *connue != empreinte(contenu))
    }

    /// La même question, le fichier lu sur le disque. Absent ou illisible, il n'y a rien à protéger.
    pub(crate) fn a_change_sur_le_disque(&self, chemin: &Path) -> bool {
        self.connait(chemin) && fs::read(chemin).is_ok_and(|octets| self.a_change(chemin, &octets::texte(&octets)))
    }
}

/// Les empreintes de chaque conversation, gardées tant qu'Axolithe tourne.
#[derive(Debug, Default)]
pub struct Registre(Mutex<HashMap<String, Arc<Empreintes>>>);

impl Registre {
    pub fn de(&self, conversation: &str) -> Arc<Empreintes> {
        let mut toutes = prendre(&self.0);
        if toutes.len() >= CONVERSATIONS && !toutes.contains_key(conversation) {
            toutes.retain(|_, siennes| Arc::strong_count(siennes) > 1);
        }
        toutes.entry(conversation.to_owned()).or_default().clone()
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn seules_les_fins_de_ligne_ne_changent_pas_l_empreinte() {
        assert_eq!(empreinte("a\nb\n"), empreinte("a\r\nb\r\n"));
        assert_eq!(empreinte("a\r\nb\n"), empreinte("a\nb\n"));
        for autre in ["a\nb", "a\n\nb\n", "ab\n", ""] {
            assert_ne!(empreinte(autre), empreinte("a\nb\n"), "{autre:?}");
        }
    }

    #[test]
    fn un_fichier_remis_reste_connu_sans_le_devenir() {
        let temp = tempfile::tempdir().unwrap();
        let (lu, jamais) = (temp.path().join("lu.html"), temp.path().join("jamais.html"));
        let empreintes = Empreintes::default();
        empreintes.noter(&lu, "deux");
        fs::write(&lu, "un").unwrap();
        assert!(empreintes.a_change_sur_le_disque(&lu));
        empreintes.redevenu(&lu, b"un");
        assert!(!empreintes.a_change_sur_le_disque(&lu));
        empreintes.redevenu(&jamais, b"un");
        assert!(!empreintes.connait(&jamais));
    }

    #[test]
    fn trop_de_conversations_ne_font_pas_oublier_celle_qui_travaille() {
        let registre = Registre::default();
        let ouverte = registre.de("ouverte");
        for rang in 0..2 * CONVERSATIONS {
            registre.de(&rang.to_string());
        }
        assert!(Arc::ptr_eq(&ouverte, &registre.de("ouverte")));
        assert!(prendre(&registre.0).len() <= CONVERSATIONS);
    }
}
