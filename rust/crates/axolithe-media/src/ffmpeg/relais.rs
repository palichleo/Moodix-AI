//! Un film écrit par morceaux : chaque morceau est un FFmpeg qui rend ses images brutes sur sa sortie, l'une après
//! l'autre versées dans l'entrée d'un seul FFmpeg qui encode. L'image est celle d'un seul grand graphe, à l'octet près ;
//! la mémoire est celle de quelques morceaux, pas du film entier (mesuré sur FFmpeg 7.0 : 200 plans ouverts ensemble
//! tenaient 19 Go, chaque clip décodé d'avance pendant que les autres s'ouvraient).

use std::collections::VecDeque;
use std::ffi::OsString;
use std::path::Path;

use axolithe_core::Annulation;
use axolithe_machine::processus::{self, Commande, Enfant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::task::JoinHandle;

use super::{Echec, Lancement, garder_les_erreurs, raison_de};

/// Ce qui passe d'un tuyau à l'autre en une fois.
const VERSE: usize = 1024 * 1024;

/// Les morceaux prêts d'avance, celui qu'on verse compris : un FFmpeg met une demi-seconde à rendre sa première image, le
/// temps d'encoder un morceau de plans courts.
const EN_PISTE: usize = 3;

/// Un FFmpeg du relais, et ce qu'il dit de ses erreurs.
struct Coureur {
    enfant: Enfant,
    erreurs: Option<JoinHandle<String>>,
}

impl Coureur {
    async fn partir(
        programme: &Path,
        arguments: &[OsString],
        priorite_basse: bool,
        entree: bool,
    ) -> Result<Coureur, Echec> {
        let mut commande = Commande::new(programme).arguments(arguments);
        if priorite_basse {
            commande = commande.priorite_basse();
        }
        if entree {
            commande = commande.avec_entree();
        }
        let mut enfant = processus::lancer(commande).await.map_err(Echec::Lancement)?;
        let erreurs = garder_les_erreurs(enfant.erreurs());
        Ok(Coureur {
            enfant,
            erreurs: Some(erreurs),
        })
    }

    /// Attend sa fin ; finie en erreur, pourquoi.
    async fn finir(&mut self, ecrit_dans: Option<&Path>) -> Result<(), Echec> {
        let fin = self.enfant.attendre().await.map_err(Echec::Lancement)?;
        let erreurs = match self.erreurs.take() {
            Some(lecture) => lecture.await.unwrap_or_default(),
            None => String::new(),
        };
        if fin.success() {
            Ok(())
        } else {
            Err(raison_de(&erreurs, ecrit_dans))
        }
    }
}

/// Verse les images de chaque morceau (`morceaux` : ses arguments) dans l'entrée de `encodeur`. Les suivants sont
/// lancés pendant qu'il est versé : ils sont prêts quand vient leur tour, retenus par leur tuyau plein.
/// `progression(octets versés)` au fil de l'eau. Arrêté ou en erreur, plus aucun ne tourne au retour.
pub async fn relayer(
    programme: &Path,
    encodeur: &[OsString],
    morceaux: &[Vec<OsString>],
    lancement: Lancement<'_>,
    annulation: &Annulation,
    mut progression: impl FnMut(u64),
) -> Result<(), Echec> {
    if annulation.est_annulee() {
        return Err(Echec::Annule);
    }
    let basse = lancement.priorite_basse;
    let mut bout = Coureur::partir(programme, encodeur, basse, true).await?;
    let mut en_piste: VecDeque<Coureur> = VecDeque::new();
    let travail = async {
        let mut entree = bout.enfant.entree();
        let mut tampon = vec![0u8; VERSE];
        let mut verses = 0u64;
        'relais: for rang in 0..morceaux.len() {
            for morceau in morceaux
                .iter()
                .skip(rang + en_piste.len())
                .take(EN_PISTE - en_piste.len())
            {
                en_piste.push_back(Coureur::partir(programme, morceau, basse, false).await?);
            }
            if let (Some(mut sortie), Some(entree)) = (en_piste[0].enfant.sortie(), entree.as_mut()) {
                loop {
                    let lus = sortie.read(&mut tampon).await.map_err(Echec::Lancement)?;
                    if lus == 0 {
                        break;
                    }
                    if entree.write_all(&tampon[..lus]).await.is_err() {
                        // L'encodeur s'est arrêté : c'est lui qui dit pourquoi.
                        break 'relais;
                    }
                    verses += lus as u64;
                    progression(verses);
                }
            }
            en_piste[0].finir(lancement.ecrit_dans).await?;
            en_piste.pop_front();
        }
        // Son entrée fermée : il finit son fichier.
        drop(entree);
        bout.finir(lancement.ecrit_dans).await
    };
    let borne = async {
        match lancement.delai {
            Some(delai) => tokio::time::timeout(delai, travail).await.unwrap_or(Err(Echec::Delai)),
            None => travail.await,
        }
    };
    let fait = tokio::select! {
        fait = borne => fait,
        () = annulation.annulee() => Err(Echec::Annule),
    };
    if fait.is_err() {
        for coureur in en_piste.iter_mut().chain([&mut bout]) {
            let _ = coureur.enfant.tuer().await;
        }
    }
    fait
}
