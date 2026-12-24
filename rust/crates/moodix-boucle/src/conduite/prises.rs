//! Les prises dans un tour : une question posée sur elles, un avis gardé, leurs copies lues pour le modèle.

use serde_json::{Map, Value, json};

use super::{Arret, Conduite, Reponse};
use crate::evenement::EvenementTour;
use crate::lectures;
use crate::tour::{Attente, Effet, EtatTour};
use moodix_core::evenements::Genre as GenreEvenement;
use moodix_core::{Code, Probleme};
use moodix_store::etapes::Genre;

impl Conduite {
    /// La réponse de l'utilisateur à une question sur des prises. Une décision sur une proposition qui arrive là (une
    /// carte d'avant restée dans un autre onglet) lui est refusée ; la question attend encore.
    pub(super) async fn reponse_sur_prises(&mut self) -> Result<Value, Arret> {
        let annulation = self.vivant.annulation.clone();
        // Reprise après un arrêt du serveur, la question attend de nouveau : une étape du tour, depuis là.
        if !self.vivant.etape_ouverte() {
            let (question, appel) = match self.donnees().attente {
                Some(Attente::SurPrises { demande, appel }) => (question_de(&demande).to_string(), appel),
                Some(Attente::Creation { .. } | Attente::Personnage { .. } | Attente::Accord { .. }) | None => {
                    Default::default()
                }
            };
            self.vivant.etape_de_l_appel(Genre::Attend, &question, &appel);
        }
        loop {
            let recue = tokio::select! {
                reponse = self.reponses.recv() => reponse,
                () = annulation.annulee() => None,
            };
            match recue {
                Some(Reponse::SurPrises(dit)) => {
                    self.vivant.etape_finie(None);
                    return Ok(dit);
                }
                Some(Reponse::Decision(decidee)) => {
                    let _ = decidee.retour.send(Err(Probleme::new(Code::BoucleTourSansAttente)));
                }
                Some(Reponse::Personnage { .. } | Reponse::Accord { .. } | Reponse::Revue(_)) => {}
                None => return Err(Arret::Arrete),
            }
        }
    }

    /// Un avis posé sur des prises (`keepMark`, comme sur une vignette) ; écrit comme effet avant de partir.
    pub(super) async fn poser_l_avis(&mut self, appel: &str, demande: &Value) -> Result<Value, Probleme> {
        let prises = demande
            .get("takes")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let changement = demande.get("change").cloned().unwrap_or(Value::Null);
        let reussi = |gardees: &[Value]| {
            if gardees.is_empty() {
                json!({"status": "error", "message": "L’avis n’a pas pu être gardé."})
            } else {
                let mut objet = Map::new();
                objet.insert("status".into(), json!("marked"));
                objet.insert("takes".into(), json!(gardees));
                objet.insert("mark".into(), demande.get("mark").cloned().unwrap_or(Value::Null));
                if demande.get("remove") == Some(&Value::Bool(true)) {
                    objet.insert("removed".into(), json!(true));
                }
                objet.insert(
                    "message".into(),
                    json!("C’est fait : dis-le à l’utilisateur en une phrase."),
                );
                Value::Object(objet)
            }
        };
        let toutes: Vec<Value> = prises.iter().filter_map(|p| p.get("take").cloned()).collect();
        let effet = Effet::Avis {
            appel: appel.to_string(),
            prises: prises.clone(),
            changement: changement.clone(),
            resultat: reussi(&toutes),
        };
        self.ecrire(EtatTour::Effet, Some(&effet), false).await?;
        let mut gardees = Vec::new();
        for prise in &prises {
            let mut entree = Map::new();
            entree.insert(
                "conversationId".into(),
                prise.get("conversationId").cloned().unwrap_or(Value::Null),
            );
            entree.insert("id".into(), prise.get("id").cloned().unwrap_or(Value::Null));
            entree.insert("index".into(), prise.get("index").cloned().unwrap_or(Value::Null));
            if let Some(objet) = changement.as_object() {
                entree.extend(objet.clone());
            }
            let session = self.services.session.clone();
            let posee = self
                .services
                .base
                .faire(move |connexion| moodix_store::prises::marquer(connexion, &session, &entree))
                .await;
            match posee {
                Ok(creation) => {
                    gardees.push(prise.get("take").cloned().unwrap_or(Value::Null));
                    self.services.fil.publier(
                        GenreEvenement::Prise,
                        json!({"conversationId": prise.get("conversationId"), "id": prise.get("id"), "index": prise.get("index"), "change": changement, "creation": creation}),
                    );
                }
                Err(probleme) => tracing::warn!("Avis non gardé : {probleme}"),
            }
        }
        Ok(reussi(&gardees))
    }

    /// Une prise lue (`output`) : ses copies jointes au tour, ce qu'elle est dit au modèle.
    pub(super) async fn lire_une_prise(
        &mut self,
        appel: &str,
        run_id: Value,
        index: Value,
        conversation: Option<Value>,
    ) -> Result<(), Probleme> {
        let id_sortie = format!(
            "{}/{}",
            moodix_agent::valeur::dit(Some(&run_id)),
            moodix_agent::valeur::dit(Some(&index))
        );
        if self
            .messages
            .iter()
            .any(|m| m.get("outputId").and_then(Value::as_str) == Some(&id_sortie))
        {
            self.resultat(
                appel,
                json!({"status": "already_loaded", "run_id": run_id, "output_index": index,
                    "note": "Les images de cette sortie sont déjà jointes à ce tour. Réponds à l’utilisateur à partir d’elles, sans la relire."}),
            );
            self.changer(|d| d.compteurs.lectures_coupees = true);
            return Ok(());
        }
        self.publier(EvenementTour::Note {
            note: "Consultation de la sortie…".into(),
        });
        let ici = conversation
            .as_ref()
            .and_then(Value::as_str)
            .unwrap_or(&self.vivant.conversation)
            .to_string();
        let sienne = ici.clone();
        let effet = Effet::Lecture { appel: appel.into() };
        self.vivant.etape_de_l_appel(Genre::Lit, "", appel);
        self.ecrire(EtatTour::Effet, Some(&effet), false).await?;
        let arguments = json!({"run_id": run_id, "output_index": index});
        let lue = self.lire_avec_copie(ici, arguments, true).await;
        // L'étape dit le modèle qui avait fait cette prise.
        let faite_par = lue
            .as_ref()
            .ok()
            .and_then(|lue| lue.metadonnees.get("workflow"))
            .and_then(Value::as_str)
            .unwrap_or_default();
        // « Prise » : la page dit qu'il l'a regardée, pas lue.
        let dite = if faite_par.is_empty() {
            "Prise".to_string()
        } else {
            format!("Prise · {faite_par}")
        };
        self.vivant.etape_finie(Some(&dite));
        match lue {
            Ok(lue) => {
                self.resultat(appel, lue.metadonnees.clone());
                if !lue.images.is_empty() {
                    // Ses mots suivants sont l'analyse de cette prise (`reviewed`).
                    self.regardees = vec![json!({"id": run_id, "conversationId": sienne})];
                    let note = lue.metadonnees.get("note").and_then(Value::as_str).unwrap_or_default();
                    let mut parties = vec![
                        json!({"type": "text", "text": format!("Copie compressée de la sortie {id_sortie}. {note} Pixels temporaires pour ce tour uniquement.")}),
                    ];
                    parties.extend(
                        lue.images
                            .iter()
                            .map(|url| json!({"type": "image_url", "image_url": {"url": url}})),
                    );
                    self.messages
                        .push(json!({"role": "user", "internal": true, "outputId": id_sortie, "content": parties}));
                }
                let note = if lue.images.is_empty() {
                    "Copie visuelle indisponible."
                } else {
                    "Sortie consultée."
                };
                self.changer(|d| d.note = note.into());
            }
            Err(probleme) => {
                self.resultat(appel, json!({"status": "error", "message": probleme.texte()}));
                self.changer(|d| {
                    d.compteurs.lectures_coupees = true;
                    d.note = probleme.texte();
                });
            }
        }
        Ok(())
    }

    /// Une prise lue pour le modèle ; sa copie d'une session d'avant, refaite d'après son fichier
    /// (`remakeOutputCopy`).
    pub(super) async fn lire_avec_copie(
        &mut self,
        ici: String,
        arguments: Value,
        dire: bool,
    ) -> Result<lectures::Lue, Probleme> {
        let lire = |ici: String, arguments: Value| {
            let session = self.services.session.clone();
            self.services
                .base
                .faire(move |connexion| lectures::lire_sortie(connexion, &session, &ici, &arguments, true))
        };
        let lue = lire(ici.clone(), arguments.clone()).await?;
        if !lue.images.is_empty() || lue.metadonnees.get("status").and_then(Value::as_str) != Some("unavailable") {
            return Ok(lue);
        }
        if dire {
            self.publier(EvenementTour::Note {
                note: "Préparation d’une copie compressée de la sortie…".into(),
            });
        }
        let id = arguments
            .get("run_id")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        self.services.creations.refaire_les_copies(&ici, &id).await;
        lire(ici, arguments).await
    }

    /// Plusieurs prises lues ensemble (`outputs`) : ce que chacune est, et une image de toutes, chacune sous son numéro
    /// (`contactSheet`, dessinée par le serveur) ; quand elle ne se dessine pas, leurs images suivent une à une, comme
    /// la page le faisait.
    pub(super) async fn lire_des_prises(&mut self, appel: &str, prises: &[Value]) -> Result<(), Probleme> {
        let numeros: Vec<String> = prises
            .iter()
            .map(|p| moodix_agent::valeur::dit(p.get("take")))
            .collect();
        let id_sortie = format!("takes/{}", numeros.join(","));
        if self
            .messages
            .iter()
            .any(|m| m.get("outputId").and_then(Value::as_str) == Some(&id_sortie))
        {
            let numeros: Vec<Value> = prises.iter().filter_map(|p| p.get("take").cloned()).collect();
            self.resultat(
                appel,
                json!({"status": "already_loaded", "takes": numeros,
                    "note": "L’image de ces prises est déjà jointe à ce tour. Réponds à l’utilisateur à partir d’elle, sans les relire."}),
            );
            self.changer(|d| d.compteurs.lectures_coupees = true);
            return Ok(());
        }
        self.publier(EvenementTour::Note {
            note: "Consultation des prises…".into(),
        });
        let nommees = numeros
            .iter()
            .map(|n| format!("PRISE {n}"))
            .collect::<Vec<_>>()
            .join(", ");
        self.vivant.etape_de_l_appel(Genre::Lit, &nommees, appel);
        self.ecrire(EtatTour::Effet, Some(&Effet::Lecture { appel: appel.into() }), false)
            .await?;
        let mut regardees: Vec<(Value, lectures::Lue)> = Vec::new();
        for prise in prises {
            let ici = prise
                .get("conversationId")
                .and_then(Value::as_str)
                .unwrap_or(&self.vivant.conversation)
                .to_string();
            let arguments = json!({"run_id": prise.get("runId"), "output_index": prise.get("outputIndex")});
            let lue = self
                .lire_avec_copie(ici, arguments, false)
                .await
                .unwrap_or_else(|probleme| lectures::Lue {
                    metadonnees: json!({"status": "error", "message": probleme.texte()}),
                    images: Vec::new(),
                });
            regardees.push((prise.clone(), lue));
        }
        let vues: Vec<&(Value, lectures::Lue)> = regardees.iter().filter(|(_, lue)| !lue.images.is_empty()).collect();
        let dites: Vec<Value> = regardees
            .iter()
            .map(|(prise, lue)| {
                let mut objet = Map::new();
                objet.insert("take".into(), prise.get("take").cloned().unwrap_or(Value::Null));
                if let Some(faits) = lue.metadonnees.as_object() {
                    for (cle, valeur) in faits {
                        if !["status", "run_id", "output_index", "note"].contains(&cle.as_str()) {
                            objet.insert(cle.clone(), valeur.clone());
                        }
                    }
                }
                if lue.images.is_empty() {
                    objet.insert("picture".into(), json!("unavailable"));
                }
                Value::Object(objet)
            })
            .collect();
        let note = if vues.is_empty() {
            "No picture of these takes is available: only their settings are known."
        } else {
            "One picture follows: these takes side by side, each under its number (« PRISE n »). Compressed copies; a video is shown by its first sampled frame, without motion or audio. Do not infer what a take shows from its prompt alone."
        };
        self.resultat(
            appel,
            json!({"status": if vues.is_empty() { "unavailable" } else { "loaded" }, "takes": dites, "note": note}),
        );
        if !vues.is_empty() {
            let numeros_vus: Vec<String> = vues
                .iter()
                .map(|(p, _)| moodix_agent::valeur::dit(p.get("take")))
                .collect();
            let mut parties = vec![
                json!({"type": "text", "text": format!("Planche des prises {} : chaque image sous son numéro. Copies compressées, pixels temporaires pour ce tour uniquement.", numeros_vus.join(", "))}),
            ];
            let planche = self
                .services
                .creations
                .planche(
                    vues.iter()
                        .map(|(p, lue)| {
                            (
                                format!("PRISE {}", moodix_agent::valeur::dit(p.get("take"))),
                                lue.images[0].clone(),
                            )
                        })
                        .collect(),
                )
                .await;
            let images: Vec<String> = match planche {
                Some(planche) => vec![planche],
                None => vues.iter().map(|(_, lue)| lue.images[0].clone()).collect(),
            };
            parties.extend(
                images
                    .iter()
                    .map(|url| json!({"type": "image_url", "image_url": {"url": url}})),
            );
            self.messages
                .push(json!({"role": "user", "internal": true, "outputId": id_sortie, "content": parties}));
        }
        let note = if vues.is_empty() {
            "Copies visuelles indisponibles.".to_string()
        } else {
            format!("Prises consultées · {nommees}")
        };
        self.vivant.etape_finie(None);
        self.changer(|d| d.note = note);
        Ok(())
    }
}

/// La question posée à l'utilisateur sur des prises, quand il y en a une : ce que dit l'étape qui l'attend.
pub(super) fn question_de(demande: &Value) -> &str {
    demande.get("question").and_then(Value::as_str).unwrap_or_default()
}
