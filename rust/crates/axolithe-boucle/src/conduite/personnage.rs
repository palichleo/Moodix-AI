//! Un personnage mis dans une vidéo sans son image (`replaceWithCharacter` de la page) : l'application fait son image,
//! la montre dans le Chat ou le Studio, où l'utilisateur la garde (« OK »), en fait faire une autre (« Autre image ») ou annule ;
//! puis le remplacement part avec elle, son prompt écrit par le Studio d'après la vidéo et l'image gardée. Chaque étape
//! est gardée dans le tour : la page fermée, le serveur relancé ou un second onglet la reprennent où elle en est.

use serde_json::{Map, Value, json};

use super::creation::{Rate, Seule};
use super::{Arret, Conduite, Reponse, Verdict};
use crate::evenement::EvenementTour;
use crate::tour::{Attente, Effet, EtatTour, Personnage};
use axolithe_agent::creation as mots;
use axolithe_core::file::Politique;
use axolithe_core::{Code, Probleme};
use axolithe_store::a_reprendre::Reprise;
use axolithe_store::etapes::Genre;

/// Les images d'un même personnage, au plus.
const ESSAIS: u32 = 20;
const IMAGE_EN_COURS: &str = "Image du personnage…";
const PAS_FAITE: &str = "L’image du personnage n’a pas pu être faite.";
const NON_FAITE: &str = "Image du personnage non faite.";
const CONVIENT: &str = "Ce personnage vous convient ? Répondez dans le Studio : OK, Autre image ou Annuler.";
const ANNULE: &str = "Remplacement annulé.";
const TROP: &str = "Trop d’images refaites.";
const ARRETE: &str = "L’utilisateur a arrêté ce remplacement avant la fin : rien n’a été produit. S’il demande de recommencer, refais le même appel d’outil.";

/// L'étape d'où un personnage part (ou reprend).
#[derive(Debug, Clone)]
pub(super) enum Pas {
    /// Son image, proposée et faite.
    Image,
    /// Son image faite (sa fiche), à vérifier.
    Verifier(Value),
    /// Le remplacement avec l'image gardée.
    Remplacement,
    /// Le remplacement fait (sa fiche) avant un arrêt : son résultat seul reste à écrire.
    Fait(Value),
}

fn texte(valeur: &Value, cle: &str) -> String {
    valeur.get(cle).and_then(Value::as_str).unwrap_or_default().to_string()
}

/// Le résultat d'un remplacement fait, avec l'image du personnage que le modèle peut reprendre.
fn avec_l_image(contenu: &str, image: &str) -> String {
    match axolithe_core::json::lire(contenu.as_bytes()) {
        Ok(Value::Object(mut objet)) => {
            objet.insert("character_image".into(), json!({ "output": image }));
            axolithe_core::json::ecrire(&Value::Object(objet))
        }
        Ok(_) | Err(_) => contenu.to_string(),
    }
}

impl Conduite {
    /// L'appel `replace_character` sans image (`demande` : ce que la page recevait), du début.
    pub(super) async fn mettre_le_personnage(&mut self, appel: String, demande: Value) -> Result<(), Arret> {
        self.changer(|d| d.compteurs.iterations += 1);
        let personnage = Personnage {
            appel,
            prompt: texte(&demande, "imagePrompt"),
            demande,
            essais: 0,
            image: None,
            reprise: None,
        };
        self.personnage(personnage, Pas::Image).await
    }

    /// Repris après un arrêt du serveur, à l'étape où il était.
    pub(super) async fn reprendre_le_personnage(&mut self, mut personnage: Personnage, pas: Pas) -> Result<(), Arret> {
        // L'image dont la proposition attendait est refaite : elle ne compte qu'une fois.
        if matches!(pas, Pas::Image) {
            personnage.essais = personnage.essais.saturating_sub(1);
        }
        self.personnage(personnage, pas).await
    }

    /// L'étape où reprendre un personnage laissé par un arrêt : rien quand l'effet commencé n'a pas laissé de trace (le
    /// tour finit, rien n'est refait).
    pub(super) async fn personnage_a_reprendre(
        &self,
        personnage: &Personnage,
        etat: EtatTour,
        attente: Option<Attente>,
        effet: Option<Effet>,
    ) -> Option<Pas> {
        if etat.attend() {
            match attente {
                Some(Attente::Personnage { fiche, .. }) => return Some(Pas::Verifier(fiche)),
                Some(Attente::Creation { .. }) => {
                    return Some(if personnage.image.is_some() {
                        Pas::Remplacement
                    } else {
                        Pas::Image
                    });
                }
                Some(Attente::SurPrises { .. } | Attente::Accord { .. }) | None => {}
            }
        }
        let Some(Effet::Creation { appel, .. }) = effet else {
            return None;
        };
        let prises = self
            .services
            .creations
            .prises_de_l_appel(&self.vivant.conversation, &appel)
            .await;
        let fiche = prises.last()?.clone();
        Some(if personnage.image.is_some() {
            Pas::Fait(fiche)
        } else {
            Pas::Verifier(fiche)
        })
    }

    /// Le personnage de son étape à sa fin ; son résultat écrit pour l'appel du modèle, et le tour finit là.
    async fn personnage(&mut self, mut personnage: Personnage, pas: Pas) -> Result<(), Arret> {
        let appel = personnage.appel.clone();
        self.part = None;
        let fait = self.etapes(&mut personnage, pas).await;
        self.changer(|d| {
            d.personnage = None;
            d.attente = None;
            d.creation = None;
        });
        let (reprise, part) = (personnage.reprise.take(), self.part.take());
        match fait {
            Ok(contenu) => {
                self.repondre_a(&appel, contenu);
                if let Some(reprise) = &reprise {
                    self.laisser_a_reprendre(&appel, reprise, None);
                }
                self.ecrire(EtatTour::Outil, None, true).await?;
                self.publier(EvenementTour::Complet {});
                Ok(())
            }
            // Arrêté, ou en échec avant sa fin : son appel garde un résultat, comme toute création.
            Err(Rate::Arretee) => {
                self.repondre_a(
                    &appel,
                    axolithe_core::json::ecrire(&json!({"status": "cancelled", "message": ARRETE})),
                );
                if let Some(reprise) = &reprise {
                    self.laisser_a_reprendre(&appel, reprise, part);
                }
                Err(Arret::Arrete)
            }
            Err(Rate::Echec(probleme)) => {
                self.repondre_a(
                    &appel,
                    axolithe_core::json::ecrire(&json!({"status": "error", "message": probleme.texte()})),
                );
                if let Some(reprise) = &reprise {
                    self.laisser_a_reprendre(&appel, reprise, None);
                }
                Err(Arret::Probleme {
                    probleme,
                    modele_absent: false,
                })
            }
        }
    }

    /// La ligne sous le message (`said` de la page).
    fn noter(&mut self, note: &str) {
        self.changer(|d| d.note = note.to_string());
        self.publier(EvenementTour::Note { note: note.into() });
    }

    /// Les étapes, jusqu'au résultat de l'appel.
    async fn etapes(&mut self, personnage: &mut Personnage, mut pas: Pas) -> Result<String, Rate> {
        let conversation = self.vivant.conversation.clone();
        let projet = self.projet.clone();
        loop {
            pas = match pas {
                Pas::Image => {
                    if personnage.essais >= ESSAIS {
                        return Ok(axolithe_core::json::ecrire(
                            &json!({"status": "cancelled", "message": TROP}),
                        ));
                    }
                    personnage.essais += 1;
                    let garde = personnage.clone();
                    self.changer(|d| d.personnage = Some(garde));
                    self.noter(IMAGE_EN_COURS);
                    let mut arguments = Map::new();
                    arguments.insert("prompt".into(), json!(personnage.prompt));
                    let video = personnage.demande.get("sourceSize").cloned().unwrap_or(Value::Null);
                    if let Some(Value::Object(taille)) = self.services.creations.taille_de_l_image(&video).await {
                        arguments.extend(taille);
                    }
                    let mut proposee = self
                        .services
                        .creations
                        .proposer_a_la_main("create_image", Value::Object(arguments), &conversation, &projet)
                        .await
                        .map_err(Rate::Echec)?;
                    // Partie aussitôt : l'utilisateur la vérifie juste après. Le Studio la dit image du personnage.
                    proposee["autoAllow"] = json!(true);
                    proposee["purpose"] = json!("character");
                    let issue = self.une_creation(&mut proposee, true, Seule::Application).await?;
                    let Some(fiche) = issue.fiche else {
                        self.noter(if issue.erreur.is_empty() {
                            PAS_FAITE
                        } else {
                            &issue.erreur
                        });
                        let message = if issue.erreur.is_empty() {
                            NON_FAITE.to_string()
                        } else {
                            issue.erreur
                        };
                        return Ok(axolithe_core::json::ecrire(
                            &json!({"status": "error", "message": message}),
                        ));
                    };
                    Pas::Verifier(fiche)
                }
                // « Tout autoriser » : rien ne l'arrête, cette image est gardée.
                Pas::Verifier(fiche) if self.services.creations.reglages().await.tout_autoriser => {
                    personnage.image = Some(texte(&fiche, "id"));
                    let garde = personnage.clone();
                    self.changer(|d| d.personnage = Some(garde));
                    Pas::Remplacement
                }
                Pas::Verifier(fiche) => {
                    self.noter(CONVIENT);
                    let (verdict, prompt) = self.verifier(&personnage.appel, &fiche).await?;
                    let id = texte(&fiche, "id");
                    match verdict {
                        Verdict::Annuler => {
                            self.noter(ANNULE);
                            let message = format!(
                                "L’utilisateur a annulé le remplacement après avoir vu l’image du personnage : la vidéo n’a pas été faite. L’image reste dans la conversation (run_id {id}). Ne relance rien sans nouvelle demande."
                            );
                            return Ok(axolithe_core::json::ecrire(&json!({
                                "status": "cancelled",
                                "message": message,
                                "character_image": { "output": id },
                            })));
                        }
                        Verdict::Autre => {
                            if !prompt.is_empty() {
                                personnage.prompt = prompt;
                            }
                            Pas::Image
                        }
                        Verdict::Garder => {
                            personnage.image = Some(id);
                            let garde = personnage.clone();
                            self.changer(|d| d.personnage = Some(garde));
                            Pas::Remplacement
                        }
                    }
                }
                Pas::Remplacement => {
                    self.noter("");
                    let image = personnage.image.clone().unwrap_or_default();
                    let mut arguments = personnage
                        .demande
                        .get("replace")
                        .and_then(Value::as_object)
                        .cloned()
                        .unwrap_or_default();
                    arguments.insert("reference".into(), json!({ "output": image }));
                    // Hors du Studio, le serveur écrit lui-même le prompt, avant de proposer.
                    let au_studio = self.verbe_du_studio("replace_character");
                    let mut ecrite = None;
                    if !au_studio {
                        let (ecrits, vue) = self.scene_du_personnage(arguments).await?;
                        arguments = ecrits;
                        ecrite = Some(vue);
                    }
                    let mut proposee = self
                        .services
                        .creations
                        .proposer_a_la_main("replace_character", Value::Object(arguments), &conversation, &projet)
                        .await
                        .map_err(Rate::Echec)?;
                    // Son prompt est écrit dans le Studio d'après la vidéo et l'image gardée, avec ce que l'utilisateur
                    // a demandé (le modèle de chat revient pour lui).
                    let lancee = if au_studio {
                        proposee["scene"] = json!({ "asked": texte(&personnage.demande, "asked") });
                        Seule::Page
                    } else {
                        Seule::Reglages
                    };
                    if let (Some(vue), Some(objet)) = (&ecrite, proposee.as_object_mut()) {
                        crate::demande_de_creation::dire_la_scene(objet, vue);
                    }
                    // Son image choisie, le remplacement peut revenir seul : c'est lui qui se repropose.
                    let issue = self.une_creation(&mut proposee, true, lancee).await;
                    personnage.reprise = Some(Reprise {
                        appel: proposee.pointer("/call/function").cloned(),
                        ..Reprise::de(&proposee, false)
                    });
                    let issue = issue?;
                    if issue.fiche.is_some() {
                        personnage.reprise = None;
                    }
                    if issue.fiche.is_none() {
                        return Ok(issue.contenu);
                    }
                    return Ok(avec_l_image(&issue.contenu, &image));
                }
                Pas::Fait(fiche) => {
                    let image = personnage.image.clone().unwrap_or_default();
                    let contenu = mots::contenu_de_prise(&fiche, Some("replace_character"), true, "");
                    return Ok(avec_l_image(&contenu, &image));
                }
            };
        }
    }

    /// Le prompt du remplacement écrit par le modèle de chat, revenu de la carte, d'après la vidéo et l'image gardée ;
    /// sinon tel quel, et pourquoi.
    async fn scene_du_personnage(
        &mut self,
        arguments: Map<String, Value>,
    ) -> Result<(Map<String, Value>, Result<(), String>), Rate> {
        match self.modele_revenu().await {
            Ok(true) => {}
            Ok(false) => return Ok((arguments, Err("le modèle de chat n’est pas revenu".into()))),
            Err(Arret::Probleme { probleme, .. }) => return Err(Rate::Echec(probleme)),
            Err(Arret::Arrete) => return Err(Rate::Arretee),
        }
        let consignes = self.consignes.clone().unwrap_or_default();
        let page = axolithe_agent::transcription::messages_de_la_page(&self.messages, Some(&consignes), false, "");
        // Sa place, comme pour un passage : celle de sa réponse est rendue.
        let annulation = self.vivant.annulation.clone();
        let place = tokio::select! {
            prise = self.services.file.prendre(self.demande_de_place(), Politique::Attendre) => {
                prise.map_err(|_| Rate::Arretee)?
            }
            () = annulation.annulee() => return Err(Rate::Arretee),
        };
        let conversation = self.vivant.conversation.clone();
        let ecrite = self
            .services
            .creations
            .ecrire_la_scene(Value::Object(arguments.clone()), page, conversation, place.case())
            .await;
        drop(place);
        Ok(match ecrite {
            Ok(Value::Object(ecrits)) => (ecrits, Ok(())),
            Ok(_) => (arguments, Err("raison inconnue".into())),
            Err(pourquoi) => (arguments, Err(pourquoi)),
        })
    }

    /// L'image du personnage montrée à l'utilisateur, jusqu'à la réponse de l'utilisateur.
    async fn verifier(&mut self, appel: &str, fiche: &Value) -> Result<(Verdict, String), Rate> {
        self.changer(|d| {
            d.attente = Some(Attente::Personnage {
                appel: appel.to_string(),
                fiche: fiche.clone(),
            })
        });
        // L'avis de l'utilisateur sur cette image est attendu depuis là : une étape du tour, au nom de son modèle.
        self.vivant
            .etape_de_l_appel(Genre::Attend, &texte(fiche, "workflowName"), appel);
        self.ecrire(EtatTour::Attente, None, false).await.map_err(Rate::Echec)?;
        self.publier(EvenementTour::VerifierPersonnage { fiche: fiche.clone() });
        let annulation = self.vivant.annulation.clone();
        loop {
            let recue = tokio::select! {
                reponse = self.reponses.recv() => reponse,
                () = annulation.annulee() => None,
            };
            match recue {
                Some(Reponse::Personnage { verdict, prompt }) => {
                    self.vivant.etape_finie(None);
                    self.changer(|d| d.attente = None);
                    self.ecrire(EtatTour::Effet, None, false).await.map_err(Rate::Echec)?;
                    return Ok((verdict, prompt));
                }
                // Une décision d'une carte d'avant, restée dans un autre onglet : rien n'attend « Générer ».
                Some(Reponse::Decision(decidee)) => {
                    let _ = decidee.retour.send(Err(Probleme::new(Code::BoucleTourSansAttente)));
                }
                Some(Reponse::SurPrises(_) | Reponse::Accord { .. } | Reponse::Revue(_)) => {}
                None => {
                    self.changer(|d| d.attente = None);
                    return Err(Rate::Arretee);
                }
            }
        }
    }
}
