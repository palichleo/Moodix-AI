//! Un mot d'une ligne de commande : ses parts telles qu'écrites, et ce que l'interprète en fera. Une variable y est
//! remplacée par toutes ses valeurs possibles : la règle juge les vrais mots, jamais leur écriture.

use std::collections::HashMap;

use super::boucles::Ouvertes;
use crate::workspace::maison;

/// Un motif de noms de fichiers (`*`, `?`, `[`) hors des guillemets : ce qu'il devient dépend du dossier.
pub(super) const MOTIF: char = '\u{1}';
/// Où une valeur sans guillemets se coupe en plusieurs mots.
const COUPE: char = '\u{2}';
/// Les signes que la règle garde pour elle : une ligne qui les contient ne se lit pas.
pub(super) const MARQUES: [char; 2] = [MOTIF, COUPE];
/// Les mots possibles d'un seul mot, au plus : au-delà, la ligne se demande.
const TROP: usize = 512;

/// Ce qui est pris de la valeur d'une variable.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Prise {
    /// `$nom`, `${nom}`.
    Entiere,
    /// `${nom%motif}` : son début.
    Debut,
    /// `${nom#motif}` : sa fin.
    Fin,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Part {
    /// Tel quel ; vrai entre guillemets ou échappé : jamais un motif.
    Texte(String, bool),
    /// Une variable ; vrai entre guillemets : sa valeur reste d'un seul tenant.
    Variable(String, Prise, bool),
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub(super) struct Mot(Vec<Part>);

impl Mot {
    pub(super) fn ajouter(&mut self, texte: &str, cite: bool) {
        match self.0.last_mut() {
            Some(Part::Texte(debut, meme)) if *meme == cite => debut.push_str(texte),
            Some(_) | None => self.0.push(Part::Texte(texte.to_owned(), cite)),
        }
    }

    pub(super) fn ajouter_variable(&mut self, nom: String, prise: Prise, cite: bool) {
        self.0.push(Part::Variable(nom, prise, cite));
    }

    /// Le mot sans guillemets, ni échappement, ni variable : le seul qui puisse nommer une commande.
    pub(super) fn nu(&self) -> Option<&str> {
        match self.0.as_slice() {
            [Part::Texte(texte, false)] => Some(texte),
            _ => None,
        }
    }

    pub(super) fn a_une_variable(&self) -> bool {
        self.0.iter().any(|part| matches!(part, Part::Variable(..)))
    }

    /// Peut-il devenir plusieurs mots ? Une variable sans guillemets s'y coupe à ses espaces.
    pub(super) fn plusieurs(&self) -> bool {
        self.0.iter().any(|part| matches!(part, Part::Variable(_, _, false)))
    }

    /// Tous les mots que celui-ci peut devenir. Rien quand il y en a trop, quand une variable ne se devine pas, ou quand
    /// ses morceaux recomposent une substitution (`'$'`, puis `(…)`) : `test -v` la lancerait.
    pub(super) fn devient(&self, valeurs: &Valeurs) -> Option<Vec<String>> {
        let mut debuts = vec![String::new()];
        let mut seules = Vec::new();
        let mut barre = false;
        for part in &self.0 {
            let suites = match part {
                Part::Texte(texte, true) => vec![texte.clone()],
                Part::Texte(texte, false) => vec![valeurs.motifs(texte)],
                Part::Variable(nom, prise, true) => valeurs.de(nom, *prise)?,
                Part::Variable(nom, prise, false) => {
                    let siennes = valeurs.de(nom, *prise)?;
                    barre |= !valeurs.powershell && siennes.iter().any(|valeur| valeur.contains('\\'));
                    siennes.iter().map(|valeur| valeurs.coupee(valeur)).collect()
                }
            };
            if debuts.len() * suites.len() > TROP {
                return None;
            }
            debuts = debuts
                .iter()
                .flat_map(|debut| suites.iter().map(move |suite| format!("{debut}{suite}")))
                .collect();
            // PowerShell fait deux arguments de `'a'b`.
            if valeurs.powershell && self.0.len() > 1 {
                seules.extend(suites);
            }
        }
        let tous = debuts.iter().chain(&seules).flat_map(|mot| mot.split(COUPE));
        let tous: Vec<String> = tous.map(str::to_owned).collect();
        // Dans un motif, le shell ôte la barre qu'une variable apporte : `\-delet*` trouve `-delete`.
        if barre && tous.iter().any(|mot| mot.contains(MOTIF)) {
            return None;
        }
        (!tous.iter().any(|mot| mot.contains("$(") || mot.contains('`'))).then_some(tous)
    }

    /// Une variable sans guillemets y porte-t-elle des noms de fichiers ? Elle les coupe à leurs espaces : `vide -delete` en
    /// devient deux.
    pub(super) fn coupe_des_noms(&self, valeurs: &Valeurs) -> bool {
        let porte = |nom: &str| {
            let siennes = valeurs.boucles.get(nom);
            siennes.is_some_and(|siennes| siennes.iter().any(|valeur| valeur.contains(MOTIF)))
        };
        self.0
            .iter()
            .any(|part| matches!(part, Part::Variable(nom, _, false) if porte(nom)))
    }

    /// Les chemins que ce mot peut désigner, les variables de l'ordinateur lues. Rien avec une variable inconnue.
    pub(super) fn chemins(&self, valeurs: &Valeurs) -> Option<Vec<String>> {
        let mut lu = Mot::default();
        for part in &self.0 {
            match part {
                Part::Variable(nom, Prise::Entiere, _) if !valeurs.boucles.contains_key(nom) => {
                    let nom = nom.strip_prefix("env:").filter(|_| valeurs.powershell).unwrap_or(nom);
                    let valeur = match nom {
                        "HOME" => maison()?.to_string_lossy().into_owned(),
                        nom => std::env::var(nom).ok()?,
                    };
                    lu.ajouter(&valeur, true);
                }
                Part::Texte(..) | Part::Variable(..) => lu.0.push(part.clone()),
            }
        }
        lu.devient(valeurs)
    }
}

/// Une variable de l'ordinateur : un texte quelconque, vide quand elle n'existe pas. Seul compte son début : `/$TMP.serveur`
/// devient `//tmp.serveur`, et `$LOGONSERVER` nomme déjà un ordinateur (`\\PC`).
fn de_l_ordinateur(nom: &str, powershell: bool) -> Vec<String> {
    let valeur = std::env::var_os(nom).unwrap_or_default().to_string_lossy().into_owned();
    // Git Bash écrit `/c/…` et `/tmp` pour les dossiers de Windows, et se nomme lui-même.
    let du_shell = !powershell && ["HOME", "SHELL", "BASH"].contains(&nom);
    let mut valeurs: Vec<String> = vec!["x".into()];
    if powershell || (valeur.is_empty() && !du_shell) {
        valeurs.push(String::new());
    }
    let barre = |c: char| matches!(c, '/' | '\\');
    if valeur.starts_with(barre) && valeur[1..].starts_with(barre) {
        valeurs.push("//x".into());
    } else if valeur.starts_with(barre) || du_shell || (cfg!(windows) && !powershell && !valeur.is_empty()) {
        valeurs.push("/x".into());
    }
    valeurs
}

/// Ce que valent les variables d'une ligne : celles de ses boucles, d'après leur liste ; une autre vient de
/// l'ordinateur, que le modèle n'écrit pas : vide, ou un texte quelconque.
#[derive(Default)]
pub(super) struct Valeurs {
    pub(super) boucles: HashMap<String, Vec<String>>,
    /// Les boucles où se trouve la commande qu'on lit : hors de la sienne, une variable peut ne rien valoir.
    pub(super) ouvertes: Ouvertes,
    /// `$PWD`, tel que le shell l'écrit ; rien quand la ligne change de dossier.
    pub(super) ici: Option<Vec<String>>,
    pub(super) powershell: bool,
}

impl Valeurs {
    fn de(&self, nom: &str, prise: Prise) -> Option<Vec<String>> {
        // Celles que le shell écrit d'après la ligne (son dernier mot, ses dossiers), même quand une boucle porte leur nom.
        if !self.powershell && ["_", "IFS", "OLDPWD", "DIRSTACK", "dirstack"].contains(&nom) {
            return None;
        }
        let valeurs = match (self.boucles.get(nom), nom) {
            (Some(valeurs), _) if self.ouvertes.donne(nom) => valeurs.clone(),
            (Some(valeurs), _) => [&[String::new()], valeurs.as_slice()].concat(),
            (None, _) if prise != Prise::Entiere => return None,
            (None, _) if self.powershell => de_l_ordinateur(nom.strip_prefix("env:").unwrap_or(nom), true),
            (None, "PWD") => self.ici.clone()?,
            // Son texte.
            (None, nom) if nom != "BASH_VERSION" && (nom.starts_with("BASH_") || nom.starts_with("ZSH_")) => {
                return None;
            }
            (None, _) => de_l_ordinateur(nom, false),
        };
        if prise != Prise::Entiere && valeurs.iter().map(String::len).sum::<usize>() > TROP {
            return None;
        }
        let coupures = |valeur: &str| -> Vec<usize> {
            let debuts = valeur.char_indices().map(|(rang, _)| rang);
            debuts.chain([valeur.len()]).collect()
        };
        Some(match prise {
            Prise::Entiere => valeurs,
            Prise::Debut => valeurs
                .iter()
                .flat_map(|valeur| coupures(valeur).into_iter().map(|rang| valeur[..rang].to_owned()))
                .collect(),
            // La fin d'un nom de fichier que seul le dossier connaît.
            Prise::Fin if valeurs.iter().any(|valeur| valeur.contains(MOTIF)) => return None,
            Prise::Fin => valeurs
                .iter()
                .flat_map(|valeur| coupures(valeur).into_iter().map(|rang| valeur[rang..].to_owned()))
                .collect(),
        })
    }

    /// `texte`, ses motifs de noms marqués. PowerShell donne un motif tel quel à la commande.
    fn motifs(&self, texte: &str) -> String {
        if self.powershell {
            return texte.to_owned();
        }
        texte.replace(['*', '?', '['], MOTIF.encode_utf8(&mut [0; 4]))
    }

    /// Une valeur sans guillemets : coupée à ses espaces, ses motifs suivis. PowerShell ne fait ni l'un ni l'autre.
    fn coupee(&self, valeur: &str) -> String {
        if self.powershell {
            return valeur.to_owned();
        }
        self.motifs(&valeur.replace(char::is_whitespace, COUPE.encode_utf8(&mut [0; 4])))
    }
}
