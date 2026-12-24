//! L'outil d'arrêt : le modèle arrête par son numéro un programme de sa conversation. Aucun accord n'est demandé : il
//! n'arrête que ce qui a été lancé pour lui.

use futures_util::future::BoxFuture;
use serde::Deserialize;
use serde_json::Value;

use super::{Acces, Cause, Etat, textes};
use crate::accord::Contexte;
use crate::outil::{Echec, Outil, Rendu, Spec, lire_arguments, spec};

pub const NOM: &str = "stop_program";

pub(crate) struct Arreter {
    spec: Spec,
    acces: Acces,
}

#[derive(Deserialize)]
struct Saisie {
    program: u32,
}

impl Arreter {
    pub(crate) fn new(acces: Acces) -> Self {
        Self {
            spec: spec(
                NOM,
                "Stop a program that runs in the background, with everything it started. Only for programs you started in this conversation and that are no longer needed.".into(),
                &[("program", "integer", "The number of the program", true)],
            ),
            acces,
        }
    }

    async fn arreter(&self, numero: u32) -> Result<Rendu, Echec> {
        let Acces {
            programmes,
            conversation,
        } = &self.acces;
        let programme = programmes.trouver(conversation, numero);
        let Some(programme) = programme else {
            let siens = self.acces.numeros();
            let siens = if siens.is_empty() {
                "none".to_owned()
            } else {
                textes::numeros(&siens)
            };
            return Err(Echec(format!(
                "No program {numero} is running in this conversation. Running now: {siens}."
            )));
        };
        let vue = programme.arreter(Cause::Modele).await;
        // Fini de lui-même juste avant : l'avis de sa fin le dit aussi.
        let dit = match vue.etat {
            Etat::Fini(_) => "had already ended by itself",
            Etat::Arrete(_) | Etat::EnCours => "is stopped, with everything it had started",
        };
        let ecrits = programme.sortie(None).position;
        Ok(Rendu::Texte(format!(
            "Program {numero} {dit}. {}",
            textes::ecrite(ecrits, &programme.fichier)
        )))
    }
}

impl Outil for Arreter {
    fn spec(&self) -> &Spec {
        &self.spec
    }
    /// La commande du programme visé : son numéro ne dit rien à l'utilisateur.
    fn decrire(&self, arguments: &Value) -> String {
        let numero = arguments["program"]
            .as_u64()
            .and_then(|numero| u32::try_from(numero).ok());
        numero
            .and_then(|numero| self.acces.commande(numero))
            .unwrap_or_else(|| arguments["program"].to_string())
    }
    fn executer<'a>(&'a self, arguments: &'a Value, _: &'a Contexte<'a>) -> BoxFuture<'a, Result<Rendu, Echec>> {
        Box::pin(async move {
            let Saisie { program } = lire_arguments(arguments)?;
            self.arreter(program).await
        })
    }
}
