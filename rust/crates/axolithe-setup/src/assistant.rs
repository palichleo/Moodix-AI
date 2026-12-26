//! Ce que la fenêtre et le terminal de l'installeur font de la même façon : les options de la ligne de commande,
//! les emplacements choisis, d'où vient le paquet, l'installation entière.

use std::path::{Path, PathBuf};

use axolithe_core::{Code, Probleme};
use clap::Parser;

use crate::canal::{self, Offre};
use crate::emplacements::Emplacements;
use crate::installation::{Choix, Provenance};
use crate::source;
use crate::version::Version;

#[derive(Debug, Clone, Parser)]
#[command(
    name = "installer-axolithe",
    version,
    about = "Installer Axolithe sur cet ordinateur."
)]
pub struct Options {
    /// Sans fenêtre : tout se dit dans le terminal (et les choix se donnent par les options).
    #[arg(long = "sans-fenetre")]
    pub sans_fenetre: bool,
    /// Met TOUS les emplacements sous ce dossier (programme, données, modèles, configuration, menu, Bureau, et une
    /// clé de registre d'essai) : pour essayer sans rien écrire chez l'utilisateur.
    #[arg(long = "racine-essai")]
    pub racine_essai: Option<PathBuf>,
    #[arg(long)]
    pub programme: Option<PathBuf>,
    #[arg(long)]
    pub donnees: Option<PathBuf>,
    #[arg(long)]
    pub modeles: Option<PathBuf>,
    /// Le paquet à installer (sinon celui que porte l'installeur, celui posé à côté de lui, ou le téléchargement).
    #[arg(long)]
    pub paquet: Option<PathBuf>,
    /// Un raccourci sur le Bureau (Windows, Linux).
    #[arg(long)]
    pub bureau: bool,
    /// Sans la dictée (Qwen3-ASR).
    #[arg(long = "sans-dictee")]
    pub sans_dictee: bool,
    /// Rien à télécharger : ni moteurs, ni dictée, ni Python (les essais).
    #[arg(long = "sans-moteurs")]
    pub sans_moteurs: bool,
    /// Le modèle de chat : un fichier GGUF de l'utilisateur.
    #[arg(long = "modele-local")]
    pub modele_local: Option<PathBuf>,
    /// Avec `--modele-local` : son projecteur de vision.
    #[arg(long)]
    pub projecteur: Option<PathBuf>,
    /// Le modèle de chat : un modèle du catalogue conseillé, par son identifiant.
    #[arg(long = "modele-conseille")]
    pub modele_conseille: Option<String>,
    /// Le modèle de chat en ligne : `chatgpt`, `claude`, `openrouter` ou `autre`.
    #[arg(long = "en-ligne")]
    pub en_ligne: Option<String>,
    /// Pour `--en-ligne autre` : le service connu (`mistral`, `ollama`…), son adresse, le nom exact du modèle.
    #[arg(long)]
    pub service: Option<String>,
    #[arg(long)]
    pub adresse: Option<String>,
    #[arg(long = "nom-modele")]
    pub nom_modele: Option<String>,
    /// Il voit les images (`--en-ligne autre`).
    #[arg(long = "voit-images")]
    pub voit_images: bool,
    /// Le nom d'une variable d'environnement qui tient la clé (Claude, autre service) : jamais la clé elle-même.
    #[arg(long = "cle-dans")]
    pub cle_dans: Option<String>,
    /// L'ancien dossier d'Axolithe à reprendre (lu, jamais modifié).
    #[arg(long)]
    pub ancien: Option<PathBuf>,
    #[arg(long, default_value = "stable")]
    pub canal: String,
    /// L'adresse du manifeste du canal (sa signature : la même suivie de `.sig`) ; par défaut, GitHub Releases.
    #[arg(long = "canal-adresse")]
    pub canal_adresse: Option<String>,
    /// Ouvre l'écran « Réparer ou désinstaller » (« Applications installées » › Modifier).
    #[arg(long)]
    pub entretien: bool,
    #[arg(long)]
    pub reparer: bool,
    /// Désinstalle (« Applications installées » › Désinstaller : l'écran le demande d'abord).
    #[arg(long)]
    pub desinstaller: bool,
    /// Avec `--desinstaller` : aussi les créations et les conversations.
    #[arg(long = "avec-donnees")]
    pub avec_donnees: bool,
    /// Avec `--desinstaller` : aussi les modèles (seulement si l'installeur a créé leur dossier).
    #[arg(long = "avec-modeles")]
    pub avec_modeles: bool,
    /// Défait une installation interrompue au lieu de la reprendre.
    #[arg(long = "annuler-interrompue")]
    pub annuler_interrompue: bool,
    /// Dit ce qui a été reconnu de la machine, puis s'arrête.
    #[arg(long)]
    pub machine: bool,
    /// Ouvre Axolithe à la fin.
    #[arg(long)]
    pub ouvrir: bool,
    /// Lancé depuis sa copie de passage (un installeur ne s'efface pas lui-même sous Windows).
    #[arg(long = "depuis-copie", hide = true)]
    pub depuis_copie: Option<PathBuf>,
}

impl Options {
    /// Les emplacements : redirigés, sinon ceux du système, chacun remplacé par l'option qui le donne.
    pub fn emplacements(&self) -> Result<Emplacements, Probleme> {
        // L'installeur posé dans une installation la soigne, elle, où qu'elle soit (une racine d'essai comprise).
        if self.racine_essai.is_none()
            && self.programme.is_none()
            && let Some(installation) = self.installation_de_l_installeur()
        {
            return Ok(crate::entretien::emplacements_de(&installation));
        }
        let mut e = match &self.racine_essai {
            Some(racine) => Emplacements::rediriger(&absolu(racine)),
            None => Emplacements::du_systeme().ok_or_else(|| {
                Probleme::new(Code::InstallationDossierRefuse).avec("raison", "aucun dossier de l’utilisateur")
            })?,
        };
        if let Some(programme) = &self.programme {
            e.programme = absolu(programme);
        }
        if let Some(donnees) = &self.donnees {
            e.donnees = absolu(donnees);
            e.modeles = e.donnees.join("models");
        }
        if let Some(modeles) = &self.modeles {
            e.modeles = absolu(modeles);
        }
        if let Some(ancien) = &self.ancien
            && self.modeles.is_none()
            && let Some(siens) = crate::reprise::modeles_de_l_ancien(ancien)
        {
            // Les modèles de l'ancien dossier restent où ils sont.
            e.modeles = siens;
        }
        Ok(e)
    }

    /// Les dossiers ont été donnés au lancement : rien n'est proposé à leur place.
    pub fn dossiers_donnes(&self) -> bool {
        self.racine_essai.is_some() || self.programme.is_some() || self.donnees.is_some() || self.modeles.is_some()
    }

    /// L'installeur lui-même : celui qui tourne, ou l'original dont il est la copie de passage.
    pub fn installeur(&self) -> PathBuf {
        self.depuis_copie
            .clone()
            .or_else(|| std::env::current_exe().ok())
            .unwrap_or_default()
    }

    /// L'installation où cet installeur est posé, s'il l'est.
    fn installation_de_l_installeur(&self) -> Option<crate::disposition::Installation> {
        crate::disposition::Disposition::de_l_outil(&self.installeur())?.installation()
    }

    pub fn adresses(&self) -> (String, String) {
        match &self.canal_adresse {
            Some(adresse) => (adresse.clone(), format!("{adresse}.sig")),
            None => canal::adresses(&self.canal),
        }
    }

    pub fn choix(&self, emplacements: Emplacements, creation_possible: bool) -> Choix {
        Choix {
            emplacements,
            bureau: self.bureau,
            creation_possible,
            dictee: !self.sans_dictee,
            moteurs: !self.sans_moteurs,
            ancien: self.ancien.as_deref().map(absolu),
            canal: self.canal.clone(),
        }
    }
}

pub fn absolu(chemin: &Path) -> PathBuf {
    std::path::absolute(chemin).unwrap_or_else(|_| chemin.to_path_buf())
}

/// D'où vient le paquet : sans réseau si on peut, sinon le manifeste signé du canal.
pub async fn provenance(options: &Options) -> Result<Provenance, Probleme> {
    if let Some(locale) = source::locale(&options.installeur(), options.paquet.as_deref()) {
        return Ok(Provenance::Locale(locale));
    }
    let (adresse, signature) = options.adresses();
    let lu = source::lire_canal(&adresse, &signature, &options.canal).await?;
    let rien = Version {
        nombres: [0, 0, 0],
        etiquette: Some("0".into()),
    };
    match canal::offre(&lu, &rien, &canal::DernierVu::default())? {
        Offre::Nouvelle { paquet, .. } => Ok(Provenance::Canal(paquet)),
        Offre::Rien => Err(Probleme::new(Code::InstallationSansPaquet).avec(
            "systeme",
            format!("{} {}", std::env::consts::OS, std::env::consts::ARCH),
        )),
    }
}

/// Le paquet de la version `version` pour la réparer : donné, porté, posé à côté ; sinon celui du canal, s'il est
/// de cette version (téléchargé et vérifié dans le dossier temporaire).
pub async fn source_pour_reparer(options: &Options, version: &str, temporaire: &Path) -> Option<source::SourcePaquet> {
    if let Some(locale) = source::locale(&options.installeur(), options.paquet.as_deref())
        && source::manifeste(&locale).is_ok_and(|m| m.version == version)
    {
        return Some(locale);
    }
    let (adresse, signature) = options.adresses();
    let lu = source::lire_canal(&adresse, &signature, &options.canal).await.ok()?;
    if lu.version != version {
        return None;
    }
    let paquet = lu.paquet()?.clone();
    let vers = temporaire.join(source::nom_du_paquet(version));
    source::telecharger(&paquet, &vers, &axolithe_core::Annulation::new(), |_, _| {})
        .await
        .ok()?;
    Some(source::SourcePaquet::Fichier(vers))
}

/// Le paquet que cet installeur porte, quand il est plus récent que la version installée : il la met à jour.
pub fn plus_recent(options: &Options, installee: &str) -> Option<(source::SourcePaquet, String)> {
    let locale = source::locale(&options.installeur(), options.paquet.as_deref())?;
    let version = source::manifeste(&locale).ok()?.version;
    let (neuve, posee) = (
        crate::version::Version::lire(&version)?,
        crate::version::Version::lire(installee)?,
    );
    (neuve > posee).then_some((locale, version))
}

/// Le paquet téléchargé pour une réparation, effacé une fois servi (un paquet donné ou porté reste).
pub fn oublier_le_telechargement(source: Option<&source::SourcePaquet>, temporaire: &Path) {
    if let Some(source::SourcePaquet::Fichier(chemin)) = source
        && chemin.starts_with(temporaire)
    {
        let _ = std::fs::remove_file(chemin);
    }
}

/// Désinstaller efface l'installeur posé dans l'installation : sous Windows, un programme qui tourne ne s'efface pas,
/// la copie de passage le fait (`relancer_depuis_une_copie`). La fenêtre peut toujours mener à « Désinstaller », qu'elle
/// ait été ouverte par « Applications installées » (`--entretien`) ou d'un double-clic sur `Installer Axolithe.exe` du
/// dossier d'installation (sans option : il restait alors, « 1 élément n'a pas pu être retiré ») ; le terminal, par
/// `--desinstaller` seulement.
pub fn par_une_copie(options: &Options, fenetre: bool) -> bool {
    options.desinstaller || fenetre
}

/// Un installeur posé dans une installation (pour réparer, désinstaller) se relance depuis une copie de passage :
/// sous Windows, un programme qui tourne ne s'efface pas. Rend vrai si la copie a pris le relais.
pub fn relancer_depuis_une_copie(options: &Options, temporaire: &Path) -> bool {
    if options.depuis_copie.is_some() {
        return false;
    }
    let Ok(programme) = std::env::current_exe() else {
        return false;
    };
    if crate::disposition::Disposition::de_l_outil(&programme).is_none() {
        return false;
    }
    let copie = temporaire.join(format!(
        "installer-axolithe-{}{}",
        std::process::id(),
        std::env::consts::EXE_SUFFIX
    ));
    if std::fs::create_dir_all(temporaire).is_err() || std::fs::copy(&programme, &copie).is_err() {
        return false;
    }
    let mut commande = std::process::Command::new(&copie);
    commande
        .args(std::env::args_os().skip(1))
        .arg("--depuis-copie")
        .arg(&programme);
    commande.spawn().is_ok()
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn la_fenetre_passe_toujours_par_une_copie_pour_pouvoir_desinstaller() {
        let options = |arguments: &[&str]| {
            Options::parse_from(std::iter::once("installer-axolithe").chain(arguments.iter().copied()))
        };
        // Un double-clic sur `Installer Axolithe.exe` du dossier d'installation : la fenêtre, sans option.
        assert!(par_une_copie(&options(&[]), true));
        assert!(par_une_copie(&options(&["--entretien"]), true));
        // Le terminal : seulement pour désinstaller.
        assert!(par_une_copie(&options(&["--sans-fenetre", "--desinstaller"]), false));
        assert!(!par_une_copie(&options(&["--sans-fenetre", "--reparer"]), false));
        // Déjà la copie, ou un installeur qui n'est pas posé dans une installation : aucune copie n'est lancée.
        let copie = options(&["--depuis-copie", "C:/Axolithe/Installer Axolithe.exe"]);
        assert!(!relancer_depuis_une_copie(&copie, Path::new("inutilise")));
    }
}
