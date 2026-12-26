//! L'environnement Python privé (d'après tests/python-environment.mjs) : les programmes de la préparation sont
//! remplacés par un exécuteur qui les note et répond ce que l'essai veut ; uv est mis d'avance en cache, ou servi
//! par un petit serveur local.

#![cfg(test)]

use std::collections::{BTreeMap, BTreeSet};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axolithe_core::{Annulation, Code, Probleme};
use axolithe_engines::python::environnement::{
    Appel, Environnement, EtatPreparation, OptionsEnvironnement, Os, Sortie, SourcesUv, Systeme, environnement_verifie,
    executer, octets_a_telecharger, preparation,
};
use axolithe_models::visual_cpp::{Poste, VisualCpp};
use futures_util::FutureExt;
use futures_util::future::BoxFuture;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// Un faux Windows pour Visual C++ : là, ou absent ; rien n'y est posé.
struct Windows {
    visual_cpp: bool,
}

impl Poste for Windows {
    fn manque(&self) -> bool {
        !self.visual_cpp
    }

    fn signataire(&self, _fichier: &Path) -> BoxFuture<'static, Option<String>> {
        async { None }.boxed()
    }

    fn poser(&self, _fichier: &Path) -> BoxFuture<'static, Option<i32>> {
        async { None }.boxed()
    }
}

/// Hors ligne : son adresse ne répond pas.
fn visual_cpp(present: bool, dossier: PathBuf) -> VisualCpp {
    let adresse = "http://127.0.0.1:9/aucun".to_string();
    VisualCpp::new(adresse, dossier, Arc::new(Windows { visual_cpp: present }))
}

type Reponse = Arc<dyn Fn(&Appel) -> Result<Sortie, Probleme> + Send + Sync>;

struct Banc {
    _racine: tempfile::TempDir,
    racine: PathBuf,
    appels: Arc<Mutex<Vec<Appel>>>,
}

impl Banc {
    fn new() -> Self {
        let racine = tempfile::tempdir().unwrap();
        Banc {
            racine: racine.path().to_path_buf(),
            _racine: racine,
            appels: Arc::new(Mutex::new(Vec::new())),
        }
    }

    fn options(&self, systeme: Systeme, reponse: Reponse) -> OptionsEnvironnement {
        let mut options = OptionsEnvironnement::new(self.racine.clone(), self.racine.join("data").join("runtime"));
        options.systeme = systeme;
        let appels = self.appels.clone();
        options.executeur = Arc::new(move |appel: Appel| {
            appels.lock().unwrap().push(appel.clone());
            let reponse = reponse.clone();
            async move { reponse(&appel) }.boxed()
        });
        options.visual_cpp = visual_cpp(true, self.racine.join("attente"));
        // Jamais le réseau : un téléchargement inattendu échoue.
        options.sources = SourcesUv {
            publications: "http://127.0.0.1:9/aucun".into(),
            actifs: "http://127.0.0.1:9/aucun".into(),
        };
        options
    }

    fn environnement(&self, reponse: Reponse) -> Environnement {
        Environnement::new(self.options(ici(), reponse))
    }

    fn appels(&self) -> Vec<Appel> {
        self.appels.lock().unwrap().clone()
    }

    fn vider(&self) {
        self.appels.lock().unwrap().clear();
    }
}

fn ici() -> Systeme {
    Systeme {
        os: if cfg!(windows) { Os::Windows } else { Os::Linux },
        x64: true,
    }
}

fn rien() -> Reponse {
    Arc::new(|_| Ok(Sortie::default()))
}

/// uv déjà là, comme après un premier lancement.
fn uv_en_cache(environnement: &Environnement) -> PathBuf {
    let binaire =
        environnement
            .dossier()
            .join("uv")
            .join("0.13.7")
            .join(if environnement.options().systeme.os == Os::Windows {
                "uv.exe"
            } else {
                "uv"
            });
    std::fs::create_dir_all(binaire.parent().unwrap()).unwrap();
    std::fs::write(&binaire, "uv local des essais").unwrap();
    binaire
}

fn etape(appel: &Appel) -> &'static str {
    match appel.arguments.first().and_then(|argument| argument.to_str()) {
        Some("sync") => "sync",
        Some("-s") => "verification",
        Some("python") => "python",
        Some(_) | None => "autre",
    }
}

#[test]
fn une_premiere_preparation_telecharge_les_roues_du_verrou_et_pytorch() {
    // Lu où cargo lance l'essai (le dossier de la crate peut avoir changé de chemin depuis la compilation : Docker).
    let crate_ =
        std::env::var_os("CARGO_MANIFEST_DIR").map_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")), PathBuf::from);
    let verrou: toml::Value =
        toml::from_str(&std::fs::read_to_string(crate_.join("../../../runner/uv.lock")).unwrap()).unwrap();
    for os in [Os::Windows, Os::Linux] {
        let roues = roues_du_verrou(&verrou, os);
        if os == Os::Windows {
            assert_eq!(roues.len(), 52, "autant qu'uv en vérifie sous Windows");
        }
        assert!(
            roues.values().all(|roue| roue.is_some()),
            "une roue pour chaque bibliothèque"
        );
        let sans_taille: Vec<&String> = roues
            .iter()
            .filter(|(_, roue)| roue.as_ref().is_some_and(|(_, taille)| taille.is_none()))
            .map(|(nom, _)| nom)
            .collect();
        assert_eq!(sans_taille, ["torch", "torchvision"]);
        let total: u64 = roues.values().flatten().filter_map(|(_, taille)| *taille).sum();
        let preparation = preparation(os).unwrap();
        assert_eq!(
            preparation.roues, total,
            "{os:?} : runner/uv.lock a changé, PREPARATION aussi"
        );
        assert_eq!(
            octets_a_telecharger(os),
            (total as f64 + preparation.estimation).round() as u64
        );
    }
}

/// Les bibliothèques que `os` prend de runner/uv.lock, depuis le projet en suivant leurs marqueurs, chacune avec
/// la roue qu'uv choisit là (son nom, sa taille si le verrou la donne).
fn roues_du_verrou(verrou: &toml::Value, os: Os) -> BTreeMap<String, Option<(String, Option<u64>)>> {
    let systeme: BTreeMap<&str, &str> = match os {
        Os::Windows => [("sys_platform", "win32"), ("platform_machine", "AMD64")].into(),
        Os::Linux | Os::Mac | Os::Autre => [("sys_platform", "linux")].into(),
    };
    let paquets: BTreeMap<String, &toml::Value> = verrou["package"]
        .as_array()
        .unwrap()
        .iter()
        .map(|paquet| (paquet["name"].as_str().unwrap().to_owned(), paquet))
        .collect();
    let tient = |marqueur: &str| {
        marqueur.is_empty()
            || marqueur.split(" or ").any(|partie| {
                partie.split(" and ").all(|terme| {
                    let terme = terme.trim();
                    let (cle, egal, valeur) = if let Some((cle, valeur)) = terme.split_once(" == ") {
                        (cle, true, valeur)
                    } else {
                        let (cle, valeur) = terme.split_once(" != ").unwrap();
                        (cle, false, valeur)
                    };
                    (systeme.get(cle) == Some(&valeur.trim_matches('\''))) == egal
                })
            })
    };
    let aretes = |liste: Option<&toml::Value>| -> Vec<(String, Vec<String>, String)> {
        liste
            .and_then(toml::Value::as_array)
            .map(|liste| {
                liste
                    .iter()
                    .map(|arete| {
                        let extras = arete
                            .get("extra")
                            .and_then(toml::Value::as_array)
                            .map(|extras| extras.iter().map(|extra| extra.as_str().unwrap().to_owned()).collect())
                            .unwrap_or_default();
                        let marqueur = arete.get("marker").and_then(toml::Value::as_str).unwrap_or_default();
                        (arete["name"].as_str().unwrap().to_owned(), extras, marqueur.to_owned())
                    })
                    .collect()
            })
            .unwrap_or_default()
    };
    let mut pris: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    let mut pile = vec![("atelier-generation-runtime".to_owned(), Vec::<String>::new())];
    while let Some((nom, extras)) = pile.pop() {
        let premier = !pris.contains_key(&nom);
        let vus = pris.entry(nom.clone()).or_default();
        let neufs: Vec<String> = extras.into_iter().filter(|extra| vus.insert(extra.clone())).collect();
        let paquet = paquets[&nom];
        let mut suivants = if premier {
            aretes(paquet.get("dependencies"))
        } else {
            Vec::new()
        };
        for extra in &neufs {
            suivants.extend(aretes(
                paquet
                    .get("optional-dependencies")
                    .and_then(|options| options.get(extra)),
            ));
        }
        for (suivant, extras, marqueur) in suivants {
            if tient(&marqueur) {
                pile.push((suivant, extras));
            }
        }
    }
    pris.remove("atelier-generation-runtime");
    let convient = |fichier: &str| {
        let morceaux: Vec<&str> = fichier.trim_end_matches(".whl").rsplitn(4, '-').collect();
        let (lieu, abi, python) = (morceaux[0], morceaux[1], morceaux[2]);
        let ici = lieu == "any"
            || match os {
                Os::Windows => lieu.contains("win_amd64"),
                Os::Linux | Os::Mac | Os::Autre => lieu.contains("manylinux") && lieu.contains("x86_64"),
            };
        let notre = ["none", "abi3", "cp313"].contains(&abi)
            && (python
                .split('.')
                .any(|tag| tag == "cp313" || tag.starts_with("py3") || tag == "py2")
                || (abi == "abi3"
                    && python.starts_with("cp3")
                    && python[3..].parse::<u32>().is_ok_and(|mineure| mineure <= 13)));
        ici && notre
    };
    pris.into_keys()
        .map(|nom| {
            let roue = paquets[&nom]
                .get("wheels")
                .and_then(toml::Value::as_array)
                .into_iter()
                .flatten()
                .find_map(|roue| {
                    let adresse = roue["url"].as_str().unwrap();
                    let fichier = adresse.rsplit('/').next().unwrap().replace("%2B", "+");
                    convient(&fichier).then(|| {
                        (
                            fichier,
                            roue.get("size")
                                .and_then(toml::Value::as_integer)
                                .map(|taille| taille as u64),
                        )
                    })
                });
            (nom, roue)
        })
        .collect()
}

#[test]
fn un_environnement_est_prepare_quand_sa_preparation_est_allee_au_bout() {
    let banc = Banc::new();
    let environnement = banc.environnement(rien());
    assert!(!environnement.prepare());
    std::fs::create_dir_all(environnement.dossier().join("venv")).unwrap();
    std::fs::write(
        environnement.dossier().join("venv").join("pyvenv.cfg"),
        "home = C:\\Python\n",
    )
    .unwrap();
    // Arrêtée en chemin (uv fait l'environnement avant ses bibliothèques) : encore à préparer.
    assert!(environnement.existe().unwrap());
    assert!(!environnement.prepare());
    std::fs::write(
        environnement.dossier().join("verified.json"),
        "{\"fingerprint\":\"x\"}\n",
    )
    .unwrap();
    assert!(environnement.prepare());
}

#[tokio::test]
async fn windows_et_linux_prennent_un_python_et_des_caches_prives() {
    for os in [Os::Windows, Os::Linux] {
        let banc = Banc::new();
        let systeme = Systeme { os, x64: true };
        let environnement = Environnement::new(banc.options(systeme, rien()));
        let uv = uv_en_cache(&environnement);
        let python = environnement.assurer(false).await.unwrap();
        assert_eq!(environnement.statut().state, EtatPreparation::Ready);
        let attendu = match os {
            Os::Windows => environnement.dossier().join("venv").join("Scripts").join("python.exe"),
            Os::Linux | Os::Mac | Os::Autre => environnement.dossier().join("venv").join("bin").join("python"),
        };
        assert_eq!(python, attendu);
        let appels = banc.appels();
        assert_eq!(appels.len(), 3);
        let a = |appel: &Appel, mot: &str| appel.arguments.iter().any(|argument| argument == mot);
        assert_eq!(appels[0].programme, uv);
        assert!(a(&appels[0], "--no-bin") && a(&appels[0], "--no-registry"));
        assert!(
            a(&appels[1], "--locked") && a(&appels[1], "--managed-python") && a(&appels[1], "--no-python-downloads")
        );
        assert_eq!(appels[2].programme, python);
        for appel in &appels {
            for nom in [
                "UV_CACHE_DIR",
                "UV_PYTHON_INSTALL_DIR",
                "UV_PYTHON_BIN_DIR",
                "UV_PROJECT_ENVIRONMENT",
                "HF_HOME",
                "TORCH_HOME",
                "TRITON_CACHE_DIR",
                "TORCHINDUCTOR_CACHE_DIR",
                "TMP",
                "TEMP",
                "TMPDIR",
            ] {
                let valeur = appel.variables.iter().find(|(sien, _)| sien == nom).unwrap().1.clone();
                assert!(PathBuf::from(valeur).starts_with(environnement.dossier()), "{nom}");
            }
            let valeur = |nom: &str| {
                appel
                    .variables
                    .iter()
                    .find(|(sien, _)| sien == nom)
                    .map(|(_, valeur)| valeur.clone())
            };
            assert_eq!(valeur("UV_PYTHON_INSTALL_BIN"), Some(OsString::from("0")));
            assert_eq!(valeur("UV_PYTHON_INSTALL_REGISTRY"), Some(OsString::from("0")));
            assert_eq!(valeur("PATH"), None, "le PATH du serveur, inchangé");
            assert_eq!(appel.dossier, banc.racine);
        }
        // Un second lancement reprend uv : aucun téléchargement (les sources n'existent pas).
        Environnement::new(banc.options(systeme, rien()))
            .assurer(false)
            .await
            .unwrap();
    }
}

/// Une réponse qui attend l'arrêt pour `sync`, après avoir prévenu `atteint`.
fn sync_attend(
    atteint: Arc<tokio::sync::Notify>,
) -> Arc<dyn Fn(Appel) -> futures_util::future::BoxFuture<'static, Result<Sortie, Probleme>> + Send + Sync> {
    Arc::new(move |appel: Appel| {
        let atteint = atteint.clone();
        async move {
            if etape(&appel) == "sync" {
                atteint.notify_one();
                appel.annulation.annulee().await;
                return Err(Probleme::new(Code::OperationAnnulee));
            }
            Ok(Sortie::default())
        }
        .boxed()
    })
}

#[tokio::test]
async fn la_preparation_est_partagee_dit_ou_elle_en_est_et_s_arrete() {
    let banc = Banc::new();
    let atteint = Arc::new(tokio::sync::Notify::new());
    let mut options = banc.options(ici(), rien());
    let compte = Arc::new(Mutex::new(0));
    let attend = sync_attend(atteint.clone());
    options.executeur = {
        let compte = compte.clone();
        Arc::new(move |appel| {
            *compte.lock().unwrap() += 1;
            attend(appel)
        })
    };
    let environnement = Environnement::new(options);
    uv_en_cache(&environnement);
    let premiere = environnement.assurer(false);
    let seconde = environnement.assurer(false);
    atteint.notified().await;
    assert_eq!(environnement.statut().state, EtatPreparation::Installing);
    assert!(environnement.statut().progress.contains("bibliothèques"));
    environnement.fermer().await;
    assert!(premiere.await.is_err());
    assert!(seconde.await.is_err());
    assert_eq!(*compte.lock().unwrap(), 2, "une seule préparation pour les deux");
    assert_ne!(environnement.statut().state, EtatPreparation::Ready);
    let refus = environnement.assurer(false).await.unwrap_err();
    assert_eq!(refus.code, Code::EnvironnementFerme);
}

#[tokio::test]
async fn une_preparation_interrompue_se_reprend() {
    let banc = Banc::new();
    let essais = Arc::new(Mutex::new(0));
    let environnement = banc.environnement({
        let essais = essais.clone();
        Arc::new(move |appel| {
            if etape(appel) == "sync" {
                let mut essais = essais.lock().unwrap();
                *essais += 1;
                if *essais == 1 {
                    return Err(Probleme::new(Code::PythonDit).avec("message", "Network interrupted"));
                }
            }
            Ok(Sortie::default())
        })
    });
    uv_en_cache(&environnement);
    let refus = environnement.assurer(false).await.unwrap_err();
    assert_eq!(refus.texte(), "Network interrupted");
    assert_eq!(environnement.statut().state, EtatPreparation::Error);
    assert_eq!(environnement.statut().error, "Network interrupted");
    environnement.assurer(false).await.unwrap();
    assert_eq!(environnement.statut().state, EtatPreparation::Ready);
    assert_eq!(*essais.lock().unwrap(), 2);
}

#[tokio::test]
async fn un_verrou_qui_ne_correspond_plus_ne_lance_pas_la_verification() {
    let banc = Banc::new();
    let environnement = banc.environnement(Arc::new(|appel| {
        if etape(appel) == "sync" {
            return Err(Probleme::new(Code::PythonDit)
                .avec("message", "The lockfile needs to be updated, but --locked was provided"));
        }
        Ok(Sortie::default())
    }));
    assert!(!environnement.existe().unwrap());
    uv_en_cache(&environnement);
    let refus = environnement.assurer(false).await.unwrap_err();
    assert!(refus.texte().contains("lockfile"));
    assert!(!banc.appels().iter().any(|appel| etape(appel) == "verification"));
    assert_eq!(environnement.statut().state, EtatPreparation::Error);
}

/// Un serveur local qui sert `corps` à toute demande.
async fn servir(corps: &'static [u8]) -> String {
    let ecoute = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let adresse = format!("http://{}", ecoute.local_addr().unwrap());
    tokio::spawn(async move {
        while let Ok((mut flux, _)) = ecoute.accept().await {
            tokio::spawn(async move {
                let mut lu = Vec::new();
                let mut tampon = [0u8; 2048];
                while !lu.windows(4).any(|fin| fin == b"\r\n\r\n") {
                    match flux.read(&mut tampon).await {
                        Ok(0) | Err(_) => return,
                        Ok(n) => lu.extend_from_slice(&tampon[..n]),
                    }
                }
                let tete = format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    corps.len()
                );
                let _ = flux.write_all(tete.as_bytes()).await;
                let _ = flux.write_all(corps).await;
                let _ = flux.shutdown().await;
            });
        }
    });
    adresse
}

#[tokio::test]
async fn une_archive_pas_verifiee_ne_s_execute_jamais() {
    let banc = Banc::new();
    let mut options = banc.options(ici(), rien());
    let adresse = servir(b"not the verified uv archive").await;
    options.sources = SourcesUv {
        publications: adresse.clone(),
        actifs: adresse,
    };
    let environnement = Environnement::new(options);
    let refus = environnement.assurer(false).await.unwrap_err();
    assert_eq!(refus.code, Code::InstallateurPythonEmpreinte);
    assert!(refus.texte().contains("empreinte"));
    assert!(banc.appels().is_empty(), "rien n'est lancé");
    assert_eq!(environnement.statut().state, EtatPreparation::Error);
    let reste: Vec<_> = std::fs::read_dir(environnement.dossier().join("tmp"))
        .unwrap()
        .collect();
    assert!(reste.is_empty(), "le téléchargement temporaire est retiré");
}

#[tokio::test]
async fn un_systeme_sans_preparation_et_un_uv_pas_sur_echouent_avant() {
    let banc = Banc::new();
    let mac = Environnement::new(banc.options(
        Systeme {
            os: Os::Mac,
            x64: false,
        },
        rien(),
    ));
    let refus = mac.assurer(false).await.unwrap_err();
    assert_eq!(refus.texte(), "La génération native nécessite Windows ou Linux x64.");
    assert!(banc.appels().is_empty());
    #[cfg(unix)]
    {
        let banc = Banc::new();
        let environnement = banc.environnement(rien());
        let binaire = uv_en_cache(&environnement);
        std::fs::hard_link(&binaire, banc.racine.join("autre-nom")).unwrap();
        let refus = environnement.assurer(false).await.unwrap_err();
        assert_eq!(refus.texte(), "Fichier de l’environnement Python non sûr.");
    }
}

#[tokio::test]
async fn une_commande_annulee_est_arretee_et_une_deja_annulee_ne_part_pas() {
    let (programme, arguments): (&str, &[&str]) = if cfg!(windows) {
        ("ping", &["-n", "300", "127.0.0.1"])
    } else {
        ("sleep", &["300"])
    };
    let annulation = Annulation::new();
    let appel = Appel {
        programme: programme.into(),
        arguments: arguments.iter().map(OsString::from).collect(),
        dossier: std::env::temp_dir(),
        variables: Vec::new(),
        annulation: annulation.clone(),
    };
    let debut = Instant::now();
    let tache = tokio::spawn(executer(appel.clone()));
    tokio::time::sleep(Duration::from_millis(300)).await;
    annulation.annuler();
    let refus = tache.await.unwrap().unwrap_err();
    assert_eq!(refus.code, Code::OperationAnnulee);
    assert!(debut.elapsed() < axolithe_essais::AU_PLUS);
    assert_eq!(executer(appel).await.unwrap_err().code, Code::OperationAnnulee);
}

#[tokio::test]
async fn une_commande_qui_echoue_dit_sa_sortie_d_erreur_ou_son_code() {
    let (programme, arguments): (&str, Vec<&str>) = if cfg!(windows) {
        ("cmd", vec!["/C", "echo Network interrupted 1>&2 & exit 3"])
    } else {
        ("sh", vec!["-c", "echo Network interrupted >&2; exit 3"])
    };
    let appel = |arguments: Vec<&str>| Appel {
        programme: programme.into(),
        arguments: arguments.into_iter().map(OsString::from).collect(),
        dossier: std::env::temp_dir(),
        variables: Vec::new(),
        annulation: Annulation::new(),
    };
    assert_eq!(
        executer(appel(arguments)).await.unwrap_err().texte(),
        "Network interrupted"
    );
    let muet = if cfg!(windows) {
        vec!["/C", "exit 3"]
    } else {
        vec!["-c", "exit 3"]
    };
    assert_eq!(
        executer(appel(muet)).await.unwrap_err().texte(),
        "Préparation Python interrompue (3)."
    );
}

/// Ce que le journal reçoit pendant un essai.
#[derive(Clone, Default)]
struct Journal(Arc<Mutex<String>>);

impl tracing::field::Visit for Journal {
    fn record_debug(&mut self, _: &tracing::field::Field, dit: &dyn std::fmt::Debug) {
        self.0.lock().unwrap().push_str(&format!("{dit:?}\n"));
    }
}

impl tracing::Subscriber for Journal {
    fn enabled(&self, infos: &tracing::Metadata<'_>) -> bool {
        *infos.level() == tracing::Level::ERROR
    }
    fn new_span(&self, _: &tracing::span::Attributes<'_>) -> tracing::span::Id {
        tracing::span::Id::from_u64(1)
    }
    fn record(&self, _: &tracing::span::Id, _: &tracing::span::Record<'_>) {}
    fn record_follows_from(&self, _: &tracing::span::Id, _: &tracing::span::Id) {}
    fn event(&self, evenement: &tracing::Event<'_>) {
        evenement.record(&mut self.clone());
    }
    fn enter(&self, _: &tracing::span::Id) {}
    fn exit(&self, _: &tracing::span::Id) {}
}

/// Une conversion ratée dit sa phrase sur la sortie d'erreur, et le détail sur l'autre : il reste au journal.
#[tokio::test]
async fn le_detail_d_une_commande_qui_echoue_reste_au_journal() {
    let journal = Journal::default();
    let _garde = tracing::subscriber::set_default(journal.clone());
    let (programme, arguments): (&str, [&str; 2]) = if cfg!(windows) {
        (
            "cmd",
            ["/C", "echo ValueError: tenseur 12& echo Fichier abime 1>&2 & exit 1"],
        )
    } else {
        (
            "sh",
            ["-c", "echo ValueError: tenseur 12; echo Fichier abime >&2; exit 1"],
        )
    };
    let appel = Appel {
        programme: programme.into(),
        arguments: arguments.iter().map(OsString::from).collect(),
        dossier: std::env::temp_dir(),
        variables: Vec::new(),
        annulation: Annulation::new(),
    };
    assert_eq!(executer(appel).await.unwrap_err().texte(), "Fichier abime");
    let dit = journal.0.lock().unwrap().clone();
    assert!(
        dit.contains("(code 1)") && dit.contains("ValueError: tenseur 12"),
        "{dit}"
    );
}

#[tokio::test]
async fn la_verification_est_faite_une_fois_puis_sautee_tant_que_rien_ne_change() {
    let banc = Banc::new();
    let inchange = "Resolved 72 packages in 0.77ms\nChecked 52 packages in 2ms\n";
    let dit = Arc::new(Mutex::new(inchange.to_owned()));
    let verification_ratee = Arc::new(Mutex::new(false));
    let hors_ligne = Arc::new(Mutex::new(false));
    let environnement = banc.environnement({
        let (dit, verification_ratee, hors_ligne) = (dit.clone(), verification_ratee.clone(), hors_ligne.clone());
        Arc::new(move |appel| match etape(appel) {
            "verification" if *verification_ratee.lock().unwrap() => {
                Err(Probleme::new(Code::PythonDit).avec("message", "DLL load failed while importing _C"))
            }
            "sync" if *hors_ligne.lock().unwrap() => {
                Err(Probleme::new(Code::PythonDit).avec("message", "Network interrupted"))
            }
            "sync" => Ok(Sortie {
                sortie: String::new(),
                erreurs: dit.lock().unwrap().clone(),
            }),
            _ => Ok(Sortie::default()),
        })
    });
    uv_en_cache(&environnement);
    let runner = banc.racine.join("runner");
    std::fs::create_dir_all(&runner).unwrap();
    std::fs::write(runner.join("uv.lock"), "version = 1\n").unwrap();
    std::fs::write(runner.join("pyproject.toml"), "[project]\n").unwrap();
    let verifications = |lecture: bool| {
        let environnement = environnement.clone();
        let banc_appels = banc.appels.clone();
        async move {
            banc_appels.lock().unwrap().clear();
            environnement.assurer(lecture).await.unwrap();
            banc_appels
                .lock()
                .unwrap()
                .iter()
                .filter(|appel| etape(appel) == "verification")
                .count()
        }
    };
    assert_eq!(verifications(true).await, 1, "jamais vérifié : vérifié");
    assert!(!environnement.en_confiance());
    assert_eq!(
        verifications(true).await,
        0,
        "passée, rien n'a changé, le moteur lit ses bibliothèques"
    );
    assert_eq!(
        banc.appels().iter().map(etape).collect::<Vec<_>>(),
        ["python", "sync"],
        "uv s'assure toujours des bibliothèques"
    );
    assert!(environnement.en_confiance());
    assert_eq!(
        verifications(false).await,
        1,
        "un moteur qui n'importe rien en démarrant : la vérification les lit"
    );
    assert!(!environnement.en_confiance());
    assert_eq!(verifications(true).await, 0);
    // D'autres bibliothèques demandées (une mise à jour de l'application).
    std::fs::write(runner.join("uv.lock"), "version = 2\n").unwrap();
    assert_eq!(verifications(true).await, 1);
    assert_eq!(verifications(true).await, 0);
    for mots in [
        "Resolved 72 packages in 1ms\nPrepared 1 package in 2s\nInstalled 1 package in 3s\n",
        "Resolved 72 packages in 1ms\n",
        "Resolved 72 packages in 0.77ms\nChecked 52 packages in 2ms\nwarning: something new\n",
        "",
    ] {
        mots.clone_into(&mut dit.lock().unwrap());
        assert_eq!(verifications(true).await, 1, "{mots:?}");
    }
    inchange.clone_into(&mut dit.lock().unwrap());
    assert_eq!(verifications(true).await, 0);
    // Le moteur n'a pas pu importer une bibliothèque : la confiance de ce démarrage est retirée.
    assert!(environnement.mefiance());
    assert!(!environnement.mefiance(), "plus rien à retirer");
    assert_eq!(verifications(true).await, 1);
    assert_eq!(verifications(true).await, 0);
    // Une vérification qui échoue ne laisse pas la marque de celle qui avait passé.
    *verification_ratee.lock().unwrap() = true;
    assert!(
        environnement
            .assurer(false)
            .await
            .unwrap_err()
            .texte()
            .contains("DLL load failed")
    );
    assert_eq!(environnement.statut().state, EtatPreparation::Error);
    *verification_ratee.lock().unwrap() = false;
    assert_eq!(verifications(true).await, 1);
    assert_eq!(verifications(true).await, 0);
    // Un démarrage qui échoue avant la réponse d'uv n'a rien sauté.
    *hors_ligne.lock().unwrap() = true;
    assert!(environnement.assurer(true).await.is_err());
    assert!(!environnement.en_confiance());
    banc.vider();
}

#[tokio::test]
async fn une_preparation_arretee_au_bout_de_son_heure_le_dit_en_francais() {
    let banc = Banc::new();
    let mut options = banc.options(ici(), rien());
    options.heure = Duration::from_millis(50);
    options.executeur = sync_attend(Arc::new(tokio::sync::Notify::new()));
    let environnement = Environnement::new(options);
    uv_en_cache(&environnement);
    let refus = environnement.assurer(false).await.unwrap_err();
    assert_eq!(refus.code, Code::EnvironnementHeureDepassee);
    let statut = environnement.statut();
    assert_eq!(statut.state, EtatPreparation::Error);
    assert!(
        statut
            .error
            .starts_with("La préparation de l’environnement Python a dépassé une heure")
    );
    assert!(statut.error.contains("Relancez-la avec « Vérifier l’environnement »"));
}

#[test]
fn un_environnement_d_avant_sert_tel_quel_s_il_est_le_bon() {
    let banc = Banc::new();
    let runner = banc.racine.join("runner");
    std::fs::create_dir_all(&runner).unwrap();
    std::fs::write(runner.join("uv.lock"), "version = 1\n").unwrap();
    std::fs::write(runner.join("pyproject.toml"), "[project]\n").unwrap();
    let ancien = banc.racine.join("ancien").join("data").join("runtime");
    let python = axolithe_engines::python::environnement::interprete(&ancien, ici().os);
    std::fs::create_dir_all(python.parent().unwrap()).unwrap();
    std::fs::write(&python, "").unwrap();
    std::fs::write(ancien.join("venv").join("pyvenv.cfg"), "home = ailleurs\n").unwrap();
    let neuf = banc.racine.join("donnees").join("runtime");
    let candidats = [neuf, ancien.clone()];
    assert_eq!(
        environnement_verifie(&candidats, &runner, ici().os),
        None,
        "jamais vérifié"
    );
    let empreinte = axolithe_engines::python::environnement::empreinte(&runner, &python).unwrap();
    std::fs::write(
        ancien.join("verified.json"),
        format!("{{\"fingerprint\":\"{empreinte}\"}}\n"),
    )
    .unwrap();
    let avant = std::fs::read(ancien.join("venv").join("pyvenv.cfg")).unwrap();
    assert_eq!(
        environnement_verifie(&candidats, &runner, ici().os),
        Some(ancien.clone())
    );
    assert_eq!(
        std::fs::read(ancien.join("venv").join("pyvenv.cfg")).unwrap(),
        avant,
        "rien n'y est écrit"
    );
    // D'autres bibliothèques demandées : il n'est plus le bon.
    std::fs::write(runner.join("uv.lock"), "version = 2\n").unwrap();
    assert_eq!(environnement_verifie(&candidats, &runner, ici().os), None);
}

/// Ce que disent uv et PyTorch dans leurs mots, dit à l'utilisateur dans les siens : que faire, et rien d'anglais.
#[tokio::test]
async fn les_pannes_de_l_ordinateur_sont_dites_avec_quoi_faire() {
    const HORS_LIGNE: &str = "error: Request failed after 3 retries\n  Caused by: Failed to download `torch==2.14.0+cu130`\n  Caused by: error sending request for url (https://download.pytorch.org/whl/cu130/torch.whl)\n  Caused by: client error (Connect)\n  Caused by: dns error: Hôte inconnu. (os error 11001)";
    const COUPE: &str = "error: Failed to download `torch==2.14.0+cu130`\n  Caused by: error decoding response body\n  Caused by: request or response body error\n  Caused by: operation timed out";
    const PLEIN: &str = "error: Failed to install: torch-2.14.0+cu130.whl\n  Caused by: failed to write to file `C:\\x\\torch_cuda.dll`: Espace insuffisant sur le disque. (os error 112)";
    const SANS_BIBLIOTHEQUE: &str = "Traceback (most recent call last):\n  File \"<string>\", line 1, in <module>\nOSError: [WinError 126] Le module spécifié est introuvable. Error loading \"C:\\x\\torch\\lib\\c10.dll\" or one of its dependencies.";
    for (quand, dit, code) in [
        ("python", HORS_LIGNE, Code::TelechargementCoupe),
        ("sync", HORS_LIGNE, Code::TelechargementCoupe),
        ("sync", COUPE, Code::TelechargementCoupe),
        ("sync", PLEIN, Code::DisquePlein),
        // Visual C++ est là (il est vérifié avant) : une autre bibliothèque manque, dite telle quelle.
        ("verification", SANS_BIBLIOTHEQUE, Code::PythonDit),
        // Ce qui n'est pas de l'ordinateur reste dit tel quel.
        ("sync", "error: The lockfile needs to be updated", Code::PythonDit),
        (
            "sync",
            "error: Failed to fetch: `https://x/y`\n  Caused by: HTTP status client error (404 Not Found)",
            Code::PythonDit,
        ),
    ] {
        let banc = Banc::new();
        let environnement = banc.environnement(Arc::new(move |appel| {
            if etape(appel) == quand {
                return Err(Probleme::new(Code::PythonDit).avec("message", dit));
            }
            Ok(Sortie::default())
        }));
        uv_en_cache(&environnement);
        let refus = environnement.assurer(false).await.unwrap_err();
        assert_eq!(refus.code, code, "{quand} : {}", refus.texte());
        if code != Code::PythonDit {
            let texte = refus.texte();
            assert!(!texte.contains("error") && !texte.contains('{'), "{texte}");
        }
    }
}

/// Un Visual C++ retiré : PyTorch ne s'ouvrirait pas. Il est demandé avant la vérification ; sans réseau pour le
/// prendre, c'est dit, et la préparation suivante reprend sans rien retélécharger.
#[cfg(windows)]
#[tokio::test]
async fn sans_visual_c_la_preparation_le_demande_avant_d_importer_pytorch() {
    let banc = Banc::new();
    let mut options = banc.options(ici(), rien());
    options.visual_cpp = visual_cpp(false, banc.racine.join("attente"));
    let environnement = Environnement::new(options);
    uv_en_cache(&environnement);
    let refus = environnement.assurer(false).await.unwrap_err();
    assert_eq!(
        refus.texte(),
        "Visual C++, dont le moteur a besoin, n’a pas pu être téléchargé. Vérifiez votre connexion, puis réessayez."
    );
    assert_eq!(environnement.statut().error, refus.texte());
    let etapes: Vec<&str> = banc.appels().iter().map(etape).collect();
    assert_eq!(etapes, ["python", "sync"]);
}

/// `uv sync` refusé un instant par Windows (« Access is denied ») : redemandé deux fois après une pause ; un troisième
/// refus est dit tel quel, comme toute autre erreur (celle d'un verrou, plus haut, n'est jamais redemandée).
#[tokio::test]
async fn un_refus_passager_de_windows_est_redemande_deux_fois() {
    const REFUSE: &str =
        "error: failed to remove file `venv\\Lib\\site-packages\\torch\\lib\\c10.dll`: Access is denied. (os error 5)";
    // Un antivirus qui lit le fichier : un autre refus, dit dans la langue de Windows.
    const TENU: &str = "error: failed to rename file `venv\\torch.dll`: Le processus ne peut pas accéder au fichier car ce fichier est utilisé par un autre processus. (os error 32)";
    for (dit, refus, reussit) in [
        (REFUSE, 1, true),
        (REFUSE, 2, true),
        (REFUSE, 3, false),
        (TENU, 2, true),
    ] {
        let banc = Banc::new();
        let restants = Arc::new(Mutex::new(refus));
        let mut options = banc.options(
            ici(),
            Arc::new(move |appel| {
                let mut restants = restants.lock().unwrap();
                if etape(appel) == "sync" && *restants > 0 {
                    *restants -= 1;
                    return Err(Probleme::new(Code::PythonDit).avec("message", dit));
                }
                Ok(Sortie::default())
            }),
        );
        options.pause_refus = Duration::from_millis(20);
        let environnement = Environnement::new(options);
        uv_en_cache(&environnement);
        let debut = Instant::now();
        let fait = environnement.assurer(false).await;
        let synchronisations = banc.appels().iter().filter(|appel| etape(appel) == "sync").count();
        assert_eq!(synchronisations, refus.min(2) + 1);
        if reussit {
            fait.unwrap();
            assert!(debut.elapsed() >= Duration::from_millis(20) * refus as u32);
        } else {
            assert!(fait.unwrap_err().texte().contains("Access is denied"));
            assert_eq!(environnement.statut().state, EtatPreparation::Error);
        }
    }
}
