//! Ranger une création cloud : son fichier dans le dossier de son genre, sa fiche (modèle, compte, prix), sa prise.

use std::path::{Path, PathBuf};

use axolithe_core::{Code, Probleme};
use axolithe_store::js::nombre;
use axolithe_store::medias::nom_de_creation;
use axolithe_store::reglages::{self, Cle};
use axolithe_store::{image_taille, preferences, prises};
use serde_json::{Map, Value, json};

use super::envoi::Fin;
use super::modele::{Compte, Media, Role};
use super::service::{Fait, FichierRendu, Rendu};
use super::table::cloud_workflow_id;
use super::{Distant, depassement, tenir};

const EXTENSIONS: [(&str, &str); 9] = [
    ("image/png", "png"),
    ("image/jpeg", "jpg"),
    ("image/webp", "webp"),
    ("video/mp4", "mp4"),
    ("video/webm", "webm"),
    ("audio/wav", "wav"),
    ("audio/x-wav", "wav"),
    ("audio/wave", "wav"),
    ("audio/mpeg", "mp3"),
];

/// Retire les fichiers déjà écrits à mesure d'un résultat abandonné.
pub(super) fn retirer_rendus(fichiers: &[super::service::FichierRendu]) {
    for fichier in fichiers {
        if let Rendu::Chemin(chemin) = &fichier.rendu {
            let _ = std::fs::remove_file(chemin);
        }
    }
}

/// Pourquoi un fichier rendu n'est pas à sa place.
enum Refus {
    /// Rien à en garder.
    Fin(Fin),
    /// Le disque n'en a pas voulu : il est bon, et payé.
    Disque(std::io::Error),
}

/// Ce que le rangement d'une prise demande.
pub(super) struct Rangement<'a> {
    /// Sa ligne au registre.
    pub ligne: &'a str,
    pub id: &'a str,
    pub nom: &'a str,
    pub media: Media,
    pub entree: &'a str,
    pub compte: Compte,
    pub modele: &'a str,
    pub prix: f64,
    pub prix_max: bool,
    pub prompt: &'a str,
    pub secondes: Option<f64>,
    pub format: Option<&'a str>,
    pub roles: Vec<Role>,
    pub conversation: &'a str,
    pub appel: Option<&'a str>,
    pub notes: &'a [String],
    pub duree_ms: i64,
}

impl Distant {
    /// La prise : son fichier dans le dossier de son genre, sa fiche (modèle, compte, prix), son numéro. Faux avec elle : la
    /// base n'en a pas voulu, seule cette session l'a. Son fichier refusé par le disque (plein, débranché) : payé, et le
    /// service ne le rend pas toujours deux fois ; il est gardé en mémoire, « Retrouver » le range.
    pub(super) async fn ranger(&self, rangement: &Rangement<'_>, fait: Fait) -> Result<(Value, bool), Fin> {
        let (sorties, chemins) = match self.ecrire_les_fichiers(rangement, &fait).await {
            Ok(ecrits) => ecrits,
            Err(Refus::Fin(fin)) => return Err(fin),
            Err(Refus::Disque(erreur)) => {
                tenir(&self.etat).recus.insert(rangement.ligne.to_owned(), fait);
                return Err(Fin::Dit(
                    Probleme::new(Code::CloudPayeeNonRangee)
                        .avec("raison", axolithe_net::disque(erreur, rangement.nom).texte()),
                ));
            }
        };
        self.noter_le_fichier(rangement, &fait, &sorties).await;
        self.faire_la_prise(rangement, &fait, sorties, chemins).await
    }

    /// Le fichier est écrit : sa ligne dit où, avant sa prise. La base la refuse, ou Axolithe s'arrête entre les deux : il n'est
    /// pas à redemander.
    async fn noter_le_fichier(&self, rangement: &Rangement<'_>, fait: &Fait, sorties: &[Value]) {
        let nom = sorties.first().and_then(|sortie| sortie.pointer("/source/filename"));
        let (Some(nom), Some(fichier)) = (nom, fait.fichiers.first()) else {
            return;
        };
        let mut note = Map::from_iter([
            ("file".to_owned(), nom.clone()),
            ("mime".to_owned(), json!(fichier.mime)),
        ]);
        if let Some(cout) = fait.cout {
            note.insert("cost".into(), nombre(cout));
        }
        if let Err(probleme) = super::registre::noter(&self.base, rangement.ligne, note).await {
            tracing::warn!("le fichier d'une création CLOUD n'a pas pu être noté : {probleme}");
        }
    }

    /// Ce que cet ordinateur a déjà d'une création payée : gardé en mémoire, ou écrit sans sa prise.
    pub(super) fn deja_recu(&self, ligne: &super::registre::Ligne, id: &str, media: Media) -> Option<Fait> {
        let gardes = tenir(&self.etat).recus.remove(id);
        if let Some(fait) = gardes.filter(|fait| {
            fait.fichiers.iter().all(|fichier| match &fichier.rendu {
                Rendu::Octets(_) => true,
                Rendu::Chemin(chemin) => chemin.is_file(),
            })
        }) {
            return Some(fait);
        }
        let texte = |cle: &str| ligne.get(cle).and_then(Value::as_str);
        let chemin = self.sorties.join(media.dossier()).join(texte("file")?);
        chemin.is_file().then(|| Fait {
            fichiers: vec![FichierRendu {
                rendu: Rendu::Chemin(chemin),
                mime: texte("mime").unwrap_or_default().to_owned(),
            }],
            cout: ligne.get("cost").and_then(Value::as_f64),
        })
    }

    /// Les fichiers, chacun à sa place : ce que la fiche en dit, et où ils sont.
    async fn ecrire_les_fichiers(
        &self,
        rangement: &Rangement<'_>,
        fait: &Fait,
    ) -> Result<(Vec<Value>, Vec<PathBuf>), Refus> {
        let compte = rangement.compte;
        let dossier = rangement.media.dossier();
        // Un fichier d'un autre genre que la création (une page d'erreur) n'est jamais rangé comme une prise.
        let attendu = format!("{}/", rangement.media.nom());
        if let Some(autre) = fait.fichiers.iter().find(|fichier| !fichier.mime.starts_with(&attendu)) {
            retirer_rendus(&fait.fichiers);
            let mime = if autre.mime.is_empty() {
                "?"
            } else {
                autre.mime.as_str()
            };
            return Err(Refus::Fin(Fin::Dit(
                Probleme::new(Code::CloudGenreInattendu)
                    .avec("compte", compte.nom())
                    .avec("mime", mime),
            )));
        }
        if fait.fichiers.is_empty() {
            return Err(Refus::Fin(Fin::Echec(
                Probleme::new(Code::CloudAucunFichier).avec("compte", compte.nom()),
            )));
        }
        let ici = self.sorties.join(dossier);
        tokio::fs::create_dir_all(&ici).await.map_err(Refus::Disque)?;
        let mut sorties = Vec::new();
        let mut chemins = Vec::new();
        for fichier in &fait.fichiers {
            let extension = EXTENSIONS.iter().find(|(mime, _)| *mime == fichier.mime).map_or(
                match rangement.media {
                    Media::Image => "png",
                    Media::Video => "mp4",
                    Media::Audio => "wav",
                },
                |(_, extension)| extension,
            );
            let nom_du_fichier = format!("{}.{extension}", nom_de_creation(rangement.nom));
            let chemin = ici.join(&nom_du_fichier);
            let taille = match &fichier.rendu {
                Rendu::Octets(octets) => {
                    ecrire_nouveau(&chemin, octets).await.map_err(Refus::Disque)?;
                    (rangement.media == Media::Image)
                        .then(|| image_taille::taille_image(octets))
                        .flatten()
                }
                Rendu::Chemin(rendu) => {
                    deplacer(rendu, &chemin).await.map_err(Refus::Disque)?;
                    if rangement.media == Media::Image {
                        tokio::fs::read(&chemin)
                            .await
                            .ok()
                            .and_then(|octets| image_taille::taille_image(&octets))
                    } else {
                        None
                    }
                }
            };
            let mut sortie = Map::new();
            sortie.insert(
                "source".into(),
                json!({ "filename": nom_du_fichier, "subfolder": dossier, "type": "output" }),
            );
            if let Some(taille) = taille {
                sortie.insert("width".into(), json!(taille.largeur));
                sortie.insert("height".into(), json!(taille.hauteur));
            }
            sorties.push(Value::Object(sortie));
            chemins.push(chemin);
        }
        Ok((sorties, chemins))
    }

    async fn faire_la_prise(
        &self,
        rangement: &Rangement<'_>,
        fait: &Fait,
        sorties: Vec<Value>,
        chemins: Vec<PathBuf>,
    ) -> Result<(Value, bool), Fin> {
        let compte = rangement.compte;
        let mut cloud = Map::new();
        cloud.insert("where".into(), json!("CLOUD"));
        cloud.insert("model".into(), json!(rangement.nom));
        cloud.insert("modelId".into(), json!(rangement.entree));
        cloud.insert("account".into(), json!(compte.id()));
        cloud.insert("accountName".into(), json!(compte.nom()));
        cloud.insert("providerModel".into(), json!(rangement.modele));
        cloud.insert("price".into(), nombre(rangement.prix));
        if rangement.prix_max {
            cloud.insert("priceMax".into(), json!(true));
        }
        if let Some(cout) = fait.cout {
            cloud.insert("cost".into(), nombre(cout));
        }
        if depassement(rangement.prix, fait.cout, compte.nom()).is_some() {
            cloud.insert("over".into(), json!(true));
        }
        let mut parametres = Map::new();
        parametres.insert("cloud".into(), Value::Object(cloud));
        if let Some(secondes) = rangement
            .secondes
            .filter(|secondes| *secondes != 0.0 && !secondes.is_nan())
        {
            parametres.insert("duration".into(), nombre(secondes));
        }
        if let Some(format) = rangement.format {
            parametres.insert("format".into(), json!(format));
        }
        let duree = rangement.duree_ms;
        parametres.insert(
            "generation_time".into(),
            json!({ "total_ms": duree, "prepare_ms": 0, "engine_ms": duree }),
        );
        parametres.insert("generation_duration_ms".into(), json!(duree));
        parametres.insert(
            "references".into(),
            Value::Array(
                rangement
                    .roles
                    .iter()
                    .map(|role| json!({ "role": role.nom() }))
                    .collect(),
            ),
        );
        if !rangement.notes.is_empty() {
            parametres.insert("routing_notes".into(), json!(rangement.notes));
        }
        let mut fiche = Map::new();
        if rangement.media != Media::Image {
            fiche.insert("mediaType".into(), json!(rangement.media.nom()));
        }
        fiche.insert("provider".into(), json!("native"));
        fiche.insert("id".into(), json!(rangement.id));
        fiche.insert("conversationId".into(), json!(rangement.conversation));
        if let Some(appel) = rangement.appel {
            fiche.insert("callId".into(), json!(appel));
        }
        fiche.insert("workflowId".into(), json!(cloud_workflow_id(rangement.nom)));
        fiche.insert("workflowName".into(), json!(rangement.nom));
        fiche.insert(
            "prompt".into(),
            json!(if rangement.prompt.is_empty() {
                rangement.nom
            } else {
                rangement.prompt
            }),
        );
        fiche.insert("parameters".into(), Value::Object(parametres));
        fiche.insert("createdAt".into(), json!(axolithe_store::instants::maintenant()));
        fiche.insert("outputs".into(), Value::Array(sorties));
        let fiche = Value::Object(fiche);
        let (rangee, gardee) = self.garder(&fiche).await.map_err(Fin::Echec)?;
        // Sa fiche dans son fichier, par la même voie qu'une prise locale ; sans elle, la création est faite quand même.
        let version = self.options.version.clone();
        let ecrite = Value::Object(rangee.clone());
        let _ = tokio::task::spawn_blocking(move || {
            axolithe_media::fiche::ecrire_creation(&ecrite, &version, |rang| chemins.get(rang).cloned())
        })
        .await;
        Ok((Value::Object(rangee), gardee))
    }

    /// La prise rangée dans les Archives (gardée pour la session seulement quand l'historique ne l'est pas) ; faux avec elle
    /// quand la base l'a refusée.
    async fn garder(&self, fiche: &Value) -> Result<(Map<String, Value>, bool), Probleme> {
        let preferences = reglages::lire(&self.base, Cle::Preferences).await?;
        let ecrite = preferences::garde_l_historique(&preferences::relire(preferences.as_ref()));
        let session = self.session.clone();
        let entree = fiche.clone();
        let essai = self
            .base
            .faire(move |connexion| prises::mettre(connexion, &session, &entree, ecrite))
            .await;
        match essai {
            Ok(rangee) => Ok((rangee, true)),
            Err(probleme) if !ecrite => Err(probleme),
            Err(probleme) => {
                tracing::warn!("prise CLOUD gardée pour cette session seulement : {probleme}");
                let session = self.session.clone();
                let entree = fiche.clone();
                self.base
                    .faire(move |connexion| prises::mettre(connexion, &session, &entree, false))
                    .await
                    .map(|rangee| (rangee, false))
            }
        }
    }
}

/// Écrit un fichier qui n'existe pas encore (`flag: 'wx'`).
async fn ecrire_nouveau(chemin: &Path, octets: &[u8]) -> std::io::Result<()> {
    use tokio::io::AsyncWriteExt;
    let mut fichier = tokio::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(chemin)
        .await?;
    let ecrit = match fichier.write_all(octets).await {
        Ok(()) => fichier.sync_all().await,
        refus @ Err(_) => refus,
    };
    if ecrit.is_err() {
        drop(fichier);
        let _ = tokio::fs::remove_file(chemin).await;
    }
    ecrit
}

/// Déplace un fichier téléchargé à sa place (copié puis retiré s'il est sur un autre disque).
async fn deplacer(de: &Path, vers: &Path) -> std::io::Result<()> {
    if tokio::fs::try_exists(vers).await? {
        return Err(std::io::Error::new(
            std::io::ErrorKind::AlreadyExists,
            "le fichier existe déjà",
        ));
    }
    if tokio::fs::rename(de, vers).await.is_ok() {
        return Ok(());
    }
    if let Err(erreur) = tokio::fs::copy(de, vers).await {
        let _ = tokio::fs::remove_file(vers).await;
        return Err(erreur);
    }
    tokio::fs::remove_file(de).await
}
