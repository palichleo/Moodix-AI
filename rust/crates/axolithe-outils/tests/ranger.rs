//! Ranger sans écraser, et tout remettre comme avant : ce que les outils gardent de leurs changements (`changements`), ce que
//! défaire rend et refuse de toucher (`remettre`), et l'outil `move` (`deplacer`), sur de vrais dossiers temporaires.

#![allow(
    clippy::unwrap_used,
    clippy::panic,
    reason = "des aides d'essai, hors des fonctions d'essai où cfg(test) les permet"
)]

use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axolithe_core::Annulation;
use axolithe_outils::changements::{Acte, Annonce, Arrivee, Contenu, Issue, Temoin};
use axolithe_outils::deplacer::Deplacements;
use axolithe_outils::remettre::{ADefaire, Disque, Raison};
use axolithe_outils::{Accord, Boite, Contexte, Demande, Limites, Options, Workspace, outils_d_agent};
use futures_util::future::BoxFuture;
use serde_json::Value;

#[path = "ranger/deplacer.rs"]
mod deplacer;
#[path = "ranger/detours.rs"]
mod detours;
#[path = "ranger/ecritures.rs"]
mod ecritures;

/// Ce qu'un témoin d'essai a vu : chaque annonce, et son issue une fois dite.
#[derive(Default)]
struct Vu {
    annonces: Vec<(Vec<Acte>, Option<Vec<Issue>>)>,
    contenus: HashMap<String, Vec<u8>>,
    commandes: usize,
    finies: usize,
    /// Le disque où il garde est plein.
    plein: bool,
    /// Axolithe s'arrête avant de dire l'issue.
    coupe: bool,
}

/// Un témoin en mémoire.
#[derive(Clone, Default)]
struct EnMemoire(Arc<Mutex<Vu>>);

impl Temoin for EnMemoire {
    fn annoncer(&self, actes: Vec<Acte>, contenu: Option<&[u8]>) -> Annonce {
        let mut vu = self.0.lock().unwrap();
        // Annoncé avant d'être fait : le disque est encore comme avant.
        for acte in &actes {
            match acte {
                Acte::Ecrit { .. } | Acte::Retire { .. } => assert_ne!(acte.constater(), Issue::Fait(None)),
                Acte::Deplace { .. } | Acte::Rien { .. } => {}
            }
        }
        let sure = !vu.plein;
        if let Some(octets) = contenu.filter(|_| sure) {
            vu.contenus.insert(Contenu::de(octets).empreinte, octets.to_vec());
        }
        let rang = vu.annonces.len();
        vu.annonces.push((actes, None));
        let tous = self.0.clone();
        Annonce::new(sure, move |issues| {
            let mut vu = tous.lock().unwrap();
            if !vu.coupe {
                vu.annonces[rang].1 = Some(issues);
            }
        })
    }

    fn commande(&self) -> Box<dyn FnOnce() + Send> {
        let tous = self.0.clone();
        tous.lock().unwrap().commandes += 1;
        Box::new(move || tous.lock().unwrap().finies += 1)
    }
}

impl EnMemoire {
    /// Les actes faits depuis l'annonce `depuis`, dans l'ordre, chacun avec ce qu'il a laissé.
    fn faits(&self, depuis: usize) -> Vec<(Acte, Option<Arrivee>)> {
        let vu = self.0.lock().unwrap();
        vu.annonces[depuis..]
            .iter()
            .flat_map(|(actes, issues)| {
                let issues = issues
                    .clone()
                    .unwrap_or_else(|| actes.iter().map(Acte::constater).collect());
                actes.clone().into_iter().zip(issues)
            })
            .filter_map(|(acte, issue)| match issue {
                Issue::Fait(arrivee) => Some((acte, arrivee)),
                Issue::PasFait | Issue::Inconnu => None,
            })
            .collect()
    }

    fn annonces(&self) -> usize {
        self.0.lock().unwrap().annonces.len()
    }

    /// Défait tout ce qui a été fait depuis l'annonce `depuis`, le dernier d'abord ; ce que chacun est devenu.
    fn defaire(&self, depuis: usize) -> Vec<Result<(), Raison>> {
        let faits = self.faits(depuis);
        let lire = |contenu: &Contenu| {
            let vu = self.0.lock().unwrap();
            vu.contenus
                .get(&contenu.empreinte)
                .cloned()
                .ok_or_else(|| io::Error::from(io::ErrorKind::NotFound))
        };
        let jouer = |mut disque: Disque<'_>| -> Vec<Result<(), Raison>> {
            let un_a_un = faits.iter().rev().map(|(acte, arrivee)| {
                let a_defaire = a_defaire(acte, arrivee.as_ref());
                match acte {
                    Acte::Deplace { .. } => disque.deplacements(&[a_defaire], self).remove(0),
                    Acte::Ecrit { .. } | Acte::Retire { .. } | Acte::Rien { .. } => disque.ecriture(&a_defaire, self),
                }
            });
            un_a_un.collect()
        };
        // Prévu d'abord : la même chose, sans une annonce.
        let avant = self.annonces();
        let prevus = jouer(Disque::imagine(&lire));
        assert_eq!(self.annonces(), avant);
        let rendus = jouer(Disque::vrai(&lire));
        // (Un disque plein ne se sait qu'en écrivant.)
        if !self.0.lock().unwrap().plein {
            assert_eq!(prevus, rendus, "la prévision, puis ce qui s'est fait");
        }
        rendus
    }
}

fn a_defaire<'a>(acte: &'a Acte, arrivee: Option<&'a Arrivee>) -> ADefaire<'a> {
    ADefaire {
        acte,
        arrivee,
        commande: None,
        retrouve: false,
    }
}

/// Répond toujours `oui`, et retient chaque demande.
struct Repond {
    oui: bool,
    demandes: Mutex<Vec<Demande>>,
}

impl Repond {
    fn new(oui: bool) -> Repond {
        Repond {
            oui,
            demandes: Mutex::default(),
        }
    }

    fn demandes(&self) -> Vec<Demande> {
        self.demandes.lock().unwrap().clone()
    }
}

impl Accord for Repond {
    fn demander<'a>(&'a self, demande: &'a Demande) -> BoxFuture<'a, bool> {
        self.demandes.lock().unwrap().push(demande.clone());
        Box::pin(async move { self.oui })
    }
}

/// Un Workspace `travail`, un dossier voisin `ailleurs`, et le témoin de ce qui s'y change.
struct Monde {
    temp: tempfile::TempDir,
    temoin: EnMemoire,
}

impl Monde {
    fn new(fichiers: &[(&str, &[u8])]) -> Monde {
        let temp = tempfile::tempdir().unwrap();
        fs::create_dir_all(temp.path().join("travail")).unwrap();
        fs::create_dir_all(temp.path().join("ailleurs")).unwrap();
        let monde = Monde {
            temp,
            temoin: EnMemoire::default(),
        };
        for (chemin, contenu) in fichiers {
            let fichier = monde.a(chemin);
            fs::create_dir_all(fichier.parent().unwrap()).unwrap();
            fs::write(fichier, contenu).unwrap();
        }
        monde
    }

    /// Son dossier, ses noms en entier : celui de GitHub est donné par un nom court (« RUNNER~1 »).
    fn ici(&self) -> PathBuf {
        let reel = self.temp.path().canonicalize().unwrap();
        PathBuf::from(reel.to_str().unwrap().trim_start_matches(r"\\?\"))
    }

    fn racine(&self) -> PathBuf {
        self.ici().join("travail")
    }

    fn a(&self, chemin: &str) -> PathBuf {
        self.racine().join(chemin)
    }

    fn ailleurs(&self, chemin: &str) -> PathBuf {
        self.ici().join("ailleurs").join(chemin)
    }

    /// Un autre programme écrit, un instant après ce qui y était : deux écritures dans le même battement de l'horloge du système
    /// porteraient la même date.
    fn mettre(&self, chemin: &str, contenu: &str) {
        let avant = fs::metadata(self.a(chemin)).unwrap().modified().unwrap();
        fs::write(self.a(chemin), contenu).unwrap();
        let fichier = fs::File::options().write(true).open(self.a(chemin)).unwrap();
        fichier.set_modified(avant + Duration::from_millis(20)).unwrap();
    }

    fn lire(&self, chemin: &str) -> Option<Vec<u8>> {
        fs::read(self.a(chemin)).ok()
    }

    /// Tout ce que `travail` contient, dossiers compris, avec le contenu des fichiers.
    fn tout(&self) -> Vec<(String, Vec<u8>)> {
        fn descendre(racine: &Path, ici: &Path, tout: &mut Vec<(String, Vec<u8>)>) {
            for entree in fs::read_dir(ici).unwrap() {
                let chemin = entree.unwrap().path();
                let nom = chemin
                    .strip_prefix(racine)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/");
                if chemin.is_dir() {
                    tout.push((format!("{nom}/"), Vec::new()));
                    descendre(racine, &chemin, tout);
                } else {
                    tout.push((nom, fs::read(&chemin).unwrap()));
                }
            }
        }
        let mut tout = Vec::new();
        descendre(&self.racine(), &self.racine(), &mut tout);
        tout.sort();
        tout
    }

    fn boite(&self) -> Boite {
        self.boite_sur(Workspace::dossier(&self.racine()).unwrap())
    }

    fn boite_sur(&self, workspace: Workspace) -> Boite {
        outils_d_agent(Options {
            creation: false,
            workspace,
            limites: Limites {
                octets: 50 * 1024,
                dossier: None,
            },
            images: None,
            interprete: Some(axolithe_outils::commande::Interprete::detecter()),
            web: None,
            recherche: None,
        })
    }

    async fn avec(&self, boite: &Boite, outil: &str, arguments: Value, accord: &Repond) -> Result<String, String> {
        let annulation = Annulation::new();
        let contexte = Contexte {
            accord,
            annulation: &annulation,
            lanceur: None,
            messager: None,
            ecoute: None,
            temoin: Some(Arc::new(self.temoin.clone())),
        };
        let sortie = boite.appeler(outil, &arguments.to_string(), &contexte).await.unwrap();
        let texte = sortie.rendu.en_texte();
        if let Some(demande) = accord.demandes().last()
            && let (true, Some(liste)) = (accord.oui, &demande.deplacements)
        {
            assert_eq!(annonces(liste), faits(&texte, liste.total), "{texte}\n{liste:?}");
        }
        if sortie.echoue { Err(texte) } else { Ok(texte) }
    }

    async fn faire(&self, outil: &str, arguments: Value) -> Result<String, String> {
        self.avec(&self.boite(), outil, arguments, &Repond::new(true)).await
    }
}

/// Ce que la demande d'une liste annonce : combien bougeront, combien trouvent leur place prise, combien n'existent pas.
fn annonces(liste: &Deplacements) -> [usize; 3] {
    let bougent = liste.total - liste.pris - liste.absents - liste.refuses;
    [bougent, liste.pris, liste.absents]
}

/// Et ce qui s'est fait, d'après ce que le modèle en lit : les vingt premiers sautés ont leur raison ; dans ces essais, une
/// longue liste n'a que des départs absents.
fn faits(texte: &str, total: usize) -> [usize; 3] {
    let sautes = |raison: &str| texte.lines().filter(|ligne| ligne.ends_with(raison)).count();
    let non_dits = texte
        .rsplit_once("… and ")
        .and_then(|(_, reste)| reste.split(' ').next()?.parse::<usize>().ok())
        .unwrap_or_default();
    let bouges = match texte.strip_prefix("Error: ").unwrap_or(texte).split_once(" of ") {
        Some((debut, _)) => debut.trim_start_matches("Moved ").parse().unwrap(),
        None => total,
    };
    [
        bouges,
        sautes("destination already exists") + sautes("a file has the name of its new folder"),
        sautes("source not found") + non_dits,
    ]
}

/// `chemin` tenu par un autre programme : personne d'autre ne l'ouvre ni ne le déplace.
#[cfg(windows)]
fn tenir(chemin: &Path) -> fs::File {
    use std::os::windows::fs::OpenOptionsExt;
    fs::OpenOptions::new().read(true).share_mode(0).open(chemin).unwrap()
}

/// Une jonction (ou un lien) `lien` vers le dossier `vers`.
fn joindre(vers: &Path, lien: &Path) {
    #[cfg(unix)]
    std::os::unix::fs::symlink(vers, lien).unwrap();
    #[cfg(windows)]
    {
        let fait = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(lien)
            .arg(vers)
            .output()
            .unwrap();
        assert!(fait.status.success(), "{}", String::from_utf8_lossy(&fait.stderr));
    }
}

fn en_lecture_seule(chemin: &Path, oui: bool) {
    let mut droits = fs::metadata(chemin).unwrap().permissions();
    droits.set_readonly(oui);
    fs::set_permissions(chemin, droits).unwrap();
}
