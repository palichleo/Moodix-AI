use super::*;

const ICI: &str = "11111111-1111-4111-8111-111111111111";
const LA: &str = "22222222-2222-4222-8222-222222222222";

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

    fn carnet(&self, conversation: &str) -> Carnet {
        Carnet::de(&self.historique(), conversation).unwrap()
    }

    fn dossier(&self) -> PathBuf {
        self.historique().join(ICI).join(DOSSIER)
    }
}

fn sha(octets: &[u8]) -> String {
    hex::encode(Sha256::digest(octets))
}

fn annoncer(carnet: &Carnet, id: &str, contenu: Option<&[u8]>) -> bool {
    let contenus: Vec<String> = contenu.map(sha).into_iter().collect();
    let annonce = |garde| {
        let mut objet = Map::new();
        objet.insert("garde".into(), json!(garde));
        objet.insert("contenus".into(), json!(contenus));
        objet
    };
    carnet.annoncer(id, annonce, contenu, &HashSet::new()).0
}

#[test]
fn une_annonce_est_sur_le_disque_avant_son_issue_et_un_contenu_ne_s_y_garde_qu_une_fois() {
    let monde = Monde::new();
    let carnet = monde.carnet(ICI);
    // Regarder ne crée rien.
    assert_eq!(carnet.lire().unwrap(), Journal::default());
    assert!(!monde.historique().exists());
    assert!(annoncer(&carnet, "un", Some(b"ancien")));
    // Une autre lecture, comme après un arrêt.
    let journal = monde.carnet(ICI).lire().unwrap();
    assert_eq!((journal.fiches.len(), journal.fiches[0].issue.clone()), (1, None));
    carnet.finir("un", &json!(["fait"]));
    assert!(annoncer(&carnet, "deux", Some(b"ancien")));
    assert!(annoncer(&carnet, "trois", None));
    let journal = carnet.lire().unwrap();
    let ids: Vec<&str> = journal.fiches.iter().map(|fiche| fiche.id.as_str()).collect();
    assert_eq!(ids, ["un", "deux", "trois"]);
    assert_eq!(journal.fiches[0].issue, Some(json!(["fait"])));
    assert_eq!(journal.fiches[0].annonce["garde"], true);
    assert_eq!(carnet.gardes(), HashMap::from([(sha(b"ancien"), 6)]));
    assert_eq!(carnet.contenu(&sha(b"ancien")).unwrap(), b"ancien");
    // Rien d'autre que le journal et ses contenus ; une autre conversation n'en voit rien.
    let mut noms: Vec<_> = fs::read_dir(monde.dossier())
        .unwrap()
        .map(|entree| entree.unwrap().file_name())
        .collect();
    noms.sort();
    assert_eq!(noms, [JOURNAL, OBJETS]);
    assert_eq!(monde.carnet(LA).lire().unwrap(), Journal::default());
    // Il part avec la conversation.
    conversations::effacer_dossier(&monde.historique(), ICI);
    assert_eq!(carnet.lire().unwrap(), Journal::default());
}

#[test]
fn une_ligne_coupee_par_un_arret_ne_compte_pas_et_ne_gate_pas_la_suivante() {
    let monde = Monde::new();
    let carnet = monde.carnet(ICI);
    annoncer(&carnet, "un", None);
    let journal = monde.dossier().join(JOURNAL);
    let mut texte = fs::read_to_string(&journal).unwrap();
    texte.push_str(r#"{"id":"deux","annon"#);
    fs::write(&journal, texte).unwrap();
    assert_eq!(carnet.lire().unwrap().fiches.len(), 1);
    annoncer(&carnet, "trois", None);
    let ids: Vec<String> = carnet
        .lire()
        .unwrap()
        .fiches
        .into_iter()
        .map(|fiche| fiche.id)
        .collect();
    assert_eq!(ids, ["un", "trois"]);
}

#[test]
fn les_contenus_les_plus_anciens_partent_d_abord_et_leur_annonce_reste() {
    let monde = Monde::new();
    let carnet = Carnet {
        total_max: 2000,
        ..monde.carnet(ICI)
    };
    let contenu = |signe: u8| vec![signe; 500];
    for (id, signe) in [("un", b'a'), ("deux", b'b'), ("trois", b'a')] {
        annoncer(&carnet, id, Some(&contenu(signe)));
    }
    // « a » sert encore à la dernière : « b » est le plus ancien.
    annoncer(&carnet, "quatre", Some(&contenu(b'c')));
    annoncer(&carnet, "cinq", Some(&contenu(b'd')));
    let gardes = carnet.gardes();
    assert!(!gardes.contains_key(&sha(&contenu(b'b'))));
    assert!(gardes.contains_key(&sha(&contenu(b'd'))));
    assert_eq!(carnet.lire().unwrap().fiches.len(), 5);
    assert_eq!(
        carnet.contenu(&sha(&contenu(b'b'))).unwrap_err().kind(),
        io::ErrorKind::NotFound
    );
    // Un contenu dont on a encore besoin ne part pas, quitte à dépasser.
    let proteges: HashSet<String> = gardes.into_keys().collect();
    let (garde, ecrite) = carnet.annoncer("six", |_| Map::new(), Some(&contenu(b'e')), &proteges);
    assert!(garde && ecrite.is_ok());
    assert!(proteges.iter().all(|empreinte| carnet.contenu(empreinte).is_ok()));
    // Trop lourd à lui seul : l'annonce le sait.
    let lourd = vec![0; usize::try_from(CONTENU_MAX).unwrap() + 1];
    assert!(!annoncer(&monde.carnet(ICI), "sept", Some(&lourd)));
    assert_eq!(carnet.lire().unwrap().fiches[6].annonce["garde"], false);
}

#[test]
fn un_journal_trop_long_oublie_ses_plus_vieilles_annonces_et_le_dit() {
    let monde = Monde::new();
    let carnet = Carnet {
        journal_max: 4000,
        ..monde.carnet(ICI)
    };
    for rang in 0..100 {
        annoncer(&carnet, &format!("n{rang}"), None);
        carnet.finir(&format!("n{rang}"), &json!(["fait"]));
    }
    let journal = carnet.lire().unwrap();
    assert!(journal.oublie);
    assert!(journal.fiches.len() > 10 && journal.fiches.len() < 100);
    assert_eq!(journal.fiches.last().unwrap().id, "n99");
    assert!(journal.fiches.iter().all(|fiche| fiche.issue.is_some()));
    assert!(fs::metadata(monde.dossier().join(JOURNAL)).unwrap().len() < 5000);
}

#[test]
fn un_disque_plein_n_arrete_rien_et_l_annonce_s_ecrit_des_qu_il_y_a_de_la_place() {
    let monde = Monde::new();
    let carnet = monde.carnet(ICI);
    fs::create_dir_all(monde.dossier()).unwrap();
    // Ce que rend un disque plein, sans le remplir : les places du journal et des contenus sont prises.
    fs::write(monde.dossier().join(OBJETS), "").unwrap();
    fs::create_dir(monde.dossier().join(JOURNAL)).unwrap();
    assert!(!annoncer(&carnet, "un", Some(b"ancien")));
    carnet.finir("un", &json!(["fait"]));
    fs::remove_dir(monde.dossier().join(JOURNAL)).unwrap();
    // En mémoire, elle se lit déjà.
    let attendue = |carnet: &Carnet| {
        let fiche = carnet.lire().unwrap().fiches[0].clone();
        assert_eq!((fiche.id.as_str(), &fiche.annonce["garde"]), ("un", &json!(false)));
        assert_eq!(fiche.issue, Some(json!(["fait"])));
    };
    attendue(&carnet);
    annoncer(&carnet, "deux", None);
    attendue(&carnet);
    let ecrites = fs::read_to_string(monde.dossier().join(JOURNAL)).unwrap();
    assert_eq!(ecrites.lines().count(), 3);
}

#[test]
fn deux_conversations_qui_ecrivent_en_meme_temps_ne_se_melent_pas() {
    let monde = Monde::new();
    std::thread::scope(|fils| {
        for conversation in [ICI, LA, ICI, LA] {
            let carnet = monde.carnet(conversation);
            fils.spawn(move || {
                for rang in 0..25 {
                    let id = format!("{conversation}-{:?}-{rang}", std::thread::current().id());
                    assert!(annoncer(&carnet, &id, Some(id.as_bytes())));
                    carnet.finir(&id, &json!(["fait"]));
                }
            });
        }
    });
    for conversation in [ICI, LA] {
        let carnet = monde.carnet(conversation);
        let fiches = carnet.lire().unwrap().fiches;
        assert_eq!((fiches.len(), carnet.gardes().len()), (50, 50));
        assert!(
            fiches
                .iter()
                .all(|fiche| fiche.id.starts_with(conversation) && fiche.issue.is_some())
        );
    }
}

#[test]
fn aucun_chemin_ne_sort_du_dossier() {
    let monde = Monde::new();
    assert!(Carnet::de(&monde.historique(), "../x").is_err());
    let carnet = monde.carnet(ICI);
    for empreinte in ["../../a", "", &"g".repeat(64)] {
        assert_eq!(
            carnet.contenu(empreinte).unwrap_err().kind(),
            io::ErrorKind::InvalidInput
        );
    }
    // Un contenu abîmé n'est jamais rendu.
    annoncer(&carnet, "un", Some(b"ancien"));
    fs::write(monde.dossier().join(OBJETS).join(sha(b"ancien")), "autre!").unwrap();
    assert_eq!(
        carnet.contenu(&sha(b"ancien")).unwrap_err().kind(),
        io::ErrorKind::InvalidData
    );
}
