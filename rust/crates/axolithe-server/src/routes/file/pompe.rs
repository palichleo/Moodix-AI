//! Ce qui fait avancer la file : une tâche du serveur, une création à la fois. Chaque départ est écrit avant de partir,
//! avec l'appel sous lequel la prise sera rangée ; au lancement, cet appel dit ce que l'arrêt d'Axolithe a coupé.

use std::sync::Weak;
use std::time::{Duration, Instant};

use axolithe_agent::film::plans::{self, Demande, Depart};
use axolithe_core::{Code, Probleme};
use axolithe_create::execution::Acceptation;
use axolithe_create::travail::part_faite;
use axolithe_store::file_creations::{self, DEPARTS_COUPES, EtatDeLigne, Ligne};
use axolithe_store::{bobines, instants};
use serde_json::{Value, json};

use super::chat;
use crate::etat::{Etat, Interieur};
use crate::routes::{tours, traces};

/// Le pas du suivi d'une création, et d'une file qui attend la carte.
const PAS: Duration = Duration::from_millis(250);
/// Ce qu'une ligne ratée garde quand la mémoire de la carte n'a pas suffi : la taille essayée.
pub(crate) const SANS_MEMOIRE: &str = "sansMemoire";
/// Après un lancement, le moteur des créations dit ses modèles un moment après : une création reprise l'attend.
const MOTEUR_REVENU: Duration = Duration::from_secs(90);

/// Au lancement, les prises du dernier lancement rangées : celle qui se créait est faite, ou elle attend de nouveau.
/// Puis la file repart où elle en était.
pub async fn au_lancement(etat: &Etat) {
    if let Err(probleme) = reprendre(etat).await {
        tracing::warn!("file des créations non reprise : {probleme}");
    }
    etat.a_creer.suivre(tokio::spawn(avancer(etat.faible())));
}

async fn reprendre(etat: &Etat) -> Result<(), Probleme> {
    for ligne in etat.base.faire(|connexion| file_creations::toutes(connexion)).await? {
        let (EtatDeLigne::EnCours, Some(appel)) = (ligne.etat, ligne.appel.clone()) else {
            continue;
        };
        if let Some(fiche) = prise_de(etat, &ligne, &appel).await {
            if chat::de(&ligne).is_some() {
                ranger_du_chat(etat, &ligne, &Value::Null, Some(&fiche)).await?;
            } else {
                finir(etat, &ligne, &fiche).await?;
            }
            continue;
        }
        let trop = ligne.essais >= DEPARTS_COUPES;
        tracing::info!("création de la file coupée par l’arrêt d’Axolithe : {}", ligne.id);
        let raison = Probleme::new(Code::FileInterrompue).texte();
        if trop {
            chat::echouee(etat, &ligne, &raison).await;
            traces::echouee(etat, &ligne, &raison).await;
        }
        etat.base
            .faire(move |connexion| {
                if trop {
                    file_creations::echouer(connexion, &ligne.id, &raison)
                } else {
                    file_creations::attendre(connexion, &ligne.id, ligne.essais)
                }
            })
            .await?;
    }
    Ok(())
}

async fn avancer(faible: Weak<Interieur>) {
    let lancement = Instant::now();
    let au_lancement = instants::maintenant();
    // Tenue tant que la file a de quoi faire : une réponse peut passer entre deux de ses créations.
    let mut eveil = None;
    loop {
        let Some(etat) = Etat::depuis(&faible) else { return };
        if etat.arret.est_annulee() {
            return;
        }
        eveil = if tient_eveille(&etat).await {
            eveil.or_else(|| Some(etat.eveil.garder()))
        } else {
            None
        };
        // Une création du Chat, laissée par sa réponse en chemin : le même travail, suivi d'ici.
        if let Some((ligne, travail)) = etat.a_creer.prendre_la_partie() {
            let appel = ligne.appel.clone().unwrap_or_default();
            suivre(&etat, &ligne, &appel, &travail).await;
            continue;
        }
        let (attend, partie) = match suivante(&etat).await {
            Ok(Some(ligne)) if ligne.cree_le < au_lancement && attend_un_geste(&etat) => (true, false),
            Ok(Some(ligne)) => {
                // Celles d'avant ce lancement attendent que le moteur soit là.
                let reessayer = ligne.cree_le < au_lancement && lancement.elapsed() < MOTEUR_REVENU;
                (true, creer(&etat, ligne, reessayer).await)
            }
            Ok(None) => (a_faire(&etat).await, false),
            Err(probleme) => {
                tracing::warn!("file des créations : {probleme}");
                (true, false)
            }
        };
        if partie {
            continue;
        }
        let reveil = etat.a_creer.reveil.clone();
        drop(etat);
        if attend {
            let _ = tokio::time::timeout(PAS * 2, reveil.notified()).await;
        } else {
            reveil.notified().await;
        }
    }
}

/// Quelque chose attend dans la file, et elle n'est pas en pause.
async fn a_faire(etat: &Etat) -> bool {
    // Axolithe va redémarrer pour une mise à jour : elle repart au retour, sur « Annuler », ou si la page ne répond plus.
    if etat.mises_a_jour.annoncee() {
        return true;
    }
    etat.base
        .faire(|connexion| {
            Ok(!file_creations::en_pause(connexion)?
                && file_creations::toutes(connexion)?
                    .iter()
                    .any(|l| l.etat == EtatDeLigne::Attend))
        })
        .await
        .unwrap_or(true)
}

/// Des créations acceptées attendent leur tour et partiront seules. Pas une file en pause, ni retenue par l'annonce
/// d'une mise à jour, ni derrière une carte à reprendre : celles-là attendent l'utilisateur.
async fn tient_eveille(etat: &Etat) -> bool {
    !etat.createur.carte_bloquee()
        && (!etat.a_creer.billets().is_empty()
            || (!etat.mises_a_jour.annoncee() && !attend_un_geste(etat) && a_faire(etat).await))
}

/// Une création d'avant ce lancement ne fait rien demander à Windows : sans Visual C++ et sans un geste depuis, elle
/// attend.
fn attend_un_geste(etat: &Etat) -> bool {
    !etat.a_creer.un_geste() && etat.moteur_python.demanderait_windows()
}

/// La première qui attend, quand la carte ne fait rien d'autre et qu'aucune création du Chat n'est avant elle.
async fn suivante(etat: &Etat) -> Result<Option<Ligne>, Probleme> {
    if etat.mises_a_jour.annoncee() {
        return Ok(None);
    }
    let premiere = etat
        .base
        .faire(|connexion| {
            if file_creations::en_pause(connexion)? {
                return Ok(None);
            }
            Ok(file_creations::toutes(connexion)?
                .into_iter()
                .find(|l| l.etat == EtatDeLigne::Attend))
        })
        .await?;
    Ok(match premiere {
        Some(ligne) if libre(etat, &ligne).await => Some(ligne),
        _ => None,
    })
}

/// Une réponse du Chat a besoin de la carte de la création : elle passe d'abord. Un message n'attend jamais que la
/// création déjà commencée.
pub(super) async fn une_reponse_d_abord(etat: &Etat, media: &str, sauf: &str) -> bool {
    crate::routes::cartes::local(etat)
        && etat.boucle().une_reponse_avance(sauf).await
        && !etat.moteurs.cartes.laisse_le_chat(media).await
}

/// Une création se fait, ici ou, payante, chez son service : une seule à la fois.
pub(super) fn une_creation_se_fait(etat: &Etat) -> bool {
    etat.createur.active() || etat.distant.cree_maintenant()
}

async fn libre(etat: &Etat, ligne: &Ligne) -> bool {
    !une_creation_se_fait(etat)
        && !etat
            .a_creer
            .billets()
            .iter()
            .any(|billet| billet.passe || billet.cree_le < ligne.cree_le)
        && !une_reponse_d_abord(etat, &ligne.media, "").await
}

/// L'identifiant d'un appel lancé à la main.
pub(super) fn appel_neuf() -> String {
    format!("action{}", &uuid::Uuid::new_v4().simple().to_string()[..24])
}

/// L'appel sous lequel cette création se range : connu dès la file, sauf pour un plan de film, qui l'a à son départ.
pub(in crate::routes) fn appel_de(ligne: &Ligne) -> Option<String> {
    if let Some(confiee) = chat::de(ligne) {
        return Some(chat::id_d_appel(&confiee));
    }
    ligne
        .demande
        .pointer("/proposition/callId")
        .or_else(|| ligne.demande.get("callId"))
        .and_then(Value::as_str)
        .map(str::to_string)
        .or_else(|| ligne.appel.clone())
}

/// Propose une création telle que la file la garde, sans la lancer. `appel` : l'identifiant sous lequel elle se rangera.
pub(super) async fn proposer(
    etat: &Etat,
    conversation: &str,
    demande: &Value,
    appel: Option<&str>,
) -> Result<Value, Probleme> {
    if let Some(montree) = demande.get("proposition") {
        return reproposer(etat, conversation, demande, montree).await;
    }
    let nom = demande.get("name").and_then(Value::as_str).unwrap_or_default();
    if !axolithe_agent::passages::studio::STUDIO_VERBES.contains(&nom) {
        return Err(Probleme::new(Code::ActionInconnue));
    }
    let mut arguments = demande.get("arguments").cloned().unwrap_or_else(|| json!({}));
    // Une série se demande dans le Chat ; ici, chaque essai est une création de la file.
    if let Some(arguments) = arguments.as_object_mut() {
        arguments.shift_remove("series");
    }
    let mut dit = crate::routes::creation::appel_a_la_main(nom, &arguments);
    if let Some(appel) = appel {
        dit["id"] = json!(appel);
    }
    let proposee = etat
        .createur
        .proposer(
            &[dit],
            axolithe_create::demande::Contexte {
                conversation: conversation.to_string(),
                tour: uuid::Uuid::new_v4().to_string(),
                styles: demande.get("styles").cloned(),
                a_la_main: true,
                ..axolithe_create::demande::Contexte::default()
            },
        )
        .await?;
    // Une création payante demande toujours son accord, à son prix : jamais dans la file.
    if etat.distant.proposition(&id_de(&proposee)).is_some() {
        oublier_la_proposition(etat, &proposee);
        return Err(Probleme::new(Code::FileSansCloud));
    }
    if proposee.get("missing").is_some_and(|m| !m.is_null()) {
        return Ok(proposee);
    }
    let mut proposee = match demande.get("size").filter(|t| t.is_object()) {
        Some(taille) => etat.createur.a_la_taille(proposee, taille).await,
        None => proposee,
    };
    if let Some(changements) = demande
        .get("edits")
        .filter(|e| e.as_object().is_some_and(|e| !e.is_empty()))
    {
        let revue = etat
            .createur
            .reviser(&json!({
                "requestId": proposee["requestId"],
                "approvalToken": proposee["approvalToken"],
                "edits": changements,
            }))
            .await;
        match revue {
            Ok(revue) => proposee = revue,
            Err(probleme) => {
                oublier_la_proposition(etat, &proposee);
                return Err(probleme);
            }
        }
    }
    Ok(proposee)
}

/// Une proposition déjà montrée, mise dans la file telle quelle : la même tant qu'elle est là ; Axolithe relancé, refaite
/// de son appel, avec ce que l'utilisateur y avait changé.
pub(in crate::routes) async fn reproposer(
    etat: &Etat,
    conversation: &str,
    demande: &Value,
    montree: &Value,
) -> Result<Value, Probleme> {
    if etat.createur.connait(&id_de(montree)) {
        return Ok(montree.clone());
    }
    let dit = |objet: &Value, cle: &str| super::dit(objet, cle);
    let appel = dit(montree, "callId");
    let refaite = if let Some(prise) = demande.get("refaite") {
        let ou = Some(dit(prise, "output_conversation")).filter(|ou| !ou.is_empty());
        let rang = prise.get("output_index").and_then(Value::as_u64).unwrap_or(0) as usize;
        etat.createur
            .refaire_sous(
                ou.as_deref().unwrap_or(conversation),
                &dit(prise, "output_id"),
                rang,
                appel,
            )
            .await?
    } else {
        let mut a_la_main = crate::routes::creation::appel_a_la_main(&dit(demande, "name"), &demande["arguments"]);
        a_la_main["id"] = json!(appel);
        etat.createur
            .proposer(
                &[a_la_main],
                axolithe_create::demande::Contexte {
                    conversation: conversation.to_string(),
                    tour: uuid::Uuid::new_v4().to_string(),
                    styles: demande.get("styles").cloned(),
                    versions: demande.get("versions").and_then(Value::as_str).map(str::to_string),
                    a_la_main: true,
                    tel_quel: montree["plan"]["parameters"]["expandPrompt"] == json!(false),
                    ..axolithe_create::demande::Contexte::default()
                },
            )
            .await?
    };
    let (refaite, entiere) = etat.createur.reprendre_les_modifs(refaite, demande).await;
    if entiere {
        let guides = crate::routes::maquette::de(etat).dossier_des_guides();
        let guidee = etat
            .createur
            .rendre_le_guide(&id_de(&refaite), &demande["guide"], &guides);
        return Ok(guidee.unwrap_or(refaite));
    }
    oublier_la_proposition(etat, &refaite);
    Err(Probleme::new(Code::AppelExpire))
}

fn id_de(proposee: &Value) -> String {
    super::dit(proposee, "requestId")
}

pub(super) fn oublier_la_proposition(etat: &Etat, proposee: &Value) {
    let id = id_de(proposee);
    if !id.is_empty() && !etat.distant.refuser(&id) {
        let _ = etat.createur.arreter(Some(&id), None);
    }
}

/// Ce qu'il faut demander pour un plan d'une bobine, d'après `projet`, où sa prise ira, tel qu'il est maintenant.
pub(super) async fn demande_du_plan(
    etat: &Etat,
    conversation: &str,
    projet: &str,
    film: &Value,
    plan: &str,
) -> Result<Demande, Probleme> {
    let mut prises = tours::creations_du_projet(etat, projet, Some(conversation.to_string())).await?;
    let d_ailleurs = crate::routes::bobines::prises::d_ailleurs(etat, film, &prises).await?;
    prises.extend(d_ailleurs.into_iter().map(|citee| citee.vue_de(projet)));
    let modeles = crate::routes::catalogue::modeles_video(etat).await;
    let membres = tours::membres_du_projet(etat, projet).await;
    plans::demande(
        film,
        plan,
        plans::Projet {
            prises: &prises,
            modeles: &modeles,
            membres: &membres,
        },
    )
}

/// La demande d'un plan, comme la file garde celle du Studio.
fn en_json(demande: &Demande) -> Value {
    let mut dite = json!({ "name": demande.verbe, "arguments": demande.arguments, "size": demande.taille });
    if let Some(styles) = &demande.styles {
        dite["styles"] = styles.clone();
    }
    if let Some(changements) = &demande.changements {
        dite["edits"] = changements.clone();
    }
    dite
}

/// Le nom du modèle qui fera ce plan ; refusé quand il lui manque un fichier.
pub(super) async fn modele_du_plan(etat: &Etat, conversation: &str, demande: &Demande) -> Result<String, Probleme> {
    let proposee = proposer(etat, conversation, &en_json(demande), None).await?;
    oublier_la_proposition(etat, &proposee);
    let nom = super::dit(&proposee, "workflowName");
    if proposee.get("missing").is_some_and(|m| !m.is_null()) {
        return Err(sans_ses_fichiers(&nom));
    }
    Ok(nom)
}

fn sans_ses_fichiers(nom: &str) -> Probleme {
    Probleme::new(Code::PlanModeleIndisponible)
        .avec("nom", nom)
        .avec("raison", "il n’est pas sur cet ordinateur.")
}

/// Une création proposée de nouveau (relancée, Axolithe redémarré) reste du modèle qu'elle montrait : un autre, par défaut
/// depuis, ou le sien parti, ne prend pas sa place en silence.
pub(super) fn du_modele(proposee: &Value, modele: &str) -> Result<(), Probleme> {
    let sien = super::dit(proposee, "workflowName");
    // Encore là telle que montrée, elle ne redit pas son modèle : c'est le même.
    if modele.is_empty() || sien.is_empty() || sien == modele {
        return Ok(());
    }
    Err(Probleme::new(Code::ModeleChangeDepuis).avec("nom", modele))
}

/// Ce que devient un départ.
enum Issue {
    /// Partie : son travail, à suivre.
    Partie(Value),
    /// La carte est prise, le moteur pas encore là, ou Axolithe se ferme : elle attend de nouveau.
    PasMaintenant,
    Refusee(Probleme),
}

/// Fait une création de la file, de son départ à sa fin ; faux quand elle n'a pas pu partir et attend encore.
async fn creer(etat: &Etat, ligne: Ligne, reessayer: bool) -> bool {
    let appel = match appel_de(&ligne) {
        Some(appel) if ligne.plan.is_none() => appel,
        _ => appel_neuf(),
    };
    let (demande, depart) = match demande_de(etat, &ligne).await {
        Ok(Some(demande)) => demande,
        Ok(None) => return ecrire(etat, &ligne.id, Suite::Finie).await,
        Err(probleme) if reessayer => {
            tracing::debug!("création de la file pas encore prête : {probleme}");
            return false;
        }
        Err(probleme) => return echouer(etat, &ligne, &probleme).await,
    };
    let partie = {
        let _depart = etat.a_creer.depart.lock().await;
        if etat.arret.est_annulee() || !libre(etat, &ligne).await {
            return false;
        }
        let (id, appel) = (ligne.id.clone(), appel.clone());
        etat.base
            .faire(move |connexion| file_creations::partir(connexion, &id, &appel, depart.as_ref()))
            .await
            .unwrap_or(false)
    };
    if !partie {
        return false;
    }
    super::dire(etat).await;
    let issue = lancer(etat, &ligne, &demande, &appel).await;
    let essais = ligne.essais;
    match issue {
        Issue::Partie(vue) => {
            super::dire(etat).await;
            suivre(etat, &ligne, &appel, &super::dit(&vue, "id")).await
        }
        Issue::Refusee(probleme) if reessayer => {
            tracing::debug!("création reprise, pas encore : {probleme}");
            ecrire(etat, &ligne.id, Suite::Attend { essais }).await;
            tokio::time::sleep(PAS * 4).await;
            false
        }
        Issue::Refusee(probleme) => echouer(etat, &ligne, &probleme).await,
        Issue::PasMaintenant => {
            ecrire(etat, &ligne.id, Suite::Attend { essais }).await;
            tokio::time::sleep(PAS * 4).await;
            false
        }
    }
}

/// Ce qui est demandé au créateur, et pour un plan ce qu'il disait à cet instant ; rien quand son plan est déjà fait, ou
/// n'est plus là.
async fn demande_de(etat: &Etat, ligne: &Ligne) -> Result<Option<(Value, Option<Value>)>, Probleme> {
    let Some((bobine, plan)) = &ligne.plan else {
        return Ok(Some((ligne.demande.clone(), None)));
    };
    let film = match bobines::lire(&etat.base, bobine).await {
        Ok(film) => film,
        Err(probleme) if probleme.code == Code::BobineNExistePlus => return Ok(None),
        Err(probleme) => return Err(probleme),
    };
    match demande_du_plan(etat, &ligne.conversation, &ligne.projet, &film, plan).await {
        Ok(demande) => {
            let mut dite = en_json(&demande);
            dite["bobine"] = json!({ "id": bobine, "plan": plan, "from": demande.depart.de });
            let depart = serde_json::to_value(&demande.depart).map_err(Probleme::interne)?;
            Ok(Some((dite, Some(depart))))
        }
        Err(probleme) if probleme.code == Code::PlanDejaFait => Ok(None),
        Err(probleme) => Err(probleme),
    }
}

async fn lancer(etat: &Etat, ligne: &Ligne, demande: &Value, appel: &str) -> Issue {
    if let Some(confiee) = chat::de(ligne) {
        return lancer_du_chat(etat, ligne, confiee).await;
    }
    let proposee = match proposer(etat, &ligne.conversation, demande, Some(appel)).await {
        Ok(proposee) => proposee,
        Err(probleme) if probleme.code == Code::ApplicationFermeture => return Issue::PasMaintenant,
        Err(probleme) => return Issue::Refusee(probleme),
    };
    if proposee.get("missing").is_some_and(|m| !m.is_null()) {
        oublier_la_proposition(etat, &proposee);
        return Issue::Refusee(sans_ses_fichiers(&super::dit(&proposee, "workflowName")));
    }
    // (Le modèle d'un plan est lu dans sa bobine à l'instant.)
    if ligne.plan.is_none()
        && let Err(probleme) = du_modele(&proposee, &ligne.modele)
    {
        oublier_la_proposition(etat, &proposee);
        return Issue::Refusee(probleme);
    }
    let acceptee = etat
        .createur
        .accepter_et_suivre(Acceptation {
            id: id_de(&proposee),
            // Demandée d'un clic, ou par un film que l'utilisateur a accepté en entier.
            permission: Some("once".into()),
            jeton: Some(super::dit(&proposee, "approvalToken")),
            studio: true,
            onglet: String::new(),
            bobine: demande.get("bobine").cloned(),
        })
        .await;
    match acceptee {
        Ok(vue) => {
            traces::commencer(etat, Some(traces::Depart::de_la_file(ligne.lieu)), &vue).await;
            Issue::Partie(vue)
        }
        Err(probleme) => {
            let encore = matches!(probleme.code, Code::OperationGpuEnCours | Code::ApplicationFermeture);
            // Déjà montrée, elle attend telle quelle ; une autre se repropose.
            if !encore || demande.pointer("/proposition/requestId") != proposee.get("requestId") {
                oublier_la_proposition(etat, &proposee);
            }
            if encore {
                Issue::PasMaintenant
            } else {
                Issue::Refusee(probleme)
            }
        }
    }
}

/// Lance une création que le Chat a laissée à la file, avec l'accord déjà donné. La carte prise, sa proposition reste.
async fn lancer_du_chat(etat: &Etat, ligne: &Ligne, confiee: axolithe_boucle::creations::Confiee) -> Issue {
    let confiee = match chat::proposer(etat, ligne, confiee).await {
        Ok(confiee) => confiee,
        Err(probleme) if probleme.code == Code::ApplicationFermeture => return Issue::PasMaintenant,
        Err(probleme) => return Issue::Refusee(probleme),
    };
    let accord = confiee.accord;
    let acceptee = etat
        .createur
        .accepter_et_suivre(Acceptation {
            id: accord.proposition.clone(),
            permission: accord.permission,
            jeton: accord.jeton,
            studio: accord.studio,
            onglet: accord.onglet,
            bobine: accord.bobine,
        })
        .await;
    match acceptee {
        Ok(vue) => Issue::Partie(vue),
        Err(probleme) if matches!(probleme.code, Code::OperationGpuEnCours | Code::ApplicationFermeture) => {
            Issue::PasMaintenant
        }
        Err(probleme) => {
            let _ = etat.createur.arreter(Some(&accord.proposition), None);
            Issue::Refusee(probleme)
        }
    }
}

/// La création du Chat est finie : son résultat va dans la conversation, puis sa ligne part ou attend l'image suivante de
/// sa série.
async fn ranger_du_chat(etat: &Etat, ligne: &Ligne, fin: &Value, fiche: Option<&Value>) -> Result<(), Probleme> {
    let encore = chat::finir(etat, ligne, fin, fiche).await?;
    let id = ligne.id.clone();
    let raison = match super::dit(fin, "error") {
        vide if vide.is_empty() => Probleme::new(Code::CreationInterrompue).texte(),
        raison => raison,
    };
    let finie = fiche.is_some() || fin["state"] == "cancelled";
    etat.base
        .faire(move |connexion| {
            if encore {
                file_creations::attendre(connexion, &id, 0)
            } else if finie {
                file_creations::finir(connexion, &id)
            } else {
                file_creations::echouer(connexion, &id, &raison)
            }
        })
        .await
}

/// Suit la création jusqu'à sa fin, puis range sa ligne ; toujours vrai : la suivante peut partir.
async fn suivre(etat: &Etat, ligne: &Ligne, appel: &str, travail: &str) -> bool {
    // Où elle en est, retenu pour la dire si l'utilisateur l'arrête.
    let mut part = Value::Null;
    let fin = loop {
        // Remplacée par une autre avant d'être vue finie : sa prise dit si elle a réussi.
        let Some(mut vue) = traces::travail_de(etat, travail) else {
            break Value::Null;
        };
        if let Some(faite) = part_faite(&vue) {
            part = axolithe_core::json::nombre(faite);
        }
        if matches!(vue["state"].as_str(), Some("done" | "error" | "cancelled")) {
            if vue["state"] == "cancelled" {
                vue["part"] = part;
            }
            break vue;
        }
        tokio::time::sleep(PAS).await;
    };
    let faite = match prise_de(etat, ligne, appel).await {
        Some(fiche) => Some(fiche),
        None => fin.get("record").filter(|fiche| fiche.is_object()).cloned(),
    };
    let ferme = etat.arret.est_annulee() || etat.createur.ferme();
    if chat::de(ligne).is_some() && (faite.is_some() || !ferme) {
        if let Err(probleme) = ranger_du_chat(etat, ligne, &fin, faite.as_ref()).await {
            tracing::warn!("création du Chat non rangée : {probleme}");
            return echouer(etat, ligne, &probleme).await;
        }
        super::dire(etat).await;
        return true;
    }
    if let Some(fiche) = faite {
        if let Err(probleme) = finir(etat, ligne, &fiche).await {
            tracing::warn!("prise de la file non posée : {probleme}");
            return echouer(etat, ligne, &probleme).await;
        }
        super::dire(etat).await;
        return true;
    }
    // Axolithe se ferme : arrêtée avec lui, elle repartira à son prochain lancement.
    if ferme {
        let essais = ligne.essais;
        return ecrire(etat, &ligne.id, Suite::Attend { essais }).await;
    }
    if fin["state"] == "cancelled" {
        return ecrire(etat, &ligne.id, Suite::Finie).await;
    }
    let raison = match super::dit(&fin, "error") {
        vide if vide.is_empty() => Probleme::new(Code::CreationInterrompue).texte(),
        raison => raison,
    };
    if fin.get("refaire").is_some_and(Value::is_object) {
        retenir_sans_memoire(etat, ligne).await;
    }
    ecrire(etat, &ligne.id, Suite::Echouee(raison)).await
}

/// La mémoire de la carte n'a pas suffi pour ce plan : la taille du film est gardée avec son échec, la vue du film en
/// propose une plus petite.
async fn retenir_sans_memoire(etat: &Etat, ligne: &Ligne) {
    let Some((bobine, _)) = &ligne.plan else { return };
    let Ok(film) = bobines::lire(&etat.base, bobine).await else {
        return;
    };
    let id = ligne.id.clone();
    let garde = json!({ SANS_MEMOIRE: { "width": film["width"], "height": film["height"] } });
    let gardee = etat
        .base
        .faire(move |connexion| file_creations::redemander(connexion, &id, &garde))
        .await;
    if let Err(probleme) = gardee {
        tracing::warn!("taille d’un plan raté non gardée : {probleme}");
    }
}

/// Sa prise rangée, si elle l'est : une série du Chat en a déjà une par image faite.
async fn prise_de(etat: &Etat, ligne: &Ligne, appel: &str) -> Option<Value> {
    let faites = chat::de(ligne).map_or(0, |confiee| confiee.contenus.len());
    let mut prises = etat
        .createur
        .prises_de_l_appel_rangees(&ligne.conversation, appel)
        .await;
    (prises.len() > faites)
        .then(|| prises.pop().map(Value::Object))
        .flatten()
}

/// La création est faite : la prise d'un plan prend sa place dans sa bobine, et la ligne part. Un plan fait en plusieurs
/// prises garde la sienne pour ce qui reste.
async fn finir(etat: &Etat, ligne: &Ligne, fiche: &Value) -> Result<(), Probleme> {
    let mut reste = false;
    if let Some((bobine, plan)) = ligne.plan.clone() {
        let depart = etat
            .base
            .faire({
                let id = ligne.id.clone();
                move |connexion| {
                    Ok(file_creations::toutes(connexion)?
                        .into_iter()
                        .find(|l| l.id == id)
                        .map(|l| l.demande))
                }
            })
            .await?
            .and_then(|depart| serde_json::from_value::<Depart>(depart).ok());
        if let Some(depart) = depart {
            reste = depart.parties > 1;
            let (fiche, id) = (fiche.clone(), plan.clone());
            let neuf = uuid::Uuid::new_v4().to_string();
            let ecrite = bobines::changer(&etat.base, &bobine, move |film| {
                plans::poser_la_prise(film, &id, &fiche, &depart, &neuf)
            })
            .await;
            match ecrite {
                Ok(Some(film)) => {
                    reste = reste && plans::a_faire(&film).iter().any(|p| p["id"] == plan.as_str());
                    crate::routes::bobines::dire(etat, &film);
                    crate::routes::exports::apres_un_changement(etat, &film, &[]);
                }
                // Le plan ou la bobine partis entre-temps : la prise est faite, elle reste dans les prises.
                Ok(None) => {}
                Err(probleme) if probleme.code == Code::BobineNExistePlus => reste = false,
                Err(probleme) => return Err(probleme),
            }
        }
    }
    let id = ligne.id.clone();
    etat.base
        .faire(move |connexion| {
            if reste {
                file_creations::attendre(connexion, &id, 0)
            } else {
                file_creations::finir(connexion, &id)
            }
        })
        .await
}

/// Ce qu'une ligne devient.
enum Suite {
    /// Faite, arrêtée, ou plus rien à faire (son plan est fait, ou parti avec sa bobine).
    Finie,
    /// À refaire du début : son départ n'a rien laissé.
    Attend {
        essais: i64,
    },
    Echouee(String),
}

/// Écrit ce que devient une ligne, et le dit aux pages ; vrai : la file avance.
async fn ecrire(etat: &Etat, id: &str, suite: Suite) -> bool {
    let id = id.to_string();
    let ecrite = etat.base.faire(move |connexion| match suite {
        Suite::Finie => file_creations::finir(connexion, &id),
        Suite::Echouee(raison) => file_creations::echouer(connexion, &id, &raison),
        Suite::Attend { essais } => file_creations::attendre(connexion, &id, essais),
    });
    if let Err(probleme) = ecrite.await {
        tracing::warn!("file des créations non écrite : {probleme}");
        return false;
    }
    super::dire(etat).await;
    true
}

async fn echouer(etat: &Etat, ligne: &Ligne, probleme: &Probleme) -> bool {
    chat::echouee(etat, ligne, &probleme.texte()).await;
    traces::echouee(etat, ligne, &probleme.texte()).await;
    ecrire(etat, &ligne.id, Suite::Echouee(probleme.texte())).await
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn une_creation_reproposee_garde_le_modele_qu_elle_montrait() {
        assert!(du_modele(&json!({ "workflowName": "Krea 2" }), "Krea 2").is_ok());
        assert!(du_modele(&json!({ "requestId": "r" }), "Krea 2").is_ok());
        let autre = du_modele(&json!({ "workflowName": "MOSS Image" }), "Krea 2").unwrap_err();
        assert!(autre.texte().starts_with("Krea 2 n’est plus le modèle"), "{autre}");
    }
    use crate::serveur::{ChoixCoffre, Options, lancer};
    use axolithe_boucle::creations::{Accord, Confiee, PlaceEnFile};
    use axolithe_core::chemins::Dossiers;
    use axolithe_store::traces::Lieu;

    const CONVERSATION: &str = "11111111-2222-4333-8444-777777777777";

    async fn un_serveur() -> (
        axolithe_essais::Dossier,
        axolithe_essais::Dossier,
        crate::serveur::Lance,
    ) {
        let (donnees, public) = (axolithe_essais::dossier().unwrap(), axolithe_essais::dossier().unwrap());
        std::fs::write(public.path().join("index.html"), "<!doctype html>").unwrap();
        let lance = lancer(Options {
            port: 0,
            dossiers: Dossiers::depuis(donnees.path().to_path_buf(), None, public.path().to_path_buf()),
            coffre: ChoixCoffre::Memoire,
            controle: Default::default(),
        })
        .await
        .unwrap();
        (donnees, public, lance)
    }

    async fn la_file(etat: &Etat) -> Vec<Ligne> {
        etat.base
            .faire(|connexion| file_creations::toutes(connexion))
            .await
            .unwrap()
    }

    /// Le résultat que la conversation garde de l'appel « a ».
    async fn son_resultat(etat: &Etat) -> String {
        let historique = etat.dossiers.historique.clone();
        let lue = etat
            .base
            .faire(move |connexion| axolithe_store::conversations::lire(connexion, &historique, CONVERSATION))
            .await
            .unwrap();
        lue["messages"][2]["content"].as_str().unwrap().to_string()
    }

    /// La prise de l'appel « a » est rangée.
    async fn sa_prise(etat: &Etat) {
        let fiche = json!({"mediaType": "image", "id": "33333333-2222-4333-8444-777777777777", "conversationId": CONVERSATION,
            "callId": "a", "workflowId": "krea-2", "workflowName": "Krea 2", "prompt": "Un phare.", "parameters": {},
            "provider": "native", "createdAt": instants::maintenant(),
            "outputs": [{"source": {"filename": "phare.png", "subfolder": "image", "type": "output"}, "take": 1}]});
        let session = etat.session.clone();
        etat.base
            .faire(move |connexion| axolithe_store::prises::mettre(connexion, &session, &fiche, true))
            .await
            .unwrap();
    }

    /// Une création du Chat qui se fait, sa réponse prête à la laisser.
    async fn une_creation_du_chat(etat: &Etat) -> (super::super::billets::Place, Confiee) {
        let appel = json!({"id": "a", "type": "function", "function": {"name": "create_image", "arguments": "{\"prompt\":\"Un phare.\"}"}});
        let mut conversation = serde_json::Map::new();
        conversation.insert("id".into(), json!(CONVERSATION));
        conversation.insert("projectId".into(), json!("inbox"));
        conversation.insert(
            "messages".into(),
            json!([{"role": "user", "content": "Un phare."}, {"role": "assistant", "content": "", "tool_calls": [appel]},
                {"role": "tool", "tool_call_id": "a", "content": axolithe_agent::creation::en_cours()}]),
        );
        let historique = etat.dossiers.historique.clone();
        etat.base
            .faire(move |connexion| {
                let options = axolithe_store::conversations::Options::default();
                axolithe_store::conversations::enregistrer(connexion, &historique, &conversation, &options).map(|_| ())
            })
            .await
            .unwrap();
        let demande = json!({"requestId": "p", "approvalToken": "j", "call": appel, "workflowName": "Krea 2"});
        let place = super::super::billets::prendre(etat, &demande, CONVERSATION, "inbox").await;
        assert!(place.a_son_tour().await, "rien d'autre ne se crée");
        let confiee = Confiee {
            demande,
            accord: Accord {
                proposition: "p".into(),
                ..Accord::default()
            },
            ..Confiee::default()
        };
        (place, confiee)
    }

    /// Laissée en chemin par sa réponse : la file la suit jusqu'à sa fin, son résultat prend sa place dans la conversation,
    /// et il n'en reste rien.
    #[tokio::test]
    async fn une_creation_laissee_en_chemin_finit_dans_la_file() {
        let (_donnees, _public, lance) = un_serveur().await;
        let etat = &lance.etat;
        let (place, confiee) = une_creation_du_chat(etat).await;
        assert!(
            !place.confier(confiee.clone(), None).await,
            "elle n'attend plus son tour"
        );
        sa_prise(etat).await;
        assert!(place.confier(confiee.clone(), Some("travail".into())).await);
        assert!(!place.confier(confiee, Some("travail".into())).await, "une seule fois");
        axolithe_essais::attendre_que("son résultat dans la conversation", async || {
            let resultat = son_resultat(etat).await;
            if resultat.contains("33333333-2222") {
                Ok(())
            } else {
                Err(resultat)
            }
        })
        .await;
        axolithe_essais::attendre_que("la file vide", async || {
            let restent = la_file(etat).await;
            if restent.is_empty() {
                Ok(())
            } else {
                Err(format!("{restent:?}"))
            }
        })
        .await;
        assert!(etat.a_creer.billets().is_empty());
        lance.etat.arret.annuler();
        lance.fini.await.unwrap();
    }

    /// Axolithe coupé net juste après : au lancement suivant, elle est faite, ou elle attend d'être refaite. Pendant qu'elle
    /// est là, rien d'autre ne part.
    #[tokio::test]
    async fn une_creation_laissee_en_chemin_survit_a_un_arret_brutal() {
        for faite in [false, true] {
            let (_donnees, _public, lance) = un_serveur().await;
            let etat = &lance.etat;
            etat.mises_a_jour.annoncer(true);
            let (_place, confiee) = une_creation_du_chat(etat).await;
            let billet = etat.a_creer.billets().remove(0);
            // L'arrêt : la ligne est écrite, personne ne la suit.
            chat::recevoir(etat, billet, confiee).await.unwrap();
            let lignes = la_file(etat).await;
            assert_eq!(
                (
                    lignes.len(),
                    lignes[0].etat,
                    lignes[0].appel.as_deref(),
                    lignes[0].essais
                ),
                (1, EtatDeLigne::EnCours, Some("a"), 1)
            );
            if faite {
                sa_prise(etat).await;
            }
            reprendre(etat).await.unwrap();
            let lignes = la_file(etat).await;
            if faite {
                assert!(lignes.is_empty(), "{lignes:?}");
                axolithe_essais::attendre_que("son résultat dans la conversation", async || {
                    let resultat = son_resultat(etat).await;
                    if resultat.contains("33333333-2222") {
                        Ok(())
                    } else {
                        Err(resultat)
                    }
                })
                .await;
            } else {
                assert_eq!((lignes[0].etat, lignes[0].essais), (EtatDeLigne::Attend, 1));
                assert_eq!(son_resultat(etat).await, axolithe_agent::creation::en_cours());
            }
            lance.etat.arret.annuler();
            lance.fini.await.unwrap();
        }
    }

    /// Ratée puis relancée depuis la file, du Chat ou lancée à la main : la conversation dit de nouveau qu'elle attend, et
    /// plus son ancien échec.
    #[tokio::test]
    async fn une_creation_relancee_de_la_file_n_affiche_plus_son_echec() {
        for du_chat in [true, false] {
            let (_donnees, _public, lance) = un_serveur().await;
            let etat = &lance.etat;
            // En pause : relancée, elle ne part pas pendant l'essai.
            etat.base
                .faire(|connexion| file_creations::mettre_en_pause(connexion, true))
                .await
                .unwrap();
            let ligne = if du_chat {
                let (_place, confiee) = une_creation_du_chat(etat).await;
                let billet = etat.a_creer.billets().remove(0);
                chat::recevoir(etat, billet, confiee).await.unwrap()
            } else {
                let ligne = Ligne {
                    media: "image".into(),
                    prompt: "Un phare.".into(),
                    demande: json!({ "name": "create_image", "arguments": { "prompt": "Un phare." }, "callId": "a" }),
                    ..super::super::ligne_neuve(CONVERSATION.into(), "inbox".into(), Lieu::Studio)
                };
                let gardee = ligne.clone();
                etat.base
                    .faire(move |connexion| file_creations::recevoir(connexion, &gardee))
                    .await
                    .unwrap();
                let appel =
                    json!({"id": "a", "type": "function", "function": {"name": "create_image", "arguments": "{}"}});
                crate::routes::traces::annoncer(etat, &ligne, &appel).await;
                ligne
            };
            let attendre = |statut: &'static str| {
                axolithe_essais::attendre_que("son résultat dans la conversation", async move || {
                    let resultat = son_resultat_ou_rien(etat).await;
                    if resultat.contains(statut) {
                        Ok(())
                    } else {
                        Err(resultat)
                    }
                })
            };
            if !du_chat {
                attendre("queued").await;
            }
            echouer(etat, &ligne, &Probleme::new(Code::CreationInterrompue)).await;
            attendre("\"error\"").await;
            let mut entetes = axum::http::HeaderMap::new();
            entetes.insert("content-type", "application/json".parse().unwrap());
            let corps = axum::body::Body::from(json!({ "id": ligne.id }).to_string());
            assert!(
                super::super::relancer(axum::extract::State(etat.clone()), entetes, corps)
                    .await
                    .is_ok()
            );
            attendre("queued").await;
            assert_eq!(la_file(etat).await[0].etat, EtatDeLigne::Attend, "du Chat : {du_chat}");
            lance.etat.arret.annuler();
            lance.fini.await.unwrap();
        }
    }

    /// `son_resultat`, vide tant que la conversation n'en a pas.
    async fn son_resultat_ou_rien(etat: &Etat) -> String {
        let historique = etat.dossiers.historique.clone();
        let lue = etat
            .base
            .faire(move |connexion| axolithe_store::conversations::lire(connexion, &historique, CONVERSATION))
            .await;
        lue.ok()
            .and_then(|lue| lue["messages"][2]["content"].as_str().map(str::to_string))
            .unwrap_or_default()
    }

    #[tokio::test]
    async fn rien_de_la_file_ne_part_tant_qu_une_mise_a_jour_annonce_le_redemarrage() {
        let (_donnees, _public, lance) = un_serveur().await;
        let etat = &lance.etat;
        // Annoncée avant qu'elle n'arrive : la file, qui tourne ici aussi, ne la prend pas.
        etat.mises_a_jour.annoncer(true);
        let ligne = Ligne {
            id: uuid::Uuid::new_v4().to_string(),
            conversation: uuid::Uuid::new_v4().to_string(),
            projet: "inbox".into(),
            lieu: Lieu::Studio,
            etat: EtatDeLigne::Attend,
            media: "image".into(),
            modele: "Krea 2".into(),
            prompt: "un phare".into(),
            demande: json!({ "name": "create_image", "arguments": { "prompt": "un phare" } }),
            plan: None,
            appel: None,
            essais: 0,
            erreur: None,
            cree_le: instants::maintenant(),
        };
        etat.base
            .faire(move |connexion| file_creations::recevoir(connexion, &ligne))
            .await
            .unwrap();
        etat.a_creer.reveiller();
        tokio::time::sleep(PAS * 3).await;
        assert!(suivante(etat).await.unwrap().is_none());
        let gardees = etat
            .base
            .faire(|connexion| file_creations::toutes(connexion))
            .await
            .unwrap();
        assert_eq!(
            (gardees.len(), gardees[0].essais, gardees[0].etat),
            (1, 0, EtatDeLigne::Attend)
        );

        // La page figée ou fermée, personne ne redémarrera : elle repart d'elle-même, sans rien qui la réveille (ici sans
        // moteur : elle ne va pas loin, mais elle est partie). La page revenue, la suivante attend de nouveau.
        etat.mises_a_jour.oublier_la_page();
        axolithe_essais::attendre_que("la création partie", async || {
            let restent = etat
                .base
                .faire(|connexion| file_creations::toutes(connexion))
                .await
                .unwrap();
            if matches!(restent.as_slice(), [l] if l.etat == EtatDeLigne::Attend && l.essais == 0) {
                Err("elle attend encore")
            } else {
                Ok(())
            }
        })
        .await;
        assert!(!etat.mises_a_jour.annoncee());
        etat.mises_a_jour.annoncer(true);
        assert!(etat.mises_a_jour.annoncee());
        lance.etat.arret.annuler();
        lance.fini.await.unwrap();
    }

    /// L'ordinateur reste éveillé tant que des créations acceptées partiront seules ; pas pour une file en pause.
    #[tokio::test]
    async fn la_file_retient_la_veille_tant_qu_elle_partira_seule() {
        let (_donnees, _public, lance) = un_serveur().await;
        let etat = &lance.etat;
        // Rien ne part pendant l'essai.
        let _depart = etat.a_creer.depart.lock().await;
        let pause = |pause: bool| etat.base.faire(move |c| file_creations::mettre_en_pause(c, pause));
        assert!(!tient_eveille(etat).await, "file vide");
        pause(true).await.unwrap();
        let ligne = Ligne {
            media: "image".into(),
            demande: json!({ "name": "create_image" }),
            ..super::super::ligne_neuve(CONVERSATION.into(), "inbox".into(), Lieu::Studio)
        };
        etat.base
            .faire(move |c| file_creations::ajouter(c, vec![ligne]))
            .await
            .unwrap();
        assert!(!tient_eveille(etat).await, "en pause, elle attend l'utilisateur");
        let demande = json!({ "requestId": "p", "call": { "id": "a" } });
        let billet = super::super::billets::prendre(etat, &demande, CONVERSATION, "inbox").await;
        assert!(tient_eveille(etat).await, "une création du Chat attend son tour");
        drop(billet);
        pause(false).await.unwrap();
        assert!(tient_eveille(etat).await, "elle partira seule");
    }
}
