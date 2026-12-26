//! La preuve : un mot unique posé partout où une conversation peut écrire, un geste, la base fermée, puis ce mot cherché octet par
//! octet dans tout le dossier des données. Deux gestes : la conversation supprimée définitivement, son message modifié.
//!
//! Un endroit neuf où une conversation écrirait doit faire échouer ces essais : chaque table de la base, chaque entrée du dossier
//! des données porte le mot avant le geste, ou est nommée ici avec la raison de ne jamais le porter.

use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use axolithe_core::chemins::ENTREES_DES_DONNEES;
use serde_json::{Map, Value, json};

use super::{Lieux, vider};
use crate::changements::Carnet;
use crate::conversations::{self, Options, Raison};
use crate::corbeille::{self, Dossiers, Pourquoi};
use crate::{Base, apercus, prises, sous_agents, tours};

/// Aucun autre mot ne lui ressemble. L'index de la recherche n'écrit d'un mot que ce qui le distingue du précédent : sa fin se
/// cherche aussi.
const MOT: &str = "zyxoquarvimbelstrode";
const FIN: &str = "elstrode";

const ICI: &str = "11111111-2222-4333-8444-000000000001";
const QUI_CITE: &str = "11111111-2222-4333-8444-000000000002";
const AUTRE: &str = "11111111-2222-4333-8444-000000000003";
const AGENT: &str = "11111111-2222-4333-8444-000000000004";
const PRISE: &str = "aaaaaaaa-0000-4000-8000-000000000001";

/// Les tables qui ne portent jamais un mot d'une conversation.
const TABLES_SANS_LE_MOT: &[(&str, &str)] = &[
    (
        "accords",
        "ce que l'utilisateur a permis pour toujours, à lui de le retirer",
    ),
    ("a_retenir", "des rangs de messages"),
    ("bobines", "à l'utilisateur, avec leur propre corbeille"),
    ("bobines_d_avant", "des identifiants"),
    ("compteurs_prises", "des nombres"),
    ("compteurs_references", "des nombres"),
    (
        "creations_en_cours",
        "une création que le moteur fait, reprise ou rangée au lancement",
    ),
    ("depenses_cloud", "des montants"),
    ("distribution", "à l'utilisateur, dans son projet"),
    ("file_pause", "un état"),
    ("passages", "des numéros"),
    ("passages_a_faire", "des identifiants"),
    ("prises_effacees", "des numéros"),
    ("projets", "à l'utilisateur"),
    ("references_projet", "à l'utilisateur, dans son projet"),
    ("reglages", "les réglages d'Axolithe"),
    ("reprises", "des nombres"),
    ("sorties", "des noms de fichiers faits par Axolithe"),
    ("vignettes", "des identifiants"),
];

/// Ce que le dossier des données tient, et qui ne vient jamais d'une conversation.
const ENTREES_SANS_LE_MOT: &[&str] = &[
    "axolithe.sqlite-wal",
    "axolithe.sqlite-shm",
    "engines",
    "runtime",
    "workflow",
    "journaux",
    "mises-a-jour",
    "media-secret",
    "axolithe.verrou",
    "axolithe.instance",
    "cles.json",
    "update-status.json",
    "voices",
    "demarrage.json",
    "generation-timing.json",
    "runner-config.json",
    "runner-errors.log",
    "model-cache",
    "moteur-constats.json",
    "moteur-cartes.json",
    "moteur-reponses.json",
    "conversion.json",
    // À l'utilisateur, hors de la conversation.
    "resources",
    "montages",
    "reel-exports.json",
    // Fait par la fenêtre, le moteur et la mise à jour, hors de cette crate : là où ils s'écrivent.
    "fenetre",
    "conversation-gardee",
];

struct Monde {
    base: Option<Base>,
    session: prises::Session,
    dossier: tempfile::TempDir,
}

fn mot(autour: &str) -> String {
    format!("{autour} {MOT} {autour}")
}

/// Un message de `ICI`, et sa réponse, qui a tout employé.
fn messages(historique: &Path, piece: &str) -> Vec<Value> {
    let appel = |id: &str, nom: &str, arguments: Value| json!({"id": id, "type": "function", "function": {"name": nom, "arguments": arguments.to_string()}});
    let entier = conversations::resultats(historique, ICI)
        .unwrap()
        .join("tool_18ab3.txt");
    let resultat = |id: &str, dit: String| json!({"role": "tool", "tool_call_id": id, "content": dit});
    vec![
        json!({"role": "user", "content": [
            {"type": "text", "text": mot("Regarde")}, {"type": "image_url", "file": piece},
        ]}),
        json!({
            "role": "assistant", "content": mot("Je regarde"), "reasoning": mot("Voyons"),
            "tool_calls": [
                appel("c1", "shell", json!({"command": mot("echo")})),
                appel("c2", "task", json!({"prompt": mot("Cherche")})),
                appel("c3", "ask_each_file", json!({"question": mot("Lis")})),
                appel("c4", "create_image", json!({"prompt": mot("Un phare")})),
            ],
            "etapes": [
                {"genre": "pense", "ms": 5, "resume": mot("Voyons")},
                {"genre": "commande", "ms": 5, "resume": mot("echo"), "appel": "c1"},
                {"genre": "cherche", "ms": 5, "resume": mot("web"),
                    "recherche": {"query": mot("web"), "resultats": [{"titre": mot("Page"), "url": format!("https://exemple.fr/{MOT}")}]}},
            ],
        }),
        resultat(
            "c1",
            format!(
                "{}\nfull output saved to {}\nProgram 1 is running in the background.",
                mot("sortie"),
                entier.display()
            ),
        ),
        resultat(
            "c2",
            format!(
                "<task id=\"{AGENT}\" state=\"done\">\n{}\n</task>\nfull output saved to D:\\tmp\\agent\\tool_17ab3.txt",
                mot("rapport")
            ),
        ),
        resultat("c3", format!("Reading 1 has started: {}", mot("question"))),
        resultat(
            "c4",
            json!({"status": "completed", "run_id": PRISE, "prompt": mot("Un phare")}).to_string(),
        ),
        json!({"role": "assistant", "content": mot("Voilà")}),
    ]
}

impl Monde {
    fn base(&self) -> &Base {
        self.base.as_ref().unwrap()
    }

    fn donnees(&self) -> &Path {
        self.dossier.path()
    }

    fn historique(&self) -> PathBuf {
        self.donnees().join("history")
    }

    fn sql(&self, texte: &str) {
        self.base().tenir().execute_batch(texte).unwrap();
    }

    fn enregistrer(&self, entree: Value) -> Value {
        let mut connexion = self.base().tenir();
        let entree: &Map<String, Value> = entree.as_object().unwrap();
        corbeille::enregistrer(
            &mut connexion,
            &self.session,
            &self.historique(),
            entree,
            &Options::default(),
        )
        .unwrap()
    }

    fn numero(&self, conversation: &str) -> i64 {
        let demande = "SELECT numero FROM passages WHERE conversation = ?1 AND echange = 0";
        let connexion = self.base().tenir();
        connexion
            .query_row(demande, [conversation], |ligne| ligne.get(0))
            .unwrap()
    }

    /// La conversation `ICI` et tout ce qu'elle laisse ailleurs, comme chaque partie d'Axolithe l'écrit.
    fn new() -> Monde {
        let dossier = tempfile::tempdir().unwrap();
        let base = Base::ouvrir(&dossier.path().join("axolithe.sqlite")).unwrap();
        let monde = Monde {
            base: Some(base),
            session: prises::Session::default(),
            dossier,
        };
        let historique = monde.historique();
        let image = [b"\x89PNG\r\n\x1a\n".as_slice(), MOT.as_bytes()].concat();
        let piece = conversations::ajouter_original(&historique, ICI, &image).unwrap();
        let siens = messages(&historique, piece["file"].as_str().unwrap());
        monde.enregistrer(json!({"id": ICI, "messages": siens, "instructions": "Sois bref."}));
        conversations::renommer(&mut monde.base().tenir(), &json!(ICI), Some(&json!(mot("Le"))), true).unwrap();
        monde.enregistrer(json!({"id": AUTRE, "messages": [{"role": "user", "content": "Le jardin du voisin"}]}));
        monde.enregistrer(json!({"id": AGENT, "messages": [
            {"role": "user", "content": mot("Cherche")}, {"role": "assistant", "content": mot("rapport")},
        ]}));
        sous_agents::poser(&monde.base().tenir(), AGENT, ICI, "c2").unwrap();
        monde.autour(&image);
        monde.citer();
        monde
    }

    /// Les autres tables et les fichiers.
    fn autour(&self, image: &[u8]) {
        let texte = json!(mot("texte")).to_string();
        for (rang, une) in [ICI, AGENT].iter().enumerate() {
            let maintenant = crate::instants::maintenant();
            self.sql(&format!(
                "INSERT INTO journal (le, evenement, conversation, json)
                    VALUES ('x', 'corbeille', '{une}', json_object('id', '{une}', 'title', {t}));
                 INSERT INTO traces (conversation, projet, lieu, existait, media, prompt, appel, cree_le)
                    VALUES ('{une}', 'inbox', 'studio', 1, 'image', {t}, '{{}}', 'x');
                 INSERT INTO file_creations (id, conversation, projet, lieu, etat, media, modele, prompt, demande, cree_le)
                    VALUES ('f{rang}', '{une}', 'inbox', 'studio', 'attend', 'image', 'm', {t}, '{{}}', 'x');
                 INSERT INTO programmes (conversation, numero, commande, dossier, automatique, etat, derniere, lance_le)
                    VALUES ('{une}', 1, {t}, 'd', 0, 'fini', {t}, '{maintenant}');
                 INSERT INTO lectures (conversation, numero, question, colonnes, dossier, etat, commencee_le)
                    VALUES ('{une}', 1, {t}, '[]', 'd', 'finie', '{maintenant}');
                 INSERT INTO fichiers_lus (conversation, numero, rang, chemin, etat, valeurs)
                    VALUES ('{une}', 1, 0, {t}, 'lu', json_array({t}));
                 INSERT INTO arrivees (conversation, origine, de, nouveau, depose_le) VALUES ('{une}', 'programme', '1',
                    json_object('message', json_object('role', 'user', 'content', '<axolithe_program>' || {t})), 'x');
                 INSERT INTO souvenirs (id, ou, conversation, rang, texte, dit, le) VALUES
                    ('avant{rang}', 'partout', '{une}', 0, 'plus vieux ' || {t}, {t}, 'x'),
                    ('ici{rang}', 'conversation', '{une}', 0, {t}, {t}, 'x'), ('partout{rang}', 'partout', '{une}', 0, {t}, {t}, 'x');
                 UPDATE souvenirs SET remplace_par = 'partout{rang}' WHERE id = 'avant{rang}';
                 INSERT INTO rappels (conversation, rang, ordre, souvenir, ou, texte, avant)
                    VALUES ('{une}', 0, 0, 'ici{rang}', 'conversation', {t}, {t});",
                t = texte.replace('"', "'"),
            ));
            let tour = json!({
                "projet": "inbox", "demande": {"screen": {"prompt": mot("Un phare")}}, "compteurs": {}, "texte": mot("Voilà"),
                "raisonnement": mot("Voyons"), "note": mot("note"), "taches": [{"texte": mot("tâche")}],
                "etapes": [{"genre": "pense", "ms": 1, "resume": mot("Voyons")}], "fin": {"complet": true, "erreur": mot("non")},
                "creation": {"prompt": mot("Un phare")},
            });
            let ligne = tours::Ligne {
                id: format!("t{rang}"),
                conversation: (*une).into(),
                etat: "fini".into(),
                cree_le: maintenant,
                modifie_le: String::new(),
                en_cours: Some(json!({"genre": "outil", "arguments": mot("echo")})),
                json: tour,
            };
            tours::ecrire(&self.base().tenir(), &ligne).unwrap();
            self.fichiers(une, image);
        }
        let fiche = json!({
            "mediaType": "image", "id": PRISE, "conversationId": ICI, "workflowId": "krea-2", "workflowName": "Krea 2",
            "prompt": mot("Un phare"), "parameters": {"seed": 1}, "provider": "native", "createdAt": crate::instants::maintenant(),
            "outputs": [{"source": {"filename": "phare.png", "subfolder": "image", "type": "output"}, "take": 1}],
        });
        prises::mettre(&mut self.base().tenir(), &self.session, &fiche, true).unwrap();
        let fiche = json!({"jobId": PRISE, "prompt": mot("Un phare")}).to_string();
        // Une mise à jour qui a gardé la page, avec cette conversation ouverte.
        let session = json!({"conversationId": ICI, "draft": {"text": mot("brouillon")}}).to_string();
        // Celle de la prise, puis une ratée, qui n'en a pas laissé.
        let genere = [PRISE, "ratee"]
            .map(|job| json!({"event": "start", "job": job, "parameters": {"prompt": mot("Un phare")}}).to_string())
            .join("\n");
        for (nom, contenu) in [
            ("output/image/phare.png", image),
            ("output-manifests/phare.json", fiche.as_bytes()),
            ("generation-journal.jsonl", genere.as_bytes()),
            ("generation-cache/conditioning/a", MOT.as_bytes()),
            ("runner-input/maquette/a", MOT.as_bytes()),
            (&format!("thumbnails/{ICI}.{PRISE}.0.jpg"), image),
            ("tmp/agent/tool_17ab3.txt", MOT.as_bytes()),
            ("update-session.json", session.as_bytes()),
            ("update-session.rejected.json", session.as_bytes()),
        ] {
            self.poser(nom, contenu);
        }
    }

    fn poser(&self, nom: &str, contenu: &[u8]) {
        let chemin = self.donnees().join(nom);
        fs::create_dir_all(chemin.parent().unwrap()).unwrap();
        fs::write(chemin, contenu).unwrap();
    }

    /// Ce que la réponse de `une` a écrit dans son dossier.
    fn fichiers(&self, une: &str, image: &[u8]) {
        let historique = self.historique();
        for nom in [
            "programmes/1.log",
            "lectures/1.csv",
            "lectures/1-tableur.csv",
            "resultats/tool_18ab3.txt",
        ] {
            self.poser(&format!("history/{une}/{nom}"), MOT.as_bytes());
        }
        let ecran = apercus::Ecran::lu("390x844").unwrap();
        let voisins = [("style.css".to_string(), mot("/* a */").into_bytes())];
        let page = self.donnees().join(format!("ailleurs/{MOT}.html"));
        let garder = |octets: &[u8]| {
            apercus::garder(
                &historique,
                une,
                &page,
                octets,
                &voisins,
                ecran,
                apercus::Origine::Montree,
            )
            .unwrap()
        };
        let montree = garder(mot("<p>").as_bytes());
        let nom = format!("history/{une}/apercus/{}-{ecran}.png", montree.numero);
        self.poser(&nom, image);
        let carnet = Carnet::de(&historique, une).unwrap();
        let contenu = mot("avant l'agent");
        let empreinte = {
            use sha2::{Digest as _, Sha256};
            hex::encode(Sha256::digest(contenu.as_bytes()))
        };
        let annonce = |_| {
            let annonce = json!({"quand": crate::instants::maintenant(), "reponse": "t0", "actes": [mot("a.txt")], "contenus": [empreinte]});
            annonce.as_object().unwrap().clone()
        };
        assert!(
            carnet
                .annoncer("acte", annonce, Some(contenu.as_bytes()), &HashSet::new())
                .0
        );
        carnet.finir("acte", &json!({"faits": [mot("a.txt")]}));
    }

    /// Une autre conversation l'a retrouvée, puis ouverte ; ce qu'elle a trouvé d'une troisième doit rester.
    fn citer(&self) {
        let (ici, autre) = (self.numero(ICI), self.numero(AUTRE));
        let trouve = format!(
            "Kept:\n- {t} (everywhere)\n\n[{ici}] 2026-12-26\nUser: {t}\n\n{t}\nYou: {t}\n\n[{autre}] 2026-12-26\nUser: Le jardin du voisin",
            t = mot("texte")
        );
        let appel = |id: &str, arguments: Value| json!({"id": id, "type": "function", "function": {"name": "recall", "arguments": arguments.to_string()}});
        let vue =
            |id: &str, dit: String| json!({"id": id, "titre": dit, "le": "2026-12-26T10:00:00.000Z", "extrait": dit});
        let (la, voisin) = (vue(ICI, mot("Le")), vue(AUTRE, "Le jardin".into()));
        let etapes = json!([
            {"genre": "cherche", "ms": 1, "resume": "jardin", "conversations": [la, voisin], "appel": "r1"},
            {"genre": "attend", "ms": 1, "resume": mot("Le"), "appel": "r2"},
            {"genre": "lit", "ms": 1, "resume": mot("Le"), "conversation": la, "appel": "r2"},
        ]);
        self.enregistrer(json!({"id": QUI_CITE, "messages": [
            {"role": "user", "content": "Te souviens-tu ?"},
            {"role": "assistant", "content": "", "tool_calls": [appel("r1", json!({"words": ["jardin"]})), appel("r2", json!({"open": ici}))], "etapes": etapes},
            {"role": "tool", "tool_call_id": "r1", "content": trouve},
            {"role": "tool", "tool_call_id": "r2", "content": format!("2026-12-26\nUser: {}", mot("Regarde"))},
            {"role": "assistant", "content": "Oui."},
        ]}));
        let connexion = self.base().tenir();
        let ligne = tours::Ligne {
            id: "tq".into(),
            conversation: QUI_CITE.into(),
            etat: "fini".into(),
            cree_le: "x".into(),
            modifie_le: String::new(),
            en_cours: None,
            json: json!({"etapes": etapes}),
        };
        tours::ecrire(&connexion, &ligne).unwrap();
        connexion
            .execute_batch(&format!(
                "INSERT INTO indices VALUES ('{QUI_CITE}', 0, 0, 'x', '{ICI}', {ici}, '{t}', 'x');
                 INSERT INTO souvenirs (id, ou, texte, dit, le) VALUES ('a moi', 'partout', 'Aime les phares.', '', 'x');
                 INSERT INTO rappels (conversation, rang, ordre, souvenir, ou, texte, avant) VALUES
                    ('{QUI_CITE}', 0, 0, 'partout0', 'partout', '{t}', NULL),
                    ('{QUI_CITE}', 0, 1, 'a moi', 'partout', 'Aime les phares.', '{t}');",
                t = mot("texte")
            ))
            .unwrap();
    }

    /// Les tables dont une ligne porte le mot.
    fn tables(&self) -> BTreeMap<String, bool> {
        let connexion = self.base().tenir();
        let mut requete = connexion
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'passages_mots_%'")
            .unwrap();
        let noms = requete.query_map([], |ligne| ligne.get::<_, String>(0)).unwrap();
        noms.map(|nom| {
            let nom = nom.unwrap();
            let colonnes: Vec<String> = connexion
                .prepare(&format!(
                    "SELECT 'instr(CAST(\"' || name || '\" AS TEXT), ''{MOT}'') > 0' FROM pragma_table_info('{nom}')"
                ))
                .and_then(|mut requete| requete.query_map([], |ligne| ligne.get(0))?.collect())
                .unwrap();
            let porte = format!("SELECT EXISTS (SELECT 1 FROM {nom} WHERE {})", colonnes.join(" OR "));
            let porte = connexion.query_row(&porte, [], |ligne| ligne.get(0)).unwrap();
            (nom, porte)
        })
        .collect()
    }

    /// Plus une ligne ne porte le mot, puis plus un octet, base ouverte, puis fermée.
    fn verifier_que_rien_ne_le_porte(mut self) {
        let portent: Vec<String> = self
            .tables()
            .into_iter()
            .filter(|(_, porte)| *porte)
            .map(|(nom, _)| nom)
            .collect();
        assert_eq!(portent, Vec::<String>::new());
        assert_eq!(ce_qui_reste(self.donnees()), Vec::<PathBuf>::new());
        self.base = None;
        assert_eq!(ce_qui_reste(self.donnees()), Vec::<PathBuf>::new());
    }

    /// Chaque endroit porte le mot, ou dit pourquoi il ne le portera jamais.
    fn verifier_que_tout_le_porte(&self) {
        self.sql("PRAGMA wal_checkpoint(TRUNCATE)");
        let sans: BTreeSet<String> = self
            .tables()
            .into_iter()
            .filter(|(_, porte)| !porte)
            .map(|(nom, _)| nom)
            .collect();
        let prevues = TABLES_SANS_LE_MOT.iter().map(|(nom, _)| nom.to_string()).collect();
        assert_eq!(
            sans, prevues,
            "une table neuve ? Le mot doit y être posé, ou sa raison dite."
        );
        let avec = entrees_avec_le_mot(self.donnees());
        let sans: Vec<&&str> = ENTREES_DES_DONNEES.iter().filter(|nom| !avec.contains(**nom)).collect();
        let prevues: Vec<&&str> = ENTREES_DES_DONNEES
            .iter()
            .filter(|nom| ENTREES_SANS_LE_MOT.contains(nom))
            .collect();
        assert_eq!(
            sans, prevues,
            "une entrée neuve ? Le mot doit y être posé, ou sa raison dite."
        );
    }

    fn lue(&self, id: &str) -> Vec<Value> {
        conversations::messages_de(&self.base().tenir(), id).unwrap()
    }

    /// Le reste de la conversation qui la citait : les mots de l'autre, et sa propre réponse.
    fn verifier_la_citation(&self, mention: &str, ouverte: &str) {
        let lue = self.lue(QUI_CITE);
        let autre = self.numero(AUTRE);
        assert_eq!(
            lue[2]["content"],
            json!(format!("{mention}\n\n[{autre}] 2026-12-26\nUser: Le jardin du voisin"))
        );
        assert_eq!(lue[3]["content"], json!(ouverte));
        assert_eq!(lue[4]["content"], "Oui.");
        assert_eq!(lue[1]["etapes"][0]["conversations"][1]["titre"], "Le jardin");
        let revision = "SELECT revision FROM conversations WHERE id = ?1";
        let revision: i64 = self
            .base()
            .tenir()
            .query_row(revision, [QUI_CITE], |ligne| ligne.get(0))
            .unwrap();
        assert!(revision > 1, "une page qui la tenait la relit");
    }
}

fn contient(octets: &[u8]) -> bool {
    let large = |mot: &str| -> Vec<u8> { mot.encode_utf16().flat_map(u16::to_le_bytes).collect() };
    [FIN.as_bytes().to_vec(), large(FIN)].iter().any(|cherche| {
        octets
            .windows(cherche.len())
            .any(|bout| bout.eq_ignore_ascii_case(cherche))
    })
}

/// Chaque fichier sous `dossier` dont le nom ou le contenu porte le mot.
fn fichiers_avec_le_mot(dossier: &Path, trouves: &mut Vec<PathBuf>) {
    for entree in fs::read_dir(dossier).unwrap().flatten() {
        let chemin = entree.path();
        if contient(entree.file_name().to_string_lossy().as_bytes()) {
            trouves.push(chemin.clone());
        }
        if chemin.is_dir() {
            fichiers_avec_le_mot(&chemin, trouves);
        } else if contient(&fs::read(&chemin).unwrap_or_default()) {
            trouves.push(chemin);
        }
    }
}

fn entrees_avec_le_mot(donnees: &Path) -> BTreeSet<String> {
    let mut trouves = Vec::new();
    fichiers_avec_le_mot(donnees, &mut trouves);
    trouves
        .iter()
        .filter_map(|chemin| {
            Some(
                chemin
                    .strip_prefix(donnees)
                    .ok()?
                    .iter()
                    .next()?
                    .to_string_lossy()
                    .into_owned(),
            )
        })
        .collect()
}

fn ce_qui_reste(donnees: &Path) -> Vec<PathBuf> {
    let mut trouves = Vec::new();
    fichiers_avec_le_mot(donnees, &mut trouves);
    trouves
}

#[test]
fn supprimee_definitivement_une_conversation_ne_laisse_pas_un_mot_dans_les_donnees() {
    let monde = Monde::new();
    // Les copies de la base la tiennent tout entière.
    let copie = |nom: &str| {
        let chemin = monde.donnees().join(nom);
        fs::create_dir_all(chemin.parent().unwrap()).unwrap();
        monde.sql(&format!("VACUUM INTO '{}'", chemin.display()));
    };
    copie("axolithe.sqlite.format-16.sauvegarde");
    copie("sauvegardes/avant-0.7.300/axolithe.sqlite");
    copie("sauvegardes/avant-0.7.348/axolithe.sqlite");
    monde.verifier_que_tout_le_porte();

    let (historique, sorties, donnees) = (
        monde.historique(),
        monde.donnees().join("output"),
        monde.donnees().to_owned(),
    );
    let dossiers = Dossiers {
        historique: &historique,
        sorties: &sorties,
        donnees: &donnees,
    };
    let pourquoi = Pourquoi {
        raison: "user",
        evenement: "effacée",
        onglet: "",
    };
    {
        let mut connexion = monde.base().tenir();
        conversations::mettre_a_la_corbeille(&connexion, ICI, Raison::Utilisateur, "").unwrap();
        let suites = corbeille::effacer_conversation(&mut connexion, &monde.session, &dossiers, ICI, &pourquoi, false);
        assert_eq!(suites.unwrap().unwrap().touchees, [QUI_CITE]);
    }
    monde.verifier_la_citation(
        "[A conversation found here was deleted by the user.]",
        "[The user deleted this conversation.]",
    );
    let etapes = monde.lue(QUI_CITE)[1]["etapes"].clone();
    assert_eq!(etapes[0]["conversations"][0], json!({"effacee": true}));
    assert_eq!(
        (&etapes[2]["conversation"], &etapes[2]["resume"]),
        (&json!({"effacee": true}), &json!(""))
    );
    let restent = crate::souvenirs::liste(&monde.base().tenir()).unwrap();
    assert_eq!(restent.len(), 1, "ceux d'ailleurs restent");
    monde.verifier_que_rien_ne_le_porte();
}

#[test]
fn un_message_modifie_et_sa_reponse_ne_laissent_pas_un_mot_dans_les_donnees() {
    let monde = Monde::new();
    let donnees = monde.donnees().to_owned();
    // Ce que l'utilisateur garde ailleurs reste : la création dans sa bibliothèque, son fichier, sa vignette, ce qui attend encore
    // dans la file, et le brouillon de la page.
    let gardes = [
        "output",
        "output-manifests",
        "thumbnails",
        "update-session.json",
        "update-session.rejected.json",
    ];
    monde.sql("DELETE FROM creations; DELETE FROM sorties; DELETE FROM traces; DELETE FROM file_creations;");
    for nom in gardes {
        let chemin = donnees.join(nom);
        let _ = fs::remove_dir_all(&chemin);
        let _ = fs::remove_file(&chemin);
    }
    assert!(!ce_qui_reste(&donnees).is_empty());
    // « Modifier » : la réponse part, le message attend d'être récrit ; puis il part, changé.
    let mut seul = monde.lue(ICI)[..1].to_vec();
    seul[0]["content"][1] = json!({"type": "image_url", "file": seul[0]["content"][1]["image_url"]["url"]});
    let revision =
        monde.enregistrer(json!({"id": ICI, "revision": 1, "incomplete": true, "messages": seul}))["revision"].clone();
    let souvenirs = crate::souvenirs::liste(&monde.base().tenir()).unwrap();
    assert_eq!(souvenirs.len(), 3, "le message n'a pas changé : ce qui en vient reste");
    let piece = seul[0]["content"][1]["file"].as_str().unwrap().to_owned();
    assert!(
        monde.historique().join(ICI).join(&piece).is_file(),
        "son message est toujours là"
    );
    let resume = monde.enregistrer(
        json!({"id": ICI, "revision": revision, "messages": [{"role": "user", "content": "Autre chose."}]}),
    );
    assert_eq!(
        (&resume["title"], &resume["titled"]),
        (&json!("Autre chose."), &Value::Null)
    );
    monde.verifier_la_citation(
        "[A conversation found here has changed since.]",
        "[The user has changed this conversation since. Open it again if you need it.]",
    );
    let vue = monde.lue(QUI_CITE)[1]["etapes"][2].clone();
    assert_eq!(
        (&vue["conversation"]["id"], &vue["conversation"]["extrait"]),
        (&json!(ICI), &json!(""))
    );
    assert_eq!(
        (&vue["conversation"]["titre"], &vue["resume"]),
        (&json!("Autre chose."), &json!("Autre chose."))
    );
    // Le moteur libre : ce que la création ratée de cette réponse y avait laissé (`corbeille::vider`, à chaque passage).
    let lieux = Lieux {
        sorties: &donnees.join("output"),
        donnees: &donnees,
    };
    vider(&monde.base().tenir(), &monde.session, &lieux, false).unwrap();
    monde.verifier_que_rien_ne_le_porte();
}
