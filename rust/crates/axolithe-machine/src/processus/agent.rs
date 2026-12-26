//! Les commandes que le modèle a écrites (`Commande::de_l_agent`) : lesquelles tournent, et si le programme au bout
//! d'une connexion locale est l'une d'elles ou ce qu'elle a lancé, même détaché. Le système le dit : rien de ce que le
//! programme écrit (un en-tête, une clé) n'y compte.
//!
//! - Windows : le propriétaire de la connexion (la table TCP du système), cherché dans le Job de chaque commande.
//! - Linux : la connexion (`/proc/net/tcp`), cherchée parmi les fichiers ouverts des descendants de chaque gardien, qui
//!   adopte ce qu'une commande détache (`garde::ADOPTER`). Écrit et compilé, jamais essayé.
//! - Mac : rien ne le dit simplement ; toute connexion y est « autre ».
//!
//! Ce que cela ne voit pas : le travail demandé à un programme que la commande n'a pas lancé (ARCHITECTURE.md § 3).

#[cfg(target_os = "linux")]
mod linux;
#[cfg(any(target_os = "linux", test))]
mod proc;
#[cfg(windows)]
mod windows;

use std::net::{SocketAddr, SocketAddrV4};
use std::sync::{Mutex, MutexGuard, PoisonError};

/// Ce qui reconnaît l'arbre d'une commande : son Job, ou le numéro de son gardien.
#[cfg(windows)]
type Arbre = std::sync::Weak<super::windows::Travail>;
#[cfg(unix)]
type Arbre = u32;

/// Le système dit-il à coup sûr qu'une connexion vient d'une commande ? Tant que ce n'est pas le cas, aucune ne doit durer
/// (`axolithe_outils::programmes`). Linux s'y ajoutera une fois essayé ; Mac n'a rien pour le dire.
pub const RECONNUES: bool = cfg!(windows);

struct Registre {
    suivante: u64,
    commandes: Vec<(u64, Arbre)>,
}

static REGISTRE: Mutex<Registre> = Mutex::new(Registre {
    suivante: 0,
    commandes: Vec::new(),
});

fn registre() -> MutexGuard<'static, Registre> {
    REGISTRE.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Une commande suivie tant que ceci est tenu.
#[derive(Debug)]
pub(super) struct Suivie(u64);

impl Drop for Suivie {
    fn drop(&mut self) {
        registre().commandes.retain(|(numero, _)| *numero != self.0);
    }
}

fn ajouter(registre: &mut Registre, arbre: Arbre) -> Suivie {
    registre.suivante += 1;
    let numero = registre.suivante;
    registre.commandes.push((numero, arbre));
    Suivie(numero)
}

#[cfg(windows)]
pub(super) fn suivre(arbre: Arbre) -> Suivie {
    ajouter(&mut registre(), arbre)
}

/// Lance et suit d'un même geste : personne n'est jugé entre les deux.
#[cfg(unix)]
pub(super) fn suivre_au_lancement<T>(
    lancer: impl FnOnce() -> std::io::Result<(T, u32)>,
) -> std::io::Result<(T, u32, Suivie)> {
    let mut registre = registre();
    let (enfant, pid) = lancer()?;
    Ok((enfant, pid, ajouter(&mut registre, pid)))
}

/// Tue ce que la commande du gardien `gardien` a lancé, jusqu'à ce qu'il n'en reste rien.
#[cfg(unix)]
pub(super) fn tuer_les_descendants(gardien: u32) {
    #[cfg(target_os = "linux")]
    linux::tuer_les_descendants(gardien);
    // Ailleurs, rien ne retrouve ce qui a quitté le groupe.
    #[cfg(not(target_os = "linux"))]
    let _ = gardien;
}

/// Le programme au bout d'une connexion.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Programme {
    /// Une commande de l'agent, ou ce qu'elle a lancé.
    DeLAgent,
    Autre,
    /// Le système ne le dit pas : la connexion se ferme, ou son propriétaire se cache.
    Inconnu,
}

/// Une commande de l'agent tourne-t-elle ? Sinon, personne n'est à chercher.
pub fn commandes_en_cours() -> bool {
    !registre().commandes.is_empty()
}

/// Le programme qui a ouvert, depuis `client`, la connexion que `serveur` a reçue. Appel bloquant, de l'ordre de la
/// milliseconde.
pub fn au_bout_de(client: SocketAddr, serveur: SocketAddr) -> Programme {
    let commandes: Vec<Arbre> = registre().commandes.iter().map(|(_, arbre)| arbre).cloned().collect();
    if commandes.is_empty() {
        return Programme::Autre;
    }
    // Axolithe n'écoute que sur 127.0.0.1.
    let (Some(client), Some(serveur)) = (en_v4(client), en_v4(serveur)) else {
        return Programme::Inconnu;
    };
    #[cfg(windows)]
    {
        windows::au_bout_de(&commandes, client, serveur)
    }
    #[cfg(target_os = "linux")]
    {
        linux::au_bout_de(&commandes, client, serveur)
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        let _ = (client, serveur);
        Programme::Autre
    }
}

fn en_v4(adresse: SocketAddr) -> Option<SocketAddrV4> {
    match adresse {
        SocketAddr::V4(adresse) => Some(adresse),
        SocketAddr::V6(adresse) => Some(SocketAddrV4::new(adresse.ip().to_ipv4_mapped()?, adresse.port())),
    }
}
