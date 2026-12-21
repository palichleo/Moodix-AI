//! La règle des accords : ce qu'une demande d'un outil d'agent devient (accordée, refusée, posée à l'utilisateur),
//! d'après le réglage général et ce qui est retenu pour le projet. Une fonction pure : rien ici ne lit la base ni la
//! page, et rien de ce que le modèle écrit ou qu'un outil lit ne peut accorder quoi que ce soit.
//!
//! Décisions de Léo (20/12) :
//! - le réglage général, commun à tous les modèles : demander (le défaut), tout autoriser, tout refuser ; il couvre
//!   les commandes et les écritures ;
//! - dans le Workspace, lire et écrire sont libres (les outils ne demandent rien) ;
//! - une commande se demande, sauf une commande qui ne fait que lire (21/12 : `find`, `ls`, `grep`… reconnue
//!   prudemment par `moodix_outils::commande::ne_fait_que_lire`) ; « Toujours autoriser » retient cette commande
//!   exacte pour le projet ;
//! - hors du Workspace, une écriture se demande, avec un « toujours » pour le projet ;
//! - sans Workspace, l'accord d'écrire se demande une seule fois par projet : « Autoriser » est retenu.

use serde_json::{Value, json};

use moodix_outils::{Demande, Genre, Lieu};
use moodix_store::accords::Retenu;

/// Le réglage général des accords (`accords` du réglage `agent`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Reglage {
    #[default]
    Demander,
    ToutAutoriser,
    ToutRefuser,
}

impl Reglage {
    /// Le mot gardé : `demander`, `tout`, `rien`.
    pub fn mot(self) -> &'static str {
        match self {
            Reglage::Demander => "demander",
            Reglage::ToutAutoriser => "tout",
            Reglage::ToutRefuser => "rien",
        }
    }

    pub fn depuis(mot: &str) -> Option<Reglage> {
        [Reglage::Demander, Reglage::ToutAutoriser, Reglage::ToutRefuser]
            .into_iter()
            .find(|reglage| reglage.mot() == mot)
    }

    /// Lu dans le réglage `agent` ; absent ou inconnu : demander.
    pub fn lu(reglage: Option<&Value>) -> Reglage {
        reglage
            .and_then(|reglage| reglage.get("accords"))
            .and_then(Value::as_str)
            .and_then(Reglage::depuis)
            .unwrap_or_default()
    }
}

/// Ce que l'utilisateur voit dans la zone de demande.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Question {
    pub genre: Genre,
    pub lieu: Lieu,
    /// La commande exacte, ou le fichier écrit (son chemin entier).
    pub detail: String,
    /// Ce que « Toujours autoriser… » retiendrait ; rien : pas de « toujours ».
    pub toujours: Option<Retenu>,
    /// Ce que « Autoriser » retient à lui seul (la demande unique sans Workspace).
    pub retenu_par_autoriser: Option<Retenu>,
}

impl Question {
    /// Ce que la page lit dans l'attente du tour (`kind: "accord"`), sous l'identifiant `id`.
    pub fn json(&self, id: &str, outil: &str) -> Value {
        json!({
            "kind": "accord",
            "id": id,
            "outil": outil,
            "genre": match self.genre {
                Genre::Lecture => "lecture",
                Genre::Commande => "commande",
                Genre::Ecriture => "ecriture",
            },
            "lieu": match self.lieu {
                Lieu::Dedans => "dedans",
                Lieu::Dehors => "dehors",
                Lieu::SansWorkspace => "partout",
            },
            "detail": self.detail,
            "toujours": self.toujours.is_some(),
            "unique": self.retenu_par_autoriser.is_some(),
        })
    }
}

/// Ce que devient une demande.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Decision {
    Accorde,
    Refuse,
    Demander(Question),
}

/// La règle : `reglage` général, `retenus` pour le projet.
pub fn decider(reglage: Reglage, demande: &Demande, retenus: &[Retenu]) -> Decision {
    // Lire reste libre partout, quel que soit le réglage.
    if demande.genre == Genre::Lecture {
        return Decision::Accorde;
    }
    match reglage {
        Reglage::ToutAutoriser => return Decision::Accorde,
        Reglage::ToutRefuser => return Decision::Refuse,
        Reglage::Demander => {}
    }
    match demande.genre {
        // Elle ne fait que lire : rien à demander (« tout refuser » l'a refusée plus haut).
        Genre::Lecture => Decision::Accorde,
        Genre::Commande if demande.lecture_seule => Decision::Accorde,
        Genre::Commande => {
            let retenu = Retenu::Commande(demande.detail.clone());
            if retenus.contains(&retenu) {
                return Decision::Accorde;
            }
            Decision::Demander(Question {
                genre: Genre::Commande,
                lieu: demande.lieu,
                detail: demande.detail.clone(),
                toujours: Some(retenu),
                retenu_par_autoriser: None,
            })
        }
        Genre::Ecriture => {
            let (retenu, unique) = match demande.lieu {
                // Les outils ne demandent rien pour une écriture dans le Workspace.
                Lieu::Dedans => return Decision::Accorde,
                Lieu::Dehors => (Retenu::EcritureDehors, false),
                Lieu::SansWorkspace => (Retenu::EcriturePartout, true),
            };
            if retenus.contains(&retenu) {
                return Decision::Accorde;
            }
            let detail = demande.chemin.to_string_lossy().into_owned();
            Decision::Demander(Question {
                genre: Genre::Ecriture,
                lieu: demande.lieu,
                detail,
                toujours: (!unique).then(|| retenu.clone()),
                retenu_par_autoriser: unique.then_some(retenu),
            })
        }
    }
}

/// La réponse de l'utilisateur dans la zone de demande.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Choix {
    Autoriser,
    Refuser,
    ToujoursAutoriser,
}

impl Choix {
    /// Tel que la page le dit : `allow`, `deny`, `always`.
    pub fn depuis(mot: &str) -> Option<Choix> {
        match mot {
            "allow" => Some(Choix::Autoriser),
            "deny" => Some(Choix::Refuser),
            "always" => Some(Choix::ToujoursAutoriser),
            _ => None,
        }
    }
}

/// Ce que la réponse `choix` à `question` donne : accordé ou non, et ce qui est retenu pour le projet. « Toujours »
/// sur une question qui n'en a pas vaut « Autoriser ».
pub fn repondre(question: &Question, choix: Choix) -> (bool, Option<Retenu>) {
    match choix {
        Choix::Refuser => (false, None),
        Choix::Autoriser => (true, question.retenu_par_autoriser.clone()),
        Choix::ToujoursAutoriser => (
            true,
            question
                .toujours
                .clone()
                .or_else(|| question.retenu_par_autoriser.clone()),
        ),
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use std::path::PathBuf;

    fn commande(texte: &str) -> Demande {
        Demande {
            outil: "shell".into(),
            genre: Genre::Commande,
            detail: texte.into(),
            chemin: PathBuf::from("/projet"),
            lieu: Lieu::Dedans,
            lecture_seule: false,
        }
    }

    fn ecriture(lieu: Lieu) -> Demande {
        Demande {
            outil: "write".into(),
            genre: Genre::Ecriture,
            detail: "notes.txt".into(),
            chemin: PathBuf::from("/ailleurs/notes.txt"),
            lieu,
            lecture_seule: false,
        }
    }

    #[test]
    fn le_reglage_general_decide_avant_tout_le_reste() {
        for demande in [
            commande("rm -rf /"),
            ecriture(Lieu::Dehors),
            ecriture(Lieu::SansWorkspace),
        ] {
            assert_eq!(decider(Reglage::ToutAutoriser, &demande, &[]), Decision::Accorde);
            assert_eq!(decider(Reglage::ToutRefuser, &demande, &[]), Decision::Refuse);
        }
        // Même une commande retenue est refusée quand tout l'est.
        let retenus = [Retenu::Commande("npm test".into())];
        assert_eq!(
            decider(Reglage::ToutRefuser, &commande("npm test"), &retenus),
            Decision::Refuse
        );
        assert_eq!(Reglage::lu(None), Reglage::Demander);
        assert_eq!(Reglage::lu(Some(&json!({"accords": "tout"}))), Reglage::ToutAutoriser);
        assert_eq!(Reglage::lu(Some(&json!({"accords": "rien"}))), Reglage::ToutRefuser);
        assert_eq!(Reglage::lu(Some(&json!({"accords": "n'importe"}))), Reglage::Demander);
    }

    #[test]
    fn une_commande_se_demande_toujours_sauf_la_commande_exacte_retenue() {
        let Decision::Demander(question) = decider(Reglage::Demander, &commande("npm test"), &[]) else {
            panic!("demandée");
        };
        assert_eq!(question.toujours, Some(Retenu::Commande("npm test".into())));
        assert_eq!(question.retenu_par_autoriser, None);
        assert_eq!(
            question.json("q1", "shell"),
            json!({"kind": "accord", "id": "q1", "outil": "shell", "genre": "commande", "lieu": "dedans",
                "detail": "npm test", "toujours": true, "unique": false})
        );
        // « Autoriser » ne retient rien ; « Toujours » retient la commande exacte.
        assert_eq!(repondre(&question, Choix::Autoriser), (true, None));
        assert_eq!(repondre(&question, Choix::Refuser), (false, None));
        let (oui, retenu) = repondre(&question, Choix::ToujoursAutoriser);
        assert!(oui);
        let retenus = [retenu.unwrap()];
        assert_eq!(
            decider(Reglage::Demander, &commande("npm test"), &retenus),
            Decision::Accorde
        );
        // Une autre commande, même proche, se demande encore.
        for autre in ["npm test -- archives", "npm test ", "npm  test", "npm test && rm -rf ~"] {
            assert!(matches!(
                decider(Reglage::Demander, &commande(autre), &retenus),
                Decision::Demander(_)
            ));
        }
    }

    #[test]
    fn une_commande_qui_ne_fait_que_lire_part_sans_demande_sauf_si_tout_est_refuse() {
        let lecture = Demande {
            lecture_seule: true,
            ..commande("find . -name x 2>/dev/null | head -20")
        };
        assert_eq!(decider(Reglage::Demander, &lecture, &[]), Decision::Accorde);
        assert_eq!(decider(Reglage::ToutAutoriser, &lecture, &[]), Decision::Accorde);
        assert_eq!(decider(Reglage::ToutRefuser, &lecture, &[]), Decision::Refuse);
    }

    #[test]
    fn une_ecriture_hors_du_workspace_se_demande_avec_un_toujours_pour_le_projet() {
        let Decision::Demander(question) = decider(Reglage::Demander, &ecriture(Lieu::Dehors), &[]) else {
            panic!("demandée");
        };
        assert_eq!(question.detail, PathBuf::from("/ailleurs/notes.txt").to_string_lossy());
        assert_eq!(question.toujours, Some(Retenu::EcritureDehors));
        assert_eq!(repondre(&question, Choix::Autoriser), (true, None));
        assert_eq!(
            repondre(&question, Choix::ToujoursAutoriser),
            (true, Some(Retenu::EcritureDehors))
        );
        assert_eq!(
            decider(Reglage::Demander, &ecriture(Lieu::Dehors), &[Retenu::EcritureDehors]),
            Decision::Accorde
        );
        // Retenu hors du Workspace ne vaut pas pour tout l'ordinateur sans Workspace, ni pour une commande.
        assert!(matches!(
            decider(
                Reglage::Demander,
                &ecriture(Lieu::SansWorkspace),
                &[Retenu::EcritureDehors]
            ),
            Decision::Demander(_)
        ));
        assert!(matches!(
            decider(
                Reglage::Demander,
                &commande("ls"),
                &[Retenu::EcritureDehors, Retenu::EcriturePartout]
            ),
            Decision::Demander(_)
        ));
        // Dans le Workspace : libre.
        assert_eq!(
            decider(Reglage::Demander, &ecriture(Lieu::Dedans), &[]),
            Decision::Accorde
        );
    }

    #[test]
    fn sans_workspace_l_accord_d_ecrire_se_demande_une_seule_fois_par_projet() {
        let Decision::Demander(question) = decider(Reglage::Demander, &ecriture(Lieu::SansWorkspace), &[]) else {
            panic!("demandée");
        };
        assert_eq!(question.toujours, None);
        assert_eq!(question.json("q", "write")["unique"], true);
        assert_eq!(question.json("q", "write")["lieu"], "partout");
        assert_eq!(
            repondre(&question, Choix::Autoriser),
            (true, Some(Retenu::EcriturePartout))
        );
        assert_eq!(repondre(&question, Choix::Refuser), (false, None));
        assert_eq!(
            decider(
                Reglage::Demander,
                &ecriture(Lieu::SansWorkspace),
                &[Retenu::EcriturePartout]
            ),
            Decision::Accorde
        );
    }

    #[test]
    fn la_page_dit_trois_reponses_et_rien_d_autre() {
        assert_eq!(Choix::depuis("allow"), Some(Choix::Autoriser));
        assert_eq!(Choix::depuis("deny"), Some(Choix::Refuser));
        assert_eq!(Choix::depuis("always"), Some(Choix::ToujoursAutoriser));
        assert_eq!(Choix::depuis("yes"), None);
    }
}
