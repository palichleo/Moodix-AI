//! Déplacer et renommer (`move`) : une liste en un appel, fichiers et dossiers, avec une seule demande d'accord. Rien n'est
//! jamais écrasé, et c'est le système qui le garantit (`axolithe_machine::renommer`) : un départ absent ou une arrivée prise
//! saute ce déplacement, les autres se font, et le modèle lit lesquels. Une commande `mv`, elle, écrase sans rien dire, et
//! Axolithe ne sait pas la défaire.
//!
//! D'un disque à l'autre, un fichier est copié sous un nom de travail, relu, mis à sa place, puis retiré de la sienne ; un
//! dossier est refusé. Un lien est déplacé lui-même, jamais ce qu'il désigne.

use std::fs;
use std::io::{self, Read as _};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use axolithe_core::Annulation;
use axolithe_core::fichiers::refus_passager;
use axolithe_machine::renommer;
use futures_util::future::BoxFuture;
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::accord::{Contexte, Demande, Genre};
use crate::changements::{Acte, Annonce, Arrivee, Etat, Issue, Nature, Temoin};
use crate::couche::{Couche, Ici, cle};
use crate::ecrit::Ecrit;
use crate::empreintes::seul_a_ecrire;
use crate::octets::nom_permis;
use crate::outil::{Echec, Outil, Rendu, Spec, lire_arguments};
use crate::workspace::{Lieu, Workspace};

mod demande;

pub use demande::Deplacements;
use demande::{Prevision, en_ligne};

/// Le nom de l'outil, tel que le modèle l'appelle.
pub const NOM: &str = "move";
/// Les déplacements d'un appel, au plus.
pub const DEPLACEMENTS_MAX: usize = 1000;
/// Les déplacements sautés que le modèle lit un par un.
const SAUTES_DITS: usize = 20;
/// Entre deux regards sur l'arrêt de l'utilisateur, ce qui se relit au plus d'une copie.
const MORCEAU: u64 = 16 * 1024 * 1024;
/// Ce qu'une liste lit au plus des fichiers déplacés, pour reconnaître plus tard ceux qui ont changé.
const LUS_MAX: u64 = 256 * 1024 * 1024;
/// Le temps qu'une liste passe au plus à attendre des fichiers tenus un instant par un autre programme.
const PATIENCE: Duration = Duration::from_secs(3);

/// Courte : elle part avec chaque message.
const DESCRIPTION: &str = "Move or rename files and folders, many in one call. Nothing is ever overwritten: a move whose source is missing or whose destination already exists is skipped and reported, the others are done, in order. Missing parent folders are created. Use it instead of a shell command: the user can undo it.";

pub struct Deplacer {
    spec: Spec,
    workspace: Arc<Workspace>,
}

#[derive(Deserialize)]
struct Saisie {
    moves: Vec<Paire>,
}

#[derive(Deserialize)]
struct Paire {
    #[serde(alias = "source", alias = "src")]
    from: String,
    #[serde(alias = "destination", alias = "dest")]
    to: String,
}

/// Un déplacement voulu, ses chemins entiers et tels qu'ils se disent.
#[derive(Debug, Clone)]
pub(crate) struct Voulu {
    pub de: PathBuf,
    pub vers: PathBuf,
    pub dit: [String; 2],
}

/// Pourquoi un déplacement n'a pas été fait.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Saute {
    Absent,
    /// Quelque chose se trouve à l'arrivée.
    Prise,
    MemePlace,
    /// Un dossier dans lui-même.
    DansLuiMeme,
    /// Un dossier, ou un lien, vers un autre disque.
    AutreDisque,
    /// Un fichier est à la place d'un de ses dossiers.
    SousUnFichier,
    /// L'utilisateur a arrêté la réponse avant lui.
    Arrete,
    /// Une règle d'Axolithe.
    Refuse(String),
    /// Le système l'a refusé : tenu par un autre programme, protégé… Peut-être pour un instant seulement.
    Systeme(String),
}

impl Saute {
    /// La raison que le modèle lit.
    fn dite(&self) -> &str {
        match self {
            Saute::Absent => "source not found",
            Saute::Prise => "destination already exists",
            Saute::MemePlace => "source and destination are the same",
            Saute::DansLuiMeme => "a folder cannot go inside itself",
            Saute::AutreDisque => "only files can go to another drive, not folders or links",
            Saute::Arrete => "stopped by the user",
            Saute::SousUnFichier => "a file has the name of its new folder",
            Saute::Refuse(raison) | Saute::Systeme(raison) => raison,
        }
    }
}

impl From<io::Error> for Saute {
    fn from(erreur: io::Error) -> Saute {
        if erreur.kind() == io::ErrorKind::NotFound {
            Saute::Absent
        } else if erreur.kind() == io::ErrorKind::AlreadyExists {
            Saute::Prise
        } else if cfg!(windows) && matches!(erreur.raw_os_error(), Some(32 | 33)) {
            // ERROR_SHARING_VIOLATION et ERROR_LOCK_VIOLATION.
            Saute::Systeme("in use by another program".into())
        } else {
            Saute::Systeme(erreur.to_string())
        }
    }
}

/// Le nom de travail d'une copie vers un autre disque, à côté de son arrivée : le même pour le même déplacement, donc
/// retrouvé après un arrêt ; à elle seule, donc jamais le fichier d'un autre.
pub(crate) fn copie_de(de: &Path, vers: &Path) -> Option<PathBuf> {
    let mut hacheur = Sha256::new();
    hacheur.update(de.as_os_str().as_encoded_bytes());
    hacheur.update([0]);
    hacheur.update(vers.as_os_str().as_encoded_bytes());
    let nom = hex::encode(hacheur.finalize());
    Some(vers.parent()?.join(format!(".{}.axolithe-copie", &nom[..24])))
}

/// `de` et `vers` ne diffèrent que par la casse, et sont la même chose pour ce disque.
fn seule_la_casse(couche: &Couche, de: &Path, vers: &Path) -> bool {
    let bas = |chemin: &Path| chemin.to_string_lossy().to_lowercase();
    if de == vers || bas(de) != bas(vers) {
        return false;
    }
    match (couche.ici(de), couche.ici(vers)) {
        (Ici::Vrai(de), Ici::Vrai(vers)) => {
            matches!((de.canonicalize(), vers.canonicalize()), (Ok(un), Ok(autre)) if un == autre)
        }
        (_, _) => cle(de) == cle(vers),
    }
}

/// Ce qui empêche `voulu`, d'après ce qui se voit sur le disque. Le système, lui, peut encore le refuser.
pub(crate) fn juger(couche: &Couche, voulu: &Voulu) -> Result<(), Saute> {
    let (de, vers) = (voulu.de.as_path(), voulu.vers.as_path());
    if de == vers {
        return Err(Saute::MemePlace);
    }
    let nature = couche.leger(de)?.nature;
    let casse = seule_la_casse(couche, de, vers);
    if nature == Nature::Dossier && !casse && cle(vers).starts_with(cle(de)) {
        return Err(Saute::DansLuiMeme);
    }
    nom_permis(vers).map_err(|erreur| Saute::Refuse(erreur.to_string()))?;
    // Dit d'avance pour ne pas créer de dossier en vain ; c'est le renommage qui garantit que rien n'est écrasé.
    match couche.leger(vers) {
        Ok(_) if !casse => return Err(Saute::Prise),
        Err(erreur) if erreur.kind() != io::ErrorKind::NotFound => return Err(erreur.into()),
        Ok(_) | Err(_) => {}
    }
    if couche.sous_un_fichier(vers) {
        return Err(Saute::SousUnFichier);
    }
    if nature != Nature::Fichier && !couche.meme_disque(de, vers) {
        return Err(Saute::AutreDisque);
    }
    Ok(())
}

/// Un fichier copié vers un autre disque, puis retiré de sa place une fois sa copie relue et nommée. Arrêté en route, il n'a pas
/// bougé. `verifier` : ce qui doit encore être vrai une fois la copie faite.
fn vers_un_autre_disque(
    de: &Path,
    vers: &Path,
    annulation: &Annulation,
    verifier: &dyn Fn() -> Result<(), Saute>,
) -> Result<(), Saute> {
    let infos = fs::symlink_metadata(de)?;
    if !infos.is_file() {
        return Err(Saute::AutreDisque);
    }
    let copie = copie_de(de, vers).ok_or(Saute::AutreDisque)?;
    let continuer = || {
        if annulation.est_annulee() {
            Err(Saute::Arrete)
        } else {
            Ok(())
        }
    };
    let lire = |chemin: &Path| -> Result<_, Saute> {
        let (fichier, mut hacheur) = (fs::File::open(chemin)?, Sha256::new());
        while io::copy(&mut (&fichier).take(MORCEAU), &mut hacheur)? > 0 {
            continuer()?;
        }
        Ok(hacheur.finalize())
    };
    let faite = (|| -> Result<(), Saute> {
        let copiee = renommer::copier(de, &copie, &|| !annulation.est_annulee());
        continuer()?;
        copiee?;
        // Sur le disque avant que l'original ne parte, et à sa date. (Un fichier en lecture seule l'est aussi copié : il ne
        // s'ouvrirait pas pour cela.)
        let droits = infos.permissions();
        if droits.readonly() {
            let mut ouverts = droits.clone();
            #[expect(
                clippy::permissions_set_readonly_false,
                reason = "la copie de travail seule ; ses droits lui sont rendus plus bas"
            )]
            ouverts.set_readonly(false);
            fs::set_permissions(&copie, ouverts)?;
        }
        let fichier = fs::OpenOptions::new().write(true).open(&copie)?;
        if let Ok(date) = infos.modified() {
            fichier.set_modified(date)?;
        }
        fichier.sync_all()?;
        drop(fichier);
        if lire(de)? != lire(&copie)? {
            return Err(Saute::Refuse("the copy differs from the original".into()));
        }
        fs::set_permissions(&copie, droits)?;
        let _seul = seul_a_ecrire();
        verifier()?;
        let ici = fs::symlink_metadata(de)?;
        if ici.len() != infos.len() || ici.modified().ok() != infos.modified().ok() {
            return Err(Saute::Refuse("changed while it was being copied".into()));
        }
        renommer::sans_ecraser(&copie, vers)?;
        if let Err(erreur) = fs::remove_file(de) {
            // L'original ne part pas : c'est la copie qui s'en va.
            fs::remove_file(vers)?;
            return Err(erreur.into());
        }
        Ok(())
    })();
    if faite.is_err() {
        let _ = fs::remove_file(&copie);
    }
    faite
}

/// Une liste en train de se faire : ce qu'elle peut encore lire et attendre.
struct EnRoute<'a> {
    a_lire: u64,
    patience: Duration,
    annulation: &'a Annulation,
}

impl EnRoute<'_> {
    /// Un déplacement. `verifier` : ce qui doit être vrai juste avant, pendant qu'aucun autre agent n'écrit. Rend ce qui est
    /// arrivé.
    fn un(&mut self, voulu: &Voulu, verifier: impl Fn() -> Result<(), Saute>) -> Result<Arrivee, Saute> {
        let (de, vers) = (voulu.de.as_path(), voulu.vers.as_path());
        let couche = Couche::default();
        juger(&couche, voulu)?;
        let manquants = couche.dossiers_manquants(vers);
        let fait = (|| {
            // Un dossier ne se crée pas non plus là où il ne faut pas.
            if !manquants.is_empty() {
                verifier()?;
            }
            if let Some(parent) = vers.parent() {
                fs::create_dir_all(parent).map_err(|erreur| Saute::Systeme(erreur.to_string()))?;
            }
            let mut essai = 0u32;
            loop {
                let seul = seul_a_ecrire();
                verifier()?;
                match renommer::sans_ecraser(de, vers) {
                    Ok(()) => return Ok(seul),
                    Err(erreur) if erreur.kind() == io::ErrorKind::CrossesDevices => {
                        drop(seul);
                        vers_un_autre_disque(de, vers, self.annulation, &verifier)?;
                        return Ok(seul_a_ecrire());
                    }
                    // Un antivirus, l'indexeur : tenu un instant.
                    Err(erreur) if essai < 3 && refus_passager(&erreur) && !self.patience.is_zero() => {
                        drop(seul);
                        essai += 1;
                        let pause = Duration::from_millis(25 * u64::from(essai)).min(self.patience);
                        self.patience -= pause;
                        std::thread::sleep(pause);
                    }
                    Err(erreur) => return Err(erreur.into()),
                }
            }
        })();
        // Regardé avant qu'un autre agent n'y écrive : c'est ce que ce déplacement-là a laissé.
        let _seul = match fait {
            Ok(seul) => seul,
            Err(saute) => {
                for dossier in manquants.iter().rev() {
                    let _ = fs::remove_dir(dossier);
                }
                return Err(saute);
            }
        };
        Ok(Arrivee {
            etat: Etat::lire(vers, &mut self.a_lire).ok(),
            dossiers: manquants,
        })
    }
}

/// Ce qui entoure chaque déplacement d'une liste, d'après son rang.
pub(crate) trait Autour {
    /// Avant d'y regarder.
    fn preparer(&self, _: usize) {}
    /// Ce qui doit être vrai juste avant de le faire, pendant qu'aucun autre agent n'écrit.
    fn verifier(&self, _: usize) -> Result<(), Saute> {
        Ok(())
    }
}

/// Une liste acceptée : chaque déplacement ne se fait que là où l'accord valait.
struct Accordee<'a> {
    workspace: &'a Workspace,
    voulus: &'a [Voulu],
    endroits: &'a [(PathBuf, Lieu)],
    refus: String,
}

impl Autour for Accordee<'_> {
    fn verifier(&self, rang: usize) -> Result<(), Saute> {
        if demande::encore_permis(self.workspace, &self.voulus[rang], self.endroits) {
            Ok(())
        } else {
            Err(Saute::Refuse(self.refus.clone()))
        }
    }
}

/// Fait la liste, dans l'ordre, chaque déplacement annoncé avant à `temoin`.
pub(crate) fn tout(
    voulus: &[Voulu],
    temoin: Option<&dyn Temoin>,
    annulation: &Annulation,
    autour: &dyn Autour,
) -> Vec<Result<(), Saute>> {
    let annonce: Option<Annonce> = temoin.map(|temoin| {
        let actes = voulus.iter().map(|voulu| Acte::Deplace {
            de: voulu.de.clone(),
            vers: voulu.vers.clone(),
            dit: voulu.dit.clone(),
            etat: Etat::leger(&voulu.de).ok(),
        });
        temoin.annoncer(actes.collect(), None)
    });
    // Une trace qui ne se garde pas n'arrête rien ici, pas même `remettre` : un déplacement ne fait rien disparaître.
    let mut en_route = EnRoute {
        a_lire: LUS_MAX,
        patience: PATIENCE,
        annulation,
    };
    let faits: Vec<Result<Arrivee, Saute>> = voulus
        .iter()
        .enumerate()
        .map(|(rang, voulu)| {
            if annulation.est_annulee() {
                return Err(Saute::Arrete);
            }
            autour.preparer(rang);
            en_route.un(voulu, || autour.verifier(rang))
        })
        .collect();
    if let Some(annonce) = annonce {
        annonce.finir(
            faits
                .iter()
                .map(|fait| match fait {
                    Ok(arrivee) => Issue::Fait(Some(arrivee.clone())),
                    Err(_) => Issue::PasFait,
                })
                .collect(),
        );
    }
    faits.into_iter().map(|fait| fait.map(|_| ())).collect()
}

impl Deplacer {
    pub fn new(workspace: Arc<Workspace>) -> Self {
        Self {
            spec: Spec {
                nom: NOM.into(),
                description: DESCRIPTION.into(),
                parametres: json!({
                    "additionalProperties": false,
                    "properties": {
                        "moves": {
                            "description": format!("The moves, at most {DEPLACEMENTS_MAX}"),
                            "items": {
                                "additionalProperties": false,
                                "properties": {
                                    "from": {"description": "File or folder to move", "type": "string"},
                                    "to": {"description": "Its full new path, name included", "type": "string"},
                                },
                                "required": ["from", "to"],
                                "type": "object",
                            },
                            "type": "array",
                        },
                    },
                    "required": ["moves"],
                    "type": "object",
                }),
            },
            workspace,
        }
    }

    async fn deplacer(&self, saisie: Saisie, contexte: &Contexte<'_>) -> Result<Rendu, Echec> {
        let nombre = saisie.moves.len();
        if nombre == 0 {
            return Err(Echec::new("moves must hold at least one {from, to}"));
        }
        if nombre > DEPLACEMENTS_MAX {
            return Err(Echec(format!(
                "moves holds {nombre} moves, at most {DEPLACEMENTS_MAX}: split the list. Nothing was moved."
            )));
        }
        // Mille chemins à chercher sur le disque : hors du fil des demandes, comme les déplacements.
        let ailleurs = |erreur: tokio::task::JoinError| Echec(erreur.to_string());
        let workspace = self.workspace.clone();
        let (moves, lus, prevision) = tokio::task::spawn_blocking(move || {
            let lus: Vec<Result<Voulu, Saute>> = saisie.moves.iter().map(|paire| voulu(&workspace, paire)).collect();
            let prevision = demande::prevoir(&workspace, &lus);
            (saisie.moves, lus, prevision)
        })
        .await
        .map_err(ailleurs)?;
        // Rien à faire ne se demande pas. Ce que le système refuse à l'instant, il le permettra peut-être dans un autre.
        let Prevision {
            demande,
            issues,
            places,
        } = prevision;
        if let Some(prevus) = issues
            && !prevus
                .iter()
                .any(|prevu| matches!(prevu, Ok(()) | Err(Saute::Systeme(_))))
        {
            return dit_au_modele(&moves, &prevus);
        }
        let Some((chemin, lieu)) = demande.endroits.first().cloned() else {
            return Err(Echec::new("moves must hold at least one {from, to}"));
        };
        let ecrits = moves.iter().map(|paire| [paire.from.clone(), paire.to.clone()]);
        let lignes = demande::lignes(&places, ecrits, demande.dossier.as_deref());
        let detail = match (lus.first(), places.first()) {
            (Some(Ok(voulu)), Some(Some([de, vers]))) => dite(
                &self.workspace.nommer(&moves[0].from, &voulu.de, de),
                &self.workspace.nommer(&moves[0].to, &voulu.vers, vers),
                nombre,
            ),
            (_, _) => dite(&moves[0].from, &moves[0].to, nombre),
        };
        let endroits = demande.endroits.clone();
        let demande = Demande {
            outil: NOM.into(),
            genre: Genre::Ecriture,
            detail,
            chemin,
            lieu,
            lecture_seule: false,
            supprime: false,
            ecrit: Some(Box::new(Ecrit::entier(&lignes))),
            deplacements: Some(Box::new(demande)),
            continue_: false,
        };
        let refus = demande.refus().0;
        contexte.obtenir(demande).await?;
        let (temoin, annulation) = (contexte.temoin.clone(), contexte.annulation.clone());
        let (workspace, voulus) = (
            self.workspace.clone(),
            lus.iter().flatten().cloned().collect::<Vec<_>>(),
        );
        let faits = tokio::task::spawn_blocking(move || {
            let accordee = Accordee {
                workspace: &workspace,
                voulus: &voulus,
                endroits: &endroits,
                refus,
            };
            tout(&voulus, temoin.as_deref(), &annulation, &accordee)
        })
        .await
        .map_err(ailleurs)?;
        for (voulu, _) in lus.iter().flatten().zip(&faits).filter(|(_, fait)| fait.is_ok()) {
            self.workspace.empreintes.deplacer(&voulu.de, &voulu.vers);
        }
        let mut faits = faits.into_iter();
        let bilan: Vec<Result<(), Saute>> = lus
            .into_iter()
            .map(|lu| lu.and_then(|_| faits.next().unwrap_or(Err(Saute::Arrete))))
            .collect();
        dit_au_modele(&moves, &bilan)
    }
}

/// Les chemins entiers d'une paire ; l'erreur : une règle d'Axolithe la refuse.
fn voulu(workspace: &Workspace, paire: &Paire) -> Result<Voulu, Saute> {
    let refuse = |echec: Echec| Saute::Refuse(echec.0);
    let de = workspace.entier(&paire.from).map_err(refuse)?;
    let mut vers = workspace.entier(&paire.to).map_err(refuse)?;
    // « images/ » : dedans, sous le même nom.
    if paire.to.trim_end().ends_with(['/', '\\'])
        && let Some(nom) = de.file_name()
    {
        vers.push(nom);
    }
    if cle(workspace.depart()).starts_with(cle(&de)) {
        return Err(Saute::Refuse("the working directory itself cannot move".into()));
    }
    if workspace.tient_un_secret(&de) {
        return Err(Saute::Refuse("it holds Axolithe's own data, which cannot move".into()));
    }
    Ok(Voulu {
        dit: [workspace.afficher(&de), workspace.afficher(&vers)],
        de,
        vers,
    })
}

/// Une ligne pour la demande et l'étape : le premier, et combien d'autres.
fn dite(de: &str, vers: &str, nombre: usize) -> String {
    let autres = match nombre {
        0 | 1 => String::new(),
        nombre => format!(" (+{})", nombre - 1),
    };
    format!("{} → {}{autres}", en_ligne(de), en_ligne(vers))
}

/// Ce que le modèle lit : combien sont faits, puis les premiers sautés, chacun avec sa raison, et leur nombre.
fn dit_au_modele(paires: &[Paire], bilan: &[Result<(), Saute>]) -> Result<Rendu, Echec> {
    let sautes: Vec<String> = paires
        .iter()
        .zip(bilan)
        .filter_map(|(paire, fait)| Some((paire, fait.as_ref().err()?)))
        .map(|(paire, raison)| format!("- {} -> {}: {}", paire.from.trim(), paire.to.trim(), raison.dite()))
        .collect();
    let faits = bilan.len() - sautes.len();
    if sautes.is_empty() {
        return Ok(Rendu::Texte(match faits {
            1 => format!("Moved {} to {}.", paires[0].from.trim(), paires[0].to.trim()),
            faits => format!("Moved all {faits}."),
        }));
    }
    let mut texte = format!("Moved {faits} of {}. Skipped {}:\n", bilan.len(), sautes.len());
    texte.push_str(&sautes[..sautes.len().min(SAUTES_DITS)].join("\n"));
    if sautes.len() > SAUTES_DITS {
        texte.push_str(&format!("\n… and {} more skipped.", sautes.len() - SAUTES_DITS));
    }
    if faits == 0 {
        Err(Echec(texte))
    } else {
        Ok(Rendu::Texte(texte))
    }
}

impl Outil for Deplacer {
    fn spec(&self) -> &Spec {
        &self.spec
    }
    fn decrire(&self, arguments: &Value) -> String {
        let moves = lire_arguments::<Saisie>(arguments).map_or_else(|_| Vec::new(), |saisie| saisie.moves);
        let premiere = moves.first();
        premiere.map_or_else(String::new, |une| dite(&une.from, &une.to, moves.len()))
    }
    fn executer<'a>(&'a self, arguments: &'a Value, contexte: &'a Contexte<'a>) -> BoxFuture<'a, Result<Rendu, Echec>> {
        Box::pin(async move { self.deplacer(lire_arguments(arguments)?, contexte).await })
    }
}

#[cfg(test)]
mod essais;
