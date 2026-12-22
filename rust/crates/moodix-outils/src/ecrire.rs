//! Écrire un fichier entier (Agentix, `tools/write.rs`). L'accord est demandé avant d'écrire, où que ce soit : le
//! niveau du fournisseur dit s'il faut vous le demander.

use std::fs;
use std::sync::Arc;

use futures_util::future::BoxFuture;
use serde::Deserialize;
use serde_json::Value;

use crate::accord::{Contexte, Demande, Genre};
use crate::ecrit::Ecrit;
use crate::empreintes::{a_relire, seul_a_ecrire};
use crate::lignes::{self, Lignes};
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
                ecrit: Some(Box::new(Ecrit::entier(&saisie.content))),
            })
            .await?;
        // Le temps de l'accord, le fichier a pu changer.
        let _seul = seul_a_ecrire();
        if empreintes.a_change_sur_le_disque(absolu) {
            return Err(a_relire(&self.workspace.afficher(absolu)));
        }
        let existait = absolu.exists();
        let avant = lignes::avant(absolu);
        let rate = |erreur| Echec(format!("Unable to write {}: {erreur}", saisie.path));
        if let Some(parent) = absolu.parent() {
            fs::create_dir_all(parent).map_err(rate)?;
        }
        fs::write(absolu, &saisie.content).map_err(rate)?;
        empreintes.noter(absolu, &saisie.content);
        let nombre = saisie.content.lines().count();
        Ok(Rendu::Ecriture {
            texte: format!(
                "{} {} ({nombre} line{})",
                if existait { "Overwrote" } else { "Created" },
                self.workspace.afficher(absolu),
                if nombre == 1 { "" } else { "s" }
            ),
            lignes: avant.ok().map(|avant| Lignes::entre(avant.as_deref(), &saisie.content)),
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
