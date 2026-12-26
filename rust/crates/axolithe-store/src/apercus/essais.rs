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
    // Changé hors d'Axolithe : son état devient une version avant d'être remplacé.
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
    // Revenir remet tout ; ce qui a changé hors d'Axolithe, même un seul voisin, est d'abord en sûreté.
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

/// Une maquette d'environ 40 Ko : son style, puis des cartes.
fn maquette(retouche: usize) -> String {
    let mut page = String::from("<!doctype html>\r\n<html lang=\"fr\"><head><meta charset=\"utf-8\"><style>\r\n");
    for regle in 0..60 {
        // Une couleur change à chaque retouche, en haut de la page.
        let couleur = if regle == 7 { retouche * 17 } else { regle * 31 };
        page += &format!(".carte-{regle} {{ color: #{couleur:06x}; padding: {regle}px; border-radius: 8px }}\r\n");
    }
    page += "</style></head><body>\r\n";
    for carte in 0..232 {
        // Un titre change au milieu, et un bloc de plus arrive à chaque retouche.
        let titre = if carte == 80 {
            format!("Retouche {retouche} : été")
        } else {
            format!("Carte {carte}")
        };
        page += &format!(
            "<section class=\"carte-{}\"><h2>{titre}</h2><p>Le contenu de la carte numéro {carte}, avec son texte et son bouton.</p><button>Voir</button></section>\r\n",
            carte % 60
        );
        if carte < retouche {
            page += &format!("<aside>Ajout {carte}</aside>\r\n");
        }
    }
    page + "</body></html>\r\n"
}

/// Une image embarquée, sans motif : `longueur` caractères de base 64.
fn image_embarquee(graine: u64, longueur: usize) -> String {
    let mut etat = graine;
    (0..longueur)
        .map(|_| {
            etat = etat.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
            char::from(b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"[(etat >> 58) as usize])
        })
        .collect()
}

/// Les octets que prennent les copies des versions (entières et écarts).
fn poids_des_copies(monde: &Monde) -> u64 {
    fs::read_dir(monde.historique().join(ICI).join(DOSSIER))
        .unwrap()
        .flatten()
        .filter(|entree| {
            let extension = entree.path().extension().map(|e| e.to_string_lossy().into_owned());
            matches!(extension.as_deref(), Some("html" | "ecart"))
        })
        .map(|entree| entree.metadata().unwrap().len())
        .sum()
}

/// Vingt retouches : chaque version se rend à l'octet près, et une seule copie entière reste.
fn vingt_retouches(page: impl Fn(usize) -> String, nom: &str) {
    let monde = Monde::new();
    let mut entieres = 0;
    for retouche in 0..=20 {
        monde.ecrire(&page(retouche));
        assert_eq!(monde.montrer().version as usize, retouche + 1);
        entieres += page(retouche).len() as u64;
    }
    for retouche in 0..=20 {
        assert_eq!(
            monde.lue(retouche as u32 + 1),
            page(retouche),
            "version {}",
            retouche + 1
        );
    }
    let gardes = poids_des_copies(&monde);
    println!("{nom} : {entieres} octets en copies entières, {gardes} gardés");
    assert!(gardes < page(0).len() as u64 * 3 / 2, "{gardes}");
    // La première, puis des écarts faits d'elle.
    let gardes = monde.historique().join(ICI).join(DOSSIER);
    assert!(gardes.join("1.html").is_file() && gardes.join("21.ecart").is_file() && !gardes.join("21.html").exists());
}

#[test]
fn une_version_ne_garde_que_ce_qui_la_distingue() {
    vingt_retouches(maquette, "40 Ko retouchée vingt fois");
    let images: Vec<String> = (0..5).map(|rang| image_embarquee(rang, 1_000_000)).collect();
    let illustree = |retouche: usize| {
        let mut page = maquette(retouche);
        for (rang, image) in images.iter().enumerate() {
            page += &format!("<img alt=\"{rang} {retouche}\" src=\"data:image/png;base64,{image}\">\r\n");
        }
        page
    };
    vingt_retouches(illustree, "5 Mo avec des images, retouchée vingt fois");
}

#[test]
fn une_maquette_refaite_repart_d_une_copie_entiere() {
    let monde = Monde::new();
    let gardes = monde.historique().join(ICI).join(DOSSIER);
    let refaite = image_embarquee(9, 30_000);
    let pages = [
        maquette(0),
        maquette(1),
        refaite.clone(),
        format!("{refaite}<p>retouche</p>"),
        maquette(2),
    ];
    for page in &pages {
        monde.ecrire(page);
        monde.montrer();
    }
    for (rang, page) in pages.iter().enumerate() {
        assert_eq!(monde.lue(rang as u32 + 1), *page);
    }
    // La quatrième part de la troisième, entière ; la cinquième aussi ne trouve rien à en tirer : entière.
    let formes: Vec<bool> = (1..=5).map(|n| gardes.join(format!("{n}.html")).is_file()).collect();
    assert_eq!(formes, [true, false, true, false, true]);
    assert!(fs::read(gardes.join("4.ecart")).unwrap().starts_with(b"3\n"));
    // Une toute petite n'a rien à gagner : entière.
    monde.ecrire("<p>un</p>");
    monde.montrer();
    assert!(gardes.join("6.html").is_file());
}

#[test]
fn les_copies_d_avant_se_relisent_et_servent_de_base() {
    let monde = Monde::new();
    let gardes = monde.historique().join(ICI).join(DOSSIER);
    monde.ecrire(&maquette(0));
    monde.montrer();
    // Comme une version d'avant : une copie entière de chaque, sans écart.
    monde.ecrire(&maquette(1));
    monde.montrer();
    fs::remove_file(gardes.join("2.ecart")).unwrap();
    fs::write(gardes.join("2.html"), maquette(1)).unwrap();
    assert_eq!([monde.lue(1), monde.lue(2)], [maquette(0), maquette(1)]);
    monde.ecrire(&maquette(2));
    monde.montrer();
    assert!(fs::read(gardes.join("3.ecart")).unwrap().starts_with(b"2\n"));
    assert_eq!(monde.lue(3), maquette(2));
}

#[test]
fn une_version_abimee_n_en_entraine_pas_d_autres() {
    let monde = Monde::new();
    let historique = monde.historique();
    let gardes = historique.join(ICI).join(DOSSIER);
    for retouche in 0..4 {
        monde.ecrire(&maquette(retouche));
        monde.montrer();
    }
    let illisible = |numero: u32| contenu(&historique, ICI, numero).is_err();
    // Un écart abîmé : lui seul est perdu, et jamais rendu autre qu'il était.
    let mut abime = fs::read(gardes.join("2.ecart")).unwrap();
    let dernier = abime.len() - 1;
    abime[dernier] ^= 1;
    fs::write(gardes.join("2.ecart"), abime).unwrap();
    assert_eq!([1, 2, 3, 4].map(illisible), [false, true, false, false]);
    // La copie entière abîmée emporte ses écarts, et la suivante repart entière.
    fs::write(gardes.join("1.html"), "abîmée").unwrap();
    assert_eq!([3, 4].map(illisible), [true, true]);
    monde.ecrire(&maquette(4));
    monde.montrer();
    assert!(gardes.join("5.html").is_file());
    assert_eq!(monde.lue(5), maquette(4));
    // Ce que le fichier contient n'est plus relisible : il est gardé de nouveau, et avant d'être remplacé.
    monde.ecrire(&maquette(3));
    assert_eq!(monde.montrer().numero, 6);
    fs::write(gardes.join("6.ecart"), "abîmé").unwrap();
    let remplacee = revenir(&historique, ICI, 5).unwrap().1.unwrap();
    assert_eq!(monde.lue(remplacee.numero), maquette(3));
}

#[test]
fn un_ecart_laisse_sans_sa_fiche_n_est_jamais_reecrit() {
    let monde = Monde::new();
    monde.ecrire(&maquette(0));
    monde.montrer();
    let orphelin = monde.historique().join(ICI).join(DOSSIER).join("2.ecart");
    fs::write(&orphelin, "coupé").unwrap();
    // Écrite en écart comme en entier, la suivante prend le numéro d'après.
    monde.ecrire(&maquette(1));
    assert_eq!(monde.montrer().numero, 3);
    monde.ecrire("<p>tout autre</p>");
    assert_eq!(monde.montrer().numero, 4);
    assert_eq!(fs::read_to_string(orphelin).unwrap(), "coupé");
}

/// La réponse qui avait fait la copie entière n'est plus là : ce que l'utilisateur avait retouché depuis reste, entier.
#[test]
fn une_version_qui_reste_survit_a_celle_dont_elle_partait() {
    let monde = Monde::new();
    let gardes = monde.historique().join(ICI).join(DOSSIER);
    let la = |nom: &str| gardes.join(nom).exists();
    monde.ecrire(&maquette(0));
    monde.montrer();
    let a_la_main = maquette(1);
    let garder_a_la_main = |contenu: &str| {
        garder(
            &monde.historique(),
            ICI,
            &monde.fichier(),
            contenu.as_bytes(),
            &[],
            BUREAU,
            Origine::Remplacee,
        )
        .unwrap()
    };
    assert_eq!(garder_a_la_main(&a_la_main).numero, 2);
    assert!(la("1.html") && la("2.ecart"));
    assert!(oublier(&monde.historique(), ICI, &|_| true).unwrap());
    assert!(!la("1.html") && !la("1.json") && la("2.html") && !la("2.ecart"));
    assert_eq!(monde.lue(2), a_la_main);
    // La suivante part d'elle, et s'en va dans la forme où elle est gardée.
    monde.ecrire(&maquette(2));
    monde.montrer();
    assert!(la("3.ecart"));
    assert!(oublier(&monde.historique(), ICI, &|_| true).unwrap());
    assert!(!la("3.ecart") && !la("3.json"));
    assert_eq!(monde.lue(2), a_la_main);
}
