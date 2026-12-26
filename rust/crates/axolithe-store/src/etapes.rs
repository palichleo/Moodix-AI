//! Les étapes d'un tour de conversation, gardées avec le message d'Axolithe (son champ `etapes`) : ce qu'il a fait
//! avant de répondre, dans l'ordre, pour redessiner sa réflexion quand la conversation est rouverte. `axolithe-boucle`
//! les note pendant le tour ; elles ne partent jamais au modèle, qui ne reçoit d'un message que ses champs natifs.

use serde_json::{Map, Value, json};

use crate::js::espaces_reduits;
use crate::messages::APPELS_MAX;
use crate::texte::{debut, motifs};

/// Le champ d'un message d'Axolithe où ses étapes sont gardées.
pub const CHAMP: &str = "etapes";
/// Les étapes d'un message, au plus : cent créations, chacune attendue puis faite, et ce qui est lu entre elles.
pub const ETAPES_MAX: usize = 400;
/// Le résumé d'une étape, au plus (en unités UTF-16).
pub const RESUME_MAX: usize = 160;
/// Une commande se garde telle qu'elle a été écrite, avec ses lignes ; jusqu'ici au plus (en unités UTF-16).
pub const COMMANDE_MAX: usize = 4000;

/// Ce qu'Axolithe fait pendant une étape.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Genre {
    /// Le modèle réfléchit avant ses mots ou son appel.
    Pense,
    /// Des images sont lues pour le modèle : une prise, plusieurs, des références ; ou un fichier lu par l'agent.
    Lit,
    /// Une création se fait, de l'accord à sa fin.
    Genere,
    /// Le tour attend l'utilisateur : son accord pour une création, sa réponse à une question.
    Attend,
    /// L'agent cherche des fichiers, par leur nom ou leur contenu.
    Cherche,
    /// L'agent écrit ou modifie un fichier.
    Ecrit,
    /// L'agent lance une commande.
    Commande,
    /// Axolithe allège le contexte du modèle : ce qu'il relit d'une longue conversation, rendu plus court.
    Allege,
    /// Les sous-agents lancés dans une même réponse travaillent : une seule étape pour tous.
    Delegue,
    /// L'agent montre une maquette (l'outil `preview`).
    Montre,
    /// L'agent arrête un programme laissé en marche (`stop_program`) : son résumé est la commande de ce programme.
    Arrete,
}

impl Genre {
    pub const TOUS: [Genre; 11] = [
        Genre::Pense,
        Genre::Lit,
        Genre::Genere,
        Genre::Attend,
        Genre::Cherche,
        Genre::Ecrit,
        Genre::Commande,
        Genre::Allege,
        Genre::Delegue,
        Genre::Montre,
        Genre::Arrete,
    ];

    pub fn nom(self) -> &'static str {
        match self {
            Genre::Pense => "pense",
            Genre::Lit => "lit",
            Genre::Genere => "genere",
            Genre::Attend => "attend",
            Genre::Cherche => "cherche",
            Genre::Ecrit => "ecrit",
            Genre::Commande => "commande",
            Genre::Allege => "allege",
            Genre::Delegue => "delegue",
            Genre::Montre => "montre",
            Genre::Arrete => "arrete",
        }
    }

    pub fn depuis(nom: &str) -> Option<Genre> {
        Genre::TOUS.into_iter().find(|genre| genre.nom() == nom)
    }
}

/// Pourquoi une étape de l'agent n'a pas fait ce qu'elle devait.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Issue {
    /// L'utilisateur (ou la règle des accords) a dit non : rien n'a été fait.
    Refuse,
    /// L'outil a rendu une erreur, ou la commande un code autre que zéro.
    Echec,
    /// La commande a dépassé son délai et a été arrêtée.
    Delai,
    /// Le tour s'est arrêté pendant qu'elle se faisait.
    Arrete,
}

impl Issue {
    pub fn nom(self) -> &'static str {
        match self {
            Issue::Refuse => "refuse",
            Issue::Echec => "echec",
            Issue::Delai => "delai",
            Issue::Arrete => "arrete",
        }
    }

    pub fn depuis(nom: &str) -> Option<Issue> {
        [Issue::Refuse, Issue::Echec, Issue::Delai, Issue::Arrete]
            .into_iter()
            .find(|issue| issue.nom() == nom)
    }
}

/// Ce qu'une écriture a changé dans son fichier, compté sur lui avant et après.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Lignes {
    /// Les lignes ajoutées, et celles retirées.
    pub plus: u64,
    pub moins: u64,
    /// Le fichier n'existait pas.
    pub cree: bool,
}

/// Une étape finie.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Etape {
    pub genre: Genre,
    /// Ce qu'elle a duré, en millisecondes.
    pub ms: u64,
    /// De quoi il s'agit, en peu de mots : le début de la pensée, le modèle qui crée, ce qui est lu ou attendu.
    pub resume: String,
    /// Ce que montre le bloc d'un allègement du contexte (genre `allege` seulement).
    pub compact: Option<crate::compact::Compact>,
    /// La page du web lue (genre `lit` seulement : l'outil `webfetch`).
    pub web: Option<crate::web::PageLue>,
    /// La recherche sur le web (genre `cherche` seulement : l'outil `websearch`).
    pub recherche: Option<crate::web::Recherche>,
    /// Les anciennes conversations trouvées (genre `cherche`) ou celle lue (genre `lit`) : l'outil `recall`.
    pub anciennes: Option<crate::recherche::vues::Anciennes>,
    /// La maquette montrée (genre `montre` seulement : l'outil `preview`).
    pub apercu: Option<crate::apercus::vue::Vue>,
    /// Ce qui l'a empêchée de faire ce qu'elle devait ; rien : elle l'a fait.
    pub issue: Option<Issue>,
    /// Le code rendu par une commande en échec, quand il est connu.
    pub code: Option<i32>,
    /// L'appel d'outil dont elle est l'étape, ou dont elle attend l'accord. Une pensée, un allègement n'en ont pas.
    pub appel: Option<String>,
    /// Ce que l'écriture a changé (genre `ecrit` réussie seulement).
    pub lignes: Option<Lignes>,
    /// Les appels `task` des sous-agents, dans l'ordre de la réponse (genre `delegue` seulement).
    pub appels: Vec<String>,
}

impl Etape {
    /// Une étape, son résumé tenu sur une ligne et coupé à sa place ; une commande garde ses lignes.
    pub fn new(genre: Genre, ms: u64, resume: &str) -> Etape {
        let resume = if genre == Genre::Commande {
            debut(resume.replace("\r\n", "\n").trim(), COMMANDE_MAX).to_string()
        } else {
            debut(&espaces_reduits(resume), RESUME_MAX).to_string()
        };
        Etape {
            genre,
            ms,
            resume,
            compact: None,
            web: None,
            recherche: None,
            anciennes: None,
            apercu: None,
            issue: None,
            code: None,
            appel: None,
            lignes: None,
            appels: Vec::new(),
        }
    }

    /// Avec l'appel d'outil dont elle est l'étape ; laissé de côté quand il n'a pas la forme d'un identifiant.
    pub fn avec_appel(mut self, appel: Option<String>) -> Etape {
        let sans = matches!(self.genre, Genre::Pense | Genre::Allege | Genre::Delegue);
        self.appel = appel.filter(|id| !sans && motifs::appel_id().is_match(id));
        self
    }

    /// Avec ce que l'écriture a changé ; laissé de côté pour une étape d'un autre genre.
    pub fn avec_lignes(mut self, lignes: Option<Lignes>) -> Etape {
        self.lignes = lignes.filter(|_| self.genre == Genre::Ecrit);
        self
    }

    /// Avec les appels des sous-agents ; laissés de côté pour une étape d'un autre genre.
    pub fn avec_appels(mut self, appels: Vec<String>) -> Etape {
        if self.genre == Genre::Delegue {
            self.appels = appels;
            self.appels.retain(|id| motifs::appel_id().is_match(id));
            self.appels.truncate(APPELS_MAX);
        }
        self
    }

    /// Avec son issue, pour ce que fait l'agent (lire, chercher, écrire, lancer ou arrêter, ses sous-agents) ; les autres
    /// genres n'en ont pas. Le code n'est gardé qu'avec une commande en échec.
    pub fn avec_issue(mut self, issue: Option<Issue>, code: Option<i32>) -> Etape {
        self.issue = issue.filter(|_| {
            matches!(
                self.genre,
                Genre::Lit
                    | Genre::Cherche
                    | Genre::Ecrit
                    | Genre::Commande
                    | Genre::Delegue
                    | Genre::Montre
                    | Genre::Arrete
            )
        });
        self.code = code.filter(|_| self.genre == Genre::Commande && self.issue == Some(Issue::Echec));
        self
    }

    /// Avec ce que montre le bloc d'un allègement ; laissé de côté pour une étape d'un autre genre.
    pub fn avec_compact(mut self, compact: Option<crate::compact::Compact>) -> Etape {
        self.compact = compact.filter(|_| self.genre == Genre::Allege);
        self
    }

    /// Avec la page du web lue ; laissée de côté pour une étape d'un autre genre.
    pub fn avec_web(mut self, web: Option<crate::web::PageLue>) -> Etape {
        self.web = web.filter(|_| self.genre == Genre::Lit);
        self
    }

    /// Avec la recherche sur le web ; laissée de côté pour une étape d'un autre genre.
    pub fn avec_recherche(mut self, recherche: Option<crate::web::Recherche>) -> Etape {
        self.recherche = recherche.filter(|_| self.genre == Genre::Cherche);
        self
    }

    /// Avec les anciennes conversations trouvées ou lue ; laissées de côté pour une étape d'un autre genre.
    pub fn avec_anciennes(mut self, anciennes: Option<crate::recherche::vues::Anciennes>) -> Etape {
        self.anciennes = anciennes.filter(|anciennes| anciennes.genre() == self.genre);
        self
    }

    /// Avec la maquette montrée ; laissée de côté pour une étape d'un autre genre.
    pub fn avec_apercu(mut self, apercu: Option<crate::apercus::vue::Vue>) -> Etape {
        self.apercu = apercu.filter(|_| self.genre == Genre::Montre);
        self
    }

    /// Telle qu'elle est gardée : `{genre, ms, resume}`, et ce qu'elle a en plus.
    pub fn json(&self) -> Value {
        let mut json = json!({"genre": self.genre.nom(), "ms": self.ms, "resume": self.resume});
        if let (Some(compact), Some(objet)) = (&self.compact, json.as_object_mut()) {
            objet.insert("compact".into(), compact.json());
        }
        if let (Some(web), Some(objet)) = (&self.web, json.as_object_mut()) {
            objet.insert("web".into(), web.json());
        }
        if let (Some(recherche), Some(objet)) = (&self.recherche, json.as_object_mut()) {
            objet.insert("recherche".into(), recherche.json());
        }
        if let (Some(anciennes), Some(objet)) = (&self.anciennes, json.as_object_mut()) {
            let (champ, valeur) = anciennes.champ();
            objet.insert(champ.into(), valeur);
        }
        if let (Some(apercu), Some(objet)) = (&self.apercu, json.as_object_mut()) {
            objet.insert("apercu".into(), apercu.json());
        }
        if let (Some(issue), Some(objet)) = (self.issue, json.as_object_mut()) {
            objet.insert("issue".into(), json!(issue.nom()));
            if let Some(code) = self.code {
                objet.insert("code".into(), json!(code));
            }
        }
        if let Some(objet) = json.as_object_mut() {
            if let Some(appel) = &self.appel {
                objet.insert("appel".into(), json!(appel));
            }
            if let Some(lignes) = self.lignes {
                objet.insert("plus".into(), json!(lignes.plus));
                objet.insert("moins".into(), json!(lignes.moins));
                if lignes.cree {
                    objet.insert("cree".into(), json!(true));
                }
            }
            if !self.appels.is_empty() {
                objet.insert("appels".into(), json!(self.appels));
            }
        }
        json
    }

    /// Relue ; rien quand elle n'a pas cette forme.
    pub fn lire(valeur: &Value) -> Option<Etape> {
        let genre = Genre::depuis(valeur.get("genre")?.as_str()?)?;
        let ms = valeur.get("ms")?.as_u64()?;
        let resume = valeur.get("resume").and_then(Value::as_str).unwrap_or_default();
        let compact = valeur.get("compact").and_then(crate::compact::Compact::lire);
        let web = valeur.get("web").and_then(crate::web::PageLue::lire);
        let recherche = valeur.get("recherche").and_then(crate::web::Recherche::lire);
        let anciennes = crate::recherche::vues::Anciennes::lire(valeur);
        let apercu = valeur.get("apercu").and_then(crate::apercus::vue::Vue::lire);
        let issue = valeur.get("issue").and_then(Value::as_str).and_then(Issue::depuis);
        let code = valeur
            .get("code")
            .and_then(Value::as_i64)
            .and_then(|code| i32::try_from(code).ok());
        let appel = valeur.get("appel").and_then(Value::as_str).map(str::to_string);
        let nombre = |cle: &str| valeur.get(cle).and_then(Value::as_u64);
        let lignes = nombre("plus").zip(nombre("moins")).map(|(plus, moins)| Lignes {
            plus,
            moins,
            cree: valeur.get("cree") == Some(&Value::Bool(true)),
        });
        let appels = valeur
            .get("appels")
            .and_then(Value::as_array)
            .map(|appels| appels.iter().filter_map(Value::as_str).map(str::to_string).collect())
            .unwrap_or_default();
        Some(
            Etape::new(genre, ms, resume)
                .avec_compact(compact)
                .avec_web(web)
                .avec_recherche(recherche)
                .avec_anciennes(anciennes)
                .avec_apercu(apercu)
                .avec_issue(issue, code)
                .avec_appel(appel)
                .avec_lignes(lignes)
                .avec_appels(appels),
        )
    }
}

/// Les étapes d'un message, relues : celles qui ont leur forme, dans leur ordre.
pub fn lire(message: &Value) -> Vec<Etape> {
    message
        .get(CHAMP)
        .and_then(Value::as_array)
        .map(|etapes| etapes.iter().filter_map(Etape::lire).take(ETAPES_MAX).collect())
        .unwrap_or_default()
}

/// Les étapes d'un message telles qu'elles se gardent ; rien quand il n'en a aucune qui ait sa forme.
pub fn gardees(message: &Map<String, Value>) -> Option<Value> {
    let etapes: Vec<Value> = message
        .get(CHAMP)?
        .as_array()?
        .iter()
        .filter_map(Etape::lire)
        .take(ETAPES_MAX)
        .map(|etape| etape.json())
        .collect();
    (!etapes.is_empty()).then_some(Value::Array(etapes))
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_etapes_de_l_agent_se_relisent_aussi() {
        for genre in Genre::TOUS {
            assert_eq!(Genre::depuis(genre.nom()), Some(genre));
        }
        let lue = Etape::lire(&json!({"genre": "commande", "ms": 12, "resume": "cargo test"})).expect("relue");
        assert_eq!(lue, Etape::new(Genre::Commande, 12, "cargo test"));
    }

    #[test]
    fn une_etape_s_ecrit_et_se_relit() {
        for genre in [Genre::Pense, Genre::Lit, Genre::Genere, Genre::Attend] {
            assert_eq!(Genre::depuis(genre.nom()), Some(genre));
        }
        let etape = Etape::new(Genre::Genere, 48_200, "Krea 2");
        assert_eq!(
            axolithe_core::json::ecrire(&etape.json()),
            r#"{"genre":"genere","ms":48200,"resume":"Krea 2"}"#
        );
        assert_eq!(Etape::lire(&etape.json()), Some(etape));
        // Un résumé tient sur une ligne, à sa place.
        let longue = Etape::new(Genre::Pense, 1, &format!("Deux\n  lignes {}", "a".repeat(400)));
        assert!(longue.resume.starts_with("Deux lignes aaa"));
        assert_eq!(crate::js::longueur(&longue.resume), RESUME_MAX);
    }

    #[test]
    fn une_commande_garde_ses_lignes_les_autres_etapes_tiennent_sur_une() {
        let ecrite = "cd outils\r\nfor f in *.png; do\n  echo \"$f\"\ndone\n";
        let commande = Etape::new(Genre::Commande, 1, ecrite);
        assert_eq!(commande.resume, "cd outils\nfor f in *.png; do\n  echo \"$f\"\ndone");
        assert_eq!(Etape::lire(&commande.json()), Some(commande));
        let longue = Etape::new(Genre::Commande, 1, &"a".repeat(COMMANDE_MAX + 5));
        assert_eq!(crate::js::longueur(&longue.resume), COMMANDE_MAX);
        assert_eq!(Etape::new(Genre::Attend, 1, "un\n  deux").resume, "un deux");
    }

    #[test]
    fn seules_les_etapes_bien_formees_sont_gardees() {
        let message = json!({"role": "assistant", "content": "", "etapes": [
            {"genre": "pense", "ms": 4000, "resume": "Un phare."},
            {"genre": "danse", "ms": 10, "resume": ""},
            {"genre": "lit", "ms": -3, "resume": ""},
            {"genre": "attend", "ms": 1200},
            "genere",
            {"genre": "genere", "ms": 48000, "resume": "Krea 2", "plus": true},
        ]});
        let gardees = gardees(message.as_object().unwrap()).unwrap();
        assert_eq!(
            axolithe_core::json::ecrire(&gardees),
            r#"[{"genre":"pense","ms":4000,"resume":"Un phare."},{"genre":"attend","ms":1200,"resume":""},{"genre":"genere","ms":48000,"resume":"Krea 2"}]"#
        );
        assert_eq!(lire(&message).len(), 3);
        // Aucune étape, ou rien qui en soit : le message n'a pas ce champ.
        for sans in [
            json!({"role": "assistant"}),
            json!({"etapes": []}),
            json!({"etapes": "non"}),
            json!({"etapes": [1]}),
        ] {
            assert!(super::gardees(sans.as_object().unwrap()).is_none());
        }
        // Jamais plus que leur nombre permis.
        let trop: Vec<Value> = (0..ETAPES_MAX + 5)
            .map(|_| Etape::new(Genre::Lit, 1, "").json())
            .collect();
        let message = json!({"etapes": trop});
        let gardees = super::gardees(message.as_object().unwrap()).unwrap();
        assert_eq!(gardees.as_array().unwrap().len(), ETAPES_MAX);
    }

    #[test]
    fn une_etape_de_l_agent_garde_son_issue_et_une_commande_en_echec_son_code() {
        for issue in [Issue::Refuse, Issue::Echec, Issue::Delai, Issue::Arrete] {
            assert_eq!(Issue::depuis(issue.nom()), Some(issue));
        }
        let ratee = Etape::new(Genre::Commande, 900, "npm test").avec_issue(Some(Issue::Echec), Some(1));
        assert_eq!(
            axolithe_core::json::ecrire(&ratee.json()),
            r#"{"genre":"commande","ms":900,"resume":"npm test","issue":"echec","code":1}"#
        );
        assert_eq!(Etape::lire(&ratee.json()), Some(ratee));
        // Un code n'a de sens qu'avec une commande en échec ; une création, une pensée n'ont pas d'issue.
        let refusee = Etape::new(Genre::Ecrit, 1, "a.txt").avec_issue(Some(Issue::Refuse), Some(1));
        assert_eq!((refusee.issue, refusee.code), (Some(Issue::Refuse), None));
        for genre in [Genre::Pense, Genre::Genere, Genre::Attend, Genre::Allege] {
            assert_eq!(
                Etape::new(genre, 1, "x").avec_issue(Some(Issue::Arrete), None).issue,
                None
            );
        }
        // Une issue inconnue est laissée de côté, l'étape reste.
        let inconnue = Etape::lire(&json!({"genre": "lit", "ms": 1, "resume": "x", "issue": "danse"})).unwrap();
        assert_eq!(inconnue.issue, None);
    }

    #[test]
    fn une_etape_garde_son_appel_ses_lignes_et_ses_sous_agents() {
        for gardee in [
            json!({"genre": "ecrit", "ms": 5, "resume": "a.txt", "appel": "call_1", "plus": 12, "moins": 0, "cree": true}),
            json!({"genre": "ecrit", "ms": 5, "resume": "a.txt", "appel": "call_1", "plus": 2, "moins": 3}),
            json!({"genre": "attend", "ms": 5, "resume": "npm test", "appel": "call_2"}),
            json!({"genre": "delegue", "ms": 5, "resume": "2 sous-agents", "appels": ["call_3", "call_4"]}),
            json!({"genre": "delegue", "ms": 5, "resume": "Images", "issue": "arrete", "appels": ["call_3"]}),
        ] {
            assert_eq!(Etape::lire(&gardee).unwrap().json(), gardee);
        }
        // Ce qui n'est pas à elle, ou n'a pas sa forme, est laissé de côté ; l'étape reste.
        let nue = |genre: &str| json!({"genre": genre, "ms": 5, "resume": "x"});
        for (genre, champs) in [
            ("pense", json!({"appel": "call_1", "appels": ["call_1"]})),
            ("allege", json!({"appel": "call_1"})),
            (
                "commande",
                json!({"plus": 1, "moins": 1, "appel": "pas un identifiant"}),
            ),
            ("ecrit", json!({"plus": 1, "cree": true})),
            ("ecrit", json!({"plus": -1, "moins": 1})),
            ("delegue", json!({"appel": "call_1", "appels": [3, "à refuser"]})),
        ] {
            let mut lue = nue(genre);
            lue.as_object_mut().unwrap().extend(champs.as_object().unwrap().clone());
            assert_eq!(Etape::lire(&lue).unwrap().json(), nue(genre), "{genre}");
        }
    }

    #[test]
    fn une_etape_lit_garde_sa_page_du_web_et_aucune_autre() {
        let page = json!({"adresse": "https://docs.rs/", "site": "docs.rs", "titre": "Docs.rs", "extrait": "# Docs"});
        let lit = json!({"genre": "lit", "ms": 5, "resume": "https://docs.rs/", "web": page});
        let relue = Etape::lire(&lit).unwrap();
        assert_eq!(relue.web.as_ref().map(|p| p.site.as_str()), Some("docs.rs"));
        assert_eq!(relue.json(), lit);
        // Sur une autre étape, ou mal formée, la page est laissée de côté.
        let cherche = json!({"genre": "cherche", "ms": 5, "resume": "x", "web": page});
        assert_eq!(Etape::lire(&cherche).unwrap().web, None);
        let sans_site = json!({"genre": "lit", "ms": 5, "resume": "x", "web": {"adresse": "https://a.test/"}});
        assert_eq!(Etape::lire(&sans_site).unwrap().web, None);
    }
}
