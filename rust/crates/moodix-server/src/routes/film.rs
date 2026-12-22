//! Un film demandé dans le Chat, écrit ici (`moodix_boucle::film`) : le passage de l'arrangeur, ses textes d'aujourd'hui,
//! lu pendant qu'il s'écrit. Un plan écrit en entier est posé dans la bobine, puis dit, jamais avant ; ce qui coupe la
//! réponse laisse les plans déjà posés. « Tout autoriser » : le film complet part dans la file.

pub mod vue;

use std::time::Duration;

use futures_util::StreamExt;
use moodix_agent::film::plans;
use moodix_agent::passages::arrangeur::au_fil::AuFil;
use moodix_agent::passages::arrangeur::lecture::{self, PLAN_AJOUTS};
use moodix_agent::passages::arrangeur::{self, bobine::secondes_de_prise, demande};
use moodix_boucle::film::{AEcrire, Ecrit, PlanEcrit};
use moodix_core::file::{Acces, Demande as DemandeDePlace, Genre, Lieu, Politique};
use moodix_core::{Code, Probleme};
use moodix_distants::flux::Morceau;
use moodix_distants::{Demande as DemandeAuModele, Echec, Reponse};
use moodix_store::bobines::{self, modele};
use moodix_store::reglages::{self, Cle};
use moodix_store::{instants, texte::debut};
use serde_json::{Value, json};

use super::tours::{creations_du_projet, membres_du_projet, modele_actuel};
use crate::etat::Etat;

/// Le plus long silence du modèle au milieu d'un film.
const SILENCE: Duration = Duration::from_secs(90);

/// Le film, tel qu'il s'écrit.
struct EnTrain<'a> {
    etat: &'a Etat,
    film: &'a AEcrire,
    prises: Vec<Value>,
    /// Sa bobine, faite avec le premier plan : un film sans plan n'en laisse pas.
    bobine: Option<Value>,
    /// Les ajouts du modèle déjà lus, posés ou non.
    lus: usize,
    total: usize,
}

/// Écrit le film ; ses plans partent un à un par `film.plans`.
pub async fn ecrire(etat: &Etat, film: AEcrire) -> Result<Ecrit, Probleme> {
    let prises = creations_du_projet(etat, &film.projet, Some(film.conversation.clone())).await?;
    let mut en_train = EnTrain {
        etat,
        film: &film,
        prises,
        bobine: None,
        lus: 0,
        total: 0,
    };
    let coupe = en_train.ecrire().await.err();
    let mut ecrit = Ecrit {
        total: en_train.total,
        coupe,
        ..Ecrit::default()
    };
    let bobine = en_train
        .bobine
        .as_ref()
        .and_then(|b| b["id"].as_str())
        .map(str::to_string);
    if ecrit.coupe.is_none()
        && let Some(bobine) = bobine
        && moodix_create::execution::part_seule(&etat.createur.reglages().await)
    {
        match super::file::ajouter_le_film(etat, &film.conversation, &film.projet, &bobine).await {
            Ok(ajoutes) => {
                ecrit.en_file = ajoutes;
                super::file::dire(etat).await;
            }
            // Que des prises déjà faites : rien à créer, rien à dire.
            Err(probleme) if probleme.code == Code::FilmRienACreer => {}
            Err(probleme) => ecrit.retenu = Some(probleme.texte()),
        }
    }
    Ok(ecrit)
}

/// Une conversation vient de trouver son nom (`avant`, `renommee`) : le film qu'elle a écrit portait l'ancien, la demande
/// telle quelle ; sa bobine prend le nouveau. Pas celle que l'utilisateur a nommée depuis.
pub async fn renommer(etat: &Etat, avant: &Value, renommee: &Value) {
    let nom = nom_de(renommee["title"].as_str().unwrap_or_default());
    let messages = avant["messages"].as_array().map(Vec::as_slice).unwrap_or_default();
    let bobines_ecrites = messages
        .iter()
        .filter(|message| message["role"] == "tool")
        .filter_map(|message| moodix_agent::json::lire(message["content"].as_str()?))
        .filter(|resultat| resultat["status"] == "film_sent")
        .map(|resultat| resultat["bobine"].clone());
    for ecrite in bobines_ecrites {
        let (Some(projet), Some(id)) = (ecrite["project"].as_str(), ecrite["id"].as_str()) else {
            continue;
        };
        let ancien = nom_de(avant["title"].as_str().unwrap_or_default());
        let sienne = bobines::lire(&etat.base, projet, id).await;
        if ecrite["name"] != ancien || !sienne.is_ok_and(|bobine| bobine["name"] == ancien) {
            continue;
        }
        match bobines::renommer(&etat.base, projet, id, &json!(nom)).await {
            Ok(bobine) => super::bobines::dire(etat, projet, &bobine),
            Err(probleme) => tracing::warn!("bobine du film non renommée : {probleme}"),
        }
    }
}

/// Le nom d'une bobine d'après le titre de sa conversation.
fn nom_de(titre: &str) -> String {
    match debut(titre.trim(), 80).trim() {
        "" => "Film".to_string(),
        nom => nom.to_string(),
    }
}

impl EnTrain<'_> {
    async fn ecrire(&mut self) -> Result<(), Probleme> {
        let consignes = reglages::lire(&self.etat.base, Cle::Consignes)
            .await?
            .and_then(|c| c.as_str().map(str::to_string))
            .unwrap_or_default();
        let distribution = membres_du_projet(self.etat, &self.film.projet).await;
        let (fournisseur, vue) = modele_actuel(self.etat).await?;
        let place = self.etat.file.prendre(
            DemandeDePlace::new(Genre::DemandeChat, &[(Lieu::ModeleChat, Acces::Seul)], true),
            Politique::Attendre,
        );
        let place = tokio::select! {
            place = place => place.map_err(|_| Probleme::new(Code::BoucleReponseEnCours))?,
            () = self.film.annulation.annulee() => return Err(Probleme::new(Code::FilmCoupe)),
        };
        let vide = Value::Object(modele::nouvelle(
            "Film",
            "16:9",
            &uuid::Uuid::new_v4().to_string(),
            &instants::maintenant(),
        )?);
        let messages = {
            let prises = &self.prises;
            let longueur = |source: &Value| {
                secondes_de_prise(prises.iter().find(|c| {
                    c.get("id") == source.get("runId") && c.get("conversationId") == source.get("conversationId")
                }))
            };
            let dite = json!(debut(&self.film.demande, 2000));
            demande::messages(&demande::Demande {
                bobine: &vide,
                prises,
                longueur_de: Some(&longueur),
                demande: &dite,
                avant: &[],
                preferences: &consignes,
                plus: 40.0,
                simple: vue.local,
                distribution: &distribution,
            })
        };
        let mut envoyes = messages.clone();
        let annulation = self.film.annulation.clone();
        for essai in 1..=2 {
            let ecoute = self.ecouter(fournisseur.as_ref(), &place, envoyes.clone());
            let dit = tokio::select! {
                dit = ecoute => dit?,
                () = annulation.annulee() => return Err(Probleme::new(Code::FilmCoupe)),
            };
            match lecture::lire(&json!(dit)) {
                Ok(lu) => {
                    let ajouts = lu.plan["add"].as_array().cloned().unwrap_or_default();
                    for ajout in ajouts.iter().skip(self.lus) {
                        self.poser(ajout).await?;
                    }
                    if self.total > 0 {
                        return Ok(());
                    }
                    // Lu, sans rien à poser : ce que Moodix AI en dit (« Je ne trouve pas la prise 42. »).
                    let raison = lu.plan["say"].as_str().unwrap_or_default().to_string();
                    return Err(match raison.is_empty() {
                        true => Probleme::new(Code::FilmSansPlan),
                        false => Probleme::new(Code::FilmRefuse).avec("raison", raison),
                    });
                }
                // Déjà des plans : redemander en referait d'autres par-dessus.
                Err(faute) if self.total > 0 || essai == 2 => return Err(faute),
                Err(faute) => {
                    self.lus = 0;
                    envoyes = arrangeur::redemande(&messages, &dit, &faute.texte(), vue.local);
                }
            }
        }
        Err(Probleme::new(Code::FilmSansPlan))
    }

    /// Une réponse du modèle, ses plans posés pendant qu'elle s'écrit ; rend tout ce qu'il a écrit.
    async fn ecouter(
        &mut self,
        fournisseur: &dyn moodix_distants::Fournisseur,
        place: &moodix_core::file::Place,
        messages: Value,
    ) -> Result<String, Probleme> {
        let mut corps = arrangeur::corps(messages);
        corps["stream"] = json!(true);
        let trop_long = || Probleme::new(Code::ModeleChatDelai).avec("secondes", SILENCE.as_secs());
        let demande = fournisseur.repondre(DemandeAuModele {
            corps,
            breve: false,
            annulation: place.annulation().clone(),
        });
        let reponse = tokio::time::timeout(SILENCE, demande)
            .await
            .map_err(|_| trop_long())?
            .map_err(|echec| echec.probleme())?;
        let mut fil = AuFil::default();
        let mut flux = match reponse {
            Reponse::Entiere(corps) => {
                let dit = corps.pointer("/choices/0/message/content").and_then(Value::as_str);
                self.recevoir(&mut fil, dit.unwrap_or_default()).await?;
                return Ok(fil.texte().to_string());
            }
            Reponse::Flux(flux) => flux,
        };
        while let Some(morceau) = tokio::time::timeout(SILENCE, flux.next())
            .await
            .map_err(|_| trop_long())?
        {
            match morceau {
                Ok(Morceau::Json(valeur)) => {
                    if let Some(dit) = valeur.pointer("/choices/0/delta/content").and_then(Value::as_str) {
                        self.recevoir(&mut fil, dit).await?;
                    }
                }
                Ok(Morceau::Illisible(_)) => {}
                Err(Echec::Arrete) => return Err(Probleme::new(Code::FilmCoupe)),
                Err(echec) => return Err(echec.probleme()),
            }
        }
        Ok(fil.texte().to_string())
    }

    async fn recevoir(&mut self, fil: &mut AuFil, dit: &str) -> Result<(), Probleme> {
        for ajout in fil.recevoir(dit) {
            self.poser(&ajout).await?;
        }
        Ok(())
    }

    /// Un ajout écrit en entier : posé dans la bobine, gardé, puis dit.
    async fn poser(&mut self, ajout: &Value) -> Result<(), Probleme> {
        self.lus += 1;
        if self.lus > PLAN_AJOUTS {
            return Ok(());
        }
        let neuf = uuid::Uuid::new_v4().to_string();
        let projet = plans::Projet {
            prises: &self.prises,
            modeles: &[],
            membres: &[],
        };
        let gardee = match &self.bobine {
            None => {
                let vide = self.nouvelle().await?;
                match plans::poser_l_ecrit(&vide, ajout, projet, &neuf) {
                    // (Le film est dans les Archives dès son premier plan, comme une bobine changée dans le Studio.)
                    Some(film) => bobines::enregistrer(&self.etat.base, &self.film.projet, &film, true).await?,
                    None => return Ok(()),
                }
            }
            Some(film) => {
                let id = film["id"].as_str().unwrap_or_default().to_string();
                let (prises, ajout, neuf) = (self.prises.clone(), ajout.clone(), neuf.clone());
                let ecrite = bobines::changer(&self.etat.base, &self.film.projet, &id, move |film| {
                    let projet = plans::Projet {
                        prises: &prises,
                        modeles: &[],
                        membres: &[],
                    };
                    plans::poser_l_ecrit(film, &ajout, projet, &neuf)
                });
                match ecrite.await? {
                    Some(film) => film,
                    None => return Ok(()),
                }
            }
        };
        super::bobines::dire(self.etat, &self.film.projet, &gardee);
        super::exports::apres_un_changement(self.etat, &self.film.projet, &gardee, &[]);
        self.total += 1;
        let plan = gardee["plans"]
            .as_array()
            .and_then(|tous| tous.iter().find(|p| p["id"] == neuf.as_str()))
            .map(plans::vue)
            .unwrap_or(Value::Null);
        let _ = self.film.plans.send(PlanEcrit {
            bobine: json!({ "projet": self.film.projet, "id": gardee["id"], "name": gardee["name"] }),
            rang: self.total,
            plan,
        });
        self.bobine = Some(gardee);
        Ok(())
    }

    /// La bobine de ce film, vide, au nom de sa conversation.
    async fn nouvelle(&self) -> Result<Value, Probleme> {
        let (dossier, id) = (self.etat.dossiers.historique.clone(), self.film.conversation.clone());
        let titre = self
            .etat
            .base
            .faire(move |connexion| moodix_store::conversations::lire(connexion, &dossier, &id))
            .await
            .ok()
            .and_then(|lue| lue.get("title").and_then(Value::as_str).map(str::to_string))
            .unwrap_or_default();
        let nom = nom_de(&titre);
        let id = uuid::Uuid::new_v4().to_string();
        Ok(Value::Object(modele::nouvelle(
            &nom,
            "16:9",
            &id,
            &instants::maintenant(),
        )?))
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use crate::serveur::{ChoixCoffre, Options, lancer};
    use moodix_core::chemins::Dossiers;

    /// Le film d'une conversation prend son nom quand elle le trouve ; pas celui que l'utilisateur a nommé.
    #[tokio::test]
    async fn la_bobine_d_un_film_suit_le_nom_de_sa_conversation() {
        let (donnees, public) = (moodix_essais::dossier().unwrap(), moodix_essais::dossier().unwrap());
        std::fs::write(public.path().join("index.html"), "<!doctype html>").unwrap();
        let lance = lancer(Options {
            port: 0,
            dossiers: Dossiers::depuis(donnees.path().to_path_buf(), None, public.path().to_path_buf()),
            coffre: ChoixCoffre::Memoire,
            controle: Default::default(),
        })
        .await
        .unwrap();
        let etat = &lance.etat;
        let demande = "Fais un film de quinze secondes sur un gardien de phare.";
        let mut resultats = Vec::new();
        for nom in [demande, "Mon phare"] {
            let id = uuid::Uuid::new_v4().to_string();
            let vide = modele::nouvelle(nom, "16:9", &id, &instants::maintenant()).unwrap();
            bobines::enregistrer(&etat.base, "inbox", &Value::Object(vide), false)
                .await
                .unwrap();
            let bobine = json!({ "projet": "inbox", "id": id, "name": demande });
            let garde = moodix_boucle::film::confie(demande, &bobine, false).to_string();
            resultats.push(json!({ "role": "tool", "content": garde }));
        }
        let avant = json!({ "title": demande, "messages": resultats });
        let mut suite = etat.fil.suivre(None);
        renommer(etat, &avant, &json!({ "title": "Le gardien" })).await;
        // Les pages ouvertes apprennent le nom : la révision, elle, ne change pas.
        let dite = loop {
            if let moodix_core::evenements::Recu::Evenement(evenement) = suite.prochain().await
                && evenement.genre == moodix_core::evenements::Genre::Bobine
            {
                break evenement.donnees.clone();
            }
        };
        assert_eq!(dite["name"], "Le gardien");
        let mut noms = Vec::new();
        for resultat in &resultats {
            let garde = moodix_agent::json::lire(resultat["content"].as_str().unwrap()).unwrap();
            let id = garde["bobine"]["id"].as_str().unwrap().to_string();
            noms.push(bobines::lire(&etat.base, "inbox", &id).await.unwrap()["name"].clone());
        }
        assert_eq!(noms, ["Le gardien", "Mon phare"]);
        lance.etat.arret.annuler();
        lance.fini.await.unwrap();
    }
}
