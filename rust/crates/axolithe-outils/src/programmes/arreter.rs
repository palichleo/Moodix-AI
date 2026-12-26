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
        let ecrite = textes::ecrite(programme.sortie(None).position, &programme.fichier);
        match vue.etat {
            // Fini de lui-même juste avant : l'avis de sa fin le dit aussi.
            Etat::Fini(_) => Ok(Rendu::Texte(format!(
                "Program {numero} had already ended by itself. {ecrite}"
            ))),
            Etat::Arrete(_) => Ok(Rendu::Texte(format!(
                "Program {numero} is stopped, with everything it had started. {ecrite}"
            ))),
            // Au bout de `ARRET_MAX`, personne ne l'a vu finir.
            Etat::EnCours => Err(Echec(format!("Program {numero} is still running. {ecrite}"))),
        }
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

#[cfg(test)]
mod essais {
    use std::path::PathBuf;
    use std::sync::{Arc, Mutex};
    use std::time::Instant;

    use axolithe_core::Probleme;
    use tokio::sync::watch;

    use super::super::{Carnet, Lu, Neuf, Programme, Programmes, Vue};
    use super::*;

    struct Personne;

    impl Carnet for Personne {
        fn commencer<'a>(&'a self, _: &'a Neuf) -> BoxFuture<'a, Result<(u32, PathBuf), Probleme>> {
            Box::pin(async { Ok((1, PathBuf::new())) })
        }
        fn dossier(&self, _: &str) -> Option<PathBuf> {
            None
        }
        fn changer(&self, _: &Vue) {}
        fn finir<'a>(&'a self, _: &'a Vue, _: Option<&'a str>) -> BoxFuture<'a, ()> {
            Box::pin(async {})
        }
    }

    /// Personne ne suit ce programme : il ne finit jamais, quoi qu'on lui demande.
    #[tokio::test]
    async fn un_programme_qui_ne_s_arrete_pas_n_est_pas_dit_arrete() {
        let programmes = Programmes::new(Arc::new(Personne));
        let programme = Programme {
            neuf: Neuf {
                conversation: "c".into(),
                commande: "sourd".into(),
                dossier: String::new(),
                depuis: String::new(),
                automatique: false,
            },
            numero: 1,
            fichier: PathBuf::from("1.log"),
            debut: Instant::now(),
            lu: Mutex::new(Lu::default()),
            arret: watch::Sender::new(None),
            fini: watch::Sender::new(false),
        };
        super::super::garde(&programmes.0.vivants).push(Arc::new(programme));
        let dit = Arreter::new(programmes.pour("c")).arreter(1).await;
        assert_eq!(
            dit,
            Err(Echec::new(
                "Program 1 is still running. It wrote 0 bytes; its output is in 1.log."
            ))
        );
    }
}
