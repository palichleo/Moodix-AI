//! « Générer » d'une création cloud : son accord, ce qui est relu avant l'envoi, sa ligne au registre, l'envoi, le suivi
//! jusqu'à sa fin ou son arrêt.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Instant;

use moodix_core::file::{Acces, Demande as DemandeDePlace, Genre, Lieu, Place, Politique, Refus};
use moodix_core::{Annulation, Code, Probleme};
use moodix_store::js::{nombre, vrai};
use serde_json::{Map, Value, json};

use crate::entrees::{images_jointes, piece_d_origine};
use crate::etapes::Phase;

use super::creation::{Generer, Proposition, SourceEntree, Sources, demande_de};
use super::modele::{Compte, Fichier, Fichiers, Media, ModeleDistant};
use super::nombres::dollars;
use super::rangement::Rangement;
use super::service::{Echec, Envoye, Fait, Panne, Suivi, chaine};
use super::{Distant, Etape, depassement, estimer, registre, registre_de_cote, table, tenir};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EtatTravail {
    Verification,
    Creation,
    Fait,
    Erreur,
    Arrete,
}

impl EtatTravail {
    pub fn nom(self) -> &'static str {
        match self {
            EtatTravail::Verification => "checking",
            EtatTravail::Creation => "generating",
            EtatTravail::Fait => "done",
            EtatTravail::Erreur => "error",
            EtatTravail::Arrete => "cancelled",
        }
    }

    pub fn fini(self) -> bool {
        match self {
            EtatTravail::Fait | EtatTravail::Erreur | EtatTravail::Arrete => true,
            EtatTravail::Verification | EtatTravail::Creation => false,
        }
    }
}

/// La création cloud en cours ou la dernière : ce que toute page suit.
#[derive(Debug, Clone)]
pub struct Travail {
    pub id: String,
    pub requete: String,
    pub etat: EtatTravail,
    pub progression: String,
    pub conversation: String,
    pub media: Media,
    pub nom: String,
    pub appel: Option<String>,
    /// Son compte et son prix, que toute page dit en la suivant.
    pub cloud: Map<String, Value>,
    pub onglet: Option<String>,
    pub debut: i64,
    pub fin: Option<i64>,
    pub fiche: Option<Value>,
    pub erreur: Option<String>,
    annulation: Annulation,
}

impl Travail {
    /// Ce que la page lit (`ToolRuntime.status`).
    pub fn vue(&self, maintenant: i64) -> Value {
        let mut vue = Map::new();
        vue.insert("id".into(), json!(self.id));
        vue.insert("state".into(), json!(self.etat.nom()));
        vue.insert("progress".into(), json!(self.progression));
        let phase = match self.etat {
            EtatTravail::Verification => Phase::Chargement,
            EtatTravail::Creation => Phase::Creation,
            EtatTravail::Fait | EtatTravail::Erreur | EtatTravail::Arrete => Phase::Fin,
        };
        vue.insert("phase".into(), json!(phase.nom()));
        vue.insert("fraction".into(), Value::Null);
        if let Some(erreur) = &self.erreur {
            vue.insert("error".into(), json!(erreur));
        }
        if let Some(fiche) = &self.fiche {
            vue.insert("record".into(), fiche.clone());
        }
        vue.insert("blocked".into(), json!(false));
        vue.insert(
            "elapsed".into(),
            json!({
                "ms": (self.fin.unwrap_or(maintenant) - self.debut).max(0),
                "running": self.fin.is_none() && !self.etat.fini(),
            }),
        );
        vue.insert("conversationId".into(), json!(self.conversation));
        vue.insert("media".into(), json!(self.media.nom()));
        vue.insert("workflowName".into(), json!(self.nom));
        if let Some(appel) = &self.appel {
            vue.insert("callId".into(), json!(appel));
        }
        vue.insert("cloud".into(), Value::Object(self.cloud.clone()));
        if let Some(onglet) = &self.onglet {
            vue.insert("owner".into(), json!(onglet));
        }
        Value::Object(vue)
    }
}

/// `data:image/…;base64,…`.
fn image_data(adresse: &str) -> Option<Fichier> {
    let reste = adresse
        .get(..5)
        .filter(|debut| debut.eq_ignore_ascii_case("data:"))
        .map(|_| &adresse[5..])?;
    let (mime, donnees) = reste.split_once(";base64,").or_else(|| {
        let bas = reste.to_ascii_lowercase();
        bas.find(";base64,").map(|rang| (&reste[..rang], &reste[rang + 8..]))
    })?;
    let genre = mime.get(..6).filter(|debut| debut.eq_ignore_ascii_case("image/"))?;
    let reste_du_mime = &mime[genre.len()..];
    if reste_du_mime.is_empty()
        || !reste_du_mime
            .bytes()
            .all(|octet| octet.is_ascii_alphabetic() || matches!(octet, b'+' | b'.' | b'-'))
        || donnees.is_empty()
    {
        return None;
    }
    Some(Fichier {
        octets: super::service::base64_lu(donnees),
        mime: mime.to_owned(),
    })
}

/// Pourquoi une création n'est pas allée au bout.
pub(super) enum Fin {
    /// Dit tel quel.
    Dit(Probleme),
    /// « La création CLOUD a échoué : … ».
    Echec(Probleme),
    Arret,
}

impl Distant {
    fn sources(&self) -> Option<Arc<dyn Sources>> {
        tenir(&self.sources).clone()
    }

    /// La création cloud en cours ou la dernière, comme la page la suit.
    pub fn travail(&self) -> Option<Value> {
        let maintenant = self.maintenant();
        tenir(&self.etat)
            .travail
            .as_ref()
            .map(|travail| travail.vue(maintenant))
    }

    /// Une création cloud se fait : elle occupe le créateur, jamais la carte de cet ordinateur.
    pub fn cree_maintenant(&self) -> bool {
        tenir(&self.etat)
            .travail
            .as_ref()
            .is_some_and(|travail| !travail.etat.fini())
    }

    /// Arrête la création cloud en cours, si elle est celle de `requete` et de `travail` (ceux donnés) : une vidéo
    /// partie continue chez le service et sera payée. Un arrêt visant une autre carte ne la touche pas.
    pub fn arreter(&self, requete: Option<&str>, travail: Option<&str>) -> bool {
        match tenir(&self.etat).travail.as_ref().filter(|en_cours| {
            !en_cours.etat.fini()
                && requete.is_none_or(|id| id == en_cours.requete)
                && travail.is_none_or(|id| id == en_cours.id)
        }) {
            Some(travail) => {
                travail.annulation.annuler();
                true
            }
            None => false,
        }
    }

    fn changer_le_travail(&self, change: impl FnOnce(&mut Travail)) {
        if let Some(travail) = tenir(&self.etat).travail.as_mut() {
            change(travail);
        }
    }

    /// « Générer » d'une proposition cloud : seulement au clic de l'utilisateur (`once`), avec le jeton de cette
    /// proposition et l'accord de cette demande à ce prix. Puis le plafond, le compte, le garde-fou.
    ///
    /// Dans une tâche à part : une demande que la page lâche (rechargée, fermée) est abandonnée par le serveur HTTP, et
    /// sa future avec elle ; la création restait « Vérification du compte… », sans proposition ni travail.
    pub async fn generer(self: &Arc<Self>, demande: Generer) -> Result<Value, Probleme> {
        let distant = self.clone();
        tokio::spawn(async move { distant.generer_jusqu_au_bout(demande).await })
            .await
            .map_err(Probleme::interne)?
    }

    async fn generer_jusqu_au_bout(self: &Arc<Self>, demande: Generer) -> Result<Value, Probleme> {
        // La place d'abord (une création à la fois, cloud compris) : deux « Générer » simultanés avec le même accord,
        // ou deux créations, ne partent jamais tous les deux.
        let place = self
            .file
            .prendre(
                DemandeDePlace::new(Genre::Creation, &[(Lieu::MoteurCreation, Acces::Seul)], true),
                Politique::SiLibre,
            )
            .await
            .map_err(|refus| match refus {
                Refus::Fermee => Probleme::new(Code::ApplicationFermeture),
                Refus::Occupe { .. } | Refus::Annule => Probleme::new(Code::CloudCreationEnCours),
            })?;
        let eveil = self.options.eveil.garder();
        let (proposition, avant) = {
            let mut etat = tenir(&self.etat);
            let proposition = etat
                .propositions
                .get(&demande.requete)
                .cloned()
                .ok_or_else(|| Probleme::new(Code::CloudAppelExpire))?;
            if demande.permission.as_deref() != Some("once")
                || demande.jeton.as_deref() != Some(proposition.jeton.as_str())
            {
                return Err(Probleme::new(Code::CloudAccordAChaqueFois));
            }
            let accord = demande.accord.as_ref();
            let bon = accord.is_some_and(|accord| {
                accord.get("token").and_then(Value::as_str) == Some(proposition.nuage.accord.as_str())
                    && accord
                        .get("usd")
                        .and_then(Value::as_f64)
                        .is_some_and(|usd| (usd - proposition.nuage.prix.usd).abs() <= 1e-9)
            });
            if !bon {
                return Err(Probleme::new(Code::CloudAccordNeCorrespondPas));
            }
            if proposition.nuage.empreinte() != proposition.nuage.empreinte {
                return Err(Probleme::new(Code::CloudCreationChangee));
            }
            if demande.tour_plein {
                return Err(Probleme::new(Code::CloudLimiteGenerations));
            }
            etat.propositions.remove(&demande.requete);
            let nuage = &proposition.nuage;
            let travail = Travail {
                id: uuid::Uuid::new_v4().to_string(),
                requete: demande.requete.clone(),
                etat: EtatTravail::Verification,
                progression: "Vérification du compte…".into(),
                conversation: proposition.conversation.clone(),
                media: nuage.media,
                nom: nuage.nom.clone(),
                appel: proposition.appel.get("id").and_then(Value::as_str).map(str::to_owned),
                cloud: Map::from_iter([
                    ("account".to_owned(), json!(nuage.compte.id())),
                    ("accountName".to_owned(), json!(nuage.compte.id())),
                    ("price".to_owned(), nombre(nuage.prix.usd)),
                ]),
                onglet: Some(demande.onglet.chars().take(64).collect::<String>()).filter(|onglet| !onglet.is_empty()),
                debut: self.maintenant(),
                fin: None,
                fiche: None,
                erreur: None,
                annulation: place.annulation().clone(),
            };
            let avant = etat.travail.replace(travail);
            (proposition, avant)
        };
        match self.verifier_avant_l_envoi(&proposition, place.annulation()).await {
            Ok((modele, cle, sien)) => {
                let distant = self.clone();
                tokio::spawn(async move {
                    let _eveil = eveil;
                    distant.envoyer(proposition, place, modele, cle, sien).await;
                });
                Ok(self.travail().unwrap_or(Value::Null))
            }
            Err(probleme) => {
                // Refusée avant l'envoi : la place est rendue, la proposition aussi (son accord vaut encore).
                let mut etat = tenir(&self.etat);
                etat.travail = avant;
                etat.propositions.insert(demande.requete, proposition);
                drop(place);
                Err(probleme)
            }
        }
    }

    async fn verifier_avant_l_envoi(
        self: &Arc<Self>,
        proposition: &Proposition,
        annulation: &Annulation,
    ) -> Result<(ModeleDistant, String, Map<String, Value>), Probleme> {
        let nuage = &proposition.nuage;
        let compte = nuage.compte;
        self.changer_le_travail(|travail| {
            travail.cloud.insert("accountName".into(), json!(compte.nom()));
            travail.progression = format!("Envoi à {}…", compte.nom());
        });
        let reglages = self.reglages().await?;
        let sien = reglages.compte(compte);
        if !vrai(sien.get("creations")) {
            return Err(Probleme::new(Code::CloudCreationsCoupees).avec("compte", compte.nom()));
        }
        let cle = self.cle(compte).await?;
        if cle.is_empty() {
            return Err(Probleme::new(Code::CloudCompteDeconnecte).avec("compte", compte.nom()));
        }
        let totaux = registre::totaux(&self.base, self.maintenant()).await?;
        if let Some(de_cote) = &totaux.de_cote {
            return Err(registre_de_cote(de_cote));
        }
        let mois = totaux.compte(compte.id()).mois;
        let prix = nuage.prix.usd;
        if let Some(plafond) = sien.get("cap").and_then(Value::as_f64)
            && mois + prix > plafond + 1e-9
        {
            return Err(Probleme::new(Code::CloudPlafondAtteint)
                .avec("plafond", dollars(plafond))
                .avec("compte", compte.nom())
                .avec("mois", dollars(mois))
                .avec("prix", dollars(prix)));
        }
        let modele = self.modele_de(compte, &nuage.modele).await?;
        // Le catalogue relu depuis la proposition (gardé une heure) : la demande qui part est faite d'après lui. Son
        // prix est compté de nouveau ; autre que l'accordé, rien ne part.
        let maintenant = super::modele::prix_reel(estimer(&modele, &nuage.demande));
        match &maintenant {
            Some(maintenant) if (maintenant.usd - prix).abs() <= 1e-9 => {}
            Some(maintenant) => {
                return Err(Probleme::new(Code::CloudPrixChange)
                    .avec("modele", &nuage.nom)
                    .avec("compte", compte.nom())
                    .avec("maintenant", dollars(maintenant.usd))
                    .avec("prix", dollars(prix)));
            }
            None => {
                return Err(Probleme::new(Code::CloudPrixPlusLu)
                    .avec("modele", &nuage.nom)
                    .avec("compte", compte.nom()));
            }
        }
        // Au même prix, le service ne fait peut-être plus la résolution, le format ou la durée accordés : la demande
        // partirait autre que celle montrée. Rien ne part.
        let mut arguments = Map::new();
        if let Some(format) = &nuage.demande.format {
            arguments.insert("format".into(), json!(format));
        }
        if let Some(secondes) = nuage.demande.secondes {
            arguments.insert("duration".into(), nombre(secondes));
        }
        let (actuelle, _, _) = demande_de(nuage.demande.verbe, &arguments, &modele);
        if actuelle.resolution != nuage.demande.resolution
            || actuelle.format != nuage.demande.format
            || actuelle.secondes != nuage.demande.secondes
        {
            let base = |code| {
                Probleme::new(code)
                    .avec("modele", &nuage.nom)
                    .avec("compte", compte.nom())
            };
            return Err(match (&nuage.demande.resolution, &actuelle.resolution) {
                (Some(demandee), maintenant) if actuelle.resolution != nuage.demande.resolution => match maintenant {
                    Some(maintenant) => base(Code::CloudPlusFaitResolution)
                        .avec("demandee", demandee)
                        .avec("maintenant", maintenant),
                    None => base(Code::CloudPlusFaitSansResolution).avec("demandee", demandee),
                },
                (Some(_) | None, _) => base(Code::CloudPlusFait),
            });
        }
        let donne: table::Donne = nuage
            .sources
            .iter()
            .map(|(role, liste)| (*role, liste.iter().map(|_| "image").collect()))
            .collect();
        if let Some(refus) = table::refus(&nuage.nom, true, modele.usage(nuage.demande.verbe), &donne) {
            return Err(Probleme::new(Code::CloudRienEnvoye).avec("raison", refus));
        }
        if annulation.est_annulee() {
            return Err(Probleme::new(Code::CloudArreteeAvantEnvoi));
        }
        Ok((modele, cle, sien))
    }

    /// Les fichiers des entrées, lus de cet ordinateur.
    async fn fichiers(&self, proposition: &Proposition) -> Result<Fichiers, Probleme> {
        let jointes = images_jointes(proposition.messages.as_array().map_or(&[], Vec::as_slice));
        let mut fichiers = Vec::new();
        for (role, liste) in &proposition.nuage.sources {
            let mut lus = Vec::new();
            for source in liste {
                let fichier = if let Some(rang) = source.get("image") {
                    let partie = rang
                        .as_u64()
                        .and_then(|rang| jointes.get(usize::try_from(rang).ok()?).copied());
                    let nom = partie.and_then(|partie| partie.get("file")).and_then(Value::as_str);
                    match nom.filter(|nom| piece_d_origine(nom)) {
                        Some(nom) => {
                            self.lire(&SourceEntree::PieceJointe(nom.to_owned()), proposition)
                                .await?
                        }
                        None => partie
                            .and_then(|partie| partie.pointer("/image_url/url"))
                            .and_then(Value::as_str)
                            .and_then(image_data)
                            .ok_or_else(|| Probleme::new(Code::CloudImageIntrouvable))?,
                    }
                } else if let Some(id) = source.get("output") {
                    let conversation = source
                        .get("conversation")
                        .and_then(Value::as_str)
                        .filter(|id| !id.is_empty());
                    let quoi = SourceEntree::Sortie {
                        id: chaine(Some(id)),
                        rang: source.get("index").and_then(Value::as_u64).unwrap_or(0),
                        conversation: conversation.map(str::to_owned),
                    };
                    self.lire(&quoi, proposition).await?
                } else if let (Some(id), None) = (source.get("resource"), source.get("frame")) {
                    self.lire(&SourceEntree::Reference(chaine(Some(id))), proposition)
                        .await?
                } else {
                    return Err(Probleme::new(Code::CloudImageDUneVideo));
                };
                if !fichier.mime.starts_with("image/") {
                    return Err(Probleme::new(Code::CloudQueDesImages));
                }
                lus.push(fichier);
            }
            fichiers.push((*role, lus));
        }
        Ok(fichiers)
    }

    async fn lire(&self, source: &SourceEntree, proposition: &Proposition) -> Result<Fichier, Probleme> {
        let Some(sources) = self.sources() else {
            return Err(Probleme::new(Code::CloudEntreeIndisponible));
        };
        sources.lire(source, &proposition.conversation).await
    }

    pub(super) fn echec_du_service(compte: Compte, panne: &Panne, nom: &str) -> Echec {
        match compte {
            Compte::OpenRouter => super::openrouter::echec(panne, nom),
            Compte::Runware => super::runware::echec(panne, nom),
        }
    }

    /// Un dossier pour les fichiers téléchargés à mesure, sur le disque des créations.
    fn dossier_des_telechargements(&self) -> PathBuf {
        self.sorties.join(super::DOSSIER_DES_TELECHARGEMENTS)
    }

    async fn envoyer(
        self: Arc<Self>,
        mut proposition: Proposition,
        place: Place,
        modele: ModeleDistant,
        cle: String,
        sien: Map<String, Value>,
    ) {
        let annulation = place.annulation().clone();
        let mut ligne: Option<String> = None;
        let mut reglee = false;
        let mut cout_recu: Option<f64> = None;
        let fin = self
            .derouler(
                &mut proposition,
                &modele,
                &cle,
                &sien,
                &annulation,
                &mut ligne,
                &mut reglee,
                &mut cout_recu,
            )
            .await;
        let maintenant = self.maintenant();
        let compte = proposition.nuage.compte;
        match fin {
            Ok(fiche) => self.changer_le_travail(|travail| {
                travail.fiche = Some(fiche);
                travail.etat = EtatTravail::Fait;
                travail.progression = "Terminé.".into();
            }),
            Err(fin) => {
                // Partie et jamais réglée (arrêtée, fichier d'un autre genre, prise non écrite) : due.
                if let (Some(ligne), false) = (&ligne, reglee) {
                    let change = Map::from_iter([
                        ("state".to_owned(), json!("unknown")),
                        ("cost".to_owned(), cout_recu.map_or(Value::Null, nombre)),
                    ]);
                    let _ = registre::regler(&self.base, ligne, change).await;
                }
                let partie = ligne.is_some();
                // Plus suivie : « Retrouver » la relit tout de suite, sans attendre le lancement suivant.
                if let Some(ligne) = &ligne {
                    tenir(&self.etat).miennes.remove(ligne);
                }
                self.changer_le_travail(|travail| {
                    travail.fin.get_or_insert(maintenant);
                    if annulation.est_annulee() {
                        travail.etat = EtatTravail::Arrete;
                        // Arrêtée trop tard pour ne rien coûter : la page le dit.
                        if partie {
                            travail.cloud.insert("sent".into(), json!(true));
                        }
                        travail.erreur = Some(
                            if proposition.nuage.media == Media::Video && partie {
                                Probleme::new(Code::CloudVideoPlusSuivie).avec("compte", compte.nom())
                            } else if partie {
                                Probleme::new(Code::CloudArreteeApresEnvoi).avec("compte", compte.nom())
                            } else {
                                Probleme::new(Code::CloudArretee)
                            }
                            .texte(),
                        );
                    } else {
                        travail.etat = EtatTravail::Erreur;
                        travail.erreur = Some(match fin {
                            Fin::Dit(probleme) => probleme.texte(),
                            Fin::Echec(probleme) => {
                                Probleme::new(Code::CloudEchec).avec("raison", probleme.texte()).texte()
                            }
                            Fin::Arret => Probleme::new(Code::CloudArretee).texte(),
                        });
                    }
                });
            }
        }
        drop(place);
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "une étape d'`envoyer`, qui lui rend ce qu'elle a noté (la ligne, son règlement, le coût reçu)"
    )]
    async fn derouler(
        &self,
        proposition: &mut Proposition,
        modele: &ModeleDistant,
        cle: &str,
        sien: &Map<String, Value>,
        annulation: &Annulation,
        ligne: &mut Option<String>,
        reglee: &mut bool,
        cout_recu: &mut Option<f64>,
    ) -> Result<Value, Fin> {
        let nuage = proposition.nuage.clone();
        let compte = nuage.compte;
        let nom = nuage.nom.clone();
        let base = self.options.adresses.base(compte);
        let fichiers = self.fichiers(proposition).await.map_err(Fin::Echec)?;
        if annulation.est_annulee() {
            return Err(Fin::Arret);
        }
        let collecte = if sien.get("training") == Some(&json!("allow")) {
            "allow"
        } else {
            "deny"
        };
        let appel = proposition.appel.get("id").and_then(Value::as_str).map(str::to_owned);
        // Sa ligne au registre avant l'envoi : une panne du service pendant l'envoi la compte quand même. Elle dit de
        // quoi la retrouver après un arrêt de Moodix : son genre, son appel, ce que sa fiche dira (jamais une clé).
        let mut entree = Map::new();
        entree.insert("account".into(), json!(compte.id()));
        entree.insert("model".into(), json!(nuage.entree));
        entree.insert("modelName".into(), json!(nom));
        entree.insert("providerModel".into(), json!(nuage.modele));
        entree.insert("estimate".into(), nombre(nuage.prix.usd));
        entree.insert("requestId".into(), json!(self.travail_requete()));
        entree.insert("runId".into(), json!(self.travail_id()));
        entree.insert("conversationId".into(), json!(proposition.conversation));
        entree.insert("media".into(), json!(nuage.media.nom()));
        if let Some(appel) = &appel {
            entree.insert("callId".into(), json!(appel));
        }
        entree.insert("prompt".into(), json!(nuage.demande.prompt));
        if let Some(secondes) = nuage.demande.secondes.filter(|secondes| *secondes != 0.0) {
            entree.insert("seconds".into(), nombre(secondes));
        }
        if let Some(format) = &nuage.demande.format {
            entree.insert("format".into(), json!(format));
        }
        if nuage.prix.max {
            entree.insert("priceMax".into(), json!(true));
        }
        // Runware suit une création par l'identifiant que Moodix lui donne : dans sa ligne dès avant l'envoi, elle se
        // redemande même si sa réponse se perd.
        let tache_id = uuid::Uuid::new_v4().to_string();
        if compte == Compte::Runware {
            entree.insert("job".into(), json!(tache_id));
        }
        let ecrite = registre::ajouter(&self.base, entree).await.map_err(Fin::Echec)?;
        let id_ligne = chaine(ecrite.get("id"));
        *ligne = Some(id_ligne.clone());
        tenir(&self.etat).miennes.insert(id_ligne.clone());
        self.etape(Etape::LigneEcrite);
        self.changer_le_travail(|travail| {
            travail.etat = EtatTravail::Creation;
            travail.progression = format!("Chez {}…", compte.nom());
        });
        let regler = |change: Map<String, Value>| {
            let id = id_ligne.clone();
            async move { registre::regler(&self.base, &id, change).await }
        };
        let etat = |nom: &str| Map::from_iter([("state".to_owned(), json!(nom))]);
        let perdue = |cout: Option<f64>| {
            let mut change = etat("unknown");
            change.insert("cost".into(), cout.map_or(Value::Null, nombre));
            change
        };
        // Arrêtée pendant que sa ligne s'écrivait : rien n'est parti.
        if annulation.est_annulee() {
            let _ = regler(etat("refused")).await;
            *reglee = true;
            *ligne = None;
            return Err(Fin::Arret);
        }
        let dossier = self.dossier_des_telechargements();
        let _ = tokio::fs::create_dir_all(&dossier).await;
        let envoi = match compte {
            Compte::OpenRouter => {
                let corps = super::openrouter::corps(modele, &nuage.demande, &fichiers, collecte);
                let visible = sien.get("visible") == Some(&Value::Bool(true));
                super::openrouter::envoyer(cle, &base, modele, corps, visible, annulation).await
            }
            Compte::Runware => {
                let tache = super::runware::corps(modele, &nuage.demande, &fichiers, &tache_id);
                super::runware::envoyer(cle, &base, modele, tache, &dossier, annulation).await
            }
        };
        let envoye = match envoi {
            Ok(envoye) => envoye,
            Err(panne) if panne.produite() => {
                let _ = regler(perdue(panne.cout())).await;
                *reglee = true;
                return Err(if annulation.est_annulee() {
                    Fin::Arret
                } else {
                    Fin::Dit(Probleme::new(Code::CloudFichierPerdu).avec("compte", compte.nom()))
                });
            }
            Err(panne) => {
                let echec = Distant::echec_du_service(compte, &panne, &nom);
                let _ = regler(etat(if echec.parti { "unknown" } else { "refused" })).await;
                *reglee = true;
                return Err(Fin::Dit(echec.probleme));
            }
        };
        self.etape(Etape::Envoyee);
        let fait = match envoye {
            Envoye::Fait(fait) => fait,
            Envoye::Travail { id, suivi } => {
                let _ = regler(Map::from_iter([("job".to_owned(), json!(id))])).await;
                self.etape(Etape::TravailNote);
                self.suivre(
                    compte,
                    cle,
                    &base,
                    &id,
                    &suivi,
                    modele.media,
                    &nom,
                    annulation,
                    &dossier,
                    reglee,
                    &id_ligne,
                )
                .await?
            }
        };
        *cout_recu = fait.cout;
        self.etape(Etape::Recue);
        let fin = self.maintenant();
        self.changer_le_travail(|travail| travail.fin = Some(fin));
        // Facturée plus que l'accord : la dépense réelle est comptée, la fiche de la prise le dit. Jamais en silence.
        let depasse = depassement(nuage.prix.usd, fait.cout, compte.nom());
        if let Some(depasse) = &depasse {
            proposition.notes.push(depasse.clone());
            self.changer_le_travail(|travail| {
                travail
                    .cloud
                    .insert("cost".into(), fait.cout.map_or(Value::Null, nombre));
                travail.cloud.insert("over".into(), json!(depasse));
            });
        }
        let debut = tenir(&self.etat).travail.as_ref().map_or(fin, |travail| travail.debut);
        let rangement = Rangement {
            ligne: &id_ligne,
            id: &self.travail_id(),
            nom: &nom,
            media: nuage.media,
            entree: &nuage.entree,
            compte,
            modele: &nuage.modele,
            prix: nuage.prix.usd,
            prix_max: nuage.prix.max,
            prompt: &nuage.demande.prompt,
            secondes: nuage.demande.secondes,
            format: nuage.demande.format.as_deref(),
            roles: nuage
                .sources
                .iter()
                .flat_map(|(role, liste)| liste.iter().map(|_| *role))
                .collect(),
            conversation: &proposition.conversation,
            appel: appel.as_deref(),
            notes: &proposition.notes,
            duree_ms: moodix_store::js::arrondi((fin - debut) as f64) as i64,
        };
        let (fiche, gardee) = self.ranger(&rangement, fait).await?;
        self.etape(Etape::PriseRangee);
        let cout = cout_recu.map_or(Value::Null, nombre);
        let fini = if gardee {
            let prise = fiche.pointer("/outputs/0/take").cloned().unwrap_or(Value::Null);
            Map::from_iter([
                ("state".to_owned(), json!("done")),
                ("cost".to_owned(), cout),
                ("take".to_owned(), prise),
            ])
        } else {
            // Montrée dans cette session seulement : payée, elle reste à retrouver au lancement suivant.
            Map::from_iter([("state".to_owned(), json!("unknown")), ("cost".to_owned(), cout)])
        };
        if regler(fini.clone()).await.is_err() {
            let _ = regler(fini).await;
        }
        *reglee = true;
        Ok(fiche)
    }

    fn travail_id(&self) -> String {
        tenir(&self.etat)
            .travail
            .as_ref()
            .map(|travail| travail.id.clone())
            .unwrap_or_default()
    }

    fn travail_requete(&self) -> String {
        tenir(&self.etat)
            .travail
            .as_ref()
            .map(|travail| travail.requete.clone())
            .unwrap_or_default()
    }

    #[allow(
        clippy::too_many_arguments,
        reason = "le suivi d'un travail : ce que le service a donné et ce que la ligne du registre en dit"
    )]
    async fn suivre(
        &self,
        compte: Compte,
        cle: &str,
        base: &str,
        travail: &str,
        suivi: &str,
        media: Media,
        nom: &str,
        annulation: &Annulation,
        dossier: &Path,
        reglee: &mut bool,
        ligne: &str,
    ) -> Result<Fait, Fin> {
        let debut = Instant::now();
        let regler = |change: Map<String, Value>| async move { registre::regler(&self.base, ligne, change).await };
        let etat = |nom: &str| Map::from_iter([("state".to_owned(), json!(nom))]);
        loop {
            tokio::select! {
                biased;
                () = annulation.annulee() => return Err(Fin::Arret),
                () = tokio::time::sleep(self.options.suivi) => {}
            }
            let lu = match compte {
                Compte::OpenRouter => super::openrouter::suivre(cle, base, travail, suivi, dossier, annulation).await,
                Compte::Runware => super::runware::suivre(cle, base, travail, media, dossier, annulation).await,
            };
            let trop_long = debut.elapsed() > self.options.limite_suivi;
            match lu {
                Err(_) if annulation.est_annulee() => return Err(Fin::Arret),
                Err(panne) => {
                    // Faite, son fichier refusé ou effacé : due, et dite ; le réseau seul : relu plus tard.
                    if panne.produite() && !panne.reseau() {
                        let mut change = etat("unknown");
                        change.insert("cost".into(), panne.cout().map_or(Value::Null, nombre));
                        let _ = regler(change).await;
                        *reglee = true;
                        return Err(Fin::Dit(
                            Probleme::new(Code::CloudFichierPerdu).avec("compte", compte.nom()),
                        ));
                    }
                    let statut = panne.statut();
                    // Le service refuse le suivi : la clé ; la création continue peut-être chez lui, comptée et dite.
                    if matches!(statut, Some(401 | 403)) {
                        let _ = regler(etat("unknown")).await;
                        *reglee = true;
                        let phrase = Distant::echec_du_service(compte, &panne, nom).probleme.texte();
                        return Err(Fin::Dit(
                            Probleme::new(Code::CloudCleRefuseeSuivi)
                                .avec("phrase", phrase)
                                .avec("compte", compte.nom()),
                        ));
                    }
                    // Une autre réponse 4xx (sauf 408, 409, 429) dit un travail raté, non compté ; « je ne le connais pas (ou
                    // plus) » ne dit rien de lui : compté, et à retrouver.
                    if statut.is_some_and(|statut| (400..500).contains(&statut) && !matches!(statut, 408 | 409 | 429)) {
                        let inconnu = matches!(statut, Some(404 | 410));
                        let _ = regler(etat(if inconnu { "unknown" } else { "failed" })).await;
                        *reglee = true;
                        return Err(Fin::Dit(Distant::echec_du_service(compte, &panne, nom).probleme));
                    }
                    // Un suivi qui échoue une fois (le réseau) n'arrête rien : la création continue chez le service.
                    if trop_long {
                        let mut change = etat("unknown");
                        change.insert("cost".into(), panne.cout().map_or(Value::Null, nombre));
                        let _ = regler(change).await;
                        *reglee = true;
                        return Err(Fin::Dit(
                            Probleme::new(Code::CloudNeRepondPlus).avec("compte", compte.nom()),
                        ));
                    }
                }
                Ok(Suivi::Fait(fait)) => return Ok(fait),
                Ok(Suivi::Rate(probleme)) => {
                    let _ = regler(etat("failed")).await;
                    *reglee = true;
                    return Err(Fin::Dit(probleme));
                }
                Ok(Suivi::EnCours { progression }) => {
                    let dit = match progression {
                        Some(progression) => format!(
                            "Chez {} : en cours ({} %)",
                            compte.nom(),
                            super::nombres::texte_js(moodix_store::js::arrondi(progression))
                        ),
                        None => format!("Chez {} : en cours…", compte.nom()),
                    };
                    self.changer_le_travail(|travail| travail.progression = dit);
                    if trop_long {
                        let _ = regler(etat("unknown")).await;
                        *reglee = true;
                        return Err(Fin::Dit(Probleme::new(Code::CloudPasFini).avec("compte", compte.nom())));
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_images_jointes_et_leurs_noms() {
        assert!(piece_d_origine(&format!("original-{}.png", "a".repeat(64))));
        assert!(!piece_d_origine(&format!("original-{}.gif", "a".repeat(64))));
        assert!(!piece_d_origine("original-abc.png"));
        let image = image_data("data:image/png;base64,aGVsbG8=").unwrap();
        assert_eq!(image.octets, b"hello");
        assert_eq!(image.mime, "image/png");
        assert!(image_data("data:text/plain;base64,aGVsbG8=").is_none());
        let messages = json!([
            { "role": "user", "content": [{ "type": "image_url", "image_url": { "url": "x" } }, { "type": "text" }] },
            { "role": "user", "internal": true, "content": [{ "type": "image_url" }] },
            { "role": "assistant", "content": [{ "type": "image_url" }] },
        ]);
        assert_eq!(images_jointes(messages.as_array().unwrap()).len(), 1);
    }
}
