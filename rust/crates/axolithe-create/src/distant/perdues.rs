//! Les créations parties chez un service et perdues de vue (Axolithe arrêté, le réseau coupé, « Arrêter ») : une ligne du
//! registre « sent » (un arrêt brutal) ou « unknown », sans prise, que rien ne suit plus et de moins de trois jours. Rien
//! n'est repris de lui-même : elles sont dites dans Paramètres › Cloud, avec « Retrouver » (ce que cet ordinateur en a
//! déjà, sinon une lecture chez le service, jamais un nouvel envoi ; sans travail à lire, ce qui est perdu est dit) et
//! « J'ai vu ».

use std::sync::Arc;
use std::time::Duration;

use axolithe_core::{Annulation, Code, Probleme};
use axolithe_store::js::{nombre, vrai};
use axolithe_store::{instants, prises};
use serde_json::{Map, Value, json};

use super::envoi::Fin;
use super::modele::{Compte, Media};
use super::nombres::{dollars, nombre_lu, texte_js};
use super::rangement::Rangement;
use super::registre::{self, Ligne, depense};
use super::service::{Fait, Panne, Suivi, chaine};
use super::{Distant, depassement, tenir};

/// Une création perdue de vue est dite trois jours.
const JOURS: i64 = 3;
/// « Retrouver » attend son service dix minutes au plus.
const CHERCHER: Duration = Duration::from_secs(10 * 60);

/// Ce qui est dit d'une création perdue de vue, selon sa sorte ; `arret` : Axolithe s'est arrêté pendant qu'elle se faisait.
pub fn phrase(media: Option<&str>, arret: bool) -> String {
    let sorte = match media {
        Some("video") => "Une vidéo demandée",
        Some("image") => "Une image demandée",
        Some("audio") => "Un son demandé",
        Some(_) | None => "Une création demandée",
    };
    let payee = if media == Some("audio") {
        "il a pu être payé"
    } else {
        "elle a pu être payée"
    };
    if arret {
        format!("{sorte} en ligne était en cours quand Axolithe s’est arrêté : {payee}.")
    } else if media == Some("audio") {
        format!("{sorte} en ligne n’a pas été suivi jusqu’à sa fin : {payee}.")
    } else {
        format!("{sorte} en ligne n’a pas été suivie jusqu’à sa fin : {payee}.")
    }
}

fn ouverte(ligne: &Ligne) -> bool {
    matches!(ligne.get("state").and_then(Value::as_str), Some("sent" | "unknown")) && !vrai(ligne.get("take"))
}

/// Ce qu'une création demandée à son service donne : elle, ou ce qui est à dire d'elle.
enum Relue {
    Faite(Fait),
    Dite(Value),
}

fn dit(etat: &str, said: String) -> Value {
    json!({ "state": etat, "said": said })
}

fn inconnue(nom: &str) -> Value {
    dit(
        "missing",
        format!("{nom} ne la connaît pas (ou plus) avec cette clé : regardez vos créations chez {nom}."),
    )
}

impl Distant {
    /// Les créations perdues de vue à dire ; `toutes` : vues ou non, sans limite d'âge (ce que la conversation dit de
    /// leur appel).
    pub async fn perdues(&self, toutes: bool) -> Result<Vec<Value>, Probleme> {
        let depuis = self.maintenant() - JOURS * 24 * 60 * 60 * 1000;
        let lignes = registre::lignes(&self.base).await?;
        let miennes = tenir(&self.etat).miennes.clone();
        Ok(lignes
            .iter()
            .filter(|ligne| {
                let id = chaine(ligne.get("id"));
                let recente = ligne
                    .get("at")
                    .and_then(Value::as_str)
                    .and_then(instants::ms)
                    .is_some_and(|le| le >= depuis);
                ouverte(ligne) && !miennes.contains(&id) && (toutes || (!vrai(ligne.get("seen")) && recente))
            })
            .map(|ligne| {
                let compte = ligne.get("account").cloned().unwrap_or(Value::Null);
                let nom = compte
                    .as_str()
                    .and_then(Compte::depuis)
                    .map_or_else(|| chaine(Some(&compte)), |compte| compte.nom().to_owned());
                let media = ligne.get("media").and_then(Value::as_str);
                let mut perdue = Map::new();
                perdue.insert("id".into(), ligne.get("id").cloned().unwrap_or(Value::Null));
                perdue.insert("at".into(), ligne.get("at").cloned().unwrap_or(Value::Null));
                perdue.insert("account".into(), compte);
                perdue.insert("accountName".into(), json!(nom));
                perdue.insert(
                    "model".into(),
                    ligne
                        .get("modelName")
                        .filter(|nom| !nom.is_null())
                        .cloned()
                        .unwrap_or_else(|| json!("")),
                );
                perdue.insert(
                    "media".into(),
                    ligne
                        .get("media")
                        .filter(|media| !media.is_null())
                        .cloned()
                        .unwrap_or(Value::Null),
                );
                perdue.insert("price".into(), json!(dollars(depense(ligne))));
                if let Some(appel) = ligne.get("callId").filter(|appel| vrai(Some(appel))) {
                    perdue.insert("callId".into(), appel.clone());
                }
                perdue.insert(
                    "said".into(),
                    json!(phrase(media, ligne.get("state") == Some(&json!("sent")))),
                );
                Value::Object(perdue)
            })
            .collect())
    }

    /// « J'ai vu » : la ligne quitte la page ; le registre garde ce qu'elle compte.
    pub async fn perdue_vue(&self, id: &str) -> Result<(), Probleme> {
        if registre::ligne(&self.base, id).await?.is_none() {
            return Err(Probleme::new(Code::CloudPlusAuRegistre));
        }
        registre::noter(&self.base, id, Map::from_iter([("seen".to_owned(), json!(true))])).await?;
        tenir(&self.etat).recus.remove(id);
        Ok(())
    }

    /// « Retrouver » : où en est cette création chez son service, par la demande de suivi, jamais un nouvel envoi :
    /// rien de payé de plus. Faite, son fichier est rangé comme une prise ordinaire, et sa ligne mise au coût réel (la
    /// même ligne : jamais comptée deux fois). Rend `{ state, said, take?, record?, over? }`.
    ///
    /// Dans une tâche à part : lâchée par la page (rechargée pendant le suivi), la recherche était abandonnée avec sa
    /// demande, et la création restait « déjà cherchée » jusqu'au lancement suivant.
    pub async fn retrouver(self: &Arc<Self>, id: &str) -> Result<Value, Probleme> {
        if !tenir(&self.etat).cherchees.insert(id.to_owned()) {
            return Err(Probleme::new(Code::CloudDejaCherchee));
        }
        let (distant, cherchee) = (self.clone(), id.to_owned());
        let trouve = tokio::spawn(async move {
            let trouve = distant.chercher(&cherchee).await;
            tenir(&distant.etat).cherchees.remove(&cherchee);
            trouve
        })
        .await;
        trouve.map_err(Probleme::interne)?
    }

    async fn chercher(self: &Arc<Self>, id: &str) -> Result<Value, Probleme> {
        let ligne = registre::ligne(&self.base, id).await?;
        let Some(ligne) = ligne.filter(ouverte) else {
            return Err(Probleme::new(Code::CloudPlusARetrouver));
        };
        if tenir(&self.etat).miennes.contains(id) {
            return Err(Probleme::new(Code::CloudPlusARetrouver));
        }
        let conversation = chaine(ligne.get("conversationId"));
        let course = ligne.get("runId").and_then(Value::as_str).map(str::to_owned);
        // Sa prise déjà rangée (le registre coupé avant son issue) : reprise, jamais rangée deux fois.
        if let Some(course) = &course {
            let session = self.session.clone();
            let (conversation, course) = (conversation.clone(), course.clone());
            let deja = self
                .base
                .faire(
                    move |connexion| match prises::obtenir(connexion, &session, &conversation, &course, false) {
                        Ok(trouvee) => Ok(Some(trouvee)),
                        Err(probleme) if probleme.statut == 404 => Ok(None),
                        Err(probleme) => Err(probleme),
                    },
                )
                .await?;
            if let Some(deja) = deja {
                let prise = deja
                    .get("outputs")
                    .and_then(|sorties| sorties.pointer("/0/take"))
                    .cloned();
                let cout = deja
                    .get("parameters")
                    .and_then(|parametres| parametres.pointer("/cloud/cost"))
                    .filter(|cout| !cout.is_null())
                    .or_else(|| ligne.get("cost"))
                    .cloned()
                    .unwrap_or(Value::Null);
                let change = Map::from_iter([
                    ("state".to_owned(), json!("done")),
                    ("cost".to_owned(), cout),
                    ("take".to_owned(), prise.clone().unwrap_or(Value::Null)),
                ]);
                registre::regler(&self.base, id, change).await?;
                let mut trouvee = Map::new();
                trouvee.insert("state".into(), json!("done"));
                trouvee.insert("said".into(), json!("Retrouvée, dans les Archives."));
                if let Some(prise) = prise.filter(|prise| prise.is_u64()) {
                    trouvee.insert("take".into(), prise);
                }
                trouvee.insert(
                    "record".into(),
                    json!({ "id": deja.get("id"), "conversationId": deja.get("conversationId") }),
                );
                return Ok(Value::Object(trouvee));
            }
        }
        let compte = super::compte_de(ligne.get("account"))?;
        let nom = compte.nom();
        let media = ligne
            .get("media")
            .and_then(Value::as_str)
            .and_then(Media::depuis)
            .unwrap_or(Media::Video);
        let mut notes = Vec::new();
        let fait = match self.deja_recu(&ligne, id, media) {
            Some(fait) => fait,
            None => match self.relire(&ligne, id, compte, media).await? {
                Relue::Faite(fait) => {
                    notes.push(format!("Retrouvée chez {nom} après un arrêt d’Axolithe."));
                    fait
                }
                Relue::Dite(dite) => return Ok(dite),
            },
        };
        let estime = nombre_lu(ligne.get("estimate")).unwrap_or(f64::NAN);
        let depasse = depassement(estime, fait.cout, nom);
        if let Some(depasse) = &depasse {
            notes.push(depasse.clone());
        }
        let course = match course {
            Some(course) => course,
            None => {
                let course = uuid::Uuid::new_v4().to_string();
                registre::noter(&self.base, id, Map::from_iter([("runId".to_owned(), json!(course))])).await?;
                course
            }
        };
        let nom_du_modele = ligne
            .get("modelName")
            .and_then(Value::as_str)
            .filter(|nom| !nom.is_empty())
            .unwrap_or(nom)
            .to_owned();
        let cout = fait.cout;
        let rangement = Rangement {
            ligne: id,
            id: &course,
            nom: &nom_du_modele,
            media,
            entree: ligne.get("model").and_then(Value::as_str).unwrap_or_default(),
            compte,
            modele: ligne.get("providerModel").and_then(Value::as_str).unwrap_or_default(),
            prix: estime,
            prix_max: ligne.get("priceMax") == Some(&Value::Bool(true)),
            prompt: ligne.get("prompt").and_then(Value::as_str).unwrap_or_default(),
            secondes: nombre_lu(ligne.get("seconds")),
            format: ligne.get("format").and_then(Value::as_str),
            roles: Vec::new(),
            conversation: &conversation,
            appel: ligne.get("callId").and_then(Value::as_str),
            notes: &notes,
            duree_ms: 0,
        };
        let (fiche, gardee) = match self.ranger(&rangement, fait).await {
            Ok(rangee) => rangee,
            Err(fin) => {
                let said = match fin {
                    Fin::Dit(probleme) => probleme.texte(),
                    Fin::Echec(probleme) => Probleme::new(Code::CloudPriseNonRangee)
                        .avec("raison", probleme.texte())
                        .texte(),
                    Fin::Arret => Probleme::new(Code::CloudArretee).texte(),
                };
                return Ok(dit("error", said));
            }
        };
        if !gardee {
            // La base la refuse encore : montrée dans cette session, à retrouver au lancement suivant.
            tenir(&self.etat).miennes.insert(id.to_owned());
        }
        let prise = fiche.pointer("/outputs/0/take").cloned().filter(Value::is_u64);
        let cout = cout
            .map(nombre)
            .unwrap_or_else(|| ligne.get("cost").cloned().unwrap_or(Value::Null));
        registre::regler(
            &self.base,
            id,
            Map::from_iter([
                ("state".to_owned(), json!(if gardee { "done" } else { "unknown" })),
                ("cost".to_owned(), cout.clone()),
                (
                    "take".to_owned(),
                    prise.clone().filter(|_| gardee).unwrap_or(Value::Null),
                ),
            ]),
        )
        .await?;
        let mut said = match &prise {
            Some(prise) => format!("Retrouvée : prise {prise}, dans les Archives"),
            None => "Retrouvée, dans les Archives".into(),
        };
        // Facturée plus que l'accord : « 0,37 $ (accordé 0,30 $) », comme sa fiche ; la phrase entière à part.
        match &depasse {
            Some(_) => said.push_str(&format!(
                " · {} (accordé {}).",
                dollars(cout.as_f64().unwrap_or(f64::NAN)),
                dollars(estime)
            )),
            None => said.push('.'),
        }
        let mut trouvee = Map::new();
        trouvee.insert("state".into(), json!("done"));
        trouvee.insert("said".into(), json!(said));
        if let Some(depasse) = depasse {
            trouvee.insert("over".into(), json!(depasse));
        }
        if let Some(prise) = prise {
            trouvee.insert("take".into(), prise);
        }
        trouvee.insert(
            "record".into(),
            json!({ "id": fiche.get("id"), "conversationId": fiche.get("conversationId") }),
        );
        Ok(Value::Object(trouvee))
    }

    /// Cette création, demandée à son service.
    async fn relire(&self, ligne: &Ligne, id: &str, compte: Compte, media: Media) -> Result<Relue, Probleme> {
        let nom = compte.nom();
        let travail = chaine(ligne.get("job"));
        // Une image, un son d'OpenRouter : leur fichier n'était que dans la réponse.
        if travail.is_empty() && media != Media::Video {
            return Ok(Relue::Dite(dit(
                "missing",
                Probleme::new(Code::CloudRenduUneFois).avec("compte", nom).texte(),
            )));
        }
        if travail.is_empty() {
            return Ok(Relue::Dite(inconnue(nom)));
        }
        let cle = self.cle(compte).await?;
        if cle.is_empty() {
            return Err(Probleme::new(Code::CloudReconnecterPourRetrouver).avec("compte", nom));
        }
        let base = self.options.adresses.base(compte);
        let dossier = self.sorties.join(super::DOSSIER_DES_TELECHARGEMENTS);
        let _ = tokio::fs::create_dir_all(&dossier).await;
        let annulation = Annulation::new();
        let lu = tokio::time::timeout(CHERCHER, async {
            match compte {
                Compte::OpenRouter => super::openrouter::suivre(&cle, &base, &travail, "", &dossier, &annulation).await,
                Compte::Runware => super::runware::suivre(&cle, &base, &travail, media, &dossier, &annulation).await,
            }
        })
        .await
        .unwrap_or(Err(Panne::Service(axolithe_net::service::ErreurService::Delai)));
        Ok(match lu {
            Err(panne) if panne.produite() => {
                // Faite, son fichier ne se récupère pas : toujours due, au coût dit quand il l'est.
                let cout = panne
                    .cout()
                    .map(nombre)
                    .unwrap_or_else(|| ligne.get("cost").cloned().unwrap_or(Value::Null));
                registre::regler(
                    &self.base,
                    id,
                    Map::from_iter([("state".to_owned(), json!("unknown")), ("cost".to_owned(), cout)]),
                )
                .await?;
                Relue::Dite(dit(
                    "lost",
                    format!(
                        "{nom} l’a faite, mais son fichier ne se récupère pas : regardez vos créations chez {nom}."
                    ),
                ))
            }
            Err(panne) => Relue::Dite(match panne.statut() {
                Some(404 | 410) => inconnue(nom),
                Some(401 | 403) => dit("error", Distant::echec_du_service(compte, &panne, nom).probleme.texte()),
                Some(_) | None => dit("error", format!("{nom} ne répond pas : réessayez plus tard.")),
            }),
            Ok(Suivi::EnCours { progression }) => {
                let pourcent = progression
                    .map(|progression| format!(" ({} %)", texte_js(axolithe_store::js::arrondi(progression))))
                    .unwrap_or_default();
                Relue::Dite(dit(
                    "running",
                    format!("Encore en cours chez {nom}{pourcent} : réessayez plus tard."),
                ))
            }
            Ok(Suivi::Rate(probleme)) => {
                // Ratée chez le service, comme au suivi : comptée pour rien (en général non facturée).
                registre::regler(&self.base, id, Map::from_iter([("state".to_owned(), json!("failed"))])).await?;
                Relue::Dite(dit("failed", probleme.texte()))
            }
            Ok(Suivi::Fait(fait)) => Relue::Faite(fait),
        })
    }
}
