//! Montrer une maquette à l'utilisateur (`preview`) : une page HTML que le modèle a écrite avec `write`, gardée telle quelle,
//! avec les fichiers qu'elle nomme à côté d'elle (`voisins`), comme une version de la conversation, ouverte par une page d'Axolithe dans un cadre enfermé, et ce qui
//! n'y va pas rendu au modèle, avec la ligne de son fichier (`releve`). Son image ne lui est rendue que s'il la demande, et
//! s'il voit les images : la relire à chaque fois abîme autant qu'elle aide.
//!
//! L'outil ne garde ni ne dessine rien lui-même : `Vitrine`, donnée de l'extérieur, le fait. Il n'écrit nulle part dans le
//! projet, et demande le même accord que `read`. Ce qu'une maquette dit d'elle-même n'est que du texte rendu au modèle.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use axolithe_core::{Annulation, Probleme};
use futures_util::future::BoxFuture;
use serde::Deserialize;
use serde_json::Value;

use crate::accord::Contexte;
use crate::image::Images;
use crate::lire::lire_texte;
use crate::outil::{Echec, Outil, Rendu, Spec, lire_arguments, spec, texte};
use crate::workspace::Workspace;

pub mod balises;
pub mod integrer;
pub mod releve;
pub mod voisins;

use releve::Releve;
use voisins::{Voisin, autour};

/// Le nom de l'outil, tel que le modèle l'appelle.
pub const NOM: &str = "preview";

/// La taille de l'écran où la maquette s'ouvre, en pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Ecran {
    pub largeur: u32,
    pub hauteur: u32,
}

impl Ecran {
    const BUREAU: Ecran = Ecran {
        largeur: 1280,
        hauteur: 800,
    };

    /// La taille que le modèle a écrite : `390x844`, ou un mot ; absente, un écran d'ordinateur.
    fn lu(taille: Option<&str>) -> Result<Ecran, Echec> {
        let ecrite = taille.unwrap_or_default().trim().to_lowercase();
        let ecran = |largeur, hauteur| Ok(Ecran { largeur, hauteur });
        match ecrite.as_str() {
            "" | "desktop" => return Ok(Ecran::BUREAU),
            "phone" | "mobile" => return ecran(390, 844),
            "tablet" => return ecran(820, 1180),
            _ => {}
        }
        let mut cotes = ecrite.split(['x', '×', '*']).map(|cote| {
            let cote = cote.trim();
            cote.strip_suffix("px").unwrap_or(cote).trim().parse::<u32>()
        });
        match (cotes.next(), cotes.next(), cotes.next()) {
            (Some(Ok(largeur @ 240..=3840)), Some(Ok(hauteur @ 240..=2400)), None) => ecran(largeur, hauteur),
            _ => Err(Echec(format!(
                "size must look like 1280x800 (240 to 3840 wide, 240 to 2400 high), got \"{ecrite}\""
            ))),
        }
    }
}

/// Une version gardée : son numéro dans la conversation, et son rang parmi celles du même fichier.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Gardee {
    pub numero: u32,
    pub version: u32,
}

/// Ce qu'une page d'Axolithe a vu de la maquette.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Regard {
    pub releve: Releve,
    /// Son image, ou pourquoi elle n'a pas pu se faire.
    pub image: Result<PathBuf, String>,
}

/// Pourquoi personne n'a pu regarder la maquette.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Aveugle {
    /// Aucune page d'Axolithe n'est ouverte.
    SansPage,
    /// Elle est cachée (sa fenêtre est réduite) : le navigateur n'y dessine rien.
    Cachee,
    /// Aucune n'a répondu à temps.
    SansReponse,
    /// Son script tourne sans fin : la page l'a arrêtée.
    Arretee,
    /// Elle a voulu ouvrir une autre page : la sienne n'est plus là.
    Partie,
}

/// Qui garde les versions d'une conversation et les fait ouvrir.
pub trait Vitrine: Send + Sync {
    /// Garde `contenu`, celui du fichier `chemin`, et ses voisins.
    fn garder<'a>(
        &'a self,
        chemin: &'a Path,
        contenu: Vec<u8>,
        voisins: Vec<Voisin>,
        ecran: Ecran,
    ) -> BoxFuture<'a, Result<Gardee, Probleme>>;

    /// Fait ouvrir cette version par une page d'Axolithe.
    fn regarder<'a>(
        &'a self,
        gardee: Gardee,
        ecran: Ecran,
        annulation: &'a Annulation,
    ) -> BoxFuture<'a, Result<Regard, Aveugle>>;
}

/// La maquette montrée, pour l'application ; le modèle n'en lit que le texte rendu.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Montree {
    pub nom: String,
    pub gardee: Gardee,
    pub ecran: Ecran,
    /// Combien de défauts, ou pourquoi elle n'a pas été vérifiée.
    pub defauts: Result<u32, Aveugle>,
    /// Le modèle en a reçu l'image.
    pub regardee: bool,
}

pub struct Montrer {
    spec: Spec,
    workspace: Arc<Workspace>,
    images: Option<Arc<dyn Images>>,
    vitrine: Arc<dyn Vitrine>,
}

#[derive(Deserialize)]
struct Saisie {
    path: String,
    size: Option<String>,
    look: Option<bool>,
}

impl Montrer {
    pub fn new(workspace: Arc<Workspace>, images: Option<Arc<dyn Images>>, vitrine: Arc<dyn Vitrine>) -> Self {
        let mut parametres = vec![
            ("path", "string", "The .html file", true),
            (
                "size",
                "string",
                "Screen size, 1280x800 by default (390x844 for a phone)",
                false,
            ),
        ];
        if images.is_some() {
            parametres.push(("look", "boolean", "Also get a picture of it", false));
        }
        Self {
            spec: spec(NOM, DESCRIPTION.into(), &parametres),
            workspace,
            images,
            vitrine,
        }
    }

    /// Les fichiers à côté d'elle. Hors du Workspace, ceux que la conversation ne connaît pas se demandent une fois : leur dossier.
    async fn voisins(&self, fichier: &Path, html: &str, contexte: &Contexte<'_>) -> Result<Vec<Voisin>, Echec> {
        let trouve = autour(&self.workspace, fichier, html, &|_| false);
        let Some(dossier) = fichier.parent().filter(|_| trouve.a_demander) else {
            return Ok(trouve.voisins);
        };
        let dossier = self.workspace.a_lire(dossier.to_owned());
        let dit = self.workspace.afficher(&dossier.absolu);
        contexte
            .obtenir_la_lecture(&self.workspace, &dossier, NOM, &dit)
            .await?;
        Ok(autour(&self.workspace, fichier, html, &|_| true).voisins)
    }

    async fn montrer(&self, saisie: Saisie, contexte: &Contexte<'_>) -> Result<Rendu, Echec> {
        let ecran = Ecran::lu(saisie.size.as_deref())?;
        let chemin = self.workspace.resoudre(&saisie.path)?;
        let absolu = &chemin.absolu;
        let extension = absolu.extension().unwrap_or_default().to_ascii_lowercase();
        if extension != "html" && extension != "htm" {
            return Err(Echec(format!("preview shows .html files only: {}", saisie.path)));
        }
        // Le même accord que `read` : hors du Workspace, rien n'est lu avant.
        contexte
            .obtenir_la_lecture(&self.workspace, &chemin, NOM, &saisie.path)
            .await?;
        let texte = lire_texte(&self.workspace, absolu, &saisie.path).map_err(|echec| {
            // (Un petit modèle prend l'outil pour celui qui la dessine, et cherche le bon nom au lieu de l'écrire : mesuré.)
            if absolu.exists() {
                echec
            } else {
                Echec(format!("{}\n{A_ECRIRE}", echec.0))
            }
        })?;
        let contenu = fs::read(absolu).map_err(|erreur| Echec(format!("Unable to read {}: {erreur}", saisie.path)))?;
        if contenu.iter().all(u8::is_ascii_whitespace) {
            return Err(Echec(format!("File is empty: {}", saisie.path)));
        }
        let voisins = self.voisins(absolu, &texte, contexte).await?;
        let gardee = self
            .vitrine
            .garder(absolu, contenu, voisins, ecran)
            .await
            .map_err(|probleme| Echec(format!("Unable to keep the preview: {}", probleme.texte())))?;
        let vu = self.vitrine.regarder(gardee, ecran, contexte.annulation).await;
        let dite = format!(
            "{} (version {}, {}x{})",
            // Tel qu'il l'a écrit : ni plus long, ni un autre nom que le sien.
            saisie.path,
            gardee.version,
            ecran.largeur,
            ecran.hauteur
        );
        let mut montree = Montree {
            nom: absolu
                .file_name()
                .map_or_else(|| saisie.path.clone(), |nom| nom.to_string_lossy().into_owned()),
            gardee,
            ecran,
            defauts: vu
                .as_ref()
                .map(|regard| u32::try_from(regard.releve.defauts.len()).unwrap_or(u32::MAX))
                .map_err(|aveugle| *aveugle),
            regardee: false,
        };
        let regard = match vu {
            Ok(regard) => regard,
            Err(aveugle) => {
                let texte = match aveugle {
                    Aveugle::SansPage => {
                        format!("{dite} is shown to the user, but not checked: no Axolithe page is open to draw it.")
                    }
                    Aveugle::Cachee => {
                        format!(
                            "{dite} is shown to the user, but not checked: the Axolithe window is minimized or hidden."
                        )
                    }
                    Aveugle::SansReponse => {
                        format!(
                            "{dite} is shown to the user, but not checked: the Axolithe page did not answer in time."
                        )
                    }
                    Aveugle::Partie => format!(
                        "{dite} was closed: it tries to open another page (location or meta refresh). Keep it all in one page, then call preview again."
                    ),
                    Aveugle::Arretee => format!(
                        "{dite} was stopped: its script never ends (an infinite loop). Fix it, then call preview again."
                    ),
                };
                return Ok(Rendu::Apercu {
                    texte,
                    image: None,
                    montree: Box::new(montree),
                });
            }
        };
        let mut texte = format!("{dite} is shown to the user.\n{}", regard.releve.dit(ecran));
        let mut image = None;
        if let (Some(images), true) = (&self.images, saisie.look.unwrap_or(false)) {
            let copie = match regard.image {
                Ok(chemin) => images
                    .copie(&chemin, contexte.annulation)
                    .await
                    .map_err(|probleme| probleme.texte()),
                Err(raison) => Err(raison),
            };
            match copie {
                Ok(adresse) => {
                    montree.regardee = true;
                    image = Some(adresse);
                }
                Err(raison) => texte.push_str(&format!("\nNo picture: {raison}")),
            }
        }
        Ok(Rendu::Apercu {
            texte,
            image,
            montree: Box::new(montree),
        })
    }
}

/// Courte : elle part avec chaque message.
const DESCRIPTION: &str = "Show the user an .html mockup you already wrote, and get its layout problems by line. They see only what you show: call it after each write or edit. One self-contained file per screen: inline CSS, JS, SVG, no network.";

/// Ce que lit le modèle quand le fichier n'existe pas.
const A_ECRIRE: &str = "preview only shows a file that already exists. Create it with write, then call preview.";

impl Outil for Montrer {
    fn spec(&self) -> &Spec {
        &self.spec
    }
    fn decrire(&self, arguments: &Value) -> String {
        texte(arguments, "path")
    }
    fn executer<'a>(&'a self, arguments: &'a Value, contexte: &'a Contexte<'a>) -> BoxFuture<'a, Result<Rendu, Echec>> {
        Box::pin(async move { self.montrer(lire_arguments(arguments)?, contexte).await })
    }
}

#[cfg(test)]
mod essais;
