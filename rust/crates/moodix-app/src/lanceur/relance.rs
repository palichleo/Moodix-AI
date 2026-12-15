//! `moodix relancer` : lancé à part par le serveur (`POST /api/relaunch`), il attend que celui-ci ne fasse plus rien
//! (une minute au plus), l'arrête, puis lance le suivant sur le même port et le même dossier, conduit s'il l'était.
//! S'il ne le peut pas, le serveur reste ; la raison va au journal (il n'a pas de console où l'écrire).

use std::time::Duration;

use moodix_core::{Code, Probleme};

use super::{Cible, DEMARRAGE, Echec, Identite, Present, REPONSE, attendre, present, remplacer};

/// Le temps laissé à ce qui tourne pour finir avant la relance.
pub const ATTENTE_LIBRE: Duration = Duration::from_secs(60);

/// `redemarrer` : même si les fichiers n'ont pas changé (« Redémarrer »).
pub fn relancer(
    cible: &Cible,
    identite: &dyn Fn() -> Result<Identite, Probleme>,
    redemarrer: bool,
    controle: bool,
    attente_libre: Duration,
) -> Result<(), Echec> {
    let bref = match present(cible.port, REPONSE)? {
        Present::Moodix(bref) => *bref,
        Present::Muet => return Err(Probleme::new(Code::PortSansReponse).avec("port", cible.port).into()),
        Present::Personne => return Err(Code::InstanceChangeePendantRelance.into()),
    };
    let identite = identite()?;
    if bref.installation.as_deref() != Some(identite.installation.as_str()) {
        return Err(Code::MoodixAutreDossier.into());
    }
    let a_jour = bref.revision.as_deref() == Some(identite.revision.as_str()) && bref.version == identite.version;
    if a_jour && !redemarrer {
        return Ok(());
    }
    // Le suivant est conduit comme l'était celui-ci : la fenêtre le reprend.
    let controle = controle || bref.controle;
    remplacer(cible.port, bref, attente_libre)?;
    let mut enfant = cible
        .lancer(controle)
        .map_err(|erreur| Probleme::new(Code::MoodixNaPasPuDemarrer).avec("erreur", erreur))?;
    attendre(cible, None, DEMARRAGE, Some(&mut enfant), &|| false)?;
    Ok(())
}
