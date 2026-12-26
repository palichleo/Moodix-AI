use std::fs;
use std::path::Path;
use std::sync::Mutex;
use std::time::Instant;

use axolithe_core::Annulation;
use axolithe_outils::{Accord, Boite, Contexte, Demande, Limites, Options, Workspace, outils_d_agent};
use futures_util::future::BoxFuture;

use super::*;

const ICI: &str = "11111111-1111-4111-8111-111111111111";
const LA: &str = "22222222-2222-4222-8222-222222222222";

struct Oui;

impl Accord for Oui {
    fn demander<'a>(&'a self, _: &'a Demande) -> BoxFuture<'a, bool> {
        Box::pin(async { true })
    }
}

/// Un Workspace, l'historique à côté, et les réponses de l'agent jouées avec les vrais outils.
struct Monde {
    temp: tempfile::TempDir,
    boite: Boite,
    appels: Mutex<usize>,
}

impl Monde {
    fn new(fichiers: &[(&str, &str)]) -> Monde {
        let temp = tempfile::tempdir().unwrap();
        let racine = temp.path().join("travail");
        fs::create_dir(&racine).unwrap();
        for (nom, contenu) in fichiers {
            let fichier = racine.join(nom);
            fs::create_dir_all(fichier.parent().unwrap()).unwrap();
            fs::write(fichier, contenu).unwrap();
        }
        let boite = outils_d_agent(Options {
            creation: false,
            workspace: Workspace::dossier(&racine).unwrap(),
            limites: Limites {
                octets: 50 * 1024,
                dossier: None,
            },
            images: None,
            interprete: None,
            web: None,
            recherche: None,
        });
        Monde {
            temp,
            boite,
            appels: Mutex::default(),
        }
    }

    fn a(&self, nom: &str) -> PathBuf {
        self.boite.workspace.depart().join(nom)
    }

    fn lire(&self, nom: &str) -> Option<String> {
        fs::read_to_string(self.a(nom)).ok()
    }

    /// Un autre programme écrit, un instant après ce qui y était : deux écritures dans le même battement de l'horloge du système
    /// porteraient la même date.
    fn mettre(&self, nom: &str, contenu: &str) {
        let avant = fs::metadata(self.a(nom)).and_then(|infos| infos.modified());
        fs::write(self.a(nom), contenu).unwrap();
        if let Ok(avant) = avant {
            let fichier = fs::File::options().write(true).open(self.a(nom)).unwrap();
            fichier
                .set_modified(avant + std::time::Duration::from_millis(20))
                .unwrap();
        }
    }

    fn historique(&self) -> PathBuf {
        self.temp.path().join("history")
    }

    fn carnet(&self) -> Carnet {
        Carnet::de(&self.historique(), ICI).unwrap()
    }

    /// Tout ce que le Workspace contient, dossiers compris.
    fn tout(&self) -> Vec<(String, String)> {
        fn descendre(racine: &Path, ici: &Path, tout: &mut Vec<(String, String)>) {
            for entree in fs::read_dir(ici).unwrap() {
                let chemin = entree.unwrap().path();
                let nom = chemin
                    .strip_prefix(racine)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/");
                if chemin.is_dir() {
                    tout.push((format!("{nom}/"), String::new()));
                    descendre(racine, &chemin, tout);
                } else {
                    tout.push((nom, fs::read_to_string(&chemin).unwrap()));
                }
            }
        }
        let mut tout = Vec::new();
        let racine = self.boite.workspace.depart();
        descendre(racine, racine, &mut tout);
        tout.sort();
        tout
    }

    /// La réponse `reponse` fait un appel ; son identifiant.
    async fn faire(&self, reponse: &str, outil: &str, arguments: Value) -> String {
        self.faire_dans(ICI, reponse, outil, arguments).await
    }

    async fn faire_dans(&self, conversation: &str, reponse: &str, outil: &str, arguments: Value) -> String {
        let appel = {
            let mut appels = self.appels.lock().unwrap();
            *appels += 1;
            format!("call_{appels}")
        };
        let auteur = Auteur {
            reponse: reponse.into(),
            appel: appel.clone(),
            sous_agent: None,
        };
        let annulation = Annulation::new();
        let contexte = Contexte {
            accord: &Oui,
            annulation: &annulation,
            lanceur: None,
            messager: None,
            ecoute: None,
            temoin: TemoinDuTour::de(&self.historique(), conversation, auteur),
        };
        let sortie = self
            .boite
            .appeler(outil, &arguments.to_string(), &contexte)
            .await
            .unwrap();
        assert!(!sortie.echoue, "{}", sortie.rendu.texte());
        appel
    }

    /// Un fichier déjà là est relu d'abord : changé par une commande, il ne s'écrirait pas sans cela.
    async fn ecrire(&self, reponse: &str, nom: &str, contenu: &str) -> String {
        if self.lire(nom).is_some_and(|contenu| contenu.len() < 1_000_000) {
            self.faire(reponse, "read", json!({"path": nom})).await;
        }
        self.faire(reponse, "write", json!({"path": nom, "content": contenu}))
            .await
    }

    async fn deplacer(&self, reponse: &str, paires: &[(&str, &str)]) -> String {
        let moves: Vec<Value> = paires
            .iter()
            .map(|(de, vers)| json!({"from": de, "to": vers}))
            .collect();
        self.faire(reponse, "move", json!({ "moves": moves })).await
    }

    /// Prévu, puis fait : la prévision ne touche à rien, et ce qui se fait est ce qu'elle disait.
    fn appliquer(&self, reponse: &str, sens: Sens) -> Remise {
        let avant = self.tout();
        let prevue = prevoir(&self.carnet(), reponse, sens).unwrap().unwrap();
        assert_eq!(self.tout(), avant);
        let faite = appliquer(&self.carnet(), reponse, sens).unwrap().unwrap();
        assert_eq!(prevue, faite, "la prévision, puis ce qui s'est fait");
        faite
    }

    /// Une commande de la réponse, qui fait `geste`.
    fn commande(&self, reponse: &str, geste: impl FnOnce(&Monde)) {
        let auteur = Auteur {
            reponse: reponse.into(),
            appel: "call_commande".into(),
            sous_agent: None,
        };
        let finie = TemoinDuTour::de(&self.historique(), ICI, auteur).unwrap().commande();
        geste(self);
        finie();
    }

    /// Remet, ou rétablit, et rend ce qui n'a pas bougé : `(nom, raison)`.
    fn laisses(&self, reponse: &str, sens: Sens) -> (usize, Vec<(String, String)>) {
        let dit = self.appliquer(reponse, sens).json();
        let laisses = dit["laisses"].as_array().unwrap().iter();
        (
            usize::try_from(dit["revenus"].as_u64().unwrap()).unwrap(),
            laisses
                .map(|laisse| {
                    let dit = |cle: &str| laisse[cle].as_str().unwrap().to_string();
                    (dit("nom"), dit("raison"))
                })
                .collect(),
        )
    }

    fn vue(&self) -> Vec<Value> {
        vue(&self.carnet(), false).unwrap()["reponses"]
            .as_array()
            .unwrap()
            .clone()
    }
}

fn laisse(nom: &str, raison: &str) -> (String, String) {
    (nom.into(), raison.into())
}

#[tokio::test]
async fn deux_reponses_sur_le_meme_fichier_se_remettent_de_la_derniere_a_la_premiere() {
    let monde = Monde::new(&[("a.txt", "zéro")]);
    monde.ecrire("un", "a.txt", "un").await;
    monde.ecrire("un", "seul.txt", "à la première").await;
    monde.ecrire("deux", "a.txt", "deux").await;
    // La première seule : ce que la seconde a repris ne bouge pas, et la raison la nomme.
    let remise = monde.appliquer("un", Sens::Remettre).json();
    assert_eq!(remise["revenus"], 1);
    assert_eq!(remise["laisses"][0]["raison"], "reponse-suivante");
    assert_eq!(remise["laisses"][0]["reponse"], "deux");
    assert_eq!(
        (monde.lire("a.txt").as_deref(), monde.lire("seul.txt")),
        (Some("deux"), None)
    );
    // Dans l'ordre : la dernière, puis ce qui restait de la première.
    assert_eq!(monde.laisses("deux", Sens::Remettre), (1, vec![]));
    assert_eq!(monde.lire("a.txt").as_deref(), Some("un"));
    assert_eq!(monde.laisses("un", Sens::Remettre), (1, vec![]));
    assert_eq!(monde.tout(), [("a.txt".to_string(), "zéro".to_string())]);
    // Et retour, autant de fois qu'on veut.
    for _ in 0..3 {
        assert_eq!(monde.laisses("un", Sens::Retablir), (2, vec![]));
        assert_eq!(monde.laisses("deux", Sens::Retablir), (1, vec![]));
        assert_eq!(monde.lire("a.txt").as_deref(), Some("deux"));
        assert_eq!(monde.laisses("deux", Sens::Remettre), (1, vec![]));
        assert_eq!(monde.laisses("un", Sens::Remettre), (2, vec![]));
        assert_eq!(monde.lire("a.txt").as_deref(), Some("zéro"));
    }
    // Remise deux fois : il n'y a plus rien à faire.
    assert_eq!(monde.laisses("un", Sens::Remettre), (0, vec![]));
    assert_eq!(appliquer(&monde.carnet(), "trois", Sens::Remettre).unwrap(), None);
}

#[tokio::test]
async fn ce_qu_une_reponse_a_change_se_dit_fichier_par_fichier() {
    let monde = Monde::new(&[("a.txt", "a"), ("b.txt", "b"), ("lot/x.txt", "x"), ("c.txt", "c")]);
    let ecrit = monde.ecrire("un", "a.txt", "1").await;
    let encore = monde.ecrire("un", "a.txt", "2").await;
    let neuf = monde.ecrire("un", "neuf/n.txt", "n").await;
    let range = monde
        .deplacer(
            "un",
            &[
                ("b.txt", "neuf/b.txt"),
                ("lot", "Archives"),
                ("c.txt", "d.txt"),
                ("d.txt", "c.txt"),
            ],
        )
        .await;
    let modifie = monde.ecrire("un", "neuf/b.txt", "B").await;
    let dedans = monde.ecrire("un", "Archives/x.txt", "X").await;
    let vues = monde.vue();
    assert_eq!(vues.len(), 1);
    let vue = &vues[0];
    assert_eq!(vue["id"], "un");
    assert!(vue["quand"].as_str().unwrap().ends_with('Z'));
    assert_eq!(vue["appels"], json!([ecrit, encore, neuf, range, modifie, dedans]));
    assert_eq!(
        (&vue["commande"], &vue["aRemettre"], &vue["aRetablir"]),
        (&json!(false), &json!(5), &json!(0))
    );
    let attendu = |quoi: &str, nom: &str, de: Option<&str>, modifie: bool, dossier: bool, appels: &[&String]| {
        json!({
            "quoi": quoi, "modifie": modifie, "dossier": dossier,
            "chemin": monde.a(nom), "nom": nom.rsplit('/').next().unwrap(), "de": de.map(|de| monde.a(de)),
            "appels": appels, "etat": "fait", "raison": null,
        })
    };
    // (c.txt, parti puis revenu dans la même liste, n'a pas changé.)
    let chemins_ordinaires =
        |fichiers: &Value| serde_json::from_str::<Value>(&fichiers.to_string().replace("\\\\", "/")).unwrap();
    assert_eq!(
        chemins_ordinaires(&vue["fichiers"]),
        chemins_ordinaires(&json!([
            attendu("modifie", "a.txt", None, true, false, &[&ecrit, &encore]),
            attendu("cree", "neuf/n.txt", None, false, false, &[&neuf]),
            attendu("deplace", "neuf/b.txt", Some("b.txt"), true, false, &[&range, &modifie]),
            attendu("deplace", "Archives", Some("lot"), false, true, &[&range]),
            attendu("modifie", "Archives/x.txt", None, true, false, &[&dedans]),
        ]))
    );
    assert_eq!(monde.laisses("un", Sens::Remettre), (5, vec![]));
    let vue = &monde.vue()[0];
    assert_eq!((&vue["aRemettre"], &vue["aRetablir"]), (&json!(0), &json!(5)));
    assert!(
        vue["fichiers"]
            .as_array()
            .unwrap()
            .iter()
            .all(|fichier| fichier["etat"] == "remis")
    );
    let noms: Vec<String> = monde.tout().into_iter().map(|(nom, contenu)| nom + &contenu).collect();
    assert_eq!(noms, ["a.txta", "b.txtb", "c.txtc", "lot/", "lot/x.txtx"]);
}

#[tokio::test]
async fn ce_qui_est_empeche_revient_plus_tard_et_le_reste_n_est_pas_refait() {
    let monde = Monde::new(&[("a.txt", "a"), ("b.txt", "b"), ("c.txt", "c")]);
    for nom in ["a.txt", "b.txt"] {
        monde.ecrire("un", nom, "Axolithe").await;
    }
    monde.deplacer("un", &[("c.txt", "rangé/c.txt")]).await;
    monde.mettre("a.txt", "par vous");
    monde.mettre("c.txt", "un autre");
    assert_eq!(
        monde.laisses("un", Sens::Remettre),
        (1, vec![laisse("a.txt", "change"), laisse("c.txt", "place-prise")])
    );
    let etats: Vec<Value> = monde.vue()[0]["fichiers"]
        .as_array()
        .unwrap()
        .iter()
        .map(|fichier| fichier["etat"].clone())
        .collect();
    assert_eq!(etats, ["fait", "remis", "fait"]);
    // Rien n'a été perdu en route.
    assert_eq!(monde.lire("a.txt").as_deref(), Some("par vous"));
    assert_eq!(monde.lire("c.txt").as_deref(), Some("un autre"));
    assert_eq!(monde.lire("rangé/c.txt").as_deref(), Some("c"));
    // Ce que vous aviez changé redevient ce qu'Axolithe avait laissé, et la place se libère.
    monde.mettre("a.txt", "Axolithe");
    fs::remove_file(monde.a("c.txt")).unwrap();
    assert_eq!(monde.laisses("un", Sens::Remettre), (2, vec![]));
    let noms: Vec<String> = monde.tout().into_iter().map(|(nom, contenu)| nom + &contenu).collect();
    assert_eq!(noms, ["a.txta", "b.txtb", "c.txtc"]);
    // Rétablir rend les trois, quel que soit le coup où ils sont revenus.
    assert_eq!(monde.laisses("un", Sens::Retablir), (3, vec![]));
    assert_eq!(monde.lire("rangé/c.txt").as_deref(), Some("c"));
    assert_eq!(monde.lire("a.txt").as_deref(), Some("Axolithe"));
}

#[tokio::test]
async fn un_changement_empeche_retient_ceux_qui_le_precedent_au_meme_endroit() {
    let monde = Monde::new(&[("a.txt", "A"), ("b.txt", "b")]);
    // A, B, C, puis B de nouveau : l'avant-dernier état revient par hasard sous votre main.
    for contenu in ["B", "C", "B"] {
        monde.ecrire("un", "a.txt", contenu).await;
    }
    monde.mettre("a.txt", "C");
    // Déplacé, modifié par la réponse, puis par vous : il reste où il est.
    monde.deplacer("un", &[("b.txt", "ici/b.txt")]).await;
    monde.ecrire("un", "ici/b.txt", "Axolithe").await;
    monde.mettre("ici/b.txt", "vous");
    assert_eq!(
        monde.laisses("un", Sens::Remettre),
        (0, vec![laisse("a.txt", "change"), laisse("b.txt", "change")])
    );
    assert_eq!(monde.lire("a.txt").as_deref(), Some("C"));
    assert_eq!(monde.lire("ici/b.txt").as_deref(), Some("vous"));
    // Le dossier déplacé qui contient un fichier que vous avez changé non plus.
    let monde = Monde::new(&[("lot/x.txt", "x"), ("lot/y.txt", "y")]);
    monde.deplacer("un", &[("lot", "Archives")]).await;
    monde.ecrire("un", "Archives/x.txt", "Axolithe").await;
    monde.mettre("Archives/x.txt", "à vous");
    let (revenus, laisses) = monde.laisses("un", Sens::Remettre);
    assert_eq!((revenus, laisses.len()), (0, 2));
    assert_eq!(monde.lire("Archives/x.txt").as_deref(), Some("à vous"));
    assert_eq!(monde.lire("Archives/y.txt").as_deref(), Some("y"));
}

#[tokio::test]
async fn un_nom_repris_par_la_meme_reponse_se_libere_avant_que_l_ancien_n_y_revienne() {
    let monde = Monde::new(&[("x/ancien.txt", "a"), ("vide/x", "v"), ("b.txt", "b")]);
    let avant = monde.tout();
    // Le dossier part, un autre du même nom se fait : par un fichier, puis dans la même liste.
    monde.deplacer("un", &[("x", "y")]).await;
    monde.ecrire("un", "x/neuf/n.txt", "n").await;
    monde
        .deplacer("un", &[("vide", "plein"), ("b.txt", "vide/dedans/b.txt")])
        .await;
    let apres = monde.tout();
    assert_eq!(monde.laisses("un", Sens::Remettre).1, vec![]);
    assert_eq!(monde.tout(), avant);
    assert_eq!(monde.laisses("un", Sens::Retablir).1, vec![]);
    assert_eq!(monde.tout(), apres);
}

#[tokio::test]
async fn un_dossier_vide_d_avant_ne_part_pas_avec_ceux_de_la_reponse() {
    let monde = Monde::new(&[("a.txt", "a"), ("b.txt", "b")]);
    fs::create_dir(monde.a("déjà là")).unwrap();
    fs::create_dir(monde.a("vide")).unwrap();
    let avant = monde.tout();
    monde
        .deplacer(
            "un",
            &[
                ("a.txt", "déjà là/a.txt"),
                ("vide", "neuf/vide"),
                ("b.txt", "neuf/vide/b.txt"),
            ],
        )
        .await;
    assert_eq!(monde.laisses("un", Sens::Remettre).1, vec![]);
    assert_eq!(monde.tout(), avant);
}

#[tokio::test]
async fn ce_qui_ne_pourra_pas_revenir_se_sait_d_avance() {
    let lourd = "x".repeat(usize::try_from(CONTENU_MAX).unwrap() + 1);
    let monde = Monde::new(&[("lourd.txt", &lourd), ("vieux.txt", "un contenu parti"), ("a.txt", "a")]);
    for nom in ["lourd.txt", "vieux.txt", "a.txt"] {
        monde.ecrire("un", nom, "Axolithe").await;
    }
    // La place manquait : le contenu le plus ancien est parti, son annonce est restée.
    let parti = Contenu::de(b"un contenu parti").empreinte;
    fs::remove_file(
        monde
            .historique()
            .join(ICI)
            .join("changements")
            .join("objets")
            .join(parti),
    )
    .unwrap();
    // Et le disque plein n'a pas pris celui-ci.
    let objets = monde.historique().join(LA).join("changements").join("objets");
    fs::create_dir_all(objets.parent().unwrap()).unwrap();
    fs::write(objets, "").unwrap();
    monde
        .faire_dans(LA, "deux", "write", json!({"path": "a.txt", "content": "encore"}))
        .await;
    assert_eq!(monde.lire("a.txt").as_deref(), Some("encore"));
    let raisons = |conversation: &str| {
        let carnet = Carnet::de(&monde.historique(), conversation).unwrap();
        let vue = vue(&carnet, false).unwrap()["reponses"][0].clone();
        let raisons: Vec<Value> = vue["fichiers"]
            .as_array()
            .unwrap()
            .iter()
            .map(|fichier| fichier["raison"].clone())
            .collect();
        (raisons, vue["aRemettre"].clone())
    };
    assert_eq!(
        raisons(ICI),
        (vec![json!("trop-gros"), json!("trop-ancien"), Value::Null], json!(1))
    );
    assert_eq!(raisons(LA), (vec![json!("pas-garde")], json!(0)));
    monde.mettre("a.txt", "Axolithe");
    assert_eq!(
        monde.laisses("un", Sens::Remettre),
        (
            1,
            vec![laisse("lourd.txt", "trop-gros"), laisse("vieux.txt", "trop-ancien")]
        )
    );
    assert_eq!(monde.lire("a.txt").as_deref(), Some("a"));
}

#[tokio::test]
async fn un_arret_entre_l_annonce_et_l_issue_se_lit_sur_le_disque_avant_de_remettre() {
    let monde = Monde::new(&[("fait.txt", "avant"), ("jamais.txt", "avant"), ("coupe.txt", "avant")]);
    let journal = monde.historique().join(ICI).join("changements").join("journal.jsonl");
    for nom in ["fait.txt", "jamais.txt", "coupe.txt"] {
        monde.ecrire("un", nom, "Axolithe").await;
    }
    // Les issues n'ont pas eu le temps de s'écrire ; l'un n'a jamais commencé, l'autre s'est arrêté au milieu.
    let texte = fs::read_to_string(&journal).unwrap();
    let annonces: Vec<&str> = texte.lines().filter(|ligne| !ligne.contains("\"issue\"")).collect();
    assert_eq!(annonces.len(), 3);
    fs::write(&journal, annonces.join("\n")).unwrap();
    monde.mettre("jamais.txt", "avant");
    monde.mettre("coupe.txt", "Mooavant");
    // Pendant qu'une réponse travaille, ce qui n'a pas d'issue se fait peut-être : rien n'en est dit.
    assert_eq!(vue(&monde.carnet(), true).unwrap()["reponses"], json!([]));
    let fichiers = monde.vue()[0]["fichiers"].clone();
    let dits: Vec<(&str, &Value)> = fichiers
        .as_array()
        .unwrap()
        .iter()
        .map(|fichier| (fichier["nom"].as_str().unwrap(), &fichier["raison"]))
        .collect();
    assert_eq!(dits, [("fait.txt", &Value::Null), ("coupe.txt", &json!("interrompu"))]);
    assert_eq!(
        monde.laisses("un", Sens::Remettre),
        (1, vec![laisse("coupe.txt", "interrompu")])
    );
    assert_eq!(monde.lire("fait.txt").as_deref(), Some("avant"));
    assert_eq!(monde.lire("coupe.txt").as_deref(), Some("Mooavant"));
}

/// Le disque d'un changement coupé est débranché : rien n'en est conclu, le journal attend son retour.
#[cfg(windows)]
#[tokio::test]
async fn un_disque_debranche_ne_dit_rien_d_un_changement_coupe() {
    let monde = Monde::new(&[]);
    let journal = monde.historique().join(ICI).join("changements").join("journal.jsonl");
    monde.ecrire("un", "neuf.txt", "Axolithe").await;
    let texte = fs::read_to_string(&journal).unwrap();
    let ligne = texte.lines().find(|ligne| !ligne.contains("\"issue\"")).unwrap();
    let mut annonce: Value = serde_json::from_str(ligne).unwrap();
    let lettre = ('D'..='Z')
        .rev()
        .find(|l| !Path::new(&format!("{l}:\\")).is_dir())
        .unwrap();
    let place = annonce
        .pointer_mut("/annonce/actes/0/chemin")
        .expect("le chemin de l'acte");
    *place = json!(format!("{lettre}:\\neuf.txt"));
    let coupee = annonce.to_string();
    fs::write(&journal, &coupee).unwrap();
    assert_eq!(monde.vue()[0]["fichiers"][0]["raison"], "interrompu");
    assert_eq!(fs::read_to_string(&journal).unwrap(), coupee);
}

/// Ailleurs que sous Windows, un disque débranché n'emporte qu'un dossier : celui où le fichier s'écrivait n'est plus là.
#[tokio::test]
async fn un_dossier_parti_ne_dit_rien_d_un_changement_coupe_et_son_retour_le_dit() {
    let monde = Monde::new(&[("cle/a.txt", "avant")]);
    let journal = monde.historique().join(ICI).join("changements").join("journal.jsonl");
    monde.ecrire("un", "cle/sous/neuf.txt", "Axolithe").await;
    monde.ecrire("un", "cle/a.txt", "Axolithe").await;
    let texte = fs::read_to_string(&journal).unwrap();
    let annonces: Vec<&str> = texte.lines().filter(|ligne| !ligne.contains("\"issue\"")).collect();
    let coupees = annonces.join("\n");
    fs::write(&journal, &coupees).unwrap();
    let (cle, debranchee) = (monde.a("cle"), monde.a("debranchee"));
    fs::rename(&cle, &debranchee).unwrap();
    for fichier in monde.vue()[0]["fichiers"].as_array().unwrap() {
        assert_eq!(fichier["raison"], "interrompu");
    }
    assert_eq!(fs::read_to_string(&journal).unwrap(), coupees);
    fs::rename(&debranchee, &cle).unwrap();
    let vue = monde.vue();
    let fichiers = vue[0]["fichiers"].as_array().unwrap();
    assert_eq!(fichiers.len(), 2);
    assert!(
        fichiers.iter().all(|fichier| fichier["raison"].is_null()),
        "{fichiers:?}"
    );
}

#[tokio::test]
async fn deux_conversations_qui_ecrivent_en_meme_temps_gardent_chacune_les_siens() {
    let monde = Monde::new(&[("commun.txt", "avant")]);
    let ecrire = async |conversation: &'static str| {
        for rang in 0..20 {
            let nom = format!("{}/{rang}.txt", &conversation[..2]);
            monde
                .faire_dans(
                    conversation,
                    conversation,
                    "write",
                    json!({"path": nom, "content": conversation}),
                )
                .await;
            tokio::task::yield_now().await;
        }
    };
    tokio::join!(ecrire(ICI), ecrire(LA));
    monde
        .faire_dans(LA, LA, "write", json!({"path": "commun.txt", "content": LA}))
        .await;
    let la = Carnet::de(&monde.historique(), LA).unwrap();
    assert_eq!(appliquer(&la, ICI, Sens::Remettre).unwrap(), None);
    assert_eq!(monde.laisses(ICI, Sens::Remettre), (20, vec![]));
    assert_eq!(monde.tout().len(), 22);
    assert!(monde.lire("22/19.txt").is_some());
    assert_eq!(appliquer(&la, LA, Sens::Remettre).unwrap().unwrap().revenus.len(), 21);
    assert_eq!(monde.tout(), [("commun.txt".to_string(), "avant".to_string())]);
}

#[tokio::test]
async fn mille_deplacements_se_lisent_et_se_remettent_vite() {
    let monde = Monde::new(&[]);
    let noms: Vec<(String, String)> = (0..1000)
        .map(|rang| (format!("photo {rang}.jpg"), format!("{}/photo {rang}.jpg", rang % 12)))
        .collect();
    for (nom, _) in &noms {
        monde.mettre(nom, nom);
    }
    let paires: Vec<(&str, &str)> = noms.iter().map(|(de, vers)| (de.as_str(), vers.as_str())).collect();
    let avant = monde.tout();
    monde.deplacer("un", &paires).await;
    let debut = Instant::now();
    assert_eq!(monde.vue()[0]["aRemettre"], 1000);
    let lue = debut.elapsed();
    let debut = Instant::now();
    assert_eq!(monde.laisses("un", Sens::Remettre), (1000, vec![]));
    println!("1 000 déplacements : lus en {lue:?}, remis en {:?}", debut.elapsed());
    assert_eq!(monde.tout(), avant);
    // Une seule trace pour la liste, une seule pour son retour.
    assert_eq!(monde.carnet().lire().unwrap().fiches.len(), 2);
    let journal = monde.historique().join(ICI).join("changements").join("journal.jsonl");
    println!("journal : {} Kio", fs::metadata(journal).unwrap().len() / 1024);
}

#[tokio::test]
async fn la_note_dit_au_modele_ce_qui_est_revenu_et_ce_qui_ne_l_est_pas() {
    let monde = Monde::new(&[("a.txt", "a"), ("b.txt", "b"), ("c.txt", "c")]);
    monde.ecrire("un", "a.txt", "Axolithe").await;
    monde.ecrire("un", "neuf.txt", "n").await;
    monde.deplacer("un", &[("b.txt", "ici/b.txt")]).await;
    monde.ecrire("un", "c.txt", "Axolithe").await;
    monde.mettre("c.txt", "à vous");
    let mut remise = monde.appliquer("un", Sens::Remettre);
    remise.commande = true;
    let dite = note::note(&remise, Sens::Remettre).unwrap();
    assert!(note::est_une_note(&dite));
    assert!(!note::est_une_note(
        &json!({"role": "user", "content": dite["content"]})
    ));
    assert_eq!(
        dite,
        json!({
            "role": "user",
            "internal": true,
            "content": "Note from Axolithe, not written by the user: the user undid the file changes of an earlier answer of \
        yours. Back as before it: a.txt; neuf.txt (removed, it was new); ici/b.txt -> b.txt. Left as they are now: c.txt. What \
        your shell commands changed in other files was not undone. Read a file again before relying on its content.",
        })
    );
    let dite = note::note(&monde.appliquer("un", Sens::Retablir), Sens::Retablir).unwrap();
    assert_eq!(
        dite["content"],
        "Note from Axolithe, not written by the user: the user restored the file changes undone before. In place again: \
         a.txt; neuf.txt; b.txt -> ici/b.txt. Read a file again before relying on its content."
    );
    // Rien n'est revenu : rien n'a changé pour le modèle.
    assert_eq!(note::note(&monde.appliquer("un", Sens::Retablir), Sens::Retablir), None);
    // Une longue liste reste courte.
    let revenu = remise.revenus[0].clone();
    remise.revenus = vec![revenu; 400];
    let dite = note::note(&remise, Sens::Remettre).unwrap()["content"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(dite.contains("; and 380 more."), "{dite}");
}

/// Le cas courant pour du code : écrire, puis mettre en forme. Le bouton promet « comme avant cette réponse ».
#[tokio::test]
async fn ce_qu_une_commande_remet_en_forme_revient_a_l_original_et_se_retablit_mis_en_forme() {
    let monde = Monde::new(&[("a.rs", "original"), ("b.rs", "original b"), ("c.rs", "original c")]);
    let avant = monde.tout();
    monde.ecrire("un", "a.rs", "fn  a(){}").await;
    monde.ecrire("un", "neuf.rs", "fn  neuf(){}").await;
    monde.ecrire("un", "b.rs", "fn  b(){}").await;
    monde.commande("un", |monde| {
        monde.mettre("a.rs", "fn a() {}");
        monde.mettre("neuf.rs", "fn neuf() {}");
        monde.mettre("b.rs", "fn b() {}");
    });
    // Modifié encore, mis en forme encore : jusqu'à l'original, sans s'arrêter en route.
    monde.ecrire("un", "b.rs", "fn  b2(){}").await;
    monde.commande("un", |monde| monde.mettre("b.rs", "fn b2() {}"));
    // Et une commande qui n'y touche pas n'y change rien.
    monde.commande("un", |_| {});
    monde.ecrire("un", "c.rs", "fn c() {}").await;
    let apres = monde.tout();
    assert_eq!(monde.vue()[0]["aRemettre"], 4);
    assert_eq!(monde.laisses("un", Sens::Remettre), (4, vec![]));
    assert_eq!(monde.tout(), avant);
    assert_eq!(monde.laisses("un", Sens::Retablir), (4, vec![]));
    assert_eq!(monde.tout(), apres);
    assert_eq!(monde.laisses("un", Sens::Remettre), (4, vec![]));
    assert_eq!(monde.tout(), avant);
}

/// Ce que vous changez, avant, entre deux ou après la commande, reste à vous.
#[tokio::test]
async fn ce_que_vous_changez_autour_d_une_commande_ne_bouge_pas() {
    let monde = Monde::new(&[
        ("apres.rs", "original"),
        ("avant.rs", "original"),
        ("redate.rs", "original"),
        ("entre.rs", "original"),
    ]);
    for nom in ["apres.rs", "avant.rs", "redate.rs", "entre.rs"] {
        monde.ecrire("un", nom, "Axolithe").await;
    }
    // Avant qu'elle parte.
    monde.mettre("avant.rs", "à vous");
    monde.commande("un", |monde| {
        for nom in ["apres.rs", "avant.rs", "entre.rs"] {
            monde.mettre(nom, &format!("{} mis en forme", monde.lire(nom).unwrap()));
        }
    });
    // Entre deux commandes.
    monde.mettre("entre.rs", "à vous");
    monde.commande("un", |monde| monde.mettre("entre.rs", "à vous, mis en forme"));
    // Entre la dernière et le clic, à la même taille ; et une date changée seule, qui ne compte pas.
    monde.mettre("apres.rs", "Axolithe MIS EN FORME");
    fs::remove_file(monde.a("redate.rs")).unwrap();
    monde.mettre("redate.rs", "Axolithe");
    assert_eq!(
        monde.laisses("un", Sens::Remettre),
        (
            1,
            vec![
                laisse("apres.rs", "change"),
                laisse("avant.rs", "change"),
                laisse("entre.rs", "change")
            ]
        )
    );
    assert_eq!(monde.lire("apres.rs").as_deref(), Some("Axolithe MIS EN FORME"));
    assert_eq!(monde.lire("avant.rs").as_deref(), Some("à vous mis en forme"));
    assert_eq!(monde.lire("entre.rs").as_deref(), Some("à vous, mis en forme"));
    assert_eq!(monde.lire("redate.rs").as_deref(), Some("original"));
}

#[tokio::test]
async fn ce_qu_une_commande_efface_revient_ou_n_est_plus_a_dire() {
    let monde = Monde::new(&[
        ("garde.txt", "g"),
        ("bouge.txt", "b"),
        ("seul.txt", "s"),
        ("rendu.txt", "r"),
    ]);
    monde.ecrire("un", "script.py", "print(1)").await;
    monde.ecrire("un", "garde.txt", "Axolithe").await;
    monde.ecrire("un", "bouge.txt", "Axolithe").await;
    monde
        .deplacer("un", &[("bouge.txt", "ici/bouge.txt"), ("seul.txt", "ici/seul.txt")])
        .await;
    monde.ecrire("un", "rendu.txt", "Axolithe").await;
    monde.commande("un", |monde| {
        for nom in ["script.py", "garde.txt", "ici/bouge.txt", "ici/seul.txt"] {
            fs::remove_file(monde.a(nom)).unwrap();
        }
        // Comme `git checkout` : le contenu d'avant.
        monde.mettre("rendu.txt", "r");
    });
    // Le script n'a laissé aucune trace, et `rendu.txt` est déjà comme avant : rien n'en est dit.
    let noms = |vue: &Value| -> Vec<String> {
        let fichiers = vue["fichiers"].as_array().unwrap().iter();
        fichiers
            .map(|fichier| fichier["nom"].as_str().unwrap().to_string())
            .collect()
    };
    assert_eq!(noms(&monde.vue()[0]), ["garde.txt", "bouge.txt", "seul.txt"]);
    let prevue = prevoir(&monde.carnet(), "un", Sens::Remettre).unwrap().unwrap();
    assert_eq!(
        prevue.prevision(Sens::Remettre),
        json!({
            "sens": "remettre", "reviennent": 2, "deplaces": 0, "retires": [], "commande": true,
            // Seulement déplacé, puis effacé : son contenu n'est gardé nulle part.
            "laisses": [{"chemin": monde.a("ici").join("seul.txt"), "nom": "seul.txt", "raison": "absent", "detail": null, "reponse": null}],
        })
    );
    assert_eq!(
        monde.laisses("un", Sens::Remettre),
        (2, vec![laisse("seul.txt", "absent")])
    );
    let contenus = |monde: &Monde| ["garde.txt", "bouge.txt", "rendu.txt", "script.py"].map(|nom| monde.lire(nom));
    let voulus = ["g", "b", "r"].map(|contenu| Some(contenu.to_string()));
    assert_eq!(contenus(&monde)[..3], voulus);
    assert_eq!(monde.lire("script.py"), None);
    // Rétablir rend ce que la commande avait laissé : rien à ces places.
    assert_eq!(monde.laisses("un", Sens::Retablir), (2, vec![]));
    assert_eq!(contenus(&monde), [None, None, Some("r".to_string()), None]);
    assert_eq!(
        monde.laisses("un", Sens::Remettre),
        (2, vec![laisse("seul.txt", "absent")])
    );
    assert_eq!(contenus(&monde)[..3], voulus);
    // Un script du même nom, écrit par vous depuis, n'est pas celui de la réponse.
    monde.ecrire("deux", "outil.py", "print(2)").await;
    monde.commande("deux", |monde| fs::remove_file(monde.a("outil.py")).unwrap());
    monde.mettre("outil.py", "à vous");
    monde.appliquer("deux", Sens::Remettre);
    assert_eq!(monde.lire("outil.py").as_deref(), Some("à vous"));
}

#[tokio::test]
async fn deplace_puis_change_par_une_commande_revient_a_sa_place_avec_ce_qu_elle_y_a_mis() {
    let monde = Monde::new(&[
        ("photo.jpg", "p"),
        ("projet/a.rs", "original"),
        ("projet/lib/b.rs", "b"),
        ("autre/x.txt", "x"),
    ]);
    monde
        .deplacer(
            "un",
            &[
                ("photo.jpg", "2026/photo.jpg"),
                ("projet", "code/projet"),
                ("autre", "code/autre"),
            ],
        )
        .await;
    monde.ecrire("un", "code/projet/a.rs", "fn  a(){}").await;
    monde.commande("un", |monde| {
        monde.mettre("2026/photo.jpg", "p, avec sa date");
        monde.mettre("code/projet/a.rs", "fn a() {}");
        fs::create_dir(monde.a("code/projet/target")).unwrap();
        monde.mettre("code/projet/target/sortie", "compilé");
    });
    monde.ecrire("un", "code/projet/a.rs", "fn  a2(){}").await;
    monde.ecrire("un", "code/projet/c.rs", "c").await;
    monde.commande("un", |monde| monde.mettre("code/projet/a.rs", "fn a2() {}"));
    let apres = monde.tout();
    // Un fichier ajouté par vous dans l'autre dossier, après : celui-là reste.
    monde.mettre("code/autre/votre.txt", "à vous");
    assert_eq!(
        monde.laisses("un", Sens::Remettre),
        (4, vec![laisse("autre", "change")])
    );
    let noms = |monde: &Monde| -> Vec<String> { monde.tout().into_iter().map(|(nom, dit)| nom + &dit).collect() };
    assert_eq!(
        noms(&monde),
        [
            "code/",
            "code/autre/",
            "code/autre/votre.txtà vous",
            "code/autre/x.txtx",
            "photo.jpgp, avec sa date",
            "projet/",
            "projet/a.rsoriginal",
            "projet/lib/",
            "projet/lib/b.rsb",
            "projet/target/",
            "projet/target/sortiecompilé",
        ]
    );
    fs::remove_file(monde.a("code/autre/votre.txt")).unwrap();
    assert_eq!(monde.laisses("un", Sens::Retablir), (4, vec![]));
    assert_eq!(monde.tout(), apres);
    assert_eq!(monde.laisses("un", Sens::Remettre), (5, vec![]));
    assert_eq!(monde.lire("projet/a.rs").as_deref(), Some("original"));
    assert_eq!(monde.lire("autre/x.txt").as_deref(), Some("x"));
}

/// Mille fichiers rangés, puis des commandes : leur regard ne se voit pas.
#[tokio::test]
async fn le_regard_autour_d_une_commande_reste_court_avec_mille_fichiers() {
    let monde = Monde::new(&[]);
    let noms: Vec<(String, String)> = (0..1000)
        .map(|rang| (format!("photo {rang}.jpg"), format!("{}/photo {rang}.jpg", rang % 12)))
        .collect();
    for (nom, _) in &noms {
        monde.mettre(nom, &nom.repeat(1000));
    }
    let paires: Vec<(&str, &str)> = noms.iter().map(|(de, vers)| (de.as_str(), vers.as_str())).collect();
    let avant = monde.tout();
    monde.deplacer("un", &paires).await;
    let debut = Instant::now();
    monde.commande("un", |_| {});
    let rien = debut.elapsed();
    let debut = Instant::now();
    let mut ecrire = std::time::Duration::ZERO;
    monde.commande("un", |monde| {
        let debut = Instant::now();
        for (_, nom) in &noms {
            monde.mettre(nom, &nom.repeat(1000));
        }
        ecrire = debut.elapsed();
    });
    let tous = debut.elapsed() - ecrire;
    let debut = Instant::now();
    assert_eq!(monde.laisses("un", Sens::Remettre), (1000, vec![]));
    println!(
        "autour d'une commande, 1 000 fichiers : {rien:?} quand elle n'y touche pas, {tous:?} quand elle les change tous ; prévoir puis remettre : {:?}",
        debut.elapsed()
    );
    assert_eq!(monde.tout().len(), avant.len());
    assert!(rien.as_secs() < 5 && tous.as_secs() < 10);
}

/// Trop lourd pour être lu, un fichier rangé se reconnaît à sa taille et à sa date, telles que le journal les garde : une photo
/// ou une vidéo revient aussi, et une commande qui n'y touche pas ne le fait pas relire.
#[tokio::test]
async fn un_gros_fichier_range_se_reconnait_a_sa_date() {
    let lourd = "x".repeat(usize::try_from(CONTENU_MAX).unwrap() + 1);
    let monde = Monde::new(&[("film.mp4", &lourd), ("change.mp4", &lourd), ("petit.jpg", "p")]);
    // (Une date qu'un nombre de JavaScript n'écrit pas au dixième de microseconde.)
    let date = std::time::UNIX_EPOCH + std::time::Duration::new(1_766_570_000, 123_457_700);
    let film = fs::OpenOptions::new().write(true).open(monde.a("film.mp4")).unwrap();
    film.set_modified(date).unwrap();
    drop(film);
    monde
        .deplacer(
            "un",
            &[
                ("film.mp4", "Films/film.mp4"),
                ("change.mp4", "Films/change.mp4"),
                ("petit.jpg", "Films/petit.jpg"),
            ],
        )
        .await;
    monde.commande("un", |_| {});
    let journal = monde.carnet().lire().unwrap();
    assert!(journal.fiches.iter().all(|fiche| fiche.annonce.get("laisse").is_none()));
    // Une commande change l'un d'eux : il revient à sa place, avec ce qu'elle y a mis.
    monde.commande("un", |monde| monde.mettre("Films/change.mp4", &lourd.replace('x', "y")));
    assert_eq!(monde.laisses("un", Sens::Remettre), (3, vec![]));
    assert_eq!(monde.lire("film.mp4").unwrap().len(), lourd.len());
    assert!(monde.lire("change.mp4").unwrap().starts_with('y'));
}

/// Un dossier que rien n'empêche plus de revenir revient, même si ce qu'il contient est déjà revenu la fois d'avant.
#[tokio::test]
async fn un_dossier_empeche_par_sa_place_revient_une_fois_qu_elle_est_libre() {
    let monde = Monde::new(&[("projet/a.rs", "original")]);
    monde.deplacer("un", &[("projet", "code/projet")]).await;
    monde.ecrire("un", "code/projet/a.rs", "fn  a(){}").await;
    monde.commande("un", |monde| {
        monde.mettre("code/projet/a.rs", "fn a() {}");
        monde.mettre("code/projet/sortie", "compilé");
    });
    monde.mettre("projet", "à vous");
    assert_eq!(
        monde.laisses("un", Sens::Remettre),
        (1, vec![laisse("projet", "place-prise")])
    );
    // Toujours prise, puis libre.
    assert_eq!(
        monde.laisses("un", Sens::Remettre),
        (0, vec![laisse("projet", "place-prise")])
    );
    fs::remove_file(monde.a("projet")).unwrap();
    assert_eq!(monde.laisses("un", Sens::Remettre), (1, vec![]));
    assert_eq!(monde.lire("projet/a.rs").as_deref(), Some("original"));
    assert_eq!(monde.lire("projet/sortie").as_deref(), Some("compilé"));
}

/// Un sous-agent de la même réponse écrit pendant qu'une commande tourne : ce qu'elle en fait ensuite compte aussi.
#[tokio::test]
async fn ce_qui_s_ecrit_pendant_une_commande_se_reconnait_a_sa_fin() {
    let monde = Monde::new(&[("a.rs", "original"), ("b.rs", "original")]);
    let avant = monde.tout();
    monde.ecrire("un", "a.rs", "fn  a(){}").await;
    let auteur = Auteur {
        reponse: "un".into(),
        appel: "call_commande".into(),
        sous_agent: Some("L'autre".into()),
    };
    let finie = TemoinDuTour::de(&monde.historique(), ICI, auteur).unwrap().commande();
    monde.ecrire("un", "b.rs", "fn  b(){}").await;
    monde.mettre("a.rs", "fn a() {}");
    monde.mettre("b.rs", "fn b() {}");
    finie();
    assert_eq!(monde.laisses("un", Sens::Remettre), (2, vec![]));
    assert_eq!(monde.tout(), avant);
}
