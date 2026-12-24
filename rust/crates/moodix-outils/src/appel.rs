//! Un appel du modèle conduit jusqu'à ce qu'il lira (Agentix, `session/execute.rs`) : l'outil retrouvé, ses
//! arguments réparés, son résultat, ou la raison exacte de l'échec, qui est ce qui permet au modèle de se corriger.
//!
//! Les accords ne se demandent pas ici, comme chez Agentix, mais dans l'outil : une écriture n'est à demander que
//! hors du Workspace, ce qui ne se sait qu'une fois son chemin résolu. Ne pas relancer un appel refait à
//! l'identique revient à la boucle, qui voit les appels se suivre.

use std::sync::Arc;

use moodix_core::{Code, Probleme};
use serde_json::Value;

use crate::accord::Contexte;
use crate::arguments;
use crate::changements::Temoin;
use crate::commande;
use crate::dossiers::DuTour;
use crate::outil::{Outil, Rendu};
use crate::programmes::Acces;
use crate::programmes::arreter::{self, Arreter};
use crate::taille::coupure_avant;
use crate::workspace::Workspace;

/// Les noms que les modèles gardent d'autres outils, pris seulement quand aucun outil ne porte ce nom.
const ALIAS: &[(&str, &str)] = &[
    ("bash", "shell"),
    ("run", "shell"),
    ("exec", "shell"),
    ("ls", "read"),
    ("list", "read"),
    ("cat", "read"),
];

/// Ce que le modèle lira d'un appel.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Sortie {
    /// Le nom de l'outil retrouvé (celui que le modèle a écrit s'il n'existe pas).
    pub outil: String,
    /// Une ligne pour le journal : le chemin, la commande, ou le début des arguments.
    pub detail: String,
    pub rendu: Rendu,
    /// Vrai quand le rendu est une erreur (« Error: … »).
    pub echoue: bool,
}

/// `texte` coupé à `max` octets, suivi de « … » s'il l'a été.
fn couper(texte: &str, max: usize) -> String {
    if texte.len() <= max {
        texte.to_owned()
    } else {
        format!("{}…", &texte[..coupure_avant(texte, max)])
    }
}

/// Les outils donnés au modèle, sur un Workspace.
pub struct Boite {
    pub workspace: Arc<Workspace>,
    outils: Vec<Box<dyn Outil>>,
    consignes: String,
    consignes_d_un_sous_agent: String,
    /// Les dossiers de travail du projet par défaut ; rien ailleurs.
    dossiers: Option<DuTour>,
    /// Les outils que `avec_programmes` a remplacés, tels qu'un sous-agent les reçoit.
    sans_programmes: Vec<Box<dyn Outil>>,
}

impl Boite {
    pub fn new(workspace: Arc<Workspace>, outils: Vec<Box<dyn Outil>>) -> Self {
        Self {
            workspace,
            outils,
            consignes: String::new(),
            consignes_d_un_sous_agent: String::new(),
            dossiers: None,
            sans_programmes: Vec::new(),
        }
    }

    /// La même boîte, dont les commandes peuvent continuer après leur réponse, et l'outil qui les arrête à leur suite. Sans
    /// outil de commande, rien ne change.
    pub fn avec_programmes(mut self, acces: &Acces) -> Self {
        let Some(rang) = self.outils.iter().position(|outil| outil.spec().nom == commande::NOM) else {
            return self;
        };
        for outil in &mut self.outils {
            if let Some(durable) = outil.qui_dure(acces) {
                self.sans_programmes.push(std::mem::replace(outil, durable));
            }
        }
        self.outils.insert(rang + 1, Box::new(Arreter::new(acces.clone())));
        self
    }

    /// La boîte d'un sous-agent : rien de ce qu'il lance ne lui survit.
    pub fn sans_programmes(mut self) -> Self {
        for ancien in std::mem::take(&mut self.sans_programmes) {
            let nom = ancien.spec().nom.clone();
            if let Some(place) = self.outils.iter_mut().find(|outil| outil.spec().nom == nom) {
                *place = ancien;
            }
        }
        self.outils.retain(|outil| outil.spec().nom != arreter::NOM);
        self
    }

    /// La même boîte avec un outil de plus.
    pub fn avec(mut self, outil: Box<dyn Outil>) -> Self {
        self.outils.push(outil);
        self
    }

    /// La même boîte réduite aux outils `noms` (ceux d'un genre de sous-agent).
    pub fn seulement(mut self, noms: &[&str]) -> Self {
        self.outils.retain(|outil| noms.contains(&outil.spec().nom.as_str()));
        self
    }

    /// Avec les consignes de l'agent (`consignes::systeme`).
    pub fn avec_consignes(mut self, consignes: String) -> Self {
        self.consignes = consignes;
        self
    }

    /// Avec celles qu'un sous-agent recevra à leur place.
    pub fn avec_consignes_d_un_sous_agent(mut self, consignes: String) -> Self {
        self.consignes_d_un_sous_agent = consignes;
        self
    }

    /// Avec les dossiers de travail du projet par défaut : ce qu'ils disent au modèle suit ses consignes.
    pub fn avec_dossiers(mut self, dossiers: DuTour) -> Self {
        let depart = format!("- Working directory: {}", self.workspace.depart().display());
        let dite = self
            .consignes
            .replacen(&depart, &format!("{depart} (one folder per piece of work)"), 1);
        self.consignes = format!("{dite}\n\n{}", dossiers.consignes());
        self.consignes_d_un_sous_agent = format!(
            "{}\n\n{}",
            self.consignes_d_un_sous_agent,
            dossiers.consignes_d_un_sous_agent()
        )
        .trim_end()
        .to_owned();
        self.dossiers = Some(dossiers);
        self
    }

    /// Avec les consignes du projet (`projet::consignes`), à la toute fin de celles de l'agent et de ses sous-agents.
    pub fn avec_consignes_du_projet(mut self, projet: &str) -> Self {
        for consignes in [&mut self.consignes, &mut self.consignes_d_un_sous_agent] {
            *consignes = format!("{consignes}\n\n{projet}");
        }
        self
    }

    /// La fin du tour de la conversation principale, qui répondait à `demande` (`dossiers::DuTour::finir`).
    /// `temoin` : qui garde de quoi retirer les fiches écrites.
    pub fn finir_le_tour(&self, demande: &str, temoin: Option<&dyn Temoin>) -> std::io::Result<()> {
        self.dossiers
            .as_ref()
            .map_or(Ok(()), |dossiers| dossiers.finir(demande, temoin))
    }

    pub fn consignes_d_un_sous_agent(&self) -> &str {
        &self.consignes_d_un_sous_agent
    }

    /// Ce que le modèle apprend de l'agent dans ses consignes ; vide quand la boîte n'en a pas.
    pub fn consignes(&self) -> &str {
        &self.consignes
    }

    pub fn outils(&self) -> &[Box<dyn Outil>] {
        &self.outils
    }

    /// La liste `tools` de la demande au modèle.
    pub fn pour_le_modele(&self) -> Vec<Value> {
        self.outils.iter().map(|outil| outil.spec().pour_le_modele()).collect()
    }

    /// L'outil `nom` : le nom exact, puis sans tenir compte de la casse, puis un nom d'un autre outil.
    pub fn trouver(&self, nom: &str) -> Option<&dyn Outil> {
        let par = |voulu: &str| {
            self.outils
                .iter()
                .find(|outil| outil.spec().nom.eq_ignore_ascii_case(voulu))
        };
        self.outils
            .iter()
            .find(|outil| outil.spec().nom == nom)
            .or_else(|| par(nom))
            .or_else(|| par(ALIAS.iter().find(|(alias, _)| alias.eq_ignore_ascii_case(nom))?.1))
            .map(|outil| &**outil)
    }

    /// L'appel `nom(arguments)` refusé sans que l'outil soit appelé (`Demande::refus`) : ce que `appeler` en rendrait.
    pub fn refusee(&self, nom: &str, arguments: &str, refus: &str) -> Sortie {
        let outil = self.trouver(nom);
        let detail = outil.and_then(|outil| {
            let saisis = arguments::lire(arguments).ok()?;
            let saisis = arguments::reparer(saisis, &outil.spec().parametres).ok()?;
            Some(outil.decrire(&saisis)).filter(|detail| !detail.is_empty())
        });
        Sortie {
            outil: outil.map_or(nom, |outil| &outil.spec().nom).to_owned(),
            detail: detail.unwrap_or_else(|| couper(arguments, 200)),
            rendu: Rendu::Texte(format!("Error: {refus}")),
            echoue: true,
        }
    }

    /// Conduit l'appel `nom(arguments)`. Seul un arrêt de l'utilisateur n'est pas rendu au modèle : il est dit par
    /// `Code::OperationAnnulee`.
    pub async fn appeler(&self, nom: &str, arguments: &str, contexte: &Contexte<'_>) -> Result<Sortie, Probleme> {
        let echec = |outil: &str, detail: String, message: String| Sortie {
            outil: outil.to_owned(),
            detail,
            rendu: Rendu::Texte(message),
            echoue: true,
        };
        let Some(outil) = self.trouver(nom) else {
            let disponibles: Vec<&str> = self.outils.iter().map(|outil| outil.spec().nom.as_str()).collect();
            return Ok(echec(
                nom,
                couper(arguments, 200),
                format!(
                    "Error: unknown tool \"{nom}\". Available tools: {}.",
                    disponibles.join(", ")
                ),
            ));
        };
        let nom = outil.spec().nom.clone();
        let saisis =
            match arguments::lire(arguments).and_then(|saisis| arguments::reparer(saisis, &outil.spec().parametres)) {
                Ok(saisis) => saisis,
                Err(raison) => {
                    return Ok(echec(
                        &nom,
                        couper(arguments, 200),
                        format!("Error: invalid input for {nom}: {raison}"),
                    ));
                }
            };
        let detail = match outil.decrire(&saisis) {
            vide if vide.is_empty() => couper(&saisis.to_string(), 200),
            detail => detail,
        };
        let arrete = || Probleme::new(Code::OperationAnnulee).avec("outil", &nom);
        if contexte.annulation.est_annulee() {
            return Err(arrete());
        }
        let fait = outil.executer(&saisis, contexte).await;
        if contexte.annulation.est_annulee() {
            return Err(arrete());
        }
        Ok(match fait {
            Ok(Rendu::Texte(texte)) if texte.is_empty() => Sortie {
                outil: nom,
                detail,
                rendu: Rendu::Texte("(empty result)".into()),
                echoue: false,
            },
            Ok(rendu) => Sortie {
                outil: nom,
                detail,
                rendu,
                echoue: false,
            },
            Err(echoue) => echec(&nom, detail, format!("Error: {}", echoue.0)),
        })
    }
}

#[cfg(test)]
mod essais;
