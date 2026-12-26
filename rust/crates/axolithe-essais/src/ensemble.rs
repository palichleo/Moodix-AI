//! Les programmes d'essais qui ont leur propre `main` (`harness = false` : ils se relancent en faux moteur) jouent leurs
//! essais ici, plusieurs à la fois, chacun sur son fil, comme le harnais de Rust. Une ligne `essai <nom> ... ok` ou
//! `ÉCHEC` par essai, puis `N essais, N échecs`. Les arguments filtrent les noms ; `AXOLITHE_ESSAIS_ENSEMBLE=1` les joue
//! un par un, pour chercher un raté.

use std::collections::VecDeque;
use std::process::ExitCode;
use std::sync::{Mutex, PoisonError};

/// Le plus d'essais à la fois.
const AU_PLUS_ENSEMBLE: usize = 6;

/// Ce qu'un essai fait. Il réussit, ou dit pourquoi non (rien, si sa panique l'a déjà dit).
type Jeu = Box<dyn FnOnce() -> Result<(), String> + Send>;

/// Un essai et son nom.
pub struct Essai {
    nom: &'static str,
    seul: bool,
    jeu: Jeu,
}

impl Essai {
    pub fn new(nom: &'static str, jeu: impl FnOnce() -> Result<(), String> + Send + 'static) -> Essai {
        Essai {
            nom,
            seul: false,
            jeu: Box::new(jeu),
        }
    }

    /// Il passe seul, après les autres : la raison s'écrit à côté de qui l'appelle.
    #[must_use]
    pub fn seul(mut self) -> Essai {
        self.seul = true;
        self
    }
}

/// Joue les essais que les arguments retiennent, et rend le code de sortie du programme.
pub fn jouer_les_essais(essais: Vec<Essai>) -> ExitCode {
    let filtres: Vec<String> = std::env::args_os()
        .skip(1)
        .filter_map(|argument| argument.into_string().ok())
        .filter(|argument| !argument.starts_with('-'))
        .collect();
    let ensemble = ensemble(std::env::var("AXOLITHE_ESSAIS_ENSEMBLE").ok().as_deref());
    // `println!` écrit la ligne d'un bloc, même quand deux essais finissent ensemble.
    let bilan = jouer(essais, &filtres, ensemble, &|ligne| println!("{ligne}"));
    println!("{} essais, {} échecs", bilan.joues, bilan.echoues.len());
    if bilan.echoues.is_empty() {
        ExitCode::SUCCESS
    } else {
        eprintln!("échoués : {:?}", bilan.echoues);
        ExitCode::FAILURE
    }
}

/// Combien à la fois, d'après la variable d'environnement.
fn ensemble(voulu: Option<&str>) -> usize {
    voulu
        .and_then(|voulu| voulu.trim().parse().ok())
        .unwrap_or(AU_PLUS_ENSEMBLE)
        .clamp(1, AU_PLUS_ENSEMBLE)
}

struct Bilan {
    joues: usize,
    echoues: Vec<&'static str>,
}

fn jouer(essais: Vec<Essai>, filtres: &[String], ensemble: usize, dire: &(dyn Fn(&str) + Sync)) -> Bilan {
    let (seuls, autres): (VecDeque<Essai>, VecDeque<Essai>) = essais
        .into_iter()
        .filter(|essai| filtres.is_empty() || filtres.iter().any(|filtre| essai.nom.contains(filtre.as_str())))
        .partition(|essai| essai.seul);
    let joues = seuls.len() + autres.len();
    let echoues = Mutex::new(Vec::new());
    for (file, a_la_fois) in [(autres, ensemble), (seuls, 1)] {
        let file = Mutex::new(file);
        let prendre = || file.lock().unwrap_or_else(PoisonError::into_inner).pop_front();
        std::thread::scope(|portee| {
            for _ in 0..a_la_fois {
                portee.spawn(|| {
                    while let Some(essai) = prendre() {
                        let nom = essai.nom;
                        match sur_son_fil(essai) {
                            Ok(()) => dire(&format!("essai {nom} ... ok")),
                            Err(raison) => {
                                let suite = if raison.is_empty() { "" } else { " : " };
                                dire(&format!("essai {nom} ... ÉCHEC{suite}{raison}"));
                                echoues.lock().unwrap_or_else(PoisonError::into_inner).push(nom);
                            }
                        }
                    }
                });
            }
        });
    }
    Bilan {
        joues,
        echoues: echoues.into_inner().unwrap_or_else(PoisonError::into_inner),
    }
}

/// L'essai sur un fil à son nom (sa panique le dit) : ce qu'il tient est rendu à la fin du fil, et sa panique n'arrête
/// que lui.
fn sur_son_fil(essai: Essai) -> Result<(), String> {
    let fil = std::thread::Builder::new()
        .name(essai.nom.to_string())
        .spawn(essai.jeu)
        .map_err(|cause| format!("aucun fil pour lui : {cause}"))?;
    fil.join().unwrap_or_else(|_| Err(String::new()))
}

#[cfg(test)]
mod essais {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use super::*;

    #[test]
    fn a_plusieurs_sans_en_perdre_et_le_seul_apres_les_autres() {
        let en_cours = Arc::new(AtomicUsize::new(0));
        let ensemble_vus = Arc::new(Mutex::new(Vec::new()));
        let essai = |nom: &'static str| {
            let (en_cours, vus) = (en_cours.clone(), ensemble_vus.clone());
            Essai::new(nom, move || {
                let avec_lui = en_cours.fetch_add(1, Ordering::SeqCst) + 1;
                vus.lock().unwrap().push((nom, avec_lui));
                // Les deux premiers s'attendent : ils tournent forcément ensemble.
                if nom.starts_with("deux") {
                    crate::attendre_ici("l'autre essai", || {
                        let lances = vus.lock().unwrap().len();
                        if lances >= 2 { Ok(()) } else { Err(lances) }
                    });
                }
                en_cours.fetch_sub(1, Ordering::SeqCst);
                assert_ne!(nom, "panique", "voulu");
                if nom == "refus" { Err("dit".into()) } else { Ok(()) }
            })
        };
        let essais = vec![
            essai("seul").seul(),
            essai("deux_a"),
            essai("deux_b"),
            essai("panique"),
            essai("refus"),
            essai("ecarte"),
        ];
        let lignes = Mutex::new(Vec::new());
        let filtres = ["seul", "deux", "panique", "refus"].map(String::from);
        let bilan = jouer(essais, &filtres, 2, &|ligne| {
            lignes.lock().unwrap().push(ligne.to_string())
        });
        let mut lignes = lignes.into_inner().unwrap();
        assert_eq!(lignes.last().unwrap(), "essai seul ... ok");
        lignes.sort();
        assert_eq!(
            lignes,
            [
                "essai deux_a ... ok",
                "essai deux_b ... ok",
                "essai panique ... ÉCHEC",
                "essai refus ... ÉCHEC : dit",
                "essai seul ... ok",
            ]
        );
        assert_eq!(bilan.joues, 5);
        assert_eq!(bilan.echoues.len(), 2);
        let vus = ensemble_vus.lock().unwrap();
        assert!(vus.iter().all(|(_, avec_lui)| *avec_lui <= 2));
        assert_eq!(*vus.last().unwrap(), ("seul", 1));
    }

    #[test]
    fn six_au_plus_un_au_moins() {
        assert_eq!(
            [None, Some("1"), Some(" 3 "), Some("0"), Some("40"), Some("x")].map(ensemble),
            [6, 1, 3, 1, 6, 6]
        );
    }
}
