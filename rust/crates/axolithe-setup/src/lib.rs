//! Axolithe, l'installeur et les mises à jour (étape 9).
//!
//! - `paquet` : le paquet d'une version pour un système (ZIP + manifeste : tailles, empreintes) ; le fabriquer,
//!   l'extraire en vérifiant chaque fichier, retrouver ce qui est abîmé.
//! - `canal` : le manifeste signé (Ed25519) d'un canal, lu chez GitHub Releases ; jamais de retour en arrière.
//! - `disposition`, `emplacements` : où Axolithe est installé, pour l'utilisateur seul ; tout redirigeable (essais).
//! - `chemins_longs` : un dossier trop profond pour Windows, refusé avant de commencer.
//! - `machine` : la machine reconnue, ce qui y marchera (par axolithe-machine et axolithe-engines).
//! - `installation`, `entretien`, `reprise`, `moteurs`, `integration` : installer (reprenable, défait s'il échoue),
//!   réparer, désinstaller, reprendre une ancienne version (en Node), les moteurs utiles à la machine, le système.
//! - `mise_a_jour` : la nouvelle version installée à côté, la bascule, le retour à celle d'avant.
//! - `source` : d'où vient le paquet (porté par l'installeur, posé à côté, ou téléchargé).
//! - `suite`, `souvenirs` : ce qu'il reste à installer après une coupure, et où sont les créations gardées par une
//!   désinstallation : un installeur rouvert le sait sans demander.
//! - `ouvert`, `local` : Axolithe ouvert, ce qu'il fait, le fermer proprement. `verrou` : une seule écriture à la fois.
//!
//! Les programmes : `installer-axolithe` (la fenêtre, ou le terminal), `axolithe-lanceur` (posé à la racine de
//! l'installation), `axolithe-publier` (la clé, le paquet, le manifeste signé).

pub mod assistant;
pub mod canal;
pub mod chemins_longs;
pub mod configuration;
pub mod disposition;
pub mod emplacements;
pub mod entretien;
#[cfg(feature = "fenetre")]
pub mod fenetre;
pub mod installation;
pub mod local;

pub mod integration;
pub mod machine;
pub mod mise_a_jour;
pub mod moteurs;
pub mod mots;
pub mod ouvert;
pub mod paquet;
pub mod parcours;
pub mod passage;
pub mod reprise;
pub mod source;
pub mod souvenirs;
pub mod suite;
pub mod sur;
pub mod verrou;
pub mod version;

#[cfg(test)]
pub(crate) mod essais_communs;

/// Une taille pour l'utilisateur : « 412 Go », « 1,2 Go », « 578 Mo ».
pub fn taille_en_mots(octets: u64) -> String {
    const GO: f64 = 1024.0 * 1024.0 * 1024.0;
    const MO: f64 = 1024.0 * 1024.0;
    let octets = octets as f64;
    let virgule = |valeur: f64| format!("{valeur:.1}").replace('.', ",");
    if octets >= 1024.0 * GO {
        format!("{} To", virgule(octets / (1024.0 * GO)))
    } else if octets >= 100.0 * GO {
        format!("{} Go", (octets / GO).round())
    } else if octets >= GO {
        format!("{} Go", virgule(octets / GO))
    } else {
        format!("{} Mo", (octets / MO).ceil())
    }
}

#[cfg(test)]
mod essais {
    #[test]
    fn les_tailles_se_disent_en_francais() {
        assert_eq!(super::taille_en_mots(412 * (1 << 30)), "412 Go");
        assert_eq!(super::taille_en_mots(1288 * (1 << 20)), "1,3 Go");
        assert_eq!(super::taille_en_mots(578 * (1 << 20)), "578 Mo");
    }
}
