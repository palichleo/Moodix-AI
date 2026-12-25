//! Modifier un fichier en remplaçant un passage (Agentix, `tools/edit.rs`). Le modèle voit et écrit des fins de
//! ligne `\n` ; le fichier garde les siennes. L'accord est demandé une fois la modification trouvée, juste avant
//! d'écrire (un passage manqué ne dérange personne) ; le niveau du fournisseur dit s'il faut vous le demander.

mod correspondances;

use std::fs;
use std::sync::Arc;

use futures_util::future::BoxFuture;
use serde::Deserialize;
use serde_json::Value;

use crate::accord::{Contexte, Demande, Genre, lecture_demandee};
use crate::changements::Suivi;
use crate::ecrit::Ecrit;
use crate::empreintes::{a_relire, seul_a_ecrire};
use crate::lignes::Lignes;
use crate::lire::lire_texte;
use crate::octets;
use crate::outil::{Echec, Outil, Rendu, Spec, lire_arguments, spec, texte};
use crate::workspace::{Chemin, Workspace};
use correspondances::{numerotees, occurrences, occurrences_par_lignes, occurrences_typographiques, piste, rangs};

pub struct Modifier {
    spec: Spec,
    workspace: Arc<Workspace>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Saisie {
    path: String,
    old_string: String,
    new_string: String,
    replace_all: Option<bool>,
}

impl Modifier {
    pub(crate) fn new(workspace: Arc<Workspace>) -> Self {
        Self {
            spec: spec(
                "edit",
                "Edit a file by finding and replacing exact text. When editing text from read output, preserve the exact indentation and omit the line-number prefix, such as `12: `. The edit fails if oldString is not found. By default oldString must identify a UNIQUE location: add more surrounding context to disambiguate, or set replaceAll to true to replace every occurrence.".into(),
                &[
                    ("path", "string", "File to edit", true),
                    ("oldString", "string", "Exact text to find and replace", true),
                    ("newString", "string", "Text to replace oldString with (must differ from oldString)", true),
                    ("replaceAll", "boolean", "Replace every occurrence of oldString. Defaults to false.", false),
                ],
            ),
            workspace,
        }
    }

    async fn modifier(&self, saisie: Saisie, contexte: &Contexte<'_>) -> Result<Rendu, Echec> {
        if saisie.old_string == saisie.new_string {
            return Err(Echec::new(
                "No changes to apply: oldString and newString are identical.",
            ));
        }
        if saisie.old_string.is_empty() {
            return Err(Echec::new(
                "oldString must not be empty. Use write to create or overwrite a file.",
            ));
        }
        let empreintes = &self.workspace.empreintes;
        let chemin = self.workspace.resoudre(&saisie.path)?;
        let absolu = &chemin.absolu;
        let a_ecrire = self.workspace.a_ecrire(absolu.clone());
        let obtenir = async |ecrit: Ecrit| {
            let demande = |chemin: &Chemin| Demande {
                outil: self.spec.nom.clone(),
                genre: Genre::Ecriture,
                detail: self.workspace.dit(&saisie.path, chemin),
                chemin: chemin.absolu.clone(),
                lieu: chemin.lieu,
                lecture_seule: false,
                supprime: false,
                continue_: false,
                ecrit: Some(Box::new(ecrit.clone())),
                deplacements: None,
            };
            contexte.obtenir_a(&self.workspace, &a_ecrire, demande).await
        };
        // Un serveur du réseau n'est joint qu'une fois l'écriture accordée.
        let accorde = !chemin.proche;
        if accorde {
            // Le fichier n’est pas encore lu : le passage demandé et ce qui le remplacera, tels que le modèle les dit.
            let ancien = &saisie.old_string;
            let ecrit = Ecrit::changement(ancien, std::slice::from_ref(&(0..ancien.len())), &saisie.new_string);
            drop(obtenir(ecrit).await?);
        }
        // Hors du Workspace, personne n'a accordé la lecture d'un fichier que la conversation n'a pas lu : un échec n'y
        // montre ni ses lignes ni les noms voisins, que le texte donne après une ligne vide.
        let lisible = accorde || !lecture_demandee(chemin.lieu) || empreintes.connait(absolu);
        let dit = |echec: Echec| match echec.0.split_once("\n\n") {
            Some((raison, _)) if !lisible => Echec::new(raison),
            Some(_) | None => echec,
        };
        lire_texte(&self.workspace, absolu, &saisie.path).map_err(dit)?;
        let rate = |erreur: &dyn std::fmt::Display| Echec(format!("Unable to write {}: {erreur}", saisie.path));
        let lus = fs::read(absolu).map_err(|erreur| rate(&erreur))?;
        let contenu = octets::texte(&lus);
        if empreintes.a_change(absolu, &contenu) {
            return Err(a_relire(&self.workspace.afficher(absolu)));
        }
        let vue = contenu.replace("\r\n", "\n");
        let cherche = saisie.old_string.replace("\r\n", "\n");
        let remplace = saisie.new_string.replace("\r\n", "\n");
        let mut trouvees = occurrences(&vue, &cherche);
        if trouvees.is_empty() {
            trouvees = occurrences_typographiques(&vue, &cherche);
        }
        if trouvees.is_empty() {
            trouvees = occurrences_par_lignes(&vue, &cherche);
        }
        if trouvees.is_empty() {
            let piste = piste(&vue, &cherche, &remplace)
                .map(|piste| format!("\n\n{piste}"))
                .unwrap_or_default();
            return Err(dit(Echec(format!(
                "Could not find oldString in {}. It must match exactly, including whitespace and indentation.{piste}",
                saisie.path
            ))));
        }
        if trouvees.len() > 1 && saisie.replace_all != Some(true) {
            return Err(Echec(format!(
                "Found {} matches for oldString, at {}, but expected exactly one. Add more surrounding context to make oldString unique, or set replaceAll to true to replace every occurrence.",
                trouvees.len(),
                rangs(&vue, &trouvees)
            )));
        }
        let mut resultat = String::with_capacity(vue.len() + remplace.len());
        let mut curseur = 0;
        for trouvee in &trouvees {
            resultat.push_str(&vue[curseur..trouvee.start]);
            resultat.push_str(&remplace);
            curseur = trouvee.end;
        }
        resultat.push_str(&vue[curseur..]);
        if resultat == vue {
            return Err(Echec(format!(
                "No changes to apply: the edit leaves {} unchanged.",
                saisie.path
            )));
        }
        let ecrit = octets::remplacer(&lus, &trouvees, &remplace)
            .map_err(|c| rate(&format!("the file is encoded in Windows-1252, which has no '{c}'")))?;
        // Demandée une fois le passage trouvé (un passage manqué ne dérange personne), dans le Workspace aussi.
        let _seul = if accorde {
            seul_a_ecrire()
        } else {
            obtenir(Ecrit::changement(&vue, &trouvees, &remplace)).await?
        };
        // Le temps de l'accord, le fichier a pu changer : la modification est faite sur l'ancien, elle l'effacerait.
        if fs::read(absolu).map_err(|erreur| rate(&erreur))? != lus {
            return Err(a_relire(&self.workspace.afficher(absolu)));
        }
        let affiche = self.workspace.afficher(absolu);
        let suivi = Suivi {
            temoin: contexte.temoin.as_deref(),
            dit: &affiche,
        };
        octets::ecrire(absolu, &ecrit, suivi).map_err(|erreur| rate(&erreur))?;
        empreintes.noter(absolu, &resultat);
        // Le passage changé, numéroté comme à la lecture, épargne une relecture.
        let premiere = vue[..trouvees[0].start].split('\n').count();
        let apres: Vec<&str> = resultat.split('\n').collect();
        let de = premiere.saturating_sub(3);
        let a = (premiere + remplace.split('\n').count().min(20) + 2).min(apres.len());
        Ok(Rendu::Ecriture {
            texte: format!(
                "Edited {affiche} ({} replacement{})\n\n{}",
                trouvees.len(),
                if trouvees.len() == 1 { "" } else { "s" },
                numerotees(&apres[de..a], de)
            ),
            lignes: Some(Lignes::entre(Some(&vue), &resultat)),
        })
    }
}

impl Outil for Modifier {
    fn spec(&self) -> &Spec {
        &self.spec
    }
    fn decrire(&self, arguments: &Value) -> String {
        texte(arguments, "path")
    }
    fn executer<'a>(&'a self, arguments: &'a Value, contexte: &'a Contexte<'a>) -> BoxFuture<'a, Result<Rendu, Echec>> {
        Box::pin(async move { self.modifier(lire_arguments(arguments)?, contexte).await })
    }
}
