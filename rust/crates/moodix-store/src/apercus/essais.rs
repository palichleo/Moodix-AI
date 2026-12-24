use super::vue::{Etat, Gardee, Vue};
use super::*;

const ICI: &str = "11111111-1111-4111-8111-111111111111";
const LA: &str = "22222222-2222-4222-8222-222222222222";
const BUREAU: Ecran = Ecran {
    largeur: 1280,
    hauteur: 800,
};

struct Monde {
    temp: tempfile::TempDir,
}

impl Monde {
    fn new() -> Monde {
        Monde {
            temp: tempfile::tempdir().unwrap(),
        }
    }
    fn historique(&self) -> PathBuf {
        self.temp.path().join("history")
    }
    fn fichier(&self) -> PathBuf {
        self.temp.path().join("projet").join("accueil.html")
    }
    fn ecrire(&self, contenu: &str) {
        fs::create_dir_all(self.fichier().parent().unwrap()).unwrap();
        fs::write(self.fichier(), contenu).unwrap();
    }
    fn montrer(&self) -> Version {
        let octets = fs::read(self.fichier()).unwrap();
        garder(
            &self.historique(),
            ICI,
            &self.fichier(),
            &octets,
            &self.voisins(),
            BUREAU,
            Origine::Montree,
        )
        .unwrap()
    }
    /// Pose un voisin à côté du fichier : `montrer` le garde avec lui.
    fn poser(&self, nom: &str, contenu: &str) {
        let place = self.fichier().parent().unwrap().join(nom);
        fs::create_dir_all(place.parent().unwrap()).unwrap();
        fs::write(place, contenu).unwrap();
    }
    fn posee(&self, nom: &str) -> String {
        fs::read_to_string(self.fichier().parent().unwrap().join(nom)).unwrap()
    }
    fn voisins(&self) -> Vec<(String, Vec<u8>)> {
        ["css/style.css", "app.js"]
            .into_iter()
            .filter_map(|nom| Some((nom.to_owned(), fs::read(self.fichier().parent()?.join(nom)).ok()?)))
            .collect()
    }
    fn lue(&self, numero: u32) -> String {
        String::from_utf8(contenu(&self.historique(), ICI, numero).unwrap()).unwrap()
    }
}

#[test]
fn chaque_etat_du_fichier_est_garde_une_fois_et_ne_change_plus() {
    let monde = Monde::new();
    monde.ecrire("<p>un</p>");
    let un = monde.montrer();
    assert_eq!((un.numero, un.version, un.nom.as_str()), (1, 1, "accueil.html"));
    // Montrée de nouveau sans changement : la même.
    assert_eq!(monde.montrer(), un);
    monde.ecrire("<p>deux</p>");
    assert_eq!(monde.montrer().version, 2);
    // Un autre fichier a ses versions à lui ; le numéro, lui, suit dans la conversation.
    let autre = monde.temp.path().join("projet").join("panier.html");
    let trois = garder(
        &monde.historique(),
        ICI,
        &autre,
        b"<p>panier</p>",
        &[],
        BUREAU,
        Origine::Montree,
    )
    .unwrap();
    assert_eq!((trois.numero, trois.version), (3, 1));
    // Le fichier supprimé, tout se relit.
    fs::remove_dir_all(monde.fichier().parent().unwrap()).unwrap();
    assert_eq!(
        [monde.lue(1), monde.lue(2), monde.lue(3)],
        ["<p>un</p>", "<p>deux</p>", "<p>panier</p>"]
    );
    let numeros: Vec<u32> = liste(&monde.historique(), ICI)
        .unwrap()
        .iter()
        .map(|v| v.numero)
        .collect();
    assert_eq!(numeros, [1, 2, 3]);
}

#[test]
fn une_copie_laissee_sans_sa_fiche_n_est_jamais_reecrite() {
    let monde = Monde::new();
    monde.ecrire("<p>un</p>");
    monde.montrer();
    let orpheline = monde.historique().join(ICI).join(DOSSIER).join("2.html");
    fs::write(&orpheline, "coupée").unwrap();
    monde.ecrire("<p>deux</p>");
    assert_eq!(monde.montrer().numero, 3);
    assert_eq!(fs::read_to_string(orpheline).unwrap(), "coupée");
}

#[test]
fn elles_partent_avec_la_conversation_et_suivent_la_copie_de_son_dossier() {
    let monde = Monde::new();
    monde.ecrire("<p>un</p>");
    monde.montrer();
    let historique = monde.historique();
    let copie = historique.join(LA).join(DOSSIER);
    fs::create_dir_all(&copie).unwrap();
    for entree in fs::read_dir(historique.join(ICI).join(DOSSIER)).unwrap().flatten() {
        fs::copy(entree.path(), copie.join(entree.file_name())).unwrap();
    }
    conversations::effacer_dossier(&historique, ICI);
    assert_eq!(liste(&historique, ICI).unwrap(), []);
    assert_eq!(
        contenu(&historique, ICI, 1).unwrap_err().code,
        Code::ApercuVersionIntrouvable
    );
    assert_eq!(contenu(&historique, LA, 1).unwrap(), b"<p>un</p>");
    assert_eq!(liste(&historique, LA).unwrap().len(), 1);
}

#[test]
fn revenir_a_une_version_ne_perd_rien() {
    let monde = Monde::new();
    let historique = monde.historique();
    monde.ecrire("<p>un</p>");
    monde.montrer();
    monde.ecrire("<p>deux</p>");
    monde.montrer();
    assert_eq!(actuelles(&liste(&historique, ICI).unwrap()), [2]);
    // Ce que le fichier contient est déjà une version : rien de plus à garder.
    let (voulue, remplacee) = revenir(&historique, ICI, 1).unwrap();
    assert_eq!((voulue.numero, remplacee), (1, None));
    assert_eq!(fs::read_to_string(monde.fichier()).unwrap(), "<p>un</p>");
    assert_eq!(actuelles(&liste(&historique, ICI).unwrap()), [1]);
    // Changé hors de Moodix : son état devient une version avant d'être remplacé.
    monde.ecrire("<p>à la main</p>");
    assert!(actuelles(&liste(&historique, ICI).unwrap()).is_empty());
    let gardee = revenir(&historique, ICI, 2).unwrap().1.unwrap();
    assert_eq!(
        (gardee.numero, gardee.version, gardee.origine),
        (3, 3, Origine::Remplacee)
    );
    assert_eq!(monde.lue(3), "<p>à la main</p>");
    assert_eq!(fs::read_to_string(monde.fichier()).unwrap(), "<p>deux</p>");
    // Déjà là : rien n'est réécrit. Supprimé avec son dossier : il revient.
    assert_eq!(revenir(&historique, ICI, 2).unwrap().1, None);
    fs::remove_dir_all(monde.fichier().parent().unwrap()).unwrap();
    revenir(&historique, ICI, 3).unwrap();
    assert_eq!(fs::read_to_string(monde.fichier()).unwrap(), "<p>à la main</p>");
    // Trop gros pour être gardé : il n'est pas remplacé.
    monde.ecrire(&"x".repeat(FICHIER_MAX + 1));
    assert_eq!(revenir(&historique, ICI, 1).unwrap_err().code, Code::ApercuNonReecrit);
    assert_eq!(fs::metadata(monde.fichier()).unwrap().len(), FICHIER_MAX as u64 + 1);
}

#[test]
fn les_voisins_sont_gardes_avec_elle_et_reviennent_avec_elle() {
    let monde = Monde::new();
    let historique = monde.historique();
    let la = || actuelles(&liste(&historique, ICI).unwrap());
    monde.ecrire("<p>un</p>");
    monde.poser("css/style.css", "p{color:red}");
    monde.poser("app.js", "1");
    let un = monde.montrer();
    assert_eq!(voisin(&historique, ICI, &un, "app.js").unwrap(), b"1");
    assert_eq!(voisin(&historique, ICI, &un, "autre.js"), None);
    // La feuille de style change seule : une version de plus. Le script, pareil, n'est gardé qu'une fois.
    monde.poser("css/style.css", "p{color:blue}");
    assert!(la().is_empty());
    let deux = monde.montrer();
    assert_eq!((deux.version, la()), (2, vec![2]));
    assert_eq!(monde.montrer(), deux);
    let gardes = historique.join(ICI).join(DOSSIER);
    let voisins = || {
        let entrees = fs::read_dir(&gardes).unwrap().flatten();
        entrees
            .filter(|une| une.path().extension().is_some_and(|la| la == "voisin"))
            .count()
    };
    assert_eq!(voisins(), 3);
    // Revenir remet tout ; ce qui a changé hors de Moodix, même un seul voisin, est d'abord en sûreté.
    assert_eq!(revenir(&historique, ICI, 1).unwrap().1, None);
    assert_eq!((monde.posee("css/style.css").as_str(), la()), ("p{color:red}", vec![1]));
    monde.poser("app.js", "à la main");
    let gardee = revenir(&historique, ICI, 2).unwrap().1.unwrap();
    assert_eq!((gardee.version, monde.posee("app.js").as_str()), (3, "1"));
    assert_eq!(monde.posee("css/style.css"), "p{color:blue}");
    revenir(&historique, ICI, 3).unwrap();
    assert_eq!((monde.posee("app.js").as_str(), la()), ("à la main", vec![3]));
    // Le dossier effacé, tout revient.
    fs::remove_dir_all(monde.fichier().parent().unwrap()).unwrap();
    revenir(&historique, ICI, 1).unwrap();
    assert_eq!((monde.posee("app.js").as_str(), la()), ("1", vec![1]));
}

#[test]
fn une_fiche_ne_fait_ecrire_aucun_voisin_hors_du_dossier() {
    let monde = Monde::new();
    monde.ecrire("<p>un</p>");
    monde.poser("app.js", "1");
    monde.montrer();
    let fiche = monde.historique().join(ICI).join(DOSSIER).join("1.json");
    for mauvais in ["../app.js", "C:/app.js", "a/../../app.js", ".git/app.js", ""] {
        let mut lue: Value = serde_json::from_slice(&fs::read(&fiche).unwrap()).unwrap();
        lue["voisins"] = json!({ mauvais: "00" });
        fs::write(&fiche, lue.to_string()).unwrap();
        assert!(
            une(&monde.historique(), ICI, 1).unwrap().voisins.is_empty(),
            "{mauvais}"
        );
    }
    // Un sous-dossier devenu un lien vers ailleurs n'est pas suivi.
    let (ailleurs, site) = (
        monde.temp.path().join("ailleurs"),
        monde.fichier().parent().unwrap().to_owned(),
    );
    fs::create_dir_all(&ailleurs).unwrap();
    monde.poser("css/style.css", "p{}");
    monde.ecrire("<p>deux</p>");
    let deux = monde.montrer();
    fs::remove_dir_all(site.join("css")).unwrap();
    #[cfg(windows)]
    std::process::Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .args([&site.join("css"), &ailleurs])
        .output()
        .unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&ailleurs, site.join("css")).unwrap();
    assert!(site.join("css").is_dir());
    assert_eq!(
        revenir(&monde.historique(), ICI, deux.numero).unwrap_err().code,
        Code::ApercuNonReecrit
    );
    assert_eq!(fs::read_dir(&ailleurs).unwrap().count(), 0);
}

#[test]
fn deux_fichiers_du_meme_nom_se_disent_par_leur_chemin() {
    let monde = Monde::new();
    let garde =
        |chemin: &Path| garder(&monde.historique(), ICI, chemin, b"<p>", &[], BUREAU, Origine::Montree).unwrap();
    let un = garde(Path::new("/site/index.html"));
    garde(Path::new("/site/prix.html"));
    let dit = |version: &Version| nom_dit(&liste(&monde.historique(), ICI).unwrap(), version);
    assert_eq!(dit(&un), "index.html");
    let deux = garde(Path::new("/blog/index.html"));
    assert_eq!([dit(&un), dit(&deux)], ["/site/index.html", "/blog/index.html"]);
}

#[test]
fn aucune_adresse_ne_sort_du_dossier_de_la_conversation() {
    let monde = Monde::new();
    monde.ecrire("<p>un</p>");
    monde.montrer();
    for conversation in ["..", "../..", "", "a/b", &format!("{ICI}/..")] {
        assert_eq!(
            contenu(&monde.historique(), conversation, 1).unwrap_err().code,
            Code::ConversationIdInvalide,
            "{conversation}"
        );
    }
}

#[test]
fn l_image_d_une_version_est_un_png_garde_une_fois() {
    let monde = Monde::new();
    monde.ecrire("<p>un</p>");
    monde.montrer();
    let historique = monde.historique();
    let adresse = |octets: &[u8]| {
        let image = base64::engine::general_purpose::STANDARD.encode(octets);
        format!("data:image/png;base64,{image}")
    };
    let png = b"\x89PNG\r\n\x1a\nun";
    for fausse in [&adresse(b"<svg>"), "data:image/png;base64,é", "data:text/html,<p>", ""] {
        assert!(garder_l_image(&historique, ICI, 1, BUREAU, fausse).is_err());
    }
    assert!(garder_l_image(&historique, ICI, 9, BUREAU, &adresse(png)).is_err());
    assert!(image(&historique, ICI, 1, BUREAU).is_err());
    let chemin = garder_l_image(&historique, ICI, 1, BUREAU, &adresse(png)).unwrap();
    garder_l_image(&historique, ICI, 1, BUREAU, &adresse(b"\x89PNG\r\n\x1a\ndeux")).unwrap();
    assert_eq!(fs::read(&chemin).unwrap(), png);
    assert_eq!(image(&historique, ICI, 1, BUREAU).unwrap(), chemin);
    assert_eq!(images(&historique, ICI).unwrap(), [(1, BUREAU)]);
    assert_eq!(Ecran::lu("1280x800"), Some(BUREAU));
}

#[test]
fn ce_que_l_etape_garde_se_relit() {
    let vue = Vue {
        etat: Etat::Regardee,
        nom: " accueil.html ".into(),
        version: Some(Gardee {
            numero: 3,
            version: 2,
            largeur: 1280,
            hauteur: 800,
        }),
        defauts: Some(4),
        erreur: Some(String::new()),
    }
    .tenue();
    let garde = json!({"etat": "regardee", "nom": "accueil.html", "numero": 3, "version": 2, "largeur": 1280, "hauteur": 800, "defauts": 4});
    assert_eq!(vue.json(), garde);
    assert_eq!(Vue::lire(&garde), Some(vue));
    let ratee = json!({"etat": "erreur", "nom": "x.html", "erreur": "File not found: x.html"});
    assert_eq!(Vue::lire(&ratee).unwrap().json(), ratee);
    // Montrée sans version, ou d'un état inconnu : ce n'en est pas une.
    assert_eq!(Vue::lire(&json!({"etat": "affichee", "nom": "x.html"})), None);
    assert_eq!(Vue::lire(&json!({"etat": "autre", "nom": "x.html"})), None);
}
