//! Écrire un fichier entier (Agentix, `tools/write.rs`). L'accord est demandé avant d'écrire, où que ce soit : le
//! niveau du fournisseur dit s'il faut vous le demander.

use std::borrow::Cow;
use std::sync::Arc;

use futures_util::future::BoxFuture;
use serde::Deserialize;
use serde_json::Value;

use crate::accord::{Contexte, Demande, Genre};
use crate::changements::Suivi;
use crate::ecrit::Ecrit;
use crate::empreintes::{a_relire, seul_a_ecrire};
use crate::lignes::{self, Lignes};
use crate::lire::refuser_un_document;
use crate::octets;
use crate::outil::{Echec, Outil, Rendu, Spec, lire_arguments, spec, texte};
use crate::workspace::{Lieu, Workspace};

pub struct Ecrire {
    spec: Spec,
    workspace: Arc<Workspace>,
}

#[derive(Deserialize)]
struct Saisie {
    path: String,
    content: String,
}

/// `contenu` avec la marque de début (BOM) et les fins de ligne du fichier qu'il remplace : la lecture ne les montre pas au
/// modèle, qui ne peut pas les garder lui-même. Un script qui nomme son interprète (`#!`) ne marche qu'avec les siennes.
fn comme_avant<'a>(avant: Option<&str>, contenu: &'a str) -> Cow<'a, str> {
    let Some(avant) = avant.filter(|_| !contenu.starts_with("#!")) else {
        return Cow::Borrowed(contenu);
    };
    let marque = avant.starts_with('\u{feff}') && !contenu.starts_with('\u{feff}');
    let crlf = octets::en_crlf(avant) && !contenu.contains("\r\n");
    if !marque && !crlf {
        return Cow::Borrowed(contenu);
    }
    let lignes = if crlf {
        contenu.replace('\n', "\r\n")
    } else {
        contenu.to_owned()
    };
    Cow::Owned(if marque { format!("\u{feff}{lignes}") } else { lignes })
}

impl Ecrire {
    pub(crate) fn new(workspace: Arc<Workspace>) -> Self {
        Self {
            spec: spec(
                "write",
                "Create a file or completely replace its content. Parent directories are created. Prefer edit for targeted changes to an existing file.".into(),
                &[
                    ("path", "string", "Path of the file to write", true),
                    ("content", "string", "Full content to write to the file", true),
                ],
            ),
            workspace,
        }
    }

    async fn ecrire(&self, saisie: Saisie, contexte: &Contexte<'_>) -> Result<Rendu, Echec> {
        let chemin = self
            .workspace
            .placer(self.workspace.resoudre(&saisie.path)?, &saisie.content);
        let absolu = &chemin.absolu;
        // Un serveur du réseau n'est pas joint avant l'accord.
        let proche = chemin.lieu != Lieu::Reseau;
        if proche && absolu.is_dir() {
            return Err(Echec(format!("Path is a directory, not a file: {}", saisie.path)));
        }
        if proche {
            refuser_un_document(absolu, &saisie.path)?;
        }
        let empreintes = &self.workspace.empreintes;
        if proche && empreintes.a_change_sur_le_disque(absolu) {
            return Err(a_relire(&self.workspace.afficher(absolu)));
        }
        // Toujours demandée : dans le Workspace aussi, le niveau « Toujours demander » vous la pose.
        contexte
            .obtenir(Demande {
                outil: self.spec.nom.clone(),
                genre: Genre::Ecriture,
                detail: saisie.path.clone(),
                chemin: absolu.clone(),
                lieu: self.workspace.lieu_d_ecriture(absolu),
                lecture_seule: false,
                supprime: false,
                continue_: false,
                ecrit: Some(Box::new(Ecrit::entier(&saisie.content))),
                deplacements: None,
            })
            .await?;
        // Le temps de l'accord, le fichier a pu changer.
        let _seul = seul_a_ecrire();
        refuser_un_document(absolu, &saisie.path)?;
        if empreintes.a_change_sur_le_disque(absolu) {
            return Err(a_relire(&self.workspace.afficher(absolu)));
        }
        let existait = absolu.exists();
        let avant = lignes::avant(absolu);
        let rate = |erreur| Echec(format!("Unable to write {}: {erreur}", saisie.path));
        let affiche = self.workspace.afficher(absolu);
        let suivi = Suivi {
            temoin: contexte.temoin.as_deref(),
            dit: &affiche,
        };
        let contenu = comme_avant(avant.as_ref().ok().and_then(Option::as_deref), &saisie.content);
        octets::ecrire(absolu, contenu.as_bytes(), suivi).map_err(rate)?;
        empreintes.noter(absolu, &contenu);
        let nombre = saisie.content.lines().count();
        Ok(Rendu::Ecriture {
            texte: format!(
                "{} {affiche} ({nombre} line{})",
                if existait { "Overwrote" } else { "Created" },
                if nombre == 1 { "" } else { "s" }
            ),
            lignes: avant.ok().map(|avant| Lignes::entre(avant.as_deref(), &contenu)),
        })
    }
}

impl Outil for Ecrire {
    fn spec(&self) -> &Spec {
        &self.spec
    }
    fn decrire(&self, arguments: &Value) -> String {
        texte(arguments, "path")
    }
    fn executer<'a>(&'a self, arguments: &'a Value, contexte: &'a Contexte<'a>) -> BoxFuture<'a, Result<Rendu, Echec>> {
        Box::pin(async move { self.ecrire(lire_arguments(arguments)?, contexte).await })
    }
}
