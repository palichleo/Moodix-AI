//! Un film demandé dans le Chat, écrit ici (`moodix_boucle::film`) : le passage de l'arrangeur, ses textes d'aujourd'hui,
//! lu pendant qu'il s'écrit. Un plan écrit en entier est posé dans la bobine, puis dit, jamais avant ; ce qui coupe la
//! réponse laisse les plans déjà posés. « Tout autoriser » : le film complet part dans la file.

pub mod vue;

use std::time::Duration;

use futures_util::StreamExt;
use moodix_agent::film::plans;
use moodix_agent::passages::arrangeur::au_fil::AuFil;
use moodix_agent::passages::arrangeur::bobine::{self, secondes_de_prise};
use moodix_agent::passages::arrangeur::lecture::{self, PLAN_AJOUTS};
use moodix_agent::passages::arrangeur::{self, demande, tenue};
use moodix_boucle::film::{AEcrire, Ecrit, PlanEcrit};
use moodix_core::file::{Demande as DemandeDePlace, Genre, Politique};
use moodix_core::{Code, Probleme};
use moodix_distants::flux::Morceau;
use moodix_distants::{Demande as DemandeAuModele, Echec, Reponse};
use moodix_store::bobines::{self, modele};
use moodix_store::reglages::{self, Cle};
use moodix_store::{instants, texte::debut};
use serde_json::{Value, json};

use super::tours::{cases_du_chat, creations_du_projet, membres_du_projet, modele_actuel};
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
    /// Les plans posés par cette écriture.
    poses: Vec<String>,
    /// Une seconde réponse s'écrit : rien n'est posé avant qu'elle soit entière.
    retenir: bool,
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
        poses: Vec::new(),
        retenir: false,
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
            DemandeDePlace::new(Genre::DemandeChat, &cases_du_chat(self.etat), true),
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
        // Ce que la dernière réponse lue dit que la demande fixe (`asked`).
        let mut fixe = tenue::Dit::default();
        for essai in 1..=2 {
            let ecoute = self.ecouter(fournisseur.as_ref(), &place, envoyes.clone());
            let dit = tokio::select! {
                dit = ecoute => dit?,
                () = annulation.annulee() => return Err(Probleme::new(Code::FilmCoupe)),
            };
            match lecture::lire(&json!(dit)) {
                Ok(lu) => {
                    let ajouts = lu.plan["add"].as_array().cloned().unwrap_or_default();
                    fixe = lu.dit;
                    for ajout in ajouts.iter().skip(self.lus) {
                        self.poser(ajout).await?;
                    }
                    if self.total > 0 {
                        let video = |numero: i64| {
                            let prise = self
                                .prises
                                .iter()
                                .find(|p| p.pointer("/outputs/0/take").and_then(Value::as_i64) == Some(numero));
                            prise.is_some_and(|p| bobine::piste(p) == bobine::Piste::Video)
                        };
                        if essai == 1
                            && let Some(faute) = tenue::faute(&fixe, &ajouts, video, |_| false)
                        {
                            let mut encore = messages.as_array().cloned().unwrap_or_default();
                            encore.push(json!({ "role": "assistant", "content": dit }));
                            encore.push(tenue::refus(&faute, vue.local));
                            let mieux = self.refaire(fournisseur.as_ref(), &place, Value::Array(encore)).await?;
                            fixe.secondes = mieux.secondes.or(fixe.secondes);
                        }
                        return self.tenir_la_duree(&fixe).await;
                    }
                    // Lu, sans rien à poser : ce que Moodix AI en dit (« Je ne trouve pas la prise 42. »).
                    let raison = lu.plan["say"].as_str().unwrap_or_default().to_string();
                    return Err(match raison.is_empty() {
                        true => Probleme::new(Code::FilmSansPlan),
                        false => Probleme::new(Code::FilmRefuse).avec("raison", raison),
                    });
                }
                // Déjà des plans : redemander en referait d'autres par-dessus.
                Err(faute) if self.total > 0 => {
                    self.tenir_la_duree(&fixe).await?;
                    return Err(faute);
                }
                Err(faute) if essai == 2 => return Err(faute),
                Err(faute) => {
                    self.lus = 0;
                    envoyes = arrangeur::redemande(&messages, &dit, &faute.texte(), vue.local);
                }
            }
        }
        Err(Probleme::new(Code::FilmSansPlan))
    }

    /// Le plan ne tenait pas sa demande : demandé une fois de plus. La seconde réponse, entière, prend
    /// sa place telle qu'elle est ; sans elle, la première reste.
    async fn refaire(
        &mut self,
        fournisseur: &dyn moodix_distants::Fournisseur,
        place: &moodix_core::file::Place,
        messages: Value,
    ) -> Result<tenue::Dit, Probleme> {
        let annulation = self.film.annulation.clone();
        self.retenir = true;
        let ecoute = self.ecouter(fournisseur, place, messages);
        let dit = tokio::select! {
            dit = ecoute => dit,
            () = annulation.annulee() => return Err(Probleme::new(Code::FilmCoupe)),
        };
        self.retenir = false;
        let Some(lu) = dit.ok().and_then(|dit| lecture::lire(&json!(dit)).ok()) else {
            return Ok(tenue::Dit::default());
        };
        let ajouts = lu.plan["add"].as_array().cloned().unwrap_or_default();
        if ajouts.is_empty() {
            return Ok(tenue::Dit::default());
        }
        let poses = std::mem::take(&mut self.poses);
        self.changer_la_bobine(move |film| {
            let mut film = film.clone();
            film["plans"]
                .as_array_mut()?
                .retain(|plan| !poses.iter().any(|id| plan["id"] == id.as_str()));
            Some(film)
        })
        .await?;
        (self.lus, self.total) = (0, 0);
        for ajout in &ajouts {
            self.poser(ajout).await?;
        }
        Ok(lu.dit)
    }

    /// La durée demandée, tenue : les prises à créer de ce film se partagent ce qu'il doit durer.
    async fn tenir_la_duree(&mut self, fixe: &tenue::Dit) -> Result<(), Probleme> {
        let (poses, fixe) = (self.poses.clone(), fixe.clone());
        self.changer_la_bobine(move |film| {
            let longueur = |plan: &Value| plan["to"].as_f64().unwrap_or(0.0) - plan["from"].as_f64().unwrap_or(0.0);
            let siens: Vec<&Value> = film["plans"]
                .as_array()?
                .iter()
                .filter(|plan| poses.iter().any(|id| plan["id"] == id.as_str()))
                .collect();
            let (neuves, faites): (Vec<&Value>, Vec<&Value>) = siens.into_iter().partition(|p| p.get("todo").is_some());
            let longueurs: Vec<f64> = neuves.iter().map(|p| longueur(p)).collect();
            let posees = faites.iter().map(|p| longueur(p)).sum();
            let voulues = tenue::longueurs_voulues(&fixe, &longueurs, posees)?;
            let mut tenu = film.clone();
            for (plan, secondes) in neuves.iter().zip(voulues) {
                tenu = plans::changer_la_longueur(&tenu, plan["id"].as_str()?, secondes)?;
            }
            Some(tenu)
        })
        .await
    }

    async fn changer_la_bobine(
        &mut self,
        changement: impl FnOnce(&Value) -> Option<Value> + Send + 'static,
    ) -> Result<(), Probleme> {
        let Some(id) = self.bobine.as_ref().and_then(|b| b["id"].as_str()).map(str::to_string) else {
            return Ok(());
        };
        if let Some(film) = bobines::changer(&self.etat.base, &self.film.projet, &id, changement).await? {
            super::bobines::dire(self.etat, &self.film.projet, &film);
            super::exports::apres_un_changement(self.etat, &self.film.projet, &film, &[]);
            self.bobine = Some(film);
        }
        Ok(())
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
            case: place.case(),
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
            if !self.retenir {
                self.poser(&ajout).await?;
            }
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
        self.poses.push(neuf.clone());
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

    /// Un modèle dont la réponse, entière, est écrite d'avance.
    struct Dit(&'static str);

    impl moodix_distants::Fournisseur for Dit {
        fn modeles<'a>(
            &'a self,
            _: &'a moodix_core::Annulation,
        ) -> futures_util::future::BoxFuture<'a, Result<Vec<moodix_distants::ModeleOffert>, Echec>> {
            Box::pin(async { Ok(Vec::new()) })
        }

        fn repondre(&self, _: DemandeAuModele) -> futures_util::future::BoxFuture<'_, Result<Reponse, Echec>> {
            let dit = self.0;
            Box::pin(async move { Ok(Reponse::Entiere(json!({"choices": [{"message": {"content": dit}}]}))) })
        }

        fn compter<'a>(
            &'a self,
            _: &'a Value,
        ) -> futures_util::future::BoxFuture<'a, Result<moodix_distants::Compte, Echec>> {
            Box::pin(async { Err(Echec::Arrete) })
        }

        fn voit_les_images(&self) -> bool {
            false
        }
    }

    /// La seconde réponse prend la place de la première, et les plans à créer font la durée demandée.
    #[tokio::test]
    async fn un_film_redemande_remplace_ses_plans_et_fait_sa_duree() {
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
        let (plans, mut dits) = tokio::sync::mpsc::unbounded_channel();
        let film = AEcrire {
            demande: "Un film de vingt secondes en trois plans.".into(),
            conversation: uuid::Uuid::new_v4().to_string(),
            projet: "inbox".into(),
            annulation: Default::default(),
            plans,
        };
        let mut en_train = EnTrain {
            etat,
            film: &film,
            prises: Vec::new(),
            bobine: None,
            lus: 0,
            total: 0,
            poses: Vec::new(),
            retenir: false,
        };
        for texte in ["Un phare.", "L’aube."] {
            en_train.poser(&json!({ "text": texte, "seconds": 10 })).await.unwrap();
        }
        let place = etat.file.prendre(
            DemandeDePlace::new(Genre::DemandeChat, &cases_du_chat(etat), true),
            Politique::Attendre,
        );
        let place = place.await.ok().unwrap();
        let trois = Dit(
            r#"{"add":[{"text":"Un phare.","seconds":5},{"text":"Une barque.","seconds":1},{"text":"L’aube.","seconds":5}]}"#,
        );
        en_train.refaire(&trois, &place, json!([])).await.unwrap();
        let fixe = tenue::Dit {
            secondes: Some(20.0),
            ..tenue::Dit::default()
        };
        en_train.tenir_la_duree(&fixe).await.unwrap();
        let id = en_train.bobine.as_ref().unwrap()["id"].as_str().unwrap().to_string();
        let gardee = bobines::lire(&etat.base, "inbox", &id).await.unwrap();
        let lus: Vec<(&str, f64)> = gardee["plans"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| (p["todo"]["prompt"].as_str().unwrap(), p["to"].as_f64().unwrap()))
            .collect();
        assert_eq!(lus, [("Un phare.", 9.1), ("Une barque.", 1.8), ("L’aube.", 9.1)]);
        // La page a appris chaque plan, les siens d'abord puis ceux qui les remplacent.
        let mut rangs = Vec::new();
        while let Ok(plan) = dits.try_recv() {
            rangs.push(plan.rang);
        }
        assert_eq!(rangs, [1, 2, 1, 2, 3]);
        drop(place);
        lance.etat.arret.annuler();
        lance.fini.await.unwrap();
    }
}
