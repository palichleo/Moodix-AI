//! La création demandée par le modèle, dans le tour (la fin de la boucle de `sendMessage`, avec `requestTool`,
//! `runSeries` et `takeContent` de la page) : la proposition gardée dans le tour avec son jeton, l'accord de la page
//! (« Générer », « Refuser », « Annuler ») ou le départ seul que les réglages permettent, la création suivie jusqu'à sa
//! fin, son résultat écrit pour le modèle, les images suivantes d'une série. Rien n'est regardé après elle : le modèle
//! est rappelé une fois, sans rien montrer, pour la suite du travail demandé (une image, puis sa vidéo).
//!
//! La page montre la demande ; elle décide par `POST /api/tours/{id}/reponse` et suit la création par
//! `/api/tools/job` comme avant. Fermée, rien ne change : la proposition attend, la création se fait, le résultat est
//! écrit ici.

use std::sync::atomic::Ordering;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::sync::oneshot;

use super::{Arret, Conduite, Reponse};
use crate::creations::{Accord, Confiee, Contexte, PlaceEnFile};
use crate::evenement::EvenementTour;
use crate::tour::{Attente, Effet, EtatTour};
use axolithe_agent::creation as mots;
use axolithe_agent::serie;
use axolithe_core::{Code, Probleme};
use axolithe_create::travail::part_faite;
use axolithe_store::a_reprendre::Reprise;
use axolithe_store::etapes::Genre;

/// Le temps qu'une proposition qui part seule attend la page avant que le serveur ne la lance lui-même, quand le Studio
/// est à l'écran : la page l'y pose d'abord. Ailleurs, le serveur la lance aussitôt.
const LA_PAGE_D_ABORD: Duration = Duration::from_secs(3);
/// Le pas du suivi d'une création.
const PAS: Duration = Duration::from_millis(250);

/// Ce que donne l'attente de son tour dans la file.
enum Tour {
    /// Elle peut partir, sa place à tenir ; sans place, elle n'y va pas (cloud).
    Venu(Option<Box<dyn PlaceEnFile>>),
    /// La réponse arrêtée entre-temps.
    Arrete,
    Refusee {
        carte: bool,
    },
    /// La file la fera seule.
    Confiee,
}
/// Les secondes qu'une proposition reprise après une relance attend que les workflows soient prêts.
const REFAIRE_MAX: u32 = 60;
/// Le temps qu'une création arrêtée a pour rendre la carte avant que le tour ne finisse sans elle.
const ARRET_MAX: Duration = Duration::from_secs(120);

/// La vidéo dont Axolithe écrit d'abord les mots, sa carte à venir sous eux (`planFor`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Plan {
    pub demande: Value,
    pub outils: bool,
    #[serde(default)]
    pub lectures_coupees: bool,
    /// Ce qu'il avait écrit avec son appel (`lead`).
    pub avant: String,
}

/// Ce que la page décide d'une proposition.
#[derive(Debug)]
pub enum Decision {
    /// « Générer » (ou parti seul) : ce que `/api/tools/execute` recevait.
    Executer(Box<Accord>),
    /// Refusée (`deny`), ou « Annuler » de sa carte (`cancel`).
    Refuser { carte: bool },
    /// Un message arrive dans sa conversation : acceptée, elle garde sa place dans la file, son tour finit ; pas encore
    /// acceptée, elle est refusée.
    Laisser,
}

/// Une décision de la page et sa réponse (l'état de la création qui part, comme `/api/tools/execute`).
#[derive(Debug)]
pub struct Decidee {
    pub proposition: String,
    pub decision: Decision,
    pub retour: oneshot::Sender<Result<Value, Probleme>>,
}

/// Ce qu'une création a donné (le `result` de `requestTool`).
#[derive(Debug, Clone, Default)]
pub(super) struct Issue {
    pub contenu: String,
    pub fiche: Option<Value>,
    pub refusee: bool,
    /// Laissée à la file : elle se fera seule, et son résultat prendra la place de celui-ci.
    pub confiee: bool,
    pub echouee: bool,
    pub erreur: String,
    /// Une série arrêtée avant sa dernière image (`stopped`).
    pub arretee: bool,
    /// Ce qui a suivi la dernière image d'une série (`late`).
    pub tard: String,
    /// Ratée faute de mémoire : la taille plus petite à proposer (`{mot, change}`), à côté du résultat, jamais dedans.
    pub refaire: Option<Value>,
    /// D'une série arrêtée en chemin : ce qui manque, pour la reprendre.
    pub reprise: Option<Reprise>,
}

/// Pourquoi une création n'a pas donné d'issue.
pub(super) enum Rate {
    Arretee,
    Echec(Probleme),
}

/// Qui lance une proposition faite pour partir seule (`autoAllow`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Seule {
    /// Comme les réglages le permettent : la page d'abord, puis le serveur, avec la permission `auto`.
    Reglages,
    /// Une étape de l'application elle-même (l'image d'un personnage) : partie quoi que disent les réglages, comme un
    /// « Générer » du Studio.
    Application,
    /// Jamais par le serveur : la page la pose dans le Studio, qui écrit d'abord son prompt (le remplacement d'un
    /// personnage) puis la lance.
    Page,
}

/// Ce que la boucle fait après la création.
pub(super) enum Apres {
    /// Le modèle reprend.
    Suite,
    /// Le tour finit là, sans un mot de plus.
    Fin,
}

fn texte(valeur: &Value, cle: &str) -> String {
    valeur.get(cle).and_then(Value::as_str).unwrap_or_default().to_string()
}

/// Le verbe d'une proposition (`request.tool || request.call.function.name`).
pub(super) fn verbe_de(demande: &Value) -> String {
    let outil = texte(demande, "tool");
    if outil.is_empty() {
        demande
            .pointer("/call/function/name")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string()
    } else {
        outil
    }
}

fn id_d_appel(demande: &Value) -> String {
    demande
        .pointer("/call/id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

/// Une proposition de vidéo.
fn est_une_video(demande: &Value) -> bool {
    demande.get("mediaType").and_then(Value::as_str) == Some("video")
}

/// Combien d'images l'appel demande : la première et sa série (`asked`).
pub(super) fn demandees(appel: &Value) -> usize {
    let arguments = appel
        .pointer("/function/arguments")
        .and_then(Value::as_str)
        .and_then(axolithe_agent::json::lire);
    1 + arguments
        .as_ref()
        .and_then(|a| a.get("series"))
        .and_then(Value::as_array)
        .map_or(0, Vec::len)
}

/// Ce que la boucle a ajouté à une proposition pour la page, gardé par celle qui la remplace.
fn garder_les_mots(nouvelle: &mut Value, avant: &Value) {
    let Some(objet) = nouvelle.as_object_mut() else {
        return;
    };
    for cle in ["question", "brief", "cardBrief", "studioBrief", "purpose"] {
        if let Some(valeur) = avant.get(cle) {
            objet.insert(cle.into(), valeur.clone());
        }
    }
}

/// La proposition que l'utilisateur vient de changer prend la place de celle d'avant.
fn remplacer(demande: &mut Value, mut revue: Value) {
    garder_les_mots(&mut revue, demande);
    *demande = revue;
}

/// Le résultat d'un appel dont les prises ont été retrouvées (`recoveredContent`).
pub(super) fn contenu_retrouve(demande: &Value, fiches: &[Value], studio: bool) -> String {
    let appel = demande.get("call").unwrap_or(&Value::Null);
    let verbe = appel.pointer("/function/name").and_then(Value::as_str);
    // L'image suivante d'une série a perdu sa liste : son total est dans la proposition.
    let demandees = demande
        .pointer("/series/total")
        .and_then(Value::as_u64)
        .map_or_else(|| demandees(appel), |total| total as usize);
    if demandees > 1 {
        let contenus: Vec<String> = fiches
            .iter()
            .map(|f| mots::contenu_de_prise(f, verbe, false, ""))
            .collect();
        let arret = if fiches.len() < demandees {
            serie::interrompue_dit(fiches.len(), demandees, est_une_video(demande))
        } else {
            String::new()
        };
        return serie::contenu_de_serie(&contenus, demandees, &arret);
    }
    fiches
        .last()
        .map(|f| mots::contenu_de_prise(f, verbe, studio, ""))
        .unwrap_or_default()
}

impl Conduite {
    /// Posée dans le Studio (`setInStudio`) : ce que la page a dit, sinon ce que son Studio accepte.
    fn dans_le_studio(&self, demande: &Value) -> bool {
        if demande.get("cloud").is_some_and(|c| !c.is_null()) {
            return false;
        }
        self.verbe_du_studio(&verbe_de(demande))
    }

    /// Ce verbe se pose dans le Studio de la page : elle a dit lesquels avec le message. Aucun : tout se fait dans le
    /// Chat.
    pub(super) fn verbe_du_studio(&self, verbe: &str) -> bool {
        self.donnees().demande.studio.iter().any(|v| v == verbe)
    }

    /// Le résultat de l'appel dans la conversation : un seul à la fois ; une série remplace le sien après chaque
    /// image (`answer`).
    pub(super) fn repondre_a(&mut self, appel: &str, contenu: String) {
        let dernier = self.messages.last_mut();
        if let Some(dernier) = dernier
            && dernier["role"] == "tool"
            && dernier["tool_call_id"] == appel
        {
            self.vivant.appels().resultat(appel, &contenu);
            dernier["content"] = json!(contenu);
            return;
        }
        self.resultat_texte(appel, contenu);
    }

    /// Ce que l'utilisateur peut faire d'une création ratée, à côté de son résultat : le modèle ne le lit pas.
    fn proposer_de_refaire(&mut self, appel: &str, refaire: Option<&Value>) {
        if let Some(dernier) = self
            .messages
            .last_mut()
            .filter(|dernier| dernier["role"] == "tool" && dernier["tool_call_id"] == appel)
            && let (Some(message), Some(refaire)) = (dernier.as_object_mut(), refaire)
        {
            message.insert(axolithe_store::refaire::CHAMP.into(), refaire.clone());
        }
    }

    /// Une vidéo jamais montrée (`brief`) : Axolithe dit d'abord ce qu'elle sera, la carte vient sous ses mots.
    pub(super) async fn annoncer(&mut self, demande: Value) -> Result<bool, Arret> {
        let brief = demande.get("brief") == Some(&Value::Bool(true))
            && !texte(&demande, "requestId").is_empty()
            && demande.get("missing").is_none_or(Value::is_null);
        if !brief {
            return Ok(false);
        }
        let note = if self.dans_le_studio(&demande) {
            texte(&demande, "studioBrief")
        } else {
            texte(&demande, "cardBrief")
        };
        if note.is_empty() {
            return Ok(false);
        }
        let appel = id_d_appel(&demande);
        self.resultat_texte(&appel, mots::attend_l_utilisateur(&note));
        let avant = self
            .messages
            .iter()
            .rev()
            .nth(1)
            .and_then(|m| m.get("content"))
            .and_then(Value::as_str)
            .filter(|c| !c.trim().is_empty())
            .map(|c| format!("{}\n\n", c.trim_end()))
            .unwrap_or_default();
        let compteurs = self.donnees().compteurs;
        self.changer(|d| {
            d.plan = Some(Plan {
                demande,
                outils: compteurs.outils,
                lectures_coupees: compteurs.lectures_coupees,
                avant: avant.clone(),
            });
            d.compteurs.outils = false;
            d.compteurs.lectures_coupees = true;
        });
        self.ecrire(EtatTour::Outil, None, true).await?;
        self.publier(EvenementTour::Plan { avant });
        Ok(true)
    }

    /// Le message de l'appel annoncé, prêt à recevoir ses mots puis son résultat : celui qui le faisait attendre s'en va.
    /// Rien d'autre que lui : jamais un message de l'utilisateur.
    fn appel_annonce(&mut self, appel: &str) -> Option<&mut Value> {
        if self
            .messages
            .last()
            .is_some_and(|m| m["role"] == "tool" && m["tool_call_id"] == appel)
        {
            self.messages.pop();
        }
        self.messages.last_mut().filter(|message| {
            message["tool_calls"]
                .as_array()
                .is_some_and(|appels| appels.iter().any(|a| a["id"] == appel))
        })
    }

    /// Les mots d'Axolithe au-dessus de la carte, écrits : ils rejoignent l'appel, la carte vient sous eux.
    pub(super) async fn apres_le_plan(&mut self, plan: Plan, dit: &str) -> Result<Value, Arret> {
        let appel = id_d_appel(&plan.demande);
        self.changer(|d| {
            d.compteurs.outils = plan.outils;
            d.compteurs.lectures_coupees = plan.lectures_coupees;
            d.texte.clear();
            d.raisonnement.clear();
        });
        let studio = self.dans_le_studio(&plan.demande);
        let mots = [plan.avant.trim().to_string(), mots::mots_du_plan(dit, studio)]
            .into_iter()
            .filter(|m| !m.is_empty())
            .collect::<Vec<_>>()
            .join("\n\n");
        if let Some(appelant) = self.appel_annonce(&appel) {
            appelant["content"] = json!(mots);
            appelant["planned"] = json!(true);
        }
        self.publier(EvenementTour::Texte { texte: mots.clone() });
        let mut demande = plan.demande;
        demande["autoAllow"] = json!(false);
        self.ecrire(EtatTour::Outil, None, true).await?;
        Ok(demande)
    }

    /// Une proposition jamais montrée, la réponse arrêtée pendant les mots du modèle : son appel garde ce qui était
    /// écrit, son résultat le dit, la proposition part.
    pub(super) fn plan_jamais_montre(&mut self) {
        let Some(plan) = self.donnees().plan else { return };
        let appel = id_d_appel(&plan.demande);
        // Ce qu'il avait écrit avec son appel, puis ses mots jusque-là (`output` de la page).
        let dit = format!("{}{}", plan.avant, self.donnees().texte).trim().to_string();
        if let Some(appelant) = self.appel_annonce(&appel) {
            appelant["content"] = json!(dit);
        }
        self.resultat(&appel, json!({"status": "cancelled", "message": mots::JAMAIS_MONTREE}));
        self.laisser_a_reprendre(&appel, &Reprise::de(&plan.demande, false), None);
        self.services.creations.refuser(&texte(&plan.demande, "requestId"));
        self.changer(|d| {
            d.plan = None;
            d.texte.clear();
            d.raisonnement.clear();
        });
    }

    /// La création d'une proposition, puis ce que la boucle fait ensuite.
    pub(super) async fn creer(&mut self, mut demande: Value) -> Result<Apres, Arret> {
        self.changer(|d| d.compteurs.iterations += 1);
        let appel = id_d_appel(&demande);
        let studio = self.dans_le_studio(&demande);
        let reglages = self.services.creations.reglages().await;
        let media = demande
            .get("mediaType")
            .and_then(Value::as_str)
            .filter(|m| !m.is_empty())
            .map(str::to_string);
        let gardee = self.donnees().demande.in_studio && studio;
        let question = texte(&demande, "question");
        // L'appel gardé avant que sa prise ne se fasse : la page rechargée ou fermée, la conversation le sait.
        self.ecrire(EtatTour::Outil, None, true).await?;
        let mettre = |contenu: String| {
            let dans = if studio && !gardee {
                mots::resultat_studio(&contenu)
            } else {
                contenu
            };
            mots::avec_question(&dans, &question)
        };
        self.confiable = Some(Vec::new());
        self.part = None;
        let premiere = self.une_creation(&mut demande, gardee, Seule::Reglages).await;
        self.confiable = None;
        // Lue après son accord : l'utilisateur a pu en changer le nombre sur sa carte.
        let serie = demande.get("series").filter(|s| s.is_object()).cloned();
        let mut issue = match premiere {
            Ok(issue) => issue,
            Err(rate) => {
                if let Some(serie) = &serie {
                    self.services
                        .creations
                        .finir_serie(serie.get("id").and_then(Value::as_str).unwrap_or_default())
                        .await;
                }
                let arret = self.rate(&appel, rate);
                let part = self.part.take();
                self.laisser_a_reprendre(&appel, &Reprise::de(&demande, false), part);
                return Err(arret);
            }
        };
        if let Some(serie) = &serie
            && !issue.confiee
        {
            if issue.fiche.is_some() && !issue.refusee && !issue.echouee {
                issue = match self.suite_de_serie(&demande, serie, issue, gardee, &mettre).await {
                    Ok(issue) => issue,
                    Err((rate, contenu, reprise)) => {
                        self.repondre_a(&appel, mettre(contenu));
                        let part = self.part.take();
                        self.laisser_a_reprendre(&appel, &reprise, part);
                        return Err(match rate {
                            Rate::Arretee => Arret::Arrete,
                            Rate::Echec(probleme) => Arret::Probleme {
                                probleme,
                                modele_absent: false,
                            },
                        });
                    }
                };
            } else {
                self.services
                    .creations
                    .finir_serie(serie.get("id").and_then(Value::as_str).unwrap_or_default())
                    .await;
                // Faite, mais une erreur a suivi : les autres manquent.
                issue.reprise = issue.fiche.is_some().then(|| Reprise::de(&demande, true));
            }
        }
        let tours_max = if reglages.tours_max > 0 { reglages.tours_max } else { 10 };
        if issue.confiee {
            // La file la finit sans ce tour : ce qui devait suivre se fera après elle (`suite`).
            if !gardee && self.donnees().compteurs.iterations < tours_max {
                self.changer(|d| d.suite_due = Some(appel.clone()));
            }
            self.repondre_a(&appel, issue.contenu);
            self.ecrire(EtatTour::Outil, None, true).await?;
            return Ok(Apres::Fin);
        }
        self.repondre_a(&appel, mettre(issue.contenu.clone()));
        self.proposer_de_refaire(&appel, issue.refaire.as_ref());
        let reprise = issue
            .reprise
            .take()
            .or_else(|| (issue.refusee || issue.fiche.is_none()).then(|| Reprise::de(&demande, false)));
        if let Some(reprise) = reprise {
            let part = self.part.take();
            self.laisser_a_reprendre(&appel, &reprise, part);
        }
        if gardee && !issue.refusee {
            // La création est à l'écran du Studio ; le modèle de chat attend le message suivant.
            self.changer(|d| d.note.clear());
            self.ecrire(EtatTour::Outil, None, true).await?;
            return Ok(Apres::Fin);
        }
        if issue.refusee {
            self.ecrire(EtatTour::Outil, None, true).await?;
            self.publier(EvenementTour::Refusee {
                question: question.clone(),
            });
            return Ok(Apres::Fin);
        }
        // Le modèle de chat revient de la carte après une création ratée : pas revenu, le tour finit là.
        if (issue.echouee || !issue.tard.is_empty()) && !self.modele_revenu().await? {
            self.ecrire(EtatTour::Outil, None, true).await?;
            if issue.fiche.is_none() {
                return Ok(Apres::Fin);
            }
            self.fin_discrete(true);
            return Ok(Apres::Fin);
        }
        let notes = demande
            .get("notes")
            .and_then(Value::as_array)
            .map(|n| n.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(" "))
            .unwrap_or_default();
        let dirigee = if issue.fiche.is_some() && !issue.echouee && media.is_none() && !studio {
            notes
        } else {
            String::new()
        };
        let note = if issue.echouee && issue.fiche.is_some() && !fait_carte_tenue(&issue.erreur) {
            if issue.erreur.is_empty() {
                "Analyse indisponible.".to_string()
            } else {
                issue.erreur.clone()
            }
        } else {
            dirigee
        };
        // L'Agent allumé, seuls les outils de création partent : lire, chercher, écrire et lancer une commande restent.
        let agent = self.agent_allume();
        self.changer(|d| {
            d.note = note;
            if issue.refusee || issue.echouee || issue.arretee || d.compteurs.iterations >= tours_max {
                if agent {
                    d.compteurs.creations = false;
                } else {
                    d.compteurs.outils = false;
                }
            }
            if issue.refusee || issue.echouee {
                d.compteurs.lectures_coupees = true;
            }
        });
        self.silencieux = issue.fiche.is_some() && !issue.echouee;
        self.apres_creation = true;
        self.vue_suivante(EtatTour::Outil).await?;
        // Un message écrit pendant la création ouvre la réponse suivante (`relancer`) : celle-ci finit sur sa prise, la
        // question vient dessous, et ce qui devait suivre après elle (`suite`).
        if self.famille.is_none() && self.un_message_attend().await {
            let compteurs = self.donnees().compteurs;
            if self.silencieux && compteurs.outils && compteurs.creations {
                self.changer(|d| d.suite_due = Some(appel.clone()));
            }
            self.publier(EvenementTour::Silence {});
            return Ok(Apres::Fin);
        }
        Ok(Apres::Suite)
    }

    /// Le tour fini sans les mots d'Axolithe après sa création : ses prises restent, une ligne dit quand il répond
    /// (`quietEnd`).
    pub(super) fn fin_discrete(&mut self, nouvelle: bool) {
        self.publier(EvenementTour::FinDiscrete {
            texte: mots::REPONDRA.into(),
            nouvelle,
        });
    }

    /// Ce qu'une création ratée laisse : son résultat, et pourquoi le tour finit.
    fn rate(&mut self, appel: &str, rate: Rate) -> Arret {
        match rate {
            Rate::Arretee => {
                self.repondre_a(appel, mots::arretee());
                Arret::Arrete
            }
            Rate::Echec(probleme) => {
                self.repondre_a(appel, mots::erreur(&probleme.texte()));
                Arret::Probleme {
                    probleme,
                    modele_absent: false,
                }
            }
        }
    }

    /// Les images d'une série après la première, chacune proposée par le créateur et lancée comme elle, sans
    /// demander au modèle (`runSeries`).
    async fn suite_de_serie(
        &mut self,
        demande: &Value,
        serie_dite: &Value,
        premiere: Issue,
        gardee: bool,
        mettre: &(dyn Fn(String) -> String + Send + Sync),
    ) -> Result<Issue, (Rate, String, Box<Reprise>)> {
        let appel = id_d_appel(demande);
        let id = serie_dite
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let total = serie_dite.get("total").and_then(Value::as_u64).unwrap_or(1) as usize;
        let depuis = serie_dite.get("index").and_then(Value::as_u64).unwrap_or(1) as usize;
        let video = est_une_video(demande);
        let la_prise = serie::la_prise(video);
        let mut refaire = None;
        // Ce qui manque si la série s'arrête : d'après la dernière proposition, faite ou non.
        let mut reprise = Reprise::de(demande, true);
        let mut contenus = vec![premiere.contenu.clone()];
        let mut derniere = premiere;
        let mut faites = 1;
        let mut arret = String::new();
        let mut tard = String::new();
        for rang in depuis + 1..=total {
            let en_route = serie::contenu_de_serie(&contenus, total, &serie::interrompue_dit(faites, total, video));
            self.repondre_a(&appel, mettre(en_route));
            if let Err(arret) = self.ecrire(EtatTour::Effet, None, true).await {
                tracing::warn!("Série non gardée : {arret}");
            }
            let suivante = if self.vivant.annulation.est_annulee() {
                Err(Rate::Arretee)
            } else {
                self.services.creations.suivante(&id).await.map_err(Rate::Echec)
            };
            let mut faite = None;
            let issue = match suivante {
                Ok(mut proposee) => {
                    // Reprise en chemin, celles d'avant ne sont plus connues d'ici : elle finit dans ce tour.
                    self.confiable = (depuis == 1).then(|| contenus.clone());
                    let issue = self.une_creation(&mut proposee, gardee, Seule::Reglages).await;
                    self.confiable = None;
                    reprise = Reprise::de(&proposee, false);
                    faite = Some(Reprise::de(&proposee, true));
                    issue
                }
                Err(rate) => Err(rate),
            };
            let issue = match issue {
                Ok(issue) => issue,
                Err(rate) => {
                    self.services.creations.finir_serie(&id).await;
                    let dit = match &rate {
                        Rate::Arretee => serie::arretee_dit(faites, total, video),
                        Rate::Echec(probleme) => serie::arretee_a(rang, &probleme.texte(), video),
                    };
                    return Err((rate, serie::contenu_de_serie(&contenus, total, &dit), Box::new(reprise)));
                }
            };
            if issue.confiee {
                return Ok(Issue {
                    contenu: mettre(serie::contenu_en_cours(&contenus, total, video)),
                    ..issue
                });
            }
            contenus.push(issue.contenu.clone());
            if issue.fiche.is_some()
                && let Some(faite) = faite
            {
                reprise = faite;
            }
            if issue.refusee {
                arret = if issue.arretee {
                    serie::arretee_dit(faites, total, video)
                } else {
                    format!("{la_prise} {rang} a été refusée : la série s’arrête là.")
                };
                break;
            }
            if issue.echouee && issue.fiche.is_some() {
                // Faite quand même (ce qui a raté vient après elle) : une image de la série.
                let erreur = issue.erreur.clone();
                derniere = issue;
                if rang == total {
                    tard = if erreur.is_empty() {
                        if video {
                            "Une erreur a suivi la dernière vidéo.".into()
                        } else {
                            "Une erreur a suivi la dernière image.".into()
                        }
                    } else {
                        erreur
                    };
                    break;
                }
                arret = format!(
                    "{la_prise} {rang} est faite, mais une erreur a suivi{} : la série s’arrête là.",
                    if erreur.is_empty() {
                        String::new()
                    } else {
                        format!(" ({})", erreur.strip_suffix('.').unwrap_or(&erreur))
                    }
                );
                break;
            }
            if issue.echouee || issue.fiche.is_none() {
                arret = format!("{la_prise} {rang} a échoué : la série s’arrête là.");
                refaire = issue.refaire;
                break;
            }
            faites = rang + 1 - depuis;
            derniere = issue;
        }
        if !arret.is_empty() {
            self.services.creations.finir_serie(&id).await;
        }
        Ok(Issue {
            contenu: serie::contenu_de_serie(&contenus, total, &arret),
            echouee: false,
            refusee: false,
            arretee: !arret.is_empty(),
            tard,
            refaire,
            reprise: (!arret.is_empty()).then_some(reprise),
            ..derniere
        })
    }

    /// Une proposition jusqu'à son issue : gardée dans le tour, décidée par la page (ou partie seule), créée, suivie.
    /// `demande` : la proposition, puis celle qui l'a remplacée quand l'utilisateur en a changé un réglage.
    pub(super) async fn une_creation(
        &mut self,
        demande: &mut Value,
        gardee: bool,
        lancee: Seule,
    ) -> Result<Issue, Rate> {
        let appel = id_d_appel(demande);
        let verbe = verbe_de(demande);
        let seule = demande.get("autoAllow") == Some(&Value::Bool(true)) && lancee != Seule::Page;
        let application = lancee == Seule::Application;
        // Les étapes disent le modèle qui crée. L'accord de l'utilisateur est attendu depuis là ; partie seule, ou
        // lancée par le Studio de la page, la proposition n'attend personne.
        let mut nom = texte(demande, "workflowName");
        let mut attendue = !seule && lancee != Seule::Page;
        if attendue {
            self.vivant.etape_de_l_appel(Genre::Attend, &nom, &appel);
        }
        self.changer(|d| {
            d.creation = None;
            d.attente = Some(Attente::Creation {
                appel: appel.clone(),
                demande: demande.clone(),
            })
        });
        self.ecrire(EtatTour::Attente, None, false).await.map_err(Rate::Echec)?;
        self.publier(EvenementTour::Proposition {
            demande: demande.clone(),
        });
        let annulation = self.vivant.annulation.clone();
        let la_page_d_abord = if self.dans_le_studio(demande) {
            LA_PAGE_D_ABORD
        } else {
            Duration::ZERO
        };
        let mut attendre_la_page = seule;
        // Sa place dans la file, tenue jusqu'à la fin de la création.
        let (travail, accord, place) = loop {
            let delai = tokio::time::sleep(if attendre_la_page {
                la_page_d_abord
            } else {
                Duration::from_secs(24 * 60 * 60)
            });
            let decidee = tokio::select! {
                // Dans cet ordre : une réponse déjà là, ou un arrêt, passe avant le départ.
                biased;
                reponse = self.reponses.recv() => match reponse {
                    Some(Reponse::Decision(decidee)) => Some(*decidee),
                    Some(Reponse::Revue(revue)) => {
                        remplacer(demande, *revue);
                        nom = texte(demande, "workflowName");
                        if attendre_la_page && demande.get("autoAllow") != Some(&Value::Bool(true)) {
                            attendre_la_page = false;
                            attendue = true;
                            self.vivant.etape_de_l_appel(Genre::Attend, &nom, &appel);
                        }
                        self.changer(|d| {
                            d.attente = Some(Attente::Creation {
                                appel: appel.clone(),
                                demande: demande.clone(),
                            })
                        });
                        self.ecrire(EtatTour::Attente, None, false).await.map_err(Rate::Echec)?;
                        continue;
                    }
                    Some(Reponse::SurPrises(_) | Reponse::Personnage { .. } | Reponse::Accord { .. }) => continue,
                    None => return Err(Rate::Arretee),
                },
                () = annulation.annulee() => {
                    self.services.creations.refuser(&texte(demande, "requestId"));
                    self.changer(|d| d.attente = None);
                    self.accord_attendu(&mut attendue);
                    return Err(Rate::Arretee);
                }
                () = delai => None,
            };
            // Une image suivante d'une série, la série commencée : le message attend sa fin.
            if let Some(Decidee {
                decision: Decision::Laisser,
                retour,
                ..
            }) = decidee
            {
                if rang_en_serie(demande) > 1 {
                    let _ = retour.send(Err(Probleme::new(Code::BoucleTourSansAttente)));
                    continue;
                }
                self.services.creations.refuser(&texte(demande, "requestId"));
                self.changer(|d| d.attente = None);
                self.accord_attendu(&mut attendue);
                return Ok(Issue {
                    contenu: mots::refusee(false),
                    refusee: true,
                    ..Issue::default()
                });
            }
            let (accord, retour) = match decidee {
                None => {
                    // Personne n'a décidé : partie seule, comme les réglages le permettent (une étape de
                    // l'application, comme un « Générer » du Studio).
                    attendre_la_page = false;
                    (
                        Accord {
                            proposition: texte(demande, "requestId"),
                            permission: Some(if application { "once" } else { "auto" }.into()),
                            jeton: Some(texte(demande, "approvalToken")),
                            studio: application,
                            ..Accord::default()
                        },
                        None,
                    )
                }
                Some(Decidee {
                    decision: Decision::Refuser { carte },
                    proposition,
                    retour,
                }) => {
                    // Une autre proposition que celle qui attend : sa révision (refusée avec elle), ou une carte
                    // d'avant restée dans un autre onglet, qui ne refuse rien ici.
                    let celle_ci = texte(demande, "requestId");
                    if proposition != celle_ci {
                        if !self.services.creations.connue(&proposition) {
                            let _ = retour.send(Err(Probleme::new(Code::BoucleTourSansAttente)));
                            continue;
                        }
                        self.services.creations.refuser(&proposition);
                    }
                    self.services.creations.refuser(&celle_ci);
                    let _ = retour.send(Ok(json!({"denied": true})));
                    self.changer(|d| d.attente = None);
                    self.accord_attendu(&mut attendue);
                    return Ok(Issue {
                        contenu: mots::refusee(carte),
                        refusee: true,
                        ..Issue::default()
                    });
                }
                Some(Decidee {
                    decision: Decision::Laisser,
                    ..
                }) => continue,
                Some(Decidee {
                    decision: Decision::Executer(mut accord),
                    retour,
                    ..
                }) => {
                    // Partie seule dans le Studio, une étape de l'application ne dépend pas des réglages.
                    if application && accord.permission.as_deref() == Some("auto") {
                        accord.permission = Some("once".into());
                    }
                    (*accord, Some(retour))
                }
            };
            // « Générer » d'une proposition que le créateur ne connaît plus et qui n'est pas celle qui attend (une
            // carte d'avant, restée dans un autre onglet) : refusé à sa page, et celle qui attend attend encore. Jamais
            // refaite à sa place : son accord ne vaut que pour elle.
            let celle_ci = texte(demande, "requestId");
            if accord.proposition != celle_ci && !self.services.creations.connue(&accord.proposition) {
                if let Some(retour) = retour {
                    let _ = retour.send(Err(Probleme::new(Code::AppelExpire)));
                }
                continue;
            }
            attendre_la_page = false;
            self.accord_attendu(&mut attendue);
            // Une autre création tient la carte, ou attend depuis plus longtemps : celle-ci prend son tour après elle.
            let place = match self.a_son_tour(demande, &accord, gardee).await? {
                Tour::Venu(place) => place,
                Tour::Arrete => {
                    self.services.creations.refuser(&accord.proposition);
                    self.services.creations.refuser(&celle_ci);
                    self.changer(|d| (d.attente, d.creation) = (None, None));
                    return Err(Rate::Arretee);
                }
                Tour::Confiee => {
                    self.changer(|d| (d.attente, d.creation) = (None, None));
                    return Ok(Issue {
                        contenu: mots::en_file(),
                        confiee: true,
                        ..Issue::default()
                    });
                }
                Tour::Refusee { carte } => {
                    self.services.creations.refuser(&accord.proposition);
                    self.services.creations.refuser(&celle_ci);
                    self.changer(|d| (d.attente, d.creation) = (None, None));
                    return Ok(Issue {
                        contenu: mots::refusee(carte),
                        refusee: true,
                        ..Issue::default()
                    });
                }
            };
            // De l'accord à sa fin : une étape du tour, dite à la page avec l'état qui suit.
            self.vivant.etape_de_l_appel(Genre::Genere, &nom, &appel);
            let effet = Effet::Creation {
                appel: appel.clone(),
                proposition: accord.proposition.clone(),
                demande: demande.clone(),
            };
            // Acceptée : une page qui revient montre sa carte dès maintenant (le moteur peut mettre du temps à partir).
            self.changer(|d| {
                d.attente = None;
                d.creation = Some(demande.clone());
            });
            self.ecrire(EtatTour::Effet, Some(&effet), false)
                .await
                .map_err(Rate::Echec)?;
            let mut accord = accord;
            let mut accepte = self.accepter(&accord).await;
            if let Err(probleme) = &accepte
                && probleme.code == Code::AppelExpire
                && accord.proposition == celle_ci
                && !annulation.est_annulee()
                && let Some(nouvelle) = self.reproposer(demande).await
            {
                // Écartée par de plus récentes pendant qu'elle attendait : la même, proposée de nouveau.
                *demande = nouvelle;
                accord.proposition = texte(demande, "requestId");
                accord.jeton = Some(texte(demande, "approvalToken"));
                accepte = self.accepter(&accord).await;
            }
            match accepte {
                Ok(vue) => {
                    if let Some(retour) = retour {
                        let _ = retour.send(Ok(vue.clone()));
                    }
                    break (vue, accord, place);
                }
                Err(probleme) => {
                    // Le créateur ne l'a pas lancée : rien n'a été généré.
                    self.vivant.etape_oubliee();
                    self.changer(|d| d.creation = None);
                    if annulation.est_annulee() {
                        self.services.creations.refuser(&accord.proposition);
                        if let Some(retour) = retour {
                            let _ = retour.send(Err(probleme));
                        }
                        return Err(Rate::Arretee);
                    }
                    // Un réglage changé depuis, ou, payante, elle ne part pas pendant qu'autre chose tourne : elle attend
                    // de nouveau l'utilisateur, à qui la page la redemande.
                    if probleme.drapeaux.retenue || probleme.code == Code::CloudCreationEnCours {
                        demande["autoAllow"] = json!(false);
                        self.changer(|d| {
                            d.attente = Some(Attente::Creation {
                                appel: appel.clone(),
                                demande: demande.clone(),
                            })
                        });
                        attendue = true;
                        self.vivant.etape_de_l_appel(Genre::Attend, &nom, &appel);
                        let ecrit = self.ecrire(EtatTour::Attente, None, false).await;
                        if let Some(retour) = retour {
                            let _ = retour.send(Err(probleme));
                        }
                        ecrit.map_err(Rate::Echec)?;
                        continue;
                    }
                    if let Some(retour) = retour {
                        let _ = retour.send(Err(probleme.clone()));
                    }
                    return Err(Rate::Echec(probleme));
                }
            }
        };
        let id = texte(&travail, "id");
        let fini = self.suivre(&id, demande, &accord, gardee, place.as_deref()).await;
        // Qu'elle ait réussi, raté ou été arrêtée : elle a pris ce temps.
        self.vivant.etape_finie(None);
        self.changer(|d| d.creation = None);
        let Some(fini) = fini? else {
            return Ok(Issue {
                contenu: mots::en_cours(),
                confiee: true,
                ..Issue::default()
            });
        };
        let Some(fiche) = fini.get("record").filter(|r| r.is_object()).cloned() else {
            // Elle seule arrêtée, la réponse non : un arrêt, pas un échec que le modèle expliquerait.
            if texte(&fini, "state") == "cancelled" {
                return Ok(Issue {
                    contenu: mots::arretee(),
                    refusee: true,
                    arretee: true,
                    ..Issue::default()
                });
            }
            let erreur = texte(&fini, "error");
            return Ok(Issue {
                contenu: mots::echouee(&erreur, self.agent_allume()),
                echouee: true,
                erreur,
                refaire: fini.get("refaire").filter(|r| r.is_object()).cloned(),
                ..Issue::default()
            });
        };
        let erreur = if texte(&fini, "state") == "done" {
            String::new()
        } else {
            let dite = texte(&fini, "error");
            if dite.is_empty() {
                mots::INTERROMPUE_APRES.into()
            } else {
                dite
            }
        };
        Ok(Issue {
            contenu: mots::contenu_de_prise(&fiche, Some(&verbe), gardee, &erreur),
            fiche: Some(fiche),
            echouee: !erreur.is_empty(),
            erreur,
            ..Issue::default()
        })
    }

    /// Le tour de cette création dans la file, attendu en le disant.
    async fn a_son_tour(&mut self, demande: &Value, accord: &Accord, gardee: bool) -> Result<Tour, Rate> {
        let creations = self.services.creations.clone();
        let Some(place) = creations
            .prendre_place(demande, &self.vivant.conversation, &self.projet)
            .await
        else {
            return Ok(Tour::Venu(None));
        };
        if !place.a_son_tour().await {
            creations.garder_pour_la_file(&accord.proposition);
            place.dire().await;
            let annulation = self.vivant.annulation.clone();
            self.vivant.etape_de_l_appel(
                Genre::Attend,
                &axolithe_core::textes::texte(Code::BoucleAttendCreation, &[]),
                &id_d_appel(demande),
            );
            // Déjà acceptée : la page la montre et la suit, sans rien redemander.
            self.changer(|d| d.creation = Some(demande.clone()));
            self.ecrire(EtatTour::File, None, false).await.map_err(Rate::Echec)?;
            while !place.a_son_tour().await {
                tokio::select! {
                    () = tokio::time::sleep(PAS) => {}
                    () = annulation.annulee() => {
                        self.vivant.etape_finie(None);
                        return Ok(Tour::Arrete);
                    }
                    Some(reponse) = self.reponses.recv() => {
                        // Refusée pendant qu'elle attend ; « Générer » une seconde fois ne change rien.
                        let Reponse::Decision(decidee) = reponse else { continue };
                        if matches!(decidee.decision, Decision::Laisser) {
                            // Un message arrive : la file la fera sans ce tour. L'image suivante d'une série commencée
                            // garde son tour, le message attend ; un personnage à remplacer, fait en plusieurs étapes,
                            // est annulé comme à sa vérification.
                            let Some(contenus) = self.confiable.clone() else {
                                self.vivant.etape_finie(None);
                                return Ok(Tour::Refusee { carte: false });
                            };
                            let confiee = self.a_confier(demande, accord, gardee, contenus);
                            if rang_en_serie(demande) <= 1 && place.confier(confiee, None).await {
                                self.vivant.etape_finie(None);
                                return Ok(Tour::Confiee);
                            }
                            let _ = decidee.retour.send(Err(Probleme::new(Code::BoucleTourSansAttente)));
                            continue;
                        }
                        let celle_ci = decidee.proposition == texte(demande, "requestId");
                        if let (true, Decision::Refuser { carte }) = (celle_ci, &decidee.decision) {
                            let carte = *carte;
                            let _ = decidee.retour.send(Ok(json!({"denied": true})));
                            self.vivant.etape_finie(None);
                            return Ok(Tour::Refusee { carte });
                        }
                        let _ = decidee.retour.send(Err(Probleme::new(Code::BoucleTourSansAttente)));
                    }
                }
            }
            self.vivant.etape_finie(None);
        }
        place.dire().await;
        Ok(Tour::Venu(Some(place)))
    }

    /// Cette création, avec tout ce qu'il faut à la file pour la faire sans ce tour.
    fn a_confier(&self, demande: &Value, accord: &Accord, gardee: bool, contenus: Vec<String>) -> Confiee {
        Confiee {
            demande: demande.clone(),
            accord: accord.clone(),
            studio: self.dans_le_studio(demande),
            gardee,
            contenus,
            total: 0,
        }
    }

    /// Un message écrit pendant qu'elle se fait attend sa réponse, et le modèle peut la donner sans attendre sa fin : ce que
    /// la file reçoit. Rien : le message attend.
    async fn a_laisser(&self, demande: &Value, accord: &Accord, gardee: bool) -> Option<Confiee> {
        if self.famille.is_some()
            || !self.vivant.message_depose.load(Ordering::SeqCst)
            || !self.services.modeles.repond_pendant_une_creation()
        {
            return None;
        }
        // Celles de sa série déjà faites la suivent : la file reconnaît la sienne à leur nombre.
        let contenus = self.confiable.clone()?;
        let connues = rang_en_serie(demande).max(1) == contenus.len() as u64 + 1;
        (connues && self.un_message_attend().await).then(|| self.a_confier(demande, accord, gardee, contenus))
    }

    /// L'accord qui était attendu est donné, refusé ou n'est plus attendu : cette attente est une étape finie.
    fn accord_attendu(&mut self, attendue: &mut bool) {
        if std::mem::take(attendue) {
            self.vivant.etape_finie(None);
        }
    }

    /// L'accord donné au créateur. La réponse arrêtée pendant qu'il vérifie (le moteur démarre, le compte et le prix sont
    /// relus), la création l'est aussitôt : elle ne part pas.
    async fn accepter(&self, accord: &Accord) -> Result<Value, Probleme> {
        let creations = &self.services.creations;
        let mut acceptation = creations.accepter(accord.clone());
        tokio::select! {
            biased;
            accepte = &mut acceptation => accepte,
            () = self.vivant.annulation.annulee() => {
                creations.refuser(&accord.proposition);
                acceptation.await
            }
        }
    }

    /// La même proposition, faite de nouveau par le créateur (écartée, ou le serveur relancé).
    pub(super) async fn reproposer(&mut self, demande: &Value) -> Option<Value> {
        let appel = demande.get("call").cloned()?;
        let rang = self
            .messages
            .iter()
            .position(|m| {
                m.get("tool_calls")
                    .and_then(Value::as_array)
                    .is_some_and(|a| a.iter().any(|c| c.get("id") == appel.get("id")))
            })
            .unwrap_or(self.messages.len());
        let consignes = self.consignes.clone().unwrap_or_default();
        let page =
            axolithe_agent::transcription::messages_de_la_page(&self.messages[..rang], Some(&consignes), false, "");
        let contexte = Contexte {
            conversation: self.vivant.conversation.clone(),
            tour: self.vivant.id.clone(),
            messages: page,
            citees: Vec::new(),
            gardes: !self.donnees().demande.in_studio,
        };
        // Le serveur relancé : le moteur des créations dit ses familles prêtes un moment après, et les workflows avec
        // lui. La proposition est redemandée jusque-là (une minute au plus).
        let mut essais = 0;
        let mut nouvelle = loop {
            match self.services.creations.proposer(appel.clone(), contexte.clone()).await {
                Ok(nouvelle) => break nouvelle,
                Err(probleme) if essais < REFAIRE_MAX && !self.vivant.annulation.est_annulee() => {
                    tracing::debug!("Proposition pas encore refaite : {probleme}");
                    essais += 1;
                    tokio::time::sleep(Duration::from_secs(1)).await;
                }
                Err(probleme) => {
                    tracing::warn!("Proposition non refaite : {probleme}");
                    return None;
                }
            }
        };
        // Ce qu'il avait changé sur la carte y est remis ; ce qui ne se peut plus : elle attend « Générer », montrée telle
        // qu'elle est.
        let (reprise, entiere) = self.services.creations.reprendre_les_modifs(nouvelle, demande).await;
        nouvelle = reprise;
        let attend = !entiere || demande.get("autoAllow") == Some(&Value::Bool(false));
        garder_les_mots(&mut nouvelle, demande);
        if attend {
            nouvelle["autoAllow"] = json!(false);
            self.services.creations.retenir(&texte(&nouvelle, "requestId"));
        }
        Some(nouvelle)
    }

    /// Suit la création `id` jusqu'à sa fin ; arrêtée par le tour, elle s'arrête et rend la carte d'abord. Rien : un message
    /// attend, elle est laissée à la file, qui la suit à sa place.
    async fn suivre(
        &mut self,
        id: &str,
        demande: &Value,
        accord: &Accord,
        gardee: bool,
        mut place: Option<&dyn PlaceEnFile>,
    ) -> Result<Option<Value>, Rate> {
        let annulation = self.vivant.annulation.clone();
        let mut arretee: Option<std::time::Instant> = None;
        loop {
            let vue = self.services.creations.travail();
            match vue {
                Some(vue) if texte(&vue, "id") == id => {
                    let etat = texte(&vue, "state");
                    if arretee.is_none() {
                        self.part = part_faite(&vue).or(self.part);
                    }
                    if matches!(etat.as_str(), "done" | "error" | "cancelled") {
                        // Arrêtée trop tard, sa prise est faite : elle se dit comme telle, et le tour s'arrête ensuite.
                        if (arretee.is_some() || annulation.est_annulee())
                            && !vue.get("record").is_some_and(Value::is_object)
                        {
                            return Err(Rate::Arretee);
                        }
                        if etat != "cancelled" {
                            self.part = None;
                        }
                        return Ok(Some(vue));
                    }
                }
                Some(_) | None => {
                    return Err(Rate::Echec(Probleme::new(Code::BoucleCreationRemplacee)));
                }
            }
            if arretee.is_none() && annulation.est_annulee() {
                self.services.creations.arreter(id);
                arretee = Some(std::time::Instant::now());
            }
            if arretee.is_some_and(|depuis| depuis.elapsed() > ARRET_MAX) {
                return Err(Rate::Arretee);
            }
            if arretee.is_none()
                && let Some(sienne) = place
                && let Some(confiee) = self.a_laisser(demande, accord, gardee).await
            {
                if sienne.confier(confiee, Some(id.to_string())).await {
                    return Ok(None);
                }
                // La file ne la prend pas : elle finit ici, comme si le modèle ne pouvait pas répondre.
                place = None;
            }
            tokio::time::sleep(PAS).await;
        }
    }
}

/// Le rang de l'image dans sa série ; 0 hors d'une série.
fn rang_en_serie(demande: &Value) -> u64 {
    demande.pointer("/series/index").and_then(Value::as_u64).unwrap_or(0)
}

/// La création faite, la carte seule tenue après elle (`madeHeld`).
fn fait_carte_tenue(erreur: &str) -> bool {
    const LIBERATION: &str = "Libération du moteur de génération non confirmée";
    match erreur.find(LIBERATION) {
        Some(ici) => erreur[..ici].trim().is_empty(),
        None => false,
    }
}

/// Après une création, le modèle de chat a cinq minutes pour revenir sur la carte (`backAfterCreation`).
const RETOUR_DU_MODELE: Duration = Duration::from_secs(5 * 60);

impl Conduite {
    /// Le modèle de chat revenu de la carte ; faux s'il ne l'est pas dans ses cinq minutes.
    pub(super) async fn modele_revenu(&mut self) -> Result<bool, Arret> {
        if self.services.modeles.pret() {
            return Ok(true);
        }
        let annulation = self.vivant.annulation.clone();
        let limite = axolithe_core::Annulation::new();
        let vivant = self.vivant.clone();
        let fil = self.services.fil.clone();
        let attend = move || {
            crate::evenement::publier(
                &fil,
                &vivant.id,
                &vivant.conversation,
                &crate::evenement::EvenementTour::AttendModele { apres: true },
            );
        };
        let modeles = self.services.modeles.clone();
        let suivi = {
            let limite = limite.clone();
            let annulation = annulation.clone();
            tokio::spawn(async move {
                tokio::select! {
                    () = tokio::time::sleep(RETOUR_DU_MODELE) => {}
                    () = annulation.annulee() => {}
                }
                limite.annuler();
            })
        };
        let revenu = modeles.attendre_pret(&limite, &attend).await;
        suivi.abort();
        if annulation.est_annulee() {
            return Err(Arret::Arrete);
        }
        Ok(revenu.is_ok())
    }

    /// Les mots du modèle sur ce qu'il a regardé, gardés comme l'analyse de chaque prise (`saveReview`).
    pub(super) async fn garder_les_analyses(&mut self, sortie: &crate::passage::Sortie) {
        if self.regardees.is_empty() || sortie.texte.trim().is_empty() || sortie.fin == "length" {
            return;
        }
        if matches!(
            sortie.demande,
            Some(
                crate::passage::Demande::Ressources { .. }
                    | crate::passage::Demande::ListeDesReferences { .. }
                    | crate::passage::Demande::Sortie(_)
                    | crate::passage::Demande::Sorties { .. }
                    | crate::passage::Demande::Invalide { .. }
                    | crate::passage::Demande::Agent { .. }
                    | crate::passage::Demande::Repete { .. }
            )
        ) {
            return;
        }
        let statut = if sortie.demande.is_some() {
            "correction_requested"
        } else {
            "reviewed"
        };
        for regardee in self.regardees.clone() {
            let session = self.services.session.clone();
            let historique = self.historique;
            let analyse =
                json!({"text": sortie.texte, "status": statut, "checkedAt": axolithe_store::instants::maintenant()});
            let gardee = self
                .services
                .base
                .faire(move |connexion| {
                    let mut fiche = axolithe_store::prises::obtenir(
                        connexion,
                        &session,
                        regardee["conversationId"].as_str().unwrap_or_default(),
                        regardee["id"].as_str().unwrap_or_default(),
                        false,
                    )?;
                    fiche.insert("analysis".into(), analyse);
                    axolithe_store::prises::mettre(connexion, &session, &Value::Object(fiche), historique)
                })
                .await;
            if let Err(probleme) = gardee {
                // La page le disait (« Analyse de galerie non enregistrée ») ; les autres prises restent à faire.
                self.publier(EvenementTour::Avertir {
                    message: format!("Analyse de galerie non enregistrée : {}", probleme.texte()),
                });
                return;
            }
        }
        self.regardees.clear();
    }
}
